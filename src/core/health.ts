import { getClient, getTargetInfo, evaluate, KNOWN_PATHS, cdpFetch, cdpBaseUrl, getCdpPort, parseCdpPort, setCdpPort, disconnect, resetAutoLaunchLatch } from '../connection.js';
import { existsSync } from 'fs';
import { execFile, spawn } from 'child_process';
import { promisify } from 'util';
import { fileURLToPath } from 'url';
import { markAgentLaunched, quitTradingView, TV_BINARY_CANDIDATES, desktopLaunchEnv } from './ensure_tv.js';
import { sleep, hiddenWindowNote, UNWRAP_FN } from './_page.js';
import { LEGEND_TITLE } from '../wait.js';

const execFileAsync = promisify(execFile);

export async function healthCheck() {
  await getClient();
  const target = await getTargetInfo();

  const state = await evaluate(`
    (function() {
      var result = { url: window.location.href, title: document.title, hidden: document.hidden };
      try {
        var chart = window.TradingViewApi._activeChartWidgetWV.value();
        result.symbol = chart.symbol();
        result.resolution = chart.resolution();
        result.chartType = chart.chartType();
        result.apiAvailable = true;
      } catch(e) {
        result.symbol = 'unknown';
        result.resolution = 'unknown';
        result.chartType = null;
        result.apiAvailable = false;
        result.apiError = e.message;
      }
      return result;
    })()
  `);

  return {
    success: true,
    cdp_connected: true,
    target_id: target.id,
    target_url: target.url,
    target_title: target.title,
    chart_symbol: state?.symbol || 'unknown',
    chart_resolution: state?.resolution || 'unknown',
    chart_type: state?.chartType ?? null,
    api_available: state?.apiAvailable ?? false,
    ...hiddenWindowNote(state?.hidden),
  };
}

export async function discover() {
  const paths = await evaluate(`
    (function() {
      var results = {};
      try {
        var chart = window.TradingViewApi._activeChartWidgetWV.value();
        var methods = [];
        for (var k in chart) { if (typeof chart[k] === 'function') methods.push(k); }
        results.chartApi = { available: true, path: '${KNOWN_PATHS.chartApi}', methodCount: methods.length, methods: methods.slice(0, 50) };
      } catch(e) { results.chartApi = { available: false, error: e.message }; }
      try {
        var col = window.TradingViewApi._chartWidgetCollection;
        var colMethods = [];
        for (var k in col) { if (typeof col[k] === 'function') colMethods.push(k); }
        results.chartWidgetCollection = { available: !!col, path: '${KNOWN_PATHS.chartWidgetCollection}', methodCount: colMethods.length, methods: colMethods.slice(0, 30) };
      } catch(e) { results.chartWidgetCollection = { available: false, error: e.message }; }
      try {
        var ws = window.ChartApiInstance;
        var wsMethods = [];
        for (var k in ws) { if (typeof ws[k] === 'function') wsMethods.push(k); }
        results.chartApiInstance = { available: !!ws, path: '${KNOWN_PATHS.chartApiInstance}', methodCount: wsMethods.length, methods: wsMethods.slice(0, 30) };
      } catch(e) { results.chartApiInstance = { available: false, error: e.message }; }
      try {
        var bwb = window.TradingView && window.TradingView.bottomWidgetBar;
        var bwbMethods = [];
        if (bwb) { for (var k in bwb) { if (typeof bwb[k] === 'function') bwbMethods.push(k); } }
        results.bottomWidgetBar = { available: !!bwb, path: '${KNOWN_PATHS.bottomWidgetBar}', methodCount: bwbMethods.length, methods: bwbMethods.slice(0, 20) };
      } catch(e) { results.bottomWidgetBar = { available: false, error: e.message }; }
      try {
        var replay = window.TradingViewApi._replayApi;
        results.replayApi = { available: !!replay, path: '${KNOWN_PATHS.replayApi}' };
      } catch(e) { results.replayApi = { available: false, error: e.message }; }
      try {
        var alerts = window.TradingViewApi._alertService;
        results.alertService = { available: !!alerts, path: '${KNOWN_PATHS.alertService}' };
      } catch(e) { results.alertService = { available: false, error: e.message }; }
      return results;
    })()
  `);

  const available = Object.values<{ available: boolean }>(paths).filter((v) => v.available).length;
  const total = Object.keys(paths).length;

  return { success: true, apis_available: available, apis_total: total, apis: paths };
}

export async function uiState() {
  const state = await evaluate(`
    (function() {
      var ui = { window_hidden: document.hidden };
      var bottom = document.querySelector('[class*="layout__area--bottom"]');
      ui.bottom_panel = { open: !!(bottom && bottom.offsetHeight > 50), height: bottom ? bottom.offsetHeight : 0 };
      var right = document.querySelector('[class*="layout__area--right"]');
      ui.right_panel = { open: !!(right && right.offsetWidth > 50), width: right ? right.offsetWidth : 0 };
      var monacoEl = document.querySelector('.monaco-editor.pine-editor-monaco');
      ui.pine_editor = { open: !!monacoEl, width: monacoEl ? monacoEl.offsetWidth : 0, height: monacoEl ? monacoEl.offsetHeight : 0 };
      var stratPanel = document.querySelector('[data-name="backtesting"]') || document.querySelector('[class*="strategyReport"]');
      ui.strategy_tester = { open: !!(stratPanel && stratPanel.offsetParent) };
      var widgetbar = document.querySelector('[data-name="widgetbar-wrap"]');
      ui.widgetbar = { open: !!(widgetbar && widgetbar.offsetWidth > 50) };
      ui.buttons = {};
      ui.key_buttons = {};
      var keyLabels = {
        'add_to_chart': /add to chart/i, 'save_and_add': /save and add/i,
        'update_on_chart': /update on chart/i, 'save': /^Save(Save)?$/,
        'saved': /^Saved/, 'publish_script': /publish script/i,
        'compile_errors': /error/i, 'unsaved_version': /unsaved version/i,
      };
      var btns = document.querySelectorAll('button');
      var seen = {};
      for (var i = 0; i < btns.length; i++) {
        var b = btns[i];
        if (b.offsetParent === null) continue;
        var text = b.textContent.trim();
        for (var k in keyLabels) {
          if (keyLabels[k].test(text)) {
            ui.key_buttons[k] = { text: text.substring(0, 40), disabled: b.disabled, visible: b.offsetWidth > 0 };
          }
        }
        if (b.offsetWidth < 15) continue;
        var aria = b.getAttribute('aria-label') || '';
        var dn = b.getAttribute('data-name') || '';
        var label = text || aria || dn;
        if (!label || label.length > 60) continue;
        var key = label.replace(/[^a-zA-Z0-9 ]/g, '').substring(0, 40);
        if (seen[key]) continue;
        seen[key] = true;
        var rect = b.getBoundingClientRect();
        var region = 'other';
        if (rect.y < 50) region = 'top_bar';
        else if (rect.y < 90 && rect.x < 650) region = 'toolbar';
        else if (rect.x < 45) region = 'left_sidebar';
        else if (rect.x > 650 && rect.y < 100) region = 'pine_header';
        else if (rect.y > 750) region = 'bottom_bar';
        if (!ui.buttons[region]) ui.buttons[region] = [];
        ui.buttons[region].push({ label: label.substring(0, 40), disabled: b.disabled, x: Math.round(rect.x), y: Math.round(rect.y) });
      }
      try {
        var chart = window.TradingViewApi._activeChartWidgetWV.value();
        ui.chart = { symbol: chart.symbol(), description: chart.symbolExt().description, legend: ${LEGEND_TITLE}, resolution: chart.resolution(), chartType: chart.chartType(), study_count: chart.getAllStudies().length };
      } catch(e) { ui.chart = { error: e.message }; }
      try {
        var replay = window.TradingViewApi._replayApi;
        ${UNWRAP_FN}
        ui.replay = { available: unwrap(replay.isReplayAvailable()), started: unwrap(replay.isReplayStarted()) };
      } catch(e) { ui.replay = { error: e.message }; }
      return ui;
    })()
  `);

  return { success: true, ...state };
}

interface LaunchOptions {
  port?: number;
  kill_existing?: boolean;
}

interface CdpVersion {
  Browser: string;
  'User-Agent': string;
}

async function probeCdp(port: number): Promise<CdpVersion | null> {
  try {
    return await (await cdpFetch('/json/version', { port, timeoutMs: 1000 })).json();
  } catch {
    return null;
  }
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export async function launch({ port, kill_existing }: LaunchOptions = {}) {
  const cdpPort = port === undefined ? getCdpPort() : parseCdpPort(port);
  const killFirst = kill_existing === true;
  const platform = process.platform;
  const cdpInfo = (info: CdpVersion) => ({
    cdp_port: cdpPort, cdp_url: cdpBaseUrl(cdpPort), browser: info.Browser, user_agent: info['User-Agent'],
  });

  const running = await probeCdp(cdpPort);
  if (running) {
    setCdpPort(cdpPort);
    return { success: true, already_running: true, platform, ...cdpInfo(running) };
  }

  let tvPath: string | null = null;
  const candidates = TV_BINARY_CANDIDATES[platform] || TV_BINARY_CANDIDATES.linux;
  for (const p of candidates) {
    if (p && existsSync(p)) { tvPath = p; break; }
  }

  if (!tvPath) {
    try {
      const { stdout } = platform === 'win32'
        ? await execFileAsync('where', ['TradingView.exe'], { timeout: 3000 })
        : await execFileAsync('which', ['tradingview'], { timeout: 3000 });
      tvPath = stdout.trim().split('\n')[0] || null;
      if (tvPath && !existsSync(tvPath)) tvPath = null;
    } catch { /* ignore */ }
  }

  if (!tvPath && platform === 'darwin') {
    try {
      const { stdout } = await execFileAsync('mdfind', ['kMDItemFSName == TradingView.app'], { timeout: 5000 });
      const found = stdout.trim().split('\n')[0];
      if (found) {
        const candidate = `${found}/Contents/MacOS/TradingView`;
        if (existsSync(candidate)) tvPath = candidate;
      }
    } catch { /* ignore */ }
  }

  if (!tvPath) {
    throw new Error(`TradingView not found on ${platform}. Searched: ${candidates.join(', ')}. Launch manually with: /path/to/TradingView --remote-debugging-port=${cdpPort}`);
  }

  if (killFirst && platform !== 'darwin') {
    try {
      if (platform === 'win32') {
        await execFileAsync('taskkill', ['/F', '/IM', 'TradingView.exe'], { timeout: 5000, windowsHide: true });
      } else {
        // Match the binary with or without flags; -fx only matched a bare launch.
        const { stdout } = await execFileAsync('pgrep', ['-f', `^${escapeRegex(tvPath)}( |$)`], { timeout: 5000 });
        const pids = stdout.trim().split('\n').filter(Boolean);
        for (const pid of pids) {
          try { process.kill(Number(pid), 'SIGTERM'); } catch {}
        }
      }
      await sleep(1500);
    } catch { /* may not be running */ }
  }

  if (platform === 'darwin' && killFirst) {
    const script = fileURLToPath(new URL('../../scripts/launch_tv_debug_mac.sh', import.meta.url));
    await execFileAsync('bash', [script, String(cdpPort)], { timeout: 60000, env: desktopLaunchEnv() });
    const info = await probeCdp(cdpPort);
    if (!info) throw new Error(`TradingView launch script finished but CDP is unavailable on port ${cdpPort}`);
    setCdpPort(cdpPort);
    markAgentLaunched();
    return { success: true, platform, method: 'script', ...cdpInfo(info) };
  }

  const env = desktopLaunchEnv();
  const child = platform === 'darwin'
    ? spawn('open', ['-a', tvPath.replace(/\/Contents\/MacOS\/TradingView$/, ''), '--args', `--remote-debugging-port=${cdpPort}`], { detached: true, stdio: 'ignore', env })
    : spawn(tvPath, [`--remote-debugging-port=${cdpPort}`], { detached: true, stdio: 'ignore', env });
  // Without a listener, a spawn failure (EACCES, missing binary) is an uncaught 'error' that kills the server.
  let spawnError = null as Error | null;
  child.once('error', (err) => { spawnError = err; });
  child.unref();

  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    await sleep(250);
    if (spawnError) throw new Error(`Failed to start TradingView (${tvPath}): ${spawnError.message}`);
    const info = await probeCdp(cdpPort);
    if (info) {
      setCdpPort(cdpPort);
      markAgentLaunched();
      return { success: true, platform, binary: tvPath, pid: child.pid, ...cdpInfo(info) };
    }
  }

  // Electron's single-instance lock hands the launch to an instance that is already running without CDP.
  throw new Error(
    `TradingView started but CDP did not come up on port ${cdpPort} within 15s. `
    + (killFirst
      ? 'It may still be loading; try tv_health_check shortly.'
      : 'If TradingView was already running without CDP, pass kill_existing: true to restart it with CDP.'),
  );
}

export async function quit(options: Parameters<typeof quitTradingView>[0] = {}) {
  const result = await quitTradingView(options);
  if (result.success && !result.skipped) {
    await disconnect();
    resetAutoLaunchLatch();
  }
  return result;
}
