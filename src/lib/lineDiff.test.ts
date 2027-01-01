import { expect, it } from "vitest";
import { diffLines, withoutDistantLines } from "./lineDiff";

it("marks the lines that were added and removed", () => {
  expect(diffLines("a\nb\nc", "a\nx\nc")).toEqual([
    { kind: "same", text: "a" },
    { kind: "removed", text: "b" },
    { kind: "added", text: "x" },
    { kind: "same", text: "c" },
  ]);
});

it("counts the unchanged lines it leaves out", () => {
  expect(withoutDistantLines(diffLines("a\nb\nc\nd", "a\nb\nc\nx"))).toEqual([
    { kind: "gap", count: 2 },
    { kind: "same", text: "c" },
    { kind: "removed", text: "d" },
    { kind: "added", text: "x" },
  ]);
});
