import "../test/webAudio";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { setVolume } from "../strudel/volume";
import { VolumeControl } from "./VolumeControl";

function mount({ narrow }: { narrow: boolean }) {
  const query = { matches: narrow, addEventListener: vi.fn(), removeEventListener: vi.fn() };
  vi.stubGlobal("matchMedia", () => query);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  render(<VolumeControl />, { wrapper: TooltipProvider });
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  act(() => setVolume(1));
});

it("shows the slider in a wide window", () => {
  mount({ narrow: false });
  expect(screen.getByRole("slider")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Mute" })).toBeTruthy();
});

it("keeps the slider behind a button in a narrow window", () => {
  mount({ narrow: true });
  expect(screen.queryByRole("slider")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Volume" }));
  const slider = screen.getByRole<HTMLInputElement>("slider");
  fireEvent.change(slider, { target: { value: "40" } });
  expect(slider.value).toBe("40");
  fireEvent.click(screen.getByRole("button", { name: "Mute" }));
  expect(slider.value).toBe("0");
  expect(screen.getByRole("button", { name: "Unmute" })).toBeTruthy();
});
