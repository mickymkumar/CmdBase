import { promises as fs } from "fs";
import path from "path";
import { getStore } from "@netlify/blobs";
import seed from "./seed.json";

export type Data = { task?: string; title?: string; command?: string; description?: string };
export type Snapshot = { items: Record<string, Data>; dirs: string[] };
export interface Store {
  load(): Promise<Snapshot>;
  save(p: string, data: Data): Promise<void>;
  mkdir(p: string): Promise<void>;
  remove(p: string): Promise<"file" | "dir" | null>;
}

export const onNetlify = !!(process.env.NETLIFY_BLOBS_CONTEXT || process.env.NETLIFY);
const parents = (p: string) => p.split("/").slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join("/"));

// Local / VPS / Docker: plain files in command/
const ROOT = path.join(process.cwd(), "command");
const files: Store = {
  async load() {
    const snap: Snapshot = { items: {}, dirs: [] };
    const walk = async (rel: string[]) => {
      const ents = await fs.readdir(path.join(ROOT, ...rel), { withFileTypes: true }).catch(() => []);
      for (const e of ents) {
        const next = [...rel, e.name];
        if (e.isDirectory()) { snap.dirs.push(next.join("/")); await walk(next); }
        else if (e.name.endsWith(".json")) {
          try { snap.items[next.join("/").slice(0, -5)] = JSON.parse(await fs.readFile(path.join(ROOT, ...next), "utf8")); } catch {}
        }
      }
    };
    await walk([]);
    return snap;
  },
  async save(p, data) {
    const file = path.join(ROOT, p) + ".json";
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, JSON.stringify(data, null, 2) + "\n");
  },
  async mkdir(p) { await fs.mkdir(path.join(ROOT, p), { recursive: true }); },
  async remove(p) {
    try { await fs.unlink(path.join(ROOT, p) + ".json"); return "file"; } catch {}
    try { await fs.rmdir(path.join(ROOT, p)); return "dir"; } catch { return null; }
  },
};

// Netlify: the functions' disk is read-only, so changes live in Netlify Blobs, layered over the seed.
// Keys: "i:<path>" = command (or deletion marker), "d:<path>" = folder (or deletion marker), with "/" written as "~".
type Entry = Data & { deleted?: boolean };
const base = seed as unknown as Snapshot;
const keyOf = (kind: "i" | "d", p: string) => kind + ":" + p.replaceAll("/", "~");
const db = () => getStore({ name: "cmdbase", consistency: "strong" });

const blobs: Store = {
  async load() {
    const store = db();
    const items: Record<string, Data> = { ...base.items };
    const dirs = new Set(base.dirs);
    const { blobs: list } = await store.list();
    const entries = await Promise.all(list.map(async (b) => [b.key, (await store.get(b.key, { type: "json" })) as Entry | null] as const));
    for (const [key, v] of entries) {
      if (!v) continue;
      const p = key.slice(2).replaceAll("~", "/");
      if (key.startsWith("d:")) v.deleted ? dirs.delete(p) : dirs.add(p);
      else if (v.deleted) delete items[p];
      else items[p] = v;
    }
    // every command's parent folders exist
    for (const p of Object.keys(items)) parents(p).forEach((d) => dirs.add(d));
    return { items, dirs: [...dirs] };
  },
  async save(p, data) {
    const store = db();
    await Promise.all(parents(p).map((d) => store.setJSON(keyOf("d", d), {})));
    await store.setJSON(keyOf("i", p), data);
  },
  async mkdir(p) {
    const store = db();
    await Promise.all([...parents(p), p].map((d) => store.setJSON(keyOf("d", d), {})));
  },
  async remove(p) {
    const { items, dirs } = await this.load();
    if (Object.hasOwn(items, p)) { await db().setJSON(keyOf("i", p), { deleted: true }); return "file"; }
    const used = [...Object.keys(items), ...dirs].some((k) => k.startsWith(p + "/"));
    if (dirs.includes(p) && !used) { await db().setJSON(keyOf("d", p), { deleted: true }); return "dir"; }
    return null;
  },
};

export const store: Store = onNetlify ? blobs : files;
