import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import type { EditorHandle } from "../components/Editor";
import { disk, ROOT } from "../test/fakeDisk";
import { BLANK, fakeEditor, settle, workspaceOptions } from "../test/workspace";
import { useAssistantEditor } from "./useAssistantEditor";
import { useWorkspace } from "./useWorkspace";

vi.mock("../native", async () => (await import("../test/fakeDisk")).native);
vi.mock("../components/ConfirmDialog", async () => (await import("../test/fakeDisk")).dialog);

beforeEach(() => disk.reset());

const A = `${ROOT}\\a.js`;
const B = `${ROOT}\\b.js`;
const CHAT = "chat-1";

/** The assistant and the workspace together, with a.js open */
async function start() {
  disk.put("a.js", "a1");
  disk.put("b.js", "b1");
  const editor = fakeEditor();
  const { logs, options } = workspaceOptions(editor);
  const played: string[] = [];
  const handle = {
    setCode: editor.change,
    getCps: () => 0.5,
    now: () => 0,
    play: async (code: string) => {
      played.push(code);
      return code.includes("broken") ? "It broke" : null;
    },
  } as unknown as EditorHandle;
  const { result } = renderHook(() => {
    const workspace = useWorkspace(options);
    const assistant = useAssistantEditor({
      editorRef: { current: handle },
      workspace,
      exampleCode: BLANK,
      playing: false,
      playedCode: "",
      evalError: null,
    });
    return { workspace, assistant };
  });
  editor.onEdit = (code) => result.current.workspace.edit(code);
  await settle();
  await act(() => result.current.workspace.openPath(A));

  /** Runs a command as the command-line tool does, where a throw becomes an error */
  const send = async (command: string, args: Record<string, unknown>) => {
    let answer: any;
    await act(async () => {
      const controls = result.current.assistant.controls as Record<string, (args: object) => unknown>;
      answer = await new Promise((resolve) => resolve(controls[command](args))).catch((err) => ({ error: err.message }));
    });
    return answer;
  };
  return {
    editor,
    logs,
    played,
    get workspace() {
      return result.current.workspace;
    },
    get assistant() {
      return result.current.assistant;
    },
    code: (path: string) => result.current.workspace.findDocument(path)?.code,
    begin: () => {
      let context = "";
      act(() => {
        context = result.current.assistant.beginTurn(CHAT, result.current.workspace.activeDocument.id);
      });
      return context;
    },
    end: () => {
      let edits: ReturnType<typeof result.current.assistant.endTurn> = [];
      act(() => void (edits = result.current.assistant.endTurn()));
      return edits;
    },
    open: (path: string) => act(() => result.current.workspace.openPath(path)),
    type: (code: string) => act(() => editor.type(code)),
    /** A command from the assistant's turn */
    ask: (command: string, args = {}) => send(command, { ...args, chat: CHAT }),
    /** The same from a terminal */
    terminal: (command: string, args = {}) => send(command, args),
  };
}

describe("a turn", () => {
  test("tells the assistant what is open", async () => {
    const app = await start();
    const context = app.begin();
    expect(context).toContain(A);
    expect(context).toContain("a1");
  });

  test("stays on its tab when the person looks at another", async () => {
    const app = await start();
    app.begin();
    await app.open(B);
    expect(await app.ask("code")).toEqual({ code: "a1" });
    expect(await app.ask("set-code", { code: "a2" })).toEqual({});
    expect([app.code(A), app.code(B)]).toEqual(["a2", "b1"]);
    expect(app.workspace.activeDocument.path).toBe(B);
    // A terminal has no turn, and gets the tab on show
    expect(await app.terminal("code")).toEqual({ code: "b1" });
  });

  test("cannot change code the person has edited until it has read it", async () => {
    const app = await start();
    app.begin();
    app.type("typed");
    expect((await app.ask("set-code", { code: "a2" })).error).toContain("has changed since you last read it");
    expect(app.code(A)).toBe("typed");
    await app.ask("code");
    await app.ask("set-code", { code: "a2" });
    expect(app.code(A)).toBe("a2");
  });

  test("records the code before the first change and after the last", async () => {
    const app = await start();
    app.begin();
    await app.ask("set-code", { code: "a2" });
    await app.ask("play", { code: "a3\r\n" });
    expect(app.played).toEqual(["a3\n"]);
    expect(app.end()).toMatchObject([{ file: "a.js", path: A, before: "a1", after: "a3\n" }]);
  });

  test("its commands are refused once it has ended", async () => {
    const app = await start();
    app.begin();
    app.end();
    for (const command of ["code", "set-code", "save", "open"]) {
      expect((await app.ask(command, { code: "x", path: B })).error).toBe("The person stopped this turn");
    }
    expect(app.code(A)).toBe("a1");
  });

  test("reports code that does not run", async () => {
    const app = await start();
    app.begin();
    expect(await app.ask("play", { code: "broken" })).toEqual({ error: "It broke" });
  });
});

describe("undoing an edit", () => {
  async function edited() {
    const app = await start();
    app.begin();
    await app.ask("set-code", { code: "a2" });
    return { app, edit: app.end()[0] };
  }

  test("puts either version back", async () => {
    const { app, edit } = await edited();
    await act(() => app.assistant.restore(edit, "before"));
    expect(app.code(A)).toBe("a1");
    await act(() => app.assistant.restore(edit, "after"));
    expect(app.code(A)).toBe("a2");
    expect(disk.questions).toEqual([]);
  });

  test("asks before dropping what came later", async () => {
    const { app, edit } = await edited();
    app.type("typed later");
    await act(() => app.assistant.restore(edit, "before"));
    expect(disk.questions).toHaveLength(1);
    expect(app.code(A)).toBe("typed later");
    disk.answer = () => true;
    await act(() => app.assistant.restore(edit, "before"));
    expect(app.code(A)).toBe("a1");
  });
});

describe("open", () => {
  test("moves the turn to the file, which has to be read before it is changed", async () => {
    const app = await start();
    app.begin();
    expect(await app.ask("open", { path: B })).toEqual({ file: B });
    expect((await app.ask("set-code", { code: "b2" })).error).toBeDefined();
    expect(await app.ask("code")).toEqual({ code: "b1" });
    await app.ask("set-code", { code: "b2" });
    expect([app.code(A), app.code(B)]).toEqual(["a1", "b2"]);
  });

  test("reloads a file the assistant changed on disk, with undo", async () => {
    const app = await start();
    app.begin();
    disk.put("a.js", "a2");
    await app.ask("open", { path: A });
    expect(app.editor.code()).toBe("a2");
    act(() => app.editor.undo());
    expect(app.code(A)).toBe("a1");
  });

  test("is refused over unsaved edits, and only a terminal can discard them", async () => {
    const app = await start();
    app.type("typed");
    app.begin();
    expect((await app.terminal("open", { path: A })).error).toContain("strudel open --discard");
    expect((await app.ask("open", { path: A })).error).toContain("unsaved edits");
    expect((await app.ask("open", { path: A, discard: true })).error).toContain("cannot discard");
    expect(app.code(A)).toBe("typed");

    expect(await app.terminal("open", { path: A, discard: true })).toEqual({ file: A });
    expect(app.code(A)).toBe("a1");
    act(() => app.editor.undo());
    expect(app.code(A)).toBe("typed");
  });

  test("notices edits typed while the file is being read", async () => {
    const app = await start();
    const release = disk.hold("read");
    const opening = app.terminal("open", { path: A });
    await settle();
    app.type("typed");
    release();
    expect((await opening).error).toContain("unsaved edits");
    expect(app.code(A)).toBe("typed");
  });

  test("does not switch tabs if the turn ends while the file is being read", async () => {
    const app = await start();
    app.begin();
    const release = disk.hold("read");
    const opening = app.ask("open", { path: B });
    await settle();
    app.end();
    release();
    expect((await opening).error).toBe("The person stopped this turn");
    expect(app.workspace.activeDocument.path).toBe(A);
  });
});

test("save fails instead of asking when the file changed outside", async () => {
  const app = await start();
  app.begin();
  await app.ask("set-code", { code: "a2" });
  disk.put("a.js", "theirs");
  expect((await app.ask("save")).error).toContain("changed outside the editor");
  expect(disk.text(A)).toBe("theirs");
  expect(disk.questions).toEqual([]);
  disk.put("a.js", "a1");
  expect(await app.ask("save")).toEqual({ file: A });
  expect(disk.text(A)).toBe("a2");
});
