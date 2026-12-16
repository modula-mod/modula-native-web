<script lang="ts">
  // B5 compose depth. Contracts and the upload truth live in compose.ts:
  // one real JPEG/PNG/WebP image over the JSON create-post route, no
  // invented progress, no video/file pretence, polls created after the
  // post (a failed poll never re-posts), drafts preserve phone
  // attachments, scheduling gated on the server's own capabilities.
  import { onDestroy, onMount } from "svelte";
  import SectionState from "../../SectionState.svelte";
  import { appErrorMessage, newIdempotencyKey } from "../../api";
  import { createRequestSequencer } from "../../requests";
  import type { SurfaceProps } from "../contract";
  import {
    ALT_MAX, SAFETY_WORDS, TEXT_MAX, cleanPollOptions, completeHashtag,
    createComposeApi, fingerprint, firstUrl, imageProblem, pollBody, pollProblem,
    scheduleProblem, sniffImage, trailingHashtag,
    type ComposeDraft, type ComposerCapabilities, type HashtagSuggestion,
    type ImageInput, type LinkCheck, type PostAudience, type ReplyPermission,
    type ResultsVisibility, type ScheduledPost,
  } from "./compose";

  let { session, params, go, onPost, myHandle }: SurfaceProps = $props();
  const api = $derived(createComposeApi(session));
  const scheduledRequests = createRequestSequencer();

  let loadState = $state<"loading" | "ready" | "error">("loading");
  let loadError = $state("");
  let caps = $state<ComposerCapabilities | null>(null);
  let capsError = $state("");
  let draft = $state<ComposeDraft | null>(null);
  let text = $state("");
  let audience = $state<PostAudience>("public");
  let replyPermission = $state<ReplyPermission>("everyone");
  let busy = $state("");
  let error = $state("");
  let notice = $state("");

  type Picked = { name: string; size: number; preview: string; image: Omit<ImageInput, "altText"> };
  let picked = $state<Picked | null>(null);
  let altText = $state("");
  let pollOn = $state(false);
  let options = $state(["", "", "", ""]);
  let pollHours = $state(24);
  let allowChanges = $state(true);
  let results = $state<ResultsVisibility>("afterVote");
  /** Set the moment a post exists. While it is set the post button is
   *  gone, so a failed poll can only be retried as a poll. */
  let publishedId = $state("");
  let pollPending = $state(false);
  let link = $state<{ forUrl: string; check: LinkCheck } | null>(null);
  let suggestions = $state<HashtagSuggestion[]>([]);
  let when = $state("");
  let tab = $state<"pending" | "failed">("pending");
  let scheduled = $state<ScheduledPost[]>([]);
  let cursor = $state<string | null>(null);
  let more = $state(false);
  let scheduledState = $state<"idle" | "loading" | "ready" | "error">("idle");
  let scheduledError = $state("");

  const url = $derived(firstUrl(text));
  const tag = $derived(trailingHashtag(text));
  const input = () => ({ text, audience, replyPermission });
  const whenLabel = (iso: string) =>
    iso ? new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso)) : "";

  // One idempotency key per exact payload: a lost response retried with
  // the same words replays server-side, edited words get a fresh key
  // instead of the server's reused-key conflict.
  const keys = new Map<string, string>();
  function keyFor(kind: string, snapshot: string): string {
    const id = `${kind}:${snapshot}`;
    if (!keys.has(id)) keys.set(id, newIdempotencyKey());
    return keys.get(id)!;
  }

  async function load() {
    loadState = "loading"; loadError = "";
    try {
      if (params.draftId) {
        draft = await api.draft(params.draftId);
        text = draft.text; audience = draft.audience; replyPermission = draft.replyPermission;
      }
    } catch (e) {
      // A draft that would not load is never replaced by a blank editor
      // that could overwrite it.
      loadError = appErrorMessage(e); loadState = "error"; return;
    }
    loadState = "ready";
    try {
      caps = await api.capabilities();
      if (caps.scheduledEnabled) void loadScheduled("pending");
    } catch (e) { capsError = appErrorMessage(e); }
  }
  onMount(load);
  onDestroy(() => { if (picked) URL.revokeObjectURL(picked.preview); });

  async function act(key: string, fn: () => Promise<void>) {
    if (busy) return;
    busy = key; error = ""; notice = "";
    try { await fn(); } catch (e) { error = appErrorMessage(e); }
    finally { if (busy === key) busy = ""; }
  }

  function textProblem(allowEmpty: boolean): string | null {
    if (text.trim().length > TEXT_MAX) return `Posts here are at most ${TEXT_MAX.toLocaleString("en-GB")} characters.`;
    if (!text.trim() && !allowEmpty) return "Write something first.";
    return null;
  }

  async function pick(event: Event) {
    const file = (event.currentTarget as HTMLInputElement).files?.[0];
    (event.currentTarget as HTMLInputElement).value = "";
    if (!file) return;
    error = "";
    const bytes = new Uint8Array(await file.arrayBuffer());
    const mime = sniffImage(bytes);
    const problem = imageProblem(file.size, mime, altText);
    if (problem || !mime) { error = problem ?? "That image cannot be sent."; return; }
    let binary = "";
    for (let i = 0; i < bytes.length; i += 32768)
      binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
    let width: number | undefined, height: number | undefined;
    try {
      const bitmap = await createImageBitmap(file);
      width = bitmap.width; height = bitmap.height; bitmap.close();
    } catch { /* dimensions are optional on the wire */ }
    if (picked) URL.revokeObjectURL(picked.preview);
    picked = {
      name: file.name, size: file.size, preview: URL.createObjectURL(file),
      image: { mimeType: mime, base64: btoa(binary), width, height },
    };
  }
  function removeImage() {
    if (picked) URL.revokeObjectURL(picked.preview);
    picked = null; altText = "";
  }

  async function attachPoll(postId: string) {
    const closesAt = new Date(Date.now() + pollHours * 3_600_000).toISOString();
    await api.createPoll(postId, pollBody(options, closesAt, allowChanges, results));
    pollPending = false;
  }

  async function publish() {
    await act("post", async () => {
      const problem =
        textProblem(Boolean(picked) || Boolean(draft?.content.length)) ??
        (picked ? imageProblem(picked.size, picked.image.mimeType, altText) : null) ??
        (pollOn ? (text.trim() ? pollProblem(options) : "A poll needs your post text as its question.") : null);
      if (problem) throw new Error(problem);
      let postId = "";
      if (draft) {
        // Edits are saved first (content omitted, phone attachments
        // kept), then the draft itself publishes — never a second copy.
        draft = await api.updateDraft(draft.id, input(), draft.version);
        postId = (await api.publishDraft(draft.id, draft.version)).postId;
      } else {
        const image = picked
          ? { ...picked.image, ...(altText.trim() ? { altText: altText.trim() } : {}) }
          : undefined;
        const snapshot = JSON.stringify([text.trim(), audience, replyPermission,
          image ? fingerprint(image.base64) : "", altText.trim()]);
        postId = (await api.createPost(input(), keyFor("post", snapshot), image)).id;
      }
      if (!postId) throw new Error("modula did not return the new post. Check Home before posting again.");
      publishedId = postId;
      if (pollOn) {
        pollPending = true;
        try { await attachPoll(postId); }
        catch (e) {
          throw new Error(`Your post is published, but its poll was not added: ${appErrorMessage(e)}`);
        }
      }
      onPost(postId);
    });
  }

  async function saveDraft() {
    await act("draft", async () => {
      if (picked) throw new Error("A draft cannot hold this image on the web yet. Remove it, or post now.");
      if (pollOn) throw new Error("Polls are added when a post is published, so a draft cannot hold one. Turn the poll off to save.");
      const problem = textProblem(Boolean(draft?.content.length));
      if (problem) throw new Error(problem);
      draft = draft
        ? await api.updateDraft(draft.id, input(), draft.version)
        : await api.createDraft(input(), keyFor("draft", JSON.stringify([text.trim(), audience, replyPermission])));
      notice = "Draft saved. It is in Drafts, with the same words on your phone.";
    });
  }

  async function schedule() {
    await act("schedule", async () => {
      if (!caps) throw new Error("Scheduling limits have not loaded, so nothing was scheduled.");
      if (picked) throw new Error("A scheduled post cannot hold this image on the web yet. Remove it, or post now.");
      if (pollOn) throw new Error("Polls are added when a post is published, so a scheduled post cannot hold one.");
      const at = new Date(when);
      const problem = textProblem(false) ?? scheduleProblem(at, caps);
      if (problem) throw new Error(problem);
      const publishAt = at.toISOString();
      await api.schedule(input(), publishAt,
        keyFor("scheduled", JSON.stringify([text.trim(), audience, replyPermission, publishAt])));
      text = ""; when = ""; link = null; suggestions = [];
      notice = `Scheduled for ${whenLabel(publishAt)}.`;
      if (tab === "pending") await loadScheduled("pending");
    });
  }

  async function loadScheduled(next: "pending" | "failed") {
    const current = scheduledRequests.begin();
    tab = next; scheduledState = "loading"; scheduledError = "";
    try {
      const p = await api.scheduled(next);
      if (!current()) return;
      scheduled = p.items; cursor = p.nextCursor; more = p.hasMore; scheduledState = "ready";
    } catch (e) {
      if (current()) { scheduledError = appErrorMessage(e); scheduledState = "error"; }
    }
  }
  async function loadMore() {
    if (!cursor) return;
    const cur = cursor, current = scheduledRequests.capture();
    await act("more", async () => {
      const p = await api.scheduled(tab, cur);
      if (!current()) return;
      scheduled = [...scheduled, ...p.items.filter((x) => !scheduled.some((y) => y.id === x.id))];
      cursor = p.nextCursor; more = p.hasMore;
    });
  }
  async function scheduledAction(s: ScheduledPost, kind: "cancel" | "send" | "retry") {
    await act(s.id, async () => {
      const updated = kind === "cancel" ? await api.cancelScheduled(s)
        : kind === "send" ? await api.sendNow(s.id) : await api.retryScheduled(s);
      scheduled = updated.state === tab
        ? scheduled.map((x) => (x.id === s.id ? updated : x))
        : scheduled.filter((x) => x.id !== s.id);
      notice = kind === "send"
        ? "Queued to publish now. It appears once modula's worker sends it."
        : kind === "retry" ? "Queued again." : "Scheduled post cancelled.";
    });
  }
</script>

{#if loadState === "loading"}
  <SectionState kind="loading" rows={3} />
{:else if loadState === "error"}
  <SectionState kind="error" title="That draft would not load" message={loadError} retry={load} />
{:else if draft && draft.state !== "editing"}
  <SectionState kind="empty" title="This draft has already been published"
    message="Published drafts cannot be edited. Nothing here would change the post." />
  {#if draft.publishedPostId}
    <p class="centred-row"><button class="button primary" type="button" onclick={() => onPost(draft!.publishedPostId!)}>Open the post</button></p>
  {/if}
{:else}
  <section class="compose" aria-label="Compose">
    <p class="who">Posting as <strong>@{myHandle}</strong>, your primary identity. The web cannot act as another identity yet.</p>

    <div class="field editor">
      <label class="visually-hidden" for="compose-text">{draft ? "Your draft" : "Your post"}</label>
      <textarea id="compose-text" rows="7" bind:value={text} disabled={Boolean(publishedId)}
        placeholder="What's on your mind?" aria-describedby="compose-count"></textarea>
      <small class="count" class:over={text.trim().length > TEXT_MAX} id="compose-count">{text.trim().length.toLocaleString("en-GB")} / {TEXT_MAX.toLocaleString("en-GB")}</small>
    </div>

    {#if tag && !publishedId}
      <div class="row">
        <button class="text-link" type="button" disabled={Boolean(busy)}
          onclick={() => act("tags", async () => { suggestions = await api.hashtags(tag!); if (!suggestions.length) notice = `No hashtags starting #${tag} yet — yours can be the first.`; })}>
          Suggest hashtags for #{tag}
        </button>
        {#each suggestions as s (s.tag)}
          <button class="chip-button" type="button" onclick={() => { text = completeHashtag(text, s.tag); suggestions = []; }}>
            #{s.tag} <small>{s.uses}</small>
          </button>
        {/each}
      </div>
    {/if}

    {#if url && !publishedId}
      <div class="domain-card">
        <div class="row spread">
          <strong>Link in your text</strong>
          <button class="button secondary small" type="button" disabled={Boolean(busy)}
            onclick={() => act("link", async () => { link = { forUrl: url!, check: await api.linkCheck(url!) }; })}>
            {busy === "link" ? "Checking…" : "Preview and check"}
          </button>
        </div>
        <p class="quiet break">{url}</p>
        {#if link && link.forUrl === url}
          {#if link.check.level === "blocked"}
            <p class="inline-error" role="alert">modula blocks this domain{link.check.reasons.length ? `: ${link.check.reasons.join("; ")}` : ""}. Consider removing the link.</p>
          {:else if link.check.level === "warning"}
            <p class="warn">Worth a look: {link.check.reasons.map((r) => SAFETY_WORDS[r] ?? r).join("; ")}.</p>
          {/if}
          {#if link.check.title}<p><strong>{link.check.title}</strong></p>{/if}
          {#if link.check.description}<p class="quiet">{link.check.description}</p>{/if}
          <p class="quiet">{link.check.siteName ?? link.check.domain} · Preview only — the link itself stays in your words; no card is attached to the post.</p>
        {/if}
      </div>
    {/if}

    <div class="grid">
      <div class="field">
        <label for="compose-audience">Who can see it</label>
        <select id="compose-audience" bind:value={audience} disabled={Boolean(publishedId)}>
          <option value="public">Everyone</option>
          <option value="followers">People who follow you</option>
          <option value="private">Only you</option>
        </select>
      </div>
      <div class="field">
        <label for="compose-replies">Who can reply</label>
        <select id="compose-replies" bind:value={replyPermission} disabled={Boolean(publishedId)}>
          <option value="everyone">Everyone</option>
          <option value="followers">People who follow you</option>
          <option value="mentioned">People you mention</option>
          <option value="none">No one</option>
        </select>
      </div>
    </div>

    {#if draft?.content.length}
      <p class="honest-note">This draft carries {draft.content.length} attachment{draft.content.length === 1 ? "" : "s"} from your phone ({draft.content.map((c) => c.type).join(", ")}). The web keeps them exactly as they are — it cannot preview or change them yet.</p>
    {:else if !draft && !publishedId}
      <div class="domain-card">
        <strong>One image</strong>
        {#if picked}
          <img class="preview" src={picked.preview} alt={altText || "Image you chose"} />
          <p class="quiet">{picked.name} · {(picked.size / 1024).toFixed(0)} KB · It uploads when you post, not before, so there is no progress bar to watch.</p>
          <div class="field">
            <label for="compose-alt">Image description <small>for people who cannot see it, at most {ALT_MAX} characters</small></label>
            <input id="compose-alt" bind:value={altText} maxlength={ALT_MAX} />
          </div>
          <button class="text-link" type="button" onclick={removeImage}>Remove image</button>
        {:else}
          <p class="quiet">JPEG, PNG or WebP, up to 2 MB. Video, files and several images are not on the web yet — the phone can send those.</p>
          <label class="button secondary file">Choose an image
            <input type="file" accept="image/jpeg,image/png,image/webp" onchange={pick} />
          </label>
        {/if}
      </div>
    {/if}

    {#if !publishedId || pollPending}
      <div class="domain-card">
        <label class="check"><input type="checkbox" bind:checked={pollOn} disabled={pollPending} /> Add a poll</label>
        {#if pollOn}
          <p class="quiet">Your post text is the question. The poll is added straight after the post is published.</p>
          <div class="grid">
            {#each options as _, i (i)}
              <div class="field">
                <label for={`poll-${i}`}>Option {i + 1}{i > 1 ? " (optional)" : ""}</label>
                <input id={`poll-${i}`} bind:value={options[i]} maxlength="25" />
              </div>
            {/each}
            <div class="field">
              <label for="poll-length">Open for</label>
              <select id="poll-length" bind:value={pollHours}>
                <option value={1}>1 hour</option><option value={12}>12 hours</option>
                <option value={24}>1 day</option><option value={72}>3 days</option>
                <option value={144}>6 days</option>
              </select>
            </div>
            <div class="field">
              <label for="poll-results">Results</label>
              <select id="poll-results" bind:value={results}>
                <option value="afterVote">After voting</option>
                <option value="always">Always visible</option>
                <option value="afterClose">When it closes</option>
              </select>
            </div>
          </div>
          <label class="check"><input type="checkbox" bind:checked={allowChanges} /> People can change their vote</label>
          {#if cleanPollOptions(options).length && pollProblem(options)}<p class="quiet">{pollProblem(options)}</p>{/if}
        {/if}
      </div>
    {/if}

    {#if error}<p class="inline-error" role="alert">{error}</p>{/if}
    {#if notice}<p class="inline-notice" role="status">{notice}</p>{/if}

    {#if publishedId}
      <div class="row">
        {#if pollPending}
          <button class="button primary" type="button" disabled={Boolean(busy)}
            onclick={() => act("poll", async () => { const p = pollProblem(options); if (p) throw new Error(p); await attachPoll(publishedId); onPost(publishedId); })}>
            {busy === "poll" ? "Adding poll…" : "Try the poll again"}
          </button>
        {/if}
        <button class="button secondary" type="button" onclick={() => onPost(publishedId)}>Open your post</button>
      </div>
    {:else}
      <div class="row publish">
        <button class="button primary" type="button" disabled={Boolean(busy)} onclick={publish}>
          {busy === "post" ? "Posting…" : draft ? "Publish draft" : "Post"}
        </button>
        <button class="button secondary" type="button" disabled={Boolean(busy) || caps?.draftsEnabled === false} onclick={saveDraft}>
          {busy === "draft" ? "Saving…" : "Save draft"}
        </button>
        <button class="text-link" type="button" onclick={() => go("drafts")}>All drafts</button>
      </div>

      {#if !draft}
        <div class="domain-card">
          <strong>Schedule instead</strong>
          {#if capsError}
            <p class="inline-error">Scheduling limits would not load: {capsError}</p>
          {:else if !caps}
            <p class="quiet">Loading scheduling limits…</p>
          {:else if !caps.scheduledEnabled}
            <p class="quiet">Scheduling is not available right now.</p>
          {:else}
            <p class="quiet">At least {Math.round(caps.minLeadSeconds / 60)} minute(s) ahead, at most {caps.maxLeadDays} days, {caps.maxPending} waiting at once. Text only on the web.</p>
            <div class="row">
              <div class="field grow">
                <label for="compose-when">Publish at</label>
                <input id="compose-when" type="datetime-local" bind:value={when} />
              </div>
              <button class="button secondary" type="button" disabled={Boolean(busy) || !when} onclick={schedule}>
                {busy === "schedule" ? "Scheduling…" : "Schedule"}
              </button>
            </div>
          {/if}
        </div>
      {/if}
    {/if}

    {#if caps?.scheduledEnabled}
      <section aria-label="Scheduled posts" class="scheduled">
        <div class="row spread">
          <h3>Scheduled</h3>
          <div class="row" role="tablist" aria-label="Scheduled state">
            {#each ["pending", "failed"] as const as t (t)}
              <button class="chip-button" class:on={tab === t} type="button" role="tab"
                aria-selected={tab === t} onclick={() => loadScheduled(t)}>
                {t === "pending" ? "Waiting" : "Failed"}
              </button>
            {/each}
          </div>
        </div>
        {#if scheduledState === "loading"}
          <SectionState kind="loading" rows={2} />
        {:else if scheduledState === "error"}
          <SectionState kind="error" title="Scheduled posts would not load" message={scheduledError}
            retry={() => loadScheduled(tab)} />
        {:else if !scheduled.length}
          <p class="quiet">{tab === "pending" ? "Nothing is waiting to publish." : "Nothing has failed to publish."}</p>
        {:else}
          {#each scheduled as s (s.id)}
            <article class="item">
              <p>{s.text || "(attachment post from your phone)"}</p>
              <p class="quiet">{whenLabel(s.publishAt)} · {s.audience}{s.content.length ? ` · ${s.content.length} attachment(s) kept as they are` : ""}</p>
              {#if s.state === "failed"}
                <p class="inline-error">{s.failureReason ?? "Publishing failed."}{s.attempts ? ` (${s.attempts} attempt${s.attempts === 1 ? "" : "s"})` : ""}</p>
              {/if}
              <div class="row">
                {#if s.state === "pending"}
                  <button class="button secondary small" type="button" disabled={Boolean(busy)} onclick={() => scheduledAction(s, "send")}>Send now</button>
                {:else if s.state === "failed"}
                  <button class="button secondary small" type="button" disabled={Boolean(busy)} onclick={() => scheduledAction(s, "retry")}>Try again</button>
                {/if}
                <button class="text-link" type="button" disabled={Boolean(busy)} onclick={() => scheduledAction(s, "cancel")}>Cancel</button>
              </div>
            </article>
          {/each}
          {#if more}
            <p class="centred-row"><button class="button secondary" type="button" disabled={Boolean(busy)} onclick={loadMore}>Load more</button></p>
          {/if}
        {/if}
      </section>
    {/if}
  </section>
{/if}

<style>
  /* R3: native borderless composer (map-1: glass panel radius 22, 16
     padding, no stroke or rim; "I don't want any border"). Separation is
     by surface luminosity and hairlines, never a card outline; increased
     contrast is the one exception. No API or copy claim changes here. */
  .compose { display: grid; gap: 16px; padding: 12px var(--inset) 48px;
    max-width: var(--readable); margin-inline: auto; box-sizing: border-box; }
  .who, .quiet { color: var(--text-2); font-size: 0.9375rem; line-height: 1.45; margin: 0; }
  .break { overflow-wrap: anywhere; }
  .honest-note { border: 0; border-radius: var(--radius-panel); }
  .warn { color: var(--warning); font-size: 0.9375rem; }
  .editor { padding: 16px; border-radius: var(--radius-panel);
    background: color-mix(in srgb, var(--surface) 84%, transparent);
    -webkit-backdrop-filter: blur(var(--glass-blur)) saturate(var(--glass-saturate));
    backdrop-filter: blur(var(--glass-blur)) saturate(var(--glass-saturate)); }
  .editor textarea { border: 0; background: none; padding: 0; min-height: 132px;
    font-size: var(--type-body); line-height: var(--leading-body); box-shadow: none; }
  .editor textarea:focus { outline: none; box-shadow: none; }
  .editor:focus-within { outline: 2px solid var(--focus-ring); outline-offset: 2px; }
  .count { justify-self: end; font-size: 0.75rem; font-variant-numeric: tabular-nums; }
  .count.over { color: var(--danger); font-weight: 600; }
  .domain-card { display: grid; gap: 12px; padding: 16px 0 0;
    border-block-start: 1px solid var(--separator); }
  .field input, .field select { border: 0; border-radius: var(--radius-tile);
    background: var(--elevated); min-height: var(--target); box-sizing: border-box; }
  .field input:focus, .field select:focus-visible {
    outline: 2px solid var(--focus-ring); outline-offset: 1px; box-shadow: none; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(200px, 100%), 1fr)); gap: 12px; }
  .row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .spread { justify-content: space-between; }
  .publish .button.primary { min-height: var(--target); padding-inline: 24px; font-weight: 600; }
  .button.secondary { border-color: transparent; background: var(--elevated); }
  .grow { flex: 1; min-width: min(200px, 100%); }
  .centred-row { display: flex; justify-content: center; }
  .check { display: flex; gap: 10px; align-items: center; min-height: var(--target); font-weight: 600; }
  .check input { width: 20px; height: 20px; accent-color: var(--accent); }
  .chip-button { min-height: var(--target); padding: 0 14px; border: 0;
    border-radius: var(--radius-pill); background: var(--elevated); color: var(--text-1); font-weight: 600; }
  .chip-button.on { background: color-mix(in srgb, var(--text-1) 12%, var(--canvas)); }
  .file { position: relative; cursor: pointer; justify-self: start; }
  .file input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
  .file:focus-within { outline: 2px solid var(--focus-ring); outline-offset: 2px; }
  .preview { max-width: 100%; max-height: 360px; object-fit: contain;
    border-radius: var(--radius-m); justify-self: start; }
  .scheduled { display: grid; gap: 4px; padding-top: 16px;
    border-block-start: 1px solid var(--separator); }
  .scheduled h3 { margin: 0; font-size: var(--type-headline); font-weight: 600; }
  .item { display: grid; gap: 4px; padding: 12px 0; border-block-end: 1px solid var(--separator); }
  .item p, .domain-card p { margin: 0; overflow-wrap: anywhere; }
  small { color: var(--text-2); }
  @media (prefers-reduced-transparency: reduce) {
    .editor { background: var(--surface); -webkit-backdrop-filter: none; backdrop-filter: none; } }
  :global(:root[data-reduce-transparency]) .editor {
    background: var(--surface); -webkit-backdrop-filter: none; backdrop-filter: none; }
  @supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
    .editor { background: var(--surface); } }
  @media (prefers-contrast: more) {
    .editor { box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--text-1) 40%, transparent); } }
  :global(:root[data-increase-contrast]) .editor {
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--text-1) 40%, transparent); }
</style>
