// Keeps every sample file and sample map Strudel downloads in the sample
// library on disk, so a sound that has been used once works offline.
// Lookups and writes go through the Rust side, which owns the folder.
import { fileUrl, isTauri, sampleCacheLookup, sampleCacheStore } from "../native";

const CACHEABLE = /\.(wav|mp3|ogg|flac|aiff?|m4a|json)$/i;
const SAMPLE_MAP = /\.json$/i;

let networkFetch: typeof window.fetch = (...args) => window.fetch(...args);
let installed = false;

/** Returns the normalized URL if this is a remote sample file or sample map */
function cacheableUrl(input: RequestInfo | URL, init?: RequestInit): string | null {
  const method = init?.method ?? (input instanceof Request ? input.method : "GET");
  if (method.toUpperCase() !== "GET") return null;

  let url: URL;
  try {
    url = new URL(input instanceof Request ? input.url : String(input), window.location.href);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol)) return null;
  // Same-origin requests are the app itself; asset.localhost is local files
  if (url.origin === window.location.origin || url.hostname === "asset.localhost") return null;
  if (url.search || !CACHEABLE.test(url.pathname)) return null;
  return url.href;
}

async function download(url: string): Promise<{ response: Response; stored: Promise<void> }> {
  const response = await networkFetch(url);
  if (!response.ok) return { response, stored: Promise.reject(new Error(`HTTP ${response.status}`)) };
  const stored = response
    .clone()
    .arrayBuffer()
    .then((body) => sampleCacheStore(url, new Uint8Array(body)));
  return { response, stored };
}

export function installSampleCache(): void {
  if (installed || !isTauri) return;
  installed = true;
  networkFetch = window.fetch.bind(window);

  window.fetch = async (input, init) => {
    const url = cacheableUrl(input, init);
    if (!url) return networkFetch(input, init);

    const local = await sampleCacheLookup(url).catch(() => null);
    if (local) {
      if (SAMPLE_MAP.test(new URL(url).pathname)) {
        // Sample maps are small and can change upstream: use the saved copy
        // now and refresh it in the background for next launch.
        download(url)
          .then(({ stored }) => stored)
          .catch(() => {});
      }
      return networkFetch(fileUrl(local));
    }

    const { response, stored } = await download(url);
    // A failed write only means this file is fetched again next time
    stored.catch(() => {});
    return response;
  };
}

/** Makes sure one file is in the library. Used when downloading a whole pack. */
export async function ensureCached(url: string): Promise<"present" | "downloaded"> {
  const normalized = new URL(url).href;
  if (await sampleCacheLookup(normalized)) return "present";
  const { stored } = await download(normalized);
  await stored;
  return "downloaded";
}
