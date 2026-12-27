import type { BoardMark } from "@t3tools/contracts/board";

export type DrawnMark = Pick<BoardMark, "id" | "around" | "shape" | "ink" | "note">;

const MARKS_METHOD = "t3-board/marks";

/**
 * Draws `marks` over `target` and returns how far down they reach. `layer` is an element of its own
 * that covers `target` from the top left. The board service also puts this function's source text
 * into agents' pages, so it must not use anything from outside its own body.
 */
export function drawBoardMarks(
  target: HTMLElement,
  layer: HTMLElement,
  marks: ReadonlyArray<DrawnMark>,
): number {
  const document = target.ownerDocument;
  const inks = {
    red: "var(--destructive)",
    green: "var(--success)",
    blue: "var(--info)",
    yellow: "var(--warning)",
  };
  layer.replaceChildren();
  if (marks.length === 0) return 0;

  const origin = layer.getBoundingClientRect();
  // The canvas scales its cards, and only the measured rectangles know.
  const scale = layer.offsetWidth > 0 ? origin.width / layer.offsetWidth : 1;
  const end = (target.getBoundingClientRect().top - origin.top) / scale + target.scrollHeight;

  const inLayer = (box: DOMRect) => ({
    left: (box.left - origin.left) / scale,
    top: (box.top - origin.top) / scale,
    right: (box.right - origin.left) / scale,
    bottom: (box.bottom - origin.top) / scale,
  });

  // Blocks such as table cells have no space between their texts, so whitespace never counts.
  let text = "";
  const places: Array<readonly [node: Text, offset: number]> = [];
  const written: Array<ReturnType<typeof inLayer>> = [];
  if (marks.some((mark) => mark.around !== null)) {
    const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
    const line = document.createRange();
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      if (layer.contains(node) || node.parentElement?.closest("script, style, template")) continue;
      if (node.data.trim() === "") continue;
      line.selectNodeContents(node);
      written.push(...Array.from(line.getClientRects(), inLayer));
      for (let offset = 0; offset < node.data.length; offset += 1) {
        if (/\s/.test(node.data[offset]!)) continue;
        const letters = node.data[offset]!.toLowerCase();
        text += letters;
        for (let index = 0; index < letters.length; index += 1) places.push([node, offset]);
      }
    }
  }
  const boxesAround = (around: string | null) => {
    const wanted = (around ?? "").replace(/\s+/g, "").toLowerCase();
    let at = wanted === "" ? -1 : text.indexOf(wanted);
    while (at >= 0) {
      const first = places[at]!;
      const last = places[at + wanted.length - 1]!;
      const range = document.createRange();
      range.setStart(first[0], first[1]);
      range.setEnd(last[0], last[1] + 1);
      const boxes = Array.from(range.getClientRects()).filter((box) => box.width * box.height > 0);
      if (boxes.length > 0) return boxes;
      // A hidden copy, such as a closed tab. Look further.
      at = text.indexOf(wanted, at + 1);
    }
    return [target.getBoundingClientRect()];
  };

  const svgNamespace = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNamespace, "svg");
  svg.style.cssText = "position:absolute;left:0;top:0;width:1px;height:1px;overflow:visible";
  layer.append(svg);

  let lowest = 0;
  for (const mark of marks) {
    const boxes = boxesAround(mark.around).map(inLayer);
    const left = Math.min(...boxes.map((box) => box.left));
    const top = Math.min(...boxes.map((box) => box.top));
    const right = Math.max(...boxes.map((box) => box.right));
    const bottom = Math.max(...boxes.map((box) => box.bottom));
    // The words are in a part of the card that a preview cuts off.
    if (top >= end) continue;

    // The same mark always wobbles the same way, or it would twitch on every redraw.
    let seed = 11;
    for (const letter of mark.id) seed = (seed * 31 + letter.charCodeAt(0)) % 2147483647;
    const wobble = (amount: number) => {
      seed = (seed * 48271) % 2147483647;
      return (seed / 2147483647 - 0.5) * 2 * amount;
    };

    const strokes: Array<string> = [];
    if (mark.shape === "underline") {
      for (const box of boxes) {
        const middle = (box.left + box.right) / 2 + wobble(10);
        const y = box.bottom + 2;
        strokes.push(
          `M${box.left - 3} ${y + wobble(1.5)}Q${middle} ${y + 2 + wobble(2.5)} ${box.right + 4} ${y + wobble(1.5)}`,
        );
      }
    } else if (mark.shape === "cross") {
      strokes.push(
        `M${left - 4} ${top - 2 + wobble(2)}Q${(left + right) / 2 + wobble(6)} ${(top + bottom) / 2 + wobble(4)} ${right + 5} ${bottom + 3 + wobble(2)}`,
        `M${right + 4} ${top - 3 + wobble(2)}Q${(left + right) / 2 + wobble(6)} ${(top + bottom) / 2 + wobble(4)} ${left - 5} ${bottom + 2 + wobble(2)}`,
      );
    } else {
      // A loop squarer than an ellipse stays close to wide text, and its end overshoots its start.
      const steps = 26;
      const radiusX = (right - left) / 2 + 9;
      const radiusY = (bottom - top) / 2 + 7;
      const points: Array<readonly [number, number]> = [];
      for (let step = 0; step <= steps; step += 1) {
        const angle = -2.3 + (Math.PI * 2.12 * step) / steps;
        const drift = 1 + (step / steps) * 0.05;
        const bend = (value: number) => Math.sign(value) * Math.sqrt(Math.abs(value));
        points.push([
          (left + right) / 2 + bend(Math.cos(angle)) * radiusX * drift + wobble(1.6),
          (top + bottom) / 2 + bend(Math.sin(angle)) * radiusY * drift + wobble(1.6),
        ]);
      }
      let path = `M${points[0]![0]} ${points[0]![1]}`;
      for (let index = 1; index < points.length - 1; index += 1) {
        const [x, y] = points[index]!;
        const [nextX, nextY] = points[index + 1]!;
        path += `Q${x} ${y} ${(x + nextX) / 2} ${(y + nextY) / 2}`;
      }
      strokes.push(path);
    }
    for (const stroke of strokes) {
      const path = document.createElementNS(svgNamespace, "path");
      path.setAttribute("d", stroke);
      path.style.cssText = `fill:none;stroke:${inks[mark.ink]};stroke-width:2.6;stroke-linecap:round;stroke-linejoin:round`;
      svg.append(path);
    }
    lowest = Math.max(lowest, bottom + 12);

    if (mark.note !== null) {
      const note = document.createElement("div");
      note.dir = "auto";
      note.textContent = mark.note;
      note.style.cssText = `position:absolute;left:0;top:0;width:max-content;max-width:${Math.min(240, layer.offsetWidth)}px;padding:1px 7px;border-radius:7px;background:color-mix(in srgb,var(--background) 90%,transparent);color:${inks[mark.ink]};font:600 14px/1.35 var(--font-sans,system-ui);overflow-wrap:anywhere;transform:rotate(-1.2deg);transform-origin:0 50%`;
      layer.append(note);
      const [width, height] = [note.offsetWidth, note.offsetHeight];
      const lastLeft = Math.max(0, layer.offsetWidth - width);
      const beside = (top + bottom - height) / 2;
      const below = Math.min(lastLeft, Math.max(0, left - 4));
      const spots = [[below, bottom + 13]];
      for (let x = right + 18; x <= lastLeft; x += 24) spots.push([x, beside]);
      spots.push([left - 18 - width, beside], [below, top - 11 - height]);
      // The words on the card matter more than the order of the spots.
      const covered = ([x, y]: Array<number>) =>
        x! < 0 || y! < 0
          ? Infinity
          : written.reduce(
              (sum, box) =>
                sum +
                Math.max(0, Math.min(box.right, x! + width) - Math.max(box.left, x!)) *
                  Math.max(0, Math.min(box.bottom, y! + height) - Math.max(box.top, y!)),
              0,
            );
      const [x, y] = spots.reduce((best, spot) => (covered(spot) < covered(best) ? spot : best));
      note.style.left = `${x}px`;
      note.style.top = `${y}px`;
      written.push({ left: x!, top: y!, right: x! + width, bottom: y! + height });
      lowest = Math.max(lowest, note.offsetTop + note.offsetHeight + 4);
    }
  }
  return lowest;
}

/** Posted to a page that carries `BOARD_MARKS_PAGE_SCRIPT`. */
export function boardMarksMessage(marks: ReadonlyArray<DrawnMark>) {
  return { method: MARKS_METHOD, marks } as const;
}

/** Lets an agent's page draw the marks its host posts, around texts only the page can locate. */
export const BOARD_MARKS_PAGE_SCRIPT = `<script>(() => {
const draw = ${drawBoardMarks.toString()};
const layer = document.createElement("div");
layer.style.cssText = "position:absolute;left:0;top:0;width:100%;height:0;z-index:2147483647;pointer-events:none";
let marks = [];
const paint = () => {
  if (marks.length > 0 && !layer.isConnected) document.body.append(layer);
  if (!layer.isConnected) return;
  const lowest = draw(document.body, layer, marks) + layer.getBoundingClientRect().top;
  const missing = Math.ceil(lowest - document.body.getBoundingClientRect().bottom);
  // The page reports its height when the content of <html> grows, which its padding is not part of.
  document.body.style.marginBottom = missing > 0 ? missing + "px" : "";
};
addEventListener("message", (event) => {
  if (event.source !== parent || event.data?.method !== ${JSON.stringify(MARKS_METHOD)}) return;
  marks = event.data.marks;
  paint();
});
addEventListener("load", () => new ResizeObserver(paint).observe(document.body));
})()</script>`;
