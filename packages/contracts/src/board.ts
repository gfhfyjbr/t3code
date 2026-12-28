import * as Schema from "effect/Schema";

import { EnvironmentId, IsoDateTime, NonNegativeInt, ThreadId } from "./baseSchemas.ts";

// A board belongs to one session: a main thread with all its subagents. Agents put cards on it, the
// user looks at them and answers. The board service (apps/board) on the server's computer keeps it.

/** Loopback port of the board service on the computer that runs the T3 Code server. */
export const BOARD_SERVICE_PORT = 4199;

/** The service's folder in the home folder of its computer. The key of the phone link is in it. */
export const BOARD_SERVICE_FOLDER = ".t3-board";

/** Signs a phone in and shows it the web client; with a thread, that session's graph and board. */
export const boardPhoneLink = (input: {
  readonly port: number;
  readonly key: string;
  readonly thread?: ThreadId;
}) => {
  const link = `http://localhost:${input.port}/open?k=${input.key}`;
  return input.thread === undefined ? link : `${link}&t=${encodeURIComponent(input.thread)}`;
};

/** How many tasks of one board agents may work on at the same time. */
export const BOARD_MAX_TAKEN_TASKS = 3;

export const BoardInk = Schema.Literals(["red", "green", "blue", "yellow"]);
export type BoardInk = typeof BoardInk.Type;

export const BoardCardTone = Schema.Literals(["event", "result"]);
export type BoardCardTone = typeof BoardCardTone.Type;

export const BoardCardContent = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("page"),
    /** On the board service. A new version gets a new path, so a client may cache it for good. */
    path: Schema.String,
    /** A drawing lies on the canvas itself, a report on a card. */
    drawing: Schema.Boolean,
  }),
  Schema.Struct({ type: Schema.Literal("note"), markdown: Schema.String }),
  Schema.Struct({
    type: Schema.Literal("question"),
    details: Schema.NullOr(Schema.String),
    options: Schema.Array(Schema.String),
    answer: Schema.NullOr(Schema.String),
  }),
]);
export type BoardCardContent = typeof BoardCardContent.Type;

/** Ids are short because agents name things to each other with them: `c3`, `m4`, `a5`, `t6`. */
export const BoardCard = Schema.Struct({
  id: Schema.String,
  author: ThreadId,
  title: Schema.String,
  tone: Schema.NullOr(BoardCardTone),
  content: BoardCardContent,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type BoardCard = typeof BoardCard.Type;

export const BoardMarkShape = Schema.Literals(["circle", "underline", "cross"]);
export type BoardMarkShape = typeof BoardMarkShape.Type;

/** Drawn by hand over a card or an agent. */
export const BoardMark = Schema.Struct({
  id: Schema.String,
  author: ThreadId,
  /** A card's id or an agent's thread id. */
  on: Schema.String,
  /** The text to draw around; the whole card without it. */
  around: Schema.NullOr(Schema.String),
  shape: BoardMarkShape,
  ink: BoardInk,
  note: Schema.NullOr(Schema.String),
});
export type BoardMark = typeof BoardMark.Type;

export const BoardArrow = Schema.Struct({
  id: Schema.String,
  author: ThreadId,
  /** Both ends are a card's id or an agent's thread id. */
  from: Schema.String,
  to: Schema.String,
  ink: BoardInk,
  note: Schema.NullOr(Schema.String),
});
export type BoardArrow = typeof BoardArrow.Type;

export const BoardTask = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  details: Schema.NullOr(Schema.String),
  /** Null when the user added it. */
  author: Schema.NullOr(ThreadId),
  state: Schema.Literals(["free", "taken", "done", "failed"]),
  takenBy: Schema.NullOr(ThreadId),
  outcome: Schema.NullOr(Schema.String),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type BoardTask = typeof BoardTask.Type;

export const Board = Schema.Struct({
  /** Grows with every change. */
  revision: NonNegativeInt,
  /** The number in the newest id, so an id is never given out twice. */
  lastId: NonNegativeInt,
  cards: Schema.Array(BoardCard),
  marks: Schema.Array(BoardMark),
  arrows: Schema.Array(BoardArrow),
  tasks: Schema.Array(BoardTask),
});
export type Board = typeof Board.Type;

export const EMPTY_BOARD: Board = {
  revision: 0,
  lastId: 0,
  cards: [],
  marks: [],
  arrows: [],
  tasks: [],
};

/** What the board service says to a client before it signs in. */
export const BoardServiceHello = Schema.Struct({
  service: Schema.Literal("t3-board"),
  environmentId: EnvironmentId,
});
export type BoardServiceHello = typeof BoardServiceHello.Type;

/** What the user can do on a board. */
export const BoardUserAction = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("answer"),
    card: Schema.String,
    answer: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4_000)),
  }),
  Schema.Struct({
    type: Schema.Literal("addTask"),
    title: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(1_000)),
  }),
  Schema.Struct({ type: Schema.Literal("releaseTask"), task: Schema.String }),
  /** Takes a card, mark, arrow or task off the board. */
  Schema.Struct({ type: Schema.Literal("remove"), id: Schema.String }),
  /** Asks the session's main agent to put a result together from what is on the board. */
  Schema.Struct({ type: Schema.Literal("assemble") }),
]);
export type BoardUserAction = typeof BoardUserAction.Type;
