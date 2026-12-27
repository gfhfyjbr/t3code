import type { BoardArrow, BoardInk, BoardMark } from "@t3tools/contracts/board";
import { drawBoardMarks } from "@t3tools/shared/boardMarks";

import { observeResize } from "../../lib/observeResize";
import { cn } from "../../lib/utils";
import type { AgentGraphBox } from "./agentGraph.logic";
import { handDrawnArrow } from "./board.logic";

const INK_STROKE_CLASS = {
  red: "stroke-destructive",
  green: "stroke-success",
  blue: "stroke-info",
  yellow: "stroke-warning",
} as const satisfies Record<BoardInk, string>;

export const INK_TEXT_CLASS = {
  red: "text-destructive",
  green: "text-success",
  blue: "text-info",
  yellow: "text-warning",
} as const satisfies Record<BoardInk, string>;

/** Draws over the element right before it. The parent needs `relative` and grows for the notes. */
export function BoardMarks({ marks }: { readonly marks: ReadonlyArray<BoardMark> }) {
  const draw = (layer: HTMLDivElement) => {
    const target = layer.previousElementSibling as HTMLElement;
    const parent = layer.parentElement!;
    const stop = observeResize(target, () => {
      const missing = Math.ceil(drawBoardMarks(target, layer, marks) - target.offsetHeight);
      parent.style.paddingBottom = missing > 0 ? `${missing}px` : "";
    });
    return () => {
      stop();
      parent.style.paddingBottom = "";
    };
  };
  return (
    <div ref={draw} className="pointer-events-none absolute inset-x-0 top-0 z-30 h-0 select-none" />
  );
}

/** `boxes` holds cards by their id and agents by their thread id. */
export function BoardArrows({
  arrows,
  boxes,
}: {
  readonly arrows: ReadonlyArray<BoardArrow>;
  readonly boxes: ReadonlyMap<string, AgentGraphBox>;
}) {
  const drawn = arrows.flatMap((arrow) => {
    const from = boxes.get(arrow.from);
    const to = boxes.get(arrow.to);
    return from === undefined || to === undefined
      ? []
      : [{ arrow, ...handDrawnArrow({ ...arrow, from, to, boxes: boxes.values() }) }];
  });
  return (
    <>
      <svg
        aria-hidden
        className="pointer-events-none absolute left-0 top-0 z-30 size-px overflow-visible"
      >
        {drawn.map(({ arrow, path }) => (
          <path
            key={arrow.id}
            className={INK_STROKE_CLASS[arrow.ink]}
            d={path}
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2.6}
          />
        ))}
      </svg>
      {drawn.map(({ arrow, labelX, labelY }) =>
        arrow.note === null ? null : (
          <span
            key={arrow.id}
            className={cn(
              "pointer-events-none absolute z-30 w-max max-w-60 -translate-1/2 -rotate-1 rounded-md bg-background/90 px-1.5 py-0.5 text-sm font-semibold wrap-anywhere",
              INK_TEXT_CLASS[arrow.ink],
            )}
            dir="auto"
            style={{ left: labelX, top: labelY }}
          >
            {arrow.note}
          </span>
        ),
      )}
    </>
  );
}
