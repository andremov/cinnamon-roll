// `.osc()` for patterns, sent as UDP by the Rust side. Upstream Strudel needs
// a separate WebSocket bridge process for this; the desktop app does not.
//
// The message layout follows @strudel/osc (AGPL-3.0, Strudel contributors) so
// SuperDirt and other receivers see the same data as from the web REPL.
import { register, parseNumeral, isNote, noteToMidi, logger } from "@strudel/core";
import { ensureMinimalOutput, getClockBridge } from "@strudel/webaudio";
import { isTauri, sendOsc } from "../native";

const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_PORT = 57120; // SuperDirt

function controlsFromHap(hap: any, cps: number): Record<string, any> {
  hap.ensureObjectValue();
  const cycle = hap.wholeOrPart().begin.valueOf();
  const delta = hap.duration.valueOf() / cps;
  const controls: Record<string, any> = { cps, cycle, delta, ...hap.value };
  if (controls.n) controls.n = parseNumeral(controls.n);
  if (typeof controls.note !== "undefined") {
    controls.midinote = isNote(controls.note)
      ? noteToMidi(controls.note, controls.octave || 3)
      : parseNumeral(controls.note);
  }
  if (controls.roomsize) controls.size = parseNumeral(controls.roomsize);
  // SuperDirt adjusts speed for tempo itself, so undo Strudel's adjustment
  if (controls.unit === "c" && controls.speed != null) controls.speed = controls.speed / cps;
  if (controls.channels !== undefined) controls.channels = JSON.stringify(controls.channels);
  delete controls.oschost;
  delete controls.oscport;
  return controls;
}

function oscOutput(hap: any, targetTime: number, cps = 1) {
  const performanceMs = getClockBridge().getPerformanceTime(targetTime);
  if (!performanceMs) return; // audio clock not running yet

  const args = Object.entries(controlsFromHap(hap, cps))
    .filter(([, value]) => ["string", "number", "boolean"].includes(typeof value))
    .flat() as Array<string | number | boolean>;

  sendOsc({
    host: hap.value.oschost ?? DEFAULT_HOST,
    port: Number(hap.value.oscport ?? DEFAULT_PORT),
    address: "/dirt/play",
    args,
    timestampMs: performance.timeOrigin + performanceMs,
  }).catch((err) => logger(`[osc] ${err}`, "error"));
}

/** Returns the functions to expose to pattern code */
export function createOscScope(): Record<string, unknown> {
  if (!isTauri) return {};
  const osc = register("osc", (pat: any) => {
    ensureMinimalOutput();
    return pat.onSchedule(oscOutput);
  });
  return { osc };
}
