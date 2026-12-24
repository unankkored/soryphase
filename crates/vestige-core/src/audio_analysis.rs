//! Bounded, offline tempo and key estimates from decoded audio.

use crate::{now_ms, waveform, Error, Result};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use rustfft::{num_complex::Complex32, Fft, FftPlanner};
use serde::Serialize;
use std::{collections::BTreeMap, f32::consts::TAU, fs, path::Path, sync::Arc};

const MAX_SECONDS: usize = 120;

#[derive(Debug, Default)]
struct Estimate {
    bpm: Option<f64>,
    key: Option<String>,
}

#[derive(Clone, Copy, serde::Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Field { Bpm, Key }

fn estimate(path: &Path, bpm: bool, key: bool) -> Result<Estimate> {
    let mut mono = Vec::new();
    let mut source_rate = 0;
    let mut changed_rate = false;
    let mut sum = 0.0;
    let mut count = 0;
    waveform::decode(path, |rate, channels, samples| {
        if source_rate != 0 && source_rate != rate {
            changed_rate = true;
            return false;
        }
        source_rate = rate;
        let stride = (rate / 8_000).max(1);
        for frame in samples.chunks_exact(channels) {
            sum += frame.iter().copied().filter(|s| s.is_finite()).sum::<f32>() / channels as f32;
            count += 1;
            if count == stride {
                mono.push(sum / stride as f32);
                sum = 0.0;
                count = 0;
                if mono.len() >= MAX_SECONDS * (rate / stride) as usize {
                    return false;
                }
            }
        }
        true
    })?;
    if changed_rate || mono.is_empty() {
        return Err(Error::Audio("empty audio or a changing sample rate".into()));
    }
    let rate = source_rate as f32 / (source_rate / 8_000).max(1) as f32;
    Ok(Estimate {
        bpm: if bpm { tempo(&mono, rate) } else { None },
        key: if key { tonal_key(&mono, rate) } else { None },
    })
}

struct Spectrum {
    fft: Arc<dyn Fft<f32>>,
    window: Vec<f32>,
    bins: Vec<Complex32>,
    scratch: Vec<Complex32>,
}

impl Spectrum {
    fn new(size: usize) -> Self {
        let fft = FftPlanner::new().plan_fft_forward(size);
        Self {
            window: (0..size).map(|i| 0.5 - 0.5 * (TAU * i as f32 / size as f32).cos()).collect(),
            bins: vec![Complex32::default(); size],
            scratch: vec![Complex32::default(); fft.get_inplace_scratch_len()],
            fft,
        }
    }

    fn measure(&mut self, frame: &[f32], magnitudes: &mut [f32]) {
        for ((bin, &sample), &weight) in self.bins.iter_mut().zip(frame).zip(&self.window) {
            *bin = Complex32::new(sample * weight, 0.0);
        }
        self.fft.process_with_scratch(&mut self.bins, &mut self.scratch);
        for (out, bin) in magnitudes.iter_mut().zip(&self.bins) {
            *out = bin.norm();
        }
    }
}

fn tempo(audio: &[f32], rate: f32) -> Option<f64> {
    const SIZE: usize = 512;
    let hop = (rate / 100.0).round().max(1.0) as usize;
    let frames_per_second = rate / hop as f32;
    let mut spectrum = Spectrum::new(SIZE);
    let mut previous = [0.0; SIZE / 2];
    let mut magnitudes = [0.0; SIZE / 2];
    let mut flux = Vec::new();
    for frame in audio.windows(SIZE).step_by(hop) {
        spectrum.measure(frame, &mut magnitudes);
        let strength = magnitudes.iter().skip(1).zip(previous.iter_mut().skip(1)).map(|(mag, prev)| {
            let compressed = (1.0 + mag).ln();
            let rise = (compressed - *prev).max(0.0);
            *prev = compressed;
            rise
        }).sum::<f32>();
        flux.push(strength);
    }
    if flux.len() < (6.0 * frames_per_second) as usize {
        return None;
    }
    flux[0] = 0.0;
    let average = flux.iter().sum::<f32>() / flux.len() as f32;
    if average < 0.012 {
        return None;
    }
    for value in &mut flux {
        *value -= average;
    }
    let min_lag = (60.0 * frames_per_second / 220.0).floor() as usize;
    let max_lag = (60.0 * frames_per_second / 55.0).ceil() as usize;
    let correlation = |lag: usize| {
        let (xy, xx, yy) = flux.iter().zip(&flux[lag..]).fold((0.0, 0.0, 0.0), |(xy, xx, yy), (&a, &b)| {
            (xy + a * b, xx + a * a, yy + b * b)
        });
        xy / (xx * yy).sqrt().max(f32::EPSILON)
    };
    let scores: Vec<_> = (min_lag - 1..=max_lag + 1).map(correlation).collect();
    let peaks: Vec<_> = (1..scores.len() - 1)
        .filter(|&i| scores[i] >= scores[i - 1] && scores[i] > scores[i + 1])
        .collect();
    let strongest = peaks.iter().copied().max_by(|&a, &b| scores[a].total_cmp(&scores[b]))?;
    if scores[strongest] < 0.28 {
        return None;
    }
    // Prefer the first comparable harmonic rather than a multiple of the beat interval.
    let i = peaks.into_iter().find(|&i| scores[i] >= scores[strongest] * 0.90)?;
    let (left, middle, right) = (scores[i - 1], scores[i], scores[i + 1]);
    let offset = (0.5 * (left - right) / (left - 2.0 * middle + right)).clamp(-0.5, 0.5);
    let bpm = 60.0 * frames_per_second / ((min_lag - 1 + i) as f32 + offset);
    Some((bpm as f64 * 10.0).round() / 10.0)
}

fn tonal_key(audio: &[f32], rate: f32) -> Option<String> {
    const SIZE: usize = 4096;
    const NOTES: [&str; 12] = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
    // Krumhansl–Kessler major and minor pitch-class profiles.
    const MAJOR: [f32; 12] = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
    const MINOR: [f32; 12] = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
    let mut spectrum = Spectrum::new(SIZE);
    let mut bins = [0.0; SIZE / 2];
    let mut chroma = [0.0; 12];
    let bin_hz = rate / SIZE as f32;
    let start = (60.0 / bin_hz).ceil() as usize;
    let end = ((2_500.0 / bin_hz) as usize).min(bins.len() - 2);
    if start > end {
        return None;
    }
    for frame in audio.windows(SIZE).step_by(SIZE / 2) {
        spectrum.measure(frame, &mut bins);
        let peak = bins[start..=end].iter().copied().fold(0.0, f32::max);
        if peak < 0.1 {
            continue;
        }
        let mut local = [0.0; 12];
        for i in start..=end {
            let (a, b, c) = (bins[i - 1], bins[i], bins[i + 1]);
            if b < peak * 0.07 || b <= a || b < c {
                continue;
            }
            let offset = (0.5 * (a - c) / (a - 2.0 * b + c)).clamp(-0.5, 0.5);
            let frequency = (i as f32 + offset) * bin_hz;
            let midi = 69.0 + 12.0 * (frequency / 440.0).log2();
            let note = midi.round();
            let tuning_weight = (1.0 - 2.0 * (midi - note).abs()).max(0.0);
            local[(note as i32).rem_euclid(12) as usize] += b * tuning_weight / frequency.sqrt();
        }
        let total = local.iter().sum::<f32>();
        if total > 0.0 {
            for (all, pitch) in chroma.iter_mut().zip(local) {
                *all += pitch / total;
            }
        }
    }
    let total = chroma.iter().sum::<f32>();
    if total < 8.0 || chroma.iter().filter(|&&pitch| pitch > 0.04 * total).count() < 4 {
        return None;
    }
    let mean = total / 12.0;
    let chroma_norm = chroma.iter().map(|x| (x - mean).powi(2)).sum::<f32>().sqrt();
    let mut scores = Vec::with_capacity(24);
    for (mode, profile) in [("major", MAJOR), ("minor", MINOR)] {
        let profile_mean = profile.iter().sum::<f32>() / 12.0;
        let profile_norm = profile.iter().map(|x| (x - profile_mean).powi(2)).sum::<f32>().sqrt();
        for (root, name) in NOTES.iter().enumerate() {
            let dot: f32 = profile.iter().enumerate().map(|(i, weight)| {
                (weight - profile_mean) * (chroma[(root + i) % 12] - mean)
            }).sum();
            scores.push((dot / (chroma_norm * profile_norm).max(f32::EPSILON), *name, mode));
        }
    }
    scores.sort_by(|a, b| b.0.total_cmp(&a.0));
    let (score, note, mode) = scores[0];
    (score >= 0.62 && score - scores[1].0 >= 0.075).then(|| format!("{note} {mode}"))
}

#[derive(Default, Serialize)]
pub struct Report {
    pub analysed: usize,
    pub bpm: usize,
    pub key: usize,
    pub uncertain: usize,
    pub skipped: usize,
    pub failures: Vec<String>,
    pub failed: usize,
}

struct Candidate {
    id: String,
    path: String,
    name: String,
    mtime: i64,
    size: i64,
    preferred: bool,
    bpm: Option<f64>,
    key: Option<String>,
}

fn fingerprint(path: &Path) -> Result<(u64, std::time::SystemTime)> {
    let meta = fs::metadata(path)?;
    if !meta.is_file() {
        return Err(Error::Audio("the source is no longer a file".into()));
    }
    Ok((meta.len(), meta.modified()?))
}

pub fn fill(conn: &Connection, ids: &[String], progress: impl FnMut(usize, usize)) -> Result<Report> {
    analyse(conn, ids, None, progress)
}

pub fn analyse(conn: &Connection, ids: &[String], field: Option<Field>, mut progress: impl FnMut(usize, usize)) -> Result<Report> {
    let mut tracks = BTreeMap::<String, Candidate>::new();
    let mut query = conn.prepare(
        "SELECT t.id, f.path, f.filename, f.mtime, f.size, coalesce(t.preferred_file_id=f.id,0),
                t.bpm, t.key
         FROM files f JOIN tracks t ON t.id=f.track_id
         WHERE f.id=?1 AND f.kind='audio' AND f.missing=0",
    )?;
    for id in ids {
        if let Some((track, file)) = query.query_row([id], |row| Ok((row.get::<_, String>(0)?, Candidate {
            id: id.clone(), path: row.get(1)?, name: row.get(2)?, mtime: row.get(3)?, size: row.get(4)?,
            preferred: row.get(5)?, bpm: row.get(6)?, key: row.get(7)?,
        }))).optional()? {
            use std::collections::btree_map::Entry;
            match tracks.entry(track) {
                Entry::Vacant(slot) => { slot.insert(file); }
                Entry::Occupied(mut slot) => {
                    let current = slot.get();
                    if (file.preferred && !current.preferred)
                        || (file.preferred == current.preferred && file.path < current.path)
                    {
                        slot.insert(file);
                    }
                }
            }
        }
    }
    let mut report = Report::default();
    let total = tracks.len();
    progress(0, total);
    for (index, (track, file)) in tracks.into_iter().enumerate() {
        let want_bpm = field.map_or(file.bpm.is_none(), |field| field == Field::Bpm);
        let want_key = field.map_or(file.key.is_none(), |field| field == Field::Key);
        if !want_bpm && !want_key {
            report.skipped += 1;
        } else {
            match fill_one(conn, &track, &file, want_bpm, want_key) {
                Ok(Some((bpm, key, uncertain))) => {
                    report.analysed += 1;
                    report.bpm += usize::from(bpm);
                    report.key += usize::from(key);
                    report.uncertain += uncertain;
                }
                Ok(None) => report.skipped += 1,
                Err(e @ Error::Db(_)) => return Err(e),
                Err(e) => {
                    report.failed += 1;
                    if report.failures.len() < 3 {
                        report.failures.push(format!("{}: {e}", file.name));
                    }
                }
            }
        }
        progress(index + 1, total);
    }
    Ok(report)
}

fn fill_one(conn: &Connection, track: &str, file: &Candidate, want_bpm: bool, want_key: bool) -> Result<Option<(bool, bool, usize)>> {
    let path = Path::new(&file.path);
    let before = fingerprint(path)?;
    let mtime = before.1.duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64).unwrap_or(0);
    if before.0 != file.size as u64 || mtime != file.mtime {
        return Err(Error::Audio("source changed since indexing; rescan the folder".into()));
    }
    let Estimate { bpm, key } = estimate(path, want_bpm, want_key)?;
    if fingerprint(path)? != before {
        return Err(Error::Audio("the source changed during analysis".into()));
    }
    let tx = rusqlite::Transaction::new_unchecked(conn, TransactionBehavior::Immediate)?;
    let current = tx.query_row(
        "SELECT t.bpm, t.key FROM tracks t JOIN files f ON f.track_id=t.id
         WHERE t.id=?1 AND f.id=?2 AND f.path=?3 AND f.size=?4 AND f.mtime=?5 AND f.missing=0",
        params![track, file.id, file.path, file.size, file.mtime],
        |row| Ok((row.get::<_, Option<f64>>(0)?, row.get::<_, Option<String>>(1)?)),
    ).optional()?;
    let Some((current_bpm, current_key)) = current else { return Ok(None) };
    let update_bpm = want_bpm && current_bpm == file.bpm;
    let update_key = want_key && current_key == file.key;
    if !update_bpm && !update_key { return Ok(None) }
    let bpm = if update_bpm { bpm } else { None };
    let key = if update_key { key } else { None };
    if bpm.is_some() || key.is_some() {
        tx.execute(
            "UPDATE tracks SET bpm=coalesce(?2,bpm), key=coalesce(?3,key),
             bpm_source=CASE WHEN ?2 IS NULL THEN bpm_source ELSE 'audio' END,
             key_source=CASE WHEN ?3 IS NULL THEN key_source ELSE 'audio' END,
             updated_at=?4 WHERE id=?1",
            params![track, bpm, key, now_ms()],
        )?;
    }
    tx.commit()?;
    let uncertain = usize::from(update_bpm && bpm.is_none()) + usize::from(update_key && key.is_none());
    Ok(Some((bpm.is_some(), key.is_some(), uncertain)))
}
