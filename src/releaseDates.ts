// Release-date planning. Mirrors vestige-core's release_checks so the editor can suggest dates without a round trip.

/** Lead time most distributors ask for so a release reaches every store on the day. */
export const LEAD_DAYS = 21;
/** Spotify editorial pitches must be in at least this many days before release. */
export const PITCH_DAYS = 7;

function parse(date: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y!, m! - 1, d!);
}

function iso(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function addDays(date: string, days: number): string {
  const d = parse(date);
  d.setDate(d.getDate() + days);
  return iso(d);
}

export function todayIso(): string {
  return iso(new Date());
}

/** The first Friday at least three weeks from today. New music comes out on Fridays worldwide. */
export function suggestedDate(from = todayIso()): string {
  const d = parse(addDays(from, LEAD_DAYS));
  d.setDate(d.getDate() + ((5 - d.getDay() + 7) % 7));
  return iso(d);
}

export function daysUntil(date: string, from = todayIso()): number {
  return Math.round((+parse(date) - +parse(from)) / 86_400_000);
}

/** "Fri 18 Dec" */
export function shortDate(date: string): string {
  return parse(date).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
}
