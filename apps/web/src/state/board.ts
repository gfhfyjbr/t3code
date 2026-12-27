import { useAtomValue } from "@effect/atom-react";
import {
  actOnBoard,
  findBoardService,
  followBoard,
  sessionThreadId,
} from "@t3tools/client-runtime/board";
import { parseThreadKey, threadKey } from "@t3tools/client-runtime/state/entities";
import { createRuntimeCommand } from "@t3tools/client-runtime/state/runtime";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { BOARD_SERVICE_PORT, type Board, type BoardUserAction } from "@t3tools/contracts/board";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Effect from "effect/Effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { isElectron } from "../env";
import { layerForCurrentOrigin } from "../environments/primary/httpLayer";
import { environmentThreadShells } from "./threads";

const boardRuntime = Atom.runtime(layerForCurrentOrigin());

/** Outside the desktop app only the board service itself serves a client that knows boards. */
const boardOrigin = () =>
  isElectron ? `http://127.0.0.1:${BOARD_SERVICE_PORT}` : window.location.origin;

export const boardPageUrl = (path: string) => `${boardOrigin()}${path}`;

const boardServiceAtom = boardRuntime
  .atom(Effect.suspend(() => findBoardService(boardOrigin())))
  .pipe(Atom.keepAlive, Atom.withLabel("web-board-service"));

const boardStreamAtom = Atom.family((key: string) =>
  boardRuntime
    .atom(() => followBoard(boardOrigin(), parseThreadKey(key).threadId))
    .pipe(Atom.withLabel(`web-board:${key}`)),
);

const sessionBoardAtom = Atom.family((key: string) => {
  const { environmentId, threadId } = parseThreadKey(key);
  return Atom.make((get): Board | null => {
    const service = get(boardServiceAtom);
    if (!AsyncResult.isSuccess(service) || service.value.environmentId !== environmentId) {
      return null;
    }
    const session = sessionThreadId(
      threadId,
      (id) =>
        get(environmentThreadShells.quietThreadShellAtom({ environmentId, threadId: id }))?.source
          .lineage,
    );
    return AsyncResult.getOrElse(
      get(boardStreamAtom(threadKey({ environmentId, threadId: session }))),
      () => null,
    );
  }).pipe(Atom.withLabel(`web-session-board:${key}`));
});

const NO_BOARD_ATOM = Atom.make<Board | null>(null);

/** The board of the session `ref` belongs to. Null where no board service answers for it. */
export function useSessionBoard(ref: ScopedThreadRef | null): Board | null {
  return useAtomValue(ref === null ? NO_BOARD_ATOM : sessionBoardAtom(threadKey(ref)));
}

export const actOnBoardCommand = createRuntimeCommand(boardRuntime, {
  label: "web:board:act",
  execute: ({
    session,
    action,
  }: {
    readonly session: ThreadId;
    readonly action: BoardUserAction;
  }) => actOnBoard(boardOrigin(), session, action),
});
