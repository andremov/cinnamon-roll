import { expect, test } from "vitest";
import { toEditorLines, toFileLines } from "./lineEndings";

test("reads any line endings as the editor does", () => {
  expect(toEditorLines("a\r\nb\rc\nd")).toBe("a\nb\nc\nd");
});

test("writes with the line endings the file already has", () => {
  expect(toFileLines("a\nb", "x\r\ny")).toBe("a\r\nb");
  expect(toFileLines("a\nb", "x\ny")).toBe("a\nb");
  expect(toFileLines("a\nb", "x")).toBe("a\nb");
  expect(toFileLines("a\nb", null)).toBe("a\nb");
});
