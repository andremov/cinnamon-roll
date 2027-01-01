// The editor works with \n alone, so a file with Windows line endings would
// look edited the moment it is opened. Code is kept the editor's way inside the
// app, and a file keeps its own line endings when it is saved.

/** Text as the editor holds it */
export const toEditorLines = (text: string) => text.replace(/\r\n?/g, "\n");

/** Code for writing over a file that holds `existing`, with the line endings that file uses */
export function toFileLines(code: string, existing: string | null): string {
  const firstBreak = existing?.match(/\r\n|\n/)?.[0];
  return firstBreak === "\r\n" ? code.replace(/\r?\n/g, "\r\n") : code;
}
