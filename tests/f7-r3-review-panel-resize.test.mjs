import assert from 'node:assert/strict';
import { attachReviewPanel } from '../public/review-panel.mjs';

class FakeElement {
  constructor(tagName = 'div') {
    this.tagName = tagName;
    this.style = {};
    this.attributes = new Map();
    this.listeners = new Map();
    this.children = [];
    this.classList = { values: new Set(), add: (name) => this.classList.values.add(name), remove: (name) => this.classList.values.delete(name) };
  }
  addEventListener(type, listener) { this.listeners.set(type, listener); }
  removeEventListener(type, listener) { if (this.listeners.get(type) === listener) this.listeners.delete(type); }
  dispatch(type, event = {}) { this.listeners.get(type)?.({ target: this, button: 0, pointerId: 1, preventDefault() {}, stopPropagation() {}, ...event }); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  removeAttribute(name) { this.attributes.delete(name); }
  closest() { return null; }
  append(child) { child.parentNode = this; this.children.push(child); }
  remove() { this.parentNode?.children.splice(this.parentNode.children.indexOf(this), 1); }
  setPointerCapture() {}
  releasePointerCapture() {}
  querySelector(selector) { return selector === '.modal-header' ? this.header : null; }
  getBoundingClientRect() {
    return {
      left: Number.parseFloat(this.style.left) || 0,
      top: Number.parseFloat(this.style.top) || 0,
      width: Number.parseFloat(this.style.width) || 560,
      height: Number.parseFloat(this.style.height) || 360,
    };
  }
}

const win = { innerWidth: 1200, innerHeight: 900, addEventListener() {}, removeEventListener() {} };
const doc = { defaultView: win, createElement: (tag) => new FakeElement(tag) };
class FakeDialog extends FakeElement {
  constructor() {
    super('dialog');
    this.ownerDocument = doc;
    this.open = true;
    this.header = new FakeElement('header');
  }
}

const dialog = new FakeDialog();
const originalInline = Object.fromEntries(['left', 'top', 'right', 'bottom', 'margin', 'width', 'height'].map((key) => [key, dialog.style[key] ?? '']));
const dispose = attachReviewPanel(dialog);
const handle = dialog.children[0];
assert.equal(handle.className, 'review-resize-handle');
assert.equal(Number.parseFloat(dialog.style.left) + Number.parseFloat(dialog.style.width), 1186, 'initial panel is right-clamped');

handle.dispatch('pointerdown', { clientX: 100, clientY: 300 });
handle.dispatch('pointermove', { clientX: 70, clientY: 320 });
let left = Number.parseFloat(dialog.style.left);
let width = Number.parseFloat(dialog.style.width);
let height = Number.parseFloat(dialog.style.height);
assert.equal(left, 596, 'dragging the southwest grip moves the left edge');
assert.equal(width, 590, 'dragging left grows the panel');
assert.equal(left + width, 1186, 'pointer resize preserves the right edge');
assert.equal(height, 380, 'pointer resize keeps the bottom edge interactive');
handle.dispatch('pointerup', { clientX: 70, clientY: 320 });

handle.dispatch('keydown', { key: 'ArrowLeft' });
left = Number.parseFloat(dialog.style.left);
width = Number.parseFloat(dialog.style.width);
assert.equal(width, 600, 'left arrow grows the panel');
assert.equal(left + width, 1186, 'keyboard resize preserves the right edge');
handle.dispatch('keydown', { key: 'ArrowRight' });
assert.equal(Number.parseFloat(dialog.style.width), 590, 'right arrow shrinks the panel');
assert.equal(Number.parseFloat(dialog.style.left) + Number.parseFloat(dialog.style.width), 1186, 'keyboard shrink preserves the right edge');

dialog.header.dispatch('pointerdown', { clientX: 200, clientY: 200 });
dialog.header.dispatch('pointermove', { clientX: 4, clientY: 200 });
dialog.header.dispatch('pointerup', { clientX: 4, clientY: 200 });
const movedRight = Number.parseFloat(dialog.style.left) + Number.parseFloat(dialog.style.width);
assert.equal(movedRight, 990, 'dragging the panel changes its right edge before resizing');
handle.dispatch('pointerdown', { clientX: 100, clientY: 300 });
handle.dispatch('pointermove', { clientX: 1100, clientY: 300 });
left = Number.parseFloat(dialog.style.left);
width = Number.parseFloat(dialog.style.width);
assert.equal(width, 320, 'west resize clamps to the minimum width');
assert.equal(left + width, movedRight, 'minimum-width clamp preserves the moved panel right edge');
handle.dispatch('pointerup', { clientX: 1100, clientY: 300 });
handle.dispatch('keydown', { key: 'ArrowLeft' });
left = Number.parseFloat(dialog.style.left);
width = Number.parseFloat(dialog.style.width);
assert.equal(width, 330, 'left arrow grows the panel from its minimum width');
assert.equal(left + width, movedRight, 'keyboard grow preserves the moved panel right edge');
handle.dispatch('keydown', { key: 'ArrowRight' });
assert.equal(Number.parseFloat(dialog.style.width), 320, 'right arrow returns to minimum width');
assert.equal(Number.parseFloat(dialog.style.left) + Number.parseFloat(dialog.style.width), movedRight, 'keyboard minimum clamp preserves the moved panel right edge');

handle.dispatch('pointerdown', { clientX: 100, clientY: 300 });
handle.dispatch('pointermove', { clientX: -1000, clientY: 300 });
assert.equal(Number.parseFloat(dialog.style.left), 14, 'resize clamps the left edge to the viewport');
assert.equal(Number.parseFloat(dialog.style.width), 1172, 'resize clamps width to the viewport');
assert.equal(Number.parseFloat(dialog.style.left) + Number.parseFloat(dialog.style.width), 1186, 'viewport clamp retains the opposite edge');
handle.dispatch('pointerup', { clientX: -1000, clientY: 300 });

dispose();
assert.equal(dialog.children.length, 0, 'dispose removes the resize grip');
assert.equal(dialog.classList.values.has('language-review-panel'), false, 'dispose removes the panel class');
assert.deepEqual(Object.fromEntries(Object.keys(originalInline).map((key) => [key, dialog.style[key]])), originalInline, 'dispose restores prior inline styles');
console.log('PASS: southwest pointer resize, keyboard resize, viewport clamp, opposite-edge anchor, and cleanup');


