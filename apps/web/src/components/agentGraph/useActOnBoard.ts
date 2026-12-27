import { BoardActionError } from "@t3tools/client-runtime/board";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { BoardUserAction } from "@t3tools/contracts/board";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";

import { actOnBoardCommand } from "../../state/board";
import { useAtomCommand } from "../../state/use-atom-command";
import { toastManager } from "../ui/toast";

const isBoardActionError = Schema.is(BoardActionError);

export type ActOnBoard = (action: BoardUserAction) => Promise<boolean>;

/** Does something on the session's board. Resolves to whether it worked, and says so if not. */
export function useActOnBoard(session: ThreadId): ActOnBoard {
  const gt = useGT();
  const act = useAtomCommand(actOnBoardCommand);
  return async (action) => {
    const result = await act({ session, action });
    if (result._tag === "Success") return true;
    const error = Option.getOrUndefined(Cause.findErrorOption(result.cause));
    toastManager.add({
      type: "error",
      title: gt`The board did not change`,
      description: isBoardActionError(error)
        ? error.message
        : gt`The board service does not answer. Try again in a moment.`,
    });
    return false;
  };
}
