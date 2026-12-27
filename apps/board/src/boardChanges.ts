import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  BOARD_MAX_TAKEN_TASKS,
  type Board,
  type BoardArrow,
  type BoardCard,
  type BoardCardContent,
  type BoardCardTone,
  type BoardMark,
  type BoardTask,
} from "@t3tools/contracts/board";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const MAX_CARDS = 100;
const MAX_TASKS = 200;

/** Why a change was not made, in words for the agent or the user who asked for it. */
export class BoardRefusedError extends Schema.TaggedError<BoardRefusedError>()(
  "BoardRefusedError",
  { reason: Schema.String },
) {
  override get message(): string {
    return this.reason;
  }
}

const refuse = (reason: string) => new BoardRefusedError({ reason });

type Changed<A> = Effect.fn.Return<readonly [A, Board], BoardRefusedError>;

const isThread = (id: string) => !/^[cmat]\d+$/.test(id);

const cardWith = (board: Board, id: string) => {
  const card = board.cards.find((entry) => entry.id === id);
  return card === undefined ? Effect.fail(refuse(`There is no card ${id}.`)) : Effect.succeed(card);
};

const taskWith = (board: Board, id: string) => {
  const task = board.tasks.find((entry) => entry.id === id);
  return task === undefined ? Effect.fail(refuse(`There is no task ${id}.`)) : Effect.succeed(task);
};

const withTask = (board: Board, changed: BoardTask): Board => ({
  ...board,
  tasks: board.tasks.map((task) => (task.id === changed.id ? changed : task)),
});

export const putCard = Effect.fn("boardChanges.putCard")(function* (
  board: Board,
  card: {
    readonly replaces: string | null;
    readonly author: ThreadId;
    readonly title: string;
    readonly tone: BoardCardTone | null;
    readonly content: BoardCardContent;
    readonly now: string;
  },
): Changed<BoardCard> {
  const { replaces, now, ...shown } = card;
  if (replaces !== null) {
    const old = yield* cardWith(board, replaces);
    if (old.content.type === "question") {
      return yield* refuse(`${old.id} is a question. Remove it, or ask another one.`);
    }
    const updated = { ...old, ...shown, author: old.author, updatedAt: now };
    return [
      updated,
      { ...board, cards: board.cards.map((entry) => (entry.id === old.id ? updated : entry)) },
    ] as const;
  }
  if (board.cards.length >= MAX_CARDS) {
    return yield* refuse(
      `The board is full: ${MAX_CARDS} cards. Take off what is out of date first.`,
    );
  }
  const lastId = board.lastId + 1;
  const added = { ...shown, id: `c${lastId}`, createdAt: now, updatedAt: now };
  return [added, { ...board, lastId, cards: [...board.cards, added] }] as const;
});

const requireTargets = (board: Board, ids: ReadonlyArray<string>) =>
  Effect.forEach(ids, (id) => (isThread(id) ? Effect.void : cardWith(board, id)), {
    discard: true,
  });

export const addMark = Effect.fn("boardChanges.addMark")(function* (
  board: Board,
  mark: Omit<BoardMark, "id">,
): Changed<BoardMark> {
  yield* requireTargets(board, [mark.on]);
  const lastId = board.lastId + 1;
  const added = { ...mark, id: `m${lastId}` };
  return [added, { ...board, lastId, marks: [...board.marks, added] }] as const;
});

export const addArrow = Effect.fn("boardChanges.addArrow")(function* (
  board: Board,
  arrow: Omit<BoardArrow, "id">,
): Changed<BoardArrow> {
  if (arrow.from === arrow.to) return yield* refuse("An arrow needs two different ends.");
  yield* requireTargets(board, [arrow.from, arrow.to]);
  const lastId = board.lastId + 1;
  const added = { ...arrow, id: `a${lastId}` };
  return [added, { ...board, lastId, arrows: [...board.arrows, added] }] as const;
});

/** Takes things off the board; a card goes with the marks and arrows that touch it. */
export const remove = Effect.fn("boardChanges.remove")(function* (
  board: Board,
  ids: ReadonlyArray<string>,
): Changed<void> {
  const known = new Set(
    [board.cards, board.marks, board.arrows, board.tasks].flatMap((items) =>
      items.map((item) => item.id),
    ),
  );
  const unknown = ids.filter((id) => !known.has(id));
  if (unknown.length > 0) return yield* refuse(`Not on the board: ${unknown.join(", ")}.`);
  const gone = new Set(ids);
  return [
    undefined,
    {
      ...board,
      cards: board.cards.filter((card) => !gone.has(card.id)),
      marks: board.marks.filter((mark) => !gone.has(mark.id) && !gone.has(mark.on)),
      arrows: board.arrows.filter(({ id, from, to }) => ![id, from, to].some((x) => gone.has(x))),
      tasks: board.tasks.filter((task) => !gone.has(task.id)),
    },
  ] as const;
});

export const answerQuestion = Effect.fn("boardChanges.answerQuestion")(function* (
  board: Board,
  id: string,
  answer: string,
): Changed<BoardCard> {
  const card = yield* cardWith(board, id);
  if (card.content.type !== "question") return yield* refuse(`${id} is not a question.`);
  if (card.content.answer !== null) return yield* refuse(`${id} already has an answer.`);
  const answered = { ...card, content: { ...card.content, answer } };
  return [
    answered,
    { ...board, cards: board.cards.map((entry) => (entry.id === id ? answered : entry)) },
  ] as const;
});

export const addTasks = Effect.fn("boardChanges.addTasks")(function* (
  board: Board,
  author: ThreadId | null,
  tasks: ReadonlyArray<{ readonly title: string; readonly details: string | null }>,
  now: string,
): Changed<ReadonlyArray<BoardTask>> {
  if (board.tasks.length + tasks.length > MAX_TASKS) {
    return yield* refuse(`A board holds ${MAX_TASKS} tasks. Take finished ones off first.`);
  }
  const added = tasks.map((task, index) => ({
    ...task,
    id: `t${board.lastId + 1 + index}`,
    author,
    state: "free" as const,
    takenBy: null,
    outcome: null,
    createdAt: now,
    updatedAt: now,
  }));
  return [
    added,
    { ...board, lastId: board.lastId + added.length, tasks: [...board.tasks, ...added] },
  ] as const;
});

export const takeTask = Effect.fn("boardChanges.takeTask")(function* (
  board: Board,
  id: string,
  by: ThreadId,
  mainAgent: ThreadId,
  now: string,
): Changed<BoardTask> {
  const task = yield* taskWith(board, id);
  // A main agent often claims a task first and then starts the subagent that does it.
  const isHandedOver =
    task.state === "taken" && (task.takenBy === by || task.takenBy === mainAgent);
  if (task.state !== "free" && !isHandedOver) {
    return yield* refuse(
      task.state === "taken"
        ? `${id} is taken by another agent.`
        : `${id} is already ${task.state}.`,
    );
  }
  const taken = board.tasks.filter((entry) => entry.state === "taken" && entry.id !== id);
  if (taken.length >= BOARD_MAX_TAKEN_TASKS) {
    return yield* refuse(
      `${taken.map((entry) => entry.id).join(", ")} are in progress, and ${BOARD_MAX_TAKEN_TASKS} at once is the limit. Wait until one is done, or release one that was given up.`,
    );
  }
  const changed: BoardTask = { ...task, state: "taken", takenBy: by, updatedAt: now };
  return [changed, withTask(board, changed)] as const;
});

export const finishTask = Effect.fn("boardChanges.finishTask")(function* (
  board: Board,
  id: string,
  finish: {
    readonly by: ThreadId;
    readonly state: "done" | "failed";
    readonly outcome: string | null;
    readonly now: string;
  },
): Changed<BoardTask> {
  const task = yield* taskWith(board, id);
  if (task.state === "done") return yield* refuse(`${id} is already done.`);
  const changed: BoardTask = {
    ...task,
    state: finish.state,
    takenBy: task.takenBy ?? finish.by,
    outcome: finish.outcome,
    updatedAt: finish.now,
  };
  return [changed, withTask(board, changed)] as const;
});

/** Puts a taken or failed task back for anyone to take. */
export const releaseTask = Effect.fn("boardChanges.releaseTask")(function* (
  board: Board,
  id: string,
  now: string,
): Changed<BoardTask> {
  const task = yield* taskWith(board, id);
  if (task.state === "free" || task.state === "done") {
    return yield* refuse(`${id} is ${task.state}, so there is nothing to release.`);
  }
  const changed: BoardTask = {
    ...task,
    state: "free",
    takenBy: null,
    outcome: null,
    updatedAt: now,
  };
  return [changed, withTask(board, changed)] as const;
});
