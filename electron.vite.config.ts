import { defineConfig } from "electron-vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
import { randomBytes } from "node:crypto";

const nonce = randomBytes(18).toString("base64");
export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    plugins: [
      react(),
      tailwind(),
      {
        name: "react-refresh-csp",
        apply: "serve",
        config: () => ({ html: { cspNonce: nonce } }),
        transformIndexHtml(html) {
          return html.replace(
            "default-src 'self';",
            `default-src 'self'; script-src 'self' 'nonce-${nonce}';`,
          );
        },
      },
    ],
  },
});
