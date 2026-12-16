// R3 identity surface rules — pure, so node:test pins them without a DOM.
// Native map (web-design-restart map-3, native #823 design, PR-only and not
// phone-approved): one quiet row of words in policy order, Saved exactly
// once and only for the owner, the posts tab renames itself to the standing
// view, counts are doors. Only shelves the deployed web API really serves
// appear here — no Media/Reels/Modules/Links/custom-tab invention.
import type { Identity } from "../../api";

export const IDENTITY_VIEWS = [
  { id: "all", label: "All posts", tab: "Posts" },
  { id: "text", label: "Text posts", tab: "Text" },
  { id: "media", label: "All media", tab: "Media" },
  { id: "photos", label: "Photos", tab: "Photos" },
  { id: "videos", label: "Videos", tab: "Videos" },
] as const;

export const IDENTITY_SORTS = [
  { id: "recent", label: "Recent first" },
  { id: "most-liked", label: "Most liked" },
] as const;

/** Policy order, real web shelves only. Saved is owner-only, once. */
export function identityShelves(own: boolean, view: string): Array<{ id: string; label: string }> {
  const posts = IDENTITY_VIEWS.find((v) => v.id === view)?.tab ?? "Posts";
  return [
    { id: "posts", label: posts },
    { id: "replies", label: "Replies" },
    { id: "followers", label: "Followers" },
    { id: "following", label: "Following" },
    ...(own ? [{ id: "saved", label: "Saved" }] : []),
    { id: "likes", label: "Likes" },
  ];
}

/** Metric grid: every count the server sent, doors where a real shelf
 *  exists. Modules rides only when the count is real (above zero — the
 *  normaliser cannot tell an absent count from zero) and is not a door,
 *  because the web has no identity-modules shelf to open. */
export function identityMetrics(identity: Identity): Array<{
  id: string; label: string; value: number; tab: string | null;
}> {
  return [
    { id: "posts", label: "Posts", value: identity.postCount, tab: "posts" },
    { id: "followers", label: "Followers", value: identity.followerCount, tab: "followers" },
    { id: "following", label: "Following", value: identity.followingCount, tab: "following" },
    ...(identity.moduleCount > 0
      ? [{ id: "modules", label: "Modules", value: identity.moduleCount, tab: null }]
      : []),
  ];
}

/** A cover colour is used only when the server sent a plain hex colour —
 *  never interpolated into CSS unchecked. */
export function safeCoverColour(value: string | undefined): string | null {
  return value && /^#[0-9a-fA-F]{6}$/.test(value.trim()) ? value.trim() : null;
}

/** The identity's own stable tint (same derivation as Avatar), so a missing
 *  cover is this person's aurora, not one stock gradient for everyone. */
export function identityHue(identity: Identity): number {
  return [...(identity.handle || identity.displayName)]
    .reduce((sum, c) => sum + c.charCodeAt(0), 0) % 360;
}

export const isPerson = (identity: Identity): boolean =>
  !identity.kind || identity.kind === "person";

/** Focus is never colour alone: the pip is decorative, this text stands. */
export function focusText(identity: Identity): string | null {
  if (!identity.focusLabel) return null;
  return identity.focusMessage
    ? `${identity.focusLabel} — ${identity.focusMessage}`
    : identity.focusLabel;
}
