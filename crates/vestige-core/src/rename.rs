//! Rename engine: templates, find/replace, case conversion, numbering, sanitisation, collision detection.
//! `preview` is a pure dry run; the result is what gets executed, so what the user sees is what happens.

use crate::ops::PlanItem;
use crate::{path_str, Error, Result};
use regex::RegexBuilder;
use rusqlite::{params_from_iter, Connection};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::Path;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Case {
    Lower,
    Upper,
    Title,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct RenameSpec {
    /// e.g. `{artist} - {title} [{status}]`. Empty keeps the current name as the starting point.
    pub template: String,
    /// A literal new name (without extension) for a single inline rename. Takes precedence over `template`.
    pub exact: String,
    pub find: String,
    pub replace: String,
    pub use_regex: bool,
    pub case_sensitive: bool,
    pub case: Option<Case>,
    pub prefix: String,
    pub suffix: String,
    /// First value of `{n}` / `{track_number}`.
    pub start_number: u32,
    /// Minimum digits for `{n}`; 0 pads to the width of the largest number in the batch.
    pub padding: u32,
    /// Replace characters Windows does not allow instead of reporting them.
    pub clean: bool,
}

const RESERVED: [&str; 22] = [
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9", "LPT1", "LPT2", "LPT3", "LPT4",
    "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];
const ILLEGAL: [char; 9] = ['<', '>', ':', '"', '/', '\\', '|', '?', '*'];

/// Returns a human-readable problem if `name` is not a legal Windows file or folder name.
pub fn validate_name(name: &str) -> Option<String> {
    if name.trim().is_empty() {
        return Some("name is empty".into());
    }
    if let Some(c) = name.chars().find(|c| ILLEGAL.contains(c) || c.is_control()) {
        return Some(format!("contains a character Windows does not allow: {c}"));
    }
    if name.ends_with('.') || name.ends_with(' ') {
        return Some("cannot end with a dot or a space".into());
    }
    let base = name.split('.').next().unwrap_or("").trim().to_uppercase();
    if RESERVED.contains(&base.as_str()) {
        return Some(format!("\"{base}\" is a reserved Windows name"));
    }
    if name.encode_utf16().count() > 255 {
        return Some("longer than 255 characters".into());
    }
    None
}

/// Makes a string safe to use as a file name without changing its meaning more than necessary.
pub fn clean_name(name: &str) -> String {
    let replaced: String = name.chars().map(|c| if ILLEGAL.contains(&c) || c.is_control() { '-' } else { c }).collect();
    let collapsed = replaced.split_whitespace().collect::<Vec<_>>().join(" ");
    collapsed.trim_end_matches(['.', ' ']).trim().to_string()
}

fn title_case(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut start = true;
    for c in s.chars() {
        if c.is_alphanumeric() || c == '\'' {
            if start {
                out.extend(c.to_uppercase());
            } else {
                out.extend(c.to_lowercase());
            }
            start = false;
        } else {
            out.push(c);
            start = true;
        }
    }
    out
}

struct Ctx {
    vars: HashMap<&'static str, String>,
    ext: String,
}

/// Renders the new file name (with extension). Returns the name plus any variable that was used but empty.
fn render(spec: &RenameSpec, ctx: &Ctx, number: u32, width: usize) -> std::result::Result<(String, Option<String>), String> {
    let num = format!("{number:0width$}");
    let mut empty_var: Option<String> = None;
    let mut stem = if !spec.exact.is_empty() {
        let dotted = format!(".{}", ctx.ext);
        let typed = spec.exact.trim();
        // Typing the extension is harmless; changing it is not possible here.
        if !ctx.ext.is_empty() && typed.to_lowercase().ends_with(&dotted.to_lowercase()) {
            typed[..typed.len() - dotted.len()].to_string()
        } else {
            typed.to_string()
        }
    } else if spec.template.trim().is_empty() {
        ctx.vars["filename"].clone()
    } else {
        let mut out = String::new();
        let mut rest = spec.template.as_str();
        while let Some(open) = rest.find('{') {
            out.push_str(&rest[..open]);
            let Some(close) = rest[open..].find('}') else {
                return Err("template has an unclosed {".into());
            };
            let key = rest[open + 1..open + close].trim().to_lowercase();
            let value = match key.as_str() {
                "n" | "track_number" | "number" => num.clone(),
                "ext" | "extension" => ctx.ext.clone(),
                k => match ctx.vars.get(k) {
                    Some(v) => {
                        if v.is_empty() && empty_var.is_none() {
                            empty_var = Some(k.to_string());
                        }
                        v.clone()
                    }
                    None => return Err(format!("unknown variable {{{key}}}")),
                },
            };
            out.push_str(&value);
            rest = &rest[open + close + 1..];
        }
        out.push_str(rest);
        // The extension is always preserved; a template may spell it out, but cannot change it.
        let dotted = format!(".{}", ctx.ext);
        if !ctx.ext.is_empty() && out.to_lowercase().ends_with(&dotted.to_lowercase()) {
            out.truncate(out.len() - dotted.len());
        }
        out
    };

    if !spec.find.is_empty() {
        let pattern = if spec.use_regex { spec.find.clone() } else { regex::escape(&spec.find) };
        let re = RegexBuilder::new(&pattern).case_insensitive(!spec.case_sensitive).build().map_err(|e| format!("invalid regular expression: {e}"))?;
        stem = if spec.use_regex {
            re.replace_all(&stem, spec.replace.as_str()).into_owned()
        } else {
            re.replace_all(&stem, regex::NoExpand(&spec.replace)).into_owned()
        };
    }
    stem = match spec.case {
        Some(Case::Lower) => stem.to_lowercase(),
        Some(Case::Upper) => stem.to_uppercase(),
        Some(Case::Title) => title_case(&stem),
        None => stem,
    };
    stem = format!("{}{}{}", spec.prefix, stem, spec.suffix);
    stem = stem.split_whitespace().collect::<Vec<_>>().join(" ");
    if spec.clean {
        stem = clean_name(&stem);
    }
    let name = if ctx.ext.is_empty() { stem } else { format!("{stem}.{}", ctx.ext) };
    Ok((name, empty_var))
}

/// Dry run. Order of `file_ids` decides numbering.
pub fn preview(conn: &Connection, file_ids: &[String], spec: &RenameSpec) -> Result<Vec<PlanItem>> {
    if file_ids.is_empty() {
        return Ok(vec![]);
    }
    let placeholders = vec!["?"; file_ids.len()].join(",");
    let sql = format!(
        "SELECT f.id, f.path, f.filename, f.ext, f.mtime, t.title, a.name, t.status, t.bpm, t.key, t.genre
         FROM files f LEFT JOIN tracks t ON t.id=f.track_id LEFT JOIN artists a ON a.id=t.artist_id WHERE f.id IN ({placeholders})"
    );
    struct Row {
        path: String,
        filename: String,
        ctx: Ctx,
    }
    let mut by_id: HashMap<String, Row> = HashMap::new();
    let mut st = conn.prepare(&sql)?;
    let mut rows = st.query(params_from_iter(file_ids.iter()))?;
    while let Some(r) = rows.next()? {
        let id: String = r.get(0)?;
        let path: String = r.get(1)?;
        let filename: String = r.get(2)?;
        let mtime: i64 = r.get(4)?;
        // Real extension from the name on disk, preserving its case.
        let ext = Path::new(&filename).extension().map(|e| e.to_string_lossy().into_owned()).unwrap_or_default();
        let stem = Path::new(&filename).file_stem().map(|e| e.to_string_lossy().into_owned()).unwrap_or_default();
        let bpm: Option<f64> = r.get(8)?;
        let mut vars: HashMap<&'static str, String> = HashMap::new();
        vars.insert("filename", stem);
        vars.insert("title", r.get::<_, Option<String>>(5)?.unwrap_or_default());
        vars.insert("artist", r.get::<_, Option<String>>(6)?.unwrap_or_default());
        vars.insert("status", r.get::<_, Option<String>>(7)?.map(|s| s.to_uppercase()).unwrap_or_default());
        vars.insert("bpm", bpm.map(|b| if b.fract() == 0.0 { format!("{b:.0}") } else { format!("{b:.1}") }).unwrap_or_default());
        vars.insert("key", r.get::<_, Option<String>>(9)?.unwrap_or_default());
        vars.insert("genre", r.get::<_, Option<String>>(10)?.unwrap_or_default());
        vars.insert("date", ymd(mtime));
        by_id.insert(id, Row { path, filename, ctx: Ctx { vars, ext } });
    }

    let last = spec.start_number as usize + file_ids.len().saturating_sub(1);
    let width = if spec.padding == 0 { last.to_string().len().max(2) } else { spec.padding as usize };

    let mut plan: Vec<PlanItem> = Vec::with_capacity(file_ids.len());
    for (i, id) in file_ids.iter().enumerate() {
        let row = by_id.get(id).ok_or_else(|| Error::NotFound(format!("file {id}")))?;
        let (new_name, mut problem) = match render(spec, &row.ctx, spec.start_number + i as u32, width) {
            Ok((name, empty)) => (name, empty.map(|v| format!("{{{v}}} is empty for this file"))),
            Err(e) => (row.filename.clone(), Some(e)),
        };
        if problem.is_none() {
            problem = validate_name(&new_name);
        }
        let parent = Path::new(&row.path).parent().unwrap_or(Path::new(""));
        let dst = path_str(&parent.join(&new_name));
        plan.push(PlanItem {
            file_id: Some(id.clone()),
            src: row.path.clone(),
            dst,
            old_name: row.filename.clone(),
            changed: new_name != row.filename,
            new_name,
            problem,
        });
    }

    // Collisions: two files in the batch landing on one name, or a name already used on disk by a file
    // that is not itself being renamed away in this batch.
    let mut counts: HashMap<String, usize> = HashMap::new();
    for p in &plan {
        *counts.entry(p.dst.to_lowercase()).or_default() += 1;
    }
    let sources: HashSet<String> = plan.iter().map(|p| p.src.to_lowercase()).collect();
    for p in &mut plan {
        if p.problem.is_some() || !p.changed {
            continue;
        }
        let key = p.dst.to_lowercase();
        if counts[&key] > 1 {
            p.problem = Some("another file in this batch gets the same name".into());
        } else if key != p.src.to_lowercase() && (sources.contains(&key) || Path::new(&p.dst).symlink_metadata().is_ok()) {
            p.problem = Some("a file with this name already exists".into());
        } else if !Path::new(&p.src).is_file() {
            p.problem = Some("source file is missing".into());
        }
    }
    Ok(plan)
}

/// yyyy-mm-dd (UTC) from unix milliseconds, without pulling in a date library.
pub fn ymd(ms: i64) -> String {
    let days = ms.div_euclid(86_400_000);
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    format!("{y:04}-{m:02}-{d:02}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_windows_names() {
        assert!(validate_name("night drive.wav").is_none());
        assert!(validate_name("夜の部屋 – demo.wav").is_none());
        assert!(validate_name("a:b.wav").is_some());
        assert!(validate_name("CON.wav").is_some());
        assert!(validate_name("trailing. ").is_some());
        assert!(validate_name("  ").is_some());
        assert!(validate_name("..\\escape.wav").is_some());
    }

    #[test]
    fn cleans_names() {
        assert_eq!(clean_name("what?  is: this"), "what- is- this");
        assert_eq!(clean_name("dots..."), "dots");
    }

    #[test]
    fn dates() {
        assert_eq!(ymd(0), "1970-01-01");
        assert_eq!(ymd(1_794_355_200_000), "2026-11-11");
    }

    #[test]
    fn title_casing() {
        assert_eq!(title_case("night DRIVE (don't)"), "Night Drive (Don't)");
    }
}
