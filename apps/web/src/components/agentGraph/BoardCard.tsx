import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { BoardCard, BoardCardContent, BoardMark } from "@t3tools/contracts/board";
import { boardMarksMessage } from "@t3tools/shared/boardMarks";
import { HTML_RENDER_FULLSCREEN_PARAM } from "@t3tools/shared/htmlRender";
import { textDirection } from "@t3tools/shared/textDirection";
import { T, useGT } from "gt-react";
import { ArrowUpIcon, CheckIcon, XIcon } from "lucide-react";
import { memo, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

import { requestConfirmDialog } from "../../confirmDialog";
import { useHtmlRenderTheme } from "../../hooks/useHtmlRenderTheme";
import { cn } from "../../lib/utils";
import { boardPageUrl } from "../../state/board";
import ChatMarkdown from "../ChatMarkdown";
import { HtmlRenderFrame } from "../chat/HtmlRenderFrame";
import { HtmlRenderDocument } from "../files/BrowserDocumentFrame";
import { RelativeTime } from "../RelativeTime";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { Spinner } from "../ui/spinner";
import { BoardMarks } from "./BoardInk";
import { isDrawnByPage, type ShownCard } from "./board.logic";
import type { ActOnBoard } from "./useActOnBoard";

const UNMEASURED_PAGE_HEIGHT = 180;

interface CardProps {
  readonly environmentId: EnvironmentId;
  readonly shown: ShownCard;
  readonly marks: ReadonlyArray<BoardMark>;
  /** Null when nothing is known about the agent any more. */
  readonly authorTitle: string | null;
  readonly canAct: boolean;
  readonly act: ActOnBoard;
}

const titleOf = (shown: ShownCard) =>
  shown.kind === "card" ? shown.card.title : shown.render.title;

/** One card. With `onOpen` it shows only the top of a long one, and opens on a click. */
export const BoardCardView = memo(function BoardCardView({
  onOpen,
  ...props
}: CardProps & { readonly onOpen?: (id: string) => void }) {
  const gt = useGT();
  const { shown, marks, canAct, act } = props;
  const title = titleOf(shown);
  const content = shown.kind === "card" ? shown.card.content : null;
  const drawing = content?.type === "page" && content.drawing;
  const outside = marks.filter((mark) => !isDrawnByPage(shown, mark));
  const paper = usePaper();

  const remove = async () => {
    const confirmed =
      (await requestConfirmDialog(gt`Take "${{ title }}" off the board?`, {
        variant: "destructive",
      })) ?? true;
    if (confirmed) await act({ type: "remove", id: shown.id });
  };

  return (
    <div className="relative transition-opacity duration-300 starting:opacity-0">
      <article
        data-board-card={shown.id}
        style={paper}
        className={cn(
          "group/board-card overflow-hidden rounded-2xl border",
          drawing ? "border-transparent" : "bg-background shadow-sm",
          !drawing && borderClass(shown),
        )}
      >
        <header className="flex items-start gap-2 px-3 pt-2.5 pb-1.5">
          <div className="min-w-0 flex-1">
            <h3 className="text-sm leading-snug font-semibold text-foreground">
              {onOpen === undefined ? (
                <span className="block wrap-anywhere" dir={textDirection(title)}>
                  {title}
                </span>
              ) : (
                <button
                  type="button"
                  className="-mx-1 block cursor-pointer rounded-sm px-1 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                  onClick={() => onOpen(shown.id)}
                >
                  <span className="line-clamp-2" dir={textDirection(title)}>
                    {title}
                  </span>
                </button>
              )}
            </h3>
            <CardByline authorTitle={props.authorTitle} at={shown.at} />
          </div>
          {shown.kind === "card" ? <CardTag card={shown.card} /> : null}
          {canAct && shown.kind === "card" ? (
            <span
              data-agent-graph-node-action=""
              className="-me-1 opacity-0 transition-opacity group-focus-within/board-card:opacity-100 group-hover/board-card:opacity-100 pointer-coarse:opacity-100"
            >
              <Button
                aria-label={gt`Take "${{ title }}" off the board`}
                size="icon-micro"
                variant="ghost-destructive"
                onClick={() => void remove()}
              >
                <XIcon />
              </Button>
            </span>
          ) : null}
        </header>
        {onOpen === undefined || drawing ? (
          <div inert={onOpen !== undefined}>
            <CardBody {...props} />
          </div>
        ) : content?.type === "question" ? (
          <CardBody {...props} />
        ) : (
          <div inert className="relative max-h-115 overflow-hidden">
            <CardBody {...props} />
            {/* Lies below the end of a card that fits. */}
            <div className="absolute inset-x-0 top-99 h-16 bg-linear-to-t from-background to-transparent" />
          </div>
        )}
      </article>
      {outside.length > 0 ? <BoardMarks marks={outside} /> : null}
    </div>
  );
});

/** Agents' pages paint the app's plain background, which the workspace around them can tint. */
function usePaper(): CSSProperties {
  const { variables } = useHtmlRenderTheme();
  return { "--background": variables["--background"] } as CSSProperties;
}

function borderClass(shown: ShownCard): string {
  if (shown.kind === "render") return "border-border";
  const { content, tone } = shown.card;
  if (content.type === "question") {
    return content.answer === null ? "border-warning/75" : "border-success/50";
  }
  if (tone === "result") return "border-success/65";
  return tone === "event" ? "border-dashed border-muted-foreground/60" : "border-border";
}

function CardByline({
  authorTitle,
  at,
}: {
  readonly authorTitle: string | null;
  readonly at: string;
}) {
  return (
    <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-2xs font-normal text-muted-foreground">
      {authorTitle === null ? null : (
        <>
          <span className="truncate" dir="auto">
            {authorTitle}
          </span>
          <span aria-hidden>·</span>
        </>
      )}
      <span className="shrink-0 tabular-nums">
        <RelativeTime timestamp={at} />
      </span>
    </p>
  );
}

function CardTag({ card }: { readonly card: BoardCard }) {
  if (card.content.type === "question") {
    return card.content.answer === null ? (
      <Badge size="sm" variant="warning">
        <T context="tag on a question card that waits for the user">Waits for you</T>
      </Badge>
    ) : (
      <Badge size="sm" variant="success">
        <T context="tag on a question card">Answered</T>
      </Badge>
    );
  }
  if (card.tone === "result") {
    return (
      <Badge size="sm" variant="success">
        <T context="tag on the card with the final outcome">Result</T>
      </Badge>
    );
  }
  return card.tone === "event" ? (
    <Badge size="sm" variant="outline">
      <T context="tag on the card of what set the work off">Event</T>
    </Badge>
  ) : null;
}

function CardBody({
  shown,
  marks,
  environmentId,
  canAct,
  act,
  onEscape,
}: CardProps & { readonly onEscape?: () => void }): ReactNode {
  if (shown.kind === "render") {
    return (
      <div className="px-1 pb-1">
        <HtmlRenderFrame
          environmentId={environmentId}
          htmlRender={shown.render}
          threadRef={undefined}
        />
      </div>
    );
  }
  const { card } = shown;
  const { content } = card;
  switch (content.type) {
    case "page":
      return (
        <div className={cn("mx-1 mb-1", !content.drawing && "overflow-hidden rounded-xl")}>
          <BoardPage
            key={content.path}
            path={content.path}
            title={card.title}
            marks={marks.filter((mark) => isDrawnByPage(shown, mark))}
            {...(onEscape === undefined ? {} : { onEscape })}
          />
        </div>
      );
    case "note":
      return (
        <div className="px-3 pb-3">
          <Markdown environmentId={environmentId} text={content.markdown} />
        </div>
      );
    case "question":
      return (
        <div className="flex flex-col gap-2.5 px-3 pb-3">
          {content.details === null ? null : (
            <Markdown environmentId={environmentId} text={content.details} />
          )}
          <Question card={card.id} content={content} canAct={canAct} act={act} />
        </div>
      );
  }
}

function Markdown({
  environmentId,
  text,
}: {
  readonly environmentId: EnvironmentId;
  readonly text: string;
}) {
  return (
    <ChatMarkdown
      className="text-sm"
      cwd={undefined}
      environmentId={environmentId}
      parseRawHtml={false}
      text={text}
    />
  );
}

function BoardPage({
  path,
  title,
  marks,
  onEscape,
}: {
  readonly path: string;
  readonly title: string;
  readonly marks: ReadonlyArray<BoardMark>;
  readonly onEscape?: () => void;
}) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState<number | null>(null);
  const [ready, setReady] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the marks to the sandboxed page, the only one that can find the words they go around
  useEffect(() => {
    if (ready) frameRef.current?.contentWindow?.postMessage(boardMarksMessage(marks), "*");
  }, [marks, ready]);
  return (
    <div className="relative" style={{ height: height ?? UNMEASURED_PAGE_HEIGHT }}>
      <HtmlRenderDocument
        frameRef={frameRef}
        src={`${boardPageUrl(path)}${onEscape === undefined ? "" : `?${HTML_RENDER_FULLSCREEN_PARAM}=`}`}
        title={title}
        className="block size-full"
        awaitingHeight={height === null}
        onContentHeight={setHeight}
        onComplete={() => setReady(true)}
        {...(onEscape === undefined ? {} : { onUnhandledEscape: onEscape })}
      />
    </div>
  );
}

function Question({
  card,
  content,
  canAct,
  act,
}: {
  readonly card: string;
  readonly content: Extract<BoardCardContent, { readonly type: "question" }>;
  readonly canAct: boolean;
  readonly act: ActOnBoard;
}) {
  const gt = useGT();
  const [ownAnswer, setOwnAnswer] = useState("");
  const [sending, setSending] = useState<string | null>(null);

  if (content.answer !== null) {
    return (
      <p className="flex items-start gap-2 rounded-lg bg-success/10 px-2.5 py-2 text-sm text-foreground">
        <CheckIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
        <span className="min-w-0 wrap-anywhere" dir="auto">
          {content.answer}
        </span>
      </p>
    );
  }
  const answer = async (text: string) => {
    setSending(text);
    await act({ type: "answer", card, answer: text });
    setSending(null);
  };
  const typed = ownAnswer.trim();
  return (
    <div data-agent-graph-node-action="" className="flex flex-col gap-1.5">
      {content.options.map((option) => (
        <Button
          key={option}
          disabled={!canAct || sending !== null}
          size="sm-multiline"
          variant="outline"
          onClick={() => void answer(option)}
        >
          <span className="min-w-0 flex-1 text-start wrap-anywhere" dir="auto">
            {option}
          </span>
          {sending === option ? <Spinner size="sm" /> : null}
        </Button>
      ))}
      {canAct ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (typed !== "" && sending === null) void answer(typed);
          }}
        >
          <InputGroup>
            <InputGroupInput
              aria-label={gt`Your own answer`}
              disabled={sending !== null}
              maxLength={4_000}
              placeholder={gt`Your own answer`}
              size="sm"
              value={ownAnswer}
              onChange={(event) => setOwnAnswer(event.currentTarget.value)}
            />
            <InputGroupAddon align="inline-end">
              <Button
                aria-label={gt`Send the answer`}
                disabled={typed === "" || sending !== null}
                size="icon-xs"
                type="submit"
                variant="ghost"
              >
                {sending !== null && sending === typed ? <Spinner /> : <ArrowUpIcon />}
              </Button>
            </InputGroupAddon>
          </InputGroup>
        </form>
      ) : null}
    </div>
  );
}

/** A card in full, over the canvas. */
export function BoardCardDialog({
  onClose,
  ...props
}: CardProps & { readonly onClose: () => void }) {
  const { shown, marks } = props;
  const title = titleOf(shown);
  const outside = marks.filter(
    (mark) => !isDrawnByPage(shown, mark) && (mark.around !== null || mark.note !== null),
  );
  const paper = usePaper();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogPopup className="max-w-3xl">
        <DialogHeader>
          <DialogTitle dir={textDirection(title)}>{title}</DialogTitle>
          <DialogDescription render={<div />}>
            <CardByline authorTitle={props.authorTitle} at={shown.at} />
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="relative">
            <div className="rounded-lg bg-background pt-2" style={paper}>
              <CardBody {...props} onEscape={onClose} />
            </div>
            {outside.length > 0 ? <BoardMarks marks={outside} /> : null}
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
