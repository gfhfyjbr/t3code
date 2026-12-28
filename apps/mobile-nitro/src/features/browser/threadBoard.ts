import { BOARD_KEY_FILE, threadBoardUrl } from "@t3tools/client-runtime/board";
import { AuthFilesystemReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { useOptionalAtomValue } from "../../state/optionalAtom.ts";
import { useEnvironmentPreviewTunnelOff } from "../../state/preview.ts";
import { projectEnvironment } from "../../state/projects.ts";
import { useEnvironmentScope } from "../../state/server.ts";

/** apps/mobile's useOpenBoard: the thread's graph and board page, null when there is no board. */
export function useThreadBoardUrl(environmentId: EnvironmentId, threadId: ThreadId) {
  const canReadFiles = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  const tunnelOff = useEnvironmentPreviewTunnelOff(environmentId);
  const keyFile = useOptionalAtomValue(
    canReadFiles && !tunnelOff
      ? projectEnvironment.readFile({ environmentId, input: BOARD_KEY_FILE })
      : null,
  );
  return threadBoardUrl(
    keyFile === null ? null : AsyncResult.getOrElse(keyFile, () => null),
    threadId,
  );
}
