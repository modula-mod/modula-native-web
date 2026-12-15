<script lang="ts">
  // What changed for modules already yours (module-update-feed). Read
  // Read state only: a newer version is named, never updated from here, and
  // there is no update or rollback button on the web.
  import { onMount } from "svelte";
  import SectionState from "../../SectionState.svelte";
  import { appErrorMessage } from "../../api";
  import { createRequestSequencer } from "../../requests";
  import type { LibraryApi, UpdateEntry } from "./library";

  let { lib, installedCount }: { lib: LibraryApi; installedCount: number } = $props();
  let loadState = $state<"loading" | "ready" | "error">("loading");
  let error = $state(""); let actionError = $state(""); let busy = $state("");
  let items = $state<UpdateEntry[]>([]); let cursor = $state<string | null>(null);
  let unread = $state(0); let sort = $state<"unread" | "newest">("unread");
  const requests = createRequestSequencer();

  async function load(nextSort = sort) {
    const current = requests.begin();
    sort = nextSort; loadState = "loading"; error = ""; cursor = null;
    try {
      const p = await lib.updateFeed(nextSort);
      if (!current()) return;
      items = p.items; cursor = p.nextCursor; unread = p.unreadCount; loadState = "ready";
    } catch (e) { if (current()) { error = appErrorMessage(e); loadState = "error"; } }
  }
  async function more() {
    if (!cursor || busy) return;
    const current = requests.capture(); busy = "more"; actionError = "";
    try {
      const p = await lib.updateFeed(sort, cursor);
      if (!current()) return;
      const seen = new Set(items.map((x) => x.releaseId));
      items = [...items, ...p.items.filter((x) => !seen.has(x.releaseId))];
      cursor = p.nextCursor; unread = p.unreadCount;
    } catch (e) { if (current()) actionError = appErrorMessage(e); }
    finally { if (busy === "more") busy = ""; }
  }
  async function markRead(entry: UpdateEntry) {
    if (busy) return; busy = entry.releaseId; actionError = "";
    try {
      await lib.markUpdateRead(entry.releaseId);
      items = items.map((x) => x.releaseId === entry.releaseId ? { ...x, read: true } : x);
      unread = Math.max(0, unread - 1);
    } catch (e) { actionError = appErrorMessage(e); }
    finally { busy = ""; }
  }
  async function markAll() {
    if (busy) return; busy = "all"; actionError = "";
    try {
      const r = await lib.markAllUpdatesRead();
      items = items.map((x) => ({ ...x, read: true })); unread = r.unreadCount;
    } catch (e) { actionError = appErrorMessage(e); }
    finally { busy = ""; }
  }
  onMount(() => void load());
</script>

<section aria-label="Module updates">
  <div class="v3-toolbar">
    <span>{unread} unread</span>
    <span class="chip-row">
      <button class="button secondary small" aria-pressed={sort === "unread"} onclick={() => load("unread")}>Unread first</button>
      <button class="button secondary small" aria-pressed={sort === "newest"} onclick={() => load("newest")}>Newest</button>
      {#if unread}<button class="button secondary small" disabled={!!busy} onclick={markAll}>Mark all read</button>{/if}
    </span>
  </div>
  {#if actionError}<p class="inline-error padded" role="alert">{actionError}</p>{/if}
  {#if loadState === "loading"}<SectionState kind="loading" rows={3} />
  {:else if loadState === "error"}<SectionState kind="error" title="Updates did not load" message={error} retry={() => load()} />
  {:else if !items.length}
    <SectionState kind="empty" title="No newer versions"
      message={installedCount ? "Nothing newer than the versions already yours was returned." : "This feed follows modules already yours, and none were returned as yours."} />
  {:else}
    {#each items as entry (entry.releaseId)}
      <article class="v3-row">
        <div>
          <strong>{entry.moduleName ?? entry.moduleId}</strong>
          <small>Version {entry.version} is available in the app · you have {entry.previousVersion} · {entry.releaseChannel}{entry.publishedAt ? ` · ${new Date(entry.publishedAt).toLocaleDateString("en-GB")}` : ""}{entry.read ? " · read" : ""}</small>
          {#if entry.releaseNotes.length}<ul>{#each entry.releaseNotes as note}<li>{note}</li>{/each}</ul>
          {:else}<p>No release notes were returned.</p>{/if}
        </div>
        {#if !entry.read}<button class="button secondary small" disabled={!!busy} onclick={() => markRead(entry)}>Mark read</button>{/if}
      </article>
    {/each}
    {#if cursor}<p class="load-more"><button class="button secondary" disabled={!!busy} onclick={more}>Load more updates</button></p>{/if}
  {/if}
</section>
