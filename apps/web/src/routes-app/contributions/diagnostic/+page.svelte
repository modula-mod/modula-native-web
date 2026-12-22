<script lang="ts">
  // The first route that mounts an RNW contribution (gap 1): the PR #54
  // diagnostic, in development only. It lives in routes-app because the
  // app-only build is built from routes-app alone; the other tree
  // (src/routes) is a different site and never leaks into the app build
  // (scripts/assert-app-build.mjs proves both). Direct-URL only: no
  // shell navigation entry points here in this slice.
  //
  // The page holds no gate logic. It adapts the shell to
  // prepareContributionMount (the merged caller) and renders the
  // outcome: the surface on ok, the chain's refusals verbatim on
  // refusal, and the not-available state in a production build, where
  // contribution-diagnostic.ts supplies no URL and no ports and the
  // caller is never invoked (no production contribution origin exists
  // yet -- gap 7).
  import { goto } from "$app/navigation";
  import ContributionHost from "../../../lib/ContributionHost.svelte";
  import SectionState from "../../../lib/app/SectionState.svelte";
  import {
    prepareContributionMount,
    type ContributionMountOutcome,
    type ContributionMountReady,
  } from "../../../lib/contribution-mount";
  import {
    browserEnvironmentSources,
    diagnosticMountConfig,
    diagnosticPlacementHost,
    moduleEnvironmentFrom,
  } from "../../../lib/contribution-diagnostic";
  import { session } from "../../../lib/session.svelte";

  type MountRefusal = Extract<
    ContributionMountOutcome,
    { ok: false }
  >["refusals"][number];

  type PageState =
    | { kind: "working" }
    | { kind: "unavailable"; reason: string }
    | { kind: "refused"; refusals: MountRefusal[] }
    | { kind: "ready"; ready: ContributionMountReady };

  let page = $state<PageState>({ kind: "working" });
  let attempt = $state(0);

  let readyMount = $derived(page.kind === "ready" ? page.ready : null);
  let refusals = $derived(page.kind === "refused" ? page.refusals : []);
  let unavailableReason = $derived(
    page.kind === "unavailable" ? page.reason : "",
  );
  let verdictRefused = $derived(
    refusals.some((refusal) => refusal.step === "mps-verdict"),
  );

  // The layout restores the session on mount; while it is restoring no
  // mount is attempted, because the caller's account-scope derivation
  // needs the settled identity. Every attempt runs the whole gate
  // chain from scratch -- a retry never re-renders a dead session.
  $effect(() => {
    attempt;
    if (session.status === "restoring") {
      page = { kind: "working" };
      return;
    }
    let cancelled = false;
    void (async () => {
      const config = diagnosticMountConfig();
      if ("unavailable" in config) {
        if (!cancelled) page = { kind: "unavailable", reason: config.unavailable };
        return;
      }
      const outcome = await prepareContributionMount({
        productId: config.productId,
        kind: "module",
        title: config.title,
        url: config.url,
        ports: config.ports,
        // Full-page placement: close leaves the route for the app home;
        // height requests answer null (see contribution-diagnostic.ts).
        placementHost: diagnosticPlacementHost(() => void goto("/")),
        environment: moduleEnvironmentFrom(browserEnvironmentSources()),
        // The shell session store, as the SessionLike it already is.
        // It exposes no access-token source, so the caller builds no
        // backend handler and records refuse honestly in-session.
        session,
      });
      if (cancelled) return;
      page = outcome.ok
        ? { kind: "ready", ready: outcome.ready }
        : { kind: "refused", refusals: outcome.refusals };
    })();
    return () => {
      cancelled = true;
    };
  });

  const retry = () => {
    page = { kind: "working" };
    attempt += 1;
  };
</script>

<svelte:head>
  <title>modula — contribution diagnostic</title>
</svelte:head>

<main class="contribution-route">
  <header class="route-head">
    <h1>Contribution diagnostic</h1>
    <p>
      A development-only mount of the RNW host diagnostic: the first
      route that runs the mount gate chain end to end and renders a
      contribution surface. Not a production mount, not a marketplace,
      and not a list of contributions — none of those exist.
    </p>
  </header>

  {#if page.kind === "working"}
    <SectionState kind="loading" rows={2} />
  {:else if page.kind === "unavailable"}
    <div class="state" role="status">
      <p>{unavailableReason}</p>
      <p>
        In a development build this page mounts the diagnostic with the
        shell on localhost:5173 and the diagnostic served from its own
        origin on localhost:5174, through fixture ports held in memory.
        A production build mounts nothing here, and shows this instead
        of a disabled surface pretending otherwise.
      </p>
    </div>
  {:else if page.kind === "refused"}
    <div class="state" role="alert">
      <p>
        The mount was refused by the gate chain. The refusal is the
        host's own, shown as written:
      </p>
      <ul class="refusals">
        {#each refusals as refusal (refusal.step + refusal.code + refusal.path)}
          <li>
            <strong>{refusal.step}</strong> · {refusal.code} · {refusal.message}
          </li>
        {/each}
      </ul>
      {#if verdictRefused}
        <p>
          A pass from the artifact gate proves a descriptor's shape, not
          its authenticity, and is never presented as a review.
        </p>
      {/if}
      <button class="button secondary" type="button" onclick={retry}>
        Run the mount checks again
      </button>
    </div>
  {:else if readyMount}
    {#if readyMount.failed}
      <SectionState
        kind="error"
        title="The contribution reported a failure."
        message="That host session is over. Run the mount checks again to start a new one."
        retry={retry}
      />
    {:else}
      <ContributionHost
        url={readyMount.url}
        title={readyMount.title}
        session={readyMount.session}
        placement={readyMount.placement}
      />
    {/if}
    <footer class="status-line">
      <p>
        <strong>Development diagnostic</strong> — not a production mount,
        not reviewed, not downloadable.
      </p>
      <p>Release: {readyMount.releaseKey}</p>
      <p>Verdict source: {readyMount.mpsVerdictSource}</p>
      <p>
        Mount identity:
        {#if session.status === "signed-in"}
          signed in as the current identity.
        {:else}
          signed out.
        {/if}
      </p>
      <p>
        Settings this diagnostic saves are kept in this browser's local
        storage for the modula shell origin. They are not synced, and
        clearing browser storage clears them.
      </p>
      <button class="button secondary" type="button" onclick={retry}>
        Run the mount checks again
      </button>
    </footer>
  {/if}
</main>

<style>
  .contribution-route {
    max-width: 880px;
    margin: 0 auto;
    padding: 24px 16px 48px;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  .route-head h1 {
    margin: 0 0 8px;
    font-size: 1.35rem;
    letter-spacing: -0.02em;
  }
  .route-head p,
  .state p,
  .status-line p {
    line-height: 1.45;
  }
  .refusals {
    margin: 0;
    padding-left: 20px;
    line-height: 1.45;
  }
  .status-line {
    border-top: 1px solid var(--separator);
    padding-top: 12px;
    font-size: 0.92rem;
    color: var(--text-2);
    display: flex;
    flex-direction: column;
    gap: 6px;
    align-items: flex-start;
  }
  .status-line p {
    margin: 0;
  }
</style>
