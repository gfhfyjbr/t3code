import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerProvider } from "@t3tools/contracts/server";
import { T, useGT, useMessages } from "gt-react";
import {
  ArrowDownIcon,
  ArrowRightIcon,
  ArrowUpIcon,
  ArrowUpRightIcon,
  BotIcon,
  GitBranchIcon,
  GitForkIcon,
  MessageSquareIcon,
  SquareIcon,
} from "lucide-react";
import { type CSSProperties, type PointerEvent, type WheelEvent, useRef, useState } from "react";

import type { AgentGraphOrientation } from "../../agentGraphStore";
import { cn } from "../../lib/utils";
import { RelativeTime } from "../RelativeTime";
import { Button } from "../ui/button";
import { MiddleTruncate } from "../ui/middle-truncate";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Spinner } from "../ui/spinner";
import { AgentElapsed } from "../chat/AgentElapsed";
import {
  ThreadRelationshipIcon,
  threadRelationshipStatusLabel,
} from "../chat/ThreadRelationshipIcon";
import { EnvironmentSubagentAvatar } from "../chat/V2LifecycleRow";
import {
  AGENT_GRAPH_NODE_HEIGHT,
  AGENT_GRAPH_NODE_WIDTH,
  type AgentGraphEdge,
  type AgentGraphLayout,
  type AgentGraphNode,
} from "./agentGraph.logic";

const DRAG_THRESHOLD_PX = 6;
const MIN_ZOOM = 0.3;
const MAX_ZOOM = 1.8;

interface CanvasPanSession {
  readonly pointerId: number;
  readonly startClientX: number;
  readonly startClientY: number;
  readonly originX: number;
  readonly originY: number;
}

interface NodeDragSession {
  readonly nodeId: string;
  readonly pointerId: number;
  readonly startClientX: number;
  readonly startClientY: number;
  readonly lastClientX: number;
  readonly lastClientY: number;
  moved: boolean;
}

function edgeStrokeClass(edge: AgentGraphEdge, selected: boolean): string {
  if (selected) return "stroke-primary";
  if (edge.status === "failed") return "stroke-destructive/80";
  if (edge.status === "waiting") return "stroke-warning/80";
  if (edge.active) return "stroke-info";
  return "stroke-border";
}

function edgeMarkerId(edge: AgentGraphEdge, selected: boolean): string {
  if (selected) return "agent-graph-arrow-selected";
  if (edge.status === "failed") return "agent-graph-arrow-failed";
  if (edge.status === "waiting") return "agent-graph-arrow-waiting";
  if (edge.active) return "agent-graph-arrow-active";
  return "agent-graph-arrow-default";
}

function nodeCardBorderClass(node: AgentGraphNode, selected: boolean): string {
  if (selected) return "border-primary ring-2 ring-inset ring-ring/45";
  if (node.attention !== null) return "border-warning/75";
  if (node.status === "failed") return "border-destructive/70";
  if (node.active) return "border-info/65";
  if (node.kind === "root") return "border-primary/40";
  return "border-border";
}

function nodeStatusTextClass(node: AgentGraphNode): string {
  if (node.attention !== null) return "text-warning-foreground";
  if (node.status === "failed") return "text-destructive";
  if (node.active) return "text-info";
  return "text-muted-foreground";
}

export function AgentGraphCanvas(props: {
  readonly environmentId: EnvironmentId;
  readonly layout: AgentGraphLayout;
  readonly orientation: AgentGraphOrientation;
  readonly zoom: number;
  readonly pan: { readonly x: number; readonly y: number };
  readonly selectedNodeId: string | null;
  readonly selectedEdgeId: string | null;
  readonly providersByEnvironment: ReadonlyMap<string, ReadonlyArray<ServerProvider>>;
  readonly stoppingNodeId: string | null;
  readonly canStopNode: (node: AgentGraphNode) => boolean;
  readonly onPanChange: (next: { readonly x: number; readonly y: number }) => void;
  readonly onZoomChange: (
    nextZoom: number,
    nextPan?: { readonly x: number; readonly y: number },
  ) => void;
  readonly onNodeDrag: (nodeId: string, deltaX: number, deltaY: number) => void;
  readonly onOpenNodeChat: (node: AgentGraphNode) => void;
  readonly onSelectNode: (nodeId: string | null) => void;
  readonly onSelectEdge: (edgeId: string | null) => void;
  readonly onStopNode: (node: AgentGraphNode) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const viewportRef = useRef<HTMLDivElement>(null);
  const panSessionRef = useRef<CanvasPanSession | null>(null);
  const nodeDragRef = useRef<NodeDragSession | null>(null);
  const [isPanning, setIsPanning] = useState(false);
  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);

  const handleViewportPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    if ((event.target as HTMLElement).closest("[data-agent-graph-interactive]")) {
      return;
    }
    panSessionRef.current = {
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      originX: props.pan.x,
      originY: props.pan.y,
    };
    setIsPanning(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handleViewportPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const session = panSessionRef.current;
    if (!session || session.pointerId !== event.pointerId) return;
    props.onPanChange({
      x: session.originX + (event.clientX - session.startClientX),
      y: session.originY + (event.clientY - session.startClientY),
    });
  };

  const handleViewportPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const session = panSessionRef.current;
    if (!session || session.pointerId !== event.pointerId) return;
    const moved =
      Math.hypot(event.clientX - session.startClientX, event.clientY - session.startClientY) >=
      DRAG_THRESHOLD_PX;
    panSessionRef.current = null;
    setIsPanning(false);
    if (!moved) {
      props.onSelectNode(null);
      props.onSelectEdge(null);
    }
  };

  const handleWheel = (event: WheelEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      const rect = viewportRef.current?.getBoundingClientRect();
      const factor = event.deltaY < 0 ? 1.1 : 0.91;
      const nextZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, props.zoom * factor));
      if (rect && nextZoom !== props.zoom) {
        const cursorX = event.clientX - rect.left;
        const cursorY = event.clientY - rect.top;
        const scaleRatio = nextZoom / props.zoom;
        props.onZoomChange(nextZoom, {
          x: cursorX - (cursorX - props.pan.x) * scaleRatio,
          y: cursorY - (cursorY - props.pan.y) * scaleRatio,
        });
      } else {
        props.onZoomChange(nextZoom);
      }
      return;
    }
    props.onPanChange({
      x: props.pan.x - event.deltaX,
      y: props.pan.y - event.deltaY,
    });
  };

  const handleNodePointerDown = (node: AgentGraphNode, event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    if ((event.target as HTMLElement).closest("[data-agent-graph-node-action]")) {
      return;
    }
    event.stopPropagation();
    nodeDragRef.current = {
      nodeId: node.id,
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      lastClientX: event.clientX,
      lastClientY: event.clientY,
      moved: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handleNodePointerMove = (node: AgentGraphNode, event: PointerEvent<HTMLDivElement>) => {
    const drag = nodeDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId || drag.nodeId !== node.id) return;
    const totalDistance = Math.hypot(
      event.clientX - drag.startClientX,
      event.clientY - drag.startClientY,
    );
    if (!drag.moved && totalDistance >= DRAG_THRESHOLD_PX) {
      drag.moved = true;
      setDraggingNodeId(node.id);
    }
    if (!drag.moved) return;
    const deltaX = (event.clientX - drag.lastClientX) / props.zoom;
    const deltaY = (event.clientY - drag.lastClientY) / props.zoom;
    nodeDragRef.current = {
      ...drag,
      lastClientX: event.clientX,
      lastClientY: event.clientY,
    };
    props.onNodeDrag(node.id, deltaX, deltaY);
  };

  const handleNodePointerUp = (node: AgentGraphNode, event: PointerEvent<HTMLDivElement>) => {
    const drag = nodeDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId || drag.nodeId !== node.id) return;
    const wasDrag = drag.moved;
    nodeDragRef.current = null;
    setDraggingNodeId(null);
    if (!wasDrag) {
      props.onOpenNodeChat(node);
    }
  };

  const gridSpacing = Math.max(12, Math.round(24 * props.zoom));
  const dotGridStyle: CSSProperties = {
    backgroundImage:
      "radial-gradient(circle, color-mix(in srgb, var(--foreground) 16%, transparent) 1px, transparent 1px)",
    backgroundSize: `${gridSpacing}px ${gridSpacing}px`,
    backgroundPosition: `${props.pan.x}px ${props.pan.y}px`,
  };
  const stageTransformStyle: CSSProperties = {
    width: `${props.layout.width}px`,
    height: `${props.layout.height}px`,
    transform: `translate(${props.pan.x}px, ${props.pan.y}px) scale(${props.zoom})`,
    transformOrigin: "0 0",
  };

  return (
    <div
      ref={viewportRef}
      data-testid="agent-graph-canvas"
      className={cn(
        "relative min-h-0 flex-1 overflow-hidden bg-background select-none",
        isPanning ? "cursor-grabbing" : "cursor-grab",
      )}
      style={dotGridStyle}
      onPointerCancel={handleViewportPointerUp}
      onPointerDown={handleViewportPointerDown}
      onPointerMove={handleViewportPointerMove}
      onPointerUp={handleViewportPointerUp}
      onWheel={handleWheel}
    >
      <div className="relative" style={stageTransformStyle}>
        <svg
          aria-hidden
          className="pointer-events-none absolute inset-0 overflow-visible"
          height={props.layout.height}
          width={props.layout.width}
        >
          <defs>
            <marker
              id="agent-graph-arrow-default"
              markerHeight="8"
              markerUnits="strokeWidth"
              markerWidth="8"
              orient="auto"
              refX="6"
              refY="3"
            >
              <path className="fill-border" d="M0,0 L0,6 L7,3 z" />
            </marker>
            <marker
              id="agent-graph-arrow-active"
              markerHeight="8"
              markerUnits="strokeWidth"
              markerWidth="8"
              orient="auto"
              refX="6"
              refY="3"
            >
              <path className="fill-info" d="M0,0 L0,6 L7,3 z" />
            </marker>
            <marker
              id="agent-graph-arrow-waiting"
              markerHeight="8"
              markerUnits="strokeWidth"
              markerWidth="8"
              orient="auto"
              refX="6"
              refY="3"
            >
              <path className="fill-warning" d="M0,0 L0,6 L7,3 z" />
            </marker>
            <marker
              id="agent-graph-arrow-failed"
              markerHeight="8"
              markerUnits="strokeWidth"
              markerWidth="8"
              orient="auto"
              refX="6"
              refY="3"
            >
              <path className="fill-destructive" d="M0,0 L0,6 L7,3 z" />
            </marker>
            <marker
              id="agent-graph-arrow-selected"
              markerHeight="8"
              markerUnits="strokeWidth"
              markerWidth="8"
              orient="auto"
              refX="6"
              refY="3"
            >
              <path className="fill-primary" d="M0,0 L0,6 L7,3 z" />
            </marker>
          </defs>

          {props.layout.edges.map(({ edge, path }) => {
            const selected = props.selectedEdgeId === edge.id;
            return (
              <path
                key={edge.id}
                className={cn("transition-colors", edgeStrokeClass(edge, selected))}
                d={path}
                fill="none"
                markerEnd={`url(#${edgeMarkerId(edge, selected)})`}
                strokeDasharray={edge.active ? "6 4" : undefined}
                strokeWidth={selected ? 2.5 : edge.active ? 2 : 1.5}
              />
            );
          })}
        </svg>

        {props.layout.edges.map(({ edge, midX, midY }) => {
          const selected = props.selectedEdgeId === edge.id;
          const badgeStyle: CSSProperties = {
            left: `${midX}px`,
            top: `${midY}px`,
            transform: "translate(-50%, -50%)",
          };
          const DirectionIcon =
            edge.latestDirection === "up"
              ? ArrowUpIcon
              : props.orientation === "left-right"
                ? ArrowRightIcon
                : ArrowDownIcon;
          return (
            <button
              key={`edge-pill:${edge.id}`}
              type="button"
              data-agent-graph-interactive=""
              aria-label={gt`Filter messages for this link`}
              aria-pressed={selected}
              style={badgeStyle}
              onClick={(event) => {
                event.stopPropagation();
                props.onSelectNode(null);
                props.onSelectEdge(selected ? null : edge.id);
              }}
              className={cn(
                "absolute z-10 inline-flex cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 text-2xs font-medium shadow-xs transition-colors",
                selected
                  ? "border-primary bg-primary text-primary-foreground"
                  : edge.active
                    ? "border-info/50 bg-card text-info hover:border-info"
                    : "border-border bg-card text-muted-foreground hover:border-foreground/30 hover:text-foreground",
              )}
            >
              <DirectionIcon aria-hidden className="size-2.5 shrink-0" />
              <span className="tabular-nums">{edge.messageCount}</span>
            </button>
          );
        })}

        {props.layout.nodes.map(({ node, x, y }) => {
          const selected = props.selectedNodeId === node.id;
          const isDragging = draggingNodeId === node.id;
          const providers = props.providersByEnvironment.get(node.environmentId);
          const provider = providers?.find((entry) => entry.instanceId === node.providerInstanceId);
          const canStop = props.canStopNode(node);
          const canOpenChat = node.threadId !== null || node.remoteChild !== null;
          const statusLabel =
            node.attention === "approval"
              ? gt`Needs approval`
              : node.attention === "user_input"
                ? gt`Needs input`
                : threadRelationshipStatusLabel(node.status, m);
          const roleLabel =
            node.kind === "root"
              ? gt({ context: "agent graph node role" })`Parent`
              : node.kind === "workflow"
                ? gt({ context: "agent graph node role" })`Workflow`
                : node.kind === "remote"
                  ? (node.remoteChild?.label ?? gt({ context: "agent graph node role" })`Remote`)
                  : gt({ context: "agent graph node role" })`Subagent`;
          const nodeStyle: CSSProperties = {
            left: `${x}px`,
            top: `${y}px`,
            width: `${AGENT_GRAPH_NODE_WIDTH}px`,
            height: `${AGENT_GRAPH_NODE_HEIGHT}px`,
          };
          const elapsedAgent = {
            status: node.status,
            startedAt: node.startedAt,
            completedAt: node.completedAt,
          };

          return (
            <div
              key={node.id}
              role="button"
              tabIndex={0}
              data-agent-graph-interactive=""
              data-agent-graph-node={node.id}
              style={nodeStyle}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  props.onOpenNodeChat(node);
                }
              }}
              onPointerCancel={(event) => handleNodePointerUp(node, event)}
              onPointerDown={(event) => handleNodePointerDown(node, event)}
              onPointerMove={(event) => handleNodePointerMove(node, event)}
              onPointerUp={(event) => handleNodePointerUp(node, event)}
              className={cn(
                "group/graph-node absolute z-20 flex cursor-pointer flex-col justify-between overflow-hidden rounded-2xl border bg-card p-2.5 text-left shadow-sm transition-[border-color,box-shadow] outline-none hover:border-foreground/30 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                nodeCardBorderClass(node, selected),
                isDragging && "z-30 cursor-grabbing shadow-md",
              )}
            >
              <div className="flex min-w-0 items-start gap-2.5">
                {node.providerInstanceId ? (
                  <EnvironmentSubagentAvatar
                    environmentId={props.environmentId}
                    providerInstanceId={node.providerInstanceId}
                    driver={node.driver}
                    remote={node.remoteChild ?? undefined}
                    status={node.status}
                  />
                ) : (
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-border/70 bg-muted">
                    <ThreadRelationshipIcon
                      driver={node.driver}
                      provider={provider}
                      fallbackIcon={BotIcon}
                      status={node.status}
                    />
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
                      {node.title}
                    </span>
                    <span
                      className={cn(
                        "shrink-0 rounded-full px-1.5 py-0.5 text-2xs font-medium",
                        node.kind === "root"
                          ? "bg-primary/12 text-primary"
                          : "bg-muted text-muted-foreground",
                      )}
                    >
                      {roleLabel}
                    </span>
                  </div>
                  <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-2xs text-muted-foreground">
                    <span
                      className={cn(
                        "inline-flex shrink-0 items-center gap-1 font-medium",
                        nodeStatusTextClass(node),
                      )}
                    >
                      {node.active ? <Spinner size="xs" /> : null}
                      {statusLabel}
                    </span>
                    {node.startedAt ? (
                      <>
                        <span aria-hidden>·</span>
                        <span className="shrink-0 tabular-nums">
                          <AgentElapsed
                            environmentId={props.environmentId}
                            agent={elapsedAgent}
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

              <p className="line-clamp-2 min-h-8 text-xs leading-4 text-muted-foreground">
                {node.latestPreview ??
                  node.promptPreview ??
                  (node.active ? gt`Working…` : gt`Click to open conversation`)}
              </p>

              <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-1.5 text-2xs text-muted-foreground">
                <div className="flex min-w-0 items-center gap-2">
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
                  <span className="inline-flex shrink-0 items-center gap-0.5 tabular-nums">
                    <MessageSquareIcon aria-hidden className="size-3" />
                    {node.messageCount}
                  </span>
                </div>

                <div className="flex shrink-0 items-center gap-1" data-agent-graph-node-action="">
                  <SharedTooltipTrigger
                    render={
                      <Button
                        aria-label={gt`Inspect messages for ${{ title: node.title }}`}
                        size="icon-micro"
                        variant={selected ? "secondary" : "ghost"}
                        onClick={(event) => {
                          event.stopPropagation();
                          props.onSelectEdge(null);
                          props.onSelectNode(selected ? null : node.id);
                        }}
                      >
                        <MessageSquareIcon className="size-3" />
                      </Button>
                    }
                    label={gt`Filter messages for this node`}
                  />
                  {canStop ? (
                    <SharedTooltipTrigger
                      render={
                        <Button
                          aria-label={gt`Stop ${{ title: node.title }}`}
                          disabled={props.stoppingNodeId !== null}
                          size="icon-micro"
                          variant="ghost"
                          onClick={(event) => {
                            event.stopPropagation();
                            props.onStopNode(node);
                          }}
                        >
                          {props.stoppingNodeId === node.id ? (
                            <Spinner size="xs" />
                          ) : (
                            <SquareIcon className="size-2.5 fill-current text-destructive" />
                          )}
                        </Button>
                      }
                      label={gt`Stop agent`}
                    />
                  ) : null}
                  {canOpenChat ? (
                    <span className="inline-flex items-center gap-0.5 font-medium text-foreground/75 transition-colors group-hover/graph-node:text-foreground">
                      <T context="action on agent graph node">Chat</T>
                      <ArrowUpRightIcon aria-hidden className="size-3" />
                    </span>
                  ) : null}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
