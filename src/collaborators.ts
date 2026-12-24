export const collaboratorsKey = "collaborators.entries";

export interface Collaborator {
  id: string;
  name: string;
  sound?: string;
  bpm?: string;
  terms?: string;
  handle: string;
  links: string;
  stage: "To contact" | "Beat sent" | "In conversation" | "Working together" | "Worked together";
  lastSent: string;
  lastWorked: string;
  followUp: string;
  notes: string;
}

export const stages: Collaborator["stage"][] = ["To contact", "Beat sent", "In conversation", "Working together", "Worked together"];

export function readCollaborators(raw?: string): Collaborator[] {
  try {
    const entries = JSON.parse(raw ?? "[]");
    return Array.isArray(entries) ? entries.filter((entry) => typeof entry?.id === "string" && typeof entry?.name === "string") : [];
  } catch { return []; }
}

export function localDay(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function collaboratorSheet(entries: Collaborator[]) {
  const cell = (value: string) => (/^\s*[=+@-]/.test(value) ? "'" : "") + value.replace(/[\t\r\n]+/g, " ");
  return [
    "Artist\tContact\tLinks\tStage\tLast beat sent\tLast worked together\tFollow-up\tNotes\tGenres and references\tBPM\tTerms",
    ...entries.map(({ name, handle, links, stage, lastSent, lastWorked, followUp, notes, sound, bpm, terms }) =>
      [name, handle, links, stage, lastSent, lastWorked, followUp, notes, sound??'', bpm??'', terms??''].map(cell).join("\t")),
  ].join("\r\n");
}
