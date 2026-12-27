import { msg } from "gt-react";
import { GalleryVerticalEndIcon, NetworkIcon, SquareKanbanIcon } from "lucide-react";

import { useAgentGraphStore } from "../../agentGraphStore";

/** How the overlay's switch and the places that open it name each view. */
export const AGENT_VIEWS = {
  graph: {
    icon: NetworkIcon,
    label: msg("Graph"),
    title: msg("Agent graph"),
    openLabel: msg("Open agent graph"),
  },
  cards: {
    icon: GalleryVerticalEndIcon,
    label: msg({ context: "view that lists what agents put on the board" })`Cards`,
    title: msg("Agent cards"),
    openLabel: msg("Open agent cards"),
  },
  status: {
    icon: SquareKanbanIcon,
    label: msg({ context: "view that shows agents as cards in status columns" })`Status`,
    title: msg("Agent status"),
    openLabel: msg("Open agent status"),
  },
} as const;

/** The view a click on an entry point opens. */
export function useAgentViewEntry() {
  return AGENT_VIEWS[useAgentGraphStore((state) => state.view)];
}
