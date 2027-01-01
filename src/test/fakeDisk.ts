// Stands in for src/native.ts in tests: a folder of patterns held in memory.
// Use it with
//   vi.mock("../native", async () => (await import("../test/fakeDisk")).native);
//   vi.mock("../components/ConfirmDialog", async () => (await import("../test/fakeDisk")).dialog);

export const ROOT = "C:\\work";

interface Question {
  title: string;
  message: string;
}

const key = (path: string) => path.replace(/\//g, "\\").toLowerCase();
const nameOf = (path: string) => path.split(/[\\/]/).pop()!;
const folderOf = (path: string) => path.slice(0, path.length - nameOf(path).length);

export const disk = {
  /** Lower-case path -> the file, as names on Windows ignore case */
  files: new Map<string, { path: string; text: string }>(),
  /** Every write the app made */
  writes: [] as { path: string; text: string }[],
  /** What the app asked with its dialog */
  questions: [] as Question[],
  /** Answers the dialog. Can change things first, as happens while it is showing. */
  answer: (() => false) as (question: Question) => boolean | Promise<boolean>,
  /** Called before each access, to fail it or make it wait */
  before: (() => {}) as (action: string, path: string) => void | Promise<void>,
  savePath: null as string | null,

  reset() {
    disk.files.clear();
    disk.writes = [];
    disk.questions = [];
    disk.answer = () => false;
    disk.before = () => {};
    disk.savePath = null;
  },
  /** Changes a file without the app knowing */
  put(name: string, text: string) {
    const path = `${ROOT}\\${name}`;
    disk.files.set(key(path), { path, text });
    return path;
  },
  remove: (path: string) => disk.files.delete(key(path)),
  text: (path: string) => disk.files.get(key(path))?.text,
  /** Makes the next access of this kind wait, until the returned function is called */
  hold(action: string) {
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    disk.before = (next) => {
      if (next !== action) return;
      disk.before = () => {};
      return held;
    };
    return release;
  },
};

async function existing(path: string) {
  const file = disk.files.get(key(path));
  if (!file) throw "Could not read file: not found";
  return file;
}

export const native = {
  isTauri: true,
  isWindows: true,
  isMac: false,
  baseName: nameOf,
  getWorkspace: async () => ROOT,
  pickWorkspace: async () => ROOT,
  listDir: async (folder: string) =>
    [...disk.files.values()]
      .filter(({ path }) => folderOf(path) === `${folder}\\`)
      .map(({ path }) => ({ name: nameOf(path), path, is_dir: false })),
  readText: async (path: string) => {
    await disk.before("read", path);
    return (await existing(path)).text;
  },
  readTextIfExists: async (path: string) => {
    // What was there when it was read, even if the answer takes a while
    const text = disk.files.get(key(path))?.text ?? null;
    await disk.before("check", path);
    return text;
  },
  writeText: async (path: string, text: string) => {
    await disk.before("write", path);
    disk.writes.push({ path, text });
    disk.files.set(key(path), { path, text });
  },
  openFileDialog: async () => null,
  saveFileDialog: async (text: string) => {
    if (disk.savePath) disk.files.set(key(disk.savePath), { path: disk.savePath, text });
    return disk.savePath;
  },
  renameFile: async (path: string, name: string) => {
    const { text } = await existing(path);
    const next = folderOf(path) + name;
    if (disk.files.has(key(next)) && key(next) !== key(path)) throw `There is already a file called ${name}`;
    disk.remove(path);
    disk.files.set(key(next), { path: next, text });
    // It has its new name before the app gets to hear about it
    await disk.before("rename", path);
    return next;
  },
  duplicateFile: async (path: string) => {
    const { text } = await existing(path);
    const next = path.replace(/(\.\w+)$/, " copy$1");
    disk.files.set(key(next), { path: next, text });
    return next;
  },
  deleteFile: async (path: string) => {
    await disk.before("delete", path);
    await existing(path);
    disk.remove(path);
  },
};

export const dialog = {
  confirm: async (question: Question) => {
    disk.questions.push(question);
    return disk.answer(question);
  },
};
