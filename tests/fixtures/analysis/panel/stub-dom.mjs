// A small document stand-in for the panel tests (review A5). It keeps elements with attributes, classes, listeners and
// children, and answers the few selectors the panel uses. No DOM framework and no dependency: the tests check the logic
// of the panel (switch, lifecycle, focus, language, projects), not the rendering.

class StubText {
  constructor(text) {
    this.nodeType = 3;
    this.textContent = text;
    this.parentNode = null;
  }
}

/** `tag`, `#id`, `.class`, `[attr]` and `[attr="value"]`, combined without spaces (`input[role="switch"]`). */
function matches(element, selector) {
  const parts = selector.match(/^([a-z]*)((?:#[\w-]+|\.[\w-]+|\[[\w-]+(?:="[^"]*")?\])*)$/);
  if (!parts) throw new Error(`stub selector not supported: ${selector}`);
  const [, tag, rest] = parts;
  if (tag && element.tagName !== tag.toUpperCase()) return false;
  // Values in quotes ("/analysis/analysis.css") must not be read as ids or classes.
  const bare = rest.replace(/="[^"]*"/g, '');
  for (const [, id] of bare.matchAll(/#([\w-]+)/g)) if (element.id !== id) return false;
  for (const [, cls] of bare.matchAll(/\.([\w-]+)/g)) if (!element.classList.contains(cls)) return false;
  for (const [, name, value] of rest.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)) {
    if (!element.attributes.has(name)) return false;
    if (value !== undefined && element.attributes.get(name) !== value) return false;
  }
  return true;
}

function* descendants(node) {
  for (const child of node.children) {
    if (child.nodeType === 1) {
      yield child;
      yield* descendants(child);
    }
  }
}

class StubClassList {
  constructor(element) {
    this.element = element;
  }
  #names() {
    return new Set((this.element.attributes.get('class') ?? '').split(' ').filter(Boolean));
  }
  #write(names) {
    this.element.attributes.set('class', [...names].join(' '));
  }
  add(...names) {
    const set = this.#names();
    for (const name of names) set.add(name);
    this.#write(set);
  }
  remove(...names) {
    const set = this.#names();
    for (const name of names) set.delete(name);
    this.#write(set);
  }
  contains(name) {
    return this.#names().has(name);
  }
  toggle(name, force) {
    const next = force ?? !this.contains(name);
    if (next) this.add(name);
    else this.remove(name);
    return next;
  }
}

export class StubElement {
  constructor(document, tagName) {
    this.ownerDocument = document;
    this.tagName = tagName.toUpperCase();
    this.nodeType = 1;
    this.children = [];
    this.parentNode = null;
    this.attributes = new Map();
    this.listeners = new Map();
    this.style = { values: {}, setProperty: (name, value) => (this.style.values[name] = value) };
    this.classList = new StubClassList(this);
    this.value = '';
    this.checked = false;
    this.disabled = false;
    this.focusCalls = 0;
    this.scrolled = false;
  }
  get nextSibling() {
    if (!this.parentNode) return null;
    const index = this.parentNode.children.indexOf(this);
    return this.parentNode.children[index + 1] ?? null;
  }
  get id() {
    return this.attributes.get('id') ?? '';
  }
  set id(value) {
    this.attributes.set('id', value);
  }
  get className() {
    return this.attributes.get('class') ?? '';
  }
  set className(value) {
    this.attributes.set('class', value);
  }
  get hidden() {
    return this.attributes.has('hidden');
  }
  set hidden(value) {
    if (value) this.attributes.set('hidden', '');
    else this.attributes.delete('hidden');
    for (const callback of this.observers ?? []) callback();
  }
  get dataset() {
    const data = {};
    for (const [name, value] of this.attributes) {
      if (name.startsWith('data-')) data[name.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())] = value;
    }
    return data;
  }
  get textContent() {
    return this.children.map((child) => child.textContent ?? '').join('');
  }
  set textContent(value) {
    this.children = [];
    if (value !== undefined && value !== '') this.append(String(value));
  }
  contains(target) {
    for (let node = target; node; node = node.parentNode) if (node === this) return true;
    return false;
  }
  get isConnected() {
    for (let node = this; node; node = node.parentNode) if (node === this.ownerDocument.body || node === this.ownerDocument.head) return true;
    return false;
  }
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
    if (name === 'hidden') this.hidden = true;
  }
  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }
  removeAttribute(name) {
    this.attributes.delete(name);
  }
  append(...nodes) {
    for (const node of nodes) {
      const child = typeof node === 'string' ? this.ownerDocument.createTextNode(node) : node;
      if (child.parentNode) child.remove();
      child.parentNode = this;
      this.children.push(child);
    }
  }
  insertBefore(node, reference) {
    if (reference === null) {
      this.append(node);
      return node;
    }
    const index = this.children.indexOf(reference);
    if (index < 0) throw new Error('reference node is not a child');
    if (node === reference) return node;
    if (node.parentNode) node.remove();
    node.parentNode = this;
    this.children.splice(index, 0, node);
    return node;
  }
  replaceChildren(...nodes) {
    for (const child of this.children) child.parentNode = null;
    this.children = [];
    this.append(...nodes);
  }
  remove() {
    if (!this.parentNode) return;
    this.parentNode.children = this.parentNode.children.filter((child) => child !== this);
    this.parentNode = null;
  }
  querySelector(selector) {
    for (const element of descendants(this)) if (matches(element, selector)) return element;
    return null;
  }
  querySelectorAll(selector) {
    return [...descendants(this)].filter((element) => matches(element, selector));
  }
  closest() {
    return null;
  }
  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(listener);
  }
  removeEventListener(type, listener) {
    this.listeners.set(type, (this.listeners.get(type) ?? []).filter((item) => item !== listener));
  }
  /** Calls the listeners of an event; returns their results (a promise when a listener is async). */
  dispatch(type, event = {}) {
    const results = (this.listeners.get(type) ?? []).map((listener) =>
      listener({ type, target: this, preventDefault() {}, ...event })
    );
    return results.length === 1 ? results[0] : Promise.all(results);
  }
  focus() {
    this.focusCalls += 1;
    this.ownerDocument.activeElement = this;
  }
  scrollIntoView() {
    this.scrolled = true;
  }
  setPointerCapture() {}
}

/**
 * A document with the parts of the app the panel touches: the editor toolbar, the manuscript view with the editor, the
 * head for the stylesheet link, and a window that records its listeners.
 */
export function createStubDocument() {
  const document = {
    activeElement: null,
    createElement: (tag) => new StubElement(document, tag),
    createTextNode: (text) => new StubText(text),
  };
  document.body = new StubElement(document, 'body');
  document.head = new StubElement(document, 'head');
  const toolbar = new StubElement(document, 'div');
  toolbar.className = 'editor-toolbar';
  const reviewButton = new StubElement(document, 'button');
  reviewButton.id = 'review-button';
  toolbar.append(reviewButton);
  const view = new StubElement(document, 'section');
  view.id = 'manuscript-view';
  const editor = new StubElement(document, 'div');
  editor.id = 'editor';
  view.append(editor);
  document.body.append(toolbar, view);
  const windowListeners = new Map();
  // A MutationObserver that only knows attribute changes of `hidden` (what the view gate of the panel observes).
  class StubMutationObserver {
    constructor(callback) {
      this.callback = callback;
    }
    observe(target) {
      this.target = target;
      (target.observers ??= new Set()).add(this.callback);
    }
    disconnect() {
      this.target?.observers?.delete(this.callback);
    }
  }
  document.defaultView = {
    MutationObserver: StubMutationObserver,
    addEventListener: (type, listener) => windowListeners.set(type, [...(windowListeners.get(type) ?? []), listener]),
    removeEventListener: (type, listener) => windowListeners.set(type, (windowListeners.get(type) ?? []).filter((fn) => fn !== listener)),
    dispatch: (type) => (windowListeners.get(type) ?? []).forEach((listener) => listener({ type })),
  };
  document.querySelector = (selector) => document.body.querySelector(selector) ?? document.head.querySelector(selector);
  document.querySelectorAll = (selector) => document.body.querySelectorAll(selector);
  document.toolbar = toolbar;
  document.view = view;
  document.editor = editor;
  return document;
}

