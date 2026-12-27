import { useAtomValue } from "@effect/atom-react";
import {
  ASSISTANT_CITATION_MAX_TEXT_LENGTH,
  type AssistantCitation,
} from "@t3tools/contracts/assistantCitations";
import { MessageId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useMessages } from "gt-react";
import { use, useEffect, useEffectEvent } from "react";
import { contextMenuSourceOf } from "~/contextMenuSource";
import { dismissContextMenu } from "~/contextMenuFallback";
import { openCustomContextMenu } from "~/customContextMenuStore";
import {
  resolveShortcutCommand,
  shortcutLabelForCommand,
  type ShortcutMatchContext,
} from "~/keybindings";
import {
  captureAssistantTextSelection,
  type AssistantCitationSourceAnchor,
} from "~/lib/assistantTextSelection";
import { isEditableFocused } from "~/lib/editableFocus";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { primaryServerKeybindingsAtom } from "~/state/server";
import {
  buildAssistantContextMenuEntries,
  captureContextMenuEditTarget,
} from "../customContextMenu.logic";
import { usePortalContainer } from "../ui/portal-container";
import { HiddenThreadContext } from "./backgroundThread";

export function AssistantSelectionToolbar({
  viewport,
  isWorking: _isWorking,
  threadRef,
  onCite,
  getShortcutContext,
  onAskInSideChat,
  readFromHere,
}: {
  viewport: HTMLElement | null;
  isWorking: boolean;
  threadRef: ScopedThreadRef;
  onCite?: (citation: AssistantCitation, sourceAnchor: AssistantCitationSourceAnchor) => boolean;
  getShortcutContext?: ((target?: EventTarget | null) => ShortcutMatchContext) | undefined;
  /** Starts a side chat whose unsent draft cites the selection; false keeps the selection. */
  onAskInSideChat?: (citation: AssistantCitation) => boolean;
  /** Reads a reply aloud from the start of the selection. */
  readFromHere?: {
    readonly canRead: (messageId: MessageId) => boolean;
    readonly read: (messageId: MessageId, node: Node, offset: number) => void;
  };
}) {
  const hiddenThread = use(HiddenThreadContext);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const resolveMessages = useMessages();
  const view = useOwnerWindow();
  const portalContainer = usePortalContainer();

  const captureCurrentCitation = () => {
    if (!viewport) return null;
    const captured = captureAssistantTextSelection(viewport, view.getSelection());
    const rawMessageId = captured?.source.dataset.assistantCitationSource;
    if (!captured || !rawMessageId) return null;
    const messageId = MessageId.make(rawMessageId);
    const citation: AssistantCitation = {
      version: 1,
      ...threadRef,
      messageId,
      ...captured.selector,
    };
    const sourceAnchor: AssistantCitationSourceAnchor = {
      source: captured.source,
      range: captured.range,
      viewport,
    };
    return {
      citation,
      sourceAnchor,
      tooLong: citation.text.length > ASSISTANT_CITATION_MAX_TEXT_LENGTH,
    };
  };

  const handleKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (!onCite || event.isComposing || event.defaultPrevented) return;
    const context = getShortcutContext?.(event.target) ?? {
      editableFocus: isEditableFocused(event.target),
    };
    if (resolveShortcutCommand(event, keybindings, { context }) !== "chat.citeSelection") {
      return;
    }
    const captured = captureCurrentCitation();
    if (!captured || captured.tooLong) return;
    event.preventDefault();
    event.stopPropagation();
    if (onCite(captured.citation, captured.sourceAnchor)) {
      view.getSelection()?.removeAllRanges();
    }
  });

  const handleContextMenu = useEffectEvent((event: MouseEvent) => {
    if (event.defaultPrevented || !viewport) return;
    event.preventDefault();
    event.stopPropagation();

    const targetNode = event.target instanceof Node ? event.target : null;
    const targetElement =
      targetNode === null
        ? null
        : targetNode.nodeType === Node.ELEMENT_NODE
          ? (targetNode as Element)
          : targetNode.parentElement;

    const captured = captureCurrentCitation();
    const insideAssistantMessage =
      targetElement?.closest<HTMLElement>("[data-assistant-citation-source]") !== null;
    const editTarget = captureContextMenuEditTarget(event.target, view);
    const showAssistantActions =
      (captured !== null || insideAssistantMessage) &&
      Boolean(
        onCite ||
        onAskInSideChat ||
        (captured && readFromHere?.canRead(captured.citation.messageId)),
      );

    const citeShortcut = shortcutLabelForCommand(keybindings, "chat.citeSelection");
    const canRead =
      captured !== null && readFromHere?.canRead(captured.citation.messageId) === true;

    const entries = buildAssistantContextMenuEntries({
      showAssistantActions,
      hasSelection: captured !== null,
      tooLong: captured?.tooLong ?? false,
      citeShortcut,
      onCite: onCite
        ? () => {
            if (!captured || captured.tooLong) return;
            if (onCite(captured.citation, captured.sourceAnchor)) {
              view.getSelection()?.removeAllRanges();
            }
          }
        : undefined,
      onAskInSideChat: onAskInSideChat
        ? () => {
            if (!captured || captured.tooLong) return;
            if (onAskInSideChat(captured.citation)) {
              view.getSelection()?.removeAllRanges();
            }
          }
        : undefined,
      onReadFromHere:
        canRead && captured
          ? () => {
              const { range } = captured.sourceAnchor;
              readFromHere.read(
                captured.citation.messageId,
                range.startContainer,
                range.startOffset,
              );
              view.getSelection()?.removeAllRanges();
            }
          : undefined,
      editTarget,
      ownerWindow: view,
      resolve: resolveMessages,
    });

    dismissContextMenu(false);
    openCustomContextMenu({
      x: event.clientX,
      y: event.clientY,
      ownerWindow: view,
      portalContainer,
      openedFromKeyboard: contextMenuSourceOf(event) === "keyboard",
      entries,
    });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to viewport contextmenu and document keydown for assistant citation actions
  useEffect(() => {
    if (!viewport) return;
    viewport.addEventListener("contextmenu", handleContextMenu);
    if (!hiddenThread) view.document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      viewport.removeEventListener("contextmenu", handleContextMenu);
      if (!hiddenThread) view.document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [hiddenThread, view, viewport]);

  return null;
}
