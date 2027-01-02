import { renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { initAssistantEnabled, setAssistantEnabled, useAssistantEnabled } from "./assistantEnabled";

const enabled = () => renderHook(() => useAssistantEnabled()).result.current;

it("is off on a first launch", () => {
  initAssistantEnabled();
  expect(enabled()).toBe(false);
});

it("stays on for people who were using it before the setting existed", () => {
  localStorage.setItem("strudel-desktop.sidebarTab", "assistant");
  initAssistantEnabled();
  // Later launches do not decide again
  localStorage.setItem("strudel-desktop.sidebarTab", "files");
  initAssistantEnabled();
  expect(enabled()).toBe(true);
});

it("stays off once turned off", () => {
  localStorage.setItem("strudel-desktop.assistantModel", "opus");
  setAssistantEnabled(false);
  initAssistantEnabled();
  expect(enabled()).toBe(false);
});
