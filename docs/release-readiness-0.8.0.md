# Soryphase 0.8.0 · Windows x64 Public Beta

The installer is unsigned. See [release notes](release-notes-0.8.0.md) for its SHA-256. The desktop checks run against the executable extracted from the NSIS bundle with generated media in an isolated library.

## Results across 0.8.0 candidates

- 85 Rust tests passed. One Windows shell test requires an interactive desktop and was skipped. 41 JavaScript tests passed. The production build includes strict TypeScript checking.
- The extracted 0.8.0 app switched through 37 interface themes and 19 fullscreen layouts. The test exercised an edited preview, local CSS import, URL rejection, portable file import and export, name conflicts, default recovery and preset persistence. It checked playback at the start and end of layout changes and verified that the independent player override persisted.
- Appearance scroll bounds passed at 1040×620 and 1366×768. The Windows 98 previews used the app styles. Changing the Deck sleeve independently preserved the disc image, rotation and exposure after restart.
- The packaged app rendered a custom two-colour sleeve and a monochrome disc independently. Pixel checks covered the monochrome rim, transparent corners and centre. A randomised disc retained its chosen palette.
- The CD check used an existing song with automatic generation enabled, changed its design, saved a label and verified the preset after restart. It checked centre and edge transparency and wrote a PNG from the preview through the native export command. File tests supplied scratch destinations directly. Native Save As dialogs and every media format were outside that check.
- Layout checks covered 15 sidebar destinations at 1040×620 and 1600×900 with a temporary library. Additional checks opened the badge collection, calendar event, recipe, collaborator, release and video forms. Wide library tables retain horizontal scrolling.
- The packaged app accepted a pointer drag into negative CD rotation values and single-step keyboard changes. The test checked that only one value appeared, verified volume and disc percentages, and reopened the saved design.
- Track stats tests covered missing readings, silent values, playback counts, filtering and opening the matching songs. All 15 measurement tips fit at both window sizes.
- The app measured loudness, range, peaks and spectral energy, played from a selected point on the graph and preserved the original audio. Other checks covered song fields, timed lyrics, restoring drafts, quick release handoff, artist badges and persistence.
- The editor suite covered Home layouts, sidebar contrast, Windows file drop review, board editing, automation undo, fullscreen navigation, MP4 decoding, queue restart and retry. One earlier run timed out reading the library immediately after editing the board. Waiting for the board to reflect the edit before verifying the database passed. Cancellation of an active render took 79 ms in that run.

## Reproduce the checks

Use the Windows build prerequisites in the README, including FFmpeg and FFprobe for the media tests.

```powershell
node --test scripts/*.test.mjs
cargo test -p vestige-core -p soryphase -- --test-threads=1
npm.cmd run release:build
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/smoke-desktop.ps1 -CompanionOnly -ScreenshotDirectory target/companion-shots
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/smoke-desktop.ps1 -EditorsOnly -ScreenshotDirectory target/editor-shots
```

Test the NSIS archive with 7-Zip, extract its soryphase.exe to a new folder inside target and run the following with that relative path.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/smoke-desktop.ps1 -IncludeReleases -IncludeTimeline -IncludeBackground -Executable target/check/soryphase.exe -ScreenshotDirectory target/check/screens -BasePort 9632
```

## Remaining manual checks

- Verify a clean install, upgrade from the previous build with a backed-up library, and uninstall on a separate Windows machine.
- Compare the downloaded installer with the SHA-256 in the release notes before installation.
- The Windows shell folder drop test copied two files from different directories and verified the copies and originals byte for byte. Run it with `cargo test -p soryphase copy_multi_selection_to_windows_folder -- --ignored`. WebView2 tests simulate selection and drag gestures without holding a physical mouse button. Windows skips the native drag loop when the primary button is already up. Confirm a real cross-window drag into FL Studio before claiming compatibility with that host.
- The local Drive HTTP fixture covers private upload, link permission creation, denied sharing, filename preservation and byte counts. Verify real sign-in, access and uploads with a designated Drive account before relying on live delivery.
- Verify Google consent and a private upload with an authorised test account, plus a real Discord delivery to a designated test channel. Local tests do not send anything to these services.
