<script lang="ts">
  // One real post as a mosaic tile. The still loads only when the tile nears
  // the viewport (IntersectionObserver, then the authed blob loader — no
  // bearer in an <img src>, no token in a URL), so a 24-cell page costs the
  // images actually seen, not the whole page. Only a proven 403/404 removes
  // the tile (discover.ts mediaUnavailable); a transient or unknown failure
  // — network, 429, 5xx, an unrecovered 401, an invalid address, an external
  // image error — keeps the post as a named text tile in the same span, so
  // a media outage never deletes posts, reflows the mosaic or fakes an
  // empty, and never a broken-image mosaic either. Refresh retries it.
  // Video is a poster with a play mark that opens the post — no
  // autoplay, no player in the grid, nothing moving under reduced motion.
  // The surface's 429 pause holds stills too: no new media request starts
  // inside its window, and a still that itself answers 429 sets that same
  // pause. A tile held back stays observed, so only a later visibility
  // change (scrolling away and back) or a refresh may ask again — the
  // window ending by itself retries nothing.
  import { onMount } from "svelte";
  import { session } from "../../../session.svelte";
  import { resolveMedia } from "../../media";
  import { mediaUnavailable, type ExploreCell, type TileSpan } from "./discover";

  let { cell, span = "square", onPost, onUnavailable, rateUntil, onRateLimit }: {
    cell: ExploreCell;
    span?: TileSpan;
    onPost: (id: string) => void;
    onUnavailable: (id: string) => void;
    /** The surface's proven-429 pause; read at load time, never latched. */
    rateUntil: number;
    /** Every still failure, so a media 429 joins the surface pause. */
    onRateLimit: (e: unknown) => void;
  } = $props();

  let host = $state<HTMLButtonElement | null>(null);
  let src = $state<string | null>(null);
  let mediaFailed = $state(false);
  const author = $derived(cell.post.author);
  const excerpt = $derived(cell.post.text.trim().slice(0, 140));
  const failedNote = $derived(
    cell.mediaKind === "video" ? "Video poster did not load" : "Photo did not load",
  );
  const label = $derived(
    `Open ${cell.mediaKind === "video" ? "video post" : "post"} by ${author.displayName}` +
      (cell.altText ? `: ${cell.altText}` : excerpt ? `: ${excerpt}` : "") +
      (mediaFailed ? `. ${failedNote}` : ""),
  );

  onMount(() => {
    const url = cell.stillUrl;
    if (!url || !host) return;
    let alive = true;
    let revoke: (() => void) | null = null;
    // Returns whether a request started: inside the 429 window none does,
    // and the observer below keeps watching instead of disconnecting.
    const load = (): boolean => {
      if (Date.now() < rateUntil) return false;
      resolveMedia(url, (u) => session.authedBlob(u))
        .then((media) => {
          if (!alive) { media?.revoke(); return; }
          // Invalid or non-https address: no status is proven, post stays.
          if (!media) { mediaFailed = true; return; }
          src = media.src;
          revoke = media.revoke;
        })
        .catch((e) => {
          // Before the alive check, like a superseded read: the server
          // asked us to slow down, whichever tile heard it. Only a proven
          // 429 pauses; the surface decides that, not the tile.
          onRateLimit(e);
          if (!alive) return;
          if (mediaUnavailable(e)) onUnavailable(cell.id);
          else mediaFailed = true;
        });
      return true;
    };
    if (typeof IntersectionObserver === "undefined") load();
    const io = typeof IntersectionObserver === "undefined" ? null
      : new IntersectionObserver((entries) => {
          if (entries.some((e) => e.isIntersecting) && load()) io?.disconnect();
        }, { rootMargin: "420px" });
    io?.observe(host);
    return () => { alive = false; io?.disconnect(); revoke?.(); };
  });
</script>

<button
  type="button"
  class="tile {span}"
  class:text-tile={!cell.stillUrl || mediaFailed}
  bind:this={host}
  aria-label={label}
  style={cell.colour ? `--tile-colour:${cell.colour}` : undefined}
  onclick={() => onPost(cell.id)}
>
  {#if cell.stillUrl && !mediaFailed}
    {#if src}
      <!-- An external still has no proven status on error, so it becomes
           the named text tile too, never a broken image or a dropped post. -->
      <img {src} alt="" loading="lazy" decoding="async" onerror={() => (mediaFailed = true)} />
    {/if}
  {:else}
    {#if mediaFailed}<span class="tile-note">{failedNote}</span>{/if}
    <span class="tile-words" class:short={mediaFailed} dir="auto">{excerpt || cell.altText || "A post on modula"}</span>
  {/if}
  {#if cell.mediaKind === "video"}
    <span class="play" aria-hidden="true">
      <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15l13-7.5Z" /></svg>
    </span>
  {/if}
  <span class="tile-by" class:on-media={!!cell.stillUrl && !mediaFailed}>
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
  /* text-1, not text-2: the server tile colour is any six-digit hex, so
     at the gradient start (26% of it in surface) text-2 falls to 3.51:1
     (dim, white colour). text-1 passes every theme and extreme, worst
     5.18:1 in that same case. */
  .tile-note {
    display: block; padding: 10px 12px 0;
    font-size: 0.78rem; line-height: 1.25; font-weight: 650; color: var(--text-1);
  }
  /* Two lines only, no bottom padding (it reveals the clamped line):
     the note plus a square tile must clear the byline. */
  .tile-words.short {
    -webkit-line-clamp: 2; line-clamp: 2; padding: 4px 12px 0; font-size: 0.88rem; line-height: 1.3;
  }
  .text-tile {
    /* A button centres its content; text tiles read from the top and must
       clear the absolute byline. */
    display: flex; flex-direction: column; justify-content: flex-start;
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
     text is never left to whatever the photo happens to be. The fade is
     finished at 28px and the text band starts at 32px, so a 0.62 plateau
     sits behind the whole band, glyphs and likes alike: over a white
     still that is 6.20:1 for the byline and 5.03:1 for the 0.85-opacity
     likes. A scrim reaching 0.62 only at the bottom edge left the text
     itself on roughly 0.26-0.50. */
  .tile-by.on-media {
    color: var(--white); padding-top: 32px;
    background: linear-gradient(transparent, rgb(0 0 0 / 0.62) 28px);
  }
  .tile-likes { flex: none; font-weight: 550; opacity: 0.85; font-variant-numeric: tabular-nums; }
  @media (max-width: 560px) { .tile.square .tile-likes, .tile.tall .tile-likes { display: none; } }
  @media (prefers-reduced-motion: reduce) {
    .tile img { animation: none; transition: none; }
    .tile:hover img { transform: none; }
  }
  :global(:root[data-reduce-motion]) .tile img { animation: none; transition: none; }
  :global(:root[data-reduce-motion]) .tile:hover img { transform: none; }
  /* The play mark's blur is decoration; without it, or under reduced
     transparency (OS query and the in-app setting alike), it sits on a
     solid disc instead of whatever the poster happens to be. */
  @media (prefers-reduced-transparency: reduce) {
    .play { background: var(--black); -webkit-backdrop-filter: none; backdrop-filter: none; }
  }
  :global(:root[data-reduce-transparency]) .play {
    background: var(--black); -webkit-backdrop-filter: none; backdrop-filter: none;
  }
  @supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
    .play { background: rgb(0 0 0 / 0.78); }
  }
  @media (forced-colors: active) {
    .tile { border: 1px solid GrayText; }
    .tile-by.on-media { background: Canvas; color: CanvasText; }
  }
</style>
