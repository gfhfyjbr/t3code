import { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as McpProtocol from "effect/ai/McpProtocol";
// oxlint-disable-next-line t3code/no-raw-mcp-registration -- this is a server of its own, not T3 Code's /mcp
import * as McpServer from "effect/ai/McpServer";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import * as BoardConfig from "./BoardConfig.ts";
import { BOARD_KEY_HEADER } from "./boardHttp.ts";
import {
  AgentCall,
  AgentReply,
  BoardToolkit,
  MAX_PAGE_LENGTH,
  type BoardToolError,
} from "./boardTools.ts";
import { callingThread } from "./callingThread.ts";
import * as PageFiles from "./pageFiles.ts";
import { usesTheme } from "./pageTheme.ts";

type PutInput = Extract<AgentCall["call"], { readonly tool: "board_put" }>["input"];

/** What a page made for a browser counts on, which the frame around it sets differently. */
const BROWSER_DEFAULTS =
  "<style>:root{color-scheme:light}html{padding:0;background:Canvas;color:CanvasText;font-size:medium;line-height:normal}body{margin:8px}</style>";

const asInBrowser = (page: string) => {
  if (usesTheme(page)) return page;
  const opening =
    /<head\b[^>]*>/i.exec(page) ?? /<html\b[^>]*>/i.exec(page) ?? /^\s*<!doctype[^>]*>/i.exec(page);
  const start = opening === null ? 0 : opening.index + opening[0].length;
  return `${page.slice(0, start)}${BROWSER_DEFAULTS}${page.slice(start)}`;
};

const pack = Effect.fn("mcp.pack")(function* (html: string, directory: string | null) {
  const page = yield* PageFiles.embedFiles(html, directory);
  return page.length > MAX_PAGE_LENGTH
    ? yield* PageFiles.fail("The page and its files are too large for the board.")
    : page;
});

/** Reads what `path` names, and packs the files a page needs into it. */
const withFiles = Effect.fn("mcp.withFiles")(function* (
  input: PutInput,
): Effect.fn.Return<PutInput, BoardToolError, FileSystem.FileSystem | Path.Path> {
  const { path: file, ...rest } = input;
  if (file === undefined) {
    return rest.html === undefined ? rest : { ...rest, html: yield* pack(rest.html, null) };
  }
  if ([rest.html, rest.svg, rest.markdown].some((body) => body !== undefined)) {
    return yield* PageFiles.fail("Pass exactly one of html, svg, markdown or path.");
  }
  const path = yield* Path.Path;
  if (!path.isAbsolute(file)) return yield* PageFiles.fail("`path` must be absolute.");
  switch (path.extname(file).toLowerCase()) {
    case ".htm":
    case ".html": {
      const page = yield* pack(yield* PageFiles.readText(file), path.dirname(file));
      return { ...rest, html: asInBrowser(page) };
    }
    case ".svg":
      return { ...rest, svg: yield* PageFiles.readText(file) };
    case ".md":
      return { ...rest, markdown: yield* PageFiles.readText(file) };
    default: {
      const url = yield* PageFiles.dataUrl(file);
      return { ...rest, html: `<img src="${url}" alt="" style="display:block;width:100%">` };
    }
  }
});

const layerHandlers = BoardToolkit.toLayer(
  Effect.gen(function* () {
    const config = yield* BoardConfig.BoardConfig;
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const httpClient = yield* HttpClient.HttpClient;
    const environment = yield* HostProcess.Environment;

    const ask = Effect.fn("mcp.ask")(
      function* (call: AgentCall["call"], said: object = call.input) {
        const parent = environment.T3CODE_THREAD_ID;
        if (parent === undefined) {
          return yield* PageFiles.fail("The board is there only for agents that T3 Code runs.");
        }
        const thread = yield* callingThread(ThreadId.make(parent), call.tool, said).pipe(
          Effect.provideService(BoardConfig.BoardConfig, config),
          Effect.provideService(Path.Path, path),
        );
        const key = yield* fileSystem.readFileString(path.join(config.dataDir, "key"));
        const url = `http://127.0.0.1:${config.port}/board/agent`;
        const request = yield* HttpClientRequest.post(url).pipe(
          HttpClientRequest.setHeader(BOARD_KEY_HEADER, key.trim()),
          HttpClientRequest.schemaBodyJson(AgentCall)({ thread, call }),
        );
        const reply = yield* httpClient
          .execute(request)
          .pipe(
            Effect.flatMap(HttpClientResponse.filterStatusOk),
            Effect.flatMap(HttpClientResponse.schemaBodyJson(AgentReply)),
          );
        return reply.ok ? reply.text : yield* PageFiles.fail(reply.text);
      },
      Effect.catchTags({
        PlatformError: () => PageFiles.fail("The board service is not installed on this computer."),
        HttpClientError: () =>
          PageFiles.fail("The board service does not answer. Go on without the board."),
        HttpBodyError: () => PageFiles.fail("The board could not take this."),
        SchemaError: () => PageFiles.fail("The board service answered with something unexpected."),
      }),
    );

    return {
      board_read: (input) => ask({ tool: "board_read", input }),
      board_put: (input) =>
        withFiles(input).pipe(
          Effect.flatMap((put) => ask({ tool: "board_put", input: put }, input)),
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
