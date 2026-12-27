import { htmlRenderTheme } from "@t3tools/shared/htmlRender";
import { T3_CODE_DARK_THEME_COLORS } from "@t3tools/shared/themePalettes";

const THEME_VARIABLES = new Set(
  Object.keys(htmlRenderTheme(T3_CODE_DARK_THEME_COLORS, "dark").variables),
);

const namesIn = (markup: string, pattern: RegExp) =>
  new Set(Array.from(markup.matchAll(pattern), ([, name]) => name!));

/** Whether a page or drawing takes its colors from the app, and so is readable on dark and light. */
export const usesTheme = (markup: string) => {
  const own = namesIn(markup, /(--[\w-]+)\s*:/g);
  return [...namesIn(markup, /var\(\s*(--[\w-]+)/g)].some(
    (name) => THEME_VARIABLES.has(name) && !own.has(name),
  );
};
