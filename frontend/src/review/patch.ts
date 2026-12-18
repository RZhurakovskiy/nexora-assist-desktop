import { diffChars } from "diff";

export type ReviewFile = {
  path: string;
  local?: boolean;
  patch: string;
  version?: string;
  note?: string;
};
export type Change = ReviewFile & {
  plus: number;
  minus: number;
  hunks: string[];
};
export type Line = {
  text: string;
  left?: number;
  right?: number;
  kind: string;
  marks?: number[][];
};
export type Pair = [Line?, Line?];

export function summarize(f: ReviewFile): Change {
  const hunks = f.patch.split(/^@@ /m).slice(1);
  let plus = 0,
    minus = 0;
  for (const h of hunks) {
    plus += h.match(/\n\+/g)?.length ?? 0;
    minus += h.match(/\n-/g)?.length ?? 0;
  }
  return { ...f, hunks, plus, minus };
}
export function fromAnswer(
  diff: string | undefined,
  actions: string[],
  folder = "",
) {
  const files = new Map<string, ReviewFile>();
  function add(path: string, patch: string) {
    path = path.replaceAll("\\", "/").replace(/^\.\//, "");
    const base = folder.replaceAll("\\", "/") + "/";
    if (folder && path.startsWith(base)) path = path.slice(base.length);
    const prior = files.get(path);
    files.set(path, {
      path,
      patch: prior ? prior.patch + "\n" + patch : patch,
    });
  }
  if (diff) {
    for (const chunk of diff.split(/^(?=diff --git )/m).filter(Boolean)) {
      const name =
        chunk.match(/^\+\+\+ b\/([^\t\n]+)/m)?.[1] ??
        chunk.match(/^--- a\/([^\t\n]+)/m)?.[1] ??
        chunk.match(/^diff --git a\/.* b\/(.*)/)?.[1];
      if (name) add(name, chunk);
    }
  }
  if (!files.size && diff !== "") {
    for (const action of actions) {
      if (action.startsWith("Команда · ")) continue;
      const i = action.indexOf("\n");
      if (i > 0) add(action.slice(0, i), action.slice(i + 1));
    }
  }
  return [...files.values()].map(summarize);
}

function mark(before: Line, after: Line) {
  if (before.text.length + after.text.length > 1500) return;
  const edits = diffChars(before.text, after.text, { maxEditLength: 100 });
  if (!edits) return;
  let i = 0,
    j = 0;
  before.marks = [];
  after.marks = [];
  for (const e of edits) {
    const n = e.value.length;
    if (e.added) after.marks.push([j, j + n]);
    if (e.removed) before.marks.push([i, i + n]);
    if (!e.added) i += n;
    if (!e.removed) j += n;
  }
}

export function linesOf(hunk: string, split: boolean) {
  const [title, ...lines] = hunk.split("\n");
  const start = title.match(/^-(\d+)(?:,\d+)? \+(\d+)/);
  let left = Number(start?.[1] ?? 1),
    right = Number(start?.[2] ?? 1);
  const pairs: Pair[] = [];
  let removed: Line[] = [],
    added: Line[] = [];
  function flush() {
    for (let n = 0; n < Math.max(removed.length, added.length); n++) {
      const a = removed[n],
        b = added[n];
      if (a && b) mark(a, b);
      if (split) pairs.push([a, b]);
    }
    if (!split) {
      for (const line of removed) pairs.push([line]);
      for (const line of added) pairs.push([line]);
    }
    removed = [];
    added = [];
  }
  for (const raw of lines) {
    const text = raw.slice(1).replace(/\r$/, "");
    if (raw.startsWith("-")) removed.push({ left: left++, kind: "del", text });
    else if (raw.startsWith("+"))
      added.push({ right: right++, kind: "add", text });
    else if (raw.startsWith(" ")) {
      flush();
      const line = { kind: "", text, left: left++, right: right++ };
      pairs.push(split ? [line, line] : [line]);
    }
  }
  flush();
  return pairs;
}
