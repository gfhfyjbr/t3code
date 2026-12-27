import { sessionThreadId } from "@t3tools/client-runtime/board";
import { shellRuntime, type EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  formatSubagentDisplayTitle,
  resolveSubagentMetadata,
  subagentCardDetail,
  subagentDetailPreview,
} from "@t3tools/client-runtime/state/subagent-display";
import {
  isTerminalSubagentStatus,
  promptTitle,
  type RuntimeSubagent,
} from "@t3tools/client-runtime/state/subagentRuntime";
import { derivePendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import {
  isSubagentShellActive,
  normalizeSubagentStatus,
  type ThreadSubagentsOverview,
  type ThreadSubagentOverviewRow,
} from "@t3tools/client-runtime/state/thread-subagents";
import {
  pendingSubagentRequestsByThread,
  subagentRequest,
} from "@t3tools/client-runtime/state/threads";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  isOrchestrationV2WorkActive,
  orchestrationV2SubagentDisplayStatus,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2RemoteTaskChild,
  type OrchestrationV2Subagent,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadShell,
  type OrchestrationV2TurnItemStatus,
} from "@t3tools/contracts/orchestrationV2";
import type { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { backgroundWorkNeedsUserAction } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import * as DateTime from "effect/DateTime";
import { mSource, msg, type M } from "gt-react";

import type { AgentGraphOrientation } from "../../agentGraphStore";

export const AGENT_GRAPH_NODE_WIDTH = 248;
export const AGENT_GRAPH_NODE_HEIGHT = 122;
const GRID_WRAP_THRESHOLD = 4;
const TOP_DOWN_X_GAP = 24;
const TOP_DOWN_Y_GAP = 72;
const TOP_DOWN_GRID_ROW_GAP = 56;
const LEFT_RIGHT_X_GAP = 84;
const LEFT_RIGHT_GRID_COL_GAP = 64;
const LEFT_RIGHT_Y_GAP = 22;
const GRID_RAIL_OFFSET = 28;
const LAYOUT_PADDING = 48;
const DESK_GAP = 18;
const DESK_PADDING = 14;
const DESK_COLUMN_HEIGHT = 700;
const DESK_ROW_WIDTH = 960;

export type AgentGraphNodeKind = "root" | "subagent" | "workflow" | "workflow_member" | "remote";

export interface AgentGraphNode {
  readonly id: string;
  readonly parentId: string | null;
  readonly depth: number;
  readonly kind: AgentGraphNodeKind;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId | null;
  readonly remoteChild: OrchestrationV2RemoteTaskChild | null;
  readonly title: string;
  readonly modelLabel: string | null;
  readonly branchLabel: string | null;
  readonly providerInstanceId: ProviderInstanceId | null;
  readonly driver: ProviderDriverKind | undefined;
  readonly status: OrchestrationV2TurnItemStatus;
  /** The status to name: an agent that is held up by other work waits. */
  readonly shownStatus: OrchestrationV2TurnItemStatus;
  readonly active: boolean;
  /** What the agent needs from you. */
  readonly attention: "approval" | "user_input" | null;
  /** The approval or question it is held up by, once the thread itself has loaded. */
  readonly request: string | null;
  readonly latestPreview: string | null;
  readonly promptPreview: string | null;
  readonly startedAt: string | null;
  readonly completedAt: string | null;
  readonly updatedAt: string | null;
  readonly childCount: number;
  readonly messageCount: number;
  readonly overviewRow: ThreadSubagentOverviewRow | null;
}

export interface AgentGraphEdge {
  readonly id: string;
  readonly sourceId: string;
  readonly targetId: string;
  readonly status: OrchestrationV2TurnItemStatus;
  readonly active: boolean;
  readonly messageCount: number;
  readonly latestDirection: "down" | "up" | null;
}

export type AgentGraphMessageKind =
  | "delegation"
  | "progress"
  | "result"
  | "error"
  | "stopped"
  | "direct_message"
  | "notification"
  | "live_output";

export type AgentGraphMessageDirection = "parent_to_child" | "child_to_parent" | "peer" | "live";

export interface AgentGraphMessage {
  readonly id: string;
  readonly edgeId: string | null;
  readonly fromNodeId: string;
  readonly fromTitle: string;
  readonly fromThreadId: ThreadId | null;
  readonly toNodeId: string;
  readonly toTitle: string;
  readonly toThreadId: ThreadId | null;
  readonly direction: AgentGraphMessageDirection;
  readonly kind: AgentGraphMessageKind;
  readonly text: string;
  readonly timestampMs: number;
  readonly timestampIso: string | null;
  readonly streaming: boolean;
}

export interface AgentGraphModel {
  readonly rootNodeId: string;
  readonly nodes: ReadonlyArray<AgentGraphNode>;
  readonly edges: ReadonlyArray<AgentGraphEdge>;
  readonly messages: ReadonlyArray<AgentGraphMessage>;
  readonly activeCount: number;
  readonly childThreadIds: ReadonlyArray<ThreadId>;
}

export interface PositionedAgentGraphNode {
  readonly node: AgentGraphNode;
  readonly x: number;
  readonly y: number;
}

export interface PositionedAgentGraphEdge {
  readonly edge: AgentGraphEdge;
  readonly path: string;
  readonly midX: number;
  readonly midY: number;
  readonly sourceX: number;
  readonly sourceY: number;
  readonly targetX: number;
  readonly targetY: number;
}

/** A card that lies next to an agent. Its id is also its key in the layout's `offsets`. */
export interface AgentDeskItem {
  readonly id: string;
  readonly width: number;
  readonly height: number;
}

export interface AgentGraphBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface AgentGraphLayout {
  readonly nodes: ReadonlyArray<PositionedAgentGraphNode>;
  readonly edges: ReadonlyArray<PositionedAgentGraphEdge>;
  readonly items: ReadonlyArray<AgentDeskItem & AgentGraphBox>;
  /** The area an agent shares with its cards, by node id. An agent without cards has none. */
  readonly desks: ReadonlyMap<string, AgentGraphBox>;
  readonly width: number;
  readonly height: number;
  readonly bounds: {
    readonly minX: number;
    readonly minY: number;
    readonly maxX: number;
    readonly maxY: number;
  };
}

export interface AgentFamilyOption {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly title: string;
  readonly active: boolean;
  readonly runningSubagentCount: number;
  readonly subagentCount: number;
  readonly updatedAtMs: number;
}

function nonEmpty(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : null;
}

function cleanPreview(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/^Requested model [^;\n]+;\s*the provider reported running [^.\n]+\.\s*/i, "")
    .replace(/\[([^\]]+)\]\([^)\s]*(?:\)|$)/g, "$1")
    .replace(/[*`#]+/g, "")
    .trim();
  return subagentCardDetail(cleaned.length > 0 ? cleaned : raw);
}

/** The server gives an unfinished task a result that starts by naming its status. */
function withoutStatusLine(result: string): string {
  return result.replace(/^\s*Child task ended with status \w+\.\s*/i, "").trim();
}

/** What an agent that did not finish left as its reason. */
function endReasonPreview(
  status: OrchestrationV2TurnItemStatus,
  result: string | null | undefined,
): string | null {
  if (status !== "failed" && status !== "cancelled" && status !== "interrupted") return null;
  return cleanPreview(result && withoutStatusLine(result));
}

function answerKind(status: OrchestrationV2TurnItemStatus): "result" | "error" | "stopped" {
  if (status === "failed") return "error";
  return status === "cancelled" || status === "interrupted" ? "stopped" : "result";
}

function shownAgentStatus(
  status: OrchestrationV2TurnItemStatus,
  shell: OrchestrationV2ThreadShell | null,
  subagent?: OrchestrationV2Subagent | null,
): OrchestrationV2TurnItemStatus {
  if (shell !== null) {
    if (status === "running" && shell.blockedOnThreadWait === true) return "waiting";
    // The turn is over, but the work it left running wakes the agent again.
    if (status === "completed" && shellRuntime(shell)?.status === "idle") return "waiting";
  }
  return orchestrationV2SubagentDisplayStatus({ status, parked: subagent?.parked });
}

/** What a main thread asks of you itself. `subagentRequest` answers for child threads only. */
function ownRequest(shell: OrchestrationV2ThreadShell): AgentGraphNode["attention"] {
  const kind = shell.pendingRuntimeRequest?.kind;
  if (kind !== undefined && kind !== "auth_refresh") {
    return kind === "user_input" ? "user_input" : "approval";
  }
  return backgroundWorkNeedsUserAction(shell.pendingBackgroundTasks ?? []) ? "user_input" : null;
}

/** A question goes to the parent agent first, and to you once that one is done, as in the sidebar. */
function parentAnswers(
  child: OrchestrationV2ThreadShell,
  parent: OrchestrationV2ThreadShell | null | undefined,
): boolean {
  return parent != null && !pendingSubagentRequestsByThread([parent, child]).has(parent.id);
}

function requestText(
  request: AgentGraphNode["attention"],
  projection: OrchestrationV2ThreadProjection | null | undefined,
): string | null {
  if (request === null || !projection) return null;
  const { approvals, userInputs } = derivePendingThreadRequests(projection);
  return cleanPreview(
    request === "approval" ? approvals[0]?.detail : userInputs[0]?.questions[0]?.question,
  );
}

/** What the agent said last. The newest message in its thread can be the notice that woke it. */
function latestAssistantMessage(
  projection: OrchestrationV2ThreadProjection | null | undefined,
): OrchestrationV2ConversationMessage | undefined {
  return projection?.messages.findLast(
    (message) => message.role === "assistant" && message.text.trim().length > 0,
  );
}

function shellAssistantText(shell: OrchestrationV2ThreadShell | null): string | null {
  const message = shell?.latestVisibleMessage;
  return message?.role === "assistant" ? message.text : null;
}

function utcToIso(value: DateTime.Utc | null | undefined): string | null {
  return value ? DateTime.formatIso(value) : null;
}

function utcToMs(value: DateTime.Utc | null | undefined): number {
  return value ? DateTime.toEpochMillis(value) : 0;
}

function isoToMs(value: string | null | undefined): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function edgeIdOf(sourceId: string, targetId: string): string {
  return `${sourceId}->${targetId}`;
}

export function resolveRootThreadIdFromShells(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  shells: ReadonlyArray<EnvironmentThreadShell>,
): ThreadId {
  const byId = new Map<ThreadId, EnvironmentThreadShell>();
  for (const shell of shells) {
    if (shell.environmentId === environmentId) {
      byId.set(shell.id, shell);
    }
  }
  return sessionThreadId(threadId, (id) => byId.get(id)?.source.lineage);
}

export function collectAgentFamilyRoots(
  shells: ReadonlyArray<EnvironmentThreadShell>,
  currentRef: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId } | null,
): ReadonlyArray<AgentFamilyOption> {
  const byEnvAndId = new Map<string, EnvironmentThreadShell>();
  const childCountByRootKey = new Map<string, number>();
  const activeChildrenByRootKey = new Map<string, number>();

  for (const shell of shells) {
    byEnvAndId.set(`${shell.environmentId}:${shell.id}`, shell);
  }

  for (const shell of shells) {
    if (
      shell.source.lineage.relationshipToParent === "subagent" &&
      shell.source.lineage.sideChat !== true
    ) {
      const rootId = sessionThreadId(
        shell.id,
        (id) => byEnvAndId.get(`${shell.environmentId}:${id}`)?.source.lineage,
      );
      if (rootId !== shell.id) {
        const rootKey = `${shell.environmentId}:${rootId}`;
        childCountByRootKey.set(rootKey, (childCountByRootKey.get(rootKey) ?? 0) + 1);
        if (isSubagentShellActive(shell.source)) {
          activeChildrenByRootKey.set(rootKey, (activeChildrenByRootKey.get(rootKey) ?? 0) + 1);
        }
      }
    }
  }

  const options: AgentFamilyOption[] = [];
  const included = new Set<string>();

  for (const shell of shells) {
    if (
      shell.source.lineage.parentThreadId !== null &&
      shell.source.lineage.relationshipToParent === "subagent"
    ) {
      continue;
    }
    const key = `${shell.environmentId}:${shell.id}`;
    const childCount = childCountByRootKey.get(key) ?? 0;
    const runningSubagentCount = Math.max(
      shell.runningSubagentCount ?? 0,
      activeChildrenByRootKey.get(key) ?? 0,
    );
    const isCurrent =
      currentRef !== null &&
      currentRef.environmentId === shell.environmentId &&
      currentRef.threadId === shell.id;
    if (childCount === 0 && runningSubagentCount === 0 && !isCurrent) {
      continue;
    }
    included.add(key);
    options.push({
      environmentId: shell.environmentId,
      threadId: shell.id,
      title: nonEmpty(shell.title) ?? shell.id,
      active: runningSubagentCount > 0 || isSubagentShellActive(shell.source),
      runningSubagentCount,
      subagentCount: Math.max(childCount, runningSubagentCount),
      updatedAtMs: utcToMs(shell.source.updatedAt),
    });
  }

  if (currentRef !== null) {
    const key = `${currentRef.environmentId}:${currentRef.threadId}`;
    if (!included.has(key)) {
      const shell = byEnvAndId.get(key);
      options.push({
        environmentId: currentRef.environmentId,
        threadId: currentRef.threadId,
        title: nonEmpty(shell?.title) ?? currentRef.threadId,
        active: shell ? isSubagentShellActive(shell.source) : false,
        runningSubagentCount: shell?.runningSubagentCount ?? 0,
        subagentCount: childCountByRootKey.get(key) ?? 0,
        updatedAtMs: shell ? utcToMs(shell.source.updatedAt) : Date.now(),
      });
    }
  }

  options.sort((left, right) => {
    if (left.runningSubagentCount !== right.runningSubagentCount) {
      return right.runningSubagentCount - left.runningSubagentCount;
    }
    if (left.subagentCount !== right.subagentCount) {
      return right.subagentCount - left.subagentCount;
    }
    return right.updatedAtMs - left.updatedAtMs;
  });

  return options;
}

function collectProjectionInterAgentMessages(input: {
  readonly projection: OrchestrationV2ThreadProjection;
  readonly nodeByThreadId: ReadonlyMap<ThreadId, AgentGraphNode>;
  readonly edgeIdSet: ReadonlySet<string>;
  readonly out: AgentGraphMessage[];
  readonly seenIds: Set<string>;
}): void {
  const { projection, nodeByThreadId, edgeIdSet, out, seenIds } = input;
  const recipientNode = nodeByThreadId.get(projection.thread.id);
  if (!recipientNode) return;

  for (const message of projection.messages) {
    const text = message.text.trim();
    if (text.length === 0) continue;
    const messageKey = `msg:${projection.thread.id}:${message.id}`;
    if (seenIds.has(messageKey)) continue;

    if (message.senderThreadId !== undefined) {
      const senderNode = nodeByThreadId.get(message.senderThreadId);
      if (senderNode && senderNode.id !== recipientNode.id) {
        seenIds.add(messageKey);
        // A task reaches the child as its first message. The parent's record of it says the same,
        // but loses the text once the child is done.
        const isTask =
          message === projection.messages[0] && recipientNode.parentId === senderNode.id;
        if (
          isTask &&
          out.some((entry) => entry.kind === "delegation" && entry.toNodeId === recipientNode.id)
        ) {
          continue;
        }
        const directEdge = edgeIdSet.has(edgeIdOf(senderNode.id, recipientNode.id))
          ? edgeIdOf(senderNode.id, recipientNode.id)
          : edgeIdSet.has(edgeIdOf(recipientNode.id, senderNode.id))
            ? edgeIdOf(recipientNode.id, senderNode.id)
            : null;
        const direction: AgentGraphMessageDirection =
          recipientNode.parentId === senderNode.id
            ? "parent_to_child"
            : senderNode.parentId === recipientNode.id
              ? "child_to_parent"
              : "peer";
        out.push({
          id: messageKey,
          edgeId: directEdge,
          fromNodeId: senderNode.id,
          fromTitle: senderNode.title,
          fromThreadId: senderNode.threadId,
          toNodeId: recipientNode.id,
          toTitle: recipientNode.title,
          toThreadId: recipientNode.threadId,
          direction,
          kind: isTask ? "delegation" : "direct_message",
          text,
          timestampMs: utcToMs(message.createdAt),
          timestampIso: utcToIso(message.createdAt),
          streaming: message.streaming,
        });
        continue;
      }
    }

    if (message.notification !== undefined) {
      const source = message.notification.source;
      const sourceThreadId =
        "childThreadId" in source && source.childThreadId !== undefined
          ? source.childThreadId
          : null;
      const sourceNode = sourceThreadId ? nodeByThreadId.get(sourceThreadId) : null;
      if (sourceNode && sourceNode.id !== recipientNode.id) {
        seenIds.add(messageKey);
        const directEdge = edgeIdSet.has(edgeIdOf(recipientNode.id, sourceNode.id))
          ? edgeIdOf(recipientNode.id, sourceNode.id)
          : null;
        out.push({
          id: messageKey,
          edgeId: directEdge,
          fromNodeId: sourceNode.id,
          fromTitle: sourceNode.title,
          fromThreadId: sourceNode.threadId,
          toNodeId: recipientNode.id,
          toTitle: recipientNode.title,
          toThreadId: recipientNode.threadId,
          direction: "child_to_parent",
          kind: "notification",
          // The message itself is written for the agent.
          text: message.notification.summary,
          timestampMs: utcToMs(message.createdAt),
          timestampIso: utcToIso(message.createdAt),
          streaming: message.streaming,
        });
      }
    }
  }

  // Include latest assistant message from each non-root child thread so users can watch live child output.
  // Once the child is done, that message is the result its record already brought.
  if (
    recipientNode.parentId !== null &&
    (recipientNode.active ||
      !out.some(
        (entry) =>
          entry.fromNodeId === recipientNode.id &&
          (entry.kind === "result" || entry.kind === "error" || entry.kind === "stopped"),
      ))
  ) {
    const latestAssistant = latestAssistantMessage(projection);
    if (latestAssistant !== undefined) {
      const liveId = `live:${projection.thread.id}:${latestAssistant.id}`;
      if (!seenIds.has(liveId)) {
        seenIds.add(liveId);
        const parentNode =
          Array.from(nodeByThreadId.values()).find((node) => node.id === recipientNode.parentId) ??
          recipientNode;
        const directEdge = edgeIdSet.has(edgeIdOf(parentNode.id, recipientNode.id))
          ? edgeIdOf(parentNode.id, recipientNode.id)
          : null;
        out.push({
          id: liveId,
          edgeId: directEdge,
          fromNodeId: recipientNode.id,
          fromTitle: recipientNode.title,
          fromThreadId: recipientNode.threadId,
          toNodeId: parentNode.id,
          toTitle: parentNode.title,
          toThreadId: parentNode.threadId,
          direction: "live",
          kind: "live_output",
          text: latestAssistant.text.trim(),
          // Its last update would make streaming agents trade places all the time.
          timestampMs: utcToMs(latestAssistant.createdAt),
          timestampIso: utcToIso(latestAssistant.createdAt),
          streaming: latestAssistant.streaming,
        });
      }
    }
  }
}

export function buildAgentGraphModel(input: {
  readonly environmentId: EnvironmentId;
  readonly rootThreadId: ThreadId;
  readonly rootShell: OrchestrationV2ThreadShell | null;
  readonly rootProjection: OrchestrationV2ThreadProjection | null;
  readonly overview: ThreadSubagentsOverview;
  readonly childProjections: ReadonlyMap<ThreadId, OrchestrationV2ThreadProjection>;
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
  readonly providersByEnvironment: ReadonlyMap<string, ReadonlyArray<ServerProvider>>;
  readonly resolve?: M;
}): AgentGraphModel {
  const resolve = input.resolve ?? mSource;
  const { environmentId, rootThreadId, rootShell, rootProjection, overview } = input;
  const rootNodeId = `thread:${rootThreadId}`;

  const rootThread = rootProjection?.thread ?? rootShell;
  const rootProviderInstanceId =
    rootThread?.modelSelection?.instanceId ?? rootThread?.providerInstanceId ?? null;
  const rootProvider = input.providers?.find(
    (provider) => provider.instanceId === rootProviderInstanceId,
  );
  const rootStatus = rootShell
    ? normalizeSubagentStatus(rootShell.activityRunStatus ?? rootShell.status)
    : "idle";
  const rootActive = isOrchestrationV2WorkActive(rootStatus);
  const rootAttention = rootShell ? ownRequest(rootShell) : null;
  const rootLatestPreview = cleanPreview(
    latestAssistantMessage(rootProjection)?.text ?? shellAssistantText(rootShell),
  );
  const rootMeta = resolveSubagentMetadata(
    {
      model: rootThread?.modelSelection?.model ?? null,
      modelSelection: rootThread?.modelSelection,
      provider: rootProvider,
      parentThread: null,
      childThread: rootThread,
    },
    resolve,
  );

  const rawNodes: Array<Omit<AgentGraphNode, "childCount" | "messageCount">> = [
    {
      id: rootNodeId,
      parentId: null,
      depth: 0,
      kind: "root",
      environmentId,
      threadId: rootThreadId,
      remoteChild: null,
      title: nonEmpty(rootThread?.title) ?? resolve(msg("Main thread")),
      modelLabel: rootMeta.modelSlug !== null ? rootMeta.modelLabel : null,
      branchLabel: rootThread?.branch ?? null,
      providerInstanceId: rootProviderInstanceId,
      driver: rootProvider?.driver,
      status: rootStatus,
      shownStatus: shownAgentStatus(rootStatus, rootShell),
      active: rootActive,
      attention: rootAttention,
      request: requestText(rootAttention, rootProjection),
      latestPreview: rootLatestPreview,
      promptPreview: cleanPreview(rootProjection?.messages[0]?.text),
      startedAt: utcToIso(rootShell?.activityRunStartedAt ?? rootShell?.latestRunStartedAt),
      completedAt: rootActive ? null : utcToIso(rootShell?.latestRunCompletedAt),
      updatedAt: utcToIso(rootShell?.updatedAt),
      overviewRow: null,
    },
  ];

  const addedIds = new Set<string>([rootNodeId]);
  const nodeIdByThreadId = new Map<ThreadId, string>([[rootThreadId, rootNodeId]]);
  const shellByThreadId = new Map([[rootThreadId, rootShell]]);
  const subagentRecordsForMessages: Array<{
    readonly parentNodeId: string;
    readonly childNodeId: string;
    readonly subagent: OrchestrationV2Subagent;
  }> = [];
  const workflowMemberMessages: Array<{
    readonly parentNodeId: string;
    readonly childNodeId: string;
    readonly member: RuntimeSubagent;
  }> = [];

  const pushOverviewRow = (row: ThreadSubagentOverviewRow, parentNodeIdOverride?: string) => {
    const nodeId = row.childThreadId !== null ? `thread:${row.childThreadId}` : row.key;
    if (addedIds.has(nodeId)) return;
    addedIds.add(nodeId);
    if (row.childThreadId !== null) {
      nodeIdByThreadId.set(row.childThreadId, nodeId);
    }

    const parentNodeId =
      parentNodeIdOverride ?? nodeIdByThreadId.get(row.parentThreadId) ?? rootNodeId;
    const { subagent, childShell, workflowGroup } = row;
    if (row.childThreadId !== null) shellByThreadId.set(row.childThreadId, childShell);
    const isRemote = subagent?.remoteChild !== undefined;
    const title = formatSubagentDisplayTitle(
      nonEmpty(workflowGroup?.workflow.workflowName) ??
        nonEmpty(childShell?.title) ??
        nonEmpty(subagent?.title) ??
        (subagent && subagent.prompt.trim().length > 0 ? promptTitle(subagent.prompt) : null) ??
        resolve(msg("Subagent")),
    );
    const childSelection =
      subagent?.origin === "app_owned" ? childShell?.modelSelection : subagent?.modelSelection;
    const providerInstanceId =
      childSelection?.instanceId ??
      subagent?.providerInstanceId ??
      childShell?.providerInstanceId ??
      null;
    const providerList = isRemote
      ? input.providersByEnvironment.get(subagent.remoteChild.environmentId)
      : input.providers;
    const provider = providerList?.find((entry) => entry.instanceId === providerInstanceId);
    const driver = provider?.driver ?? subagent?.driver;
    const metadata = resolveSubagentMetadata(
      {
        model: subagent?.model ?? null,
        modelSelection: childSelection ?? childShell?.modelSelection,
        provider,
        parentThread: rootThread,
        childThread: childShell,
      },
      resolve,
    );
    const childProjection =
      row.childThreadId !== null ? input.childProjections.get(row.childThreadId) : undefined;
    const latestPreview =
      endReasonPreview(row.status, subagent?.result) ??
      cleanPreview(
        latestAssistantMessage(childProjection)?.text ??
          (subagent ? subagentDetailPreview(subagent) : null) ??
          shellAssistantText(childShell),
      );
    const promptPreview = cleanPreview(subagent?.prompt ?? null);
    const request = childShell === null ? null : subagentRequest(childShell);
    const asksParent =
      request !== null &&
      childShell !== null &&
      parentAnswers(childShell, shellByThreadId.get(row.parentThreadId));

    rawNodes.push({
      id: nodeId,
      parentId: parentNodeId,
      depth: row.depth + 1,
      kind: isRemote ? "remote" : workflowGroup !== null ? "workflow" : "subagent",
      environmentId: isRemote ? subagent.remoteChild.environmentId : environmentId,
      threadId: row.childThreadId,
      remoteChild: subagent?.remoteChild ?? null,
      title,
      modelLabel: metadata.modelSlug !== null ? metadata.modelLabel : null,
      branchLabel:
        childShell?.branch && childShell.branch !== rootThread?.branch ? childShell.branch : null,
      providerInstanceId,
      driver,
      status: row.status,
      shownStatus: asksParent ? "waiting" : shownAgentStatus(row.status, childShell, subagent),
      active: row.active,
      attention: asksParent ? null : request,
      request: requestText(request, childProjection),
      latestPreview,
      promptPreview,
      startedAt: utcToIso(row.startedAt),
      completedAt: utcToIso(row.completedAt),
      updatedAt: utcToIso(row.updatedAt),
      overviewRow: row,
    });

    if (subagent !== null) {
      subagentRecordsForMessages.push({
        parentNodeId,
        childNodeId: nodeId,
        subagent,
      });
    }

    if (workflowGroup !== null) {
      const members = [
        ...workflowGroup.phases.flatMap((phase) => phase.members),
        ...workflowGroup.unphasedMembers,
      ];
      for (const member of members) {
        const memberThreadId = member.childThreadId as ThreadId | null;
        const memberNodeId =
          memberThreadId !== null ? `thread:${memberThreadId}` : `wf:${member.id}`;
        if (addedIds.has(memberNodeId)) continue;
        addedIds.add(memberNodeId);
        if (memberThreadId !== null) {
          nodeIdByThreadId.set(memberThreadId, memberNodeId);
        }
        const memberStatus = normalizeSubagentStatus(member.status);
        const memberActive = isOrchestrationV2WorkActive(memberStatus);
        const memberProjection =
          memberThreadId !== null ? input.childProjections.get(memberThreadId) : undefined;
        const memberPreview =
          endReasonPreview(memberStatus, member.error) ??
          cleanPreview(
            latestAssistantMessage(memberProjection)?.text ??
              (isTerminalSubagentStatus(member.status)
                ? (member.error ?? member.result ?? member.progress)
                : member.progress),
          );
        rawNodes.push({
          id: memberNodeId,
          parentId: nodeId,
          depth: row.depth + 2,
          kind: "workflow_member",
          environmentId,
          threadId: memberThreadId,
          remoteChild: null,
          title: formatSubagentDisplayTitle(member.title),
          modelLabel: member.model,
          branchLabel: null,
          providerInstanceId,
          driver,
          status: memberStatus,
          shownStatus: memberStatus,
          active: memberActive,
          attention: null,
          request: null,
          latestPreview: memberPreview,
          promptPreview: cleanPreview(member.progress),
          startedAt: member.startedAt,
          completedAt: member.completedAt,
          updatedAt: member.updatedAt,
          overviewRow: null,
        });
        workflowMemberMessages.push({
          parentNodeId: nodeId,
          childNodeId: memberNodeId,
          member,
        });
        if (memberThreadId !== null) {
          for (const descendant of overview.workflowMemberDescendants.get(memberThreadId) ?? []) {
            pushOverviewRow(descendant, memberNodeId);
          }
        }
      }
    }
  };

  for (const row of overview.rows) {
    pushOverviewRow(row);
  }

  // Also include nested subagents discovered inside loaded child projections.
  for (const [childThreadId, childProjection] of input.childProjections.entries()) {
    const parentNodeId = nodeIdByThreadId.get(childThreadId);
    if (!parentNodeId) continue;
    for (const subagent of childProjection.subagents) {
      const nestedNodeId =
        subagent.childThreadId !== null
          ? `thread:${subagent.childThreadId}`
          : subagent.remoteChild !== undefined
            ? `remote:${subagent.remoteChild.environmentId}:${subagent.remoteChild.threadId}`
            : `subagent:${subagent.id}`;
      if (addedIds.has(nestedNodeId)) {
        subagentRecordsForMessages.push({
          parentNodeId,
          childNodeId: nestedNodeId,
          subagent,
        });
        continue;
      }
      addedIds.add(nestedNodeId);
      if (subagent.childThreadId !== null) {
        nodeIdByThreadId.set(subagent.childThreadId, nestedNodeId);
      }
      const parentRaw = rawNodes.find((entry) => entry.id === parentNodeId);
      const status = normalizeSubagentStatus(subagent.status);
      rawNodes.push({
        id: nestedNodeId,
        parentId: parentNodeId,
        depth: (parentRaw?.depth ?? 1) + 1,
        kind: subagent.remoteChild ? "remote" : "subagent",
        environmentId: subagent.remoteChild?.environmentId ?? environmentId,
        threadId: subagent.childThreadId,
        remoteChild: subagent.remoteChild ?? null,
        title: formatSubagentDisplayTitle(
          nonEmpty(subagent.title) ??
            (subagent.prompt.trim().length > 0 ? promptTitle(subagent.prompt) : null) ??
            resolve(msg("Subagent")),
        ),
        modelLabel: subagent.model,
        branchLabel: null,
        providerInstanceId: subagent.providerInstanceId,
        driver: subagent.driver,
        status,
        shownStatus: shownAgentStatus(status, null, subagent),
        active: isOrchestrationV2WorkActive(status),
        attention: null,
        request: null,
        latestPreview:
          endReasonPreview(status, subagent.result) ??
          cleanPreview(subagentDetailPreview(subagent)),
        promptPreview: cleanPreview(subagent.prompt),
        startedAt: utcToIso(subagent.startedAt),
        completedAt: utcToIso(subagent.completedAt),
        updatedAt: utcToIso(subagent.updatedAt),
        overviewRow: null,
      });
      subagentRecordsForMessages.push({
        parentNodeId,
        childNodeId: nestedNodeId,
        subagent,
      });
    }
  }

  const childCounts = new Map<string, number>();
  for (const node of rawNodes) {
    if (node.parentId !== null) {
      childCounts.set(node.parentId, (childCounts.get(node.parentId) ?? 0) + 1);
    }
  }

  const prelimNodes: AgentGraphNode[] = rawNodes.map((node) => ({
    ...node,
    childCount: childCounts.get(node.id) ?? 0,
    messageCount: 0,
  }));
  const nodeById = new Map(prelimNodes.map((node) => [node.id, node]));
  const nodeByThreadId = new Map<ThreadId, AgentGraphNode>();
  for (const node of prelimNodes) {
    if (node.threadId !== null && node.environmentId === environmentId) {
      nodeByThreadId.set(node.threadId, node);
    }
  }

  const edgeIdSet = new Set<string>();
  for (const node of prelimNodes) {
    if (node.parentId !== null && nodeById.has(node.parentId)) {
      edgeIdSet.add(edgeIdOf(node.parentId, node.id));
    }
  }

  const messages: AgentGraphMessage[] = [];
  const seenMessageIds = new Set<string>();

  for (const { parentNodeId, childNodeId, subagent } of subagentRecordsForMessages) {
    const parentNode = nodeById.get(parentNodeId);
    const childNode = nodeById.get(childNodeId);
    if (!parentNode || !childNode) continue;
    const edgeId = edgeIdOf(parentNodeId, childNodeId);

    const promptText = subagent.prompt.trim();
    if (promptText.length > 0) {
      const id = `delegation:${subagent.id}`;
      if (!seenMessageIds.has(id)) {
        seenMessageIds.add(id);
        const ts = subagent.startedAt ?? subagent.updatedAt;
        messages.push({
          id,
          edgeId,
          fromNodeId: parentNode.id,
          fromTitle: parentNode.title,
          fromThreadId: parentNode.threadId,
          toNodeId: childNode.id,
          toTitle: childNode.title,
          toThreadId: childNode.threadId,
          direction: "parent_to_child",
          kind: "delegation",
          text: promptText,
          timestampMs: utcToMs(ts),
          timestampIso: utcToIso(ts),
          streaming: false,
        });
      }
    }

    const progressText = subagent.progress?.trim() ?? "";
    if (progressText.length > 0 && isOrchestrationV2WorkActive(subagent.status)) {
      const id = `progress:${subagent.id}`;
      if (!seenMessageIds.has(id)) {
        seenMessageIds.add(id);
        messages.push({
          id,
          edgeId,
          fromNodeId: childNode.id,
          fromTitle: childNode.title,
          fromThreadId: childNode.threadId,
          toNodeId: parentNode.id,
          toTitle: parentNode.title,
          toThreadId: parentNode.threadId,
          direction: "child_to_parent",
          kind: "progress",
          text: progressText,
          timestampMs: utcToMs(subagent.updatedAt),
          timestampIso: utcToIso(subagent.updatedAt),
          streaming: true,
        });
      }
    }

    const resultText = subagent.result?.trim() ?? "";
    if (resultText.length > 0) {
      const id = `result:${subagent.id}`;
      if (!seenMessageIds.has(id)) {
        seenMessageIds.add(id);
        const ts = subagent.completedAt ?? subagent.updatedAt;
        messages.push({
          id,
          edgeId,
          fromNodeId: childNode.id,
          fromTitle: childNode.title,
          fromThreadId: childNode.threadId,
          toNodeId: parentNode.id,
          toTitle: parentNode.title,
          toThreadId: parentNode.threadId,
          direction: "child_to_parent",
          kind: answerKind(subagent.status),
          text: withoutStatusLine(resultText),
          timestampMs: utcToMs(ts),
          timestampIso: utcToIso(ts),
          streaming: false,
        });
      }
    }
  }

  for (const { parentNodeId, childNodeId, member } of workflowMemberMessages) {
    const parentNode = nodeById.get(parentNodeId);
    const childNode = nodeById.get(childNodeId);
    if (!parentNode || !childNode) continue;
    const edgeId = edgeIdOf(parentNodeId, childNodeId);

    const promptText = member.progress?.trim() ?? "";
    if (promptText.length > 0) {
      const id = `wf-delegation:${member.id}`;
      if (!seenMessageIds.has(id)) {
        seenMessageIds.add(id);
        const iso = member.startedAt ?? member.firstSeenAt;
        messages.push({
          id,
          edgeId,
          fromNodeId: parentNode.id,
          fromTitle: parentNode.title,
          fromThreadId: parentNode.threadId,
          toNodeId: childNode.id,
          toTitle: childNode.title,
          toThreadId: childNode.threadId,
          direction: "parent_to_child",
          kind: "delegation",
          text: promptText,
          timestampMs: isoToMs(iso),
          timestampIso: iso,
          streaming: false,
        });
      }
    }

    const replyText = (member.error ?? member.result)?.trim() ?? "";
    if (replyText.length > 0) {
      const id = `wf-result:${member.id}`;
      if (!seenMessageIds.has(id)) {
        seenMessageIds.add(id);
        const iso = member.completedAt ?? member.updatedAt;
        messages.push({
          id,
          edgeId,
          fromNodeId: childNode.id,
          fromTitle: childNode.title,
          fromThreadId: childNode.threadId,
          toNodeId: parentNode.id,
          toTitle: parentNode.title,
          toThreadId: parentNode.threadId,
          direction: "child_to_parent",
          kind: answerKind(normalizeSubagentStatus(member.status)),
          text: replyText,
          timestampMs: isoToMs(iso),
          timestampIso: iso,
          streaming: false,
        });
      }
    }
  }

  if (rootProjection !== null) {
    collectProjectionInterAgentMessages({
      projection: rootProjection,
      nodeByThreadId,
      edgeIdSet,
      out: messages,
      seenIds: seenMessageIds,
    });
  }
  for (const childProjection of input.childProjections.values()) {
    collectProjectionInterAgentMessages({
      projection: childProjection,
      nodeByThreadId,
      edgeIdSet,
      out: messages,
      seenIds: seenMessageIds,
    });
  }

  messages.sort((left, right) => {
    if (left.timestampMs !== right.timestampMs) return left.timestampMs - right.timestampMs;
    return left.id.localeCompare(right.id);
  });

  const messageCountByNodeId = new Map<string, number>();
  const messageCountByEdgeId = new Map<string, number>();
  const latestDirectionByEdgeId = new Map<string, "down" | "up">();

  for (const entry of messages) {
    messageCountByNodeId.set(
      entry.fromNodeId,
      (messageCountByNodeId.get(entry.fromNodeId) ?? 0) + 1,
    );
    if (entry.toNodeId !== entry.fromNodeId) {
      messageCountByNodeId.set(entry.toNodeId, (messageCountByNodeId.get(entry.toNodeId) ?? 0) + 1);
    }
    if (entry.edgeId !== null) {
      messageCountByEdgeId.set(entry.edgeId, (messageCountByEdgeId.get(entry.edgeId) ?? 0) + 1);
      latestDirectionByEdgeId.set(
        entry.edgeId,
        entry.direction === "parent_to_child" ? "down" : "up",
      );
    }
  }

  const nodes: AgentGraphNode[] = prelimNodes.map((node) => ({
    ...node,
    messageCount: messageCountByNodeId.get(node.id) ?? 0,
  }));

  const edges: AgentGraphEdge[] = [];
  for (const node of nodes) {
    if (node.parentId === null || !nodeById.has(node.parentId)) continue;
    const id = edgeIdOf(node.parentId, node.id);
    edges.push({
      id,
      sourceId: node.parentId,
      targetId: node.id,
      status: node.status,
      active: node.active,
      messageCount: messageCountByEdgeId.get(id) ?? 0,
      latestDirection: latestDirectionByEdgeId.get(id) ?? null,
    });
  }

  const childThreadIds: ThreadId[] = [];
  for (const node of nodes) {
    if (
      node.id !== rootNodeId &&
      node.threadId !== null &&
      node.environmentId === environmentId &&
      node.remoteChild === null
    ) {
      childThreadIds.push(node.threadId);
    }
  }

  return {
    rootNodeId,
    nodes,
    edges,
    messages,
    activeCount: nodes.filter((node) => node.active).length,
    childThreadIds,
  };
}

interface SubtreeMetrics {
  readonly width: number;
  readonly height: number;
  readonly anchorX: number;
  readonly anchorY: number;
  readonly primaryLines: number;
  readonly wrapped: boolean;
}

type GridEdgeRoute =
  | {
      readonly orientation: "top-down";
      readonly trunkY: number;
      readonly railX: number;
      readonly rowBusY: number;
    }
  | {
      readonly orientation: "left-right";
      readonly trunkX: number;
      readonly railY: number;
      readonly colBusX: number;
    };

interface AgentDesk {
  readonly width: number;
  readonly height: number;
  readonly nodeX: number;
  readonly nodeY: number;
  /** Placed from the agent's own corner. */
  readonly items: ReadonlyArray<AgentDeskItem & AgentGraphBox>;
}

const BARE_DESK: AgentDesk = {
  width: AGENT_GRAPH_NODE_WIDTH,
  height: AGENT_GRAPH_NODE_HEIGHT,
  nodeX: 0,
  nodeY: 0,
  items: [],
};

/** Puts an agent's cards beside it in columns, or below it in rows, clear of where its edges leave. */
function arrangeDesk(
  items: ReadonlyArray<AgentDeskItem>,
  orientation: AgentGraphOrientation,
): AgentDesk {
  if (items.length === 0) return BARE_DESK;
  const inColumns = orientation === "top-down";
  const limit = inColumns ? DESK_COLUMN_HEIGHT : DESK_ROW_WIDTH;
  let lineStart = (inColumns ? AGENT_GRAPH_NODE_WIDTH : AGENT_GRAPH_NODE_HEIGHT) + DESK_GAP;
  let lineThickness = 0;
  let cursor = 0;
  let longest = 0;
  const placed = items.map((item) => {
    const [length, thickness] = inColumns ? [item.height, item.width] : [item.width, item.height];
    if (cursor > 0 && cursor + length > limit) {
      lineStart += lineThickness + DESK_GAP;
      lineThickness = 0;
      cursor = 0;
    }
    const spot = inColumns ? { x: lineStart, y: cursor } : { x: cursor, y: lineStart };
    lineThickness = Math.max(lineThickness, thickness);
    longest = Math.max(longest, cursor + length);
    cursor += length + DESK_GAP;
    return { ...item, ...spot };
  });
  const across = lineStart + lineThickness + DESK_PADDING * 2;
  return inColumns
    ? {
        width: across,
        height: Math.max(AGENT_GRAPH_NODE_HEIGHT, longest),
        nodeX: DESK_PADDING,
        nodeY: 0,
        items: placed,
      }
    : {
        width: Math.max(AGENT_GRAPH_NODE_WIDTH, longest),
        height: across,
        nodeX: 0,
        nodeY: DESK_PADDING,
        items: placed,
      };
}

function boxAround(boxes: ReadonlyArray<AgentGraphBox>, padding: number): AgentGraphBox {
  const x = Math.min(...boxes.map((box) => box.x)) - padding;
  const y = Math.min(...boxes.map((box) => box.y)) - padding;
  return {
    x,
    y,
    width: Math.max(...boxes.map((box) => box.x + box.width)) + padding - x,
    height: Math.max(...boxes.map((box) => box.y + box.height)) + padding - y,
  };
}

function chooseGridLineCount(input: {
  readonly desks: ReadonlyArray<AgentDesk>;
  readonly orientation: AgentGraphOrientation;
  readonly viewport?: { readonly width: number; readonly height: number } | null | undefined;
}): number {
  const { desks, orientation, viewport } = input;
  const count = desks.length;
  // Agents with cards are so wide that two rows of them can already be easier to look at.
  const bare = desks.every((desk) => desk.items.length === 0);
  if (count < (bare ? GRID_WRAP_THRESHOLD : 3)) return count;
  const cellWidth = desks.reduce((sum, desk) => sum + desk.width, 0) / count;
  const cellHeight = desks.reduce((sum, desk) => sum + desk.height, 0) / count;

  const availW = Math.max(360, (viewport?.width ?? 960) - LAYOUT_PADDING * 2);
  const availH = Math.max(320, (viewport?.height ?? 680) - LAYOUT_PADDING * 2);
  const maxLines = Math.min(count, 5);

  let bestLines = 2;
  let bestScore = Number.NEGATIVE_INFINITY;

  for (let primary = 2; primary <= maxLines; primary += 1) {
    const secondary = Math.ceil(count / primary);
    const estWidth =
      orientation === "top-down"
        ? primary * cellWidth + (primary - 1) * TOP_DOWN_X_GAP + GRID_RAIL_OFFSET * 2
        : AGENT_GRAPH_NODE_WIDTH +
          LEFT_RIGHT_X_GAP +
          secondary * cellWidth +
          (secondary - 1) * LEFT_RIGHT_GRID_COL_GAP;
    const estHeight =
      orientation === "top-down"
        ? AGENT_GRAPH_NODE_HEIGHT +
          TOP_DOWN_Y_GAP +
          secondary * cellHeight +
          (secondary - 1) * TOP_DOWN_GRID_ROW_GAP
        : primary * cellHeight + (primary - 1) * LEFT_RIGHT_Y_GAP + GRID_RAIL_OFFSET * 2;

    const fitScale = Math.min(1, availW / estWidth, availH / estHeight);
    const remainder = count % primary;
    const fillRatio = remainder === 0 ? 1 : remainder / primary;
    const score = fitScale * 10 + fillRatio * 0.15 - secondary * 0.02;
    if (score > bestScore) {
      bestScore = score;
      bestLines = primary;
    }
  }

  return bestLines;
}

/** When the agent came to be, unlike `startedAt`, which moves on with every run. */
const arrivedAtMs = ({ overviewRow }: AgentGraphNode) =>
  utcToMs(overviewRow?.childShell?.createdAt ?? overviewRow?.subagent?.startedAt);

export function cubicBezierAt(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const u = 1 - t;
  return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
}

function buildRoundedOrthogonalPath(
  points: ReadonlyArray<{ readonly x: number; readonly y: number }>,
  radius = 10,
): string {
  const filtered: Array<{ readonly x: number; readonly y: number }> = [];
  for (const point of points) {
    const prev = filtered.at(-1);
    if (!prev || Math.abs(prev.x - point.x) > 0.5 || Math.abs(prev.y - point.y) > 0.5) {
      filtered.push(point);
    }
  }
  if (filtered.length === 0) return "";
  if (filtered.length === 1) return `M ${filtered[0]!.x} ${filtered[0]!.y}`;

  const segments: string[] = [`M ${filtered[0]!.x} ${filtered[0]!.y}`];
  for (let index = 1; index < filtered.length - 1; index += 1) {
    const prev = filtered[index - 1]!;
    const curr = filtered[index]!;
    const next = filtered[index + 1]!;
    const dx1 = curr.x - prev.x;
    const dy1 = curr.y - prev.y;
    const dx2 = next.x - curr.x;
    const dy2 = next.y - curr.y;
    const len1 = Math.hypot(dx1, dy1);
    const len2 = Math.hypot(dx2, dy2);
    const r = Math.min(radius, len1 / 2, len2 / 2);
    if (r < 0.5 || len1 === 0 || len2 === 0) {
      segments.push(`L ${curr.x} ${curr.y}`);
      continue;
    }
    const beforeX = curr.x - (dx1 / len1) * r;
    const beforeY = curr.y - (dy1 / len1) * r;
    const afterX = curr.x + (dx2 / len2) * r;
    const afterY = curr.y + (dy2 / len2) * r;
    segments.push(`L ${beforeX} ${beforeY} Q ${curr.x} ${curr.y}, ${afterX} ${afterY}`);
  }
  const last = filtered.at(-1)!;
  segments.push(`L ${last.x} ${last.y}`);
  return segments.join(" ");
}

export function computeFitAgentGraphViewport(input: {
  readonly bounds: AgentGraphLayout["bounds"] | null;
  readonly viewport: { readonly width: number; readonly height: number } | null;
  readonly minZoom?: number;
  readonly maxZoom?: number;
  readonly padding?: number;
}): { readonly zoom: number; readonly pan: { readonly x: number; readonly y: number } } {
  const { bounds, viewport, minZoom = 0.35, maxZoom = 1, padding = 36 } = input;
  if (!bounds || !viewport || viewport.width <= 0 || viewport.height <= 0) {
    return { zoom: 1, pan: { x: 32, y: 24 } };
  }
  const contentWidth = Math.max(1, bounds.maxX - bounds.minX);
  const contentHeight = Math.max(1, bounds.maxY - bounds.minY);
  const usableWidth = Math.max(1, viewport.width - padding * 2);
  const usableHeight = Math.max(1, viewport.height - padding * 2);
  const rawZoom = Math.min(usableWidth / contentWidth, usableHeight / contentHeight);
  const zoom = Math.round(Math.min(maxZoom, Math.max(minZoom, rawZoom)) * 1000) / 1000;
  const centerX = (bounds.minX + bounds.maxX) / 2;
  const centerY = (bounds.minY + bounds.maxY) / 2;
  return {
    zoom,
    pan: {
      x: Math.round(viewport.width / 2 - centerX * zoom),
      y: Math.round(viewport.height / 2 - centerY * zoom),
    },
  };
}

export function layoutAgentGraph(input: {
  readonly nodes: ReadonlyArray<AgentGraphNode>;
  readonly edges: ReadonlyArray<AgentGraphEdge>;
  readonly orientation: AgentGraphOrientation;
  readonly offsets?: ReadonlyMap<string, { readonly x: number; readonly y: number }>;
  readonly viewport?: { readonly width: number; readonly height: number } | null;
  /** The cards of each agent, by node id. */
  readonly items?: ReadonlyMap<string, ReadonlyArray<AgentDeskItem>>;
}): AgentGraphLayout {
  const { nodes, edges, orientation, offsets, viewport, items } = input;
  if (nodes.length === 0) {
    return {
      nodes: [],
      edges: [],
      items: [],
      desks: new Map(),
      width: 640,
      height: 400,
      bounds: { minX: 0, minY: 0, maxX: 640, maxY: 400 },
    };
  }

  const childrenByParent = new Map<string, AgentGraphNode[]>();
  const nodeIds = new Set(nodes.map((node) => node.id));
  const roots: AgentGraphNode[] = [];

  for (const node of nodes) {
    if (node.parentId === null || !nodeIds.has(node.parentId)) {
      roots.push(node);
    } else {
      const list = childrenByParent.get(node.parentId);
      if (list) list.push(node);
      else childrenByParent.set(node.parentId, [node]);
    }
  }
  if (items !== undefined && items.size > 0) {
    // The nodes come with the most recently active first. Cards would trade places all the time.
    for (const siblings of childrenByParent.values()) {
      siblings.sort((left, right) => arrivedAtMs(left) - arrivedAtMs(right));
    }
  }

  const desksById = new Map(
    nodes.map((node) => [node.id, arrangeDesk(items?.get(node.id) ?? [], orientation)]),
  );
  const deskOf = (id: string) => desksById.get(id) ?? BARE_DESK;

  const metricsById = new Map<string, SubtreeMetrics>();
  const measure = (node: AgentGraphNode, visiting: Set<string>): SubtreeMetrics => {
    const cached = metricsById.get(node.id);
    if (cached) return cached;
    const desk = deskOf(node.id);
    const leaf: SubtreeMetrics = {
      width: desk.width,
      height: desk.height,
      anchorX: 0,
      anchorY: 0,
      primaryLines: 1,
      wrapped: false,
    };
    if (visiting.has(node.id)) return leaf;
    visiting.add(node.id);
    const children = childrenByParent.get(node.id) ?? [];
    if (children.length === 0) {
      metricsById.set(node.id, leaf);
      return leaf;
    }

    const primaryLines = chooseGridLineCount({
      desks: children.map((child) => deskOf(child.id)),
      orientation,
      viewport,
    });
    const childMetrics = children.map((child) => measure(child, visiting));
    const wrapped = children.length > primaryLines;

    if (orientation === "top-down") {
      let maxRowWidth = 0;
      let rowsHeight = 0;
      const rowCount = Math.ceil(children.length / primaryLines);
      for (let row = 0; row < rowCount; row += 1) {
        const start = row * primaryLines;
        const end = Math.min(children.length, start + primaryLines);
        let rowWidth = 0;
        let rowHeight = 0;
        for (let index = start; index < end; index += 1) {
          if (index > start) rowWidth += TOP_DOWN_X_GAP;
          rowWidth += childMetrics[index]!.width;
          rowHeight = Math.max(rowHeight, childMetrics[index]!.height);
        }
        maxRowWidth = Math.max(maxRowWidth, rowWidth);
        if (row > 0) rowsHeight += TOP_DOWN_GRID_ROW_GAP;
        rowsHeight += rowHeight;
      }
      const railMargin = wrapped ? GRID_RAIL_OFFSET : 0;
      const width = Math.max(desk.width, maxRowWidth + railMargin * 2);
      const height = desk.height + TOP_DOWN_Y_GAP + rowsHeight;
      const result: SubtreeMetrics = {
        width,
        height,
        anchorX: (width - desk.width) / 2,
        anchorY: 0,
        primaryLines,
        wrapped,
      };
      metricsById.set(node.id, result);
      return result;
    }

    let maxColHeight = 0;
    let colsWidth = 0;
    const colCount = Math.ceil(children.length / primaryLines);
    for (let col = 0; col < colCount; col += 1) {
      const start = col * primaryLines;
      const end = Math.min(children.length, start + primaryLines);
      let colHeight = 0;
      let colWidth = 0;
      for (let index = start; index < end; index += 1) {
        if (index > start) colHeight += LEFT_RIGHT_Y_GAP;
        colHeight += childMetrics[index]!.height;
        colWidth = Math.max(colWidth, childMetrics[index]!.width);
      }
      maxColHeight = Math.max(maxColHeight, colHeight);
      if (col > 0) colsWidth += LEFT_RIGHT_GRID_COL_GAP;
      colsWidth += colWidth;
    }
    const railMargin = wrapped ? GRID_RAIL_OFFSET : 0;
    const height = Math.max(desk.height, maxColHeight + railMargin * 2);
    const width = desk.width + LEFT_RIGHT_X_GAP + colsWidth;
    const result: SubtreeMetrics = {
      width,
      height,
      anchorX: 0,
      anchorY: (height - desk.height) / 2,
      primaryLines,
      wrapped,
    };
    metricsById.set(node.id, result);
    return result;
  };

  for (const root of roots) {
    measure(root, new Set());
  }

  const positionById = new Map<string, { x: number; y: number }>();
  const gridRouteByEdgeId = new Map<string, GridEdgeRoute>();

  const place = (node: AgentGraphNode, boxX: number, boxY: number, visited: Set<string>) => {
    if (visited.has(node.id)) return;
    visited.add(node.id);
    const desk = deskOf(node.id);
    const metrics = metricsById.get(node.id) ?? {
      width: desk.width,
      height: desk.height,
      anchorX: 0,
      anchorY: 0,
      primaryLines: 1,
      wrapped: false,
    };
    const baseX = boxX + metrics.anchorX;
    const baseY = boxY + metrics.anchorY;
    const manual = offsets?.get(node.id);
    positionById.set(node.id, {
      x: baseX + desk.nodeX + (manual?.x ?? 0),
      y: baseY + desk.nodeY + (manual?.y ?? 0),
    });

    const children = childrenByParent.get(node.id) ?? [];
    if (children.length === 0) return;

    const { primaryLines, wrapped } = metrics;

    if (orientation === "top-down") {
      const rowCount = Math.ceil(children.length / primaryLines);
      const rows: Array<{
        readonly items: ReadonlyArray<AgentGraphNode>;
        readonly width: number;
        readonly height: number;
      }> = [];
      let maxRowWidth = 0;

      for (let row = 0; row < rowCount; row += 1) {
        const items = children.slice(row * primaryLines, (row + 1) * primaryLines);
        let rowWidth = 0;
        let rowHeight = 0;
        for (let index = 0; index < items.length; index += 1) {
          const cm = metricsById.get(items[index]!.id)!;
          if (index > 0) rowWidth += TOP_DOWN_X_GAP;
          rowWidth += cm.width;
          rowHeight = Math.max(rowHeight, cm.height);
        }
        maxRowWidth = Math.max(maxRowWidth, rowWidth);
        rows.push({ items, width: rowWidth, height: rowHeight });
      }

      const gridLeftX = boxX + (metrics.width - maxRowWidth) / 2;
      const gridRightX = gridLeftX + maxRowWidth;
      const railLeftX = gridLeftX - GRID_RAIL_OFFSET;
      const railRightX = gridRightX + GRID_RAIL_OFFSET;
      const trunkY = baseY + desk.height + 18;

      let rowTopY = baseY + desk.height + TOP_DOWN_Y_GAP;
      for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
        const row = rows[rowIndex]!;
        let cursorX = boxX + (metrics.width - row.width) / 2;
        for (let colIndex = 0; colIndex < row.items.length; colIndex += 1) {
          const child = row.items[colIndex]!;
          const cm = metricsById.get(child.id)!;
          place(child, cursorX, rowTopY, visited);
          if (wrapped && rowIndex >= 1) {
            const useLeftRail = colIndex < row.items.length / 2;
            gridRouteByEdgeId.set(edgeIdOf(node.id, child.id), {
              orientation: "top-down",
              trunkY,
              railX: useLeftRail ? railLeftX : railRightX,
              rowBusY: rowTopY - TOP_DOWN_GRID_ROW_GAP / 2,
            });
          }
          cursorX += cm.width + TOP_DOWN_X_GAP;
        }
        rowTopY += row.height + TOP_DOWN_GRID_ROW_GAP;
      }
      return;
    }

    const colCount = Math.ceil(children.length / primaryLines);
    const cols: Array<{
      readonly items: ReadonlyArray<AgentGraphNode>;
      readonly width: number;
      readonly height: number;
    }> = [];
    let maxColHeight = 0;

    for (let col = 0; col < colCount; col += 1) {
      const items = children.slice(col * primaryLines, (col + 1) * primaryLines);
      let colHeight = 0;
      let colWidth = 0;
      for (let index = 0; index < items.length; index += 1) {
        const cm = metricsById.get(items[index]!.id)!;
        if (index > 0) colHeight += LEFT_RIGHT_Y_GAP;
        colHeight += cm.height;
        colWidth = Math.max(colWidth, cm.width);
      }
      maxColHeight = Math.max(maxColHeight, colHeight);
      cols.push({ items, width: colWidth, height: colHeight });
    }

    const gridTopY = boxY + (metrics.height - maxColHeight) / 2;
    const gridBottomY = gridTopY + maxColHeight;
    const railTopY = gridTopY - GRID_RAIL_OFFSET;
    const railBottomY = gridBottomY + GRID_RAIL_OFFSET;
    const trunkX = baseX + desk.width + 18;

    let colLeftX = baseX + desk.width + LEFT_RIGHT_X_GAP;
    for (let colIndex = 0; colIndex < cols.length; colIndex += 1) {
      const col = cols[colIndex]!;
      let cursorY = boxY + (metrics.height - col.height) / 2;
      for (let rowIndex = 0; rowIndex < col.items.length; rowIndex += 1) {
        const child = col.items[rowIndex]!;
        const cm = metricsById.get(child.id)!;
        place(child, colLeftX, cursorY, visited);
        if (wrapped && colIndex >= 1) {
          const useTopRail = rowIndex < col.items.length / 2;
          gridRouteByEdgeId.set(edgeIdOf(node.id, child.id), {
            orientation: "left-right",
            trunkX,
            railY: useTopRail ? railTopY : railBottomY,
            colBusX: colLeftX - LEFT_RIGHT_GRID_COL_GAP / 2,
          });
        }
        cursorY += cm.height + LEFT_RIGHT_Y_GAP;
      }
      colLeftX += col.width + LEFT_RIGHT_GRID_COL_GAP;
    }
  };

  let rootCursorX = LAYOUT_PADDING;
  let rootCursorY = LAYOUT_PADDING;
  for (const root of roots) {
    const rm = metricsById.get(root.id)!;
    place(root, rootCursorX, rootCursorY, new Set());
    if (orientation === "top-down") {
      rootCursorX += rm.width + TOP_DOWN_X_GAP * 2;
    } else {
      rootCursorY += rm.height + LEFT_RIGHT_Y_GAP * 2;
    }
  }

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  const cover = (box: AgentGraphBox) => {
    minX = Math.min(minX, box.x);
    minY = Math.min(minY, box.y);
    maxX = Math.max(maxX, box.x + box.width);
    maxY = Math.max(maxY, box.y + box.height);
  };
  const positionedItems: Array<AgentDeskItem & AgentGraphBox> = [];
  const desks = new Map<string, AgentGraphBox>();
  const positionedNodes: PositionedAgentGraphNode[] = nodes.map((node) => {
    const pos = positionById.get(node.id) ?? { x: LAYOUT_PADDING, y: LAYOUT_PADDING };
    const nodeBox = { ...pos, width: AGENT_GRAPH_NODE_WIDTH, height: AGENT_GRAPH_NODE_HEIGHT };
    cover(nodeBox);
    const together: AgentGraphBox[] = [nodeBox];
    for (const item of deskOf(node.id).items) {
      const manual = offsets?.get(item.id);
      const placed = {
        ...item,
        x: pos.x + item.x + (manual?.x ?? 0),
        y: pos.y + item.y + (manual?.y ?? 0),
      };
      positionedItems.push(placed);
      cover(placed);
      // A card moved by hand has left the desk.
      if (manual === undefined) together.push(placed);
    }
    if (together.length > 1) {
      const deskBox = boxAround(together, DESK_PADDING);
      desks.set(node.id, deskBox);
      cover(deskBox);
    }
    return { node, x: pos.x, y: pos.y };
  });

  const positionedEdges: PositionedAgentGraphEdge[] = [];
  for (const edge of edges) {
    const source = positionById.get(edge.sourceId);
    const target = positionById.get(edge.targetId);
    if (!source || !target) continue;

    const hasManualEndpoint =
      (offsets?.has(edge.sourceId) ?? false) || (offsets?.has(edge.targetId) ?? false);
    const gridRoute = hasManualEndpoint ? undefined : gridRouteByEdgeId.get(edge.id);

    if (orientation === "top-down") {
      const sourceX = source.x + AGENT_GRAPH_NODE_WIDTH / 2;
      const sourceY = source.y + AGENT_GRAPH_NODE_HEIGHT;
      const targetX = target.x + AGENT_GRAPH_NODE_WIDTH / 2;
      const targetY = target.y;

      if (gridRoute?.orientation === "top-down") {
        const path = buildRoundedOrthogonalPath([
          { x: sourceX, y: sourceY },
          { x: sourceX, y: gridRoute.trunkY },
          { x: gridRoute.railX, y: gridRoute.trunkY },
          { x: gridRoute.railX, y: gridRoute.rowBusY },
          { x: targetX, y: gridRoute.rowBusY },
          { x: targetX, y: targetY },
        ]);
        minX = Math.min(minX, gridRoute.railX);
        maxX = Math.max(maxX, gridRoute.railX);
        positionedEdges.push({
          edge,
          path,
          midX: targetX,
          midY: gridRoute.rowBusY,
          sourceX,
          sourceY,
          targetX,
          targetY,
        });
      } else {
        // Straight past the agent's own cards first.
        const exitY = source.y + deskOf(edge.sourceId).height;
        const curve = Math.max(32, Math.abs(targetY - exitY) * 0.48);
        const path = `M ${sourceX} ${sourceY} ${exitY > sourceY ? `L ${sourceX} ${exitY} ` : ""}C ${sourceX} ${exitY + curve}, ${targetX} ${targetY - curve}, ${targetX} ${targetY}`;
        positionedEdges.push({
          edge,
          path,
          midX: cubicBezierAt(sourceX, sourceX, targetX, targetX, 0.62),
          midY: cubicBezierAt(exitY, exitY + curve, targetY - curve, targetY, 0.62),
          sourceX,
          sourceY,
          targetX,
          targetY,
        });
      }
    } else {
      const sourceX = source.x + AGENT_GRAPH_NODE_WIDTH;
      const sourceY = source.y + AGENT_GRAPH_NODE_HEIGHT / 2;
      const targetX = target.x;
      const targetY = target.y + AGENT_GRAPH_NODE_HEIGHT / 2;

      if (gridRoute?.orientation === "left-right") {
        const path = buildRoundedOrthogonalPath([
          { x: sourceX, y: sourceY },
          { x: gridRoute.trunkX, y: sourceY },
          { x: gridRoute.trunkX, y: gridRoute.railY },
          { x: gridRoute.colBusX, y: gridRoute.railY },
          { x: gridRoute.colBusX, y: targetY },
          { x: targetX, y: targetY },
        ]);
        minY = Math.min(minY, gridRoute.railY);
        maxY = Math.max(maxY, gridRoute.railY);
        positionedEdges.push({
          edge,
          path,
          midX: gridRoute.colBusX,
          midY: targetY,
          sourceX,
          sourceY,
          targetX,
          targetY,
        });
      } else {
        const exitX = source.x + deskOf(edge.sourceId).width;
        const curve = Math.max(36, Math.abs(targetX - exitX) * 0.48);
        const path = `M ${sourceX} ${sourceY} ${exitX > sourceX ? `L ${exitX} ${sourceY} ` : ""}C ${exitX + curve} ${sourceY}, ${targetX - curve} ${targetY}, ${targetX} ${targetY}`;
        positionedEdges.push({
          edge,
          path,
          midX: cubicBezierAt(exitX, exitX + curve, targetX - curve, targetX, 0.62),
          midY: cubicBezierAt(sourceY, sourceY, targetY, targetY, 0.62),
          sourceX,
          sourceY,
          targetX,
          targetY,
        });
      }
    }
  }

  return {
    nodes: positionedNodes,
    edges: positionedEdges,
    items: positionedItems,
    desks,
    width: Math.max(640, maxX + LAYOUT_PADDING),
    height: Math.max(420, maxY + LAYOUT_PADDING),
    bounds: {
      minX: Number.isFinite(minX) ? minX : 0,
      minY: Number.isFinite(minY) ? minY : 0,
      maxX: Number.isFinite(maxX) ? maxX : 640,
      maxY: Number.isFinite(maxY) ? maxY : 420,
    },
  };
}
