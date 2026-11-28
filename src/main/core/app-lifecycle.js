/**
 * Start-up, quit and navigation guards (C-10).
 */
const path = require('path');
const { fileURLToPath } = require('url');

const samePath = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);

/**
 * Whether the window may navigate to a URL: only the app's own index.html (any hash or
 * query). A malformed URL is refused, never thrown.
 * @param {string} url - The URL the page asked for
 * @param {string} indexPath - Path of the app's index.html
 */
function isAllowedNavigation(url, indexPath) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'file:') return false;
    parsed.hash = '';
    parsed.search = '';
    return samePath(path.resolve(fileURLToPath(parsed)), path.resolve(indexPath));
  } catch {
    return false;
  }
}

/**
 * An event handler that always calls preventDefault and starts `run` only the first
 * time. Used for before-quit, which fires again while the first cleanup is still running.
 * @param {() => Promise<void>|void} run
 */
function runOnce(run) {
  let started = false;
  return event => {
    event?.preventDefault?.();
    if (started) return;
    started = true;
    run();
  };
}

/**
 * Bring the window to the front when LightTrack is started again: show it if it is
 * hidden in the tray, restore it if it is minimised, then focus it.
 * @param {Electron.BrowserWindow|null} win
 */
function revealWindow(win) {
  if (!win || win.isDestroyed()) return;
  if (!win.isVisible()) win.show();
  if (win.isMinimized()) win.restore();
  win.focus();
}

module.exports = { isAllowedNavigation, runOnce, revealWindow };
