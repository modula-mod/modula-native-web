<script lang="ts">
  // Quests, the wardrobe shelf and saved outfits — reads only (fd79f336
  // domains/moliboo-game/service.ts). Claiming, equipping, skills and
  // activities are character-scoped app systems and get no button here;
  // a premium piece never becomes a price, and an item's palette is shown
  // as its own colours, never as invented artwork. Each read fails alone:
  // a failed section is never an empty one.
  import { onMount } from "svelte";
  import SectionState from "../../SectionState.svelte";
  import { appErrorMessage, longDate } from "../../api";
  import { createRequestSequencer } from "../../requests";
  import {
    inventoryStatusLabel,
    questPercent,
    rewardLabel,
    type Inventory,
    type MolibooApi,
    type Quests,
    type SavedOutfit,
  } from "./moliboo-api";

  let { api }: { api: MolibooApi } = $props();

  const sequencer = createRequestSequencer();
  let loading = $state(true);
  let quests = $state<Quests | null>(null);
  let questsError = $state("");
  let inventory = $state<Inventory | null>(null);
  let inventoryError = $state("");
  let outfits = $state<SavedOutfit[] | null>(null);
  let outfitsError = $state("");
  let filter = $state<"all" | "yours" | "earnable">("all");
  let query = $state("");
  let shown = $state(24);

  const questTitles = $derived(new Map((quests?.quests ?? []).map((q) => [q.questId, q.title])));
  const itemNames = $derived(
    new Map((inventory?.entries ?? []).map((e) => [e.item.itemId, e.item.name])),
  );
  const entries = $derived(
    (inventory?.entries ?? []).filter((e) => {
      if (filter === "yours" && e.status !== "owned" && e.status !== "free") return false;
      if (filter === "earnable" && e.status !== "earnable_locked") return false;
      const q = query.trim().toLowerCase();
      return !q || `${e.item.name} ${e.item.slot} ${e.item.family ?? ""}`.toLowerCase().includes(q);
    }),
  );

  const words = (value: string) =>
    value.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

  async function load() {
    const isCurrent = sequencer.begin();
    loading = true;
    questsError = inventoryError = outfitsError = "";
    const [q, i, o] = await Promise.allSettled([api.quests(), api.inventory(), api.savedOutfits()]);
    if (!isCurrent()) return;
    if (q.status === "fulfilled") quests = q.value;
    else questsError = appErrorMessage(q.reason);
    if (i.status === "fulfilled") inventory = i.value;
    else inventoryError = appErrorMessage(i.reason);
    if (o.status === "fulfilled") outfits = o.value.outfits;
    else outfitsError = appErrorMessage(o.reason);
    loading = false;
  }

  onMount(() => void load());
</script>

{#if loading}
  <SectionState kind="loading" rows={3} />
{:else}
  <section class="block" aria-label="Quests">
    <h3>Quests</h3>
    {#if questsError}
      <SectionState kind="error" title="Quests did not load" message={questsError} retry={() => void load()} />
    {:else if !quests?.quests.length}
      <SectionState kind="empty" title="No quests right now" message="The server sent an empty quest list — nothing is being hidden here." />
    {:else}
      <p class="note">
        These bars move in the app's game systems; the care above is your bond, and does not move
        them.{#if quests.rules.rewardsDisclosed} Rewards are stated up front.{/if}
        {#if !quests.rules.streaksRequired && !quests.rules.missedDaysPenalty}
          No streak is required, and a missed day is never penalised.
        {/if}
        Claiming a finished quest happens in the app.
      </p>
      <ul class="quests">
        {#each quests.quests as quest (quest.questId)}
          <li>
            <div class="quest-head">
              <strong>{quest.title}</strong>
              <span class="chip quiet">{words(quest.kind)}</span>
              {#if quest.claimed}
                <span class="chip yours">Claimed</span>
              {:else if quest.completed || (quest.target > 0 && quest.progress >= quest.target)}
                <span class="chip lavender">Finished — claim in the app</span>
              {/if}
            </div>
            {#if quest.description}<p>{quest.description}</p>{/if}
            <div class="bar" role="img" aria-label="{quest.title}: {quest.progress} of {quest.target}">
              <span style="width:{questPercent(quest)}%"></span>
            </div>
            <p class="meta">
              {quest.progress} of {quest.target}
              {#if rewardLabel(quest.reward)} · {rewardLabel(quest.reward)}{/if}
              {#if quest.resetsAt} · new period {longDate(quest.resetsAt)}{/if}
            </p>
          </li>
        {/each}
      </ul>
    {/if}
  </section>

  <section class="block" aria-label="Wardrobe shelf">
    <h3>Wardrobe shelf</h3>
    {#if inventoryError}
      <SectionState kind="error" title="The shelf did not load" message={inventoryError} retry={() => void load()} />
    {:else if inventory}
      <p class="note">
        {inventory.counts.owned} yours · {inventory.counts.free} free for everyone ·
        {inventory.counts.locked} still to earn or unlock. Pieces carry their own colours, not
        web artwork, and dressing your Moliboo happens in the app.
      </p>
      <div class="controls">
        <div class="filters" role="group" aria-label="Shelf filter">
          {#each [["all", "Everything"], ["yours", "Yours and free"], ["earnable", "Earnable"]] as [id, label] (id)}
            <button
              class="filter"
              class:on={filter === id}
              type="button"
              aria-pressed={filter === id}
              onclick={() => { filter = id as typeof filter; shown = 24; }}
            >{label}</button>
          {/each}
        </div>
        <label class="search">
          <span class="visually-hidden">Search the shelf</span>
          <input type="search" placeholder="Search the shelf" bind:value={query} oninput={() => (shown = 24)} />
        </label>
      </div>
      {#if entries.length === 0}
        <SectionState kind="empty" title="Nothing on this part of the shelf" message="Try another filter or search — the counts above are the server's, for the whole shelf." />
      {:else}
        <ul class="shelf">
          {#each entries.slice(0, shown) as entry (entry.item.itemId)}
            <li>
              <span class="swatches" aria-hidden="true">
                {#each entry.item.palette.slice(0, 4) as colour, i (i)}
                  <span style="background:{colour}"></span>
                {/each}
              </span>
              <strong>{entry.item.name || "Unnamed piece"}</strong>
              <span class="meta">
                {words(entry.item.slot)}{entry.item.family ? ` · ${words(entry.item.family)}` : ""}
              </span>
              <span class="status">{inventoryStatusLabel(entry.status)}</span>
              {#if entry.status === "owned" && entry.acquiredAt}
                <span class="meta">Since {longDate(entry.acquiredAt)}</span>
              {:else if entry.unlockQuestId && questTitles.get(entry.unlockQuestId)}
                <span class="meta">From the quest “{questTitles.get(entry.unlockQuestId)}”</span>
              {/if}
            </li>
          {/each}
        </ul>
        {#if entries.length > shown}
          <button class="button secondary small" type="button" onclick={() => (shown += 24)}>
            Show more ({entries.length - shown} more)
          </button>
        {/if}
      {/if}
    {/if}
  </section>

  <section class="block" aria-label="Saved outfits">
    <h3>Saved outfits</h3>
    {#if outfitsError}
      <SectionState kind="error" title="Saved outfits did not load" message={outfitsError} retry={() => void load()} />
    {:else if !outfits?.length}
      <p class="note">No outfits saved yet. When you save one in the app, it will be listed here.</p>
    {:else}
      <ul class="outfits">
        {#each outfits as outfit (outfit.outfitId)}
          <li>
            <strong>{outfit.name}</strong>
            <span class="meta">
              {outfit.itemIds.map((id) => itemNames.get(id)).filter(Boolean).join(", ") ||
                `${outfit.itemIds.length} ${outfit.itemIds.length === 1 ? "piece" : "pieces"}`}
              · updated {longDate(outfit.updatedAt)}
            </span>
          </li>
        {/each}
      </ul>
      <p class="note">Wearing an outfit happens in the app; the web will not dress a Moliboo it cannot render.</p>
    {/if}
  </section>
{/if}

<style>
  .block { display: grid; gap: 14px; }
  .block h3 { margin: 0; font-size: 1.25rem; letter-spacing: -0.02em; }
  .note { margin: 0; color: var(--text-3); font-size: 0.9rem; }
  .meta { margin: 0; color: var(--text-3); font-size: 0.86rem; }
  .quests, .shelf, .outfits { list-style: none; margin: 0; padding: 0; }
  .quests { display: grid; gap: 10px; }
  .quests li {
    display: grid; gap: 7px; padding: 16px;
    border: 1px solid var(--separator); border-radius: var(--radius-card); background: var(--surface);
  }
  .quests p { margin: 0; color: var(--text-2); }
  .quest-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .bar { height: 8px; border-radius: 999px; background: var(--elevated); overflow: hidden; }
  .bar span { display: block; height: 100%; border-radius: inherit; background: linear-gradient(90deg, var(--accent), var(--lavender-deep)); }
  .controls { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
  .filters { display: flex; flex-wrap: wrap; gap: 6px; }
  .filter {
    min-height: var(--target); padding: 0 15px; border: 1px solid var(--separator);
    border-radius: 999px; background: var(--surface); color: var(--text-1);
  }
  .filter.on { background: var(--tint); border-color: var(--accent); font-weight: 650; }
  .search { flex: 1 1 180px; }
  .search input {
    width: 100%; min-height: var(--target); padding: 0 14px; color: var(--text-1);
    border: 1px solid var(--separator); border-radius: 999px; background: var(--surface);
  }
  .visually-hidden {
    position: absolute; width: 1px; height: 1px; overflow: hidden;
    clip-path: inset(50%); white-space: nowrap;
  }
  /* Native inventory geometry, text-true: small tiles, the piece's own
     palette where its icon would be, never invented artwork. */
  .shelf { display: grid; grid-template-columns: repeat(auto-fill, minmax(132px, 1fr)); gap: 10px; }
  .shelf li {
    display: grid; gap: 4px; align-content: start; padding: 13px;
    border: 1px solid var(--separator); border-radius: var(--radius-card); background: var(--surface);
  }
  .swatches {
    display: flex; align-items: center; gap: 5px; min-height: 52px; margin-block-end: 6px;
    padding-inline: 12px; border-radius: var(--radius-tile); background: var(--canvas);
  }
  .swatches span { width: 19px; height: 19px; border-radius: 999px; border: 1px solid var(--separator); }
  .status { font-size: 0.86rem; font-weight: 650; color: var(--accent-strong); }
  .outfits { display: grid; gap: 10px; }
  .outfits li {
    display: grid; gap: 3px; padding: 15px 16px;
    border: 1px solid var(--separator); border-radius: 20px; background: var(--surface);
  }
</style>
