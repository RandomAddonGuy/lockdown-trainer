import { afterEach, describe, expect, it, vi } from 'vitest';
import { load, save } from '../src/store';

describe('saved preferences', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('fall back when storage is missing or refuses (private windows, sandboxed previews)', () => {
    vi.stubGlobal('localStorage', undefined);
    expect(load('x', { a: 1 })).toEqual({ a: 1 });
    expect(() => save('x', 1)).not.toThrow();
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('SecurityError'); },
      setItem: () => { throw new Error('QuotaExceededError'); },
    });
    expect(load('x', 7)).toBe(7);
    expect(() => save('x', 1)).not.toThrow();
  });

  it('round-trip as JSON, and ignore a value that does not parse', () => {
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) });
    save('prefs', { sprint: true });
    expect(load('prefs', {})).toEqual({ sprint: true });
    kept.set('broken', '{oops');
    expect(load('broken', 'fallback')).toBe('fallback');
    expect(load('missing', 3)).toBe(3);
  });
});
