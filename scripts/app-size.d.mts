// Type declarations for scripts/app-size.mjs (plain-JS module, tested
// from tests/app-size.test.ts; declarations keep `npm run typecheck`
// honest without converting the script to TypeScript).

export interface SizeFile {
  path: string;
  bytes: number;
  gzipBytes: number;
}

export interface SizeReport {
  files: SizeFile[];
  jsFiles: number;
  cssFiles: number;
  jsBytes: number;
  jsGzipBytes: number;
  cssBytes: number;
  cssGzipBytes: number;
  totalBytes: number;
  totalGzipBytes: number;
  largestFileBytes: number;
}

export interface SizeBudgets {
  jsBytes: number;
  cssBytes: number;
  totalBytes: number;
  totalGzipBytes: number;
  perFileBytes: number;
}

export const MEASURED_BASELINE: Readonly<{
  base: string;
  date: string;
  jsFiles: number;
  cssFiles: number;
  jsBytes: number;
  jsGzipBytes: number;
  cssBytes: number;
  cssGzipBytes: number;
  totalBytes: number;
  totalGzipBytes: number;
  largestFileBytes: number;
}>;

export const BUDGETS: Readonly<SizeBudgets>;

export function summariseFiles(files: SizeFile[]): SizeReport;
export function evaluateSizeReport(
  report: SizeReport,
  budgets?: SizeBudgets,
): string[];
export function measureBuildDir(buildDir: string): SizeReport;
export function formatSizeReport(
  report: SizeReport,
  budgets?: SizeBudgets,
): string;
