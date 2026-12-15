// The same application serves two hosts. Select the home page at build time
// so the static HTML and hydrated router always agree.
export const signingSite = import.meta.env.VITE_SIGNING_SITE === "true";
export const home = signingSite ? "/" : "/signing";
export const guide = signingSite ? "/guide" : "/signing/guide";
export const accounts = signingSite ? "/accounts" : "/signing/accounts";

export const sections = [
  { id: "overview", label: "Overview", icon: "grid", hint: "See your publishing activity and next steps." },
  { id: "programme", label: "Builder Programme", icon: "people", hint: "Set up your developer profile, enrol and check your membership." },
  { id: "publishing", label: "My publishing", icon: "box", hint: "Prepare products, connect a repository and manage release jobs." },
  { id: "packages", label: "Packages", icon: "box", hint: "Check local release files or download the verified version you installed." },
  { id: "codes", label: "Install codes", icon: "ticket", hint: "Give testers limited access or redeem an invitation." },
  { id: "accounts", label: "Accounts", icon: "user", hint: "Find a handle, create a developer profile and manage access." },
  { id: "builders", label: "Builder governance", icon: "people", hint: "Review memberships, sources and product requests." },
  { id: "grants", label: "Signing grants", icon: "key", hint: "Issue, pause or revoke access and inspect the audit history." },
  { id: "approval", label: "Release approval", icon: "check", hint: "Inspect release facts and approve an exact candidate." },
  { id: "recovery", label: "Vault recovery", icon: "lock", hint: "Check Vault and the signing runner, then follow the recovery steps." },
  { id: "security", label: "Security", icon: "shield", hint: "Set up an authenticator or confirm your identity." },
] as const;

export function links(handle: string) {
  const grantor = handle === "modula.digital" || handle === "muse";
  return sections.filter(({ id }) => {
    if (id === "builders" || id === "grants") return grantor;
    if (id === "approval") return handle === "modula.digital" || handle === "nicola";
    if (id === "accounts" || id === "recovery") return handle === "modula.digital";
    return true;
  });
}

export function link(id: string) {
  if (id === "accounts") return accounts;
  if (id === "overview") return home;
  return home + "?tab=" + id;
}
