<script lang="ts">
  // One post, frameless: directly on the canvas, hairline separation, no card,
  // no drop blur, no shadow. Text is always rendered as text — there is no
  // {@html} anywhere in the web shell. Media goes through the authed blob
  // loader; engagement and comments are the deployed routes, with the
  // server's own counts coming back.
  import { onMount, untrack } from "svelte";
  import { session } from "../session.svelte";
  import Avatar from "./Avatar.svelte";
  import Icon from "./Icon.svelte";
  import SectionState from "./SectionState.svelte";
  import {
    appErrorMessage,
    countLabel,
    relativeTime,
    safeWebUrl,
    type AppApi,
    type Post,
    type PostComment,
  } from "./api";
  import { resolveMedia } from "./media";

  let {
    post,
    api,
    myHandle,
    onIdentity,
    onRemoved,
  }: {
    post: Post;
    api: AppApi;
    myHandle: string;
    onIdentity: (handle: string) => void;
    onRemoved?: (id: string) => void;
  } = $props();

  let current = $state<Post>(untrack(() => post));
  let actionError = $state("");
  let busy = $state("");
  let mediaSrc = $state<Record<string, string>>({});
  let mediaFailed = $state<Record<string, boolean>>({});

  let threadOpen = $state(false);
  let threadState = $state<"idle" | "loading" | "ready" | "error">("idle");
  let threadError = $state("");
  let comments = $state<PostComment[]>([]);
  let draft = $state("");
  let sending = $state(false);

  const mine = $derived(current.author.handle !== "" && current.author.handle === myHandle);
  const link = $derived(safeWebUrl(current.linkUrl));

  onMount(() => {
    const revokes: Array<() => void> = [];
    let alive = true;
    for (const item of current.media) {
      resolveMedia(item.url, (url) => session.authedBlob(url))
        .then((media) => {
          if (!media) {
            if (alive) mediaFailed = { ...mediaFailed, [item.id]: true };
            return;
          }
          if (!alive) {
            media.revoke();
            return;
          }
          revokes.push(media.revoke);
          mediaSrc = { ...mediaSrc, [item.id]: media.src };
        })
        .catch(() => {
          if (alive) mediaFailed = { ...mediaFailed, [item.id]: true };
        });
    }
    return () => {
      alive = false;
      for (const revoke of revokes) revoke();
    };
  });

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

<article class="post">
  <button
    class="post-avatar"
    type="button"
    aria-label="Open {current.author.displayName}"
    onclick={() => current.author.handle && onIdentity(current.author.handle)}
  >
    <Avatar identity={current.author} size={42} />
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
      {#if current.edited}<span class="byline-note">edited</span>{/if}
      {#if current.audience && current.audience !== "public"}
        <span class="byline-note">{current.audience === "followers" ? "Followers" : "Private"}</span>
      {/if}
    </header>

    {#if current.author.affiliations.length || current.author.badges.length}
      <p class="byline-affiliations">
        {#each current.author.affiliations as name (name)}<span class="chip affiliation">{name}</span>{/each}
        {#each current.author.badges as badge (badge)}<span class="chip">{badge}</span>{/each}
      </p>
    {/if}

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
          <figure>
            {#if mediaSrc[item.id]}
              {#if item.kind.toLowerCase().includes("video")}
                <!-- svelte-ignore a11y_media_has_caption -->
                <video src={mediaSrc[item.id]} controls preload="metadata"></video>
              {:else}
                <img src={mediaSrc[item.id]} alt={item.altText} loading="lazy" />
              {/if}
            {:else if mediaFailed[item.id]}
              <span class="media-unavailable">This media could not be loaded.</span>
            {:else}
              <span class="media-unavailable" role="status" aria-label="Loading media"></span>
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
        class="post-action"
        aria-expanded={threadOpen}
        aria-label="Replies{current.replyCount ? `, ${current.replyCount}` : ''}"
        onclick={toggleThread}
      >
        <Icon name="comment" size={19} /><span>{countLabel(current.replyCount)}</span>
      </button>
      <button
        type="button"
        class="post-action"
        class:on={current.reposted}
        aria-pressed={current.reposted}
        aria-label="Repost{current.repostCount ? `, ${current.repostCount}` : ''}"
        disabled={busy === "repost"}
        onclick={() => engage("repost")}
      >
        <Icon name="repost" size={19} /><span>{countLabel(current.repostCount)}</span>
      </button>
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
      <button
        type="button"
        class="post-action"
        class:on={current.saved}
        aria-pressed={current.saved}
        aria-label={current.saved ? "Saved" : "Save"}
        disabled={busy === "save"}
        onclick={() => engage("save")}
      >
        <Icon name="save" size={19} filled={current.saved} />
      </button>
      {#if mine && onRemoved}
        <button
          type="button"
          class="post-action danger"
          aria-label="Delete post"
          disabled={busy === "delete"}
          onclick={remove}
        >
          <Icon name="trash" size={18} />
        </button>
      {/if}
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
                  <strong>{comment.author?.displayName ?? "Modula identity"}</strong>
                  {#if comment.author?.handle}<span class="byline-handle">@{comment.author.handle}</span>{/if}
                  {#if comment.createdAt}
                    <time class="byline-time" datetime={comment.createdAt}>{relativeTime(comment.createdAt)}</time>
                  {/if}
                  {#if comment.pinned}<span class="byline-note">Pinned</span>{/if}
                </p>
                {#if comment.author?.affiliations.length}
                  <p class="byline-affiliations">
                    {#each comment.author.affiliations as name (name)}<span class="chip affiliation">{name}</span>{/each}
                  </p>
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
