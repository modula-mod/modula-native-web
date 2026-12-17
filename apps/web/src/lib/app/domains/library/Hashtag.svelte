<script lang="ts">
  // #hashtag/<tag>: the deployed FeedPage plus hashtag metadata. Unknown
  // tags are a real zero server-side, not an error. Ranking is the
  // server's chrono / ranking-v1, and changing it resets the cursor.
  import { onMount, untrack } from "svelte";
  import PostRow from "../../PostRow.svelte";
  import SectionState from "../../SectionState.svelte";
  import { appErrorMessage, type Post } from "../../api";
  import { feedPageNotice } from "../../v3";
  import { createRequestSequencer } from "../../requests";
  import type { SurfaceProps } from "../contract";
  import { createLibraryApi, type HashtagMeta } from "./library";

  let { session, api, myHandle, params, go, onIdentity, onPost }: SurfaceProps = $props();
  const lib = createLibraryApi(untrack(() => session));
  const tag = $derived((params.tag ?? "").replace(/^#/, ""));
  let loadState = $state<"loading" | "ready" | "error">("loading");
  let error = $state(""); let actionError = $state(""); let busy = $state(false);
  let meta = $state<HashtagMeta | null>(null); let posts = $state<Post[]>([]);
  let cursor = $state<string | null>(null); let notice = $state("");
  let ranking = $state<"chrono" | "ranking-v1">("chrono");
  let followedTags = $state<Array<{ tag: string; followerCount: number }>>([]);
  let followedError = $state(""); let followedReady = $state(false);
  const requests = createRequestSequencer();

  async function load(next = ranking) {
    const current = requests.begin();
    ranking = next; loadState = "loading"; error = ""; cursor = null;
    try {
      const p = await lib.hashtag(tag, next);
      if (!current()) return;
      meta = p.hashtag; posts = p.items; cursor = p.nextCursor;
      notice = feedPageNotice(p); loadState = "ready";
    } catch (e) { if (current()) { error = appErrorMessage(e); loadState = "error"; } }
  }
  async function loadFollowed() {
    try { followedTags = await lib.followedHashtags(); followedError = ""; }
    catch (e) { followedError = appErrorMessage(e); } finally { followedReady = true; }
  }
  async function more() {
    if (!cursor || busy) return;
    const current = requests.capture(); busy = true; actionError = "";
    try {
      const p = await lib.hashtag(tag, ranking, cursor);
      if (!current()) return;
      const seen = new Set(posts.map((x) => x.id));
      posts = [...posts, ...p.items.filter((x) => !seen.has(x.id))];
      cursor = p.nextCursor; notice = feedPageNotice(p);
    } catch (e) { if (current()) actionError = appErrorMessage(e); }
    finally { busy = false; }
  }
  async function toggleFollow() {
    if (!meta || busy) return; busy = true; actionError = "";
    try {
      const r = await lib.followHashtag(meta.tag, !meta.followed);
      meta = { ...meta, followed: r.followed, followerCount: r.followerCount };
      await loadFollowed();
    } catch (e) { actionError = appErrorMessage(e); }
    finally { busy = false; }
  }
  onMount(() => { void load(); void loadFollowed(); });
</script>

<div class="v3-surface">
  <header class="v3-head">
    <p class="eyebrow">Hashtag</p>
    <h2>#{meta?.tag ?? tag}</h2>
    {#if meta}
      <p>{meta.postCount} public post{meta.postCount === 1 ? "" : "s"} · {meta.followerCount} follower{meta.followerCount === 1 ? "" : "s"}</p>
      <p><button class="button {meta.followed ? 'secondary' : 'primary'} small" disabled={busy} onclick={toggleFollow}>{meta.followed ? "Following" : "Follow hashtag"}</button></p>
      {#if meta.relatedTags.length}
        <p class="chip-row">
          {#each meta.relatedTags as related (related.tag)}
            <button class="button secondary small" onclick={() => go("hashtag", { tag: related.tag })}>#{related.tag} · {related.uses}</button>
          {/each}
        </p>
      {/if}
    {/if}
  </header>
  <div class="v3-toolbar">
    <span>Timeline</span>
    <span class="chip-row">
      <button class="button secondary small" aria-pressed={ranking === "chrono"} onclick={() => load("chrono")}>Latest</button>
      <button class="button secondary small" aria-pressed={ranking === "ranking-v1"} onclick={() => load("ranking-v1")}>Ranked</button>
    </span>
  </div>
  {#if actionError}<p class="inline-error padded" role="alert">{actionError}</p>{/if}
  {#if loadState === "loading"}<SectionState kind="loading" rows={4} />
  {:else if loadState === "error"}<SectionState kind="error" title="This hashtag did not load" message={error} retry={() => load()} />
  {:else if !posts.length}
    <SectionState kind="empty" title="No public posts yet" message={notice || "Nobody has used this hashtag in a public post that you can see."} />
  {:else}
    {#if notice}<p class="hub-note padded">{notice}</p>{/if}
    {#each posts as post (post.id)}
      <PostRow {post} {api} {myHandle} {onIdentity} onOpen={onPost} />
    {/each}
    {#if cursor}<p class="load-more"><button class="button secondary" disabled={busy} onclick={more}>Load more posts</button></p>{/if}
  {/if}
  <section aria-label="Hashtags you follow">
    <h3 class="section-title">Hashtags you follow</h3>
    {#if followedError}<p class="inline-error padded" role="alert">Followed hashtags did not load: {followedError}</p>
    {:else if followedTags.length}
      <p class="chip-row padded-row">
        {#each followedTags as followed (followed.tag)}
          <button class="button secondary small" onclick={() => go("hashtag", { tag: followed.tag })}>#{followed.tag}</button>
        {/each}
      </p>
    {:else if !followedReady}<SectionState kind="loading" rows={1} />
    {:else}<p class="hub-note padded">You do not follow any hashtags yet.</p>{/if}
  </section>
</div>
