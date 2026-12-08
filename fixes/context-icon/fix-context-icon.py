#!/usr/bin/env python3
"""
fix-context-icon.py — restore the always-visible context-usage icon in the
Claude Code VSCode extension.

ROOT CAUSE
----------
In the webview bundle (webview/index.js) the context pie indicator component
renders nothing until you have used MORE THAN 50% of the context window:

    let a = t>0 ? Math.min(e/t*100,100) : 0,   // % used   (e=usedTokens, t=contextWindow)
        l = b0e!==null ? b0e : a,
        c = 100 - l;                            // % remaining
    if (b0e===null) {
        if (t===0)   return null;               // no session yet -> hide
        if (c>=50)   return null;               // <-- BUG: >=50% remaining -> hide
    }

With the 1M context window, 50% used = 500,000 tokens, so the icon stays hidden
for virtually an entire normal session. This script removes the startup guard and
flips the threshold so the icon stays visible across reload gaps and then
self-corrects when fresh usage data arrives.

    if(t===0)return null;if(c>=50)return null}
        -> if(c>=101)return null}/*ccwa-context-icon:t:c*/   (marked; c maxes at 100)

Extension 2.1.326 made the guard the component's own early return, so the pair
now ends in ";" instead of "}" (same threshold):

    if(t===0)return null;if(r>=50)return null;
        -> if(r>=101)return null;/*ccwa-context-icon:t:r*/

Both shapes are matched, and the matched terminator is kept so undo restores
the exact original bytes.

The minified variable names are not stable across builds; the patcher matches the
guard shape with any ASCII JS identifier pair and stores the matched names in the
marker so undo can restore the same pristine names.

In a resumed window, the webview can still show a transient 0% before the first
fresh response updates context metadata. After that first response the icon
corrects.

EXTENSION 2.1.339+ (NATIVE SETTING)
-----------------------------------
2.1.339 replaced the hard-coded guard with a native VS Code setting,
claudeCode.contextUsageThreshold (default 50; set it to 0 in your VS Code User
settings to show the icon from the first reply). The component now reads:

    if(t===0||i<=n)return null      // i = % used, n = the threshold setting

On such a build this script patches nothing and tells you to use the setting.
--force overrides the native guard so the icon always shows, regardless of the
setting:

    if(t===0||i<=n)return null  ->  if(i<0)return null/*ccwa-context-icon:native:t:i:n*/

SAFE & REVERSIBLE
-----------------
* Backs up each file once to  index.js.bak-context-icon  before editing.
* Writes through a same-directory temp file and atomic replace. Owner/group/mode
  are copied back onto the temp file before replacement, preserving root-patches
  against user-owned installs while avoiding truncate-in-place corruption.
* Idempotent: re-running detects an already-patched file and does nothing.
* No integrity/hash check exists on the webview bundle, so the edit loads fine.

USAGE
-----
    python3 fix-context-icon.py            # auto-discover & patch all installs
    python3 fix-context-icon.py --force    # also override the 2.1.339+ native guard
    python3 fix-context-icon.py --revert   # restore from backups
    python3 fix-context-icon.py /path/to/webview/index.js   # explicit target(s)

NOTE: VSCode auto-updates the extension; an update reinstalls a fresh bundle and
reverts this patch. Re-run this script after the extension updates (or wire it
into a shell startup / cron). After patching, reload the webview:
Command Palette -> "Developer: Reload Window".
"""
import glob
import os
import re
import shutil
import sys
import tempfile

IDENT = r"[A-Za-z_$][A-Za-z0-9_$]*"
# Group 3 / group 2 capture the terminator: "}" (<=2.1.32x) or ";" (2.1.326+).
OLD_RE = re.compile(rf"if\(({IDENT})===0\)return null;if\(({IDENT})>=50\)return null([}};])")
# Groups: 1 = remaining var, 2 = terminator, 3 = first var.
MARKED_RE = re.compile(
    rf"if\(({IDENT})>=101\)return null([}};])/\*ccwa-context-icon:({IDENT}):\1\*/"
)
# Legacy bare (metadata-less) marker on arbitrary guard names: an older
# var-agnostic write could leave the both-guards >=101 form + bare marker on a
# non-t/c build (e.g. Z/U). Recognize it by shape, not the fixed t/c.
LEGACY_NEW_RE = re.compile(
    rf"if\(({IDENT})===0\)return null;if\(({IDENT})>=101\)return null\}}/\*ccwa-context-icon\*/"
)
# Strip any leftover bare marker so patch_file (which only re-applies on the
# pristine guard pair) is never wedged by an unrecognized bare-marked form.
ORPHAN_MARKER_RE = re.compile(r"\)return null\}/\*ccwa-context-icon\*/")
OLD = "if(t===0)return null;if(c>=50)return null}"
NEW_BARE = "if(c>=101)return null}"
NEW_LEGACY = NEW_BARE + "/*ccwa-context-icon*/"
NEW = "if(c>=101)return null}/*ccwa-context-icon:t:c*/"
LEGACY_BARE = "if(t===0)return null;if(c>=101)return null}"
# Native (2.1.339+): a component with a `threshold` prop that hides the icon when
# the % used is <= threshold. Groups: 1 = component prefix up to the guard,
# 2 = threshold var, 3 = context-window var, 4 = percent-used var.
NATIVE_RE = re.compile(
    rf"(function {IDENT}\(\{{[^{{}}]*threshold:({IDENT})[^{{}}]*\}}\)\{{[^{{}}]*)"
    rf"if\(({IDENT})===0\|\|({IDENT})<=\2\)return null"
)
# --force marker. Groups: 1 = percent-used var, 2 = context-window var, 3 = threshold var.
NATIVE_MARKED_RE = re.compile(
    rf"if\(({IDENT})<0\)return null/\*ccwa-context-icon:native:({IDENT}):\1:({IDENT})\*/"
)
BACKUP_SUFFIX = ".bak-context-icon"


def old_guard(first_var, remaining_var, end="}"):
    return f"if({first_var}===0)return null;if({remaining_var}>=50)return null{end}"


def marked_guard(first_var, remaining_var, end="}"):
    return (
        f"if({remaining_var}>=101)return null{end}"
        f"/*ccwa-context-icon:{first_var}:{remaining_var}*/"
    )


def native_marked(m):
    prefix, threshold_var, window_var, percent_var = m.group(1), m.group(2), m.group(3), m.group(4)
    return (
        f"{prefix}if({percent_var}<0)return null"
        f"/*ccwa-context-icon:native:{window_var}:{percent_var}:{threshold_var}*/"
    )


def classify(data):
    """Classify a CLEAN (unpatched) bundle by what its context-indicator code does:
    native, legacy, both, ambiguous, native-unverified, unknown or absent."""
    n = len(NATIVE_RE.findall(data))
    l = len(OLD_RE.findall(data))
    if n > 1 or l > 1:
        return "ambiguous"
    if n == 1 and l == 1:
        return "both"
    if n == 1:
        return "native"
    if l == 1:
        return "legacy"
    if "contextUsageThreshold" in data:
        return "native-unverified"
    if "% context used" in data:
        return "unknown"
    return "absent"


def undo_known_patches(data):
    data = NATIVE_MARKED_RE.sub(lambda m: f"if({m.group(2)}===0||{m.group(1)}<={m.group(3)})return null", data)
    data = MARKED_RE.sub(lambda m: old_guard(m.group(3), m.group(1), m.group(2)), data)
    data = LEGACY_NEW_RE.sub(lambda m: old_guard(m.group(1), m.group(2)), data)
    data = (
        data.replace(NEW_LEGACY, OLD)
        .replace(LEGACY_BARE, OLD)
        .replace(NEW_BARE, OLD)
    )
    return ORPHAN_MARKER_RE.sub(")return null}", data)

DISCOVERY_GLOBS = [
    os.path.expanduser("~/.vscode/extensions/anthropic.claude-code-*/webview/index.js"),
    os.path.expanduser("~/.vscode-server/extensions/anthropic.claude-code-*/webview/index.js"),
    os.path.expanduser("~/.vscode-insiders/extensions/anthropic.claude-code-*/webview/index.js"),
    os.path.expanduser("~/.vscode-server-insiders/extensions/anthropic.claude-code-*/webview/index.js"),
    # When run as root to patch every user's remote (vscode-server) install:
    "/home/*/.vscode-server/extensions/anthropic.claude-code-*/webview/index.js",
]


def discover():
    found = set()
    for pat in DISCOVERY_GLOBS:
        for p in glob.glob(pat):
            found.add(os.path.realpath(p))
    return sorted(found)


def write_atomic_preserving_metadata(path, text):
    """Atomic same-directory replacement that preserves owner/group/mode."""
    st = os.stat(path)
    directory = os.path.dirname(path) or "."
    basename = os.path.basename(path)
    fd, tmp = tempfile.mkstemp(prefix=f".{basename}.", suffix=".tmp", dir=directory)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="") as f:
            f.write(text)
            f.flush()
            os.fsync(f.fileno())
        try:
            os.chown(tmp, st.st_uid, st.st_gid)
        except (AttributeError, PermissionError, OSError):
            pass
        shutil.copystat(path, tmp)
        os.replace(tmp, path)
        tmp = None
    finally:
        if tmp is not None:
            try:
                os.unlink(tmp)
            except FileNotFoundError:
                pass


def patch_file(path, force=False):
    with open(path, "r", encoding="utf-8", newline="") as f:
        data = f.read()
    if MARKED_RE.search(data) or NATIVE_MARKED_RE.search(data):
        return "already-patched"
    data = undo_known_patches(data)
    state = classify(data)
    if state in ("native", "both") and not force:
        return ("native-setting (no patch needed: set claudeCode.contextUsageThreshold to 0 "
                "in your VS Code User settings; --force patches anyway)")
    if state == "native-unverified":
        return "native-setting (the indicator code is not a recognized shape; not patched)"
    if state == "ambiguous":
        return "ambiguous (several matches) — skipped for safety"
    if state in ("unknown", "absent"):
        return "gate-not-found (extension version changed? re-inspect the context indicator in index.js)"
    patched = data
    if state in ("legacy", "both"):
        match = OLD_RE.search(patched)
        patched = (
            patched[: match.start()]
            + marked_guard(match.group(1), match.group(2), match.group(3))
            + patched[match.end() :]
        )
    if state in ("native", "both"):
        patched = NATIVE_RE.sub(native_marked, patched, count=1)
    backup = path + BACKUP_SUFFIX
    if not os.path.exists(backup):
        with open(backup, "w", encoding="utf-8", newline="") as b:
            b.write(data)
    write_atomic_preserving_metadata(path, patched)
    return "PATCHED"


def revert_file(path):
    backup = path + BACKUP_SUFFIX
    if not os.path.exists(backup):
        return "no-backup"
    with open(backup, "r", encoding="utf-8", newline="") as b:
        data = b.read()
    write_atomic_preserving_metadata(path, data)
    return "REVERTED"


def main(argv):
    revert = "--revert" in argv
    force = "--force" in argv
    explicit = [a for a in argv if not a.startswith("--")]
    targets = [os.path.realpath(p) for p in explicit] if explicit else discover()
    if not targets:
        print("No Claude Code extension webview/index.js found.")
        return 1
    action = revert_file if revert else (lambda p: patch_file(p, force=force))
    print(f"{'Reverting' if revert else 'Patching'} {len(targets)} file(s):\n")
    changed = 0
    for t in targets:
        try:
            status = action(t)
        except OSError as e:
            status = f"ERROR: {e}"
        if status in ("PATCHED", "REVERTED"):
            changed += 1
        print(f"  [{status}]  {t}")
    print(f"\n{changed} file(s) changed.")
    if changed:
        print('Reload the webview to apply: Command Palette -> "Developer: Reload Window".')
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
