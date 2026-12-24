import type { FileRow } from "./api";

export interface TrackGroup {
  id: string;
  file: FileRow;
  versions: { id: string; files: FileRow[] }[];
}

export function isReadableAudio(file: FileRow) {
  return file.kind === "audio" && !file.missing && !file.probe_error;
}

export function showsTrackRows(preset: string, layout?: string) {
  return layout !== "files" && ["audio", "songs", "inbox", "release_ready", "recent", "unorganised", "missing_meta"].includes(preset);
}

export function trackGroups(matches: FileRow[], files: FileRow[]): TrackGroup[] {
  const groups = new Map<string, FileRow[]>();
  for (const file of matches) {
    if (file.track_id && file.kind === "audio" && !groups.has(file.track_id)) {
      groups.set(file.track_id, []);
    }
  }
  for (const file of files) {
    if (file.track_id && file.kind === "audio") groups.get(file.track_id)?.push(file);
  }
  return [...groups].flatMap(([id, members]) => {
    const ordered = [...members].sort((a, b) =>
      Number(isReadableAudio(b)) - Number(isReadableAudio(a)) || Number(b.preferred) - Number(a.preferred),
    );
    const file = ordered[0];
    if (!file) return [];
    const versions: TrackGroup["versions"] = [];
    for (const member of ordered) {
      const stem = (row: FileRow) => row.filename.slice(0, -(row.ext.length + 1)).normalize("NFC").toLowerCase();
      const label = (row: FileRow) => (row.version_label ?? "").trim().toLowerCase();
      const version = versions.find(({ files: siblings }) => siblings.every((sibling) =>
        stem(member) === stem(sibling) && label(member) === label(sibling)
        && (member.ext !== sibling.ext || (!!member.hash && member.hash === sibling.hash))
        && member.duration_ms != null && sibling.duration_ms != null
        && Math.abs(member.duration_ms - sibling.duration_ms) <= Math.min(120, 0.015 * Math.min(member.duration_ms, sibling.duration_ms)),
      ));
      if (version) version.files.push(member);
      else versions.push({ id: member.id, files: [member] });
    }
    return [{ id, file, versions }];
  });
}
