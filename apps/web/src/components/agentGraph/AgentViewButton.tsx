import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT, useMessages } from "gt-react";

import { openAgentView, useAgentGraphStore } from "../../agentGraphStore";
import { useSessionBoard } from "../../state/board";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { AGENT_VIEWS } from "./agentViews";

/** Opens the agents overlay. It shows up with the first subagent, or the first thing on the board. */
export function AgentViewButton({
  threadRef,
  hasAgents,
  hasActiveAgents,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly hasAgents: boolean;
  readonly hasActiveAgents: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const board = useSessionBoard(threadRef);
  const lastView = useAgentGraphStore((state) => state.view);
  if (!hasAgents && (board === null || board.cards.length + board.tasks.length === 0)) return null;

  const waiting = (board?.cards ?? []).filter(
    ({ content }) => content.type === "question" && content.answer === null,
  ).length;
  // The status columns do not show what an agent asked on the board.
  const view = waiting > 0 && lastView === "status" ? "cards" : lastView;
  const { icon: Icon, label, openLabel } = AGENT_VIEWS[view];
  const action =
    waiting > 0
      ? gt`${{ action: m(openLabel) }}. Questions for you: ${{ count: waiting }}`
      : m(openLabel);
  return (
    <div className="shrink-0 [-webkit-app-region:no-drag]">
      <SharedTooltipTrigger
        render={
          <Button
            aria-label={action}
            size="xs"
            variant="ghost"
            onClick={() => openAgentView(threadRef, view)}
          />
        }
        label={action}
        side="bottom"
      >
        <Icon className="size-3.5" />
        <span className="hidden sm:inline">{m(label)}</span>
        {waiting > 0 ? (
          <Badge size="sm" variant="warning">
            {waiting}
          </Badge>
        ) : hasActiveAgents ? (
          <span aria-hidden className="size-1.5 rounded-full bg-info" />
        ) : null}
      </SharedTooltipTrigger>
    </div>
  );
}
