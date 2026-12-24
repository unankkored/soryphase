import {Ico} from "../icons";
import {ArrowCounterClockwiseIcon as ActionArrowCounterClockwise} from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { api, type BatchInfo, type BatchReport, type ScanRecord } from "../api";
import { baseName, fmtDate } from "../format";
import { useStore } from "../store";

const STATUS: Record<BatchInfo["status"], { label: string; tone: string }> = {
  done: { label: "Done", tone: "text-ok" },
  partial: { label: "Partly done", tone: "text-warn" },
  undone: { label: "Undone", tone: "text-dim" },
  interrupted: { label: "Interrupted", tone: "text-[#d47878]" },
  running: { label: "Running", tone: "text-silver" },
  pending: { label: "Pending", tone: "text-dim" },
};

async function act(fn: () => Promise<unknown>, done: string) {
  const s = useStore.getState();
  try {
    await fn();
    await s.refresh();
    s.toast(done, "ok");
  } catch (e) {
    s.fail(e);
  }
}

/** Shown wherever an interrupted batch exists: the three safe ways out. */
export function RecoveryActions({ batch }: { batch: BatchInfo }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      <button className="btn btn-primary" onClick={() => void act(() => api.resumeBatch(batch.id), "Finished the interrupted operation")} title="Carry out the steps that had not run yet">
        Finish remaining {batch.pending}
      </button>
      <button className="btn" onClick={() => void act(() => api.undoBatch(batch.id), "Rolled back")} title="Put the completed steps back the way they were">
        Roll back {batch.done} done
      </button>
      <button className="btn btn-ghost" onClick={() => void act(() => api.dismissBatch(batch.id), "Left as is")} title="Keep the files exactly as they are now">
        Leave as is
      </button>
    </div>
  );
}

function BatchRow({ batch }: { batch: BatchInfo }) {
  const [report, setReport] = useState<BatchReport | null>(null);
  const [open, setOpen] = useState(false);
  const undo = useStore((s) => s.undo);
  useEffect(() => {
    if (open) api.batchReport(batch.id).then(setReport).catch(error=>{setReport(null);useStore.getState().fail(error);});
  }, [open, batch.id, batch.status]);
  const status = STATUS[batch.status];

  return (
    <div className="border-b border-line">
      <div className="flex items-center gap-3 px-3 py-2 hover:bg-hover" onClick={() => setOpen(!open)}>
        <button aria-label={"Details for "+batch.label} aria-expanded={open} className="history-expand">{open ? "⌄" : "›"}</button>
        <span className="num w-[118px] shrink-0 text-dim">{fmtDate(batch.created_at)}</span>
        <span className="min-w-0 flex-1 truncate">{batch.label}</span>
        <span className="num shrink-0 text-dim">
          {batch.done}/{batch.items}
          {batch.failed > 0 && <span className="text-[#d47878]"> · {batch.failed} failed</span>}
        </span>
        <span className={`w-[84px] shrink-0 text-right ${status.tone}`}>{status.label}</span>
        <span className="flex w-20 shrink-0 justify-end" onClick={(e) => e.stopPropagation()}>
          {(batch.status === "done" || batch.status === "partial") && batch.done > 0 && (
            <button className="btn" onClick={() => void undo(batch.id)}>
              Undo
            </button>
          )}
          {batch.status === "undone" && (
            <button className="btn" onClick={() => void act(() => api.redoBatch(batch.id), "Redone")}>
              Redo
            </button>
          )}
        </span>
      </div>
      {batch.status === "interrupted" && (
        <div className="border-t border-accent bg-accent-soft px-3 py-2.5">
          <div className="mb-2 text-[#e0a0a0]">
            Soryphase stopped after {batch.done} of {batch.items} steps. Review the operation details before continuing.
          </div>
          <RecoveryActions batch={batch} />
        </div>
      )}
      {open && report && (
        <div className="bg-bg px-3 py-1.5">
          {report.items.map((i) => (
            <div key={i.seq} className="grid grid-cols-[70px_1fr_1fr] gap-3 py-[2px]">
              <span className={i.status === "failed" ? "text-[#d47878]" : i.status === "done" ? "text-ok" : "text-dim"}>{i.status}</span>
              <span className="num truncate text-dim" title={i.src}>
                {i.action === "mkdir" ? "new folder" : baseName(i.src)}
              </span>
              <span className="num min-w-0">
                <span className="block truncate" title={i.dst}>
                  {i.action === "move" && i.src.slice(0, i.src.lastIndexOf("\\")) === i.dst.slice(0, i.dst.lastIndexOf("\\")) ? baseName(i.dst) : i.dst}
                </span>
                {i.error && <span className="block select-text text-[11px] text-[#d47878]">{i.error}</span>}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ScanRow({ scan }: { scan: ScanRecord }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="border-b border-line">
      <div className="flex items-center gap-3 px-3 py-2 hover:bg-hover" onClick={() => scan.errors.length > 0 && setOpen(!open)}>
        {scan.errors.length ? <button aria-label={"Scan errors for "+(scan.root_path??"removed folder")} aria-expanded={open} className="history-expand">{open?"⌄":"›"}</button>:<span className="w-5"/>}
        <span className="num w-[118px] shrink-0 text-dim">{fmtDate(scan.started_at)}</span>
        <span className="min-w-0 flex-1 truncate" title={scan.root_path ?? ""}>
          {scan.root_path ? baseName(scan.root_path) : "(removed folder)"}
        </span>
        <span className="num min-w-0 text-dim">
          {scan.seen} seen · {scan.added} new · {scan.updated} changed · {scan.moved} moved · {scan.missing} missing
          {scan.deferred > 0 && ` · ${scan.deferred} still exporting`}
          {scan.errors.length > 0 && <span className="text-warn"> · {scan.errors.length} unreadable</span>}
        </span>
        <span className={`w-[84px] shrink-0 text-right ${scan.status === "done" ? "text-ok" : scan.status === "failed" ? "text-[#d47878]" : "text-dim"}`}>{scan.status}</span>
      </div>
      {open && (
        <div className="bg-bg px-3 py-1.5">
          {scan.errors.map((e, i) => (
            <div key={i} className="grid grid-cols-[1fr_1fr] gap-3 py-[2px]">
              <span className="num select-text truncate text-dim" title={e.path}>
                {e.path}
              </span>
              <span className="select-text text-warn">{e.error}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function HistoryView() {
  const batches = useStore((s) => s.batches);
  const scanning = useStore((s) => Object.keys(s.scans).length);
  const [tab, setTab] = useState<"ops" | "scans">("ops");
  const [scans, setScans] = useState<ScanRecord[]>([]);
  useEffect(() => {
    if (tab === "scans") api.listScans().then(setScans).catch(error=>useStore.getState().fail(error));
  }, [tab, scanning]);

  return (
    <div className="history-page flex h-full flex-col">
      <div className="flex min-h-12 flex-wrap py-2 shrink-0 items-center gap-1 border-b border-line px-3">
        <span className="mr-3 text-[13px] font-semibold">History</span>
        {(["ops", "scans"] as const).map((t) => (
          <button key={t} aria-pressed={tab===t} className={`h-[26px] border px-3 ${tab === t ? "border-line-strong bg-raised text-ink" : "border-transparent text-dim hover:text-ink"}`} onClick={() => setTab(t)}>
            {t === "ops" ? "File operations" : "Scans"}
          </button>
        ))}
        {tab==="ops"&&<><button className="btn ml-auto" title="Undo the latest file operation or track field change" onClick={()=>void useStore.getState().undo()}><Ico icon={ActionArrowCounterClockwise} size={14}/>Undo latest</button>
        <button className="btn" onClick={()=>void useStore.getState().redo()}>Redo</button></>}
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {tab === "ops" ? (
          batches.length === 0 ? (
            <div className="p-10 text-center text-dim">No file operations yet. Renames, moves and copies you make will be listed here with an Undo button.</div>
          ) : (
            batches.map((b) => <BatchRow key={b.id} batch={b} />)
          )
        ) : scans.length === 0 ? (
          <div className="p-10 text-center text-dim">No scans yet.</div>
        ) : (
          scans.map((s) => <ScanRow key={s.id} scan={s} />)
        )}
      </div>
    </div>
  );
}
