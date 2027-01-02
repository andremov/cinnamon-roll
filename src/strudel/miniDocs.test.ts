import "../test/webAudio";
import { javascript } from "@codemirror/lang-javascript";
import { EditorState } from "@codemirror/state";
import { mini } from "@strudel/mini";
import { expect, it } from "vitest";
import { SYMBOL_DOCS, describeSymbol, symbolAt, symbolIn } from "./miniDocs";

/** What a pattern string plays in some cycles: value, start and end */
const play = (code: string, cycles = 1): [unknown, number, number][] =>
  mini(code)
    .queryArc(0, cycles)
    .filter((hap: any) => hap.hasOnset())
    .map((hap: any) => [hap.value, Number(hap.whole.begin), Number(hap.whole.end)])
    .sort((a: any, b: any) => a[1] - b[1]);
const values = (code: string, cycles = 1) => play(code, cycles).map(([value]) => value);

it("has examples that Strudel can play", () => {
  for (const { examples } of SYMBOL_DOCS) {
    for (const [code] of examples) expect(values(code, 8), code).not.toEqual([]);
  }
});

it("says what Strudel does", () => {
  expect(play("bd - sd -")).toEqual(play("bd ~ sd ~"));
  expect(play("bd ~ sd ~")).toEqual([["bd", 0, 0.25], ["sd", 0.5, 0.75]]);
  expect(play("bd [hh hh]")).toEqual([["bd", 0, 0.5], ["hh", 0.5, 0.75], ["hh", 0.75, 1]]);
  expect(play("<c e g>", 3)).toEqual([["c", 0, 1], ["e", 1, 2], ["g", 2, 3]]);
  expect(values("<c e g>*2")).toEqual(["c", "e"]);
  expect(play("{bd sd, hh hh cp}", 3).filter(([value]) => value === "cp").map(([, from]) => from)).toEqual([1, 2.5]);
  expect(play("bd(3,8)").map(([, from]) => from * 8)).toEqual([0, 3, 6]);
  expect(play("bd(3,8,2)").map(([, from]) => from * 8)).toEqual([0, 2, 5]);
  expect(values("hh*8")).toHaveLength(8);
  expect(play("[c e g b]/2", 2).map(([, from]) => from)).toEqual([0, 0.5, 1, 1.5]);
  expect(play("bd!3 sd")).toEqual(play("bd bd bd sd"));
  expect(play("bd! sd")).toEqual(play("bd bd sd"));
  expect(play("c@3 e")).toEqual([["c", 0, 0.75], ["e", 0.75, 1]]);
  expect(play("c _ _ e")).toEqual(play("c@3 e"));
  expect(values("hh*8?", 100).length / 800).toBeCloseTo(0.5, 1);
  expect(values("hh*8?0.2", 100).length / 800).toBeCloseTo(0.8, 1);
  expect(values("hh:2")).toEqual([["hh", 2]]);
  expect(values("bd sd, hh*4").sort()).toEqual(["bd", "hh", "hh", "hh", "hh", "sd"]);
  const perCycle = Array.from({ length: 20 }, (_, i) => play("bd*2 | sd*4", 20).filter(([, from]) => Math.floor(from) === i));
  expect(new Set(perCycle.map((haps) => haps.map(([value]) => value).join()))).toEqual(new Set(["bd,bd", "sd,sd,sd,sd"]));
  expect(values("{c e g}%4", 2)).toEqual(["c", "e", "g", "c", "e", "g", "c", "e"]);
  expect(play("bd sd . hh hh hh")).toEqual(play("[bd sd] [hh hh hh]"));
  expect(play("0 .. 3")).toEqual(play("[0 1 2 3]"));
});

it("finds the symbol at a character", () => {
  const at = (pattern: string, marked: string) => symbolIn(pattern, pattern.indexOf(marked))?.doc.symbol;
  expect(at("bd*2 sd", "*")).toBe("*");
  expect(at("bd*2 sd", "2")).toBe("*");
  expect(at("bd*2 sd", "sd")).toBeUndefined();
  expect(at("[bd, sd](3,8)", ", ")).toBe(",");
  expect(at("[bd, sd](3,8)", ",8")).toBe("( , )");
  expect(at("bd(<3 5>,8)", "<")).toBe("< >");
  expect(at("bd(<3 5>,8)", ",")).toBe("( , )");
  expect(at("0 .. 3", "..")).toBe("..");
  expect(at("bd . sd", ".")).toBe(".");
  // Part of a name or a number
  for (const [pattern, marked] of [["tr_bd", "_"], ["-3 2", "-"], ["0.5 1", "."]]) expect(at(pattern, marked)).toBeUndefined();
});

it("only looks in strings that are patterns", () => {
  const symbol = (code: string) => {
    const state = EditorState.create({ doc: code, extensions: javascript() });
    const pos = code.search(/[*:]/);
    const found = symbolAt(state, pos, 1);
    expect(symbolAt(state, pos + 1, -1)).toEqual(found);
    return found && code.slice(found.from, found.to);
  };
  expect(symbol('s("bd*2")')).toBe("*2");
  expect(symbol("s(`bd*2\n  sd`)")).toBe("*2");
  expect(symbol("s('bd*2')")).toBeNull();
  expect(symbol("2 * 3")).toBeNull();
  expect(symbol('// "bd*2"')).toBeNull();
  expect(symbol('log("2 * (3!")')).toBeNull();
  expect(symbol('samples("github:someone/sounds")')).toBeNull();
});

it("describes a symbol with its examples", () => {
  const text = describeSymbol(SYMBOL_DOCS.find((doc) => doc.symbol === "!")!).textContent;
  expect(text).toContain("Repeat");
  expect(text).toContain('"bd!3 sd"');
});
