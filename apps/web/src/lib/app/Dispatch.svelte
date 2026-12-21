<script lang="ts">
  // B1-owned forever: the lazy switch from a registry dispatch view to its
  // builder's entry component. A slice replaces its own entry wholesale and
  // never edits this file, Shell.svelte, or registry.ts. If a slice is cut,
  // B1 removes its registry entry, its line here, and its stub together.
  //
  // Existing Shell and Surfaces views do not come through here, so the
  // scaffold cannot regress a surface that already works.
  import type { Component } from "svelte";
  import SectionState from "./SectionState.svelte";
  import type { SurfaceProps } from "./domains/contract";
  import type { ViewId } from "./registry";

  let { view, ...surface }: SurfaceProps & { view: ViewId } = $props();

  type Entry = () => Promise<{ default: Component<SurfaceProps> }>;

  const ENTRIES: Partial<Record<ViewId, Entry>> = {
    post: () => import("./domains/post/PostDetail.svelte"),
    compose: () => import("./domains/compose/Compose.svelte"),
    chats: () => import("./domains/chats/Chats.svelte"),
    "in-mail": () => import("./domains/inmail/InMail.svelte"),
    hashtag: () => import("./domains/library/Hashtag.svelte"),
    goals: () => import("./domains/library/Goals.svelte"),
    reports: () => import("./domains/library/MyReports.svelte"),
  };

  const load = $derived(ENTRIES[view]);
</script>

{#if !load}
  <SectionState
    kind="error"
    title="This surface is not in this build"
    message="Nothing here pretends to work. Open another part of modula from navigation."
  />
{:else}
  {#key `${view}/${JSON.stringify(surface.params)}`}
    {#await load()}
      <SectionState kind="loading" rows={4} />
    {:then module}
      {@const Entry = module.default}
      <Entry {...surface} />
    {:catch}
      <SectionState
        kind="error"
        title="This surface did not load"
        message="Reloading signs you out for now, so try opening it again from navigation."
      />
    {/await}
  {/key}
{/if}
