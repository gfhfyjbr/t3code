import { ScrollArea as ScrollAreaPrimitive } from "@base-ui/react/scroll-area";
import { useAtomValue } from "@effect/atom-react";
import { toServerClock } from "@t3tools/client-runtime/clock";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import { textDirection } from "@t3tools/shared/textDirection";
import * as DateTime from "effect/DateTime";
import { msg, useGT, useMessages } from "gt-react";
import { CornerDownRightIcon } from "lucide-react";
import { useId, useState } from "react";

import { tickTextContent } from "../../lib/tickTextContent";
import { cn } from "../../lib/utils";
import { environmentThreadDetails } from "../../state/threads";
import { formatCompactElapsedSeconds } from "../chat/AgentElapsed";
import { ToolActivityIconView } from "../chat/TimelineToolActivityIcon";
import { RelativeTime } from "../RelativeTime";
import { Button } from "../ui/button";
import { ScrollArea } from "../ui/scroll-area";
import {
  AgentCardActions,
  AgentCardFooter,
  AgentCardHeader,
  AgentRoleBadge,
  type AgentCardActionProps,
} from "./AgentCard";
import {
  AGENT_QUIET_AFTER_MS,
  agentStatusColumns,
  currentAgentStep,
  type AgentStatusColumn,
  type AgentStatusColumnId,
} from "./agentStatusColumns.logic";
import type { AgentGraphNode } from "./agentGraph.logic";

const CARDS_SHOWN_AT_FIRST = 20;
const CARDS_ADDED_PER_CLICK = 50;

const COLUMN_COPY = {
  needs_you: {
    title: msg({ context: "agent board column, agents that wait for the user" })`Needs you`,
    empty: null,
    dotClass: "bg-warning",
  },
  working: {
    title: msg({ context: "agent board column" })`Working`,
    empty: msg("No agent is working right now."),
    dotClass: "bg-info",
  },
  waiting: {
    title: msg({ context: "agent board column, agents that are queued or paused" })`Waiting`,
    empty: null,
    dotClass: "bg-muted-foreground/45",
  },
  stopped: {
    title: msg({ context: "agent board column" })`Failed or stopped`,
    empty: null,
    dotClass: "bg-destructive",
  },
  done: {
    title: msg({ context: "agent board column, agents that finished" })`Done`,
    empty: msg("No agent has finished yet."),
    dotClass: "bg-success",
  },
} as const;

interface AgentStatusColumnsProps extends AgentCardActionProps {
  readonly environmentId: EnvironmentId;
  readonly nodes: ReadonlyArray<AgentGraphNode>;
  /** The threads followed live. An agent without one shows what its shell knows. */
  readonly projections: ReadonlyMap<ThreadId, OrchestrationV2ThreadProjection>;
  readonly projectRoot: string | undefined;
  readonly onOpenNodeChat: (node: AgentGraphNode) => void;
}

export function AgentStatusColumns({ nodes, ...props }: AgentStatusColumnsProps) {
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const idsWithActiveChildren = new Set(
    nodes.flatMap((node) => (node.active && node.parentId !== null ? [node.parentId] : [])),
  );
  return (
    <ScrollArea
      data-testid="agent-status-columns"
      className="flex-1"
      focusRing={false}
      scrollFade="horizontal"
    >
      {/* Columns come and go, and the scroll area only measures again for its own Content. */}
      <ScrollAreaPrimitive.Content className="grid h-full auto-cols-[minmax(15rem,26rem)] grid-flow-col gap-3 p-3">
        {agentStatusColumns(nodes).map((column) => (
          <AgentStatusColumnView
            key={column.id}
            {...props}
            column={column}
            nodeById={nodeById}
            idsWithActiveChildren={idsWithActiveChildren}
          />
        ))}
      </ScrollAreaPrimitive.Content>
    </ScrollArea>
  );
}

interface AgentStatusColumnProps extends Omit<AgentStatusColumnsProps, "nodes"> {
  readonly nodeById: ReadonlyMap<string, AgentGraphNode>;
  readonly idsWithActiveChildren: ReadonlySet<string>;
}

function AgentStatusColumnView({
  column,
  ...props
}: AgentStatusColumnProps & { readonly column: AgentStatusColumn }) {
  const gt = useGT();
  const m = useMessages();
  const headingId = useId();
  const [limit, setLimit] = useState(CARDS_SHOWN_AT_FIRST);
  const copy = COLUMN_COPY[column.id];
  const hiddenCount = Math.max(0, column.nodes.length - limit);
  return (
    <section
      aria-labelledby={headingId}
      data-agent-status-column={column.id}
      className="flex min-h-0 min-w-0 flex-col gap-2"
    >
      <h2 id={headingId} className="flex items-center gap-1.5 px-1 text-xs font-medium">
        <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", copy.dotClass)} />
        <span className="min-w-0 truncate">{m(copy.title)}</span>
        <span className="font-mono text-2xs tabular-nums text-muted-foreground">
          {column.nodes.length}
        </span>
      </h2>
      {column.nodes.length === 0 ? (
        <p className="px-1 text-xs text-muted-foreground">{m(copy.empty ?? "")}</p>
      ) : (
        <ScrollArea className="flex-1" focusRing={false} observeContent radius="none">
          <ul className="flex flex-col gap-2 pb-1">
            {column.nodes.slice(0, limit).map((node) => (
              <AgentStatusCard key={node.id} {...props} columnId={column.id} node={node} />
            ))}
          </ul>
          {hiddenCount > 0 ? (
            <Button
              className="mt-1 w-full"
              size="xs"
              variant="ghost"
              onClick={() => setLimit(limit + CARDS_ADDED_PER_CLICK)}
            >
              {gt`Show ${{ count: Math.min(hiddenCount, CARDS_ADDED_PER_CLICK) }} more`}
            </Button>
          ) : null}
        </ScrollArea>
      )}
    </section>
  );
}

function AgentStatusCard({
  columnId,
  environmentId,
  node,
  nodeById,
  idsWithActiveChildren,
  projections,
  projectRoot,
  onOpenNodeChat,
  ...actions
}: AgentStatusColumnProps & {
  readonly columnId: AgentStatusColumnId;
  readonly node: AgentGraphNode;
}) {
  const gt = useGT();
  const parent = node.parentId === null ? undefined : nodeById.get(node.parentId);
  const projection = node.threadId === null ? undefined : projections.get(node.threadId);
  const preview = node.request ?? node.latestPreview ?? node.promptPreview;
  const finishedAt =
    columnId === "done" || columnId === "stopped" ? (node.completedAt ?? node.updatedAt) : null;
  return (
    <li
      data-agent-status-card={node.id}
      className={cn(
        "relative flex flex-col gap-2 rounded-xl border bg-card p-2.5 shadow-xs/5 transition-colors",
        actions.selectedNodeId === node.id
          ? "border-primary ring-2 ring-inset ring-ring/45"
          : node.attention !== null
            ? "border-warning/75 hover:border-warning"
            : "border-border/80 hover:border-foreground/30",
      )}
    >
      <AgentCardHeader
        environmentId={environmentId}
        node={node}
        title={
          <div className="flex min-w-0 items-start gap-1.5">
            <button
              type="button"
              className="min-w-0 flex-1 cursor-pointer text-start text-sm font-medium text-foreground outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
              onClick={() => onOpenNodeChat(node)}
            >
              <span className="line-clamp-2" dir={textDirection(node.title)}>
                {node.title}
              </span>
            </button>
            {node.kind === "subagent" || node.kind === "workflow_member" ? null : (
              <AgentRoleBadge node={node} />
            )}
          </div>
        }
      />
      {parent !== undefined && parent.kind !== "root" ? (
        <p className="flex min-w-0 items-center gap-1 text-2xs text-muted-foreground">
          <CornerDownRightIcon aria-hidden className="size-3 shrink-0" />
          <span className="truncate" dir="auto">
            {gt`Started by ${{ title: parent.title }}`}
          </span>
        </p>
      ) : null}
      {columnId === "working" && projection !== undefined ? (
        <AgentActivity
          environmentId={environmentId}
          projection={projection}
          projectRoot={projectRoot}
          waitsForChildren={idsWithActiveChildren.has(node.id)}
        />
      ) : null}
      {preview === null ? null : (
        <p
          className={cn(
            "line-clamp-3 text-xs leading-4",
            node.request === null ? "text-muted-foreground" : "text-foreground/90",
            // Holds the card's height while a new message streams in.
            columnId === "working" && "min-h-12",
          )}
          dir="auto"
        >
          {preview}
        </p>
      )}
      <AgentCardFooter
        node={node}
        lead={
          finishedAt === null ? null : (
            <span className="shrink-0 tabular-nums">
              <RelativeTime timestamp={finishedAt} />
            </span>
          )
        }
      >
        <div className="relative flex shrink-0 items-center gap-1">
          <AgentCardActions node={node} {...actions} />
        </div>
      </AgentCardFooter>
    </li>
  );
}

/** What a working agent is doing, read from its own thread. */
function AgentActivity({
  environmentId,
  projection,
  projectRoot,
  waitsForChildren,
}: {
  readonly environmentId: EnvironmentId;
  readonly projection: OrchestrationV2ThreadProjection;
  readonly projectRoot: string | undefined;
  readonly waitsForChildren: boolean;
}) {
  const m = useMessages();
  // A cached or reconnecting thread is old, not quiet.
  const live =
    useAtomValue(
      environmentThreadDetails.statusAtom(scopeThreadRef(environmentId, projection.thread.id)),
    ) === "live";
  const step = currentAgentStep(projection, projectRoot, m);
  const lastEventAtMs = DateTime.toEpochMillis(projection.updatedAt);
  return (
    <>
      <p className="flex min-w-0 items-center gap-1.5 text-xs text-foreground/80">
        <ToolActivityIconView
          icon={undefined}
          fallbackName={step.icon}
          className="size-3.5 shrink-0"
          muted
        />
        <span className="truncate" dir="auto">
          {step.label}
        </span>
      </p>
      {live && !waitsForChildren ? (
        <p
          ref={tickTextContent((nowMs) => {
            const quietMs = toServerClock(environmentId, nowMs) - lastEventAtMs;
            return quietMs < AGENT_QUIET_AFTER_MS
              ? ""
              : m(
                  msg`No activity for ${{ duration: formatCompactElapsedSeconds(quietMs / 1000, m) }}`,
                );
          }, true)}
          className="text-2xs text-warning-foreground empty:hidden"
        />
      ) : null}
    </>
  );
}
