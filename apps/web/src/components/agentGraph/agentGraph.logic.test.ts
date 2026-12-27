import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type {
  ThreadSubagentOverviewRow,
  ThreadSubagentsOverview,
} from "@t3tools/client-runtime/state/thread-subagents";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ConversationMessage,
  OrchestrationV2Subagent,
  OrchestrationV2ThreadProjection,
  OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  AGENT_GRAPH_NODE_HEIGHT,
  AGENT_GRAPH_NODE_WIDTH,
  buildAgentGraphModel,
  collectAgentFamilyRoots,
  computeFitAgentGraphViewport,
  layoutAgentGraph,
  resolveRootThreadIdFromShells,
} from "./agentGraph.logic";
import { agentStatusColumns } from "./agentStatusColumns.logic";

const ENV_ID = "env-1" as EnvironmentId;
const ROOT_ID = "thread-root" as ThreadId;
const CHILD_A_ID = "thread-child-a" as ThreadId;
const CHILD_B_ID = "thread-child-b" as ThreadId;
const GRANDCHILD_ID = "thread-grandchild" as ThreadId;
const OTHER_ROOT_ID = "thread-other" as ThreadId;

function makeUtc(iso: string): DateTime.Utc {
  return DateTime.makeUnsafe(iso);
}

function makeShell(overrides: {
  readonly id: ThreadId;
  readonly title: string;
  readonly parentThreadId?: ThreadId | null;
  readonly rootThreadId?: ThreadId;
  readonly relationshipToParent?: "subagent" | null;
  readonly status?: OrchestrationV2ThreadShell["status"];
  readonly runningSubagentCount?: number;
  readonly updatedAt?: string;
  readonly source?: Partial<OrchestrationV2ThreadShell>;
}): EnvironmentThreadShell {
  const updatedAt = makeUtc(overrides.updatedAt ?? "2026-12-14T10:00:00.000Z");
  const source = {
    id: overrides.id,
    title: overrides.title,
    status: overrides.status ?? "idle",
    activityRunStatus: overrides.status === "running" ? "running" : null,
    activityRunStartedAt: overrides.status === "running" ? updatedAt : null,
    latestRunStartedAt: updatedAt,
    latestRunCompletedAt: overrides.status === "running" ? null : updatedAt,
    updatedAt,
    branch: null,
    modelSelection: null,
    providerInstanceId: null,
    latestVisibleMessage: null,
    lineage: {
      parentThreadId: overrides.parentThreadId ?? null,
      rootThreadId: overrides.rootThreadId ?? overrides.id,
      relationshipToParent: overrides.relationshipToParent ?? null,
      sideChat: false,
    },
    pendingRuntimeRequest: null,
    ...overrides.source,
  } as unknown as OrchestrationV2ThreadShell;

  return {
    environmentId: ENV_ID,
    id: overrides.id,
    title: overrides.title,
    runningSubagentCount: overrides.runningSubagentCount ?? 0,
    source,
  } as unknown as EnvironmentThreadShell;
}

function makeSubagent(overrides: {
  readonly id: string;
  readonly title: string;
  readonly prompt: string;
  readonly childThreadId: ThreadId | null;
  readonly status: OrchestrationV2Subagent["status"];
  readonly progress?: string | null;
  readonly result?: string | null;
  readonly startedAt: string;
  readonly updatedAt: string;
  readonly completedAt?: string | null;
}): OrchestrationV2Subagent {
  return {
    id: overrides.id,
    title: overrides.title,
    prompt: overrides.prompt,
    childThreadId: overrides.childThreadId,
    status: overrides.status,
    progress: overrides.progress ?? null,
    result: overrides.result ?? null,
    startedAt: makeUtc(overrides.startedAt),
    updatedAt: makeUtc(overrides.updatedAt),
    completedAt: overrides.completedAt ? makeUtc(overrides.completedAt) : null,
    model: null,
    modelSelection: undefined,
    providerInstanceId: null,
    driver: undefined,
    origin: "app_owned",
    remoteChild: undefined,
  } as unknown as OrchestrationV2Subagent;
}

function makeMessage(overrides: {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly createdAt: string;
  readonly senderThreadId?: ThreadId;
  readonly streaming?: boolean;
}): OrchestrationV2ConversationMessage {
  const ts = makeUtc(overrides.createdAt);
  return {
    id: overrides.id,
    role: overrides.role,
    text: overrides.text,
    createdAt: ts,
    updatedAt: ts,
    streaming: overrides.streaming ?? false,
    senderThreadId: overrides.senderThreadId,
    notification: undefined,
  } as unknown as OrchestrationV2ConversationMessage;
}

function makeProjection(overrides: {
  readonly id: ThreadId;
  readonly title: string;
  readonly messages?: ReadonlyArray<OrchestrationV2ConversationMessage>;
  readonly subagents?: ReadonlyArray<OrchestrationV2Subagent>;
}): OrchestrationV2ThreadProjection {
  return {
    thread: {
      id: overrides.id,
      title: overrides.title,
      branch: null,
      modelSelection: null,
      providerInstanceId: null,
    },
    messages: overrides.messages ?? [],
    subagents: overrides.subagents ?? [],
  } as unknown as OrchestrationV2ThreadProjection;
}

describe("agentGraph.logic", () => {
  it("resolves root thread ID from lineage or parent chain", () => {
    const root = makeShell({ id: ROOT_ID, title: "Root" });
    const child = makeShell({
      id: CHILD_A_ID,
      title: "Child A",
      parentThreadId: ROOT_ID,
      rootThreadId: ROOT_ID,
      relationshipToParent: "subagent",
    });
    const grandchild = makeShell({
      id: GRANDCHILD_ID,
      title: "Grandchild",
      parentThreadId: CHILD_A_ID,
      rootThreadId: ROOT_ID,
      relationshipToParent: "subagent",
    });

    expect(resolveRootThreadIdFromShells(ENV_ID, GRANDCHILD_ID, [root, child, grandchild])).toBe(
      ROOT_ID,
    );
    expect(resolveRootThreadIdFromShells(ENV_ID, ROOT_ID, [root, child])).toBe(ROOT_ID);
  });

  it("collects agent family roots ordered by active subagents and includes current root", () => {
    const idleRoot = makeShell({
      id: OTHER_ROOT_ID,
      title: "Idle parent",
      updatedAt: "2026-12-14T11:00:00.000Z",
    });
    const activeRoot = makeShell({
      id: ROOT_ID,
      title: "Active parent",
      runningSubagentCount: 1,
      updatedAt: "2026-12-14T10:00:00.000Z",
    });
    const runningChild = makeShell({
      id: CHILD_A_ID,
      title: "Worker",
      parentThreadId: ROOT_ID,
      rootThreadId: ROOT_ID,
      relationshipToParent: "subagent",
      status: "running",
    });

    const roots = collectAgentFamilyRoots([idleRoot, activeRoot, runningChild], {
      environmentId: ENV_ID,
      threadId: OTHER_ROOT_ID,
    });

    expect(roots.map((option) => option.threadId)).toEqual([ROOT_ID, OTHER_ROOT_ID]);
    expect(roots[0]?.runningSubagentCount).toBe(1);
    expect(roots[0]?.subagentCount).toBe(1);
    expect(roots[1]?.subagentCount).toBe(0);
  });

  it("builds nodes, nested sub-subagents, edges, and inter-agent messages", () => {
    const rootShell = makeShell({ id: ROOT_ID, title: "Coordinator", status: "running" });
    const childAShell = makeShell({
      id: CHILD_A_ID,
      title: "Researcher",
      parentThreadId: ROOT_ID,
      rootThreadId: ROOT_ID,
      relationshipToParent: "subagent",
      status: "running",
    });
    const childBShell = makeShell({
      id: CHILD_B_ID,
      title: "Reviewer",
      parentThreadId: ROOT_ID,
      rootThreadId: ROOT_ID,
      relationshipToParent: "subagent",
      status: "completed",
    });

    const subA = makeSubagent({
      id: "sub-a",
      title: "Researcher",
      prompt: "Audit the sidebar layout",
      childThreadId: CHILD_A_ID,
      status: "running",
      progress: "Scanning SidebarChrome.tsx",
      startedAt: "2026-12-14T10:00:00.000Z",
      updatedAt: "2026-12-14T10:00:10.000Z",
    });
    const subB = makeSubagent({
      id: "sub-b",
      title: "Reviewer",
      prompt: "Check CSS contrast",
      childThreadId: CHILD_B_ID,
      status: "completed",
      result: "All theme tokens look clean",
      startedAt: "2026-12-14T10:00:02.000Z",
      updatedAt: "2026-12-14T10:00:20.000Z",
      completedAt: "2026-12-14T10:00:20.000Z",
    });
    const nestedSub = makeSubagent({
      id: "sub-grandchild",
      title: "Deep inspector",
      prompt: "Read index.css variables",
      childThreadId: GRANDCHILD_ID,
      status: "completed",
      result: "Found custom sidebar tokens",
      startedAt: "2026-12-14T10:00:05.000Z",
      updatedAt: "2026-12-14T10:00:12.000Z",
      completedAt: "2026-12-14T10:00:12.000Z",
    });

    const overview: ThreadSubagentsOverview = {
      rows: [
        {
          key: "row-a",
          parentThreadId: ROOT_ID,
          childThreadId: CHILD_A_ID,
          depth: 0,
          status: "running",
          active: true,
          subagent: subA,
          rawSubagent: subA,
          childShell: childAShell.source,
          workflowGroup: null,
          startedAt: subA.startedAt,
          completedAt: null,
          updatedAt: subA.updatedAt,
        } as unknown as ThreadSubagentOverviewRow,
        {
          key: "row-b",
          parentThreadId: ROOT_ID,
          childThreadId: CHILD_B_ID,
          depth: 0,
          status: "completed",
          active: false,
          subagent: subB,
          rawSubagent: subB,
          childShell: childBShell.source,
          workflowGroup: null,
          startedAt: subB.startedAt,
          completedAt: subB.completedAt,
          updatedAt: subB.updatedAt,
        } as unknown as ThreadSubagentOverviewRow,
      ],
      workflowMemberDescendants: new Map(),
      statuses: { running: 1, completed: 1, failed: 0, waiting: 0, pending: 0 },
      totalCount: 2,
    } as unknown as ThreadSubagentsOverview;

    const rootProjection = makeProjection({
      id: ROOT_ID,
      title: "Coordinator",
      messages: [
        makeMessage({
          id: "direct-1",
          role: "user",
          text: "Found 2 edge cases in hover color",
          senderThreadId: CHILD_B_ID,
          createdAt: "2026-12-14T10:00:18.000Z",
        }),
      ],
    });
    const childAProjection = makeProjection({
      id: CHILD_A_ID,
      title: "Researcher",
      subagents: [nestedSub],
      messages: [
        makeMessage({
          id: "live-a",
          role: "assistant",
          text: "Inspecting SidebarChrome and index.css now...",
          createdAt: "2026-12-14T10:00:15.000Z",
          streaming: true,
        }),
      ],
    });

    const model = buildAgentGraphModel({
      environmentId: ENV_ID,
      rootThreadId: ROOT_ID,
      rootShell: rootShell.source,
      rootProjection,
      overview,
      childProjections: new Map([[CHILD_A_ID, childAProjection]]),
      providers: undefined,
      providersByEnvironment: new Map(),
    });

    expect(model.nodes.map((node) => node.threadId)).toEqual([
      ROOT_ID,
      CHILD_A_ID,
      CHILD_B_ID,
      GRANDCHILD_ID,
    ]);
    expect(model.edges.map((edge) => `${edge.sourceId}->${edge.targetId}`)).toEqual([
      `thread:${ROOT_ID}->thread:${CHILD_A_ID}`,
      `thread:${ROOT_ID}->thread:${CHILD_B_ID}`,
      `thread:${CHILD_A_ID}->thread:${GRANDCHILD_ID}`,
    ]);
    expect(model.activeCount).toBe(2);
    expect(model.childThreadIds).toEqual([CHILD_A_ID, CHILD_B_ID, GRANDCHILD_ID]);

    const kinds = model.messages.map((entry) => entry.kind);
    expect(kinds).toContain("delegation");
    expect(kinds).toContain("progress");
    expect(kinds).toContain("result");
    expect(kinds).toContain("direct_message");
    expect(kinds).toContain("live_output");

    const directMsg = model.messages.find((entry) => entry.kind === "direct_message");
    expect(directMsg?.fromThreadId).toBe(CHILD_B_ID);
    expect(directMsg?.toThreadId).toBe(ROOT_ID);
    expect(directMsg?.edgeId).toBe(`thread:${ROOT_ID}->thread:${CHILD_B_ID}`);
  });

  it("puts each agent in the board column that says who has to act next", () => {
    const askedAt = makeUtc("2026-12-14T10:05:00.000Z");
    const asks = (kind: "user_input" | "command") =>
      ({
        pendingRuntimeRequest: { kind, createdAt: askedAt },
      }) as unknown as Partial<OrchestrationV2ThreadShell>;
    const columnsOf = (
      root: Partial<OrchestrationV2ThreadShell>,
      children: ReadonlyArray<
        readonly [
          title: string,
          status: OrchestrationV2ThreadShell["status"],
          source?: Partial<OrchestrationV2ThreadShell>,
        ]
      >,
    ) => {
      const { nodes } = buildAgentGraphModel({
        environmentId: ENV_ID,
        rootThreadId: ROOT_ID,
        rootShell: makeShell({ id: ROOT_ID, title: "Main", source: root }).source,
        rootProjection: null,
        overview: {
          rows: children.map(([title, status, source]) => ({
            key: title,
            parentThreadId: ROOT_ID,
            childThreadId: title as ThreadId,
            depth: 0,
            status,
            active: status === "running",
            subagent: null,
            childShell: makeShell({
              id: title as ThreadId,
              title,
              parentThreadId: ROOT_ID,
              relationshipToParent: "subagent",
              status,
              ...(source ? { source } : {}),
            }).source,
            workflowGroup: null,
          })),
          workflowMemberDescendants: new Map(),
        } as unknown as ThreadSubagentsOverview,
        childProjections: new Map(),
        providers: undefined,
        providersByEnvironment: new Map(),
      });
      return Object.fromEntries(
        agentStatusColumns(nodes).map((column) => [
          column.id,
          column.nodes.map((node) => node.title),
        ]),
      );
    };

    expect(
      columnsOf({ status: "running", activityRunStatus: "running" }, [
        ["Wants approval", "running", asks("command")],
        ["Asks its working parent", "running", asks("user_input")],
        ["Works", "running"],
        ["Was stopped", "interrupted"],
        ["Broke", "failed"],
        ["Finished", "completed"],
      ]),
    ).toEqual({
      needs_you: ["Wants approval"],
      working: ["Main", "Works"],
      waiting: ["Asks its working parent"],
      stopped: ["Was stopped", "Broke"],
      done: ["Finished"],
    });
    // The parent has had its turn after the question, so only you can still answer it.
    expect(
      columnsOf(
        {
          status: "completed",
          latestRunRequestedAt: makeUtc("2026-12-14T10:06:00.000Z"),
          pendingBackgroundTasks: [{ kind: "subagent", taskId: "task" }],
        } as unknown as Partial<OrchestrationV2ThreadShell>,
        [["Asks", "running", asks("user_input")]],
      ),
    ).toEqual({ needs_you: ["Asks"], working: [], waiting: ["Main"], done: [] });
    expect(columnsOf({ status: "running", ...asks("user_input") }, [])).toEqual({
      needs_you: ["Main"],
      working: [],
      done: [],
    });
  });

  it("lays out nodes cleanly without overlaps in top-down and left-right modes and honors drag offsets", () => {
    const model = buildAgentGraphModel({
      environmentId: ENV_ID,
      rootThreadId: ROOT_ID,
      rootShell: makeShell({ id: ROOT_ID, title: "Root" }).source,
      rootProjection: null,
      overview: {
        rows: [
          {
            key: "r1",
            parentThreadId: ROOT_ID,
            childThreadId: CHILD_A_ID,
            depth: 0,
            status: "completed",
            active: false,
            subagent: null,
            rawSubagent: null,
            childShell: makeShell({ id: CHILD_A_ID, title: "A" }).source,
            workflowGroup: null,
            startedAt: null,
            completedAt: null,
            updatedAt: null,
          },
          {
            key: "r2",
            parentThreadId: ROOT_ID,
            childThreadId: CHILD_B_ID,
            depth: 0,
            status: "completed",
            active: false,
            subagent: null,
            rawSubagent: null,
            childShell: makeShell({ id: CHILD_B_ID, title: "B" }).source,
            workflowGroup: null,
            startedAt: null,
            completedAt: null,
            updatedAt: null,
          },
        ],
        workflowMemberDescendants: new Map(),
        statuses: { running: 0, completed: 2, failed: 0, waiting: 0, pending: 0 },
        totalCount: 2,
      } as unknown as ThreadSubagentsOverview,
      childProjections: new Map(),
      providers: undefined,
      providersByEnvironment: new Map(),
    });

    const topDown = layoutAgentGraph({
      nodes: model.nodes,
      edges: model.edges,
      orientation: "top-down",
    });
    const [tdRoot, tdA, tdB] = topDown.nodes;
    expect(tdRoot!.y + AGENT_GRAPH_NODE_HEIGHT).toBeLessThan(tdA!.y);
    expect(tdA!.x + AGENT_GRAPH_NODE_WIDTH).toBeLessThan(tdB!.x);
    expect(tdRoot!.x).toBeCloseTo((tdA!.x + tdB!.x) / 2, 5);
    expect(topDown.edges).toHaveLength(2);
    expect(topDown.edges[0]!.path).toMatch(/^M .+ C .+/);

    const leftRight = layoutAgentGraph({
      nodes: model.nodes,
      edges: model.edges,
      orientation: "left-right",
      offsets: new Map([[`thread:${CHILD_A_ID}`, { x: 40, y: -12 }]]),
    });
    const [lrRoot, lrA, lrB] = leftRight.nodes;
    expect(lrRoot!.x + AGENT_GRAPH_NODE_WIDTH).toBeLessThan(lrA!.x);
    expect(lrA!.y + AGENT_GRAPH_NODE_HEIGHT).toBeLessThan(lrB!.y);
    expect(lrA!.x).toBe(lrB!.x + 40);
  });

  it("wraps 4+ subagents into a non-overlapping grid and fits inside the canvas viewport", () => {
    const childIds = Array.from(
      { length: 8 },
      (_, index) => `thread-worker-${index + 1}` as ThreadId,
    );
    const model = buildAgentGraphModel({
      environmentId: ENV_ID,
      rootThreadId: ROOT_ID,
      rootShell: makeShell({ id: ROOT_ID, title: "Coordinator" }).source,
      rootProjection: null,
      overview: {
        rows: childIds.map((id, index) => ({
          key: `row-${index}`,
          parentThreadId: ROOT_ID,
          childThreadId: id,
          depth: 0,
          status: "running",
          active: true,
          subagent: null,
          rawSubagent: null,
          childShell: makeShell({ id, title: `Worker ${index + 1}`, status: "running" }).source,
          workflowGroup: null,
          startedAt: null,
          completedAt: null,
          updatedAt: null,
        })),
        workflowMemberDescendants: new Map(),
        statuses: { running: 8, completed: 0, failed: 0, waiting: 0, pending: 0 },
        totalCount: 8,
      } as unknown as ThreadSubagentsOverview,
      childProjections: new Map(),
      providers: undefined,
      providersByEnvironment: new Map(),
    });

    const viewport = { width: 820, height: 700 };
    for (const orientation of ["top-down", "left-right"] as const) {
      const layout = layoutAgentGraph({
        nodes: model.nodes,
        edges: model.edges,
        orientation,
        viewport,
      });

      const workerNodes = layout.nodes.filter((entry) => entry.node.parentId !== null);
      const distinctY = new Set(workerNodes.map((entry) => Math.round(entry.y)));
      const distinctX = new Set(workerNodes.map((entry) => Math.round(entry.x)));
      expect(distinctY.size).toBeGreaterThan(1);
      expect(distinctX.size).toBeGreaterThan(1);

      // No two node cards overlap.
      for (let i = 0; i < layout.nodes.length; i += 1) {
        const a = layout.nodes[i]!;
        for (let j = i + 1; j < layout.nodes.length; j += 1) {
          const b = layout.nodes[j]!;
          const overlapsX =
            a.x < b.x + AGENT_GRAPH_NODE_WIDTH && a.x + AGENT_GRAPH_NODE_WIDTH > b.x;
          const overlapsY =
            a.y < b.y + AGENT_GRAPH_NODE_HEIGHT && a.y + AGENT_GRAPH_NODE_HEIGHT > b.y;
          expect(overlapsX && overlapsY).toBe(false);
        }
      }

      // Wrapped rows/columns route around outer rails with rounded corners.
      expect(layout.edges.some((edge) => edge.path.includes(" Q "))).toBe(true);

      // Auto-fit places the entire bounding box comfortably inside the viewport.
      const fitted = computeFitAgentGraphViewport({
        bounds: layout.bounds,
        viewport,
      });
      expect(fitted.zoom).toBeGreaterThanOrEqual(0.7);
      expect(fitted.zoom).toBeLessThanOrEqual(1);
      expect(layout.bounds.minX * fitted.zoom + fitted.pan.x).toBeGreaterThanOrEqual(0);
      expect(layout.bounds.maxX * fitted.zoom + fitted.pan.x).toBeLessThanOrEqual(viewport.width);
      expect(layout.bounds.minY * fitted.zoom + fitted.pan.y).toBeGreaterThanOrEqual(0);
      expect(layout.bounds.maxY * fitted.zoom + fitted.pan.y).toBeLessThanOrEqual(viewport.height);
    }
  });
});
