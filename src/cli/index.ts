#!/usr/bin/env bun

/** Exit codes: 0 success, 1 error, 2 connection failure. JSON on stdout, errors on stderr. */
const loadHealth = () => import('./commands/health.js');
const loadChart = () => import('./commands/chart.js');
const loadData = () => import('./commands/data.js');

const COMMAND_MODULES: Record<string, () => Promise<unknown>> = {
  status: loadHealth,
  launch: loadHealth,
  state: loadChart,
  symbol: loadChart,
  timeframe: loadChart,
  type: loadChart,
  info: loadChart,
  search: loadChart,
  range: loadChart,
  scroll: loadChart,
  discover: loadChart,
  'ui-state': loadChart,
  quote: loadData,
  ohlcv: loadData,
  values: loadData,
  data: loadData,
  analysis: () => import('./commands/analysis.js'),
  history: () => import('./commands/history.js'),
  batch: () => import('./commands/batch.js'),
  pine: () => import('./commands/pine.js'),
  screenshot: () => import('./commands/capture.js'),
  replay: () => import('./commands/replay.js'),
  draw: () => import('./commands/drawing.js'),
  alert: () => import('./commands/alerts.js'),
  watch: () => import('./commands/monitor.js'),
  watchlist: () => import('./commands/watchlist.js'),
  layout: () => import('./commands/layout.js'),
  indicator: () => import('./commands/indicator.js'),
  ui: () => import('./commands/ui.js'),
  pane: () => import('./commands/pane.js'),
  tab: () => import('./commands/tab.js'),
  stream: () => import('./commands/stream.js'),
};

const cmd = process.argv[2];
if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') {
  const uniqueLoaders = [...new Set(Object.values(COMMAND_MODULES))];
  await Promise.all(uniqueLoaders.map(load => load()));
} else if (Object.hasOwn(COMMAND_MODULES, cmd)) {
  await COMMAND_MODULES[cmd]();
}

import { run } from './router.js';
try {
  await run(process.argv);
} catch (err) {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`${message}\n`);
  process.exit(/CDP|ECONNREFUSED|chart target/i.test(message) ? 2 : 1);
}
