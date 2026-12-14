<!-- Isometric document stack and approval seal. All shades track the host surface. -->
<svg class="artwork" viewBox="0 0 500 260" role="presentation" aria-hidden="true" fill="none">
  <defs>
    <linearGradient id="top" x1="0" x2="1" y1="0" y2="1">
      <stop stop-color="var(--surface)"/><stop offset="1" stop-color="var(--notice-bg)"/>
    </linearGradient>
    <linearGradient id="edge">
      <stop stop-color="var(--accent)"/><stop offset=".5" stop-color="var(--accent-strong)"/><stop offset="1" stop-color="var(--notice-ink)"/>
    </linearGradient>
    <linearGradient id="seal" x1="0" y1="0" x2=".6" y2="1">
      <stop stop-color="var(--accent)"/><stop offset="1" stop-color="var(--action)"/>
    </linearGradient>
    <pattern id="grid" width="70" height="36" patternUnits="userSpaceOnUse">
      <path d="M0 0l70 36M70 0 0 36" stroke="var(--accent)" stroke-opacity=".16" />
    </pattern>
    <radialGradient id="fade"><stop stop-color="white"/><stop offset="1" stop-color="white" stop-opacity="0"/></radialGradient>
    <mask id="faded"><ellipse cx="250" cy="147" rx="260" ry="120" fill="url(#fade)"/></mask>
    <filter id="soft" x="-35%" y="-70%" width="170%" height="240%"><feGaussianBlur stdDeviation="9"/></filter>
    <g id="sheet">
      <path d="M78 83v10q0 6 11 11l117 60q15 8 30 0l118-60q11-5 11-11V83Z" fill="url(#edge)"/>
      <path d="M89 74l117-60q15-8 30 0l118 60q22 10 0 21l-118 60q-15 8-30 0L89 95Q67 84 89 74Z" fill="url(#top)" stroke="var(--accent)" stroke-opacity=".55"/>
    </g>
  </defs>
  <rect x="0" y="0" width="500" height="260" fill="url(#grid)" mask="url(#faded)"/>
  <g stroke="var(--accent)" stroke-opacity=".55">
    <path d="m49 169 99 51h25M396 139l51-26V81m-299-54-67 34H45" stroke-dasharray="4 5"/>
    <circle cx="49" cy="169" r="4"/><circle cx="447" cy="78" r="4"/><circle cx="45" cy="61" r="4"/>
    <path d="M70 116h10m-5-5v10M350 23h12m-6-6v12M410 209h10m-5-5v10"/>
  </g>
  <path d="m78 163 144-74 144 74-144 75Z" fill="var(--accent-strong)" opacity=".32" filter="url(#soft)"/>
  <use href="#sheet" y="62"/>
  <use href="#sheet" y="33"/>
  <use href="#sheet" y="4"/>
  <g transform="matrix(.96 .49 -.96 .49 221 28)">
    <rect x="15" y="7" width="54" height="7" rx="3.5" fill="var(--action)"/>
    <path d="M18 32h78M18 46h96M18 60h64" stroke="var(--accent)" stroke-width="6" stroke-linecap="round" opacity=".34"/>
    <path d="M16 98q49-60 39-35c-12 32-32 48-27 31S73 67 62 86s24-18 17 2l26-11M26 104l64-10" stroke="var(--accent-strong)" stroke-width="3.5" stroke-linecap="round"/>
  </g>
  <ellipse cx="333" cy="201" rx="55" ry="10" fill="var(--notice-ink)" opacity=".22" filter="url(#soft)"/>
  <g transform="translate(282 77) rotate(-6 52 60)">
    <path d="M0 22 49 1h9l47 21v39q0 40-48 61h-9Q0 100 0 61Z" fill="url(#edge)"/>
    <path d="M9 22 57 1l48 21v39q0 40-48 61Q9 100 9 61Z" fill="url(#seal)" stroke="var(--accent)"/>
    <path d="m18 28 39-17 39 17v33q0 33-39 51-39-18-39-51Z" stroke="var(--on-accent)" opacity=".43"/>
    <path d="m37 58 14 14 27-29" stroke="var(--on-accent)" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
  </g>
</svg>
