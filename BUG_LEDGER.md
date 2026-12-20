# Orion Chat: Historical Bug Ledger

> **PURPOSE:**  
> This ledger documents critical historical bugs, their root causes, and verified architectural solutions. Before refactoring or implementing fixes, review this ledger to prevent regressions.

> **UPDATES CHANNEL POLICY:**  
> NEVER post backend changes, file sorting/modularization, CSS merges, Worker/Firebase security hardening, or internal refactors to the user-facing Updates channel (`channel_orion_updates`). Only post updates that directly change what users see or can do in Orion, gated via `"postToUpdates": true` in `version.json`.

---

| Bug ID | Bug Symptom | Root Cause | Solution & Architectural Rule |
| :--- | :--- | :--- | :--- |
| **BUG-001** | **Capgo Checksum Mismatch**<br>App fails OTA update with checksum validation error. | Cloudflare Edge and GitHub release caches serving stale zips when tags or releases were overwritten or re-uploaded without version bumping. | **Anti-Mismatch Protocol:** Always bump `CURRENT_APP_VERSION` to a brand-new semver tag. Never overwrite existing GitHub releases. Calculate the SHA-256 hash strictly *after* packaging `bundle.zip`. Verify through the Cloudflare Worker proxy endpoint before concluding. |
| **BUG-002** | **Main-Thread HEIC Upload Freeze**<br>Selecting high-res iPhone/HEIC images locked the UI thread or crashed the WebView. | Native Android WebView does not natively decode `.heic`/`.heif` images; synchronous FileReader operations and unthrottled canvas downscaling consumed excessive memory. | Integrated `heic2any` library into `<head>` of `index.html`. Refactored `compressImageAsync` to be fully asynchronous, intercepting `.heic` extensions and converting to JPEG before canvas resizing. Injected `setTimeout(..., 0)` to yield control back to the UI thread. |
| **BUG-003** | **Endless OTA Update Loop**<br>App continuously re-downloaded and re-prompted for the same update on every launch. | `checkForUpdates()` compared `manifest.version` directly against the static fallback string `CURRENT_APP_VERSION` instead of querying Capgo's active bundle container. | Always query Capgo's live runtime version first: `const current = await window.Capacitor.Plugins.CapacitorUpdater.current(); if (current?.bundle?.version) currentVersion = String(current.bundle.version);`. Only prompt if remote manifest is strictly newer. |
| **BUG-004** | **linkifyAndEmbed Crash**<br>App crashed with `TypeError: Assignment to constant variable` when rendering chat messages. | In `linkifyAndEmbed(rawText)`, variables (`escaped`, `text`, `html`) were declared with `const` but subsequently reassigned during URL, emoji, and mention regex replacement passes. | Declared all mutating variables with `let` (`let text`, `let escaped`, `let html`). Added type guards to sanitize and validate inputs before running regex operations. |
| **BUG-005** | **Firebase Permission Denied**<br>Console filled with Realtime Database permission denied errors on app startup. | `ensureOrionUpdatesChannel()` attempted to write a membership record (`members/channel_orion_updates/${uid}`) to the system broadcast channel, which has strict server-side read-only security rules. | Added a guard clause in `ensureOrionUpdatesChannel`: `if (channelId !== 'channel_orion_updates') { ... }` to skip member writes for the announcement channel while allowing read subscription. |
| **BUG-006** | **Stale Base APK Compilation**<br>Newly compiled Android debug APK still loaded older web assets (e.g. v1.0.1) instead of the latest code. | Gradle's incremental build cache and `npx cap sync android` failed to overwrite assets when source timestamps or directories had minor drift. | Bypass `cap sync` when necessary by directly clearing and injecting `OrionWeb` assets into `android/app/src/main/assets/public`. Verify version strings in memory before compiling, and build using `.\gradlew.bat clean assembleDebug --no-build-cache`. |
| **BUG-007** | **Main-Thread Lock During Server Upload Execution**<br>UI thread deadlocked immediately following `[UPLOAD] Initiating server upload for: ...` log. | 1. `fileUploadInput.onchange` invoked a blocking DOM modal `showConfirm` after file selection.<br>2. `sendImageMessage` ran a redundant second canvas re-compression pass via synchronous `canvas.toDataURL('image/jpeg')` on large images.<br>3. Foreground notification dispatches blocked the write. | 1. Removed `showConfirm` modal from file picker.<br>2. Created `blobToDataUrlAsync` with non-blocking `FileReader`.<br>3. Eliminated the redundant second canvas pass (relies on `compressImageAsync`'s native `canvas.toBlob`).<br>4. Injected event loop yields (`await new Promise(r => setTimeout(r, 0))`).<br>5. Offloaded push notification dispatches to background tasks. |
| **BUG-008** | **Mobile OTA "Failed to download" on Zip Extraction**<br>`CapacitorUpdater.download()` failed immediately even when HTTP 200 and SHA-256 matched. | Packaging `bundle.zip` via `tar -a -c -f ... -C OrionWeb .` wrote a `./` root entry inside the ZIP. `@capgo/capacitor-updater` v8.53.1 `resolvePathInsideDirectory()` rejects `./` because canonical target equals base dir without trailing slash (`Path escapes base directory: ./`). | Never package `bundle.zip` with `.` (`./` entries) or `\` backslashes. Package clean relative forward-slash root entries (`index.html`, `app.js`, `js/config.js`, etc.) via `scripts/package-bundle.js` and verify every entry before hashing/releasing. |
| **BUG-009** | **Mobile OTA `downloadFailed` Despite HTTP 200 & Clean ZIP**<br>`CapacitorUpdater.download()` failed on Android even when HTTP 200 returned a valid ZIP (`767,343` bytes). | `OrionTests/.github/workflows/release-ota.yml` triggered on `v*` tag push and re-packaged/overwrote `bundle.zip` on the GitHub Release 16s after `gh release create`, changing the live ZIP's SHA-256 (`d496e49...`) away from `OrionWeb/version.json` (`65fda2d...`). | Updated `release-ota.yml` to skip CI repackage/overwrite when `bundle.zip` is already attached to the release, moved ZIP packaging to deterministic POSIX Node script `scripts/package-bundle.js`, added `?v=&t=` cache-busting and Web Crypto SHA-256 failure diagnostics in `downloadAndApplyUpdate()`, and added post-release live SHA-256 verification. |

---

## Recent Fixes & Feature Enhancements

- *Watch Together Fullscreen & Dynamic Lead Controls + Christmas/2027 Chat Animations:* Added a Fullscreen toggle to Watch Together, switched playback controls exclusively to the dynamic Lead (whoever added the currently playing video), removed the rectangular golden background behind the `6`/`7` digit in the 2027 NYE midnight animation, and added distinct sender-only chat keyword animations for `Christmas` and `2027`.
- *Fixed `user is not defined` Profile Listener Crash & Empty-State UI:* Fixed undefined `user` reference inside the `onValue` listener at `app.js:4088` that froze profile/theme loading on `Loading...`, and hid the floating message composer, disappearing-messages badge, and empty `MEMBERS` panel when no chat is selected.
- *Major Multi-Bug Fix Pass:* Fixed sidebar search spacing, full channel name visibility, Share-to-Orion channel/group hierarchy, typing indicator & upload loader z-order/lift, mobile keyboard retention on send, legacy role removal, Group Creator lock on admin-power roles, global mute enforcement, automatic non-Premium theme/nameplate reset, `@mentions` with spaces, zombie 0-player lobby cleanup, and UNO No Mercy multi-`Discard All` & special-card pass/deflect rules.
- *Voice Call Watch Together (Synced YouTube Player):* Added a synchronized YouTube player inside voice calls with RTDB timestamp/drift sync, shared Up Next queue, independent local volume control, mobile Tap-to-Sync autoplay handling, a Host Lock (`Everyone` vs `Host Only`) toggle with automatic host handoff, and a full-screen minimizable overlay that persists across chat switching.
- *Android Share Target & Renamed APK Release (`Orion-v2.0.83.apk`):* Added native `ACTION_SEND` / `ACTION_SEND_MULTIPLE` intent filters and an in-app Share to Orion chat picker, renamed the built APK from debug naming to `Orion-v2.0.83.apk`, updated all in-app APK download links, and published the release to the Updates channel.
- *Transparent Message Composer Backdrop, Universal UNO `+` Stacking, Video Keyboard Fix & Unified Full-Screen Minimizable Game Arena:* Removed the background box behind the floating message input pill, allowed stacking any `+` cards regardless of color or previous value in UNO No Mercy, fixed Android opening the keyboard when tapping videos, decoupled active game sessions from chat switching with a global floating minimized game pill so switching channels never kicks players out, and redesigned all mini-games (Spy, Word Rush, Doodle Dash, World Flags, UNO No Mercy) into UNO-style full-screen minimizable arenas.
- *UNO: Show 'Em No Mercy Graduated to Main:* Removed all Beta gating and `BETA` badges from UNO No Mercy (`/uno` and `+ → Games`), opened `unoGames` RTDB rules to all authenticated users, and published the public release announcement.
- *Chat Feed, Game Embeds & System Messages UI/UX Overhaul (Desktop & Mobile):* Unified all in-chat game lobbies, polls, countdowns, and rich cards into bordered accent-striped Orion Embed Cards (hiding redundant fallback text and condensing finished/closed lobbies), fixed misaligned Orion System announcements and added sleek centered timeline dividers, improved message typography/max-width/metadata spacing, and polished replies, reactions, date dividers, and typing indicators across desktop and mobile.
- *Mobile Sidebar Profile Alignment, Unified Single Notification Collapsing & Mobile Settings Redesign:* Fixed the mobile bottom-left account card floating too high by removing excess bottom clearance, collapsed multiple Android FCM and Web notifications into 1 live updating notification via `orion_inbox` tagging and unread summary previews, and redesigned mobile Settings into a full-screen card-grouped layout with pill toggles and safe-area aligned headers.
- *Mobile Header & Button Coordination Fixes:* Removed the duplicate group header three-dots button (keeping Group Avatar/Name as the single Group Info trigger), standardized full-screen mobile panel headers with inline flex-aligned close (`×`) buttons and safe-area top padding (fixing top clipping in the Shared Media/Quotes drawer and Mobile Sidebar), and cleared the Christmas tree and clipped placeholder in Bugs & Suggestions.
- *Mobile UI/UX Overhaul & Legacy Hover Bar Removal:* Removed the duplicate 5-icon legacy message hover toolbar, added a unified mobile overlay coordinator and swipe-down bottom sheets, implemented smooth GPU-accelerated view transitions with `100dvh` + `visualViewport` keyboard/safe-area handling, wired Android/mobile Back button navigation into the overlay close stack, tightened mobile header/voice-bar ergonomics and touch targets, and tuned mobile scrolling & snowfall for 60fps.
- *UNO Optional 7 Swap, Mobile Hand Scroll-Lock & Shaky 2027 New Year Roll:* Added a 'Keep My Hand' option to the UNO solo-7 hand-swap prompt, eliminated mobile hand scroll-to-left jumps via in-place card selection and preserved `scrollLeft`, and reworked the 2026→2027 New Year transition into a non-linear shaky buildup, snappy overshoot roll, and impact rattle.
- *UNO No Mercy Fixes & Draw Animations, Profile VIP Badge & 2027 New Year Roll:* Fixed UNO draw stacking (required value now tracks the last/top played card instead of cumulative stack totals, resolving +10/+4 and 2x+10 bugs), skipped color picking for the player laying Wild Color Roulette, switched normal draws to 1 card, added synchronized face-up roulette and face-down penalty draw animations, restored the VIP badge in mini profile popovers, and restored the 2026→2027 rolling-digit New Year animation.
- *UNO Double-Tap Play & Add Account Modal Redesign:* Changed normal UNO No Mercy card plays to tap-to-select / double-tap-to-play while preserving single-tap multi-select during draw stacking, and restyled the Add Account modal with dark autofill-safe inputs, a password visibility toggle, circular ghost close button, and aligned side-by-side action buttons.
- *UNO No Mercy Beta Mini-Game:* Added a full 2–8 player Beta UNO: Show 'Em No Mercy game (`js/uno-no-mercy.js`) with authentic physical No Mercy card designs, 7-card starting hands, custom multi-card draw stacking (`+2/+4/+6/+10` + Wild Reverse +4), solo-only `0` optional rotation and `7` hand-swap rules, 25-card Mercy KO limit, Discard All, Skip Everyone, and Wild Color Roulette.
- *UI/UX Overhaul Part 2:* Added Discord-style mini profile popovers with inline quick-DM, global Ctrl+K quick-switcher, synthesized Web Audio voice chimes with toggle, live voice occupancy pills on collapsed group cards, unified Escape-key overlay closing, and dark shimmer loading skeletons.
- *UI/UX Overhaul Part 1:* Kept mobile keyboard open on message send, added mobile swipe-to-reply and left-edge sidebar gestures, added 3-minute consecutive message grouping with desktop floating hover quick-actions, and built a full-screen zoomable/swipeable image lightbox.
- *Restored Christmas Nameplates & Redesigned Group Info Menu:* Recovered the festive pine-to-crimson starlight Christmas nameplates without clipping right borders or Santa hats, and expanded Group Info into a wider, cleaner layout with a centered hero header, top-right close button, 4-column quick-action icon tiles, and grouped navigation rows.

- *Detailed Christmas Snowfall, Message-Box Tree, Nameplate Fixes, Bugs & Suggestions & Single Attachment Menu:* Upgraded Christmas theme with 6-pointed crystalline parallax snowflakes and a snow-nestled Christmas tree on the right of the message box, fixed right-edge clipping and alignment on Members panel nameplates, expanded Bug Reports into Bugs & Suggestions with category pills, and removed duplicate File/Media and Camera buttons from the composer bar.

- *Spy Mini-Game Rework:* Removed 'Keep a straight face' from the Spy role card for stealth parity, added Lobby Admin controls for Total Rounds, Passes per Round, and Pre-Round Theme selection, prevented back-to-back Spy repeats, and replaced abstract words with popular theme-based word pools including Games (Minecraft, Brawl Stars, etc.).

- *Spy Game Upgrade (Complex Words & 3 Rounds):* Replaced basic Spy words with a 60+ word nuanced pool (no repeats within a match) and upgraded Spy to a 3-round structure with live round tracking and leaderboard scoring.

- *Fixed Word Rush Leaderboard Scoring & List Redesign:* Fixed the 0-point bug in Word Rush and unified positive point awards across mini-games with transactional RTDB updates, and redesigned the Games Leaderboard from tiles into a compact, scannable ranked list.

- *Fixed Stickers Menu Stacking Under Pinned Banner:* Adjusted z-index hierarchy and stacking context so the Emoji/Stickers picker always renders cleanly above the Pinned Messages banner on desktop and mobile.

- *Fixed Chat Opening Regression (`positionReplyPreview` `isBeta` ReferenceError):* Removed leftover `isBeta` references inside `window.positionReplyPreview()` in `js/chat-tools.js` after the legacy-UI cleanup removed `const isBeta`, which was throwing `ReferenceError: isBeta is not defined` during `initMainUiLayout()` and `openChat()` (`clearStagedAttachments()`), aborting chat entry on both PC and mobile; also added null-guards on `#chat-description-text` in `openChat()`.

- *Mobile Members Panel Touch Scrolling Fix:* Configured `#chat-members-sidebar` on mobile (`<= 768px`) as a `100dvh` flex column (`overflow: hidden`) with `flex: 1; min-height: 0; overflow-y: auto; -webkit-overflow-scrolling: touch; touch-action: pan-y;` on `#members-list-content` / `.members-list` / `.member-item` and backdrop isolated at `z-index: 900` below `z-index: 910`.

- *Legacy UI/CSS Purge & UI Polish Pass:* Removed all old-version code and unused legacy CSS, redesigned the bottom-left profile card with avatar presence dot and non-overflowing status, switched group header to show Group Name as primary title and removed the header Pinned Messages button, fixed clipped sticker pack names, restricted broadcast channel creation to system/Admin only, added live friend search to the Invite modal, and fixed the mobile Members panel backdrop z-index overlap.

- *Permanent Android APK Download Banner in Updates Channel:* Added a `version.json`-driven Orion for Android APK download card pinned at the top of the Updates channel (and Settings) while keeping `.apk` binaries excluded from `bundle.zip`.

- *Voice Calls Public Launch, Saved Account Switcher, Group Sidebar Cards & Mobile Admin Redesign:* Graduated Discord-style Voice Channels and DM voice calls from Beta to Main for all users (updating RTDB rules), added local multi-account switching via named Firebase App sessions, wrapped sidebar groups in distinct cards with uniform monogram/avatar headers and nested channel guides, removed duplicate Members from Group Info, and rebuilt the Admin Panel as a full-screen touch-friendly mobile sheet.

- *Fixed Browser Mic Silence & Global Type-to-Focus:* Unlocked `AudioContext` synchronously inside user click with direct-track fallback when gate is bypassed/suspended, verified upstream `AnalyserNode` wiring before the noise-gate `GainNode`, added a Microphone input selector in Voice Settings, and fixed modal-visibility checks blocking global keydown auto-focus on `#message-input`.

- *Unified Group Header Navigation & Edit Group Rename:* Removed the direct edit menu from clicking the chat header title so tapping the group name opens Group Info on desktop and mobile, and consolidated Rename into the Edit Group menu inside Group Info while keeping group and text channel names decoupled.

- *Discord-Style Voice Channels & Independent Text Channel Naming:* Added a collapsible `VOICE CHANNELS` sidebar category with `+` create modal (name + max members cap), auto-join on creation, live sidebar participant rosters, 60-second empty auto-delete with server-time sync, and decoupled text channel names from parent group names.

- *Voice Call Background Noise Clearing:* Enabled explicit WebRTC `noiseSuppression`/`echoCancellation`/`autoGainControl` constraints, added a Web Audio 95 Hz high-pass filter + smooth hold-window noise gate + vocal compressor, and added a Voice Settings popover with a live mic sensitivity meter.

- *Mobile Group Header Redesign, Group Info Members Fix & Native Android Mic Bridge:* Removed redundant header Notifications button, added Pinned Messages header button, compacted mobile header controls so chat titles never truncate away, fixed mobile Group Info scrolling/members visibility, and added `RECORD_AUDIO` + `WebChromeClient.onPermissionRequest` runtime bridge in Android for WebRTC voice.

- *Permanent Mobile OTA `downloadFailed` Fix, POSIX Packager & Release Guard (v2.0.47):* Identified and fixed the `release-ota.yml` GitHub Action race that overwrote `bundle.zip` on release tags (causing a live SHA-256 mismatch despite HTTP 200), replaced ZIP packaging with deterministic POSIX Node script `scripts/package-bundle.js`, added ZIP magic-byte checks on `/download-ota/`, and added `?v=&t=` cache-busting plus concrete HTTP/SHA-256/unzip diagnostics in `downloadAndApplyUpdate()`.

- *Admin Beta Testers Program & Phase 1 Beta Voice Calls:* Added a reusable `betaProgram/testers` system with an Admin-managed private 'Beta Tests' group (`group_beta_tests`) and `isBetaUser()` feature gate. Implemented Phase 1 Discord-style WebRTC voice rooms (RTDB signaling, live presence with `onDisconnect`, green speaking rings, per-user volume sliders, persistent Voice Connected bar, and Beta DM ringing) gated strictly to Admin + invited Beta Testers.

- *Fixed Shared Media Drawer Grid, Tab Wrapping & Historical Quotes Loading:* Locked Media tab thumbnails to crisp 3-column 1:1 `object-fit: cover` tiles with zero horizontal overflow, aligned all 4 tabs (Media, Files, Links, Quotes) on a single row, and merged historical chat `/quote` messages into the Quotes tab alongside `quoteHallOfFame`.

- *Polished Custom Status Modal UI:* Replaced unstyled white inputs with a unified dark themed emoji+text input bar, fixed the 7+1 emoji grid wrap into a clean 8-column (4×2 mobile) grid, upgraded Clear After to segmented duration pills, and added modal header close/surface polish.

- *Social & Community Upgrades Part 2 — Games Leaderboard & Quote Hall of Fame:* Added per-group and global Games Leaderboards with podium rankings and personal-best tracking, plus a per-chat Quote Hall of Fame with upvoting, Quote of the Month spotlight, and pagination-aware jump-to-message.

- *Social & Community Upgrades Part 1 — Custom Statuses, Quick Forwarding & Invite QR Codes:* Added auto-expiring custom emoji+text user statuses, one-tap message/media forwarding via the message action pill (respecting group mute rules), and offline-rendered QR code sharing modals for existing group invite links.

- *Fixed Oversized YouTube Embed Aspect Ratio:* Locked standard YouTube/youtu.be embeds to a `max-width: 420px; aspect-ratio: 16 / 9` container with zero vertical letterboxing and skipped duplicate Rich Link Previews on embedded YouTube URLs.

- *Everyday Messaging Upgrades Part 2 — Selection Formatting Toolbar, Rich Link Previews & Granular Notifications:* Added `__underline__` markdown and a text-selection/right-click formatting pill (Bold, Italic, Underline, Spoiler, Code) on `#message-input`, SSRF-safe Worker-cached Open Graph link preview cards, and per-chat All / Mentions Only / timed Mute (1h, 8h, indefinite) notification controls enforced in both client and FCM Worker.

- *Everyday Messaging Upgrades Part 1 — Per-Chat Drafts, Spoilers/Markdown & Saved Messages:* Added `localStorage` per-chat drafts with sidebar `Draft:` indicators, safe HTML-escaped Markdown (`**bold**`, `*italic*`, `~~strike~~`, `` `code` ``) and tap-to-reveal `||spoiler||` tags, and a private RTDB-locked Saved Messages chat.

- *Mobile OTA `bundle.zip` Packaging Fix & Download Diagnostics (v2.0.37):* Eliminated the `./` root ZIP entry (`tar -a` artifact) that triggered Capgo's `Path escapes base directory: ./` unzip failure on Android, rebuilt `bundle.zip` with clean root-level forward-slash entries (`index.html`, `app.js`, `style.css`, `js/*`), and added HTTP status / URL / native event diagnostics in `downloadAndApplyUpdate()`.

- *Codebase Modularization & CSS Consolidation (v2.0.36):* Split monolithic `OrionWeb/app.js` into focused domain modules under `OrionWeb/js/` (`config`, `themes-effects`, `uploads`, `commands`, `chat-tools`, `moderation`) and merged `style.css` + `beta-redesign.css` into a single deduplicated `OrionWeb/style.css` with zero visual or behavioral regressions.

- *Backend Security Hardening — Worker Firebase Auth, Server-Side Upload Caps & Bug-Report Rate Limiting (v2.0.35):* Added Web Crypto Firebase ID token verification and RTDB tier lookup to the Cloudflare Worker, enforced Admin (200 MB) / Premium (100 MB) / Basic (25 MB) upload limits server-side, and moved `#bug-reports` forwarding through `/api/bug-report` with server-side 60-second per-UID rate limiting.

- *In-Chat Search, Shared Media & Files Gallery & Offline Send-Retry Queue (v2.0.34):* Added pagination-aware in-chat message search (`Ctrl+F` / header button) with sender filtering and jump-to-highlight. Added a per-chat Shared Media, Files & Links drawer with lazy-loaded media grid and direct file access. Added a `localStorage`-backed offline send-retry queue tied to Firebase `.info/connected` with automatic flush and manual retry/cancel controls.

- *Chat Pagination, Battery-Safe Canvas Pausing, Unread Divider & Jump-to-Bottom (v2.0.33):* Added 50-message initial pagination with scroll-preserved older history loading, `visibilitychange` pausing for seasonal canvas animations to save mobile battery, an inline 'Unread Messages' divider on chat open, and a floating jump-to-bottom button with a live new-message counter.

- *Removed Games from Primary Nav, 50-Sticker Pack Limit & Tiered Upload Limits (v2.0.32):* Removed the standalone Games button from the primary nav panel (keeping Games accessible via composer Special Commands). Increased `MAX_STICKERS_PER_PACK` to 50 across validation and UI counters. Audited and unified file upload size limits by role: Admin (200 MB), Premium (100 MB), and Basic (25 MB) with dynamic tier-aware error messages and chunked upload support.

- *Full-Screen Cinematic New Year 2027 Super-Effects Overhaul (v2.0.31):* Replaced the boxed New Year modal with a borderless full-viewport celebration featuring a `2026 -> 2027` shockwave transition, metallic light-sweep typography, multi-type additive-blend canvas fireworks (willow, chrysanthemum, double-ring, crackling strobe), sky illumination flashes, micro screen-shake, 3D foil confetti, interactive tap-to-launch bursts, and a full-screen 5-second Admin countdown simulator.

- *Refined Christmas Composer Snowdrift Curve & Crystalline Corner Frost (v2.0.30):* Replaced the smooth snow wave with a high-DPI bumpy snowdrift that tapers and curves down into the rounded composer corners, and upgraded the inner corner frost to a textured crystalline ice-needle and snow-speckle effect.

- *Fixed Missing Christmas Message-Box Snow Cap & Frosted Corners (v2.0.29):* Wired `#orion-composer-snow-cap` (inline SVG snowdrift ridge) and `#orion-composer-frost` (inner icy corners) directly into the working Christmas snowfall lifecycle and anchored them onto `#message-input`'s actual rounded pill container with `overflow: visible` clearance.

- *Removed Desktop Hover Action Menu & Fixed Christmas Message-Box Snow (v2.0.28):* Disabled the desktop hover trigger for the message action pill so it opens strictly on right-click (desktop) and long-press (mobile). Fixed the invisible Christmas composer snow by wiring inline SVG snowdrift cap and frosted corner overlays to the exact verified Christmas seasonal theme toggle and removing `overflow: hidden` clipping on the composer wrapper.

- *Desktop Right-Click Message Menu & Subtle Mention Styling (v2.0.27):* Added viewport-clamped mouse right-click (`contextmenu`) triggering for the floating message action pill on desktop web (`Shift + Right-Click` preserves native menu). Added safe `@mention` parsing and understated theme-tinted pill styling (with a gentle warm highlight for self-mentions and `@everyone`).

- *Fixed Christmas Snowfall Visibility, Special Commands Composer Menu & Mobile Photo/Video Camera Fix (v2.0.26):* Fixed the Christmas theme canvas snowfall by mounting on `document.body` at proper `z-index` with DPI sizing and strict theme-toggle lifecycle. Grouped Poll, Quote, Countdown, and Games into a 'Special Commands' menu inside the composer's `+` menu alongside File and Camera. Fixed the Android/mobile camera video-only bug by separating Take Photo (`accept='image/*' capture`) and Record Video (`accept='video/*' capture`) flows into the staged attachment tray.

- *Christmas Snowfall Restoration, Widescreen `/quote` Cards, Mod Mute Rights & New Year 2027 Celebration (v2.0.25):* Restored detailed multi-depth falling snow tightly coupled to the Christmas theme alongside the composer snowdrift/frost. Redesigned `/quote` into a full widescreen 'Make it a Quote'-style card with grayscale faded avatar and reply-to-quote support. Verified Moderator mute/unmute rights for regular chat/group mutes while keeping system mutes and admin mute protection strictly locked. Added the New Year 2027 fireworks celebration (triggers once on first 2027 open or live at Jan 1, 2027 00:00 local time) with Orion Admin beta preview and 5-second midnight rollover simulator.

- *Private Per-User Bug Reports Channel (v2.0.24):* Scoped `channel_bug_reports` messages to per-user UID paths with strict Firebase RTDB rules so each user only sees their own bug reports while reports continue logging to `Orion Raw Bugs`.

- *Bug Reports Channel (`#bug-reports`) & Apps Script Doc Logger (v2.0.23):* Added global `channel_bug_reports` (`Bug Reports`) alongside `channel_orion_updates` with `auth != null` read/write rules in `database.rules.json`, 60-second per-user cooldown and 1,500-character limit, non-blocking `text/plain` `logBugReport` POSTs to `APPS_SCRIPT_URL`, and updated `apps_script_update.gs` (`BUG_DOC_ID`) to append formatted entries to Google Docs.

- *Group Admin Mute Protection & Draggable Right-Aligned Emoji/Stickers Picker (v2.0.22):* Blocked muting group admins across UI controls, client handlers, and Firebase RTDB rules. Moved the desktop Emoji & Stickers picker to the right side by default and added a viewport-clamped drag handle that persists and restores its last position via `localStorage` (double-click handle to reset).

- *Removed Legacy Mobile Reaction Bar (v2.0.21):* Audited and deleted the remaining old reaction bar markup, mobile long-press/action-menu injection code, and CSS so phones exclusively use the new Orion 2.0 reaction UI with no duplicate bars.

- *Styled `/quote` Command, Christmas-Locked Composer Snow Upgrade & World Flags Fix (v2.0.20):* Added `/quote <text> | <author>` command with styled editorial quote cards and clean sidebar/pinned previews. Strictly locked all composer snow/frost effects to the Christmas theme (cleaning up on theme switch) and upgraded the snowdrift micro-fall, frost shimmer, and send-puff animations. Fixed World Flags game skipping bugs by adding strict round locking, centralized timer cleanup, non-stacking listeners, Fisher-Yates shuffling, and safe image error handling.

- *Christmas Theme Snowdrift Composer, Frosted Corners & Festive Animations (v2.0.19):* Added an Antigravity-inspired sculpted snowdrift cap on top of the chat composer with shimmer and send-puff animations, icy crystalline frost creeping into the left/right corners of the message box (brightening subtly on focus), and upgraded multi-depth drifting snowfall—strictly scoped to the Christmas theme and positioned outside flex flow for PC and mobile safety.

- *Pinned Cycle Bottom-Reset & Higher Christmas Hat Placement (v2.0.18):* Reset `currentPinnedCycleIndex` to the latest pin whenever the user scrolls or jumps back to the bottom of the chat (while preserving consecutive cycling when browsing pins). Adjusted the Christmas Santa hat overlay slightly higher on avatars so it sits cleanly on the top edge without covering faces.

- *Unified New Mobile Reactions & Live Pinned Countdown Banner (v2.0.17):* Removed the legacy mobile emoji reaction UI and routed phones to the new Orion 2.0 quick-react bar and reaction picker (with responsive mobile positioning). Updated the pinned message banner to render live ticking countdowns (`Title · X days left` or `Title · Xd XXh XXm XXs`) synced with the shared 1-second ticker instead of static 'Countdown: Title' text.

- *Larger PC Sticker Packs & Reaction Sizing (v2.0.16):* Enlarged desktop sticker picker dimensions, sticker grid tiles (84px–96px), pack card previews, and pack preview modals on PC while keeping mobile responsive. Slightly increased message reaction pills, reaction emojis (17px), custom sticker reactions (22px), and quick-react buttons for clear legibility.

- *Click-to-Cycle Pinned Messages, Sender Attribution & No-Select Banner (v2.0.15):* Updated the pinned message banner to cycle newest-to-oldest on each click with smooth scroll-to-message and highlight pulse, added sender name attribution ('from [Name]') and pin index counter (`1 / N`), and applied `user-select: none` to prevent accidental text highlighting on rapid PC clicks.

- *Chat Countdown Feature & Composer Cleanup (v2.0.14):* Removed the redundant Stickers button from the chat composer toolbar and replaced it with a Countdown picker button. Added `[countdown:YYYY-MM-DD]` and `[countdown:YYYY-MM-DD HH:MM]` (with optional `|Title`) message formatting, live ticking Date & Time cards, calendar-based Date Only cards, a single shared 1-second ticker, and clean sidebar previews.

- *Fixed Apps Script Upload CORS Preflight Error (v2.0.13):* Replaced `XMLHttpRequest` (`xhr.upload.onprogress`) on `script.google.com` calls with preflight-free `text/plain` `fetch` requests because `xhr.upload` listeners force CORS `OPTIONS` preflight requests that Google Apps Script rejects. Lowered the direct Google Drive Resumable Upload threshold to 2 MB so all larger files still stream with live byte-by-byte percentages directly to `googleapis.com`.

- *Staged Attachment Previews with Captions & Universal Upload Progress (v2.0.12):* Added a staged `#composer-attachment-tray` above `#message-input` for selected, pasted, and dropped images, videos, and files so users can preview/remove attachments and send them with a text caption in one message. Switched standard and chunked Drive uploads to `XMLHttpRequest` `upload.onprogress` so every file upload displays live percentage and a progress bar.

- *Direct-to-Device File Downloads via Worker Streaming Proxy (v2.0.11):* Added streaming `GET /download-file/:fileId` route to `orion-fcm-worker` piping Drive API v3 `alt=media` with `Content-Disposition: attachment` and `Content-Length`. Updated all File Card and Photo download buttons in `app.js` to use `downloadOrionFile()`, downloading files straight to the device Downloads folder on PC and mobile without opening Google Drive or hitting virus-scan warning pages.

- *Base Version 2.0.10 & Animated Login/Register Redesign (v2.0.10):* Bumped native app base version from `1.0` to `2.0.10` (`package.json`, `android/app/build.gradle`, Capacitor sync). Added `body.orion-logged-out` to strictly hide the primary nav rail/bottom bar on the login screen. Redesigned `#login-screen` with separated Log In and Register modes, sliding pill switcher, smooth field transitions, and dynamic greetings ('Welcome back' vs. 'Welcome to Orion').

- *Live Group Invite Member Count Fix (v2.0.10):* Added `syncGroupMemberCount(groupId)` on group creation, join, leave, and invite generation, updated invite cards/previews to read the live `groups/${groupId}/memberCount` instead of a stale `1` fallback, and opened `auth != null` read access on `groups/$groupId/memberCount` in `database.rules.json`.

- *Fixed OTA Update Check CORS Preflight Error (v2.0.9):* Removed custom `Cache-Control` and `Pragma` request headers from `fetchFreshVersionManifest` in `app.js` because `raw.githubusercontent.com` rejects CORS `OPTIONS` preflight requests. Retained `?t=&r=` query cache-busting and `cache: 'no-store'`.

- *Group Invite Overhaul, Full Channel Visibility & Mobile Public URL Fix (v2.0.8):* Ensured invited members immediately see and access all channels in a group. Simplified group invitations to strictly two methods: direct in-app friend dropdown (auto-sending an invite link/card to their DM) and Share by Link. Replaced `window.location.origin` with `getOrionPublicOrigin()` so mobile Capacitor apps generate real public `https://` invite links instead of `localhost`, with in-app invite card click interception.

- *Removed Redundant Video Download Overlay (v2.0.7):* Removed the custom top-right floating download button from chat video players on both PC and mobile, relying on the native HTML5 video player's built-in download control instead.

- *Apps Script Upload Alignment & Video Payload Fix (v2.0.6):* Updated `APPS_SCRIPT_URL` in `app.js` to the active Web App `/exec` deployment, hardened `FileReader` base64 extraction and validation for `<= 20 MB` uploads, and added explicit resumable vs. standard upload error diagnostics (`Resumable upload init failed: ... — make sure Apps Script was redeployed on the active URL`). Updated `apps_script_update.gs` (`doPost(e)`) to safely parse JSON, `text/plain`, form-encoded bodies, and `e.parameter`, route `initResumableUpload` / `finalizeResumableUpload` immediately before base64 checks, and accept `base64`, `fileData`, or `data` with optional `data:...;base64,` prefix stripping.

- *Admin 200 MB Resumable File Uploads & Mobile Composer Placeholder Fix (v2.0.5):* Raised Admin file upload limit to 200 MB with chunked Google Drive Resumable Uploads (`initResumableUpload` / `finalizeResumableUpload`) and live upload percentage plus a downloadable File Card for non-media files. Restructured the mobile composer into a clean 2-row idle layout (collapsing to 1 full-width row while typing) so the full 'Type a message' placeholder is never truncated to 'Type a'.

- *Emergency Mobile Text-Column & Christmas Theme Fix (v2.0.4):* Reverted flex/pseudo-element layout regression that crushed mobile text into vertical single-letter columns, pinned decorative snow/shimmer overlays strictly to `position: fixed` outside flex flow, and brightened the Christmas theme from near-black to a rich layered dark-pine, crimson, and warm-gold winter palette.

- *Cache-Busted OTA Update Checker & Refined Christmas Theme (v2.0.3):* Fixed 'Check for Updates' on mobile by adding timestamp/nonce cache-busting, `cache: 'no-store'`, numeric semver comparison, and real network error feedback so WebViews never get stuck on stale `version.json`. Redesigned the Christmas theme from flat green into a layered midnight-pine obsidian palette with subtle frost borders, warm champagne-gold & crimson accents, a minimal top-edge warm shimmer, ultra-subtle drifting snow, and a theme-matched empty-state emblem.

- *Mobile Reply Box Height, Keyboard-Aware Nav Hiding & Orion 2.0 Polish (v2.0.2):* Fixed cramped mobile reply preview bar height with a clean 2-line layout and comfortable tap target. Added `visualViewport` + focus detection (`body.mobile-keyboard-open`) to hide the primary navigation bar and reclaim full viewport height whenever the mobile keyboard is open. Applied general UX polish including `overscroll-behavior: contain`, touch-action/tap-highlight cleanup, safe-area padding, and crisp textarea height resets.

- *Orion 2.0 Main Launch, Mobile Full-Width Typing & Animated Boot Loader (v2.0.0 / v2.0.1):* Auto-collapsed mobile composer action icons while typing so the message input gets full width (with a compact expand button). Promoted Orion 2.0 to the default main UI for all users and replaced the large beta card in Settings with a small 'Old Version' switch. Added a 0ms animated `#orion-boot-loader` (orbital light arc, Orion starlight emblem, wordmark reveal, shimmer track, ~750ms min duration with smooth zoom-fade exit) to eliminate login page flashes on boot.

- *Instant Drive API v3 Video Streaming & Full-Quality Chat Media (v1.2.67):* Switched chat video playback to native HTML5 `<video>` streaming via Google Drive API v3 (`alt=media`) with automatic `/preview` iframe fallback on codec errors, eliminating Google Drive's video processing wait while staying 100% on Google Drive. Ensured chat photos and videos upload at full original quality.

- *Strict Non-Creator Sticker Modal Cleanup & 'New Message!' Tab Title (v1.2.66):* Completely removed Manage Pack and Delete Sticker buttons from the Sticker Pack Preview modal for non-creators. Added visibility- and focus-aware unread detection so messages arriving while the browser tab is backgrounded or unfocused stay unread and switch `document.title` to `New Message!` until read.

- *Creator-Only Sticker Pack Management & Larger Santa Hat (v1.2.65):* Locked all sticker pack editing (add, delete, rename, shuffle/reorder) strictly to the pack's creator in both UI and `database.rules.json`. Added creator-only sticker reordering/shuffling persisted via `order`. Enlarged `.avatar-santa-hat` (`width: 112%`, centered across the upper arc) so it cleanly covers the whole top of circular avatars across chat, members, and profile.

- *Sticker Format/Speed Optimization, Primary Nav Stickers Hub, Mobile Polish & Game Lobby Roster Lock (v1.2.64):* Added multi-format/batch sticker uploads with client-side 320px WebP compression (preserving GIF/animated WebP) and Google CDN `=w220` thumbnail resizing with lazy loading for fast 30-sticker packs. Moved Stickers out of Settings into the primary navigation rail (`#o2-rail-stickers-btn` / sidebar) and redesigned the mobile Stickers UI for generous spacing. Locked mini-game rosters (`lockedPlayers`) on game start so players who finish and leave early remain on the Podium, and made clicking a finished or already-completed lobby open the match Podium directly.

- *Seasonal Christmas Drop (Santa Hat), Animated Nameplates, UI & Autofill Fixes (v1.2.63):* Fixed Profile close button alignment on nameplate banners, fixed blank white Chat Wallpaper previews, removed flag banners and added 8 new subtle animated nameplates, added a top-level Seasonal section in Customization with a Dec/Jan Christmas theme, animated Christmas nameplate, and unclipped Santa hat on circular avatars across chat/members/profile, restricted Clear Cache to mobile only, pinned Orion 2.0 Beta to the Settings front page, eliminated browser password autofill on the message composer, and added an 'Uploading...' spinner bubble for photo/video uploads.

- *Subtle Weather Nameplates, Beta Settings Cleanup & Styled Hide Menu Button (v1.2.62):* Toned down Midnight Rain and weather nameplate animation speed/opacity. Hid Liquid Glass and Animate Glass Highlights toggles while Orion 2.0 Beta is active. Moved the Orion 2.0 Beta toggle back into Settings. Hid the unstyled `< Hide Menu` button on desktop and restyled it cleanly for mobile.

- *Settings Storage Category & Safe Cache Cleanup (v1.2.61):* Added a Storage section to Settings showing estimated cache usage, a clear notice that clearing cache does not impact the app, and a safe Clear Cache button that removes inactive OTA update bundles, Cache Storage entries, and inactive in-memory caches while preserving login, messages, settings, and the active app version. Added automatic background pruning of old OTA bundles on boot.

- *Photo Lightbox Mouse-Wheel Zoom & Pan (v1.2.60):* Added cursor-centered mouse wheel zoom (1x–5x), click-and-drag panning with drag-close protection, double-click zoom toggle, keyboard (`+`/`-`/`0`) and touch pinch support, and a minimal floating zoom controls pill to the image lightbox.

- *Older Poll Sync & Window-Eviction Fix (v1.2.59):* Fixed older polls loaded from history stopping working by attaching per-chat live `onValue` watchers (`watchPollLive`) and ensuring vote/results handlers read live data. Fixed already-visible messages and polls vanishing back into 'older messages' by checking `snap.exists()` in `onChildRemoved` so `limitToLast(60)` window evictions never remove messages from the DOM or `chatMessageCache`.

- *Animated Weather Nameplates, Primary Nav Customization Hub & Enlarged Profile with Bio (v1.2.58):* Upgraded all Weather nameplates with visible GPU-accelerated CSS animations (falling rain, snow, lightning flashes, aurora waves, sakura petals) across Members, Profile banners, and previews. Moved Themes, Nameplates, Wallpapers, and Orion 2.0 Beta out of Settings into a dedicated Customization hub accessible directly from the primary navigation panel (`#o2-rail` in Beta / sidebar in Standard). Enlarged the Profile modal (`max-width: 600px`) with an animated nameplate hero banner and moved Bio editing from Settings into the user's own Profile modal.

- *Telegram-Style Sticker Collections, Restyled Sticker Menu & Zero-Flicker Tab Switching (v1.2.57):* Restyled the Sticker Settings modal (removed raw white Close Menu bar and pink upload button). Implemented Telegram-style sticker collections (`sticker_packs` + `user_sticker_packs`) supporting up to 30 stickers per pack, clicking any sticker in chat to preview and add its full collection, and an Explore tab to browse/add all community packs. Eliminated tab-switching flicker and split-second loading flashes via synchronous atomic cache swaps, same-chat guards, 120ms debounced cache-miss skeletons, and preserving chat DOM across sidebar/view/browser tab switches.

- *Full-Row Nameplates & Weather/Flags/Aesthetic Collection (v1.2.56):* Replaced cramped username-pill nameplates with full-width member row background banners featuring a left-to-right readability scrim. Introduced a categorized nameplate catalog (6 animated Weather themes, 16 crisp SVG/CSS Country Flags, and 6 Aesthetic banners) with legacy ID mapping and an upgraded categorized live-preview picker.

- *Profile Display Name, SVG Icon Pass & Wide Edit Group Modal (v1.2.55):* Moved Display Name editing from Settings into the user's own Profile modal. Replaced all emoji UI chrome icons (including Settings/Group gear icons) with consistent stroke SVG icons across Standard and Beta views. Stripped underline/color/hover effects from the clickable group header title (retaining `cursor: pointer` only). Redesigned Edit Group into a wider 2-column layout (`max-width: 680px`) with a split footer to minimize scrolling.

- *Group Picture Save & Drive Image Rendering Fix (v1.2.54):* Fixed 'Failed to save group changes' after Drive upload by aligning `uploadMediaToDrive` with `doPost` JSON fields, stripping `undefined` properties before Firebase writes, verifying `database.rules.json` group write permissions, and normalizing Drive image URLs (`lh3.googleusercontent.com/d/...` with `thumbnail` fallback) so avatars, group pics, and stickers always render.

- *Larger Polls & Games, Sticker Reactions, Pinned Message Fixes & Permanent Drive Folders (v1.2.53):* Enlarged in-chat Poll cards, Poll Results modal, and all 4 game windows; added active-game close confirmation ('cannot join back'). Added Stickers tab to the message reaction picker using Firebase-safe `stk_${stickerId}` keys rendered at standard emoji size (18px). Upgraded pinned-message jump to fetch and chronologically insert unloaded older messages. Added `folderType` routing (`stickers`, `profile_pics`, `group_pics`, `chat`) and generated `apps_script_update.gs` to store permanent assets in protected `Orion Media` subfolders, protect pinned messages from 5-day deletion, and provide `resetOldPermanentMediaOnce()`.

- *Chronological Message Sorting & Poll Redesign (v1.2.52):* Fixed out-of-order messages and polls by querying `orderByChild('timestamp')`, sorting cached/initial batches with a deterministic timestamp+key comparator, and inserting incoming nodes via `insertMessageInOrder()` while keeping `onChildChanged` patches strictly in place. Redesigned in-chat Poll cards with full-width animated progress bars and replaced bullet-point Poll Results with modern progress-bar cards and avatar voter chips.

- *Grouped Outgoing Message Header Fix (v1.2.51):* Resolved a CSS specificity conflict in `beta-redesign.css` and `style.css` where outgoing (`.own`) message header rules overrode `.msg-grouped`, causing consecutive own messages to repeat the sender name and role badge.

- *Beta Message Grid, GIF Alignment & Input Focus Fix (v1.2.50):* Enforced a strict 2-column CSS Grid across all Orion 2.0 Beta message types so headers, replies, grouped follow-ups, and outgoing messages never collide or stair-step. Stripped centered letterbox wrappers from GIFs/media so all media sits flush-left beneath its sender header. Removed all browser default and hardcoded blue/teal focus contours (`outline` + `box-shadow`) across input fields globally.

- *Orion 2.0 Beta Architectural Overhaul (v1.2.49):* Rebuilt the Premium Beta UI (`body.orion-beta`) into a clean, minimalist, modern architecture while keeping Standard Liquid Glass untouched. Added a 60px far-left icon rail, moved Friends out of the sidebar into a dedicated full-stage Friends hub (`#o2-friends-view`), kept the bottom-left Profile + Settings dock, converted the Beta chat feed to a spacious left-aligned full-width stream with a docked inline-action composer, and streamlined the collapsible hairline Members drawer using theme-compatible obsidian tokens.

- *Liquid Glass Default & Orion 2.0 Beta Redesign (v1.2.48):* Enabled Liquid Glass by default for all users. Built a massive theme-compatible 'Orion 2.0 [BETA]' redesign (`beta-redesign.css` + `body.orion-beta`) gated exclusively to Premium & Admin users (with live downgrade enforcement and a Settings unlock teaser for Free accounts). Added the Obsidian Spatial design system, collapsible Members drawer, unified composer dock, embedded game lobby cards, and a `Ctrl+K` Quick Switcher.

- *Theme-Fitting Liquid Glass & Soft Members Panel (v1.2.47):* Replaced neutral gray glass and hardcoded purple active-chat highlights with theme-adaptive `color-mix()` Liquid Glass tokens (`--glass-accent`, `saturate(165%)`, directional specular top-rim shadows). Converted the sharp-cornered Members panel into a rounded floating glass card with soft borders and harmonized incoming/outgoing bubble edges.

- *Instant Tab Switching, Open Stickers, Mod Audit & Hover Actions (v1.2.46):* Added `window.chatMessageCache` (LRU 20 chats) with `window._chatSwitchToken` race guards, atomic `DocumentFragment` `replaceChildren` swaps, scroll position persistence/restoration before listener attach, and stabilized header avatar/title updates. Replaced sticker approval requests with free community stickers and live `stickerStats` (`usageCount` transactions + `owners` saved counts) with Popular/Newest sorting across pickers. Audited global/group moderator permissions across UI and `database.rules.json` (delete non-admin messages, pin, mute non-global-admins, kick non-admins, delete stickers). Removed `#edit-group-btn` in favor of a clickable group title header, upgraded `.msg-quick-actions` into an SVG action pill (with touch tap-to-toggle dismissal), and removed legacy triangle menus and bottom context sheets.

- *Final UI Polish (Patch 4):* Added shimmering chat skeleton loaders and empty-chat states, automatic Today/Yesterday/Date message dividers synced on add/delete/prepend, real-time multi-user typing indicators (`typing/${chatId}/${uid}`) with `onDisconnect` cleanup and Firebase rules, and subtle anti-spam Web Audio incoming message chimes with a Settings toggle.

- *Chat Ergonomics & Visual Cohesion (Patch 3):* Added Discord-style 5-minute consecutive message grouping (with delete/prepend re-evaluation), a desktop-only 1-click hover action pill (Reply/React/Pin) that flips away from the Members sidebar on outgoing messages, smooth image placeholder fade-ins, and unified translucent surface tokens across all modals and popups.

- *Chat Engine & Scroll Polish (Patch 2):* Migrated chat feed rendering from full-container `onValue` wipes to incremental `onChildAdded`/`onChildChanged`/`onChildRemoved` (`limitToLast(60)`) registered in `activeChatCleanups` to eliminate image/media flicker. Added 0ms optimistic message sending via pre-generated `push().key` IDs and smart auto-scroll with a floating 'Jump to latest' / unread count pill.

- *UI Polish & Stability (Patch 1):* Added smooth CSS pop-in transitions for modals/popups, tactile button feedback, custom thin scrollbars, a debounced `.info/connected` Reconnecting banner, centralized `activeChatCleanups` to prevent listener leaks on chat switching, and Discord-style Escape + auto-focus keyboard ergonomics.

- *New Game (Spy):* Built the multiplayer 'Spy' social deduction game integrated with multi-lobby support (`games/${chatId}/${gameId}`), a 100+ categorized word library, server-synced phase timers via `getServerTime()`, `runTransaction`-protected phase transitions (reveal -> 2 clue rounds -> voting -> spy last-chance guess -> finished), HTML-escaped clues, and clean close/unsubscribe handling.

- *Floating Reply Box Alignment:* Reverted the full-width reply strip back to a floating `position: absolute` box and added `positionReplyPreview()` to dynamically offset its `right` edge by the visible Members panel width, keeping it centered strictly between the left edge of the chat and the Members panel.

- *Reply Preview Containment:* Moved and constrained the reply preview bar strictly inside the chat column flex container (removing viewport-relative positioning) so it stays centered over the chat input and never overflows into the Members side panel.

- *Chat Reply UI Fixes:* Added top/bottom viewport clamping to the message Reply/Pin action menu so it never clips outside chat borders on top or bottom messages. Centered the 'Replying to' preview bar above the input with clean text ellipsis.

- *Admin Panel Premium UX:* Added a unified live search bar filtering users by both username and email simultaneously, and replaced static tier controls with a color-coded sliding segmented control to visually display and toggle each user's premium tier.

- *Doodle Dash Early Round Advance:* Added a check on correct guesses comparing `guessedPlayers` against all non-drawing players in `gameData.players`. When everyone has guessed, the round immediately clears `guessedPlayers` and transitions to the next drawer instead of waiting for the timer to expire.

- *Attachment Menu & PC Camera Fix:* Added `cursor: pointer` to attachment menu buttons. Implemented a `getUserMedia` live webcam capture modal for desktop clients since desktop browsers ignore `<input capture>` and fall back to File Explorer.

- *Payment Flow & Admin Requests:* Removed the old payment QR code and link, replacing it with a 'Contact Admin' request form writing to `adminRequests`. Added a live 'Requests' section to the Admin Panel with DM and dismiss actions, protected by global admin Firebase rules.

- *Doodle Dash Timer Sync:* Replaced local `Date.now()` comparisons with Firebase `.info/serverTimeOffset` via `window.getServerTime()` so word-selection and round countdowns stay synchronized across devices with different system clocks.

- *Multi-Lobby & Game Start Fix:* Migrated game lobbies from a single `games/${chatId}` slot to unique `games/${chatId}/${gameId}` keys so multiple users can host lobbies without overwriting or blocking each other. Fixed `startGame` state transitions and listener binding, added live player counters to lobby chat cards, and added an `ACTIVE LOBBY: {Game Name}` banner near the pinned messages bar.

- *Game UI Fixes:* Wired up `closeFlagsGame()` to properly hide the World Flags UI and clear the `flagsGameInterval` to prevent background memory leaks. Introduced a global `formatMoney` helper using `toLocaleString('en-US')` to render large currency values with commas across the game UI and stats panel.

- *Moderation Logic:* Prevented global Admins from being muted. Applied a server-side Firebase rule block checking `root.child('users')` for the admin role, and removed the Mute UI button on client-side profiles for admin accounts.

- *Game Expansion:* Massively expanded the Word Rush 5-letter dictionary array with over 400 new valid 5-letter words to prevent replay repetition, leaving the Doodle Dash array completely intact.

- *UI & Game Expansion:* Applied a `.substring(0, 15)` limit to all username rendering and profile saves to prevent UI breaking from long names. Injected minimal `👑` and `🛡️` emojis to the side panel to indicate roles without wasting space. Massively expanded the `DOODLE_WORDS` array with hundreds of new entries to drastically reduce game repetition.

- UI Polish: Replaced the ugly native <select> dropdown in the mute modal with a premium CSS pill-selector grid. Removed group role badges from the side panel to reduce clutter, and fixed the profile modal layout by placing the role badge in a flex-column directly beneath the username to prevent overlap.

- *Moderation Upgrade:* Replaced binary mute toggle with an advanced timed mute modal (15m, 1h, 24h, 1w, Perm) requiring a reason. Updated `database.rules.json` to validate `mutedUntil < now`. Updated the muted user UI to display an informative read-only banner showing the expiration date and reason.

- *UI Refinement:* Removed the default teal focus outline and box-shadow from the chat text input to maintain a flat, clean design when typing.

- *UI Refinement:* The message action menu (Reply/Pin) floated too high above the message box; adjusted CSS positioning to align `top: 0` with the message wrapper. Removed mod Mute buttons from the group members side panel to declutter the UI, restricting mute actions to the user profile screen.

- *Media Download Fix:* Attempting to download images via JS `fetch()` triggered strict CORS policy blocks from Google Drive's thumbnail endpoint. Solution: Ripped out the `fetch` logic and implemented a regex ID extractor that constructs a `uc?export=download` URL, utilizing a temporary anchor tag to force a native browser download and bypass cross-origin restrictions.

- *UI & UX Fix:* The group members side panel was clipping long lists without allowing scrolling. Solution: Applied `overflow-y: auto` and a flexible height constraint to the CSS wrapper. Upgraded the member rendering routine in `app.js` to sort the array before DOM injection, prioritizing online users at the top followed by alphabetical sorting.

- *World Flags Optimization:* Replaced intrusive full-screen red victim flash with a top-right notification toast. Fixed game timer desync by moving finish enforcement to a Firebase `status === 'finished'` state that strictly halts local inputs. Added an endgame stats engine tracking `earned`, `stolenAmount`, `timesRobbed`, and `lostToRobbers`.

- *Doodle Dash Upgrade:* Enforced a 30s minimum timer, injected a 10s progressive hint system with a <Word> (<Length>) <Time> UI layout, massively expanded the dictionary to over 300 words, added a 10s drawer selection phase, and implemented a BFS flood-fill algorithm for a new canvas bucket tool.

- *Feature Addition (Moderator Tools):* Implemented group-level mod actions. Added `mutedUsers` node in Firebase rules to block message writes at the server level. Added `toggleUserMute` and `inviteToGroup` logic, disabled the chat input UI for muted users, and exposed mod controls in the group details screen.

- *Database Architecture Fix:* Querying users by friend code triggered an `Index not defined` error because Firebase blocked the unindexed child property sort. Solution: Added `".indexOn": ["friendID"]` to the database rules to enable authorized querying and resolve the crash.

- *Attachment Menu Rollback & Clipboard Paste:* Reverted the standalone `#attachment-menu` overwrite to restore the original attachment menu containing Games and Polls. Added a single `Clipboard paste` option inside the existing menu that invokes `navigator.clipboard.read()` to prompt for permission and paste the latest copied image or text.

- *Attachment Menu & Clipboard Permission:* Added an attachment popover menu (`Photo or Video` and `Paste from Clipboard`) to the paperclip icon. Configured `requestClipboardPermissionAndPaste` to query `clipboard-read` and invoke `navigator.clipboard.read()` directly inside the click gesture to trigger the native permission prompt, backed by a `contenteditable` paste catcher modal for restricted mobile WebViews.

- *Native Clipboard Paste Fix:* Removed the manual clipboard button (`navigator.clipboard.read` is blocked without native plugin permissions in Android WebView). Converted the chat input to `contenteditable="true"` with a `.value` property shim so Android `InputConnection` advertises `image/*` support to Gboard/Samsung Keyboard, and routed `paste`/`beforeinput` image blobs directly into the chat attachment upload routine.

- *Clipboard Image Fix:* Replaced custom upload logic inside the `paste` listener with a `DataTransfer` bridge into the existing `<input type="file">` element so PC `Ctrl+V` triggers the native attachment handler directly. Added `navigator.clipboard.read()` and a dedicated paste button to bypass Android `<input type="text">` IME restrictions on mobile image pasting.

- *Feature Addition (Clipboard Paste):* Added a `paste` event listener that intercepts `image/*` items from `event.clipboardData.items`, wraps the blob in a timestamped `File` object, enforces the 50MB memory guard, and routes it through `uploadMediaToDrive`.

- *Video Bubble Collapse Fix:* Setting `position: absolute` on the video `iframe` inside a `width: 100%` wrapper caused shrink-to-fit chat bubbles to collapse to 0x0px. Solution: Removed JS scaling and applied explicit pixel dimensions (`480x360px` on desktop; `300x250px` wrapper on mobile wrapping a `480x400px` iframe with `transform: scale(0.625)`), keeping Google Drive's compact desktop control bar on mobile with zero layout shifts.

- *Video Layout Stability:* Removed `ResizeObserver` from `.drive-video-wrapper` because scaling a non-absolute `iframe` caused a DOM width feedback loop that made mobile video bubbles oscillate between horizontal and vertical. Replaced with CSS `aspect-ratio: 4 / 3` wrappers, `position: absolute` iframes, and one-pass `syncDriveVideoScales()` scaling.

- *Video Player Architecture:* Removed custom `<video>` overlays and restored the default Google Drive `iframe` embed. Fixed oversized, overlapping mobile Drive controls by adding a `ResizeObserver` that maintains a 480px virtual iframe width and applies proportional CSS `transform: scale()` on narrow viewports, preserving the compact desktop control bar across all devices.

- *Video UI Expansion:* Custom CSS overlays restricted access to OS-level fullscreen and timeline APIs. Additionally, `overflow: hidden` wrappers were physically clipping player controls on varied aspect ratios. Solution: Reverted to pure native `<video controls>` to restore fullscreen capabilities. Eliminated restrictive DOM wrappers and increased vertical bounds to `70vh` to allow massive, unclipped media rendering.

- *Video UI Customization:* Dropped the native OS `controls` attribute in favor of a custom-built CSS play button overlay. Utilized `playsinline` and a JavaScript controller to manage playback state, providing a unified, styled media experience across all mobile devices while maintaining the ad-blocker iframe fallback.

- *Architecture Optimization:* The client-side `cleanupOldMessages` routine crashed mobile WebViews and failed due to index requirements. Solution: Stripped the routine from the frontend entirely. Offloaded 5-day message retention policies to a daily automated Google Apps Script Cron job interacting securely via the Firebase REST API.

- *Mobile UI Overhaul:* The Google Drive iframe injected a massive, overlapping control UI on mobile devices that could not be styled due to CORS. Solution: Reverted the primary renderer to a native HTML5 `<video>` tag to utilize clean OS-level media controls, while retaining a global `loadDriveIframe` fallback function specifically for PC environments running strict ad-blockers.

- *UI Rendering Fix:* Vertical and square videos were clipping the Drive player controls because the iframe container was hardcoded to a 16:9 `padding-top` aspect ratio constraint. Solution: Replaced the absolute aspect-ratio wrapper with a responsive `height: 350px` container to guarantee sufficient vertical space for the Drive UI across all video shapes. Added WebKit mask styling to preserve iframe border-radii on mobile.

- *UI Rendering Fix:* Ad-blockers intercepted native video streams. Reverted to the Google Drive `iframe` embed to guarantee playback. Fixed Drive control bar clipping by applying `padding-top: calc(56.25% + 60px)` to the responsive container, accommodating both the 16:9 video aspect ratio and the bottom player UI.

- *Architecture Resilience:* Native `<video>` streaming occasionally failed due to PC ad-blockers (`ERR_BLOCKED_BY_CLIENT`) intercepting Drive download redirects. Solution: Implemented a hybrid rendering pipeline. The app defaults to native HTML5 video for aesthetic parity, but utilizes an `onerror` listener to dynamically swap the DOM element to a responsive Drive `iframe` if the stream request drops.

- *UI Rendering Upgrade:* Video players were clipping and lacked style customization due to Google Drive `iframe` CORS restrictions. Solution: Scrapped the iframe renderer. Implemented a regex extractor to pull the Drive ID from legacy and current database URLs, rerouting them to the `uc?export=download` endpoint. Fed the raw stream into a native HTML5 `<video>` tag, ensuring aspect-ratio parity with image attachments and clean native OS controls.

- *UI Rendering Fix:* Google Drive video iframe controls were clipping on mobile due to fixed height constraints. Solution: Wrapped the iframe in a responsive 4:3 aspect-ratio container (`padding-top: 75%`) with `overflow: hidden` and styled borders to guarantee the internal Drive player has adequate space to render its UI controls cleanly.

- *Feature Launch (v1.2.0):* Upgraded the custom Drive API pipeline to fully support video attachments. Expanded HTML file inputs to `image/*,video/*` and implemented a 50MB file size hard limit prior to `readAsDataURL` execution to prevent mobile WebView RAM exhaustion crashes during base64 encoding.

- *Mobile Render & DB Fix:* Google Drive images failed to load on phones because the Capacitor custom URL scheme triggered Google's hotlink protection. Solution: Added `referrerpolicy="no-referrer"` to media tags. Fixed a crashing background task by adding `".indexOn": "timestamp"` to the `messages` node in Firebase rules.

- *UI Rendering Fix:* Google Drive `export=view` links returned HTML, causing `<img src>` tags to fail and display duplicate 'Shared image' alt text. Solution: Intercepted the Drive ID and routed images through the Google Drive `thumbnail` API for raw pixel rendering. Switched videos to `iframe` embeds to bypass Google CORS streaming blocks. Cleared legacy `text: 'Shared image'` payloads to prevent double-bubble nesting.

- *Architecture Upgrade:* Migrated media uploads from Firebase Storage to a custom Google Apps Script backend hooked into a 5TB Google Drive to eliminate bandwidth costs. Configured a Base64 POST pipeline and isolated Time-Driven triggers for automated 5-day deletion.

- *Architecture & Security:* Added local Firebase rules management. Updated `$chatId` rules to check group `members` arrays, fixing `PERMISSION_DENIED` errors for group lobbies. Replaced strict underscore string checks for DM identification with `!chatData.isGroup` evaluations. Added a 30-minute stale lobby overwrite to prevent chat locking.

- *Game Engine Crash:* Lobbies failed to open in group chats because the initialization script relied on extracting a single `opponentId`. Solution: Replaced DM-specific opponent lookups with generic group-safe initialization payloads and enforced a 2-player minimum check before starting.

- *Gameplay Enhancement:* Implemented Gartic-style logic for Doodle Dash. Added a native RGB color wheel, live chat feed for guesses, anti-spoiler blind logic hiding correct guessers' messages from active guessers, and a 3-second post-round word reveal screen.

- *UI & Logic Overhaul:* Replaced default browser `<select>` and `<input type="color">` with custom, theme-styled segmented controls and color swatches. Patched Doodle Dash word repetition by tracking a `usedWords` array in Firebase and filtering the available pool during turn advances.

- *Game Overhaul:* Upgraded Doodle Dash from single-round to turn-based multi-round rotation. Added round configuration lobby selector, letter-count hint generation (`_ _ _ _`), timer scaled to word difficulty, and a point scoring system based on answer speed leading to a final podium ranking.

- *Feature Integration:* Added 'Doodle Dash' multiplayer drawing game. Implemented relative-coordinate `pointermove` syncing to Firebase `child_added` nodes, ensuring cross-device aspect ratio scaling and instant state retrieval for late joiners.

- *Navigation Enhancement:* In-app notifications for new messages were purely visual. Solution: Upgraded `showNotification` to accept `onClick` callbacks, allowing users to tap a notification toast to instantly switch to the originating chat, complete with mobile drawer auto-close logic.

- *Notification Overhaul:* In-app toasts were firing redundantly for active chats. Solution: Suppressed notifications if `incomingChatId === currentChatId`. Implemented `playThemeNotification()` to route audio files based on the active `body.theme-*` class.

- *Theme Overhaul:* The Retro 2000s theme was a flat, ugly white. Solution: Injected an authentic MSN/XP Luna aesthetic using metallic silver gradients (`#ece9d8`), glossy blue accents (`#0b77e9`), text inversion, and enforced `Tahoma` as the base font.

- *UI Color Clash:* The sidebar retained a hardcoded navy-blue tint (`rgba(14, 18, 42)`) that clashed with non-blue themes. Solution: Stripped out the navy base values and enforced `var(--solid-panel)` mixed dynamically with `var(--accent)` across both desktop and mobile breakpoints.

- *UI & Logic Enhancement:* Fixed left-screen overflow on action menus via `Math.min/max` boundaries. Overhauled pinning to support up to 5 concurrent pins in groups (3 in DMs) via a horizontal CSS snap-scroll container. Pinned messages bypass the 5-day retention limit and are purged upon unpinning if expired.

- *Feature Enhancement:* Added message pinning. Included a dynamic `pinnedMessageId` listener to render a clickable banner header. Enforced group role checks (Admins/Mods only in groups; open access in DMs) for the Pin/Unpin actions.

- *Game Engine Exploit:* Players could submit invalid 5-letter gibberish strings (e.g., 'AAAAA') in Word Rush to brute-force color hints. Solution: Added a pre-submission `fetch` validation against `api.dictionaryapi.dev`, blocking progression and throwing an error toast if a 404 is returned.

- *Feature Integration:* Added 'Word Rush' (multiplayer Wordle). Implemented localized grid rendering, strict tile color validation (consuming characters to prevent duplicate yellow hints), async completion state, and ranked podium sorting based on win status, attempts, and timestamp.

- *Asset Configuration:* Reverted web UI elements back to `orion.png` for consistency, while utilizing `orion.svg` exclusively for the native Android launcher icon.

- *Asset Optimization:* Replaced legacy raster `orion.png` with scalable `orion.svg` for the favicon, auth screen, and empty chat state.

- *Game Stability & UI:* Accidental touches outside the game container closed the modal and kicked players. Dynamically injected game emojis rendered as missing glyphs. Solution: Added game modals to the global click-outside exclusion list and explicitly called `twemoji.parse()` on dynamically generated chest/victim buttons.

- *Dead Lobby Trap:* Trying to start a new game immediately after finishing one would trap the user in the dead lobby. Solution: Marked games as `status: 'finished'` at 00:00, extended the podium timeout to 5 minutes, and explicitly purged any `finished` games when a user requests a new lobby from the menu.

- *Sidebar Theming & Paywall Leak:* Liquid Glass toggles were clickable by Basic users, and the sidebar felt disconnected from the active theme. Solution: Intercepted toggle events to enforce Premium status, and injected `color-mix()` CSS to blend `--accent` into the sidebar's background and borders globally.

- *UI & Theme Overhaul:* Non-liquid glass destroyed themes, AMOLED wasn't true black, and action/game menus overflowed on mobile. Solution: Implemented fallback CSS variables (`--solid-bg`), forced #000000 on AMOLED, bounded the action menu to window width via JS, and added responsive grid/text clamping to game buttons.

- *TikTok Silent Failure:* Mobile short-links failed to embed silently due to CORS redirect restrictions. Solution: Implemented dual regex to harden full-link iframes with `encrypted-media` tags and render a graceful fallback UI message for mobile short-links.

- *Embed Misses:* YouTube Shorts and some TikTok desktop links were bypassed by strict regex. Solution: Added `/shorts/` explicitly to the YouTube filter and loosened the TikTok regex. (Note: Mobile TikTok short-links remain un-embeddable client-side due to CORS redirect blocks).

- *Feature Enhancement:* Links to TikTok and Instagram were just plain text. Solution: Parsed specific URL parameters and injected native iframe embeds directly into the chat flow.

- *Missing Samsung Keyboard Support:* Native keyboard stickers were being ignored by the text input. Solution: Added a `paste` event listener to `#message-input` to intercept rich image blobs and route them instantly through `handleMediaUpload`.

- *Nag Screen:* Premium/Admin users were still receiving the Support Us popup. Solution: Added `display: none` by default and bound the banner's visibility logic directly to the `fetchMyProfile` tier evaluation.

- *Live QR Scanner Blocked:* Missing native plugin caused Android to permanently block `getUserMedia`. Solution: Ripped out live video feed and replaced `#toggle-scanner-btn` logic with `Html5Qrcode.scanFile()` utilizing a native `<input type="file" capture="environment">`.

- *QR Camera Native Plugin Missing:* Android base APK lacked compiled @capacitor/camera code. Solution: Provided Html5Qrcode.scanFile fallback via standard file/camera capture input.

- *QR Scanner Permission Denied:* WebView threw `NotAllowedError` because native OS permissions weren't granted. Solution: Dynamically imported `@capacitor/camera` to trigger the Android native camera permission prompt before initializing the HTML5 web scanner.
- *Lobby Management:* Games lacked host reassignment and stale lobby cleanup. Solution: Added peer-to-peer host reassignment for the oldest remaining player, 5-minute empty lobby expiration, and a strict 2-player minimum to start.
- *UI Polish:* Replaced emoji paperclip with a minimalist SVG vector and overhauled poll message styling for a cleaner, cohesive aesthetic.
- *Invisible Modal Freezes:* Legacy modals opened via `display: flex` lacked the new opacity classes, creating transparent full-screen UI blocks. Solution: Injected a global MutationObserver to automatically append `modal-visible` to dynamically opened modals.
- *Unresponsive Paperclip:* Static event listeners severed during DOM refresh. Solution: Implemented global Event Delegation to dynamically route clicks for the paperclip and attachment options.
- *Null TypeError Crash:* Orphaned onclick listeners for deleted UI elements crashed app.js. Solution: Scrubbed dead listeners and properly mapped the right-side paperclip design using stable legacy DOM IDs.
- *Menu Unclickable & Console Spam:* Adblockers blocked accidental Firestore WebChannel injection, and new menu wrapper broke click targets. Solution: Stripped Firestore imports to enforce Realtime DB WebSockets and reverted menu to legacy #plus-btn design mapped to a paperclip icon.
- *Fatal Syntax Error:* Duplicate `const cameraInput` declaration crashed `app.js` on load, breaking the login screen. Solution: Removed legacy variable declarations and consolidated the camera DOM inputs.
- *Menu Invisible & Adblock Drops:* Adblockers dropped WebChannel XHRs, and the consolidated menu lacked strict z-indexing. Solution: Forced DB WebSockets and rebuilt the attachment HTML with absolute positioning and high z-index.
- *Game Mode Migration:* Flag guessing game dropped during previous UI consolidation. Solution: Successfully ported legacy game HTML, CSS, and state machine logic into the latest build.
- *Phantom UI Freezes:* Screen stopped responding to taps after scrolling. Solution: Added `touchcancel` event listener to reset stuck swipe-to-reply states when Android OS interrupts gestures.
- *Game Mode Broken:* Flag game trigger disconnected during menu consolidation. Solution: Re-bound the unified Games button to the game initialization function and secured the game modal DOM.
- *UI Fragmentation:* Redundant attachment menus on left (+) and right (paperclip). Solution: Consolidated all media, poll, and game options into a single restyled paperclip dropdown on the right.
- *UI Clipping & Crowding:* File button displaced camera, and context menu clipped off-screen at chat bottom. Solution: Consolidated attachments into a popover menu and added viewport boundary math to dynamically render context menus above or below messages.
- *Swipe Gestures:* Implemented X/Y axis touchmath to enable horizontal swipe-to-reply on message bubbles while preserving vertical chat scrolling.
- *All Photos Sending As Stickers:* The isSticker flag leaked into standard uploads, and native keyboard intercepts remained blocked by OEM WebViews. Solution: Rolled back custom sticker logic to restore standard photo bubbles.
- *Android Keyboard Block:* WebViews natively reject IME CommitContent. Solution: Bypassed keyboard restriction by adding a dedicated attachment button for gallery stickers.
- *Keyboard Media Blocked:* Android OS blocked rich media paste into standard text inputs. Solution: Converted chat input to `contenteditable='true'` div to signal rich media support to the native keyboard.
- *Native Keyboard Stickers:* Intercepted Android keyboard paste events to send local gallery/keyboard stickers as transparent images.
- *Message Menu Overlap:* Menu hidden under subsequent messages. Solution: Dynamically elevated parent message z-index when menu is active.
- *Mobile Context Menu:* Bound menu trigger directly to message tap on mobile, hiding the legacy dropdown button.
- *Viewer Download Fail:* WebViews silently block web downloads. Solution: Enforced @capacitor/filesystem to write to Directory.Documents.
- *Native Filesystem Unavailable:* Missing native plugin in build. Solution: Installed @capacitor/filesystem and compiled a new base APK.
- *OTA Check Connection Error:* App reverted to CORS-blocked releases URL. Solution: Hardcoded raw.githubusercontent.com URL into base APK v1.1.9.
- *Filesystem Plugin Unavailable:* Capacitor 3+ requires manual JS registration. Solution: Used `Capacitor.registerPlugin('Filesystem')` and string enum `'DOCUMENTS'` in v1.1.10.
- *False Negative isNative Check:* Capgo OTA obfuscated the `isNative` boolean. Solution: Bypassed boolean and checked directly for `window.Capacitor.registerPlugin` in v1.1.11.
- *Vanilla JS Bridge Failure:* Missing JS proxies for Filesystem plugin. Solution: Utilized dynamic ES module imports (`import()`) via CDN to bridge the vanilla JS directly to the native API.
- *App Lag:* DOM bloat and media RAM leaks. Solution: Capped group chat initial load to 15 messages and explicitly nullified image src/blob references to trigger garbage collection.
- *Excessive Network Requests:* App redownloaded identical chat history on every room open. Solution: Implemented stale-while-revalidate local caching to load instantly from disk and background-sync delta changes.


- *Classic Monopoly Mini-Game (`monopoly.js`):* Added a 2–6 player classic 40-space Monopoly game in Orion's full-screen minimizable arena with property buying, houses/hotels, mortgaging, live in-turn property/cash trading, Jail/Chance/Community Chest decks, strict non-negative balance End Turn lock with Bankruptcy asset transfer, and 2028 recap stat tracking.

- *Monopoly Sequenced Animations, Rent Payment Reveal & Game-Start Message Notifications:* Paced Monopoly turns into sequential dice roll → tile-by-tile token walking → board-to-screen FLIP card reveal animations with a clear Rent Payment card showing owner and amount paid, and routed all game-start lobby cards through Orion's standard message, sidebar metadata, unread counter, and notification pipeline.

- *Fixed `Unexpected token 'export'` Preventing Monopoly From Starting:* Converted `OrionWeb/js/monopoly.js` from ES-module `export` syntax to an IIFE attached to `window.Orion` matching Orion's classic script architecture, verified classic-script parsing via `vm.Script`, and confirmed `/monopoly` and Games menu launching work cleanly.

- *Fixed New-Message Auto-Scroll & Mobile Keyboard Jump on Send:* Sampled `wasNearBottom` before appending incoming message DOM (with `userScrolledUp` intent tracking) so new messages reliably auto-scroll without fighting upward scroll, and made `#send-btn` focus-proof (`tabindex="-1"` + `touchstart`/`touchend` `preventDefault()` direct dispatch) so the mobile keyboard stays completely stationary on send like Discord.

- *Monopoly Two-Stage Card Movement, Clickable Dice & Color-Matched Expandable Players:* Split movement-card turns (`Chance`, `Community Chest`, `Go To Jail`) into sequential walk-to-card → card reveal with auto-continue → automatic second walk → destination card reveal, replaced the Roll Dice button with directly clickable board dice, removed the redundant mobile Turn tab, color-matched every player card to their board street-owner color, and added click-to-expand owned property lists on player cards.

- *Fixed Mobile Profile Backdrop Blur & Santa Hat Placement:* Mounted the profile popover/modal and its backdrop as direct `document.body` siblings with strict `z-index` separation (`3390` backdrop vs `3400` card — fixing the mobile `2000 < 3390` inversion) so tapping a chat PFP on mobile only dims/blurs the background instead of the profile card itself, and switched large profile avatar Santa hats to an unclipped outer wrapper with percentage-based top-rim positioning so the hat perches cleanly on top of the avatar when opened from `@mentions` or chat.
