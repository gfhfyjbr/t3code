import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Base64 from "effect/encoding/Base64";

import { BoardToolError } from "./boardTools.ts";

const MAX_FILE_BYTES = 10 * 1024 * 1024;

const DATA_TYPES: Readonly<Record<string, string>> = {
  ".avif": "image/avif",
  ".gif": "image/gif",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

export const fail = (message: string) => Effect.fail(new BoardToolError({ message }));

export const readText = Effect.fn("pageFiles.readText")(function* (file: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  return yield* fileSystem
    .readFileString(file)
    .pipe(Effect.catch(() => fail(`${file} could not be read.`)));
});

export const dataUrl = Effect.fn("pageFiles.dataUrl")(function* (file: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const type = DATA_TYPES[path.extname(file).toLowerCase()];
  if (type === undefined) {
    return yield* fail(`${file} is not an image a page can show.`);
  }
  const bytes = yield* fileSystem
    .readFile(file)
    .pipe(Effect.catch(() => fail(`${file} could not be read.`)));
  if (bytes.length > MAX_FILE_BYTES) {
    return yield* fail(`${file} is larger than 10 MB.`);
  }
  return `data:${type};base64,${Base64.encode(bytes)}`;
});

const replaceEach = Effect.fn("pageFiles.replaceEach")(function* <E, R>(
  text: string,
  pattern: RegExp,
  replacement: (match: RegExpExecArray) => Effect.Effect<string, E, R>,
) {
  let result = "";
  let end = 0;
  for (const match of text.matchAll(pattern)) {
    result += text.slice(end, match.index) + (yield* replacement(match));
    end = match.index + match[0].length;
  }
  return result + text.slice(end);
});

const decoded = (address: string) => {
  try {
    return decodeURI(address);
  } catch {
    return address;
  }
};

const attributeOf = (tag: string, name: string) =>
  new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i")
    .exec(tag)
    ?.slice(1)
    .find((value) => value !== undefined);

/**
 * Puts the local files a page refers to inside it: on the board it has no access to this computer.
 * `directory` is the folder of a page that came from a file, and there a missing file is the page's
 * own matter.
 */
export const embedFiles = Effect.fn("pageFiles.embedFiles")(function* (
  html: string,
  directory: string | null,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  /** The file behind a reference, or nothing for a web address, a data URL or an anchor. */
  const fileOf = Effect.fn("pageFiles.fileOf")(function* (reference: string, base: string | null) {
    const address = reference.trim().replace(/^file:\/\//i, "");
    if (address === "" || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(address)) return undefined;
    const name = decoded(address.replace(/[?#].*$/, ""));
    // A built page names its files from the root of its site, which is the page's own folder.
    const folder = path.isAbsolute(name) ? directory : (base ?? directory);
    if (folder !== null) {
      const beside = path.join(folder, name);
      if (yield* fileSystem.exists(beside).pipe(Effect.orElseSucceed(() => false))) return beside;
    }
    return directory === null && path.isAbsolute(name) ? name : undefined;
  });

  const embedUrls = (css: string, base: string | null) =>
    replaceEach(css, /url\(\s*(["']?)([^"')]+)\1\s*\)/gi, ([whole, , reference]) =>
      Effect.gen(function* () {
        const file = yield* fileOf(reference!, base);
        if (file === undefined || DATA_TYPES[path.extname(file).toLowerCase()] === undefined) {
          return whole;
        }
        return `url("${yield* dataUrl(file)}")`;
      }),
    );

  const withStyles = yield* replaceEach(html, /<link\b[^>]*>/gi, ([tag]) =>
    Effect.gen(function* () {
      if (!/\bstylesheet\b/i.test(attributeOf(tag, "rel") ?? "")) return tag;
      const file = yield* fileOf(attributeOf(tag, "href") ?? "", null);
      if (file === undefined) return tag;
      return `<style>${yield* embedUrls(yield* readText(file), path.dirname(file))}</style>`;
    }),
  );
  const withOwnStyles = yield* replaceEach(
    withStyles,
    /(<style\b[^>]*>)([\s\S]*?)(<\/style\s*>)/gi,
    ([, open, css, close]) =>
      embedUrls(css!, null).pipe(Effect.map((embedded) => `${open}${embedded}${close}`)),
  );

  const deferred: Array<string> = [];
  const withScripts = yield* replaceEach(
    withOwnStyles,
    /<script\b[^>]*>\s*<\/script\s*>/gi,
    ([tag]) =>
      Effect.gen(function* () {
        const file = yield* fileOf(attributeOf(tag, "src") ?? "", null);
        if (file === undefined) return tag;
        const code = (yield* readText(file)).replace(/<\/(script)/gi, "<\\/$1");
        const type = attributeOf(tag, "type");
        const script = `<script${type === undefined ? "" : ` type="${type}"`}>${code}</script>`;
        // Inside a page `defer` does nothing, and the script would run before the page is there.
        if (type === "module" || !/\sdefer\b/i.test(tag)) return script;
        deferred.push(script);
        return "";
      }),
  );
  const end = withScripts.search(/<\/body\s*>/i);
  const page =
    end < 0
      ? `${withScripts}${deferred.join("")}`
      : `${withScripts.slice(0, end)}${deferred.join("")}${withScripts.slice(end)}`;

  return yield* replaceEach(page, /<img\b[^>]*>/gi, ([tag]) =>
    Effect.gen(function* () {
      const source = attributeOf(tag, "src");
      const file = source === undefined ? undefined : yield* fileOf(source, null);
      if (file === undefined) return tag;
      const url = yield* dataUrl(file);
      return tag.replace(/\ssrc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+)/i, () => ` src="${url}"`);
    }),
  );
});
