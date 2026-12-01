// SVG Icons matching CVForge Icons.tsx

const svg = (size, body, extra = '') =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${body}</svg>`;

export const icons = {
  logoMark: (size = 28) => `
    <svg width="${size}" height="${size}" viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="var(--accent)" />
      <path d="M9 10C9 8.89543 9.89543 8 11 8H18L23 13V22C23 23.1046 22.1046 24 21 24H11C9.89543 24 9 23.1046 9 22V10Z" fill="white" fill-opacity="0.25" />
      <path d="M11 9H17L21 13V21C21 21.5523 20.5523 22 20 22H11C10.4477 22 10 21.5523 10 21V10C10 9.44772 10.4477 9 11 9Z" fill="white" />
      <path d="M14 13H18" stroke="var(--accent)" stroke-width="1.5" stroke-linecap="round" />
      <path d="M13 16H19" stroke="var(--accent)" stroke-width="1.5" stroke-linecap="round" />
      <path d="M13 18.5H17" stroke="var(--accent)" stroke-width="1.5" stroke-linecap="round" />
      <circle cx="22" cy="22" r="4.5" fill="var(--coral, #E98270)" stroke="white" stroke-width="1.5" />
      <path d="M20.5 22L21.5 23L23.5 21" stroke="white" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" />
    </svg>`,
  fileText: (s = 20) => svg(s, `<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/>`),
  layers: (s = 20) => svg(s, `<polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/>`),
  sparkles: (s = 20) => svg(s, `<path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z"/><path d="M5 3v4"/><path d="M19 17v4"/><path d="M3 5h4"/><path d="M17 19h4"/>`),
  upload: (s = 20) => svg(s, `<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>`),
  download: (s = 20) => svg(s, `<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>`),
  edit3: (s = 20) => svg(s, `<path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>`),
  checkCircle: (s = 20) => svg(s, `<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/>`),
  arrowRight: (s = 20) => svg(s, `<line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/>`),
  menu: (s = 20) => svg(s, `<line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="18" x2="21" y2="18"/>`),
  x: (s = 20) => svg(s, `<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>`),
  alertCircle: (s = 20) => svg(s, `<circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>`),
  shieldCheck: (s = 20) => svg(s, `<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><polyline points="9 12 11 14 15 10"/>`),
  zap: (s = 20) => svg(s, `<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>`),
  eye: (s = 20) => svg(s, `<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>`),
  plus: (s = 20) => svg(s, `<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>`),
  printer: (s = 20) => svg(s, `<polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/>`),
  maximize2: (s = 20) => svg(s, `<polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/>`),
  minimize2: (s = 20) => svg(s, `<polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="14" y1="10" x2="21" y2="3"/><line x1="3" y1="21" x2="10" y2="14"/>`),
};
