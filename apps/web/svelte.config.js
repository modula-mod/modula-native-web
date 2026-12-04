import adapter from "@sveltejs/adapter-static";

/** @type {import('@sveltejs/kit').Config} */
const config = {
  kit: {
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
