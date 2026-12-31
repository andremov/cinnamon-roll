// Keeps a local copy of every sample file and sample map Strudel downloads,
// so sounds that have been used once keep working without a connection.
// Copies live in IndexedDB, which persists in the app's webview data folder.

const DB_NAME = "strudel-sample-cache";
const STORE = "responses";
const CACHEABLE = /\.(wav|mp3|ogg|flac|aiff?|m4a|json)$/i;
const SAMPLE_MAP = /\.json$/i;

interface CachedResponse {
  body: ArrayBuffer;
  type: string;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  return dbPromise;
}

async function read(url: string): Promise<CachedResponse | undefined> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE, "readonly").objectStore(STORE).get(url);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function write(url: string, entry: CachedResponse): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(entry, url);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// Returns the URL if this request is a remote sample file or sample map
function cacheableUrl(input: RequestInfo | URL, init?: RequestInit): string | null {
  const method = init?.method ?? (input instanceof Request ? input.method : "GET");
  if (method.toUpperCase() !== "GET") return null;

  const raw = input instanceof Request ? input.url : String(input);
  let url: URL;
  try {
    url = new URL(raw, window.location.href);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol)) return null;
  if (url.origin === window.location.origin) return null;
  if (!CACHEABLE.test(url.pathname)) return null;
  return url.href;
}

let installed = false;

export function installSampleCache(): void {
  if (installed || typeof indexedDB === "undefined") return;
  installed = true;

  const networkFetch = window.fetch.bind(window);

  async function fetchAndStore(url: string): Promise<Response> {
    const response = await networkFetch(url);
    if (response.ok) {
      const type = response.headers.get("Content-Type") ?? "application/octet-stream";
      response
        .clone()
        .arrayBuffer()
        .then((body) => write(url, { body, type }))
        .catch(() => {
          // A failed write only means this file is fetched again next time
        });
    }
    return response;
  }

  window.fetch = async (input, init) => {
    const url = cacheableUrl(input, init);
    if (!url) return networkFetch(input, init);

    const cached = await read(url).catch(() => undefined);
    if (cached) {
      if (SAMPLE_MAP.test(new URL(url).pathname)) {
        // Sample maps are small and can change upstream: use the saved copy
        // now and refresh it in the background for next launch.
        fetchAndStore(url).catch(() => {});
      }
      return new Response(cached.body, { headers: { "Content-Type": cached.type } });
    }
    return fetchAndStore(url);
  };
}
