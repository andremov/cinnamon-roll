// Compares two versions of a pattern line by line, for showing what an edit changed.

export interface DiffLine {
  kind: "same" | "added" | "removed";
  text: string;
}
/** Unchanged lines that are left out */
export interface DiffGap {
  kind: "gap";
  count: number;
}

/** Past this many comparisons the changed part is shown as replaced as a whole */
const MAX_COMPARISONS = 1_000_000;

export function diffLines(before: string, after: string): DiffLine[] {
  const a = before.split("\n");
  const b = after.split("\n");
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;

  const line = (kind: DiffLine["kind"]) => (text: string) => ({ kind, text });
  return [
    ...a.slice(0, start).map(line("same")),
    ...diffMiddle(a.slice(start, a.length - end), b.slice(start, b.length - end)),
    ...a.slice(a.length - end).map(line("same")),
  ];
}

function diffMiddle(a: string[], b: string[]): DiffLine[] {
  if (a.length * b.length > MAX_COMPARISONS) {
    return [
      ...a.map((text) => ({ kind: "removed" as const, text })),
      ...b.map((text) => ({ kind: "added" as const, text })),
    ];
  }
  // common[i][j]: how many lines a[i..] and b[j..] have in common, in order
  const common = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      common[i][j] = a[i] === b[j] ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1]);
    }
  }
  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      lines.push({ kind: "same", text: a[i++] });
      j++;
    } else if (i < a.length && (j === b.length || common[i + 1][j] >= common[i][j + 1])) {
      lines.push({ kind: "removed", text: a[i++] });
    } else {
      lines.push({ kind: "added", text: b[j++] });
    }
  }
  return lines;
}

/** Leaves out unchanged lines further than `context` lines from a change */
export function withoutDistantLines(lines: DiffLine[], context = 1): (DiffLine | DiffGap)[] {
  const near = new Set<number>();
  lines.forEach((line, index) => {
    if (line.kind === "same") return;
    for (let i = index - context; i <= index + context; i++) near.add(i);
  });
  const rows: (DiffLine | DiffGap)[] = [];
  lines.forEach((line, index) => {
    if (near.has(index)) return rows.push(line);
    const last = rows[rows.length - 1];
    if (last?.kind === "gap") last.count++;
    else rows.push({ kind: "gap", count: 1 });
  });
  return rows;
}
