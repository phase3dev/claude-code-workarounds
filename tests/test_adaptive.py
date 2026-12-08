#!/usr/bin/env python3
"""Tests for the native-first ("adaptive") launcher behavior, run against both
launchers (bash and node) through one mixin:

  * process handling: wrapper mode recognizes the real executable by what it is
    (versioned CLI files, Desktop's ccd-cli copy), --launcher mode execs its
    target verbatim, internal entrypoints and "--" are left alone, the loop fuse;
  * thinking: showThinkingSummaries (user / project / managed, --setting-sources),
    CC_THINKING_DISPLAY=force and =omitted;
  * context icon: native builds are left alone in auto mode, force overrides the
    native guard (and auto reverts it), warnings print once per bundle;
  * md-copy assistant mode; --reconcile and --status modes.

Plus bash/node byte parity for the new edits, the payload's native-copy
deferral, and the standalone patchers' new paths. POSIX only (the fake claude is
a bash script).
"""
import importlib.util
import json
import os
import pathlib
import shutil
import subprocess
import tempfile
import unittest

from test_regressions import run

REPO = pathlib.Path(__file__).resolve().parents[1]
LAUNCHER_BASH = REPO / "launcher" / "claudemax"
LAUNCHER_WIN = REPO / "launcher" / "claudemax.win.js"
INJECT_JS = REPO / "fixes" / "markdown-copy-export" / "webview-inject.js"
SHIM = REPO / "tests" / "md_dom_shim.js"
FIX_ICON = REPO / "fixes" / "context-icon" / "fix-context-icon.py"
ADD_MD = REPO / "fixes" / "markdown-copy-export" / "add-md-copy.py"

LEGACY_OLD = "if(t===0)return null;if(c>=50)return null}"
LEGACY_MARKED = "if(c>=101)return null}/*ccwa-context-icon:t:c*/"
# The 2.1.339 component shape (threshold-governed), and its --force rewrite.
NATIVE = (
    "function yut({usedTokens:e,contextWindow:t,threshold:n,onCompact:o}){"
    "let i=t>0?Math.min(e/t*100,100):0;if(t===0||i<=n)return null;return d(Pkn,{percentageUsed:i})}"
)
NATIVE_FORCED = (
    "function yut({usedTokens:e,contextWindow:t,threshold:n,onCompact:o}){"
    "let i=t>0?Math.min(e/t*100,100):0;if(i<0)return null/*ccwa-context-icon:native:t:i:n*/;"
    "return d(Pkn,{percentageUsed:i})}"
)
LABEL = '"aria-label":`${Math.round(e)}% context used, click to compact`'
NATIVE_BUNDLE = f"start {NATIVE} mid {LABEL} c.contextUsageThreshold??50 end"
LEGACY_BUNDLE = f"start {LEGACY_OLD} mid {LABEL} end"
UNKNOWN_BUNDLE = f"start {LABEL} if(q)return null; end"
UNVERIFIED_BUNDLE = f"start {LABEL} c.contextUsageThreshold function z(a){{if(a<5)return null}} end"
MD_OPEN = "/* cc-md-copy v1 */"


def make_bin(directory, rel, capture):
    """An executable fake claude at <directory>/<rel> that records which file ran
    ("self") and its arguments ("args") into `capture`."""
    p = pathlib.Path(directory) / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(
        "#!/usr/bin/env bash\n"
        "python3 - \"$0\" \"$@\" <<'PY'\n"
        "import json, sys\n"
        f"open({str(capture)!r}, 'w').write(json.dumps({{'self': sys.argv[1], 'args': sys.argv[2:]}}))\n"
        "PY\n",
        encoding="utf-8",
    )
    p.chmod(0o755)
    return p


def make_ext(home, js, css=".x{}\n", name="anthropic.claude-code-test"):
    webview = pathlib.Path(home) / ".vscode" / "extensions" / name / "webview"
    webview.mkdir(parents=True)
    (webview / "index.js").write_text(js, encoding="utf-8")
    (webview / "index.css").write_text(css, encoding="utf-8")
    return webview


def write_json(path, obj):
    path = pathlib.Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj), encoding="utf-8")


class AdaptiveMixin:
    """Behavior both launchers must share. Subclasses implement launch()."""

    def launch(self, args, env, cwd=None):
        raise NotImplementedError

    def setUp(self):
        self.td = pathlib.Path(tempfile.mkdtemp(prefix="ccwa-adaptive-"))
        self.home = self.td / "home"
        self.home.mkdir()
        self.cwd = self.td / "work"
        self.cwd.mkdir()
        self.cap = self.td / "cap.json"
        self.real = make_bin(self.td, "share/claude/versions/2.1.285", self.cap)

    def tearDown(self):
        shutil.rmtree(self.td, ignore_errors=True)

    def env(self, **extra):
        e = {"HOME": str(self.home), "USERPROFILE": str(self.home), "CC_PATCH_MD_COPY": "0"}
        e.update(extra)
        return e

    def go(self, args, cwd=None, **extra):
        return self.launch([str(a) for a in args], self.env(**extra), cwd=cwd or self.cwd)

    def captured(self):
        return json.loads(self.cap.read_text(encoding="utf-8")) if self.cap.exists() else None

    def args_after(self, args, cwd=None, **extra):
        res = self.go(args, cwd=cwd, **extra)
        self.assertEqual(res.returncode, 0, res.stderr)
        return self.captured()["args"]

    # ---- process handling -------------------------------------------------

    def test_wrapper_mode_runs_versioned_binary_without_stray_argument(self):
        res = self.go([self.real, "--max-thinking-tokens=10", "--output-format", "stream-json"])
        self.assertEqual(res.returncode, 0, res.stderr)
        cap = self.captured()
        self.assertEqual(cap["self"], str(self.real))
        self.assertEqual(
            cap["args"],
            ["--max-thinking-tokens=10", "--output-format", "stream-json", "--thinking-display", "summarized"],
        )

    def test_wrapper_mode_runs_desktop_ccd_cli_copy(self):
        ccd = make_bin(self.td, "remote/ccd-cli/2.1.335-4bf1cf401f44", self.cap)
        res = self.go([ccd, "--print", "hi"])
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self.captured(), {"self": str(ccd), "args": ["--print", "hi", "--thinking-display", "summarized"]})

    def test_launcher_mode_execs_target_verbatim_and_ignores_real_bin(self):
        other_cap = self.td / "other.json"
        other = make_bin(self.td, "other/claude", other_cap)
        rest = ["--bg-pty-host", "/tmp/s.sock", "200", "50", "--", str(self.real), "--max-thinking-tokens=5", "-p"]
        res = self.go(["--launcher", self.real, *rest], CLAUDE_REAL_BIN=str(other))
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self.captured(), {"self": str(self.real), "args": rest})
        self.assertFalse(other_cap.exists())

    def test_launcher_mode_never_injects_or_reconciles(self):
        webview = make_ext(self.home, LEGACY_BUNDLE)
        self.assertEqual(self.args_after(["--launcher", self.real, "--print", "hi"]), ["--print", "hi"])
        self.assertEqual((webview / "index.js").read_text(encoding="utf-8"), LEGACY_BUNDLE)

    def test_launcher_mode_rejects_a_bad_target(self):
        for bad in (["--launcher"], ["--launcher", "claude"], ["--launcher", "/nonexistent/claude"]):
            with self.subTest(bad=bad):
                res = self.go(bad)
                self.assertEqual(res.returncode, 2, res.stderr)
                self.assertIn("--launcher", res.stderr)
                self.assertIsNone(self.captured())

    def test_internal_entrypoint_is_left_alone_in_wrapper_mode(self):
        webview = make_ext(self.home, LEGACY_BUNDLE)
        rest = ["--bg-pty-host", "/tmp/s.sock", "200", "50", "--", "/usr/bin/env", "-p"]
        self.assertEqual(self.args_after([self.real, *rest], CC_PATCH_MD_COPY="1"), rest)
        self.assertEqual((webview / "index.js").read_text(encoding="utf-8"), LEGACY_BUNDLE)

    def test_double_dash_stops_injection(self):
        self.assertEqual(self.args_after([self.real, "--print", "--", "x"]), ["--print", "--", "x"])

    def test_loop_fuse_stops_runaway_nesting(self):
        res = self.go([self.real, "-p"], CCWA_HOPS="40")
        self.assertEqual(res.returncode, 1)
        self.assertIn("launch loop", res.stderr)
        self.assertIsNone(self.captured())

    def test_unusable_real_bin_override_falls_back_to_the_wrapper_binary(self):
        res = self.go([self.real, "-p"], CLAUDE_REAL_BIN="/nonexistent/claude")
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertIn("ignoring CLAUDE_REAL_BIN", res.stderr)
        self.assertEqual(self.captured()["self"], str(self.real))

    def test_real_bin_override_still_wins_in_wrapper_mode(self):
        other_cap = self.td / "other.json"
        other = make_bin(self.td, "other/claude", other_cap)
        res = self.go([self.real, "-p"], CLAUDE_REAL_BIN=str(other))
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(json.loads(other_cap.read_text(encoding="utf-8"))["args"], ["-p", "--thinking-display", "summarized"])

    # ---- thinking -----------------------------------------------------------

    def test_show_thinking_summaries_false_suppresses_injection(self):
        write_json(self.home / ".claude" / "settings.json", {"showThinkingSummaries": False})
        self.assertEqual(self.args_after([self.real, "-p", "x"]), ["-p", "x"])

    def test_show_thinking_summaries_true_or_unset_injects(self):
        self.assertEqual(self.args_after([self.real, "-p"]), ["-p", "--thinking-display", "summarized"])
        write_json(self.home / ".claude" / "settings.json", {"showThinkingSummaries": True})
        self.assertEqual(self.args_after([self.real, "-p"]), ["-p", "--thinking-display", "summarized"])

    def test_native_flag_is_never_doubled(self):
        args = [self.real, "--max-thinking-tokens=31999", "--thinking-display=summarized"]
        self.assertEqual(self.args_after(args), [str(a) for a in args[1:]])

    def test_project_setting_overrides_user_and_setting_sources_limit_it(self):
        write_json(self.home / ".claude" / "settings.json", {"showThinkingSummaries": True})
        write_json(self.cwd / ".claude" / "settings.json", {"showThinkingSummaries": False})
        self.assertEqual(self.args_after([self.real, "-p"]), ["-p"])
        self.assertEqual(
            self.args_after([self.real, "-p", "--setting-sources=user"]),
            ["-p", "--setting-sources=user", "--thinking-display", "summarized"],
        )

    def test_managed_setting_wins(self):
        write_json(self.home / ".claude" / "settings.json", {"showThinkingSummaries": True})
        managed = self.td / "managed.json"
        write_json(managed, {"showThinkingSummaries": False})
        self.assertEqual(self.args_after([self.real, "-p"], CCWA_MANAGED_SETTINGS=str(managed)), ["-p"])

    def test_force_adds_and_replaces_regardless_of_the_setting(self):
        write_json(self.home / ".claude" / "settings.json", {"showThinkingSummaries": False})
        f = {"CC_THINKING_DISPLAY": "force"}
        self.assertEqual(self.args_after([self.real, "-p"], **f), ["-p", "--thinking-display", "summarized"])
        self.assertEqual(
            self.args_after([self.real, "-p", "--thinking-display=omitted"], **f),
            ["-p", "--thinking-display=summarized"],
        )
        self.assertEqual(
            self.args_after([self.real, "-p", "--thinking-display", "omitted", "q"], **f),
            ["-p", "--thinking-display", "summarized", "q"],
        )
        self.assertEqual(
            self.args_after([self.real, "-p", "--thinking-display=summarized"], **f),
            ["-p", "--thinking-display=summarized"],
        )

    def test_omitted_never_injects(self):
        self.assertEqual(self.args_after([self.real, "-p"], CC_THINKING_DISPLAY="omitted"), ["-p"])

    # ---- context icon -------------------------------------------------------

    def test_native_build_is_untouched_and_silent_in_auto(self):
        webview = make_ext(self.home, NATIVE_BUNDLE)
        res = self.go([self.real, "--max-thinking-tokens=1"])
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual((webview / "index.js").read_text(encoding="utf-8"), NATIVE_BUNDLE)
        self.assertNotIn("context-icon", res.stderr)

    def test_force_overrides_native_guard_and_auto_reverts_it(self):
        webview = make_ext(self.home, NATIVE_BUNDLE)
        idx = webview / "index.js"
        res = self.go([self.real], CC_PATCH_CONTEXT_ICON="force")
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(idx.read_text(encoding="utf-8"), NATIVE_BUNDLE.replace(NATIVE, NATIVE_FORCED))
        self.assertEqual((webview / "index.js.bak-cc-workarounds").read_text(encoding="utf-8"), NATIVE_BUNDLE)
        res = self.go([self.real])
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(idx.read_text(encoding="utf-8"), NATIVE_BUNDLE)

    def test_value_1_means_auto(self):
        native = make_ext(self.home, NATIVE_BUNDLE, name="anthropic.claude-code-a")
        legacy = make_ext(self.home, LEGACY_BUNDLE, name="anthropic.claude-code-b")
        res = self.go([self.real], CC_PATCH_CONTEXT_ICON="1")
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual((native / "index.js").read_text(encoding="utf-8"), NATIVE_BUNDLE)
        self.assertEqual((legacy / "index.js").read_text(encoding="utf-8"), LEGACY_BUNDLE.replace(LEGACY_OLD, LEGACY_MARKED))

    def test_native_unverified_warns_only_under_force(self):
        make_ext(self.home, UNVERIFIED_BUNDLE)
        res = self.go([self.real])
        self.assertNotIn("context-icon", res.stderr)
        res = self.go([self.real], CC_PATCH_CONTEXT_ICON="force")
        self.assertIn("not a recognized shape", res.stderr)

    def test_unknown_bundle_warns_once(self):
        webview = make_ext(self.home, UNKNOWN_BUNDLE)
        first = self.go([self.real])
        self.assertIn("anchor not found", first.stderr)
        second = self.go([self.real])
        self.assertNotIn("anchor not found", second.stderr)
        self.assertEqual((webview / "index.js").read_text(encoding="utf-8"), UNKNOWN_BUNDLE)

    def test_bundle_reset_is_repatched_despite_the_cache(self):
        webview = make_ext(self.home, LEGACY_BUNDLE)
        idx = webview / "index.js"
        self.go([self.real])
        self.assertIn(LEGACY_MARKED, idx.read_text(encoding="utf-8"))
        idx.write_text(LEGACY_BUNDLE, encoding="utf-8")  # e.g. an extension reinstall
        self.go([self.real])
        self.assertIn(LEGACY_MARKED, idx.read_text(encoding="utf-8"))

    def test_invalid_toggles_warn_and_fall_back(self):
        webview = make_ext(self.home, LEGACY_BUNDLE)
        res = self.go([self.real], CC_PATCH_CONTEXT_ICON="bogus", CC_MD_COPY_ASSISTANT="bogus")
        self.assertIn("invalid CC_PATCH_CONTEXT_ICON", res.stderr)
        self.assertIn("invalid CC_MD_COPY_ASSISTANT", res.stderr)
        self.assertIn(LEGACY_MARKED, (webview / "index.js").read_text(encoding="utf-8"))

    # ---- md copy --------------------------------------------------------------

    def test_md_copy_assistant_mode(self):
        auto = make_ext(self.home, LEGACY_BUNDLE, name="anthropic.claude-code-a")
        self.go([self.real], CC_PATCH_MD_COPY="1")
        text = (auto / "index.js").read_text(encoding="utf-8")
        self.assertIn(MD_OPEN, text)
        self.assertIn('  var ASSISTANT_MODE = "auto";', text)
        self.go([self.real], CC_PATCH_MD_COPY="1", CC_MD_COPY_ASSISTANT="always")
        text = (auto / "index.js").read_text(encoding="utf-8")
        self.assertIn('  var ASSISTANT_MODE = "always";', text)
        self.assertEqual(text.count(MD_OPEN), 1)

    # ---- modes ------------------------------------------------------------------

    def test_reconcile_mode_patches_without_launching_and_prints_nothing(self):
        webview = make_ext(self.home, LEGACY_BUNDLE)
        res = self.go(["--reconcile"])
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(res.stdout, "")
        self.assertIn(LEGACY_MARKED, (webview / "index.js").read_text(encoding="utf-8"))
        self.assertIsNone(self.captured())

    def test_reconcile_mode_follows_claude_code_execpath(self):
        root = self.td / "custom" / "anthropic.claude-code-9.9.9"
        (root / "webview").mkdir(parents=True)
        idx = root / "webview" / "index.js"
        idx.write_text(LEGACY_BUNDLE, encoding="utf-8")
        execpath = root / "resources" / "native-binary" / "claude"
        res = self.go(["--reconcile"], CLAUDE_CODE_EXECPATH=str(execpath))
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertIn(LEGACY_MARKED, idx.read_text(encoding="utf-8"))

    def _custom_extensions(self):
        """Two installs in an extensions folder outside HOME (like VS Code started
        with --extensions-dir)."""
        base = self.td / "custom-exts"
        idx = []
        for name in ("anthropic.claude-code-5.0.0", "anthropic.claude-code-5.0.1"):
            (base / name / "webview").mkdir(parents=True)
            p = base / name / "webview" / "index.js"
            p.write_text(LEGACY_BUNDLE, encoding="utf-8")
            idx.append(p)
        return base, idx

    def test_reconcile_accepts_an_extensions_folder(self):
        base, idx = self._custom_extensions()
        res = self.go(["--reconcile", base])
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(res.stdout, "")
        for p in idx:
            self.assertIn(LEGACY_MARKED, p.read_text(encoding="utf-8"))

    def test_reconcile_accepts_an_extension_root_a_webview_dir_and_a_binary(self):
        base, idx = self._custom_extensions()
        binary = base / "anthropic.claude-code-5.0.1" / "resources" / "native-binary" / "claude"
        for seed, target in ((base / "anthropic.claude-code-5.0.0", idx[0]), (binary, idx[1])):
            with self.subTest(seed=seed.name):
                res = self.go(["--reconcile", seed])
                self.assertEqual(res.returncode, 0, res.stderr)
                self.assertIn(LEGACY_MARKED, target.read_text(encoding="utf-8"))
        webview = self.td / "lone" / "anthropic.claude-code-6.0.0" / "webview"
        webview.mkdir(parents=True)
        (webview / "index.js").write_text(LEGACY_BUNDLE, encoding="utf-8")
        res = self.go(["--reconcile", webview])
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertIn(LEGACY_MARKED, (webview / "index.js").read_text(encoding="utf-8"))

    def test_vscode_extensions_variable_is_scanned(self):
        base, idx = self._custom_extensions()
        res = self.go(["--reconcile"], VSCODE_EXTENSIONS=str(base))
        self.assertEqual(res.returncode, 0, res.stderr)
        for p in idx:
            self.assertIn(LEGACY_MARKED, p.read_text(encoding="utf-8"))

    def test_status_accepts_a_folder_and_hints_when_nothing_is_found(self):
        res = self.go(["--status"])
        self.assertIn("pass its extensions folder", res.stdout)
        base, _ = self._custom_extensions()
        res = self.go(["--status", base])
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(res.stdout.count("legacy hard-coded threshold"), 2)

    def test_status_reports_each_extension_without_changing_anything(self):
        native = make_ext(self.home, NATIVE_BUNDLE, name="anthropic.claude-code-a")
        legacy = make_ext(self.home, LEGACY_BUNDLE, name="anthropic.claude-code-b")
        res = self.go(["--status"])
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertIn("native: claudeCode.contextUsageThreshold", res.stdout)
        self.assertIn("legacy hard-coded threshold", res.stdout)
        self.assertIsNone(self.captured())
        self.assertEqual((native / "index.js").read_text(encoding="utf-8"), NATIVE_BUNDLE)
        self.assertEqual((legacy / "index.js").read_text(encoding="utf-8"), LEGACY_BUNDLE)


@unittest.skipIf(os.name == "nt", "POSIX fake claude")
class BashAdaptiveTests(AdaptiveMixin, unittest.TestCase):
    def launch(self, args, env, cwd=None):
        return run([str(LAUNCHER_BASH), *args], env=env, cwd=cwd)

    def test_launcher_mode_refuses_itself(self):
        res = self.go(["--launcher", LAUNCHER_BASH])
        self.assertEqual(res.returncode, 2, res.stderr)
        self.assertIn("itself", res.stderr)


@unittest.skipIf(os.name == "nt", "POSIX fake claude")
class WinAdaptiveTests(AdaptiveMixin, unittest.TestCase):
    def launch(self, args, env, cwd=None):
        return run(["node", str(LAUNCHER_WIN), *args], env=env, cwd=cwd)


@unittest.skipIf(os.name == "nt", "needs both bash and node on PATH")
class AdaptiveParityTests(unittest.TestCase):
    """The new edits must be byte-identical from both launchers."""

    def _bundle_after(self, kind, js, extra):
        td = pathlib.Path(tempfile.mkdtemp(prefix="ccwa-parity-"))
        try:
            home = td / "home"
            home.mkdir()
            webview = make_ext(home, js)
            real = make_bin(td, "bin/claude", td / "cap.json")
            env = {"HOME": str(home), "USERPROFILE": str(home)}
            env.update(extra)
            cmd = [str(LAUNCHER_BASH)] if kind == "bash" else ["node", str(LAUNCHER_WIN)]
            res = run([*cmd, str(real)], env=env, cwd=td)
            self.assertEqual(res.returncode, 0, res.stderr)
            return (webview / "index.js").read_text(encoding="utf-8"), (webview / "index.css").read_text(encoding="utf-8")
        finally:
            shutil.rmtree(td, ignore_errors=True)

    def test_force_native_and_always_md_copy_are_byte_identical(self):
        extra = {"CC_PATCH_CONTEXT_ICON": "force", "CC_MD_COPY_ASSISTANT": "always"}
        bash = self._bundle_after("bash", NATIVE_BUNDLE, extra)
        node = self._bundle_after("node", NATIVE_BUNDLE, extra)
        self.assertEqual(bash, node)
        self.assertIn(NATIVE_FORCED, bash[0])
        self.assertIn('  var ASSISTANT_MODE = "always";', bash[0])


def run_node(body_js):
    script = (
        f"const {{el, txt}} = require({json.dumps(str(SHIM))});\n"
        f"const fs = require('fs');\n"
        f"const INJECT = {json.dumps(str(INJECT_JS))};\n"
        f"const M = require(INJECT);\n"
        f"{body_js}\n"
    )
    res = subprocess.run(["node", "-e", script], cwd=REPO, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=10)
    assert res.returncode == 0, res.stderr
    return res.stdout


class NativeCopyDeferralTests(unittest.TestCase):
    """The payload skips its per-message control on assistant replies that already
    carry Claude Code's native copy button (auto), but not in "always" mode."""

    def test_assistant_reply_with_native_copy_gets_no_control(self):
        out = run_node(
            "const withNative = el('div', {'data-testid': 'assistant-message'}, [el('p', {}, [txt('hi')])]);\n"
            "withNative.querySelector = (sel) => (sel.includes('copyResponseButton_') ? {} : null);\n"
            "const plain = el('div', {'data-testid': 'assistant-message'}, [el('p', {}, [txt('hi')])]);\n"
            "plain.querySelector = () => null;\n"
            "const user = el('div', {class: 'userMessageContainer_x'}, [txt('q')]);\n"
            "user.querySelector = () => ({});\n"
            "console.log(JSON.stringify([M.hasNativeCopy(withNative), M.hasNativeCopy(plain),\n"
            "  M.wantsControl(withNative, 'assistant'), M.wantsControl(plain, 'assistant'), M.wantsControl(user, 'user')]));\n"
        )
        self.assertEqual(json.loads(out), [True, False, False, True, True])

    def test_always_mode_keeps_the_control(self):
        out = run_node(
            "const src = fs.readFileSync(INJECT, 'utf8').replace('  var ASSISTANT_MODE = \"auto\";', '  var ASSISTANT_MODE = \"always\";');\n"
            "const m = {exports: {}};\n"
            "new Function('module', 'exports', src)(m, m.exports);\n"
            "const b = el('div', {'data-testid': 'assistant-message'}, [el('p', {}, [txt('hi')])]);\n"
            "b.querySelector = () => ({});\n"
            "console.log(JSON.stringify(m.exports.wantsControl(b, 'assistant')));\n"
        )
        self.assertEqual(json.loads(out), True)

    def test_payload_carries_exactly_one_assistant_mode_line(self):
        src = INJECT_JS.read_text(encoding="utf-8")
        self.assertEqual(src.count('\n  var ASSISTANT_MODE = "auto";\n'), 1)


def load_module(path, name):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class StandalonePatcherTests(unittest.TestCase):
    def setUp(self):
        self.td = pathlib.Path(tempfile.mkdtemp(prefix="ccwa-patchers-"))
        self.icon = load_module(FIX_ICON, "fix_context_icon_adaptive")
        self.md = load_module(ADD_MD, "add_md_copy_adaptive")

    def tearDown(self):
        shutil.rmtree(self.td, ignore_errors=True)

    def test_context_icon_patcher_leaves_native_builds_alone_unless_forced(self):
        target = self.td / "index.js"
        target.write_text(NATIVE_BUNDLE, encoding="utf-8")
        status = self.icon.patch_file(str(target))
        self.assertIn("native-setting", status)
        self.assertEqual(target.read_text(encoding="utf-8"), NATIVE_BUNDLE)
        self.assertEqual(self.icon.patch_file(str(target), force=True), "PATCHED")
        self.assertEqual(target.read_text(encoding="utf-8"), NATIVE_BUNDLE.replace(NATIVE, NATIVE_FORCED))
        self.assertEqual(self.icon.patch_file(str(target), force=True), "already-patched")
        self.assertEqual(self.icon.undo_known_patches(target.read_text(encoding="utf-8")), NATIVE_BUNDLE)

    def test_context_icon_classifier(self):
        self.assertEqual(self.icon.classify(NATIVE_BUNDLE), "native")
        self.assertEqual(self.icon.classify(LEGACY_BUNDLE), "legacy")
        self.assertEqual(self.icon.classify(UNKNOWN_BUNDLE), "unknown")
        self.assertEqual(self.icon.classify(UNVERIFIED_BUNDLE), "native-unverified")
        self.assertEqual(self.icon.classify("nothing here"), "absent")

    def test_md_patcher_updates_an_older_block_in_place(self):
        target = self.td / "index.js"
        target.write_text("bundle;\n" + MD_OPEN + "\nold payload\n/* /cc-md-copy v1 */\ntrailer\n", encoding="utf-8")
        self.assertEqual(self.md.patch_file(str(target), self.md.payload_for(str(target))), "UPDATED")
        text = target.read_text(encoding="utf-8")
        self.assertNotIn("old payload", text)
        self.assertTrue(text.startswith("bundle;\n" + MD_OPEN + "\n"))
        self.assertTrue(text.endswith("/* /cc-md-copy v1 */\ntrailer\n"))
        self.assertEqual(self.md.patch_file(str(target), self.md.payload_for(str(target))), "already-patched")

    def test_md_patcher_assistant_mode(self):
        self.assertIn('  var ASSISTANT_MODE = "always";', self.md.payload_for("x/index.js", "always"))
        self.assertIn('  var ASSISTANT_MODE = "auto";', self.md.payload_for("x/index.js"))
        self.assertEqual(self.md.payload_for("x/index.css", "always"), self.md.INJECT_CSS)


if __name__ == "__main__":
    unittest.main()
