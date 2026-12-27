import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { Board, EMPTY_BOARD } from "@t3tools/contracts/board";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import { fromJsonStringPretty } from "@t3tools/shared/schemaJson";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Base64Url from "effect/encoding/Base64Url";

import * as BoardConfig from "./BoardConfig.ts";

export class BoardStorageError extends Schema.TaggedError<BoardStorageError>()(
  "BoardStorageError",
  { session: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return "The board could not be read or saved. The board service's log says why.";
  }
}

export class Boards extends Context.Service<
  Boards,
  {
    readonly read: (session: ThreadId) => Effect.Effect<Board, BoardStorageError>;
    /** The board as soon as it is not at `revision`, or nothing when that takes too long. */
    readonly next: (
      session: ThreadId,
      revision: number,
    ) => Effect.Effect<Option.Option<Board>, BoardStorageError>;
    /** Changes of one board run one after another, so `change` always sees the newest board. */
    readonly change: <A, E, R>(
      session: ThreadId,
      change: (board: Board) => Effect.Effect<readonly [A, Omit<Board, "revision">], E, R>,
    ) => Effect.Effect<A, E | BoardStorageError, R>;
    /**
     * Saves an agent's page and returns the path clients load it from. Call it inside `change`,
     * which deletes every page that no card shows.
     */
    readonly savePage: (
      session: ThreadId,
      html: string,
    ) => Effect.Effect<string, BoardStorageError>;
    readonly readPage: (path: string) => Effect.Effect<Option.Option<string>>;
  }
>()("@t3tools/board/Boards") {}

const encodeBoard = Schema.encodeEffect(fromJsonStringPretty(Board));
const decodeBoard = Schema.decodeUnknownEffect(Schema.fromJsonString(Board));

const make = Effect.gen(function* () {
  const config = yield* BoardConfig.BoardConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  const boardsDir = path.join(config.dataDir, "boards");
  const boards = new Map<
    ThreadId,
    {
      readonly state: SubscriptionRef.SubscriptionRef<Board>;
      readonly changing: Semaphore.Semaphore;
    }
  >();
  const opening = yield* Semaphore.make(1);

  // Without its dots a name cannot be `..`, so nothing outside the folder is ever reached.
  const folderOf = (session: ThreadId) => encodeURIComponent(session).replaceAll(".", "%2E");
  const directoryOf = (session: ThreadId) => path.join(boardsDir, folderOf(session));
  const failed = (session: ThreadId) => (cause: unknown) =>
    new BoardStorageError({ session, cause });

  const open = Effect.fn("Boards.open")(function* (session: ThreadId) {
    const known = boards.get(session);
    if (known !== undefined) return known;
    const file = path.join(directoryOf(session), "board.json");
    const saved = (yield* fileSystem.exists(file))
      ? yield* fileSystem.readFileString(file).pipe(Effect.flatMap(decodeBoard))
      : EMPTY_BOARD;
    const opened = {
      state: yield* SubscriptionRef.make(saved),
      changing: yield* Semaphore.make(1),
    };
    boards.set(session, opened);
    return opened;
  });
  const openBoard = (session: ThreadId) =>
    opening.withPermit(open(session)).pipe(
      Effect.tapError((error) => Effect.logError("could not read a board", error)),
      Effect.mapError(failed(session)),
    );

  const read = (session: ThreadId) =>
    openBoard(session).pipe(Effect.flatMap(({ state }) => SubscriptionRef.get(state)));

  const next = Effect.fn("Boards.next")(function* (session: ThreadId, revision: number) {
    const { state } = yield* openBoard(session);
    return yield* SubscriptionRef.changes(state).pipe(
      Stream.filter((board) => board.revision !== revision),
      Stream.runHead,
      Effect.timeoutOption("25 seconds"),
      Effect.map(Option.flatten),
    );
  });

  const save = Effect.fn("Boards.save")(function* (session: ThreadId, board: Board) {
    yield* writeFileStringAtomically({
      filePath: path.join(directoryOf(session), "board.json"),
      contents: yield* encodeBoard(board),
    });
  });

  const removeUnusedPages = Effect.fn("Boards.removeUnusedPages")(
    function* (session: ThreadId, board: Board) {
      const pagesDir = path.join(directoryOf(session), "pages");
      if (!(yield* fileSystem.exists(pagesDir))) return;
      const used = new Set(
        board.cards.flatMap(({ content }) =>
          content.type === "page" ? [`${path.basename(content.path)}.html`] : [],
        ),
      );
      for (const file of yield* fileSystem.readDirectory(pagesDir)) {
        if (!used.has(file)) yield* fileSystem.remove(path.join(pagesDir, file), { force: true });
      }
    },
    Effect.ignore({ log: true }),
  );

  const change: Boards["Service"]["change"] = (session, apply) =>
    openBoard(session).pipe(
      Effect.flatMap(({ state, changing }) =>
        changing.withPermit(
          Effect.gen(function* () {
            const before = yield* SubscriptionRef.get(state);
            const [result, changed] = yield* apply(before);
            const after = { ...changed, revision: before.revision + 1 };
            yield* save(session, after).pipe(
              Effect.provideService(FileSystem.FileSystem, fileSystem),
              Effect.provideService(Path.Path, path),
              Effect.tapError((error) => Effect.logError("could not save a board", error)),
              Effect.mapError(failed(session)),
            );
            yield* SubscriptionRef.set(state, after);
            yield* removeUnusedPages(session, after);
            return result;
          }),
        ),
      ),
      Effect.withSpan("Boards.change"),
    );

  const savePage = Effect.fn("Boards.savePage")(
    function* (session: ThreadId, html: string) {
      const name = Base64Url.encode(yield* random.randomBytes(16));
      const pagesDir = path.join(directoryOf(session), "pages");
      yield* fileSystem.makeDirectory(pagesDir, { recursive: true });
      yield* fileSystem.writeFileString(path.join(pagesDir, `${name}.html`), html, { mode: 0o600 });
      return `/board/page/${folderOf(session)}/${name}`;
    },
    (effect, session) => effect.pipe(Effect.mapError(failed(session))),
  );

  const readPage = Effect.fn("Boards.readPage")(function* (pagePath: string) {
    const match = /^\/board\/page\/([^/.]+)\/([\w-]+)$/.exec(pagePath);
    if (match === null) return Option.none<string>();
    const file = path.join(boardsDir, match[1]!, "pages", `${match[2]!}.html`);
    return yield* fileSystem.readFileString(file).pipe(Effect.option);
  });

  return Boards.of({ read, next, change, savePage, readPage });
});

export const layer = Layer.effect(Boards, make);
