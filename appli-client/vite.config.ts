// Sika customer app (design from github.com/jordyorel/structure-first-canvas), built as a
// single-page app served by the SIKA SUITE server under /app/ (see server.js).
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import tsconfigPaths from "vite-tsconfig-paths";

export default defineConfig({
  base: "/app/",
  plugins: [tanstackRouter({ target: "react", autoCodeSplitting: true }), react(), tailwindcss(), tsconfigPaths()],
  build: { outDir: "../public/app", emptyOutDir: true },
  server: { port: 5174 },
});
