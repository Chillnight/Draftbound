/** Transfer only fresh binary outputs whose view owns the complete backing buffer. */
export function backendResultTransferList(operation, result) {
  let view;
  if ((operation === 'archive-create' || operation === 'json-stringify') && result instanceof Uint8Array) view = result;
  else if (operation === 'json-stringify' && result?.sceneHeader instanceof Uint8Array) view = result.sceneHeader;
  else if (operation === 'make-export' && result?.data instanceof Uint8Array) view = result.data;
  if (!view || !(view.buffer instanceof ArrayBuffer)
      || view.byteOffset !== 0 || view.byteLength !== view.buffer.byteLength) return [];
  return [view.buffer];
}
