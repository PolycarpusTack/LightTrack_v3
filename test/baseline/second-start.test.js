/**
 * Starting LightTrack while it already runs brings its window to the front, also when
 * the window is hidden in the tray (it was only restored and focused, so it stayed hidden).
 */
const { revealWindow } = require('../../src/main/core/app-lifecycle');

function fakeWindow({ visible = true, minimized = false, destroyed = false } = {}) {
  const calls = [];
  return {
    calls,
    isDestroyed: () => destroyed,
    isVisible: () => visible,
    isMinimized: () => minimized,
    show: () => calls.push('show'),
    restore: () => calls.push('restore'),
    focus: () => calls.push('focus')
  };
}

describe('second start', () => {
  test('second start: a window hidden in the tray is shown and focused', () => {
    const win = fakeWindow({ visible: false });
    revealWindow(win);
    expect(win.calls).toEqual(['show', 'focus']);
  });

  test('second start: a minimised window is restored and focused', () => {
    const win = fakeWindow({ minimized: true });
    revealWindow(win);
    expect(win.calls).toEqual(['restore', 'focus']);
  });

  test('second start: no window, or a destroyed one, is left alone', () => {
    expect(() => revealWindow(null)).not.toThrow();
    const gone = fakeWindow({ destroyed: true });
    revealWindow(gone);
    expect(gone.calls).toEqual([]);
  });
});
