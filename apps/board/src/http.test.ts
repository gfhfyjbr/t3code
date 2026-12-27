import { describe, expect, it } from "@effect/vitest";
import type { AuthEnvironmentScope } from "@t3tools/contracts/auth";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { EMPTY_BOARD } from "@t3tools/contracts/board";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import * as AgentCalls from "./AgentCalls.ts";
import * as BoardConfig from "./BoardConfig.ts";
import * as BoardRoutes from "./boardHttp.ts";
import * as Boards from "./Boards.ts";
import * as BoardHttp from "./http.ts";
import * as PhoneSignIn from "./PhoneSignIn.ts";
import * as T3 from "./T3.ts";
import * as UserActions from "./UserActions.ts";

const HOST = "localhost:4199";

const unused = Effect.die("not used by these tests");

const SCOPES: Readonly<Record<string, ReadonlyArray<AuthEnvironmentScope>>> = {
  "t3_session=reader": ["orchestration:read"],
  "t3_session=owner": ["orchestration:read", "orchestration:operate"],
};

const services = Context.make(PhoneSignIn.PhoneSignIn, {
  key: "the-key",
  session: Effect.succeed({
    cookieName: "t3_session",
    token: "token",
    expiresAt: DateTime.makeUnsafe("2030-01-01T00:00:00Z"),
  }),
  revoke: Effect.void,
}).pipe(
  Context.add(T3.T3, {
    origin: unused,
    identify: ({ cookie = "" }) =>
      Effect.succeed({
        authenticated: cookie in SCOPES,
        auth: {
          policy: "loopback-browser",
          bootstrapMethods: [],
          sessionMethods: [],
          sessionCookieName: "t3_session",
        },
        scopes: SCOPES[cookie] ?? [],
      }),
    issueSession: () => unused,
    revokeSession: () => unused,
    environmentId: Effect.succeed(EnvironmentId.make("environment")),
    thread: () => unused,
    sessionOf: () => unused,
    send: () => unused,
  }),
  Context.add(Boards.Boards, {
    read: () => unused,
    next: () => Effect.succeedSome(EMPTY_BOARD),
    change: () => unused,
    savePage: () => unused,
    readPage: () => unused,
  }),
  Context.add(UserActions.UserActions, { run: () => Effect.void }),
  Context.add(AgentCalls.AgentCalls, { run: () => Effect.succeed("done") }),
);

const layerApp = Layer.mergeAll(
  BoardHttp.layerOwnPagesOnly,
  BoardHttp.layerOpen,
  BoardRoutes.layer,
  HttpRouter.add("GET", "/*", HttpServerResponse.text("app")),
).pipe(
  Layer.provide(Layer.succeedContext(services)),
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

const send = Effect.fnUntraced(function* (
  path: string,
  headers: Record<string, string>,
  body?: object,
  method = body === undefined ? "GET" : "POST",
) {
  const { handler } = yield* Effect.acquireRelease(
    Effect.sync(() => HttpRouter.toWebHandler(layerApp, { disableLogger: true })),
    ({ dispose }) => Effect.promise(dispose),
  );
  const request = new Request(`http://${HOST}${path}`, {
    method,
    headers: { host: HOST, "content-type": "application/json", ...headers },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const platform = yield* Layer.build(HttpServer.layerServices);
  return yield* Effect.promise(() => handler(request, Context.merge(services, platform)));
});

describe("access", () => {
  it.effect.each([
    { name: "a page of its own", path: "/", headers: { origin: `http://${HOST}` }, status: 200 },
    { name: "a plain visit", path: "/", headers: {}, status: 200 },
    { name: "another site", path: "/", headers: { origin: "http://evil.example" }, status: 403 },
    {
      name: "a domain pointed at this computer",
      path: "/",
      headers: { host: "evil.example" },
      status: 403,
    },
    {
      name: "the desktop app's page about boards",
      path: "/board/hello",
      headers: { origin: "t3code://app" },
      status: 200,
    },
    {
      name: "the desktop app's page about anything else",
      path: "/",
      headers: { origin: "t3code://app" },
      status: 403,
    },
  ])("answers $name with $status", ({ path, headers, status }) =>
    Effect.gen(function* () {
      expect((yield* send(path, headers)).status).toBe(status);
    }),
  );

  it.effect("lets the desktop app's page read answers though the app strips its Origin", () =>
    Effect.gen(function* () {
      const names = "authorization,b3,traceparent";
      const asks = { "access-control-request-headers": names };
      for (const path of ["/board/hello", "/board/sessions/x"]) {
        const permission = yield* send(path, asks, undefined, "OPTIONS");
        expect(permission.headers.get("access-control-allow-headers")).toBe(names);
        for (const { headers } of [permission, yield* send(path, {})]) {
          expect(headers.get("access-control-allow-origin")).toBe("t3code://app");
        }
      }
    }),
  );

  it.effect("signs a phone in only with the key", () =>
    Effect.gen(function* () {
      const refused = yield* send("/open?k=wrong", {});
      expect(refused.status).toBe(403);
      expect(refused.headers.get("set-cookie")).toBeNull();

      const allowed = yield* send("/open?k=the-key&t=mcp:1", {});
      expect(allowed.headers.get("location")).toBe("/environment/mcp%3A1#board");
      expect(allowed.headers.get("set-cookie")).toMatch(/^t3_session=token;.*HttpOnly/);
    }),
  );

  it.effect.each([
    { who: "a stranger", cookie: "t3_session=stranger", look: 401, act: 401 },
    { who: "a client that may only look", cookie: "t3_session=reader", look: 200, act: 403 },
    { who: "the owner", cookie: "t3_session=owner", look: 200, act: 204 },
  ])("answers $who with $look on looking at a board and $act on changing it", (client) =>
    Effect.gen(function* () {
      const { cookie, look, act } = client;
      expect((yield* send("/board/sessions/mcp:1", { cookie })).status).toBe(look);
      const change = { type: "remove", id: "c1" };
      expect((yield* send("/board/sessions/mcp:1", { cookie }, change)).status).toBe(act);
    }),
  );

  it.effect("takes agents' calls only with the key", () =>
    Effect.gen(function* () {
      const call = { thread: "mcp:1", call: { tool: "board_read", input: {} } };
      const owner = { cookie: "t3_session=owner" };
      expect((yield* send("/board/agent", owner, call)).status).toBe(401);
      expect((yield* send("/board/agent", { "x-board-key": "wrong" }, call)).status).toBe(401);
      expect((yield* send("/board/agent", { "x-board-key": "the-key" }, call)).status).toBe(200);
    }),
  );
});
