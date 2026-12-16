<script lang="ts">
  // One post, frameless: directly on the canvas, hairline separation, no card,
  // no drop blur, no shadow. Text is always rendered as text — there is no
  // {@html} anywhere in the web shell. Media goes through the authed blob
  // loader, by kind: image stills and video posters load with the post,
  // but original bytes (video up to 100 MiB) are fetched only when the
  // person taps play, load or download. Engagement and comments are the
  // deployed routes, with the server's own counts coming back.
  import { onMount, untrack } from "svelte";
  import { session } from "../session.svelte";
  import Avatar from "./Avatar.svelte";
  import Icon from "./Icon.svelte";
  import SectionState from "./SectionState.svelte";
  import {
    appErrorMessage,
    byteSizeLabel,
    countLabel,
    relativeTime,
    safeWebUrl,
    type AppApi,
    type Post,
    type PostComment,
    type PostMedia,
  } from "./api";
  import { resolveMedia } from "./media";

  let {
    post,
    api,
    myHandle,
    onIdentity,
    onOpen,
    onRemoved,
    hideReplies = false,
  }: {
    post: Post;
    api: AppApi;
    myHandle: string;
    onIdentity: (handle: string) => void;
    onOpen?: (id: string) => void;
    onRemoved?: (id: string) => void;
    /** Post detail owns the full thread; the row keeps engagement only. */
    hideReplies?: boolean;
  } = $props();

  let current = $state<Post>(untrack(() => post));
  let actionError = $state("");
  let busy = $state("");
  // Stills that loaded with the post, and originals the person asked for.
  let displaySrc = $state<Record<string, string>>({});
  let displayFailed = $state<Record<string, boolean>>({});
  let originalSrc = $state<Record<string, string>>({});
  let originalBusy = $state<Record<string, boolean>>({});
  let originalError = $state<Record<string, string>>({});
  const revokes: Array<() => void> = [];
  let alive = true;

  let threadOpen = $state(false);
  let threadState = $state<"idle" | "loading" | "ready" | "error">("idle");
  let threadError = $state("");
  let comments = $state<PostComment[]>([]);
  let draft = $state("");
  let sending = $state(false);
  let menuOpen = $state(false);
  let menuBox = $state<HTMLElement | null>(null);
  let menuButton = $state<HTMLButtonElement | null>(null);

  const mine = $derived(current.author.handle !== "" && current.author.handle === myHandle);
  const link = $derived(safeWebUrl(current.linkUrl));
  // One quiet context line, only what is real: affiliation and badges as
  // plain text (never chips), audience only when it is not public, edited.
  const contextLine = $derived([
    ...current.author.affiliations, ...current.author.badges,
    current.audience === "followers" ? "Followers" : current.audience === "private" ? "Private" : "",
    current.edited ? "Edited" : "",
  ].filter(Boolean).join(" · "));

  onMount(() => {
    // Only stills load with the post: an image preview or a video poster.
    // Audio, files and video originals wait for an explicit tap.
    for (const item of current.media) {
      if (!item.displayUrl) continue;
      resolveMedia(item.displayUrl, (url) => session.authedBlob(url))
        .then((media) => {
          if (!media) {
            if (alive) displayFailed = { ...displayFailed, [item.id]: true };
            return;
          }
          if (!alive) {
            media.revoke();
            return;
          }
          revokes.push(media.revoke);
          displaySrc = { ...displaySrc, [item.id]: media.src };
        })
        .catch(() => {
          if (alive) displayFailed = { ...displayFailed, [item.id]: true };
        });
    }
    return () => {
      alive = false;
      for (const revoke of revokes) revoke();
    };
  });

  /** Fetch the original bytes, once, because the person asked. Returns the
   *  object URL (or external URL), or null with an honest error shown. */
  async function loadOriginal(item: PostMedia): Promise<string | null> {
    if (originalSrc[item.id]) return originalSrc[item.id];
    if (!item.originalUrl || originalBusy[item.id]) return null;
    originalBusy = { ...originalBusy, [item.id]: true };
    originalError = { ...originalError, [item.id]: "" };
    try {
      const media = await resolveMedia(item.originalUrl, (url) => session.authedBlob(url));
      if (!media) throw new Error("This file could not be loaded.");
      if (!alive) {
        media.revoke();
        return null;
      }
      revokes.push(media.revoke);
      originalSrc = { ...originalSrc, [item.id]: media.src };
      return media.src;
    } catch (error) {
      if (alive) originalError = { ...originalError, [item.id]: appErrorMessage(error) };
      return null;
    } finally {
      if (alive) originalBusy = { ...originalBusy, [item.id]: false };
    }
  }

  async function download(item: PostMedia) {
    const src = await loadOriginal(item);
    if (!src) return;
    const anchor = document.createElement("a");
    anchor.href = src;
    anchor.download = item.filename ?? `modula-${item.kind}`;
    // A blob downloads in place; a genuinely external file opens in a new
    // tab instead of navigating the memory-only session away.
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
    anchor.click();
  }

  function kindLabel(item: PostMedia): string {
    return item.kind === "pdf"
      ? "PDF"
      : item.kind === "audio"
        ? "Audio"
        : item.kind === "document"
          ? "Document"
          : "File";
  }

  function sizeNote(item: PostMedia): string {
    const size = byteSizeLabel(item.byteSize);
    return size ? ` · ${size}` : "";
  }

  async function engage(action: "like" | "save" | "repost") {
    if (busy) return;
    busy = action;
    actionError = "";
    const on = action === "like" ? !current.liked : action === "save" ? !current.saved : !current.reposted;
    try {
      const result = await api.engage(current.id, action, on);
      current = { ...current, ...result };
    } catch (error) {
      actionError = appErrorMessage(error);
    } finally {
      busy = "";
    }
  }

  async function loadThread() {
    threadState = "loading";
    threadError = "";
    try {
      comments = await api.comments(current.id);
      threadState = "ready";
    } catch (error) {
      threadError = appErrorMessage(error);
      threadState = "error";
    }
  }

  function toggleThread() {
    threadOpen = !threadOpen;
    if (threadOpen && threadState === "idle") void loadThread();
  }

  async function sendComment(event: SubmitEvent) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || sending) return;
    sending = true;
    actionError = "";
    try {
      await api.addComment(current.id, text);
      draft = "";
      current = { ...current, replyCount: current.replyCount + 1 };
      await loadThread();
    } catch (error) {
      actionError = appErrorMessage(error);
    } finally {
      sending = false;
    }
  }

  async function remove() {
    if (busy || !window.confirm("Delete this post? This cannot be undone.")) return;
    busy = "delete";
    actionError = "";
    try {
      await api.deletePost(current.id);
      onRemoved?.(current.id);
    } catch (error) {
      actionError = appErrorMessage(error);
      busy = "";
    }
  }
</script>

<svelte:window
  onpointerdown={(e) => { if (menuOpen && menuBox && !menuBox.contains(e.target as Node)) menuOpen = false; }}
  onkeydown={(e) => { if (e.key === "Escape" && menuOpen) { menuOpen = false; menuButton?.focus(); } }}
/>

<article class="post">
  <button
    class="post-avatar"
    type="button"
    aria-label="Open {current.author.displayName}"
    onclick={() => current.author.handle && onIdentity(current.author.handle)}
  >
    <Avatar identity={current.author} size={40} />
  </button>

  <div class="post-main">
    <header class="byline">
      <button
        class="byline-name"
        type="button"
        onclick={() => current.author.handle && onIdentity(current.author.handle)}
      >
        {current.author.displayName}
      </button>
      {#if current.author.isVerified}
        <span class="verified" title="Verified identity" aria-label="Verified identity">
          <Icon name="check" size={12} />
        </span>
      {/if}
      {#if current.author.handle}<span class="byline-handle">@{current.author.handle}</span>{/if}
      {#if current.createdAt}
        <time class="byline-time" datetime={current.createdAt} title={new Date(current.createdAt).toLocaleString("en-GB")}>
          {relativeTime(current.createdAt)}
        </time>
      {/if}
      {#if (onOpen && current.id) || (mine && onRemoved)}
        <span class="post-menu" bind:this={menuBox}>
          <button type="button" class="post-ellipsis" bind:this={menuButton}
            aria-label="Post actions" aria-expanded={menuOpen}
            onclick={() => (menuOpen = !menuOpen)}>
            <Icon name="more" size={19} />
          </button>
          {#if menuOpen}
            <span class="post-menu-list chrome-glass">
              {#if onOpen && current.id}
                <button type="button" onclick={() => { menuOpen = false; onOpen(current.id); }}>Open post</button>
              {/if}
              {#if mine && onRemoved}
                <button type="button" class="danger" disabled={busy === "delete"}
                  onclick={() => { menuOpen = false; void remove(); }}>Delete post</button>
              {/if}
            </span>
          {/if}
        </span>
      {/if}
    </header>
    {#if contextLine}<p class="post-context">{contextLine}</p>{/if}

    {#if current.text}<p class="post-text">{current.text}</p>{/if}

    {#if link}
      <p class="post-link">
        <Icon name="link" size={15} />
        <a href={link} target="_blank" rel="noopener noreferrer">{current.linkTitle ?? link}</a>
      </p>
    {/if}

    {#if current.media.length}
      <div class="post-media count-{Math.min(4, current.media.length)}">
        {#each current.media as item (item.id)}
          <figure class:media-wide={item.kind !== "image" && item.kind !== "video"}>
            {#if item.kind === "image"}
              {#if displaySrc[item.id] && !displayFailed[item.id]}
                <img
                  src={displaySrc[item.id]}
                  alt={item.altText}
                  loading="lazy"
                  onerror={() => (displayFailed = { ...displayFailed, [item.id]: true })}
                />
              {:else if displayFailed[item.id] || !item.displayUrl}
                <span class="media-unavailable">This image could not be loaded.</span>
              {:else}
                <span class="media-unavailable" role="status" aria-label="Loading image"></span>
              {/if}
            {:else if item.kind === "video"}
              {#if originalSrc[item.id]}
                <!-- svelte-ignore a11y_media_has_caption -->
                <video
                  src={originalSrc[item.id]}
                  poster={displaySrc[item.id]}
                  controls
                  autoplay
                  playsinline
                ></video>
              {:else}
                <button
                  type="button"
                  class="video-poster"
                  disabled={!item.originalUrl || originalBusy[item.id]}
                  aria-label="Play video{sizeNote(item)}"
                  onclick={() => loadOriginal(item)}
                >
                  {#if displaySrc[item.id] && !displayFailed[item.id]}
                    <img
                      src={displaySrc[item.id]}
                      alt=""
                      loading="lazy"
                      onerror={() => (displayFailed = { ...displayFailed, [item.id]: true })}
                    />
                  {:else}
                    <span class="media-unavailable" aria-hidden="true"></span>
                  {/if}
                  <span class="media-play">
                    {originalBusy[item.id]
                      ? "Loading video…"
                      : item.originalUrl
                        ? `Play video${sizeNote(item)}`
                        : "This video is not available"}
                  </span>
                </button>
              {/if}
            {:else if item.kind === "audio"}
              <div class="attachment-row">
                <span class="attachment-copy">
                  <strong>{item.filename ?? "Audio"}</strong>
                  <small>Audio{sizeNote(item)}</small>
                </span>
                {#if originalSrc[item.id]}
                  <audio src={originalSrc[item.id]} controls autoplay></audio>
                {:else}
                  <button
                    type="button"
                    class="button secondary small"
                    disabled={!item.originalUrl || originalBusy[item.id]}
                    onclick={() => loadOriginal(item)}
                  >
                    {originalBusy[item.id] ? "Loading…" : item.originalUrl ? "Load audio" : "Not available"}
                  </button>
                {/if}
              </div>
            {:else}
              <div class="attachment-row">
                <span class="attachment-copy">
                  <strong>{item.filename ?? kindLabel(item)}</strong>
                  <small>{kindLabel(item)}{sizeNote(item)}</small>
                </span>
                <button
                  type="button"
                  class="button secondary small"
                  disabled={!item.originalUrl || originalBusy[item.id]}
                  onclick={() => download(item)}
                >
                  {originalBusy[item.id] ? "Loading…" : item.originalUrl ? "Download" : "Not available"}
                </button>
              </div>
            {/if}
            {#if originalError[item.id]}
              <p class="inline-error" role="alert">{originalError[item.id]}</p>
            {/if}
            {#if item.caption}<figcaption>{item.caption}</figcaption>{/if}
          </figure>
        {/each}
      </div>
    {/if}

    {#if current.quoted}
      <blockquote class="quoted">
        <p class="quoted-byline">
          <strong>{current.quoted.author.displayName}</strong>
          {#if current.quoted.author.handle}<span>@{current.quoted.author.handle}</span>{/if}
        </p>
        {#if current.quoted.text}<p>{current.quoted.text}</p>{/if}
      </blockquote>
    {/if}

    <div class="post-actions">
      <button
        type="button"
        class="post-action like"
        class:on={current.liked}
        aria-pressed={current.liked}
        aria-label="Like{current.likeCount ? `, ${current.likeCount}` : ''}"
        disabled={busy === "like"}
        onclick={() => engage("like")}
      >
        <Icon name="heart" size={19} filled={current.liked} /><span>{countLabel(current.likeCount)}</span>
      </button>
      {#if !hideReplies}<button
        type="button"
        class="post-action"
        aria-expanded={threadOpen}
        aria-label="Replies{current.replyCount ? `, ${current.replyCount}` : ''}"
        onclick={toggleThread}
      >
        <Icon name="comment" size={17} /><span>{countLabel(current.replyCount)}</span>
      </button>{/if}
      <button
        type="button"
        class="post-action repost"
        class:on={current.reposted}
        aria-pressed={current.reposted}
        aria-label="Repost{current.repostCount ? `, ${current.repostCount}` : ''}"
        disabled={busy === "repost"}
        onclick={() => engage("repost")}
      >
        <Icon name="repost" size={17} /><span>{countLabel(current.repostCount)}</span>
      </button>
      <span class="post-actions-spacer"></span>
      <button
        type="button"
        class="post-action"
        class:on={current.saved}
        aria-pressed={current.saved}
        aria-label={current.saved ? "Saved" : "Save"}
        disabled={busy === "save"}
        onclick={() => engage("save")}
      >
        <Icon name="save" size={17} filled={current.saved} />
      </button>
    </div>

    {#if actionError}<p class="inline-error" role="alert">{actionError}</p>{/if}

    {#if threadOpen}
      <section class="thread" aria-label="Replies">
        {#if threadState === "loading"}
          <SectionState kind="loading" rows={2} />
        {:else if threadState === "error"}
          <SectionState kind="error" title="Replies did not load" message={threadError} retry={loadThread} />
        {:else if comments.length === 0}
          <p class="thread-empty">No replies yet. Yours can be the first.</p>
        {:else}
          {#each comments as comment (comment.id)}
            <div class="comment">
              {#if comment.author}<Avatar identity={comment.author} size={32} />{/if}
              <div>
                <p class="byline">
                  <strong>{comment.author?.displayName ?? "modula identity"}</strong>
                  {#if comment.author?.handle}<span class="byline-handle">@{comment.author.handle}</span>{/if}
                  {#if comment.createdAt}
                    <time class="byline-time" datetime={comment.createdAt}>{relativeTime(comment.createdAt)}</time>
                  {/if}
                  {#if comment.pinned}<span class="byline-note">Pinned</span>{/if}
                </p>
                {#if comment.author?.affiliations.length}
                  <p class="post-context">{comment.author.affiliations.join(" · ")}</p>
                {/if}
                <p class="post-text">{comment.deleted ? "This reply was deleted." : comment.text}</p>
                {#if comment.replyCount > 0 || comment.reactionTotal > 0}
                  <p class="comment-meta">
                    {#if comment.replyCount > 0}{comment.replyCount} {comment.replyCount === 1 ? "reply" : "replies"}{/if}
                    {#if comment.replyCount > 0 && comment.reactionTotal > 0} · {/if}
                    {#if comment.reactionTotal > 0}{comment.reactionTotal} reactions{/if}
                  </p>
                {/if}
              </div>
            </div>
          {/each}
        {/if}

        <form class="comment-form" onsubmit={sendComment}>
          <label class="visually-hidden" for="reply-{current.id}">Reply to this post</label>
          <textarea
            id="reply-{current.id}"
            bind:value={draft}
            rows="2"
            maxlength="5000"
            placeholder="Reply…"
          ></textarea>
          <div class="comment-form-row">
            <span class="char-count">{draft.length ? `${draft.length} / 5,000` : ""}</span>
            <button class="button primary small" type="submit" disabled={!draft.trim() || sending}>
              {sending ? "Replying…" : "Reply"}
            </button>
          </div>
        </form>
      </section>
    {/if}
  </div>
</article>
