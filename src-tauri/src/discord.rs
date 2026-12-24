//! Optional Discord delivery. Saved webhook URLs are never returned to the webview.
use super::{discord_media, AppState};
use reqwest::{blocking::{multipart::{Form, Part}, Client}, redirect::Policy, Url};
use serde::Serialize;
use serde_json::{json, Value};
use std::{ptr, sync::Mutex, thread, time::Duration};
use tauri::{AppHandle, Emitter, Manager, State};
use vestige_core::{
    db, new_id, now_ms, releases,
    rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior},
    Error, Result,
};
use windows_sys::Win32::{
    Foundation::LocalFree,
    Security::Cryptography::{
        CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    },
};

#[derive(Default)]
pub struct DeliveryLock(Mutex<()>);

fn webhook(value: &str) -> Result<Url> {
    let invalid = || Error::Invalid("Paste an HTTPS Discord webhook URL from the channel's Integrations settings".into());
    let mut url = Url::parse(value.trim()).map_err(|_| invalid())?;
    let segments: Vec<_> = url.path_segments().ok_or_else(invalid)?.collect();
    let valid_path = matches!(segments.as_slice(), ["api", "webhooks", id, token]
        if (16..=22).contains(&id.len()) && id.bytes().all(|c| c.is_ascii_digit())
            && (30..=200).contains(&token.len())
            && token.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_'));
    if url.scheme() != "https" || url.host_str() != Some("discord.com") || url.port().is_some()
        || !url.username().is_empty() || url.password().is_some() || url.fragment().is_some()
        || url.query().is_some() || !valid_path {
        return Err(invalid());
    }
    url.query_pairs_mut().append_pair("wait", "true");
    Ok(url)
}

fn protect(bytes: &[u8], decrypt: bool) -> Result<Vec<u8>> {
    let input = CRYPT_INTEGER_BLOB {
        cbData: bytes.len().try_into().map_err(|_| Error::Invalid("Webhook data is too large".into()))?,
        pbData: bytes.as_ptr().cast_mut(),
    };
    let mut output = CRYPT_INTEGER_BLOB { cbData: 0, pbData: ptr::null_mut() };
    // DPAPI allocates the result with LocalAlloc and binds it to the current Windows user.
    unsafe {
        let ok = if decrypt {
            CryptUnprotectData(&input, ptr::null_mut(), ptr::null(), ptr::null(), ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN, &mut output)
        } else {
            CryptProtectData(&input, ptr::null(), ptr::null(), ptr::null(), ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN, &mut output)
        };
        if ok == 0 || output.pbData.is_null() {
            return Err(Error::Invalid("Windows could not access the protected webhook. Save it again for this account.".into()));
        }
        let bytes = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
        if decrypt {
            for offset in 0..output.cbData as usize {
                output.pbData.add(offset).write_volatile(0);
            }
        }
        LocalFree(output.pbData.cast());
        Ok(bytes)
    }
}

#[derive(Serialize)]
pub struct Delivery {
    id: String,
    kind: String,
    status: String,
    attempts: u32,
    created_at: i64,
    detail: Option<String>,
}

#[derive(Serialize)]
pub struct Status {
    configured: bool,
    notify_watch: bool,
    share_watch_media: bool,
    deliveries: Vec<Delivery>,
}

#[tauri::command(async)]
pub fn discord_status(state: State<AppState>) -> Result<Status> {
    let conn = state.db();
    let enabled = conn.query_row("SELECT notify_watch, share_watch_media FROM discord_config WHERE id=1", [],
        |row| Ok((row.get::<_, bool>(0)?, row.get::<_, bool>(1)?))).optional()?;
    let mut stmt = conn.prepare(
        "SELECT id, kind, status, attempts, created_at, detail FROM discord_outbox ORDER BY created_at DESC LIMIT 20",
    )?;
    let deliveries = stmt.query_map([], |row| Ok(Delivery {
        id: row.get(0)?, kind: row.get(1)?, status: row.get(2)?, attempts: row.get(3)?,
        created_at: row.get(4)?, detail: row.get(5)?,
    }))?.collect::<std::result::Result<Vec<_>, _>>()?;
    let (notify_watch, share_watch_media) = enabled.unwrap_or_default();
    Ok(Status { configured: enabled.is_some(), notify_watch, share_watch_media, deliveries })
}

#[tauri::command(async)]
pub fn configure_discord(state: State<AppState>, delivery: State<DeliveryLock>, url: Option<String>, notify_watch: bool, share_watch_media: bool) -> Result<()> {
    let protected = url.as_deref().map(|value| {
        webhook(value)?;
        protect(value.trim().as_bytes(), false)
    }).transpose()?;
    let _delivery = delivery.0.lock().unwrap();
    let mut conn = state.db();
    let tx = conn.transaction()?;
    if let Some(secret) = protected {
        tx.execute("UPDATE discord_outbox SET status='cancelled', detail='Webhook replaced' WHERE status IN ('queued','failed')", [])?;
        tx.execute(
            "INSERT INTO discord_config(id, secret, notify_watch) VALUES(1, ?1, ?2)
             ON CONFLICT(id) DO UPDATE SET secret=excluded.secret, notify_watch=excluded.notify_watch, share_watch_media=0",
            params![secret, notify_watch],
        )?;
    } else {
        tx.execute("UPDATE discord_config SET notify_watch=?1, share_watch_media=?2 WHERE id=1", params![notify_watch, share_watch_media])?;
    }
    if !notify_watch {
        tx.execute("UPDATE discord_outbox SET status='cancelled', detail='Watch notifications disabled'
                    WHERE kind='watch' AND status IN ('queued','failed')", [])?;
    }
    if !share_watch_media {
        tx.execute("UPDATE discord_outbox SET status='cancelled', detail='Automatic media sharing disabled'
                    WHERE kind='watch_media' AND status IN ('queued','failed')", [])?;
    }
    tx.commit()?;
    Ok(())
}

#[tauri::command(async)]
pub fn remove_discord(state: State<AppState>, delivery: State<DeliveryLock>) -> Result<()> {
    let _delivery = delivery.0.lock().unwrap();
    let mut conn = state.db();
    let tx = conn.transaction()?;
    tx.execute("DELETE FROM discord_config WHERE id=1", [])?;
    tx.execute("UPDATE discord_outbox SET status='cancelled', detail='Webhook removed' WHERE status IN ('queued','failed')", [])?;
    tx.commit()?;
    Ok(())
}

fn enqueue(conn: &Connection, id: &str, kind: &str, content: &str, watch_only: bool) -> Result<bool> {
    Ok(conn.execute(
        "INSERT OR IGNORE INTO discord_outbox(id,kind,content,created_at,next_at)
         SELECT ?1,?2,?3,?4,?4 FROM discord_config WHERE id=1 AND (?5=0 OR notify_watch=1)",
        params![id, kind, content, now_ms(), watch_only],
    )? == 1)
}

pub fn enqueue_watch(conn: &Connection, id: &str, count: usize) -> Result<()> {
    let noun = if count == 1 { "audio file" } else { "audio files" };
    let content = discord_media::message(conn, "watch", "Soryphase indexed {count} new {files} in a watched folder.",
        &[("count", &count.to_string()), ("files", noun)])?;
    enqueue(conn, id, "watch", &content, true)?;
    Ok(())
}

fn enqueue_media(conn: &Connection, file_id: &str, automatic: bool, options: &discord_media::ShareOptions) -> Result<bool> {
    let Some((content, media)) = discord_media::snapshot(conn, file_id, options, automatic)? else {
        return Ok(false);
    };
    let media = serde_json::to_string(&media).map_err(|_| Error::Invalid("Could not prepare the Discord attachment list".into()))?;
    let id = if automatic { format!("watch-media-{file_id}") } else { new_id() };
    let kind = if automatic { "watch_media" } else { "media" };
    Ok(conn.execute(
        "INSERT OR IGNORE INTO discord_outbox(id,kind,content,created_at,next_at,media)
         SELECT ?1,?2,?3,?4,?4,?5 FROM discord_config WHERE id=1 AND (?6=0 OR share_watch_media=1)",
        params![id, kind, content, now_ms(), media, automatic],
    )? == 1)
}

pub fn enqueue_watch_media(conn: &Connection, ids: &[String]) -> Result<()> {
    if ids.is_empty() || !conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM discord_config WHERE id=1 AND share_watch_media=1)",
        [], |row| row.get::<_, bool>(0),
    )? {
        return Ok(());
    }
    let options = discord_media::auto_share(conn)?;
    for id in ids {
        match enqueue_media(conn, id, true, &options) {
            Ok(_) | Err(Error::Invalid(_)) => {}
            Err(error) => return Err(error),
        }
    }
    Ok(())
}

#[tauri::command(async)]
pub fn queue_discord_media(state: State<AppState>, file_id: String, options: discord_media::ShareOptions) -> Result<()> {
    if !enqueue_media(&state.db(), &file_id, false, &options)? {
        return Err(Error::Invalid("Save a Discord webhook in Settings first".into()));
    }
    Ok(())
}

#[tauri::command(async)]
pub fn queue_discord(state: State<AppState>, release_id: Option<String>) -> Result<()> {
    let conn = state.db();
    let (kind, content) = match release_id {
        Some(id) => {
            let release = releases::get(&conn, &id)?;
            let content = discord_media::message(&conn, "release", "{release}\nTracks: {count}",
                &[("release", &release.draft.title), ("count", &release.draft.tracks.len().to_string())])?;
            ("release", content)
        }
        None => ("test", "Soryphase webhook test.".into()),
    };
    if !enqueue(&conn, &new_id(), kind, &content, false)? {
        return Err(Error::Invalid("Save a Discord webhook in Settings first".into()));
    }
    Ok(())
}

#[tauri::command(async)]
pub fn retry_discord(state: State<AppState>, id: String) -> Result<()> {
    let n = state.db().execute(
        "UPDATE discord_outbox SET status='queued', attempts=0, next_at=?2, detail=NULL
         WHERE id=?1 AND status='failed' AND EXISTS(SELECT 1 FROM discord_config WHERE id=1)",
        params![id, now_ms()],
    )?;
    if n == 0 {
        return Err(Error::Invalid("This delivery cannot be retried".into()));
    }
    Ok(())
}

enum Outcome {
    Sent,
    Retry(String, Duration),
    RateLimited(Duration),
    Failed(String),
}

fn send(client: &Client, url: Url, content: &str, attachments: Vec<discord_media::Attachment>) -> Outcome {
    let mut payload = json!({
        "content": content,
        "allowed_mentions": { "parse": [] }
    });
    let mut request = client.post(url);
    if attachments.is_empty() {
        request = request.json(&payload);
    } else {
        payload["attachments"] = json!(attachments.iter().enumerate().map(|(id, file)| {
            json!({ "id": id, "filename": file.name })
        }).collect::<Vec<_>>());
        let mut form = Form::new().text("payload_json", payload.to_string());
        for (index, file) in attachments.into_iter().enumerate() {
            let Ok(part) = Part::bytes(file.bytes).file_name(file.name).mime_str(file.mime) else {
                return Outcome::Failed("Invalid Discord attachment type.".into());
            };
            form = form.part(format!("files[{index}]"), part);
        }
        request = request.multipart(form);
    }
    let response = match request.send() {
        Ok(response) => response,
        Err(error) if error.is_connect() => return Outcome::Retry("Could not connect to Discord".into(), Duration::ZERO),
        Err(_) => return Outcome::Failed("Delivery could not be confirmed. Check Discord before retrying.".into()),
    };
    let status = response.status();
    if status.is_success() {
        return Outcome::Sent;
    }
    if status.as_u16() == 429 {
        let retry_after = response.headers().get("Retry-After").and_then(|h| h.to_str().ok()).and_then(|s| s.parse::<f64>().ok());
        let seconds = retry_after.or_else(|| response.json::<Value>().ok()?.get("retry_after")?.as_f64()).unwrap_or(5.0);
        return Outcome::RateLimited(Duration::from_secs_f64(
            if seconds.is_finite() { seconds.clamp(1.0, 86_400.0) } else { 5.0 },
        ));
    }
    if status.is_server_error() {
        return Outcome::Retry(format!("Discord HTTP {status}"), Duration::ZERO);
    }
    if status.as_u16() == 413 {
        return Outcome::Failed("Discord rejected the attachment size.".into());
    }
    Outcome::Failed(format!("Discord HTTP {status}. Check the webhook and channel permissions."))
}

fn deliver_next(conn: &Connection, send_job: impl FnOnce(Url, &str, Vec<discord_media::Attachment>) -> Outcome) -> Result<bool> {
    let now = now_ms();
    let due: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM discord_outbox WHERE status IN ('sending','queued') AND next_at<=?1)",
        [now], |r| r.get(0),
    )?;
    if !due {
        return Ok(false);
    }
    let tx = Transaction::new_unchecked(conn, TransactionBehavior::Immediate)?;
    let recovered = recover(&tx)?;
    let job = tx.query_row(
        "SELECT q.id, q.content, q.attempts, c.secret, q.media FROM discord_outbox q JOIN discord_config c ON c.id=1
         WHERE q.status='queued' AND q.next_at<=?1 ORDER BY q.created_at, q.id LIMIT 1",
        [now],
        |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, u32>(2)?, r.get::<_, Vec<u8>>(3)?, r.get::<_, Option<String>>(4)?)),
    ).optional()?;
    let Some((id, content, attempts, encrypted, media)) = job else {
        tx.commit()?;
        return Ok(recovered > 0);
    };
    let attempts = attempts + 1;
    tx.execute("UPDATE discord_outbox SET status='sending', attempts=?2, next_at=?3 WHERE id=?1",
        params![id, attempts, now_ms() + if media.is_some() { 120_000 } else { 30_000 }])?;
    tx.commit()?;
    let result = protect(&encrypted, true).and_then(|bytes| {
        let url = std::str::from_utf8(&bytes).map_err(|_| Error::Invalid("Save the webhook again".into()))?;
        let url = webhook(url)?;
        let attachments = if let Some(media) = media {
            let media = serde_json::from_str(&media).map_err(|_| Error::Invalid("The queued Discord attachment list is invalid".into()))?;
            discord_media::prepare(conn, &media)?
        } else {
            Vec::new()
        };
        Ok((url, attachments))
    }).map_or_else(|e| Outcome::Failed(e.to_string()), |(url, attachments)| send_job(url, &content, attachments));
    let tx = Transaction::new_unchecked(conn, TransactionBehavior::Immediate)?;
    let (status, detail, delay) = match result {
        Outcome::Sent => ("sent", None, Duration::ZERO),
        Outcome::RateLimited(wait) => {
            tx.execute("UPDATE discord_outbox SET next_at=max(next_at, ?1) WHERE status='queued'",
                [now_ms() + wait.as_millis() as i64])?;
            (if attempts < 5 { "queued" } else { "failed" }, Some("Discord rate limit".into()), wait)
        }
        Outcome::Retry(reason, wait) if attempts < 5 => ("queued", Some(reason), wait.max(Duration::from_secs(2_u64.pow(attempts)))),
        Outcome::Retry(reason, _) | Outcome::Failed(reason) => ("failed", Some(reason), Duration::ZERO),
    };
    tx.execute(
        "UPDATE discord_outbox SET status=?2, detail=?3, next_at=?4 WHERE id=?1",
        params![id, status, detail, now_ms() + delay.as_millis() as i64],
    )?;
    tx.commit()?;
    Ok(true)
}

pub fn start(app: AppHandle) {
    thread::spawn(move || {
        let state = app.state::<AppState>();
        let delivery = app.state::<DeliveryLock>();
        let Ok(conn) = db::open(&state.db_path) else { return };
        let Ok(client) = Client::builder().timeout(Duration::from_secs(10)).redirect(Policy::none()).build() else { return };
        loop {
            let result = {
                let _delivery = delivery.0.lock().unwrap();
                deliver_next(&conn, |url, content, attachments| send(&client, url, content, attachments))
            };
            if matches!(result, Ok(true)) {
                let _ = app.emit("discord-delivery-changed", ());
            }
            thread::sleep(Duration::from_secs(1));
        }
    });
}

fn recover(conn: &Connection) -> Result<usize> {
    Ok(conn.execute(
        "UPDATE discord_outbox SET status='failed', detail='Delivery was interrupted. Check Discord before retrying.'
         WHERE status='sending' AND next_at<=?1",
        [now_ms()],
    )?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{io::{Read, Write}, net::TcpListener};

    fn sample_url() -> String {
        format!("https://discord.com/api/webhooks/{}/{}", "1".repeat(18), "a".repeat(40))
    }

    fn receiver(status: &str, body: &str) -> (Url, thread::JoinHandle<Vec<u8>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = Url::parse(&format!("http://{}/webhook?wait=true", listener.local_addr().unwrap())).unwrap();
        let response = format!("HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
        let server = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            stream.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
            let mut received = Vec::new();
            let mut chunk = [0; 1024];
            let payload = loop {
                let n = stream.read(&mut chunk).unwrap();
                assert!(n > 0 && received.len() < 10 * 1024 * 1024);
                received.extend_from_slice(&chunk[..n]);
                if let Some(offset) = received.windows(4).position(|bytes| bytes == b"\r\n\r\n") {
                    let headers = String::from_utf8_lossy(&received[..offset]);
                    let length = headers.lines().find_map(|line| {
                        let (key, value) = line.split_once(':')?;
                        key.eq_ignore_ascii_case("content-length").then(|| value.trim().parse::<usize>().ok()).flatten()
                    }).unwrap();
                    if received.len() >= offset + 4 + length {
                        break received[offset + 4..offset + 4 + length].to_vec();
                    }
                }
            };
            stream.write_all(response.as_bytes()).unwrap();
            payload
        });
        (url, server)
    }

    #[test]
    fn protects_secret_validates_destination_and_retries_rate_limit() {
        let conn = db::open_in_memory().unwrap();
        let plain = sample_url();
        assert!(webhook(&plain.replace("discord.com", "discord.com.example.org")).is_err());
        assert!(webhook(&(plain.clone() + "?redirect=example")).is_err());
        let encrypted = protect(plain.as_bytes(), false).unwrap();
        assert!(!encrypted.windows(plain.len()).any(|part| part == plain.as_bytes()));
        assert_eq!(protect(&encrypted, true).unwrap(), plain.as_bytes());
        conn.execute("INSERT INTO discord_config(id,secret) VALUES(1,?1)", [encrypted]).unwrap();
        enqueue_watch(&conn, "scan", 2).unwrap();
        assert!(!conn.query_row("SELECT EXISTS(SELECT 1 FROM discord_outbox)", [], |r| r.get::<_, bool>(0)).unwrap());
        conn.execute("UPDATE discord_config SET notify_watch=1", []).unwrap();
        enqueue_watch(&conn, "scan", 2).unwrap();
        enqueue_watch(&conn, "scan", 2).unwrap();
        let client = Client::builder().timeout(Duration::from_secs(3)).no_proxy().build().unwrap();
        let (url, server) = receiver("429 Too Many Requests", "{\"retry_after\":3}");
        assert!(deliver_next(&conn, |original, content, attachments| {
            assert_eq!(original.query(), Some("wait=true"));
            send(&client, url, content, attachments)
        }).unwrap());
        let payload: Value = serde_json::from_slice(&server.join().unwrap()).unwrap();
        assert_eq!(payload["allowed_mentions"]["parse"], json!([]));
        assert_eq!(payload["content"], "Soryphase indexed 2 new audio files in a watched folder.");
        let retry = conn.query_row("SELECT status,attempts,next_at FROM discord_outbox WHERE id='scan'", [],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?))).unwrap();
        assert_eq!((&*retry.0, retry.1), ("queued", 1));
        assert!(retry.2 > now_ms() + 1_000);
        conn.execute("UPDATE discord_outbox SET next_at=0", []).unwrap();
        let (url, server) = receiver("200 OK", "{}");
        assert!(deliver_next(&conn, |_, content, attachments| send(&client, url, content, attachments)).unwrap());
        server.join().unwrap();
        let status: String = conn.query_row("SELECT status FROM discord_outbox WHERE id='scan'", [], |r| r.get(0)).unwrap();
        assert_eq!(status, "sent");
        assert!(!deliver_next(&conn, |_, _, _| panic!("sent notifications are not repeated")).unwrap());
    }

    #[test]
    fn delivers_preview_and_cover_and_preserves_full_audio() {
        use std::{fs, process::Command, sync::atomic::AtomicBool, time::SystemTime};
        use vestige_core::{library, scan};

        let dir = tempfile::tempdir().unwrap();
        let audio = dir.path().join("song.wav");
        let status = Command::new("ffmpeg").args(["-v", "error", "-f", "lavfi", "-i", "sine=frequency=440",
            "-t", "32", "-ar", "8000"]).arg(&audio).status().expect("FFmpeg must be on PATH");
        assert!(status.success());
        let image = dir.path().join("cover.png");
        let cover = include_bytes!("../icons/32x32.png");
        fs::write(&image, cover).unwrap();
        for path in [&audio, &image] {
            fs::OpenOptions::new().write(true).open(path).unwrap()
                .set_modified(SystemTime::now() - Duration::from_secs(10)).unwrap();
        }
        let conn = db::open_in_memory().unwrap();
        let root = library::add_root(&conn, dir.path().to_str().unwrap(), false, false).unwrap();
        let summary = scan::scan_root(&conn, &root, &AtomicBool::new(false), &mut |_| {}).unwrap();
        assert_eq!(summary.added_audio_ids.len(), 1);
        let id = &summary.added_audio_ids[0];
        let files = library::list_files(&conn).unwrap();
        let artwork = files.iter().find(|file| file.kind == "artwork").unwrap();
        let track = files.iter().find(|file| &file.id == id).unwrap().track_id.as_deref().unwrap();
        vestige_core::artwork::set_track_cover(&conn, track, Some(&artwork.id)).unwrap();
        conn.execute("INSERT INTO discord_config(id,secret,notify_watch) VALUES(1,?1,1)",
            [protect(sample_url().as_bytes(), false).unwrap()]).unwrap();
        enqueue_watch_media(&conn, &summary.added_audio_ids).unwrap();
        assert!(!deliver_next(&conn, |_, _, _| panic!("counts do not enable media")).unwrap());
        let options = discord_media::ShareOptions { upload: discord_media::UploadKind::Full, ..Default::default() };
        assert!(enqueue_media(&conn, id, false, &options).unwrap());
        assert!(deliver_next(&conn, |_, _, files| {
            assert_eq!(files[0].name, "song.wav");
            assert_eq!(files[0].bytes, fs::read(&audio).unwrap());
            assert_eq!(files[1].bytes, cover);
            Outcome::Sent
        }).unwrap());
        conn.execute("UPDATE files SET original_filename='Original song.wav' WHERE id=?1", [id]).unwrap();
        let renamed = discord_media::ShareOptions {
            upload: discord_media::UploadKind::Full, naming: discord_media::Naming::Original,
            cover: false, ..Default::default()
        };
        let (_, named) = discord_media::snapshot(&conn, id, &renamed, false).unwrap().unwrap();
        let files = discord_media::prepare(&conn, &named).unwrap();
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].name, "Original song.wav");
        let named_cover = discord_media::ShareOptions {
            upload: discord_media::UploadKind::Cover, naming: discord_media::Naming::Template,
            name_template: "{title} / art".into(), ..Default::default()
        };
        let (_, named) = discord_media::snapshot(&conn, id, &named_cover, false).unwrap().unwrap();
        let files = discord_media::prepare(&conn, &named).unwrap();
        assert_eq!(files[0].name, "song _ art - cover.png");
        let message = discord_media::ShareOptions { upload: discord_media::UploadKind::Message, ..Default::default() };
        let (_, no_files) = discord_media::snapshot(&conn, id, &message, false).unwrap().unwrap();
        assert!(discord_media::prepare(&conn, &no_files).unwrap().is_empty());
        conn.execute("UPDATE discord_config SET share_watch_media=1,notify_watch=0", []).unwrap();
        library::set_setting(&conn, "discord.autoShare", r#"{"previewSeconds":15,"cover":false,"filenameContains":"master"}"#).unwrap();
        enqueue_watch_media(&conn, &summary.added_audio_ids).unwrap();
        assert!(!deliver_next(&conn, |_, _, _| panic!("nonmatching filename must not post")).unwrap());
        library::set_setting(&conn, "discord.autoShare", r#"{"previewSeconds":15,"cover":false,"filenameContains":"SONG"}"#).unwrap();
        let options = discord_media::auto_share(&conn).unwrap();
        let (_, short_preview) = discord_media::snapshot(&conn, id, &options, true).unwrap().unwrap();
        let attachments = discord_media::prepare(&conn, &short_preview).unwrap();
        assert_eq!(attachments.len(), 1);
        assert!((220_000..265_000).contains(&attachments[0].bytes.len()), "15-second MP3 should match its configured length");
        library::set_setting(&conn, "discord.autoShare", "").unwrap();
        library::set_setting(&conn, "discord.template.media", "New export: {filename}\n{metadata}").unwrap();
        enqueue_watch_media(&conn, &summary.added_audio_ids).unwrap();
        enqueue_watch_media(&conn, &summary.added_audio_ids).unwrap();
        let client = Client::builder().timeout(Duration::from_secs(5)).no_proxy().build().unwrap();
        let (url, server) = receiver("200 OK", "{}");
        assert!(deliver_next(&conn, |_, content, files| {
            assert!(content.starts_with("New export: song.wav"));
            assert!(content.contains("Duration: 0:32"));
            assert_eq!(files[0].name, "song - preview.mp3");
            assert!(files[0].bytes.len() < fs::metadata(&audio).unwrap().len() as usize);
            assert_eq!(files[1].bytes, cover);
            send(&client, url, content, files)
        }).unwrap());
        let body = server.join().unwrap();
        for marker in [b"payload_json".as_slice(), b"song - preview.mp3", b"audio/mpeg", b"cover.png", b"image/png"] {
            assert!(body.windows(marker.len()).any(|part| part == marker));
        }
        assert!(!deliver_next(&conn, |_, _, _| panic!("duplicate auto share")).unwrap());
    }
}
