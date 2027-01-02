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
    ["Builder", "Create a module or panel", "In My publishing, choose Create a module or panel. Pick the surface, publisher and a unique product ID. Enter a title, owner/repository, a version such as 0.1.0-beta.1 and one checklist item per line. Build a private package and download the checked .modula file.", "publishing", "Open creator"],
    ["Builder", "Choose who can install", "Choose Set up this product. Keep Private for your team or select Beta to invite testers by code. Save the draft, connect the private GitHub repository and complete activation. For an existing product, check the selected source and audience.", "publishing", "Set up a product"],
    ["Builder", "Load a product manifest", "In My publishing, choose Fill from modula.product.json or a product list. Select a manifest or one list of up to 20 products. Use Release list to switch between them. Check each ID, publisher, kind and runtime. Keep test builds private. Save each draft separately before switching. Select existing products instead of creating duplicates.", "publishing", "Load a manifest"],
    ["Builder", "Check a React Native build", "In Packages, choose your .modula file under Check a React Native package. Check the version and the sizes for iOS, Android and web. Compare the package SHA-256 with the builder’s copy. Stop on any mismatch. This local check does not sign, publish or install a build.", "packages", "Check a React Native package"],
    ["Tester", "Try a private iOS build", "In Create a module or panel, turn on iPhone test build and choose Build private package. Or select a trusted .modula in Packages. Compare the iOS hash. Choose Download iPhone test ZIP and extract it in Files. In your Debug app open Settings → Developer → Runtime → Local RN import. Choose Module or Panel to match the package. Select ios.jsbundle and ios-local-import.json together, then tap Open. Use Uninstall to remove the test copy. If Developer Studio shows Test on this iPhone, choose the .modula directly and review permissions before importing.", "packages", "Check iPhone test files"],
    ["Builder", "Connect GitHub", "Under Selected product choose the draft. Enter owner/repository and the default branch. Choose Connect source, then Download proof file. Commit the exact proof under .well-known/modula-signing-source.json on that branch. Keep the product and source connection IDs.", "publishing", "Connect a source"],
    ["Builder", "Request activation", "Choose Activate under Product request. Add a public reason, then choose Submit owner request. Give the product and source connection IDs to the operator.", "publishing", "Open product requests"],
    ["Operator", "Verify and activate", "In Builder governance, confirm your identity. Enter the product ID and source connection ID, add an audit reason and choose Verify GitHub control proof. In Product decisions, find the owner’s request, check the exact product, add a new reason and approve it if eligible.", "builders", "Open governance"],
    ["Operator", "Issue signing access", "In Signing grants, verify the publisher and builder account IDs. Only eligible Modula releases use first-party authority. A first third-party trial lasts 30 days. Standard grants run for 365 days. Enter a reason and select Issue bounded grant. You cannot grant to yourself.", "grants", "Manage grants"],
    ["Builder", "Build directly from main", "Open My publishing, choose your active private or beta product and find Build from main. The verified repository must contain the iOS, Android and web bundles. Choose Build private copy. Compare the commit and package hash. Save the .modula or download iPhone test files for a supported build. No GitHub release or tag is required.", "publishing", "Build from main"],
    ["Builder", "Submit a beta from main", "Check Beta from main for missing artwork, screenshots, release notes, support links and unsupported permissions. Commit the reviewed beta files and choose Check beta from main. Confirm your identity, review the exact digest and audience, then submit for independent approval. If the branch changes, check the new commit before submitting again.", "publishing", "Check a beta"],
    ["Builder", "Submit a Studio beta", "Return to Create a module or panel with the same details. Under Prepare a beta release, enter the support page and notes. Check the beta candidate. Confirm your identity, review the private repository, revision and digest, then submit. Studio creates a GitHub prerelease and opens the validation job. Continue with release approval.", "publishing", "Review a Studio beta"],
    ["Builder", "Check the release files", "Build the product using its repository instructions. In Packages select the original .tgz archive and its matching .provenance.json file. Choose Check files. Compare the repository, tag and full commit with the build. Stop on any mismatch.", "packages", "Check a package"],
    ["Builder", "Choose a GitHub release", "Attach both files to the release at the exact source tag. Only publish the GitHub release when ready for ingestion. In My publishing choose Find GitHub releases. Drafts are excluded. Select Use release, then Create release job. Choose Open job if one already exists.", "publishing", "Select the release"],
    ["Builder", "Validate the release", "Copy the job ID. Choose Validate release when available, then Refresh job. Check the source commit and SHA-256. Send the job ID and review evidence to the approver once the job awaits approval.", "publishing", "Check job status"],
    ["Approver", "Check the exact candidate", "In Release approval, confirm your identity, paste the job ID and choose Load candidate. Inspect the digest, candidate facts and permission changes. Record the evidence, tick the review box and choose Approve exact candidate only after your review. Never approve your own build.", "approval", "Review a release"],
    ["Founder", "Check Vault before signing", "Confirm your identity in Vault recovery and choose Check status. If the report says Sealed, have the custodians use the existing trusted Vault console. Keep key shares and Vault tokens out of this site. Check again after recovery.", "recovery", "Open Vault recovery"],
    ["Builder", "Request an online signature", "Refresh the approved job. Review the permission changes, tick the acknowledgement and choose Request online signature once. Refresh until independent verification returns a receipt. Stop if the identity, digest or version differs from the intended release.", "publishing", "Open release jobs"],
    ["Builder", "Publish the verified release", "Check the verified receipt and audience, tick the acknowledgement again and choose Request publication. Refresh until the job says published. Only the release authority can publish. Check the exact version in Product Hub.", "publishing", "Open publication"],
    ["Builder", "Invite a tester if needed", "Under Install codes choose a product and optionally a developer release ID. Set 1–90 days and 1–1,000 uses. Choose Create install code, copy it once and share it privately with the product ID. A code cannot sign a package or publish a draft.", "codes", "Manage codes"],
    ["Builder", "Prepare game dependencies", "For a game, check the engine and version listed in the product manifest. Each shared engine needs its own signed and published release. Register the game in Gubic and wait for catalogue review before sending it to testers.", "publishing", "Check my release"],
    ["Tester", "Check a device", "Open Packages and choose Check a device. Enter the product ID and exact release version, or check a matching pair of release files first. Select the platform and enter the Modula version on your device. Choose Check package plan. Review the download size and dependencies before opening Product Hub.", "packages", "Check a package plan"],
    ["Tester", "Install on another account", "Use an eligible second account. For an invitation, enter the product ID and code and choose Redeem code. In Modula, open Product Hub on a supported device, select the exact version and review its permissions. Install and enable it when offered. Check the result using the product-specific steps above.", "codes", "Redeem a code"],
    ["Tester", "Download the installed version", "Sign in here with the account that installed the product. In Packages choose Load installations. Match the ID and version, then choose Download .tgz. The browser checks the digest before saving. If access is blocked, review installation, permissions and trust in Product Hub.", "packages", "Download a package"],
  ] as const;
  const kinds = {
    "React Native": "Use the module SDK and build all three bundles. A declarative MPS 1.0 package cannot run as React Native. Keep MPS 1.1 builds private until the registry and production app both support verified installation.",
    Module: "Select Module. After installation, open the module, use a feature, close it and reopen it. Check the saved state.",
    Panel: "Select Panel. After installation, open a supported surface’s panel picker, add the panel and reopen that surface. If the picker has no entry, record the host and version.",
    Game: "Select Game for a game manifest. Confirm that the shared runtime is published and the Gubic catalogue entry is approved. On a supported device find it in Gubic, start a round and check that input works. Match Game module only to that manifest kind.",
    Other: "Match Kind to the manifest. Widgets, themes and add-ons each need a compatible host surface. Check the installed version in that surface before reporting success.",
  } as const;
  let kind = $state<keyof typeof kinds>("Module");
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
  <section class="card stack" aria-label="Choose a package type">
    <h2>What are you releasing?</h2>
    <div class="row-wrap">
      {#each Object.keys(kinds) as name}
        <button type="button" class="button-secondary" aria-pressed={kind === name} onclick={() => (kind = name as keyof typeof kinds)}>{name}</button>
      {/each}
    </div>
    <p aria-live="polite">{kinds[kind]}</p>
    <p class="small muted">A manifest fills in a draft. The archive and provenance supply the release bytes. Installation needs a verified release and a compatible device.</p>
    <div class="row-wrap">
      <a href={link("publishing")}>Load a product <Icon name="arrow" size={16}/></a>
      <a href={link("packages")}>Check or download files <Icon name="arrow" size={16}/></a>
    </div>
  </section>
  <div class="field"><label for="guide-search">Search steps</label><input id="guide-search" type="search" bind:value={search} placeholder="Try profile, activation or signature" /></div>
  <nav class="tabs" aria-label="Filter by role">
    {#each ["All", "Builder", "Operator", "Approver", "Founder", "Tester"] as role}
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
  .tabs { flex-wrap: wrap; }
  .card button[aria-pressed="true"] { border-color: var(--accent); color: var(--accent); }
  .guide { max-width: 860px; margin: auto; }
  ol { padding: 0; list-style: none; }
  li { display: flex; gap: 18px; align-items: flex-start; }
  h2 { margin-top: 6px; }
  a { display: inline-flex; gap: 8px; align-items: center; }
  @media(max-width: 500px) { li { gap: 10px; } .tile-icon { width: 30px; height: 30px; } }
</style>
