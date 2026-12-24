import { useEffect, useLayoutEffect, useReducer, useRef, type RefObject } from 'react';

const MIN_ZOOM = .2;
const MAX_ZOOM = 1.8;
const WHEEL_CONTROL = 'input, textarea, select, audio, video, [contenteditable]:not([contenteditable="false"]), [role="menu"], [role="dialog"], [role="slider"], [role="combobox"], [role="listbox"]';
const NATIVE_CONTROL = 'input, textarea, select, button, label, summary, a, audio, video, [role="button"], [role="menuitem"], [role="listbox"], [contenteditable]:not([contenteditable="false"]), [role="menu"], [role="dialog"], [role="slider"], [role="combobox"]';

type Input = {
  viewport: RefObject<HTMLDivElement | null>;
  zoom: number;
  setZoom: (zoom: number) => void;
  active: boolean;
  fit: () => void;
  surface?: 'canvas' | 'timeline';
  zoomRange?: readonly [number, number];
};

/** View-only navigation. It never updates node positions or media timing. */
export function useCanvasNavigation(input: Input) {
  const latest = useRef(input);
  latest.current = input;
  const zoomRef = useRef(input.zoom);
  // A batch can end at its starting zoom while changing the scroll anchor.
  const [revision, commitNavigation] = useReducer((value: number) => value + 1, 0);
  const pending = useRef<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    zoomRef.current = input.zoom;
    if (pending.current && input.viewport.current) {
      input.viewport.current.scrollLeft = pending.current.left;
      input.viewport.current.scrollTop = pending.current.top;
      pending.current = null;
    }
  }, [input.zoom, input.viewport, revision]);

  const zoomTo = (requested: number, anchor?: { x: number; y: number }) => {
    const element = latest.current.viewport.current;
    if (!element || !Number.isFinite(requested)) return;
    const [minimum, maximum] = latest.current.zoomRange ?? [MIN_ZOOM, MAX_ZOOM];
    const next = Math.min(maximum, Math.max(minimum, requested));
    const previous = zoomRef.current;
    if (next === previous) return;
    const point = anchor ?? { x: element.clientWidth / 2, y: element.clientHeight / 2 };
    const scroll = pending.current ?? { left: element.scrollLeft, top: element.scrollTop };
    pending.current = { left: Math.max(0, (scroll.left + point.x) * next / previous - point.x), top: latest.current.surface === 'timeline' ? scroll.top : Math.max(0, (scroll.top + point.y) * next / previous - point.y) };
    zoomRef.current = next;
    latest.current.setZoom(next);
    commitNavigation();
  };
  const zoomToRef = useRef(zoomTo);
  zoomToRef.current = zoomTo;

  useEffect(() => {
    const element = input.viewport.current;
    if (!element || !input.active) return;
    let space = false;
    let pan: { id: number; x: number; y: number; left: number; top: number; spacePan: boolean } | null = null;
    let zoomDrag: { id: number; y: number; zoom: number; anchor: { x: number; y: number } } | null = null;
    const nativeControl = (target: EventTarget | null) => target instanceof Element && !!target.closest(NATIVE_CONTROL);
    const capturePointer = (id: number) => {
      try { element.setPointerCapture?.(id); } catch { /* Ignore capture failures on detached/synthetic pointers. */ }
    };
    const stop = () => {
      const id = pan?.id ?? zoomDrag?.id;
      pan = null; zoomDrag = null;
      delete element.dataset.zooming;
      delete element.dataset.panning;
      if (id !== undefined && element.hasPointerCapture?.(id)) element.releasePointerCapture(id);
    };
    const reset = () => { space = false; delete element.dataset.panReady; stop(); };
    const onVisibilityChange = () => { if (document.hidden) reset(); };
    const wheel = (event: WheelEvent) => {
      if (event.defaultPrevented || (event.target instanceof Element && !!event.target.closest(WHEEL_CONTROL)) || (!event.ctrlKey && !event.metaKey) || !event.deltaY || pan || zoomDrag) return;
      // Chromium reports trackpad pinch as Ctrl-marked wheel; Command also enables zoom.
      // The DOM API cannot reliably distinguish physical Ctrl+wheel from pinch.
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientHeight : 1;
      // preventDefault consumes both axes: explicitly retain diagonal horizontal movement.
      if (event.deltaX) panBy(event.deltaX * (event.deltaMode === 2 ? element.clientWidth : unit), 0);
      const pixels = event.deltaY * unit;
      zoomToRef.current(zoomRef.current * Math.exp(-Math.max(-100, Math.min(100, pixels)) * .002), { x: event.clientX - rect.left, y: event.clientY - rect.top });
    };
    const panBy = (x: number, y: number) => {
      const current = pending.current ?? { left: element.scrollLeft, top: element.scrollTop };
      const next = { left: Math.max(0, current.left + x), top: Math.max(0, current.top + y) };
      element.scrollLeft = next.left; element.scrollTop = next.top;
      if (pending.current) pending.current = next;
    };
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing && (zoomDrag || pan || space)) { reset(); event.preventDefault(); event.stopPropagation(); return; }
      if (input.surface === 'timeline' || event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || nativeControl(event.target) || event.target !== element) return;
      let handled = true;
      switch (event.key.toLowerCase()) {
        case ' ': space = true; element.dataset.panReady = 'true'; break;
        case '+': case '=': zoomToRef.current(zoomRef.current * 1.2); break;
        case '-': case '_': zoomToRef.current(zoomRef.current / 1.2); break;
        case '0': zoomToRef.current(1); break;
        case 'f': latest.current.fit(); break;
        case 'arrowleft': panBy(event.shiftKey ? -240 : -60, 0); break;
        case 'arrowright': panBy(event.shiftKey ? 240 : 60, 0); break;
        case 'arrowup': panBy(0, event.shiftKey ? -240 : -60); break;
        case 'arrowdown': panBy(0, event.shiftKey ? 240 : 60); break;
        default: handled = false;
      }
      if (handled) { event.preventDefault(); event.stopPropagation(); }
    };
    const keyup = (event: KeyboardEvent) => {
      if (event.key === ' ') { space = false; delete element.dataset.panReady; if (pan?.spacePan) stop(); }
      if ((event.key === 'Control' || event.key === 'Meta') && !event.ctrlKey && !event.metaKey && zoomDrag) stop();
    };
    const down = (event: PointerEvent) => {
      if (input.surface === 'timeline' || event.defaultPrevented || nativeControl(event.target)) return;
      if (pan || zoomDrag) { event.preventDefault(); event.stopPropagation(); return; }
      if (event.button === 0 && (event.ctrlKey || event.metaKey)) {
        event.preventDefault(); event.stopPropagation();
        element.focus({ preventScroll: true });
        const rect = element.getBoundingClientRect();
        zoomDrag = { id: event.pointerId, y: event.clientY, zoom: zoomRef.current, anchor: { x: event.clientX - rect.left, y: event.clientY - rect.top } };
        element.dataset.zooming = 'true';
        capturePointer(event.pointerId);
        return;
      }
      if (event.button !== 1 && !(event.button === 0 && space)) {
        if (event.button === 0) element.focus({ preventScroll: true });
        return;
      }
      event.preventDefault(); event.stopPropagation();
      element.focus({ preventScroll: true });
      pan = { id: event.pointerId, x: event.clientX, y: event.clientY, left: element.scrollLeft, top: element.scrollTop, spacePan: event.button === 0 && space };
      element.dataset.panning = 'true';
      capturePointer(event.pointerId);
    };
    const move = (event: PointerEvent) => {
      if (zoomDrag?.id === event.pointerId) {
        if (!event.ctrlKey && !event.metaKey) { stop(); return; }
        event.preventDefault();
        const exponent = Math.max(-10, Math.min(10, (zoomDrag.y - event.clientY) * .005));
        zoomToRef.current(zoomDrag.zoom * Math.exp(exponent), zoomDrag.anchor);
        return;
      }
      if (!pan || pan.id !== event.pointerId) return;
      event.preventDefault();
      element.scrollLeft = pan.left - event.clientX + pan.x;
      element.scrollTop = pan.top - event.clientY + pan.y;
    };
    const end = (event: PointerEvent) => { if (event.pointerId === pan?.id || event.pointerId === zoomDrag?.id) stop(); };
    const focusout = (event: FocusEvent) => { if (!(event.relatedTarget instanceof Node) || !element.contains(event.relatedTarget)) reset(); };
    const auxiliary = (event: MouseEvent) => { if (event.button === 1 && !nativeControl(event.target)) event.preventDefault(); };
    element.addEventListener('wheel', wheel, { passive: false });
    element.addEventListener('keydown', keydown);
    element.addEventListener('pointerdown', down, true);
    element.addEventListener('pointermove', move);
    element.addEventListener('pointerup', end);
    element.addEventListener('pointercancel', end);
    element.addEventListener('lostpointercapture', end);
    element.addEventListener('focusout', focusout);
    element.addEventListener('auxclick', auxiliary);
    window.addEventListener('keyup', keyup);
    window.addEventListener('blur', reset);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      reset(); pending.current = null;
      element.removeEventListener('wheel', wheel);
      element.removeEventListener('keydown', keydown);
      element.removeEventListener('pointerdown', down, true);
      element.removeEventListener('pointermove', move);
      element.removeEventListener('pointerup', end);
      element.removeEventListener('pointercancel', end);
      element.removeEventListener('lostpointercapture', end);
      element.removeEventListener('focusout', focusout);
      element.removeEventListener('auxclick', auxiliary);
      window.removeEventListener('keyup', keyup);
      window.removeEventListener('blur', reset);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [input.active, input.viewport, input.surface]);
  const resetView = (zoom: number) => {
    zoomTo(zoom, { x: 0, y: 0 });
    const element = latest.current.viewport.current;
    const top = latest.current.surface === 'timeline' ? element?.scrollTop ?? 0 : 0;
    if (element) { element.scrollLeft = 0; element.scrollTop = top; }
    if (pending.current) pending.current = { left: 0, top };
  };
  return { zoomTo, resetView };
}
