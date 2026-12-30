# Architecture

An MCP server and a `tv` CLI that let an agent or a script read and control the TradingView Desktop app running on the same machine. Both are thin front ends over one TypeScript core, which drives the app through the Chrome DevTools Protocol (CDP).

Setup and the tool reference are in [README.md](README.md), scope limits in [CONTRIBUTING.md](CONTRIBUTING.md), tool selection and commands in [CLAUDE.md](CLAUDE.md).

## Topology

```mermaid
flowchart LR
  client["MCP client"] -->|"stdio"| server["MCP server"]
  shell["Shell or script"] -->|"tv command"| cli["CLI"]
  server -->|"calls"| core["Core"]
  cli -->|"calls"| core
  core -->|"evaluate, input events"| conn["CDP connection"]
  conn -->|"CDP on 127.0.0.1"| app["TradingView Desktop page"]
  core -->|"launch, quit"| proc["TradingView process"]
  core -->|"symbol search, Pine check"| web["TradingView web APIs"]
  app -->|"saved scripts, alerts"| web
  core -->|"screenshots"| disk["Local disk"]
```

| Part | Job | Where |
|---|---|---|
| MCP server | Declares tools and their schemas, turns results into MCP content | [src/server.ts](src/server.ts), [src/create-server.ts](src/create-server.ts), [src/tools/](src/tools) |
| Prompts | Serves each workflow in `skills/` as an MCP prompt | [src/skills.ts](src/skills.ts), [skills/](skills) |
| CLI | Parses flags, prints JSON; adds the `stream` and `watch session` commands | [src/cli/](src/cli) |
| Core | All behaviour: what to run in the page and how to check it worked | [src/core/](src/core) |
| CDP connection | One shared, lazily opened connection, and the escaping helpers for page code | [src/connection.ts](src/connection.ts) |
| Readiness waits | Polls the page until a change has taken effect | [src/wait.ts](src/wait.ts) |
| Launch scripts | Start TradingView with the debug port | [scripts/](scripts) |

The core reaches into the app in three ways, from least to most fragile: TradingView's internal JavaScript objects (`window.TradingViewApi`), CDP keyboard and mouse events, and the DOM (including React internals to find the Pine editor). None is a public API, so any TradingView update can break them.

## Main flow

A change to the chart, here `chart_set_symbol`:

```mermaid
sequenceDiagram
  participant C as "MCP client"
  participant T as "Tool and core"
  participant N as "CDP connection"
  participant P as "TradingView page"
  C->>T: "chart_set_symbol"
  T->>N: "evaluate setSymbol"
  opt "no open connection"
    N->>P: "pick chart target and connect"
  end
  N->>P: "Runtime.evaluate"
  loop "until ready or timed out"
    T->>P: "read symbol, bar count, legend"
  end
  T-->>C: "success, or failure with expected and seen"
```

If nothing is listening on the debug port, the first such failure launches TradingView once per process (`TV_MCP_AUTO_LAUNCH=0` turns this off).

## Boundaries and constraints

- **Caller strings and numbers are escaped or checked before they go into page code**: `safeString()` or `JSON.stringify` for text, `requireFinite()` for numbers. Page code is built as text, so raw interpolation is script injection inside a logged-in session, and a `NaN` can be saved to the user's cloud layout.
- **An action should report success only after reading the state back.** TradingView calls often return before they take effect, or do nothing without an error. Not every action checks yet (`draw_clear`, `layout_switch` and raw keyboard or mouse input do not), so don't copy those.
- **The chart is shared, mutable state.** The user and every tool call act on the same window, and core does not serialise calls. Batch, history and snapshot operations check the chart's identity or restore it for this reason.
- **The DOM is stale while the window is hidden** (screen locked or minimized): TradingView stops repainting. Trust the chart API; screenshots then render from the chart model.
- **Not every request stays local.** Symbol search and `pine_check` call TradingView from the Bun process. Listing and opening saved scripts, and listing and deleting alerts, call TradingView from inside the page with the user's cookies.
- **stdout carries the MCP protocol.** The server writes diagnostics to stderr.
- **Every registered tool is named in [src/instructions.ts](src/instructions.ts).** [tests/server.test.ts](tests/server.test.ts) fails otherwise.
- **`ui_evaluate` needs two environment variables.** It bypasses all sanitizing; see [README.md](README.md#security).
- **Offline tests prove logic, not compatibility.** They run against injected fakes, so a passing suite says nothing about the current TradingView build.

## Key decisions

| Decision | Instead of | Why |
|---|---|---|
| Drive the user's own desktop app over CDP | A client of TradingView's servers | The project's scope rules out bypassing subscriptions or access controls ([CONTRIBUTING.md](CONTRIBUTING.md#scope)) |
| Bun runs the TypeScript directly | Node with `tsx` | Removes the `tsx` dependency and any build step |
| Many narrow tools with compact output | One coarse chart reader | Keeps agent context small ([RESEARCH.md](RESEARCH.md)) |
| A CDP timeout drops the connection ([#98](https://github.com/wezzcoetzee/tradingview-mcp/pull/98)) | `Runtime.terminateExecution` | That command can kill TradingView's next script instead of ours |
| Refused connections fail at once; only transient errors retry ([#98](https://github.com/wezzcoetzee/tradingview-mcp/pull/98)) | Retrying every failure | With TradingView closed, every tool took about 15 s to say so |
| Screenshots of a hidden window use TradingView's `clientSnapshot()` ([#115](https://github.com/wezzcoetzee/tradingview-mcp/pull/115)) | CDP pixel capture only | Pixels mix a fresh canvas with a stale legend |
| Feed freshness and candle confirmation are reported as unknown ([#116](https://github.com/wezzcoetzee/tradingview-mcp/pull/116)) | Inferring them from bar age | The model does not expose them |
| A created alert is never reported as verified success ([#118](https://github.com/wezzcoetzee/tradingview-mcp/pull/118)) | Treating a new alert ID as proof | The dialog could submit its default condition, and there is no verified decoder for the stored one |
| Watches sample only when `watch_events` is called ([#118](https://github.com/wezzcoetzee/tradingview-mcp/pull/118)) | Server timers and wakeups | Clients schedule their own calls; movements between calls are missed |
