# The launcher

One bash launcher (`claudemax`, Linux and macOS) and one Windows launcher
(`claudemax.win.js`, compiled to `claudemax.exe` with `pkg`) carry every fix in
this repo. They behave the same, and the test suite holds them to byte-identical
output.

Since 0.6.0 the launcher is **native-first**. Claude Code now fixes much of this
itself (see the [README](../README.md#2026-12-08-update-native-fixes-in-extension-21339)),
so on every launch the launcher checks what the launch and each installed
extension build can already do, and only steps in where something is missing.
It checks the code and the arguments, not version numbers, so it keeps working
when Anthropic adds, changes, or removes a native fix.

## What it does on each launch

1. **Finds the real `claude`.** It uses the binary handed to it first (see
   [Modes](#modes)), then `CLAUDE_REAL_BIN`, then a standard install location.
2. **Thinking summaries.** On a real agent run without a `--thinking-display`
   flag, it appends `--thinking-display summarized`, unless
   `showThinkingSummaries` is explicitly `false` in your Claude Code settings.
   It never adds a second flag.
3. **Bundle reconcile.** It brings each installed extension's webview bundle to
   the state your toggles ask for:
   * context icon: patched only on builds with the old hard-coded threshold;
   * markdown copy: the copy controls block is appended or updated.

   An unchanged bundle is skipped, using a cache in
   `${XDG_CACHE_HOME:-~/.cache}/claudemax` (`%LOCALAPPDATA%\claudemax` on
   Windows).
4. **Starts the real `claude`.** It applies the optional environment
   customizations, then `exec`s it. On Windows it runs `claude.exe` as a child
   and stays in the process tree as its parent, because Windows has no `exec`.

## Modes

The mode comes from the **first** argument only.

| Command | Use | Behavior |
| --- | --- | --- |
| `claudemax [args...]` | Terminal, in place of `claude` | Finds the real `claude` and runs it. |
| `claudemax <claude binary> [args...]` | VS Code `claudeCode.claudeProcessWrapper` | VS Code passes its bundled binary first. Any absolute path to a runnable file is accepted, whatever its name: `.../native-binary/claude`, a versioned CLI file, Desktop's `ccd-cli` copy, or `node` plus `cli.js`. |
| `claudemax --launcher <binary> [args...]` | The Claude Code CLI's `processWrapper` setting (Linux and macOS) | Runs `<binary>` with its arguments unchanged. No flag injection and no bundle reconcile; only the environment customizations apply. `CLAUDE_REAL_BIN` is ignored, because the CLI names the exact binary it wants. |
| `claudemax --reconcile [path...]` | A `SessionStart` hook, or by hand | Applies or undoes the bundle patches and exits without launching anything. Never prints to stdout. |
| `claudemax --status [path...]` | Diagnosis | Read-only report: toggles, the effective `showThinkingSummaries`, wrapper settings, and the state of each installed extension. |

`path` is an extensions folder, an extension folder, its `webview` folder, or a
binary inside an extension. Use it when VS Code keeps extensions somewhere
other than `~/.vscode*/extensions`, for example when it is started with
`--extensions-dir`. The `VSCODE_EXTENSIONS` folder is always scanned when that
variable is set.

Claude Code's internal launches (`--bg-pty-host`, `--bg-spare`,
`--daemon-worker`, `--attach-serve`, `--chrome-native-host`, `--preload`,
`daemon`) pass straight through in every mode, as does anything after `--`.
The launcher refuses to run itself as the target. A nesting fuse
(`CCWA_HOPS`, which stops at 40) catches a launch loop.

## Wiring

Pick one route per machine. The README's [Quick start](../README.md#quick-start)
helps you choose.

### Route A: SessionStart hook (no process wrapper)

Add a hook to `~/.claude/settings.json` (Windows:
`%USERPROFILE%\.claude\settings.json`):

```json
"hooks": {
  "SessionStart": [
    { "hooks": [ { "type": "command", "command": "/home/YOU/.local/bin/claudemax --reconcile" } ] }
  ]
}
```

* On Windows, use `"C:\\Users\\YOU\\.local\\bin\\claudemax.exe --reconcile"`.
* If VS Code keeps extensions in a custom folder, add it as an argument,
  for example `claudemax.exe --reconcile "D:\\vscode\\extensions"`.

Each session start reconciles the bundles, and changes show after the next
**Developer: Reload Window**. This route leaves the extension's native features
intact. It does not inject the thinking flag. Current extensions (2.1.202+)
pass that flag themselves when `showThinkingSummaries` is `true`.

### Route B: VS Code process wrapper

Set the official "Claude Code" extension's `claudeCode.claudeProcessWrapper`
to the launcher's full path, then reload the window.

Where to put it:

* **Local window:** your **User** settings.
* **Remote-SSH window:** **Remote** settings, for example
  `~/.vscode-server/data/Machine/settings.json`.
* Extension 2.1.339 ignores the value in workspace (`.code-workspace`) and
  folder settings.

Trade-offs on extension 2.1.339:

* While a wrapper is set, the extension turns some of its own features off. The
  integrated-terminal tool is not registered, session deletion is blocked, and
  process tracking is off.
* A new chat with no saved "last used" permission mode starts in Manual, not
  your `permissions.defaultMode`. Switch it to Auto once; the extension saves
  that choice and later chats start in Auto. The launcher never changes
  permission modes.
* Changing the setting relaunches open chats through the new value.

The third-party "Claude Code Chat" extension uses `claudeCodeChat.executable.path`
instead.

### Route C: terminal and headless

Run `claudemax` in place of `claude`, for example `claudemax -p "..."`, to get
the thinking flag on headless runs.

### Claude Code CLI `processWrapper` (optional, Linux and macOS)

The CLI's own `processWrapper` setting (or `CLAUDE_CODE_PROCESS_WRAPPER`) wraps
its background launches: the background service, its terminal hosts and
sessions, warm spares, scheduled tasks, plugin tests, tool-host helpers,
teammates, and remote-control sessions. It is an argument prefix, so the
launcher needs `--launcher`:

```json
"processWrapper": "/home/YOU/.local/bin/claudemax --launcher"
```

You only need this if you want the launcher's environment customizations (the
local-env block, `CC_SCRUB_ROUTING`, `CC_ATIS_OPTOUT`) in background sessions.
Otherwise leave it unset. The CLI ignores this setting on Windows.

> Upgrading: a `processWrapper` that points at a launcher older than 0.6.0
> (without `--launcher`) misroutes most background launches. Those launches pass
> a versioned binary path, which the old launcher forwarded as a stray argument.
> Desktop's SSH sessions also ended up on the wrong CLI version. Remove the
> setting, or update the launcher and add `--launcher`.

## Toggles

Set these in the environment where Claude Code launches: your shell profile,
the `env` block of `~/.claude/settings.json`, or VS Code's
`claudeCode.environmentVariables`.

| Env var | Default | Effect |
| --- | --- | --- |
| `CC_WORKAROUNDS` | `1` | Master switch. `0` disables every fix (flag injection and bundle patches) and reverts the webview to a clean bundle. |
| `CC_RECONCILE` | `1` | `0` = never read or write the webview bundle (emergency bypass). Flag injection still runs. |
| `CC_THINKING_DISPLAY` | `summarized` | `summarized`: add `--thinking-display summarized` when a real run lacks the flag and `showThinkingSummaries` is not explicitly `false`. `force`: add it regardless of the setting, and replace a different value. `omitted`: never inject. This does not hide summaries the extension requests itself; set `showThinkingSummaries: false` for that. |
| `CC_PATCH_CONTEXT_ICON` | `auto` | `auto` (or `1`): patch only builds with the old hard-coded threshold; leave builds with the native `claudeCode.contextUsageThreshold` setting alone. `force`: also override the native threshold so the icon always shows. `0`: never patch, and revert ours. |
| `CC_PATCH_MD_COPY` | `1` | `0` leaves the webview without the copy controls, and reverts ours. |
| `CC_MD_COPY_ASSISTANT` | `auto` | `auto`: no extra copy control on assistant replies that already have the native copy button. `always`: add ours there too. |
| `CC_LAUNCHER_RECONCILE` | `0` | `1` also reconciles bundles in `--launcher` mode. |
| `CC_SCRUB_ROUTING` | `0` | `1` clears third-party model-routing variables so Claude Code uses the default Anthropic account. |
| `CC_ATIS_OPTOUT` | `0` | `1` opts out of the server-side experiment that blanks Opus 4.8 thinking summaries: it purges the cached `x-cc-atis` assignment from `~/.claude.json` and launches with `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`. **Off by default**, because it edits the CLI's config and restricts it to essential traffic. The bash launcher needs `jq` for the purge. See the [README 2026-07-07 update](../README.md#2026-07-07-update-opus-48-and-the-experiment-header). |

Invalid values print a warning and fall back to the default.

## Personal settings in a build

Both launchers have a stable splice point, the `ccwa-local-env` marker pair. A
deploy step (or the Windows `build.ps1`) can insert a private environment file
there. It applies in every mode, comes after the routing scrub so it wins over
it, and comes before the toggle defaults, so a `CC_*` toggle set there is
honored.

## Overriding the real binary

* `CLAUDE_REAL_BIN`: full path to the real `claude`, if autodetection fails.
  In wrapper mode it still overrides the binary VS Code passes (as in earlier
  versions); in `--launcher` mode it is ignored.
* `CC_NODE_BIN` (Windows): path to `node.exe`, used to run an npm `claude.cmd`
  shim without a shell.

## Building the exe

```sh
npm i -g pkg
pkg launcher/claudemax.win.js --targets node18-win-x64 --output claudemax.exe
```

The exe is distributed through GitHub Releases with a `SHA256SUMS.txt`, not
committed to the repo.
