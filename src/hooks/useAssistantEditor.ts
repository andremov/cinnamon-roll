import { createContext, useCallback, useContext, useMemo, useRef, useState, type RefObject } from "react";
import { confirm } from "../components/ConfirmDialog";
import type { EditorHandle, EvalError } from "../components/Editor";
import { toEditorLines as normalize } from "@/lib/lineEndings";
import { startersFor } from "@/lib/starters";
import { isDirty, type OpenDocument, type useWorkspace } from "./useWorkspace";

/** What the assistant changed in one pattern over a turn */
export interface PatternEdit {
  file: string;
  path: string | null;
  /** The tab it was in. Only means something while `session` is this run of the app. */
  documentId: string;
  session: string;
  before: string;
  after: string;
}
export type Version = "before" | "after";

interface Turn {
  chat: string;
  /** The tab this turn works on, which stays the same if the person looks at another */
  documentId: string;
  /** The code as the assistant last saw it, or null if it has not */
  seen: string | null;
  edits: Map<string, { before: string; after: string }>;
}

interface AssistantEditorOptions {
  editorRef: RefObject<EditorHandle | null>;
  workspace: ReturnType<typeof useWorkspace>;
  /** The code a new tab starts with */
  exampleCode: string;
  playing: boolean;
  /** The code that ran last */
  playedCode: string;
  evalError: EvalError | null;
}

type Args = Record<string, unknown>;

/** Tab ids start over with each run of the app, so saved ones are only good for the run that made them */
const SESSION = crypto.randomUUID();
/** Longer code is left for the assistant to ask for */
const MAX_CONTEXT_CODE = 20_000;

// Everything the assistant does to the patterns. During a turn, the `strudel`
// commands that come from its chat act on the tab the turn started in, and what
// they change is kept so that it can be shown, compared and undone.
export function useAssistantEditor(options: AssistantEditorOptions) {
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const turnRef = useRef<Turn | null>(null);
  const [working, setWorking] = useState(false);
  /** The code last sent along with a message, which need not be sent again */
  const sentRef = useRef<{ chat: string; documentId: string; code: string } | null>(null);

  const { workspace, playing, playedCode, evalError, exampleCode } = options;
  const { activeDocument, documents, getDocument, findDocument, setCode: setDocumentCode } = workspace;

  /** Puts code in a document, and in the editor's copy of it */
  const write = useCallback(
    (id: string, code: string) => {
      const next = normalize(code);
      optionsRef.current.editorRef.current?.setCode(id, next);
      // The editor only reports edits to the document on show
      setDocumentCode(id, next);
    },
    [setDocumentCode]
  );

  const play = useCallback(async (code: string, id: string | null) => {
    const editor = optionsRef.current.editorRef.current;
    return editor ? editor.play(code, id) : "The editor is not ready";
  }, []);

  /** Describes the editor for the start of a message */
  const describe = useCallback((chat: string, target: OpenDocument): string => {
    const { editorRef, playing, playedCode, evalError } = optionsRef.current;
    const code = normalize(target.code);
    const sent = sentRef.current;
    const known = sent?.chat === chat && sent.documentId === target.id && sent.code === code;
    const fits = code.length <= MAX_CONTEXT_CODE;
    sentRef.current = fits ? { chat, documentId: target.id, code } : null;

    const cpm = Math.round((editorRef.current?.getCps() ?? 0.5) * 6000) / 100;
    const audible = !playing ? "no" : normalize(playedCode) === code ? "yes" : "yes, but not this version of the code";
    // Longer than any run of backticks in the code, so that the block does not end early
    const longest = Math.max(0, ...(code.match(/`+/g) ?? []).map((run) => run.length));
    const fence = "`".repeat(Math.max(3, longest + 1));
    return [
      "<editor>",
      `file: ${target.path ?? `${target.name} (never saved)`}${isDirty(target) ? " (unsaved changes)" : ""}`,
      `playing: ${audible}`,
      `tempo: ${cpm} cycles per minute`,
      ...(evalError?.documentId === target.id ? [`last error: ${evalError.message}`] : []),
      known
        ? "code: unchanged since the last message"
        : fits
          ? `code:\n${fence}js\n${code}\n${fence}`
          : "code: too long to include. Run `strudel code` to read it.",
      "</editor>",
    ].join("\n");
  }, []);

  /**
   * Starts a turn on a tab, or on the one on show if that has been closed.
   * Returns what the assistant should be told about it.
   */
  const beginTurn = useCallback(
    (chat: string, documentId: string): string => {
      const target = getDocument(documentId) ?? getDocument();
      const fits = target.code.length <= MAX_CONTEXT_CODE;
      turnRef.current = { chat, documentId: target.id, seen: fits ? target.code : null, edits: new Map() };
      setWorking(true);
      return describe(chat, target);
    },
    [describe, getDocument]
  );

  /** Ends the turn and returns what it changed. Later commands from it are refused. */
  const endTurn = useCallback((): PatternEdit[] => {
    const turn = turnRef.current;
    turnRef.current = null;
    setWorking(false);
    if (!turn) return [];
    return [...turn.edits].flatMap(([documentId, { before, after }]) => {
      const target = getDocument(documentId);
      if (!target || before === after) return [];
      return [{ file: target.name, path: target.path, documentId, session: SESSION, before, after }];
    });
  }, [getDocument]);

  /** Sends the whole code with the next message, for when the assistant may have missed the last one */
  const forgetSent = useCallback(() => {
    sentRef.current = null;
  }, []);

  const controls = useMemo(() => {
    /** The document a command is about, and the turn it belongs to if the assistant sent it */
    const targetOf = (args: Args): { target: OpenDocument; turn: Turn | null } => {
      if (typeof args.chat !== "string") return { target: getDocument(), turn: null };
      const turn = turnRef.current;
      if (turn?.chat !== args.chat) throw new Error("The person stopped this turn");
      const target = getDocument(turn.documentId);
      if (!target) {
        throw new Error("The person closed the pattern this turn was about. Ask them where the change should go.");
      }
      return { target, turn };
    };
    const change = (args: Args, code: string) => {
      const { target, turn } = targetOf(args);
      if (turn && target.code !== turn.seen) {
        throw new Error(
          "The code in the editor has changed since you last read it, so it was not replaced. Run `strudel code` and apply your change to that."
        );
      }
      write(target.id, code);
      if (!turn) return;
      const after = getDocument(target.id)!.code;
      turn.seen = after;
      turn.edits.set(target.id, { before: turn.edits.get(target.id)?.before ?? target.code, after });
      sentRef.current = null;
    };

    return {
      status: (args: Args) => {
        const { target } = targetOf(args);
        const { editorRef, workspace, playing } = optionsRef.current;
        const editor = editorRef.current;
        return {
          file: target.path,
          dirty: isDirty(target),
          workspace: workspace.root,
          playing,
          cpm: Math.round((editor?.getCps() ?? 0.5) * 6000) / 100,
          cycle: playing && editor ? Math.max(0, Math.floor(editor.now())) : 0,
        };
      },
      code: (args: Args) => {
        const { target, turn } = targetOf(args);
        if (turn) turn.seen = target.code;
        return { code: target.code };
      },
      "set-code": (args: Args) => {
        if (typeof args.code !== "string") throw new Error("Missing code");
        change(args, args.code);
        return {};
      },
      play: async (args: Args) => {
        if (typeof args.code === "string") change(args, args.code);
        const { target } = targetOf(args);
        const error = await play(target.code, target.id);
        if (error) throw new Error(error);
        return {};
      },
      open: async (args: Args) => {
        if (typeof args.path !== "string") throw new Error("Missing path");
        const fromAssistant = typeof args.chat === "string";
        const turn = fromAssistant ? turnRef.current : null;
        const checkWanted = () => {
          if (fromAssistant && (!turn || turn.chat !== args.chat || turnRef.current !== turn)) {
            throw new Error("The person stopped this turn");
          }
        };
        checkWanted();
        const discard = args.discard === true;
        // Edits may be the person's, and only they can decide to lose them
        if (fromAssistant && discard) {
          throw new Error("The assistant cannot discard unsaved edits. Open the file without --discard, or ask the person.");
        }
        const documentId = await optionsRef.current.workspace.openFromDisk(args.path, { discard, checkWanted });
        if (turn) {
          turn.documentId = documentId;
          turn.seen = null;
        }
        return { file: args.path };
      },
      save: async (args: Args) => ({
        file: await optionsRef.current.workspace.saveWithoutAsking(targetOf(args).target.id),
      }),
    };
  }, [getDocument, play, write]);

  /** The open tab an edit was made in, or null if it is closed */
  const documentOf = useCallback(
    (edit: PatternEdit) =>
      (edit.session === SESSION ? getDocument(edit.documentId) : undefined) ?? findDocument(edit.path) ?? null,
    [getDocument, findDocument]
  );

  /** Puts one version of an edited pattern back in the editor, and plays it if the other was playing */
  const restore = useCallback(
    async (edit: PatternEdit, to: Version) => {
      const target = documentOf(edit);
      if (!target) return;
      const other = edit[to === "before" ? "after" : "before"];
      if (target.code !== other) {
        const agreed = await confirm({
          title: "Replace the newer code?",
          message: `${target.name} has changed since the assistant's edit. This puts back the whole pattern as it was ${
            to === "before" ? "before" : "right after"
          } that edit, without the newer changes.`,
          confirmLabel: "Replace",
        });
        if (!agreed) return;
      }
      const { playing, playedCode } = optionsRef.current;
      const heard = playing && playedCode === target.code;
      write(target.id, edit[to]);
      if (heard) await play(edit[to], target.id);
    },
    [documentOf, play, write]
  );

  /** Plays code without putting it in the editor. Resolves with the error, or null. */
  const audition = useCallback(
    (code: string) => {
      const active = getDocument();
      const holder =
        active.code === code ? active : optionsRef.current.workspace.documents.find((d) => d.code === code);
      return play(code, holder?.id ?? null);
    },
    [getDocument, play]
  );

  const insert = useCallback((code: string) => optionsRef.current.editorRef.current?.insert(code), []);
  const stopPlaying = useCallback(() => optionsRef.current.editorRef.current?.stop(), []);

  const activeError = evalError?.documentId === activeDocument.id ? evalError.message : null;
  const starters = useMemo(
    () =>
      startersFor(activeDocument.code, {
        isExample: activeDocument.path === null && activeDocument.code === exampleCode,
        hasError: activeError !== null,
      }),
    [activeDocument.code, activeDocument.path, exampleCode, activeError]
  );

  return useMemo(
    () => ({
      beginTurn,
      endTurn,
      forgetSent,
      controls,
      documentOf,
      restore,
      audition,
      insert,
      stopPlaying,
      starters,
      working,
      activeDocumentId: activeDocument.id,
      /** The error in the tab on show, if its code did not run */
      activeError,
      /** The code that can be heard now, or null */
      soundingCode: playing ? playedCode : null,
    }),
    // `documents` is not read here, but documentOf gives new answers when it changes
    [
      beginTurn,
      endTurn,
      forgetSent,
      controls,
      documentOf,
      restore,
      audition,
      insert,
      stopPlaying,
      starters,
      working,
      activeDocument.id,
      activeError,
      playing,
      playedCode,
      documents,
    ]
  );
}

export type AssistantEditor = ReturnType<typeof useAssistantEditor>;

/** Lets the code and edits inside replies reach the editor */
export const AssistantEditorContext = createContext<AssistantEditor | null>(null);

export function useAssistantEditorContext(): AssistantEditor {
  const editor = useContext(AssistantEditorContext);
  if (!editor) throw new Error("Not inside the assistant");
  return editor;
}
