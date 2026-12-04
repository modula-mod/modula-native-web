import test from "node:test";
import assert from "node:assert/strict";
import {
  ApiError,
  createApiClient,
  type FetchFn,
  type GenesisCompanion,
  type ModuleInstallation,
  type RegistryModuleList,
} from "../packages/api-client/src/client";

// M2 client methods: the signed-in home reads the account's Moliboo,
// its installed modules, and the public catalogue — all live endpoints,
// all covered here with a stub fetch (no network in unit tests).

function envelope<T>(data: T) {
  return { ok: true, data, error: null, meta: { requestId: "req-test" } };
}

function errorEnvelope(code: string, message: string) {
  return {
    ok: false,
    data: null,
    error: { code, message, requestId: "req-test", retryable: false },
    meta: { requestId: "req-test" },
  };
}

function stubFetch(
  handler: (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => {
    ok: boolean;
    status: number;
    body: unknown;
  },
): FetchFn {
  return async (url, init) => {
    const res = handler(url, init);
    return { ok: res.ok, status: res.status, json: async () => res.body };
  };
}

const MOLIBOO: GenesisCompanion = {
  instanceId: "019feda2-0000-7000-0000-000000000001",
  registryId: "MLB-GEN-019feda2-0000-7000-0000-000000000001",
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
    aptitudes: ["software-engineering", "productivity"],
    lineage: { family: "dreamer", origin: "genesis", generation: 1, kind: "personal" },
  },
  certificate: {
    registryId: "MLB-CERT-019feda2-0000-7000-0000-000000000001",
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
    certificateRegistryId: "MLB-CERT-019feda2-0000-7000-0000-000000000001",
  },
};

const INSTALLED: ModuleInstallation[] = [
  {
    installationId: "inst-1",
    accountId: "01a21f4a-dff0-7c9f-9a48-d9a24327850f",
    status: "enabled",
    moduleId: "digital.modula.vault-notes",
    version: "2.0.2",
    extensionVersionId: "ext-1",
    releaseChannel: "stable",
  },
];

// Catalogue fixture matches the live probe of 2026-12-04: Vault Notes
// 2.0.2 published and installable; CRM, GAIA Atlas and Tasks planned.
const CATALOGUE: RegistryModuleList = {
  items: [
    {
      moduleId: "digital.modula.crm",
      productKind: "module",
      name: "CRM",
      description: "Planned first-party module placeholder",
      publisherId: "modula",
      publisherName: "Modula",
      latestVersion: null,
      registryReleaseId: null,
      releaseChannel: null,
      releaseSizeBytes: null,
      trustLevel: "firstParty",
      licenseStatus: "firstParty",
      status: "planned",
      installable: false,
      platforms: [],
    },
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

test("getMyMoliboo sends the Bearer token and returns the companion", async () => {
  const client = createApiClient(
    "https://api.modula.digital",
    stubFetch((url, init) => {
      assert.equal(url, "https://api.modula.digital/v1/me/moliboo/genesis");
      assert.equal(init?.method, "GET");
      assert.equal(init?.headers?.Authorization, "Bearer access-1");
      return { ok: true, status: 200, body: envelope(MOLIBOO) };
    }),
  );
  const moliboo = await client.getMyMoliboo("access-1");
  assert.deepEqual(moliboo, MOLIBOO);
  assert.equal(moliboo.certificate.signatureState, "unsigned");
});

test("getMyMoliboo surfaces a 401 as unauthenticated", async () => {
  const client = createApiClient(
    "https://api.modula.digital",
    stubFetch(() => ({
      ok: false,
      status: 401,
      body: errorEnvelope("UNAUTHENTICATED", "Authentication required"),
    })),
  );
  await assert.rejects(client.getMyMoliboo("stale-token"), (error: unknown) => {
    assert.ok(error instanceof ApiError);
    assert.equal(error.isUnauthenticated, true);
    return true;
  });
});

test("listInstalledModules returns the account's installations", async () => {
  const client = createApiClient(
    "https://api.modula.digital",
    stubFetch((url, init) => {
      assert.equal(url, "https://api.modula.digital/v1/modules/installed");
      assert.equal(init?.headers?.Authorization, "Bearer access-1");
      return { ok: true, status: 200, body: envelope(INSTALLED) };
    }),
  );
  const installed = await client.listInstalledModules("access-1");
  assert.deepEqual(installed, INSTALLED);
});

test("listInstalledModules accepts an empty list", async () => {
  const client = createApiClient(
    "https://api.modula.digital",
    stubFetch(() => ({ ok: true, status: 200, body: envelope([]) })),
  );
  assert.deepEqual(await client.listInstalledModules("access-1"), []);
});

test("listRegistryModules needs no auth and returns the catalogue", async () => {
  const client = createApiClient(
    "https://api.modula.digital",
    stubFetch((url, init) => {
      assert.equal(url, "https://api.modula.digital/v1/registry/modules");
      assert.equal(init?.method, "GET");
      assert.equal(init?.headers?.Authorization, undefined);
      return { ok: true, status: 200, body: envelope(CATALOGUE) };
    }),
  );
  const catalogue = await client.listRegistryModules();
  assert.equal(catalogue.items.length, 2);
  const vault = catalogue.items.find((item) => item.moduleId === "digital.modula.vault-notes");
  assert.equal(vault?.status, "published");
  assert.equal(vault?.installable, true);
  assert.equal(vault?.latestVersion, "2.0.2");
  const crm = catalogue.items.find((item) => item.moduleId === "digital.modula.crm");
  assert.equal(crm?.status, "planned");
  assert.equal(crm?.installable, false);
});
