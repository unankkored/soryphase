import { invoke } from "@tauri-apps/api/core";

export interface DiscordUploadOptions {
  upload: "preview" | "full" | "cover" | "message";
  previewSeconds: number;
  cover: boolean;
  naming: "source" | "original" | "title" | "template";
  nameTemplate: string;
}

export type FileKind = "audio" | "video" | "project" | "archive" | "artwork" | "text" | "midi";

export interface FileRow {
  id: string;
  track_id: string | null;
  root_id: string | null;
  path: string;
  dir: string;
  filename: string;
  original_filename: string;
  original_path: string;
  ext: string;
  kind: FileKind;
  size: number;
  mtime: number;
  ctime: number | null;
  hash: string | null;
  duration_ms: number | null;
  sample_rate: number | null;
  bit_depth: number | null;
  channels: number | null;
  codec: string | null;
  bitrate_kbps: number | null;
  tag_title: string | null;
  tag_artist: string | null;
  tag_album: string | null;
  has_embedded_art: boolean;
  peak_db: number | null;
  probe_error: string | null;
  missing: boolean;
  imported_at: number;
  title: string | null;
  final_title: string | null;
  cover_file_id: string | null;
  cover_path: string | null;
  cover_is_selected: boolean;
  release_count: number;
  bpm_source: "filename" | "tag" | "manual" | "audio" | null;
  key_source: "filename" | "tag" | "manual" | "audio" | null;
  version_label: string | null;
  versions: number;
  preferred: boolean;
  master_hash: string | null;
  reviewed: boolean;
  favourite: boolean;
  /** Integrated loudness (LUFS) and true peak (dBTP), once measured. */
  lufs: number | null;
  true_peak_db: number | null;
  /** The song's ISRC, kept from an earlier release. */
  isrc: string | null;
  artist_id: string | null;
  artist: string | null;
  status: string | null;
  genre: string | null;
  bpm: number | null;
  key: string | null;
  notes: string | null;
  made_on: string | null;
  lyrics: string | null;
  project_file_id: string | null;
  rating: number | null;
  tags: string[];
  copies: number;
}

export interface Root {
  id: string;
  path: string;
  recursive: boolean;
  artist_id: string | null;
  pinned: boolean;
  watch: boolean;
  added_at: number;
  last_scan_at: number | null;
  reachable: boolean;
  file_count: number;
  total_size: number;
  exclusions: string[];
}

export interface CoverVariant {
  id: string;
  path: string;
  filename: string;
  attached: boolean;
  embedded: boolean;
}

export interface Collection {
  id: string;
  name: string;
  track_ids: string[];
}

export type VideoSource = { kind: "none" } | { kind: "indexed"; id: string } | { kind: "external"; path: string };
export interface VideoLinks {
  track_id: string | null;
  file_id: string | null;
  release_id: string | null;
  collection_id: string | null;
}
export interface VideoDraft {
  title: string;
  visual: VideoSource;
  audio: VideoSource;
  aspect: "landscape" | "portrait" | "square";
  fill: boolean;
  audio_start: number;
  duration: number;
  mix_original: boolean;
  links: VideoLinks;
  timeline: VideoTimeline;
}
export interface VideoTextLayer {
  text: string;
  start: number;
  end: number;
  x: number;
  y: number;
  size: number;
  colour: string;
  background: boolean;
}
export interface VideoStudio {
  captions: import("./lyrics").Cue[];
  caption_size: number;
  caption_y: number;
  look: "original" | "mono" | "negative" | "mirror" | "blur";
  speed: number;
  fade: number;
  music: number;
  background: number;
}
export const defaultStudio: VideoStudio = { captions: [], caption_size: 36, caption_y: 0.88, speed: 1, look:"original", fade:0, music:1, background:0.25 };
export interface PictureLayer {
  id:string;start:number;end:number;size:number;opacity:number;x:number;y:number;to_x:number;to_y:number;
}
export interface VideoTimeline {
  layers?:PictureLayer[];
  studio?: VideoStudio;
  visual_start: number;
  music_at: number;
  music_out: number | null;
  text: VideoTextLayer[];
}
export interface VideoTemplate { id: string; name: string; draft: VideoDraft }
export interface VideoSummary { id: string; title: string; links: VideoLinks }
export interface VideoExport { path: string; created_at: number }
export interface YouTubeUpload {
  projectId: string;
  exportPath: string;
  credentialsPath: string;
  channelId?: string;
  thumbnailPath: string | null;
  title: string;
  description: string;
  tags: string[];
  category: string;
  visibility: string;
  publishAt: string | null;
  madeForKids: boolean;
  synthetic: boolean;
  notify: boolean;
  embeddable: boolean;
  license: string;
}
export interface YouTubeUploaded { id: string; thumbnail_warning: string | null }
export interface YouTubeChannel { id: string; title: string }
export interface VideoProject {
  id: string;
  draft: VideoDraft;
  visual_path: string | null;
  audio_path: string | null;
  exports: VideoExport[];
}

export interface Artist {
  id: string;
  name: string;
  track_count: number;
  favourite: boolean;
}

export interface DiscordStatus {
  configured: boolean;
  notify_watch: boolean;
  share_watch_media: boolean;
  deliveries: {
    id: string;
    kind: "watch" | "test" | "release" | "media" | "watch_media";
    status: "queued" | "sending" | "sent" | "failed" | "cancelled";
    attempts: number;
    created_at: number;
    detail: string | null;
  }[];
}

export interface DirNode {
  name: string;
  path: string;
  has_children: boolean;
}

export interface ScanProgress {
  root_id: string;
  phase: "walking" | "indexing";
  done: number;
  total: number;
  current: string;
}

export interface ScanIssue {
  path: string;
  error: string;
}

export interface ScanSummary {
  scan_id: string;
  root_id: string;
  status: string;
  seen: number;
  added: number;
  updated: number;
  unchanged: number;
  moved: number;
  missing: number;
  deferred: number;
  errors: ScanIssue[];
}

export interface ScanFinished {
  root_id: string;
  background: boolean;
  summary: ScanSummary | null;
  error: string | null;
}

export interface ScanRecord {
  id: string;
  root_path: string | null;
  started_at: number;
  finished_at: number | null;
  status: string;
  seen: number;
  added: number;
  updated: number;
  moved: number;
  missing: number;
  deferred: number;
  errors: ScanIssue[];
}

export interface PlanItem {
  file_id: string | null;
  src: string;
  dst: string;
  old_name: string;
  new_name: string;
  changed: boolean;
  problem: string | null;
}

export interface ItemReport {
  seq: number;
  action: string;
  src: string;
  dst: string;
  status: string;
  error: string | null;
}

export interface BatchReport {
  batch_id: string;
  status: string;
  done: number;
  failed: number;
  items: ItemReport[];
}

export interface BatchInfo {
  id: string;
  kind: string;
  label: string;
  status: "pending" | "running" | "done" | "partial" | "interrupted" | "undone";
  created_at: number;
  undone_at: number | null;
  items: number;
  done: number;
  failed: number;
  pending: number;
}

export interface RenameSpec {
  template: string;
  exact: string;
  find: string;
  replace: string;
  use_regex: boolean;
  case_sensitive: boolean;
  case: "lower" | "upper" | "title" | null;
  prefix: string;
  suffix: string;
  start_number: number;
  padding: number;
  clean: boolean;
}

export const emptySpec: RenameSpec = {
  template: "",
  exact: "",
  find: "",
  replace: "",
  use_regex: false,
  case_sensitive: false,
  case: null,
  prefix: "",
  suffix: "",
  start_number: 1,
  padding: 0,
  clean: false,
};

export interface Bootstrap {
  version: string;
  data_dir: string;
  statuses: string[];
  settings: Record<string, string>;
}

export interface Waveform {
  peaks: number[];
  peak_db: number | null;
}

export type TrackField = "title" | "final_title" | "artist_id" | "status" | "genre" | "key" | "notes" | "made_on" | "lyrics" | "project_file_id" | "bpm" | "rating";

export interface VersionMember {
  file_id: string;
  track_id: string;
  filename: string;
  label: string;
  status: string | null;
  duration_ms: number | null;
  ext: string;
  mtime: number;
  ctime: number | null;
}

export type Suggestion =
  | { kind: "group_versions"; id: string; title: string; confidence: number; reason: string; file_ids: string[]; members: VersionMember[]; preferred_filename: string | null; preferred_file_id: string | null; preferred_override?: string }
  | { kind: "set_status"; id: string; track_id: string; title: string; filename: string; status: string; reason: string }
  | { kind: "set_artist"; id: string; track_id: string; title: string; artist_id: string; artist: string; reason: string }
  | { kind: "clean_title"; id: string; track_id: string; from: string; to: string };

interface OrganisationPlan {
  suggestions: Suggestion[];
  notes: { code: string; count: number; text: string }[];
  inbox: number;
}

interface AutopilotRun {
  id: string;
  created_at: number;
  summary: string;
  undone_at: number | null;
}

export interface DraftTrack {
  file_id: string | null;
  default_title: string;
  title_override: string | null;
  /** Stored exactly as typed. Never generated. */
  isrc?: string | null;
  /** Absent or null until confirmed. */
  explicit?: "explicit" | "clean" | null;
}

export type ReleaseKind = "single" | "ep" | "album" | "mixtape" | "compilation";
export type DistributionStatus = "draft" | "packaged" | "submitted" | "in_review" | "live" | "rejected";

export interface DistributorProfile {
  id: string;
  name: string;
  version: string;
  sources: string[];
  upload_url: string | null;
  builtin: boolean;
  audio: {
    formats: string[];
    sample_rate_min: number | null;
    sample_rate_max: number | null;
    bit_depths: number[];
    stereo_required: boolean;
    mp3_min_kbps: number | null;
    convert: { format: "flac" | "wav"; sample_rate: number; bit_depth: number } | null;
  };
  cover: { formats: string[]; min_side: number | null; max_side: number | null; square: boolean; rgb: boolean; max_mb: number | null };
  required: string[];
  notes: string[];
}

export interface DistributorCheck {
  level: "blocker" | "warning" | "info";
  code: string;
  scope: string;
  message: string;
  fix: string | null;
  convertible: boolean;
  /** A fix the release editor can apply in one click. */
  action: CheckAction | null;
}

export type CheckAction =
  | { kind: "set_title"; from: string; value: string }
  | { kind: "set_track_title"; position: number; value: string }
  | { kind: "set_date"; value: string }
  | { kind: "measure_loudness" };

export interface FfmpegStatus {
  available: boolean;
  ffmpeg: string | null;
  ffprobe: string | null;
  can_install: boolean;
  download_mb: number;
}

export interface Split {
  name: string;
  role: string;
  /** Percent, or null for a credit without a share. */
  share: number | null;
  /** 1-based track position, or null for every track. */
  track: number | null;
}

export const SPLIT_ROLES: [string, string][] = [
  ["writer", "Songwriter"], ["composer", "Composer"], ["producer", "Producer"], ["performer", "Performer"],
  ["featured", "Featured artist"], ["mixing", "Mixing engineer"], ["mastering", "Mastering engineer"],
];

export interface Archived {
  zip: string;
  files: number;
  bytes: number;
  without_project: number[];
}

export interface DistributorReport {
  profile: DistributorProfile;
  score: number;
  ready: boolean;
  checks: DistributorCheck[];
}

export interface Packaged {
  folder: string;
  zip: string | null;
  converted: number;
}

export interface ReleaseDraft {
  title: string;
  kind: ReleaseKind;
  artist_id: string | null;
  artwork_id: string | null;
  genre: string;
  release_date: string | null;
  notes: string;
  credits: string;
  copyright: string;
  language?: string;
  label?: string;
  upc?: string;
  distribution_status?: DistributionStatus;
  /** Distributor profile id. Empty means basic checks only. */
  distributor?: string;
  tracks: DraftTrack[];
  splits?: Split[];
}

export interface Release {
  id: string;
  draft: ReleaseDraft;
  artist: string | null;
  artwork_path: string | null;
  packaged_at?: number|null;
  changed_fields?: string[];
  issues: string[];
}

export interface ReleaseSummary {
  id: string;
  title: string;
  kind: ReleaseKind;
  artist: string | null;
  track_count: number;
  release_date: string | null;
  distribution_status: DistributionStatus;
  artist_id: string | null;
}

export interface ReleaseOverview {
  ready: { track_id: string; file_id: string; title: string }[];
  out_this_year: number;
  last_release_date: string | null;
}

export const api = {
  studioActivity: () => invoke<[string,string,string,string][]>("studio_activity"),
  releaseOverview: () => invoke<ReleaseOverview>("release_overview"),
  discordStatus: () => invoke<DiscordStatus>("discord_status"),
  configureDiscord: (url: string | null, notifyWatch: boolean, shareWatchMedia: boolean) =>
    invoke<void>("configure_discord", { url, notifyWatch, shareWatchMedia }),
  removeDiscord: () => invoke<void>("remove_discord"),
  queueDiscord: (releaseId: string | null) => invoke<void>("queue_discord", { releaseId }),
  queueDiscordMedia: (fileId: string, options: DiscordUploadOptions) => invoke<void>("queue_discord_media", { fileId, options }),
  retryDiscord: (id: string) => invoke<void>("retry_discord", { id }),
  bootstrap: () => invoke<Bootstrap>("bootstrap"),
  setSetting: (key: string, value: string) => invoke<void>("set_setting", { key, value }),
  listFiles: () => invoke<FileRow[]>("list_files"),
  listRoots: () => invoke<Root[]>("list_roots"),
  addRoot: (path: string, recursive: boolean, allowDrive: boolean) => invoke<string>("add_root", { path, recursive, allowDrive }),
  updateRoot: (id: string, recursive: boolean, artistId: string | null, pinned: boolean) =>
    invoke<void>("update_root", { id, recursive, artistId, pinned }),
  removeRoot: (id: string, removeUnusedArtwork = false) => invoke<number>("remove_root", { id, removeUnusedArtwork }),
  watchRoot: (id: string, enabled: boolean) => invoke<void>("watch_root", { id, enabled }),
  removeFromLibrary: (fileIds: string[]) => invoke<number>("remove_from_library", { fileIds }),
  listSubdirs: (path: string) => invoke<DirNode[]>("list_subdirs", { path }),
  listArtists: () => invoke<Artist[]>("list_artists"),
  favouriteArtist: (id: string, favourite: boolean) => invoke<void>("favourite_artist", { id, favourite }),
  favouriteFiles: (ids: string[], favourite: boolean) => invoke<void>("favourite_files", { ids, favourite }),
  rateFiles: (ids: string[], rating: number | null) => invoke<void>("rate_files", { ids, rating }),
  setScanExclusion: (rootId: string, relative: string, excluded: boolean) =>
    invoke<void>("set_scan_exclusion", { rootId, relative, excluded }),
  createArtist: (name: string) => invoke<string>("create_artist", { name }),
  removeArtist: (id: string) => invoke<void>("remove_artist", { id }),
  analyseLibrary: () => invoke<OrganisationPlan>("analyse_library"),
  applySuggestions: (approved: Suggestion[]) =>
    invoke<{ run_id: string; applied: number; skipped: string[]; summary: string }>("apply_suggestions", { approved }),
  dismissSuggestion: (id: string) => invoke<void>("dismiss_suggestion", { id }),
  lastAutopilotRun: () => invoke<AutopilotRun | null>("last_autopilot_run"),
  undoAutopilot: (runId: string) => invoke<void>("undo_autopilot", { runId }),
  setReviewed: (trackIds: string[], reviewed: boolean) => invoke<void>("set_reviewed", { trackIds, reviewed }),
  groupVersions: (fileIds: string[]) => invoke<string>("group_versions", { fileIds }),
  splitVersion: (fileId: string) => invoke<string>("split_version", { fileId }),
  preferVersion: (fileId: string) => invoke<void>("prefer_version", { fileId }),
  labelVersion: (fileId: string, label: string) => invoke<void>("label_version", { fileId, label }),
  importCover: (bytes: ArrayBuffer) => invoke<string>("import_cover", bytes),
  exportLyrics: (destination: string, content: string) => invoke<void>("export_lyrics", { destination, content }),
  exportCover: (destination: string, bytes: ArrayBuffer) => {
    const path = new TextEncoder().encode(destination);
    const payload = new Uint8Array(path.length + 1 + bytes.byteLength);
    payload.set(path);
    payload.set(new Uint8Array(bytes), path.length + 1);
    return invoke<void>("export_cover", payload.buffer);
  },
  readCover: (id: string) => invoke<ArrayBuffer>("read_cover", { id }),
  setTrackCover: (trackId: string, fileId: string | null) => invoke<void>("set_track_cover", { trackId, fileId }),
  listTrackCovers: (trackId: string) => invoke<CoverVariant[]>("list_track_covers", { trackId }),
  removeTrackCover: (trackId: string, fileId: string) => invoke<void>("remove_track_cover", { trackId, fileId }),
  cacheLibraryArtwork: () => invoke<void>("cache_library_artwork"),
  listCollections: () => invoke<Collection[]>("list_collections"),
  saveCollection: (id: string | null, name: string) => invoke<string>("save_collection", { id, name }),
  removeCollection: (id: string) => invoke<void>("remove_collection", { id }),
  setCollectionMembers: (id: string, trackIds: string[], added: boolean) => invoke<void>("set_collection_members", { id, trackIds, added }),
  listVideos: () => invoke<VideoSummary[]>("list_videos"),
  getVideo: (id: string) => invoke<VideoProject>("get_video", { id }),
  saveVideo: (id: string | null, draft: VideoDraft) => invoke<VideoProject>("save_video", { id, draft }),
  removeVideo: (id: string) => invoke<void>("remove_video", { id }),
  listVideoTemplates: () => invoke<VideoTemplate[]>("list_video_templates"),
  saveVideoTemplate: (name: string, draft: VideoDraft) => invoke<VideoTemplate>("save_video_template", { name, draft }),
  removeVideoTemplate: (id: string) => invoke<void>("remove_video_template", { id }),
  renderVideo: (id: string, destination: string, aspect?: VideoDraft["aspect"]) => invoke<VideoExport>("render_video", { id, destination, aspect }),
  uploadYouTube: (request: YouTubeUpload) => invoke<YouTubeUploaded>("upload_youtube", { request }),
  connectYouTube: (credentialsPath: string) => invoke<YouTubeChannel>("connect_youtube", { credentialsPath }),
  youtubeConnection: () => invoke<YouTubeChannel | null>("youtube_connection"),
  youtubeOAuthBundled: () => invoke<boolean>("youtube_oauth_bundled"),
  disconnectYouTube: () => invoke<void>("disconnect_youtube"),
  openYouTubeVideo: (id: string) => invoke<void>("open_youtube_video", { id }),
  openYouTubeStudio: () => invoke<void>("open_youtube_studio"),
  fillFilenameMetadata: (fileId: string) => invoke<boolean>("fill_filename_metadata", { fileId }),
  fillBulkMetadata: (fileIds: string[]) => invoke<{ tracks: number; bpm: number; key: number }>("fill_bulk_metadata", { fileIds }),
  analyseAudioMetadata: (fileIds: string[], field?: "bpm" | "key") => invoke<{
    analysed: number; bpm: number; key: number; uncertain: number; skipped: number; failed: number; failures: string[];
  }>("analyse_audio_metadata", { fileIds, field }),
  songReleases:(track:string)=>invoke<[string,string][]>("song_releases",{track}),
  replayMetadata:(redo:boolean,newerThan:number)=>invoke<string|null>("replay_metadata",{redo,newerThan}),
  lockMaster: (fileId:string,locked:boolean)=>invoke<void>("lock_master",{fileId,locked}),
  snapshots: ()=>invoke<string[]>("snapshots"),
  backupNow: ()=>invoke<string>("backup_now"),
  restoreBackup: (name:string)=>invoke<void>("restore_backup",{name}),
  repairFiles: (directory:string,approved:[string,string,string][]|null)=>invoke<[string,string,string][]>("repair_files",{directory,approved}),
  listReleases: () => invoke<ReleaseSummary[]>("list_releases"),
  getRelease: (id: string) => invoke<Release>("get_release", { id }),
  saveRelease: (id: string | null, draft: ReleaseDraft) => invoke<Release>("save_release", { id, draft }),
  removeRelease: (id: string) => invoke<void>("remove_release", { id }),
  packageRelease: (id: string, destination: string) => invoke<string>("package_release", { id, destination }),
  packageReleaseWith: (id: string, destination: string, options: { convert: boolean; zip: boolean }) =>
    invoke<Packaged>("package_release_with", { id, destination, options }),
  checkRelease: (id: string, assumeConversion: boolean) => invoke<DistributorReport>("check_release", { id, assumeConversion }),
  measureLoudness: (fileIds: string[]) => invoke<number>("measure_loudness", { fileIds }),
  ffmpegStatus: () => invoke<FfmpegStatus>("ffmpeg_status"),
  installFfmpeg: () => invoke<FfmpegStatus>("install_ffmpeg"),
  archiveRelease: (id: string, destination: string) => invoke<Archived>("archive_release", { id, destination }),
  splitsSheet: (id: string) => invoke<string>("release_splits_sheet", { id }),
  listDistributors: () => invoke<DistributorProfile[]>("list_distributors"),
  saveDistributor: (profile: DistributorProfile) => invoke<DistributorProfile>("save_distributor", { profile }),
  removeDistributor: (id: string) => invoke<void>("remove_distributor", { id }),
  updateTracks: (trackIds: string[], field: TrackField, value: string | number | null) =>
    invoke<number>("update_tracks", { trackIds, field, value }),
  addTag: (trackIds: string[], name: string) => invoke<void>("add_tag", { trackIds, name }),
  removeTag: (trackIds: string[], name: string) => invoke<void>("remove_tag", { trackIds, name }),
  listScans: () => invoke<ScanRecord[]>("list_scans"),
  startScan: (rootId: string) => invoke<void>("start_scan", { rootId }),
  cancelScan: (rootId: string) => invoke<void>("cancel_scan", { rootId }),
  activeScans: () => invoke<string[]>("active_scans"),
  renamePreview: (fileIds: string[], spec: RenameSpec) => invoke<PlanItem[]>("rename_preview", { fileIds, spec }),
  renameApply: (fileIds: string[], spec: RenameSpec) => invoke<BatchReport>("rename_apply", { fileIds, spec }),
  transferPreview: (fileIds: string[], destDir: string) => invoke<PlanItem[]>("transfer_preview", { fileIds, destDir }),
  transferApply: (fileIds: string[], destDir: string, copy: boolean) => invoke<BatchReport>("transfer_apply", { fileIds, destDir, copy }),
  createFolder: (parent: string, name: string) => invoke<BatchReport>("create_folder", { parent, name }),
  renameFolder: (path: string, newName: string) => invoke<BatchReport>("rename_folder", { path, newName }),
  moveFolder: (path: string, destParent: string) => invoke<BatchReport>("move_folder", { path, destParent }),
  listBatches: () => invoke<BatchInfo[]>("list_batches"),
  batchReport: (batchId: string) => invoke<BatchReport>("batch_report", { batchId }),
  undoBatch: (batchId: string) => invoke<BatchReport>("undo_batch", { batchId }),
  redoBatch: (batchId: string) => invoke<BatchReport>("redo_batch", { batchId }),
  resumeBatch: (batchId: string) => invoke<BatchReport>("resume_batch", { batchId }),
  dismissBatch: (batchId: string) => invoke<void>("dismiss_batch", { batchId }),
  getWaveform: (fileId: string) => invoke<Waveform>("get_waveform", { fileId }),
  reveal: (path: string) => invoke<void>("reveal", { path }),
  openFlProject: (fileId: string) => invoke<void>("open_fl_project", { fileId }),
  openWebLink: (url: string) => invoke<void>("open_web_link", { url }),
};

export const errText = (e: unknown): string => (typeof e === "string" ? e : e instanceof Error ? e.message : JSON.stringify(e));
