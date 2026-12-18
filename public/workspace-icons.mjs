// The book mark is shared by the library and the workspace.
export const bookMark = `<svg viewBox="0 0 34 31" width="31" height="30" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 25C12 21 9 20 2 20V4c7 0 10 1 15 5 5-4 8-5 15-5v16c-7 0-10 1-15 5V9M2 24c6 0 11 2 15 5 4-3 9-5 15-5"/><path d="M24 4v10l2-2 2 2V4" fill="currentColor"/></svg>`;

const paths = {
  drop: 'M6 9l6 6 6-6',
  right: 'M9 6l6 6-6 6',
  back: 'M19 12H5m7-7-7 7 7 7',
  forward: 'M5 12h14m-7-7 7 7-7 7',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6',
  focus: 'M3 9V4h5m8 0h5v5M3 15v5h5m8 0h5v-5M8 12h8',
  export: 'M5 11v9h14v-9M12 15V3m-4 4 4-4 4 4',
  settings: 'M9.6 3.8 10 2h4l.5 2 2.4 1.4 2.1-.6 2 3.4-1.6 1.6v4.4l1.6 1.6-2 3.4-2.1-.6-2.4 1.4-.5 2h-4l-.5-2-2.4-1.4-2.1.6-2-3.4 1.6-1.6V9.8L3 8.2l2-3.4 2.1.6ZM15.6 12a3.6 3.6 0 1 1-7.2 0 3.6 3.6 0 1 1 7.2 0Z',
  leftPane: 'M3 4h18v16H3ZM9 4v16',
  rightPane: 'M3 4h18v16H3Zm12 0v16',
  book: 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
  board: 'M3 4h7v7H3zm11 0h7v7h-7zM3 15h7v5H3zm11 0h7v5h-7z',
  note: 'M5 3h14v12l-6 6H5ZM13 21v-6h6M8 8h8m-8 3h5',
  world: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM3 12h18M12 3q-8 9 0 18 8-9 0-18Z',
  multi: 'M3 7l9-4 9 4-9 4zM3 12l9 4 9-4M3 17l9 4 9-4',
  plus: 'M5 12h14M12 5v14',
  pen: 'M4 16 17 3q1-1 2 0l2 2q1 1 0 2L8 20l-5 1ZM15 5l4 4M13 21h8',
  insert: 'M4 3h12l4 4v14H4ZM12 9v8m-4-4h8',
  check: 'M3 14 7 4h1l4 10M5 11h5m0 7 3 3 8-10',
  eye: 'M2 12Q12-3 22 12 12 27 2 12Zm13 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  more: 'M4 12h.2M12 12h.2M20 12h.2',
  left: 'M3 5h18M3 10h11M3 15h18M3 20h13',
  center: 'M3 5h18M6 10h12M3 15h18M6 20h12',
  rightAlign: 'M3 5h18M10 10h11M3 15h18M8 20h13',
  justify: 'M3 5h18M3 10h18M3 15h18M3 20h18',
  list: 'M3 5h.6M3 12h.6M3 19h.6M8 5h13M8 12h13M8 19h13',
  order: 'M3 5l2-1v6M3 10h4M3 15q1-2 3-1 2 2-3 6h4m3-13h11m-11 10h11',
  indent: 'M3 4h18M3 20h18M12 9h9m-9 6h9M4 9l3 3-3 3',
  outdent: 'M3 4h18M3 20h18M12 9h9m-9 6h9M7 9l-3 3 3 3',
  space: 'M5 4v16M2 7l3-3 3 3M2 17l3 3 3-3M12 5h10M12 12h10M12 19h10',
  ok: 'M20 6 9 17l-5-5',
  minus: 'M5 12h14',
  close: 'M6 6l12 12M6 18 18 6',
  zoom: 'M3 4v16m18-16v16M6 12h12m-9-3-3 3 3 3m6-6 3 3-3 3',
  image: 'M3 4h18v16H3Zm0 13 6-6 5 5 3-3 4 4M17 9a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0Z',
  comment: 'M3 4h18v13H9l-6 4ZM7 9h10m-10 4h6',
  todo: 'M4 4h16v16H4Zm4 8 3 3 5-6',
  chart: 'M4 19V9m8 10V4m8 15v-7',
  sun: 'M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1',
  history: 'M2 10a10 10 0 1 1 2 8M2 4v6h6M12 7v5l4 3',
  trash: 'M3 6h18M9 6V3h6v3m-9 0 1 15h10l1-15m-8 4v7m4-7v7',
  file: 'M5 3h9l5 5v13H5Zm9 0v6h5M8 13h8m-8 4h6',
  storage: 'M5 5h14l3 10H2zM2 15v4h20v-4M6 17h1m3 0h1',
  import: 'M5 11v9h14v-9M12 3v12m-4-4 4 4 4-4',
  help: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM9 9a3 3 0 1 1 4 2.8q-1 .4-1 2.2m0 3v.1',
  update: 'M4 10a8 8 0 0 1 14-4l2 3M20 4v5h-5M20 14a8 8 0 0 1-14 4l-2-3m0 5v-5h5',
};

/** Create an unlabelled glyph for a control with its own accessible name. */
export function workspaceIcon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const path = document.createElementNS(ns, 'path');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '18');
  svg.setAttribute('height', '18');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', name === 'more' ? '3.6' : '1.75');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.dataset.icon = name;
  path.setAttribute('d', paths[name]);
  svg.append(path);
  return svg;
}
