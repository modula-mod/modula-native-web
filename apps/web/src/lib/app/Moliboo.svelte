<script lang="ts">
  // Your Moliboo at home (R3, native map-2). The stage is one of the seven
  // real native home paintings (domains/moliboo/scenes.ts), bleeding to the
  // column edges with the content sheet rising over it at the native 36px
  // top radius. The deployed API returns Genesis DNA and no figure, so what
  // stands on the painted ground is still their own colours as a living
  // abstract orb — no face, no body, no stock character, no citizen cloned
  // into a birth, never a default name, and no pretend chat. One Moliboo is
  // born to each person; the name is theirs to give.
  //
  // Care, quests, the wardrobe shelf, saved outfits and the certificate are
  // the real API records only. Nothing is sold, priced or chatted with
  // here, because none of that is real on the web.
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
  import { brandCase } from "./workspace";
  import MolibooCare from "./domains/moliboo/MolibooCare.svelte";
  import MolibooShelf from "./domains/moliboo/MolibooShelf.svelte";
  import { createMolibooApi } from "./domains/moliboo/moliboo-api";
  import { MOLIBOO_SCENES, sceneById, sceneSrcset, SCENE_SIZES, type MolibooScene } from "./domains/moliboo/scenes";

  let {
    api,
    session,
    companion,
    loadState,
    error,
    reload,
  }: {
    api: AppApi;
    /** Shell does not pass this yet; the web session singleton Shell itself
     *  uses is the same SessionLike. */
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
  // This visit only: no scene preference is read or saved by this client.
  let sceneId = $state(MOLIBOO_SCENES[0].id);
  // The painting on screen. A chosen scene replaces it only once the new
  // painting has loaded and decoded, so the stage never flashes blank.
  let shownId = $state(MOLIBOO_SCENES[0].id);
  let sceneError = $state("");
  let section = $state<"home" | "inventory">("home");
  const scene = $derived(sceneById(shownId));
  const preloads = new Map<string, Promise<boolean>>();
  function preload(option: MolibooScene): Promise<boolean> {
    let pending = preloads.get(option.id);
    if (!pending) {
      const img = new Image();
      img.sizes = SCENE_SIZES;
      img.srcset = sceneSrcset(option);
      img.src = option.src;
      pending = img.decode().then(() => true, () => false);
      preloads.set(option.id, pending);
    }
    return pending;
  }
  async function choose(option: MolibooScene) {
    sceneId = option.id;
    sceneError = "";
    if (await preload(option)) {
      if (sceneId === option.id) shownId = option.id;
    } else if (sceneId === option.id) {
      preloads.delete(option.id);
      sceneId = shownId;
      sceneError = "That painting did not load, so the one above stayed.";
    }
  }
  let stage = $state<HTMLElement | null>(null);
  let stageNear = $state(true);
  let copied = $state("");

  // Ambience animates only near the top, as natively: once the stage has
  // scrolled away the orb and motes rest instead of burning frames.
  $effect(() => {
    if (!stage || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => (stageNear = entries.some((entry) => entry.isIntersecting)),
      { rootMargin: "80px 0px" },
    );
    observer.observe(stage);
    return () => observer.disconnect();
  });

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

  const family = $derived(companion?.dna?.lineage?.family);
  // The certificate origin is server-pinned system copy, not a person's
  // data, and the server capitalises the brand in it. words() would put
  // that capital back, so the lowercase brand treatment runs last, on
  // this field only; the proper words around it stay as they are.
  const certificateFields = $derived(
    companion?.certificate
      ? (
          [
            ["Registry", companion.certificate.registryId],
            ["Born", companion.certificate.bornAt ? longDate(companion.certificate.bornAt) : ""],
            ["Family", companion.certificate.family ? words(companion.certificate.family) : ""],
            ["Origin", companion.certificate.origin ? brandCase(words(companion.certificate.origin)) : ""],
            ["Bond", companion.certificate.bond ? words(companion.certificate.bond) : ""],
            ["Issued", companion.certificate.issuedAt ? longDate(companion.certificate.issuedAt) : ""],
          ] as Array<[string, string]>
        ).filter(([, value]) => value)
      : [],
  );

  async function copyRegistry() {
    const id = companion?.certificate?.registryId;
    if (!id) return;
    try {
      await navigator.clipboard.writeText(id);
      copied = "Registry copied.";
    } catch {
      copied = "Copying is not available in this browser — the registry is above, in full.";
    }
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
  <div class="home" style="--dna-1:{primary};--dna-2:{secondary};--dna-3:{accent}">
    <section
      class="stage"
      class:resting={!stageNear}
      bind:this={stage}
      aria-label="{scene.title}, your Moliboo's home painting"
    >
        <img
          class="painting"
          src={scene.src}
          srcset={sceneSrcset(scene)}
          sizes={SCENE_SIZES}
          fetchpriority="high"
          alt=""
          width="1120"
          height="2240"
          decoding="async"
          draggable="false"
          style="object-position:50% {Math.round(scene.standing * 100)}%"
        />
      <span class="shade" aria-hidden="true"></span>

      <div class="scenes" role="group" aria-label="Home scene for this visit">
        {#each MOLIBOO_SCENES as option (option.id)}
          <button
            type="button"
            class:on={sceneId === option.id}
            aria-pressed={sceneId === option.id}
            onpointerenter={() => void preload(option)}
            onfocus={() => void preload(option)}
            onclick={() => void choose(option)}
          >{option.title}</button>
        {/each}
      </div>

      <div class="being" style="top:{Math.round(scene.standing * 100)}%" aria-hidden="true">
        <span class="moliboo-orb">
          <span class="moliboo-aurora a"></span>
          <span class="moliboo-aurora b"></span>
          <span class="moliboo-aurora c"></span>
          <span class="moliboo-sheen"></span>
        </span>
        <span class="ground"></span>
        <span class="mote a"></span><span class="mote b"></span><span class="mote c"></span>
        <span class="mote d"></span><span class="mote e"></span>
      </div>

    </section>

    <section class="sheet">
      <header class="identity">
        <p class="bond">Yours · Bonded{family ? ` · ${words(family)}` : ""}</p>
        {#if companion.name}
          <h2>{companion.name}</h2>
          <p class="lede">Born to you · one bond</p>
        {:else}
          <h2>They are waiting for a name</h2>
          <p class="lede">Not named yet · born to you</p>
        {/if}
        <p class="born">
          Born {longDate(companion.bornAt)}. A bonded Moliboo is never sold.
        </p>
        {#if companion.dna?.aptitudes?.length}
          <p class="chip-row loves">
            {#each companion.dna.aptitudes as aptitude (aptitude)}
              <span class="chip lavender">{words(aptitude)}</span>
            {/each}
          </p>
        {/if}
        <p class="colours">
          {scene.line}. The orb is their own colours{palette?.name
            ? ` — ${words(palette.name)}`
            : ""}, not their likeness; their full artwork is in the app. This scene is
          for this visit only.
        </p>
        {#if sceneError}<p class="inline-error" role="alert">{sceneError}</p>{/if}
      </header>

      {#if !companion.name}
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

      <div class="segmented sections" role="group" aria-label="Moliboo sections">
        <button type="button" class:on={section === "home"} aria-pressed={section === "home"} onclick={() => (section = "home")}>Home</button>
        <button type="button" class:on={section === "inventory"} aria-pressed={section === "inventory"} onclick={() => (section = "inventory")}>Inventory</button>
      </div>

      <div class="pane" hidden={section !== "home"}>
      {#if companion.instanceId}
        <MolibooCare api={molibooApi} instanceId={companion.instanceId} />
      {/if}

      {#if companion.dna}
        <section class="who" aria-label="How they are">
          <h3>How {companion.name ?? "they"} {companion.name ? "is" : "are"}</h3>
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
            {#if family}
              <p><strong>Family</strong><span>{words(family)}</span></p>
            {/if}
            <p>
              <strong>On record</strong>
              <span>
                {words(companion.dna.appearance.body)} · {words(companion.dna.appearance.silhouette)}
                · {words(companion.dna.appearance.eyes)} eyes. Their rendered artwork still lives
                in the app.
              </span>
            </p>
          </div>
        </section>
      {/if}

      {#if companion.certificate}
        <section class="keepsake" aria-label="Certificate of origin">
          <div class="keepsake-in">
            <p class="rule" aria-hidden="true"><Icon name="spark" size={15} /></p>
            <p class="registry">Moliboo Registry</p>
            <h3>Certificate of Origin</h3>
            <p class="collection">Genesis Collection</p>
            <span class="seal" aria-hidden="true"><span class="seal-orb"></span></span>
            <p class="certifies">This certifies the birth of</p>
            <p class="cert-name">{companion.name ?? "A Moliboo not named yet"}</p>
            <p class="never">Your bonded Personal Moliboo — never sold, never transferred</p>
            <dl class="fields">
              {#each certificateFields as [label, value] (label)}
                <div><dt>{label}</dt><dd class:mono={label === "Registry"}>{value}</dd></div>
              {/each}
              <div>
                <dt>Certificate</dt>
                <dd>{companion.certificate.signatureState === "signed" ? "Signed" : "Unsigned"}</dd>
              </div>
            </dl>
            {#if companion.certificate.hash}
              <p class="hash"><span>Record hash</span><code>{companion.certificate.hash}</code></p>
            {/if}
            <button class="button secondary small" type="button" onclick={() => void copyRegistry()}>
              Copy registry
            </button>
            {#if copied}<p class="copied" role="status">{copied}</p>{/if}
            <p class="foot">One identity. One origin. One bond.</p>
          </div>
        </section>
      {:else}
        <section class="pending" aria-label="Birth certificate">
          <h3>Birth certificate not issued yet</h3>
          <p>The server sent no certificate, so nothing is shown in its place.</p>
        </section>
      {/if}

      <section class="not-yet" aria-label="Not on the web yet">
        <p>
          <Icon name="comment" size={17} />
          <span><strong>Talking together</strong> is not on the web yet. We would rather say that plainly than put words in their mouth.</span>
        </p>
        <p>
          <Icon name="save" size={17} />
          <span><strong>Memory and knowledge</strong> have no deployed way to be shown here yet. Nothing is summarised or invented in their place.</span>
        </p>
      </section>
      </div>
      <div class="pane" hidden={section !== "inventory"}>
        <MolibooShelf api={molibooApi} />
      </div>
    </section>
  </div>
{/if}

<style>
  /* Painted stage, native geometry: full-bleed painting, glass scene pills,
     the being on measured ground, sheet at radius 36 over it. Glass here is
     presentation chrome over art; content below stays stable surfaces. */
  .stage {
    position: relative; overflow: hidden; isolation: isolate;
    height: clamp(408px, 56vh, 460px);
    background: var(--lavender-stage);
  }
  .painting {
    position: absolute; inset: 0; width: 100%; height: 100%;
    object-fit: cover; animation: scene-in 0.45s var(--ease);
  }
  @keyframes scene-in { from { opacity: 0; } }
  .shade {
    position: absolute; inset: 0; pointer-events: none;
    background: linear-gradient(rgb(10 12 26 / 0.22), transparent 26%, transparent 78%, rgb(10 12 26 / 0.18));
  }
  /* All seven, always: they wrap instead of scrolling, so no scene is
     hidden or cut mid-word at any width. Each scene is its own glass pill
     (review 6362914280) — no shared slab, so the painting shows between
     them and a wrapped phone row stays light against the art. */
  .scenes {
    position: absolute; z-index: 2; top: 12px; left: 50%; translate: -50% 0;
    display: flex; flex-wrap: wrap; justify-content: center; gap: 6px;
    width: max-content; max-width: calc(100% - 24px);
  }
  .scenes button {
    min-height: var(--target); padding: 0 9px; font-size: 0.84rem;
    border: 1px solid rgb(255 255 255 / 0.18); border-radius: var(--radius-pill);
    background: rgb(18 23 41 / 0.66);
    -webkit-backdrop-filter: blur(14px) saturate(1.5); backdrop-filter: blur(14px) saturate(1.5);
    color: rgb(255 255 255 / 0.92); font-weight: 600; white-space: nowrap;
  }
  .scenes button.on { background: var(--white); color: rgb(18 23 41); }
  /* The box ends on the standing line and the orb rests on its bottom
     edge; breathing scales from that contact point, never lifting it.
     Review 6362914280: contact alone still floated in dark Starlit, so
     the orb settles a little wider than tall, carries no drop
     shadow of its own (the shell one hung it in the air), and no orbit
     rings or halo circle it — only the ground shadow below holds it. */
  .being {
    position: absolute; left: 50%; translate: -50% -100%;
    display: grid; justify-items: center; align-items: end;
    width: 300px; height: 222px; pointer-events: none;
  }
  .being :global(.moliboo-orb) {
    z-index: 1; width: 150px; height: 146px; transform-origin: 50% 100%;
    box-shadow: inset -18px -22px 38px rgb(0 0 0 / 0.2);
    animation: grounded 5.2s var(--ease) infinite alternate;
  }
  @keyframes grounded { from { transform: scale(1.008, 0.992); } to { transform: scale(0.996, 1.014); } }
  /* A tight dark contact core inside a soft pool of their own colour, so
     the shadow survives a dark painting instead of vanishing into it. */
  .ground {
    position: absolute; bottom: -21px; width: 196px; height: 32px;
    background:
      radial-gradient(ellipse 42% 58%, rgb(8 8 28 / 0.62), transparent 82%),
      radial-gradient(ellipse, color-mix(in srgb, var(--dna-3) 24%, transparent), transparent 72%);
  }
  .mote {
    position: absolute; width: 6px; height: 6px; border-radius: 999px;
    background: rgb(255 240 200 / 0.9); box-shadow: 0 0 10px rgb(255 220 150 / 0.8);
    animation: drift 7s var(--ease) infinite alternate;
  }
  .mote.a { left: 8%; top: 22%; } .mote.b { right: 10%; top: 14%; width: 4px; height: 4px; animation-duration: 9s; }
  .mote.c { left: 20%; bottom: 18%; width: 4px; height: 4px; animation-duration: 8s; }
  .mote.d { right: 18%; bottom: 30%; animation-duration: 10s; }
  .mote.e { left: 46%; top: 4%; width: 4px; height: 4px; animation-duration: 6s; }
  @keyframes drift { from { translate: -6px 5px; opacity: 0.45; } to { translate: 8px -9px; opacity: 1; } }
  .resting .mote, .resting :global(.moliboo-orb),
  .resting :global(.moliboo-aurora) { animation-play-state: paused; }
  .sheet {
    position: relative; z-index: 1; display: grid; gap: 32px;
    max-width: 860px; margin: -32px auto 0; padding: 28px 24px 48px;
    border-radius: 36px 36px 0 0; background: var(--canvas);
    box-shadow: 0 -6px 24px rgb(0 0 0 / 0.14);
  }
  .identity { display: grid; justify-items: center; gap: 8px; text-align: center; }
  .bond {
    margin: 0; padding: 6px 13px; border-radius: var(--radius-pill);
    background: var(--lavender-stage); color: var(--text-2);
    font-size: 0.72rem; font-weight: 800; letter-spacing: 0.09em; text-transform: uppercase;
  }
  .identity h2 {
    margin: 2px 0 0; font-size: 2.25rem; line-height: 1.08; letter-spacing: -0.02em;
    font-family: ui-rounded, "SF Pro Rounded", system-ui, sans-serif;
    overflow-wrap: anywhere;
  }
  .lede { margin: 0; color: var(--text-2); font-size: 1.05rem; }
  .born { margin: 2px 0 0; max-width: 46ch; color: var(--text-2); }
  .loves { justify-content: center; margin: 6px 0 0; }
  .colours { margin: 8px 0 0; max-width: 56ch; color: var(--text-3); font-size: 0.88rem; }
  .sections { grid-template-columns: 1fr 1fr; width: min(400px, 100%); margin-inline: auto; }
  .pane { display: grid; gap: 32px; }
  .pane[hidden] { display: none; }
  .who { display: grid; gap: 14px; }
  .who h3 { margin: 0; font-size: 1.25rem; letter-spacing: -0.02em; }
  .who :global(.trait-bar span) { background: linear-gradient(90deg, var(--dna-2), var(--dna-3)); }

  /* The keepsake: flat strokes, one static DNA gradient, double rule. */
  .keepsake {
    max-width: 640px; width: 100%; margin-inline: auto; padding: 6px;
    border: 1.5px solid color-mix(in srgb, var(--dna-3) 55%, var(--separator));
    border-radius: var(--radius-l);
    background: linear-gradient(165deg, color-mix(in srgb, var(--dna-3) 16%, var(--surface)), var(--surface) 62%);
  }
  .keepsake-in {
    display: grid; justify-items: center; gap: 7px; text-align: center;
    padding: 26px 24px 24px; border-radius: 18px;
    border: 1px solid color-mix(in srgb, var(--dna-3) 30%, var(--separator));
  }
  .rule { display: flex; align-items: center; gap: 12px; width: min(240px, 80%); margin: 0; color: var(--dna-3); }
  .rule::before, .rule::after { content: ""; flex: 1; height: 1px; background: color-mix(in srgb, var(--dna-3) 45%, transparent); }
  .registry, .collection { margin: 0; font-size: 0.72rem; font-weight: 800; letter-spacing: 0.16em; text-transform: uppercase; color: var(--text-2); }
  .collection { color: var(--text-3); letter-spacing: 0.12em; }
  .keepsake h3 { margin: 0; font-family: Georgia, "Times New Roman", serif; font-size: 1.55rem; }
  .seal {
    display: grid; place-items: center; width: 104px; height: 104px; margin-top: 10px;
    border-radius: 999px; border: 1px solid color-mix(in srgb, var(--dna-3) 48%, var(--separator));
  }
  .seal-orb {
    width: 80px; height: 80px; border-radius: 999px;
    background:
      radial-gradient(circle at 32% 24%, rgb(255 255 255 / 0.72), transparent 38%),
      linear-gradient(145deg, var(--dna-1), var(--dna-2) 68%, var(--dna-3));
    box-shadow: inset -10px -12px 22px rgb(0 0 0 / 0.16);
  }
  .certifies { margin: 8px 0 0; color: var(--text-2); }
  .cert-name {
    margin: 0; font-size: 1.6rem; font-weight: 750; overflow-wrap: anywhere;
    font-family: ui-rounded, "SF Pro Rounded", system-ui, sans-serif;
  }
  .never { margin: 0; color: var(--text-2); font-size: 0.9rem; font-weight: 600; }
  .fields {
    display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px 24px;
    width: 100%; margin: 16px 0 4px; text-align: start;
  }
  .fields dt { color: var(--text-3); font-size: 0.7rem; font-weight: 800; letter-spacing: 0.1em; text-transform: uppercase; }
  .fields dd { margin: 3px 0 0; font-weight: 600; overflow-wrap: anywhere; }
  .mono, .hash code { font-family: ui-monospace, "SF Mono", Menlo, monospace; font-size: 0.86rem; }
  .hash { display: grid; gap: 4px; width: 100%; margin: 10px 0 6px; padding: 14px; border-radius: var(--radius-card); background: var(--surface); text-align: start; }
  .hash span { color: var(--text-3); font-size: 0.7rem; font-weight: 800; letter-spacing: 0.1em; text-transform: uppercase; }
  .hash code { overflow-wrap: anywhere; color: var(--text-2); }
  .copied { margin: 0; color: var(--text-2); font-size: 0.88rem; }
  .foot { margin: 12px 0 0; color: var(--text-3); font-size: 0.85rem; font-style: italic; }
  .pending { padding: 24px; border: 1.5px dashed var(--separator-hc); border-radius: var(--radius-l); text-align: center; }
  .pending p { color: var(--text-2); }
  .not-yet { display: grid; }
  .not-yet p {
    display: flex; gap: 12px; align-items: flex-start; margin: 0;
    padding-block: 14px; border-top: 1px solid var(--separator); color: var(--text-2);
  }
  .not-yet :global(.icon) { flex: none; margin-top: 2px; color: var(--text-3); }
  @media (max-width: 480px) {
    .sheet { padding-inline: 18px; }
    .fields { gap: 12px 16px; }
    .keepsake-in { padding-inline: 18px; }
    .being { width: 272px; }
    .identity h2 { font-size: 2rem; }
  }
  @media (max-width: 18rem) { .fields { grid-template-columns: 1fr; } }
  @media (prefers-reduced-motion: reduce) {
    .painting, .mote, .being :global(.moliboo-orb) { animation: none; }
  }
  :global(:root[data-reduce-motion]) .painting,
  :global(:root[data-reduce-motion]) .mote,
  :global(:root[data-reduce-motion]) .being :global(.moliboo-orb) { animation: none; }
  @media (prefers-reduced-transparency: reduce) {
    .scenes button { -webkit-backdrop-filter: none; backdrop-filter: none; }
    .scenes button:not(.on) { background: rgb(18 23 41); }
  }
  :global(:root[data-reduce-transparency]) .scenes button {
    -webkit-backdrop-filter: none; backdrop-filter: none;
  }
  :global(:root[data-reduce-transparency]) .scenes button:not(.on) { background: rgb(18 23 41); }
</style>
