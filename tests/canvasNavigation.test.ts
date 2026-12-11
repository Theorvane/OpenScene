// @vitest-environment jsdom
import { act, createElement, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCanvasNavigation } from '../src/renderer/src/editor/useCanvasNavigation';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let viewport: HTMLDivElement;
let navigation: ReturnType<typeof useCanvasNavigation>;
const fit = vi.fn();
function Harness({ active = true, surface = 'canvas', zoomRange }: { active?: boolean; surface?: 'canvas' | 'timeline'; zoomRange?: readonly [number, number] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  navigation = useCanvasNavigation({ viewport: ref, zoom, setZoom, active, fit, surface, ...(zoomRange ? { zoomRange } : {}) });
  return createElement('div', { ref, tabIndex: 0, 'data-zoom': zoom },
    createElement('div', { 'data-node': true }, 'Node'), createElement('input'), createElement('button', null, 'Action'));
}
beforeEach(async () => {
  fit.mockClear(); host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  await act(async () => root.render(createElement(Harness)));
  viewport = host.firstElementChild as HTMLDivElement;
  Object.defineProperties(viewport, { clientWidth: { value: 800 }, clientHeight: { value: 600 } });
  viewport.getBoundingClientRect = () => ({ left: 10, top: 20 } as DOMRect);
  viewport.setPointerCapture = vi.fn(); viewport.releasePointerCapture = vi.fn(); viewport.hasPointerCapture = () => true;
  viewport.scrollLeft = 200; viewport.scrollTop = 100; viewport.focus();
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
const key = (target: Element | Window, name: string, extras = {}) => {
  const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...extras });
  target.dispatchEvent(event); return event;
};
const pointer = (type: string, values = {}, target: Element = viewport) => {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, ...values });
  Object.defineProperty(event, 'pointerId', { value: 1 }); target.dispatchEvent(event); return event;
};
describe('canvas navigation', () => {
  it('leaves ordinary wheel and two-finger scrolling unzoomed', async () => {
    for (const values of [{ deltaY: -100 }, { deltaX: 30, deltaY: -2 }, { deltaY: -10, altKey: true }]) {
      const event = new WheelEvent('wheel', { ...values, bubbles: true, cancelable: true });
      await act(async () => viewport.dispatchEvent(event));
      expect(event.defaultPrevented).toBe(false);
    }
    expect(Number(viewport.dataset.zoom)).toBe(1);
  });
  it.each(['ctrlKey', 'metaKey'])('recognizes %s wheel zoom consistently', async modifier => {
    const event = new WheelEvent('wheel', { deltaY: -100, [modifier]: true, bubbles: true, cancelable: true });
    await act(async () => viewport.dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true); expect(Number(viewport.dataset.zoom)).toBeGreaterThan(1);
  });
  it.each(['ctrlKey', 'metaKey'])('zooms with %s primary drag without panning or starting node movement', async modifier => {
    const node = viewport.querySelector('[data-node]')!; const nodeDown = vi.fn(); node.addEventListener('pointerdown', nodeDown);
    await act(async () => {
      expect(pointer('pointerdown', { button: 0, clientX: 310, clientY: 220, [modifier]: true }, node).defaultPrevented).toBe(true);
      pointer('pointermove', { clientX: 310, clientY: 120, [modifier]: true });
    });
    const zoom = Number(viewport.dataset.zoom);
    expect(zoom).toBeGreaterThan(1); expect(nodeDown).not.toHaveBeenCalled();
    expect((viewport.scrollLeft + 300) / zoom).toBeCloseTo(500);
    expect((viewport.scrollTop + 200) / zoom).toBeCloseTo(300);
    await act(async () => pointer('pointermove', { clientX: 310, clientY: 270, [modifier]: true }));
    expect(Number(viewport.dataset.zoom)).toBeLessThan(1);
    window.dispatchEvent(new KeyboardEvent('keyup', { key: modifier === 'metaKey' ? 'Meta' : 'Control' }));
    const stoppedZoom = viewport.dataset.zoom;
    await act(async () => pointer('pointermove', { clientY: 100, [modifier]: true }));
    expect(viewport.dataset.zoom).toBe(stoppedZoom); expect(viewport.dataset.zooming).toBeUndefined();
  });
  it.each(['pointerup', 'pointercancel', 'lostpointercapture', 'blur', 'escape', 'modifier release'])('ends zoom drag on %s', async ending => {
    pointer('pointerdown', { button: 0, clientX: 310, clientY: 220, ctrlKey: true });
    await act(async () => pointer('pointermove', { clientY: 200, ctrlKey: true }));
    if (ending === 'blur') window.dispatchEvent(new Event('blur'));
    else if (ending === 'escape') key(viewport, 'Escape', { ctrlKey: true });
    else if (ending === 'modifier release') pointer('pointermove', { clientY: 180 });
    else pointer(ending);
    const zoom = viewport.dataset.zoom;
    await act(async () => pointer('pointermove', { clientY: 100, ctrlKey: true }));
    expect(viewport.dataset.zoom).toBe(zoom); expect(viewport.dataset.zooming).toBeUndefined();
  });
  it('anchors repeated pinch zoom at the cursor and clamps large deltas', async () => {
    await act(async () => {
      for (let i = 0; i < 2; i++) viewport.dispatchEvent(new WheelEvent('wheel', { ctrlKey: true, deltaY: -100, clientX: 310, clientY: 220, bubbles: true, cancelable: true }));
    });
    const zoom = Number(viewport.dataset.zoom);
    expect(zoom).toBeGreaterThan(1);
    expect((viewport.scrollLeft + 300) / zoom).toBeCloseTo(500);
    expect((viewport.scrollTop + 200) / zoom).toBeCloseTo(300);
    await act(async () => navigation.zoomTo(100)); expect(Number(viewport.dataset.zoom)).toBe(1.8);
    await act(async () => navigation.zoomTo(0)); expect(Number(viewport.dataset.zoom)).toBe(.2);
  });
  it('flushes changed anchors even when opposite wheel events return to the starting zoom', async () => {
    await act(async () => {
      viewport.dispatchEvent(new WheelEvent('wheel', { ctrlKey: true, deltaY: -100, clientX: 310, clientY: 220, cancelable: true }));
      viewport.dispatchEvent(new WheelEvent('wheel', { ctrlKey: true, deltaY: 100, clientX: 110, clientY: 220, cancelable: true }));
    });
    expect(Number(viewport.dataset.zoom)).toBeCloseTo(1);
    expect(viewport.scrollLeft).toBeCloseTo(200 + 200 * (1 - Math.exp(-.2)));
  });
  it('zooms over ordinary buttons while retaining native input wheel behavior', async () => {
    const event = new WheelEvent('wheel', { ctrlKey: true, deltaY: -100, bubbles: true, cancelable: true });
    await act(async () => viewport.querySelector('button')!.dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true); expect(Number(viewport.dataset.zoom)).toBeGreaterThan(1);
  });
  it('uses timeline limits and preserves vertical track offset and editing keys', async () => {
    await act(async () => root.render(createElement(Harness, { surface: 'timeline', zoomRange: [1, 5] })));
    viewport.scrollTop = 100;
    await act(async () => viewport.dispatchEvent(new WheelEvent('wheel', { ctrlKey: true, deltaY: -100, clientX: 310, clientY: 220, cancelable: true })));
    expect(viewport.scrollTop).toBe(100);
    expect(key(viewport, ' ').defaultPrevented).toBe(false);
    expect(key(viewport, 'ArrowRight').defaultPrevented).toBe(false);
    await act(async () => navigation.zoomTo(100)); expect(Number(viewport.dataset.zoom)).toBe(5);
    await act(async () => navigation.zoomTo(.1)); expect(Number(viewport.dataset.zoom)).toBe(1);
  });
  it('keeps horizontal scrolling and native controls untouched, but handles line and page wheel units', async () => {
    const horizontal = new WheelEvent('wheel', { deltaX: 80, bubbles: true, cancelable: true });
    const inputWheel = new WheelEvent('wheel', { ctrlKey: true, deltaY: 100, bubbles: true, cancelable: true });
    await act(async () => { viewport.dispatchEvent(horizontal); viewport.querySelector('input')!.dispatchEvent(inputWheel); });
    expect(horizontal.defaultPrevented).toBe(false); expect(inputWheel.defaultPrevented).toBe(false);
    expect(Number(viewport.dataset.zoom)).toBe(1);
    await act(async () => viewport.dispatchEvent(new WheelEvent('wheel', { ctrlKey: true, deltaY: -1, deltaMode: 1, cancelable: true })));
    expect(Number(viewport.dataset.zoom)).toBeGreaterThan(1);
    await act(async () => viewport.dispatchEvent(new WheelEvent('wheel', { ctrlKey: true, deltaY: 1, deltaMode: 2, cancelable: true })));
    expect(Number(viewport.dataset.zoom)).toBeLessThan(1);
  });
  it('preserves the horizontal component of diagonal wheel gestures while zooming vertically', async () => {
    await act(async () => viewport.dispatchEvent(new WheelEvent('wheel', { ctrlKey: true, deltaX: 80, deltaY: -10, clientX: 310, clientY: 220, cancelable: true })));
    const zoom = Number(viewport.dataset.zoom);
    expect((viewport.scrollLeft + 300) / zoom).toBeCloseTo(580);
  });
  it('scopes zoom/reset/fit and arrow keys to the viewport and protects text, modifiers and IME', async () => {
    await act(async () => { expect(key(viewport, '+').defaultPrevented).toBe(true); });
    expect(Number(viewport.dataset.zoom)).toBeGreaterThan(1);
    await act(async () => { key(viewport, '0'); key(viewport, 'f'); key(viewport, 'ArrowRight'); });
    expect(Number(viewport.dataset.zoom)).toBe(1); expect(fit).toHaveBeenCalledOnce();
    expect(viewport.scrollLeft).toBeGreaterThan(200);
    await act(async () => {
      expect(key(viewport.querySelector('input')!, 'f').defaultPrevented).toBe(false);
      expect(key(viewport.querySelector('button')!, ' ').defaultPrevented).toBe(false);
      expect(key(viewport, 'f', { isComposing: true }).defaultPrevented).toBe(false);
      expect(key(viewport, 'f', { metaKey: true }).defaultPrevented).toBe(false);
    });
    expect(fit).toHaveBeenCalledOnce();
  });
  it('pans with Space+drag before a node drag, clears on blur/cancel, and supports middle drag', async () => {
    const node = viewport.querySelector('[data-node]')!; const nodeDown = vi.fn(); node.addEventListener('pointerdown', nodeDown);
    await act(async () => {
      key(viewport, ' ');
      expect(pointer('pointerdown', { button: 0, clientX: 100, clientY: 100 }, node).defaultPrevented).toBe(true);
      pointer('pointermove', { clientX: 140, clientY: 120 });
    });
    expect(viewport.scrollLeft).toBe(160); expect(viewport.scrollTop).toBe(80); expect(nodeDown).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('blur'));
    pointer('pointermove', { clientX: 200 }); expect(viewport.scrollLeft).toBe(160);
    pointer('pointerdown', { button: 0 }, node); expect(nodeDown).toHaveBeenCalledOnce();
    pointer('pointerdown', { button: 1, clientX: 100, clientY: 100 }); pointer('pointermove', { clientX: 80, clientY: 70 });
    expect(viewport.scrollLeft).toBe(180); expect(viewport.scrollTop).toBe(110);
    pointer('pointercancel'); pointer('pointermove', { clientX: 0 }); expect(viewport.scrollLeft).toBe(180);
  });
  it('resets fit scroll to the origin and releases lost pointer capture without stale movement', async () => {
    await act(async () => { navigation.zoomTo(1.5); navigation.resetView(.75); });
    expect(Number(viewport.dataset.zoom)).toBe(.75);
    expect(viewport.scrollLeft).toBe(0); expect(viewport.scrollTop).toBe(0);
    pointer('pointerdown', { button: 1, clientX: 100, clientY: 100 });
    pointer('lostpointercapture');
    pointer('pointermove', { clientX: 20, clientY: 20 });
    expect(viewport.scrollLeft).toBe(0); expect(viewport.dataset.panning).toBeUndefined();
    const label = document.createElement('label'); label.textContent = 'Checkbox'; viewport.append(label);
    await act(async () => key(viewport, ' '));
    expect(pointer('pointerdown', { button: 0 }, label).defaultPrevented).toBe(false);
  });
  it('removes listeners and panning when inactive, without consuming future keys or wheel', async () => {
    await act(async () => key(viewport, ' '));
    await act(async () => root.render(createElement(Harness, { active: false })));
    const event = new WheelEvent('wheel', { ctrlKey: true, deltaY: -100, cancelable: true }); viewport.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false); expect(key(viewport, '+').defaultPrevented).toBe(false);
    expect(viewport.dataset.panning).toBeUndefined();
  });
});
