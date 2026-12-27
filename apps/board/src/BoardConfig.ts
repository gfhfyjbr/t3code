import * as Context from "effect/Context";

export const DEFAULT_PORT = 4199;

export class BoardConfig extends Context.Service<
  BoardConfig,
  {
    /** Boards, the key and the sign-in for the phone. */
    readonly dataDir: string;
    readonly port: number;
    /** The web client this service hands to the phone. */
    readonly webDir: string;
    readonly t3Home: string;
    readonly t3Cli: string;
  }
>()("@t3tools/board/BoardConfig") {}
