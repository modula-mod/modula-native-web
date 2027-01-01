<script lang="ts">
  // Viewer for the existing stories rail. The rail is the only real data
  // source on the web today: it returns who posted, the ring state and how
  // many items each story has — but no playable media URL. So this viewer
  // steps through the rail's real entries with close / next / previous, and
  // the media area degrades to the shared SectionState empty/error state
  // instead of faking playback. No story creation, no replies.
  import SectionState from "./SectionState.svelte";
  import { storyRingLabel, type StoryRailEntry } from "./v3";

  let { entries, index, onclose, onnavigate }: {
    entries: StoryRailEntry[];
    index: number;
    onclose: () => void;
    onnavigate: (next: number) => void;
  } = $props();

  const clamped = $derived(
    entries.length ? Math.min(Math.max(index, 0), entries.length - 1) : 0,
  );
  const current = $derived(entries[clamped] ?? null);
  const canPrevious = $derived(clamped > 0);
  const canNext = $derived(clamped < entries.length - 1);

  function previous() { if (canPrevious) onnavigate(clamped - 1); }
  function next() { if (canNext) onnavigate(clamped + 1); }
  function onKey(event: KeyboardEvent) {
    if (event.key === "Escape") onclose();
    else if (event.key === "ArrowLeft") previous();
    else if (event.key === "ArrowRight") next();
  }
</script>

<svelte:window onkeydown={onKey} />

<section class="story-viewer" aria-label="Story viewer">
  <header class="story-viewer-head">
    <div>
      <strong>{current?.title ?? "Story"}</strong>
      <small>
        {current?.handle ? `@${current.handle} · ` : ""}{current ? storyRingLabel(current) : ""}
        {#if entries.length} · {clamped + 1} of {entries.length}{/if}
      </small>
    </div>
    <button class="button secondary small" onclick={onclose}>Close</button>
  </header>

  {#if entries.length > 1}
    <div class="story-viewer-segments" role="tablist" aria-label="Stories">
      {#each entries as entry, i (entry.id)}
        <button
          class="story-viewer-segment"
          class:on={i === clamped}
          role="tab"
          aria-selected={i === clamped}
          aria-label={`Story from ${entry.title}`}
          onclick={() => onnavigate(i)}
        ></button>
      {/each}
    </div>
  {/if}

  <div class="story-viewer-body">
    {#if !current}
      <SectionState kind="empty" title="No story to show" message="The rail returned no story here, so nothing is invented." />
    {:else if current.ringState === "failed"}
      <SectionState kind="error" title="This story failed to upload" message="The rail says this story did not finish uploading, so there is no media to play." />
    {:else if current.ringState === "uploading"}
      <SectionState kind="empty" title="This story is still uploading" message="The rail says this story has not finished uploading yet." />
    {:else if current.itemCount === 0}
      <SectionState kind="empty" title="No items in this story" message="The rail lists this story with no items, so there is nothing to play." />
    {:else}
      <SectionState
        kind="empty"
        title="Story media is not available on the web yet"
        message={`The stories rail gives modula the real story and its ${current.itemCount} ${current.itemCount === 1 ? "item" : "items"}, but no playable media for the web. Nothing is faked here — the media plays in the app until web playback is proven.`}
      />
    {/if}
  </div>

  <footer class="story-viewer-nav">
    <button class="button secondary small" disabled={!canPrevious} onclick={previous}>← Previous</button>
    <button class="button secondary small" disabled={!canNext} onclick={next}>Next →</button>
  </footer>
</section>

<style>
  .story-viewer {
    display: grid;
    gap: 12px;
    margin: 18px;
    padding: 18px;
    border: 1px solid var(--separator);
    border-radius: var(--radius-l);
    background: var(--surface);
    color: var(--text-1);
  }
  .story-viewer-head {
    display: flex;
    align-items: start;
    justify-content: space-between;
    gap: 12px;
  }
  .story-viewer-head small {
    display: block;
    color: var(--text-3);
  }
  .story-viewer-segments {
    display: flex;
    gap: 6px;
  }
  .story-viewer-segment {
    flex: 1;
    height: 4px;
    padding: 0;
    border: 0;
    border-radius: 2px;
    background: var(--separator);
    cursor: pointer;
  }
  .story-viewer-segment.on {
    background: var(--accent);
  }
  .story-viewer-nav {
    display: flex;
    justify-content: space-between;
    gap: 12px;
  }
</style>
