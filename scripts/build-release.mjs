// Release build that keeps this computer's folder names out of the shipped program.
// Rust embeds source paths (for panic messages), including the Cargo cache under the user's home folder.
// This rewrites those prefixes to neutral ones for this build only. Usage: npm run release:build
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { resolve } from "node:path";

const home = homedir();
const project = resolve(import.meta.dirname, "..");
const cargoHome = process.env.CARGO_HOME ?? resolve(home, ".cargo");
const rustupHome = process.env.RUSTUP_HOME ?? resolve(home, ".rustup");

// Most specific first: rustc applies the last matching prefix, so the broad home mapping goes first.
const remaps = [
  [home, "home"],
  [rustupHome, "rustup"],
  [resolve(cargoHome, "registry", "src"), "crates"],
  [resolve(cargoHome, "git", "checkouts"), "git"],
  [project, "soryphase"],
];
const flags = remaps.flatMap(([from, to]) => ["--remap-path-prefix", `${from}=${to}`]);
const existing = process.env.CARGO_ENCODED_RUSTFLAGS ? process.env.CARGO_ENCODED_RUSTFLAGS.split("\x1f") : [];
const env = { ...process.env, CARGO_ENCODED_RUSTFLAGS: [...existing, ...flags].join("\x1f") };

const result = spawnSync("npx", ["tauri", "build", ...process.argv.slice(2)], { cwd: project, env, stdio: "inherit", shell: true });
process.exit(result.status ?? 1);
