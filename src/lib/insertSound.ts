// Works out where a sound picked in the Sounds view goes in the code, and how
// it has to be written there (see components/Editor.tsx).
import { ensureSyntaxTree } from "@codemirror/language";
import type { EditorState, TransactionSpec } from "@codemirror/state";
import { soundExpression, soundName, type SoundCode } from "../strudel/sounds";

type SyntaxNode = NonNullable<ReturnType<typeof ensureSyntaxTree>>["topNode"];

/** The string that holds both ends of the selection between its quotes */
function stringAround(state: EditorState, from: number, to: number): SyntaxNode | null {
  const tree = ensureSyntaxTree(state, state.doc.length, 200);
  for (let node = tree?.resolveInner(from, -1) ?? null; node; node = node.parent) {
    if (node.name === "Interpolation") return null;
    if (node.name !== "String" && node.name !== "TemplateString") continue;
    const text = state.sliceDoc(node.from, node.to);
    // One that is still being typed has no quote at the end yet
    const closed = text.length > 1 && text.endsWith(text[0]);
    return from > node.from && to <= (closed ? node.to - 1 : node.to) ? node : null;
  }
  return null;
}

/** Whether a node is something like `pattern.bank` */
function isBankMember(state: EditorState, node: SyntaxNode | null | undefined): boolean {
  const property = node?.name === "MemberExpression" ? node.lastChild : null;
  return !!property && state.sliceDoc(property.from, property.to) === "bank";
}

/**
 * How .bank() applies to a string. In s("bd").bank("RolandTR808"), the first
 * one goes `with` a bank, and the second one `is` a bank.
 */
function bankRole(state: EditorState, string: SyntaxNode): "with" | "is" | null {
  if (string.parent?.name === "ArgList" && isBankMember(state, string.parent.parent?.firstChild)) return "is";
  for (let node = string.parent; node; node = node.parent) {
    if (isBankMember(state, node)) return "with";
    if (!["ArgList", "CallExpression", "MemberExpression"].includes(node.name)) return null;
  }
  return null;
}

/**
 * In a string, only the name goes in, apart from its neighbours. Anywhere else
 * it is a whole expression: at the cursor if one can start there, or on a line
 * of its own below.
 */
export function insertSound(state: EditorState, sound: SoundCode, n: number): TransactionSpec {
  let { from, to } = state.selection.main;
  let insert: string;
  let cursor: number;

  const string = stringAround(state, from, to);
  if (string) {
    const role = bankRole(state, string);
    const name = role === "is" && sound.machine ? sound.machine.bank : soundName(sound, n, role === "with");
    const before = state.sliceDoc(from - 1, from);
    const after = state.sliceDoc(to, to + 1);
    const lead = from === string.from + 1 || /[\s[(<{,|]/.test(before) ? "" : " ";
    const tail = /[\p{L}\d~[(<{]/u.test(after) ? " " : "";
    insert = lead + name + tail;
    cursor = from + lead.length + name.length;
  } else {
    insert = soundExpression(sound, n);
    cursor = from + insert.length;
    if (from === to) {
      const line = state.doc.lineAt(from);
      const before = line.text.slice(0, from - line.from).trimEnd();
      const after = line.text.slice(from - line.from).trimStart();
      const canStart = !before || (/[([{,:;=>?&|+]$/.test(before) && !/\/\/|^\s*\*/.test(before));
      if (!canStart) {
        from = to = line.to;
        cursor = from + 1 + insert.length;
        insert = `\n${insert}`;
      } else if (after && !/^[)\]},;.]/.test(after)) {
        // Something already stands where the expression goes
        insert += /[([,]$/.test(before) ? ", " : "\n";
      }
    }
  }
  return { changes: { from, to, insert }, selection: { anchor: cursor }, scrollIntoView: true, userEvent: "input" };
}
