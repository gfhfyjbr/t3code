import { msg } from "gt-react";
import { NetworkIcon, SquareKanbanIcon } from "lucide-react";

import { useAgentGraphStore } from "../../agentGraphStore";

/** How the overlay's switch and the places that open it name each view. */
export const AGENT_VIEWS = {
  graph: {
    icon: NetworkIcon,
    label: msg("Graph"),
    title: msg("Agent graph"),
    openLabel: msg("Open agent graph"),
  },
  board: {
    icon: SquareKanbanIcon,
    label: msg({ context: "view that shows agents as cards in status columns" })`Board`,
    title: msg("Agent board"),
    openLabel: msg("Open agent board"),
  },
} as const;

/** The view a click on an entry point opens. */
export function useAgentViewEntry() {
  return AGENT_VIEWS[useAgentGraphStore((state) => state.view)];
}
