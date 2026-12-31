// Messages offered in a chat that has none yet, chosen to suit what is in the editor

const DRUMS = /\b(bd|sd|hh|oh|cp|rim|tr[789]0[789])\b/i;
const BASS = /bass|\b[a-g][b#s]?[12]\b/i;

/** Nothing but comments and blank lines */
const isBlank = (code: string) =>
  code
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "")
    .trim() === "";

export function startersFor(
  code: string,
  { isExample, hasError }: { isExample: boolean; hasError: boolean }
): string[] {
  if (isBlank(code)) {
    return [
      "Write a drum beat I can build on",
      "Write a slow, ambient pattern",
      "Write a chord progression with a bassline",
      "Show me what Strudel can do in a few lines",
    ];
  }
  // The pattern every new tab starts with, which is there to be replaced or learned from
  if (isExample) {
    return [
      "Explain how this pattern works",
      "Write a drum beat I can build on",
      "Write a slow, ambient pattern",
      "Make this pattern more varied",
    ];
  }
  return [
    ...(hasError ? ["Find and fix the error in this pattern"] : []),
    ...(DRUMS.test(code) ? [] : ["Add drums to this pattern"]),
    ...(BASS.test(code) ? [] : ["Add a bassline to this pattern"]),
    "Make this pattern more varied",
    "Explain how this pattern works",
    "Add a breakdown and a build-up",
  ].slice(0, 4);
}
