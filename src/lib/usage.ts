// Anonymous counts of how the app is used, sent to PostHog if the person agrees.
// docs/privacy.md lists everything that is sent, so keep the two the same.
// Never add code, names of files or sounds, paths, error messages or chats.
import { useSyncExternalStore } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { isMac, isTauri, isWindows } from "../native";
import { getAppTheme } from "../theme";
import { POSTHOG_HOST, POSTHOG_KEY } from "./posthog";

/** "1" for yes, "0" for no, and missing until the person has answered */
const SHARE_KEY = "strudel-desktop.shareUsage";
/** A random number that tells copies of the app apart. Exists only while sharing is on. */
const ID_KEY = "strudel-desktop.usageId";

type UsageEvent =
  | "app_opened"
  | "pattern_played"
  | "recording_started"
  | "sound_previewed"
  | "sound_inserted"
  | "assistant_used";

/** Whether this copy of the app has anywhere to send usage data */
export const usageAvailable = isTauri && POSTHOG_KEY !== "";

const listeners = new Set<() => void>();
/** What has been sent since the app started. Each event is sent once per launch. */
const sent = new Set<UsageEvent>();

/** Null until the person has answered */
function getShareUsage(): boolean | null {
  const stored = localStorage.getItem(SHARE_KEY);
  return stored === null ? null : stored === "1";
}

export function setShareUsage(on: boolean) {
  localStorage.setItem(SHARE_KEY, on ? "1" : "0");
  if (on) void reportUsage("app_opened");
  else localStorage.removeItem(ID_KEY);
  listeners.forEach((listener) => listener());
}

function usageId() {
  let id = localStorage.getItem(ID_KEY);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(ID_KEY, id);
  }
  return id;
}

/** Notes that something was used. Does nothing unless the person agreed to it. */
export async function reportUsage(event: UsageEvent) {
  // Development builds would only count ourselves
  if (!usageAvailable || import.meta.env.DEV || !getShareUsage() || sent.has(event)) return;
  sent.add(event);
  try {
    const version = await getVersion();
    // Turned off in the meantime
    if (!getShareUsage()) return;
    await fetch(`${POSTHOG_HOST}/i/v0/e/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: POSTHOG_KEY,
        event,
        distinct_id: usageId(),
        properties: {
          app_version: version,
          os: isWindows ? "Windows" : isMac ? "macOS" : "Linux",
          theme: getAppTheme().id,
          // Without these, PostHog makes a profile for each copy and looks up where it is
          $process_person_profile: false,
          $geoip_disable: true,
        },
      }),
    });
  } catch {
    // Offline, most likely. Not worth telling anyone or trying again.
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const useShareUsage = () => useSyncExternalStore(subscribe, getShareUsage);
