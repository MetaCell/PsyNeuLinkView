import { Action, InputType } from '@projectstorm/react-canvas-core';

/*
 * Moving around the canvas: scroll to pan, pinch or Ctrl/⌘ + scroll to zoom (as in Figma or
 * Miro), the zoom buttons (ZoomControls.js), and fitting a model to the window when it opens.
 *
 * Positions on screen are model positions × zoom + offset (projectstorm's canvas transform).
 */

export const MIN_ZOOM = 10;      // %, as projectstorm's own wheel zoom
export const MAX_ZOOM = 200;
// When a model opens, it's zoomed out to fit the window, but no further than this: smaller, a
// layer's name can't be read. A bigger model then shows its top part; scrolling shows the rest.
export const MIN_ZOOM_ON_OPEN = 50;
const MARGIN = 24;               // px kept clear around a fitted model

/**
 * The part of the canvas not covered by the tool bar on the left or the Model Hierarchy panel on
 * the right, in screen coordinates.
 */
export function visibleArea(engine) {
  const canvas = engine.getCanvas();
  if (!canvas) return null;
  const area = canvas.getBoundingClientRect();
  let { left, right } = area;
  const tools = document.querySelector('.sidebar:not(.right)');
  if (tools) left = Math.max(left, tools.getBoundingClientRect().right);
  const panel = document.querySelector('.MuiDrawer-paperAnchorRight');
  if (panel && panel.getBoundingClientRect().width > 0) right = Math.min(right, panel.getBoundingClientRect().left);
  return { left, right, top: area.top, bottom: area.bottom, canvas: area };
}

/** The model's extent in model coordinates, from what's drawn (every node, compositions included). */
function modelBounds(engine) {
  const canvas = engine.getCanvas();
  const nodes = canvas ? canvas.querySelectorAll('.node[data-nodeid]') : [];
  if (!nodes.length) return null;
  const model = engine.getModel();
  const zoom = model.getZoomLevel() / 100;
  const origin = canvas.getBoundingClientRect();
  let left = Infinity; let top = Infinity; let right = -Infinity; let bottom = -Infinity;
  nodes.forEach((node) => {
    const r = node.getBoundingClientRect();
    left = Math.min(left, r.left); top = Math.min(top, r.top);
    right = Math.max(right, r.right); bottom = Math.max(bottom, r.bottom);
  });
  const toModel = (x, y) => ({
    x: (x - origin.left - model.getOffsetX()) / zoom,
    y: (y - origin.top - model.getOffsetY()) / zoom,
  });
  const a = toModel(left, top);
  const b = toModel(right, bottom);
  return { x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y };
}

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/**
 * Zooms and moves the canvas so the whole model shows in the visible area, centred, at no more
 * than 100% and no less than minZoom. If it doesn't fit at minZoom, its top part shows.
 * Returns false if there's nothing drawn yet.
 */
export function fitToWindow(engine, { minZoom = MIN_ZOOM } = {}) {
  const area = visibleArea(engine);
  const bounds = modelBounds(engine);
  if (!area || !bounds || bounds.width <= 0 || bounds.height <= 0) return false;
  const width = area.right - area.left - 2 * MARGIN;
  const height = area.bottom - area.top - 2 * MARGIN;
  const zoom = clamp(Math.min(width / bounds.width, height / bounds.height, 1) * 100, minZoom, 100);
  const z = zoom / 100;
  const model = engine.getModel();
  model.setZoomLevel(zoom);
  const x = area.left + MARGIN + Math.max(0, (width - bounds.width * z) / 2);
  const y = area.top + MARGIN + Math.max(0, (height - bounds.height * z) / 2);
  model.setOffset(x - area.canvas.left - bounds.x * z, y - area.canvas.top - bounds.y * z);
  engine.repaintCanvas();
  return true;
}

/** Zooms to zoom (%), keeping the point (screen coordinates) where it is. */
export function zoomTo(engine, zoom, point) {
  const model = engine.getModel();
  const canvas = engine.getCanvas();
  if (!canvas) return;
  const origin = canvas.getBoundingClientRect();
  const before = model.getZoomLevel() / 100;
  const after = clamp(zoom, MIN_ZOOM, MAX_ZOOM) / 100;
  const px = point.x - origin.left;
  const py = point.y - origin.top;
  model.setZoomLevel(after * 100);
  model.setOffset(px - ((px - model.getOffsetX()) / before) * after, py - ((py - model.getOffsetY()) / before) * after);
  engine.repaintCanvas();
}

/** Zooms in or out by factor around the middle of the visible area (the zoom buttons). */
export function zoomBy(engine, factor) {
  const area = visibleArea(engine);
  if (!area) return;
  zoomTo(engine, engine.getModel().getZoomLevel() * factor,
    { x: (area.left + area.right) / 2, y: (area.top + area.bottom) / 2 });
}

// Whether the wheel event is for something inside the canvas that scrolls by itself (e.g. a
// long properties panel), which then should scroll instead of the canvas.
function insideScrollable(event, canvas) {
  for (let el = event.target; el && el !== canvas; el = el.parentElement) {
    const style = window.getComputedStyle(el);
    if (/(auto|scroll)/.test(style.overflowY) && el.scrollHeight > el.clientHeight) return true;
    if (/(auto|scroll)/.test(style.overflowX) && el.scrollWidth > el.clientWidth) return true;
  }
  return false;
}

/**
 * Replaces projectstorm's wheel zoom: scrolling (mouse wheel, two fingers on a trackpad) pans;
 * pinching, or scrolling with Ctrl or ⌘ held, zooms around the pointer.
 */
export function installCanvasNavigation(engine) {
  const bus = engine.getActionEventBus();
  bus.getActionsForType(InputType.MOUSE_WHEEL).forEach((action) => bus.deregisterAction(action));
  bus.registerAction(new Action({
    type: InputType.MOUSE_WHEEL,
    fire: ({ event }) => {
      const canvas = engine.getCanvas();
      if (!canvas || insideScrollable(event, canvas)) return;
      event.stopPropagation();
      // Lines or pages instead of pixels (some mice): about 16 px a line.
      const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.clientHeight : 1;
      const dx = event.deltaX * scale;
      const dy = event.deltaY * scale;
      const model = engine.getModel();
      if (event.ctrlKey || event.metaKey) {
        // A trackpad pinch arrives as a wheel event with ctrlKey set and small, fractional
        // deltas; a mouse wheel notch is about 100. At most ×1.25 per event either way.
        const pinch = event.ctrlKey && dy % 1 !== 0;
        const factor = clamp(Math.exp(-dy / (pinch ? 100 : 450)), 0.8, 1.25);
        zoomTo(engine, model.getZoomLevel() * factor, { x: event.clientX, y: event.clientY });
      } else {
        // Shift + wheel scrolls sideways on a mouse.
        const [sx, sy] = event.shiftKey && dx === 0 ? [dy, 0] : [dx, dy];
        model.setOffset(model.getOffsetX() - sx, model.getOffsetY() - sy);
        engine.repaintCanvas();
      }
    },
  }));
}

// The canvas the zoom buttons act on: the main one, or an open composition's.
let activeEngine = null;
const engineListeners = new Set();

export function setActiveEngine(engine) {
  activeEngine = engine;
  engineListeners.forEach((listener) => listener(engine));
}

export function onActiveEngine(listener) {
  engineListeners.add(listener);
  listener(activeEngine);
  return () => engineListeners.delete(listener);
}
