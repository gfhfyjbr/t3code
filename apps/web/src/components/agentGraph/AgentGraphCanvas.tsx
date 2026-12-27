import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { BoardArrow, BoardMark } from "@t3tools/contracts/board";
import { T, useGT } from "gt-react";
import { ArrowDownIcon, ArrowRightIcon, ArrowUpIcon, ArrowUpRightIcon } from "lucide-react";
import {
  type ComponentProps,
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
  type WheelEvent,
  useRef,
  useState,
} from "react";

import type { AgentGraphOrientation } from "../../agentGraphStore";
import { observeResize } from "../../lib/observeResize";
import { cn } from "../../lib/utils";
import {
  AgentCardActions,
  AgentCardFooter,
  AgentCardHeader,
  AgentRoleBadge,
  type AgentCardActionProps,
} from "./AgentCard";
import { BoardArrows, BoardMarks } from "./BoardInk";
import {
  AGENT_GRAPH_NODE_HEIGHT,
  AGENT_GRAPH_NODE_WIDTH,
  type AgentGraphBox,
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

/** An agent or a card on the move. */
interface DragSession {
  readonly id: string;
  readonly pointerId: number;
  readonly startClientX: number;
  readonly startClientY: number;
  readonly lastClientX: number;
  readonly lastClientY: number;
  readonly startPan: { readonly x: number; readonly y: number };
  moved: boolean;
}

interface PinchSession {
  readonly spread: number;
  readonly middle: { readonly x: number; readonly y: number };
  readonly zoom: number;
  readonly pan: { readonly x: number; readonly y: number };
}

const clampZoom = (zoom: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));

/** How far apart the first two fingers are, and the point between them. */
function measurePinch(touches: ReadonlyMap<number, { readonly x: number; readonly y: number }>) {
  const [first, second] = [...touches.values()];
  return {
    spread: Math.max(1, Math.hypot(second!.x - first!.x, second!.y - first!.y)),
    middle: { x: (first!.x + second!.x) / 2, y: (first!.y + second!.y) / 2 },
  };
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

interface AgentGraphCanvasProps extends AgentCardActionProps {
  readonly environmentId: EnvironmentId;
  readonly layout: AgentGraphLayout;
  readonly orientation: AgentGraphOrientation;
  readonly zoom: number;
  readonly pan: { readonly x: number; readonly y: number };
  readonly selectedEdgeId: string | null;
  readonly onPanChange: (next: { readonly x: number; readonly y: number }) => void;
  readonly onZoomChange: (
    nextZoom: number,
    nextPan?: { readonly x: number; readonly y: number },
  ) => void;
  /** What lies on the canvas next to the agents, by the ids of `layout.items`. */
  readonly itemContent: ReadonlyMap<string, ReactNode>;
  readonly arrows: ReadonlyArray<BoardArrow>;
  /** By card id, or by thread id for an agent. */
  readonly marksByTarget: ReadonlyMap<string, ReadonlyArray<BoardMark>>;
  readonly onItemHeight: (id: string, height: number) => void;
  readonly onOpenItem: (id: string) => void;
  /** `id` is a node's or an item's. */
  readonly onDrag: (id: string, deltaX: number, deltaY: number) => void;
  readonly onOpenNodeChat: (node: AgentGraphNode) => void;
  readonly onSelectEdge: (edgeId: string | null) => void;
  readonly onClearSelection: () => void;
}

export function AgentGraphCanvas(props: AgentGraphCanvasProps) {
  const gt = useGT();
  const viewportRef = useRef<HTMLDivElement>(null);
  const panSessionRef = useRef<CanvasPanSession | null>(null);
  const dragRef = useRef<DragSession | null>(null);
  const touchesRef = useRef(new Map<number, { readonly x: number; readonly y: number }>());
  const pinchRef = useRef<PinchSession | null>(null);
  const [isPanning, setIsPanning] = useState(false);
  const [draggingId, setDraggingId] = useState<string | null>(null);

  const pointIn = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };

  // The three below run before the handlers of whatever is under the fingers.
  const handleTouchStart = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== "touch") return;
    const touches = touchesRef.current;
    if (event.isPrimary) touches.clear();
    touches.set(event.pointerId, pointIn(event));
    if (touches.size < 2) return;
    event.stopPropagation();
    // A second finger turns whatever the first one had started into a zoom.
    panSessionRef.current = null;
    dragRef.current = null;
    setIsPanning(false);
    setDraggingId(null);
    pinchRef.current = { ...measurePinch(touches), zoom: props.zoom, pan: props.pan };
  };

  const handleTouchMove = (event: PointerEvent<HTMLDivElement>) => {
    const touches = touchesRef.current;
    if (!touches.has(event.pointerId)) return;
    touches.set(event.pointerId, pointIn(event));
    const pinch = pinchRef.current;
    if (pinch === null || touches.size < 2) return;
    event.stopPropagation();
    const { spread, middle } = measurePinch(touches);
    const zoom = clampZoom((pinch.zoom * spread) / pinch.spread);
    const ratio = zoom / pinch.zoom;
    props.onZoomChange(zoom, {
      x: middle.x - (pinch.middle.x - pinch.pan.x) * ratio,
      y: middle.y - (pinch.middle.y - pinch.pan.y) * ratio,
    });
  };

  const handleTouchEnd = (event: PointerEvent<HTMLDivElement>) => {
    touchesRef.current.delete(event.pointerId);
    if (touchesRef.current.size < 2) pinchRef.current = null;
  };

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
    if (!moved) props.onClearSelection();
  };

  const handleWheel = (event: WheelEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      const rect = viewportRef.current?.getBoundingClientRect();
      // A trackpad pinch sends many small steps, a mouse wheel few large ones.
      const step = Math.min(10, Math.max(-10, event.deltaY));
      const nextZoom = clampZoom(props.zoom * Math.exp(-step / 100));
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

  const startDrag = (id: string, event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    if ((event.target as HTMLElement).closest("[data-agent-graph-node-action]")) return;
    dragRef.current = {
      id,
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      lastClientX: event.clientX,
      lastClientY: event.clientY,
      startPan: props.pan,
      moved: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const moveDrag = (id: string, event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId || drag.id !== id) return;
    const totalDistance = Math.hypot(
      event.clientX - drag.startClientX,
      event.clientY - drag.startClientY,
    );
    // Zoomed in on a phone, cards fill the screen, so a finger on one moves the canvas instead.
    const pans = event.pointerType === "touch";
    if (!drag.moved && totalDistance >= DRAG_THRESHOLD_PX) {
      drag.moved = true;
      if (!pans) setDraggingId(id);
    }
    if (!drag.moved) return;
    if (pans) {
      props.onPanChange({
        x: drag.startPan.x + event.clientX - drag.startClientX,
        y: drag.startPan.y + event.clientY - drag.startClientY,
      });
      return;
    }
    const deltaX = (event.clientX - drag.lastClientX) / props.zoom;
    const deltaY = (event.clientY - drag.lastClientY) / props.zoom;
    dragRef.current = {
      ...drag,
      lastClientX: event.clientX,
      lastClientY: event.clientY,
    };
    props.onDrag(id, deltaX, deltaY);
  };

  /** A press that did not move is a click. */
  const endDrag = (id: string, event: PointerEvent<HTMLDivElement>, onClick: () => void) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId || drag.id !== id) return;
    dragRef.current = null;
    setDraggingId(null);
    if (!drag.moved && event.type === "pointerup") onClick();
  };

  const boxes = new Map<string, AgentGraphBox>(props.layout.items.map((item) => [item.id, item]));
  for (const { node, x, y } of props.layout.nodes) {
    if (node.threadId === null) continue;
    boxes.set(node.threadId, {
      x,
      y,
      width: AGENT_GRAPH_NODE_WIDTH,
      height: AGENT_GRAPH_NODE_HEIGHT,
    });
  }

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
        "relative min-h-0 flex-1 touch-none overflow-hidden bg-background select-none",
        isPanning ? "cursor-grabbing" : "cursor-grab",
      )}
      style={dotGridStyle}
      onPointerCancel={handleViewportPointerUp}
      onPointerCancelCapture={handleTouchEnd}
      onPointerDown={handleViewportPointerDown}
      onPointerDownCapture={handleTouchStart}
      onPointerMove={handleViewportPointerMove}
      onPointerMoveCapture={handleTouchMove}
      onPointerUpCapture={handleTouchEnd}
      onPointerUp={handleViewportPointerUp}
      onWheel={handleWheel}
    >
      <div className="relative" style={stageTransformStyle}>
        {[...props.layout.desks].map(([nodeId, desk]) => (
          <div
            key={nodeId}
            aria-hidden
            className="pointer-events-none absolute rounded-3xl border border-border/60 bg-muted/35"
            style={{ left: desk.x, top: desk.y, width: desk.width, height: desk.height }}
          />
        ))}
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
          const isDragging = draggingId === node.id;
          const canOpenChat = node.threadId !== null || node.remoteChild !== null;
          const nodeStyle: CSSProperties = {
            left: `${x}px`,
            top: `${y}px`,
            width: `${AGENT_GRAPH_NODE_WIDTH}px`,
            height: `${AGENT_GRAPH_NODE_HEIGHT}px`,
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
              onPointerCancel={(event) => endDrag(node.id, event, () => {})}
              onPointerDown={(event) => startDrag(node.id, event)}
              onPointerMove={(event) => moveDrag(node.id, event)}
              onPointerUp={(event) => endDrag(node.id, event, () => props.onOpenNodeChat(node))}
              className={cn(
                "group/graph-node absolute z-20 flex cursor-pointer flex-col justify-between overflow-hidden rounded-2xl border bg-card p-2.5 text-left shadow-sm transition-[border-color,box-shadow] outline-none hover:border-foreground/30 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                nodeCardBorderClass(node, selected),
                isDragging && "z-30 cursor-grabbing shadow-md",
              )}
            >
              <AgentCardHeader
                environmentId={props.environmentId}
                node={node}
                title={
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
                      {node.title}
                    </span>
                    <AgentRoleBadge node={node} />
                  </div>
                }
              />

              <p className="line-clamp-2 min-h-8 text-xs leading-4 text-muted-foreground">
                {node.request ??
                  node.latestPreview ??
                  node.promptPreview ??
                  (node.active ? gt`Working…` : gt`Click to open conversation`)}
              </p>

              <AgentCardFooter node={node}>
                <div className="flex shrink-0 items-center gap-1" data-agent-graph-node-action="">
                  <AgentCardActions
                    node={node}
                    selectedNodeId={props.selectedNodeId}
                    stoppingNodeId={props.stoppingNodeId}
                    canStopNode={props.canStopNode}
                    onInspectNode={props.onInspectNode}
                    onStopNode={props.onStopNode}
                  />
                  {canOpenChat ? (
                    <span className="inline-flex items-center gap-0.5 font-medium text-foreground/75 transition-colors group-hover/graph-node:text-foreground">
                      <T context="action on agent graph node">Chat</T>
                      <ArrowUpRightIcon aria-hidden className="size-3" />
                    </span>
                  ) : null}
                </div>
              </AgentCardFooter>
            </div>
          );
        })}

        {props.layout.items.map(({ id, x, y, width }) => (
          <DeskItem
            key={id}
            id={id}
            className={cn(draggingId === id && "z-30 cursor-grabbing")}
            style={{ left: x, top: y, width }}
            onHeight={props.onItemHeight}
            onPointerCancel={(event) => endDrag(id, event, () => {})}
            onPointerDown={(event) => startDrag(id, event)}
            onPointerMove={(event) => moveDrag(id, event)}
            onPointerUp={(event) => endDrag(id, event, () => props.onOpenItem(id))}
          >
            {props.itemContent.get(id)}
          </DeskItem>
        ))}

        {props.layout.nodes.map(({ node, x, y }) => {
          const marks = node.threadId === null ? undefined : props.marksByTarget.get(node.threadId);
          return marks === undefined ? null : (
            <div
              key={`marks:${node.id}`}
              className="pointer-events-none absolute z-30"
              style={{ left: x, top: y, width: AGENT_GRAPH_NODE_WIDTH }}
            >
              <div style={{ height: AGENT_GRAPH_NODE_HEIGHT }} />
              <BoardMarks marks={marks} />
            </div>
          );
        })}
        <BoardArrows arrows={props.arrows} boxes={boxes} />
      </div>
    </div>
  );
}

function DeskItem({
  id,
  onHeight,
  className,
  ...props
}: Omit<ComponentProps<"div">, "id" | "ref"> & {
  readonly id: string;
  readonly onHeight: (id: string, height: number) => void;
}) {
  // The layout needs the height before the canvas scales it.
  const measure = (element: HTMLDivElement) =>
    observeResize(element, () => onHeight(id, element.offsetHeight));
  return (
    <div
      ref={measure}
      data-agent-graph-interactive=""
      data-agent-graph-item={id}
      className={cn("absolute z-20 cursor-pointer", className)}
      {...props}
    />
  );
}
