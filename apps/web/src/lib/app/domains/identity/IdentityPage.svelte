<script lang="ts">
  // R3 identity, native-mapped (map-3; native #823 is PR-only, not
  // phone-approved — this follows Andrei's named asks, labelled in the PR).
  // Real cover through the authed loader or this identity's own aurora,
  // avatar in a pocket, Focus with text, gated affiliations as rows, a
  // metric grid whose counts are doors, then ONE quiet row of words with
  // View/Edit as plain text in the row (Andrei, 2026-12-16: not buttons
  // to look at — no capsule, background or border) — no selects, no second control
  // row, Saved once. View is a sheet whose rows scroll inside it. Shell
  // still owns every request; this file owns only the surface. Not here,
  // honestly: custom tabs / Media / Reels / Modules shelves and tab editing
  // (no web route in this slice), QR, story rings, identity switching (the
  // web acts as your primary identity), and the centre head above the cover
  // (chrome-owned; the cover cannot yet own the band).
  import { onMount } from "svelte";
  import { session } from "../../../session.svelte";
  import Avatar from "../../Avatar.svelte";
  import Icon from "../../Icon.svelte";
  import PostRow from "../../PostRow.svelte";
  import SectionState from "../../SectionState.svelte";
  import {
    followButtonLabel, identityFieldVisible, longDate, safeWebUrl,
    type Identity, type IdentityEdit, type OwnedIdentity, type Post,
  } from "../../api";
  import { resolveMedia } from "../../media";
  import type { SurfaceProps } from "../contract";
  import {
    IDENTITY_SORTS, IDENTITY_VIEWS, focusText, identityHue, identityMetrics,
    identityShelves, isPerson, safeCoverColour,
  } from "./identity-surface";

  let {
    identity, own, owned, surface, editing, edit, editBusy, editError,
    followBusy, tab, view, sort, posts, people, tabState, tabNotice,
    postsError, cursor, moreBusy, onTab, onView, onMore, onFollow, onEdit,
    onCancelEdit, onSaveEdit, onRemoved,
  }: {
    identity: Identity;
    own: boolean;
    owned: OwnedIdentity[];
    surface: SurfaceProps;
    editing: boolean;
    edit: IdentityEdit;
    editBusy: boolean;
    editError: string;
    followBusy: string;
    tab: string;
    view: string;
    sort: string;
    posts: Post[];
    people: Identity[];
    tabState: "idle" | "loading" | "ready" | "error";
    tabNotice: string;
    postsError: string;
    cursor: string | null;
    moreBusy: boolean;
    onTab: (tab: string) => void;
    onView: (view: string, sort: string) => void;
    onMore: () => void;
    onFollow: (person: Identity) => void;
    onEdit: () => void;
    onCancelEdit: () => void;
    onSaveEdit: (event: SubmitEvent) => void;
    onRemoved: (id: string) => void;
  } = $props();

  const person = $derived(isPerson(identity));
  const showLocation = $derived(
    identityFieldVisible(identity.locationVisibility, own, identity.isFollowing));
  const website = $derived(
    identityFieldVisible(identity.websiteVisibility, own, identity.isFollowing)
      ? safeWebUrl(identity.website) : null);
  const focus = $derived(focusText(identity));
  const coverColour = $derived(safeCoverColour(identity.coverColour));
  const shelves = $derived(identityShelves(own, view));
  const metrics = $derived(identityMetrics(identity));

  let wide = $state(false);
  let bioOpen = $state(false);
  let bioOverflow = $state(false);
  let bioEl = $state<HTMLElement | null>(null);
  let shelfEl = $state<HTMLElement | null>(null);
  let shelfPinned = $state(false);
  let extraAttempt = $state(0);
  let copied = $state(false);
  let coverSrc = $state<string | null>(null);
  let viewSheet = $state<HTMLDialogElement | null>(null);
  let collectionOpen = $state(false);
  let collectionsAttempt = $state(0);

  onMount(() => {
    const query = matchMedia("(min-width: 700px)");
    const apply = () => (wide = query.matches);
    apply();
    query.addEventListener("change", apply);
    // The progressive edge exists only once the shelf is actually pinned:
    // at rest a hairline stands and nothing washes the first post. Sticky
    // top is read from the computed style, so safe-area stays honest.
    let queued = false;
    const checkPinned = () => {
      queued = false;
      if (!shelfEl) return;
      const top = Number.parseFloat(getComputedStyle(shelfEl).top) || 0;
      shelfPinned = shelfEl.getBoundingClientRect().top <= top + 0.5;
    };
    const queue = () => { if (!queued) { queued = true; requestAnimationFrame(checkPinned); } };
    checkPinned();
    addEventListener("scroll", queue, { passive: true });
    addEventListener("resize", queue);
    return () => {
      query.removeEventListener("change", apply);
      removeEventListener("scroll", queue);
      removeEventListener("resize", queue);
    };
  });

  // More stands exactly when the clamp hides something — measured, never
  // guessed from character count (a short bio still clamps at 320px).
  $effect(() => {
    const el = bioEl;
    if (!el || !identity.bio) { bioOverflow = false; return; }
    if (bioOpen) return;
    const measure = () => (bioOverflow = el.scrollHeight > el.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  });

  // The real cover, authed like every other image; a failed cover keeps the
  // identity's own aurora rather than an error banner over the hero.
  $effect(() => {
    void identity.handle; // a new identity reseeds cover and bio state
    const uri = identity.coverUri;
    coverSrc = null;
    bioOpen = false;
    if (!uri) return;
    let alive = true;
    let revoke: (() => void) | null = null;
    resolveMedia(uri, (url) => session.authedBlob(url))
      .then((media) => {
        if (!media) return;
        if (!alive) return media.revoke();
        coverSrc = media.src;
        revoke = media.revoke;
      })
      .catch(() => {});
    return () => { alive = false; revoke?.(); };
  });

  async function copyHandle() {
    try {
      await navigator.clipboard.writeText(`@${identity.handle}`);
      copied = true;
      setTimeout(() => (copied = false), 1600);
    } catch { /* clipboard refused: the handle is still right there */ }
  }

  // JS scrolling honours both the OS setting and modula's own.
  const motion = (): ScrollBehavior =>
    matchMedia("(prefers-reduced-motion: reduce)").matches ||
    document.documentElement.hasAttribute("data-reduce-motion") ? "auto" : "smooth";

  function pickTab(id: string, event: Event) {
    onTab(id);
    (event.currentTarget as HTMLElement)
      .scrollIntoView({ inline: "center", block: "nearest", behavior: motion() });
  }

  // A metric is a door to its shelf: bring the shelf itself into view,
  // never centre the number that was tapped.
  function pickMetric(id: string) {
    onTab(id);
    requestAnimationFrame(() =>
      shelfEl?.scrollIntoView({ block: "start", behavior: motion() }));
  }

  function chooseView(nextView: string, nextSort: string) {
    viewSheet?.close();
    onView(nextView, nextSort);
  }

  function startEdit() {
    // Already editing: only travel to the form. Reseeding here silently
    // threw away typed, unsaved changes.
    if (!editing) onEdit();
    requestAnimationFrame(() =>
      document.getElementById("identity-edit-form")
        ?.scrollIntoView({ block: "center", behavior: motion() }));
  }
</script>

<section class="page" aria-label="Identity">
  <div
    class="cover"
    class:masthead={!person}
    aria-hidden="true"
    style="--hue:{identityHue(identity)};{coverColour ? `--cover:${coverColour};` : ''}"
  >
    {#if coverSrc}<img src={coverSrc} alt="" />{/if}
    <span class="seam"></span>
  </div>

  <div class="block">
    <div class="pocket-row">
      <span class="pocket">
        <Avatar {identity} size={person ? (wide ? 112 : 104) : 88} />
        {#if focus}<span class="pip" data-focus={identity.focusId} aria-hidden="true"></span>{/if}
      </span>
      <div class="actions">
        {#if own}
          <button class="glass" type="button" onclick={() => surface.go("settings")}>
            <Icon name="settings" size={16} /> Settings
          </button>
        {:else if identity.id}
          <button
            class="follow"
            class:prominent={identity.followState === "none"}
            type="button"
            aria-pressed={identity.followState !== "none"}
            aria-label={identity.followState === "pending"
              ? `Requested — cancel the follow request to ${identity.displayName}` : undefined}
            disabled={followBusy === identity.id}
            onclick={() => onFollow(identity)}
          >
            {#if identity.followState === "following"}<Icon name="check" size={15} />{/if}
            {followButtonLabel(identity.followState)}
          </button>
        {/if}
      </div>
    </div>

    <h2>
      <bdi>{identity.displayName}</bdi>
      {#if identity.isVerified}
        <span class="verified" role="img" aria-label="Verified"><Icon name="check" size={13} /></span>
      {/if}
      {#if identity.followsViewer && !own}<span class="follows-you">Follows you</span>{/if}
    </h2>
    <p class="handle-line">
      <button class="handle" type="button" onclick={copyHandle} aria-label="Copy handle @{identity.handle}">
        @{identity.handle}
      </button>
      {#if identity.pronouns}<span>· <bdi>{identity.pronouns}</bdi></span>{/if}
      {#if copied}<span class="copied" role="status">Copied</span>{/if}
    </p>
    {#if focus}
      <p class="focus">
        <span class="pip inline" data-focus={identity.focusId} aria-hidden="true"></span>
        <bdi>{focus}</bdi>
      </p>
    {/if}
    {#if identity.bio}
      <p class="bio" class:open={bioOpen} dir="auto" bind:this={bioEl}>{identity.bio}</p>
      {#if bioOverflow || bioOpen}
        <button class="more" type="button" aria-expanded={bioOpen} onclick={() => (bioOpen = !bioOpen)}>
          {bioOpen ? "Less" : "More"}
        </button>
      {/if}
    {/if}
    {#if (identity.location && showLocation) || website || identity.joinedAt}
      <p class="meta">
        {#if identity.location && showLocation}<span><Icon name="place" size={15} /> <bdi>{identity.location}</bdi></span>{/if}
        {#if website}<span><Icon name="link" size={15} /> <a href={website} target="_blank" rel="noopener noreferrer"><bdi>{identity.website}</bdi></a></span>{/if}
        {#if identity.joinedAt}<span><Icon name="clock" size={15} /> Joined {longDate(identity.joinedAt)}</span>{/if}
      </p>
    {/if}
    {#if identity.badges.length}
      <p class="badges">{identity.badges.join(" · ")}</p>
    {/if}

    {#if identity.affiliations.length}
      <section class="affiliations" aria-label="Affiliated with">
        <h3>Affiliated with</h3>
        {#each identity.affiliations as label (label)}
          <!-- The normaliser keeps one gated label string; splitting it on
               the separator mangles a name that contains it, and there is
               no handle here to tap to (integrator: api.ts). -->
          <p class="affiliation">
            <span class="mark" aria-hidden="true">{label.charAt(0).toUpperCase()}</span>
            <span class="affiliation-copy"><strong><bdi>{label}</bdi></strong></span>
          </p>
        {/each}
      </section>
    {/if}

    <!-- Kind, links, about, safety and the owner's doors live in the
         identity block itself — never after the post list, where Block
         and Mute were effectively unreachable on a busy identity. -->
    {#key extraAttempt}
      {#await import("./IdentityExtra.svelte") then module}
        {@const IdentityExtra = module.default}
        <IdentityExtra {...surface} handle={identity.handle} {own} />
      {:catch}
        <SectionState
          kind="error"
          title="Part of this identity did not load"
          message="Safety and about could not be fetched. The rest of this identity still works."
          retry={() => (extraAttempt += 1)}
        />
      {/await}
    {/key}

    <div class="metrics" style="--cells:{metrics.length}">
      {#each metrics as metric (metric.id)}
        {#if metric.tab}
          <button
            class="metric" class:on={tab === metric.tab} type="button"
            aria-label="{metric.value.toLocaleString('en-GB')} {metric.label} — open {metric.label}"
            onclick={() => pickMetric(metric.tab ?? "posts")}
          >
            <strong>{metric.value.toLocaleString("en-GB")}</strong><small>{metric.label}</small>
            {#if tab === metric.tab}<span class="tick" aria-hidden="true"></span>{/if}
          </button>
        {:else}
          <span class="metric static">
            <strong>{metric.value.toLocaleString("en-GB")}</strong><small>{metric.label}</small>
          </span>
        {/if}
      {/each}
    </div>

    {#if own}
      <button class="door" type="button" onclick={() => surface.go("moliboo")}>
        <span>Your Moliboo</span><span aria-hidden="true">›</span>
      </button>
    {/if}

    {#if own && owned.length > 1}
      <details class="owned">
        <summary>
          Acting as <bdi>{owned.find((i) => i.isPrimary)?.displayName ?? identity.displayName}</bdi>
        </summary>
        {#each owned as item (item.actorId || item.handle)}
          <p class="owned-row">
            <span><strong><bdi>{item.displayName}</bdi></strong> <small>@{item.handle} · {item.kind}</small></span>
            {#if item.isPrimary}<small class="acting">Acting as <bdi>{item.displayName}</bdi></small>{/if}
          </p>
        {/each}
        <p class="note">
          The web acts as your primary identity. Switching to a company or secondary
          identity is in the app for now — this list will not pretend otherwise.
        </p>
      </details>
    {/if}

    {#if editing}
      <form class="edit" id="identity-edit-form" onsubmit={onSaveEdit}>
        <h3>Edit your identity</h3>
        <div class="field">
          <label for="edit-name">Display name</label>
          <input id="edit-name" maxlength="50" bind:value={edit.displayName} required />
        </div>
        <div class="field">
          <label for="edit-bio">Bio <small>{edit.bio.length} / 160</small></label>
          <textarea id="edit-bio" rows="3" maxlength="160" bind:value={edit.bio}></textarea>
        </div>
        <div class="field-grid">
          <div class="field">
            <label for="edit-location">Location</label>
            <input id="edit-location" bind:value={edit.location} />
          </div>
          <div class="field">
            <label for="edit-website">Website</label>
            <input id="edit-website" inputmode="url" placeholder="example.com" bind:value={edit.website} />
          </div>
        </div>
        {#if editError}<p class="error" role="alert">{editError}</p>{/if}
        <div class="form-row">
          <button class="glass" type="button" onclick={onCancelEdit}>Cancel</button>
          <button class="follow prominent" type="submit" disabled={editBusy || !edit.displayName.trim()}>
            {editBusy ? "Saving…" : "Save identity"}
          </button>
        </div>
      </form>
    {/if}
  </div>

  <div class="shelf" class:pinned={shelfPinned} bind:this={shelfEl}>
    <div class="tabs" role="tablist" aria-label="Identity">
      {#each shelves as shelf (shelf.id)}
        <button
          type="button" role="tab" class:on={tab === shelf.id}
          aria-selected={tab === shelf.id} onclick={(e) => pickTab(shelf.id, e)}
        ><span>{shelf.label}</span></button>
      {/each}
    </div>
    <div class="shelf-actions">
      {#if tab === "posts"}
        <button type="button" aria-haspopup="dialog" onclick={() => viewSheet?.showModal()}>
          View <span class="caret" aria-hidden="true">▾</span>
        </button>
      {/if}
      {#if own}
        <button type="button" aria-pressed={editing} onclick={startEdit}>Edit</button>
      {/if}
    </div>
  </div>

  <dialog
    class="sheet" bind:this={viewSheet} aria-label="View"
    onclick={(e) => { if (e.target === viewSheet) viewSheet?.close(); }}
  >
    <div class="sheet-head">
      <h3>View</h3>
      <button class="glass" type="button" onclick={() => viewSheet?.close()}>Close</button>
    </div>
    <div class="sheet-rows">
      <h3>Show</h3>
      {#each IDENTITY_VIEWS as option (option.id)}
        <button type="button" aria-pressed={view === option.id} onclick={() => chooseView(option.id, sort)}>
          <span>{option.label}</span>
          {#if view === option.id}<Icon name="check" size={18} />{/if}
        </button>
      {/each}
      <h3>Sort</h3>
      {#each IDENTITY_SORTS as option (option.id)}
        <button type="button" aria-pressed={sort === option.id} onclick={() => chooseView(view, option.id)}>
          <span>{option.label}</span>
          {#if sort === option.id}<Icon name="check" size={18} />{/if}
        </button>
      {/each}
      <p class="note">Asked of the server, never re-sorted here.</p>
    </div>
  </dialog>

  {#if own && tab === "saved"}
    {#key `${identity.handle}:${collectionsAttempt}`}
      {#await import("./SavedCollections.svelte") then module}
        {@const SavedCollections = module.default}
        <SavedCollections
          {surface} {onRemoved}
          onOpenChange={(open) => (collectionOpen = open)}
        />
      {:catch}
        <SectionState
          kind="error"
          title="Your collections did not load"
          message="That part of Saved could not be fetched. Your saved posts are still below."
          retry={() => (collectionsAttempt += 1)}
        />
      {/await}
    {/key}
  {/if}

  <section aria-label="Identity content" hidden={own && tab === "saved" && collectionOpen}>
    {#if own && tab === "saved"}<h3 class="section-title">All saved posts</h3>{/if}
    {#if tabState === "loading"}
      <SectionState kind="loading" rows={3} />
    {:else if tab === "followers" || tab === "following"}
      {#if people.length}
        {#each people as personRow (personRow.id || personRow.handle)}
          <div class="person">
            <button type="button" class="person-main"
              onclick={() => personRow.handle && surface.onIdentity(personRow.handle)}>
              <Avatar identity={personRow} size={44} />
              <span class="person-copy">
                <strong class="person-name"><bdi>{personRow.displayName}</bdi>{#if personRow.isVerified}<span class="verified small" role="img" aria-label="Verified"><Icon name="check" size={11} /></span>{/if}</strong>
                <small>@{personRow.handle}{personRow.affiliations.length ? ` · ${personRow.affiliations[0]}` : ""}</small>
                {#if personRow.bio}<small class="person-bio"><bdi>{personRow.bio}</bdi></small>{/if}
              </span>
            </button>
            {#if personRow.handle !== surface.myHandle && personRow.id}
              <button
                type="button" class="follow small"
                class:prominent={personRow.followState === "none"}
                aria-pressed={personRow.followState !== "none"}
                aria-label={personRow.followState === "pending"
                  ? `Requested — cancel the follow request to ${personRow.displayName}` : undefined}
                disabled={followBusy === personRow.id} onclick={() => onFollow(personRow)}
              >{followButtonLabel(personRow.followState)}</button>
            {/if}
          </div>
        {/each}
      {:else if !postsError}
        <SectionState kind="empty" title="Nobody here yet" message="The server returned nobody for this list." />
      {/if}
    {/if}
    {#if tabNotice}
      <SectionState kind="empty" title="Private likes" message={tabNotice} />
    {:else if postsError && !posts.length && !people.length}
      <p class="error padded" role="alert">{postsError}</p>
    {:else if tabState === "loading" || tab === "followers" || tab === "following"}
      <span></span>
    {:else if posts.length === 0}
      <SectionState kind="empty" title="Nothing here yet" message="Only real server results live here. Private likes stay private." />
    {:else}
      {#each posts as post (post.id)}
        <PostRow {post} api={surface.api} myHandle={surface.myHandle}
          onIdentity={surface.onIdentity} onOpen={surface.onPost} {onRemoved} />
      {/each}
    {/if}
    {#if postsError && (posts.length || people.length)}
      <p class="error padded" role="alert">{postsError}</p>
    {/if}
    {#if cursor && tabState !== "loading"}
      <p class="load-more">
        <button class="glass" type="button" disabled={moreBusy} onclick={onMore}>
          {moreBusy ? "Loading…" : "Load more"}
        </button>
      </p>
    {/if}
  </section>

</section>

<style>
  .page { min-inline-size: 0; }
  /* Cover: 256 phone / 300 regular, 104 masthead for a non-person. The
     fallback is this identity's hue (or the server's cover colour), and
     the seam dissolves into the canvas — no hard edge, no stock gradient. */
  .cover {
    --cover: hsl(var(--hue) 42% 52%);
    position: relative; block-size: 256px; overflow: hidden;
    background:
      radial-gradient(90% 120% at 82% 0%, color-mix(in srgb, var(--cover) 88%, var(--white)), transparent 62%),
      radial-gradient(80% 110% at 8% 18%, color-mix(in srgb, var(--cover) 55%, var(--lavender-deep)), transparent 66%),
      linear-gradient(135deg, color-mix(in srgb, var(--cover) 72%, var(--black)), var(--cover));
  }
  .cover.masthead { block-size: 104px; }
  .cover img { inline-size: 100%; block-size: 100%; object-fit: cover; display: block; }
  .seam {
    position: absolute; inset: 0; pointer-events: none;
    background: linear-gradient(transparent 46%,
      color-mix(in srgb, var(--canvas) 8%, transparent) 62%,
      color-mix(in srgb, var(--canvas) 35%, transparent) 78%,
      color-mix(in srgb, var(--canvas) 72%, transparent) 90%,
      color-mix(in srgb, var(--canvas) 96%, transparent) 97%, var(--canvas));
  }
  .block { padding-inline: var(--inset); }
  .pocket-row {
    display: flex; align-items: flex-end; justify-content: space-between; gap: 12px;
  }
  /* The pocket: a canvas circle carved around the avatar, half overlapping
     the cover, one rigid unit. */
  .pocket {
    position: relative; z-index: 2; flex: none; margin-block-start: -60px;
    padding: 8px; border-radius: 999px; background: var(--canvas); line-height: 0;
  }
  .masthead + .block .pocket { margin-block-start: -44px; }
  .pip {
    position: absolute; inset-inline-end: 12px; inset-block-end: 12px;
    inline-size: 18px; block-size: 18px; border-radius: 999px;
    background: var(--text-3); box-shadow: 0 0 0 3px var(--canvas);
  }
  .pip.inline {
    position: static; inline-size: 10px; block-size: 10px; box-shadow: none; flex: none;
  }
  .pip[data-focus="online"] { background: var(--success); }
  .pip[data-focus="idle"] { background: var(--warning); }
  .pip[data-focus="dnd"], .pip[data-focus="do-not-disturb"] { background: var(--danger); }
  .pip[data-focus="invisible"] {
    background: var(--canvas); border: 2.5px solid var(--text-3); box-sizing: border-box;
  }
  .actions { display: flex; gap: 10px; padding-block-end: 4px; }
  /* Glass is for controls only: canvas-derived tint, specular rim, opaque
     where blur or transparency is refused. */
  .glass, .follow {
    display: inline-flex; align-items: center; gap: 7px; justify-content: center;
    min-block-size: 44px; min-inline-size: 44px; padding-inline: 14px;
    border: 0; border-radius: 999px; cursor: pointer; font: inherit;
    font-size: 0.9375rem; font-weight: 600; color: var(--text-1); white-space: nowrap;
  }
  .glass, .follow:not(.prominent) {
    background: color-mix(in srgb, var(--surface) 68%, transparent);
    -webkit-backdrop-filter: blur(18px) saturate(1.4);
    backdrop-filter: blur(18px) saturate(1.4);
    box-shadow: inset 0 0.7px 0 color-mix(in srgb, var(--white) 45%, transparent),
      inset 0 0 0 0.7px color-mix(in srgb, var(--text-1) 8%, transparent),
      0 2px 8px rgb(0 0 0 / 0.06);
  }
  .follow.prominent { background: var(--text-1); color: var(--canvas); padding-inline: 20px; }
  .follow:disabled, .glass:disabled { opacity: 0.55; cursor: default; }
  button:focus-visible, a:focus-visible, summary:focus-visible,
  input:focus-visible, textarea:focus-visible {
    outline: 3px solid var(--accent); outline-offset: 2px;
  }
  h2 {
    display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
    margin: 10px 0 0; font-size: 1.4375rem; font-weight: 700;
    line-height: 1.2; letter-spacing: -0.015em; overflow-wrap: anywhere;
  }
  .verified {
    display: inline-grid; place-items: center; inline-size: 20px; block-size: 20px;
    border-radius: 999px; background: var(--accent-strong); color: var(--on-accent);
  }
  .follows-you {
    padding: 3px 7px; border-radius: 6px; font-size: 0.6875rem; font-weight: 600;
    color: var(--text-2); background: color-mix(in srgb, var(--text-1) 7%, transparent);
  }
  .handle-line, .focus {
    display: flex; flex-wrap: wrap; align-items: center; gap: 6px;
    margin: 0; color: var(--text-2); font-size: 0.9375rem;
  }
  .handle {
    min-block-size: 44px; padding: 0; border: 0; background: none; cursor: pointer;
    font: inherit; font-weight: 500; color: var(--text-2);
  }
  .copied { color: var(--accent-strong); font-weight: 600; font-size: 0.8125rem; }
  .focus { margin-block-start: -6px; font-weight: 500; }
  .bio {
    margin: 10px 0 0; font-size: var(--type-body); line-height: var(--leading-body);
    white-space: pre-wrap; overflow-wrap: anywhere;
    display: -webkit-box; -webkit-line-clamp: 4; line-clamp: 4;
    -webkit-box-orient: vertical; overflow: hidden;
  }
  .bio.open { display: block; }
  .more {
    min-block-size: 44px; min-inline-size: 44px; padding: 0; border: 0; background: none; cursor: pointer;
    font: inherit; font-size: 0.9375rem; font-weight: 600; color: var(--accent-strong);
  }
  .meta {
    display: flex; flex-wrap: wrap; gap: 4px 18px; margin: 8px 0 0;
    color: var(--text-2); font-size: 0.9375rem;
  }
  .meta span { display: inline-flex; gap: 6px; align-items: center; min-block-size: 44px; }
  .meta a { display: inline-flex; align-items: center; min-block-size: 44px; color: var(--accent-strong); font-weight: 600; overflow-wrap: anywhere; }
  .badges { margin: 8px 0 0; color: var(--text-2); font-size: 0.8125rem; font-weight: 600; }
  .affiliations { margin-block-start: 18px; }
  .affiliations h3 {
    margin: 0 0 4px; font-size: 0.8125rem; font-weight: 600;
    letter-spacing: 0.06em; text-transform: uppercase; color: var(--text-2);
  }
  .affiliation { display: flex; gap: 10px; align-items: center; min-block-size: 44px; margin: 0; }
  .mark {
    display: grid; place-items: center; inline-size: 32px; block-size: 32px; flex: none;
    border-radius: 9px; background: var(--tint); color: var(--accent-strong); font-weight: 700;
  }
  .affiliation-copy { display: grid; min-inline-size: 0; }
  .affiliation-copy strong { font-size: 0.9375rem; }
  .metrics {
    display: grid; grid-template-columns: repeat(var(--cells), minmax(0, 1fr));
    margin-block-start: 16px;
  }
  .metric {
    position: relative; display: grid; justify-items: start; gap: 1px;
    min-block-size: 52px; padding: 6px 4px 10px; border: 0; background: none;
    font: inherit; color: var(--text-1); text-align: start;
  }
  button.metric { cursor: pointer; }
  /* Modules has no shelf to open, so it never dresses as a door. */
  .metric.static strong { color: var(--text-2); font-weight: 600; }
  .door {
    display: flex; align-items: center; justify-content: space-between;
    inline-size: 100%; min-block-size: 52px; padding: 0 4px; margin-block-start: 6px;
    border: 0; border-block-end: 0.5px solid var(--separator); background: none;
    font: inherit; font-size: 0.9375rem; font-weight: 600; color: var(--text-1); cursor: pointer;
  }
  .verified.small { inline-size: 17px; block-size: 17px; flex: none; }
  .person-name { display: inline-flex; align-items: center; gap: 6px; min-inline-size: 0; }
  .metric strong { font-size: 1.25rem; font-weight: 700; letter-spacing: -0.01em; }
  .metric small { font-size: 0.6875rem; color: var(--text-2); }
  .tick {
    position: absolute; inset-block-end: 0; inset-inline-start: 4px;
    inline-size: 18px; block-size: 3px; border-radius: 999px; background: var(--accent);
  }
  .owned { margin-block-start: 10px; }
  .owned summary {
    min-block-size: 44px; display: flex; align-items: center; gap: 0.3em; cursor: pointer;
    font-size: 0.9375rem; font-weight: 600; color: var(--text-2);
  }
  .owned-row {
    display: flex; flex-wrap: wrap; gap: 6px 12px; justify-content: space-between;
    align-items: center; min-block-size: 48px; margin: 0;
    border-block-end: 0.5px solid var(--separator);
  }
  .owned-row small, .note { color: var(--text-2); }
  .acting { font-weight: 600; color: var(--accent-strong); }
  .note { font-size: 0.875rem; }
  .edit { display: grid; gap: 14px; margin-block: 18px 6px; }
  .edit h3 { margin: 0; font-size: 1.0625rem; }
  .field { display: grid; gap: 6px; }
  .field label { font-weight: 600; font-size: 0.9375rem; }
  .field-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  input, textarea {
    font: inherit; color: var(--text-1); background: var(--surface);
    border: 1px solid var(--separator); border-radius: var(--radius-control);
    min-block-size: 44px; padding: 10px 12px; box-sizing: border-box; inline-size: 100%;
  }
  .form-row { display: flex; gap: 10px; justify-content: flex-end; flex-wrap: wrap; }
  .error { color: var(--danger); font-weight: 600; }
  .padded { padding-inline: var(--inset); }

  /* One quiet row of words. At rest: canvas and a 0.5 hairline, no wash
     over the first post. Pinned only: the backdrop holds full strength
     through the row, then a 56px progressive fade is the edge. The shelf
     sticks below the chrome row and out-stacks its 34px fade (z-chrome
     20), so the head can never wash the tabs or View/Edit; the filter is
     behind the row, never over the words. */
  .shelf {
    position: sticky; top: calc(56px + env(safe-area-inset-top)); z-index: 21;
    scroll-margin-top: calc(56px + env(safe-area-inset-top));
    display: flex; align-items: center; gap: 18px;
    margin-block-start: 14px; padding-inline: var(--inset) 12px;
    background: var(--canvas); border-block-end: 0.5px solid var(--separator);
  }
  .shelf.pinned { background: none; border-block-end-color: transparent; }
  .shelf.pinned::before {
    content: ""; position: absolute; inset: 0 0 -56px; z-index: -1; pointer-events: none;
    background: linear-gradient(
      color-mix(in srgb, var(--canvas) 94%, transparent) calc(100% - 56px),
      color-mix(in srgb, var(--canvas) 72%, transparent) calc(100% - 34px),
      color-mix(in srgb, var(--canvas) 35%, transparent) calc(100% - 14px), transparent);
    -webkit-backdrop-filter: blur(14px) saturate(var(--glass-saturate));
    backdrop-filter: blur(14px) saturate(var(--glass-saturate));
    mask-image: linear-gradient(var(--black) calc(100% - 56px), transparent);
    -webkit-mask-image: linear-gradient(var(--black) calc(100% - 56px), transparent);
  }
  .tabs {
    display: flex; gap: 18px; flex: 1; min-inline-size: 0; overflow-x: auto;
    scrollbar-width: none; block-size: 52px; align-items: stretch;
  }
  .tabs::-webkit-scrollbar { display: none; }
  /* Tabs and View/Edit are all words, not buttons to look at (Andrei,
     2026-12-16): no capsule, background, border, shadow or glass — the
     44px hit area is invisible. Semantic buttons stay for keyboard and
     screen readers; states change the text only. */
  .tabs button, .shelf-actions button {
    flex: none; display: flex; align-items: center; justify-content: center;
    min-block-size: 44px; min-inline-size: 44px; padding: 0;
    border: 0; border-radius: 0; background: none; box-shadow: none;
    -webkit-backdrop-filter: none; backdrop-filter: none;
    cursor: pointer; font: inherit; font-size: 0.9375rem; font-weight: 500;
    color: var(--text-2);
  }
  .tabs button span { position: relative; padding-block: 6px; }
  .tabs button.on { font-weight: 700; color: var(--text-1); }
  .tabs button.on span::after {
    content: ""; position: absolute; inset-inline: 0; inset-block-end: 0;
    block-size: 3.5px; border-radius: 999px; background: var(--accent);
  }
  .shelf-actions { display: flex; gap: 12px; flex: none; }
  .shelf-actions button { gap: 4px; font-weight: 600; white-space: nowrap; }
  .shelf-actions button:hover { color: var(--text-1); }
  .shelf-actions button[aria-pressed="true"] { color: var(--text-1); font-weight: 700; }
  .caret { font-size: 0.6875rem; font-weight: 700; }

  /* View: a sheet whose rows scroll inside it; the page behind cannot move. */
  .sheet {
    inline-size: min(26rem, calc(100vw - 24px)); max-block-size: min(32rem, 82dvh);
    margin: auto auto 12px; padding: 0; border: 0; border-radius: var(--radius-xl);
    background: var(--surface); color: var(--text-1); box-shadow: var(--shadow-high);
  }
  .sheet::backdrop { background: var(--scrim); }
  .sheet[open] { display: flex; flex-direction: column; }
  .sheet-head {
    display: flex; align-items: center; justify-content: space-between; gap: 12px;
    padding: 12px 16px 4px;
  }
  .sheet-head h3 { margin: 0; font-size: 1.0625rem; }
  .sheet-rows { overflow-y: auto; min-block-size: 0; padding: 8px 16px 22px; display: grid; }
  .sheet-rows h3 {
    margin: 14px 0 4px; font-size: 0.75rem; font-weight: 600;
    letter-spacing: 0.06em; text-transform: uppercase; color: var(--text-2);
  }
  .sheet-rows h3:first-child { margin-block-start: 0; }
  .sheet-rows button {
    display: flex; align-items: center; justify-content: space-between; gap: 12px;
    min-block-size: 48px; padding: 0 4px; border: 0;
    border-block-end: 0.5px solid var(--separator); background: none;
    font: inherit; font-size: 0.9375rem; color: var(--text-1); cursor: pointer; text-align: start;
  }
  .sheet-rows button[aria-pressed="true"] { font-weight: 700; }
  .person {
    display: flex; gap: 12px; align-items: center;
    padding: 8px var(--inset); border-block-end: 0.5px solid var(--separator);
  }
  .person-main {
    display: flex; gap: 12px; align-items: center; flex: 1; min-inline-size: 0;
    min-block-size: 52px; padding: 0; border: 0; background: none; cursor: pointer;
    font: inherit; color: var(--text-1); text-align: start;
  }
  .person-copy { display: grid; min-inline-size: 0; }
  .person-copy small { color: var(--text-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .follow.small { padding-inline: 16px; }
  .load-more { display: grid; justify-items: center; padding-block: 18px; }

  @media (min-width: 700px) {
    .cover:not(.masthead) { block-size: 300px; }
    .pocket { margin-block-start: -64px; }
  }
  @media (max-width: 380px) {
    .field-grid { grid-template-columns: 1fr; }
    .shelf { padding-inline: 14px 8px; }
    .glass, .follow { padding-inline: 11px; }
  }
  @media (prefers-reduced-transparency: reduce) {
    .glass, .follow:not(.prominent), .shelf.pinned::before {
      background: var(--surface);
      -webkit-backdrop-filter: none; backdrop-filter: none; mask-image: none;
    }
    .shelf.pinned::before { background: var(--canvas); inset-block-end: 0; }
  }
  :root[data-reduce-transparency] .glass,
  :root[data-reduce-transparency] .follow:not(.prominent) {
    background: var(--surface); -webkit-backdrop-filter: none; backdrop-filter: none;
  }
  :root[data-reduce-transparency] .shelf.pinned::before {
    background: var(--canvas); -webkit-backdrop-filter: none; backdrop-filter: none;
    mask-image: none; inset-block-end: 0;
  }
  @supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
    .glass, .follow:not(.prominent) { background: var(--surface); }
    .shelf.pinned::before { background: var(--canvas); inset-block-end: 0; mask-image: none; }
  }
  @media (prefers-reduced-motion: reduce) {
    .tabs { scroll-behavior: auto; }
  }
</style>
