import "../test/webAudio";
import { javascript } from "@codemirror/lang-javascript";
import { EditorState } from "@codemirror/state";
import { expect, it } from "vitest";
import { describeFunction, nameAt } from "./functionDocs";

it("finds what Strudel's documentation says about a function", () => {
  const text = describeFunction("lpf")?.textContent;
  expect(text).toContain("cutoff frequency");
  expect(text).toContain("frequency");
  expect(describeFunction("cutoff")?.textContent).toContain("lpf");
  expect(describeFunction("_punchcard")).not.toBeNull();
});

it("has nothing to say about other names, or entries Strudel cannot show", () => {
  for (const name of ["myBassline", "constructor", "_", "euclidLegato"]) expect(describeFunction(name)).toBeNull();
});

it("looks at names in the code, not at words in strings or comments", () => {
  const code = 'const fast = 1 // slow\ns("sine").lpf(sine.range(1, 2))';
  const state = EditorState.create({ doc: code, extensions: javascript() });
  const at = (pos: number) => nameAt(state, pos, 1)?.text;
  expect(at(code.indexOf("s("))).toBe("s");
  expect(at(code.indexOf("lpf") + 1)).toBe("lpf");
  expect(at(code.indexOf("sine.range") + 1)).toBe("sine");
  expect(at(code.indexOf('sine"') + 1)).toBeUndefined();
  expect(at(code.indexOf("slow") + 1)).toBeUndefined();
  expect(at(code.indexOf("fast") + 1)).toBeUndefined();
});
