import { evaluate, KNOWN_PATHS, safeString, requireFinite } from '../connection.js';
import { CHART_API, type WithDeps } from './_page.js';
import { symbolMatches } from '../wait.js';

const MAX_OHLCV_BARS = 500;
const MAX_TRADES = 20;
const BARS_PATH = KNOWN_PATHS.mainSeriesBars;

// In-page helper: locate the first strategy data source on the chart.
// Used by getStrategyResults / getTrades / getEquity to avoid drift.
// A non-empty filter picks the strategy whose name contains it (case-insensitive).
const FIND_STRATEGY_JS = `
  function findStrategy(sources, filter) {
    for (var i = 0; i < sources.length; i++) {
      var s = sources[i];
      if (!s || !s.metaInfo) continue;
      var mi = s.metaInfo();
      if (!mi || mi.is_price_study !== false) continue;
      if (filter && (mi.description || mi.shortDescription || '').toLowerCase().indexOf(filter) === -1) continue;
      if (s.reportData || s.performance || s.ordersData || s.equityData) return s;
    }
    return null;
  }
`;

/** In-page literal for a strategy name filter, lowercased to match findStrategy. */
const strategyFilter = (filter?: string) => safeString((filter ?? '').toLowerCase());

const ALLOWED_GRAPHICS_COLLECTIONS = new Set(['dwglines', 'dwglabels', 'dwgboxes', 'dwgtablecells']);
const ALLOWED_GRAPHICS_MAP_KEYS = new Set(['lines', 'labels', 'boxes', 'tableCells']);

export function buildGraphicsJS(collectionName: string, mapKey: string, filter?: string) {
  if (!ALLOWED_GRAPHICS_COLLECTIONS.has(collectionName)) {
    throw new Error(`buildGraphicsJS: unsupported collectionName "${collectionName}"`);
  }
  if (!ALLOWED_GRAPHICS_MAP_KEYS.has(mapKey)) {
    throw new Error(`buildGraphicsJS: unsupported mapKey "${mapKey}"`);
  }
  return `
    (function() {
      var chart = window.TradingViewApi._activeChartWidgetWV.value()._chartWidget;
      var model = chart.model();
      var sources = model.model().dataSources();
      var results = [];
      var available = [];
      var errors = [];
      var filter = ${safeString(filter || '')}.toLowerCase();
      for (var si = 0; si < sources.length; si++) {
        var s = sources[si];
        if (!s.metaInfo) continue;
        try {
          var meta = s.metaInfo();
          var name = meta.description || meta.shortDescription || '';
          if (!name) continue;
          available.push(name);
          if (filter && name.toLowerCase().indexOf(filter) === -1) continue;
          var g = s._graphics;
          if (!g || !g._primitivesCollection) continue;
          var pc = g._primitivesCollection;
          var items = [];
          try {
            var outer = pc.${collectionName};
            if (outer) {
              var inner = outer.get('${mapKey}');
              if (inner) {
                var coll = inner.get(false);
                if (coll && coll._primitivesDataById && coll._primitivesDataById.size > 0) {
                  coll._primitivesDataById.forEach(function(v, id) { items.push({id: id, raw: v}); });
                }
              }
            }
          } catch(e) { errors.push(name + ': ' + String(e)); }
          if (items.length === 0 && '${collectionName}' === 'dwgtablecells') {
            try {
              var tcOuter = pc.dwgtablecells;
              if (tcOuter) {
                var tcColl = tcOuter.get('tableCells');
                if (tcColl && tcColl._primitivesDataById && tcColl._primitivesDataById.size > 0) {
                  tcColl._primitivesDataById.forEach(function(v, id) { items.push({id: id, raw: v}); });
                }
              }
            } catch(e) {}
          }
          if (items.length > 0) results.push({name: name, count: items.length, items: items});
        } catch(e) { errors.push(String(e)); }
      }
      return {studies: results, available: available, errors: errors};
    })()
  `;
}

/** Fields TradingView keeps on a line, label, box or table cell primitive; which ones are set depends on the collection. */
interface GraphicsRaw {
  y1?: number; y2?: number; x1?: number; x2?: number;
  st?: number; w?: number; ci?: number;
  t?: string; y?: number; x?: number; yl?: string; sz?: string; tci?: number;
  c?: number; bc?: number;
  tid?: number; row: number; col: number;
}
interface GraphicsItem { id: string | number; raw: GraphicsRaw }
interface GraphicsStudy { name: string; count: number; items: GraphicsItem[] }

type Evaluate = typeof evaluate;

/**
 * Read one graphics collection from every study matching `filter` (case-insensitive).
 * A filter that matches nothing returns the available study names instead of a silent empty list.
 */
export async function readGraphics(collectionName: string, mapKey: string, filter = '', ev: Evaluate = evaluate) {
  const raw: { studies: GraphicsStudy[]; available: string[] } | null = await ev(buildGraphicsJS(collectionName, mapKey, filter));
  const studies = raw?.studies ?? [];
  const available = raw?.available ?? [];
  const missed = filter && !available.some(n => n.toLowerCase().includes(filter.toLowerCase()));
  return { studies, notes: missed ? { warning: `No study name contains "${filter}"`, available_studies: available } : {} };
}

const MAX_LEVELS = 50;

/** Distinct horizontal price levels, newest lines first, capped; sloped lines are not levels. */
export function horizontalLevels(items: GraphicsItem[], maxLevels = MAX_LEVELS): number[] {
  const seen = new Set<number>();
  for (let i = items.length - 1; i >= 0 && seen.size < maxLevels; i--) {
    const { y1, y2 } = items[i].raw;
    if (y1 != null && y1 === y2) seen.add(y1);
  }
  return [...seen].sort((a, b) => b - a);
}

/** Text rows per table with empty cells kept, so columns stay aligned. */
export function tableRows(items: GraphicsItem[]): { rows: string[] }[] {
  const tables = new Map<number, string[][]>();
  for (const { raw: v } of items) {
    const rows = tables.get(v.tid || 0) ?? [];
    (rows[v.row] ??= [])[v.col] = v.t || '';
    tables.set(v.tid || 0, rows);
  }
  return [...tables.values()].map(rows => ({
    rows: Array.from(rows, row => Array.from(row ?? [], c => c ?? '').join(' | ')).filter(r => r.replace(/[ |]/g, '')),
  }));
}

interface Bar { time: number; open: number; high: number; low: number; close: number; volume: number }

const isoSeconds = (t: number) => new Date(t * 1000).toISOString();

export function summarizeBars(bars: Bar[], chart?: { symbol: string; resolution: string }) {
  let high = -Infinity, low = Infinity, volSum = 0;
  for (const b of bars) {
    if (b.high > high) high = b.high;
    if (b.low < low) low = b.low;
    volSum += b.volume;
  }
  const first = bars[0];
  const last = bars[bars.length - 1];
  return {
    success: true, bar_count: bars.length,
    ...chart,
    period: { from: first.time, to: last.time, from_iso: isoSeconds(first.time), to_iso: isoSeconds(last.time) },
    open: first.open, close: last.close,
    high, low,
    range: high - low,
    change: last.close - first.open,
    change_pct: first.open !== 0
      ? Math.round(((last.close - first.open) / first.open) * 10000) / 100
      : null,
    avg_volume: Math.round(volSum / bars.length),
    last_5_bars: bars.slice(-5),
  };
}

export interface GetOhlcvParams extends WithDeps {
  count?: number;
  summary?: boolean;
  from?: number;
  to?: number;
}

export async function getOhlcv({ count, summary, from, to, _deps }: GetOhlcvParams = {}) {
  const ev: Evaluate = _deps?.evaluate || evaluate;
  const limit = Math.min(Math.max(1, Math.floor(count == null ? 100 : requireFinite(count, 'count'))), MAX_OHLCV_BARS);
  const fromTime = from == null ? -Infinity : requireFinite(from, 'from');
  const toTime = to == null ? Infinity : requireFinite(to, 'to');
  if (fromTime > toTime) throw new Error(`from (${fromTime}) must not be after to (${toTime})`);
  // Walk back from the newest loaded bar so the result is the latest `limit` bars inside [from, to].
  const data = await ev(`
    (function() {
      var bars = ${BARS_PATH};
      if (!bars || typeof bars.lastIndex !== 'function') return null;
      var result = [];
      var first = bars.firstIndex();
      for (var i = bars.lastIndex(); i >= first && result.length < ${limit}; i--) {
        var v = bars.valueAt(i);
        if (!v) continue;
        if (v[0] > ${toTime === Infinity ? 'Infinity' : toTime}) continue;
        if (v[0] < ${fromTime === -Infinity ? '-Infinity' : fromTime}) break;
        result.push({time: v[0], open: v[1], high: v[2], low: v[3], close: v[4], volume: v[5] || 0});
      }
      result.reverse();
      return {bars: result, total_bars: bars.size(), source: 'direct_bars', symbol: ${CHART_API}.symbol(), resolution: ${CHART_API}.resolution()};
    })()
  `);

  if (!data || !data.bars || data.bars.length === 0) {
    throw new Error(from != null || to != null
      ? 'No loaded bars in the requested from/to range. Only bars already loaded on the chart can be read; scroll or zoom there first.'
      : 'Could not extract OHLCV data. The chart may still be loading.');
  }
  if (summary) return summarizeBars(data.bars, { symbol: data.symbol, resolution: data.resolution });
  return { success: true, symbol: data.symbol, resolution: data.resolution, bar_count: data.bars.length, total_available: data.total_bars, source: data.source, bars: data.bars };
}

const RESOLVE_INPUTS_JS = `
function resolveStudyInputs(study) {
  var pineInputs = [];
  try { pineInputs = study.getInputValues(); } catch(e) {}
  if (Array.isArray(pineInputs) && pineInputs.length > 0) return pineInputs;

  try {
    var props = typeof study.properties === 'function' ? study.properties() : study._properties;
    var inputsProp = props && props.inputs;
    if (inputsProp) {
      var childs = typeof inputsProp.childs === 'function' ? inputsProp.childs() : inputsProp;
      var INTERNAL = /^_/;
      var keys = Object.keys(childs).filter(function(k) { return !INTERNAL.test(k); });
      if (keys.length > 0) {
        return keys.map(function(k) {
          var node = childs[k];
          var v = node.value;
          var current;
          if (typeof v === 'object' && v !== null && typeof v.value === 'function') {
            current = v.value();
          } else if ('_value' in node) {
            current = node._value;
          } else if (typeof v === 'function') {
            try { current = v(); } catch(e2) {}
          }
          return { id: k, value: current };
        });
      }
    }
  } catch(e) {}

  return [];
}
`;

export interface GetIndicatorParams extends WithDeps {
  entity_id: string;
}

export async function getIndicator({ entity_id, _deps }: GetIndicatorParams) {
  const ev = _deps?.evaluate || evaluate;
  const data = await ev(`
    (function() {
      ${RESOLVE_INPUTS_JS}
      var api = ${CHART_API};
      var study = api.getStudyById(${safeString(entity_id)});
      if (!study) return { error: 'Study not found: ' + ${safeString(entity_id)} };
      var result = { inputs: null, visible: null };
      try { result.visible = study.isVisible(); } catch(e) {}
      var info = Object.create(null);
      try { study.getInputsInfo().forEach(function(i) { info[i.id] = i; }); } catch(e) {}
      var rawInputs = resolveStudyInputs(study);
      result.inputs = Array.isArray(rawInputs) ? rawInputs.filter(function(inp) {
        if (!inp) return false;
        if (inp.id === 'text' && typeof inp.value === 'string' && inp.value.length > 200) return false;
        if (typeof inp.value === 'string' && inp.value.length > 500) return false;
        return true;
      }).map(function(inp) {
        var meta = info[inp.id] || {};
        return { id: inp.id, name: meta.name, type: meta.type, value: inp.value };
      }) : rawInputs;
      return result;
    })()
  `);

  if (data?.error) throw new Error(data.error);

  let inputs = data?.inputs;
  if (Array.isArray(inputs)) {
    inputs = inputs.filter(inp => {
      if (inp.id === 'text' && typeof inp.value === 'string' && inp.value.length > 200) return false;
      if (typeof inp.value === 'string' && inp.value.length > 500) return false;
      return true;
    });
  }
  return { success: true, entity_id, visible: data?.visible, inputs };
}

export interface StudyFilterParams extends WithDeps {
  /** Case-insensitive substring of the study name. */
  study_filter?: string;
}

export async function getStrategyResults({ study_filter, _deps }: StudyFilterParams = {}) {
  const ev: Evaluate = _deps?.evaluate || evaluate;
  const results = await ev(`
    (function() {
      ${FIND_STRATEGY_JS}
      try {
        var chart = ${CHART_API}._chartWidget;
        var sources = chart.model().model().dataSources();
        var strat = findStrategy(sources, ${strategyFilter(study_filter)});
        if (!strat) return {metrics: {}, source: 'internal_api', error: 'No strategy found on chart. Add a strategy indicator first (or check study_filter).'};
        var metrics = {};
        if (strat.reportData) {
          var rd = typeof strat.reportData === 'function' ? strat.reportData() : strat.reportData;
          if (rd && typeof rd === 'object') {
            if (typeof rd.value === 'function') rd = rd.value();
            if (rd) { var keys = Object.keys(rd); for (var k = 0; k < keys.length; k++) { var val = rd[keys[k]]; if (val !== null && val !== undefined && typeof val !== 'function') metrics[keys[k]] = val; } }
          }
        }
        if (Object.keys(metrics).length === 0 && strat.performance) {
          var perf = strat.performance();
          if (perf && typeof perf.value === 'function') perf = perf.value();
          if (perf && typeof perf === 'object') { var pkeys = Object.keys(perf); for (var p = 0; p < pkeys.length; p++) { var pval = perf[pkeys[p]]; if (pval !== null && pval !== undefined && typeof pval !== 'function') metrics[pkeys[p]] = pval; } }
        }
        return {metrics: metrics, source: 'internal_api'};
      } catch(e) { return {metrics: {}, source: 'internal_api', error: e.message}; }
    })()
  `);
  if (results?.error) return { success: false, error: results.error };
  return { success: true, metric_count: Object.keys(results?.metrics || {}).length, source: results?.source, metrics: results?.metrics || {} };
}

export interface GetTradesParams extends StudyFilterParams {
  max_trades?: number;
  offset?: number;
}

export async function getTrades({ study_filter, max_trades, offset, _deps }: GetTradesParams = {}) {
  const ev: Evaluate = _deps?.evaluate || evaluate;
  const limit = Math.max(1, Math.min(Math.floor(max_trades == null ? MAX_TRADES : requireFinite(max_trades, 'max_trades')), MAX_TRADES));
  // Without an offset, return the latest trades; with one, page forward from the oldest.
  const start = offset == null ? null : Math.max(0, Math.floor(requireFinite(offset, 'offset')));
  const trades = await ev(`
    (function() {
      ${FIND_STRATEGY_JS}
      try {
        var chart = ${CHART_API}._chartWidget;
        var sources = chart.model().model().dataSources();
        var strat = findStrategy(sources, ${strategyFilter(study_filter)});
        if (!strat) return {error: 'No strategy found on chart.'};
        var orders = null;
        if (strat.ordersData) { orders = typeof strat.ordersData === 'function' ? strat.ordersData() : strat.ordersData; if (orders && typeof orders.value === 'function') orders = orders.value(); }
        if (!orders || !Array.isArray(orders)) {
          if (strat._orders) orders = strat._orders;
          else if (strat.tradesData) { orders = typeof strat.tradesData === 'function' ? strat.tradesData() : strat.tradesData; if (orders && typeof orders.value === 'function') orders = orders.value(); }
        }
        if (!orders || !Array.isArray(orders)) return {error: 'ordersData() returned non-array.'};
        var total = orders.length;
        var from = ${start === null ? `Math.max(0, total - ${limit})` : start};
        var result = [];
        for (var t = from; t < Math.min(total, from + ${limit}); t++) {
          var o = orders[t];
          if (typeof o === 'object' && o !== null) {
            var trade = {};
            var okeys = Object.keys(o);
            for (var k = 0; k < okeys.length; k++) {
              var v = o[okeys[k]];
              if (v === null || v === undefined || typeof v === 'function') continue;
              if (typeof v === 'object') { try { v = JSON.parse(JSON.stringify(v)); } catch(e2) { continue; } }
              trade[okeys[k]] = v;
            }
            result.push(trade);
          }
        }
        return {trades: result, total: total, offset: from, source: 'internal_api'};
      } catch(e) { return {error: e.message}; }
    })()
  `);
  if (!trades || trades.error) return { success: false, error: trades?.error ?? 'Could not read trades.' };
  return { success: true, trade_count: trades.trades.length, total: trades.total, offset: trades.offset, source: trades.source, trades: trades.trades };
}

const DEFAULT_EQUITY_POINTS = 200;

/** At most `max` points, evenly spaced, always keeping the first and last. */
export function downsample<T>(points: readonly T[], max: number): T[] {
  if (points.length <= max) return [...points];
  if (max <= 1) return points.slice(-1);
  return Array.from({ length: max }, (_, i) => points[Math.round((i * (points.length - 1)) / (max - 1))]);
}

/** First, last, min and max of the numeric `equity` field; null when no point carries one. */
export function summarizeEquity(points: readonly { time?: number; equity?: unknown }[]) {
  let first: { time?: number; equity: number } | null = null;
  let last: { time?: number; equity: number } | null = null;
  let min: { time?: number; equity: number } | null = null;
  let max: { time?: number; equity: number } | null = null;
  for (const p of points) {
    if (typeof p?.equity !== 'number') continue;
    const pt = p as { time?: number; equity: number };
    if (!first) first = min = max = pt;
    last = pt;
    if (pt.equity < min!.equity) min = pt;
    if (pt.equity > max!.equity) max = pt;
  }
  return first ? { first, last: last!, min: min!, max: max! } : null;
}

export interface GetEquityParams extends StudyFilterParams {
  max_points?: number;
  summary?: boolean;
}

export async function getEquity({ study_filter, max_points, summary, _deps }: GetEquityParams = {}) {
  const ev: Evaluate = _deps?.evaluate || evaluate;
  const limit = Math.max(1, Math.floor(max_points == null ? DEFAULT_EQUITY_POINTS : requireFinite(max_points, 'max_points')));
  const summaryOnly = Boolean(summary);
  const equity = await ev(`
    (function() {
      ${FIND_STRATEGY_JS}
      try {
        var chart = ${CHART_API}._chartWidget;
        var sources = chart.model().model().dataSources();
        var strat = findStrategy(sources, ${strategyFilter(study_filter)});
        if (!strat) return {data: [], source: 'internal_api', error: 'No strategy found on chart.'};
        var data = [];
        if (strat.equityData) {
          var eq = typeof strat.equityData === 'function' ? strat.equityData() : strat.equityData;
          if (eq && typeof eq.value === 'function') eq = eq.value();
          if (Array.isArray(eq)) data = eq;
        }
        if (data.length === 0 && strat.bars) {
          var bars = typeof strat.bars === 'function' ? strat.bars() : strat.bars;
          if (bars && typeof bars.lastIndex === 'function') {
            var end = bars.lastIndex(); var start = bars.firstIndex();
            for (var i = start; i <= end; i++) { var v = bars.valueAt(i); if (v) data.push({time: v[0], equity: v[1], drawdown: v[2] || null}); }
          }
        }
        if (data.length === 0) {
          var perfData = {};
          if (strat.performance) {
            var perf = strat.performance();
            if (perf && typeof perf.value === 'function') perf = perf.value();
            if (perf && typeof perf === 'object') { var pkeys = Object.keys(perf); for (var p = 0; p < pkeys.length; p++) { if (/equity|drawdown|profit|net/i.test(pkeys[p])) perfData[pkeys[p]] = perf[pkeys[p]]; } }
          }
          if (Object.keys(perfData).length > 0) return {data: [], total: 0, summary: null, equity_summary: perfData, source: 'internal_api', note: 'Full equity curve not available via API; equity summary metrics returned instead.'};
        }
        var total = data.length;
        var first = null, last = null, min = null, max = null;
        for (var j = 0; j < total; j++) {
          var pt = data[j];
          if (!pt || typeof pt.equity !== 'number') continue;
          if (!first) first = min = max = pt;
          last = pt;
          if (pt.equity < min.equity) min = pt;
          if (pt.equity > max.equity) max = pt;
        }
        var eqSummary = first ? {first: first, last: last, min: min, max: max} : null;
        var shown = [];
        if (!${summaryOnly} && total > 0) {
          if (total <= ${limit}) { shown = data; }
          else if (${limit} <= 1) { shown = [data[total - 1]]; }
          else {
            for (var k = 0; k < ${limit}; k++) shown.push(data[Math.round((k * (total - 1)) / (${limit} - 1))]);
          }
        }
        return {data: shown, total: total, summary: eqSummary, source: 'internal_api'};
      } catch(e) { return {data: [], source: 'internal_api', error: e.message}; }
    })()
  `);
  if (equity?.error) return { success: false, error: equity.error };
  const rawData: { time?: number; equity?: unknown }[] = equity?.data || [];
  const precomputed = typeof equity?.total === 'number';
  const shown = precomputed ? rawData : (summaryOnly ? [] : downsample(rawData, limit));
  return {
    success: true,
    data_points: precomputed ? equity.total : rawData.length,
    showing: shown.length,
    source: equity?.source,
    summary: precomputed ? (equity.summary ?? null) : summarizeEquity(rawData),
    data: shown,
    equity_summary: equity?.equity_summary,
    note: equity?.note,
  };
}

export interface GetQuoteParams extends WithDeps {
  symbol?: string;
}

export async function getQuote({ symbol, _deps }: GetQuoteParams = {}) {
  const ev: Evaluate = _deps?.evaluate || evaluate;
  const data = await ev(`
    (function() {
      var api = ${CHART_API};
      var sym = '';
      try { sym = api.symbol(); } catch(e) {}
      if (!sym) { try { sym = api.symbolExt().symbol; } catch(e) {} }
      var ext = {};
      try { ext = api.symbolExt() || {}; } catch(e) {}
      var bars = ${BARS_PATH};
      var quote = { symbol: sym };
      if (bars && typeof bars.lastIndex === 'function') {
        var last = bars.valueAt(bars.lastIndex());
        if (last) { quote.time = last[0]; quote.open = last[1]; quote.high = last[2]; quote.low = last[3]; quote.close = last[4]; quote.last = last[4]; quote.volume = last[5] || 0; }
      }
      try {
        // Only read bid/ask when a DOM/Depth panel actually exists — otherwise
        // the [class*="bid"] / [class*="ask"] substring match picks up
        // unrelated obfuscated class names and yields garbage or NaN.
        var domPanel = document.querySelector('[data-name="dom"]')
          || document.querySelector('[class*="depth"]')
          || document.querySelector('[class*="dom-"]');
        if (domPanel) {
          var bidEl = domPanel.querySelector('[class*="bid"] [class*="price"], [class*="bid"]');
          var askEl = domPanel.querySelector('[class*="ask"] [class*="price"], [class*="ask"]');
          if (bidEl) {
            var bid = parseFloat(bidEl.textContent.replace(/[^0-9.\\-]/g, ''));
            if (Number.isFinite(bid)) quote.bid = bid;
          }
          if (askEl) {
            var ask = parseFloat(askEl.textContent.replace(/[^0-9.\\-]/g, ''));
            if (Number.isFinite(ask)) quote.ask = ask;
          }
        }
      } catch(e) {}
      try {
        var hdr = document.querySelector('[class*="headerRow"] [class*="last-"]');
        if (hdr) { var hdrPrice = parseFloat(hdr.textContent.replace(/[^0-9.\\-]/g, '')); if (!isNaN(hdrPrice)) quote.header_price = hdrPrice; }
      } catch(e) {}
      if (ext.description) quote.description = ext.description;
      if (ext.exchange) quote.exchange = ext.exchange;
      if (ext.type) quote.type = ext.type;
      return quote;
    })()
  `);
  if (!data || (data.last == null && data.close == null)) throw new Error('Could not retrieve quote. The chart may still be loading.');
  // The quote is read from the active chart's bars, so another symbol would be mislabelled data.
  if (symbol && !symbolMatches(data.symbol ?? '', symbol)) {
    throw new Error(`Chart is on ${data.symbol}, not ${symbol}. quote_get only reads the active chart; call chart_set_symbol first.`);
  }
  return { success: true, ...data };
}

export async function getDepth() {
  const data = await evaluate(`
    (function() {
      var domPanel = document.querySelector('[class*="depth"]')
        || document.querySelector('[class*="orderBook"]')
        || document.querySelector('[class*="dom-"]')
        || document.querySelector('[class*="DOM"]')
        || document.querySelector('[data-name="dom"]');
      if (!domPanel) return { found: false, error: 'DOM / Depth of Market panel not found.' };
      var bids = [], asks = [], unclassified = [];
      var rows = domPanel.querySelectorAll('[class*="row"], tr');
      for (var i = 0; i < rows.length; i++) {
        var row = rows[i];
        var priceEl = row.querySelector('[class*="price"]');
        var sizeEl = row.querySelector('[class*="size"], [class*="volume"], [class*="qty"]');
        if (!priceEl) continue;
        var price = parseFloat(priceEl.textContent.replace(/[^0-9.\\-]/g, ''));
        var size = sizeEl ? parseFloat(sizeEl.textContent.replace(/[^0-9.\\-]/g, '')) : 0;
        if (isNaN(price)) continue;
        var rowClass = typeof row.className === 'string' ? row.className : '';
        if (/bid|buy/i.test(rowClass)) bids.push({ price, size });
        else if (/ask|sell/i.test(rowClass)) asks.push({ price, size });
        else {
          var rowHTML = row.innerHTML || '';
          if (/bid|buy/i.test(rowHTML)) bids.push({ price, size });
          else if (/ask|sell/i.test(rowHTML)) asks.push({ price, size });
          else unclassified.push({ price, size });
        }
      }
      if (unclassified.length > 0 && bids.length === 0 && asks.length === 0) {
        return { found: true, raw_values: unclassified, warning: 'could not classify bid/ask sides — no class/HTML markers matched' };
      }
      if (bids.length === 0 && asks.length === 0) {
        var cells = domPanel.querySelectorAll('[class*="cell"], td');
        var prices = [];
        cells.forEach(function(c) { var val = parseFloat(c.textContent.replace(/[^0-9.\\-]/g, '')); if (!isNaN(val) && val > 0) prices.push(val); });
        if (prices.length > 0) return { found: true, raw_values: prices.slice(0, 50), bids: [], asks: [], note: 'Could not classify bid/ask levels.' };
      }
      bids.sort(function(a, b) { return b.price - a.price; });
      asks.sort(function(a, b) { return a.price - b.price; });
      var spread = null;
      if (asks.length > 0 && bids.length > 0) spread = +(asks[0].price - bids[0].price).toFixed(6);
      return { found: true, bids: bids, asks: asks, spread: spread };
    })()
  `);

  if (!data || !data.found) throw new Error(data?.error || 'DOM panel not found.');
  return { success: true, bid_levels: data.bids?.length || 0, ask_levels: data.asks?.length || 0, spread: data.spread, bids: data.bids || [], asks: data.asks || [], raw_values: data.raw_values, note: data.note };
}

export async function getStudyValues({ _deps }: WithDeps = {}) {
  const ev: Evaluate = _deps?.evaluate || evaluate;
  const data = await ev(`
    (function() {
      var chart = window.TradingViewApi._activeChartWidgetWV.value()._chartWidget;
      var model = chart.model();
      var sources = model.model().dataSources();
      var results = [];
      for (var si = 0; si < sources.length; si++) {
        var s = sources[si];
        if (!s.metaInfo) continue;
        try {
          var meta = s.metaInfo();
          var name = meta.description || meta.shortDescription || '';
          if (!name) continue;
          var values = {};
          try {
            var dwv = s.dataWindowView();
            if (dwv) {
              var items = dwv.items();
              if (items) {
                for (var i = 0; i < items.length; i++) {
                  var item = items[i];
                  if (!item._value || item._value === '∅' || !item._title) continue;
                  var title = item._title, n = 2;
                  while (title in values) title = item._title + ' (' + n++ + ')';
                  values[title] = item._value;
                }
              }
            }
          } catch(e) {}
          var entityId = null;
          try { entityId = typeof s.id === 'function' ? s.id() : (s.id || null); } catch(e) {}
          if (Object.keys(values).length > 0) results.push({ entity_id: entityId, name: name, values: values });
        } catch(e) {}
      }
      return results;
    })()
  `);
  return { success: true, study_count: data?.length || 0, studies: data || [] };
}

export interface PineLevelsParams extends StudyFilterParams {
  verbose?: boolean;
  max_levels?: number;
}

export async function getPineLines({ study_filter, verbose, max_levels, _deps }: PineLevelsParams = {}) {
  const { studies: raw, notes } = await readGraphics('dwglines', 'lines', study_filter, _deps?.evaluate);
  const studies = raw.map(s => {
    const horizontal_levels = horizontalLevels(s.items, max_levels ?? MAX_LEVELS);
    const all_lines = verbose
      ? s.items.slice(-(max_levels ?? MAX_LEVELS)).map(({ id, raw: v }) => ({ id, y1: v.y1 ?? null, y2: v.y2 ?? null, x1: v.x1, x2: v.x2, horizontal: v.y1 === v.y2, style: v.st, width: v.w, color: v.ci }))
      : undefined;
    return { name: s.name, total_lines: s.count, horizontal_levels, ...(all_lines && { all_lines }) };
  });
  return { success: true, study_count: studies.length, studies, ...notes };
}

export interface GetPineLabelsParams extends StudyFilterParams {
  max_labels?: number;
  verbose?: boolean;
}

export async function getPineLabels({ study_filter, max_labels, verbose, _deps }: GetPineLabelsParams = {}) {
  const { studies: raw, notes } = await readGraphics('dwglabels', 'labels', study_filter, _deps?.evaluate);
  const limit = Math.max(0, max_labels ?? 50);
  const studies = raw.map(s => {
    const labels = s.items.map(({ id, raw: v }) => {
      const text = v.t || '';
      const price = v.y != null ? v.y : null;
      if (verbose) return { id, text, price, x: v.x, yloc: v.yl, size: v.sz, textColor: v.tci, color: v.ci };
      return { text, price };
    }).filter(l => l.text || l.price != null);
    const shown = labels.slice(Math.max(0, labels.length - limit));
    return { name: s.name, total_labels: s.count, showing: shown.length, labels: shown };
  });
  return { success: true, study_count: studies.length, studies, ...notes };
}

export async function getPineTables({ study_filter, _deps }: StudyFilterParams = {}) {
  const { studies: raw, notes } = await readGraphics('dwgtablecells', 'tableCells', study_filter, _deps?.evaluate);
  const studies = raw.map(s => ({ name: s.name, tables: tableRows(s.items) }));
  return { success: true, study_count: studies.length, studies, ...notes };
}

/** Distinct {high, low} zones, newest boxes first, capped, then sorted high to low. */
export function boxZones(items: GraphicsItem[], maxZones = MAX_LEVELS): { high: number; low: number }[] {
  const seen = new Set<string>();
  const zones: { high: number; low: number }[] = [];
  for (let i = items.length - 1; i >= 0 && zones.length < maxZones; i--) {
    const { y1, y2 } = items[i].raw;
    if (y1 == null || y2 == null) continue;
    const high = Math.max(y1, y2), low = Math.min(y1, y2);
    const key = `${high}:${low}`;
    if (!seen.has(key)) { seen.add(key); zones.push({ high, low }); }
  }
  return zones.sort((a, b) => b.high - a.high);
}

export async function getPineBoxes({ study_filter, verbose, max_levels, _deps }: PineLevelsParams = {}) {
  const { studies: raw, notes } = await readGraphics('dwgboxes', 'boxes', study_filter, _deps?.evaluate);
  const limit = Math.max(0, max_levels ?? MAX_LEVELS);
  const studies = raw.map(s => {
    const all_boxes = verbose
      ? s.items.slice(-limit).map(({ id, raw: v }) => {
        const bounded = v.y1 != null && v.y2 != null;
        return { id, high: bounded ? Math.max(v.y1!, v.y2!) : null, low: bounded ? Math.min(v.y1!, v.y2!) : null, x1: v.x1, x2: v.x2, borderColor: v.c, bgColor: v.bc };
      })
      : undefined;
    return { name: s.name, total_boxes: s.count, zones: boxZones(s.items, limit), ...(all_boxes && { all_boxes }) };
  });
  return { success: true, study_count: studies.length, studies, ...notes };
}
