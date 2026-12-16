<script lang="ts">
  // B11 identity depth, inside the identity block above the shelf:
  // kind and links where they belong, Block/Mute reachable without
  // scrolling a feed, the owner's doors one disclosure away.
  // Everything reads the deployed fd79f336 contract through identity.ts.
  // Each section owns its state: a failed read says so and offers its own
  // retry, never an empty. Own-account panels load only when opened, so an
  // identity visit is two requests, not nine. Not here, honestly: avatar
  // and cover upload (waits on the attachment slice), story highlights
  // (no web viewer to open them in), switching identity (the web acts as
  // your primary identity), and any paid verification surface.
  import { appErrorMessage, longDate } from "../../api";
  import { createRequestSequencer } from "../../requests";
  import SectionState from "../../SectionState.svelte";
  import type { IdentityExtraProps } from "../contract";
  import {
    RELATION_CAP, VERIFICATION_TYPES, affiliationStateLabel,
    canApplyForVerification, createIdentityApi, focusLabel, kindLabel,
    monthLabel, mutedFromList, verificationLabel, visibleLinks,
    type Affiliation, type Focus, type IdentityAbout, type IdentityDepth,
    type IdentityRelation, type MyPage, type Verification,
  } from "./identity";

  let { session, handle, own, onIdentity }: IdentityExtraProps = $props();
  const identityApi = $derived(createIdentityApi(session));
  const requests = createRequestSequencer();

  type Load<T> = { state: "idle" | "loading" | "error" | "ready"; error: string; value: T | null };
  const idle = <T,>(): Load<T> => ({ state: "idle", error: "", value: null });

  let depth = $state<Load<IdentityDepth>>(idle());
  let about = $state<Load<IdentityAbout>>(idle());
  let focus = $state<Load<Focus>>(idle());
  let verification = $state<Load<Verification>>(idle());
  let pages = $state<Load<MyPage[]>>(idle());
  let affiliations = $state<Load<Affiliation[]>>(idle());
  let invites = $state<Load<Affiliation[]>>(idle());
  let blocks = $state<Load<IdentityRelation[]>>(idle());
  let mutes = $state<Load<IdentityRelation[]>>(idle());

  let panel = $state("");
  let busy = $state("");
  let actionError = $state("");
  let notice = $state("");
  let confirmingBlock = $state(false);
  let blockedNow = $state(false);
  let mutedNow = $state<boolean | null>(null);
  let muteUnavailable = $state(false);
  let muteCapped = $state(false);

  let pronouns = $state("");
  let visibility = $state("public");
  let publicLikes = $state<boolean | null>(null);
  let applicationType = $state<string>("person");
  let applicationStatement = $state("");

  async function load<T>(
    set: (next: Load<T>) => void,
    work: () => Promise<T>,
    isCurrent: () => boolean,
    after?: (value: T) => void,
  ) {
    set({ state: "loading", error: "", value: null });
    try {
      const value = await work();
      if (!isCurrent()) return;
      set({ state: "ready", error: "", value });
      after?.(value);
    } catch (e) {
      if (!isCurrent()) return;
      set({ state: "error", error: appErrorMessage(e), value: null });
    }
  }

  function seedSettings(value: IdentityDepth) {
    pronouns = value.pronouns;
    visibility = value.visibility;
    publicLikes = value.publicLikes;
  }

  // One after-depth path for the first load and every retry, so a retry
  // restores mute state exactly as a first load would. `wasOwn` is captured
  // with the request, never re-read after navigation.
  function afterDepth(value: IdentityDepth, isCurrent: () => boolean, wasOwn: boolean) {
    seedSettings(value);
    if (wasOwn) return;
    mutedNow = null; muteUnavailable = false; muteCapped = false;
    void identityApi.mutes()
      .then((list) => {
        if (!isCurrent()) return;
        mutedNow = mutedFromList(list, value.id);
        muteCapped = mutedNow === null;
      })
      .catch(() => { if (isCurrent()) muteUnavailable = true; });
  }

  let loadedFor = "";
  $effect(() => {
    const current = handle;
    if (!current || current === loadedFor) return;
    loadedFor = current;
    const isCurrent = requests.begin();
    depth = idle(); about = idle(); focus = idle(); verification = idle();
    pages = idle(); affiliations = idle(); invites = idle();
    blocks = idle(); mutes = idle();
    panel = ""; busy = ""; actionError = ""; notice = "";
    confirmingBlock = false; blockedNow = false; mutedNow = null; muteUnavailable = false; muteCapped = false;
    const wasOwn = own;
    void load((v) => (depth = v), () => identityApi.depth(current), isCurrent,
      (value) => afterDepth(value, isCurrent, wasOwn));
    void load((v) => (about = v), () => identityApi.about(current), isCurrent);
  });

  function retryDepth() {
    const isCurrent = requests.capture();
    const current = handle;
    const wasOwn = own;
    void load((v) => (depth = v), () => identityApi.depth(current), isCurrent,
      (value) => afterDepth(value, isCurrent, wasOwn));
  }
  function retryAbout() {
    void load((v) => (about = v), () => identityApi.about(handle), requests.capture());
  }

  function openPanel(name: string) {
    panel = panel === name ? "" : name;
    actionError = ""; notice = "";
    if (!panel) return;
    const isCurrent = requests.capture();
    if (name === "focus" && focus.state === "idle")
      void load((v) => (focus = v), () => identityApi.focus(), isCurrent);
    if (name === "verification" && verification.state === "idle")
      void load((v) => (verification = v), () => identityApi.verification(), isCurrent);
    if (name === "pages") {
      if (pages.state === "idle") void load((v) => (pages = v), () => identityApi.pages(), isCurrent);
      if (affiliations.state === "idle")
        void load((v) => (affiliations = v), () => identityApi.affiliations(), isCurrent);
      if (invites.state === "idle")
        void load((v) => (invites = v), () => identityApi.affiliationInvites(), isCurrent);
    }
    if (name === "safety") {
      if (blocks.state === "idle") void load((v) => (blocks = v), () => identityApi.blocks(), isCurrent);
      if (mutes.state === "idle") void load((v) => (mutes = v), () => identityApi.mutes(), isCurrent);
    }
  }

  // Actions belong to the identity generation that started them. The
  // handle effect clears `busy` on navigation, so a slow action for
  // identity A must neither write its state or notice into B nor clear a
  // busy flag B has since set: work receives the token and checks it after
  // every await, and error/busy here are dropped when stale.
  async function act(name: string, work: (isCurrent: () => boolean) => Promise<void>) {
    if (busy) return;
    const isCurrent = requests.capture();
    busy = name; actionError = ""; notice = "";
    try {
      await work(isCurrent);
    } catch (e) {
      if (isCurrent()) actionError = appErrorMessage(e);
    } finally {
      if (isCurrent()) busy = "";
    }
  }

  const saveSettings = (event: SubmitEvent) => {
    event.preventDefault();
    const current = depth.value;
    if (!current) return;
    void act("settings", async (isCurrent) => {
      const saved = await identityApi.saveSettings({
        pronouns, visibility, publicLikes, expectedVersion: current.version,
      });
      if (!isCurrent()) return;
      depth = { state: "ready", error: "", value: saved };
      seedSettings(saved);
      notice = "Saved to your account.";
    });
  };

  const setFocus = (patch: { invisible?: boolean; idlePinned?: boolean }) =>
    act("focus", async (isCurrent) => {
      const value = await identityApi.setFocus(patch);
      if (isCurrent()) focus = { state: "ready", error: "", value };
    });

  const toggleMute = () => {
    const current = depth.value;
    if (!current || mutedNow === null) return;
    const wasMuted = mutedNow;
    void act("mute", async (isCurrent) => {
      const next = await identityApi.setMuted(current.id, !wasMuted);
      if (!isCurrent()) return;
      mutedNow = next;
      notice = mutedNow ? `${current.displayName} is muted.` : `${current.displayName} is no longer muted.`;
    });
  };

  const setBlocked = (on: boolean) => {
    const current = depth.value;
    if (!current) return;
    void act("block", async (isCurrent) => {
      const next = await identityApi.setBlocked(current.id, on);
      if (!isCurrent()) return;
      blockedNow = next;
      confirmingBlock = false;
      notice = blockedNow
        ? `${current.displayName} is blocked. They are not told.`
        : `${current.displayName} is no longer blocked.`;
    });
  };

  const undoRelation = (kind: "blocks" | "mutes", relation: IdentityRelation) =>
    act(`${kind}-${relation.identityId}`, async (isCurrent) => {
      if (kind === "blocks") {
        await identityApi.setBlocked(relation.identityId, false);
        if (isCurrent() && blocks.value) blocks = { ...blocks, value: blocks.value.filter((r) => r.identityId !== relation.identityId) };
      } else {
        await identityApi.setMuted(relation.identityId, false);
        if (isCurrent() && mutes.value) mutes = { ...mutes, value: mutes.value.filter((r) => r.identityId !== relation.identityId) };
      }
    });

  const applyForVerification = (event: SubmitEvent) => {
    event.preventDefault();
    void act("verification", async (isCurrent) => {
      const value = await identityApi.applyForVerification(applicationType, applicationStatement);
      if (!isCurrent()) return;
      verification = { state: "ready", error: "", value };
      applicationStatement = "";
      notice = "Application sent. modula reviews it; verification is never sold.";
    });
  };

  const decide = (invite: Affiliation, accept: boolean) =>
    act(`invite-${invite.affiliationId}`, async (isCurrent) => {
      await identityApi.decideAffiliation(invite.affiliationId, accept);
      if (!isCurrent()) return;
      if (invites.value)
        invites = { ...invites, value: invites.value.filter((r) => r.affiliationId !== invite.affiliationId) };
      affiliations = idle();
      void load((v) => (affiliations = v), () => identityApi.affiliations(), isCurrent);
      notice = accept ? "Affiliation accepted." : "Affiliation declined.";
    });
</script>

{#snippet failure(title: string, message: string, retry: () => void)}
  <SectionState kind="error" {title} {message} {retry} />
{/snippet}

{#snippet relationList(kind: "blocks" | "mutes", list: Load<IdentityRelation[]>, empty: string, retry: () => void)}
  {#if list.state === "loading"}
    <SectionState kind="loading" rows={2} />
  {:else if list.state === "error"}
    {@render failure("This list did not load", list.error, retry)}
  {:else if list.value}
    {#if !list.value.length}
      <p class="note">{empty}</p>
    {:else}
      <ul class="rows">
        {#each list.value as relation (relation.identityId)}
          <li>
            <span><strong><bdi>{relation.displayName}</bdi></strong> <small>@{relation.handle}</small></span>
            <button class="act" type="button" disabled={!!busy} onclick={() => undoRelation(kind, relation)}>
              {kind === "blocks" ? "Unblock" : "Unmute"}
            </button>
          </li>
        {/each}
      </ul>
      {#if list.value.length >= RELATION_CAP}
        <p class="note">Showing the first {RELATION_CAP} — that is all modula sends for this list.</p>
      {/if}
    {/if}
  {/if}
{/snippet}

<section class="extra" aria-label="More about this identity">
  {#if depth.state === "error"}
    {@render failure("Part of this identity did not load", depth.error, retryDepth)}
  {:else if depth.value}
    {@const identity = depth.value}
    {@const links = visibleLinks(identity, own)}
    {#if identity.page || identity.kind !== "person"}
    <p class="kind">
      <span class="chip">{kindLabel(identity.kind, identity.page)}</span>
      {#if identity.page?.verifiedOrganisation}<span class="chip">Verified organisation</span>{/if}
      {#if identity.page && identity.page.teamCount}
        <span class="chip">{identity.page.teamCount.toLocaleString("en-GB")} affiliated</span>
      {/if}
    </p>
    {/if}
    {#if identity.page?.about}<p class="page-about" dir="auto">{identity.page.about}</p>{/if}
    {#if links.length || identity.page?.links.length}
      <ul class="links" aria-label="Links">
        {#each links as link (link.id)}
          <li><a href={link.url} target="_blank" rel="noopener noreferrer"><bdi>{link.label}</bdi></a></li>
        {/each}
        {#each identity.page?.links ?? [] as link (link.url)}
          <li><a href={link.url} target="_blank" rel="noopener noreferrer"><bdi>{link.label}</bdi></a></li>
        {/each}
      </ul>
    {/if}

    {#if !own}
      <div class="safety">
        {#if blockedNow}
          <button class="act" type="button" disabled={!!busy} onclick={() => setBlocked(false)}>Unblock</button>
        {:else if confirmingBlock}
          <p class="note" role="alert">
            Block <bdi>{identity.displayName}</bdi>? They will not be able to see or reach you,
            and they are not told.
          </p>
          <button class="act danger" type="button" disabled={!!busy} onclick={() => setBlocked(true)}>Block</button>
          <button class="act" type="button" onclick={() => (confirmingBlock = false)}>Cancel</button>
        {:else}
          {#if muteUnavailable}<p class="note">Mute state did not load, so mute is not offered here.</p>{/if}
          {#if muteCapped}<p class="note">Mute state could not be confirmed — modula sends only the first {RELATION_CAP} muted identities, and this one is not among them — so mute is not offered here.</p>{/if}
          {#if mutedNow !== null}
            <button class="act" type="button" aria-pressed={mutedNow} disabled={!!busy} onclick={toggleMute}>
              {mutedNow ? "Unmute" : "Mute"}
            </button>
          {/if}
          <button class="act" type="button" disabled={!!busy} onclick={() => (confirmingBlock = true)}>Block…</button>
        {/if}
      </div>
    {/if}
  {/if}

  {#if about.state === "error"}
    {@render failure("About did not load", about.error, retryAbout)}
  {:else if about.value}
    {@const record = about.value}
    <details class="about">
      <summary>About this identity</summary>
      <dl>
        {#if monthLabel(record.joinedMonth)}
          <div><dt>Joined</dt><dd>{monthLabel(record.joinedMonth)}</dd></div>
        {/if}
        <div>
          <dt>Verification</dt>
          <dd>
            {record.verified ? "Verified" : "Not verified"}
            {#if record.verificationBasis}<small>{record.verificationBasis}</small>{/if}
          </dd>
        </div>
        {#if record.page}
          <div><dt>Page</dt><dd>{record.page.category}{record.page.verifiedOrganisation ? " · verified organisation" : ""}</dd></div>
        {/if}
        <div>
          <dt>Handle</dt>
          <dd>
            {#if !record.handleHistory.recorded}
              No handle-change record is kept for this identity.
            {:else if record.handleHistory.changes === 0}
              Never changed.
            {:else}
              Changed {record.handleHistory.changes} {record.handleHistory.changes === 1 ? "time" : "times"}
              {#if monthLabel(record.handleHistory.lastChangedMonth)}
                · last in {monthLabel(record.handleHistory.lastChangedMonth)}
              {/if}
            {/if}
          </dd>
        </div>
        {#each record.affiliations as affiliation (affiliation.pageHandle)}
          <div>
            <dt>Affiliation</dt>
            <dd>
              <button class="text-act" type="button" onclick={() => onIdentity(affiliation.pageHandle)}>
                <bdi>{affiliation.pageDisplayName}</bdi>
              </button>
              {#if affiliation.title}· <bdi>{affiliation.title}</bdi>{/if}
              <small>Agreed by both sides, with a verified organisation.</small>
            </dd>
          </div>
        {/each}
      </dl>
    </details>
  {/if}

  {#if own && depth.value}
    <details class="owner">
    <summary>Focus, pages and safety</summary>
    <nav class="panels" aria-label="Your identity">
      {#each [["focus", "Focus"], ["settings", "Identity settings"], ["pages", "Pages and affiliations"], ["safety", "Blocked and muted"], ["verification", "Verification"]] as [id, label]}
        <button class="act" class:on={panel === id} type="button" aria-expanded={panel === id} onclick={() => openPanel(id)}>
          {label}
        </button>
      {/each}
    </nav>

    {#if panel === "focus"}
      <div class="domain-card">
        {#if focus.state === "loading"}<SectionState kind="loading" rows={2} />
        {:else if focus.state === "error"}
          {@render failure("Focus did not load", focus.error, () => load((v) => (focus = v), () => identityApi.focus(), requests.capture()))}
        {:else if focus.value}
          <p><strong>Focus: {focusLabel(focus.value)}</strong></p>
          <p class="note">
            Invisible masks your presence everywhere. Idle keeps you shown as Idle while you are
            active. The web does not hold a presence connection open, so it can read Offline
            here even while this tab is open.
          </p>
          <div class="row-actions">
            <button class="act" class:on={focus.value.invisible} type="button" aria-pressed={focus.value.invisible}
              disabled={!!busy} onclick={() => setFocus({ invisible: !focus.value?.invisible })}>
              Invisible {focus.value.invisible ? "on" : "off"}
            </button>
            <button class="act" class:on={focus.value.idlePinned} type="button" aria-pressed={focus.value.idlePinned}
              disabled={!!busy} onclick={() => setFocus({ idlePinned: !focus.value?.idlePinned })}>
              Idle {focus.value.idlePinned ? "pinned" : "not pinned"}
            </button>
          </div>
        {/if}
      </div>
    {:else if panel === "settings"}
      <form class="domain-card" onsubmit={saveSettings}>
        <div class="field">
          <label for="identity-pronouns">Pronouns</label>
          <input id="identity-pronouns" maxlength="80" bind:value={pronouns} />
        </div>
        <div class="field">
          <label for="identity-visibility">Who can see this identity</label>
          <select id="identity-visibility" bind:value={visibility}>
            <option value="public">Everyone</option>
            <option value="followers">People who follow you</option>
            <option value="private">Only you</option>
            {#if visibility === "teams"}<option value="teams">Restricted (current setting)</option>{/if}
          </select>
        </div>
        {#if publicLikes !== null}
          <label class="check">
            <input type="checkbox" checked={publicLikes === true} onchange={(e) => (publicLikes = e.currentTarget.checked)} />
            Show the posts you like on your identity
          </label>
        {/if}
        <p class="note">Saved to your account. Your name, bio, location and website are in Edit above.</p>
        <div class="row-actions">
          <button class="act primary" type="submit" disabled={!!busy}>{busy === "settings" ? "Saving…" : "Save"}</button>
          <button class="act" type="button" disabled={!!busy} onclick={retryDepth}>Reload</button>
        </div>
      </form>
    {:else if panel === "pages"}
      <div class="domain-card">
        <h3>Your pages</h3>
        {#if pages.state === "loading"}<SectionState kind="loading" rows={2} />
        {:else if pages.state === "error"}
          {@render failure("Pages did not load", pages.error, () => load((v) => (pages = v), () => identityApi.pages(), requests.capture()))}
        {:else if pages.value?.length}
          <ul class="rows">
            {#each pages.value as page (page.actorId)}
              <li>
                <span><strong><bdi>{page.displayName}</bdi></strong> <small>@{page.handle} · {page.category} · {page.access}</small></span>
                <button class="act" type="button" onclick={() => onIdentity(page.handle)}>Open</button>
              </li>
            {/each}
          </ul>
          <p class="note">The web acts as your primary identity, so a page opens to read here; acting as it is in the app.</p>
        {:else if pages.value}<p class="note">No pages yet.</p>{/if}

        <h3>Waiting on you</h3>
        {#if invites.state === "loading"}<SectionState kind="loading" rows={1} />
        {:else if invites.state === "error"}
          {@render failure("Invites did not load", invites.error, () => load((v) => (invites = v), () => identityApi.affiliationInvites(), requests.capture()))}
        {:else if invites.value?.length}
          <ul class="rows">
            {#each invites.value as invite (invite.affiliationId)}
              <li>
                <span>
                  <strong><bdi>{invite.pageDisplayName}</bdi></strong>
                  <small>
                    {#if invite.title}<bdi>{invite.title}</bdi> · {/if}
                    {invite.invitedBy === "page" ? "the page invited you" : invite.personHandle ? `@${invite.personHandle} asked to be affiliated` : "affiliation request"}
                  </small>
                </span>
                <span class="row-actions">
                  <button class="act primary" type="button" disabled={!!busy} onclick={() => decide(invite, true)}>Accept</button>
                  <button class="act" type="button" disabled={!!busy} onclick={() => decide(invite, false)}>Decline</button>
                </span>
              </li>
            {/each}
          </ul>
        {:else if invites.value}<p class="note">No affiliation invites waiting.</p>{/if}

        <h3>Your affiliations</h3>
        {#if affiliations.state === "loading"}<SectionState kind="loading" rows={2} />
        {:else if affiliations.state === "error"}
          {@render failure("Affiliations did not load", affiliations.error, () => load((v) => (affiliations = v), () => identityApi.affiliations(), requests.capture()))}
        {:else if affiliations.value?.length}
          <ul class="rows">
            {#each affiliations.value as affiliation (affiliation.affiliationId)}
              <li>
                <span>
                  <strong><bdi>{affiliation.pageDisplayName}</bdi></strong>
                  <small>{#if affiliation.title}<bdi>{affiliation.title}</bdi> · {/if}{affiliationStateLabel(affiliation.state)}{affiliation.personHidden ? " · hidden by you" : ""}</small>
                </span>
                {#if affiliation.pageHandle}
                  <button class="act" type="button" onclick={() => onIdentity(affiliation.pageHandle)}>Open</button>
                {/if}
              </li>
            {/each}
          </ul>
        {:else if affiliations.value}<p class="note">No affiliations yet.</p>{/if}
      </div>
    {:else if panel === "safety"}
      <div class="domain-card">
        <h3>Blocked</h3>
        {@render relationList("blocks", blocks, "You have not blocked anyone.", () => load((v) => (blocks = v), () => identityApi.blocks(), requests.capture()))}
        <h3>Muted</h3>
        {@render relationList("mutes", mutes, "You have not muted anyone.", () => load((v) => (mutes = v), () => identityApi.mutes(), requests.capture()))}
      </div>
    {:else if panel === "verification"}
      <div class="domain-card">
        {#if verification.state === "loading"}<SectionState kind="loading" rows={2} />
        {:else if verification.state === "error"}
          {@render failure("Verification did not load", verification.error, () => load((v) => (verification = v), () => identityApi.verification(), requests.capture()))}
        {:else if verification.value}
          {@const current = verification.value}
          <p><strong>{verificationLabel(current.status)}</strong>
            {#if current.type}<small> · {VERIFICATION_TYPES.find((t) => t.id === current.type)?.label ?? current.type}</small>{/if}
          </p>
          {#if current.reverificationDueAt}
            <p class="note">Reverification due {longDate(current.reverificationDueAt)}.</p>
          {/if}
          {#each current.applications as application (application.applicationId)}
            <p class="note">
              {verificationLabel(application.state)} · {longDate(application.createdAt)}
              {#if application.reviewReason}<br /><bdi>{application.reviewReason}</bdi>{/if}
            </p>
          {/each}
          {#if canApplyForVerification(current)}
            <form onsubmit={applyForVerification}>
              <div class="field">
                <label for="verification-type">Verify as</label>
                <select id="verification-type" bind:value={applicationType}>
                  {#each VERIFICATION_TYPES as type}<option value={type.id}>{type.label}</option>{/each}
                </select>
              </div>
              <div class="field">
                <label for="verification-statement">Statement <small>optional, {applicationStatement.length} / 1000</small></label>
                <textarea id="verification-statement" rows="3" maxlength="1000" bind:value={applicationStatement}></textarea>
              </div>
              <p class="note">No documents are collected here, and verification is never sold.</p>
              <button class="act primary" type="submit" disabled={!!busy}>
                {busy === "verification" ? "Sending…" : "Send application"}
              </button>
            </form>
          {/if}
        {/if}
      </div>
    {/if}
    </details>
  {/if}

  {#if notice}<p class="notice" role="status">{notice}</p>{/if}
  {#if actionError}<p class="error" role="alert">{actionError}</p>{/if}
</section>

<style>
  .extra { display: grid; gap: 0.5rem; padding-block: 0.5rem 0; }
  .owner { border-block-end: 0.5px solid var(--separator); }
  .owner > summary { min-block-size: 52px; font-size: 0.9375rem; }
  .safety { padding-block: 0.25rem; }
  .kind, .links, .safety, .panels, .row-actions {
    display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; margin: 0;
  }
  /* R3: kind is a quiet line, doors are settings rows, nothing here is a
     bordered card or a pill stack (map-3 delta 6). */
  .chip { color: var(--text-2); font-size: 0.8125rem; font-weight: 600; }
  .panels { display: grid; gap: 0; }
  .panels .act {
    display: flex; align-items: center; justify-content: space-between;
    min-block-size: 52px; padding: 0 4px; border: 0; border-radius: 0;
    border-block-end: 0.5px solid var(--separator); background: none;
    font-size: 0.9375rem; text-align: start;
  }
  .panels .act::after { content: "›"; color: var(--text-3); font-size: 1.25rem; }
  .panels .act.on { background: none; color: var(--accent-strong); }
  .page-about { margin: 0; color: var(--text-2); overflow-wrap: anywhere; }
  .links { list-style: none; padding: 0; }
  .links a {
    display: inline-flex; align-items: center; min-block-size: 44px;
    padding-inline: 0.5rem; color: var(--accent-strong); font-weight: 600;
    overflow-wrap: anywhere;
  }
  .act, .text-act {
    min-block-size: 44px; min-inline-size: 44px; cursor: pointer;
    font: inherit; font-weight: 600; color: var(--text-1);
  }
  .act {
    padding: 0.5rem 0.9rem; border: 1px solid var(--separator);
    border-radius: 999px; background: var(--surface);
  }
  .act.on { background: var(--tint); border-color: var(--accent); }
  .act.primary { background: var(--accent-strong); color: var(--on-accent); border-color: transparent; }
  .act.danger { color: var(--danger); border-color: var(--danger); }
  .act:disabled { opacity: 0.55; cursor: default; }
  .act:focus-visible, .text-act:focus-visible, summary:focus-visible,
  input:focus-visible, select:focus-visible, textarea:focus-visible, a:focus-visible {
    outline: 3px solid var(--accent); outline-offset: 2px;
  }
  .text-act { padding: 0; border: 0; background: none; color: var(--accent-strong); }
  .about { border-block-end: 0.5px solid var(--separator); }
  .domain-card { padding-block: 0.75rem 1rem; }
  summary { min-block-size: 44px; display: flex; align-items: center; cursor: pointer; font-weight: 700; }
  dl { display: grid; gap: 0.6rem; margin: 0.5rem 0 0; }
  dl div { display: grid; grid-template-columns: minmax(7rem, 10rem) 1fr; gap: 0.75rem; }
  dt { color: var(--text-3); font-weight: 600; }
  dd { margin: 0; overflow-wrap: anywhere; }
  dd small, li small { display: block; color: var(--text-3); }
  .domain-card { display: grid; gap: 0.75rem; }
  .domain-card h3, .domain-card p { margin: 0; }
  .note { color: var(--text-2); margin: 0; }
  .notice { color: var(--success); margin: 0; font-weight: 600; }
  .error { color: var(--danger); margin: 0; font-weight: 600; }
  .rows { list-style: none; display: grid; gap: 0.5rem; margin: 0; padding: 0; }
  .rows li {
    display: flex; flex-wrap: wrap; gap: 0.75rem; align-items: center;
    justify-content: space-between; padding-block: 0.4rem;
    border-block-end: 1px solid var(--separator); overflow-wrap: anywhere;
  }
  .field { display: grid; gap: 0.35rem; }
  .field label { font-weight: 600; }
  input, select, textarea {
    font: inherit; color: var(--text-1); background: var(--canvas);
    border: 1px solid var(--separator); border-radius: var(--radius-s);
    min-block-size: 44px; padding: 0.55rem 0.7rem; box-sizing: border-box; max-inline-size: 100%;
  }
  .check { display: flex; gap: 0.6rem; align-items: center; min-block-size: 44px; }
  .check input { min-block-size: 24px; inline-size: 24px; }
  @media (max-width: 34rem) { dl div { grid-template-columns: 1fr; gap: 0.15rem; } }
</style>
