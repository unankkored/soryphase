//! End-to-end workflow tests against real temporary directories.

use rusqlite::Connection;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::time::{Duration, SystemTime};
use vestige_core::ops::{self, Action, OpSpec};
use vestige_core::rename::{self, Case, RenameSpec};
use vestige_core::{db, hash_file, library, path_str, scan, waveform};

#[test]
fn repair_is_unique_and_requires_matching_preview(){
    let (_tmp,c,music,root)=setup();
    let old=music.join("original.wav");
    let moved=music.join("名前.wav");
    write_wav(&old,1.0,0.4,1,1);
    do_scan(&c,&root);
    let id=library::list_files(&c).unwrap()[0].id.clone();
    fs::rename(&old,&moved).unwrap();
    c.execute("UPDATE files SET missing=1",[]).unwrap();
    let preview=scan::repair_files(&c,&music,None).unwrap();
    assert_eq!(preview.len(),1);
    fs::copy(&moved,music.join("copy.wav")).unwrap();
    assert!(scan::repair_files(&c,&music,Some(&preview)).is_err());
    assert!(scan::repair_files(&c,&music,None).unwrap().is_empty());
    fs::remove_file(music.join("copy.wav")).unwrap();
    scan::repair_files(&c,&music,Some(&preview)).unwrap();
    let row=&library::list_files(&c).unwrap()[0];
    assert_eq!(row.id,id);
    assert!(!row.missing);
    assert_eq!(row.filename,"名前.wav");
}

#[test]
fn master_is_protected_and_metadata_round_trips(){
    use vestige_core::versions;
    let (_tmp,c,music,root)=setup();
    write_wav(&music.join("Glass.wav"),1.0,0.4,1,1);
    write_wav(&music.join("Glass master.wav"),1.0,0.4,2,1);
    do_scan(&c,&root);
    let rows=library::list_files(&c).unwrap();
    let a=&rows[0];let b=&rows[1];
    versions::set_preferred(&c,&a.id).unwrap();
    versions::lock_master(&c,&a.id,true).unwrap();
    let id=versions::merge_files(&c,&[a.id.clone(),b.id.clone()]).unwrap();
    assert!(versions::set_preferred(&c,&b.id).is_err());
    assert!(versions::split_file(&c,&a.id).is_err());
    versions::lock_master(&c,&a.id,false).unwrap();
    versions::set_preferred(&c,&b.id).unwrap();
    library::update_tracks(&c,&[id.clone()],"bpm",&serde_json::json!(155)).unwrap();
    library::replay_metadata(&c,false,0).unwrap();
    assert_eq!(library::list_files(&c).unwrap()[0].bpm,a.bpm);
    library::replay_metadata(&c,true,0).unwrap();
    assert_eq!(library::list_files(&c).unwrap()[0].bpm,Some(155.0));
    c.execute("UPDATE tracks SET bpm=140",[]).unwrap();
    assert!(library::replay_metadata(&c,false,0).is_err());
}

/// Writes a 16-bit PCM WAV containing a sine wave. `seed` makes the contents unique.
fn write_wav(path: &Path, seconds: f32, amplitude: f32, seed: u32, channels: u16) {
    let rate = 44_100u32;
    let frames = (seconds * rate as f32) as u32;
    let data_len = frames * channels as u32 * 2;
    let mut b: Vec<u8> = Vec::with_capacity(44 + data_len as usize);
    b.extend_from_slice(b"RIFF");
    b.extend_from_slice(&(36 + data_len).to_le_bytes());
    b.extend_from_slice(b"WAVEfmt ");
    b.extend_from_slice(&16u32.to_le_bytes());
    b.extend_from_slice(&1u16.to_le_bytes());
    b.extend_from_slice(&channels.to_le_bytes());
    b.extend_from_slice(&rate.to_le_bytes());
    b.extend_from_slice(&(rate * channels as u32 * 2).to_le_bytes());
    b.extend_from_slice(&(channels * 2).to_le_bytes());
    b.extend_from_slice(&16u16.to_le_bytes());
    b.extend_from_slice(b"data");
    b.extend_from_slice(&data_len.to_le_bytes());
    let freq = 110.0 + seed as f32 * 7.0;
    for i in 0..frames {
        let v = (i as f32 * freq * std::f32::consts::TAU / rate as f32).sin() * amplitude;
        let s = (v * i16::MAX as f32) as i16;
        for _ in 0..channels {
            b.extend_from_slice(&s.to_le_bytes());
        }
    }
    fs::write(path, b).unwrap();
    age(path);
}

/// Back-dates a file so the scanner does not treat it as an export still in progress.
fn age(path: &Path) {
    let f = fs::OpenOptions::new().write(true).open(path).unwrap();
    f.set_modified(SystemTime::now() - Duration::from_secs(120)).unwrap();
}

fn write_other(path: &Path, contents: &str) {
    fs::write(path, contents).unwrap();
    age(path);
}

fn setup() -> (tempfile::TempDir, Connection, PathBuf, String) {
    let tmp = tempfile::tempdir().unwrap();
    let conn = db::open(&tmp.path().join("data").join("vestige.db")).unwrap();
    let music = tmp.path().join("music");
    fs::create_dir_all(&music).unwrap();
    let root_id = library::add_root(&conn, &path_str(&music), true, false).unwrap();
    (tmp, conn, music, root_id)
}

fn do_scan(conn: &Connection, root_id: &str) -> scan::ScanSummary {
    scan::scan_root(conn, root_id, &AtomicBool::new(false), &mut |_| {}).unwrap()
}

#[cfg(windows)]
#[test]
fn beat_pack_round_trip_and_conflicts() {
    use vestige_core::packs::{build, Request};
    let (tmp, conn, music, root_id) = setup();
    let source = music.join("Søng.wav");
    write_wav(&source, 2.0, 0.5, 4, 2);
    do_scan(&conn, &root_id);
    let source_hash = hash_file(&source).unwrap();
    let files = library::list_files(&conn).unwrap();
    let mut req = Request {
        destination: path_str(tmp.path()), name: "Beats".into(), ids: vec![files[0].id.clone()],
        format: "source".into(), zip: false, limit_mb: 1, contact: "Contact".into(), license: "".into(),
        template: "{n} - {title}".into(), covers: false, start: 0.0, length: 0.0,
        fade: 0.0, reverse: false, mono: false, rate: 0,
    };
    let run = |r: &Request| build(files.clone(), r.clone());
    let output = PathBuf::from(run(&req).unwrap());
    assert_eq!(hash_file(&output.join("01 - Søng.wav")).unwrap(), source_hash);
    assert!(run(&req).is_err());
    req.name = "../bad".into();
    assert!(run(&req).is_err());
    req.name = "Mix".into();
    req.zip = true;
    if vestige_core::media_tools::find("ffmpeg").is_some() {
        req.format = "both".into();
        req.start = 0.4;
        req.length = 1.0;
        req.reverse = true;
        req.fade = 0.1;
        req.mono = true;
        req.rate = 44100;
        let out = run(&req).unwrap();
        let mut zip = zip::ZipArchive::new(fs::File::open(out).unwrap()).unwrap();
        for name in ["Mix/01 - Søng.wav","Mix/01 - Søng.mp3","Mix/Contact.txt","Mix/Tracklist.txt"] {
            assert!(zip.by_name(name).unwrap().size() > 0);
        }
    }
    assert_eq!(hash_file(&source).unwrap(), source_hash);
    req.name = "Missing".into();
    fs::remove_file(&source).unwrap();
    assert!(run(&req).is_err());
    assert!(!tmp.path().join("Missing.zip").exists());
}

#[test]
fn activity_records_edits_and_respects_retention() {
    let (_tmp, conn, music, root) = setup();
    let file = music.join("draft.wav");
    write_wav(&file, 1.0, 0.4, 1, 2);
    do_scan(&conn, &root);
    let count = || conn.query_row("SELECT count(*) FROM studio_activity",[],|r|r.get::<_,usize>(0)).unwrap();
    assert_eq!(count(), 0);
    conn.execute("UPDATE files SET hash='new'", []).unwrap();
    conn.execute("UPDATE tracks SET status='final'", []).unwrap();
    conn.execute("UPDATE tracks SET status='final'", []).unwrap();
    assert_eq!(count(), 2);
    library::set_setting(&conn,"home.retain","on").unwrap();
    let id = library::list_files(&conn).unwrap()[0].id.clone();
    library::set_setting(&conn,&format!("listen.2026-11-20.{id}"),"1,0").unwrap();
    library::remove_from_library(&conn,&[id]).unwrap();
    assert_eq!(count(), 2);
    library::set_setting(&conn,"home.retain","off").unwrap();
    assert_eq!(count(), 0);
    assert!(!library::get_settings(&conn).unwrap().keys().any(|k| k.starts_with("listen.")));
}

#[test]
fn exclusions_skip_nested_paths_without_marking_previously_indexed_files_missing() {
    let (_tmp, conn, music, root_id) = setup();
    let hidden = music.join("Drafts");
    let sibling = music.join("Drafts shared");
    fs::create_dir(&hidden).unwrap();
    fs::create_dir(&sibling).unwrap();
    write_other(&hidden.join("Existing.txt"), "before");
    do_scan(&conn, &root_id);
    assert!(library::set_scan_exclusion(&conn, &root_id, "..\\outside", true).is_err());
    library::set_scan_exclusion(&conn, &root_id, "DRAFTS", true).unwrap();
    fs::create_dir(hidden.join("nested")).unwrap();
    write_other(&hidden.join("nested").join("Skipped.txt"), "excluded");
    write_other(&sibling.join("Visible.txt"), "sibling");
    do_scan(&conn, &root_id);
    let files = library::list_files(&conn).unwrap();
    assert!(files.iter().any(|file| file.filename == "Existing.txt" && !file.missing));
    assert!(files.iter().any(|file| file.filename == "Visible.txt"));
    assert!(!files.iter().any(|file| file.filename == "Skipped.txt"));
    library::set_scan_exclusion(&conn, &root_id, "Drafts", false).unwrap();
    do_scan(&conn, &root_id);
    assert!(library::list_files(&conn).unwrap().iter().any(|file| file.filename == "Skipped.txt"));
}

#[test]
fn rating_a_version_updates_its_track_while_non_audio_keeps_its_own_rating() {
    let (_tmp, conn, music, root_id) = setup();
    write_wav(&music.join("Take.wav"), 0.2, 0.5, 1, 1);
    write_wav(&music.join("Take alternate.wav"), 0.2, 0.5, 2, 1);
    write_other(&music.join("Notes.txt"), "demo notes");
    do_scan(&conn, &root_id);
    let rows = library::list_files(&conn).unwrap();
    let audio: Vec<_> = rows.iter().filter(|file| file.kind == "audio").map(|file| file.id.clone()).collect();
    let notes = &rows.iter().find(|file| file.kind == "text").unwrap().id;
    vestige_core::versions::merge_files(&conn, &audio).unwrap();
    library::rate_files(&conn, &[audio[0].clone(), notes.clone()], Some(4)).unwrap();
    library::rate_files(&conn, &[notes.clone()], Some(2)).unwrap();
    assert!(library::rate_files(&conn, &audio, Some(6)).is_err());
    let rows = library::list_files(&conn).unwrap();
    assert!(rows.iter().filter(|file| file.kind == "audio").all(|file| file.rating == Some(4)));
    assert_eq!(rows.iter().find(|file| &file.id == notes).unwrap().rating, Some(2));
}

fn snapshot(dir: &Path) -> HashMap<PathBuf, (String, SystemTime)> {
    let mut out = HashMap::new();
    for e in walkdir(dir) {
        out.insert(e.clone(), (hash_file(&e).unwrap(), fs::metadata(&e).unwrap().modified().unwrap()));
    }
    out
}

fn walkdir(dir: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    for e in fs::read_dir(dir).unwrap().flatten() {
        if e.path().is_dir() {
            out.extend(walkdir(&e.path()));
        } else {
            out.push(e.path());
        }
    }
    out
}

fn ids_by_name(conn: &Connection) -> HashMap<String, String> {
    library::list_files(conn).unwrap().into_iter().map(|f| (f.filename, f.id)).collect()
}

// ------------------------------------------------------------------ Test A: import and organise

#[test]
fn bulk_tempo_and_key_fill_prefers_tags_and_keeps_manual_values() {
    use vestige_core::filename_metadata;
    let (_tmp, conn, music, root) = setup();
    write_wav(&music.join("a 142bpm F#min.wav"), 0.5, 0.5, 11, 2);
    write_wav(&music.join("b 95bpm Amaj.wav"), 0.5, 0.5, 12, 2);
    do_scan(&conn, &root);
    let files = library::list_files(&conn).unwrap();
    let a = files.iter().find(|file| file.filename.starts_with("a ")).unwrap();
    let b = files.iter().find(|file| file.filename.starts_with("b ")).unwrap();
    conn.execute("UPDATE tracks SET bpm=NULL, key=NULL", []).unwrap();
    conn.execute("UPDATE files SET tag_bpm='130', tag_key='D minor' WHERE id=?1", [&a.id]).unwrap();
    library::update_tracks(&conn, &[b.track_id.clone().unwrap()], "bpm", &serde_json::json!(100)).unwrap();
    let report = filename_metadata::fill_bulk(&conn, &[a.id.clone(), b.id.clone()]).unwrap();
    assert_eq!((report.tracks, report.bpm, report.key), (2, 1, 2));
    let updated = library::list_files(&conn).unwrap();
    let a = updated.iter().find(|file| file.id == a.id).unwrap();
    let b = updated.iter().find(|file| file.id == b.id).unwrap();
    assert_eq!((a.bpm, a.key.as_deref(), a.bpm_source.as_deref()), (Some(130.0), Some("D minor"), Some("tag")));
    assert_eq!((b.bpm, b.key.as_deref(), b.key_source.as_deref()), (Some(100.0), Some("A major"), Some("filename")));
}

#[test]
fn folder_removal_can_drop_unused_embedded_artwork_and_keep_shared_covers() {
    use lofty::{config::WriteOptions, picture::{MimeType, Picture, PictureType}, prelude::*, tag::{Tag, TagType}};
    use vestige_core::artwork;
    let (tmp, conn, music, root) = setup();
    let second = tmp.path().join("other");
    fs::create_dir(&second).unwrap();
    let second_root = library::add_root(&conn, &path_str(&second), true, false).unwrap();
    let embed = |path: &Path, seed, pixels: &[u8]| {
        write_wav(path, 0.5, 0.5, seed, 2);
        let mut tag = Tag::new(TagType::Id3v2);
        tag.push_picture(Picture::new_unchecked(PictureType::CoverFront, Some(MimeType::Png), None, pixels.to_vec()));
        tag.save_to_path(path, WriteOptions::default()).unwrap();
        age(path);
    };
    let shared = b"\x89PNG\r\n\x1a\nshared";
    let unused = b"\x89PNG\r\n\x1a\nunused";
    let explicit = b"\x89PNG\r\n\x1a\nexplicit";
    embed(&music.join("shared.wav"), 1, shared);
    embed(&second.join("other.wav"), 2, shared);
    embed(&music.join("unused.wav"), 3, unused);
    embed(&music.join("explicit.wav"), 4, explicit);
    do_scan(&conn, &root);
    do_scan(&conn, &second_root);
    let covers = tmp.path().join("covers");
    artwork::cache_embedded(&conn, &covers, None, &AtomicBool::new(false)).unwrap();
    let kept_manual = artwork::import(&conn, &covers, explicit).unwrap();
    let before = snapshot(&music);
    assert_eq!(library::remove_root_with_artwork(&conn, &root, true).unwrap(), 1);
    let after = library::list_files(&conn).unwrap();
    assert_eq!(after.iter().filter(|f| f.kind == "artwork").count(), 2);
    assert!(after.iter().any(|f| f.id == kept_manual));
    assert!(after.iter().any(|f| f.filename == "other.wav" && f.cover_file_id.is_some()));
    assert_eq!(snapshot(&music), before);
    assert_eq!(fs::read_dir(covers).unwrap().count(), 3);
}

#[test]
fn video_templates_round_trip_editing_without_media_or_links() {
    use vestige_core::{video, video_timeline::{Caption, Studio, TextLayer, Timeline}};
    let conn = db::open_in_memory().unwrap();
    let draft = video::Draft {
        title: "Source project".into(),
        visual: video::Source::Indexed { id: "image".into() },
        audio: video::Source::External { path: "song.wav".into() },
        audio_start: 1.5, duration: 6.0,
        timeline: Timeline { music_at: 0.5, music_out: Some(4.0), text: vec![TextLayer {
            text: "{{song}}\n100%".into(), start: 1.0, end: 3.0, x: 0.5, y: 0.8,
            size: 44, colour: "#ffffff".into(), background: true,
        }], studio: Some(Studio {
            captions: vec![Caption { start: 1.0, end: 2.0, text: "Private line".into() }],
            caption_size: 34, caption_y: 0.7, speed: 1.5, look: "mono".into(),
            fade: 0.5, music: 0.85, background: 0.2,
        }), ..Default::default() },
        links: video::Links { track_id: Some("track".into()), ..Default::default() },
        ..Default::default()
    };
    let template = video::save_template(&conn, "Portrait teaser", draft).unwrap();
    let loaded = video::templates(&conn).unwrap();
    assert_eq!(loaded[0].id, template.id);
    assert_eq!(loaded[0].draft.timeline.text[0].text, "{{song}}\n100%");
    assert_eq!(loaded[0].draft.timeline.music_out, Some(4.0));
    assert_eq!(loaded[0].draft.audio_start, 1.5);
    let studio = loaded[0].draft.timeline.studio.as_ref().unwrap();
    assert_eq!(studio.speed, 1.5);
    assert!(studio.captions.is_empty());
    assert_eq!(studio.caption_size, 34);
    assert!(matches!(loaded[0].draft.visual, video::Source::None));
    assert!(matches!(loaded[0].draft.audio, video::Source::None));
    assert!(loaded[0].draft.links.track_id.is_none());
    video::remove_template(&conn, &template.id).unwrap();
    assert!(video::templates(&conn).unwrap().is_empty());
}

#[test]
fn caption_lanes_validate_separately_from_overlay_clips() {
    use vestige_core::video_timeline::Timeline;
    let mut timeline: Timeline = serde_json::from_value(serde_json::json!({
        "music_at": 0.0, "music_out": null, "text": [], "visual_start": 0.0,
        "studio": {"caption_size":32,"caption_y":0.9,"speed":1.0,"fade":0,
            "look":"mirror","music":1.0,"background":0.25,"captions":[]}
    })).unwrap();
    for i in 0..100 {
        timeline.studio.as_mut().unwrap().captions.push(vestige_core::video_timeline::Caption {
            start: i as f64, end: (i+1) as f64, text: format!("Line {i}"),
        });
    }
    timeline.validate(10.0).unwrap();
    timeline.studio.as_mut().unwrap().captions[2].start = 1.8;
    assert!(timeline.validate(10.0).is_err());
    timeline.studio.as_mut().unwrap().captions.clear();
    timeline.studio.as_mut().unwrap().look = "unknown".into();
    assert!(timeline.validate(10.0).is_err());
}

#[test]
fn video_project_links_round_trip_and_follow_indexed_paths() {
    use vestige_core::{collections, video};
    let (_tmp, conn, music, root) = setup();
    let source = music.join("glass.wav");
    write_wav(&source, 2.0, 0.5, 1, 2);
    write_other(&music.join("cover.png"), "indexed art fixture");
    do_scan(&conn, &root);
    let files = library::list_files(&conn).unwrap();
    let audio = files.iter().find(|f| f.kind == "audio").unwrap();
    let cover = files.iter().find(|f| f.kind == "artwork").unwrap();
    let collection = collections::save(&conn, None, "Video ideas").unwrap();
    let draft = video::Draft {
        title: "Glass clip".into(), visual: video::Source::Indexed { id: cover.id.clone() },
        audio: video::Source::Indexed { id: audio.id.clone() }, duration: 2.0,
        links: video::Links { track_id: audio.track_id.clone(), file_id: Some(audio.id.clone()), collection_id: Some(collection.clone()), ..Default::default() },
        ..Default::default()
    };
    let project = video::save(&conn, None, draft).unwrap();
    assert_eq!(project.draft.links.collection_id.as_deref(), Some(collection.as_str()));
    let renamed = music.join("glass final.wav");
    ops::execute(&conn, "rename", "Rename", &[OpSpec { action: Action::Move, src: path_str(&source), dst: path_str(&renamed) }]).unwrap();
    assert_eq!(video::get(&conn, &project.id).unwrap().audio_path.as_deref(), Some(path_str(&renamed).as_str()));
    collections::remove(&conn, &collection).unwrap();
    assert!(video::get(&conn, &project.id).unwrap().draft.links.collection_id.is_none());
    assert!(renamed.exists());
}

#[test]
fn collections_reference_tracks_without_moving_files() {
    use vestige_core::{autopilot, collections};
    let (_tmp, conn, music, root) = setup();
    write_wav(&music.join("glass.wav"), 1.0, 0.5, 1, 2);
    write_wav(&music.join("glass demo.wav"), 1.0, 0.5, 2, 2);
    do_scan(&conn, &root);
    let before = snapshot(&music);
    let files = library::list_files(&conn).unwrap();
    let tracks: Vec<String> = files.iter().filter_map(|f| f.track_id.clone()).collect();
    let a = collections::save(&conn, None, "EP ideas").unwrap();
    let b = collections::save(&conn, None, "Demos").unwrap();
    collections::set_members(&conn, &a, &tracks[..1], true).unwrap();
    collections::set_members(&conn, &b, &tracks, true).unwrap();
    let plan = autopilot::analyse(&conn).unwrap();
    let group = plan.suggestions.iter().find(|s| matches!(s, autopilot::Suggestion::GroupVersions { .. })).unwrap();
    let mut approved = serde_json::to_value(group).unwrap();
    approved["preferred_override"] = serde_json::json!("outside-the-group");
    assert!(autopilot::apply_reviewed(&conn, &[approved.clone()]).is_err());
    let demo = files.iter().find(|file| file.filename == "glass demo.wav").unwrap();
    approved["preferred_override"] = serde_json::json!(demo.id);
    let run = autopilot::apply_reviewed(&conn, &[approved]).unwrap();
    assert!(library::list_files(&conn).unwrap().iter().find(|file| file.id == demo.id).unwrap().preferred);
    let groups = collections::list(&conn).unwrap();
    assert_eq!(groups[0].track_ids, groups[1].track_ids);
    autopilot::undo_run(&conn, &run.run_id).unwrap();
    let groups = collections::list(&conn).unwrap();
    assert_eq!(groups.iter().find(|g| g.id == a).unwrap().track_ids, tracks[..1]);
    collections::remove(&conn, &a).unwrap();
    assert_eq!(collections::list(&conn).unwrap()[0].track_ids.len(), 2);
    assert_eq!(snapshot(&music), before);
}

#[test]
fn embedded_artwork_is_cached_and_manual_alternates_are_retained() {
    use lofty::{config::WriteOptions, picture::{MimeType, Picture, PictureType}, prelude::*, tag::{Tag, TagType}};
    use vestige_core::artwork;
    let (tmp, conn, music, root_id) = setup();
    let wav = music.join("room.wav");
    write_wav(&wav, 1.0, 0.5, 9, 2);
    let embedded = b"\x89PNG\r\n\x1a\nfront cover bytes";
    let mut tag = Tag::new(TagType::Id3v2);
    tag.push_picture(Picture::new_unchecked(PictureType::CoverFront, Some(MimeType::Png), None, embedded.to_vec()));
    tag.save_to_path(&wav, WriteOptions::default()).unwrap();
    age(&wav);
    do_scan(&conn, &root_id);
    let before = snapshot(&music);
    let store = tmp.path().join("covers");
    artwork::cache_embedded(&conn, &store, None, &AtomicBool::new(false)).unwrap();
    let file = library::list_files(&conn).unwrap().into_iter().find(|f| f.filename == "room.wav").unwrap();
    assert!(file.has_embedded_art);
    assert_eq!(fs::read(file.cover_path.unwrap()).unwrap(), embedded);
    let embedded_id = file.cover_file_id.unwrap();
    let track = file.track_id.unwrap();
    let first = artwork::import(&conn, &store, b"\x89PNG\r\n\x1a\nfirst manual cover").unwrap();
    let second = artwork::import(&conn, &store, b"\x89PNG\r\n\x1a\nsecond manual cover").unwrap();
    artwork::set_track_cover(&conn, &track, Some(&first)).unwrap();
    artwork::set_track_cover(&conn, &track, Some(&second)).unwrap();
    let variants = artwork::track_covers(&conn, &track).unwrap();
    assert_eq!(variants.len(), 3);
    assert!(variants.iter().any(|v| v.id == embedded_id && v.embedded));
    artwork::set_track_cover(&conn, &track, Some(&first)).unwrap();
    let read_track = || library::list_files(&conn).unwrap().into_iter().find(|f| f.id == file.id).unwrap();
    assert_eq!(read_track().cover_file_id.as_deref(), Some(first.as_str()));
    artwork::remove_track_cover(&conn, &track, &first).unwrap();
    assert_eq!(read_track().cover_file_id.as_deref(), Some(embedded_id.as_str()));
    assert_eq!(artwork::track_covers(&conn, &track).unwrap().len(), 2);

    // A library indexed by the previous build has no cached image and may have no picture flag.
    conn.execute("UPDATE files SET embedded_cover_file_id=NULL, embedded_art_checked=0, has_embedded_art=0 WHERE id=?1", [&file.id]).unwrap();
    artwork::cache_embedded(&conn, &store, None, &AtomicBool::new(false)).unwrap();
    assert_eq!(read_track().cover_file_id.as_deref(), Some(embedded_id.as_str()));
    assert!(read_track().has_embedded_art);
    assert_eq!(snapshot(&music), before);
}

#[test]
fn recording_dates_survive_grouping_and_undo() {
    use vestige_core::autopilot;
    let (_tmp, conn, music, root_id) = setup();
    write_wav(&music.join("glass.wav"), 1.0, 0.5, 9, 2);
    write_wav(&music.join("glass demo.wav"), 1.0, 0.5, 10, 2);
    do_scan(&conn, &root_id);
    let files = library::list_files(&conn).unwrap();
    let first = files[0].track_id.clone().unwrap();
    let second = files[1].track_id.clone().unwrap();
    assert!(files.iter().all(|file| file.made_on.is_none()));
    let change = |id: &String, date: &str| library::update_tracks(&conn, std::slice::from_ref(id), "made_on", &serde_json::json!(date));
    assert!(change(&first, "2025-02-29").is_err());
    change(&first, "2024-02-29").unwrap();
    conn.execute("UPDATE tracks SET isrc='TEST' WHERE id=?1", [&second]).unwrap();
    let plan = autopilot::analyse(&conn).unwrap();
    let group = plan.suggestions.iter().find(|s| matches!(s, autopilot::Suggestion::GroupVersions { .. })).unwrap();
    let apply = || autopilot::apply_reviewed(&conn, &[serde_json::to_value(group).unwrap()]);
    let run = apply().unwrap();
    assert!(library::list_files(&conn).unwrap().iter().all(|f| f.made_on.as_deref() == Some("2024-02-29") && f.isrc.as_deref() == Some("TEST")));
    autopilot::undo_run(&conn, &run.run_id).unwrap();
    for f in library::list_files(&conn).unwrap() {
        assert_eq!(f.made_on.is_some(), f.track_id.as_ref() == Some(&first));
        assert_eq!(f.isrc.is_some(), f.track_id.as_ref() == Some(&second));
    }
    change(&second, "2026-01-01").unwrap();
    assert!(apply().is_err());
}

#[test]
fn autopilot_preserves_alternate_covers_on_merge_and_restores_links_on_undo() {
    use vestige_core::{artwork, autopilot};
    let (tmp, conn, music, root_id) = setup();
    write_wav(&music.join("glass.wav"), 1.0, 0.5, 9, 2);
    write_wav(&music.join("glass demo.wav"), 1.0, 0.5, 10, 2);
    do_scan(&conn, &root_id);
    let files = library::list_files(&conn).unwrap();
    let mut expected = Vec::new();
    for (index, audio) in files.iter().enumerate() {
        let track = audio.track_id.as_deref().unwrap();
        let bytes = format!("\u{0089}PNG cover {index}");
        let image = artwork::import(&conn, &tmp.path().join("artwork"), &[b"\x89PNG\r\n\x1a\n".as_slice(), bytes.as_bytes()].concat()).unwrap();
        artwork::set_track_cover(&conn, track, Some(&image)).unwrap();
        expected.push((track, image));
    }
    let plan = autopilot::analyse(&conn).unwrap();
    let group = plan.suggestions.iter().find(|suggestion| matches!(suggestion, autopilot::Suggestion::GroupVersions { .. })).unwrap();
    let run = autopilot::apply_reviewed(&conn, &[serde_json::to_value(group).unwrap()]).unwrap();
    let track = library::list_files(&conn).unwrap().into_iter().find_map(|audio| audio.track_id).unwrap();
    assert_eq!(artwork::track_covers(&conn, &track).unwrap().len(), 2);
    autopilot::undo_run(&conn, &run.run_id).unwrap();
    for (track, image) in expected {
        let covers = artwork::track_covers(&conn, track).unwrap();
        assert_eq!(covers.len(), 1);
        assert_eq!(covers[0].id, image);
    }
}

#[test]
fn artwork_and_filename_metadata_follow_the_track() {
    use vestige_core::{artwork, filename_metadata, versions};
    let (tmp, conn, music, root_id) = setup();
    let name = "room 142bpm F#min.wav";
    write_wav(&music.join(name), 1.0, 0.5, 17, 2);
    write_wav(&music.join("room demo.wav"), 1.0, 0.5, 18, 2);
    do_scan(&conn, &root_id);
    let files = library::list_files(&conn).unwrap();
    let master = files.iter().find(|f| f.filename == name).unwrap();
    let demo = files.iter().find(|f| f.filename == "room demo.wav").unwrap();
    let track = master.track_id.as_deref().unwrap();
    assert_eq!(master.bpm, Some(142.0));
    assert_eq!(master.key.as_deref(), Some("F# minor"));
    assert_eq!(master.bpm_source.as_deref(), Some("filename"));
    library::update_tracks(&conn, &[track.into()], "bpm", &serde_json::json!(140)).unwrap();
    assert!(!filename_metadata::fill(&conn, &master.id).unwrap());
    assert_eq!(library::list_files(&conn).unwrap().iter().find(|f| f.id == master.id).unwrap().bpm, Some(140.0));

    let store = tmp.path().join("artwork");
    assert!(artwork::import(&conn, &store, b"not an image").is_err());
    let bytes = b"\x89PNG\r\n\x1a\ncover bytes";
    let cover = artwork::import(&conn, &store, bytes).unwrap();
    assert_eq!(artwork::import(&conn, &store, bytes).unwrap(), cover);
    assert!(artwork::set_track_cover(&conn, track, Some(&demo.id)).is_err());
    artwork::set_track_cover(&conn, track, Some(&cover)).unwrap();
    let target = versions::merge_files(&conn, &[master.id.clone(), demo.id.clone()]).unwrap();
    let files = library::list_files(&conn).unwrap();
    let versions = files.iter().filter(|f| f.track_id.as_deref() == Some(&target)).collect::<Vec<_>>();
    assert_eq!(versions.len(), 2);
    for version in versions {
        assert_eq!(version.cover_file_id.as_deref(), Some(cover.as_str()));
        assert_eq!(fs::read(version.cover_path.as_ref().unwrap()).unwrap(), bytes);
    }
}

#[test]
fn autopilot_rejects_unreviewed_members_and_keeps_later_edits() {
    use vestige_core::autopilot;
    let (_tmp, conn, music, root_id) = setup();
    write_wav(&music.join("empty hall.wav"), 1.0, 0.5, 13, 2);
    write_wav(&music.join("empty hall master.wav"), 1.0, 0.5, 14, 2);
    do_scan(&conn, &root_id);
    let approve_group = || {
        let plan = autopilot::analyse(&conn).unwrap();
        serde_json::to_value(plan.suggestions.into_iter().find(|s| matches!(s, autopilot::Suggestion::GroupVersions { .. })).unwrap()).unwrap()
    };
    let reviewed = approve_group();
    write_wav(&music.join("empty hall demo.wav"), 1.0, 0.5, 15, 2);
    do_scan(&conn, &root_id);
    assert!(autopilot::apply_reviewed(&conn, &[reviewed]).is_err());
    assert!(library::list_files(&conn).unwrap().iter().all(|f| f.versions == 1));
    let run = autopilot::apply_reviewed(&conn, &[approve_group()]).unwrap();
    let track = library::list_files(&conn).unwrap()[0].track_id.clone().unwrap();
    library::update_tracks(&conn, &[track], "notes", &serde_json::json!("keep my edit")).unwrap();
    assert!(autopilot::undo_run(&conn, &run.run_id).is_err());
    assert!(library::list_files(&conn).unwrap().iter().all(|f| f.notes.as_deref() == Some("keep my edit")));
}

// ------------------------------------------------------------------ Test D: distributor preparation

#[test]
#[cfg(windows)]
fn d_distributor_checks_explain_blockers_and_packaging_converts_copies() {
    use vestige_core::releases::{self, Draft, DraftTrack, PackageOptions};
    use vestige_core::distributors as routenote;
    let (_tmp, conn, music, root_id) = setup();
    for (i, n) in ["one", "two", "three", "four", "five"].iter().enumerate() {
        write_wav(&music.join(format!("{n} master.wav")), 0.6, 0.5, 40 + i as u32, if i == 4 { 1 } else { 2 });
    }
    let mut png = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
    png.extend_from_slice(&[0, 0, 2, 0x58, 0, 0, 2, 0x58, 8, 2, 0, 0, 0]); // 600 x 600
    fs::write(music.join("cover.png"), png).unwrap();
    age(&music.join("cover.png"));
    // A JPEG header announcing 3000 x 3000, three components. Enough for the header check.
    fs::write(music.join("cover-3000.jpg"), [0xFF, 0xD8, 0xFF, 0xE0, 0, 4, 1, 2, 0xFF, 0xC0, 0, 17, 8, 0x0B, 0xB8, 0x0B, 0xB8, 3, 0, 0]).unwrap();
    age(&music.join("cover-3000.jpg"));
    do_scan(&conn, &root_id);
    let ids = ids_by_name(&conn);
    let artist = library::create_artist(&conn, "Example Release Artist").unwrap();
    let track = |n: &str| DraftTrack { file_id: Some(ids[&format!("{n} master.wav")].clone()), ..Default::default() };
    let draft = Draft {
        title: "Five Rooms".into(), kind: "ep".into(), artist_id: Some(artist), artwork_id: Some(ids["cover.png"].clone()), genre: "Industrial".into(),
        upc: "036000291453".into(), distributor: "routenote".into(),
        tracks: vec![track("one"), DraftTrack { isrc: Some("nonsense".into()), ..track("two") }, track("three"), track("four"), track("five")],
        ..Default::default()
    };
    let saved = releases::save(&conn, None, draft).unwrap();
    assert_eq!(saved.draft.distribution_status, "draft");

    let report = routenote::check(&conn, &saved.id, false).unwrap();
    let has = |r: &routenote::Report, code: &str| r.checks.iter().filter(|c| c.code == code).count();
    assert!(!report.ready && report.score < 60);
    assert_eq!(has(&report, "audio_format"), 5, "WAV masters are flagged, and flagged as convertible");
    assert!(report.checks.iter().filter(|c| c.code == "audio_format").all(|c| c.convertible && c.level == "blocker"));
    assert!(report.checks.iter().any(|c| c.code == "audio_format" && c.scope == "Track 5" && c.message.contains("mono")));
    assert_eq!((has(&report, "upc"), has(&report, "isrc"), has(&report, "cover_format"), has(&report, "explicit")), (1, 1, 1, 5));
    assert_eq!((has(&report, "language"), has(&report, "date"), has(&report, "copyright")), (1, 1, 1));

    // Fix the metadata. Identifiers are cleared rather than "corrected": nothing is invented.
    let mut draft = releases::get(&conn, &saved.id).unwrap().draft;
    draft.upc.clear();
    draft.language = "Instrumental".into();
    draft.copyright = "2026 Example Release Artist".into();
    draft.release_date = Some(vestige_core::rename::ymd(vestige_core::now_ms() + 30 * 86_400_000));
    draft.artwork_id = Some(ids["cover-3000.jpg"].clone());
    for t in &mut draft.tracks {
        t.isrc = None;
        t.explicit = Some("clean".into());
    }
    let saved = releases::save(&conn, Some(&saved.id), draft).unwrap();
    let report = routenote::check(&conn, &saved.id, false).unwrap();
    assert_eq!(report.checks.iter().filter(|c| c.level == "blocker").count(), 5, "only the audio format remains: {:?}", report.checks);
    let preview = routenote::check(&conn, &saved.id, true).unwrap();
    assert!(preview.ready && has(&preview, "will_convert") == 1, "{:?}", preview.checks);
    assert!(preview.checks.iter().all(|c| c.level != "warning"), "{:?}", preview.checks);

    if std::process::Command::new("ffmpeg").arg("-version").output().is_err() {
        eprintln!("ffmpeg not on PATH: conversion half of this test skipped");
        return;
    }
    let before = snapshot(&music);
    let destination = tempfile::tempdir().unwrap();
    let packed = releases::package_with(&conn, &saved.id, destination.path(), PackageOptions { convert: true, zip: true }).unwrap();
    assert_eq!(packed.converted, 5);
    assert_eq!(before, snapshot(&music), "originals are only read");
    let folder = Path::new(&packed.folder);
    for (i, n) in ["one", "two", "three", "four", "five"].iter().enumerate() {
        // Package names use the public title, without the "master" marker.
        let flac = folder.join(format!("Audio/{:02} - {n}.flac", i + 1));
        let info = vestige_core::probe::probe_audio(&flac).unwrap();
        assert_eq!((info.sample_rate, info.bit_depth, info.channels), (Some(44_100), Some(16), Some(2)), "{n}");
        assert!((info.duration_ms.unwrap() - 600).abs() <= 60);
    }
    assert!(folder.join("cover.jpg").is_file());
    let check_text = fs::read_to_string(folder.join("distributor-check.txt")).unwrap();
    assert!(check_text.contains("no blockers found") && check_text.contains("Advisory only"));
    let csv = fs::read_to_string(folder.join("metadata.csv")).unwrap();
    assert!(csv.lines().nth(1).unwrap().ends_with("\"\",\"clean\""), "{csv}");
    let packaged_release=releases::get(&conn,&saved.id).unwrap();
    assert_eq!(packaged_release.draft.distribution_status, "packaged");
    assert!(packaged_release.packaged_at.is_some());
    assert!(packaged_release.changed_fields.is_empty());
    conn.execute("UPDATE releases SET genre='Changed genre' WHERE id=?1",[&saved.id]).unwrap();
    assert!(releases::get(&conn,&saved.id).unwrap().changed_fields.contains(&"genre".to_string()));
    conn.execute("UPDATE releases SET genre=?2 WHERE id=?1",rusqlite::params![saved.id,packaged_release.draft.genre]).unwrap();

    // The ZIP holds exactly the package, and a second run refuses to overwrite either output.
    let zip_path = packed.zip.unwrap();
    let mut archive = zip::ZipArchive::new(fs::File::open(&zip_path).unwrap()).unwrap();
    let names: Vec<String> = (0..archive.len()).map(|i| archive.by_index(i).unwrap().name().to_string()).collect();
    assert_eq!(names.len(), walkdir(folder).len());
    assert!(names.contains(&"Five Rooms/Audio/05 - five.flac".to_string()) && names.contains(&"Five Rooms/metadata.json".to_string()), "{names:?}");
    assert!(releases::package_with(&conn, &saved.id, destination.path(), PackageOptions { convert: true, zip: true }).is_err());

    assert_eq!(fs::read_dir(destination.path()).unwrap().count(), 2);
    // The archive keeps the original masters, never the converted copies, plus metadata and credits.
    let archived = releases::archive(&conn, &saved.id, destination.path()).unwrap();
    let mut zipped = zip::ZipArchive::new(fs::File::open(&archived.zip).unwrap()).unwrap();
    let names: Vec<String> = (0..zipped.len()).map(|i| zipped.by_index(i).unwrap().name().to_string()).collect();
    assert!(names.contains(&"Five Rooms/01 - one/one master.wav".to_string()), "{names:?}");
    assert!(names.contains(&"Five Rooms/credits.txt".to_string()) && names.contains(&"Five Rooms/cover.jpg".to_string()), "{names:?}");
    assert_eq!(archived.without_project, [1, 2, 3, 4, 5]);
    assert_eq!(before, snapshot(&music), "archiving only reads");
    assert_eq!(fs::read_dir(destination.path()).unwrap().count(), 3, "package folder, package ZIP and archive");
    let second = releases::archive(&conn, &saved.id, destination.path()).unwrap();
    assert!(second.zip.ends_with("Five Rooms archive 2.zip"), "an existing archive is never overwritten");
}

#[test]
#[cfg(windows)]
fn d_distributor_profiles_are_selectable_editable_and_drive_packaging() {
    use vestige_core::distributors::{self, AudioRules, Convert, CoverRules, Profile};
    use vestige_core::releases::{self, Draft, DraftTrack, PackageOptions};
    let (_tmp, conn, music, root_id) = setup();
    write_wav(&music.join("solo.wav"), 0.5, 0.5, 60, 1); // mono, 16-bit, 44.1 kHz
    let mut png = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
    png.extend_from_slice(&[0, 0, 0x0B, 0xB8, 0, 0, 0x0B, 0xB8, 8, 2, 0, 0, 0]); // 3000 x 3000
    fs::write(music.join("cover.png"), png).unwrap();
    age(&music.join("cover.png"));
    do_scan(&conn, &root_id);
    let ids = ids_by_name(&conn);
    let artist = library::create_artist(&conn, "Profile artist").unwrap();
    let saved = releases::save(&conn, None, Draft {
        title: "Solo".into(), kind: "single".into(), artist_id: Some(artist), artwork_id: Some(ids["cover.png"].clone()), genre: "Ambient".into(),
        tracks: vec![DraftTrack { file_id: Some(ids["solo.wav"].clone()), ..Default::default() }],
        ..Default::default()
    }).unwrap();

    // No distributor: a WAV master and a PNG cover are fine, and nothing distributor-specific is demanded.
    let basic = distributors::check(&conn, &saved.id, false).unwrap();
    assert_eq!(basic.profile.id, "none");
    assert!(basic.ready && basic.checks.iter().all(|c| c.level != "blocker" && c.level != "warning"), "{:?}", basic.checks);

    // The same release against RouteNote is blocked, by that profile's rules.
    let mut draft = releases::get(&conn, &saved.id).unwrap().draft;
    draft.distributor = "routenote".into();
    releases::save(&conn, Some(&saved.id), draft).unwrap();
    let rn = distributors::check(&conn, &saved.id, false).unwrap();
    assert!(!rn.ready && rn.checks.iter().any(|c| c.code == "cover_format" && c.message.contains("RouteNote asks for JPG")));

    // A user-made profile for a WAV-based distributor: PNG or JPG cover of at least 1600, mono converted to stereo WAV.
    assert!(distributors::list(&conn).unwrap().iter().all(|p| p.builtin));
    let custom = distributors::save(&conn, Profile {
        id: "my-distro".into(), name: "My Distro".into(), version: "2026-11-11".into(),
        audio: AudioRules {
            formats: vec!["WAV".into(), ".flac".into()], sample_rate_min: Some(44_100), sample_rate_max: Some(96_000), bit_depths: vec![16, 24],
            stereo_required: true, mp3_min_kbps: None, convert: Some(Convert { format: "wav".into(), sample_rate: 44_100, bit_depth: 16 }),
        },
        cover: CoverRules { formats: vec!["jpeg".into(), "png".into()], min_side: Some(1600), max_side: None, square: true, rgb: true, max_mb: None },
        required: vec!["explicit".into()],
        ..Default::default()
    }).unwrap();
    assert_eq!(custom.audio.formats, vec!["wav", "flac"], "formats are normalised");
    assert!(distributors::save(&conn, Profile { id: "bad".into(), name: "Bad".into(), required: vec!["shoe_size".into()], ..Default::default() }).is_err());
    assert!(distributors::save(&conn, Profile { id: "none".into(), name: "x".into(), ..Default::default() }).is_err());

    let mut draft = releases::get(&conn, &saved.id).unwrap().draft;
    draft.distributor = "my-distro".into();
    draft.tracks[0].explicit = Some("clean".into());
    releases::save(&conn, Some(&saved.id), draft).unwrap();
    let mine = distributors::check(&conn, &saved.id, false).unwrap();
    let blockers: Vec<_> = mine.checks.iter().filter(|c| c.level == "blocker").collect();
    assert_eq!(blockers.len(), 1, "{:?}", mine.checks);
    assert!(blockers[0].convertible && blockers[0].message.contains("My Distro") && blockers[0].message.contains("mono"));
    assert!(blockers[0].fix.as_deref().unwrap().contains("16-bit 44.1 kHz stereo WAV"));

    if std::process::Command::new("ffmpeg").arg("-version").output().is_ok() {
        let destination = tempfile::tempdir().unwrap();
        // Without conversion the package would not meet the profile, but "as is" packaging is still the user's call.
        let packed = releases::package_with(&conn, &saved.id, destination.path(), PackageOptions { convert: true, zip: false }).unwrap();
        let wav = Path::new(&packed.folder).join("Audio/01 - solo.wav");
        let info = vestige_core::probe::probe_audio(&wav).unwrap();
        assert_eq!((packed.converted, info.channels, info.sample_rate, info.bit_depth), (1, Some(2), Some(44_100), Some(16)));
        assert_ne!(fs::read(&wav).unwrap(), fs::read(music.join("solo.wav")).unwrap());
        assert!(fs::read_to_string(Path::new(&packed.folder).join("distributor-check.txt")).unwrap().starts_with("My Distro"));
    }

    // Editing a built-in stores an override; removing the override restores the shipped rules.
    let mut edited = distributors::get(&conn, "routenote").unwrap();
    edited.cover.formats.push("png".into());
    distributors::save(&conn, edited).unwrap();
    assert!(!distributors::get(&conn, "routenote").unwrap().builtin);
    distributors::remove(&conn, "routenote").unwrap();
    let restored = distributors::get(&conn, "routenote").unwrap();
    assert!(restored.builtin && restored.cover.formats == vec!["jpeg"]);

    // Removing a user profile sends its releases back to basic checks instead of leaving them dangling.
    distributors::remove(&conn, "my-distro").unwrap();
    assert_eq!(releases::get(&conn, &saved.id).unwrap().draft.distributor, "");
    assert_eq!(distributors::check(&conn, &saved.id, false).unwrap().profile.id, "none");
}

#[test]
fn release_draft_pins_versions_titles_and_order_across_rescans() {
    use vestige_core::releases::{self, Draft, DraftTrack};
    let (_tmp, conn, music, root_id) = setup();
    write_wav(&music.join("room demo.wav"), 1.0, 0.5, 20, 2);
    write_wav(&music.join("room master.wav"), 1.0, 0.5, 21, 2);
    write_wav(&music.join("second.wav"), 1.0, 0.5, 22, 2);
    write_other(&music.join("cover.png"), "test artwork bytes");
    do_scan(&conn, &root_id);
    let ids = ids_by_name(&conn);
    let master = ids["room master.wav"].clone();
    let track_id = vestige_core::versions::merge_files(&conn, &[ids["room demo.wav"].clone(), master.clone()]).unwrap();
    library::update_tracks(&conn, &[track_id.clone()], "final_title", &serde_json::json!("Night Drive")).unwrap();
    let artist = library::create_artist(&conn, "Release artist").unwrap();
    let before = snapshot(&music);
    let saved = releases::save(&conn, None, Draft {
        title: "The EP".into(), kind: "ep".into(), artist_id: Some(artist.clone()),
        artwork_id: Some(ids["cover.png"].clone()), genre: "Electronic".into(),
        tracks: vec![
            DraftTrack { file_id: Some(master.clone()), ..Default::default() },
            DraftTrack { file_id: Some(ids["second.wav"].clone()), title_override: Some("Closing".into()), ..Default::default() },
        ],
        ..Default::default()
    }).unwrap();
    assert_eq!(saved.draft.tracks[0].default_title, "Night Drive");
    assert_eq!(saved.draft.tracks[1].title_override.as_deref(), Some("Closing"));
    assert!(saved.issues.is_empty(), "{:?}", saved.issues);
    #[cfg(windows)]
    {
        let destination = tempfile::tempdir().unwrap();
        let output = releases::package(&conn, &saved.id, destination.path()).unwrap();
        let changed = || releases::get(&conn, &saved.id).unwrap().issues.iter().any(|s| s.contains("Changed since packaging"));
        assert!(!changed());
        conn.execute_batch("SAVEPOINT revision").unwrap();
        conn.execute("UPDATE releases SET title=title||' revision' WHERE id=?1", [&saved.id]).unwrap();
        assert!(changed());
        conn.execute_batch("ROLLBACK TO revision; RELEASE revision").unwrap();
        assert_eq!(fs::read(output.join("Audio/01 - Night Drive.wav")).unwrap(), fs::read(music.join("room master.wav")).unwrap());
        assert_eq!(fs::read(output.join("cover.png")).unwrap(), fs::read(music.join("cover.png")).unwrap());
        let metadata: serde_json::Value = serde_json::from_slice(&fs::read(output.join("metadata.json")).unwrap()).unwrap();
        assert_eq!(metadata["tracks"][1]["title"], "Closing");
        assert!(fs::read_to_string(output.join("tracklist.txt")).unwrap().contains("02. Closing"));
        assert!(releases::package(&conn, &saved.id, destination.path()).is_err());
        assert_eq!(fs::read_dir(destination.path()).unwrap().count(), 1);
    }

    vestige_core::versions::set_preferred(&conn, &ids["room demo.wav"]).unwrap();
    library::update_tracks(&conn, &[track_id], "title", &serde_json::json!("Different sketch name")).unwrap();
    let mut draft = releases::get(&conn, &saved.id).unwrap().draft;
    draft.tracks.swap(0, 1);
    let saved = releases::save(&conn, Some(&saved.id), draft).unwrap();
    assert_eq!(saved.draft.tracks[1].file_id.as_deref(), Some(master.as_str()));
    assert_eq!(saved.draft.tracks[1].default_title, "Night Drive");
    assert_eq!(snapshot(&music), before);
    library::remove_artist(&conn, &artist).unwrap();
    library::remove_from_library(&conn, &[master]).unwrap();
    let updated = releases::get(&conn, &saved.id).unwrap();
    assert!(updated.draft.artist_id.is_none());
    assert_eq!(updated.draft.tracks[1].default_title, "Night Drive");
    assert!(updated.draft.tracks[1].file_id.is_none());
    assert!(updated.issues.iter().any(|issue| issue.contains("audio")));
    #[cfg(windows)]
    {
        let destination = tempfile::tempdir().unwrap();
        assert!(releases::package(&conn, &saved.id, destination.path()).is_err());
        assert_eq!(fs::read_dir(destination.path()).unwrap().count(), 0);
    }
    assert_eq!(snapshot(&music), before);
    releases::remove(&conn, &saved.id).unwrap();
    assert!(releases::list(&conn).unwrap().is_empty());
}

#[test]
fn final_title_round_trips_independently_of_working_title_and_filename() {
    let (_tmp, conn, music, root_id) = setup();
    let path = music.join("demo export.wav");
    write_wav(&path, 1.0, 0.5, 1, 2);
    do_scan(&conn, &root_id);
    let track_id = library::list_files(&conn).unwrap()[0].track_id.clone().unwrap();
    let ids = [track_id];
    let before = snapshot(&music);
    library::update_tracks(&conn, &ids, "title", &serde_json::json!("Room sketch")).unwrap();
    library::update_tracks(&conn, &ids, "final_title", &serde_json::json!("Night Drive")).unwrap();
    do_scan(&conn, &root_id);
    let rows = library::list_files(&conn).unwrap();
    assert_eq!(rows[0].title.as_deref(), Some("Room sketch"));
    assert_eq!(serde_json::to_value(&rows[0]).unwrap()["final_title"], "Night Drive");
    assert_eq!(rows[0].filename, "demo export.wav");
    assert_eq!(snapshot(&music), before);
    let renamed = music.join("studio bounce.wav");
    let report = ops::execute(&conn, "rename", "Rename export", &[OpSpec {
        action: Action::Move,
        src: path_str(&path),
        dst: path_str(&renamed),
    }]).unwrap();
    assert_eq!(report.status, "done");
    let rows = library::list_files(&conn).unwrap();
    assert_eq!(rows[0].title.as_deref(), Some("Room sketch"));
    assert_eq!(rows[0].final_title.as_deref(), Some("Night Drive"));
    assert_eq!(rows[0].filename, "studio bounce.wav");
    library::update_tracks(&conn, &ids, "final_title", &serde_json::Value::Null).unwrap();
    let rows = library::list_files(&conn).unwrap();
    assert!(serde_json::to_value(&rows[0]).unwrap()["final_title"].is_null());
}

#[test]
fn copy_preserves_a_preexisting_file_at_the_old_staging_path() {
    let (_tmp, conn, music, _) = setup();
    let src = music.join("mix.wav");
    let dst = music.join("copy.wav");
    let existing = music.join("copy.wav.vestige-part");
    fs::write(&src, b"source").unwrap();
    fs::write(&existing, b"unrelated file").unwrap();
    let report = ops::execute(&conn, "copy", "Copy mix", &[ops::OpSpec {
        action: ops::Action::Copy,
        src: path_str(&src),
        dst: path_str(&dst),
    }]).unwrap();
    assert_eq!(report.status, "done");
    assert_eq!(fs::read(&dst).unwrap(), b"source");
    assert_eq!(fs::read(&existing).unwrap(), b"unrelated file");
}

#[test]
fn a_scans_100_mixed_files_without_touching_them() {
    let (_tmp, conn, music, root_id) = setup();
    fs::create_dir_all(music.join("exports/old")).unwrap();
    fs::create_dir_all(music.join(".hidden")).unwrap();
    for i in 0..80u32 {
        let dir = if i % 3 == 0 { music.join("exports") } else if i % 7 == 0 { music.join("exports/old") } else { music.clone() };
        write_wav(&dir.join(format!("track {i:02}.wav")), 0.2, 0.5, i, if i % 2 == 0 { 2 } else { 1 });
    }
    for i in 0..8 {
        write_other(&music.join(format!("project {i}.flp")), &format!("FLhd fake project {i}"));
        write_other(&music.join(format!("cover {i}.png")), &format!("not really a png {i}"));
    }
    for i in 0..4 {
        write_other(&music.join(format!("lyrics {i}.txt")), &format!("words {i}"));
    }
    write_other(&music.join("ignored.exe"), "not indexed");
    write_other(&music.join(".hidden/secret.wav"), "skipped folder");

    let before = snapshot(&music);
    let mut ticks = 0;
    let sum = scan::scan_root(&conn, &root_id, &AtomicBool::new(false), &mut |_| ticks += 1).unwrap();
    assert_eq!(sum.status, "done");
    assert_eq!(sum.seen, 100);
    assert_eq!(sum.added, 100);
    assert!(sum.errors.is_empty(), "{:?}", sum.errors);
    assert!(ticks >= 100, "progress was reported per file");

    // Originals untouched: same bytes, same modification times, no extra files.
    assert_eq!(before, snapshot(&music));

    let files = library::list_files(&conn).unwrap();
    assert_eq!(files.len(), 100);
    let audio: Vec<_> = files.iter().filter(|f| f.kind == "audio").collect();
    assert_eq!(audio.len(), 80);
    assert_eq!(files.iter().filter(|f| f.kind == "project").count(), 8);
    let f = audio.iter().find(|f| f.filename == "track 02.wav").unwrap();
    assert_eq!(f.sample_rate, Some(44_100));
    assert_eq!(f.bit_depth, Some(16));
    assert_eq!(f.channels, Some(2));
    assert!((f.duration_ms.unwrap() - 200).abs() <= 5);
    assert_eq!(f.title.as_deref(), Some("track 02"));
    assert!(f.track_id.is_some());
    assert!(f.hash.is_some());

    // Tagging and metadata edits.
    let track = f.track_id.clone().unwrap();
    library::add_tag(&conn, &[track.clone()], "dark").unwrap();
    library::update_tracks(&conn, &[track.clone()], "status", &serde_json::json!("master")).unwrap();
    library::update_tracks(&conn, &[track.clone()], "bpm", &serde_json::json!(140)).unwrap();
    assert!(library::update_tracks(&conn, &[track.clone()], "status", &serde_json::json!("nonsense")).is_err());
    assert!(library::update_tracks(&conn, &[track.clone()], "id", &serde_json::json!("x")).is_err());
    let f = library::list_files(&conn).unwrap().into_iter().find(|f| f.filename == "track 02.wav").unwrap();
    assert_eq!(f.tags, vec!["dark"]);
    assert_eq!(f.status.as_deref(), Some("master"));
    assert_eq!(f.bpm, Some(140.0));
}

#[test]
fn a_rescan_is_incremental_and_tracks_changes() {
    let (_tmp, conn, music, root_id) = setup();
    for i in 0..10u32 {
        write_wav(&music.join(format!("song {i}.wav")), 0.1, 0.4, i, 1);
    }
    assert_eq!(do_scan(&conn, &root_id).added, 10);

    let again = do_scan(&conn, &root_id);
    assert_eq!((again.added, again.updated, again.unchanged, again.missing), (0, 0, 10, 0));

    // Keep the user's metadata when a file is moved or renamed outside VESTIGE.
    let ids = ids_by_name(&conn);
    let moved_track = library::list_files(&conn).unwrap().into_iter().find(|f| f.filename == "song 3.wav").unwrap().track_id.unwrap();
    library::update_tracks(&conn, &[moved_track.clone()], "title", &serde_json::json!("night drive")).unwrap();
    fs::create_dir(music.join("sub")).unwrap();
    fs::rename(music.join("song 3.wav"), music.join("sub/renamed elsewhere.wav")).unwrap();

    conn.execute("UPDATE files SET lufs=-11.0, true_peak_db=-1.0", []).unwrap();
    write_wav(&music.join("song 4.wav"), 0.3, 0.9, 99, 1); // re-exported over itself
    fs::remove_file(music.join("song 5.wav")).unwrap(); // deleted outside VESTIGE
    write_wav(&music.join("brand new.wav"), 0.1, 0.2, 500, 1);

    let s = do_scan(&conn, &root_id);
    assert_eq!((s.moved, s.updated, s.missing, s.added), (1, 1, 1, 1), "{s:?}");

    let files = library::list_files(&conn).unwrap();
    let moved = files.iter().find(|f| f.filename == "renamed elsewhere.wav").unwrap();
    assert_eq!(moved.id, ids["song 3.wav"], "same stable file id after an external move");
    assert_eq!(moved.title.as_deref(), Some("night drive"));
    assert_eq!(moved.original_filename, "song 3.wav");
    assert_eq!((moved.lufs, moved.true_peak_db), (Some(-11.0), Some(-1.0)));
    let replaced = files.iter().find(|f| f.filename == "song 4.wav").unwrap();
    assert_eq!((replaced.lufs, replaced.true_peak_db), (None, None), "never reuse readings from an old bounce");
    assert!(files.iter().find(|f| f.filename == "song 5.wav").unwrap().missing);
    assert!((files.iter().find(|f| f.filename == "song 4.wav").unwrap().duration_ms.unwrap() - 300).abs() <= 5);

    // A missing file that comes back is recognised again.
    write_wav(&music.join("song 5.wav"), 0.1, 0.4, 5, 1);
    do_scan(&conn, &root_id);
    assert!(!library::list_files(&conn).unwrap().iter().find(|f| f.filename == "song 5.wav").unwrap().missing);
}

#[test]
fn a_skips_exports_still_being_written_and_reports_duplicates() {
    let (_tmp, conn, music, root_id) = setup();
    write_wav(&music.join("done.wav"), 0.1, 0.5, 1, 1);
    fs::copy(music.join("done.wav"), music.join("done copy.wav")).unwrap();
    age(&music.join("done copy.wav"));
    fs::write(music.join("exporting.wav"), b"RIFF....partial").unwrap(); // modified just now

    let s = do_scan(&conn, &root_id);
    assert_eq!((s.added, s.deferred), (2, 1));
    let files = library::list_files(&conn).unwrap();
    assert!(files.iter().all(|f| f.copies == 2), "byte-identical files are flagged as copies of each other");

    age(&music.join("exporting.wav"));
    let s = do_scan(&conn, &root_id);
    assert_eq!((s.added, s.deferred), (1, 0));
    // An unreadable/corrupt audio file is still indexed, with the reason recorded.
    let bad = library::list_files(&conn).unwrap().into_iter().find(|f| f.filename == "exporting.wav").unwrap();
    assert!(bad.probe_error.is_some() || bad.duration_ms.is_none());
}

#[test]
fn a_unreachable_folder_does_not_mark_everything_missing() {
    let (_tmp, conn, music, root_id) = setup();
    write_wav(&music.join("a.wav"), 0.1, 0.5, 1, 1);
    do_scan(&conn, &root_id);
    let parked = music.with_file_name("music-unplugged");
    fs::rename(&music, &parked).unwrap(); // simulates a disconnected drive
    assert!(scan::scan_root(&conn, &root_id, &AtomicBool::new(false), &mut |_| {}).is_err());
    assert!(!library::list_files(&conn).unwrap()[0].missing);
    assert!(!library::list_roots(&conn).unwrap()[0].reachable);
    assert_eq!(library::list_scans(&conn, 5).unwrap()[0].status, "failed");
}

#[test]
fn a_cancelled_scan_keeps_partial_results_and_marks_nothing_missing() {
    let (_tmp, conn, music, root_id) = setup();
    for i in 0..6u32 {
        write_wav(&music.join(format!("t{i}.wav")), 0.05, 0.5, i, 1);
    }
    do_scan(&conn, &root_id);
    fs::remove_file(music.join("t0.wav")).unwrap();
    let cancel = AtomicBool::new(false);
    let mut n = 0;
    let s = scan::scan_root(&conn, &root_id, &cancel, &mut |p| {
        if p.phase == "indexing" {
            n += 1;
            if n == 2 {
                cancel.store(true, std::sync::atomic::Ordering::Relaxed);
            }
        }
    })
    .unwrap();
    assert_eq!(s.status, "cancelled");
    assert_eq!(s.missing, 0);
}

#[test]
fn rejects_system_folders_and_implicit_whole_drives() {
    let conn = db::open_in_memory().unwrap();
    assert!(library::add_root(&conn, "C:\\Windows", true, false).is_err());
    assert!(library::add_root(&conn, "C:\\Program Files\\Something", true, false).is_err());
    assert!(library::add_root(&conn, "C:\\", true, false).is_err());
    assert!(library::add_root(&conn, "relative\\path", true, false).is_err());
}

// ------------------------------------------------------------------ Test B: rename

#[test]
fn b_template_rename_with_preview_conflicts_and_undo() {
    let (_tmp, conn, music, root_id) = setup();
    let names: Vec<String> = (0..20).map(|i| format!("export_{i:02}.wav")).collect();
    for (i, n) in names.iter().enumerate() {
        write_wav(&music.join(n), 0.05, 0.5, i as u32, 1);
    }
    do_scan(&conn, &root_id);

    let example_artist = library::create_artist(&conn, "Example Artist").unwrap();
    let files = library::list_files(&conn).unwrap();
    let by_name: HashMap<_, _> = files.iter().map(|f| (f.filename.clone(), f)).collect();
    let ordered: Vec<String> = names.iter().map(|n| by_name[n].id.clone()).collect();
    let tracks: Vec<String> = names.iter().map(|n| by_name[n].track_id.clone().unwrap()).collect();

    library::update_tracks(&conn, &tracks, "artist_id", &serde_json::json!(example_artist)).unwrap();
    library::update_tracks(&conn, &tracks, "status", &serde_json::json!("master")).unwrap();
    // Two tracks share a title -> their new names collide. One title is illegal on Windows.
    library::update_tracks(&conn, &tracks[0..2], "title", &serde_json::json!("night drive")).unwrap();
    library::update_tracks(&conn, &tracks[2..3], "title", &serde_json::json!("what? why: now")).unwrap();
    library::update_tracks(&conn, &tracks[3..4], "title", &serde_json::json!("夜の部屋")).unwrap();

    let spec = RenameSpec { template: "{artist} - {title} [{status}]".into(), ..Default::default() };
    let plan = rename::preview(&conn, &ordered, &spec).unwrap();
    assert_eq!(plan.len(), 20);
    assert!(plan[0].problem.as_deref().unwrap().contains("same name"));
    assert!(plan[1].problem.is_some());
    assert!(plan[2].problem.as_deref().unwrap().contains("does not allow"));
    assert_eq!(plan[3].new_name, "Example Artist - 夜の部屋 [MASTER].wav");
    assert_eq!(plan[4].new_name, "Example Artist - export 04 [MASTER].wav");
    assert!(plan[3..].iter().all(|p| p.problem.is_none() && p.changed));
    // A preview changes nothing on disk.
    assert!(names.iter().all(|n| music.join(n).is_file()));

    let before = snapshot(&music);
    let report = ops::apply_plan(&conn, Action::Move, "rename", "Rename 17 files", &plan).unwrap();
    assert_eq!((report.status.as_str(), report.done, report.failed), ("done", 17, 0));
    assert!(music.join("Example Artist - 夜の部屋 [MASTER].wav").is_file());
    assert!(music.join("export_00.wav").is_file(), "conflicting files were left alone");
    assert!(music.join("export_02.wav").is_file());
    let after = library::list_files(&conn).unwrap();
    let renamed = after.iter().find(|f| f.id == ordered[3]).unwrap();
    assert_eq!(renamed.filename, "Example Artist - 夜の部屋 [MASTER].wav");
    assert_eq!(renamed.original_filename, "export_03.wav");
    assert_eq!(renamed.title.as_deref(), Some("夜の部屋"), "display title is independent of the filename");
    // The index stayed in step: a rescan finds nothing to do.
    let s = do_scan(&conn, &root_id);
    assert_eq!((s.added, s.moved, s.missing, s.updated), (0, 0, 0, 0), "{s:?}");

    let undone = ops::undo_batch(&conn, &report.batch_id).unwrap();
    assert_eq!(undone.status, "undone");
    assert_eq!(before, snapshot(&music), "undo restores every name; contents and timestamps untouched");
    assert_eq!(library::list_files(&conn).unwrap().iter().find(|f| f.id == ordered[3]).unwrap().filename, "export_03.wav");

    let redone = ops::redo_batch(&conn, &report.batch_id).unwrap();
    assert_eq!(redone.done, 17);
    assert!(music.join("Example Artist - export 19 [MASTER].wav").is_file());
}

#[test]
fn b_find_replace_numbering_case_and_cleaning() {
    let (_tmp, conn, music, root_id) = setup();
    for (i, n) in ["My Song FINAL final.WAV", "other   song (final).wav", "third.wav"].iter().enumerate() {
        write_wav(&music.join(n), 0.05, 0.5, i as u32, 1);
    }
    do_scan(&conn, &root_id);
    let ids = ids_by_name(&conn);
    let order = vec![ids["My Song FINAL final.WAV"].clone(), ids["other   song (final).wav"].clone(), ids["third.wav"].clone()];

    let spec = RenameSpec {
        template: "{n} - {filename}".into(),
        find: r"\s*\(?final\)?".into(),
        use_regex: true,
        case: Some(Case::Lower),
        start_number: 1,
        ..Default::default()
    };
    let plan = rename::preview(&conn, &order, &spec).unwrap();
    let new: Vec<&str> = plan.iter().map(|p| p.new_name.as_str()).collect();
    assert_eq!(new, vec!["01 - my song.WAV", "02 - other song.wav", "03 - third.wav"], "extension and its case are preserved");

    // Literal find/replace must not treat the pattern as a regex.
    let lit = RenameSpec { find: "(final)".into(), replace: "[v2]".into(), ..Default::default() };
    assert_eq!(rename::preview(&conn, &order[1..2], &lit).unwrap()[0].new_name, "other song [v2].wav");

    let bad = RenameSpec { find: "(".into(), use_regex: true, ..Default::default() };
    assert!(rename::preview(&conn, &order, &bad).unwrap().iter().all(|p| p.problem.is_some()));
    let unknown = RenameSpec { template: "{nope}".into(), ..Default::default() };
    assert!(rename::preview(&conn, &order, &unknown).unwrap()[0].problem.as_deref().unwrap().contains("unknown variable"));
    let empty_var = RenameSpec { template: "{artist} - {title}".into(), ..Default::default() };
    assert!(rename::preview(&conn, &order, &empty_var).unwrap()[0].problem.as_deref().unwrap().contains("{artist} is empty"));
    // Path traversal through a template is refused.
    let escape = RenameSpec { template: "..\\..\\{title}".into(), ..Default::default() };
    assert!(rename::preview(&conn, &order, &escape).unwrap().iter().all(|p| p.problem.is_some()));
    // ...unless the user asks for illegal characters to be cleaned, in which case it stays in the same folder.
    let cleaned = RenameSpec { template: "a/b: {title}".into(), clean: true, ..Default::default() };
    let p = &rename::preview(&conn, &order[2..], &cleaned).unwrap()[0];
    assert_eq!(p.new_name, "a-b- third.wav");
    assert_eq!(Path::new(&p.dst).parent(), Some(music.as_path()));

    // Renaming onto a name that exists on disk is a conflict; swapping case only is not.
    let onto = RenameSpec { template: "third".into(), ..Default::default() };
    assert!(rename::preview(&conn, &order[0..1], &onto).unwrap()[0].problem.is_some());
    let upper = RenameSpec { case: Some(Case::Upper), ..Default::default() };
    let plan = rename::preview(&conn, &order[2..], &upper).unwrap();
    assert!(plan[0].problem.is_none());
    ops::apply_plan(&conn, Action::Move, "rename", "case", &plan).unwrap();
    let on_disk: Vec<String> = fs::read_dir(&music).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
    assert!(on_disk.contains(&"THIRD.wav".to_string()), "{on_disk:?}");
}

// ------------------------------------------------------------------ move / copy / folders

#[test]
fn move_and_copy_never_overwrite_and_can_be_undone() {
    let (_tmp, conn, music, root_id) = setup();
    let dest = music.join("Masters");
    fs::create_dir(&dest).unwrap();
    write_wav(&music.join("a.wav"), 0.05, 0.5, 1, 1);
    write_wav(&music.join("b.wav"), 0.05, 0.5, 2, 1);
    write_wav(&dest.join("b.wav"), 0.05, 0.5, 3, 1); // a different file that happens to share the name
    do_scan(&conn, &root_id);
    let precious = hash_file(&dest.join("b.wav")).unwrap();
    let files = library::list_files(&conn).unwrap();
    let id = |name: &str, dir: &Path| files.iter().find(|f| f.filename == name && Path::new(&f.dir) == dir).unwrap().id.clone();
    let sel = vec![id("a.wav", &music), id("b.wav", &music)];

    let plan = ops::plan_transfer(&conn, &sel, &path_str(&dest)).unwrap();
    assert!(plan[0].problem.is_none());
    assert!(plan[1].problem.as_deref().unwrap().contains("already exists"));

    // Even if a conflicting step is forced into the journal, the executor refuses to overwrite.
    let forced = ops::execute(
        &conn,
        "move",
        "forced",
        &[OpSpec { action: Action::Move, src: path_str(&music.join("b.wav")), dst: path_str(&dest.join("b.wav")) }],
    )
    .unwrap();
    assert_eq!((forced.status.as_str(), forced.failed), ("partial", 1));
    assert!(forced.items[0].error.as_deref().unwrap().contains("nothing was overwritten"));
    assert_eq!(hash_file(&dest.join("b.wav")).unwrap(), precious);
    assert!(music.join("b.wav").is_file());

    let moved = ops::apply_plan(&conn, Action::Move, "move", "Move 1 file", &plan).unwrap();
    assert_eq!(moved.done, 1);
    assert!(dest.join("a.wav").is_file() && !music.join("a.wav").exists());
    assert_eq!(library::list_files(&conn).unwrap().iter().find(|f| f.id == sel[0]).unwrap().dir, path_str(&dest));

    // Copy: verified, no temp files left behind, original intact.
    let copies = music.join("Copies");
    fs::create_dir(&copies).unwrap();
    let plan = ops::plan_transfer(&conn, &sel[1..], &path_str(&copies)).unwrap();
    let copied = ops::apply_plan(&conn, Action::Copy, "copy", "Copy 1 file", &plan).unwrap();
    assert_eq!(copied.done, 1);
    assert_eq!(hash_file(&copies.join("b.wav")).unwrap(), hash_file(&music.join("b.wav")).unwrap());
    assert_eq!(fs::read_dir(&copies).unwrap().count(), 1);

    ops::undo_batch(&conn, &copied.batch_id).unwrap();
    assert!(!copies.join("b.wav").exists() && music.join("b.wav").is_file());
    ops::undo_batch(&conn, &moved.batch_id).unwrap();
    assert!(music.join("a.wav").is_file() && !dest.join("a.wav").exists());

    // Undoing a copy that the user has since edited keeps the edited file.
    let copied = ops::apply_plan(&conn, Action::Copy, "copy", "Copy again", &plan).unwrap();
    write_wav(&copies.join("b.wav"), 0.2, 0.1, 77, 1);
    let r = ops::undo_batch(&conn, &copied.batch_id).unwrap();
    assert_eq!(r.status, "partial");
    assert!(copies.join("b.wav").is_file());

    // A source that vanished is reported, not fatal.
    fs::remove_file(music.join("b.wav")).unwrap();
    let plan = ops::plan_transfer(&conn, &sel[1..], &path_str(&dest.join(".."))).unwrap();
    assert!(plan[0].problem.is_some());
}

#[test]
fn folder_create_rename_move_keep_the_index_in_step() {
    let (_tmp, conn, music, root_id) = setup();
    let made = ops::create_folder(&conn, &path_str(&music), "EP 01").unwrap();
    assert_eq!(made.status, "done");
    assert!(music.join("EP 01").is_dir());
    assert_eq!(ops::create_folder(&conn, &path_str(&music), "EP 01").unwrap().status, "partial", "existing folder is not clobbered");
    assert!(ops::create_folder(&conn, &path_str(&music), "bad:name").is_err());
    assert!(ops::create_folder(&conn, &path_str(&music), "..\\outside").is_err());
    assert!(ops::create_folder(&conn, "C:\\Users", "not in library").is_err());

    fs::create_dir(music.join("EP 01/stems")).unwrap();
    write_wav(&music.join("EP 01/one.wav"), 0.05, 0.5, 1, 1);
    write_wav(&music.join("EP 01/stems/kick.wav"), 0.05, 0.5, 2, 1);
    do_scan(&conn, &root_id);

    let renamed = ops::rename_folder(&conn, &path_str(&music.join("EP 01")), "Ünïcode EP — 夜").unwrap();
    assert_eq!(renamed.status, "done");
    let new_dir = music.join("Ünïcode EP — 夜");
    assert!(new_dir.join("stems/kick.wav").is_file());
    let files = library::list_files(&conn).unwrap();
    assert!(files.iter().all(|f| Path::new(&f.path).is_file()), "every indexed path still resolves");
    let s = do_scan(&conn, &root_id);
    assert_eq!((s.added, s.missing, s.moved), (0, 0, 0));

    fs::create_dir(music.join("Archive")).unwrap();
    let moved = ops::move_folder(&conn, &path_str(&new_dir), &path_str(&music.join("Archive"))).unwrap();
    assert_eq!(moved.status, "done");
    assert!(music.join("Archive/Ünïcode EP — 夜/one.wav").is_file());
    // A folder cannot be moved inside itself.
    let inside = ops::move_folder(&conn, &path_str(&music.join("Archive")), &path_str(&music.join("Archive/Ünïcode EP — 夜"))).unwrap();
    assert_eq!(inside.failed, 1);

    ops::undo_batch(&conn, &moved.batch_id).unwrap();
    ops::undo_batch(&conn, &renamed.batch_id).unwrap();
    assert!(music.join("EP 01/stems/kick.wav").is_file());
    assert!(library::list_files(&conn).unwrap().iter().all(|f| Path::new(&f.path).is_file()));

    // Undoing "create folder" only removes it while it is still empty.
    let r = ops::undo_batch(&conn, &made.batch_id).unwrap();
    assert_eq!(r.status, "partial");
    assert!(music.join("EP 01").is_dir());
}

#[test]
fn removing_from_library_leaves_files_on_disk() {
    let (_tmp, conn, music, root_id) = setup();
    write_wav(&music.join("keep me.wav"), 0.05, 0.5, 1, 1);
    do_scan(&conn, &root_id);
    let id = library::list_files(&conn).unwrap()[0].id.clone();
    assert_eq!(library::remove_from_library(&conn, &[id]).unwrap(), 1);
    assert!(library::list_files(&conn).unwrap().is_empty());
    assert!(music.join("keep me.wav").is_file());
    do_scan(&conn, &root_id);
    library::remove_root(&conn, &root_id).unwrap();
    assert!(library::list_files(&conn).unwrap().is_empty());
    assert!(music.join("keep me.wav").is_file());
}

// ------------------------------------------------------------------ Test G: recovery

fn interrupted_rename(conn: &Connection, music: &Path, root_id: &str) -> (String, HashMap<PathBuf, (String, SystemTime)>) {
    for i in 0..10u32 {
        write_wav(&music.join(format!("raw {i}.wav")), 0.05, 0.5, i, 1);
    }
    do_scan(conn, root_id);
    let before = snapshot(music);
    let ids = ids_by_name(conn);
    let order: Vec<String> = (0..10).map(|i| ids[&format!("raw {i}.wav")].clone()).collect();
    let plan = rename::preview(conn, &order, &RenameSpec { template: "clean {n}".into(), start_number: 1, ..Default::default() }).unwrap();
    let specs: Vec<OpSpec> = plan.iter().map(|p| OpSpec { action: Action::Move, src: p.src.clone(), dst: p.dst.clone() }).collect();
    let batch = ops::create_batch(conn, "rename", "Rename 10 files", &specs).unwrap();
    // The process "dies" after four files.
    let partial = ops::run_batch_until(conn, &batch, Some(4)).unwrap();
    assert_eq!((partial.status.as_str(), partial.done), ("running", 4));
    (batch, before)
}

#[test]
fn g_interrupted_batch_is_detected_and_can_be_resumed() {
    let (tmp, conn, music, root_id) = setup();
    let (batch, before) = interrupted_rename(&conn, &music, &root_id);
    drop(conn);

    // Restart.
    let conn = db::open(&tmp.path().join("data").join("vestige.db")).unwrap();
    assert_eq!(ops::mark_interrupted(&conn).unwrap(), 1);
    let info = ops::list_batches(&conn, 10).unwrap();
    assert_eq!((info[0].status.as_str(), info[0].done, info[0].pending), ("interrupted", 4, 6));
    // Nothing was lost while it sat half-finished: all ten files exist, with their original bytes.
    let mut hashes_now: Vec<String> = snapshot(&music).into_values().map(|v| v.0).collect();
    let mut hashes_before: Vec<String> = before.into_values().map(|v| v.0).collect();
    hashes_now.sort();
    hashes_before.sort();
    assert_eq!(hashes_now, hashes_before);

    let r = ops::resume_batch(&conn, &batch).unwrap();
    assert_eq!((r.status.as_str(), r.done), ("done", 10));
    assert!((1..=10).all(|i| music.join(format!("clean {i:02}.wav")).is_file()));
    assert!(library::list_files(&conn).unwrap().iter().all(|f| Path::new(&f.path).is_file()));
}

#[test]
fn g_interrupted_batch_can_be_rolled_back_or_left_alone() {
    let (_tmp, conn, music, root_id) = setup();
    let (batch, before) = interrupted_rename(&conn, &music, &root_id);
    ops::mark_interrupted(&conn).unwrap();
    assert!(ops::redo_batch(&conn, &batch).is_err());
    let r = ops::undo_batch(&conn, &batch).unwrap();
    assert_eq!(r.status, "undone");
    assert_eq!(before, snapshot(&music));
    assert!(library::list_files(&conn).unwrap().iter().all(|f| Path::new(&f.path).is_file()));

    let (_tmp2, conn2, music2, root2) = setup();
    let (batch2, _) = interrupted_rename(&conn2, &music2, &root2);
    ops::mark_interrupted(&conn2).unwrap();
    ops::dismiss_batch(&conn2, &batch2).unwrap();
    assert_eq!(ops::mark_interrupted(&conn2).unwrap(), 0);
    assert_eq!(walkdir(&music2).len(), 10);
}

// ------------------------------------------------------------------ audio analysis

#[test]
fn waveform_measures_peak_and_caches() {
    let (_tmp, conn, music, root_id) = setup();
    write_wav(&music.join("half.wav"), 1.0, 0.5, 30, 2);
    do_scan(&conn, &root_id);
    let id = library::list_files(&conn).unwrap()[0].id.clone();

    let wf = waveform::get_or_compute(&conn, &id).unwrap();
    assert!(!wf.peaks.is_empty() && wf.peaks.len() <= waveform::BUCKETS);
    let db = wf.peak_db.unwrap();
    assert!((db - (-6.02)).abs() < 0.1, "0.5 amplitude sine should peak near -6.02 dBFS, got {db}");
    assert!(wf.peaks.iter().all(|p| (120..=130).contains(p)));

    // Cached: still answers after the file disappears, and the peak is stored on the file row.
    fs::remove_file(music.join("half.wav")).unwrap();
    assert_eq!(waveform::get_or_compute(&conn, &id).unwrap().peaks, wf.peaks);
    assert_eq!(library::list_files(&conn).unwrap()[0].peak_db, Some(db));
}

// ------------------------------------------------------------------ Test C: versions, Test F: autopilot

fn messy_library(conn: &rusqlite::Connection, music: &Path) {
    library::create_artist(conn, "Example Artist").unwrap();
    // Five differently named exports of one song, with similar lengths.
    for (i, n) in ["night drive", "night drive final", "night drive final final", "night_drive_MASTER_v3", "Example Artist - night drive [DEMO]"].iter().enumerate() {
        write_wav(&music.join(format!("{n}.wav")), 1.0 + i as f32 * 0.01, 0.5, i as u32, 2);
    }
    // Numbered untitled tracks are different songs, not versions of each other.
    write_wav(&music.join("unnamed 04.wav"), 0.5, 0.5, 20, 1);
    write_wav(&music.join("unnamed 05.wav"), 0.7, 0.5, 21, 1);
    write_wav(&music.join("low tide master.wav"), 0.4, 0.5, 30, 1);
    write_wav(&music.join("paper_moons_demo.wav"), 0.4, 0.5, 31, 1);
    write_wav(&music.join("final hour.wav"), 0.4, 0.5, 32, 1);
}

#[test]
fn c_suggests_version_groups_and_allows_manual_correction() {
    use vestige_core::versions;
    let (_tmp, conn, music, root_id) = setup();
    messy_library(&conn, &music);
    do_scan(&conn, &root_id);
    assert_eq!(library::list_files(&conn).unwrap().iter().filter(|f| f.versions > 1).count(), 0);

    let groups = versions::suggest(&conn).unwrap();
    assert_eq!(groups.len(), 1, "only the five exports are grouped: {:?}", groups.iter().map(|g| &g.key).collect::<Vec<_>>());
    let g = &groups[0];
    assert_eq!((g.key.as_str(), g.members.len()), ("night drive", 5));
    assert!(g.confidence >= 0.9, "similar lengths give high confidence");

    let ids: Vec<String> = g.members.iter().map(|m| m.file_id.clone()).collect();
    let first = [g.members[0].track_id.clone()];
    let second = [g.members[1].track_id.clone()];
    library::update_tracks(&conn, &first, "final_title", &serde_json::json!("Night Drive")).unwrap();
    library::update_tracks(&conn, &second, "final_title", &serde_json::json!("A different song")).unwrap();
    assert!(versions::suggest(&conn).unwrap().is_empty());
    assert!(versions::merge_files(&conn, &ids).is_err());
    library::update_tracks(&conn, &second, "final_title", &serde_json::Value::Null).unwrap();
    let track = versions::merge_files(&conn, &ids).unwrap();
    let files = library::list_files(&conn).unwrap();
    let stack: Vec<_> = files.iter().filter(|f| f.track_id.as_deref() == Some(track.as_str())).collect();
    assert_eq!(stack.len(), 5);
    assert!(stack.iter().all(|f| f.versions == 5 && f.title.as_deref() == Some("night drive")));
    assert!(stack.iter().all(|f| f.final_title.as_deref() == Some("Night Drive")));
    let preferred: Vec<_> = stack.iter().filter(|f| f.preferred).collect();
    assert_eq!(preferred.len(), 1);
    assert_eq!(preferred[0].filename, "night_drive_MASTER_v3.wav", "the master is the preferred version");
    assert_eq!(preferred[0].version_label.as_deref(), Some("MASTER v3"));
    assert_eq!(preferred[0].status.as_deref(), Some("master"));
    assert!(versions::suggest(&conn).unwrap().is_empty(), "nothing left to suggest");
    assert_eq!(walkdir(&music).len(), 10, "grouping never touches files");

    // Manual correction: pull one out, pick a different preferred version, relabel.
    let demo = stack.iter().find(|f| f.filename.contains("DEMO")).unwrap().id.clone();
    let own = versions::split_file(&conn, &demo).unwrap();
    assert_ne!(own, track);
    versions::dismiss(&conn, "night drive").unwrap();
    assert!(versions::suggest(&conn).unwrap().is_empty(), "a rejected grouping is not offered again");
    let other = stack.iter().find(|f| f.filename == "night drive final.wav").unwrap().id.clone();
    versions::set_preferred(&conn, &other).unwrap();
    versions::set_label(&conn, &other, "RADIO EDIT").unwrap();
    let f = library::list_files(&conn).unwrap().into_iter().find(|f| f.id == other).unwrap();
    assert!(f.preferred && f.versions == 4 && f.version_label.as_deref() == Some("RADIO EDIT"));
    assert!(versions::split_file(&conn, &demo).is_err(), "a lone file cannot be split further");
}

#[test]
fn c_does_not_merge_across_artists_and_flags_doubtful_matches() {
    use vestige_core::versions;
    let (_tmp, conn, music, root_id) = setup();
    write_wav(&music.join("intro.wav"), 0.3, 0.5, 1, 1);
    fs::create_dir(music.join("other")).unwrap();
    write_wav(&music.join("other/intro final.wav"), 0.3, 0.5, 2, 1);
    write_wav(&music.join("long.wav"), 0.2, 0.5, 3, 1);
    write_wav(&music.join("long demo.wav"), 2.0, 0.5, 4, 1);
    do_scan(&conn, &root_id);
    let doubtful = versions::suggest(&conn).unwrap().into_iter().find(|g| g.key == "long").unwrap();
    assert!(doubtful.confidence < 0.6 && doubtful.reason.contains("different songs"));

    let files = library::list_files(&conn).unwrap();
    let first_artist = library::create_artist(&conn, "Example Artist").unwrap();
    let second_artist = library::create_artist(&conn, "Sample Artist").unwrap();
    let t = |name: &str| vec![files.iter().find(|f| f.filename == name).unwrap().track_id.clone().unwrap()];
    library::update_tracks(&conn, &t("intro.wav"), "artist_id", &serde_json::json!(first_artist)).unwrap();
    library::update_tracks(&conn, &t("intro final.wav"), "artist_id", &serde_json::json!(second_artist)).unwrap();
    assert!(versions::suggest(&conn).unwrap().iter().all(|g| g.key != "intro"));
}

#[test]
fn f_autopilot_produces_a_reviewable_plan_applies_approved_parts_and_can_be_undone() {
    use vestige_core::autopilot::{self, Suggestion};
    let (_tmp, conn, music, root_id) = setup();
    messy_library(&conn, &music);
    do_scan(&conn, &root_id);
    let before_disk = snapshot(&music);
    let before: Vec<_> = library::list_files(&conn).unwrap().into_iter().map(|f| (f.id, f.track_id, f.title, f.status, f.artist, f.version_label)).collect();

    let plan = autopilot::analyse(&conn).unwrap();
    assert_eq!(plan.inbox, 10);
    let kinds = |p: &autopilot::Plan, k: &str| p.suggestions.iter().filter(|s| serde_json::to_value(s).unwrap()["kind"] == k).count();
    assert_eq!(kinds(&plan, "group_versions"), 1);
    assert_eq!(kinds(&plan, "set_status"), 2, "low tide -> master, paper moons -> demo");
    assert_eq!(kinds(&plan, "clean_title"), 2);
    assert_eq!(kinds(&plan, "set_artist"), 0, "nothing identifies an artist for the ungrouped tracks");
    assert!(plan.suggestions.iter().all(|s| match s {
        Suggestion::CleanTitle { from, .. } => from != "final hour" && !from.starts_with("unnamed"),
        _ => true,
    }));
    // Analysis alone changes nothing.
    assert_eq!(before, library::list_files(&conn).unwrap().into_iter().map(|f| (f.id, f.track_id, f.title, f.status, f.artist, f.version_label)).collect::<Vec<_>>());

    // Approve everything except one title change.
    let rejected = plan.suggestions.iter().find(|s| matches!(s, Suggestion::CleanTitle { from, .. } if from.contains("paper"))).unwrap().id().to_string();
    let approved: Vec<String> = plan.suggestions.iter().map(|s| s.id().to_string()).filter(|id| *id != rejected).collect();
    autopilot::dismiss(&conn, &rejected).unwrap();
    let run = autopilot::apply(&conn, &approved).unwrap();
    assert_eq!((run.applied, run.skipped.len()), (4, 0), "{}", run.summary);

    let files = library::list_files(&conn).unwrap();
    assert_eq!(files.iter().filter(|f| f.versions == 5).count(), 5);
    let wet = files.iter().find(|f| f.filename == "low tide master.wav").unwrap();
    assert_eq!((wet.title.as_deref(), wet.status.as_deref()), (Some("low tide"), Some("master")));
    let teeth = files.iter().find(|f| f.filename == "paper_moons_demo.wav").unwrap();
    assert_eq!((teeth.title.as_deref(), teeth.status.as_deref()), (Some("paper moons demo"), Some("demo")), "rejected title kept");
    assert!(autopilot::analyse(&conn).unwrap().suggestions.is_empty(), "nothing is proposed twice");
    assert_eq!(before_disk, snapshot(&music), "autopilot never touches files on disk");

    // One undo restores the previous library state exactly, including the five separate tracks.
    autopilot::undo_run(&conn, &run.run_id).unwrap();
    assert_eq!(before, library::list_files(&conn).unwrap().into_iter().map(|f| (f.id, f.track_id, f.title, f.status, f.artist, f.version_label)).collect::<Vec<_>>());
    assert!(autopilot::undo_run(&conn, &run.run_id).is_err());

    // Stale approvals are refused rather than guessed at.
    assert!(autopilot::apply(&conn, &["versions:does not exist".to_string()]).is_err());
}

#[test]
fn f_autopilot_suggests_artists_from_tags_names_and_folder_defaults() {
    use vestige_core::autopilot::{self, Suggestion};
    let (_tmp, conn, music, root_id) = setup();
    library::create_artist(&conn, "Sample Artist").unwrap();
    write_wav(&music.join("Sample Artist - riot.wav"), 0.2, 0.5, 1, 1);
    write_wav(&music.join("plain.wav"), 0.2, 0.5, 2, 1);
    do_scan(&conn, &root_id);
    let found: Vec<(String, String)> = autopilot::analyse(&conn)
        .unwrap()
        .suggestions
        .into_iter()
        .filter_map(|s| if let Suggestion::SetArtist { title, artist, .. } = s { Some((title, artist)) } else { None })
        .collect();
    assert_eq!(found, vec![("Sample Artist - riot".to_string(), "Sample Artist".to_string())]);

    let example_artist = library::create_artist(&conn, "Example Artist").unwrap();
    library::update_root(&conn, &root_id, true, Some(&example_artist), false, false).unwrap();
    let plan = autopilot::analyse(&conn).unwrap();
    assert!(plan.suggestions.iter().any(|s| matches!(s, Suggestion::SetArtist { title, artist, .. } if title == "plain" && artist == "Example Artist")));
    autopilot::set_reviewed(&conn, &[library::list_files(&conn).unwrap()[0].track_id.clone().unwrap()], true).unwrap();
    assert_eq!(autopilot::analyse(&conn).unwrap().inbox, 1);
}

#[test]
fn large_library_listing_stays_fast() {
    let conn = db::open_in_memory().unwrap();
    conn.execute("INSERT INTO roots (id, path, added_at) VALUES ('r','X:\\lib',0)", []).unwrap();
    let tx = conn.unchecked_transaction().unwrap();
    for i in 0..20_000 {
        tx.execute("INSERT INTO tracks (id, title, created_at, updated_at) VALUES (?1, ?2, 0, 0)", rusqlite::params![format!("t{i}"), format!("Track {i}")]).unwrap();
        tx.execute(
            "INSERT INTO files (id, track_id, root_id, path, dir, filename, original_path, original_filename, ext, kind, size, mtime, hash, imported_at, scanned_at)
             VALUES (?1, ?2, 'r', ?3, 'X:\\lib', ?4, ?3, ?4, 'wav', 'audio', 1000, 0, ?5, 0, 0)",
            rusqlite::params![format!("f{i}"), format!("t{i}"), format!("X:\\lib\\{i}.wav"), format!("{i}.wav"), format!("h{}", i / 2)],
        )
        .unwrap();
    }
    tx.commit().unwrap();
    let t = std::time::Instant::now();
    let files = library::list_files(&conn).unwrap();
    assert_eq!(files.len(), 20_000);
    assert!(files.iter().all(|f| f.copies == 2));
    assert!(t.elapsed() < Duration::from_secs(3), "listing 20k files took {:?}", t.elapsed());
}
