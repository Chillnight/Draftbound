const DEFAULT_WINDOW_SIZE = Object.freeze({ width: 1450, height: 980 });
const MINIMUM_WINDOW_SIZE = Object.freeze({ width: 900, height: 680 });

/**
 * Fits the startup window into the selected display's work area, in DIP.
 * The returned position keeps the window centered in that same work area.
 * @param {{ x: number, y: number, width: number, height: number }} workArea
 * @returns {{ x: number, y: number, width: number, height: number, minWidth: number, minHeight: number }}
 */
export function getInitialWindowBounds(workArea) {
  if (!workArea || ![workArea.x, workArea.y, workArea.width, workArea.height].every(Number.isFinite)
    || workArea.width <= 0 || workArea.height <= 0) {
    throw new TypeError('A valid display work area is required.');
  }

  const width = Math.min(DEFAULT_WINDOW_SIZE.width, workArea.width);
  const height = Math.min(DEFAULT_WINDOW_SIZE.height, workArea.height);

  return {
    x: workArea.x + Math.floor((workArea.width - width) / 2),
    y: workArea.y + Math.floor((workArea.height - height) / 2),
    width,
    height,
    minWidth: Math.min(MINIMUM_WINDOW_SIZE.width, width),
    minHeight: Math.min(MINIMUM_WINDOW_SIZE.height, height)
  };
}
