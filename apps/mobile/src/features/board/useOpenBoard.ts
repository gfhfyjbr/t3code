import { BOARD_KEY_FILE, threadBoardUrl } from "@t3tools/client-runtime/board";
import { AuthFilesystemReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { Keyboard } from "react-native";

import { useEnvironmentPreviewTunnelOff } from "../../state/entities";
import { projectEnvironment } from "../../state/projects";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { useOpenLocalPreview } from "../browser/useOpenLocalPreview";

/** Opens the thread's graph and board in the in-app browser. Null when its computer has no board. */
export function useOpenBoard(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly enabled: boolean;
}) {
  const { environmentId, threadId } = props;
  const canReadFiles = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  const tunnelOff = useEnvironmentPreviewTunnelOff(environmentId);
  const openLocalPreview = useOpenLocalPreview();
  const keyFile = useEnvironmentQuery(
    props.enabled && canReadFiles && !tunnelOff
      ? projectEnvironment.readFile({ environmentId, input: BOARD_KEY_FILE })
      : null,
  );
  const url = threadBoardUrl(keyFile.data, threadId);
  if (url === null) return null;
  return () => {
    Keyboard.dismiss();
    openLocalPreview({ environmentId, threadId }, url);
  };
}
