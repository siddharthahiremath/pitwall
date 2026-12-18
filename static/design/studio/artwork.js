// Stroke icons share a 24px grid with the race controls.
const paths = {
  sound: 'M3 9v6h4l5 4V5L7 9zM16 8q4 4 0 8m3-11q7 7 0 14',
  muted: 'M3 9v6h4l5 4V5L7 9zM16 10l5 5m0-5-5 5',
  settings: 'M3 7h5m4 0h9M3 17h10m4 0h4M8 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0m5 10a2 2 0 1 0 4 0 2 2 0 1 0-4 0',

  expand: 'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5',
  shrink: 'M4 9h5V4m6 0v5h5M9 20v-5H4m11 5v-5h5',
  plus: 'M5 12h14M12 5v14',
  minus: 'M5 12h14',
  center: 'M12 2v4m0 12v4M2 12h4m12 0h4M12 5a7 7 0 1 0 .01 0M12 11v2',
  down: 'M6 9l6 6 6-6',
  arrow: 'M5 12h14m-6-6 6 6-6 6',
  close: 'M6 6l12 12M6 18L18 6',
  pause: 'M9 5v14m6-14v14',
  play: 'M6 4l13 8-13 8z',
  swap: 'M8 4v16m-4-4 4 4 4-4m4 4V4m-4 4 4-4 4 4',
  check: 'M4 12l5 5L20 6',
};
export const icon = (key) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${key === 'pause' ? 4 : 1.8}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[key]}"/></svg>`;
