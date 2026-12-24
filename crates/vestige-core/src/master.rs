//! Local, bounded-memory spectral overview. Each channel contributes power independently.
use crate::{error::invalid, release_checks, video, Result};
use rusqlite::Connection;
use rustfft::{num_complex::Complex32, FftPlanner};
use serde::Serialize;
use std::{
    io::{BufReader, Read},
    process::Stdio,
};

const N: usize = 4096;
const BINS: usize = 96;
const LIMIT: usize = 640;
#[derive(Serialize)]
pub struct Report {
    pub bands: [f64; 7],
    pub spectrum: Vec<Vec<u8>>,
    pub peaks: Vec<f32>,
    pub rms_db: Option<f64>,
    pub correlation: Option<f64>,
    pub seconds: f64,
    pub momentary: Vec<f32>,
    pub sample_peak_db: Option<f32>,
    pub range: Option<f32>,
    pub loudness: release_checks::Loudness,
}
fn spectrum(mut input: impl Read, loudness: release_checks::Loudness) -> Result<Report> {
    let mut buf = vec![0u8; N * 8];
    let fft = FftPlanner::new().plan_fft_forward(N);
    let mut work = vec![Complex32::default(); N];
    let window: Vec<_> = (0..N)
        .map(|i| 0.5 - 0.5 * (std::f32::consts::TAU * i as f32 / N as f32).cos())
        .collect();
    let mut powers = [0.; 7];
    let (mut ll, mut rr, mut lr) = (0f64, 0f64, 0f64);
    let mut count = 0usize;
    let mut frames: Vec<[f32; BINS]> = Vec::new();
    let mut peaks: Vec<f32> = Vec::new();
    let mut step = N;
    loop {
        let mut used = 0;
        while used < buf.len() {
            let n = input.read(&mut buf[used..])?;
            if n == 0 {
                break;
            }
            used += n;
        }
        if used == 0 {
            break;
        }
        if used % 8 != 0 {
            return invalid("Incomplete audio frame");
        }
        if count / step == LIMIT {
            for i in 0..LIMIT / 2 {
                for j in 0..BINS {
                    frames[i][j] = frames[i * 2][j].max(frames[i * 2 + 1][j]);
                }
                peaks[i] = peaks[2 * i].max(peaks[2 * i + 1]);
            }
            frames.truncate(LIMIT / 2);
            peaks.truncate(LIMIT / 2);
            step *= 2;
        }
        let t = count / step;
        if t == frames.len() {
            frames.push([0.; BINS]);
            peaks.push(0.);
        }
        for (i, pair) in buf[..used].chunks_exact(8).enumerate() {
            let l = f32::from_le_bytes(pair[..4].try_into().unwrap());
            let r = f32::from_le_bytes(pair[4..].try_into().unwrap());
            if !l.is_finite() || !r.is_finite() {
                return invalid("Audio contains non-finite samples");
            }
            ll += l as f64 * l as f64;
            rr += r as f64 * r as f64;
            lr += l as f64 * r as f64;
            peaks[t] = peaks[t].max(l.abs()).max(r.abs());
            work[i] = Complex32::new(l, r) * window[i];
        }
        work[used / 8..].fill(Complex32::default());
        fft.process(&mut work);
        for i in 2..=N / 2 {
            let hz = i as f32 * 48000. / N as f32;
            if hz > 20000. {
                break;
            }
            let power = (work[i].norm_sqr() + work[N - i].norm_sqr()) / (N * N) as f32 * 4.;
            let band = [60., 250., 500., 2000., 4000., 6000.].partition_point(|x| *x <= hz);
            powers[band] += power as f64;
            let bin = ((hz / 20.).log10() / 3. * BINS as f32) as usize;
            let pixel = &mut frames[t][bin.min(BINS - 1)];
            *pixel = pixel.max(power);
        }
        count += used / 8;
    }
    if count == 0 {
        return invalid("No decodable audio");
    }
    let sum = powers.iter().sum::<f64>();
    if sum > 0. {
        for v in &mut powers {
            *v = *v / sum * 100.;
        }
    }
    Ok(Report {
        bands: powers,
        peaks,
        loudness,
        momentary: Vec::new(),
        sample_peak_db: None,
        range: None,
        seconds: count as f64 / 48000.,
        rms_db: (ll + rr > 0.).then(|| 10. * ((ll + rr) / (2. * count as f64)).log10()),
        correlation: (ll * rr > 0.).then(|| (lr / (ll * rr).sqrt()).clamp(-1., 1.)),
        spectrum: frames
            .iter()
            .map(|row| {
                row.iter()
                    .map(|v| ((10. * v.log10() + 90.) * 255. / 90.).clamp(0., 255.) as u8)
                    .collect()
            })
            .collect(),
    })
}
pub fn analyse(conn: &Connection, id: String) -> Result<Report> {
    let (path, hash): (String, Option<String>) = conn.query_row(
        "SELECT path,hash FROM files WHERE id=?1 AND kind='audio' AND missing=0",
        [&id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let before = std::fs::metadata(&path)?;
    let output = video::checked(
        video::tool("ffmpeg").args([
            "-nostdin",
            "-hide_banner",
            "-nostats",
            "-i",
            &path,
            "-map",
            "0:a:0",
            "-af",
            "ebur128=peak=sample+true",
            "-f",
            "null",
            "-",
        ]),
        "FFmpeg",
    )?;
    let log = String::from_utf8_lossy(&output.stderr);
    let Some(loudness) = release_checks::parse_ebur128(&log) else {
        return invalid("No loudness summary. Check FFmpeg and the recording.");
    };
    let value = |v: &str| {
        v.split_whitespace()
            .next()?
            .parse::<f32>()
            .ok()
            .filter(|x| x.is_finite())
    };
    let momentary: Vec<f32> = log
        .lines()
        .filter_map(|line| value(line.split_once(" M:")?.1))
        .collect();
    let range = log.rsplit_once("LRA:").and_then(|(_, v)| value(v));
    let mut proc = video::tool("ffmpeg")
        .args([
            "-nostdin", "-v", "error", "-i", &path, "-map", "0:a:0", "-ac", "2", "-ar", "48000",
            "-f", "f32le", "pipe:1",
        ])
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()?;
    let result = spectrum(BufReader::new(proc.stdout.take().unwrap()), loudness);
    if result.is_err() {
        let _ = proc.kill();
    }
    let status = proc.wait()?;
    let mut report = result?;
    report.range = range;
    report.sample_peak_db = log.rsplit_once("Sample peak:")
        .and_then(|(_, section)| section.split_once("True peak:"))
        .and_then(|(sample, _)| sample.split_once("Peak:"))
        .and_then(|(_, number)| if number.trim_start().starts_with("-inf") { Some(-200.) } else { value(number) });
    report.momentary = momentary
        .chunks(momentary.len().div_ceil(1000).max(1))
        .map(|chunk| chunk.iter().copied().fold(-120., f32::max))
        .collect();
    if !status.success() {
        return invalid("Could not decode the entire recording");
    }
    let after = std::fs::metadata(&path)?;
    if before.modified()?!=after.modified()?||before.len()!=after.len()||conn.execute("UPDATE files SET lufs=?2,true_peak_db=?3 WHERE id=?1 AND hash IS ?4 AND path=?5 AND missing=0",rusqlite::params![id,loudness.lufs,loudness.true_peak_db,hash,path])?!=1{return invalid("Recording changed. Rescan and try again.")}
    Ok(report)
}
#[test]
fn tone_and_silence() {
    for freq in [0., 100., 1000., 8000.] {
        let data: Vec<u8> = (0..48000)
            .flat_map(|n| {
                let x = (n as f32 * std::f32::consts::TAU * freq / 48000.).sin();
                [x, -x].into_iter().flat_map(f32::to_le_bytes)
            })
            .collect();
        let r = spectrum(
            &data[..],
            release_checks::Loudness {
                lufs: -14.,
                true_peak_db: 0.,
            },
        )
        .unwrap();
        if freq == 0. {
            assert!(r.rms_db.is_none());
            assert_eq!(r.bands, [0.; 7]);
        } else {
            assert!(
                r.bands[if freq < 250. {
                    1
                } else if freq < 2000. {
                    3
                } else {
                    6
                }] > 99.
            );
            assert!(r.correlation.unwrap() < -0.999);
            assert!((r.rms_db.unwrap() + 3.01).abs() < 0.01);
        }
    }
}
