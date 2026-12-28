#!/usr/bin/env node
// oxlint-disable-next-line effecttsgo/node-builtin-import -- NodeHttpServer wraps a raw Node server.
import * as NodeHttp from "node:http";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpClient from "@effect/platform-node/NodeHttpClient";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { BOARD_SERVICE_FOLDER, boardPhoneLink } from "@t3tools/contracts/board";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as HttpRouter from "effect/http/HttpRouter";

import * as AgentCalls from "./AgentCalls.ts";
import * as BoardConfig from "./BoardConfig.ts";
import * as BoardRoutes from "./boardHttp.ts";
import * as Boards from "./Boards.ts";
import * as FreeTasks from "./FreeTasks.ts";
import * as BoardHttp from "./http.ts";
import * as LaunchAgent from "./launchAgent.ts";
import * as Mcp from "./mcp.ts";
import * as PhoneSignIn from "./PhoneSignIn.ts";
import * as T3 from "./T3.ts";
import * as UserActions from "./UserActions.ts";

const flags = {
  dataDir: Flag.String("data-dir").pipe(
    Flag.withDescription("Where boards, the key and the log live. Default: ~/.t3-board"),
    Flag.optional,
  ),
  port: Flag.Int("port").pipe(Flag.withDefault(BoardConfig.DEFAULT_PORT)),
  webDir: Flag.String("web-dir").pipe(
    Flag.withDescription("The web client's build. Default: apps/web/dist in this checkout"),
    Flag.optional,
  ),
  t3Home: Flag.String("t3-home").pipe(
    Flag.withDescription("T3 Code's data folder. Default: ~/.t3"),
    Flag.optional,
  ),
  t3Cli: Flag.String("t3-cli").pipe(
    Flag.withDescription("The t3 command. Default: bin/t3 in T3 Code's data folder"),
    Flag.optional,
  ),
};

const layerConfig = (input: Command.Command.Config.Infer<typeof flags>) =>
  Layer.effect(
    BoardConfig.BoardConfig,
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const home = yield* HostProcess.HomeDirectory;
      const here = yield* path.fromFileUrl(new URL(".", import.meta.url));
      const pathOr = (value: Option.Option<string>, fallback: string) =>
        path.resolve(Option.getOrElse(value, () => fallback));
      const t3Home = pathOr(input.t3Home, path.join(home, ".t3"));
      return BoardConfig.BoardConfig.of({
        dataDir: pathOr(input.dataDir, path.join(home, BOARD_SERVICE_FOLDER)),
        port: input.port,
        webDir: pathOr(input.webDir, path.join(here, "../../web/dist")),
        t3Home,
        t3Cli: pathOr(input.t3Cli, path.join(t3Home, "bin", "t3")),
      });
    }),
  );

const layerServices = PhoneSignIn.layer.pipe(
  Layer.provideMerge(T3.layer),
  Layer.provideMerge(NodeHttpClient.layerNodeHttp),
  Layer.provideMerge(NodeCrypto.layer),
);

const layerBoards = Layer.mergeAll(AgentCalls.layer, UserActions.layer).pipe(
  Layer.provideMerge(FreeTasks.layer),
  Layer.provideMerge(Boards.layer),
);

const layerServer = Layer.unwrap(
  Effect.gen(function* () {
    const { port } = yield* BoardConfig.BoardConfig;
    const layerRoutes = Layer.mergeAll(
      BoardHttp.layerOwnPagesOnly,
      BoardHttp.layerOpen,
      BoardRoutes.layer,
      BoardHttp.layerT3Routes,
      BoardHttp.layerWebClient,
    );
    // The request log would keep the key from the phone link.
    return HttpRouter.serve(layerRoutes, { disableLogger: true }).pipe(
      Layer.provide(
        NodeHttpServer.layer(() => NodeHttp.createServer(), { host: "127.0.0.1", port }),
      ),
    );
  }),
);

const serve = Command.make("serve", flags).pipe(
  Command.withDescription("Run the board service in this terminal."),
  Command.withHandler((input) =>
    Layer.launch(
      layerServer.pipe(
        Layer.provide(layerBoards),
        Layer.provide(layerServices),
        Layer.provide(layerConfig(input)),
      ),
    ),
  ),
);

const mcp = Command.make("mcp", flags).pipe(
  Command.withDescription("The agents' board tools, over standard input. T3 Code starts this."),
  Command.withHandler((input) =>
    Layer.launch(
      Mcp.layer.pipe(
        Layer.provide(NodeHttpClient.layerNodeHttp),
        Layer.provide(layerConfig(input)),
      ),
    ),
  ),
);

const phoneLink = Effect.gen(function* () {
  const { port } = yield* BoardConfig.BoardConfig;
  const { key } = yield* PhoneSignIn.PhoneSignIn;
  return boardPhoneLink({ port, key });
});

const install = Command.make("install", flags).pipe(
  Command.withDescription("Install the service, or replace it with this build, and start it."),
  Command.withHandler((input) =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      yield* LaunchAgent.install(yield* path.fromFileUrl(new URL(import.meta.url)));
      yield* Console.log(`Installed. Open on the phone: ${yield* phoneLink}`);
    }).pipe(Effect.provide(layerServices.pipe(Layer.provideMerge(layerConfig(input))))),
  ),
);

const uninstall = Command.make("uninstall", {
  ...flags,
  withBoards: Flag.Boolean("with-boards").pipe(
    Flag.withDescription("Also delete every board and the key."),
    Flag.withDefault(false),
  ),
}).pipe(
  Command.withDescription("Stop the service, remove it and sign its phones out."),
  Command.withHandler((input) =>
    Effect.gen(function* () {
      yield* LaunchAgent.uninstall();
      const signIn = yield* PhoneSignIn.PhoneSignIn;
      yield* signIn.revoke.pipe(
        Effect.catch((error) =>
          Console.error(`The phone stays signed in to T3 Code: ${error.message}`),
        ),
      );
      if (!input.withBoards) return;
      const fileSystem = yield* FileSystem.FileSystem;
      const { dataDir } = yield* BoardConfig.BoardConfig;
      yield* fileSystem.remove(dataDir, { recursive: true, force: true });
    }).pipe(Effect.provide(layerServices.pipe(Layer.provideMerge(layerConfig(input))))),
  ),
);

const link = Command.make("link", flags).pipe(
  Command.withDescription("Print the link that opens this client on the phone."),
  Command.withHandler((input) =>
    phoneLink.pipe(
      Effect.flatMap(Console.log),
      Effect.provide(layerServices.pipe(Layer.provideMerge(layerConfig(input)))),
    ),
  ),
);

const command = Command.make("board").pipe(
  Command.withDescription(
    "The board service: agents' boards, and our own web client on the phone.",
  ),
  Command.withSubcommands([serve, install, uninstall, link, mcp]),
);

if (import.meta.main) {
  Command.run(command, { version: "0.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
