<script lang="ts">
  import { onMount } from "svelte";
  import { session } from "./session.svelte";
  import { link, links, guide } from "./studio.svelte";
  import Icon from "./StudioIcon.svelte";

  type Board = {
    profile: { displayName: string; status: string } | null;
    programme: { state: string } | null;
    counts: { products: number; builds: number; releases: number; pendingReviews: number };
  };
  let { handle }: { handle: string } = $props();
  let board = $state<Board | null>(null);
  let error = $state("");
  let busy = $state(false);
  let next = $derived(!board?.profile ? "Create your developer profile" :
    board.profile.status !== "ACTIVE" ? "Review your profile status" :
    !board.programme ? "Join the Builder Programme" :
    board.programme.state !== "ACTIVE" ? "Review your membership" :
    board.counts.products === 0 ? "Create your first product" : "Manage products and releases");

  async function refresh() {
    busy = true;
    error = "";
    try { board = await session.authedJson<Board>("/v1/developer/board"); }
    catch (e) { error = e instanceof Error ? e.message : "Publishing activity is unavailable."; }
    finally { busy = false; }
  }
  onMount(() => { void refresh(); });
</script>

<section class="card stack">
  <div class="row-between">
    <h2>My publishing</h2>
    <button class="icon-btn" type="button" aria-label="Refresh activity" disabled={busy} onclick={refresh}><Icon name="refresh" /></button>
  </div>
  {#if error}<p class="banner banner-error" role="alert">{error}</p>{/if}
  {#if board}
    <dl>
      {#each [["Products",board.counts.products],["Builds",board.counts.builds],["Releases",board.counts.releases],["Pending reviews",board.counts.pendingReviews]] as pair}
        <div><dt>{pair[0]}</dt><dd>{pair[1]}</dd></div>
      {/each}
    </dl>
    <div class="row-between">
      <div class="small muted">Profile · {board.profile?.status ?? "Missing"}<br/>Programme · {board.programme?.state ?? "Not enrolled"}</div>
      <a class="button-primary button-inline" href={link(board.profile?.status === "ACTIVE" && board.programme?.state === "ACTIVE" ? "publishing" : "programme")}>{next}<Icon name="arrow"/></a>
    </div>
  {:else if busy}<p role="status">Loading publishing activity…</p>{/if}
</section>
<div class="row-between quick-title"><h2>Quick actions</h2><a href={guide}>Read the guide</a></div>
<div class="shortcuts">
  {#each links(handle).filter(item => item.id !== "overview" && item.id !== "publishing").sort((a,b) => Number(b.id === "accounts") - Number(a.id === "accounts")) as item}
    <a class="card shortcut" href={link(item.id)}>
      <span class="tile-icon"><Icon name={item.icon} size={22} /></span>
      <span><strong>{item.label}</strong><small>{item.hint}</small></span>
      <Icon name="arrow" />
    </a>
  {/each}
</div>

<style>
  dl, .shortcuts { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); gap: 14px; }
  dl { grid-template-columns: repeat(4, minmax(0,1fr)); padding: 5px 0 22px; border-bottom: 1px solid var(--border); }
  dt, small { color: var(--ink-secondary); font-size: 14px; }
  dd { margin: 0; font-size: 32px; font-weight: 650; letter-spacing: -.04em; font-variant-numeric: tabular-nums; }
  .quick-title { margin: 28px 0 14px; }
  h2 { margin: 0; font-size: 21px; letter-spacing: -.035em; }
  .shortcut { display: flex; align-items: center; gap: 16px; margin: 0; }
  .shortcut:hover { text-decoration: none; border-color: var(--accent); }
  .shortcut span:nth-child(2) { flex: 1; }
  .shortcut strong { color: var(--ink); font-size: 17px; }
  small { display: block; font-weight: 400; margin-top: 4px; }
  @media(max-width: 1080px) { .shortcuts { grid-template-columns: 1fr; } }
  @media(max-width: 600px) { dl { grid-template-columns: repeat(2, minmax(0,1fr)); } }
</style>
