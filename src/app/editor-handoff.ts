/** Preserve all work done while the rich editor downloads as a real undo group.
 * Indices are UTF-16 offsets, the same coordinate system as both text editors. */
export function handoffEdit(before: string, after: string) {
  if (before === after) return null;
  let start = 0, fromEnd = before.length, toEnd = after.length;
  while (start < fromEnd && start < toEnd && before.charCodeAt(start) === after.charCodeAt(start)) start++;
  while (fromEnd > start && toEnd > start && before.charCodeAt(fromEnd - 1) === after.charCodeAt(toEnd - 1)) {
    fromEnd--; toEnd--;
  }
  return { selection: { start, end: fromEnd }, insert: after.slice(start, toEnd) };
}
