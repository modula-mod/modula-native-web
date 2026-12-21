// Types for lib.mjs, so tests/v4-qa.test.ts can import the real maths
// instead of re-implementing it (a copy in the test would prove nothing).
export const THEMES: string[];
export const BUDGETS: { initialGzip: number; chunkGzip: number; cssGzip: number };
export const KNOWN_CONTRAST_FAILURES: Map<string, number>;
export const CONTRAST_ROUNDING_TOLERANCE: number;
export const CONTRAST_PAIRS: { fg: string; bg: string; min: number; note?: string }[];
export function parseColour(value: string | null | undefined): { r: number; g: number; b: number; a: number } | null;
export function over(fg: unknown, bg: unknown): { r: number; g: number; b: number; a: number } | null;
export function contrastRatio(fg: string, bg: string): number | null;
export function parseTokens(css: string): {
  root: Record<string, string>;
  themes: Record<string, Record<string, string>>;
  systemDark: Record<string, string> | null;
};
export function systemDarkMirrorsDark(tokens: ReturnType<typeof parseTokens>): string[];
export interface ContrastRow {
  theme: string; fg: string; bg: string; min: number;
  ratio: number | null; pass: boolean; key: string;
}
export function auditContrast(css: string): { rows: ContrastRow[]; failures: ContrastRow[]; mirror: string[] };
export function classifyContrastFailures(failures: ContrastRow[], baseline?: Map<string, number>): {
  known: (ContrastRow & { floor: number })[]; fresh: ContrastRow[];
  worsened: (ContrastRow & { floor: number })[];
};
export function auditPhysical(css: string): {
  directional: { line: number; prop: string; value: string; text: string }[];
  centring: { line: number; prop: string; value: string; text: string }[];
  logical: number;
};
export function auditMotion(css: string): { checks: { id: string; ok: boolean }[]; missing: string[] };
export function auditBundle(buildDir: string, budgets?: typeof BUDGETS): {
  initialFiles: number; missingInitial: string[]; initialGzip: number; cssGzip: number; totalGzip: number;
  largestLazy: { path: string; raw: number; gzip: number } | null;
  lazyChunks: number; webfonts: string[]; budgets: typeof BUDGETS; failures: string[];
};
export function auditBoot(shell: string): {
  loaders: string[]; eager: string[]; lazy: string[]; discoverOnBoot: boolean;
};
