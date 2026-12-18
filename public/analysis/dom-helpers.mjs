// Small DOM helpers for the panel views. Elements are built with properties and listeners, never with HTML strings from
// data, so no text of the manuscript can become markup.

/**
 * Creates an element.
 * @param {Document} doc
 * @param {string} tag
 * @param {{className?:string, text?:string, attrs?:Record<string,string|number|boolean>, on?:Record<string,EventListener>, props?:Record<string,unknown>}} [options]
 * @param {(Node|string|null|undefined|false)[]} [children]
 * @returns {HTMLElement}
 */
export function element(doc, tag, options = {}, children = []) {
  const node = doc.createElement(tag);
  if (options.className) node.className = options.className;
  if (options.text !== undefined) node.textContent = options.text;
  for (const [name, value] of Object.entries(options.attrs ?? {})) {
    if (value === null || value === undefined) continue;
    // Boolean attributes (hidden, disabled) are written when true; aria-* keeps the text "true" or "false".
    if (typeof value === 'boolean' && !name.startsWith('aria-')) {
      if (value) node.setAttribute(name, '');
      continue;
    }
    node.setAttribute(name, String(value));
  }
  for (const [name, value] of Object.entries(options.props ?? {})) node[name] = value;
  for (const [type, listener] of Object.entries(options.on ?? {})) node.addEventListener(type, listener);
  for (const child of children) {
    if (child === false || child === null || child === undefined) continue;
    node.append(typeof child === 'string' ? doc.createTextNode(child) : child);
  }
  return node;
}

/**
 * A labelled control: the label text and the control itself, linked by id.
 * @param {Document} doc
 * @param {string} id
 * @param {string} labelText
 * @param {HTMLElement} control
 */
export function labelled(doc, id, labelText, control) {
  control.id = id;
  return element(doc, 'label', { className: 'analysis-field' }, [element(doc, 'span', { text: labelText }), control]);
}

/** Removes all children of a node. */
export function clearNode(node) {
  node.replaceChildren();
}
