import { NextResponse } from "next/server";
import { promises as fs } from "fs";
import path from "path";

// Storage: command/<language>/<subfolders...>/<name>.json
// Each file: { "title": "...", "command": "...", "description": "..." }
// Needs a writable disk (local / VPS / Docker). On read-only serverless hosts, swap in a DB.
const ROOT = path.join(process.cwd(), "command");

type Node = { name: string; type: "dir" | "file"; path: string; title?: string; children?: Node[] };

const seg = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9_+#.-]+/g, "-").replace(/^[.-]+|[.-]+$/g, "");
const segs = (p: unknown) => String(p ?? "").replace(/\.json$/i, "").split("/").map(seg).filter(Boolean);
const dirOf = (s: string[]) => path.join(ROOT, ...s);
const fileOf = (s: string[]) => path.join(ROOT, ...s) + ".json";

async function walk(dir: string, rel: string[]): Promise<Node[]> {
  let ents: import("fs").Dirent[] = [];
  try { ents = await fs.readdir(dir, { withFileTypes: true }); } catch { return []; }
  const out: Node[] = [];
  for (const e of ents.sort((a, b) => a.name.localeCompare(b.name))) {
    if (e.isDirectory()) {
      out.push({ name: e.name, type: "dir", path: [...rel, e.name].join("/"), children: await walk(path.join(dir, e.name), [...rel, e.name]) });
    } else if (e.name.endsWith(".json")) {
      const name = e.name.slice(0, -5);
      let title = name;
      try { title = JSON.parse(await fs.readFile(path.join(dir, e.name), "utf8")).title || name; } catch {}
      out.push({ name, type: "file", path: [...rel, name].join("/"), title });
    }
  }
  return out;
}
const flat = (nodes: Node[]): Node[] => nodes.flatMap((n) => (n.type === "file" ? [n] : flat(n.children || [])));
const read = async (p: string) => JSON.parse(await fs.readFile(fileOf(segs(p)), "utf8"));

// "task" = what you are doing (e.g. "print value"). Falls back to the first subfolder, else "other".
type Item = { path: string; language: string; task: string; title: string; command: string; description: string };
const loadAll = async (): Promise<Item[]> => {
  const out: Item[] = [];
  for (const n of flat(await walk(ROOT, []))) {
    const s = n.path.split("/");
    if (s.length < 2) continue;
    const d = await read(n.path).catch(() => null);
    if (!d) continue;
    out.push({ path: n.path, language: s[0], task: String(d.task || (s.length > 2 ? s[1] : "other")), title: d.title || n.name, command: d.command || "", description: d.description || "" });
  }
  return out;
};

const HELP = {
  help: "Every command is a JSON object. Files live in command/<language>/<subfolder>/<name>.json",
  commands: [
    { cmd: "help" },
    { cmd: "start" },
    { cmd: "ask", q: "python print value" },
    { cmd: "tasks", language: "python" },
    { cmd: "show", language: "python", task: "print value" },
    { cmd: "tree" },
    { cmd: "list", path: "python" },
    { cmd: "mkdir", path: "python/flask" },
    { cmd: "save", path: "python/django/start_django", task: "run server", title: "Django - Start dev server", command: "python manage.py runserver", description: "Start Django development server (local)." },
    { cmd: "get", path: "python/start_django" },
    { cmd: "search", q: "django" },
    { cmd: "delete", path: "python/start_django" },
    { cmd: "clear" },
  ],
};

export async function POST(req: Request) {
  let c: any;
  try { c = await req.json(); } catch { return NextResponse.json({ ok: false, error: "Body is not valid JSON" }, { status: 400 }); }
  const ok = (r: object) => NextResponse.json({ ok: true, ...r });
  const bad = (error: string) => NextResponse.json({ ok: false, error }, { status: 400 });

  try {
    switch (c?.cmd) {
      case "help": return ok(HELP);

      case "start":
      case "languages": {
        const all = await loadAll();
        return ok({ type: "languages", languages: [...new Set(all.map((i) => i.language))].sort() });
      }

      case "tasks": {
        const l = seg(String(c.language || ""));
        const all = (await loadAll()).filter((i) => i.language === l);
        if (!all.length) return bad("No commands for language: " + c.language);
        return ok({ type: "tasks", language: l, tasks: [...new Set(all.map((i) => i.task))].sort() });
      }

      case "show": {
        const l = seg(String(c.language || ""));
        const t = String(c.task || "").toLowerCase();
        const items = (await loadAll()).filter((i) => i.language === l && i.task.toLowerCase() === t);
        if (!items.length) return bad("Nothing found for " + c.language + " / " + c.task);
        return ok({ type: "show", language: l, task: items[0].task, items });
      }

      case "ask": {
        // Plain-text version of the buttons: "python", "print value", "python print value", "back", "start"
        const q = String(c.q || "").trim().toLowerCase().replace(/\s+/g, " ");
        if (!q) return bad('"ask" needs q');
        const all = await loadAll();
        const langs = [...new Set(all.map((i) => i.language))].sort();
        const tasksOf = (l: string) => [...new Set(all.filter((i) => i.language === l).map((i) => i.task))].sort();
        const ctxLang = c.language ? seg(String(c.language)) : "";
        if (["start", "home", "reset", "restart", "languages"].includes(q)) return ok({ type: "languages", languages: langs });
        if (q === "back") {
          return c.task && ctxLang ? ok({ type: "tasks", language: ctxLang, tasks: tasksOf(ctxLang) }) : ok({ type: "languages", languages: langs });
        }
        const matchTasks = (tasks: string[], tq: string) => {
          const low = tasks.map((t) => [t, t.toLowerCase()] as const);
          let m = low.filter(([, t]) => t === tq);
          if (!m.length) m = low.filter(([, t]) => t.includes(tq) || tq.includes(t));
          if (!m.length) {
            const w = tq.split(" ").filter((x) => x.length >= 3);
            m = low.filter(([, t]) => w.some((x) => t.includes(x)));
          }
          return m.map(([t]) => t);
        };
        const words = q.split(" ");
        let lang = langs.find((l) => words.includes(l)) || "";
        if (!lang && words.length === 1 && q.length >= 2) {
          const pre = langs.filter((l) => l.startsWith(q));
          if (pre.length === 1) lang = pre[0];
        }
        const explicit = !!lang;
        lang = lang || ctxLang;
        const tq = words.filter((w) => w !== lang).join(" ");
        const textHits = (list: Item[]) => list.filter((i) => (i.title + " " + i.command + " " + i.description + " " + i.task).toLowerCase().includes(tq));

        if (lang) {
          const tasks = tasksOf(lang);
          if (!tasks.length) return bad("No commands for language: " + lang);
          if (!tq) return ok({ type: "tasks", language: lang, tasks });
          const m = matchTasks(tasks, tq);
          if (m.length === 1) return ok({ type: "show", language: lang, task: m[0], items: all.filter((i) => i.language === lang && i.task === m[0]) });
          if (m.length > 1) return ok({ type: "tasks", language: lang, tasks: m });
          const hits = textHits(all.filter((i) => i.language === lang));
          if (hits.length) return ok({ type: "show", language: lang, task: `"${tq}"`, items: hits });
          return bad(`Nothing for "${tq}" in ${lang}. Tasks: ${tasks.join(", ")}`);
        }
        // no language given: look for the task in every language
        const taskNames = [...new Set(all.map((i) => i.task))];
        const m = matchTasks(taskNames, q);
        if (m.length === 1) {
          const ls = [...new Set(all.filter((i) => i.task === m[0]).map((i) => i.language))].sort();
          if (ls.length === 1) return ok({ type: "show", language: ls[0], task: m[0], items: all.filter((i) => i.language === ls[0] && i.task === m[0]) });
          return ok({ type: "languages", languages: ls, task: m[0] });
        }
        const hits = (() => { const tqq = q; return all.filter((i) => (i.title + " " + i.command + " " + i.description).toLowerCase().includes(tqq)); })();
        if (hits.length) return ok({ type: "show", language: "all", task: `"${q}"`, items: hits });
        return bad(`Didn't understand "${q}". Type a language (${langs.join(", ")}) or "start".`);
      }

      case "tree": return ok({ tree: await walk(ROOT, []) });

      case "list": {
        const s = segs(c.path);
        const items = flat(await walk(dirOf(s), s));
        return ok({ count: items.length, items: items.map((n) => ({ path: n.path, title: n.title })) });
      }

      case "mkdir": {
        const s = segs(c.path);
        if (!s.length) return bad('"mkdir" needs path');
        await fs.mkdir(dirOf(s), { recursive: true });
        return ok({ created: s.join("/") });
      }

      case "save": {
        const s = segs(c.path);
        if (s.length < 2) return bad('"save" needs path like "python/start_django" (language/name)');
        if (!c.title || !c.command) return bad('"save" needs title and command');
        await fs.mkdir(dirOf(s.slice(0, -1)), { recursive: true });
        const body = { ...(c.task ? { task: String(c.task) } : {}), title: String(c.title), command: String(c.command), description: String(c.description ?? "") };
        await fs.writeFile(fileOf(s), JSON.stringify(body, null, 2) + "\n");
        return ok({ saved: `command/${s.join("/")}.json`, ...body });
      }

      case "get": {
        const s = segs(c.path);
        try { return ok({ item: { path: s.join("/"), ...(await read(c.path)) } }); } catch { return bad("Not found: " + c.path); }
      }

      case "search": {
        const q = String(c.q || "").toLowerCase();
        if (!q) return bad('"search" needs q');
        const hits = [];
        for (const n of flat(await walk(ROOT, []))) {
          const d = await read(n.path).catch(() => null);
          if (d && (n.path + JSON.stringify(d)).toLowerCase().includes(q)) hits.push({ path: n.path, title: d.title, command: d.command });
        }
        return ok({ count: hits.length, items: hits });
      }

      case "delete": {
        const s = segs(c.path);
        if (!s.length) return bad('"delete" needs path');
        try { await fs.unlink(fileOf(s)); return ok({ deleted: s.join("/") }); } catch {}
        try { await fs.rmdir(dirOf(s)); return ok({ deleted: s.join("/") + "/" }); } catch { return bad("Not found or folder not empty: " + c.path); }
      }

      default: return bad(`Unknown cmd "${c?.cmd}". Try {"cmd":"help"}`);
    }
  } catch (e: any) {
    return bad(e?.message || "Server error");
  }
}
