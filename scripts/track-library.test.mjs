import assert from "node:assert/strict";
import test from "node:test";
import { trackGroups } from "../src/trackLibrary.ts";
import { imagePlacement } from "../src/coverGeometry.ts";

const file = (id, filename, ext, label, duration, extra = {}) => ({
  id, track_id: "room", filename, ext, kind: "audio", version_label: label, duration_ms: duration,
  missing: false, preferred: false, ...extra,
});

test("one approved song keeps mixes separate and expands matching encodes", () => {
  const wav = file("wav", "Room MASTER v3.wav", "wav", "MASTER v3", 120_000, { preferred: true });
  const flac = file("flac", "room master v3.flac", "flac", "MASTER v3", 120_000);
  const mp3 = file("mp3", "Room MASTER v3.mp3", "mp3", "MASTER v3", 120_035);
  const demo = file("demo", "Room Demo.wav", "wav", "DEMO", 116_000);
  const alternate = file("alternate", "Room MASTER v3.aiff", "aiff", "MASTER v3", 124_000);
  const [track] = trackGroups([mp3, demo], [mp3, flac, demo, alternate, wav]);
  assert.equal(track.file.id, "wav");
  assert.deepEqual(track.versions.map((v) => v.files.map((f) => f.id).sort()), [["flac", "mp3", "wav"], ["demo"], ["alternate"]]);
});

test("same filenames on separate tracks stay separate", () => {
  const wav = file("wav", "Room.wav", "wav", null, 10_000);
  const mp3 = file("mp3", "Room.mp3", "mp3", null, 10_000, { track_id: "other" });
  assert.equal(trackGroups([wav, mp3], [wav, mp3]).length, 2);
});

test("square cover crop and fit preserve proportions", () => {
  assert.deepEqual(imagePlacement(1500, 1000, 3000, 3000, "crop", 0.25, 0.5), {
    x: -375, y: 0, width: 4500, height: 3000,
  });
  assert.deepEqual(imagePlacement(1500, 1000, 3000, 3000, "fit", 0.25, 0.5), {
    x: 0, y: 500, width: 3000, height: 2000,
  });
});
