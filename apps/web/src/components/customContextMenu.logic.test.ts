import { mFallback } from "gt-react";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  buildAssistantContextMenuEntries,
  clampCustomContextMenuPosition,
  type CapturedEditTarget,
} from "./customContextMenu.logic";

function fakeWindow(platform = "MacIntel"): Window {
  return {
    navigator: { platform },
  } as unknown as Window;
}

describe("customContextMenu.logic", () => {
  it("places Cite first and Ask in side chat second above standard edit actions", () => {
    const onCite = vi.fn();
    const onAskInSideChat = vi.fn();
    const onReadFromHere = vi.fn();
    const editTarget: CapturedEditTarget = {
      kind: "readonly",
      range: null,
      selectedText: "selected text",
      selectAllScope: null,
      canCut: false,
      canCopy: true,
      canPaste: false,
      canSelectAll: true,
      linkHref: null,
    };

    const entries = buildAssistantContextMenuEntries({
      showAssistantActions: true,
      hasSelection: true,
      tooLong: false,
      citeShortcut: "⌘⇧L",
      onCite,
      onAskInSideChat,
      onReadFromHere,
      editTarget,
      ownerWindow: fakeWindow("MacIntel"),
      resolve: mFallback,
    });

    expect(entries.map((entry) => entry.id)).toEqual([
      "cite",
      "ask-in-side-chat",
      "read-from-here",
      "copy",
      "cut",
      "paste",
      "select-all",
    ]);
    expect(entries[0]).toMatchObject({
      id: "cite",
      label: "Cite",
      shortcut: "⌘⇧L",
      disabled: false,
    });
    expect(entries[1]).toMatchObject({
      id: "ask-in-side-chat",
      label: "Ask in side chat",
      disabled: false,
    });
    expect(entries[3]).toMatchObject({
      id: "copy",
      shortcut: "⌘C",
      disabled: false,
      separatorBefore: true,
    });
    expect(entries[4]?.disabled).toBe(true);
    expect(entries[5]?.disabled).toBe(true);
    expect(entries[6]).toMatchObject({
      id: "select-all",
      shortcut: "⌘A",
      disabled: false,
      separatorBefore: true,
    });
  });

  it("disables Cite and Ask in side chat when selection is missing or too long", () => {
    const editTarget: CapturedEditTarget = {
      kind: "readonly",
      range: null,
      selectedText: "",
      selectAllScope: null,
      canCut: false,
      canCopy: false,
      canPaste: false,
      canSelectAll: true,
      linkHref: null,
    };

    const noSelectionEntries = buildAssistantContextMenuEntries({
      showAssistantActions: true,
      hasSelection: false,
      tooLong: false,
      onCite: vi.fn(),
      onAskInSideChat: vi.fn(),
      onReadFromHere: vi.fn(),
      editTarget,
      ownerWindow: fakeWindow("Win32"),
      resolve: mFallback,
    });
    expect(noSelectionEntries.map((entry) => entry.id)).toEqual([
      "cite",
      "ask-in-side-chat",
      "copy",
      "cut",
      "paste",
      "select-all",
    ]);
    expect(noSelectionEntries[0]?.disabled).toBe(true);
    expect(noSelectionEntries[1]?.disabled).toBe(true);
    expect(noSelectionEntries[2]?.shortcut).toBe("Ctrl+C");

    const tooLongEntries = buildAssistantContextMenuEntries({
      showAssistantActions: true,
      hasSelection: true,
      tooLong: true,
      onCite: vi.fn(),
      onAskInSideChat: vi.fn(),
      editTarget,
      ownerWindow: fakeWindow("MacIntel"),
      resolve: mFallback,
    });
    expect(tooLongEntries[0]).toMatchObject({
      id: "cite",
      label: "Shorten selection",
      disabled: true,
    });
    expect(tooLongEntries[1]).toMatchObject({
      id: "ask-in-side-chat",
      disabled: true,
    });
  });

  it("omits assistant actions when right-clicking outside assistant messages", () => {
    const editTarget: CapturedEditTarget = {
      kind: "readonly",
      range: null,
      selectedText: "user message text",
      selectAllScope: null,
      canCut: false,
      canCopy: true,
      canPaste: false,
      canSelectAll: true,
      linkHref: "https://example.com",
    };

    const entries = buildAssistantContextMenuEntries({
      showAssistantActions: false,
      hasSelection: false,
      tooLong: false,
      onCite: vi.fn(),
      onAskInSideChat: vi.fn(),
      editTarget,
      ownerWindow: fakeWindow("MacIntel"),
      resolve: mFallback,
    });

    expect(entries.map((entry) => entry.id)).toEqual([
      "copy",
      "cut",
      "paste",
      "copy-link",
      "select-all",
    ]);
    expect(entries[0]?.separatorBefore).toBe(false);
  });

  it("clamps context menu coordinates inside the viewport", () => {
    expect(
      clampCustomContextMenuPosition({
        x: 950,
        y: 680,
        menuWidth: 220,
        menuHeight: 240,
        viewportWidth: 1000,
        viewportHeight: 720,
      }),
    ).toEqual({ left: 772, top: 472 });

    expect(
      clampCustomContextMenuPosition({
        x: -20,
        y: 2,
        menuWidth: 220,
        menuHeight: 240,
        viewportWidth: 1000,
        viewportHeight: 720,
      }),
    ).toEqual({ left: 8, top: 8 });
  });
});
