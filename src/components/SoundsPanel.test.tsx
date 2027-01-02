import "../test/webAudio";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { registerSynthSounds, resetLoadedSounds, samples } from "@strudel/webaudio";
import { beforeEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { previewSound } from "../strudel/preview";
import { DRUM_MACHINES_TAG, registerSamplePacks, SAMPLE_PACKS } from "../strudel/samples";
import { SoundsPanel } from "./SoundsPanel";

vi.mock("../strudel/preview", () => ({ previewSound: vi.fn(), stopPreview: vi.fn() }));

const onInsert = vi.fn();
const panel = (active = true) => (
  <TooltipProvider>
    <SoundsPanel active={active} onInsert={onInsert} onOpenSettings={() => {}} />
  </TooltipProvider>
);
const searchBox = () => screen.getByRole("combobox", { name: "Search sounds" });
const type = (value: string) => fireEvent.change(searchBox(), { target: { value } });
const press = (key: string, options = {}) => fireEvent.keyDown(document.activeElement!, { key, ...options });
const selected = () => screen.queryByRole("option", { selected: true })?.getAttribute("aria-label");

beforeEach(async () => {
  vi.mocked(previewSound).mockReset().mockResolvedValue();
  onInsert.mockReset();
  vi.stubGlobal("fetch", async () => new Response("{}"));
  vi.spyOn(console, "error").mockImplementation(() => {});
  resetLoadedSounds();
  await registerSamplePacks();
  await samples({ _base: "https://x.test/", RolandTR808_bd: ["RolandTR808/a.wav", "RolandTR808/b.wav"] }, undefined, {
    tag: DRUM_MACHINES_TAG,
  });
  await samples({ crow: ["a.wav"], wind: ["b.wav"] }, "https://x.test/", { tag: "Dirt-Samples" });
});

it("plays a sound, steps through its variations and inserts the one on show", async () => {
  render(panel());
  fireEvent.click(screen.getByRole("option", { name: "RolandTR808_bd, Kick drum" }));
  expect(previewSound).toHaveBeenLastCalledWith("rolandtr808_bd", 0);
  expect(screen.getByText("1 of 2")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Next variation" }));
  expect(previewSound).toHaveBeenLastCalledWith("rolandtr808_bd", 1);
  fireEvent.click(screen.getByRole("button", { name: "Insert" }));
  expect(onInsert).toHaveBeenCalledWith(expect.objectContaining({ name: "RolandTR808_bd" }), 1);
  // Past the last one comes the first
  fireEvent.click(screen.getByRole("button", { name: "Next variation" }));
  await waitFor(() => expect(previewSound).toHaveBeenLastCalledWith("rolandtr808_bd", 0));
});

it("copies the code", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  render(panel());
  fireEvent.click(screen.getByRole("option", { name: "RolandTR808_bd, Kick drum" }));
  fireEvent.click(screen.getByRole("button", { name: "Copy" }));
  expect(writeText).toHaveBeenCalledWith('s("bd").bank("RolandTR808")');
  expect(await screen.findByText("Copied")).toBeTruthy();
});

it("works from the keyboard", async () => {
  const view = render(panel(false));
  view.rerender(panel());
  expect(document.activeElement).toBe(searchBox());
  press("ArrowDown");
  expect(selected()).toBe("crow");
  press("ArrowDown");
  expect(selected()).toBe("wind");
  expect(previewSound).not.toHaveBeenCalled();
  press("Enter");
  expect(previewSound).toHaveBeenLastCalledWith("wind", 0);
  press("Enter", { shiftKey: true });
  expect(onInsert).toHaveBeenCalledWith(expect.objectContaining({ name: "wind" }), 0);
  // Enter plays the first match of a new search
  type("kick");
  press("Enter");
  expect(previewSound).toHaveBeenLastCalledWith("rolandtr808_bd", 0);
  screen.getByRole("listbox").focus();
  press("ArrowRight");
  await waitFor(() => expect(previewSound).toHaveBeenLastCalledWith("rolandtr808_bd", 1));
  press("Escape");
  expect((searchBox() as HTMLInputElement).value).toBe("");
  expect(screen.getAllByRole("option")).toHaveLength(3);
});

it("filters, and says so when nothing matches", () => {
  render(panel());
  fireEvent.click(screen.getByRole("button", { name: "Samples" }));
  expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["crow", "wind"]);
  type("808");
  expect(screen.getByText('No sounds match "808".')).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Search All Sounds" }));
  expect(screen.getAllByRole("option")).toHaveLength(1);
  type("");
  fireEvent.click(screen.getByRole("button", { name: "Your folders" }));
  expect(screen.getByText(/not added any sample folders/)).toBeTruthy();
});

it("shows why a sound could not be played", async () => {
  vi.mocked(previewSound).mockRejectedValue(new Error("Could not load this sound."));
  render(panel());
  fireEvent.click(screen.getByRole("option", { name: "crow" }));
  expect((await screen.findByRole("alert")).textContent).toBe("Could not load this sound.");
});

it("adds sounds that are registered later", async () => {
  render(panel());
  act(() => registerSynthSounds());
  expect(await screen.findByRole("option", { name: "sawtooth" })).toBeTruthy();
});

it("names the packs that could not be loaded, and tries them again", async () => {
  const [machines, ...others] = SAMPLE_PACKS;
  vi.stubGlobal("fetch", async (url: string) => {
    if (url === machines.url) throw new TypeError("Failed to fetch");
    return new Response("{}");
  });
  expect(await registerSamplePacks([machines, ...others])).toBe(1);
  render(panel());
  expect(screen.getByRole("status").textContent).toContain("could not be loaded: Drum machines.");
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ _base: "https://x.test/", LinnDrum_sd: ["LinnDrum/a.wav"] })));
  fireEvent.click(screen.getByRole("button", { name: "Try Again" }));
  await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  expect(await screen.findByRole("option", { name: "LinnDrum_sd, Snare drum" })).toBeTruthy();
});

it("draws only the rows in view, and reaches every one of a thousand", async () => {
  await samples(
    Object.fromEntries(Array.from({ length: 1000 }, (_, index) => [`tone${index}`, ["a.wav"]])),
    "https://x.test/",
    { tag: "vcsl" }
  );
  render(panel());
  type("tone");
  const list = screen.getByRole("listbox");
  expect(within(list).getAllByRole("option").length).toBeLessThan(60);
  list.focus();
  press("End");
  const last = screen.getByRole("option", { name: "tone999" });
  expect(last.getAttribute("aria-selected")).toBe("true");
  expect(last.getAttribute("aria-posinset")).toBe("1000");
  expect(list.getAttribute("aria-activedescendant")).toBe(last.id);
  press("Home");
  expect(screen.getByRole("option", { name: "tone0" }).getAttribute("aria-selected")).toBe("true");
  // By wheel or scrollbar as well
  list.scrollTop = 500 * 26;
  fireEvent.scroll(list);
  expect(screen.getByRole("option", { name: "tone500" })).toBeTruthy();
});

it("collapses groups, and remembers which", () => {
  const view = render(panel());
  const heading = () => screen.getByRole("button", { name: /^Dirt samples/i });
  const names = () => screen.queryAllByRole("option").map((option) => option.getAttribute("aria-label"));
  fireEvent.click(screen.getByRole("option", { name: "crow" }));
  fireEvent.click(heading());
  expect(heading().getAttribute("aria-expanded")).toBe("false");
  expect(names()).toEqual(["RolandTR808_bd, Kick drum"]);
  // The sound that was selected can still be played and inserted
  expect(screen.getByRole("region", { name: "Selected sound" }).textContent).toContain("crow");
  // The arrow keys pass over what is hidden
  searchBox().focus();
  press("ArrowDown");
  expect(selected()).toBe("RolandTR808_bd, Kick drum");

  view.unmount();
  render(panel());
  expect(names()).toEqual(["RolandTR808_bd, Kick drum"]);
  // A search looks inside collapsed groups, and has its own
  type("wind");
  expect(names()).toEqual(["wind"]);
  fireEvent.click(heading());
  expect(names()).toEqual([]);
  type("crow");
  expect(names()).toEqual(["crow"]);
  type("");
  expect(names()).toEqual(["RolandTR808_bd, Kick drum"]);
  fireEvent.click(heading());
  expect(names()).toHaveLength(3);
});
