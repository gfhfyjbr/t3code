import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { BoardUserAction } from "@t3tools/contracts/board";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as BoardChanges from "./boardChanges.ts";
import * as Boards from "./Boards.ts";
import * as FreeTasks from "./FreeTasks.ts";
import * as T3 from "./T3.ts";

export class UserActions extends Context.Service<
  UserActions,
  {
    readonly run: (
      session: ThreadId,
      action: BoardUserAction,
    ) => Effect.Effect<
      void,
      BoardChanges.BoardRefusedError | Boards.BoardStorageError | T3.T3CommandError
    >;
  }
>()("@t3tools/board/UserActions") {}

const make = Effect.gen(function* () {
  const boards = yield* Boards.Boards;
  const freeTasks = yield* FreeTasks.FreeTasks;
  const t3 = yield* T3.T3;

  const run: UserActions["Service"]["run"] = Effect.fn("UserActions.run")(
    function* (session, action) {
      const now = DateTime.formatIso(yield* DateTime.now);
      switch (action.type) {
        case "answer":
          // The board says "answered" only once the agent has the answer.
          return yield* boards.change(session, (board) =>
            BoardChanges.answerQuestion(board, action.card, action.answer).pipe(
              Effect.tap(([card]) =>
                t3.send(card.author, `Board ${card.id}: ${card.title}\n→ ${action.answer}`),
              ),
              Effect.map(([, changed]) => [undefined, changed] as const),
            ),
          );
        case "addTask": {
          const added = yield* boards.change(session, (board) =>
            BoardChanges.addTasks(board, null, [{ title: action.title, details: null }], now),
          );
          return yield* freeTasks.announce(
            session,
            added.map((task) => task.id),
          );
        }
        case "releaseTask":
          yield* boards.change(session, (board) =>
            BoardChanges.releaseTask(board, action.task, now),
          );
          return yield* freeTasks.announce(session, [action.task]);
        case "remove":
          return yield* boards.change(session, (board) => BoardChanges.remove(board, [action.id]));
        case "assemble":
          return yield* t3.send(
            session,
            'Put a result together from the board. Look at it with board_read, read the cards that matter, and add one card with the tone "result": what came out, what is still open and what I have to decide.',
          );
      }
    },
  );

  return UserActions.of({ run });
});

export const layer = Layer.effect(UserActions, make);
