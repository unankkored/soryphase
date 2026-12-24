# Soryphase 0.8.0 · song workflows

Windows x64 Public Beta. Close Soryphase and back up the local database before changing builds.

## Review imports with a recipe

In **Autopilot → New recipe**, choose existing and future imports or only files imported from now. Optionally scope the rule to one indexed folder, audio format, filename fragment and status. For example, select WAV, enter “master” and choose a Masters collection you created earlier.

Use **Add step** to combine up to 12 tag and collection actions. Only missing links are added. Each approved batch succeeds or rolls back together. Saving starts matching. It never moves a file, posts media or changes metadata. **Review** shows the matching filenames and folders. Select individual songs or all matches, then apply the proposed tag or collection membership. One matching version qualifies the song. Existing tags and memberships are excluded. **Undo recipe** reverses the last approval while you remain on Autopilot. Pausing or removing a rule keeps changes already made. Future imports include manual scans and watched folders. Disabling a rule pauses review without resetting its start date.

## Export more than one MP4

In **Videos**, set the picture, music and timing, then open **Batch export**. Choose landscape (1280×720), vertical (720×1280), square (720×720) or a combination. Select an existing folder and choose **Save and export**. The editor saves the current project once and uses its timeline for every output. Dimensions are appended to the filename. Fit keeps the frame with padding. Fill can crop a different part of the picture for each size.

**Jobs** in the sidebar gathers active scans, renders and unresolved YouTube uploads. **Review upload** opens the submission for review. Check interrupted uploads in YouTube Studio before retrying. Single and batch exports share **Videos → Render queue**. Jobs run one at a time using the edit saved when you added them. Keep source files available. **Run in background** lets you leave the editor. **Pause queue** holds upcoming jobs. **Cancel render** stops the selected job, including an active encode. After a restart, choose **Resume queue** for pending jobs or **Retry** for an interrupted export. Use **Open project** on a failed job to edit the current project. **Retry** uses the edit saved with the job. In YouTube uploads, **Open video project** on a failed upload returns to its source if still available. Completed videos remain linked. If a name is taken, choose **Retry elsewhere…** to preserve the existing file.

## Calendar and planning

Choose **Calendar → New event**, double-click a day, or select a date and use **Add on this day**. Enter a title, date, optional local time, event type and notes. Select **Save event**. Click the event in the agenda to reschedule, edit or remove it. **My events** controls visibility. Removing a personal event leaves all music and linked records untouched.

Home's **Upcoming** area shows a personal event when its date comes before the next planned release. Select it to open that day. Personal reminders are calendar entries only. They do not trigger Windows alerts, uploads or messages. Edit a linked release date in Releases, a follow-up in Collaborators or an upload schedule in YouTube uploads.

## From lyrics to a video

1. Open **Lyrics and FL Studio → Timed lyrics** on a song, or **Time lyrics** in a video with library music. Choose **Paste lyrics** and paste plain text. Each line gets its own cue. Use **Append lines** to keep existing timing, or replace the draft and start over. You can also import UTF-8 TXT, LRC or SRT. Start playback, select **Start timing** and press Space at each line. Click a line number to start again from there. Edit seconds for precision.
2. The timed draft belongs to that audio file. Export TXT for plain text, LRC for line starts or SRT for ranges. To change the shared song lyrics, use **Use as song draft** in the song view and **Save lyrics**. **Load song text** resets timestamps and can be undone while the editor is open. **Write** and **Sync** edit the same take. Name a draft and choose **Save version** before trying a rewrite. Restore it from **Saved drafts** on any recording of the song. Other recordings import only the words.
3. In **Videos**, choose the audio, then **Use full audio** or trim the range. Choose **Add lyrics** to snapshot the timed draft. Trim or move the music and the captions follow. Use **Refresh lyrics** to pull in later changes. Changing music clears the snapshot. Templates keep styling and omit lyrics.
4. Click a lyric segment to seek. Drag the edges of text clips, split at the playhead and enable beat snapping for a song with BPM. The beat grid assumes a downbeat at source time zero. It affects scrubbing and text placement. The waveform uses cached library peaks.
5. Set picture effects, music and source levels and fade duration. Video speed affects moving footage and its original audio. Fades apply to picture and added music. **Expand preview** has transport controls and Escape returns to editing. Check the MP4 after export. Browser filters and FFmpeg can differ, especially blur, negative and text placement.

Use a recent FFmpeg with drawtext and Arial on Windows. Long filter graphs require support for `-/filter:v`. Each project supports 24 independent text clips and 500 lyric lines. Text size is a maximum. Long titles and captions automatically shrink to fit. Break long lines manually for more readable type. Use SRT to preserve line breaks and gaps.

## Cover variants

**Edit artwork** opens a canvas with drag framing, rotation, flips and locked pixel sizing. **Save look** stores one reusable set of colour and texture controls. The text layer, framing and size stay with the current edit. **Before effects** keeps framing and temporarily hides grading and text. **Show edits** returns to the export view.

Save a new variant or use **Export image** for a separate copy. Fit mode supports transparent PNG and WebP. JPEG and WebP lower quality as needed to meet the chosen limit. PNG needs smaller dimensions when over budget. No export replaces an existing path.

## Try the connected workflow

1. Open **Home → Rediscover**. Choose **Daily five**, older unfinished work, an anniversary, recently played or most played. The artist control filters this listening list. The daily selection is repeatable for a given date and set of eligible songs.
2. Play a song, then press **Studio**. Click the waveform to seek. Set the in and out points, loop the selection, change the speed or save a note. **Mark hook** sets the starting point for a later shortlist review. **Select clip** uses the next note, or up to 30 seconds if there is none. **Export clip** creates a copy. **Make video** opens a draft for that section.
3. Open **Library → Covers** and try grouping by artist, project, key, tempo, status or import month. Drop selections onto named sidebar collections. Saved library views appear under **Smart collections**. They update with the filters and do not store manual members.
4. Right-click an audio file to manage covers, edit lyrics, open a linked FLP, pin the song or prepare a video. **Song details & history** includes track colour, custom fields, file notes, modification dates, existing loudness readings, export actions and recipient history.
5. In **Start shortlist**, choose a collection. Use K, P, M, S and U to keep, pass, defer, skip or undo. Undoing a keep removes the membership added by that decision. Previous revisits a song. Resume restores the last saved queue and cursor if all source files and the destination still exist. Auto-next skips on reaching the chosen limit. Review maybes at the end. **Pack picks** and **Release picks** use keeps from this session.
6. Right-click one or more audio files and choose **Beat pack & audio export**. Source copies preserve tags. Conversion creates copies with metadata mapping disabled. Pick a recipient to keep a record. Presets save naming, contact, licence, format, cover, ZIP and size options. Check these before sharing. Fades, trims, reverse, sample rate and mono settings apply only to the current conversion. Reverse is limited to ten minutes. The size limit is checked on the final staged output.
7. Share the resulting files manually. In **Collaborators**, expand the pack, enter its actual send date and update each song’s status. A prepared pack with no date will not trigger a duplicate-send warning. The check uses file identity, track identity and matching file hashes.

## How to read Home

Use the sliders beside **What's next** to start with **Balanced**, **Listening focus**, **Planning** or **Wide library**. You can then adjust the sections, width, order and pinned shortcut. The featured sleeve plays the current song or latest playable import for the listening artist. Click the title to open its workspace. On short windows the sleeve gives way to reminders.

- The main page stays within the window. Longer lists use pages or separate dialogs.
- **Recap** compares this month to the full previous month. A finish is a change to Final, once per song per day. The goal counts those changes. Streaks use the selected metric and include a streak ending yesterday.
- Watched additions can include copies. Replaced audio and changed FLPs are observed by hash and grouped by modification day. Initial folder imports do not prove creation. **Tracks made** uses user-entered dates.
- Player starts count once within a 30-second interval per file. Separate comparison and shortlist players are excluded. Videos use saved render records. Beat sends count songs in manually dated packs. Productivity combines creation, FLP edits, exports, finishes, video renders, sends, uploads and live releases. It can include several actions for one song.
- Retention is opt-in for player history, FLP edits, observed exports and finishes after removal. Turning it off purges retained events for removed subjects. Grouping and removing library items can change other totals. Pack records are separate and can contain names and local paths.

## Fullscreen player

Play a track and press **F11**, use the outward arrows beside the volume slider, or right-click a song and choose **Open fullscreen player**. From Studio, **Full screen** opens the same player. Escape returns to the previous view. The fullscreen shortcut is editable in Settings → Keyboard.

- Press Space to play or pause, or click the artwork. Left and right arrows seek five seconds when a slider does not have focus. Drag the waveform to scrub.
- **Queue** follows the current playback list. Click a title to switch songs. **Lyrics** uses the current file’s timed draft or the song’s plain lyrics. Timed lines follow playback and act as seek buttons.
- Use the sun button to toggle the blurred artwork backdrop. Settings → Appearance also lets you keep controls visible, or reclaim vertical space with a compact player bar. Moving the pointer brings back hidden controls.
- No cover yet? The display uses the same generated sleeve as Deck.

## Dragging files into other apps

Use **Library → Files** for exact mixes, renders and formats. Pick one or more rows using Ctrl or Shift. Release the modifier and drag any selected row by its title. The receiving app decides how to import the selection. Soryphase offers a copy-only file list and leaves the originals in place. If a file has gone offline, rescan before retrying.

In **Tracks**, a grouped row represents one audio file. Expand it to pick individual files. Covers, Deck, Board and Artwork also support dragging. Inside Soryphase the folder and collection drop targets still use the selection.

## Choosing a layout

**Board** groups filtered songs by status. Change a single song with its dropdown, or turn on **All stages** and drag a song to a stage. Ctrl-click to select several songs before dragging. This edits library metadata and leaves every file in place. **Compact** reduces the card size. In Library, **Actions → Pin actions** keeps the tools visible. **Unpin actions** returns them to the menu.

**Settings → Appearance** controls corner style and interface font independently of theme and scale.

**Tracks** keeps versions grouped. **Files** shows each physical export. **Covers** can show large tiles or compact cards with tempo and key. The abstract sleeves on songs without artwork are temporary display graphics. They do not count as attached artwork or get packaged in a release.

**Deck** puts a sleeve and playback controls beside the filtered tracklist. Pick a row, then use the arrow keys to browse and Space to listen. Turn on Follow playback to return to the playing song. Double-click the title for the workspace. Ctrl-click to select multiple songs.

Use the button beside the app name to collapse the sidebar. Expand it for folders, filters and collections. The same choice is available in Settings → Appearance. Use the panel icon beside Views to control the inspector.

## Working across songs

- Double-click an audio row to open Song workspace. Choose **Prefer** and then **Lock master** to protect the version choice. Other programs can still change the file. Rescan after external edits so changes to the indexed audio or artwork can be detected. A changed package warning calls for review before distribution.
- Hover over an editable library cell to see its pencil. Enter commits a text edit and Escape discards it. History covers recent track field edits and journalled file operations. Autopilot has its own undo. A conflicting newer edit can prevent a reversal.
- Middle-click a library filter or folder to open another tab. Ctrl+T duplicates a library tab. Alt+Left and Alt+Right move between pages. Drag sidebar links within a section. Adjust interface size under Settings → Appearance.
- Use the sample filters to review likely short sounds. Classification uses filename, folder and duration clues. Export suggestions need review. Neither action moves files.
- In Missing files, **Find originals** checks a chosen location inside an indexed folder. Review exact matches before relinking. Already indexed files and ambiguous matches are skipped.
- Drag the waveform to seek or use the arrow keys on it. Toggle the mini-player to move it within the window. Open Studio to work with a section in detail.
- Artwork supports extra image and text layers. Video projects support up to six additional silent picture layers with timed positions, size and opacity. Templates drop the source links.
- Video and release editors offer local draft recovery. Settings → Data offers daily, weekly and manual database snapshots. A scheduled restore runs on the next full restart, after a safety copy. Check your files and monitoring settings afterwards. Keep separate media backups and manage older snapshots in the backups folder.

## Still open from the requested scope

| Area | Further work |
| --- | --- |
| Home | Freeform widget replacement, full artist-scoped dashboards, cross-editor resume, custom action pins and more goal types |
| Library | Nested collections, broader repair across drives and ignore patterns |
| Playback | Independent pitch control, silence skipping, crossfade, mono monitoring, frequency colouring, a separate always-on-top window and library-wide level matching |
| Versions | Earlier master history, spectral comparison and stronger format identification |
| Shortlist | Excluding previously reviewed songs across sessions and multiple named sessions |
| Collaborators and packs | Contact pictures, contact timeline, rights and availability, CSV files, stem and tagged-version selection and direct recipient delivery |
| Releases and calendar | Package revisions and comparison, split calculations, milestone generation, recurring deadlines, date drag-and-drop, calendar export and Windows reminders |
| Artwork and video | Free crop handles, curves, multi-point animation keyframes, batch presets, render cancellation and recovery |
| Lyrics and Discord | Word-level sync, per-channel rules, multiple webhook targets, clip-range posting and approval queues |
| Utilities and navigation | Further audio analysis and conversion options, theme exchange and named workspace sets |
| Automation | Reusable multi-step recipe builder with dry runs, explicit sharing approvals, compatibility search, session journal, personal rewind and complete project handoff |

## Verification

The local Windows build produced an unsigned NSIS installer. SHA-256 `7733931056293A7D43D9064E658DD73E6EBA6EE6B68468594335B0F4FD2EB785`.

25 JavaScript tests passed after adding import recipes. The previous backend run passed 83 Rust tests. Before the layout refresh, the packaged desktop run passed end to end, including minimum-size Home, timed notes, shortlist undo, byte-preserving pack export, the five-track EP, MP4 rendering, tray monitoring and restart. A previous run exposed an intermittent Windows access failure. Publishing now retries temporary file locks without replacement and packaging status is committed only after the requested outputs succeed. A separate lock test exercises the retry.
 The extracted app uses an isolated SQLite library and generated media in the desktop tests. No private music or credentials are needed. The native delivery tests use local mock services.

```powershell
node --test scripts/lyrics.test.mjs scripts/studio.test.mjs scripts/listening.test.mjs scripts/track-library.test.mjs
cargo test -p vestige-core -p soryphase
npm.cmd run release:build
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/smoke-desktop.ps1 -IncludeReleases -IncludeTimeline -IncludeBackground -Executable target/release/soryphase.exe -ScreenshotDirectory target/screens -BasePort 9640
```

A clean-machine installation, an upgrade of an existing user library, OS media controls across different devices, live service delivery and public distribution remain unverified.
