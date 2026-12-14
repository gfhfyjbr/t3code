import { useSyncExternalStore } from "react";

const SIDEBAR_LAYOUT_STYLE_STORAGE_KEY = "t3code:sidebar-layout-style:v1";

export type SidebarLayoutStyle = "cards" | "classic";

export const DEFAULT_SIDEBAR_LAYOUT_STYLE: SidebarLayoutStyle = "cards";

let cachedInitialized = false;
let cachedRaw: string | null = null;
let cachedValue: SidebarLayoutStyle = DEFAULT_SIDEBAR_LAYOUT_STYLE;

const listeners = new Set<() => void>();
let storageListenerInstalled = false;

function emitChange(): void {
  for (const listener of listeners) {
    listener();
  }
}

function parseSidebarLayoutStyle(raw: string | null): SidebarLayoutStyle {
  if (raw === "classic" || raw === "cards") return raw;
  return DEFAULT_SIDEBAR_LAYOUT_STYLE;
}

function readRawFromStorage(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(SIDEBAR_LAYOUT_STYLE_STORAGE_KEY);
  } catch {
    return null;
  }
}

function getSidebarLayoutStyle(): SidebarLayoutStyle {
  if (typeof window === "undefined") {
    return cachedValue;
  }
  const raw = readRawFromStorage();
  if (cachedInitialized && raw === cachedRaw) {
    return cachedValue;
  }
  cachedInitialized = true;
  cachedRaw = raw;
  cachedValue = parseSidebarLayoutStyle(raw);
  return cachedValue;
}

function ensureStorageListener(): void {
  if (storageListenerInstalled || typeof window === "undefined") return;
  storageListenerInstalled = true;
  window.addEventListener("storage", (event) => {
    if (event.key === SIDEBAR_LAYOUT_STYLE_STORAGE_KEY || event.key === null) {
      cachedInitialized = false;
      emitChange();
    }
  });
}

function subscribeSidebarLayoutStyle(listener: () => void): () => void {
  ensureStorageListener();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useSidebarLayoutStyle(): SidebarLayoutStyle {
  return useSyncExternalStore(
    subscribeSidebarLayoutStyle,
    getSidebarLayoutStyle,
    () => DEFAULT_SIDEBAR_LAYOUT_STYLE,
  );
}

export function setSidebarLayoutStyle(style: SidebarLayoutStyle): void {
  cachedInitialized = true;
  cachedRaw = style;
  cachedValue = style;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(SIDEBAR_LAYOUT_STYLE_STORAGE_KEY, style);
    } catch {
      // Keep the in-memory preference if browser storage is unavailable.
    }
  }
  emitChange();
}

export function resetSidebarLayoutStyle(): void {
  setSidebarLayoutStyle(DEFAULT_SIDEBAR_LAYOUT_STYLE);
}
