import { useGT, useMessages } from "gt-react";
import {
  ClipboardPasteIcon,
  CopyIcon,
  Link2Icon,
  MessagesSquareIcon,
  QuoteIcon,
  ScissorsIcon,
  TextSelectIcon,
  Volume2Icon,
} from "lucide-react";
import { Fragment, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { contextMenuSourceOf } from "../contextMenuSource";
import { dismissContextMenu } from "../contextMenuFallback";
import {
  closeCustomContextMenu,
  openCustomContextMenu,
  useCustomContextMenuState,
  type CustomContextMenuRequest,
} from "../customContextMenuStore";
import { useOwnerWindow } from "../lib/ownerWindow";
import { cn } from "../lib/utils";
import {
  buildStandardEditMenuEntries,
  captureContextMenuEditTarget,
  clampCustomContextMenuPosition,
  type CustomContextMenuEntry,
  type CustomContextMenuIconName,
} from "./customContextMenu.logic";
import { usePortalContainer } from "./ui/portal-container";

const IGNORED_FALLBACK_TARGET_SELECTOR =
  "webview, iframe, [data-terminal-surface], [data-custom-context-menu], [data-context-menu]";

function ContextMenuEntryIcon({
  name,
  highlighted,
}: {
  readonly name: CustomContextMenuIconName;
  readonly highlighted: boolean;
}) {
  const className = cn(
    "size-4 shrink-0 transition-colors",
    highlighted ? "text-accent-foreground" : "text-muted-foreground",
  );
  switch (name) {
    case "quote":
      return <QuoteIcon aria-hidden="true" className={className} />;
    case "side-chat":
      return <MessagesSquareIcon aria-hidden="true" className={className} />;
    case "read-aloud":
      return <Volume2Icon aria-hidden="true" className={className} />;
    case "copy":
      return <CopyIcon aria-hidden="true" className={className} />;
    case "cut":
      return <ScissorsIcon aria-hidden="true" className={className} />;
    case "paste":
      return <ClipboardPasteIcon aria-hidden="true" className={className} />;
    case "select-all":
      return <TextSelectIcon aria-hidden="true" className={className} />;
    case "link":
      return <Link2Icon aria-hidden="true" className={className} />;
  }
}

function findNextEnabledIndex(
  entries: ReadonlyArray<CustomContextMenuEntry>,
  startIndex: number,
  direction: 1 | -1,
): number {
  const total = entries.length;
  if (total === 0) return -1;
  for (let step = 1; step <= total; step += 1) {
    const candidate = (startIndex + direction * step + total * 2) % total;
    if (!entries[candidate]?.disabled) return candidate;
  }
  return -1;
}

function CustomContextMenuSurface({ request }: { readonly request: CustomContextMenuRequest }) {
  const gt = useGT();
  const menuRef = useRef<HTMLDivElement | null>(null);
  const initialIndex = request.openedFromKeyboard
    ? request.entries.findIndex((entry) => !entry.disabled)
    : -1;
  const [activeIndex, setActiveIndex] = useState(initialIndex);

  const triggerEntry = (entry: CustomContextMenuEntry) => {
    if (entry.disabled) return;
    closeCustomContextMenu();
    entry.onSelect();
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures and clamps fixed popup coordinates inside the viewport before paint
  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    const rect = menu.getBoundingClientRect();
    const clamped = clampCustomContextMenuPosition({
      x: request.x,
      y: request.y,
      menuWidth: rect.width,
      menuHeight: rect.height,
      viewportWidth: request.ownerWindow.innerWidth,
      viewportHeight: request.ownerWindow.innerHeight,
    });
    menu.style.left = `${clamped.left}px`;
    menu.style.top = `${clamped.top}px`;
  }, [request]);

  const handleKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    switch (event.key) {
      case "Escape":
        event.preventDefault();
        event.stopPropagation();
        closeCustomContextMenu();
        return;
      case "Tab":
        closeCustomContextMenu();
        return;
      case "ArrowDown": {
        event.preventDefault();
        event.stopPropagation();
        const next =
          activeIndex < 0
            ? request.entries.findIndex((entry) => !entry.disabled)
            : findNextEnabledIndex(request.entries, activeIndex, 1);
        setActiveIndex(next);
        return;
      }
      case "ArrowUp": {
        event.preventDefault();
        event.stopPropagation();
        const next =
          activeIndex < 0
            ? findNextEnabledIndex(request.entries, 0, -1)
            : findNextEnabledIndex(request.entries, activeIndex, -1);
        setActiveIndex(next);
        return;
      }
      case "Home":
        event.preventDefault();
        event.stopPropagation();
        setActiveIndex(request.entries.findIndex((entry) => !entry.disabled));
        return;
      case "End":
        event.preventDefault();
        event.stopPropagation();
        setActiveIndex(findNextEnabledIndex(request.entries, 0, -1));
        return;
      case "Enter":
      case " ": {
        const entry = activeIndex >= 0 ? request.entries[activeIndex] : undefined;
        if (!entry || entry.disabled) return;
        event.preventDefault();
        event.stopPropagation();
        triggerEntry(entry);
        return;
      }
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to window dismissal and keyboard navigation events while the context menu is open
  useEffect(() => {
    const win = request.ownerWindow;
    const doc = win.document;

    const handlePointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && menuRef.current?.contains(event.target)) return;
      closeCustomContextMenu();
    };
    const handleOutsideContextMenu = (event: MouseEvent) => {
      if (event.target instanceof Node && menuRef.current?.contains(event.target)) return;
      closeCustomContextMenu();
    };
    const handleBlur = () => closeCustomContextMenu();
    const handleResize = () => closeCustomContextMenu();

    doc.addEventListener("keydown", handleKeyDown, true);
    doc.addEventListener("pointerdown", handlePointerDown, true);
    doc.addEventListener("contextmenu", handleOutsideContextMenu, true);
    win.addEventListener("blur", handleBlur);
    win.addEventListener("resize", handleResize);
    return () => {
      doc.removeEventListener("keydown", handleKeyDown, true);
      doc.removeEventListener("pointerdown", handlePointerDown, true);
      doc.removeEventListener("contextmenu", handleOutsideContextMenu, true);
      win.removeEventListener("blur", handleBlur);
      win.removeEventListener("resize", handleResize);
    };
  }, [request]);

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label={gt`Context menu`}
      data-custom-context-menu="true"
      data-testid="custom-context-menu"
      style={{ left: `${request.x}px`, top: `${request.y}px` }}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onMouseDown={(event) => event.preventDefault()}
      onPointerDown={(event) => event.preventDefault()}
      className="dropdown-glass fixed z-[10000] min-w-52 max-w-72 overflow-hidden rounded-xl border border-border/80 bg-clip-padding p-1 text-popover-foreground shadow-xl outline-none [-webkit-app-region:no-drag]"
    >
      {request.entries.map((entry, index) => {
        const isHighlighted = !entry.disabled && activeIndex === index;
        return (
          <Fragment key={entry.id}>
            {entry.separatorBefore && index > 0 ? (
              <div role="separator" className="mx-2 my-1 h-px bg-border" />
            ) : null}
            <button
              type="button"
              role="menuitem"
              disabled={entry.disabled}
              aria-disabled={entry.disabled ? "true" : undefined}
              data-highlighted={isHighlighted ? "true" : undefined}
              data-custom-context-menu-item={entry.id}
              onMouseEnter={() => {
                if (!entry.disabled) setActiveIndex(index);
              }}
              onMouseLeave={() => {
                if (activeIndex === index) setActiveIndex(-1);
              }}
              onClick={() => triggerEntry(entry)}
              className={cn(
                "flex min-h-8 w-full select-none items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm transition-colors outline-none sm:min-h-7",
                entry.disabled
                  ? "pointer-events-none cursor-not-allowed text-muted-foreground opacity-45"
                  : isHighlighted
                    ? "cursor-pointer bg-accent text-accent-foreground"
                    : "cursor-pointer text-foreground",
              )}
            >
              <ContextMenuEntryIcon name={entry.icon} highlighted={isHighlighted} />
              <span className="min-w-0 flex-1 truncate">{entry.label}</span>
              {entry.shortcut ? (
                <kbd
                  className={cn(
                    "ms-auto shrink-0 ps-4 font-sans text-xs font-medium tracking-wider",
                    isHighlighted ? "text-accent-foreground/80" : "text-muted-foreground",
                  )}
                >
                  {entry.shortcut}
                </kbd>
              ) : null}
            </button>
          </Fragment>
        );
      })}
    </div>,
    request.portalContainer ?? request.ownerWindow.document.body,
  );
}

export function CustomContextMenuHost() {
  const view = useOwnerWindow();
  const portalContainer = usePortalContainer();
  const resolveMessages = useMessages();
  const state = useCustomContextMenuState();

  const handleFallbackContextMenu = useEffectEvent((event: MouseEvent) => {
    if (event.defaultPrevented) return;
    const targetNode = event.target instanceof Node ? event.target : null;
    const targetElement =
      targetNode === null
        ? null
        : targetNode.nodeType === Node.ELEMENT_NODE
          ? (targetNode as Element)
          : targetNode.parentElement;
    if (targetElement?.closest(IGNORED_FALLBACK_TARGET_SELECTOR)) return;

    const captured = captureContextMenuEditTarget(event.target, view);
    if (
      captured.kind === "readonly" &&
      !captured.canCopy &&
      !captured.canSelectAll &&
      captured.linkHref === null
    ) {
      return;
    }

    event.preventDefault();
    dismissContextMenu(false);
    openCustomContextMenu({
      x: event.clientX,
      y: event.clientY,
      ownerWindow: view,
      portalContainer,
      openedFromKeyboard: contextMenuSourceOf(event) === "keyboard",
      entries: buildStandardEditMenuEntries({
        target: captured,
        ownerWindow: view,
        resolve: resolveMessages,
      }),
    });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- attaches a document-level bubble contextmenu handler for editable and selectable text areas
  useEffect(() => {
    const doc = view.document;
    doc.addEventListener("contextmenu", handleFallbackContextMenu);
    return () => {
      doc.removeEventListener("contextmenu", handleFallbackContextMenu);
    };
  }, [view]);

  if (!state || state.ownerWindow !== view) return null;
  return <CustomContextMenuSurface key={state.id} request={state} />;
}
