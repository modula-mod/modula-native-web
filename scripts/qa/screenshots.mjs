// Screenshot + DOM QA harness for the built web app (B15, web v4).
//
//   npm run build:app && node scripts/qa/screenshots.mjs [--out dir] [--quick]
//
// FIXTURE PROOF ONLY. The Greenfield API is intercepted in the browser and
// never contacted: by default the public catalogue answers empty and every
// other API route is recorded as unhandled and answered 404, so a shot can
// never quietly contain production data or claim the API works. A slice that
// needs signed-in shots supplies its own intercepted fixture:
//
//   QA_FIXTURE=/path/to/fixture.mjs node scripts/qa/screenshots.mjs
//
// where the module may export `handle(route, url)` (return true when it has
// fulfilled the request), `setup(page, scenario)` (sign in through the UI,
// open a panel, …) and `scenarios` (extra {name, path, ...} rows). Fixture
// people and content must be invented and the output README says so.
//
// Every shot is logged with route, viewport, theme, direction, motion,
// scrollWidth/innerWidth, console and page errors, unhandled API routes,
// boot API request count, sub-44px targets, invisible focusable controls and
// visible <h1> count. Exit 1 on overflow, console/page errors, or a target
// under 44px that is not in KNOWN_SMALL below. Andrei's eye stays the visual
// gate; this only catches what a machine can honestly catch.
import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

const args = process.argv.slice(2);
const quick = args.includes("--quick");
const outAt = args.indexOf("--out");
const OUT = resolve(outAt >= 0 ? args[outAt + 1] : "qa-shots");
const BUILD = resolve(process.env.QA_BUILD || "apps/web/build");
if (!existsSync(join(BUILD, "index.html"))) {
  console.error(`no build at ${BUILD} — run npm run build:app first`);
  process.exit(2);
}
const fixture = process.env.QA_FIXTURE
  ? await import(pathToFileURL(resolve(process.env.QA_FIXTURE)).href) : {};

// Interactive elements allowed under 44px, by exact accessible name, each
// with a reason. Empty on purpose: the design map says every target >= 44px,
// and an exception should be a argued line here, not a lowered gate.
const KNOWN_SMALL = new Set([]);

const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml" };
const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://qa").pathname);
  const candidates = path === "/" ? ["index.html"]
    : [path.slice(1), `${path.slice(1)}.html`, "200.html"];
  for (const c of candidates) {
    try {
      const body = await readFile(join(BUILD, c));
      res.writeHead(200, { "content-type": MIME[extname(c)] || "application/octet-stream" });
      return res.end(body);
    } catch { /* next candidate */ }
  }
  res.writeHead(404); res.end("not found");
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = `http://127.0.0.1:${server.address().port}`;

const VIEWPORTS = {
  desktop: { width: 1440, height: 900 },
  tablet: { width: 1024, height: 768 },
  mobile: { width: 390, height: 844 },
  narrow: { width: 320, height: 700 },
};
const base = [
  { name: "entry-desktop", path: "/", viewport: "desktop" },
  { name: "entry-mobile", path: "/", viewport: "mobile" },
  { name: "entry-narrow-320", path: "/", viewport: "narrow" },
  { name: "sign-in-desktop", path: "/sign-in", viewport: "desktop" },
  { name: "sign-in-mobile", path: "/sign-in", viewport: "mobile" },
  { name: "forgot-mobile", path: "/forgot-password", viewport: "mobile" },
];
const full = quick ? base : [
  ...base,
  { name: "entry-tablet", path: "/", viewport: "tablet" },
  // All eight themes on one surface; OLED and paper again on mobile, where
  // the blur tail and wordmark variant are easiest to get wrong.
  ...["light", "paper", "dark", "dim", "oled", "midnight", "forest", "plum"]
    .map((theme) => ({ name: `entry-theme-${theme}`, path: "/", viewport: "desktop", theme })),
  { name: "entry-theme-oled-mobile", path: "/", viewport: "mobile", theme: "oled" },
  { name: "entry-theme-paper-mobile", path: "/", viewport: "mobile", theme: "paper" },
  { name: "entry-rtl", path: "/", viewport: "desktop", dir: "rtl" },
  { name: "sign-in-rtl-mobile", path: "/sign-in", viewport: "mobile", dir: "rtl" },
  { name: "entry-reduced-motion", path: "/", viewport: "desktop", reducedMotion: "reduce" },
  { name: "entry-zoom-200", path: "/", viewport: "desktop", zoom: 2 },
];
const scenarios = [...full, ...(fixture.scenarios ?? [])];

const executablePath = process.env.QA_CHROME
  || ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find(existsSync);
const browser = await chromium.launch({ executablePath, args: ["--no-sandbox"] });
await mkdir(OUT, { recursive: true });
const log = [];
let failures = 0;

for (const s of scenarios) {
  const vp = VIEWPORTS[s.viewport] ?? VIEWPORTS.desktop;
  const context = await browser.newContext({
    viewport: s.zoom ? { width: Math.round(vp.width / s.zoom), height: Math.round(vp.height / s.zoom) } : vp,
    deviceScaleFactor: s.zoom ?? 1,
    reducedMotion: s.reducedMotion ?? "no-preference",
    locale: "en-GB",
  });
  const page = await context.newPage();
  const consoleErrors = [], pageErrors = [], unhandled = [];
  let apiRequests = 0;
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text().slice(0, 200)); });
  page.on("pageerror", (e) => pageErrors.push(String(e).slice(0, 200)));
  await page.route("https://api.modula.digital/**", async (route) => {
    apiRequests += 1;
    const url = new URL(route.request().url());
    if (fixture.handle && await fixture.handle(route, url)) return;
    if (url.pathname === "/v1/registry/products") {
      return route.fulfill({ status: 200, contentType: "application/json",
        body: JSON.stringify({ items: [], nextCursor: null, hasMore: false }) });
    }
    unhandled.push(`${route.request().method()} ${url.pathname}`);
    return route.fulfill({ status: 404, contentType: "application/json",
      body: JSON.stringify({ error: { code: "QA_UNHANDLED", message: "No QA fixture for this route." } }) });
  });
  await page.goto(origin + s.path, { waitUntil: "networkidle" }).catch(() => {});
  if (fixture.setup) await fixture.setup(page, s);
  if (s.theme || s.dir) {
    await page.evaluate(({ theme, dir }) => {
      if (theme) document.documentElement.dataset.theme = theme;
      if (dir) document.documentElement.dir = dir;
    }, s);
  }
  await page.waitForTimeout(250);
  const dom = await page.evaluate(() => {
    const visible = (el) => {
      const r = el.getBoundingClientRect(), st = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && st.visibility !== "hidden" && st.display !== "none";
    };
    const name = (el) => (el.getAttribute("aria-label") || el.textContent || el.tagName).trim().replace(/\s+/g, " ").slice(0, 60);
    const interactive = [...document.querySelectorAll("button, a[href], input, select, textarea, [role=button], [tabindex]")]
      .filter((el) => !el.disabled && el.tabIndex >= 0);
    return {
      title: document.title,
      h1: [...document.querySelectorAll("h1")].filter(visible).map((e) => e.textContent.trim().slice(0, 60)),
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      smallTargets: interactive.filter(visible).map((el) => {
        const r = el.getBoundingClientRect();
        return { name: name(el), w: Math.round(r.width), h: Math.round(r.height) };
      }).filter((t) => t.w < 44 || t.h < 44),
      // Focusable but invisible: the hidden-tab-bar class of bug.
      invisibleFocusable: interactive.filter((el) => {
        const st = getComputedStyle(el);
        return Number(st.opacity) === 0 || st.visibility === "hidden";
      }).map(name),
      imagesWithoutAlt: [...document.images].filter((i) => !i.hasAttribute("alt")).map((i) => i.src.split("/").pop()),
      brandMirrored: [...document.querySelectorAll(".brand img")]
        .some((i) => getComputedStyle(i).transform.includes("-1")),
      backdropBlur: [...document.querySelectorAll(".rail, .centre-head, .tab-bar, .panel-head")]
        .map((e) => getComputedStyle(e).backdropFilter).filter((v) => v && v !== "none").length,
    };
  });
  await page.screenshot({ path: join(OUT, `${s.name}.png`), fullPage: false });
  const small = dom.smallTargets.filter((t) => !KNOWN_SMALL.has(t.name));
  const bad = [
    ...(dom.scrollWidth > dom.innerWidth ? [`horizontal overflow ${dom.scrollWidth} > ${dom.innerWidth}`] : []),
    ...consoleErrors.map((e) => `console: ${e}`),
    ...pageErrors.map((e) => `pageerror: ${e}`),
    ...small.map((t) => `target ${t.w}x${t.h}px: ${t.name}`),
    ...dom.invisibleFocusable.map((n) => `invisible focusable: ${n}`),
    ...dom.imagesWithoutAlt.map((n) => `img without alt: ${n}`),
    ...(dom.brandMirrored ? ["brand image mirrored (flower/wordmark must never flip in RTL)"] : []),
    ...(dom.h1.length > 1 ? [`${dom.h1.length} visible h1: ${dom.h1.join(" | ")}`] : []),
  ];
  failures += bad.length;
  log.push({ ...s, apiRequests, unhandled: [...new Set(unhandled)], ...dom, failures: bad });
  console.log(`${bad.length ? "FAIL" : "ok  "} ${s.name} ${s.path} ${vp.width}x${vp.height}` +
    `${s.theme ? ` theme=${s.theme}` : ""}${s.dir ? ` dir=${s.dir}` : ""} api=${apiRequests}` +
    `${unhandled.length ? ` unhandled=${[...new Set(unhandled)].join(",")}` : ""}`);
  for (const b of bad) console.log(`       ${b}`);
  await context.close();
}

await browser.close();
server.close();
await writeFile(join(OUT, "qa-log.json"), JSON.stringify(log, null, 2));
await writeFile(join(OUT, "README.md"),
  `# QA screenshots — fixture, not API proof\n\n` +
  `Captured ${new Date().toISOString()} from a local static build with the\n` +
  `Greenfield API intercepted in the browser (scripts/qa/screenshots.mjs).\n` +
  `People and content, where a fixture supplies any, are invented. These\n` +
  `shots prove layout, themes, direction and motion only — never that a\n` +
  `route works against production, and never that anything is deployed.\n\n` +
  `See qa-log.json for per-shot overflow, errors, targets and request counts.\n`);
console.log(`qa screenshots: ${scenarios.length} shots in ${OUT}, ${failures} failure(s)`);
process.exit(failures ? 1 : 0);
