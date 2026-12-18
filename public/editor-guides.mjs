import { registerTranslation, t } from './i18n.mjs';
registerTranslation(
  'Formatierungszeichen: Absatzenden und Zeilenumbrüche',
  'Formatting marks: paragraph ends and line breaks'
);

// Screen-only canvas. No marker characters or wrapper nodes enter the manuscript.
export function createEditorGuides({ editor, scroll, column, button, getProject, getPageGeometry }) {
  const canvas = editor.ownerDocument.createElement('canvas');
  canvas.className = 'editor-guides';
  canvas.setAttribute('aria-hidden', 'true');
  column.append(canvas);
  let enabled = false,
    frame = 0,
    paragraphs = null,
    projectId = '';
  const key = () => `draftbound:editor-guides:${getProject()?.id || ''}`;
  const schedule = () => {
    if (enabled && !frame) frame = requestAnimationFrame(draw);
  };
  const invalidate = () => {
    paragraphs = null;
    schedule();
  };
  function draw() {
    frame = 0;
    if (!enabled || !editor.isConnected || !scroll.clientWidth || !scroll.clientHeight) return;
    const viewport = scroll.getBoundingClientRect(),
      outer = column.getBoundingClientRect(),
      dpr = Math.min(2, window.devicePixelRatio || 1, Math.sqrt(4000000 / (scroll.clientWidth * scroll.clientHeight)));
    const width = scroll.clientWidth,
      height = scroll.clientHeight;
    canvas.style.left = `${viewport.left - outer.left}px`;
    canvas.style.top = `${viewport.top - outer.top}px`;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    if (canvas.width !== Math.ceil(width * dpr)) canvas.width = Math.ceil(width * dpr);
    if (canvas.height !== Math.ceil(height * dpr)) canvas.height = Math.ceil(height * dpr);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    paragraphs ||= [...editor.querySelectorAll('p,h2,h3,h4,h5,h6,blockquote,li')].filter(
      (p) => !p.querySelector('p,h2,h3,h4,h5,h6,blockquote,li')
    );
    const paper = editor.closest('.paper'),
      scale = paper?.offsetWidth ? paper.getBoundingClientRect().width / paper.offsetWidth : 1;
    const geometry = getPageGeometry?.(), columnFlow = geometry ? editor.closest('.page-flow') : null;
    const origin = columnFlow?.getBoundingClientRect().top;
    const pitch = (geometry?.pagePitchY || 0) * scale;
    const row = pitch > 0 && Number.isFinite(origin) ? y => Math.floor((y - origin + 0.25) / pitch) : null;
    // Within a spread vertical positions restart for every sheet. Only row indices are monotonic.
    let lo = 0,
      hi = paragraphs.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const bottom = paragraphs[mid].getBoundingClientRect().bottom;
      if (row ? row(bottom) < row(viewport.top) : bottom < viewport.top) lo = mid + 1;
      else hi = mid;
    }
    ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--muted').trim() || '#879a98';
    let painted = 0;
    const mark = (range, symbol, style, fallback) => {
      const r = (row ? Array.from(range.getClientRects()).at(-1) : undefined) || range.getBoundingClientRect(),
        box = r.height ? r : fallback;
      if (!box || box.bottom < viewport.top || box.top > viewport.bottom || box.right < viewport.left || box.left > viewport.right) return;
      const font = Math.max(8, parseFloat(style.fontSize) * scale * 0.85);
      ctx.font = `${font}px "Segoe UI",sans-serif`;
      ctx.fillText(symbol, box.right - viewport.left + 1, box.top - viewport.top + Math.min(box.height || font, font));
    };
    for (let i = lo; i < paragraphs.length && painted < 160; i++) {
      const p = paragraphs[i],
        bounds = p.getBoundingClientRect();
      if (row ? row(bounds.top) > row(viewport.bottom) : bounds.top > viewport.bottom) break;
      if (bounds.bottom < viewport.top) continue;
      const style = getComputedStyle(p),
        end = document.createRange();
      let tail = p.lastChild;
      while (tail?.lastChild) tail = tail.lastChild;
      if (tail?.nodeType === 3) {
        end.setStart(tail, tail.data.length);
        end.collapse(true);
      } else {
        end.selectNodeContents(p);
        end.collapse(false);
      }
      const tailBounds = (row ? Array.from(p.getClientRects()).at(-1) : undefined) || bounds;
      const emptyEnd = {
        top: tailBounds.bottom - parseFloat(style.lineHeight) * scale,
        bottom: tailBounds.bottom,
        left: tailBounds.left,
        right: tailBounds.left + (parseFloat(style.textIndent) || 0) * scale,
        height: parseFloat(style.lineHeight) * scale,
      };
      mark(end, '¶', style, emptyEnd);
      painted++;
      const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
      let node,
        inspected = 0;
      while ((node = walker.nextNode()) && inspected < 8000 && painted < 160) {
        if (node.nodeType === 1 && node.tagName === 'BR' && node.previousSibling) {
          const r = document.createRange();
          r.setStartBefore(node);
          r.collapse(true);
          mark(r, '↵', style, bounds);
          painted++;
        }
        if (node.nodeType !== 3) continue;
        const text = node.data;
        inspected += text.length;
        for (let at = text.indexOf('\n'); at >= 0 && painted < 160; at = text.indexOf('\n', at + 1)) {
          const r = document.createRange();
          r.setStart(node, at);
          r.setEnd(node, at + 1);
          mark(r, '↵', style, bounds);
          painted++;
        }
      }
    }
  }
  function languageChanged() {
    button.title = t('Formatierungszeichen: Absatzenden und Zeilenumbrüche');
    schedule();
  }
  function setEnabled(value, persist = true) {
    enabled = !!value;
    canvas.hidden = !enabled;
    button.setAttribute('aria-pressed', String(enabled));
    languageChanged();
    if (persist && projectId)
      try {
        localStorage.setItem(key(), String(enabled));
      } catch {}
    if (enabled) schedule();
    else {
      cancelAnimationFrame(frame);
      frame = 0;
      canvas.width = canvas.height = 1;
    }
  }
  const toggle = () => setEnabled(!enabled);
  button.addEventListener('mousedown', prevent);
  button.addEventListener('click', toggle);
  function prevent(event) {
    event.preventDefault();
  }
  const mutation = new MutationObserver(invalidate);
  mutation.observe(editor, { childList: true, subtree: true });
  const resize = new ResizeObserver(schedule);
  resize.observe(scroll);
  scroll.addEventListener('scroll', schedule, { passive: true });
  editor.addEventListener('input', schedule);
  window.addEventListener('draftbound-language', languageChanged);
  window.addEventListener('draftbound-editor-geometry', schedule);
  setEnabled(false, false);
  return {
    refresh: schedule,
    projectChanged() {
      const id = getProject()?.id || '';
      if (id !== projectId) {
        projectId = id;
        let value = false;
        try {
          value = localStorage.getItem(key()) === 'true';
        } catch {}
        setEnabled(value, false);
      }
      invalidate();
    },
    dispose() {
      cancelAnimationFrame(frame);
      mutation.disconnect();
      resize.disconnect();
      scroll.removeEventListener('scroll', schedule);
      editor.removeEventListener('input', schedule);
      button.removeEventListener('mousedown', prevent);
      button.removeEventListener('click', toggle);
      window.removeEventListener('draftbound-language', languageChanged);
      window.removeEventListener('draftbound-editor-geometry', schedule);
      canvas.remove();
    },
  };
}
