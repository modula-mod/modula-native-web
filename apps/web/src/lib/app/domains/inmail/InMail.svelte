<script lang="ts">
  // B7 In-Mail: internal modula mail against deployed fd79f336 (see
  // inmail.ts). No Gmail/external-provider connection and no external
  // send-as on the web; external-sender and broadcast threads are read-only.
  // Plain text only. Preferences/forwarding/provisioning are cut: no real
  // preferences handler was found, and forwarding needs step-up.
  import { untrack } from "svelte";
  import { appErrorMessage } from "../../api";
  import SectionState from "../../SectionState.svelte";
  import Icon from "../../Icon.svelte";
  import { clock, dayKey, listTime } from "../chats/thread";
  import type { SurfaceProps } from "../contract";
  import {
    BODY_MAX, CATEGORIES, SUBJECT_MAX, THREAD_MESSAGE_CAP, canReply,
    createInMailApi, draftEditableOnWeb, isCapabilityDisabled, letterSignature,
    retainedKey, type Draft, type Folders, type HeldKey, type MailMessage, type Thread,
  } from "./inmail";

  let { session, params, go, onIdentity }: SurfaceProps = $props();
  const api = $derived(createInMailApi(session));

  let folders = $state<Folders | null>(null);
  let foldersOff = $state(false);
  let folder = $state("inbox");
  let category = $state("");
  let importantOnly = $state(false);
  let unreadOnly = $state(false);
  let query = $state("");
  let appliedQuery = $state("");
  let threads = $state<Thread[]>([]);
  let nextCursor = $state<string | null>(null);
  let loading = $state(true);
  let error = $state("");
  let notice = $state("");
  let busy = $state(false);
  let generation = 0;

  let mode = $state<"list" | "compose" | "drafts">("list");
  let detail = $state<{ thread: Thread; messages: MailMessage[] } | null>(null);
  let detailError = $state("");
  let replyBody = $state("");
  let replyKey = $state<{ body: string; key: string } | null>(null);
  let moveTo = $state("");
  let newFolder = $state("");

  let to = $state(""); let subject = $state(""); let body = $state("");
  let composeKey = $state<{ sig: string; key: string } | null>(null);
  let draftKey = $state<HeldKey | null>(null);
  let draftsGeneration = 0;
  let editing = $state<Draft | null>(null);
  let drafts = $state<Draft[]>([]);
  let draftsCursor = $state<string | null>(null);
  let draftsError = $state("");
  let draftsLoading = $state(false);
  let confirming = $state("");

  const label = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  const when = (s: string) => { const d = listTime(s); return d ? `${d}${dayKey(s) === dayKey(new Date().toISOString()) ? "" : `, ${clock(s)}`}` : ""; };
  const initials = (n: string) => n.replace(/<.*/, "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("") || "?";
  const who = (t: Thread) =>
    t.externalSender
      ? t.externalSender.displayName ? `${t.externalSender.displayName} <${t.externalSender.address}>` : t.externalSender.address
      : t.participants.map((p) => p.displayName || (p.handle ? `@${p.handle}` : "modula")).join(", ") || "modula";
  const keyFor = (sig: string, held: { sig?: string; body?: string; key: string } | null) =>
    held && (held.sig ?? held.body) === sig ? held.key : crypto.randomUUID();

  async function loadFolders() {
    try { folders = await api.folders(); foldersOff = false; }
    catch (e) { if (isCapabilityDisabled(e)) { folders = null; foldersOff = true; } else throw e; }
  }
  async function load(reset = true) {
    const gen = ++generation;
    loading = true; error = "";
    try {
      if (reset && !folders && !foldersOff) await loadFolders();
      const p = await api.list(foldersOff
        ? { cursor: reset ? null : nextCursor, q: appliedQuery }
        : { cursor: reset ? null : nextCursor, folder, category: category || undefined,
            important: importantOnly, unread: unreadOnly, q: appliedQuery });
      if (gen !== generation) return;
      threads = reset ? p.items : [...threads, ...p.items.filter((t) => !threads.some((x) => x.id === t.id))];
      nextCursor = p.nextCursor;
    } catch (e) { if (gen === generation) error = appErrorMessage(e); }
    finally { if (gen === generation) loading = false; }
  }
  async function open(id: string, full = false) {
    detailError = ""; if (!full) detail = null;
    try { if (!folders && !foldersOff) await loadFolders().catch(() => {}); detail = await api.thread(id, full); moveTo = detail.thread.folder; }
    catch (e) { detailError = appErrorMessage(e); }
  }
  $effect(() => {
    const id = params.id;
    untrack(() => { if (id) void open(id); else { detail = null; void load(); } });
  });

  async function act(fn: () => Promise<void>) {
    if (busy) return; busy = true; error = ""; detailError = ""; notice = "";
    try { await fn(); } catch (e) { (params.id ? (detailError = appErrorMessage(e)) : (error = appErrorMessage(e))); }
    finally { busy = false; }
  }
  const search = () => {
    if (query.trim() && query.trim().length < 2) { error = "Search needs at least 2 characters."; return; }
    appliedQuery = query.trim(); void load();
  };
  async function loadDrafts(reset = true) {
    const gen = ++draftsGeneration;
    draftsLoading = true; draftsError = "";
    try {
      const p = await api.drafts(reset ? null : draftsCursor);
      if (gen !== draftsGeneration) return;
      drafts = reset ? p.items : [...drafts, ...p.items.filter((d) => !drafts.some((x) => x.id === d.id))];
      draftsCursor = p.nextCursor;
    } catch (e) { if (gen === draftsGeneration) draftsError = appErrorMessage(e); }
    finally { if (gen === draftsGeneration) draftsLoading = false; }
  }
  function startCompose(d: Draft | null = null) {
    editing = d; to = d?.recipients[0] ?? ""; subject = d?.subject ?? ""; body = d?.body ?? "";
    composeKey = null; draftKey = null; mode = "compose"; error = "";
  }
</script>

<section class="inmail" aria-label="In-Mail">
{#if params.id}
  <button class="chrome-glass back" type="button" onclick={() => go("in-mail")} aria-label="Back to In-Mail"><Icon name="back" size={19} /></button>
  {#if detailError && !detail}
    <SectionState kind="error" title="This letter did not load" message={detailError} retry={() => open(params.id)} />
  {:else if !detail}
    <SectionState kind="loading" />
  {:else}
    {@const t = detail.thread}
    <article class="mail">
      <h2>{t.subject}</h2>
      <p class="meta">{who(t)} · {when(t.updatedAt)}{t.important ? " · Important" : ""}{t.broadcast ? " · Newsroom broadcast" : ""}</p>
      {#if t.sendStatus}<p class="status">Delivery: {t.sendStatus}{t.sendError ? ` — ${t.sendError}` : ""}</p>{/if}
      {#if detail.messages.length >= THREAD_MESSAGE_CAP}
        <p class="note">Showing the first {THREAD_MESSAGE_CAP} messages. The server does not page a thread, so later messages may not be here.</p>
      {/if}
      {#each detail.messages as m (m.id)}
        <section class="msg" class:own={m.isOwn}>
          <header>
            <span class="face" aria-hidden="true">{initials(m.isOwn ? "You" : m.externalSender?.displayName ?? m.externalSender?.address ?? m.sender.displayName ?? "modula")}</span>
            {#if m.externalSender}
              <strong>{m.externalSender.displayName ?? m.externalSender.address}</strong> <span class="meta">{m.externalSender.address} </span> <span class="mark">External</span>
            {:else if m.sender.handle && !m.isOwn}
              <button class="who" type="button" onclick={() => onIdentity(m.sender.handle)}>{m.sender.displayName || `@${m.sender.handle}`}</button>
              <span class="meta">@{m.sender.handle}</span>
            {:else}<strong>{m.isOwn ? "You" : m.sender.displayName || "modula"}</strong>{/if}
            <span class="meta when">{when(m.sentAt)}</span>
          </header>
          {#if m.deleted}<p class="note">This message was deleted.</p>
          {:else}<p class="body">{m.fullBody ?? m.body}</p>{/if}
          {#if m.hasFullBody && m.fullBody === null}
            <button class="button secondary small" type="button" disabled={busy} onclick={() => act(() => open(t.id, true))}>Load the full letter</button>
          {/if}
          {#each m.attachments as a (a.id)}
            <p class="meta">Attachment: {a.filename} · {a.mimeType || a.kind} · {a.byteSize.toLocaleString("en-GB")} bytes. Downloading mail attachments is not on the web yet.</p>
          {/each}
          {#if m.sendStatus}<p class="status">Delivery: {m.sendStatus}{m.sendError ? ` — ${m.sendError}` : ""}</p>{/if}
        </section>
      {/each}

      <div class="row">
        {#if folders}
          <label>Folder
            <select bind:value={moveTo}>
              {#each folders.system.filter((s) => s.id !== "drafts") as s (s.id)}<option value={s.id}>{label(s.id)}</option>{/each}
              {#each folders.folders as f (f.id)}<option value={f.id}>{f.name}</option>{/each}
            </select>
          </label>
          <button class="button secondary small" type="button" disabled={busy || moveTo === t.folder}
            onclick={() => act(async () => { await api.move(t.id, moveTo); await loadFolders(); await open(t.id); notice = "Moved."; })}>Move</button>
          <button class="button secondary small" type="button" disabled={busy}
            onclick={() => act(async () => { await api.important(t.id, !t.important); await open(t.id); })}>
            {t.important ? "Remove Important" : "Mark Important"}</button>
        {/if}
        <button class="button secondary small" type="button" disabled={busy}
          onclick={() => act(async () => { await api.markUnread(t.id); go("in-mail"); })}>Mark unread</button>
      </div>
      {#if t.folder === "trash"}<p class="note">Letters in Trash are deleted by the server after 30 days.</p>{/if}

      {#if canReply(t)}
        <div class="reply chrome-glass">
        <label class="field">Reply
          <textarea bind:value={replyBody} rows="5" maxlength={BODY_MAX} placeholder="Write plainly…"></textarea>
        </label>
        <button class="button primary" type="button" disabled={busy || !replyBody.trim()}
          onclick={() => act(async () => {
            const key = keyFor(replyBody, replyKey); replyKey = { body: replyBody, key };
            await api.reply(t.id, replyBody, key); replyBody = ""; replyKey = null; await open(t.id);
          })}>Send reply</button>
        </div>
      {:else if t.broadcast}
        <p class="note">Newsroom broadcasts do not accept replies.</p>
      {:else}
        <p class="note">This letter came from outside modula. Replying to external mail is not on the web yet — no Gmail or other provider is connected here.</p>
      {/if}
      {#if detailError}<p class="err" role="alert">{detailError}</p>{/if}
      {#if notice}<p class="note" role="status">{notice}</p>{/if}
    </article>
  {/if}
{:else}
  <div class="head">
    <h2 class="large">In-Mail</h2>
    <button class="button primary small" type="button" onclick={() => startCompose()}><Icon name="compose" size={16} /> Write</button>
    <button class="button secondary small" type="button" aria-pressed={mode === "drafts"}
      onclick={() => { mode = mode === "drafts" ? "list" : "drafts"; if (mode === "drafts") void loadDrafts(); }}>Drafts</button>
    <button class="button secondary small" type="button" disabled={loading} onclick={() => { mode = "list"; void load(); }}>Refresh</button>
  </div>
  <p class="note">Internal modula mail only. Gmail and other providers are not connected, and external send-as is not offered on the web.</p>
  {#if error && mode !== "compose"}<p class="err" role="alert">{error}</p>{/if}
  {#if notice}<p class="note" role="status">{notice}</p>{/if}

  {#if mode === "compose"}
    <form class="mail" onsubmit={(e) => e.preventDefault()}>
      <h2>{editing ? "Edit draft" : "Write a letter"}</h2>
      <label class="field">To — a modula handle<input bind:value={to} placeholder="@handle" autocomplete="off" disabled={busy} /></label>
      <label class="field">Subject<input bind:value={subject} maxlength={SUBJECT_MAX} disabled={busy} /></label>
      <label class="field">Letter<textarea bind:value={body} rows="9" maxlength={BODY_MAX} disabled={busy}></textarea></label>
      <p class="meta">{body.length.toLocaleString("en-GB")} / {BODY_MAX.toLocaleString("en-GB")} · plain text, no attachments on the web yet</p>
      {#if error}<p class="err" role="alert">{error}</p>{/if}
      <div class="row">
        {#if editing}
          <button class="button primary" type="button" disabled={busy}
            onclick={() => act(async () => { editing = await api.updateDraft(editing!, to, subject, body); notice = "Draft saved."; })}>Save draft</button>
          <button class="button secondary" type="button" disabled={busy || !to.trim() || !subject.trim() || !body.trim()}
            onclick={() => act(async () => {
              const saved = await api.updateDraft(editing!, to, subject, body);
              // Adopt the saved version before sending: if the send fails,
              // Save/Send retries must carry the new expectedVersion, not
              // conflict forever against the stale one.
              editing = saved;
              const sent = await api.sendDraft(saved); editing = null; mode = "list";
              if (sent.threadId) go("in-mail", { id: sent.threadId }); else await load();
            })}>Send draft</button>
        {:else}
          <button class="button primary" type="button" disabled={busy || !to.trim() || !subject.trim() || !body.trim()}
            onclick={() => act(async () => {
              const sig = `${to}\n${subject}\n${body}`; const key = keyFor(sig, composeKey);
              composeKey = { sig, key };
              const t = await api.compose(to, subject, body, key); composeKey = null; mode = "list";
              if (t.id) go("in-mail", { id: t.id }); else await load();
            })}>Send</button>
          <button class="button secondary" type="button" disabled={busy || (!to.trim() && !subject.trim() && !body.trim())}
            onclick={() => act(async () => {
              draftKey = retainedKey(letterSignature(to, subject, body), draftKey);
              editing = await api.createDraft(to, subject, body, draftKey.key);
              draftKey = null; notice = "Draft saved.";
            })}>Save as draft</button>
        {/if}
        <button class="button secondary" type="button" disabled={busy} onclick={() => { mode = "list"; editing = null; }}>Cancel</button>
      </div>
    </form>
  {:else if mode === "drafts"}
    {#if draftsError}<SectionState kind="error" title="Drafts did not load" message={draftsError} retry={() => loadDrafts()} />
    {:else if draftsLoading && !drafts.length}<SectionState kind="loading" />
    {:else if !drafts.length}<SectionState kind="empty" title="No In-Mail drafts" message="A letter you save as a draft will wait here." />
    {:else}
      {#each drafts as d (d.id)}
        <article class="msg">
          <strong>{d.subject ?? "(No subject)"}</strong>
          <p class="meta">{d.recipients.join(", ") || "No recipient yet"} · {when(d.updatedAt)} · {d.state}{d.attachmentCount ? ` · ${d.attachmentCount} attachment(s)` : ""}</p>
          <p class="body clamp">{d.body}</p>
          {#if draftEditableOnWeb(d)}
            <div class="row">
              <button class="button secondary small" type="button" onclick={() => startCompose(d)}>Open draft</button>
              {#if confirming === d.id}
                <button class="button danger-outline small" type="button" disabled={busy}
                  onclick={() => act(async () => { await api.deleteDraft(d); confirming = ""; await loadDrafts(); })}>Confirm delete</button>
                <button class="button secondary small" type="button" onclick={() => (confirming = "")}>Keep it</button>
              {:else}
                <button class="button secondary small" type="button" onclick={() => (confirming = d.id)}>Delete</button>
              {/if}
            </div>
          {:else}
            <p class="note">This draft has attachments, a reply thread, several or external recipients, or was already sent — it cannot be edited safely on the web yet, so it is left exactly as it is.</p>
          {/if}
        </article>
      {/each}
      {#if draftsCursor}<button class="button secondary" type="button" disabled={draftsLoading} onclick={() => loadDrafts(false)}>More drafts</button>{/if}
    {/if}
  {:else}
    {#if folders}
      <nav class="tabs" aria-label="In-Mail folders">
        {#each folders.system.filter((s) => s.id !== "drafts") as s (s.id)}
          <button type="button" aria-pressed={folder === s.id} class:on={folder === s.id}
            onclick={() => { folder = s.id; if (s.id !== "inbox") category = ""; void load(); }}>
            {label(s.id)}{s.unread ? ` (${s.unread} unread)` : ""}</button>
        {/each}
        <button type="button" aria-pressed={folder === "all"} class:on={folder === "all"}
          onclick={() => { folder = "all"; category = ""; void load(); }}>All Mail</button>
        {#each folders.folders as f (f.id)}
          <button type="button" aria-pressed={folder === f.id} class:on={folder === f.id}
            onclick={() => { folder = f.id; category = ""; void load(); }}>{f.name}{f.unread ? ` (${f.unread} unread)` : ""}</button>
        {/each}
      </nav>
      {#if folder === "inbox"}
        <nav class="tabs" aria-label="Inbox categories">
          <button type="button" class:on={!category} onclick={() => { category = ""; void load(); }}>All inbox</button>
          {#each CATEGORIES as c (c)}
            <button type="button" class:on={category === c} onclick={() => { category = c; void load(); }}>{label(c)}</button>
          {/each}
        </nav>
      {/if}
      <div class="tabs" role="group" aria-label="Filter letters">
        <button type="button" class:on={importantOnly} aria-pressed={importantOnly} onclick={() => { importantOnly = !importantOnly; void load(); }}>Important</button>
        <button type="button" class:on={unreadOnly} aria-pressed={unreadOnly} onclick={() => { unreadOnly = !unreadOnly; void load(); }}>Unread</button>
      </div>
      <details>
        <summary>Your folders</summary>
        <div class="row">
          <input bind:value={newFolder} maxlength="40" placeholder="New folder name" aria-label="New folder name" />
          <button class="button secondary small" type="button" disabled={busy || !newFolder.trim()}
            onclick={() => act(async () => { await api.createFolder(newFolder); newFolder = ""; await loadFolders(); })}>Create folder</button>
        </div>
        {#each folders.folders as f (f.id)}
          <div class="row"><span>{f.name} · {f.total} letters</span>
            {#if confirming === f.id}
              <button class="button danger-outline small" type="button" disabled={busy}
                onclick={() => act(async () => { await api.deleteFolder(f.id); confirming = ""; folder = "inbox"; await loadFolders(); await load(); })}>
                Confirm — letters return to Inbox</button>
              <button class="button secondary small" type="button" onclick={() => (confirming = "")}>Keep it</button>
            {:else}<button class="button secondary small" type="button" onclick={() => (confirming = f.id)}>Delete folder</button>{/if}
          </div>
        {/each}
        <p class="note">Renaming, nesting and folder colours are not on the web yet.</p>
      </details>
    {:else if foldersOff}
      <p class="note">Folders are not available right now, so this is your plain In-Mail list.</p>
    {/if}

    <form class="search chrome-glass" onsubmit={(e) => { e.preventDefault(); search(); }}>
      <Icon name="search" size={17} />
      <input class="grow" bind:value={query} maxlength="200" placeholder="Search In-Mail (at least 2 characters)" aria-label="Search In-Mail" />
      <button class="button secondary small" type="submit">Search</button>
      {#if appliedQuery}<button class="button secondary small" type="button" onclick={() => { query = ""; appliedQuery = ""; void load(); }}>Clear</button>{/if}
    </form>

    {#if loading && !threads.length}<SectionState kind="loading" />
    {:else if error && !threads.length}<SectionState kind="error" title="In-Mail did not load" message={error} retry={() => load()} />
    {:else if !threads.length}
      <SectionState kind="empty" title="Nothing here" message={appliedQuery ? "No letters match that search in this view." : "No letters in this view."} />
    {:else}
      {#each threads as t (t.id)}
        <button class="thread" class:unread={t.unread} type="button" onclick={() => go("in-mail", { id: t.id })}>
          <span class="face big" aria-hidden="true">{initials(who(t))}</span>
          <span class="thread-main">
            <span class="thread-top"><span class="sender">{who(t)}</span>{#if t.externalSender}<span class="mark">External</span>{/if}<span class="when">{listTime(t.updatedAt)}</span></span>
            <strong>{t.subject}</strong>
            <span class="preview">{t.preview}</span>
            {#if t.important || t.hasAttachments || t.broadcast}<span class="meta">{[t.important && "Important", t.hasAttachments && "Attachment", t.broadcast && "Broadcast"].filter(Boolean).join(" · ")}</span>{/if}
            {#if t.sendStatus}<span class="status">Delivery: {t.sendStatus}{t.sendError ? ` — ${t.sendError}` : ""}</span>{/if}
          </span>
          {#if t.unread}<span class="dot"><span class="visually-hidden">Unread</span></span>{/if}
        </button>
      {/each}
      {#if nextCursor}<button class="button secondary" type="button" disabled={loading} onclick={() => load(false)}>More letters</button>{/if}
    {/if}
  {/if}
{/if}

</section>

<style>
  /* R3, native map 3 section 6: mail is not chat — canvas rows, full-width
     reading cards, glass only on search/reply controls (shared
     .chrome-glass fallbacks). Logic above is untouched. */
  .inmail { display: block; padding: 20px var(--inset) 32px; }
  .large { white-space: nowrap; font-size: 2.125rem; font-weight: 700; letter-spacing: -0.02em; line-height: 1.1; }
  .head { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
  .head h2 { flex: 1 0 100%; } @media (min-width: 560px) { .head h2 { flex: 1; } }
  .back { inline-size: 44px; block-size: 44px; display: grid; place-items: center; border-radius: 999px; }
  .mail { display: grid; gap: 14px; margin-top: 14px; }
  .mail > h2 { font-size: 1.25rem; font-weight: 650; line-height: 1.25; overflow-wrap: anywhere; }
  .msg { display: grid; gap: 10px; background: var(--surface); border-radius: var(--radius-balanced); box-shadow: inset 0 0 0 0.7px color-mix(in srgb, var(--text-1) 8%, transparent); padding: 16px; margin-top: 10px; overflow-wrap: anywhere; }
  .msg.own { background: color-mix(in srgb, var(--accent) 7%, var(--surface)); }
  .msg header { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; font-size: 0.9375rem; }
  .face { display: grid; place-items: center; inline-size: 32px; block-size: 32px; flex: none; border-radius: 50%; background: var(--tint); font-size: 0.78rem; font-weight: 650; }
  .face.big { inline-size: 40px; block-size: 40px; font-size: 0.88rem; }
  .mark { padding: 2px 8px; border-radius: 999px; background: color-mix(in srgb, var(--text-1) 8%, transparent); color: var(--text-2); font-size: 0.6875rem; font-weight: 650; }
  .body { white-space: pre-wrap; max-inline-size: 68ch; line-height: 1.55; }
  .clamp { display: -webkit-box; -webkit-line-clamp: 3; line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
  .meta, .note { color: var(--text-2); font-size: 0.8125rem; }
  .status { color: var(--text-2); font-size: 0.8125rem; font-weight: 650; }
  .err { color: var(--danger); }
  .row { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin-block: 10px; }
  .field { display: grid; gap: 6px; font-weight: 600; font-size: 0.9375rem; }
  input, textarea, select { min-height: 44px; padding: 10px 12px; border: 1px solid var(--separator); border-radius: var(--radius-control); background: var(--surface); color: var(--text-1); font: inherit; max-width: 100%; }
  .search { display: flex; align-items: center; gap: 6px; padding: 4px 4px 4px 14px; border-radius: 999px; color: var(--text-3); margin-block: 12px; }
  .search input { flex: 1; min-inline-size: 0; border: 0; background: none; outline: none; padding-inline: 4px; }
  .search:focus-within, .reply:focus-within { box-shadow: 0 0 0 3px var(--tint), inset 0 0 0 1px var(--accent); }
  .tabs { display: flex; gap: 6px; margin-block: 10px; overflow-x: auto; padding-block: 2px; scrollbar-width: none; }
  .tabs button { min-height: 44px; padding: 0 14px; flex: none; border: 0; border-radius: 999px; background: var(--elevated); color: var(--text-2); font: inherit; font-size: 0.8125rem; font-weight: 650; white-space: nowrap; }
  .tabs button.on { background: var(--text-1); color: var(--canvas); }
  .thread { display: flex; gap: 12px; align-items: flex-start; inline-size: 100%; text-align: start; padding: 12px 2px; border: 0; border-block-end: 1px solid var(--separator); background: none; color: var(--text-1); font: inherit; overflow-wrap: anywhere; }
  .thread:hover { background: color-mix(in srgb, var(--text-1) 3%, transparent); }
  .thread-main { flex: 1; min-inline-size: 0; display: grid; gap: 2px; }
  .thread-top { display: flex; align-items: baseline; gap: 8px; min-inline-size: 0; }
  .sender { font-size: 0.9375rem; overflow-wrap: anywhere; }
  .when { margin-inline-start: auto; flex: none; color: var(--text-3); font-size: 0.75rem; }
  .thread strong { font-weight: 500; line-height: 1.3; }
  .thread.unread strong, .thread.unread .sender { font-weight: 700; }
  .thread.unread .when { color: var(--accent-strong); font-weight: 700; }
  .dot { inline-size: 10px; block-size: 10px; flex: none; margin-block-start: 8px; border-radius: 50%; background: var(--accent); }
  .preview { color: var(--text-2); font-size: 0.9375rem; line-height: 1.35; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  /* The full editor stays in flow after the letters, never stuck over them. */
  .reply { display: grid; gap: 10px; padding: 14px; border-radius: var(--radius-panel); }
  .reply textarea { border: 0; background: color-mix(in srgb, var(--text-1) 5%, transparent); resize: vertical; }
  .reply .button { justify-self: end; }
  form.mail { background: var(--surface); border-radius: var(--radius-panel); box-shadow: inset 0 0 0 0.7px color-mix(in srgb, var(--text-1) 8%, transparent); padding: 18px; }
  .who { border: 0; background: none; color: var(--accent-strong); font: inherit; font-weight: 700; padding: 0; min-height: 44px; }
  summary { min-height: 44px; display: flex; align-items: center; cursor: pointer; }
</style>
