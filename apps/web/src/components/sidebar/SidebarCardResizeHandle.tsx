import {
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useRef,
  useState,
} from "react";

import { cn } from "../../lib/utils";

interface VerticalResizeSession {
  readonly pointerId: number;
  readonly startClientY: number;
  readonly startHeight: number;
}

export function SidebarCardResizeHandle({
  label,
  testId,
  getStartHeight,
  onResize,
  onStep,
  onReset,
}: {
  readonly label: string;
  readonly testId: string;
  readonly getStartHeight: () => number;
  readonly onResize: (nextHeight: number) => void;
  readonly onStep: (delta: number) => void;
  readonly onReset: () => void;
}) {
  const sessionRef = useRef<VerticalResizeSession | null>(null);
  const [dragging, setDragging] = useState(false);

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    sessionRef.current = {
      pointerId: event.pointerId,
      startClientY: event.clientY,
      startHeight: getStartHeight(),
    };
    setDragging(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const session = sessionRef.current;
    if (!session || session.pointerId !== event.pointerId) return;
    event.preventDefault();
    const nextHeight = Math.round(session.startHeight + (event.clientY - session.startClientY));
    onResize(nextHeight);
  };

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const session = sessionRef.current;
    if (!session || session.pointerId !== event.pointerId) return;
    sessionRef.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowUp") {
      event.preventDefault();
      onStep(event.shiftKey ? -40 : -16);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      onStep(event.shiftKey ? 40 : 16);
    } else if (event.key === "Home" || event.key === "Enter") {
      event.preventDefault();
      onReset();
    }
  };

  return (
    <div
      role="separator"
      aria-label={label}
      aria-orientation="horizontal"
      data-testid={testId}
      data-dragging={dragging ? "true" : undefined}
      tabIndex={0}
      onDoubleClick={(event) => {
        event.preventDefault();
        onReset();
      }}
      onKeyDown={handleKeyDown}
      onLostPointerCapture={endDrag}
      onPointerCancel={endDrag}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      className="group/card-resize relative z-20 flex h-2 shrink-0 cursor-row-resize touch-none select-none items-center justify-center [-webkit-app-region:no-drag] after:absolute after:-inset-y-1 after:inset-x-2 after:content-[''] focus-visible:outline-none"
    >
      <span
        aria-hidden
        className={cn(
          "h-1 w-9 rounded-full transition-colors",
          dragging
            ? "bg-primary/70"
            : "bg-transparent group-hover/card-resize:bg-sidebar-foreground/30 group-focus-visible/card-resize:bg-primary/70",
        )}
      />
    </div>
  );
}
