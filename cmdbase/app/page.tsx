
"use client";

import { useEffect, useRef, useState } from "react";

type Chip = {
  label: string;
  cmd: object;
  dim?: boolean;
};

type Card = {
  path: string;
  title: string;
  command: string;
  description: string;
};

type Line = {
  kind: "in" | "out" | "err";
  text?: string;
  chips?: Chip[];
  cards?: Card[];
  dir?: string;
};

type TNode = {
  name: string;
  type: "dir" | "file";
  path: string;
  title?: string;
  children?: TNode[];
};

const KEY = "cmdbase-admin-key";

const getKey = () => {
  try {
    return localStorage.getItem(KEY) || "";
  } catch {
    return "";
  }
};

const run = async (body: object) => {
  try {
    const r = await fetch("/api/exec", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-admin-key": encodeURIComponent(getKey()),
      },
      body: JSON.stringify(body),
    });

    return await r.json();
  } catch {
    return {
      ok: false,
      error: "Could not reach the server. Try again.",
    };
  }
};

// Language colours
const HUES: Record<string, number> = {
  python: 215,
  javascript: 42,
  bash: 145,
  go: 190,
  rust: 18,
};

const hue = (l: string) =>
  ({
    "--h":
      HUES[l] ??
      [...l].reduce(
        (a, c) => (a * 31 + c.charCodeAt(0)) % 360,
        7
      ),
  }) as React.CSSProperties;

// Normalize names and paths.
// Remove JSON extensions for matching purposes only.
const norm = (t: string) =>
  t
    .toLowerCase()
    .replace(/\.json$/i, "")
    .replace(/[\s_\-\/]+/g, " ")
    .trim();

function CommandCard({ c }: { c: Card }) {
  const [state, setState] = useState("Copy");

  const lang = c.path.split("/")[0];

  const doCopy = async () => {
    try {
      await navigator.clipboard.writeText(c.command);
      setState("Copied");
    } catch {
      setState("Select and copy by hand");
    }

    setTimeout(() => setState("Copy"), 1600);
  };

  return (
    <article className="card" style={hue(lang)}>
      <header>
        <b>{c.title}</b>
        <span>{lang}</span>
      </header>

      <div className="code">
        <pre>{c.command}</pre>
        <button onClick={doCopy} aria-live="polite">
          {state}
        </button>
      </div>

      {c.description && <p>{c.description}</p>}
    </article>
  );
}

// Folder helpers
const ordered = (n: TNode[]) =>
  [...n].sort(
    (a, b) =>
      Number(a.type === "file") -
        Number(b.type === "file") ||
      a.name.localeCompare(b.name)
  );

const every = (n: TNode[]): TNode[] =>
  n.flatMap((x) => [x, ...every(x.children || [])]);

const childrenOf = (tree: TNode[], dir: string) =>
  dir
    ? every(tree).find(
        (n) => n.type === "dir" && n.path === dir
      )?.children
    : tree;

const parentOf = (p: string) =>
  p.split("/").slice(0, -1).join("/");

const nameOf = (n: TNode) =>
  n.type === "file" ? n.title || n.name : n.name;

type Pick = (n: TNode) => void;

// Sidebar folder tree
function Branch({
  n,
  pick,
  current,
}: {
  n: TNode;
  pick: Pick;
  current: string;
}) {
  const [open, setOpen] = useState(true);

  const here = current === n.path ? " here" : "";

  if (n.type === "file") {
    return (
      <button className="item" onClick={() => pick(n)}>
        {nameOf(n)}
      </button>
    );
  }

  return (
    <div
      className="dir"
      style={n.path.includes("/") ? undefined : hue(n.path)}
    >
      <div className={"row" + here}>
        <button
          className="twist"
          aria-label={(open ? "Collapse " : "Expand ") + n.name}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? "▾" : "▸"}
        </button>

        <button
          className="name"
          onClick={() => {
            setOpen(true);
            pick(n);
          }}
        >
          {n.name}
        </button>
      </div>

      {open && (
        <div className="kids">
          {ordered(n.children || []).map((c) => (
            <Branch
              key={c.type + c.path}
              n={c}
              pick={pick}
              current={current}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// Folder options
function Options({
  tree,
  dir,
  pick,
  go,
}: {
  tree: TNode[];
  dir: string;
  pick: Pick;
  go: (d: string) => void;
}) {
  const kids = childrenOf(tree, dir);

  if (!kids) {
    return <div>This folder no longer exists.</div>;
  }

  return (
    <div className="chips">
      {ordered(kids).map((n) => (
        <button
          key={n.type + n.path}
          className={"chip " + n.type}
          style={hue(n.path.split("/")[0])}
          onClick={() => pick(n)}
        >
          {nameOf(n)}
        </button>
      ))}

      {!kids.length && <span>This folder is empty.</span>}

      {dir && (
        <button
          className="chip dim"
          onClick={() => go(parentOf(dir))}
        >
          ← back
        </button>
      )}
    </div>
  );
}

// Server response formatter
function toLine(r: any): Line {
  if (r.item) {
    return {
      kind: "out",
      cards: [r.item],
    };
  }

  if (r.type === "show") {
    return {
      kind: "out",
      cards: r.items,
    };
  }

  return {
    kind: "out",
    text: JSON.stringify(r, null, 2),
  };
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

  const [current, setCurrent] = useState("");

  const add = (l: Line) =>
    setLines((p) => [...p, l]);

  // Refresh folder tree
  const refreshTree = async (): Promise<TNode[] | null> => {
    const r = await run({ cmd: "tree" });

    if (!r.ok) {
      add({
        kind: "err",
        text: r.error,
      });
      return null;
    }

    setTree(r.tree);
    return r.tree;
  };

  // Navigate folders
  const go = async (dir: string, label?: string) => {
    if (label) {
      add({
        kind: "in",
        text: label,
      });
    }

    if (!(await refreshTree())) return;

    setCurrent(dir);

    add({
      kind: "out",
      text: dir
        ? dir.split("/").join(" › ")
        : "Choose a folder:",
      dir,
    });
  };

  // Open command file
  const openFile = async (
    path: string,
    label?: string
  ) => {
    if (label) {
      add({
        kind: "in",
        text: label,
      });
    }

    // Always send the real filename, including .json
    const r = await run({
      cmd: "get",
      path,
    });

    if (!r.ok) {
      add({
        kind: "err",
        text: r.error,
      });
    } else {
      setCurrent(parentOf(path));
      add(toLine(r));
    }

    refreshTree();
  };

  const pick: Pick = (n) => {
    setOpen(false);

    if (n.type === "dir") {
      go(n.path, n.name);
    } else {
      openFile(n.path, nameOf(n));
    }
  };

  // Raw JSON commands
  const send = async (cmd: any) => {
    if (cmd.cmd === "clear") {
      return setLines([]);
    }

    if (
      cmd.cmd === "languages" ||
      cmd.cmd === "start"
    ) {
      return go("", JSON.stringify(cmd));
    }

    add({
      kind: "in",
      text: JSON.stringify(cmd),
    });

    const r = await run(cmd);

    add(
      r.ok
        ? toLine(r)
        : {
            kind: "err",
            text: r.error,
          }
    );

    refreshTree();
  };

  // Search folder and command names
  const ask = async (text: string) => {
    add({
      kind: "in",
      text,
    });

    const q = norm(text);

    if (
      ["start", "home", "reset", "restart"].includes(q)
    ) {
      return go("");
    }

    if (q === "back") {
      return go(parentOf(current));
    }

    const t = await refreshTree();

    if (!t) return;

    const all = every(t);

    // Search current folder first
    const near = all.filter(
      (n) =>
        !current ||
        n.path.startsWith(current + "/")
    );

    const match = (list: TNode[]) => {
      // Exact filename, title or path match
      const exact = list.filter((n) =>
        [n.name, nameOf(n), n.path].some(
          (v) => norm(v) === q
        )
      );

      if (exact.length) {
        return exact;
      }

      // Partial matching
      const words = q.split(" ");

      return list.filter((n) => {
        const searchable = norm(
          `${n.path} ${nameOf(n)}`
        );

        const nameSearchable = norm(
          `${n.name} ${nameOf(n)}`
        );

        return (
          words.every((w) => searchable.includes(w)) &&
          words.some((w) => nameSearchable.includes(w))
        );
      });
    };

    let found = match(near);

    // Search entire tree if current folder has no match
    if (!found.length) {
      found = match(all);
    }

    // Backend search fallback
    if (!found.length) {
      const r = await run({
        cmd: "search",
        q: text,
      });

      if (r.ok) {
        found = all.filter(
          (n) =>
            n.type === "file" &&
            r.items.some(
              (i: any) => i.path === n.path
            )
        );
      }
    }

    if (!found.length) {
      return add({
        kind: "err",
        text: `Nothing matches "${text}". Type a folder or command name, or "start".`,
      });
    }

    // Automatically open one match
    if (found.length === 1) {
      const item = found[0];

      return item.type === "dir"
        ? go(item.path)
        : openFile(item.path);
    }

    // Multiple matches
    add({
      kind: "out",
      text: "More than one match:",
      chips: found.map((n) => ({
        label: n.path.split("/").join(" › "),
        cmd: n,
      })),
    });
  };

  // Initial load
  useEffect(() => {
    if (booted.current) return;

    booted.current = true;

    add({
      kind: "out",
      text:
        'Pick a folder, or type a folder or command name, such as "python print value". You can also type back, start, clear, login <key>, or JSON like {"cmd":"help"}.',
    });

    go("");
  }, []);

  // Auto-scroll
  useEffect(() => {
    end.current?.scrollIntoView({
      behavior: "smooth",
    });
  }, [lines]);

  // Submit input
  const submit = async () => {
    const text = input.trim();

    if (!text) return;

    setInput("");

    // Admin login/logout
    const login = text.match(/^login\s+(.+)$/i);

    if (login || /^logout$/i.test(text)) {
      try {
        login
          ? localStorage.setItem(KEY, login[1])
          : localStorage.removeItem(KEY);

        add({
          kind: "out",
          text: login
            ? "Admin key stored in this browser. It is checked when you save or delete."
            : "Admin key removed.",
        });
      } catch {
        add({
          kind: "err",
          text:
            "This browser is blocking storage, so the key could not be kept.",
        });
      }

      return;
    }

    hist.current.push(text);
    pos.current = hist.current.length;

    // JSON command or plain text
    let cmd: any = null;

    try {
      const j = JSON.parse(text);

      if (j && typeof j === "object" && j.cmd) {
        cmd = j;
      }
    } catch {}

    if (cmd) {
      return send(cmd);
    }

    if (text.toLowerCase() === "clear") {
      return setLines([]);
    }

    if (text.startsWith("{")) {
      add({
        kind: "in",
        text,
      });

      return add({
        kind: "err",
        text: "That looks like JSON but isn't valid.",
      });
    }

    ask(text);
  };

  // Keyboard shortcuts
  const onKey = (
    e: React.KeyboardEvent<HTMLTextAreaElement>
  ) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submit();
    } else if (
      e.key === "ArrowUp" &&
      !input.includes("\n")
    ) {
      e.preventDefault();

      pos.current = Math.max(
        0,
        pos.current - 1
      );

      setInput(hist.current[pos.current] ?? "");
    } else if (
      e.key === "ArrowDown" &&
      !input.includes("\n")
    ) {
      e.preventDefault();

      pos.current = Math.min(
        hist.current.length,
        pos.current + 1
      );

      setInput(hist.current[pos.current] ?? "");
    }
  };

  return (
    <div className="app">
      <aside className={"side" + (open ? " open" : "")}>
        <h1>CmdBase</h1>

        {tree.length === 0 && (
          <p className="empty">
            No commands yet. Add one with "save".
          </p>
        )}

        {ordered(tree).map((n) => (
          <Branch
            key={n.type + n.path}
            n={n}
            pick={pick}
            current={current}
          />
        ))}
      </aside>

      {open && (
        <div
          className="scrim"
          onClick={() => setOpen(false)}
        />
      )}

      <main className="main">
        <div className="bar">
          <button
            onClick={() => setOpen(!open)}
            aria-expanded={open}
          >
            ☰ Folders
          </button>

          <b>CmdBase</b>
        </div>

        <div className="log">
          {lines.map((l, i) => (
            <div key={i} className={l.kind}>
              {l.text}

              {l.cards?.map((c) => (
                <CommandCard
                  key={c.path}
                  c={c}
                />
              ))}

              {l.dir !== undefined && (
                <Options
                  tree={tree}
                  dir={l.dir}
                  pick={pick}
                  go={(d) => go(d, "back")}
                />
              )}

              {l.chips && (
                <div className="chips">
                  {l.chips.map((c) => {
                    const n = c.cmd as TNode;

                    return (
                      <button
                        key={n.type + n.path}
                        className={"chip " + n.type}
                        style={hue(
                          n.path.split("/")[0]
                        )}
                        onClick={() => pick(n)}
                      >
                        {c.label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ))}

          <div ref={end} />
        </div>

        <div className="form">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKey}
            aria-label="Command"
            placeholder="What do you need?"
            rows={1}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
          />

          <button onClick={submit}>
            Run
          </button>
        </div>
      </main>
    </div>
  );
}
