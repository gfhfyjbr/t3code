import * as NodeSqlite from "node:sqlite";

import { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

import * as BoardConfig from "./BoardConfig.ts";

class CallNotRecordedError extends Schema.TaggedError<CallNotRecordedError>()(
  "CallNotRecordedError",
  { cause: Schema.optionalKey(Schema.Defect()) },
) {}

/** A thread and every subagent below it that its provider runs. */
const CALLERS = `
  WITH RECURSIVE family(id, parent, source) AS (
    SELECT
      thread_id,
      json_extract(payload_json, '$.lineage.parentThreadId'),
      json_extract(payload_json, '$.creationSource')
    FROM orchestration_v2_projection_threads
    WHERE CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.lineage.rootThreadId') END = (
      SELECT json_extract(payload_json, '$.lineage.rootThreadId')
      FROM orchestration_v2_projection_threads
      WHERE thread_id = :thread
    )
  ),
  callers(id) AS (
    SELECT :thread
    UNION
    SELECT family.id FROM family JOIN callers ON family.parent = callers.id
    WHERE family.source = 'provider'
  )`;

const WORKING_SUBAGENTS = `${CALLERS}
  SELECT count(*) AS working
  FROM callers CROSS JOIN orchestration_v2_projection_turn_items AS items
  WHERE items.thread_id = callers.id
    AND items.type = 'subagent'
    AND items.status IN ('pending', 'running', 'waiting')`;

const RUNNING_CALLS = `${CALLERS}
  SELECT items.thread_id AS thread, json_extract(items.payload_json, '$.input') AS input
  FROM callers CROSS JOIN orchestration_v2_projection_turn_items AS items
  WHERE items.thread_id = callers.id
    AND items.type = 'dynamic_tool'
    AND items.status IN ('pending', 'running', 'waiting')
    AND json_extract(items.payload_json, '$.toolName') LIKE '%' || :tool`;

const Rows = Schema.Array(Schema.Struct({ thread: ThreadId, input: Schema.NullOr(Schema.String) }));
const decodeRows = Schema.decodeUnknownSync(Rows);

/** Some providers wrap a call's input, and of some T3 Code keeps only the first thousand letters. */
const isSameInput = (recorded: string, input: object) => {
  const texts = Object.values(input)
    .filter((value) => typeof value === "string")
    .map((value) => JSON.stringify(value.slice(0, 80)).slice(1, -1));
  const found = texts.filter((text) => recorded.includes(text)).length;
  return found === texts.length || (found > 0 && recorded.length > 900);
};

/**
 * The thread of the agent that makes this tool call. A provider's own subagents share their parent's
 * MCP servers, so all of them seem to call from its thread. T3 Code records a call in the thread of
 * the agent that makes it, and its database is only read here. Without a record, for example after a
 * change in T3 Code, the call counts as the parent's.
 */
export const callingThread = Effect.fn("callingThread")(function* (
  thread: ThreadId,
  tool: string,
  input: object,
) {
  const { t3Home } = yield* BoardConfig.BoardConfig;
  const path = yield* Path.Path;
  const file = path.join(t3Home, "userdata", "statev2.sqlite");

  const look = Effect.try({
    try: () => {
      const database = new NodeSqlite.DatabaseSync(file, { readOnly: true, timeout: 500 });
      try {
        const { working } = database.prepare(WORKING_SUBAGENTS).get({ thread }) as {
          working: number;
        };
        if (working === 0) return thread;
        const calls = decodeRows(database.prepare(RUNNING_CALLS).all({ thread, tool }));
        const threads = new Set(
          calls.filter((call) => isSameInput(call.input ?? "", input)).map((call) => call.thread),
        );
        return threads.size === 1 ? [...threads][0] : undefined;
      } finally {
        database.close();
      }
    },
    catch: (cause) => new CallNotRecordedError({ cause }),
  });

  // The call can arrive here before T3 Code records it: some subagents' work it only looks up every
  // few seconds.
  return yield* look.pipe(
    Effect.filterOrFail(
      (found) => found !== undefined,
      () => new CallNotRecordedError({}),
    ),
    Effect.retry({
      while: (error) => error.cause === undefined,
      schedule: Schedule.spaced("150 millis"),
      times: 40,
    }),
    Effect.orElseSucceed(() => thread),
  );
});
