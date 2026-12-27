import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { BOARD_MAX_TAKEN_TASKS } from "@t3tools/contracts/board";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as Layer from "effect/Layer";

import * as Boards from "./Boards.ts";
import * as T3 from "./T3.ts";

/** Antigravity's ready-made subagents get no tools from other servers, a type of one's own can. */
const ANTIGRAVITY_SUBAGENTS =
  " Only a type you make with define_subagent and EnableMCPTools: true can use the board.";

export const howToShareTasks = (mainAgent: T3.Thread) =>
  `Start a subagent for each, at most ${BOARD_MAX_TAKEN_TASKS} at once.${mainAgent.providerInstanceId?.startsWith("antigravity") ? ANTIGRAVITY_SUBAGENTS : ""} Tell it to take its task with board_task before it starts, and to put what it makes on the board with board_put. Do one yourself only if it takes a minute.`;

export class FreeTasks extends Context.Service<
  FreeTasks,
  {
    /**
     * Tells the session's main agent that these tasks wait for someone. Tasks often come in a row,
     * so one message goes out for all of them.
     */
    readonly announce: (session: ThreadId, tasks: ReadonlyArray<string>) => Effect.Effect<void>;
  }
>()("@t3tools/board/FreeTasks") {}

const make = Effect.gen(function* () {
  const boards = yield* Boards.Boards;
  const t3 = yield* T3.T3;
  const waiting = new Map<ThreadId, Set<string>>();
  const messages = yield* FiberMap.make<ThreadId>();

  const tell = Effect.fn("FreeTasks.tell")(
    function* (session: ThreadId) {
      const ids = waiting.get(session);
      waiting.delete(session);
      const { tasks } = yield* boards.read(session);
      const free = tasks.filter((task) => task.state === "free" && ids?.has(task.id));
      if (free.length === 0) return;
      yield* t3.send(
        session,
        [
          "New on the board, free to take:",
          ...free.map((task) => `- ${task.id} ${task.title}`),
          "",
          `${howToShareTasks(yield* t3.thread(session))} When all of them are done, put what came out on the board as a card with the tone "result".`,
        ].join("\n"),
      );
    },
    Effect.catch((error) => Effect.logError("could not announce tasks", error)),
  );

  const announce = Effect.fn("FreeTasks.announce")(function* (
    session: ThreadId,
    tasks: ReadonlyArray<string>,
  ) {
    waiting.set(session, new Set([...(waiting.get(session) ?? []), ...tasks]));
    yield* FiberMap.run(
      messages,
      session,
      Effect.sleep("2 seconds").pipe(Effect.andThen(Effect.uninterruptible(tell(session)))),
    );
  });

  return FreeTasks.of({ announce });
});

export const layer = Layer.effect(FreeTasks, make);
