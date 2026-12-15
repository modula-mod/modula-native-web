import adapter from "@sveltejs/adapter-static";

// App-only build (2026-12-15 web overhaul): MODULA_APP_ONLY=1 builds the
// Modula app from src/routes-app alone, so the app artifact served from
// app.modula.digital contains no other site's routes, components or CSS.
// `npm run build:app` at the repo root is the reproducible command, and
// scripts/assert-app-build.mjs proves the inclusion/exclusion afterwards.
// Without the flag, behaviour is exactly as before (src/routes).
const appOnly = process.env.MODULA_APP_ONLY === "1";

/** @type {import('@sveltejs/kit').Config} */
const config = {
  kit: {
    ...(appOnly ? { files: { routes: "src/routes-app" } } : {}),
    // Static build: the Greenfield API is the backend, so the web client
    // needs no server. The app is served from app.modula.digital (D-W2:
    // hostname decided 2026-12-04; the hosting platform is still open).
    // `fallback` serves the SPA shell for client-side routes.
    adapter: adapter({
      pages: "build",
      assets: "build",
      fallback: "200.html",
      precompress: false,
      strict: true,
    }),
  },
};

export default config;
