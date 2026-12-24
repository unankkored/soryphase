import { useEffect, useId, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";
import { useStore } from "./store";

export function useUnsavedEditor(view: "videos" | "releases", dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    useStore.getState().set({ unsavedEditor: view });
    return () => {
      const state = useStore.getState();
      if (state.unsavedEditor === view) state.set({ unsavedEditor: null });
    };
  }, [view, dirty]);
}

// ---------------------------------------------------------------- context menu

export type MenuItem = { label: string; hint?: string; danger?: boolean; disabled?: boolean; run: () => void } | "sep" | { heading: string };

const useMenu = create<{ at: { x: number; y: number } | null; items: MenuItem[] }>(() => ({ at: null, items: [] }));

export function openMenu(e: ReactMouseEvent | MouseEvent, items: MenuItem[]) {
  e.preventDefault();
  e.stopPropagation();
  useMenu.setState({ at: { x: e.clientX, y: e.clientY }, items });
}
const closeMenu = () => useMenu.setState({ at: null });

export function MenuHost() {
  const { at, items } = useMenu();
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: 0, y: 0 });

  useLayoutEffect(() => {
    if (!at || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    setPos({ x: Math.max(6, Math.min(at.x, window.innerWidth - r.width - 6)), y: Math.max(6, Math.min(at.y, window.innerHeight - r.height - 6)) });
  }, [at, items]);

  useEffect(() => {
    if (!at) return;
    const key = (e: KeyboardEvent) => {
      if(e.key==="Escape"){e.preventDefault();e.stopImmediatePropagation();closeMenu();return;}
      if(!["ArrowUp","ArrowDown"].includes(e.key))return;
      e.preventDefault();e.stopImmediatePropagation();
      const options=[...ref.current!.querySelectorAll<HTMLButtonElement>("button:enabled")];
      const i=options.indexOf(document.activeElement as HTMLButtonElement);
      options[(i+(e.key==="ArrowDown"?1:i<0?0:-1)+options.length)%options.length]?.focus();
    };
    window.addEventListener("mousedown", closeMenu);
    window.addEventListener("blur", closeMenu);
    window.addEventListener("keydown", key,true);
    return () => {
      window.removeEventListener("mousedown", closeMenu);
      window.removeEventListener("blur", closeMenu);
      window.removeEventListener("keydown", key,true);
    };
  }, [at]);

  if (!at) return null;
  return (
    <div
      ref={ref} role="menu"
      className="pop fixed z-50 max-h-[calc(100vh-12px)] max-w-[calc(100vw-12px)] min-w-[210px] overflow-auto border border-line-strong bg-raised py-1 shadow-[0_8px_30px_rgba(0,0,0,0.6)]"
      style={{ left: pos.x, top: pos.y }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      {items.map((item, i) =>
        item === "sep" ? (
          <div key={i} className="my-1 border-t border-line" />
        ) : "heading" in item ? (
          <div key={i} className="label px-3 pb-0.5 pt-1.5">
            {item.heading}
          </div>
        ) : (
          <button
            key={i}
            disabled={item.disabled}
            className={`flex w-full items-center justify-between gap-6 px-3 py-[5px] text-left ${
              item.disabled ? "text-faint" : item.danger ? "text-[#d47878] hover:bg-accent-soft" : "hover:bg-hover"
            }`}
            onClick={() => {
              closeMenu();
              item.run();
            }}
          >
            <span>{item.label}</span>
            {item.hint && <span className="num text-[10.5px] text-faint">{item.hint}</span>}
          </button>
        ),
      )}
    </div>
  );
}

// ---------------------------------------------------------------- modal

export function Modal(props: { title: string; width?: number; workspace?: boolean; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const close = useRef(props.onClose);
  const previousFocus = useRef(document.activeElement);
  close.current = props.onClose;
  useEffect(() => {
    const initial = panel.current;
    const returnFocus = previousFocus.current;
    if (initial && !initial.contains(document.activeElement)) initial.querySelector<HTMLElement>("button")?.focus();
    const key = (e: KeyboardEvent) => {
      const active = panel.current;
      if (!active || active !== Array.from(document.querySelectorAll("[data-app-dialog]")).at(-1)) return;
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        e.stopImmediatePropagation();
        close.current();
      } else if (e.key === "Tab") {
        const focusable = Array.from(active.querySelectorAll<HTMLElement>("button, input, select, textarea, [href], [tabindex]"))
          .filter((element) => element.tabIndex >= 0 && !element.matches(":disabled") && element.getClientRects().length > 0);
        const first = focusable[0];
        const last = focusable.at(-1);
        const focus = document.activeElement;
        if (first && last && (!active.contains(focus) || (e.shiftKey ? focus === first : focus === last))) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
        }
      }
    };
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("keydown", key, true);
      if (returnFocus instanceof HTMLElement && returnFocus.isConnected) returnFocus.focus({ preventScroll: true });
    };
  }, []);
  return createPortal(
    <div className={`fixed inset-0 z-40 flex justify-center ${props.workspace ? "bg-bg" : "items-center bg-black/60 p-3"}`}
      onMouseDown={props.workspace ? undefined : props.onClose}>
      <div
        ref={panel} role="dialog" aria-modal="true" aria-labelledby={titleId} data-app-dialog
        className={`flex min-h-0 max-w-full flex-col bg-panel ${props.workspace
          ? "h-full w-full" : "pop max-h-full border border-line-strong shadow-[0_20px_60px_rgba(0,0,0,0.7)]"}`}
        style={props.workspace ? undefined : { width: props.width ?? 520 }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="dialog-heading flex min-h-10 shrink-0 items-center justify-between gap-2 border-b border-line px-4 py-2">
          <span id={titleId} className="min-w-0 truncate text-[15px] font-semibold text-ink">{props.title}</span>
          <button className="btn btn-ghost h-6 shrink-0 px-1.5" onClick={props.onClose} aria-label="Close dialog" title="Close (Esc)">
            ✕
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-auto">{props.children}</div>
        {props.footer && <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-line bg-panel px-3 py-2">{props.footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function ConfirmDialog(props: { title: string; message: string; confirm: string; option?: string; onSubmit: (checked: boolean) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState(false);
  const close = () => useStore.getState().set({ dialog: null });
  const submit = async () => {
    setBusy(true);
    try {
      await props.onSubmit(checked);
      close();
    } catch (e) {
      useStore.getState().fail(e);
      setBusy(false);
    }
  };
  return (
    <Modal title={props.title} onClose={() => { if (!busy) close(); }} footer={<>
      <button className="btn" disabled={busy} onClick={close}>Cancel</button>
      <button className="btn btn-primary" disabled={busy} onClick={() => void submit()}>{props.confirm}</button>
    </>}>
      <p className="p-4">{props.message}</p>
      {props.option && <label className="flex items-center gap-2 px-4 pb-4">
        <input type="checkbox" checked={checked} disabled={busy} onChange={(e) => setChecked(e.target.checked)} />{props.option}
      </label>}
    </Modal>
  );
}

export function PromptDialog(props: { title: string; label: string; initial: string; confirm: string; onSubmit: (v: string) => Promise<void> | void }) {
  const close = () => useStore.getState().set({ dialog: null });
  const [value, setValue] = useState(props.initial);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!value.trim() || busy) return;
    setBusy(true);
    try {
      await props.onSubmit(value.trim());
      close();
    } catch (e) {
      useStore.getState().fail(e);
      setBusy(false);
    }
  };
  return (
    <Modal
      title={props.title}
      width={420}
      onClose={close}
      footer={
        <>
          <button className="btn" onClick={close}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={!value.trim() || busy} onClick={submit}>
            {props.confirm}
          </button>
        </>
      }
    >
      <div className="p-3">
        <div className="label mb-1.5">{props.label}</div>
        <input
          aria-label={props.label}
          className="field"
          autoFocus
          value={value}
          onFocus={(e) => e.target.select()}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && submit()}
        />
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- toasts

export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  const dismiss = useStore((s) => s.dismissToast);
  const undo = useStore((s) => s.undo);
  return (
    <div className="pointer-events-none fixed bottom-[92px] right-4 z-50 flex w-[360px] flex-col gap-2">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`toast pointer-events-auto flex items-start gap-3 border bg-raised px-3 py-2 shadow-[0_8px_30px_rgba(0,0,0,0.6)] ${
            t.tone === "error" ? "border-accent" : "border-line-strong"
          }`}
        >
          <span className={`mt-[5px] h-1.5 w-1.5 shrink-0 ${t.tone === "error" ? "bg-accent" : t.tone === "ok" ? "bg-ok" : "bg-dim"}`} />
          <span className="min-w-0 flex-1 select-text break-words">{t.text}</span>
          {t.undoBatch && (
            <button
              className="shrink-0 text-silver underline-offset-2 hover:underline"
              onClick={() => {
                dismiss(t.id);
                void undo(t.undoBatch);
              }}
            >
              Undo
            </button>
          )}
          <button className="shrink-0 text-faint hover:text-ink" onClick={() => dismiss(t.id)}>
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- resize handle

export function useResizable(key: string, initial: number, min: number, max: number, side: "left" | "right") {
  const saved = Number(localStorage.getItem(key));
  const [width, setWidth] = useState(saved >= min && saved <= max ? saved : initial);
  const start = (e: ReactMouseEvent) => {
    e.preventDefault();
    const x0 = e.clientX;
    const w0 = width;
    let latest = w0;
    const move = (ev: MouseEvent) => {
      const delta = side === "left" ? ev.clientX - x0 : x0 - ev.clientX;
      latest = Math.max(min, Math.min(max, w0 + delta));
      setWidth(latest);
    };
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      document.body.style.cursor = "";
      localStorage.setItem(key, String(latest));
    };
    document.body.style.cursor = "col-resize";
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };
  const handle = <div onMouseDown={start} className="w-[5px] shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-line-strong" />;
  return { width, handle };
}
