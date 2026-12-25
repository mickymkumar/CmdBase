import { NextResponse } from "next/server";
import { createHash, timingSafeEqual } from "crypto";
import { store, onNetlify, type Data } from "@/lib/store";

// Storage lives in lib/store.ts: files locally, Netlify Blobs when deployed.
export const dynamic = "force-dynamic";

type Node = { name: string; type: "dir" | "file"; path: string; title?: string; children?: Node[] };

const seg = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9_+#.-]+/g, "-").replace(/^[.-]+|[.-]+$/g, "");
const segs = (p: unknown) => String(p ?? "").replace(/\.json$/i, "").split("/").map(seg).filter(Boolean);

async function tree(): Promise<Node[]> {
  const { items, dirs } = await store.load();
  const root: Node[] = [];
  const byPath = new Map<string, Node>();
  const add = (p: string, type: "dir" | "file", title?: string): Node => {
    const key = type + ":" + p;
    const found = byPath.get(key);
    if (found) return found;
    const s = p.split("/");
    const node: Node = { name: s[s.length - 1], type, path: p, ...(type === "dir" ? { children: [] } : { title }) };
    byPath.set(key, node);
    (s.length > 1 ? add(s.slice(0, -1).join("/"), "dir").children! : root).push(node);
    return node;
  };
  dirs.forEach((d) => add(d, "dir"));
  Object.entries(items).forEach(([p, d]) => add(p, "file", d.title || p.split("/").pop()));
  const sort = (n: Node[]): Node[] => n.sort((a, b) => a.name.localeCompare(b.name)).map((x) => (x.children ? { ...x, children: sort(x.children) } : x));
  return sort(root);
}
const flat = (nodes: Node[]): Node[] => nodes.flatMap((n) => (n.type === "file" ? [n] : flat(n.children || [])));

// Writes need ADMIN_KEY. Locally it is optional; on Netlify writes stay off until it is set.
const WRITES = ["save", "mkdir", "delete"];
const hash = (s: string) => createHash("sha256").update(s).digest();
const safeDecode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
const denied = (given: string) => {
  const key = process.env.ADMIN_KEY;
  if (!key) return onNetlify ? "Saving is off. Set ADMIN_KEY in Netlify, then redeploy." : "";
  return timingSafeEqual(hash(given), hash(key)) ? "" : 'Admin key needed. Type: login <your key>';
};

// "task" = what you are doing (e.g. "print value"). Falls back to the first subfolder, else "other".
type Item = { path: string; language: string; task: string; title: string; command: string; description: string };
const loadAll = async (): Promise<Item[]> => {
  const { items } = await store.load();
  return Object.keys(items).sort().flatMap((p) => {
    const s = p.split("/");
    if (s.length < 2) return [];
    const d = items[p];
    return [{ path: p, language: s[0], task: String(d.task || (s.length > 2 ? s[1] : "other")), title: d.title || s[s.length - 1], command: d.command || "", description: d.description || "" }];
  });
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

  if (WRITES.includes(c?.cmd)) {
    const why = denied(safeDecode(req.headers.get("x-admin-key") || ""));
    if (why) return NextResponse.json({ ok: false, error: why }, { status: 401 });
  }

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

      case "tree": return ok({ tree: await tree() });

      case "list": {
        const prefix = segs(c.path).join("/");
        const items = flat(await tree()).filter((n) => !prefix || n.path.startsWith(prefix + "/"));
        return ok({ count: items.length, items: items.map((n) => ({ path: n.path, title: n.title })) });
      }

      case "mkdir": {
        const s = segs(c.path);
        if (!s.length) return bad('"mkdir" needs path');
        await store.mkdir(s.join("/"));
        return ok({ created: s.join("/") });
      }

      case "save": {
        const s = segs(c.path);
        if (s.length < 2) return bad('"save" needs path like "python/start_django" (language/name)');
        if (!c.title || !c.command) return bad('"save" needs title and command');
        const body: Data = { ...(c.task ? { task: String(c.task) } : {}), title: String(c.title), command: String(c.command), description: String(c.description ?? "") };
        await store.save(s.join("/"), body);
        return ok({ saved: `command/${s.join("/")}.json`, ...body });
      }

      case "get": {
        const p = segs(c.path).join("/");
        const { items } = await store.load();
        return Object.hasOwn(items, p) ? ok({ item: { path: p, ...items[p] } }) : bad("Not found: " + c.path);
      }

      case "search": {
        const q = String(c.q || "").toLowerCase();
        if (!q) return bad('"search" needs q');
        const { items } = await store.load();
        const hits = Object.entries(items)
          .filter(([p, d]) => (p + JSON.stringify(d)).toLowerCase().includes(q))
          .map(([p, d]) => ({ path: p, title: d.title, command: d.command }));
        return ok({ count: hits.length, items: hits });
      }

      case "delete": {
        const p = segs(c.path).join("/");
        if (!p) return bad('"delete" needs path');
        const what = await store.remove(p);
        return what ? ok({ deleted: what === "dir" ? p + "/" : p }) : bad("Not found or folder not empty: " + c.path);
      }

      default: return bad(`Unknown cmd "${c?.cmd}". Try {"cmd":"help"}`);
    }
  } catch (e: any) {
    return bad(e?.message || "Server error");
  }
}
