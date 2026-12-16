<script lang="ts">
  // The modula web shell (R2). Desktop: quiet sidebar and a 680px centre,
  // no right rail on Home. Mobile: labelled sidebar button, full-viewport
  // frost sidebar, floating glass capsule plus identity circle. Modules is a full-body panel sliding up, Search a
  // full-body panel sliding down — neither is a sheet or a modal card.
  //
  // Views live in shell state plus the hash, never in a page reload: the
  // session is memory-only, so a reload would sign the person out. Every
  // surface is a deployed API route (see api.ts); what the web cannot do is
  // said plainly where a person would look for it.
  import { goto, pushState } from "$app/navigation";
  import { onMount, tick } from "svelte";
  import { session } from "../session.svelte";
  import Avatar from "./Avatar.svelte";
  import Brand from "./Brand.svelte";
  import Dispatch from "./Dispatch.svelte";
  import Icon from "./Icon.svelte";
  import PostRow from "./PostRow.svelte";
  import SectionState from "./SectionState.svelte";
  import Rail from "./Rail.svelte";
  import CentreHead from "./CentreHead.svelte";
  import TabBar from "./TabBar.svelte";
  import Sidebar from "./Sidebar.svelte";
  import { initialChromeHide, nextChromeHide, restoreFocus, waitingPartial } from "./chrome";
  import Settings from "./Settings.svelte";
  // SearchPanel, Moliboo and the Modules Hub load lazily at their doors
  // below: none is on Home, and the QA initial-bundle budget (scripts/qa)
  // is a real gate.
  import {
    appErrorMessage,
    createAppApi,
    followButtonLabel,
    identityFieldVisible,
    longDate,
    relativeTime,
    savedFeedMode,
    safeWebUrl,
    themeFromAppearance,
    unreadCount,
    withFollowResult,
    type ActivityItem,
    type Appearance,
    type Discover,
    type FeedMode,
    type GenesisCompanion,
    type Identity,
    type OwnedIdentity,
    type Post,
    type FollowRequest,
    type Installed,
  } from "./api";
  import {
    SHORTCUTS,
    activityTypeLabel,
    activityTypes,
    applyFeedFilters,
    createFeedFilterWriter,
    feedFiltersFromPreferences,
    isSettingsSection,
    normalizeDensity,
    normalizeDirection,
    viewActivity,
    waitingFailures,
    waitingPending,
    waitingPhase,
    DEFAULT_FEED_FILTERS,
    type CommandId,
    type FeedFilters,
    type SettingsSectionId,
    type WaitingSource,
  } from "./workspace";
  import { createRequestSequencer } from "./requests";
  import { createV3Api, isNotFound } from "./v3";
  import {
    DISPATCH_VIEWS, SURFACE_VIEWS, activityDestination, hashFor, parseHash,
    type RouteParams, type ShellView, type ViewId,
  } from "./registry";
  import type { SurfaceProps } from "./domains/contract";

  type View = ShellView;
  type Load = "idle" | "loading" | "ready" | "error";

  const api = createAppApi(session);
  const v3 = createV3Api(session);
  // One stale-response guard per surface (requests.ts): a fresh load stales
  // every earlier request for that surface, load-more belongs to the load
  // that produced its cursor, and nothing assigns without checking.
  const feedRequests = createRequestSequencer();
  const discoverRequests = createRequestSequencer();
  const activityRequests = createRequestSequencer();
  const identityRequests = createRequestSequencer();
  // Tabs get their OWN generation: a rapid tab/view/sort switch must stale
  // the older tab response, which capture() on the identity load never did.
  const identityTabRequests = createRequestSequencer();
  const molibooRequests = createRequestSequencer();
  const myHandle = $derived(session.account?.primaryHandle ?? "");

  let view = $state<View>("home");
  let params = $state<RouteParams>({});
  let chromeHide = $state(initialChromeHide());
  let sidebarOpen = $state(false);
  let sidebarInvoker: HTMLElement | null = null;
  let online = $state(true);
  let identityTab = $state("posts");
  let identityView = $state("all");
  let identitySort = $state("recent");
  let identityPeople = $state<Identity[]>([]);
  let identityTabState = $state<Load>("ready");
  let identityCursor = $state<string | null>(null);
  let identityTabNotice = $state("");
  let identityMoreBusy = $state(false);
  let panel = $state<"search" | "modules" | null>(null);
  let panelElement = $state<HTMLElement | null>(null);
  let invoker: HTMLElement | null = null;

  let me = $state<Identity | null>(null);
  let meError = $state("");
  let appearance = $state<Appearance | null>(null);

  let companion = $state<GenesisCompanion | null>(null);
  let companionState = $state<Load>("loading");
  let companionError = $state("");

  // Feed
  let feedMode = $state<FeedMode>("forYou");
  let feedState = $state<Load>("loading");
  let feedError = $state("");
  let posts = $state<Post[]>([]);
  let feedCursor = $state<string | null>(null);
  let feedMore = $state(false);
  let loadingMore = $state(false);
  let postError = $state("");
  let feedStale = false;

  // Discover
  let discoverState = $state<Load>("idle");
  let discoverError = $state("");
  let discoverData = $state<Discover>({ suggested: [], topics: [] });
  let explorePosts = $state<Post[]>([]);
  let exploreError = $state("");
  let followBusy = $state("");
  let followError = $state("");

  // Activity
  let activityState = $state<Load>("idle");
  let activityError = $state("");
  let activity = $state<ActivityItem[]>([]);
  let activityCursor = $state<string | null>(null);
  let activityMore = $state(false);

  // Identity (mine or someone else's)
  let viewingHandle = $state("");
  let identityState = $state<Load>("idle");
  let identityError = $state("");
  let identity = $state<Identity | null>(null);
  let identityPosts = $state<Post[]>([]);
  let identityPostsError = $state("");
  let owned = $state<OwnedIdentity[]>([]);
  let editing = $state(false);
  let edit = $state({ displayName: "", bio: "", location: "", website: "" });
  let editBusy = $state(false);
  let editError = $state("");

  // Search: only the door query lives here; SearchPanel owns the rest.
  let searchQuery = $state("");

  // Workspace (web v2): waiting-on-you, commands, filters, this-browser
  // layout choices. Sidebar/density/direction are layout only in
  // localStorage — never a token, never account data.
  let collapsed = $state(false);
  let shortcutsOpen = $state(false);
  let shortcutsElement = $state<HTMLElement | null>(null);
  let shortcutsInvoker: HTMLElement | null = null;
  let settingsTarget = $state<SettingsSectionId | null>(null);
  // In-memory only, never in the hash: bumped by every explicit navigation
  // to settings (go below), so Settings can tell choosing the link already
  // in the URL from a save or an async arrival. fromHash deliberately does
  // not bump it — a hashchange means the link itself changed, or a panel
  // closed over the same link without moving the scroll position.
  let settingsArrival = $state(0);
  // Waiting on you has four sources, each with its own state: quiet may
  // only be said once every one of them resolved ready, and a failure is
  // named per source, never folded into one vague error or an empty.
  let followRequests = $state<FollowRequest[]>([]);
  let followRequestsMore = $state(false);
  let requestState = $state<Load>("loading");
  let requestError = $state("");
  let requestActionError = $state("");
  let permissionReviews = $state<Installed[]>([]);
  let installedState = $state<Load>("loading");
  let installedError = $state("");
  let requestBusy = $state("");
  let activityFilter = $state("all");
  let activityQuery = $state("");
  let feedFilters = $state<FeedFilters>({ ...DEFAULT_FEED_FILTERS });
  let filterError = $state("");
  let feedPrefsState = $state<Load>("loading");
  let feedPrefsError = $state("");
  let feedModeChosen = false;
  const filterWriter = createFeedFilterWriter({
    read: () => feedFilters,
    write: (filters) => (feedFilters = filters),
    patch: (patch) => api.patchAppPreferences(patch),
    onError: (error) => (filterError = error ? appErrorMessage(error) : ""),
  });
  const shownPosts = $derived(applyFeedFilters(posts, feedFilters));
  const shownActivity = $derived(viewActivity(activity, activityFilter, activityQuery));

  const unread = $derived(unreadCount(activity));
  const unnamedMoliboo = $derived(companionState === "ready" && !!companion && !companion.name);
  // What the centre column answers (Activity itself shows the unread).
  const centreWaitingCount = $derived(
    followRequests.length + permissionReviews.length + (unnamedMoliboo ? 1 : 0),
  );
  const waitingCount = $derived(centreWaitingCount + unread);
  const waitingSources = $derived<WaitingSource[]>([
    { label: "Follow requests", state: requestState, message: requestError },
    { label: "Activity", state: activityState, message: activityError },
    { label: "Permission reviews", state: installedState, message: installedError },
    { label: "Your Moliboo", state: companionState, message: companionError },
  ]);
  // The Activity view reports its own failure itself; its waiting section
  // carries the other three, so nothing is said twice or not at all.
  const centreWaitingSources = $derived(waitingSources.filter((s) => s.label !== "Activity"));
  // Follow-request pagination is not the only next page: unread is counted
  // on the loaded activity page too (review 6362694884).
  const waitingIsPartial = $derived(
    waitingPartial(waitingSources, [followRequestsMore, activityMore]),
  );
  async function loadIdentityTab(tab = identityTab) {
    if (!identity) return;
    identityTab = tab; identityTabState = "loading"; identityPostsError = ""; identityTabNotice = ""; identityCursor = null;
    const isCurrent = identityTabRequests.begin();
    try {
      if (tab === "followers" || tab === "following") {
        const p = await v3.people(identity.handle, tab); if (!isCurrent()) return;
        identityPeople = p.items; identityCursor = p.nextCursor;
      } else {
        const p = await v3.identityPage(identity.handle, tab, null, tab==="posts"?identityView:undefined, tab==="posts"?identitySort:undefined);
        if (!isCurrent()) return; identityPosts = p.items.filter(x=>x.id); identityCursor = p.nextCursor;
      }
      identityTabState = "ready";
    } catch(e){
      if (!isCurrent()) return;
      identityPosts = []; identityPeople = [];
      // Private likes answer 404 by design (no enumeration) — that is a
      // private-or-unavailable state, never "Profile not found".
      if (tab === "likes" && isNotFound(e)) {
        identityTabNotice = "These likes are private or unavailable.";
        identityTabState = "ready";
      } else { identityPostsError = appErrorMessage(e); identityTabState = "error"; }
    }
  }
  async function loadMoreIdentityTab() {
    if (!identity || !identityCursor || identityMoreBusy) return;
    identityMoreBusy = true;
    const isCurrent = identityTabRequests.capture();
    const tab = identityTab;
    try {
      if (tab === "followers" || tab === "following") {
        const p = await v3.people(identity.handle, tab, identityCursor); if (!isCurrent()) return;
        identityPeople = [...identityPeople, ...p.items.filter(x => !identityPeople.some(y => (y.id || y.handle) === (x.id || x.handle)))];
        identityCursor = p.nextCursor;
      } else {
        const p = await v3.identityPage(identity.handle, tab, identityCursor, tab==="posts"?identityView:undefined, tab==="posts"?identitySort:undefined);
        if (!isCurrent()) return;
        identityPosts = [...identityPosts, ...p.items.filter(x => x.id && !identityPosts.some(y => y.id === x.id))];
        identityCursor = p.nextCursor;
      }
    } catch(e){ if (isCurrent()) identityPostsError = appErrorMessage(e); }
    finally { identityMoreBusy = false; }
  }

  function applyAppearance(next: Appearance) {
    appearance = next;
    const root = document.documentElement;
    const theme = themeFromAppearance(next);
    if (theme) root.dataset.theme = theme;
    else delete root.dataset.theme;
    root.toggleAttribute("data-reduce-motion", next.reduceMotion);
    root.toggleAttribute("data-reduce-transparency", next.reduceTransparency);
    root.toggleAttribute("data-increase-contrast", next.increaseContrast);
  }

  async function loadMe() {
    try {
      me = await api.identity(myHandle);
      meError = "";
    } catch (e) {
      meError = appErrorMessage(e);
    }
  }

  async function loadMoliboo() {
    const isCurrent = molibooRequests.begin();
    companionState = "loading";
    try {
      const loaded = await api.moliboo();
      if (!isCurrent()) return;
      companion = loaded;
      companionError = "";
      companionState = "ready";
    } catch (e) {
      if (!isCurrent()) return;
      companionError = appErrorMessage(e);
      companionState = "error";
    }
  }

  async function loadFeed(mode: FeedMode = feedMode) {
    const isCurrent = feedRequests.begin();
    feedState = "loading";
    feedError = "";
    try {
      const page = await api.feed(mode);
      if (!isCurrent()) return;
      posts = page.items.filter((p) => p.id);
      feedCursor = page.nextCursor;
      feedMore = page.hasMore;
      feedState = "ready";
    } catch (e) {
      if (!isCurrent()) return;
      feedError = appErrorMessage(e);
      feedState = "error";
    }
  }

  async function moreFeed() {
    if (!feedCursor || loadingMore) return;
    // The cursor belongs to the load that produced it; a mode switch
    // stales this page instead of appending it under the new tab.
    const isCurrent = feedRequests.capture();
    const mode = feedMode;
    const cursor = feedCursor;
    loadingMore = true;
    try {
      const page = await api.feed(mode, cursor);
      if (!isCurrent()) return;
      const seen = new Set(posts.map((p) => p.id));
      posts = [...posts, ...page.items.filter((p) => p.id && !seen.has(p.id))];
      feedCursor = page.nextCursor;
      feedMore = page.hasMore;
    } catch (e) {
      if (isCurrent()) postError = appErrorMessage(e);
    } finally {
      loadingMore = false;
    }
  }

  function setFeedMode(mode: FeedMode) {
    // A mode picked by hand is never overridden by the preferences read
    // still in flight behind it.
    feedModeChosen = true;
    if (mode === feedMode && feedState === "ready") return;
    feedMode = mode;
    void loadFeed(mode);
  }

  async function loadDiscover() {
    const isCurrent = discoverRequests.begin();
    discoverState = "loading";
    exploreError = "";
    const [found, explore] = await Promise.allSettled([api.discover(), api.explore()]);
    if (!isCurrent()) return;
    if (explore.status === "fulfilled") explorePosts = explore.value.items;
    else exploreError = appErrorMessage(explore.reason);
    if (found.status === "fulfilled") {
      discoverData = found.value;
      discoverState = "ready";
    } else {
      discoverError = appErrorMessage(found.reason);
      discoverState = explorePosts.length ? "ready" : "error";
    }
  }

  async function toggleFollow(person: Identity) {
    if (!person.id || followBusy) return;
    followBusy = person.id;
    followError = "";
    try {
      // The server's relationship is the truth, never a local flip:
      // following a non-public identity only records a request, and
      // pending must not read as Following or reveal followers-only
      // fields. Off covers both unfollow and cancelling a request.
      const result = await api.follow(person.id, person.followState === "none");
      const apply = (p: Identity) => (p.id === person.id ? withFollowResult(p, result) : p);
      discoverData = { ...discoverData, suggested: discoverData.suggested.map(apply) };
      if (identity?.id === person.id) identity = apply(identity);
    } catch (e) {
      followError = appErrorMessage(e);
    } finally {
      followBusy = "";
    }
  }

  async function loadActivity() {
    const isCurrent = activityRequests.begin();
    activityState = "loading";
    activityError = "";
    try {
      const page = await api.notifications();
      if (!isCurrent()) return;
      activity = page.items;
      activityCursor = page.nextCursor;
      activityMore = page.hasMore;
      activityState = "ready";
    } catch (e) {
      if (!isCurrent()) return;
      activityError = appErrorMessage(e);
      activityState = "error";
    }
  }

  async function moreActivity() {
    if (!activityCursor || loadingMore) return;
    const isCurrent = activityRequests.capture();
    const cursor = activityCursor;
    loadingMore = true;
    try {
      const page = await api.notifications(cursor);
      if (!isCurrent()) return;
      const seen = new Set(activity.map((i) => i.id));
      activity = [...activity, ...page.items.filter((i) => !seen.has(i.id))];
      activityCursor = page.nextCursor;
      activityMore = page.hasMore;
    } catch (e) {
      if (isCurrent()) activityError = appErrorMessage(e);
    } finally {
      loadingMore = false;
    }
  }

  async function markRead(item: ActivityItem) {
    if (item.readAt) return;
    try {
      await api.markRead(item.id);
      activity = activity.map((i) => (i.id === item.id ? { ...i, readAt: new Date().toISOString() } : i));
    } catch (e) {
      activityError = appErrorMessage(e);
    }
  }

  // Final-integration gate from #32, now that post, chats and identity are
  // all real: a proven resource opens its surface (a conversation row
  // opens #chats/<id>, where an encrypted chat still fails closed to the
  // phone state); comment/story/unknown rows only mark read, no invented
  // route. Marking read never blocks the door.
  function openActivity(item: ActivityItem) {
    void markRead(item);
    const dest = activityDestination({
      resourceType: item.resourceType,
      resourceId: item.resourceId,
      actorHandle: item.actor?.handle,
    });
    if (dest) go(dest.view, dest.params);
  }

  async function markAllRead() {
    try {
      await api.markAllRead();
      const now = new Date().toISOString();
      activity = activity.map((i) => ({ ...i, readAt: i.readAt ?? now }));
    } catch (e) {
      activityError = appErrorMessage(e);
    }
  }

  async function loadIdentity(handle: string) {
    const isCurrent = identityRequests.begin();
    identityTabRequests.begin();
    viewingHandle = handle;
    identityState = "loading";
    identityError = "";
    identityPostsError = "";
    editing = false; identityTab="posts"; identityView="all"; identitySort="recent"; identityTabNotice=""; identityCursor=null; identityTabState="ready";
    const [person, theirPosts, mine] = await Promise.allSettled([
      api.identity(handle),
      api.identityPosts(handle),
      handle === myHandle ? api.identities() : Promise.resolve([] as OwnedIdentity[]),
    ]);
    // Open A then B quickly and A must never land under B's navigation.
    if (!isCurrent()) return;
    if (theirPosts.status === "fulfilled") { identityPosts = theirPosts.value.items.filter((p) => p.id); identityCursor = theirPosts.value.nextCursor; }
    else {
      identityPosts = [];
      identityPostsError = appErrorMessage(theirPosts.reason);
    }
    owned = mine.status === "fulfilled" ? mine.value : [];
    if (person.status === "fulfilled") {
      identity = person.value;
      if (handle === myHandle) me = person.value;
      identityState = "ready";
    } else {
      identityError = appErrorMessage(person.reason);
      identityState = "error";
    }
  }

  function startEditing() {
    if (!identity) return;
    edit = {
      displayName: identity.displayName,
      bio: identity.bio,
      location: identity.location ?? "",
      website: identity.website ?? "",
    };
    editError = "";
    editing = true;
  }

  async function saveIdentity(event: SubmitEvent) {
    event.preventDefault();
    if (editBusy) return;
    editBusy = true;
    editError = "";
    const isCurrent = identityRequests.capture();
    try {
      const saved = await api.editIdentity(edit, identity?.version);
      me = saved;
      // The save is real either way, but it only lands on screen if the
      // person is still looking at their own identity.
      if (isCurrent()) {
        identity = saved;
        editing = false;
      }
    } catch (e) {
      editError = appErrorMessage(e);
    } finally {
      editBusy = false;
    }
  }


  async function loadFollowRequests() {
    requestState = "loading";
    try {
      const page = await api.followRequests();
      followRequests = page.items;
      followRequestsMore = page.hasMore;
      requestError = "";
      requestState = "ready";
    } catch (e) {
      requestError = appErrorMessage(e);
      requestState = "error";
    }
  }

  async function loadInstalledReviews() {
    installedState = "loading";
    try {
      permissionReviews = (await api.installed()).filter((i) => i.permissionReviewRequired);
      installedError = "";
      installedState = "ready";
    } catch (e) {
      installedError = appErrorMessage(e);
      installedState = "error";
    }
  }

  function loadWaiting() {
    void loadFollowRequests();
    void loadInstalledReviews();
  }

  async function answerRequest(request: FollowRequest, accept: boolean) {
    if (requestBusy) return;
    requestBusy = request.id;
    requestActionError = "";
    try {
      await api.answerFollowRequest(request.id, accept);
      followRequests = followRequests.filter((r) => r.id !== request.id);
      // More were waiting behind the loaded page: bring the next in
      // instead of letting the count quietly shrink below the truth.
      if (followRequestsMore) await loadFollowRequests();
    } catch (e) {
      requestActionError = appErrorMessage(e);
    } finally {
      requestBusy = "";
    }
  }

  function setFeedFilter(key: keyof FeedFilters, value: boolean) {
    // No toggle before the saved filters are known (the menu disables
    // them too): the read landing must never overwrite a choice, and a
    // choice must never be made against defaults shown as saves.
    if (feedPrefsState === "loading") return;
    void filterWriter.set(key, value);
  }

  async function openShortcuts(back?: HTMLElement | null) {
    shortcutsInvoker = back ?? (document.activeElement as HTMLElement);
    shortcutsOpen = true;
    await tick();
    shortcutsElement?.querySelector<HTMLElement>("button")?.focus();
  }

  function closeShortcuts() {
    shortcutsOpen = false;
    if (shortcutsInvoker?.isConnected) shortcutsInvoker.focus();
    shortcutsInvoker = null;
  }

  function toggleSidebar() {
    collapsed = !collapsed;
    try { localStorage.setItem("modula.web.sidebar", collapsed ? "collapsed" : "open"); } catch { /* layout only */ }
  }

  const goSettings = (section: SettingsSectionId | null = null) =>
    go("settings", section ? { section } : {});

  async function runCommand(id: CommandId) {
    if (id === "modules") return openPanel("modules");
    if (id === "shortcuts") {
      // The command button is about to unmount with the panel; focus
      // returns to whatever opened the panel, not to nothing.
      const back = invoker;
      panel = null;
      return openShortcuts(back);
    }
    if (id === "sidebar") { panel = null; toggleSidebar(); return; }
    if (id === "settings") return goSettings();
    if (id.startsWith("settings-")) return goSettings(id.slice(9) as SettingsSectionId);
    if (id === "identity") return openIdentity(myHandle);
    // Home carries a quiet prompt now; writing happens in the real
    // compose surface (image, polls, drafts), not an open form in the feed.
    if (id === "post") return go("compose");
    go(id as ViewId);
  }

  function ensure(next: View) {
    // A post published in compose must be in the feed on return, not
    // after a reload (which would sign the person out) or a mode switch.
    if (next === "home" && feedStale) { feedStale = false; void loadFeed(); }
    if (next === "discover" && discoverState === "idle") void loadDiscover();
    if (next === "activity" && activityState === "idle") void loadActivity();
  }

  // Composer morph state (review 6362850021): one transition at a time,
  // and the pill says so while its chunk loads instead of looking dead.
  let morphing = false;
  let composerBusy = $state(false);
  const canMorph = () => !!document.startViewTransition
    && !document.documentElement.hasAttribute("data-reduce-motion")
    && !matchMedia("(prefers-reduced-motion: reduce)").matches;

  function go(next: ViewId, nextParams: RouteParams = {}) {
    // Validate first: hashFor throws on a missing required object or a
    // later segment without the earlier one, and that programming error
    // must leave the shell exactly where it was — no cleared panel, no
    // invalid view, no load started, old hash still true.
    const hash = hashFor(next, nextParams);
    // Reverse morph: leaving compose for Home shrinks the surface back
    // into the pill. In-app doors only; the browser back button keeps
    // its own instant hash navigation, and reduced motion stays instant.
    if (view === "compose" && next === "home" && !morphing && canMorph()) {
      morphing = true;
      const transition = document.startViewTransition(async () => {
        go(next, nextParams);
        await tick();
      });
      void transition.finished.catch(() => {}).finally(() => { morphing = false; });
      return;
    }
    if (next === "modules") return void openPanel("modules");
    panel = null;
    if (next === "settings") settingsArrival += 1;
    view = next; params = nextParams;
    settingsTarget = next === "settings" && nextParams.section && isSettingsSection(nextParams.section) ? nextParams.section : null;
    if (next === "identity") void loadIdentity(nextParams.handle || myHandle);
    else ensure(next);
    chromeHide = initialChromeHide();
    if (location.hash !== hash) pushState(hash, {});
    window.scrollTo({ top: 0 });
  }

  const openIdentity = (handle: string) => go("identity", handle ? { handle } : {});

  // The pill morphs open into compose, it does not jump (Andrei
  // 2026-12-16). Real shared-element View Transition: the prompt and the
  // compose surface carry the same view-transition-name, so the browser
  // expands the one rect into the other. Honest limits: compose is a lazy
  // dispatch surface, so its chunk is awaited first (preloaded on hover
  // and focus) and the morph lands on the real surface, not a skeleton;
  // where startViewTransition does not exist, or motion is reduced in the
  // OS or in modula settings, navigation is instant — no fake animation.
  const preloadComposer = () => void import("./domains/compose/Compose.svelte").catch(() => {});
  async function openComposer() {
    if (composerBusy) return; // repeated taps are one opening
    if (!canMorph()) return go("compose");
    composerBusy = true;
    try {
      await import("./domains/compose/Compose.svelte").catch(() => {});
      morphing = true;
      const transition = document.startViewTransition(async () => {
        go("compose");
        // Wait for the real surface, bounded — not two ticks of luck.
        // A failed chunk still lands on its honest error state.
        for (let i = 0; i < 30 && !document.querySelector(".compose-morph .compose"); i++) {
          await tick();
          await new Promise((r) => setTimeout(r, 16));
        }
      });
      await transition.finished.catch(() => {});
    } finally {
      morphing = false;
      composerBusy = false;
    }
  }
  const openPost = (id: string) => {
    if (!id) return;
    if (view === "compose") feedStale = true; // just published there
    go("post", { id });
  };
  const surface = (): SurfaceProps => ({ session, api, v3, myHandle, params, go, onIdentity: openIdentity, onPost: openPost });

  function openSidebar(from?: Event) {
    // One panel at a time, as native has it.
    panel = null;
    sidebarInvoker = (from?.currentTarget as HTMLElement) ?? (document.activeElement as HTMLElement);
    sidebarOpen = true;
  }
  function closeSidebar(restore = true) {
    sidebarOpen = false;
    const target = sidebarInvoker;
    sidebarInvoker = null;
    // After the flush, not in this handler: the trigger is still inside
    // the inert shell until Svelte updates the DOM (chrome.ts).
    if (restore) void restoreFocus(tick, target);
  }

  async function openPanel(which: "search" | "modules", from?: Event) {
    const candidate = (from?.currentTarget as HTMLElement) ?? (document.activeElement as HTMLElement);
    // A command run from inside a panel (Modules from search) points at a
    // button that is about to unmount; keep the invoker that opened it.
    if (!(panelElement && candidate && panelElement.contains(candidate))) invoker = candidate;
    sidebarOpen = false;
    panel = which;
    if (which === "modules" && location.hash !== "#modules") pushState("#modules", {});
    await tick();
    // SearchPanel focuses its own input on mount.
    if (which !== "search") panelElement?.querySelector<HTMLElement>("button, input")?.focus();
  }

  function closePanel() {
    const was = panel;
    panel = null;
    if (was === "modules" && location.hash === "#modules") {
      pushState(hashFor(view, params), {});
    }
    if (invoker?.isConnected) invoker.focus();
    invoker = null;
  }

  function trapTab(event: KeyboardEvent, container: HTMLElement | null) {
    if (event.key !== "Tab" || !container) return;
    const focusable = [
      ...container.querySelectorAll<HTMLElement>(
        "button:not([disabled]), input, textarea, select, a[href]",
      ),
    ].filter((el) => el.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  async function signOut() {
    await session.signOut();
    delete document.documentElement.dataset.theme;
    await goto("/");
  }

  function fromHash() {
    const route = parseHash(location.hash);
    if (!route) return;               // unknown hash: ignored, never a crash
    if (route.view === "modules") { if (panel !== "modules") void openPanel("modules"); return; }
    if (panel === "modules") panel = null;
    view = route.view; params = route.params;
    settingsTarget = route.view === "settings" && route.params.section && isSettingsSection(route.params.section) ? route.params.section : null;
    if (route.view === "identity") void loadIdentity(route.params.handle || myHandle);
    else ensure(route.view);
  }

  onMount(() => {
    try {
      collapsed = localStorage.getItem("modula.web.sidebar") === "collapsed";
      document.documentElement.dataset.density = normalizeDensity(localStorage.getItem("modula.web.density"));
      const direction = normalizeDirection(localStorage.getItem("modula.web.direction"));
      if (direction === "auto") document.documentElement.removeAttribute("dir");
      else document.documentElement.dir = direction;
    } catch { /* this-browser layout only */ }
    void loadMe();
    void loadWaiting();
    void loadMoliboo();
    void loadActivity();
    // Discover is not on Home boot: its surface loads it when opened.
    void api.appearance().then(applyAppearance, () => {});
    void (async () => {
      // Preferences load on their own, never inside the feed's stale-
      // response race: picking a feed tab while this is in flight must
      // not discard the saved filters for the whole session. The filters
      // always land; the saved mode only opens Home when the person has
      // not already picked one themselves.
      try {
        const prefs = await api.appPreferences();
        feedFilters = feedFiltersFromPreferences(prefs);
        filterWriter.confirm(feedFilters);
        feedPrefsState = "ready";
        if (!feedModeChosen) {
          const preferred = savedFeedMode(prefs);
          if (preferred) feedMode = preferred;
        }
      } catch (e) {
        // Said in the Filters menu, not hidden: defaults on screen are
        // not the person's saves, and a toggle from here patches only
        // its own key, so nothing saved is overwritten unread.
        feedPrefsError = appErrorMessage(e);
        feedPrefsState = "error";
      }
      if (!feedModeChosen) await loadFeed();
    })();
    if (location.hash) fromHash();

    const onHash = () => fromHash();
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      const typing = /INPUT|TEXTAREA|SELECT/.test(target.tagName) || target.isContentEditable;
      if (shortcutsOpen) {
        // Modal means modal: Esc closes it, Tab is trapped inside it, and
        // no shortcut fires behind the backdrop.
        if (event.key === "Escape") closeShortcuts();
        return;
      }
      if (sidebarOpen) return; // the dialog owns Esc, Tab and every shortcut
      if (event.key === "Escape" && panel) closePanel();
      else if ((event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) || (event.key === "/" && !typing)) {
        event.preventDefault();
        void openPanel("search");
      } else if (!typing && !event.metaKey && !event.ctrlKey && !event.altKey && event.key === "?") {
        void openShortcuts();
      } else if (!typing && !event.metaKey && !event.ctrlKey && !event.altKey && event.key.toLowerCase() === "b") {
        toggleSidebar();
      } else if (!typing && !event.metaKey && !event.ctrlKey && !event.altKey && event.key.toLowerCase() === "n") {
        event.preventDefault();
        void runCommand("post");
      }
    };
    online = navigator.onLine;
    let keyboardNav = false;
    const onScroll = () => {
      chromeHide = nextChromeHide(chromeHide, window.scrollY, { keepVisible: keyboardNav || sidebarOpen || panel !== null });
    };
    const onNavKey = (e: KeyboardEvent) => { if (e.key === "Tab") { keyboardNav = true; chromeHide = nextChromeHide(chromeHide, window.scrollY, { keepVisible: true }); } };
    const onPointer = () => { keyboardNav = false; };
    const onOnline = () => (online = true); const onOffline = () => (online = false);
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("keydown", onNavKey);
    window.addEventListener("pointerdown", onPointer);
    window.addEventListener("online", onOnline); window.addEventListener("offline", onOffline);
    window.addEventListener("hashchange", onHash);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("keydown", onNavKey);
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("online", onOnline); window.removeEventListener("offline", onOffline);
      window.removeEventListener("hashchange", onHash);
      window.removeEventListener("keydown", onKey);
    };
  });
</script>

{#snippet personRow(person: Identity)}
  <div class="person-row">
    <button type="button" class="person-main" onclick={() => person.handle && openIdentity(person.handle)}>
      <Avatar identity={person} size={44} />
      <span class="person-copy">
        <strong>
          {person.displayName}
          {#if person.isVerified}<span class="verified"><Icon name="check" size={12} /></span>{/if}
        </strong>
        <small>@{person.handle}{person.affiliations.length ? ` · ${person.affiliations[0]}` : ""}</small>
        {#if person.bio}<small class="person-bio">{person.bio}</small>{/if}
      </span>
    </button>
    {#if person.handle !== myHandle && person.id}
      <button
        type="button"
        class="button small"
        class:primary={person.followState === "none"}
        class:secondary={person.followState !== "none"}
        aria-pressed={person.followState !== "none"}
        aria-label={person.followState === "pending"
          ? `Requested — cancel the follow request to ${person.displayName}`
          : undefined}
        disabled={followBusy === person.id}
        onclick={() => toggleFollow(person)}
      >
        {followButtonLabel(person.followState)}
      </button>
    {/if}
  </div>
{/snippet}

{#snippet waitingItems(full: boolean)}
  {#if followRequests.length}
    <h2>{followRequests.length}{followRequestsMore ? "+" : ""} follow {followRequests.length === 1 && !followRequestsMore ? "request" : "requests"}</h2>
    {#if followRequestsMore}
      <p>The first {followRequests.length} loaded; more are waiting behind them. Answering one brings the next in.</p>
    {/if}
    {#each full ? followRequests : followRequests.slice(0, 3) as request (request.id)}
      <div class="waiting-request">
        <span>
          <strong>{request.requester?.displayName ?? "A modula identity"}</strong>
          {#if request.requester?.handle}<small>@{request.requester.handle}</small>{/if}
        </span>
        <span class="waiting-actions">
          <button class="button primary small" type="button" disabled={requestBusy !== ""} onclick={() => answerRequest(request, true)}>Accept</button>
          <button class="button secondary small" type="button" disabled={requestBusy !== ""} onclick={() => answerRequest(request, false)}>Reject</button>
        </span>
      </div>
    {/each}
    {#if !full && followRequests.length > 3}
      <button class="text-link" type="button" onclick={() => go("activity")}>Answer them all in Activity <Icon name="arrow-right" size={15} /></button>
    {/if}
    {#if requestActionError}<p class="inline-error" role="alert">{requestActionError}</p>{/if}
  {/if}
  {#if !full && unread}
    <button class="waiting-row" type="button" onclick={() => go("activity")}>
      <span><strong>{unread} unread</strong><small>Among the activity loaded here</small></span>
      <Icon name="arrow-right" size={16} />
    </button>
  {/if}
  {#if permissionReviews.length}
    <button class="waiting-row" type="button" onclick={(e) => openPanel("modules", e)}>
      <span><strong>{permissionReviews.length} permission {permissionReviews.length === 1 ? "review" : "reviews"}</strong><small>Installed items the server flags for review</small></span>
      <Icon name="arrow-right" size={16} />
    </button>
  {/if}
  {#if unnamedMoliboo}
    <button class="waiting-row" type="button" onclick={() => go("moliboo")}>
      <span><strong>Your Moliboo needs a name</strong><small>They were born with your account</small></span>
      <Icon name="arrow-right" size={16} />
    </button>
  {/if}
{/snippet}

{#snippet waitingProblems(sources: WaitingSource[])}
  {#each waitingFailures(sources) as failure (failure.label)}
    <p class="inline-error" role="alert">{failure.label} could not be checked.{failure.message ? ` ${failure.message}` : ""}</p>
  {/each}
{/snippet}

<div class="shell" class:collapsed class:shell-home={view === "home"} inert={sidebarOpen} aria-hidden={sidebarOpen || undefined}>
  <Rail
    {view} {panel} {collapsed} {unread} activityLoaded={activityState === "ready"} {activityMore} {me} {myHandle}
    companionName={companion?.name ?? null}
    viewingOwnIdentity={view === "identity" && viewingHandle === myHandle}
    {go} {openPanel} onIdentity={openIdentity} onToggleSidebar={toggleSidebar}
    loaders={{ feeds: v3.feeds, channels: () => v3.channels("followed"), communities: v3.communities, drafts: v3.drafts }}
  />

  <main class="centre" id="centre" tabindex="-1">
    <CentreHead
      {view} companionName={companion?.name ?? null} {feedMode} onFeedMode={setFeedMode}
      {feedFilters} onFeedFilter={setFeedFilter} {feedPrefsState} {feedPrefsError} {filterError}
      {unread} activityLoaded={activityState === "ready"} {activityMore} {sidebarOpen} onOpenSidebar={openSidebar}
      {go} {openPanel} loadFeeds={v3.feeds}
    />

    {#if !online}<p class="offline-banner" role="status">You are offline. What is already loaded stays here; nothing will pretend to save until you are back.</p>{/if}
    {#if session.status !== "signed-in" && session.status !== "restoring"}<p class="offline-banner" role="alert">Your session has ended. Sign in again — web sessions are memory-only for now.</p>{/if}
    {#if meError && view === "home"}
      <p class="inline-error padded" role="alert">Your identity did not load. {meError}</p>
    {/if}
    {#if followError}
      <p class="inline-error padded" role="alert">{followError}</p>
    {/if}

    {#if view === "home" && (waitingCount > 0 || waitingFailures(waitingSources).length)}
      <!-- Quiet glance row, native family. The honesty is visible, not
           screen-reader-only (review 6362694884): a partial count carries
           its plus and a quiet "loaded so far", a bare number only when
           every source is ready with no next page, and a failed check is
           never hidden behind a count. -->
      <button type="button" class="waiting-strip" onclick={() => go("activity")}
        aria-label={waitingCount > 0
          ? `Waiting on you, ${waitingCount}${waitingIsPartial ? " or more, loaded so far" : ""}${waitingFailures(waitingSources).length ? "; some checks failed" : ""}`
          : "Waiting on you; some checks failed"}>
        <strong>Waiting on you</strong>
        {#if waitingCount > 0}<span class="chrome-badge" aria-hidden="true">{waitingCount}{waitingIsPartial ? "+" : ""}</span>{/if}
        {#if waitingCount > 0 && waitingIsPartial}<span class="waiting-loaded" aria-hidden="true">loaded so far</span>{/if}
        {#if waitingFailures(waitingSources).length}<span class="waiting-failed">Some checks failed</span>{/if}
        <Icon name="arrow-right" size={15} />
      </button>
    {/if}

    {#if view === "home"}
      <button type="button" class="composer-prompt" onclick={openComposer}
        disabled={composerBusy} aria-busy={composerBusy}
        onpointerenter={preloadComposer} onfocus={preloadComposer}>
        {#if me}<Avatar identity={me} size={36} />{/if}
        <span>{composerBusy ? "Opening compose…" : "What's on your mind?"}</span>
        <Icon name="compose" size={18} />
      </button>
      {#if postError}<p class="inline-error padded" role="alert">{postError}</p>{/if}

      {#if feedState === "loading"}
        <SectionState kind="loading" rows={5} />
      {:else if feedState === "error"}
        <SectionState kind="error" title="Your feed did not load" message={feedError} retry={() => loadFeed()} />
      {:else if shownPosts.length === 0 && posts.length > 0}
        <SectionState kind="empty" title="Nothing matches these filters" message="The loaded posts are real, but your filters hide all of them. Open Filters above to widen the view, or load more." />
        {#if feedMore && feedCursor}
          <p class="load-more"><button class="button secondary" type="button" disabled={loadingMore} onclick={moreFeed}>{loadingMore ? "Loading…" : "Load more"}</button></p>
        {/if}
      {:else if posts.length === 0}
        <SectionState
          kind="empty"
          title={feedMode === "following" ? "Quiet here, for now" : "Nothing here yet"}
          message={feedMode === "following"
            ? "Posts from the people you follow will appear here. Discover is a good place to find them."
            : feedMode === "modules"
              ? "No module posts yet. When your modules have something to say, it will be here."
              : "When people post, their words will appear here — real posts only, never filler."}
        />
        {#if feedMode === "following"}
          <p class="centred"><button class="button primary" type="button" onclick={() => go("discover")}>Discover people</button></p>
        {/if}
      {:else}
        {#each shownPosts as post (post.id)}
          <PostRow
            {post}
            {api}
            {myHandle}
            onIdentity={openIdentity}
            onOpen={openPost}
            onRemoved={(id) => (posts = posts.filter((p) => p.id !== id))}
          />
        {/each}
        {#if feedMore && feedCursor}
          <p class="load-more">
            <button class="button secondary" type="button" disabled={loadingMore} onclick={moreFeed}>
              {loadingMore ? "Loading…" : "Load more"}
            </button>
          </p>
        {/if}
      {/if}

    {:else if view === "discover"}
      {#if discoverState === "loading" || discoverState === "idle"}
        <SectionState kind="loading" rows={5} />
      {:else if discoverState === "error"}
        <SectionState kind="error" title="Discover did not load" message={discoverError} retry={loadDiscover} />
      {:else}
        <nav class="discover-doors" aria-label="Discover">
          {#each [["reels","Reels","Video posts"],["channels","Channels","Creators"],["communities","Communities","People together"],["topics","Topics","Curated feeds"],["packs","My Starter Packs","Packs you made"],["stories","Stories","Right now"]] as [id,label,hint]}
            <button type="button" onclick={() => go(id as View)}><strong>{label}</strong><small>{hint}</small></button>{/each}
        </nav>
        {#if discoverData.topics.length}
          <section class="discover-section" aria-label="Trending">
            <h2>Trending</h2>
            <div class="topic-row">
              {#each discoverData.topics as topic (topic.label)}
                <button
                  type="button"
                  class="topic"
                  onclick={async (e) => {
                    searchQuery = topic.tag ?? topic.label;
                    await openPanel("search", e);
                  }}
                >
                  <strong>{topic.label}</strong>
                  {#if topic.count}<small>{topic.count.toLocaleString("en-GB")} posts</small>{/if}
                </button>
              {/each}
            </div>
          </section>
        {/if}
        {#if discoverData.suggested.length}
          <section class="discover-section" aria-label="People you may know">
            <h2>People you may know</h2>
            {#each discoverData.suggested as person (person.id || person.handle)}
              {@render personRow(person)}
            {/each}
          </section>
        {/if}
        <section aria-label="Explore">
          {#if explorePosts.length}<h2 class="section-title">Explore</h2>{/if}
          {#if exploreError && !explorePosts.length}
            <p class="inline-error padded" role="alert">{exploreError}</p>
          {:else if !explorePosts.length && !discoverData.suggested.length && !discoverData.topics.length}
            <SectionState
              kind="empty"
              title="Nothing to discover yet"
              message="As people arrive and post, Discover will fill with them — never with invented faces."
            />
          {:else}
            {#each explorePosts as post (post.id)}
              <PostRow {post} {api} {myHandle} onIdentity={openIdentity} onOpen={openPost} />
            {/each}
          {/if}
        </section>
      {/if}

    {:else if view === "activity"}
      {#if centreWaitingCount > 0 || waitingPending(centreWaitingSources) || waitingFailures(centreWaitingSources).length}
        <section class="waiting-centre" aria-label="Waiting on you">
          <p class="eyebrow">Waiting on you</p>
          {#if centreWaitingCount > 0}
            {@render waitingItems(true)}
            {#if waitingPending(centreWaitingSources)}<p class="waiting-note">Still checking the rest…</p>{/if}
          {:else if waitingPending(centreWaitingSources)}
            <p class="waiting-note">Checking follow requests, permission reviews and your Moliboo…</p>
          {/if}
          {@render waitingProblems(centreWaitingSources)}
        </section>
      {/if}
      {#if activityState === "loading" || activityState === "idle"}
        <SectionState kind="loading" rows={5} />
      {:else if activityState === "error"}
        <SectionState kind="error" title="Activity did not load" message={activityError} retry={loadActivity} />
      {:else if activity.length === 0}
        <SectionState
          kind="empty"
          title="All quiet"
          message="Follows, likes, replies and mentions will appear here when they happen."
        />
      {:else}
        {#if activityError}<p class="inline-error padded" role="alert">{activityError}</p>{/if}
        <div class="activity-head">
          <p>{unread ? `${unread} unread among ${activity.length} loaded` : "Everything loaded is read"}</p>
          {#if unread}<button class="text-link" type="button" onclick={markAllRead}>Mark all read</button>{/if}
        </div>
        <div class="activity-tools">
          <label class="search-field">
            <Icon name="search" size={18} />
            <span class="visually-hidden">Search loaded activity</span>
            <input type="search" placeholder="Search loaded activity" bind:value={activityQuery} />
          </label>
          <label>
            <span class="visually-hidden">Filter activity</span>
            <select bind:value={activityFilter}>
              <option value="all">Everything</option>
              <option value="unread">Unread</option>
              {#each activityTypes(activity) as type (type)}<option value={type}>{activityTypeLabel(type)}</option>{/each}
            </select>
          </label>
        </div>
        {#if shownActivity.length === 0}
          <SectionState kind="empty" title="Nothing in the loaded pages matches" message="Search and filters look only at activity already loaded here. Load more, or clear them." />
        {/if}
        {#each shownActivity as item (item.id)}
          <button type="button" class="activity-row" class:unread={!item.readAt} onclick={() => openActivity(item)}>
            {#if item.actor}<Avatar identity={item.actor} size={42} />
            {:else}<span class="activity-mark"><Icon name="activity" size={20} /></span>{/if}
            <span class="activity-copy">
              {#if item.title}<strong>{item.title}</strong>{/if}
              <span>{item.body || item.type.replace(/[-_]+/g, " ")}</span>
              <small>
                {relativeTime(item.createdAt)}
                {#if item.aggregateCount && item.aggregateCount > 1} · {item.aggregateCount} people{/if}
              </small>
            </span>
            {#if !item.readAt}<span class="unread-dot" aria-label="Unread"></span>{/if}
          </button>
        {/each}
        {#if activityMore && activityCursor}
          <p class="load-more">
            <button class="button secondary" type="button" disabled={loadingMore} onclick={moreActivity}>
              {loadingMore ? "Loading…" : "Load more"}
            </button>
          </p>
        {/if}
      {/if}

    {:else if view === "identity"}
      {#if identityState === "loading" || identityState === "idle"}
        <SectionState kind="loading" rows={4} />
      {:else if identityState === "error" || !identity}
        <SectionState
          kind="error"
          title="This identity did not load"
          message={identityError}
          retry={() => loadIdentity(viewingHandle || myHandle)}
        />
      {:else}
        {@const ownIdentity = identity.handle === myHandle}
        {@const showLocation = identityFieldVisible(identity.locationVisibility, ownIdentity, identity.isFollowing)}
        {@const website = identityFieldVisible(identity.websiteVisibility, ownIdentity, identity.isFollowing) ? safeWebUrl(identity.website) : null}
        <section class="identity">
          <div class="identity-cover" aria-hidden="true"></div>
          <div class="identity-head">
            <span class="identity-avatar"><Avatar {identity} size={88} /></span>
            <div class="identity-actions">
              {#if identity.handle === myHandle}
                <button class="button secondary small" type="button" onclick={() => go("moliboo")}>
                  <Icon name="moliboo" size={17} /> Moliboo
                </button>
                <button class="button secondary small" type="button" onclick={() => go("settings")}>
                  <Icon name="settings" size={17} /> Settings
                </button>
                <button class="button secondary small" type="button" aria-pressed={!editing} onclick={() => (editing=false)}>View</button>
                <button class="button primary small" type="button" aria-pressed={editing} onclick={startEditing}>Edit</button>
              {:else if identity.id}
                <button
                  class="button small"
                  class:primary={identity.followState === "none"}
                  class:secondary={identity.followState !== "none"}
                  type="button"
                  aria-pressed={identity.followState !== "none"}
                  aria-label={identity.followState === "pending"
                    ? `Requested — cancel the follow request to ${identity.displayName}`
                    : undefined}
                  disabled={followBusy === identity.id}
                  onclick={() => identity && toggleFollow(identity)}
                >
                  {followButtonLabel(identity.followState)}
                </button>
              {/if}
            </div>
          </div>

          <h2>
            {identity.displayName}
            {#if identity.isVerified}<span class="verified large"><Icon name="check" size={14} /></span>{/if}
          </h2>
          <p class="identity-handle">
            @{identity.handle}
            {#if identity.pronouns} · {identity.pronouns}{/if}
            {#if identity.focusLabel}
              · <span class="focus-dot" data-focus={identity.focusId} aria-hidden="true"></span> {identity.focusLabel}
              {#if identity.focusMessage} — {identity.focusMessage}{/if}
            {/if}
          </p>
          {#if identity.affiliations.length || identity.badges.length}
            <p class="byline-affiliations">
              {#each identity.affiliations as name (name)}<span class="chip affiliation">{name}</span>{/each}
              {#each identity.badges as badge (badge)}<span class="chip">{badge}</span>{/each}
            </p>
          {/if}
          {#if identity.bio}<p class="identity-bio">{identity.bio}</p>{/if}
          <p class="identity-meta">
            {#if identity.location && showLocation}<span><Icon name="place" size={15} /> {identity.location}</span>{/if}
            {#if website}<span><Icon name="link" size={15} /> <a href={website} target="_blank" rel="noopener noreferrer">{identity.website}</a></span>{/if}
            {#if identity.joinedAt}<span><Icon name="clock" size={15} /> Joined {longDate(identity.joinedAt)}</span>{/if}
          </p>
          <p class="identity-counts">
            <span><strong>{identity.followingCount.toLocaleString("en-GB")}</strong> Following</span>
            <span><strong>{identity.followerCount.toLocaleString("en-GB")}</strong> Followers</span>
            <span><strong>{identity.postCount.toLocaleString("en-GB")}</strong> Posts</span>
            <span><strong>{identity.moduleCount.toLocaleString("en-GB")}</strong> Modules</span>
          </p>

          {#if editing}
            <form class="identity-edit" onsubmit={saveIdentity}>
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
              {#if editError}<p class="inline-error" role="alert">{editError}</p>{/if}
              <div class="form-row">
                <button class="button secondary" type="button" onclick={() => (editing = false)}>Cancel</button>
                <button class="button primary" type="submit" disabled={editBusy || !edit.displayName.trim()}>
                  {editBusy ? "Saving…" : "Save identity"}
                </button>
              </div>
            </form>
          {/if}

          {#if identity.handle === myHandle && owned.length > 1}
            <section class="owned-identities" aria-label="Your identities">
              <h3>Your identities</h3>
              {#each owned as item (item.actorId || item.handle)}
                <div class="settings-row">
                  <span>
                    <strong>{item.displayName}</strong>
                    <small> @{item.handle} · {item.kind}</small>
                  </span>
                  {#if item.isPrimary}<span class="chip">Acting as {item.displayName}</span>{/if}
                </div>
              {/each}
              <p class="settings-note">
                The web acts as your primary identity. Switching to a company or secondary
                identity is in the app for now — this list will not pretend otherwise.
              </p>
            </section>
          {/if}
        </section>

        {#await import("./domains/identity/IdentityExtra.svelte") then module}
          {@const IdentityExtra = module.default}
          <IdentityExtra {...surface()} handle={identity.handle} own={ownIdentity} />
        {:catch}
          <SectionState
            kind="error"
            title="Part of this identity did not load"
            message="That extra section could not be fetched. The rest of this identity still works."
          />
        {/await}
        <section aria-label="Identity content">
          <div class="text-tabs identity-tabs" role="tablist" aria-label="Identity">
            {#each [["posts","Posts"],["replies","Replies"],["likes","Likes"],...(ownIdentity?[["saved","Saved"]]:[]),["followers","Followers"],["following","Following"]] as [id,label]}
              <button type="button" role="tab" aria-selected={identityTab===id} class:on={identityTab===id} onclick={() => loadIdentityTab(id)}>{label}</button>
            {/each}
          </div>
          {#if identityTab==="posts"}
            <div class="identity-view-row">
              <label>View <select bind:value={identityView} onchange={() => loadIdentityTab("posts")}>
                <option value="all">All</option><option value="text">Text</option><option value="media">Media</option><option value="photos">Photos</option><option value="videos">Videos</option>
              </select></label>
              <label>Sort <select bind:value={identitySort} onchange={() => loadIdentityTab("posts")}>
                <option value="recent">Recent</option><option value="most-liked">Most liked</option>
              </select></label>
            </div>
          {/if}
          {#if identityTabState==="loading"}<SectionState kind="loading" rows={3} />
          {:else if identityTab==="followers" || identityTab==="following"}
            {#if identityPeople.length}{#each identityPeople as person}{@render personRow(person)}{/each}
            {:else if !identityPostsError}<SectionState kind="empty" title="Nobody here yet" message="The server returned nobody for this list." />{/if}
          {/if}
          {#if identityTabNotice}
            <SectionState kind="empty" title="Private likes" message={identityTabNotice} />
          {:else if identityPostsError && !identityPosts.length && !identityPeople.length}
            <p class="inline-error padded" role="alert">{identityPostsError}</p>
          {:else if identityTabState==="loading" || identityTab==="followers" || identityTab==="following"}<span></span>
          {:else if identityPosts.length === 0}
            <SectionState kind="empty" title="Nothing here yet" message="Only real server results live here. Private likes stay private." />
          {:else}
            {#each identityPosts as post (post.id)}
              <PostRow
                {post}
                {api}
                {myHandle}
                onIdentity={openIdentity}
                onOpen={openPost}
                onRemoved={(id) => (identityPosts = identityPosts.filter((p) => p.id !== id))}
              />
            {/each}
          {/if}
          {#if identityPostsError && (identityPosts.length || identityPeople.length)}
            <p class="inline-error padded" role="alert">{identityPostsError}</p>
          {/if}
          {#if identityCursor && identityTabState !== "loading"}
            <p class="load-more"><button class="button secondary" disabled={identityMoreBusy} onclick={loadMoreIdentityTab}>Load more</button></p>
          {/if}
        </section>
      {/if}

    {:else if SURFACE_VIEWS.includes(view)}
      {#key `${view}/${JSON.stringify(params)}`}
        {#await import("./Surfaces.svelte")}
          <SectionState kind="loading" rows={4} />
        {:then module}
          {@const Surfaces = module.default}
          <Surfaces view={view as never} {api} {v3} {myHandle} {params} onIdentity={openIdentity} onPost={openPost} go={(v, p) => go(v as View, p)} />
        {:catch}
          <SectionState kind="error" title="This surface did not load" message="Reloading signs you out for now, so try opening it again from navigation." />
        {/await}
      {/key}
    {:else if DISPATCH_VIEWS.includes(view)}
      <div class:compose-morph={view === "compose"}><Dispatch {view} {...surface()} /></div>
    {:else if view === "moliboo"}
      {#await import("./Moliboo.svelte")}
        <SectionState kind="loading" rows={4} />
      {:then module}
        {@const Moliboo = module.default}
        <Moliboo
          {api}
          {companion}
          loadState={companionState === "idle" ? "loading" : companionState}
          error={companionError}
          reload={loadMoliboo}
        />
      {:catch}
        <SectionState kind="error" title="Your Moliboo did not load" message="Try opening this part of modula again from navigation." />
      {/await}

    {:else if view === "settings"}
      <Settings
        {api}
        {appearance}
        onAppearance={applyAppearance}
        handle={myHandle}
        email={session.account?.email}
        onSignOut={signOut}
        target={settingsTarget}
        navigationArrival={settingsArrival}
        surface={surface()}
      />
    {/if}
  </main>

  {#if view !== "home"}
  <aside class="context" aria-label="Context">

    <section class="context-card waiting-card" aria-label="Waiting on you">
      <p class="eyebrow">Waiting on you</p>
      {#if waitingPhase(waitingSources, waitingCount) === "loading"}
        <p>Checking what needs you…</p>
      {:else if waitingPhase(waitingSources, waitingCount) === "quiet"}
        <h2>Nothing needs you</h2>
        <p>No follow requests, unread activity on the loaded page, permission reviews, or an unnamed Moliboo. An honest quiet, not invented busywork.</p>
      {:else if waitingPhase(waitingSources, waitingCount) === "unavailable"}
        <h2>Not fully checked</h2>
        <p>What loaded needs nothing, but a failed check is not a quiet, so this will not call it one.</p>
      {:else}
        {@render waitingItems(false)}
        {#if waitingPending(waitingSources)}<p class="waiting-note">Still checking the rest…</p>{/if}
      {/if}
      {@render waitingProblems(waitingSources)}
    </section>

    <section class="context-card moliboo-mini">
      <p class="eyebrow">Your Moliboo</p>
      {#if companionState === "ready" && companion}
        <h2>{companion.name ?? "Waiting for a name"}</h2>
        <p>
          {companion.name
            ? "Uniquely yours, born with your account."
            : "They were born with your account. The name is yours to give."}
        </p>
      {:else if companionState === "error"}
        <p>{companionError}</p>
      {:else}
        <p>Loading…</p>
      {/if}
      <button class="text-link" type="button" onclick={() => go("moliboo")}>
        {companion?.name ? `Visit ${companion.name}` : "Meet your Moliboo"}
        <Icon name="arrow-right" size={15} />
      </button>
    </section>

    {#if discoverData.suggested.length}
      <section class="context-card">
        <h2>People you may know</h2>
        {#each discoverData.suggested.slice(0, 3) as person (person.id || person.handle)}
          {@render personRow(person)}
        {/each}
      </section>
    {/if}

    <section class="context-card quiet-card">
      <h2>modula on the web</h2>
      <p>
        Your feed, identity, Standard chats, Hub and Moliboo are real here. Encrypted
        chats, installing modules and staying signed in after a reload are not on the web yet.
      </p>
    </section>
  </aside>
  {/if}

  <TabBar {view} {panel} hidden={chromeHide.hidden} {unread} activityLoaded={activityState === "ready"} {activityMore} {me} {myHandle} {go} {openPanel} onIdentity={openIdentity} />
</div>

{#if sidebarOpen}
  <Sidebar {view} {panel} {unread} activityLoaded={activityState === "ready"} {activityMore} {me} {myHandle}
    companionName={companion?.name ?? null} {go} {openPanel}
    onIdentity={openIdentity} onClose={closeSidebar} />
{/if}

{#if panel}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div
    class="panel panel-{panel}"
    role="dialog"
    aria-modal="true"
    tabindex="-1"
    aria-label={panel === "search" ? "Search" : "Modules"}
    bind:this={panelElement}
    onkeydown={(e) => trapTab(e, panelElement)}
  >
    <header class="panel-head">
      <span class="wordmark small">
        <Brand flower={30} wordmark={false} />
        <strong>{panel === "search" ? "Commands and search" : "Modules"}</strong>
      </span>
      <button type="button" class="icon-button" aria-label="Close {panel}" onclick={closePanel}>
        <Icon name="close" size={21} />
      </button>
    </header>

    {#if panel === "search"}
      <div class="panel-body search-body">
        {#await import("./domains/search/SearchPanel.svelte")}
          <SectionState kind="loading" rows={3} />
        {:then module}
          {@const SearchPanel = module.default}
          <SearchPanel {...surface()} onCommand={runCommand} initialQuery={searchQuery} />
        {:catch}
          <SectionState kind="error" title="Search did not load" message="Close this panel and open search again. Nothing was searched." />
        {/await}
      </div>
    {:else}
      <div class="panel-body">
        {#await import("./Hub.svelte")}
          <SectionState kind="loading" rows={4} />
        {:then module}
          {@const Hub = module.default}
          <Hub {api} {v3} />
        {:catch}
          <SectionState kind="error" title="Modules did not load" message="Close this panel and open Modules again. Nothing was installed." />
        {/await}
      </div>
    {/if}
  </div>
{/if}

{#if shortcutsOpen}
  <div class="shortcuts-backdrop">
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <div
      class="shortcuts"
      role="dialog"
      aria-modal="true"
      tabindex="-1"
      aria-label="Keyboard shortcuts"
      bind:this={shortcutsElement}
      onkeydown={(e) => trapTab(e, shortcutsElement)}
    >
      <header>
        <h2>Keyboard shortcuts</h2>
        <button type="button" class="icon-button" aria-label="Close keyboard shortcuts" onclick={closeShortcuts}>
          <Icon name="close" size={20} />
        </button>
      </header>
      <dl>
        {#each SHORTCUTS as shortcut (shortcut.keys)}
          <div><dt><kbd>{shortcut.keys}</kbd></dt><dd>{shortcut.label}</dd></div>
        {/each}
      </dl>
      <p>Single-key shortcuts never fire while you are typing.</p>
    </div>
  </div>
{/if}
