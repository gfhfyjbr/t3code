import { ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  BOARD_MAX_TAKEN_TASKS,
  BoardCardTone,
  BoardInk,
  BoardMarkShape,
} from "@t3tools/contracts/board";
import { HTML_RENDER_LAYOUT_GUIDE, HTML_RENDER_THEME_GUIDE } from "@t3tools/shared/htmlRender";
import * as Schema from "effect/Schema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

const text = (maximum: number, description?: string) =>
  Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(maximum)).annotate(
    description === undefined ? {} : { description },
  );

// Agents see the schema of what they send, and that is the encoded side.
const session = Schema.optional(
  ThreadId.pipe(
    Schema.annotateEncoded({
      description:
        "Use another session's board: the id of any thread in it. Default: this session's board.",
    }),
  ),
);

export class BoardToolError extends Schema.TaggedError<BoardToolError>()("BoardToolError", {
  message: Schema.String,
}) {}

const BoardReadTool = Tool.make("board_read", {
  description:
    "Look at this session's board: the canvas next to the agents where they show things to the user and to each other. Lists cards, marks, arrows and tasks with their ids. Pass `card` for one card's full content, for example to build on another agent's report.",
  parameters: Schema.Struct({ card: Schema.optional(text(20)), session }),
  success: Schema.String,
  failure: BoardToolError,
})
  .annotate(Tool.Title, "Look at the board")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const PutParameters = Schema.Struct({
  title: text(120, "Shown above the card, so do not repeat it inside."),
  html: Schema.optional(text(1_000_000)),
  svg: Schema.optional(text(500_000)),
  markdown: Schema.optional(text(20_000)),
  path: Schema.optional(
    text(
      4_000,
      "Absolute path of an .html, .svg, .md or image file to show instead. A page brings the styles, scripts and images next to it along.",
    ),
  ),
  card: Schema.optional(text(20, "Id of the card to replace.")),
  tone: Schema.optional(
    BoardCardTone.annotate({
      description:
        "`event`: what set the work off. `result`: the final outcome, shown wide. Leave out for everything else.",
    }),
  ),
  session,
});

const BoardPutTool = Tool.make("board_put", {
  description: [
    "Put a card on the board for the user to look at: a report, a drawing, a picture or a short note. Use it for what is better seen than read in chat. The card appears at once next to you.",
    "Show the thing itself instead of describing it: a page you built by the `path` of its file, a screen by the `path` of a screenshot, numbers as a chart.",
    "Pass exactly one of `html`, `svg`, `markdown` or `path`. To change a card, pass its id as `card` instead of adding another one.",
    `HTML: self-contained, inline <style> and <script>; <img> may use absolute local paths. ${HTML_RENDER_LAYOUT_GUIDE} ${HTML_RENDER_THEME_GUIDE} Gray text is var(--muted-foreground), never var(--muted).`,
    "SVG: drawn straight on the canvas without a card, so give it a viewBox, no background, and theme variables for colors. Lines and frames in var(--foreground) or var(--muted-foreground): var(--border) is too faint there.",
  ].join("\n"),
  parameters: PutParameters,
  success: Schema.String,
  failure: BoardToolError,
}).annotate(Tool.Title, "Put a card on the board");

const BoardDrawTool = Tool.make("board_draw", {
  description:
    "Draw over the board by hand, to point the user at what matters. Mark a card with `on`, and with `around` exactly the words on it that matter. Or draw an arrow with `from` and `to`. Targets are card ids, or thread ids for agents.",
  parameters: Schema.Struct({
    on: Schema.optional(text(200)),
    around: Schema.optional(
      text(300, "Words exactly as they appear on the card. Leave out to mark the whole card."),
    ),
    shape: Schema.optional(BoardMarkShape.annotate({ description: "Default `circle`." })),
    from: Schema.optional(text(200)),
    to: Schema.optional(text(200)),
    note: Schema.optional(text(200, "A few handwritten words next to it.")),
    ink: Schema.optional(BoardInk.annotate({ description: "Default `red`." })),
    session,
  }),
  success: Schema.String,
  failure: BoardToolError,
}).annotate(Tool.Title, "Draw on the board");

const BoardAskTool = Tool.make("board_ask", {
  description:
    "Ask the user something on the board, with buttons for the likely answers. Use it when the choice depends on what is on the board; the user can also type an answer. Returns at once: the answer arrives later as a message in your thread. If you cannot go on without it, end your turn.",
  parameters: Schema.Struct({
    question: text(300),
    details: Schema.optional(text(4_000, "Markdown shown under the question.")),
    options: Schema.Array(text(120)).check(Schema.isMaxLength(8)),
    session,
  }),
  success: Schema.String,
  failure: BoardToolError,
}).annotate(Tool.Title, "Ask on the board");

const BoardTaskTool = Tool.make("board_task", {
  description: [
    "Share work through the board's task list, which the user watches and adds to.",
    "`add`: list work for any agent of the session. Unless you are the main agent, it is told and starts agents for it.",
    `\`take\`: claim a free task before you work on it, so nobody does it twice. At most ${BOARD_MAX_TAKEN_TASKS} are in progress at once.`,
    "`done` or `fail`: finish it with an `outcome`; put anything worth seeing on the board first.",
    "`release`: give a task back, or free one whose agent gave up.",
  ].join("\n"),
  parameters: Schema.Struct({
    action: Schema.Literals(["add", "take", "done", "fail", "release"]),
    task: Schema.optional(text(20, "The task's id. Every action except `add` needs it.")),
    tasks: Schema.optional(
      Schema.Array(
        Schema.Struct({
          title: text(200),
          details: Schema.optional(
            text(4_000, "What an agent who saw nothing else needs to know."),
          ),
        }),
      )
        .check(Schema.isMinLength(1), Schema.isMaxLength(20))
        .annotate({ description: "For `add`." }),
    ),
    outcome: Schema.optional(text(2_000, "For `done` and `fail`: a sentence for the user.")),
    session,
  }),
  success: Schema.String,
  failure: BoardToolError,
}).annotate(Tool.Title, "Work on board tasks");

const BoardRemoveTool = Tool.make("board_remove", {
  description:
    "Take cards, marks, arrows or tasks off the board, by id. Keep the board to what the user still needs.",
  parameters: Schema.Struct({
    ids: Schema.Array(text(20)).check(Schema.isMinLength(1), Schema.isMaxLength(100)),
    session,
  }),
  success: Schema.String,
  failure: BoardToolError,
}).annotate(Tool.Title, "Take things off the board");

export const BoardToolkit = Toolkit.make(
  BoardReadTool,
  BoardPutTool,
  BoardDrawTool,
  BoardAskTool,
  BoardTaskTool,
  BoardRemoveTool,
);

export const MAX_PAGE_LENGTH = 40_000_000;

/** What the tools send to the board service. `path` is read before, on the agent's side. */
export const AgentCall = Schema.Struct({
  thread: ThreadId,
  call: Schema.Union([
    Schema.Struct({ tool: Schema.Literal("board_read"), input: BoardReadTool.parametersSchema }),
    Schema.Struct({
      tool: Schema.Literal("board_put"),
      // By now the page's own files are in it, so it can be far longer than what an agent writes.
      input: Schema.Struct({
        ...PutParameters.fields,
        html: Schema.optional(text(MAX_PAGE_LENGTH)),
      }),
    }),
    Schema.Struct({ tool: Schema.Literal("board_draw"), input: BoardDrawTool.parametersSchema }),
    Schema.Struct({ tool: Schema.Literal("board_ask"), input: BoardAskTool.parametersSchema }),
    Schema.Struct({ tool: Schema.Literal("board_task"), input: BoardTaskTool.parametersSchema }),
    Schema.Struct({
      tool: Schema.Literal("board_remove"),
      input: BoardRemoveTool.parametersSchema,
    }),
  ]),
});
export type AgentCall = typeof AgentCall.Type;

export const AgentReply = Schema.Struct({ ok: Schema.Boolean, text: Schema.String });
