import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwind()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    // Keep the workspace's private artifacts outside the consumer dev server.
    fs: {
      deny: [
        ".env",
        ".env.*",
        "*.{crt,pem}",
        "**/.git/**",
        "**/evals/**",
        "**/docs/**",
        "**/data/raw/**",
        "**/*.zip",
      ],
    },
    proxy: {
      "^/api/":
        "http://127.0.0.1:" +
        (loadEnv(mode, process.cwd(), "PORT").PORT || 4100),
    },
  },
}));
