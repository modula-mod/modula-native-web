<script lang="ts">
  const steps = [
    { title: "Sign in as yourself", role: "Everyone", detail: "Use your own GreenField account. The person who builds, the person who grants authority, and the release approver must use their own sign-ins.", href: "/sign-in", action: "Sign in" },
    { title: "Set up strong authentication", role: "Operator or approver", detail: "Enable a passkey or authenticator in Security. Before a sensitive action, enter a fresh authenticator code. The confirmation lasts 15 minutes.", href: "/signing?tab=security", action: "Open Security" },
    { title: "Create a developer profile", role: "Builder", detail: "In My publishing, enter your display name and save. This creates your own profile under your own account.", href: "/signing?tab=publishing", action: "Open My publishing" },
    { title: "Join the Builder Programme", role: "Builder, then another operator", detail: "The builder clicks Enrol. A different operator checks the request and activates membership in Builder governance. An operator cannot approve their own enrolment.", href: "/signing?tab=builders", action: "Open governance" },
    { title: "Set up a publisher and product", role: "Builder", detail: "Select your publisher. Create a draft module, panel, or other supported product. Record the exact product ID and the GitHub repository that will hold its source.", href: "/signing?tab=publishing", action: "Open products" },
    { title: "Prove repository and namespace control", role: "Builder, then another operator", detail: "Connect the GitHub source, commit the displayed control proof on its selected branch, and ask an operator to verify it. The operator also verifies the reserved namespace and publisher ownership.", href: "/signing?tab=builders", action: "Open verification" },
    { title: "Request product activation", role: "Builder, then another operator", detail: "The owner requests activation and explains why. Another operator reviews and approves it. The product must be ACTIVE before an online signature is requested.", href: "/signing?tab=publishing", action: "Open product requests" },
    { title: "Issue a bounded signing grant", role: "Grantor", detail: "A grantor opens Signing grants, enters the builder's account ID and publisher, chooses explicit first-party authority only when eligible, and records an audit reason. A third party's first grant is probationary for 30 days. Nobody may grant to themselves.", href: "/signing?tab=grants", action: "Open grants" },
    { title: "Submit an immutable release", role: "Builder", detail: "Upload a release and its provenance to the registered GitHub repository. Create a release job for its tag, then click Validate. Check the source commit, artifact digest and permission changes.", href: "/signing?tab=publishing", action: "Open release jobs" },
    { title: "Approve the exact candidate", role: "Authorized approver", detail: "The approver opens the job, reviews its exact facts and SHA-256 digest, records a review evidence reference, and approves those bytes. An old approval must be invalidated and the job validated again before replacement. The creator and signing requester cannot approve their own release.", href: "/signing?tab=approval", action: "Open approval" },
    { title: "Request Vault-backed signing", role: "Builder", detail: "The builder opens the approved job, acknowledges permission changes, and requests an online signature. Wait for the independent verification receipt; an approval alone does not publish the release.", href: "/signing?tab=publishing", action: "Open signing" },
    { title: "Publish and install", role: "Builder and recipient", detail: "After the receipt is verified, request publication. Refresh until the registry shows published, then retrieve and install the product through Product Hub on a physical device.", href: "/signing?tab=publishing", action: "Open publication" },
  ];
</script>

<svelte:head><title>Signing guide — Modula</title></svelte:head>
<div class="workbench stack">
  <header class="workbench-heading"><span class="workbench-eyebrow">MODULA · STEP-BY-STEP</span><h1>Publish with online signing</h1><p class="subtitle">Follow these steps in order. Each action goes through the account and authority shown beside it.</p><a class="button-secondary" href="/signing">Back to signing workbench</a></header>
  <ol class="workbench-grid guide-steps">
    {#each steps as step, index}
      <li class="card stack"><span class="workbench-step">STEP {String(index + 1).padStart(2, "0")} · {step.role.toUpperCase()}</span><h2>{step.title}</h2><p>{step.detail}</p><a class="button-secondary" href={step.href}>{step.action}</a></li>
    {/each}
  </ol>
  <p class="workbench-footnote">This guide describes the governed release-job path. Keys remain in Vault; the page never holds a private signing key.</p>
</div>

<style>
  .guide-steps { list-style: none; padding: 0; margin: 0; }
  .guide-steps .card { display: flex; flex-direction: column; }
  .guide-steps .button-secondary { align-self: flex-start; margin-top: auto; }
</style>
