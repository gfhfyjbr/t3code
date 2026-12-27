import {
  workEntryIconName,
  type WorkEntryIconName,
} from "@t3tools/client-runtime/work-log/entry-icon";
import { liveThoughtLine } from "@t3tools/client-runtime/work-log/presentation";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import { msg } from "gt-react";

import type { MessageResolver } from "../../i18n/messages";
import { deriveTimelineEntriesFromVisibleTurnItems } from "../../session-logic";
import { liveWorkEntryLabel } from "../chat/MessagesTimeline.logic";
import type { AgentGraphNode } from "./agentGraph.logic";

export type AgentStatusColumnId = "needs_you" | "working" | "waiting" | "stopped" | "done";

export interface AgentStatusColumn {
  readonly id: AgentStatusColumnId;
  readonly nodes: ReadonlyArray<AgentGraphNode>;
}

/** Finished work: one long thread collects hundreds of these. */
const FINISHED_COLUMNS: ReadonlySet<AgentStatusColumnId> = new Set(["done", "stopped"]);
/** The view fits about three columns, so the rest take room only while they hold a card. */
const COLUMNS_SHOWN_EMPTY: ReadonlySet<AgentStatusColumnId> = new Set(["working", "done"]);

/** A working agent this long without an event says so. A hung agent looks busy otherwise. */
export const AGENT_QUIET_AFTER_MS = 5 * 60_000;

function agentStatusColumnOf(node: AgentGraphNode): AgentStatusColumnId {
  if (node.attention !== null) return "needs_you";
  switch (node.shownStatus) {
    case "running":
      return "working";
    case "pending":
    case "waiting":
      return "waiting";
    case "completed":
      return "done";
    case "failed":
    case "cancelled":
    case "interrupted":
      return "stopped";
    case "idle":
      // A subagent goes idle once it has answered; a main thread is idle until you write to it.
      return node.kind === "root" ? "waiting" : "done";
  }
}

/** Oldest first, and what never got a time last. */
function compareTimes(left: string | null, right: string | null): number {
  if (left === right) return 0;
  if (left === null || right === null) return left === null ? 1 : -1;
  return left < right ? -1 : 1;
}

/**
 * Open work keeps the order it started in, so a card stays put while its agent streams.
 * Finished work puts the newest first.
 */
export function agentStatusColumns(
  nodes: ReadonlyArray<AgentGraphNode>,
): ReadonlyArray<AgentStatusColumn> {
  const byColumn: Record<AgentStatusColumnId, AgentGraphNode[]> = {
    needs_you: [],
    working: [],
    waiting: [],
    stopped: [],
    done: [],
  };
  for (const node of nodes) byColumn[agentStatusColumnOf(node)].push(node);
  return (["needs_you", "working", "waiting", "stopped", "done"] as const).flatMap((id) => {
    const cards = byColumn[id];
    if (cards.length === 0 && !COLUMNS_SHOWN_EMPTY.has(id)) return [];
    return [
      {
        id,
        nodes: cards.toSorted(
          FINISHED_COLUMNS.has(id)
            ? (left, right) =>
                compareTimes(
                  right.completedAt ?? right.updatedAt,
                  left.completedAt ?? left.updatedAt,
                )
            : (left, right) => compareTimes(left.startedAt, right.startedAt),
        ),
      },
    ];
  });
}

export interface AgentStep {
  readonly icon: WorkEntryIconName;
  readonly label: string;
}

/** What a working agent is on right now, from the newest thing in its thread. */
export function currentAgentStep(
  projection: OrchestrationV2ThreadProjection,
  projectRoot: string | undefined,
  resolve: MessageResolver,
): AgentStep {
  const thinking: AgentStep = { icon: "brain", label: resolve(msg("Thinking")) };
  const rows = projection.visibleTurnItems;
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const [entry] = deriveTimelineEntriesFromVisibleTurnItems({
      visibleTurnItems: [rows[index]!],
      optimisticMessages: [],
      resolve,
    });
    if (entry?.kind === "message") {
      return entry.message.role === "user"
        ? thinking
        : { icon: "message-circle", label: resolve(msg("Writing a message")) };
    }
    if (entry?.kind !== "work") continue;
    const work = entry.entry;
    if (work.itemType === "reasoning") {
      const thought = liveThoughtLine(work.detail ?? "");
      return thought === "" ? thinking : { ...thinking, label: thought };
    }
    // Notices and to-do lists sit beside the steps, and a request is the card's status already.
    if (work.tone !== "tool") continue;
    if (work.itemType === "approval_request" || work.itemType === "user_input_request") continue;
    const label = liveWorkEntryLabel(
      work,
      projection.thread.worktreePath ?? projectRoot,
      true,
      resolve,
    )
      .replace(/\s+/g, " ")
      .trim();
    if (label !== "") return { icon: workEntryIconName(work), label };
  }
  return thinking;
}
