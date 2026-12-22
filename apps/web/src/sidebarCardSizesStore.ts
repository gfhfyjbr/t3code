import { useSyncExternalStore } from "react";

const SIDEBAR_CARD_SIZES_STORAGE_KEY = "t3code:sidebar-card-sizes:v1";

export const SIDEBAR_BANNER_MIN_HEIGHT = 40;
export const SIDEBAR_BANNER_MAX_HEIGHT = 280;
export const SIDEBAR_TOP_SPOTLIGHT_MIN_HEIGHT = 56;
const SIDEBAR_TOP_SPOTLIGHT_FALLBACK_MAX_HEIGHT = 480;
export const SIDEBAR_TOP_HEADER_FALLBACK_HEIGHT = 48;
export const SIDEBAR_BOTTOM_CARD_MIN_HEIGHT = 180;
export const SIDEBAR_CARD_GAP_TOTAL = 16;

export interface SidebarCardSizes {
  readonly bannerHeight: number | null;
  readonly topSpotlightHeight: number | null;
}

export const DEFAULT_SIDEBAR_CARD_SIZES: SidebarCardSizes = {
  bannerHeight: null,
  topSpotlightHeight: null,
};

let cachedInitialized = false;
let cachedRaw: string | null = null;
let cachedValue: SidebarCardSizes = DEFAULT_SIDEBAR_CARD_SIZES;

const listeners = new Set<() => void>();
let storageListenerInstalled = false;

function emitChange(): void {
  for (const listener of listeners) {
    listener();
  }
}

function parsePositiveHeight(value: unknown, min: number, max: number): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.round(Math.min(max, Math.max(min, value)));
}

function parseSidebarCardSizes(raw: string | null): SidebarCardSizes {
  if (!raw) return DEFAULT_SIDEBAR_CARD_SIZES;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return DEFAULT_SIDEBAR_CARD_SIZES;
    const record = parsed as Record<string, unknown>;
    const bannerHeight = parsePositiveHeight(
      record.bannerHeight,
      SIDEBAR_BANNER_MIN_HEIGHT,
      SIDEBAR_BANNER_MAX_HEIGHT,
    );
    const topSpotlightHeight = parsePositiveHeight(
      record.topSpotlightHeight,
      SIDEBAR_TOP_SPOTLIGHT_MIN_HEIGHT,
      1200,
    );
    if (bannerHeight === null && topSpotlightHeight === null) {
      return DEFAULT_SIDEBAR_CARD_SIZES;
    }
    return { bannerHeight, topSpotlightHeight };
  } catch {
    return DEFAULT_SIDEBAR_CARD_SIZES;
  }
}

function serializeSidebarCardSizes(sizes: SidebarCardSizes): string | null {
  if (sizes.bannerHeight === null && sizes.topSpotlightHeight === null) {
    return null;
  }
  return JSON.stringify(sizes);
}

function readRawFromStorage(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(SIDEBAR_CARD_SIZES_STORAGE_KEY);
  } catch {
    return null;
  }
}

function getSidebarCardSizes(): SidebarCardSizes {
  if (typeof window === "undefined") {
    return cachedValue;
  }
  const raw = readRawFromStorage();
  if (cachedInitialized && raw === cachedRaw) {
    return cachedValue;
  }
  cachedInitialized = true;
  cachedRaw = raw;
  cachedValue = parseSidebarCardSizes(raw);
  return cachedValue;
}

function ensureStorageListener(): void {
  if (storageListenerInstalled || typeof window === "undefined") return;
  storageListenerInstalled = true;
  window.addEventListener("storage", (event) => {
    if (event.key === SIDEBAR_CARD_SIZES_STORAGE_KEY || event.key === null) {
      cachedInitialized = false;
      emitChange();
    }
  });
}

function subscribeSidebarCardSizes(listener: () => void): () => void {
  ensureStorageListener();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function writeSidebarCardSizes(next: SidebarCardSizes): void {
  const serialized = serializeSidebarCardSizes(next);
  cachedInitialized = true;
  cachedRaw = serialized;
  cachedValue = serialized === null ? DEFAULT_SIDEBAR_CARD_SIZES : next;
  if (typeof window !== "undefined") {
    try {
      if (serialized === null) {
        window.localStorage.removeItem(SIDEBAR_CARD_SIZES_STORAGE_KEY);
      } else {
        window.localStorage.setItem(SIDEBAR_CARD_SIZES_STORAGE_KEY, serialized);
      }
    } catch {
      // Keep the in-memory preference if browser storage is unavailable.
    }
  }
  emitChange();
}

export function clampSidebarBannerHeight(input: {
  readonly rawHeight: number;
  readonly containerHeight: number | null;
  readonly topCardOccupiedHeight: number;
}): number {
  const { rawHeight, containerHeight, topCardOccupiedHeight } = input;
  const maxByContainer =
    containerHeight !== null && containerHeight > 0
      ? Math.max(
          SIDEBAR_BANNER_MIN_HEIGHT,
          containerHeight -
            SIDEBAR_BOTTOM_CARD_MIN_HEIGHT -
            topCardOccupiedHeight -
            SIDEBAR_CARD_GAP_TOTAL,
        )
      : SIDEBAR_BANNER_MAX_HEIGHT;
  const upperBound = Math.min(SIDEBAR_BANNER_MAX_HEIGHT, maxByContainer);
  return Math.round(Math.min(upperBound, Math.max(SIDEBAR_BANNER_MIN_HEIGHT, rawHeight)));
}

export function clampSidebarTopSpotlightHeight(input: {
  readonly rawHeight: number;
  readonly containerHeight: number | null;
  readonly bannerOccupiedHeight: number;
  readonly topHeaderHeight: number;
}): number {
  const { rawHeight, containerHeight, bannerOccupiedHeight, topHeaderHeight } = input;
  const maxHeight =
    containerHeight !== null && containerHeight > 0
      ? Math.max(
          SIDEBAR_TOP_SPOTLIGHT_MIN_HEIGHT,
          containerHeight -
            SIDEBAR_BOTTOM_CARD_MIN_HEIGHT -
            bannerOccupiedHeight -
            topHeaderHeight -
            SIDEBAR_CARD_GAP_TOTAL,
        )
      : SIDEBAR_TOP_SPOTLIGHT_FALLBACK_MAX_HEIGHT;
  return Math.round(Math.min(maxHeight, Math.max(SIDEBAR_TOP_SPOTLIGHT_MIN_HEIGHT, rawHeight)));
}

export function resolveEffectiveSidebarCardHeights(input: {
  readonly sizes: SidebarCardSizes;
  readonly containerHeight: number | null;
  readonly showTopSpotlight: boolean;
  readonly defaultBannerHeight?: number;
  readonly topHeaderHeight?: number;
}): SidebarCardSizes {
  const {
    sizes,
    containerHeight,
    showTopSpotlight,
    defaultBannerHeight = 96,
    topHeaderHeight = SIDEBAR_TOP_HEADER_FALLBACK_HEIGHT,
  } = input;

  const bannerHeight =
    sizes.bannerHeight === null
      ? null
      : clampSidebarBannerHeight({
          rawHeight: sizes.bannerHeight,
          containerHeight,
          topCardOccupiedHeight:
            topHeaderHeight + (showTopSpotlight ? SIDEBAR_TOP_SPOTLIGHT_MIN_HEIGHT : 0),
        });

  const bannerOccupiedHeight = bannerHeight ?? defaultBannerHeight;
  const topSpotlightHeight =
    !showTopSpotlight || sizes.topSpotlightHeight === null
      ? null
      : clampSidebarTopSpotlightHeight({
          rawHeight: sizes.topSpotlightHeight,
          containerHeight,
          bannerOccupiedHeight,
          topHeaderHeight,
        });

  return { bannerHeight, topSpotlightHeight };
}

export function hasCustomSidebarCardSizes(sizes: SidebarCardSizes): boolean {
  return sizes.bannerHeight !== null || sizes.topSpotlightHeight !== null;
}

export function useSidebarCardSizes(): SidebarCardSizes {
  return useSyncExternalStore(
    subscribeSidebarCardSizes,
    getSidebarCardSizes,
    () => DEFAULT_SIDEBAR_CARD_SIZES,
  );
}

export function setSidebarBannerHeight(height: number | null): void {
  const current = getSidebarCardSizes();
  const nextHeight =
    height === null
      ? null
      : parsePositiveHeight(height, SIDEBAR_BANNER_MIN_HEIGHT, SIDEBAR_BANNER_MAX_HEIGHT);
  if (current.bannerHeight === nextHeight) return;
  writeSidebarCardSizes({
    ...current,
    bannerHeight: nextHeight,
  });
}

export function setSidebarTopSpotlightHeight(height: number | null): void {
  const current = getSidebarCardSizes();
  const nextHeight =
    height === null ? null : parsePositiveHeight(height, SIDEBAR_TOP_SPOTLIGHT_MIN_HEIGHT, 1200);
  if (current.topSpotlightHeight === nextHeight) return;
  writeSidebarCardSizes({
    ...current,
    topSpotlightHeight: nextHeight,
  });
}

export function resetSidebarCardSizes(): void {
  writeSidebarCardSizes(DEFAULT_SIDEBAR_CARD_SIZES);
}
