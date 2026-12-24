import type { FileRow } from "./api";

const day = 86_400_000;
const normalKey = (value: string) => value.toLowerCase().replace(/♯/g, "#").replace(/♭/g, "b")
  .replace(/\s/g, "").replace(/(minor|min)$/, "m").replace(/major$/, "maj");

function numeric(value: string) {
  const range = /^(\d+(?:\.\d+)?)(?:-(\d+(?:\.\d+)?)|(\+))?$/.exec(value);
  if (!range) return () => false;
  const low = Number(range[1]);
  const high = range[3] ? Infinity : Number(range[2] ?? low);
  return (n?: number | null) => n != null && n >= low && n <= high;
}

/** All terms must match one file. Relative dates are recalculated on each search or library refresh. */
export function matcher(search: string, now = Date.now()): (file: FileRow) => boolean {
  const terms = search.toLowerCase().match(/(?:[^\s"]+|"[^"]*"?)+/g) ?? [];
  const tests = terms.map((raw): ((file: FileRow) => boolean) => {
    const term = raw.replaceAll('"', "");
    const colon = term.indexOf(":");
    const field = colon > 0 && colon < term.length - 1 ? term.slice(0, colon) : "";
    const value = term.slice(colon + 1);
    const contains = (s: string | null) => s?.toLowerCase().includes(value) ?? false;
    switch (field) {
      case "artist": return f => contains(f.artist ?? f.tag_artist);
      case "status": return f => (f.status ?? "").includes(value.replaceAll(" ", "_"));
      case "tag": return f => f.tags.some(contains);
      case "ext": return f => f.ext.toLowerCase() === value.replace(/^\./, "");
      case "genre": return f => contains(f.genre);
      case "key": return f => !!f.key && normalKey(f.key) === normalKey(value);
      case "bpm": case "rating": case "duration": case "age": case "versions": {
        const within = numeric(value);
        if (field === "bpm") return f => within(f.bpm);
        if (field === "rating") return f => within(f.rating);
        if (field === "versions") return f => within(f.versions);
        if (field === "age") return f => within(Math.floor((now - f.mtime) / day));
        return f => f.duration_ms != null && within(f.duration_ms / 1000);
      }
      case "missing":
        switch (value) {
          case "cover": return f => f.kind === "audio" && !f.cover_path;
          case "project": return f => f.kind === "audio" && !f.project_file_id;
          case "bpm": return f => f.kind === "audio" && f.bpm == null;
          case "key": return f => f.kind === "audio" && !f.key;
          case "rating": return f => !f.rating;
          case "file": return f => f.missing;
        }
        break;
      case "is":
        switch (value) {
          case "favourite": case "favorite": return f => f.favourite;
          case "preferred": return f => f.preferred;
          case "duplicate": return f => !f.missing && f.copies > 1;
          case "unfinished": return f => f.kind === "audio" && !f.missing && !f.release_count &&
            (!f.status || ["idea", "sketch", "demo", "wip", "arrangement", "mix"].includes(f.status));
        }
    }
    return f => [f.filename, f.title, f.final_title, f.artist ?? f.tag_artist, f.genre, f.dir, ...f.tags]
      .some(s => s?.toLowerCase().includes(term));
  });
  return f => tests.every(test => test(f));
}
