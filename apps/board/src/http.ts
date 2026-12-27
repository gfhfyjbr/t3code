import * as NodeNet from "node:net";

import * as NodeHttpServerRequest from "@effect/platform-node/NodeHttpServerRequest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Mac from "effect/crypto/Mac";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpMethod from "effect/http/HttpMethod";
import * as HttpMiddleware from "effect/http/HttpMiddleware";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerRespondable from "effect/http/HttpServerRespondable";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as HttpStaticServer from "effect/http/HttpStaticServer";

import * as BoardConfig from "./BoardConfig.ts";
import * as PhoneSignIn from "./PhoneSignIn.ts";
import * as T3 from "./T3.ts";

const plainPage = (status: number, text: string, headers: Record<string, string> = {}) =>
  HttpServerResponse.text(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{font:17px/1.5 -apple-system,system-ui,sans-serif;display:grid;place-items:center;min-height:90vh;margin:0 24px;text-align:center;color-scheme:light dark}</style><p>${text}</p>`,
    {
      status,
      contentType: "text/html; charset=utf-8",
      headers: { ...headers, "cache-control": "no-store" },
    },
  );

const t3NotRunning = () =>
  plainPage(503, "T3 Code is not running on this computer. This page tries again by itself.", {
    refresh: "3",
  });

export const sameText = (left: string, right: string) => {
  const encoder = new TextEncoder();
  return Mac.timingSafeEqual(encoder.encode(left), encoder.encode(right));
};

/** The desktop app's page. It asks this service for boards only, and T3 Code for the rest. */
export const DESKTOP_PAGE_ORIGINS = ["t3code://app", "t3code-dev://app"];

/**
 * Only our own pages may call this service. Checking Host as well stops a site that points its own
 * domain at 127.0.0.1. The iPhone app's tunnel already turns its stand-in host into `localhost`.
 */
export const layerOwnPagesOnly = Layer.unwrap(
  Effect.gen(function* () {
    const { port } = yield* BoardConfig.BoardConfig;
    const hosts = new Set([`localhost:${port}`, `127.0.0.1:${port}`]);
    return HttpRouter.middleware(
      (httpEffect) =>
        Effect.flatMap(HttpServerRequest.HttpServerRequest, (request) => {
          const { host = "", origin } = request.headers;
          const { pathname } = new URL(request.url, "http://localhost");
          const allowed =
            hosts.has(host) &&
            (origin === undefined ||
              origin === `http://${host}` ||
              (DESKTOP_PAGE_ORIGINS.includes(origin) && pathname.startsWith("/board/")));
          return allowed
            ? httpEffect
            : Effect.succeed(HttpServerResponse.text("Forbidden", { status: 403 }));
        }),
      { global: true },
    );
  }),
);

/** `/open?k=<key>` signs a phone in and shows the app; `t=<thread>` opens that thread's board. */
export const layerOpen = HttpRouter.add(
  "GET",
  "/open",
  Effect.gen(function* () {
    const signIn = yield* PhoneSignIn.PhoneSignIn;
    const t3 = yield* T3.T3;
    const request = yield* HttpServerRequest.HttpServerRequest;
    const query = new URL(request.url, "http://localhost").searchParams;
    if (!sameText(query.get("k") ?? "", signIn.key)) {
      return plainPage(403, "This link is out of date. Ask for a new one.");
    }
    const session = yield* signIn.session;
    const thread = query.get("t");
    const page =
      thread === null
        ? "/"
        : `/${encodeURIComponent(yield* t3.environmentId)}/${encodeURIComponent(thread)}#board`;
    return yield* HttpServerResponse.redirect(page).pipe(
      HttpServerResponse.setCookie(session.cookieName, session.token, {
        path: "/",
        httpOnly: true,
        sameSite: "lax",
        expires: DateTime.toDate(session.expiresAt),
      }),
      Effect.map(HttpServerResponse.setHeader("cache-control", "no-store")),
      Effect.map(HttpServerResponse.setHeader("referrer-policy", "no-referrer")),
    );
  }).pipe(
    Effect.catchTags({ T3NotRunningError: () => Effect.succeed(t3NotRunning()) }),
    Effect.tapError((error) => Effect.logError("could not sign the phone in", error)),
    Effect.orElseSucceed(() => plainPage(500, "Could not sign in. The service log says why.")),
  ),
);

const HOP_BY_HOP_HEADERS = [
  "connection",
  "keep-alive",
  "transfer-encoding",
  "upgrade",
  "te",
  "trailer",
];

const withoutHopByHop = (headers: Readonly<Record<string, string | undefined>>) =>
  Object.fromEntries(
    Object.entries(headers).filter(
      (entry): entry is [string, string] =>
        entry[1] !== undefined && !HOP_BY_HOP_HEADERS.includes(entry[0]),
    ),
  );

const passRequest = Effect.fn("board.passRequest")(function* (
  request: HttpServerRequest.HttpServerRequest,
  url: URL,
) {
  const { method } = request;
  if (!HttpMethod.isHttpMethod(method)) {
    return HttpServerResponse.text("Method Not Allowed", { status: 405 });
  }
  const httpClient = HttpClient.withScope(yield* HttpClient.HttpClient);
  const headers = withoutHopByHop(request.headers);
  const upstream = yield* httpClient.execute(
    HttpClientRequest.make(method)(url).pipe(
      HttpClientRequest.setHeaders(headers),
      HttpMethod.hasBody(method)
        ? HttpClientRequest.bodyStream(request.stream, {
            contentType: headers["content-type"],
            contentLength: Number(headers["content-length"]) || undefined,
          })
        : (self) => self,
    ),
  );
  const response = HttpServerResponse.fromClientResponse(upstream);
  return HOP_BY_HOP_HEADERS.reduce(
    (current, name) => HttpServerResponse.removeHeader(current, name),
    response,
  );
});

/** Byte for byte, so compression, pings and close codes stay between the browser and T3. */
const passUpgrade = (request: HttpServerRequest.HttpServerRequest, url: URL) =>
  Effect.callback<HttpServerResponse.HttpServerResponse>((resume) => {
    const incoming = NodeHttpServerRequest.toIncomingMessage(request);
    const client = incoming.socket;
    const headers = incoming.rawHeaders.flatMap((name, index, all) =>
      index % 2 === 0 ? [`${name}: ${all[index + 1]}`] : [],
    );
    const server = NodeNet.connect(Number(url.port || 80), url.hostname, () => {
      server.write(
        `${[`GET ${url.pathname}${url.search} HTTP/1.1`, ...headers].join("\r\n")}\r\n\r\n`,
        "latin1",
      );
      server.pipe(client);
      client.pipe(server);
    });
    // `destroySoon` still delivers what is buffered, such as the close code or a refusal.
    server.on("error", () => client.destroy()).on("close", () => client.destroySoon());
    client.on("error", () => server.destroy());
    client.once("close", () => {
      server.destroy();
      resume(Effect.succeed(HttpServerResponse.empty()));
    });
    return Effect.sync(() => server.destroy());
  });

const passToT3 = Effect.gen(function* () {
  const t3 = yield* T3.T3;
  const request = yield* HttpServerRequest.HttpServerRequest;
  const asked = new URL(request.url, "http://localhost");
  const url = new URL(yield* t3.origin);
  url.pathname = asked.pathname;
  url.search = asked.search;
  return yield* request.headers.upgrade === undefined
    ? passRequest(request, url)
    : passUpgrade(request, url);
}).pipe(
  Effect.catchTags({
    T3NotRunningError: () => Effect.succeed(t3NotRunning()),
    HttpClientError: (error) =>
      Effect.logWarning("T3 Code did not answer", error).pipe(Effect.as(t3NotRunning())),
  }),
);

/** The paths the web client asks its T3 server for. */
export const layerT3Routes = HttpRouter.addAll(
  ["/api/*", "/ws", "/oauth/*", "/.well-known/*"].map((path) =>
    HttpRouter.route("*", path as `/${string}`, passToT3),
  ),
);

/** The app can approve agents in one click, so no other page may frame it. */
const APP_PAGE_HEADERS = {
  "content-security-policy": "frame-ancestors 'none'",
  "x-frame-options": "DENY",
};

export const layerWebClient = Layer.unwrap(
  Effect.gen(function* () {
    const { webDir } = yield* BoardConfig.BoardConfig;
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const compress = HttpMiddleware.compression({
      algorithms: ["br", "gzip"],
      levels: { br: 4, gzip: 6 },
      minSize: 1024,
    });
    // Built file names carry a hash of their contents; every other file can change in place.
    const assets = yield* HttpStaticServer.make({
      root: path.join(webDir, "assets"),
      cacheControl: "public, max-age=31536000, immutable",
    });
    const pages = yield* HttpStaticServer.make({
      root: webDir,
      spa: true,
      cacheControl: "no-cache",
    });
    const missing = Effect.gen(function* () {
      return (yield* fileSystem.exists(path.join(webDir, "index.html")))
        ? HttpServerResponse.text("Not Found", { status: 404 })
        : plainPage(503, "The app is being built. This page opens it when it is ready.", {
            refresh: "3",
          });
    }).pipe(Effect.orElseSucceed(() => HttpServerResponse.text("Not Found", { status: 404 })));
    const page = pages.pipe(
      Effect.map((response) =>
        response.headers["content-type"]?.startsWith("text/html")
          ? HttpServerResponse.setHeaders(response, APP_PAGE_HEADERS)
          : response,
      ),
      Effect.catch((error) =>
        error.reason._tag === "RouteNotFound" ? missing : HttpServerRespondable.toResponse(error),
      ),
    );
    const asset = assets.pipe(Effect.catch(HttpServerRespondable.toResponse));
    return HttpRouter.addAll([
      HttpRouter.prefixRoute(HttpRouter.route("GET", "/*", compress(asset)), "/assets"),
      HttpRouter.route("GET", "/*", compress(page)),
    ]);
  }),
);
