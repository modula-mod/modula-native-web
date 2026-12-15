<script lang="ts">
  import { onMount } from "svelte";
  import { session } from "./session.svelte";
  import { link, links, guide } from "./studio.svelte";
  import Icon from "./StudioIcon.svelte";

  type Board = {
    profile: { displayName: string; biography: string; website: string | null; status: string } | null;
    programme: { state: string; stateReason: string | null } | null;
    organisations: { organisationId: string; slug: string; displayName: string; role: string; state: string }[];
    counts: { products: number; builds: number; releases: number; pendingReviews: number };
  };
  type Publisher = {
    publisherId: string; displayName: string; status: string;
    namespaces: { namespace: string; verified: boolean }[];
  };
  type Grant = {
    grantId: string; publisherId: string; state: string;
    firstPartyAuthorized: boolean; validUntil: string; grantKind: string;
  };

  let { handle }: { handle: string } = $props();
  let operatorLinks = $derived(links(handle).filter(item => ["accounts", "builders", "grants"].includes(item.id)));
  let board = $state<Board | null>(null);
  let publishers = $state<Publisher[] | null>(null);
  let grants = $state<Grant[] | null>(null);
  let busy = $state(false);
  let error = $state("");
  let notice = $state("");
  let displayName = $state("");
  let biography = $state("");
  let website = $state("");
  let publisherId = $state("");
  let publisherName = $state("");
  let claimFor = $state("");
  let namespace = $state("");
  let slug = $state("");
  let organisationName = $state("");
  let membership = $derived(board?.programme?.state ?? "NOT_ENROLLED");
  let canEnrol = $derived(board?.profile?.status === "ACTIVE" && membership === "NOT_ENROLLED");

  async function loadBoard() {
    board = await session.authedJson<Board>("/v1/developer/board");
    displayName = board.profile?.displayName ?? "";
    biography = board.profile?.biography ?? "";
    website = board.profile?.website ?? "";
  }

  async function loadPublishers() {
    publishers = await session.authedJson<Publisher[]>("/v1/developer/publishers");
    if (!publishers.some(item => item.publisherId === claimFor)) claimFor = publishers[0]?.publisherId ?? "";
  }

  async function refresh() {
    if (busy) return;
    busy = true;
    error = ""; notice = "";
    board = null; publishers = null; grants = null;
    // Membership remains usable if publisher inventory or grant history is unavailable.
    const [result] = await Promise.allSettled([
      loadBoard(), loadPublishers(),
      session.authedJson<Grant[]>("/v1/developer/signing-grants").then(rows => { grants = rows; }),
    ]);
    if (result.status === "rejected") error = "Could not load your developer profile and membership. Try refreshing.";
    busy = false;
  }
  onMount(() => { void refresh(); });

  async function save(path: string, data: object, success: string, after: () => Promise<void>, method = "POST") {
    if (busy || !board) return;
    busy = true; error = ""; notice = "";
    try {
      await session.authedFetch("/v1/developer/" + path, { method, body: JSON.stringify(data) });
      notice = success;
      try { await after(); }
      catch {
        if (path.startsWith("publishers")) publishers = null;
        else board = null;
        error = "The change was saved. Refresh to see the latest details.";
      }
    } catch (caught) {
      error = caught instanceof Error ? caught.message : "The change could not be saved.";
    } finally { busy = false; }
  }

  function saveProfile(event: SubmitEvent) {
    event.preventDefault();
    if (!displayName.trim()) return;
    return save("profile", { displayName: displayName.trim(), biography: biography.trim(), website: website.trim() },
      "Your developer profile was saved.", loadBoard, "PUT");
  }

  function enrol() {
    if (!canEnrol) return;
    return save("programme/enrol", {}, "Enrolment submitted for review.", loadBoard);
  }

  function registerPublisher(event: SubmitEvent) {
    event.preventDefault();
    const id = publisherId.trim().toLowerCase();
    return save("publishers", { publisherId: id, displayName: publisherName.trim() },
      "Publisher registered for review.", async () => {
        publisherId = ""; publisherName = ""; claimFor = id;
        await loadPublishers();
      });
  }

  function requestNamespace(event: SubmitEvent) {
    event.preventDefault();
    if (!publishers?.some(item => item.publisherId === claimFor)) return;
    return save("publishers/" + encodeURIComponent(claimFor) + "/namespaces",
      { namespace: namespace.trim().toLowerCase() }, "Namespace submitted for verification.",
      async () => { namespace = ""; await loadPublishers(); });
  }

  function createOrganisation(event: SubmitEvent) {
    event.preventDefault();
    return save("organisations", { slug: slug.trim().toLowerCase(), displayName: organisationName.trim() },
      "Organisation created.", async () => { slug = ""; organisationName = ""; await loadBoard(); });
  }

  function accept(id: string) {
    if (!board?.organisations.some(item => item.organisationId === id && item.state === "INVITED")) return;
    return save("organisations/" + encodeURIComponent(id) + "/invitations/accept", {},
      "Invitation accepted.", async () => {
        await loadBoard();
        publishers = null;
        await loadPublishers().catch(() => { publishers = null; });
      });
  }
</script>

<div class="row-between">
  <div class="row-wrap"><strong>@{handle}</strong><a href={guide}>Step-by-step guide</a></div>
  <button class="button-secondary" type="button" disabled={busy} onclick={refresh}><Icon name="refresh" /> Refresh status</button>
</div>
{#if error}<p class="banner banner-error" role="alert">{error}</p>{/if}
{#if notice}<p class="banner banner-success" role="status">{notice}</p>{/if}
{#if busy && !board}<p role="status">Loading your membership…</p>{/if}

{#if board}
  <div class="workbench-grid">
    <section class="card stack" aria-label="Developer profile">
      <div class="row-between"><h2>Developer profile</h2><span class="pill">{board.profile?.status ?? "Not set up"}</span></div>
      <p>Choose the public name people will see on your developer profile.</p>
      <form class="stack" onsubmit={saveProfile}>
        <div class="field"><label for="profile-name">Display name</label><input id="profile-name" bind:value={displayName} maxlength="120" required /></div>
        <div class="field"><label for="profile-bio">Biography (optional)</label><textarea id="profile-bio" bind:value={biography} maxlength="2000"></textarea></div>
        <div class="field"><label for="profile-site">Website (optional)</label><input id="profile-site" type="url" pattern="https://.+" bind:value={website} placeholder="https://" maxlength="2048" /></div>
        <button class={board.profile ? "button-secondary" : "button-primary button-inline"} disabled={busy || !displayName.trim()}>{board.profile ? "Save my profile" : "Create my profile"}</button>
      </form>
    </section>
    <section class="card stack" aria-label="My membership">
      <div class="row-between">
        <h2>{membership === "ACTIVE" ? "Membership active" : membership === "PENDING" ? "Application pending" : "My membership"}</h2>
        {#if membership === "ACTIVE"}<Icon name="check" />
        {:else if membership !== "PENDING"}<span class="pill">{membership === "NOT_ENROLLED" ? "Not enrolled" : membership}</span>{/if}
      </div>
      {#if membership === "ACTIVE"}
        <p>You’re already enrolled. Choose a publisher to prepare a draft. Signing needs a separate grant.</p>
        <a class="button-primary button-inline" href={link("publishing")}>Manage products and releases <Icon name="arrow" /></a>
      {:else if membership === "PENDING"}
        <p>An operator will review your application. Use Refresh status to check their decision.</p>
      {:else if membership === "NOT_ENROLLED"}
        <p>{!board.profile ? "Create your profile first, then submit your application here." : canEnrol ? "Apply for membership as @" + handle + ". Another operator reviews the application." : "Your profile needs to be active before you can apply. Contact a programme operator."}</p>
        <button type="button" class="button-primary button-inline" onclick={enrol} disabled={busy || !canEnrol}>Enrol in Builder Programme</button>
      {:else}
        <p>Contact a programme operator about your current membership before requesting signing access.</p>
      {/if}
      {#if board.programme?.stateReason}<p class="small muted">{board.programme.stateReason}</p>{/if}
      <dl class="kv">
        <dt>Products</dt><dd>{board.counts.products}</dd>
        <dt>Builds</dt><dd>{board.counts.builds}</dd>
        <dt>Releases</dt><dd>{board.counts.releases}</dd>
        <dt>Signing grants</dt><dd>{grants ? grants.filter(grant => grant.state === "ACTIVE").length + " active" : "Unavailable"}</dd>
      </dl>
      {#if grants?.length}
        <details><summary>My grant history</summary>
          <ul class="list">{#each grants as grant (grant.grantId)}
            <li class="list-row"><span>{grant.publisherId} · {grant.state} · {grant.grantKind}{grant.firstPartyAuthorized ? " · first-party" : ""}</span><small>Valid until {new Date(grant.validUntil).toLocaleDateString()}</small></li>
          {/each}</ul>
        </details>
      {/if}
    </section>
  </div>

  {#if operatorLinks.length}
    <section class="card stack" aria-label="Programme administration">
      <h2>Manage other builders</h2>
      <p>Find an account, review applications or manage signing access. Use your own authenticator when prompted.</p>
      <div class="row-wrap">
        {#each operatorLinks as item}<a class="button-secondary" href={link(item.id)}>{item.label}<Icon name="arrow" /></a>{/each}
      </div>
    </section>
  {/if}

  <section class="card stack" aria-label="Publishers">
    <h2>Publishers</h2>
    <p>Use an existing publisher or register one. An operator must verify your namespace before signing.</p>
    {#if publishers}
      <ul class="list">
        {#each publishers as publisher (publisher.publisherId)}
          <li class="list-row">
            <div><strong>{publisher.displayName}</strong> · {publisher.publisherId}
              {#each publisher.namespaces as item}<div class="small muted">{item.namespace} · {item.verified ? "Verified" : "Unverified"}</div>{/each}
            </div>
            <span class="pill">{publisher.status}</span>
          </li>
        {:else}<li>No publisher linked to your account yet.</li>{/each}
      </ul>
      <details>
        <summary>Register a publisher</summary>
        <form class="workbench-form-grid" onsubmit={registerPublisher}>
          <div class="field"><label for="publisher-id">Publisher ID</label><input id="publisher-id" bind:value={publisherId} minlength="3" maxlength="120" placeholder="my-studio" required /></div>
          <div class="field"><label for="publisher-name">Publisher name</label><input id="publisher-name" bind:value={publisherName} maxlength="120" required /></div>
          <button class="button-secondary" disabled={busy || !publisherId.trim() || !publisherName.trim()}>Register publisher</button>
        </form>
      </details>
      {#if publishers.length}
        <details>
          <summary>Request a namespace</summary>
          <form class="workbench-form-grid" onsubmit={requestNamespace}>
            <div class="field"><label for="claim-for">Publisher</label><select id="claim-for" bind:value={claimFor} required>
              {#each publishers as publisher}<option value={publisher.publisherId}>{publisher.displayName} · {publisher.publisherId}</option>{/each}
            </select></div>
            <div class="field"><label for="namespace">Namespace</label><input id="namespace" bind:value={namespace} placeholder="com.example" maxlength="180" required /></div>
            <button class="button-secondary" disabled={busy || !claimFor || !namespace.trim()}>Request verification</button>
          </form>
        </details>
      {/if}
    {:else}<p>Publisher details are unavailable. Try Refresh status.</p>{/if}
  </section>

  <section class="card stack" aria-label="Organisations">
    <h2>Organisations</h2>
    <ul class="list">
      {#each board.organisations as org (org.organisationId)}
        <li class="list-row">
          <div><strong>{org.displayName}</strong> · {org.slug}<div class="small muted">{org.role} · {org.state}</div></div>
          {#if org.state === "INVITED"}<button class="button-secondary" type="button" disabled={busy} onclick={() => accept(org.organisationId)}>Accept invitation</button>{/if}
        </li>
      {:else}<li>No memberships or invitations.</li>{/each}
    </ul>
    <details>
      <summary>Create an organisation</summary>
      <form class="workbench-form-grid" onsubmit={createOrganisation}>
        <div class="field"><label for="org-name">Organisation name</label><input id="org-name" bind:value={organisationName} maxlength="120" required /></div>
        <div class="field"><label for="org-slug">Organisation slug</label><input id="org-slug" bind:value={slug} minlength="3" maxlength="63" placeholder="my-team" required /></div>
        <button class="button-secondary" disabled={busy || !organisationName.trim() || !slug.trim()}>Create organisation</button>
      </form>
    </details>
  </section>
{/if}
<style>
  .card { align-content: start; }
  .card > .row-between { margin-bottom: 6px; }
  h2 { margin: 0; }
  form.workbench-form-grid { margin-top: 16px; }
</style>
