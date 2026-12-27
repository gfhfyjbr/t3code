import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import * as BoardConfig from "./BoardConfig.ts";
import * as BoardHttp from "./http.ts";
import * as PhoneSignIn from "./PhoneSignIn.ts";

const HOST = "localhost:4199";

const layerApp = Layer.mergeAll(
  BoardHttp.layerOwnPagesOnly,
  BoardHttp.layerOpen,
  HttpRouter.add("GET", "/*", HttpServerResponse.text("app")),
).pipe(
  Layer.provide(
    Layer.succeed(BoardConfig.BoardConfig, {
      dataDir: "/unused",
      port: 4199,
      webDir: "/unused",
      t3Home: "/unused",
      t3Cli: "/unused",
    }),
  ),
);

const signIn = Context.make(PhoneSignIn.PhoneSignIn, {
  key: "the-key",
  session: Effect.succeed({
    cookieName: "t3_session",
    token: "token",
    expiresAt: DateTime.makeUnsafe("2030-01-01T00:00:00Z"),
  }),
  revoke: Effect.void,
});

const get = Effect.fnUntraced(function* (path: string, headers: Record<string, string>) {
  const { handler } = yield* Effect.acquireRelease(
    Effect.sync(() => HttpRouter.toWebHandler(layerApp, { disableLogger: true })),
    ({ dispose }) => Effect.promise(dispose),
  );
  const request = new Request(`http://${HOST}${path}`, { headers });
  return yield* Effect.promise(() => handler(request, signIn));
});

describe("access", () => {
  it.effect.each([
    { name: "a page of its own", headers: { host: HOST, origin: `http://${HOST}` }, status: 200 },
    { name: "a plain visit", headers: { host: HOST }, status: 200 },
    { name: "another site", headers: { host: HOST, origin: "http://evil.example" }, status: 403 },
    { name: "a domain pointed at this computer", headers: { host: "evil.example" }, status: 403 },
  ])("answers $name with $status", ({ headers, status }) =>
    Effect.gen(function* () {
      expect((yield* get("/", headers)).status).toBe(status);
    }),
  );

  it.effect("signs a phone in only with the key, and keeps it on this site", () =>
    Effect.gen(function* () {
      const refused = yield* get("/open?k=wrong", { host: HOST });
      expect(refused.status).toBe(403);
      expect(refused.headers.get("set-cookie")).toBeNull();

      const inside = yield* get("/open?k=the-key&to=/environment/thread", { host: HOST });
      expect(inside.headers.get("location")).toBe("/environment/thread");
      expect(inside.headers.get("set-cookie")).toMatch(/^t3_session=token;.*HttpOnly/);

      const outside = yield* get("/open?k=the-key&to=//evil.example", { host: HOST });
      expect(outside.headers.get("location")).toBe("/");
    }),
  );
});
