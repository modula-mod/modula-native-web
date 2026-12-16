<script lang="ts">
  // The acting identity's saved collections, inside the one Saved shelf:
  // the real list, the real posts in a collection, an honest row for a
  // post that is no longer available, and making a collection. Renaming,
  // deleting and adding or removing posts are not offered here, so no
  // door pretends they are. Saved modules and records live in a
  // different, account-scoped store and are never merged into this list.
  import { onMount, tick } from "svelte";
  import { appErrorMessage, newIdempotencyKey } from "../../api";
  import { createRequestSequencer } from "../../requests";
  import PostRow from "../../PostRow.svelte";
  import SectionState from "../../SectionState.svelte";
  import type { SurfaceProps } from "../contract";
  import {
    collectionName, createCollectionErrorMessage, createCollectionsApi,
    type SavedCollection, type SavedCollectionItem,
  } from "./collections";

  let { surface, onRemoved, onOpenChange }: {
    surface: SurfaceProps;
    onRemoved: (id: string) => void;
    onOpenChange: (open: boolean) => void;
  } = $props();

  const api = $derived(createCollectionsApi(surface.session));
  const listRequests = createRequestSequencer();
  const itemRequests = createRequestSequencer();
  const writeRequests = createRequestSequencer();

  type State = "loading" | "error" | "ready";
  let listState = $state<State>("loading");
  let listError = $state("");
  let collections = $state<SavedCollection[]>([]);
  let listCursor = $state<string | null>(null);
  let listMoreBusy = $state(false);
  let listMoreError = $state("");

  let selected = $state<SavedCollection | null>(null);
  let itemState = $state<State>("loading");
  let itemError = $state("");
  let items = $state<SavedCollectionItem[]>([]);
  let itemCursor = $state<string | null>(null);
  let itemMoreBusy = $state(false);
  let itemMoreError = $state("");
  let heading = $state<HTMLElement | null>(null);
  let createOpen = $state(false);
  let newName = $state("");
  let createBusy = $state(false);
  let nameInput = $state<HTMLInputElement | null>(null);
  let createError = $state("");
  // One idempotency key per name: a retry after a lost answer replays the
  // same make (200, the original collection), while a changed name mints
  // a fresh key, because the same key with a different name is a 409.
  let createKey = "";
  let createKeyName = "";

  const count = (n: number) =>
    n === 1 ? "1 saved post" : `${n.toLocaleString("en-GB")} saved posts`;

  // Pages are ordered by updatedAt, so a write elsewhere can shift a row
  // across a page boundary. Never show the same collection or item twice.
  const appended = <T extends { id: string }>(held: T[], next: T[]): T[] => {
    const seen = new Set(held.map((entry) => entry.id));
    return [...held, ...next.filter((entry) => !seen.has(entry.id))];
  };

  async function loadList() {
    const isCurrent = listRequests.begin();
    listState = "loading"; listError = ""; listMoreError = ""; listMoreBusy = false;
    try {
      const page = await api.list();
      if (!isCurrent()) return;
      collections = page.items; listCursor = page.nextCursor; listState = "ready";
    } catch (e) {
      if (!isCurrent()) return;
      listError = appErrorMessage(e); listState = "error";
    }
  }

  async function moreList() {
    if (!listCursor || listMoreBusy) return;
    const isCurrent = listRequests.capture();
    const cursor = listCursor;
    listMoreBusy = true; listMoreError = "";
    try {
      const page = await api.list(cursor);
      if (!isCurrent()) return;
      collections = appended(collections, page.items);
      listCursor = page.nextCursor;
    } catch (e) {
      if (isCurrent()) listMoreError = appErrorMessage(e);
    } finally {
      if (isCurrent()) listMoreBusy = false;
    }
  }

  // A fresh load also clears the load-more busy flag: going back stales
  // a slow load-more, whose finally then rightly leaves the flag alone,
  // so without this reset Load more would stay disabled for good.
  async function loadItems(collection: SavedCollection) {
    const isCurrent = itemRequests.begin();
    itemState = "loading"; itemError = ""; itemMoreError = ""; itemMoreBusy = false;
    items = []; itemCursor = null;
    try {
      const page = await api.items(collection.id);
      if (!isCurrent()) return;
      items = page.items; itemCursor = page.nextCursor; itemState = "ready";
    } catch (e) {
      if (!isCurrent()) return;
      itemError = appErrorMessage(e); itemState = "error";
    }
  }

  async function moreItems() {
    if (!selected || !itemCursor || itemMoreBusy) return;
    const isCurrent = itemRequests.capture();
    const collection = selected;
    const cursor = itemCursor;
    itemMoreBusy = true; itemMoreError = "";
    try {
      const page = await api.items(collection.id, cursor);
      if (!isCurrent()) return;
      items = appended(items, page.items);
      itemCursor = page.nextCursor;
    } catch (e) {
      if (isCurrent()) itemMoreError = appErrorMessage(e);
    } finally {
      if (isCurrent()) itemMoreBusy = false;
    }
  }

  async function open(collection: SavedCollection) {
    selected = collection;
    onOpenChange(true);
    void loadItems(collection);
    await tick();
    heading?.focus({ preventScroll: true });
  }

  async function back() {
    itemRequests.begin(); // a slow collection read must not land on the list
    selected = null;
    onOpenChange(false);
    await tick();
    heading?.focus({ preventScroll: true });
  }

  function removed(postId: string) {
    // Deleting your own post does not delete the collection item: the
    // server keeps counting it and answers it unavailable, so this row
    // says exactly that instead of quietly shrinking the collection.
    items = items.map((item) =>
      item.postId === postId ? { ...item, available: false, post: null } : item);
    onRemoved(postId);
  }

  async function toggleCreate() {
    createOpen = !createOpen;
    createError = "";
    if (!createOpen) return;
    await tick();
    nameInput?.focus();
  }

  async function create(event: SubmitEvent) {
    event.preventDefault();
    if (createBusy) return;
    let name: string;
    try { name = collectionName(newName); }
    catch (e) {
      // Refused out loud, form open, nothing sent: an over-long
      // normalised name is never quietly shortened into a different one.
      createError = createCollectionErrorMessage(e);
      nameInput?.focus();
      return;
    }
    if (!createKey || createKeyName !== name) {
      // The shared fallback, not a direct randomUUID call outside
      // the try: a context without it still mints a key.
      createKey = newIdempotencyKey(); createKeyName = name;
    }
    const isCurrent = writeRequests.begin();
    createBusy = true; createError = "";
    try {
      await api.create(name, createKey);
      if (!isCurrent()) return;
      createKey = ""; createKeyName = ""; newName = ""; createOpen = false;
      // Page 1 again, never a stitched cursor: the list is ordered by
      // updatedAt, so the new collection belongs where the server puts
      // it. If that read fails the list says so, never an empty list.
      await loadList();
      // Success replaced the form, so focus would be lost to the body;
      // put it on the list heading, unless a collection is open over it.
      if (isCurrent() && !selected) heading?.focus({ preventScroll: true });
    } catch (e) {
      // No automatic retry: a 429 stops here, a duplicate name keeps the
      // form open with the server's words.
      if (isCurrent()) createError = createCollectionErrorMessage(e);
    } finally {
      if (isCurrent()) createBusy = false;
    }
  }

  onMount(() => {
    onOpenChange(false);
    void loadList();
    return () => { listRequests.begin(); itemRequests.begin(); writeRequests.begin(); };
  });
</script>

<section aria-label="Saved collections">
  {#if selected}
    <p class="padded-row">
      <button class="button secondary" type="button" onclick={back}>‹ Collections</button>
    </p>
    <h3 class="section-title name" tabindex="-1" bind:this={heading}>
      <bdi>{selected.name}</bdi>
    </h3>
    <p class="padded-row quiet">
      {count(selected.itemCount)}, including any no longer available.
    </p>
    {#if itemState === "loading"}
      <SectionState kind="loading" rows={2} loadingLabel="Loading this collection" />
    {:else if itemState === "error"}
      <SectionState
        kind="error" title="This collection did not load" message={itemError}
        retry={() => selected && loadItems(selected)}
      />
    {:else if items.length === 0}
      <SectionState
        kind="empty" title="Nothing in this collection yet"
        message="The server returned no saved posts for this collection."
      />
    {:else}
      {#each items as item (item.id)}
        {#if item.available && item.post}
          <PostRow
            post={item.post} api={surface.api} myHandle={surface.myHandle}
            onIdentity={surface.onIdentity} onOpen={surface.onPost}
            onRemoved={removed}
          />
        {:else}
          <p class="unavailable" role="status">
            <strong>A saved post is no longer available.</strong>
            <span>It may have been deleted, unsaved, or made private. The collection still counts it.</span>
          </p>
        {/if}
      {/each}
      {#if itemMoreError}<p class="inline-error padded" role="alert">{itemMoreError}</p>{/if}
      {#if itemCursor}
        <p class="load-more">
          <button class="button secondary" type="button" disabled={itemMoreBusy} onclick={moreItems}>
            {itemMoreBusy ? "Loading…" : "Load more"}
          </button>
        </p>
      {/if}
    {/if}
  {:else}
    <h3 class="section-title" tabindex="-1" bind:this={heading}>Collections</h3>
    {#if listState === "loading"}
      <SectionState kind="loading" rows={2} loadingLabel="Loading your collections" />
    {:else if listState === "error"}
      <SectionState
        kind="error" title="Your collections did not load" message={listError}
        retry={loadList}
      />
    {:else}
      <p class="padded-row">
        <button
          class="button secondary" type="button" aria-expanded={createOpen}
          aria-controls="collection-create-form"
          disabled={createBusy} onclick={toggleCreate}
        >{createOpen ? "Close" : "New collection"}</button>
      </p>
      {#if createOpen}
        <form id="collection-create-form" class="padded-row" onsubmit={create}>
          <div class="field">
            <label for="collection-name">Collection name</label>
            <!-- No raw maxlength: the 120 limit is on the normalised
                 name, and collectionName refuses an over-long one with
                 the error below instead of the browser silently
                 shortening what was typed or pasted. -->
            <input
              id="collection-name" autocomplete="off"
              bind:value={newName} bind:this={nameInput} disabled={createBusy}
              aria-invalid={createError ? "true" : undefined}
              aria-describedby={createError ? "collection-name-error" : undefined}
            />
          </div>
          {#if createError}<p id="collection-name-error" class="inline-error" role="alert">{createError}</p>{/if}
          <p class="form-row">
            <button class="button secondary" type="submit" disabled={createBusy}>
              {createBusy ? "Making…" : "Make collection"}
            </button>
          </p>
        </form>
      {/if}
      {#if collections.length === 0}
        <SectionState
          kind="empty" title="No collections yet"
          message="Collections you make for this identity will live here."
        />
      {:else}
      {#each collections as collection (collection.id)}
        <button
          class="activity-row" type="button" onclick={() => open(collection)}
          aria-label="Open collection {collection.name}, {count(collection.itemCount)}"
        >
          <span class="activity-copy name">
            <strong><bdi>{collection.name}</bdi></strong>
            <small>{count(collection.itemCount)}</small>
          </span>
          <span aria-hidden="true">›</span>
        </button>
      {/each}
      {#if listMoreError}<p class="inline-error padded" role="alert">{listMoreError}</p>{/if}
      {#if listCursor}
        <p class="load-more">
          <button class="button secondary" type="button" disabled={listMoreBusy} onclick={moreList}>
            {listMoreBusy ? "Loading…" : "Load more collections"}
          </button>
        </p>
      {/if}
      {/if}
    {/if}
  {/if}
</section>

<style>
  /* Collection names can be one unbroken 120-character word. */
  .name { overflow-wrap: anywhere; }
  .quiet { color: var(--text-2); font-size: 0.875rem; }
  .unavailable {
    display: grid; gap: 2px; min-block-size: 44px; align-content: center;
    padding: 16px 18px; border-bottom: 1px solid var(--separator); color: var(--text-2);
  }
  .unavailable strong { color: var(--text-1); }
</style>
