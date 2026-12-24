use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use reqwest::blocking::{Body, Client, Response};
use reqwest::{header, Url};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::fs::File;
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::net::{TcpListener, TcpStream};
use std::path::Path;
use std::{sync::Mutex, time::{Duration, Instant}};
use tauri::State;
use uuid::Uuid;
use vestige_core::{video, Error, Result};

const SCOPE: &str = "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly";
const API: &str = "https://www.googleapis.com";
static ACTIVITY: Mutex<()> = Mutex::new(());
static CONNECTION: Mutex<Option<Session>> = Mutex::new(None);

#[derive(Clone, Serialize, Deserialize)]
pub struct Channel {
    id: String,
    title: String,
}

#[derive(Deserialize)]
pub(crate) struct Token {
    pub(crate) access_token: String,
    pub(crate) expires_in: u64,
}

struct Session {
    token: Token,
    expires: Instant,
    channel: Channel,
}

#[derive(Deserialize)]
struct OAuthFile {
    installed: DesktopClient,
}

#[derive(Deserialize)]
struct DesktopClient {
    client_id: String,
    client_secret: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Upload {
    project_id: String,
    export_path: String,
    credentials_path: String,
    channel_id: Option<String>,
    thumbnail_path: Option<String>,
    title: String,
    description: String,
    tags: Vec<String>,
    category: String,
    visibility: String,
    publish_at: Option<String>,
    made_for_kids: bool,
    synthetic: bool,
    notify: bool,
    embeddable: bool,
    license: String,
}

#[derive(Serialize)]
pub struct Uploaded {
    id: String,
    thumbnail_warning: Option<String>,
}

fn fail(message: impl Into<String>) -> Error {
    Error::Invalid(message.into())
}

impl Upload {
    fn metadata(&self) -> Result<Value> {
        let title = self.title.trim();
        if title.is_empty() || title.chars().count() > 100 || title.contains(['<', '>', '\n', '\r'])
        {
            return Err(fail(
                "Enter a YouTube title of 1–100 characters without angle brackets or line breaks.",
            ));
        }
        if self.description.len() > 5000 || self.description.contains(['<', '>']) {
            return Err(fail(
                "Use up to 5000 UTF-8 bytes and no angle brackets in the description.",
            ));
        }
        let tag_length = self
            .tags
            .iter()
            .map(|tag| tag.chars().count() + usize::from(tag.contains(' ')) * 2)
            .sum::<usize>()
            + self.tags.len().saturating_sub(1);
        if tag_length > 500
            || self
                .tags
                .iter()
                .any(|tag| tag.is_empty() || tag.contains(['<', '>']))
        {
            return Err(fail("Use up to 500 characters for YouTube tags including separators and quotes around phrases."));
        }
        if !matches!(self.visibility.as_str(), "private" | "unlisted" | "public")
            || !matches!(self.license.as_str(), "youtube" | "creativeCommon")
            || self.category.is_empty()
            || self.category.len() > 3
            || !self.category.bytes().all(|byte| byte.is_ascii_digit())
        {
            return Err(fail("Choose a YouTube visibility, category and license."));
        }
        let mut status = json!({
            "privacyStatus": self.visibility, "selfDeclaredMadeForKids": self.made_for_kids,
            "containsSyntheticMedia": self.synthetic, "embeddable": self.embeddable, "license": self.license,
        });
        if let Some(date) = &self.publish_at {
            let parsed = chrono::DateTime::parse_from_rfc3339(date)
                .map_err(|_| fail("Invalid scheduled publication date."))?;
            if self.visibility != "private" || parsed <= chrono::Utc::now() {
                return Err(fail("Schedule a private video for a future time."));
            }
            status["publishAt"] = json!(date);
        }
        Ok(json!({ "snippet": {
            "title": title, "description": self.description, "tags": self.tags, "categoryId": self.category,
        }, "status": status }))
    }
}

fn callback(stream: &mut TcpStream, expected: &str) -> Option<Result<String>> {
    stream.set_read_timeout(Some(Duration::from_secs(2))).ok()?;
    stream
        .set_write_timeout(Some(Duration::from_secs(2)))
        .ok()?;
    let mut line = String::new();
    BufReader::new((&mut *stream).take(8192))
        .read_line(&mut line)
        .ok()?;
    let mut parts = line.split_whitespace();
    if parts.next()? != "GET" {
        return None;
    }
    let target = parts.next()?;
    if !target.starts_with("/youtube/callback?") {
        return None;
    }
    let url = Url::parse(&format!("http://127.0.0.1{target}")).ok()?;
    let parameter = |key: &str| {
        url.query_pairs()
            .find(|(name, _)| name == key)
            .map(|(_, value)| value.into_owned())
    };
    if parameter("state").as_deref() != Some(expected) {
        return None;
    }
    let result = parameter("code")
        .filter(|code| !code.is_empty())
        .ok_or_else(|| fail("Google sign-in was declined."));
    let message = "Return to Soryphase to see the upload result.";
    let _ = write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n{message}", message.len());
    Some(result)
}

fn api_response(response: reqwest::Result<Response>, action: &str) -> Result<Response> {
    let response = response.map_err(|_| fail(format!("{action} could not reach Google.")))?;
    if !response.status().is_success() {
        let status = response.status();
        let reason = response
            .json::<Value>()
            .ok()
            .and_then(|body| {
                let reason = body
                    .pointer("/error/errors/0/reason")
                    .or_else(|| body.get("error"))?
                    .as_str()?;
                (reason.len() <= 64
                    && reason
                        .bytes()
                        .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_'))
                .then(|| reason.to_owned())
            })
            .unwrap_or_default();
        let help = match reason.as_str() {
            "accessNotConfigured" | "SERVICE_DISABLED" => "Enable YouTube Data API v3 in the Cloud project for your OAuth file.",
            "insufficientPermissions" | "insufficientAuthenticationScopes" => "Reconnect in Settings → YouTube and grant upload access.",
            "quotaExceeded" | "dailyLimitExceeded" => "This Google Cloud project reached its YouTube API quota.",
            "uploadLimitExceeded" => "Your channel reached its daily upload limit. Try again tomorrow.",
            "forbiddenPrivacySetting" => "Check visibility and scheduling for this channel.",
            "forbiddenLicenseSetting" => "Try the Standard YouTube License in the upload form.",
            _ if status.as_u16() == 401 => "Reconnect your channel in Settings → YouTube.",
            _ => "",
        };
        let detail = if reason.is_empty() { String::new() } else { format!(" · {reason}") };
        return Err(fail(format!("{action} failed (HTTP {}{detail}). {help}", status.as_u16()).trim_end().to_owned()));
    }
    Ok(response)
}

fn bundled_client() -> Option<DesktopClient> {
    Some(DesktopClient {
        client_id: option_env!("SORYPHASE_GOOGLE_DESKTOP_CLIENT_ID")?.into(),
        client_secret: option_env!("SORYPHASE_GOOGLE_DESKTOP_CLIENT_SECRET")?.into(),
    }).filter(|client| !client.client_id.is_empty() && !client.client_secret.is_empty())
}

#[tauri::command]
pub fn youtube_oauth_bundled() -> bool { bundled_client().is_some() }

fn authorize(client: &Client, credentials: &str) -> Result<Token> {
    google_authorize(client, credentials, SCOPE)
}

pub(crate) fn google_authorize(client: &Client, credentials: &str, scope: &str) -> Result<Token> {
    let config = if credentials.is_empty() {
        bundled_client().ok_or_else(|| fail("Choose a Google OAuth Desktop app credentials JSON file."))?
    } else {
        let file = File::open(credentials)?;
        serde_json::from_reader::<_, OAuthFile>(file.take(32768))
            .map_err(|_| fail("Choose a Google OAuth Desktop app credentials JSON file."))?.installed
    };
    if !config.client_id.ends_with(".apps.googleusercontent.com") || config.client_secret.is_empty()
    {
        return Err(fail("The OAuth Desktop app credentials are incomplete."));
    }
    let listener = TcpListener::bind(("127.0.0.1", 0))?;
    listener.set_nonblocking(true)?;
    let redirect = format!(
        "http://127.0.0.1:{}/youtube/callback",
        listener.local_addr()?.port()
    );
    let state = Uuid::new_v4().simple().to_string();
    let verifier = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let mut url = Url::parse("https://accounts.google.com/o/oauth2/v2/auth")
        .expect("Google authorization URL");
    url.query_pairs_mut().extend_pairs([
        ("client_id", config.client_id.as_str()),
        ("redirect_uri", &redirect),
        ("response_type", "code"),
        ("scope", scope),
        ("state", &state),
        ("code_challenge", &challenge),
        ("code_challenge_method", "S256"),
        ("access_type", "online"),
        ("prompt", "select_account"),
    ]);
    tauri_plugin_opener::open_url(url.as_str(), None::<&str>)
        .map_err(|_| fail("Could not open Google sign-in."))?;
    let deadline = Instant::now() + Duration::from_secs(180);
    let code = loop {
        if Instant::now() >= deadline {
            return Err(fail("Google sign-in timed out."));
        }
        match listener.accept() {
            Ok((mut stream, _)) => {
                if let Some(result) = callback(&mut stream, &state) {
                    break result?;
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(100))
            }
            Err(error) => return Err(error.into()),
        }
    };
    let token_endpoint =
        Url::parse("https://oauth2.googleapis.com/token").expect("Google token URL");
    let mut parameters = token_endpoint.clone();
    parameters.query_pairs_mut().extend_pairs([
        ("client_id", config.client_id.as_str()),
        ("client_secret", &config.client_secret),
        ("code", &code),
        ("redirect_uri", &redirect),
        ("grant_type", "authorization_code"),
        ("code_verifier", &verifier),
    ]);
    let response = api_response(
        client
            .post(token_endpoint)
            .header(header::CONTENT_TYPE, "application/x-www-form-urlencoded")
            .body(parameters.query().unwrap_or_default().to_owned())
            .send(),
        "Google token exchange",
    )?;
    response
        .json::<Token>()
        .map_err(|_| fail("Google did not return an access token."))
}

fn youtube_client(timeout: u64) -> Result<Client> {
    Client::builder().redirect(reqwest::redirect::Policy::none()).connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(timeout)).build()
        .map_err(|_| fail("Could not initialise YouTube networking."))
}

#[tauri::command]
pub async fn connect_youtube(credentials_path: String) -> Result<Channel> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = ACTIVITY.try_lock().map_err(|_| fail("YouTube is already signing in or uploading."))?;
        let client = youtube_client(30)?;
        let token = authorize(&client, &credentials_path)?;
        let expires = Instant::now() + Duration::from_secs(token.expires_in.clamp(1, 7200));
        let response = api_response(client
            .get(format!("{API}/youtube/v3/channels?part=snippet&mine=true"))
            .bearer_auth(&token.access_token).send(), "Finding the signed-in YouTube channel")?;
        let result: Value = response.json().map_err(|_| fail("YouTube returned an unreadable channel response."))?;
        let id = result.pointer("/items/0/id").and_then(Value::as_str)
            .ok_or_else(|| fail("This Google account has no available YouTube channel."))?;
        let title = result.pointer("/items/0/snippet/title").and_then(Value::as_str).unwrap_or(id);
        let channel = Channel { id: id.into(), title: title.into() };
        *CONNECTION.lock().map_err(|_| fail("Could not store the YouTube connection."))? = Some(Session {
            token, expires, channel: channel.clone(),
        });
        Ok(channel)
    }).await.map_err(|_| fail("Could not finish Google sign-in."))?
}

#[tauri::command]
pub fn youtube_connection() -> Result<Option<Channel>> {
    Ok(CONNECTION.lock().map_err(|_| fail("Could not read the YouTube connection."))?.as_ref()
        .filter(|session| session.expires > Instant::now())
        .map(|session| session.channel.clone()))
}

#[tauri::command]
pub fn disconnect_youtube() -> Result<()> {
    let _guard = ACTIVITY.try_lock().map_err(|_| fail("Wait for the current YouTube operation to finish."))?;
    *CONNECTION.lock().map_err(|_| fail("Could not clear the YouTube connection."))? = None;
    Ok(())
}

fn thumbnail(path: &str) -> Result<(Vec<u8>, &'static str)> {
    let mut bytes = Vec::new();
    let limit = 2 * 1024 * 1024;
    File::open(path)?.take(limit + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > limit {
        return Err(fail("Use a thumbnail below 2 MiB."));
    }
    let mime = if bytes.starts_with(b"\xff\xd8\xff") {
        "image/jpeg"
    } else if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        "image/png"
    } else {
        return Err(fail("Choose a JPEG or PNG thumbnail."));
    };
    Ok((bytes, mime))
}

fn valid_video_id(id: &str) -> bool {
    id.len() == 11
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"_-".contains(&byte))
}

pub(crate) fn upload_session(response: &Response, endpoint: &Url) -> Result<Url> {
    response
        .headers()
        .get(header::LOCATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| Url::parse(value).ok())
        .filter(|url| {
            url.origin() == endpoint.origin()
                && url.path() == endpoint.path()
                && url.username().is_empty()
                && url.password().is_none()
                && url
                    .query_pairs()
                    .any(|(key, value)| key == "upload_id" && !value.is_empty())
        })
        .ok_or_else(|| fail("Google did not return a valid upload session."))
}

fn upload(request: Upload) -> Result<Uploaded> {
    let mut metadata = request.metadata()?;
    let mut file = File::open(&request.export_path)?;
    let size = file.metadata()?.len();
    let mut header_bytes = [0; 8];
    file.read_exact(&mut header_bytes)?;
    if &header_bytes[4..] != b"ftyp"
        || !Path::new(&request.export_path)
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("mp4"))
    {
        return Err(fail("Choose a valid exported MP4."));
    }
    file.seek(SeekFrom::Start(0))?;
    let image = request
        .thumbnail_path
        .as_deref()
        .map(thumbnail)
        .transpose()?;
    let client = youtube_client(3600)?;
    let token = if let Some(channel_id) = &request.channel_id {
        CONNECTION.lock().map_err(|_| fail("Could not read the YouTube connection."))?.as_ref()
            .filter(|session| session.expires > Instant::now() && session.channel.id == *channel_id)
            .map(|session| session.token.access_token.clone())
            .ok_or_else(|| fail("Sign in to the same YouTube channel again before uploading."))?
    } else {
        authorize(&client, &request.credentials_path)?.access_token
    };
    // Recheck after sign-in so an elapsed schedule cannot publish immediately.
    if request.publish_at.is_some() {
        metadata = request.metadata()?;
    }
    let endpoint =
        Url::parse(&format!("{API}/upload/youtube/v3/videos")).expect("YouTube upload URL");
    let id = send_video(
        &client,
        endpoint,
        &token,
        metadata,
        request.notify,
        file,
        size,
    )?;
    let thumbnail_warning = image.and_then(|(bytes, mime)| {
        let mut url = Url::parse(&format!("{API}/upload/youtube/v3/thumbnails/set"))
            .expect("YouTube thumbnail URL");
        url.query_pairs_mut()
            .extend_pairs([("videoId", id.as_str()), ("uploadType", "media")]);
        api_response(
            client
                .post(url)
                .bearer_auth(&token)
                .header(header::CONTENT_TYPE, mime)
                .body(bytes)
                .send(),
            "Setting thumbnail",
        )
        .err()
        .map(|error| error.to_string())
    });
    Ok(Uploaded {
        id,
        thumbnail_warning,
    })
}

fn send_video(
    client: &Client,
    mut endpoint: Url,
    token: &str,
    metadata: Value,
    notify: bool,
    file: File,
    size: u64,
) -> Result<String> {
    endpoint.query_pairs_mut().extend_pairs([
        ("uploadType", "resumable"),
        ("part", "snippet,status"),
        ("notifySubscribers", if notify { "true" } else { "false" }),
    ]);
    let response = api_response(
        client
            .post(endpoint.clone())
            .bearer_auth(token)
            .header("X-Upload-Content-Length", size)
            .header("X-Upload-Content-Type", "video/mp4")
            .json(&metadata)
            .send(),
        "Starting YouTube upload",
    )?;
    let session = upload_session(&response, &endpoint)?;
    let mut offset = 0;
    let mut probe = false;
    for attempt in 0..5 {
        if attempt > 0 {
            std::thread::sleep(Duration::from_millis(250 * attempt));
        }
        let builder = client.put(session.clone()).bearer_auth(token);
        let response = if probe {
            builder.header(header::CONTENT_RANGE, format!("bytes */{size}"))
                .header(header::CONTENT_LENGTH, 0).send()
        } else {
            let mut stream = file.try_clone()?;
            stream.seek(SeekFrom::Start(offset))?;
            let builder = builder.header(header::CONTENT_TYPE, "video/mp4");
            let builder = if offset > 0 {
                builder.header(header::CONTENT_RANGE, format!("bytes {offset}-{}/{size}", size - 1))
            } else { builder };
            builder.body(Body::sized(stream, size - offset)).send()
        };
        match response {
            Ok(response) if response.status().as_u16() == 308 => {
                offset = match response.headers().get(header::RANGE) {
                    None => 0,
                    Some(range) => range.to_str().ok().and_then(|value| value.strip_prefix("bytes=0-"))
                        .and_then(|last| last.parse::<u64>().ok()).and_then(|last| last.checked_add(1))
                        .filter(|next| *next <= size)
                        .ok_or_else(|| fail("YouTube returned an invalid upload offset. Check YouTube Studio before trying again."))?,
                };
                probe = offset == size;
            }
            Ok(response) if response.status().is_server_error() => probe = true,
            Err(_) => probe = true,
            Ok(response) => return uploaded_id(response),
        }
    }
    Err(fail("YouTube did not confirm the upload after reconnecting. Check YouTube Studio before trying again."))
}

fn uploaded_id(response: Response) -> Result<String> {
    let result = api_response(Ok(response), "Uploading video")?.json::<Value>()
        .map_err(|_| fail("YouTube returned an unreadable upload result. Check YouTube Studio before trying again."))?;
    result["id"]
        .as_str()
        .filter(|id| valid_video_id(id))
        .map(str::to_owned)
        .ok_or_else(|| {
            fail("YouTube did not return a video ID. Check YouTube Studio before trying again.")
        })
}

#[tauri::command]
pub async fn upload_youtube(
    state: State<'_, super::AppState>,
    request: Upload,
) -> Result<Uploaded> {
    let project = video::get(&state.db(), &request.project_id)?;
    if !project
        .exports
        .iter()
        .any(|export| export.path == request.export_path)
    {
        return Err(fail("Choose a saved export from this video project."));
    }
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = ACTIVITY
            .try_lock()
            .map_err(|_| fail("A YouTube upload is already in progress."))?;
        upload(request)
    })
    .await
    .map_err(|_| {
        fail("The YouTube upload worker stopped. Check YouTube Studio before trying again.")
    })?
}

#[tauri::command]
pub fn open_youtube_video(id: String) -> Result<()> {
    if !valid_video_id(&id) {
        return Err(fail("Invalid YouTube video ID."));
    }
    tauri_plugin_opener::open_url(
        format!("https://studio.youtube.com/video/{id}/edit"),
        None::<&str>,
    )
    .map_err(|_| fail("Could not open YouTube Studio."))
}

#[tauri::command]
pub fn open_youtube_studio() -> Result<()> {
    tauri_plugin_opener::open_url("https://studio.youtube.com/", None::<&str>)
        .map_err(|_| fail("Could not open YouTube Studio."))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_and_serializes_upload_options() {
        let mut request: Upload = serde_json::from_value(json!({
            "projectId": "project", "exportPath": "test.mp4", "credentialsPath": "test.json",
            "title": " Song ", "description": "Test description", "tags": ["instrumental", "noise music"],
            "category": "10", "visibility": "private", "madeForKids": false,
            "synthetic": true, "notify": false, "embeddable": true, "license": "youtube",
        })).unwrap();
        let future = (chrono::Utc::now() + chrono::TimeDelta::hours(2)).to_rfc3339();
        request.publish_at = Some(future.clone());
        let metadata = request.metadata().unwrap();
        assert_eq!(metadata["snippet"]["title"], "Song");
        assert_eq!(
            metadata["snippet"]["tags"],
            json!(["instrumental", "noise music"])
        );
        assert_eq!(metadata["status"]["publishAt"], future);
        assert_eq!(metadata["status"]["containsSyntheticMedia"], true);
        request.visibility = "public".into();
        assert!(request.metadata().is_err());
        request.publish_at = None;
        request.tags = vec!["x".repeat(501)];
        assert!(request.metadata().is_err());
    }

    #[test]
    fn rejects_callback_with_wrong_state() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        for (state, expected) in [("different", None), ("expected", Some("test+code"))] {
            let mut browser = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
            write!(
                browser,
                "GET /youtube/callback?state={state}&code=test%2Bcode HTTP/1.1\r\n\r\n"
            )
            .unwrap();
            let (mut incoming, _) = listener.accept().unwrap();
            assert_eq!(
                callback(&mut incoming, "expected")
                    .map(|result| result.unwrap())
                    .as_deref(),
                expected
            );
        }
    }

    fn read_request(socket: &mut TcpStream) -> (String, Vec<u8>) {
        socket
            .set_read_timeout(Some(Duration::from_secs(15)))
            .unwrap();
        let mut stream = BufReader::new(socket);
        let mut headers = String::new();
        let mut length = 0;
        loop {
            let mut line = String::new();
            assert_ne!(stream.read_line(&mut line).unwrap(), 0);
            if line == "\r\n" {
                break;
            }
            if let Some((key, value)) = line.split_once(':') {
                if key.eq_ignore_ascii_case("content-length") {
                    length = value.trim().parse().unwrap();
                }
            }
            headers.push_str(&line);
        }
        let mut body = vec![0; length];
        stream.read_exact(&mut body).unwrap();
        (headers, body)
    }

    #[test]
    fn sends_upload_metadata_and_exact_video_bytes() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        listener.set_nonblocking(true).unwrap();
        let endpoint = Url::parse(&format!(
            "http://{}/upload/youtube/v3/videos",
            listener.local_addr().unwrap()
        ))
        .unwrap();
        let session = format!("{endpoint}?uploadType=resumable&upload_id=test");
        let server = std::thread::spawn(move || {
            let accept = || {
                let start = Instant::now();
                loop {
                    match listener.accept() {
                        Ok((socket, _)) => break socket,
                        Err(error)
                            if error.kind() == std::io::ErrorKind::WouldBlock
                                && start.elapsed() < Duration::from_secs(5) =>
                        {
                            std::thread::sleep(Duration::from_millis(10))
                        }
                        Err(error) => panic!("Upload test did not receive a connection: {error}"),
                    }
                }
            };
            let mut metadata_socket = accept();
            let (headers, body) = read_request(&mut metadata_socket);
            assert!(headers.starts_with("POST /upload/youtube/v3/videos?uploadType=resumable&part=snippet%2Cstatus&notifySubscribers=false "));
            assert!(headers
                .to_lowercase()
                .contains("authorization: bearer example"));
            assert_eq!(
                serde_json::from_slice::<Value>(&body).unwrap(),
                json!({"snippet": {"title": "Test"}})
            );
            write!(metadata_socket, "HTTP/1.1 200 OK\r\nLocation: {session}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").unwrap();
            drop(metadata_socket);
            let mut video_socket = accept();
            let (headers, body) = read_request(&mut video_socket);
            assert!(headers
                .starts_with("PUT /upload/youtube/v3/videos?uploadType=resumable&upload_id=test "));
            assert_eq!(body, b"example MP4 bytes");
            write!(video_socket, "HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").unwrap();
            drop(video_socket);
            let mut probe_socket = accept();
            let (headers, body) = read_request(&mut probe_socket);
            assert!(headers.to_lowercase().contains("content-range: bytes */17"));
            assert!(body.is_empty());
            write!(probe_socket, "HTTP/1.1 308 Resume Incomplete\r\nRange: bytes=0-7\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").unwrap();
            drop(probe_socket);
            let mut video_socket = accept();
            let (headers, body) = read_request(&mut video_socket);
            assert!(headers.to_lowercase().contains("content-range: bytes 8-16/17"));
            assert_eq!(body, b"MP4 bytes");
            let response = r#"{"id":"Abcd_1234-x"}"#;
            write!(
                video_socket,
                "HTTP/1.1 201 Created\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{response}",
                response.len()
            )
            .unwrap();
        });
        let mut file = tempfile::tempfile().unwrap();
        file.write_all(b"example MP4 bytes").unwrap();
        let size = file.stream_position().unwrap();
        file.rewind().unwrap();
        let client = Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(4))
            .build()
            .unwrap();
        assert_eq!(
            send_video(
                &client,
                endpoint,
                "example",
                json!({"snippet": {"title": "Test"}}),
                false,
                file,
                size
            )
            .unwrap(),
            "Abcd_1234-x"
        );
        server.join().unwrap();
    }
}
