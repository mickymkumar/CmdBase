"use client";
import { useEffect, useRef, useState } from "react";

type Chip = { label: string; cmd: object; dim?: boolean };
type Card = { path: string; title: string; command: string; description: string };
type Line = { kind: "in" | "out" | "err"; text?: string; chips?: Chip[]; cards?: Card[] };
type TNode = { name: string; type: "dir" | "file"; path: string; title?: string; children?: TNode[] };

const run = async (body: object) => {
  const r = await fetch("/api/exec", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return r.json();
};
const copy = (t: string) => { try { navigator.clipboard.writeText(t); } catch {} };

function Branch({ n, pick }: { n: TNode; pick: (p: string) => void }) {
  if (n.type === "file") return <button className="item" onClick={() => pick(n.path)}>{n.title || n.name}</button>;
  return (
    <details open>
      <summary>{n.name}</summary>
      {(n.children || []).map((c) => <Branch key={c.path} n={c} pick={pick} />)}
    </details>
  );
}

// Turn a server reply into chat lines (guided flow: language -> task -> commands)
function toLine(r: any): Line {
  const start: Chip = { label: "↺ start over", cmd: { cmd: "languages" }, dim: true };
  if (r.type === "languages")
    return r.task
      ? { kind: "out", text: `Which language for "${r.task}"? (tap or type it)`, chips: r.languages.map((l: string) => ({ label: l, cmd: { cmd: "show", language: l, task: r.task } })) }
      : { kind: "out", text: "Choose a language (tap or type it):", chips: r.languages.map((l: string) => ({ label: l, cmd: { cmd: "tasks", language: l } })) };
  if (r.type === "tasks")
    return { kind: "out", text: `What are you doing in ${r.language}? (tap or type it)`, chips: [...r.tasks.map((t: string) => ({ label: t, cmd: { cmd: "show", language: r.language, task: t } })), { ...start, label: "← languages" }] };
  if (r.type === "show")
    return { kind: "out", text: `${r.language} › ${r.task}`, cards: r.items, chips: [...(r.language !== "all" ? [{ label: `← ${r.language} tasks`, cmd: { cmd: "tasks", language: r.language }, dim: true }] : []), start] };
  if (r.item)
    return { kind: "out", cards: [r.item] };
  return { kind: "out", text: JSON.stringify(r, null, 2) };
}

export default function Page() {
  const [lines, setLines] = useState<Line[]>([]);
  const [input, setInput] = useState("");
  const [tree, setTree] = useState<TNode[]>([]);
  const [open, setOpen] = useState(false);
  const hist = useRef<string[]>([]);
  const pos = useRef(0);
  const end = useRef<HTMLDivElement>(null);
  const booted = useRef(false);
  const ctx = useRef<{ language?: string; task?: string }>({});

  const add = (l: Line) => setLines((p) => [...p, l]);
  const refreshTree = async () => { const r = await run({ cmd: "tree" }); if (r.ok) setTree(r.tree); };

  const send = async (cmd: any, echo = true, label?: string) => {
    if (cmd.cmd === "clear") return setLines([]);
    if (echo) add({ kind: "in", text: "$ " + (label ?? JSON.stringify(cmd)) });
    const r = await run(cmd);
    if (r.ok) {
      if (r.type === "languages") ctx.current = {};
      else if (r.type === "tasks") ctx.current = { language: r.language };
      else if (r.type === "show") ctx.current = r.language === "all" ? {} : { language: r.language, task: r.task };
    }
    add(r.ok ? toLine(r) : { kind: "err", text: r.error });
    refreshTree();
  };

  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    add({ kind: "out", text: 'CmdBase - your command base. Tap a button or just type it (e.g. python, print value, python print value). Also: back, start, clear, or JSON like {"cmd":"help"}.' });
    send({ cmd: "languages" }, false);
  }, []);
  useEffect(() => { end.current?.scrollIntoView({ behavior: "smooth" }); }, [lines]);

  const submit = async () => {
    const text = input.trim();
    if (!text) return;
    hist.current.push(text); pos.current = hist.current.length;
    setInput("");
    // 1) JSON command  2) plain text (same as tapping a button)
    let cmd: any = null;
    try { const j = JSON.parse(text); if (j && typeof j === "object" && j.cmd) cmd = j; } catch {}
    if (cmd) return send(cmd);
    if (text.toLowerCase() === "clear") return setLines([]);
    if (text.startsWith("{")) { add({ kind: "in", text: "$ " + text }); return add({ kind: "err", text: "That looks like JSON but isn't valid." }); }
    send({ cmd: "ask", q: text, ...ctx.current }, true, text);
  };

  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(); }
    else if (e.key === "ArrowUp" && !input.includes("\n")) { e.preventDefault(); pos.current = Math.max(0, pos.current - 1); setInput(hist.current[pos.current] ?? ""); }
    else if (e.key === "ArrowDown" && !input.includes("\n")) { e.preventDefault(); pos.current = Math.min(hist.current.length, pos.current + 1); setInput(hist.current[pos.current] ?? ""); }
  };

  const pick = (p: string) => { setOpen(false); send({ cmd: "get", path: p }); };

  return (
    <div className="app">
      <aside className={"side" + (open ? " open" : "")}>
        <h3>CmdBase</h3>
        {tree.length === 0 && <div style={{ color: "var(--dim)" }}>empty - use "save"</div>}
        {tree.map((n) => <Branch key={n.path} n={n} pick={pick} />)}
      </aside>
      <main className="main">
        <div className="bar"><button onClick={() => setOpen(!open)}>☰ Folders</button></div>
        <div className="log">
          {lines.map((l, i) => (
            <div key={i} className={l.kind}>
              {l.text}
              {l.cards?.map((c) => (
                <div className="card" key={c.path}>
                  <b>{c.title}</b>
                  <pre>{c.command}</pre>
                  <small>{c.description}</small>
                  <button onClick={() => copy(c.command)}>Copy</button>
                </div>
              ))}
              {l.chips && (
                <div className="chips">
                  {l.chips.map((c) => <button key={c.label} className={"chip" + (c.dim ? " dim" : "")} onClick={() => send(c.cmd)}>{c.label}</button>)}
                </div>
              )}
            </div>
          ))}
          <div ref={end} />
        </div>
        <div className="form">
          <textarea value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={onKey} placeholder='Type: python, print value... or JSON' rows={1} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
          <button onClick={submit}>Run</button>
        </div>
      </main>
    </div>
  );
}
