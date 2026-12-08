// claudemax.win.js - Windows launcher for Claude Code: native first, with
// automatic fallbacks. It behaves like the bash launcher (launcher/claudemax);
// both are kept in parity by the test suite.
//
// Claude Code now ships native fixes for most of what this launcher was built to
// restore. The launcher checks what each installed build can do (by inspecting
// the code and the launch, not by version numbers) and only steps in where
// something is missing:
//
//   1. Thinking summaries. Extension 2.1.339+ passes --thinking-display itself
//      when the Claude Code setting "showThinkingSummaries" is true. When a real
//      run carries no --thinking-display flag (older extensions, headless -p/SDK
//      runs, or the setting unset), the launcher appends
//      `--thinking-display summarized`, unless showThinkingSummaries is
//      explicitly false. CC_THINKING_DISPLAY=force ignores the setting (and
//      replaces another value); CC_THINKING_DISPLAY=omitted never injects.
//   2. Context-usage icon. Extension 2.1.339+ has the native VS Code setting
//      claudeCode.contextUsageThreshold (set it to 0 to always show the icon).
//      Older builds hide the icon below 50% with a hard-coded guard; on those
//      the launcher patches the webview bundle (CC_PATCH_CONTEXT_ICON=auto, the
//      default). =force also overrides the native guard so the icon always
//      shows; =0 never patches.
//   3. Markdown copy. Native "Copy response" covers assistant replies on
//      2.1.339+. The launcher appends a block that adds copy for user messages
//      and a whole-conversation Markdown copy, and defers to the native button
//      on assistant replies (CC_MD_COPY_ASSISTANT=always keeps both).
//
// Bundle edits (2 and 3) are idempotent, ownership-marked, reconciled per file,
// written via a temp file + rename, snapshotted once to *.bak-cc-workarounds
// (emergency restore only), best-effort (they never block a launch), and
// skipped when the bundle has not changed since the last pass (cache:
// %LOCALAPPDATA%\claudemax).
//
// Use it: set the official "Claude Code" extension's
// "claudeCode.claudeProcessWrapper" setting to the full path of claudemax.exe in
// your VS Code User settings (the extension ignores Workspace and Folder values),
// then reload the window; or run claudemax.exe in place of claude in a terminal.
// The third-party "Claude Code Chat" extension uses
// "claudeCodeChat.executable.path" instead.
//
// Modes (recognized as the FIRST argument only):
//   claudemax.exe [claude args...]           terminal use: run the real claude
//   claudemax.exe <claude.exe> [args...]     process wrapper (VS Code passes the
//                                            bundled binary first)
//   claudemax.exe --launcher <bin> [args...] run <bin> with its arguments
//                                            unchanged. (The Claude Code CLI
//                                            ignores its processWrapper setting
//                                            on Windows; the mode exists for
//                                            parity and manual use.)
//   claudemax.exe --reconcile [path...]      apply/undo the bundle patches and
//                                            exit, for a SessionStart hook;
//                                            never writes to stdout
//   claudemax.exe --status [path...]         report what each installed build
//                                            needs
//   (path: an extensions folder, an extension, its webview folder, or a binary
//   inside it - for VS Code installs outside %USERPROFILE%\.vscode*\extensions,
//   e.g. one started with --extensions-dir; the VSCODE_EXTENSIONS folder is also
//   scanned when that variable is set)
//
// Toggles (environment; defaults in parentheses):
//   CC_WORKAROUNDS=0          master switch: disable every fix, revert patches (1)
//   CC_RECONCILE=0            do not read or write the webview bundle at all   (1)
//   CC_THINKING_DISPLAY       summarized | force | omitted                    (summarized)
//   CC_PATCH_CONTEXT_ICON     auto | force | 0   (1 means auto)               (auto)
//   CC_PATCH_MD_COPY=0        no copy controls / webview append               (1)
//   CC_MD_COPY_ASSISTANT      auto | always                                   (auto)
//   CC_LAUNCHER_RECONCILE=1   also reconcile bundles in --launcher mode       (0)
//   CC_SCRUB_ROUTING=1        force the default Anthropic account             (0)
//   CC_ATIS_OPTOUT=1          x-cc-atis experiment opt-out (see the README)   (0)
//   CLAUDE_REAL_BIN           full path of the real claude (claude.exe, or an
//                             npm claude.cmd), if it is not found automatically
//
// Build to a standalone .exe with vercel/pkg:
//   npm i -g pkg
//   pkg claudemax.win.js --targets node18-win-x64 --output claudemax.exe

const { execFileSync, spawnSync } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const CCWA_VERSION = "0.6.0-beta";
const isWin = process.platform === "win32";

function homeDir() {
  return process.env.USERPROFILE || process.env.HOME || "";
}

function realpathOf(p) {
  try {
    return fs.realpathSync(p);
  } catch (_) {
    return path.resolve(p);
  }
}

// The launcher's own file: the compiled exe, or this script when run under node.
const SELF = process.pkg ? realpathOf(process.execPath) : realpathOf(__filename);
function isSelf(p) {
  return realpathOf(p) === SELF;
}

// A launch target: an absolute path to an existing regular file that can run
// (Windows: an executable extension; elsewhere: an execute bit, or a claude
// name so the cross-platform tests can use .cmd shims).
function isExecFile(p) {
  try {
    if (!p || !path.isAbsolute(p)) return false;
    const st = fs.statSync(p);
    if (!st.isFile()) return false;
    if (isWin) return /\.(exe|cmd|bat|com)$/i.test(p);
    return (st.mode & 0o111) !== 0 || /[\\/]claude(\.exe|\.cmd|\.bat)?$/i.test(p);
  } catch (_) {
    return false;
  }
}

// --- Locate the real claude (native claude.exe or npm claude.cmd) ----------
function findClaude() {
  const home = homeDir();
  const appdata = process.env.APPDATA || "";
  const candidates = [
    path.join(home, ".local", "bin", "claude.exe"),
    path.join(home, ".local", "bin", "claude.cmd"),
    appdata && path.join(appdata, "npm", "claude.cmd"),
    appdata && path.join(appdata, "npm", "claude.exe"),
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(c) && !isSelf(c)) return c;
  }
  // Fall back to a PATH lookup via `where`, skipping our own executable.
  try {
    const out = execFileSync("where", ["claude"], { encoding: "utf8" });
    const hit = out
      .split(/\r?\n/)
      .map((s) => s.trim())
      .find((s) => s && /\.(exe|cmd|bat)$/i.test(s) && fs.existsSync(s) && !isSelf(s));
    if (hit) return hit;
  } catch (_) {
    /* claude not on PATH */
  }
  return null;
}

function findExecutableOnPath(name) {
  const lookup = isWin ? "where" : "which";
  try {
    const out = execFileSync(lookup, [name], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    const hit = out
      .split(/\r?\n/)
      .map((s) => s.trim())
      .find((s) => s && fs.existsSync(s));
    if (hit) return hit;
  } catch (_) {
    /* not on PATH */
  }
  return null;
}

function expandShimPath(raw, shimDir) {
  let s = raw.trim().replace(/^["']|["']$/g, "");
  s = s.replace(/%~?dp0%?/gi, shimDir + path.sep);
  s = s.replace(/%([^%]+)%/g, (m, name) => process.env[name] || m);
  return path.isAbsolute(s) ? s : path.resolve(shimDir, s);
}

function resolveShimEntrypoint(shim) {
  const shimDir = path.dirname(path.resolve(shim));
  const candidates = [
    path.join(shimDir, "node_modules", "@anthropic-ai", "claude-code", "cli.js"),
    path.resolve(shimDir, "..", "@anthropic-ai", "claude-code", "cli.js"),
    path.resolve(shimDir, "..", "node_modules", "@anthropic-ai", "claude-code", "cli.js"),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  try {
    const data = fs.readFileSync(shim, "utf8");
    const matches = data.matchAll(/(?:"([^"]+?\.js)"|'([^']+?\.js)'|([^\s"']+?\.js))/gi);
    for (const m of matches) {
      const hit = expandShimPath(m[1] || m[2] || m[3], shimDir);
      if (fs.existsSync(hit)) return hit;
    }
  } catch (_) {
    /* unreadable shim */
  }
  return null;
}

function resolveNodeForShim(shim) {
  const shimDir = path.dirname(path.resolve(shim));
  const candidates = [
    process.env.CC_NODE_BIN,
    path.join(shimDir, "node.exe"),
    path.join(shimDir, "node"),
    process.pkg ? null : process.execPath,
    findExecutableOnPath("node"),
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

function resolveClaudeInvocation(command, args) {
  if (!/\.(cmd|bat)$/i.test(command)) return { command, args };
  const cli = resolveShimEntrypoint(command);
  const node = resolveNodeForShim(command);
  if (cli && node) return { command: node, args: [cli, ...args] };
  console.error(
    "claudemax: refusing to launch unresolved .cmd/.bat shim without a shell; set CLAUDE_REAL_BIN to claude.exe or CC_NODE_BIN to node.exe"
  );
  return null;
}

// --- Mode ---------------------------------------------------------------------
const rawArgs = process.argv.slice(2);
let mode = "terminal";
let argv = rawArgs;
if (argv[0] === "--launcher" || argv[0] === "--reconcile" || argv[0] === "--status") {
  mode = argv[0].slice(2);
  argv = argv.slice(1);
}

// Runaway-loop fuse. Every launch through claudemax increments CCWA_HOPS, and
// nested sessions inherit it, so it measures nesting depth. Real nesting is a
// few levels; only a misconfiguration gets anywhere near the limit.
let hops = parseInt(process.env.CCWA_HOPS || "0", 10);
if (!Number.isFinite(hops) || hops < 0) hops = 0;
hops += 1;
process.env.CCWA_HOPS = String(hops);
if (hops > 40) {
  console.error(
    `claudemax: launch loop detected (${hops} nested launches); check CLAUDE_REAL_BIN and any processWrapper setting`
  );
  process.exit(1);
}

// Process-wrapper convention: VS Code's claudeCode.claudeProcessWrapper runs
// <wrapper> <real executable> <args>. The real executable is recognized by what
// it is (an absolute path to a runnable file), not by its name: the bundled
// ...\native-binary\claude.exe, a versioned CLI file, or a node interpreter
// followed by cli.js all qualify. A prompt or a flag never looks like that.
let wrapperBin = null;
let launchTarget = null;
if (mode === "launcher") {
  if (!argv.length || !isExecFile(argv[0])) {
    console.error(
      `claudemax --launcher: the next argument must be the absolute path of an executable (got '${argv[0] || ""}')`
    );
    process.exit(2);
  }
  if (isSelf(argv[0])) {
    console.error("claudemax --launcher: refusing to launch claudemax itself");
    process.exit(2);
  }
  launchTarget = argv[0];
  argv = argv.slice(1);
} else if (mode === "terminal" && argv.length && isExecFile(argv[0])) {
  if (isSelf(argv[0])) {
    console.error("claudemax: the first argument is claudemax itself; check your wrapper settings");
    process.exit(2);
  }
  mode = "wrapper";
  wrapperBin = argv[0];
  argv = argv.slice(1);
}

let claude = null;
if (mode === "launcher") {
  // The caller named this exact file. Never substitute another one.
  claude = launchTarget;
} else {
  const override = process.env.CLAUDE_REAL_BIN;
  if (override) {
    if (fs.existsSync(override) && !isSelf(override)) claude = override;
    else console.error(`claudemax: ignoring CLAUDE_REAL_BIN=${override} (missing, or claudemax itself)`);
  }
  if (!claude && wrapperBin) claude = wrapperBin;
  if (!claude && (mode === "terminal" || mode === "wrapper")) claude = findClaude();
}
if ((mode === "terminal" || mode === "wrapper") && !claude) {
  console.error("claudemax: could not find the real 'claude' binary; set CLAUDE_REAL_BIN");
  process.exit(1);
}

// --- Optional customizations -----------------------------------------------
//
// Raise reasoning effort - longer, more detailed summaries. Uses more tokens:
//   if (!process.env.CLAUDE_CODE_EFFORT_LEVEL) process.env.CLAUDE_CODE_EFFORT_LEVEL = "xhigh";
//
// Longer network timeout for large requests:
//   if (!process.env.API_TIMEOUT_MS) process.env.API_TIMEOUT_MS = "600000";

// --- Routing scrub + local environment -------------------------------------
// CC_SCRUB_ROUTING=1 clears third-party model-routing variables before launch so
// Claude Code always uses the default Anthropic account. Useful when you also run
// wrappers (e.g. a DeepSeek launcher) that set ANTHROPIC_BASE_URL /
// ANTHROPIC_AUTH_TOKEN / *_MODEL. Default off: leave the environment as-is.
if (process.env.CC_SCRUB_ROUTING && process.env.CC_SCRUB_ROUTING !== "0") {
  for (const k of [
    "CLAUDE_CONFIG_DIR",
    "ANTHROPIC_BASE_URL",
    "ANTHROPIC_AUTH_TOKEN",
    "ANTHROPIC_MODEL",
    "ANTHROPIC_DEFAULT_OPUS_MODEL",
    "ANTHROPIC_DEFAULT_SONNET_MODEL",
    "ANTHROPIC_DEFAULT_HAIKU_MODEL",
    "CLAUDE_CODE_SUBAGENT_MODEL",
    "ANTHROPIC_DEFAULT_OPUS_MODEL_NAME",
    "ANTHROPIC_DEFAULT_OPUS_MODEL_DESCRIPTION",
    "ANTHROPIC_DEFAULT_SONNET_MODEL_NAME",
    "ANTHROPIC_DEFAULT_SONNET_MODEL_DESCRIPTION",
    "ANTHROPIC_DEFAULT_HAIKU_MODEL_NAME",
    "ANTHROPIC_DEFAULT_HAIKU_MODEL_DESCRIPTION",
    "ANTHROPIC_DEFAULT_OPUS_MODEL_SUPPORTED_CAPABILITIES",
    "ANTHROPIC_DEFAULT_SONNET_MODEL_SUPPORTED_CAPABILITIES",
    "ANTHROPIC_DEFAULT_HAIKU_MODEL_SUPPORTED_CAPABILITIES",
  ]) {
    delete process.env[k];
  }
}

// Personal/local environment for a custom build. The marker pair below is a
// stable splice point: build.ps1 injects a private env file here before pkg
// compiles the launcher, so a personal .exe never needs hand-edited source.
// Put process.env.* assignments between the markers. They apply in every mode;
// coming after the scrub, they win over it, and coming before the feature
// defaults below, a CC_* toggle set here is honored. Example:
//   if (!process.env.CLAUDE_CODE_EFFORT_LEVEL) process.env.CLAUDE_CODE_EFFORT_LEVEL = "max";
// >>> ccwa-local-env >>>
// <<< ccwa-local-env <<<

// ===== FEATURE DEFAULTS (environment variables override) =====================
const WORKAROUNDS = process.env.CC_WORKAROUNDS || "1";
const RECONCILE = process.env.CC_RECONCILE || "1";
const PATCH_MD_COPY = process.env.CC_PATCH_MD_COPY || "1";
const LAUNCHER_RECONCILE = process.env.CC_LAUNCHER_RECONCILE || "0";

let displayValue = process.env.CC_THINKING_DISPLAY || "summarized";
if (!["summarized", "omitted", "force"].includes(displayValue)) {
  console.error(`claudemax: invalid CC_THINKING_DISPLAY=${displayValue}; using summarized`);
  displayValue = "summarized";
}

let ctxMode = process.env.CC_PATCH_CONTEXT_ICON || "auto";
if (ctxMode === "1") ctxMode = "auto";
if (!["auto", "force", "0"].includes(ctxMode)) {
  console.error(`claudemax: invalid CC_PATCH_CONTEXT_ICON=${ctxMode}; using auto`);
  ctxMode = "auto";
}

let mdAssistant = process.env.CC_MD_COPY_ASSISTANT || "auto";
if (!["auto", "always"].includes(mdAssistant)) {
  console.error(`claudemax: invalid CC_MD_COPY_ASSISTANT=${mdAssistant}; using auto`);
  mdAssistant = "auto";
}
// =============================================================================

// --- x-cc-atis experiment opt-out (OFF by default) ---------------------------
// CC_ATIS_OPTOUT=1 applies the verified 2026-07-07 mitigation for the
// server-side experiment that blanks Opus 4.8 thinking summaries (README
// "2026-07-07 update"): purge any cached x-cc-atis experiment assignment from
// the CLI config (%USERPROFILE%\.claude.json) and launch with
// CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 so the CLI cannot re-enroll this
// install. (2026-07-08 correction: DISABLE_GROWTHBOOK=1 does NOT stop
// re-enrollment - the assignment arrives via the CLI's startup bootstrap fetch,
// which only the essential-traffic-only switch blocks; measured. It stays set
// as harmless defense in depth.) Both halves are required - the env var alone
// still sends the already-cached token, and the purge alone lasts only until
// the next fetch (both measured).
//
// OFF by default, unlike the other fixes, because it is not free: it edits the
// CLI's own config file, and CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1
// restricts the CLI to essential traffic ENTIRELY - it also disables claude.ai
// Projects sync, DesignSync, /feedback, --enable-live-preview, and telemetry
// (local sessions, transcripts, and resume are unaffected). Enable it
// deliberately.
//
// Safety model matches the bundle patches: idempotent (no rewrite when nothing
// is cached), one-time backup (.claude.json.bak-cc-workarounds, only if
// absent), temp + rename write (a failed parse or write leaves the original
// untouched), best-effort (never blocks the launch). Runs only when launching.
function atisOptout() {
  try {
    if (WORKAROUNDS === "0") return;
    if (!process.env.CC_ATIS_OPTOUT || process.env.CC_ATIS_OPTOUT === "0") return;
    process.env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = "1";
    process.env.DISABLE_GROWTHBOOK = "1";
    const home = homeDir();
    if (!home) return;
    const cfg = path.join(home, ".claude.json");
    if (!fs.existsSync(cfg)) return;
    let data;
    try {
      data = JSON.parse(fs.readFileSync(cfg, "utf8"));
    } catch (_) {
      return; // unreadable or malformed -> leave the file intact
    }
    if (!data || typeof data !== "object" || Array.isArray(data)) return;
    let changed = false;
    const slots = data.clientDataCacheSlots;
    if (slots && typeof slots === "object" && !Array.isArray(slots)) {
      for (const k of Object.keys(slots)) {
        const v = slots[k];
        if (v && v.data && typeof v.data === "object" && v.data.atis != null) {
          delete slots[k];
          changed = true;
        }
      }
    }
    if (data.clientDataCache && typeof data.clientDataCache === "object" && "atis" in data.clientDataCache) {
      delete data.clientDataCache.atis;
      changed = true;
    }
    if (!changed) return; // idempotent: nothing of the experiment's is cached
    const bak = cfg + ".bak-cc-workarounds";
    if (!fs.existsSync(bak)) {
      try {
        fs.copyFileSync(cfg, bak);
      } catch (_) {
        /* best-effort backup */
      }
    }
    const tmp = cfg + ".ccatis." + process.pid;
    try {
      fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n");
      fs.renameSync(tmp, cfg); // atomic on the same volume
    } catch (_) {
      try {
        fs.unlinkSync(tmp);
      } catch (_) {
        /* nothing to clean up */
      }
    }
  } catch (_) {
    /* never block the launch */
  }
}

// --- Claude Code settings (read-only) ----------------------------------------

// A top-level boolean of a JSON settings file, or undefined when the file or
// key is missing, unreadable, or not a boolean.
function jsonBool(file, key) {
  try {
    const d = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    if (d && typeof d === "object" && !Array.isArray(d) && typeof d[key] === "boolean") return d[key];
  } catch (_) {
    /* missing or malformed */
  }
  return undefined;
}

function managedSettingsFile() {
  if (process.env.CCWA_MANAGED_SETTINGS) return process.env.CCWA_MANAGED_SETTINGS;
  if (isWin) return path.join(process.env.ProgramFiles || "C:\\Program Files", "ClaudeCode", "managed-settings.json");
  if (process.platform === "darwin") return "/Library/Application Support/ClaudeCode/managed-settings.json";
  return "/etc/claude-code/managed-settings.json";
}

// Effective showThinkingSummaries, using Claude Code's precedence (managed >
// local > project > user), limited to the sources this launch loads
// (--setting-sources). true, false, or undefined (unset).
function showThinkingSummaries(sources) {
  let v = jsonBool(managedSettingsFile(), "showThinkingSummaries");
  if (v !== undefined) return v;
  const wanted = String(sources).split(",");
  const userFile = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(homeDir(), ".claude"), "settings.json");
  for (const [source, file] of [
    ["local", path.join(".claude", "settings.local.json")],
    ["project", path.join(".claude", "settings.json")],
    ["user", userFile],
  ]) {
    if (!wanted.includes(source)) continue;
    v = jsonBool(file, "showThinkingSummaries");
    if (v !== undefined) return v;
  }
  return undefined;
}

// --- Thinking-display decision -------------------------------------------------
// A real agent run carries one of these markers:
//   - the VS Code extension: "--max-thinking-tokens N" (N > 0) + stream-json I/O;
//   - the SDK / older extensions: "--thinking adaptive" (or "enabled");
//   - headless: "-p" / "--print".
// Subcommands and probes (mcp, config, --version, ...) carry none of them.
// Nothing is injected when thinking is disabled, when the launch is transparent
// (--launcher mode or one of Claude Code's internal entrypoints), or when the
// arguments contain "--" (everything after it belongs to a nested command).
const INTERNAL_ENTRYPOINTS = [
  "--bg-pty-host",
  "--bg-spare",
  "--daemon-worker",
  "--attach-serve",
  "--chrome-native-host",
  "--preload",
  "daemon",
];
const transparent = mode === "launcher" || INTERNAL_ENTRYPOINTS.includes(argv[0]);

let haveDisplay = false,
  displayArg = "",
  runMarker = false,
  thinkingDisabled = false,
  endOfOpts = false,
  settingSources = "user,project,local";
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  const prev = i > 0 ? argv[i - 1] : "";
  if (a === "--") {
    endOfOpts = true;
    break;
  }
  if (prev === "--thinking") {
    if (a === "adaptive" || a === "enabled") runMarker = true;
    if (a === "disabled") thinkingDisabled = true;
  }
  if (prev === "--max-thinking-tokens" && a !== "0") runMarker = true;
  if (prev === "--thinking-display") displayArg = a;
  if (prev === "--setting-sources") settingSources = a;
  if (a === "--thinking-display") haveDisplay = true;
  if (a.startsWith("--thinking-display=")) {
    haveDisplay = true;
    displayArg = a.slice("--thinking-display=".length);
  }
  if (a === "--thinking=adaptive" || a === "--thinking=enabled") runMarker = true;
  if (a === "--thinking=disabled") thinkingDisabled = true;
  if (a.startsWith("--max-thinking-tokens=")) {
    const v = a.slice("--max-thinking-tokens=".length);
    if (v && v !== "0") runMarker = true;
  }
  if (a === "-p" || a === "--print") runMarker = true;
  if (a.startsWith("--setting-sources=")) settingSources = a.slice("--setting-sources=".length);
}

let thinkingAction = "none";
if (WORKAROUNDS !== "0" && !transparent && !endOfOpts && !thinkingDisabled && runMarker) {
  if (displayValue === "summarized") {
    if (!haveDisplay && showThinkingSummaries(settingSources) !== false) thinkingAction = "add";
  } else if (displayValue === "force") {
    if (!haveDisplay) thinkingAction = "add";
    else if (displayArg !== "summarized") thinkingAction = "replace";
  }
}

let args = argv.slice();
if (thinkingAction === "add") {
  args.push("--thinking-display", "summarized");
} else if (thinkingAction === "replace") {
  const out = [];
  let prevArg = "";
  for (const a of argv) {
    if (prevArg === "--thinking-display") {
      out.push("summarized");
      prevArg = "";
      continue;
    }
    out.push(a.startsWith("--thinking-display=") ? "--thinking-display=summarized" : a);
    prevArg = a;
  }
  args = out;
}

// --- Reconcile the webview bundle ----------------------------------------------
//
// context-icon feature - the context-usage component in webview/index.js. Each
// clean bundle is classified by what its code does:
//   legacy  a hard-coded guard hides the icon below 50% (<=2.1.338). Two
//           minified shapes, patched so the guard never fires:
//             if(t===0)return null;if(c>=50)return null}  (<=2.1.32x, in an if-block)
//               -> if(c>=101)return null}/*ccwa-context-icon:t:c*/
//             if(t===0)return null;if(r>=50)return null;  (2.1.326+, early return)
//               -> if(r>=101)return null;/*ccwa-context-icon:t:r*/
//           The second variable is "% of context remaining" (maxes at 100), so
//           >=101 never fires; the matched terminator is kept so undo restores
//           the exact bytes.
//   native  visibility follows claudeCode.contextUsageThreshold (2.1.339+): a
//           component with a `threshold` prop that returns null when the % used
//           is <= threshold. Left alone in auto mode. CC_PATCH_CONTEXT_ICON=force
//           rewrites its guard so the icon always shows:
//             if(t===0||i<=n)return null
//               -> if(i<0)return null/*ccwa-context-icon:native:t:i:n*/
//   other   native-unverified (the setting is wired but the component shape is
//           new), unknown (indicator present, guard not recognized), absent (no
//           indicator), ambiguous (several matches): nothing is patched, and
//           everything except native-unverified warns once.
// Maintenance: these anchors key off the guard shapes above, not component names
// or minified variable names. A new shape gets one new anchor plus a test fixture.
const ICON_IDENT = "[A-Za-z_$][A-Za-z0-9_$]*";
const ICON_OLD_RE = new RegExp(
  "if\\((" + ICON_IDENT + ")===0\\)return null;if\\((" + ICON_IDENT + ")>=50\\)return null([};])",
  "g"
);
// Groups: 1 = remaining var, 2 = terminator, 3 = first var (must match \1 order).
const ICON_MARKED_RE = new RegExp(
  "if\\((" + ICON_IDENT + ")>=101\\)return null([};])/\\*ccwa-context-icon:(" + ICON_IDENT + "):\\1\\*/",
  "g"
);
const ICON_OLD = "if(t===0)return null;if(c>=50)return null}";
const ICON_LEGACY_MARKER = "/*ccwa-context-icon*/";
const ICON_BARE = "if(c>=101)return null}";
const ICON_LEGACY_NEW_CURRENT = ICON_BARE + ICON_LEGACY_MARKER;
const ICON_LEGACY_BARE = "if(t===0)return null;if(c>=101)return null}";
// Legacy bare (metadata-less) marker on arbitrary guard names: an older
// var-agnostic write could leave the both-guards >=101 form + bare marker on a
// non-t/c build (e.g. Z/U). Match it by shape, not the fixed t/c.
const ICON_LEGACY_NEW_RE = new RegExp(
  "if\\((" + ICON_IDENT + ")===0\\)return null;if\\((" + ICON_IDENT + ")>=101\\)return null\\}/\\*ccwa-context-icon\\*/",
  "g"
);
// Native (2.1.339+). Groups: 1 = component prefix up to the guard, 2 = threshold
// prop var, 3 = context-window var, 4 = percent-used var.
const ICON_NATIVE_RE = new RegExp(
  "(function " + ICON_IDENT + "\\(\\{[^{}]*threshold:(" + ICON_IDENT + ")[^{}]*\\}\\)\\{[^{}]*)if\\((" +
    ICON_IDENT + ")===0\\|\\|(" + ICON_IDENT + ")<=\\2\\)return null",
  "g"
);
// Groups: 1 = percent-used var, 2 = context-window var, 3 = threshold var.
const ICON_NATIVE_MARKED_RE = new RegExp(
  "if\\((" + ICON_IDENT + ")<0\\)return null/\\*ccwa-context-icon:native:(" + ICON_IDENT + "):\\1:(" +
    ICON_IDENT + ")\\*/",
  "g"
);

function iconOld(firstVar, remainingVar, end = "}") {
  return `if(${firstVar}===0)return null;if(${remainingVar}>=50)return null${end}`;
}

function iconNew(firstVar, remainingVar, end = "}") {
  return `if(${remainingVar}>=101)return null${end}/*ccwa-context-icon:${firstVar}:${remainingVar}*/`;
}

function countMatches(re, data) {
  return Array.from(data.matchAll(re)).length;
}

// Classify a CLEAN (all-undone) index.js: native, legacy, both, ambiguous,
// native-unverified, unknown, or absent.
function classifyContextIcon(data) {
  const n = countMatches(ICON_NATIVE_RE, data);
  const l = countMatches(ICON_OLD_RE, data);
  if (n > 1 || l > 1) return "ambiguous";
  if (n === 1 && l === 1) return "both";
  if (n === 1) return "native";
  if (l === 1) return "legacy";
  if (data.includes("contextUsageThreshold")) return "native-unverified";
  if (data.includes("% context used")) return "unknown";
  return "absent";
}

// Apply/undo are pure string transforms, idempotent and reversible; undo keys
// off our own fingerprints only (the ownership markers, plus legacy forms an
// older version wrote).
function applyContextIconLegacy(data) {
  if (data.includes("/*ccwa-context-icon")) return data; // already marked
  if (countMatches(ICON_OLD_RE, data) !== 1) return data; // absent or ambiguous
  return data.replace(ICON_OLD_RE, (_, firstVar, remainingVar, end) => iconNew(firstVar, remainingVar, end));
}

function applyContextIconNative(data) {
  if (data.includes("/*ccwa-context-icon:native:")) return data; // already marked
  if (countMatches(ICON_NATIVE_RE, data) !== 1) return data;
  return data.replace(
    ICON_NATIVE_RE,
    (_, prefix, thresholdVar, windowVar, percentVar) =>
      `${prefix}if(${percentVar}<0)return null/*ccwa-context-icon:native:${windowVar}:${percentVar}:${thresholdVar}*/`
  );
}

function undoContextIcon(data) {
  // Marked forms go first because bare strings are prefixes of marked strings;
  // the final pass strips any leftover bare marker so apply is never wedged by an
  // unrecognized form (parity with the bash launcher).
  return data
    .replace(ICON_NATIVE_MARKED_RE, (_, percentVar, windowVar, thresholdVar) => `if(${windowVar}===0||${percentVar}<=${thresholdVar})return null`)
    .replace(ICON_MARKED_RE, (_, remainingVar, end, firstVar) => iconOld(firstVar, remainingVar, end))
    .replace(ICON_LEGACY_NEW_RE, (_, firstVar, remainingVar) => iconOld(firstVar, remainingVar))
    .split(ICON_LEGACY_NEW_CURRENT).join(ICON_OLD)
    .split(ICON_LEGACY_BARE).join(ICON_OLD)
    .split(ICON_BARE).join(ICON_OLD)
    .replace(/\)return null\}\/\*ccwa-context-icon\*\//g, ")return null}");
}

// ---- md-copy: large IIFE appended to index.js + CSS appended to index.css ----
// Bracketed by the sentinel /* cc-md-copy v1 */ ... /* /cc-md-copy v1 */ (its
// ownership marker). apply appends at END-OF-FILE; undo removes exactly that
// OPEN..CLOSE block (marker-scoped, keeps any bytes after CLOSE), so it composes
// with context-icon regardless of ordering. The block is byte-identical to the
// bash/python deliveries. MD_COPY_JS / MD_COPY_CSS are GENERATED by
// tools/gen-embeds (CI drift check: tools/gen-embeds --check); do not edit.
const MD_OPEN = "/* cc-md-copy v1 */";
const MD_CLOSE = "/* /cc-md-copy v1 */";
// >>>CCWA-MD-COPY-EMBED>>> (generated by tools/gen-embeds; do not edit)
const MD_COPY_JS = "/* cc-md-copy: per-message and whole-conversation copy (Markdown) for the\n * Claude Code VS Code webview. Self-contained IIFE appended to webview/index.js.\n * Each control is a single clipboard icon that flips to a checkmark for ~2s when a\n * copy actually succeeds (no text label, no menu). Additive and read-only w.r.t.\n * app state; keyed on stable CSS-module class prefixes, so it fails safe (controls\n * simply do not appear) if a prefix moves.\n * Payload rev 2 (2026-12): on assistant replies that already carry Claude Code's\n * native per-message copy button (extension 2.1.339+), no extra control is added.\n * Exposes its pure functions for node unit tests; boot()s only in a real webview. */\n/* Leading ';' so that, appended after the bundle, this IIFE can never be parsed as\n * a call on the bundle's final expression if it lacks a trailing semicolon (ASI\n * safety across extension builds). */\n;(function () {\n  \"use strict\";\n\n  var CONTROL_PREFIX = \"cc-md-copy\"; // every injected node's class starts with this\n  var USER_BUBBLE = '[class*=\"userMessageContainer_\"]';\n  // Assistant message wrapper. Verified on 2.1.170: the render emits exactly one\n  // `data-testid=\"assistant-message\"` div per assistant turn, with the rating\n  // widget and content blocks as its children. (The earlier `[data-message-rating]`\n  // was WRONG: that attribute sits on the nested rating control, which is also only\n  // rendered behind an experiment+analytics gate.) Re-pinned in Task 6.\n  var ASSISTANT_BUBBLE = '[data-testid=\"assistant-message\"]';\n  var MESSAGES_CONTAINER = '[class*=\"messagesContainer_\"]'; // e.g. '[class*=\"timeline_\"]'; \"\" -> observe document.body\n  // Optional narrowing only. MUST be a single wrapper around ALL content blocks,\n  // not a per-block class (a turn has multiple blocks). \"\" -> use the bubble itself\n  // (already aggregates all blocks; sanitizeClone is the correctness gate).\n  var ASSISTANT_CONTENT = \"\";\n  var FEEDBACK_MS = 2000; // how long the checkmark shows after a successful copy\n  // Assistant replies: \"auto\" defers to Claude Code's native per-message copy button\n  // when the reply already has one; \"always\" adds ours regardless. The installer\n  // (launcher / add-md-copy.py) rewrites this exact line for \"always\".\n  var ASSISTANT_MODE = \"auto\";\n  // Native per-message copy controls (2.1.339+: \"Copy response\" / \"Copy message\" in\n  // the reply's action row). Any match inside an assistant bubble counts.\n  var NATIVE_COPY = '[data-message-actions] button, [data-answer-actions] button, ' +\n    '[class*=\"copyResponseButton_\"], button[aria-label^=\"Copy response\"], button[aria-label^=\"Copy message\"]';\n\n  // ---- HTML -> Markdown (DOM walk) -------------------------------------------\n  // Uses only: nodeType, tagName, childNodes, textContent, getAttribute, className.\n  function htmlToMarkdown(root) {\n    // Longest run of consecutive backticks in s, so a code delimiter/fence can be\n    // chosen longer than anything inside it (else ``` in the content closes early).\n    function backtickRun(s) {\n      var max = 0, cur = 0;\n      for (var i = 0; i < s.length; i++) {\n        if (s.charAt(i) === \"`\") { cur++; if (cur > max) max = cur; } else cur = 0;\n      }\n      return max;\n    }\n    function fence(s, min) { var n = backtickRun(s) + 1; if (n < min) n = min; return new Array(n + 1).join(\"`\"); }\n    function inline(node) {\n      var out = \"\";\n      var kids = node.childNodes || [];\n      for (var i = 0; i < kids.length; i++) {\n        var c = kids[i];\n        if (c.nodeType === 3) { out += c.textContent || \"\"; continue; }\n        if (c.nodeType !== 1) continue;\n        var tag = (c.tagName || \"\").toUpperCase();\n        if (tag === \"BR\") out += \"\\n\";\n        else if (tag === \"STRONG\" || tag === \"B\") out += \"**\" + inline(c) + \"**\";\n        else if (tag === \"EM\" || tag === \"I\") out += \"*\" + inline(c) + \"*\";\n        else if (tag === \"DEL\" || tag === \"S\") out += \"~~\" + inline(c) + \"~~\";\n        else if (tag === \"CODE\") {\n          var ct = c.textContent || \"\";\n          var d = fence(ct, 1);\n          // CommonMark strips one leading+trailing space, so pad when an edge is a\n          // backtick to keep it from merging with the delimiter.\n          var p = (ct.charAt(0) === \"`\" || ct.charAt(ct.length - 1) === \"`\") ? \" \" : \"\";\n          out += d + p + ct + p + d;\n        }\n        else if (tag === \"A\") {\n          var href = c.getAttribute ? c.getAttribute(\"href\") : null;\n          var t = inline(c);\n          out += href ? \"[\" + t + \"](\" + href + \")\" : t;\n        } else out += inline(c); // unknown inline wrapper: keep text, drop tag\n      }\n      return out;\n    }\n    function langOf(codeEl) {\n      var cls = \"\";\n      if (codeEl) cls = (codeEl.getAttribute && codeEl.getAttribute(\"class\")) || codeEl.className || \"\";\n      var m = /language-([A-Za-z0-9+#.\\-]+)/.exec(cls || \"\");\n      return m ? m[1] : \"\";\n    }\n    function findChildTag(node, tag) {\n      var kids = node.childNodes || [];\n      for (var i = 0; i < kids.length; i++) {\n        if (kids[i].nodeType === 1 && (kids[i].tagName || \"\").toUpperCase() === tag) return kids[i];\n      }\n      return null;\n    }\n    function list(node, ordered, depth) {\n      var out = \"\", n = 1;\n      var kids = node.childNodes || [];\n      for (var i = 0; i < kids.length; i++) {\n        var li = kids[i];\n        if (li.nodeType !== 1 || (li.tagName || \"\").toUpperCase() !== \"LI\") continue;\n        var marker = ordered ? n++ + \". \" : \"- \";\n        var indent = new Array(depth + 1).join(\"  \");\n        var lead = \"\", nested = \"\";\n        var lk = li.childNodes || [];\n        for (var j = 0; j < lk.length; j++) {\n          var ch = lk[j];\n          var ct = ch.nodeType === 1 ? (ch.tagName || \"\").toUpperCase() : \"\";\n          if (ct === \"UL\") nested += list(ch, false, depth + 1);\n          else if (ct === \"OL\") nested += list(ch, true, depth + 1);\n          else if (ch.nodeType === 3) lead += ch.textContent || \"\";\n          else lead += inline(ch);\n        }\n        out += indent + marker + lead.trim() + \"\\n\" + nested;\n      }\n      return out;\n    }\n    function table(node) {\n      var rows = [];\n      (function collect(container) {\n        var kids = container.childNodes || [];\n        for (var i = 0; i < kids.length; i++) {\n          var c = kids[i];\n          if (c.nodeType !== 1) continue;\n          var t = (c.tagName || \"\").toUpperCase();\n          if (t === \"THEAD\" || t === \"TBODY\" || t === \"TFOOT\") collect(c);\n          else if (t === \"TR\") {\n            var cells = [], cc = c.childNodes || [];\n            for (var j = 0; j < cc.length; j++) {\n              var d = cc[j];\n              if (d.nodeType !== 1) continue;\n              var dt = (d.tagName || \"\").toUpperCase();\n              if (dt === \"TH\" || dt === \"TD\") cells.push(inline(d).trim());\n            }\n            rows.push(cells);\n          }\n        }\n      })(node);\n      if (!rows.length) return \"\";\n      var head = rows[0], body = rows.slice(1);\n      var sep = head.map(function () { return \"---\"; });\n      var out = \"| \" + head.join(\" | \") + \" |\\n| \" + sep.join(\" | \") + \" |\\n\";\n      for (var k = 0; k < body.length; k++) out += \"| \" + body[k].join(\" | \") + \" |\\n\";\n      return out;\n    }\n    function block(node) {\n      var out = \"\";\n      var kids = node.childNodes || [];\n      for (var i = 0; i < kids.length; i++) {\n        var c = kids[i];\n        if (c.nodeType === 3) { if ((c.textContent || \"\").trim()) out += c.textContent; continue; }\n        if (c.nodeType !== 1) continue;\n        var tag = (c.tagName || \"\").toUpperCase();\n        if (/^H[1-6]$/.test(tag)) out += new Array(+tag[1] + 1).join(\"#\") + \" \" + inline(c).trim() + \"\\n\\n\";\n        else if (tag === \"P\") out += inline(c).trim() + \"\\n\\n\";\n        else if (tag === \"UL\") out += list(c, false, 0) + \"\\n\";\n        else if (tag === \"OL\") out += list(c, true, 0) + \"\\n\";\n        else if (tag === \"PRE\") {\n          var code = findChildTag(c, \"CODE\");\n          var lang = langOf(code || c);\n          var body = (code || c).textContent || \"\";\n          var f = fence(body, 3);\n          out += f + lang + \"\\n\" + body.replace(/\\n$/, \"\") + \"\\n\" + f + \"\\n\\n\";\n        } else if (tag === \"BLOCKQUOTE\") {\n          var inner = block(c).trim().split(\"\\n\").map(function (l) { return \"> \" + l; }).join(\"\\n\");\n          out += inner + \"\\n\\n\";\n        } else if (tag === \"DETAILS\") out += block(c).trim() + \"\\n\\n\";\n        else if (tag === \"SUMMARY\") out += inline(c).trim() + \"\\n\\n\";\n        else if (tag === \"HR\") out += \"---\\n\\n\";\n        else if (tag === \"TABLE\") out += table(c) + \"\\n\";\n        else if (tag === \"BR\") out += \"\\n\";\n        else if (tag === \"STRONG\" || tag === \"B\" || tag === \"EM\" || tag === \"I\" ||\n                 tag === \"A\" || tag === \"CODE\" || tag === \"DEL\" || tag === \"S\")\n          out += inline(c) + \"\\n\\n\";\n        else out += block(c); // unknown wrapper: recurse (drop tag, keep content)\n      }\n      return out;\n    }\n    // block() dispatches on each CHILD's tag, treating the passed node as a plain\n    // container. Wrap root in a one-off container so root's OWN tag is dispatched\n    // too: callers pass either the bubble container (its block children render) or\n    // a single block element like <pre>/<ul>/<table> (now handled, not flattened).\n    return block({ childNodes: [root] }).replace(/\\n{3,}/g, \"\\n\\n\").trim();\n  }\n\n  // ---- pure helpers ----------------------------------------------------------\n  function hasPrefix(node, prefix) {\n    if (node.nodeType !== 1 || typeof node.className !== \"string\") return false;\n    var parts = node.className.split(/\\s+/);\n    for (var i = 0; i < parts.length; i++) if (parts[i].indexOf(prefix) === 0) return true;\n    return false;\n  }\n\n  // Class-prefix hooks for non-content chrome that renders *inside* an assistant\n  // bubble (verified on 2.1.170; Task 6 re-pins these). Tool blocks are excluded\n  // from message copy; thinking summaries are visible content and must remain\n  // copyable. unknownContent_ is the renderer's fallback for unrecognized block\n  // types, so stripping it makes a *future* block type fail safe to excluded rather\n  // than leaking \"Unsupported content\" into the copy. Re-pin if a prefix moves.\n  var CHROME_PREFIXES = [\"toolUse_\", \"toolResult_\", \"toolReference_\", \"unknownContent_\"];\n\n  // True for any node that must never appear in copied output: our own controls,\n  // the rating widget (`data-message-rating` + its \"Thanks for your feedback\"\n  // text), any button (copy-code chrome), and the excluded content blocks above.\n  function isChrome(node) {\n    if (node.nodeType !== 1) return false;\n    if ((node.tagName || \"\").toUpperCase() === \"BUTTON\") return true;\n    if (node.getAttribute && node.getAttribute(\"data-message-rating\") !== null) return true;\n    if (hasPrefix(node, CONTROL_PREFIX)) return true;\n    for (var i = 0; i < CHROME_PREFIXES.length; i++) if (hasPrefix(node, CHROME_PREFIXES[i])) return true;\n    return false;\n  }\n\n  // Deep-clone `contentNode`, then strip every chrome node so copied output is the\n  // message's text content only. This is a CORRECTNESS GATE, not cosmetic: the\n  // default content node is the whole bubble (all content-block siblings, so multi-\n  // block assistant turns are captured), and this strip-list is the only thing\n  // keeping the rating widget and excluded tool/fallback blocks out of the copy.\n  function sanitizeClone(contentNode) {\n    var clone = contentNode.cloneNode(true);\n    (function strip(node) {\n      var kids = Array.prototype.slice.call(node.childNodes || []);\n      for (var i = 0; i < kids.length; i++) {\n        var c = kids[i];\n        if (c.nodeType === 1 && isChrome(c)) { node.removeChild(c); continue; }\n        if (c.nodeType === 1) strip(c);\n      }\n    })(clone);\n    return clone;\n  }\n\n  function hasCopyableContent(contentNode, role) {\n    function walk(node) {\n      if (!node) return false;\n      if (node.nodeType === 3) return !!(node.textContent || \"\").trim();\n      if (node.nodeType !== 1) return false;\n      if (isChrome(node)) return false;\n      var kids = node.childNodes || [];\n      for (var i = 0; i < kids.length; i++) if (walk(kids[i])) return true;\n      return false;\n    }\n    return walk(contentNode);\n  }\n\n  function classifyBubble(node) {\n    if (node.nodeType !== 1) return null;\n    if (hasPrefix(node, \"userMessageContainer_\")) return \"user\";\n    if (node.getAttribute && node.getAttribute(\"data-testid\") === \"assistant-message\") return \"assistant\";\n    return null;\n  }\n\n  // Build the whole-conversation markdown from an ordered list of bubbles.\n  // `contentOf(bubble)` resolves the content node (default: the bubble itself, so\n  // every content block is included; sanitizeClone drops chrome); a default is\n  // provided for tests.\n  function conversationToMarkdown(bubbles, contentOf) {\n    contentOf = contentOf || function (b) { return b; };\n    var parts = [];\n    for (var i = 0; i < bubbles.length; i++) {\n      var role = classifyBubble(bubbles[i]);\n      if (!role) continue;\n      var clean = sanitizeClone(contentOf(bubbles[i]));\n      var body = role === \"assistant\" ? htmlToMarkdown(clean) : (clean.textContent || \"\").trim();\n      if (!body) continue;\n      parts.push((role === \"user\" ? \"## User\" : \"## Assistant\") + \"\\n\\n\" + body);\n    }\n    return parts.join(\"\\n\\n\") + (parts.length ? \"\\n\" : \"\");\n  }\n\n  // ---- exports (node tests) / boot (real webview) ----------------------------\n  if (typeof document !== \"undefined\") {\n    boot();\n  } else if (typeof module !== \"undefined\" && module.exports) {\n    module.exports = { htmlToMarkdown: htmlToMarkdown, sanitizeClone: sanitizeClone,\n                       classifyBubble: classifyBubble, conversationToMarkdown: conversationToMarkdown,\n                       hasCopyableContent: hasCopyableContent, copyText: copyText,\n                       hasNativeCopy: hasNativeCopy, wantsControl: wantsControl };\n  }\n\n  // ---- live-webview wiring (runs only when a document exists) ----------------\n  function qs(node, sel) { try { return sel && node.querySelector ? node.querySelector(sel) : null; } catch (_) { return null; } }\n  function qsa(sel) { try { return Array.prototype.slice.call(document.querySelectorAll(sel)); } catch (_) { return []; } }\n\n  // The content node to convert/copy: the optional ASSISTANT_CONTENT wrapper if\n  // pinned and present, else the bubble itself. The bubble already contains every\n  // content-block sibling of a multi-block turn, and sanitizeClone strips the\n  // chrome (rating widget, tool/unknown blocks, buttons, our controls)\n  // either way -- so this is a narrowing, never the thing that guarantees\n  // correctness.\n  function contentNodeOf(bubble, role) {\n    if (role === \"assistant\" && ASSISTANT_CONTENT) {\n      var n = qs(bubble, ASSISTANT_CONTENT);\n      if (n) return n;\n    }\n    return bubble;\n  }\n\n  // Copy `s` via a synchronous execCommand(\"copy\") on an off-screen textarea, and\n  // report whether it actually happened. Done first (and synchronously) because it\n  // runs inside the click gesture and works whether or not the page is a secure\n  // context -- so it covers remote / code-server, where the async Clipboard API is\n  // simply absent. Restores the prior selection/focus so it is invisible.\n  function execCopy(s) {\n    try {\n      if (typeof document === \"undefined\" || !document.createElement) return false;\n      var prev = document.activeElement || null;\n      var sel = document.getSelection ? document.getSelection() : null;\n      var saved = (sel && sel.rangeCount) ? sel.getRangeAt(0) : null;\n      var ta = document.createElement(\"textarea\");\n      ta.value = s;\n      ta.setAttribute(\"readonly\", \"\");\n      ta.style.position = \"fixed\";\n      ta.style.top = \"-1000px\";\n      ta.style.left = \"0\";\n      ta.style.opacity = \"0\";\n      (document.body || document.documentElement).appendChild(ta);\n      ta.focus();\n      ta.select();\n      var ok = false;\n      try { ok = document.execCommand(\"copy\"); } catch (_) { ok = false; }\n      if (ta.parentNode) ta.parentNode.removeChild(ta);\n      if (saved && sel) { try { sel.removeAllRanges(); sel.addRange(saved); } catch (_) {} }\n      if (prev && prev.focus) { try { prev.focus(); } catch (_) {} }\n      return !!ok;\n    } catch (_) { return false; }\n  }\n\n  // Copy `text` and resolve to whether the copy ACTUALLY happened, so callers only\n  // show success on a real copy -- never a false \"copied\" (the original bug:\n  // navigator.clipboard was undefined in the webview, the code fell through to\n  // Promise.resolve(), and the UI claimed success while nothing was written). Empty\n  // text is a non-copy -> false. execCommand first (gesture-safe, secure-context-\n  // independent); the async Clipboard API is the fallback. Never throws.\n  function copyText(text) {\n    var s = (text == null) ? \"\" : String(text);\n    if (!s) return Promise.resolve(false);\n    if (execCopy(s)) return Promise.resolve(true);\n    try {\n      if (typeof navigator !== \"undefined\" && navigator.clipboard && navigator.clipboard.writeText) {\n        return navigator.clipboard.writeText(s).then(\n          function () { return true; },\n          function () { return false; }\n        );\n      }\n    } catch (_) {}\n    return Promise.resolve(false);\n  }\n\n  function bubbleMarkdown(bubble, role) {\n    var clean = sanitizeClone(contentNodeOf(bubble, role));\n    return role === \"assistant\" ? htmlToMarkdown(clean) : (clean.textContent || \"\").trim();\n  }\n\n  // Inline SVG icons (currentColor, ~14px). Set via innerHTML on our own buttons\n  // only; the markup never reaches copied content (sanitizeClone drops our nodes).\n  var ICON_COPY = '<svg width=\"14\" height=\"14\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><rect x=\"9\" y=\"9\" width=\"13\" height=\"13\" rx=\"2\" ry=\"2\"></rect><path d=\"M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1\"></path></svg>';\n  var ICON_CHECK = '<svg width=\"14\" height=\"14\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><polyline points=\"20 6 9 17 4 12\"></polyline></svg>';\n\n  // Flip the button to a checkmark for FEEDBACK_MS, then restore. Idempotent across\n  // rapid clicks (any pending restore is cleared first).\n  function showCopied(btn) {\n    try {\n      if (btn.__ccTimer) clearTimeout(btn.__ccTimer);\n      btn.classList.add(CONTROL_PREFIX + \"-ok\");\n      btn.innerHTML = ICON_CHECK;\n      btn.__ccTimer = setTimeout(function () {\n        try { btn.classList.remove(CONTROL_PREFIX + \"-ok\"); btn.innerHTML = ICON_COPY; } catch (_) {}\n        btn.__ccTimer = null;\n      }, FEEDBACK_MS);\n    } catch (_) {}\n  }\n\n  // Build a single control: one clipboard-icon button. `onCopy()` is invoked\n  // synchronously on click (so the copy stays inside the user gesture) and must\n  // return a Promise<boolean>; the checkmark shows only when it resolves true. All\n  // nodes carry the CONTROL_PREFIX class so sanitizeClone strips them from copies.\n  function buildControl(onCopy, title) {\n    var wrap = document.createElement(\"span\");\n    wrap.className = CONTROL_PREFIX;\n    var btn = document.createElement(\"button\");\n    btn.type = \"button\";\n    btn.className = CONTROL_PREFIX + \"-btn\";\n    btn.title = title || \"Copy as Markdown\";\n    btn.setAttribute(\"aria-label\", btn.title);\n    btn.innerHTML = ICON_COPY;\n    var busy = false;\n    btn.addEventListener(\"click\", function (e) {\n      e.stopPropagation();\n      if (busy) return;\n      busy = true;\n      var p;\n      try { p = onCopy(); } catch (_) { p = false; }\n      Promise.resolve(p).then(\n        function (ok) { busy = false; if (ok) showCopied(btn); },\n        function () { busy = false; }\n      );\n    });\n    wrap.appendChild(btn);\n    return wrap;\n  }\n\n  // True when the bubble already carries a native per-message copy button.\n  function hasNativeCopy(bubble) {\n    try { return !!(bubble && bubble.querySelector && bubble.querySelector(NATIVE_COPY)); } catch (_) { return false; }\n  }\n\n  // Whether this bubble should carry our control: it has copyable content, and it is\n  // not an assistant reply whose native copy button already covers it (auto mode).\n  function wantsControl(bubble, role) {\n    if (role === \"assistant\" && ASSISTANT_MODE !== \"always\" && hasNativeCopy(bubble)) return false;\n    return hasCopyableContent(contentNodeOf(bubble, role), role);\n  }\n\n  function decorate(bubble) {\n    try {\n      var role = classifyBubble(bubble);\n      if (!role) return;\n      // Idempotent: keep exactly one control. A React re-render of the bubble can\n      // leave a stale control behind or transiently defeat an \"already decorated\"\n      // guard, which is what produced duplicate rows of buttons; prune any extras\n      // every sweep and only add one when none remain. A bubble that no longer\n      // wants a control (no content, or the native button appeared) loses ours.\n      var existing = bubble.querySelectorAll ? bubble.querySelectorAll(\".\" + CONTROL_PREFIX) : null;\n      if (!wantsControl(bubble, role)) {\n        if (existing && existing.length) {\n          for (var j = existing.length - 1; j >= 0; j--) {\n            if (existing[j] && existing[j].parentNode) existing[j].parentNode.removeChild(existing[j]);\n          }\n        }\n        return;\n      }\n      if (existing && existing.length) {\n        for (var i = existing.length - 1; i >= 1; i--) {\n          if (existing[i] && existing[i].parentNode) existing[i].parentNode.removeChild(existing[i]);\n        }\n        return;\n      }\n      var control = buildControl(function () {\n        return copyText(bubbleMarkdown(bubble, role));\n      }, \"Copy as Markdown\");\n      bubble.appendChild(control);\n    } catch (_) {}\n  }\n\n  function copyConversation() {\n    var bubbles = qsa(USER_BUBBLE + \",\" + ASSISTANT_BUBBLE);\n    return copyText(conversationToMarkdown(bubbles, function (b) {\n      return contentNodeOf(b, classifyBubble(b));\n    }));\n  }\n\n  // A single floating \"Copy conversation\" icon, present only while a conversation\n  // is open (so it never clutters the history-list view). Pinned top-right by CSS,\n  // clear of the chat input at the bottom; the most-recent-prompt sticky header\n  // sits to its left.\n  function installConversationControl() {\n    try {\n      var existing = qs(document, \".\" + CONTROL_PREFIX + \"-conversation\");\n      var hasMessages = qsa(USER_BUBBLE + \",\" + ASSISTANT_BUBBLE).length > 0;\n      if (!hasMessages) {\n        if (existing && existing.parentNode) existing.parentNode.removeChild(existing);\n        return;\n      }\n      if (existing) return;\n      var bar = document.createElement(\"div\");\n      bar.className = CONTROL_PREFIX + \"-conversation\";\n      bar.appendChild(buildControl(copyConversation, \"Copy conversation\"));\n      document.body.appendChild(bar);\n    } catch (_) {}\n  }\n\n  function sweep() {\n    var b = qsa(USER_BUBBLE + \",\" + ASSISTANT_BUBBLE);\n    for (var i = 0; i < b.length; i++) decorate(b[i]);\n    installConversationControl();\n  }\n\n  function boot() {\n    try {\n      var target = (MESSAGES_CONTAINER && qs(document, MESSAGES_CONTAINER)) || document.body;\n      sweep();\n      if (typeof MutationObserver === \"undefined\") return;\n      var obs = new MutationObserver(function () { sweep(); });\n      obs.observe(target, { childList: true, subtree: true });\n    } catch (_) {}\n  }\n})();\n";
const MD_COPY_CSS = ".cc-md-copy {\n  display: inline-flex;\n  align-items: center;\n  vertical-align: middle;\n  margin-left: 6px;\n}\n.cc-md-copy-btn {\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  padding: 2px;\n  color: var(--vscode-foreground);\n  background: transparent;\n  border: none;\n  border-radius: 4px;\n  cursor: pointer;\n  opacity: 0.6;\n}\n.cc-md-copy-btn svg {\n  display: block;\n  width: 14px;\n  height: 14px;\n}\n.cc-md-copy-btn:hover {\n  opacity: 1;\n  background: var(--vscode-toolbar-hoverBackground, rgba(128, 128, 128, 0.15));\n}\n/* Success state: the icon is a green checkmark for a moment after a real copy. */\n.cc-md-copy-btn.cc-md-copy-ok,\n.cc-md-copy-btn.cc-md-copy-ok:hover {\n  opacity: 1;\n  color: var(--vscode-charts-green, var(--vscode-testing-iconPassed, #89d185));\n  background: transparent;\n}\n/* Whole-conversation copy: a single floating icon pinned to the top-right corner,\n   clear of the chat input at the bottom. Shown only while a conversation is open\n   (the IIFE adds/removes it). Nudge top/right here if it crowds the sticky header. */\n.cc-md-copy-conversation {\n  position: fixed;\n  top: 26px;\n  right: 4px;\n  z-index: 30;\n  display: inline-flex;\n  padding: 2px;\n  background: var(--vscode-editorWidget-background);\n  border: 1px solid var(--vscode-widget-border, transparent);\n  border-radius: 6px;\n  opacity: 0.85;\n}\n.cc-md-copy-conversation .cc-md-copy {\n  margin-left: 0;\n}\n.cc-md-copy-conversation:hover {\n  opacity: 1;\n}\n";
// <<<CCWA-MD-COPY-EMBED<<<

// The JS payload with CC_MD_COPY_ASSISTANT applied: "always" rewrites the single
// ASSISTANT_MODE line (same edit as the bash and python deliveries).
function mdCopyPayload(kind) {
  if (kind === "css") return MD_COPY_CSS;
  if (mdAssistant === "always") {
    return MD_COPY_JS.replace(/^  var ASSISTANT_MODE = "auto";$/m, '  var ASSISTANT_MODE = "always";');
  }
  return MD_COPY_JS;
}

function mdBlock(payload) {
  return "\n" + MD_OPEN + "\n" + payload.replace(/\n+$/, "") + "\n" + MD_CLOSE + "\n";
}
function applyMdCopy(data, payload) {
  if (data.indexOf(MD_OPEN) !== -1) return data; // already applied
  if (!payload) return data; // embed not generated -> no-op
  return data + mdBlock(payload);
}
function undoMdCopy(data) {
  // Marker-scoped block removal (same algorithm as the bash/python deliveries):
  // remove exactly our OPEN..CLOSE block plus the separator newline apply added,
  // and KEEP any bytes after CLOSE. This makes undo independent of file ordering,
  // so it composes with context-icon and any future end-of-file append feature.
  const oi = data.indexOf(MD_OPEN);
  if (oi === -1) return data; // nothing of ours
  const ci = data.indexOf(MD_CLOSE, oi);
  if (ci === -1) return data; // malformed (open without close) -> leave file intact
  const start = oi > 0 && data.charAt(oi - 1) === "\n" ? oi - 1 : oi; // drop the separator newline
  let end = ci + MD_CLOSE.length;
  if (data.charAt(end) === "\n") end += 1; // drop the one trailing newline apply added
  return data.slice(0, start) + data.slice(end);
}

function featureEnabled(id) {
  if (WORKAROUNDS === "0") return false;
  if (id === "context-icon") return ctxMode !== "0";
  if (id === "md-copy") return PATCH_MD_COPY !== "0";
  return false;
}

// Reconcile one file: undo every known feature (reverse order), re-apply the
// enabled ones (forward order: context-icon in place, then md-copy appended), and
// write only when the bytes change. Returns true when the file ends up in the
// desired state (or does not exist), false when reading or writing failed.
function reconcileFile(file, kind) {
  try {
    if (!fs.existsSync(file)) return true;
    let current;
    try {
      current = fs.readFileSync(file, "utf8");
    } catch (_) {
      return false; // not readable
    }
    let base = undoMdCopy(current);
    if (kind === "js") base = undoContextIcon(base);
    let desired = base;
    if (kind === "js" && featureEnabled("context-icon")) {
      const state = classifyContextIcon(base);
      if (state === "legacy" || (ctxMode === "force" && state === "both")) desired = applyContextIconLegacy(desired);
      if (ctxMode === "force" && (state === "native" || state === "both")) desired = applyContextIconNative(desired);
      if (state === "unknown") console.error(`claudemax: context-icon anchor not found in ${file} (extension changed?); skipping`);
      else if (state === "absent") console.error(`claudemax: context-icon anchor not found in ${file} (no context indicator in this build); skipping`);
      else if (state === "ambiguous") console.error(`claudemax: context-icon guard is ambiguous in ${file} (several matches); skipping`);
      else if (state === "native-unverified" && ctxMode === "force") {
        console.error(`claudemax: CC_PATCH_CONTEXT_ICON=force, but the native guard in ${file} is not a recognized shape; skipping`);
      }
    }
    if (featureEnabled("md-copy")) desired = applyMdCopy(desired, mdCopyPayload(kind));
    if (desired === current) return true; // idempotent: nothing to write
    const bak = file + ".bak-cc-workarounds";
    if (!fs.existsSync(bak)) {
      try {
        fs.writeFileSync(bak, base); // pristine snapshot, emergency-only
      } catch (_) {
        /* best-effort backup */
      }
    }
    const tmp = file + ".ccpatch." + process.pid;
    try {
      fs.writeFileSync(tmp, desired);
      try {
        fs.chmodSync(tmp, fs.statSync(file).mode & 0o7777); // keep the file's mode
      } catch (_) {
        /* best-effort */
      }
      fs.renameSync(tmp, file); // atomic on the same volume
      return true;
    } catch (_) {
      try {
        fs.unlinkSync(tmp);
      } catch (_) {
        /* nothing to clean up */
      }
      return false;
    }
  } catch (_) {
    return false; // never block the launch
  }
}

// --- Reconcile cache (stamps) ----------------------------------------------------
function stampFile(dir) {
  const root = isWin
    ? path.join(process.env.LOCALAPPDATA || path.join(homeDir(), "AppData", "Local"), "claudemax", "stamps")
    : path.join(process.env.XDG_CACHE_HOME || path.join(homeDir(), ".cache"), "claudemax", "stamps");
  return path.join(root, crypto.createHash("sha1").update(dir).digest("hex").slice(0, 16));
}

function fileSum(p) {
  try {
    return crypto.createHash("sha1").update(fs.readFileSync(p)).digest("hex");
  } catch (_) {
    return "none";
  }
}

let launcherSig = null;
function launcherSignature() {
  if (launcherSig === null) {
    try {
      const st = fs.statSync(process.pkg ? process.execPath : __filename);
      launcherSig = `${CCWA_VERSION}:${st.size}:${Math.floor(st.mtimeMs)}`;
    } catch (_) {
      launcherSig = CCWA_VERSION;
    }
  }
  return launcherSig;
}

function dirKey(dir) {
  return [
    "js=" + fileSum(path.join(dir, "index.js")),
    "css=" + fileSum(path.join(dir, "index.css")),
    "w=" + WORKAROUNDS,
    "c=" + ctxMode,
    "m=" + PATCH_MD_COPY,
    "a=" + mdAssistant,
    "l=" + launcherSignature(),
  ].join(" ");
}

function reconcileDir(dir) {
  const js = path.join(dir, "index.js");
  const css = path.join(dir, "index.css");
  if (!fs.existsSync(js) && !fs.existsSync(css)) return;
  const sf = stampFile(dir);
  try {
    if (fs.readFileSync(sf, "utf8") === dirKey(dir)) return; // unchanged since the last pass
  } catch (_) {
    /* no stamp yet */
  }
  const okJs = reconcileFile(js, "js");
  const okCss = reconcileFile(css, "css");
  if (!okJs || !okCss) return;
  try {
    fs.mkdirSync(path.dirname(sf), { recursive: true });
    const tmp = sf + "." + process.pid;
    fs.writeFileSync(tmp, dirKey(dir));
    fs.renameSync(tmp, sf);
  } catch (_) {
    /* caching is optional */
  }
}

// Most precise target: walk up from the binary the extension handed us (its
// bundled resources\native-binary\claude.exe) to a dir named
// anthropic.claude-code-*.
function extensionRootFromBinary(binPath) {
  try {
    let d = path.dirname(path.resolve(binPath));
    let prev = null;
    while (d && d !== prev) {
      if (/^anthropic\.claude-code-/i.test(path.basename(d))) return d;
      prev = d;
      d = path.dirname(d);
    }
  } catch (_) {
    /* ignore */
  }
  return null;
}

function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch (_) {
    return false;
  }
}

// The anthropic.claude-code-* webview dirs directly inside an extensions dir.
function extensionsIn(base) {
  let entries;
  try {
    entries = fs.readdirSync(base);
  } catch (_) {
    return []; // dir doesn't exist
  }
  return entries
    .sort()
    .filter((name) => /^anthropic\.claude-code-/i.test(name))
    .map((name) => path.join(base, name, "webview"))
    .filter(isDir);
}

// Webview dirs for one seed path: a binary inside an extension (walk up to the
// dir named anthropic.claude-code-*), an extension root, its webview dir, or an
// extensions dir holding anthropic.claude-code-* folders.
function seedWebviews(seed) {
  const s = path.resolve(seed);
  if (isDir(s)) {
    if (path.basename(s).toLowerCase() === "webview") return fs.existsSync(path.join(s, "index.js")) ? [s] : [];
    if (isDir(path.join(s, "webview"))) return [path.join(s, "webview")];
    return extensionsIn(s);
  }
  const root = extensionRootFromBinary(s);
  return root && isDir(path.join(root, "webview")) ? [path.join(root, "webview")] : [];
}

// Webview dirs to reconcile, deduplicated: the seeds first (the extension that
// owns the binary being launched, or paths given to --reconcile / --status),
// then every install under this user's VS Code dirs and %VSCODE_EXTENSIONS%.
function webviewDirs(seeds) {
  const dirs = [];
  const add = (d) => {
    if (!dirs.includes(d)) dirs.push(d);
  };
  for (const seed of seeds) if (seed) seedWebviews(seed).forEach(add);
  const home = homeDir();
  for (const base of [
    path.join(home, ".vscode", "extensions"),
    path.join(home, ".vscode-insiders", "extensions"),
    path.join(home, ".vscode-server", "extensions"),
    path.join(home, ".vscode-server-insiders", "extensions"),
  ]) {
    extensionsIn(base).forEach(add);
  }
  if (process.env.VSCODE_EXTENSIONS) seedWebviews(process.env.VSCODE_EXTENSIONS).forEach(add);
  return dirs;
}

function reconcile(seeds) {
  if (RECONCILE === "0") return; // emergency bypass: touch nothing
  for (const d of webviewDirs(seeds)) reconcileDir(d);
}

// --- Status ------------------------------------------------------------------------
function statusContextIcon(file) {
  let data;
  try {
    data = fs.readFileSync(file, "utf8");
  } catch (_) {
    return "no index.js";
  }
  if (data.includes("/*ccwa-context-icon:native:")) return "patched (force: the native threshold is overridden; the icon always shows)";
  if (data.includes("/*ccwa-context-icon")) return "patched (legacy hard-coded guard; the icon always shows)";
  switch (classifyContextIcon(data)) {
    case "native":
      return "native: claudeCode.contextUsageThreshold controls it (0 = always show); no patch needed";
    case "legacy":
      return "legacy hard-coded threshold; not patched yet (auto patches it on the next launch)";
    case "both":
      return "native setting plus a legacy guard; auto leaves it alone";
    case "native-unverified":
      return "native setting present, but the indicator code is not a recognized shape; not patched";
    case "unknown":
      return "indicator present, guard not recognized; not patched (the launcher needs an update)";
    case "absent":
      return "no context indicator in this build";
    default:
      return "ambiguous (several matches); not patched";
  }
}

function statusMdCopy(dir) {
  const read = (f) => {
    try {
      return fs.readFileSync(path.join(dir, f), "utf8");
    } catch (_) {
      return "";
    }
  };
  const js = read("index.js");
  const hasJs = js.includes(MD_OPEN);
  const hasCss = read("index.css").includes(MD_OPEN);
  if (hasJs && hasCss) {
    if (js.includes('var ASSISTANT_MODE = "always";')) return "applied; assistant replies always get our control";
    if (js.includes('var ASSISTANT_MODE = "auto";')) return "applied; assistant replies defer to the native copy button when present";
    return "applied (an older version of the block; the next launch or --reconcile updates it)";
  }
  if (!hasJs && !hasCss) return "not applied";
  return `partially applied (index.js=${hasJs ? "yes" : "no"}, index.css=${hasCss ? "yes" : "no"}); the next launch reconciles it`;
}

function statusSettingString(file, key) {
  try {
    const d = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    if (d && typeof d === "object" && key in d) return typeof d[key] === "string" ? d[key] : JSON.stringify(d[key]);
  } catch (_) {
    /* missing or malformed */
  }
  return "";
}

function status() {
  const lines = [];
  lines.push(`claudemax ${CCWA_VERSION} (${SELF})`);
  lines.push(
    `toggles: CC_WORKAROUNDS=${WORKAROUNDS} CC_RECONCILE=${RECONCILE} CC_THINKING_DISPLAY=${displayValue} ` +
      `CC_PATCH_CONTEXT_ICON=${ctxMode} CC_PATCH_MD_COPY=${PATCH_MD_COPY} CC_MD_COPY_ASSISTANT=${mdAssistant}`
  );
  const stt = showThinkingSummaries("user,project,local");
  lines.push(`showThinkingSummaries (effective in ${process.cwd()}): ${stt === undefined ? "unset" : stt}`);
  const userSettings = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(homeDir(), ".claude"), "settings.json");
  lines.push(
    `CLI processWrapper (user settings): ${statusSettingString(userSettings, "processWrapper") || "not set"}` +
      (isWin ? " (the CLI ignores this setting on Windows)" : "")
  );
  lines.push(`CLAUDE_CODE_PROCESS_WRAPPER (this environment): ${process.env.CLAUDE_CODE_PROCESS_WRAPPER || "not set"}`);
  const dirs = webviewDirs([process.env.CLAUDE_CODE_EXECPATH, ...argv]);
  for (const d of dirs) {
    lines.push("", path.dirname(d));
    lines.push(`  context icon: ${statusContextIcon(path.join(d, "index.js"))}`);
    lines.push(`  markdown copy: ${statusMdCopy(d)}`);
  }
  if (!dirs.length) {
    lines.push(
      "",
      `No Claude Code extension found under ${homeDir()}. For an install elsewhere, pass its extensions folder: claudemax --status <folder>`
    );
  }
  process.stdout.write(lines.join("\n") + "\n");
}

// --- Run -----------------------------------------------------------------------------
if (mode === "status") {
  status();
  process.exit(0);
}
if (mode === "reconcile") {
  // For a SessionStart hook: stdout would become model context, so nothing is
  // printed there. Claude Code's Bash tool (not its hooks) exports
  // CLAUDE_CODE_EXECPATH, the running binary; paths given on the command line
  // cover installs outside the default VS Code dirs.
  reconcile([process.env.CLAUDE_CODE_EXECPATH, ...argv]);
  process.exit(0);
}

atisOptout();

// Reconcile before handing off (best-effort; never throws). Walk up from the
// binary the wrapper was handed (wrapperBin) when there is one, else from the
// resolved claude, so an extension outside the HOME scan is still reached.
if (!transparent || (mode === "launcher" && LAUNCHER_RECONCILE !== "0")) {
  reconcile([wrapperBin || claude]);
}

const invocation = resolveClaudeInvocation(claude, args);
if (!invocation) process.exit(1);
const res = spawnSync(invocation.command, invocation.args, {
  stdio: "inherit",
  env: process.env,
  shell: false,
});
if (res.error) console.error(`claudemax: could not start ${invocation.command}: ${res.error.message}`);
process.exit(res.status == null ? 1 : res.status);
