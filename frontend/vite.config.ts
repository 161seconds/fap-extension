import { defineConfig } from "vite";

export default defineConfig(({ mode }) => ({
  base: "./",
  build: mode === "reader"
    ? {
      emptyOutDir: false,
      copyPublicDir: false,
      lib: {
        entry: "src/app/reader.ts",
        name: "FapReader",
        formats: ["iife"],
        fileName: () => "reader.js",
      },
    }
    : {
      rollupOptions: {
        input: { popup: "index.html", background: "src/app/background.ts" },
        output: { entryFileNames: "[name].js" },
      },
    },
}));
