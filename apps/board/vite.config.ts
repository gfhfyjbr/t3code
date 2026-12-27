import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    entry: { board: "src/main.ts" },
    outDir: "dist",
    platform: "node",
    // `install` copies this one file, so nothing may stay outside it.
    deps: { alwaysBundle: () => true, onlyBundle: false },
    outputOptions: { codeSplitting: false },
    clean: true,
  },
});
