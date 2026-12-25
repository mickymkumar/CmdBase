// Bundles command/**.json into lib/seed.json so the Netlify function ships with your commands.
import { promises as fs } from "fs";
import path from "path";

const out = { items: {}, dirs: [] };
async function walk(dir, rel) {
  for (const e of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const next = [...rel, e.name];
    if (e.isDirectory()) { out.dirs.push(next.join("/")); await walk(path.join(dir, e.name), next); }
    else if (e.name.endsWith(".json")) {
      const file = path.join(dir, e.name);
      try { out.items[next.join("/").slice(0, -5)] = JSON.parse(await fs.readFile(file, "utf8")); }
      catch (err) { throw new Error(`Bad JSON in ${file}: ${err.message}`); }
    }
  }
}
await walk("command", []);
await fs.mkdir("lib", { recursive: true });
await fs.writeFile("lib/seed.json", JSON.stringify(out, null, 2) + "\n");
console.log(`seed: ${Object.keys(out.items).length} commands`);
