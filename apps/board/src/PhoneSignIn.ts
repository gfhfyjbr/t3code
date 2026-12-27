import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import { fromJsonStringPretty } from "@t3tools/shared/schemaJson";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Base64Url from "effect/encoding/Base64Url";

import * as BoardConfig from "./BoardConfig.ts";
import * as T3 from "./T3.ts";

const SavedSession = Schema.Struct({
  sessionId: Schema.String,
  token: Schema.String,
  expiresAt: Schema.DateTimeUtcFromString,
});

export interface PhoneSession {
  readonly cookieName: string;
  readonly token: string;
  readonly expiresAt: DateTime.Utc;
}

export class PhoneSignIn extends Context.Service<
  PhoneSignIn,
  {
    /** The secret in the phone link and in the agents' tool. Only this user can read its file. */
    readonly key: string;
    /**
     * The sign-in every phone gets from the link. The iPhone app forgets cookies when it is closed,
     * so one saved session serves each opening instead of filling T3's device list.
     */
    readonly session: Effect.Effect<
      PhoneSession,
      T3.T3NotRunningError | T3.T3RequestError | T3.T3CommandError | PlatformError.PlatformError
    >;
    /** Signs every phone out. */
    readonly revoke: Effect.Effect<void, T3.T3CommandError | PlatformError.PlatformError>;
  }
>()("@t3tools/board/PhoneSignIn") {}

const encodeSaved = Schema.encodeEffect(fromJsonStringPretty(SavedSession));
const decodeSaved = Schema.decodeUnknownEffect(Schema.fromJsonString(SavedSession));

const make = Effect.gen(function* () {
  const config = yield* BoardConfig.BoardConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  const t3 = yield* T3.T3;
  const issuing = yield* Semaphore.make(1);
  const keyPath = path.join(config.dataDir, "key");
  const sessionPath = path.join(config.dataDir, "phone-session.json");

  yield* fileSystem.makeDirectory(config.dataDir, { recursive: true, mode: 0o700 });
  if (!(yield* fileSystem.exists(keyPath))) {
    const key = Base64Url.encode(yield* random.randomBytes(32));
    yield* fileSystem.writeFileString(keyPath, key, { mode: 0o600 });
  }
  const key = (yield* fileSystem.readFileString(keyPath)).trim();

  const readSaved = fileSystem
    .readFileString(sessionPath)
    .pipe(Effect.flatMap(decodeSaved), Effect.option);

  const session = Effect.gen(function* () {
    const saved = yield* readSaved;
    const renewAfter = DateTime.add(yield* DateTime.now, { days: 3 });
    if (Option.isSome(saved) && DateTime.isGreaterThan(saved.value.expiresAt, renewAfter)) {
      const { token, expiresAt } = saved.value;
      const known = yield* t3.identify({ authorization: `Bearer ${token}` });
      if (known.authenticated) {
        return { cookieName: known.auth.sessionCookieName, token, expiresAt };
      }
    }
    const issued = yield* t3.issueSession("Own web client on the phone");
    yield* writeFileStringAtomically({
      filePath: sessionPath,
      contents: yield* encodeSaved(issued).pipe(Effect.orDie),
    });
    const { auth } = yield* t3.identify({ authorization: `Bearer ${issued.token}` });
    return {
      cookieName: auth.sessionCookieName,
      token: issued.token,
      expiresAt: issued.expiresAt,
    };
  }).pipe(
    Effect.provideService(FileSystem.FileSystem, fileSystem),
    Effect.provideService(Path.Path, path),
    issuing.withPermits(1),
    Effect.withSpan("PhoneSignIn.session"),
  );

  const revoke = Effect.gen(function* () {
    const saved = yield* readSaved;
    if (Option.isNone(saved)) return;
    yield* t3.revokeSession(saved.value.sessionId);
    yield* fileSystem.remove(sessionPath, { force: true });
  }).pipe(Effect.withSpan("PhoneSignIn.revoke"));

  return PhoneSignIn.of({ key, session, revoke });
});

export const layer = Layer.effect(PhoneSignIn, make);
