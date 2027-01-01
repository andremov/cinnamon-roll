import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

const native = vi.hoisted(() => ({
  isTauri: true,
  recordingStart: vi.fn(),
  recordingAppend: vi.fn(),
  recordingFinish: vi.fn(),
  recordingSave: vi.fn(),
  recordingRecover: vi.fn(),
}));
const tap = vi.hoisted(() => ({
  append: null as unknown as (pcm: Uint8Array<ArrayBuffer>) => Promise<boolean>,
  onCutShort: null as unknown as (error?: unknown) => void,
  stop: vi.fn(),
}));
vi.mock("../native", () => native);
vi.mock("../strudel/setup", () => ({ initAudio: async () => {} }));
vi.mock("../strudel/recorder", () => ({
  recordingSampleRate: () => 48_000,
  wavHeader: () => new Uint8Array(44),
  startRecording: async (append: typeof tap.append, onCutShort: typeof tap.onCutShort) => {
    Object.assign(tap, { append, onCutShort });
    return { stop: tap.stop };
  },
}));

import { useRecorder } from "./useRecorder";

const KEPT = "C:\\data\\recordings\\take.wav";
const log = vi.fn();
const logged = () => log.mock.calls.map(([message]) => message).join("\n");

beforeEach(() => {
  vi.resetAllMocks();
  native.isTauri = true;
  native.recordingStart.mockResolvedValue({ id: 7, path: KEPT });
  native.recordingAppend.mockResolvedValue(true);
  native.recordingFinish.mockResolvedValue(true);
  native.recordingRecover.mockResolvedValue([]);
  tap.stop.mockResolvedValue(undefined);
});

async function startedRecorder() {
  const { result } = renderHook(() => useRecorder(log));
  await act(() => result.current.toggle());
  expect(result.current.recording).toBe(true);
  expect(result.current.isRecording()).toBe(true);
  return result;
}

it("numbers the batches and saves the recording", async () => {
  native.recordingSave.mockResolvedValue("D:\\take.wav");
  const result = await startedRecorder();
  const pcm = new Uint8Array(4);
  await tap.append(pcm);
  await tap.append(pcm);
  expect(native.recordingAppend.mock.calls).toEqual([
    [7, 0, pcm],
    [7, 1, pcm],
  ]);
  await act(() => result.current.toggle());
  expect(tap.stop.mock.invocationCallOrder[0]).toBeLessThan(native.recordingFinish.mock.invocationCallOrder[0]);
  expect(logged()).toContain("Recording saved to D:\\take.wav");
  expect(result.current.recording).toBe(false);
  expect(result.current.isRecording()).toBe(false);
});

it("says where the recording is when the save dialog is cancelled", async () => {
  native.recordingSave.mockResolvedValue(null);
  const result = await startedRecorder();
  await act(() => result.current.toggle());
  expect(logged()).toContain(`kept in ${KEPT}`);
});

it("says where the recording is when it cannot be moved", async () => {
  native.recordingSave.mockRejectedValue("Could not save the recording: disk full");
  const result = await startedRecorder();
  await act(() => result.current.toggle());
  expect(log).toHaveBeenCalledWith(expect.stringMatching(/disk full.*kept in/), "error");
  expect(logged()).toContain(KEPT);
});

it("reports a write error, stops, and keeps what there is without asking", async () => {
  const result = await startedRecorder();
  await act(async () => tap.onCutShort("disk full"));
  expect(log).toHaveBeenCalledWith(expect.stringContaining("disk full"), "error");
  expect(logged()).toContain(KEPT);
  expect(native.recordingFinish).toHaveBeenCalledWith(7);
  expect(native.recordingSave).not.toHaveBeenCalled();
  expect(result.current.recording).toBe(false);
  expect(result.current.isRecording()).toBe(false);
});

it("can record again while the save dialog is open", async () => {
  let closeDialog = (_: null) => {};
  native.recordingSave.mockReturnValue(new Promise((resolve) => (closeDialog = resolve)));
  const result = await startedRecorder();
  await act(async () => void result.current.toggle());
  expect(result.current.recording).toBe(false);
  await act(() => result.current.toggle());
  await act(async () => closeDialog(null));
  expect(result.current.recording).toBe(true);
  expect(result.current.isRecording()).toBe(true);
});

it("ignores a second press while it is still starting", async () => {
  const { result } = renderHook(() => useRecorder(log));
  await act(async () => void (await Promise.all([result.current.toggle(), result.current.toggle()])));
  expect(native.recordingStart).toHaveBeenCalledTimes(1);
});

it("reports recordings that were cut short", async () => {
  native.recordingRecover.mockResolvedValue([{ path: KEPT, error: null }]);
  renderHook(() => useRecorder(log));
  await act(async () => {});
  expect(log).toHaveBeenCalledWith(expect.stringContaining(KEPT), "warning");
});

it("downloads the recording in a plain browser", async () => {
  native.isTauri = false;
  const createObjectURL = vi.fn((_: Blob) => "blob:take");
  Object.assign(URL, { createObjectURL, revokeObjectURL: () => {} });
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  const result = await startedRecorder();
  await tap.append(new Uint8Array(8));
  await act(() => result.current.toggle());
  expect(createObjectURL.mock.calls[0][0].size).toBe(52);
  expect(click).toHaveBeenCalled();
  expect(native.recordingStart).not.toHaveBeenCalled();
});
