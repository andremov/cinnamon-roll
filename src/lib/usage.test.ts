import { beforeEach, expect, it, vi } from "vitest";

const project = vi.hoisted(() => ({ POSTHOG_KEY: "phc_test", POSTHOG_HOST: "https://posthog.test" }));
vi.mock("./posthog", () => project);
vi.mock("@tauri-apps/api/app", () => ({ getVersion: async () => "1.2.3" }));
vi.mock("../native", () => ({ isTauri: true, isWindows: true, isMac: false }));
vi.mock("../theme", () => ({ getAppTheme: () => ({ id: "daylight" }) }));

const send = vi.fn();
const SHARE_KEY = "strudel-desktop.shareUsage";
const ID_KEY = "strudel-desktop.usageId";

/** The module as it is after starting the app */
async function launch(key = "phc_test") {
  project.POSTHOG_KEY = key;
  vi.resetModules();
  return import("./usage");
}
const sentEvents = () => send.mock.calls.map(([, { body }]) => JSON.parse(body));

beforeEach(() => {
  send.mockReset().mockResolvedValue(new Response("{}"));
  vi.stubGlobal("fetch", send);
  vi.stubEnv("DEV", false);
});

it("sends nothing and makes no id before the question is answered", async () => {
  const { reportUsage } = await launch();
  await reportUsage("app_opened");
  await reportUsage("pattern_played");
  expect(send).not.toHaveBeenCalled();
  expect(localStorage.getItem(ID_KEY)).toBeNull();
});

it("sends nothing after a no", async () => {
  const { reportUsage, setShareUsage } = await launch();
  setShareUsage(false);
  await reportUsage("pattern_played");
  expect(send).not.toHaveBeenCalled();
});

it("counts the launch as soon as the answer is yes, with only the listed details", async () => {
  const { setShareUsage } = await launch();
  setShareUsage(true);
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  expect(send.mock.calls[0][0]).toBe("https://posthog.test/i/v0/e/");
  expect(sentEvents()).toEqual([
    {
      api_key: "phc_test",
      event: "app_opened",
      distinct_id: localStorage.getItem(ID_KEY),
      properties: {
        app_version: "1.2.3",
        os: "Windows",
        theme: "daylight",
        $process_person_profile: false,
        $geoip_disable: true,
      },
    },
  ]);
});

it("sends each event once per launch, under the same id", async () => {
  localStorage.setItem(SHARE_KEY, "1");
  for (let launches = 0; launches < 2; launches++) {
    const { reportUsage } = await launch();
    await reportUsage("pattern_played");
    await reportUsage("pattern_played");
  }
  expect(sentEvents().map(({ event }) => event)).toEqual(["pattern_played", "pattern_played"]);
  expect(new Set(sentEvents().map(({ distinct_id }) => distinct_id)).size).toBe(1);
});

it("forgets the id when turned off", async () => {
  localStorage.setItem(SHARE_KEY, "1");
  const { reportUsage, setShareUsage } = await launch();
  await reportUsage("app_opened");
  setShareUsage(false);
  await reportUsage("pattern_played");
  expect(send).toHaveBeenCalledTimes(1);
  expect(localStorage.getItem(ID_KEY)).toBeNull();
});

it("says nothing when offline", async () => {
  localStorage.setItem(SHARE_KEY, "1");
  send.mockRejectedValue(new TypeError("Failed to fetch"));
  const { reportUsage } = await launch();
  await expect(reportUsage("app_opened")).resolves.toBeUndefined();
});

it("is not there without a project key", async () => {
  localStorage.setItem(SHARE_KEY, "1");
  const { reportUsage, usageAvailable } = await launch("");
  await reportUsage("app_opened");
  expect(usageAvailable).toBe(false);
  expect(send).not.toHaveBeenCalled();
});
