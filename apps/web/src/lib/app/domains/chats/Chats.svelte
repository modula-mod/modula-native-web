<script lang="ts">
  // B6 Standard chats by polling. Contract and encryption boundary live in
  // chats.ts (deployed fd79f336 handlers): only a fresh server row saying
  // "plaintext" ever opens, encrypted chats are an honest phone row with no
  // preview, no composer and no toggle, and nothing here claims realtime —
  // visible surfaces poll, hidden ones do not.
  import { onMount, untrack } from "svelte";
  import SectionState from "../../SectionState.svelte";
  import { appErrorMessage } from "../../api";
  import { createRequestSequencer, runLatest } from "../../requests";
  import type { SurfaceProps } from "../contract";
  import {
    CONVERSATION_POLL_MS,
    INBOX_POLL_MS,
    MESSAGE_MAX,
    canEdit,
    completeSettingAction,
    conversationPreview,
    conversationTitle,
    createChatsApi,
    isEncryptedError,
    isStandard,
    mergeMessages,
    pendingSendFor,
    orderConversations,
    pollDelayMs,
    pollStandardConversation,
    stillStandardConversation,
    type ChatCapabilities,
    type ChatMessage,
    type Conversation,
    type ConversationSettingPatch,
    type MessageRequest,
    type PendingSend,
  } from "./chats";

  let { session, params, go, onIdentity }: SurfaceProps = $props();
  // Dispatch keys this entry by view+params, so a params change remounts:
  // capturing the initial session and id is the contract, not a missed update.
  const api = untrack(() => createChatsApi(session));
  const openId = untrack(() => params.id ?? null);
  const REACTIONS = ["❤️", "👍", "😂", "😮", "😢", "🙏"];

  let caps = $state<ChatCapabilities>({ chatPins: false, markUnread: false });
  let notice = $state("");

  // --- Inbox -----------------------------------------------------------------
  type Tab = "chats" | "requests" | "archived";
  let tab = $state<Tab>("chats");
  let list = $state<Conversation[]>([]);
  let listCursor = $state<string | null>(null);
  let listPages = $state(0);
  let listState = $state<"loading" | "ready" | "error">("loading");
  let listError = $state("");
  let loadingMore = $state(false);
  let requests = $state<MessageRequest[]>([]);
  let requestsError = $state("");
  let requestsLoaded = $state(false);
  let newHandle = $state("");
  let starting = $state(false);
  let busyRow = $state("");
  const listSeq = createRequestSequencer();

  async function loadList(quiet = false) {
    if (!quiet) listState = "loading";
    try {
      const r = await runLatest(listSeq, () => api.list(tab === "archived"));
      if (r.stale) return;
      list = orderConversations(r.value.items);
      listCursor = r.value.nextCursor;
      listPages = 1;
      listState = "ready";
      listError = "";
    } catch (e) {
      if (quiet && listState === "ready") throw e; // poll backoff, keep the rows
      listState = "error";
      listError = appErrorMessage(e);
      if (quiet) throw e;
    }
  }

  async function loadMoreList() {
    if (!listCursor || loadingMore) return;
    loadingMore = true;
    const current = listSeq.capture();
    try {
      const p = await api.list(tab === "archived", listCursor);
      if (!current()) return;
      const seen = new Set(list.map((c) => c.id));
      list = orderConversations([...list, ...p.items.filter((c) => !seen.has(c.id))]);
      listCursor = p.nextCursor;
      listPages += 1;
    } catch (e) {
      notice = appErrorMessage(e);
    } finally {
      loadingMore = false;
    }
  }

  async function loadRequests() {
    try {
      requests = await api.requests();
      requestsError = "";
    } catch (e) {
      requestsError = appErrorMessage(e);
    } finally {
      requestsLoaded = true;
    }
  }

  function showTab(next: Tab) {
    if (next === tab) return;
    tab = next;
    notice = "";
    if (next !== "requests") void loadList();
  }

  // Setting endpoints confirm only a boolean, and this is not sequenced
  // against polling: a poll may install a fresher row (an e2ee one with
  // its preview dropped) while the request is in flight. So an action
  // returns just the confirmed patch, and completeSettingAction lands it
  // on the current list row and current conversation — never on the row
  // captured when the button was rendered, and not at all if it is gone.
  async function rowAction(c: Conversation, act: () => Promise<ConversationSettingPatch>) {
    if (busyRow) return;
    busyRow = c.id;
    notice = "";
    try {
      const patch = await act();
      const done = completeSettingAction(
        list,
        conversation,
        c.id,
        patch,
        openId || tab === "requests" ? null : tab === "archived",
      );
      list = done.list;
      conversation = done.conversation;
    } catch (e) {
      notice = appErrorMessage(e);
    } finally {
      busyRow = "";
    }
  }

  const toggleMute = (c: Conversation) =>
    rowAction(c, async () => ({ muted: await api.setMuted(c, !c.muted) }));
  const togglePin = (c: Conversation) =>
    rowAction(c, async () => ({ pinned: await api.setPinned(c, !c.pinned) }));
  const toggleUnread = (c: Conversation) =>
    rowAction(c, async () => ({ markedUnread: await api.setMarkedUnread(c, !c.markedUnread) }));
  const toggleArchive = (c: Conversation) =>
    rowAction(c, async () => ({ archived: await api.setArchived(c, !c.archived) }));

  async function startChat() {
    const handle = newHandle.trim();
    if (!handle || starting) return;
    starting = true;
    notice = "";
    try {
      // Handle only, never initial text: the chat may already exist
      // encrypted, and only this answer says which it is.
      const c = await api.start(handle);
      if (!c.id) throw new Error("modula did not return that conversation.");
      go("chats", { id: c.id });
    } catch (e) {
      notice = appErrorMessage(e);
    } finally {
      starting = false;
    }
  }

  async function answerRequest(r: MessageRequest, accept: boolean) {
    if (busyRow) return;
    busyRow = r.id;
    notice = "";
    try {
      if (accept) {
        const c = await api.acceptRequest(r.id);
        requests = requests.filter((x) => x.id !== r.id);
        // The accepted row decides: an encrypted chat goes to its phone
        // row, never to a composer.
        go("chats", { id: c.id || r.conversationId });
        return;
      }
      await api.declineRequest(r.id);
      requests = requests.filter((x) => x.id !== r.id);
    } catch (e) {
      notice = appErrorMessage(e);
      void loadRequests();
    } finally {
      busyRow = "";
    }
  }

  // --- Conversation ------------------------------------------------------------
  let conversation = $state<Conversation | null>(null);
  let convState = $state<"loading" | "ready" | "error" | "missing">("loading");
  let convError = $state("");
  let messages = $state<ChatMessage[]>([]);
  let olderCursor = $state<string | null>(null);
  let loadingOlder = $state(false);
  let draft = $state("");
  let replyTo = $state<ChatMessage | null>(null);
  let sending = $state(false);
  let pendingSend = $state<PendingSend | null>(null);
  let editingId = $state("");
  let editText = $state("");
  let confirmUnsendId = $state("");
  let busyMessage = $state("");

  /** The mode changed under us: drop every plaintext row from memory and
   *  show the phone state. Nothing is kept "just in case". */
  function becomeEncrypted(row: Conversation) {
    conversation = { ...row, lastMessage: null };
    messages = [];
    olderCursor = null;
    draft = "";
    replyTo = null;
    editingId = "";
    editText = "";
    pendingSend = null;
    confirmUnsendId = "";
  }

  async function loadConversation() {
    if (!openId) return;
    convState = "loading";
    try {
      const row = await api.resolve(openId);
      if (!row) {
        convState = "missing";
        return;
      }
      conversation = row;
      if (!isStandard(row)) {
        convState = "ready"; // honest phone row; messages are never fetched
        return;
      }
      const p = await api.messages(row);
      // Same post-await gate as every other plaintext completion: if the
      // chat stopped being this still-Standard conversation while the
      // page was in flight, its messages are never assigned.
      if (!stillStandardConversation(conversation, row.id)) {
        convState = "ready";
        return;
      }
      messages = p.items;
      olderCursor = p.nextCursor;
      convState = "ready";
      if (row.unreadCount > 0 || row.markedUnread) {
        api.markRead(row).then(() => {
          if (stillStandardConversation(conversation, row.id)) {
            conversation = { ...conversation, unreadCount: 0, markedUnread: false };
          }
        }).catch(() => { /* unread stays honest; the chat itself loaded */ });
      }
    } catch (e) {
      convState = "error";
      convError = appErrorMessage(e);
    }
  }

  async function loadOlder() {
    const c = conversation;
    if (!c || !olderCursor || loadingOlder || !isStandard(c)) return;
    loadingOlder = true;
    try {
      const p = await api.messages(c, olderCursor);
      if (conversation?.id !== c.id || !isStandard(conversation)) return;
      messages = mergeMessages(messages, p.items);
      olderCursor = p.nextCursor;
    } catch (e) {
      if (isEncryptedError(e)) becomeEncrypted({ ...c, encryption: "e2ee" });
      else notice = appErrorMessage(e);
    } finally {
      loadingOlder = false;
    }
  }

  async function sendMessage() {
    const c = conversation;
    const text = draft.trim();
    if (!c || !isStandard(c) || !text || sending) return;
    sending = true;
    notice = "";
    // One id per exact composed message: kept only while text and reply
    // target are unchanged, so a lost response cannot post it twice and
    // an edited retry is never replayed under the old id.
    const attempt = pendingSendFor(pendingSend, c.id, text, replyTo?.id ?? null);
    pendingSend = attempt;
    try {
      const m = await api.sendMessage(c, attempt.text, attempt.clientMessageId, attempt.replyToMessageId ?? undefined);
      if (conversation?.id !== c.id || !isStandard(conversation)) return;
      messages = mergeMessages(messages, [m]);
      // Clear only what was actually sent; words typed while it was in
      // flight are a new message, not this one.
      if (draft.trim() === attempt.text) draft = "";
      if ((replyTo?.id ?? null) === attempt.replyToMessageId) replyTo = null;
      if (pendingSend?.clientMessageId === attempt.clientMessageId) pendingSend = null;
    } catch (e) {
      if (isEncryptedError(e)) becomeEncrypted({ ...c, encryption: "e2ee" });
      else notice = `${appErrorMessage(e)} Your message is still here — sending it unchanged will not post it twice.`;
    } finally {
      sending = false;
    }
  }

  // An action returns how to apply its result instead of applying it
  // itself, so the completion can be gated first: a response landing
  // after becomeEncrypted (or for a chat no longer open) merges no
  // plaintext back into memory, exactly as send and loadOlder already do.
  async function messageAction(m: ChatMessage, act: (c: Conversation) => Promise<() => void>) {
    const c = conversation;
    if (!c || !isStandard(c) || busyMessage) return;
    busyMessage = m.id;
    notice = "";
    try {
      const apply = await act(c);
      if (!stillStandardConversation(conversation, c.id)) return;
      apply();
    } catch (e) {
      if (isEncryptedError(e)) becomeEncrypted({ ...c, encryption: "e2ee" });
      else notice = appErrorMessage(e);
    } finally {
      busyMessage = "";
    }
  }

  const saveEdit = (m: ChatMessage) =>
    messageAction(m, async (c) => {
      const updated = await api.edit(c, m.id, editText.trim());
      return () => {
        messages = mergeMessages(messages, [updated]);
        editingId = "";
      };
    });

  const unsend = (m: ChatMessage) =>
    messageAction(m, async (c) => {
      await api.unsend(c, m.id);
      return () => {
        confirmUnsendId = "";
        messages = messages.map((x) =>
          x.id === m.id ? { ...x, deleted: true, body: "", reactions: [], attachments: [], editedAt: null } : x,
        );
      };
    });

  const react = (m: ChatMessage, emoji: string, on: boolean) =>
    messageAction(m, async (c) => {
      const reactions = await api.react(c, m.id, emoji, on);
      return () => {
        messages = messages.map((x) => (x.id === m.id ? { ...x, reactions } : x));
      };
    });

  // --- Polling -----------------------------------------------------------------
  // Conservative, visible-only, backing off on failure. A conversation poll
  // re-reads the server row FIRST and only fetches messages when that fresh
  // row still says plaintext; a chat that left the first page is skipped
  // that tick (a new message bumps it back to the top of its bucket).
  async function pollOnce() {
    if (openId) {
      const c = conversation;
      if (!c || !isStandard(c) || convState !== "ready") return;
      // pollStandardConversation re-checks the current conversation
      // after the row refresh and again after the messages page, so a
      // stale Standard row processed before the chat was encrypted can
      // never flip the phone state back or fetch its messages.
      await pollStandardConversation(c, {
        current: () => conversation,
        refreshRow: (x) => api.refreshRow(x),
        messages: (row) => api.messages(row),
        becomeEncrypted,
        applyRow: (row) => { conversation = row; },
        applyMessages: async (row, p) => {
          messages = mergeMessages(messages, p.items);
          if (row.unreadCount > 0) {
            await api.markRead(row).catch(() => {});
            // A late mark-read must not clear the unread state of a chat
            // that became encrypted while it was in flight.
            if (stillStandardConversation(conversation, row.id)) {
              conversation = { ...conversation, unreadCount: 0 };
            }
          }
        },
      });
    } else if (tab !== "requests" && listPages === 1 && listState === "ready") {
      await loadList(true);
    }
  }

  onMount(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    const base = openId ? CONVERSATION_POLL_MS : INBOX_POLL_MS;
    const schedule = (delay: number) => {
      if (alive) timer = setTimeout(tick, delay);
    };
    const tick = async () => {
      if (!alive) return;
      if (document.visibilityState !== "visible") {
        schedule(base);
        return;
      }
      try {
        await pollOnce();
        failures = 0;
        schedule(base);
      } catch (e) {
        failures += 1;
        schedule(pollDelayMs(base, failures, e));
      }
    };
    api.capabilities().then((c) => (caps = c)).catch(() => {
      notice = "Some chat options could not be checked, so they are not offered right now.";
    });
    if (openId) void loadConversation();
    else {
      void loadList();
      void loadRequests();
    }
    schedule(base);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  });

  const time = (iso: string) =>
    Number.isFinite(Date.parse(iso))
      ? new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso))
      : "";
  const initials = (name: string) =>
    name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("") || "?";
</script>

{#snippet options(c: Conversation)}
  <details class="options">
    <summary aria-label="Options for {conversationTitle(c)}">Options</summary>
    <div class="options-menu">
      {#if caps.chatPins}
        <button type="button" disabled={busyRow === c.id} onclick={() => togglePin(c)}>{c.pinned ? "Unpin" : "Pin"}</button>
      {/if}
      {#if caps.markUnread}
        <button type="button" disabled={busyRow === c.id} onclick={() => toggleUnread(c)}>{c.markedUnread ? "Clear unread mark" : "Mark unread"}</button>
      {/if}
      <button type="button" disabled={busyRow === c.id} onclick={() => toggleMute(c)}>{c.muted ? "Unmute" : "Mute"}</button>
      <button type="button" disabled={busyRow === c.id} onclick={() => toggleArchive(c)}>{c.archived ? "Unarchive" : "Archive"}</button>
    </div>
  </details>
{/snippet}

<section class="chats" aria-label="Chats">
  {#if notice}<p class="notice" role="alert">{notice}</p>{/if}

  {#if openId}
    <button class="button secondary small" type="button" onclick={() => go("chats")}>← All chats</button>
    {#if convState === "loading"}
      <SectionState kind="loading" rows={4} />
    {:else if convState === "error"}
      <SectionState kind="error" title="This chat did not load" message={convError} retry={() => void loadConversation()} />
    {:else if convState === "missing" || !conversation}
      <SectionState
        kind="empty"
        title="We could not find that chat"
        message="It is not among your recent chats or archived chats, so the web will not open it blind. Find it in your inbox, or open it on your phone."
      />
    {:else}
      {@const c = conversation}
      <header class="conv-head">
        <span class="face" aria-hidden="true">{initials(conversationTitle(c))}</span>
        <div class="conv-who">
          <h2>{conversationTitle(c)}</h2>
          <p>
            {#if c.kind === "group"}
              Group · {c.group?.memberCount ?? c.participants.length + 1} members
            {:else if c.participants[0]?.handle}
              <button class="handle" type="button" onclick={() => onIdentity(c.participants[0].handle)}>@{c.participants[0].handle}</button>
            {/if}
            {#if c.muted} · Muted{/if}{#if c.pinned} · Pinned{/if}{#if c.archived} · Archived{/if}
          </p>
        </div>
        {@render options(c)}
      </header>

      {#if !isStandard(c)}
        <SectionState
          kind="empty"
          title={c.encryption === "e2ee" ? "Encrypted — open on your phone" : "Open on your phone"}
          message="This conversation is not a Standard chat, so the web shows none of it: no messages, no preview and no way to write into it here. Your phone is where it lives."
        />
      {:else}
        <p class="quiet">
          Standard chat, checked for new messages about every 20 seconds while this page is visible — not live.
          {#if c.requestState === "pending"}This request is still pending.{/if}
        </p>
        {#if olderCursor}
          <button class="button secondary small" type="button" disabled={loadingOlder} onclick={() => void loadOlder()}>
            {loadingOlder ? "Loading…" : "Load older messages"}
          </button>
        {/if}
        {#if messages.length === 0}
          <SectionState kind="empty" title="No messages yet" message="Write the first one below." />
        {:else}
          <ol class="messages">
            {#each messages as m (m.id)}
              <li class:own={m.isOwn} class="message">
                {#if c.kind === "group" && !m.isOwn}<p class="sender">{m.sender.displayName}</p>{/if}
                {#if m.deleted}
                  <p class="removed">Message removed</p>
                {:else}
                  {#if m.replyTo}
                    <blockquote>{m.replyTo.deleted ? "Message removed" : `${m.replyTo.senderName}: ${m.replyTo.body}`}</blockquote>
                  {/if}
                  {#if m.kind === "voice"}
                    <p class="media-note">Voice message — listen on your phone.</p>
                  {:else if m.kind === "media"}
                    <p class="media-note">
                      {m.attachments.length ? m.attachments.map((a) => a.filename).join(", ") : "Attachment"} — open on your phone.
                    </p>
                  {/if}
                  {#if editingId === m.id}
                    <label class="field">
                      <span>Edit message</span>
                      <textarea bind:value={editText} rows="3" maxlength={MESSAGE_MAX}></textarea>
                    </label>
                    <div class="actions">
                      <button class="button primary small" type="button" disabled={!editText.trim() || busyMessage === m.id} onclick={() => void saveEdit(m)}>Save</button>
                      <button class="button secondary small" type="button" onclick={() => (editingId = "")}>Cancel</button>
                    </div>
                  {:else if m.body}
                    <p class="body">{m.body}</p>
                  {/if}
                  {#if m.reactions.length}
                    <div class="reactions">
                      {#each m.reactions as r (r.emoji)}
                        <button
                          type="button"
                          class:mine={r.mine}
                          disabled={busyMessage === m.id}
                          aria-label="{r.mine ? 'Remove your' : 'Add'} {r.emoji} reaction, {r.count} so far"
                          onclick={() => void react(m, r.emoji, !r.mine)}
                        >{r.emoji} {r.count}</button>
                      {/each}
                    </div>
                  {/if}
                {/if}
                <p class="meta">
                  {time(m.sentAt)}{#if m.editedAt} · Edited{/if}{#if m.isOwn && !m.deleted} · {m.delivery === "read" ? "Read" : "Sent"}{/if}
                </p>
                {#if !m.deleted && editingId !== m.id}
                  <div class="actions">
                    <button type="button" onclick={() => (replyTo = m)}>Reply</button>
                    <details class="options">
                      <summary>React</summary>
                      <div class="options-menu emoji">
                        {#each REACTIONS as emoji (emoji)}
                          <button type="button" disabled={busyMessage === m.id} aria-label="React with {emoji}" onclick={() => void react(m, emoji, true)}>{emoji}</button>
                        {/each}
                      </div>
                    </details>
                    {#if canEdit(m)}
                      <button type="button" onclick={() => { editingId = m.id; editText = m.body; }}>Edit</button>
                    {/if}
                    {#if m.isOwn}
                      {#if confirmUnsendId === m.id}
                        <button type="button" class="danger" disabled={busyMessage === m.id} onclick={() => void unsend(m)}>Unsend for everyone?</button>
                        <button type="button" onclick={() => (confirmUnsendId = "")}>Keep</button>
                      {:else}
                        <button type="button" onclick={() => (confirmUnsendId = m.id)}>Unsend</button>
                      {/if}
                    {/if}
                  </div>
                {/if}
              </li>
            {/each}
          </ol>
        {/if}

        <div class="chat-composer">
          {#if replyTo}
            <p class="replying">
              Replying to {replyTo.sender.displayName}: {replyTo.deleted ? "Message removed" : replyTo.body || "Attachment"}
              <button type="button" onclick={() => (replyTo = null)}>Cancel reply</button>
            </p>
          {/if}
          <label class="field">
            <span>Message <small>Standard chat — stored by modula, not encrypted</small></span>
            <textarea
              bind:value={draft}
              rows="3"
              maxlength={MESSAGE_MAX}
              placeholder="Write a message"
              onkeydown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void sendMessage(); }}
            ></textarea>
          </label>
          <button class="button primary" type="button" disabled={!draft.trim() || sending} onclick={() => void sendMessage()}>
            {sending ? "Sending…" : "Send"}
          </button>
        </div>
      {/if}
    {/if}
  {:else}
    <header class="inbox-head">
      <div>
        <h2>Chats</h2>
        <p class="quiet">Standard conversations, refreshed about every 45 seconds while visible. Encrypted chats stay on your phone.</p>
      </div>
    </header>

    <form class="new-chat" onsubmit={(e) => { e.preventDefault(); void startChat(); }}>
      <label class="field">
        <span>New chat by handle</span>
        <input bind:value={newHandle} placeholder="handle" autocomplete="off" maxlength="80" />
      </label>
      <button class="button primary" type="submit" disabled={!newHandle.trim() || starting}>{starting ? "Opening…" : "Open chat"}</button>
    </form>

    <div class="tabs" role="tablist" aria-label="Chat lists">
      <button type="button" role="tab" aria-selected={tab === "chats"} class:active={tab === "chats"} onclick={() => showTab("chats")}>Chats</button>
      <button type="button" role="tab" aria-selected={tab === "requests"} class:active={tab === "requests"} onclick={() => showTab("requests")}>
        Requests{#if requestsLoaded && requests.length} ({requests.length}){/if}
      </button>
      <button type="button" role="tab" aria-selected={tab === "archived"} class:active={tab === "archived"} onclick={() => showTab("archived")}>Archived</button>
    </div>

    {#if tab === "requests"}
      {#if !requestsLoaded}
        <SectionState kind="loading" rows={3} />
      {:else if requestsError}
        <SectionState kind="error" title="Requests did not load" message={requestsError} retry={() => void loadRequests()} />
      {:else if requests.length === 0}
        <SectionState kind="empty" title="No message requests" message="Nobody is waiting for an answer." />
      {:else}
        <ul class="rows">
          {#each requests as r (r.id)}
            <li class="row">
              <span class="face" aria-hidden="true">{initials(r.group?.title ?? r.sender.displayName)}</span>
              <div class="row-main">
                <strong>{r.group?.title ?? r.sender.displayName}</strong>
                {#if r.sender.handle}<span class="quiet">@{r.sender.handle}</span>{/if}
                <p>{r.preview}</p>
                <p class="quiet">{time(r.createdAt)}</p>
              </div>
              <div class="row-actions">
                <button class="button primary small" type="button" disabled={busyRow === r.id} onclick={() => void answerRequest(r, true)}>Accept</button>
                <button class="button secondary small" type="button" disabled={busyRow === r.id} onclick={() => void answerRequest(r, false)}>Decline</button>
              </div>
            </li>
          {/each}
        </ul>
        <p class="quiet">The server returns your first 50 pending requests; there is no further page.</p>
      {/if}
    {:else if listState === "loading"}
      <SectionState kind="loading" rows={4} />
    {:else if listState === "error"}
      <SectionState kind="error" title="Chats did not load" message={listError} retry={() => void loadList()} />
    {:else if list.length === 0}
      <SectionState
        kind="empty"
        title={tab === "archived" ? "Nothing archived" : "No chats yet"}
        message={tab === "archived" ? "Archived chats will wait here." : "Open a chat by handle above."}
      />
    {:else}
      <ul class="rows">
        {#each list as c (c.id)}
          <li class="row" class:unread={c.unreadCount > 0 || c.markedUnread}>
            <span class="face" aria-hidden="true">{initials(conversationTitle(c))}</span>
            <div class="row-main">
              {#if isStandard(c)}
                <button class="row-title" type="button" onclick={() => go("chats", { id: c.id })}>{conversationTitle(c)}</button>
              {:else}
                <strong>{conversationTitle(c)}</strong>
              {/if}
              <p>{conversationPreview(c)}</p>
              <p class="quiet">
                {time(c.updatedAt)}{#if c.pinned} · Pinned{/if}{#if c.muted} · Muted{/if}
                {#if c.requestState === "pending" && isStandard(c)} · Request pending{/if}
              </p>
            </div>
            {#if c.unreadCount > 0}
              <span class="badge" aria-label="{c.unreadCount} unread">{c.unreadCount}</span>
            {:else if c.markedUnread}
              <span class="badge dot" aria-label="Marked unread"></span>
            {/if}
            {@render options(c)}
          </li>
        {/each}
      </ul>
      {#if listCursor}
        <button class="button secondary" type="button" disabled={loadingMore} onclick={() => void loadMoreList()}>
          {loadingMore ? "Loading…" : "Load more chats"}
        </button>
      {/if}
    {/if}
  {/if}
</section>

<style>
  .chats { display: grid; gap: 16px; min-inline-size: 0; }
  .chats h2 { margin: 0; font-size: 1.35rem; overflow-wrap: anywhere; }
  .quiet { color: var(--text-3); font-size: 0.9rem; margin: 4px 0 0; }
  .notice { margin: 0; padding: 12px 14px; border: 1px solid var(--separator); border-radius: var(--radius-m); background: var(--surface); color: var(--text-1); }
  .face { display: grid; place-items: center; inline-size: 44px; block-size: 44px; flex: none; border-radius: 50%; background: var(--tint); color: var(--text-1); font-weight: 700; }
  .new-chat { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 10px; align-items: end; }
  .tabs { display: flex; gap: 6px; flex-wrap: wrap; border-block-end: 1px solid var(--separator); }
  .tabs button { min-block-size: 44px; padding: 0 14px; border: 0; border-block-end: 2px solid transparent; background: none; color: var(--text-2); font: inherit; font-weight: 650; cursor: pointer; }
  .tabs button.active { color: var(--text-1); border-block-end-color: var(--accent); }
  .rows, .messages { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
  .row { display: flex; gap: 12px; align-items: center; padding: 12px; border: 1px solid var(--separator); border-radius: var(--radius-l); background: var(--surface); min-inline-size: 0; }
  .row.unread .row-title, .row.unread strong { font-weight: 800; }
  .row-main { flex: 1; min-inline-size: 0; }
  .row-main p { margin: 2px 0 0; color: var(--text-2); overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .row-title { border: 0; background: none; padding: 0; min-block-size: 44px; display: inline-flex; align-items: center; font: inherit; font-weight: 700; color: var(--text-1); cursor: pointer; text-align: start; overflow-wrap: anywhere; }
  .row-actions { display: flex; gap: 8px; flex-wrap: wrap; }
  .badge { min-inline-size: 26px; block-size: 26px; padding: 0 7px; display: grid; place-items: center; border-radius: 999px; background: var(--accent); color: var(--on-accent); font-size: 0.82rem; font-weight: 750; }
  .badge.dot { min-inline-size: 12px; inline-size: 12px; block-size: 12px; padding: 0; }
  .options { position: relative; }
  .options summary { min-block-size: 44px; display: inline-flex; align-items: center; padding: 0 10px; cursor: pointer; color: var(--text-2); font-size: 0.9rem; font-weight: 650; }
  .options-menu { position: absolute; inset-inline-end: 0; z-index: 3; display: grid; min-inline-size: 150px; padding: 6px; border: 1px solid var(--separator); border-radius: var(--radius-m); background: var(--surface); box-shadow: var(--shadow-medium); }
  .options-menu.emoji { display: flex; min-inline-size: 0; }
  .options-menu button, .actions > button, .replying button, .handle { min-block-size: 44px; border: 0; background: none; padding: 0 10px; font: inherit; font-size: 0.9rem; color: var(--text-1); cursor: pointer; text-align: start; border-radius: var(--radius-s); }
  .options-menu button:hover, .actions > button:hover { background: var(--elevated); }
  .actions > button.danger { color: var(--danger); font-weight: 700; }
  .conv-head { display: flex; gap: 12px; align-items: center; }
  .conv-who { flex: 1; min-inline-size: 0; }
  .conv-who p { margin: 2px 0 0; color: var(--text-3); font-size: 0.9rem; }
  .handle { min-block-size: 32px; padding: 0; color: var(--accent-strong); }
  .message { justify-self: start; max-inline-size: min(78%, 620px); padding: 10px 14px; border: 1px solid var(--separator); border-radius: var(--radius-l); background: var(--surface); min-inline-size: 0; }
  .message.own { justify-self: end; background: var(--tint); }
  .sender { margin: 0 0 3px; font-size: 0.85rem; font-weight: 750; }
  .body { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.45; }
  .removed, .media-note { margin: 0; color: var(--text-3); font-style: italic; overflow-wrap: anywhere; }
  blockquote { margin: 0 0 8px; padding: 6px 10px; border-inline-start: 3px solid var(--accent); color: var(--text-2); overflow-wrap: anywhere; }
  .meta { margin: 6px 0 0; color: var(--text-3); font-size: 0.8rem; }
  .reactions { display: flex; gap: 6px; flex-wrap: wrap; margin-block-start: 8px; }
  .reactions button { min-block-size: 36px; padding: 0 10px; border: 1px solid var(--separator); border-radius: 999px; background: var(--surface); color: var(--text-1); font: inherit; cursor: pointer; }
  .reactions button.mine { border-color: var(--accent); background: var(--tint); font-weight: 750; }
  .actions { display: flex; gap: 2px; flex-wrap: wrap; align-items: center; }
  .chat-composer { display: grid; gap: 10px; padding: 14px; border: 1px solid var(--separator); border-radius: var(--radius-l); background: var(--surface); }
  .replying { margin: 0; color: var(--text-2); overflow-wrap: anywhere; }
  @media (max-width: 560px) {
    .new-chat { grid-template-columns: 1fr; }
    .message { max-inline-size: 92%; }
    .row { align-items: flex-start; flex-wrap: wrap; }
  }
  @media (prefers-reduced-motion: reduce) { .chats * { transition: none; } }
</style>
