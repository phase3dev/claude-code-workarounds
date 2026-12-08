# Technical details

Full root-cause analysis and design notes behind the workarounds in the [README](README.md).

* [2026-12-08: native fixes and the native-first launcher](#2026-12-08-native-fixes-and-the-native-first-launcher)
* [Workaround 1: empty thinking summaries](#workaround-1-empty-thinking-summaries)
  * [2026-07-07 update: server-side experiment blanks Opus 4.8 summaries](#2026-07-07-update-server-side-experiment-blanks-opus-48-summaries)
* [Workaround 2: missing context-usage icon](#workaround-2-missing-context-usage-icon)

All three fixes (thinking summaries, the context-usage icon, and markdown copy) live in one launcher per platform: `launcher/claudemax` and `launcher/claudemax.win.js`. Each fix is switchable by an environment variable (see [`launcher/README.md`](launcher/README.md) for the toggle table). The node launcher compiles to a single `claudemax.exe` with `pkg`. The standalone per-fix tools under `fixes/` cover the paths that don't use the launcher.

---

# 2026-12-08: native fixes and the native-first launcher

VS Code extension `2.1.339` (December 2026) ships native versions of most of what this repo restores. Launcher 0.6.0 detects them and steps aside. Everything below was read from the installed bundles and binaries: the pristine webview was confirmed byte-identical to the cached VSIX. Readable minified source came from CLI `2.1.285` and Desktop's `ccd-cli` `2.1.335`, since the VS Code-bundled `2.1.339` CLI is bytecode-compiled.

## What Claude Code now does natively

| Fix | Native mechanism (2.1.339) | What the launcher does |
| --- | --- | --- |
| Thinking summaries | `extension.js` computes `display: (showThinkingSummaries ?? false) ? "summarized" : undefined` and appends `--thinking-display=<display>` only when it is set. The mapping exists since about 2.1.202. With the setting unset or `false`, no flag is passed. | Adds the flag only when a real run lacks it and the effective `showThinkingSummaries` is not explicitly `false`. |
| Context icon | New VS Code setting `claudeCode.contextUsageThreshold` (application scope, default `50`). The webview reads `config.contextUsageThreshold ?? 50`, and the gauge component is `function yut({usedTokens:e,contextWindow:t,threshold:n,...}){let i=t>0?Math.min(e/t*100,100):0;if(t===0\|\|i<=n)return null;...}`. | Leaves it alone (`auto`). `force` rewrites the guard to `if(i<0)return null`. |
| Copy / export | "Copy response" / "Copy message" in the reply's action row (`[data-message-actions]`, class `copyResponseButton_*`, `aria-label` "Copy response to clipboard"), since about 2.1.300. It copies the reply's text blocks joined by blank lines, which is the model's raw Markdown without thinking or tool blocks. "Export session" (2.1.339, also `/export`) copies or saves **plain text**. | Keeps user-message copy and the Markdown conversation copy. Skips its own assistant control where the native button is present (`CC_MD_COPY_ASSISTANT=auto`). |

The gauge's denominator is `zLe(usageData, compactPoint) = min(contextWindow - min(maxOutputTokens, K8) - FLe, compactPoint.threshold)`. So the icon measures progress toward **auto-compaction**; its tooltip reads "...% of context remaining until auto-compact". With an auto-compact point below the window, the percentage runs well ahead of the share of the raw window. `/autocompact` changes it.

## Process-wrapper mechanisms (three, all different)

| | VS Code `claudeCode.claudeProcessWrapper` | CLI `processWrapper` / `CLAUDE_CODE_PROCESS_WRAPPER` | Claude Desktop (SSH) |
| --- | --- | --- | --- |
| Wraps | sidebar and editor-tab sessions (not the terminal) | background service, its terminal hosts and sessions, warm spares, scheduled tasks, plugin tests, tool-host helper, teammates, remote-control sessions | its `ccd-cli` copy uses the CLI mechanism; the Go SSH server references `processWrapper` as a "managed launcher" (exact semantics unverified) |
| Invocation | `wrapper <ext>/resources/native-binary/claude[.exe] <args>`, with the binary omitted if there is none | `<argv prefix...> <target> [<target prefix args>] <args>` | n/a |
| Value | a path | an argv list (whitespace with `"..."` quoting, or a JSON array). Unquoted shell metacharacters are rejected. The first element must be an absolute executable file and may not be claude itself. | n/a |
| Read from | `inspect().globalValue` only: User or Remote settings; workspace and folder values are ignored. `scope: machine`. | env var, then managed, `--settings`/SDK, user settings; project and local are ignored | n/a |
| Windows | honored | **ignored** (`platformIgnored`) | n/a |

How the CLI picks the target (2.1.285 source; identical in 2.1.335):

```js
function Qat(){ if(!Cd())return!1; return process.execPath.startsWith(versionsDir()+sep) } // inside managed versions/?
function DTe(r={}){
  if(!r.pinToCurrentBinary && Qat()) return {cmd:"~/.local/bin/claude", prefixArgs:[]}  // stable symlink
  if(Cd()) return {cmd:process.execPath, prefixArgs:[]}                                 // the exact file
  return {cmd:process.execPath, prefixArgs:[process.argv[1]]}                            // node + cli.js
}
function Ez(r){ let w=wrapperArgv(); if(!w.length || r.cmd===w[0]) return r;
  return {cmd:w[0], prefixArgs:[...w.slice(1), r.cmd, ...r.prefixArgs]} }               // prepend the wrapper
```

The background service starts through the unpinned `DTe()`, which for a managed install is the stable symlink. Almost everything it launches uses `pinToCurrentBinary`, the exact versioned file. Desktop's `ccd-cli` copy is not under `versions/`, so it always names its own file.

The CLI's fast paths dispatch on the first argument (`if(t[0]==="--bg-pty-host")`). The launcher contract asks the launcher to `exec` (#1) and to pass `CLAUDE_CODE_PROCESS_WRAPPER` through in the environment (#3).

Launchers before 0.6.0 recognized the real binary only by a `/claude` basename. A versioned path (`.../versions/2.1.285`) or a `ccd-cli` path (`.../ccd-cli/2.1.335-<hash>`) was therefore forwarded as a positional argument to an autodetected `claude`:

* the fast path missed, so the background terminal host failed;
* Desktop's helpers ran the wrong CLI version.

0.6.0 recognizes the target by what it is (an absolute path to an executable file). It adds `--launcher` for the CLI setting, which execs the target verbatim with no injection and no reconcile, and ignores `CLAUDE_REAL_BIN`. Internal entrypoints (`--bg-pty-host`, `--bg-spare`, `--daemon-worker`, `--attach-serve`, `--chrome-native-host`, `--preload`, `daemon`) and anything after `--` pass through untouched. The launcher refuses itself as a target, and a nesting fuse (`CCWA_HOPS`) stops loops.

## Side effects of the VS Code process wrapper (2.1.339 `extension.js`)

While `claudeCode.claudeProcessWrapper` is set, the extension:

* does not register its integrated-terminal tool;
* refuses to delete sessions;
* skips `onProcessSpawned` process tracking;
* stops following `CLAUDE_CONFIG_DIR` changes;
* lists programmatic sessions;
* hides the auto-mode setup offer (`canOpenAutoModeSetup` requires `viaProcessWrapper === false`).

New chats take their permission mode from `claudeCode.initialPermissionMode`, or else from the saved "last used" mode. The "last used" mode is saved only when you switch modes by hand.

* With **nothing saved and a wrapper set**, the extension launches with `--permission-mode=default` (Manual) rather than leaving the CLI to apply `permissions.defaultMode`. Without a wrapper it passes nothing, so `defaultMode` applies.
* The one-time reset `clearPersistedPermissionModeForAutoDefaultOnce` also returns early while a wrapper is set.
* The extension logs each launch's mode (`grep -r 'Spawning Claude with SDK query function' ~/.vscode-server/data/logs`).

Switching a chat to Auto once saves it, and later wrapped chats start in Auto. The launcher has no permission handling and never will.

Changing the setting relaunches open chats through the new value.

## How the launcher decides

* **Thinking:** flag absent + real-run marker + not disabled + not transparent + no `--` + effective `showThinkingSummaries !== false` → add `--thinking-display summarized`. The effective value follows Claude Code's precedence (managed > local > project > user) and `--setting-sources`. `force` drops the setting check and also replaces a different value.
* **Context icon:** each clean bundle is classified.
  * `native`: a `threshold`-prop component whose guard compares against that prop.
  * `legacy`: exactly one hard-coded `>=50` guard pair.
  * `both`, `ambiguous`, `native-unverified` (reads `contextUsageThreshold`, but the component shape is new), `unknown` (indicator present, no known guard), or `absent` (no indicator).

  `auto` patches only `legacy`. `force` also patches `native` (and both guards in `both`). Nothing else is ever patched. `unknown`, `absent`, and `ambiguous` warn once per bundle, and `native-unverified` warns only under `force`.
* **Markdown copy:** the payload decides at runtime, per bubble, whether a native copy control is present.

## Launcher modes and discovery

* `--reconcile [path...]` runs the bundle reconcile without launching. It is meant for a `SessionStart` hook and never writes to stdout, which would become model context. A live run confirmed the hook fires with empty output.
* Hooks do not get `CLAUDE_CODE_EXECPATH`: the CLI exports it to its Bash tool's environment, not to hooks. So the hook route finds extensions by scanning `~/.vscode*/extensions`, `$VSCODE_EXTENSIONS`, and any paths given as arguments (an extensions folder, an extension, its webview, or a binary inside it).
* `--status [path...]` is the read-only report.
* A stamp per webview dir skips the whole pass when nothing changed. The key is the checksums of `index.js` and `index.css`, the toggles, and the launcher's own checksum or version. Warnings therefore print once per bundle, and an extension reinstall (new bytes) is picked up immediately.

---

# Workaround 1: empty thinking summaries

Request-level mechanics, the live A/B confirmation, and the proxy design for the empty-thinking-summaries fix on Opus 4.7 / 4.8.

## TL;DR

The Messages API `thinking.display` field decides whether summarized thinking is returned. On Opus 4.7 / 4.8 it defaults to `"omitted"`, so unless the request explicitly carries `thinking: {type: "adaptive", display: "summarized"}`, the thinking block streams back with an empty `thinking` string. The setting meant to opt you in, `showThinkingSummaries`, is honored only in interactive (TUI) mode, and the VS Code extension and headless `-p`/SDK drive the CLI non-interactively, so the setting is silently skipped on exactly the surfaces people complain about. The `--thinking-display summarized` CLI flag is not interactivity-gated, so forcing it (or the equivalent wire field) fixes the problem.

There is no raw/full thinking mode: the only valid `display` values are `"summarized"` and `"omitted"`.

> **2026-07-07:** a second, unrelated mechanism now exists that blanks Opus 4.8
> summaries **even when the request carries `display: "summarized"`** - a
> server-side experiment keyed on an `x-cc-atis` request header. The flag below
> remains necessary-and-sufficient everywhere else, but cannot override that
> experiment. See [the 2026-07-07 update](#2026-07-07-update-server-side-experiment-blanks-opus-48-summaries).

## Root cause (from the installed CLI)

> **Historical note (added 2026-07-07):** the analysis in this section
> describes builds up to `2.1.201`. As of extension `2.1.202` the extension
> maps `showThinkingSummaries` into `--thinking-display` itself (the string
> `"summarized"` now appears in `extension.js`), closing the client-side gap
> below upstream. Kept for reference and for older builds; the launcher's
> no-double-inject guard makes it a harmless no-op on fixed builds.

The request builder inside the CLI picks `display` like this (function names from a native-installer 2.1.x binary; logic is the same across install types):

```js
function p6(){ return !isInteractive }                    // p6() === "NOT interactive"
function EK8(){ return settings.showThinkingSummaries ?? false }

// request builder:
if (thinkingDisplay === "summarized" || thinkingDisplay === "omitted")
    pz.display = thinkingDisplay;            // <- the --thinking-display flag (ungated)
else if (!p6() && EK8())                     // <- (isInteractive && showThinkingSummaries)
    pz.display = "summarized";
// else: pz.display stays undefined -> server defaults to "omitted"
```

Two ways to set `display`:

1. The `--thinking-display` flag, always honored regardless of interactivity.
2. The `showThinkingSummaries` setting, honored only when `isInteractive`.

The VS Code extension launches the CLI with `--input-format stream-json` (i.e. non-interactive), so path #2 never fires. That leaves path #1, the flag, as the only lever. But the extension builds the thinking args like this:

```js
// extension.js, simplified (the array variable is minified; it is `q` in 2.1.16x,
// `B` in 2.0.x, and so on):
let q = ["--output-format","stream-json","--verbose","--input-format","stream-json"];
// adaptive thinking mode:        q.push("--thinking", "adaptive");
// budget thinking mode (2.1.16x): q.push("--max-thinking-tokens", l.budgetTokens.toString());
if (l.type !== "disabled" && l.display) q.push("--thinking-display", l.display);
```

`l.display` is only ever set if some upstream layer already set it, and nothing maps `showThinkingSummaries` onto it. The literal string `"summarized"` occurs 0 times in `extension.js`; `showThinkingSummaries` appears only in the settings *schema*, never in the request path. So `l.display` is always undefined, `--thinking-display` is never passed, the binary is non-interactive so the setting gate is also skipped, `display` stays undefined, the server defaults to `"omitted"`, and you get empty thinking even with `showThinkingSummaries: true`.

Two extension-side details changed in the 2.1.16x line and matter for the launcher (Option 1):

1. **Thinking signal.** The VS Code path now emits `--max-thinking-tokens <budgetTokens>` for its (default) budget thinking mode, not `--thinking adaptive`; `--thinking adaptive` is only emitted for the explicit adaptive mode. A launcher that triggers solely on `--thinking adaptive`/`-p` therefore never fires from the extension, which is why the previous launcher version stopped working when the extension updated.
2. **Process-wrapper calling convention.** When the `claudeCode.claudeProcessWrapper` setting is set, `resolveClaudeBinary()` returns `{pathToClaudeCodeExecutable: <wrapper>, executableArgs: [<realBinary>]}` (or `[<node>, <cli.js>]` when a bundled `cli.js` is used instead of a native binary). So the wrapper is invoked as `<wrapper> <realBinary> <args...>`, with the real CLI as a leading argument. The launcher detects and consumes that leading path; otherwise it would be forwarded to the real CLI as a stray positional.

## Behavior matrix

| Surface | `showThinkingSummaries: true` | `--thinking-display summarized` |
|---|:--:|:--:|
| Interactive terminal (TUI) | Works (`isInteractive` true) | Works |
| `claude -p` / headless / SDK | Ignored (`isInteractive` false) | Works |
| VS Code extension | Ignored (non-interactive, never mapped) | Works (extension just never sends it) |

This is why the interactive terminal was never broken and needs no fix, while the extension and headless paths show empty thinking. Note that on the VS Code path the current extension marks a real run with `--max-thinking-tokens`, not `--thinking adaptive`; the launcher keys off either.

## Confirmation (live A/B, headless)

Same prompt, run twice through a logged-in account on Opus 4.8 with `claude -p ... --output-format stream-json --verbose`:

| Run | thinking block |
|---|---|
| `--thinking-display summarized` | populated (hundreds of chars) |
| no flag, `showThinkingSummaries: true` | empty (0 chars) |

This proves three things: (1) `display: "summarized"` works end-to-end on 4.8, the server honors it; (2) the setting is ignored in non-interactive mode; (3) the flag is the lever. Reproduce it yourself with [`test-thinking-display.sh`](fixes/thinking-summaries/test-thinking-display.sh) (sends two small live requests; uses a few tokens).

VS Code UI was confirmed separately: after applying the Option 2 patch and reloading the window, thinking summaries render in the conversation on Opus 4.8. The fix has also been observed to survive an extension auto-update where `patch-extension.sh` had patched multiple installed versions.

## How each workaround applies the lever

### Option 1: launcher

Claude Code places one of these markers on the command line for real agent runs: `--max-thinking-tokens N` (the current VS Code extension's budget mode), `--thinking adaptive`/`enabled` (SDK and older extensions), or `-p`/`--print` (headless). The launcher inspects the args and, when it detects a real run via any of those markers, appends `--thinking-display summarized` before `exec`'ing the real `claude`.

Since 0.6.0 it also skips the injection in these cases (see [How the launcher decides](#how-the-launcher-decides)):

* the effective `showThinkingSummaries` is explicitly `false`;
* the launch is an internal entrypoint or `--launcher` mode;
* the arguments contain `--`. It also strips a leading real-binary path when the official extension passes one (the process-wrapper convention above), handling both a single native-binary path and a `node` + `cli.js` pair. Because it lives *outside* the app:

- it survives extension/CLI updates (nothing in Claude's install is modified);
- one wrapper covers both the VS Code extension and headless `-p`/SDK;
- the injection is guarded so it only fires on real runs (never on `mcp`, `config`, `--version`, etc.), never when thinking is explicitly `disabled`, and never twice (so it coexists with a patched or updated extension);
- `CC_THINKING_DISPLAY=omitted` flips it off without editing anything, and `CC_THINKING_DISPLAY=force` restores the unconditional behavior.

The launcher intentionally sets no environment of its own by default; it only adds the flag. Effort level, timeouts, and alternate-backend routing are available as commented, opt-in customizations in the script.

### Option 2: extension.js patch

> **Unmaintained.** Documented for reference. VS Code only, and must be re-applied after every extension update; the launcher (Option 1) is the supported fix.

A one-line change so the non-interactive spawn always forwards the flag:

```js
// from:
if(l.type!=="disabled"&&l.display)B.push("--thinking-display",l.display)
// to:
if(l.type!=="disabled")B.push("--thinking-display",l.display||"summarized")
```

The array variable (`B` here) is minified and renames between builds (`q` in 2.1.16x), so `patch-extension.sh` matches it with a capture group rather than a fixed literal and preserves whatever name the build uses. A hand edit should keep the surrounding build's variable name.

[`patch-extension.sh`](fixes/thinking-summaries/patch-extension.sh) applies this idempotently across all installed Claude Code extensions (backing up each first), with `--revert` and `--dry-run`. It must be re-applied after every extension update (the install folder is replaced on upgrade), and it only fixes VS Code; headless/SDK still need Option 1.

Toggle idea (untested): changing the line to `l.display || (process.env.CC_THINKING_DISPLAY || "summarized")` would let a `CC_THINKING_DISPLAY=omitted` env var (e.g. in VS Code `settings.json`) hide thinking while unset/`summarized` shows it, a way to honor an on/off switch without a code change each time. Not tested.

### Option 3: local proxy (design)

> **Unmaintained and untested.** A design and a working starting point, not a turnkey fix; it sits in the path of your live auth token. The launcher (Option 1) is the supported fix.
>
> **2026-07-07:** on current builds, overriding `ANTHROPIC_BASE_URL` makes the CLI build a *different* request (it detects a non-first-party base URL), so this proxy is no longer a byte-faithful passthrough - see the [replication warning](#replication-warning-base-url-proxies-change-the-request).

The most thorough fix: a small localhost forward proxy that injects the field at the wire level, so it is surface-agnostic (VS Code + CLI + SDK), needs no install edits, and survives updates. It works because every Claude Code surface resolves the API host as:

```
... ?? process.env.ANTHROPIC_BASE_URL ?? "https://api.anthropic.com"
```

Point `ANTHROPIC_BASE_URL` at the proxy and every request flows through it.

What the proxy does ([`proxy.js`](fixes/thinking-summaries/proxy.js)):

1. Accept requests on `http://127.0.0.1:<port>`.
2. For `POST /v1/messages`, parse the JSON body; if `body.thinking.type` is `"adaptive"` or `"enabled"` and `body.thinking.display` is unset, set it to the configured value (default `"summarized"`, or `"omitted"` to hide).
3. Forward everything else to `https://api.anthropic.com` unchanged: headers (incl. `x-api-key` / `Authorization: Bearer`, `anthropic-version`, `anthropic-beta`), query string, and the streaming SSE response body.
4. Stream the response straight back (no buffering, so `--output-format stream-json` and the UI keep working).

This doubles as the toggle: the injected value is read from `CC_THINKING_DISPLAY`, so flipping between `summarized` and `omitted` is just a restart with a different env var.

Security / trust notes (important):

- The proxy sees your live auth token. Keep it bound to 127.0.0.1 only, never `0.0.0.0`. Don't log headers/bodies except when actively debugging, and never to a shared path.
- Simplest TLS model: terminate plain HTTP locally and let the proxy make the upstream TLS call to api.anthropic.com (client to `http://127.0.0.1`, then on to the https upstream). Confirm your build accepts an `http://` localhost base URL; some builds may force https, in which case add a self-signed cert + `NODE_EXTRA_CA_CERTS`, or use a tool like `mitmproxy` with an addon that does the same body rewrite.
- Fully reversible: unset `ANTHROPIC_BASE_URL` to talk to Anthropic directly again.

Status: provided as a working starting point but not extensively tested, so validate the localhost-base-URL behavior before relying on it.

## Notes

- Summary length tracks effort. The detail/length of the summaries corresponds to the reasoning effort level, and at high effort (e.g. `CLAUDE_CODE_EFFORT_LEVEL=xhigh`) the summaries are long and read almost like full reasoning. Higher effort uses more tokens.
- Why hooks / plugins / MCP can't do this. None of them can modify the `/v1/messages` request body or the thinking config; they operate on tool/lifecycle events only, and the request is built inside the CLI. The only levers are: the `--thinking-display` flag, the (interactive-only) setting, an `extension.js`/binary patch, or a wire-level proxy.

## Compatibility

Confirmed on Opus 4.7 / 4.8 with VS Code extension `2.1.169` (native-binary CLI), via the `claudeCode.claudeProcessWrapper` setting, on Windows 11 and Ubuntu 24.04; earlier confirmations were on `2.1.165` / `2.1.167` (which signaled thinking with `--thinking adaptive`). The CLI flag and the request field are stable levers, but the exact minified strings used by [`patch-extension.sh`](fixes/thinking-summaries/patch-extension.sh) (Option 2) can change between extension releases (e.g. the array variable `B` -> `q`); the script matches the variable generically and, if the surrounding pattern isn't found, skips and tells you to inspect manually. Options 1 and 3 don't depend on internal strings.

**2026-07-07:** on `claude-opus-4-8` only, a server-side experiment can blank summaries regardless of the flag; see the next section. The flag remains correct and sufficient for other models and for installs not carrying the assignment.

## 2026-07-07 update: server-side experiment blanks Opus 4.8 summaries

A second, independent mechanism, discovered 2026-07-07 (times below are HST,
UTC-10). It is unrelated to the client-side `display` gap above: here the
request provably carries `display: "summarized"` and the server withholds the
summary text anyway - on exactly one model.

### Symptom and timeline

* Same machine, same account, same CLI binary (`2.1.202` native): sessions
  through 19:12 returned multi-thousand-character summaries on Opus 4.8;
  the next session at 19:58 and everything after returned `thinking` strings of
  length 0 with valid signatures. No client component changed in between
  (`2.1.203`/`2.1.204` behave identically; version-chasing was a red herring).
* Claude Code's feature-flag client (a remote-eval gating client refreshed at
  session start and on a 6-hour timer) cached a new experiment assignment in
  `~/.claude.json` at **19:12:18** - the exact break boundary:

  ```json
  "experimentKey": "claude_code_attic_parcel_experiment",
  "atis": "attic-parcel-meridian"
  ```

### Mechanism (from the 2.1.204 native binary)

The cached value is read back and attached as a request header on every
first-party API call, in the CLI's shared fetch wrapper (all surfaces):

```js
Yvi = "x-cc-atis"
function Xvi(){ let e = cL()?.atis; return typeof e === "string" && e.length > 0 ? e : void 0 }
// fetch wrapper, first-party path:
if (o) { let m = Xvi(); if (m !== void 0) a.set(Yvi, m) }
// cL() reads clientDataCacheSlots / clientDataCache from ~/.claude.json
```

With `x-cc-atis: attic-parcel-meridian` present, the API returns Opus 4.8
thinking blocks with a valid `signature` and an empty `thinking` string. The
reasoning still runs and still consumes tokens; only the text is withheld.

### Evidence (single-variable A/B, one binary `2.1.204`, one account, minutes apart)

Request body in every run below carried `thinking: {type: "adaptive", display: "summarized"}`
(wire-observed through a local forwarder that logged only the body's `model` +
`thinking` fields and response thinking lengths - never headers):

| Run | `x-cc-atis` on the wire | Opus 4.8 `thinking` length |
| --- | --- | --- |
| Direct, assignment cached | yes | **0** (sig present; repeated: sig 512/540/564/836) |
| Identical request, header stripped in flight | no | **226** |
| Assignment purged from config + `DISABLE_GROWTHBOOK=1`, direct-shape request | no (verified) | **65** |
| `DISABLE_GROWTHBOOK=1` alone (cache not purged) | yes | **0** |

Model scope, same flags, same account, direct path: Opus 4.7 -> 179 chars,
Sonnet 5 -> 253, Haiku 4.5 -> 528, Fable 5 -> populated (VS Code path), Opus
4.8 -> 0. All Opus 4.8 alias spellings (`opus`, `[1m]` variants) behave the
same. Transport was ruled out (HTTP/1.1 and HTTP/2 upstream legs, and
`accept-encoding` forwarded verbatim, all behave the same once the header is
controlled for).

### Why no launch flag or env var can override it

* The flag path is intact: `--thinking-display summarized` still lands in the
  request (`display` is wire-confirmed present). The server ignores it while
  the header is present, so argument injection - this repo's Option 1 - cannot help.
* On first-party auth the CLI hard-forces `thinking.type: "adaptive"` for
  Opus 4.8 (capability-gated; the only override hook is a server-rejection
  retry), and the `ANTHROPIC_*_SUPPORTED_CAPABILITIES` override envs are
  disabled on first-party. There is no request shape the client can be
  configured into that avoids the behavior.
* `DISABLE_GROWTHBOOK=1` never blocks the header attach (the cached value is
  still read and sent; measured above) - and as of **2026-07-08 it does not stop
  re-enrollment either**: the assignment arrives via the CLI's startup bootstrap
  fetch, which ignores that variable (purge + `DISABLE_GROWTHBOOK=1` was
  re-enrolled ~1s after launch; the re-fetched slot carries a new
  `convolute_arcades` payload field). Only
  `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` blocks the fetch (measured:
  purge + that switch -> no re-enrollment, populated summaries).

### Replication warning: base-URL proxies change the request

`ANTHROPIC_BASE_URL` pointing anywhere but `api.anthropic.com` flips an
internal "first-party base URL" check, and the CLI then builds a *different*
request: different system-prompt sections, no `x-client-request-id`, **no
`x-cc-atis`**, and a separate feature-eval context that (currently) does not
carry the assignment. A naive forwarding proxy therefore appears to "fix" Opus
4.8 without doing anything - the client simply stopped sending the trigger. Set
`_CLAUDE_CODE_ASSUME_FIRST_PARTY_BASE_URL=1` if you need the CLI to build the
real first-party request shape through a local forwarder. (This also means
Option 3 below is not the byte-faithful passthrough its design assumed on
current builds.)

### Mitigation

See the [README's 2026-07-07 update](README.md#2026-07-07-update-opus-48-and-the-experiment-header)
for the verified two-step mitigation (purge the cached assignment, then launch
with `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` - the 2026-07-08 correction;
`DISABLE_GROWTHBOOK` no longer prevents re-enrollment) and its caveats. The
launcher can apply both steps on every launch via the opt-in `CC_ATIS_OPTOUT=1`
toggle (off by default; same
idempotent / one-time-backup / atomic-write / best-effort safety model as the
bundle patches - the purge runs only when an assignment is actually cached, and
a failed parse or write leaves `~/.claude.json` untouched). Server-side
assignment can be widened, narrowed, or ended by Anthropic at any time without
a client update.

### Status

Undocumented: no CHANGELOG entry through `2.1.204`, no notice, no opt-in, no
documented opt-out; the documented `showThinkingSummaries` setting is silently
overridden while the assignment is active. Background:
<https://github.com/anthropics/claude-code/issues/63358>. Dedicated upstream
issue: <https://github.com/anthropics/claude-code/issues/75607>.

---

# Workaround 2: missing context-usage icon

## TL;DR

From about `2.1.165` to `2.1.338`, the context-usage indicator in the VS Code chat input was gated to render only after more than 50% of the context window had been used. With the 1M context window that is about 500,000 tokens, so it was effectively never shown. Those builds had no environment variable or setting for the threshold, so the fix was a one-character-class edit to the extension's webview bundle, re-applied on each launch so it survives updates.

**2.1.339** turned the threshold into the setting `claudeCode.contextUsageThreshold` (default `50`; set it to `0`). The launcher now patches only builds that still have the hard-coded guard. See [What Claude Code now does natively](#what-claude-code-now-does-natively).

## Root cause (from the webview bundle)

The indicator is a React component in the extension's `webview/index.js`. The bundle is minified, so the component name `FJe` and its helpers (`OJe`, `BIt`, `b0e`, ...) are minifier-assigned and change between builds. Deobfuscated:

```js
function FJe({usedTokens:e, contextWindow:t, onCompact:i, buttonClassName:n}) {
  let a = t > 0 ? Math.min(e / t * 100, 100) : 0,  // a = % used
      l = b0e !== null ? b0e : a,                  // l = % used (b0e is a debug override, normally null)
      c = 100 - l;                                 // c = % REMAINING
  if (b0e === null) {
    if (t === 0) return null;        // no session / no window yet -> hide
    if (c >= 50) return null;        // <-- the gate: hide while >=50% remains
  }
  // ... renders the pie button + tooltip + popup ...
}
```

`c` is the percent of context *remaining*, so `c >= 50` hides the icon whenever at least half the window is free, i.e. it only appears once more than 50% is used. With a 1M window that is 500k tokens. The same guard shape is present in the locally inspected `2.1.131` (`Z/U`), `2.1.170` and `2.1.195` (`t/c`), and `2.1.261` (`J/U`) bundles, with different minified names. `2.1.326` (`t/r`) keeps it but ends the pair in `;` instead of `}` (see the fix below).

The `CLAUDE_CODE_DISABLE_1M_CONTEXT=1` env var that circulates in the issue threads only shrinks the window to 200k so 50% (100k) is reached sooner. It does not touch the threshold and forces giving up the 1M window, so it is not a real fix.

## The fix

```text
if(t===0)return null;if(c>=50)return null}   ->   if(c>=101)return null}/*ccwa-context-icon:t:c*/
if(t===0)return null;if(r>=50)return null;   ->   if(r>=101)return null;/*ccwa-context-icon:t:r*/   (2.1.326+)
```

`2.1.326` split the component (`$Ft` gates, `UBn` renders, and the popover moved to a shared tooltip component), so the guard pair became the gate's own early return and ends in `;` instead of `}`. The threshold is unchanged. The anchor captures the terminator and the patch keeps it, so undo restores the exact original bytes on either shape.

`c` is in `[0, 100]`, so `c >= 101` is never true and the gate never hides the icon. Removing `if (t === 0) return null` keeps the icon visible across window-reload gaps where the webview has not repopulated usage data yet; the tooltip can briefly read `0%` until the next usage event arrives. Using `>=101` (rather than deleting the line) is the smallest, most legible, greppable, reversible threshold change, while removing the adjacent startup guard addresses the reload case explicitly. The patch is anchored on the combined guard shape `if(<id>===0)return null;if(<id>>=50)return null` followed by `}` or `;`, not the exact minified names. The trailing `/*ccwa-context-icon:<first-var>:<remaining-var>*/` is an ownership marker that stores the matched names: the launcher's reconcile reverses only known patch fingerprints, so it can never corrupt unrelated upstream code; pre-existing legacy patched forms are normalized to pristine and re-applied on the next launch.

2.1.339's native component and the opt-in override (`CC_PATCH_CONTEXT_ICON=force`, or `fix-context-icon.py --force`):

```text
if(t===0||i<=n)return null   ->   if(i<0)return null/*ccwa-context-icon:native:t:i:n*/
```

`i` is the percent used, which is never negative, so the gauge always renders. The marker stores the window, percent, and threshold variable names, so undo restores the exact original guard.

There is no integrity or subresource check on the webview bundle (the only `sha256` references in `extension.js` belong to a bundled crypto library), so an edited `index.js` loads normally.

## Delivery: re-patch on each launch

Two routes run the same reconcile:

* **Process wrapper** (`claudeCode.claudeProcessWrapper`): the extension invokes it as `<wrapper> <REAL_CLAUDE...> <args...>` every time it spawns the CLI, including the first spawn after an auto-update.
* **`SessionStart` hook** (`claudemax --reconcile`): runs on every session start without wrapping the CLI, so the extension keeps its native features.

Either way the bundle self-heals across updates with no daemon or cron.

The launcher finds bundles three ways:

* **Precise:** walk up from the real `claude` path the extension hands it until a path component matches `anthropic.claude-code-*`, then `<root>/webview/index.js`.
* **Explicit:** paths given to `--reconcile` / `--status`. Each can be an extensions folder, an extension, its webview, or a binary inside it. This covers VS Code started with `--extensions-dir`.
* **Scan:** the user's `.vscode`, `.vscode-server`, and `.vscode-insiders` extension dirs, plus `$VSCODE_EXTENSIONS`. This covers terminal launches, standalone-CLI installs, and the hook route.

The edit is made safe:

* Idempotent: writes only when the recomputed bytes differ, and skips (rather than guesses) if the combined guard shape is absent because the extension changed.
* Ownership-marked: the edit carries a `/*ccwa-context-icon:<first-var>:<remaining-var>*/` marker; reconcile reverses only its own marked edit and never touches upstream code that merely resembles a patched value. Older `/*ccwa-context-icon*/` forms are treated as legacy fingerprints.
* Atomic: written to a temp file and moved into place only after it is verified non-empty and actually patched, so a failed or partial write cannot corrupt the bundle.
* Metadata-preserving via `cp -p` (portable; the GNU-only `chmod`/`chown --reference` is avoided so it also works on macOS/BSD). The node launcher writes with `fs.writeFileSync` + `fs.renameSync` and copies the original file mode onto the temp file first. On Windows the file inherits the parent directory's ACLs.
* Cached: a per-webview stamp (content checksums, toggles, and the launcher's checksum) skips the pass when nothing changed, so a warning prints once per bundle rather than on every launch.
* Fully guarded so it never blocks the launch (a read-only file, a renamed bundle, or a missing tool simply no-ops).

### Patch composition (per-file reconcile)

Every launch, for each webview file a bundle-patch feature targets, the launcher recomputes the file from scratch rather than restoring a backup:

1. **Clean base C** - apply every KNOWN feature's `undo` in REVERSE registration order. Each `undo` reverses only its own ownership-marked edit and is a no-op when that marker is absent, so C is the pristine bundle regardless of which of our patches were present, and `undo` never touches code we did not write.
2. **Desired D** - apply each ENABLED feature's `apply` to C in FORWARD order. For context-icon, what is applied depends on how C classifies (`legacy`, `native`, ...). A feature whose anchor is absent (the extension changed the string) no-ops with a one-line warning, printed once per bundle; it does not abort the file.
3. Write D only if it differs from the current bytes (idempotent). Multiple features on one file compose without cross-clobber; toggling one off removes exactly that feature on the next launch; an extension auto-update that reinstalls a fresh bundle is simply re-applied.

`CC_WORKAROUNDS=0` runs reconcile with every feature disabled, so D == C and the bundle returns to clean. `CC_RECONCILE=0` skips the whole pass (no reads/writes), leaving the bundle exactly as-is.

**Emergency snapshot.** The first time a file is rewritten, a one-time whole-file pristine snapshot `index.js.bak-cc-workarounds` (= C) is written for manual restore only; routine reconcile never reads it. Because it is a whole-file image, manually restoring it is NOT composition-safe (it can clobber another feature's patch); only routine reconcile / `undo` (marker-scoped reverse transforms) composes. The standalone `fix-context-icon.py` keeps its own separate `.bak-context-icon` backup.

Timing note: the wrapper patches `index.js` on disk when the CLI is spawned, which can be *after* the webview already loaded the old bundle. So the first time you enable it you may need two reloads (the spawn patches the file, then the webview loads the patched bundle). Later windows and post-update launches are already patched on disk.

**Append features and multiple files.** A feature is either an *in-place* edit
(context-icon: a marked swap deep in `index.js`) or an *append* (md-copy: a
sentinel-delimited block at end-of-file). Each append feature's `undo` is
marker-scoped block removal (it deletes exactly its own OPEN..CLOSE block and
keeps any bytes after CLOSE), so append features compose with in-place features
and with each other without overlap, regardless of registration order. The reconcile runs per
file with that file's own feature list: `index.js` carries `[context-icon,
md-copy]`; `index.css` carries `[md-copy]`. md-copy's block is byte-identical
across the bash launcher (quoted heredocs), the node launcher (JSON string
literals), and the standalone `add-md-copy.py` (base64): `"\n" + OPEN + "\n" +
PAYLOAD + "\n" + CLOSE + "\n"`, where `OPEN`/`CLOSE` are `/* cc-md-copy v1 */`
and `/* /cc-md-copy v1 */` and `PAYLOAD` is the source with trailing newlines
stripped. The payload's single source is `fixes/markdown-copy-export/webview-inject.{js,css}`;
`tools/gen-embeds` writes the embedded copies and `tools/gen-embeds --check`
fails the build on drift. The standalone `add-md-copy.py` keeps its own
`.bak-md-copy` emergency snapshot; its `--revert` is the same reverse transform
(not a backup restore), so removing md-copy never disturbs a co-applied
context-icon.

## How the icon works (context for future changes)

### Data source resets on reload

> In 2.1.339 the gauge's `contextWindow` prop is `contextGaugeFull = zLe(usageData, compactPoint)`, which is the smaller of the usable window and the auto-compact threshold (see [What Claude Code now does natively](#what-claude-code-now-does-natively)). The pre-2.1.339 wiring was:

`FJe` is fed from a live `usageData` store:

```js
React.createElement(FJe, {
  usedTokens:    e.usageData.value.totalTokens,
  contextWindow: e.usageData.value.contextWindow - e.usageData.value.maxOutputTokens - 13000,
  onCompact:     l,
  // ...
});
```

`usageData` initializes to all zeros and is only filled by usage events that arrive during an assistant turn. There is no seeding from `get_claude_state` on resume, so immediately after a window reload of a continued conversation, before any new turn, the store is still empty: the tooltip can read "0% used" until a usage event fills the store with the real totals. The patch removes the `t === 0` hide guard so this state still renders an icon instead of hiding it for the whole reload gap. `/context` does not use this store; it queries the CLI directly, so it always shows the true number.

The transient `0%` is deliberate: it is the same stale-data symptom the extension can already show, and it is less confusing than no icon at all after a reload.

### The glyph is a coarse 3-state gauge

```js
function BIt(e){ if(e<62.5) return 50; if(e<87) return 75; return 99 }  // e = % used
```

`BIt` maps percent-used to one of three bucket keys (`50`, `75`, `99`) that index arc-path lookup tables for the SVG. So the pie has only three visual states: below 62.5% used, 62.5 to 87%, and above 87%. It does not track 12% vs 30% vs 50%; it is a "getting full" warning light, which made sense when it was only shown past 50% used. The precise figure lives in the hover tooltip and the popup, and in `/context`. Making the pie a continuous gauge would require new SVG geometry, not a string patch, so it is out of scope.

### Click behavior

The pie button's `onClick` is `onCompact`: clicking the icon triggers compaction, not opening `/context`. Opening the detailed panel is the `/context` command. These are kept distinct.

## Compatibility

Originally confirmed on VS Code extension `2.1.169` (native-binary CLI) on Windows 11 and Ubuntu 24.04. The same guard shape has been observed with different minified names (`Z/U` in `2.1.131`, `t/c` in `2.1.170` and `2.1.195`, `J/U` in `2.1.261`). **2026-11-16:** `2.1.326` (`t/r`) ends the guard pair in `;` instead of `}`, which made older launchers skip the patch and the icon disappear again; the anchor now captures either ending and writes it back unchanged. Verified against the real `2.1.195`, `2.1.261` and `2.1.326` bundles. The patch keys off that shape, not the minified component name or exact variable names; if a future build changes the shape, the launcher safely no-ops (the icon goes missing again) until the anchor is updated. The standalone [`fix-context-icon.py`](fixes/context-icon/fix-context-icon.py) applies the same change directly and supports `--revert`.

**2026-12-08:** `2.1.339` replaced the hard-coded guard with the `claudeCode.contextUsageThreshold` setting. Classification was verified on the pristine `2.1.263`, `2.1.300` and `2.1.327` bundles (legacy) and `2.1.339` (native). Both launchers produce byte-identical results on a copy of the real `2.1.339` bundle in `auto` and `force`. `auto` after `force` restores the original bytes, and both results parse as ES modules.
