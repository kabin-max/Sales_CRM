/**
 * What each page showed last, so going back to it shows that at once while the
 * page reads the current records. It is held in memory only, for the person
 * signed in now: anyone else, or the same person with another role, starts empty.
 */
import { useCallback, useReducer, useRef, useState, type SetStateAction } from 'react';
import type { Profile } from '@/types/crm';

/** Filters and dates are part of the keys, so the oldest entries are dropped. */
const MAX_ENTRIES = 300;
const memory = new Map<string, unknown>();
let owner = '';
let generation = 0;

export function clearPageMemory(): void {
  generation += 1;
  memory.clear();
}

export function setPageMemoryOwner(profile: Profile | null): void {
  const next = profile
    ? [profile.id, profile.role, profile.department_code, profile.org_role, profile.status].join('|')
    : '';
  if (next === owner) return;
  owner = next;
  clearPageMemory();
}

function remember(key: string, value: unknown): void {
  memory.delete(key);
  memory.set(key, value);
  if (memory.size > MAX_ENTRIES) memory.delete(memory.keys().next().value as string);
}

const isRemembered = (key: string | null): key is string => key !== null && memory.has(key);

/**
 * `useState` for loaded records. A page that was open before starts with the
 * value it had. When `key` changes to one not seen yet, the value on screen
 * stays until the new one is set. With a `null` key nothing is remembered.
 */
export function usePageState<T>(key: string | null, initial: T | (() => T)): [T, (next: SetStateAction<T>) => void] {
  const mountedIn = useRef(generation).current;
  const [slot, setSlot] = useState<{ key: string | null; value: T }>(() => ({
    key,
    value: isRemembered(key) ? (memory.get(key) as T) : initial instanceof Function ? initial() : initial,
  }));
  let current = slot;
  if (slot.key !== key) {
    current = { key, value: isRemembered(key) ? (memory.get(key) as T) : slot.value };
    setSlot(current);
  }
  const set = useCallback(
    (next: SetStateAction<T>) =>
      setSlot((prev) => {
        // An answer for filters that are no longer selected.
        if (prev.key !== key) return prev;
        const value = next instanceof Function ? next(prev.value) : next;
        // Never keep an answer that arrives after someone else signed in.
        if (key !== null && mountedIn === generation) remember(key, value);
        return { key, value };
      }),
    [key, mountedIn]
  );
  return [current.value, set];
}

/**
 * The loading flag that goes with `usePageState(key)`: `loading` is true only
 * while there is nothing to show for that key. `busy` is true during every
 * read, for a refresh button.
 */
export function usePageLoading(key: string | null): [loading: boolean, setLoading: (busy: boolean) => void, busy: boolean] {
  const [, update] = useReducer((n: number) => n + 1, 0);
  const state = useRef({ key, busy: true });
  if (state.current.key !== key) state.current = { key, busy: true };
  const set = useCallback(
    (busy: boolean) => {
      if (state.current.key !== key || state.current.busy === busy) return;
      state.current.busy = busy;
      update();
    },
    [key]
  );
  const { busy } = state.current;
  return [busy && !isRemembered(key), set, busy];
}
