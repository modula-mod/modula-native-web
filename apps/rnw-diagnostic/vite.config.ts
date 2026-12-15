import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { contributionContentSecurityPolicy } from "../../packages/rn-host/src/iframe-host";

// The contribution is served from its own origin, never the shell's. In
// development that is a second localhost port — a distinct origin, so the
// sandbox boundary is real. In production each contribution gets its own
// https origin, cookieless, with the preview CSP below as a header.
const shellOrigin = process.env.MODULA_SHELL_ORIGIN ?? "http://localhost:5173";

export default defineConfig(({ command }) => ({
  plugins: [react()],
  resolve: {
    // One React Native source: `react-native` is React Native Web here.
    alias: { "react-native": "react-native-web" },
  },
  define: { __DEV__: JSON.stringify(command !== "build") },
  server: {
    port: 5174,
    strictPort: true,
    headers: {
      // Development only: Vite's HMR needs its websocket and inline
      // preamble. The built contribution gets the production policy.
      "Content-Security-Policy":
        "default-src 'none'; script-src 'self' 'unsafe-inline'; " +
        "style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; " +
        `connect-src 'self' ws://localhost:5174; object-src 'none'; base-uri 'none'; ` +
        `form-action 'none'; frame-ancestors ${shellOrigin}`,
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    },
  },
  preview: {
    port: 5174,
    strictPort: true,
    headers: {
      "Content-Security-Policy": contributionContentSecurityPolicy(shellOrigin),
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    },
  },
}));
