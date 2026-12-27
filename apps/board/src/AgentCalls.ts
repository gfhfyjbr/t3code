import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { Board, BoardCard, BoardCardContent, BoardTask } from "@t3tools/contracts/board";
import { BOARD_MAX_TAKEN_TASKS } from "@t3tools/contracts/board";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as BoardChanges from "./boardChanges.ts";
import * as BoardConfig from "./BoardConfig.ts";
import * as Boards from "./Boards.ts";
import type { AgentCall } from "./boardTools.ts";
import * as FreeTasks from "./FreeTasks.ts";
import { usesTheme } from "./pageTheme.ts";
import * as PhoneSignIn from "./PhoneSignIn.ts";
import * as T3 from "./T3.ts";

const MAX_CARD_TEXT = 200_000;

export class AgentCalls extends Context.Service<
  AgentCalls,
  {
    /** Does what an agent asked for and says so in words for the agent. */
    readonly run: (
      call: AgentCall,
    ) => Effect.Effect<
      string,
      BoardChanges.BoardRefusedError | Boards.BoardStorageError | T3.T3CommandError
    >;
  }
>()("@t3tools/board/AgentCalls") {}

const refuse = (reason: string) => new BoardChanges.BoardRefusedError({ reason });

const fitsCanvas = (svg: string) => usesTheme(svg) || /currentcolor/i.test(svg);

/** A drawing in fixed colors was made for white paper, and black text is lost on a dark canvas. */
const svgPage = (svg: string) =>
  `<!doctype html><html><head><style>html{padding:0;background:transparent}body{margin:0;${fitsCanvas(svg) ? "" : "padding:12px;background:#fff"}}body>svg{display:block;width:100%;height:auto;overflow:visible}</style></head><body>${svg}</body></html>`;

const withoutSpaces = (text: string) => text.replace(/\s+/g, "").toLowerCase();

const pageText = (html: string) =>
  html
    .replace(/<(script|style|title)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, "&");

const taskLine = (task: BoardTask, nameOf: (threadId: ThreadId) => string) => {
  const holder = task.takenBy === null ? "" : ` by ${nameOf(task.takenBy)}`;
  const outcome = task.outcome === null ? "" : `. ${task.outcome}`;
  return `- ${task.id} ${task.state}${holder}: ${task.title}${outcome}`;
};

const cardLine = (card: BoardCard, nameOf: (threadId: ThreadId) => string) => {
  const { content } = card;
  const kind =
    content.type === "page" ? (content.drawing ? "drawing" : "report") : (content.type as string);
  const about =
    content.type === "note"
      ? `: ${content.markdown.replace(/\s+/g, " ").slice(0, 200)}`
      : content.type === "question"
        ? content.answer === null
          ? ": the user has not answered yet"
          : `: the user answered "${content.answer}"`
        : "";
  return `- ${card.id} ${card.tone ?? kind} "${card.title}" by ${nameOf(card.author)}${about}`;
};

const make = Effect.gen(function* () {
  const { port } = yield* BoardConfig.BoardConfig;
  const boards = yield* Boards.Boards;
  const freeTasks = yield* FreeTasks.FreeTasks;
  const { key } = yield* PhoneSignIn.PhoneSignIn;
  const t3 = yield* T3.T3;

  const linkTo = (session: ThreadId) =>
    `http://localhost:${port}/open?k=${key}&t=${encodeURIComponent(session)}`;

  const namesOf = Effect.fn("AgentCalls.namesOf")(function* (
    session: ThreadId,
    threads: ReadonlyArray<ThreadId | null>,
  ) {
    const others = new Set(threads.filter((id) => id !== null && id !== session));
    const names = new Map<string | null, string>([[session, "the main agent"]]);
    yield* Effect.forEach(
      others,
      (id) =>
        t3.thread(id!).pipe(
          Effect.map(({ title }) => names.set(id, title)),
          Effect.ignore,
        ),
      { concurrency: 4, discard: true },
    );
    return (id: ThreadId) => names.get(id) ?? id;
  });

  const describe = Effect.fn("AgentCalls.describe")(function* (
    board: Board,
    session: ThreadId,
    self: ThreadId,
  ) {
    const agents = [
      ...new Set([
        self,
        ...board.cards.map((card) => card.author),
        ...board.tasks.flatMap((task) => (task.takenBy === null ? [] : [task.takenBy])),
      ]),
    ];
    const nameOf = yield* namesOf(session, agents);
    const { title } = yield* t3.thread(session);
    const section = (name: string, lines: ReadonlyArray<string>) =>
      lines.length === 0 ? [] : ["", name, ...lines];
    return [
      `Board of the session "${title}". You are ${nameOf(self)}.`,
      ...(board.cards.length + board.tasks.length === 0 ? ["It is empty."] : []),
      ...section(
        "Cards",
        board.cards.map((card) => cardLine(card, nameOf)),
      ),
      ...section("Marks and arrows", [
        ...board.marks.map(
          (mark) =>
            `- ${mark.id} ${mark.shape} on ${mark.on}${mark.around === null ? "" : ` around "${mark.around}"`}${mark.note === null ? "" : `: ${mark.note}`}`,
        ),
        ...board.arrows.map(
          (arrow) =>
            `- ${arrow.id} ${arrow.from} → ${arrow.to}${arrow.note === null ? "" : `: ${arrow.note}`}`,
        ),
      ]),
      ...section(
        `Tasks (at most ${BOARD_MAX_TAKEN_TASKS} in progress at once)`,
        board.tasks.map((task) => taskLine(task, nameOf)),
      ),
      ...section(
        "Agents, for arrows and marks",
        agents.map((id) => `- ${nameOf(id)}: ${id}`),
      ),
      "",
      `Link that opens this board for the user, also on the phone: ${linkTo(session)}`,
    ].join("\n");
  });

  const fullCard = Effect.fn("AgentCalls.fullCard")(function* (board: Board, id: string) {
    const card = board.cards.find((entry) => entry.id === id);
    if (card === undefined) return yield* refuse(`There is no card ${id}.`);
    const { content } = card;
    const body =
      content.type === "page"
        ? Option.getOrElse(yield* boards.readPage(content.path), () => "This page is gone.")
        : content.type === "note"
          ? content.markdown
          : [
              content.details ?? "",
              ...content.options.map((option) => `- ${option}`),
              content.answer === null ? "Not answered yet." : `Answer: ${content.answer}`,
            ].join("\n");
    const readable = body.replace(/(data:[\w/+.-]+;base64,)[\w+/=]+/g, "$1…");
    return `${card.id} "${card.title}"\n\n${readable.slice(0, MAX_CARD_TEXT)}`;
  });

  const requireText = Effect.fn("AgentCalls.requireText")(function* (
    board: Board,
    on: string,
    around: string,
  ) {
    const card = board.cards.find((entry) => entry.id === on);
    if (card === undefined) return;
    const { content } = card;
    const shown =
      content.type === "note"
        ? content.markdown.replace(/[*_`#>]/g, "")
        : content.type === "question"
          ? [content.details ?? "", ...content.options].join("\n")
          : Option.getOrElse(yield* boards.readPage(content.path), () => "");
    // A page that writes its text with a script can hold anything.
    if (content.type === "page" && /<script\b/i.test(shown)) return;
    const text = `${content.type === "page" ? pageText(shown) : shown}\n${card.title}`;
    if (!withoutSpaces(text).includes(withoutSpaces(around))) {
      return yield* refuse(`${on} does not say "${around}". Copy the words exactly from the card.`);
    }
  });

  const run: AgentCalls["Service"]["run"] = Effect.fn("AgentCalls.run")(function* ({
    thread: self,
    call,
  }) {
    const session = yield* t3.sessionOf(call.input.session ?? self);
    const isMain = self === session;
    const now = DateTime.formatIso(yield* DateTime.now);
    switch (call.tool) {
      case "board_read": {
        const board = yield* boards.read(session);
        return yield* call.input.card === undefined
          ? describe(board, session, self)
          : fullCard(board, call.input.card);
      }
      case "board_put": {
        const { title, html, svg, markdown, card: replaces, tone } = call.input;
        const given = [html, svg, markdown].filter((body) => body !== undefined);
        if (given.length !== 1) {
          return yield* refuse("Pass exactly one of html, svg, markdown or path.");
        }
        if (svg !== undefined && !/<svg\b[^>]*\bviewBox=/i.test(svg)) {
          return yield* refuse("The drawing needs an <svg> element with a viewBox.");
        }
        const card = yield* boards.change(session, (board) =>
          Effect.gen(function* () {
            const content: BoardCardContent =
              markdown !== undefined
                ? { type: "note", markdown }
                : {
                    type: "page",
                    path: yield* boards.savePage(session, html ?? svgPage(svg!)),
                    drawing: svg !== undefined && fitsCanvas(svg),
                  };
            return yield* BoardChanges.putCard(board, {
              replaces: replaces ?? null,
              author: self,
              title,
              tone: tone ?? null,
              content,
              now,
            });
          }),
        );
        return [
          `${card.id} is on the board${replaces === undefined ? "" : ", in its old place"}.`,
          // Only the main agent's reply reaches the user.
          ...(isMain
            ? [
                `The user sees it there, so keep your reply to a sentence or two and end it with this link, its text in the user's language: [Board](${linkTo(session)})`,
              ]
            : []),
        ].join(" ");
      }
      case "board_draw": {
        const { on, around, shape, from, to, note, ink } = call.input;
        const drawn = { author: self, note: note ?? null, ink: ink ?? "red" } as const;
        if (on !== undefined && from === undefined && to === undefined) {
          const { id } = yield* boards.change(session, (board) =>
            (around === undefined ? Effect.void : requireText(board, on, around)).pipe(
              Effect.andThen(
                BoardChanges.addMark(board, {
                  ...drawn,
                  on,
                  around: around ?? null,
                  shape: shape ?? "circle",
                }),
              ),
            ),
          );
          return `${id} is drawn.`;
        }
        if (on === undefined && from !== undefined && to !== undefined) {
          const { id } = yield* boards.change(session, (board) =>
            BoardChanges.addArrow(board, { ...drawn, from, to }),
          );
          return `${id} is drawn.`;
        }
        return yield* refuse("Pass `on` for a mark, or `from` and `to` for an arrow.");
      }
      case "board_ask": {
        const { question, details, options } = call.input;
        const { id } = yield* boards.change(session, (board) =>
          BoardChanges.putCard(board, {
            replaces: null,
            author: self,
            title: question,
            tone: null,
            content: {
              type: "question",
              details: details ?? null,
              options: [...new Set(options)],
              answer: null,
            },
            now,
          }),
        );
        const { readOnly } = yield* t3.thread(self);
        return readOnly === true
          ? `${id} is on the board. The answer goes to the agent that started you, so finish what you can without it and say in your reply what depends on it.`
          : `${id} is on the board. The answer comes as a message in your thread that starts with "Board ${id}". If you cannot go on without it, say so and end your turn.`;
      }
      case "board_task": {
        const { action, task: id, tasks, outcome } = call.input;
        if (action === "add") {
          if (tasks === undefined) return yield* refuse("Pass `tasks` to add.");
          const added = yield* boards.change(session, (board) =>
            BoardChanges.addTasks(
              board,
              self,
              tasks.map(({ title, details }) => ({ title, details: details ?? null })),
              now,
            ),
          );
          const ids = added.map((task) => task.id);
          if (!isMain) yield* freeTasks.announce(session, ids);
          return isMain
            ? `Added ${ids.join(", ")}. ${FreeTasks.howToShareTasks(yield* t3.thread(self))}`
            : `Added ${ids.join(", ")}. The session's main agent is told about them.`;
        }
        if (id === undefined) return yield* refuse(`Pass the id of the \`task\` to ${action}.`);
        if (action === "take") {
          const task = yield* boards.change(session, (board) =>
            BoardChanges.takeTask(board, id, self, session, now),
          );
          return [
            `${task.id} is yours: ${task.title}`,
            ...(task.details === null ? [] : [task.details]),
            "board_read shows what others found. Put what you make on the board, the thing itself and not only words about it, then finish with board_task `done`.",
          ].join("\n");
        }
        if (action === "release") {
          yield* boards.change(session, (board) => BoardChanges.releaseTask(board, id, now));
          if (!isMain) yield* freeTasks.announce(session, [id]);
          return `${id} is free again.`;
        }
        const free = yield* boards.change(session, (board) =>
          BoardChanges.finishTask(board, id, {
            by: self,
            state: action === "done" ? "done" : "failed",
            outcome: outcome ?? null,
            now,
          }).pipe(
            Effect.map(
              ([, changed]) =>
                [changed.tasks.filter((task) => task.state === "free"), changed] as const,
            ),
          ),
        );
        const next = free.map((task) => `${task.id} "${task.title}"`).join(", ");
        return `${id} is ${action === "done" ? "done" : "marked as failed"}.${next === "" ? "" : ` Still free: ${next}. Take one if it fits you.`}`;
      }
      case "board_remove": {
        const { ids } = call.input;
        yield* boards.change(session, (board) => BoardChanges.remove(board, ids));
        return `Took ${ids.join(", ")} off the board.`;
      }
    }
  });

  return AgentCalls.of({ run });
});

export const layer = Layer.effect(AgentCalls, make);
