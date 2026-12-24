//! Finding FFmpeg and FFprobe, and installing them for people who don't have them.
//!
//! They are looked up on PATH first, then where winget puts them. The winget places matter
//! because a fresh install only reaches PATH for programs started after it.

use crate::{Error, Result};
use serde::Serialize;
use std::{env, path::{Path, PathBuf}, process::Command};

/// The winget package the Install button uses: a static build with the common codecs.
pub const PACKAGE: &str = "Gyan.FFmpeg.Essentials";
/// Rough download size of that package, shown on the button.
pub const DOWNLOAD_MB: u32 = 110;

#[derive(Serialize)]
pub struct Status {
    pub available: bool,
    pub ffmpeg: Option<String>,
    pub ffprobe: Option<String>,
    /// Whether the one-click install can work on this computer.
    pub can_install: bool,
    pub download_mb: u32,
}

fn exe(name: &str) -> String {
    if cfg!(windows) && !name.ends_with(".exe") { format!("{name}.exe") } else { name.to_owned() }
}

fn on_path(file: &str) -> Option<PathBuf> {
    env::var_os("PATH").and_then(|path| env::split_paths(&path).map(|dir| dir.join(file)).find(|p| p.is_file()))
}

fn winget_dir() -> Option<PathBuf> {
    env::var_os("LOCALAPPDATA").map(|dir| Path::new(&dir).join("Microsoft").join("WinGet"))
}

/// `Packages\Gyan.FFmpeg*\<build>\bin\<file>` for any Gyan build winget has unpacked.
fn in_winget_packages(file: &str) -> Option<PathBuf> {
    let packages = winget_dir()?.join("Packages");
    let mut found = Vec::new();
    for package in std::fs::read_dir(packages).ok()?.flatten() {
        if !package.file_name().to_string_lossy().to_ascii_lowercase().starts_with("gyan.ffmpeg") { continue; }
        for build in std::fs::read_dir(package.path()).into_iter().flatten().flatten() {
            let candidate = build.path().join("bin").join(file);
            if candidate.is_file() { found.push(candidate); }
        }
    }
    found.sort();
    found.pop()
}

/// Where a tool is, if it is anywhere we know to look.
pub fn find(name: &str) -> Option<PathBuf> {
    let file = exe(name);
    on_path(&file)
        .or_else(|| winget_dir().map(|dir| dir.join("Links").join(&file)).filter(|p| p.is_file()))
        .or_else(|| in_winget_packages(&file))
}

/// A command for the tool, using the full path when it is found off PATH.
pub fn command(name: &str) -> Command {
    let mut command = Command::new(find(name).unwrap_or_else(|| PathBuf::from(name)));
    hide_window(&mut command);
    command
}

fn hide_window(command: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    #[cfg(not(windows))]
    let _ = command;
}

fn winget() -> Option<PathBuf> {
    if !cfg!(windows) { return None; }
    on_path("winget.exe").or_else(|| {
        env::var_os("LOCALAPPDATA").map(|dir| Path::new(&dir).join("Microsoft").join("WindowsApps").join("winget.exe")).filter(|p| p.is_file())
    })
}

pub fn status() -> Status {
    let ffmpeg = find("ffmpeg").map(|p| p.to_string_lossy().into_owned());
    let ffprobe = find("ffprobe").map(|p| p.to_string_lossy().into_owned());
    Status { available: ffmpeg.is_some() && ffprobe.is_some(), ffmpeg, ffprobe, can_install: winget().is_some(), download_mb: DOWNLOAD_MB }
}

/// The message shown wherever a feature needs FFmpeg and it is missing.
pub fn missing_message() -> String {
    "FFmpeg is not installed. Install it from Settings → FFmpeg (one click).".into()
}

/// Installs FFmpeg for the current user with winget. No administrator rights are needed.
pub fn install() -> Result<Status> {
    if status().available { return Ok(status()); }
    let winget = winget().ok_or_else(|| Error::Invalid(
        "Windows' app installer (winget) isn't available here. Download FFmpeg from gyan.dev/ffmpeg/builds instead.".into()))?;
    let mut command = Command::new(winget);
    command.args([
        "install", "--id", PACKAGE, "--exact", "--source", "winget", "--silent",
        "--accept-package-agreements", "--accept-source-agreements", "--disable-interactivity",
    ]);
    hide_window(&mut command);
    let output = command.output()?;
    let after = status();
    if after.available { return Ok(after); }
    let text = String::from_utf8_lossy(&output.stdout);
    let last = text.lines().rev().map(str::trim)
        .find(|line| !line.is_empty() && line.chars().any(char::is_alphabetic))
        .unwrap_or("no details");
    Err(Error::Invalid(format!("FFmpeg didn't install ({last}). You can download it from gyan.dev/ffmpeg/builds instead.")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_nothing_for_a_tool_that_does_not_exist() {
        assert!(find("soryphase-no-such-tool").is_none());
    }

    #[test]
    fn a_found_tool_is_a_real_file() {
        if let Some(path) = find("ffmpeg") { assert!(path.is_file()); }
    }
}
