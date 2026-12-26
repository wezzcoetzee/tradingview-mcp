import { evaluate, getClient } from '../connection.js';
import { waitFor } from '../wait.js';
import { sleep, type WithDeps } from './_page.js';

export async function get({ _deps }: WithDeps = {}) {
  const symbols = await (_deps?.evaluate || evaluate)(`
    (function() {
      var container = document.querySelector('[class*="layout__area--right"]');
      if (!container) return { symbols: [], source: 'no_container' };
      if (container.offsetWidth < 50) return { symbols: [], source: 'panel_closed' };

      var results = [];
      var seen = {};

      var symbolEls = container.querySelectorAll('[data-symbol-full]');
      for (var i = 0; i < symbolEls.length; i++) {
        var sym = symbolEls[i].getAttribute('data-symbol-full');
        if (!sym || seen[sym]) continue;
        seen[sym] = true;

        var row = symbolEls[i].closest('[class*="row"]') || symbolEls[i].parentElement;
        var cells = row ? row.querySelectorAll('[class*="cell"], [class*="column"]') : [];
        var nums = [];
        for (var j = 0; j < cells.length; j++) {
          var t = cells[j].textContent.trim();
          if (t && /^[\\-+]?[\\d,]+\\.?\\d*%?$/.test(t.replace(/[\\s,]/g, ''))) nums.push(t);
        }
        results.push({ symbol: sym, last: nums[0] || null, change: nums[1] || null, change_percent: nums[2] || null });
      }

      if (results.length > 0) return { symbols: results, source: 'data_attributes' };

      var items = container.querySelectorAll('[class*="symbolName"], [class*="tickerName"], [class*="symbol-"]');
      for (var k = 0; k < items.length; k++) {
        var text = items[k].textContent.trim();
        if (text && /^[A-Z][A-Z0-9.:!]{0,20}$/.test(text) && !seen[text]) {
          seen[text] = true;
          results.push({ symbol: text, last: null, change: null, change_percent: null });
        }
      }

      return { symbols: results, source: results.length > 0 ? 'text_scan' : 'empty' };
    })()
  `);

  if (symbols?.source === 'panel_closed' || symbols?.source === 'no_container') {
    return { success: false, error: 'Watchlist panel is closed. Open it with ui_open_panel (panel: "watchlist").', source: symbols.source, count: 0, symbols: [] };
  }

  return {
    success: true,
    count: symbols?.symbols?.length || 0,
    source: symbols?.source || 'unknown',
    symbols: symbols?.symbols || [],
  };
}

/** Compares `EXCHANGE:TICKER` input to a listed symbol; falls back to the ticker part when one side omits the exchange. */
export function symbolMatches(requested: string, listed: string): boolean {
  const want = requested.trim().toUpperCase();
  const have = listed.trim().toUpperCase();
  if (want === have) return true;
  const ticker = (s: string) => s.slice(s.indexOf(':') + 1);
  return (!want.includes(':') || !have.includes(':')) && ticker(want) === ticker(have);
}

const CLICK_ADD_SYMBOL_BUTTON = `
  (function() {
    var selectors = [
      '[data-name="add-symbol-button"]',
      '[aria-label="Add symbol"]',
      '[aria-label*="Add symbol"]',
      'button[class*="addSymbol"]',
    ];
    for (var s = 0; s < selectors.length; s++) {
      var btn = document.querySelector(selectors[s]);
      if (btn && btn.offsetParent !== null) { btn.click(); return { found: true, selector: selectors[s] }; }
    }
    var container = document.querySelector('[class*="layout__area--right"]');
    if (container) {
      var buttons = container.querySelectorAll('button');
      for (var i = 0; i < buttons.length; i++) {
        var ariaLabel = buttons[i].getAttribute('aria-label') || '';
        if (/add.*symbol/i.test(ariaLabel) || buttons[i].textContent.trim() === '+') {
          buttons[i].click();
          return { found: true, method: 'fallback' };
        }
      }
    }
    return { found: false };
  })()
`;

export async function add({ symbol }: { symbol: string }) {
  const c = await getClient();

  const panelState = await evaluate(`
    (function() {
      var btn = document.querySelector('[data-name="base-watchlist-widget-button"]')
        || document.querySelector('[aria-label*="Watchlist"]');
      if (!btn) return { error: 'Watchlist button not found' };
      var isActive = btn.getAttribute('aria-pressed') === 'true'
        || btn.classList.toString().indexOf('Active') !== -1
        || btn.classList.toString().indexOf('active') !== -1;
      if (!isActive) { btn.click(); return { opened: true, clickedAdd: false }; }
      var addRes = ${CLICK_ADD_SYMBOL_BUTTON};
      return { opened: false, clickedAdd: addRes.found };
    })()
  `);

  if (panelState?.error) throw new Error(panelState.error);

  if (!panelState?.clickedAdd) {
    const { ok: addFound } = await waitFor<{ found: boolean }>(
      CLICK_ADD_SYMBOL_BUTTON,
      (r) => r.found,
      { timeout: 3000, interval: 100 },
    );
    if (!addFound) throw new Error('Add symbol button not found in watchlist panel');
  }

  // Only type if the focused element is a text input inside the watchlist panel or a dialog
  const { ok: inputFocused } = await waitFor<boolean>(`
    (function() {
      var el = document.activeElement;
      if (!el || el.tagName !== 'INPUT') return false;
      return !!el.closest('[class*="layout__area--right"], [role="dialog"]');
    })()
  `, Boolean, { timeout: 2000, interval: 80 });
  if (!inputFocused) {
    return { success: false, symbol, error: 'Watchlist search input is not focused; nothing was typed' };
  }

  await c.Input.insertText({ text: symbol });
  await sleep(400);

  await c.Input.dispatchKeyEvent({ type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await c.Input.dispatchKeyEvent({ type: 'keyUp', key: 'Enter', code: 'Enter' });
  await sleep(150);

  await c.Input.dispatchKeyEvent({ type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await c.Input.dispatchKeyEvent({ type: 'keyUp', key: 'Escape', code: 'Escape' });

  const deadline = Date.now() + 3000;
  for (;;) {
    const { symbols } = await get();
    if (symbols.some((s: { symbol: string }) => symbolMatches(symbol, s.symbol))) {
      return { success: true, symbol, action: 'added' };
    }
    const left = deadline - Date.now();
    if (left <= 0) {
      return { success: false, symbol, error: 'Symbol not found in the watchlist after adding' };
    }
    await sleep(Math.min(150, left));
  }
}
