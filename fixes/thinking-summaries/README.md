# thinking-summaries

## What it fixes

Empty "Thinking" sections. On Opus 4.7 and later, the API returns thinking
summaries only when the request asks for them (`display: "summarized"`). Older
VS Code extension builds and headless `-p` / SDK runs did not ask, so the
section rendered empty even with `showThinkingSummaries` enabled.

**Current status (2026-12).** Extension 2.1.202+ passes
`--thinking-display summarized` itself when the Claude Code setting
`showThinkingSummaries` is `true`. On those builds, the setting is the fix. The
launcher fills the gap only where a real agent run carries no
`--thinking-display` flag: older extensions, headless or SDK runs, or the
setting left unset. It also respects an explicit `showThinkingSummaries: false`.
It never doubles the flag and edits no files.

> **2026-07-07 limitation:** on `claude-opus-4-8` only, a server-side
> experiment (an `x-cc-atis` request header sourced from a cached assignment in
> `~/.claude.json`) blanks summaries even when the request carries
> `display: "summarized"`. No flag can restore them there. Other models and
> installs without the assignment are unaffected. Diagnosis and mitigation
> (manual, or automated by the launcher's opt-in `CC_ATIS_OPTOUT=1`, off by
> default):
> [README 2026-07-07 update](../../README.md#2026-07-07-update-opus-48-and-the-experiment-header).
> Mechanism:
> [TECHNICAL.md](../../TECHNICAL.md#2026-07-07-update-server-side-experiment-blanks-opus-48-summaries).

## Standalone usage

The launcher, or just the setting on current extensions, is what most people
want. These standalone tools are kept for reference:

```sh
./patch-extension.sh             # obsolete on 2.1.202+; edits extension.js
./patch-extension.sh --revert    # restore the most recent .bak
./patch-extension.sh --dry-run   # show what would change, touch nothing

node proxy.js                     # advanced: localhost proxy that injects thinking.display
                                  # into every request (sits in the path of your live token)

./test-thinking-display.sh        # live A/B tester (sends 2 small requests, uses tokens)
```

`patch-extension.sh` is unmaintained since `2.1.172` and unnecessary on 2.1.202+,
where the extension sends the flag itself. `proxy.js` sees your live auth token;
read the security notes in `proxy.js` and `TECHNICAL.md` before relying on it.

## Launcher toggle

`CC_THINKING_DISPLAY`:

* `summarized` (the default): add the flag when a real run lacks it, unless
  `showThinkingSummaries` is explicitly `false`.
* `force`: add it regardless of the setting, and replace a different value.
* `omitted`: never inject.

This feature only adds an argument. No file is patched, so there is nothing to
reconcile.

## Maintenance Contract

* **Native detection:** the launch already carries `--thinking-display`; the
  extension adds it when `showThinkingSummaries` is `true`. In that case
  nothing is injected.
* **User preference:** the effective `showThinkingSummaries` is read with
  Claude Code's precedence (managed > local > project > user), limited to the
  sources in `--setting-sources`. `jq` is used when present; otherwise a strict
  `grep`.
* **Anchors / selectors:** the launcher detects a real agent run by
  `--thinking adaptive|enabled`, `-p` / `--print`, or `--max-thinking-tokens N`
  / `=N` with N > 0. Nothing is injected when:
  * the first argument is one of Claude Code's internal entrypoints;
  * `--launcher` mode is in use;
  * the arguments contain `--`.

  `patch-extension.sh` keys off
  `if(l.type!=="disabled"&&l.display)<var>.push("--thinking-display",l.display)`.
* **Ownership marker:** none in any bundle, since this only adds an argument.
  `patch-extension.sh` keeps timestamped `.bak.<epoch>` backups.
* **Failure mode if an anchor moves:** injection is skipped when the flag is
  already present, when thinking is disabled, or for subcommands and probes.
  The standalone patch no-ops if its target string is absent.
* **Launcher registry entry:** an argument-injection feature, gated by
  `CC_THINKING_DISPLAY` and `CC_WORKAROUNDS`.
* **Test fixtures:**
  * `tests/test_regressions.py`: argument parsing, the proxy,
    `patch-extension.sh`, the A/B script;
  * `tests/test_adaptive.py`: settings precedence, `force`, `omitted`, `--`,
    internal entrypoints, launcher mode.
