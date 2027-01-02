import { act, createRef } from "react";
import { render } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { AssistantEditor } from "../hooks/useAssistantEditor";

const native = vi.hoisted(() => ({
  send: vi.fn(async (_chat: string, _text: string, _model: string | null) => {}),
  stop: vi.fn(async () => {}),
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("../native", async (original) => ({
  ...(await original<typeof import("../native")>()),
  isTauri: true,
  agentSend: native.send,
  agentStop: native.stop,
  agentThreads: async () => [],
  agentThreadSave: async () => {},
}));

import { TooltipProvider } from "@/components/ui/tooltip";
import { AgentPanel, type AgentPanelHandle } from "./AgentPanel";

// jsdom has no layout, and so nothing to observe
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

function setup() {
  let filesChecked = () => {};
  const checkFiles = () => new Promise<void>((resolve) => (filesChecked = resolve));
  const beginTurn = vi.fn(() => "<editor>current</editor>");
  const editor = { beginTurn, endTurn: () => [], forgetSent: () => {}, starters: [], activeDocumentId: "1" };
  const ref = createRef<AgentPanelHandle>();
  const view = render(
    <AgentPanel
      ref={ref}
      open
      actions={null}
      folder={null}
      getSelection={() => null}
      editor={editor as unknown as AssistantEditor}
      checkFiles={checkFiles}
      onTurnEnd={() => {}}
    />,
    { wrapper: TooltipProvider }
  );
  return { view, beginTurn, ask: (text: string) => act(async () => ref.current!.ask(text)), filesChecked: () => act(async () => filesChecked()) };
}

it("describes the editor only once the open files are up to date", async () => {
  const { ask, beginTurn, filesChecked } = setup();
  await ask("Make it faster");
  expect(beginTurn).not.toHaveBeenCalled();
  await filesChecked();
  expect(native.send.mock.calls[0][1]).toBe("<editor>current</editor>\n\nMake it faster");
});

it("does not send a message that was stopped while the files were checked", async () => {
  native.send.mockClear();
  const { view, ask, beginTurn, filesChecked } = setup();
  await ask("Make it faster");
  await act(async () => view.getByRole("button", { name: /stop/i }).click());
  await filesChecked();
  expect(beginTurn).not.toHaveBeenCalled();
  expect(native.send).not.toHaveBeenCalled();
});

it("stops Claude Code when the assistant is turned off", async () => {
  const { view, ask, filesChecked } = setup();
  await ask("Make it faster");
  await filesChecked();
  native.stop.mockClear();
  await act(async () => view.unmount());
  expect(native.stop).toHaveBeenCalled();
});
