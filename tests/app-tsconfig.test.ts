// Drift guard for the app-only typecheck's positive include list.
//
// apps/web/tsconfig.app.json is a hand-maintained positive list for
// `check:app`: the generated app types, routes-app, lib/app, and the
// shared lib files the app imports, named one by one. The list is
// complete today (verified by the survey that proposed this guard and
// re-verified when this test was written): scanning every import in
// lib/app and routes-app, the only shared-lib imports are
// session.svelte and auth-errors, and session-manager enters through
// session.svelte. This test is a future-drift guard, not the fix for a
// live hole: the day an app file imports a fourth shared lib file and
// nobody names it in the config, `check:app` would silently never
// type-check that file as part of the app programme's root set, and the
// config's own promise ("a genuine check of exactly what ships in the
// app artifact") would quietly stop being kept. This test fails then.
//
// It also fails the other way: a shared file named in the list that the
// app tree no longer reaches (directly, or through another named shared
// file) is a stale entry and is caught here too.
//
// Read-the-source only: nothing here runs svelte-check, proves the
// built artifact is app-only, or claims coverage it does not run.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";

const WEB = fileURLToPath(new URL("../apps/web/", import.meta.url));
const SRC = join(WEB, "src");
const LIB = join(SRC, "lib");
const LIB_APP = join(LIB, "app");

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.isFile()) out.push(full);
  }
  return out.sort();
}

// Paths below are posix-style, relative to apps/web/src (e.g.
// "lib/session.svelte.ts"), so they compare directly with the
// tsconfig include entries after stripping their "src/" prefix.
const toSrcRel = (full: string) =>
  full.slice(SRC.length + 1).split("\\").join("/");

const SOURCE_RE = /\.(ts|svelte|js)$/;
const IMPORT_RE =
  /(?:from\s+|import\s+)["']([^"']+)["']/g;

function importSpecifiers(full: string): string[] {
  const text = readFileSync(full, "utf8");
  return [...text.matchAll(IMPORT_RE)].map((m) => m[1]!);
}

// Resolve a relative or $lib specifier from `importer` (a src-rel path)
// to a src-rel file path, or null when it does not point at a real file
// under src (package imports, $app/*, bare specifiers, css, ...).
function resolveSpecifier(importer: string, spec: string): string | null {
  let base: string | null = null;
  if (spec.startsWith("$lib/")) {
    base = posix.normalize(`lib/${spec.slice("$lib/".length)}`);
  } else if (spec.startsWith("./") || spec.startsWith("../")) {
    base = posix.normalize(posix.join(posix.dirname(importer), spec));
  }
  if (base === null || base.startsWith("../")) return null;
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.svelte.ts`,
    `${base}.svelte`,
    `${base}.js`,
    `${base}/index.ts`,
    `${base}/index.svelte`,
  ];
  for (const candidate of candidates) {
    if (existsSync(join(SRC, candidate))) return candidate;
  }
  return null;
}

function parseTsconfigApp(): { include: string[] } {
  const raw = readFileSync(join(WEB, "tsconfig.app.json"), "utf8");
  // The config carries // comments; strip them before JSON.parse. No
  // string in this file contains "//", so a line-wise strip is safe.
  const json = raw
    .split("\n")
    .map((line) => {
      const at = line.indexOf("//");
      return at === -1 ? line : line.slice(0, at);
    })
    .join("\n");
  return JSON.parse(json) as { include: string[] };
}

// Minimal glob matcher for the include patterns this config uses
// ("**" across directories, "*" within one segment).
function globToRegExp(glob: string): RegExp {
  const escaped = glob
    .split("/")
    .map((segment) =>
      segment === "**"
        ? "**"
        : segment.replace(/[.+^${}()|[\]\\]/g, "\\$&").replaceAll("*", "[^/]*"),
    )
    .join("/");
  return new RegExp(
    `^${escaped.replaceAll("/**/", "/(?:.*/)?").replace(/^\*\*\//, "(?:.*/)?")}$`,
  );
}

function includeCovers(include: string[], srcRel: string): boolean {
  const path = `src/${srcRel}`;
  return include.some((entry) => {
    const pattern = entry.startsWith("./") ? entry.slice(2) : entry;
    if (!pattern.includes("*")) return pattern === path;
    return globToRegExp(pattern).test(path);
  });
}

const appTreeFiles = [...walk(LIB_APP), ...walk(join(SRC, "routes-app"))]
  .map(toSrcRel)
  .filter((rel) => SOURCE_RE.test(rel));

const { include } = parseTsconfigApp();

// The shared lib files named one by one in the include list: entries
// under src/lib that are not globs and not part of lib/app itself.
const namedShared = include
  .map((entry) => (entry.startsWith("./") ? entry.slice(2) : entry))
  .filter(
    (entry) =>
      entry.startsWith("src/lib/") &&
      !entry.startsWith("src/lib/app/") &&
      !entry.includes("*"),
  )
  .map((entry) => entry.slice("src/".length));

test("tsconfig.app.json include list covers every app tree source file", () => {
  assert.ok(appTreeFiles.length > 0, "app tree scan found no files");
  for (const rel of appTreeFiles) {
    assert.ok(
      includeCovers(include, rel),
      `app tree file not covered by tsconfig.app.json include: src/${rel}`,
    );
  }
});

// The shared lib files reached from the app tree: direct imports from
// lib/app and routes-app, plus what those shared files themselves
// import from src/lib (session.svelte.ts reaches session-manager.ts,
// which reaches auth-errors.ts). The config names its shared files as
// exactly this root set, so the guard pins the two sets as equal.
function reachedShared(): Set<string> {
  const reached = new Set<string>();
  const queue = [...appTreeFiles];
  const seen = new Set<string>();
  while (queue.length > 0) {
    const rel = queue.pop()!;
    if (seen.has(rel)) continue;
    seen.add(rel);
    for (const spec of importSpecifiers(join(SRC, rel))) {
      const resolved = resolveSpecifier(rel, spec);
      if (resolved === null) continue;
      if (
        resolved.startsWith("lib/") &&
        !resolved.startsWith("lib/app/") &&
        !reached.has(resolved)
      ) {
        reached.add(resolved);
        queue.push(resolved);
      }
    }
  }
  return reached;
}

test("every shared lib file reached from the app tree is named in tsconfig.app.json", () => {
  const reached = reachedShared();
  assert.ok(
    reached.size > 0,
    "app tree reaches no shared lib files; the scan or the tree changed shape",
  );
  for (const rel of reached) {
    assert.ok(
      namedShared.includes(rel),
      `shared lib file reached from the app tree but not named in ` +
        `tsconfig.app.json include: src/${rel} — name it there so it ` +
        `stays in the app programme's root set for check:app`,
    );
  }
});

test("every named shared lib file is still reached from the app tree", () => {
  const reached = reachedShared();
  assert.ok(namedShared.length > 0, "tsconfig.app.json names no shared lib files");
  for (const rel of namedShared) {
    assert.ok(
      reached.has(rel),
      `shared lib file named in tsconfig.app.json include but no longer ` +
        `reached from the app tree: src/${rel} — remove the stale entry`,
    );
  }
});
