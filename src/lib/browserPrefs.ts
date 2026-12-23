/** Small per-browser UI preferences. Storage can be blocked or full, so both calls never throw. */
export function readJson(key: string): unknown {
  try {
    const raw = window.localStorage?.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function writeJson(key: string, value: unknown): void {
  try {
    window.localStorage?.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage errors
  }
}
