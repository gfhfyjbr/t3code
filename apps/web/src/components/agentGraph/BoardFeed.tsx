import { ScrollArea as ScrollAreaPrimitive } from "@base-ui/react/scroll-area";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { Board, BoardMark } from "@t3tools/contracts/board";
import { T, useGT } from "gt-react";
import { ArrowRightIcon, GalleryVerticalEndIcon } from "lucide-react";

import { cn } from "../../lib/utils";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { ScrollArea } from "../ui/scroll-area";
import { BoardCardView } from "./BoardCard";
import { INK_TEXT_CLASS } from "./BoardInk";
import { BoardTasks } from "./BoardTasks";
import { feedOrder, type ShownCard } from "./board.logic";
import type { ActOnBoard } from "./useActOnBoard";

const NO_MARKS: ReadonlyArray<BoardMark> = [];

/** The board as one column: what needs the user, the tasks, then the cards with the newest first. */
export function BoardFeed({
  environmentId,
  board,
  cards,
  marksByTarget,
  titleOf,
  canAct,
  act,
}: {
  readonly environmentId: EnvironmentId;
  /** Null where no board service answers. Pages from the chats still show. */
  readonly board: Board | null;
  readonly cards: ReadonlyArray<ShownCard>;
  readonly marksByTarget: ReadonlyMap<string, ReadonlyArray<BoardMark>>;
  readonly titleOf: (threadId: ThreadId) => string | null;
  readonly canAct: boolean;
  readonly act: ActOnBoard;
}) {
  const gt = useGT();
  const { waiting, rest } = feedOrder(cards);
  const cardTitle = (id: string) => {
    const target = cards.find((shown) => shown.id === id);
    return target?.kind === "card" ? target.card.title : titleOf(id as ThreadId);
  };
  const view = (shown: ShownCard) => (
    <li key={shown.id} className="flex flex-col gap-1.5">
      <BoardCardView
        act={act}
        authorTitle={titleOf(shown.author)}
        canAct={canAct}
        environmentId={environmentId}
        marks={marksByTarget.get(shown.id) ?? NO_MARKS}
        shown={shown}
      />
      {board?.arrows.flatMap((arrow) => {
        if (arrow.from !== shown.id) return [];
        const target = cardTitle(arrow.to);
        return (
          <p
            key={arrow.id}
            className={cn(
              "flex items-start gap-1.5 px-3 text-xs font-medium",
              INK_TEXT_CLASS[arrow.ink],
            )}
          >
            <ArrowRightIcon aria-hidden className="mt-px size-3.5 shrink-0" />
            <span className="min-w-0 wrap-anywhere" dir="auto">
              {[target, arrow.note].filter((part) => part !== null).join(": ")}
            </span>
          </p>
        );
      })}
    </li>
  );

  return (
    <ScrollArea className="flex-1" focusRing={false}>
      <ScrollAreaPrimitive.Content>
        <div data-testid="board-feed" className="mx-auto flex max-w-3xl flex-col gap-3 p-3 sm:p-5">
          {waiting.length > 0 ? <ul className="flex flex-col gap-3">{waiting.map(view)}</ul> : null}
          {board === null ? null : (
            <BoardTasks
              act={act}
              canAct={canAct}
              canAssemble={board.cards.length + board.tasks.length > 0}
              tasks={board.tasks}
              titleOf={titleOf}
            />
          )}
          {rest.length > 0 ? (
            <ul aria-label={gt`Cards`} className="flex flex-col gap-3">
              {rest.map(view)}
            </ul>
          ) : waiting.length === 0 ? (
            <Empty size="compact">
              <EmptyMedia variant="icon">
                <GalleryVerticalEndIcon />
              </EmptyMedia>
              <EmptyHeader>
                <EmptyTitle>
                  <T>No cards yet</T>
                </EmptyTitle>
                <EmptyDescription>
                  {board === null ? (
                    <T>
                      The board service does not answer here, so agents cannot put cards on a board.
                    </T>
                  ) : (
                    <T>
                      Reports, drawings and questions that agents put on the board appear here. Ask
                      an agent to put something on it.
                    </T>
                  )}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : null}
        </div>
      </ScrollAreaPrimitive.Content>
    </ScrollArea>
  );
}
