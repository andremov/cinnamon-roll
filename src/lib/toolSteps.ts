// Says in plain words what the assistant did, from the one-line record the chat
// keeps of each tool call, such as "strudel play draft.strudel" or "Read beat.strudel".

/** The file the assistant writes new code to on its way into the editor (see agent.rs) */
const DRAFT = "draft.strudel";

const fileIn = (text: string) =>
  text
    .replace(/^["']|["']$/g, "")
    .split(/[\\/]/)
    .pop()!;

/** What a step did, and what to say if it failed */
function describe(call: string): [done: string, failed: string] {
  const [name, ...rest] = call.split(/\s+/);
  if (name === "strudel") {
    const [command, ...words] = rest;
    const argument = words.join(" ");
    switch (command) {
      case "status":
        return ["Checked what is open", "Could not check what is open"];
      case "code":
        return ["Read your pattern", "Could not read your pattern"];
      case "set-code":
        return ["Updated the editor", "Could not update the editor"];
      case "play":
        return argument
          ? ["Played the new version", "The new version did not play"]
          : ["Played the pattern", "The pattern did not play"];
      case "stop":
        return ["Stopped playback", "Could not stop playback"];
      case "logs":
        return ["Checked the console", "Could not check the console"];
      case "open":
        return [`Opened ${fileIn(argument)}`, `Could not open ${fileIn(argument)}`];
      case "save":
        return ["Saved the pattern", "Could not save the pattern"];
      case "sounds":
        return [
          argument ? `Looked up "${argument.replace(/["']/g, "")}" sounds` : "Looked up sounds",
          "Could not look up sounds",
        ];
    }
  }
  if (name === "WebSearch") {
    const query = rest.join(" ");
    return [query ? `Searched the web for "${query}"` : "Searched the web", "Could not search the web"];
  }
  if (name === "WebFetch") {
    const site = rest.join(" ") || "a web page";
    return [`Read ${site}`, `Could not read ${site}`];
  }
  const target = fileIn(rest.join(" "));
  if (target === DRAFT) {
    if (name === "Read") return ["Read its draft", "Could not read its draft"];
    if (name === "Write" || name === "Edit") return ["Wrote a new version", "Could not write a new version"];
  }
  if (target) {
    if (name === "Read") return [`Read ${target}`, `Could not read ${target}`];
    if (name === "Write") return [`Wrote ${target}`, `Could not write ${target}`];
    if (name === "Edit") return [`Edited ${target}`, `Could not edit ${target}`];
    if (name === "Glob" || name === "Grep") return ["Searched the folder", "Could not search the folder"];
  }
  return [`Ran ${call}`, `Could not run ${call}`];
}

export const stepDone = (call: string) => describe(call)[0];
export const stepFailed = (call: string) => describe(call)[1];

/** Several steps on one line: "Read your pattern, wrote a new version, played the new version" */
export function summarizeSteps(calls: string[]): string {
  const steps = [...new Set(calls.map(stepDone))];
  return steps.map((step, index) => (index === 0 ? step : step[0].toLowerCase() + step.slice(1))).join(", ");
}
