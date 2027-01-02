import { act } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { setAutoSave } from "../lib/autoSave";
import { disk, ROOT } from "../test/fakeDisk";
import { BLANK, settle, startWorkspace } from "../test/workspace";
import { isDirty } from "./useWorkspace";

vi.mock("../native", async () => (await import("../test/fakeDisk")).native);
vi.mock("../components/ConfirmDialog", async () => (await import("../test/fakeDisk")).dialog);

beforeEach(() => disk.reset());

const A = `${ROOT}\\a.js`;
const B = `${ROOT}\\b.js`;

/** A workspace with a.js and b.js in its folder, and a.js open */
async function withA(text = "a1") {
  disk.put("a.js", text);
  disk.put("b.js", "b1");
  const app = await startWorkspace();
  await app.open("a.js");
  return app;
}
type App = Awaited<ReturnType<typeof withA>>;
const active = (app: App) => app.now.activeDocument;
const save = (app: App) => act(() => app.now.save());

describe("tabs", () => {
  test("a file takes the place of an untouched new pattern, and the next one gets its own tab", async () => {
    const app = await withA();
    expect(app.names()).toEqual(["a.js"]);
    await app.open("b.js");
    expect(app.names()).toEqual(["a.js", "b.js"]);
    expect(app.editor.code()).toBe("b1");
  });

  test("the same path in another case is the same tab", async () => {
    const app = await withA();
    await app.open("b.js");
    await act(() => app.now.openPath("c:/WORK/A.js"));
    expect(app.names()).toEqual(["a.js", "b.js"]);
    expect(active(app).path).toBe(A);
  });

  test("switching back keeps the edits and the undo history", async () => {
    const app = await withA();
    app.type("a2");
    await app.open("b.js");
    act(() => app.now.activate(app.now.findDocument(A)!.id));
    expect(app.editor.code()).toBe("a2");
    act(() => app.editor.undo());
    expect(active(app).code).toBe("a1");
  });

  test("closing asks only about unsaved edits, and leaves a new pattern at the end", async () => {
    const app = await withA();
    app.type("a2");
    await act(() => app.now.closeActive());
    expect(app.names()).toEqual(["a.js"]);
    disk.answer = () => true;
    await act(() => app.now.closeActive());
    expect(disk.questions).toHaveLength(2);
    expect(app.names()).toEqual(["Untitled"]);
    await act(() => app.now.closeActive());
    expect(disk.questions).toHaveLength(2);
  });

  test("open files come back on the next launch", async () => {
    const app = await withA();
    await app.open("b.js");
    act(() => app.now.activate(app.now.findDocument(A)!.id));
    app.unmount();
    const again = await startWorkspace();
    expect(again.names()).toEqual(["a.js", "b.js"]);
    expect(active(again).name).toBe("a.js");
  });
});

describe("saving", () => {
  test("writes the file and clears the unsaved mark", async () => {
    const app = await withA();
    app.type("a2");
    expect(isDirty(active(app))).toBe(true);
    await save(app);
    expect(disk.text(A)).toBe("a2");
    expect(isDirty(active(app))).toBe(false);
    expect(disk.questions).toEqual([]);
  });

  test("asks before replacing a version from outside, and keeps it if told to", async () => {
    const app = await withA();
    app.type("mine");
    disk.put("a.js", "theirs");
    await save(app);
    expect(disk.questions).toHaveLength(1);
    expect(disk.text(A)).toBe("theirs");
    expect(isDirty(active(app))).toBe(true);

    disk.answer = () => true;
    await save(app);
    expect(disk.text(A)).toBe("mine");
    expect(isDirty(active(app))).toBe(false);
  });

  test("asks again if the file changes while the question is showing", async () => {
    const app = await withA();
    app.type("mine");
    disk.put("a.js", "theirs");
    disk.answer = () => {
      if (disk.questions.length > 1) return false;
      disk.put("a.js", "theirs, later");
      return true;
    };
    await save(app);
    expect(disk.questions).toHaveLength(2);
    expect(disk.text(A)).toBe("theirs, later");
  });

  test("edits made while the file is being written stay unsaved", async () => {
    const app = await withA();
    app.type("a2");
    const release = disk.hold("write");
    let saving = Promise.resolve();
    act(() => void (saving = app.now.save()));
    await settle();
    app.type("a3");
    release();
    await act(() => saving);
    expect(disk.text(A)).toBe("a2");
    expect(active(app)).toMatchObject({ code: "a3", savedCode: "a2" });
  });

  test("a save without asking fails on a conflict", async () => {
    const app = await withA();
    app.type("mine");
    disk.put("a.js", "theirs");
    await expect(app.now.saveWithoutAsking(active(app).id)).rejects.toThrow("changed outside the editor");
    expect(disk.text(A)).toBe("theirs");
    expect(disk.questions).toEqual([]);
  });

  test("puts a deleted file back", async () => {
    const app = await withA();
    disk.remove(A);
    await app.focus();
    expect(isDirty(active(app))).toBe(true);
    await save(app);
    expect(disk.text(A)).toBe("a1");
    expect(isDirty(active(app))).toBe(false);
  });

  test("backing out of a conflict stops the app from closing", async () => {
    const app = await withA();
    app.type("mine");
    disk.put("a.js", "theirs");
    disk.answer = ({ title }) => title === "Save your patterns first?";
    let closing = true;
    await act(async () => void (closing = await app.now.saveAllBeforeClosing("Closing.")));
    expect(closing).toBe(false);
    expect(disk.text(A)).toBe("theirs");
  });
});

describe("Windows line endings", () => {
  test("do not make a file look edited or changed, and survive a save", async () => {
    const app = await withA("one\r\ntwo");
    // The editor reports its code with its own line endings whenever it runs
    act(() => app.now.edit("one\ntwo"));
    expect(isDirty(active(app))).toBe(false);
    const before = app.logs.length;
    await app.focus();
    expect(app.logs).toHaveLength(before);

    app.type("one\ntwo\nthree");
    await save(app);
    expect(disk.questions).toEqual([]);
    expect(disk.text(A)).toBe("one\r\ntwo\r\nthree");
    expect(isDirty(active(app))).toBe(false);
  });

  test("switching tabs keeps the undo history", async () => {
    const app = await withA("one\r\ntwo");
    app.type("one\ntwo\nthree");
    await app.open("b.js");
    await app.open("a.js");
    act(() => app.editor.undo());
    expect(active(app).code).toBe("one\ntwo");
  });
});

describe("automatic saving", () => {
  const wait = () => act(() => vi.advanceTimersByTimeAsync(1100));

  async function autoSaving() {
    const app = await withA();
    vi.useFakeTimers();
    act(() => setAutoSave(true));
    return app;
  }
  beforeEach(() => () => void vi.useRealTimers());

  test("saves a moment after an edit", async () => {
    const app = await autoSaving();
    app.type("a2");
    expect(disk.text(A)).toBe("a1");
    await wait();
    expect(disk.text(A)).toBe("a2");
  });

  test("stops for a file that changed outside, until it is saved by hand", async () => {
    const app = await autoSaving();
    disk.put("a.js", "theirs");
    app.type("mine");
    await wait();
    app.type("mine 2");
    await wait();
    expect(disk.text(A)).toBe("theirs");
    expect(app.logs.filter((line) => line.includes("Auto-save stopped"))).toHaveLength(1);

    disk.answer = () => true;
    await save(app);
    app.type("mine 3");
    await wait();
    expect(disk.text(A)).toBe("mine 3");
  });

  test("does not bring back a deleted file", async () => {
    const app = await autoSaving();
    disk.remove(A);
    app.type("mine");
    await wait();
    expect(disk.text(A)).toBeUndefined();
  });
});

describe("recovery after a crash", () => {
  /** Leaves a.js with unsaved edits, as a crash would */
  async function crash() {
    const app = await withA();
    app.type("edited");
    app.unmount();
  }

  test("brings back edits, including those of a pattern that was never saved", async () => {
    const app = await withA();
    app.type("edited");
    act(() => app.now.newFile());
    app.type("never saved");
    app.unmount();
    const again = await startWorkspace();
    expect(again.now.documents.map(({ path, code }) => [path, code])).toEqual([
      [A, "edited"],
      [null, "never saved"],
    ]);
    expect(again.now.documents.every(isDirty)).toBe(true);
  });

  test("asks before saving over a file that changed since", async () => {
    await crash();
    disk.put("a.js", "theirs");
    const app = await startWorkspace();
    expect(active(app)).toMatchObject({ code: "edited", path: A });
    expect(app.logs.join()).toContain("has changed on disk");
    await save(app);
    expect(disk.questions).toHaveLength(1);
    expect(disk.text(A)).toBe("theirs");
  });

  test("has nothing to save if the file already holds the edits", async () => {
    await crash();
    disk.put("a.js", "edited");
    const app = await startWorkspace();
    expect(isDirty(active(app))).toBe(false);
  });

  test("keeps the edits as a new pattern if the file is gone", async () => {
    await crash();
    disk.remove(A);
    const app = await startWorkspace();
    expect(active(app)).toMatchObject({ code: "edited", path: null, savedCode: BLANK });
    expect(isDirty(active(app))).toBe(true);
  });

  test("keeps the only copy of a file that was deleted while open", async () => {
    const app = await withA();
    disk.remove(A);
    await app.focus();
    app.unmount();
    const again = await startWorkspace();
    expect(active(again)).toMatchObject({ code: "a1", path: null });
    expect(isDirty(active(again))).toBe(true);
  });
});

describe("files changed outside the app", () => {
  test("a tab without edits reloads, and undo brings the old code back", async () => {
    const app = await withA();
    disk.put("a.js", "theirs");
    await app.focus();
    expect(app.editor.code()).toBe("theirs");
    expect(isDirty(active(app))).toBe(false);
    act(() => app.editor.undo());
    expect(active(app)).toMatchObject({ code: "a1", savedCode: "theirs" });
  });

  test("a tab in the background reloads without coming forward", async () => {
    const app = await withA();
    await app.open("b.js");
    disk.put("a.js", "theirs");
    await act(() => app.now.checkOpenFiles());
    expect(active(app).name).toBe("b.js");
    await app.open("a.js");
    expect(app.editor.code()).toBe("theirs");
    act(() => app.editor.undo());
    expect(active(app).code).toBe("a1");
  });

  test("a tab with edits is kept, and the log says so once for each version", async () => {
    const app = await withA();
    app.type("mine");
    disk.put("a.js", "theirs");
    await app.focus();
    await app.focus();
    expect(active(app).code).toBe("mine");
    const notices = () => app.logs.filter((line) => line.includes("unsaved edits were kept"));
    expect(notices()).toHaveLength(1);
    disk.put("a.js", "theirs, later");
    await app.focus();
    expect(notices()).toHaveLength(2);
  });

  test("an edit made while the file is being read is kept", async () => {
    const app = await withA();
    disk.put("a.js", "theirs");
    const release = disk.hold("check");
    await app.focus();
    app.type("typed meanwhile");
    release();
    await settle();
    expect(active(app).code).toBe("typed meanwhile");
  });

  test("a tab closed while its file is being read stays closed", async () => {
    const app = await withA();
    disk.put("a.js", "theirs");
    const release = disk.hold("check");
    await app.focus();
    await act(() => app.now.closeActive());
    release();
    await settle();
    expect(app.names()).toEqual(["Untitled"]);
    expect(app.editor.code()).toBe(BLANK);
  });

  test("a check that began before a save does not bring the old code back", async () => {
    const app = await withA();
    const release = disk.hold("check");
    await app.focus();
    app.type("a2");
    let saving = Promise.resolve();
    act(() => void (saving = app.now.save()));
    await settle();
    release();
    await act(() => saving);
    await settle();
    expect(active(app)).toMatchObject({ code: "a2", savedCode: "a2" });
    expect(disk.text(A)).toBe("a2");
  });

  test("closing the tab of a deleted file asks, and the file coming back settles it", async () => {
    const app = await withA();
    disk.remove(A);
    await app.focus();
    await act(() => app.now.closeActive());
    expect(disk.questions).toHaveLength(1);
    expect(app.names()).toEqual(["a.js"]);
    disk.put("a.js", "a1");
    await app.focus();
    expect(isDirty(active(app))).toBe(false);
  });
});

describe("renaming and deleting", () => {
  test("renaming keeps the tab, its edits and its undo history", async () => {
    const app = await withA();
    app.type("edited");
    const { id } = active(app);
    await act(() => app.now.renameFile(A, "c.js"));
    expect(active(app)).toMatchObject({ id, name: "c.js", path: `${ROOT}\\c.js`, code: "edited", savedCode: "a1" });
    expect(app.now.entries[ROOT].map(({ name }) => name).sort()).toEqual(["b.js", "c.js"]);
    await save(app);
    expect(disk.text(`${ROOT}\\c.js`)).toBe("edited");
    expect(disk.text(A)).toBeUndefined();
    act(() => app.editor.undo());
    expect(active(app).code).toBe("a1");
  });

  test("a save during a rename goes to the new name", async () => {
    const app = await withA();
    app.type("edited");
    const release = disk.hold("rename");
    let work: Promise<unknown> = Promise.resolve();
    act(() => void (work = Promise.all([app.now.renameFile(A, "c.js"), app.now.save()])));
    await settle();
    release();
    await act(async () => void (await work));
    expect(disk.text(A)).toBeUndefined();
    expect(disk.text(`${ROOT}\\c.js`)).toBe("edited");
  });

  test("a taken name is refused and logged", async () => {
    const app = await withA();
    let renamed: string | null = "";
    await act(async () => void (renamed = await app.now.renameFile(A, "b.js")));
    expect(renamed).toBeNull();
    expect(app.logs).toContain("There is already a file called b.js");
    expect(active(app).path).toBe(A);
  });

  test("deleting asks first, and closes a tab without edits", async () => {
    const app = await withA();
    await app.open("b.js");
    await act(() => app.now.deleteFile(B));
    expect(disk.text(B)).toBe("b1");
    disk.answer = () => true;
    await act(() => app.now.deleteFile(B));
    expect(disk.text(B)).toBeUndefined();
    expect(app.names()).toEqual(["a.js"]);
    expect(app.editor.code()).toBe("a1");
  });

  test("deleting keeps unsaved edits as a pattern that was never saved", async () => {
    const app = await withA();
    disk.answer = () => true;
    // Typed after the question, so what counts is the tab as it is at the end
    const release = disk.hold("delete");
    let deleting: Promise<unknown> = Promise.resolve();
    act(() => void (deleting = app.now.deleteFile(A)));
    await settle();
    app.type("edited");
    release();
    await act(async () => void (await deleting));
    expect(disk.text(A)).toBeUndefined();
    expect(active(app)).toMatchObject({ code: "edited", path: null });
    expect(isDirty(active(app))).toBe(true);
  });

  test("duplicating leaves the open tab alone", async () => {
    const app = await withA();
    await act(() => app.now.duplicateFile(A));
    expect(app.now.entries[ROOT].map(({ name }) => name)).toContain("a copy.js");
    expect(app.names()).toEqual(["a.js"]);
  });
});

test("a scan that is done while something else is being written opens in the background", async () => {
  const workspace = await startWorkspace();
  const scan = vi.spyOn(await import("../import/scan"), "importScan");
  const file = { name: "song.pdf", arrayBuffer: async () => new TextEncoder().encode("%PDF").buffer };
  vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(function (this: HTMLInputElement) {
    Object.defineProperty(this, "files", { value: [file] });
    this.onchange!(new Event("change"));
  });
  let finish = (_: string[] | null) => {};
  scan.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
  const importing = workspace.now.importFiles();
  await settle();
  workspace.type("mine");
  finish(["// one", "// two"]);
  await act(() => importing);
  expect(workspace.names()).toEqual(["Untitled", "song 1.strudel", "song 2.strudel"]);
  expect(workspace.now.activeDocument.code).toBe("mine");
  act(() => workspace.now.activate(workspace.now.documents[2].id));
  expect(workspace.editor.code()).toBe("// two");

  scan.mockResolvedValue(null);
  await act(() => workspace.now.importFiles());
  expect(workspace.names()).toHaveLength(3);
  expect(workspace.logs.slice(-1)).toEqual(["Did not import song.pdf"]);
});

test("imports music files as unsaved patterns, and says which one it could not read", async () => {
  const workspace = await startWorkspace();
  // The files of jsdom cannot be read
  const file = (name: string, text: string) => ({ name, arrayBuffer: async () => new TextEncoder().encode(text).buffer });
  const files = [file("tune.abc", "K:C\nCDEF|"), file("notes.txt", "hello")];
  const click = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(function (this: HTMLInputElement) {
    Object.defineProperty(this, "files", { value: files });
    this.onchange!(new Event("change"));
  });
  await act(() => workspace.now.importFiles());
  expect(click).toHaveBeenCalledOnce();
  // The untouched pattern from the start has made way for it
  expect(workspace.names()).toEqual(["tune.strudel"]);
  expect(workspace.editor.code()).toContain("// Imported from tune.abc");
  expect(workspace.now.activeDocument.path).toBeNull();
  expect(isDirty(workspace.now.activeDocument)).toBe(true);
  expect(workspace.logs.slice(-2)).toEqual([
    "Imported tune.abc",
    "Could not import notes.txt: This is not a MIDI, MusicXML or ABC file",
  ]);
});
