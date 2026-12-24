import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef, useState } from "react";
import { api, type DiscordStatus } from "../api";
import { fmtRelative } from "../format";
import { useStore } from "../store";
import { defaultDiscordUpload, DiscordUploadFields } from "./DiscordUpload";

const labels = { watch: "Watched folder", test: "Test message", release: "Release summary", media: "Manual media share", watch_media: "Automatic preview" };

const templates = [
  { kind: "media", label: "Media post", default: "{title}", fields: "{title} {filename} {artist} {bpm} {key} {genre} {status} {version} {duration} {metadata}" },
  { kind: "release", label: "Release post", default: "{release}\nTracks: {count}", fields: "{release} {count}" },
  { kind: "watch", label: "Folder notification", default: "Soryphase indexed {count} new {files} in a watched folder.", fields: "{count} {files}" },
];

const sample: Record<string, string> = {
  title: "Signal Study", filename: "Signal Study master.wav", artist: "Example Artist",
  bpm: "138", key: "D minor", genre: "Electronic", status: "Master", version: "v2", duration: "3:42",
  release: "Signal Study", count: "3", files: "audio files",
  metadata: "Artist: Example Artist\nBPM: 138\nKey: D minor\nGenre: Electronic\nStatus: Master\nVersion: v2\nDuration: 3:42",
};
const formatting = [
  { label: "Bold", before: "**", after: "**" },
  { label: "Italic", before: "*", after: "*" },
  { label: "Code", before: "`", after: "`" },
  { label: "Quote", before: "> ", after: "" },
];

function SampleMessage({ value }: { value: string }) {
  const lines = value.replace(/\{([a-z]+)\}/g, (raw, name: string) => sample[name] ?? raw).split("\n");
  return <div className="space-y-1 break-words rounded-sm bg-raised p-2" aria-label="Sample message preview">
    {lines.map((line, index) => {
      const quote = line.startsWith("> ");
      const parts = (quote ? line.slice(2) : line).split(/(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/);
      return <div key={index} className={quote ? "min-h-4 border-l-2 border-line-strong pl-2" : "min-h-4"}>
        {parts.map((part, i) => part.startsWith("**") && part.endsWith("**") && part.length > 4 ? <strong key={i}>{part.slice(2, -2)}</strong>
          : part.startsWith("*") && part.endsWith("*") && part.length > 2 ? <em key={i}>{part.slice(1, -1)}</em>
          : part.startsWith("`") && part.endsWith("`") && part.length > 2 ? <code key={i}>{part.slice(1, -1)}</code> : part)}
      </div>;
    })}
  </div>;
}

function DiscordTemplates() {
  const settings = useStore((state) => state.settings);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [kind, setKind] = useState("media");
  const editor = useRef<HTMLTextAreaElement>(null);
  const template = templates.find((item) => item.kind === kind) ?? templates[0]!;
  const key = `discord.template.${template.kind}`;
  const value = draft[key] ?? settings[key] ?? template.default;
  function insert(before: string, after = "", wrap = false) {
    const field = editor.current;
    if (!field) return;
    const start = before === "> " ? value.lastIndexOf("\n", Math.max(0, field.selectionStart - 1)) + 1 : field.selectionStart;
    const end = field.selectionEnd;
    const word = wrap ? value.slice(start, end) || (before === "> " ? "" : "text") : "";
    const replacement = before + word + after;
    const next = value.slice(0, start) + replacement + value.slice(end);
    if (next.length > 1800) return;
    setDraft({ ...draft, [key]: next });
    requestAnimationFrame(() => {
      field.focus();
      field.setSelectionRange(start + replacement.length, start + replacement.length);
    });
  }
  async function save() {
    setSaving(true);
    const st = useStore.getState;
    try {
      for (const [key, value] of Object.entries(draft)) {
        await api.setSetting(key, value);
        st().set({ settings: { ...st().settings, [key]: value } });
      }
      setDraft({});
      st().toast("Discord message templates saved", "ok");
    } catch (error) { st().fail(error); }
    finally { setSaving(false); }
  }
  return <details className="border border-line p-3">
    <summary className="cursor-pointer font-medium">Message templates</summary>
    <div className="mt-3 space-y-3">
      <label>Post type<select className="field mt-1" value={kind} onChange={(event) => setKind(event.target.value)}>
        {templates.map((item) => <option key={item.kind} value={item.kind}>{item.label}</option>)}
      </select></label>
      <label className="block">{template.label}
        <textarea ref={editor} className="field mt-1 min-h-16" maxLength={1800} disabled={saving}
          value={value} placeholder={template.default} onChange={(event) => setDraft({ ...draft, [key]: event.target.value })} />
      </label>
      <div className="flex flex-wrap gap-1" aria-label="Message formatting">
        {formatting.map(({ label, before, after }) => <button key={label} className="btn" disabled={saving}
          onClick={() => insert(before, after, true)}>{label}</button>)}
      </div>
      <div className="flex flex-wrap gap-1" aria-label="Insert a message field">
        {template.fields.split(" ").map((field) => <button key={field} className="btn font-mono" disabled={saving} onClick={() => insert(field)}>{field}</button>)}
      </div>
      <div className="label">Sample preview</div>
      <SampleMessage value={value.trim() || template.default} />
      <p className="text-dim">Media templates apply to manual and automatic shares. Use {"{metadata}"} to include available artist, BPM, key, genre, status, version and duration. Blank templates use the default.</p>
      <button className="btn" disabled={saving || !Object.keys(draft).length} onClick={() => void save()}>Save message templates</button>
    </div>
  </details>;
}

const autoShareKey = "discord.autoShare";
const defaultAutoShare = { ...defaultDiscordUpload, filenameContains: "" };

function AutoShareSettings({ active }: { active: boolean }) {
  const saved = useStore((state) => state.settings[autoShareKey]);
  const [draft, setDraft] = useState(() => {
    try { return { ...defaultAutoShare, ...JSON.parse(saved ?? "{}") } as typeof defaultAutoShare; }
    catch { return defaultAutoShare; }
  });
  const [saving, setSaving] = useState(false);
  async function save() {
    setSaving(true);
    const st = useStore.getState;
    const value = JSON.stringify({ ...draft, filenameContains: draft.filenameContains.trim() });
    try {
      await api.setSetting(autoShareKey, value);
      st().set({ settings: { ...st().settings, [autoShareKey]: value } });
      st().toast("Automatic sharing settings saved", "ok");
    } catch (error) { st().fail(error); }
    finally { setSaving(false); }
  }
  function reviewSave() {
    if (!active || draft.upload !== "full") { void save(); return; }
    useStore.getState().set({ dialog: {
      type: "confirm", title: "Automatically share full audio",
      message: "Send eligible original audio, including embedded tags, to the configured Discord channel for future watched imports?",
      confirm: "Use full audio", onSubmit: save,
    } });
  }
  return <details className="border border-line p-3">
    <summary className="cursor-pointer font-medium">Automatic sharing options</summary>
    <fieldset className="mt-3 space-y-3" disabled={saving}>
      <DiscordUploadFields value={draft} change={(patch) => setDraft({ ...draft, ...patch })} />
      <label className="min-w-[150px] flex-1">Only share filenames containing
        <input className="field mt-1" maxLength={120} value={draft.filenameContains} placeholder="Any filename"
          onChange={(event) => setDraft({ ...draft, filenameContains: event.target.value })} />
      </label>
      <button className="btn" disabled={draft.upload !== "message" && draft.naming === "template" && !draft.nameTemplate.trim()}
        onClick={reviewSave}>Save automatic sharing options</button>
    </fieldset>
  </details>;
}

export function DiscordSettings() {
  const [status, setStatus] = useState<DiscordStatus | null>(null);
  const [webhook, setWebhook] = useState("");
  const [busy, setBusy] = useState(false);
  const st = useStore.getState;

  useEffect(() => {
    let mounted = true;
    const refresh = () => void api.discordStatus().then((value) => {
      if (mounted) setStatus(value);
    }).catch((error) => {
      if (mounted) st().fail(error);
    });
    refresh();
    const unlisten = listen("discord-delivery-changed", refresh);
    return () => {
      mounted = false;
      void unlisten.then((cleanup) => cleanup());
    };
  }, [st]);

  async function run(action: () => Promise<void>, message?: string) {
    setBusy(true);
    try {
      await action();
      setStatus(await api.discordStatus());
      if (message) st().toast(message, "ok");
    } catch (error) {
      st().fail(error);
    } finally {
      setBusy(false);
    }
  }

  const configured = status?.configured ?? false;
  return (
    <section className="space-y-3" aria-label="Discord delivery">
      <div className="label flex flex-wrap items-center justify-between gap-2">Discord delivery
        <span className="text-xs font-normal text-dim">{configured?"Webhook saved":"No webhook saved"} · {status?.share_watch_media&&configured?"Auto sharing on":"Auto sharing off"}</span>
      </div>
      <p className="text-dim">Send track previews, covers, release summaries and folder notifications to a Discord channel.</p>
      <form className="flex max-w-[640px] flex-wrap items-center gap-2" onSubmit={(event) => {
        event.preventDefault();
        if (webhook.trim() && !busy) void run(async () => {
          await api.configureDiscord(webhook.trim(), status?.notify_watch ?? false, false);
          setWebhook("");
        }, "Discord webhook saved");
      }}>
        <input className="field min-w-[220px] flex-1" type="password" aria-label="Discord webhook URL"
          placeholder={configured ? "Webhook saved · paste a new URL to replace" : "Paste a Discord webhook URL"}
          autoComplete="off" spellCheck={false} value={webhook} onChange={(event) => setWebhook(event.target.value)} />
        <button type="submit" className="btn" disabled={busy || !webhook.trim()}>Save webhook</button>
        {configured && <button type="button" className="btn" disabled={busy} onClick={() => void run(api.removeDiscord, "Discord webhook removed")}>
          Remove webhook
        </button>}
      </form>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={status?.notify_watch ?? false} disabled={!configured || busy}
            onChange={(event) => void run(() => api.configureDiscord(null, event.target.checked, status?.share_watch_media ?? false))} />
          Notify when watched folders add audio
        </label>
        <button className="btn" title={!configured?"Save a webhook to send a test":"Send a test to your saved channel"} disabled={!configured || busy} onClick={() => void run(() => api.queueDiscord(null), "Test message queued")}>Send test message</button>
      </div>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={status?.share_watch_media ?? false} disabled={!configured || busy}
          onChange={(event) => {
            if (!event.target.checked) {
              void run(() => api.configureDiscord(null, status?.notify_watch ?? false, false));
              return;
            }
            st().set({ dialog: {
              type: "confirm",
              title: "Enable automatic Discord media sharing",
              message: "Send new exports from watched folders to this Discord channel using your automatic sharing options, including while Soryphase runs in the tray?",
              confirm: "Enable auto sharing",
              onSubmit: async () => {
                await api.configureDiscord(null, status?.notify_watch ?? false, true);
                setStatus(await api.discordStatus());
              },
            } });
          }} />
        Automatically share new watched audio
      </label>
      <AutoShareSettings active={status?.share_watch_media ?? false} />
      <DiscordTemplates />
      {!!status?.deliveries.length && <h3 className="label">Recent deliveries</h3>}
      {!!status?.deliveries.length && <div className="max-h-52 overflow-y-auto border border-line">
        {status.deliveries.map((delivery) => <div key={delivery.id} className="flex flex-wrap items-center gap-2 border-b border-line px-2 py-1 last:border-0">
          <span className="font-medium">{labels[delivery.kind]}</span>
          <span className="capitalize text-dim">{delivery.status}</span>
          {delivery.detail && <span className="text-dim">{delivery.detail}</span>}
          <span className="num ml-auto text-faint">{fmtRelative(delivery.created_at)}</span>
          {delivery.status === "failed" && configured &&
            <button className="btn" disabled={busy} onClick={() => void run(() => api.retryDiscord(delivery.id), "Delivery queued")}>Retry</button>}
        </div>)}
      </div>}
    </section>
  );
}
