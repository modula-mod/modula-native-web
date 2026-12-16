<script lang="ts">
  // Original geometric line icons drawn for the web shell — one consistent
  // outline set matching the native metaphors (house, compass, box, bell,
  // paw). No SF Symbol files, no icon font, no emoji.
  import type { IconName } from "./registry";

  let { name, size = 22, filled = false }: { name: IconName; size?: number; filled?: boolean } =
    $props();

  const paths: Record<IconName, string[]> = {
    home: ["M4 11.5 12 4l8 7.5", "M6.5 10v9.5h11V10", "M10 19.5v-5h4v5"],
    discover: ["M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17Z", "m15.5 8.5-2 5-5 2 2-5Z"],
    modules: [
      "M12 3.5 20 7.5v9l-8 4-8-4v-9Z",
      "M4 7.5l8 4 8-4",
      "M12 11.5v9",
    ],
    activity: [
      "M6 16.5v-5a6 6 0 0 1 12 0v5l1.5 2.5h-15Z",
      "M10 21a2.2 2.2 0 0 0 4 0",
    ],
    search: ["M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14Z", "m16.5 16.5 4 4"],
    settings: [
      "M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4Z",
      "M12 3.5v2.4M12 18.1v2.4M3.5 12h2.4M18.1 12h2.4M6 6l1.7 1.7M16.3 16.3 18 18M18 6l-1.7 1.7M7.7 16.3 6 18",
    ],
    // Native's pawprint, drawn as closed ellipses: one pad, four toes.
    // The first paw's open arcs read as stray blobs and the face that
    // replaced it read as a tiny cat at 18px (review 6362694884) — a
    // generic animal face must not silently become the Moliboo mark.
    moliboo: [
      "M7.4 16.8a4.6 3.7 0 1 0 9.2 0 4.6 3.7 0 1 0-9.2 0",
      "M3.9 11.4a1.7 2.2 0 1 0 3.4 0 1.7 2.2 0 1 0-3.4 0",
      "M7.6 7.6a1.8 2.3 0 1 0 3.6 0 1.8 2.3 0 1 0-3.6 0",
      "M12.8 7.6a1.8 2.3 0 1 0 3.6 0 1.8 2.3 0 1 0-3.6 0",
      "M16.7 11.4a1.7 2.2 0 1 0 3.4 0 1.7 2.2 0 1 0-3.4 0",
    ],
    people: [
      "M9 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z",
      "M2.8 20a6.2 6.2 0 0 1 12.4 0",
      "M16.2 5.2a3.5 3.5 0 0 1 0 6.6M18.6 14.4a6.2 6.2 0 0 1 2.8 5.6",
    ],
    play: ["M4 5.5h16v13H4Z", "m10.5 9 4.5 3-4.5 3Z"],
    audio: ["M4 10v4M8 7.5v9M12 4.5v15M16 7.5v9M20 10v4"],
    pack: ["M8 7.5h11.5v12H8Z", "M8 7.5 5.5 5h11.5l2.5 2.5", "M5.5 5v12L8 19.5"],
    identity: ["M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z", "M4.5 20.5a7.5 7.5 0 0 1 15 0"],
    heart: [
      "M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7a4.3 4.3 0 0 1 7.5 3c0 5.4-7.5 10-7.5 10Z",
    ],
    comment: ["M4 5.5h16v11H9l-5 4Z"],
    repost: ["M7 4.5 4 7.5l3 3", "M4 7.5h11a4 4 0 0 1 4 4v1", "m17 19.5 3-3-3-3", "M20 16.5H9a4 4 0 0 1-4-4v-1"],
    save: ["M6.5 4h11v16.5L12 16.5l-5.5 4Z"],
    close: ["m6 6 12 12M18 6 6 18"],
    check: ["m5 12.5 4.5 4.5L19 7.5"],
    eye: ["M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z", "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z"],
    "eye-off": ["M4 4l16 16", "M9.5 6.2A9.6 9.6 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-3 3.4M6 8A16.4 16.4 0 0 0 2.5 12S6 18.5 12 18.5c1.4 0 2.7-.3 3.8-.8"],
    "arrow-right": ["M4.5 12h15M14 6l6 6-6 6"],
    trash: ["M4.5 6.5h15M9.5 6V4h5v2M6.5 6.5l1 13.5h9l1-13.5"],
    spark: ["M12 3.5 14 10l6.5 2-6.5 2-2 6.5L10 14 3.5 12 10 10Z"],
    shield: ["M12 3.5 19 6v6c0 4.5-3 7.5-7 8.5C8 19.5 5 16.5 5 12V6Z", "m9 12 2.2 2.2L15.5 10"],
    clock: ["M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17Z", "M12 7.5V12l3 2"],
    link: ["M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1.5 1.5", "M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1.5-1.5"],
    place: ["M12 21s6.5-5.6 6.5-11a6.5 6.5 0 1 0-13 0c0 5.4 6.5 11 6.5 11Z", "M12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z"],
    send: ["M20.5 3.5 10.5 13.5M20.5 3.5 14 20.5l-3.5-7-7-3.5Z"],
    chat: ["M4 5.5h16v10.5H12l-4.5 4v-4H4Z", "M8 10.5h8"],
    mail: ["M3.5 6h17v12h-17Z", "m4 7 8 6 8-6"],
    compose: ["M5 19.5 6 15 16.5 4.5a2.1 2.1 0 0 1 3 3L9 18Z", "m14.5 6.5 3 3"],
    back: ["M19.5 12h-15M10 6l-6 6 6 6"],
    more: ["M5 12h.1M12 12h.1M19 12h.1"],
    pin: ["M9 4h6l-1 6 3 3H7l3-3Z", "M12 13v7"],
    calendar: ["M4.5 6h15v14h-15Z", "M4.5 10h15M8.5 4v4M15.5 4v4"],
    image: ["M4 5.5h16v13H4Z", "M9 10a1.6 1.6 0 1 0 0-.1", "m5 17 5-5 3.5 3.5L17 12l2.5 2.5"],
    poll: ["M5 20.5h14", "M7.5 20.5v-7M12 20.5v-12M16.5 20.5v-9"],
    flag: ["M6 21V4", "M6 5h11l-2.5 4L17 13H6"],
    hashtag: ["M10 4 8 20M16.5 4 14.5 20M4.5 9.5h16M3.5 15h16"],
    target: ["M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17Z", "M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z", "M12 12h.1"],
  };
</script>

<svg
  class="icon"
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill={filled ? "currentColor" : "none"}
  stroke="currentColor"
  stroke-width={filled ? 1.8 : 1.7}
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
  focusable="false"
>
  {#each paths[name] as d (d)}
    <path {d} />
  {/each}
</svg>
