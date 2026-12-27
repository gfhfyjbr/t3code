import { AuthSessionState } from "@t3tools/contracts/auth";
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
  exitCode: Schema.NullOr(Schema.Int),
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return `The command "t3 ${this.command}" failed${this.exitCode === null ? "" : ` with code ${this.exitCode}`}.`;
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
  }
>()("@t3tools/board/T3") {}

const decodeRuntimeState = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ origin: Schema.URLFromString })),
);
const decodeIssuedSession = Schema.decodeUnknownEffect(Schema.fromJsonString(IssuedSession));

const make = Effect.gen(function* () {
  const config = yield* BoardConfig.BoardConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const httpClient = yield* HttpClient.HttpClient;
  const runtimeStatePath = path.join(config.t3Home, "userdata", "server-runtime.json");

  const run = Effect.fn("T3.run")(function* (args: ReadonlyArray<string>) {
    // Arguments can hold message text, so errors name the subcommand only.
    const command = args.slice(0, 2).join(" ");
    const failed = (exitCode: number | null) => (cause: unknown) =>
      new T3CommandError({ command, exitCode, cause });
    const child = yield* spawner
      .spawn(
        ChildProcess.make(config.t3Cli, args, {
          env: { T3CODE_HOME: config.t3Home },
          extendEnv: true,
          stdin: "ignore",
        }),
      )
      .pipe(Effect.mapError(failed(null)));
    const [stdout, stderr, exitCode] = yield* Effect.all(
      [
        child.stdout.pipe(Stream.decodeText(), Stream.mkString),
        child.stderr.pipe(Stream.decodeText(), Stream.mkString),
        child.exitCode,
      ],
      { concurrency: "unbounded" },
    ).pipe(Effect.mapError(failed(null)));
    if (exitCode !== 0) return yield* failed(exitCode)(new Error(stderr.trim()));
    return stdout;
  }, Effect.scoped);

  const origin = fileSystem.readFileString(runtimeStatePath).pipe(
    Effect.flatMap(decodeRuntimeState),
    Effect.map((state) => state.origin),
    Effect.mapError((cause) => new T3NotRunningError({ cause })),
  );

  const identify = Effect.fn("T3.identify")(function* (credentials: Credentials) {
    const headers = Object.fromEntries(
      Object.entries(credentials).filter(
        (entry): entry is [string, string] => entry[1] !== undefined,
      ),
    );
    const request = HttpClientRequest.get(new URL("/api/auth/session", yield* origin)).pipe(
      HttpClientRequest.setHeaders(headers),
    );
    return yield* httpClient.execute(request).pipe(
      Effect.flatMap(HttpClientResponse.schemaBodyJson(AuthSessionState)),
      Effect.timeout("10 seconds"),
      Effect.mapError((cause) => new T3RequestError({ cause })),
    );
  });

  const issueSession = Effect.fn("T3.issueSession")(function* (label: string) {
    const args = ["auth", "session", "issue", "--json", "--label", label];
    return yield* decodeIssuedSession(yield* run(args)).pipe(
      Effect.mapError(
        (cause) => new T3CommandError({ command: "auth session", exitCode: 0, cause }),
      ),
    );
  });

  const revokeSession = Effect.fn("T3.revokeSession")(function* (sessionId: string) {
    yield* run(["auth", "session", "revoke", sessionId]);
  });

  return T3.of({ origin, identify, issueSession, revokeSession });
});

export const layer = Layer.effect(T3, make);
