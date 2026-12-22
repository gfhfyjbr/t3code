import { useSyncExternalStore } from "react";

import type { CustomContextMenuEntry } from "./components/customContextMenu.logic";

export interface CustomContextMenuRequest {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly ownerWindow: Window;
  readonly portalContainer: HTMLElement | null | undefined;
  readonly openedFromKeyboard: boolean;
  readonly entries: ReadonlyArray<CustomContextMenuEntry>;
  readonly onClose?: (() => void) | undefined;
}

let activeRequest: CustomContextMenuRequest | null = null;
let nextRequestId = 1;
const listeners = new Set<() => void>();

function emitChange(): void {
  for (const listener of listeners) {
    listener();
  }
}

function getCustomContextMenuState(): CustomContextMenuRequest | null {
  return activeRequest;
}

export function isCustomContextMenuOpen(): boolean {
  return activeRequest !== null;
}

export function openCustomContextMenu(request: Omit<CustomContextMenuRequest, "id">): void {
  const previous = activeRequest;
  activeRequest = {
    ...request,
    id: nextRequestId++,
  };
  previous?.onClose?.();
  emitChange();
}

export function closeCustomContextMenu(): void {
  if (activeRequest === null) return;
  const previous = activeRequest;
  activeRequest = null;
  previous.onClose?.();
  emitChange();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useCustomContextMenuState(): CustomContextMenuRequest | null {
  return useSyncExternalStore(subscribe, getCustomContextMenuState, () => null);
}
