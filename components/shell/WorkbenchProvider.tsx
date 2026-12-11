"use client";

import { createContext, useCallback, useContext, useState, useSyncExternalStore, type Dispatch, type ReactNode, type SetStateAction } from "react";

class SessionDrafts {
  private values = new Map<string, unknown>();
  private listeners = new Map<string, Set<() => void>>();
  get<T>(key: string): T | undefined { return this.values.get(key) as T | undefined; }
  set<T>(key: string, value: T) {
    this.values.set(key, value);
    this.listeners.get(key)?.forEach((listener) => listener());
  }
  subscribe(key: string, listener: () => void) {
    if (!this.listeners.has(key)) this.listeners.set(key, new Set());
    this.listeners.get(key)!.add(listener);
    return () => { this.listeners.get(key)?.delete(listener); };
  }
}
const Context = createContext<SessionDrafts | null>(null);

/** Per-browser-layout memory only: no URLs, storage, network or server singleton. */
export function WorkbenchProvider({ children }: { children: ReactNode }) {
  const [session] = useState(() => new SessionDrafts());
  return <Context.Provider value={session}>{children}</Context.Provider>;
}

export function useWorkbench() {
  const session = useContext(Context);
  if (!session) throw new Error("WorkbenchProvider is required");
  return session;
}

export function useSessionDraft<T>(key: string, initialValue: T | (() => T)): [T, Dispatch<SetStateAction<T>>] {
  const session = useWorkbench();
  const [initial] = useState(initialValue);
  const subscribe = useCallback((listener: () => void) => session.subscribe(key, listener), [session, key]);
  const getSnapshot = useCallback(() => session.get<T>(key) ?? initial, [session, key, initial]);
  const value = useSyncExternalStore(subscribe, getSnapshot, () => initial);
  const setValue = useCallback<Dispatch<SetStateAction<T>>>((next) => {
    const previous = session.get<T>(key) ?? initial;
    session.set(key, typeof next === "function" ? (next as (value: T) => T)(previous) : next);
  }, [session, key, initial]);
  return [value, setValue];
}
