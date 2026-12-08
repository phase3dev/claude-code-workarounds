# context-icon

## What it fixes

The context-usage icon in the VS Code chat input. From about extension 2.1.165
to 2.1.338, the extension hid it until more than 50% of the context window was
used, with a hard-coded threshold. With the 1M window that is about 500,000
tokens, so the icon was effectively never shown.

**Extension 2.1.339 (2026-12) made this a setting.** Set
`claudeCode.contextUsageThreshold` to `0` in your VS Code **User** settings, and
the icon shows from the first reply. On such a build nothing needs patching, and
the launcher and this script leave it alone by default. The setting's default
is still 50, so without it the icon stays hidden until half the window is used.

The gauge shows progress toward **auto-compaction**, not the share of the raw
window. Its denominator is the smaller of the usable window and your
auto-compact point. If it reads higher than you expect, check the auto-compact
setting (`/autocompact`).

## What the patch does, by build

| Build | Code | Default action | With `--force` / `CC_PATCH_CONTEXT_ICON=force` |
| --- | --- | --- | --- |
| up to about 2.1.32x | `if(t===0)return null;if(c>=50)return null}` | patched: `if(c>=101)return null}/*ccwa-context-icon:t:c*/` | same |
| 2.1.326 to 2.1.338 | `if(t===0)return null;if(r>=50)return null;` | patched: `if(r>=101)return null;/*ccwa-context-icon:t:r*/` | same |
| 2.1.339+ (native setting) | `if(t===0\|\|i<=n)return null` (`n` = the setting) | **left alone**: use the setting | `if(i<0)return null/*ccwa-context-icon:native:t:i:n*/` (always shown, whatever the setting) |

Variable names differ between builds and are matched by shape, not by name.

## Standalone usage

```sh
python3 fixes/context-icon/fix-context-icon.py            # auto-discover and patch all installs
python3 fixes/context-icon/fix-context-icon.py --force    # also override the 2.1.339+ native guard
python3 fixes/context-icon/fix-context-icon.py --revert   # restore from .bak-context-icon
python3 fixes/context-icon/fix-context-icon.py /path/to/webview/index.js   # explicit target(s)
```

On a 2.1.339+ build without `--force`, the script reports `native-setting` and
changes nothing. The patch is idempotent and atomic (same-directory temp file and
replace, with owner, group, and mode preserved). An extension update reinstalls
a fresh bundle, so re-run the script after updates, or use the launcher, which
re-checks on every launch. After patching, reload the webview (Command Palette:
**Developer: Reload Window**).

## Launcher toggle

`CC_PATCH_CONTEXT_ICON`:

* `auto` (the default; `1` means the same): patch only builds with the
  hard-coded threshold;
* `force`: also override the native threshold;
* `0`: never patch, and revert ours on the next pass.

`claudemax --status` shows what each installed build has.

## Maintenance Contract

* **Native detection:** a component whose props include `threshold` and that
  returns null when the percent used is `<=` that threshold. That means the
  setting governs visibility, so auto mode does nothing. As secondary evidence,
  a bundle that reads `contextUsageThreshold` but has a different component
  shape is treated as native too ("native-unverified"): nothing is patched,
  `force` warns.
* **Anchors / selectors:**
  * legacy: `if(<id>===0)return null;if(<id>>=50)return null` followed by `}`
    or `;`;
  * native: `function <id>({...threshold:<n>...}){...if(<t>===0||<p><=<n>)return null`;
  * all in `webview/index.js`.

  Identifier names and the legacy terminator are captured, not hard-coded.
* **Ownership markers:** `/*ccwa-context-icon:<first-var>:<remaining-var>*/`
  (legacy) and `/*ccwa-context-icon:native:<window-var>:<percent-var>:<threshold-var>*/`
  (force on native). Undo restores the exact original bytes from the marker
  metadata. Older bare `/*ccwa-context-icon*/` markers are still recognized.
* **Failure mode if an anchor moves:** nothing is patched.
  * A bundle with the indicator but no known guard (`unknown`) warns once per
    bundle.
  * So does a bundle without the indicator (`absent`) or with several matches
    (`ambiguous`).
  * If Anthropic drops the setting and returns to a known hard-coded shape, auto
    patches it again automatically.
  * A new shape needs one new anchor plus a test fixture.
* **Launcher registry entry:** feature id `context-icon`, file
  `webview/index.js`; apply follows the classification above, and undo reverses
  only our marked forms.
* **Test fixtures:** `tests/test_reconcile.py` (the launcher engine on both
  platforms), `tests/test_adaptive.py` (classification, force, auto revert,
  warn-once), and `tests/test_regressions.py::PatcherRegressionTests` (this
  script).
