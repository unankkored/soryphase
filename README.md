<p align="center"><img src="src-tauri/icons/128x128.png" width="72" height="72" alt=""></p>
<h1 align="center">Soryphase</h1>
<p align="center"><strong>From the first bounce to the final master.</strong><br>Keep the takes, artwork, lyrics and release plan together on your PC.</p>

<p align="center">
  <a href="https://github.com/unankkored/soryphase/releases/download/v0.8.0/Soryphase_0.8.0_x64-setup.exe"><strong>Download 0.8.0 for Windows</strong></a>
  &nbsp; · &nbsp; <a href="https://github.com/unankkored/soryphase/releases/tag/v0.8.0">Release notes &amp; SHA-256</a>
  &nbsp; · &nbsp; <a href="#build-from-source">Build from source</a>
</p>
<p align="center"><sub>Windows 11 x64 · 0.8.0 Public Beta · Unsigned · No account required for local work</sub></p>

![Home with recent projects, upcoming releases and activity](docs/screenshots/home-studio.png)

## Start with an export

1. **Add a folder** in Library. Choose your DAW’s export folder and turn on watching if you want new bounces to appear automatically. Scanning leaves the files in place.
2. **Open a song.** Review suggested versions in Autopilot, compare takes at the same instant and lock the master. Set a release title without renaming the WAV.
3. **Listen closely.** Open **Master analysis** from the song workspace or inspector. Jump to the loudest passage or peak, or click the graph to hear a moment. Use **Ctrl+B** to bookmark the current playback position in the main player.
4. **Prepare a release.** Check the artwork and credits, follow validation issues to the relevant fields and export a folder for your distributor. Reopen the release to see what changed since packaging.

**Library → Actions → Track stats** shows the tempo, key and loudness of selected songs or your current results. Click a bar to see matching songs, then choose one to play. For listening history, open **Home → Rediscover → Most played**.

[Explore track stats](docs/screenshots/track-stats.png) · [Read a measurement](docs/screenshots/analysis-help.png)

![A song’s loudness over time, waveform, spectrogram and frequency bands](docs/screenshots/master-analysis.png)


[View the release editor](docs/screenshots/release.png) · [Browse the status board](docs/screenshots/status-board.png)

## Between sessions

| When you want to… | Open |
| --- | --- |
| Find a demo worth finishing | **Home** for recent work and activity, or **Shortlist** for a quick listen |
| Organise a large folder | **Library** for track groups, collections, search, filters and a status board |
| Try a different cover | **Artwork** to crop, layer text and save another variant |
| Sync a verse | **Lyrics** to time lines with Space and export TXT, LRC or SRT |
| Cut a teaser | **Videos** to trim a song, add timed text and queue multiple sizes |
| Plan a rollout | **Calendar** for dates and **Collaborators** for contacts and follow-ups |

![Video timeline with preview and editing controls](docs/screenshots/video-timeline.png)

[Song workflows](docs/song-workflows-0.8.0.md) · [Test coverage and known limits](docs/release-readiness-0.8.0.md)

## Getting started

Download the installer above. Windows may show an unknown publisher warning because this build is unsigned. Compare the SHA-256 with the release asset before running it. Back up your library before upgrading.

**FFmpeg** is needed for video exports, audio conversion, loudness checks and Discord MP3 previews. Use **Settings → FFmpeg** to install it through Windows Package Manager or check an existing installation. Library browsing and release draft editing work without it.

### Make it yours

Open **Settings → Appearance** to try Windows 98, Windows 98 Dark, Windows XP, Windows 7, Grunge, Horror, Green Terminal, Paper or Stereo. Change the background and accent, adjust density and customise the sidebar. Remap shortcuts under **Settings → Keyboard**.

[Windows 98](docs/screenshots/windows-98.png) · [Windows 98 Dark](docs/screenshots/windows-98-dark.png) · [Windows XP](docs/screenshots/windows-xp.png) · [Windows 7](docs/screenshots/windows-7.png) · [Grunge](docs/screenshots/grunge.png) · [Horror](docs/screenshots/horror.png)

Open **Appearance Studio → Browse, edit & share skins**. Hover over a theme to preview its fonts, controls and surfaces with your tracks, then pick one to edit. Switch between Interface preview and Player preview. Adjust the controls, fonts, colours, textures and waveform. **Preview for 20s** tests changes across the app while the editor stays open. Save a named copy or assign it to an artist.

**Fullscreen** configures the listening layout. The selector in the player changes the look without restarting playback. Choose **Preset** to return to the saved layout. Live displays depend on audio capture support in WebView2.

**Export .soryskin** saves the design, CSS and any attached background media, up to 3 MB per background. Choose an unused filename. Remember that anyone you share the file with gets those backgrounds. Your tracks, listening history and artist assignments stay local. **Import skin or CSS** loads a draft for review. Try [Purple with the CD player](docs/purple.soryskin) or [CSS only](docs/purple.css) on Stereo. The CSS editor accepts local appearance rules only.

[Appearance Studio](docs/screenshots/appearance-studio.png) · [Vinyl](docs/screenshots/vinyl-player.png) · [Studio meters](docs/screenshots/studio-player.png)

### Give each song its own sleeve and CD

![Automatic disc and cover with separate palettes](docs/screenshots/automatic-art.png)

Choose **Generated covers** and **Generated CDs** independently in **Settings → Appearance**. Try Monochrome, Paper, Cobalt, Forest, Rust, Violet, Pink, Black & red or your own two colours. A generated sleeve appears only when artwork is missing. It stays out of your release package.

[Preview the palettes](docs/screenshots/palettes.png) · [Customise a disc](docs/screenshots/generated-disc.png)

![Generated CD in the fullscreen player](docs/screenshots/cd-player.png)

In **Settings → Appearance → Default CD**, choose **Automatic · unique per song** for existing and newly indexed tracks. The design is derived locally from the song ID. Grouped formats share a design. Reshuffle the library to vary automatic discs while keeping saved designs.

[See a separate cover and CD print](docs/screenshots/deck-cover.png) · [Design a CD](docs/screenshots/disc-composition.png)

In **Library → Deck**, click the square sleeve to edit the cover. Click the exposed disc to change the CD. **Choose CD image** imports a separate print. Set its zoom, position and rotation, choose which side of the sleeve it emerges from and adjust how much is visible. **Save CD** keeps the cover intact.

You can also select **CD** in fullscreen, then [Design](docs/screenshots/disc-designer.png). Export a transparent PNG up to 3000 × 3000. Randomising each PNG leaves your saved design alone. **Copy to artwork** lets you explicitly add the CD as a separate cover variant.

Press **Ctrl+Alt+Backspace** to restore the default skin. Saved presets stay available.

### Google Drive

Select an audio file, video or image and choose **Create & share → Google Drive…** in the inspector. For a rendered MP4, use **Videos → Exports**. Each action uploads a new copy of the original including its filename and embedded metadata.

1. In your Google Cloud project enable the Drive API. Choose a Desktop OAuth JSON in **Settings → Drive** unless your build includes Google sign-in. Sign in when prompted. Drive and YouTube sessions are separate. Soryphase requests [per-file Drive access](https://developers.google.com/workspace/drive/api/guides/api-specific-auth).
2. Choose **Upload privately** or explicitly allow anyone with the link to view and download. Sharing resets to private for the next upload. If Google denies sharing, check access in Drive before passing the link on.
3. Copy the link from the result. Settings can skip the prompt for private uploads or copy successful links automatically. A private link alone gives other people no access.

Drive tokens stay in memory. **Switch Drive account** clears the local session. If an upload is interrupted, check My Drive before retrying to avoid duplicate copies.

### YouTube

Export an MP4 and choose **Upload to YouTube…** under Create & share in the track inspector or in Videos. If the track has no linked export yet, Soryphase prepares a video draft using its track and cover. Set the title, description, tags, audience, thumbnail and visibility. You can schedule a private video for later publication.

In **Settings → YouTube**, choose a Desktop OAuth JSON and select **Sign in with Google**. Builds configured with a Desktop OAuth client can offer sign-in directly. You can switch accounts, disconnect or set a default visibility. Soryphase remembers the file location. The YouTube connection lasts until it expires or you close the app.

For personal setup, enable **YouTube Data API v3** in a Google Cloud project and create a **Desktop app** OAuth client. Download its JSON. If the consent screen is in Testing, add your Google account as a test user. Manage playlists, captions, and end screens in YouTube Studio. [Google’s desktop OAuth guide](https://developers.google.com/identity/protocols/oauth2/native-app)

Distribution builds can offer built-in sign-in by setting `SORYPHASE_GOOGLE_DESKTOP_CLIENT_ID` and `SORYPHASE_GOOGLE_DESKTOP_CLIENT_SECRET` at build time. Use a Desktop client registered for the distributed app and follow Google’s publishing and verification requirements. [Google’s verification guide](https://developers.google.com/identity/protocols/oauth2/production-readiness/overview)

### Discord

Open **Settings → Discord** and save a channel webhook. Use **Message templates** to control wording and formatting. For manual posts, select a file and choose **Share to Discord…**. For watched exports, use **Automatic sharing options**. Both flows offer an MP3 preview, full original audio, cover art only, or a message only. Keep the current or original imported filename, use the track title, or build a custom name with fields such as `{artist} - {title}`. The Release screen can also post a release summary when it packages.

A message template can be as simple as:

```text
**{title}**
{filename}
{metadata}
```

Previews can run for 15, 30, or 60 seconds. They get a `- preview.mp3` suffix and strip embedded tags. Full audio shares preserve the original file and its tags, with a 9 MiB combined attachment limit. Automatic sharing is off by default and can be restricted by a word in the filename.

### Distributor uploads

Soryphase prepares a package and opens your distributor's site. Upload and review the release there. Distributor requirements change and a passed check does not guarantee acceptance. After you submit, press **I've submitted it** to update Home.

## Build from source

Requires Windows x64, WebView2, Node.js 22 or newer, and Rust with the MSVC toolchain, C++ Build Tools, and Windows SDK. Add FFmpeg and FFprobe to PATH for video export, Discord previews, and distributor conversion. Timed text needs FFmpeg's `drawtext` filter.

```powershell
npm.cmd ci
npm.cmd run app:dev
npm.cmd run release:build
```

The unsigned setup executable is written to `target/release/bundle/nsis/`. The library location is shown in **Settings → Data**.

```powershell
cargo test --locked -p vestige-core -p soryphase
node --test scripts/*.test.mjs
powershell -ExecutionPolicy Bypass -File scripts/smoke-desktop.ps1 -IncludeReleases -IncludeTimeline -IncludeBackground
```
