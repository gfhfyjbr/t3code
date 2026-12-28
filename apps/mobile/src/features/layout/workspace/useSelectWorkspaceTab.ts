import { Keyboard } from "react-native";

import { useAdaptiveWorkspaceLayout } from "../adaptive-workspace-context";
import { useWorkspaceTabControls } from "./WorkspaceTabsContext";
import type { WorkspaceTab } from "./workspace-tabs-state";

/**
 * Opens a workspace tab, Settings included, from a tab bar, rail, toolbar or command. The tab
 * already on screen goes to the top of its list instead.
 */
export function useSelectWorkspaceTab() {
  const workspace = useWorkspaceTabControls();
  const { openWorkspaceTab } = useAdaptiveWorkspaceLayout();
  return (tab: WorkspaceTab | "settings") => {
    Keyboard.dismiss();
    openWorkspaceTab(tab);
    if (tab === "settings" || !workspace) return;
    if (!workspace.settingsOpen && workspace.isTabActive(tab)) workspace.reselect(tab);
    else workspace.dispatch({ type: "select", tab });
  };
}
