<script lang="ts">
  import { createApiClient, GREENFIELD_API_ORIGIN } from "../../../../packages/api-client/src/client";
  import type {
    GenesisCompanion,
    ModuleInstallation,
    RegistryModule,
  } from "../../../../packages/api-client/src/client";
  import { loadHomeData, reloadHomeSection, type HomeData } from "../lib/home";
  import { session } from "../lib/session.svelte";

  let snapshot = $derived(session.snapshot);

  // The public catalogue needs no auth; the Moliboo and installed-modules
  // sections go through the session's Bearer token (refresh + retry).
  const publicClient = createApiClient(GREENFIELD_API_ORIGIN);

  let home = $state<HomeData | null>(null);
  let homeForAccount = $state<string | null>(null);
  let homeBusy = $state(false);

  function homeDeps() {
    return {
      getMyMoliboo: () => session.authedJson<GenesisCompanion>("/v1/me/moliboo/genesis"),
      listInstalledModules: () =>
        session.authedJson<ModuleInstallation[]>("/v1/modules/installed"),
      listRegistryModules: () => publicClient.listRegistryModules(),
    };
  }

  async function loadHome() {
    if (homeBusy) return;
    homeBusy = true;
    try {
      home = await loadHomeData(homeDeps());
    } finally {
      homeBusy = false;
    }
  }

  async function retrySection(section: keyof HomeData) {
    if (!home || homeBusy) return;
    homeBusy = true;
    try {
      home = await reloadHomeSection(home, section, homeDeps());
    } finally {
      homeBusy = false;
    }
  }

  // Load the home once per signed-in account; a different account reloads.
  $effect(() => {
    const account = snapshot.status === "signed-in" ? snapshot.account : null;
    if (account && homeForAccount !== account.accountId) {
      homeForAccount = account.accountId;
      home = null;
      void loadHome();
    } else if (!account) {
      homeForAccount = null;
      home = null;
    }
  });

  async function signOut() {
    await session.signOut();
    window.location.href = "/";
  }

  function formatDate(iso: string): string {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return iso;
    return date.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  }

  function installStatus(installation: ModuleInstallation): string {
    return installation.status;
  }

  function catalogueLabel(module: RegistryModule): string {
    if (module.installable && module.latestVersion) return `Version ${module.latestVersion}`;
    if (module.installable) return "Installable";
    return "Planned";
  }
</script>

<svelte:head>
  <title>Modula — your digital world, your way</title>
</svelte:head>

{#if snapshot.status === "restoring"}
  <div class="page">
    <h1>Welcome back</h1>
    <p class="subtitle">Restoring your session…</p>
  </div>
{:else if snapshot.status === "signed-in" && snapshot.account}
  <div class="page-wide">
    <h1>Welcome back, {snapshot.account.displayName ?? snapshot.account.primaryHandle}</h1>
    <p class="subtitle">You're signed in to Modula on the web.</p>

    <section class="card" aria-label="Your Moliboo">
      <h2>Your Moliboo</h2>
      {#if !home || home.moliboo.state === "loading"}
        <p>Loading your Moliboo…</p>
      {:else if home.moliboo.state === "error"}
        <p class="banner banner-error" role="status">{home.moliboo.error}</p>
        <button
          type="button"
          class="button-secondary"
          onclick={() => retrySection("moliboo")}
          disabled={homeBusy}
        >
          Try again
        </button>
      {:else if home.moliboo.data}
        {@const moliboo = home.moliboo.data}
        {#if moliboo.reveal.isNew}
          <p class="banner banner-notice" role="status">
            Your Moliboo was just born — welcome.
          </p>
        {/if}
        <div class="row-between">
          <h3 class="card-title">{moliboo.name ?? "Your Moliboo"}</h3>
          <span
            class="swatch"
            style="--swatch: {moliboo.dna.appearance.palette.primary}"
            title="Palette: {moliboo.dna.appearance.palette.name}"
            aria-label="Moliboo palette: {moliboo.dna.appearance.palette.name}"
          ></span>
        </div>
        {#if !moliboo.name}
          <p>Your Moliboo doesn't have a name yet — naming arrives with a later milestone.</p>
        {/if}
        <dl class="kv">
          <dt>Registry ID</dt>
          <dd>{moliboo.registryId}</dd>
          <dt>Born</dt>
          <dd>{formatDate(moliboo.bornAt)}</dd>
          <dt>Family</dt>
          <dd>{moliboo.certificate.family}</dd>
          <dt>Bond</dt>
          <dd>{moliboo.bond}</dd>
          <dt>Appearance</dt>
          <dd>
            {moliboo.dna.appearance.body} · {moliboo.dna.appearance.silhouette} ·
            {moliboo.dna.appearance.eyes} eyes
          </dd>
          <dt>Lineage</dt>
          <dd>
            {moliboo.dna.lineage.family} · generation {moliboo.dna.lineage.generation}
          </dd>
          <dt>Certificate</dt>
          <dd>
            {moliboo.certificate.registryId} —
            {moliboo.certificate.signatureState === "signed"
              ? "signed"
              : "awaiting signature"}
          </dd>
        </dl>
        {#if moliboo.dna.aptitudes.length > 0}
          <div class="chip-row" aria-label="Aptitudes">
            {#each moliboo.dna.aptitudes as aptitude (aptitude)}
              <span class="chip">{aptitude}</span>
            {/each}
          </div>
        {/if}
      {/if}
    </section>

    <section class="card" aria-label="Your modules">
      <h2>Your modules</h2>
      {#if !home || home.installed.state === "loading"}
        <p>Loading your modules…</p>
      {:else if home.installed.state === "error"}
        <p class="banner banner-error" role="status">{home.installed.error}</p>
        <button
          type="button"
          class="button-secondary"
          onclick={() => retrySection("installed")}
          disabled={homeBusy}
        >
          Try again
        </button>
      {:else if home.installed.data}
        {#if home.installed.data.length === 0}
          <p>No modules installed yet. When you install one, it shows up here.</p>
        {:else}
          <ul class="list">
            {#each home.installed.data as installation (installation.installationId)}
              <li class="list-row">
                <div>
                  <div class="list-title">{installation.moduleId}</div>
                  <div class="muted small">Version {installation.version}</div>
                </div>
                <span class="pill">{installStatus(installation)}</span>
              </li>
            {/each}
          </ul>
        {/if}
      {/if}
    </section>

    <section class="card" aria-label="Available modules">
      <h2>Available modules</h2>
      {#if !home || home.catalogue.state === "loading"}
        <p>Loading the catalogue…</p>
      {:else if home.catalogue.state === "error"}
        <p class="banner banner-error" role="status">{home.catalogue.error}</p>
        <button
          type="button"
          class="button-secondary"
          onclick={() => retrySection("catalogue")}
          disabled={homeBusy}
        >
          Try again
        </button>
      {:else if home.catalogue.data}
        <ul class="list">
          {#each home.catalogue.data.items as module (module.moduleId)}
            <li class="list-row">
              <div>
                <div class="list-title">{module.name}</div>
                <div class="muted small">{module.description}</div>
                <div class="muted small">{module.moduleId}</div>
              </div>
              <span class="pill" class:pill-muted={!module.installable}>
                {catalogueLabel(module)}
              </span>
            </li>
          {/each}
        </ul>
        <p class="muted small">
          Installing modules from the web arrives with a later milestone — this
          page is read-only for now.
        </p>
      {/if}
    </section>

    <section class="card" aria-label="Your account">
      <h2>Your account</h2>
      <dl class="kv">
        <dt>Handle</dt>
        <dd>@{snapshot.account.primaryHandle}</dd>
        {#if snapshot.account.displayName}
          <dt>Display name</dt>
          <dd>{snapshot.account.displayName}</dd>
        {/if}
        {#if snapshot.account.email}
          <dt>Email</dt>
          <dd>{snapshot.account.email}</dd>
        {/if}
        <dt>Status</dt>
        <dd>{snapshot.account.status}</dd>
      </dl>
      <p>
        <button type="button" class="button-secondary" onclick={signOut} disabled={snapshot.busy}>
          Sign out
        </button>
      </p>
    </section>
  </div>
{:else}
  <div class="page">
    <h1>Welcome back</h1>
    <p class="subtitle">Sign in to your digital world, your way.</p>
    {#if snapshot.error}
      <p class="banner banner-notice" role="status">{snapshot.error}</p>
    {/if}
    <section class="card">
      <h2>Modula on the web</h2>
      <p>
        The same platform, the same account, in a browser tab. The shell owns
        the platform; the Greenfield backend owns product truth.
      </p>
      <a class="button-primary button-block" href="/sign-in">Sign in</a>
    </section>
    <p class="muted small center">New to Modula? Account creation arrives with a later milestone.</p>
  </div>
{/if}
