# TradingView MCP Bridge

Personal AI assistant for your TradingView Desktop charts. Connects Claude Code to your locally running TradingView app via Chrome DevTools Protocol for AI-assisted chart analysis, Pine Script development, and workflow automation.

> [!WARNING]
> **This tool is not affiliated with, endorsed by, or associated with TradingView Inc.** It interacts with your locally running TradingView Desktop application via Chrome DevTools Protocol. Review the [Disclaimer](#disclaimer) before use.

> [!IMPORTANT]
> **Requires a valid TradingView subscription.** This tool does not bypass or circumvent any TradingView paywall or access control. It reads from and controls the TradingView Desktop app already running on your machine.

> [!NOTE]
> **Chart data is read and processed on your machine.** A few tools also send requests to TradingView's own servers. See [Requests to TradingView's servers](#requests-to-tradingviews-servers).

> [!CAUTION]
> This tool accesses undocumented internal TradingView APIs via the Electron debug interface. These can change or break without notice in any TradingView update. Pin your TradingView Desktop version if stability matters to you.

## How It Works (and why it's safe to run)

This tool does not modify any TradingView files or intercept any network traffic. It works mainly through your locally running TradingView Desktop instance via Chrome DevTools Protocol (CDP) — a standard debugging interface built into all Chromium/Electron applications by Google, including VS Code, Slack, and Discord.

The debug port is disabled by default and must be explicitly enabled by you using a standard Chromium flag (`--remote-debugging-port=9222`). Without that deliberate step, the tool can't reach the app.

### Requests to TradingView's servers

These features call TradingView's servers instead of only reading the app:

| Feature | Host | Sent from | What is sent |
|---|---|---|---|
| Symbol search | `symbol-search.tradingview.com` | This tool, without your login | Your search text and filters |
| `pine_check` | `pine-facade.tradingview.com` | This tool, without your login | The full Pine Script source you check |
| Listing and opening saved scripts | `pine-facade.tradingview.com` | The TradingView app, with your login | The script's ID and version |
| Listing and deleting alerts, and confirming new ones | `pricealerts.tradingview.com` | The TradingView app, with your login | The IDs of alerts to delete |

## What This Tool Does Not Do

- Connect to TradingView's servers beyond the [requests listed above](#requests-to-tradingviews-servers)
- Store, transmit, or redistribute any market data
- Work without a valid TradingView subscription and installed Desktop app
- Bypass any TradingView paywall or access restriction
- Execute real trades (chart interaction only)
- Work if TradingView changes their internal Electron structure

## Research Context

This project explores an open research question: **how can LLM-based agents interact with professional trading interfaces to support human decision-making?**

Specifically it investigates:

- How structured tool APIs (MCP) can bridge LLMs and stateful desktop financial applications
- What latency, context, and reliability constraints emerge when an agent operates on live chart data
- How agents handle ambiguous financial UI state (e.g. interpreting Pine Script output, reading indicator tables)
- Whether natural language is an effective interface for chart navigation and Pine Script development
- The failure modes of LLM agents operating in real-time data environments

This is not a trading bot. It is an interface layer that makes a trading application legible to an LLM agent, allowing researchers and developers to study human-AI collaboration in financial workflows.

See [RESEARCH.md](RESEARCH.md) for open questions, findings, and related work.

## Prerequisites

- **TradingView Desktop app** (paid subscription required for real-time data)
- **[Bun](https://bun.sh) 1.x** (runs the TypeScript server and CLI directly — no build step)
- **Claude Code** with MCP support (for MCP tools) or any terminal (for CLI)
- **macOS, Windows, or Linux**

## What It Does

Gives your AI assistant eyes and hands on your own chart:

- **Pine Script development** — write, inject, compile, debug, and iterate on scripts with AI assistance
- **Chart navigation** — change symbols, timeframes, zoom to dates, add/remove indicators
- **Visual analysis** — read your chart's indicator values, price levels, and annotations
- **Draw on charts** — trend lines, horizontal lines, rectangles, text annotations
- **Manage alerts** — create, list, and delete price alerts
- **Replay practice** — step through historical bars, practice entries/exits
- **Screenshots** — capture chart state for AI visual analysis
- **Multi-pane layouts** — set up 2x2, 3x1, etc. grids with different symbols per pane
- **Monitor your chart** — stream JSONL from your locally running chart for local monitoring scripts
- **CLI access** — nearly every MCP tool has a `tv` CLI command, pipe-friendly with JSON output
- **Launch TradingView** — auto-detect and launch with debug mode from any platform

## Install with Claude Code

Paste this into Claude Code and it will handle the rest:

> Install the TradingView MCP server. Clone https://github.com/wezzcoetzee/tradingview-mcp.git, run bun install, register it with `claude mcp add --scope user` using the absolute path to bun, and launch TradingView with the debug port. Then verify the connection with tv_health_check.

Or follow the manual steps below.

## Quick Start

### 1. Install

```bash
git clone https://github.com/wezzcoetzee/tradingview-mcp.git
cd tradingview-mcp
bun install
```

### 2. Launch TradingView with CDP

TradingView Desktop must be running with Chrome DevTools Protocol enabled on port 9222.

**Mac:**
```bash
./scripts/launch_tv_debug_mac.sh
```

**Windows:**
```bash
scripts\launch_tv_debug.bat
```

**Linux:**
```bash
./scripts/launch_tv_debug_linux.sh
```

**Or launch manually on any platform:**
```bash
/path/to/TradingView --remote-debugging-port=9222
```

**Or use the MCP tool** (auto-detects your install):
> "Use tv_launch to start TradingView in debug mode"

### 3. Add to Claude Code

Register the server at user scope (stored in `~/.claude.json`):

```bash
claude mcp add --scope user tradingview -- "$(which bun)" /path/to/tradingview-mcp/src/server.ts
```

Replace `/path/to/tradingview-mcp` with your actual path. The bun path must be absolute: MCP clients run servers in a non-interactive shell where `bun` is often not on PATH, so `"$(which bun)"` stores e.g. `/Users/you/.bun/bin/bun` in the config.

For a project-only setup, put the same entry in a `.mcp.json` at the project root:

```json
{
  "mcpServers": {
    "tradingview": {
      "command": "/Users/you/.bun/bin/bun",
      "args": ["/path/to/tradingview-mcp/src/server.ts"]
    }
  }
}
```

### 4. Verify

Ask Claude: *"Use tv_health_check to verify TradingView is connected"*

## CLI

Nearly every MCP tool has a `tv` CLI command (`tv_quit` and `replay_jump` do not). All output is JSON for piping with `jq`.

```bash
# Install globally (optional)
bun link

# Or run directly
bun run tv <command>
```

### Quick Examples

```bash
tv status                          # check connection
tv quote                           # current price
tv symbol AAPL                     # change symbol
tv ohlcv --summary                 # price summary
tv screenshot -r chart             # capture chart
tv pine compile                    # compile Pine Script
tv pane layout 2x2                 # 4-chart grid
tv pane symbol 1 ES1!              # set pane symbol
tv stream quote | jq '.close'      # monitor price changes
```

### All Commands

```
tv status / launch / state / symbol / timeframe / type / info / search
tv quote / ohlcv / values
tv data lines/labels/tables/boxes/strategy/trades/equity/depth/indicator
tv pine get/set/compile/raw-compile/analyze/check/save/new/open/list/errors/console
tv draw shape/list/get/remove/clear
tv alert list/create/delete
tv watch session
tv watchlist get/add
tv indicator add/remove/toggle/set/get
tv layout list/switch
tv pane list/layout/focus/symbol
tv tab list/new/close/switch
tv replay start/step/stop/status/autoplay/trade
tv stream quote/bars/values/lines/labels/tables/all
tv ui click/keyboard/hover/scroll/find/eval/type/panel/fullscreen/mouse
tv screenshot / discover / ui-state / range / scroll
tv analysis series/snapshot
tv history load/page
tv batch
```

## Streaming

The `tv stream` commands poll your locally running TradingView Desktop instance at regular intervals via Chrome DevTools Protocol on localhost.

No connection is made to TradingView's servers. All data stays on your machine.

> [!WARNING]
> Programmatic consumption of TradingView data may conflict with their Terms of Use regardless of the data source. You are solely responsible for ensuring your usage complies.

```bash
tv stream quote                          # price tick monitoring
tv stream bars                           # bar-by-bar updates
tv stream values                         # indicator value monitoring
tv stream lines --filter "NY Levels"     # price level monitoring
tv stream tables --filter Profiler       # table data monitoring
tv stream all                            # all panes at once (multi-symbol)
```

## How Claude Knows Which Tool to Use

Claude reads [`CLAUDE.md`](CLAUDE.md) automatically when working in this project. It contains a complete decision tree:

| You say... | Claude uses... |
|------------|---------------|
| "What's on my chart?" | `chart_get_state` → `data_get_study_values` → `quote_get` |
| "What levels are showing?" | `data_get_pine_lines` → `data_get_pine_labels` |
| "Read the session table" | `data_get_pine_tables` with `study_filter` |
| "Give me a full analysis" | `quote_get` → `data_get_study_values` → `data_get_pine_lines` → `data_get_pine_labels` → `data_get_pine_tables` → `data_get_ohlcv` (summary) → `capture_screenshot` |
| "Switch to AAPL daily" | `chart_set_symbol` → `chart_set_timeframe` |
| "Write a Pine Script for..." | `pine_set_source` → `pine_smart_compile` → `pine_get_errors` |
| "Start replay at March 1st" | `replay_start` → `replay_step` → `replay_trade` |
| "Set up a 4-chart grid" | `pane_set_layout` → `pane_set_symbol` for each pane |
| "Draw a level at 24500" | `draw_shape` (horizontal_line) |
| "Take a screenshot" | `capture_screenshot` |

## Tool Reference

### Chart Reading

| Tool | When to use | Output size |
|------|------------|-------------|
| `chart_get_state` | First call — get symbol, timeframe, all indicator names + IDs | ~500B |
| `data_get_study_values` | Read current RSI, MACD, BB, EMA values from all indicators | ~500B |
| `quote_get` | Get latest price, OHLC, volume | ~200B |
| `data_get_ohlcv` | Get price bars. **Use `summary: true`** for compact stats | 500B (summary) / 8KB (100 bars) |

### Custom Indicator Data (Pine Drawings)

Read `line.new()`, `label.new()`, `table.new()`, `box.new()` output from any visible Pine indicator.

| Tool | When to use | Output size |
|------|------------|-------------|
| `data_get_pine_lines` | Read horizontal price levels (support/resistance, session levels) | ~1-3KB |
| `data_get_pine_labels` | Read text annotations + prices ("PDH 24550", "Bias Long") | ~2-5KB |
| `data_get_pine_tables` | Read data tables (session stats, analytics dashboards) | ~1-4KB |
| `data_get_pine_boxes` | Read price zones / ranges as {high, low} pairs | ~1-2KB |

**Always use `study_filter`** to target a specific indicator: `study_filter: "Profiler"`.

### Chart Control

| Tool | What it does |
|------|-------------|
| `chart_set_symbol` | Change ticker (BTCUSD, AAPL, ES1!, NYMEX:CL1!) |
| `chart_set_timeframe` | Change resolution (1, 5, 15, 60, D, W, M) |
| `chart_set_type` | Change style (Candles, HeikinAshi, Line, Area, Renko) |
| `chart_manage_indicator` | Add/remove indicators. **Use full names**: "Relative Strength Index" not "RSI" |
| `chart_scroll_to_date` | Jump to a date (ISO: "2025-01-15") |
| `chart_set_visible_range` / `chart_get_visible_range` | Zoom to or read the visible range (unix seconds) |
| `symbol_info` / `symbol_search` | Symbol metadata and search |
| `indicator_set_inputs` / `indicator_toggle_visibility` | Change indicator settings, show/hide |

### Multi-Pane Layouts

| Tool | What it does |
|------|-------------|
| `pane_list` | List all panes with symbols and active state |
| `pane_set_layout` | Change grid: `s`, `2h`, `2v`, `2x2`, `4`, `6`, `8` |
| `pane_focus` | Focus a specific pane by index |
| `pane_set_symbol` | Set symbol on any pane |

### Tab Management

| Tool | What it does |
|------|-------------|
| `tab_list` | List open chart tabs |
| `tab_new` / `tab_close` | Open/close tabs (`tab_new` refuses while the window is hidden) |
| `tab_switch` | Switch to a tab by index |

### Pine Script Development

| Tool | Step |
|------|------|
| `pine_set_source` | 1. Inject code into editor |
| `pine_smart_compile` | 2. Compile with auto-detection + error check (`pine_compile` is a raw button click) |
| `pine_get_errors` | 3. Read compilation errors if any |
| `pine_get_console` | 4. Read log.info() output |
| `pine_save` | 5. Save to TradingView cloud |
| `pine_get_source` | Read current script (**warning: can be 200KB+ for complex scripts**) |
| `pine_new` | Create blank indicator/strategy/library |
| `pine_open` / `pine_list_scripts` | Open or list saved scripts |
| `pine_analyze` | Offline static analysis (no chart needed) |
| `pine_check` | Server-side compile check (no chart needed) |

### Replay Mode

| Tool | Step |
|------|------|
| `replay_start` | Enter replay at a date |
| `replay_step` | Advance one or more bars |
| `replay_jump` | Jump to another date mid-replay |
| `replay_autoplay` | Auto-advance (set speed in ms) |
| `replay_trade` | Buy/sell/close positions |
| `replay_status` | Check position, P&L, date |
| `replay_stop` | Return to realtime |

### Drawing, Alerts, UI Automation

| Tool | What it does |
|------|-------------|
| `draw_shape` | Draw horizontal_line, trend_line, rectangle, text |
| `draw_list` / `draw_get_properties` / `draw_remove_one` / `draw_clear` | Manage drawings |
| `alert_create` / `alert_list` / `alert_delete` | Manage price alerts |
| `capture_screenshot` | Screenshot (regions: full, chart, strategy_tester); saved to `TV_MCP_SCREENSHOT_DIR` (default: OS temp dir), `inline: true` also returns the image; `method: "snapshot"` renders from the chart model and is the default while the window is hidden (screen locked or minimized) |
| `batch_run` | Run action across multiple symbols/timeframes |
| `watchlist_get` / `watchlist_add` | Read/modify watchlist |
| `layout_list` / `layout_switch` | Manage saved layouts |
| `ui_open_panel` / `ui_click` / `ui_find_element` / `ui_hover` / `ui_scroll` / `ui_mouse_click` / `ui_keyboard` / `ui_type_text` / `ui_fullscreen` | UI automation |
| `ui_evaluate` | Arbitrary JS in the TradingView page (disabled by default — see [Security](#security)) |
| `tv_launch` / `tv_health_check` / `tv_discover` / `tv_ui_state` | Connection management |
| `data_get_strategy_results` / `data_get_trades` / `data_get_equity` | Strategy Tester metrics, trades, equity curve |
| `data_get_indicator` / `depth_get` | One study's inputs, order book |

## Workflow Prompts

The `skills/` workflows (Pine development loop, multi-symbol scan, replay practice, strategy report, chart analysis) are served as MCP prompts, so any client can offer them without copying files.

## Context Management

Tools return compact output by default to minimize context usage. For a typical "analyze my chart" workflow, total context is ~5-10KB instead of ~80KB.

| Feature | How it saves context |
|---------|---------------------|
| Pine lines | Returns deduplicated price levels only, not every line object |
| Pine labels | Capped at 50 per study, text+price only |
| Pine tables | Pre-formatted row strings, no cell metadata |
| Pine boxes | Deduplicated {high, low} zones only |
| OHLCV summary mode | Stats + last 5 bars instead of all bars |
| Indicator inputs | Encrypted/encoded blobs auto-filtered |
| `verbose: true` | Pass on any pine tool to get raw data with IDs/colors when needed |
| `study_filter` | Target one indicator instead of scanning all |

## Security

### `ui_evaluate` (disabled by default)

`ui_evaluate` runs arbitrary JavaScript in the TradingView page context via Chrome DevTools Protocol. It bypasses the input sanitization that protects every other tool, so it's disabled by default. Any prompt-injected content reaching it could exfiltrate session cookies, drive trades through the order panel, or pivot to other CDP-attached pages.

To opt in (e.g. for power-user automation you trust end-to-end), set both variables:

```bash
TRADINGVIEW_MCP_ALLOW_EVAL=1 TRADINGVIEW_MCP_CONFIRM_EVAL=1 bun start
```

Without `TRADINGVIEW_MCP_ALLOW_EVAL` the tool is not registered at all. With it set but `TRADINGVIEW_MCP_CONFIRM_EVAL` unset, the tool is listed but every call throws.

| Env var | Default | Effect |
|---|---|---|
| `TRADINGVIEW_MCP_ALLOW_EVAL` | unset | When `1`, registers `ui_evaluate` and allows arbitrary JS in the TradingView page |
| `TRADINGVIEW_MCP_CONFIRM_EVAL` | unset | Must also be `1` for `ui_evaluate` to run |

See [SECURITY.md](SECURITY.md) for reporting vulnerabilities.

## Finding TradingView on Your System

Launch scripts and `tv_launch` auto-detect TradingView. If auto-detection fails:

| Platform | Common Locations |
|----------|-----------------|
| **Mac** | `/Applications/TradingView.app/Contents/MacOS/TradingView` |
| **Windows** | `%LOCALAPPDATA%\TradingView\TradingView.exe`, `%PROGRAMFILES%\TradingView\TradingView.exe`; `%PROGRAMFILES%\WindowsApps\TradingView*\TradingView.exe` (launch script only, not `tv_launch`) |
| **Linux** | `/opt/TradingView/tradingview`, `~/.local/share/TradingView/TradingView`, `/snap/tradingview/current/tradingview`; Flatpak `com.tradingview.tradingview` (launch script only, not `tv_launch`) |

The key flag: `--remote-debugging-port=9222`

## Testing

```bash
# Offline suite (no TradingView needed)
bun run test

# Live e2e suite — requires TradingView running with --remote-debugging-port=9222
bun run test:live
```

Comprehensive test suite covering: tool wiring, Pine Script static analysis, server-side compilation, drawing/replay flows, sanitization, and CLI routing.

## Architecture

```
Claude Code  ←→  MCP Server (stdio)  ←→  CDP (port 9222)  ←→  TradingView Desktop (Electron)
```

- **Transport**: MCP over stdio (tools, plus the `skills/` workflows as prompts) + CLI (`tv` command)
- **Connection**: Chrome DevTools Protocol on 127.0.0.1:9222 (set `TV_CDP_PORT` to use another port; `tv_launch {port}` switches the running server too)
- **Streaming**: Poll-and-diff loop with deduplication, JSONL output to stdout
- **No dependencies** beyond `@modelcontextprotocol/sdk` and `chrome-remote-interface`

## Credits

This is a maintained fork of [tradesdontlie/tradingview-mcp](https://github.com/tradesdontlie/tradingview-mcp). Full credit to the original author for the foundation; this fork extends it with a TypeScript migration, additional tooling, and ongoing maintenance.

## Attributions

This project is not affiliated with, endorsed by, or associated with:
- **TradingView Inc.** — TradingView is a trademark of TradingView Inc.
- **Anthropic** — Claude and Claude Code are trademarks of Anthropic, PBC.

This tool is an independent MCP server that connects to Claude Code via the standard MCP protocol. It does not contain or modify any Anthropic software.

## Disclaimer

This project is provided **for personal, educational, and research purposes only**.

**How this tool works:** This tool uses the Chrome DevTools Protocol (CDP), a standard debugging interface built into all Chromium-based applications by Google. Some features also send [requests to TradingView's servers](#requests-to-tradingviews-servers). It does not reverse engineer any proprietary TradingView protocol or bypass any access controls. The debug port must be explicitly enabled by the user via a standard Chromium command-line flag (`--remote-debugging-port=9222`).

By using this software, you acknowledge and agree that:

1. **You are solely responsible** for ensuring your use of this tool complies with [TradingView's Terms of Use](https://www.tradingview.com/policies/) and all applicable laws.
2. TradingView's Terms of Use **restrict automated data collection, scraping, and non-display usage** of their platform and data. This tool uses Chrome DevTools Protocol to programmatically interact with the TradingView Desktop app, which may conflict with those terms.
3. **You assume all risk** associated with using this tool. The authors are not responsible for any account bans, suspensions, legal actions, or other consequences resulting from its use.
4. This tool **must not be used** for, including but not limited to:
   - Redistributing, reselling, or commercially exploiting TradingView's market data
   - Circumventing TradingView's access controls or subscription restrictions
   - Performing automated trading or algorithmic decision-making using extracted data
   - Violating the intellectual property rights of Pine Script indicator authors
   - Connecting to TradingView's servers or infrastructure beyond the [requests listed above](#requests-to-tradingviews-servers)
5. The streaming functionality monitors your locally running TradingView Desktop instance only. It does not connect to TradingView's servers or extract data from TradingView's infrastructure.
6. Market data accessed through this tool remains subject to exchange and data provider licensing terms. **Do not redistribute, store, or commercially exploit any data obtained through this tool.**
7. This tool accesses internal, undocumented TradingView application interfaces that may change or break at any time without notice.

**Use at your own risk.** If you are unsure whether your intended use complies with TradingView's terms, do not use this tool.

## License

MIT — see [LICENSE](LICENSE) for details.

The MIT license applies to the source code of this project only. It does not grant any rights to TradingView's software, data, trademarks, or intellectual property.

### Desktop lifecycle

The first unreachable CDP connection attempts to launch TradingView once. Set
`TV_MCP_AUTO_LAUNCH=0` to disable this behavior. An existing instance without CDP
requires an explicit `tv_launch` call with `kill_existing: true` to restart it.
On macOS, that restart uses the bundled launch script through LaunchServices.

Use `tv_quit` to close TradingView after chart work. Set
`only_if_agent_launched: true` to leave manually opened sessions alone, or
`force: false` to avoid force-killing a process that resists graceful shutdown.
A successful quit resets the auto-launch attempt for the next session.

### Analysis evidence

- `data_get_study_series`: use an `entity_id` from `chart_get_state` and optional exact plot names/IDs (`plots`), `count` (default 100, max 500), inclusive `from`/`to` Unix seconds. Returns raw numeric line-plot samples aligned to loaded underlying bars by index **and exact timestamp**, with null for missing/warmup/non-finite or incompatible rows. Plot IDs are value keys; plot names accompany them. Display offsets are not applied. It never substitutes crosshair data-window values or loads history.
- `chart_get_analysis_snapshot`: optional `sections` (`price`, `studies`, `levels`, `labels`, `tables`, `zones`), `count` and `study_filter`. Returns a price/OHLCV summary, latest model study samples, and compact Pine graphics. A single synchronous evaluation collects requested sections and checks active chart/model/latest-bar identity before and after; a change triggers one retry, then an error. This is a guarded capture, not a transaction with the feed. Each section reports `ok`, `partial` or `unavailable`. Graphics are capped at 50 items per study (200 table cells); truncation is explicit.

Both tools include exact symbol, resolution, chart type, capture start/end and metadata. Capture time and latest bar-open timestamp are distinct from quote/feed timestamps, which remain null. Freshness, feed delay and candle confirmation are explicitly unknown; bar-open age never establishes a stale feed or a closed weekly/monthly candle. Timezone, session and price scale/minimum movement are included only when the model exposes them; minimum tick is omitted as null for unsupported fractional/variable tick formats. Prices reflect the current chart type, including synthetic chart bars.

```sh
tv analysis series --study ENTITY_ID --plots 'Fast,Slow' --count 50 --from 1700000000 --to 1800000000
tv analysis snapshot --sections price,studies,levels --filter Example --count 100
```

Historical studies require the internal `study.data().valueAt(index)` array layout `[timestamp, ...plotValues]` and numeric `line` plot metadata. These internals have offline fixture coverage, not live runtime verification. Unsupported layouts return nulls and warnings, and missing studies fail explicitly. Pine graphics are best-effort model reads; empty graphics do not prove an indicator draws nothing. No screenshot is part of the snapshot.
### Bounded history and batch collections

`data_load_history` attempts older-history loading through the existing chart model navigation mechanism. Request `from`/`to` (unix seconds), `count`, or both. Defaults: 5 attempts, 10 seconds, 250ms between attempts; hard caps: 50 attempts, 60 seconds, 100,000 requested bars. It returns actual loaded endpoints and matching bar count, requested coverage, `state`, `reason`, and visible-range restoration status. The loading budget applies to evaluations and waits; restoration has a separate 3-second evaluation allowance.

- `complete` means an unfiltered requested bar count is loaded. Range requests remain `partial` even when both endpoints are covered: missing bars cannot be ruled out.
- `partial` also reports the attempt limit or an interrupted operation; `timeout` reports the elapsed budget.
- `exhausted` means consecutive attempts stalled, **not** verified provider exhaustion. `unsupported` reports unavailable bars/navigation/range-preservation APIs.

Navigation triggering history loading is build-dependent and has only been tested offline against chart models. It may stall or be unsupported in a live build. Restoration is attempted in `finally`; inspect `restoration` even when loading succeeds. The active chart must remain fixed during this operation.

`data_get_ohlcv_page` reads already-loaded bars without navigation. Each response contains at most 500 bars (ascending), `has_more`, and `next_before`. Pass the latter as `before` to read the previous page, retaining the same `from`/`to`, symbol and timeframe. Continue until `next_before` is null. Each page labels its actual symbol, timeframe and capture time. Live pages are not immutable snapshots. Existing `data_get_ohlcv` behavior and its 500-bar cap are unchanged.

`batch_run` adds `get_study_values`, `get_pine_lines`, `get_pine_labels`, `get_pine_tables`, `get_pine_boxes`, and `collect_analysis`. The collection action composes OHLCV summary and the five existing readers; it does not depend on another analysis API. Use `study_filter` and `max_items` (default 20, max 50). New collections cap arrays, object keys, nesting and string length (500 characters), with an approximately 24K-character budget per collection. `output_bounded` indicates that detail may be omitted. Use individual data tools for detail. Existing actions remain available. Batches allow at most 100 symbol/timeframe pairs, verify readiness and identity before/after capture, label results with actual symbol/timeframe/capture time, and report symbol/timeframe/range restoration separately. A missing original range is reported as `unavailable`; restoration failures make overall success false.

CLI equivalents:

```sh
tv history load --count 2000 --max-attempts 5 --timeout-ms 10000
tv history page --count 500 --from 1700000000 --to 1800000000
tv history page --count 500 --before 1750000000
tv batch --symbols NASDAQ:AAPL,NASDAQ:MSFT --timeframes D,60 --action collect_analysis --filter RSI --max-items 10
```

Offline checks: `bun run test` and `bun run typecheck`. Public Pine compiler CLI tests now require explicit `TV_MCP_TEST_NETWORK=1`; live CDP tests remain separate (`bun run test:live`).

### Exact alerts and process-local watches

`alert_create` (CLI: `tv alert create`) keeps the `price` / optional `message` interface.
Defaults are explicit: `condition: "crossing"`, `frequency: "once"`, active chart
resolution, empty message, and expiry 30 days after the call rounded up to the next minute. Optional
`expected_symbol` refuses the request if the active chart differs (CLI `--symbol`).
`resolution` must match the chart; switch the chart explicitly first.

Conditions: `crossing`, `above` (Greater Than), `below` (Less Than),
`crossing_up`, `crossing_down`. Frequencies: `once`, `once_per_bar`,
`once_per_bar_close`, `once_per_minute`. These select exact dialog options;
unavailable controls/options are refused. `expiry` / `--expiry` is future unix
seconds; `--condition`, `--frequency`, `--resolution`, `--message` have matching CLI flags.

The conservative dialog adapter requires one `alerts-create-edit-dialog`, uniquely
labelled native Symbol, Source (Price), Condition, Trigger, Interval, Value,
Expiration time (`datetime-local`), and Message controls, and one enabled Create
button. It preflights all controls before field writes and rechecks their values
before submission. Custom controls, localized labels, ambiguous controls, and
unsupported layouts are refused. A refused form may remain open for inspection.
This adapter has **not** been tested against a live TradingView dialog and may
refuse the current app. No creation REST endpoint is assumed.

A new list ID alone never proves correct creation. `status: "unverified"` or
`"mismatch"` has `success: false`, the requested configuration, and list comparison
details. Symbol, resolution, message, and expiration are compared when available;
price/condition/frequency stay unverified because the repository has no verified
decoder for the raw list condition/frequency. Never automatically retry after
`submitted: true` or `submission_attempted: true`: an alert may already exist.
TradingView alerts persist on the app side independently of this process.

`watch_start` creates a process-local `price_crossing` or `bar_close` watch and
returns `watch_id`, initial `cursor: 0`, and `expires_at_ms`. Price watches require a
finite `price`; `direction` is `crossing` (default), `crossing_up`, or `crossing_down`.
Each `watch_events` call samples that watch once. There is **no background sampling,
notification, or wakeup**. Hermes and other clients must schedule and resume their
own calls. Movements, chart switches away and back, and crossings between samples
can be missed. Price crossings compare consecutive sampled closes: up is previous
<= level and current > level; down is previous >= level and current < level.
Remaining above/below does not repeatedly emit. A bar close requires a later bar
and a matching previous-bar record, using its final close. Skipped bars or time
moving backwards emit `sampling_gap`; failed samples reset the baseline.

Pass the last returned `cursor` to read subsequent events. Reads do not consume
events; an older cursor replays retained events. `dropped` counts overwritten
events since your cursor; `oldest_cursor` identifies the first retained event.
Future/negative/noninteger cursors fail before sampling. Sampling loss between calls
cannot be counted and is always possible. Page/widget/symbol/resolution changes
emit `identity_changed` and stop that watch's sampling. Retained events remain
readable until TTL or `watch_stop`. Unknown/expired/stopped IDs return failure;
`watch_stop` is idempotent.

Limits per server: 32 watches, capacity 1..256 events (default 64), TTL 1..3600000 ms
(default five minutes). Expired entries are pruned on the next watch operation;
server close clears everything and stdio shutdown disconnects the shared CDP connection. There are no watch timers or CDP subscriptions,
and watches do not hold a separate CDP connection. Sampling uses the normal shared
connection. Watches do not survive restart.

CLI equivalents share one process via `tv watch session`: send JSONL requests on
stdin with `op: "watch_start"`, `"watch_events"`, or `"watch_stop"` and the same
parameters at the top level. It emits one JSON result per line. Use the returned
watch ID/cursor in later lines. Separate CLI invocations cannot share watches.
EOF, SIGINT, or SIGTERM clears watches and disconnects the CLI's CDP connection.

```json
{"op":"watch_start","kind":"price_crossing","price":100,"direction":"crossing_up"}
{"op":"watch_events","watch_id":"<returned watch_id>","cursor":0}
{"op":"watch_stop","watch_id":"<returned watch_id>"}
```
