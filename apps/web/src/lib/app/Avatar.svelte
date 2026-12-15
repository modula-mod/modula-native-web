<script lang="ts">
  // An identity image. The real image when the identity has one (through the
  // authed media loader), otherwise the identity's own initials — never a
  // stock face.
  import { onMount } from "svelte";
  import { session } from "../session.svelte";
  import { initials, type Identity } from "./api";
  import { resolveMedia } from "./media";

  let { identity, size = 40 }: { identity: Identity; size?: number } = $props();

  let src = $state<string | null>(null);

  // A stable tint from the handle, so the same identity always looks the same.
  const hue = $derived(
    [...(identity.handle || identity.displayName)].reduce((sum, c) => sum + c.charCodeAt(0), 0) % 360,
  );

  onMount(() => {
    let revoke: (() => void) | null = null;
    let alive = true;
    const uri = identity.avatarUri;
    if (uri) {
      resolveMedia(uri, (url) => session.authedBlob(url))
        .then((media) => {
          if (!media) return;
          if (!alive) {
            media.revoke();
            return;
          }
          src = media.src;
          revoke = media.revoke;
        })
        .catch(() => {
          // Initials stay: a missing image is not an error worth a banner.
        });
    }
    return () => {
      alive = false;
      revoke?.();
    };
  });
</script>

<span
  class="avatar"
  style="width:{size}px;height:{size}px;font-size:{Math.round(size * 0.38)}px;--avatar-hue:{hue}"
  aria-hidden="true"
>
  {#if src}
    <img {src} alt="" />
  {:else}
    <span>{initials(identity.displayName)}</span>
  {/if}
</span>
