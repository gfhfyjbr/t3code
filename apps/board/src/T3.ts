import { AuthSessionState } from "@t3tools/contracts/auth";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Cache from "effect/Cache";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as BoardConfig from "./BoardConfig.ts";

export class T3NotRunningError extends Schema.TaggedError<T3NotRunningError>()(
  "T3NotRunningError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "T3 Code is not running on this computer.";
  }
}

export class T3CommandError extends Schema.TaggedError<T3CommandError>()("T3CommandError", {
  command: Schema.String,
  /** What the command printed about the failure, or nothing when it did not get that far. */
  output: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  override get message(): string {
    return this.output === "" ? `The command "t3 ${this.command}" failed.` : this.output;
  }
}

export class T3RequestError extends Schema.TaggedError<T3RequestError>()("T3RequestError", {
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return "T3 Code did not answer.";
  }
}

const IssuedSession = Schema.Struct({
  sessionId: Schema.String,
  token: Schema.String,
  expiresAt: Schema.DateTimeUtcFromString,
});

const Thread = Schema.Struct({
  threadId: ThreadId,
  title: Schema.String,
  parentThreadId: Schema.NullOr(ThreadId),
  /** `subagent` belongs to its parent's session; a fork starts a session of its own. */
  relationshipToParent: Schema.NullOr(Schema.String),
  /** Set on a subagent that its provider runs: T3 Code can show it, but not write to it. */
  readOnly: Schema.optionalKey(Schema.Boolean),
  providerInstanceId: Schema.optionalKey(Schema.NullOr(Schema.String)),
});
export type Thread = typeof Thread.Type;

/** What a browser or the desktop app sends to prove who it is. */
export interface Credentials {
  readonly cookie?: string | undefined;
  readonly authorization?: string | undefined;
}

export class T3 extends Context.Service<
  T3,
  {
    /** Where the T3 Code server listens right now; its port can change between starts. */
    readonly origin: Effect.Effect<URL, T3NotRunningError>;
    /** T3's own answer about these credentials, so this service keeps no accounts. */
    readonly identify: (
      credentials: Credentials,
    ) => Effect.Effect<AuthSessionState, T3NotRunningError | T3RequestError>;
    readonly issueSession: (
      label: string,
    ) => Effect.Effect<typeof IssuedSession.Type, T3CommandError>;
    readonly revokeSession: (sessionId: string) => Effect.Effect<void, T3CommandError>;
    readonly environmentId: Effect.Effect<EnvironmentId, T3NotRunningError | T3RequestError>;
    /** A thread's title may lag behind by a minute. */
    readonly thread: (threadId: ThreadId) => Effect.Effect<Thread, T3CommandError>;
    /** The main thread of the session a thread works in. */
    readonly sessionOf: (threadId: ThreadId) => Effect.Effect<ThreadId, T3CommandError>;
    /**
     * A busy thread gets the message as its next turn, so this never interrupts an agent. What a
     * read-only subagent should hear goes to its parent.
     */
    readonly send: (threadId: ThreadId, text: string) => Effect.Effect<void, T3CommandError>;
  }
>()("@t3tools/board/T3") {}

const decodeRuntimeState = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ origin: Schema.URLFromString })),
);
const decodeIssuedSession = Schema.decodeUnknownEffect(Schema.fromJsonString(IssuedSession));
const decodeThread = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ thread: Thread })),
);
const Environment = Schema.Struct({ environmentId: EnvironmentId });

const make = Effect.gen(function* () {
  const config = yield* BoardConfig.BoardConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const httpClient = yield* HttpClient.HttpClient;
  const runtimeStatePath = path.join(config.t3Home, "userdata", "server-runtime.json");

  const run = Effect.fn("T3.run")(function* (args: ReadonlyArray<string>, input = "") {
    // Arguments can hold message text, so errors name the subcommand only.
    const command = args.slice(0, 2).join(" ");
    const failed = (cause: unknown) => new T3CommandError({ command, output: "", cause });
    const child = yield* spawner
      .spawn(
        ChildProcess.make(config.t3Cli, args, {
          env: { T3CODE_HOME: config.t3Home },
          extendEnv: true,
          stdin: input === "" ? "ignore" : Stream.make(input).pipe(Stream.encodeText),
        }),
      )
      .pipe(Effect.mapError(failed));
    const [stdout, stderr, exitCode] = yield* Effect.all(
      [
        child.stdout.pipe(Stream.decodeText(), Stream.mkString),
        child.stderr.pipe(Stream.decodeText(), Stream.mkString),
        child.exitCode,
      ],
      { concurrency: "unbounded" },
    ).pipe(Effect.mapError(failed));
    if (exitCode !== 0) {
      return yield* new T3CommandError({ command, output: stderr.trim().slice(0, 1_000) });
    }
    return stdout;
  }, Effect.scoped);

  const origin = fileSystem.readFileString(runtimeStatePath).pipe(
    Effect.flatMap(decodeRuntimeState),
    Effect.map((state) => state.origin),
    Effect.mapError((cause) => new T3NotRunningError({ cause })),
  );

  const ask = Effect.fn("T3.ask")(function* <A, I, RD>(
    pathname: string,
    schema: Schema.Codec<A, I, RD>,
    headers: Record<string, string> = {},
  ) {
    const request = HttpClientRequest.get(new URL(pathname, yield* origin)).pipe(
      HttpClientRequest.setHeaders(headers),
    );
    return yield* httpClient.execute(request).pipe(
      Effect.flatMap(HttpClientResponse.schemaBodyJson(schema)),
      Effect.timeout("10 seconds"),
      Effect.mapError((cause) => new T3RequestError({ cause })),
    );
  });

  const identify = (credentials: Credentials) =>
    ask(
      "/api/auth/session",
      AuthSessionState,
      Object.fromEntries(
        Object.entries(credentials).filter(
          (entry): entry is [string, string] => entry[1] !== undefined,
        ),
      ),
    );

  const environmentId = ask("/.well-known/t3/environment", Environment).pipe(
    Effect.map((environment) => environment.environmentId),
  );

  const issueSession = Effect.fn("T3.issueSession")(function* (label: string) {
    const args = ["auth", "session", "issue", "--json", "--label", label];
    return yield* decodeIssuedSession(yield* run(args)).pipe(
      Effect.mapError(
        (cause) => new T3CommandError({ command: "auth session", output: "", cause }),
      ),
    );
  });

  const revokeSession = Effect.fn("T3.revokeSession")(function* (sessionId: string) {
    yield* run(["auth", "session", "revoke", sessionId]);
  });

  // Every tool call asks for a few threads, and the command takes a third of a second to answer.
  const threads = yield* Cache.make({
    capacity: 500,
    timeToLive: "1 minute",
    lookup: Effect.fn("T3.thread")(function* (threadId: ThreadId) {
      const shown = yield* run(["thread", "show", threadId, "--json", "--messages", "0"]);
      return yield* decodeThread(shown).pipe(
        Effect.map(({ thread }) => thread),
        Effect.mapError(
          (cause) => new T3CommandError({ command: "thread show", output: "", cause }),
        ),
      );
    }),
  });
  const thread = (threadId: ThreadId) => Cache.get(threads, threadId);

  const sessionOf = Effect.fn("T3.sessionOf")(function* (threadId: ThreadId) {
    let current = yield* thread(threadId);
    while (current.relationshipToParent === "subagent" && current.parentThreadId !== null) {
      current = yield* thread(current.parentThreadId);
    }
    return current.threadId;
  });

  const send = Effect.fn("T3.send")(function* (threadId: ThreadId, text: string) {
    let to = yield* thread(threadId);
    while (to.readOnly === true && to.parentThreadId !== null) {
      to = yield* thread(to.parentThreadId);
    }
    yield* run(["thread", "send", to.threadId, "-"], text);
  });

  return T3.of({
    origin,
    identify,
    issueSession,
    revokeSession,
    environmentId,
    thread,
    sessionOf,
    send,
  });
});

export const layer = Layer.effect(T3, make);
