// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

const componentPath = '../src/renderer/src/editor/ClipMotionControls';
const i18nPath = '../src/renderer/src/i18n';

it('lets users select easing, entrance/exit motion, camera motion, and reset all motion fields', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const { setLanguage } = await import(i18nPath);
  setLanguage('en');
  const { ClipMotionControls } = await import(componentPath);

  const change = vi.fn();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(
        createElement(ClipMotionControls, {
          effects: { easing: 'linear', motionIn: 'none', motionInMs: 0, motionOut: 'none', motionOutMs: 0, motionPreset: 'none' },
          durationMs: 3000,
          onChange: change,
          resetKey: 'clip-1',
          disabled: false
        })
      )
    );

    const easeInButton = [...host.querySelectorAll<HTMLButtonElement>('.clip-easing-button')].find(
      (btn) => btn.textContent === 'Ease in'
    )!;
    await act(async () => easeInButton.click());
    expect(change).toHaveBeenCalledWith({ easing: 'easeIn' });

    const entranceSelect = host.querySelector<HTMLSelectElement>('select[aria-label="Entrance effect"]')!;
    await act(async () => {
      entranceSelect.value = 'slideLeft';
      entranceSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(change).toHaveBeenCalledWith({ motionIn: 'slideLeft', motionInMs: 600 });

    const cameraSelect = host.querySelector<HTMLSelectElement>('select[aria-label="Camera motion"]')!;
    await act(async () => {
      cameraSelect.value = 'kenBurnsIn';
      cameraSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(change).toHaveBeenCalledWith({ motionPreset: 'kenBurnsIn' });

    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Reset motion"]')!.click());
    expect(change).toHaveBeenLastCalledWith({
      easing: 'linear',
      motionIn: 'none',
      motionInMs: 0,
      motionOut: 'none',
      motionOutMs: 0,
      motionPreset: 'none'
    });
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
