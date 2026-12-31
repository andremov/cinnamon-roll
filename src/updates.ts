// Finding, downloading and installing new versions of the app.
// The state lives outside React so the status bar and the settings dialog
// share it, and a download carries on while the dialog is closed.
import { useSyncExternalStore } from "react";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { agentStop, isTauri } from "./native";

export type UpdateState =
  | { status: "idle" | "checking" | "current" }
  | { status: "available" | "ready" | "installing"; version: string }
  | { status: "downloading"; version: string; percent: number | null }
  | { status: "error"; message: string };

let state: UpdateState = { status: "idle" };
let update: Update | null = null;
const listeners = new Set<() => void>();

function setState(next: UpdateState) {
  state = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const useUpdateState = () => useSyncExternalStore(subscribe, () => state);

/** Looks for a newer version. A quiet check says nothing when it fails, as when offline. */
export async function checkForUpdate({ quiet = false } = {}) {
  if (!isTauri || !["idle", "current", "error"].includes(state.status)) return;
  setState({ status: "checking" });
  try {
    update = await check({ timeout: 30_000 });
    setState(update ? { status: "available", version: update.version } : { status: "current" });
  } catch (err) {
    setState(quiet ? { status: "idle" } : { status: "error", message: `Could not check for updates: ${err}` });
  }
}

/**
 * Downloads the update found by `checkForUpdate`, then installs it, which
 * closes the app and opens the new version. `prepareToClose` runs in between
 * and can return false to put the install off; calling this again resumes.
 */
export async function installUpdate(prepareToClose: () => Promise<boolean>) {
  if (!update || (state.status !== "available" && state.status !== "ready")) return;
  const { version } = update;
  try {
    if (state.status === "available") {
      let total = 0;
      let received = 0;
      setState({ status: "downloading", version, percent: null });
      await update.download((event) => {
        if (event.event === "Started") total = event.data.contentLength ?? 0;
        if (event.event !== "Progress") return;
        received += event.data.chunkLength;
        const percent = total ? Math.floor((received / total) * 100) : null;
        if (state.status === "downloading" && state.percent !== percent) {
          setState({ status: "downloading", version, percent });
        }
      });
    }
    setState({ status: "installing", version });
    if (!(await prepareToClose())) return setState({ status: "ready", version });
    // The assistant may be running the `strudel` tool, which the installer replaces
    await agentStop();
    await update.install();
  } catch (err) {
    setState({ status: "error", message: `Could not install the update: ${err}` });
  }
}
