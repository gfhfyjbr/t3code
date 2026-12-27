import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { Board, BoardCard, BoardMark, BoardTask } from "@t3tools/contracts/board";
import type {
  OrchestrationV2ThreadProjection,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import type { HtmlRenderReference } from "@t3tools/shared/htmlRender";
import { htmlRenderFromToolItem } from "@t3tools/shared/toolOutput";
import * as DateTime from "effect/DateTime";

import {
  cubicBezierAt,
  type AgentDeskItem,
  type AgentGraphBox,
  type AgentGraphNode,
} from "./agentGraph.logic";

/** What the user sees as a card: one an agent put on the board, or a page it showed in its chat. */
export type ShownCard =
  | {
      readonly kind: "card";
      readonly id: string;
      readonly author: ThreadId;
      readonly at: string;
      readonly card: BoardCard;
    }
  | {
      readonly kind: "render";
      readonly id: string;
      readonly author: ThreadId;
      readonly at: string;
      readonly render: HtmlRenderReference;
    };

export const BOARD_TASKS_ID = "tasks";

/** Every page is a document of its own, so one busy agent must not fill the canvas with them. */
const RENDERS_ON_CANVAS_PER_AGENT = 4;

const PAGE_WIDTH = 440;
const RESULT_WIDTH = 660;
const NOTE_WIDTH = 320;
const TASKS_WIDTH = 340;
const UNMEASURED_HEIGHT = 240;

// A streaming thread is a new object every time. The same card must stay the same object, or every
// card would render again with each word an agent writes.
const rendersByItem = new WeakMap<OrchestrationV2TurnItem, ShownCard | null>();
const shownByCard = new WeakMap<BoardCard, ShownCard>();

function renderOf(item: OrchestrationV2TurnItem): ShownCard | null {
  if (item.type !== "dynamic_tool" || item.status !== "completed") return null;
  const known = rendersByItem.get(item);
  if (known !== undefined) return known;
  const render = htmlRenderFromToolItem(item);
  const shown =
    render === undefined
      ? null
      : {
          kind: "render" as const,
          id: `render:${render.attachmentId}`,
          author: item.threadId,
          at: DateTime.formatIso(item.completedAt ?? item.updatedAt),
          render,
        };
  rendersByItem.set(item, shown);
  return shown;
}

function shownCard(card: BoardCard): ShownCard {
  const known = shownByCard.get(card);
  if (known !== undefined) return known;
  const shown: ShownCard = {
    kind: "card",
    id: card.id,
    author: card.author,
    at: card.createdAt,
    card,
  };
  shownByCard.set(card, shown);
  return shown;
}

const byTime = (left: ShownCard, right: ShownCard) =>
  left.at === right.at ? 0 : left.at < right.at ? -1 : 1;

/** Oldest first, so a card keeps its place when another one arrives. */
export function shownCards(
  board: Board | null,
  projections: Iterable<OrchestrationV2ThreadProjection>,
): ReadonlyArray<ShownCard> {
  const cards = (board?.cards ?? []).map(shownCard);
  for (const projection of projections) {
    for (const item of projection.turnItems) {
      const shown = renderOf(item);
      if (shown !== null) cards.push(shown);
    }
  }
  return cards.toSorted(byTime);
}

const isWaitingQuestion = (shown: ShownCard): boolean =>
  shown.kind === "card" &&
  shown.card.content.type === "question" &&
  shown.card.content.answer === null;

/** What needs the user first, then the newest. */
export function feedOrder(cards: ReadonlyArray<ShownCard>) {
  return {
    waiting: cards.filter(isWaitingQuestion),
    rest: cards.filter((shown) => !isWaitingQuestion(shown)).toReversed(),
  };
}

/** Work in progress first, and finished work last with the newest on top. */
export function taskOrder(tasks: ReadonlyArray<BoardTask>): ReadonlyArray<BoardTask> {
  const place = { taken: 0, failed: 1, free: 2, done: 3 } as const;
  return tasks.toSorted((left, right) =>
    left.state === right.state
      ? left.state === "done"
        ? right.updatedAt.localeCompare(left.updatedAt)
        : 0
      : place[left.state] - place[right.state],
  );
}

function cardWidth(shown: ShownCard): number {
  if (shown.kind === "render") return PAGE_WIDTH;
  if (shown.card.tone === "result") return RESULT_WIDTH;
  return shown.card.content.type === "page" ? PAGE_WIDTH : NOTE_WIDTH;
}

/**
 * Lays the cards out by agent, for `layoutAgentGraph`. The main agent also gets the tasks, and the
 * cards of agents the graph does not show.
 */
export function cardsByNode(input: {
  readonly nodes: ReadonlyArray<AgentGraphNode>;
  readonly rootNodeId: string;
  readonly cards: ReadonlyArray<ShownCard>;
  readonly showTasks: boolean;
  readonly heights: ReadonlyMap<string, number>;
}): ReadonlyMap<string, ReadonlyArray<AgentDeskItem>> {
  const { nodes, rootNodeId, cards, showTasks, heights } = input;
  const item = (id: string, width: number) => ({
    id,
    width,
    height: heights.get(id) ?? UNMEASURED_HEIGHT,
  });
  const nodeByThread = new Map(
    nodes.flatMap((node) => (node.threadId === null ? [] : [[node.threadId, node.id] as const])),
  );
  const items = new Map<string, AgentDeskItem[]>();
  if (showTasks) items.set(rootNodeId, [item(BOARD_TASKS_ID, TASKS_WIDTH)]);

  const rendersLeft = new Map<ThreadId, number>();
  const shown = cards.toReversed().filter(({ kind, author }) => {
    if (kind === "card") return true;
    const left = rendersLeft.get(author) ?? RENDERS_ON_CANVAS_PER_AGENT;
    rendersLeft.set(author, left - 1);
    return left > 0;
  });
  for (const card of shown.toReversed()) {
    const nodeId = nodeByThread.get(card.author) ?? rootNodeId;
    const list = items.get(nodeId);
    const placed = item(card.id, cardWidth(card));
    if (list) list.push(placed);
    else items.set(nodeId, [placed]);
  }
  return items;
}

const squash = (text: string) => text.replace(/\s+/g, "").toLowerCase();

/**
 * Whether the page itself has to draw the mark: only a page can find words inside it. Every other
 * mark is drawn from outside.
 */
export function isDrawnByPage(shown: ShownCard, mark: BoardMark): boolean {
  return (
    mark.around !== null &&
    shown.kind === "card" &&
    shown.card.content.type === "page" &&
    !squash(shown.card.title).includes(squash(mark.around))
  );
}

export interface HandDrawnArrow {
  readonly path: string;
  readonly labelX: number;
  readonly labelY: number;
}

type Point = { readonly x: number; readonly y: number };

/** Neighbors on a desk leave no room for an arrow between them, so it goes around the outside. */
const ARROW_NEEDS_GAP = 56;
const ARROW_DETOUR = 48;

/** The two ends of an arrow between boxes, and the points that pull its curve. */
function arrowCurve(from: AgentGraphBox, to: AgentGraphBox, bow: (length: number) => number) {
  const middle = (box: AgentGraphBox) => ({
    x: box.x + box.width / 2,
    y: box.y + box.height / 2,
  });
  const [a, b] = [middle(from), middle(to)];
  const gapX = Math.max(to.x - (from.x + from.width), from.x - (to.x + to.width));
  const gapY = Math.max(to.y - (from.y + from.height), from.y - (to.y + to.height));
  const sideways = gapX >= gapY;
  const [directionX, directionY] = [Math.sign(b.x - a.x) || 1, Math.sign(b.y - a.y) || 1];

  if (Math.max(gapX, gapY) < ARROW_NEEDS_GAP) {
    if (sideways) {
      const over = Math.min(from.y, to.y) - ARROW_DETOUR;
      const [startX, endX] = [
        a.x + (directionX * from.width) / 4,
        b.x - (directionX * to.width) / 4,
      ];
      return {
        start: { x: startX, y: from.y - 4 },
        first: { x: startX + directionX * 20, y: over },
        second: { x: endX - directionX * 20, y: over },
        end: { x: endX, y: to.y - 8 },
      };
    }
    const beside = Math.max(from.x + from.width, to.x + to.width) + ARROW_DETOUR;
    const [startY, endY] = [
      a.y + (directionY * from.height) / 4,
      b.y - (directionY * to.height) / 4,
    ];
    return {
      start: { x: from.x + from.width + 4, y: startY },
      first: { x: beside, y: startY + directionY * 20 },
      second: { x: beside, y: endY - directionY * 20 },
      end: { x: to.x + to.width + 8, y: endY },
    };
  }

  // Tall cards put their middles far apart, so sideways arrows aim at a height both boxes share.
  const shared = (low: number, high: number, fallback: number) =>
    low <= high ? (low + high) / 2 : fallback;
  if (sideways) {
    const [low, high] = [Math.max(from.y, to.y), Math.min(from.y + from.height, to.y + to.height)];
    const start = { x: a.x + directionX * (from.width / 2 + 4), y: shared(low, high, a.y) };
    const end = { x: b.x - directionX * (to.width / 2 + 8), y: shared(low, high, b.y) };
    const length = Math.hypot(end.x - start.x, end.y - start.y);
    const reach = directionX * Math.max(24, length * 0.45);
    const lift = bow(length);
    return {
      start,
      first: { x: start.x + reach, y: start.y + lift },
      second: { x: end.x - reach, y: end.y + lift },
      end,
    };
  }
  const [low, high] = [Math.max(from.x, to.x), Math.min(from.x + from.width, to.x + to.width)];
  const start = { x: shared(low, high, a.x), y: a.y + directionY * (from.height / 2 + 4) };
  const end = { x: shared(low, high, b.x), y: b.y - directionY * (to.height / 2 + 8) };
  const length = Math.hypot(end.x - start.x, end.y - start.y);
  const reach = directionY * Math.max(24, length * 0.45);
  const lift = bow(length);
  return {
    start,
    first: { x: start.x + lift, y: start.y + reach },
    second: { x: end.x + lift, y: end.y - reach },
    end,
  };
}

/** An arrow between two boxes, a little unsteady as if drawn by hand. */
export function handDrawnArrow(input: {
  readonly id: string;
  readonly from: AgentGraphBox;
  readonly to: AgentGraphBox;
  readonly note: string | null;
  /** What the note should not cover. */
  readonly boxes: Iterable<AgentGraphBox>;
}): HandDrawnArrow {
  // The same arrow always wobbles the same way.
  let seed = 7;
  for (const letter of input.id) seed = (seed * 31 + letter.charCodeAt(0)) % 2147483647;
  const wobble = (amount: number) => {
    seed = (seed * 48271) % 2147483647;
    return (seed / 2147483647 - 0.5) * 2 * amount;
  };
  const { start, first, second, end } = arrowCurve(
    input.from,
    input.to,
    (length) => Math.min(26, length * 0.12) * (wobble(1) > 0 ? 1 : -1) + wobble(3),
  );

  const angle = Math.atan2(end.y - second.y, end.x - second.x);
  const barb = (turn: number, size: number) =>
    `M${end.x - Math.cos(angle + turn) * size} ${end.y - Math.sin(angle + turn) * size}L${end.x} ${end.y}`;

  const at = (share: number): Point => ({
    x: cubicBezierAt(start.x, first.x, second.x, end.x, share),
    y: cubicBezierAt(start.y, first.y, second.y, end.y, share),
  });
  const halfWidth = Math.min(120, ((input.note?.length ?? 0) * 8 + 12) / 2);
  const boxes = [...input.boxes];
  const isClear = ({ x, y }: Point) =>
    boxes.every(
      (box) =>
        x + halfWidth < box.x ||
        x - halfWidth > box.x + box.width ||
        y + 12 < box.y ||
        y - 12 > box.y + box.height,
    );
  const label = [0.5, 0.35, 0.65, 0.2, 0.8].map(at).find(isClear) ?? at(0.5);
  return {
    path: [
      `M${start.x} ${start.y}C${first.x} ${first.y} ${second.x} ${second.y} ${end.x} ${end.y}`,
      barb(0.48, 13 + wobble(2)),
      barb(-0.42, 13 + wobble(2)),
    ].join(""),
    labelX: label.x,
    labelY: label.y,
  };
}
