<script lang="ts">
  // In-Mail, read-only on the web. Every call is a GET against the real
  // /v1/in-mail routes (verified live 2026-12-22). There is no compose,
  // reply, move, read-state or send action here — writing stays in the
  // app for now, and this surface says so rather than faking it.
  // Folder views are capability-gated on the server (inMailFolders): when
  // the switch is off, folders are an honest unavailable state and the
  // plain, ungated list is what is shown — never invented folder counts.
  // Opening a thread marks it read on the server; that is said in the UI.
  import { onMount } from "svelte";
  import Icon from "./Icon.svelte";
  import SectionState from "./SectionState.svelte";
  import { appErrorMessage, relativeTime } from "./api";
  import {
    inMailThreadParty, isCapabilityDisabled,
    type InMailDraft, type InMailFolders, type InMailMessage,
    type InMailThread, type V3Api,
  } from "./v3";
  import { createRequestSequencer } from "./requests";

  let { v3 }: { v3: V3Api } = $props();

  let loadState = $state<"loading" | "ready" | "error">("loading");
  let error = $state("");
  let action = $state("");
  let busy = $state("");
  let threads = $state<InMailThread[]>([]);
  let cursor = $state<string | null>(null);
  let more = $state(false);
  let query = $state("");
  let appliedQuery = $state("");
  // null folder = the plain list (all mail, ungated). A string folder is
  // only ever set after the capability check said folders are enabled.
  let folder = $state<string | null>(null);
  let foldersState = $state<"checking" | "enabled" | "unavailable" | "error">("checking");
  let folders = $state<InMailFolders | null>(null);
  let foldersError = $state("");
  let selected = $state<InMailThread | null>(null);
  let messages = $state<InMailMessage[]>([]);
  let detailState = $state<"loading" | "ready" | "error">("loading");
  let detailError = $state("");
  let drafts = $state<InMailDraft[]>([]);
  let draftsState = $state<"idle" | "loading" | "ready" | "error">("idle");
  let draftsError = $state("");
  let draftsCursor = $state<string | null>(null);
  let draftsMore = $state(false);

  const requests = createRequestSequencer();
  const fresh = (old: InMailThread[], next: InMailThread[]) =>
    [...old, ...next.filter((x) => !old.some((y) => y.id === x.id))];
  const folderLabel = (id: string) => id.charAt(0).toUpperCase() + id.slice(1);

  async function loadFolders() {
    foldersState = "checking"; foldersError = "";
    try {
      const enabled = await v3.inMailFoldersEnabled();
      if (!enabled) { foldersState = "unavailable"; folders = null; return; }
      folders = await v3.inMailFolders();
      foldersState = "enabled";
    } catch (e) {
      if (isCapabilityDisabled(e)) { foldersState = "unavailable"; folders = null; return; }
      foldersState = "error"; foldersError = appErrorMessage(e);
    }
  }

  async function load() {
    const current = requests.begin();
    loadState = "loading"; error = ""; selected = null; messages = [];
    cursor = null; more = false;
    try {
      const p = folder
        ? await v3.inMailFolderList(folder, null)
        : await v3.inMailList(null, appliedQuery || undefined);
      if (!current()) return;
      threads = p.items; cursor = p.nextCursor; more = p.hasMore;
      loadState = "ready";
    } catch (e) {
      if (!current()) return;
      if (folder && isCapabilityDisabled(e)) {
        // The capability went away between the check and the call: fall
        // back to the plain list and say folders are unavailable.
        foldersState = "unavailable"; folders = null; folder = null;
        try {
          const p = await v3.inMailList(null, appliedQuery || undefined);
          if (!current()) return;
          threads = p.items; cursor = p.nextCursor; more = p.hasMore;
          loadState = "ready";
        } catch (e2) {
          if (current()) { error = appErrorMessage(e2); loadState = "error"; }
        }
        return;
      }
      error = appErrorMessage(e); loadState = "error";
    }
  }

  async function chooseFolder(next: string | null) {
    if (busy) return;
    folder = next;
    if (next === "drafts") void loadDrafts();
    await load();
  }

  async function search(event: SubmitEvent) {
    event.preventDefault();
    appliedQuery = query.trim();
    folder = null;
    await load();
  }

  async function openThread(t: InMailThread) {
    if (busy) return;
    const current = requests.begin();
    selected = t; messages = []; detailState = "loading"; detailError = "";
    try {
      const d = await v3.inMailThread(t.id);
      if (!current()) return;
      selected = d.thread; messages = d.messages; detailState = "ready";
      // The server marked this thread read when it was opened.
      threads = threads.map((x) => x.id === t.id ? { ...x, unread: false, markedUnread: false } : x);
    } catch (e) {
      if (current()) { detailError = appErrorMessage(e); detailState = "error"; }
    }
  }

  async function loadMore() {
    if (!cursor || busy) return;
    const cur = cursor;
    const current = requests.capture();
    busy = "more"; action = "";
    try {
      const p = folder
        ? await v3.inMailFolderList(folder, cur)
        : await v3.inMailList(cur, appliedQuery || undefined);
      if (!current()) return;
      threads = fresh(threads, p.items); cursor = p.nextCursor; more = p.hasMore;
    } catch (e) {
      if (current()) action = appErrorMessage(e);
    } finally { if (busy === "more") busy = ""; }
  }

  async function loadDrafts() {
    draftsState = "loading"; draftsError = "";
    try {
      const p = await v3.inMailDrafts();
      drafts = p.items; draftsCursor = p.nextCursor; draftsMore = p.hasMore;
      draftsState = "ready";
    } catch (e) { draftsError = appErrorMessage(e); draftsState = "error"; }
  }

  async function loadMoreDrafts() {
    if (!draftsCursor || busy) return;
    busy = "drafts"; action = "";
    try {
      const p = await v3.inMailDrafts(draftsCursor);
      drafts = [...drafts, ...p.items.filter((x) => !drafts.some((y) => y.id === x.id))];
      draftsCursor = p.nextCursor; draftsMore = p.hasMore;
    } catch (e) { action = appErrorMessage(e); }
    finally { if (busy === "drafts") busy = ""; }
  }

  onMount(() => { void loadFolders(); void load(); });
</script>

<div class="mail-surface">
  <p class="hub-note">Read-only on the web — writing, replies and sending stay in the app for now. Opening a thread marks it read.</p>

  {#if selected}
    <button class="text-link" onclick={load}>← Back to In-Mail</button>
    <h3 class="section-title">{selected.subject}</h3>
    <p class="hub-note">{inMailThreadParty(selected)}{selected.folder ? ` · ${folderLabel(selected.folder)}` : ""}{selected.category ? ` · ${selected.category}` : ""}</p>
    {#if detailState === "loading"}<SectionState kind="loading" rows={4} />
    {:else if detailState === "error"}<SectionState kind="error" title="This thread did not load" message={detailError} retry={() => selected && openThread(selected)} />
    {:else if !messages.length}<SectionState kind="empty" title="No messages in this thread" message="The server returned this thread without messages, so nothing is invented here." />
    {:else}
      {#each messages as m (m.id)}
        <article class="v3-row mail-message">
          <div>
            <p><strong>{m.senderName}</strong> <small>{relativeTime(m.sentAt)}</small></p>
            <p class="mail-body">{m.body}</p>
            {#if m.hasFullBody && !m.body}<p class="hub-note">The full text of this message is not available on the web yet.</p>{/if}
            {#if m.attachments.length}<small>Attachments: {m.attachments.map((a) => a.filename).join(", ")}</small>{/if}
          </div>
        </article>
      {/each}
    {/if}
  {:else}
    <form class="mail-search" onsubmit={search}>
      <label class="search-field v3-search"><Icon name="search" size={18} /><span class="visually-hidden">Search mail</span><input type="search" bind:value={query} placeholder="Search mail" /></label>
      <button class="button secondary small" type="submit">Search</button>
    </form>

    {#if foldersState === "enabled" && folders}
      <div class="chip-row padded-row" role="tablist" aria-label="Mail folders">
        <button class="chip" class:on={folder === null} onclick={() => chooseFolder(null)}>All mail</button>
        {#each folders.system as f (f.id)}
          <button class="chip" class:on={folder === f.id} onclick={() => chooseFolder(f.id)}>{folderLabel(f.id)} · {f.unread ? `${f.unread} unread / ` : ""}{f.total}</button>
        {/each}
        {#each folders.custom as f (f.id)}
          <button class="chip" class:on={folder === f.id} onclick={() => chooseFolder(f.id)}>{f.name} · {f.unread ? `${f.unread} unread / ` : ""}{f.total}</button>
        {/each}
      </div>
    {:else if foldersState === "unavailable"}
      <p class="hub-note" role="status">Folders are not available right now, so all of your mail is shown in one list — no folder counts are invented.</p>
    {:else if foldersState === "error"}
      <p class="inline-error padded" role="alert">Folders did not load: {foldersError} Your mail below is still real. <button class="text-link" onclick={loadFolders}>Try folders again</button></p>
    {/if}

    {#if action}<p class="inline-error padded" role="alert">{action}</p>{/if}

    {#if folder === "drafts"}
      <h3 class="section-title">Drafts</h3>
      <p class="hub-note">Drafts you started in the app. Editing and sending drafts stay in the app for now.</p>
      {#if draftsState === "loading"}<SectionState kind="loading" rows={3} />
      {:else if draftsState === "error"}<SectionState kind="error" title="Drafts did not load" message={draftsError} retry={loadDrafts} />
      {:else if !drafts.length}<SectionState kind="empty" title="No mail drafts" message="Drafts you start in the app will appear here." />
      {:else}
        {#each drafts as d (d.id)}
          <article class="v3-row"><div><p>{d.subject || "(No subject)"}</p><small>{d.recipients.length ? `To ${d.recipients.join(", ")} · ` : ""}{relativeTime(d.updatedAt)}</small>{#if d.body}<p class="mail-preview">{d.body}</p>{/if}</div></article>
        {/each}
        {#if draftsMore && draftsCursor}<p class="load-more"><button class="button secondary" disabled={!!busy} onclick={loadMoreDrafts}>Load more drafts</button></p>{/if}
      {/if}
    {/if}

    {#if loadState === "loading"}<SectionState kind="loading" rows={5} />
    {:else if loadState === "error"}<SectionState kind="error" title="In-Mail did not load" message={error} retry={load} />
    {:else if !threads.length}<SectionState kind="empty" title="No mail here" message={appliedQuery ? "No real mail matches that search." : "When mail arrives, it will be here. No messages are invented."} />
    {:else}
      <div class="mail-list">
        {#each threads as t (t.id)}
          <button class="v3-card mail-row" onclick={() => openThread(t)}>
            <strong>{t.subject}{#if t.unread} <span class="chip quiet">Unread</span>{/if}{#if t.important} <span class="chip quiet">Important</span>{/if}</strong>
            <span>{inMailThreadParty(t)}</span>
            {#if t.preview}<span class="mail-preview">{t.preview}</span>{/if}
            <small>{relativeTime(t.updatedAt)}{t.hasAttachments ? " · attachment" : ""}{t.broadcast ? " · broadcast — replies are not accepted" : ""}</small>
          </button>
        {/each}
      </div>
      {#if more && cursor}<p class="load-more"><button class="button secondary" disabled={!!busy} onclick={loadMore}>Load more mail</button></p>{/if}
    {/if}
  {/if}
</div>

<style>
  .mail-surface { display: grid; gap: 14px; padding: 0 18px; }
  .mail-search { display: flex; gap: 10px; align-items: center; }
  .mail-search .search-field { flex: 1; }
  .mail-list { display: grid; gap: 10px; }
  .mail-row { width: 100%; }
  .mail-preview { display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .mail-body { white-space: pre-wrap; }
  .mail-message { align-items: start; }
  .chip.on { border-color: var(--accent); color: var(--accent); }
</style>
