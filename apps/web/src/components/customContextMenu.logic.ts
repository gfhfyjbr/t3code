import { msg, type M } from "gt-react";

import { writeTextToClipboard } from "../hooks/useCopyToClipboard";
import { isMacPlatform } from "../lib/utils";

export type CustomContextMenuIconName =
  | "quote"
  | "side-chat"
  | "read-aloud"
  | "copy"
  | "cut"
  | "paste"
  | "select-all"
  | "link";

export interface CustomContextMenuEntry {
  readonly id: string;
  readonly label: string;
  readonly icon: CustomContextMenuIconName;
  readonly shortcut?: string | undefined;
  readonly disabled?: boolean | undefined;
  readonly separatorBefore?: boolean | undefined;
  readonly onSelect: () => void;
}

export type CapturedEditTarget =
  | {
      readonly kind: "input";
      readonly element: HTMLInputElement | HTMLTextAreaElement;
      readonly selectionStart: number;
      readonly selectionEnd: number;
      readonly selectedText: string;
      readonly canCut: boolean;
      readonly canCopy: boolean;
      readonly canPaste: boolean;
      readonly canSelectAll: boolean;
      readonly linkHref: string | null;
    }
  | {
      readonly kind: "contenteditable";
      readonly element: HTMLElement;
      readonly range: Range | null;
      readonly selectedText: string;
      readonly canCut: boolean;
      readonly canCopy: boolean;
      readonly canPaste: boolean;
      readonly canSelectAll: boolean;
      readonly linkHref: string | null;
    }
  | {
      readonly kind: "readonly";
      readonly range: Range | null;
      readonly selectedText: string;
      readonly selectAllScope: HTMLElement | null;
      readonly canCut: false;
      readonly canCopy: boolean;
      readonly canPaste: false;
      readonly canSelectAll: boolean;
      readonly linkHref: string | null;
    };

const NON_TEXT_INPUT_TYPES = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "hidden",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
]);

const SELECT_ALL_SCOPE_SELECTOR =
  "[data-assistant-citation-source], [data-user-message-body], [data-thread-find-text], pre";

function isTextInputElement(node: Element | null): node is HTMLInputElement | HTMLTextAreaElement {
  if (!node) return false;
  if (node.tagName === "TEXTAREA") return true;
  if (node.tagName !== "INPUT") return false;
  const input = node as HTMLInputElement;
  return !NON_TEXT_INPUT_TYPES.has((input.type || "text").toLowerCase());
}

function readSafeLinkHref(element: Element | null): string | null {
  const anchor = element?.closest<HTMLAnchorElement>("a[href]");
  const href = anchor?.href?.trim() ?? "";
  if (!href) return null;
  try {
    const parsed = new URL(href);
    if (
      parsed.protocol === "http:" ||
      parsed.protocol === "https:" ||
      parsed.protocol === "mailto:"
    ) {
      return href;
    }
  } catch {
    return null;
  }
  return null;
}

export function captureContextMenuEditTarget(
  target: EventTarget | null,
  ownerWindow: Window,
): CapturedEditTarget {
  const node = target instanceof Node ? target : null;
  const element =
    node === null
      ? null
      : node.nodeType === Node.ELEMENT_NODE
        ? (node as Element)
        : node.parentElement;
  const linkHref = readSafeLinkHref(element);

  if (isTextInputElement(element)) {
    const start = element.selectionStart ?? 0;
    const end = element.selectionEnd ?? start;
    const selectedText = element.value.slice(start, end);
    const editable = !element.disabled && !element.readOnly;
    return {
      kind: "input",
      element,
      selectionStart: start,
      selectionEnd: end,
      selectedText,
      canCut: editable && selectedText.length > 0,
      canCopy: selectedText.length > 0,
      canPaste: editable,
      canSelectAll: element.value.length > 0,
      linkHref,
    };
  }

  const editableRoot = element?.closest<HTMLElement>(
    '[contenteditable]:not([contenteditable="false"])',
  );
  const selection = ownerWindow.getSelection();
  const hasRange = selection !== null && selection.rangeCount > 0;
  const currentRange = hasRange ? selection.getRangeAt(0).cloneRange() : null;

  if (editableRoot && editableRoot.isContentEditable) {
    const rangeInsideEditable =
      currentRange !== null &&
      editableRoot.contains(currentRange.startContainer) &&
      editableRoot.contains(currentRange.endContainer);
    const selectedText =
      rangeInsideEditable && selection && !selection.isCollapsed ? selection.toString() : "";
    return {
      kind: "contenteditable",
      element: editableRoot,
      range: rangeInsideEditable ? currentRange : null,
      selectedText,
      canCut: selectedText.length > 0,
      canCopy: selectedText.length > 0,
      canPaste: true,
      canSelectAll: (editableRoot.textContent?.length ?? 0) > 0,
      linkHref,
    };
  }

  const selectedText = selection && !selection.isCollapsed ? selection.toString() : "";
  const selectAllScope = element?.closest<HTMLElement>(SELECT_ALL_SCOPE_SELECTOR) ?? null;

  return {
    kind: "readonly",
    range: selectedText.length > 0 ? currentRange : null,
    selectedText,
    selectAllScope,
    canCut: false,
    canCopy: selectedText.length > 0,
    canPaste: false,
    canSelectAll: selectAllScope !== null,
    linkHref,
  };
}

function restoreTargetSelection(target: CapturedEditTarget, ownerWindow: Window): void {
  if (target.kind === "input") {
    if (!target.element.isConnected) return;
    target.element.focus({ preventScroll: true });
    try {
      target.element.setSelectionRange(target.selectionStart, target.selectionEnd);
    } catch {
      // Some input types (e.g. number/email) reject setSelectionRange.
    }
    return;
  }

  if (target.kind === "contenteditable") {
    if (!target.element.isConnected) return;
    target.element.focus({ preventScroll: true });
    if (
      target.range &&
      target.range.startContainer.isConnected &&
      target.range.endContainer.isConnected
    ) {
      const selection = ownerWindow.getSelection();
      if (selection) {
        selection.removeAllRanges();
        selection.addRange(target.range);
      }
    }
    return;
  }

  if (
    target.range &&
    target.range.startContainer.isConnected &&
    target.range.endContainer.isConnected
  ) {
    const selection = ownerWindow.getSelection();
    if (selection) {
      selection.removeAllRanges();
      selection.addRange(target.range);
    }
  }
}

function executeContextMenuCopy(target: CapturedEditTarget, ownerWindow: Window): void {
  if (!target.canCopy) return;
  restoreTargetSelection(target, ownerWindow);
  let copied = false;
  try {
    copied = ownerWindow.document.execCommand("copy");
  } catch {
    copied = false;
  }
  if (!copied && target.selectedText.length > 0) {
    void writeTextToClipboard(target.selectedText).catch(() => undefined);
  }
}

function executeContextMenuCut(target: CapturedEditTarget, ownerWindow: Window): void {
  if (!target.canCut) return;
  restoreTargetSelection(target, ownerWindow);
  let cut = false;
  try {
    cut = ownerWindow.document.execCommand("cut");
  } catch {
    cut = false;
  }
  if (!cut && target.kind === "input" && target.selectedText.length > 0) {
    void writeTextToClipboard(target.selectedText).catch(() => undefined);
    target.element.setRangeText("", target.selectionStart, target.selectionEnd, "start");
    target.element.dispatchEvent(new Event("input", { bubbles: true }));
  }
}

async function buildPasteDataTransfer(
  ownerWindow: Window,
): Promise<{ readonly dataTransfer: DataTransfer; readonly plainText: string } | null> {
  const clipboard = ownerWindow.navigator.clipboard;
  if (!clipboard) return null;

  const dataTransfer = new DataTransfer();
  let plainText = "";

  if (typeof clipboard.read === "function") {
    try {
      const items = await clipboard.read();
      for (const item of items) {
        for (const type of item.types) {
          if (type === "text/plain" || type === "text/html") {
            const text = await (await item.getType(type)).text();
            dataTransfer.setData(type, text);
            if (type === "text/plain") plainText = text;
          } else if (type.startsWith("image/")) {
            const blob = await item.getType(type);
            const ext = type.split("/")[1]?.replace(/[^a-z0-9]/gi, "") || "png";
            dataTransfer.items.add(new File([blob], `pasted-image.${ext}`, { type }));
          }
        }
      }
      if (dataTransfer.types.length > 0 || dataTransfer.files.length > 0) {
        return { dataTransfer, plainText };
      }
    } catch {
      // Fall through to readText() when rich clipboard read is restricted.
    }
  }

  if (typeof clipboard.readText === "function") {
    try {
      const text = await clipboard.readText();
      dataTransfer.setData("text/plain", text);
      return { dataTransfer, plainText: text };
    } catch {
      return null;
    }
  }

  return null;
}

async function executeContextMenuPaste(
  target: CapturedEditTarget,
  ownerWindow: Window,
): Promise<void> {
  if (!target.canPaste) return;
  restoreTargetSelection(target, ownerWindow);

  const clipboardPayload = await buildPasteDataTransfer(ownerWindow);
  if (!clipboardPayload) {
    try {
      ownerWindow.document.execCommand("paste");
    } catch {
      // Ignore if programmatic paste is blocked.
    }
    return;
  }

  const pasteEvent = new ClipboardEvent("paste", {
    clipboardData: clipboardPayload.dataTransfer,
    bubbles: true,
    cancelable: true,
  });
  const notCanceled = target.element.dispatchEvent(pasteEvent);
  if (!notCanceled || clipboardPayload.plainText.length === 0) return;

  let inserted = false;
  try {
    inserted = ownerWindow.document.execCommand("insertText", false, clipboardPayload.plainText);
  } catch {
    inserted = false;
  }
  if (!inserted && target.kind === "input") {
    const start = target.element.selectionStart ?? target.selectionStart;
    const end = target.element.selectionEnd ?? target.selectionEnd;
    target.element.setRangeText(clipboardPayload.plainText, start, end, "end");
    target.element.dispatchEvent(new Event("input", { bubbles: true }));
  }
}

function executeContextMenuSelectAll(target: CapturedEditTarget, ownerWindow: Window): void {
  if (!target.canSelectAll) return;

  if (target.kind === "input") {
    if (!target.element.isConnected) return;
    target.element.focus({ preventScroll: true });
    target.element.select();
    return;
  }

  if (target.kind === "contenteditable") {
    if (!target.element.isConnected) return;
    target.element.focus({ preventScroll: true });
    const selection = ownerWindow.getSelection();
    if (!selection) return;
    const range = ownerWindow.document.createRange();
    range.selectNodeContents(target.element);
    selection.removeAllRanges();
    selection.addRange(range);
    return;
  }

  if (target.selectAllScope?.isConnected) {
    const selection = ownerWindow.getSelection();
    if (!selection) return;
    const range = ownerWindow.document.createRange();
    range.selectNodeContents(target.selectAllScope);
    selection.removeAllRanges();
    selection.addRange(range);
  }
}

export function buildStandardEditMenuEntries(input: {
  readonly target: CapturedEditTarget;
  readonly ownerWindow: Window;
  readonly resolve: M;
  readonly separatorBeforeFirst?: boolean;
}): ReadonlyArray<CustomContextMenuEntry> {
  const { target, ownerWindow, resolve, separatorBeforeFirst = false } = input;
  const isMac = isMacPlatform(ownerWindow.navigator.platform);
  const mod = isMac ? "⌘" : "Ctrl+";

  const entries: CustomContextMenuEntry[] = [
    {
      id: "copy",
      label: resolve(msg({ context: "Edit menu item" })`Copy`),
      icon: "copy",
      shortcut: `${mod}C`,
      disabled: !target.canCopy,
      separatorBefore: separatorBeforeFirst,
      onSelect: () => executeContextMenuCopy(target, ownerWindow),
    },
    {
      id: "cut",
      label: resolve(msg({ context: "Edit menu item" })`Cut`),
      icon: "cut",
      shortcut: `${mod}X`,
      disabled: !target.canCut,
      onSelect: () => executeContextMenuCut(target, ownerWindow),
    },
    {
      id: "paste",
      label: resolve(msg({ context: "Edit menu item" })`Paste`),
      icon: "paste",
      shortcut: `${mod}V`,
      disabled: !target.canPaste,
      onSelect: () => {
        void executeContextMenuPaste(target, ownerWindow);
      },
    },
  ];

  if (target.linkHref) {
    const href = target.linkHref;
    entries.push({
      id: "copy-link",
      label: resolve(msg("Copy link")),
      icon: "link",
      separatorBefore: true,
      onSelect: () => {
        void writeTextToClipboard(href).catch(() => undefined);
      },
    });
  }

  entries.push({
    id: "select-all",
    label: resolve(msg({ context: "Edit menu item" })`Select All`),
    icon: "select-all",
    shortcut: `${mod}A`,
    disabled: !target.canSelectAll,
    separatorBefore: true,
    onSelect: () => executeContextMenuSelectAll(target, ownerWindow),
  });

  return entries;
}

export function buildAssistantContextMenuEntries(input: {
  readonly showAssistantActions: boolean;
  readonly hasSelection: boolean;
  readonly tooLong: boolean;
  readonly citeShortcut?: string | null | undefined;
  readonly onCite?: (() => void) | undefined;
  readonly onAskInSideChat?: (() => void) | undefined;
  readonly onReadFromHere?: (() => void) | undefined;
  readonly editTarget: CapturedEditTarget;
  readonly ownerWindow: Window;
  readonly resolve: M;
}): ReadonlyArray<CustomContextMenuEntry> {
  const {
    showAssistantActions,
    hasSelection,
    tooLong,
    citeShortcut,
    onCite,
    onAskInSideChat,
    onReadFromHere,
    editTarget,
    ownerWindow,
    resolve,
  } = input;

  const assistantEntries: CustomContextMenuEntry[] = [];

  if (showAssistantActions) {
    if (onCite) {
      assistantEntries.push({
        id: "cite",
        label: tooLong
          ? resolve(msg("Shorten selection"))
          : resolve(msg({ context: "verb, button that quotes the selected text" })`Cite`),
        icon: "quote",
        shortcut: citeShortcut ?? undefined,
        disabled: !hasSelection || tooLong,
        onSelect: onCite,
      });
    }
    if (onAskInSideChat) {
      assistantEntries.push({
        id: "ask-in-side-chat",
        label: resolve(msg("Ask in side chat")),
        icon: "side-chat",
        disabled: !hasSelection || tooLong,
        onSelect: onAskInSideChat,
      });
    }
    if (hasSelection && onReadFromHere) {
      assistantEntries.push({
        id: "read-from-here",
        label: resolve(msg("Read from here")),
        icon: "read-aloud",
        onSelect: onReadFromHere,
      });
    }
  }

  const editEntries = buildStandardEditMenuEntries({
    target: editTarget,
    ownerWindow,
    resolve,
    separatorBeforeFirst: assistantEntries.length > 0,
  });

  return [...assistantEntries, ...editEntries];
}

export function clampCustomContextMenuPosition(input: {
  readonly x: number;
  readonly y: number;
  readonly menuWidth: number;
  readonly menuHeight: number;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly margin?: number;
}): { readonly left: number; readonly top: number } {
  const margin = input.margin ?? 8;
  const maxLeft = Math.max(margin, input.viewportWidth - input.menuWidth - margin);
  const maxTop = Math.max(margin, input.viewportHeight - input.menuHeight - margin);
  return {
    left: Math.round(Math.min(Math.max(margin, input.x), maxLeft)),
    top: Math.round(Math.min(Math.max(margin, input.y), maxTop)),
  };
}
