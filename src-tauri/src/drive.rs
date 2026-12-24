use crate::youtube::{google_authorize, upload_session};
use reqwest::{
    blocking::{Body, Client, Response},
    Url,
};
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    fs::File,
    path::Path,
    sync::Mutex,
    time::{Duration, Instant},
};
use vestige_core::{video, Error, Result};

static SESSION: Mutex<Option<(String, Instant, String)>> = Mutex::new(None);
const API: &str = "https://www.googleapis.com";
const SCOPE: &str = "https://www.googleapis.com/auth/drive.file";

#[derive(Serialize)]
pub struct Receipt {
    url: String,
    shared: bool,
}

fn err(s: &str) -> Error {
    Error::Invalid(s.into())
}

fn checked(response: reqwest::Result<Response>) -> Result<Response> {
    let r = response
        .map_err(|_| err("Drive connection interrupted. Check My Drive before trying again."))?;
    if r.status().is_success() {
        return Ok(r);
    }
    Err(match r.status().as_u16(){
        401=>err("Drive access expired. Try again to sign in."),
        403=>err("Drive denied access. Check the Drive API is enabled, your storage and account permissions."),
        _=>err(&format!("Drive request failed (HTTP {}). Check My Drive before retrying.",r.status().as_u16()))
    })
}

fn upload(client: &Client, base: &str, token: &str, path: &Path, share: bool) -> Result<Receipt> {
    let file = File::open(path)?;
    let meta = file.metadata()?;
    if !meta.is_file() || meta.len() == 0 || path.is_symlink() {
        return Err(err("Select an available, non-empty media file."));
    }
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| err("Invalid filename."))?;
    let endpoint = Url::parse(&format!(
        "{base}/upload/drive/v3/files?uploadType=resumable&fields=id,size"
    ))
    .map_err(|_| err("Invalid Drive endpoint."))?;
    let created = checked(
        client
            .post(endpoint.clone())
            .bearer_auth(token)
            .header("X-Upload-Content-Length", meta.len())
            .json(&json!({"name":name}))
            .send(),
    )?;
    let session = upload_session(&created, &endpoint)?;
    let reply = checked(
        client
            .put(session)
            .bearer_auth(token)
            .body(Body::sized(file, meta.len()))
            .send(),
    )?;
    let data: Value = reply
        .json()
        .map_err(|_| err("Drive returned no receipt. Check My Drive before trying again."))?;
    let id = data["id"]
        .as_str()
        .filter(|s| {
            !s.is_empty()
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
        })
        .ok_or_else(|| err("Could not verify the Drive file ID. Check My Drive."))?;
    if data["size"].as_str().and_then(|s| s.parse::<u64>().ok()) != Some(meta.len()) {
        return Err(err(
            "Could not verify the uploaded size. Check the file in My Drive.",
        ));
    }
    let shared = share
        && checked(
            client
                .post(format!("{base}/drive/v3/files/{id}/permissions"))
                .bearer_auth(token)
                .json(&json!({"role":"reader","type":"anyone","allowFileDiscovery":false}))
                .send(),
        )
        .is_ok();
    Ok(Receipt {
        url: format!("https://drive.google.com/file/d/{id}/view"),
        shared,
    })
}

#[tauri::command]
pub fn disconnect_drive() -> Result<()> {
    *SESSION
        .try_lock()
        .map_err(|_| err("Wait for the current Drive upload to finish."))? = None;
    Ok(())
}

#[tauri::command]
pub async fn upload_drive(
    state: tauri::State<'_, super::AppState>,
    file_id: Option<String>,
    project_id: Option<String>,
    export_path: Option<String>,
    credentials: String,
    share: bool,
) -> Result<Receipt> {
    let path:String=match (file_id,project_id,export_path){
        (Some(id),None,None)=>state.db().query_row("SELECT path FROM files WHERE id=?1 AND missing=0 AND kind IN ('audio','video','artwork')",[id],|row|row.get(0))?,
        (None,Some(id),Some(path)) if video::get(&state.db(),&id)?.exports.iter().any(|e|e.path==path)=>path,
        _=>return Err(err("Choose an indexed media file or saved video export."))
    };
    tauri::async_runtime::spawn_blocking(move || {
        let mut session = SESSION
            .try_lock()
            .map_err(|_| err("Another Drive upload is running."))?;
        let client = Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(15))
            .timeout(Duration::from_secs(1800))
            .build()
            .map_err(|_| err("Could not initialise Drive networking."))?;
        if !session
            .as_ref()
            .is_some_and(|(c, until, _)| *c == credentials && *until > Instant::now())
        {
            let t = google_authorize(&client, &credentials, SCOPE)?;
            *session = Some((
                credentials,
                Instant::now() + Duration::from_secs(t.expires_in.clamp(60, 7200) - 60),
                t.access_token,
            ));
        }
        let token = &session.as_ref().ok_or_else(|| err("Sign in again."))?.2;
        let result = upload(&client, API, token, Path::new(&path), share);
        if result.is_err() {
            *session = None;
        }
        result
    })
    .await
    .map_err(|_| err("Upload stopped. Check My Drive before retrying."))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{BufRead, BufReader, Read, Write},
        net::TcpListener,
    };
    #[test]
    fn private_and_link_uploads() {
        for (share, denied) in [(false, false), (true, false), (true, true)] {
            let server = TcpListener::bind("127.0.0.1:0").unwrap();
            let base = format!("http://{}", server.local_addr().unwrap());
            let endpoint = base.clone();
            let handle = std::thread::spawn(move || {
                for step in 0..if share { 3 } else { 2 } {
                    let (mut socket, _) = server.accept().unwrap();
                    let mut reader = BufReader::new(&mut socket);
                    let mut headers = String::new();
                    loop {
                        let mut line = String::new();
                        assert!(reader.read_line(&mut line).unwrap() > 0);
                        if line == "\r\n" {
                            break;
                        }
                        headers.push_str(&line);
                    }
                    let len = headers
                        .to_lowercase()
                        .lines()
                        .find_map(|l| {
                            l.strip_prefix("content-length: ")
                                .and_then(|n| n.parse::<usize>().ok())
                        })
                        .unwrap();
                    let mut body = vec![0; len];
                    reader.read_exact(&mut body).unwrap();
                    let mut status = "200 OK";
                    let mut location = String::new();
                    let mut reply = "{}";
                    match step {
                        0 => {
                            assert!(headers
                                .starts_with("POST /upload/drive/v3/files?uploadType=resumable"));
                            assert_eq!(
                                serde_json::from_slice::<Value>(&body).unwrap()["name"],
                                "Démo.wav"
                            );
                            location = format!(
                                "Location: {endpoint}/upload/drive/v3/files?upload_id=123\r\n"
                            );
                        }
                        1 => {
                            assert!(headers.starts_with("PUT "));
                            assert_eq!(body, b"audio");
                            reply = r#"{"id":"abc_1","size":"5"}"#;
                        }
                        _ => {
                            assert!(headers.starts_with("POST /drive/v3/files/abc_1/permissions "));
                            assert_eq!(
                                serde_json::from_slice::<Value>(&body).unwrap(),
                                json!({"type":"anyone","role":"reader","allowFileDiscovery":false})
                            );
                            if denied {
                                status = "403 Forbidden";
                            }
                        }
                    }
                    write!(socket,"HTTP/1.1 {status}\r\n{location}Connection: close\r\nContent-Length: {}\r\n\r\n{reply}",reply.len()).unwrap();
                }
            });
            let dir = tempfile::tempdir().unwrap();
            let path = dir.path().join("Démo.wav");
            std::fs::write(&path, b"audio").unwrap();
            let client = Client::builder()
                .no_proxy()
                .timeout(Duration::from_secs(5))
                .build()
                .unwrap();
            let receipt = upload(&client, &base, "test", &path, share).unwrap();
            handle.join().unwrap();
            assert_eq!(receipt.shared, share && !denied);
            assert_eq!(receipt.url, "https://drive.google.com/file/d/abc_1/view");
            assert_eq!(std::fs::read(path).unwrap(), b"audio");
        }
    }
}
