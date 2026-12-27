import { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as McpProtocol from "effect/ai/McpProtocol";
// oxlint-disable-next-line t3code/no-raw-mcp-registration -- this is a server of its own, not T3 Code's /mcp
import * as McpServer from "effect/ai/McpServer";
import * as Base64 from "effect/encoding/Base64";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import * as BoardConfig from "./BoardConfig.ts";
import { BOARD_KEY_HEADER } from "./boardHttp.ts";
import { AgentCall, AgentReply, BoardToolError, BoardToolkit } from "./boardTools.ts";

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

const IMAGE_TYPES: Readonly<Record<string, string>> = {
  ".avif": "image/avif",
  ".gif": "image/gif",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
};

const fail = (message: string) => Effect.fail(new BoardToolError({ message }));

const imageUrl = Effect.fn("mcp.imageUrl")(function* (file: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const type = IMAGE_TYPES[path.extname(file).toLowerCase()];
  if (type === undefined) return yield* fail(`${file} is not an image a page can show.`);
  const bytes = yield* fileSystem
    .readFile(file)
    .pipe(Effect.catch(() => fail(`${file} could not be read.`)));
  if (bytes.length > MAX_IMAGE_BYTES) return yield* fail(`${file} is larger than 10 MB.`);
  return `data:${type};base64,${Base64.encode(bytes)}`;
});

const LOCAL_IMAGE = /(<img\b[^>]*?\ssrc=)(["'])(?:file:\/\/)?(\/(?!\/)[^"']+)\2/gi;

type PutInput = Extract<AgentCall["call"], { readonly tool: "board_put" }>["input"];

const withFile = Effect.fn("mcp.withFile")(function* (
  input: PutInput,
): Effect.fn.Return<PutInput, BoardToolError, FileSystem.FileSystem | Path.Path> {
  const { path: file, ...rest } = input;
  if (file === undefined) return rest;
  if ([rest.html, rest.svg, rest.markdown].some((body) => body !== undefined)) {
    return yield* fail("Pass exactly one of html, svg, markdown or path.");
  }
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if (!path.isAbsolute(file)) return yield* fail("`path` must be absolute.");
  const extension = path.extname(file).toLowerCase();
  const kinds: Readonly<Record<string, "html" | "svg" | "markdown">> = {
    ".htm": "html",
    ".html": "html",
    ".md": "markdown",
    ".svg": "svg",
  };
  const kind = kinds[extension];
  if (kind !== undefined) {
    const contents = yield* fileSystem
      .readFileString(file)
      .pipe(Effect.catch(() => fail(`${file} could not be read.`)));
    return { ...rest, [kind]: contents };
  }
  const picture = `<img src="${yield* imageUrl(file)}" alt="" style="display:block;width:100%">`;
  return { ...rest, html: picture };
});

/** A page on the board has no access to this computer's files, so its pictures travel inside it. */
const withImages = Effect.fn("mcp.withImages")(function* (input: PutInput) {
  if (input.html === undefined) return input;
  const files = new Set(Array.from(input.html.matchAll(LOCAL_IMAGE), (match) => match[3]!));
  const urls = new Map<string, string>();
  for (const file of files) urls.set(file, yield* imageUrl(decodeURI(file)));
  const html = input.html.replace(
    LOCAL_IMAGE,
    (_, tag: string, quote: string, file: string) => `${tag}${quote}${urls.get(file)!}${quote}`,
  );
  return { ...input, html };
});

const layerHandlers = BoardToolkit.toLayer(
  Effect.gen(function* () {
    const config = yield* BoardConfig.BoardConfig;
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const httpClient = yield* HttpClient.HttpClient;
    const environment = yield* HostProcess.Environment;

    const ask = Effect.fn("mcp.ask")(
      function* (call: AgentCall["call"]) {
        const thread = environment.T3CODE_THREAD_ID;
        if (thread === undefined) {
          return yield* fail("The board is there only for agents that T3 Code runs.");
        }
        const key = yield* fileSystem.readFileString(path.join(config.dataDir, "key"));
        const url = `http://127.0.0.1:${config.port}/board/agent`;
        const request = yield* HttpClientRequest.post(url).pipe(
          HttpClientRequest.setHeader(BOARD_KEY_HEADER, key.trim()),
          HttpClientRequest.schemaBodyJson(AgentCall)({ thread: ThreadId.make(thread), call }),
        );
        const reply = yield* httpClient
          .execute(request)
          .pipe(
            Effect.flatMap(HttpClientResponse.filterStatusOk),
            Effect.flatMap(HttpClientResponse.schemaBodyJson(AgentReply)),
          );
        return reply.ok ? reply.text : yield* fail(reply.text);
      },
      Effect.catchTags({
        PlatformError: () => fail("The board service is not installed on this computer."),
        HttpClientError: () => fail("The board service does not answer. Go on without the board."),
        HttpBodyError: () => fail("The board could not take this."),
        SchemaError: () => fail("The board service answered with something unexpected."),
      }),
    );

    return {
      board_read: (input) => ask({ tool: "board_read", input }),
      board_put: (input) =>
        withFile(input).pipe(
          Effect.flatMap(withImages),
          Effect.flatMap((put) => ask({ tool: "board_put", input: put })),
          Effect.provideService(FileSystem.FileSystem, fileSystem),
          Effect.provideService(Path.Path, path),
        ),
      board_draw: (input) => ask({ tool: "board_draw", input }),
      board_ask: (input) => ask({ tool: "board_ask", input }),
      board_task: (input) => ask({ tool: "board_task", input }),
      board_remove: (input) => ask({ tool: "board_remove", input }),
    };
  }),
);

/** The agents' tools. T3 Code starts one of these for each thread and names the thread to it. */
export const layer = McpServer.layerStdio({
  name: "board",
  version: "1.0.0",
  instructions:
    "The board is a canvas the user looks at to see where the work stands: reports, drawings, questions and tasks from every agent of this session. Put a card on it when you have something worth seeing.",
  protocols: [
    McpProtocol.v2025_11_25,
    McpProtocol.v2025_06_18,
    McpProtocol.v2025_03_26,
    McpProtocol.v2024_11_05,
  ],
  // oxlint-disable-next-line t3code/no-raw-mcp-registration -- this is a server of its own, not T3 Code's /mcp
  registrations: McpServer.toolkit(BoardToolkit).pipe(Layer.provide(layerHandlers)),
  onStdinEnd: "interrupt",
});
