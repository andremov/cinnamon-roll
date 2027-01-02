import "../test/webAudio";
import { getAudioContext, getSuperdoughAudioController } from "@strudel/webaudio";
import { expect, it } from "vitest";
import type { FakeNode } from "../test/webAudio";
import { getSpeakers, routeThroughVolume, setVolume, toggleMuted } from "./volume";

const speakers = () => getSpeakers() as unknown as FakeNode;
const lastGain = () => (speakers().gain.setTargetAtTime.mock.lastCall as unknown[] | undefined)?.[0];

it("sits between the output that is recorded and the speakers", () => {
  const master = getSuperdoughAudioController().output.destinationGain as FakeNode;
  routeThroughVolume();
  routeThroughVolume();
  expect(master.disconnect).toHaveBeenCalledExactlyOnceWith(getAudioContext().destination);
  expect(master.outputs.filter((node) => node === speakers())).toHaveLength(1);
  expect(speakers().outputs).toEqual([getAudioContext().destination]);
  setVolume(0.5);
  expect(lastGain()).toBe(0.25);
  expect(master.gain.setTargetAtTime).not.toHaveBeenCalled();
});

it("mutes, and goes back to the volume from before", () => {
  setVolume(0.5);
  toggleMuted();
  expect(lastGain()).toBe(0);
  expect(localStorage.getItem("strudel-desktop.volume")).toBe("0.5");
  toggleMuted();
  expect(lastGain()).toBe(0.25);
  toggleMuted();
  setVolume(1);
  expect(lastGain()).toBe(1);
});

it("is never stuck at zero", () => {
  setVolume(0);
  toggleMuted();
  expect(lastGain()).toBe(1);
});
