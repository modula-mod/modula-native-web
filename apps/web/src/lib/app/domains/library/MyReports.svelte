<script lang="ts">
  // Your own reports, newest first. The deployed route has a limit and
  // no cursor, so a full page says so instead of pretending to be all.
  // Reviewer and on-behalf identifiers are dropped in library.ts.
  import { onMount, untrack } from "svelte";
  import SectionState from "../../SectionState.svelte";
  import { appErrorMessage } from "../../api";
  import type { SurfaceProps } from "../contract";
  import { createLibraryApi, reportStatusLabel, type MyReport } from "./library";

  let { session, onPost }: SurfaceProps = $props();
  const lib = createLibraryApi(untrack(() => session));
  const LIMIT = 50;
  let loadState = $state<"loading" | "ready" | "error">("loading");
  let error = $state(""); let reports = $state<MyReport[]>([]);
  async function load() {
    loadState = "loading"; error = "";
    try { reports = await lib.myReports(LIMIT); loadState = "ready"; }
    catch (e) { error = appErrorMessage(e); loadState = "error"; }
  }
  onMount(() => void load());
</script>

<div class="v3-surface">
  <header class="v3-head">
    <p class="eyebrow">Safety</p><h2>My reports</h2>
    <p>What you submitted, and where it stands. Reporting itself happens on the post or identity concerned.</p>
  </header>
  {#if loadState === "loading"}<SectionState kind="loading" rows={3} />
  {:else if loadState === "error"}<SectionState kind="error" title="Your reports did not load" message={error} retry={load} />
  {:else if !reports.length}
    <SectionState kind="empty" title="No reports" message="You have not submitted any reports." />
  {:else}
    {#each reports as report (report.id)}
      <article class="v3-row"><div>
        <strong>{reportStatusLabel(report.status)}</strong>
        <small>{report.targetType} · {report.category} · {new Date(report.createdAt).toLocaleDateString("en-GB")}{report.evidenceCount ? ` · ${report.evidenceCount} evidence reference${report.evidenceCount === 1 ? "" : "s"}` : ""}</small>
        {#if report.details}<p>{report.details}</p>{/if}
        {#if report.resolution}<p>Outcome: {report.resolution}</p>{/if}
        {#if report.reviewedAt}<small>Reviewed {new Date(report.reviewedAt).toLocaleDateString("en-GB")}</small>{/if}
      </div>
      {#if report.targetType === "post" && report.targetId}
        <button class="button secondary small" onclick={() => onPost(report.targetId)}>Open post</button>
      {/if}
      </article>
    {/each}
    {#if reports.length >= LIMIT}<p class="hub-note padded">Showing your {LIMIT} most recent reports; this list has no further pages on the server.</p>{/if}
  {/if}
</div>
