import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// 開発サーバーは本物の Cloudflare につながない（remoteBindings: false）。ローカルの D1 だけを使う。
// 開発サーバーのときだけ DEV_LOGIN を Worker に渡し、localhost からの要求を Access なしで通す（src/worker/auth.ts）。本番のビルドには入れない。
export default defineConfig(({ command }) => ({
  server: { cors: false },
  plugins: [
    react(),
    cloudflare({
      remoteBindings: false,
      ...(command === "serve" ? { config: { vars: { DEV_LOGIN: "1" } } } : {}),
    }),
  ],
}));
