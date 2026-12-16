<script lang="ts">
  // B6 Standard chats by polling. Contract and encryption boundary live in
  // chats.ts (deployed fd79f336 handlers): only a fresh server row saying
  // "plaintext" ever opens, encrypted chats are an honest phone row with no
  // preview, no composer and no toggle, and nothing here claims realtime —
  // visible surfaces poll, hidden ones do not.
  import { onMount, untrack } from "svelte";
  import SectionState from "../../SectionState.svelte";
  import Icon from "../../Icon.svelte";
  import { clock, dayKey, dayLabel, joins, listTime, unreadLabel } from "./thread";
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

  const initials = (name: string) =>
    name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("") || "?";
</script>

{#snippet options(c: Conversation)}
  <details class="options">
    <summary aria-label="Options for {conversationTitle(c)}" title="Options"><Icon name="more" size={20} /></summary>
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
    <button class="chrome-glass back" type="button" onclick={() => go("chats")} aria-label="All chats"><Icon name="back" size={19} /></button>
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
        <span class="face small" aria-hidden="true">{initials(conversationTitle(c))}</span>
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
            {#each messages as m, i (m.id)}
              {@const prev = joins(messages[i - 1], m)}
              {@const next = joins(m, messages[i + 1])}
              {#if dayKey(m.sentAt) && dayKey(m.sentAt) !== dayKey(messages[i - 1]?.sentAt ?? "")}
                <li class="day"><span>{dayLabel(m.sentAt)}</span></li>
              {/if}
              <li class="message" class:own={m.isOwn} class:joined={prev}>
                {#if !m.isOwn}
                  <span class="face run" class:blank={next} aria-hidden="true">{next ? "" : initials(m.sender.displayName)}</span>
                {/if}
                <div class="stack">
                  {#if c.kind === "group" && !m.isOwn && !prev}<p class="sender">{m.sender.displayName}</p>{/if}
                  <div class="bubble" class:prev class:next class:gone={m.deleted}>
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
                  </div>
                  {#if !next || m.editedAt || m.deleted}
                    <p class="meta">{clock(m.sentAt)}{#if m.editedAt} · Edited{/if}{#if m.isOwn && !m.deleted} · {m.delivery === "read" ? "Read" : "Sent"}{/if}</p>
                  {/if}
                </div>
                {#if !m.deleted && editingId !== m.id}
                  <details class="options msg-menu">
                    <summary aria-label="Message options" title="Message options"><Icon name="more" size={18} /></summary>
                    <div class="options-menu">
                      <button type="button" onclick={() => (replyTo = m)}>Reply</button>
                      <div class="emoji-row" aria-label="React">
                        {#each REACTIONS as emoji (emoji)}
                          <button type="button" disabled={busyMessage === m.id} aria-label="React with {emoji}" onclick={() => void react(m, emoji, true)}>{emoji}</button>
                        {/each}
                      </div>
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
                  </details>
                {/if}
              </li>
            {/each}
          </ol>
        {/if}

        <div class="chat-composer" class:chrome-glass={true}>
          {#if replyTo}
            <p class="replying">
              <span>Replying to {replyTo.sender.displayName}: {replyTo.deleted ? "Message removed" : replyTo.body || "Attachment"}</span>
              <button type="button" aria-label="Cancel reply" onclick={() => (replyTo = null)}><Icon name="close" size={16} /></button>
            </p>
          {/if}
          <div class="dock">
            <label class="visually-hidden" for="chat-draft">Message</label>
            <textarea
              id="chat-draft"
              bind:value={draft}
              rows="1"
              maxlength={MESSAGE_MAX}
              placeholder="Message"
              onkeydown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void sendMessage(); }}
            ></textarea>
            <button class="send" type="button" aria-label={sending ? "Sending" : "Send message"} title="Send (Ctrl or Cmd + Enter)" disabled={!draft.trim() || sending} onclick={() => void sendMessage()}>
              <Icon name="send" size={18} />
            </button>
          </div>
          <p class="dock-note">Standard chat — stored by modula, not encrypted</p>
        </div>
      {/if}
    {/if}
  {:else}
    <header class="inbox-head">
      <div>
        <h2 class="large">Chats</h2>
        <p class="quiet">Standard conversations, refreshed about every 45 seconds while visible. Encrypted chats stay on your phone.</p>
      </div>
    </header>

    <form class="new-chat chrome-glass" onsubmit={(e) => { e.preventDefault(); void startChat(); }}>
      <span aria-hidden="true">@</span>
      <label class="visually-hidden" for="chat-handle">New chat by handle</label>
      <input id="chat-handle" bind:value={newHandle} placeholder="New chat by handle" autocomplete="off" maxlength="80" />
      <button class="button primary small" type="submit" disabled={!newHandle.trim() || starting}>{starting ? "Opening…" : "Open"}</button>
    </form>

    <div class="tabs chrome-glass" role="group" aria-label="Chat lists">
      <button type="button" aria-pressed={tab === "chats"} class:active={tab === "chats"} onclick={() => showTab("chats")}>Chats</button>
      <button type="button" aria-pressed={tab === "requests"} class:active={tab === "requests"} onclick={() => showTab("requests")}>
        Requests{#if requestsLoaded && requests.length} ({requests.length}){/if}
      </button>
      <button type="button" aria-pressed={tab === "archived"} class:active={tab === "archived"} onclick={() => showTab("archived")}>Archived</button>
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
                <p class="quiet">{listTime(r.createdAt)}</p>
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
              <div class="row-top">
                {#if isStandard(c)}
                  <button class="row-title" type="button" onclick={() => go("chats", { id: c.id })}>{conversationTitle(c)}</button>
                {:else}
                  <strong>{conversationTitle(c)}</strong><span class="mark"><Icon name="shield" size={13} /> Phone only</span>
                {/if}
                <span class="when">{listTime(c.updatedAt)}</span>
              </div>
              <p class="preview">{conversationPreview(c)}</p>
              {#if c.pinned || c.muted || (c.requestState === "pending" && isStandard(c))}
                <p class="quiet">{#if c.pinned}Pinned{/if}{#if c.muted}{c.pinned ? " · " : ""}Muted{/if}{#if c.requestState === "pending" && isStandard(c)}{c.pinned || c.muted ? " · " : ""}Request pending{/if}</p>
              {/if}
            </div>
            {#if c.unreadCount > 1}
              <span class="badge"><span aria-hidden="true">{unreadLabel(c.unreadCount)}</span><span class="visually-hidden">{c.unreadCount} unread</span></span>
            {:else if c.unreadCount === 1 || c.markedUnread}
              <span class="badge dot"><span class="visually-hidden">{c.unreadCount ? "1 unread" : "Marked unread"}</span></span>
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
  /* R3, native map 3 section 5: canvas rows with hairlines (not cards),
     22/8 bubble runs, glass only on controls (the shared .chrome-glass,
     so blur, reduce-transparency and no-backdrop fallbacks stay one
     implementation). Logic above is untouched. */
  .chats { display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; padding: 20px var(--inset) 32px; min-inline-size: 0; }
  .chats h2 { font-size: 1.0625rem; font-weight: 600; overflow-wrap: anywhere; }
  .chats h2.large { font-size: 2.125rem; font-weight: 700; letter-spacing: -0.02em; line-height: 1.1; }
  .quiet { color: var(--text-3); font-size: 0.8125rem; margin: 2px 0 0; }
  .notice { padding: 12px 14px; border-radius: var(--radius-m); background: var(--elevated); }
  .back { justify-self: start; inline-size: 44px; block-size: 44px; display: grid; place-items: center; border-radius: 999px; }
  .face { display: grid; place-items: center; inline-size: 50px; block-size: 50px; flex: none; border-radius: 50%; background: var(--tint); font-weight: 650; }
  .face.small { inline-size: 36px; block-size: 36px; font-size: 0.85rem; }
  .face.run { inline-size: 28px; block-size: 28px; font-size: 0.7rem; align-self: end; }
  .face.blank { background: none; }
  .new-chat { display: flex; align-items: center; gap: 6px; padding: 4px 4px 4px 16px; border-radius: 999px; color: var(--text-3); }
  .new-chat input { flex: 1; min-inline-size: 0; min-block-size: 44px; border: 0; background: none; color: var(--text-1); outline: none; }
  .new-chat:focus-within, .chat-composer:focus-within { box-shadow: 0 0 0 3px var(--tint), inset 0 0 0 1px var(--accent); }
  .tabs { display: inline-flex; justify-self: start; max-inline-size: 100%; overflow-x: auto; gap: 2px; padding: 3px; border-radius: 999px; }
  .tabs button { min-block-size: 44px; padding: 0 16px; border: 0; border-radius: 999px; background: none; color: var(--text-2); font-weight: 600; font-size: 0.9375rem; white-space: nowrap; }
  .tabs button.active { background: var(--text-1); color: var(--canvas); }
  .rows, .messages { list-style: none; margin: 0; padding: 0; display: grid; }
  .row { position: relative; display: flex; gap: 12px; align-items: center; padding: 10px 2px; border-block-end: 1px solid var(--separator); min-inline-size: 0; }
  .row-main { flex: 1; min-inline-size: 0; }
  /* Wrap the row, not the name: a phone-only mark and time drop below a
     short name instead of splitting it across two lines. */
  .row-top { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; min-inline-size: 0; }
  .row-top strong { font-weight: 500; overflow-wrap: anywhere; }
  .row.unread .row-title, .row.unread strong { font-weight: 700; }
  .when { margin-inline-start: auto; flex: none; color: var(--text-3); font-size: 0.75rem; }
  /* Unread time in text-1, not accent-strong (4.37:1 light / 3.82:1
     dark on canvas): bold plus the accent badge still mark unread. */
  .row.unread .when { color: var(--text-1); font-weight: 700; }
  .mark { display: inline-flex; align-items: center; gap: 4px; flex: none; padding: 2px 8px; border-radius: 999px; background: color-mix(in srgb, var(--text-1) 8%, transparent); color: var(--text-2); font-size: 0.6875rem; font-weight: 650; }
  .preview { margin: 1px 0 0; color: var(--text-2); font-size: 0.9375rem; line-height: 1.35; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .row.unread .preview { color: var(--text-1); }
  .row-title { border: 0; background: none; padding: 0; font: inherit; font-weight: 500; color: var(--text-1); text-align: start; overflow-wrap: anywhere; }
  .row-title::after { content: ""; position: absolute; inset: 0; }
  .row:has(.row-title:hover) { background: color-mix(in srgb, var(--text-1) 3%, transparent); }
  .row .options, .row .badge { position: relative; z-index: 1; }
  .row-actions { display: flex; gap: 8px; flex-wrap: wrap; }
  .badge { min-inline-size: 20px; block-size: 20px; padding: 0 6px; display: grid; place-items: center; border-radius: 999px; background: var(--accent); color: var(--white); font-size: 0.6875rem; font-weight: 700; font-variant-numeric: tabular-nums; }
  .badge.dot { min-inline-size: 10px; inline-size: 10px; block-size: 10px; padding: 0; }
  .options { position: relative; flex: none; }
  .options summary { inline-size: 44px; block-size: 44px; display: grid; place-items: center; cursor: pointer; color: var(--text-3); border-radius: 999px; list-style: none; }
  .options summary::-webkit-details-marker { display: none; }
  .options summary:hover { background: color-mix(in srgb, var(--text-1) 6%, transparent); color: var(--text-1); }
  .options-menu { position: absolute; inset-inline-end: 0; z-index: var(--z-menu); display: grid; min-inline-size: 180px; padding: 6px; border-radius: var(--radius-m); background: var(--surface); box-shadow: var(--shadow-high), inset 0 0 0 0.7px color-mix(in srgb, var(--text-1) 9%, transparent); }
  .options-menu button, .actions > button, .replying button, .handle { min-block-size: 44px; border: 0; background: none; padding: 0 12px; font: inherit; font-size: 0.9375rem; color: var(--text-1); text-align: start; border-radius: var(--radius-s); }
  .options-menu button:hover, .actions > button:hover { background: var(--elevated); }
  .emoji-row { display: flex; flex-wrap: wrap; max-inline-size: 132px; }
  .emoji-row button { min-inline-size: 44px; padding: 0; text-align: center; }
  button.danger { color: var(--danger); font-weight: 650; }
  .conv-head { display: flex; gap: 10px; align-items: center; padding-block-end: 10px; border-block-end: 1px solid var(--separator); }
  .conv-who { flex: 1; min-inline-size: 0; }
  .conv-who p { color: var(--text-3); font-size: 0.75rem; }
  .handle { min-block-size: 44px; margin-block: -12px; padding: 0; color: var(--accent-strong); font-size: 0.75rem; }
  .day { display: flex; align-items: center; gap: 12px; margin-block: 18px 10px; color: var(--text-3); font-size: 0.75rem; font-weight: 650; }
  .day::before, .day::after { content: ""; flex: 1; block-size: 1px; background: linear-gradient(90deg, transparent, var(--separator)); }
  .day::after { background: linear-gradient(90deg, var(--separator), transparent); }
  .message { display: flex; gap: 6px; align-items: end; margin-block-start: 10px; min-inline-size: 0; }
  .message.joined { margin-block-start: 2px; }
  .message.own { flex-direction: row-reverse; }
  .stack { display: grid; justify-items: start; max-inline-size: min(78%, 540px); min-inline-size: 0; }
  .own .stack { justify-items: end; }
  .bubble { padding: 10px 14px; border-radius: 22px; background: var(--elevated); box-shadow: inset 0 0 0 0.5px color-mix(in srgb, var(--text-1) 6%, transparent); min-inline-size: 0; }
  .own .bubble { background: var(--text-1); color: var(--canvas); box-shadow: none; }
  .bubble.prev { border-start-start-radius: 8px; }
  .bubble.next { border-end-start-radius: 8px; }
  .own .bubble.prev { border-start-start-radius: 22px; border-start-end-radius: 8px; }
  .own .bubble.next { border-end-start-radius: 22px; border-end-end-radius: 8px; }
  .bubble.gone { background: none; color: var(--text-3); box-shadow: none; border: 1px dashed color-mix(in srgb, var(--text-1) 25%, transparent); }
  .sender { margin: 0 0 3px 12px; font-size: 0.75rem; font-weight: 650; color: var(--text-2); }
  .body { white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.4; }
  .removed, .media-note { font-style: italic; overflow-wrap: anywhere; opacity: 0.75; }
  blockquote { margin: 0 0 8px; padding: 6px 10px; border-radius: 12px; background: color-mix(in srgb, currentColor 10%, transparent); font-size: 0.875rem; overflow-wrap: anywhere; }
  .meta { margin: 3px 12px 0; color: var(--text-3); font-size: 0.6875rem; font-variant-numeric: tabular-nums; }
  .reactions { display: flex; gap: 4px; flex-wrap: wrap; margin-block-start: 6px; }
  .reactions button { min-inline-size: 44px; min-block-size: 44px; padding: 0 10px; border: 0; border-radius: 999px; background: color-mix(in srgb, currentColor 12%, transparent); color: inherit; font: inherit; font-size: 0.85rem; }
  .reactions button.mine { box-shadow: inset 0 0 0 1.5px var(--accent); font-weight: 700; }
  .actions { display: flex; gap: 6px; flex-wrap: wrap; margin-block-start: 8px; }
  .msg-menu { align-self: center; }
  .own .msg-menu .options-menu { inset-inline-end: auto; inset-inline-start: 0; }
  .chat-composer { display: grid; gap: 4px; padding: 6px; border-radius: 26px; }
  .dock { display: flex; align-items: end; gap: 6px; }
  .dock textarea { flex: 1; min-inline-size: 0; min-block-size: 44px; max-block-size: 140px; field-sizing: content; padding: 10px 12px; border: 0; background: none; color: var(--text-1); font: inherit; line-height: 1.4; resize: none; outline: none; }
  .send { inline-size: 44px; block-size: 44px; flex: none; display: grid; place-items: center; border: 0; border-radius: 999px; background: var(--text-1); color: var(--canvas); }
  .dock-note { padding: 0 12px 4px; color: var(--text-3); font-size: 0.6875rem; }
  .replying { min-inline-size: 0; display: flex; align-items: center; gap: 6px; padding: 2px 2px 2px 12px; border-radius: 16px; background: color-mix(in srgb, var(--text-1) 6%, transparent); color: var(--text-2); font-size: 0.875rem; }
  .replying span { flex: 1; min-inline-size: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .replying button { min-inline-size: 44px; flex: none; display: grid; place-items: center; padding: 0; }
  @media (min-width: 761px) { .chat-composer { position: sticky; bottom: 12px; z-index: var(--z-chrome); } }
  @media (max-width: 560px) { .stack { max-inline-size: 82%; } .row { align-items: flex-start; } .row-actions { flex-basis: 100%; } }
  @media (prefers-contrast: more) { .bubble { box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--text-1) 40%, transparent); } }
</style>
