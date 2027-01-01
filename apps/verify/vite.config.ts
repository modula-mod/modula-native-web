import { readFileSync } from "node:fs";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig, type Plugin } from "vite";

// verify.modula.digital is a third static target, and the only router-free
// one. That is a security choice, not a style one: SvelteKit's client
// keeps scroll positions and snapshots in browser session storage
// (node_modules/@sveltejs/kit/src/runtime/client/session-storage.js, read
// 2026-12-16), so a routes-verify tree could never honestly assert "no
// storage APIs". A single page with no router can, and
// scripts/assert-verify-build.mjs proves it on the built artifact. It also
// means there is no route for an application id to enter.
//
// The brand assets are the web app's own static tree — the real flower and
// traced lowercase wordmarks, one copy in the repo. The build assertion
// independently checks the allowlist. Other targets also have app icons
// and a manifest which must never ship with the review console.

const API_ORIGIN = "https://api.modula.digital";

/** The policy the built page carries itself. `frame-ancestors` cannot be
 *  set from a meta tag, so the hosting header still owes it — see
 *  docs/verify-console.md. */
export const VERIFY_CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  `connect-src ${API_ORIGIN}`,
  "base-uri 'none'",
  "form-action 'self'",
  "object-src 'none'",
  "manifest-src 'none'",
  "worker-src 'none'",
].join("; ");

function contentSecurityPolicy(): Plugin {
  return {
    name: "modula-verify-csp",
    apply: "build",
    transformIndexHtml() {
      return [
        {
          tag: "meta",
          attrs: {
            "http-equiv": "Content-Security-Policy",
            content: VERIFY_CONTENT_SECURITY_POLICY,
          },
          injectTo: "head-prepend" as const,
        },
      ];
    },
  };
}

export default defineConfig({
  plugins: [svelte(), contentSecurityPolicy(), {
    name: "verify-brand-assets",
    apply: "build",
    buildStart() {
      for (const fileName of ["modula-flower.png", "modula-wordmark.svg", "modula-wordmark-dark.svg"]) {
        const source = readFileSync(new URL(`../web/static/${fileName}`, import.meta.url));
        this.emitFile({ type: "asset", fileName, source });
      }
    },
  }],
  publicDir: false,
  build: {
    outDir: "build",
    emptyOutDir: true,
    sourcemap: false,
    // No preload polyfill and no inlined assets: what ships is the page, one
    // script, one stylesheet and the three brand files, all nameable.
    modulePreload: { polyfill: false },
    assetsInlineLimit: 0,
    target: "es2022",
  },
  preview: {
    port: 4175,
    strictPort: true,
    headers: {
      "Content-Security-Policy": `${VERIFY_CONTENT_SECURITY_POLICY}; frame-ancestors 'none'`,
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Cache-Control": "no-store",
    },
  },
});
