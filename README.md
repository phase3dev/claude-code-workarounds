# claude-code-workarounds

Unofficial community workarounds for Claude Code. Each entry below is an independent fix, delivered through one env-toggled launcher per platform plus standalone per-fix tools.

Not affiliated with or endorsed by Anthropic. Claude Code now ships native fixes for much of this (see the [2026-12-08 update](#2026-12-08-update-native-fixes-in-extension-21339)), and the launcher detects them and steps aside. A future Claude Code update could make any remaining workaround obsolete. Use them at your own discretion.

## Workarounds

1. **Empty thinking summaries (Opus 4.7 / 4.8)** [updated 2026-12-08].
   Thinking summaries rendered empty in the VS Code extension and headless `-p`/SDK paths. **Now native:** current extensions request summaries themselves when the Claude Code setting `showThinkingSummaries` is `true`. The launcher fills in only where a run still lacks the request: older extensions, headless runs, or the setting left unset.
   -> [details](#workaround-1-thinking-summaries)

   > **2026-07-07 - Opus 4.8 regression, upstream and server-side.** On
   > `claude-opus-4-8` only, the API can return an empty summary even when the
   > request correctly asks for one. It is gated on an experiment-assignment
   > header the CLI sends, so no launch flag fixes it. The launcher can apply the
   > mitigation if you set `CC_ATIS_OPTOUT=1` (off by default; it has caveats).
   > -> [2026-07-07 update](#2026-07-07-update-opus-48-and-the-experiment-header)

   <img alt="A populated Thinking summary in the VS Code chat instead of an empty block" src="media/thinking.png" style="max-width: 100%; height: auto;">

2. **Missing context-usage icon (1M context window)** [updated 2026-12-08].
   From about extension `2.1.165` to `2.1.338`, the context-usage pie in the chat input stayed hidden until you had used more than 50% of the context window. With the 1M window that is about 500,000 tokens, so it was effectively never shown. **Now native:** extension `2.1.339` adds the setting `claudeCode.contextUsageThreshold`; set it to `0`. The launcher patches only older builds.
   -> [details](#workaround-2-context-usage-icon)

   <img alt="The context-usage icon and tooltip in the VS Code chat input, showing 51 percent context used and 49 percent remaining until auto-compact" src="media/context-icon.png" style="max-width: 100%; height: auto;">

3. **Markdown copy / export of the chat** [updated 2026-12-08].
   Claude Code now has a native "Copy response" button on assistant replies and a plain-text "Export session". This fix adds what is still missing: copy any of your own messages, and copy the whole conversation as Markdown. It defers to the native button on assistant replies. A standalone exporter writes any session to Markdown.
   -> [details](fixes/markdown-copy-export/README.md)

   <img alt="Per-message copy controls added to the VS Code chat" src="media/markdown.png" style="max-width: 100%; height: auto;">

## 2026-12-08 update: native fixes in extension 2.1.339

Claude Code for VS Code `2.1.339` (December 2026) covers most of what this repo was built to restore:

| Problem | Native fix | Where to set it |
| --- | --- | --- |
| Empty thinking summaries | The extension adds `--thinking-display summarized` when `showThinkingSummaries` is `true`. This mapping exists since about `2.1.202`. | `"showThinkingSummaries": true` in `~/.claude/settings.json` |
| Hidden context icon | `claudeCode.contextUsageThreshold`: show the icon once more than this percentage is used. The default is `50`; `0` shows it from the first reply. | VS Code **User** settings, on your local machine. It is an application-scope setting, so Remote and workspace values don't apply. |
| Copy a reply | "Copy response" button in each reply's action row, since about `2.1.300` | built in |
| Export | "Export session" (or `/export`): copies or saves the session as **plain text** | built in |

Launcher **0.6.0** is native-first. It checks the code of each installed extension and the arguments of each launch, not version numbers, and steps in only where something is missing:

* **Thinking:** injects the flag only when a real run lacks it, and respects an explicit `showThinkingSummaries: false`.
* **Context icon:** patches only builds with the old hard-coded threshold. If Anthropic ever reverts to one, the patch comes back on its own.
* **Markdown copy:** keeps the copy controls Claude Code still lacks, and skips its own control on assistant replies that have the native button.

`claudemax --status` shows what each installed build has and needs.

**What to do:** set the two settings above, then choose a route in [Quick start](#quick-start). Upgrading from an earlier launcher? Read [Upgrading to 0.6.0](#upgrading-to-060) first. It matters if you set the CLI's `processWrapper`.

## Quick start

Linux and macOS use the bash script [`launcher/claudemax`](launcher/claudemax); copy it to `~/.local/bin/claudemax` and make it executable. Windows uses `claudemax.exe` from [Releases](../../releases). Then pick a route:

| Route | Use it when | How |
| --- | --- | --- |
| **A. SessionStart hook** (recommended on 2.1.339+) | You use the native settings above and want the markdown copy controls, without wrapping the CLI. | Add the hook below. Changes show after the next **Developer: Reload Window**. |
| **B. VS Code process wrapper** | You run an extension older than 2.1.339 (context icon), or want every fallback applied automatically. | Set `claudeCode.claudeProcessWrapper` to the launcher's full path in **User** settings, or in **Remote** settings for a Remote-SSH window. Reload. See the [caveats](#use-it-in-vs-code). |
| **C. Terminal / headless** | You run `claude -p` or the SDK and want summaries without editing settings. | Run `claudemax` in place of `claude`. |

Route A, in `~/.claude/settings.json` (Windows: `%USERPROFILE%\.claude\settings.json`):

```json
"hooks": {
  "SessionStart": [
    { "hooks": [ { "type": "command", "command": "/home/YOU/.local/bin/claudemax --reconcile" } ] }
  ]
}
```

On Windows, the command is `"C:\\Users\\YOU\\.local\\bin\\claudemax.exe --reconcile"`. If VS Code keeps extensions in a non-default folder (for example, it is started with `--extensions-dir`), add that folder after `--reconcile`. The hook prints nothing, so it adds nothing to the conversation.

> Requirement: the real Claude Code CLI or the VS Code extension must already be installed and working. The launcher finds the real binary automatically; if it cannot, set `CLAUDE_REAL_BIN`.

## The launcher

One launcher per platform carries every fix:

* **Linux / macOS:** the bash script [`launcher/claudemax`](launcher/claudemax).
* **Windows:** the compiled `claudemax.exe` on the [Releases](../../releases) page, built from [`launcher/claudemax.win.js`](launcher/claudemax.win.js).

Modes:

* `claudemax [args]`: the terminal.
* `claudemax <binary> [args]`: the VS Code process wrapper.
* `claudemax --launcher <binary> [args]`: the CLI's `processWrapper` setting.
* `claudemax --reconcile [path...]`: hooks.
* `claudemax --status [path...]`: diagnosis.

Toggles (set them where Claude Code launches: shell profile, the `env` block of `~/.claude/settings.json`, or VS Code's `claudeCode.environmentVariables`):

| Env var | Default | Effect |
| --- | --- | --- |
| `CC_WORKAROUNDS` | `1` | Master switch. `0` disables every fix (flag injection and bundle patches) and reverts the webview to a clean bundle. |
| `CC_RECONCILE` | `1` | `0` = do not read or write the webview bundle (emergency bypass). Flag injection still runs. |
| `CC_THINKING_DISPLAY` | `summarized` | `summarized`: add `--thinking-display summarized` when a real run lacks it, unless `showThinkingSummaries` is explicitly `false`. `force`: add it regardless of the setting, and replace a different value. `omitted`: never inject. |
| `CC_PATCH_CONTEXT_ICON` | `auto` | `auto` (or `1`): patch only builds with the hard-coded threshold. `force`: also override the native threshold so the icon always shows. `0`: never patch, and revert ours. |
| `CC_PATCH_MD_COPY` | `1` | `0` leaves the webview without the copy controls, and reverts ours. |
| `CC_MD_COPY_ASSISTANT` | `auto` | `auto`: no extra control on assistant replies with the native copy button. `always`: add it anyway. |
| `CC_LAUNCHER_RECONCILE` | `0` | `1` also reconciles bundles in `--launcher` mode. |
| `CC_SCRUB_ROUTING` | `0` | `1` clears third-party model-routing variables so Claude Code uses the default Anthropic account. |
| `CC_ATIS_OPTOUT` | `0` | `1` opts out of the server-side experiment that blanks Opus 4.8 thinking summaries: it purges the cached `x-cc-atis` assignment from `~/.claude.json` and launches with `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`. **Off by default**, because it edits the CLI's config and restricts it to essential traffic. See the [2026-07-07 update](#2026-07-07-update-opus-48-and-the-experiment-header). |

See [`launcher/README.md`](launcher/README.md) for every mode, the CLI `processWrapper` wiring, the personal-settings splice point, and the build command.

> The thinking fix edits nothing; it only adds a launch flag. The context-icon and markdown-copy fixes edit the extension's webview bundle on disk. Those edits are idempotent and ownership-marked, written atomically, snapshotted once, cached, and switchable. See [Workaround 2](#workaround-2-context-usage-icon).

## Upgrading to 0.6.0

* **Remove or fix a CLI `processWrapper`.** If `~/.claude/settings.json` has `"processWrapper"` pointing at an older claudemax, remove it, or point it at 0.6.0 with `--launcher`: `"/home/YOU/.local/bin/claudemax --launcher"`.
  * The CLI passes most of its background launches an exact versioned binary path, which older launchers forwarded as a stray argument.
  * Claude Desktop's SSH sessions also ended up on the wrong CLI version.
  * The CLI ignores this setting on Windows.
* **Put `claudeCode.claudeProcessWrapper` in User (or Remote) settings.** Extension 2.1.339 ignores it in `.code-workspace` and folder settings. Earlier versions of this README said otherwise.
* **Behavior changes, each with an escape hatch:**
  * Thinking injection now respects `showThinkingSummaries: false` (`CC_THINKING_DISPLAY=force` restores the old behavior).
  * The context icon is left to the native setting on 2.1.339+ (`CC_PATCH_CONTEXT_ICON=force` overrides it).
  * The copy controls skip assistant replies that have the native button (`CC_MD_COPY_ASSISTANT=always`).
* **Update every copy of the launcher together.** The markdown-copy block was updated (rev 2). The new launcher replaces the old block automatically, but an old and a new launcher reconciling the same extension would keep swapping it.

## Migration from the old launchers (clean break)

The three bash launchers and three Windows launchers are gone. There is now one launcher per platform: [`launcher/claudemax`](launcher/claudemax) and [`launcher/claudemax.win.js`](launcher/claudemax.win.js) (`claudemax.exe`). Update your wrapper path and, if you want a subset of fixes, set the matching `CC_*` environment variable.

| Old launcher | New equivalent |
| --- | --- |
| `claudemax` (both fixes) | `launcher/claudemax`: all fixes on (same behavior) |
| `claude-think` (thinking only) | `launcher/claudemax` with `CC_PATCH_CONTEXT_ICON=0` (and `CC_PATCH_MD_COPY=0` if you do not want the copy UI) |
| `claude-context` (context icon only) | `launcher/claudemax` with `CC_THINKING_DISPLAY=omitted` (and `CC_PATCH_MD_COPY=0` if you do not want the copy UI) |
| any `.exe` | the single `claudemax.exe`; scope features via `CC_*` (VS Code `claudeCode.environmentVariables`) |

Old release assets remain available for anyone pinned to a previous version.

---

# Workaround 1: thinking summaries

Extended-thinking summaries stopped appearing with Opus 4.7. They stayed empty in the VS Code extension and headless paths, even with `showThinkingSummaries` enabled, because those surfaces never asked the API for them. For background, see these GitHub issue threads:

* <https://github.com/anthropics/claude-code/issues/49322>
* <https://github.com/anthropics/claude-code/issues/63358>

**Status (2026-12-08).** Extension `2.1.202`+ maps `showThinkingSummaries: true` to the `--thinking-display summarized` launch flag itself. In 2.1.339, with the setting unset or `false`, it passes no flag. Set `"showThinkingSummaries": true` in `~/.claude/settings.json` and the VS Code extension needs nothing else. The launcher still covers older extensions, headless `-p` / SDK runs, and launches where the setting is unset. It never adds a second flag and respects an explicit `false`. The Opus 4.8 server-side issue below is separate: no flag fixes it.

## 2026-07-07 update: Opus 4.8 and the experiment header

**What changed.** On 2026-07-07 thinking summaries on `claude-opus-4-8` went
from populated to empty mid-day with no client change involved: the same CLI
binary produced multi-thousand-character summaries in one session and 0-char
summaries in the next. The cause is server-side and request-provable. Claude
Code's built-in feature-flag client cached a new experiment assignment in
`~/.claude.json`:

```json
"experimentKey": "claude_code_attic_parcel_experiment",
"atis": "attic-parcel-meridian"
```

The CLI attaches that value to every first-party API request as an `x-cc-atis`
header. With the header present, the API returns Opus 4.8 thinking blocks with
a valid `signature` and an **empty** `thinking` string - even when the request
explicitly carries `thinking: {type: "adaptive", display: "summarized"}`.
Strip the header (or purge the cached assignment) and the byte-identical
request returns populated summaries. Full evidence and the single-variable
A/B runs are in [TECHNICAL.md](TECHNICAL.md#2026-07-07-update-server-side-experiment-blanks-opus-48-summaries).

**Scope.**

* Affected model: `claude-opus-4-8` only (all alias spellings, with and without
  `[1m]`). In the same test matrix, Opus 4.7, Sonnet 5, Haiku 4.5, and Fable 5
  returned populated summaries.
* Affected surfaces: all of them - the header is attached in the CLI's shared
  fetch layer (verified on headless `-p` and the VS Code extension path; the
  interactive TUI uses the same layer).
* Affected installs: only those whose `~/.claude.json` carries the assignment.
  No `atis` entry in the config means not enrolled (yet); assignment arrives
  through the client's periodic remote feature refresh.

**Effect on this repo's fix.** The launcher's `--thinking-display summarized`
injection addresses the original, client-side gap and still does exactly that.
It cannot help here: the request already asks for summaries correctly and the
server withholds the text anyway. On Opus 4.8, with the assignment cached,
summaries stay empty **with or without** the launcher.

**What to expect.** Populated summaries on every model except Opus 4.8; on
Opus 4.8, empty "Thinking" sections whenever the assignment is cached. The
reasoning still runs and still consumes tokens - only the human-readable text
is withheld. Because assignment is remote and server-evaluated, Anthropic can
widen, narrow, or end this at any time without any version changing on your
machine.

**Mitigation (verified 2026-07-07).** Two steps, both required - the env var
alone is not enough (the cached value is still sent; measured), and the purge
alone lasts only until the next feature refresh re-enrolls you:

```sh
# 0) Diagnose: is this install enrolled? (empty output = not enrolled)
jq '.clientDataCacheSlots // {} | to_entries
    | map(select(.value.data.atis != null) | .value.data | {experimentKey, atis})' \
  ~/.claude.json

# 1) Purge the cached assignment (backup first)
cp ~/.claude.json ~/.claude.json.bak-cc-workarounds
jq '.clientDataCacheSlots |= (if . then with_entries(select(.value.data.atis == null)) else . end)
    | del(.clientDataCache.atis)' \
  ~/.claude.json > ~/.claude.json.tmp && mv ~/.claude.json.tmp ~/.claude.json

# 2) Prevent re-assignment (2026-07-08 correction: DISABLE_GROWTHBOOK no longer
#    works - the assignment arrives via the CLI's startup bootstrap fetch, which
#    only the essential-traffic-only switch blocks; measured)
export CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1
# set wherever Claude Code launches: shell profile, ~/.claude/settings.json "env",
# or VS Code's claudeCode.environmentVariables
```

Then reload the VS Code window. Caveats: `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`
restricts the CLI to essential traffic entirely - it also disables claude.ai
Projects sync, DesignSync, `/feedback`, `--enable-live-preview`, and telemetry
(local sessions, transcripts, and resume are unaffected); on Windows the file is
`%USERPROFILE%\.claude.json` - if `jq` is unavailable, hand-edit the slot
entries containing `"atis"` out of `clientDataCacheSlots`.

**Launcher automation (added 2026-07-07).** The launcher can apply both steps
on every launch: set `CC_ATIS_OPTOUT=1` in the launcher's environment (e.g. VS
Code's `claudeCode.environmentVariables`, or your shell profile). When enabled
it purges any cached assignment (idempotent - no rewrite when nothing is
cached; one-time backup to `~/.claude.json.bak-cc-workarounds`; atomic
temp-then-rename write; best-effort, never blocks the launch) and sets
`CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` for the launched process, so the
CLI cannot re-enroll itself. It is **off by default**, unlike the launcher's
other fixes, because it is not free: it edits the CLI's own config file, and
the env var restricts the CLI to essential traffic entirely (the caveats above).
Enable it deliberately. The bash launcher needs `jq` for the purge half
(without it, it warns and only sets the env vars, which is NOT sufficient while
an assignment is already cached); the Windows launcher has no external
dependency. The manual recipe above remains for non-launcher users. This
applies only when the launcher starts Claude Code (the wrapper and terminal
routes, or the CLI `processWrapper` with `--launcher`), not to the hook route.

**2026-07-08 correction.** The originally published second step
(`DISABLE_GROWTHBOOK=1`) stopped working within a day: with the cache purged
and that variable set, the CLI **re-fetched and re-cached the assignment about
one second after launch** and Opus 4.8 summaries stayed empty (`thinking` length
0). The assignment is delivered by the CLI's startup **bootstrap data fetch**
("[Bootstrap] Cache updated, persisting to disk" in the 2.1.204 binary), which
ignores `DISABLE_GROWTHBOOK`; the re-fetched slot also carries a new payload
field (`convolute_arcades`), so the experiment is actively evolving server-side.
Re-measured single-variable: purge + `DISABLE_GROWTHBOOK=1` -> re-enrolled,
len 0; purge + `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` -> no re-enrollment,
len 169/234/populated. The launcher's `CC_ATIS_OPTOUT=1` now sets the working
variable (and keeps `DISABLE_GROWTHBOOK` as harmless defense in depth).

**Status.** Undocumented upstream: no CHANGELOG entry through `2.1.204`
mentions it, and there was no notice, no opt-in, and no documented opt-out. The
documented `showThinkingSummaries` setting is silently overridden while the
assignment is active. Background thread:
<https://github.com/anthropics/claude-code/issues/63358>. Dedicated upstream
issue for this finding: <https://github.com/anthropics/claude-code/issues/75607>.

There are three workarounds for the original client-side gap; only the launcher is maintained:

1. **Launcher (recommended).** A small wrapper that launches Claude Code and adds the missing flag where needed. It covers the VS Code extension and headless CLI, and it survives Claude Code updates. On current extensions the setting alone is enough for VS Code.
2. **One-line `extension.js` patch.** A direct edit to one line of the VS Code extension; see [TECHNICAL.md](TECHNICAL.md#option-2-extensionjs-patch). VS Code only, and must be re-applied after each extension update. Maintained through `2.1.172`; unnecessary on `2.1.202`+.
3. **Local proxy (advanced).** A localhost proxy that fixes all surfaces at the wire level; see [TECHNICAL.md](TECHNICAL.md#option-3-local-proxy-design). Powerful but untested. Not maintained.

## Launcher

The launcher starts the real `claude` binary. When a real run lacks it, it appends `--thinking-display summarized`, unless `showThinkingSummaries` is explicitly `false`. The thinking fix modifies no Claude Code files, so it keeps working after updates, and the same launcher covers the VS Code extension and the headless CLI.

### Linux / macOS (tested on Ubuntu 24.04)

```sh
# 1. Install the launcher
mkdir -p ~/.local/bin
cp launcher/claudemax ~/.local/bin/claudemax
chmod +x ~/.local/bin/claudemax

# 2. Sanity check: normal Claude help, then a report of what each extension needs
~/.local/bin/claudemax --help
~/.local/bin/claudemax --status
```

### Use it in VS Code

No PATH changes are required. Choose the hook (route A in [Quick start](#quick-start)) or the process wrapper.

To set the process wrapper:

1. Open the Command Palette with Ctrl/Cmd + Shift + P.
2. Select "Preferences: Open User Settings (JSON)". In a Remote-SSH window, select "Preferences: Open Remote Settings (JSON)" instead.
3. Add this line, replacing `YOUR_USERNAME`. This is the official "Claude Code" extension's setting (shown in the UI as "Claude Code: Claude Process Wrapper"):

   ```jsonc
   "claudeCode.claudeProcessWrapper": "/home/YOUR_USERNAME/.local/bin/claudemax"
   ```

   If you use the third-party "Claude Code Chat" extension instead, set `"claudeCodeChat.executable.path"` to the same path.

4. Reload the VS Code window by opening the Command Palette and selecting "Developer: Reload Window".
5. To undo the change, clear or remove the setting, then reload. Do not point this setting at `claude` directly: the extension would launch `claude <REAL_CLAUDE> <args...>`, and the real CLI would receive its own path as a stray argument.

Things to know about the process wrapper (extension 2.1.339):

* **Where to put it.** Put the setting in User or Remote settings. The extension reads only those and ignores workspace (`.code-workspace`) and folder values.
* **Native features turn off while it is set.** The extension does not register its integrated-terminal tool, blocks deleting sessions, and skips process tracking. If you only need the markdown copy controls, the hook route avoids this.
* **New chats may start in Manual.** With a wrapper set and no saved "last used" permission mode, the extension starts new chats in Manual instead of following `permissions.defaultMode` from your Claude settings. Switch a chat to Auto once; the extension saves that, and later chats start in Auto. The launcher never changes permission modes.
* **Changing the setting relaunches open chats** through the new value.

### Use it in a terminal

Run `claudemax` in place of `claude`.

### Windows 11

The same result is achieved with the compiled `.exe`.

1. Download `claudemax.exe` from this repository's [Releases](../../releases) and check it against `SHA256SUMS.txt`, or build it yourself - see [Building the .exe](#building-the-exe).
2. Put it somewhere stable, such as `C:\Users\YOU\.local\bin\claudemax.exe`. Windows locks a running `.exe`, so close VS Code before replacing it.
3. Choose a route:
   * **Hook:** add the hook from [Quick start](#quick-start) to `%USERPROFILE%\.claude\settings.json`. If VS Code uses a custom extensions folder, add that folder after `--reconcile`.
   * **Process wrapper:** open "Preferences: Open User Settings (JSON)" and add the setting below, using double backslashes. The extension ignores workspace and folder values. Then reload the window.

     ```jsonc
     "claudeCode.claudeProcessWrapper": "C:\\Users\\YOU\\.local\\bin\\claudemax.exe"
     ```

4. To use it in a terminal, run `claudemax.exe` in place of `claude`.

On Windows, `claudemax.exe` stays running as `claude.exe`'s parent process (Windows has no `exec`), so it appears in Task Manager while a chat is open. The Claude Code CLI ignores its own `processWrapper` setting on Windows. The VS Code setting above is the one that matters there.

> The wrapper finds the real Claude binary automatically, including native installs with `claude.exe` and npm installs with `claude.cmd`. If it cannot find the binary, set `CLAUDE_REAL_BIN` to the full path of your `claude` binary.

### Want only the thinking fix?

Set `CC_PATCH_CONTEXT_ICON=0` and `CC_PATCH_MD_COPY=0` to leave the webview untouched. The launcher then only handles the thinking flag, controlled by `CC_THINKING_DISPLAY`:

* unset or `summarized`: add the flag when a real run lacks it, unless `showThinkingSummaries` is explicitly `false` (the default)
* `force`: add it regardless of the setting, and replace a different value
* `omitted`: never inject. This does not hide summaries the extension requests itself; set `showThinkingSummaries: false` for that.

### What the launcher does

When Claude Code starts a real agent run, it puts one of these markers on the command line:

* `--max-thinking-tokens N` (the VS Code extension's budget thinking mode);
* `--thinking adaptive` or `enabled` (the SDK and older extensions);
* `-p` / `--print` (headless).

The API defaults the display to `"omitted"` unless the request asks for summaries, so a run without `--thinking-display` comes back with an empty Thinking section.

The launcher inspects the arguments and appends `--thinking-display summarized` only when all of these hold:

* a marker is present;
* no `--thinking-display` is there yet;
* thinking isn't disabled;
* `showThinkingSummaries` isn't explicitly `false`.

The setting is read with Claude Code's precedence: managed, then local, then project, then user.

It leaves alone:

* Claude Code's internal launches (`--bg-pty-host`, `--bg-spare`, `daemon`, and so on);
* anything after `--`;
* subcommands and probes such as `mcp`, `config`, or `--version`.

The official extension launches the wrapper with the real binary as a leading argument. The launcher recognizes that binary by what it is (an absolute path to an executable file), not by its name, and does not forward it as a stray argument. See [TECHNICAL.md](TECHNICAL.md#2026-12-08-native-fixes-and-the-native-first-launcher) for details.

### When the launcher is still useful

1. Headless `claude -p` and SDK runs where you don't set `showThinkingSummaries`.
2. VS Code extensions older than 2.1.339: the context-icon patch. Older than 2.1.202: the thinking flag.
3. Markdown copy for user messages and the whole conversation, which no build has natively. Use the hook route or the wrapper.
4. One place to configure effort level, timeouts, or model routing for everything Claude Code launches. See the commented customization section in the script and the [Side note](#side-note-launching-claude-code-with-third-party-models).

## Other approaches (not maintained)

The one-line `extension.js` patch and the local proxy are documented in full,
with their trade-offs and the runnable scripts, in TECHNICAL.md. Neither is
maintained; the launcher (or, on current builds, the native setting) is the
supported fix.

* [Option 2: extension.js patch](TECHNICAL.md#option-2-extensionjs-patch) - VS Code only, and must be re-applied after every extension update. Script: [`fixes/thinking-summaries/patch-extension.sh`](fixes/thinking-summaries/patch-extension.sh) (`--revert`, `--dry-run`). Maintained through `2.1.172`; unnecessary on `2.1.202`+.
* [Option 3: local proxy](TECHNICAL.md#option-3-local-proxy-design) - surface-agnostic (VS Code + CLI + SDK) but untested, and it sits in the path of your live auth token. Script: [`fixes/thinking-summaries/proxy.js`](fixes/thinking-summaries/proxy.js). Not maintained.

---

# Workaround 2: context-usage icon

The context-usage indicator is the small pie in the chat input that shows how full the context window is. From about extension `2.1.165` to `2.1.338`, it rendered **only after you had used more than 50% of the context window**. With the 1M context window enabled, 50% is roughly 500,000 tokens, so in normal use the icon was effectively never shown.

The `CLAUDE_CODE_DISABLE_1M_CONTEXT=1` workaround that circulates in issue threads is not a real fix: it only shrinks the window so 50% is reached sooner, at the cost of giving up the 1M window.

Related GitHub issue threads (feature requests for a persistent context indicator):

* <https://github.com/anthropics/claude-code/issues/18456>
* <https://github.com/anthropics/claude-code/issues/66021>

## 2026-12-08 update: extension 2.1.339 setting

**What changed.** Extension `2.1.339` turned the hidden threshold into a setting, `claudeCode.contextUsageThreshold`: "Show context usage in the message box once more than this percentage of the context is used. Set to 0 to show it from the first reply."

* The default is still `50`, so the icon stays hidden until you set it.
* It is an application-scope setting. Put `"claudeCode.contextUsageThreshold": 0` in your local VS Code **User** settings; Remote and workspace values do not apply.

**What the launcher does now.** On a 2.1.339+ build it patches nothing, and `--status` reports "native". It keeps patching builds that still have the hard-coded threshold. If Anthropic ever removes the setting and returns to a known hard-coded guard, the patch comes back automatically. If you want the icon always visible whatever the setting says, use `CC_PATCH_CONTEXT_ICON=force` (off by default).

**What the gauge measures.** The percentage is progress toward **auto-compaction**, not your share of the raw window. Its denominator is the smaller of the usable window and your auto-compact point, and the tooltip reads "...% of context remaining until auto-compact". If the icon reads much higher than your token count suggests, your auto-compact point is below the window; `/autocompact` changes it.

## 2026-11-16 update: extension 2.1.326

**What changed.** Extension `2.1.326` split the indicator into a gate component and a render component, and moved its popover into a shared tooltip. The two hide guards became the gate's own early return, so the guard pair ends in `;` instead of `}`. The 50% threshold was unchanged.

**Effect on older copies.** Launchers and `fix-context-icon.py` from before that date only recognize the `}` ending. On `2.1.326` they find no match and skip the patch, as designed, so the icon is hidden again, with a `claudemax: context-icon anchor not found ... skipping` warning.

**What to do.** Update to the current versions, which accept either ending and write it back unchanged, so undo still restores the original bytes. Then reload the window.

**Verified** against the real `2.1.195` and `2.1.261` bundles (old ending) and the `2.1.326` bundle (new ending).

## Option 1: Launcher (recommended for builds before 2.1.339)

The launcher carries this fix in `auto` mode by default. Install and wire it up with any route in [Quick start](#quick-start). Builds before 2.1.339 have no setting, so the patch is the only way to show the icon there. To get only the context-icon fix and skip thinking injection, set `CC_THINKING_DISPLAY=omitted`.

On each pass the launcher reconciles the extension's `webview/index.js`:

* **Older builds:** it removes the startup hide guard and flips the hidden threshold so the icon shows at any usage level.
* **2.1.339+ builds:** it leaves them alone unless you set `force`.

An extension auto-update that reinstalls a fresh bundle is re-checked on the next pass.

> First-run note: the launcher patches `index.js` on disk when the CLI is spawned (or when the hook runs), which can be **after** the webview already loaded the old bundle. The first time, you may need **two reloads**: one so the file gets patched, then one so the webview loads it.

### What it changes

In the pre-2.1.339 component, the render gates are `if (t === 0) return null` and `if (c >= 50) return null`, where `t` is the known context window and `c` is the percent of context **remaining**. The fix removes the startup guard, flips the threshold, and tags the edit with an ownership marker:

```text
if(t===0)return null;if(c>=50)return null}   ->   if(c>=101)return null}/*ccwa-context-icon:t:c*/
if(t===0)return null;if(r>=50)return null;   ->   if(r>=101)return null;/*ccwa-context-icon:t:r*/   (2.1.326+)
```

`c` (or `r`) maxes at 100, so `>= 101` is never true. Removing `if (t === 0) return null` keeps the icon visible after a window reload while usage data is repopulated; during that gap it can briefly show `0%`.

With `force` on a 2.1.339+ build, where `i` is the percent used and `n` is the setting:

```text
if(t===0||i<=n)return null   ->   if(i<0)return null/*ccwa-context-icon:native:t:i:n*/
```

The edits are anchored on these guard shapes, not on component or minified variable names, which change between builds. The trailing markers store the matched names, so the launcher can reverse only its own change, back to the exact original bytes.

### Turn the context-icon fix on or off

The launcher reads `CC_PATCH_CONTEXT_ICON`:

* unset, `auto`, or `1`: patch only builds with the hard-coded threshold (the default)
* `force`: also override the native threshold on 2.1.339+ builds
* `0`: leave the extension webview untouched, and revert ours on the next pass

### This edits the extension (unlike the thinking fix)

This fix edits the extension's bundled `webview/index.js`. The edit is made safe:

* **Idempotent** - it skips a file that is already in the desired state. It patches only code it recognizes exactly; anything else is skipped, and the launcher warns once per bundle.
* **Ownership-marked** - the edit carries a `/*ccwa-context-icon...*/` marker. The launcher reverses only its own marked edit and never touches upstream code that merely resembles a patched value. Older marker forms from prior versions are still recognized.
* **Snapshotted once** - a whole-file pristine snapshot `index.js.bak-cc-workarounds` is written the first time the file is rewritten, for emergency manual restore only; routine reconcile never reads it.
* **Atomic** - the change is written to a temp file and moved into place only after it is verified, so a failed or partial write leaves the original untouched.
* **Cached** - an unchanged bundle is skipped on later passes.
* **Best-effort** - every step is guarded; a read-only file, a renamed bundle, or a missing tool simply no-ops and never blocks the launch.
* **Reversible** - set `CC_PATCH_CONTEXT_ICON=0` (reverted on the next pass), set `CC_WORKAROUNDS=0` to revert every fix, or let an extension update replace the file.

## Option 2: Standalone patcher script

[`fixes/context-icon/fix-context-icon.py`](fixes/context-icon/fix-context-icon.py) applies the same change directly, without a launcher. It auto-discovers installed extensions, backs each up to `.bak-context-icon`, and is idempotent. On a 2.1.339+ build it reports `native-setting` and changes nothing unless you pass `--force`.

```sh
python3 fixes/context-icon/fix-context-icon.py            # auto-discover and patch all installs
python3 fixes/context-icon/fix-context-icon.py --force    # also override the 2.1.339+ native threshold
python3 fixes/context-icon/fix-context-icon.py --revert   # restore from backups
python3 fixes/context-icon/fix-context-icon.py /path/to/webview/index.js   # explicit target(s)
```

After patching, reload the webview (Command Palette -> "Developer: Reload Window"). An extension update reinstalls a fresh bundle, so re-run the script after updates (or use the launcher, which re-checks automatically).

## Known limitations

1. **Coarse glyph.** The pie is a 3-state gauge, not a continuous fill: it only changes appearance at roughly 62.5% and 87% used. The precise percentage is in the hover tooltip and in `/context`. Making the pie a fine-grained gauge would require new SVG geometry, so it is out of scope.
2. **Transient 0% right after a reload.** The icon reads from a usage store that resets to zero on a window reload and is repopulated by the next assistant turn. Until then the tooltip can read "0% context used". `/context` is unaffected because it queries the CLI directly.
3. **Measured against the auto-compact point.** See [What the gauge measures](#2026-12-08-update-extension-21339-setting).

---

# Workaround 3: markdown copy and export

Claude Code's native "Copy response" button covers single assistant replies, and "Export session" copies or saves the session as plain text. This fix adds what is still missing in the VS Code chat:

* a "Copy as Markdown" icon on each of your own messages;
* a floating "Copy conversation" icon that copies the whole conversation as Markdown, with `## User` / `## Assistant` headings;
* a standalone exporter, [`cc-export.py`](fixes/markdown-copy-export/cc-export.py), that writes any session on disk to Markdown or plain text.

On assistant replies that have the native button, it adds nothing by default (`CC_MD_COPY_ASSISTANT=always` adds its own icon too). The launcher applies it in every route. [`add-md-copy.py`](fixes/markdown-copy-export/add-md-copy.py) applies it without a launcher. Details, including a table of which copy button comes from where: [fixes/markdown-copy-export/README.md](fixes/markdown-copy-export/README.md).

---

## Side note: launching Claude Code with third-party models

Because the launcher is a program you control, you can also use it to launch Claude Code with any third-party, Anthropic-API-compatible model, such as DeepSeek or GLM. Set model-routing variables in the same launcher environment:

```sh
# --- Connection ---
export ANTHROPIC_BASE_URL="https://api.deepseek.com/anthropic"
export ANTHROPIC_AUTH_TOKEN="your token"
# --- Model mapping ---
export ANTHROPIC_MODEL="deepseek-v4-pro"
export ANTHROPIC_DEFAULT_OPUS_MODEL="deepseek-v4-pro"
export ANTHROPIC_DEFAULT_SONNET_MODEL="deepseek-v4-pro"
export ANTHROPIC_DEFAULT_HAIKU_MODEL="deepseek-v4-flash"
export CLAUDE_CODE_SUBAGENT_MODEL="deepseek-v4-flash"
```

For GLM 5.2, point the connection at z.ai and map every model to `glm-5.2`:

```sh
# --- Connection ---
export ANTHROPIC_BASE_URL="https://api.z.ai/api/anthropic"
export ANTHROPIC_AUTH_TOKEN="your token"
# --- Model mapping ---
export ANTHROPIC_MODEL="glm-5.2"
export ANTHROPIC_DEFAULT_OPUS_MODEL="glm-5.2"
export ANTHROPIC_DEFAULT_SONNET_MODEL="glm-5.2"
export ANTHROPIC_DEFAULT_HAIKU_MODEL="glm-5.2"
export CLAUDE_CODE_SUBAGENT_MODEL="glm-5.2"
```

For examples of the launcher with GLM 5.2 enabled, see these two Gists:

* <https://gist.github.com/phase3dev/b7c341d63f666479be0aff847a5bd018> - a simplified version of the launcher containing only the GLM 5.2 launch code and related environment variables.
* <https://gist.github.com/phase3dev/1f7ee1cb17151c19d538e053f4f548ca> - the full launcher from the repo with all features enabled and GLM 5.2 active.

Setup is otherwise identical to the wrapper or terminal routes (the hook route does not launch Claude Code, so it cannot set routing variables). This is unrelated to the fixes above.

## Troubleshooting

* **First step for anything below:** run `claudemax --status`. It shows the toggles, the effective `showThinkingSummaries`, any CLI `processWrapper`, and for each installed extension whether the context icon is native, patched, or unrecognized, and whether the copy block is applied.
* **Summaries suddenly empty again, but only on Opus 4.8 (since 2026-07-07):** your install is likely enrolled in a server-side experiment that blanks Opus 4.8 summaries at the API. No launch flag can override it. Diagnose and mitigate per the [2026-07-07 update](#2026-07-07-update-opus-48-and-the-experiment-header), or set `CC_ATIS_OPTOUT=1` to apply the mitigation automatically (off by default; read the caveats first).
* **Thinking empty in VS Code:**
  * Set `"showThinkingSummaries": true` in `~/.claude/settings.json`; current extensions need nothing else.
  * With the wrapper, also check that `showThinkingSummaries` is not `false` in a project or managed settings file. The launcher respects an explicit `false`; use `CC_THINKING_DISPLAY=force` to override.
  * Reload the window after changing settings.
* **Context icon missing on 2.1.339+:** set `"claudeCode.contextUsageThreshold": 0` in your local VS Code **User** settings (not Remote or workspace), then reload. Or set `CC_PATCH_CONTEXT_ICON=force`.
* **Context icon missing on an older build:**
  * The first time may take two reloads (see the first-run note above).
  * Check that `CC_PATCH_CONTEXT_ICON` and `CC_WORKAROUNDS` are not `0`.
  * If `--status` says "guard not recognized", that build needs a new anchor; check this repo for an update.
* **The context icon shows a much higher percentage than expected:** it measures progress toward your auto-compact point, not the raw window. See [What the gauge measures](#2026-12-08-update-extension-21339-setting). `/autocompact` changes the point.
* **New chats start in Manual instead of Auto with the VS Code wrapper:** extension 2.1.339 does this when a wrapper is set and no "last used" mode is saved. Switch to Auto once and later chats keep it, or use the hook route instead of the wrapper. The launcher does not change permission modes.
* **Open chats restarted when I changed `claudeCode.claudeProcessWrapper`:** expected. The extension relaunches open chats through the new value.
* **The wrapper setting has no effect:** extension 2.1.339 reads `claudeCode.claudeProcessWrapper` only from User or Remote settings. Move it out of `.code-workspace` / folder settings.
* **Two copy icons on assistant replies:** the extension's webview is still running an older copy block (pre-0.6.0). Run the launcher or the hook once, then reload the window. If you set `CC_MD_COPY_ASSISTANT=always`, two icons are intended.
* **Background sessions, scheduled tasks, or Claude Desktop sessions misbehave after setting the CLI's `processWrapper`:** use the 0.6.0 launcher with `--launcher` (`"/path/to/claudemax --launcher"`), or remove the setting. See [Upgrading to 0.6.0](#upgrading-to-060).
* **`could not find the real 'claude' binary`:** set `CLAUDE_REAL_BIN` to its full path. Use `which claude` on Linux/macOS or `where claude` on Windows.
* **Nothing changes in a plain terminal chat:** expected. The interactive TUI already shows summaries and the context icon.
* **Summaries are short:** summary length tracks the reasoning effort level. Try a higher `CLAUDE_CODE_EFFORT_LEVEL`, such as `xhigh`, or enable auto mode with `CLAUDE_CODE_ENABLE_AUTO_MODE=1`. Higher effort uses more tokens.
* **To verify the thinking root cause:** run [`fixes/thinking-summaries/test-thinking-display.sh`](fixes/thinking-summaries/test-thinking-display.sh). It performs a live A/B test and uses a small number of tokens.

## Files

| File | Workaround | Description |
| --- | --- | --- |
| [`launcher/claudemax`](launcher/claudemax) | all | Unified launcher (Linux/macOS): wrapper, `--launcher`, `--reconcile`, and `--status` modes. Env-toggled. |
| [`launcher/claudemax.win.js`](launcher/claudemax.win.js) | all | Windows source for `claudemax.exe` (same behavior). |
| [`launcher/README.md`](launcher/README.md) | all | Modes, wiring routes, the toggle table, the CLI `processWrapper`, the build command. |
| [`fixes/thinking-summaries/patch-extension.sh`](fixes/thinking-summaries/patch-extension.sh) | thinking | Option 2 `extension.js` patch (`--revert`, `--dry-run`). Unmaintained; unnecessary on 2.1.202+. |
| [`fixes/thinking-summaries/proxy.js`](fixes/thinking-summaries/proxy.js) | thinking | Option 3 localhost proxy. Advanced, untested, unmaintained. |
| [`fixes/thinking-summaries/test-thinking-display.sh`](fixes/thinking-summaries/test-thinking-display.sh) | thinking | Live A/B test showing that the flag is the relevant lever. |
| [`fixes/context-icon/fix-context-icon.py`](fixes/context-icon/fix-context-icon.py) | context icon | Standalone webview patcher with `--force` and `--revert`. |
| [`fixes/markdown-copy-export/add-md-copy.py`](fixes/markdown-copy-export/add-md-copy.py) | markdown copy | Standalone webview patcher (sentinel block, in-place update, `--assistant=always`, reverse-transform `--revert`). |
| [`fixes/markdown-copy-export/cc-export.py`](fixes/markdown-copy-export/cc-export.py) | markdown copy | Standalone session exporter (Markdown or plain text). |
| [`fixes/markdown-copy-export/webview-inject.js`](fixes/markdown-copy-export/webview-inject.js) | markdown copy | Single source of the appended copy-controls IIFE. |
| [`tools/gen-embeds`](tools/gen-embeds) | markdown copy | Generates the embedded payload into both launchers and the patcher; `--check` drift gate. |
| [`TECHNICAL.md`](TECHNICAL.md) | all | Root-cause analysis, the native-detection model, process-wrapper mechanisms, the reconcile model, and design notes. |

## Releases

The prebuilt Windows `claudemax.exe` is published on the [Releases](../../releases) page with the bash `claudemax` and a `SHA256SUMS.txt`, rather than committed to the repo. It is large and reproducible from the `claudemax.win.js` source. Linux and macOS users can also run the bash script straight from the repo.

## Building the .exe

The Windows launcher is built from its `*.win.js` source into a standalone `.exe` with [vercel/pkg](https://github.com/vercel/pkg). Node.js is required.

```sh
npm i -g pkg
pkg launcher/claudemax.win.js --targets node18-win-x64 --output claudemax.exe
```

## Compatibility

Originally confirmed on Opus 4.7 and Opus 4.8 with VS Code extension builds `2.1.169` through `2.1.172` (native-binary CLI), via the `claudeCode.claudeProcessWrapper` setting, on Windows 11 and Ubuntu 24.04. Later checks are dated in each bullet below; the most recent is 0.6.0 on `2.1.339` (2026-12-08).

* **Thinking fix:** earlier builds (`2.1.165` / `2.1.167`) signaled thinking with `--thinking adaptive`; `2.1.169` and later use `--max-thinking-tokens` on the VS Code path. The launcher keys off either, plus `-p`/`--print` for headless. **2026-07-07:** extension `2.1.202`+ maps `showThinkingSummaries` into the launch flags itself. On `claude-opus-4-8`, a server-side experiment can blank summaries regardless of the flag; see the [2026-07-07 update](#2026-07-07-update-opus-48-and-the-experiment-header). **2026-12-08:** 0.6.0 respects an explicit `showThinkingSummaries: false`. Verified on 2.1.339 that it never doubles the extension's own flag, on Linux (Remote-SSH) and Windows 11.
* **Context-icon fix:** the `>50% used` gate has been observed with different minified names: `Z/U` in `2.1.108` and `2.1.131`, `t/c` in `2.1.170`, `2.1.172` and `2.1.195`, `J/U` in `2.1.261`, and `t/r` in `2.1.326`. **2026-11-16:** `2.1.326` changed the guard's ending from `}` to `;`. **2026-12-08:** `2.1.339` replaced the hard-coded gate with `claudeCode.contextUsageThreshold`. 0.6.0 classifies each bundle by its code, verified on the real `2.1.263`, `2.1.300`, `2.1.327` (hard-coded) and `2.1.339` (native) bundles. Both launchers produce byte-identical results on a copy of the real 2.1.339 bundle.
* **Markdown copy/export fix:** the copy controls are appended to the webview bundle and re-applied each pass. They are anchored on stable structural markers and fail safe if the bundle shape changes. **2026-12-08:** payload rev 2 defers to the native copy button, verified present on `2.1.300`, `2.1.327`, and `2.1.339`.
* **Process wrappers:** **2026-12-08:** the VS Code wrapper on `2.1.339` reads only User/Remote settings (verified on Linux and Windows). The CLI's `processWrapper` passes exact versioned binaries and is ignored on Windows. 0.6.0 runs those launches, and Desktop's SSH `ccd-cli` copy, as the exact pinned version.

Behavior may change in future Claude Code releases.
