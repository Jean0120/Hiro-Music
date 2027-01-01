import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
import { readFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync("./package.json", "utf8")) as {
  version: string;
};
export default defineConfig({
  root: "src/renderer",
  envDir: "../..",
  base: "./",
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  build: { outDir: "../../dist/android", emptyOutDir: true },
  plugins: [
    react(),
    tailwind(),
    {
      name: "android-entry",
      transformIndexHtml: {
        order: "pre",
        handler(html) {
          return html
            .replace("/src/main.tsx", "/src/android.ts")
            .replace("initial-scale=1", "initial-scale=1, viewport-fit=cover")
            .replace(
              "media-src hiromusic:",
              "media-src 'self' blob: hiromusic:",
            )
            .replace(
              "connect-src 'self'",
              "connect-src 'self' https://www.youtube.com https://music.youtube.com https://open.spotify.com https://lrclib.net https://amp.shazam.com",
            );
        },
      },
    },
  ],
});
