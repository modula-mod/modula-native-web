import test from "node:test";
import assert from "node:assert/strict";
import { ApiError } from "../packages/api-client/src/client";
import type {
  GenesisCompanion,
  ModuleInstallation,
  RegistryModuleList,
} from "../packages/api-client/src/client";
import {
  homeErrorMessage,
  loadHomeData,
  reloadHomeSection,
  type HomeDataDeps,
} from "../apps/web/src/lib/home";

// The signed-in home loads three sections in parallel from stubbed
// loaders (no network): a failure in one section must never take the
// others down with it.

const MOLIBOO = {
  instanceId: "inst-1",
  registryId: "MLB-GEN-1",
  name: "Pip",
  characterId: null,
  origin: "genesis",
  bond: "companion",
  transferStatus: "bound",
  bornAt: "2026-11-28T10:00:00.000Z",
  revealedAt: null,
  dna: {
    version: 1,
    appearance: {
      body: "puff",
      silhouette: "round",
      eyes: "sparkle",
      palette: { name: "dawn", primary: "#FFD45C", secondary: "#FF9E7A", accent: "#7A5CFF" },
    },
    temperament: { curiosity: 0.8, energy: 0.6, sociability: 0.7 },
    personality: { humour: "playful", patience: "high", communication: "warm" },
    aptitudes: ["software-engineering"],
    lineage: { family: "dreamer", origin: "genesis", generation: 1, kind: "personal" },
  },
  certificate: {
    registryId: "MLB-CERT-1",
    type: "genesis",
    bornAt: "2026-11-28T10:00:00.000Z",
    origin: "genesis",
    family: "dreamer",
    bond: "companion",
    transferStatus: "bound",
    hash: "0123456789abcdef",
    signatureState: "unsigned",
    issuedAt: "2026-11-28T10:00:00.000Z",
  },
  reveal: {
    isNew: false,
    bornAt: "2026-11-28T10:00:00.000Z",
    certificateRegistryId: "MLB-CERT-1",
  },
} as GenesisCompanion;

const INSTALLED: ModuleInstallation[] = [
  {
    installationId: "inst-1",
    accountId: "acc-1",
    status: "enabled",
    moduleId: "digital.modula.vault-notes",
    version: "2.0.2",
    extensionVersionId: "ext-1",
  },
];

const CATALOGUE: RegistryModuleList = {
  items: [
    {
      moduleId: "digital.modula.vault-notes",
      productKind: "module",
      name: "Vault Notes",
      description: "Notes, kept safe.",
      publisherId: "modula",
      publisherName: "Modula",
      latestVersion: "2.0.2",
      registryReleaseId: "module-release:digital.modula.vault-notes:2.0.2",
      releaseChannel: "stable",
      releaseSizeBytes: 123456,
      trustLevel: "firstParty",
      licenseStatus: "firstParty",
      status: "published",
      installable: true,
      platforms: ["ios", "web"],
    },
  ],
  nextCursor: null,
};

function deps(over: Partial<HomeDataDeps> = {}): HomeDataDeps {
  return {
    getMyMoliboo: async () => MOLIBOO,
    listInstalledModules: async () => INSTALLED,
    listRegistryModules: async () => CATALOGUE,
    ...over,
  };
}

test("loadHomeData loads all three sections ready", async () => {
  const home = await loadHomeData(deps());
  assert.equal(home.moliboo.state, "ready");
  assert.equal(home.moliboo.data?.name, "Pip");
  assert.equal(home.installed.state, "ready");
  assert.equal(home.installed.data?.length, 1);
  assert.equal(home.catalogue.state, "ready");
  assert.equal(home.catalogue.data?.items[0]?.moduleId, "digital.modula.vault-notes");
});

test("a Moliboo failure leaves the other sections ready", async () => {
  const home = await loadHomeData(
    deps({
      getMyMoliboo: async () => {
        throw new ApiError(403, "FORBIDDEN", "Your account cannot load its Moliboo yet.");
      },
    }),
  );
  assert.equal(home.moliboo.state, "error");
  assert.equal(home.moliboo.error, "Your account cannot load its Moliboo yet.");
  assert.equal(home.moliboo.data, null);
  assert.equal(home.installed.state, "ready");
  assert.equal(home.catalogue.state, "ready");
});

test("an empty installed list is ready, not an error", async () => {
  const home = await loadHomeData(deps({ listInstalledModules: async () => [] }));
  assert.equal(home.installed.state, "ready");
  assert.deepEqual(home.installed.data, []);
});

test("a catalogue failure keeps the Moliboo and modules", async () => {
  const home = await loadHomeData(
    deps({
      listRegistryModules: async () => {
        throw new ApiError(0, "NETWORK_ERROR", "We couldn't reach Modula. Check your connection and try again.", {
          retryable: true,
        });
      },
    }),
  );
  assert.equal(home.catalogue.state, "error");
  assert.equal(home.catalogue.error, "We couldn't reach Modula. Check your connection and try again.");
  assert.equal(home.moliboo.state, "ready");
  assert.equal(home.installed.state, "ready");
});

test("reloadHomeSection retries one section and keeps the others", async () => {
  const failed = await loadHomeData(
    deps({
      getMyMoliboo: async () => {
        throw new ApiError(500, "SERVER_ERROR", "Unable to load your Moliboo");
      },
    }),
  );
  assert.equal(failed.moliboo.state, "error");
  const retried = await reloadHomeSection(failed, "moliboo", deps());
  assert.equal(retried.moliboo.state, "ready");
  assert.equal(retried.moliboo.data?.name, "Pip");
  assert.equal(retried.installed.state, "ready");
  assert.equal(retried.catalogue.state, "ready");
});

test("homeErrorMessage prefers the server's words, then a generic line", () => {
  assert.equal(
    homeErrorMessage(new ApiError(500, "SERVER_ERROR", "Unable to load your Moliboo")),
    "Unable to load your Moliboo",
  );
  assert.equal(homeErrorMessage(new Error("boom")), "boom");
  assert.equal(homeErrorMessage("nope"), "Something went wrong. Try again.");
  assert.equal(homeErrorMessage(null), "Something went wrong. Try again.");
});
