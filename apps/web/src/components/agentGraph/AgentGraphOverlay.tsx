import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import { deriveThreadSubagentsOverview } from "@t3tools/client-runtime/state/thread-subagents";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { BoardMark } from "@t3tools/contracts/board";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import { useNavigate, useRouter } from "@tanstack/react-router";
import * as Atom from "effect/reactivity/Atom";
import { part, plural, T, useGT, useMessages } from "gt-react";
import {
  ArrowLeftIcon,
  Maximize2Icon,
  MessageSquareIcon,
  MinusIcon,
  PlusIcon,
  RotateCcwIcon,
  Rows3Icon,
  Columns3Icon,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

import {
  AGENT_VIEW_IDS,
  closeAgentView,
  isAgentView,
  useAgentGraphStore,
} from "../../agentGraphStore";
import { isElectron } from "../../env";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { observeResize } from "../../lib/observeResize";
import { cn } from "../../lib/utils";
import { WORKSPACE_CARD_CLASS } from "../../workspaceCard";
import { useSessionBoard } from "../../state/board";
import {
  useDescendantSubagentShells,
  useHiddenThreadKeys,
  useProject,
  useQuietThreadProjection,
  useQuietThreadShell,
  useQuietThreadShells,
  useReopenedRemoteTasks,
} from "../../state/entities";
import { useEnvironment, useEnvironmentProviders } from "../../state/environments";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useEnvironmentScope } from "../../state/session";
import {
  environmentThreadDetails,
  threadEnvironment,
  useEnvironmentThread,
} from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS } from "../../workspaceTitlebar";
import { useOpenThreadFamily } from "../ThreadRouteView";
import { resolvePanelSubagentStopTarget } from "../chat/threadSubagentsPanel.logic";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { AgentGraphCanvas } from "./AgentGraphCanvas";
import { AgentGraphMessageFeed } from "./AgentGraphMessageFeed";
import { AgentStatusColumns } from "./AgentStatusColumns";
import { BoardCardDialog, BoardCardView } from "./BoardCard";
import { BoardFeed } from "./BoardFeed";
import { BoardTasks } from "./BoardTasks";
import {
  buildAgentGraphModel,
  collectAgentFamilyRoots,
  computeFitAgentGraphViewport,
  layoutAgentGraph,
  resolveRootThreadIdFromShells,
  type AgentGraphNode,
} from "./agentGraph.logic";
import { AGENT_VIEWS, useAgentViewEntry } from "./agentViews";
import { BOARD_TASKS_ID, cardsByNode, shownCards } from "./board.logic";
import { useActOnBoard } from "./useActOnBoard";

const MAX_LIVE_CHILD_SUBSCRIPTIONS = 12;
const NO_MARKS: ReadonlyArray<BoardMark> = [];

const childProjectionsAtomFamily = Atom.family((key: string) =>
  Atom.make((get) => {
    const map = new Map<ThreadId, OrchestrationV2ThreadProjection>();
    const separator = key.indexOf("|");
    if (separator === -1) return map;
    const environmentId = key.slice(0, separator) as EnvironmentId;
    const idsRaw = key.slice(separator + 1);
    if (!environmentId || !idsRaw) return map;
    for (const rawId of idsRaw.split(",")) {
      if (!rawId) continue;
      const threadId = rawId as ThreadId;
      const detail = get(
        environmentThreadDetails.threadAtom(scopeThreadRef(environmentId, threadId)),
      );
      if (detail !== null) {
        map.set(threadId, detail.projection);
      }
    }
    return map;
  }),
);

function ChildThreadLiveSubscriber({
  environmentId,
  threadId,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  useEnvironmentThread(environmentId, threadId);
  return null;
}

function AgentGraphRemoteNodeNavigator({
  activeThreadRef,
  targetNode,
  onDone,
}: {
  readonly activeThreadRef: ScopedThreadRef;
  readonly targetNode: AgentGraphNode;
  readonly onDone: () => void;
}) {
  const navigate = useNavigate();
  const remote = targetNode.remoteChild;
  const targetEnv = useEnvironment(remote?.environmentId ?? null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- performs one-shot route navigation for a clicked remote subagent node
  useEffect(() => {
    if (!remote) {
      onDone();
      return;
    }
    const connected = targetEnv?.connection.phase === "connected";
    closeAgentView();
    if (connected) {
      void navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(scopeThreadRef(remote.environmentId, remote.threadId)),
      });
    } else {
      void navigate({
        to: "/linked/$viaEnvironmentId/$linkedEnvironmentId/$linkedThreadId",
        params: {
          viaEnvironmentId: activeThreadRef.environmentId,
          linkedEnvironmentId: remote.environmentId,
          linkedThreadId: remote.threadId,
        },
      });
    }
    onDone();
  }, [activeThreadRef.environmentId, navigate, onDone, remote, targetEnv]);

  return null;
}

function FocusedAgentGraphView({
  rootRef,
  familyOptions,
  threadTitleOf,
  onSelectRoot,
}: {
  readonly rootRef: ScopedThreadRef;
  readonly familyOptions: ReturnType<typeof collectAgentFamilyRoots>;
  readonly threadTitleOf: (threadId: ThreadId) => string | null;
  readonly onSelectRoot: (ref: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const { environmentId, threadId: rootThreadId } = rootRef;

  useOpenThreadFamily(rootRef, true);
  useEnvironmentThread(environmentId, rootThreadId);

  const rootStructure = useQuietThreadProjection(rootRef)?.projection ?? null;
  const rootProjection =
    useAtomValue(environmentThreadDetails.threadAtom(rootRef))?.projection ?? null;
  const rootShell = useQuietThreadShell(rootRef)?.source ?? null;
  const project = useProject(
    rootShell === null ? null : scopeProjectRef(environmentId, rootShell.projectId),
  );
  const descendantShells = useDescendantSubagentShells(rootRef);
  const providersByEnvironment = useEnvironmentProviders();
  const hiddenKeys = useHiddenThreadKeys();
  const reopenedRemoteTasks = useReopenedRemoteTasks(rootRef);
  const view = useAgentGraphStore((state) => state.view);
  const setView = useAgentGraphStore((state) => state.setView);
  const orientation = useAgentGraphStore((state) => state.orientation);
  const setOrientation = useAgentGraphStore((state) => state.setOrientation);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const canOperateWorkflow = useAtomValue(
    orchestrationEnvironment.stopWorkflow.permissionAtom(environmentId),
  );
  const board = useSessionBoard(rootRef);
  const actOnBoard = useActOnBoard(rootThreadId);
  const canActOnBoard = canOperate && board !== null;
  const interruptTurn = useAtomCommand(threadEnvironment.interruptTurn);
  const stopWorkflowCommand = useAtomCommand(orchestrationEnvironment.stopWorkflow);

  const overview = deriveThreadSubagentsOverview({
    currentThreadId: rootThreadId,
    projection: rootStructure,
    shells: descendantShells,
    reopenedRemoteTaskIds: reopenedRemoteTasks,
    isThreadHidden: (targetId) => hiddenKeys.has(threadKey({ environmentId, threadId: targetId })),
    resolve: m,
  });

  // Collect direct & descendant local child thread IDs to subscribe to live projections while open.
  const subscribedChildIds: ThreadId[] = [];
  const seenSubscribed = new Set<ThreadId>([rootThreadId]);
  const addSubscribable = (id: ThreadId | null) => {
    if (
      id === null ||
      seenSubscribed.has(id) ||
      subscribedChildIds.length >= MAX_LIVE_CHILD_SUBSCRIPTIONS
    ) {
      return;
    }
    seenSubscribed.add(id);
    subscribedChildIds.push(id);
  };
  for (const row of overview.rows) {
    addSubscribable(row.childThreadId);
    if (row.workflowGroup) {
      for (const phase of row.workflowGroup.phases) {
        for (const member of phase.members) {
          addSubscribable(member.childThreadId as ThreadId | null);
        }
      }
      for (const member of row.workflowGroup.unphasedMembers) {
        addSubscribable(member.childThreadId as ThreadId | null);
      }
    }
  }
  const childProjectionKey = `${environmentId}|${subscribedChildIds.join(",")}`;
  const childProjections = useAtomValue(childProjectionsAtomFamily(childProjectionKey));

  const graphModel = buildAgentGraphModel({
    environmentId,
    rootThreadId,
    rootShell,
    rootProjection,
    overview,
    childProjections,
    providers: providersByEnvironment.get(environmentId),
    providersByEnvironment,
    resolve: m,
  });

  const projections =
    rootProjection === null
      ? childProjections
      : new Map(childProjections).set(rootThreadId, rootProjection);
  const cards = shownCards(board, projections.values());
  const marksByTarget = Map.groupBy(board?.marks ?? [], (mark) => mark.on);
  const nodeTitles = new Map(
    graphModel.nodes.flatMap((node) =>
      node.threadId === null ? [] : [[node.threadId, node.title] as const],
    ),
  );
  const titleOf = (threadId: ThreadId) => nodeTitles.get(threadId) ?? threadTitleOf(threadId);
  const showTasks = board !== null && board.tasks.length > 0;

  const [canvasSize, setCanvasSize] = useState<{
    readonly width: number;
    readonly height: number;
  } | null>(null);
  const [manualViewport, setManualViewport] = useState<{
    readonly zoom: number;
    readonly pan: { readonly x: number; readonly y: number };
  } | null>(null);
  const [nodeOffsets, setNodeOffsets] = useState<
    ReadonlyMap<string, { readonly x: number; readonly y: number }>
  >(() => new Map());
  const [itemHeights, setItemHeights] = useState<ReadonlyMap<string, number>>(() => new Map());
  const [openCardId, setOpenCardId] = useState<string | null>(null);
  const openCard = cards.find((shown) => shown.id === openCardId);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  // The messages start open only where they leave room for the agents, and cards need all of it.
  const roomForMessages = useMediaQuery("xl");
  const [messagesChoice, setMessagesChoice] = useState<boolean | null>(null);
  const showMessages = messagesChoice ?? (roomForMessages && cards.length === 0);
  const [stoppingNodeId, setStoppingNodeId] = useState<string | null>(null);
  const [pendingRemoteNode, setPendingRemoteNode] = useState<AgentGraphNode | null>(null);

  const observeCanvasHost = (element: HTMLDivElement) =>
    observeResize(element, ([entry]) => {
      if (!entry) return;
      const width = Math.round(entry.contentRect.width);
      const height = Math.round(entry.contentRect.height);
      if (width <= 0 || height <= 0) return;
      setCanvasSize((prev) =>
        prev !== null && prev.width === width && prev.height === height ? prev : { width, height },
      );
    });

  // A big tree is slow to lay out, so the other views skip it.
  const layout =
    view === "graph"
      ? layoutAgentGraph({
          nodes: graphModel.nodes,
          edges: graphModel.edges,
          orientation,
          offsets: nodeOffsets,
          viewport: canvasSize,
          items: cardsByNode({
            nodes: graphModel.nodes,
            rootNodeId: graphModel.rootNodeId,
            cards,
            showTasks,
            heights: itemHeights,
          }),
        })
      : null;

  const autoViewport = computeFitAgentGraphViewport({
    bounds: layout?.bounds ?? null,
    viewport: canvasSize,
  });
  const zoom = manualViewport?.zoom ?? autoViewport.zoom;
  const pan = manualViewport?.pan ?? autoViewport.pan;

  const fitView = () => {
    setManualViewport(null);
  };

  const adjustZoom = (delta: number) => {
    setManualViewport((current) => {
      const base = current ?? autoViewport;
      const nextZoom = Math.min(1.8, Math.max(0.3, Math.round((base.zoom + delta) * 100) / 100));
      if (!canvasSize || nextZoom === base.zoom) {
        return { zoom: nextZoom, pan: base.pan };
      }
      const centerX = canvasSize.width / 2;
      const centerY = canvasSize.height / 2;
      const ratio = nextZoom / base.zoom;
      return {
        zoom: nextZoom,
        pan: {
          x: Math.round(centerX - (centerX - base.pan.x) * ratio),
          y: Math.round(centerY - (centerY - base.pan.y) * ratio),
        },
      };
    });
  };

  const handleDrag = (id: string, deltaX: number, deltaY: number) => {
    setNodeOffsets((current) => {
      const next = new Map(current);
      const prev = next.get(id) ?? { x: 0, y: 0 };
      next.set(id, { x: prev.x + deltaX, y: prev.y + deltaY });
      return next;
    });
  };

  const handleItemHeight = (id: string, height: number) => {
    setItemHeights((current) =>
      current.get(id) === height ? current : new Map(current).set(id, height),
    );
  };

  const itemContent = new Map<string, ReactNode>(
    layout === null
      ? []
      : cards.map((shown) => [
          shown.id,
          <BoardCardView
            key={shown.id}
            act={actOnBoard}
            authorTitle={titleOf(shown.author)}
            canAct={canActOnBoard}
            environmentId={environmentId}
            marks={marksByTarget.get(shown.id) ?? NO_MARKS}
            onOpen={setOpenCardId}
            shown={shown}
          />,
        ]),
  );
  if (showTasks) {
    itemContent.set(
      BOARD_TASKS_ID,
      <BoardTasks
        act={actOnBoard}
        canAct={canActOnBoard}
        canAssemble
        tasks={board.tasks}
        titleOf={titleOf}
      />,
    );
  }

  const clearSelection = () => {
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
  };

  const showNodeMessages = (nodeId: string) => {
    setSelectedEdgeId(null);
    setSelectedNodeId(nodeId);
    setMessagesChoice(true);
  };

  const handleInspectNode = (node: AgentGraphNode) => {
    if (selectedNodeId === node.id) clearSelection();
    else showNodeMessages(node.id);
  };

  const handleOpenNodeChat = (node: AgentGraphNode) => {
    if (node.remoteChild !== null) {
      setPendingRemoteNode(node);
      return;
    }
    if (node.threadId !== null) {
      closeAgentView();
      void navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(scopeThreadRef(node.environmentId, node.threadId)),
      });
      return;
    }
    showNodeMessages(node.id);
  };

  const handleOpenNodeById = (nodeId: string) => {
    const target = graphModel.nodes.find((entry) => entry.id === nodeId);
    if (target) handleOpenNodeChat(target);
  };

  const resolveNodeStopTarget = (node: AgentGraphNode) => {
    const row = node.overviewRow;
    if (!row) return null;
    return resolvePanelSubagentStopTarget({
      subagent: row.rawSubagent ?? row.subagent,
      childThreadId: row.childThreadId,
      childThread: row.childShell,
      active: row.active,
      canOperate,
      canOperateWorkflow,
    });
  };

  const canStopNode = (node: AgentGraphNode) => resolveNodeStopTarget(node) !== null;

  const handleStopNode = async (node: AgentGraphNode) => {
    if (stoppingNodeId !== null) return;
    const target = resolveNodeStopTarget(node);
    if (!target) return;
    setStoppingNodeId(node.id);
    const result =
      target.kind === "workflow"
        ? await stopWorkflowCommand({ environmentId, input: target.input })
        : await interruptTurn({ environmentId, input: target.input });
    setStoppingNodeId(null);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title:
          target.kind === "workflow" ? gt`Could not stop workflow` : gt`Could not stop subagent`,
      });
    }
  };

  const selectedFamilyKey = `${environmentId}:${rootThreadId}`;
  const selectedFamilyOption = familyOptions.find(
    (option) => `${option.environmentId}:${option.threadId}` === selectedFamilyKey,
  );
  const familyLabel =
    selectedFamilyOption?.title ?? rootShell?.title ?? rootProjection?.thread.title ?? rootThreadId;
  const hasManualOffsets = nodeOffsets.size > 0;

  return (
    <div
      data-testid="agent-graph-overlay"
      className="absolute inset-0 z-50 flex flex-col bg-background cards:p-2 cards:pl-0.5 [[data-sidebar-state=collapsed]_&]:cards:pl-2"
    >
      {subscribedChildIds.map((childId) => (
        <ChildThreadLiveSubscriber key={childId} environmentId={environmentId} threadId={childId} />
      ))}
      {pendingRemoteNode !== null ? (
        <AgentGraphRemoteNodeNavigator
          activeThreadRef={rootRef}
          targetNode={pendingRemoteNode}
          onDone={() => setPendingRemoteNode(null)}
        />
      ) : null}

      <header
        className={cn(
          "relative flex h-(--workspace-header-height) shrink-0 items-center justify-between gap-2 border-b border-border/80 bg-background ps-3 pe-(--workspace-controls-right) sm:ps-4 cards:mb-2",
          WORKSPACE_CARD_CLASS,
          isElectron && "drag-region",
          COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS,
        )}
      >
        <div className="flex min-w-0 items-center gap-2">
          <Button aria-label={gt`Back to chat`} size="sm" variant="ghost" onClick={closeAgentView}>
            <ArrowLeftIcon className="size-3.5" />
            <span className="hidden sm:inline">
              <T>Back</T>
            </span>
          </Button>
          <span aria-hidden className="hidden h-4 w-px bg-border sm:block" />
          <div className="flex min-w-0 items-center gap-1.5">
            {familyOptions.length > 1 ? (
              <div className="w-48 min-w-0 sm:w-64">
                <Select
                  value={selectedFamilyKey}
                  onValueChange={(value) => {
                    const option = familyOptions.find(
                      (entry) => `${entry.environmentId}:${entry.threadId}` === value,
                    );
                    if (option) {
                      onSelectRoot(scopeThreadRef(option.environmentId, option.threadId));
                    }
                  }}
                >
                  <SelectTrigger
                    aria-label={gt`Select agent tree`}
                    className="w-full min-w-0"
                    size="sm"
                  >
                    <SelectValue>{familyLabel}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup align="start" alignItemWithTrigger={false}>
                    {familyOptions.map((option) => {
                      const key = `${option.environmentId}:${option.threadId}`;
                      return (
                        <SelectItem key={key} value={key}>
                          <span className="flex min-w-0 items-center gap-2">
                            <span className="min-w-0 flex-1 truncate">{option.title}</span>
                            {option.subagentCount > 0 ? (
                              <span className="shrink-0 font-mono text-2xs tabular-nums text-muted-foreground">
                                {option.runningSubagentCount > 0
                                  ? `${option.runningSubagentCount}/${option.subagentCount}`
                                  : option.subagentCount}
                              </span>
                            ) : null}
                          </span>
                        </SelectItem>
                      );
                    })}
                  </SelectPopup>
                </Select>
              </div>
            ) : (
              <span className="min-w-0 truncate text-sm font-medium text-foreground">
                {familyLabel}
              </span>
            )}
          </div>
          <span className="hidden shrink-0 items-center gap-1.5 text-xs tabular-nums text-muted-foreground lg:inline-flex">
            <span>
              {view === "graph"
                ? gt`${plural(
                    { count: graphModel.nodes.length },
                    {
                      one: part`${{ count: graphModel.nodes.length }} node`,
                      other: part`${{ count: graphModel.nodes.length }} nodes`,
                    },
                  )}`
                : gt`${plural(
                    { count: graphModel.nodes.length },
                    {
                      one: part`${{ count: graphModel.nodes.length }} agent`,
                      other: part`${{ count: graphModel.nodes.length }} agents`,
                    },
                  )}`}
            </span>
            {graphModel.activeCount > 0 ? (
              <>
                <span aria-hidden>·</span>
                <span className="font-medium text-info">
                  {gt`${{ count: graphModel.activeCount }} active`}
                </span>
              </>
            ) : null}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {view === "graph" ? (
            <>
              <SharedTooltipTrigger
                render={
                  <Button
                    aria-label={
                      orientation === "top-down"
                        ? gt`Switch to left-to-right layout`
                        : gt`Switch to top-to-bottom layout`
                    }
                    size="icon-sm"
                    variant="ghost"
                    onClick={() => {
                      setOrientation(orientation === "top-down" ? "left-right" : "top-down");
                      setNodeOffsets(new Map());
                      setManualViewport(null);
                    }}
                  >
                    {orientation === "top-down" ? (
                      <Columns3Icon className="size-3.5" />
                    ) : (
                      <Rows3Icon className="size-3.5" />
                    )}
                  </Button>
                }
                label={
                  orientation === "top-down" ? gt`Left-to-right layout` : gt`Top-to-bottom layout`
                }
                side="bottom"
              />

              <div className="hidden items-center gap-0.5 rounded-lg border border-border/70 bg-muted/30 p-0.5 sm:flex">
                <Button
                  aria-label={gt`Zoom out`}
                  size="icon-xs"
                  variant="ghost"
                  onClick={() => adjustZoom(-0.15)}
                >
                  <MinusIcon className="size-3" />
                </Button>
                <span className="min-w-10 text-center font-mono text-2xs tabular-nums text-muted-foreground">
                  {Math.round(zoom * 100)}%
                </span>
                <Button
                  aria-label={gt`Zoom in`}
                  size="icon-xs"
                  variant="ghost"
                  onClick={() => adjustZoom(0.15)}
                >
                  <PlusIcon className="size-3" />
                </Button>
              </div>

              <SharedTooltipTrigger
                render={
                  <Button
                    aria-label={gt`Fit graph to view`}
                    size="icon-sm"
                    variant="ghost"
                    onClick={fitView}
                  >
                    <Maximize2Icon className="size-3.5" />
                  </Button>
                }
                label={gt`Fit to view`}
                side="bottom"
              />

              {hasManualOffsets ? (
                <SharedTooltipTrigger
                  render={
                    <Button
                      aria-label={gt`Reset node positions`}
                      size="icon-sm"
                      variant="ghost"
                      onClick={() => {
                        setNodeOffsets(new Map());
                        setManualViewport(null);
                      }}
                    >
                      <RotateCcwIcon className="size-3.5" />
                    </Button>
                  }
                  label={gt`Reset positions`}
                  side="bottom"
                />
              ) : null}
            </>
          ) : null}

          <ToggleGroup
            aria-label={gt`How to show the agents`}
            size="sm"
            value={[view]}
            onValueChange={([next]) => {
              if (isAgentView(next)) setView(next);
            }}
          >
            {AGENT_VIEW_IDS.map((id) => {
              const { icon: Icon, label } = AGENT_VIEWS[id];
              return (
                <Toggle key={id} value={id} aria-label={m(label)}>
                  <Icon aria-hidden />
                  <span className="hidden sm:inline">{m(label)}</span>
                </Toggle>
              );
            })}
          </ToggleGroup>

          <Button
            aria-pressed={showMessages}
            size="sm"
            variant={showMessages ? "secondary" : "ghost"}
            onClick={() => setMessagesChoice(!showMessages)}
          >
            <MessageSquareIcon className="size-3.5" />
            <span className="hidden sm:inline">
              <T>Messages</T>
            </span>
            <span className="font-mono text-2xs tabular-nums text-muted-foreground">
              {graphModel.messages.length}
            </span>
          </Button>
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <div
          ref={observeCanvasHost}
          className={cn("relative flex min-h-0 min-w-0 flex-1 flex-col", WORKSPACE_CARD_CLASS)}
        >
          {view === "cards" ? (
            <BoardFeed
              act={actOnBoard}
              board={board}
              canAct={canActOnBoard}
              cards={cards}
              environmentId={environmentId}
              marksByTarget={marksByTarget}
              titleOf={titleOf}
            />
          ) : layout === null ? (
            <AgentStatusColumns
              environmentId={environmentId}
              nodes={graphModel.nodes}
              projections={projections}
              projectRoot={project?.workspaceRoot}
              selectedNodeId={selectedNodeId}
              stoppingNodeId={stoppingNodeId}
              canStopNode={canStopNode}
              onOpenNodeChat={handleOpenNodeChat}
              onInspectNode={handleInspectNode}
              onStopNode={(node) => void handleStopNode(node)}
            />
          ) : (
            <AgentGraphCanvas
              environmentId={environmentId}
              layout={layout}
              orientation={orientation}
              zoom={zoom}
              pan={pan}
              selectedNodeId={selectedNodeId}
              selectedEdgeId={selectedEdgeId}
              stoppingNodeId={stoppingNodeId}
              canStopNode={canStopNode}
              onPanChange={(nextPan) =>
                setManualViewport((current) => ({
                  zoom: current?.zoom ?? autoViewport.zoom,
                  pan: nextPan,
                }))
              }
              onZoomChange={(nextZoom, nextPan) =>
                setManualViewport((current) => ({
                  zoom: nextZoom,
                  pan: nextPan ?? current?.pan ?? autoViewport.pan,
                }))
              }
              arrows={board?.arrows ?? []}
              itemContent={itemContent}
              marksByTarget={marksByTarget}
              onDrag={handleDrag}
              onItemHeight={handleItemHeight}
              onOpenItem={(id) => {
                if (id !== BOARD_TASKS_ID) setOpenCardId(id);
              }}
              onOpenNodeChat={handleOpenNodeChat}
              onInspectNode={handleInspectNode}
              onSelectEdge={(edgeId) => {
                setSelectedNodeId(null);
                setSelectedEdgeId(edgeId);
              }}
              onClearSelection={clearSelection}
              onStopNode={(node) => void handleStopNode(node)}
            />
          )}

          {graphModel.nodes.length <= 1 && cards.length === 0 && view !== "cards" ? (
            <div className="pointer-events-none absolute inset-x-0 bottom-5 flex justify-center px-4">
              <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-2 rounded-xl border border-border bg-card/95 px-3.5 py-2 text-xs text-muted-foreground shadow-sm">
                <span>
                  <T>
                    No subagents in this thread yet. Go back to the chat, or switch to another tree.
                  </T>
                </span>
                {familyOptions
                  .filter(
                    (option) =>
                      option.subagentCount > 0 &&
                      `${option.environmentId}:${option.threadId}` !== selectedFamilyKey,
                  )
                  .slice(0, 3)
                  .map((option) => (
                    <Button
                      key={`${option.environmentId}:${option.threadId}`}
                      size="xs"
                      variant="outline"
                      onClick={() =>
                        onSelectRoot(scopeThreadRef(option.environmentId, option.threadId))
                      }
                    >
                      {option.title} ({option.subagentCount})
                    </Button>
                  ))}
              </div>
            </div>
          ) : null}
        </div>

        {openCard === undefined ? null : (
          <BoardCardDialog
            act={actOnBoard}
            authorTitle={titleOf(openCard.author)}
            canAct={canActOnBoard}
            environmentId={environmentId}
            marks={marksByTarget.get(openCard.id) ?? NO_MARKS}
            onClose={() => setOpenCardId(null)}
            shown={openCard}
          />
        )}

        {showMessages ? (
          <AgentGraphMessageFeed
            nodes={graphModel.nodes}
            edges={graphModel.edges}
            messages={graphModel.messages}
            selectedNodeId={selectedNodeId}
            selectedEdgeId={selectedEdgeId}
            onClearFilter={clearSelection}
            onOpenNodeById={handleOpenNodeById}
          />
        ) : null}
      </div>
    </div>
  );
}

export function AgentGraphOverlay({
  currentThreadRef,
}: {
  readonly currentThreadRef: ScopedThreadRef | null;
}) {
  const open = useAgentGraphStore((state) => state.open);
  const focusRef = useAgentGraphStore((state) => state.focusRef);
  const setFocusRef = useAgentGraphStore((state) => state.setFocusRef);
  const { icon: ViewIcon } = useAgentViewEntry();
  const router = useRouter();
  const allShells = useQuietThreadShells();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes the graph overlay on Escape or when the user navigates to another route
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      // A dialog above closes itself, and a half-typed answer is not worth losing.
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest('[role="dialog"], [role="alertdialog"], input')
      ) {
        return;
      }
      event.preventDefault();
      closeAgentView();
    };
    const unsubscribeRoute = router.subscribe("onResolved", ({ fromLocation }) => {
      // The first page to load can itself ask for the overlay.
      if (fromLocation !== undefined) closeAgentView();
    });
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      unsubscribeRoute();
    };
  }, [open, router]);

  if (!open) return null;

  const rawTargetRef = focusRef ?? currentThreadRef;
  const normalizedTargetRef =
    rawTargetRef !== null
      ? scopeThreadRef(
          rawTargetRef.environmentId,
          resolveRootThreadIdFromShells(
            rawTargetRef.environmentId,
            rawTargetRef.threadId,
            allShells,
          ),
        )
      : null;
  const familyOptions = collectAgentFamilyRoots(allShells, normalizedTargetRef);
  const effectiveRootRef =
    normalizedTargetRef ??
    (familyOptions[0]
      ? scopeThreadRef(familyOptions[0].environmentId, familyOptions[0].threadId)
      : null);

  if (effectiveRootRef === null) {
    return (
      <div
        data-testid="agent-graph-overlay"
        className="absolute inset-0 z-50 flex bg-background cards:p-2 cards:pl-0.5 [[data-sidebar-state=collapsed]_&]:cards:pl-2"
      >
        <div
          className={cn(
            "flex min-w-0 flex-1 flex-col items-center justify-center gap-3 p-6 text-center",
            WORKSPACE_CARD_CLASS,
          )}
        >
          <ViewIcon aria-hidden className="size-8 text-muted-foreground/60" />
          <p className="text-sm font-medium text-foreground">
            <T>No agent threads yet</T>
          </p>
          <p className="max-w-sm text-xs text-muted-foreground">
            <T>Start a thread or spawn subagents to see them and their messages here.</T>
          </p>
          <Button size="sm" variant="outline" onClick={closeAgentView}>
            <T>Back</T>
          </Button>
        </div>
      </div>
    );
  }

  return (
    <FocusedAgentGraphView
      key={`${effectiveRootRef.environmentId}:${effectiveRootRef.threadId}`}
      rootRef={effectiveRootRef}
      familyOptions={familyOptions}
      threadTitleOf={(threadId) =>
        allShells.find(
          (shell) =>
            shell.id === threadId && shell.environmentId === effectiveRootRef.environmentId,
        )?.title ?? null
      }
      onSelectRoot={(nextRef) => setFocusRef(nextRef)}
    />
  );
}
