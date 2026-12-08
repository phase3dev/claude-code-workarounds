#!/usr/bin/env python3
"""Windows-only smoke tests for launcher/claudemax.win.js on a real win32 host
(CI: windows-latest). They exercise what the POSIX suite cannot: recognizing a
.cmd/.exe first argument as the real executable, Windows paths, and the stamp
cache under %LOCALAPPDATA%. Skipped everywhere else.
"""
import json
import os
import pathlib
import shutil
import tempfile
import unittest

from test_regressions import run

REPO = pathlib.Path(__file__).resolve().parents[1]
LAUNCHER_WIN = REPO / "launcher" / "claudemax.win.js"
LEGACY_BUNDLE = 'start if(t===0)return null;if(c>=50)return null} "aria-label":`${Math.round(e)}% context used` end'
LEGACY_MARKED = "if(c>=101)return null}/*ccwa-context-icon:t:c*/"


@unittest.skipUnless(os.name == "nt", "Windows-only smoke tests")
class WindowsNativeSmokeTests(unittest.TestCase):
    def setUp(self):
        self.td = pathlib.Path(tempfile.mkdtemp(prefix="ccwa-win-"))
        self.home = self.td / "home"
        self.home.mkdir()
        self.local = self.td / "localappdata"
        self.cap = self.td / "args.json"
        cli = self.td / "cli.js"
        cli.write_text(
            "require('fs').writeFileSync(%s, JSON.stringify(process.argv.slice(2)));\n" % json.dumps(str(self.cap)),
            encoding="utf-8",
        )
        self.shim = self.td / "claude.cmd"
        self.shim.write_text('@ECHO off\nnode "%s" %%*\n' % cli, encoding="utf-8")

    def tearDown(self):
        shutil.rmtree(self.td, ignore_errors=True)

    def launch(self, *args, **extra):
        env = {"HOME": str(self.home), "USERPROFILE": str(self.home), "LOCALAPPDATA": str(self.local), "CC_PATCH_MD_COPY": "0"}
        env.update(extra)
        return run(["node", str(LAUNCHER_WIN), *[str(a) for a in args]], env=env, cwd=self.td)

    def captured(self):
        return json.loads(self.cap.read_text(encoding="utf-8"))

    def test_cmd_first_argument_is_the_real_executable(self):
        res = self.launch(self.shim, "--max-thinking-tokens=5", "--output-format", "stream-json")
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(
            self.captured(),
            ["--max-thinking-tokens=5", "--output-format", "stream-json", "--thinking-display", "summarized"],
        )

    def test_launcher_mode_runs_verbatim(self):
        res = self.launch("--launcher", self.shim, "--print", "x")
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self.captured(), ["--print", "x"])

    def test_reconcile_patches_and_stamps_under_localappdata(self):
        webview = self.home / ".vscode" / "extensions" / "anthropic.claude-code-1.0.0" / "webview"
        webview.mkdir(parents=True)
        (webview / "index.js").write_text(LEGACY_BUNDLE, encoding="utf-8")
        res = self.launch("--reconcile")
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(res.stdout, "")
        self.assertIn(LEGACY_MARKED, (webview / "index.js").read_text(encoding="utf-8"))
        self.assertTrue(any((self.local / "claudemax" / "stamps").iterdir()))

    def test_reconcile_accepts_a_custom_extensions_folder(self):
        base = self.td / "shared" / "extensions"
        webview = base / "anthropic.claude-code-1.0.0-win32-x64" / "webview"
        webview.mkdir(parents=True)
        (webview / "index.js").write_text(LEGACY_BUNDLE, encoding="utf-8")
        res = self.launch("--reconcile", base)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertIn(LEGACY_MARKED, (webview / "index.js").read_text(encoding="utf-8"))

    def test_status_notes_that_the_cli_ignores_process_wrapper(self):
        res = self.launch("--status")
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertIn("ignores this setting on Windows", res.stdout)


if __name__ == "__main__":
    unittest.main()
