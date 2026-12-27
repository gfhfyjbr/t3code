import { T, useGT, useMessages } from "gt-react";
import { ArrowRightIcon, ArrowUpRightIcon, MessageSquareIcon, XIcon } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { cn } from "../../lib/utils";
import { WORKSPACE_CARD_CLASS } from "../../workspaceCard";
import { threadRelationshipStatusLabel } from "../chat/ThreadRelationshipIcon";
import { RelativeTime } from "../RelativeTime";
import { Button } from "../ui/button";
import { ScrollArea } from "../ui/scroll-area";
import { Spinner } from "../ui/spinner";
import type {
  AgentGraphEdge,
  AgentGraphMessage,
  AgentGraphMessageKind,
  AgentGraphNode,
} from "./agentGraph.logic";

type MessageCategoryFilter = "all" | "tasks" | "replies" | "live";

const MESSAGE_PREVIEW_CHAR_LIMIT = 240;
const NEWEST_EDGE_PX = 8;
/** One long thread collects hundreds, and each streamed update draws all that are shown. */
const MESSAGES_SHOWN_PER_STEP = 100;

function matchesCategory(message: AgentGraphMessage, filter: MessageCategoryFilter): boolean {
  if (filter === "all") return true;
  if (filter === "tasks") {
    return message.kind === "delegation" || message.kind === "direct_message";
  }
  if (filter === "replies") {
    return (
      message.kind === "result" ||
      message.kind === "error" ||
      message.kind === "stopped" ||
      message.kind === "notification" ||
      message.kind === "progress"
    );
  }
  return message.kind === "live_output";
}

function messageKindBadgeClass(kind: AgentGraphMessageKind): string {
  switch (kind) {
    case "delegation":
      return "bg-primary/12 text-primary";
    case "direct_message":
      return "bg-info/14 text-info";
    case "progress":
    case "live_output":
      return "bg-info/10 text-info";
    case "result":
    case "notification":
      return "bg-success/14 text-success-foreground";
    case "error":
      return "bg-destructive/14 text-destructive";
    case "stopped":
      return "bg-muted text-muted-foreground";
  }
}

export function AgentGraphMessageFeed(props: {
  readonly nodes: ReadonlyArray<AgentGraphNode>;
  readonly edges: ReadonlyArray<AgentGraphEdge>;
  readonly messages: ReadonlyArray<AgentGraphMessage>;
  readonly selectedNodeId: string | null;
  readonly selectedEdgeId: string | null;
  readonly onClearFilter: () => void;
  readonly onOpenNodeById: (nodeId: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [category, setCategory] = useState<MessageCategoryFilter>("all");
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [limit, setLimit] = useState(MESSAGES_SHOWN_PER_STEP);
  const listRef = useRef<HTMLOListElement>(null);
  const followsNewestRef = useRef(true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pins the list's scrollTop to its newest message after each commit until the user scrolls up
  useLayoutEffect(() => {
    const viewport = listRef.current?.parentElement;
    if (viewport && followsNewestRef.current) viewport.scrollTop = viewport.scrollHeight;
  });

  const nodeById = new Map(props.nodes.map((node) => [node.id, node]));
  const selectedNode = props.selectedNodeId ? (nodeById.get(props.selectedNodeId) ?? null) : null;
  const selectedEdge = props.selectedEdgeId
    ? (props.edges.find((edge) => edge.id === props.selectedEdgeId) ?? null)
    : null;
  const selectedEdgeSource = selectedEdge ? (nodeById.get(selectedEdge.sourceId) ?? null) : null;
  const selectedEdgeTarget = selectedEdge ? (nodeById.get(selectedEdge.targetId) ?? null) : null;

  const filteredMessages = props.messages.filter((message) => {
    if (!matchesCategory(message, category)) return false;
    if (selectedEdge !== null) {
      return (
        message.edgeId === selectedEdge.id ||
        (message.fromNodeId === selectedEdge.sourceId &&
          message.toNodeId === selectedEdge.targetId) ||
        (message.fromNodeId === selectedEdge.targetId && message.toNodeId === selectedEdge.sourceId)
      );
    }
    if (selectedNode !== null) {
      return message.fromNodeId === selectedNode.id || message.toNodeId === selectedNode.id;
    }
    return true;
  });

  const hiddenCount = Math.max(0, filteredMessages.length - limit);

  const showEarlier = () => {
    const viewport = listRef.current?.parentElement;
    const distanceFromEnd = viewport ? viewport.scrollHeight - viewport.scrollTop : 0;
    flushSync(() => setLimit(limit + MESSAGES_SHOWN_PER_STEP));
    viewport?.scrollTo({ top: viewport.scrollHeight - distanceFromEnd });
  };

  const messageKindLabel = (kind: AgentGraphMessageKind): string => {
    switch (kind) {
      case "delegation":
        return gt({ context: "agent graph message kind" })`Task`;
      case "progress":
        return gt({ context: "agent graph message kind" })`Progress`;
      case "result":
        return gt({ context: "agent graph message kind" })`Result`;
      case "error":
        return gt({ context: "agent graph message kind" })`Error`;
      case "stopped":
        return threadRelationshipStatusLabel("interrupted", m);
      case "direct_message":
        return gt({ context: "agent graph message kind" })`Message`;
      case "notification":
        return gt({ context: "agent graph message kind" })`Notice`;
      case "live_output":
        return gt({ context: "agent graph message kind" })`Live`;
    }
  };

  const toggleExpanded = (id: string) => {
    // The message grows in place, so its first lines stay under the pointer.
    followsNewestRef.current = false;
    setExpandedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <aside
      aria-label={gt`Agent messages`}
      className={cn(
        "absolute inset-y-0 right-0 z-30 flex h-full w-80 max-w-full shrink-0 flex-col border-l border-border bg-sidebar shadow-lg md:static md:w-88 md:shadow-none cards:ml-2",
        WORKSPACE_CARD_CLASS,
      )}
    >
      <div className="flex flex-col gap-2 border-b border-border/70 px-3 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-sm font-medium text-foreground">
            <MessageSquareIcon aria-hidden className="size-3.5 text-muted-foreground" />
            <span>
              <T>Agent messages</T>
            </span>
            <span className="rounded-full bg-muted px-1.5 py-0.5 font-mono text-2xs tabular-nums text-muted-foreground">
              {filteredMessages.length}
            </span>
          </div>
          {selectedNode !== null &&
          (selectedNode.threadId !== null || selectedNode.remoteChild !== null) ? (
            <Button
              size="xs"
              variant="outline"
              onClick={() => props.onOpenNodeById(selectedNode.id)}
            >
              <T>Open chat</T>
              <ArrowUpRightIcon className="size-3" />
            </Button>
          ) : null}
        </div>

        {selectedNode || (selectedEdgeSource && selectedEdgeTarget) ? (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-border/80 bg-card px-2 py-1 text-xs">
            <span className="min-w-0 truncate text-foreground">
              {selectedNode
                ? selectedNode.title
                : `${selectedEdgeSource!.title} ⇄ ${selectedEdgeTarget!.title}`}
            </span>
            <Button
              aria-label={gt`Clear message filter`}
              size="icon-micro"
              variant="ghost"
              onClick={props.onClearFilter}
            >
              <XIcon className="size-3" />
            </Button>
          </div>
        ) : null}

        <div className="flex items-center gap-1">
          {(
            [
              ["all", gt({ context: "message filter tab" })`All`],
              ["tasks", gt({ context: "message filter tab" })`Tasks`],
              ["replies", gt({ context: "message filter tab" })`Replies`],
              ["live", gt({ context: "message filter tab" })`Live`],
            ] as const
          ).map(([value, label]) => (
            <Button
              key={value}
              size="xs"
              variant={category === value ? "secondary" : "ghost"}
              onClick={() => setCategory(value)}
            >
              {label}
            </Button>
          ))}
        </div>
      </div>

      <ScrollArea
        scrollFade
        className="min-h-0 flex-1"
        onScrollCapture={(event) => {
          const { scrollHeight, scrollTop, clientHeight } = event.target as HTMLElement;
          followsNewestRef.current = scrollHeight - scrollTop - clientHeight <= NEWEST_EDGE_PX;
        }}
      >
        {filteredMessages.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-1.5 px-4 py-10 text-center text-xs text-muted-foreground">
            <MessageSquareIcon aria-hidden className="size-5 opacity-50" />
            <p className="font-medium text-foreground/80">
              <T>No messages to show</T>
            </p>
            <p>
              <T>
                Delegated prompts, replies, direct inter-agent messages, and live output appear here
                automatically.
              </T>
            </p>
          </div>
        ) : (
          <ol ref={listRef} className="flex flex-col gap-2 p-2.5">
            {hiddenCount > 0 ? (
              <li>
                <Button className="w-full" size="xs" variant="ghost" onClick={showEarlier}>
                  {gt`Show ${{ count: Math.min(hiddenCount, MESSAGES_SHOWN_PER_STEP) }} more`}
                </Button>
              </li>
            ) : null}
            {filteredMessages.slice(-limit).map((message) => {
              const isLong = message.text.length > MESSAGE_PREVIEW_CHAR_LIMIT;
              const expanded = expandedIds.has(message.id);
              const displayedText =
                isLong && !expanded
                  ? `${message.text.slice(0, MESSAGE_PREVIEW_CHAR_LIMIT).trimEnd()}…`
                  : message.text;
              const fromNode = nodeById.get(message.fromNodeId);
              const toNode = nodeById.get(message.toNodeId);
              const fromClickable =
                fromNode !== undefined &&
                (fromNode.threadId !== null || fromNode.remoteChild !== null);
              const toClickable =
                toNode !== undefined && (toNode.threadId !== null || toNode.remoteChild !== null);

              return (
                <li
                  key={message.id}
                  className="flex flex-col gap-1.5 rounded-xl border border-border/80 bg-card p-2.5 text-xs shadow-xs/5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1 text-2xs font-medium">
                      {fromClickable ? (
                        <button
                          type="button"
                          onClick={() => props.onOpenNodeById(message.fromNodeId)}
                          className="min-w-0 cursor-pointer truncate rounded px-1 py-0.5 text-foreground transition-colors hover:bg-accent"
                        >
                          {message.fromTitle}
                        </button>
                      ) : (
                        <span className="min-w-0 truncate text-foreground">
                          {message.fromTitle}
                        </span>
                      )}
                      {message.toNodeId !== message.fromNodeId ? (
                        <>
                          <ArrowRightIcon
                            aria-hidden
                            className="size-2.5 shrink-0 text-muted-foreground"
                          />
                          {toClickable ? (
                            <button
                              type="button"
                              onClick={() => props.onOpenNodeById(message.toNodeId)}
                              className="min-w-0 cursor-pointer truncate rounded px-1 py-0.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                            >
                              {message.toTitle}
                            </button>
                          ) : (
                            <span className="min-w-0 truncate text-muted-foreground">
                              {message.toTitle}
                            </span>
                          )}
                        </>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {message.streaming ? <Spinner size="xs" /> : null}
                      <span
                        className={cn(
                          "rounded-full px-1.5 py-0.5 text-2xs font-medium",
                          messageKindBadgeClass(message.kind),
                        )}
                      >
                        {messageKindLabel(message.kind)}
                      </span>
                    </div>
                  </div>

                  {displayedText === "" ? null : (
                    <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-foreground/90">
                      {displayedText}
                    </p>
                  )}

                  <div className="flex items-center justify-between gap-2 text-2xs text-muted-foreground">
                    <span>
                      {message.timestampIso ? (
                        <RelativeTime timestamp={message.timestampIso} />
                      ) : null}
                    </span>
                    {isLong ? (
                      <button
                        type="button"
                        onClick={() => toggleExpanded(message.id)}
                        className="cursor-pointer font-medium text-muted-foreground transition-colors hover:text-foreground"
                      >
                        {expanded ? gt`Show less` : gt`Show more`}
                      </button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </ScrollArea>
    </aside>
  );
}
