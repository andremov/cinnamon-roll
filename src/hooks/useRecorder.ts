// The record button: starts and stops a recording, and sees to where it ends up.
// In the app the audio goes to a file in the app's recordings folder as it is
// made, so neither a crash nor cancelling the save dialog loses it. In a plain
// browser it is kept in memory and downloaded.
import { useCallback, useEffect, useRef, useState } from "react";
import type { LogEntry } from "../components/Console";
import { isTauri, recordingAppend, recordingFinish, recordingRecover, recordingSave, recordingStart } from "../native";
import { recordingSampleRate, startRecording, wavHeader, type Recording } from "../strudel/recorder";
import { initAudio } from "../strudel/setup";

type Log = (message: string, type?: LogEntry["type"]) => void;

/** Where the audio of one recording goes */
interface Take {
  append(pcm: Uint8Array<ArrayBuffer>): Promise<boolean>;
  /** Closes the take. Returns false if there was nothing in it. */
  finish(): Promise<boolean>;
  /** Gives the person the finished take. `ask` is false if they did not stop it themselves. */
  deliver(ask: boolean): Promise<void>;
}

async function fileTake(sampleRate: number, log: Log): Promise<Take> {
  const { id, path } = await recordingStart(sampleRate);
  let batch = 0;
  return {
    append: (pcm) => recordingAppend(id, batch++, pcm),
    finish: () => recordingFinish(id),
    async deliver(ask) {
      // A dialog nobody asked for would get in the way of playing
      if (!ask) return log(`The recording up to then is in ${path}`, "warning");
      try {
        const saved = await recordingSave(id);
        log(saved ? `Recording saved to ${saved}` : `Recording not saved elsewhere. It is kept in ${path}`);
      } catch (err) {
        log(`${err}. The recording is kept in ${path}`, "error");
      }
    },
  };
}

function memoryTake(sampleRate: number, log: Log): Take {
  const batches: Uint8Array<ArrayBuffer>[] = [];
  let bytes = 0;
  return {
    async append(pcm) {
      batches.push(pcm);
      bytes += pcm.length;
      return true;
    },
    finish: async () => bytes > 0,
    async deliver() {
      const name = `strudel-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.wav`;
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([wavHeader(bytes, sampleRate), ...batches], { type: "audio/wav" }));
      link.download = name;
      link.click();
      URL.revokeObjectURL(link.href);
      log(`Recording downloaded as ${name}`);
    },
  };
}

export function useRecorder(log: Log) {
  const [recording, setRecording] = useState(false);
  /** Set from the click that starts a recording until its audio is all written */
  const busy = useRef(false);
  const current = useRef<{ recording: Recording; take: Take } | null>(null);

  // Recordings that were cut short when the app last closed
  useEffect(() => {
    if (!isTauri) return;
    recordingRecover().then(
      (found) =>
        found.forEach(({ path, error }) =>
          error
            ? log(`A recording was cut short and could not be repaired: ${path} (${error})`, "error")
            : log(`The app closed during a recording. What was recorded is in ${path}`, "warning")
        ),
      (err) => log(`Could not look for interrupted recordings: ${err}`, "error")
    );
  }, [log]);

  const stop = useCallback(
    async (ask: boolean) => {
      if (!current.current) return; // already stopping
      const { recording, take } = current.current;
      current.current = null;
      let kept = false;
      try {
        await recording.stop();
        kept = await take.finish();
        if (!kept) log("Nothing was recorded");
      } catch (err) {
        log(`Recording failed: ${err}`, "error");
      }
      // Before the save dialog, which can stay open while the next recording is made
      setRecording(false);
      busy.current = false;
      if (kept) await take.deliver(ask);
    },
    [log]
  );

  const start = useCallback(async () => {
    busy.current = true;
    let take: Take | undefined;
    try {
      await initAudio();
      const sampleRate = recordingSampleRate();
      take = isTauri ? await fileTake(sampleRate, log) : memoryTake(sampleRate, log);
      const recording = await startRecording(take.append, (err) => {
        log(
          err === undefined
            ? "Recording stopped: a WAV file cannot be any longer"
            : `Recording stopped, because it could not be written: ${err}`,
          "error"
        );
        void stop(false);
      });
      current.current = { recording, take };
      setRecording(true);
      log("Recording started");
    } catch (err) {
      log(`Recording failed: ${err}`, "error");
      // Removes the empty file
      await take?.finish().catch(() => {});
      busy.current = false;
    }
  }, [log, stop]);

  const toggle = useCallback(async () => {
    if (current.current) await stop(true);
    else if (!busy.current) await start();
  }, [start, stop]);

  /** Whether closing the app now would cut a recording short */
  const isRecording = useCallback(() => busy.current, []);

  return { recording, toggle, isRecording };
}
