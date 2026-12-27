import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { create } from "zustand";

export type AgentGraphOrientation = "top-down" | "left-right";

interface AgentGraphStoreState {
  readonly open: boolean;
  readonly focusRef: ScopedThreadRef | null;
  readonly orientation: AgentGraphOrientation;
  openGraph: (focusRef?: ScopedThreadRef | null) => void;
  closeGraph: () => void;
  toggleGraph: (focusRef?: ScopedThreadRef | null) => void;
  setFocusRef: (focusRef: ScopedThreadRef | null) => void;
  setOrientation: (orientation: AgentGraphOrientation) => void;
}

export const useAgentGraphStore = create<AgentGraphStoreState>((set) => ({
  open: false,
  focusRef: null,
  orientation: "top-down",
  openGraph: (focusRef) =>
    set((state) => ({
      open: true,
      focusRef: focusRef === undefined ? state.focusRef : focusRef,
    })),
  closeGraph: () => set({ open: false }),
  toggleGraph: (focusRef) =>
    set((state) =>
      state.open
        ? { open: false }
        : {
            open: true,
            focusRef: focusRef === undefined ? state.focusRef : focusRef,
          },
    ),
  setFocusRef: (focusRef) => set({ focusRef }),
  setOrientation: (orientation) => set({ orientation }),
}));

export function openAgentGraph(focusRef?: ScopedThreadRef | null): void {
  useAgentGraphStore.getState().openGraph(focusRef);
}

export function closeAgentGraph(): void {
  useAgentGraphStore.getState().closeGraph();
}
