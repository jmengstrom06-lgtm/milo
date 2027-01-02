# Electron 33 to 45.8.3: what changed, and where Milo meets it

Source: Electron's own `docs/breaking-changes.md` at v45.8.3, read entry by entry against `src/`, `tests-e2e/`, `scripts/` and
`.github/workflows/`. Line numbers are those of the commit before the move (b28828c). Electron 45.8.3 is Chromium 156 and
Node 24.24 (33 was Chromium 130 and Node 20). "Not used" means searched for and not there.

## Touches Milo: changed

| Since | What changed | Where | What was done |
|---|---|---|---|
| 44 | `clipboard` answers with promises. A read that isn't awaited before the next write gives back the new text, not the old (seen on the real 45) | `hands.ts` 152-157 (paste, then the student's clipboard back), `kitipc.ts` 290, 298, 571-578, 589, 637, `main.ts` 1572, 1734, 1828, 2484, 3520, 4298, `findDoc.ts` 142, `appshell.ts` 41, 56, `paperFlow.ts` 193 | Every call is awaited; the one fire-and-forget copy says so with `void`. `tests/clipboardOrder.test.ts` holds the order and looks for a call nobody waits for |
| 44 | `clipboard.writeImage` is gone | `kitipc.ts` 307 (copy a chart) | `clipboard.write` with a PNG `ClipboardItem` |
| 45 | Capturing the screen asks for `display-capture`, not `media` | `windowCare.ts` 50-51 (who may), `screenFeed.ts` 14, 34 (the live picture the lesson's box follows) | Milo's own windows get it too, web pages still get nothing |
| 44 | macOS 12 is gone | `package.json` `minimumSystemVersion`, `scripts/install-mac.sh` | 13.0, and the installer says so before it touches the old app |
| 43 | The Mac's file dialog starts in Downloads every time; macOS no longer remembers the last folder | `main.ts` 2269 (syllabus), `studyIpc.ts` 120 (class files), `ownVoiceIpc.ts` 158 (own papers) | `openFile.ts` remembers the last folder while Milo is running |
| 42 | Notices need a signed app, and one that can't be shown says `failed` | `away.ts` 36, `main.ts` 4456, 4460 | `notice.ts`: the log says when a notice didn't come. See "Only on a Mac" |
| 42 | `npm ci` no longer downloads Electron; the first `electron` command does. `ELECTRON_SKIP_BINARY_DOWNLOAD` does nothing now | `.github/workflows/extension.yml` (Linux starts the binary itself) | One step: `npx install-electron --no`. The other workflows never start that binary |

## Touches Milo: looked at, nothing to change

| Since | What changed | Where | Why it is fine |
|---|---|---|---|
| 45 | Sandboxed preloads lose `Buffer`, `setImmediate`, `events`, `timers`, `url` | `preload.ts` | Uses only `contextBridge`, `ipcRenderer`, `webUtils` |
| 45 | `ipcRenderer` has a native event emitter | `preload.ts` | Same calls: `on`, `removeListener`, `invoke`, `send` |
| 45 | `safeStorage`'s direct calls are deprecated and go in 46 | `google.ts` 79, 90, `phoneIpc.ts` 20, 23, 33 | They work in 45 and read what 33 wrote. **Must be moved before Electron 46** |
| 45 | Files opened inside `app.asar` have no real file descriptor | `safeFile.ts` 12, `blackbox.ts` 179, `modelStore.ts` 132 | They open files in Milo's own folders, never in the app |
| 45 | `chromeMediaSource: "desktop"` refuses ids of web pages | `screenFeed.ts` | The id comes from `desktopCapturer` |
| 45 | A `window.open` child gets its own sandbox | `home.ts` 84, `main.ts` 4340, `madeFiles.ts` 31 | All of them deny it |
| 43 | `toBitmap()` turns colours into sRGB | `main.ts` 427, 601, 608, 2848, 3473, `taskLoop.ts` 8 | Every comparison is between pictures read the same way. On a wide-colour screen the numbers move a little: on the Mac list |
| 41 | A PDF no longer gets a web contents of its own | `ResearchPanel.tsx` 215, `Brief.tsx` 74, 206 (`<webview>`), `web-contents-created` in `main.ts` 4332 | No code looks for it. A PDF in a `<webview>` was opened in both versions |
| 41 | New causes in the cookie `changed` event | `d2l.ts` 799 | The cause isn't read |
| 39 | `desktopCapturer` with sound needs `NSAudioCaptureUsageDescription` | `main.ts` 326, 647, 4182 | Milo captures pictures only (`audio: false`) |
| 36 | `app.commandLine` makes switches lower case | `smoke.ts` 24-25 | They are lower case |
| 35 | An empty `urls` filter in `webRequest` | `madeFiles.ts` 32 | It has no filter |
| 44 | `openAsHidden` and friends are gone | `appshell.ts` 109, 126, 151, `main.ts` 4348 | Uses `openAtLogin` and `wasOpenedAtLogin` |
| 44 | ANGLE is inside the binary | the two 3D looks | Nothing swaps those libraries |

## Not used

45: Node in workers, preloads in DevTools extensions, `contentTracing` (two entries), `requestStorageAccessFor`.
44: `select-client-certificate`, `net.request` with `Sec-Fetch-Dest`, clipboard in a page through Electron, Unity, 32-bit.
43: `chrome.scripting` inside Electron (Milo's extension runs in Chrome), `showHiddenFiles`, the two Linux window entries.
42: offscreen rendering, `clearStorageData` quotas, `createFromNamedImage`.
40: dSYM files. 39: `--host-rules`, resizable popups, shared textures. 38: `plugin-crashed`, `routingId`, Ozone and XDG variables.
37: utility processes (two entries), USB and serial, `ProtocolResponse.session`, `isVisibleOnAllWorkspaces` on Linux.
36: `getBitmap`, printers, `session.loadExtension` and friends, Aero, GTK 4. 35: dialogs on Linux, `fromVersionID`,
`setPreloads`, `console-message`. 34: the menu bar on Windows.
