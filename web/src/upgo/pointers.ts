import { POINTER_KEYS, type PointerKey, type Pointers } from "./types";

/** Pointers as editable text: one `key: line` per line, in upgo's key order. */
export function formatPointers(p: Pointers | undefined): string {
  return POINTER_KEYS.flatMap((k) => (p?.[k] ?? []).map((line) => `${k}: ${line}`)).join("\n");
}

/** Text back to pointers. `bad` is the first line that names no known key. */
export function parsePointers(text: string): { pointers: Pointers; bad?: string } {
  const pointers: Pointers = {};
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const at = line.indexOf(":");
    const key = line.slice(0, at).trim() as PointerKey;
    const value = line.slice(at + 1).trim();
    if (at < 0 || !POINTER_KEYS.includes(key) || !value) return { pointers, bad: line };
    (pointers[key] ??= []).push(value);
  }
  // upgo's key order, so an unchanged set compares equal.
  return { pointers: Object.fromEntries(POINTER_KEYS.filter((k) => pointers[k]).map((k) => [k, pointers[k]])) };
}
