import test from "node:test";
import assert from "node:assert/strict";
import {
  byteSizeLabel,
  createAppApi,
  createPostBody,
  deriveDistricts,
  feedModeFromPreference,
  feedModePreference,
  feedPath,
  followButtonLabel,
  identityFieldVisible,
  normalizeIdentity,
  notificationSwitches,
  normalizeComment,
  normalizeFollowResult,
  normalizePost,
  normalizeProduct,
  productStateLabel,
  safeWebUrl,
  savedFeedMode,
  searchPath,
  searchTypeLabel,
  themeFromAppearance,
  trustLabel,
  unreadCount,
  withFollowResult,
  type SessionLike,
} from "../apps/web/src/lib/app/api";
import { isApiMedia } from "../apps/web/src/lib/app/media";
import { createRequestSequencer } from "../apps/web/src/lib/app/requests";

// The web shell's API against an injected fake session: no network, and the
// shapes are the deployed ones (snake_case comments, index search, bare
// installed array) rather than the shapes a component might wish for.

interface Call {
  path: string;
  method?: string;
  body?: string;
}

function fakeSession(responses: Record<string, unknown>) {
  const calls: Call[] = [];
  const session: SessionLike = {
    async authedJson<T>(path: string): Promise<T> {
      calls.push({ path });
      if (!(path in responses)) throw new Error(`unexpected GET ${path}`);
      return responses[path] as T;
    },
    async authedFetch(path: string, init?: { method?: string; body?: string }) {
      calls.push({ path, method: init?.method, body: init?.body });
      const key = `${init?.method ?? "GET"} ${path}`;
      if (!(key in responses)) throw new Error(`unexpected ${key}`);
      return responses[key];
    },
  };
  return { session, calls };
}

test("feed paths carry only the three deployed modes, encoded cursors and a sane limit", () => {
  assert.equal(feedPath("forYou"), "/v1/feed/home?mode=forYou&limit=20");
  assert.equal(feedPath("following", "2026-12-15T00:00:00Z|abc/def"), "/v1/feed/home?mode=following&limit=20&cursor=2026-12-15T00%3A00%3A00Z%7Cabc%2Fdef");
  assert.equal(feedPath("modules", null, 500), "/v1/feed/home?mode=modules&limit=50");
});

test("feed default preference translates for-you both ways", () => {
  assert.equal(feedModeFromPreference("for-you"), "forYou");
  assert.equal(feedModeFromPreference("following"), "following");
  assert.equal(feedModeFromPreference("nonsense"), null);
  assert.equal(feedModePreference("forYou"), "for-you");
  assert.equal(feedModePreference("modules"), "modules");
  // Version 0 means no preferences row: the resolved "following" default
  // was never chosen, so Home keeps For You.
  assert.equal(savedFeedMode({ preferences: { "feed.defaultMode": "following" }, version: 0 }), null);
  assert.equal(savedFeedMode({ preferences: { "feed.defaultMode": "following" }, version: 1 }), "following");
  assert.equal(savedFeedMode(null), null);
});

test("composer body puts the idempotency key in the body, never a header", async () => {
  assert.deepEqual(createPostBody("  Hello Modula  ", "followers", "key-1"), {
    text: "Hello Modula",
    audience: "followers",
    idempotencyKey: "key-1",
  });

  const { session, calls } = fakeSession({
    "POST /v1/posts": {
      id: "p1",
      author: { id: "a1", handle: "andrei", displayName: "Andrei" },
      createdAt: "2026-12-15T12:00:00.000Z",
      text: "Hello Modula",
      liked: false,
      saved: false,
      reposted: false,
      likeCount: 0,
      replyCount: 0,
      repostCount: 0,
      quoteCount: 0,
      kind: "text",
    },
  });
  const api = createAppApi(session);
  const post = await api.createPost("Hello Modula", "public", "key-2");
  assert.equal(post.id, "p1");
  assert.deepEqual(JSON.parse(calls[0].body ?? "{}"), {
    text: "Hello Modula",
    audience: "public",
    idempotencyKey: "key-2",
  });
});

test("posts normalise byline affiliations and both media pipelines", () => {
  const post = normalizePost({
    id: "p1",
    author: {
      id: "a1",
      actorId: "actor-1",
      handle: "andrei",
      displayName: "Andrei",
      isVerified: true,
      affiliations: [{ pageActorId: "actor-m", pageHandle: "modula", pageDisplayName: "Modula", title: "Founder" }, { name: "Hidden", verified: false }],
      badges: [{ id: "founder", label: "Founder", icon: "spark", kind: "granted" }],
      focusStatus: { id: "online", label: "Online Focus" },
    },
    createdAt: "2026-12-15T12:00:00.000Z",
    text: "<script>alert(1)</script>",
    kind: "media",
    liked: true,
    likeCount: 3,
    content: [
      {
        id: "c1",
        type: "image",
        caption: "The workshop",
        attachment: { id: "at1", kind: "image", previewURL: "https://api.modula.digital/v1/attachments/at1/preview" },
      },
    ],
    media: [{ id: "m1", kind: "image", url: "https://api.modula.digital/v1/media/x.jpg", altText: "Old photo" }],
  });
  assert.deepEqual(post.author.affiliations, ["Modula · Founder"]);
  assert.deepEqual(post.author.badges, ["Founder"]);
  assert.equal(post.author.focusLabel, "Online Focus");
  // Text stays text: components never use {@html}, and nothing is stripped here.
  assert.equal(post.text, "<script>alert(1)</script>");
  assert.equal(post.media.length, 2);
  assert.equal(post.media[0].caption, "The workshop");
  assert.equal(post.media[1].altText, "Old photo");
  assert.equal(isApiMedia(post.media[0].displayUrl ?? ""), true);
  assert.equal(isApiMedia("https://example.com/x.jpg"), false);
});

test("snake_case comment rows normalise before any component sees them", () => {
  const comment = normalizeComment({
    comment_id: "c1",
    post_id: "p1",
    author_actor_id: "actor-1",
    parent_comment_id: null,
    text: "First",
    depth: 0,
    reply_count: 2,
    created_at: "2026-12-15T12:05:00.000Z",
    deleted_at: null,
    pinned: true,
    reactions: [{ type: "like", count: 2 }, { type: "love", count: 1 }],
    author: { id: "a1", handle: "andrei", displayName: "Andrei" },
  });
  assert.equal(comment.id, "c1");
  assert.equal(comment.postId, "p1");
  assert.equal(comment.replyCount, 2);
  assert.equal(comment.createdAt, "2026-12-15T12:05:00.000Z");
  assert.equal(comment.pinned, true);
  assert.equal(comment.deleted, false);
  assert.equal(comment.reactionTotal, 3);
  assert.equal(comment.author?.handle, "andrei");
  assert.equal(normalizeComment({ comment_id: "c2", deleted_at: "2026-12-15T13:00:00Z" }).deleted, true);
});

test("search encodes the query and never says profile on screen", async () => {
  assert.equal(searchPath("  vault notes & more? "), "/v1/search?q=vault+notes+%26+more%3F&type=all&limit=20");
  assert.equal(searchTypeLabel("profile"), "Identity");
  assert.equal(searchTypeLabel("module-release"), "Module");

  const { session, calls } = fakeSession({
    "/v1/search?q=modula&type=all&limit=20": {
      results: [
        {
          entityType: "profile",
          entityId: "a1",
          title: "Andrei",
          excerpt: "Founder",
          affiliations: [{ pageActorId: "actor-m", pageHandle: "modula", pageDisplayName: "Modula", title: "Founder" }],
        },
      ],
      requestId: "r1",
      tookMs: 4,
    },
  });
  const results = await createAppApi(session).search("modula");
  assert.equal(calls.length, 1); // index cards, no hydration hammering
  assert.equal(results[0].title, "Andrei");
  assert.deepEqual(results[0].affiliations, ["Modula · Founder"]);
});

test("Hub districts are derived from real kinds, games are Gubic, order is native", () => {
  const products = [
    normalizeProduct({ moduleId: "g1", productKind: "game", name: "A game" }),
    normalizeProduct({ moduleId: "t1", productKind: "theme", name: "A theme" }),
    normalizeProduct({ moduleId: "m1", productKind: "module", name: "Vault Notes", installable: true, latestVersion: "2.0.2" }),
    normalizeProduct({ moduleId: "tool1", productKind: "tool", name: "A tool" }),
    normalizeProduct({ moduleId: "z1", productKind: "engine", name: "An engine" }),
  ];
  assert.deepEqual(
    deriveDistricts(products).map((d) => d.title),
    ["Modules", "Gubic", "Power-Ups", "Themes", "Engines"],
  );
  assert.deepEqual(deriveDistricts([]), []);
  // A catalogue of one kind earns one district, not a spine of promises.
  assert.equal(deriveDistricts(products.slice(2, 3)).length, 1);
});

test("trust is never upgraded by a guess and unavailable says so", () => {
  // The exact deployed strings, and only those.
  assert.equal(trustLabel("firstParty"), "Made by Modula");
  assert.equal(trustLabel("verifiedPublisher"), "Verified publisher");
  assert.equal(trustLabel("reviewedCommunity"), "Reviewed community publisher");
  assert.equal(trustLabel("untrustedManifest"), "Publisher not verified");
  assert.equal(trustLabel("first_party"), "Publisher not verified");
  assert.equal(trustLabel("unverified"), "Publisher not verified");
  assert.equal(trustLabel(""), "Publisher not verified");
  assert.equal(trustLabel("something-new"), "Publisher not verified");

  const planned = normalizeProduct({ moduleId: "m1", name: "Soon", status: "planned", installable: false });
  const unavailable = normalizeProduct({ moduleId: "m2", name: "Later", status: "published", installable: false });
  const real = normalizeProduct({ moduleId: "m3", name: "Vault Notes", installable: true, latestVersion: "2.0.2" });
  assert.equal(productStateLabel(planned), "Coming soon");
  assert.equal(productStateLabel(unavailable), "Not available yet");
  assert.equal(productStateLabel(real), "Version 2.0.2");
  assert.equal(
    productStateLabel(real, { moduleId: "m3", version: "2.0.2", status: "enabled", productKind: "module", permissionReviewRequired: false }),
    "Yours · version 2.0.2",
  );
});

test("unread is derived from the loaded page, because no count endpoint exists", async () => {
  const { session } = fakeSession({
    "/v1/notifications?limit=30": {
      items: [
        { id: "n1", type: "follow", body: "Someone followed you", readAt: null, createdAt: "2026-12-15T12:00:00Z" },
        { id: "n2", type: "like", body: "A like", readAt: "2026-12-15T12:10:00Z", createdAt: "2026-12-15T11:00:00Z" },
        { id: "n3", type: "reply", body: "A reply", readAt: null, createdAt: "2026-12-15T10:00:00Z" },
      ],
      nextCursor: null,
      hasMore: false,
    },
  });
  const page = await createAppApi(session).notifications();
  assert.equal(unreadCount(page.items), 2);
  assert.equal(page.hasMore, false);
});

test("engagement, identity edit and Moliboo naming use the deployed routes", async () => {
  const { session, calls } = fakeSession({
    "POST /v1/posts/p1/like": {
      liked: true, saved: false, reposted: false,
      likeCount: 4, reactionCount: 4, replyCount: 1, repostCount: 0, quoteCount: 0,
    },
    "DELETE /v1/posts/p1/save": {
      liked: true, saved: false, reposted: false,
      likeCount: 4, reactionCount: 4, replyCount: 1, repostCount: 0, quoteCount: 0,
    },
    "PATCH /v1/profiles/me": { id: "a1", handle: "andrei", displayName: "Andrei M", version: 3 },
    "POST /v1/me/moliboo/genesis/name": { named: true },
  });
  const api = createAppApi(session);
  assert.equal((await api.engage("p1", "like", true)).likeCount, 4);
  assert.equal((await api.engage("p1", "save", false)).saved, false);
  const identity = await api.editIdentity(
    { displayName: "Andrei M", bio: "Building Modula", location: "", website: "" },
    2,
  );
  assert.equal(identity.version, 3);
  // Empty location/website are explicit nulls, never strings: the deployed
  // write reads location.label / website.url, so a string would wipe both.
  assert.deepEqual(JSON.parse(calls[2].body ?? "{}"), {
    displayName: "Andrei M",
    bio: "Building Modula",
    location: null,
    website: null,
    expectedVersion: 2,
  });
  await api.nameMoliboo("  Pip ");
  assert.deepEqual(JSON.parse(calls[3].body ?? "{}"), { name: "Pip" });
});

test("installed is a bare array and appearance maps to design-contract themes", async () => {
  const { session } = fakeSession({
    "/v1/modules/installed": [
      { installationId: "i1", moduleId: "m1", version: "2.0.2", status: "enabled", productKind: "module" },
    ],
  });
  const installed = await createAppApi(session).installed();
  assert.equal(installed[0].moduleId, "m1");

  const base = { variant: "standard", reduceMotion: false, reduceTransparency: false, increaseContrast: false };
  assert.equal(themeFromAppearance({ ...base, mode: "system" }), null);
  assert.equal(themeFromAppearance({ ...base, mode: "oled" }), "oled");
  assert.equal(themeFromAppearance({ ...base, mode: "dark", variant: "forest" }), "forest");
  assert.equal(themeFromAppearance({ ...base, mode: "light", variant: "forest" }), "light");
});

test("only http(s) websites become links", () => {
  assert.equal(safeWebUrl("modula.digital"), "https://modula.digital/");
  assert.equal(safeWebUrl("https://modula.digital/about"), "https://modula.digital/about");
  assert.equal(safeWebUrl("javascript:alert(1)"), null);
  assert.equal(safeWebUrl("data:text/html,x"), null);
  assert.equal(safeWebUrl(undefined), null);
});

test("identity location and website are objects on the wire, with visibility kept", async () => {
  const identity = normalizeIdentity({
    id: "profile-1",
    actorId: "actor-1",
    handle: "andrei",
    displayName: "Andrei",
    location: { label: "King's Lynn", visibility: "followers" },
    website: {
      id: "link-website-profile-1",
      label: "Website",
      url: "https://modula.digital/",
      domain: "modula.digital",
      visibility: "public",
    },
  });
  assert.equal(identity.location, "King's Lynn");
  assert.equal(identity.locationVisibility, "followers");
  assert.equal(identity.website, "https://modula.digital/");
  assert.equal(identity.websiteVisibility, "public");
  // The server sends the field whatever its visibility; the client decides.
  assert.equal(identityFieldVisible("private", false, true), false);
  assert.equal(identityFieldVisible("private", true, false), true);
  assert.equal(identityFieldVisible("followers", false, true), true);
  assert.equal(identityFieldVisible("followers", false, false), false);
  assert.equal(identityFieldVisible("teams", false, true), false);
  assert.equal(identityFieldVisible("public", false, false), true);

  const { session, calls } = fakeSession({
    "PATCH /v1/profiles/me": { id: "profile-1", handle: "andrei", displayName: "Andrei", version: 4 },
  });
  await createAppApi(session).editIdentity(
    { displayName: "Andrei", bio: "", location: " King's Lynn ", website: "modula.digital" },
    3,
  );
  // Objects, no visibility (the stored one is kept server-side), and a
  // scheme-less website gains https because only full http(s) is accepted.
  assert.deepEqual(JSON.parse(calls[0].body ?? "{}"), {
    displayName: "Andrei",
    bio: "",
    location: { label: "King's Lynn" },
    website: { url: "https://modula.digital" },
    expectedVersion: 3,
  });
});

test("settings patches use the exact deployed bodies", async () => {
  const { session, calls } = fakeSession({
    "PATCH /v1/accounts/me/app-preferences": {
      preferences: { "feed.defaultMode": "for-you", "feed.showReplies": true },
      version: 2,
      updatedAt: "2026-12-15T12:00:00.000Z",
      digests: {},
    },
    "PATCH /v1/accounts/me/appearance": {
      mode: "oled", variant: "standard", surface: "native", accentId: "modula",
      customAccent: null, textScale: 1, boldText: false, reduceMotion: true,
      reduceTransparency: false, increaseContrast: false, version: 5,
      updatedAt: "2026-12-15T12:00:00.000Z",
    },
    "/v1/accounts/me/notification-preferences": {
      followEnabled: true, likeEnabled: false, mentionEnabled: true,
      webPushEnabled: false, dimonTransactionConfirmationEnabled: true,
      frequency: "immediate", digestMode: false, quietHours: { enabled: false },
      channelPreferences: {}, categoryPreferences: {}, modulePreferences: {},
      bundleStyle: "focus", version: 7, updatedAt: "2026-12-15T12:00:00.000Z",
    },
    "PATCH /v1/accounts/me/notification-preferences": {
      followEnabled: false, likeEnabled: false, mentionEnabled: true,
      frequency: "immediate", digestMode: false, bundleStyle: "focus", version: 8,
    },
  });
  const api = createAppApi(session);

  const prefs = await api.patchAppPreferences({ "feed.defaultMode": "for-you" });
  // Nothing beside the wrapper: an expectedVersion would 400 the patch.
  assert.deepEqual(JSON.parse(calls[0].body ?? "{}"), {
    preferences: { "feed.defaultMode": "for-you" },
  });
  assert.equal(prefs.version, 2);

  const appearance = await api.patchAppearance({ mode: "oled" }, 4);
  assert.deepEqual(JSON.parse(calls[1].body ?? "{}"), { mode: "oled", expectedVersion: 4 });
  assert.equal(appearance.mode, "oled");
  assert.equal(appearance.reduceMotion, true);

  const notifications = await api.notificationPreferences();
  assert.equal(notifications.version, 7);
  // Known switches in order, real booleans only — no web push without a
  // subscription, no humanised payload keys.
  assert.deepEqual(notificationSwitches(notifications), [
    { key: "followEnabled", label: "New followers", value: true },
    { key: "likeEnabled", label: "Likes", value: false },
    { key: "mentionEnabled", label: "Mentions", value: true },
    { key: "digestMode", label: "Digest instead of one by one", value: false },
  ]);
  assert.deepEqual(notificationSwitches(null), []);

  const patched = await api.patchNotificationPreferences({ followEnabled: false }, 7);
  assert.deepEqual(JSON.parse(calls[3].body ?? "{}"), { followEnabled: false, expectedVersion: 7 });
  assert.equal(patched.version, 8);
});

test("sessions are a bare array and unknown is never a label", async () => {
  const { session } = fakeSession({
    "/v1/accounts/me/sessions": [
      {
        sessionId: "s1", accountId: "a1", status: "active",
        createdAt: "2026-12-15T10:00:00.000Z", lastSeenAt: "2026-12-15T12:00:00.000Z",
        expiresAt: "2027-01-14T10:00:00.000Z", revokedAt: null,
        userAgent: "Mozilla/5.0", current: true, platform: "unknown",
      },
      {
        sessionId: "s2", status: "active", createdAt: "2026-12-14T10:00:00.000Z",
        lastSeenAt: "2026-12-15T09:00:00.000Z", current: false, platform: "ios",
      },
      {
        sessionId: "s3", status: "active", createdAt: "2026-12-13T10:00:00.000Z",
        lastSeenAt: "2026-12-13T10:00:00.000Z", current: false, platform: "web",
        clientName: "Modula Web",
      },
    ],
  });
  const sessions = await createAppApi(session).accountSessions();
  assert.deepEqual(sessions.map((s) => [s.id, s.label, s.current]), [
    ["s1", "Signed-in session", true],
    ["s2", "Modula on iOS", false],
    ["s3", "Modula Web", false],
  ]);
  assert.equal(sessions[0].lastSeenAt, "2026-12-15T12:00:00.000Z");
});

test("discover topics and explore cells use the deployed fields", async () => {
  const { session } = fakeSession({
    "/v1/discover": {
      suggestedProfiles: [
        {
          id: "profile-2", actorId: "actor-2", handle: "muse", displayName: "Matei",
          kind: "person", bio: "", identityClaims: [], isVerified: false,
          affiliations: [{ pageActorId: "actor-m", pageHandle: "modula", pageDisplayName: "Modula", title: "Co-founder" }],
          badges: [{ id: "builder", label: "Builder", icon: "hammer", kind: "granted" }],
        },
      ],
      trendingTopics: [
        { id: "topic-tag-modula", label: "#modula", postCount: 42, score: 9.5, rankBasis: "engagement" },
        { id: "topic-seed-1", label: "#games", postCount: 3 },
        { id: "topic-x", label: "", postCount: 1 },
      ],
      featuredModules: [],
      media: [],
      reels: [],
    },
    "/v1/discover/explore?limit=20": {
      items: [
        {
          kind: "post",
          id: "p1",
          media: { id: "at1", kind: "image", url: "https://api.modula.digital/v1/attachments/at1/preview", aspectRatio: 1.5 },
          post: {
            id: "p1",
            author: { id: "profile-2", handle: "muse", displayName: "Matei" },
            createdAt: "2026-12-15T12:00:00.000Z",
            text: "The workshop",
            kind: "media",
            content: [
              {
                id: "c1", type: "image",
                attachment: { id: "at1", kind: "image", status: "ready", previewURL: "https://api.modula.digital/v1/attachments/at1/preview" },
              },
            ],
          },
        },
        { kind: "post", id: "p2", media: null, post: { id: "p2", author: { handle: "andrei" }, createdAt: "2026-12-15T11:00:00.000Z", text: "Text", kind: "text" } },
      ],
      nextCursor: "cursor-2",
      hasMore: true,
      ranking: "explore-v1",
    },
  });
  const api = createAppApi(session);
  const discover = await api.discover();
  assert.equal(discover.suggested[0].handle, "muse");
  assert.deepEqual(discover.suggested[0].affiliations, ["Modula · Co-founder"]);
  assert.deepEqual(discover.suggested[0].badges, ["Builder"]);
  assert.deepEqual(discover.topics, [
    { label: "#modula", tag: "modula", count: 42 },
    { label: "#games", tag: "games", count: 3 },
  ]);

  const explore = await api.explore();
  assert.deepEqual(explore.items.map((p) => p.id), ["p1", "p2"]);
  assert.equal(explore.items[0].media.length, 1);
  assert.equal(explore.nextCursor, "cursor-2");
  assert.equal(explore.hasMore, true);
});

test("media keeps poster and original separate for every deployed kind", () => {
  const api = "https://api.modula.digital/v1/attachments";
  const post = normalizePost({
    id: "p1",
    author: { id: "a1", handle: "andrei", displayName: "Andrei" },
    createdAt: "2026-12-15T12:00:00.000Z",
    text: "",
    kind: "media",
    content: [
      // The normal video: a JPEG poster preview and the real original.
      // Collapsing these put the JPEG in a video element — unplayable.
      { id: "c1", type: "video", attachment: { id: "v1", kind: "video", status: "ready", filename: "clip.mp4", byteSize: 100 * 1024 * 1024, previewURL: `${api}/v1/preview`, thumbnailURL: `${api}/v1/thumbnail`, originalURL: `${api}/v1/content` } },
      // No poster was ever made: nothing may load with the post, least of
      // all the whole file as a blob on mount.
      { id: "c2", type: "video", attachment: { id: "v2", kind: "video", status: "ready", filename: "raw.mov", byteSize: 5 * 1024 * 1024, originalURL: `${api}/v2/content` } },
      { id: "c3", type: "audio", attachment: { id: "a1", kind: "audio", status: "ready", filename: "note.m4a", byteSize: 1536 * 1024, originalURL: `${api}/a1/content` } },
      { id: "c4", type: "pdf", attachment: { id: "d1", kind: "pdf", status: "ready", filename: "plan.pdf", byteSize: 2048, previewURL: `${api}/d1/preview`, originalURL: `${api}/d1/content` } },
      { id: "c5", type: "document", attachment: { id: "d2", kind: "document", status: "ready", filename: "notes.docx", byteSize: 512, originalURL: `${api}/d2/content` } },
      { id: "c6", type: "unknown", attachment: { id: "u1", kind: "unknown", status: "ready", filename: "blob.bin", originalURL: `${api}/u1/content` } },
      { id: "c7", type: "image", attachment: { id: "i1", kind: "image", status: "ready", previewURL: `${api}/i1/preview`, originalURL: `${api}/i1/content` } },
      { id: "c8", type: "image", attachment: { id: "i2", kind: "image", status: "ready", originalURL: `${api}/i2/content` } },
    ],
    media: [{ id: "m1", kind: "video", url: "https://api.modula.digital/v1/media/old.mp4" }],
  });
  const byId = new Map(post.media.map((m) => [m.id, m]));

  assert.equal(byId.get("c1")?.kind, "video");
  assert.equal(byId.get("c1")?.displayUrl, `${api}/v1/preview`); // the JPEG poster, for an img
  assert.equal(byId.get("c1")?.originalUrl, `${api}/v1/content`); // the video, on tap only
  assert.equal(byId.get("c2")?.displayUrl, undefined);
  assert.equal(byId.get("c2")?.originalUrl, `${api}/v2/content`);
  // Audio and files have no still here, even when a preview exists: they
  // are honest rows, never broken images over their original bytes.
  for (const [id, kind] of [["c3", "audio"], ["c4", "pdf"], ["c5", "document"], ["c6", "other"]] as const) {
    assert.equal(byId.get(id)?.kind, kind);
    assert.equal(byId.get(id)?.displayUrl, undefined);
    assert.ok(byId.get(id)?.originalUrl?.endsWith("/content"));
  }
  assert.equal(byId.get("c4")?.filename, "plan.pdf");
  assert.equal(byId.get("c7")?.displayUrl, `${api}/i1/preview`);
  assert.equal(byId.get("c7")?.originalUrl, `${api}/i1/content`);
  assert.equal(byId.get("c8")?.displayUrl, `${api}/i2/content`); // image, no preview
  // Legacy non-image: the one URL is the original, not a still.
  assert.equal(byId.get("m1")?.kind, "video");
  assert.equal(byId.get("m1")?.displayUrl, undefined);
  assert.equal(byId.get("m1")?.originalUrl, "https://api.modula.digital/v1/media/old.mp4");

  assert.equal(byteSizeLabel(100 * 1024 * 1024), "100 MB");
  assert.equal(byteSizeLabel(1536 * 1024), "1.5 MB");
  assert.equal(byteSizeLabel(2048), "2 KB");
  assert.equal(byteSizeLabel(512), "512 B");
  assert.equal(byteSizeLabel(undefined), "");
  assert.equal(byteSizeLabel(0), "");
});

test("following a non-public identity is pending, never a local Following", async () => {
  const { session, calls } = fakeSession({
    // The exact deployed answers (profiles/writes.ts + the follow route):
    // pending carries no profile and no follower count.
    "POST /v1/profiles/profile-2/follow": {
      relationship: "pending", following: false, pending: true,
      requestId: "req-1", isFollowing: false,
    },
    "POST /v1/profiles/profile-3/follow": {
      relationship: "following", following: true, pending: false,
      isFollowing: true, profile: { id: "profile-3", followerCount: 41 }, followerCount: 41,
    },
    "DELETE /v1/profiles/profile-2/follow": {
      relationship: "none", following: false, pending: false,
      isFollowing: false, profile: { id: "profile-2", followerCount: 7 }, followerCount: 7,
    },
  });
  const api = createAppApi(session);
  const person = normalizeIdentity({
    id: "profile-2", handle: "quiet", displayName: "Quiet", visibility: "followers",
    followerCount: 7, isFollowing: false,
    location: { label: "King's Lynn", visibility: "followers" },
    website: { url: "https://example.com/", visibility: "followers" },
  });
  assert.equal(person.followState, "none");

  const pending = withFollowResult(person, await api.follow("profile-2", true));
  assert.equal(pending.followState, "pending");
  assert.equal(pending.isFollowing, false);
  assert.equal(pending.followerCount, 7); // the server sent no count
  assert.equal(followButtonLabel(pending.followState), "Requested");
  // The point of the blocker: a pending requester is not shown the
  // followers-only fields the client was correctly withholding.
  assert.equal(identityFieldVisible(pending.locationVisibility, false, pending.isFollowing), false);
  assert.equal(identityFieldVisible(pending.websiteVisibility, false, pending.isFollowing), false);

  const following = withFollowResult(person, await api.follow("profile-3", true));
  assert.equal(following.followState, "following");
  assert.equal(following.isFollowing, true);
  assert.equal(following.followerCount, 41);
  assert.equal(followButtonLabel(following.followState), "Following");

  // Off cancels a pending request on the same deployed route.
  const cancelled = withFollowResult(pending, await api.follow("profile-2", false));
  assert.equal(cancelled.followState, "none");
  assert.equal(cancelled.isFollowing, false);
  assert.equal(calls[2].method, "DELETE");

  // No recognisable relationship: refuse to guess a follow.
  assert.throws(() => normalizeFollowResult({ ok: true }));
  assert.throws(() => normalizeFollowResult(null));
  assert.equal(normalizeFollowResult({ relationship: "pending", requestId: "r2" }).requestId, "r2");
  // The identity DTO has no pending flag, so load-time truth is isFollowing.
  assert.equal(normalizeIdentity({ id: "x", isFollowing: true }).followState, "following");
});

test("a stale response never overwrites the surface the person is looking at", async () => {
  const feed = createRequestSequencer();
  const identity = createRequestSequencer();

  // Mode switched twice: only the latest load may assign.
  const first = feed.begin();
  const second = feed.begin();
  assert.equal(first(), false);
  assert.equal(second(), true);
  // Load-more belongs to the load that produced its cursor, and dies with it.
  const more = feed.capture();
  assert.equal(more(), true);
  const third = feed.begin();
  assert.equal(more(), false);
  assert.equal(second(), false);
  assert.equal(third(), true);
  // Surfaces are independent: a feed load never stales an identity load.
  const person = identity.begin();
  feed.begin();
  assert.equal(person(), true);

  // The Shell pattern end to end, with the slow earlier request landing last.
  let view = "";
  let error = "";
  const deferred = <T,>() => {
    let resolve!: (value: T) => void;
    let reject!: (reason: Error) => void;
    const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
  };
  const search = createRequestSequencer();
  async function run(request: Promise<string>) {
    const isCurrent = search.begin();
    try {
      const results = await request;
      if (!isCurrent()) return;
      view = results;
    } catch (e) {
      if (!isCurrent()) return;
      error = (e as Error).message;
    }
  }
  const slow = deferred<string>();
  const fast = deferred<string>();
  const slowRun = run(slow.promise);
  const fastRun = run(fast.promise);
  fast.resolve("B");
  await fastRun;
  slow.resolve("A"); // lands last, must not assign
  await slowRun;
  assert.equal(view, "B");

  // A stale failure does not error the current view either.
  const slowFail = deferred<string>();
  const fresh = deferred<string>();
  const failRun = run(slowFail.promise);
  const freshRun = run(fresh.promise);
  fresh.resolve("C");
  await freshRun;
  slowFail.reject(new Error("old failure"));
  await failRun;
  assert.equal(view, "C");
  assert.equal(error, "");
});

test("the catalogue keeps its nextCursor, so a page is never the whole Hub", async () => {
  const { session } = fakeSession({
    "/v1/registry/products?productKind=all&limit=50": {
      items: [{ moduleId: "m1", productKind: "module", name: "Vault Notes" }],
      nextCursor: "cursor-51",
    },
  });
  const page = await createAppApi(session).products();
  assert.equal(page.items.length, 1);
  assert.equal(page.nextCursor, "cursor-51");
  assert.equal(page.hasMore, true);
});
