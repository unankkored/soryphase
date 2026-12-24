//! Read-only extraction of audio properties and embedded tags.

use lofty::{config::ParseOptions, picture::PictureType, prelude::*};
use lofty::probe::Probe;
use std::path::Path;

#[derive(Debug, Default, Clone)]
pub struct AudioInfo {
    pub duration_ms: Option<i64>,
    pub sample_rate: Option<i64>,
    pub bit_depth: Option<i64>,
    pub channels: Option<i64>,
    pub codec: Option<String>,
    pub bitrate_kbps: Option<i64>,
    pub tag_title: Option<String>,
    pub tag_artist: Option<String>,
    pub tag_album: Option<String>,
    pub tag_genre: Option<String>,
    pub tag_bpm: Option<String>,
    pub tag_key: Option<String>,
    pub has_embedded_art: bool,
}

fn clean(s: Option<std::borrow::Cow<'_, str>>) -> Option<String> {
    s.map(|v| v.trim().to_string()).filter(|v| !v.is_empty())
}

pub fn probe_audio(path: &Path) -> Result<AudioInfo, String> {
    let tagged = Probe::open(path)
        .map_err(|e| e.to_string())?
        .guess_file_type()
        .map_err(|e| e.to_string())?
        .read()
        .map_err(|e| e.to_string())?;

    let props = tagged.properties();
    let mut info = AudioInfo {
        duration_ms: Some(props.duration().as_millis() as i64).filter(|d| *d > 0),
        sample_rate: props.sample_rate().map(i64::from),
        bit_depth: props.bit_depth().map(i64::from),
        channels: props.channels().map(i64::from),
        codec: Some(format!("{:?}", tagged.file_type())),
        bitrate_kbps: props.audio_bitrate().map(i64::from),
        has_embedded_art: tagged.tags().iter().any(|tag| !tag.pictures().is_empty()),
        ..Default::default()
    };

    if let Some(tag) = tagged.primary_tag().or_else(|| tagged.first_tag()) {
        info.tag_title = clean(tag.title());
        info.tag_artist = clean(tag.artist());
        info.tag_album = clean(tag.album());
        info.tag_genre = clean(tag.genre());
        info.tag_bpm = tag
            .get_string(&ItemKey::Bpm)
            .or_else(|| tag.get_string(&ItemKey::IntegerBpm))
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        info.tag_key = tag.get_string(&ItemKey::InitialKey).map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    }
    Ok(info)
}

pub fn embedded_cover(path: &Path) -> Result<Option<Vec<u8>>, lofty::error::LoftyError> {
    let tagged = Probe::open(path)?.options(ParseOptions::new().read_properties(false)).guess_file_type()?.read()?;
    let picture = tagged.tags().iter().flat_map(|tag| tag.pictures())
        .filter(|pic| crate::artwork::supported(pic.data()))
        .find(|pic| pic.pic_type() == PictureType::CoverFront);
    let picture = picture.or_else(|| tagged.tags().iter().flat_map(|tag| tag.pictures())
        .find(|pic| crate::artwork::supported(pic.data())));
    Ok(picture.map(|pic| pic.data().to_vec()))
}
