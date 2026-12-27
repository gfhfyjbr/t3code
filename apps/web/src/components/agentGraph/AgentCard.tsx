import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT, useMessages } from "gt-react";
import { BotIcon, GitBranchIcon, GitForkIcon, MessageSquareIcon, SquareIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "../../lib/utils";
import { AgentElapsed } from "../chat/AgentElapsed";
import {
  ThreadRelationshipIcon,
  threadRelationshipStatusLabel,
} from "../chat/ThreadRelationshipIcon";
import { EnvironmentSubagentAvatar } from "../chat/V2LifecycleRow";
import { RelativeTime } from "../RelativeTime";
import { Button } from "../ui/button";
import { MiddleTruncate } from "../ui/middle-truncate";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Spinner } from "../ui/spinner";
import type { AgentGraphNode } from "./agentGraph.logic";

function statusTextClass(node: AgentGraphNode): string {
  if (node.attention !== null) return "text-warning-foreground";
  if (node.shownStatus === "failed") return "text-destructive";
  if (node.shownStatus === "running") return "text-info";
  return "text-muted-foreground";
}

function AgentAvatar({
  environmentId,
  node,
}: {
  readonly environmentId: EnvironmentId;
  readonly node: AgentGraphNode;
}) {
  return node.providerInstanceId ? (
    <EnvironmentSubagentAvatar
      environmentId={environmentId}
      providerInstanceId={node.providerInstanceId}
      driver={node.driver}
      remote={node.remoteChild ?? undefined}
      status={node.shownStatus}
    />
  ) : (
    <span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-border/70 bg-muted">
      <ThreadRelationshipIcon
        driver={node.driver}
        fallbackIcon={BotIcon}
        status={node.shownStatus}
      />
    </span>
  );
}

export function AgentRoleBadge({ node }: { readonly node: AgentGraphNode }) {
  const gt = useGT();
  return (
    <span
      className={cn(
        "shrink-0 rounded-full px-1.5 py-0.5 text-2xs font-medium",
        node.kind === "root" ? "bg-primary/12 text-primary" : "bg-muted text-muted-foreground",
      )}
    >
      {node.kind === "root"
        ? gt({ context: "agent graph node role" })`Parent`
        : node.kind === "workflow"
          ? gt({ context: "agent graph node role" })`Workflow`
          : node.kind === "remote"
            ? (node.remoteChild?.label ?? gt({ context: "agent graph node role" })`Remote`)
            : gt({ context: "agent graph node role" })`Subagent`}
    </span>
  );
}

/** Who the agent is and how it is doing. Each view brings its own `title`, which opens the chat. */
export function AgentCardHeader({
  environmentId,
  node,
  title,
}: {
  readonly environmentId: EnvironmentId;
  readonly node: AgentGraphNode;
  readonly title: ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  const { status, startedAt, completedAt } = node;
  return (
    <div className="flex min-w-0 items-start gap-2.5">
      <AgentAvatar environmentId={environmentId} node={node} />
      <div className="min-w-0 flex-1">
        {title}
        <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-2xs text-muted-foreground">
          <span
            className={cn(
              "inline-flex shrink-0 items-center gap-1 font-medium",
              statusTextClass(node),
            )}
          >
            {node.attention === null && node.shownStatus === "running" ? (
              <Spinner size="xs" />
            ) : null}
            {node.attention === "approval"
              ? gt`Needs approval`
              : node.attention === "user_input"
                ? gt`Needs input`
                : threadRelationshipStatusLabel(node.shownStatus, m)}
          </span>
          {startedAt ? (
            <>
              <span aria-hidden>·</span>
              <span className="shrink-0 tabular-nums">
                <AgentElapsed
                  environmentId={environmentId}
                  agent={{ status, startedAt, completedAt }}
                  compact
                />
              </span>
            </>
          ) : node.updatedAt ? (
            <>
              <span aria-hidden>·</span>
              <span className="shrink-0 tabular-nums">
                <RelativeTime timestamp={node.updatedAt} />
              </span>
            </>
          ) : null}
          {node.modelLabel ? (
            <>
              <span aria-hidden>·</span>
              <span className="min-w-0 truncate">{node.modelLabel}</span>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** `lead` and what the agent has around it, then `children` at the end of the row. */
export function AgentCardFooter({
  node,
  lead,
  children,
}: {
  readonly node: AgentGraphNode;
  readonly lead?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-1.5 text-2xs text-muted-foreground">
      <div className="flex min-w-0 items-center gap-2">
        {lead}
        {node.branchLabel ? (
          <span className="inline-flex min-w-0 max-w-24 items-center gap-0.5 font-mono">
            <GitBranchIcon aria-hidden className="size-2.5 shrink-0" />
            <MiddleTruncate value={node.branchLabel} showTitle={false} />
          </span>
        ) : null}
        {node.childCount > 0 ? (
          <span className="inline-flex shrink-0 items-center gap-0.5 tabular-nums">
            <GitForkIcon aria-hidden className="size-3" />
            {node.childCount}
          </span>
        ) : null}
      </div>
      {children}
    </div>
  );
}

export interface AgentCardActionProps {
  readonly selectedNodeId: string | null;
  readonly stoppingNodeId: string | null;
  readonly canStopNode: (node: AgentGraphNode) => boolean;
  readonly onInspectNode: (node: AgentGraphNode) => void;
  readonly onStopNode: (node: AgentGraphNode) => void;
}

/** Filters the message feed to this agent, and stops it while it runs. */
export function AgentCardActions({
  node,
  selectedNodeId,
  stoppingNodeId,
  canStopNode,
  onInspectNode,
  onStopNode,
}: AgentCardActionProps & { readonly node: AgentGraphNode }) {
  const gt = useGT();
  const selected = selectedNodeId === node.id;
  return (
    <>
      <SharedTooltipTrigger
        render={
          <Button
            aria-label={gt`Inspect messages for ${{ title: node.title }}`}
            aria-pressed={selected}
            size="micro"
            variant={selected ? "secondary" : "ghost"}
            onClick={(event) => {
              event.stopPropagation();
              onInspectNode(node);
            }}
          >
            <MessageSquareIcon className="size-3" />
            <span className="tabular-nums">{node.messageCount}</span>
          </Button>
        }
        label={gt`Show only this agent's messages`}
      />
      {canStopNode(node) ? (
        <SharedTooltipTrigger
          render={
            <Button
              aria-label={gt`Stop ${{ title: node.title }}`}
              disabled={stoppingNodeId !== null}
              size="icon-micro"
              variant="ghost"
              onClick={(event) => {
                event.stopPropagation();
                onStopNode(node);
              }}
            >
              {stoppingNodeId === node.id ? (
                <Spinner size="xs" />
              ) : (
                <SquareIcon className="size-2.5 fill-current text-destructive" />
              )}
            </Button>
          }
          label={gt`Stop agent`}
        />
      ) : null}
    </>
  );
}
