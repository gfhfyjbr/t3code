import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  Board,
  BOARD_SERVICE_FOLDER,
  BOARD_SERVICE_PORT,
  boardPhoneLink,
  BoardServiceHello,
  BoardUserAction,
} from "@t3tools/contracts/board";
import type { OrchestrationV2AppThreadLineage } from "@t3tools/contracts/orchestrationV2";
import type { ProjectReadFileResult } from "@t3tools/contracts/project";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

/** The board service (apps/board) did not do what the user asked for, in its own words. */
export class BoardActionError extends Schema.TaggedError<BoardActionError>()("BoardActionError", {
  reason: Schema.String,
}) {
  override get message(): string {
    return this.reason;
  }
}

const sessionUrl = (origin: string, session: ThreadId) =>
  `${origin}/board/sessions/${encodeURIComponent(session)}`;

/**
 * Asks at `origin` until something answers: the service can be installed while the app is open.
 * Fails when what answers is not the board service.
 */
export const findBoardService = Effect.fn("board.find")(function* (origin: string) {
  const response = yield* HttpClient.get(`${origin}/board/hello`).pipe(
    // oxlint-disable-next-line t3code/no-unbounded-retry -- one small request to this computer; ends once anything answers
    Effect.retry({
      while: (error) => error.reason._tag === "TransportError",
      schedule: Schedule.spaced("30 seconds"),
    }),
  );
  return yield* HttpClientResponse.schemaBodyJson(BoardServiceHello)(response);
});

/** The session's board now, and again after every change. */
export const followBoard = (origin: string, session: ThreadId) =>
  Stream.paginate(Option.none<number>(), (after) =>
    HttpClient.get(sessionUrl(origin, session), {
      urlParams: Option.isSome(after) ? { after: after.value } : {},
    }).pipe(
      Effect.flatMap(
        HttpClientResponse.matchStatus({
          // Nothing changed while the service waited.
          204: () => Effect.succeed([[], Option.some(after)] as const),
          orElse: (response) =>
            HttpClientResponse.filterStatusOk(response).pipe(
              Effect.flatMap(HttpClientResponse.schemaBodyJson(Board)),
              Effect.map((board) => [[board], Option.some(Option.some(board.revision))] as const),
            ),
        }),
      ),
      Effect.timeout("40 seconds"),
    ),
  ).pipe(
    Stream.retry(Schedule.spaced("5 seconds")),
    Stream.changesWith((previous, board) => previous.revision === board.revision),
  );

export const actOnBoard = Effect.fn("board.act")(function* (
  origin: string,
  session: ThreadId,
  action: BoardUserAction,
) {
  const response = yield* HttpClientRequest.post(sessionUrl(origin, session)).pipe(
    HttpClientRequest.schemaBodyJson(BoardUserAction)(action),
    Effect.flatMap(HttpClient.execute),
  );
  if (response.status !== 204) {
    return yield* new BoardActionError({ reason: yield* response.text });
  }
});

/**
 * The main thread of the session that `threadId` belongs to. `lineage.rootThreadId` is no answer: a
 * fork keeps the original's, and a fork is a session of its own.
 */
export function sessionThreadId(
  threadId: ThreadId,
  lineageOf: (id: ThreadId) => OrchestrationV2AppThreadLineage | undefined,
): ThreadId {
  const seen = new Set<ThreadId>();
  let current = threadId;
  while (!seen.has(current)) {
    seen.add(current);
    const lineage = lineageOf(current);
    if (lineage?.relationshipToParent !== "subagent" || lineage.parentThreadId === null) break;
    current = lineage.parentThreadId;
  }
  return current;
}

/** The file a phone reads through T3 Code for `threadBoardUrl`. Without the service it is missing. */
export const BOARD_KEY_FILE = {
  cwd: "~",
  relativePath: `~/${BOARD_SERVICE_FOLDER}/key`,
  allowMissing: true,
} as const;

/**
 * The page with the graph and board of the thread's session, for a phone's in-app browser. Null
 * without a board service on that computer.
 */
export const threadBoardUrl = (keyFile: ProjectReadFileResult | null, threadId: ThreadId) =>
  keyFile === null || keyFile.exists === false
    ? null
    : boardPhoneLink({
        port: BOARD_SERVICE_PORT,
        key: keyFile.contents.trim(),
        thread: threadId,
      });
