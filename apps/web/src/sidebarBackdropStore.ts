import * as Schema from "effect/Schema";
import { useSyncExternalStore } from "react";
import { create } from "zustand";

import { normalizeCustomSidebarBackdropUrl } from "./lib/customSidebarBackdropImage";

const SIDEBAR_BACKDROP_STORAGE_KEY = "t3code:sidebar-backdrop:v1";

export const MIN_SIDEBAR_BACKDROP_POSITION = 0;
export const MAX_SIDEBAR_BACKDROP_POSITION = 100;
export const DEFAULT_SIDEBAR_BACKDROP_POSITION = 50;

export const MIN_SIDEBAR_BACKDROP_SCALE = 100;
export const MAX_SIDEBAR_BACKDROP_SCALE = 250;
export const DEFAULT_SIDEBAR_BACKDROP_SCALE = 100;

export const MIN_SIDEBAR_BACKDROP_OPACITY = 25;
export const MAX_SIDEBAR_BACKDROP_OPACITY = 100;
export const DEFAULT_SIDEBAR_BACKDROP_OPACITY = 100;

export const MIN_SIDEBAR_BACKDROP_BLUR = 0;
export const MAX_SIDEBAR_BACKDROP_BLUR = 12;
export const DEFAULT_SIDEBAR_BACKDROP_BLUR = 0;

const CustomSidebarBackdropSchema = Schema.Struct({
  src: Schema.String,
  positionX: Schema.Number,
  positionY: Schema.Number,
  scale: Schema.Number,
  opacity: Schema.Number,
  blur: Schema.Number,
});

export type CustomSidebarBackdrop = typeof CustomSidebarBackdropSchema.Type;

export function createDefaultCustomSidebarBackdrop(src: string): CustomSidebarBackdrop {
  return {
    src,
    positionX: DEFAULT_SIDEBAR_BACKDROP_POSITION,
    positionY: DEFAULT_SIDEBAR_BACKDROP_POSITION,
    scale: DEFAULT_SIDEBAR_BACKDROP_SCALE,
    opacity: DEFAULT_SIDEBAR_BACKDROP_OPACITY,
    blur: DEFAULT_SIDEBAR_BACKDROP_BLUR,
  };
}

function clampInt(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function sanitizeCustomSidebarBackdrop(
  value: CustomSidebarBackdrop | null,
): CustomSidebarBackdrop | null {
  if (value === null) return null;
  const src = normalizeCustomSidebarBackdropUrl(value.src);
  if (src === null) return null;
  return {
    src,
    positionX: clampInt(
      value.positionX,
      MIN_SIDEBAR_BACKDROP_POSITION,
      MAX_SIDEBAR_BACKDROP_POSITION,
      DEFAULT_SIDEBAR_BACKDROP_POSITION,
    ),
    positionY: clampInt(
      value.positionY,
      MIN_SIDEBAR_BACKDROP_POSITION,
      MAX_SIDEBAR_BACKDROP_POSITION,
      DEFAULT_SIDEBAR_BACKDROP_POSITION,
    ),
    scale: clampInt(
      value.scale,
      MIN_SIDEBAR_BACKDROP_SCALE,
      MAX_SIDEBAR_BACKDROP_SCALE,
      DEFAULT_SIDEBAR_BACKDROP_SCALE,
    ),
    opacity: clampInt(
      value.opacity,
      MIN_SIDEBAR_BACKDROP_OPACITY,
      MAX_SIDEBAR_BACKDROP_OPACITY,
      DEFAULT_SIDEBAR_BACKDROP_OPACITY,
    ),
    blur: clampInt(
      value.blur,
      MIN_SIDEBAR_BACKDROP_BLUR,
      MAX_SIDEBAR_BACKDROP_BLUR,
      DEFAULT_SIDEBAR_BACKDROP_BLUR,
    ),
  };
}

export function hasDefaultCustomSidebarBackdropFraming(backdrop: CustomSidebarBackdrop): boolean {
  return (
    backdrop.positionX === DEFAULT_SIDEBAR_BACKDROP_POSITION &&
    backdrop.positionY === DEFAULT_SIDEBAR_BACKDROP_POSITION &&
    backdrop.scale === DEFAULT_SIDEBAR_BACKDROP_SCALE &&
    backdrop.opacity === DEFAULT_SIDEBAR_BACKDROP_OPACITY &&
    backdrop.blur === DEFAULT_SIDEBAR_BACKDROP_BLUR
  );
}

const decodeStoredBackdrop = Schema.decodeUnknownSync(
  Schema.fromJsonString(CustomSidebarBackdropSchema),
);
const encodeStoredBackdrop = Schema.encodeSync(Schema.fromJsonString(CustomSidebarBackdropSchema));

let savedCacheInitialized = false;
let savedCacheRaw: string | null = null;
let savedCacheValue: CustomSidebarBackdrop | null = null;

// `undefined` means no live preview is active; `null` previews the default (no custom image).
let previewOverride: CustomSidebarBackdrop | null | undefined = undefined;

const listeners = new Set<() => void>();
let storageListenerInstalled = false;

function emitChange(): void {
  for (const listener of listeners) {
    listener();
  }
}

function readRawFromStorage(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(SIDEBAR_BACKDROP_STORAGE_KEY);
  } catch {
    return null;
  }
}

function parseRawBackdrop(raw: string | null): CustomSidebarBackdrop | null {
  if (raw === null) return null;
  try {
    return sanitizeCustomSidebarBackdrop(decodeStoredBackdrop(raw));
  } catch {
    return null;
  }
}

export function getSavedCustomSidebarBackdrop(): CustomSidebarBackdrop | null {
  if (typeof window === "undefined") {
    return savedCacheValue;
  }
  const raw = readRawFromStorage();
  if (savedCacheInitialized && raw === savedCacheRaw) {
    return savedCacheValue;
  }
  savedCacheInitialized = true;
  savedCacheRaw = raw;
  savedCacheValue = parseRawBackdrop(raw);
  return savedCacheValue;
}

function getEffectiveCustomSidebarBackdrop(): CustomSidebarBackdrop | null {
  if (previewOverride !== undefined) {
    return previewOverride;
  }
  return getSavedCustomSidebarBackdrop();
}

function ensureStorageListener(): void {
  if (storageListenerInstalled || typeof window === "undefined") return;
  storageListenerInstalled = true;
  window.addEventListener("storage", (event) => {
    if (event.key === SIDEBAR_BACKDROP_STORAGE_KEY || event.key === null) {
      savedCacheInitialized = false;
      emitChange();
    }
  });
}

function subscribeCustomSidebarBackdrop(listener: () => void): () => void {
  ensureStorageListener();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useCustomSidebarBackdrop(): CustomSidebarBackdrop | null {
  return useSyncExternalStore(
    subscribeCustomSidebarBackdrop,
    getEffectiveCustomSidebarBackdrop,
    () => null,
  );
}

export function useSavedCustomSidebarBackdrop(): CustomSidebarBackdrop | null {
  return useSyncExternalStore(
    subscribeCustomSidebarBackdrop,
    getSavedCustomSidebarBackdrop,
    () => null,
  );
}

export function setCustomSidebarBackdropPreview(
  preview: CustomSidebarBackdrop | null | undefined,
): void {
  const next = preview === undefined ? undefined : sanitizeCustomSidebarBackdrop(preview);
  previewOverride = next;
  emitChange();
}

export function saveCustomSidebarBackdrop(backdrop: CustomSidebarBackdrop | null): boolean {
  const sanitized = sanitizeCustomSidebarBackdrop(backdrop);
  if (typeof window === "undefined") {
    savedCacheInitialized = true;
    savedCacheRaw = sanitized ? encodeStoredBackdrop(sanitized) : null;
    savedCacheValue = sanitized;
    previewOverride = undefined;
    emitChange();
    return true;
  }
  try {
    if (sanitized === null) {
      window.localStorage.removeItem(SIDEBAR_BACKDROP_STORAGE_KEY);
      savedCacheInitialized = true;
      savedCacheRaw = null;
      savedCacheValue = null;
    } else {
      const encoded = encodeStoredBackdrop(sanitized);
      window.localStorage.setItem(SIDEBAR_BACKDROP_STORAGE_KEY, encoded);
      savedCacheInitialized = true;
      savedCacheRaw = encoded;
      savedCacheValue = sanitized;
    }
    previewOverride = undefined;
    emitChange();
    return true;
  } catch {
    return false;
  }
}

export function clearCustomSidebarBackdrop(): boolean {
  return saveCustomSidebarBackdrop(null);
}

type SidebarBackdropDialogStore = {
  sessionId: number | null;
  openDialog: () => void;
  closeDialog: () => void;
};

let nextDialogSessionId = 0;

export const useSidebarBackdropDialogStore = create<SidebarBackdropDialogStore>((set) => ({
  sessionId: null,
  openDialog: () => set({ sessionId: ++nextDialogSessionId }),
  closeDialog: () => set({ sessionId: null }),
}));

export function openSidebarBackdropDialog(): void {
  useSidebarBackdropDialogStore.getState().openDialog();
}

export function closeSidebarBackdropDialog(): void {
  setCustomSidebarBackdropPreview(undefined);
  useSidebarBackdropDialogStore.getState().closeDialog();
}
