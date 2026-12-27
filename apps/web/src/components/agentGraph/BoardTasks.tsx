import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { BoardTask } from "@t3tools/contracts/board";
import { textDirection } from "@t3tools/shared/textDirection";
import { T, useGT } from "gt-react";
import {
  CircleCheckIcon,
  CircleDashedIcon,
  CircleDotIcon,
  CircleXIcon,
  CombineIcon,
  PlusIcon,
  RotateCcwIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { requestConfirmDialog } from "../../confirmDialog";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Spinner } from "../ui/spinner";
import { taskOrder } from "./board.logic";
import type { ActOnBoard } from "./useActOnBoard";

const TASKS_SHOWN_AT_FIRST = 8;

const STATE_ICONS = {
  free: { icon: CircleDashedIcon, className: "text-muted-foreground" },
  taken: { icon: CircleDotIcon, className: "text-info" },
  done: { icon: CircleCheckIcon, className: "text-success" },
  failed: { icon: CircleXIcon, className: "text-destructive" },
} as const;

/** The session's tasks. Adding one sends it to the main agent, which finds someone for it. */
export function BoardTasks({
  tasks,
  titleOf,
  canAct,
  canAssemble,
  act,
}: {
  readonly tasks: ReadonlyArray<BoardTask>;
  readonly titleOf: (threadId: ThreadId) => string | null;
  readonly canAct: boolean;
  /** Off while the board holds nothing to put together. */
  readonly canAssemble: boolean;
  readonly act: ActOnBoard;
}) {
  const gt = useGT();
  const [showAll, setShowAll] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState<"add" | "assemble" | null>(null);
  const ordered = taskOrder(tasks);
  const shown = showAll ? ordered : ordered.slice(0, TASKS_SHOWN_AT_FIRST);
  const done = tasks.filter((task) => task.state === "done").length;
  const title = draft.trim();

  const add = async () => {
    setBusy("add");
    if (await act({ type: "addTask", title })) setDraft("");
    setBusy(null);
  };
  const assemble = async () => {
    setBusy("assemble");
    await act({ type: "assemble" });
    setBusy(null);
  };

  return (
    <section
      aria-label={gt`Tasks`}
      className="flex flex-col gap-2 rounded-2xl border border-border bg-card p-3 shadow-sm"
    >
      <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
        <T>Tasks</T>
        {tasks.length > 0 ? (
          <span className="font-mono text-2xs font-normal tabular-nums text-muted-foreground">
            {done}/{tasks.length}
          </span>
        ) : null}
      </h3>
      {shown.length > 0 ? (
        <ul className="flex flex-col gap-1.5">
          {shown.map((task) => (
            <TaskRow key={task.id} act={act} canAct={canAct} task={task} titleOf={titleOf} />
          ))}
        </ul>
      ) : null}
      {ordered.length > shown.length ? (
        <span data-agent-graph-node-action="" className="flex">
          <Button size="xs" variant="ghost-muted" onClick={() => setShowAll(true)}>
            {gt`Show ${{ count: ordered.length - shown.length }} more`}
          </Button>
        </span>
      ) : null}
      {canAct ? (
        <div data-agent-graph-node-action="" className="flex flex-col gap-2">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (title !== "" && busy === null) void add();
            }}
          >
            <InputGroup>
              <InputGroupInput
                aria-label={gt`New task`}
                disabled={busy === "add"}
                maxLength={1_000}
                placeholder={gt`New task for the agents`}
                size="sm"
                value={draft}
                onChange={(event) => setDraft(event.currentTarget.value)}
              />
              <InputGroupAddon align="inline-end">
                <Button
                  aria-label={gt`Add the task`}
                  disabled={title === "" || busy !== null}
                  size="icon-xs"
                  type="submit"
                  variant="ghost"
                >
                  {busy === "add" ? <Spinner /> : <PlusIcon />}
                </Button>
              </InputGroupAddon>
            </InputGroup>
          </form>
          {canAssemble ? (
            <SharedTooltipTrigger
              render={
                <Button
                  disabled={busy !== null}
                  size="sm"
                  variant="outline"
                  onClick={() => void assemble()}
                />
              }
              label={gt`The main agent puts one result card together from everything on the board`}
            >
              {busy === "assemble" ? <Spinner /> : <CombineIcon />}
              <T context="button, asks the main agent for one summary card of the whole board">
                Put a result together
              </T>
            </SharedTooltipTrigger>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function TaskRow({
  task,
  titleOf,
  canAct,
  act,
}: {
  readonly task: BoardTask;
  readonly titleOf: (threadId: ThreadId) => string | null;
  readonly canAct: boolean;
  readonly act: ActOnBoard;
}) {
  const gt = useGT();
  const { icon: Icon, className } = STATE_ICONS[task.state];
  const agent = task.takenBy === null ? null : titleOf(task.takenBy);
  const remove = async () => {
    const confirmed =
      (await requestConfirmDialog(gt`Delete the task "${{ title: task.title }}"?`, {
        variant: "destructive",
      })) ?? true;
    if (confirmed) await act({ type: "remove", id: task.id });
  };
  return (
    <li
      data-board-task={task.id}
      className={cn(
        "group/board-task flex items-start gap-2 rounded-lg border bg-background px-2.5 py-1.5",
        task.state === "free" ? "border-dashed border-muted-foreground/50" : "border-border",
      )}
    >
      <Icon aria-hidden className={cn("mt-0.5 size-3.5 shrink-0", className)} />
      <div className="min-w-0 flex-1">
        <p
          className={cn(
            "text-xs leading-snug wrap-anywhere",
            task.state === "done" ? "text-muted-foreground" : "text-foreground",
          )}
          dir={textDirection(task.title)}
        >
          {task.title}
        </p>
        <p className="mt-0.5 text-2xs text-muted-foreground wrap-anywhere" dir="auto">
          {task.state === "free"
            ? gt({ context: "a task nobody works on yet" })`Free`
            : task.state === "taken"
              ? agent === null
                ? gt({ context: "a task an agent works on" })`In progress`
                : gt`${{ agent }} works on it`
              : (task.outcome ??
                (task.state === "done"
                  ? gt({ context: "a finished task" })`Done`
                  : gt({ context: "a task that did not work out" })`Failed`))}
        </p>
      </div>
      {canAct ? (
        <span
          data-agent-graph-node-action=""
          className="-me-1 flex shrink-0 opacity-0 transition-opacity group-focus-within/board-task:opacity-100 group-hover/board-task:opacity-100 pointer-coarse:opacity-100"
        >
          {task.state === "taken" || task.state === "failed" ? (
            <SharedTooltipTrigger
              render={
                <Button
                  aria-label={gt`Free up "${{ title: task.title }}" for another agent`}
                  size="icon-micro"
                  variant="ghost-muted"
                  onClick={() => void act({ type: "releaseTask", task: task.id })}
                >
                  <RotateCcwIcon />
                </Button>
              }
              label={gt`Free up for another agent`}
            />
          ) : null}
          <SharedTooltipTrigger
            render={
              <Button
                aria-label={gt`Delete the task "${{ title: task.title }}"`}
                size="icon-micro"
                variant="ghost-destructive"
                onClick={() => void remove()}
              >
                <XIcon />
              </Button>
            }
            label={gt`Delete task`}
          />
        </span>
      ) : null}
    </li>
  );
}
