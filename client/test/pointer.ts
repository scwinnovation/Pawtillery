/** jsdom has no PointerEvent: a MouseEvent of the pointer type, with the pointer fields added. */
export function pointer(
  type: string,
  init: { x?: number; y?: number; id?: number; kind?: 'mouse' | 'touch' | 'pen'; button?: number } = {},
): MouseEvent {
  const e = new MouseEvent(type, {
    bubbles: true, cancelable: true, clientX: init.x ?? 0, clientY: init.y ?? 0, button: init.button ?? 0,
  });
  Object.defineProperties(e, {
    pointerId: { value: init.id ?? 1 },
    pointerType: { value: init.kind ?? 'touch' },
    isPrimary: { value: (init.id ?? 1) === 1 },
  });
  return e;
}
