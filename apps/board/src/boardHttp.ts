import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  type AuthEnvironmentScope,
} from "@t3tools/contracts/auth";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { Board, BoardServiceHello, BoardUserAction } from "@t3tools/contracts/board";
import { BOARD_MARKS_PAGE_SCRIPT } from "@t3tools/shared/boardMarks";
import {
  HTML_RENDER_ESCAPE_SCRIPT,
  HTML_RENDER_FULLSCREEN_PARAM,
  injectHtmlRenderBootstrap,
} from "@t3tools/shared/htmlRender";
import * as Cache from "effect/Cache";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as HttpMiddleware from "effect/http/HttpMiddleware";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import * as AgentCalls from "./AgentCalls.ts";
import * as Boards from "./Boards.ts";
import { AgentCall, AgentReply } from "./boardTools.ts";
import { DESKTOP_PAGE_ORIGIN, sameText } from "./http.ts";
import * as PhoneSignIn from "./PhoneSignIn.ts";
import * as T3 from "./T3.ts";
import * as UserActions from "./UserActions.ts";

export const BOARD_KEY_HEADER = "x-board-key";

class NotSignedInError extends Schema.TaggedError<NotSignedInError>()("NotSignedInError", {}) {
  override get message(): string {
    return "Sign in to T3 Code first.";
  }
}

class MissingScopeError extends Schema.TaggedError<MissingScopeError>()("MissingScopeError", {
  scope: Schema.String,
}) {
  override get message(): string {
    return `This client lacks the ${this.scope} permission.`;
  }
}

/** Every other error is this service's own trouble. */
const REFUSALS: Readonly<Record<string, number>> = {
  NotSignedInError: 401,
  MissingScopeError: 403,
  BoardRefusedError: 409,
  SchemaError: 400,
  HttpServerError: 400,
};

const SessionPath = Schema.Struct({ session: ThreadId });
const NextQuery = Schema.Struct({ after: Schema.optionalKey(Schema.NumberFromString) });

const encodeHello = HttpServerResponse.schemaJson(BoardServiceHello);
const encodeBoard = HttpServerResponse.schemaJson(Board);
const encodeReply = HttpServerResponse.schemaJson(AgentReply);

const noStore = HttpServerResponse.setHeader("cache-control", "no-store");
const refusal = (status: number, message: string) =>
  HttpServerResponse.text(message, { status }).pipe(noStore);

/** Runs an agent's page in an origin of its own, away from the client's sign-in and storage. */
const PAGE_HEADERS = {
  "content-security-policy": "sandbox allow-scripts allow-forms allow-popups allow-downloads",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  // The page never changes, but the scripts around it do with an update of this service.
  "cache-control": "private, max-age=3600",
};

export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const agentCalls = yield* AgentCalls.AgentCalls;
    const boards = yield* Boards.Boards;
    const { key } = yield* PhoneSignIn.PhoneSignIn;
    const t3 = yield* T3.T3;
    const userActions = yield* UserActions.UserActions;

    // A board on screen asks twice a minute, and T3 Code need not vouch for its client each time.
    const clients = yield* Cache.makeWith(
      (credentials: string) => {
        const [cookie, authorization] = credentials.split("\n");
        return t3.identify({
          cookie: cookie || undefined,
          authorization: authorization || undefined,
        });
      },
      {
        capacity: 50,
        timeToLive: (exit) =>
          Exit.isSuccess(exit) && exit.value.authenticated ? "1 minute" : "0 millis",
      },
    );
    const requireScope = Effect.fn("board.requireScope")(function* (scope: AuthEnvironmentScope) {
      const { headers } = yield* HttpServerRequest.HttpServerRequest;
      const client = yield* Cache.get(
        clients,
        `${headers.cookie ?? ""}\n${headers.authorization ?? ""}`,
      );
      if (!client.authenticated) return yield* new NotSignedInError();
      if (!client.scopes?.includes(scope)) return yield* new MissingScopeError({ scope });
    });

    const hello = Effect.gen(function* () {
      return yield* encodeHello({ service: "t3-board", environmentId: yield* t3.environmentId });
    });

    const next = Effect.gen(function* () {
      yield* requireScope(AuthOrchestrationReadScope);
      const { session } = yield* HttpRouter.schemaPathParams(SessionPath);
      const { after = -1 } = yield* HttpServerRequest.schemaSearchParams(NextQuery);
      const board = yield* boards.next(session, after);
      return yield* Option.match(board, {
        onNone: () => Effect.succeed(HttpServerResponse.empty({ status: 204 })),
        onSome: (current) => encodeBoard(current),
      });
    });

    const act = Effect.gen(function* () {
      yield* requireScope(AuthOrchestrationOperateScope);
      const { session } = yield* HttpRouter.schemaPathParams(SessionPath);
      const action = yield* HttpServerRequest.schemaBodyJson(BoardUserAction);
      yield* userActions.run(session, action);
      return HttpServerResponse.empty({ status: 204 });
    });

    const page = Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const url = new URL(request.url, "http://localhost");
      const html = yield* boards.readPage(url.pathname);
      if (Option.isNone(html)) return refusal(404, "This card has changed or is gone.");
      const escape = url.searchParams.has(HTML_RENDER_FULLSCREEN_PARAM)
        ? HTML_RENDER_ESCAPE_SCRIPT
        : "";
      return HttpServerResponse.text(
        `${injectHtmlRenderBootstrap(html.value)}${BOARD_MARKS_PAGE_SCRIPT}${escape}`,
        { contentType: "text/html; charset=utf-8", headers: PAGE_HEADERS },
      );
    });

    const agent = Effect.gen(function* () {
      const { headers } = yield* HttpServerRequest.HttpServerRequest;
      if (!sameText(headers[BOARD_KEY_HEADER] ?? "", key)) {
        return yield* new NotSignedInError();
      }
      const call = yield* HttpServerRequest.schemaBodyJson(AgentCall);
      return yield* agentCalls.run(call).pipe(
        Effect.map((text) => ({ ok: true, text })),
        Effect.catchTags({
          BoardRefusedError: ({ message }) => Effect.succeed({ ok: false, text: message }),
          T3CommandError: ({ message }) => Effect.succeed({ ok: false, text: message }),
        }),
        Effect.flatMap(encodeReply),
      );
    });

    const answer = <E extends { readonly _tag: string; readonly message: string }, R>(
      handler: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
    ) =>
      handler.pipe(
        Effect.catch((error) => {
          const status = REFUSALS[error._tag];
          return status === undefined
            ? Effect.logError("a board request failed", error).pipe(
                Effect.as(refusal(502, error.message)),
              )
            : Effect.succeed(refusal(status, error.message));
        }),
        // The desktop app takes the Origin off its page's requests, yet the page may read only an
        // answer that names it. A single origin here is named in every answer. No list of headers
        // allows them all: the client adds tracing headers of its own.
        HttpMiddleware.cors({
          allowedOrigins: [DESKTOP_PAGE_ORIGIN],
          allowedMethods: ["GET", "POST"],
          maxAge: 600,
        }),
      );
    const compress = HttpMiddleware.compression({ algorithms: ["gzip"], minSize: 1024 });

    return HttpRouter.addAll([
      HttpRouter.route("GET", "/board/hello", answer(hello)),
      HttpRouter.route("GET", "/board/sessions/:session", compress(answer(next))),
      HttpRouter.route("POST", "/board/sessions/:session", answer(act)),
      HttpRouter.route("GET", "/board/page/:session/:page", compress(answer(page))),
      HttpRouter.route("POST", "/board/agent", answer(agent)),
      HttpRouter.route("OPTIONS", "/board/*", answer(Effect.succeed(HttpServerResponse.empty()))),
    ]);
  }),
);
