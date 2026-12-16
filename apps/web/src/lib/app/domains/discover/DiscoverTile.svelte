<script lang="ts">
  // One real post as a mosaic tile. The still loads only when the tile nears
  // the viewport (IntersectionObserver, then the authed blob loader — no
  // bearer in an <img src>, no token in a URL), so a 24-cell page costs the
  // images actually seen, not the whole page. A tile whose media is refused
  // (403/404 per tile) removes itself: never a broken-image mosaic. Video is
  // a poster with a play mark that opens the post — no autoplay, no player
  // in the grid, nothing moving under reduced motion.
  import { onMount } from "svelte";
  import { session } from "../../../session.svelte";
  import { resolveMedia } from "../../media";
  import type { ExploreCell, TileSpan } from "./discover";

  let { cell, span = "square", onPost, onUnavailable }: {
    cell: ExploreCell;
    span?: TileSpan;
    onPost: (id: string) => void;
    onUnavailable: (id: string) => void;
  } = $props();

  let host = $state<HTMLButtonElement | null>(null);
  let src = $state<string | null>(null);
  const author = $derived(cell.post.author);
  const excerpt = $derived(cell.post.text.trim().slice(0, 140));
  const label = $derived(
    `Open ${cell.mediaKind === "video" ? "video post" : "post"} by ${author.displayName}` +
      (cell.altText ? `: ${cell.altText}` : excerpt ? `: ${excerpt}` : ""),
  );

  onMount(() => {
    const url = cell.stillUrl;
    if (!url || !host) return;
    let alive = true;
    let revoke: (() => void) | null = null;
    const load = () => {
      resolveMedia(url, (u) => session.authedBlob(u))
        .then((media) => {
          if (!alive) { media?.revoke(); return; }
          if (!media) { onUnavailable(cell.id); return; }
          src = media.src;
          revoke = media.revoke;
        })
        .catch(() => { if (alive) onUnavailable(cell.id); });
    };
    if (typeof IntersectionObserver === "undefined") load();
    const io = typeof IntersectionObserver === "undefined" ? null
      : new IntersectionObserver((entries) => {
          if (entries.some((e) => e.isIntersecting)) { io?.disconnect(); load(); }
        }, { rootMargin: "420px" });
    io?.observe(host);
    return () => { alive = false; io?.disconnect(); revoke?.(); };
  });
</script>

<button
  type="button"
  class="tile {span}"
  class:text-tile={!cell.stillUrl}
  bind:this={host}
  aria-label={label}
  style={cell.colour ? `--tile-colour:${cell.colour}` : undefined}
  onclick={() => onPost(cell.id)}
>
  {#if cell.stillUrl}
    {#if src}<img {src} alt="" loading="lazy" decoding="async" />{/if}
  {:else}
    <span class="tile-words" dir="auto">{excerpt || "A post on modula"}</span>
  {/if}
  {#if cell.mediaKind === "video"}
    <span class="play" aria-hidden="true">
      <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15l13-7.5Z" /></svg>
    </span>
  {/if}
  <span class="tile-by" class:on-media={!!cell.stillUrl}>
    <bdi>@{author.handle || author.displayName}</bdi>
    {#if cell.post.likeCount > 0}<span class="tile-likes">{cell.post.likeCount.toLocaleString("en-GB")} likes</span>{/if}
  </span>
</button>

<style>
  .tile {
    position: relative; display: block; width: 100%; height: 100%;
    min-height: var(--target); padding: 0; overflow: hidden;
    border: 0; border-radius: var(--radius-tile); text-align: start;
    background: color-mix(in srgb, var(--tile-colour, var(--accent)) 22%, var(--elevated));
    color: var(--text-1); isolation: isolate;
  }
  .tile.feature { grid-column: span 2; grid-row: span 2; }
  .tile.tall { grid-row: span 2; }
  .tile.wide { grid-column: span 2; }
  .tile img {
    position: absolute; inset: 0; width: 100%; height: 100%;
    object-fit: cover; animation: tile-in var(--motion-calm) var(--ease-calm);
  }
  .tile:hover img { transform: scale(1.03); }
  .tile img { transition: transform var(--motion-standard) var(--ease); }
  @keyframes tile-in { from { opacity: 0; } }
  .tile-words {
    display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 5;
    line-clamp: 5; overflow: hidden; padding: 14px 14px 38px;
    font-size: 0.95rem; line-height: 1.4; font-weight: 560;
    overflow-wrap: anywhere;
  }
  .text-tile {
    background: linear-gradient(150deg,
      color-mix(in srgb, var(--tile-colour, var(--accent)) 26%, var(--surface)),
      var(--surface));
    box-shadow: inset 0 0 0 1px var(--separator);
  }
  .play {
    position: absolute; top: 9px; inset-inline-end: 9px; z-index: 1;
    display: grid; place-items: center; width: 28px; height: 28px;
    border-radius: 999px; color: var(--white);
    background: rgb(0 0 0 / 0.52);
    -webkit-backdrop-filter: blur(8px); backdrop-filter: blur(8px);
  }
  .tile-by {
    position: absolute; inset-inline: 0; bottom: 0; z-index: 1;
    display: flex; align-items: baseline; gap: 8px; min-width: 0;
    padding: 20px 12px 9px; font-size: 0.8rem; font-weight: 650;
  }
  .tile-by bdi { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  /* Over imagery the byline sits on its own scrim, in every theme — white
     text is never left to whatever the photo happens to be. */
  .tile-by.on-media {
    color: var(--white);
    background: linear-gradient(transparent, rgb(0 0 0 / 0.62));
  }
  .tile-likes { flex: none; font-weight: 550; opacity: 0.85; font-variant-numeric: tabular-nums; }
  @media (max-width: 560px) { .tile.square .tile-likes, .tile.tall .tile-likes { display: none; } }
  @media (prefers-reduced-motion: reduce) {
    .tile img { animation: none; transition: none; }
    .tile:hover img { transform: none; }
  }
  :global(:root[data-reduce-motion]) .tile img { animation: none; transition: none; }
  :global(:root[data-reduce-motion]) .tile:hover img { transform: none; }
  @media (forced-colors: active) {
    .tile { border: 1px solid GrayText; }
    .tile-by.on-media { background: Canvas; color: CanvasText; }
  }
</style>
