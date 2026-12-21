<script lang="ts">
  // Your Moliboo, from their real Genesis DNA. The deployed API returns DNA
  // data and no artwork URL, so the stage shows their own colours as a living
  // abstract orb of aurora and rings, with no face or body, and says exactly
  // that — never a stock character dressed up
  // as yours, never a default name, and no pretend chat.
  import Icon from "./Icon.svelte";
  import SectionState from "./SectionState.svelte";
  import {
    appErrorMessage,
    longDate,
    type AppApi,
    type GenesisCompanion,
    type SessionLike,
  } from "./api";
  import { session as webSession } from "../session.svelte";
  import MolibooCare from "./domains/moliboo/MolibooCare.svelte";
  import MolibooShelf from "./domains/moliboo/MolibooShelf.svelte";
  import { createMolibooApi } from "./domains/moliboo/moliboo-api";

  let {
    api,
    session,
    companion,
    loadState,
    error,
    reload,
  }: {
    api: AppApi;
    /** Shell does not pass this yet (B12 owns no Shell edit); the web
     *  session singleton Shell itself uses is the same SessionLike. */
    session?: SessionLike;
    companion: GenesisCompanion | null;
    loadState: "loading" | "ready" | "error";
    error: string;
    reload: () => void;
  } = $props();

  const molibooApi = $derived(createMolibooApi(session ?? webSession));
  let name = $state("");
  let naming = $state(false);
  let nameError = $state("");

  function colour(value: string | undefined, fallback: string): string {
    return value && /^#[0-9a-fA-F]{3,8}$/.test(value.trim()) ? value.trim() : fallback;
  }

  const palette = $derived(companion?.dna?.appearance?.palette);
  const primary = $derived(colour(palette?.primary, "#C8BBF6"));
  const secondary = $derived(colour(palette?.secondary, "#369CAA"));
  const accent = $derived(colour(palette?.accent, "#8B78E6"));

  function trait(value: number | undefined): number {
    if (typeof value !== "number" || !Number.isFinite(value)) return 0;
    const scaled = value > 1 ? value / 100 : value;
    return Math.max(0, Math.min(1, scaled));
  }

  function words(value: string): string {
    return value.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  }

  async function submitName(event: SubmitEvent) {
    event.preventDefault();
    const chosen = name.trim();
    if (!chosen || naming) return;
    naming = true;
    nameError = "";
    try {
      await api.nameMoliboo(chosen);
      name = "";
      reload();
    } catch (e) {
      nameError = appErrorMessage(e);
    } finally {
      naming = false;
    }
  }
</script>

{#if loadState === "loading"}
  <SectionState kind="loading" rows={3} />
{:else if loadState === "error" || !companion}
  <SectionState kind="error" title="Your Moliboo did not load" message={error} retry={reload} />
{:else}
  <div class="moliboo">
    <section
      class="moliboo-stage"
      style="--dna-1:{primary};--dna-2:{secondary};--dna-3:{accent}"
      aria-label="Your Moliboo's colours"
    >
      <div class="moliboo-sky" aria-hidden="true">
        <span class="moliboo-halo"></span>
        <span class="moliboo-ring a"></span>
        <span class="moliboo-ring b"></span>
        <span class="moliboo-orb">
          <span class="moliboo-aurora a"></span>
          <span class="moliboo-aurora b"></span>
          <span class="moliboo-aurora c"></span>
          <span class="moliboo-sheen"></span>
        </span>
        <span class="moliboo-shadow"></span>
        <span class="moliboo-mote a"></span>
        <span class="moliboo-mote b"></span>
        <span class="moliboo-mote c"></span>
      </div>
      <p class="moliboo-colours">
        Their own colours{palette?.name ? ` — ${words(palette.name)}` : ""}. Their full
        artwork lives in the app; the web will not dress a stranger up as your Moliboo.
      </p>
    </section>

    <section class="moliboo-body">
      {#if companion.name}
        <p class="eyebrow">Your Moliboo</p>
        <h2>{companion.name}</h2>
        <p class="moliboo-lede">
          Born {longDate(companion.bornAt)}, and yours alone. A bonded Moliboo is never sold,
          and nobody else has this one.
        </p>
      {:else}
        <p class="eyebrow">Your Moliboo</p>
        <h2>They are waiting for a name</h2>
        <p class="moliboo-lede">
          Born {longDate(companion.bornAt)}, uniquely yours. The name is yours to give — choose
          it like it matters, because it does.
        </p>
        <form class="moliboo-name" onsubmit={submitName}>
          <div class="field">
            <label for="moliboo-name">Their name</label>
            <input id="moliboo-name" maxlength="80" placeholder="A name only they will carry" bind:value={name} />
          </div>
          <button class="button primary" type="submit" disabled={!name.trim() || naming}>
            {naming ? "Naming…" : "Give them their name"}
          </button>
          {#if nameError}<p class="inline-error" role="alert">{nameError}</p>{/if}
        </form>
      {/if}

      {#if companion.dna}
        <div class="moliboo-traits">
          {#each [["Curiosity", companion.dna.temperament?.curiosity], ["Energy", companion.dna.temperament?.energy], ["Sociability", companion.dna.temperament?.sociability]] as [label, value] (label)}
            <div class="trait">
              <span>{label}</span>
              <span class="trait-bar" role="img" aria-label="{label}: {Math.round(trait(value as number) * 100)} per cent">
                <span style="width:{Math.round(trait(value as number) * 100)}%"></span>
              </span>
            </div>
          {/each}
        </div>

        <div class="moliboo-facts">
          {#if companion.dna.personality}
            <p>
              <strong>Character</strong>
              <span>
                {[companion.dna.personality.humour, companion.dna.personality.patience, companion.dna.personality.communication]
                  .filter(Boolean)
                  .map(words)
                  .join(" · ")}
              </span>
            </p>
          {/if}
          {#if companion.dna.aptitudes?.length}
            <p>
              <strong>Loves</strong>
              <span class="chip-row">
                {#each companion.dna.aptitudes as aptitude (aptitude)}
                  <span class="chip lavender">{words(aptitude)}</span>
                {/each}
              </span>
            </p>
          {/if}
          {#if companion.dna.lineage?.family}
            <p><strong>Family</strong><span>{words(companion.dna.lineage.family)}</span></p>
          {/if}
        </div>
      {/if}

      {#if companion.certificate}
        <section class="certificate" aria-label="Birth certificate">
          <span class="certificate-seal" aria-hidden="true"><Icon name="moliboo" size={22} /></span>
          <div>
            <h3>Birth certificate</h3>
            <p>
              {companion.certificate.registryId} · issued {longDate(companion.certificate.issuedAt)}
              {#if companion.certificate.signatureState === "signed"} · signed{/if}
            </p>
            <p class="certificate-note">
              One Moliboo, one certificate, one person. Their name, colours and certificate
              never change hands.
            </p>
          </div>
        </section>
      {/if}

      {#if companion.instanceId}
        <MolibooCare api={molibooApi} instanceId={companion.instanceId} />
      {/if}
      <MolibooShelf api={molibooApi} />

      <section class="moliboo-workspace" aria-label="Moliboo workspace">
        <h3>Their workspace</h3>
        <div class="workspace-grid">
          <article>
            <strong>Who they are</strong>
            <p>The traits, character, family and certificate above are their real Genesis record — the same one the app reads.</p>
          </article>
          <article>
            <strong>Knowledge</strong>
            <p>Documents you choose to share with them are not on the web yet. There is no collection here to pretend otherwise.</p>
          </article>
          <article>
            <strong>Memory</strong>
            <p>What they remember about you is separate from knowledge, and this web client has no deployed way to show it yet. Nothing is summarised or invented in its place.</p>
          </article>
          <article>
            <strong>Conversation</strong>
            <p>Unavailable on the web today. When it arrives it will be your Moliboo, not a model picker and not a scripted reply.</p>
          </article>
        </div>
        {#if companion.dna}
          <p class="settings-note">
            Appearance on record: {words(companion.dna.appearance.body)} ·
            {words(companion.dna.appearance.silhouette)} · {words(companion.dna.appearance.eyes)} eyes.
            Their rendered artwork still lives in the app.
          </p>
        {/if}
      </section>

      <p class="honest-note">
        <Icon name="comment" size={16} />
        Talking with your Moliboo is not on the web yet. We would rather say that plainly than
        put words in their mouth.
      </p>
    </section>
  </div>
{/if}
