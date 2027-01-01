import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// Recent versions of Node have a `localStorage` of their own, which is undefined
// unless Node is given a file for it, and which hides the one from jsdom.
const { jsdom } = globalThis as unknown as { jsdom: { window: Window } };
Object.defineProperty(globalThis, "localStorage", { value: jsdom.window.localStorage, configurable: true });

afterEach(() => {
  cleanup();
  localStorage.clear();
});
