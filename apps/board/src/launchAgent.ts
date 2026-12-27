import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as BoardConfig from "./BoardConfig.ts";

const LABEL = "local.t3-board";

export class LaunchAgentError extends Schema.TaggedError<LaunchAgentError>()("LaunchAgentError", {
  step: Schema.String,
  exitCode: Schema.Int,
}) {
  override get message(): string {
    return `macOS refused to ${this.step} the board service (launchctl exited with ${this.exitCode}).`;
  }
}

export class UnsupportedPlatformError extends Schema.TaggedError<UnsupportedPlatformError>()(
  "UnsupportedPlatformError",
  { platform: Schema.String },
) {
  override get message(): string {
    return "The board service installs on macOS only. Elsewhere, run `serve` yourself.";
  }
}

const xml = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

const launchAgent = Effect.gen(function* () {
  const platform = yield* HostProcess.Platform;
  if (platform !== "darwin") return yield* new UnsupportedPlatformError({ platform });
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const { dataDir } = yield* BoardConfig.BoardConfig;
  const home = yield* HostProcess.HomeDirectory;
  const domain = `gui/${yield* HostProcess.UserId}`;
  return {
    home,
    programPath: path.join(dataDir, "app", "board.mjs"),
    logPath: path.join(dataDir, "service.log"),
    plistPath: path.join(home, "Library", "LaunchAgents", `${LABEL}.plist`),
    domain,
    launchctl: (...args: ReadonlyArray<string>) =>
      spawner.exitCode(
        ChildProcess.make("launchctl", args, {
          stdin: "ignore",
          stdout: "ignore",
          stderr: "ignore",
        }),
      ),
  };
});

/** Homebrew replaces the versioned folder behind `process.execPath` on every update; PATH's `node` stays. */
const stableNode = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const environment = yield* HostProcess.Environment;
  for (const directory of (environment.PATH ?? "").split(":")) {
    const candidate = path.join(directory, "node");
    if (path.isAbsolute(directory) && (yield* fileSystem.exists(candidate))) return candidate;
  }
  return yield* HostProcess.ExecutablePath;
});

/** Installs a copy of `bundlePath`, so edits and branch switches in the checkout never reach the running service. */
export const install = Effect.fn("launchAgent.install")(function* (bundlePath: string) {
  const agent = yield* launchAgent;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* BoardConfig.BoardConfig;
  yield* fileSystem.makeDirectory(path.dirname(agent.programPath), { recursive: true });
  yield* fileSystem.copyFile(bundlePath, agent.programPath);
  const program = [
    yield* stableNode,
    agent.programPath,
    "serve",
    "--data-dir",
    config.dataDir,
    "--port",
    String(config.port),
    "--web-dir",
    config.webDir,
    "--t3-home",
    config.t3Home,
    "--t3-cli",
    config.t3Cli,
  ];
  yield* fileSystem.makeDirectory(path.dirname(agent.plistPath), { recursive: true });
  yield* fileSystem.writeFileString(
    agent.plistPath,
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${program.map((argument) => `    <string>${xml(argument)}</string>`).join("\n")}
  </array>
  <key>WorkingDirectory</key>
  <string>${xml(agent.home)}</string>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>5</integer>
  <key>ProcessType</key>
  <string>Interactive</string>
  <key>StandardOutPath</key>
  <string>${xml(agent.logPath)}</string>
  <key>StandardErrorPath</key>
  <string>${xml(agent.logPath)}</string>
</dict>
</plist>
`,
  );
  // Stopping an agent that is not loaded fails, and so does enabling one that was never disabled.
  yield* agent.launchctl("bootout", "--wait", `${agent.domain}/${LABEL}`);
  yield* agent.launchctl("enable", `${agent.domain}/${LABEL}`);
  const exitCode = yield* agent.launchctl("bootstrap", agent.domain, agent.plistPath);
  if (exitCode !== 0) return yield* new LaunchAgentError({ step: "start", exitCode });
});

export const uninstall = Effect.fn("launchAgent.uninstall")(function* () {
  const agent = yield* launchAgent;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* agent.launchctl("bootout", "--wait", `${agent.domain}/${LABEL}`);
  yield* fileSystem.remove(agent.plistPath, { force: true });
  yield* fileSystem.remove(path.dirname(agent.programPath), { recursive: true, force: true });
});
