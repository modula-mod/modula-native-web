<script lang="ts">
  // B4 #post/<id>: the post itself (PostRow engagement/media), reactions,
  // poll, community note, article blocks, full reply thread, quotes and
  // edit history — deployed fd79f336 handlers only (see post.ts citations).
  // Each section fails on its own; a failure is never shown as empty.
  // Comments are unpaginated server-side, so rendering caps locally and
  // says so. No HTML sink anywhere.
  import { onMount } from "svelte";
  import { session as sessionStore } from "../../../session.svelte";
  import Avatar from "../../Avatar.svelte";
  import PostRow from "../../PostRow.svelte";
  import SectionState from "../../SectionState.svelte";
  import { appErrorMessage, relativeTime } from "../../api";
  import { resolveMedia } from "../../media";
  import type { SurfaceProps } from "../contract";
  import {
    REACTION_TYPES, REPORT_CATEGORIES, createPostApi, pollPercent, reactionLabel,
    type DetailComment, type Poll, type PostDetailData, type PostEdit, type QuotesPage,
    type ReactionType, type Reactions,
  } from "./post";
  import type { normalizeArticle, normalizeNoteDisplay } from "./post";

  let { session, api, myHandle, params, go, onIdentity, onPost }: SurfaceProps = $props();
  const postApi = createPostApi(session);
  const id = params.id ?? "";

  let loadState = $state<"loading" | "ready" | "error">("loading");
  let error = $state("");
  let data = $state<PostDetailData | null>(null);
  let comments = $state<DetailComment[]>([]);
  // Replies have their own state: loading is never "No replies yet", and
  // the reply form appears only once replies have actually loaded.
  let commentsState = $state<"loading" | "ready" | "error">("loading");
  let commentsError = $state("");
  let sectionsLoading = $state(false);
  let shown = $state(100);
  let replies = $state<Record<string, DetailComment[]>>({});
  let repliesError = $state<Record<string, string>>({});
  let reactions = $state<Reactions | null>(null);
  let poll = $state<Poll | null>(null);
  let note = $state<ReturnType<typeof normalizeNoteDisplay> | null>(null);
  let article = $state<ReturnType<typeof normalizeArticle> | null>(null);
  let articleSrc = $state<Record<number, string>>({});
  let sectionErrors = $state<string[]>([]);
  let quotes = $state<QuotesPage | null>(null);
  let quotesError = $state("");
  let edits = $state<PostEdit[] | null>(null);
  let busy = $state("");
  let actionError = $state("");
  let notice = $state("");
  let draft = $state("");
  let replyTo = $state<{ commentId: string; rootId: string; name: string } | null>(null);
  let replyDraft = $state("");
  let quoteDraft = $state("");
  let showQuote = $state(false);
  let showReport = $state(false);
  let reportCategory = $state<string>("spam");
  let reportDetails = $state("");
  let editDraft = $state<string | null>(null);
  const revokes: Array<() => void> = [];
  let alive = true;
  // Latest request wins, not last to land: a still-pending earlier replies
  // read must never assign its older list over a refresh that followed a
  // posted reply, and a superseded whole load writes nothing at all.
  let loadGeneration = 0;
  let commentsGeneration = 0;

  const mine = $derived(!!data && data.post.author.handle === myHandle && myHandle !== "");

  // `first` shows the loading/error section states; a refresh after an
  // action keeps the list on screen and throws, so the action names the
  // failure instead of the list vanishing. Either way only the latest
  // generation may assign.
  async function loadComments(first: boolean) {
    const generation = ++commentsGeneration;
    const isCurrent = () => alive && generation === commentsGeneration;
    if (first) { commentsState = "loading"; commentsError = ""; }
    try {
      const value = await postApi.comments(id);
      if (!isCurrent()) return;
      comments = value; commentsError = ""; commentsState = "ready";
    } catch (e) {
      if (!isCurrent()) return;
      if (!first) throw e;
      commentsError = appErrorMessage(e); commentsState = "error";
    }
  }

  async function load() {
    const generation = ++loadGeneration;
    const isCurrent = () => alive && generation === loadGeneration;
    loadState = "loading"; error = ""; sectionErrors = [];
    commentsState = "loading"; commentsError = ""; sectionsLoading = false;
    let detail: PostDetailData;
    try {
      detail = await postApi.detail(id);
    } catch (e) {
      if (isCurrent()) { error = appErrorMessage(e); loadState = "error"; }
      return;
    }
    if (!isCurrent()) return;
    data = detail;
    loadState = "ready";
    // Replies load on their own, not behind the slowest section.
    void loadComments(true);
    sectionsLoading = true;
    const [r, p, n, a] = await Promise.allSettled([
      postApi.reactions(id), postApi.poll(id), postApi.note(id),
      detail.post.kind === "article" ? postApi.article(id) : Promise.resolve(null),
    ]);
    if (!isCurrent()) return;
    sectionsLoading = false;
    if (r.status === "fulfilled") reactions = r.value; else sectionErrors.push(`Reactions: ${appErrorMessage(r.reason)}`);
    if (p.status === "fulfilled") poll = p.value; else sectionErrors.push(`Poll: ${appErrorMessage(p.reason)}`);
    if (n.status === "fulfilled") note = n.value; else sectionErrors.push(`Community notes: ${appErrorMessage(n.reason)}`);
    if (a.status === "fulfilled") { article = a.value; void loadArticleImages(); }
    else sectionErrors.push(`Article: ${appErrorMessage(a.reason)}`);
  }

  async function loadArticleImages() {
    if (!article) return;
    for (const [i, b] of article.body.entries()) {
      if (b.type !== "image" || !b.url) continue;
      try {
        const m = await resolveMedia(b.url, (u) => sessionStore.authedBlob(u));
        if (m && alive) { revokes.push(m.revoke); articleSrc = { ...articleSrc, [i]: m.src }; }
        else m?.revoke();
      } catch { /* alt text stays; a missing image is not a failed article */ }
    }
  }

  onMount(() => { void load(); return () => { alive = false; for (const r of revokes) r(); }; });

  async function run(key: string, fn: () => Promise<void>) {
    if (busy) return;
    busy = key; actionError = ""; notice = "";
    try { await fn(); } catch (e) { actionError = appErrorMessage(e); } finally { busy = ""; }
  }
  const refreshComments = () => loadComments(false);
  async function loadReplies(rootId: string) {
    try { replies = { ...replies, [rootId]: await postApi.replies(rootId) };
      repliesError = { ...repliesError, [rootId]: "" }; }
    catch (e) { repliesError = { ...repliesError, [rootId]: appErrorMessage(e) }; }
  }
  const react = (t: ReactionType) => run("reaction", async () => {
    reactions = await postApi.setReaction(id, reactions?.viewerReaction === t ? null : t);
  });
  const commentLike = (c: DetailComment, rootId: string | null) => run(`cl-${c.id}`, async () => {
    await postApi.commentReaction(c.id, c.viewerReaction === "like" ? null : "like");
    if (rootId) await loadReplies(rootId); else await refreshComments();
  });
</script>

{#if loadState === "loading"}
  <SectionState kind="loading" rows={4} />
{:else if loadState === "error" || !data}
  <SectionState kind="error" title="This post did not load"
    message={error || "It may not exist, or you may not be able to see it."} retry={load} />
{:else}
  <div class="detail">
    <p><button class="text-link" type="button" onclick={() => go("home")}>← Home</button></p>
    {#key `${data.post.id}-${data.version}-${data.post.text}`}
      <PostRow post={data.post} {api} {myHandle} {onIdentity} hideReplies
        onRemoved={() => go("home")} />
    {/key}

    {#if data.replyPermission !== "everyone"}
      <p class="meta">Replies: {data.replyPermission === "none" ? "turned off by the author"
        : data.replyPermission === "followers" ? "followers of the author only" : "mentioned identities only"}.
        The author can always reply; modula decides each attempt.</p>
    {/if}
    {#if sectionsLoading}<SectionState kind="loading" rows={2} />{/if}
    {#each sectionErrors as e (e)}<p class="inline-error" role="alert">{e}</p>{/each}
    {#if actionError}<p class="inline-error" role="alert">{actionError}</p>{/if}
    {#if notice}<p class="meta" role="status">{notice}</p>{/if}

    {#if article}
      <article class="article">
        <h2>{article.title}</h2>
        {#if article.readingTimeMinutes}<p class="meta">{article.readingTimeMinutes} min read</p>{/if}
        {#each article.body as b, i (i)}
          {#if b.type === "heading"}
            {#if b.level === 1}<h2>{#each b.spans as s, j (j)}{s.text}{/each}</h2>
            {:else if b.level === 3}<h4>{#each b.spans as s, j (j)}{s.text}{/each}</h4>
            {:else}<h3>{#each b.spans as s, j (j)}{s.text}{/each}</h3>{/if}
          {:else if b.type === "paragraph" || b.type === "quote"}
            <p class:quote={b.type === "quote"}>{#each b.spans as s, j (j)}
              {#if s.link}<a href={s.link} target="_blank" rel="noopener noreferrer">{s.text}</a>
              {:else if s.bold}<strong>{s.text}</strong>{:else if s.italic}<em>{s.text}</em>{:else}{s.text}{/if}{/each}</p>
          {:else if b.type === "list"}
            {#if b.ordered}<ol>{#each b.items as item, j (j)}<li>{#each item as s, k (k)}{s.text}{/each}</li>{/each}</ol>
            {:else}<ul>{#each b.items as item, j (j)}<li>{#each item as s, k (k)}{s.text}{/each}</li>{/each}</ul>{/if}
          {:else if b.type === "divider"}<hr />
          {:else if b.type === "code"}<pre>{b.text}</pre>
          {:else if b.type === "image"}
            <figure>{#if articleSrc[i]}<img src={articleSrc[i]} alt={b.altText} loading="lazy" />
              {:else}<span class="meta">{b.altText || "Image"}</span>{/if}
              {#if b.caption}<figcaption class="meta">{b.caption}</figcaption>{/if}</figure>
          {/if}
        {/each}
      </article>
    {/if}

    {#if poll}
      <section aria-label="Poll" class="box">
        <h3>{poll.question ?? "Poll"}</h3>
        {#each poll.options as o (o.id)}
          {@const pct = pollPercent(poll, o.voteCount)}
          <button type="button" class="poll-option" aria-pressed={poll.viewerOptionId === o.id}
            disabled={poll.closed || busy === "vote" || (!!poll.viewerOptionId && !poll.allowVoteChanges)}
            onclick={() => run("vote", async () => { poll = await postApi.vote(id, o.id); })}>
            <span>{o.text}{poll.viewerOptionId === o.id ? " ✓" : ""}</span>
            {#if pct !== null}<span class="meta">{pct}% · {o.voteCount}</span>{/if}
          </button>
        {/each}
        <p class="meta">{poll.closed ? "Closed" : `Closes ${new Date(poll.closesAt).toLocaleString("en-GB")}`}
          {poll.totalVotes !== null ? ` · ${poll.totalVotes} votes` : " · results are hidden for now"}
          {poll.viewerOptionId && !poll.allowVoteChanges ? " · votes cannot be changed" : ""}</p>
      </section>
    {/if}

    {#if note?.note}
      <section aria-label="Community note" class="box">
        <h3>Community note</h3><p>{note.note.body}</p>
        {#each note.note.sources as s (s)}<p><a href={s} target="_blank" rel="noopener noreferrer">{s}</a></p>{/each}
        <p class="meta">Rated helpful by {note.note.helpfulCount} of {note.note.totalRatings} raters.</p>
      </section>
    {/if}

    {#if reactions}
      <section aria-label="Reactions">
        <div class="row">
          {#each REACTION_TYPES as t (t)}
            <button type="button" class="button secondary small" aria-pressed={reactions.viewerReaction === t}
              disabled={busy === "reaction"} onclick={() => react(t)}>
              {reactionLabel(t)}{reactions.byType[t] ? ` ${reactions.byType[t]}` : ""}</button>
          {/each}
        </div>
      </section>
    {/if}

    <div class="row">
      <button class="button secondary small" type="button" onclick={() => (showQuote = !showQuote)}>Quote</button>
      <button class="button secondary small" type="button" onclick={() => run("quotes", async () => {
        try { quotes = await postApi.quotes(id); quotesError = ""; }
        catch (e) { quotesError = appErrorMessage(e); } })}>Quotes{data.post.quoteCount ? ` (${data.post.quoteCount})` : ""}</button>
      {#if data.post.edited}
        <button class="button secondary small" type="button" onclick={() => run("edits", async () => { edits = await postApi.edits(id); })}>Edit history</button>
      {/if}
      {#if mine && data.version !== null && data.post.kind !== "article"}
        <button class="button secondary small" type="button" onclick={() => (editDraft = editDraft === null ? data!.post.text : null)}>Edit post</button>
      {/if}
      {#if !mine}
        <button class="button secondary small" type="button" onclick={() => (showReport = !showReport)}>Report</button>
      {/if}
    </div>

    {#if editDraft !== null}
      <form class="box" onsubmit={(e) => { e.preventDefault(); void run("edit", async () => {
        data = await postApi.edit(id, editDraft!, data!.version!); editDraft = null; notice = "Post edited."; }); }}>
        <label for="edit-post">Edit post — modula decides whether the edit window is still open</label>
        <textarea id="edit-post" bind:value={editDraft} rows="4" maxlength="10000"></textarea>
        <button class="button primary small" type="submit" disabled={!editDraft.trim() || busy === "edit"}>Save edit</button>
      </form>
    {/if}
    {#if showQuote}
      <form class="box" onsubmit={(e) => { e.preventDefault(); void run("quote", async () => {
        const created = await postApi.quote(id, quoteDraft); showQuote = false; quoteDraft = "";
        if (typeof created.postId === "string") onPost(created.postId); }); }}>
        <label for="quote-text">Your quote</label>
        <textarea id="quote-text" bind:value={quoteDraft} rows="3" maxlength="5000"></textarea>
        <button class="button primary small" type="submit" disabled={busy === "quote"}>Post quote</button>
      </form>
    {/if}
    {#if showReport}
      <form class="box" onsubmit={(e) => { e.preventDefault(); void run("report", async () => {
        await postApi.report(id, reportCategory, reportDetails); showReport = false;
        notice = "Report sent. You can follow it in My reports."; }); }}>
        <label for="report-cat">Why are you reporting this post?</label>
        <select id="report-cat" bind:value={reportCategory}>
          {#each REPORT_CATEGORIES as [v, l] (v)}<option value={v}>{l}</option>{/each}
        </select>
        <label for="report-details">Details (optional)</label>
        <textarea id="report-details" bind:value={reportDetails} rows="3"></textarea>
        <button class="button primary small" type="submit" disabled={busy === "report"}>Send report</button>
      </form>
    {/if}
    {#if edits}
      <section aria-label="Edit history" class="box"><h3>Edit history</h3>
        {#if edits.length === 0}<p class="meta">No edits recorded.</p>{/if}
        {#each edits as e (e.id || e.editNumber)}
          <p class="meta">Edit {e.editNumber} · {relativeTime(e.createdAt)}</p>
          <p class="old">{e.previousText}</p><p>{e.newText}</p>
        {/each}
      </section>
    {/if}
    {#if quotesError}<p class="inline-error" role="alert">{quotesError}</p>{/if}
    {#if quotes}
      <section aria-label="Quotes"><h3>Quotes</h3>
        <p class="meta">{quotes.quoteCount} in total; ones you cannot see are not listed.</p>
        {#each quotes.items as q (q.id)}
          <PostRow post={q} {api} {myHandle} {onIdentity} onOpen={onPost} />
        {/each}
        {#if quotes.hasMore && quotes.nextCursor}
          <button class="button secondary" type="button" disabled={busy === "quotes-more"}
            onclick={() => run("quotes-more", async () => {
              const next = await postApi.quotes(id, quotes!.nextCursor);
              const seen = new Set(quotes!.items.map((q) => q.id));
              quotes = { ...next, items: [...quotes!.items, ...next.items.filter((q) => !seen.has(q.id))] }; })}>Load more quotes</button>
        {/if}
      </section>
    {/if}

    <section aria-label="Replies" class="replies">
      <h3>Replies</h3>
      {#if commentsState === "loading"}
        <SectionState kind="loading" rows={3} />
      {:else if commentsState === "error"}
        <SectionState kind="error" title="Replies did not load" message={commentsError}
          retry={() => void loadComments(true)} />
      {:else if comments.length === 0}
        <p class="meta">No replies yet.</p>
      {:else}
        {#each comments.slice(0, shown) as c (c.id)}
          {@render comment(c, null)}
          {#if c.replyCount > 0 && !replies[c.id]}
            <button class="text-link indent" type="button" onclick={() => loadReplies(c.id)}>
              Show {c.replyCount} {c.replyCount === 1 ? "reply" : "replies"}</button>
          {/if}
          {#if repliesError[c.id]}<p class="inline-error" role="alert">{repliesError[c.id]}</p>{/if}
          {#each replies[c.id] ?? [] as r (r.id)}
            <div style="margin-inline-start: {Math.min(4, r.depth) * 18}px">{@render comment(r, c.id)}</div>
          {/each}
        {/each}
        {#if comments.length > shown}
          <p class="meta">Showing {shown} of {comments.length} top-level replies (loaded in full, rendered in parts).</p>
          <button class="button secondary" type="button" onclick={() => (shown += 100)}>Show more</button>
        {/if}
      {/if}

      {#if commentsState === "ready" && replyTo}
        <form class="reply-box" onsubmit={(e) => { e.preventDefault(); void run("reply", async () => {
          await postApi.addReply(replyTo!.commentId, replyDraft);
          const root = replyTo!.rootId; replyTo = null; replyDraft = "";
          await loadReplies(root); await refreshComments(); }); }}>
          <label for="reply-text">Reply to {replyTo.name}</label>
          <textarea id="reply-text" bind:value={replyDraft} rows="3" maxlength="5000"></textarea>
          <div class="row">
            <button class="button primary small" type="submit" disabled={!replyDraft.trim() || busy === "reply"}>Reply</button>
            <button class="button secondary small" type="button" onclick={() => (replyTo = null)}>Cancel</button>
          </div>
        </form>
      {/if}
      {#if commentsState === "ready"}
      <form class="reply-box" onsubmit={(e) => { e.preventDefault(); void run("comment", async () => {
        await postApi.addComment(id, draft); draft = ""; await refreshComments(); }); }}>
        <label for="new-reply">Reply to this post</label>
        <textarea id="new-reply" bind:value={draft} rows="3" maxlength="5000" placeholder="Write a reply"></textarea>
        <button class="button primary small" type="submit" disabled={!draft.trim() || busy === "comment"}>Reply</button>
      </form>
      {/if}
    </section>
  </div>
{/if}

{#snippet comment(c: DetailComment, rootId: string | null)}
  <div class="comment">
    {#if c.author}<Avatar identity={c.author} size={32} />{/if}
    <div class="grow">
      <p class="byline">
        {#if c.author?.handle}
          <button class="byline-name" type="button" onclick={() => onIdentity(c.author!.handle)}>{c.author.displayName}</button>
          <span class="byline-handle">@{c.author.handle}</span>
        {:else}<strong>{c.author?.displayName ?? "modula identity"}</strong>{/if}
        {#if c.createdAt}<time class="byline-time" datetime={c.createdAt}>{relativeTime(c.createdAt)}</time>{/if}
        {#if c.pinned}<span class="byline-note">Pinned</span>{/if}
      </p>
      {#if c.quotedDeleted}<p class="meta">Quoted reply was deleted.</p>
      {:else if c.quotedText}<blockquote class="quoted">{c.quotedText}</blockquote>{/if}
      <p class="post-text">{c.deleted ? "This reply was deleted." : c.text}</p>
      {#if !c.deleted}
        <div class="row">
          <button class="text-link" type="button" aria-pressed={c.viewerReaction === "like"}
            onclick={() => commentLike(c, rootId)}>
            Like{c.reactionTotal ? ` · ${c.reactionTotal}` : ""}</button>
          <button class="text-link" type="button" onclick={() => (replyTo = {
            commentId: c.id, rootId: rootId ?? c.id, name: c.author?.displayName ?? "this reply" })}>Reply</button>
          {#if mine && !rootId}
            <button class="text-link" type="button" onclick={() => run(`pin-${c.id}`, async () => {
              await postApi.pin(c.id, !c.pinned); await refreshComments(); })}>{c.pinned ? "Unpin" : "Pin"}</button>
          {/if}
          {#if c.author?.handle === myHandle && myHandle}
            <button class="text-link" type="button" onclick={() => {
              if (window.confirm("Delete this reply?")) void run(`del-${c.id}`, async () => {
                await postApi.deleteComment(c.id);
                if (rootId) await loadReplies(rootId); await refreshComments(); }); }}>Delete</button>
          {/if}
        </div>
      {/if}
    </div>
  </div>
{/snippet}

<style>
  /* R3: frameless detail. The post row is chrome-owned and untouched;
     everything under it is text on canvas with hairlines — no cards, no
     accent bars, neutral selection. Poll/note/edit surfaces keep their
     real states, only the outline goes. */
  .detail { padding: 8px var(--inset) 48px; display: grid; gap: 16px;
    max-width: var(--readable); margin-inline: auto; box-sizing: border-box; }
  .detail > p { margin: 0; }
  .meta { color: var(--text-2); font-size: 0.8125rem; line-height: 1.4; }
  .row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .button.secondary {
    border-color: transparent; background: var(--elevated); }
  .box, .replies { display: grid; gap: 10px; }
  .replies { padding-top: 16px; border-block-start: 1px solid var(--separator); }
  .detail h3 { margin: 0; font-size: var(--type-headline); font-weight: 600; }
  .box p { margin: 0; overflow-wrap: anywhere; }
  .poll-option { display: flex; justify-content: space-between; gap: 12px;
    min-height: var(--target); padding: 10px 14px; border: 0;
    border-radius: var(--radius-tile); background: var(--elevated);
    color: var(--text-1); text-align: start; cursor: pointer; }
  .poll-option[aria-pressed="true"] {
    background: color-mix(in srgb, var(--text-1) 12%, var(--canvas)); font-weight: 600; }
  .article { display: grid; gap: 12px; line-height: 1.6; font-size: var(--type-body); }
  .article img { max-width: 100%; border-radius: var(--radius-m); }
  .article pre { overflow-x: auto; padding: 12px; background: var(--elevated); border-radius: var(--radius-s); }
  .quote { border-inline-start: 1px solid color-mix(in srgb, var(--text-1) 14%, transparent);
    padding-inline-start: 12px; color: var(--text-2); }
  .old { color: var(--text-2); text-decoration: line-through; }
  .grow { flex: 1; min-width: 0; }
  .indent { margin-inline-start: 43px; }
  .reply-box { display: grid; gap: 8px; padding: 16px; margin-top: 12px;
    border-radius: var(--radius-panel); background: var(--surface); }
  .reply-box label, .box label { font-size: 0.9375rem; font-weight: 600; }
  .reply-box textarea { border: 0; background: none; padding: 0;
    font-size: var(--type-body); line-height: var(--leading-body); resize: vertical; }
  .reply-box textarea:focus { outline: none; }
  .reply-box:focus-within { outline: 2px solid var(--focus-ring); outline-offset: 2px; }
  .reply-box .button.primary { justify-self: start; }
  .box textarea, .box select { border: 0; border-radius: var(--radius-tile);
    background: var(--elevated); padding: 12px 14px; min-height: var(--target); }
  .box textarea:focus, .box select:focus-visible {
    outline: 2px solid var(--focus-ring); outline-offset: 1px; }
  textarea, select { width: 100%; box-sizing: border-box; }
  button.text-link { min-height: var(--target); }
  @media (prefers-contrast: more) {
    .reply-box, .poll-option { box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--text-1) 40%, transparent); } }
  :global(:root[data-increase-contrast]) .reply-box {
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--text-1) 40%, transparent); }
</style>
