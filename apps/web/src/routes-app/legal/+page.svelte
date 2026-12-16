<script lang="ts">
  // Draft terms and privacy, readable without an account. The texts come
  // from the public legal contract exactly as the server states them —
  // plain text, never an HTML sink — and while no version is in effect
  // this page says so instead of dressing a draft up as terms.
  import { goto } from "$app/navigation";
  import { onMount } from "svelte";
  import Brand from "../../lib/app/Brand.svelte";
  import SectionState from "../../lib/app/SectionState.svelte";
  import { authFlowError } from "../../lib/app/domains/auth/auth";
  import {
    legalApi, nothingInForce, policyStatusLabel, type PolicyDoc, type PolicyText,
  } from "../../lib/app/domains/auth/legal";
  import { createLatestRequest } from "../../lib/app/domains/settings-families/families";

  let loadState = $state<"loading" | "ready" | "error">("loading");
  let error = $state("");
  let docs = $state<PolicyDoc[]>([]);
  let open = $state(""), text = $state<PolicyText | null>(null), textError = $state("");
  const latest = createLatestRequest();
  let docTitles = $state<Record<string, HTMLElement | undefined>>({});
  // "Draft" is only claimed once the server has actually said nothing is
  // in force; before that (and once a version is effective) the title
  // stays neutral instead of asserting a status nobody has stated.
  const draftOnly = $derived(loadState === "ready" && nothingInForce(docs));
  // Headings and control names must tell documents apart even if the
  // server returns the same title twice. Titles differing only by case,
  // whitespace (surrounding or internal runs) or unicode normalisation
  // form can sound the same, so they count as one title here. That
  // folding is for the grouping and collision key only: a unique title
  // stays exactly as stated, and duplicates get their position among
  // that title in list order, skipping any name a unique title (or an
  // earlier duplicate) already uses, compared the same folded way.
  // Punctuation and locale-specific casing are not folded. The
  // disambiguation itself uses no document id.
  const displayTitles = $derived.by(() => {
    const titleKey = (title: string) => title.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase().normalize("NFC");
    const counts = new Map<string, number>();
    for (const doc of docs) counts.set(titleKey(doc.title), (counts.get(titleKey(doc.title)) ?? 0) + 1);
    const taken = new Set(docs.filter((doc) => counts.get(titleKey(doc.title)) === 1).map((doc) => titleKey(doc.title)));
    const seen = new Map<string, number>();
    return docs.map((doc) => {
      const key = titleKey(doc.title);
      const count = counts.get(key) ?? 1;
      if (count === 1) return doc.title;
      const position = (seen.get(key) ?? 0) + 1;
      seen.set(key, position);
      let title = `${doc.title.trim()} (${position} of ${count})`;
      while (taken.has(titleKey(title))) title = `${title}, document ${position}`;
      taken.add(titleKey(title));
      return title;
    });
  });

  async function load() {
    loadState = "loading"; error = "";
    try {
      docs = await legalApi.policies();
      loadState = "ready";
    } catch (e) {
      error = authFlowError(e, "load");
      loadState = "error";
    }
  }
  async function loadText(id: string) {
    open = id; text = null; textError = "";
    const request = latest.begin();
    try {
      const loaded = await legalApi.policyText(id);
      if (latest.isCurrent(request)) text = loaded;
    } catch (e) {
      if (latest.isCurrent(request)) textError = authFlowError(e, "load");
    }
  }
  async function retry(id: string) {
    // Move focus to the document title first: starting the retry
    // unmounts the Try again button, and focus must not be lost to
    // the page body while the loading status is shown.
    docTitles[id]?.focus();
    await loadText(id);
  }
  async function read(id: string) {
    if (open === id) { open = ""; text = null; textError = ""; latest.invalidate(); return; }
    await loadText(id);
  }
  onMount(() => { void load(); });
</script>

<svelte:head><title>{draftOnly ? "Draft terms and privacy" : "Terms and privacy"} — modula</title></svelte:head>

<main class="legal-page">
  <section class="entry-card legal-card" aria-label={draftOnly ? "Draft terms and privacy" : "Terms and privacy"}>
    <button type="button" class="wordmark" onclick={() => goto("/")} aria-label="modula home">
      <Brand flower={40} />
    </button>
    <h1>Terms and privacy</h1>
    {#if draftOnly}
      <p class="entry-card-lede">
        These are drafts, published so you can read them. Nothing here is in effect yet.
      </p>
    {:else}
      <p class="entry-card-lede">The modula policy texts, with each version's status as the server states it.</p>
    {/if}

    {#if loadState === "loading"}
      <SectionState kind="loading" rows={2} loadingLabel="Loading the policy texts" />
    {:else if loadState === "error"}
      <SectionState kind="error" title="The policy texts did not load" message={error} retry={load} />
    {:else if docs.length === 0}
      <SectionState kind="empty" title="No policy texts are listed" message="modula has not published a terms or privacy text here yet." />
    {:else}
      {#each docs as doc, i (doc.documentId)}
        <article class="legal-doc">
          <header>
            <div><h2 tabindex="-1" bind:this={docTitles[doc.documentId]}>{displayTitles[i]}</h2><small>{policyStatusLabel(doc)}</small></div>
            <!-- Document-specific name so a button list can tell the
                 documents apart; the visible word stays first and
                 contiguous for voice control. The title cannot be blank:
                 the normaliser falls back to the non-empty documentId.
                 aria-controls is only set while the panel it names is
                 actually rendered. -->
            <button class="button secondary" type="button" aria-expanded={open === doc.documentId} aria-controls={open === doc.documentId ? `legal-doc-panel-${i}` : undefined} aria-label={open === doc.documentId ? `Close: ${displayTitles[i]}` : `Read: ${displayTitles[i]}`} onclick={() => void read(doc.documentId)}>
              {open === doc.documentId ? "Close" : "Read"}
            </button>
          </header>
          {#if open === doc.documentId}
            <div id={`legal-doc-panel-${i}`}>
            {#if textError}
              <p class="inline-error" role="alert">{textError}</p>
              <button class="button secondary" type="button" aria-label={`Try again: load ${displayTitles[i]}`} onclick={() => void retry(doc.documentId)}>Try again</button>
            {:else if text}
              <div class="legal-text">
                <p class="legal-note">
                  Reading version {text.version || "unnumbered"}{text.status ? ` (${text.status})` : ""}{doc.effectiveVersion && doc.effectiveVersion !== text.version ? ` — version ${doc.effectiveVersion} is the one in force` : doc.effectiveVersion ? "" : " — a draft, not yet in effect"}.
                </p>
                {#if text.summary}<p>{text.summary}</p>{/if}
                {#each text.sections as s, i (i)}
                  {#if s.heading}<h3>{s.heading}</h3>{/if}
                  {#each s.paragraphs as p, j (j)}<p>{p}</p>{/each}
                {/each}
              </div>
            {:else}
              <SectionState kind="loading" rows={2} loadingLabel="Loading that text" />
            {/if}
            </div>
          {/if}
        </article>
      {/each}
    {/if}

    <p class="auth-links">
      <button type="button" class="text-link" onclick={() => goto("/sign-in")}>Back to sign in</button>
    </p>
  </section>
</main>

<style>
  /* One reading column on the auth surface: wider than the sign-in card,
     opaque, plain text at a readable measure. */
  .legal-page { min-height: 100dvh; display: grid; place-items: start center; padding: 24px 16px calc(24px + env(safe-area-inset-bottom)); }
  .legal-card { width: min(720px, 100%); border-radius: var(--radius-xl); box-shadow: var(--shadow-medium); }
  .wordmark { display: inline-flex; min-height: 44px; padding: 0; border: 0; background: none; cursor: pointer; margin-bottom: 18px; }
  .legal-card h1 { margin-top: 0; font-size: 1.65rem; }
  .legal-doc { border-top: 1px solid var(--separator); padding: 16px 0; }
  .legal-doc header { display: flex; gap: 12px; align-items: center; justify-content: space-between; }
  /* A real h2 under the page h1, at the old strong size: the shared
     entry-card h2 rule would make it a page title. */
  .legal-doc h2 { font-size: inherit; letter-spacing: normal; margin: 0; }
  .legal-doc small { display: block; margin-top: 3px; color: var(--text-2); }
  .legal-text { max-width: 42rem; line-height: 1.6; overflow-wrap: anywhere; }
  .legal-text h3 { font-size: 1.05rem; letter-spacing: -0.025em; margin: 22px 0 6px; }
  .legal-note { color: var(--text-2); font-size: 0.9rem; }
</style>
