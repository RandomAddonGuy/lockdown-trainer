// Saved preferences. localStorage may be missing or refuse (private windows, sandboxed previews
// such as a claude.ai artifact, a full disk): then the pages just don't remember.

export function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

export function save(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // not remembered this time
  }
}
