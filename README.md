# Free Model Finder / 免费模型探测器

[![dsh-plugin](https://img.shields.io/badge/dsh-plugin-blue)](https://github.com/topics/dsh-plugin)

A [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) plugin that finds which of your locally connected models are **actually usable free models** — with real probe requests — and switches to the best one from a floating ball in the conversation area. Dead or rate-limited models are skipped automatically.

用**真实探测请求**找出你本机已连接的大模型里哪些是**真正可用的免费模型**，并通过对话区的悬浮球一键切换到其中最优的一个；失效或被限流的模型自动跳过。

> ⚠️ **Free vs paid / 免费与付费**：candidate models are selected from configured models whose name/id carries a free signal (`free`, `freebie`, `trial`, `:free`, `0-cost`). The final "usable" decision comes from an actual probe. If no free-hinted model exists, the plugin does not fall back to paid ones. Probe requests are tiny (`maxTokens: 128`) but a metered free-tier model could still bill a negligible amount.
> 候选模型来自名称里带免费标识（`free`、`trial`、`:free` 等）的已配置模型；最终是否可用由真实请求判定。没有免费候选时不会回退到付费模型。探测请求极小（`maxTokens: 128`），但按量计费的免费档理论上仍可能产生极微量费用。

## Features / 功能

- **Real probe, not guesswork / 真实探测**：every candidate gets a tiny chat request through DSH's `ctx.llm.stream`; a terminal `finish` reason of `stop`/`max-tokens`/`tool-calls` means usable, `error`/`aborted` means skipped.
- **One button / 一个按钮**：a floating ball at bottom-right of the conversation area runs the whole probe-and-switch loop on left click, and shows progress/result on the ball itself.
- **Full model catalog / 完整模型目录**：right-click the ball (long-press on touch) to list **every** configured model grouped by provider, with free badge and probe status (`current`/`working`/`failed`/`unprobed`); click any entry to switch to it. The catalog is re-enumerated each time it opens.
  **右键悬浮球**（触屏长按）可列出**所有**已配置模型，按服务商分组并显示免费标记与探测状态；点击任意一条即可切换，目录每次打开都会重新枚举。
- **Edge dock / 靠边停靠**：drag the ball to the left or right screen edge to dock it there; it auto-hides into a small sliver and slides out on hover. The catalog has a Dock/Undock toggle. First install starts docked on the right.
  拖到屏幕左/右边缘可停靠并自动隐藏，悬停展开；目录里有「靠边隐藏 / 取消停靠」，首次安装默认停靠右侧。
- **Drag it anywhere / 可自由拖动**：press and drag the ball to any spot in the window (mouse or touch); the position is remembered in `localStorage` and re-clamped whenever the window resizes. A drag never triggers a probe. The catalog's `⤢` button puts it back to the default spot.
  按住悬浮球拖动即可把它挪到窗口任意位置（鼠标或触摸均可）；位置会记住，窗口尺寸变化时自动拉回可见范围；拖动不会触发探测。目录底部的 `⤢` 按钮可把悬浮球复位到默认位置。
- **Summarized result / 结果汇总**：the probe report lists every working free model and every failed one with its error reason; the best one is applied to both the current session and the new-session default.
- **Skip the dead ones / 自动跳过失效**：rate-limited, unauthorized, expired or unreachable models are recorded as failed and never selected.
- **Local only / 纯本地**：no credentials are read or written; no external service is contacted beyond the model providers you already configured.

## Install / 安装

```sh
dsh plugin --profile <your-profile> add dsh-free-model-finder
```

In the DSH Desktop app: **Plugins → Add plugin**, enter `dsh-free-model-finder`, install, then enable it. A floating ball appears in the conversation area.

桌面端：**插件 → 添加插件**，输入 `dsh-free-model-finder`，安装并启用；对话区会出现悬浮球。

## Usage / 使用

1. Configure your model providers in DSH as usual (WorkBuddy, open routes, free-model channels, etc.).
2. **Left click** the floating ball in the conversation area: it shows `Probing N models…`, then either `Switched to <model>` or `No working free model found`.
3. **Right click** the ball (long-press on touch): a catalog of all configured models appears. Click any model to switch the current session and the new-session default to it; use `Re-probe all` to run the full probe again.
4. **Drag** the ball wherever you like — the position survives restarts, and the ball is pulled back into view when the window resizes; a drag never triggers a probe. The catalog's `⤢` button (or clearing the `free-model-finder:ball-pos` `localStorage` key) restores the default bottom-right spot.
5. Failed models are not selected by the one-click probe; re-click any time to re-probe (usage limits may change results).

拖动悬浮球即可把它挪到窗口任意位置，位置会记住；目录底部的 `⤢` 按钮、或清理 `localStorage` 中的 `free-model-finder:ball-pos`，可恢复右下角默认位置。

## How it decides / 判定逻辑

1. **Enumerate** providers and models via `llm.listProviders()` / `llm.listModels()`.
2. **Filter** candidates whose id/name looks free.
3. **Probe** each candidate sequentially with `llm.stream({ maxTokens: 128 })` and a 12-second timeout. A generous token cap keeps reasoning models (which reserve output for thinking) from being falsely marked dead; aborted/timed-out probes are recorded as *unprobed*, never as failed.
4. **Switch** the live session via `sessionController.selectModel()` and the new-session default via `agentDefaultModel.saveSelection()` — either left-click (best free model) or by picking one from the catalog (`POST /api/free-model-finder/select`).
5. **Report** the full list of working / failed models through the floating ball tooltip and the `/api/free-model-finder/status` endpoint.

Switching is only reported as successful when the live session was actually selected; saving only the new-session default is surfaced as a partial result, not a false "switched" message.

The Host half exposes a local, authenticated JSON API under `/api/free-model-finder/*`; the floating ball calls it with `fetch`. Nothing is uploaded to a third party.

## Requirements / 要求

- DSH with the Web Client and `webServer`, `llm`, `agents`, `sessionController`, `agentDefaultModel` services (tested on DSH 0.3.0-rc.3).
- At least one configured model provider.

## License

MIT
