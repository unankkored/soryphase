use crate::{error::invalid, Result};
use serde::{Deserialize, Serialize};
use std::{fs, path::Path};

#[derive(Default, Deserialize, Serialize)]
pub struct PictureLayer {
    pub id:String,
    pub start:f64, pub end:f64,
    pub x:f64, pub y:f64, pub to_x:f64, pub to_y:f64,
    pub size:f64, pub opacity:f64,
}

#[derive(Default, Deserialize, Serialize)]
pub struct Timeline {
    #[serde(default, skip_serializing_if="Vec::is_empty")]
    pub layers:Vec<PictureLayer>,
    pub visual_start: f64,
    pub music_at: f64,
    pub music_out: Option<f64>,
    pub text: Vec<TextLayer>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub studio: Option<Studio>,
}

#[derive(Deserialize, Serialize)]
pub struct Caption {
    pub start: f64,
    pub end: f64,
    pub text: String,
}

#[derive(Deserialize, Serialize)]
pub struct Studio {
    pub captions: Vec<Caption>,
    pub caption_size: u32,
    pub caption_y: f64,
    pub speed: f64,
    pub look: String,
    pub fade: f64,
    pub music: f64,
    pub background: f64,
}

#[derive(Deserialize, Serialize)]
pub struct TextLayer {
    pub text: String,
    pub start: f64,
    pub end: f64,
    pub x: f64,
    pub y: f64,
    pub size: u32,
    pub colour: String,
    pub background: bool,
}

impl Timeline {
    pub fn validate(&self, duration: f64) -> Result<()> {
        if self.layers.len()>6 {return invalid("use up to six picture layers");}
        for l in &self.layers {
            if !(0.0..l.end).contains(&l.start) || l.end>duration || !(0.05..=1.0).contains(&l.size)
                || [l.x,l.y,l.to_x,l.to_y,l.opacity].iter().any(|n|!(0.0..=1.0).contains(n)) {
                return invalid("check layer timing, position and opacity");
            }
        }
        let music_out = self.music_out.unwrap_or(duration);
        if !(0.0..=86_400.0).contains(&self.visual_start)
            || !(0.0..duration).contains(&self.music_at)
            || !(self.music_at..=duration).contains(&music_out)
            || music_out <= self.music_at
        {
            return invalid("set valid visual and music times within the video duration");
        }
        if let Some(s) = &self.studio {
            if !(0.5..=2.0).contains(&s.speed) || !(0.0..=5.0).contains(&s.fade)
                || !(0.0..=1.0).contains(&s.music) || !(0.0..=1.0).contains(&s.background)
                || !(0.05..=0.95).contains(&s.caption_y) || !(12..=100).contains(&s.caption_size)
                || !matches!(s.look.as_str(), "original" | "mono" | "negative" | "mirror" | "blur")
                || s.captions.len() > 500 {
                return invalid("check video effects, levels and the 500-line caption limit");
            }
            let mut previous = 0.0;
            for cue in &s.captions {
                if !(previous..cue.end).contains(&cue.start) || cue.end > 86400.0
                    || cue.text.contains('\0') || cue.text.trim().is_empty() || cue.text.chars().count() > 500 {
                    return invalid("use ordered, non-overlapping lyric lines up to 500 characters");
                }
                previous = cue.end;
            }
        }
        if self.text.len() > 24 {
            return invalid("a video can contain up to 24 text clips");
        }
        for layer in &self.text {
            let colour = layer.colour.as_bytes();
            if layer.text.chars().count() > 500 || layer.text.contains('\0')
                || !(0.0..duration).contains(&layer.start) || !(layer.start..=duration).contains(&layer.end)
                || layer.end <= layer.start || !(0.0..=1.0).contains(&layer.x) || !(0.0..=1.0).contains(&layer.y)
                || !(12..=200).contains(&layer.size) || colour.len() != 7 || colour[0] != b'#'
                || !colour[1..].iter().all(u8::is_ascii_hexdigit)
            {
                return invalid("a text clip has invalid text, timing, position, size, or colour");
            }
        }
        Ok(())
    }
}

// Mirror the preview's fitOverlay after resolving dynamic titles for this song.
fn fitted_size(text: &str, width: u32, height: u32, requested: u32) -> (u32,f64,f64) {
    let mut units = 1.0f64;
    let mut rows = 0;
    for line in text.split('\n') {
        rows += 1;
        let mut advance = 0.0;
        for c in line.chars() {
            advance += if c == '\t' { 2.0 }
                else if "ilI .,:;!'|".contains(c) { 0.32 }
                else if !c.is_ascii() || "MWmw@%".contains(c) { 1.05 }
                else if c.is_ascii_lowercase() || c.is_ascii_digit() { 0.61 }
                else { 0.81 };
        }
        units = units.max(advance);
    }
    let size = requested.min(((width - 40) as f64 / units) as u32)
        .min(((height - 40) as f64 / (rows as f64 * 1.2)) as u32).max(1);
    let dx = (size as f64 * units / 2.0 + 10.0) / width as f64;
    let dy = (size as f64 * rows as f64 * 0.6 + 10.0) / height as f64;
    (size,dx.min(0.5),dy.min(0.5))
}

pub(crate) fn text_filters(timeline: &Timeline, directory: &Path, substitutions: [&str; 3], offset: f64, duration: f64, canvas: (u32,u32)) -> Result<Vec<String>> {
    let mut captions = Vec::new();
    if let Some(s) = &timeline.studio {
        for cue in &s.captions {
            let start = (cue.start - offset).max(0.0) + timeline.music_at;
            let end = (cue.end - offset + timeline.music_at).min(timeline.music_out.unwrap_or(duration));
            if end > start {
                captions.push(TextLayer { text: cue.text.clone(), start, end, x: 0.5,
                    y: s.caption_y, size: s.caption_size, colour: "#ffffff".into(), background: true });
            }
        }
    }
    if captions.is_empty() && timeline.text.iter().all(|layer| layer.text.trim().is_empty()) {
        return Ok(Vec::new());
    }
    #[cfg(windows)]
    let font = {
        let windows = std::env::var_os("WINDIR").unwrap_or_else(|| r"C:\Windows".into());
        let path = Path::new(&windows).join("Fonts").join("arial.ttf");
        fs::copy(path, directory.join("vestige-font.ttf"))
            .map_err(|_| crate::Error::Invalid("Arial is required for rendering text on Windows.".into()))?;
        "fontfile=vestige-font.ttf:"
    };
    #[cfg(not(windows))]
    let font = "font=Sans:";

    let tokens = regex::Regex::new(r"\{\{(song|artist|title)\}\}").expect("fixed text tokens");
    let mut filters = Vec::new();
    for (index, layer) in timeline.text.iter().chain(&captions).enumerate() {
        let text = if index >= timeline.text.len() { std::borrow::Cow::Borrowed(layer.text.as_str()) } else { tokens.replace_all(&layer.text, |m: &regex::Captures<'_>| {
            match &m[1] {
                "song" => substitutions[0],
                "artist" => substitutions[1],
                _ => substitutions[2],
            }.to_string()
        }) };
        if text.trim().is_empty() { continue; }
        let file = format!("text-{index}.txt");
        fs::write(directory.join(&file), text.replace("\r\n", "\n").replace('\r', "\n"))?;
        let colour = &layer.colour[1..];
        let (start, end, x, y, size) = (layer.start, layer.end, layer.x, layer.y, layer.size);
        let (size, dx, dy) = fitted_size(&text, canvas.0, canvas.1, size);
        let (x,y) = (x.clamp(dx, 1.0-dx), y.clamp(dy, 1.0-dy));
        let background = if layer.background { ":box=1:boxcolor=black@0.68:boxborderw=8" } else { "" };
        filters.push(format!(
            "drawtext={font}textfile={file}:expansion=none:fontsize={size}:fontcolor=0x{colour}:line_spacing=0:x='clip(w*{x}-text_w/2,10,max(10,w-text_w-10))':y='clip(h*{y}-text_h/2,10,max(10,h-text_h-10))':enable='gte(t,{start})*lt(t,{end})'{background}"
        ));
    }
    Ok(filters)
}
