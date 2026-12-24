// Drives the running app through WebView2's DevTools port, for end-to-end checks of the real build.
// Start the app with:  $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=9222"
// Usage: node scripts/cdp.mjs eval "<js expression, may use await>"
//        node scripts/cdp.mjs shot <file.png>
//        node scripts/cdp.mjs key <Key> [ctrl] [shift]
//        node scripts/cdp.mjs click "<css selector or text=Label>" [double|right]
//        node scripts/cdp.mjs drag "<css selector>" <fraction of parent width>
//        node scripts/cdp.mjs drop "<css selector>" "<absolute file path>"
import { writeFileSync } from "node:fs";

const [cmd, arg, ...rest] = process.argv.slice(2);
const port = process.env.SORYPHASE_CDP_PORT ?? "9222";
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const page = targets.find((t) => t.type === "page");
if (!page) throw new Error("no page target");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((ok, bad) => { ws.onopen = ok; ws.onerror = bad; });
let seq = 0;
const pending = new Map();
const events = [];
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); }
  else if (d.method === "Runtime.exceptionThrown") events.push("EXCEPTION " + (d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text));
  else if (d.method === "Log.entryAdded") events.push(`LOG ${d.params.entry.level} ${d.params.entry.text}`);
  else if (d.method === "Runtime.consoleAPICalled" && ["error", "warning"].includes(d.params.type)) events.push(`CONSOLE ${d.params.type} ${d.params.args.map((a) => a.value ?? a.description).join(" ")}`);
};
const send = (method, params = {}) => new Promise((ok) => { const id = ++seq; pending.set(id, ok); ws.send(JSON.stringify({ id, method, params })); });
const evaluate = async (expression) => {
  const r = await send("Runtime.evaluate", { expression: `(async () => { return (${expression}); })()`, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails));
  return r.result?.result?.value;
};
const locate = async (sel) => {
  const js = sel.startsWith("text=")
    ? `(() => { const t = ${JSON.stringify(sel.slice(5))}; const els = [...document.querySelectorAll('button, [draggable], span, div, option')].filter(e => e.textContent.trim() === t); const e = els[els.length - 1]; if (!e) return null; const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`
    : `(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`;
  const p = await evaluate(js);
  if (!p) throw new Error(`not found: ${sel}`);
  return p;
};

if (cmd === "eval") {
  console.log(JSON.stringify(await evaluate(arg), null, 1));
} else if (cmd === "layout") {
  const [width, height] = arg.split("x").map(Number);
  const resized = await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  if (resized.error) throw new Error(resized.error.message);
  try {
    await evaluate("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
    if (rest[2]) {
      const [x,y]=await locate(rest[2]);
      await send("Input.dispatchMouseEvent",{type:"mouseMoved",x,y});
      await evaluate("new Promise(resolve => setTimeout(resolve,300))");
    }
    const result = await evaluate(rest[0]);
    if (rest[1]) {
      const shot = await send("Page.captureScreenshot", { format: "png" });
      writeFileSync(rest[1], Buffer.from(shot.result.data, "base64"));
    }
    console.log(JSON.stringify(result));
  } finally {
    await send("Emulation.clearDeviceMetricsOverride");
  }
} else if (cmd === "shot") {
  const r = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(arg, Buffer.from(r.result.data, "base64"));
  console.log("saved", arg);
} else if (cmd === "key") {
  const modifiers = (rest.includes("ctrl") ? 2 : 0) | (rest.includes("shift") ? 8 : 0);
  const codes = { F11: 122, Enter: 13, Escape: 27, F2: 113, F5: 116, " ": 32, ArrowDown: 40, ArrowUp: 38, Home: 36 };
  const base = arg === "Space" ? { key: " ", code: "Space", windowsVirtualKeyCode: 32, modifiers } : { key: arg, modifiers, windowsVirtualKeyCode: codes[arg] ?? arg.toUpperCase().charCodeAt(0), code: arg.length === 1 ? `Key${arg.toUpperCase()}` : arg };
  await send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...base });
  await send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
} else if (cmd === "drag") {
  await evaluate(`document.querySelector(${JSON.stringify(arg)}).scrollIntoView({block: "center"}) === undefined`);
  const [x, y] = await locate(arg);
  const width = await evaluate(`document.querySelector(${JSON.stringify(arg)}).parentElement.clientWidth`);
  const delta = width * Number(rest[0]);
  await send("Input.dispatchMouseEvent",{type:"mouseMoved",x,y});
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
  for (const step of [0.5, 1]) {
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x + delta * step, y, buttons: 1, button: "left" });
  }
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: x + delta, y, button: "left", clickCount: 1 });
} else if (cmd === "library-drag") {
  const [x,y]=await locate(arg);
  await evaluate(`(()=>{
    window.lastLibraryDrag=null;
    document.addEventListener("dragstart",event=>{
      window.lastLibraryDrag={ids:JSON.parse(event.dataTransfer.getData("application/x-vestige-files")||"[]"),
        native:event.defaultPrevented && event.isTrusted};
    },{once:true});
  })()`);
  await send("Input.dispatchMouseEvent",{type:"mouseMoved",x,y});
  await send("Input.dispatchMouseEvent",{type:"mousePressed",x,y,button:"left",buttons:1,clickCount:1});
  for(const delta of [3,9,18])await send("Input.dispatchMouseEvent",{type:"mouseMoved",x:x+delta,y,buttons:1,button:"left"});
  await send("Input.dispatchMouseEvent",{type:"mouseReleased",x:x+18,y,button:"left",buttons:0,clickCount:1});
  console.log(JSON.stringify(await evaluate("window.lastLibraryDrag")));
} else if (cmd === "drop") {
  await evaluate(`document.querySelector(${JSON.stringify(arg)}).scrollIntoView({block: "center"}) === undefined`);
  const [x, y] = await evaluate(`(() => { const rect = document.querySelector(${JSON.stringify(arg)}).getBoundingClientRect(); return [rect.left + 4, rect.top + rect.height / 2]; })()`);
  const data = { items: [], files: rest, dragOperationsMask: 1 };
  for (const type of ["dragEnter", "dragOver", "dragOver", "drop"]) {
    const response = await send("Input.dispatchDragEvent", { type, x, y, data });
    if (response.error) throw new Error(response.error.message);
  }
} else if (cmd === "click") {
  const [x, y] = await locate(arg);
  const button = rest.includes("right") ? "right" : "left";
  const clickCount = rest.includes("double") ? 2 : 1;
  const modifiers = (rest.includes("ctrl") ? 2 : 0) | (rest.includes("shift") ? 8 : 0);
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  for (let i = 1; i <= clickCount; i++) {
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button, clickCount: i, modifiers });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button, clickCount: i, modifiers });
  }
} else if (cmd === "errors") {
  // Reloads the page and prints every exception, console error and CSP/network log entry.
  await send("Runtime.enable");
  await send("Log.enable");
  await send("Page.reload");
  await new Promise((r) => setTimeout(r, 2500));
  console.log(events.length ? events.join("\n") : "no errors");
} else if (cmd === "type") {
  await send("Input.insertText", { text: arg });
}
await new Promise((r) => setTimeout(r, 150));
ws.close();
