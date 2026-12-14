export type Overview = {
  account: { accountId: string; handle: string; status: string; strongAuthenticationAvailable: boolean };
  profile: { displayName: string; status: string } | null;
  programme: { state: string; reason: string | null; startedAt: string | null } | null;
  organisations: { organisationId: string; displayName: string; role: string; state: string }[];
  publisherOwnership: { publisherId: string; ownerType: string; organisationId: string | null }[];
  signingGrants: { grantId: string; kind: string; publisherId: string; state: string; firstPartyAuthorized: boolean; validUntil: string }[];
  products: { productId: string; publisherId: string; displayName: string; kind: string; state: string }[];
  installedModules: { installationId: string; moduleId: string; version: string; kind: string; status: string }[];
  modulePermissions: { moduleId: string; permission: string; state: string; required: boolean; policyMode: string }[];
  entitlements: { productId: string; state: string; source: string; capabilities: string[] }[];
  truncated: Record<string, boolean>;
};
