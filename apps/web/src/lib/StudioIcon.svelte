<script lang="ts">
  let { name, size = 19 }: { name: string; size?: number } = $props();
  const paths: Record<string, string> = {
    grid: "M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z",
    box: "M12 2 3 7v10l9 5 9-5V7zM3 7l9 5 9-5m-9 5v10M7.5 4.5l9 5",
    ticket: "M3 5h18v4a3 3 0 0 0 0 6v4H3v-4a3 3 0 0 0 0-6zM14 5v2m0 4v2m0 4v2",
    user: "M3 21a9 8 0 0 1 18 0M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0Z",
    people: "M2 20a7 6 0 0 1 14 0M13 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM16 4a4 4 0 0 1 0 8m2 3a5 5 0 0 1 4 5",
    key: "M10 14a6 6 0 1 1 2 2l-6 6H2v-4zM16 8h.1",
    check: "M21.5 11a9.5 9.5 0 1 1-5.2-7.5M7 11l5 5 10-12",
    shield: "M12 2C9 4 6 5 3.5 5v6c0 5 3 8 8.5 11 5.5-3 8.5-6 8.5-11V5C18 5 15 4 12 2ZM8 12l3 3 5-6",
    arrow: "M4 12h16m-7-7 7 7-7 7",
    guide: "M12 6Q8 3 2 4v15q6-1 10 2 4-3 10-2V4q-6-1-10 2v15",
    eye: "M2 12Q12 -3 22 12 12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
    eyeOff: "M3 3l18 18M6 7l-4 5q6 9 14 6M10 5q7-1 12 7l-3 4",
    moon: "M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10Z",
    sun: "M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0ZM12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.5 1.5m13 13L20 20M4 20l1.5-1.5m13-13L20 4",
    logout: "M11 4H4v16h7M9 12h12m-5-5 5 5-5 5",
    search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM15 15l6 6",
    refresh: "M3 11a9 9 0 0 1 16-5l2 3M21 3v6h-6M21 13a9 9 0 0 1-16 5l-2-3M3 21v-6h6",
    copy: "M9 9h12v12H9zM5 15H3V3h12v2",
    lock: "M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3M12 14v3",
    menu: "M3 6h18M3 12h18M3 18h18",
    close: "M5 5l14 14M19 5 5 19",
  };
</script>
<svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d={paths[name]} />
</svg>
