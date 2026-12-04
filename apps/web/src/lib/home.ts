// Signed-in home data for the web shell (M2) — plain TypeScript, no Svelte
// dependency, so node:test covers it. The home loads three sections in
// parallel from live API data only; each section fails on its own, so a
// Moliboo that cannot load (for example a missing capability) never takes
// the modules list down with it. Nothing here fabricates product state:
// an empty installed list is an empty list, and the catalogue is the
// public registry listing, planned modules included.
import {
  ApiError,
  type GenesisCompanion,
  type ModuleInstallation,
  type RegistryModuleList,
} from "../../../../packages/api-client/src/client";

export type HomeSectionState = "loading" | "ready" | "error";

export interface HomeSection<T> {
  state: HomeSectionState;
  data: T | null;
  error: string | null;
}

export interface HomeData {
  moliboo: HomeSection<GenesisCompanion>;
  installed: HomeSection<ModuleInstallation[]>;
  catalogue: HomeSection<RegistryModuleList>;
}

export interface HomeDataDeps {
  getMyMoliboo: () => Promise<GenesisCompanion>;
  listInstalledModules: () => Promise<ModuleInstallation[]>;
  listRegistryModules: () => Promise<RegistryModuleList>;
}

/** User-facing message for a failed section load: the server's own words
 *  when it answered, a generic line otherwise. */
export function homeErrorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return "Something went wrong. Try again.";
}

async function loadSection<T>(load: () => Promise<T>): Promise<HomeSection<T>> {
  try {
    return { state: "ready", data: await load(), error: null };
  } catch (error) {
    return { state: "error", data: null, error: homeErrorMessage(error) };
  }
}

/** Load the signed-in home: the account's Moliboo, its installed modules,
 *  and the public catalogue — all three in parallel, each failing alone. */
export async function loadHomeData(deps: HomeDataDeps): Promise<HomeData> {
  const [moliboo, installed, catalogue] = await Promise.all([
    loadSection(deps.getMyMoliboo),
    loadSection(deps.listInstalledModules),
    loadSection(deps.listRegistryModules),
  ]);
  return { moliboo, installed, catalogue };
}

/** Reload one section of an already-loaded home (retry buttons). The
 *  other sections keep their data while the one reloads. */
export async function reloadHomeSection(
  data: HomeData,
  section: keyof HomeData,
  deps: HomeDataDeps,
): Promise<HomeData> {
  if (section === "moliboo") {
    return { ...data, moliboo: await loadSection(deps.getMyMoliboo) };
  }
  if (section === "installed") {
    return { ...data, installed: await loadSection(deps.listInstalledModules) };
  }
  return { ...data, catalogue: await loadSection(deps.listRegistryModules) };
}
