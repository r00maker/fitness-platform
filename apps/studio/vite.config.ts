import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The studio app: what owners, Front of House and instructors use (the preview in preview/ is its design).
export default defineConfig({
  plugins: [react()],
  server: { port: 5175 },
  build: { target: ["es2020", "safari16", "chrome100"], sourcemap: false },
  test: { environment: "jsdom" },
} as Parameters<typeof defineConfig>[0]);
