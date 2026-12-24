# Soryphase 0.8.0 Public Beta

A Windows workspace for taking a song from its first bounce to a release package.

**[Download for Windows 11 x64](https://github.com/unankkored/soryphase/releases/download/v0.8.0/Soryphase_0.8.0_x64-setup.exe)** · [Source and setup](https://github.com/unankkored/soryphase)

## What's new

- **Independent artwork palettes.** Pick different colours for generated covers and CDs, including monochrome and custom background and ink. Saved discs and existing artwork keep their designs. Open Settings → Appearance to try them.
- **Beta updates.** Check for new releases from Settings → About. The optional daily check includes public betas. Installation is manual.

- Select songs and open **Library → Actions → Track stats** to explore tempo, key, local plays and measured loudness. Click a bar to find matching songs.
- Hover over a reading or use Tab in **Master analysis** for a plain-language explanation. With three or more other measured files, the report compares the track with your library median.
- Sliders show live values. Settings and common actions use the chosen icon style. Badges now look like numbered record labels and keep existing unlocks.
- **Windows 98 Dark.** A separate desktop and fullscreen style keeps the raised controls and title bars, with dark fields and quieter highlights. Settings now ends just below the last option.
- **Appearance Studio.** Preview themes with your library, edit colours, textures, typography, controls and waveforms, and share presets as .soryskin files. Ctrl+Alt+Backspace restores the default skin.
- **Fullscreen player.** Switch between 19 listening layouts, customise artwork and lyrics, or select an audio visualiser.

- **Deck.** Click the sleeve and disc separately. The disc can use its own image, crop, rotation, side and exposure.
- **CD designer.** Choose plain, silver, cover artwork or a generated pattern. Automatically assign designs to existing songs and new exports, customise individual discs and export transparent PNGs.
- **Master analysis.** See integrated LUFS, loudness range, true and sample peaks, RMS and stereo correlation. Click the spectrogram to audition a passage, compare energy across seven bands or jump to the highest peak.
- **Song workspace.** Explore versions and formats in Branches, compare takes and protect the official master. Carry pending tags and custom fields between the inspector and workspace.
- **Listening.** Bookmark the playing file with Ctrl+B. Follow timed lyrics in fullscreen or return to Studio at the same position.
- **Releases.** Follow validation issues to the relevant controls and review changes since the last package.
- **Creative tools.** Save lyric drafts, work with artwork variants and queue video exports in multiple sizes. Jobs supports cancellation and retry.
- **Organisation.** Preview automation steps and distinguish adding to a collection from moving files on disk.

## Before installing

This is an unsigned Windows preview. Back up your library before upgrading. Verify the installer with `Get-FileHash .\Soryphase_0.8.0_x64-setup.exe` in PowerShell.

SHA-256 `D89FE24A6C9CC7CDF4E6BED6147C974EF0105C0BD716D527489B79234DA8468B`

FFmpeg and FFprobe are needed for media processing. External accounts are optional. Use your own Google Desktop OAuth credentials for Drive and YouTube. Live cloud delivery, FL Studio drop compatibility and a separate clean-machine upgrade remain unverified. [Testing details](https://github.com/unankkored/soryphase/blob/main/docs/release-readiness-0.8.0.md)
