import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage } from "./lib/storage";

export type AgentGraphOrientation = "top-down" | "left-right";
export type AgentView = "graph" | "board";

interface AgentGraphStoreState {
  readonly open: boolean;
  readonly focusRef: ScopedThreadRef | null;
  /** The view shown last. Entry points name it, so the next click opens what they say. */
  readonly view: AgentView;
  readonly orientation: AgentGraphOrientation;
  openView: (focusRef?: ScopedThreadRef | null, view?: AgentView) => void;
  closeView: () => void;
  setView: (view: AgentView) => void;
  setFocusRef: (focusRef: ScopedThreadRef | null) => void;
  setOrientation: (orientation: AgentGraphOrientation) => void;
}

export const useAgentGraphStore = create<AgentGraphStoreState>()(
  persist(
    (set) => ({
      open: false,
      focusRef: null,
      view: "graph",
      orientation: "top-down",
      openView: (focusRef, view) =>
        set((state) => ({
          open: true,
          focusRef: focusRef === undefined ? state.focusRef : focusRef,
          view: view ?? state.view,
        })),
      closeView: () => set({ open: false }),
      setView: (view) => set({ view }),
      setFocusRef: (focusRef) => set({ focusRef }),
      setOrientation: (orientation) => set({ orientation }),
    }),
    {
      name: "t3code:agent-view:v1",
      storage: createJSONStorage(() =>
        resolveStorage(typeof window === "undefined" ? undefined : window.localStorage),
      ),
      partialize: (state) => ({ view: state.view }),
      merge: (persisted, current) => ({
        ...current,
        view: (persisted as { view?: unknown } | undefined)?.view === "board" ? "board" : "graph",
      }),
    },
  ),
);

/** Opens the agents overlay in `view`, or in the one shown last. */
export function openAgentView(focusRef?: ScopedThreadRef | null, view?: AgentView): void {
  useAgentGraphStore.getState().openView(focusRef, view);
}

export function closeAgentView(): void {
  useAgentGraphStore.getState().closeView();
}
