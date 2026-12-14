<script lang="ts">
  import { link, home, links } from "../../../lib/studio.svelte";
  import { session } from "../../../lib/session.svelte";
  import Icon from "../../../lib/StudioIcon.svelte";

  const steps = [
    ["Everyone", "Sign in to Modula", "Use your own email address and password. Keep this tab open while you work. Refreshing the page signs you out.", "overview", "Open signing"],
    ["Operator", "Confirm your identity", "In Security, choose Set up an authenticator if this is your first time. Scan the QR code, enter the six digits and save the recovery codes privately. Confirm a fresh code before a sensitive action.", "security", "Open security"],
    ["Builder", "Create a developer profile", "Open Builder Programme. Enter your public display name, add a biography if you like and save the profile.", "programme", "Edit my profile"],
    ["Operator", "Give someone a profile", "As the founder, open Accounts and confirm your identity. Enter the full handle and choose Find account. Check the handle and account ID. Under Profile, enter a display name and reason, then choose Create developer profile. Existing profiles stay with their owners.", "accounts", "Find an account"],
    ["Builder", "Request membership", "In Builder Programme, choose Enrol in Builder Programme. Your request will show as pending until another operator reviews it. A developer profile alone does not grant signing access.", "programme", "Open Builder Programme"],
    ["Operator", "Review the application", "Find the pending request in Builder governance. Check the account ID and record the reason. Choose Activate if the builder is eligible. Review publisher ownership and verify the namespace before assigning signing access.", "builders", "Review memberships"],
    ["Builder", "Register a publisher", "In Builder Programme, check Publishers for an existing link. If you need a new publisher, register one and request a namespace such as com.example. Ask an operator to verify ownership before requesting signing access.", "programme", "View publishers"],
    ["Builder", "Create a product", "Under Products and source control, select modula.product.json to fill in the draft or enter its details manually. Check the publisher, ID, kind and visibility before saving. Choose Game for GUBIC.", "publishing", "Open products"],
    ["Builder", "Connect GitHub", "Select the draft. Enter the repository and branch and choose Connect source. Commit the exact proof shown at .well-known/modula-signing-source.json on that branch. Ask another operator to verify it.", "publishing", "Connect a source"],
    ["Operator", "Verify and activate", "In Builder governance, enter the product ID and source connection ID. Check the repository proof. The owner must request activation in My publishing. Review that request, record your reason and approve it when eligible.", "builders", "Open governance"],
    ["Operator", "Issue signing access", "Choose Signing grants. Verify the publisher and builder IDs. Select first-party authority only for eligible Modula releases. The first third-party grant is a 30-day trial. Standard grants run for 365 days. Enter a reason and confirm. You cannot grant to yourself.", "grants", "Manage grants"],
    ["Builder", "Validate the release", "Publish the tagged package and provenance to the registered GitHub repository. In My publishing, choose Find GitHub releases and select Use release. Create the job and select Validate release. Refresh the job and send its ID to the approver.", "publishing", "Open release jobs"],
    ["Approver", "Check the exact candidate", "Confirm your identity and load the job ID. Check its source commit, package digest, evidence and permission changes. Approve only the exact candidate you reviewed. If it changes, invalidate the old approval and have the builder validate again.", "approval", "Review a release"],
    ["Builder", "Request a signature", "Refresh the approved job. Review the permission changes, tick the acknowledgement and choose Request online signature. Wait for the independent verification receipt. The signing key stays in Vault.", "publishing", "Open release jobs"],
    ["Builder", "Publish and test", "Check the receipt, confirm the publish action and refresh the job until it shows published. Have a different eligible account install and open the product through Product Hub on a physical device.", "publishing", "Open publication"],
    ["Builder", "Optional · Invite testers", "Choose a product, set a lifetime of 1–90 days and choose how many accounts can redeem the code. Copy it immediately and share it privately with the product ID. Revoking the code stops new redemptions. It does not remove existing access.", "codes", "Manage codes"],
  ] as const;
  let filter = $state("All");
  let search = $state("");
  let visible = $derived(steps.map(([role,title,detail,id,action],i) => ({role,title,detail,id,action,number:i+1}))
    .filter(s => (filter === "All" || s.role === filter || s.role === "Everyone") &&
      (s.title + " " + s.detail).toLowerCase().includes(search.trim().toLowerCase())));
  let handle = $derived(session.snapshot.account?.primaryHandle?.toLowerCase() ?? "");
</script>

<svelte:head><title>Step-by-step guide · Modula Signing</title></svelte:head>

<div class="workbench stack guide">
  <header class="workbench-heading">
    <h1>Step-by-step guide</h1>
    <p class="subtitle">Follow a release from developer setup to installation. Choose a role to focus on your part.</p>
  </header>
  <div class="field"><label for="guide-search">Search steps</label><input id="guide-search" type="search" bind:value={search} placeholder="Try profile, activation or signature" /></div>
  <nav class="tabs" aria-label="Filter by role">
    {#each ["All", "Builder", "Operator", "Approver"] as role}
      <button type="button" aria-pressed={filter === role} onclick={() => (filter = role)}>{role}</button>
    {/each}
  </nav>
  <ol>
    {#each visible as step (step.number)}
      <li class="card">
        <span class="tile-icon">{String(step.number).padStart(2,"0")}</span>
        <div>
          <span class="overline">{step.role}</span>
          <h2>{step.title}</h2>
          <p>{step.detail}</p>
          {#if !handle || links(handle).some(item => item.id === step.id)}
            <a href={link(step.id)}>{step.action}<Icon name="arrow" size={16}/></a>
          {/if}
        </div>
      </li>
    {:else}
      <li>No matching steps. Try a different role or search.</li>
    {/each}
  </ol>
  <a href={home}>Return to signing</a>
</div>

<style>
  .guide { max-width: 860px; margin: auto; }
  ol { padding: 0; list-style: none; }
  li { display: flex; gap: 18px; align-items: flex-start; }
  h2 { margin-top: 6px; }
  a { display: inline-flex; gap: 8px; align-items: center; }
  @media(max-width: 500px) { li { gap: 10px; } .tile-icon { width: 30px; height: 30px; } }
</style>
