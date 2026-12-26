# Orion Chat — Permanent Workspace Rules (`GEMINI.md`)

Before executing any deployment, release, or update publication, always follow `AI_UPDATE_SOP.md`.

## Updates Channel Policy
- **User-Facing Only (`postToUpdates`):** NEVER post backend changes, file sorting/modularization, CSS merges, Worker/Firebase security hardening, or internal refactors to `channel_orion_updates`. Only post updates that directly change what users see or can do in Orion, gated via `"postToUpdates": true` in `version.json`.

## Deployment Trigger Handling
Whenever asked to "deploy", "release", or "publish an update", execute all three phases in order:
1. **Web (`orion-web`):** Sync assets to `OrionWeb` and push to `main`.
2. **Mobile OTA (`orion-chat`):** Package `bundle.zip` (POSIX `/`, zero `.apk`), compute SHA-256, create GitHub Release on `1409yak/orion-chat`, update `version.json` with Worker URL (`"postToUpdates": true` only for user-facing changes, else `false`), push to `main`, and verify live Worker proxy SHA-256 parity.
3. **In-App Announcement:** ONLY if `"postToUpdates": true`, post to `channel_orion_updates`; silently skip otherwise.

## Script & Build Invariants
- Every file in `OrionWeb/js/` loaded via a non-module `<script>` tag in `OrionWeb/index.html` MUST be a classic IIFE with ZERO ES-module `import`/`export` syntax.
- Before every deploy, run `node --check` AND `new vm.Script(...)` parse validation on `OrionWeb/app.js` and every script in `OrionWeb/js/`.
- Package `bundle.zip` via `OrionTests/scripts/package-bundle.js` with strict POSIX forward slashes (`/`), zero `./` or `\`, and ZERO `.apk` files inside `bundle.zip`.
- Keep `"postToUpdates": false` in `version.json` unless explicitly requested. Never bump `apkVersion` / `apkUrl` on web-only OTAs.
- Never run `npm audit fix --force` on Capacitor packages.
- Never commit private keys, keystores, `.env*`, or `FIREBASE_PRIVATE_KEY` to Git; use `wrangler secret put` and keep `.gitignore` hardened.

## Locked-In UI & Mobile UX Invariants (DO NOT REGRESS)
- **Sticker / Emoji / GIF Picker (`#emoji-picker`):** Preserve and restore the last active tab (`Emojis`, `Stickers`, `GIFs`), last active sticker pack, and exact `scrollTop` of each tab (using `.picker-stickers-scroll` for Stickers) across open/close and tab-switch cycles in composer mode via `orion_picker_state_v1`. Always capture live `scrollTop` BEFORE applying `display: none`. In reaction mode, hide the `GIFs` tab without overwriting saved composer state. On mobile (`<= 768px`), anchor strictly above the composer input pill via live `getBoundingClientRect()`. `Escape` closes only `#emoji-picker` when opened over Settings.
- **Auto-Scroll:** Always evaluate `shouldAutoScroll` BEFORE appending new messages (`isOwnMessage || isPinnedToBottom || getDistanceFromBottom(cont) <= 160`); keep `#messages-container > .msg-wrapper:nth-last-child(-n+6), #messages-container > .message-item:nth-last-child(-n+6)` at `content-visibility: visible`; preserve `isPinnedToBottom` across keyboard resizes, `--composer-clearance` updates, 2-chunk hydration, and `chatViewPool` restores; re-pin newly appended images/posters on `load`.
- **Mobile Layout & Navigation:** Primary navigation (`#o2-rail`) stays docked in the bottom footer stack (`#sidebar-footer-stack`) of the left sidebar on `<= 768px` (NEVER under the message composer). Keep the S24 Ultra keyboard open on `#send-btn` tap. Show unread badge dot on the mobile top-left drawer toggle (`#hamburger-unread-dot`). Mobile toasts float below the top header. Android Back (`window.Orion.handleBackNavigation()`) closes topmost overlays/drawers first.
- **Chat Media & Caching:** Keep local-first IndexedDB + `chatViewPool` + `CacheStorage` intact; render YouTube links as cached facade cards (zero passive `<iframe>` mounts in chat); keep the compact dark frosted (non-yellow) `Save` pill on unsaved GIFs.
- **Chat Video Playback:** Always render chat videos using classic HTML5 `<video controls playsinline>` (with full visible native controls and default download allowed). NEVER render or fall back to a Google Drive `/preview` `<iframe>` and NEVER overlay floating download buttons over the video frame.
- **User-Facing Copy & Games:** Keep all Settings copy clean and device-agnostic (never mention specific phone/watch models or internal Android jargon). Never add forced auto-pass timeouts to Monopoly turns or property purchases; always sync remaining game timers to Firebase `/.info/serverTimeOffset`.
- **Seasonal Holiday Themes:** Keep `valentine`, `stpatricks`, dynamic Computus `easter`, and `halloween` (plus Christmas; `newyear` removed) gated via `window.Orion.themes.isHolidayThemeVisible()` (exact holiday date for regular users, anytime in Admin Beta), auto-reverting to `orion_prev_non_holiday_theme` post-holiday.
- **Flagship RAM & 120Hz Guards:** Account for Chromium's 8GB `deviceMemory` cap with `flagship` (`14` pooled chats, `100` msgs/chat × `60` chats, `450` RAM images + `28` videos, `8` pre-warmed chats), keeping `mid`/`low` (`<=4GB`) lean; use `pointerdown` speculative pre-hydration, `img.decode()`, max-1920px WebP upload compression (skipping GIF/animated WebP/raw docs), and batched DOM reads before writes.
- **Native Video Downloads:** Route mobile/context-menu video downloads (`Download Video`, video lightbox, Channel Details/Shared Media) through `window.Orion.native.downloadMedia` using keyless normalized `drive.usercontent.google.com/download?id=<ID>&export=download&confirm=t` (never `googleapis.com/drive/v3/files` or `blob:`), `Filesystem.downloadFile` to `Documents/Orion` + `<4KB` stat check + browser/system fallback, skip `fetch()` for Drive URLs on web (returning `{ ok: true }`), `suppressNextLock()` before external opens/prompts, and `e.preventDefault()` + `e.stopPropagation()` with `try/catch`.
- **Bug Ledger Discipline:** After fixing any bug or locking in a permanent behavior, append a 1-line invariant to `GEMINI.md` (keep strictly under `8,000` bytes) and log the change in `BUG_LEDGER.md`.
