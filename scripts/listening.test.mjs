import assert from "node:assert/strict";
import test from "node:test";
import { activityByDay, activityDays } from "../src/activity.ts";
import { matcher } from "../src/librarySearch.ts";
import { matchGains } from "../src/comparison.ts";

const song = {
  filename: "New Song.wav", kind: "audio", dir: "D:\\Music", status: "mix", tag_artist: "An Artist",
  key: "F# minor", ext: "wav", rating: 4, bpm: 121, duration_ms: 30000,
  tags: ["Late Night"], favourite: true, release_count: 0, versions: 2, mtime: 0,
};

test("smart views combine text, quoted phrases, ranges, musical keys and missing values", () => {
  assert.ok(matcher('artist:"an artist" key:F#m rating:4+ tag:"late night" bpm:120-140 is:favourite duration:0-30 ext:.wav')(song));
  assert.ok(matcher('new key:"F# minor" missing:project missing:cover versions:2+')(song));
  for (const query of ["key:F", "key:F#maj", "rating:5", "missing:key", "duration:31+", "bpm:120-130-140"]) {
    assert.equal(matcher(query)(song), false, query);
  }
  assert.equal(matcher("rating:0+")({ ...song, rating: null }), false);
  assert.equal(matcher("missing:bpm")({ ...song, kind: "video", bpm: null }), false);
});

test("old unfinished exports use modification age and exclude missing, archived and released songs", () => {
  const query = "age:30+ is:unfinished";
  assert.equal(matcher(query, 30 * 86400000 - 1)(song), false);
  const matches = matcher(query, 30 * 86400000);
  assert.ok(matches(song));
  for (const extra of [{ missing: true }, { release_count: 1 }, { status: "archived" }, { status: "live" }])
    assert.equal(matches({ ...song, ...extra }), false);
});

test("calendar spans leap days, daylight saving changes and adjacent periods without losing dates", () => {
  assert.deepEqual(activityDays("2024-03-01", 3, 0), ["2024-02-28", "2024-02-29", "2024-03-01"]);
  const current = activityDays("2026-12-14", 365, 0);
  assert.equal(new Set(current).size, 365);
  assert.equal(current[0], "2025-12-15");
  assert.equal(activityDays("2026-12-14", 365, 365).at(-1), "2025-12-14");
});

test("activity distinguishes songs, imports, supplied creation dates, releases and accepted uploads", () => {
  const f = { ...song, track_id: "grouped", imported_at: +new Date(2026, 4, 1, 22), id: "first", made_on: "2024-02-29" };
  const files = [{ ...f, imported_at: +new Date(2026, 5, 1), id: "later" }, f, { ...f, id: "third", track_id: "other", made_on: null }];
  const count = metric => activityByDay(metric, files, [], []);
  assert.equal(count("songs").get("2026-05-01").length, 2);
  assert.equal(count("songs").size, 1);
  assert.equal(count("audio").size, 2);
  assert.equal(count("made").get("2024-02-29").length, 1);
  assert.equal(count("made").size, 1);
  const releases = ["draft", "packaged", "submitted", "live"].map(distribution_status => ({distribution_status, release_date: "2026-10-21"}));
  assert.equal(activityByDay("live", [], releases, []).get("2026-10-21").length, 1);
  const uploads = ["draft", "failed", "accepted", "uploading"].map(state =>
    ({state, result: {id:"id"}, request: {title: "mix"}, updatedAt: f.imported_at}));
  assert.equal(activityByDay("uploads", [], [], uploads).get("2026-05-01").length, 1);
});

test("matching only attenuates, ignores silence and requires both readings", () => {
  assert.deepEqual(matchGains(-10, -30), [0.1, 1]);
  assert.deepEqual(matchGains(-30, -10), [1, 0.1]);
  assert.equal(matchGains(null, -14), null);
  assert.equal(matchGains(-70, -10), null);
});
