// The native selection and IME of each editor need their own document. This
// local document shares the window, origin and application memory governor.
const words = language => (de, en) => language === 'en' ? en : de;

async function loadView(frame) {
  const page = frame.contentDocument;
  const load = (element, attrs) => new Promise((resolve, reject) => {
    const node = Object.assign(page.createElement(element), attrs);
    node.onload = resolve;
    node.onerror = () => reject(new Error('Draftbound · ' + (attrs.href || attrs.src)));
    page.head.append(node);
  });
  const mount = page.createElement('main');
  mount.id = 'section-workspace';
  page.body.append(mount);
  await Promise.all([
    load('link', { rel:'stylesheet', href:'/main-range.css' }),
    load('script', { type:'module', src:'/main-range-frame.mjs' }),
  ]);
  return frame.contentWindow.mountMainRange;
}

export async function openMainRange({desktop, id, reason, language, onReady, selection}) {
  if (document.querySelector('#main-range-window')) return;
  const tr = words(language);
  const previous = document.title;
  const layer = document.createElement('dialog');
  layer.id = 'main-range-window';
  layer.setAttribute('aria-label', tr('Manuskript','Manuscript'));
  layer.addEventListener('cancel', event => event.preventDefault());
  // Keep the existing page visible until the initial viewport is painted.
  layer.style.visibility = 'hidden';
  const frame = document.createElement('iframe');
  frame.title = layer.getAttribute('aria-label');
  layer.append(frame);
  document.body.append(layer);
  layer.showModal();
  // Native menu shortcuts and window dragging remain inside the modal surface.
  const titleBar = document.querySelector('body > .desktop-titlebar');

  let host, controls, closeRequested = false, finish;
  const done = new Promise(resolve => { finish = resolve; });
  const action = name => {
    if (controls && !host) controls.command(name);
    else if (name === 'close' || name === 'library') closeRequested = true;
  };
  const blockOuterKeys = event => {
    if (event.target?.closest?.('.desktop-titlebar')) return;
    if (event.target?.closest?.('#main-range-window') || document.activeElement === layer)
      event.stopImmediatePropagation();
  };
  window.addEventListener('keydown', blockOuterKeys, true);
  let listening;
  try {
    const mount = await loadView(frame);
    host = await desktop.openRange(id, action, selection);
    if (closeRequested) return;
    const config = await host.initialize();
    if (!config || closeRequested) return;
    controls = await mount({
      host, config, reason, finish,
      setTitle: title => { document.title = title; },
    });
    listening = desktop.memory.subscribe(sample => controls.budget(sample));
    await host.ready();
    // Only the clean close handshake can finish a live session.
    host = null;
    onReady?.();
    if (titleBar) layer.prepend(titleBar);
    layer.style.visibility = '';
    frame.focus();
    if (closeRequested) controls.command('close');
    await done;
  } finally {
    try {
      listening?.();
      controls?.dispose();
      await host?.cancelStart();
    } finally {
      window.removeEventListener('keydown', blockOuterKeys, true);
      if (titleBar?.parentElement === layer) document.body.prepend(titleBar);
      layer.close();
      layer.remove();
      document.title = previous;
    }
  }
}
