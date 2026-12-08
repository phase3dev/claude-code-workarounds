# markdown-copy-export

## What it fixes

Copying the VS Code chat as Markdown. Claude Code now covers part of this
natively, so this fix fills in only what is still missing:

| Need | Native (Claude Code for VS Code) | This fix |
| --- | --- | --- |
| Copy one assistant reply | "Copy response" / "Copy message" button in the reply's action row, since about 2.1.300. Copies the reply's text blocks, which is the model's own Markdown. Leaves out thinking and tool blocks. | Defers to the native button by default (`CC_MD_COPY_ASSISTANT=auto`). `always` adds a "Copy as Markdown" icon there too, which also includes visible thinking summaries. |
| Copy one of your messages | none | "Copy as Markdown" icon on each user message |
| Copy the whole conversation as Markdown | none. "Export session" (2.1.339+, also `/export`) copies or saves **plain text**. | Floating "Copy conversation" icon (top right), with `## User` / `## Assistant` headings |
| Export a session transcript to a file | "Export session" (plain text) | `cc-export.py`: Markdown or plain text, optionally with thinking and tool calls, from any session on disk |

The icons flip to a checkmark only when the copy actually lands.

### Which button is which

| Where | Hover label | Comes from |
| --- | --- | --- |
| Reply's action row, assistant messages | "Copy response" / "Copy message" | Claude Code (native) |
| End of each user message | "Copy as Markdown" | this fix |
| End of an assistant message (only with `always`, or on builds without the native button) | "Copy as Markdown" | this fix |
| Floating, top right while a conversation is open | "Copy conversation" | this fix |
| Code blocks | "Copy" | Claude Code (native) |

## Standalone usage

Webview controls (a one-shot patch; the launcher re-applies it automatically):

```sh
python3 fixes/markdown-copy-export/add-md-copy.py                     # patch all installs
python3 fixes/markdown-copy-export/add-md-copy.py --assistant=always  # also on assistant replies with the native button
python3 fixes/markdown-copy-export/add-md-copy.py --revert            # remove (reverse transform)
python3 fixes/markdown-copy-export/add-md-copy.py /path/to/webview/index.js
```

Re-running replaces an older installed block in place (`UPDATED`), so an update
to this fix reaches an already-patched install. `--revert` removes only our
sentinel block, so it composes with the context-icon patcher on the same file.
Reload the window after patching.

Session exporter (independent of the webview):

```sh
python3 fixes/markdown-copy-export/cc-export.py                 # latest session -> Markdown
python3 fixes/markdown-copy-export/cc-export.py --format text
python3 fixes/markdown-copy-export/cc-export.py --include-thinking --include-tools
python3 fixes/markdown-copy-export/cc-export.py --session ID -o out.md
```

## Launcher toggles

* `CC_PATCH_MD_COPY` (default `1`): `0` leaves the webview without the copy
  controls, and reverts ours on the next pass.
* `CC_MD_COPY_ASSISTANT` (default `auto`): `always` adds our control to
  assistant replies that already have the native button.
* `CC_WORKAROUNDS=0` reverts it too.

## Maintenance Contract

* **Native detection (runtime, in the webview):** on an assistant bubble, any
  of these counts as the native copy control. When one is present in `auto`
  mode, our control is not added (and is removed if a sweep finds one):
  * `[data-message-actions] button` or `[data-answer-actions] button`;
  * an element with a `copyResponseButton_*` class;
  * `button[aria-label^="Copy response"]` or `button[aria-label^="Copy message"]`.

  All of these are verified on 2.1.300, 2.1.327, and 2.1.339.
* **Anchors / selectors:**
  * user bubble: `[class*="userMessageContainer_"]`;
  * assistant bubble: `[data-testid="assistant-message"]` (not
    `[data-message-rating]`, which is the nested, gated rating widget that the
    sanitizer strips);
  * chrome strip prefixes: `toolUse_`, `toolResult_`, `toolReference_`,
    `unknownContent_`, plus `[data-message-rating]` and `button`. Visible
    `thinking_` summaries are content and stay copyable.

  The clipboard write uses a synchronous `document.execCommand("copy")` first.
  That is gesture-safe and works without a secure context (remote, code-server).
  It falls back to `navigator.clipboard.writeText`. Optional refinements:
  `MESSAGES_CONTAINER` and `ASSISTANT_CONTENT` in the inject source.
* **Assistant mode:** the payload has exactly one line
  `var ASSISTANT_MODE = "auto";` (indented two spaces). All three installers (bash launcher, node
  launcher, `add-md-copy.py`) rewrite that line to `"always"` for
  `CC_MD_COPY_ASSISTANT=always` / `--assistant=always`, so the block stays
  byte-identical across installers for the same setting.
* **Ownership marker:** the sentinel block `/* cc-md-copy v1 */ ... /* /cc-md-copy v1 */`,
  appended to `webview/index.js` (the IIFE) and `webview/index.css` (its styles).
  The marker stays `v1` across payload revisions (rev 2, 2026-12, added the
  native deferral), so older and newer launchers recognize each other's blocks.
  Reconcile replaces an outdated payload. A launcher older than 0.6.0 and a
  current one reconciling the same bundle would keep swapping the payload, so
  upgrade every copy.
* **Failure mode if an anchor moves:** fails safe. The controls simply do not
  appear (the IIFE no-ops, and `boot()` is fully guarded). The conversation walk
  degrades to "no bubbles matched", never to wrong output. If the native-copy
  selectors stop matching, our assistant control reappears; that is a duplicate,
  not data loss.
* **Launcher registry entry:**
  * feature id `md-copy`, files `webview/index.js` and `webview/index.css`;
  * apply appends the sentinel block, registered last, after context-icon;
  * undo removes exactly our OPEN..CLOSE block and keeps any bytes after CLOSE;
  * the single payload source is `webview-inject.{js,css}`, embedded into both
    launchers and `add-md-copy.py` by `tools/gen-embeds` (CI drift check:
    `tools/gen-embeds --check`).
* **Test fixtures:**
  * `tests/test_md_converter.py`, `tests/test_md_inject.py`,
    `tests/test_md_patcher.py`, `tests/test_md_export.py`,
    `tests/test_gen_embeds.py`;
  * the `md-copy` cases in `tests/test_reconcile.py`;
  * native deferral, assistant mode, and the in-place update in
    `tests/test_adaptive.py`.
