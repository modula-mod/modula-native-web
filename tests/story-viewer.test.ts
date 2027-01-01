import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  normalizeStoriesRail,
  storyRingLabel,
} from "../apps/web/src/lib/app/v3";

// The stories rail is the only real story data on the web: the deployed
// rail DTO (see tests/v3.test.ts) carries groupId, displayName, handle,
// ringState, itemCount and unviewedCount — no media URL of any kind. The
// viewer therefore navigates the rail's real entries and must degrade to
// SectionState where there is no playable media, never fake a player.

const railDto = (groupId: string, ringState: string, itemCount: number, unviewedCount: number) => ({
  groupId, ownerActorId: "a1", ownerProfileId: "pr1", displayName: "Ada", handle: "ada",
  avatarUrl: null, ringState, itemCount, unviewedCount,
  expiresAt: "2026-12-16T00:00:00Z", isOwner: false,
});

test("rail entries carry no playable media field for a viewer to invent from", () => {
  const entries = normalizeStoriesRail({
    items: [railDto("g1", "unviewed", 2, 2), railDto("g2", "viewed", 1, 0)],
  });
  assert.deepEqual(entries.map((x) => x.id), ["g1", "g2"]);
  for (const entry of entries) {
    assert.deepEqual(
      Object.keys(entry).sort(),
      ["handle", "id", "isOwner", "itemCount", "ringState", "title", "unviewedCount"],
    );
  }
  assert.deepEqual(entries.map(storyRingLabel), ["New", "Seen"]);
});

const viewer = readFileSync("apps/web/src/lib/app/StoryViewer.svelte", "utf8");
const surfaces = readFileSync("apps/web/src/lib/app/Surfaces.svelte", "utf8");

test("the viewer navigates the rail entries with close, previous and next", () => {
  assert.match(viewer, /onclose/);
  assert.match(viewer, /onnavigate\(clamped - 1\)/);
  assert.match(viewer, /onnavigate\(clamped \+ 1\)/);
  assert.match(viewer, /disabled=\{!canPrevious\}/);
  assert.match(viewer, /disabled=\{!canNext\}/);
  assert.match(viewer, /event\.key === "Escape"/);
  assert.match(viewer, /event\.key === "ArrowLeft"/);
  assert.match(viewer, /event\.key === "ArrowRight"/);
  // Out-of-range indexes clamp to the rail instead of pointing past it.
  assert.match(viewer, /Math\.min\(Math\.max\(index, 0\), entries\.length - 1\)/);
});

test("the viewer degrades to SectionState and never fakes media playback", () => {
  assert.match(viewer, /SectionState kind="error" title="This story failed to upload"/);
  assert.match(viewer, /SectionState\s+kind="empty"\s+title="Story media is not available on the web yet"/);
  assert.match(viewer, /SectionState kind="empty" title="No items in this story"/);
  assert.doesNotMatch(viewer, /<video|<audio|<img/);
  // No invented story-items endpoint and no creation/reply surface.
  assert.doesNotMatch(viewer, /\/v1\//);
  assert.doesNotMatch(viewer, /reply|create story/i);
});

test("the stories surface opens the viewer from a rail card", () => {
  assert.match(surfaces, /import StoryViewer from "\.\/StoryViewer\.svelte"/);
  assert.match(surfaces, /onclick=\{\(\)\s*=>\s*storyIndex\s*=\s*i\}/);
  assert.match(surfaces, /<StoryViewer entries=\{stories\} index=\{storyIndex\}/);
  assert.match(surfaces, /onclose=\{\(\)\s*=>\s*storyIndex\s*=\s*null\}/);
  // The old rail-only stub wording is gone where the viewer now opens.
  assert.doesNotMatch(surfaces, /viewer stays in the app until web media playback is proven/);
});
