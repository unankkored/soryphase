//! Waveform overview and sample-peak measurement by decoding the audio. Read-only; results are cached in the database.

use crate::{now_ms, Error, Result};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use std::fs::File;
use std::io::ErrorKind;
use std::path::Path;
use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::{DecoderOptions, CODEC_TYPE_NULL};
use symphonia::core::errors::Error as SymError;
use symphonia::core::formats::FormatOptions;
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;

pub const BUCKETS: usize = 1200;
const CHUNK_FRAMES: usize = 1024;

#[derive(Debug, Clone, Serialize)]
pub struct Waveform {
    /// Peak amplitude per bucket, 0..=255 where 255 is full scale.
    pub peaks: Vec<u8>,
    /// Highest sample peak in dBFS. Measured from decoded samples (not a true-peak / inter-sample figure).
    pub peak_db: Option<f64>,
}

fn audio_err(e: impl std::fmt::Display) -> Error {
    Error::Audio(e.to_string())
}

/// Visit interleaved PCM packets until EOF or until the visitor returns false.
pub(crate) fn decode(path: &Path, mut visit: impl FnMut(u32, usize, &[f32]) -> bool) -> Result<()> {
    let file = File::open(path)?;
    let mss = MediaSourceStream::new(Box::new(file), Default::default());
    let mut hint = Hint::new();
    if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
        hint.with_extension(ext);
    }
    let probed = symphonia::default::get_probe()
        .format(&hint, mss, &FormatOptions::default(), &MetadataOptions::default())
        .map_err(audio_err)?;
    let mut format = probed.format;
    let track = format.tracks().iter().find(|t| t.codec_params.codec != CODEC_TYPE_NULL).ok_or_else(|| audio_err("no audio stream"))?;
    let track_id = track.id;
    let mut decoder = symphonia::default::get_codecs().make(&track.codec_params, &DecoderOptions::default()).map_err(audio_err)?;

    let mut buf = None;
    let mut previous_spec = None;

    loop {
        let packet = match format.next_packet() {
            Ok(p) => p,
            Err(SymError::IoError(e)) if e.kind() == ErrorKind::UnexpectedEof => break,
            Err(e) => return Err(audio_err(e)),
        };
        if packet.track_id() != track_id {
            continue;
        }
        let decoded = match decoder.decode(&packet) {
            Ok(d) => d,
            Err(SymError::DecodeError(_)) => continue, // skip a corrupt packet
            Err(e) => return Err(audio_err(e)),
        };
        let spec = *decoded.spec();
        let channels = spec.channels.count().max(1);
        let needed = decoded.capacity() * channels;
        if previous_spec != Some(spec) || buf.as_ref().is_none_or(|b: &SampleBuffer<f32>| b.capacity() < needed) {
            buf = Some(SampleBuffer::<f32>::new(decoded.capacity() as u64, spec));
            previous_spec = Some(spec);
        }
        let sb = buf.as_mut().expect("buffer allocated above");
        sb.copy_interleaved_ref(decoded);
        if !visit(spec.rate, channels, sb.samples()) {
            break;
        }
    }
    Ok(())
}

/// Decodes the whole file and returns per-chunk peaks plus the overall peak.
pub fn analyse(path: &Path) -> Result<Waveform> {
    let mut chunks: Vec<f32> = Vec::new();
    let mut current = 0f32;
    let mut in_chunk = 0usize;
    let mut overall = 0f32;
    decode(path, |_, channels, samples| {
        for frame in samples.chunks_exact(channels) {
            let mut m = 0f32;
            for s in frame {
                let a = s.abs();
                if a > m {
                    m = a;
                }
            }
            if m > current {
                current = m;
            }
            in_chunk += 1;
            if in_chunk == CHUNK_FRAMES {
                chunks.push(current);
                overall = overall.max(current);
                current = 0.0;
                in_chunk = 0;
            }
        }
        true
    })?;
    if in_chunk > 0 {
        chunks.push(current);
        overall = overall.max(current);
    }
    if chunks.is_empty() {
        return Err(audio_err("no audio could be decoded"));
    }

    let n = BUCKETS.min(chunks.len());
    let mut peaks = Vec::with_capacity(n);
    for b in 0..n {
        let start = b * chunks.len() / n;
        let end = ((b + 1) * chunks.len() / n).max(start + 1);
        let m = chunks[start..end].iter().copied().fold(0f32, f32::max);
        peaks.push((m.min(1.0) * 255.0).round() as u8);
    }
    let peak_db = if overall > 0.0 { Some((20.0 * (overall as f64).log10() * 100.0).round() / 100.0) } else { None };
    Ok(Waveform { peaks, peak_db })
}

/// Cached lookup; decodes on first request and whenever the file's contents have changed.
pub fn get_or_compute(conn: &Connection, file_id: &str) -> Result<Waveform> {
    let (path, hash, peak_db): (String, Option<String>, Option<f64>) = conn
        .query_row("SELECT path, hash, peak_db FROM files WHERE id=?1", [file_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .optional()?
        .ok_or_else(|| Error::NotFound(format!("file {file_id}")))?;
    let cached: Option<(Vec<u8>, Option<String>)> =
        conn.query_row("SELECT peaks, file_hash FROM waveforms WHERE file_id=?1", [file_id], |r| Ok((r.get(0)?, r.get(1)?))).optional()?;
    if let Some((peaks, cached_hash)) = cached {
        if cached_hash == hash {
            return Ok(Waveform { peaks, peak_db });
        }
    }
    let wf = analyse(Path::new(&path))?;
    store(conn, file_id, hash.as_deref(), &wf)?;
    Ok(wf)
}

pub fn store(conn: &Connection, file_id: &str, hash: Option<&str>, wf: &Waveform) -> Result<()> {
    conn.execute(
        "INSERT INTO waveforms (file_id, file_hash, peaks, computed_at) VALUES (?1,?2,?3,?4)
         ON CONFLICT(file_id) DO UPDATE SET file_hash=excluded.file_hash, peaks=excluded.peaks, computed_at=excluded.computed_at",
        params![file_id, hash, wf.peaks, now_ms()],
    )?;
    conn.execute("UPDATE files SET peak_db=?2 WHERE id=?1 AND hash IS ?3", params![file_id, wf.peak_db, hash])?;
    Ok(())
}
