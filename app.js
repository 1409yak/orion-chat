/* OrionWeb/app.js — Orion Chat Main Bootstrapper & Coordinator */

import { orionState, Orion, currentChatMemberBadges, showConfirm, getChatMessagesBasePath, db, showNotification, auth, getDisplayName, MAX_STICKERS_PER_PACK, stickerMetadataCache, formatMoney, escapeHTML, isSystemChannelId, isSavedMessagesChatId, SAVED_MESSAGES_CHAT_ID, BETA_TESTS_GROUP_ID, isBetaChatOrGroup, startBetaProgramSync, stopBetaProgramSync, closeAnimatedModal, openAnimatedModal, getStickerDisplayName, VERSION_JSON_BASE_URL, CURRENT_APP_VERSION, formatStorageBytes, CLOUDFLARE_FCM_WORKER_URL, messaging, generateFriendId, userNameplateCache, allChatsStore, dataUrlToFile, activeChatDataListeners, activeUnreadListeners, activeMentionListeners, activeBugReportPreviewListeners, activeSavedMessagesPreviewListeners, activeFriendsListListeners, activeGroupChannelWatchers, localPendingUnreadChatIds, pendingViewedMessagesByChat, chatLinkUiUpdaters, updateCategoryBadges, BUG_REPORTS_CHANNEL_ID, formatSmartTimestamp, groupProfilePics, currentChatMemberNames, currentChatMemberPics, CHAT_PAGE_SIZE, viewedMessagesInSession, activeLobbyCardUnsubs, sanitizeMojibakeEmoji, pendingNameplateFetches, activeMemberStatusOffs, recentUserMessages, SPAM_IDENTICAL_MESSAGE_TIME_WINDOW_MS, SPAM_THRESHOLD, SPAM_MUTE_DURATION_MINUTES, SPAM_MESSAGE_HISTORY_LENGTH, CURRENT_VERSION, copyTextToClipboard, stripUndefinedProps, MAX_CACHED_CHATS, firebaseConfig, initializeApp, getApps, deleteApp, getAuth, initializeAuth, browserLocalPersistence, indexedDBLocalPersistence, setPersistence, updateCurrentUser, remove, ref, get, set, serverTimestamp, query, limitToLast, push, update, runTransaction, onValue, onDisconnect, getToken, onMessage, onAuthStateChanged, sendPasswordResetEmail, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut, orderByChild, equalTo, orderByKey, endBefore, startAt, onChildAdded, onChildChanged, onChildRemoved, reauthenticateWithCredential, EmailAuthProvider, updateEmail, verifyBeforeUpdateEmail, goOnline } from './js/config.js';

import { notifyIncomingMessage, applyUiPrefs, applyTheme, resolveNameplateId, applyNameplateToElement, loadNotificationSettings, notificationPrefs, renderNotificationSettingsTab, syncUiPrefToggles } from './js/themes-effects.js';

import { getGroupRoleInfo, formatRoleBadgeHtml, checkMuteStatus, applyCustomBadge, openGroupRoleModal, removeMemberFromGroup, ensureBugReportsChannel, ensureBetaTestsGroup, renderBetaTestersManager, cleanupBetaTestersManager, updateGroupMuteUI, updateMessageBadgesForUser, applyMute, BUG_REPORT_MAX_CHARS, getRemainingBugReportCooldownSeconds, markBugReportSentNow, dispatchBugReportToAppsScript, getBugsSuggestionsPlaceholder, formatTaggedBugSuggestionMessage } from './js/moderation.js';

import { uploadMediaToDrive, downscaleImageDimensions, openImageLightbox, clearStagedAttachments, sendStagedAttachmentMessage, triggerCameraCapture } from './js/uploads.js';

import { formatChatPreviewText, cleanupLobbyCardListeners, cleanupPodiumLiveListener, isGameInProgressStatus, getGameDisplayTitle, setupGameLobby, normalizeGameTypeKey, openMatchPodiumView, findCachedUserByAuthorQuery, buildQuoteCardHtml, parseQuoteCommand, linkifyAndEmbed, populatePollMessageElement, populateStickerMessageElement, patchPollCardInPlace, createPollCardElement, resolveQuotePayload } from './js/commands.js';

import { getLatestLoadedMessageTimestamp, saveChatLastReadTimestamp, clearUnreadMessagesDivider, getChatLastReadTimestamp, updateJumpToBottomButton, showChatEmptyState, findFirstUnreadMessageId, renderUnreadMessagesDividerBefore, renderChatSkeleton, renderSidebarChatSkeleton, clearSidebarChatSkeleton, updatePinnedMessageBanner, canCurrentUserPin, resetPinnedCycleToLatest, clearChatSkeleton, clearChatEmptyState, unpinMessage, pinMessage, attachTouchQuickActionsToggle, getChatDraft, setChatDraftImmediate, clearChatDraft, scheduleChatDraftSave, refreshSidebarChatPreview } from './js/chat-tools.js';

function createAuthorElement(msg, onClick) {
    const author = document.createElement('span');
    author.className = 'msg-author';
    
    const nameSpan = document.createElement('span');
    nameSpan.className = 'author-name-text';
    const isSystemMsg = msg.sender_id === 'system' || msg.senderId === 'system' || msg.sender_role === 'system' || msg.type === 'system';
    const rawSender = msg.sender_name || (isSystemMsg ? 'Orion System' : 'User');
    nameSpan.innerText = String(rawSender).substring(0, isSystemMsg ? 24 : 15);
    author.appendChild(nameSpan);

    // Explicit badge for System messages
    if (isSystemMsg) {
        const systemBadge = document.createElement('span');
        systemBadge.className = 'custom-user-badge orion-system-badge';
        systemBadge.innerHTML = `<span class="orion-ui-icon">${window.getOrionSvg('shield', 10)}</span><span>SYSTEM</span>`;
        author.appendChild(systemBadge);
        if (onClick) author.onclick = onClick;
        return author;
    }

    // Group-exclusive roles: strictly never show role badge in DMs
    const isDM = !orionState.currentChatId || !(orionState.currentChatData?.isGroup || orionState.currentChatData?.isChannel);
    if (!isDM && msg.sender_id && msg.sender_id !== 'system') {
        let roleId = null;
        if (orionState.currentChatMemberData && orionState.currentChatMemberData[msg.sender_id]) {
            roleId = orionState.currentChatMemberData[msg.sender_id].role;
        } else if (msg.sender_role) {
            roleId = msg.sender_role;
        } else if (currentChatMemberBadges.has(msg.sender_id)) {
            roleId = currentChatMemberBadges.get(msg.sender_id);
        }

        const roleInfo = getGroupRoleInfo(roleId);
        if (roleInfo && roleInfo.badge) {
            const badgeSpan = document.createElement('span');
            badgeSpan.className = 'custom-user-badge';
            badgeSpan.innerHTML = formatRoleBadgeHtml(roleInfo, 11);
            if (roleInfo.color) {
                badgeSpan.style.borderColor = roleInfo.color + '55';
                badgeSpan.style.color = roleInfo.color;
            }
            author.appendChild(badgeSpan);
        }
    }
    
    if (onClick) {
        author.onclick = onClick;
    }
    return author;
}

async function editMessage(messageId, currentText) {
    if (!orionState.currentChatId) return;

    exitReplyMode(); // Can't edit and reply at once
    orionState.currentEditingMessage = messageId;
    
    const input = document.getElementById('message-input');
    const previewBar = document.getElementById('edit-preview-bar');
    const previewText = document.getElementById('edit-preview-text');

    input.value = currentText;
    previewText.innerText = currentText;
    previewBar.style.display = 'flex';
    window.positionReplyPreview();
    
    input.focus();
    // Move cursor to end
    input.setSelectionRange(currentText.length, currentText.length);
}

async function replyToMessage(messageId, text, senderName, senderId = null) {
    if (!orionState.currentChatId) return;

    exitEditMode(); // Can't edit and reply at once
    orionState.currentReplyMessage = { id: messageId, text, name: senderName, ...(senderId ? { senderId } : {}) };

    const previewBar = document.getElementById('reply-preview-bar');
    const previewText = document.getElementById('reply-preview-text');
    const previewTitle = document.getElementById('reply-info-title');

    previewTitle.innerText = `Replying to ${senderName}`;
    previewText.innerText = text.startsWith('data:image/') ? "Image" : formatChatPreviewText(text);
    previewBar.style.display = 'flex';
    window.positionReplyPreview();
    const msgInputEl = document.getElementById('message-input');
    if (msgInputEl) {
        try {
            msgInputEl.focus({ preventScroll: true });
        } catch (_) {
            msgInputEl.focus();
        }
    }
    if (window.innerWidth <= 768) {
        const feed = document.getElementById('messages-container') || document.getElementById('chat-messages');
        if (feed && (window.isOrionAtBottom?.() || (feed.scrollHeight - feed.scrollTop - feed.clientHeight <= 30))) {
            requestAnimationFrame(() => {
                if (window.isOrionAtBottom?.()) feed.scrollTop = feed.scrollHeight;
                if (typeof window.positionReplyPreview === 'function') window.positionReplyPreview();
            });
        }
    }
}

document.getElementById('cancel-edit-btn').onclick = exitEditMode;

document.getElementById('cancel-reply-btn').onclick = exitReplyMode;

function exitEditMode() {
    orionState.currentEditingMessage = null;
    document.getElementById('edit-preview-bar').style.display = 'none';
    if (typeof window.positionReplyPreview === 'function') window.positionReplyPreview();
}

function exitReplyMode() {
    orionState.currentReplyMessage = null;
    document.getElementById('reply-preview-bar').style.display = 'none';
    if (typeof window.positionReplyPreview === 'function') window.positionReplyPreview();
}

async function deleteMessage(messageId) {
    if (!orionState.currentChatId) return;

    const confirmed = await showConfirm("Delete Message", "Are you sure you want to delete this message?");
    if (confirmed) {
        try {
            const msgBasePath = getChatMessagesBasePath(orionState.currentChatId);
            if (!msgBasePath) return;
            await remove(ref(db, `${msgBasePath}/${messageId}`));
        } catch (err) {
            console.error("Error deleting message:", err);
            
            if (err.message.includes("permission_denied")) {
                showNotification("Permission Denied: You do not have permission to delete this message.", "error");
            } else {
                showNotification("Failed to delete message.", "error");
            }
        }
    }
}

async function ensureOrionUpdatesChannel(myUid) {
    if (!myUid) return;
    const channelId = 'channel_orion_updates';
    try {
        const chatRef = ref(db, `chats/${channelId}`);
        const chatSnap = await get(chatRef);
        if (!chatSnap.exists()) {
            await set(chatRef, {
                id: channelId,
                name: "Orion Updates",
                title: "Orion Updates",
                type: "channel",
                isGroup: true,
                isChannel: true,
                isSystem: true,
                readOnly: true,
                creatorId: "system",
                description: "Official system updates and announcements",
                last_message: "🚀 Welcome to Orion Updates! All official announcements and patch notes will be posted here.",
                timestamp: serverTimestamp()
            }).catch(() => {});
        }
        // Auto-subscribe current user
        const userChatRef = ref(db, `user_chats/${myUid}/${channelId}`);
        await set(userChatRef, true).catch(() => {});
        // Ensure user membership
        if (channelId !== 'channel_orion_updates') {
            const memberRef = ref(db, `members/${channelId}/${myUid}`);
            await set(memberRef, { role: 'member' }).catch(() => {});
        } else {
            console.log('[DB] Skipping member write for read-only announcement channel.');
        }

        // Ensure initial welcome announcement exists if channel messages are empty
        const msgQuery = query(ref(db, `messages/${channelId}`), limitToLast(1));
        const msgSnap = await get(msgQuery);
        if (!msgSnap.exists() || msgSnap.size === 0) {
            const welcomeKey = push(ref(db, `messages/${channelId}`)).key;
            await set(ref(db, `messages/${channelId}/${welcomeKey}`), {
                sender_id: "system",
                sender_name: "Orion System",
                text: "🚀 Welcome to Orion Updates! All official announcements, feature updates, and patch notes will be posted here.",
                timestamp: typeof window.getServerTime === 'function' ? window.getServerTime() : Date.now(),
                createdAt: Date.now()
            }).catch(() => {});
        }
    } catch (err) {
        console.warn("[Orion Updates] Error subscribing to channel:", err);
    }
}

window.ensureOrionUpdatesChannel = ensureOrionUpdatesChannel;

function ensureSavedMessagesChat(myUid) {
    if (!myUid) return;
    const savedId = SAVED_MESSAGES_CHAT_ID;
    const subtitle = "Private notes, links & files — only you can see this";
    const existing = allChatsStore.get(savedId) || {};
    const savedChatData = {
        ...existing,
        id: savedId,
        name: "Saved Messages",
        title: "Saved Messages",
        description: subtitle,
        isSavedMessages: true,
        isGroup: false,
        isChannel: false,
        isSystem: false,
        last_message: existing.last_message || subtitle,
        timestamp: existing.timestamp || 0
    };
    allChatsStore.set(savedId, savedChatData);
    renderChatLink(savedId, savedChatData, myUid).catch(console.error);
}

window.ensureSavedMessagesChat = ensureSavedMessagesChat;

window.stickerPackPreviewCache = window.stickerPackPreviewCache || new Map();

let activeStickerUploadProgress = null;

function extractDriveFileIdFromUrl(url) {
    if (!url) return '';
    const s = String(url);
    const m = s.match(/\/d\/([a-zA-Z0-9_-]+)/) || s.match(/[?&]id=([a-zA-Z0-9_-]+)/);
    return m ? m[1] : '';
}

function isPackCreator(pack) {
    const uid = auth.currentUser?.uid;
    return Boolean(uid && pack && pack.creatorId === uid);
}

window.isPackCreator = isPackCreator;

function normalizeStickerPackObj(packId, raw) {
    if (!raw || typeof raw !== 'object') return null;
    const id = raw.id || raw.packId || packId;
    const stickersMap = {};
    if (raw.stickers && typeof raw.stickers === 'object') {
        Object.entries(raw.stickers).forEach(([sid, s]) => {
            if (!s || typeof s !== 'object' || !s.url) return;
            const normUrl = window.toDisplayableDriveImageUrl(s.url);
            const thumbUrl = window.toDisplayableDriveImageUrl(s.url, 220);
            const isGif = Boolean(s.isGif || /\.gif(?:[?#]|$)/i.test(s.url));
            const isAnimated = Boolean(s.isAnimated || isGif);
            const parsedOrder = (s.order !== undefined && s.order !== null && Number.isFinite(Number(s.order)))
                ? Number(s.order)
                : null;
            stickersMap[sid] = {
                id: s.id || sid,
                url: normUrl,
                thumbUrl,
                fileId: s.fileId || extractDriveFileIdFromUrl(s.url),
                isGif,
                isAnimated,
                addedAt: Number(s.addedAt || 0),
                order: parsedOrder,
                usageCount: Number(s.usageCount || 0)
            };
        });
    }
    return {
        id,
        name: String(raw.name || 'Untitled Pack').substring(0, 28),
        creatorId: raw.creatorId || raw.ownerId || '',
        creatorName: String(raw.creatorName || raw.authorName || 'User').substring(0, 15),
        createdAt: Number(raw.createdAt || 0),
        savedCount: Math.max(0, Number(raw.savedCount || 0)),
        usageCount: Math.max(0, Number(raw.usageCount || 0)),
        stickers: stickersMap
    };
}

function hydrateLazyStickerImages(containerEl) {
    if (!containerEl) return;
    containerEl.querySelectorAll('img.stk-lazy-img').forEach(img => {
        if (img.complete && img.naturalWidth > 0) {
            img.classList.add('is-loaded');
            img.parentElement?.classList.add('is-loaded');
        }
    });
}

function getPackStickersList(pack) {
    if (!pack || !pack.stickers) return [];
    return Object.values(pack.stickers).sort((a, b) => {
        const orderA = (a.order !== undefined && a.order !== null) ? a.order : (a.addedAt || 0);
        const orderB = (b.order !== undefined && b.order !== null) ? b.order : (b.addedAt || 0);
        if (orderA !== orderB) return orderA - orderB;
        return (a.addedAt || 0) - (b.addedAt || 0);
    });
}

function findPackByStickerId(stickerId) {
    if (!stickerId) return null;
    const cachedMeta = window.stickersCache.get(stickerId);
    if (cachedMeta?.packId && window.stickerPacksCache.has(cachedMeta.packId)) {
        return window.stickerPacksCache.get(cachedMeta.packId);
    }
    for (const pack of window.stickerPacksCache.values()) {
        if (pack?.stickers && pack.stickers[stickerId]) return pack;
    }
    return null;
}

function refreshAllOpenStickerViews() {
    if (typeof window.renderStickerCollectionsUI === 'function') {
        if (document.body.classList.contains('o2-view-stickers')) {
            window.renderStickerCollectionsUI(document.getElementById('o2-stickers-root'));
        }
    }
    if (orionState.activePickerTab === 'stickers' && document.getElementById('emoji-picker')?.style.display !== 'none') {
        renderPickerStickers();
    }
    const pickerModal = document.getElementById('sticker-picker-modal');
    if (pickerModal && (pickerModal.classList.contains('modal-visible') || pickerModal.style.display === 'flex')) {
        renderStickerPicker();
    }
    if (orionState.currentPackPreviewId) {
        const previewModal = document.getElementById('sticker-pack-preview-modal');
        if (previewModal && (previewModal.classList.contains('modal-visible') || previewModal.style.display === 'flex')) {
            updatePackPreviewCollectionButton(window.myStickerPackIds.has(orionState.currentPackPreviewId));
        }
    }
}

async function createStickerPack(packName) {
    if (!auth.currentUser) {
        showNotification("You must be logged in to create a collection.", "error");
        return null;
    }
    const cleanName = String(packName || '').trim().substring(0, 28);
    if (!cleanName) {
        showNotification("Please enter a collection name.", "info");
        return null;
    }
    const myUid = auth.currentUser.uid;
    const myName = (window.currentUsername || getDisplayName(window.currentUserData || {}) || 'User').substring(0, 15);
    const rawKey = push(ref(db, 'sticker_packs')).key;
    const packId = `pack_${String(rawKey).replace(/^-/, '')}`;

    const packData = {
        id: packId,
        name: cleanName,
        creatorId: myUid,
        creatorName: myName,
        createdAt: serverTimestamp(),
        savedCount: 1,
        usageCount: 0,
        stickers: {}
    };

    const updates = {};
    updates[`/sticker_packs/${packId}`] = packData;
    updates[`/user_sticker_packs/${myUid}/${packId}`] = true;

    try {
        await update(ref(db), updates);
        window.myStickerPackIds.add(packId);
        window.stickerPacksCache.set(packId, normalizeStickerPackObj(packId, { ...packData, createdAt: Date.now() }));
        showNotification(`Collection "${cleanName}" created!`, "success");
        return packId;
    } catch (err) {
        console.error("Error creating sticker pack:", err);
        showNotification("Failed to create sticker collection.", "error");
        return null;
    }
}

async function addPackToCollection(packId) {
    if (!auth.currentUser || !packId) return;
    const myUid = auth.currentUser.uid;
    try {
        window.myStickerPackIds.add(packId);
        await set(ref(db, `user_sticker_packs/${myUid}/${packId}`), true);
        await runTransaction(ref(db, `sticker_packs/${packId}/savedCount`), (curr) => Number(curr || 0) + 1).catch(() => {});
        showNotification("Collection added to your library!", "success");
        refreshAllOpenStickerViews();
    } catch (err) {
        console.error(err);
        showNotification("Failed to add collection to library.", "error");
    }
}

async function removePackFromCollection(packId) {
    if (!auth.currentUser || !packId) return;
    const myUid = auth.currentUser.uid;
    try {
        window.myStickerPackIds.delete(packId);
        await remove(ref(db, `user_sticker_packs/${myUid}/${packId}`));
        await runTransaction(ref(db, `sticker_packs/${packId}/savedCount`), (curr) => Math.max(0, Number(curr || 1) - 1)).catch(() => {});
        showNotification("Collection removed from your library.", "info");
        refreshAllOpenStickerViews();
    } catch (err) {
        console.error(err);
        showNotification("Failed to remove collection.", "error");
    }
}

async function isAnimatedWebPFile(file) {
    if (!file) return false;
    const isWebp = file.type === 'image/webp' || /\.webp$/i.test(file.name || '');
    if (!isWebp) return false;
    try {
        const buf = new Uint8Array(await file.slice(0, 65536).arrayBuffer());
        if (buf.length < 16) return false;
        // Verify RIFF....WEBP header
        const isRiff = buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46;
        const isWebpSig = buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50;
        if (!isRiff || !isWebpSig) return false;
        // Scan chunks for 'ANIM' (0x41 0x4E 0x49 0x4D)
        for (let i = 12; i <= buf.length - 4; i++) {
            if (buf[i] === 0x41 && buf[i + 1] === 0x4E && buf[i + 2] === 0x49 && buf[i + 3] === 0x4D) {
                return true;
            }
        }
    } catch (_) {}
    return false;
}

async function optimizeStickerFileForUpload(file) {
    if (!file) throw new Error('No file selected.');
    const fileName = String(file.name || 'sticker');
    const isGif = file.type === 'image/gif' || /\.gif$/i.test(fileName);
    const isAnimWebp = !isGif && await isAnimatedWebPFile(file);

    // Keep animated GIF & animated WebP intact so <canvas> never flattens animation
    if (isGif || isAnimWebp) {
        if (file.size > 4 * 1024 * 1024) {
            throw new Error('Animated sticker exceeds 4MB limit.');
        }
        return { file, isAnimated: true, isGif };
    }

    let sourceFile = file;
    if (fileName.toLowerCase().endsWith('.heic') || fileName.toLowerCase().endsWith('.heif') || file.type === 'image/heic' || file.type === 'image/heif') {
        if (typeof heic2any === 'function') {
            const convertedBlob = await heic2any({ blob: file, toType: 'image/png' });
            const singleBlob = Array.isArray(convertedBlob) ? convertedBlob[0] : convertedBlob;
            sourceFile = new File([singleBlob], fileName.replace(/\.(heic|heif)$/i, '.png'), { type: 'image/png' });
        }
    }

    // Decode image source (preserving transparency & aspect ratio)
    let imgSource = null;
    let srcWidth = 0;
    let srcHeight = 0;
    let objectUrl = null;
    try {
        if (typeof createImageBitmap === 'function') {
            imgSource = await createImageBitmap(sourceFile);
            srcWidth = imgSource.width;
            srcHeight = imgSource.height;
        } else {
            objectUrl = URL.createObjectURL(sourceFile);
            imgSource = await new Promise((resolve, reject) => {
                const img = new Image();
                img.onload = () => resolve(img);
                img.onerror = () => reject(new Error('Could not decode image'));
                img.src = objectUrl;
            });
            srcWidth = imgSource.naturalWidth || imgSource.width;
            srcHeight = imgSource.naturalHeight || imgSource.height;
        }

        if (!srcWidth || !srcHeight) {
            throw new Error('Invalid image dimensions');
        }

        const MAX_DIM = 320;
        const scale = Math.min(1, MAX_DIM / Math.max(srcWidth, srcHeight));
        const targetW = Math.max(1, Math.round(srcWidth * scale));
        const targetH = Math.max(1, Math.round(srcHeight * scale));

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d', { alpha: true });
        ctx.clearRect(0, 0, targetW, targetH);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(imgSource, 0, 0, targetW, targetH);

        const toBlobPromise = (mime, quality) => new Promise((resolve) => {
            canvas.toBlob((b) => resolve(b), mime, quality);
        });

        let outBlob = await toBlobPromise('image/webp', 0.82);
        let outMime = 'image/webp';
        let outExt = '.webp';
        if (!outBlob || outBlob.type !== 'image/webp') {
            outBlob = await toBlobPromise('image/png');
            outMime = 'image/png';
            outExt = '.png';
        }
        if (!outBlob) {
            throw new Error('Image encoding failed');
        }

        const baseName = fileName.replace(/\.[^.]+$/, '') || 'sticker';
        const optimizedFile = new File([outBlob], `${baseName}${outExt}`, {
            type: outMime,
            lastModified: Date.now()
        });
        return { file: optimizedFile, isAnimated: false, isGif: false };
    } finally {
        if (imgSource && typeof imgSource.close === 'function') {
            try { imgSource.close(); } catch (_) {}
        }
        if (objectUrl) {
            try { URL.revokeObjectURL(objectUrl); } catch (_) {}
        }
    }
}

function updateStickerUploadProgressUI(current, total) {
    document.querySelectorAll('.sticker-upload-progress-text').forEach(el => {
        el.textContent = `Uploading ${current} / ${total}...`;
    });
    const pct = total > 0 ? Math.min(100, Math.round((current / total) * 100)) : 0;
    document.querySelectorAll('.sticker-upload-progress-fill').forEach(el => {
        el.style.width = `${pct}%`;
    });
}

async function resolveStickerPackForOwnerAction(packId) {
    if (!packId) return null;
    let pack = window.stickerPacksCache.get(packId) || null;
    if (!pack) {
        const pSnap = await safeGet(ref(db, `sticker_packs/${packId}`));
        if (pSnap?.exists()) {
            pack = normalizeStickerPackObj(packId, pSnap.val());
            if (pack) window.stickerPacksCache.set(packId, pack);
        }
    }
    return pack;
}

async function uploadStickersToPack(packId, fileList) {
    if (!auth.currentUser) {
        showNotification("You must be logged in to upload stickers.", "error");
        return;
    }
    if (!packId) return;
    const files = Array.from(fileList || []);
    if (files.length === 0) return;

    const pack = await resolveStickerPackForOwnerAction(packId);
    if (!pack) {
        showNotification("Collection not found.", "error");
        return;
    }
    if (!isPackCreator(pack)) return;

    const existingList = getPackStickersList(pack);
    const existingCount = existingList.length;
    if (existingCount >= MAX_STICKERS_PER_PACK) {
        showNotification(`Collection is full (${MAX_STICKERS_PER_PACK}/${MAX_STICKERS_PER_PACK} stickers max).`, "error");
        return;
    }

    const existingOrders = existingList
        .map(s => s.order)
        .filter(o => o !== null && o !== undefined && Number.isFinite(o));
    let nextOrder = existingOrders.length > 0 ? Math.max(...existingOrders) + 1 : null;

    const remaining = MAX_STICKERS_PER_PACK - existingCount;
    const batch = files.slice(0, remaining);
    if (files.length > remaining) {
        showNotification(`Only ${remaining} slot${remaining === 1 ? '' : 's'} left in this collection — uploading first ${remaining}.`, "info");
    }

    let uploadedCount = 0;
    activeStickerUploadProgress = { packId, current: 0, total: batch.length };
    refreshAllOpenStickerViews();

    try {
        for (let idx = 0; idx < batch.length; idx++) {
            const rawFile = batch[idx];
            activeStickerUploadProgress = { packId, current: idx + 1, total: batch.length };
            updateStickerUploadProgressUI(idx + 1, batch.length);

            const isImageCandidate = Boolean(
                (rawFile.type && rawFile.type.startsWith('image/')) ||
                /\.(png|jpe?g|webp|gif|avif|bmp|heic|heif|svg)$/i.test(rawFile.name || '')
            );
            if (!isImageCandidate) {
                showNotification(`${rawFile.name}: Unsupported file format.`, "error");
                continue;
            }

            try {
                const { file: optimizedFile, isAnimated, isGif } = await optimizeStickerFileForUpload(rawFile);
                const driveUrl = await uploadMediaToDrive(optimizedFile, 'stickers');
                const displayUrl = window.toDisplayableDriveImageUrl(driveUrl);
                const fileId = extractDriveFileIdFromUrl(driveUrl);
                const rawKey = push(ref(db, `sticker_packs/${packId}/stickers`)).key;
                const stickerId = `stk_${String(rawKey).replace(/^-/, '')}`;
                const stickerObj = {
                    id: stickerId,
                    url: displayUrl,
                    fileId: fileId || '',
                    isAnimated: Boolean(isAnimated),
                    isGif: Boolean(isGif),
                    addedAt: serverTimestamp(),
                    usageCount: 0
                };
                if (nextOrder !== null) {
                    stickerObj.order = nextOrder++;
                }
                await set(ref(db, `sticker_packs/${packId}/stickers/${stickerId}`), stickerObj);
                uploadedCount++;
                // Update progress bar & live grid smoothly after each upload
                updateStickerUploadProgressUI(idx + 1, batch.length);
            } catch (err) {
                console.error("Failed to upload sticker to pack:", err);
                showNotification(`${rawFile.name}: ${err?.message || 'Upload failed.'}`, "error");
            }
        }
    } finally {
        activeStickerUploadProgress = null;
        refreshAllOpenStickerViews();
    }

    if (uploadedCount > 0) {
        showNotification(`Added ${uploadedCount} sticker${uploadedCount === 1 ? '' : 's'} to "${pack.name}"!`, "success");
    }
}

async function removeStickerFromPack(packId, stickerId) {
    if (!packId || !stickerId) return;
    const pack = await resolveStickerPackForOwnerAction(packId);
    if (!isPackCreator(pack)) return;
    try {
        await remove(ref(db, `sticker_packs/${packId}/stickers/${stickerId}`));
        stickerMetadataCache.delete(stickerId);
        showNotification("Sticker removed from collection.", "info");
        refreshAllOpenStickerViews();
    } catch (err) {
        console.error("Failed to remove sticker from pack:", err);
        showNotification("Couldn't remove sticker.", "error");
    }
}

async function renameStickerPack(packId, newName) {
    const clean = String(newName || '').trim().substring(0, 28);
    if (!packId || !clean) return false;
    const pack = await resolveStickerPackForOwnerAction(packId);
    if (!isPackCreator(pack)) return false;
    try {
        await update(ref(db, `sticker_packs/${packId}`), { name: clean });
        showNotification("Collection renamed.", "success");
        refreshAllOpenStickerViews();
        return true;
    } catch (err) {
        console.error("Failed to rename pack:", err);
        showNotification("Couldn't rename collection.", "error");
        return false;
    }
}

async function deleteStickerPack(packId) {
    if (!packId) return false;
    const myUid = auth.currentUser?.uid;
    const pack = await resolveStickerPackForOwnerAction(packId);
    if (!isPackCreator(pack)) return false;
    const ok = await showConfirm("Delete Collection", `Delete "${pack?.name || 'this collection'}" permanently?`);
    if (!ok) return false;
    try {
        await remove(ref(db, `sticker_packs/${packId}`));
        if (myUid) {
            await remove(ref(db, `user_sticker_packs/${myUid}/${packId}`)).catch(() => {});
            window.myStickerPackIds.delete(packId);
        }
        window.stickerPacksCache.delete(packId);
        showNotification("Collection deleted.", "success");
        refreshAllOpenStickerViews();
        return true;
    } catch (err) {
        console.error("Failed to delete pack:", err);
        showNotification("Couldn't delete collection.", "error");
        return false;
    }
}

async function reorderStickerPack(packId, orderedIds) {
    if (!packId || !Array.isArray(orderedIds) || orderedIds.length === 0) return false;
    const pack = await resolveStickerPackForOwnerAction(packId);
    if (!isPackCreator(pack)) return false;
    try {
        const updates = {};
        orderedIds.forEach((sid, index) => {
            if (sid && pack.stickers && pack.stickers[sid]) {
                updates[`stickers/${sid}/order`] = index;
                pack.stickers[sid].order = index;
            }
        });
        if (Object.keys(updates).length === 0) return false;
        window.stickerPackPreviewCache.delete(packId);
        await update(ref(db, `sticker_packs/${packId}`), updates);
        refreshAllOpenStickerViews();
        return true;
    } catch (err) {
        console.error("Failed to reorder sticker pack:", err);
        showNotification("Couldn't save sticker order.", "error");
        return false;
    }
}

async function shuffleStickerPack(packId) {
    if (!packId) return false;
    const pack = await resolveStickerPackForOwnerAction(packId);
    if (!isPackCreator(pack)) return false;
    const list = getPackStickersList(pack);
    if (list.length <= 1) return false;
    const ids = list.map(s => s.id);
    // Fisher-Yates shuffle
    for (let i = ids.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [ids[i], ids[j]] = [ids[j], ids[i]];
    }
    const ok = await reorderStickerPack(packId, ids);
    if (ok) {
        showNotification("Sticker order shuffled!", "success");
    }
    return ok;
}

window.addStickerToPack = uploadStickersToPack;

window.deleteStickerFromPack = removeStickerFromPack;

window.renameStickerPack = renameStickerPack;

window.deleteStickerPack = deleteStickerPack;

window.reorderStickerPack = reorderStickerPack;

window.shuffleStickerPack = shuffleStickerPack;

let communityStickerSortMode = 'popular';

async function triggerStickerUploadToPackFlow(packId) {
    if (!auth.currentUser) {
        showNotification("You must be logged in to upload stickers.", "error");
        return;
    }
    const pack = await resolveStickerPackForOwnerAction(packId);
    if (!isPackCreator(pack)) return;
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/webp,image/gif,image/avif,image/bmp,image/*';
    input.multiple = true;
    input.onchange = async (e) => {
        if (e.target.files?.length) {
            await uploadStickersToPack(packId, e.target.files);
        }
    };
    input.click();
}

async function openStickerPackPreview(stickerId, explicitPackId = null, fallbackUrl = null) {
    if (!stickerId && !explicitPackId) return;
    const modal = document.getElementById('sticker-pack-preview-modal');
    const titleElem = document.getElementById('pack-preview-title');
    const authorElem = document.getElementById('pack-preview-author');
    const statsElem = document.getElementById('sticker-preview-stats');
    const gridElem = document.getElementById('pack-preview-stickers-grid');
    const actionBtn = document.getElementById('toggle-pack-collection-btn');
    const footerElem = modal?.querySelector('.sticker-pack-preview-footer');
    if (!modal || !gridElem) return;

    orionState.currentPackPreviewId = null;
    if (statsElem) statsElem.innerHTML = '';
    if (actionBtn) actionBtn.style.display = 'none';
    if (footerElem) {
        footerElem.querySelector('#manage-pack-preview-btn')?.remove();
        footerElem.querySelector('#delete-sticker-preview-btn')?.remove();
    }

    let pack = explicitPackId ? window.stickerPacksCache.get(explicitPackId) : null;
    if (!pack && explicitPackId) {
        const snap = await safeGet(ref(db, `sticker_packs/${explicitPackId}`));
        if (snap?.exists()) {
            pack = normalizeStickerPackObj(explicitPackId, snap.val());
            if (pack) window.stickerPacksCache.set(pack.id, pack);
        }
    }
    if (!pack && stickerId) {
        pack = findPackByStickerId(stickerId);
    }

    if (pack) {
        orionState.currentPackPreviewId = pack.id;
        const stickers = getPackStickersList(pack);
        titleElem.innerText = pack.name;
        authorElem.innerText = `By ${pack.creatorName || 'User'}`;
        if (statsElem) {
            statsElem.innerHTML = `
                <span class="sticker-stat-pill">${stickers.length} / ${MAX_STICKERS_PER_PACK} stickers</span>
                <span class="sticker-stat-pill"><span class="orion-ui-icon">${window.getOrionSvg('users', 13)}</span><span>${formatMoney(pack.savedCount)} saved</span></span>
                <span class="sticker-stat-pill"><span class="orion-ui-icon">${window.getOrionSvg('flame', 13)}</span><span>${formatMoney(pack.usageCount)} uses</span></span>
            `;
        }

        gridElem.className = 'sticker-preview-grid';
        gridElem.style.cssText = '';
        gridElem.innerHTML = '';

        if (stickers.length === 0) {
            gridElem.innerHTML = '<p style="grid-column:1/-1; text-align:center; opacity:0.65; margin:20px 0;">This collection has no stickers yet.</p>';
        } else {
            const sig = stickers.map(s => `${s.id}:${s.order ?? s.addedAt ?? 0}:${s.thumbUrl || s.url}`).join('|');
            const cachedPreview = window.stickerPackPreviewCache.get(pack.id);
            let tiles = null;
            if (cachedPreview && cachedPreview.sig === sig) {
                tiles = cachedPreview.tiles;
            } else {
                tiles = stickers.map(s => {
                    const thumbSrc = s.thumbUrl || window.toDisplayableDriveImageUrl(s.url, 220);
                    const tile = document.createElement('div');
                    tile.className = 'sticker-preview-tile';
                    tile.dataset.stickerId = s.id;
                    tile.innerHTML = `<img class="stk-lazy-img" src="${escapeHTML(thumbSrc)}" alt="Sticker" loading="lazy" decoding="async" referrerpolicy="no-referrer" onload="this.classList.add('is-loaded');this.parentElement&&this.parentElement.classList.add('is-loaded')" onerror="window.handleDriveImgError(this, '${escapeHTML(s.url)}', 220)">`;
                    tile.onclick = () => {
                        if (orionState.currentChatId && !isSystemChannelId(orionState.currentChatId)) {
                            orionState.currentStickerPickerMessageId = s.id;
                            orionState.currentStickerPickerPackId = pack.id;
                            orionState.currentStickerPickerUrl = s.url;
                            closeAnimatedModal(modal);
                            orionState.currentPackPreviewId = null;
                            sendMessage();
                        }
                    };
                    return tile;
                });
                window.stickerPackPreviewCache.set(pack.id, { sig, tiles });
            }

            const frag = document.createDocumentFragment();
            tiles.forEach(tile => {
                tile.classList.toggle('highlighted', Boolean(stickerId && tile.dataset.stickerId === stickerId));
                frag.appendChild(tile);
            });
            gridElem.appendChild(frag);
            hydrateLazyStickerImages(gridElem);
        }

        const isInLibrary = window.myStickerPackIds.has(pack.id);
        updatePackPreviewCollectionButton(isInLibrary);

        const isCreator = Boolean(pack && auth.currentUser && pack.creatorId === auth.currentUser.uid);
        if (isCreator && footerElem) {
            const manageBtn = document.createElement('button');
            manageBtn.type = 'button';
            manageBtn.id = 'manage-pack-preview-btn';
            manageBtn.className = 'glass-btn-secondary with-svg-icon';
            manageBtn.textContent = 'Manage Pack';
            manageBtn.onclick = () => {
                closeAnimatedModal(modal);
                orionState.currentPackPreviewId = null;
                if (typeof window.openStickerCollectionsModal === 'function') {
                    window.openStickerCollectionsModal('packs', pack.id);
                }
            };
            footerElem.appendChild(manageBtn);
        }
        openAnimatedModal(modal);
        return;
    }

    // Legacy single-sticker fallback (stickers without a packId)
    let meta = stickerId ? (window.stickersCache.get(stickerId) || null) : null;
    if (!meta && stickerId) {
        const metaSnap = await safeGet(ref(db, `sticker_metadata/${stickerId}`));
        meta = metaSnap?.val() || null;
    }

    const displayUrl = window.toDisplayableDriveImageUrl(meta?.storagePath || fallbackUrl || '');
    if (!meta && !displayUrl) {
        titleElem.innerText = 'Sticker';
        authorElem.innerText = '';
        gridElem.className = '';
        gridElem.style.cssText = 'display:flex; justify-content:center; padding: 24px 0;';
        gridElem.innerHTML = '<p style="text-align:center; opacity:0.6; margin:0;">This sticker no longer exists.</p>';
        openAnimatedModal(modal);
        return;
    }

    titleElem.innerText = meta ? getStickerDisplayName(meta) : 'Sticker';
    let ownerName = 'Orion User';
    if (meta?.ownerId) {
        const ownerSnap = await safeGet(ref(db, `users/${meta.ownerId}`));
        ownerName = getDisplayName(ownerSnap?.val() || {});
    }
    authorElem.innerText = meta ? `By ${ownerName} • Legacy Sticker` : 'Legacy Sticker';
    if (statsElem && meta) {
        const statsSnap = await safeGet(ref(db, `stickerStats/${stickerId}`));
        const sVal = statsSnap?.val() || {};
        const ownersCount = sVal.owners ? Object.keys(sVal.owners).length : 1;
        statsElem.innerHTML = `
            <span class="sticker-stat-pill"><span class="orion-ui-icon">${window.getOrionSvg('users', 13)}</span><span>${formatMoney(ownersCount)} saved</span></span>
            <span class="sticker-stat-pill"><span class="orion-ui-icon">${window.getOrionSvg('flame', 13)}</span><span>${formatMoney(Number(sVal.usageCount || 0))} uses</span></span>
        `;
    }

    gridElem.className = '';
    gridElem.style.cssText = 'display:flex; justify-content:center; padding: 12px 0;';
    gridElem.innerHTML = '';
    const img = document.createElement('img');
    img.src = displayUrl;
    img.alt = titleElem.innerText;
    img.referrerPolicy = 'no-referrer';
    img.setAttribute('referrerpolicy', 'no-referrer');
    img.onerror = () => window.handleDriveImgError(img, meta?.storagePath || fallbackUrl);
    img.style.cssText = 'max-width:220px; max-height:220px; object-fit:contain; border-radius:14px;';
    gridElem.appendChild(img);

    const isLegacyOwner = Boolean(meta && auth.currentUser && meta.ownerId === auth.currentUser.uid);
    if (isLegacyOwner && footerElem) {
        const deleteBtn = document.createElement('button');
        deleteBtn.type = 'button';
        deleteBtn.id = 'delete-sticker-preview-btn';
        deleteBtn.className = 'glass-btn-secondary with-svg-icon';
        deleteBtn.style.color = '#ff6b6b';
        deleteBtn.innerHTML = `<span class="orion-ui-icon"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg></span><span>Delete Sticker</span>`;
        deleteBtn.onclick = async () => {
            const deleted = await deleteSticker(stickerId);
            if (deleted) closeAnimatedModal(modal);
        };
        footerElem.appendChild(deleteBtn);
    }
    openAnimatedModal(modal);
}

function updatePackPreviewCollectionButton(isInCollection) {
    const toggleBtn = document.getElementById('toggle-pack-collection-btn');
    if (!toggleBtn || !orionState.currentPackPreviewId) return;

    toggleBtn.style.display = '';
    if (isInCollection) {
        toggleBtn.innerText = 'Remove from Library';
        toggleBtn.className = 'glass-btn-secondary';
        toggleBtn.style.color = '#f87171';
        toggleBtn.onclick = () => removePackFromCollection(orionState.currentPackPreviewId);
    } else {
        toggleBtn.innerText = '+ Add Collection to Library';
        toggleBtn.className = 'glass-btn-primary sticker-accent-btn';
        toggleBtn.style.color = '';
        toggleBtn.onclick = () => addPackToCollection(orionState.currentPackPreviewId);
    }
}

async function deleteSticker(stickerId) {
    const confirmed = await showConfirm("Delete Sticker", "Are you sure you want to delete this sticker?");
    if (!confirmed) return false;

    const myUid = auth.currentUser?.uid;
    if (!myUid) return false;
    const stickerMetaSnap = await get(ref(db, `sticker_metadata/${stickerId}`));
    const stickerMeta = stickerMetaSnap.val();

    if (!stickerMeta || stickerMeta.ownerId !== myUid) {
        showNotification("You don't have permission to delete this sticker.", "error");
        return false;
    }

    try {
        const tasks = [
            remove(ref(db, `sticker_metadata/${stickerId}`)),
            remove(ref(db, `stickerStats/${stickerId}`)),
            remove(ref(db, `user_stickers/${myUid}/${stickerId}`))
        ];
        if (stickerMeta.ownerId && stickerMeta.ownerId !== myUid) {
            tasks.push(remove(ref(db, `user_stickers/${stickerMeta.ownerId}/${stickerId}`)));
        }
        await Promise.all(tasks);
        stickerMetadataCache.delete(stickerId);
        showNotification("Sticker deleted.", "success");
        refreshAllOpenStickerViews();
        return true;
    } catch (error) {
        console.error("Error deleting sticker:", error);
        showNotification("Failed to delete sticker.", "error");
        return false;
    }
}

// (Touch long-press & desktop context menu are handled in js/chat-tools.js)

async function toggleReaction(messageId, emoji, stickerMeta = null) {
    if (!orionState.currentChatId || !auth.currentUser || !emoji) return;
    window.Orion?.native?.haptics?.impact?.('LIGHT');
    const myUid = auth.currentUser.uid;
    const rawStr = String(emoji);
    const safeKey = rawStr.replace(/[.#$\[\]/]/g, '_');
    const msgBasePath = getChatMessagesBasePath(orionState.currentChatId, myUid);
    if (!msgBasePath) return;
    const reactionRef = ref(db, `${msgBasePath}/${messageId}/reactions/${safeKey}/${myUid}`);

    try {
        const snap = await get(reactionRef);
        if (snap.exists()) {
            await remove(reactionRef);
        } else {
            const updates = {
                [`${msgBasePath}/${messageId}/reactions/${safeKey}/${myUid}`]: true
            };
            if (safeKey.startsWith('stk_')) {
                const stkId = safeKey.slice(4);
                const resolvedMeta = stickerMeta || (() => {
                    const cached = window.stickersCache?.get(stkId) || stickerMetadataCache?.get(stkId);
                    if (cached) {
                        return {
                            type: 'sticker',
                            id: stkId,
                            url: cached.thumbnailStoragePath || cached.storagePath || cached.url || '',
                            label: getStickerDisplayName(cached)
                        };
                    }
                    const pack = findPackByStickerId(stkId);
                    if (pack) {
                        const found = getPackStickersList(pack).find(s => s.id === stkId);
                        if (found) {
                            return {
                                type: 'sticker',
                                id: stkId,
                                url: found.url || found.thumbUrl || '',
                                thumbUrl: found.thumbUrl || '',
                                label: pack.name || 'Sticker'
                            };
                        }
                    }
                    return null;
                })();
                if (resolvedMeta && (resolvedMeta.url || resolvedMeta.thumbUrl)) {
                    updates[`${msgBasePath}/${messageId}/reactionMeta/${safeKey}`] = {
                        type: 'sticker',
                        id: stkId,
                        url: resolvedMeta.url || resolvedMeta.thumbUrl,
                        thumbUrl: resolvedMeta.thumbUrl || '',
                        label: resolvedMeta.label || 'Sticker'
                    };
                    window.Orion?.recents?.addSticker?.({
                        id: stkId,
                        url: resolvedMeta.url || resolvedMeta.thumbUrl,
                        thumbUrl: resolvedMeta.thumbUrl || '',
                        label: resolvedMeta.label || 'Sticker'
                    });
                }
            } else {
                window.Orion?.recents?.addEmoji?.(rawStr);
            }
            await update(ref(db), updates);
            window.Orion?.stats?.trackReaction?.();
            if (safeKey.startsWith('stk_')) {
                const stkId = safeKey.slice(4);
                if (stkId) {
                    const parentPack = findPackByStickerId(stkId);
                    if (parentPack) {
                        runTransaction(ref(db, `sticker_packs/${parentPack.id}/usageCount`), (curr) => (Number(curr || 0) + 1)).catch(() => {});
                        runTransaction(ref(db, `sticker_packs/${parentPack.id}/stickers/${stkId}/usageCount`), (curr) => (Number(curr || 0) + 1)).catch(() => {});
                    } else {
                        runTransaction(ref(db, `stickerStats/${stkId}/usageCount`), (curr) => (Number(curr || 0) + 1)).catch(() => {});
                        set(ref(db, `stickerStats/${stkId}/usedBy/${myUid}`), true).catch(() => {});
                    }
                }
            }
        }
    } catch (err) {
        console.error("Reaction error:", err);
    }
}

function setupPresence(uid) {
    const statusRef = ref(db, `users/${uid}/status`);
    const connectedRef = ref(db, ".info/connected");

    onValue(connectedRef, (snap) => {
        if (snap.val() === true) {
            onDisconnect(statusRef).set("offline");
            set(statusRef, "online");
        }
    });
}

async function setupCapacitorPushNotifications(uid) {
    try {
        // Resolve PushNotifications plugin from Capacitor global bridge or dynamic import
        let PushNotifications = window.Capacitor?.Plugins?.PushNotifications;
        if (!PushNotifications && window.Capacitor) {
            try {
                const module = await import('@capacitor/push-notifications');
                PushNotifications = module.PushNotifications;
            } catch (e) {
                // Ignore dynamic import failure in non-bundled browser mode
            }
        }

        const isNative = window.Capacitor && (
            (typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform()) ||
            (window.Capacitor.getPlatform && window.Capacitor.getPlatform() !== 'web') ||
            Boolean(PushNotifications)
        );

        if (!isNative || !PushNotifications) {
            return false; // Fall back to Web FCM
        }

        console.log('Initializing Capacitor Native Push Notifications...');

        // 1. Create default Android notification channel if supported
        if (typeof PushNotifications.createChannel === 'function') {
            try {
                await PushNotifications.createChannel({
                    id: 'default',
                    name: 'Default',
                    description: 'Standard notifications for new messages',
                    importance: 5,
                    visibility: 1,
                    sound: 'default',
                    vibration: true
                });
                console.log('Capacitor default notification channel ensured');
            } catch (chanErr) {
                console.warn('Could not create notification channel:', chanErr);
            }
        }

        // 2. Permission check and request
        let permStatus = await PushNotifications.checkPermissions();
        console.log('Capacitor Push initial permission status:', permStatus);

        if (permStatus.receive === 'prompt' || permStatus.receive === 'prompt-with-rationale') {
            permStatus = await PushNotifications.requestPermissions();
            console.log('Capacitor Push requested permission status:', permStatus);
        }

        if (permStatus.receive !== 'granted') {
            console.warn('Capacitor Push notification permission not granted:', permStatus.receive);
            return true; // Handled natively, but permission denied
        }

        // 3. Register for push notifications with native OS (FCM on Android)
        await PushNotifications.register();

        // 4. Setup Listeners
        await PushNotifications.removeAllListeners();

        // Registration success: FCM / APNS token received
        await PushNotifications.addListener('registration', async (token) => {
            console.log('Capacitor Push registration success! Token:', token.value);
            if (uid && token?.value) {
                try {
                    const tokenClean = token.value.replace(/[.#$[\]]/g, '_');
                    const updates = {};
                    updates[`users/${uid}/fcmToken`] = token.value;
                    updates[`users/${uid}/fcmTokens/${tokenClean}`] = true;
                    await update(ref(db), updates);

                    console.log('Successfully saved native FCM token to Firebase for user:', uid);
                } catch (err) {
                    console.error('Failed to save native FCM token to Firebase:', err);
                }
            }
        });

        // Registration error
        await PushNotifications.addListener('registrationError', (error) => {
            console.error('Capacitor Push registration error:', error);
        });

        // Foreground push notification received
        await PushNotifications.addListener('pushNotificationReceived', (notification) => {
            console.log('Capacitor push notification received in foreground:', notification);
            const notifData = notification?.data || {};
            const myUid = auth.currentUser?.uid;
            const pushDedupeKey = notifData.messageId || (notifData.chatId ? `chat_${notifData.chatId}_${String(notification?.body || '').slice(0, 32)}` : '');
            if (pushDedupeKey && window.Orion?.native?.localNotifications?.markAndCheckDuplicate?.(pushDedupeKey)) {
                return;
            }
            const isReplyToMe = Boolean(myUid && notifData.replyToSenderId && notifData.replyToSenderId === myUid);
            const isMention = Boolean(
                isReplyToMe ||
                (typeof window.Orion?.isUserMentionedInMessage === 'function'
                    ? window.Orion.isUserMentionedInMessage(notification?.body || '', myUid, currentChatMemberNames)
                    : /@(?:everyone|here)\b/i.test(notification?.body || ''))
            );
            notifyIncomingMessage({
                chatId: notifData.chatId,
                title: notification.title || 'New Message',
                body: notification.body || '',
                isMention,
                isReplyToMe
            });
        });

        // Notification clicked / action performed by user
        await PushNotifications.addListener('pushNotificationActionPerformed', (action) => {
            console.log('Capacitor push notification action performed:', action);
            const data = action.notification?.data;
            if (data?.chatId) {
                openChat(data.chatId, data.chatTitle || 'Chat');
            }
        });

        return true;
    } catch (err) {
        console.warn('Capacitor Push Notifications setup failed or not supported in this environment:', err);
        return false;
    }
}

function formatOrionNotifPreview(msgData) {
    if (!msgData || typeof msgData !== 'object') return 'New message';
    if (msgData.gameInvite || msgData.isGameInvite || msgData.type === 'game_invite') {
        const gRaw = String(msgData.gameType || msgData.gameInvite?.gameType || msgData.text || '').toLowerCase();
        if (gRaw.includes('monopoly')) return '🎩 Started Monopoly!';
        if (gRaw.includes('uno')) return '🃏 Started UNO No Mercy!';
        if (gRaw.includes('doodle')) return '🎨 Started Doodle Dash!';
        if (gRaw.includes('word')) return '📝 Started Word Rush!';
        if (gRaw.includes('spy')) return '🕵️ Started Spy!';
        return '🚩 Started a game!';
    }
    if (msgData.type === 'gif' || msgData.gifUrl || (typeof window.isGifUrl === 'function' && window.isGifUrl(msgData.imageUrl))) {
        return '🎞️ Sent a GIF';
    }
    if (msgData.stickerId || msgData.type === 'sticker') return '🎭 Sent a sticker';
    if (msgData.videoUrl || msgData.type === 'video') return '🎬 Sent a video';
    if (msgData.audioUrl || msgData.voiceUrl || msgData.type === 'audio' || msgData.type === 'voice') return '🎤 Voice message';
    if (msgData.type === 'location') return msgData.label ? `📍 Shared a location: ${msgData.label}` : '📍 Shared a location';
    if (msgData.imageUrl || msgData.type === 'image') return '📷 Sent a photo';
    if (msgData.fileUrl || msgData.type === 'file') return msgData.fileName ? `📄 ${msgData.fileName}` : '📄 Sent a file';
    if (msgData.poll) return `📊 Poll: ${msgData.poll.question || 'New poll'}`;
    const txt = String(msgData.text || '').trim();
    if (!txt) return 'New message';
    return txt.length > 140 ? `${txt.slice(0, 137)}...` : txt;
}

function getNativeNotifPrefs() {
    return window.Orion?.native?.localNotifications?.getPrefs?.() || {
        messageAlerts: true,
        gameAlerts: true,
        notifyOtherChats: true
    };
}

async function syncNativeNotifPermissionStatus() {
    const statusEl = document.getElementById('native-notif-perm-status');
    const toggleMsg = document.getElementById('toggle-native-msg-alerts');
    const toggleGame = document.getElementById('toggle-native-game-alerts');
    const toggleOther = document.getElementById('toggle-native-other-chats');
    const prefs = getNativeNotifPrefs();
    if (toggleMsg) toggleMsg.checked = prefs.messageAlerts !== false;
    if (toggleGame) toggleGame.checked = prefs.gameAlerts !== false;
    if (toggleOther) toggleOther.checked = prefs.notifyOtherChats !== false;

    if (!statusEl) return;
    const ln = window.Orion?.native?.localNotifications;
    if (!ln || !ln.isAvailable()) {
        statusEl.textContent = 'Running on web — install the Android app for system notifications.';
        statusEl.style.color = '';
        return;
    }
    const perm = await ln.checkPermissions();
    const disp = String(perm?.display || 'default').toLowerCase();
    if (disp === 'granted') {
        statusEl.textContent = 'Permission: Granted';
        statusEl.style.color = '#6ee7b7';
    } else if (disp === 'denied') {
        statusEl.textContent = 'Permission: Denied — enable in Android Settings';
        statusEl.style.color = '#fca5a5';
    } else {
        statusEl.textContent = 'Permission: Not requested yet';
        statusEl.style.color = '#fde047';
    }
}

async function saveNativeNotifPrefs(partial) {
    const ln = window.Orion?.native?.localNotifications;
    const next = ln?.savePrefs ? ln.savePrefs(partial) : { ...getNativeNotifPrefs(), ...partial };
    const uid = auth?.currentUser?.uid;
    if (uid) {
        try {
            await set(ref(db, `users/${uid}/settings/notifications`), next);
        } catch (_) {}
    }
    return next;
}

async function maybeDispatchNativeChatNotification({ chatId, msgId = null, msgData = null, senderName = '', titleOverride = '', bodyOverride = '', isGameStart = false }) {
    const ln = window.Orion?.native?.localNotifications;
    if (!ln || !ln.isAvailable() || !chatId) return false;
    if (isSavedMessagesChatId(chatId)) return false;

    const myUid = auth?.currentUser?.uid;
    const msgSenderUid = msgData ? (msgData.sender_id || msgData.sender || msgData.senderId || '') : '';
    if (msgSenderUid && window.Orion?.isUserBlocked?.(msgSenderUid)) return false;
    if (typeof window.Orion?.isDmPartnerBlocked === 'function' && window.Orion.isDmPartnerBlocked(chatId)) return false;
    if (msgData && myUid && msgSenderUid === myUid) return false;

    const prefs = getNativeNotifPrefs();
    const isGame = Boolean(isGameStart || msgData?.gameInvite || msgData?.isGameInvite || msgData?.type === 'game_invite');
    if (isGame && prefs.gameAlerts === false) return false;
    if (!isGame && prefs.messageAlerts === false) return false;

    const inBg = Boolean(window.Orion?.native?.isAppInBackground?.() || document.hidden);
    const isOtherChat = chatId !== orionState.currentChatId;
    if (!inBg && (!isOtherChat || prefs.notifyOtherChats === false)) return false;

    if (typeof window.getEffectiveChatNotificationPref === 'function') {
        const chatPref = window.getEffectiveChatNotificationPref(chatId);
        if (chatPref?.mode === 'muted') return false;
        if (chatPref?.mode === 'mentions') {
            const mentioned = Boolean(window.Orion?.isUserMentionedInMessage?.(msgData || bodyOverride || '', myUid, currentChatMemberNames));
            if (!mentioned) return false;
        }
    }

    const dedupeKey = msgId ? `msg_${msgId}` : `chat_${chatId}_${String(bodyOverride || msgData?.text || '').slice(0, 32)}`;
    if (ln.markAndCheckDuplicate(dedupeKey)) return false;

    const chatMeta = allChatsStore.get(chatId) || (chatId === orionState.currentChatId ? orionState.currentChatData : null) || {};
    const isGroup = Boolean(chatMeta.isGroup || chatMeta.isChannel || chatMeta.groupId || chatMeta.type === 'channel');
    const preview = bodyOverride || formatOrionNotifPreview(msgData);
    const sName = senderName || msgData?.sender_name || msgData?.senderName || 'Someone';

    let title = titleOverride;
    let body = preview;
    if (!title) {
        if (isGroup) {
            const grpName = chatMeta.groupName || chatMeta.parentGroupName || chatMeta.title || chatMeta.name || 'Group';
            const chName = chatMeta.channelName || chatMeta.name || chatMeta.title || 'general';
            title = grpName !== chName ? `${grpName} · #${chName.replace(/^#/, '')}` : grpName;
            body = `${sName}: ${preview}`;
        } else {
            title = sName;
            body = preview;
        }
    }

    return await ln.schedule({
        id: ln.makeNotifId(dedupeKey),
        title,
        body,
        channelId: isGame ? 'orion_games' : 'orion_messages',
        extra: {
            kind: 'chat',
            chatType: isGroup ? 'group' : 'dm',
            chatId,
            groupId: chatMeta.groupId || null,
            channelId: isGroup ? chatId : null,
            chatTitle: title,
            messageId: msgId || null
        }
    });
}

let _nativeLocalNotifUnsub = null;
async function setupNativeLocalNotifications(uid) {
    const ln = window.Orion?.native?.localNotifications;
    if (!ln || !ln.isAvailable()) {
        syncNativeNotifPermissionStatus();
        return;
    }

    await ln.ensureChannels();

    // Sync user notification settings from RTDB
    if (_nativeLocalNotifUnsub) {
        try { _nativeLocalNotifUnsub(); } catch (_) {}
        _nativeLocalNotifUnsub = null;
    }
    if (uid) {
        _nativeLocalNotifUnsub = onValue(ref(db, `users/${uid}/settings/notifications`), (snap) => {
            if (snap.exists() && snap.val()) {
                ln.savePrefs(snap.val());
                syncNativeNotifPermissionStatus();
            }
        });
    }

    // Request permission cleanly once per install on Android 13–16
    try {
        const perm = await ln.checkPermissions();
        const prompted = localStorage.getItem('orion_local_notif_prompted') === '1';
        if ((perm?.display === 'prompt' || perm?.display === 'prompt-with-rationale') && !prompted) {
            localStorage.setItem('orion_local_notif_prompted', '1');
            await ln.requestPermissions();
        }
    } catch (_) {}

    await ln.addActionListener((action) => {
        const extra = action?.notification?.extra || {};
        if (extra.kind === 'game') {
            if (extra.game === 'monopoly' && typeof window.OrionMonopoly?.restore === 'function') {
                const restored = window.OrionMonopoly.restore();
                if (!restored && extra.chatId) openChat(extra.chatId, 'Monopoly');
            } else if (extra.game === 'uno' && typeof window.OrionUno?.restore === 'function') {
                const restored = window.OrionUno.restore();
                if (!restored && extra.chatId) openChat(extra.chatId, 'UNO No Mercy');
            } else if (extra.chatId) {
                openChat(extra.chatId, 'Chat');
            }
        } else if (extra.kind === 'chat' && extra.chatId) {
            openChat(extra.chatId, extra.chatTitle || 'Chat');
        }
    });

    syncNativeNotifPermissionStatus();
}

window.maybeDispatchNativeChatNotification = maybeDispatchNativeChatNotification;
window.syncNativeNotifPermissionStatus = syncNativeNotifPermissionStatus;
window.formatOrionNotifPreview = formatOrionNotifPreview;

if (typeof window.Orion?.native?.localNotifications?.addActionListener === 'function') {
    window.Orion.native.localNotifications.addActionListener((action) => {
        const extra = action?.notification?.extra || {};
        if (extra.kind === 'chat' && extra.chatId && typeof openChat === 'function') {
            openChat(extra.chatId, extra.chatTitle || 'Chat');
        }
    });
}

(function initOrionForeverNativeFeatures() {
    const n = window.Orion?.native;
    if (!n) return;

    // 1. Subtle light haptic on any Settings/UI toggle switch flip
    document.addEventListener('change', (e) => {
        const t = e.target;
        if (t && t.matches && t.matches('.switch input[type="checkbox"]') && t.id !== 'toggle-haptics') {
            n.haptics?.impact?.('LIGHT');
        }
    }, true);

    // 2. Haptic Feedback & Privacy Screen toggles (Settings -> App & System)
    const hapticsToggle = document.getElementById('toggle-haptics');
    if (hapticsToggle) {
        hapticsToggle.checked = n.haptics?.isEnabled ? n.haptics.isEnabled() : true;
        hapticsToggle.addEventListener('change', () => {
            n.haptics?.setEnabled?.(hapticsToggle.checked);
            if (hapticsToggle.checked) n.haptics?.impact?.('LIGHT');
        });
    }

    const privacyToggle = document.getElementById('toggle-privacy-screen');
    if (privacyToggle) {
        privacyToggle.checked = n.privacyScreen?.isPrefEnabled ? n.privacyScreen.isPrefEnabled() : false;
        privacyToggle.addEventListener('change', () => {
            if (privacyToggle.checked) {
                n.privacyScreen?.enable?.().catch?.(() => {});
            } else {
                n.privacyScreen?.disable?.().catch?.(() => {});
            }
        });
    }

    // 3. One-tap Android Notification & Battery Optimization buttons (Settings -> Notifications)
    const sysToolsCard = document.getElementById('native-android-system-tools');
    if (sysToolsCard && n.nativeSettings?.isAvailable?.()) {
        sysToolsCard.style.display = '';
        document.getElementById('btn-open-android-notif-settings')?.addEventListener('click', () => {
            n.haptics?.impact?.('LIGHT');
            n.nativeSettings.openNotificationSettings?.();
        });
        document.getElementById('btn-open-android-battery-settings')?.addEventListener('click', () => {
            n.haptics?.impact?.('LIGHT');
            n.nativeSettings.openBatteryOptimization?.();
        });
    }

    // 4. Network Auto-Reconnect Indicator (@capacitor/network)
    const offlineBanner = document.getElementById('orion-offline-banner');
    let wasOffline = false;
    const handleNetStatus = (status) => {
        const connected = status ? Boolean(status.connected) : true;
        if (offlineBanner) {
            offlineBanner.style.display = connected ? 'none' : 'flex';
        }
        if (connected && wasOffline) {
            try { goOnline(db); } catch (_) {}
            try { window.firebase?.database?.().goOnline?.(); } catch (_) {}
        }
        wasOffline = !connected;
    };
    n.network?.getStatus?.().then(handleNetStatus).catch?.(() => {});
    n.network?.addListener?.(handleNetStatus);

    // 5. Native In-App Browser (Chrome Custom Tabs) for external http(s) links in chat messages
    //    Allows direct .apk links to fall through to system browser/downloader so installs work!
    if (n.browser?.isAvailable?.()) {
        document.addEventListener('click', (e) => {
            const link = e.target?.closest?.('#chat-messages a[href], .message a[href], .message-text a[href]');
            if (!link) return;
            const rawHref = (link.getAttribute('href') || link.href || '').trim();
            if (!/^https?:\/\//i.test(rawHref)) return;
            // Skip Orion invite links (handled by config.js)
            if (typeof window.extractOrionInviteCode === 'function' && window.extractOrionInviteCode(rawHref)) return;
            // Allow .apk downloads to open in system browser / downloader
            if (/\.apk(\?|#|$)/i.test(rawHref) || link.hasAttribute('download')) return;
            e.preventDefault();
            e.stopPropagation();
            const toolbarColor = window.Orion?._activeThemeHex || '#0a0a12';
            n.browser.open(rawHref, { toolbarColor }).catch?.(() => {});
        }, true);
    }

    // 6. Dynamic Home-Screen App Shortcuts (@capawesome/capacitor-app-shortcuts)
    const executeShortcutTarget = (shortcutId) => {
        if (!shortcutId) return;
        const id = String(shortcutId).toLowerCase();
        if (id === 'games') {
            const gamesModal = document.getElementById('games-library-modal');
            const gamesBtn = document.getElementById('open-games-option');
            if (gamesModal && typeof openAnimatedModal === 'function') {
                openAnimatedModal(gamesModal);
            } else if (gamesBtn) {
                gamesBtn.click();
            }
        } else if (id === 'updates') {
            if (typeof openChat === 'function') {
                openChat('channel_orion_updates', 'Orion Updates');
            }
        } else if (id === 'bugs') {
            if (typeof window.openBugSuggestionModal === 'function') {
                window.openBugSuggestionModal('bug');
            }
        }
    };

    if (n.appShortcuts?.isAvailable?.()) {
        n.appShortcuts.set([
            { id: 'games', title: 'Games', description: 'Open Orion Games Hub' },
            { id: 'updates', title: 'Updates', description: 'View Orion Updates channel' },
            { id: 'bugs', title: 'Bugs & Suggestions', description: 'Report a bug or idea' }
        ]).catch?.(() => {});
        n.appShortcuts.addClickListener?.((event) => {
            const sid = event?.shortcutId;
            if (!sid) return;
            if (auth?.currentUser) {
                setTimeout(() => executeShortcutTarget(sid), 120);
            } else {
                window.__orionPendingShortcutId = sid;
            }
        });
        // Flush any shortcut queued before auth finished
        const flushTimer = setInterval(() => {
            if (window.__orionPendingShortcutId && auth?.currentUser) {
                const pending = window.__orionPendingShortcutId;
                window.__orionPendingShortcutId = null;
                clearInterval(flushTimer);
                setTimeout(() => executeShortcutTarget(pending), 350);
            }
        }, 500);
        setTimeout(() => clearInterval(flushTimer), 15000);
    }

    // 7. Initial Status Bar sync to current theme
    if (n.statusBar?.isAvailable?.()) {
        const activeThemeClass = (document.body.className.match(/\btheme-([^\s]+)/) || [])[1] || 'default';
        setTimeout(() => {
            try {
                const cs = getComputedStyle(document.body);
                const bg = (cs.getPropertyValue('--bg-primary') || cs.backgroundColor || '').trim();
                const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
                let hex = '#0a0a12';
                let isLight = activeThemeClass === 'light';
                if (m) {
                    const r = parseInt(m[1], 10), g = parseInt(m[2], 10), b = parseInt(m[3], 10);
                    hex = `#${[r, g, b].map((x) => Math.max(0, Math.min(255, x)).toString(16).padStart(2, '0')).join('')}`;
                    isLight = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 > 0.58;
                }
                window.Orion._activeThemeHex = hex;
                n.statusBar.setBackgroundColor(hex);
                n.statusBar.setStyle(isLight ? 'LIGHT' : 'DARK');
            } catch (_) {}
        }, 120);
    }

    // 8. Smart Hardware Auto-Tuning (@capacitor/device + navigator.deviceMemory)
    (async () => {
        try {
            const devMem = Number(navigator.deviceMemory || 0);
            const info = await (n.device?.getInfo?.().catch(() => null) || Promise.resolve(null));
            const isLowRam = (devMem > 0 && devMem <= 4) || Boolean(info && Number(info.memUsed || 0) > 0 && devMem > 0 && devMem <= 4);
            window.Orion._isLowRamDevice = isLowRam;
            if (isLowRam) {
                try {
                    if (localStorage.getItem('orion_monopoly_perf') === null) {
                        localStorage.setItem('orion_monopoly_perf', JSON.stringify({
                            use2DTokens: true,
                            fastAnimations: false,
                            lowPower3D: true
                        }));
                    }
                } catch (_) {}
            }
        } catch (_) {}
    })();

    // 9. Zero-flash SplashScreen hide after initial UI paint (5000ms safety timeout also lives in native-bridge.js)
    const hideSplashNow = () => {
        requestAnimationFrame(() => {
            requestAnimationFrame(() => {
                n.splashScreen?.hide?.({ fadeOutDuration: 200 }).catch?.(() => {});
            });
        });
    };
    if (document.readyState === 'complete') {
        setTimeout(hideSplashNow, 150);
    } else {
        window.addEventListener('load', () => setTimeout(hideSplashNow, 150), { once: true });
    }

    // 10. Save to Gallery helper (@capacitor-community/media into 'Orion' album, Web download fallback)
    window.saveOrionMediaToGallery = async function(mediaUrl, options = {}) {
        if (!mediaUrl) return false;
        const isVideo = Boolean(options.isVideo);
        const rawUrl = String(mediaUrl).trim();
        if (isVideo && typeof n.downloadMedia === 'function') {
            const driveIdVid = typeof n.extractGoogleDriveFileId === 'function'
                ? n.extractGoogleDriveFileId(rawUrl)
                : (typeof window.extractDriveFileId === 'function' ? window.extractDriveFileId(rawUrl) : null);
            const normalizedVidUrl = typeof n.normalizeDriveDownloadUrl === 'function'
                ? n.normalizeDriveDownloadUrl(rawUrl)
                : rawUrl;
            const vidName = options.filename || (driveIdVid ? `orion-video-${driveIdVid.slice(0, 10)}.mp4` : `orion-video-${Date.now()}.mp4`);
            try {
                const res = await n.downloadMedia({
                    url: normalizedVidUrl,
                    remoteUrl: rawUrl,
                    filename: vidName,
                    mimeType: options.mimeType || 'video/mp4',
                    buttonEl: options.buttonEl || null
                });
                return Boolean(res && res.ok !== false);
            } catch (err) {
                console.warn('[MEDIA] downloadMedia error:', err);
                return false;
            }
        }
        const displayUrl = (typeof window.toDisplayableDriveImageUrl === 'function' && !isVideo)
            ? window.toDisplayableDriveImageUrl(rawUrl)
            : rawUrl;
        const driveId = typeof window.extractDriveFileId === 'function' ? window.extractDriveFileId(rawUrl) : null;
        const directUrl = driveId
            ? `${CLOUDFLARE_FCM_WORKER_URL}/download-file/${encodeURIComponent(driveId)}?name=${encodeURIComponent(`orion_${Date.now()}.${isVideo ? 'mp4' : 'jpg'}`)}`
            : displayUrl;

        const mediaPlugin = n.media;
        if (mediaPlugin?.isAvailable?.()) {
            try {
                let savePath = directUrl;
                // Prefer downloading to cache on Android when fetching through worker/remote URL
                if (/^https?:/i.test(directUrl) && n.filesystem?.isAvailable?.()) {
                    try {
                        const resp = await fetch(directUrl);
                        if (resp.ok) {
                            const blob = await resp.blob();
                            const b64 = await new Promise((resolve, reject) => {
                                const fr = new FileReader();
                                fr.onload = () => {
                                    const s = String(fr.result || '');
                                    const idx = s.indexOf(',');
                                    resolve(idx >= 0 ? s.slice(idx + 1) : s);
                                };
                                fr.onerror = reject;
                                fr.readAsDataURL(blob);
                            });
                            const ext = isVideo ? 'mp4' : (blob.type.includes('png') ? 'png' : (blob.type.includes('webp') ? 'webp' : (blob.type.includes('gif') ? 'gif' : 'jpg')));
                            const cached = await n.filesystem.writeCacheFile(`orion_gallery/orion_${Date.now()}.${ext}`, b64);
                            if (cached) savePath = cached;
                        }
                    } catch (_) {}
                }
                let albumIdentifier = undefined;
                try {
                    const albumsRes = await mediaPlugin.getAlbums();
                    const list = Array.isArray(albumsRes?.albums) ? albumsRes.albums : [];
                    const found = list.find((a) => String(a?.name || '').toLowerCase() === 'orion');
                    if (found?.identifier) albumIdentifier = found.identifier;
                } catch (_) {}
                const payload = Object.assign({ path: savePath }, albumIdentifier ? { albumIdentifier } : { albumIdentifier: 'Orion' });
                const res = isVideo ? await mediaPlugin.saveVideo(payload) : await mediaPlugin.savePhoto(payload);
                if (res !== null) {
                    n.haptics?.impact?.('LIGHT');
                    showNotification?.('Saved to Gallery', 'success');
                    return true;
                }
            } catch (err) {
                console.warn('[MEDIA] saveToGallery failed, falling back to download:', err);
            }
        }
        // Web fallback
        if (typeof window.downloadOrionFile === 'function') {
            return window.downloadOrionFile(driveId || rawUrl, `orion_${Date.now()}.${isVideo ? 'mp4' : 'jpg'}`);
        }
        return false;
    };

    // 11. Native Outbound Share helper (@capacitor/share with Web Share / clipboard fallback)
    window.shareOrionContent = async function(options = {}) {
        const title = String(options.title || 'Orion');
        const text = String(options.text || '');
        const url = String(options.url || '');
        const files = Array.isArray(options.files) ? options.files : undefined;
        if (!text && !url && (!files || !files.length)) return false;

        if (n.share?.isAvailable?.()) {
            const payload = { title };
            if (text) payload.text = text;
            if (url) payload.url = url;
            if (files && files.length) payload.files = files;
            const res = await n.share.share(payload);
            if (res !== false) {
                n.haptics?.impact?.('LIGHT');
                return true;
            }
        }
        if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
            try {
                await navigator.share({ title, text, url: url || undefined });
                return true;
            } catch (_) {}
        }
        const fallbackStr = [text, url].filter(Boolean).join('\n');
        if (fallbackStr && typeof copyTextToClipboard === 'function') {
            const ok = await copyTextToClipboard(fallbackStr);
            if (ok) showNotification?.('Copied to clipboard', 'success');
            return ok;
        }
        return false;
    };

    // 12. Bind @capgo/capacitor-share-target plugin listener into existing "Send to Chat..." modal
    if (n.shareTarget?.isAvailable?.()) {
        n.shareTarget.addListener((payload) => {
            if (payload && typeof window.handleIncomingSharePayload === 'function') {
                window.handleIncomingSharePayload(payload);
            }
        });
    }

    // 13. Biometric App Lock (@capgo/capacitor-native-biometric)
    const APP_LOCK_KEY = 'orion_app_lock_enabled';
    const APP_LOCK_TIMEOUT_KEY = 'orion_app_lock_timeout';
    const lockScreenEl = document.getElementById('orion-lock-screen');
    const unlockBtn = document.getElementById('orion-unlock-btn');
    const appLockRow = document.getElementById('app-lock-setting-row');
    const appLockToggle = document.getElementById('toggle-app-lock');
    const appLockTimeoutRow = document.getElementById('app-lock-timeout-row');
    const appLockTimeoutSelect = document.getElementById('select-app-lock-timeout');
    let _isLocked = false;
    let _lastBackgroundedAt = 0;

    function isAppLockEnabled() {
        try { return localStorage.getItem(APP_LOCK_KEY) === 'true'; } catch (_) { return false; }
    }
    function getAppLockTimeoutMs() {
        try {
            const v = Number(localStorage.getItem(APP_LOCK_TIMEOUT_KEY) || 0);
            return Number.isFinite(v) && v >= 0 ? v : 0;
        } catch (_) { return 0; }
    }
    function showLockScreen(autoPrompt = true) {
        if (!lockScreenEl || !isAppLockEnabled()) return;
        _isLocked = true;
        window.Orion._isAppLocked = true;
        lockScreenEl.style.display = 'flex';
        if (autoPrompt) {
            setTimeout(() => { attemptUnlock(); }, 180);
        }
    }
    function hideLockScreen() {
        _isLocked = false;
        window.Orion._isAppLocked = false;
        if (lockScreenEl) lockScreenEl.style.display = 'none';
        if (typeof window.flushPendingOrionDeepLink === 'function') {
            window.flushPendingOrionDeepLink();
        }
    }
    async function attemptUnlock() {
        if (!_isLocked) return true;
        const ok = await n.biometric?.verifyIdentity?.({
            reason: 'Unlock Orion',
            title: 'Unlock Orion',
            useFallback: true
        });
        if (ok) {
            n.haptics?.impact?.('LIGHT');
            hideLockScreen();
            return true;
        }
        return false;
    }
    unlockBtn?.addEventListener('click', () => { attemptUnlock(); });

    (async () => {
        if (!n.biometric?.isAvailable?.()) return;
        const avail = await n.biometric.checkAvailability({ useFallback: true });
        if (!avail?.isAvailable) return;
        if (appLockRow) appLockRow.style.display = '';
        if (appLockToggle) {
            appLockToggle.checked = isAppLockEnabled();
            if (appLockTimeoutRow) appLockTimeoutRow.style.display = appLockToggle.checked ? '' : 'none';
            appLockToggle.addEventListener('change', async () => {
                const desired = appLockToggle.checked;
                const verified = await n.biometric.verifyIdentity({
                    reason: 'Confirm your identity to update App Lock',
                    title: 'Confirm Identity',
                    useFallback: true
                });
                if (!verified) {
                    appLockToggle.checked = !desired;
                    if (appLockTimeoutRow) appLockTimeoutRow.style.display = appLockToggle.checked ? '' : 'none';
                    return;
                }
                try { localStorage.setItem(APP_LOCK_KEY, desired ? 'true' : 'false'); } catch (_) {}
                if (appLockTimeoutRow) appLockTimeoutRow.style.display = desired ? '' : 'none';
                n.haptics?.impact?.('LIGHT');
                showNotification?.(desired ? 'App Lock enabled.' : 'App Lock disabled.', 'success');
            });
        }
        if (appLockTimeoutSelect) {
            appLockTimeoutSelect.value = String(getAppLockTimeoutMs());
            appLockTimeoutSelect.addEventListener('change', () => {
                try { localStorage.setItem(APP_LOCK_TIMEOUT_KEY, String(Number(appLockTimeoutSelect.value) || 0)); } catch (_) {}
            });
        }
        // Cold-start lock when enabled
        if (isAppLockEnabled()) {
            showLockScreen(true);
        }
        // Background/foreground resume lock with timeout & external-activity anti-loop guard
        n.deepLinks?.onAppStateChange?.((state) => {
            if (!state) return;
            if (state.isActive === false) {
                _lastBackgroundedAt = Date.now();
            } else if (state.isActive === true) {
                if (!isAppLockEnabled() || _isLocked) return;
                if (n.shouldSuppressLock?.()) return;
                const elapsed = _lastBackgroundedAt > 0 ? (Date.now() - _lastBackgroundedAt) : 0;
                if (_lastBackgroundedAt > 0 && elapsed >= getAppLockTimeoutMs()) {
                    showLockScreen(true);
                }
            }
        });
    })();

    // 14. Speech-to-Text Dictation (@capgo/capacitor-speech-recognition + Web fallback)
    const dictatePill = document.getElementById('orion-dictation-pill');
    const dictateMenuBtn = document.getElementById('dictate-option-btn');
    let _dictPrefix = '';
    if (dictateMenuBtn && !n.speechRecognition?.isAvailable?.()) {
        dictateMenuBtn.style.display = 'none';
    }
    window._orionDictationActive = false;

    window.stopOrionDictation = async function() {
        if (!window._orionDictationActive) return;
        window._orionDictationActive = false;
        if (dictatePill) dictatePill.style.display = 'none';
        try { await n.speechRecognition?.stop?.(); } catch (_) {}
    };

    n.speechRecognition?.onPartialResults?.((ev) => {
        if (!window._orionDictationActive) return;
        const input = document.getElementById('message-input');
        if (!input) return;
        const acc = String(ev?.accumulated || '').trim();
        const match = Array.isArray(ev?.matches) ? String(ev.matches[0] || '').trim() : '';
        const spoken = [acc, match].filter(Boolean).join(' ').trim();
        if (!spoken) return;
        input.value = _dictPrefix ? `${_dictPrefix} ${spoken}` : spoken;
        input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    n.speechRecognition?.onListeningState?.((ev) => {
        if (ev?.status === 'stopped' && window._orionDictationActive) {
            window._orionDictationActive = false;
            if (dictatePill) dictatePill.style.display = 'none';
        }
    });

    window.toggleOrionDictation = async function() {
        if (window._orionDictationActive) {
            await window.stopOrionDictation();
            return;
        }
        const sr = n.speechRecognition;
        if (!sr || !sr.isAvailable()) {
            showNotification?.('Dictation is not available on this device.', 'info');
            return;
        }
        const perm = await sr.requestPermissions();
        if (String(perm?.speechRecognition || '').toLowerCase() === 'denied') {
            showNotification?.('Microphone permission is needed for dictation.', 'error');
            return;
        }
        const input = document.getElementById('message-input');
        _dictPrefix = input ? input.value.trimEnd() : '';
        window._orionDictationActive = true;
        if (dictatePill) dictatePill.style.display = 'inline-flex';
        n.haptics?.impact?.('LIGHT');
        try {
            await sr.start({ partialResults: true, popup: false });
        } catch (err) {
            window._orionDictationActive = false;
            if (dictatePill) dictatePill.style.display = 'none';
            showNotification?.('Could not start dictation.', 'error');
        }
    };
    dictatePill?.addEventListener('click', () => { window.stopOrionDictation(); });

    // 15. Central orion:// Deep Link Router (cold-start + warm-start + auth/lock queue)
    let _pendingDeepLinkUrl = null;
    async function executeDeepLink(rawUrl) {
        if (!rawUrl) return false;
        const str = String(rawUrl).trim();
        const m = str.match(/^orion:\/\/([a-z0-9_-]+)(?:\/([^?#]*))?/i);
        if (!m) return false;
        const root = m[1].toLowerCase();
        const parts = (m[2] || '').split('/').filter(Boolean).map((p) => decodeURIComponent(p));

        if (root === 'updates') {
            if (typeof openChat === 'function') openChat('channel_orion_updates', 'Orion Updates');
            return true;
        }
        if (root === 'bugs') {
            if (typeof openChat === 'function') openChat('channel_bug_reports', 'Bugs & Suggestions');
            return true;
        }
        if (root === 'chat') {
            const kind = (parts[0] || '').toLowerCase();
            if (kind === 'dm' && parts[1]) {
                const partnerUid = parts[1];
                const myUid = auth?.currentUser?.uid;
                if (myUid && typeof openChat === 'function') {
                    const dmId = [myUid, partnerUid].sort().join('_');
                    openChat(dmId, 'Chat');
                    return true;
                }
            } else if (kind === 'group' && parts[1]) {
                const groupId = parts[1];
                const channelId = parts[2] || null;
                if (channelId && typeof openChat === 'function') {
                    openChat(channelId, 'Channel');
                    return true;
                }
                // Default to first channel in the group if omitted
                if (typeof allChatsStore !== 'undefined' && allChatsStore) {
                    for (const [cid, c] of allChatsStore.entries()) {
                        if (cid === groupId || c?.groupId === groupId) {
                            openChat(cid, c?.name || c?.title || 'Group');
                            return true;
                        }
                    }
                }
                if (typeof openChat === 'function') openChat(groupId, 'Group');
                return true;
            }
        }
        if (root === 'game') {
            const gType = (parts[0] || '').toLowerCase();
            const gId = parts[1] || '';
            if (gType === 'monopoly' && gId && typeof window.OrionMonopoly?.openByGameId === 'function') {
                const ok = await window.OrionMonopoly.openByGameId(gId);
                if (!ok) showNotification?.('That Monopoly game is no longer available.', 'info');
                return ok;
            }
            if (gType === 'uno' && gId && typeof window.OrionUno?.openByGameId === 'function') {
                const ok = await window.OrionUno.openByGameId(gId);
                if (!ok) showNotification?.('That UNO game is no longer available.', 'info');
                return ok;
            }
            const gm = document.getElementById('games-library-modal');
            if (gm && typeof openAnimatedModal === 'function') openAnimatedModal(gm);
            return true;
        }
        return false;
    }

    window.flushPendingOrionDeepLink = function() {
        if (!_pendingDeepLinkUrl) return;
        if (!auth?.currentUser || window.Orion._isAppLocked) return;
        const url = _pendingDeepLinkUrl;
        _pendingDeepLinkUrl = null;
        setTimeout(() => { executeDeepLink(url).catch(() => {}); }, 250);
    };

    window.Orion.handleDeepLink = function(url) {
        if (!url || !/^orion:\/\//i.test(String(url).trim())) return false;
        if (!auth?.currentUser || window.Orion._isAppLocked) {
            _pendingDeepLinkUrl = String(url).trim();
            return true;
        }
        executeDeepLink(String(url).trim()).catch(() => {});
        return true;
    };

    n.deepLinks?.onUrlOpen?.((url) => {
        window.Orion.handleDeepLink(url);
    });
    n.deepLinks?.getLaunchUrl?.().then((url) => {
        if (url) window.Orion.handleDeepLink(url);
    }).catch(() => {});

    // Periodically flush pending deep link once Firebase Auth finishes restoring session
    const dlFlushTimer = setInterval(() => {
        if (_pendingDeepLinkUrl && auth?.currentUser && !window.Orion._isAppLocked) {
            window.flushPendingOrionDeepLink();
        }
    }, 600);
    setTimeout(() => clearInterval(dlFlushTimer), 20000);

    // 16. Share App Link & QR Code buttons inside Group Info modal
    document.getElementById('group-info-share-app-link-btn')?.addEventListener('click', () => {
        const cid = orionState.currentChatId;
        const cData = orionState.currentChatData || {};
        if (!cid) return;
        const deepUrl = cData.groupId
            ? `orion://chat/group/${encodeURIComponent(cData.groupId)}/${encodeURIComponent(cid)}`
            : `orion://chat/group/${encodeURIComponent(cid)}`;
        if (typeof window.shareOrionContent === 'function') {
            window.shareOrionContent({ title: cData.name || cData.title || 'Orion Chat', text: 'Open this chat in Orion:', url: deepUrl });
        }
    });
    document.getElementById('group-info-qr-app-link-btn')?.addEventListener('click', () => {
        const cid = orionState.currentChatId;
        const cData = orionState.currentChatData || {};
        if (!cid || typeof window.openOrionQrModal !== 'function') return;
        const deepUrl = cData.groupId
            ? `orion://chat/group/${encodeURIComponent(cData.groupId)}/${encodeURIComponent(cid)}`
            : `orion://chat/group/${encodeURIComponent(cid)}`;
        window.openOrionQrModal({
            heading: 'App Link QR Code',
            title: cData.name || cData.title || 'Orion Chat',
            subtitle: 'Scan with Orion to open this chat',
            value: deepUrl,
            copyText: deepUrl,
            copyLabel: 'Copy Link'
        });
    });

    // 17. Native QR Code Scanner (@capacitor-mlkit/barcode-scanning)
    const scanQrBtn = document.getElementById('btn-scan-qr-code');
    if (scanQrBtn && n.barcodeScanning?.isAvailable?.()) {
        scanQrBtn.style.display = 'inline-flex';
        scanQrBtn.addEventListener('click', async (e) => {
            e.stopPropagation();
            const bs = n.barcodeScanning;
            try {
                const mod = await bs.isModuleAvailable();
                if (!mod?.available) {
                    showNotification?.('Preparing QR scanner...', 'info');
                    await bs.installModule();
                }
                const res = await bs.scan({ formats: ['QR_CODE'] });
                const raw = String(res?.barcodes?.[0]?.rawValue || res?.barcodes?.[0]?.displayValue || '').trim();
                if (!raw) return;
                if (/^orion:\/\//i.test(raw) && typeof window.Orion?.handleDeepLink === 'function') {
                    n.haptics?.notification?.('SUCCESS');
                    window.Orion.handleDeepLink(raw);
                } else {
                    showNotification?.('Not an Orion QR code.', 'info');
                }
            } catch (err) {
                console.warn('[QR] Scan failed:', err);
                showNotification?.('Could not open QR scanner.', 'error');
            }
        });
    }

    // 18. Native AAC Voice Notes (capacitor-voice-recorder + Web MediaRecorder fallback)
    const recBar = document.getElementById('orion-voice-rec-bar');
    const recTimerEl = document.getElementById('orion-voice-rec-timer');
    const recPauseBtn = document.getElementById('orion-voice-rec-pause-btn');
    const recCancelBtn = document.getElementById('orion-voice-rec-cancel-btn');
    const recSendBtn = document.getElementById('orion-voice-rec-send-btn');
    let _recTimer = null;
    let _recStartAt = 0;
    let _recPausedMs = 0;
    let _recPauseStart = 0;
    let _recPaused = false;
    let _webRecorder = null;
    let _webChunks = [];
    window._orionVoiceRecActive = false;

    function updateRecTimerUi() {
        if (!recTimerEl) return;
        const elapsed = Math.max(0, Date.now() - _recStartAt - _recPausedMs - (_recPaused ? (Date.now() - _recPauseStart) : 0));
        const sec = Math.floor(elapsed / 1000);
        recTimerEl.textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
    }
    function resetRecUi() {
        window._orionVoiceRecActive = false;
        _recPaused = false;
        if (_recTimer) { clearInterval(_recTimer); _recTimer = null; }
        if (recBar) recBar.style.display = 'none';
        if (recPauseBtn) recPauseBtn.textContent = 'Pause';
    }
    window.cancelOrionVoiceNote = async function() {
        if (!window._orionVoiceRecActive) return;
        resetRecUi();
        n.haptics?.impact?.('LIGHT');
        if (n.voiceRecorder?.isAvailable?.()) {
            try { await n.voiceRecorder.stop(); } catch (_) {}
        }
        if (_webRecorder) {
            try { _webRecorder.stream?.getTracks?.().forEach((t) => t.stop()); _webRecorder.stop(); } catch (_) {}
            _webRecorder = null;
            _webChunks = [];
        }
    };
    window.startOrionVoiceNote = async function() {
        if (window._orionVoiceRecActive) return;
        if (!orionState.currentChatId) {
            showNotification?.('Open a chat first to record a voice note.', 'info');
            return;
        }
        const vr = n.voiceRecorder;
        if (vr?.isAvailable?.()) {
            const perm = await vr.requestPermissions();
            if (!perm?.value) {
                showNotification?.('Microphone permission is needed to record voice notes.', 'error');
                return;
            }
            const ok = await vr.start();
            if (!ok?.value) {
                showNotification?.('Could not start recording.', 'error');
                return;
            }
        } else if (navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined') {
            try {
                const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
                _webChunks = [];
                _webRecorder = new MediaRecorder(stream);
                _webRecorder.ondataavailable = (ev) => { if (ev.data?.size > 0) _webChunks.push(ev.data); };
                _webRecorder.start();
            } catch (_) {
                showNotification?.('Microphone permission is needed to record voice notes.', 'error');
                return;
            }
        } else {
            showNotification?.('Voice recording is not supported here.', 'info');
            return;
        }
        window._orionVoiceRecActive = true;
        _recStartAt = Date.now();
        _recPausedMs = 0;
        _recPaused = false;
        if (recBar) recBar.style.display = 'flex';
        updateRecTimerUi();
        _recTimer = setInterval(updateRecTimerUi, 400);
        n.haptics?.impact?.('LIGHT');
    };
    recPauseBtn?.addEventListener('click', async () => {
        if (!window._orionVoiceRecActive) return;
        if (!_recPaused) {
            _recPaused = true;
            _recPauseStart = Date.now();
            recPauseBtn.textContent = 'Resume';
            if (n.voiceRecorder?.isAvailable?.()) await n.voiceRecorder.pause();
            else if (_webRecorder?.state === 'recording') _webRecorder.pause();
        } else {
            _recPausedMs += Date.now() - _recPauseStart;
            _recPaused = false;
            recPauseBtn.textContent = 'Pause';
            if (n.voiceRecorder?.isAvailable?.()) await n.voiceRecorder.resume();
            else if (_webRecorder?.state === 'paused') _webRecorder.resume();
        }
    });
    recCancelBtn?.addEventListener('click', () => { window.cancelOrionVoiceNote(); });
    recSendBtn?.addEventListener('click', async () => {
        if (!window._orionVoiceRecActive) return;
        const durationMs = Math.max(0, Date.now() - _recStartAt - _recPausedMs - (_recPaused ? (Date.now() - _recPauseStart) : 0));
        resetRecUi();
        n.haptics?.impact?.('LIGHT');
        if (n.voiceRecorder?.isAvailable?.()) {
            const res = await n.voiceRecorder.stop();
            const b64 = res?.value?.recordDataBase64;
            const mime = res?.value?.mimeType || 'audio/aac';
            if (!b64) return;
            const bin = atob(b64);
            const bytes = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
            const ext = mime.includes('mp4') ? 'm4a' : (mime.includes('webm') ? 'webm' : 'aac');
            const file = new File([bytes], `voice_${Date.now()}.${ext}`, { type: mime, lastModified: Date.now() });
            await window.uploadAndSendOrionVoiceNote?.(file, res?.value?.msDuration || durationMs);
        } else if (_webRecorder) {
            const rec = _webRecorder;
            _webRecorder = null;
            await new Promise((resolve) => {
                rec.onstop = async () => {
                    rec.stream?.getTracks?.().forEach((t) => t.stop());
                    const blob = new Blob(_webChunks, { type: rec.mimeType || 'audio/webm' });
                    _webChunks = [];
                    if (blob.size > 0) {
                        const file = new File([blob], `voice_${Date.now()}.webm`, { type: blob.type || 'audio/webm', lastModified: Date.now() });
                        await window.uploadAndSendOrionVoiceNote?.(file, durationMs);
                    }
                    resolve();
                };
                try { rec.stop(); } catch (_) { resolve(); }
            });
        }
    });
    n.deepLinks?.onAppStateChange?.((state) => {
        if (state && state.isActive === false && window._orionVoiceRecActive) {
            window.cancelOrionVoiceNote();
        }
    });

    // 19. Offline ML Kit Message Translation (@capacitor-mlkit/translation)
    const TRANS_LANG_KEY = 'orion_translate_target_lang';
    const LANG_OPTIONS = [
        ['en', 'English'], ['es', 'Spanish'], ['fr', 'French'], ['de', 'German'],
        ['it', 'Italian'], ['pt', 'Portuguese'], ['ru', 'Russian'], ['ar', 'Arabic'],
        ['hi', 'Hindi'], ['zh', 'Chinese'], ['ja', 'Japanese'], ['ko', 'Korean'],
        ['tr', 'Turkish'], ['nl', 'Dutch'], ['pl', 'Polish'], ['el', 'Greek']
    ];
    function guessSourceLang(text) {
        const s = String(text || '');
        if (/[\u0400-\u04FF]/.test(s)) return 'ru';
        if (/[\u0600-\u06FF]/.test(s)) return 'ar';
        if (/[\u4E00-\u9FFF]/.test(s)) return 'zh';
        if (/[\u3040-\u30FF]/.test(s)) return 'ja';
        if (/[\uAC00-\uD7AF]/.test(s)) return 'ko';
        if (/[\u0900-\u097F]/.test(s)) return 'hi';
        if (/[\u0370-\u03FF]/.test(s)) return 'el';
        const tgt = getPreferredTargetLang();
        return tgt === 'en' ? 'es' : 'en';
    }
    function getPreferredTargetLang() {
        try {
            const saved = localStorage.getItem(TRANS_LANG_KEY);
            if (saved) return saved;
        } catch (_) {}
        return String(navigator.language || 'en').slice(0, 2).toLowerCase() || 'en';
    }
    async function refreshTranslationPacksUI() {
        const row = document.getElementById('offline-translation-packs-row');
        const summary = document.getElementById('offline-translation-packs-summary');
        if (!row || !summary || !n.translation?.isAvailable?.()) return;
        row.style.display = '';
        const res = await n.translation.getDownloadedModels();
        const langs = Array.isArray(res?.languages) ? res.languages : [];
        summary.textContent = langs.length ? `Downloaded: ${langs.map((l) => l.toUpperCase()).join(', ')}` : 'No packs downloaded';
    }
    refreshTranslationPacksUI();
    document.getElementById('btn-clear-translation-packs')?.addEventListener('click', async () => {
        if (!n.translation?.isAvailable?.()) return;
        const res = await n.translation.getDownloadedModels();
        const langs = Array.isArray(res?.languages) ? res.languages : [];
        for (const l of langs) {
            await n.translation.deleteDownloadedModel(l);
        }
        await refreshTranslationPacksUI();
        showNotification?.(langs.length ? 'Offline translation packs removed.' : 'No packs to remove.', 'success');
    });

    window.translateOrionMessage = async function(wrapEl, rawText, overrideSrc = null, overrideTgt = null) {
        if (!n.translation?.isAvailable?.() || !rawText) return;
        const host = wrapEl?.querySelector?.('.msg-bubble') || wrapEl || document.body;
        let card = host.querySelector?.('.orion-translation-card');
        if (!card) {
            card = document.createElement('div');
            card.className = 'orion-translation-card';
            host.appendChild(card);
        }
        const srcLang = overrideSrc || guessSourceLang(rawText);
        const tgtLang = overrideTgt || getPreferredTargetLang();
        const makeOpts = (sel) => LANG_OPTIONS.map(([code, name]) => `<option value="${code}"${code === sel ? ' selected' : ''}>${name}</option>`).join('');
        card.innerHTML = `<div class="orion-translation-head"><span>Translating ${srcLang.toUpperCase()} → ${tgtLang.toUpperCase()}...</span></div>`;
        try {
            const dl = await n.translation.getDownloadedModels();
            const have = new Set(Array.isArray(dl?.languages) ? dl.languages : []);
            for (const code of [srcLang, tgtLang]) {
                if (!have.has(code)) {
                    card.innerHTML = `<div class="orion-translation-head"><span>Downloading offline language pack (${code.toUpperCase()})...</span></div>`;
                    await n.translation.downloadModel(code);
                }
            }
            const res = await n.translation.translate({ text: rawText, sourceLanguage: srcLang, targetLanguage: tgtLang });
            const outText = String(res?.text || '').trim();
            if (!outText) throw new Error('Empty translation');
            card.innerHTML = `
                <div class="orion-translation-head">
                    <span>Translated</span>
                    <select data-tr="src" aria-label="Source language">${makeOpts(srcLang)}</select>
                    <span>→</span>
                    <select data-tr="tgt" aria-label="Target language">${makeOpts(tgtLang)}</select>
                    <button type="button" data-tr="copy">Copy</button>
                    <button type="button" data-tr="close" aria-label="Hide">×</button>
                </div>
                <div class="orion-translation-body">${escapeHTML(outText)}</div>
            `;
            card.querySelector('[data-tr="src"]')?.addEventListener('change', (ev) => {
                window.translateOrionMessage(wrapEl, rawText, ev.target.value, tgtLang);
            });
            card.querySelector('[data-tr="tgt"]')?.addEventListener('change', (ev) => {
                const nextTgt = ev.target.value;
                try { localStorage.setItem(TRANS_LANG_KEY, nextTgt); } catch (_) {}
                window.translateOrionMessage(wrapEl, rawText, srcLang, nextTgt);
            });
            card.querySelector('[data-tr="copy"]')?.addEventListener('click', async () => {
                const ok = await copyTextToClipboard(outText);
                if (ok) showNotification?.('Translation copied!', 'success');
            });
            card.querySelector('[data-tr="close"]')?.addEventListener('click', () => card.remove());
            refreshTranslationPacksUI();
        } catch (err) {
            console.warn('[TRANSLATE] Failed:', err);
            card.innerHTML = `<div class="orion-translation-head"><span>Could not translate message.</span><button type="button" data-tr="close">×</button></div>`;
            card.querySelector('[data-tr="close"]')?.addEventListener('click', () => card.remove());
        }
    };

    // 20. ML Kit Image Text Extraction / OCR (@capacitor-mlkit/text-recognition)
    const ocrModal = document.getElementById('orion-ocr-modal');
    const ocrOutput = document.getElementById('orion-ocr-text-output');
    const ocrTranslateBtn = document.getElementById('orion-ocr-translate-btn');
    document.getElementById('close-orion-ocr-modal')?.addEventListener('click', () => {
        if (ocrModal) closeAnimatedModal(ocrModal);
    });
    document.getElementById('orion-ocr-copy-btn')?.addEventListener('click', async () => {
        if (ocrOutput?.value && await copyTextToClipboard(ocrOutput.value)) {
            showNotification?.('Copied extracted text!', 'success');
        }
    });
    ocrTranslateBtn?.addEventListener('click', () => {
        const text = ocrOutput?.value?.trim();
        if (!text) return;
        if (ocrModal) closeAnimatedModal(ocrModal);
        if (n.translation?.isAvailable?.()) {
            const container = document.getElementById('messages-container');
            const dummyWrap = document.createElement('div');
            if (container) container.appendChild(dummyWrap);
            window.translateOrionMessage(dummyWrap, text);
        }
    });
    window.extractTextFromOrionImage = async function(imageUrl) {
        if (!imageUrl || !n.textRecognition?.isAvailable?.() || !n.filesystem?.isAvailable?.()) return;
        let tempPath = null;
        try {
            showNotification?.('Scanning text...', 'info');
            const displayUrl = typeof window.toDisplayableDriveImageUrl === 'function' ? window.toDisplayableDriveImageUrl(imageUrl) : imageUrl;
            const resp = await fetch(displayUrl);
            if (!resp.ok) throw new Error('Image fetch failed');
            const blob = await resp.blob();
            const b64 = await new Promise((resolve, reject) => {
                const fr = new FileReader();
                fr.onload = () => {
                    const s = String(fr.result || '');
                    const idx = s.indexOf(',');
                    resolve(idx >= 0 ? s.slice(idx + 1) : s);
                };
                fr.onerror = reject;
                fr.readAsDataURL(blob);
            });
            tempPath = `orion_ocr/scan_${Date.now()}.jpg`;
            const uri = await n.filesystem.writeCacheFile(tempPath, b64);
            if (!uri) throw new Error('Cache write failed');
            const res = await n.textRecognition.processImage({ path: uri, script: 'LATIN' });
            const extracted = String(res?.text || '').trim();
            if (!extracted) {
                showNotification?.('No readable text found in this image.', 'info');
                return;
            }
            if (ocrOutput) ocrOutput.value = extracted;
            if (ocrTranslateBtn) ocrTranslateBtn.style.display = n.translation?.isAvailable?.() ? '' : 'none';
            if (ocrModal) openAnimatedModal(ocrModal);
        } catch (err) {
            console.warn('[OCR] Failed:', err);
            showNotification?.('Could not extract text from this image.', 'error');
        } finally {
            if (tempPath) {
                try {
                    await n.getPlugin('Filesystem')?.deleteFile?.({ path: tempPath, directory: 'CACHE' });
                } catch (_) {}
            }
        }
    };

    // 21. Text-to-Speech Read Aloud & /tts Settings (@capacitor-community/text-to-speech)
    const TTS_ENABLED_KEY = 'orion_tts_enabled';
    const TTS_RATE_KEY = 'orion_tts_rate';
    const ttsPill = document.getElementById('orion-tts-pill');
    const ttsToggle = document.getElementById('toggle-tts-enabled');
    const ttsRateSelect = document.getElementById('select-tts-rate');
    window._orionTtsSpeaking = false;

    function isTtsEnabled() {
        try { return localStorage.getItem(TTS_ENABLED_KEY) !== 'false'; } catch (_) { return true; }
    }
    function getTtsRate() {
        try {
            const v = Number(localStorage.getItem(TTS_RATE_KEY) || 1.0);
            return Number.isFinite(v) && v >= 0.5 && v <= 2 ? v : 1.0;
        } catch (_) { return 1.0; }
    }
    if (ttsToggle) {
        ttsToggle.checked = isTtsEnabled();
        ttsToggle.addEventListener('change', () => {
            try { localStorage.setItem(TTS_ENABLED_KEY, ttsToggle.checked ? 'true' : 'false'); } catch (_) {}
        });
    }
    if (ttsRateSelect) {
        ttsRateSelect.value = String(getTtsRate());
        ttsRateSelect.addEventListener('change', () => {
            try { localStorage.setItem(TTS_RATE_KEY, String(Number(ttsRateSelect.value) || 1.0)); } catch (_) {}
        });
    }
    window.stopOrionTts = async function() {
        window._orionTtsSpeaking = false;
        if (ttsPill) ttsPill.style.display = 'none';
        try { await n.textToSpeech?.stop?.(); } catch (_) {}
    };
    window.readOrionMessageAloud = async function(text) {
        const clean = String(text || '').trim();
        if (!clean || !n.textToSpeech?.isAvailable?.()) return;
        window._orionTtsSpeaking = true;
        if (ttsPill) ttsPill.style.display = 'inline-flex';
        try {
            await n.textToSpeech.speak({ text: clean, rate: getTtsRate() });
        } finally {
            window._orionTtsSpeaking = false;
            if (ttsPill) ttsPill.style.display = 'none';
        }
    };
    window.isOrionTtsAutoPlayEnabled = isTtsEnabled;
    document.getElementById('orion-tts-stop-btn')?.addEventListener('click', () => { window.stopOrionTts(); });

    // 22. Share Location (@capacitor/geolocation + Web fallback)
    const locModal = document.getElementById('orion-location-modal');
    const locCoordsEl = document.getElementById('orion-location-coords-preview');
    const locAccEl = document.getElementById('orion-location-accuracy-preview');
    const locLabelInput = document.getElementById('orion-location-label-input');
    let _pendingLocation = null;

    window.openOrionLocationPicker = async function() {
        if (!orionState.currentChatId) {
            showNotification?.('Open a chat first to share your location.', 'info');
            return;
        }
        try {
            await n.geolocation.requestPermissions();
            showNotification?.('Getting your location...', 'info');
            const pos = await n.geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 10000 });
            const lat = Number(pos?.coords?.latitude);
            const lng = Number(pos?.coords?.longitude);
            const accuracy = Number(pos?.coords?.accuracy || 0);
            if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw new Error('Invalid coordinates');
            _pendingLocation = { lat, lng, accuracy };
            if (locCoordsEl) locCoordsEl.textContent = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
            if (locAccEl) locAccEl.textContent = accuracy > 0 ? `Accurate to ~${Math.round(accuracy)}m` : '';
            if (locLabelInput) locLabelInput.value = '';
            if (locModal) openAnimatedModal(locModal);
        } catch (err) {
            console.warn('[LOCATION] Failed:', err);
            showNotification?.('Location permission or GPS is required to share location.', 'error');
        }
    };
    document.getElementById('orion-location-cancel-btn')?.addEventListener('click', () => {
        _pendingLocation = null;
        if (locModal) closeAnimatedModal(locModal);
    });
    document.getElementById('orion-location-send-btn')?.addEventListener('click', async () => {
        const destChatId = orionState.currentChatId;
        const myUid = auth.currentUser?.uid;
        if (!_pendingLocation || !destChatId || !myUid) return;
        const basePath = getChatMessagesBasePath(destChatId, myUid);
        if (!basePath) return;
        const label = String(locLabelInput?.value || '').trim().slice(0, 80);
        const senderName = document.getElementById('current-user-name')?.innerText || auth.currentUser?.displayName || 'User';
        const ts = typeof window.getServerTime === 'function' ? window.getServerTime() : Date.now();
        const loc = _pendingLocation;
        _pendingLocation = null;
        if (locModal) closeAnimatedModal(locModal);
        try {
            const msgRef = push(ref(db, basePath));
            await set(msgRef, {
                sender_id: myUid,
                sender_name: senderName,
                type: 'location',
                lat: loc.lat,
                lng: loc.lng,
                accuracy: Math.round(loc.accuracy || 0),
                label,
                text: '',
                createdAt: serverTimestamp(),
                timestamp: ts
            });
            n.haptics?.impact?.('LIGHT');
        } catch (_) {
            showNotification?.('Could not send location.', 'error');
        }
    });
})();

function buildUncachedManifestUrl() {
    const base = (typeof window.ORION_UPDATE_URL === 'string' && window.ORION_UPDATE_URL.trim())
        ? window.ORION_UPDATE_URL.trim().split('?')[0]
        : VERSION_JSON_BASE_URL;
    const ver = String(CURRENT_APP_VERSION || '0').replace(/^v+/i, '').trim();
    return `${base}?v=${encodeURIComponent(ver)}&t=${Date.now()}&r=${Math.random().toString(36).slice(2, 7)}`;
}

async function fetchFreshVersionManifest() {
    const manifestUrl = buildUncachedManifestUrl();
    console.log(`[OTA] Checking manifest from: ${manifestUrl}`);
    const response = await fetch(manifestUrl, { cache: 'no-store' });
    if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
    }
    const manifest = await response.json();
    if (!manifest || !manifest.version || !manifest.url) {
        throw new Error('Invalid version manifest');
    }
    return manifest;
}

function compareSemver(a, b) {
    const parse = (v) => String(v || '0').trim().replace(/^v+/i, '').split('.').map(part => {
        const num = Number(String(part).replace(/[^\d].*$/, ''));
        return Number.isFinite(num) ? num : 0;
    });
    const pa = parse(a);
    const pb = parse(b);
    const len = Math.max(pa.length, pb.length, 3);
    for (let i = 0; i < len; i++) {
        const na = pa[i] || 0;
        const nb = pb[i] || 0;
        if (na > nb) return 1;
        if (na < nb) return -1;
    }
    return 0;
}

window.compareSemver = compareSemver;

async function getActiveRunningVersion() {
    let activeVer = typeof CURRENT_APP_VERSION !== 'undefined' ? CURRENT_APP_VERSION : '2.0.108';
    try {
        const trackedOta = localStorage.getItem('orion_active_ota_version');
        if (trackedOta && /^\d+\.\d+/.test(trackedOta.replace(/^v+/i, '').trim()) && compareSemver(trackedOta, activeVer) > 0) {
            activeVer = trackedOta.replace(/^v+/i, '').trim();
        }
    } catch (_) {}
    try {
        if (window.Capacitor?.isPluginAvailable('CapacitorUpdater')) {
            const current = await window.Capacitor.Plugins.CapacitorUpdater.current();
            const rawCapgoVer = current?.bundle?.version ? String(current.bundle.version).replace(/^v+/i, '').trim() : '';
            if (rawCapgoVer && /^\d+\.\d+/.test(rawCapgoVer) && compareSemver(rawCapgoVer, activeVer) >= 0) {
                activeVer = rawCapgoVer;
            }
        }
    } catch (e) {
        console.warn('[OTA] Could not read Capgo version:', e);
    }
    return String(activeVer).replace(/^v+/i, '').trim();
}

async function updateSettingsVersionDisplay() {
    const allVersionEls = document.querySelectorAll('#settings-app-version, .app-version-label, #app-current-version, #account-tab-app-version');
    const finalVersion = await getActiveRunningVersion();

    // Forcefully remove all 'v' or 'V' characters, then add exactly one 'v'
    const cleanVersion = 'v' + String(finalVersion).toLowerCase().replace(/v/g, '').trim();

    allVersionEls.forEach(el => {
        if (el) el.textContent = cleanVersion;
    });
}

window.updateSettingsVersionDisplay = updateSettingsVersionDisplay;

async function getCapacitorUpdater() {
    let updater = window.Capacitor?.Plugins?.CapacitorUpdater;
    if (!updater && window.Capacitor) {
        try {
            const module = await import('@capgo/capacitor-updater');
            updater = module.CapacitorUpdater || module.default;
        } catch (e) {
            // Non-bundled browser mode fallback
        }
    }
    return updater;
}

async function initCapacitorUpdater() {
    try {
        const plugin = window.Capacitor?.isPluginAvailable('CapacitorUpdater')
            ? window.Capacitor.Plugins.CapacitorUpdater
            : await getCapacitorUpdater();

        if (plugin && !window._capgoFailureListenerAttached && typeof plugin.addListener === 'function') {
            window._capgoFailureListenerAttached = true;
            try {
                plugin.addListener('downloadFailed', (info) => {
                    window._lastCapgoDownloadFailure = { ...(info || {}), at: Date.now() };
                    console.error('[OTA] Native downloadFailed event:', JSON.stringify(info || {}));
                });
            } catch (_) {}
        }

        if (plugin && typeof plugin.notifyAppReady === 'function') {
            await plugin.notifyAppReady();
            console.log('[OTA] notifyAppReady() called successfully.');
            if (typeof window.pruneInactiveOtaBundles === 'function' && !window._didAutoPruneOtaOnBoot) {
                window._didAutoPruneOtaOnBoot = true;
                window.pruneInactiveOtaBundles().catch(() => {});
            }
        }
    } catch (err) {
        console.warn('[OTA] notifyAppReady() error:', err);
    }
}

async function getInactiveOtaBundlesInfo() {
    try {
        const updater = await getCapacitorUpdater();
        if (!updater || typeof updater.list !== 'function') {
            return { updater: null, inactiveBundles: [], activeId: 'builtin' };
        }
        let activeId = 'builtin';
        let nextId = null;
        if (typeof updater.current === 'function') {
            const currentRes = await updater.current();
            if (currentRes?.bundle?.id) activeId = String(currentRes.bundle.id);
        }
        if (typeof updater.getNextBundle === 'function') {
            try {
                const nextRes = await updater.getNextBundle();
                if (nextRes?.id) nextId = String(nextRes.id);
            } catch (_) {}
        }
        const listRes = await updater.list();
        const bundles = Array.isArray(listRes?.bundles) ? listRes.bundles : [];
        const inactiveBundles = bundles.filter(b =>
            b && b.id && b.id !== 'builtin' && b.id !== activeId && b.id !== nextId
        );
        return { updater, inactiveBundles, activeId };
    } catch (err) {
        console.warn('[Storage] Failed to inspect OTA bundles:', err);
        return { updater: null, inactiveBundles: [], activeId: 'builtin' };
    }
}

window.pruneInactiveOtaBundles = async function() {
    const { updater, inactiveBundles } = await getInactiveOtaBundlesInfo();
    if (!updater || typeof updater.delete !== 'function' || inactiveBundles.length === 0) {
        return 0;
    }
    let deletedCount = 0;
    for (const bundle of inactiveBundles) {
        try {
            await updater.delete({ id: bundle.id });
            deletedCount++;
        } catch (err) {
            console.warn('[Storage] Could not prune old bundle:', bundle.id, err);
        }
    }
    if (deletedCount > 0) {
        console.log(`[Storage] Pruned ${deletedCount} inactive OTA bundle(s).`);
    }
    return deletedCount;
};

window.updateStorageUsageUI = async function() {
    if (!window.isMobilePlatform || !window.isMobilePlatform()) return;
    const sizeEl = document.getElementById('settings-cache-size');
    if (!sizeEl) return;

    let cachedBytes = 0;
    try {
        if (navigator.storage && typeof navigator.storage.estimate === 'function') {
            const est = await navigator.storage.estimate();
            const cacheOnly = est?.usageDetails?.caches;
            cachedBytes = typeof cacheOnly === 'number' ? cacheOnly : Number(est?.usage || 0);
        }
    } catch (_) {}

    const { inactiveBundles } = await getInactiveOtaBundlesInfo();
    const formatted = formatStorageBytes(cachedBytes);
    if (inactiveBundles.length > 0) {
        sizeEl.textContent = `${formatted} · ${inactiveBundles.length} old ${inactiveBundles.length === 1 ? 'update' : 'updates'}`;
    } else {
        sizeEl.textContent = `${formatted} cached`;
    }
};

window.clearOrionCache = async function() {
    const btn = document.getElementById('btn-clear-cache');
    const labelSpan = btn?.querySelector('.clear-cache-btn-label');
    const origText = labelSpan ? labelSpan.textContent : 'Clear Cache';
    if (btn) btn.disabled = true;
    if (labelSpan) labelSpan.textContent = 'Clearing...';

    try {
        // 1. Delete ONLY inactive/old OTA bundles (never current.id or 'builtin')
        await window.pruneInactiveOtaBundles();

        // 2. Clear Browser Cache Storage entries without unregistering firebase-messaging-sw.js
        if (window.caches && typeof window.caches.keys === 'function') {
            const cacheKeys = await window.caches.keys();
            await Promise.all(cacheKeys.map(key => window.caches.delete(key).catch(() => false)));
        }

        // 3. Clear inactive in-memory chat caches while preserving currentChatId to prevent flicker
        if (window.chatMessageCache instanceof Map) {
            Array.from(window.chatMessageCache.keys()).forEach((cid) => {
                if (cid !== orionState.currentChatId) {
                    window.chatMessageCache.delete(cid);
                }
            });
        }

        await window.updateStorageUsageUI();
        if (typeof showNotification === 'function') {
            showNotification('Cache cleared! Your app, login, and settings were not affected.', 'success');
        }
    } catch (err) {
        console.error('[Storage] Clear cache error:', err);
        if (typeof showNotification === 'function') {
            showNotification('Could not finish clearing cache.', 'error');
        }
    } finally {
        if (labelSpan) labelSpan.textContent = origText;
        if (btn) btn.disabled = false;
    }
};

function isNewerVersion(remote, current) {
    if (!remote || !current) return false;
    return compareSemver(remote, current) > 0;
}

function showOtaUpdateBanner(manifest) {
    orionState.activeOtaManifest = manifest;
    const banner = document.getElementById('ota-update-banner');
    if (!banner) return;

    const versionEl = document.getElementById('ota-new-version');
    if (versionEl) {
        versionEl.textContent = 'v' + (manifest.version || '');
    }

    const notesEl = document.getElementById('ota-notes');
    if (notesEl) {
        notesEl.textContent = manifest.notes || manifest.releaseNotes || manifest.description || 'New version available with stability and performance updates.';
    }

    const applyBtn = document.getElementById('btn-apply-update');
    if (applyBtn) {
        applyBtn.disabled = false;
        applyBtn.textContent = 'Update & Reload';
        applyBtn.onclick = () => applyUpdateAndReload();
    }

    const dismissBtn = document.getElementById('btn-dismiss-update');
    if (dismissBtn) {
        dismissBtn.style.display = 'inline-flex';
        dismissBtn.onclick = () => dismissOtaUpdateBanner();
    }

    banner.classList.remove('hidden');
    banner.classList.add('active');
}

function dismissOtaUpdateBanner() {
    if (orionState.isDownloadingUpdate) return;
    if (orionState.activeOtaManifest?.version) {
        try {
            localStorage.setItem('orion_ota_dismissed_version', String(orionState.activeOtaManifest.version).replace(/^v+/i, '').trim());
        } catch (_) {}
    }
    const banner = document.getElementById('ota-update-banner');
    if (!banner) return;
    banner.classList.remove('active');
    banner.classList.add('hidden');
}

async function applyUpdateAndReload() {
    if (orionState.isDownloadingUpdate || !orionState.activeOtaManifest) return;
    orionState.isDownloadingUpdate = true;
    const targetVer = orionState.activeOtaManifest.version || CURRENT_APP_VERSION;
    const bundleUrl = orionState.activeOtaManifest.url || `https://orion-fcm-worker.gaim.workers.dev/download-ota/v${targetVer}/bundle.zip`;
    const checksum = orionState.activeOtaManifest.checksum || null;
    try {
        await downloadAndApplyUpdate(targetVer, bundleUrl, checksum);
    } finally {
        orionState.isDownloadingUpdate = false;
    }
}

let _pendingApkManifestPromise = null;

function getSafeApkDownloadUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    try {
        const parsed = new URL(rawUrl.trim());
        return parsed.protocol === 'https:' ? parsed.toString() : '';
    } catch (_) {
        return '';
    }
}

function syncAndroidApkDownloadUi(manifestArg = null) {
    const manifest = manifestArg || orionState.activeOtaManifest || window.latestVersionData || null;
    const apk = manifest?.androidApk && typeof manifest.androidApk === 'object' ? manifest.androidApk : null;
    const apkUrl = getSafeApkDownloadUrl(manifest?.apkUrl || apk?.url);
    const rawVer = manifest?.apkVersion || apk?.version || '';
    const cleanVer = rawVer ? String(rawVer).replace(/^v+/i, '').trim() : '';
    const noteText = apk?.note ? String(apk.note).trim() : '';
    const sizeText = apk?.size ? String(apk.size).trim() : '';
    const subtitleParts = [noteText || 'Native Android Back button, Share menu & Mobile Voice Calls', sizeText].filter(Boolean);

    const isUpdatesChannel = orionState.currentChatId === 'channel_orion_updates';
    if (document.body) {
        document.body.classList.toggle('orion-updates-channel-active', isUpdatesChannel);
    }

    const bannerEl = document.getElementById('updates-apk-banner');
    if (bannerEl) {
        if (isUpdatesChannel && apkUrl) {
            const pillEl = document.getElementById('updates-apk-version-pill');
            const subEl = document.getElementById('updates-apk-subtitle');
            const dlBtn = document.getElementById('updates-apk-download-btn');
            if (pillEl) {
                if (cleanVer) {
                    pillEl.textContent = `v${cleanVer}`;
                    pillEl.style.display = 'inline-flex';
                } else {
                    pillEl.style.display = 'none';
                }
            }
            if (subEl) subEl.textContent = subtitleParts.join(' \u00b7 ');
            if (dlBtn) {
                dlBtn.href = apkUrl;
                dlBtn.onclick = (e) => {
                    if (window.Capacitor?.isNativePlatform?.()) {
                        e.preventDefault();
                        try { window.open(apkUrl, '_system'); } catch (_) { window.location.href = apkUrl; }
                    }
                };
            }
            bannerEl.style.display = 'flex';
        } else {
            bannerEl.style.display = 'none';
        }
    }

    const settingsBtn = document.getElementById('settings-download-apk-btn');
    const settingsLabel = document.getElementById('settings-download-apk-label');
    if (settingsBtn) {
        if (apkUrl) {
            settingsBtn.href = apkUrl;
            settingsBtn.style.display = 'inline-flex';
            if (settingsLabel) {
                const details = [cleanVer ? `v${cleanVer}` : '', sizeText].filter(Boolean).join(' \u00b7 ');
                settingsLabel.textContent = details ? `Download Android APK (${details})` : 'Download Android APK';
            }
        } else {
            settingsBtn.style.display = 'none';
        }
    }
}

async function ensureOtaManifestForApk() {
    const existing = orionState.activeOtaManifest || window.latestVersionData;
    if (existing?.apkUrl || existing?.androidApk?.url) {
        syncAndroidApkDownloadUi(existing);
        return existing;
    }
    if (!_pendingApkManifestPromise) {
        _pendingApkManifestPromise = fetchFreshVersionManifest()
            .then((manifest) => {
                if (manifest) {
                    orionState.activeOtaManifest = manifest;
                    window.latestVersionData = manifest;
                    syncAndroidApkDownloadUi(manifest);
                }
                return manifest;
            })
            .catch(() => null)
            .finally(() => {
                _pendingApkManifestPromise = null;
            });
    }
    return _pendingApkManifestPromise;
}

async function checkForUpdates(isManual = false) {
    const btnCheck = document.getElementById('btn-check-updates') || document.getElementById('settings-check-update-btn');
    const accountCheckBtn = document.getElementById('account-check-update-btn');
    const statusMsg = document.getElementById('settings-update-msg');
    const origBtnHtml = btnCheck ? btnCheck.innerHTML : '';
    const origAccountBtnText = accountCheckBtn ? accountCheckBtn.textContent : '';

    if (isManual) {
        if (btnCheck) {
            btnCheck.disabled = true;
            btnCheck.textContent = 'Checking...';
        }
        if (accountCheckBtn) {
            accountCheckBtn.disabled = true;
            accountCheckBtn.textContent = 'Checking...';
        }
        if (statusMsg) {
            statusMsg.textContent = 'Checking for updates...';
            statusMsg.style.color = 'rgba(255, 255, 255, 0.6)';
        }
    }

    try {
        window.latestVersionData = null;
        const manifest = await fetchFreshVersionManifest();
        console.log('[OTA] Successfully retrieved manifest:', manifest);

        orionState.activeOtaManifest = manifest;
        window.latestVersionData = manifest;
        syncAndroidApkDownloadUi(manifest);

        const currentVersion = await getActiveRunningVersion();
        const cleanManifestVer = String(manifest.version).replace(/^v+/i, '').trim();
        console.log(`[OTA] Remote version: ${cleanManifestVer}, Installed: ${currentVersion}`);

        if (compareSemver(cleanManifestVer, currentVersion) > 0) {
            if (isManual) {
                try { localStorage.removeItem('orion_ota_dismissed_version'); } catch (_) {}
            }
            let dismissedVer = '';
            try { dismissedVer = localStorage.getItem('orion_ota_dismissed_version') || ''; } catch (_) {}

            if (statusMsg) {
                statusMsg.textContent = `Update available: v${cleanManifestVer}!`;
                statusMsg.style.color = '#00ff88';
            }
            if (isManual || dismissedVer !== cleanManifestVer) {
                showOtaUpdateBanner(manifest);
            }
        } else {
            if (statusMsg) {
                statusMsg.textContent = `You're on the latest version (v${currentVersion})`;
                statusMsg.style.color = 'rgba(255, 255, 255, 0.7)';
            }
            if (isManual) {
                showNotification(`You're on the latest version (v${currentVersion})`, 'info');
            }
        }
    } catch (err) {
        console.error('[OTA] checkForUpdates error:', err);
        if (statusMsg) {
            statusMsg.textContent = "Couldn't check for updates — check your connection";
            statusMsg.style.color = '#ff6b6b';
        }
        if (isManual) {
            showNotification("Couldn't check for updates — check your connection", 'error');
        }
    } finally {
        if (isManual) {
            if (btnCheck) {
                btnCheck.disabled = false;
                btnCheck.innerHTML = origBtnHtml || `<span class="orion-ui-icon">${window.getOrionSvg('refresh', 16)}</span><span>Check for Updates</span>`;
            }
            if (accountCheckBtn) {
                accountCheckBtn.disabled = false;
                accountCheckBtn.textContent = origAccountBtnText || 'Check for Updates';
            }
        }
    }
}

const checkAppUpdates = checkForUpdates;

const checkForAppUpdate = checkForUpdates;

window.checkForUpdates = checkForUpdates;

window.checkAppUpdates = checkForUpdates;

window.checkForAppUpdate = checkForUpdates;

function openSettingsAndCheckUpdate() {
    if (typeof openPremiumPanelModal === 'function') {
        openPremiumPanelModal('appinfo');
    }
    setTimeout(() => {
        if (typeof checkForUpdates === 'function') {
            checkForUpdates(true);
        }
    }, 250);
}

window.openSettingsAndCheckUpdate = openSettingsAndCheckUpdate;

async function downloadAndApplyUpdate(targetVersion, bundleUrl, checksum = null) {
    console.log("Starting download for version:", targetVersion, "from:", bundleUrl);
    const btns = document.querySelectorAll('.channel-install-btn, #btn-apply-update');
    btns.forEach(btn => {
        btn.disabled = true;
        btn.textContent = "Connecting...";
    });

    const isNative = window.Capacitor && (typeof window.Capacitor.isNativePlatform === 'function' ? window.Capacitor.isNativePlatform() : (window.Capacitor.getPlatform() !== 'web'));

    if (!isNative) {
        console.log('[OTA] Non-native/browser environment detected for version:', targetVersion);
        alert('Update installed! Reloading...');
        location.reload();
        return;
    }

    try {
        let downloadUrl = bundleUrl;
        // Map any temporary/preview workers.dev domains to the permanent authenticated worker
        if (downloadUrl.includes('pale-fascinator.workers.dev') || downloadUrl.includes('charming-button.workers.dev') || downloadUrl.includes('accurate-onyx.workers.dev')) {
            downloadUrl = downloadUrl.replace(/(pale-fascinator|charming-button|accurate-onyx)\.workers\.dev/, 'gaim.workers.dev');
        }

        // Ensure path-based .zip format is used for Cloudflare worker proxy
        if (downloadUrl.includes('/download-ota?version=')) {
            const vMatch = downloadUrl.match(/version=([^&]+)/);
            if (vMatch) {
                const cleanV = vMatch[1].startsWith('v') ? vMatch[1] : `v${vMatch[1]}`;
                downloadUrl = `https://orion-fcm-worker.gaim.workers.dev/download-ota/${cleanV}/bundle.zip`;
            }
        }

        // If direct github release asset URL is provided instead of worker proxy, resolve redirect
        if (downloadUrl.includes('github.com') && downloadUrl.includes('/releases/download/')) {
            try {
                const headRes = await fetch(downloadUrl, { method: 'HEAD', redirect: 'follow' });
                if (headRes.url && headRes.url !== downloadUrl) {
                    console.log("Resolved redirected URL:", headRes.url);
                    downloadUrl = headRes.url;
                }
            } catch (fetchErr) {
                console.warn("Could not pre-resolve redirect, using direct URL:", fetchErr);
            }
        }

        btns.forEach(btn => {
            btn.textContent = "Downloading (please wait)...";
        });

        const cleanTargetVer = String(targetVersion || CURRENT_APP_VERSION || '').replace(/^v+/i, '').trim();
        try {
            const parsedUrl = new URL(downloadUrl);
            if (cleanTargetVer) parsedUrl.searchParams.set('v', cleanTargetVer);
            parsedUrl.searchParams.set('t', String(Date.now()));
            downloadUrl = parsedUrl.toString();
        } catch (_) {
            const sep = downloadUrl.includes('?') ? '&' : '?';
            downloadUrl += `${sep}${cleanTargetVer && !/[?&]v=/.test(downloadUrl) ? `v=${encodeURIComponent(cleanTargetVer)}&` : ''}t=${Date.now()}`;
        }

        bundleUrl = downloadUrl;
        const manifestChecksum = checksum || (orionState.activeOtaManifest && orionState.activeOtaManifest.checksum);
        if (!manifestChecksum) {
            throw new Error(`Missing SHA-256 checksum for v${cleanTargetVer || targetVersion} (${bundleUrl})`);
        }
        const expectedChecksum = String(manifestChecksum).trim().toLowerCase();

        // Clean up any previous failed/error bundle entry for this version before retrying
        try {
            if (typeof window.Capacitor?.Plugins?.CapacitorUpdater?.list === 'function' &&
                typeof window.Capacitor?.Plugins?.CapacitorUpdater?.delete === 'function') {
                const listRes = await window.Capacitor.Plugins.CapacitorUpdater.list();
                const bundles = Array.isArray(listRes?.bundles) ? listRes.bundles : [];
                for (const b of bundles) {
                    if (b && b.id && b.id !== 'builtin' && String(b.version || '').replace(/^v+/i, '').trim() === cleanTargetVer && b.status === 'error') {
                        await window.Capacitor.Plugins.CapacitorUpdater.delete({ id: b.id }).catch(() => {});
                    }
                }
            }
        } catch (_) {}

        const downloadOptions = {
            url: bundleUrl,
            version: String(cleanTargetVer || targetVersion),
            checksum: expectedChecksum
        };

        window._lastCapgoDownloadFailure = null;
        console.log('[OTA] Downloading bundle with checksum:', downloadOptions);
        const bundle = await window.Capacitor.Plugins.CapacitorUpdater.download(downloadOptions);
        btns.forEach(btn => {
            btn.textContent = "Applying update...";
        });
        console.log('[OTA] Bundle downloaded successfully:', bundle);
        await window.Capacitor.Plugins.CapacitorUpdater.set(bundle);
        try {
            localStorage.setItem('orion_active_ota_version', String(targetVersion).replace(/^v+/i, '').trim());
        } catch (_) {}
        console.log('[OTA] Reloading app via CapacitorUpdater.reload()...');
        window.Capacitor.Plugins.CapacitorUpdater.reload();
    } catch (err) {
        const expectedChecksum = String(checksum || orionState.activeOtaManifest?.checksum || '').trim().toLowerCase();
        const errReason = err?.message || err?.errorMessage || JSON.stringify(err);
        const nativeEvt = window._lastCapgoDownloadFailure || null;
        let concreteReason = nativeEvt?.error ? `${nativeEvt.error} (${errReason})` : errReason;
        let httpDiag = '';

        try {
            const probeCtrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
            const probeTimer = probeCtrl ? setTimeout(() => probeCtrl.abort(), 12000) : null;
            const probeRes = await fetch(bundleUrl, {
                method: 'GET',
                cache: 'no-store',
                headers: { 'Cache-Control': 'no-cache' },
                signal: probeCtrl ? probeCtrl.signal : undefined
            });
            if (probeTimer) clearTimeout(probeTimer);

            if (!probeRes.ok) {
                httpDiag = `HTTP ${probeRes.status}${probeRes.statusText ? ` ${probeRes.statusText}` : ''}`;
                concreteReason = `${httpDiag} fetching bundle`;
            } else {
                const buf = await probeRes.arrayBuffer();
                httpDiag = `HTTP ${probeRes.status} (${buf.byteLength} bytes)`;
                const u8 = new Uint8Array(buf);
                const isZipMagic = u8.length >= 4 && u8[0] === 0x50 && u8[1] === 0x4b;
                if (!isZipMagic) {
                    concreteReason = `Invalid ZIP payload (${httpDiag}, missing PK header)`;
                } else if (expectedChecksum && window.crypto?.subtle?.digest) {
                    const hashBuf = await window.crypto.subtle.digest('SHA-256', buf);
                    const actualHash = Array.from(new Uint8Array(hashBuf))
                        .map(b => b.toString(16).padStart(2, '0'))
                        .join('');
                    if (actualHash !== expectedChecksum) {
                        concreteReason = `SHA-256 mismatch (expected ${expectedChecksum} got ${actualHash})`;
                    } else {
                        const nativeDetail = nativeEvt?.error || errReason;
                        concreteReason = `Unzip / native install failed: ${nativeDetail} (${httpDiag}, SHA-256 verified)`;
                    }
                }
            }
        } catch (probeErr) {
            const isTimeout = probeErr?.name === 'AbortError';
            httpDiag = isTimeout ? 'Network timeout (12s)' : `Network error (${probeErr?.message || 'failed'})`;
            concreteReason = httpDiag;
        }

        const nativeEvtStr = nativeEvt ? ` | Native event: ${JSON.stringify(nativeEvt)}` : '';
        const diagMessage = `${concreteReason} | URL: ${bundleUrl}${nativeEvtStr}`;
        console.error("[OTA] Full update failure details:", {
            version: targetVersion,
            url: bundleUrl,
            checksum: expectedChecksum || null,
            concreteReason,
            httpDiag,
            error: err,
            nativeEvent: nativeEvt
        });
        btns.forEach(btn => {
            btn.disabled = false;
            btn.textContent = "Failed (Tap to retry)";
        });
        if (typeof showNotification === 'function') {
            showNotification(`OTA failed: ${concreteReason}`, 'error');
        }
        alert(`Update failed: ${diagMessage}`);
    }
}

window.downloadAndApplyUpdate = downloadAndApplyUpdate;

window.triggerOtaUpdate = async function(targetVersion = CURRENT_APP_VERSION, directUrl = null, directChecksum = null) {
    if (orionState.isInstallingFromChannel) return;
    orionState.isInstallingFromChannel = true;

    try {
        let bundleUrl = directUrl || `https://orion-fcm-worker.gaim.workers.dev/download-ota/v${targetVersion}/bundle.zip`;
        let manifestChecksum = directChecksum || (orionState.activeOtaManifest ? orionState.activeOtaManifest.checksum : null);

        if (!directUrl || !manifestChecksum) {
            try {
                const manifest = await fetchFreshVersionManifest();
                orionState.activeOtaManifest = manifest;
                window.latestVersionData = manifest;
                if (manifest && manifest.url && !directUrl) {
                    bundleUrl = manifest.url;
                }
                if (manifest && manifest.checksum && !manifestChecksum) {
                    manifestChecksum = manifest.checksum;
                }
            } catch (mErr) {
                console.warn('[OTA] Could not fetch manifest for bundleUrl, using direct mapping:', mErr);
            }
        }

        await downloadAndApplyUpdate(targetVersion, bundleUrl, manifestChecksum);
    } finally {
        orionState.isInstallingFromChannel = false;
    }
};

async function installUpdateFromChannel(version, bundleUrl, buttonElem) {
    const targetUrl = bundleUrl || `https://orion-fcm-worker.gaim.workers.dev/download-ota/v${version}/bundle.zip`;
    const checksum = (buttonElem && buttonElem.dataset && buttonElem.dataset.checksum) || (orionState.activeOtaManifest && orionState.activeOtaManifest.checksum) || null;
    return window.triggerOtaUpdate(version, targetUrl, checksum);
}

window.installUpdateFromChannel = installUpdateFromChannel;

document.addEventListener('click', (e) => {
    const btn = e.target.closest('.channel-install-btn');
    if (btn) {
        e.stopPropagation();
        const ver = btn.dataset.version || CURRENT_APP_VERSION;
        const url = btn.dataset.url || null;
        const checksum = btn.dataset.checksum || null;
        window.triggerOtaUpdate(ver, url, checksum);
    }
});

if (window.Capacitor?.isPluginAvailable('CapacitorUpdater')) {
    window.Capacitor.Plugins.CapacitorUpdater.notifyAppReady();
}

initCapacitorUpdater();

if (document.readyState === 'complete' || document.readyState === 'interactive') {
    if (window.Capacitor?.isPluginAvailable('CapacitorUpdater')) {
        window.Capacitor.Plugins.CapacitorUpdater.notifyAppReady();
    }
    updateSettingsVersionDisplay();
    setTimeout(() => checkForUpdates(false), 2000);
} else {
    window.addEventListener('DOMContentLoaded', () => {
        if (window.Capacitor?.isPluginAvailable('CapacitorUpdater')) {
            window.Capacitor.Plugins.CapacitorUpdater.notifyAppReady();
        }
        updateSettingsVersionDisplay();
        setTimeout(() => checkForUpdates(false), 2000);
    });
}

async function sendPushNotification(recipientFcmToken, senderName, messageText, extraData = {}) {
    if (!recipientFcmToken) return;
    try {
        const resolvedChatId = extraData.chatId || orionState.currentChatId || '';
        const chatObj = resolvedChatId
            ? (allChatsStore.get(resolvedChatId) || (resolvedChatId === orionState.currentChatId ? orionState.currentChatData : null))
            : null;
        const resolvedChatTitle = extraData.chatTitle || chatObj?.name || chatObj?.title || chatObj?.groupName || '';
        const resolvedIsDm = typeof extraData.isDm === 'boolean'
            ? extraData.isDm
            : (chatObj ? !(chatObj.isGroup || chatObj.isChannel || chatObj.type === 'channel' || isSystemChannelId(resolvedChatId)) : (!resolvedChatTitle && resolvedChatId.includes('_') && !/^group_|^channel_/i.test(resolvedChatId)));
        console.log(`[FCM Worker] Dispatching push notification to token via ${CLOUDFLARE_FCM_WORKER_URL}...`);
        const fcmHeaders = { 'Content-Type': 'application/json' };
        try {
            const idToken = await auth.currentUser?.getIdToken?.();
            if (idToken) fcmHeaders['Authorization'] = `Bearer ${idToken}`;
        } catch (_) {}
        const response = await fetch(CLOUDFLARE_FCM_WORKER_URL, {
            method: 'POST',
            headers: fcmHeaders,
            body: JSON.stringify({
                recipientFcmToken: recipientFcmToken,
                recipientUid: extraData.recipientUid || '',
                senderName: senderName || 'New Message',
                chatTitle: resolvedChatTitle,
                isDm: resolvedIsDm,
                messageText: messageText || '',
                rawText: extraData.rawText || messageText || '',
                replyToSenderId: extraData.replyToSenderId || '',
                chatId: resolvedChatId,
                senderId: auth.currentUser?.uid || ''
            })
        });
        const result = await response.json();
        console.log('[FCM Worker] Push notification dispatch result:', result);
        return result;
    } catch (err) {
        console.error('[FCM Worker] Failed to send push notification via Cloudflare Worker:', err);
    }
}

let _lastUnreadClearAt = 0;

function clearMyUnreadNotificationBuffer(force = false) {
    const uid = auth.currentUser?.uid;
    if (typeof window.resetWebInboxNotifications === 'function') {
        window.resetWebInboxNotifications();
    }
    if (!uid) return;
    const now = Date.now();
    if (!force && (now - _lastUnreadClearAt < 1500)) return;
    _lastUnreadClearAt = now;
    remove(ref(db, `userUnreadNotifs/${uid}`)).catch(() => {});
}

window.clearMyUnreadNotifs = clearMyUnreadNotificationBuffer;

async function setupNotifications(uid) {
    try {
        clearMyUnreadNotificationBuffer(true);
        // Attempt Capacitor Native Push first if running in native app
        const nativeHandled = await setupCapacitorPushNotifications(uid);
        if (nativeHandled) {
            return;
        }

        if (!('serviceWorker' in navigator) || !window.Notification) {
            return;
        }

        // Register and wait for the service worker to be fully ready using the native .ready property
        await navigator.serviceWorker.register('/firebase-messaging-sw.js', { scope: '/' });
        const registration = await navigator.serviceWorker.ready;

        const permission = await Notification.requestPermission();
        if (permission === 'granted') {
            const token = await getToken(messaging, {
                vapidKey: 'BMD80ob4ytwS499LdIMpIiWb7--2Q-vTTTgYFoCC_pZoqBaVqssc4MCw4k2UKg8FEArjMc2AL-cA-gRib220chE',
                serviceWorkerRegistration: registration
            });
            if (token) {
                await update(ref(db, `users/${uid}`), { fcmToken: token });
                console.log('FCM token registered successfully');
            } else {
                console.warn('FCM getToken returned empty token');
            }
        }
    } catch (err) {
        const isExpectedWebPushSkip =
            (typeof Notification !== 'undefined' && Notification.permission === 'denied') ||
            err?.name === 'AbortError' ||
            err?.name === 'NotAllowedError' ||
            err?.name === 'InvalidStateError' ||
            (typeof DOMException !== 'undefined' && err instanceof DOMException);
        if (isExpectedWebPushSkip) {
            console.debug("FCM setup skipped on web:", err?.name || err?.message || err);
        } else {
            console.warn("FCM Setup failed:", err?.message || err);
        }
    }
}

function openSidebarDrawer() {
    window.Orion?.closeAllMobileOverlays?.('glass-sidebar');
    if (typeof window.syncMobileRailPlacement === 'function') window.syncMobileRailPlacement();
    dismissKeyboard();
    document.body.classList.add('sidebar-open');
    const sidebar = document.getElementById('glass-sidebar');
    if (sidebar) sidebar.classList.add('sidebar-open');
    window.Orion?.pushMobileNavState?.('glass-sidebar');
}

function closeSidebarDrawer() {
    document.body.classList.remove('sidebar-open');
    const sidebar = document.getElementById('glass-sidebar');
    if (sidebar) sidebar.classList.remove('sidebar-open');
}

function toggleSidebarDrawer() {
    if (document.body.classList.contains('sidebar-open') || document.getElementById('glass-sidebar')?.classList.contains('sidebar-open')) {
        closeSidebarDrawer();
    } else {
        openSidebarDrawer();
    }
}

async function dismissKeyboard() {
    if (window._orionSendingKeepFocus) return;
    try {
        const input = document.getElementById('message-input');
        if (input && document.activeElement === input) {
            input.blur();
        }
        let Keyboard = window.Capacitor?.Plugins?.Keyboard;
        if (!Keyboard && window.Capacitor) {
            try {
                const module = await import('@capacitor/keyboard');
                Keyboard = module.Keyboard;
            } catch (e) {}
        }
        if (Keyboard && typeof Keyboard.hide === 'function') {
            await Keyboard.hide();
        }
    } catch (e) {
        console.warn('[Keyboard] Hide error:', e);
    }
}

window.openSidebarDrawer = openSidebarDrawer;

window.closeSidebarDrawer = closeSidebarDrawer;

window.toggleSidebarDrawer = toggleSidebarDrawer;

window.dismissKeyboard = dismissKeyboard;

window.scrollActiveChatToBottom = scrollActiveChatToBottom;

function scrollActiveChatToBottom(smooth = true) {
    if (typeof window.scrollMessagesToBottom === 'function') {
        window.scrollMessagesToBottom({ force: true, smooth });
        return;
    }
    const cont = document.getElementById('messages-container');
    if (!cont) return;
    if (cont.lastElementChild && typeof cont.lastElementChild.scrollIntoView === 'function') {
        cont.lastElementChild.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'end' });
    } else {
        cont.scrollTo({ top: cont.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
    }
}

const globalMsgInput = document.getElementById('message-input');

if (globalMsgInput) {
    const closeComposerPickersForInput = () => {
        if (window.innerWidth > 768) return;
        if (typeof window.closeEmojiPickerPanel === 'function') {
            window.closeEmojiPickerPanel();
        } else {
            const ep = document.getElementById('emoji-picker');
            if (ep) ep.style.display = 'none';
            orionState.activeReactionMessageId = null;
        }
        if (typeof window.closePlusMenu === 'function') {
            window.closePlusMenu();
        } else {
            const pm = document.getElementById('plus-menu');
            if (pm) { pm.style.display = 'none'; pm.classList.add('hidden'); }
        }
        window.closeCameraModePopover?.();
        window.closeCountdownPickerPopover?.();
        window.closeMobileMessageContextSheet?.();
    };
    globalMsgInput.addEventListener('pointerdown', closeComposerPickersForInput, { passive: true });
    globalMsgInput.addEventListener('focus', () => {
        closeComposerPickersForInput();
        setTimeout(() => {
            const cont = document.getElementById('messages-container');
            if (cont && window.isOrionAtBottom?.()) {
                cont.scrollTo({ top: cont.scrollHeight, behavior: 'smooth' });
            }
        }, 240);
    });
}

async function setupCapacitorKeyboardListeners() {
    try {
        let Keyboard = window.Capacitor?.Plugins?.Keyboard;
        if (!Keyboard && window.Capacitor) {
            try {
                const module = await import('@capacitor/keyboard');
                Keyboard = module.Keyboard;
            } catch (e) {}
        }
        if (Keyboard && typeof Keyboard.addListener === 'function') {
            await Keyboard.addListener('keyboardWillShow', (info) => {
                console.log('[Keyboard] Will show, height:', info?.keyboardHeight);
                const cont = document.getElementById('messages-container');
                if (cont && window.isOrionAtBottom?.()) {
                    cont.scrollTo({ top: cont.scrollHeight, behavior: 'smooth' });
                }
            });
            await Keyboard.addListener('keyboardDidShow', () => {
                const cont = document.getElementById('messages-container');
                if (cont && window.isOrionAtBottom?.()) {
                    cont.scrollTo({ top: cont.scrollHeight, behavior: 'smooth' });
                }
            });
            console.log('[Keyboard] Native keyboard listeners registered successfully.');
        }
    } catch (err) {
        console.warn('[Keyboard] Setup error:', err);
    }
}

async function handleChatUrlParam() {
    const urlParams = new URLSearchParams(window.location.search);
    const chatId = urlParams.get('chat');
    if (chatId && auth.currentUser) {
        // Check if the user is a member of this chat before opening
        const memberSnap = await get(ref(db, `members/${chatId}/${auth.currentUser.uid}`));
        if (memberSnap.exists()) {
            const chatSnap = await get(ref(db, `chats/${chatId}`));
            const chatData = chatSnap.val();
            if (chatData) {
                openChat(chatId, chatData.title);
            } else {
                showNotification("Chat not found or you don't have access.", "error");
            }
        }
        // Clear the URL parameter to prevent re-opening on refresh
        const newUrl = window.location.origin + window.location.pathname;
        window.history.replaceState({}, document.title, newUrl);
    }
}

if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', async (event) => {
        if (event.data && event.data.type === 'CLEAR_UNREAD_NOTIFS') {
            clearMyUnreadNotificationBuffer(true);
        }
        if (event.data && event.data.type === 'NAVIGATE_TO_CHAT') {
            clearMyUnreadNotificationBuffer(true);
            const chatId = event.data.chatId;
            if (chatId && auth.currentUser && orionState.currentChatId !== chatId) {
                // Verify membership
                const memberSnap = await get(ref(db, `members/${chatId}/${auth.currentUser.uid}`));
                if (memberSnap.exists()) {
                    const chatSnap = await get(ref(db, `chats/${chatId}`));
                    const chatData = chatSnap.val();
                    if (chatData) {
                        openChat(chatId, chatData.title);
                    }
                }
            }
        }
    });
}

onMessage(messaging, (payload) => {
    const title = payload.data?.title || "New Message";
    const body = payload.data?.body || "";
    const incomingChatId = payload.data?.chatId;
    const myUid = auth.currentUser?.uid;
    const isReplyToMe = Boolean(myUid && payload.data?.replyToSenderId && payload.data.replyToSenderId === myUid);
    const isMention = Boolean(
        isReplyToMe ||
        (typeof window.Orion?.isUserMentionedInMessage === 'function'
            ? window.Orion.isUserMentionedInMessage(body, myUid, currentChatMemberNames)
            : /@(?:everyone|here)\b/i.test(body))
    );

    notifyIncomingMessage({
        chatId: incomingChatId,
        title,
        body,
        isMention,
        isReplyToMe
    });
});

window._orionBootStart = typeof window._orionBootStart === 'number' ? window._orionBootStart : performance.now();

let _bootLoaderHidden = false;

let _bootHideScheduled = false;

let _bootProfileHydrated = false;

let _bootChatsHydrated = false;

let _bootLoaderFallbackTimer = setTimeout(() => {
    if (!auth.currentUser) {
        document.body.classList.add('orion-logged-out');
        const authEl = document.getElementById('auth-container');
        const appEl = document.getElementById('app-container');
        if (authEl && (!appEl || appEl.style.display === 'none')) {
            authEl.style.display = 'flex';
        }
    }
    if (typeof window.hideBootLoader === 'function') {
        window.hideBootLoader();
    }
}, 4500);

window.hideBootLoader = function() {
    if (_bootLoaderHidden || _bootHideScheduled) return;
    _bootHideScheduled = true;
    if (_bootLoaderFallbackTimer) {
        clearTimeout(_bootLoaderFallbackTimer);
        _bootLoaderFallbackTimer = null;
    }
    const loader = document.getElementById('orion-boot-loader');
    if (!loader) {
        _bootLoaderHidden = true;
        return;
    }
    const remaining = Math.max(0, 750 - (performance.now() - (window._orionBootStart || 0)));
    const runExit = () => {
        if (_bootLoaderHidden) return;
        _bootLoaderHidden = true;
        loader.classList.add('is-hiding');
        setTimeout(() => {
            loader.style.display = 'none';
        }, 340);
    };
    if (remaining > 0) {
        setTimeout(runExit, remaining);
    } else {
        runExit();
    }
};

function maybeFinishBootHydration() {
    if (_bootProfileHydrated && _bootChatsHydrated) {
        requestAnimationFrame(() => window.hideBootLoader());
    }
}

if (orionState.systemMuteUnsub === undefined) orionState.systemMuteUnsub = null;

window.currentSystemMuteData = null;

function watchMySystemMute(uid) {
    if (typeof orionState.systemMuteUnsub === 'function') {
        orionState.systemMuteUnsub();
        orionState.systemMuteUnsub = null;
    }
    if (!uid) {
        window.currentSystemMuteData = null;
        return;
    }
    orionState.systemMuteUnsub = onValue(ref(db, `systemMutes/${uid}`), (snap) => {
        const val = snap.val();
        window.currentSystemMuteData = (val && window.isActiveMuteEntry(val)) ? val : null;
        if (typeof window.updateGroupMuteUI === 'function' && orionState.currentChatData) {
            window.updateGroupMuteUI(window.currentActiveGroupData || null, orionState.currentChatData);
        } else if (typeof checkMuteStatus === 'function' && orionState.currentChatId) {
            checkMuteStatus();
        }
    });
}

onAuthStateChanged(auth, (user) => {
    if (window.Capacitor?.isPluginAvailable('CapacitorUpdater')) {
        window.Capacitor.Plugins.CapacitorUpdater.notifyAppReady();
    }
    if (user) {
        _bootProfileHydrated = false;
        _bootChatsHydrated = false;
        document.body.classList.remove('orion-logged-out');
        document.getElementById('auth-container').style.display = 'none';
        document.getElementById('app-container').style.display = 'flex';
        window.Orion?.store?.setActiveUser?.(user.uid);
        window.Orion?.initBlockedAndDmState?.(user.uid);

        initApp(user.uid);
        fetchMyProfile(user.uid);
        startBetaProgramSync(user.uid);
        if (window.OrionVoice?.syncAccess) {
            window.OrionVoice.syncAccess();
        }
        if (window.OrionSavedAccounts?.mirrorUser) {
            window.OrionSavedAccounts.mirrorUser(user).catch(() => {});
        }
        watchMySystemMute(user.uid);
        setupPresence(user.uid);
        setupNotifications(user.uid);
        if (typeof window.flushPendingMessageQueue === 'function') {
            setTimeout(() => window.flushPendingMessageQueue(), 250);
        }
        handleUrlJoin(); // Check for join link on auth
        handleChatUrlParam(); // NEW: Check for chat link from notification click
        if (typeof window.initNewYear2027Watcher === 'function') {
            window.initNewYear2027Watcher();
        }
    } else {
        if (typeof window.stopNewYear2027Watcher === 'function') {
            window.stopNewYear2027Watcher();
        }
        stopBetaProgramSync();
        if (window.OrionVoice?.forceDisconnect) {
            window.OrionVoice.forceDisconnect();
        }
        watchMySystemMute(null);
        window.Orion?.cleanupBlockedAndDmState?.();
        window.clearChatCleanups();
        if (window._skeletonTimer) { clearTimeout(window._skeletonTimer); window._skeletonTimer = null; }
        clearSidebarChatSkeleton(document.getElementById('chats-list'));
        if (typeof stickerPacksUnsub === 'function') { stickerPacksUnsub(); stickerPacksUnsub = null; }
        if (typeof userStickerPacksUnsub === 'function') { userStickerPacksUnsub(); userStickerPacksUnsub = null; }
        if (typeof stickersCacheUnsub === 'function') { stickersCacheUnsub(); stickersCacheUnsub = null; }
        window.stickerPacksCache.clear();
        window.myStickerPackIds.clear();
        orionState.currentChatId = null;
    syncActiveSidebarGroupHighlight(null);
    syncAndroidApkDownloadUi();
        orionState.currentChatData = null;
        if (typeof window.clearStagedAttachments === 'function') {
            window.clearStagedAttachments();
        }
        window.currentUserData = null;
        if (typeof window.syncFileUploadAcceptAttribute === 'function') window.syncFileUploadAcceptAttribute();
        if (typeof detachAdminRequestsListener === 'function') detachAdminRequestsListener();
        document.body.classList.add('orion-logged-out');
        document.getElementById('auth-container').style.display = 'flex';
        document.getElementById('app-container').style.display = 'none';
        if (window.OrionSavedAccounts?.renderLoginList) {
            window.OrionSavedAccounts.renderLoginList();
        }
        window.hideBootLoader();
    }
});

document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === 'visible') {
        clearMyUnreadNotificationBuffer(true);
        if (auth.currentUser) {
            setupNotifications(auth.currentUser.uid);
        }
        if (typeof window.markCurrentChatAsReadIfActive === 'function') {
            window.markCurrentChatAsReadIfActive();
        }
    }
});

window.addEventListener("focus", () => {
    clearMyUnreadNotificationBuffer(true);
    if (typeof window.markCurrentChatAsReadIfActive === 'function') {
        window.markCurrentChatAsReadIfActive();
    }
});

(function initOrionAuthScreen() {
    const authContainer = document.getElementById('auth-container');
    const authForm = document.getElementById('auth-form');
    const tabLogin = document.getElementById('auth-tab-login');
    const tabRegister = document.getElementById('auth-tab-register');
    const greetingGroup = document.getElementById('auth-greeting-group');
    const greetingHeadline = document.getElementById('auth-greeting-headline');
    const greetingSubtitle = document.getElementById('auth-greeting-subtitle');
    const registerUsernameWrap = document.getElementById('auth-register-username-wrap');
    const registerConfirmWrap = document.getElementById('auth-register-confirm-wrap');
    const displayNameInput = document.getElementById('register-display-name');
    const emailInput = document.getElementById('email');
    const passwordInput = document.getElementById('password');
    const confirmPasswordInput = document.getElementById('register-confirm-password');
    const forgotBtn = document.getElementById('auth-forgot-password-btn');
    const errorBanner = document.getElementById('auth-error-banner');
    const submitBtn = document.getElementById('auth-submit-btn');
    const submitLabel = document.getElementById('auth-submit-label');
    const footerPrompt = document.getElementById('auth-footer-prompt');
    const footerToggleBtn = document.getElementById('auth-footer-toggle-btn');

    let currentAuthMode = 'login';
    let isSubmittingAuth = false;

    function showAuthError(message) {
        if (!errorBanner) return;
        if (!message) {
            errorBanner.textContent = '';
            errorBanner.style.display = 'none';
            return;
        }
        errorBanner.textContent = message;
        errorBanner.style.display = 'block';
    }

    function formatAuthError(err) {
        const code = err?.code || '';
        switch (code) {
            case 'auth/invalid-email':
                return 'Please enter a valid email address.';
            case 'auth/user-not-found':
            case 'auth/wrong-password':
            case 'auth/invalid-credential':
                return 'Incorrect email or password. Please try again.';
            case 'auth/email-already-in-use':
                return 'An account with this email already exists.';
            case 'auth/weak-password':
                return 'Password must be at least 6 characters.';
            case 'auth/too-many-requests':
                return 'Too many attempts. Please wait a moment and try again.';
            case 'auth/network-request-failed':
                return 'Network error. Please check your connection.';
            default:
                return err?.message || 'Authentication failed. Please try again.';
        }
    }

    function setAuthLoading(loading) {
        isSubmittingAuth = Boolean(loading);
        if (!submitBtn) return;
        submitBtn.disabled = isSubmittingAuth;
        submitBtn.classList.toggle('is-loading', isSubmittingAuth);
        if (submitLabel) {
            if (isSubmittingAuth) {
                submitLabel.textContent = currentAuthMode === 'register' ? 'Creating Account...' : 'Signing In...';
            } else {
                submitLabel.textContent = currentAuthMode === 'register' ? 'Create Account' : 'Sign In';
            }
        }
    }

    function setAuthMode(nextMode) {
        const normalized = nextMode === 'register' ? 'register' : 'login';
        if (currentAuthMode === normalized && authContainer?.dataset.authMode === normalized) return;
        currentAuthMode = normalized;
        if (authContainer) authContainer.dataset.authMode = normalized;

        if (tabLogin && tabRegister) {
            const isLogin = normalized === 'login';
            tabLogin.classList.toggle('active', isLogin);
            tabLogin.setAttribute('aria-selected', isLogin ? 'true' : 'false');
            tabRegister.classList.toggle('active', !isLogin);
            tabRegister.setAttribute('aria-selected', !isLogin ? 'true' : 'false');
        }

        if (registerUsernameWrap) {
            registerUsernameWrap.setAttribute('aria-hidden', normalized === 'register' ? 'false' : 'true');
        }
        if (registerConfirmWrap) {
            registerConfirmWrap.setAttribute('aria-hidden', normalized === 'register' ? 'false' : 'true');
        }
        if (passwordInput) {
            passwordInput.setAttribute('autocomplete', normalized === 'register' ? 'new-password' : 'current-password');
            passwordInput.placeholder = normalized === 'register' ? 'Create a password (6+ chars)' : 'Enter your password';
        }

        if (greetingGroup) {
            greetingGroup.classList.remove('is-swapping');
            void greetingGroup.offsetWidth;
            greetingGroup.classList.add('is-swapping');
        }
        if (greetingHeadline) {
            greetingHeadline.textContent = normalized === 'register' ? 'Welcome to Orion' : 'Welcome back';
        }
        if (greetingSubtitle) {
            greetingSubtitle.textContent = normalized === 'register'
                ? 'Create your account to start chatting'
                : 'Sign in to continue to Orion';
        }

        if (submitLabel && !isSubmittingAuth) {
            submitLabel.textContent = normalized === 'register' ? 'Create Account' : 'Sign In';
        }
        if (footerPrompt) {
            footerPrompt.textContent = normalized === 'register' ? 'Already have an account?' : 'New to Orion?';
        }
        if (footerToggleBtn) {
            footerToggleBtn.textContent = normalized === 'register' ? 'Log in' : 'Create an account';
        }
        showAuthError('');
    }
    window.setOrionAuthMode = setAuthMode;

    function wirePasswordToggle(btnId, inputEl) {
        const btn = document.getElementById(btnId);
        if (!btn || !inputEl) return;
        const showIcon = btn.querySelector('.auth-eye-icon-show');
        const hideIcon = btn.querySelector('.auth-eye-icon-hide');
        btn.onclick = () => {
            const nextVisible = inputEl.type === 'password';
            inputEl.type = nextVisible ? 'text' : 'password';
            btn.setAttribute('aria-label', nextVisible ? 'Hide password' : 'Show password');
            btn.setAttribute('title', nextVisible ? 'Hide password' : 'Show password');
            if (showIcon) showIcon.style.display = nextVisible ? 'none' : '';
            if (hideIcon) hideIcon.style.display = nextVisible ? '' : 'none';
        };
    }

    wirePasswordToggle('auth-toggle-password', passwordInput);
    wirePasswordToggle('auth-toggle-confirm-password', confirmPasswordInput);

    if (tabLogin) tabLogin.onclick = () => setAuthMode('login');
    if (tabRegister) tabRegister.onclick = () => setAuthMode('register');
    if (footerToggleBtn) {
        footerToggleBtn.onclick = () => setAuthMode(currentAuthMode === 'login' ? 'register' : 'login');
    }

    [displayNameInput, emailInput, passwordInput, confirmPasswordInput].forEach(el => {
        if (el) {
            el.addEventListener('input', () => showAuthError(''));
        }
    });

    if (forgotBtn) {
        forgotBtn.onclick = async () => {
            const email = (emailInput?.value || '').trim();
            if (!email) {
                showAuthError('Enter your email address above first so we can send a reset link.');
                emailInput?.focus();
                return;
            }
            showAuthError('');
            try {
                await sendPasswordResetEmail(auth, email);
                showNotification('Password reset email sent! Check your inbox.', 'success');
            } catch (err) {
                const msg = formatAuthError(err);
                showAuthError(msg);
                showNotification(msg, 'error');
            }
        };
    }

    if (authForm) {
        authForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            if (isSubmittingAuth) return;

            const email = (emailInput?.value || '').trim();
            const pass = (passwordInput?.value || '').trim();
            const rawDisplayName = (displayNameInput?.value || '').trim();
            const confirmPass = (confirmPasswordInput?.value || '').trim();

            if (!email || !pass) {
                showAuthError('Please enter your email and password.');
                if (!email) emailInput?.focus();
                else passwordInput?.focus();
                return;
            }

            if (currentAuthMode === 'register') {
                if (pass.length < 6) {
                    showAuthError('Password must be at least 6 characters.');
                    passwordInput?.focus();
                    return;
                }
                if (!confirmPass) {
                    showAuthError('Please confirm your password.');
                    confirmPasswordInput?.focus();
                    return;
                }
                if (pass !== confirmPass) {
                    showAuthError('Passwords do not match.');
                    confirmPasswordInput?.focus();
                    return;
                }
            }

            showAuthError('');
            setAuthLoading(true);
            try {
                if (currentAuthMode === 'register') {
                    const res = await createUserWithEmailAndPassword(auth, email, pass);
                    const safeDisplayName = (rawDisplayName || email.split('@')[0] || 'User').substring(0, 15);
                    await set(ref(db, `users/${res.user.uid}`), {
                        uid: res.user.uid,
                        email: email.toLowerCase(),
                        displayName: safeDisplayName,
                        description: "",
                        friendId: generateFriendId()
                    });
                } else {
                    await signInWithEmailAndPassword(auth, email, pass);
                }
            } catch (err) {
                console.error(err);
                const msg = formatAuthError(err);
                showAuthError(msg);
                showNotification(msg, 'error');
            } finally {
                setAuthLoading(false);
            }
        });
    }
})();

// --- Saved Accounts & One-Tap Account Switcher (Per-Account Firebase Sessions) ---
(function initOrionSavedAccountsManager() {
    const SAVED_ACCOUNTS_KEY = 'orion_saved_accounts';
    const MAX_SAVED_ACCOUNTS = 5;
    const secondaryAuthCache = new Map();

    function readSavedAccounts() {
        try {
            const raw = localStorage.getItem(SAVED_ACCOUNTS_KEY);
            const parsed = raw ? JSON.parse(raw) : [];
            if (!Array.isArray(parsed)) return [];
            return parsed
                .filter((a) => a && typeof a.uid === 'string' && a.uid.trim())
                .map((a) => ({
                    uid: String(a.uid),
                    email: String(a.email || ''),
                    username: String(a.username || a.email?.split('@')[0] || 'User'),
                    avatar: String(a.avatar || ''),
                    provider: String(a.provider || 'password'),
                    lastUsed: Number(a.lastUsed || 0)
                }))
                .sort((a, b) => b.lastUsed - a.lastUsed)
                .slice(0, MAX_SAVED_ACCOUNTS);
        } catch (_) {
            return [];
        }
    }

    function writeSavedAccounts(list) {
        try {
            const cleaned = (Array.isArray(list) ? list : [])
                .filter((a) => a && a.uid)
                .sort((a, b) => Number(b.lastUsed || 0) - Number(a.lastUsed || 0))
                .slice(0, MAX_SAVED_ACCOUNTS);
            localStorage.setItem(SAVED_ACCOUNTS_KEY, JSON.stringify(cleaned));
            return cleaned;
        } catch (_) {
            return [];
        }
    }

    function upsertSavedAccount(entry) {
        if (!entry || !entry.uid) return readSavedAccounts();
        const existingList = readSavedAccounts();
        const prev = existingList.find((a) => a.uid === entry.uid);
        const nextEntry = {
            uid: String(entry.uid),
            email: entry.email || prev?.email || '',
            username: entry.username || prev?.username || (entry.email ? entry.email.split('@')[0] : 'User'),
            avatar: entry.avatar !== undefined ? String(entry.avatar || '') : (prev?.avatar || ''),
            provider: entry.provider || prev?.provider || 'password',
            lastUsed: Number(entry.lastUsed || Date.now())
        };
        const merged = [nextEntry, ...existingList.filter((a) => a.uid !== entry.uid)];
        return writeSavedAccounts(merged);
    }

    async function getSecondaryAccountAuth(uid) {
        if (!uid) return null;
        if (secondaryAuthCache.has(uid)) {
            return secondaryAuthCache.get(uid);
        }
        const appName = `orion_acct_${uid}`;
        let namedApp = getApps().find((a) => a.name === appName) || null;
        if (!namedApp) {
            namedApp = initializeApp(firebaseConfig, appName);
        }
        let secAuth = null;
        try {
            secAuth = initializeAuth(namedApp, {
                persistence: [indexedDBLocalPersistence, browserLocalPersistence]
            });
        } catch (_) {
            secAuth = getAuth(namedApp);
            try {
                await setPersistence(secAuth, browserLocalPersistence);
            } catch (_e2) {}
        }
        if (typeof secAuth?.authStateReady === 'function') {
            try { await secAuth.authStateReady(); } catch (_) {}
        }
        secondaryAuthCache.set(uid, secAuth);
        return secAuth;
    }

    async function mirrorUser(user, profile = null) {
        if (!user || !user.uid) return;
        upsertSavedAccount({
            uid: user.uid,
            email: user.email || profile?.email || '',
            username: profile?.username || user.displayName || (user.email ? user.email.split('@')[0] : 'User'),
            avatar: profile?.avatar || '',
            provider: user.providerData?.[0]?.providerId || 'password',
            lastUsed: Date.now()
        });
        try {
            const secAuth = await getSecondaryAccountAuth(user.uid);
            if (secAuth) {
                await updateCurrentUser(secAuth, user);
            }
        } catch (err) {
            console.warn('[SavedAccounts] Mirror session warning:', err?.message || err);
        }
        renderAllSavedAccountLists();
    }

    function updateProfileMetadata(uid, profile = {}) {
        if (!uid) return;
        const list = readSavedAccounts();
        const existing = list.find((a) => a.uid === uid);
        if (!existing && auth.currentUser?.uid !== uid) return;
        upsertSavedAccount({
            uid,
            email: profile.email || existing?.email || auth.currentUser?.email || '',
            username: profile.username || existing?.username || 'User',
            avatar: profile.avatar !== undefined ? profile.avatar : (existing?.avatar || ''),
            lastUsed: existing?.lastUsed || Date.now()
        });
        renderAllSavedAccountLists();
    }

    function openExpiredSessionLogin(accountEntry) {
        closeSwitcherPopover();
        closeAnimatedModal(document.getElementById('premium-panel-modal'));
        document.body.classList.add('orion-logged-out');
        const authCont = document.getElementById('auth-container');
        const appCont = document.getElementById('app-container');
        if (authCont) authCont.style.display = 'flex';
        if (appCont) appCont.style.display = 'none';
        if (typeof window.setOrionAuthMode === 'function') {
            window.setOrionAuthMode('login');
        }
        const emailInput = document.getElementById('email');
        const passInput = document.getElementById('password');
        const errBanner = document.getElementById('auth-error-banner');
        if (emailInput && accountEntry?.email) {
            emailInput.value = accountEntry.email;
        }
        if (passInput) passInput.value = '';
        if (errBanner) {
            errBanner.textContent = 'Session expired \u2014 sign in once to reconnect';
            errBanner.style.display = 'block';
        }
        showNotification('Session expired \u2014 sign in once to reconnect', 'info');
        setTimeout(() => passInput?.focus(), 60);
    }

    async function switchToSavedAccount(targetUid) {
        if (!targetUid) return;
        const currentUid = auth.currentUser?.uid || null;
        if (currentUid && currentUid === targetUid) {
            closeSwitcherPopover();
            return;
        }
        const accounts = readSavedAccounts();
        const targetEntry = accounts.find((a) => a.uid === targetUid);
        try {
            if (window.OrionVoice?.forceDisconnect) {
                await window.OrionVoice.forceDisconnect();
            }
        } catch (_) {}
        try {
            if (typeof window.clearChatCleanups === 'function') {
                window.clearChatCleanups();
            }
        } catch (_) {}

        try {
            const secAuth = await getSecondaryAccountAuth(targetUid);
            if (!secAuth || !secAuth.currentUser || secAuth.currentUser.uid !== targetUid) {
                openExpiredSessionLogin(targetEntry);
                return;
            }
            await secAuth.currentUser.getIdToken(true);
            await updateCurrentUser(auth, secAuth.currentUser);
            if (auth.currentUser) {
                await auth.currentUser.getIdToken(true);
            }
            upsertSavedAccount({
                ...(targetEntry || { uid: targetUid }),
                uid: targetUid,
                lastUsed: Date.now()
            });
            window.location.reload();
        } catch (err) {
            console.warn('[SavedAccounts] Failed to swap session:', err?.code || err?.message || err);
            openExpiredSessionLogin(targetEntry);
        }
    }

    async function removeSavedAccount(targetUid) {
        if (!targetUid) return;
        const nextList = readSavedAccounts().filter((a) => a.uid !== targetUid);
        writeSavedAccounts(nextList);

        try {
            const appName = `orion_acct_${targetUid}`;
            const namedApp = getApps().find((a) => a.name === appName) || null;
            const secAuth = secondaryAuthCache.get(targetUid) || (namedApp ? getAuth(namedApp) : null);
            if (secAuth) {
                try { await signOut(secAuth); } catch (_) {}
            }
            secondaryAuthCache.delete(targetUid);
            if (namedApp) {
                try { await deleteApp(namedApp); } catch (_) {}
            }
        } catch (_) {}

        renderAllSavedAccountLists();
        showNotification('Account removed from this device.', 'info');
    }

    function ensureAddAccountModal() {
        let modal = document.getElementById('orion-add-account-modal');
        if (modal) return modal;

        const eyeShowSvg = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>';
        const eyeHideSvg = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path><line x1="1" y1="1" x2="23" y2="23"></line></svg>';

        modal = document.createElement('div');
        modal.id = 'orion-add-account-modal';
        modal.className = 'modal';
        modal.innerHTML = `
            <div class="glass-card modal-content orion-add-account-card">
                <div class="orion-add-acct-header">
                    <div>
                        <h3 class="orion-add-acct-title">Add Account</h3>
                        <p class="orion-add-acct-subtitle">Sign in to another Orion account without losing your saved list.</p>
                    </div>
                    <button type="button" id="orion-add-acct-close" class="orion-add-acct-close" aria-label="Close">
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
                    </button>
                </div>
                <form id="orion-add-acct-form" class="orion-add-acct-form" autocomplete="on">
                    <div class="orion-add-acct-field">
                        <label for="orion-add-acct-email" class="orion-add-acct-label">EMAIL</label>
                        <input type="email" id="orion-add-acct-email" class="orion-add-acct-input" placeholder="you@example.com" required autocomplete="email">
                    </div>
                    <div class="orion-add-acct-field">
                        <label for="orion-add-acct-password" class="orion-add-acct-label">PASSWORD</label>
                        <div class="orion-add-acct-pass-wrap">
                            <input type="password" id="orion-add-acct-password" class="orion-add-acct-input is-password" placeholder="Enter your password" required autocomplete="current-password">
                            <button type="button" id="orion-add-acct-toggle-pass" class="orion-add-acct-eye-btn" aria-label="Show password" title="Show password">${eyeShowSvg}</button>
                        </div>
                    </div>
                    <div id="orion-add-acct-error" class="orion-add-acct-error" style="display:none;" role="alert"></div>
                    <div class="orion-add-acct-actions">
                        <button type="button" id="orion-add-acct-cancel" class="orion-add-acct-btn-cancel">Cancel</button>
                        <button type="submit" id="orion-add-acct-submit" class="orion-add-acct-btn-submit">Sign In</button>
                    </div>
                </form>
            </div>
        `;
        document.body.appendChild(modal);

        const closeBtn = modal.querySelector('#orion-add-acct-close');
        const cancelBtn = modal.querySelector('#orion-add-acct-cancel');
        const form = modal.querySelector('#orion-add-acct-form');
        const emailEl = modal.querySelector('#orion-add-acct-email');
        const passEl = modal.querySelector('#orion-add-acct-password');
        const togglePassBtn = modal.querySelector('#orion-add-acct-toggle-pass');
        const errEl = modal.querySelector('#orion-add-acct-error');
        const submitBtn = modal.querySelector('#orion-add-acct-submit');

        if (togglePassBtn && passEl) {
            togglePassBtn.onclick = () => {
                const showing = passEl.type === 'text';
                passEl.type = showing ? 'password' : 'text';
                togglePassBtn.innerHTML = showing ? eyeShowSvg : eyeHideSvg;
                togglePassBtn.setAttribute('aria-label', showing ? 'Show password' : 'Hide password');
                togglePassBtn.title = showing ? 'Show password' : 'Hide password';
            };
        }

        const closeFn = () => closeAnimatedModal(modal);
        if (closeBtn) closeBtn.onclick = closeFn;
        if (cancelBtn) cancelBtn.onclick = closeFn;
        modal.onclick = (e) => { if (e.target === modal) closeFn(); };

        if (form) {
            form.onsubmit = async (e) => {
                e.preventDefault();
                const email = (emailEl?.value || '').trim();
                const pass = (passEl?.value || '').trim();
                if (!email || !pass) return;

                if (errEl) { errEl.style.display = 'none'; errEl.textContent = ''; }
                if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Signing in...'; }

                const tempAppName = `orion_acct_add_${Date.now()}`;
                let tempApp = null;
                try {
                    tempApp = initializeApp(firebaseConfig, tempAppName);
                    const tempAuth = initializeAuth(tempApp, {
                        persistence: [indexedDBLocalPersistence, browserLocalPersistence]
                    });
                    const cred = await signInWithEmailAndPassword(tempAuth, email, pass);
                    const signedUser = cred.user;
                    let fetchedName = signedUser.displayName || email.split('@')[0] || 'User';
                    let fetchedAvatar = '';
                    try {
                        const uSnap = await get(ref(db, `users/${signedUser.uid}`));
                        const uData = uSnap.val();
                        if (uData) {
                            fetchedName = getDisplayName(uData) || fetchedName;
                            fetchedAvatar = uData.profilePic || '';
                        }
                    } catch (_) {}

                    upsertSavedAccount({
                        uid: signedUser.uid,
                        email: signedUser.email || email,
                        username: fetchedName,
                        avatar: fetchedAvatar,
                        provider: 'password',
                        lastUsed: Date.now()
                    });

                    try {
                        if (window.OrionVoice?.forceDisconnect) {
                            await window.OrionVoice.forceDisconnect();
                        }
                    } catch (_) {}
                    try {
                        if (typeof window.clearChatCleanups === 'function') {
                            window.clearChatCleanups();
                        }
                    } catch (_) {}

                    const secAuth = await getSecondaryAccountAuth(signedUser.uid);
                    if (secAuth) {
                        await updateCurrentUser(secAuth, signedUser);
                    }
                    await updateCurrentUser(auth, signedUser);
                    try { await deleteApp(tempApp); tempApp = null; } catch (_) {}
                    closeAnimatedModal(modal);
                    window.location.reload();
                } catch (err) {
                    if (errEl) {
                        errEl.textContent = err?.code === 'auth/invalid-credential' || err?.code === 'auth/wrong-password'
                            ? 'Incorrect email or password.'
                            : (err?.message || 'Sign-in failed.');
                        errEl.style.display = 'block';
                    }
                } finally {
                    if (tempApp) { try { await deleteApp(tempApp); } catch (_) {} }
                    if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = 'Sign In'; }
                }
            };
        }
        return modal;
    }

    function openAddAccountModal(prefillEmail = '') {
        closeSwitcherPopover();
        if (readSavedAccounts().length >= MAX_SAVED_ACCOUNTS) {
            showNotification(`Up to ${MAX_SAVED_ACCOUNTS} saved accounts supported. Remove one first.`, 'info');
            return;
        }
        const modal = ensureAddAccountModal();
        const emailEl = modal.querySelector('#orion-add-acct-email');
        const passEl = modal.querySelector('#orion-add-acct-password');
        const togglePassBtn = modal.querySelector('#orion-add-acct-toggle-pass');
        const errEl = modal.querySelector('#orion-add-acct-error');
        if (emailEl) emailEl.value = prefillEmail || '';
        if (passEl) {
            passEl.value = '';
            passEl.type = 'password';
        }
        if (togglePassBtn) {
            togglePassBtn.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>';
            togglePassBtn.setAttribute('aria-label', 'Show password');
            togglePassBtn.title = 'Show password';
        }
        if (errEl) { errEl.style.display = 'none'; errEl.textContent = ''; }
        openAnimatedModal(modal);
        setTimeout(() => (prefillEmail ? passEl : emailEl)?.focus(), 60);
    }

    function renderAccountRowsInto(containerEl, { compact = false, showHeaderRemove = true } = {}) {
        if (!containerEl) return;
        const accounts = readSavedAccounts();
        const activeUid = auth.currentUser?.uid || null;
        containerEl.innerHTML = '';

        if (accounts.length === 0) {
            containerEl.innerHTML = `<div class="orion-saved-empty">${compact ? 'Only this account saved.' : 'No saved accounts yet.'}</div>`;
            return;
        }

        accounts.forEach((acc) => {
            const isCurrent = Boolean(activeUid && acc.uid === activeUid);
            const row = document.createElement('div');
            row.className = `orion-saved-account-row${isCurrent ? ' is-active' : ''}${compact ? ' is-compact' : ''}`;
            const picUrl = acc.avatar ? window.toDisplayableDriveImageUrl(acc.avatar) : '';
            const initials = escapeHTML((acc.username || 'U').slice(0, 2).toUpperCase());

            row.innerHTML = `
                <button type="button" class="orion-saved-account-pick" title="${isCurrent ? 'Current account' : 'Switch to this account'}">
                    <span class="orion-saved-account-avatar">
                        ${picUrl ? `<img src="${escapeHTML(picUrl)}" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)">` : `<span>${initials}</span>`}
                        ${isCurrent ? '<span class="orion-saved-active-dot" aria-label="Active"></span>' : ''}
                    </span>
                    <span class="orion-saved-account-meta">
                        <span class="orion-saved-account-name">${escapeHTML(acc.username || 'User')}${isCurrent ? ' <span class="orion-saved-active-pill">Active</span>' : ''}</span>
                        <span class="orion-saved-account-email">${escapeHTML(acc.email || acc.uid)}</span>
                    </span>
                </button>
                ${showHeaderRemove ? `<button type="button" class="orion-saved-account-remove" title="Remove saved account" aria-label="Remove saved account">&times;</button>` : ''}
            `;

            const pickBtn = row.querySelector('.orion-saved-account-pick');
            if (pickBtn) {
                pickBtn.onclick = () => switchToSavedAccount(acc.uid);
            }
            const removeBtn = row.querySelector('.orion-saved-account-remove');
            if (removeBtn) {
                removeBtn.onclick = (e) => {
                    e.stopPropagation();
                    removeSavedAccount(acc.uid);
                };
            }
            containerEl.appendChild(row);
        });
    }

    function ensureSwitcherPopover() {
        let pop = document.getElementById('orion-account-switcher-popover');
        if (pop) return pop;
        pop = document.createElement('div');
        pop.id = 'orion-account-switcher-popover';
        pop.className = 'orion-account-switcher-popover';
        pop.style.display = 'none';
        pop.innerHTML = `
            <div class="orion-account-popover-header">
                <span>Switch Account</span>
                <button type="button" id="orion-acct-popover-add-btn" class="orion-account-popover-add">+ Add Account</button>
            </div>
            <div id="orion-acct-popover-list" class="orion-saved-accounts-list"></div>
        `;
        document.body.appendChild(pop);
        const addBtn = pop.querySelector('#orion-acct-popover-add-btn');
        if (addBtn) {
            addBtn.onclick = (e) => {
                e.stopPropagation();
                openAddAccountModal();
            };
        }
        document.addEventListener('click', (e) => {
            if (pop.style.display === 'none') return;
            const trigger = document.getElementById('switch-account-btn');
            if (!pop.contains(e.target) && (!trigger || !trigger.contains(e.target))) {
                closeSwitcherPopover();
            }
        });
        return pop;
    }

    function closeSwitcherPopover() {
        const pop = document.getElementById('orion-account-switcher-popover');
        if (pop) pop.style.display = 'none';
    }

    function toggleSwitcherPopover(anchorEl) {
        const pop = ensureSwitcherPopover();
        const isOpen = pop.style.display !== 'none';
        if (isOpen) {
            closeSwitcherPopover();
            return;
        }
        renderAccountRowsInto(pop.querySelector('#orion-acct-popover-list'), { compact: true });
        pop.style.display = 'flex';
        const rect = anchorEl?.getBoundingClientRect?.();
        if (rect) {
            const popW = Math.min(286, window.innerWidth - 20);
            pop.style.width = `${popW}px`;
            const left = Math.max(10, Math.min(rect.left, window.innerWidth - popW - 10));
            const bottom = Math.max(12, window.innerHeight - rect.top + 8);
            pop.style.left = `${left}px`;
            pop.style.bottom = `${bottom}px`;
            pop.style.top = 'auto';
        }
    }

    function renderLoginList() {
        const section = document.getElementById('auth-saved-accounts-section');
        if (!section) return;
        const accounts = readSavedAccounts();
        if (accounts.length === 0) {
            section.style.display = 'none';
            section.innerHTML = '';
            return;
        }
        section.style.display = 'block';
        section.innerHTML = `
            <div class="auth-saved-accounts-title">Saved Accounts</div>
            <div id="auth-saved-accounts-list" class="orion-saved-accounts-list"></div>
        `;
        renderAccountRowsInto(section.querySelector('#auth-saved-accounts-list'), { compact: true });
    }

    function renderSettingsList() {
        const listEl = document.getElementById('settings-saved-accounts-list');
        if (listEl) renderAccountRowsInto(listEl, { compact: false });
    }

    function renderAllSavedAccountLists() {
        renderLoginList();
        renderSettingsList();
        const popList = document.getElementById('orion-acct-popover-list');
        if (popList) renderAccountRowsInto(popList, { compact: true });
    }

    const switchBtn = document.getElementById('switch-account-btn');
    if (switchBtn) {
        switchBtn.onclick = (e) => {
            e.preventDefault();
            e.stopPropagation();
            toggleSwitcherPopover(switchBtn);
        };
    }
    const settingsAddBtn = document.getElementById('settings-add-account-btn');
    if (settingsAddBtn) {
        settingsAddBtn.onclick = () => openAddAccountModal();
    }

    window.OrionSavedAccounts = {
        mirrorUser,
        updateProfileMetadata,
        switchToSavedAccount,
        openAddAccountModal,
        removeSavedAccount,
        renderLoginList,
        renderSettingsList,
        renderAllSavedAccountLists,
        closeSwitcherPopover
    };
})();

window.addEventListener('keydown', (e) => {
    const protectedGameOverlayIds = ['flag-game-lobby-modal', 'flag-game-screen', 'wordle-game-screen', 'doodle-game-screen', 'spy-game-ui', 'orion-uno-modal'];
    const isElementVisible = (el) => {
        if (!el || !el.isConnected) return false;
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity || '1') <= 0) return false;
        if (cs.position === 'fixed') {
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0;
        }
        return el.offsetParent !== null;
    };

    if ((e.ctrlKey || e.metaKey) && e.key && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (typeof window.isOrionQuickSwitcherOpen === 'function' && window.isOrionQuickSwitcherOpen()) {
            window.closeOrionQuickSwitcher?.();
        } else if (typeof window.openOrionQuickSwitcher === 'function') {
            window.openOrionQuickSwitcher();
        }
        return;
    }

    if (e.key === 'Escape') {
        const stopEsc = () => {
            e.preventDefault();
            e.stopImmediatePropagation();
        };

        // 1. Image Lightbox
        const orionLb = document.getElementById('orion-image-lightbox');
        const isOrionLbOpen = Boolean(orionLb && orionLb.classList.contains('is-open'));
        const imageViewerModal = document.getElementById('image-viewer-modal');
        const imageLightboxEl = document.getElementById('image-lightbox');
        const isViewerOpen = Boolean(imageViewerModal && !imageViewerModal.classList.contains('hidden'));
        const isLightboxOpen = Boolean(imageLightboxEl && getComputedStyle(imageLightboxEl).display !== 'none');
        if (isOrionLbOpen || isViewerOpen || isLightboxOpen) {
            if (isOrionLbOpen && typeof window.closeOrionImageLightbox === 'function') {
                window.closeOrionImageLightbox();
            }
            if (typeof window.closeActiveImageViewer === 'function') {
                window.closeActiveImageViewer();
            } else if (imageViewerModal) {
                imageViewerModal.classList.add('hidden');
                const modalImg = document.getElementById('viewer-main-img');
                if (modalImg) modalImg.src = '';
                window.currentViewingImage = null;
            }
            stopEsc();
            return;
        }

        // 2. Quick-Switcher
        if (typeof window.isOrionQuickSwitcherOpen === 'function' && window.isOrionQuickSwitcherOpen()) {
            window.closeOrionQuickSwitcher?.();
            stopEsc();
            return;
        }
        const betaCmdOverlay = document.getElementById('beta-command-palette');
        if (betaCmdOverlay && betaCmdOverlay.style.display === 'flex') {
            betaCmdOverlay.style.display = 'none';
            betaCmdOverlay.setAttribute('aria-hidden', 'true');
            stopEsc();
            return;
        }

        // 2.5. Body-portaled Media / Emoji / Reaction Picker (always above Settings & modals!)
        const dmCtxEsc = document.getElementById('orion-dm-context-menu');
        if (dmCtxEsc && dmCtxEsc.style.display !== 'none') {
            window.Orion?.closeDmContextMenu?.();
            stopEsc();
            return;
        }
        const emojiPickerEsc = document.getElementById('emoji-picker');
        if (emojiPickerEsc && emojiPickerEsc.style.display !== 'none' && isElementVisible(emojiPickerEsc)) {
            if (typeof window.closeEmojiPickerPanel === 'function') window.closeEmojiPickerPanel(emojiPickerEsc);
            else {
                emojiPickerEsc.style.display = 'none';
                orionState.activeReactionMessageId = null;
            }
            stopEsc();
            return;
        }

        // 3. Active Modals (never close active in-progress game overlays)
        const pcCameraModal = document.getElementById('pc-camera-modal');
        if (pcCameraModal) {
            document.getElementById('pc-camera-cancel')?.click();
            stopEsc();
            return;
        }

        const gameLeaveModal = document.getElementById('game-leave-confirm-modal');
        if (gameLeaveModal && isElementVisible(gameLeaveModal)) {
            document.getElementById('game-leave-stay-btn')?.click();
            stopEsc();
            return;
        }

        // Minimize any open full-screen mini-game instead of closing/leaving
        const visibleGameOverlay = protectedGameOverlayIds.some(id => isElementVisible(document.getElementById(id)));
        if (visibleGameOverlay && typeof window.Orion?.minimizeActiveGame === 'function' && window.Orion?.activeGame && !window.Orion.activeGame.minimized) {
            window.Orion.minimizeActiveGame();
            stopEsc();
            return;
        }

        const confirmModal = document.getElementById('confirm-modal');
        if (confirmModal && isElementVisible(confirmModal)) {
            document.getElementById('confirm-cancel-btn')?.click();
            stopEsc();
            return;
        }

        const protectedSet = new Set(protectedGameOverlayIds);
        const openStandardModals = Array.from(document.querySelectorAll('.modal')).filter(m => {
            if (protectedSet.has(m.id)) return false;
            return m.classList.contains('modal-visible') || isElementVisible(m);
        });

        if (openStandardModals.length > 0) {
            const topModal = openStandardModals[openStandardModals.length - 1];
            if (topModal.id === 'premium-panel-modal') {
                closeSettings();
            } else if (topModal.id === 'orion-create-vc-modal' || topModal.id === 'orion-rename-channel-modal') {
                topModal.style.display = 'none';
            } else {
                closeAnimatedModal(topModal);
            }
            stopEsc();
            return;
        }

        const cdBackdropEsc = document.getElementById('orion-channel-details-backdrop');
        const cdSheetEsc = document.getElementById('orion-channel-details-sheet');
        if ((cdBackdropEsc && cdBackdropEsc.style.display !== 'none' && isElementVisible(cdBackdropEsc)) ||
            (cdSheetEsc && cdSheetEsc.style.display !== 'none' && isElementVisible(cdSheetEsc))) {
            window.closeOrionChannelDetails?.();
            stopEsc();
            return;
        }

        const acctPopover = document.getElementById('orion-account-switcher-popover');
        if (acctPopover && acctPopover.style.display !== 'none' && isElementVisible(acctPopover)) {
            if (window.OrionSavedAccounts?.closeSwitcherPopover) {
                window.OrionSavedAccounts.closeSwitcherPopover();
            } else {
                acctPopover.style.display = 'none';
            }
            stopEsc();
            return;
        }

        // 4. Popovers & Pickers
        if (typeof window.isMiniProfilePopoverOpen === 'function' && window.isMiniProfilePopoverOpen()) {
            window.closeMiniProfilePopover?.();
            stopEsc();
            return;
        }

        const voiceSettingsPop = document.getElementById('voice-settings-popover');
        if (voiceSettingsPop && voiceSettingsPop.style.display !== 'none' && isElementVisible(voiceSettingsPop)) {
            window.closeVoiceSettingsPopover?.();
            stopEsc();
            return;
        }

        const voiceUserPop = document.getElementById('voice-user-popover');
        if (voiceUserPop && voiceUserPop.style.display !== 'none' && isElementVisible(voiceUserPop)) {
            window.closeVoiceUserPopover?.();
            stopEsc();
            return;
        }

        const emojiPicker = document.getElementById('emoji-picker');
        if (emojiPicker && emojiPicker.style.display !== 'none' && isElementVisible(emojiPicker)) {
            if (typeof window.closeEmojiPickerPanel === 'function') window.closeEmojiPickerPanel();
            else {
                emojiPicker.style.display = 'none';
                orionState.activeReactionMessageId = null;
            }
            stopEsc();
            return;
        }

        const plusMenu = document.getElementById('plus-menu');
        if (plusMenu && plusMenu.style.display !== 'none' && !plusMenu.classList.contains('hidden')) {
            if (typeof window.closePlusMenu === 'function') window.closePlusMenu();
            else {
                plusMenu.style.display = 'none';
                plusMenu.classList.add('hidden');
            }
            stopEsc();
            return;
        }

        const attachMenu = document.getElementById('attachment-options-menu');
        if (attachMenu && attachMenu.style.display !== 'none' && !attachMenu.classList.contains('hidden')) {
            attachMenu.style.display = 'none';
            attachMenu.classList.add('hidden');
            stopEsc();
            return;
        }

        const mentionDropdown = document.getElementById('mention-dropdown');
        if (mentionDropdown && mentionDropdown.style.display !== 'none' && isElementVisible(mentionDropdown)) {
            if (typeof window.closeMentionDropdown === 'function') {
                window.closeMentionDropdown();
            } else {
                mentionDropdown.style.display = 'none';
                orionState.isMentionMode = false;
                orionState.mentionStartIndex = -1;
                orionState.mentionQuery = '';
                orionState.mentionMatches = [];
                orionState.mentionActiveIndex = 0;
                orionState.mentionSelectedIndex = 0;
            }
            stopEsc();
            return;
        }

        const countdownPopover = document.getElementById('countdown-picker-popover');
        if (countdownPopover && countdownPopover.style.display !== 'none' && isElementVisible(countdownPopover)) {
            if (typeof window.closeCountdownPickerPopover === 'function') {
                window.closeCountdownPickerPopover();
            } else {
                countdownPopover.style.display = 'none';
            }
            stopEsc();
            return;
        }

        const chatNotifMenu = document.getElementById('chat-notif-menu');
        if (chatNotifMenu && chatNotifMenu.style.display !== 'none' && isElementVisible(chatNotifMenu)) {
            window.closeChatNotifMenu?.();
            stopEsc();
            return;
        }

        const pinsPopover = document.getElementById('orion-pins-popover');
        if (pinsPopover && pinsPopover.style.display !== 'none' && isElementVisible(pinsPopover)) {
            pinsPopover.style.display = 'none';
            stopEsc();
            return;
        }

        const desktopCtxPill = document.getElementById('orion-context-actions-pill');
        const mobileCtxSheet = document.getElementById('orion-mobile-context-sheet');
        if (desktopCtxPill || mobileCtxSheet) {
            window.closeDesktopContextQuickActions?.();
            window.closeTouchMessageActions?.();
            stopEsc();
            return;
        }

        // 5. Active In-Chat Search bar or Reply draft bar
        const chatSearchBar = document.getElementById('chat-search-bar');
        if (chatSearchBar && chatSearchBar.style.display !== 'none' && isElementVisible(chatSearchBar)) {
            window.closeInChatSearch?.();
            stopEsc();
            return;
        }

        const isGameOverlayOpen = protectedGameOverlayIds.some(id => isElementVisible(document.getElementById(id)));
        if (!isGameOverlayOpen) {
            const replyBar = document.getElementById('reply-preview-bar');
            if (replyBar && isElementVisible(replyBar)) {
                exitReplyMode();
                stopEsc();
            }
        }
        return;
    }

    // Auto-focus chat input on typing
    if (!orionState.currentChatId) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key.length !== 1) return;

    const activeEl = document.activeElement;
    if (activeEl && (
        activeEl.tagName === 'INPUT' ||
        activeEl.tagName === 'TEXTAREA' ||
        activeEl.tagName === 'SELECT' ||
        activeEl.tagName === 'VIDEO' ||
        activeEl.tagName === 'IFRAME' ||
        activeEl.isContentEditable
    )) {
        return;
    }

    const isAnyModalOpen = Array.from(document.querySelectorAll('.modal')).some((m) => isElementVisible(m));
    const isAnyOverlayOpen = ['#orion-quick-switcher', '#orion-profile-popover', '#beta-command-palette', '#voice-settings-popover', '#orion-pins-popover', '#chat-notif-menu']
        .some((sel) => {
            const node = document.querySelector(sel);
            return node && (node.classList.contains('is-open') || isElementVisible(node));
        });
    const isAnyGameOverlayOpen = protectedGameOverlayIds.some(id => isElementVisible(document.getElementById(id)));
    const isPcCameraOpen = isElementVisible(document.getElementById('pc-camera-modal'));
    const orionLbOpen = Boolean(document.getElementById('orion-image-lightbox')?.classList.contains('is-open'));
    const viewerModal = document.getElementById('image-viewer-modal');
    const isViewerOpen = Boolean(viewerModal && !viewerModal.classList.contains('hidden') && isElementVisible(viewerModal));
    const fallbackLb = document.getElementById('image-lightbox');
    const isFallbackLbOpen = isElementVisible(fallbackLb);

    if (orionLbOpen || (typeof window.isOrionQuickSwitcherOpen === 'function' && window.isOrionQuickSwitcherOpen()) || (typeof window.isMiniProfilePopoverOpen === 'function' && window.isMiniProfilePopoverOpen())) {
        return;
    }

    if (isViewerOpen || isFallbackLbOpen) {
        if ((e.key === '+' || e.key === '=') && typeof window.stepLightboxZoom === 'function') {
            e.preventDefault();
            window.stepLightboxZoom(1.25);
        } else if (e.key === '-' && typeof window.stepLightboxZoom === 'function') {
            e.preventDefault();
            window.stepLightboxZoom(1 / 1.25);
        } else if (e.key === '0' && typeof window.resetLightboxZoom === 'function') {
            e.preventDefault();
            window.resetLightboxZoom(true);
        }
        return;
    }

    if (isAnyModalOpen || isAnyOverlayOpen || isAnyGameOverlayOpen || isPcCameraOpen) return;

    const input = document.getElementById('message-input');
    if (input && !input.disabled && !input.readOnly && isElementVisible(input)) {
        input.focus({ preventScroll: true });
    }
}, true);

const friendsHeader = document.getElementById('friends-header');

const friendsList = document.getElementById('friends-list');

const chatsHeader = document.getElementById('chats-header');

const chatsList = document.getElementById('chats-list');

const chatsCollapsibleContainer = document.getElementById('conversations-collapsible-container');

if (friendsHeader && friendsList) {
    friendsHeader.onclick = () => {
        friendsHeader.classList.toggle('collapsed');
        friendsList.classList.toggle('collapsed-content');
        // Save state to local storage
        localStorage.setItem('friendsListCollapsed', friendsHeader.classList.contains('collapsed'));
    };
}

if (chatsHeader && chatsList) {
    chatsHeader.onclick = () => {
        const isCollapsed = chatsHeader.classList.toggle('collapsed');
        chatsList.classList.toggle('collapsed-content', isCollapsed);
        if (chatsCollapsibleContainer) {
            chatsCollapsibleContainer.classList.toggle('collapsed-content', isCollapsed);
        }
        // Save state to local storage
        localStorage.setItem('chatsListCollapsed', isCollapsed);
    };
}

document.getElementById('logout-btn').onclick = async () => {
    try {
        if (typeof updateTypingStatus === 'function') updateTypingStatus(false);
        if (window.OrionVoice?.forceDisconnect) {
            await window.OrionVoice.forceDisconnect();
        }
        window.Orion?.cleanupBlockedAndDmState?.();
        window.clearChatCleanups();
        ++orionState.currentChatOpenToken;
        closeAnimatedModal(document.getElementById('profile-modal'));
        window.OrionSavedAccounts?.closeSwitcherPopover?.();
        const uid = auth.currentUser?.uid;
        if (uid) {
            await update(ref(db, `users/${uid}`), { 
                status: 'offline',
                fcmToken: null 
            }).catch(() => {});
        }
        document.body.classList.add('orion-logged-out');
        window.Orion?.native?.ongoingSession?.stopAll?.()?.catch?.(() => {});
        window.Orion?.native?.screenOrientation?.restorePortrait?.();
        await signOut(auth);
        window.location.reload();
    } catch (err) {
        console.error(err);
    }
};

const isNativeAndroidWebView = Boolean(
    window.Capacitor?.isNativePlatform?.() &&
    /Android/i.test(navigator.userAgent || '')
);
let lastVisualViewportHeight = (window.visualViewport ? window.visualViewport.height : window.innerHeight);
let lastAppliedViewportWidth = window.innerWidth;
const STICKY_BOTTOM_THRESHOLD_PX = 180;
let isPinnedToBottom = true;
let _programmaticScrollClearTimer = null;
let _programmaticFollowupSnapTimer = null;

function getChatScrollEl() {
    return document.getElementById('messages-container');
}
window.getChatScrollEl = getChatScrollEl;

function getDistanceFromBottom(el) {
    if (!el) return 0;
    return Math.max(0, el.scrollHeight - el.scrollTop - el.clientHeight);
}

function setPinnedToBottom(pinned) {
    const next = Boolean(pinned);
    isPinnedToBottom = next;
    orionState.isPinnedToBottom = next;
    orionState.userScrolledUp = !next;
    if (typeof window.setOrionIsAtBottom === 'function') window.setOrionIsAtBottom(next);
    else {
        orionState.isAtBottom = next;
        orionState.stickToBottom = next;
        orionState.userPinnedToBottom = next;
    }
    return next;
}

function scrollMessagesToBottom({ force = false, smooth = false } = {}) {
    const el = getChatScrollEl();
    if (!el || !el.isConnected) return false;
    if (!force && !isPinnedToBottom) {
        if (typeof updateJumpToBottomButton === 'function') updateJumpToBottomButton();
        return false;
    }
    if (_programmaticScrollClearTimer) {
        clearTimeout(_programmaticScrollClearTimer);
        _programmaticScrollClearTimer = null;
    }
    if (_programmaticFollowupSnapTimer) {
        clearTimeout(_programmaticFollowupSnapTimer);
        _programmaticFollowupSnapTimer = null;
    }
    orionState.isProgrammaticScroll = true;
    setPinnedToBottom(true);
    orionState.unreadBelowCount = 0;

    if (smooth && typeof el.scrollTo === 'function') {
        el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
        _programmaticScrollClearTimer = setTimeout(() => {
            _programmaticScrollClearTimer = null;
            orionState.isProgrammaticScroll = false;
        }, 380);
    } else {
        el.scrollTop = el.scrollHeight;
        requestAnimationFrame(() => {
            if (el.isConnected && isPinnedToBottom) {
                el.scrollTop = el.scrollHeight;
            }
            _programmaticFollowupSnapTimer = setTimeout(() => {
                _programmaticFollowupSnapTimer = null;
                if (el.isConnected && isPinnedToBottom) {
                    el.scrollTop = el.scrollHeight;
                }
            }, 60);
            _programmaticScrollClearTimer = setTimeout(() => {
                _programmaticScrollClearTimer = null;
                orionState.isProgrammaticScroll = false;
            }, 100);
        });
    }
    if (typeof updateJumpToBottomButton === 'function') updateJumpToBottomButton(true);
    return true;
}

window.getDistanceFromBottom = getDistanceFromBottom;
window.setOrionPinnedToBottom = setPinnedToBottom;
window.scrollMessagesToBottom = scrollMessagesToBottom;

let keyboardResizeSettleTimer = null;

function cancelKeyboardAutoScrollTimers() {
    if (keyboardResizeSettleTimer) {
        clearTimeout(keyboardResizeSettleTimer);
        keyboardResizeSettleTimer = null;
    }
}

function pinMessagesToBottomSingleFrame() {
    if (!orionState.currentChatId || !isPinnedToBottom) return;
    scrollMessagesToBottom({ force: true, smooth: false });
}

function scheduleKeyboardBottomPin() {
    if (!orionState.currentChatId || !isPinnedToBottom) return;
    if (keyboardResizeSettleTimer) clearTimeout(keyboardResizeSettleTimer);
    keyboardResizeSettleTimer = setTimeout(() => {
        keyboardResizeSettleTimer = null;
        if (isPinnedToBottom) {
            pinMessagesToBottomSingleFrame();
        }
    }, 180);
}

// On Android Capacitor with adjustResize, native WebView handles height natively with zero :root CSS var thrashing!
function syncVisualViewport() {
    const vv = window.visualViewport;
    const h = vv ? vv.height : window.innerHeight;
    const w = window.innerWidth;
    const prevH = lastVisualViewportHeight;
    const widthChanged = w !== lastAppliedViewportWidth;
    lastVisualViewportHeight = h;
    lastAppliedViewportWidth = w;

    // Only write --app-height on non-Android mobile (iOS Safari fallback where adjustResize does not exist)
    if (!isNativeAndroidWebView) {
        const isMobile = w <= 768;
        if (isMobile) {
            if (widthChanged || Math.abs(h - prevH) >= 80) {
                document.documentElement.style.setProperty('--app-height', `${Math.round(h)}px`);
            }
        } else if (widthChanged) {
            document.documentElement.style.setProperty('--app-height', '100dvh');
        }
    }

    // Preserve sticky-bottom across BOTH keyboard open and keyboard close
    if (w <= 768 && Math.abs(h - prevH) >= 40 && isPinnedToBottom) {
        scheduleKeyboardBottomPin();
    }
}

window.addEventListener('resize', syncVisualViewport, { passive: true });
window.visualViewport?.addEventListener?.('resize', syncVisualViewport, { passive: true });
try {
    window.Capacitor?.Plugins?.Keyboard?.addListener?.('keyboardDidShow', () => {
        if (isPinnedToBottom) pinMessagesToBottomSingleFrame();
    });
    window.Capacitor?.Plugins?.Keyboard?.addListener?.('keyboardDidHide', () => {
        if (isPinnedToBottom) pinMessagesToBottomSingleFrame();
    });
} catch (_) {}

if (!isNativeAndroidWebView && window.innerWidth <= 768) {
    document.documentElement.style.setProperty('--app-height', `${Math.round(lastVisualViewportHeight)}px`);
}

// =========================================================================
// COORDINATED MOBILE OVERLAY MANAGER, BOTTOM SHEETS & BACK NAVIGATION STACK
// =========================================================================
(function initMobileOverlayCoordinatorAndBackStack() {
    const PROTECTED_GAME_IDS = ['flag-game-lobby-modal', 'flag-game-screen', 'wordle-game-screen', 'doodle-game-screen', 'spy-game-ui', 'orion-uno-modal', 'orion-monopoly-modal'];
    const isElVisible = (el) => {
        if (!el || !el.isConnected) return false;
        const cs = window.getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity || '1') <= 0) return false;
        if (cs.position === 'fixed') {
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0;
        }
        return el.offsetParent !== null;
    };

    function getSheetBackdropEl() {
        let el = document.getElementById('orion-mobile-sheet-backdrop');
        if (!el) {
            el = document.createElement('div');
            el.id = 'orion-mobile-sheet-backdrop';
            el.className = 'orion-mobile-sheet-backdrop';
            el.setAttribute('aria-hidden', 'true');
            document.body.appendChild(el);
        }
        if (!el._orionBound) {
            el._orionBound = true;
            el.addEventListener('click', (e) => {
                e.stopPropagation();
                const fn = el._onDismiss;
                el._onDismiss = null;
                el._activeSheetId = null;
                el.classList.remove('is-open');
                el.style.opacity = '';
                if (typeof fn === 'function') fn();
            });
        }
        return el;
    }

    Orion.showMobileSheetBackdrop = function(sheetId, onDismiss) {
        if (window.innerWidth > 768) return;
        const bd = getSheetBackdropEl();
        bd._activeSheetId = sheetId || null;
        bd._onDismiss = onDismiss || null;
        bd.style.opacity = '';
        bd.classList.add('is-open');
    };

    Orion.hideMobileSheetBackdrop = function(sheetId = null) {
        const bd = document.getElementById('orion-mobile-sheet-backdrop');
        if (!bd) return;
        if (sheetId && bd._activeSheetId && bd._activeSheetId !== sheetId) return;
        bd._activeSheetId = null;
        bd._onDismiss = null;
        bd.style.opacity = '';
        bd.classList.remove('is-open');
    };

    Orion.portalToBodyForMobileSheet = function(el) {
        if (!el || window.innerWidth > 768) return;
        if (!el._orionOrigParent && el.parentNode && el.parentNode !== document.body) {
            el._orionOrigParent = el.parentNode;
            el._orionOrigNext = el.nextSibling;
        }
        if (el.parentNode !== document.body) {
            document.body.appendChild(el);
        }
    };

    Orion.restoreFromBodyMobileSheet = function(el) {
        if (!el) return;
        el.classList.remove('orion-mobile-sheet', 'is-open');
        el.style.transform = '';
        el.style.transition = '';
        if (el._orionOrigParent && el._orionOrigParent.isConnected && el.parentNode === document.body) {
            if (el._orionOrigNext && el._orionOrigNext.parentNode === el._orionOrigParent) {
                el._orionOrigParent.insertBefore(el, el._orionOrigNext);
            } else {
                el._orionOrigParent.appendChild(el);
            }
        }
    };

    Orion.ensureSheetDragHandle = function(sheetEl) {
        if (!sheetEl) return null;
        let handle = sheetEl.querySelector(':scope > .orion-sheet-drag-handle');
        if (!handle) {
            handle = document.createElement('div');
            handle.className = 'orion-sheet-drag-handle';
            handle.setAttribute('aria-hidden', 'true');
            handle.innerHTML = '<span></span>';
            sheetEl.insertBefore(handle, sheetEl.firstChild);
        }
        return handle;
    };

    Orion.attachMobileSheetSwipeDismiss = function(sheetEl, onDismiss, scrollEl = null) {
        if (!sheetEl) return;
        sheetEl._orionSwipeOnDismiss = onDismiss;
        sheetEl._orionSwipeScrollEl = scrollEl || null;
        if (sheetEl._orionSwipeBound) return;
        sheetEl._orionSwipeBound = true;

        let startX = 0;
        let startY = 0;
        let currentOffset = 0;
        let tracking = false;
        let dragging = false;
        let dismissTimer = null;

        const isDragHandleTarget = (target) => Boolean(
            target && target.closest && target.closest(
                '.orion-sheet-drag-handle, .group-info-sticky-top, .orion-modal-header-row, .voice-settings-header, .chat-notif-menu-header, .orion-ctx-sheet-header, .picker-glider-container, .orion-pop-banner'
            )
        );

        sheetEl.addEventListener('touchstart', (e) => {
            if (window.innerWidth > 768 || e.touches.length !== 1) return;
            if (e.target && e.target.closest && e.target.closest('input[type="range"], select, textarea, .uno-hand-scroll')) return;
            if (dismissTimer) {
                clearTimeout(dismissTimer);
                dismissTimer = null;
            }
            const scroller = sheetEl._orionSwipeScrollEl || sheetEl;
            const atTop = !scroller || scroller.scrollTop <= 0;
            if (!isDragHandleTarget(e.target) && !atTop) {
                tracking = false;
                return;
            }
            startX = e.touches[0].clientX;
            startY = e.touches[0].clientY;
            currentOffset = 0;
            tracking = true;
            dragging = false;
        }, { passive: true });

        sheetEl.addEventListener('touchmove', (e) => {
            if (!tracking || e.touches.length !== 1) return;
            const dx = e.touches[0].clientX - startX;
            const dy = e.touches[0].clientY - startY;

            if (!dragging) {
                if (dy < -6 || Math.abs(dx) > Math.abs(dy) * 1.15) {
                    tracking = false;
                    return;
                }
                const scroller = sheetEl._orionSwipeScrollEl || sheetEl;
                const atTop = !scroller || scroller.scrollTop <= 0;
                if (dy > 8 && (isDragHandleTarget(e.target) || atTop)) {
                    dragging = true;
                    sheetEl.style.setProperty('transition', 'none', 'important');
                } else {
                    return;
                }
            }

            currentOffset = Math.max(0, dy);
            sheetEl.style.setProperty('transform', `translate3d(0, ${Math.round(currentOffset)}px, 0)`, 'important');
            const bd = document.getElementById('orion-mobile-sheet-backdrop');
            if (bd && bd.classList.contains('is-open')) {
                const factor = Math.max(0.2, 1 - currentOffset / 280);
                bd.style.opacity = factor.toFixed(2);
            }
        }, { passive: true });

        const endSwipe = () => {
            if (!tracking) return;
            tracking = false;
            if (!dragging) return;
            dragging = false;

            const bd = document.getElementById('orion-mobile-sheet-backdrop');
            if (bd) bd.style.opacity = '';

            sheetEl.style.setProperty('transition', 'transform 0.22s cubic-bezier(0.22, 1, 0.36, 1)', 'important');
            if (currentOffset > 70) {
                sheetEl.style.setProperty('transform', 'translate3d(0, 100%, 0)', 'important');
                const dismissFn = sheetEl._orionSwipeOnDismiss;
                dismissTimer = setTimeout(() => {
                    dismissTimer = null;
                    sheetEl.style.removeProperty('transform');
                    sheetEl.style.removeProperty('transition');
                    if (typeof dismissFn === 'function') dismissFn();
                }, 185);
            } else {
                sheetEl.style.setProperty('transform', 'translate3d(0, 0, 0)', 'important');
                setTimeout(() => {
                    if (!dragging) {
                        sheetEl.style.removeProperty('transform');
                        sheetEl.style.removeProperty('transition');
                    }
                }, 230);
            }
            currentOffset = 0;
        };

        sheetEl.addEventListener('touchend', endSwipe, { passive: true });
        sheetEl.addEventListener('touchcancel', endSwipe, { passive: true });
    };

    Orion.closeAllMobileOverlays = function(exceptId = null) {
        if (exceptId !== 'glass-sidebar' && exceptId !== 'sidebar') {
            if (document.body.classList.contains('sidebar-open') || document.getElementById('glass-sidebar')?.classList.contains('sidebar-open')) {
                closeSidebarDrawer();
            }
        }
        if (exceptId !== 'chat-members-sidebar' && exceptId !== 'members') {
            if (document.body.classList.contains('members-open')) {
                document.body.classList.remove('members-open');
                if (typeof window.positionReplyPreview === 'function') window.positionReplyPreview();
            }
        }
        if (exceptId !== 'emoji-picker') {
            if (typeof window.closeEmojiPickerPanel === 'function') {
                window.closeEmojiPickerPanel();
            } else {
                const ep = document.getElementById('emoji-picker');
                if (ep && ep.style.display !== 'none') {
                    ep.style.display = 'none';
                    Orion.restoreFromBodyMobileSheet(ep);
                }
                orionState.activeReactionMessageId = null;
            }
        }
        if (exceptId !== 'plus-menu') {
            if (typeof window.closePlusMenu === 'function') {
                window.closePlusMenu();
            } else {
                const pm = document.getElementById('plus-menu');
                if (pm) {
                    pm.style.display = 'none';
                    pm.classList.add('hidden');
                    Orion.restoreFromBodyMobileSheet(pm);
                }
            }
        }
        if (exceptId !== 'camera-mode-popover') {
            window.closeCameraModePopover?.();
        }
        if (exceptId !== 'countdown-picker-popover') {
            window.closeCountdownPickerPopover?.();
        }
        if (exceptId !== 'orion-mobile-context-sheet' && exceptId !== 'context-menu') {
            window.closeMobileMessageContextSheet?.();
        }
        if (exceptId !== 'orion-context-actions-pill') {
            window.closeDesktopContextQuickActions?.();
        }
        if (exceptId !== 'orion-profile-popover') {
            if (typeof window.isMiniProfilePopoverOpen === 'function' && window.isMiniProfilePopoverOpen()) {
                window.closeMiniProfilePopover?.();
            }
        }
        if (exceptId !== 'voice-settings-popover') {
            const vsp = document.getElementById('voice-settings-popover');
            if (vsp && vsp.style.display !== 'none') {
                window.closeVoiceSettingsPopover?.();
            }
        }
        if (exceptId !== 'voice-user-popover') {
            const vup = document.getElementById('voice-user-popover');
            if (vup && vup.style.display !== 'none') {
                window.closeVoiceUserPopover?.();
            }
        }
        if (exceptId !== 'chat-notif-menu') {
            const cnm = document.getElementById('chat-notif-menu');
            if (cnm && cnm.style.display !== 'none') {
                window.closeChatNotifMenu?.();
            }
        }
        if (exceptId !== 'orion-pins-popover') {
            const pinsPop = document.getElementById('orion-pins-popover');
            if (pinsPop && pinsPop.style.display !== 'none') pinsPop.style.display = 'none';
        }
        if (exceptId !== 'o2-sidebar-create-popover') {
            const createPop = document.getElementById('o2-sidebar-create-popover');
            if (createPop && createPop.style.display !== 'none') createPop.style.display = 'none';
        }
        if (exceptId !== 'orion-account-switcher-popover') {
            const acctPop = document.getElementById('orion-account-switcher-popover');
            if (acctPop && acctPop.style.display !== 'none') {
                window.OrionSavedAccounts?.closeSwitcherPopover?.();
            }
        }

        const skipModals = new Set([
            ...PROTECTED_GAME_IDS,
            'confirm-modal',
            'game-leave-confirm-modal',
            'pc-camera-modal'
        ]);
        if (exceptId) skipModals.add(exceptId);

        document.querySelectorAll('.modal').forEach((m) => {
            if (!m.id || skipModals.has(m.id)) return;
            if (m.classList.contains('modal-visible') || isElVisible(m)) {
                if (m.id === 'premium-panel-modal') {
                    closeSettings();
                } else if (m.id === 'orion-create-vc-modal' || m.id === 'orion-rename-channel-modal') {
                    m.style.display = 'none';
                } else {
                    closeAnimatedModal(m);
                }
            }
        });

        const muteModal = document.getElementById('mute-modal');
        if (muteModal && exceptId !== 'mute-modal' && isElVisible(muteModal)) {
            if (muteModal.classList.contains('modal')) closeAnimatedModal(muteModal);
            else muteModal.remove();
        }

        const backdropSheets = new Set([
            'plus-menu',
            'emoji-picker',
            'orion-mobile-context-sheet',
            'voice-settings-popover',
            'chat-notif-menu',
            'camera-mode-popover',
            'countdown-picker-popover'
        ]);
        if (!exceptId || !backdropSheets.has(exceptId)) {
            Orion.hideMobileSheetBackdrop();
        }
    };

    let _handlingPopstate = false;
    let _lastBackExitAttemptAt = 0;

    Orion.pushMobileNavState = function(tag = 'layer') {
        if (window.innerWidth > 768 || _handlingPopstate) return;
        try {
            if (!window.history?.pushState) return;
            window.history.pushState({ orionNav: tag, ts: Date.now() }, '');
        } catch (_) {}
    };

    Orion.handleBackNavigation = function() {
        // -1. Block back navigation bypass while biometric lock screen is active
        const lockScreenEl = document.getElementById('orion-lock-screen');
        if (lockScreenEl && lockScreenEl.style.display !== 'none') {
            window.Orion?.native?.deepLinks?.minimizeApp?.();
            return true;
        }
        // -0.7. Stop active TTS Read Aloud on back press
        if (window._orionTtsSpeaking && typeof window.stopOrionTts === 'function') {
            window.stopOrionTts();
            return true;
        }
        // -0.5. Stop active speech-to-text dictation on back press
        if (window._orionDictationActive && typeof window.stopOrionDictation === 'function') {
            window.stopOrionDictation();
            return true;
        }
        // 0. If Watch Together is in fullscreen/landscape, exit fullscreen & restore portrait first
        const wtModalFs = document.getElementById('orion-watch-together-modal');
        if (wtModalFs && wtModalFs.classList.contains('is-video-fullscreen')) {
            const fsBtn = wtModalFs.querySelector('#wt-fullscreen-btn');
            if (fsBtn) fsBtn.click();
            else {
                wtModalFs.classList.remove('is-video-fullscreen', 'wt-fs-mobile-landscape');
                window.Orion?.native?.screenOrientation?.restorePortrait?.();
            }
            return true;
        }
        // 1. Close topmost transient popup/menu
        const orionLb = document.getElementById('orion-image-lightbox');
        const isOrionLbOpen = Boolean(orionLb && orionLb.classList.contains('is-open'));
        const imageViewerModal = document.getElementById('image-viewer-modal');
        const imageLightboxEl = document.getElementById('image-lightbox');
        const isViewerOpen = Boolean(imageViewerModal && !imageViewerModal.classList.contains('hidden'));
        const isFallbackLbOpen = Boolean(imageLightboxEl && isElVisible(imageLightboxEl));
        if (isOrionLbOpen || isViewerOpen || isFallbackLbOpen) {
            if (isOrionLbOpen && typeof window.closeOrionImageLightbox === 'function') {
                window.closeOrionImageLightbox();
            }
            if (typeof window.closeActiveImageViewer === 'function') {
                window.closeActiveImageViewer();
            } else if (imageViewerModal) {
                imageViewerModal.classList.add('hidden');
            }
            window.Orion?.native?.screenOrientation?.restorePortrait?.();
            return true;
        }

        const mobileCtxSheet = document.getElementById('orion-mobile-context-sheet');
        if (mobileCtxSheet && isElVisible(mobileCtxSheet)) {
            window.closeMobileMessageContextSheet?.();
            return true;
        }
        const desktopCtxMenu = document.getElementById('context-menu');
        if (desktopCtxMenu && desktopCtxMenu.style.display !== 'none' && isElVisible(desktopCtxMenu)) {
            if (typeof window.closeMessageContextMenu === 'function') window.closeMessageContextMenu();
            else {
                desktopCtxMenu.style.display = 'none';
                document.body.classList.remove('orion-context-menu-open');
            }
            return true;
        }
        const dmCtxBack = document.getElementById('orion-dm-context-menu');
        if (dmCtxBack && dmCtxBack.style.display !== 'none' && isElVisible(dmCtxBack)) {
            window.Orion?.closeDmContextMenu?.();
            return true;
        }
        const mentionDropdown = document.getElementById('mention-dropdown');
        if ((mentionDropdown && mentionDropdown.style.display !== 'none' && isElVisible(mentionDropdown)) || orionState.isMentionMode) {
            if (typeof hideMentionDropdown === 'function') hideMentionDropdown();
            else if (mentionDropdown) mentionDropdown.style.display = 'none';
            orionState.isMentionMode = false;
            return true;
        }
        const emojiPickerEl = document.getElementById('emoji-picker');
        if (emojiPickerEl && emojiPickerEl.style.display !== 'none' && isElVisible(emojiPickerEl)) {
            if (typeof window.closeEmojiPickerPanel === 'function') window.closeEmojiPickerPanel();
            else emojiPickerEl.style.display = 'none';
            return true;
        }
        const stickerPickerModal = document.getElementById('sticker-picker-modal');
        if (stickerPickerModal && (stickerPickerModal.classList.contains('modal-visible') || isElVisible(stickerPickerModal))) {
            closeAnimatedModal(stickerPickerModal);
            return true;
        }
        const camPopover = document.getElementById('camera-mode-popover');
        if (camPopover && camPopover.style.display !== 'none' && isElVisible(camPopover)) {
            window.closeCameraModePopover?.();
            return true;
        }
        const cdPopover = document.getElementById('countdown-picker-popover');
        if (cdPopover && cdPopover.style.display !== 'none' && isElVisible(cdPopover)) {
            window.closeCountdownPickerPopover?.();
            return true;
        }
        const plusMenuEl = document.getElementById('plus-menu');
        if (plusMenuEl && plusMenuEl.style.display !== 'none' && !plusMenuEl.classList.contains('hidden')) {
            if (typeof window.closePlusMenu === 'function') window.closePlusMenu();
            else {
                plusMenuEl.style.display = 'none';
                plusMenuEl.classList.add('hidden');
            }
            return true;
        }
        const chatNotifMenu = document.getElementById('chat-notif-menu');
        if (chatNotifMenu && chatNotifMenu.style.display !== 'none' && isElVisible(chatNotifMenu)) {
            window.closeChatNotifMenu?.();
            return true;
        }
        const voiceSettingsPop = document.getElementById('voice-settings-popover');
        if (voiceSettingsPop && voiceSettingsPop.style.display !== 'none' && isElVisible(voiceSettingsPop)) {
            window.closeVoiceSettingsPopover?.();
            return true;
        }
        const voiceUserPop = document.getElementById('voice-user-popover');
        if (voiceUserPop && voiceUserPop.style.display !== 'none' && isElVisible(voiceUserPop)) {
            window.closeVoiceUserPopover?.();
            return true;
        }
        if (typeof window.isMiniProfilePopoverOpen === 'function' && window.isMiniProfilePopoverOpen()) {
            window.closeMiniProfilePopover?.();
            return true;
        }
        const profilePop = document.getElementById('orion-profile-popover');
        if (profilePop && isElVisible(profilePop)) {
            profilePop.remove();
            return true;
        }
        const pinsPop = document.getElementById('orion-pins-popover');
        if (pinsPop && pinsPop.style.display !== 'none' && isElVisible(pinsPop)) {
            pinsPop.style.display = 'none';
            return true;
        }
        const acctPop = document.getElementById('orion-account-switcher-popover');
        if (acctPop && acctPop.style.display !== 'none' && isElVisible(acctPop)) {
            window.OrionSavedAccounts?.closeSwitcherPopover?.();
            return true;
        }
        const createPop = document.getElementById('o2-sidebar-create-popover');
        if (createPop && createPop.style.display !== 'none' && isElVisible(createPop)) {
            createPop.style.display = 'none';
            return true;
        }

        // 2. Close topmost modal / side drawer (including Monopoly trade modal, Search, Watch Together, Role Editor, Settings, Leaderboards, Members drawer)
        if (window.OrionMonopoly?.isTradeOpen?.() && window.OrionMonopoly.closeTradeModal()) {
            return true;
        }
        const mpTradeModal = document.querySelector('.mp-trade-modal');
        if (mpTradeModal && isElVisible(mpTradeModal)) {
            const closeBtn = mpTradeModal.querySelector('[data-mp-act="close-trade"], [data-mp-act="decline-trade"], .mp-modal-close');
            if (closeBtn) closeBtn.click();
            else mpTradeModal.remove();
            return true;
        }
        if (typeof window.isOrionQuickSwitcherOpen === 'function' && window.isOrionQuickSwitcherOpen()) {
            window.closeOrionQuickSwitcher?.();
            return true;
        }
        const betaCmdOverlay = document.getElementById('beta-command-palette');
        if (betaCmdOverlay && betaCmdOverlay.style.display === 'flex') {
            betaCmdOverlay.style.display = 'none';
            betaCmdOverlay.setAttribute('aria-hidden', 'true');
            return true;
        }
        const confirmModal = document.getElementById('confirm-modal');
        if (confirmModal && isElVisible(confirmModal)) {
            document.getElementById('confirm-cancel-btn')?.click();
            return true;
        }
        const gameLeaveModal = document.getElementById('game-leave-confirm-modal');
        if (gameLeaveModal && isElVisible(gameLeaveModal)) {
            document.getElementById('game-leave-stay-btn')?.click();
            return true;
        }
        const muteModal = document.getElementById('mute-modal');
        if (muteModal && isElVisible(muteModal)) {
            if (muteModal.classList.contains('modal')) closeAnimatedModal(muteModal);
            else muteModal.remove();
            return true;
        }
        const wtModal = document.getElementById('orion-watch-together-modal');
        if ((wtModal && wtModal.classList.contains('is-open')) || window.OrionWatchTogether?.isOpen?.()) {
            window.OrionWatchTogether?.minimize?.();
            return true;
        }
        const chatSearchBar = document.getElementById('chat-search-bar');
        if (chatSearchBar && chatSearchBar.style.display !== 'none' && isElVisible(chatSearchBar)) {
            window.closeInChatSearch?.();
            return true;
        }

        const protectedSet = new Set(PROTECTED_GAME_IDS);
        const openModals = Array.from(document.querySelectorAll('.modal')).filter(m => {
            if (protectedSet.has(m.id)) return false;
            return m.classList.contains('modal-visible') || isElVisible(m);
        });
        if (openModals.length > 0) {
            const topModal = openModals[openModals.length - 1];
            if (topModal.id === 'premium-panel-modal') closeSettings();
            else if (topModal.id === 'orion-create-vc-modal' || topModal.id === 'orion-rename-channel-modal') topModal.style.display = 'none';
            else closeAnimatedModal(topModal);
            return true;
        }

        const cdBackdropBack = document.getElementById('orion-channel-details-backdrop');
        const cdSheetBack = document.getElementById('orion-channel-details-sheet');
        if ((cdBackdropBack && cdBackdropBack.style.display !== 'none' && isElVisible(cdBackdropBack)) ||
            (cdSheetBack && cdSheetBack.style.display !== 'none' && isElVisible(cdSheetBack))) {
            window.closeOrionChannelDetails?.();
            return true;
        }

        if (document.body.classList.contains('members-open')) {
            document.body.classList.remove('members-open');
            if (typeof window.positionReplyPreview === 'function') window.positionReplyPreview();
            return true;
        }

        // 3. Minimize active full-screen game (never nuking the match)
        const anyGameVisible = PROTECTED_GAME_IDS.some(id => isElVisible(document.getElementById(id)));
        if (anyGameVisible || window.OrionUno?.isOpen?.() || window.OrionMonopoly?.isOpen?.()) {
            const monopolyModal = document.getElementById('orion-monopoly-modal');
            if ((monopolyModal && isElVisible(monopolyModal)) || window.OrionMonopoly?.isOpen?.()) {
                window.OrionMonopoly?.minimize?.();
                return true;
            }
            const unoModal = document.getElementById('orion-uno-modal');
            if ((unoModal && isElVisible(unoModal)) || window.OrionUno?.isOpen?.()) {
                if (typeof window.OrionUno?.minimize === 'function') {
                    window.OrionUno.minimize();
                } else {
                    const minBtn = document.getElementById('uno-minimize-btn');
                    if (minBtn) minBtn.click();
                    else window.OrionUno?.closeOverlay?.();
                }
                return true;
            }
            if (window.Orion?.activeGame && !window.Orion.activeGame.minimized && typeof window.Orion.minimizeActiveGame === 'function') {
                window.Orion.minimizeActiveGame();
                return true;
            }
        }

        // 4. Discord-exact mobile navigation:
        //    - Inside a group/DM with left side panel closed -> open side panel WITHOUT leaving chat!
        //    - Left side panel ALREADY open -> return false so backButton immediately quits the app.
        if (window.innerWidth <= 768) {
            const isSidebarOpen = document.body.classList.contains('sidebar-open') || document.getElementById('glass-sidebar')?.classList.contains('sidebar-open');
            if (isSidebarOpen) {
                return false;
            }
            const isSubView = document.body.classList.contains('o2-view-friends') ||
                document.body.classList.contains('o2-view-customization') ||
                document.body.classList.contains('o2-view-stickers');
            if (isSubView) {
                document.getElementById('o2-rail-chats')?.click();
                openSidebarDrawer();
                return true;
            }
            if (orionState.currentChatId || document.body.classList.contains('chat-open')) {
                openSidebarDrawer();
                return true;
            }
        }

        return false;
    };
    Orion.handleMobileBackNavigation = Orion.handleBackNavigation;

    try {
        if (window.innerWidth <= 768 && !window.history?.state?.orionNav) {
            window.history.replaceState({ orionNav: 'root', ts: Date.now() }, '');
        }
    } catch (_) {}

    if (!window._orionPopstateBackWired) {
        window._orionPopstateBackWired = true;
        window.addEventListener('popstate', () => {
            if (window.innerWidth > 768) return;
            _handlingPopstate = true;
            try {
                const handled = Orion.handleBackNavigation();
                if (handled) {
                    const stillHasLayer = Boolean(
                        orionState.currentChatId ||
                        document.body.classList.contains('chat-open') ||
                        document.body.classList.contains('members-open') ||
                        document.querySelector('.modal.modal-visible') ||
                        window.OrionUno?.isOpen?.() ||
                        window.OrionMonopoly?.isOpen?.()
                    );
                    if (stillHasLayer) {
                        try { window.history.pushState({ orionNav: 'guard', ts: Date.now() }, ''); } catch (_) {}
                    }
                }
            } finally {
                _handlingPopstate = false;
            }
        });
    }

    const wireCapacitorBackButton = () => {
        const capApp = window.Capacitor?.Plugins?.App;
        if (!capApp || typeof capApp.addListener !== 'function' || window._orionCapBackWired) return;
        window._orionCapBackWired = true;
        try {
            capApp.addListener('backButton', () => {
                if (Orion.handleBackNavigation()) {
                    return;
                }
                // 5. Left side panel is already open (or root screen) -> immediately quit app (Discord-exact)
                if (typeof capApp.exitApp === 'function') {
                    capApp.exitApp();
                } else if (typeof capApp.minimizeApp === 'function') {
                    capApp.minimizeApp();
                }
            });
        } catch (err) {
            console.warn('[MobileBack] Capacitor backButton listener error:', err);
        }
    };
    wireCapacitorBackButton();
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', wireCapacitorBackButton, { once: true });
    }
})();

function fetchMyProfile(uid) {
    onValue(ref(db, `users/${uid}`), (snap) => {
        const data = snap.val();
        if (!data) {
            console.warn(`No profile found for UID: ${uid}`);
            _bootProfileHydrated = true;
            maybeFinishBootHydration();
            return;
        }
        window.currentUserData = { ...data, username: getDisplayName(data) };
        window.enforcePremiumEntitlement?.(uid, data);
        window.cacheOrionUserProfile(uid, data);
        if (window.OrionSavedAccounts?.updateProfileMetadata) {
            window.OrionSavedAccounts.updateProfileMetadata(uid, {
                email: auth.currentUser?.email || data.email || '',
                username: getDisplayName(data),
                avatar: data.profilePic || ''
            });
        }

        // Ensure email is in the database record if it's missing (helps others see the correct nickname)
        if (!data.email && auth.currentUser?.email) {
            update(ref(db, `users/${uid}`), { email: auth.currentUser.email.toLowerCase() });
            return; // onValue will trigger again after update
        }

        console.log("Profile Data Sync:", { uid, isAdmin: data.isAdmin, type: data.type });

        // Auto-generate ID for existing users who don't have one yet
        if (!data.friendId) {
            const newId = generateFriendId();
            update(ref(db, `users/${uid}`), { friendId: newId });
            return; // onValue will trigger again after update
        }

        document.getElementById('my-code-display').innerText = data.friendId;
        const myProfileIdLabel = document.getElementById('my-profile-id-label');
        if (myProfileIdLabel) myProfileIdLabel.innerText = data.friendId || '—';

        const name = data.displayName || auth.currentUser.email.split('@')[0];
        document.getElementById('current-user-name').innerText = name;
        const myHeroName = document.getElementById('my-profile-hero-username');
        if (myHeroName) myHeroName.innerText = name;

        // Keep the searchable email in sync after an email change
        if (auth.currentUser.email && data.email && data.email !== auth.currentUser.email) {
            update(ref(db, `users/${auth.currentUser.uid}`), { email: auth.currentUser.email }).catch(() => {});
        }

        // Update Profile Pictures in UI
        const avatarLg = document.querySelector('#my-profile-avatar-btn') || document.querySelector('.avatar-lg');
        const avatarSm = document.querySelector('.avatar-sm');
        if (data.profilePic) {
            const safePfp = window.toDisplayableDriveImageUrl(data.profilePic);
            const imgHtml = `<img src="${escapeHTML(safePfp)}" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)">`;
            if (avatarLg) avatarLg.innerHTML = imgHtml;
            if (avatarSm) avatarSm.innerHTML = imgHtml;
        } else {
            if (avatarLg) avatarLg.innerHTML = window.getOrionSvg('user', 34);
            if (avatarSm) avatarSm.innerHTML = window.getOrionSvg('user', 18);
        }

        // Update self-status in sidebar avatar dot and Profile modal
        const myDot = document.getElementById('my-status-dot');
        const myProfileDot = document.getElementById('my-profile-modal-status-dot');
        const isOnline = data.status === 'online';
        if (myDot) {
            myDot.classList.toggle('online', isOnline);
        }
        if (myProfileDot) {
            myProfileDot.style.background = isOnline ? '#22c55e' : '#4b5563';
            myProfileDot.style.boxShadow = isOnline ? '0 0 8px rgba(34, 197, 94, 0.55)' : 'none';
        }
        if (typeof window.syncMyCustomStatusUi === 'function') {
            window.syncMyCustomStatusUi(data.customStatus);
        }

        // Keep global & Profile Display Name & Bio elements synced
        window.currentUsername = name;
        const profileDisplayNameText = document.getElementById('profile-display-name-text');
        if (profileDisplayNameText) profileDisplayNameText.innerText = name;
        const profileDisplayNameInput = document.getElementById('profile-display-name');
        if (profileDisplayNameInput && document.activeElement !== profileDisplayNameInput) {
            profileDisplayNameInput.value = name;
        }
        const rawBio = (data.bio !== undefined && data.bio !== null) ? data.bio : (data.description || '');
        const profileBioInput = document.getElementById('profile-bio-input');
        const profileBioCounter = document.getElementById('profile-bio-counter');
        if (profileBioInput && document.activeElement !== profileBioInput) {
            profileBioInput.value = String(rawBio).substring(0, 180);
            if (profileBioCounter) profileBioCounter.innerText = `${profileBioInput.value.length} / 180`;
        }

        const myQrImg = document.getElementById('my-qr-code');
        if (myQrImg && data.friendId) {
            try {
                if (typeof window.generateOrionQrDataUrl === 'function') {
                    myQrImg.src = window.generateOrionQrDataUrl(String(data.friendId), { size: 180 });
                }
            } catch (_) {}
        }
        
        window.hasActivePremium = function(uData) {
            if (!uData || typeof uData !== 'object') return false;
            const uIsAdmin = uData.role === 'admin' || uData.isAdmin === true || String(uData.isAdmin).toLowerCase() === 'true';
            if (uIsAdmin) return true;
            const hasFlag = uData.type === 'Premium' || uData.isPremium === true || String(uData.isPremium).toLowerCase() === 'true';
            if (!hasFlag) return false;
            const exp = Number(uData.premiumUntil || 0);
            if (Number.isFinite(exp) && exp > 0 && exp <= Date.now()) return false;
            return true;
        };
        const isAdmin = data.role === 'admin' || data.isAdmin === true || String(data.isAdmin).toLowerCase() === "true";
        const isPremium = window.hasActivePremium(data);
        const displayType = isAdmin ? "Admin" : (data.type || "Basic");
        
        // Update global premium status for the emoji picker and upload permissions
        orionState.isCurrentUserPremium = isPremium;
        document.body.classList.add('orion-beta');
        const popNewGroupLabel = document.getElementById('o2-pop-new-group-label');
        if (popNewGroupLabel) {
            popNewGroupLabel.textContent = isAdmin ? 'New Group / Channel' : 'New Group';
        }

        applyUiPrefs();
        updateInputButtons();
        if (typeof window.syncFileUploadAcceptAttribute === 'function') window.syncFileUploadAcceptAttribute();

        // Manage Promo Banner Visibility
        const pBanner = document.getElementById('premium-promo-banner');
        if (pBanner) {
            if (isPremium) {
                pBanner.style.display = 'none'; // Permanently hide for Premium & Admin
            } else {
                // Show for Basic users if the 5-minute cooldown has expired
                const closedAt = localStorage.getItem('premiumBannerClosedAt');
                if (!closedAt || (Date.now() - parseInt(closedAt)) >= 300000) {
                    pBanner.style.display = 'flex';
                } else {
                    pBanner.style.display = 'none';
                }
            }
        }

        const myTypeEl = document.getElementById('my-user-type');
        if (myTypeEl) {
            myTypeEl.innerText = displayType;
            myTypeEl.classList.toggle('admin', isAdmin);
            myTypeEl.classList.toggle('premium', !isAdmin && isPremium);
        }
        document.getElementById('my-type-info').title = "Basic - free\nPremium - 1€";

        document.getElementById('open-admin-panel-btn').style.display = isAdmin ? 'block' : 'none';
        const o2RailAdminBtn = document.getElementById('o2-rail-admin');
        if (o2RailAdminBtn) {
            o2RailAdminBtn.style.display = (data.role === 'admin' || isAdmin) ? 'inline-flex' : 'none';
        }
        Orion.notifyBetaStatusChange?.();
        if (isAdmin || Orion.isBetaUser?.()) {
            ensureBetaTestsGroup(uid);
        }
        
        const openPremiumBtn = document.getElementById('open-premium-panel-btn');
        if (openPremiumBtn) {
            openPremiumBtn.style.display = 'block';
            if (isPremium) {
                openPremiumBtn.innerText = "Settings";
                openPremiumBtn.style.borderColor = "#ffd700";
            } else {
                openPremiumBtn.innerText = "Settings";
                openPremiumBtn.style.borderColor = "var(--accent)";
            }
        }

        // Monetization & seasonal gating: only apply premium/active seasonal themes; auto-revert expired holiday themes
        const resolvedTheme = (window.Orion?.themes?.resolveEffectiveTheme)
            ? window.Orion.themes.resolveEffectiveTheme(data.theme || 'default', { isPremium, isAdminBeta: isAdmin })
            : ((isPremium || (data.theme === 'christmas' && window.isChristmasSeason())) ? (data.theme || 'default') : 'default');
        applyTheme(resolvedTheme);
        if (typeof window.applyChatWallpaper === 'function') {
            window.applyChatWallpaper(data.wallpaper || localStorage.getItem('orion_wallpaper') || 'default');
        }
        applyCustomBadge(isPremium ? data.customBadge : null);
        const myResolvedPlate = resolveNameplateId(data.nameplate);
        userNameplateCache.set(auth.currentUser.uid, myResolvedPlate);
        const dockBtnEl = document.getElementById('open-profile-modal');
        applyNameplateToElement(dockBtnEl, data.nameplate, isPremium);
        applyNameplateToElement(document.getElementById('my-profile-hero-banner'), data.nameplate, isPremium);
        const iHaveSantaHat = window.userHasSantaHat(auth.currentUser.uid, myResolvedPlate);
        window.syncSantaHatOnAvatarContainer(document.getElementById('my-dock-avatar-wrap'), iHaveSantaHat);
        window.syncSantaHatOnAvatarContainer(document.getElementById('my-profile-avatar-wrap'), iHaveSantaHat);
        if (dockBtnEl) dockBtnEl.classList.toggle('has-santa-hat', iHaveSantaHat);
        window.updateMessageSantaHatsForUser(auth.currentUser.uid);
        _bootProfileHydrated = true;
        maybeFinishBootHydration();
    });
}

function applySavedSidebarStates() {
    const friendsListCollapsed = localStorage.getItem('friendsListCollapsed') === 'true';
    const chatsListCollapsed = localStorage.getItem('chatsListCollapsed') === 'true';
    const chatsCollapsibleContainer = document.getElementById('conversations-collapsible-container');

    if (friendsListCollapsed) {
        friendsHeader?.classList.add('collapsed');
        friendsList?.classList.add('collapsed-content');
    }
    if (chatsListCollapsed) {
        chatsHeader?.classList.add('collapsed');
        chatsList?.classList.add('collapsed-content');
        if (chatsCollapsibleContainer) {
            chatsCollapsibleContainer.classList.add('collapsed-content');
        }
    }
}

window.saveUserDisplayName = async function(rawName, statusEl = null) {
    const uid = auth.currentUser?.uid;
    if (!uid) return false;
    const cleanName = String(rawName || '').trim().substring(0, 15);
    if (!cleanName) {
        if (statusEl) {
            statusEl.innerText = "Name can't be empty.";
            statusEl.style.color = '#ff6b6b';
        }
        showNotification("Display name cannot be empty.", "error");
        return false;
    }
    try {
        await update(ref(db, `users/${uid}`), { username: cleanName, displayName: cleanName });
        window.currentUsername = cleanName;
        if (window.currentUserData) {
            window.currentUserData.username = cleanName;
            window.currentUserData.displayName = cleanName;
        }
        const curName = document.getElementById('current-user-name');
        if (curName) curName.innerText = cleanName;
        const heroName = document.getElementById('my-profile-hero-username');
        if (heroName) heroName.innerText = cleanName;
        const pfInput = document.getElementById('profile-display-name');
        if (pfInput) pfInput.value = cleanName;
        const pfText = document.getElementById('profile-display-name-text');
        if (pfText) pfText.innerText = cleanName;
        const uvInput = document.getElementById('uv-display-name-input');
        if (uvInput) uvInput.value = cleanName;
        if (statusEl) {
            statusEl.innerText = "Saved!";
            statusEl.style.color = '#00ff88';
            setTimeout(() => { if (statusEl.innerText === "Saved!") statusEl.innerText = ""; }, 2500);
        }
        showNotification("Display name updated!", "success");
        return true;
    } catch (err) {
        console.error("Failed to save display name:", err);
        if (statusEl) {
            statusEl.innerText = "Couldn't update name: " + err.message;
            statusEl.style.color = '#ff6b6b';
        }
        showNotification("Couldn't update display name.", "error");
        return false;
    }
};

window.saveMyProfileChanges = async function(rawName, rawBio, statusEl = null) {
    const uid = auth.currentUser?.uid;
    if (!uid) return false;
    const cleanName = String(rawName || '').trim().substring(0, 15);
    const cleanBio = String(rawBio || '').trim().substring(0, 180);
    if (!cleanName) {
        if (statusEl) {
            statusEl.innerText = "Name can't be empty.";
            statusEl.style.color = '#ff6b6b';
        }
        showNotification("Display name cannot be empty.", "error");
        return false;
    }
    try {
        await update(ref(db, `users/${uid}`), {
            username: cleanName,
            displayName: cleanName,
            bio: cleanBio,
            description: cleanBio
        });
        window.currentUsername = cleanName;
        if (window.currentUserData) {
            window.currentUserData.username = cleanName;
            window.currentUserData.displayName = cleanName;
            window.currentUserData.bio = cleanBio;
            window.currentUserData.description = cleanBio;
        }
        const curName = document.getElementById('current-user-name');
        if (curName) curName.innerText = cleanName;
        const heroName = document.getElementById('my-profile-hero-username');
        if (heroName) heroName.innerText = cleanName;
        const pfInput = document.getElementById('profile-display-name');
        if (pfInput) pfInput.value = cleanName;
        const pfBio = document.getElementById('profile-bio-input');
        if (pfBio) pfBio.value = cleanBio;
        const uvInput = document.getElementById('uv-display-name-input');
        if (uvInput) uvInput.value = cleanName;
        const uvBio = document.getElementById('uv-bio-input');
        if (uvBio) uvBio.value = cleanBio;
        if (statusEl) {
            statusEl.innerText = "Profile saved!";
            statusEl.style.color = '#00ff88';
            setTimeout(() => { if (statusEl.innerText === "Profile saved!") statusEl.innerText = ""; }, 2500);
        }
        showNotification("Profile saved!", "success");
        return true;
    } catch (err) {
        console.error("Failed to save profile:", err);
        showNotification("Couldn't save profile.", "error");
        return false;
    }
};

const profileBioInputEl = document.getElementById('profile-bio-input');

const profileBioCounterEl = document.getElementById('profile-bio-counter');

if (profileBioInputEl && profileBioCounterEl) {
    profileBioInputEl.addEventListener('input', () => {
        if (profileBioInputEl.value.length > 180) {
            profileBioInputEl.value = profileBioInputEl.value.substring(0, 180);
        }
        profileBioCounterEl.innerText = `${profileBioInputEl.value.length} / 180`;
    });
}

const saveMyProfileBtn = document.getElementById('save-my-profile-btn');

const profileDisplayNameInputEl = document.getElementById('profile-display-name');

const profileNameMsgEl = document.getElementById('profile-name-msg');

if (saveMyProfileBtn && profileDisplayNameInputEl) {
    saveMyProfileBtn.onclick = () => window.saveMyProfileChanges(profileDisplayNameInputEl.value, profileBioInputEl?.value || '', profileNameMsgEl);
    profileDisplayNameInputEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            window.saveMyProfileChanges(profileDisplayNameInputEl.value, profileBioInputEl?.value || '', profileNameMsgEl);
        }
    });
}

const myProfileCopyIdBtn = document.getElementById('my-profile-copy-id-btn');

if (myProfileCopyIdBtn) {
    myProfileCopyIdBtn.onclick = () => {
        const fid = window.currentUserData?.friendId || document.getElementById('my-profile-id-label')?.innerText;
        if (fid && fid !== '—') {
            copyTextToClipboard(fid).then((ok) => {
                if (ok) showNotification("User ID copied!", "success");
            }).catch(() => {});
        }
    };
}

const myProfileQrBtn = document.getElementById('my-profile-qr-btn');
if (myProfileQrBtn) {
    myProfileQrBtn.onclick = (e) => {
        e.stopPropagation();
        const fid = window.currentUserData?.friendId || document.getElementById('my-profile-id-label')?.innerText;
        if (!fid || fid === '—') {
            showNotification('Friend ID not ready yet.', 'info');
            return;
        }
        const displayName = document.getElementById('current-user-name')?.innerText?.trim() || window.currentUsername || 'My Profile';
        if (typeof window.openOrionQrModal === 'function') {
            window.openOrionQrModal({
                heading: 'My Profile QR',
                title: displayName,
                subtitle: `Friend ID: ${fid}`,
                value: String(fid),
                copyText: String(fid),
                copyLabel: 'Copy ID',
                downloadFilename: `orion-profile-${String(fid).toLowerCase()}.png`,
                avatarPic: window.currentUserData?.profilePic || '',
                avatarIcon: 'user'
            });
        }
    };
}

const profileCustomizeNameplateBtn = document.getElementById('profile-customize-nameplate-btn');

if (profileCustomizeNameplateBtn) {
    profileCustomizeNameplateBtn.onclick = () => {
        closeAnimatedModal(document.getElementById('profile-modal'));
        if (typeof window.openCustomizationHub === 'function') {
            window.openCustomizationHub('nameplates');
        }
    };
}

// Shared Default Avatar Helper (Single source of truth — never render blank purple circles)
window.Orion = window.Orion || {};
window.Orion.ui = window.Orion.ui || {};

window.Orion.ui.isUsableAvatarUrl = function(raw) {
    const s = String(raw || '').trim();
    if (!s || s === 'null' || s === 'undefined' || s === 'none') return false;
    if (/default[-_]?avatar|placeholder/i.test(s)) return false;
    return true;
};

window.Orion.ui.applyAvatarFallback = function(imgEl, size = 34, iconSize = 16) {
    if (!imgEl || !imgEl.parentNode) return;
    const cls = (imgEl.dataset && imgEl.dataset.fallbackClass) || 'orion-default-avatar';
    const wrap = document.createElement('div');
    wrap.className = cls;
    wrap.style.width = `${size}px`;
    wrap.style.height = `${size}px`;
    wrap.setAttribute('aria-hidden', 'true');
    wrap.innerHTML = window.getOrionSvg ? window.getOrionSvg('user', iconSize) : '';
    imgEl.replaceWith(wrap);
};

window.Orion.ui.renderAvatarHtml = function(userOrUrl, opts = {}) {
    const size = Number(opts.size || 34);
    const iconSize = Number(opts.iconSize || Math.max(14, Math.round(size * 0.48)));
    const imgClass = opts.imgClass || 'orion-avatar-img';
    const fallbackClass = opts.fallbackClass || 'orion-default-avatar';
    const alt = opts.alt || '';
    const raw = (userOrUrl && typeof userOrUrl === 'object')
        ? (userOrUrl.profilePic || userOrUrl.photoURL || userOrUrl.avatar || '')
        : String(userOrUrl || '');
    const safeUrl = window.Orion.ui.isUsableAvatarUrl(raw)
        ? (window.toDisplayableDriveImageUrl ? window.toDisplayableDriveImageUrl(raw) : raw)
        : '';
    if (safeUrl) {
        return `<img src="${escapeHTML(safeUrl)}" class="${escapeHTML(imgClass)}" data-fallback-class="${escapeHTML(fallbackClass)}" style="width:${size}px;height:${size}px;object-fit:cover;" loading="lazy" decoding="async" referrerpolicy="no-referrer" alt="${escapeHTML(alt)}" onerror="window.Orion.ui.applyAvatarFallback(this, ${size}, ${iconSize})">`;
    }
    const svg = window.getOrionSvg ? window.getOrionSvg('user', iconSize) : '';
    return `<div class="${escapeHTML(fallbackClass)}" style="width:${size}px;height:${size}px;" aria-hidden="true">${svg}</div>`;
};

async function showUserProfile(targetUid, chatId = null, groupCreatorId = null) {
    closeSidebarDrawer();

    const myUid = auth.currentUser.uid;

    const snap = await get(ref(db, `users/${targetUid}`));

    const userData = snap.val();

    if (!userData) return;
    window.cacheOrionUserProfile(targetUid, userData);

    const viewUserAvatarLg = document.getElementById('view-user-avatar-lg');
    if (window.Orion?.ui?.renderAvatarHtml) {
        viewUserAvatarLg.innerHTML = window.Orion.ui.renderAvatarHtml(userData, {
            size: 76,
            iconSize: 36,
            imgClass: 'uv-avatar-img',
            fallbackClass: 'orion-default-avatar uv-avatar-fallback',
            alt: getDisplayName(userData)
        });
    } else if (userData.profilePic) {
        const safeViewPfp = window.toDisplayableDriveImageUrl(userData.profilePic);
        viewUserAvatarLg.innerHTML = `<img src="${escapeHTML(safeViewPfp)}" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)">`;
    } else {
        viewUserAvatarLg.innerHTML = window.getOrionSvg('user', 36);
    }

    const viewedIsAdmin = userData.isAdmin === true || String(userData.isAdmin).toLowerCase() === "true";
    const viewedRawType = userData.type || "Basic";
    const viewedDisplayType = viewedIsAdmin ? "Admin" : viewedRawType;
    const isTargetPremium = typeof window.hasActivePremium === 'function'
        ? window.hasActivePremium(userData)
        : (viewedIsAdmin || viewedRawType === "Premium");
    const viewTypeElem = document.getElementById('view-user-type');
    if (viewTypeElem) {
        viewTypeElem.innerText = viewedDisplayType;
        viewTypeElem.classList.toggle('admin', viewedIsAdmin);
        viewTypeElem.classList.toggle('premium', !viewedIsAdmin && isTargetPremium);
    }

    const isOnline = userData.status === 'online';
    const uvAvatarWrap = document.getElementById('uv-avatar-wrap');
    if (uvAvatarWrap) uvAvatarWrap.classList.toggle('online', isOnline);
    const uvStatusRow = document.getElementById('view-user-status-row');
    const uvStatusText = document.getElementById('view-user-status-text');
    if (uvStatusRow) uvStatusRow.classList.toggle('online', isOnline);
    if (uvStatusText) uvStatusText.innerText = isOnline ? 'Online' : 'Offline';

    const uvBannerEl = document.querySelector('#user-view-modal .uv-banner');
    const resolvedTargetPlate = resolveNameplateId(userData.nameplate);
    userNameplateCache.set(targetUid, resolvedTargetPlate);
    applyNameplateToElement(uvBannerEl, userData.nameplate, isTargetPremium);
    window.syncSantaHatOnAvatarContainer(uvAvatarWrap, window.userHasSantaHat(targetUid, resolvedTargetPlate));

    const nameElem = document.getElementById('view-user-name');
    const username = getDisplayName(userData);
    const chatInfo = chatId ? (allChatsStore.get(chatId) || (chatId === orionState.currentChatId ? orionState.currentChatData : null)) : null;
    const isGroupChat = !!(chatInfo ? (chatInfo.isGroup || chatInfo.isChannel) : (orionState.currentChatData?.isGroup || orionState.currentChatData?.isChannel));

    let role = '';
    if (chatId && isGroupChat) {
        if (targetUid === groupCreatorId) {
            role = 'Creator';
        } else {
            const targetMemberRole = orionState.currentChatMemberData?.[targetUid]?.role || 'member';
            const groupRole = getGroupRoleInfo(targetMemberRole);
            if (groupRole && groupRole.label && groupRole.label !== 'Member') {
                role = groupRole.label;
            } else if (targetMemberRole && targetMemberRole !== 'member') {
                role = targetMemberRole;
            }
        }
    }

    const roleBadgeEl = document.getElementById('uv-role-badge');
    if (roleBadgeEl) {
        if (role) {
            roleBadgeEl.style.display = 'inline-flex';
            roleBadgeEl.innerText = role.toUpperCase();
        } else {
            roleBadgeEl.style.display = 'none';
        }
    }

    const vipBadgeEl = document.getElementById('uv-vip-badge');
    if (vipBadgeEl) {
        const isUserVipModal = Boolean(
            userData?.vip === true || String(userData?.vip).toLowerCase() === 'true' ||
            userData?.isVip === true || String(userData?.isVip).toLowerCase() === 'true' ||
            String(userData?.role || '').toLowerCase() === 'vip' ||
            String(userData?.type || '').toLowerCase() === 'vip' ||
            (Array.isArray(userData?.badges) && userData.badges.some((b) => String(b).toLowerCase() === 'vip')) ||
            (userData?.badges && typeof userData.badges === 'object' && Boolean(userData.badges.vip)) ||
            (isGroupChat && String(orionState.currentChatMemberData?.[targetUid]?.role || '').toLowerCase() === 'vip') ||
            (isGroupChat && typeof window.Orion?.getMemberRoleObjects === 'function' &&
                window.Orion.getMemberRoleObjects(chatInfo?.groupId || chatId, targetUid).some((r) => {
                    const rid = String(r?.id || '').toLowerCase();
                    const rname = String(r?.name || '').toLowerCase();
                    const rbadge = String(r?.badge || '').toLowerCase();
                    return rid === 'vip' || rname === 'vip' || rname.startsWith('vip ') || rbadge === 'vip';
                }))
        );
        vipBadgeEl.style.display = isUserVipModal ? 'inline-flex' : 'none';
    }

    const uvCopyIdBtn = document.getElementById('uv-copy-id-btn');
    const uvIdLabel = document.getElementById('uv-user-id-label');
    const uvQrBtn = document.getElementById('uv-profile-qr-btn');
    if (uvCopyIdBtn && uvIdLabel) {
        if (userData.friendId) {
            uvCopyIdBtn.style.display = 'inline-flex';
            uvIdLabel.innerText = userData.friendId;
            uvCopyIdBtn.onclick = () => {
                copyTextToClipboard(userData.friendId).then((ok) => {
                    if (ok) showNotification("User ID copied!", "success");
                }).catch(() => {});
            };
            if (uvQrBtn) {
                uvQrBtn.style.display = 'inline-flex';
                uvQrBtn.onclick = (e) => {
                    e.stopPropagation();
                    if (typeof window.openOrionQrModal === 'function') {
                        window.openOrionQrModal({
                            heading: 'Profile QR Code',
                            title: username,
                            subtitle: `Friend ID: ${userData.friendId}`,
                            value: String(userData.friendId),
                            copyText: String(userData.friendId),
                            copyLabel: 'Copy ID',
                            downloadFilename: `orion-profile-${String(userData.friendId).toLowerCase()}.png`,
                            avatarPic: userData.profilePic || '',
                            avatarIcon: 'user'
                        });
                    }
                };
            }
        } else {
            uvCopyIdBtn.style.display = 'none';
            if (uvQrBtn) uvQrBtn.style.display = 'none';
        }
    }

    const isViewingSelf = targetUid === myUid;
    if (isViewingSelf && typeof window.maybeAutoClearExpiredMyCustomStatus === 'function') {
        window.maybeAutoClearExpiredMyCustomStatus(myUid, userData.customStatus);
    }
    const uvCustomStatusPill = document.getElementById('uv-custom-status-pill');
    const uvSetStatusBtn = document.getElementById('uv-set-status-btn');
    const hasActiveCs = typeof window.isOrionCustomStatusActive === 'function' && window.isOrionCustomStatusActive(userData.customStatus);
    if (uvCustomStatusPill) {
        if (!isViewingSelf && hasActiveCs) {
            uvCustomStatusPill.innerHTML = window.formatOrionCustomStatusHtml(userData.customStatus);
            uvCustomStatusPill.style.display = 'inline-flex';
        } else {
            uvCustomStatusPill.innerHTML = '';
            uvCustomStatusPill.style.display = 'none';
        }
    }
    if (uvSetStatusBtn) {
        uvSetStatusBtn.style.display = isViewingSelf ? 'inline-flex' : 'none';
        if (isViewingSelf && typeof window.syncMyCustomStatusUi === 'function') {
            window.syncMyCustomStatusUi(userData.customStatus);
        }
    }
    nameElem.className = 'uv-name';
    nameElem.innerHTML = `<h2 style="margin:0; font-size:20px; font-weight:700;">${escapeHTML(username)}</h2>`;

    const uvOtherBioCard = document.getElementById('uv-other-bio-card');
    const uvBioEl = document.getElementById('view-user-desc');
    const uvSelfEditSection = document.getElementById('uv-self-edit-section');
    const uvSelfCamOverlay = document.getElementById('uv-self-cam-overlay');
    const bioVal = (userData.bio !== undefined && userData.bio !== null) ? userData.bio : (userData.description || '');

    if (isViewingSelf) {
        if (uvOtherBioCard) uvOtherBioCard.style.display = 'none';
        if (uvSelfEditSection) uvSelfEditSection.style.display = 'flex';
        if (uvSelfCamOverlay) uvSelfCamOverlay.style.display = 'flex';
        if (viewUserAvatarLg) {
            viewUserAvatarLg.style.cursor = 'pointer';
            viewUserAvatarLg.title = 'Click to change profile picture';
            viewUserAvatarLg.onclick = () => document.getElementById('profile-pic-input')?.click();
        }
        const uvNameInput = document.getElementById('uv-display-name-input');
        const uvBioInput = document.getElementById('uv-bio-input');
        const uvBioCounter = document.getElementById('uv-bio-counter');
        if (uvNameInput) uvNameInput.value = username.substring(0, 15);
        if (uvBioInput) {
            uvBioInput.value = String(bioVal).substring(0, 180);
            if (uvBioCounter) uvBioCounter.innerText = `${uvBioInput.value.length} / 180`;
            uvBioInput.oninput = () => {
                if (uvBioInput.value.length > 180) uvBioInput.value = uvBioInput.value.substring(0, 180);
                if (uvBioCounter) uvBioCounter.innerText = `${uvBioInput.value.length} / 180`;
            };
        }
        const uvSaveProfileBtn = document.getElementById('uv-save-profile-btn');
        if (uvSaveProfileBtn) {
            uvSaveProfileBtn.onclick = async () => {
                const ok = await window.saveMyProfileChanges(uvNameInput?.value || '', uvBioInput?.value || '');
                if (ok) {
                    const updatedName = (uvNameInput?.value || '').trim().substring(0, 15);
                    if (updatedName) nameElem.innerHTML = `<h2 style="margin:0; font-size:20px; font-weight:700;">${escapeHTML(updatedName)}</h2>`;
                }
            };
        }
        const uvCustomBtn = document.getElementById('uv-customize-nameplate-btn');
        if (uvCustomBtn) {
            uvCustomBtn.onclick = () => {
                closeAnimatedModal(document.getElementById('user-view-modal'));
                if (typeof window.openCustomizationHub === 'function') {
                    window.openCustomizationHub('nameplates');
                }
            };
        }
    } else {
        if (uvSelfEditSection) uvSelfEditSection.style.display = 'none';
        if (uvSelfCamOverlay) uvSelfCamOverlay.style.display = 'none';
        if (viewUserAvatarLg) {
            viewUserAvatarLg.style.cursor = 'default';
            viewUserAvatarLg.title = '';
            viewUserAvatarLg.onclick = null;
        }
        if (uvOtherBioCard) uvOtherBioCard.style.display = 'block';
        if (uvBioEl) {
            const cleanBioText = String(bioVal || '').trim();
            uvBioEl.innerText = cleanBioText || 'No bio yet.';
            uvBioEl.style.opacity = cleanBioText ? '0.9' : '0.45';
        }
    }

    const actions = document.getElementById('user-view-actions');
    actions.innerHTML = '';

    if (targetUid !== myUid) {
        let myData = orionState.currentChatMemberData?.[myUid];
        let targetMemberData = orionState.currentChatMemberData?.[targetUid];
        const groupId = chatInfo?.groupId || (chatId === orionState.currentChatId ? orionState.currentChatData?.groupId : null) || chatId;
        let groupDataForMute = (window.currentActiveGroupData && (orionState.currentChatData?.groupId || orionState.currentChatId) === groupId)
            ? window.currentActiveGroupData
            : null;
        let sysMuteData = null;

        if (chatId && isGroupChat && (!myData || !targetMemberData)) {
            try {
                const mSnap = await get(ref(db, `members/${chatId}`));
                const mVal = mSnap.val() || {};
                if (!myData && mVal[myUid]) myData = mVal[myUid];
                if (!targetMemberData && mVal[targetUid]) targetMemberData = mVal[targetUid];
            } catch (_) {}
        }

        if (chatId && isGroupChat && groupId) {
            try {
                const gSnap = await get(ref(db, `groups/${groupId}`));
                if (gSnap.exists()) {
                    groupDataForMute = gSnap.val();
                }
            } catch (_) {}
        }

        try {
            const sysSnap = await get(ref(db, `systemMutes/${targetUid}`));
            if (sysSnap.exists()) sysMuteData = sysSnap.val();
        } catch (_) {}

        const resolvedCreatorId = groupCreatorId || chatInfo?.creatorId || groupDataForMute?.creatorId || groupDataForMute?.owner || groupDataForMute?.createdBy || null;
        const amICreator = Boolean(resolvedCreatorId && myUid === resolvedCreatorId);
        const amIGlobalAdmin = window.isGlobalAdmin();
        const amIGlobalMod = window.isGlobalModOrAdmin();
        const myGroupRole = myData?.role || groupDataForMute?.roles?.[myUid] || groupDataForMute?.members?.[myUid]?.role || 'member';
        const amIAdmin = myGroupRole === 'admin' || myGroupRole === 'owner' || amIGlobalAdmin;
        const amIMod = myGroupRole === 'mod' || myGroupRole === 'moderator' || amIGlobalMod;
        const targetIsCreator = Boolean(resolvedCreatorId && targetUid === resolvedCreatorId);
        const targetMemberRole = targetMemberData?.role || groupDataForMute?.roles?.[targetUid] || groupDataForMute?.members?.[targetUid]?.role || 'member';
        const targetIsGroupAdmin = targetMemberRole === 'admin' || targetMemberRole === 'owner';
        const isTargetGlobalAdmin = userData.role === 'admin' || viewedIsAdmin;

        // ── Improved Helper: create a row button with the uv- system ──
        const makeActionRow = (label, icon, isDanger, onClick) => {
            const btn = document.createElement('button');
            btn.className = `uv-action-row ${isDanger ? 'danger' : ''}`;
            btn.innerHTML = `<span class="uv-row-icon">${icon}</span><span class="uv-row-label">${label}</span><span class="uv-row-chevron">\u{203A}</span>`;
            btn.onclick = onClick;
            return btn;
        };

        // ── Helper: create a labelled section ──
        const makeSection = (labelText, isDanger = false) => {
            const wrap = document.createElement('div');
            wrap.className = 'uv-section';
            if (labelText) {
                const lbl = document.createElement('span');
                lbl.className = `uv-section-label${isDanger ? ' danger' : ''}`;
                lbl.textContent = labelText;
                wrap.appendChild(lbl);
            }
            actions.appendChild(wrap);
            return wrap;
        };

        // ── 1. MAIN CTA: Send Message ──
        const messageBtn = document.createElement('button');
        messageBtn.className = 'uv-cta';
        messageBtn.innerHTML = `<span class="orion-ui-icon">${window.getOrionSvg('message', 16)}</span><span>Send Message</span>`;
        messageBtn.onclick = () => {
            window.closeOrionChannelDetails?.();
            closeAnimatedModal(document.getElementById('user-view-modal'));
            startChat(myUid, targetUid, getDisplayName(userData));
        };
        actions.appendChild(messageBtn);

        // ── 1.5. Block / Unblock action (unified into single Profile modal) ──
        const isTargetBlockedUv = Boolean(window.Orion?.isUserBlocked?.(targetUid));
        const blockRowWrap = makeSection('');
        blockRowWrap.appendChild(makeActionRow(
            isTargetBlockedUv ? 'Unblock User' : 'Block User',
            window.getOrionSvg?.('ban', 15) || '⊘',
            !isTargetBlockedUv,
            () => {
                closeAnimatedModal(document.getElementById('user-view-modal'));
                if (window.Orion?.isUserBlocked?.(targetUid)) {
                    window.Orion.unblockUser?.(targetUid, getDisplayName(userData));
                } else {
                    window.Orion.blockUser?.(targetUid, getDisplayName(userData));
                }
            }
        ));

        // ── 2. SOCIAL SECTION ──
        const friendSnap = await get(ref(db, `friends/${myUid}/${targetUid}`));
        if (!friendSnap.exists()) {
            const socialSection = makeSection('Relationship');
            socialSection.appendChild(makeActionRow('Add Friend', window.getOrionSvg('userPlus', 16), false, () => {
                addFriend(myUid, targetUid);
                closeAnimatedModal(document.getElementById('user-view-modal'));
            }));
        }

        // ── 3. GROUP MODERATION & ROLES SECTION ──
        if (chatId && isGroupChat && (amICreator || amIAdmin || amIMod) && !targetIsCreator) {
            const modSection = makeSection('Group Roles & Moderation');
            
            // Discord-Style Role Assignment (Creator or Admin) — unified modern roles modal
            if (amICreator || amIAdmin) {
                const targetRole = targetMemberRole || 'member';
                const targetRoleInfo = getGroupRoleInfo(targetRole);
                const roleGroupId = chatInfo?.groupId || chatId;
                modSection.appendChild(makeActionRow(
                    `Manage Roles (${targetRoleInfo.label})`,
                    window.getOrionSvg('tag', 16),
                    false,
                    () => {
                        closeAnimatedModal(document.getElementById('user-view-modal'));
                        if (typeof window.Orion?.openGroupRolesModal === 'function') {
                            window.Orion.openGroupRolesModal(roleGroupId, 'roles');
                        } else {
                            openGroupRoleModal(targetUid, chatId, targetRole, getDisplayName(userData));
                        }
                    }
                ));
            }

            // Group Mute / Unmute (Global admins & Group admins immune; System Mutes locked to Orion Admin)
            const mVal = groupDataForMute?.mutedUsers?.[targetUid];
            const isMutedInGroup = window.isActiveMuteEntry(mVal);
            const hasChatMemberMute = Boolean(targetMemberData && Number(targetMemberData.mutedUntil) > Date.now());
            const isSystemMuteActive = window.isActiveMuteEntry(sysMuteData) ||
                (isMutedInGroup && window.isSystemMuteEntry(mVal)) ||
                (hasChatMemberMute && window.isSystemMuteEntry(targetMemberData));
            const isRegularMuted = (isMutedInGroup && !window.isSystemMuteEntry(mVal)) ||
                (hasChatMemberMute && !window.isSystemMuteEntry(targetMemberData));

            const targetIsProtectedGroupAdmin = window.isGroupAdmin(groupDataForMute, targetUid, {
                creatorId: resolvedCreatorId,
                chatData: chatInfo || orionState.currentChatData,
                memberData: orionState.currentChatMemberData,
                memberRole: targetMemberRole
            });

            if (!isTargetGlobalAdmin && !targetIsProtectedGroupAdmin) {
                const targetUsername = getDisplayName(userData);
                if (isSystemMuteActive) {
                    if (amIGlobalAdmin) {
                        modSection.appendChild(makeActionRow(
                            'Lift System Mute',
                            window.getOrionSvg('volume2', 16),
                            false,
                            async () => {
                                closeAnimatedModal(document.getElementById('user-view-modal'));
                                await window.liftSystemMute(targetUid, groupId, chatId);
                            }
                        ));
                    } else {
                        const sysRow = makeActionRow(
                            'System Muted (Admin Only)',
                            window.getOrionSvg('lock', 16),
                            false,
                            () => {
                                showNotification("System mutes can only be edited or lifted by Orion Admins.", "info");
                            }
                        );
                        sysRow.style.opacity = '0.68';
                        modSection.appendChild(sysRow);
                    }
                } else {
                    modSection.appendChild(makeActionRow(
                        isRegularMuted ? 'Unmute' : 'Mute User',
                        window.getOrionSvg(isRegularMuted ? 'volume2' : 'volumeX', 16),
                        false,
                        async () => {
                            closeAnimatedModal(document.getElementById('user-view-modal'));
                            if (isRegularMuted) {
                                await window.unmuteUser(groupId, targetUid, chatId);
                            } else {
                                window.openMuteModal(groupId, targetUid, targetUsername);
                            }
                        }
                    ));
                }
            }
        }

        // ── 4. DANGER ZONE ──
        const canKickTarget = Boolean(
            chatId &&
            isGroupChat &&
            !targetIsCreator &&
            !isTargetGlobalAdmin &&
            (amICreator || amIAdmin || (amIMod && !targetIsGroupAdmin))
        );
        const hasDanger = friendSnap.exists() || canKickTarget;
        if (hasDanger) {
            const dangerSection = makeSection('Danger Zone', true);
            
        // Remove Friend
        if (friendSnap.exists()) {
            dangerSection.appendChild(makeActionRow('Remove Friend', window.getOrionSvg('userMinus', 16), true, async () => {
                closeAnimatedModal(document.getElementById('user-view-modal'));
                await removeFriend(myUid, targetUid);
            }));
        }

        // Remove from Group
        if (canKickTarget) {
            dangerSection.appendChild(makeActionRow('Kick from Group', window.getOrionSvg('ban', 16), true, async () => {
                closeAnimatedModal(document.getElementById('user-view-modal'));
                const confirmed = await showConfirm("Remove Member", `Are you sure you want to remove ${userData.displayName || "User"} from this group?`);
                if (confirmed) {
                    await removeMemberFromGroup(chatId, targetUid);
                }
            }));
        }
        }
    }

    openAnimatedModal(document.getElementById('user-view-modal'));
}

const myAvatarBtn = document.getElementById('my-profile-avatar-btn') || document.querySelector('.avatar-lg');

if (myAvatarBtn) myAvatarBtn.onclick = () => document.getElementById('profile-pic-input').click();

document.getElementById('profile-pic-input').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (event) => {
        try {
            showNotification("Uploading profile picture...", "info");
            const base64 = await downscaleImageDimensions(event.target.result, 200, 200);
            const avatarFile = dataUrlToFile(base64, `avatar_${auth.currentUser?.uid || Date.now()}.jpg`);
            const uploadedUrl = await uploadMediaToDrive(avatarFile, 'profile_pics');
            const driveUrl = window.toDisplayableDriveImageUrl(uploadedUrl);
            await update(ref(db, `users/${auth.currentUser.uid}`), { profilePic: driveUrl });
            showNotification("Profile picture updated!", "success");
        } catch (err) {
            console.error("Profile picture upload error:", err);
            showNotification("Failed to update profile picture.", "error");
        }
    };
    reader.readAsDataURL(file);
};

let stickersCacheUnsub = null;

let stickerPacksUnsub = null;

let userStickerPacksUnsub = null;

function upgradePendingReactionStickers() {
    document.querySelectorAll('.reaction-sticker-pending[data-sticker-id]').forEach((el) => {
        const sid = el.dataset.stickerId;
        const m = window.stickersCache.get(sid);
        const rawUrl = m?.thumbnailStoragePath || m?.storagePath || m?.url;
        const url = window.toDisplayableDriveImageUrl(rawUrl);
        if (url) {
            const img = document.createElement('img');
            img.className = 'reaction-sticker-img';
            img.src = url;
            img.alt = 'sticker';
            img.loading = 'lazy';
            img.referrerPolicy = 'no-referrer';
            img.setAttribute('referrerpolicy', 'no-referrer');
            img.onerror = () => window.handleDriveImgError(img, rawUrl);
            el.replaceWith(img);
        }
    });
}

function startStickersCacheSync(myUid) {
    try {
        if (!stickerPacksUnsub) {
            stickerPacksUnsub = onValue(ref(db, 'sticker_packs'), (snap) => {
                const val = snap.val() || {};
                window.stickerPacksCache.clear();
                Object.entries(val).forEach(([packId, rawPack]) => {
                    const pack = normalizeStickerPackObj(packId, rawPack);
                    if (!pack) return;
                    window.stickerPacksCache.set(pack.id, pack);
                    Object.values(pack.stickers || {}).forEach(s => {
                        window.stickersCache.set(s.id, {
                            stickerId: s.id,
                            packId: pack.id,
                            url: s.url,
                            thumbUrl: s.thumbUrl || window.toDisplayableDriveImageUrl(s.url, 220),
                            storagePath: s.url,
                            thumbnailStoragePath: s.thumbUrl || window.toDisplayableDriveImageUrl(s.url, 220),
                            fileId: s.fileId,
                            isGif: Boolean(s.isGif),
                            isAnimated: Boolean(s.isAnimated),
                            addedAt: s.addedAt,
                            usageCount: s.usageCount,
                            originalFileName: pack.name
                        });
                    });
                });
                upgradePendingReactionStickers();
                refreshAllOpenStickerViews();
            }, () => {});
        }
        if (myUid) {
            if (userStickerPacksUnsub) { userStickerPacksUnsub(); userStickerPacksUnsub = null; }
            userStickerPacksUnsub = onValue(ref(db, `user_sticker_packs/${myUid}`), (snap) => {
                const val = snap.val() || {};
                window.myStickerPackIds.clear();
                Object.entries(val).forEach(([packId, entry]) => {
                    if (entry) window.myStickerPackIds.add(packId);
                });
                refreshAllOpenStickerViews();
            }, () => {});
        }
        if (stickersCacheUnsub) return;
        stickersCacheUnsub = onValue(ref(db, 'sticker_metadata'), (snap) => {
            const val = snap.val() || {};
            Object.entries(val).forEach(([id, meta]) => {
                if (meta && typeof meta === 'object') {
                    meta.stickerId = meta.stickerId || id;
                    if (!window.stickersCache.has(id)) {
                        window.stickersCache.set(id, meta);
                    }
                }
            });
            upgradePendingReactionStickers();
        }, () => {});
    } catch (_) {}
}

function initApp(myUid) {
    startStickersCacheSync(myUid);

    // Ensure Orion Updates & Bug Reports global channels exist and user is subscribed
    ensureOrionUpdatesChannel(myUid);
    ensureBugReportsChannel(myUid);

    // Ensure mobile view starts on conversations/sidebar list
    document.body.classList.remove('chat-open'); window.Orion?.minimizedGame?.syncHost?.();
    document.body.classList.remove('members-open');
    if (window.innerWidth <= 768 && !orionState.currentChatId) {
        openSidebarDrawer();
    }
    setupCapacitorKeyboardListeners();
    initCapacitorUpdater();

    // Clear previous listeners
    activeChatDataListeners.forEach(offFunc => offFunc());
    activeChatDataListeners.clear();
    activeUnreadListeners.forEach(offFunc => offFunc());
    activeUnreadListeners.clear();
    activeMentionListeners.forEach(offFunc => offFunc());
    activeMentionListeners.clear();
    activeBugReportPreviewListeners.forEach(offFunc => offFunc());
    activeBugReportPreviewListeners.clear();
    activeSavedMessagesPreviewListeners.forEach(offFunc => offFunc());
    activeSavedMessagesPreviewListeners.clear();
    activeFriendsListListeners.forEach(offFunc => offFunc());
    activeFriendsListListeners.clear();
    activeGroupChannelWatchers.forEach(offFunc => offFunc());
    activeGroupChannelWatchers.clear();
    allChatsStore.clear();
    orionState.globalUnreadMap = {};
    window.unreadChatIds.clear();
    localPendingUnreadChatIds.clear();
    pendingViewedMessagesByChat.clear();
    chatLinkUiUpdaters.clear();
    window.updateBrowserTabTitle();

    ensureSavedMessagesChat(myUid);

    applySavedSidebarStates();
    renderSidebarChatSkeleton(document.getElementById('chats-list'));
    loadNotificationSettings();
    if (typeof window.startChatNotificationsListener === 'function') {
        window.startChatNotificationsListener(myUid);
    }
    if (typeof window.startSavedGifsListener === 'function') {
        window.startSavedGifsListener(myUid);
    }
    if (typeof window.startDoubleTapReactionListener === 'function') {
        window.startDoubleTapReactionListener(myUid);
    }
    setupNativeLocalNotifications(myUid).catch(() => {});

    onValue(ref(db, `friend_requests/${myUid}`), (snapshot) => {
        const list = document.getElementById('modal-requests-list');
        const badge = document.getElementById('friend-requests-badge');
        const railBadge = document.getElementById('o2-rail-friends-badge');
        const o2ReqBtn = document.getElementById('o2-friends-requests-btn');
        const o2ReqCount = document.getElementById('o2-friends-requests-count');
        list.innerHTML = '';
        const requests = snapshot.val(); // Re-fetch after potential updates
        if (!requests) {
            badge.style.display = 'none';
            if (railBadge) railBadge.style.display = 'none';
            if (o2ReqBtn) o2ReqBtn.style.display = 'none';
            closeAnimatedModal(document.getElementById('friend-requests-modal'));
            return;
        }
        const count = Object.keys(requests).length;
        badge.innerText = count;
        badge.style.display = (count > 0 && notificationPrefs.unreadBadges) ? 'inline-block' : 'none';
        if (railBadge) {
            railBadge.textContent = String(count);
            railBadge.style.display = count > 0 ? 'inline-block' : 'none';
        }
        if (o2ReqBtn && o2ReqCount) {
            o2ReqCount.textContent = String(count);
            o2ReqBtn.style.display = count > 0 ? 'inline-flex' : 'none';
        }

        Object.entries(requests).forEach(([senderUid, data]) => {
            const div = document.createElement('div');
            div.className = 'friend-request-item';
            div.innerHTML = `
                <div class="request-info">
                    <strong>${escapeHTML(data.fromName)}</strong>
                    <small>Sent a friend request</small>
                </div>
                <div class="request-actions">
                    <button class="accept-btn" title="Accept">\u{2713}</button>
                    <button class="decline-btn" title="Decline">\u{2715}</button>
                </div>
            `;
            div.querySelector('.accept-btn').onclick = () => acceptFriendRequest(myUid, senderUid);
            div.querySelector('.decline-btn').onclick = () => declineFriendRequest(myUid, senderUid);
            list.appendChild(div);
            twemoji.parse(div);
        });
    });

    let didInitChatList = false;
    let initialChatListPending = null;
    const markInitialChatHydrated = (cid) => {
        if (initialChatListPending && initialChatListPending.has(cid)) {
            initialChatListPending.delete(cid);
            if (initialChatListPending.size === 0) {
                clearSidebarChatSkeleton(document.getElementById('chats-list'));
                if (!_bootChatsHydrated) {
                    _bootChatsHydrated = true;
                    maybeFinishBootHydration();
                }
            }
        }
    };

    const ensureGroupChannelsWatcher = (groupId) => {
        if (!groupId || !myUid || activeGroupChannelWatchers.has(groupId)) return;
        const groupQuery = query(ref(db, 'chats'), orderByChild('groupId'), equalTo(groupId));
        const watcherOff = onValue(groupQuery, async (gChatsSnap) => {
            if (auth.currentUser?.uid !== myUid) return;
            try {
                const [gMemSnap, gRoleSnap, allGroupMemSnap] = await Promise.all([
                    get(ref(db, `groups/${groupId}/members/${myUid}`)),
                    get(ref(db, `groups/${groupId}/roles/${myUid}`)),
                    get(ref(db, `groups/${groupId}/members`))
                ]);
                let isGroupMember = gMemSnap.exists();
                if (!isGroupMember) {
                    if (allGroupMemSnap.exists()) {
                        return;
                    }
                    // Legacy fallback if /groups/{groupId}/members wasn't populated yet
                    for (const [cid, cVal] of allChatsStore.entries()) {
                        if (cVal?.groupId === groupId) {
                            isGroupMember = true;
                            break;
                        }
                    }
                    if (!isGroupMember) return;
                }

                const myGroupRole = gRoleSnap.val() || 'member';
                const syncUpdates = {};
                if (!gMemSnap.exists()) {
                    syncUpdates[`/groups/${groupId}/members/${myUid}`] = true;
                }

                const channelChecks = [];
                gChatsSnap.forEach(cSnap => {
                    const cid = cSnap.key;
                    const cData = cSnap.val();
                    if (!cid || !cData) return;
                    if (isBetaChatOrGroup(cid, cData) && !Orion.isBetaUser?.()) return;
                    const existing = allChatsStore.get(cid) || {};
                    allChatsStore.set(cid, { ...existing, id: cid, ...cData });
                    renderChatLink(cid, cData, myUid).catch(console.error);
                    channelChecks.push(
                        Promise.all([
                            get(ref(db, `user_chats/${myUid}/${cid}`)),
                            get(ref(db, `members/${cid}/${myUid}`))
                        ]).then(([ucSnap, memSnap]) => {
                            if (!ucSnap.exists()) {
                                syncUpdates[`/user_chats/${myUid}/${cid}`] = true;
                            }
                            if (!memSnap.exists()) {
                                syncUpdates[`/members/${cid}/${myUid}`] = { role: myGroupRole };
                            }
                        })
                    );
                });

                await Promise.all(channelChecks);
                if (Object.keys(syncUpdates).length > 0) {
                    update(ref(db), syncUpdates).catch(() => {});
                }
                updateCategoryBadges(Array.from(allChatsStore.values()));
            } catch (err) {
                console.warn('[GroupSync] Failed to sync group channels:', err);
            }
        });
        activeGroupChannelWatchers.set(groupId, watcherOff);
    };
    window.ensureGroupChannelsWatcher = ensureGroupChannelsWatcher;

    onValue(ref(db, `user_chats/${myUid}`), (snapshot) => {
        const currentChatIds = new Set();
        const isFirstListEmit = !didInitChatList;
        if (isFirstListEmit) {
            didInitChatList = true;
            initialChatListPending = new Set();
            snapshot.forEach(child => {
                initialChatListPending.add(child.key);
            });
            initialChatListPending.add('channel_orion_updates');
            initialChatListPending.add('channel_bug_reports');
            setTimeout(() => {
                clearSidebarChatSkeleton(document.getElementById('chats-list'));
                if (!_bootChatsHydrated) {
                    _bootChatsHydrated = true;
                    maybeFinishBootHydration();
                }
            }, 700);
        }

        snapshot.forEach(child => {
            const chatId = child.key;
            currentChatIds.add(chatId);

            // Setup listener for chat metadata if it doesn't exist
            if (!activeChatDataListeners.has(chatId)) {
                const chatRef = ref(db, `chats/${chatId}`);
                const chatOff = onValue(chatRef, (csnap) => {
                    const data = csnap.val();
                    if (data) {
                        if (isBetaChatOrGroup(chatId, data) && !Orion.isBetaUser?.()) {
                            document.getElementById(`link-${chatId}`)?.remove();
                            document.getElementById(`group-container-${BETA_TESTS_GROUP_ID}`)?.remove();
                            markInitialChatHydrated(chatId);
                            return;
                        }
                        const existing = allChatsStore.get(chatId) || {};
                        allChatsStore.set(chatId, { ...existing, id: chatId, ...data });
                        renderChatLink(chatId, data, myUid)
                            .catch(console.error)
                            .finally(() => markInitialChatHydrated(chatId));
                        if (data.groupId) {
                            ensureGroupChannelsWatcher(data.groupId);
                        }
                        updateCategoryBadges(Array.from(allChatsStore.values()));
                    } else {
                        markInitialChatHydrated(chatId);
                    }
                });
                activeChatDataListeners.set(chatId, chatOff);
            } else {
                const existingData = allChatsStore.get(chatId);
                if (existingData?.groupId) {
                    ensureGroupChannelsWatcher(existingData.groupId);
                }
                markInitialChatHydrated(chatId);
            }
        });

        // Ensure Orion Updates & Bug Reports system channels are always included
        ['channel_orion_updates', 'channel_bug_reports'].forEach((sysId) => {
            currentChatIds.add(sysId);
            if (!activeChatDataListeners.has(sysId)) {
                const chatRef = ref(db, `chats/${sysId}`);
                const chatOff = onValue(chatRef, (csnap) => {
                    const data = csnap.val();
                    if (data) {
                        const existing = allChatsStore.get(sysId) || {};
                        allChatsStore.set(sysId, { ...existing, id: sysId, ...data });
                        renderChatLink(sysId, data, myUid)
                            .catch(console.error)
                            .finally(() => markInitialChatHydrated(sysId));
                        updateCategoryBadges(Array.from(allChatsStore.values()));
                    } else {
                        markInitialChatHydrated(sysId);
                    }
                });
                activeChatDataListeners.set(sysId, chatOff);
            } else {
                markInitialChatHydrated(sysId);
            }
        });

        // Clean up listeners and elements for chats that no longer exist
        Array.from(activeChatDataListeners.keys()).forEach(chatId => {
            if (!currentChatIds.has(chatId)) {
                // Remove chat data listener
                activeChatDataListeners.get(chatId)();
                activeChatDataListeners.delete(chatId);

                // Also remove the associated unread listener
                if (activeUnreadListeners.has(chatId)) {
                    activeUnreadListeners.get(chatId)();
                    activeUnreadListeners.delete(chatId);
                }

                if (activeMentionListeners.has(chatId)) {
                    activeMentionListeners.get(chatId)();
                    activeMentionListeners.delete(chatId);
                }

                const removedChat = allChatsStore.get(chatId);
                const removedGroupId = removedChat?.groupId || null;

                allChatsStore.delete(chatId);

                // Remove element from DOM
                const divToRemove = document.getElementById(`link-${chatId}`);
                if (divToRemove) {
                    divToRemove.remove();
                }

                if (removedGroupId) {
                    const stillHasGroupChannel = Array.from(allChatsStore.values()).some(c => c?.groupId === removedGroupId);
                    if (!stillHasGroupChannel) {
                        const groupWatcherOff = activeGroupChannelWatchers.get(removedGroupId);
                        if (groupWatcherOff) {
                            groupWatcherOff();
                            activeGroupChannelWatchers.delete(removedGroupId);
                        }
                        const groupWrap = document.getElementById(`group-container-${removedGroupId}`);
                        if (groupWrap) groupWrap.remove();
                    }
                }
            }
        });

        // Trigger badge updates globally when chat list updates
        updateCategoryBadges(Array.from(allChatsStore.values()));
    });

    // Global listener for all unread messages for the user
    onValue(ref(db, `unread/${myUid}`), (uSnap) => {
        orionState.globalUnreadMap = uSnap.val() || {};
        Object.keys(orionState.globalUnreadMap).forEach(cId => {
            if (cId === BUG_REPORTS_CHANNEL_ID) {
                delete orionState.globalUnreadMap[cId];
                window.unreadChatIds.delete(cId);
                remove(ref(db, `unread/${myUid}/${cId}`)).catch(() => {});
                return;
            }
            if (orionState.globalUnreadMap[cId]) {
                if (window.isActivelyReadingChat(cId)) {
                    delete orionState.globalUnreadMap[cId];
                    window.unreadChatIds.delete(cId);
                    remove(ref(db, `unread/${myUid}/${cId}`)).catch(() => {});
                } else {
                    window.unreadChatIds.add(cId);
                }
            }
        });
        allChatsStore.forEach((chat, cId) => {
            const activelyReading = window.isActivelyReadingChat(cId);
            if (activelyReading) {
                chat.isUnread = false;
                window.unreadChatIds.delete(cId);
            } else {
                const isUnreadNow = Boolean(orionState.globalUnreadMap[cId] || localPendingUnreadChatIds.has(cId));
                chat.isUnread = isUnreadNow;
                if (isUnreadNow) {
                    window.unreadChatIds.add(cId);
                } else if (!(Number(chat.mentionCount || 0) > 0)) {
                    window.unreadChatIds.delete(cId);
                }
            }
        });
        Array.from(window.unreadChatIds).forEach(cId => {
            if (!orionState.globalUnreadMap[cId] && !localPendingUnreadChatIds.has(cId) && !(Number(allChatsStore.get(cId)?.mentionCount || 0) > 0)) {
                window.unreadChatIds.delete(cId);
            }
        });
        updateCategoryBadges(Array.from(allChatsStore.values()));
        window.updateBrowserTabTitle();
    });

    onValue(ref(db, `friends/${myUid}`), (snapshot) => {

        const list = document.getElementById('friends-list');

        list.innerHTML = '';

        // Clear existing friend status listeners to avoid leaks
        activeFriendsListListeners.forEach(offFunc => offFunc());
        activeFriendsListListeners.clear();
        if (window.o2FriendsStore) window.o2FriendsStore.clear();

        const data = snapshot.val();

        if (!data) {
            if (typeof window.renderO2FriendsView === 'function') window.renderO2FriendsView();
            return;
        }

        for (const friendUid of Object.keys(data)) {

            const div = document.createElement('div');

            div.className = 'chat-link';
            div.id = `friend-item-${friendUid}`;
            div.onclick = () => showUserProfile(friendUid);

            list.appendChild(div);

            const friendRef = ref(db, `users/${friendUid}`);
            const friendOff = onValue(friendRef, (uSnap) => {
                const user = uSnap.val();
                if (window.o2FriendsStore) {
                    if (user) {
                        window.o2FriendsStore.set(friendUid, user);
                    } else {
                        window.o2FriendsStore.delete(friendUid);
                    }
                    if (typeof window.renderO2FriendsView === 'function') window.renderO2FriendsView();
                }
                const friendItemDiv = document.getElementById(`friend-item-${friendUid}`);
                if (!friendItemDiv) return;

                if (!user) {
                    friendItemDiv.style.display = 'none';
                    return;
                }
                friendItemDiv.style.display = 'flex';

                const displayName = getDisplayName(user);
                const status = user.status || 'offline';
                const safeFriendPic = user.profilePic ? window.toDisplayableDriveImageUrl(user.profilePic) : '';
                const avatarHtml = safeFriendPic 
                    ? `<img src="${escapeHTML(safeFriendPic)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)" class="avatar-sm-img">` 
                    : `<div class="avatar-sm">${window.getOrionSvg('user', 16)}</div>`;

                friendItemDiv.innerHTML = `
                    <div class="profile-brief">
                        <div class="friend-avatar-container">
                            ${avatarHtml}
                            <span class="status-dot ${status === 'online' ? 'online' : ''}"></span>
                        </div>
                        <span>${escapeHTML(displayName)}</span>
                    </div>
                `;
                twemoji.parse(friendItemDiv);
            });
            activeFriendsListListeners.set(friendUid, friendOff);
        }
    });
}

async function addFriend(myUid, friendUid) {
    if (myUid === friendUid) {
        showNotification("You can't add yourself!", "info");
        return;
    }
    try {
        // Check if already friends
        const friendSnap = await get(ref(db, `friends/${myUid}/${friendUid}`));
        if (friendSnap.exists()) {
            showNotification("You are already friends!", "info");
            return;
        }
        // If target already sent you a request, just accept it
        const incomingSnap = await get(ref(db, `friend_requests/${myUid}/${friendUid}`));
        if (incomingSnap.exists()) {
            await acceptFriendRequest(myUid, friendUid);
            showNotification("Friend request accepted!", "success");
            return;
        }
        // Check if request already sent
        const outgoingSnap = await get(ref(db, `friend_requests/${friendUid}/${myUid}`));
        if (outgoingSnap.exists()) {
            showNotification("Friend request already sent!", "info");
            return;
        }

        const mySnap = await get(ref(db, `users/${myUid}`));
        const myName = mySnap.val()?.displayName || "User";
        
        await set(ref(db, `friend_requests/${friendUid}/${myUid}`), {
            fromName: myName,
            timestamp: serverTimestamp()
        });
        showNotification("Friend request sent!", "success");
    } catch (err) {
        console.error(err);
        showNotification(err.message, "error");
    }
}

async function acceptFriendRequest(myUid, senderUid) {
    try {
        const updates = {};
        updates[`/friends/${myUid}/${senderUid}`] = true;
        updates[`/friends/${senderUid}/${myUid}`] = true;
        updates[`/friend_requests/${myUid}/${senderUid}`] = null;
        await update(ref(db), updates);
    } catch (err) {
        console.error("Accept error:", err);
    }
}

async function removeFriend(myUid, friendUid) {
    const confirmed = await showConfirm("Remove Friend", "Are you sure you want to remove this friend?");
    if (!confirmed) return;
    try {
        const updates = {};
        updates[`/friends/${myUid}/${friendUid}`] = null;
        updates[`/friends/${friendUid}/${myUid}`] = null;
        await update(ref(db), updates);
    } catch (err) {
        console.error("Remove friend error:", err);
        showNotification("Failed to remove friend", "error");
    }
}

async function declineFriendRequest(myUid, senderUid) {
    try {
        await remove(ref(db, `friend_requests/${myUid}/${senderUid}`));
    } catch (err) {
        console.error("Decline error:", err);
    }
}

async function sendFriendRequestByCode(rawCode) {
    const code = String(rawCode || '').trim().toUpperCase();
    if (!code) {
        showNotification("Please enter a User ID", "info");
        return false;
    }

    try {
        const q = query(ref(db, 'users'), orderByChild('friendId'), equalTo(code));
        const snap = await get(q);

        if (!snap.exists()) {
            showNotification("User ID not found", "error");
            return false;
        }

        const usersObj = snap.val();
        const targetUid = Object.keys(usersObj)[0];

        if (targetUid === auth.currentUser.uid) {
            showNotification("You can't add yourself!", "info");
            return false;
        }

        await addFriend(auth.currentUser.uid, targetUid);
        return true;
    } catch (err) {
        console.error(err);
        showNotification(err.message, "error");
        return false;
    }
}

document.getElementById('submit-code-btn').onclick = async () => {
    const input = document.getElementById('friend-code-input');
    const ok = await sendFriendRequestByCode(input ? input.value : '');
    if (ok) {
        if (input) input.value = '';
        closeAnimatedModal(document.getElementById('add-friend-modal'));
    }
};

function resolveTextChannelName(chatId, data) {
    if (!data) return 'general';
    const rawName = typeof data.name === 'string' ? data.name.trim() : '';
    if (rawName) return rawName;
    const rawTitle = typeof data.title === 'string' ? data.title.trim() : '';
    const rawGroupTitle = typeof data.groupTitle === 'string' ? data.groupTitle.trim() : '';
    if (rawTitle && (!data.groupId || !rawGroupTitle || rawTitle !== rawGroupTitle)) {
        return rawTitle;
    }
    return data.groupId ? 'general' : (rawTitle || 'Chat');
}

function canManageTextChannel(chatId, data) {
    const myUid = auth.currentUser?.uid;
    if (!myUid) return false;
    if (window.isGlobalAdmin?.() || window.isGlobalModOrAdmin?.()) return true;
    if (data?.creatorId && data.creatorId === myUid) return true;
    const role = (orionState.currentChatId === chatId ? orionState.currentChatMemberData?.[myUid]?.role : null)
        || (data?.groupId && window.currentActiveGroupData?.roles?.[myUid])
        || null;
    return role === 'admin' || role === 'mod' || role === 'moderator';
}

function toggleSidebarCategoryFold(safeGid, categoryName) {
    const sec = document.getElementById(`group-${categoryName}-cat-${safeGid}`);
    if (!sec) return;
    const collapsed = sec.classList.toggle('is-collapsed');
    try {
        localStorage.setItem(`cat_fold_${safeGid}_${categoryName}`, collapsed ? 'true' : 'false');
    } catch (_) {}
}

function openCreateTextChannelModal(groupId, sampleChatId = null) {
    if (!groupId) return;
    orionState._pendingSubchannelGroupId = groupId;
    orionState._pendingSubchannelChatId = sampleChatId || null;
    const modal = document.getElementById('subchannel-modal');
    const input = document.getElementById('subchannel-name-input');
    if (input) {
        input.value = '';
        input.maxLength = 32;
    }
    if (modal) {
        modal.style.display = 'flex';
        setTimeout(() => input?.focus(), 40);
    }
}
window.openCreateTextChannelModal = openCreateTextChannelModal;

function openRenameChannelModal(chatId, currentName = '') {
    if (!chatId) return;
    const chatData = allChatsStore.get(chatId) || {};
    let modal = document.getElementById('orion-rename-channel-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'orion-rename-channel-modal';
        modal.className = 'modal orion-create-vc-modal';
        modal.innerHTML = `
            <div class="glass-card modal-content orion-create-vc-card" role="dialog" aria-modal="true" aria-labelledby="orion-rename-ch-title">
                <div class="orion-create-vc-header">
                    <h3 id="orion-rename-ch-title">Rename Text Channel</h3>
                    <button type="button" class="orion-create-vc-close" aria-label="Close">&times;</button>
                </div>
                <div class="orion-create-vc-body">
                    <label class="orion-vc-field-label" for="orion-rename-ch-input">Channel Name</label>
                    <input type="text" id="orion-rename-ch-input" class="orion-vc-input" maxlength="32" placeholder="e.g. general, announcements, memes" autocomplete="off">
                </div>
                <div class="orion-create-vc-actions">
                    <button type="button" class="glass-btn-secondary" id="orion-rename-ch-cancel">Cancel</button>
                    <button type="button" class="glass-btn-primary" id="orion-rename-ch-save">Save Name</button>
                </div>
            </div>
        `;
        document.body.appendChild(modal);

        const closeRename = () => { modal.style.display = 'none'; };
        const submitRename = async () => {
            const targetChatId = modal.dataset.chatId;
            const inputEl = modal.querySelector('#orion-rename-ch-input');
            const newName = String(inputEl?.value || '').trim().slice(0, 32);
            if (!targetChatId || !newName) {
                showNotification('Channel name cannot be empty.', 'info');
                inputEl?.focus();
                return;
            }
            const saveBtn = modal.querySelector('#orion-rename-ch-save');
            if (saveBtn) saveBtn.disabled = true;
            try {
                const updates = {};
                updates[`/chats/${targetChatId}/name`] = newName;
                updates[`/chats/${targetChatId}/title`] = newName;
                await update(ref(db), updates);

                const existing = allChatsStore.get(targetChatId) || {};
                const nextData = { ...existing, name: newName, title: newName };
                allChatsStore.set(targetChatId, nextData);
                await renderChatLink(targetChatId, nextData, auth.currentUser?.uid);

                if (orionState.currentChatId === targetChatId) {
                    if (orionState.currentChatData) {
                        orionState.currentChatData.name = newName;
                        orionState.currentChatData.title = newName;
                    }
                    const descElem = document.getElementById('chat-description-text');
                    if (descElem) {
                        descElem.innerText = `# ${String(newName || '').replace(/^[#\s]+/, '').trim()}`;
                        descElem.style.display = 'block';
                    }
                }
                closeRename();
                showNotification(`Channel renamed to # ${escapeHTML(newName)}`, 'success');
            } catch (err) {
                console.error('[Channels] Rename failed:', err);
                showNotification('Could not rename channel: ' + (err?.message || 'error'), 'error');
            } finally {
                if (saveBtn) saveBtn.disabled = false;
            }
        };

        modal.querySelector('#orion-rename-ch-save')?.addEventListener('click', submitRename);
        modal.querySelector('#orion-rename-ch-cancel')?.addEventListener('click', closeRename);
        modal.querySelector('.orion-create-vc-close')?.addEventListener('click', closeRename);
        modal.addEventListener('click', (e) => {
            if (e.target === modal) closeRename();
        });
        modal.querySelector('#orion-rename-ch-input')?.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                submitRename();
            } else if (e.key === 'Escape') {
                closeRename();
            }
        });
    }

    modal.dataset.chatId = chatId;
    const inputEl = modal.querySelector('#orion-rename-ch-input');
    const resolved = currentName || resolveTextChannelName(chatId, chatData);
    if (inputEl) inputEl.value = resolved;
    modal.style.display = 'flex';
    setTimeout(() => {
        inputEl?.focus();
        inputEl?.select?.();
    }, 40);
}
window.openRenameChannelModal = openRenameChannelModal;

function buildGroupMonogramData(groupTitle, groupId) {
    const clean = String(groupTitle || 'Group').trim();
    const words = clean.split(/[\s_-]+/).filter(Boolean);
    let initials = '';
    if (words.length >= 2) {
        initials = (words[0][0] || '') + (words[1][0] || '');
    } else if (words.length === 1) {
        initials = words[0].slice(0, 2);
    } else {
        initials = 'GR';
    }
    initials = initials.toUpperCase();
    const seedStr = String(groupId || clean);
    let hash = 0;
    for (let i = 0; i < seedStr.length; i++) {
        hash = ((hash << 5) - hash + seedStr.charCodeAt(i)) | 0;
    }
    const palette = [
        { bg: 'rgba(224, 72, 90, 0.24)', fg: '#ff8da1', border: 'rgba(224, 72, 90, 0.42)' },
        { bg: 'rgba(56, 189, 248, 0.22)', fg: '#7dd3fc', border: 'rgba(56, 189, 248, 0.4)' },
        { bg: 'rgba(167, 139, 250, 0.24)', fg: '#c4b5fd', border: 'rgba(167, 139, 250, 0.42)' },
        { bg: 'rgba(52, 211, 153, 0.22)', fg: '#6ee7b7', border: 'rgba(52, 211, 153, 0.4)' },
        { bg: 'rgba(251, 191, 36, 0.22)', fg: '#fde68a', border: 'rgba(251, 191, 36, 0.4)' },
        { bg: 'rgba(244, 114, 182, 0.22)', fg: '#f9a8d4', border: 'rgba(244, 114, 182, 0.4)' }
    ];
    const tone = palette[Math.abs(hash) % palette.length];
    return { initials, tone };
}

function renderGroupHeaderAvatar(groupContainer, groupId, groupTitle, profilePic) {
    if (!groupContainer) return;
    const gAvatar = groupContainer.querySelector('.group-avatar');
    if (!gAvatar) return;
    if (profilePic) {
        const safeGroupPic = window.toDisplayableDriveImageUrl(profilePic);
        gAvatar.classList.remove('is-monogram');
        gAvatar.style.background = '';
        gAvatar.style.color = '';
        gAvatar.style.borderColor = '';
        gAvatar.innerHTML = `<img src="${escapeHTML(safeGroupPic)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)" style="width:100%; height:100%; object-fit:cover;">`;
        gAvatar.style.display = 'flex';
        if (window.twemoji) twemoji.parse(gAvatar);
        groupProfilePics.set(groupId, safeGroupPic);
        return;
    }
    const { initials, tone } = buildGroupMonogramData(groupTitle, groupId);
    gAvatar.classList.add('is-monogram');
    gAvatar.style.background = tone.bg;
    gAvatar.style.color = tone.fg;
    gAvatar.style.borderColor = tone.border;
    gAvatar.textContent = initials;
    gAvatar.style.display = 'flex';
}

function syncActiveSidebarGroupHighlight(activeElOrGid = null) {
    document.querySelectorAll('.sidebar-group-wrap.is-active-group').forEach((el) => {
        el.classList.remove('is-active-group');
    });
    if (!activeElOrGid) return;
    const target = typeof activeElOrGid === 'string'
        ? document.getElementById(`group-container-${activeElOrGid}`)
        : activeElOrGid;
    if (target) target.classList.add('is-active-group');
}

async function renderChatLink(chatId, data, myUid) {
    if (isBetaChatOrGroup(chatId, data) && !Orion.isBetaUser?.()) {
        document.getElementById(`link-${chatId}`)?.remove();
        document.getElementById(`group-container-${BETA_TESTS_GROUP_ID}`)?.remove();
        return;
    }
    const list = document.getElementById('chats-list');
    clearSidebarChatSkeleton(list);

    let div = document.getElementById(`link-${chatId}`);
    const gid = data.groupId || 'standalone';
    let groupContainer = document.getElementById(`group-container-${gid}`);

    if (!div) {
        div = document.createElement('div');
        div.id = `link-${chatId}`;
    }

    // Store timestamp for sorting
    div.dataset.timestamp = data.timestamp || 0;

    // Determine displayTitle
    const isSavedMessages = isSavedMessagesChatId(chatId);
    const isSubChannel = !isSavedMessages && !!data.groupId;
    let displayTitle = isSavedMessages
        ? 'Saved Messages'
        : (chatId === 'channel_bug_reports'
            ? 'Bugs & Suggestions'
            : (isSubChannel
                ? resolveTextChannelName(chatId, data)
                : (data.title || data.name || (chatId === 'channel_orion_updates' ? 'Orion Updates' : 'Chat'))));
    let chatPic = isSavedMessages ? '' : window.toDisplayableDriveImageUrl(data.profilePic);

    const isDmChat = !isSavedMessages && !(data.isGroup || data.isChannel || data.type === 'channel' || data.groupId || isSystemChannelId(chatId));
    let dmPartnerId = null;
    if (isDmChat) {
        const parts = chatId.split('_');
        const partnerId = parts.length === 2 ? parts.find(id => id !== myUid) : null;
        dmPartnerId = partnerId || null;
        if (partnerId) {
            const partnerSnap = await get(ref(db, `users/${partnerId}`));
            const pData = partnerSnap.val();
            displayTitle = getDisplayName(pData);
            chatPic = window.toDisplayableDriveImageUrl(pData?.profilePic);
        }
    }

    div.dataset.chatId = chatId;
    div.dataset.chatTitle = displayTitle;
    div.dataset.isSaved = isSavedMessages ? '1' : '0';
    if (dmPartnerId) div.dataset.dmPartnerUid = dmPartnerId;
    else delete div.dataset.dmPartnerUid;

    const isPrivateBugReports = chatId === BUG_REPORTS_CHANNEL_ID;
    let privateBugLastMessage = "🔒 Private bugs & suggestions — only you and The Admin can see your messages here.";
    let privateBugTimestamp = 0;
    let savedMessagesLastMessage = "Private notes, links & files — only you can see this";
    let savedMessagesTimestamp = 0;

    // Function to update the UI of a single chat link
    const updateChatLinkUI = (isUnread, mentionCount) => {
        const isChannel = !isSavedMessages && (data.isChannel === true || data.type === 'channel' || data.isSystem === true || isSystemChannelId(chatId));
        const isDm = !isSavedMessages && !isChannel && !data.isGroup && !data.groupId;

        div.className = 'chat-link' + (chatId === orionState.currentChatId ? ' active' : '') + (isSubChannel ? ' sub-channel' : '') + (isSavedMessages ? ' saved-messages-link dm-link' : (isDm ? ' dm-link' : (isChannel ? ' channel-link' : ' group-link')));

        let indicator = '';
        const showUnreadIndicator = !isSavedMessages && (chatId !== orionState.currentChatId || isUnread || mentionCount > 0) && !window.isActivelyReadingChat(chatId);
        if (showUnreadIndicator && notificationPrefs.unreadBadges) {
            if (mentionCount > 0) {
                indicator = `<div class="mention-badge">${mentionCount}</div>`;
            } else if (isUnread) {
                indicator = `<div class="unread-dot"></div>`;
            }
        }

        const iconMarkup = isSavedMessages
            ? window.getOrionSvg('bookmark', 16)
            : (chatId === 'channel_bug_reports'
                ? window.getOrionSvg('bug', 15)
                : (isChannel
                    ? window.getOrionSvg('megaphone', 15)
                    : (data.groupId ? window.getOrionSvg('hash', 15) : (!data.isGroup && !data.groupId ? window.getOrionSvg('user', 15) : ''))));
        let iconHtml = isSavedMessages
            ? `<div class="avatar-sm chat-type-icon orion-saved-avatar" aria-hidden="true">${iconMarkup}</div>`
            : (iconMarkup ? `<span class="chat-type-icon orion-ui-icon">${iconMarkup}</span>` : '');

        // Only show chatPic on the link if it's a DM or a standalone group/channel
        if (chatPic && !isSubChannel && !isSavedMessages) {
            iconHtml = `<div class="avatar-sm chat-type-icon" style="opacity: 1; width: 32px; height: 32px; margin-right: 12px;"><img src="${escapeHTML(chatPic)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)" style="width: 100%; height: 100%; object-fit: cover;"></div>`;
        }

        const savedDraftText = chatId !== orionState.currentChatId ? getChatDraft(chatId) : '';
        const hasDraftPreview = Boolean(savedDraftText && savedDraftText.trim());
        const effectiveTs = isSavedMessages
            ? (savedMessagesTimestamp || 0)
            : (isPrivateBugReports ? (privateBugTimestamp || 0) : data.timestamp);
        if (isPrivateBugReports || isSavedMessages) {
            div.dataset.timestamp = effectiveTs || 0;
        }
        const timePreview = effectiveTs ? formatSmartTimestamp(effectiveTs) : '';

        let snippetHtml = '';
        const dmClearedAt = (isDmChat || isSavedMessages) ? Number(window.Orion?.getDmClearedAt?.(chatId) || 0) : 0;
        const msgTsForClearCheck = Number(effectiveTs || 0);
        const isChatClearedView = Boolean(dmClearedAt > 0 && msgTsForClearCheck <= dmClearedAt);
        if (hasDraftPreview) {
            const singleLineDraft = formatChatPreviewText(savedDraftText).replace(/\s+/g, ' ').trim();
            const truncatedDraft = singleLineDraft.length > 72 ? singleLineDraft.slice(0, 69) + '...' : singleLineDraft;
            snippetHtml = `<small class="chat-draft-preview"><span class="orion-draft-label">Draft:</span> <span class="orion-draft-text">${escapeHTML(truncatedDraft)}</span></small>`;
        } else if (isChatClearedView) {
            snippetHtml = `<small class="orion-chat-cleared-preview" style="opacity:0.45;font-style:italic;">Chat cleared</small>`;
        } else {
            const previewSource = isSavedMessages
                ? savedMessagesLastMessage
                : (isPrivateBugReports ? privateBugLastMessage : (data.last_message || ''));
            snippetHtml = `<small style="opacity:0.5">${escapeHTML(formatChatPreviewText(previewSource))}</small>`;
        }

        const notifPref = (!isSavedMessages && typeof window.getEffectiveChatNotificationPref === 'function')
            ? window.getEffectiveChatNotificationPref(chatId)
            : { mode: 'all', mutedUntil: 0 };
        let notifBadgeHtml = '';
        if (notifPref.mode === 'muted') {
            notifBadgeHtml = `<span class="orion-chat-notif-badge is-muted" title="Notifications muted" aria-label="Muted">${window.getOrionSvg('bellOff', 11)}</span>`;
        } else if (notifPref.mode === 'mentions') {
            notifBadgeHtml = `<span class="orion-chat-notif-badge is-mentions" title="Mentions only" aria-label="Mentions only">@</span>`;
        }
        const isBetaChat = isBetaChatOrGroup(chatId, data);
        const betaBadgeHtml = (!isSubChannel && isBetaChat) ? `<span class="orion-beta-pill">BETA</span>` : '';
        const chGroupId = gid || data?.groupId || chatId;
        const cleanDisplayTitle = (isSubChannel && typeof window.Orion?.cleanChannelName === 'function')
            ? window.Orion.cleanChannelName(displayTitle)
            : (isSubChannel ? String(displayTitle || '').replace(/^[#\s]+/, '').trim() : displayTitle);
        const chSettingsObj = (isSubChannel && chGroupId && typeof window.Orion?.getChannelSettings === 'function')
            ? window.Orion.getChannelSettings(chGroupId, chatId)
            : {};
        const privateLockHtml = (isSubChannel && chSettingsObj?.isPrivate)
            ? `<span class="orion-ch-private-lock" title="Private / Staff-Only Channel">🔒</span>`
            : '';
        const canOpenChSettings = Boolean(
            (isSubChannel || data?.isGroup || data?.isChannel) &&
            chGroupId &&
            (window.Orion?.hasGroupPerm?.(chGroupId, 'manage_channels') ||
             window.Orion?.hasGroupPerm?.(chGroupId, 'manage_slowmode') ||
             canManageTextChannel(chatId, data))
        );
        const settingsGearSvg = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09c-.66 0-1.25.4-1.51 1z"></path></svg>`;
        const settingsBtnHtml = '';

        div.innerHTML = isSubChannel ? `
            ${iconHtml}
            <div class="chat-info">
                <div class="chat-item-top-row">
                    <span class="chat-title-row">${privateLockHtml}<strong>${escapeHTML(cleanDisplayTitle)}</strong>${betaBadgeHtml}${notifBadgeHtml}</span>
                    ${settingsBtnHtml}
                </div>
                <div class="chat-item-bottom-row">
                    ${snippetHtml}
                    ${timePreview ? `<span class="chat-item-time">${timePreview}</span>` : ''}
                </div>
            </div>
            ${indicator}
        ` : `
            ${iconHtml}
            <div class="chat-info">
                <div class="chat-item-top-row">
                    <span class="chat-title-row">${privateLockHtml}<strong>${escapeHTML(cleanDisplayTitle)}</strong>${betaBadgeHtml}${notifBadgeHtml}</span>
                    <span class="chat-item-meta-right">${timePreview ? `<span class="chat-item-time">${timePreview}</span>` : ''}${settingsBtnHtml}</span>
                </div>
                ${snippetHtml}
            </div>
            ${indicator}
        `;
        if (isSubChannel) {
            const triggerChannelSettings = () => {
                if (typeof window.Orion?.openChannelSettingsModal === 'function') {
                    window.Orion.openChannelSettingsModal({
                        groupId: chGroupId,
                        channelId: chatId,
                        isVoice: false,
                        initialName: displayTitle
                    });
                }
            };
            const settingsBtn = div.querySelector('.sidebar-channel-settings-btn');
            if (settingsBtn) {
                settingsBtn.onclick = (e) => {
                    e.stopPropagation();
                    triggerChannelSettings();
                };
            }
            div.ondblclick = (e) => {
                if (!canOpenChSettings) return;
                e.stopPropagation();
                triggerChannelSettings();
            };
            div.oncontextmenu = (e) => {
                if (canOpenChSettings || document.getElementById(`group-container-${gid}`)?.classList.contains('can-manage-group-channels')) {
                    e.preventDefault();
                    e.stopPropagation();
                    triggerChannelSettings();
                }
            };
            // Mobile 450ms press-and-hold (long-press) trigger
            let lpTimer = null;
            let lpStartX = 0;
            let lpStartY = 0;
            let lpFired = false;
            const cancelLp = () => { if (lpTimer) { clearTimeout(lpTimer); lpTimer = null; } };
            div.addEventListener('touchstart', (ev) => {
                if (!canOpenChSettings || !ev.touches || ev.touches.length !== 1) return;
                lpFired = false;
                lpStartX = ev.touches[0].clientX;
                lpStartY = ev.touches[0].clientY;
                cancelLp();
                lpTimer = setTimeout(() => {
                    lpFired = true;
                    try { navigator.vibrate?.(10); } catch (_) {}
                    triggerChannelSettings();
                }, 450);
            }, { passive: true });
            div.addEventListener('touchmove', (ev) => {
                if (!lpTimer || !ev.touches || !ev.touches[0]) return;
                const dx = Math.abs(ev.touches[0].clientX - lpStartX);
                const dy = Math.abs(ev.touches[0].clientY - lpStartY);
                if (dx >= 10 || dy >= 10) cancelLp();
            }, { passive: true });
            div.addEventListener('touchend', () => {
                cancelLp();
                if (lpFired) {
                    div.dataset.suppressNextClick = '1';
                    setTimeout(() => { delete div.dataset.suppressNextClick; }, 350);
                }
            });
            div.addEventListener('touchcancel', cancelLp);
        }
        twemoji.parse(div);
    };

    // Initial render
    chatLinkUiUpdaters.set(chatId, updateChatLinkUI);
    updateChatLinkUI((isPrivateBugReports || isSavedMessages) ? false : Boolean(orionState.globalUnreadMap?.[chatId] || localPendingUnreadChatIds.has(chatId)), 0);

    // Set up real-time listeners for the unread status and mentions of this specific chat
    let localIsUnread = false;
    let localMentionCount = 0;

    // Clean up old listener if it exists
    const existingUnreadOff = activeUnreadListeners.get(chatId);
    if (existingUnreadOff) existingUnreadOff();

    const existingMentionOff = activeMentionListeners.get(chatId);
    if (existingMentionOff) existingMentionOff();

    if (isSavedMessages) {
        const existingSavedOff = activeSavedMessagesPreviewListeners.get(chatId);
        if (existingSavedOff) existingSavedOff();

        const savedPreviewQuery = query(ref(db, `savedMessages/${myUid}`), orderByChild('timestamp'), limitToLast(1));
        const savedPreviewOff = onValue(savedPreviewQuery, (sSnap) => {
            let latestMsg = null;
            sSnap.forEach((child) => {
                latestMsg = child.val();
            });
            if (latestMsg) {
                const rawPreview = latestMsg.text
                    ? formatChatPreviewText(latestMsg.text)
                    : (latestMsg.imageUrl
                        ? '[Photo]'
                        : (latestMsg.videoUrl
                            ? '[Video]'
                            : (latestMsg.fileName ? `[File: ${latestMsg.fileName}]` : (latestMsg.stickerId ? '[Sticker]' : (latestMsg.poll ? '[Poll]' : '[Note]')))));
                savedMessagesLastMessage = rawPreview.length > 100 ? rawPreview.slice(0, 97) + '...' : rawPreview;
                savedMessagesTimestamp = Number(latestMsg.timestamp || latestMsg.createdAt || 0);
            } else {
                savedMessagesLastMessage = "Private notes, links & files — only you can see this";
                savedMessagesTimestamp = 0;
            }
            const existing = allChatsStore.get(chatId) || { id: chatId, ...data };
            existing.last_message = savedMessagesLastMessage;
            existing.timestamp = savedMessagesTimestamp;
            existing.isUnread = false;
            existing.mentionCount = 0;
            allChatsStore.set(chatId, existing);
            updateChatLinkUI(false, 0);
        });
        activeSavedMessagesPreviewListeners.set(chatId, savedPreviewOff);
    } else if (isPrivateBugReports) {
        const existingBugOff = activeBugReportPreviewListeners.get(chatId);
        if (existingBugOff) existingBugOff();

        // Ensure stale shared unread/mention badges from older builds never leak here
        window.unreadChatIds.delete(chatId);
        localPendingUnreadChatIds.delete(chatId);
        delete orionState.globalUnreadMap[chatId];
        remove(ref(db, `unread/${myUid}/${chatId}`)).catch(() => {});
        remove(ref(db, `mentions/${myUid}/${chatId}`)).catch(() => {});

        const bugPreviewQuery = query(ref(db, `bugReports/${myUid}`), orderByChild('timestamp'), limitToLast(1));
        const bugPreviewOff = onValue(bugPreviewQuery, (bSnap) => {
            let latestMsg = null;
            bSnap.forEach((child) => {
                latestMsg = child.val();
            });
            if (latestMsg && latestMsg.sender_id !== 'system') {
                const rawPreview = latestMsg.text
                    ? formatChatPreviewText(latestMsg.text)
                    : (latestMsg.imageUrl ? '[Image]' : (latestMsg.videoUrl ? '[Video]' : '[Attachment]'));
                privateBugLastMessage = rawPreview.length > 100 ? rawPreview.slice(0, 97) + '...' : rawPreview;
                privateBugTimestamp = Number(latestMsg.timestamp || latestMsg.createdAt || 0);
            } else {
                privateBugLastMessage = "🔒 Private bugs & suggestions — only you and The Admin can see your messages here.";
                privateBugTimestamp = latestMsg ? Number(latestMsg.timestamp || latestMsg.createdAt || 0) : 0;
            }
            const existing = allChatsStore.get(chatId) || { id: chatId, ...data };
            existing.last_message = privateBugLastMessage;
            existing.timestamp = privateBugTimestamp;
            existing.isUnread = false;
            existing.mentionCount = 0;
            allChatsStore.set(chatId, existing);
            updateChatLinkUI(false, 0);
            updateCategoryBadges(Array.from(allChatsStore.values()));
        });
        activeBugReportPreviewListeners.set(chatId, bugPreviewOff);
    } else {
        const unreadRef = ref(db, `unread/${myUid}/${chatId}`);
        const mentionsRef = ref(db, `mentions/${myUid}/${chatId}`);

        let isFirstUnreadEmit = true;
        const unreadOff = onValue(unreadRef, (unreadSnap) => {
            const prevIsUnread = localIsUnread;
            localIsUnread = unreadSnap.exists();
            const isInitial = isFirstUnreadEmit;
            isFirstUnreadEmit = false;

            if (localIsUnread && window.isActivelyReadingChat(chatId)) {
                localIsUnread = false;
                localPendingUnreadChatIds.delete(chatId);
                window.unreadChatIds.delete(chatId);
                delete orionState.globalUnreadMap[chatId];
                remove(unreadRef).catch(() => {});
                updateChatLinkUI(false, localMentionCount);
            } else {
                if (localIsUnread) {
                    window.unreadChatIds.add(chatId);
                    orionState.globalUnreadMap[chatId] = true;
                } else {
                    delete orionState.globalUnreadMap[chatId];
                    if (!localPendingUnreadChatIds.has(chatId) && localMentionCount <= 0) {
                        window.unreadChatIds.delete(chatId);
                    }
                }
                const effectiveUnread = Boolean(localIsUnread || localPendingUnreadChatIds.has(chatId));
                updateChatLinkUI(effectiveUnread, localMentionCount);
                if (!isInitial && !prevIsUnread && localIsUnread) {
                    const storedChat = allChatsStore.get(chatId) || data || {};
                    const previewTxt = storedChat.lastMessage || storedChat.last_message || `New message in ${displayTitle}`;
                    if (!(isDmChat && dmPartnerId && window.Orion?.isUserBlocked?.(dmPartnerId))) {
                        maybeDispatchNativeChatNotification({
                            chatId,
                            titleOverride: (data?.isGroup || data?.isChannel || data?.groupId) ? undefined : displayTitle,
                            bodyOverride: previewTxt
                        }).catch(() => {});
                        notifyIncomingMessage({
                            chatId,
                            title: displayTitle,
                            fallbackText: `New message in ${escapeHTML(displayTitle)}`,
                            senderId: isDmChat ? dmPartnerId : null
                        });
                    }
                }
            }

            const existing = allChatsStore.get(chatId) || { id: chatId, ...data };
            existing.isUnread = Boolean(localIsUnread || localPendingUnreadChatIds.has(chatId));
            allChatsStore.set(chatId, existing);
            updateCategoryBadges(Array.from(allChatsStore.values()));
        });
        activeUnreadListeners.set(chatId, unreadOff); // Store the off function

        const mentionOff = onValue(mentionsRef, (mSnap) => {
            const prevMentionCount = localMentionCount;
            localMentionCount = mSnap.val() || 0;
            if (localMentionCount > 0 && window.isActivelyReadingChat(chatId)) {
                localMentionCount = 0;
                remove(mentionsRef).catch(() => {});
                updateChatLinkUI(Boolean(localIsUnread || localPendingUnreadChatIds.has(chatId)), 0);
            } else {
                if (localMentionCount > 0) {
                    window.unreadChatIds.add(chatId);
                } else if (!localIsUnread && !localPendingUnreadChatIds.has(chatId)) {
                    window.unreadChatIds.delete(chatId);
                }
                updateChatLinkUI(Boolean(localIsUnread || localPendingUnreadChatIds.has(chatId)), localMentionCount);
                if (localMentionCount > prevMentionCount && localMentionCount > 0) {
                    const chatPref = typeof window.getEffectiveChatNotificationPref === 'function'
                        ? window.getEffectiveChatNotificationPref(chatId)
                        : { mode: 'all' };
                    if (chatPref.mode === 'mentions') {
                        notifyIncomingMessage({
                            chatId,
                            title: displayTitle,
                            isMention: true,
                            fallbackText: `You were mentioned in ${escapeHTML(displayTitle)}`
                        });
                    }
                }
            }

            const existing = allChatsStore.get(chatId) || { id: chatId, ...data };
            existing.mentionCount = localMentionCount;
            allChatsStore.set(chatId, existing);
            updateCategoryBadges(Array.from(allChatsStore.values()));
        });
        activeMentionListeners.set(chatId, mentionOff);
    }

    div.onclick = () => {
        if (div.dataset.suppressNextClick === '1') {
            delete div.dataset.suppressNextClick;
            return;
        }
        openChat(chatId, displayTitle);
    };

    // --- Unified Grouping Logic ---
    if (data.groupId) {
        const safeGid = String(gid).replace(/[^a-zA-Z0-9_-]/g, '_');
        if (!groupContainer) {
            groupContainer = document.createElement('div');
            groupContainer.id = `group-container-${gid}`;
            groupContainer.dataset.groupId = data.groupId;

            // Load collapsed state from storage
            const isCollapsed = localStorage.getItem(`group_fold_${gid}`) === 'true';
            groupContainer.className = 'sidebar-group-wrap' + (isCollapsed ? ' collapsed' : '');

            const textFolded = localStorage.getItem(`cat_fold_${safeGid}_text`) === 'true';
            const voiceFolded = localStorage.getItem(`cat_fold_${safeGid}_voice`) === 'true';

            const isBetaGroupHeader = gid === BETA_TESTS_GROUP_ID || data.isBetaGroup === true;
            groupContainer.innerHTML = `
                <div class="group-header" onclick="toggleGroupFold('${gid}')">
                    <div class="avatar-sm group-avatar" style="width: 28px; height: 28px; margin-right: 0; flex-shrink: 0;"></div>
                    <span class="group-title-text">${escapeHTML(data.groupTitle || "Group")}</span>${isBetaGroupHeader ? '<span class="orion-beta-pill">BETA</span>' : ''}
                    <span class="group-chevron">\u{25BE}</span>
                </div>
                <div class="group-chats-list" id="group-list-${gid}">
                    <div class="sidebar-category-section${textFolded ? ' is-collapsed' : ''}" data-category="text" id="group-text-cat-${safeGid}">
                        <div class="sidebar-category-header" role="button" tabindex="0">
                            <span class="cat-chevron">\u{25BE}</span>
                            <span class="cat-label">TEXT CHANNELS</span>
                            <button type="button" class="cat-add-btn cat-add-text-btn" title="Create Text Channel" aria-label="Create Text Channel">+</button>
                        </div>
                        <div class="sidebar-category-items" id="group-text-list-${safeGid}"></div>
                    </div>
                    <div class="sidebar-category-section${voiceFolded ? ' is-collapsed' : ''}" data-category="voice" id="group-voice-cat-${safeGid}" style="display:none;">
                        <div class="sidebar-category-header" role="button" tabindex="0">
                            <span class="cat-chevron">\u{25BE}</span>
                            <span class="cat-label">VOICE CHANNELS</span>
                            <button type="button" class="cat-add-btn cat-add-voice-btn" title="Create Voice Channel" aria-label="Create Voice Channel">+</button>
                        </div>
                        <div class="sidebar-category-items" id="group-voice-list-${safeGid}"></div>
                    </div>
                </div>
            `;

            const textCatHeader = groupContainer.querySelector(`#group-text-cat-${safeGid} .sidebar-category-header`);
            if (textCatHeader) {
                textCatHeader.onclick = (e) => {
                    if (e.target.closest('.cat-add-btn')) return;
                    toggleSidebarCategoryFold(safeGid, 'text');
                };
            }
            const voiceCatHeader = groupContainer.querySelector(`#group-voice-cat-${safeGid} .sidebar-category-header`);
            if (voiceCatHeader) {
                voiceCatHeader.onclick = (e) => {
                    if (e.target.closest('.cat-add-btn')) return;
                    toggleSidebarCategoryFold(safeGid, 'voice');
                };
            }
            const addTextBtn = groupContainer.querySelector('.cat-add-text-btn');
            if (addTextBtn) {
                addTextBtn.onclick = (e) => {
                    e.stopPropagation();
                    openCreateTextChannelModal(data.groupId, chatId);
                };
            }

            list.appendChild(groupContainer);
        } else {
            const titleText = groupContainer.querySelector('.group-title-text');
            if (titleText) titleText.innerText = data.groupTitle || "Group";
        }

        if (canManageTextChannel(chatId, data)) {
            groupContainer.classList.add('can-manage-group-channels');
        } else if (myUid && !groupContainer.dataset.roleChecked) {
            groupContainer.dataset.roleChecked = '1';
            get(ref(db, `groups/${data.groupId}/roles/${myUid}`)).then((rSnap) => {
                const role = rSnap.val();
                if (role === 'admin' || role === 'mod' || role === 'moderator' || window.isGlobalAdmin?.()) {
                    groupContainer.classList.add('can-manage-group-channels');
                }
            }).catch(() => {});
        }

        // Apply custom pic or deterministic monogram to the uniform 28x28 Group Header badge
        renderGroupHeaderAvatar(groupContainer, data.groupId, data.groupTitle || 'Group', data.profilePic || groupProfilePics.get(data.groupId) || '');
        const targetTextList = document.getElementById(`group-text-list-${safeGid}`) || document.getElementById(`group-list-${gid}`);
        if (targetTextList && div.parentNode !== targetTextList) {
            targetTextList.appendChild(div);
        }
        if (chatId === orionState.currentChatId) {
            syncActiveSidebarGroupHighlight(groupContainer);
        }
        window.OrionVoice?.mountGroupVoiceSidebar?.(groupContainer, data.groupId, data);
    } else {
        if (div.parentNode !== list) {
            list.appendChild(div);
        }
    }

    // Sorting Logic
    const chatLinks = Array.from(list.children);
    const firstPositions = new Map();
    chatLinks.forEach(link => firstPositions.set(link.id, link.getBoundingClientRect().top));

    // Sort Saved Messages pinned at top, then standalone chats and groups by latest activity
    chatLinks.sort((a, b) => {
        const aSaved = a.id === `link-${SAVED_MESSAGES_CHAT_ID}`;
        const bSaved = b.id === `link-${SAVED_MESSAGES_CHAT_ID}`;
        if (aSaved !== bSaved) return aSaved ? -1 : 1;
        const getTs = (el) => {
            if (el.classList.contains('sidebar-group-wrap')) {
                const sub = Array.from(el.querySelectorAll('.chat-link'));
                return sub.length ? Math.max(...sub.map(c => Number(c.dataset.timestamp || 0))) : 0;
            }
            return Number(el.dataset.timestamp || 0);
        };
        return getTs(b) - getTs(a);
    });

    chatLinks.forEach(link => list.appendChild(link));

    chatLinks.forEach(link => {
        const firstTop = firstPositions.get(link.id);
        if (firstTop === undefined) return; // Skip brand-new elements

        const lastTop = link.getBoundingClientRect().top;
        const delta = firstTop - lastTop;

        if (delta !== 0) {
            // Invert: Jump back to the old position immediately without transition
            link.style.transition = 'none';
            link.style.transform = `translateY(${delta}px)`;
            
            // Force a reflow to ensure the 'Invert' state is applied before playing
            link.offsetHeight; 
            
            // Play: Smoothly transition back to the new natural position (translateY 0)
            link.style.transition = 'transform 0.5s cubic-bezier(0.2, 0.8, 0.2, 1)';
            link.style.transform = 'translateY(0)';
            
            // Cleanup inline styles after the animation finishes
            setTimeout(() => {
                if (link) {
                    link.style.transition = '';
                    link.style.transform = '';
                }
            }, 500);
        }
    });
}

function setupGlider() {
    const tabs = document.querySelectorAll('.glider-tab');
    const thumb = document.querySelector('.glider-thumb');
    const list = document.getElementById('chats-list');
    clearSidebarChatSkeleton(list);
    if (!thumb || !list) return;

    tabs.forEach((tab, index) => {
        tab.onclick = () => {
            tabs.forEach(t => t.classList.remove('active'));
            tab.classList.add('active');
            thumb.style.transform = `translateX(calc(${index * 100}% + ${index * 4}px))`;
            
            const filter = tab.dataset.filter;
            // only swap the filter-* class (don't wipe 'collapsed-content')
            Array.from(list.classList).filter(c => c.startsWith('filter-')).forEach(c => list.classList.remove(c));
            if (filter !== 'all') list.classList.add(`filter-${filter}`);
        };
    });
}

setupGlider();

updateCategoryBadges();

window.toggleGroupFold = (gid) => {
    const container = document.getElementById(`group-container-${gid}`);
    if (!container) return;

    const isNowCollapsed = container.classList.toggle('collapsed');
    localStorage.setItem(`group_fold_${gid}`, isNowCollapsed);
    
    // If we folded the group containing the active chat, don't do anything special,
    // but visually it's clear the user is focusing elsewhere.
};

function startChat(me, them, name) {

    const chatId =
        me < them
            ? `${me}_${them}`
            : `${them}_${me}`;

    const updates = {};

    updates[`/chats/${chatId}/title`] = name;

    updates[`/user_chats/${me}/${chatId}`] = true;
    updates[`/user_chats/${them}/${chatId}`] = true;

    updates[`/members/${chatId}/${me}`] = true;
    updates[`/members/${chatId}/${them}`] = true;

    update(ref(db), updates)
        .then(() => openChat(chatId, name))
        .catch(err => {
            console.error("Start chat error:", err);
            showNotification("Failed to start chat", "error");
        });
}

async function openChat(chatId, title) {
    if (window._orionDictationActive && typeof window.stopOrionDictation === 'function') {
        window.stopOrionDictation();
    }
    if (window._orionTtsSpeaking && typeof window.stopOrionTts === 'function') {
        window.stopOrionTts();
    }
    if (window._orionVoiceRecActive && typeof window.cancelOrionVoiceNote === 'function') {
        window.cancelOrionVoiceNote();
    }
    // Persist last opened route & restore per-channel draft immediately via local-store.js
    const prevCid = orionState.currentChatId;
    const composerInp = document.getElementById('message-input');
    if (prevCid && composerInp && window.Orion?.store) {
        window.Orion.store.updateChatState(prevCid, { draftText: composerInp.value || '' });
    }
    if (window.Orion?.store && chatId) {
        const meta = allChatsStore.get(chatId) || {};
        window.Orion.store.setLastRoute({
            chatType: meta.groupId ? 'group' : (meta.isChannel ? 'channel' : 'dm'),
            chatId,
            groupId: meta.groupId || null,
            channelId: meta.groupId ? chatId : null
        });
        const cachedSt = window.Orion.store.getChatState(chatId);
        if (composerInp && typeof cachedSt.draftText === 'string' && cachedSt.draftText.length > 0 && !composerInp.value) {
            composerInp.value = cachedSt.draftText;
            composerInp.dispatchEvent(new Event('input', { bubbles: true }));
        }
    }
    // Show Discord-style 5-row shimmering skeleton on cache miss for instant perceived responsiveness
    if (window.Orion?.store && chatId) {
        const cachedMsgs = window.Orion.store.getMessages(chatId);
        const feedEl = document.getElementById('messages-container');
        if (feedEl && (!cachedMsgs || cachedMsgs.length === 0) && !window.chatMessageCache?.has?.(chatId)) {
            feedEl.innerHTML = `<div class="orion-msg-skeleton" aria-hidden="true">${[72, 54, 86, 48, 68].map((w) => `
                <div class="orion-msg-skeleton-row">
                    <div class="orion-skel-avatar"></div>
                    <div class="orion-skel-lines">
                        <div class="orion-skel-bar" style="width: 32%; height: 10px;"></div>
                        <div class="orion-skel-bar" style="width: ${w}%;"></div>
                    </div>
                </div>
            `).join('')}</div>`;
        }
    }
    if (isBetaChatOrGroup(chatId, allChatsStore.get(chatId)) && !Orion.isBetaUser?.()) {
        showNotification('Beta Tests is only accessible to Admin and invited Beta Testers.', 'error');
        return;
    }
    const targetChatMeta = allChatsStore.get(chatId);
    const targetGroupId = targetChatMeta?.groupId || chatId;
    if (targetGroupId && typeof window.Orion?.watchGroupRolesAndBans === 'function') {
        window.Orion.watchGroupRolesAndBans(targetGroupId);
    }
    if (targetGroupId && typeof window.Orion?.watchGroupChannelSettings === 'function') {
        window.Orion.watchGroupChannelSettings(targetGroupId);
    }
    const activeChannelBan = targetGroupId && typeof window.Orion?.getUserBanForChannel === 'function'
        ? window.Orion.getUserBanForChannel(targetGroupId, chatId, auth.currentUser?.uid)
        : null;
    if (activeChannelBan) {
        window.Orion.showBannedChannelNotice(targetChatMeta?.channelName || targetChatMeta?.title || title || 'this channel', activeChannelBan);
        return;
    }
    const existingFeedEl = document.getElementById('messages-container');
    if (chatId && chatId === orionState.currentChatId && existingFeedEl && existingFeedEl.children.length > 0) {
        document.body.classList.add('chat-open'); window.Orion?.minimizedGame?.syncHost?.();
    if (typeof window.triggerChristmasSnowCapEntrance === 'function') {
        window.triggerChristmasSnowCapEntrance();
    }
        document.body.classList.remove('o2-view-friends');
        document.body.classList.remove('o2-view-customization');
        document.body.classList.remove('o2-view-stickers');
        if (typeof window.setO2RailActive === 'function') window.setO2RailActive('chats');
        closeSidebarDrawer();
        window.markChatAsRead(chatId);
        clearMyUnreadNotificationBuffer(true);
        window.Orion?.native?.localNotifications?.cancelByExtra?.((extra) => extra?.kind === 'chat' && extra?.chatId === chatId).catch?.(() => {});
        return;
    }

    if (window._skeletonTimer) {
        clearTimeout(window._skeletonTimer);
        window._skeletonTimer = null;
    }
    const prevChatId = orionState.currentChatId;
    window.Orion?.pauseAmbientEffects?.('chat-switch', 250);
    if (prevChatId && prevChatId !== chatId) {
        const prevInput = document.getElementById('message-input');
        if (prevInput && !prevInput.disabled && !orionState.currentEditingMessage) {
            setChatDraftImmediate(prevChatId, prevInput.value);
        }
        const prevCont = document.getElementById('messages-container');
        const prevCache = window.chatMessageCache?.get(prevChatId);
        const latestPrevTs = getLatestLoadedMessageTimestamp(prevCache, prevCont);
        if (latestPrevTs > 0) saveChatLastReadTimestamp(prevChatId, latestPrevTs);
        clearUnreadMessagesDivider(false);
        saveChatScrollToCache(prevChatId);
        if (prevCont && typeof window.Orion?.saveChatViewToPool === 'function') {
            window.Orion.saveChatViewToPool(prevChatId, prevCont, prevCache);
        }
    }
    exitEditMode();
    exitReplyMode();
    if (typeof window.hideComposerFormattingToolbar === 'function') {
        window.hideComposerFormattingToolbar();
    }
    if (typeof window.closeChatNotifMenu === 'function') {
        window.closeChatNotifMenu();
    }
    if (typeof updateTypingStatus === 'function') updateTypingStatus(false);
    window.clearChatCleanups();
    const openToken = ++orionState.currentChatOpenToken;
    window._chatSwitchToken = openToken;
    dismissKeyboard();
    const wasUnreadOnOpen = Boolean(
        orionState.globalUnreadMap?.[chatId] ||
        localPendingUnreadChatIds.has(chatId) ||
        window.unreadChatIds.has(chatId) ||
        allChatsStore.get(chatId)?.isUnread ||
        Number(allChatsStore.get(chatId)?.mentionCount || 0) > 0
    );
    const prevLastReadTs = getChatLastReadTimestamp(chatId);
    const existingCache = window.chatMessageCache.get(chatId);
    let isCacheHit = Boolean(existingCache && existingCache.messages instanceof Map);
    const cacheEntry = getOrCreateChatCacheEntry(chatId);
    // Cold-boot hydration from RAM/IndexedDB local-store if chatMessageCache missed
    if (!isCacheHit && window.Orion?.store?.getMessages) {
        const storeMsgs = window.Orion.store.getMessages(chatId);
        if (Array.isArray(storeMsgs) && storeMsgs.length > 0) {
            storeMsgs.forEach((m) => {
                const mk = m?.id || m?._key;
                if (mk) cacheEntry.messages.set(mk, m);
            });
            isCacheHit = cacheEntry.messages.size > 0;
        }
    }
    const pooledView = (typeof window.Orion?.takeChatViewFromPool === 'function')
        ? window.Orion.takeChatViewFromPool(chatId)
        : null;

    orionState.currentChatId = chatId;
    if (typeof window.hideComposerFormattingToolbar === 'function') {
        window.hideComposerFormattingToolbar();
    }
    if (typeof window.closeChatNotifMenu === 'function') {
        window.closeChatNotifMenu();
    }
    if (prevChatId && prevChatId !== chatId) {
        refreshSidebarChatPreview(prevChatId);
    }
    refreshSidebarChatPreview(chatId);
    if (typeof window.clearStagedAttachments === 'function') {
        window.clearStagedAttachments();
    }
    if (typeof window.closeInChatSearch === 'function') {
        window.closeInChatSearch();
    }
    if (typeof window.syncChatHeaderToolButtons === 'function') {
        window.syncChatHeaderToolButtons(chatId);
    }
    if (typeof window.onActiveChatChangedForMediaDrawer === 'function') {
        window.onActiveChatChangedForMediaDrawer(chatId);
    }
    orionState.currentChatData = cacheEntry.chatData || allChatsStore.get(chatId) || null;
    orionState.currentChatCreatorId = orionState.currentChatData?.creatorId || null;
    window.Orion?.closeAllMobileOverlays?.(null);
    closeSidebarDrawer();
    window.Orion?.pushMobileNavState?.('chat');

    orionState.activePinnedList = [];
    orionState.currentPinnedCycleIndex = -1;
    orionState.activePinnedSignature = '';
    orionState.activePinnedBannerFetchToken++;
    orionState.isJumpingToPinned = false;
    if (orionState.pinnedJumpSettleTimer) { clearTimeout(orionState.pinnedJumpSettleTimer); orionState.pinnedJumpSettleTimer = null; }

    const initialPinnedBanner = document.getElementById('pinned-message-banner');
    if (initialPinnedBanner) {
        initialPinnedBanner.style.display = 'none';
    }
    const initialPinsContainer = document.getElementById('pinned-messages-container');
    if (initialPinsContainer) {
        initialPinsContainer.innerHTML = '';
    }
    const initialLobbyBanner = document.getElementById('active-lobby-banner');
    if (initialLobbyBanner) {
        initialLobbyBanner.style.display = 'none';
    }
    const initialLobbyJoinBtn = document.getElementById('active-lobby-join-btn');
    if (initialLobbyJoinBtn) initialLobbyJoinBtn.onclick = null;

    document.body.classList.add('chat-open'); window.Orion?.minimizedGame?.syncHost?.();
    if (typeof window.triggerChristmasSnowCapEntrance === 'function') {
        window.triggerChristmasSnowCapEntrance();
    }
    document.body.classList.remove('o2-view-friends');
    document.body.classList.remove('o2-view-customization');
    document.body.classList.remove('o2-view-stickers');
    document.body.classList.remove('o2-pins-hidden');
    if (typeof window.setO2RailActive === 'function') window.setO2RailActive('chats');
    // Close members panel if open when switching chats
    document.body.classList.remove('members-open');

    const initTitleEl = document.getElementById('chat-title-text');
    const initTitleChevron = document.getElementById('chat-title-chevron');
    if (initTitleChevron) initTitleChevron.style.display = 'none';
    if (initTitleEl) {
        if (initTitleEl.innerText !== (title || '')) {
            initTitleEl.innerText = title || '';
        }
        initTitleEl.classList.remove('is-group-clickable');
        initTitleEl.title = '';
        initTitleEl.onclick = null;
    }
    const initHeaderAvatar = document.getElementById('chat-header-avatar');
    if (initHeaderAvatar && initHeaderAvatar.dataset.chatId !== chatId) {
        initHeaderAvatar.dataset.chatId = chatId;
        initHeaderAvatar.dataset.renderedAvatarKey = '';
    }

    const isSavedMessages = isSavedMessagesChatId(chatId);
    const retentionBadgeEl = document.getElementById('chat-retention-badge');
    if (retentionBadgeEl) {
        retentionBadgeEl.style.display = isSavedMessages ? 'none' : '';
    }

    const isBugReportChannel = chatId === 'channel_bug_reports';
    const bugComposerBar = document.getElementById('bugs-suggestions-composer-bar');
    if (bugComposerBar) bugComposerBar.style.display = isBugReportChannel ? 'flex' : 'none';
    [document.querySelector('.glass-main'), document.querySelector('.chat-center-column'), document.getElementById('messages-container')].forEach((el) => {
        if (el) el.classList.toggle('has-bugs-bar', isBugReportChannel);
    });
    const bugHeaderBtn = document.getElementById('open-bug-suggestion-modal-btn');
    if (bugHeaderBtn) bugHeaderBtn.style.display = isBugReportChannel ? 'inline-flex' : 'none';
    if (typeof window.measureComposerClearance === 'function') {
        requestAnimationFrame(() => window.measureComposerClearance(true));
    }
    if (typeof window.syncComposerChristmasTreeVisibility === 'function') {
        window.syncComposerChristmasTreeVisibility();
    }

    if (chatId === 'channel_orion_updates') {
        syncAndroidApkDownloadUi();
        ensureOtaManifestForApk();
        const input = document.getElementById('message-input');
        const sendBtn = document.getElementById('send-btn');
        if (input && sendBtn) {
            input.disabled = true;
            sendBtn.disabled = true;
            input.value = '';
            input.placeholder = "Only system and administrators can post here";
            if (typeof autoResizeMessageInput === 'function') autoResizeMessageInput();
        }
    } else if (chatId === 'channel_bug_reports') {
        syncAndroidApkDownloadUi();
        const input = document.getElementById('message-input');
        const sendBtn = document.getElementById('send-btn');
        if (input && sendBtn) {
            input.disabled = false;
            sendBtn.disabled = false;
            input.value = getChatDraft(chatId);
            input.placeholder = getBugsSuggestionsPlaceholder();
            if (typeof autoResizeMessageInput === 'function') autoResizeMessageInput();
        }
    } else if (isSavedMessages) {
        syncAndroidApkDownloadUi();
        const input = document.getElementById('message-input');
        const sendBtn = document.getElementById('send-btn');
        if (input && sendBtn) {
            input.disabled = false;
            sendBtn.disabled = false;
            input.value = getChatDraft(chatId);
            input.placeholder = "Write a note, paste a link, or drop a file...";
            if (typeof autoResizeMessageInput === 'function') autoResizeMessageInput();
        }
    } else {
        syncAndroidApkDownloadUi();
        const input = document.getElementById('message-input');
        const sendBtn = document.getElementById('send-btn');
        if (input && sendBtn) {
            input.disabled = false;
            sendBtn.disabled = false;
            input.value = getChatDraft(chatId);
            input.placeholder = "Type a message";
            if (typeof autoResizeMessageInput === 'function') autoResizeMessageInput();
        }
    }

    // Update active state in UI immediately
    document.querySelectorAll('.chat-link').forEach(l => l.classList.remove('active'));
    const activeLink = document.getElementById(`link-${chatId}`);
    if (activeLink) activeLink.classList.add('active');
    const activeGroupEl = activeLink?.closest?.('.sidebar-group-wrap') ||
        (orionState.currentChatData?.groupId ? document.getElementById(`group-container-${orionState.currentChatData.groupId}`) : null);
    syncActiveSidebarGroupHighlight(activeGroupEl);

    // Clear unread indicator when opening the chat
    window.markChatAsRead(chatId);
    clearMyUnreadNotificationBuffer(true);

    // Set up real-time listener for chat details (title, description)
    if (orionState.activeChatMetaOff) { orionState.activeChatMetaOff(); orionState.activeChatMetaOff = null; }
    if (orionState.activeMembersOff) { orionState.activeMembersOff(); orionState.activeMembersOff = null; }
    if (orionState.activeMessagesOff) { orionState.activeMessagesOff(); orionState.activeMessagesOff = null; }
    if (orionState.activeTypingOff) { orionState.activeTypingOff(); orionState.activeTypingOff = null; }
    if (orionState.activeChatPartnerOff) { orionState.activeChatPartnerOff(); orionState.activeChatPartnerOff = null; }
    if (orionState.activeGroupMuteOff) { orionState.activeGroupMuteOff(); orionState.activeGroupMuteOff = null; }
    if (orionState.activeGamesListOff) { orionState.activeGamesListOff(); orionState.activeGamesListOff = null; }
    cleanupLobbyCardListeners();
    cleanupPodiumLiveListener();

    const initialMuteBanner = document.getElementById('group-muted-banner');
    if (initialMuteBanner) initialMuteBanner.style.display = 'none';
    const initMuteBanner = document.getElementById('mute-banner');
    if (initMuteBanner) initMuteBanner.remove();
    const initMsgWrapper = document.getElementById('message-input-wrapper') || document.querySelector('.input-wrapper');
    if (initMsgWrapper) initMsgWrapper.style.display = 'flex';
    const initMsgInput = document.getElementById('message-input');
    if (initMsgInput) {
        initMsgInput.style.display = '';
        if (chatId !== 'channel_orion_updates') {
            initMsgInput.disabled = false;
        }
    }

    // Clear caches for new chat context
    currentChatMemberNames.clear();
    currentChatMemberPics.clear();
    currentChatMemberBadges.clear();

    const cont = document.getElementById('messages-container');
    orionState.unreadBelowCount = 0;
    if (typeof window.setOrionStickToBottom === 'function') window.setOrionStickToBottom(true);
    else orionState.userPinnedToBottom = true;
    updateJumpToBottomButton(true);

    // Subtle "Load older messages" pill at the top of the feed (shown when batch has >= 50 messages)
    const loadOlderBtn = document.createElement('button');
    loadOlderBtn.type = 'button';
    loadOlderBtn.id = 'load-older-messages-btn';
    loadOlderBtn.className = 'load-older-messages-btn';
    loadOlderBtn.textContent = 'Load older messages';
    let hasMoreMessages = isCacheHit ? Boolean(cacheEntry.hasMoreMessages ?? cacheEntry.hasMore) : false;
    loadOlderBtn.style.display = hasMoreMessages ? 'inline-flex' : 'none';

    let oldestLoadedKey = isCacheHit ? (cacheEntry.oldestLoadedKey || null) : null;
    let oldestLoadedTimestamp = isCacheHit ? Number(cacheEntry.oldestLoadedTimestamp || 0) : 0;
    let isLoadingOlderMessages = false;
    let lastSenderId = null;

    window.Orion?.syncBlockedComposerState?.(chatId);
    if (cont) {
        if (pooledView && pooledView.frag) {
            // Instant <4ms Hot DOM Pool swap — zero re-parsing, zero image re-decode!
            cont.replaceChildren(pooledView.frag);
            lastSenderId = pooledView.lastSenderId || null;
            oldestLoadedKey = pooledView.oldestLoadedKey || oldestLoadedKey;
            oldestLoadedTimestamp = Number(pooledView.oldestLoadedTimestamp || oldestLoadedTimestamp || 0);
            hasMoreMessages = Boolean(pooledView.hasMoreMessages);
            const pooledLoadBtn = cont.querySelector('#load-older-messages-btn');
            if (pooledLoadBtn) {
                pooledLoadBtn.onclick = loadOlderMessages;
                pooledLoadBtn.style.display = hasMoreMessages ? 'inline-flex' : 'none';
            }
            if (pooledView.wasAtBottom !== false) {
                setPinnedToBottom(true);
                scrollMessagesToBottom({ force: true, smooth: false });
            } else {
                cont.scrollTop = Math.max(0, Number(pooledView.scrollTop || 0));
                setPinnedToBottom(getDistanceFromBottom(cont) <= STICKY_BOTTOM_THRESHOLD_PX);
            }
            updateJumpToBottomButton(isPinnedToBottom);
        } else if (isCacheHit) {
            const cachedList = Array.from(cacheEntry.messages.entries())
                .map(([id, data]) => ({ id, data }))
                .filter(({ data }) => !window.Orion?.isMessageClearedForUser?.(chatId, data))
                .sort(window.compareMessages);
            if (cachedList.length === 0) {
                const emptyFrag = document.createDocumentFragment();
                emptyFrag.appendChild(loadOlderBtn);
                cont.replaceChildren(emptyFrag);
                showChatEmptyState(cont);
            } else {
                if (!oldestLoadedKey) {
                    oldestLoadedKey = cachedList.reduce((minKey, it) => (!minKey || it.id < minKey) ? it.id : minKey, null);
                    cacheEntry.oldestLoadedKey = oldestLoadedKey;
                }
                if (!oldestLoadedTimestamp) {
                    oldestLoadedTimestamp = Number(cachedList[0].data?.timestamp || 0);
                    cacheEntry.oldestLoadedTimestamp = oldestLoadedTimestamp;
                }
                // 2-Chunk rAF Hydration: paint bottom 16 messages immediately, prepend older messages next frame with locked scrollTop
                const CHUNK1_SIZE = 16;
                const splitIdx = Math.max(0, cachedList.length - CHUNK1_SIZE);
                const bottomSlice = cachedList.slice(splitIdx);
                const topSlice = splitIdx > 0 ? cachedList.slice(0, splitIdx) : [];

                const frag = document.createDocumentFragment();
                if (topSlice.length === 0) frag.appendChild(loadOlderBtn);
                let prevSender = topSlice.length > 0 ? (topSlice[topSlice.length - 1].data?.sender_id || topSlice[topSlice.length - 1].data?.sender || null) : null;
                for (let i = 0; i < bottomSlice.length; i++) {
                    const { id: mId, data: mData } = bottomSlice[i];
                    if (!mData) continue;
                    const sUid = mData.sender_id || mData.sender;
                    const isRecentEager = i >= bottomSlice.length - 8;
                    const el = buildMessageElement(mId, mData, Boolean(prevSender && prevSender === sUid), { eagerMedia: isRecentEager });
                    prevSender = sUid;
                    lastSenderId = sUid;
                    frag.appendChild(el);
                }
                cont.replaceChildren(frag);
                cont.querySelectorAll('.msg-wrapper[data-msg-id]').forEach(el => window.updateMessageGrouping(el));
                if (typeof window.syncRecentMessageFlags === 'function') window.syncRecentMessageFlags(cont);
                const firstUnreadId = findFirstUnreadMessageId(cachedList, auth.currentUser?.uid, prevLastReadTs, wasUnreadOnOpen);
                if (firstUnreadId) {
                    const targetEl = cont.querySelector(`[data-msg-id="${firstUnreadId}"]`);
                    const dividerEl = targetEl ? renderUnreadMessagesDividerBefore(cont, targetEl) : null;
                    window.syncDateDividers(cont);
                    if (dividerEl) {
                        cont.scrollTop = Math.max(0, dividerEl.offsetTop - 52);
                        if (typeof window.setOrionStickToBottom === 'function') window.setOrionStickToBottom(window.isUserNearBottom());
                        else orionState.userPinnedToBottom = window.isUserNearBottom();
                    }
                } else {
                    clearUnreadMessagesDivider(false);
                    window.syncDateDividers(cont);
                    if (typeof window.setOrionStickToBottom === 'function') window.setOrionStickToBottom(true);
                    else orionState.userPinnedToBottom = true;
                    cacheEntry.scrollTop = null;
                    cont.scrollTop = cont.scrollHeight;
                    const latestTs = getLatestLoadedMessageTimestamp(cacheEntry, cont);
                    if (latestTs > 0) saveChatLastReadTimestamp(chatId, latestTs);
                }
                if (topSlice.length > 0) {
                    requestAnimationFrame(() => {
                        if (orionState.currentChatId !== chatId || openToken !== window._chatSwitchToken || !cont.isConnected) return;
                        const prevH = cont.scrollHeight;
                        const prevTop = cont.scrollTop;
                        const wasBottom = isPinnedToBottom || getDistanceFromBottom(cont) <= STICKY_BOTTOM_THRESHOLD_PX;
                        const olderFrag = document.createDocumentFragment();
                        olderFrag.appendChild(loadOlderBtn);
                        let pS = null;
                        for (let i = 0; i < topSlice.length; i++) {
                            const { id: mId, data: mData } = topSlice[i];
                            if (!mData || cont.querySelector(`[data-msg-id="${mId}"]`)) continue;
                            const sUid = mData.sender_id || mData.sender;
                            const el = buildMessageElement(mId, mData, Boolean(pS && pS === sUid), { eagerMedia: false });
                            pS = sUid;
                            olderFrag.appendChild(el);
                            if (i < cachedList.length - CHAT_PAGE_SIZE && (mData.type === 'poll' || mData.poll)) {
                                window.watchPollLive(chatId, mId);
                            }
                        }
                        cont.insertBefore(olderFrag, cont.firstChild);
                        cont.querySelectorAll('.msg-wrapper[data-msg-id]').forEach(el => window.updateMessageGrouping(el));
                        window.syncDateDividers(cont);
                        if (wasBottom) {
                            setPinnedToBottom(true);
                            scrollMessagesToBottom({ force: true, smooth: false });
                        } else {
                            cont.scrollTop = prevTop + (cont.scrollHeight - prevH);
                        }
                    });
                }
            }
            if (!cont.querySelector('.chat-unread-divider')) {
                if (typeof window.setOrionStickToBottom === 'function') window.setOrionStickToBottom(true);
                else orionState.userPinnedToBottom = true;
                cont.scrollTop = cont.scrollHeight;
            }
            updateJumpToBottomButton(window.isOrionStickToBottom ? window.isOrionStickToBottom() : orionState.userPinnedToBottom);
        } else {
            cont.replaceChildren(loadOlderBtn);
            if (window._skeletonTimer) {
                clearTimeout(window._skeletonTimer);
                window._skeletonTimer = null;
            }
            renderChatSkeleton(cont);
        }
    }

    const syncTypingReserveClass = (isActive) => {
        const active = Boolean(isActive);
        const centerCol = document.querySelector('.chat-center-column');
        const glassMain = document.querySelector('.glass-main');
        const feedEl = document.getElementById('messages-container');
        if (centerCol) centerCol.classList.toggle('has-typing', active);
        if (glassMain) glassMain.classList.toggle('has-typing', active);
        if (feedEl) feedEl.classList.toggle('has-typing', active);
        if (active && feedEl && !orionState.userScrolledUp) {
            orionState.isProgrammaticScroll = true;
            requestAnimationFrame(() => {
                if (!orionState.userScrolledUp && feedEl.isConnected) {
                    orionState.isProgrammaticScroll = true;
                    feedEl.scrollTop = feedEl.scrollHeight;
                }
                setTimeout(() => { orionState.isProgrammaticScroll = false; }, 60);
            });
        }
    };

    const typingIndicator = document.getElementById('typing-indicator') || createTypingIndicator();
    typingIndicator.classList.remove('is-active');
    syncTypingReserveClass(false);
    typingIndicator.style.display = (isSystemChannelId(chatId) || isSavedMessages) ? 'none' : '';
    typingIndicator.style.visibility = 'hidden';
    typingIndicator.innerHTML = '';

    const chatRef = ref(db, `chats/${chatId}`);
    if (isSavedMessages) {
        const savedChatData = {
            id: SAVED_MESSAGES_CHAT_ID,
            title: 'Saved Messages',
            name: 'Saved Messages',
            description: 'Private notes, links & files — only you can see this',
            isSavedMessages: true,
            isGroup: false,
            isChannel: false,
            isSystem: false
        };
        orionState.currentChatData = savedChatData;
        cacheEntry.chatData = savedChatData;
        orionState.currentChatCreatorId = auth.currentUser?.uid || null;
        updatePinnedMessageBanner(null, chatId);
        viewedMessagesInSession.clear();
        if (orionState.activeGroupMuteOff) {
            orionState.activeGroupMuteOff();
            orionState.activeGroupMuteOff = null;
        }
        window.currentActiveGroupData = null;
        updateGroupMuteUI(null, savedChatData);

        const chatTitleElem = document.getElementById('chat-title-text');
        const chatTitleChevron = document.getElementById('chat-title-chevron');
        const chatDescriptionElem = document.getElementById('chat-description-text');
        const headerAvatar = document.getElementById('chat-header-avatar');
        const openMembersBtn = document.getElementById('open-members-panel');
        const headerMenuBtn = document.getElementById('chat-header-menu-btn');
        const chatMembersSidebar = document.getElementById('chat-members-sidebar');

        if (chatTitleChevron) chatTitleChevron.style.display = 'none';
        if (chatTitleElem) {
            chatTitleElem.innerText = 'Saved Messages';
            chatTitleElem.classList.remove('is-group-clickable');
            chatTitleElem.title = '';
            chatTitleElem.onclick = null;
        }
        if (chatDescriptionElem) {
            chatDescriptionElem.innerText = 'Private notes, links & files — only you can see this';
            chatDescriptionElem.style.color = '';
            chatDescriptionElem.style.display = 'block';
        }
        if (openMembersBtn) openMembersBtn.style.display = 'none';
        if (headerMenuBtn) headerMenuBtn.style.display = 'none';
        if (chatMembersSidebar) chatMembersSidebar.style.display = 'none';
        const betaMembersBtn = document.getElementById('beta-members-toggle-btn');
        if (betaMembersBtn) {
            betaMembersBtn.dataset.eligible = '0';
            const countEl = document.getElementById('beta-members-count');
            if (countEl) countEl.textContent = '0';
        }
        document.body.classList.remove('members-open');
        if (typeof window.positionReplyPreview === 'function') window.positionReplyPreview();

        if (headerAvatar) {
            const savedKey = 'saved-messages-bookmark';
            if (headerAvatar.dataset.renderedAvatarKey !== savedKey) {
                headerAvatar.dataset.renderedAvatarKey = savedKey;
                headerAvatar.innerHTML = `<div class="orion-saved-header-avatar" aria-hidden="true">${window.getOrionSvg('bookmark', 18)}</div>`;
                headerAvatar.style.display = 'flex';
            }
        }
        document.getElementById('chat-header-beta-pill')?.remove();
        window.OrionVoice?.onActiveChatChanged?.(chatId, savedChatData);
    } else {
        window.OrionVoice?.onActiveChatChanged?.(chatId, orionState.currentChatData);
        orionState.activeChatMetaOff = onValue(chatRef, (chatSnap) => {
        if (orionState.currentChatId !== chatId || openToken !== window._chatSwitchToken) return;
        const chatData = chatSnap.val();
        if (!chatData) return;
        if (isBetaChatOrGroup(chatId, chatData) && !Orion.isBetaUser?.()) {
            orionState.currentChatId = null;
    syncActiveSidebarGroupHighlight(null);
    syncAndroidApkDownloadUi();
            orionState.currentChatData = null;
            document.body.classList.remove('chat-open'); window.Orion?.minimizedGame?.syncHost?.();
            window.OrionVoice?.onActiveChatChanged?.(null, null);
            showNotification('Beta Tests access was removed.', 'info');
            return;
        }
        orionState.currentChatData = chatData;
        cacheEntry.chatData = chatData;
        window.OrionVoice?.onActiveChatChanged?.(chatId, chatData);
        const titleContainerRow = document.getElementById('chat-title-text')?.parentElement;
        let headerBetaPill = document.getElementById('chat-header-beta-pill');
        if (isBetaChatOrGroup(chatId, chatData)) {
            if (titleContainerRow && !headerBetaPill) {
                headerBetaPill = document.createElement('span');
                headerBetaPill.id = 'chat-header-beta-pill';
                headerBetaPill.className = 'orion-beta-pill';
                headerBetaPill.textContent = 'BETA';
                titleContainerRow.insertBefore(headerBetaPill, document.getElementById('chat-retention-badge') || null);
            }
        } else if (headerBetaPill) {
            headerBetaPill.remove();
        }
        updatePinnedMessageBanner(chatData, chatId);
        viewedMessagesInSession.clear();

        const isGroup = chatData.isGroup === true || chatData.type === 'group' || !!chatData.groupId;
        const groupId = chatData.groupId || chatId;

        if (orionState.activeGroupMuteOff) {
            orionState.activeGroupMuteOff();
            orionState.activeGroupMuteOff = null;
        }
        window.currentActiveGroupData = null;

        const composerResetEl = document.getElementById('message-input');
        if (composerResetEl && !isSystemChannelId(chatId)) {
            composerResetEl.disabled = false;
            composerResetEl.readOnly = false;
        }
        if (isGroup && groupId) {
            orionState.activeGroupMuteOff = onValue(ref(db, `groups/${groupId}`), (groupSnap) => {
                if (orionState.currentChatId !== chatId || openToken !== window._chatSwitchToken) return;
                const groupData = groupSnap.val() || {};
                window.currentActiveGroupData = groupData;
                updateGroupMuteUI(groupData, chatData);
            });
            window.registerChatCleanup(() => {
                if (typeof orionState.activeGroupMuteOff === 'function') orionState.activeGroupMuteOff();
                window.currentActiveGroupData = null;
            });
        } else {
            updateGroupMuteUI(null, chatData);
        }

        const chatTitleElem = document.getElementById('chat-title-text');
        const chatTitleChevron = document.getElementById('chat-title-chevron');
        const chatDescriptionElem = document.getElementById('chat-description-text');
        const headerAvatar = document.getElementById('chat-header-avatar');
        const openMembersBtn = document.getElementById('open-members-panel');
        const headerMenuBtn = document.getElementById('chat-header-menu-btn');
        const chatMembersSidebar = document.getElementById('chat-members-sidebar');

        const isChannelOrGroup = chatData.isGroup || chatData.isChannel || chatData.type === 'channel' || chatData.isSystem || isSystemChannelId(chatId);
        if (isChannelOrGroup) {
            const isSysChannel = isSystemChannelId(chatId);
            const resolvedPrimaryTitle = chatId === BUG_REPORTS_CHANNEL_ID
                ? 'Bugs & Suggestions'
                : ((isGroup && !isSysChannel)
                    ? (chatData.groupTitle || chatData.title || chatData.name || title || 'Group')
                    : (chatData.title || chatData.name || title || ''));
            if (chatTitleElem) {
                if (chatTitleElem.innerText !== resolvedPrimaryTitle) {
                    chatTitleElem.innerText = resolvedPrimaryTitle;
                }
                if (!isSysChannel && isGroup) {
                    chatTitleElem.classList.add('is-group-clickable');
                    chatTitleElem.title = 'Tap for group info';
                    chatTitleElem.onclick = null;
                    if (chatTitleChevron) chatTitleChevron.style.display = 'inline-flex';
                } else {
                    chatTitleElem.classList.remove('is-group-clickable');
                    chatTitleElem.title = '';
                    chatTitleElem.onclick = null;
                    if (chatTitleChevron) chatTitleChevron.style.display = 'none';
                }
            }

            const defaultSysDesc = chatId === 'channel_bug_reports'
                ? "Private bugs & suggestions — only you and The Admin can see your messages here."
                : "Official system updates and announcements";
            const defaultGroupDesc = (isGroup && chatData.groupId)
                ? `# ${String(resolveTextChannelName(chatId, chatData) || '').replace(/^[#\s]+/, '').trim()}`
                : (chatData.description || '');
            const nextDesc = chatId === 'channel_bug_reports'
                ? defaultSysDesc
                : (isSysChannel
                    ? (chatData.description || defaultSysDesc)
                    : (isGroup && chatData.groupId ? defaultGroupDesc : (chatData.description || defaultSysDesc)));
            if (chatDescriptionElem) {
                if (chatDescriptionElem.innerText !== nextDesc) {
                    chatDescriptionElem.innerText = nextDesc;
                }
                chatDescriptionElem.style.color = '';
                chatDescriptionElem.style.display = nextDesc ? 'block' : 'none';
            }
            if (openMembersBtn) openMembersBtn.style.display = isSysChannel ? 'none' : '';
            // In Group Chats & System Channels, tapping the Header Avatar+Title opens Group Info (avoid duplicate ⋮ trigger)
            if (headerMenuBtn) headerMenuBtn.style.display = 'none';
            if (chatMembersSidebar) chatMembersSidebar.style.display = isSysChannel ? 'none' : '';
            const betaMembersBtn = document.getElementById('beta-members-toggle-btn');
            if (betaMembersBtn) {
                betaMembersBtn.dataset.eligible = isSysChannel ? '0' : '1';
                if (isSysChannel) {
                    const countEl = document.getElementById('beta-members-count');
                    if (countEl) countEl.textContent = '0';
                }
            }
            if (typeof window.positionReplyPreview === 'function') window.positionReplyPreview();

            if (headerAvatar) {
                const cachedPic = window.toDisplayableDriveImageUrl(chatData.profilePic || (chatData.groupId ? groupProfilePics.get(chatData.groupId) : null));
                const desiredAvatarKey = cachedPic
                    ? `group-pic:${cachedPic}`
                    : (chatId === 'channel_bug_reports' ? 'sys-bug' : (chatId === 'channel_orion_updates' ? 'sys' : (chatData.groupId ? `group-fallback:${chatData.isChannel ? '1' : '0'}` : `chat-fallback:${chatData.isChannel ? '1' : '0'}`)));
                if (headerAvatar.dataset.renderedAvatarKey !== desiredAvatarKey) {
                    headerAvatar.dataset.renderedAvatarKey = desiredAvatarKey;
                    if (cachedPic) {
                        headerAvatar.innerHTML = `<img src="${escapeHTML(cachedPic)}" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)" style="width:100%; height:100%; object-fit:cover;">`;
                    } else if (chatId === 'channel_bug_reports') {
                        headerAvatar.innerHTML = window.getOrionSvg('bug', 18);
                    } else if (chatId === 'channel_orion_updates') {
                        headerAvatar.innerHTML = window.getOrionSvg('shield', 18);
                    } else if (chatData.groupId) {
                        headerAvatar.innerHTML = chatData.isChannel ? window.getOrionSvg('megaphone', 17) : window.getOrionSvg('hash', 17);
                    } else {
                        headerAvatar.innerHTML = chatData.isChannel ? window.getOrionSvg('megaphone', 17) : window.getOrionSvg('users', 18);
                    }
                    headerAvatar.style.display = 'flex';
                    twemoji.parse(headerAvatar);
                }

                if (cachedPic) {
                    if (chatData.profilePic && chatData.groupId && !groupProfilePics.has(chatData.groupId)) {
                        groupProfilePics.set(chatData.groupId, cachedPic);
                    }
                    if (chatData.profilePic && chatData.groupId) {
                        get(ref(db, `groups/${chatData.groupId}/profilePic`)).then(picSnap => {
                            if (!picSnap.val()) {
                                set(ref(db, `groups/${chatData.groupId}/profilePic`), cachedPic);
                            }
                        });
                    }
                } else if (chatData.groupId) {
                    // Fetch group photo directly from /groups/groupId/profilePic
                    get(ref(db, `groups/${chatData.groupId}/profilePic`)).then(picSnap => {
                        const foundPic = window.toDisplayableDriveImageUrl(picSnap.val());
                        if (foundPic) {
                            groupProfilePics.set(chatData.groupId, foundPic);
                            if (orionState.currentChatId === chatId && openToken === window._chatSwitchToken) {
                                const foundKey = `group-pic:${foundPic}`;
                                if (headerAvatar.dataset.renderedAvatarKey !== foundKey) {
                                    headerAvatar.dataset.renderedAvatarKey = foundKey;
                                    headerAvatar.innerHTML = `<img src="${escapeHTML(foundPic)}" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)" style="width:100%; height:100%; object-fit:cover;">`;
                                    twemoji.parse(headerAvatar);
                                }
                            }
                        }
                    });
                }
            }
        } else {
            // Strictly hide Members button and Members Sidebar in 1-on-1 DMs, keep menu button available for mobile chat tools
            if (openMembersBtn) openMembersBtn.style.display = 'none';
            if (headerMenuBtn) headerMenuBtn.style.display = '';
            if (chatMembersSidebar) chatMembersSidebar.style.display = 'none';
            const betaMembersBtn = document.getElementById('beta-members-toggle-btn');
            if (betaMembersBtn) {
                betaMembersBtn.dataset.eligible = '0';
                const countEl = document.getElementById('beta-members-count');
                if (countEl) countEl.textContent = '0';
            }
            document.body.classList.remove('members-open');
            if (typeof window.positionReplyPreview === 'function') window.positionReplyPreview();
            if (chatTitleChevron) chatTitleChevron.style.display = 'none';
            if (chatTitleElem) {
                chatTitleElem.classList.remove('is-group-clickable');
                chatTitleElem.title = '';
                chatTitleElem.onclick = null;
            }

            // For private chats, fetch partner's latest name and online/offline status
            const partnerId = chatId.split('_').find(id => id !== auth.currentUser.uid);
            if (partnerId) {
                if (orionState.activeChatPartnerOff) orionState.activeChatPartnerOff();
                orionState.activeChatPartnerOff = onValue(ref(db, `users/${partnerId}`), (pSnap) => {
                    if (orionState.currentChatId !== chatId || openToken !== window._chatSwitchToken) return;
                    const pData = pSnap.val();
                    const partnerDisplay = getDisplayName(pData);
                    if (chatTitleElem && chatTitleElem.innerText !== partnerDisplay) {
                        chatTitleElem.innerText = partnerDisplay;
                    }
                    const isOnline = pData?.status === 'online';
                    const csHtml = typeof window.formatOrionCustomStatusHtml === 'function'
                        ? window.formatOrionCustomStatusHtml(pData?.customStatus, 'orion-header-custom-status')
                        : '';
                    if (chatDescriptionElem) {
                        if (csHtml) {
                            chatDescriptionElem.innerHTML = `<span>${isOnline ? 'Online' : 'Offline'}</span><span class="orion-header-status-sep"> · </span>${csHtml}`;
                        } else {
                            chatDescriptionElem.innerText = isOnline ? 'Online' : 'Offline';
                        }
                        chatDescriptionElem.style.color = isOnline ? '#22c55e' : 'rgba(255, 255, 255, 0.45)';
                        chatDescriptionElem.style.display = 'block';
                    }

                    if (headerAvatar) {
                        const status = isOnline ? 'online' : '';
                        const partnerPic = window.toDisplayableDriveImageUrl(pData?.profilePic || '');
                        const partnerPlate = resolveNameplateId(pData?.nameplate);
                        userNameplateCache.set(partnerId, partnerPlate);
                        if (partnerPic) currentChatMemberPics.set(partnerId, partnerPic);
                        window.updateMessageSantaHatsForUser(partnerId);
                        const desiredPicKey = `dm:${partnerId}:${partnerPic}`;
                        if (headerAvatar.dataset.renderedAvatarKey !== desiredPicKey) {
                            headerAvatar.dataset.renderedAvatarKey = desiredPicKey;
                            const avatarContent = partnerPic
                                ? `<img src="${escapeHTML(partnerPic)}" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)" style="width:100%; height:100%; object-fit:cover;">`
                                : window.getOrionSvg('user', 18);

                            headerAvatar.innerHTML = `
                                <div class="member-avatar-container" style="margin-right: 0;">
                                    <div class="avatar-lg" style="margin-bottom: 0; width: 40px; height: 40px; font-size: 20px;">
                                        ${avatarContent}
                                    </div>
                                    <span class="status-dot ${status}" style="bottom: 0; right: 0;"></span>
                                </div>
                            `;
                            headerAvatar.style.display = 'flex';
                            twemoji.parse(headerAvatar);
                        } else {
                            const dot = headerAvatar.querySelector('.status-dot');
                            if (dot) dot.classList.toggle('online', isOnline);
                        }
                    }
                });
                window.registerChatCleanup(orionState.activeChatPartnerOff);
            } else {
                if (chatDescriptionElem) chatDescriptionElem.style.display = 'none';
            }
        }
    });
    window.registerChatCleanup(orionState.activeChatMetaOff);
    }

    updateInputButtons();

    if (typingIndicator) {
        typingIndicator.innerHTML = '';
        typingIndicator.classList.remove('typing-hiding', 'is-active');
        typingIndicator.style.display = (isSystemChannelId(chatId) || isSavedMessages) ? 'none' : '';
        typingIndicator.style.visibility = 'hidden';
    }

    let typingStaleTimer = null;
    const renderTypingBar = (typersMap) => {
        if (!typingIndicator || orionState.currentChatId !== chatId || openToken !== orionState.currentChatOpenToken) return;
        if (typingStaleTimer) {
            clearTimeout(typingStaleTimer);
            typingStaleTimer = null;
        }
        const nowServer = typeof window.getServerTime === 'function' ? window.getServerTime() : Date.now();
        const myUid = auth.currentUser?.uid;
        const activeNames = [];
        let soonestExpiryMs = null;

        Object.entries(typersMap || {}).forEach(([uid, entry]) => {
            if (!uid || uid === myUid || !entry) return;
            const ts = typeof entry === 'object' ? Number(entry.ts || 0) : nowServer;
            const age = nowServer - ts;
            if (age > 8000) return;
            const remaining = 8000 - Math.max(0, age);
            if (soonestExpiryMs === null || remaining < soonestExpiryMs) {
                soonestExpiryMs = remaining;
            }
            const rawName = (typeof entry === 'object' && entry.name)
                ? entry.name
                : (currentChatMemberNames.get(uid) || 'Someone');
            activeNames.push(String(rawName).substring(0, 15));
        });

        if (activeNames.length > 0) {
            let labelHtml = '';
            if (activeNames.length === 1) {
                labelHtml = `${escapeHTML(activeNames[0])} is typing...`;
            } else if (activeNames.length === 2) {
                labelHtml = `${escapeHTML(activeNames[0])} and ${escapeHTML(activeNames[1])} are typing...`;
            } else {
                labelHtml = `Several people are typing...`;
            }
            typingIndicator.innerHTML = `<span class="typing-dots" aria-hidden="true"><span></span><span></span><span></span></span><span class="typing-label">${labelHtml}</span>`;
            typingIndicator.classList.remove('typing-hiding');
            typingIndicator.classList.add('is-active');
            typingIndicator.style.display = '';
            typingIndicator.style.visibility = 'visible';
            syncTypingReserveClass(true);
            if (typeof window.positionReplyPreview === 'function') window.positionReplyPreview();

            if (soonestExpiryMs !== null) {
                typingStaleTimer = setTimeout(() => {
                    renderTypingBar(typersMap);
                }, Math.max(250, soonestExpiryMs + 50));
            }
        } else {
            typingIndicator.classList.remove('typing-hiding', 'is-active');
            typingIndicator.style.display = (isSystemChannelId(chatId) || isSavedMessages) ? 'none' : '';
            typingIndicator.style.visibility = 'hidden';
            typingIndicator.innerHTML = '';
            syncTypingReserveClass(false);
            if (typeof window.positionReplyPreview === 'function') window.positionReplyPreview();
        }
    };

    if (!isSavedMessages) {
        orionState.activeTypingOff = onValue(ref(db, `typing/${chatId}`), (snap) => {
            if (orionState.currentChatId !== chatId || openToken !== orionState.currentChatOpenToken) return;
            renderTypingBar(snap.val() || {});
        });
        window.registerChatCleanup(orionState.activeTypingOff);
        window.registerChatCleanup(() => {
            if (typingStaleTimer) {
                clearTimeout(typingStaleTimer);
                typingStaleTimer = null;
            }
            if (typingIndicator) {
                typingIndicator.classList.remove('is-active');
                typingIndicator.style.visibility = 'hidden';
                typingIndicator.innerHTML = '';
                syncTypingReserveClass(false);
            }
            const myUid = auth.currentUser?.uid;
            if (myUid) {
                remove(ref(db, `typing/${chatId}/${myUid}`)).catch(() => {});
            }
        });
    }

    const msgBasePath = getChatMessagesBasePath(chatId);
    if (!msgBasePath) return;
    const mRef = ref(db, msgBasePath);
    const membersRef = ref(db, `members/${chatId}`);

    if (!isSavedMessages) {
        // Get initial data to ensure we have the creatorId for the members list
        const chatSnap = await get(chatRef);
        if (orionState.currentChatId !== chatId || openToken !== orionState.currentChatOpenToken) return;
        orionState.currentChatCreatorId = chatSnap.val()?.creatorId;
    }

    if (isSystemChannelId(chatId) || isSavedMessages) {
        orionState.currentChatMemberData = {};
        if (isSavedMessages && auth.currentUser?.uid) {
            const myUid = auth.currentUser.uid;
            const myName = getDisplayName(window.currentUserData || { displayName: auth.currentUser.displayName, email: auth.currentUser.email });
            const myPic = window.currentUserData?.profilePic || '';
            currentChatMemberNames.set(myUid, myName);
            if (typeof window.scheduleMentionRefresh === 'function') window.scheduleMentionRefresh();
            if (myPic) currentChatMemberPics.set(myUid, myPic);
        }
    } else {
        orionState.activeMembersOff = onValue(membersRef, (msnap) => {
            if (orionState.currentChatId !== chatId || openToken !== orionState.currentChatOpenToken) return;
            orionState.currentChatMemberData = msnap.val() || {};
            renderMembersList(msnap, orionState.currentChatCreatorId);
            checkMuteStatus();
            if (orionState.currentChatData) {
                const hasPerms = canCurrentUserPin(orionState.currentChatData);
                document.querySelectorAll('#pinned-messages-container .unpin-dynamic-btn').forEach(btn => {
                    btn.style.display = hasPerms ? 'block' : 'none';
                });
            }
        });
        window.registerChatCleanup(orionState.activeMembersOff);

        orionState.activeGamesListOff = onValue(ref(db, `games/${chatId}`), (snap) => {
            if (orionState.currentChatId !== chatId || openToken !== orionState.currentChatOpenToken) return;
            const banner = document.getElementById('active-lobby-banner');
            const textEl = document.getElementById('active-lobby-text');
            const joinBtn = document.getElementById('active-lobby-join-btn');
            if (!banner || !textEl || !joinBtn) return;

            const allGames = snap.val();
            if (!allGames || typeof allGames !== 'object') {
                banner.style.display = 'none';
                joinBtn.onclick = null;
                return;
            }

            const now = Date.now();
            const myUid = auth.currentUser?.uid;
            const openLobbies = [];
            const liveFinishedMatches = [];
            const recentFinishedMatches = [];

            Object.entries(allGames).forEach(([gId, gData]) => {
                if (!gData || typeof gData !== 'object') return;
                if (gData.status === 'lobby' || gData.status === 'waiting') {
                    const playersObj = gData.players || {};
                    const humanCount = Object.values(playersObj).filter((p) => p && !p.isBot && !p.bot).length;
                    const createdAt = Number(gData.createdAt || gData.updatedAt || 0);
                    const isStale = createdAt > 0 && (now - createdAt > 20 * 60 * 1000);
                    const emptyExpired = Boolean(gData.emptySince && (now - gData.emptySince > 5 * 60 * 1000));
                    if (humanCount === 0 || isStale || emptyExpired) {
                        if (humanCount === 0 || isStale) {
                            update(ref(db, `games/${chatId}/${gId}`), {
                                status: 'closed',
                                closedAt: serverTimestamp()
                            }).catch(() => {});
                        }
                        return;
                    }
                    openLobbies.push({ gameId: gId, ...gData });
                    return;
                }
                const lockedMap = gData.lockedPlayers || gData.players || {};
                const isInLocked = Boolean(myUid && (lockedMap[myUid] || gData.players?.[myUid] || gData.results?.[myUid]));
                if (isGameInProgressStatus(gData.status) && isInLocked) {
                    const myFinished = Boolean(gData.results?.[myUid]?.finished || gData.players?.[myUid]?.finished || gData.players?.[myUid]?.finishedAt || lockedMap[myUid]?.finished);
                    if (myFinished) {
                        liveFinishedMatches.push({ gameId: gId, ...gData });
                    }
                    return;
                }
                if (gData.status === 'finished' && isInLocked) {
                    const fAt = gData.finishedAt || gData.startedAt || gData.createdAt || 0;
                    if (!fAt || (now - fAt <= 15 * 60 * 1000)) {
                        recentFinishedMatches.push({ gameId: gId, ...gData });
                    }
                }
            });

            const sortNewest = (a, b) => {
                const timeDiff = (b.createdAt || 0) - (a.createdAt || 0);
                if (timeDiff !== 0) return timeDiff;
                return String(b.gameId).localeCompare(String(a.gameId));
            };

            if (openLobbies.length > 0) {
                openLobbies.sort(sortNewest);
                const latestLobby = openLobbies[0];
                const lobbyName = latestLobby.gameType || getGameDisplayTitle(latestLobby.type);
                const playerCount = Object.keys(latestLobby.players || {}).length;

                textEl.innerText = `ACTIVE LOBBY: ${lobbyName} (${playerCount} in lobby)`;
                if (window.twemoji) twemoji.parse(textEl);
                joinBtn.innerText = 'Join';
                banner.style.display = 'flex';
                joinBtn.onclick = () => {
                    setupGameLobby(normalizeGameTypeKey(latestLobby.type || lobbyName), latestLobby.gameId);
                };
            } else if (liveFinishedMatches.length > 0) {
                liveFinishedMatches.sort(sortNewest);
                const match = liveFinishedMatches[0];
                const lobbyName = match.gameType || getGameDisplayTitle(match.type);
                textEl.innerText = `LIVE MATCH: ${lobbyName} (You finished!)`;
                if (window.twemoji) twemoji.parse(textEl);
                joinBtn.innerText = 'View Podium';
                banner.style.display = 'flex';
                joinBtn.onclick = () => {
                    openMatchPodiumView(match.gameId, chatId, match);
                };
            } else if (recentFinishedMatches.length > 0) {
                recentFinishedMatches.sort(sortNewest);
                const match = recentFinishedMatches[0];
                const lobbyName = match.gameType || getGameDisplayTitle(match.type);
                textEl.innerText = `MATCH FINISHED: ${lobbyName}`;
                if (window.twemoji) twemoji.parse(textEl);
                joinBtn.innerText = 'View Podium';
                banner.style.display = 'flex';
                joinBtn.onclick = () => {
                    openMatchPodiumView(match.gameId, chatId, match);
                };
            } else {
                banner.style.display = 'none';
                joinBtn.onclick = null;
            }
        }, (err) => {
            console.warn('[Game] Active lobby listener error:', err);
        });
        window.registerChatCleanup(orionState.activeGamesListOff);
    }

    if (!cont) return;
    let initialLoadDone = isCacheHit || Boolean(pooledView);

    // Fetch previous 50 messages on demand via orderByKey().endBefore() cursor
    async function loadOlderMessages() {
        if (isLoadingOlderMessages || !hasMoreMessages || !oldestLoadedKey || orionState.currentChatId !== chatId || openToken !== window._chatSwitchToken) return;
        isLoadingOlderMessages = true;
        loadOlderBtn.disabled = true;
        loadOlderBtn.classList.add('is-loading');
        loadOlderBtn.innerHTML = '<span class="load-older-spinner" aria-hidden="true"></span><span>Loading older messages...</span>';

        const prevOldestKey = oldestLoadedKey;
        const prevScrollHeight = cont.scrollHeight;
        const prevScrollTop = cont.scrollTop;

        try {
            const olderQuery = query(
                ref(db, msgBasePath),
                orderByKey(),
                endBefore(prevOldestKey),
                limitToLast(CHAT_PAGE_SIZE)
            );
            const olderSnap = await get(olderQuery);
            if (orionState.currentChatId !== chatId || openToken !== window._chatSwitchToken) return;

            if (!olderSnap.exists() || olderSnap.size === 0) {
                hasMoreMessages = false;
                cacheEntry.hasMore = false;
                cacheEntry.hasMoreMessages = false;
                loadOlderBtn.style.display = 'none';
                return;
            }

            const olderMessages = [];
            let batchMinKey = null;
            olderSnap.forEach(child => {
                if (child.key && child.val()) {
                    olderMessages.push({ id: child.key, data: child.val() });
                    if (!batchMinKey || child.key < batchMinKey) {
                        batchMinKey = child.key;
                    }
                }
            });
            olderMessages.sort(window.compareMessages);

            if (olderMessages.length < CHAT_PAGE_SIZE) {
                hasMoreMessages = false;
                cacheEntry.hasMore = false;
                cacheEntry.hasMoreMessages = false;
                loadOlderBtn.style.display = 'none';
            }

            if (batchMinKey) {
                oldestLoadedKey = batchMinKey;
                cacheEntry.oldestLoadedKey = batchMinKey;
            }
            if (olderMessages.length > 0) {
                const batchOldestTs = Number(olderMessages[0].data?.timestamp || 0);
                if (!oldestLoadedTimestamp || (batchOldestTs > 0 && batchOldestTs < oldestLoadedTimestamp)) {
                    oldestLoadedTimestamp = batchOldestTs;
                    cacheEntry.oldestLoadedTimestamp = batchOldestTs;
                }
            }

            let prevSender = null;
            const insertedElements = [];
            for (const item of olderMessages) {
                const msg = item.data;
                if (window.Orion?.isMessageClearedForUser?.(chatId, msg)) continue;
                cacheEntry.messages.set(item.id, msg);
                if (msg && (msg.type === 'poll' || msg.poll)) {
                    window.watchPollLive(chatId, item.id);
                }
                if (cont.querySelector(`[data-msg-id="${item.id}"]`)) {
                    prevSender = msg.sender_id || msg.sender;
                    continue;
                }
                const senderUid = msg.sender_id || msg.sender;
                const isConsecutive = Boolean(prevSender && prevSender === senderUid);
                prevSender = senderUid;
                const el = buildMessageElement(item.id, msg, isConsecutive);
                window.insertMessageInOrder(cont, el);
                insertedElements.push(el);
            }

            if (insertedElements.length > 0) {
                cont.querySelectorAll('.msg-wrapper[data-msg-id]').forEach(el => window.updateMessageGrouping(el));
                window.syncDateDividers(cont);
            }

            // Preserve exact scroll position so the viewport never jumps
            const newScrollHeight = cont.scrollHeight;
            cont.scrollTop = newScrollHeight - prevScrollHeight + prevScrollTop;
            cacheEntry.scrollTop = window.isUserNearBottom() ? null : cont.scrollTop;
        } catch (err) {
            console.error("Error loading older messages:", err);
        } finally {
            isLoadingOlderMessages = false;
            loadOlderBtn.disabled = false;
            loadOlderBtn.classList.remove('is-loading');
            loadOlderBtn.textContent = 'Load older messages';
        }
    }

    loadOlderBtn.onclick = loadOlderMessages;

    window._activeChatJumpHelper = {
        chatId,
        async ensureAndJump(targetMsgId) {
            if (!targetMsgId || orionState.currentChatId !== chatId || openToken !== window._chatSwitchToken) return false;

            const pulseHighlight = (el) => {
                if (!el) return false;
                el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                el.classList.remove('chat-search-jump-highlight');
                void el.offsetWidth;
                el.classList.add('chat-search-jump-highlight');
                setTimeout(() => el.classList.remove('chat-search-jump-highlight'), 2200);
                return true;
            };

            const existing = cont.querySelector(`[data-msg-id="${targetMsgId}"]`);
            if (existing) return pulseHighlight(existing);

            // Step backward through paginated batches up to 6 pages first
            let pageSteps = 0;
            while (hasMoreMessages && pageSteps < 6 && orionState.currentChatId === chatId && openToken === window._chatSwitchToken) {
                if (oldestLoadedKey && targetMsgId >= oldestLoadedKey) break;
                await loadOlderMessages();
                const foundAfterStep = cont.querySelector(`[data-msg-id="${targetMsgId}"]`);
                if (foundAfterStep) return pulseHighlight(foundAfterStep);
                pageSteps++;
            }

            // If still older than loaded window, fetch directly from targetMsgId up to oldestLoadedKey
            if (!cont.querySelector(`[data-msg-id="${targetMsgId}"]`) && orionState.currentChatId === chatId && openToken === window._chatSwitchToken) {
                try {
                    const rangeQuery = oldestLoadedKey
                        ? query(ref(db, msgBasePath), orderByKey(), startAt(targetMsgId), endBefore(oldestLoadedKey))
                        : query(ref(db, msgBasePath), orderByKey(), startAt(targetMsgId));
                    const rangeSnap = await get(rangeQuery);
                    if (orionState.currentChatId !== chatId || openToken !== window._chatSwitchToken) return false;
                    const rangeItems = [];
                    let minRangeKey = null;
                    rangeSnap.forEach(child => {
                        if (child.key && child.val()) {
                            rangeItems.push({ id: child.key, data: child.val() });
                            if (!minRangeKey || child.key < minRangeKey) minRangeKey = child.key;
                        }
                    });
                    rangeItems.sort(window.compareMessages);

                    let prevSender = null;
                    for (const item of rangeItems) {
                        const msg = item.data;
                        cacheEntry.messages.set(item.id, msg);
                        if (msg && (msg.type === 'poll' || msg.poll)) {
                            window.watchPollLive(chatId, item.id);
                        }
                        if (!cont.querySelector(`[data-msg-id="${item.id}"]`)) {
                            const senderUid = msg.sender_id || msg.sender;
                            const isConsecutive = Boolean(prevSender && prevSender === senderUid);
                            const el = buildMessageElement(item.id, msg, isConsecutive);
                            window.insertMessageInOrder(cont, el);
                        }
                        prevSender = msg.sender_id || msg.sender;
                    }

                    if (minRangeKey && (!oldestLoadedKey || minRangeKey < oldestLoadedKey)) {
                        oldestLoadedKey = minRangeKey;
                        cacheEntry.oldestLoadedKey = minRangeKey;
                        const olderProbe = await get(query(ref(db, msgBasePath), orderByKey(), endBefore(minRangeKey), limitToLast(1)));
                        hasMoreMessages = olderProbe.exists();
                        cacheEntry.hasMore = hasMoreMessages;
                        cacheEntry.hasMoreMessages = hasMoreMessages;
                        loadOlderBtn.style.display = hasMoreMessages ? 'inline-flex' : 'none';
                    }
                    if (rangeItems.length > 0) {
                        const oldestTs = Number(rangeItems[0].data?.timestamp || 0);
                        if (oldestTs > 0 && (!oldestLoadedTimestamp || oldestTs < oldestLoadedTimestamp)) {
                            oldestLoadedTimestamp = oldestTs;
                            cacheEntry.oldestLoadedTimestamp = oldestTs;
                        }
                        cont.querySelectorAll('.msg-wrapper[data-msg-id]').forEach(el => window.updateMessageGrouping(el));
                        window.syncDateDividers(cont);
                    }
                } catch (jumpErr) {
                    console.warn('[SearchJump] Error loading range to message:', jumpErr);
                }
            }

            const finalEl = cont.querySelector(`[data-msg-id="${targetMsgId}"]`);
            if (finalEl) return pulseHighlight(finalEl);
            return false;
        }
    };

    // Two separate scroll flags:
    //   - isAtBottom: true when within <= 30px (re-armed at <= 24px, jump button, open, or send)
    //   - initialPinActive: true ONLY during the first 2500ms after opening a chat until
    //     timer expires OR the very first user scroll-up / pointer interaction disarms it.
    let lastObservedScrollTop = cont.scrollTop;
    let lastObservedScrollHeight = cont.scrollHeight;
    let lastContainerHeight = cont.clientHeight;
    let touchStartY = null;
    let initialPinTimer = null;
    let userCanceledInitialPin = false;
    setPinnedToBottom(!cont.querySelector('.chat-unread-divider'));
    orionState.isProgrammaticScroll = false;
    let mediaResizeObserver = null;
    let observedChildrenSet = null;
    let feedMutationObserver = null;

    const isNearBottom = (el, threshold = STICKY_BOTTOM_THRESHOLD_PX) => {
        if (!el) return true;
        return getDistanceFromBottom(el) <= threshold;
    };

    const disconnectInitialPinObservers = () => {
        if (initialPinTimer) {
            clearTimeout(initialPinTimer);
            initialPinTimer = null;
        }
        if (feedMutationObserver) {
            try { feedMutationObserver.disconnect(); } catch (_) {}
            feedMutationObserver = null;
        }
        if (mediaResizeObserver) {
            try { mediaResizeObserver.disconnect(); } catch (_) {}
            mediaResizeObserver = null;
        }
        if (observedChildrenSet) {
            observedChildrenSet.clear();
            observedChildrenSet = null;
        }
    };

    const disarmInitialPin = (fromUser = false) => {
        if (fromUser) userCanceledInitialPin = true;
        orionState.initialPinActive = false;
        if (window._activeInitialPinDisarmFn === disarmInitialPin) {
            window._activeInitialPinDisarmFn = null;
        }
        disconnectInitialPinObservers();
    };

    const snapFeedIfInitialPin = () => {
        if (orionState.currentChatId !== chatId || openToken !== window._chatSwitchToken) return;
        if (!orionState.initialPinActive || userCanceledInitialPin) return;
        if (orionState.isJumpingToPinned || isLoadingOlderMessages) return;
        scrollMessagesToBottom({ force: true, smooth: false });
        lastObservedScrollTop = cont.scrollTop;
        lastObservedScrollHeight = cont.scrollHeight;
        cacheEntry.scrollTop = null;
        orionState.unreadBelowCount = 0;
    };

    const armInitialPinWindow = () => {
        if (userCanceledInitialPin) return;
        disconnectInitialPinObservers();
        orionState.initialPinActive = true;
        window._activeInitialPinDisarmFn = disarmInitialPin;

        if (typeof ResizeObserver !== 'undefined') {
            observedChildrenSet = new Set();
            mediaResizeObserver = new ResizeObserver(() => {
                if (orionState.currentChatId !== chatId || openToken !== window._chatSwitchToken) return;
                if (!orionState.initialPinActive || userCanceledInitialPin) {
                    disconnectInitialPinObservers();
                    return;
                }
                const nextHeight = cont.scrollHeight;
                if (nextHeight !== lastObservedScrollHeight) {
                    lastObservedScrollHeight = nextHeight;
                    snapFeedIfInitialPin();
                } else {
                    const dist = cont.scrollHeight - cont.scrollTop - cont.clientHeight;
                    if (dist > 2) {
                        snapFeedIfInitialPin();
                    }
                }
            });
            mediaResizeObserver.observe(cont);
            const observeChildEl = (node) => {
                if (mediaResizeObserver && observedChildrenSet && node && node.nodeType === 1 && !observedChildrenSet.has(node)) {
                    observedChildrenSet.add(node);
                    mediaResizeObserver.observe(node);
                }
            };
            Array.from(cont.children).forEach(observeChildEl);
            if (typeof MutationObserver !== 'undefined') {
                feedMutationObserver = new MutationObserver((mutations) => {
                    if (!orionState.initialPinActive || userCanceledInitialPin) {
                        disconnectInitialPinObservers();
                        return;
                    }
                    for (const m of mutations) {
                        m.addedNodes.forEach(observeChildEl);
                        m.removedNodes.forEach((node) => {
                            if (mediaResizeObserver && observedChildrenSet && node && node.nodeType === 1 && observedChildrenSet.has(node)) {
                                observedChildrenSet.delete(node);
                                try { mediaResizeObserver.unobserve(node); } catch (_) {}
                            }
                        });
                    }
                    if (cont.scrollHeight > lastObservedScrollHeight) {
                        lastObservedScrollHeight = cont.scrollHeight;
                        snapFeedIfInitialPin();
                    }
                });
                feedMutationObserver.observe(cont, { childList: true });
            }
        }

        initialPinTimer = setTimeout(() => {
            if (orionState.currentChatId === chatId && openToken === window._chatSwitchToken) {
                disarmInitialPin(false);
            }
        }, 2500);
    };

    // Instant cancel on genuine upward user scroll intent (capture phase so swipes over videos also register)
    const onFeedWheel = (e) => {
        if (orionState.currentChatId !== chatId || openToken !== window._chatSwitchToken) return;
        if (e && e.deltaY < 0) {
            cancelKeyboardAutoScrollTimers();
            const dist = cont.scrollHeight - cont.scrollTop - cont.clientHeight;
            if (dist > 60 || cont.scrollHeight > cont.clientHeight + 20) {
                setPinnedToBottom(false);
            }
            disarmInitialPin(true);
            setPinnedToBottom(false);
        }
    };
    const onFeedTouchStart = (e) => {
        if (orionState.currentChatId !== chatId || openToken !== window._chatSwitchToken) return;
        const t = e?.touches?.[0];
        touchStartY = t ? t.clientY : null;
    };
    const onFeedTouchMove = (e) => {
        if (orionState.currentChatId !== chatId || openToken !== window._chatSwitchToken) return;
        const t = e?.touches?.[0];
        if (!t) return;
        if (touchStartY !== null && t.clientY > touchStartY + 18) {
            // Finger moving DOWN = scrolling UP toward older messages
            cancelKeyboardAutoScrollTimers();
            disarmInitialPin(true);
            setPinnedToBottom(false);
        }
    };
    const onFeedTouchEnd = () => {
        touchStartY = null;
    };
    const onFeedPointerDown = () => {
        // Avoid falsely unpinning bottom auto-scroll on casual mouse clicks near the edge
    };
    const onFeedKeyScroll = (e) => {
        if (orionState.currentChatId !== chatId || openToken !== window._chatSwitchToken) return;
        if (e.key === 'ArrowUp' || e.key === 'PageUp' || e.key === 'Home') {
            cancelKeyboardAutoScrollTimers();
            disarmInitialPin(true);
            setPinnedToBottom(false);
        }
    };

    cont.addEventListener('wheel', onFeedWheel, { passive: true, capture: true });
    cont.addEventListener('touchstart', onFeedTouchStart, { passive: true, capture: true });
    cont.addEventListener('touchmove', onFeedTouchMove, { passive: true, capture: true });
    cont.addEventListener('touchend', onFeedTouchEnd, { passive: true, capture: true });
    cont.addEventListener('pointerdown', onFeedPointerDown, { passive: true, capture: true });
    cont.addEventListener('keydown', onFeedKeyScroll, { passive: true });

    // Arm initial pin immediately unless jumping to an unread divider
    if (!cont.querySelector('.chat-unread-divider')) {
        armInitialPinWindow();
    } else {
        disarmInitialPin(false);
    }

    // Smart auto-scroll, top pagination auto-load & Jump-to-bottom listener
    const onChatScroll = () => {
        if (orionState.currentChatId !== chatId || openToken !== window._chatSwitchToken) return;
        window.Orion?.pauseAmbientEffects?.('scroll', 180);
        const currentScrollTop = cont.scrollTop;
        const curClientHeight = cont.clientHeight;
        const containerShrank = curClientHeight < lastContainerHeight - 4;
        lastContainerHeight = curClientHeight;
        const distFromBottom = getDistanceFromBottom(cont);

        if (orionState.isProgrammaticScroll) {
            lastObservedScrollTop = currentScrollTop;
            lastObservedScrollHeight = cont.scrollHeight;
            return;
        }

        if (containerShrank && isPinnedToBottom) {
            // Never let keyboard resize or composer clearance changes falsely unpin sticky-bottom
            scheduleKeyboardBottomPin();
        } else {
            const nextPinned = distFromBottom <= STICKY_BOTTOM_THRESHOLD_PX;
            if (!nextPinned && isPinnedToBottom) {
                disarmInitialPin(true);
            }
            setPinnedToBottom(nextPinned);
            if (nextPinned) {
                orionState.unreadBelowCount = 0;
            }
        }

        lastObservedScrollTop = currentScrollTop;
        lastObservedScrollHeight = cont.scrollHeight;
        cacheEntry.scrollTop = isPinnedToBottom ? null : currentScrollTop;

        // Update floating ↓ button visibility directly inside scroll (distanceFromBottom > 200)
        const jumpBtn = document.getElementById('jump-to-bottom-btn');
        if (jumpBtn) {
            updateJumpToBottomButton(distFromBottom <= 200 && orionState.unreadBelowCount === 0);
        } else {
            updateJumpToBottomButton();
        }

        if (initialLoadDone && hasMoreMessages && !isLoadingOlderMessages && currentScrollTop <= 80 && cont.scrollHeight > cont.clientHeight + 40) {
            loadOlderMessages();
        }

        if (!orionState.isJumpingToPinned && cont.scrollHeight > cont.clientHeight + 20) {
            if (distFromBottom <= STICKY_BOTTOM_THRESHOLD_PX) {
                resetPinnedCycleToLatest();
            }
        }
    };
    cont.addEventListener('scroll', onChatScroll, { passive: true });
    window.registerChatCleanup(() => {
        cont.removeEventListener('scroll', onChatScroll);
        cont.removeEventListener('wheel', onFeedWheel, { capture: true });
        cont.removeEventListener('touchstart', onFeedTouchStart, { capture: true });
        cont.removeEventListener('touchmove', onFeedTouchMove, { capture: true });
        cont.removeEventListener('touchend', onFeedTouchEnd, { capture: true });
        cont.removeEventListener('pointerdown', onFeedPointerDown, { capture: true });
        cont.removeEventListener('keydown', onFeedKeyScroll);
        disarmInitialPin(false);
    });

    const msgQuery = query(ref(db, msgBasePath), orderByKey(), limitToLast(CHAT_PAGE_SIZE));

    const markMessageViewedIfNeeded = (msgId, senderUid) => {
        if (!isSystemChannelId(chatId) && !isSavedMessages && senderUid !== auth.currentUser?.uid && !viewedMessagesInSession.has(msgId)) {
            viewedMessagesInSession.add(msgId);
            update(ref(db, `messages/${chatId}/${msgId}`), {
                [`viewedBy/${auth.currentUser.uid}`]: true
            }).catch(() => {});
        }
    };

    const attachLiveMessageListeners = () => {
        if (orionState.currentChatId !== chatId || openToken !== window._chatSwitchToken) return;

        const addedOff = onChildAdded(msgQuery, (snap) => {
            if (orionState.currentChatId !== chatId || openToken !== window._chatSwitchToken) return;
            const msgId = snap.key;
            const msgData = snap.val();
            if (!msgId || !msgData) return;

            if (window.Orion?.isMessageClearedForUser?.(chatId, msgData)) {
                return;
            }

            clearChatSkeleton(cont);
            clearChatEmptyState(cont);

            const prevCached = cacheEntry.messages.get(msgId);
            cacheEntry.messages.set(msgId, msgData);

            const msgTs = Number(msgData.timestamp || 0);
            if (oldestLoadedKey === null || msgId < oldestLoadedKey) {
                oldestLoadedKey = msgId;
                cacheEntry.oldestLoadedKey = msgId;
            }
            if (!oldestLoadedTimestamp || (msgTs > 0 && msgTs < oldestLoadedTimestamp)) {
                oldestLoadedTimestamp = msgTs;
                cacheEntry.oldestLoadedTimestamp = msgTs;
            }

            const senderUid = msgData.sender_id || msgData.sender;
            const existingEl = cont.querySelector(`[data-msg-id="${msgId}"]`);

            if (existingEl) {
                const wasPending = existingEl.classList.contains('msg-pending') || existingEl.classList.contains('msg-failed');
                existingEl.classList.remove('msg-pending', 'msg-failed');
                existingEl.querySelectorAll('.msg-failed-indicator').forEach(ind => ind.remove());
                if (msgData.timestamp !== undefined && msgData.timestamp !== null && !msgData.poll) {
                    existingEl.dataset.timestamp = String(msgData.timestamp);
                }
                existingEl.dataset.senderId = senderUid;
                existingEl.dataset.hasReply = (msgData.reply_to || msgData.replyTo) ? '1' : '0';
                existingEl.dataset.isSpecial = (msgData.gameId || msgData.gameInvite || msgData.isGameInvite || msgData.poll || msgData.type === 'system' || senderUid === 'system') ? '1' : '0';
                window.updateMessageGrouping(existingEl);
                if (existingEl.nextElementSibling && existingEl.nextElementSibling.dataset?.msgId) {
                    window.updateMessageGrouping(existingEl.nextElementSibling);
                }
                const tsEl = existingEl.querySelector('.msg-timestamp');
                if (tsEl) {
                    tsEl.innerHTML = buildMessageTimestampHtml(msgData);
                    if (window.twemoji) twemoji.parse(tsEl);
                }
                if (!wasPending && prevCached && (
                    prevCached.text !== msgData.text ||
                    prevCached.edited_at !== msgData.edited_at ||
                    JSON.stringify(prevCached.reactions || null) !== JSON.stringify(msgData.reactions || null) ||
                    JSON.stringify(prevCached.poll || null) !== JSON.stringify(msgData.poll || null)
                )) {
                    patchMessageElementInPlace(existingEl, msgId, msgData);
                }
                lastSenderId = senderUid;
                return;
            }

            // Measure shouldAutoScroll strictly BEFORE inserting new message DOM!
            const myUid = auth.currentUser?.uid;
            const isOwnMessage = Boolean(senderUid && senderUid === myUid);
            const shouldAutoScroll = isOwnMessage || isPinnedToBottom || getDistanceFromBottom(cont) <= STICKY_BOTTOM_THRESHOLD_PX;
            const isIncomingFromOther = Boolean(senderUid && senderUid !== myUid);

            if (!initialLoadDone || !isIncomingFromOther || window.isActivelyReadingChat(chatId)) {
                markMessageViewedIfNeeded(msgId, senderUid);
                if (initialLoadDone && isIncomingFromOther && window.isActivelyReadingChat(chatId)) {
                    window.markChatAsRead(chatId);
                    if (msgTs > 0) saveChatLastReadTimestamp(chatId, msgTs);
                }
            } else {
                if (!isSystemChannelId(chatId)) {
                    let pendingSet = pendingViewedMessagesByChat.get(chatId);
                    if (!pendingSet) {
                        pendingSet = new Set();
                        pendingViewedMessagesByChat.set(chatId, pendingSet);
                    }
                    pendingSet.add(msgId);
                }
                window.markChatAsUnreadLocal(chatId);
            }

            const isConsecutive = Boolean(lastSenderId && senderUid === lastSenderId);
            const msgEl = buildMessageElement(msgId, msgData, isConsecutive, { isLive: Boolean(initialLoadDone), eagerMedia: true });
            window.insertMessageInOrder(cont, msgEl);
            window.updateMessageGrouping(msgEl);
            let nextMsgEl = msgEl.nextElementSibling;
            while (nextMsgEl && (!nextMsgEl.dataset || !nextMsgEl.dataset.msgId)) {
                nextMsgEl = nextMsgEl.nextElementSibling;
            }
            if (nextMsgEl) {
                window.updateMessageGrouping(nextMsgEl);
            }
            window.syncDateDividers(cont);
            if (typeof window.syncRecentMessageFlags === 'function') window.syncRecentMessageFlags(cont);

            lastSenderId = senderUid;

            if (initialLoadDone && senderUid !== auth.currentUser?.uid && !window.Orion?.isUserBlocked?.(senderUid)) {
                if (typeof window.shouldPlaySoundForIncomingMessage !== 'function' || window.shouldPlaySoundForIncomingMessage(chatId, msgData)) {
                    window.playOrionSound('incoming');
                }
                maybeDispatchNativeChatNotification({
                    chatId,
                    msgId,
                    msgData,
                    senderName: msgData?.sender_name || msgData?.senderName || currentChatMemberNames.get(senderUid) || 'Someone'
                }).catch(() => {});
                // Auto-read incoming /tts messages in the currently open, unmuted chat
                if (
                    msgData?.tts === true &&
                    msgData?.text &&
                    chatId === orionState.currentChatId &&
                    senderUid !== auth?.currentUser?.uid &&
                    window.isOrionTtsAutoPlayEnabled?.() &&
                    (typeof window.getEffectiveChatNotificationPref !== 'function' || window.getEffectiveChatNotificationPref(chatId)?.mode !== 'muted')
                ) {
                    const spkName = msgData.sender_name || msgData.senderName || currentChatMemberNames.get(senderUid) || 'Someone';
                    window.readOrionMessageAloud?.(`${spkName} says: ${msgData.text}`);
                }
            }

            if (shouldAutoScroll) {
                cacheEntry.scrollTop = null;
                orionState.unreadBelowCount = 0;
                scrollMessagesToBottom({ force: true, smooth: false });
                lastObservedScrollTop = cont.scrollTop;
                lastObservedScrollHeight = cont.scrollHeight;
                // Re-pin if any newly appended image/poster/thumbnail grows height after decode
                msgEl.querySelectorAll('img, video').forEach((mediaEl) => {
                    if (mediaEl.tagName === 'IMG' && mediaEl.complete) return;
                    const onMediaReady = () => {
                        if (isPinnedToBottom && orionState.currentChatId === chatId && openToken === window._chatSwitchToken) {
                            scrollMessagesToBottom({ force: false, smooth: false });
                        }
                    };
                    if (mediaEl.tagName === 'IMG') {
                        mediaEl.addEventListener('load', onMediaReady, { once: true });
                    } else {
                        mediaEl.addEventListener('loadedmetadata', onMediaReady, { once: true });
                        mediaEl.addEventListener('loadeddata', onMediaReady, { once: true });
                    }
                });
                updateJumpToBottomButton(true);
            } else {
                orionState.unreadBelowCount++;
                updateJumpToBottomButton();
            }
            updateInputButtons();
        });
        window.registerChatCleanup(addedOff);

        const changedOff = onChildChanged(msgQuery, (snap) => {
            if (orionState.currentChatId !== chatId || openToken !== window._chatSwitchToken) return;
            cacheEntry.messages.set(snap.key, snap.val());
            const existingEl = cont.querySelector(`[data-msg-id="${snap.key}"]`);
            if (existingEl) {
                patchMessageElementInPlace(existingEl, snap.key, snap.val());
            }
        });
        window.registerChatCleanup(changedOff);

        const removedOff = onChildRemoved(msgQuery, async (snap) => {
            const removedId = snap.key;
            const activeChat = orionState.currentChatId;
            if (!removedId || activeChat !== chatId || openToken !== window._chatSwitchToken) return;

            try {
                const checkBasePath = getChatMessagesBasePath(activeChat);
                const checkSnap = checkBasePath
                    ? await get(ref(db, `${checkBasePath}/${removedId}`))
                    : { exists: () => false };
                if (checkSnap.exists()) {
                    // Message was NOT deleted — it only slid out of the limitToLast(60) window.
                    // Keep it visible in the chat! If it's a poll, attach live poll sync so it keeps working.
                    const msgData = checkSnap.val();
                    if (msgData) {
                        cacheEntry.messages.set(removedId, msgData);
                        if (msgData.type === 'poll' || msgData.poll) {
                            window.watchPollLive(activeChat, removedId);
                        }
                    }
                    return;
                }
            } catch (e) {
                return;
            }

            // Truly deleted from Firebase -> remove from DOM and cache
            if (orionState.currentChatId !== activeChat || openToken !== window._chatSwitchToken) return;
            cacheEntry.messages.delete(removedId);
            const unsub = activeLobbyCardUnsubs.get(removedId);
            if (typeof unsub === 'function') {
                unsub();
                activeLobbyCardUnsubs.delete(removedId);
            }
            const existingEl = cont.querySelector(`[data-msg-id="${removedId}"]`);
            if (existingEl) {
                let nextEl = existingEl.nextElementSibling;
                while (nextEl && (!nextEl.dataset || !nextEl.dataset.msgId)) {
                    nextEl = nextEl.nextElementSibling;
                }
                existingEl.remove();
                if (nextEl) window.updateMessageGrouping(nextEl);
                window.syncDateDividers(cont);
                if (!cont.querySelector('[data-msg-id]')) {
                    showChatEmptyState(cont);
                }
            }
        });
        window.registerChatCleanup(removedOff);

        orionState.activeMessagesOff = () => {
            addedOff();
            changedOff();
            removedOff();
            cont.removeEventListener('scroll', onChatScroll);
        };
    };

    if (isCacheHit || pooledView) {
        // Attach listeners strictly AFTER cache-hit DOM swap & scroll restoration
        attachLiveMessageListeners();
        try {
            const initialSnap = await get(msgQuery);
            if (orionState.currentChatId !== chatId || openToken !== window._chatSwitchToken) return;
            const serverKeys = new Set();
            const serverItems = [];
            initialSnap.forEach(child => {
                serverKeys.add(child.key);
                serverItems.push({ id: child.key, data: child.val() });
            });
            serverItems.sort(window.compareMessages);
            const oldestServerItem = serverItems[0] || null;
            hasMoreMessages = cacheEntry.messages.size <= serverKeys.size
                ? initialSnap.size >= CHAT_PAGE_SIZE
                : Boolean(cacheEntry.hasMoreMessages ?? cacheEntry.hasMore);
            cacheEntry.hasMore = hasMoreMessages;
            cacheEntry.hasMoreMessages = hasMoreMessages;
            loadOlderBtn.style.display = hasMoreMessages ? 'inline-flex' : 'none';

            // Reconcile any messages deleted from the recent window while viewing another tab,
            // and attach live poll watchers to any cached older polls outside the live window
            let prunedAny = false;
            if (oldestServerItem) {
                Array.from(cacheEntry.messages.entries()).forEach(([cachedKey, cachedData]) => {
                    if (
                        !serverKeys.has(cachedKey) &&
                        window.compareMessages({ id: cachedKey, data: cachedData }, oldestServerItem) >= 0
                    ) {
                        cacheEntry.messages.delete(cachedKey);
                        const staleEl = cont.querySelector(`[data-msg-id="${cachedKey}"]`);
                        if (staleEl && !staleEl.classList.contains('msg-pending') && !staleEl.classList.contains('msg-failed')) {
                            staleEl.remove();
                            prunedAny = true;
                        }
                    } else if (!serverKeys.has(cachedKey) && cachedData && (cachedData.type === 'poll' || cachedData.poll)) {
                        window.watchPollLive(chatId, cachedKey);
                    }
                });
            }
            if (prunedAny) {
                cont.querySelectorAll('.msg-wrapper[data-msg-id]').forEach(el => window.updateMessageGrouping(el));
                window.syncDateDividers(cont);
                if (!cont.querySelector('[data-msg-id]')) {
                    showChatEmptyState(cont);
                }
            }
        } catch (err) {
            console.warn('[Chat] Cache reconciliation check error:', err);
        }
        updateInputButtons();
        if (typeof window.renderPendingMessagesForChat === 'function') {
            window.renderPendingMessagesForChat(chatId);
        }
        return;
    }

    // Cache Miss: Wait for initial limitToLast(50) batch and render atomically in one DocumentFragment
    let didRenderUnreadDivider = false;
    try {
        const initialSnap = await get(msgQuery);
        if (orionState.currentChatId !== chatId || openToken !== window._chatSwitchToken) return;

        const batch = [];
        let batchMinKey = null;
        initialSnap.forEach(child => {
            if (child.key && child.val()) {
                batch.push({ id: child.key, data: child.val() });
                if (!batchMinKey || child.key < batchMinKey) {
                    batchMinKey = child.key;
                }
            }
        });
        batch.sort(window.compareMessages);

        clearChatSkeleton(cont);

        hasMoreMessages = batch.length >= CHAT_PAGE_SIZE;
        cacheEntry.hasMore = hasMoreMessages;
        cacheEntry.hasMoreMessages = hasMoreMessages;
        loadOlderBtn.style.display = hasMoreMessages ? 'inline-flex' : 'none';

        if (batch.length === 0) {
            cont.replaceChildren(loadOlderBtn);
            showChatEmptyState(cont);
        } else {
            oldestLoadedKey = batchMinKey || batch[0].id;
            oldestLoadedTimestamp = Number(batch[0].data?.timestamp || 0);
            cacheEntry.oldestLoadedKey = oldestLoadedKey;
            cacheEntry.oldestLoadedTimestamp = oldestLoadedTimestamp;

            const myUid = auth.currentUser?.uid;
            const firstUnreadId = findFirstUnreadMessageId(batch, myUid, prevLastReadTs, wasUnreadOnOpen);

            const frag = document.createDocumentFragment();
            frag.appendChild(loadOlderBtn);
            let prevSender = null;

            for (let i = 0; i < batch.length; i++) {
                const item = batch[i];
                const msgData = item.data;
                if (!item.id || !msgData) continue;
                if (window.Orion?.isMessageClearedForUser?.(chatId, msgData)) continue;
                cacheEntry.messages.set(item.id, msgData);
                const senderUid = msgData.sender_id || msgData.sender;
                markMessageViewedIfNeeded(item.id, senderUid);
                const isRecentEager = i >= batch.length - 8;
                const el = buildMessageElement(item.id, msgData, Boolean(prevSender && prevSender === senderUid), { eagerMedia: isRecentEager });
                prevSender = senderUid;
                lastSenderId = senderUid;
                frag.appendChild(el);
            }

            cont.replaceChildren(frag);
            cont.querySelectorAll('.msg-wrapper[data-msg-id]').forEach(el => window.updateMessageGrouping(el));
            if (typeof window.syncRecentMessageFlags === 'function') window.syncRecentMessageFlags(cont);

            if (firstUnreadId) {
                const targetUnreadEl = cont.querySelector(`[data-msg-id="${firstUnreadId}"]`);
                const dividerEl = targetUnreadEl ? renderUnreadMessagesDividerBefore(cont, targetUnreadEl) : null;
                window.syncDateDividers(cont);
                if (dividerEl) {
                    didRenderUnreadDivider = true;
                    cont.scrollTop = Math.max(0, dividerEl.offsetTop - 52);
                }
            } else {
                window.syncDateDividers(cont);
            }
        }
    } catch (err) {
        clearChatSkeleton(cont);
        console.warn('[Chat] Initial batch sync check error:', err);
    }

    if (orionState.currentChatId !== chatId || openToken !== window._chatSwitchToken) return;
    initialLoadDone = true;
    if (didRenderUnreadDivider) {
        disarmInitialPin(false);
        const pinnedAfterUnread = window.isUserNearBottom();
        if (typeof window.setOrionIsAtBottom === 'function') window.setOrionIsAtBottom(pinnedAfterUnread);
        else orionState.userPinnedToBottom = pinnedAfterUnread;
        cacheEntry.scrollTop = pinnedAfterUnread ? null : cont.scrollTop;
        orionState.unreadBelowCount = 0;
        updateJumpToBottomButton();
    } else if (!userCanceledInitialPin) {
        if (typeof window.setOrionIsAtBottom === 'function') window.setOrionIsAtBottom(true);
        else orionState.userPinnedToBottom = true;
        cacheEntry.scrollTop = null;
        orionState.unreadBelowCount = 0;
        cont.scrollTop = cont.scrollHeight;
        lastObservedScrollTop = cont.scrollTop;
        lastObservedScrollHeight = cont.scrollHeight;
        updateJumpToBottomButton(true);
        armInitialPinWindow();
        const latestTs = getLatestLoadedMessageTimestamp(cacheEntry, cont);
        if (latestTs > 0) saveChatLastReadTimestamp(chatId, latestTs);
    }
    updateInputButtons();
    attachLiveMessageListeners();
    if (typeof window.renderPendingMessagesForChat === 'function') {
        window.renderPendingMessagesForChat(chatId);
    }
}

async function syncGroupMemberCount(groupId) {
    if (!groupId) return null;
    try {
        const [groupMembersSnap, groupChatsSnap] = await Promise.all([
            get(ref(db, `groups/${groupId}/members`)),
            get(query(ref(db, 'chats'), orderByChild('groupId'), equalTo(groupId)))
        ]);
        const rawGroupMembers = groupMembersSnap.val() || {};
        const activeUids = new Set(
            Object.keys(rawGroupMembers).filter(uid => Boolean(rawGroupMembers[uid]))
        );

        const channelIds = [];
        groupChatsSnap.forEach(cSnap => {
            if (cSnap.key) channelIds.push(cSnap.key);
        });
        if (channelIds.length > 0) {
            const channelMemberSnaps = await Promise.all(
                channelIds.map(cid => get(ref(db, `members/${cid}`)))
            );
            const missingGroupMemberUpdates = {};
            channelMemberSnaps.forEach(mSnap => {
                const mMap = mSnap.val() || {};
                Object.keys(mMap).forEach(uid => {
                    if (mMap[uid] && !activeUids.has(uid)) {
                        activeUids.add(uid);
                        if (!rawGroupMembers[uid]) {
                            missingGroupMemberUpdates[`/groups/${groupId}/members/${uid}`] = true;
                        }
                    }
                });
            });
            if (Object.keys(missingGroupMemberUpdates).length > 0) {
                await update(ref(db), missingGroupMemberUpdates).catch(() => {});
            }
        }

        const count = activeUids.size;
        await set(ref(db, `groups/${groupId}/memberCount`), count);
        return count;
    } catch (err) {
        console.warn('[GroupCount] syncGroupMemberCount error:', err);
        return null;
    }
}

window.syncGroupMemberCount = syncGroupMemberCount;

function formatInviteCardStats(memberCount, channelCount) {
    const parts = [];
    if (Number.isFinite(memberCount) && memberCount > 0) {
        parts.push(memberCount === 1 ? '1 member' : `${memberCount} members`);
    }
    if (Number.isFinite(channelCount) && channelCount > 1) {
        parts.push(`${channelCount} channels`);
    }
    return parts.join(' · ');
}

async function resolveGroupInviteTarget(inviteCode) {
    const cleanCode = String(inviteCode || '').trim();
    if (!cleanCode) return null;

    let primaryChatId = null;
    let primaryChatData = null;
    let groupId = null;
    let groupData = null;
    const channelMap = new Map();

    const chatSnap = await get(ref(db, `chats/${cleanCode}`));
    if (chatSnap.exists()) {
        primaryChatId = cleanCode;
        primaryChatData = chatSnap.val();
        groupId = primaryChatData?.groupId || null;
        channelMap.set(primaryChatId, primaryChatData);
    } else {
        groupId = cleanCode;
    }

    const isBetaInvite = isBetaChatOrGroup(cleanCode, primaryChatData) || groupId === BETA_TESTS_GROUP_ID;
    if (isBetaInvite && !Orion.isBetaUser?.()) {
        const err = new Error('This is a private Beta group — an Admin must add you to Beta Testers first.');
        err.code = 'PRIVATE_BETA_GROUP';
        throw err;
    }

    if (groupId) {
        let groupSnap = null;
        let groupChatsSnap = null;
        try {
            [groupSnap, groupChatsSnap] = await Promise.all([
                get(ref(db, `groups/${groupId}`)),
                get(query(ref(db, 'chats'), orderByChild('groupId'), equalTo(groupId)))
            ]);
        } catch (err) {
            console.error('[GroupInvite] Firebase error loading group invite:', { inviteCode: cleanCode, groupId, err });
            if (isBetaInvite || String(err?.code || err?.message || '').toUpperCase().includes('PERMISSION_DENIED')) {
                if (isBetaInvite) {
                    const betaErr = new Error('This is a private Beta group — an Admin must add you to Beta Testers first.');
                    betaErr.code = 'PRIVATE_BETA_GROUP';
                    throw betaErr;
                }
            }
            throw err;
        }
        groupData = groupSnap?.val() || null;
        groupChatsSnap?.forEach(cSnap => {
            if (cSnap.key && cSnap.val()) {
                channelMap.set(cSnap.key, cSnap.val());
            }
        });
    }

    if (channelMap.size === 0) return null;

    const channels = Array.from(channelMap.entries()).map(([chatId, data]) => ({ chatId, data }));
    channels.sort((a, b) => {
        const aMain = String(a.data?.title || '').trim().toLowerCase() === 'main' ? 0 : 1;
        const bMain = String(b.data?.title || '').trim().toLowerCase() === 'main' ? 0 : 1;
        if (aMain !== bMain) return aMain - bMain;
        return Number(a.data?.timestamp || 0) - Number(b.data?.timestamp || 0);
    });

    if (!primaryChatId || !channelMap.has(primaryChatId)) {
        primaryChatId = channels[0].chatId;
        primaryChatData = channels[0].data;
    }

    const activeGroupMembers = groupData?.members
        ? Object.keys(groupData.members).filter(uid => Boolean(groupData.members[uid]))
        : [];
    const storedMemberCount = Number.isFinite(Number(groupData?.memberCount)) && Number(groupData.memberCount) > 0
        ? Number(groupData.memberCount)
        : null;

    let memberCount = activeGroupMembers.length > 0 ? activeGroupMembers.length : storedMemberCount;
    if (!memberCount) {
        const unionMemberUids = new Set();
        const channelMemberSnaps = await Promise.all(
            channels.map(c => get(ref(db, `members/${c.chatId}`)).catch(() => null))
        );
        channelMemberSnaps.forEach(mSnap => {
            const mMap = mSnap?.val?.() || {};
            Object.keys(mMap).forEach(uid => {
                if (mMap[uid]) unionMemberUids.add(uid);
            });
        });
        if (unionMemberUids.size > 0) {
            memberCount = unionMemberUids.size;
        } else if (storedMemberCount) {
            memberCount = storedMemberCount;
        } else {
            memberCount = null;
        }
    }

    const displayName = (groupData?.name || primaryChatData?.groupTitle || primaryChatData?.title || 'Group');
    const avatarPic = groupData?.profilePic || primaryChatData?.profilePic || '';
    const isChannel = Boolean(primaryChatData?.isChannel && !groupId);

    return {
        inviteCode: cleanCode,
        groupId,
        groupData,
        primaryChatId,
        primaryChatData,
        primaryTitle: primaryChatData?.title || displayName,
        displayName,
        avatarPic,
        isChannel,
        channels,
        memberCount
    };
}

async function renderJoinCard(inviteCode, container) {
    const card = document.createElement('div');
    card.className = 'join-card-embed';
    card.innerHTML = `<small style="opacity:0.5">Loading invite...</small>`;
    container.appendChild(card);

    try {
        const myUid = auth.currentUser?.uid;
        if (!myUid) {
            card.innerHTML = `<small style="opacity:0.5">Sign in to view invite.</small>`;
            return;
        }

        const target = await resolveGroupInviteTarget(inviteCode);
        if (!target) {
            card.innerHTML = `<small style="opacity:0.5">Invite link is invalid or expired.</small>`;
            return;
        }

        const userChatChecks = await Promise.all(
            target.channels.map(c => get(ref(db, `user_chats/${myUid}/${c.chatId}`)))
        );
        const hasAllChannels = userChatChecks.every(s => s.exists());
        const isGroupMember = target.groupId
            ? Boolean(target.groupData?.members?.[myUid]) && hasAllChannels
            : hasAllChannels;

        const iconSvg = target.isChannel ? window.getOrionSvg('megaphone', 18) : window.getOrionSvg('users', 18);
        const safeJoinPic = target.avatarPic ? window.toDisplayableDriveImageUrl(target.avatarPic) : '';
        const avatarHtml = safeJoinPic
            ? `<img src="${escapeHTML(safeJoinPic)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)" style="width:40px; height:40px; border-radius:12px; object-fit:cover; flex-shrink:0;">`
            : `<div class="avatar-sm" style="width:40px; height:40px; background:var(--glass-bright); border-radius:12px; border: 1px solid var(--glass-border); display:flex; align-items:center; justify-content:center; flex-shrink:0;">${iconSvg}</div>`;

        const statsText = formatInviteCardStats(target.memberCount, target.channels.length);

        card.innerHTML = `
            <div class="join-card-header">
                ${avatarHtml}
                <div style="display:flex; flex-direction:column; overflow:hidden; flex:1; min-width:0;">
                    <span class="join-card-title">${escapeHTML(target.displayName)}</span>
                    ${statsText ? `<span class="join-card-stats">${escapeHTML(statsText)}</span>` : '<span class="join-card-stats" style="display:none;"></span>'}
                </div>
                <button type="button" class="glass-btn-primary join-card-join-btn">${isGroupMember ? 'Open' : 'Join Group'}</button>
            </div>
        `;

        if (target.groupId) {
            const countUnsub = onValue(ref(db, `groups/${target.groupId}/memberCount`), (countSnap) => {
                if (!card.isConnected) return;
                const liveCount = Number(countSnap.val());
                if (!Number.isFinite(liveCount) || liveCount <= 0) return;
                const statsEl = card.querySelector('.join-card-stats');
                if (!statsEl) return;
                const nextStats = formatInviteCardStats(liveCount, target.channels.length);
                if (nextStats) {
                    statsEl.textContent = nextStats;
                    statsEl.style.display = '';
                } else {
                    statsEl.style.display = 'none';
                }
            });
            if (typeof window.registerChatCleanup === 'function') {
                window.registerChatCleanup(countUnsub);
            }
        }

        const triggerJoinOrOpen = async (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (isGroupMember) {
                openChat(target.primaryChatId, target.primaryTitle);
                return;
            }
            const btn = card.querySelector('.join-card-join-btn');
            if (btn) {
                btn.disabled = true;
                btn.textContent = 'Joining...';
            }
            const ok = await window.joinGroupByInvite(inviteCode, true);
            if (btn) {
                btn.disabled = false;
                btn.textContent = ok ? 'Open' : 'Join Group';
            }
        };

        card.onclick = triggerJoinOrOpen;
        const joinBtn = card.querySelector('.join-card-join-btn');
        if (joinBtn) joinBtn.onclick = triggerJoinOrOpen;
        twemoji.parse(card);
    } catch (e) {
        console.error('[JoinCard] Render invite error:', { inviteCode, error: e });
        if (e?.code === 'PRIVATE_BETA_GROUP' || isBetaChatOrGroup(inviteCode)) {
            card.innerHTML = `<small style="opacity:0.75">This is a private Beta group — an Admin must add you to Beta Testers first.</small>`;
        } else {
            card.innerHTML = `<small style="opacity:0.5">Could not load invite (${escapeHTML(e?.code || e?.message || 'error')}).</small>`;
        }
    }
}

function generateInviteLink(chatId, groupId = null) {
    const resolvedGroupId = groupId || allChatsStore.get(chatId)?.groupId || (orionState.currentChatId === chatId ? orionState.currentChatData?.groupId : null);
    if (resolvedGroupId) {
        syncGroupMemberCount(resolvedGroupId).catch(() => {});
    }
    const inviteCode = resolvedGroupId || chatId;
    return `${window.getOrionPublicOrigin()}/?invite=${encodeURIComponent(inviteCode)}`;
}

window.joinGroupByInvite = async function (inviteCode, skipConfirm = false) {
    const myUid = auth.currentUser?.uid;
    if (!myUid || !inviteCode) return false;

    try {
        const target = await resolveGroupInviteTarget(inviteCode);
        if (!target) {
            showNotification("Invite link is invalid or expired.", "error");
            return false;
        }

        const userChatChecks = await Promise.all(
            target.channels.map(c => get(ref(db, `user_chats/${myUid}/${c.chatId}`)))
        );
        const hasAllChannels = userChatChecks.every(s => s.exists());
        const alreadyInGroupNode = !target.groupId || Boolean(target.groupData?.members?.[myUid]);

        if (hasAllChannels && alreadyInGroupNode) {
            if (target.groupId) {
                syncGroupMemberCount(target.groupId).catch(() => {});
            }
            openChat(target.primaryChatId, target.primaryTitle);
            return true;
        }

        if (!skipConfirm) {
            const confirmed = await showConfirm(
                `Join ${target.isChannel ? 'Channel' : 'Group'}`,
                `Do you want to join "${target.displayName}"?`
            );
            if (!confirmed) return false;
        }

        const existingGroupRole = target.groupId ? target.groupData?.roles?.[myUid] : null;
        const updates = {};

        if (target.groupId) {
            updates[`/groups/${target.groupId}/members/${myUid}`] = true;
            if (!existingGroupRole) {
                updates[`/groups/${target.groupId}/roles/${myUid}`] = 'member';
            }
        }

        const memberSnaps = await Promise.all(
            target.channels.map(c => get(ref(db, `members/${c.chatId}/${myUid}`)))
        );

        target.channels.forEach((c, idx) => {
            updates[`/user_chats/${myUid}/${c.chatId}`] = true;
            const existingMem = memberSnaps[idx]?.val();
            const roleVal = (typeof existingMem === 'object' && existingMem?.role)
                ? existingMem.role
                : (existingGroupRole || 'member');
            updates[`/members/${c.chatId}/${myUid}`] = { role: roleVal };
        });

        await update(ref(db), updates);

        if (target.groupId) {
            await syncGroupMemberCount(target.groupId);
        }

        // Immediately hydrate all channels in the sidebar with zero reload required
        for (const c of target.channels) {
            const existing = allChatsStore.get(c.chatId) || {};
            allChatsStore.set(c.chatId, { ...existing, id: c.chatId, ...c.data });
            await renderChatLink(c.chatId, c.data, myUid);
        }
        if (target.groupId && typeof window.ensureGroupChannelsWatcher === 'function') {
            window.ensureGroupChannelsWatcher(target.groupId);
        }
        updateCategoryBadges(Array.from(allChatsStore.values()));

        showNotification(`Joined "${target.displayName}"!`, "success");
        openChat(target.primaryChatId, target.primaryTitle);
        return true;
    } catch (err) {
        console.error('[JoinGroup] Failed to join group:', { inviteCode, error: err });
        if (err?.code === 'PRIVATE_BETA_GROUP' || isBetaChatOrGroup(inviteCode)) {
            showNotification("This is a private Beta group — an Admin must add you to Beta Testers first.", "error");
        } else {
            showNotification(`Failed to join group: ${err?.message || 'Permission denied or invalid invite.'}`, "error");
        }
        return false;
    }
};

async function handleUrlJoin() {
    const myUid = auth.currentUser?.uid;
    let inviteCode = null;
    let hadUrlParam = false;

    try {
        const searchParams = new URLSearchParams(window.location.search);
        const queryInvite = searchParams.get('invite') || searchParams.get('join');
        if (queryInvite) {
            inviteCode = queryInvite.trim();
            hadUrlParam = true;
            searchParams.delete('invite');
            searchParams.delete('join');
            const remainingSearch = searchParams.toString();
            const nextUrl = window.location.pathname + (remainingSearch ? `?${remainingSearch}` : '') + (window.location.hash || '');
            window.history.replaceState({}, document.title, nextUrl);
        }
    } catch (_) {}

    if (!inviteCode && window.location.hash) {
        const hashMatch = window.location.hash.match(/^#(?:invite|join)=([a-zA-Z0-9_-]+)/i);
        if (hashMatch) {
            inviteCode = hashMatch[1];
            hadUrlParam = true;
        }
    }

    if (!inviteCode) {
        try {
            const pending = sessionStorage.getItem('orion_pending_invite');
            if (pending) inviteCode = pending;
        } catch (_) {}
    }

    if (!inviteCode || !myUid) return;

    try { sessionStorage.removeItem('orion_pending_invite'); } catch (_) {}
    if (hadUrlParam && /^#(?:invite|join)=/i.test(window.location.hash || '')) {
        try {
            window.history.replaceState({}, document.title, window.location.pathname + window.location.search);
        } catch (_) {
            window.location.hash = '';
        }
    }

    await window.joinGroupByInvite(inviteCode, false);
}

window.setChatVisibility = (isPublic) => {
    const modal = document.getElementById('edit-group-modal');
    modal.dataset.isPublic = isPublic;
    document.getElementById('visibility-public').classList.toggle('active', isPublic);
    document.getElementById('visibility-private').classList.toggle('active', !isPublic);
};

document.getElementById('edit-chat-avatar').onclick = () => document.getElementById('chat-pic-input').click();

const editAvatarTrigger = document.getElementById('edit-group-avatar-trigger');

if (editAvatarTrigger) {
    editAvatarTrigger.onclick = (e) => {
        if (e.target?.id !== 'chat-pic-input') document.getElementById('chat-pic-input').click();
    };
}

document.getElementById('chat-pic-input').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (event) => {
        try {
            showNotification("Uploading group picture...", "info");
            const base64 = await downscaleImageDimensions(event.target.result, 200, 200);
            const groupFile = dataUrlToFile(base64, `group_${Date.now()}.jpg`);
            const driveUrl = window.toDisplayableDriveImageUrl(await uploadMediaToDrive(groupFile, 'group_pics'));
            document.getElementById('edit-chat-avatar').innerHTML = `<img src="${escapeHTML(driveUrl)}" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)" style="width:100%; height:100%; border-radius:50%; object-fit:cover;">`;
            document.getElementById('edit-group-modal').dataset.newPic = driveUrl;
            showNotification("Group picture ready — click Save to apply.", "success");
        } catch (err) {
            console.error("Group picture upload error:", err?.message || err);
            showNotification("Failed to upload group picture.", "error");
        }
    };
    reader.readAsDataURL(file);
};

function getGameEmbedVisualMeta(inviteType) {
    if (inviteType === 'uno') {
        return { accentClass: 'is-uno', title: "UNO: Show 'Em No Mercy", iconName: 'gamepad', isBeta: false };
    }
    if (inviteType === 'monopoly') {
        return { accentClass: 'is-monopoly', title: 'Monopoly', iconName: 'crown', isBeta: false };
    }
    if (inviteType === 'spy') {
        return { accentClass: 'is-spy', title: 'Spy', iconName: 'search', isBeta: false };
    }
    if (inviteType === 'wordle') {
        return { accentClass: 'is-arcade', title: 'Word Rush', iconName: 'fileText', isBeta: false };
    }
    if (inviteType === 'doodle') {
        return { accentClass: 'is-arcade', title: 'Doodle Dash', iconName: 'palette', isBeta: false };
    }
    return { accentClass: 'is-arcade', title: 'World Flags', iconName: 'flag', isBeta: false };
}

function buildMiniPlayerChipHtml(playerObj) {
    const rawName = String(playerObj?.name || playerObj?.username || 'Player').trim();
    const initial = escapeHTML((rawName.charAt(0) || '?').toUpperCase());
    const safeName = escapeHTML(rawName);
    const rawAvatar = playerObj?.avatar || playerObj?.profilePic || (playerObj?.uid ? currentChatMemberPics.get(playerObj.uid) : '') || '';
    const displayAvatar = rawAvatar ? window.toDisplayableDriveImageUrl(rawAvatar) : '';
    const avatarInner = displayAvatar
        ? `<img src="${escapeHTML(displayAvatar)}" alt="${safeName}" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.style.display='none';if(this.nextElementSibling)this.nextElementSibling.style.display='flex';"><span class="orion-embed-player-initial" style="display:none;">${initial}</span>`
        : `<span class="orion-embed-player-initial">${initial}</span>`;
    return `<span class="orion-embed-player-chip" title="${safeName}"><span class="orion-embed-player-avatar">${avatarInner}</span><span class="orion-embed-player-name">${safeName}</span></span>`;
}

async function closeLobbyFromEmbedCard(chatId, messageId, gameId, inviteType) {
    if (!chatId || !gameId) return;
    const root = inviteType === 'uno' ? 'unoGames' : (inviteType === 'monopoly' ? 'monopolyGames' : 'games');
    try {
        if (inviteType === 'monopoly') {
            await update(ref(db, `${root}/${chatId}/${gameId}`), {
                status: 'closed',
                phase: 'closed',
                closedAt: Date.now()
            });
        } else {
            await remove(ref(db, `${root}/${chatId}/${gameId}`));
        }
    } catch (err) {
        console.warn('[Game] Close lobby error:', err);
    }
    if (messageId) {
        update(ref(db, `messages/${chatId}/${messageId}`), { expired: true, gameStatus: 'closed' }).catch(() => {});
    }
}

function renderGameEmbedCardState(cardEl, { chatId, messageId, gameId, inviteType, msgData, gameData }) {
    if (!cardEl) return;
    const visual = getGameEmbedVisualMeta(inviteType);
    const myUid = auth.currentUser?.uid;
    cardEl.className = `msg-bubble game-invite-bubble orion-embed-card ${visual.accentClass}`;
    cardEl.dataset.gameId = gameId || '';

    const activePlayers = gameData?.players
        ? Object.entries(gameData.players)
            .map(([uid, p]) => ({ uid, ...(p || {}) }))
            .filter((p) => !p.leftLobby)
        : [];
    const status = !gameData || msgData?.expired || gameData?.status === 'closed'
        ? 'closed'
        : (gameData.status === 'finished'
            ? 'finished'
            : (isGameInProgressStatus(gameData.status) ? 'playing' : 'lobby'));

    const isEnded = status === 'closed' || status === 'finished';
    cardEl.classList.toggle('is-ended', isEnded);
    cardEl.dataset.status = status;
    cardEl.dataset.hasGameNode = gameData ? '1' : '0';

    const statusLabel = status === 'lobby'
        ? 'Open'
        : (status === 'playing'
            ? 'In Progress'
            : (status === 'finished' ? 'Finished' : 'Closed'));
    const statusPillCls = status === 'lobby'
        ? 'is-open'
        : (status === 'playing'
            ? 'is-active'
            : 'is-ended');

    const headerHtml = `
        <div class="orion-embed-header">
            <div class="orion-embed-title-group">
                <span class="orion-embed-icon orion-ui-icon" aria-hidden="true">${window.getOrionSvg(visual.iconName, 15)}</span>
                <span class="orion-embed-title">${escapeHTML(visual.title)}</span>
                ${visual.isBeta && !isEnded ? '<span class="orion-embed-beta-tag">BETA</span>' : ''}
            </div>
            <span class="orion-embed-status-pill ${statusPillCls}">${statusLabel}</span>
        </div>
    `;

    cardEl.onclick = null;
    cardEl.style.cursor = 'default';

    if (status === 'closed') {
        const hostName = msgData?.sender_name || gameData?.hostName || '';
        const closedText = hostName ? `Lobby closed · Hosted by ${escapeHTML(hostName)}` : 'Lobby closed by host';
        cardEl.innerHTML = `
            ${headerHtml}
            <div class="orion-embed-outcome is-muted">${closedText}</div>
        `;
        return;
    }

    if (status === 'finished') {
        let winnerName = '';
        if ((inviteType === 'uno' || inviteType === 'monopoly') && gameData?.winnerUid) {
            winnerName = gameData.winnerName || gameData.players?.[gameData.winnerUid]?.name || 'Winner';
        } else if (Array.isArray(gameData?.matchWinnerUids) && gameData.matchWinnerUids.length > 0) {
            winnerName = gameData.matchWinnerUids.map((u) => gameData.players?.[u]?.name || 'Player').join(' & ');
        } else if (gameData?.results) {
            const sorted = Object.values(gameData.results).sort((a, b) => Number(b?.score || 0) - Number(a?.score || 0));
            if (sorted[0]?.name) winnerName = sorted[0].name;
        }
        const outcomeLabel = winnerName
            ? `\u{1F3C6} Winner: ${escapeHTML(winnerName)}`
            : 'Match completed';

        cardEl.innerHTML = `
            ${headerHtml}
            <div class="orion-embed-ended-row">
                <div class="orion-embed-outcome ${winnerName ? 'is-winner' : 'is-muted'}">${outcomeLabel}</div>
                <div class="orion-embed-ended-actions">
                    ${(inviteType !== 'uno' && inviteType !== 'monopoly') ? '<button type="button" class="orion-embed-mini-btn" data-embed-action="podium">Podium</button>' : ''}
                    <button type="button" class="orion-embed-mini-btn is-primary" data-embed-action="play-again">Play Again</button>
                </div>
            </div>
        `;
        cardEl.querySelector('[data-embed-action="podium"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            openMatchPodiumView(gameId, chatId, gameData);
        });
        cardEl.querySelector('[data-embed-action="play-again"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            setupGameLobby(inviteType);
        });
        return;
    }

    if (status === 'playing') {
        const lockedMap = gameData.lockedPlayers || gameData.players || {};
        const isInLocked = Boolean(myUid && (lockedMap[myUid] || gameData.players?.[myUid] || gameData.results?.[myUid]));
        const myFinished = Boolean(myUid && (gameData.results?.[myUid]?.finished || gameData.players?.[myUid]?.finished || gameData.players?.[myUid]?.finishedAt || lockedMap[myUid]?.finished));
        const rosterHtml = activePlayers.length > 0
            ? `<div class="orion-embed-roster">${activePlayers.slice(0, 8).map(buildMiniPlayerChipHtml).join('')}</div>`
            : '';

        let actionHtml = '';
        if (isInLocked && !myFinished) {
            actionHtml = '<button type="button" class="glass-btn-primary orion-embed-action-btn" data-embed-action="rejoin">Open Game</button>';
        } else if (isInLocked && myFinished && inviteType !== 'uno' && inviteType !== 'monopoly') {
            actionHtml = '<button type="button" class="glass-btn-primary orion-embed-action-btn" data-embed-action="live-podium">View Live Podium</button>';
        }

        cardEl.innerHTML = `
            ${headerHtml}
            <div class="orion-embed-sub">${activePlayers.length} ${activePlayers.length === 1 ? 'player' : 'players'} in match</div>
            ${rosterHtml}
            ${actionHtml ? `<div class="orion-embed-actions">${actionHtml}</div>` : ''}
        `;
        cardEl.querySelector('[data-embed-action="rejoin"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            if (window.Orion?.activeGame?.gameId === gameId) {
                window.Orion.restoreActiveGame?.();
                return;
            }
            if (inviteType === 'uno') {
                setupGameLobby('uno', gameId);
            } else if (inviteType === 'monopoly') {
                setupGameLobby('monopoly', gameId);
            } else if (typeof window.openActiveOrionGameFromEmbed === 'function') {
                window.openActiveOrionGameFromEmbed(inviteType, gameId, chatId, gameData);
            } else {
                setupGameLobby(inviteType, gameId);
            }
        });
        cardEl.querySelector('[data-embed-action="live-podium"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            openMatchPodiumView(gameId, chatId, gameData);
        });
        return;
    }

    // Active 'lobby' state
    const hostUid = gameData?.hostUid || gameData?.creator || msgData?.sender_id || '';
    const isHost = Boolean(myUid && hostUid === myUid);
    const inLobby = Boolean(myUid && activePlayers.some((p) => p.uid === myUid));
    const hostName = gameData?.hostName || gameData?.players?.[hostUid]?.name || msgData?.sender_name || '';

    const metaParts = [];
    if (hostName) metaParts.push(`Hosted by ${escapeHTML(hostName)}`);
    metaParts.push(`${activePlayers.length} ${activePlayers.length === 1 ? 'player' : 'players'}`);
    if (inviteType === 'spy') {
        const themeText = gameData.selectedTheme || 'Random';
        const roundsVal = Number(gameData.totalRounds ?? gameData.totalMatchRounds) || 3;
        const passesVal = Number(gameData.passesPerRound ?? gameData.cluePassesPerRound) || 2;
        metaParts.push(`${escapeHTML(themeText)} · ${roundsVal}R · ${passesVal}P`);
    }

    const rosterHtml = activePlayers.length > 0
        ? `<div class="orion-embed-roster">${activePlayers.slice(0, 8).map(buildMiniPlayerChipHtml).join('')}</div>`
        : '';

    const primaryLabel = inLobby ? 'Open Game' : 'Join Game';
    cardEl.innerHTML = `
        ${headerHtml}
        <div class="orion-embed-sub">${metaParts.join(' · ')}</div>
        ${rosterHtml}
        <div class="orion-embed-actions">
            <button type="button" class="glass-btn-primary orion-embed-action-btn" data-embed-action="join">${primaryLabel}</button>
            ${isHost ? '<button type="button" class="glass-btn-secondary orion-embed-close-btn" data-embed-action="close">Close</button>' : ''}
        </div>
    `;

    const handleLobbyCardOpen = () => {
        if (!gameId) {
            showNotification('This game lobby has expired.', 'info');
            return;
        }
        if (window.Orion?.activeGame?.gameId === gameId) {
            window.Orion.restoreActiveGame?.();
            return;
        }
        setupGameLobby(inviteType, gameId);
    };

    cardEl.style.cursor = 'pointer';
    cardEl.onclick = (e) => {
        if (e.target?.closest?.('button')) return;
        handleLobbyCardOpen();
    };
    cardEl.querySelector('[data-embed-action="join"]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        handleLobbyCardOpen();
    });
    cardEl.querySelector('[data-embed-action="close"]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        closeLobbyFromEmbedCard(chatId, messageId, gameId, inviteType);
    });
}

function attachLobbyCardListener(chatId, messageId, gameId, cardEl, msgData = null, initialInviteType = null) {
    if (!chatId || !gameId || !cardEl) return;
    const prevUnsub = activeLobbyCardUnsubs.get(messageId);
    if (typeof prevUnsub === 'function') prevUnsub();

    const targetRoot = initialInviteType === 'uno' ? 'unoGames' : (initialInviteType === 'monopoly' ? 'monopolyGames' : 'games');
    const unsub = onValue(ref(db, `${targetRoot}/${chatId}/${gameId}`), (snap) => {
        if (!cardEl.isConnected || orionState.currentChatId !== chatId) return;
        const gameData = snap.val();
        const inviteType = initialInviteType || normalizeGameTypeKey(gameData?.type || gameData?.gameType);
        renderGameEmbedCardState(cardEl, {
            chatId,
            messageId,
            gameId,
            inviteType,
            msgData,
            gameData
        });
    }, (err) => {
        console.warn('[Game] Lobby card listener error:', err);
    });

    activeLobbyCardUnsubs.set(messageId, unsub);
    window.registerChatCleanup(unsub);
}

function buildMessageTimestampHtml(msg) {
    const timeStr = formatSmartTimestamp(msg.timestamp);
    let viewCounterHtml = "";
    const isDM = !(orionState.currentChatData?.isGroup || orionState.currentChatData?.isChannel || isSystemChannelId(orionState.currentChatId));
    const viewCount = msg.viewedBy ? Object.keys(msg.viewedBy).length : (msg.views || 0);

    if (viewCount > 0) {
        if (isDM) {
            viewCounterHtml = `<span class="msg-views" title="Seen">${window.getOrionSvg('eye', 12)}</span>`;
        } else {
            viewCounterHtml = `<span class="msg-views" title="${viewCount} views">${window.getOrionSvg('eye', 12)}<span>${viewCount}</span></span>`;
        }
    }
    return `<span class="msg-time-text">${msg.edited_at ? "Edited \u{2022} " : ""}${timeStr}</span>${viewCounterHtml}`;
}

function buildReactionsContainer(messageId, reactionsMap, reactionMetaMap = null) {
    if (!reactionsMap || typeof reactionsMap !== 'object') return null;
    const entries = Object.entries(reactionsMap).filter(([, users]) => users && Object.keys(users).length > 0);
    if (entries.length === 0) return null;

    const reactionsCont = document.createElement('div');
    reactionsCont.className = 'msg-reactions-container';
    const myUid = auth.currentUser?.uid;

    for (const [rawEmoji, users] of entries) {
        const uids = Object.keys(users);
        const iReacted = Boolean(myUid && users[myUid]);

        const tag = document.createElement('div');
        tag.className = iReacted ? 'reaction-tag reaction-pill active' : 'reaction-tag reaction-pill';
        tag.title = uids.map(uid => uid === myUid ? "You" : (currentChatMemberNames.get(uid) || "...")).join(", ");

        Promise.all(uids.map(async (uid) => {
            if (uid === myUid) return "You";
            if (currentChatMemberNames.has(uid)) return currentChatMemberNames.get(uid);
            try {
                const uSnap = await get(ref(db, `users/${uid}`));
                const uData = uSnap.val();
                const name = uData?.displayName || (uData?.email ? uData.email.split('@')[0] : "User");
                currentChatMemberNames.set(uid, name);
                if (typeof window.scheduleMentionRefresh === 'function') window.scheduleMentionRefresh();
                return name;
            } catch (_) {
                return "User";
            }
        })).then(resolvedNames => {
            tag.title = resolvedNames.join(", ");
        });

        const rMeta = reactionMetaMap?.[rawEmoji] || null;
        if (String(rawEmoji).startsWith('stk_') || rMeta?.type === 'sticker') {
            const stickerId = String(rawEmoji).replace(/^stk_/, '');
            const meta = window.stickersCache.get(stickerId) || stickerMetadataCache.get(stickerId);
            const packFound = (!rMeta && !meta && typeof findPackByStickerId === 'function')
                ? (() => {
                    const p = findPackByStickerId(stickerId);
                    return p ? getPackStickersList(p).find(s => s.id === stickerId) : null;
                })()
                : null;
            const rawStickerUrl = rMeta?.thumbUrl || rMeta?.url || meta?.thumbnailStoragePath || meta?.storagePath || packFound?.thumbUrl || packFound?.url;
            const url = window.toDisplayableDriveImageUrl(rawStickerUrl, 80);
            if (url) {
                const img = document.createElement('img');
                img.className = 'reaction-sticker-img';
                img.src = url;
                img.alt = rMeta?.label || 'sticker';
                img.loading = 'lazy';
                img.referrerPolicy = 'no-referrer';
                img.setAttribute('referrerpolicy', 'no-referrer');
                img.onerror = () => window.handleDriveImgError(img, rawStickerUrl, 80);
                tag.appendChild(img);
            } else {
                const placeholder = document.createElement('span');
                placeholder.className = 'reaction-sticker-pending';
                placeholder.dataset.stickerId = stickerId;
                placeholder.innerHTML = window.getOrionSvg('sparkles', 14);
                tag.appendChild(placeholder);
                safeGet(ref(db, `sticker_metadata/${stickerId}`)).then(sSnap => {
                    const m = sSnap?.val();
                    if (m) {
                        m.stickerId = m.stickerId || stickerId;
                        window.stickersCache.set(stickerId, m);
                        const rawResolved = m.thumbnailStoragePath || m.storagePath;
                        const resolvedUrl = window.toDisplayableDriveImageUrl(rawResolved, 80);
                        if (resolvedUrl && placeholder.isConnected) {
                            const img = document.createElement('img');
                            img.className = 'reaction-sticker-img';
                            img.src = resolvedUrl;
                            img.alt = 'sticker';
                            img.loading = 'lazy';
                            img.referrerPolicy = 'no-referrer';
                            img.setAttribute('referrerpolicy', 'no-referrer');
                            img.onerror = () => window.handleDriveImgError(img, rawResolved, 80);
                            placeholder.replaceWith(img);
                        }
                    }
                });
            }
            const countEl = document.createElement('small');
            countEl.textContent = String(uids.length);
            tag.appendChild(countEl);
        } else {
            const emoji = sanitizeMojibakeEmoji(rawEmoji);
            tag.innerHTML = `<span>${emoji}</span> <small>${uids.length}</small>`;
        }

        tag.onclick = (e) => {
            e.stopPropagation();
            toggleReaction(messageId, rawEmoji, rMeta);
        };
        reactionsCont.appendChild(tag);
    }

    return reactionsCont;
}

function syncReactionsContainerInPlace(container, messageId, reactionsMap, reactionMetaMap = null) {
    if (!container) return;
    const existing = container.querySelector('.msg-reactions-container');
    const nextCont = buildReactionsContainer(messageId, reactionsMap, reactionMetaMap);
    if (existing && nextCont) {
        existing.replaceWith(nextCont);
        if (window.twemoji) twemoji.parse(nextCont);
    } else if (existing && !nextCont) {
        existing.remove();
    } else if (!existing && nextCont) {
        container.insertBefore(nextCont, container.firstChild);
        if (window.twemoji) twemoji.parse(nextCont);
    }
}

function getSelfMentionIdentifiers() {
    const ids = new Set();
    const addId = (val) => {
        const clean = String(val || '').trim().replace(/^@+/, '').toLowerCase();
        if (clean) ids.add(clean);
    };
    addId(document.getElementById('current-user-name')?.innerText);
    addId(window.currentUsername);
    addId(window.currentUserData?.displayName);
    addId(window.currentUserData?.username);
    addId(auth.currentUser?.displayName);
    if (auth.currentUser?.email) {
        addId(String(auth.currentUser.email).split('@')[0]);
    }
    return ids;
}

function resolveMentionTarget(rawName) {
    const clean = String(rawName || '').trim().replace(/^@+/, '');
    const lower = clean.toLowerCase();
    if (!lower) return { uid: '', isSelf: false };
    const selfIds = getSelfMentionIdentifiers();
    if (lower === 'everyone') {
        return { uid: '', isSelf: true };
    }
    if (lower === 'here') {
        return { uid: '', isSelf: false };
    }
    let uid = '';
    if (currentChatMemberNames && currentChatMemberNames.size > 0) {
        for (const [mUid, mName] of currentChatMemberNames.entries()) {
            if (String(mName || '').trim().toLowerCase() === lower) {
                uid = String(mUid);
                break;
            }
        }
    }
    if (!uid) {
        const matched = findCachedUserByAuthorQuery(clean);
        if (matched?.uid) uid = String(matched.uid);
    }
    const isSelf = selfIds.has(lower) || Boolean(uid && auth.currentUser?.uid && uid === auth.currentUser.uid);
    return { uid, isSelf };
}

function formatOrionMentionsInHtml(htmlContent, messageMentions = null) {
    if (!htmlContent || !String(htmlContent).includes('@')) return htmlContent;
    if (typeof window.Orion?.formatMentionsInHtml === 'function') {
        return window.Orion.formatMentionsInHtml(htmlContent, currentChatMemberNames, messageMentions);
    }
    return htmlContent;
}

window.syncRecentMessageFlags = function(container = document.getElementById('messages-container')) {
    if (!container) return;
    const rows = Array.from(container.querySelectorAll('.msg-wrapper[data-msg-id]'));
    const cutoff = Math.max(0, rows.length - 15);
    for (let i = 0; i < rows.length; i++) {
        rows[i].classList.toggle('is-recent-msg', i >= cutoff);
    }
};

let _mentionRefreshTimer = null;
window.refreshRenderedMentions = function(container = document.getElementById('messages-container')) {
    if (!container || !orionState.currentChatId) return;
    const cacheEntry = window.chatMessageCache?.get(orionState.currentChatId);
    const myUid = auth.currentUser?.uid || '';
    const rows = container.querySelectorAll('.msg-wrapper[data-msg-id]');
    rows.forEach((wrap) => {
        const msgId = wrap.dataset.msgId;
        if (!msgId) return;
        const cachedMsg = cacheEntry?.messages?.get(msgId) || null;
        const rawText = cachedMsg?.text ?? wrap.dataset.textValue ?? '';
        const hasMentionsMeta = Boolean(cachedMsg && Array.isArray(cachedMsg.mentions) && cachedMsg.mentions.length > 0);
        if ((!rawText || !String(rawText).includes('@')) && !hasMentionsMeta) return;
        if (wrap.classList.contains('system-event-divider') || wrap.classList.contains('poll-msg') || wrap.classList.contains('sticker-msg')) return;
        const msgObj = cachedMsg || { text: rawText, sender_id: wrap.dataset.senderId || '' };
        if (msgObj.quoteText || parseQuoteCommand(msgObj.text)) return;
        const textNode = wrap.querySelector('.msg-text-body');
        if (textNode) {
            const { htmlContent } = buildFormattedMessageHtml(msgObj);
            if (htmlContent && textNode.innerHTML !== htmlContent) {
                textNode.innerHTML = htmlContent;
                if (window.twemoji) twemoji.parse(textNode);
            }
        }
        const senderUid = msgObj.sender_id || msgObj.sender || msgObj.senderId || '';
        const isMeRow = Boolean(myUid && senderUid === myUid);
        const isMentioned = !isMeRow && Boolean(window.Orion?.isUserMentionedInMessage?.(msgObj, myUid, currentChatMemberNames));
        wrap.classList.toggle('user-mentioned', isMentioned);
    });
};

window.scheduleMentionRefresh = function() {
    if (_mentionRefreshTimer) clearTimeout(_mentionRefreshTimer);
    _mentionRefreshTimer = setTimeout(() => {
        _mentionRefreshTimer = null;
        window.refreshRenderedMentions();
    }, 90);
};

function buildFormattedMessageHtml(msg, formattedOverride = null) {
    if (msg && msg.quoteText) {
        return {
            htmlContent: buildQuoteCardHtml({
                quoteText: msg.quoteText,
                quoteAuthorName: msg.quoteAuthorName || '',
                quoteAuthorHandle: msg.quoteAuthorHandle || '',
                quoteAuthorAvatar: msg.quoteAuthorAvatar || ''
            }),
            formatted: {
                html: '',
                youtubeId: null,
                tiktokId: null,
                tiktokShort: false,
                instagramId: null,
                imageUrls: [],
                joinChatIds: [],
                isQuoteCard: true
            }
        };
    }

    const senderUid = msg?.sender_id || msg?.sender || msg?.senderId || '';
    const parsedLegacyQuote = parseQuoteCommand(msg?.text);
    if (parsedLegacyQuote && !parsedLegacyQuote.invalidEmpty) {
        return {
            htmlContent: buildQuoteCardHtml(parsedLegacyQuote, {
                senderUid,
                senderName: msg?.sender_name || msg?.senderName || ''
            }),
            formatted: {
                html: '',
                youtubeId: null,
                tiktokId: null,
                tiktokShort: false,
                instagramId: null,
                imageUrls: [],
                joinChatIds: [],
                isQuoteCard: true
            }
        };
    }

    const formatted = formattedOverride || linkifyAndEmbed(msg.text);
    let htmlContent = formatted.html;

    if (msg.imageUrl && !formatted.imageUrls.includes(msg.imageUrl)) {
        formatted.imageUrls.push(msg.imageUrl);
    }
    if ((msg.imageUrl || msg.videoUrl || msg.fileUrl || msg.type === 'file') && (msg.text === msg.imageUrl || msg.text === msg.videoUrl || msg.text === msg.fileUrl || !msg.text)) {
        htmlContent = "";
    }

    htmlContent = formatOrionMentionsInHtml(htmlContent, msg?.mentions || null);
    return { htmlContent, formatted };
}

function isMessageCurrentlyPinned(messageId) {
    if (!orionState.currentChatData) return false;
    const pins = Array.isArray(orionState.currentChatData.pinnedMessages) ? orionState.currentChatData.pinnedMessages : [];
    if (pins.includes(messageId)) return true;
    return orionState.currentChatData.pinnedMessageId === messageId;
}

function createQuickActionSvg(pathHtml) {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${pathHtml}</svg>`;
}

function buildQuickActionsBar(messageId, msg, bubble, wrap, isMe, options = {}) {
    const isContextMenu = Boolean(options && options.isContextMenu);
    const bar = document.createElement('div');
    bar.className = 'msg-quick-actions';

    // 1. React
    const reactBtn = document.createElement('button');
    reactBtn.type = 'button';
    reactBtn.className = 'msg-qa-core-btn reaction-picker-trigger';
    reactBtn.title = 'React';
    reactBtn.setAttribute('aria-label', 'React');
    reactBtn.innerHTML = createQuickActionSvg('<circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/>');
    reactBtn.onclick = async (e) => {
        e.stopPropagation();
        window.closeTouchMessageActions();
        window.closeDesktopContextQuickActions();
        const picker = document.getElementById('emoji-picker');
        if (!picker) return;
        const isCurrentlyOpen = picker.style.display !== 'none' && window.getComputedStyle(picker).display !== 'none';
        const isSameMessage = orionState.activeReactionMessageId === messageId && orionState.mediaPickerMode === 'reaction';
        if (isCurrentlyOpen && isSameMessage) {
            window.closeEmojiPickerPanel?.(picker);
        } else {
            const pm = document.getElementById('plus-menu');
            if (pm) { pm.style.display = 'none'; pm.classList.add('hidden'); }
            if (typeof window.openMediaPicker === 'function') {
                const liveAnchor = wrap?.querySelector?.('.msg-bubble, .message-bubble') || wrap || reactBtn;
                await window.openMediaPicker({ mode: 'reaction', messageId, anchorEl: liveAnchor });
            } else {
                orionState.activeReactionMessageId = messageId;
                await renderEmojiPicker();
                picker.style.display = 'flex';
            }
        }
    };
    bar.appendChild(reactBtn);

    // 2. Reply
    const replyBtn = document.createElement('button');
    replyBtn.type = 'button';
    replyBtn.className = 'msg-qa-core-btn';
    replyBtn.title = 'Reply';
    replyBtn.setAttribute('aria-label', 'Reply');
    replyBtn.innerHTML = createQuickActionSvg('<polyline points="9 17 4 12 9 7"/><path d="M20 18v-2a4 4 0 0 0-4-4H4"/>');
    replyBtn.onclick = (e) => {
        e.stopPropagation();
        window.closeTouchMessageActions();
        window.closeDesktopContextQuickActions();
        const replyText = bubble?._replyData?.text || msg.text || '';
        const senderName = msg.sender_name || bubble?.dataset?.senderName || 'User';
        const senderId = bubble?._replyData?.senderId || msg.sender_id || msg.sender || msg.senderId || wrap?.dataset?.senderId || null;
        replyToMessage(messageId, replyText, senderName, senderId);
        if (typeof window.positionReplyPreview === 'function') window.positionReplyPreview();
    };
    bar.appendChild(replyBtn);

    // 2b. Forward (all user messages except polls and game invites)
    const canForward = !msg.poll && !msg.gameInvite && !msg.isGameInvite;
    if (canForward) {
        const fwdBtn = document.createElement('button');
        fwdBtn.type = 'button';
        fwdBtn.className = 'msg-qa-core-btn';
        fwdBtn.title = 'Forward';
        fwdBtn.setAttribute('aria-label', 'Forward message');
        fwdBtn.innerHTML = createQuickActionSvg('<polyline points="15 14 20 9 15 4"/><path d="M4 20v-7a4 4 0 0 1 4-4h12"/>');
        fwdBtn.onclick = (e) => {
            e.stopPropagation();
            window.closeTouchMessageActions();
            window.closeDesktopContextQuickActions();
            if (typeof window.openOrionForwardModal === 'function') {
                window.openOrionForwardModal(msg);
            }
        };
        bar.appendChild(fwdBtn);
    }

    // 2c. More (desktop hover pill -> opens full context menu; inline hover pill stops here)
    if (!isContextMenu) {
        const moreBtn = document.createElement('button');
        moreBtn.type = 'button';
        moreBtn.className = 'msg-qa-more-btn';
        moreBtn.title = 'More actions';
        moreBtn.setAttribute('aria-label', 'More actions');
        moreBtn.innerHTML = createQuickActionSvg('<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>');
        moreBtn.onclick = (e) => {
            e.stopPropagation();
            const r = moreBtn.getBoundingClientRect();
            if (typeof window.openDesktopContextMenuForWrap === 'function') {
                window.openDesktopContextMenuForWrap(wrap, r.left, r.bottom + 4);
            }
        };
        bar.appendChild(moreBtn);
        return bar;
    }

    // 2d. Save to Quote Hall of Fame (if this is a /quote card in an eligible chat)
    const isQuoteMessage = Boolean(msg.quoteText || (typeof msg.text === 'string' && parseQuoteCommand(msg.text)));
    const activeCid = orionState.currentChatId;
    if (isQuoteMessage && activeCid && !isSavedMessagesChatId(activeCid) && activeCid !== BUG_REPORTS_CHANNEL_ID) {
        const hofBtn = document.createElement('button');
        hofBtn.type = 'button';
        hofBtn.className = 'msg-qa-extended-btn';
        hofBtn.title = 'Save to Hall of Fame';
        hofBtn.setAttribute('aria-label', 'Save quote to Hall of Fame');
        hofBtn.innerHTML = createQuickActionSvg('<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>');
        hofBtn.onclick = (e) => {
            e.stopPropagation();
            window.closeTouchMessageActions();
            window.closeDesktopContextQuickActions();
            if (typeof window.saveQuoteToHallOfFame === 'function') {
                window.saveQuoteToHallOfFame(activeCid, messageId, msg);
            }
        };
        bar.appendChild(hofBtn);
    }

    // 3. Copy (if message has text and is not a poll/sticker)
    const canCopy = !msg.poll && !msg.stickerId && typeof msg.text === 'string' && msg.text.trim().length > 0;
    if (canCopy) {
        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'msg-qa-extended-btn';
        copyBtn.title = 'Copy';
        copyBtn.setAttribute('aria-label', 'Copy message');
        copyBtn.innerHTML = createQuickActionSvg('<rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>');
        copyBtn.onclick = (e) => {
            e.stopPropagation();
            window.closeTouchMessageActions();
            window.closeDesktopContextQuickActions();
            window.copyMessageText(msg.text);
        };
        bar.appendChild(copyBtn);

        // 3b. Read Aloud (Text-to-Speech via native plugin or Web speechSynthesis)
        if (window.Orion?.native?.textToSpeech?.isAvailable?.() && typeof window.readOrionMessageAloud === 'function') {
            const ttsBtn = document.createElement('button');
            ttsBtn.type = 'button';
            ttsBtn.className = 'msg-qa-extended-btn';
            ttsBtn.title = 'Read Aloud';
            ttsBtn.setAttribute('aria-label', 'Read message aloud');
            ttsBtn.innerHTML = createQuickActionSvg('<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>');
            ttsBtn.onclick = (e) => {
                e.stopPropagation();
                window.closeTouchMessageActions();
                window.closeDesktopContextQuickActions();
                window.readOrionMessageAloud(msg.text);
            };
            bar.appendChild(ttsBtn);
        }
    }

    // 4. Edit (own text/media non-poll, non-sticker messages)
    const canEdit = isMe && !msg.poll && !msg.stickerId;
    if (canEdit) {
        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'msg-qa-extended-btn';
        editBtn.title = 'Edit';
        editBtn.setAttribute('aria-label', 'Edit message');
        editBtn.innerHTML = createQuickActionSvg('<path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>');
        editBtn.onclick = (e) => {
            e.stopPropagation();
            window.closeTouchMessageActions();
            window.closeDesktopContextQuickActions();
            editMessage(messageId, bubble?._replyData?.text || msg.text || '');
        };
        bar.appendChild(editBtn);
    }

    // 5. Pin / Unpin (only if current user can pin)
    if (canCurrentUserPin()) {
        const isPinned = isMessageCurrentlyPinned(messageId);
        const pinBtn = document.createElement('button');
        pinBtn.type = 'button';
        pinBtn.className = 'msg-qa-extended-btn';
        pinBtn.title = isPinned ? 'Unpin' : 'Pin';
        pinBtn.setAttribute('aria-label', isPinned ? 'Unpin message' : 'Pin message');
        pinBtn.innerHTML = createQuickActionSvg('<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>');
        pinBtn.onclick = (e) => {
            e.stopPropagation();
            window.closeTouchMessageActions();
            window.closeDesktopContextQuickActions();
            if (isMessageCurrentlyPinned(messageId)) {
                unpinMessage(messageId);
            } else {
                pinMessage(messageId);
            }
        };
        bar.appendChild(pinBtn);
    }

    // 6. Delete (author OR group/global mod/admin, respecting global admin protection)
    if (window.canDeleteMessage(msg)) {
        const deleteBtn = document.createElement('button');
        deleteBtn.type = 'button';
        deleteBtn.className = 'danger-action msg-qa-extended-btn';
        deleteBtn.title = 'Delete';
        deleteBtn.setAttribute('aria-label', 'Delete message');
        deleteBtn.innerHTML = createQuickActionSvg('<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>');
        deleteBtn.onclick = (e) => {
            e.stopPropagation();
            window.closeTouchMessageActions();
            window.closeDesktopContextQuickActions();
            deleteMessage(messageId);
        };
        bar.appendChild(deleteBtn);
    }

    return bar;
}

function createMessageAvatarNode(senderUid, isSystem = false, senderRole = null) {
    const avatarCol = document.createElement('div');
    avatarCol.className = 'msg-avatar-col';
    if (isSystem) {
        avatarCol.innerHTML = `<div class="msg-avatar-fallback system-avatar" aria-hidden="true">${window.getOrionSvg('shield', 18)}</div>`;
        return avatarCol;
    }
    const avatarWrap = document.createElement('div');
    avatarWrap.className = 'avatar-wrap';

    const rawPfp = currentChatMemberPics.get(senderUid);
    const pfp = rawPfp ? window.toDisplayableDriveImageUrl(rawPfp) : '';
    if (pfp) {
        const img = document.createElement('img');
        const syncAvatar = window.Orion?.mediaCache?.image?.getSync?.(pfp);
        img.src = syncAvatar || pfp;
        if (!syncAvatar && window.Orion?.mediaCache?.image?.getOrFetch && /^https?:/i.test(pfp)) {
            window.Orion.mediaCache.image.getOrFetch(pfp).then((bUrl) => {
                if (bUrl && img.isConnected) img.src = bUrl;
            }).catch(() => {});
        }
        img.loading = 'lazy';
        img.decoding = 'async';
        img.referrerPolicy = 'no-referrer';
        img.setAttribute('referrerpolicy', 'no-referrer');
        img.onerror = () => window.handleDriveImgError(img, rawPfp);
        img.className = 'msg-avatar-img';
        img.onclick = (e) => {
            e.stopPropagation();
            if (typeof window.openMiniProfilePopover === 'function') {
                window.openMiniProfilePopover({
                    targetUid: senderUid,
                    anchorEl: avatarWrap,
                    chatId: orionState.currentChatId,
                    groupCreatorId: orionState.currentChatCreatorId,
                    senderRole
                });
            } else {
                showUserProfile(senderUid, orionState.currentChatId, orionState.currentChatCreatorId);
            }
        };
        avatarWrap.appendChild(img);
    } else {
        const fallback = document.createElement('div');
        fallback.className = 'msg-avatar-fallback';
        fallback.innerHTML = window.getOrionSvg('user', 16);
        fallback.onclick = (e) => {
            e.stopPropagation();
            if (typeof window.openMiniProfilePopover === 'function') {
                window.openMiniProfilePopover({
                    targetUid: senderUid,
                    anchorEl: avatarWrap,
                    chatId: orionState.currentChatId,
                    groupCreatorId: orionState.currentChatCreatorId,
                    senderRole
                });
            } else {
                showUserProfile(senderUid, orionState.currentChatId, orionState.currentChatCreatorId);
            }
        };
        avatarWrap.appendChild(fallback);
    }

    if (window.isChristmasSeason()) {
        if (userNameplateCache.has(senderUid)) {
            window.syncSantaHatOnAvatarContainer(avatarWrap, window.userHasSantaHat(senderUid));
        } else if (senderUid && !pendingNameplateFetches.has(senderUid)) {
            pendingNameplateFetches.add(senderUid);
            get(ref(db, `users/${senderUid}/nameplate`)).then(npSnap => {
                userNameplateCache.set(senderUid, resolveNameplateId(npSnap.val()));
                window.updateMessageSantaHatsForUser(senderUid);
            }).catch(() => {}).finally(() => {
                pendingNameplateFetches.delete(senderUid);
            });
        }
    }

    avatarCol.appendChild(avatarWrap);
    return avatarCol;
}

function assembleMessageWrapper(wrap, { messageId, msg, senderUid, isMe, isSystem, bubble }) {
    if (!isSystem) {
        wrap._quickActionsContext = { messageId, msg, bubble, isMe };
    }

    const avatarCol = createMessageAvatarNode(senderUid, isSystem, msg?.sender_role || null);
    if (!isSystem && avatarCol) {
        const tsNum = Number(msg.timestamp || msg.createdAt || 0);
        if (tsNum > 0) {
            const hoverTime = document.createElement('span');
            hoverTime.className = 'msg-grouped-hover-time';
            hoverTime.textContent = new Date(tsNum).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
            avatarCol.appendChild(hoverTime);
        }
    }

    const contentCol = document.createElement('div');
    contentCol.className = 'msg-content-col';

    const header = document.createElement('div');
    header.className = 'msg-header';

    const author = createAuthorElement(msg, isSystem ? null : (e) => {
        e?.stopPropagation?.();
        if (typeof window.openMiniProfilePopover === 'function') {
            window.openMiniProfilePopover({
                targetUid: senderUid,
                anchorEl: e?.currentTarget || author,
                chatId: orionState.currentChatId,
                groupCreatorId: orionState.currentChatCreatorId,
                senderRole: msg?.sender_role || null
            });
        } else {
            showUserProfile(senderUid, orionState.currentChatId, orionState.currentChatCreatorId);
        }
    });
    const timestampElem = document.createElement('span');
    timestampElem.className = 'msg-timestamp';
    timestampElem.innerHTML = buildMessageTimestampHtml(msg);

    header.appendChild(author);
    header.appendChild(timestampElem);

    contentCol.appendChild(header);
    contentCol.appendChild(bubble);

    wrap.appendChild(avatarCol);
    wrap.appendChild(contentCol);
    return wrap;
}

function isSystemEventDivider(msg) {
    if (!msg) return false;
    if (msg.systemStyle === 'divider' || msg.eventType) return true;
    const rawText = String(msg.text || '').trim();
    if (!rawText || msg.metadata?.type === 'app_update') return false;
    if (/winner|won\s+|welcome to #bugs-suggestions|\[countdown:/i.test(rawText)) return false;
    return /\b(?:joined the group|left the group|pinned a message|renamed the group|started a voice call|call ended|has been muted|created the group)\b/i.test(rawText);
}

function buildMessageElement(messageId, msg, isConsecutive = false, options = {}) {
    const cont = document.getElementById('messages-container');
    const wrap = document.createElement('div');
    const senderUid = msg.sender_id || msg.sender || msg.senderId || '';
    wrap.id = `msg-${messageId}`;
    wrap.dataset.msgId = messageId;
    wrap.dataset.messageId = messageId;
    wrap.dataset.senderId = senderUid;
    wrap.dataset.timestamp = String(msg.timestamp || 0);
    wrap.dataset.hasReply = (msg.reply_to || msg.replyTo) ? '1' : '0';
    wrap.dataset.isSpecial = (msg.gameId || msg.gameInvite || msg.isGameInvite || msg.poll || msg.type === 'system' || senderUid === 'system') ? '1' : '0';
    wrap.dataset.textValue = msg.text || '';
    wrap.dataset.mediaKey = `${msg.imageUrl || ''}|${msg.videoUrl || ''}|${msg.fileUrl || ''}`;

    const myUid = auth.currentUser?.uid || '';
    const isMe = senderUid === myUid;
    const isSystem = senderUid === 'system' || msg.type === 'system';
    const isGameInviteMsg = Boolean(msg.gameInvite || msg.isGameInvite);
    const activeCidForBlock = orionState.currentChatId || '';
    const isGroupOrChannelCtx = Boolean(
        orionState.currentChatData?.isGroup ||
        orionState.currentChatData?.isChannel ||
        orionState.currentChatData?.groupId ||
        (activeCidForBlock && isSystemChannelId(activeCidForBlock))
    );
    if (isGroupOrChannelCtx && !isMe && !isSystem && senderUid && window.Orion?.isUserBlocked?.(senderUid) && !options?.forceRevealBlocked) {
        wrap.className = 'msg-wrapper rcv is-blocked-collapsed';
        wrap.dataset.blockedCollapsed = '1';
        const bar = document.createElement('button');
        bar.type = 'button';
        bar.className = 'blocked-msg-collapsed-bar';
        bar.innerHTML = `<span>Blocked message</span><span aria-hidden="true">·</span><span class="blocked-msg-toggle-link">Show</span>`;
        bar.addEventListener('click', (ev) => {
            ev.stopPropagation();
            const fullEl = buildMessageElement(messageId, msg, isConsecutive, { ...options, forceRevealBlocked: true });
            const hideBar = document.createElement('button');
            hideBar.type = 'button';
            hideBar.className = 'blocked-msg-hide-bar';
            hideBar.textContent = 'Blocked message · Hide';
            hideBar.addEventListener('click', (e2) => {
                e2.stopPropagation();
                const collapsedEl = buildMessageElement(messageId, msg, isConsecutive, options);
                fullEl.replaceWith(collapsedEl);
                window.updateMessageGrouping?.(collapsedEl);
            });
            fullEl.prepend(hideBar);
            wrap.replaceWith(fullEl);
            window.updateMessageGrouping?.(fullEl);
        });
        wrap.appendChild(bar);
        return wrap;
    }
    const isUserMentioned = !isMe && Boolean(
        window.Orion?.isUserMentionedInMessage?.(msg, myUid, currentChatMemberNames)
    );
    const shouldEagerMedia = Boolean(options?.eagerMedia);

    if (msg.poll) {
        const pollEl = populatePollMessageElement(wrap, msg, isConsecutive, messageId, isMe, isUserMentioned);
        if (options?.isLive) pollEl?.classList.add('msg-enter-live');
        if (shouldEagerMedia) pollEl?.classList.add('is-recent-msg');
        return pollEl;
    }

    if (msg.stickerId) {
        const stkEl = populateStickerMessageElement(wrap, msg, isConsecutive, messageId, isMe, isUserMentioned, { eagerMedia: shouldEagerMedia });
        if (options?.isLive) stkEl?.classList.add('msg-enter-live');
        return stkEl;
    }

    if (isSystem && isSystemEventDivider(msg)) {
        wrap.className = 'msg-wrapper system-msg system-event-divider';
        if (options?.isLive) wrap.classList.add('msg-enter-live');
        const pill = document.createElement('div');
        pill.className = 'system-event-divider-pill';
        pill.textContent = String(msg.text || '').trim();
        wrap.appendChild(pill);
        if (window.twemoji) twemoji.parse(wrap);
        return wrap;
    }

    if (isSystem) {
        wrap.className = 'msg-wrapper system-msg system-announcement';
    } else {
        wrap.className = isMe ? 'msg-wrapper sent' : 'msg-wrapper rcv';
        if (isConsecutive) wrap.classList.add('consecutive');
        if (isUserMentioned) wrap.classList.add('user-mentioned');
    }
    if (options?.isLive) {
        wrap.classList.add('msg-enter-live');
    }
    if (shouldEagerMedia) {
        wrap.classList.add('is-recent-msg');
    }

    const bubble = document.createElement('div');
    bubble.className = 'msg-bubble';
    bubble.dataset.messageId = messageId;
    bubble.dataset.senderName = msg.sender_name || (isMe ? (auth.currentUser?.displayName || 'You') : 'User');
    const replyFallbackText = msg.type === 'file' || msg.fileUrl
        ? (msg.fileName ? `[File: ${msg.fileName}]` : '[File]')
        : '';
    bubble._replyData = {
        messageId,
        text: msg.quoteText || msg.text || replyFallbackText,
        senderName: msg.sender_name || (isMe ? (auth.currentUser?.displayName || 'You') : 'User'),
        senderId: senderUid || null
    };

    // Game Invite Link (Unified Orion Embed Card)
    if (isGameInviteMsg) {
        const inviteType = normalizeGameTypeKey(msg.gameType || msg.type);
        const msgGameId = msg.gameId || null;
        renderGameEmbedCardState(bubble, {
            chatId: orionState.currentChatId,
            messageId,
            gameId: msgGameId,
            inviteType,
            msgData: msg,
            gameData: null
        });

        if (msgGameId && orionState.currentChatId && !isSystemChannelId(orionState.currentChatId)) {
            attachLobbyCardListener(orionState.currentChatId, messageId, msgGameId, bubble, msg, inviteType);
        }
    }

    // Forwarded message tag
    if (msg.forwarded) {
        const fwdTag = document.createElement('div');
        fwdTag.className = 'orion-forwarded-tag';
        fwdTag.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 14 20 9 15 4"/><path d="M4 20v-7a4 4 0 0 1 4-4h12"/></svg><span>Forwarded</span>`;
        bubble.appendChild(fwdTag);
    }

    // Quoted reply
    if (msg.reply_to) {
        const quote = document.createElement('div');
        quote.className = 'reply-quote';

        let replySenderId = msg.reply_to.senderId || msg.reply_to.sender_id || '';
        if (!replySenderId && msg.reply_to.name) {
            const targetLower = String(msg.reply_to.name).trim().toLowerCase();
            for (const [mUid, mName] of currentChatMemberNames.entries()) {
                if (String(mName || '').trim().toLowerCase() === targetLower) {
                    replySenderId = mUid;
                    break;
                }
            }
        }
        const rawReplyPic = replySenderId ? currentChatMemberPics.get(replySenderId) : '';
        const replyPicUrl = rawReplyPic ? window.toDisplayableDriveImageUrl(rawReplyPic) : '';
        const replyName = String(msg.reply_to.name || 'User');
        const replyInitial = escapeHTML((replyName.charAt(0) || '?').toUpperCase());
        const avatarHtml = replyPicUrl
            ? `<span class="reply-quote-avatar"><img src="${escapeHTML(replyPicUrl)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.style.display='none';if(this.nextElementSibling)this.nextElementSibling.style.display='inline-flex';"><span class="reply-quote-avatar-fallback" style="display:none;">${replyInitial}</span></span>`
            : `<span class="reply-quote-avatar"><span class="reply-quote-avatar-fallback">${replyInitial}</span></span>`;

        const rawReplyText = String(msg.reply_to.text || '');
        const displayReplyText = rawReplyText.startsWith('data:image/') ? "Image" : formatChatPreviewText(rawReplyText);
        const replyLimit = 72;
        const truncatedText = displayReplyText.length > replyLimit
            ? displayReplyText.substring(0, replyLimit) + "..."
            : displayReplyText;

        quote.innerHTML = `
            <span class="reply-quote-meta">${avatarHtml}<strong>${escapeHTML(replyName)}</strong></span>
            <span class="reply-quote-text">${escapeHTML(truncatedText)}</span>
        `;

        quote.onclick = (e) => {
            e.stopPropagation();
            const targetId = `msg-${msg.reply_to.id}`;
            const targetElem = document.getElementById(targetId);
            if (targetElem) {
                targetElem.scrollIntoView({ behavior: 'smooth', block: 'center' });
                targetElem.classList.add('highlight-flash');
                setTimeout(() => targetElem.classList.remove('highlight-flash'), 2500);
            } else {
                showNotification("Original message not found in recent history.", "info");
            }
        };
        bubble.appendChild(quote);
    }

    const msgContent = document.createElement('div');
    msgContent.className = 'msg-content';
    bubble.appendChild(msgContent);

    const reactionsCont = buildReactionsContainer(messageId, msg.reactions, msg.reactionMeta || null);
    if (reactionsCont) {
        msgContent.appendChild(reactionsCont);
    }

    const { htmlContent, formatted } = buildFormattedMessageHtml(msg);
    bubble.classList.toggle('orion-quote-bubble', Boolean(formatted.isQuoteCard));
    const hasMediaAttachment = Boolean(formatted.imageUrls.length > 0 || msg.gifUrl || msg.type === 'gif' || msg.videoUrl || msg.fileUrl || msg.type === 'file');
    if (hasMediaAttachment || formatted.youtubeId || formatted.tiktokId || formatted.tiktokShort || formatted.instagramId) {
        wrap.classList.add('has-media');
    }

    const renderUrls = Array.isArray(formatted.imageUrls) ? [...formatted.imageUrls] : [];
    if (msg.gifUrl && !renderUrls.includes(msg.gifUrl)) {
        renderUrls.push(msg.gifUrl);
    }

    if (msg.metadata && msg.metadata.type === 'app_update' && !msg.text?.includes('[UPDATE_VERSION:')) {
        const updateVersion = msg.metadata.version || CURRENT_APP_VERSION;
        const updateCard = document.createElement('div');
        updateCard.className = 'channel-update-card';
        updateCard.innerHTML = `
            <span class="update-badge">v${escapeHTML(updateVersion)} Available</span>
            <button type="button" class="channel-install-btn" style="display:inline-flex; align-items:center; gap:6px;" onclick="window.triggerOtaUpdate('${escapeHTML(updateVersion)}')">
                <span class="orion-ui-icon">${window.getOrionSvg('zap', 15)}</span><span>Install Update & Reload</span>
            </button>
        `;
        msgContent.appendChild(updateCard);
    }

    renderUrls.forEach(url => {
        const isGifMedia = Boolean(msg.type === 'gif' || msg.gifUrl === url || (typeof window.isGifUrl === 'function' && window.isGifUrl(url)));
        const imgWrap = document.createElement('div');
        imgWrap.className = `image-embed-wrapper${isGifMedia ? ' is-gif-embed' : ''}`;
        imgWrap.style.borderRadius = '10px';
        imgWrap.style.display = 'flex';
        imgWrap.style.alignItems = 'center';
        imgWrap.style.justifyContent = 'center';
        const displayUrl = window.toDisplayableDriveImageUrl(url);
        if (Number(msg.mediaWidth) > 0 && Number(msg.mediaHeight) > 0) {
            imgWrap.style.aspectRatio = `${Number(msg.mediaWidth)} / ${Number(msg.mediaHeight)}`;
            imgWrap.style.width = '100%';
            imgWrap.style.maxWidth = '340px';
        } else {
            imgWrap.classList.add('orion-media-placeholder');
        }
        const img = document.createElement('img');
        img.src = displayUrl;
        if (window.Orion?.mediaCache?.image?.getOrFetch && /^https?:/i.test(displayUrl)) {
            const syncHit = window.Orion.mediaCache.image.getSync?.(displayUrl);
            if (syncHit) {
                img.src = syncHit;
                window.Orion.mediaCache.decodeImage?.(img);
            } else {
                window.Orion.mediaCache.image.getOrFetch(displayUrl).then((bUrl) => {
                    if (bUrl && img.isConnected) {
                        img.src = bUrl;
                        window.Orion.mediaCache.decodeImage?.(img);
                    }
                }).catch(() => {});
            }
        }
        img.onload = () => imgWrap.classList.remove('orion-media-placeholder');
        img.dataset.rawUrl = url;
        img.dataset.senderName = msg.sender_name || msg.senderName || (isMe ? 'You' : 'Photo');
        img.className = 'chat-embedded-image';
        img.loading = shouldEagerMedia ? 'eager' : 'lazy';
        img.decoding = 'async';
        img.referrerPolicy = 'no-referrer';
        img.setAttribute('referrerpolicy', 'no-referrer');
        img.alt = 'Shared image';
        img.onclick = (e) => {
            e.stopPropagation();
            if (typeof window.blurActiveInputForMedia === 'function') window.blurActiveInputForMedia();
            if (typeof window.openOrionImageLightbox === 'function') {
                window.openOrionImageLightbox({
                    el: img,
                    url,
                    displayUrl: img.src,
                    senderName: msg.sender_name || msg.senderName || (isMe ? 'You' : 'Photo'),
                    senderUid,
                    timestamp: msg.timestamp || msg.createdAt || 0
                });
            } else {
                openImageLightbox(url);
            }
        };
        const markLoaded = () => {
            img.classList.add('img-loaded');
            imgWrap.classList.add('is-loaded');
            const liveCont = document.getElementById('messages-container') || cont;
            if (liveCont && window.isOrionInitialPinActive?.()) {
                liveCont.scrollTop = liveCont.scrollHeight;
            }
        };
        img.addEventListener('load', markLoaded, { once: true });
        img.onerror = () => {
            if (!img.dataset.driveFallbackTried && window.extractDriveFileId(url)) {
                window.handleDriveImgError(img, url);
                return;
            }
            img.classList.add('img-loaded');
            imgWrap.classList.add('is-loaded');
        };
        if (img.complete && img.naturalWidth > 0) {
            markLoaded();
        }
        imgWrap.appendChild(img);
        if (isGifMedia && !msg.fromSavedGif && typeof window.isGifSaved === 'function' && !window.isGifSaved(url)) {
            const saveBtn = document.createElement('button');
            saveBtn.type = 'button';
            saveBtn.className = 'save-gif-pill-btn';
            saveBtn.dataset.gifNorm = typeof window.normalizeGifUrl === 'function' ? window.normalizeGifUrl(url) : url;
            saveBtn.innerHTML = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"></path></svg><span>Save</span>`;
            saveBtn.title = 'Save GIF';
            saveBtn.setAttribute('aria-label', 'Save GIF');
            saveBtn.onclick = (e) => {
                e.stopPropagation();
                e.preventDefault();
                if (typeof window.saveOrionGif === 'function') {
                    window.saveOrionGif(url);
                }
            };
            imgWrap.appendChild(saveBtn);
        }
        msgContent.appendChild(imgWrap);
    });

    if (msg.videoUrl) {
        const vidId = (typeof window.Orion?.native?.extractGoogleDriveFileId === 'function'
            ? window.Orion.native.extractGoogleDriveFileId(msg.videoUrl)
            : null)
            || window.extractDriveFileId(msg.videoUrl)
            || (() => {
                const m = msg.videoUrl.match(/[?&]id=([^&]+)/) || msg.videoUrl.match(/\/d\/([a-zA-Z0-9_-]+)/);
                return m ? m[1] : null;
            })();
        const primaryVideoUrl = window.toDirectDriveVideoUrl(msg.videoUrl);
        const keylessVideoUrl = (typeof window.Orion?.native?.normalizeDriveDownloadUrl === 'function'
            ? window.Orion.native.normalizeDriveDownloadUrl(msg.videoUrl)
            : (vidId ? `https://drive.usercontent.google.com/download?id=${encodeURIComponent(vidId)}&export=download&confirm=t` : msg.videoUrl));
        const videoFilename = msg.fileName || (vidId ? `orion-video-${vidId.slice(0, 10)}.mp4` : `orion-video-${msg.timestamp || Date.now()}.mp4`);
        const videoMime = msg.mimeType || 'video/mp4';
        const workerStreamUrl = (vidId && typeof CLOUDFLARE_FCM_WORKER_URL === 'string' && CLOUDFLARE_FCM_WORKER_URL)
            ? `${CLOUDFLARE_FCM_WORKER_URL}/api/drive-media/${encodeURIComponent(vidId)}?name=${encodeURIComponent(videoFilename)}`
            : '';

        const streamCandidates = [];
        const pushUnique = (u) => {
            if (u && !streamCandidates.includes(u)) streamCandidates.push(u);
        };
        pushUnique(workerStreamUrl);
        pushUnique(primaryVideoUrl);
        pushUnique(keylessVideoUrl);
        pushUnique(msg.videoUrl);

        // Classic HTML5 <video controls playsinline> — NEVER fall back to Google Drive /preview iframe,
        // NEVER set crossOrigin on chat playback <video>, and NEVER overlay floating download buttons.
        const wrapper = document.createElement('div');
        wrapper.className = 'chat-video-wrapper';
        wrapper.dataset.rawVideoUrl = msg.videoUrl;
        wrapper.dataset.videoUrl = workerStreamUrl || keylessVideoUrl;
        wrapper.dataset.videoName = videoFilename;
        wrapper.dataset.videoMime = videoMime;

        const videoEl = document.createElement('video');
        videoEl.className = 'chat-video-player';
        videoEl.controls = true;
        videoEl.playsInline = true;
        videoEl.setAttribute('playsinline', '');
        videoEl.preload = 'metadata';
        videoEl.removeAttribute('crossorigin');
        videoEl.dataset.rawVideoUrl = msg.videoUrl;
        videoEl.dataset.videoUrl = workerStreamUrl || keylessVideoUrl;
        videoEl.dataset.videoName = videoFilename;
        videoEl.dataset.videoMime = videoMime;

        const inlinePoster = msg.posterDataUrl || '';
        const remotePosterUrl = msg.posterUrl || '';
        const syncPoster = inlinePoster
            || (remotePosterUrl && window.Orion?.mediaCache?.poster?.getSync?.(remotePosterUrl))
            || (workerStreamUrl && window.Orion?.mediaCache?.poster?.getSync?.(workerStreamUrl))
            || window.Orion?.mediaCache?.poster?.getSync?.(primaryVideoUrl)
            || window.Orion?.mediaCache?.poster?.getSync?.(keylessVideoUrl)
            || '';
        if (syncPoster) {
            videoEl.poster = syncPoster;
            wrapper.dataset.videoPoster = syncPoster;
        } else if (remotePosterUrl) {
            videoEl.poster = remotePosterUrl;
            wrapper.dataset.videoPoster = remotePosterUrl;
            window.Orion?.mediaCache?.poster?.getOrFetch?.(remotePosterUrl).then((bUrl) => {
                if (bUrl && videoEl.isConnected) {
                    videoEl.poster = bUrl;
                    wrapper.dataset.videoPoster = bUrl;
                }
            }).catch(() => {});
        } else if (typeof window.observeOrionVideoForCache === 'function' && window.Orion?.mediaCache?.poster?.extractLegacyPosterQueued) {
            window.observeOrionVideoForCache(wrapper, () => {
                const posterSource = workerStreamUrl || primaryVideoUrl;
                window.Orion.mediaCache.poster.extractLegacyPosterQueued(posterSource).then((bUrl) => {
                    if (bUrl && videoEl.isConnected && !videoEl.poster) {
                        videoEl.poster = bUrl;
                        wrapper.dataset.videoPoster = bUrl;
                    }
                }).catch(() => {});
            });
        }

        const cachedSyncUrl = (workerStreamUrl && window.Orion?.mediaCache?.getSync?.(workerStreamUrl))
            || window.Orion?.mediaCache?.getSync?.(primaryVideoUrl)
            || window.Orion?.mediaCache?.getSync?.(keylessVideoUrl);
        let candidateIdx = cachedSyncUrl ? -1 : 0;
        const initialSrc = cachedSyncUrl || streamCandidates[0] || msg.videoUrl;
        videoEl.src = initialSrc;

        videoEl.addEventListener('loadedmetadata', () => {
            wrapper.classList.add('is-loaded');
        }, { once: true });

        videoEl.addEventListener('click', (e) => {
            e.stopPropagation();
            if (typeof window.blurActiveInputForMedia === 'function') window.blurActiveInputForMedia();
        });

        videoEl.addEventListener('error', () => {
            console.warn('[Orion Video] Playback error:', {
                code: videoEl.error?.code,
                message: videoEl.error?.message,
                networkState: videoEl.networkState,
                readyState: videoEl.readyState,
                src: videoEl.currentSrc || videoEl.src
            });
            // If a cached blob: URL failed (e.g. stale cache), drop to live candidates[0]
            if (candidateIdx < 0) {
                candidateIdx = 0;
            } else {
                candidateIdx += 1;
            }
            const nextSrc = streamCandidates[candidateIdx];
            if (!nextSrc || nextSrc === videoEl.currentSrc || nextSrc === videoEl.src) return;
            videoEl.src = nextSrc;
            try { videoEl.load(); } catch (_) {}
        });

        wrapper.appendChild(videoEl);
        msgContent.appendChild(wrapper);
    }

    if (msg.type === 'location' && Number.isFinite(Number(msg.lat)) && Number.isFinite(Number(msg.lng))) {
        const lat = Number(msg.lat);
        const lng = Number(msg.lng);
        const coordsText = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
        const mapsUrl = `https://maps.google.com/?q=${encodeURIComponent(lat)},${encodeURIComponent(lng)}`;
        const locCard = document.createElement('div');
        locCard.className = 'orion-location-card';
        locCard.innerHTML = `
            <div class="orion-location-title"><span>📍</span><span>${escapeHTML(msg.label || 'Shared Location')}</span></div>
            <div class="orion-location-coords">${escapeHTML(coordsText)}${msg.accuracy ? ` · ~${Math.round(Number(msg.accuracy))}m` : ''}</div>
            <div class="orion-location-actions">
                <button type="button" class="glass-btn-secondary" data-loc-act="copy" style="font-size:11.5px;padding:5px 10px;">Copy Coordinates</button>
                <a href="${escapeHTML(mapsUrl)}" target="_blank" rel="noopener noreferrer" class="glass-btn-primary" style="font-size:11.5px;padding:5px 10px;text-decoration:none;text-align:center;">Open in Maps</a>
            </div>
        `;
        locCard.querySelector('[data-loc-act="copy"]')?.addEventListener('click', async (e) => {
            e.stopPropagation();
            const ok = await copyTextToClipboard(coordsText);
            if (ok) showNotification?.('Coordinates copied!', 'success');
        });
        msgContent.appendChild(locCard);
    }

    if ((msg.type === 'audio' || msg.type === 'voice') && (msg.audioUrl || msg.voiceUrl)) {
        const audioCard = document.createElement('div');
        audioCard.className = 'orion-audio-player-card';
        const src = msg.audioUrl || msg.voiceUrl;
        const durSec = msg.durationMs ? Math.max(1, Math.round(Number(msg.durationMs) / 1000)) : 0;
        const durLabel = durSec ? `${Math.floor(durSec / 60)}:${String(durSec % 60).padStart(2, '0')}` : '';
        audioCard.innerHTML = `
            <audio controls preload="metadata" src="${escapeHTML(src)}"></audio>
            ${durLabel ? `<span style="font-size:11px;opacity:0.75;font-family:monospace;">${durLabel}</span>` : ''}
        `;
        msgContent.appendChild(audioCard);
    }

    if (msg.type === 'file' || msg.fileUrl) {
        const rawFileUrl = msg.fileUrl || '';
        const fileId = msg.fileId || window.extractDriveFileId(rawFileUrl) || '';
        const fileName = msg.fileName || 'Attachment';
        const downloadUrl = fileId
            ? `${CLOUDFLARE_FCM_WORKER_URL}/download-file/${encodeURIComponent(fileId)}?name=${encodeURIComponent(fileName)}`
            : (rawFileUrl || '#');
        const fileSizeNum = Number(msg.fileSize || 0);
        const formattedSize = fileSizeNum > 0 ? formatStorageBytes(fileSizeNum) : '';
        const extMatch = String(fileName).match(/\.([a-zA-Z0-9]{1,8})$/);
        const extLabel = extMatch ? extMatch[1].toUpperCase() : '';
        const subParts = [formattedSize, extLabel].filter(Boolean);

        const fileCard = document.createElement('div');
        fileCard.className = 'chat-file-card orion-embed-card is-file';
        fileCard.innerHTML = `
            <div class="chat-file-icon" aria-hidden="true">${window.getOrionSvg('fileText', 20)}</div>
            <div class="chat-file-meta">
                <div class="chat-file-name" title="${escapeHTML(fileName)}">${escapeHTML(fileName)}</div>
                ${subParts.length > 0 ? `<div class="chat-file-sub">${escapeHTML(subParts.join(' · '))}</div>` : ''}
            </div>
            <a class="chat-file-download-btn" href="${escapeHTML(downloadUrl)}" download="${escapeHTML(fileName)}" rel="noopener" title="Download file" aria-label="Download ${escapeHTML(fileName)}">
                <span class="orion-ui-icon">${window.getOrionSvg('download', 15)}</span>
                <span>Download</span>
            </a>
        `;
        const dlLink = fileCard.querySelector('.chat-file-download-btn');
        if (dlLink) {
            dlLink.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                window.downloadOrionFile(fileId || rawFileUrl, fileName);
            });
        }
        msgContent.appendChild(fileCard);
    }

    if (!isGameInviteMsg && (htmlContent || (!hasMediaAttachment && !formatted.youtubeId && !formatted.tiktokId && !formatted.tiktokShort && !formatted.instagramId && formatted.joinChatIds.length === 0))) {
        const textNode = document.createElement('div');
        const isWinnerAnnouncement = isSystem && /\b(?:winner|won)\b|\u{1F3C6}/i.test(String(msg.text || ''));
        if (isSystem) {
            textNode.className = `msg-text-body orion-system-callout${isWinnerAnnouncement ? ' is-winner' : ''}`;
            let cleanSysHtml = htmlContent.replace(/^(?:\u{1F0CF}|<img[^>]*alt=["']🃏["'][^>]*>)?\s*<strong>\s*UNO No Mercy Winner:\s*<\/strong>\s*/i, '');
            textNode.innerHTML = cleanSysHtml;
        } else {
            textNode.className = hasMediaAttachment ? 'msg-text-body msg-media-caption' : 'msg-text-body';
            textNode.innerHTML = htmlContent;
        }
        if (formatted.isQuoteCard && orionState.currentChatId && !isSavedMessagesChatId(orionState.currentChatId) && orionState.currentChatId !== BUG_REPORTS_CHANNEL_ID) {
            const qCard = textNode.querySelector('.orion-quote-card');
            if (qCard) {
                const saveBtn = document.createElement('button');
                saveBtn.type = 'button';
                saveBtn.className = 'orion-quote-hof-save-btn';
                saveBtn.title = 'Save to Quote Hall of Fame';
                saveBtn.setAttribute('aria-label', 'Save quote to Hall of Fame');
                saveBtn.innerHTML = '⭐';
                saveBtn.onclick = (e) => {
                    e.stopPropagation();
                    if (typeof window.saveQuoteToHallOfFame === 'function') {
                        window.saveQuoteToHallOfFame(orionState.currentChatId, messageId, msg);
                    }
                };
                qCard.appendChild(saveBtn);
            }
        }
        const firstEmbed = !hasMediaAttachment
            ? msgContent.querySelector('.image-embed-wrapper, .chat-video-wrapper, .drive-video-wrapper, .chat-file-card, .channel-update-card')
            : null;
        msgContent.insertBefore(textNode, firstEmbed || null);
    }

    if (formatted.youtubeId) {
        const ytId = formatted.youtubeId;
        const ytCacheKey = `yt:${ytId}`;
        const thumbUrl = `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`;
        const ytCard = document.createElement('div');
        ytCard.className = `yt-facade-card${formatted.youtubeIsShort ? ' is-youtube-short' : ''}`;
        ytCard.dataset.ytId = ytId;

        const thumb = document.createElement('img');
        thumb.className = 'yt-facade-thumb';
        thumb.alt = 'YouTube video thumbnail';
        thumb.loading = shouldEagerMedia ? 'eager' : 'lazy';
        thumb.decoding = 'async';
        thumb.referrerPolicy = 'no-referrer';
        const syncThumb = window.Orion?.mediaCache?.image?.getSync?.(thumbUrl);
        thumb.src = syncThumb || thumbUrl;
        if (syncThumb) {
            window.Orion?.mediaCache?.decodeImage?.(thumb);
        } else if (window.Orion?.mediaCache?.image?.getOrFetch) {
            window.Orion.mediaCache.image.getOrFetch(thumbUrl).then((bUrl) => {
                if (bUrl && thumb.isConnected) {
                    thumb.src = bUrl;
                    window.Orion?.mediaCache?.decodeImage?.(thumb);
                }
            }).catch(() => {});
        }

        const scrim = document.createElement('div');
        scrim.className = 'yt-facade-scrim';
        const playBtn = document.createElement('div');
        playBtn.className = 'yt-facade-play-btn';
        playBtn.setAttribute('aria-label', 'Play YouTube video');
        playBtn.innerHTML = `<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4"></polygon></svg>`;

        const metaBox = document.createElement('div');
        metaBox.className = 'yt-facade-meta';
        const titleEl = document.createElement('div');
        titleEl.className = 'yt-facade-title';
        const authorEl = document.createElement('div');
        authorEl.className = 'yt-facade-author';

        const cachedYt = window.Orion?.store?.getLinkPreview?.(ytCacheKey);
        if (cachedYt && cachedYt.title) {
            titleEl.textContent = cachedYt.title;
            authorEl.textContent = cachedYt.author || 'YouTube';
        } else {
            titleEl.textContent = formatted.youtubeIsShort ? 'YouTube Short' : 'YouTube Video';
            authorEl.textContent = 'Tap to play';
            fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${ytId}`)}&format=json`)
                .then((r) => (r.ok ? r.json() : null))
                .then((info) => {
                    if (!info) return;
                    const meta = {
                        title: String(info.title || ''),
                        author: String(info.author_name || 'YouTube'),
                        siteName: 'YouTube',
                        thumbnailUrl: thumbUrl,
                        videoId: ytId
                    };
                    window.Orion?.store?.setLinkPreview?.(ytCacheKey, meta);
                    if (titleEl.isConnected && meta.title) {
                        titleEl.textContent = meta.title;
                        authorEl.textContent = meta.author;
                    }
                })
                .catch(() => {});
        }
        metaBox.appendChild(titleEl);
        metaBox.appendChild(authorEl);
        ytCard.appendChild(thumb);
        ytCard.appendChild(scrim);
        ytCard.appendChild(playBtn);
        ytCard.appendChild(metaBox);

        ytCard.addEventListener('click', (e) => {
            e.stopPropagation();
            if (ytCard.dataset.iframeMounted === '1') return;
            ytCard.dataset.iframeMounted = '1';
            ytCard.innerHTML = `<iframe src="https://www.youtube.com/embed/${ytId}?autoplay=1" style="width:100%;height:100%;border:0;" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>`;
        });
        msgContent.appendChild(ytCard);
    }

    if (formatted.tiktokId) {
        const ttWrap = document.createElement('div');
        ttWrap.className = 'tt-embed-wrapper';
        ttWrap.innerHTML = `<iframe src="https://www.tiktok.com/embed/v2/${formatted.tiktokId}?lang=en-US" style="border:0; width:100%; height:580px; border-radius:12px; background:#000;" allow="encrypted-media;" allowfullscreen></iframe>`;
        msgContent.appendChild(ttWrap);
    } else if (formatted.tiktokShort) {
        const ttWrap = document.createElement('div');
        ttWrap.className = 'tt-embed-wrapper';
        ttWrap.style.cssText = 'padding: 12px; background: rgba(255,255,255,0.04); border-radius: 12px; font-size: 11.5px; opacity: 0.7; margin-top: 10px; border: 1px solid var(--glass-border); text-align: center;';
        ttWrap.innerText = 'TikTok mobile links cannot be embedded directly. Click the link above to watch.';
        msgContent.appendChild(ttWrap);
    }

    if (formatted.instagramId) {
        const igWrap = document.createElement('div');
        igWrap.className = 'ig-embed-wrapper';
        igWrap.innerHTML = `
            <iframe src="https://www.instagram.com/p/${formatted.instagramId}/embed" 
                    style="border:0; width:100%; height:540px; border-radius:12px; background:#fff;" 
                    allowfullscreen>
            </iframe>
        `;
        msgContent.appendChild(igWrap);
    }

    formatted.joinChatIds.forEach(id => {
        renderJoinCard(id, msgContent);
    });

    if (formatted.previewUrls?.length > 0 && typeof window.attachLinkPreviewCards === 'function') {
        window.attachLinkPreviewCards(msgContent, formatted.previewUrls);
    }

    if (!isSystem) {
        attachTouchQuickActionsToggle(bubble, wrap);
    }

    assembleMessageWrapper(wrap, {
        messageId,
        msg,
        senderUid,
        isMe,
        isSystem,
        bubble
    });
    if (window.twemoji) twemoji.parse(wrap);
    return wrap;
}

function patchMessageElementInPlace(wrap, messageId, msg) {
    if (!wrap || !msg) return;

    if (msg.timestamp) {
        wrap.dataset.timestamp = msg.timestamp;
    }

    // Update timestamp / edited / viewedBy counter cleanly
    const tsEl = wrap.querySelector('.msg-timestamp');
    if (tsEl) {
        tsEl.innerHTML = buildMessageTimestampHtml(msg);
        if (window.twemoji) twemoji.parse(tsEl);
    }

    const isMePatch = (msg.sender_id || msg.sender || msg.senderId) === auth.currentUser?.uid;
    const isSysPatch = (msg.sender_id || msg.sender) === 'system' || msg.type === 'system';
    const patchBubble = wrap.querySelector('.msg-bubble');
    if (!isSysPatch) {
        wrap._quickActionsContext = { messageId, msg, bubble: patchBubble, isMe: isMePatch };
    }
    const existingQuickBar = wrap.querySelector('.msg-quick-actions:not(.msg-quick-actions--context)');
    if (existingQuickBar) {
        existingQuickBar.remove();
    }

    // Update Poll in place without rebuilding or moving wrapper
    if (msg.poll && wrap.classList.contains('poll-msg')) {
        const bubble = wrap.querySelector('.poll-bubble');
        if (bubble) {
            bubble._replyData = {
                messageId,
                text: msg.poll?.question ? `[Poll: ${msg.poll.question}]` : '[Poll]',
                senderName: msg.sender_name || bubble.dataset.senderName || 'User'
            };
            const card = bubble.querySelector('.orion-poll-card');
            if (card) {
                patchPollCardInPlace(card, messageId, msg.poll);
            } else {
                bubble.replaceChildren(createPollCardElement(messageId, msg.poll));
            }
        }
        return;
    }

    const bubble = wrap.querySelector('.msg-bubble');
    if (bubble) {
        const patchReplyFallback = (msg.type === 'file' || msg.fileUrl)
            ? (msg.fileName ? `[File: ${msg.fileName}]` : '[File]')
            : '';
        bubble._replyData = {
            messageId,
            text: msg.stickerId ? '[Sticker]' : (msg.text || patchReplyFallback),
            senderName: msg.sender_name || bubble.dataset.senderName || 'User'
        };
    }

    if (msg.stickerId) {
        syncReactionsContainerInPlace(bubble, messageId, msg.reactions, msg.reactionMeta || null);
        return;
    }

    const msgContent = wrap.querySelector('.msg-content');
    syncReactionsContainerInPlace(msgContent, messageId, msg.reactions, msg.reactionMeta || null);

    const prevText = wrap.dataset.textValue || '';
    const newText = msg.text || '';
    const prevMediaKey = wrap.dataset.mediaKey || '||';
    const newMediaKey = `${msg.imageUrl || ''}|${msg.videoUrl || ''}|${msg.fileUrl || ''}`;

    if (newMediaKey !== prevMediaKey) {
        // Media URL itself changed: rebuild only this message cleanly
        const isConsecutive = wrap.classList.contains('consecutive');
        const rebuilt = buildMessageElement(messageId, msg, isConsecutive);
        wrap.replaceWith(rebuilt);
        if (typeof window.updateMessageGrouping === 'function') {
            window.updateMessageGrouping(rebuilt);
        }
        return;
    }

    if (newText !== prevText && msgContent) {
        const isGameInviteMsg = Boolean(msg.gameInvite || msg.isGameInvite);
        const { htmlContent, formatted } = buildFormattedMessageHtml(msg);
        if (patchBubble) patchBubble.classList.toggle('orion-quote-bubble', Boolean(formatted.isQuoteCard));
        const hasMediaAttachment = Boolean(formatted.imageUrls.length > 0 || msg.videoUrl || msg.fileUrl || msg.type === 'file');
        wrap.classList.toggle('has-media', Boolean(hasMediaAttachment || formatted.youtubeId || formatted.tiktokId || formatted.tiktokShort || formatted.instagramId));
        const isMePatchMent = (msg.sender_id || msg.sender || msg.senderId) === auth.currentUser?.uid;
        wrap.classList.toggle('user-mentioned', !isMePatchMent && Boolean(window.Orion?.isUserMentionedInMessage?.(msg, auth.currentUser?.uid || '', currentChatMemberNames)));
        let textNode = msgContent.querySelector('.msg-text-body');
        const shouldShowText = Boolean(!isGameInviteMsg && (htmlContent || (!hasMediaAttachment && !formatted.youtubeId && !formatted.tiktokId && !formatted.tiktokShort && !formatted.instagramId && formatted.joinChatIds.length === 0)));

        if (shouldShowText) {
            if (!textNode) {
                textNode = document.createElement('div');
                textNode.className = hasMediaAttachment ? 'msg-text-body msg-media-caption' : 'msg-text-body';
                const insertBeforeTarget = hasMediaAttachment
                    ? msgContent.querySelector('.yt-embed-wrapper, .tt-embed-wrapper, .ig-embed-wrapper, .join-card-embed')
                    : msgContent.querySelector('.image-embed-wrapper, .chat-video-wrapper, .drive-video-wrapper, .chat-file-card, .yt-embed-wrapper, .tt-embed-wrapper, .ig-embed-wrapper, .join-card-embed, .channel-update-card');
                msgContent.insertBefore(textNode, insertBeforeTarget || null);
            } else {
                textNode.classList.toggle('msg-media-caption', hasMediaAttachment);
            }
            textNode.innerHTML = htmlContent;
            if (window.twemoji) twemoji.parse(textNode);
        } else if (textNode) {
            textNode.remove();
        }
        if (typeof window.attachLinkPreviewCards === 'function') {
            if (formatted.previewUrls?.length > 0) {
                window.attachLinkPreviewCards(msgContent, formatted.previewUrls);
            } else {
                msgContent.querySelectorAll('.orion-link-preview').forEach((n) => n.remove());
            }
        }
        wrap.dataset.textValue = newText;
    }

    if (msg.expired && (msg.gameInvite || msg.isGameInvite)) {
        const embedCard = wrap.querySelector('.game-invite-bubble.orion-embed-card');
        if (embedCard && embedCard.dataset.hasGameNode !== '1') {
            const inviteType = normalizeGameTypeKey(msg.gameType || msg.type);
            renderGameEmbedCardState(embedCard, {
                chatId: orionState.currentChatId,
                messageId,
                gameId: msg.gameId || embedCard.dataset.gameId || null,
                inviteType,
                msgData: msg,
                gameData: null
            });
        }
    }
}

function renderMessage(msg, isConsecutive = false, messageId, options = {}) {
    const existing = document.getElementById(`msg-${messageId}`);
    if (existing) {
        patchMessageElementInPlace(existing, messageId, msg);
        return existing;
    }
    const el = buildMessageElement(messageId, msg, isConsecutive, options);
    const cont = document.getElementById('messages-container');
    if (cont) {
        window.insertMessageInOrder(cont, el);
        window.updateMessageGrouping(el);
        if (el.nextElementSibling && el.nextElementSibling.dataset?.msgId) {
            window.updateMessageGrouping(el.nextElementSibling);
        }
        window.syncDateDividers(cont);
        if (typeof window.syncRecentMessageFlags === 'function') window.syncRecentMessageFlags(cont);
    }
    return el;
}

function createTypingIndicator() {
    const el = document.createElement('div');
    el.id = 'typing-indicator';
    document.querySelector('.glass-main').appendChild(el);
    return el;
}

if (orionState.isCurrentlyTyping === undefined) orionState.isCurrentlyTyping = false;

if (orionState.lastTypingWriteAt === undefined) orionState.lastTypingWriteAt = 0;

function updateTypingStatus(isTyping) {
    if (!orionState.currentChatId || !auth.currentUser) return;
    if (isSystemChannelId(orionState.currentChatId) || isSavedMessagesChatId(orionState.currentChatId)) return;

    const myUid = auth.currentUser.uid;
    const typingRef = ref(db, `typing/${orionState.currentChatId}/${myUid}`);

    if (isTyping) {
        const myData = orionState.currentChatMemberData?.[myUid];
        const amIProtectedAdmin = window.isGlobalAdmin() || window.isGroupAdmin(window.currentActiveGroupData, myUid, { chatData: orionState.currentChatData, memberData: orionState.currentChatMemberData });
        if ((!window.isGlobalAdmin() && window.isActiveMuteEntry(window.currentSystemMuteData)) ||
            (!amIProtectedAdmin && ((myData && myData.mutedUntil && myData.mutedUntil > Date.now()) ||
            (window.currentGroupMuteData && window.currentGroupMuteData.mutedUntil > Date.now())))) {
            return;
        }
        const now = Date.now();
        if (orionState.isCurrentlyTyping && (now - orionState.lastTypingWriteAt) < 2500) {
            return;
        }
        orionState.isCurrentlyTyping = true;
        orionState.lastTypingWriteAt = now;

        const currentUsername = window.currentUserData?.username ||
            document.getElementById('current-user-name')?.innerText ||
            auth.currentUser?.displayName ||
            'Someone';
        const payload = {
            name: String(currentUsername).substring(0, 15),
            ts: typeof window.getServerTime === 'function' ? window.getServerTime() : now
        };
        try {
            onDisconnect(typingRef).remove().catch(() => {});
        } catch (_) {}
        set(typingRef, payload).catch(() => {
            orionState.isCurrentlyTyping = false;
            orionState.lastTypingWriteAt = 0;
        });
    } else {
        if (!orionState.isCurrentlyTyping && orionState.lastTypingWriteAt === 0) return;
        orionState.isCurrentlyTyping = false;
        orionState.lastTypingWriteAt = 0;
        if (orionState.typingTimeout) {
            clearTimeout(orionState.typingTimeout);
            orionState.typingTimeout = null;
        }
        remove(typingRef).catch(() => {});
    }
}

async function deleteGroup(chatId) { // This function now deletes an entire logical group
    // Swapping Yes and No options: Making "No" the primary (returns true) and "Yes" the secondary (returns false)
    // This ensures the highlighted button is the safe "Keep" option.
    const stopAction = await showConfirm("Delete Group", "PERMANENTLY DELETE GROUP? This will remove all messages and history for everyone.", false, "", "No, Keep it", "Yes, Delete");
    if (stopAction) return;
    
    const updates = {};
    let chatIdsToDelete = [chatId]; // Start with the current chat

    const chatSnap = await get(ref(db, `chats/${chatId}`));
    const chatData = chatSnap.val();

    if (!chatData) {
        showNotification("Chat not found.", "error");
        return;
    }

    // If it's part of a larger group, find all channels in that group
    if (chatData.groupId) {
        const allChatsSnap = await get(query(ref(db, 'chats'), orderByChild('groupId'), equalTo(chatData.groupId)));
        chatIdsToDelete = []; // Reset to include all channels in the group
        allChatsSnap.forEach(childSnap => {
            chatIdsToDelete.push(childSnap.key);
        });
        // Also delete the group entry itself from the /groups node
        updates[`/groups/${chatData.groupId}`] = null;
    }

    for (const idToDelete of chatIdsToDelete) {
        const membersSnap = await get(ref(db, `members/${idToDelete}`));
        const members = membersSnap.val() || {};

        updates[`/chats/${idToDelete}`] = null;
        updates[`/messages/${idToDelete}`] = null;
        updates[`/members/${idToDelete}`] = null;
        updates[`/typing/${idToDelete}`] = null;

        Object.keys(members).forEach(uid => {
            updates[`/user_chats/${uid}/${idToDelete}`] = null;
            updates[`/unread/${uid}/${idToDelete}`] = null;
        });
    }

    try {
        await update(ref(db), updates);
        exitChat();
        closeAnimatedModal(document.getElementById('edit-group-modal'));
        showNotification("Group and all its channels deleted successfully.", "success");
    } catch (err) {
        console.error("Error deleting group:", err);
        showNotification("Failed to delete group.", "error");
    }
}

async function deletePrivateChat(chatId) {
    const confirmed = await showConfirm("Delete Chat", "This will permanently delete the entire conversation and all messages for BOTH users. This cannot be undone.");
    if (!confirmed) return;

    try {
        // Private chat IDs in this app are composed of two UIDs separated by an underscore
        const uids = chatId.split('_');
        if (uids.length !== 2) {
            showNotification("Invalid private chat ID.", "error");
            return;
        }

        const updates = {};
        updates[`/chats/${chatId}`] = null;
        updates[`/messages/${chatId}`] = null;
        updates[`/members/${chatId}`] = null;
        updates[`/typing/${chatId}`] = null;

        // Remove references for both users involved
        uids.forEach(uid => {
            updates[`/user_chats/${uid}/${chatId}`] = null;
            updates[`/unread/${uid}/${chatId}`] = null;
        });

        await update(ref(db), updates);
        exitChat();
        showNotification("Conversation deleted successfully.", "success");
    } catch (err) {
        console.error("Delete private chat error:", err);
        showNotification("Failed to delete conversation.", "error");
    }
}

async function renderMembersList(msnap, groupCreatorId) {
    const mList = document.getElementById('members-list-content');
    mList.innerHTML = '';
    const membersMap = msnap.val();
    if (!membersMap) return;

    let memberUids = Object.keys(membersMap);
    const betaMembersCountEl = document.getElementById('beta-members-count');
    if (betaMembersCountEl) betaMembersCountEl.textContent = String(memberUids.length);
    const myUid = auth.currentUser.uid;
    const amICreator = myUid === groupCreatorId;
    const myRole = membersMap[myUid]?.role || orionState.currentChatMemberData?.[myUid]?.role || 'member';
    const amIAdmin = myRole === 'admin' || amICreator || window.isGlobalAdmin();
    const amIMod = myRole === 'mod' || myRole === 'moderator' || window.isGlobalModOrAdmin();
    const canModerate = amIAdmin || amIMod;

    const groupId = orionState.currentChatData?.groupId || orionState.currentChatId;
    let mutedUsers = {};
    let groupSnapshotData = null;
    if (groupId) {
        try {
            if (typeof window.Orion?.watchGroupRolesAndBans === 'function') {
                window.Orion.watchGroupRolesAndBans(groupId);
            }
            const gSnap = await get(ref(db, `groups/${groupId}`));
            groupSnapshotData = gSnap.val() || null;
            mutedUsers = groupSnapshotData?.mutedUsers || {};
        } catch (e) {}
    }

    // Sub-channel creation button logic
    const subChannelBtn = document.getElementById('open-subchannel-modal-btn');
    if (subChannelBtn) {
        const myRole = orionState.currentChatMemberData?.[myUid]?.role || window.currentActiveGroupData?.roles?.[myUid];
        const hasGroupPerm = myRole === 'admin' || myRole === 'mod' || myRole === 'moderator' || amICreator || Boolean(window.isGlobalAdmin?.());
        get(ref(db, `chats/${orionState.currentChatId}`)).then(snap => {
            const gId = snap.val()?.groupId;
            subChannelBtn.style.display = (hasGroupPerm && gId) ? 'block' : 'none';
            subChannelBtn.onclick = () => {
                if (gId) openCreateTextChannelModal(gId, orionState.currentChatId);
            };
        });
    }

    activeMemberStatusOffs.forEach(offFunc => offFunc());
    activeMemberStatusOffs.clear();
    // Note: We don't clear currentChatMemberNames/Pics here because we want to use them for messages

    // Fetch all member details first
    const memberDetailsPromises = memberUids.map(async (mUid) => {
        const uSnap = await get(ref(db, `users/${mUid}`));
        const uData = uSnap.val() || {};
        window.cacheOrionUserProfile(mUid, uData);
        if (window.isGlobalAdmin(uData)) {
            window.globalAdminUids.add(mUid);
        } else {
            window.globalAdminUids.delete(mUid);
        }
        const displayName = getDisplayName(uData);
        return { 
            uid: mUid,
            displayName: displayName,
            username: displayName || uData.username || '',
            profilePic: uData?.profilePic,
            isCreator: mUid === groupCreatorId,
            role: membersMap[mUid]?.role || 'member',
            status: uData?.status,
            isOnline: uData?.status === 'online'
        };
    });
    const memberDetails = await Promise.all(memberDetailsPromises);

    // Populate names cache for tooltips & refresh any cold-loaded @mentions
    memberDetails.forEach(m => {
        currentChatMemberNames.set(m.uid, m.displayName);
        currentChatMemberPics.set(m.uid, m.profilePic);
    });
    if (typeof window.scheduleMentionRefresh === 'function') window.scheduleMentionRefresh();

    // Prioritize users currently marked as online, then group creator, then alphabetically
    memberDetails.sort((a, b) => {
        const aOnline = (a.status === 'online' || a.isOnline) ? 1 : 0;
        const bOnline = (b.status === 'online' || b.isOnline) ? 1 : 0;

        // If one is online and the other isn't, online goes first
        if (bOnline !== aOnline) {
            return bOnline - aOnline;
        }
        // If both have the same status, group creator goes first
        if (a.isCreator !== b.isCreator) {
            return a.isCreator ? -1 : 1;
        }
        // If both have the same status, sort alphabetically by username
        return (a.username || a.displayName || '').localeCompare(b.username || b.displayName || '');
    });

    // Group members by hoisted roles (Discord-style uppercase sections)
    const sectionBuckets = new Map(); // key -> { label, order, members: [] }
    const addToBucket = (key, label, order, member) => {
        if (!sectionBuckets.has(key)) {
            sectionBuckets.set(key, { key, label, order, members: [] });
        }
        sectionBuckets.get(key).members.push(member);
    };

    for (const member of memberDetails) {
        const assignedRoles = (groupId && typeof window.Orion?.getMemberRoleObjects === 'function')
            ? window.Orion.getMemberRoleObjects(groupId, member.uid, groupSnapshotData)
            : [];
        const highestHoisted = assignedRoles.find((r) => Boolean(r.hoist)) || null;
        const highestColored = assignedRoles.find((r) => r.color && r.color !== '#888888') || assignedRoles[0] || null;
        member._highestRole = highestColored;
        if (member.isCreator) {
            addToBucket('__creator__', 'GROUP CREATOR', 10000, member);
        } else if (highestHoisted) {
            addToBucket(`role_${highestHoisted.id}`, String(highestHoisted.name).toUpperCase(), Number(highestHoisted.position || 50), member);
        } else if (member.role === 'admin') {
            addToBucket('__legacy_admin__', 'ADMIN', 95, member);
        } else if (member.role === 'mod' || member.role === 'moderator') {
            addToBucket('__legacy_mod__', 'MODERATOR', 70, member);
        } else {
            addToBucket('__members__', 'MEMBERS', 0, member);
        }
    }

    const sortedSections = Array.from(sectionBuckets.values()).sort((a, b) => b.order - a.order);
    const shouldShowHeaders = sortedSections.length > 1 || (sortedSections[0]?.key !== '__members__');

    for (const section of sortedSections) {
        if (shouldShowHeaders) {
            const headerEl = document.createElement('div');
            headerEl.className = 'role-section-header';
            headerEl.textContent = `${section.label} — ${section.members.length}`;
            mList.appendChild(headerEl);
        }
        for (const member of section.members) {
            const div = document.createElement('div');
            div.className = 'member-item';
            div.dataset.uid = member.uid;
            div.setAttribute('role', 'button');
            div.setAttribute('tabindex', '0');
            
            // Real-time profile listener for this specific member (status, name, nameplate)
            const userRef = ref(db, `users/${member.uid}`);
            const userOff = onValue(userRef, (uSnap) => {
                const uData = uSnap.val() || {};
                const isAdmin = uData.isAdmin === true || String(uData.isAdmin).toLowerCase() === "true";
                const isPremium = typeof window.hasActivePremium === 'function'
                    ? window.hasActivePremium(uData)
                    : (isAdmin || uData.type === "Premium");
                const resolvedPlate = resolveNameplateId(uData.nameplate);
                userNameplateCache.set(member.uid, resolvedPlate);
                const hasHat = window.userHasSantaHat(member.uid, resolvedPlate);
                div.classList.toggle('has-santa-hat', hasHat);
                const memberRole = membersMap[member.uid]?.role || member.role || 'member';
                const isCreator = member.uid === groupCreatorId;
                const displayUsername = (getDisplayName(uData) || "Unknown").substring(0, 15);
                const status = uData.status;
                const pfp = uData.profilePic ? window.toDisplayableDriveImageUrl(uData.profilePic) : '';
                const roleObj = member._highestRole || null;
                const roleColorStyle = roleObj?.color ? ` style="color:${escapeHTML(roleObj.color)};"` : '';

                let roleIcon = "";
                let roleSubtitleHtml = "";
                if (isCreator) {
                    roleIcon = `<span class="orion-ui-icon" style="margin-left:5px; color:#ffd700; flex-shrink:0;" title="Creator / Admin">${window.getOrionSvg('crown', 13)}</span>`;
                    roleSubtitleHtml = `<span class="member-role-subtitle is-creator">Group Creator</span>`;
                } else if (roleObj) {
                    roleIcon = roleObj.icon ? `<span style="margin-left:5px; font-size:12px; flex-shrink:0;" title="${escapeHTML(roleObj.name)}">${escapeHTML(roleObj.icon)}</span>` : '';
                    roleSubtitleHtml = `<span class="member-role-subtitle" style="color:${escapeHTML(roleObj.color)};">${escapeHTML(roleObj.name)}</span>`;
                } else if (memberRole === 'admin') {
                    roleIcon = `<span class="orion-ui-icon" style="margin-left:5px; color:#ffd700; flex-shrink:0;" title="Admin">${window.getOrionSvg('crown', 13)}</span>`;
                    roleSubtitleHtml = `<span class="member-role-subtitle is-admin">Admin</span>`;
                } else if (memberRole === 'mod' || memberRole === 'moderator') {
                    roleIcon = `<span class="orion-ui-icon" style="margin-left:5px; color:#38ef7d; flex-shrink:0;" title="Moderator">${window.getOrionSvg('shield', 13)}</span>`;
                    roleSubtitleHtml = `<span class="member-role-subtitle is-mod">Moderator</span>`;
                }

                const sidebarCsHtml = typeof window.formatOrionCustomStatusHtml === 'function'
                    ? window.formatOrionCustomStatusHtml(uData.customStatus, 'member-custom-status')
                    : '';

                div.innerHTML = `
                    <span class="orion-nameplate-clip nameplate-bg" aria-hidden="true"></span>
                    <div class="member-item-content">
                        <div class="member-avatar-container">
                            <div class="avatar-wrap">
                                ${pfp ? `<img src="${escapeHTML(pfp)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)" class="member-avatar-img">` : `<div class="avatar-sm">${window.getOrionSvg('user', 16)}</div>`}
                                ${hasHat ? window.getSantaHatSvgHtml() : ''}
                            </div>
                            <span class="status-dot ${status === 'online' ? 'online' : ''}"></span>
                        </div>
                        <div class="member-text-stack">
                            <div class="member-name-row">
                                <span class="member-name"${roleColorStyle}>${escapeHTML(displayUsername)}</span>${roleIcon}
                            </div>
                            ${roleSubtitleHtml}
                            ${sidebarCsHtml}
                        </div>
                    </div>
                `;
                applyNameplateToElement(div, uData.nameplate, isPremium);
                twemoji.parse(div);
                
                // Update cache for tooltips & refresh mentions if display name changed
                const prevCachedName = currentChatMemberNames.get(member.uid);
                currentChatMemberNames.set(member.uid, displayUsername);
                if (prevCachedName !== displayUsername && typeof window.scheduleMentionRefresh === 'function') {
                    window.scheduleMentionRefresh();
                }
                currentChatMemberPics.set(member.uid, pfp);
                currentChatMemberBadges.set(member.uid, memberRole);
                updateMessageAvatarsForUser(member.uid, pfp); // Update avatars in existing messages
                window.updateMessageSantaHatsForUser(member.uid);
                updateMessageBadgesForUser(member.uid, memberRole); // Update badges in existing messages
            });
            activeMemberStatusOffs.set(member.uid, userOff);
            window.registerChatCleanup(userOff);

            div.onclick = (e) => {
                e.stopPropagation(); // Prevent the global "click outside" listener from closing the panel
                if (typeof window.openMiniProfilePopover === 'function') {
                    window.openMiniProfilePopover({
                        targetUid: member.uid,
                        anchorEl: div,
                        chatId: orionState.currentChatId,
                        groupCreatorId
                    });
                } else {
                    showUserProfile(member.uid, orionState.currentChatId, groupCreatorId);
                }
            };
            mList.appendChild(div);
        }
    }
}

function updateMessageAvatarsForUser(targetUid, newPfp) {
    const messagesContainer = document.getElementById('messages-container');
    if (!messagesContainer) return;
    const resolvedPfp = newPfp ? window.toDisplayableDriveImageUrl(newPfp) : '';

    Array.from(messagesContainer.children).forEach(messageElement => {
        if (messageElement.dataset.senderId === targetUid) {
            const msgHeader = messageElement.querySelector('.msg-avatar-col') || messageElement.querySelector('.msg-header');
            if (msgHeader) { // Only update if the message actually displays an avatar
                const avatarWrap = msgHeader.querySelector('.avatar-wrap');
                const existingAvatar = msgHeader.querySelector('.msg-avatar-img, .msg-avatar-fallback');
                if (existingAvatar) {
                    if (resolvedPfp) {
                        if (existingAvatar.tagName === 'IMG') {
                            existingAvatar.dataset.driveFallbackTried = '';
                            existingAvatar.referrerPolicy = 'no-referrer';
                            existingAvatar.setAttribute('referrerpolicy', 'no-referrer');
                            existingAvatar.onerror = () => window.handleDriveImgError(existingAvatar, newPfp);
                            existingAvatar.src = resolvedPfp;
                        } else { // Was a fallback, now an image
                            const newImg = document.createElement('img');
                            newImg.referrerPolicy = 'no-referrer';
                            newImg.setAttribute('referrerpolicy', 'no-referrer');
                            newImg.onerror = () => window.handleDriveImgError(newImg, newPfp);
                            newImg.src = resolvedPfp;
                            newImg.className = 'msg-avatar-img';
                            newImg.onclick = () => showUserProfile(targetUid, orionState.currentChatId, orionState.currentChatCreatorId);
                            existingAvatar.replaceWith(newImg);
                        }
                    } else { // No profile pic, use fallback
                        if (existingAvatar.tagName === 'DIV') {
                            existingAvatar.innerHTML = window.getOrionSvg('user', 16);
                        } else { // Was an image, now a fallback
                            const newFallback = document.createElement('div');
                            newFallback.className = 'msg-avatar-fallback';
                            newFallback.innerHTML = window.getOrionSvg('user', 16);
                            newFallback.onclick = () => showUserProfile(targetUid, orionState.currentChatId, orionState.currentChatCreatorId);
                            existingAvatar.replaceWith(newFallback);
                        }
                    }
                    if (avatarWrap) {
                        window.syncSantaHatOnAvatarContainer(avatarWrap, window.userHasSantaHat(targetUid));
                    }
                }
            }
        }
    });
}

function restoreComposerFocusAndScroll(feed, keepFocus) {
    if (feed) {
        scrollMessagesToBottom({ force: true, smooth: false });
    }
    if (keepFocus) {
        const inp = document.getElementById('message-input');
        // Never call .focus() if already focused (avoids Android IME bounce/tweak)
        if (inp && !inp.disabled && document.activeElement !== inp) {
            try { inp.focus({ preventScroll: true }); } catch (_) { inp.focus(); }
        }
    }
}

function armSendingKeepFocusWindow() {
    window._orionSendingKeepFocus = true;
    if (window._orionSendingKeepFocusTimer) clearTimeout(window._orionSendingKeepFocusTimer);
    window._orionSendingKeepFocusTimer = setTimeout(() => {
        window._orionSendingKeepFocus = false;
        window._orionSendingKeepFocusTimer = null;
    }, 120);
}

async function sendMessage(eventOrUnused = null, options = null) {
    if (window._orionDictationActive && typeof window.stopOrionDictation === 'function') {
        await window.stopOrionDictation();
    }
    if (!options || !options.overrideText) {
        window.Orion?.native?.haptics?.impact?.('LIGHT');
    }
    armSendingKeepFocusWindow();
    // Clear typing status immediately on send
    updateTypingStatus(false);
    if (orionState.typingTimeout) {
        clearTimeout(orionState.typingTimeout);
        orionState.typingTimeout = null;
        updateTypingStatus(false);
    }

    const hasOverrideText = Boolean(options && typeof options.overrideText === 'string');
    const input = document.getElementById('message-input');
    const shouldKeepInputFocus = Boolean(
        !hasOverrideText &&
        (orionState.keepComposerFocusOnSend || (input && document.activeElement === input))
    );
    orionState.keepComposerFocusOnSend = false;
    const myUid = auth.currentUser?.uid;
    if (!myUid) return;

    if (orionState.currentChatId && typeof window.Orion?.isDmPartnerBlockedByMe === 'function' && window.Orion.isDmPartnerBlockedByMe(orionState.currentChatId)) {
        window.Orion.syncBlockedComposerState?.(orionState.currentChatId);
        showNotification("Unblock this user to send a message.", "info");
        return;
    }

    // Fast synchronous mute checks (system mute + member mute + cached group mute; group/global admins ignore stale records)
    const myData = orionState.currentChatMemberData?.[myUid];
    const amIProtectedSenderAdmin = window.isGlobalAdmin() || window.isGroupAdmin(window.currentActiveGroupData, myUid, { chatData: orionState.currentChatData, memberData: orionState.currentChatMemberData });
    if (!window.isGlobalAdmin() && window.isActiveMuteEntry(window.currentSystemMuteData)) {
        const reasonStr = window.currentSystemMuteData.reason ? ` Reason: ${window.currentSystemMuteData.reason}` : '';
        showNotification(`You are system muted.${reasonStr}`, "error");
        return;
    }
    if (!amIProtectedSenderAdmin && myData && myData.mutedUntil && myData.mutedUntil > Date.now()) {
        showNotification("You are currently muted.", "error");
        return;
    }
    if (!amIProtectedSenderAdmin && window.currentGroupMuteData && window.currentGroupMuteData.mutedUntil > Date.now()) {
        const reasonStr = window.currentGroupMuteData.reason ? ` Reason: ${window.currentGroupMuteData.reason}` : '';
        showNotification(`You are muted.${reasonStr}`, "error");
        return;
    }

    // Channel Settings Guards: Muted Role, Read-Only, Role Override, Links, @everyone & Live Slowmode
    const sendChatId = orionState.currentChatId;
    const sendGroupId = orionState.currentChatData?.groupId || sendChatId;
    if (sendChatId && sendGroupId && (orionState.currentChatData?.isGroup || orionState.currentChatData?.isChannel)) {
        if (window.Orion?.hasGroupPerm && !window.Orion.hasGroupPerm(sendGroupId, 'send_messages', myUid)) {
            showNotification('🔇 You are muted in this group.', 'error');
            return;
        }
        if (window.Orion?.isChannelReadOnlyForUser?.(sendGroupId, sendChatId, myUid)) {
            showNotification('🔒 Read-only channel — only staff can post here.', 'error');
            return;
        }
        if (window.Orion?.canUserAccessChannelPerm && !window.Orion.canUserAccessChannelPerm(sendGroupId, sendChatId, 'send_messages', myUid)) {
            showNotification('🔒 You do not have permission to send messages in this channel.', 'error');
            return;
        }
        const chSettingsSend = window.Orion?.getChannelSettings?.(sendGroupId, sendChatId) || {};
        const isStaffExempt = window.isGlobalAdmin?.() || window.Orion?.hasGroupPerm?.(sendGroupId, 'manage_channels', myUid);
        const draftTxtCheck = hasOverrideText ? options.overrideText : (input ? input.value : '');
        if (!isStaffExempt && chSettingsSend.allowLinks === false && /https?:\/\/|www\./i.test(draftTxtCheck)) {
            showNotification('Links are disabled in this channel.', 'error');
            return;
        }
        if (!isStaffExempt && chSettingsSend.allowEveryone === false && /@(everyone|here)\b/i.test(draftTxtCheck)) {
            showNotification('@everyone / @here mentions are disabled in this channel.', 'error');
            return;
        }
        const slowRem = window.Orion?.getRemainingSlowmodeSec?.(sendGroupId, sendChatId, myUid) || 0;
        if (slowRem > 0) {
            showNotification(`⏱ Slowmode active: please wait ${slowRem}s before sending again.`, 'info');
            return;
        }
        window.Orion?.recordChannelSendNow?.(sendChatId, myUid);
    }

    let stickerToSend = null;
    let stickerPackIdToSend = null;
    let stickerUrlToSend = null;
    if (!hasOverrideText && orionState.currentStickerPickerMessageId) {
        stickerToSend = orionState.currentStickerPickerMessageId;
        stickerPackIdToSend = orionState.currentStickerPickerPackId || findPackByStickerId(stickerToSend)?.id || null;
        const cachedMeta = window.stickersCache.get(stickerToSend);
        stickerUrlToSend = orionState.currentStickerPickerUrl || cachedMeta?.url || cachedMeta?.storagePath || null;
        orionState.currentStickerPickerMessageId = null;
        orionState.currentStickerPickerPackId = null;
        orionState.currentStickerPickerUrl = null;
    }

    let txt = hasOverrideText ? options.overrideText.trim() : (input ? input.value.trim() : '');
    const hasStaged = !hasOverrideText && Array.isArray(orionState.stagedAttachments) && orionState.stagedAttachments.length > 0;

    if (!stickerToSend && !hasStaged && txt && /^\/uno(?:\s+([\s\S]*))?$/i.test(txt)) {
        if (!hasOverrideText && input) {
            input.value = '';
            if (typeof autoResizeMessageInput === 'function') autoResizeMessageInput();
            clearChatDraft(orionState.currentChatId);
            updateInputButtons();
            if (typeof syncComposerTypingMode === 'function') syncComposerTypingMode('send');
        }
        restoreComposerFocusAndScroll(null, shouldKeepInputFocus);
        if (!orionState.currentChatId || isSystemChannelId(orionState.currentChatId) || isSavedMessagesChatId(orionState.currentChatId)) {
            showNotification('Start UNO No Mercy inside a DM or group chat.', 'info');
            return;
        }
        await window.OrionUno?.createOrOpenLobby?.(orionState.currentChatId);
        return;
    }

    if (!stickerToSend && !hasStaged && txt && /^\/monopoly(?:\s+([\s\S]*))?$/i.test(txt)) {
        if (!hasOverrideText && input) {
            input.value = '';
            if (typeof autoResizeMessageInput === 'function') autoResizeMessageInput();
            clearChatDraft(orionState.currentChatId);
            updateInputButtons();
            if (typeof syncComposerTypingMode === 'function') syncComposerTypingMode('send');
        }
        restoreComposerFocusAndScroll(null, shouldKeepInputFocus);
        if (!orionState.currentChatId || isSystemChannelId(orionState.currentChatId) || isSavedMessagesChatId(orionState.currentChatId)) {
            showNotification('Start Monopoly inside a DM or group chat.', 'info');
            return;
        }
        await window.OrionMonopoly?.createOrOpenLobby?.(orionState.currentChatId);
        return;
    }

    const slashGameMatch = (!stickerToSend && !hasStaged && txt) ? txt.match(/^\/(flags|wordrush|wordle|doodle|spy)(?:\s+([\s\S]*))?$/i) : null;
    if (slashGameMatch) {
        const rawCmd = slashGameMatch[1].toLowerCase();
        const gameType = (rawCmd === 'wordrush' || rawCmd === 'wordle') ? 'wordle' : rawCmd;
        if (!hasOverrideText && input) {
            input.value = '';
            if (typeof autoResizeMessageInput === 'function') autoResizeMessageInput();
            clearChatDraft(orionState.currentChatId);
            updateInputButtons();
            if (typeof syncComposerTypingMode === 'function') syncComposerTypingMode('send');
        }
        restoreComposerFocusAndScroll(null, shouldKeepInputFocus);
        if (!orionState.currentChatId || isSystemChannelId(orionState.currentChatId) || isSavedMessagesChatId(orionState.currentChatId)) {
            showNotification('Start a game inside a DM or group chat.', 'info');
            return;
        }
        if (typeof window.setupGameLobby === 'function') {
            await window.setupGameLobby(gameType);
        } else {
            showNotification('Games are still loading — try again in a moment.', 'info');
        }
        return;
    }

    let resolvedQuotePayload = null;
    if (!stickerToSend && !hasStaged && txt) {
        const quoteCheck = parseQuoteCommand(txt);
        if (quoteCheck) {
            if (quoteCheck.emptyBody && orionState.currentReplyMessage && orionState.currentReplyMessage.text) {
                resolvedQuotePayload = await resolveQuotePayload({
                    rawText: txt,
                    replyMsg: orionState.currentReplyMessage,
                    senderUid: myUid,
                    senderName: document.getElementById('current-user-name')?.innerText || auth.currentUser?.displayName || 'User'
                });
            } else if (quoteCheck.invalidEmpty) {
                if (typeof showNotification === 'function') {
                    showNotification('Usage: /quote Your quote | Optional Author (or reply to a message with /quote)', 'info');
                }
                return;
            } else {
                resolvedQuotePayload = await resolveQuotePayload({
                    rawText: txt,
                    replyMsg: orionState.currentReplyMessage || null,
                    senderUid: myUid,
                    senderName: document.getElementById('current-user-name')?.innerText || auth.currentUser?.displayName || 'User'
                });
            }
            if (resolvedQuotePayload && resolvedQuotePayload.invalidEmpty) {
                if (typeof showNotification === 'function') {
                    showNotification('Usage: /quote Your quote | Optional Author (or reply to a text message with /quote)', 'info');
                }
                return;
            }
        }
    }

    // --- Anti-spam detection ---
    let isSpamDetected = false;
    const repeatedCharRegex = /^(.)\1+$/;
    const isLowEffort = txt.length > 1 && repeatedCharRegex.test(txt);

    let userRecentMessages = recentUserMessages.get(myUid) || [];
    const currentTime = Date.now();

    if (txt.length > 0 && !isSavedMessagesChatId(orionState.currentChatId)) {
        userRecentMessages = userRecentMessages.filter(msg => currentTime - msg.timestamp < SPAM_IDENTICAL_MESSAGE_TIME_WINDOW_MS);

        let spamMatchCount = 0;
        for (const prevMsg of userRecentMessages) {
            const prevIsLowEffort = prevMsg.text.length > 1 && repeatedCharRegex.test(prevMsg.text);
            if (prevMsg.text === txt || (isLowEffort && prevIsLowEffort)) {
                spamMatchCount++;
            }
        }

        if (spamMatchCount >= SPAM_THRESHOLD) {
            isSpamDetected = true;
            console.warn(`Spam detected: Repetitive messaging by ${myUid} in chat ${orionState.currentChatId}`);
        }
    }

    if (isSpamDetected) {
        const success = await applyMute(orionState.currentChatId, myUid, SPAM_MUTE_DURATION_MINUTES, "Spamming", orionState.currentChatMemberData);
        if (success) showNotification("Spam detected! You have been muted for 30 minutes.", "error");
        if (input) {
            input.value = '';
            if (typeof autoResizeMessageInput === 'function') autoResizeMessageInput();
        }
        updateInputButtons();
        if (typeof syncComposerTypingMode === 'function') syncComposerTypingMode('send');
        return;
    }

    if (!orionState.currentChatId || (!txt && !stickerToSend && !hasStaged)) return;

    if (orionState.currentChatId === 'channel_orion_updates') {
        const isSystemOrAdmin = myData?.role === 'admin' || myData?.role === 'system' || myUid === orionState.currentChatCreatorId;
        if (!isSystemOrAdmin) {
            showNotification("Only system and administrators can post here.", "info");
            return;
        }
    }

    const isBugReportsChannel = orionState.currentChatId === BUG_REPORTS_CHANNEL_ID;
    const bugSuggestionCategory = orionState.bugSuggestionCategory === 'suggestion' ? 'suggestion' : 'bug';
    let _releaseBugSendLock = null;
    if (isBugReportsChannel) {
        if (stickerToSend && !txt && !hasStaged) {
            showNotification("Please describe your bug report or suggestion.", "info");
            return;
        }
        if (txt.length > BUG_REPORT_MAX_CHARS) {
            showNotification(`Submissions are limited to ${BUG_REPORT_MAX_CHARS} characters (${txt.length}/${BUG_REPORT_MAX_CHARS}).`, "error");
            return;
        }
        if (orionState._bugSubmitLockUntil && Date.now() < orionState._bugSubmitLockUntil) {
            return;
        }
        if (!orionState.currentEditingMessage) {
            const remainingSec = getRemainingBugReportCooldownSeconds(myUid);
            if (remainingSec > 0) {
                showNotification(`Please wait ${remainingSec}s before sending another bug report or suggestion.`, "info");
                return;
            }
        }
        // Immediately lock & disable send button with Sending... state + 3s cooldown guard
        const bugSendBtn = document.getElementById('send-btn');
        orionState._bugSubmitLockUntil = Date.now() + 3000;
        const origBtnHtml = bugSendBtn ? bugSendBtn.innerHTML : '';
        const origBtnDisabled = bugSendBtn ? bugSendBtn.disabled : false;
        if (bugSendBtn) {
            bugSendBtn.classList.add('is-sending');
            bugSendBtn.setAttribute('aria-busy', 'true');
            bugSendBtn.innerHTML = '<span class="orion-btn-spinner" aria-hidden="true"></span><span class="orion-btn-sending-label">Sending...</span>';
        }
        _releaseBugSendLock = () => {
            if (!bugSendBtn) return;
            const remainingMs = Math.max(0, (orionState._bugSubmitLockUntil || 0) - Date.now());
            setTimeout(() => {
                bugSendBtn.disabled = origBtnDisabled;
                bugSendBtn.classList.remove('is-sending');
                bugSendBtn.removeAttribute('aria-busy');
                bugSendBtn.innerHTML = origBtnHtml;
            }, remainingMs);
        };
        if (txt && !hasStaged && !stickerToSend) {
            txt = formatTaggedBugSuggestionMessage(txt, bugSuggestionCategory);
        }
    }

    // Rapid double-tap guard against laggy mobile network duplicates (~150ms identical text dedupe)
    const _sendGuardNow = Date.now();
    const _sendSig = `${orionState.currentChatId || ''}|${stickerToSend || ''}|${hasStaged ? 'att' : ''}|${txt}`;
    if (!hasOverrideText && !isBugReportsChannel && _sendSig === orionState._lastSendSig && (_sendGuardNow - (orionState._lastSendSigAt || 0)) < 150) {
        return;
    }
    orionState._lastSendSig = _sendSig;
    orionState._lastSendSigAt = _sendGuardNow;

    // Check if we are sending staged attachment(s) (with optional caption & reply)
    if (hasStaged && !stickerToSend) {
        if (typeof window.isOrionOnline === 'function' && !window.isOrionOnline()) {
            showNotification("You're offline — reconnect to upload attachments", "error");
            return;
        }
        if (orionState.currentEditingMessage) exitEditMode();

        const destChatId = orionState.currentChatId;
        const captionText = txt;
        const attachmentsToSend = orionState.stagedAttachments.slice();
        const replyToPayload = orionState.currentReplyMessage ? { ...orionState.currentReplyMessage } : null;
        const pendingSelectedMentions = Array.isArray(orionState.selectedMentions) ? orionState.selectedMentions.slice() : [];
        orionState.selectedMentions = [];

        if (input) {
            input.value = '';
            if (typeof autoResizeMessageInput === 'function') autoResizeMessageInput();
        }
        clearChatDraft(destChatId);
        clearStagedAttachments();
        exitReplyMode();
        updateInputButtons();
        if (typeof syncComposerTypingMode === 'function') syncComposerTypingMode('send');
        if (typeof window.closeEmojiPickerPanel === 'function') window.closeEmojiPickerPanel();
        else {
            const emojiPickerEl = document.getElementById('emoji-picker');
            if (emojiPickerEl) emojiPickerEl.style.display = 'none';
        }
        closeAnimatedModal(document.getElementById('sticker-picker-modal'));

        const feed = document.getElementById('messages-container');
        if (feed) {
            clearUnreadMessagesDivider(true);
            saveChatLastReadTimestamp(destChatId, currentTime);
            orionState.userPinnedToBottom = true;
            orionState.stickToBottom = true;
            orionState.unreadBelowCount = 0;
            updateJumpToBottomButton(true);
            if (typeof resetPinnedCycleToLatest === 'function') resetPinnedCycleToLatest();
        }
        restoreComposerFocusAndScroll(feed, shouldKeepInputFocus);
        if (typeof window.triggerChristmasSendSnowPuff === 'function') {
            window.triggerChristmasSendSnowPuff();
        }

        for (let idx = 0; idx < attachmentsToSend.length; idx++) {
            const att = attachmentsToSend[idx];
            await sendStagedAttachmentMessage(att, {
                destChatId,
                captionText: idx === 0 ? captionText : '',
                replyToPayload: idx === 0 ? replyToPayload : null,
                selectedMentions: idx === 0 ? pendingSelectedMentions : []
            });
        }

        if (destChatId === BUG_REPORTS_CHANNEL_ID) {
            const reporterName = document.getElementById('current-user-name')?.innerText || auth.currentUser?.displayName || 'User';
            const rawAttachmentMsg = captionText || `[Attachment: ${attachmentsToSend.map(a => a.name || 'file').join(', ')}]`;
            const taggedMsg = formatTaggedBugSuggestionMessage(rawAttachmentMsg, bugSuggestionCategory);
            const isSuggestion = bugSuggestionCategory === 'suggestion' || /^\[Suggestion\]/i.test(taggedMsg);
            markBugReportSentNow(myUid);
            dispatchBugReportToAppsScript({
                username: reporterName,
                message: taggedMsg,
                category: isSuggestion ? 'suggestion' : 'bug'
            });
            showNotification(isSuggestion ? "Suggestion logged for review!" : "Bug report logged for review!", "success");
            if (typeof _releaseBugSendLock === 'function') _releaseBugSendLock();
        }

        if (captionText) {
            userRecentMessages.push({ text: captionText, timestamp: currentTime });
            if (userRecentMessages.length > SPAM_MESSAGE_HISTORY_LENGTH) {
                userRecentMessages.shift();
            }
            recentUserMessages.set(myUid, userRecentMessages);
        }
        return;
    }

    // Check if we are editing an existing message
    if (!hasOverrideText && orionState.currentEditingMessage && !stickerToSend) {
        try {
            const editBasePath = getChatMessagesBasePath(orionState.currentChatId, myUid);
            if (!editBasePath) return;
            const editSelectedMentions = Array.isArray(orionState.selectedMentions) ? orionState.selectedMentions.slice() : [];
            orionState.selectedMentions = [];
            const editMentions = (typeof window.Orion?.resolveMessageMentions === 'function')
                ? window.Orion.resolveMessageMentions(txt, currentChatMemberNames, editSelectedMentions)
                : [];
            const editUpdate = {
                text: txt,
                edited_at: serverTimestamp(),
                mentions: editMentions.length > 0 ? editMentions : null
            };
            await update(ref(db, `${editBasePath}/${orionState.currentEditingMessage}`), editUpdate);
            exitEditMode();
            if (input) {
                input.value = '';
                if (typeof autoResizeMessageInput === 'function') autoResizeMessageInput();
            }
            updateInputButtons();
            if (typeof syncComposerTypingMode === 'function') syncComposerTypingMode('send');
            restoreComposerFocusAndScroll(null, shouldKeepInputFocus);
            return;
        } catch (err) {
            console.error("Error updating message:", err);
            showNotification("Failed to update message.", "error");
            return;
        }
    }

    const destChatId = orionState.currentChatId;
    const destBasePath = getChatMessagesBasePath(destChatId, myUid);
    if (!destBasePath) return;
    const newMsgRef = push(ref(db, destBasePath));
    const msgId = newMsgRef.key;

    const identityName = (orionState.currentChatData?.isChannel && destChatId !== BUG_REPORTS_CHANNEL_ID)
        ? orionState.currentChatData.title
        : (document.getElementById('current-user-name')?.innerText || auth.currentUser?.displayName || 'User');

    const localTimestamp = typeof window.getServerTime === 'function' ? window.getServerTime() : Date.now();
    const pendingSelectedMentions = Array.isArray(orionState.selectedMentions) ? orionState.selectedMentions.slice() : [];
    orionState.selectedMentions = [];
    const isTtsCommand = !stickerToSend && /^\/tts(?:\s|$)/i.test(String(txt || ''));
    let finalMsgText = resolvedQuotePayload ? resolvedQuotePayload.normalizedCommandText : txt;
    let isTtsFlag = false;
    if (isTtsCommand) {
        const stripped = String(txt || '').replace(/^\/tts\s*/i, '').trim();
        if (!stripped) {
            showNotification?.('Type a message after /tts.', 'info');
            return;
        }
        finalMsgText = stripped;
        isTtsFlag = true;
    }

    const payload = {
        sender_id: myUid,
        sender_name: identityName,
        text: finalMsgText,
        createdAt: serverTimestamp(),
        timestamp: localTimestamp
    };
    if (isTtsFlag) payload.tts = true;
    if (!stickerToSend && payload.text && typeof window.Orion?.resolveMessageMentions === 'function') {
        const resolvedMentions = window.Orion.resolveMessageMentions(payload.text, currentChatMemberNames, pendingSelectedMentions);
        if (resolvedMentions.length > 0) {
            payload.mentions = resolvedMentions;
        }
    }
    if (resolvedQuotePayload) {
        payload.quoteText = resolvedQuotePayload.quoteText;
        payload.quoteAuthorName = resolvedQuotePayload.quoteAuthorName || '';
        payload.quoteAuthorHandle = resolvedQuotePayload.quoteAuthorHandle || '';
        payload.quoteAuthorAvatar = resolvedQuotePayload.quoteAuthorAvatar || '';
    }

    const isDM = !destChatId || !(orionState.currentChatData?.isGroup || orionState.currentChatData?.isChannel);
    if (!isDM) {
        const myRole = orionState.currentChatMemberData?.[myUid]?.role || 'member';
        const roleInfo = getGroupRoleInfo(myRole);
        if (roleInfo && roleInfo.badge) {
            payload.sender_role = myRole;
            payload.sender_badge = roleInfo.badge;
        }
    }

    if (orionState.currentReplyMessage && !resolvedQuotePayload) {
        payload.reply_to = orionState.currentReplyMessage;
    }
    if (stickerToSend) {
        payload.stickerId = stickerToSend;
        if (stickerPackIdToSend) payload.packId = stickerPackIdToSend;
        if (stickerUrlToSend) {
            payload.stickerUrl = window.toDisplayableDriveImageUrl(stickerUrlToSend);
        }
        const cachedMeta = window.stickersCache.get(stickerToSend);
        const packSticker = (stickerPackIdToSend && window.stickerPacksCache.get(stickerPackIdToSend)?.stickers?.[stickerToSend]) || null;
        if (packSticker?.isGif || cachedMeta?.isGif || /\.gif(?:[?#]|$)/i.test(stickerUrlToSend || '')) {
            payload.stickerIsGif = true;
        }
        payload.text = "[Sticker]";
    }

    // 1. Optimistically build & append bubble in 0ms
    const queueEntry = typeof window.createPendingMessageEntry === 'function'
        ? window.createPendingMessageEntry({
            msgId,
            chatId: destChatId,
            basePath: destBasePath,
            payload,
            txt,
            identityName,
            stickerToSend: stickerToSend || null,
            stickerPackIdToSend: stickerPackIdToSend || null,
            localTimestamp,
            isOffline: typeof window.isOrionOnline === 'function' && !window.isOrionOnline()
        })
        : null;

    const optimisticPayload = { ...payload, timestamp: localTimestamp };
    const feed = document.getElementById('messages-container');
    let optimisticEl = null;

    if (feed) {
        clearChatEmptyState(feed);
        const lastMsgEl = Array.from(feed.children).reverse().find(el => el.dataset?.msgId);
        const prevDayKey = lastMsgEl ? window.getDateKey(lastMsgEl.dataset.timestamp) : null;
        const isConsecutive = Boolean(lastMsgEl && lastMsgEl.dataset.senderId === myUid);
        optimisticEl = buildMessageElement(msgId, optimisticPayload, isConsecutive, { isLive: true, eagerMedia: true });
        optimisticEl.classList.add('msg-pending');
        window.insertMessageInOrder(feed, optimisticEl);
        window.updateMessageGrouping(optimisticEl);
        if (prevDayKey !== window.getDateKey(localTimestamp) || !feed.querySelector('.chat-date-divider')) {
            window.syncDateDividers(feed);
        }
        if (typeof window.syncRecentMessageFlags === 'function') window.syncRecentMessageFlags(feed);
        if (queueEntry && typeof window.applyPendingBubbleState === 'function') {
            window.applyPendingBubbleState(optimisticEl, queueEntry);
        }
    }

    // 2. Immediately clear input, reply bar, pickers, and scroll to bottom (using `txt`, NOT undefined `text`!)
    if (txt && typeof txt === 'string') {
        const hasXmas = /\bchristmas\b/i.test(txt);
        const has2027 = /\b2027\b/.test(txt);
        if (has2027) {
            window.Orion?.play2027WordAnimation?.();
        } else if (hasXmas) {
            window.Orion?.playChristmasWordAnimation?.();
        }
    }
    if (!hasOverrideText && input) {
        input.value = '';
        input.style.height = 'auto';
        if (typeof autoResizeMessageInput === 'function') autoResizeMessageInput();
    }
    if (!hasOverrideText) {
        clearChatDraft(destChatId);
        updateInputButtons();
        if (typeof syncComposerTypingMode === 'function') syncComposerTypingMode('send');
    }
    exitReplyMode();
    if (typeof window.closeEmojiPickerPanel === 'function') window.closeEmojiPickerPanel();
    else {
        const emojiPickerEl = document.getElementById('emoji-picker');
        if (emojiPickerEl) emojiPickerEl.style.display = 'none';
    }
    closeAnimatedModal(document.getElementById('sticker-picker-modal'));

    if (feed) {
        clearUnreadMessagesDivider(true);
        saveChatLastReadTimestamp(destChatId, localTimestamp);
        if (typeof window.setOrionStickToBottom === 'function') window.setOrionStickToBottom(true);
        else orionState.userPinnedToBottom = true;
        orionState.unreadBelowCount = 0;
        updateJumpToBottomButton(true);
        if (typeof resetPinnedCycleToLatest === 'function') resetPinnedCycleToLatest();
    }
    restoreComposerFocusAndScroll(feed, shouldKeepInputFocus);
    if (typeof window.triggerChristmasSendSnowPuff === 'function') {
        window.triggerChristmasSendSnowPuff();
    }

    // 3. Persist to Firebase (or leave queued if offline for auto-flush on reconnect)
    if (queueEntry && typeof window.deliverPendingMessageEntry === 'function') {
        if (queueEntry.status === 'offline') {
            showNotification("You're offline — message queued and will send automatically", "info");
            if (typeof _releaseBugSendLock === 'function') _releaseBugSendLock();
            return;
        }
        try {
            await window.deliverPendingMessageEntry(queueEntry, { optimisticEl, antiSpamCurrentTime: currentTime });
        } finally {
            if (typeof _releaseBugSendLock === 'function') _releaseBugSendLock();
        }
        return;
    }

    try {
        const cleanPayload = typeof stripUndefinedProps === 'function' ? stripUndefinedProps(payload) : payload;
        await set(newMsgRef, cleanPayload);

        if (resolvedQuotePayload && destChatId !== BUG_REPORTS_CHANNEL_ID && !isSavedMessagesChatId(destChatId)) {
            if (typeof window.indexQuoteInHallOfFame === 'function') {
                window.indexQuoteInHallOfFame(destChatId, msgId, payload, { silent: true }).catch(() => {});
            }
        }

        if (destChatId === BUG_REPORTS_CHANNEL_ID) {
            const isSuggestion = bugSuggestionCategory === 'suggestion' || /^\[Suggestion\]/i.test(txt);
            markBugReportSentNow(myUid);
            dispatchBugReportToAppsScript({
                username: identityName,
                message: txt,
                category: isSuggestion ? 'suggestion' : 'bug'
            });
            showNotification(isSuggestion ? "Suggestion logged for review!" : "Bug report logged for review!", "success");
        }

        if (stickerToSend) {
            const isGifSticker = Boolean(payload.stickerIsGif);
            window.Orion?.stats?.trackMedia?.({ kind: isGifSticker ? 'gif' : 'sticker', count: 1 });
            const targetPackId = stickerPackIdToSend || findPackByStickerId(stickerToSend)?.id;
            if (targetPackId) {
                runTransaction(ref(db, `sticker_packs/${targetPackId}/usageCount`), (curr) => (Number(curr || 0) + 1)).catch(() => {});
                runTransaction(ref(db, `sticker_packs/${targetPackId}/stickers/${stickerToSend}/usageCount`), (curr) => (Number(curr || 0) + 1)).catch(() => {});
            } else {
                runTransaction(ref(db, `stickerStats/${stickerToSend}/usageCount`), (curr) => (Number(curr || 0) + 1)).catch(() => {});
                set(ref(db, `stickerStats/${stickerToSend}/usedBy/${myUid}`), true).catch(() => {});
            }
        } else if (destChatId !== BUG_REPORTS_CHANNEL_ID) {
            const isGroupOrCh = Boolean(orionState.currentChatData?.isGroup || orionState.currentChatData?.isChannel || orionState.currentChatData?.groupId);
            window.Orion?.stats?.trackMessage?.({
                chatId: destChatId,
                chatType: isGroupOrCh ? 'group' : 'dm',
                groupId: orionState.currentChatData?.groupId || null,
                text: payload.text || '',
                isReply: Boolean(payload.reply_to),
                mentionCount: Array.isArray(payload.mentions) ? payload.mentions.length : 0
            });
        }

        userRecentMessages.push({ text: txt, timestamp: currentTime });
        if (userRecentMessages.length > SPAM_MESSAGE_HISTORY_LENGTH) {
            userRecentMessages.shift();
        }
        recentUserMessages.set(myUid, userRecentMessages);
    } catch (err) {
        console.error("[Chat] Failed to send message:", err);
        const errStr = String(err?.code || '') + ' ' + String(err?.message || '');
        const isPermDenied = /permission_denied/i.test(errStr);
        const isDmDest = Boolean(
            destChatId &&
            !isSystemChannelId(destChatId) &&
            !isSavedMessagesChatId(destChatId) &&
            !(orionState.currentChatData?.isGroup || orionState.currentChatData?.isChannel || orionState.currentChatData?.groupId)
        );
        if (isPermDenied && isDmDest) {
            if (optimisticEl) {
                optimisticEl.remove();
                if (feed) {
                    feed.querySelectorAll('.msg-wrapper[data-msg-id]').forEach(el => window.updateMessageGrouping?.(el));
                    window.syncDateDividers?.(feed);
                    if (!feed.querySelector('[data-msg-id]')) showChatEmptyState(feed);
                }
            }
            showNotification("You can't send messages to this user.", "error");
        } else {
            showNotification("Failed to send message — tap to retry.", "error");
            if (!hasOverrideText && input && !input.value.trim() && txt) {
                input.value = txt;
                if (typeof autoResizeMessageInput === 'function') autoResizeMessageInput();
            }
        }
    } finally {
        orionState.isSending = false;
        if (typeof _releaseBugSendLock === 'function') _releaseBugSendLock();
    }
}

const sendBtn = document.getElementById('send-btn');

if (sendBtn) {
    // Non-focusable div[role="button"] send trigger: zero blur / zero keyboard jump on Android & iOS
    let touchStartPos = null;
    let lastTouchSendAt = 0;

    const blockFocusSteal = (e) => {
        e.preventDefault();
        e.stopPropagation();
        const inp = document.getElementById('message-input');
        orionState.keepComposerFocusOnSend = Boolean(inp && document.activeElement === inp);
        if (orionState.keepComposerFocusOnSend) armSendingKeepFocusWindow();
    };

    sendBtn.addEventListener('pointerdown', blockFocusSteal, { passive: false });
    sendBtn.addEventListener('mousedown', blockFocusSteal, { passive: false });

    sendBtn.addEventListener('touchstart', (e) => {
        blockFocusSteal(e);
        const touch = e.touches?.[0];
        touchStartPos = touch ? { x: touch.clientX, y: touch.clientY } : null;
        sendBtn.classList.add('active');
    }, { passive: false });

    sendBtn.addEventListener('touchend', (e) => {
        e.preventDefault();
        e.stopPropagation();
        sendBtn.classList.remove('active');
        const touch = e.changedTouches?.[0];
        let withinBounds = true;
        if (touch) {
            const rect = sendBtn.getBoundingClientRect();
            const movedDist = touchStartPos
                ? Math.hypot(touch.clientX - touchStartPos.x, touch.clientY - touchStartPos.y)
                : 0;
            withinBounds = movedDist <= 44 &&
                touch.clientX >= rect.left - 44 && touch.clientX <= rect.right + 44 &&
                touch.clientY >= rect.top - 44 && touch.clientY <= rect.bottom + 44;
        }
        touchStartPos = null;
        if (withinBounds && !sendBtn.classList.contains('is-empty')) {
            lastTouchSendAt = Date.now();
            armSendingKeepFocusWindow();
            sendMessage(e);
        }
    }, { passive: false });

    sendBtn.addEventListener('touchcancel', () => {
        touchStartPos = null;
        sendBtn.classList.remove('active');
    });

    sendBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (Date.now() - lastTouchSendAt < 600) return;
        if (sendBtn.classList.contains('is-empty')) return;
        armSendingKeepFocusWindow();
        sendMessage(e);
    });
}

const stickerBtn = document.getElementById('sticker-btn');

if (stickerBtn) stickerBtn.onclick = openStickerPicker;

const messageInput = document.getElementById('message-input');
const messageInputWrapper = document.getElementById('message-input-wrapper');

if (orionState.composerToolsManuallyExpanded === undefined) orionState.composerToolsManuallyExpanded = false;

let _lastComposerTypingClass = null;
function syncComposerTypingMode(reason = 'sync') {
    const wrapper = messageInputWrapper || document.getElementById('message-input-wrapper');
    const input = messageInput || document.getElementById('message-input');
    if (!wrapper || !input) return;

    if (reason === 'input' || reason === 'send') {
        orionState.composerToolsManuallyExpanded = false;
    }

    const val = input.value || '';
    const hasDraft = val.length > 0 && val.trim().length > 0;
    const shouldBeTyping = hasDraft && !orionState.composerToolsManuallyExpanded;
    if (reason !== 'sync' && _lastComposerTypingClass === shouldBeTyping) return;
    _lastComposerTypingClass = shouldBeTyping;
    if (!hasDraft) {
        orionState.composerToolsManuallyExpanded = false;
    }
    wrapper.classList.toggle('is-typing', shouldBeTyping);
}

if (messageInput) {
    messageInput.addEventListener('input', () => syncComposerTypingMode('input'));
    messageInput.addEventListener('focus', () => {
        // Zero synchronous DOM reads / layout mutations on focus so Android opens IME on next vsync (<1ms)
        if (!orionState.userScrolledUp) scheduleKeyboardBottomPin();
    });
    // Safety net: ONLY re-focus if an Android keyboard drops focus during the 120ms send window
    messageInput.addEventListener('blur', () => {
        if (window._orionSendingKeepFocus && !messageInput.disabled) {
            requestAnimationFrame(() => {
                if (window._orionSendingKeepFocus && !messageInput.disabled && document.activeElement !== messageInput) {
                    try { messageInput.focus({ preventScroll: true }); } catch (_) { messageInput.focus(); }
                }
            });
        }
    });
}

const composerExpandToolsBtn = document.getElementById('composer-expand-tools-btn');

if (composerExpandToolsBtn) {
    composerExpandToolsBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        orionState.composerToolsManuallyExpanded = true;
        _lastComposerTypingClass = false;
        (messageInputWrapper || document.getElementById('message-input-wrapper'))?.classList.remove('is-typing');
    });
}

let _autoResizeRafId = null;
function applyAutoResizeMessageInput() {
    _autoResizeRafId = null;
    if (!messageInput) return;
    const minH = 38;
    const maxH = 110;
    const val = messageInput.value || '';
    const prevH = messageInput.style.height;

    // Fast path: empty or short single-line text avoids forcing scrollHeight reflow on every keystroke
    if (!val) {
        const nextStr = minH + 'px';
        if (prevH !== nextStr) {
            messageInput.style.height = nextStr;
            messageInput.style.overflowY = 'hidden';
            messageInput.scrollTop = 0;
            if (typeof window.positionReplyPreview === 'function') window.positionReplyPreview();
        }
        return;
    }
    const isLikelySingleLine = val.indexOf('\n') === -1 && val.length <= 28;
    if (isLikelySingleLine && (prevH === '38px' || !prevH)) {
        return;
    }

    // Read then write
    messageInput.style.height = 'auto';
    const measured = messageInput.scrollHeight;
    const nextH = Math.min(Math.max(measured, minH), maxH);
    const nextStr = nextH + 'px';
    messageInput.style.height = nextStr;
    messageInput.style.overflowY = measured > maxH ? 'auto' : 'hidden';
    if (prevH !== nextStr && typeof window.positionReplyPreview === 'function') {
        window.positionReplyPreview();
    }
}

function autoResizeMessageInput() {
    if (_autoResizeRafId !== null) return;
    _autoResizeRafId = requestAnimationFrame(applyAutoResizeMessageInput);
}

(function initMobileKeyboardDetector() {
    let baselineHeight = window.innerHeight;
    let focusOutTimer = null;

    function isSoftKeyboardTarget(el) {
        if (!el || !(el instanceof HTMLElement)) return false;
        if (el.id === 'message-input') return true;
        if (el.tagName === 'TEXTAREA') return !el.readOnly && !el.disabled;
        if (el.isContentEditable) return true;
        if (el.tagName === 'INPUT') {
            if (el.readOnly || el.disabled) return false;
            const t = (el.type || 'text').toLowerCase();
            return ['text', 'search', 'email', 'password', 'url', 'tel', 'number'].includes(t);
        }
        return false;
    }

    let kbRafId = null;
    let lastKbVvHeight = 0;

    function applyMobileKeyboardState() {
        kbRafId = null;
        // On Capacitor Android with native adjustResize, do zero :root CSS variable writes or body class toggles during keyboard animation
        if (isNativeAndroidWebView) {
            return;
        }
        const isMobile = window.innerWidth <= 768;
        if (!isMobile) {
            if (document.body.classList.contains('mobile-keyboard-open')) {
                document.body.classList.remove('mobile-keyboard-open');
                document.documentElement.style.removeProperty('--mobile-vvh');
            }
            baselineHeight = window.innerHeight;
            lastKbVvHeight = 0;
            return;
        }

        const vv = window.visualViewport;
        const winH = window.innerHeight;
        const vvHeight = vv ? vv.height : winH;
        const activeIsInput = isSoftKeyboardTarget(document.activeElement);
        const viewportShrunk = vv ? (vvHeight < winH * 0.78 || vvHeight < baselineHeight * 0.78) : false;
        const shouldOpen = activeIsInput || viewportShrunk;
        const wasOpen = document.body.classList.contains('mobile-keyboard-open');
        const heightDelta = Math.abs(vvHeight - lastKbVvHeight);

        if (lastKbVvHeight > 0 && heightDelta < 20 && shouldOpen === wasOpen) {
            return;
        }
        lastKbVvHeight = vvHeight;

        if (shouldOpen && !wasOpen) {
            document.body.classList.add('mobile-keyboard-open');
        } else if (!shouldOpen && wasOpen && (!vv || vvHeight >= winH * 0.85)) {
            baselineHeight = Math.max(baselineHeight, winH);
            document.body.classList.remove('mobile-keyboard-open');
        }
    }

    function syncMobileKeyboardState() {
        if (kbRafId !== null) cancelAnimationFrame(kbRafId);
        kbRafId = requestAnimationFrame(applyMobileKeyboardState);
    }

    document.addEventListener('focusin', (e) => {
        if (window.innerWidth > 768) return;
        if (focusOutTimer) {
            clearTimeout(focusOutTimer);
            focusOutTimer = null;
        }
        if (isSoftKeyboardTarget(e.target)) {
            syncMobileKeyboardState();
        }
    }, { passive: true });

    document.addEventListener('focusout', () => {
        if (window.innerWidth > 768) return;
        if (focusOutTimer) clearTimeout(focusOutTimer);
        focusOutTimer = setTimeout(() => {
            focusOutTimer = null;
            syncMobileKeyboardState();
        }, 120);
    }, { passive: true });

    if (window.visualViewport) {
        window.visualViewport.addEventListener('resize', syncMobileKeyboardState, { passive: true });
        window.visualViewport.addEventListener('scroll', syncMobileKeyboardState, { passive: true });
    }
    window.addEventListener('resize', syncMobileKeyboardState, { passive: true });

    // Dismiss mobile keyboard naturally when tapping message feed or intentionally scrolling up
    const msgFeedEl = document.getElementById('messages-container');
    if (msgFeedEl) {
        let feedScrollTouchY = 0;
        let feedScrollTouchX = 0;
        let feedScrollMoved = false;

        msgFeedEl.addEventListener('touchstart', (e) => {
            if (e.touches.length === 1) {
                feedScrollTouchX = e.touches[0].clientX;
                feedScrollTouchY = e.touches[0].clientY;
                feedScrollMoved = false;
            }
        }, { passive: true });

        msgFeedEl.addEventListener('touchmove', (e) => {
            if (window.innerWidth > 768 || e.touches.length !== 1) return;
            if (window._orionSendingKeepFocus || e.target.closest?.('.composer-wrapper, #send-btn, #message-input')) return;
            const inp = document.getElementById('message-input');
            if (!inp || document.activeElement !== inp) return;
            const dx = e.touches[0].clientX - feedScrollTouchX;
            const dy = e.touches[0].clientY - feedScrollTouchY;
            if (dy > 24 && Math.abs(dy) > Math.abs(dx) * 1.5) {
                feedScrollMoved = true;
                inp.blur();
            }
        }, { passive: true });

        msgFeedEl.addEventListener('click', (e) => {
            if (window.innerWidth > 768 || feedScrollMoved) {
                feedScrollMoved = false;
                return;
            }
            if (window._orionSuppressSwipeClick || window._orionSendingKeepFocus) return;
            if (e.target.closest('button, a, input, textarea, select, .composer-wrapper, #send-btn, #message-input, .msg-quick-actions, .chat-embedded-image, .image-embed-wrapper')) return;
            const inp = document.getElementById('message-input');
            if (inp && document.activeElement === inp) {
                inp.blur();
            }
        });
    }
})();

const MENTION_IGNORED_KEYS = new Set([
    'ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight',
    'Shift', 'Control', 'Alt', 'Meta', 'Enter', 'Tab', 'Escape'
]);

function getMentionAutocompleteCandidates() {
    const byLower = new Map();
    const addCand = (rawName, uid = '', isSpecial = false) => {
        const cleanName = String(rawName || '').trim().replace(/^@+/, '');
        if (!cleanName) return;
        const lower = cleanName.toLowerCase();
        const existing = byLower.get(lower);
        if (existing) {
            if (!existing.uid && uid) existing.uid = String(uid);
            return;
        }
        byLower.set(lower, { uid: uid ? String(uid) : '', name: cleanName, isSpecial: Boolean(isSpecial) });
    };

    const isGroupOrChannel = Boolean(
        orionState.currentChatCreatorId ||
        orionState.currentChatData?.isGroup ||
        orionState.currentChatData?.isChannel ||
        orionState.currentChatData?.groupId
    );
    if (isGroupOrChannel) {
        addCand('everyone', '', true);
        addCand('here', '', true);
    }

    if (currentChatMemberNames && currentChatMemberNames.size > 0) {
        currentChatMemberNames.forEach((name, uid) => {
            addCand(name, uid, false);
        });
    }
    return Array.from(byLower.values());
}

function updateMentionActiveHighlight() {
    const dropdown = document.getElementById('mention-dropdown');
    if (!dropdown) return;
    const matches = Array.isArray(orionState.mentionMatches) ? orionState.mentionMatches : [];
    if (matches.length === 0) return;
    const idx = Math.max(0, Math.min(matches.length - 1, Number(orionState.mentionActiveIndex || 0)));
    orionState.mentionActiveIndex = idx;
    orionState.mentionSelectedIndex = idx;

    const items = dropdown.querySelectorAll('.mention-item');
    items.forEach((item, i) => {
        const isActive = i === idx;
        item.classList.toggle('active', isActive);
        item.setAttribute('aria-selected', isActive ? 'true' : 'false');
    });
    const activeEl = items[idx];
    if (activeEl && typeof activeEl.scrollIntoView === 'function') {
        activeEl.scrollIntoView({ block: 'nearest' });
    }
}

window.Orion = window.Orion || {};
window.Orion.SLASH_COMMANDS = [
    { name: 'tts', usage: '/tts <message>', desc: 'Send a message read aloud with Text-to-Speech' },
    { name: 'quote', usage: '/quote <text> | <author>', desc: 'Format a message as a styled quote card' },
    { name: 'flags', usage: '/flags', desc: 'Start a World Flags match in this chat' },
    { name: 'wordrush', usage: '/wordrush', desc: 'Start a Word Rush match in this chat' },
    { name: 'doodle', usage: '/doodle', desc: 'Start a Doodle Dash match in this chat' },
    { name: 'spy', usage: '/spy', desc: 'Start a Spy match in this chat' },
    { name: 'uno', usage: '/uno', desc: 'Start an UNO No Mercy match in this chat' },
    { name: 'monopoly', usage: '/monopoly', desc: 'Start a Monopoly match in this chat' }
];

function selectMentionCandidate(candidate) {
    if (!candidate || !candidate.name || !messageInput) return;
    const text = messageInput.value;
    const startIdx = Number(orionState.mentionStartIndex);
    const cursorPos = typeof messageInput.selectionStart === 'number' ? messageInput.selectionStart : text.length;
    if (startIdx < 0 || startIdx > text.length) {
        closeMentionDropdown();
        return;
    }
    const before = text.substring(0, startIdx);
    const after = text.substring(cursorPos);
    const inserted = candidate.isSlashCommand ? `/${candidate.name} ` : `@${candidate.name} `;
    messageInput.value = `${before}${inserted}${after}`;
    const nextCursor = before.length + inserted.length;

    if (!candidate.isSpecial && !candidate.isSlashCommand && candidate.uid) {
        if (!Array.isArray(orionState.selectedMentions)) orionState.selectedMentions = [];
        const exists = orionState.selectedMentions.some((m) => m && m.uid === candidate.uid && m.name === candidate.name);
        if (!exists) {
            orionState.selectedMentions.push({ uid: String(candidate.uid), name: String(candidate.name) });
        }
    }

    closeMentionDropdown();
    if (typeof autoResizeMessageInput === 'function') autoResizeMessageInput();
    if (typeof updateInputButtons === 'function') updateInputButtons();
    if (!orionState.currentEditingMessage && orionState.currentChatId) {
        scheduleChatDraftSave(orionState.currentChatId, messageInput.value);
    }
    try {
        messageInput.focus({ preventScroll: true });
    } catch (_) {
        messageInput.focus();
    }
    try {
        messageInput.setSelectionRange(nextCursor, nextCursor);
    } catch (_) {}
}

function renderSlashCommandDropdownList(filter = "") {
    const dropdown = document.getElementById('mention-dropdown');
    if (!dropdown) return;
    const queryStr = String(filter || '').trim().toLowerCase();
    const list = Array.isArray(window.Orion?.SLASH_COMMANDS) ? window.Orion.SLASH_COMMANDS : [];
    const filtered = list
        .filter((cmd) => !queryStr || cmd.name.toLowerCase().includes(queryStr) || cmd.desc.toLowerCase().includes(queryStr))
        .map((cmd) => ({ ...cmd, isSlashCommand: true, isSpecial: true }));

    if (filtered.length === 0) {
        closeMentionDropdown();
        return;
    }

    if (orionState.mentionQuery !== `/${queryStr}`) {
        orionState.mentionActiveIndex = 0;
        orionState.mentionSelectedIndex = 0;
    }
    orionState.mentionQuery = `/${queryStr}`;
    orionState.mentionMatches = filtered;
    if (orionState.mentionActiveIndex < 0 || orionState.mentionActiveIndex >= filtered.length) {
        orionState.mentionActiveIndex = 0;
    }
    orionState.mentionSelectedIndex = orionState.mentionActiveIndex;

    dropdown.innerHTML = '';
    filtered.forEach((cmd, index) => {
        const div = document.createElement('div');
        const isActive = index === orionState.mentionActiveIndex;
        div.className = `mention-item slash-cmd-item ${isActive ? 'active' : ''}`;
        div.setAttribute('role', 'option');
        div.setAttribute('aria-selected', isActive ? 'true' : 'false');
        div.dataset.cmd = cmd.name;
        div.innerHTML = `
            <span class="slash-cmd-badge">/</span>
            <div class="slash-cmd-meta">
                <span class="slash-cmd-usage">${escapeHTML(cmd.usage)}</span>
                <span class="slash-cmd-desc">${escapeHTML(cmd.desc)}</span>
            </div>
        `;
        div.onmousedown = (ev) => { ev.preventDefault(); };
        div.onclick = (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            selectMentionCandidate(cmd);
        };
        dropdown.appendChild(div);
    });
    dropdown.style.display = 'flex';
    const activeEl = dropdown.querySelector('.mention-item.active');
    if (activeEl && typeof activeEl.scrollIntoView === 'function') {
        activeEl.scrollIntoView({ block: 'nearest' });
    }
}

function closeMentionDropdown() {
    orionState.isMentionMode = false;
    orionState.mentionStartIndex = -1;
    orionState.mentionQuery = '';
    orionState.mentionMatches = [];
    orionState.mentionActiveIndex = 0;
    orionState.mentionSelectedIndex = 0;
    const dropdown = document.getElementById('mention-dropdown');
    if (dropdown) {
        dropdown.style.display = 'none';
        dropdown.innerHTML = '';
    }
}
window.closeMentionDropdown = closeMentionDropdown;

function renderMentionDropdownList(filter = "") {
    const dropdown = document.getElementById('mention-dropdown');
    if (!dropdown) return;
    const queryStr = String(filter ?? '');
    const queryLower = queryStr.toLowerCase();
    const candidates = getMentionAutocompleteCandidates();
    const filtered = queryLower
        ? candidates.filter((cand) => cand.name.toLowerCase().includes(queryLower))
        : candidates;

    if (filtered.length === 0) {
        closeMentionDropdown();
        return;
    }

    // Preserve active index only if the exact query hasn't changed; otherwise reset to 0
    if (orionState.mentionQuery !== queryStr) {
        orionState.mentionActiveIndex = 0;
        orionState.mentionSelectedIndex = 0;
    }
    orionState.mentionQuery = queryStr;
    orionState.mentionMatches = filtered;
    if (orionState.mentionActiveIndex < 0 || orionState.mentionActiveIndex >= filtered.length) {
        orionState.mentionActiveIndex = 0;
    }
    orionState.mentionSelectedIndex = orionState.mentionActiveIndex;

    const escapedFilter = escapeHTML(queryStr).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const highlightRx = queryStr ? new RegExp(`(${escapedFilter})`, 'gi') : null;

    dropdown.innerHTML = '';
    filtered.forEach((cand, index) => {
        const div = document.createElement('div');
        const isActive = index === orionState.mentionActiveIndex;
        div.className = `mention-item ${isActive ? 'active' : ''}`;
        div.setAttribute('role', 'option');
        div.setAttribute('aria-selected', isActive ? 'true' : 'false');
        if (cand.uid) div.dataset.uid = cand.uid;
        div.dataset.name = cand.name;

        let highlightedName = escapeHTML(cand.name);
        if (highlightRx) {
            highlightRx.lastIndex = 0;
            highlightedName = highlightedName.replace(highlightRx, '<span class="mention-match">$1</span>');
        }

        div.innerHTML = `
            <div class="mention-avatar">${window.getOrionSvg('user', 15)}</div>
            <span class="mention-name">${highlightedName}</span>
        `;

        div.onmousedown = (ev) => {
            ev.preventDefault();
        };
        div.onclick = (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            selectMentionCandidate(cand);
        };
        dropdown.appendChild(div);
    });
    if (window.twemoji) twemoji.parse(dropdown);

    dropdown.style.display = 'flex';
    const activeEl = dropdown.querySelector('.mention-item.active');
    if (activeEl && typeof activeEl.scrollIntoView === 'function') {
        activeEl.scrollIntoView({ block: 'nearest' });
    }
}

messageInput.onkeydown = (e) => {
    const dropdown = document.getElementById('mention-dropdown');
    const isMentionOpen = Boolean(
        orionState.isMentionMode &&
        dropdown &&
        dropdown.style.display !== 'none' &&
        Array.isArray(orionState.mentionMatches) &&
        orionState.mentionMatches.length > 0
    );

    if (isMentionOpen) {
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            e.stopPropagation();
            const len = orionState.mentionMatches.length;
            orionState.mentionActiveIndex = (Number(orionState.mentionActiveIndex || 0) + 1) % len;
            orionState.mentionSelectedIndex = orionState.mentionActiveIndex;
            updateMentionActiveHighlight();
            return;
        }
        if (e.key === 'ArrowUp') {
            e.preventDefault();
            e.stopPropagation();
            const len = orionState.mentionMatches.length;
            orionState.mentionActiveIndex = (Number(orionState.mentionActiveIndex || 0) - 1 + len) % len;
            orionState.mentionSelectedIndex = orionState.mentionActiveIndex;
            updateMentionActiveHighlight();
            return;
        }
        if (e.key === 'Enter' || e.key === 'Tab') {
            e.preventDefault();
            e.stopPropagation();
            const idx = Math.max(0, Math.min(orionState.mentionMatches.length - 1, Number(orionState.mentionActiveIndex || 0)));
            selectMentionCandidate(orionState.mentionMatches[idx]);
            return;
        }
        if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            closeMentionDropdown();
            return;
        }
        return;
    }

    if (e.key === 'Escape') {
        exitEditMode();
        exitReplyMode();
        closeMentionDropdown();
        return;
    }

    if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendMessage();
    }
};

messageInput.onkeyup = (e) => {
    if (MENTION_IGNORED_KEYS.has(e?.key)) return;
};

messageInput.oninput = (e) => {
    if (e && e.key && MENTION_IGNORED_KEYS.has(e.key)) return;
    const val = e.target.value;
    const cursor = typeof e.target.selectionStart === 'number' ? e.target.selectionStart : val.length;
    const textBeforeCursor = val.substring(0, cursor);

    // Detect leading / slash command trigger (e.g. "/t", "/tts", "/tts ")
    const slashMatch = textBeforeCursor.match(/^\/([a-zA-Z0-9_-]*)$/);
    const slashArgMatch = !slashMatch ? textBeforeCursor.match(/^\/([a-zA-Z0-9_-]+)\s+$/) : null;
    // Detect @ trigger (start of line or after whitespace/opening punct), allowing spaces for multi-word names
    const mentionMatch = textBeforeCursor.match(/(?:^|[\s(\[{"'\u2018\u201C])@([^@\n\r]*)$/);

    if (slashMatch) {
        orionState.isMentionMode = true;
        orionState.mentionStartIndex = 0;
        renderSlashCommandDropdownList(slashMatch[1] || '');
    } else if (slashArgMatch && (window.Orion?.SLASH_COMMANDS || []).some((c) => c.name === slashArgMatch[1].toLowerCase())) {
        orionState.isMentionMode = true;
        orionState.mentionStartIndex = 0;
        renderSlashCommandDropdownList(slashArgMatch[1]);
    } else if (mentionMatch) {
        const rawQuery = mentionMatch[1] || '';
        const atIndex = textBeforeCursor.lastIndexOf('@');
        if (rawQuery.length <= 40) {
            orionState.isMentionMode = true;
            orionState.mentionStartIndex = atIndex;
            renderMentionDropdownList(rawQuery);
        } else {
            closeMentionDropdown();
        }
    } else {
        closeMentionDropdown();
    }

    // Real-time typing status (2.5s write throttle, 4s idle removal)
    if (val.trim().length > 0) {
        updateTypingStatus(true);
        clearTimeout(orionState.typingTimeout);
        orionState.typingTimeout = setTimeout(() => {
            updateTypingStatus(false);
            orionState.typingTimeout = null;
        }, 4000);
    } else {
        updateTypingStatus(false);
    }
    updateInputButtons();
    autoResizeMessageInput();
    if (!orionState.currentEditingMessage && orionState.currentChatId) {
        scheduleChatDraftSave(orionState.currentChatId, val);
    }
};

function updateInputButtons() {
    const banner = document.getElementById('group-muted-banner');
    const muteBanner = document.getElementById('mute-banner');
    if ((banner && banner.style.display === 'block') || muteBanner) {
        const input = document.getElementById('message-input');
        const sendBtn = document.getElementById('send-btn');
        const plusBtn = document.getElementById('plus-btn');
        const cameraBtn = document.getElementById('camera-btn');
        const emojiBtn = document.getElementById('emoji-btn');
        if (input) {
            input.disabled = true;
            input.style.display = 'none';
        }
        if (sendBtn) sendBtn.style.display = 'none';
        if (plusBtn) plusBtn.style.display = 'none';
        if (cameraBtn) cameraBtn.style.display = 'none';
        if (emojiBtn) emojiBtn.style.display = 'none';
        return;
    }

    const input = document.getElementById('message-input');
    const sendBtn = document.getElementById('send-btn');
    const plusBtn = document.getElementById('plus-btn');
    const cameraBtn = document.getElementById('camera-btn');
    const stickerBtn = document.getElementById('sticker-btn');
    if (!input || !sendBtn) return;

    if (!orionState.currentChatId) {
        if (plusBtn) plusBtn.style.display = 'none';
        if (cameraBtn) cameraBtn.style.display = 'none';
        sendBtn.style.display = 'none';
        return;
    }

    const isMobile = window.innerWidth <= 768;
    const hasText = input.value.trim().length > 0;
    const hasStaged = Array.isArray(orionState.stagedAttachments) && orionState.stagedAttachments.length > 0;

    if (hasText || hasStaged) {
        sendBtn.classList.remove('is-empty');
        sendBtn.style.display = isMobile ? 'flex' : 'none';
        if (isMobile && plusBtn) plusBtn.style.display = hasText ? 'none' : 'inline-flex';
        if (isMobile && cameraBtn) cameraBtn.style.display = 'none';
        if (stickerBtn) stickerBtn.style.display = 'none';
    } else {
        sendBtn.classList.add('is-empty');
        sendBtn.style.display = 'none';
        if (plusBtn) plusBtn.style.display = 'inline-flex';
        if (cameraBtn) cameraBtn.style.display = 'none';
        if (stickerBtn) stickerBtn.style.display = 'none';
    }
    if (typeof syncComposerTypingMode === 'function') syncComposerTypingMode('sync');
}

let _lastInputBtnsWidth = window.innerWidth;
window.addEventListener('resize', () => {
    const w = window.innerWidth;
    if (w === _lastInputBtnsWidth) return;
    _lastInputBtnsWidth = w;
    updateInputButtons();
}, { passive: true });

async function populateCreationSelection() {
    const myUid = auth.currentUser.uid;
    const selectionDiv = document.getElementById('modal-users-selection');
    selectionDiv.innerHTML = '';
    document.getElementById('modal-selected-list').innerHTML = '';

    const snap = await get(ref(db, `friends/${myUid}`));
    const friends = snap.val();
    if (!friends) return;

    for (const fUid of Object.keys(friends)) {
        if (orionState.selectedGroupMembers.includes(fUid)) continue;

        const uSnap = await get(ref(db, `users/${fUid}`));
        const user = uSnap.val();
        if (!user) continue;

        const item = document.createElement('div');
        item.className = 'selection-item';
        item.innerText = getDisplayName(user);
        item.onclick = () => {
            if (!orionState.selectedGroupMembers.includes(fUid)) {
                orionState.selectedGroupMembers.push(fUid);
                renderSelectedTags();
                populateCreationSelection();
            }
        };
        selectionDiv.appendChild(item);
    }
}

function renderSelectedTags() {
    const list = document.getElementById('modal-selected-list');
    list.innerHTML = '';
    orionState.selectedGroupMembers.forEach(uid => {
        get(ref(db, `users/${uid}`)).then(snap => {
            const uData = snap.val();
            const name = getDisplayName(uData);
            const tag = document.createElement('span');
            tag.className = 'tag';
            tag.innerText = name;
            tag.onclick = () => {
                orionState.selectedGroupMembers = orionState.selectedGroupMembers.filter(id => id !== uid);
                renderSelectedTags();
                populateCreationSelection();
            };
            list.appendChild(tag);
        });
    });
}

window.setCreationType = (type) => {
    const canCreateBroadcast = Boolean(window.isGlobalAdmin?.());
    const effectiveType = (type === 'channel' && canCreateBroadcast) ? 'channel' : 'group';
    document.getElementById('creation-type').value = effectiveType;
    document.querySelectorAll('#creation-type-field .duration-chip').forEach(c => c.classList.remove('active'));
    document.getElementById(`type-select-${effectiveType}`)?.classList.add('active');
    document.getElementById('creation-name-label').innerText = effectiveType === 'group' ? 'Group Name' : 'Broadcast Channel Name';
};

document.getElementById('confirm-creation-btn').onclick = async () => {
    const name = document.getElementById('creation-name-input').value.trim();
    const rawType = document.getElementById('creation-type').value;
    const type = (rawType === 'channel' && window.isGlobalAdmin?.()) ? 'channel' : 'group';
    if (rawType === 'channel' && !window.isGlobalAdmin?.()) {
        showNotification("Only system administrators can create broadcast channels.", "error");
        return;
    }

    if (!name || orionState.selectedGroupMembers.length === 0) {
        showNotification("Enter a name and select friends.", "info");
        return;
    }

    const myUid = auth.currentUser.uid;
    const updates = {};
    const allMembers = Array.from(new Set([...orionState.selectedGroupMembers, myUid]));

    if (type === 'group') {
        const groupId = push(ref(db, 'groups')).key; // Logical group container
        const chatRef = push(ref(db, 'chats'));
        const chatId = chatRef.key;

        updates[`/chats/${chatId}`] = { 
            name: "general",
            title: "general", 
            groupTitle: name,
            groupId: groupId,
            last_message: "Group created", 
            timestamp: serverTimestamp(), 
            isGroup: true, 
            creatorId: myUid 
        };

        allMembers.forEach(uid => {
            updates[`/user_chats/${uid}/${chatId}`] = true;
            updates[`/members/${chatId}/${uid}`] = { role: uid === myUid ? 'admin' : 'member' };
            updates[`/groups/${groupId}/members/${uid}`] = true;
            updates[`/groups/${groupId}/roles/${uid}`] = uid === myUid ? 'admin' : 'member';
        });
        updates[`/groups/${groupId}/name`] = name;
        updates[`/groups/${groupId}/memberCount`] = allMembers.length;

        await update(ref(db), updates);
        await syncGroupMemberCount(groupId);
        openChat(chatId, "# general");
    } else {
        // Standalone blogging channel
        const newChatRef = push(ref(db, 'chats'));
        const chatId = newChatRef.key;
        updates[`/chats/${chatId}`] = { 
            title: name, 
            last_message: "Channel created", 
            timestamp: serverTimestamp(), 
            isGroup: true, 
            isChannel: true, 
            creatorId: myUid 
        };
        allMembers.forEach(uid => {
            updates[`/user_chats/${uid}/${chatId}`] = true;
            updates[`/members/${chatId}/${uid}`] = { role: uid === myUid ? 'admin' : 'member' };
        });
        await update(ref(db), updates);
        openChat(chatId, name);
    }

    closeAnimatedModal(document.getElementById('creation-modal'));
    document.getElementById('creation-name-input').value = '';
};

document.getElementById('confirm-subchannel-btn').onclick = async () => {
    const rawInput = document.getElementById('subchannel-name-input').value.trim();
    const name = rawInput.slice(0, 32).trim();
    if (!name) {
        showNotification('Enter a channel name (1–32 chars).', 'info');
        return;
    }

    const refChatId = orionState._pendingSubchannelChatId || orionState.currentChatId;
    const snap = refChatId ? await get(ref(db, `chats/${refChatId}`)) : null;
    const parentData = snap?.val() || {};
    const targetGroupId = orionState._pendingSubchannelGroupId || parentData.groupId;
    if (!targetGroupId) return;

    const newChatRef = push(ref(db, 'chats'));
    const chatId = newChatRef.key;

    let groupTitle = parentData.groupTitle || '';
    if (!groupTitle) {
        try {
            const gNameSnap = await get(ref(db, `groups/${targetGroupId}/name`));
            groupTitle = gNameSnap.val() || 'Group';
        } catch (_) {
            groupTitle = 'Group';
        }
    }

    // Inherit group metadata without coupling text channel name to parent group name
    const updates = {};
    const newChatData = { 
        name,
        title: name, 
        groupId: targetGroupId,
        groupTitle,
        last_message: "Channel created", 
        timestamp: serverTimestamp(), 
        isGroup: true, 
        creatorId: auth.currentUser.uid 
    };
    const resolvedPic = parentData.profilePic || groupProfilePics.get(targetGroupId);
    if (resolvedPic) {
        newChatData.profilePic = resolvedPic;
    }
    updates[`/chats/${chatId}`] = newChatData;

    // Sync ALL group members so newly created channels are immediately visible to everyone in the group
    const [groupMemSnap, groupRolesSnap, currentMemSnap] = await Promise.all([
        get(ref(db, `groups/${targetGroupId}/members`)),
        get(ref(db, `groups/${targetGroupId}/roles`)),
        refChatId ? get(ref(db, `members/${refChatId}`)) : Promise.resolve(null)
    ]);
    const groupMembersMap = groupMemSnap?.val() || {};
    const groupRolesMap = groupRolesSnap?.val() || {};
    const currentMembersMap = currentMemSnap?.val() || {};
    const allMemberUids = new Set([
        ...Object.keys(groupMembersMap),
        ...Object.keys(currentMembersMap),
        auth.currentUser.uid
    ]);

    allMemberUids.forEach(uid => {
        if (!uid) return;
        const currentRole = typeof currentMembersMap[uid] === 'object' ? currentMembersMap[uid]?.role : null;
        const resolvedRole = groupRolesMap[uid] || currentRole || (uid === parentData.creatorId ? 'admin' : 'member');
        updates[`/groups/${targetGroupId}/members/${uid}`] = true;
        updates[`/user_chats/${uid}/${chatId}`] = true;
        updates[`/members/${chatId}/${uid}`] = { role: resolvedRole };
    });

    await update(ref(db), updates);
    orionState._pendingSubchannelGroupId = null;
    orionState._pendingSubchannelChatId = null;
    const myUid = auth.currentUser.uid;
    allChatsStore.set(chatId, { id: chatId, ...newChatData });
    await renderChatLink(chatId, newChatData, myUid);
    updateCategoryBadges(Array.from(allChatsStore.values()));
    closeAnimatedModal(document.getElementById('subchannel-modal'));
    document.getElementById('subchannel-name-input').value = '';
    openChat(chatId, `# ${name}`);
};

document.getElementById('close-subchannel-modal').onclick = () => {
    orionState._pendingSubchannelGroupId = null;
    orionState._pendingSubchannelChatId = null;
    closeAnimatedModal(document.getElementById('subchannel-modal'));
};

const hamburgerBtn = document.getElementById('hamburger-btn');

if (hamburgerBtn) {
    hamburgerBtn.onclick = (e) => {
        e.stopPropagation();
        toggleSidebarDrawer();
    };
}

const closeSidebarBtn = document.getElementById('close-sidebar-btn');

if (closeSidebarBtn) {
    closeSidebarBtn.onclick = (e) => {
        e.stopPropagation();
        closeSidebarDrawer();
    };
}

const sidebarBackdrop = document.getElementById('sidebar-backdrop');

if (sidebarBackdrop) {
    sidebarBackdrop.onclick = () => {
        closeSidebarDrawer();
    };
}

document.getElementById('open-profile-modal').onclick = () => {
    closeSidebarDrawer();
    openAnimatedModal(document.getElementById('profile-modal'));
};

document.getElementById('open-admin-panel-btn').onclick = () => {
    closeSidebarDrawer();
    openAdminPanelModal();
};

document.getElementById('open-premium-panel-btn').onclick = () => {
    closeSidebarDrawer();
    openPremiumPanelModal('account');
};

document.getElementById('close-profile-modal').onclick = () => {
    closeAnimatedModal(document.getElementById('profile-modal'));
};

document.getElementById('open-add-friend-modal').onclick = () => {
    closeSidebarDrawer();
    openAnimatedModal(document.getElementById('add-friend-modal'));
};

document.getElementById('close-add-friend-modal').onclick = () => {
    closeAnimatedModal(document.getElementById('add-friend-modal'), () => {
        document.getElementById('friend-code-input').value = '';
        stopScanner();
    });
};

document.getElementById('open-creation-modal').onclick = () => {
    closeSidebarDrawer();
    const isAdmin = Boolean(window.isGlobalAdmin?.());
    const typeField = document.getElementById('creation-type-field');
    const modalTitle = document.getElementById('creation-modal-title');
    if (typeField) typeField.style.display = isAdmin ? 'block' : 'none';
    if (modalTitle) modalTitle.textContent = isAdmin ? 'Create New' : 'New Group';
    openAnimatedModal(document.getElementById('creation-modal'));
    orionState.selectedGroupMembers = []; // Reset selection only when opening the modal
    window.setCreationType('group');
    populateCreationSelection();
};

document.getElementById('friend-requests-badge').onclick = () => {
    closeSidebarDrawer();
    openAnimatedModal(document.getElementById('friend-requests-modal'));
};

const closeRequestsBtn = document.getElementById('close-requests-modal');

if (closeRequestsBtn) {
    closeRequestsBtn.onclick = () => {
        closeAnimatedModal(document.getElementById('friend-requests-modal'));
    };
}

const closeModalBtn = document.getElementById('close-creation-modal');

if (closeModalBtn) {
    closeModalBtn.onclick = () => {
        const groupModal = document.getElementById('creation-modal');
        if (groupModal) closeAnimatedModal(groupModal);
    };
}

const closeAdminPanelBtn = document.getElementById('close-admin-panel-modal');
const closeAdminPanelTopBtn = document.getElementById('close-admin-panel-top-btn');

const closeAdminPanelFn = () => {
    cleanupBetaTestersManager(document.getElementById('admin-beta-testers-container'));
    closeAnimatedModal(document.getElementById('admin-panel-modal'));
};

if (closeAdminPanelBtn) {
    closeAdminPanelBtn.onclick = closeAdminPanelFn;
}
if (closeAdminPanelTopBtn) {
    closeAdminPanelTopBtn.onclick = closeAdminPanelFn;
}

function closeSettings() {
    // Always dismiss any open reaction/media picker so it can never be left orphaned
    const ep = document.getElementById('emoji-picker');
    if (ep && ep.style.display !== 'none' && ep.style.display !== '') {
        window.closeEmojiPickerPanel?.(ep);
    }
    const pwInput = document.getElementById('settings-email-password');
    if (pwInput) {
        pwInput.value = '';
        pwInput.disabled = true;
    }
    const settingsModal = document.getElementById('settings-modal') || document.getElementById('premium-panel-modal') || document.querySelector('.settings-container');
    if (settingsModal) {
        if (typeof closeAnimatedModal === 'function') {
            closeAnimatedModal(settingsModal);
        } else {
            settingsModal.classList.add('hidden');
            settingsModal.style.display = 'none';
        }
    }
    const backdrop = document.getElementById('modal-backdrop');
    if (backdrop) backdrop.classList.add('hidden');
}

window.closeSettings = closeSettings;

const closePremiumBtn = document.getElementById('close-premium-panel');
const closePremiumTopBtn = document.getElementById('close-premium-panel-top-btn');

if (closePremiumBtn) {
    closePremiumBtn.onclick = () => {
        closeSettings();
    };
}
if (closePremiumTopBtn) {
    closePremiumTopBtn.onclick = () => {
        closeSettings();
    };
}

const premiumPanelModal = document.getElementById('premium-panel-modal');

if (premiumPanelModal) {
    premiumPanelModal.onclick = (e) => {
        if (e.target.id === 'premium-panel-modal') {
            closeSettings();
        }
    };
}

document.addEventListener('click', (e) => {
    if (e.target.closest('#btn-close-settings, .settings-close-btn')) {
        closeSettings();
    }
});

const profileModalEl = document.getElementById('profile-modal');

if (profileModalEl) {
    profileModalEl.onclick = (e) => {
        if (e.target.id === 'profile-modal') {
            closeAnimatedModal(profileModalEl);
        }
    };
}

document.addEventListener('click', (e) => {
    if (e.target && e.target.classList && e.target.classList.contains('modal')) {
        if (e.target.id !== 'premium-panel-modal' &&
            e.target.id !== 'profile-modal' &&
            e.target.id !== 'confirm-modal' &&
            e.target.id !== 'flag-game-screen' &&
            e.target.id !== 'flag-game-lobby-modal' &&
            e.target.id !== 'wordle-game-screen' &&
            e.target.id !== 'doodle-game-screen' &&
            e.target.id !== 'spy-game-ui') {
            closeAnimatedModal(e.target);
        }
    }
});

const SETTINGS_TAB_META = {
    account: {
        title: 'Account',
        subtitle: 'Manage your profile, email, saved accounts, and quick reaction.'
    },
    appearance: {
        title: 'Appearance',
        subtitle: 'Customize your theme, seasonal styles, wallpaper, and app icon.'
    },
    privacy: {
        title: 'Privacy & Safety',
        subtitle: 'Manage blocked users, screen privacy, and device lock.'
    },
    notifications: {
        title: 'Notifications & Speech',
        subtitle: 'Control alerts, sounds, badges, and text-to-speech playback.'
    },
    performance: {
        title: 'Performance & Storage',
        subtitle: 'Tune speed, visual effects, local cache, and offline packs.'
    },
    about: {
        title: 'About & Updates',
        subtitle: 'View version details, install updates, and report issues.'
    }
};

function setActivePremiumTab(tabId) {
        if (tabId === 'nameplates') {
            if (typeof window.openCustomizationHub === 'function') {
                closeAnimatedModal(document.getElementById('premium-panel-modal'));
                window.openCustomizationHub('nameplates');
                return;
            }
            tabId = 'appearance';
        }
        if (tabId === 'themes' || tabId === 'liquidglass') {
            tabId = 'appearance';
        }
        if (tabId === 'optimisation' || tabId === 'storage') {
            tabId = 'performance';
        }
        if (tabId === 'appinfo') {
            tabId = 'about';
        }
        if (tabId === 'stickers') {
            if (typeof window.openStickersHub === 'function') {
                closeAnimatedModal(document.getElementById('premium-panel-modal'));
                window.openStickersHub('library');
                return;
            }
            tabId = 'account';
        }
        if (!SETTINGS_TAB_META[tabId]) {
            tabId = 'account';
        }
        document.querySelectorAll('#premium-panel-modal .premium-nav-item').forEach(item => {
            item.classList.remove('active');
        });
        document.querySelectorAll('#premium-panel-modal .premium-tab-content').forEach(content => {
            content.style.display = 'none';
        });

        const navItem = document.querySelector(`#premium-panel-modal .premium-nav-item[data-tab="${tabId}"]`);
        if (navItem) navItem.classList.add('active');
        const targetTab = document.getElementById(`premium-tab-${tabId}`);
        if (targetTab) {
            targetTab.style.display = 'block';
        }

        const meta = SETTINGS_TAB_META[tabId];
        const titleEl = document.getElementById('settings-pane-title');
        const subtitleEl = document.getElementById('settings-pane-subtitle');
        if (titleEl) titleEl.textContent = meta.title;
        if (subtitleEl) subtitleEl.textContent = meta.subtitle;

        const scrollPane = document.querySelector('#premium-panel-modal .settings-pane-scroll');
        if (scrollPane) scrollPane.scrollTop = 0;

        if (tabId === 'notifications') {
            renderNotificationSettingsTab();
        } else if (tabId === 'appearance') {
            if (typeof window.renderSettingsAppearanceTab === 'function') {
                window.renderSettingsAppearanceTab(document.getElementById('settings-appearance-mount'));
            }
        } else if (tabId === 'privacy') {
            if (typeof window.renderBlockedUsersList === 'function') {
                window.renderBlockedUsersList();
            }
        } else if (tabId === 'performance') {
            syncUiPrefToggles();
            window.Orion?.syncPerfModeUi?.();
            if (typeof window.updateStorageUsageUI === 'function') window.updateStorageUsageUI();
            const el = document.getElementById('local-cache-summary');
            if (el && window.Orion?.store?.getStats) {
                const st = window.Orion.store.getStats();
                const previews = Number(st.linkPreviewsCached || 0);
                const picker = Number(st.pickerCached || 0);
                el.textContent = `${st.chatsCached} chat${st.chatsCached === 1 ? '' : 's'} · ${st.usersCached} profile${st.usersCached === 1 ? '' : 's'} · ${previews} preview${previews === 1 ? '' : 's'} · ${st.mediaCached} media · ${picker} picker`;
            }
        } else if (tabId === 'account') {
            renderAccountTab();
        } else if (tabId === 'about') {
            renderAppInfoTab();
        }
        orionState.activePremiumTab = tabId; // Update active tab state
    }

function renderAppInfoTab() {
        updateSettingsVersionDisplay();
        syncAndroidApkDownloadUi();
        ensureOtaManifestForApk();
        const msgEl = document.getElementById('settings-update-msg');
        if (msgEl && !msgEl.textContent) {
            msgEl.textContent = `Installed build: v${CURRENT_APP_VERSION}`;
            msgEl.style.color = 'rgba(255, 255, 255, 0.6)';
        }
    }

const btnCheckUpdates = document.getElementById('btn-check-updates');

if (btnCheckUpdates) {
        btnCheckUpdates.onclick = () => checkForUpdates(true);
    }

const checkUpdateBtn = document.getElementById('settings-check-update-btn');

if (checkUpdateBtn) {
        checkUpdateBtn.onclick = () => checkForUpdates(true);
    }

const accountCheckUpdateBtn = document.getElementById('account-check-update-btn');

if (accountCheckUpdateBtn) {
        accountCheckUpdateBtn.onclick = () => checkForUpdates(true);
    }

const settingsLogoutBtn = document.getElementById('settings-logout-btn');

if (settingsLogoutBtn) {
        settingsLogoutBtn.onclick = () => {
            closeAnimatedModal(document.getElementById('premium-panel-modal'));
            document.getElementById('logout-btn')?.click();
        };
    }

function syncBugsSuggestionsCategoryUI(category = 'bug') {
        const cleanCat = category === 'suggestion' ? 'suggestion' : 'bug';
        orionState.bugSuggestionCategory = cleanCat;

        document.querySelectorAll('.bug-cat-pill[data-bug-category]').forEach(btn => {
            const isActive = btn.dataset.bugCategory === cleanCat;
            btn.classList.toggle('active', isActive);
            btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
        });

        const modalInput = document.getElementById('bug-suggestion-input');
        if (modalInput) {
            modalInput.placeholder = getBugsSuggestionsPlaceholder(cleanCat);
        }
        const tagHint = document.getElementById('bug-suggestion-tag-hint');
        if (tagHint) {
            tagHint.innerHTML = cleanCat === 'suggestion'
                ? 'Will be tagged as <strong>[Suggestion]</strong>'
                : 'Will be tagged as <strong>[Bug]</strong>';
        }
        if (orionState.currentChatId === BUG_REPORTS_CHANNEL_ID) {
            const chatInput = document.getElementById('message-input');
            if (chatInput && !chatInput.disabled) {
                chatInput.placeholder = getBugsSuggestionsPlaceholder(cleanCat);
            }
        }
    }

window.openBugSuggestionModal = function(defaultCategory = orionState.bugSuggestionCategory || 'bug') {
        const modal = document.getElementById('bug-suggestion-modal');
        if (!modal) return;
        syncBugsSuggestionsCategoryUI(defaultCategory);
        const modalInput = document.getElementById('bug-suggestion-input');
        const charCount = document.getElementById('bug-suggestion-char-count');
        if (modalInput) modalInput.value = '';
        if (charCount) charCount.textContent = `0 / ${BUG_REPORT_MAX_CHARS}`;
        openAnimatedModal(modal);
        requestAnimationFrame(() => modalInput?.focus());
    };

(function initBugsAndSuggestionsUI() {
        orionState.bugSuggestionCategory = orionState.bugSuggestionCategory || 'bug';

        document.querySelectorAll('.bug-cat-pill[data-bug-category]').forEach(btn => {
            btn.addEventListener('click', () => {
                syncBugsSuggestionsCategoryUI(btn.dataset.bugCategory);
            });
        });

        const modal = document.getElementById('bug-suggestion-modal');
        const modalInput = document.getElementById('bug-suggestion-input');
        const charCount = document.getElementById('bug-suggestion-char-count');
        const submitBtn = document.getElementById('submit-bug-suggestion-btn');

        if (modalInput && charCount) {
            modalInput.addEventListener('input', () => {
                charCount.textContent = `${modalInput.value.length} / ${BUG_REPORT_MAX_CHARS}`;
            });
        }

        document.getElementById('close-bug-suggestion-modal')?.addEventListener('click', () => {
            if (modal) closeAnimatedModal(modal);
        });
        document.getElementById('cancel-bug-suggestion-btn')?.addEventListener('click', () => {
            if (modal) closeAnimatedModal(modal);
        });

        document.getElementById('open-bug-suggestion-modal-btn')?.addEventListener('click', () => {
            window.openBugSuggestionModal();
        });
        document.getElementById('composer-open-bug-modal-btn')?.addEventListener('click', () => {
            window.openBugSuggestionModal();
        });

        document.getElementById('account-bugs-suggestions-btn')?.addEventListener('click', () => {
            closeAnimatedModal(document.getElementById('premium-panel-modal'));
            window.openBugSuggestionModal();
        });
        document.getElementById('appinfo-bugs-suggestions-btn')?.addEventListener('click', () => {
            closeAnimatedModal(document.getElementById('premium-panel-modal'));
            window.openBugSuggestionModal();
        });

        if (submitBtn) {
            submitBtn.addEventListener('click', async () => {
                const myUid = auth.currentUser?.uid;
                if (!myUid) return;
                const rawText = (modalInput?.value || '').trim();
                if (!rawText) {
                    showNotification("Please enter your bug report or suggestion.", "info");
                    modalInput?.focus();
                    return;
                }
                if (rawText.length > BUG_REPORT_MAX_CHARS) {
                    showNotification(`Submissions are limited to ${BUG_REPORT_MAX_CHARS} characters (${rawText.length}/${BUG_REPORT_MAX_CHARS}).`, "error");
                    return;
                }
                const remainingSec = getRemainingBugReportCooldownSeconds(myUid);
                if (remainingSec > 0) {
                    showNotification(`Please wait ${remainingSec}s before sending another bug report or suggestion.`, "info");
                    return;
                }

                const category = orionState.bugSuggestionCategory === 'suggestion' ? 'suggestion' : 'bug';
                let enrichedText = rawText;
                if (window.Orion?.native?.device?.formatTag && window.Orion?.native?.isNative?.()) {
                    try {
                        const tag = await window.Orion.native.device.formatTag(CURRENT_APP_VERSION);
                        if (tag) enrichedText = `${rawText}\n\n${tag}`;
                    } catch (_) {}
                }
                const taggedText = formatTaggedBugSuggestionMessage(enrichedText, category);
                const senderName = document.getElementById('current-user-name')?.innerText || auth.currentUser?.displayName || 'User';
                const basePath = getChatMessagesBasePath(BUG_REPORTS_CHANNEL_ID, myUid);
                if (!basePath) return;

                submitBtn.disabled = true;
                try {
                    const localTimestamp = typeof window.getServerTime === 'function' ? window.getServerTime() : Date.now();
                    const newMsgRef = push(ref(db, basePath));
                    await set(newMsgRef, {
                        sender_id: myUid,
                        sender_name: senderName,
                        text: taggedText,
                        createdAt: serverTimestamp(),
                        timestamp: localTimestamp
                    });
                    markBugReportSentNow(myUid);
                    dispatchBugReportToAppsScript({
                        username: senderName,
                        message: taggedText,
                        category
                    });
                    if (modalInput) modalInput.value = '';
                    if (charCount) charCount.textContent = `0 / ${BUG_REPORT_MAX_CHARS}`;
                    if (modal) closeAnimatedModal(modal);
                    showNotification(category === 'suggestion' ? "Suggestion logged for review!" : "Bug report logged for review!", "success");
                } catch (err) {
                    console.error('[Bugs & Suggestions] Failed to submit:', err);
                    showNotification("Failed to submit. Please try again.", "error");
                } finally {
                    submitBtn.disabled = false;
                }
            });
        }
    })();

const btnApplyUpdate = document.getElementById('btn-apply-update');

if (btnApplyUpdate) {
        btnApplyUpdate.onclick = () => applyUpdateAndReload();
    }

const btnClearCache = document.getElementById('btn-clear-cache');

if (btnClearCache) {
        btnClearCache.onclick = () => {
            if (typeof window.clearOrionCache === 'function') {
                window.clearOrionCache();
            }
        };
    }

const btnDismissUpdate = document.getElementById('btn-dismiss-update');

if (btnDismissUpdate) {
        btnDismissUpdate.onclick = () => dismissOtaUpdateBanner();
    }

function updateSettingsToggleBtn() {
        const layout = document.getElementById('settings-layout');
        const toggleBtn = document.getElementById('toggle-premium-sidebar');
        if (!layout || !toggleBtn) return;
        const isFolded = layout.classList.contains('folded');
        if (isFolded) {
            toggleBtn.innerHTML = `<span class="orion-ui-icon">${window.getOrionSvg('menu', 15)}</span><span>Menu</span>`;
            toggleBtn.setAttribute('title', 'Show menu options');
        } else {
            toggleBtn.innerHTML = `<span class="orion-ui-icon">${window.getOrionSvg('chevronLeft', 15)}</span><span>Hide Menu</span>`;
            toggleBtn.setAttribute('title', 'Hide sidebar menu');
        }
    }

function openPremiumPanelModal(initialTab = 'account', startFoldedOnMobile = false) {
        if (initialTab === 'nameplates') {
            if (typeof window.openCustomizationHub === 'function') {
                window.openCustomizationHub('nameplates');
                return;
            }
            initialTab = 'appearance';
        }
        updateSettingsVersionDisplay();
        const pwInput = document.getElementById('settings-email-password');
        if (pwInput) {
            pwInput.disabled = false;
            pwInput.value = '';
        }
        const profileModal = document.getElementById('profile-modal');
        if (profileModal) closeAnimatedModal(profileModal);
        
        const premiumModal = document.getElementById('premium-panel-modal');
        if (premiumModal) openAnimatedModal(premiumModal);
        
        const layout = document.getElementById('settings-layout');
        if (layout) {
            layout.classList.remove('folded');
            updateSettingsToggleBtn();
        }

        setActivePremiumTab(initialTab);
        renderAccountTab();
        if (typeof window.updateStorageUsageUI === 'function') {
            window.updateStorageUsageUI();
        }
    }

document.querySelectorAll('#settings-layout .premium-nav-item, #premium-panel-modal .premium-nav-item').forEach(item => {
        item.addEventListener('click', () => {
            setActivePremiumTab(item.dataset.tab);
            if (window.innerWidth <= 768 && typeof item.scrollIntoView === 'function') {
                item.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
            }
        });
    });

const togglePremiumBtn = document.getElementById('toggle-premium-sidebar');

if (togglePremiumBtn) {
        togglePremiumBtn.onclick = () => {
            const layout = document.getElementById('settings-layout');
            if (layout) {
                layout.classList.toggle('folded');
                updateSettingsToggleBtn();
            }
        };
    }

function syncSettingsProfileHero() {
        const u = auth.currentUser;
        const userData = window.currentUserData || {};
        const nameEl = document.getElementById('settings-hero-username');
        const idEl = document.getElementById('settings-hero-id');
        const avatarEl = document.getElementById('settings-hero-avatar');
        const statusEl = document.getElementById('settings-hero-status');

        const displayName = userData.displayName || userData.username || window.currentUsername || u?.displayName || u?.email?.split('@')[0] || 'Orion User';
        if (nameEl) nameEl.textContent = displayName;
        if (idEl) {
            const fid = userData.friendId || document.getElementById('my-code-display')?.textContent?.trim();
            idEl.textContent = fid && fid !== '—' ? `ID: ${fid}` : (u?.email || '');
        }
        if (avatarEl) {
            const pic = userData.profilePic;
            if (pic) {
                const safePfp = window.toDisplayableDriveImageUrl ? window.toDisplayableDriveImageUrl(pic) : pic;
                avatarEl.innerHTML = `<img src="${escapeHTML(safePfp)}" alt="${escapeHTML(displayName)}" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)">`;
            } else {
                avatarEl.innerHTML = window.getOrionSvg ? window.getOrionSvg('user', 24) : '';
            }
        }
        if (statusEl && typeof window.syncMyCustomStatusUi === 'function') {
            window.syncMyCustomStatusUi(userData.customStatus);
        }
    }

const settingsHeroAvatarBtn = document.getElementById('settings-hero-avatar-btn');
if (settingsHeroAvatarBtn) {
    settingsHeroAvatarBtn.onclick = () => {
        document.getElementById('profile-pic-input')?.click();
    };
}
const settingsHeroEditBtn = document.getElementById('settings-hero-edit-btn');
if (settingsHeroEditBtn) {
    settingsHeroEditBtn.onclick = () => {
        closeAnimatedModal(document.getElementById('premium-panel-modal'), () => {
            openAnimatedModal(document.getElementById('profile-modal'));
        });
    };
}
const settingsHeroStatusBtn = document.getElementById('settings-hero-status-btn');
if (settingsHeroStatusBtn) {
    settingsHeroStatusBtn.onclick = () => {
        document.getElementById('settings-set-status-btn')?.click();
    };
}
const settingsHeroSwitchBtn = document.getElementById('settings-hero-switch-btn');
if (settingsHeroSwitchBtn) {
    settingsHeroSwitchBtn.onclick = () => {
        if (typeof window.OrionSavedAccounts?.openModal === 'function') {
            window.OrionSavedAccounts.openModal();
        } else {
            document.getElementById('settings-add-account-btn')?.click();
        }
    };
}

async function renderAccountTab() {
        const u = auth.currentUser;
        if (!u) return;

        syncSettingsProfileHero();
        document.getElementById('settings-current-email').innerText = u.email || '\u{2014}';
        document.getElementById('settings-new-email').value = '';
        const pwInput = document.getElementById('settings-email-password');
        if (pwInput) {
            pwInput.disabled = false;
            pwInput.value = '';
        }
        setEmailMsg('');
        const accVer = document.getElementById('account-tab-app-version');
        if (accVer) accVer.textContent = CURRENT_VERSION;
        updateSettingsVersionDisplay();
        if (window.OrionSavedAccounts?.renderSettingsList) {
            window.OrionSavedAccounts.renderSettingsList();
        }
    }

function setEmailMsg(text, isError) {
        const m = document.getElementById('settings-email-msg');
        if (!m) return;
        m.innerText = text;
        m.style.color = isError ? '#ff6b6b' : '#00ff88';
    }

window.saveProfile = async function() {
        const input = document.getElementById('uv-display-name-input') || document.getElementById('profile-display-name');
        if (!input) return;
        await window.saveUserDisplayName(input.value);
    };

const changeEmailBtn = document.getElementById('settings-change-email');

if (changeEmailBtn) changeEmailBtn.onclick = async () => {
        const user = auth.currentUser;
        const newEmail = document.getElementById('settings-new-email').value.trim();
        const password = document.getElementById('settings-email-password').value;
        if (!user) return;
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(newEmail)) { setEmailMsg("Enter a valid email address.", true); return; }
        if (newEmail.toLowerCase() === (user.email || '').toLowerCase()) { setEmailMsg("That's already your email.", true); return; }
        if (!password) { setEmailMsg("Enter your current password to confirm.", true); return; }
        changeEmailBtn.disabled = true;
        setEmailMsg('Checking password\u{2026}');
        try {
            await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password));
            try {
                await updateEmail(user, newEmail);
                await update(ref(db, `users/${user.uid}`), { email: newEmail });
                document.getElementById('settings-current-email').innerText = newEmail;
                document.getElementById('settings-new-email').value = '';
                document.getElementById('settings-email-password').value = '';
                setEmailMsg('Email changed.');
                showNotification("Email changed.", "success");
            } catch (err) {
                if (err.code === 'auth/operation-not-allowed') {
                    // Project requires verifying the new address first
                    await verifyBeforeUpdateEmail(user, newEmail);
                    document.getElementById('settings-email-password').value = '';
                    setEmailMsg('We sent a confirmation link to ' + newEmail + '. Your email changes after you open it.');
                } else { throw err; }
            }
        } catch (err) {
            console.error(err);
            const map = {
                'auth/wrong-password': 'Wrong password.',
                'auth/invalid-credential': 'Wrong password.',
                'auth/email-already-in-use': 'That email is already used by another account.',
                'auth/invalid-email': 'That email address is not valid.',
                'auth/too-many-requests': 'Too many attempts. Try again in a few minutes.',
                'auth/requires-recent-login': 'Please log out and back in, then try again.'
            };
            setEmailMsg(map[err.code] || ('Could not change email: ' + (err.message || err.code)), true);
        } finally {
            changeEmailBtn.disabled = false;
        }
    };

let stickerCollectionsTab = 'library';

let stickerEditingPackId = null;

let stickerExploreSearchQuery = '';

let stickerExploreSortMode = 'popular';

function buildPackCardEl(pack, myUid, options = {}) {
        const stickers = getPackStickersList(pack);
        const isInLib = window.myStickerPackIds.has(pack.id);
        const isOwner = Boolean(myUid && pack.creatorId === myUid);
        const card = document.createElement('div');
        card.className = 'sticker-pack-card';

        const stripThumbs = stickers.slice(0, 5).map(s => {
            const thumbSrc = s.thumbUrl || window.toDisplayableDriveImageUrl(s.url, 220);
            return `<div class="sticker-strip-thumb"><img class="stk-lazy-img" src="${escapeHTML(thumbSrc)}" alt="Sticker" loading="lazy" decoding="async" referrerpolicy="no-referrer" onload="this.classList.add('is-loaded');this.parentElement&&this.parentElement.classList.add('is-loaded')" onerror="window.handleDriveImgError(this, '${escapeHTML(s.url)}', 220)"></div>`;
        }).join('');

        let rightBtnHtml = '';
        if (options.mode === 'packs') {
            rightBtnHtml = `<button type="button" class="glass-btn-secondary pack-card-edit-btn" style="padding: 6px 12px; font-size: 12px; width: auto; flex-shrink: 0;">Edit</button>`;
        } else if (options.mode === 'library') {
            rightBtnHtml = `<button type="button" class="glass-btn-secondary pack-card-lib-btn" style="padding: 6px 12px; font-size: 12px; width: auto; flex-shrink: 0; color: #f87171;">Remove</button>`;
        } else {
            rightBtnHtml = isInLib
                ? `<button type="button" class="glass-btn-secondary pack-card-lib-btn" style="padding: 6px 12px; font-size: 12px; width: auto; flex-shrink: 0;">Added \u{2713}</button>`
                : `<button type="button" class="glass-btn-primary sticker-accent-btn pack-card-lib-btn" style="padding: 6px 12px; font-size: 12px; width: auto; flex-shrink: 0;">+ Add</button>`;
        }

        card.innerHTML = `
            <div class="sticker-pack-card-top">
                <div class="sticker-pack-card-info">
                    <div class="sticker-pack-card-title">
                        <span class="pack-name-text">${escapeHTML(pack.name)}</span>
                        <span class="sticker-count-pill">${stickers.length}/${MAX_STICKERS_PER_PACK}</span>
                    </div>
                    <div class="sticker-pack-card-sub">
                        <span>By ${escapeHTML(pack.creatorName || 'User')}</span>
                        <span>\u{2022}</span>
                        <span>${formatMoney(pack.savedCount)} saved</span>
                        ${pack.usageCount > 0 ? `<span>\u{2022}</span><span>${formatMoney(pack.usageCount)} uses</span>` : ''}
                    </div>
                </div>
                ${rightBtnHtml}
            </div>
            ${stickers.length > 0 ? `<div class="sticker-pack-strip">${stripThumbs}</div>` : `<small style="opacity:0.55; font-size:12px;">No stickers yet \u{2014} open to upload up to ${MAX_STICKERS_PER_PACK} stickers.</small>`}
        `;

        const libBtn = card.querySelector('.pack-card-lib-btn');
        if (libBtn) {
            libBtn.onclick = (e) => {
                e.stopPropagation();
                if (isInLib) {
                    removePackFromCollection(pack.id);
                } else {
                    addPackToCollection(pack.id);
                }
            };
        }

        const editBtn = card.querySelector('.pack-card-edit-btn');
        if (editBtn) {
            editBtn.onclick = (e) => {
                e.stopPropagation();
                stickerEditingPackId = pack.id;
                renderStickerCollectionsUI(options.rootEl);
            };
        }

        card.onclick = () => {
            if (options.mode === 'packs' && isOwner) {
                stickerEditingPackId = pack.id;
                renderStickerCollectionsUI(options.rootEl);
            } else {
                openStickerPackPreview(stickers[0]?.id || null, pack.id);
            }
        };

        return card;
    }

function renderStickerCollectionsUI(rootEl) {
        if (!rootEl) return;
        const myUid = auth.currentUser?.uid;
        if (!myUid) return;

        const prevBody = rootEl.querySelector('.sticker-collections-body');
        const prevScrollTop = prevBody ? prevBody.scrollTop : 0;
        const hadSearchFocus = document.activeElement?.classList?.contains('sticker-explore-search');
        const prevSelectionStart = hadSearchFocus ? document.activeElement.selectionStart : null;

        const tabs = [
            { id: 'library', label: 'My Library' },
            { id: 'packs', label: 'My Packs' },
            { id: 'explore', label: 'Explore' }
        ];

        rootEl.innerHTML = '';

        const tabsBar = document.createElement('div');
        tabsBar.className = 'sticker-collections-tabs';
        tabs.forEach(t => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `sticker-collections-tab ${stickerCollectionsTab === t.id ? 'active' : ''}`;
            btn.textContent = t.label;
            btn.onclick = () => {
                stickerCollectionsTab = t.id;
                if (t.id !== 'packs') stickerEditingPackId = null;
                renderStickerCollectionsUI(rootEl);
            };
            tabsBar.appendChild(btn);
        });
        rootEl.appendChild(tabsBar);

        const body = document.createElement('div');
        body.className = 'sticker-collections-body';
        rootEl.appendChild(body);

        const allPacks = Array.from(window.stickerPacksCache.values());

        if (stickerCollectionsTab === 'library') {
            const libraryPacks = allPacks
                .filter(p => window.myStickerPackIds.has(p.id))
                .sort((a, b) => (b.usageCount - a.usageCount) || (b.createdAt - a.createdAt));

            const toolbar = document.createElement('div');
            toolbar.className = 'sticker-collections-toolbar';
            toolbar.innerHTML = `
                <span style="font-size:13px; opacity:0.7;">${libraryPacks.length} collection${libraryPacks.length === 1 ? '' : 's'} in your library</span>
                <button type="button" class="glass-btn-primary sticker-accent-btn" id="stk-lib-explore-btn" style="padding:7px 14px; font-size:12.5px; width:auto;">Explore Packs</button>
            `;
            body.appendChild(toolbar);
            toolbar.querySelector('#stk-lib-explore-btn').onclick = () => {
                stickerCollectionsTab = 'explore';
                renderStickerCollectionsUI(rootEl);
            };

            if (libraryPacks.length === 0) {
                const empty = document.createElement('div');
                empty.style.cssText = 'text-align:center; padding:32px 16px; opacity:0.72;';
                empty.innerHTML = `<p style="margin:0 0 12px; font-size:14px;">Your sticker library is empty.</p><p style="margin:0; font-size:12.5px; opacity:0.75;">Add packs from Explore, tap any sticker in chat, or create your own collection under My Packs.</p>`;
                body.appendChild(empty);
            } else {
                const list = document.createElement('div');
                list.className = 'sticker-pack-list';
                libraryPacks.forEach(p => list.appendChild(buildPackCardEl(p, myUid, { mode: 'library', rootEl })));
                body.appendChild(list);
            }
        } else if (stickerCollectionsTab === 'packs') {
            const editingCandidate = stickerEditingPackId ? window.stickerPacksCache.get(stickerEditingPackId) : null;
            if (editingCandidate && !isPackCreator(editingCandidate)) {
                stickerEditingPackId = null;
            }
            if (stickerEditingPackId && window.stickerPacksCache.has(stickerEditingPackId)) {
                const pack = window.stickerPacksCache.get(stickerEditingPackId);
                const stickers = getPackStickersList(pack);
                const canEdit = isPackCreator(pack);
                const isFull = stickers.length >= MAX_STICKERS_PER_PACK;

                const isUploadingToThisPack = Boolean(activeStickerUploadProgress && activeStickerUploadProgress.packId === pack.id);
                const shuffleSvg = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="16 3 21 3 21 8"/><line x1="4" y1="20" x2="21" y2="3"/><polyline points="21 16 21 21 16 21"/><line x1="15" y1="15" x2="21" y2="21"/><line x1="4" y1="4" x2="9" y2="9"/></svg>`;
                const leftArrowSvg = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"/></svg>`;
                const rightArrowSvg = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>`;

                const edHeader = document.createElement('div');
                edHeader.className = 'sticker-editor-header';
                edHeader.innerHTML = `
                    <div style="display:flex; align-items:center; gap:10px; min-width:0;">
                        <button type="button" class="glass-btn-secondary" id="stk-ed-back" style="padding:6px 10px; width:auto; font-size:12px;">\u{2039} Back</button>
                        <div style="min-width:0;">
                            <div style="font-weight:700; font-size:15px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${escapeHTML(pack.name)}</div>
                            <small style="opacity:0.68;">${stickers.length} / ${MAX_STICKERS_PER_PACK} stickers</small>
                        </div>
                    </div>
                    <div class="sticker-editor-actions" style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                        ${canEdit ? `<button type="button" class="glass-btn-secondary" id="stk-ed-rename" style="padding:6px 11px; font-size:12px; width:auto;">Rename</button>` : ''}
                        ${canEdit ? `<button type="button" class="glass-btn-secondary" id="stk-ed-shuffle" title="Shuffle Order" style="padding:6px 11px; font-size:12px; width:auto; display:inline-flex; align-items:center; gap:5px;" ${stickers.length <= 1 ? 'disabled' : ''}>${shuffleSvg}<span>Shuffle Order</span></button>` : ''}
                        ${canEdit ? `<button type="button" class="glass-btn-primary sticker-accent-btn" id="stk-ed-add" style="padding:7px 13px; font-size:12px; width:auto;" ${(isFull || isUploadingToThisPack) ? 'disabled' : ''}>${isFull ? `${MAX_STICKERS_PER_PACK}/${MAX_STICKERS_PER_PACK} Full` : (isUploadingToThisPack ? `Uploading ${activeStickerUploadProgress.current} / ${activeStickerUploadProgress.total}...` : '+ Add Stickers')}</button>` : ''}
                        ${canEdit ? `<button type="button" class="glass-btn-secondary" id="stk-ed-delete" style="padding:6px 11px; font-size:12px; width:auto; color:#f87171;">Delete Pack</button>` : ''}
                    </div>
                `;
                body.appendChild(edHeader);

                if (isUploadingToThisPack) {
                    const progPct = activeStickerUploadProgress.total > 0
                        ? Math.min(100, Math.round((activeStickerUploadProgress.current / activeStickerUploadProgress.total) * 100))
                        : 0;
                    const progBanner = document.createElement('div');
                    progBanner.className = 'sticker-upload-progress';
                    progBanner.innerHTML = `
                        <span class="sticker-upload-progress-text">Uploading ${activeStickerUploadProgress.current} / ${activeStickerUploadProgress.total}...</span>
                        <div class="sticker-upload-progress-bar"><div class="sticker-upload-progress-fill" style="width:${progPct}%"></div></div>
                    `;
                    body.appendChild(progBanner);
                }

                edHeader.querySelector('#stk-ed-back').onclick = () => {
                    stickerEditingPackId = null;
                    renderStickerCollectionsUI(rootEl);
                };
                const renameBtn = edHeader.querySelector('#stk-ed-rename');
                if (renameBtn) {
                    renameBtn.onclick = async () => {
                        const nextName = await showConfirm("Rename Collection", "Enter a new name (max 28 chars):", true, pack.name);
                        if (nextName && nextName.trim()) {
                            await renameStickerPack(pack.id, nextName);
                        }
                    };
                }
                const shuffleBtn = edHeader.querySelector('#stk-ed-shuffle');
                if (shuffleBtn) {
                    shuffleBtn.onclick = async () => {
                        shuffleBtn.disabled = true;
                        await shuffleStickerPack(pack.id);
                    };
                }
                const addBtn = edHeader.querySelector('#stk-ed-add');
                if (addBtn) {
                    addBtn.onclick = () => triggerStickerUploadToPackFlow(pack.id);
                }
                const delBtn = edHeader.querySelector('#stk-ed-delete');
                if (delBtn) {
                    delBtn.onclick = async () => {
                        const deleted = await deleteStickerPack(pack.id);
                        if (deleted) {
                            stickerEditingPackId = null;
                            renderStickerCollectionsUI(rootEl);
                        }
                    };
                }

                if (stickers.length === 0) {
                    const empty = document.createElement('div');
                    empty.style.cssText = 'text-align:center; padding:30px 16px; opacity:0.7;';
                    empty.innerHTML = `<p style="margin:0 0 12px; font-size:13.5px;">This collection has 0 stickers.</p><p style="margin:0; font-size:12px; opacity:0.75;">Tap "+ Add Stickers" above to upload PNG, JPG, WEBP, GIF, AVIF, or BMP stickers (up to ${MAX_STICKERS_PER_PACK}).</p>`;
                    body.appendChild(empty);
                } else {
                    const grid = document.createElement('div');
                    grid.className = 'sticker-editor-grid';
                    let draggedStickerId = null;

                    stickers.forEach((s, idx) => {
                        const thumbSrc = s.thumbUrl || window.toDisplayableDriveImageUrl(s.url, 220);
                        const item = document.createElement('div');
                        item.className = 'sticker-editor-item';
                        item.dataset.stickerId = s.id;
                        if (canEdit && stickers.length > 1) {
                            item.draggable = true;
                        }
                        item.innerHTML = `
                            <img class="stk-lazy-img" src="${escapeHTML(thumbSrc)}" alt="Sticker" loading="lazy" decoding="async" referrerpolicy="no-referrer" onload="this.classList.add('is-loaded');this.parentElement&&this.parentElement.classList.add('is-loaded')" onerror="window.handleDriveImgError(this, '${escapeHTML(s.url)}', 220)">
                            ${canEdit ? `<button type="button" class="sticker-editor-remove-btn" title="Remove sticker" aria-label="Remove sticker">${window.getOrionSvg('close', 11)}</button>` : ''}
                            ${(canEdit && stickers.length > 1) ? `
                                <div class="sticker-editor-move-bar">
                                    <button type="button" class="sticker-editor-move-btn" data-dir="-1" title="Move left" aria-label="Move sticker left" ${idx === 0 ? 'disabled' : ''}>${leftArrowSvg}</button>
                                    <button type="button" class="sticker-editor-move-btn" data-dir="1" title="Move right" aria-label="Move sticker right" ${idx === stickers.length - 1 ? 'disabled' : ''}>${rightArrowSvg}</button>
                                </div>
                            ` : ''}
                        `;
                        const remBtn = item.querySelector('.sticker-editor-remove-btn');
                        if (remBtn) {
                            remBtn.onclick = (e) => {
                                e.stopPropagation();
                                removeStickerFromPack(pack.id, s.id);
                            };
                        }
                        item.querySelectorAll('.sticker-editor-move-btn').forEach(mvBtn => {
                            mvBtn.onclick = (e) => {
                                e.stopPropagation();
                                const dir = Number(mvBtn.dataset.dir || 0);
                                const targetIdx = idx + dir;
                                if (targetIdx < 0 || targetIdx >= stickers.length) return;
                                const ids = stickers.map(st => st.id);
                                [ids[idx], ids[targetIdx]] = [ids[targetIdx], ids[idx]];
                                reorderStickerPack(pack.id, ids);
                            };
                        });
                        if (canEdit && stickers.length > 1) {
                            item.addEventListener('dragstart', (e) => {
                                draggedStickerId = s.id;
                                item.classList.add('is-dragging');
                                if (e.dataTransfer) {
                                    e.dataTransfer.effectAllowed = 'move';
                                    e.dataTransfer.setData('text/plain', s.id);
                                }
                            });
                            item.addEventListener('dragend', () => {
                                draggedStickerId = null;
                                grid.querySelectorAll('.sticker-editor-item').forEach(el => el.classList.remove('is-dragging', 'is-drag-over'));
                            });
                            item.addEventListener('dragover', (e) => {
                                if (!draggedStickerId || draggedStickerId === s.id) return;
                                e.preventDefault();
                                if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
                                item.classList.add('is-drag-over');
                            });
                            item.addEventListener('dragleave', () => {
                                item.classList.remove('is-drag-over');
                            });
                            item.addEventListener('drop', (e) => {
                                e.preventDefault();
                                item.classList.remove('is-drag-over');
                                const srcId = draggedStickerId || e.dataTransfer?.getData('text/plain');
                                if (!srcId || srcId === s.id) return;
                                const ids = stickers.map(st => st.id);
                                const fromIdx = ids.indexOf(srcId);
                                const toIdx = ids.indexOf(s.id);
                                if (fromIdx === -1 || toIdx === -1) return;
                                ids.splice(fromIdx, 1);
                                ids.splice(toIdx, 0, srcId);
                                reorderStickerPack(pack.id, ids);
                            });
                        }
                        grid.appendChild(item);
                    });
                    body.appendChild(grid);
                }
            } else {
                stickerEditingPackId = null;
                const myPacks = allPacks
                    .filter(p => isPackCreator(p))
                    .sort((a, b) => b.createdAt - a.createdAt);

                const toolbar = document.createElement('div');
                toolbar.className = 'sticker-collections-toolbar';
                toolbar.innerHTML = `
                    <span style="font-size:13px; opacity:0.7;">${myPacks.length} collection${myPacks.length === 1 ? '' : 's'} created by you</span>
                    <button type="button" class="glass-btn-primary sticker-accent-btn" id="stk-new-collection-btn" style="padding:7px 14px; font-size:12.5px; width:auto;">+ New Collection</button>
                `;
                body.appendChild(toolbar);
                toolbar.querySelector('#stk-new-collection-btn').onclick = () => {
                    const createModal = document.getElementById('create-pack-modal');
                    const input = document.getElementById('new-pack-name-input');
                    if (input) input.value = '';
                    if (createModal) openAnimatedModal(createModal);
                };

                if (myPacks.length === 0) {
                    const empty = document.createElement('div');
                    empty.style.cssText = 'text-align:center; padding:32px 16px; opacity:0.72;';
                    empty.innerHTML = `<p style="margin:0 0 10px; font-size:14px;">You haven't created any sticker collections yet.</p><p style="margin:0; font-size:12.5px; opacity:0.75;">Create a pack and upload up to ${MAX_STICKERS_PER_PACK} custom stickers to share across chats.</p>`;
                    body.appendChild(empty);
                } else {
                    const list = document.createElement('div');
                    list.className = 'sticker-pack-list';
                    myPacks.forEach(p => list.appendChild(buildPackCardEl(p, myUid, { mode: 'packs', rootEl })));
                    body.appendChild(list);
                }
            }
        } else {
            // Explore tab
            const toolbar = document.createElement('div');
            toolbar.className = 'sticker-collections-toolbar';
            toolbar.innerHTML = `
                <input type="search" class="sticker-explore-search" placeholder="Search collections or creators..." value="${escapeHTML(stickerExploreSearchQuery)}" autocomplete="off">
                <div style="display:flex; gap:6px;">
                    <button type="button" class="glass-btn-secondary ${stickerExploreSortMode === 'popular' ? 'sticker-sort-active' : ''}" id="stk-exp-pop" style="padding:6px 11px; font-size:12px; width:auto;">Popular</button>
                    <button type="button" class="glass-btn-secondary ${stickerExploreSortMode === 'newest' ? 'sticker-sort-active' : ''}" id="stk-exp-new" style="padding:6px 11px; font-size:12px; width:auto;">Newest</button>
                </div>
            `;
            body.appendChild(toolbar);

            const searchInput = toolbar.querySelector('.sticker-explore-search');
            if (searchInput) {
                searchInput.oninput = (e) => {
                    stickerExploreSearchQuery = e.target.value;
                    renderStickerCollectionsUI(rootEl);
                };
            }
            toolbar.querySelector('#stk-exp-pop').onclick = () => {
                stickerExploreSortMode = 'popular';
                renderStickerCollectionsUI(rootEl);
            };
            toolbar.querySelector('#stk-exp-new').onclick = () => {
                stickerExploreSortMode = 'newest';
                renderStickerCollectionsUI(rootEl);
            };

            const q = stickerExploreSearchQuery.trim().toLowerCase();
            const explorePacks = allPacks
                .filter(p => {
                    const count = Object.keys(p.stickers || {}).length;
                    if (count === 0 && p.creatorId !== myUid) return false;
                    if (!q) return true;
                    return p.name.toLowerCase().includes(q) || (p.creatorName || '').toLowerCase().includes(q);
                })
                .sort((a, b) => stickerExploreSortMode === 'popular'
                    ? ((b.savedCount + b.usageCount) - (a.savedCount + a.usageCount)) || (b.createdAt - a.createdAt)
                    : (b.createdAt - a.createdAt));

            if (explorePacks.length === 0) {
                const empty = document.createElement('div');
                empty.style.cssText = 'text-align:center; padding:32px 16px; opacity:0.72;';
                empty.innerText = q ? `No collections matching "${stickerExploreSearchQuery}".` : 'No community collections yet — create the first one in My Packs!';
                body.appendChild(empty);
            } else {
                const list = document.createElement('div');
                list.className = 'sticker-pack-list';
                explorePacks.forEach(p => list.appendChild(buildPackCardEl(p, myUid, { mode: 'explore', rootEl })));
                body.appendChild(list);
            }
        }

        if (prevScrollTop > 0) body.scrollTop = prevScrollTop;
        if (hadSearchFocus) {
            const nextSearch = rootEl.querySelector('.sticker-explore-search');
            if (nextSearch) {
                nextSearch.focus();
                if (typeof prevSelectionStart === 'number') {
                    nextSearch.setSelectionRange(prevSelectionStart, prevSelectionStart);
                }
            }
        }
        if (window.twemoji) twemoji.parse(rootEl);
        hydrateLazyStickerImages(rootEl);
    }

window.renderStickerCollectionsUI = renderStickerCollectionsUI;

window.openStickersHub = function(tab = 'library', editPackId = null) {
        if (tab) stickerCollectionsTab = tab;
        stickerEditingPackId = editPackId || null;
        if (typeof closeSidebarDrawer === 'function') closeSidebarDrawer();
        document.body.classList.remove('o2-view-friends');
        document.body.classList.remove('o2-view-customization');
        document.body.classList.add('o2-view-stickers');
        if (typeof window.setO2RailActive === 'function') window.setO2RailActive('stickers');
        const o2Root = document.getElementById('o2-stickers-root');
        if (o2Root) renderStickerCollectionsUI(o2Root);
        window.Orion?.pushMobileNavState?.('o2-view-stickers');
    };

window.openStickerCollectionsModal = function(tab = 'explore', editPackId = null) {
        window.openStickersHub(tab || 'explore', editPackId || null);
    };

if (orionState.activeAdminRequestsOff === undefined) orionState.activeAdminRequestsOff = null;

function detachAdminRequestsListener() {
        if (orionState.activeAdminRequestsOff) {
            orionState.activeAdminRequestsOff();
            orionState.activeAdminRequestsOff = null;
        }
    }

function renderAdminRequests(requestsObj) {
        const requestsList = document.getElementById('admin-requests-list');
        const badgeEl = document.getElementById('admin-requests-badge');
        const entries = requestsObj && typeof requestsObj === 'object'
            ? Object.entries(requestsObj)
                .filter(([, req]) => req && typeof req === 'object')
                .map(([id, req]) => ({ id, ...req }))
                .sort((a, b) => (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0))
            : [];

        if (badgeEl) {
            if (entries.length > 0) {
                badgeEl.textContent = String(entries.length);
                badgeEl.style.display = 'inline-block';
            } else {
                badgeEl.textContent = '0';
                badgeEl.style.display = 'none';
            }
        }

        if (!requestsList) return;
        requestsList.innerHTML = '';

        if (entries.length === 0) {
            requestsList.innerHTML = '<p style="text-align: center; opacity: 0.6; font-size: 13px; margin: 20px 0;">No pending requests.</p>';
            return;
        }

        entries.forEach(req => {
            const displayUsername = String(req.username || 'Unknown').substring(0, 15);
            const formattedTime = req.timestamp ? new Date(req.timestamp).toLocaleString() : 'Unknown time';

            const card = document.createElement('div');
            card.style.cssText = 'background: rgba(255, 255, 255, 0.04); border: 1px solid var(--glass-border); border-radius: 14px; padding: 14px; display: flex; flex-direction: column; gap: 10px;';

            card.innerHTML = `
                <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;">
                    <strong style="font-size: 14px; color: var(--accent);">${escapeHTML(displayUsername)}</strong>
                    <small style="opacity: 0.6; font-size: 11px;">${escapeHTML(formattedTime)}</small>
                </div>
                <div style="font-size: 13px; line-height: 1.5; opacity: 0.9; word-break: break-word;">${escapeHTML(req.note || '')}</div>
                <div style="display: flex; gap: 8px; justify-content: flex-end; flex-wrap: wrap;">
                    <button type="button" class="glass-btn-primary admin-req-msg-btn" style="width: auto; padding: 8px 14px; font-size: 12px; min-height: 36px;">Message</button>
                    <button type="button" class="glass-btn-secondary admin-req-dismiss-btn" style="padding: 8px 14px; font-size: 12px; min-height: 36px;">Dismiss</button>
                </div>
            `;

            const msgBtn = card.querySelector('.admin-req-msg-btn');
            if (msgBtn) {
                msgBtn.onclick = () => {
                    const myUid = auth.currentUser?.uid;
                    if (!myUid || !req.uid) return;
                    if (req.uid === myUid) {
                        showNotification("This request is from your own account.", "info");
                        return;
                    }
                    closeAnimatedModal(document.getElementById('admin-panel-modal'));
                    startChat(myUid, req.uid, displayUsername);
                };
            }

            const dismissBtn = card.querySelector('.admin-req-dismiss-btn');
            if (dismissBtn) {
                dismissBtn.onclick = async () => {
                    dismissBtn.disabled = true;
                    try {
                        await remove(ref(db, 'adminRequests/' + req.id));
                        if (typeof showNotification === 'function') {
                            showNotification("Request dismissed.", "info");
                        }
                    } catch (err) {
                        console.error("[AdminRequests] Dismiss failed:", err);
                        dismissBtn.disabled = false;
                        if (typeof showNotification === 'function') {
                            showNotification("Failed to dismiss request.", "error");
                        }
                    }
                };
            }

            requestsList.appendChild(card);
        });

        if (window.twemoji) twemoji.parse(requestsList);
    }

function setActiveAdminTab(tabId) {
        document.querySelectorAll('.admin-nav-item').forEach(item => {
            item.classList.toggle('active', item.dataset.tab === tabId);
        });
        document.querySelectorAll('.admin-tab-content').forEach(content => {
            content.style.display = content.id === `admin-tab-${tabId}` ? 'block' : 'none';
        });
    }

document.querySelectorAll('.admin-nav-item').forEach(item => {
        item.onclick = () => {
            setActiveAdminTab(item.dataset.tab);
        };
    });

if (orionState.allAdminUsers === undefined) orionState.allAdminUsers = [];

const ADMIN_USER_TIERS = [
        { value: 'Basic', label: 'Basic', color: 'rgba(148, 163, 184, 0.35)' },
        { value: 'Premium', label: 'Premium', color: 'linear-gradient(135deg, #d97706, #f59e0b)' }
    ];

function updateAdminUserStats() {
        const totalEl = document.getElementById('stat-total-users');
        const premEl = document.getElementById('stat-premium-users');
        if (totalEl) totalEl.innerText = String(orionState.allAdminUsers.length);
        if (premEl) {
            const premCount = orionState.allAdminUsers.filter(u => u.type === 'Premium' || u.isAdmin).length;
            premEl.innerText = String(premCount);
        }
    }

function renderAdminPremiumList(users) {
        const adminUsersList = document.getElementById('admin-users-list');
        if (!adminUsersList) return;

        adminUsersList.innerHTML = '';
        if (!users || users.length === 0) {
            adminUsersList.innerHTML = '<p style="text-align: center; opacity: 0.6; font-size: 13px; margin: 20px 0;">No matching users found.</p>';
            return;
        }

        users.forEach(user => {
            const currentTier = user.type === 'Premium' ? 'Premium' : 'Basic';
            const activeIndex = Math.max(0, ADMIN_USER_TIERS.findIndex(t => t.value === currentTier));

            const item = document.createElement('div');
            item.className = 'admin-user-card';

            const adminTag = user.isAdmin ? ` <span class="orion-ui-icon" style="color:#ffd700; margin-left:4px; vertical-align:middle;" title="Admin">${window.getOrionSvg('crown', 13)}</span>` : '';
            const sliderHtml = `
                <div class="tier-slider" data-uid="${escapeHTML(user.uid)}">
                    <div class="tier-slider-thumb" style="width: calc((100% - 6px) / ${ADMIN_USER_TIERS.length}); transform: translateX(${activeIndex * 100}%); background: ${ADMIN_USER_TIERS[activeIndex].color};"></div>
                    ${ADMIN_USER_TIERS.map((t, idx) => `
                        <button type="button" class="tier-slider-btn ${idx === activeIndex ? 'active' : ''}" data-tier="${t.value}" data-index="${idx}">${t.label}</button>
                    `).join('')}
                </div>
            `;

            item.innerHTML = `
                <div class="admin-user-card-top">
                    <strong class="admin-user-card-name">${escapeHTML(user.username)}${adminTag}</strong>
                    <small class="admin-user-card-email">${escapeHTML(user.email || 'No email')}</small>
                </div>
                <div class="admin-user-card-actions">${sliderHtml}</div>
            `;

            const sliderEl = item.querySelector('.tier-slider');
            const thumbEl = item.querySelector('.tier-slider-thumb');
            const btns = item.querySelectorAll('.tier-slider-btn');

            const applySliderVisual = (idx) => {
                if (thumbEl) {
                    thumbEl.style.transform = `translateX(${idx * 100}%)`;
                    thumbEl.style.background = ADMIN_USER_TIERS[idx].color;
                }
                btns.forEach((b, bIdx) => b.classList.toggle('active', bIdx === idx));
            };

            btns.forEach(btn => {
                btn.onclick = async () => {
                    const newType = btn.dataset.tier;
                    const newIdx = Number(btn.dataset.index);
                    const prevTier = user.type === 'Premium' ? 'Premium' : 'Basic';
                    const prevIdx = Math.max(0, ADMIN_USER_TIERS.findIndex(t => t.value === prevTier));
                    if (!newType || newType === prevTier) return;

                    applySliderVisual(newIdx);
                    sliderEl.style.pointerEvents = 'none';
                    const ok = await updateUserType(user.uid, newType);
                    sliderEl.style.pointerEvents = '';

                    if (ok) {
                        user.type = newType;
                        updateAdminUserStats();
                        if (typeof showNotification === 'function') {
                            showNotification(`${user.username} updated to ${newType}.`, "success");
                        }
                    } else {
                        applySliderVisual(prevIdx);
                    }
                };
            });

            adminUsersList.appendChild(item);
        });

        if (window.twemoji) twemoji.parse(adminUsersList);
    }

const adminPremiumSearchInput = document.getElementById('admin-premium-search');

if (adminPremiumSearchInput) {
        adminPremiumSearchInput.addEventListener('input', (e) => {
            const query = e.target.value.trim().toLowerCase();
            const filtered = orionState.allAdminUsers.filter(u => {
                const nameMatch = (u.username || '').toLowerCase().includes(query) || (u.fullUsername || '').toLowerCase().includes(query);
                const emailMatch = (u.email || '').toLowerCase().includes(query);
                return nameMatch || emailMatch;
            });
            renderAdminPremiumList(filtered);
        });
    }

async function openAdminPanelModal() {
        closeAnimatedModal(document.getElementById('profile-modal')); // Close profile modal
        document.getElementById('admin-panel-modal').style.display = 'flex';
        setActiveAdminTab('users');

        if (adminPremiumSearchInput) {
            adminPremiumSearchInput.value = '';
        }

        const isGlobalAdmin = window.currentUserData && (
            window.currentUserData.role === 'admin' ||
            window.currentUserData.isAdmin === true ||
            String(window.currentUserData.isAdmin).toLowerCase() === 'true'
        );
        const adminBetaNavItem = document.getElementById('admin-nav-beta-item');
        const adminBetaTestersNavItem = document.getElementById('admin-nav-beta-testers-item');
        const adminNyBetaCard = document.getElementById('admin-ny2027-beta-card');
        const adminHolidayThemesCard = document.getElementById('admin-holiday-themes-beta-card');
        if (adminBetaNavItem) {
            adminBetaNavItem.style.display = isGlobalAdmin ? 'block' : 'none';
        }
        if (adminBetaTestersNavItem) {
            adminBetaTestersNavItem.style.display = isGlobalAdmin ? 'block' : 'none';
        }
        if (adminNyBetaCard) {
            adminNyBetaCard.style.display = isGlobalAdmin ? 'flex' : 'none';
        }
        if (adminHolidayThemesCard) {
            adminHolidayThemesCard.style.display = isGlobalAdmin ? 'flex' : 'none';
        }
        if (isGlobalAdmin && typeof window.bindNewYear2027AdminButtons === 'function') {
            window.bindNewYear2027AdminButtons();
        }
        if (isGlobalAdmin && typeof window.renderAdminHolidayThemesBeta === 'function') {
            window.renderAdminHolidayThemesBeta();
        }
        if (isGlobalAdmin) {
            detachAdminRequestsListener();
            const requestsList = document.getElementById('admin-requests-list');
            if (requestsList) {
                requestsList.innerHTML = '<p style="text-align: center; opacity: 0.7; font-size: 13px;">Loading requests...</p>';
            }
            orionState.activeAdminRequestsOff = onValue(ref(db, 'adminRequests'), (snap) => {
                renderAdminRequests(snap.val());
            }, (err) => {
                console.error("[AdminRequests] Listener error:", err);
                if (requestsList) {
                    requestsList.innerHTML = '<p style="text-align: center; color: #ff6b6b; font-size: 13px;">Failed to load requests.</p>';
                }
            });
        }

        const adminUsersList = document.getElementById('admin-users-list');
        adminUsersList.innerHTML = '<p style="text-align: center; opacity: 0.7;">Loading users...</p>';

        const usersSnap = await get(ref(db, 'users'));
        const usersData = usersSnap.val();

        if (!usersData) {
            orionState.allAdminUsers = [];
            updateAdminUserStats();
            adminUsersList.innerHTML = '<p style="text-align: center; opacity: 0.7;">No users found.</p>';
            return;
        }

        orionState.allAdminUsers = Object.entries(usersData).map(([uid, rawUser]) => {
            const u = rawUser || {};
            const fullUsername = String(u.displayName || u.username || u.name || (u.email ? u.email.split('@')[0] : 'User'));
            const isAdmin = u.role === 'admin' || u.isAdmin === true || String(u.isAdmin).toLowerCase() === 'true';
            return {
                uid,
                username: fullUsername.substring(0, 15),
                fullUsername,
                email: u.email || '',
                type: u.type === 'Premium' ? 'Premium' : 'Basic',
                isAdmin
            };
        }).sort((a, b) => a.username.localeCompare(b.username));

        updateAdminUserStats();
        renderAdminPremiumList(orionState.allAdminUsers);
        if (isGlobalAdmin) {
            renderBetaTestersManager(document.getElementById('admin-beta-testers-container'), {
                users: orionState.allAdminUsers
            });
        }
    }

async function updateUserType(targetUid, newType) {
        try {
            await update(ref(db, `users/${targetUid}`), {
                type: newType
            });
            return true;
        } catch (err) {
            console.error("Error updating user type:", err);
            showNotification("Failed to update user type", "error");
            return false;
        }
    }

async function sendGroupInviteToFriendDM(friendUid, friendName, inviteCode, groupName) {
    const myUid = auth.currentUser?.uid;
    if (!myUid || !friendUid || !inviteCode) return false;

    const dmChatId = myUid < friendUid ? `${myUid}_${friendUid}` : `${friendUid}_${myUid}`;
    const inviteUrl = `${window.getOrionPublicOrigin()}/?invite=${encodeURIComponent(inviteCode)}`;
    const myName = document.getElementById('current-user-name')?.innerText?.trim() || auth.currentUser?.displayName || 'User';
    const localTimestamp = typeof window.getServerTime === 'function' ? window.getServerTime() : Date.now();

    const existingChatSnap = await get(ref(db, `chats/${dmChatId}`));
    const dmSetupUpdates = {};
    if (!existingChatSnap.exists()) {
        dmSetupUpdates[`/chats/${dmChatId}/title`] = friendName || 'Chat';
    }
    dmSetupUpdates[`/user_chats/${myUid}/${dmChatId}`] = true;
    dmSetupUpdates[`/user_chats/${friendUid}/${dmChatId}`] = true;
    dmSetupUpdates[`/members/${dmChatId}/${myUid}`] = true;
    dmSetupUpdates[`/members/${dmChatId}/${friendUid}`] = true;
    await update(ref(db), dmSetupUpdates);

    const msgRef = push(ref(db, `messages/${dmChatId}`));
    const payload = {
        sender_id: myUid,
        sender_name: myName,
        text: inviteUrl,
        createdAt: serverTimestamp(),
        timestamp: localTimestamp
    };
    await set(msgRef, payload);

    const lastMsg = `Group invite: ${groupName || 'Group'}`;
    await update(ref(db), {
        [`/chats/${dmChatId}/last_message`]: lastMsg,
        [`/chats/${dmChatId}/timestamp`]: serverTimestamp(),
        [`/unread/${friendUid}/${dmChatId}`]: true
    });

    get(ref(db, `users/${friendUid}/fcmToken`)).then(snap => {
        const token = snap.val();
        if (token) {
            sendPushNotification(token, myName, lastMsg, { chatId: dmChatId, recipientUid: friendUid, isDm: true });
        }
    }).catch(() => {});

    return true;
}

async function openGroupInviteModal(chatId, chatData = null) {
    const modal = document.getElementById('group-invite-modal');
    if (!modal) return;

    const myUid = auth.currentUser?.uid;
    if (!myUid) return;

    let resolvedChatData = chatData;
    if (!resolvedChatData && chatId) {
        const snap = await get(ref(db, `chats/${chatId}`));
        resolvedChatData = snap.val() || {};
    }

    const groupId = resolvedChatData?.groupId || null;
    const inviteCode = groupId || chatId;
    let groupData = null;
    if (groupId) {
        syncGroupMemberCount(groupId).catch(() => {});
        try {
            const gSnap = await get(ref(db, `groups/${groupId}`));
            groupData = gSnap.val() || null;
        } catch (_) {}
    }

    const groupName = groupData?.name || resolvedChatData?.groupTitle || resolvedChatData?.title || 'Group';
    const inviteUrl = generateInviteLink(chatId, groupId);

    const titleEl = document.getElementById('group-invite-modal-title');
    if (titleEl) titleEl.textContent = `Invite to ${groupName}`;

    const linkInput = document.getElementById('group-invite-link-input');
    if (linkInput) linkInput.value = inviteUrl;

    const copyBtn = document.getElementById('group-invite-copy-btn');
    if (copyBtn) {
        copyBtn.onclick = async () => {
            const copied = await copyTextToClipboard(inviteUrl);
            if (copied) {
                showNotification("Link copied!", "success");
                const labelSpan = copyBtn.querySelector('span:last-child');
                if (labelSpan) {
                    const prevText = labelSpan.textContent;
                    labelSpan.textContent = 'Copied!';
                    setTimeout(() => { labelSpan.textContent = prevText; }, 1600);
                }
            } else {
                if (linkInput) {
                    linkInput.focus();
                    linkInput.select();
                }
                showNotification(inviteUrl, "info");
            }
        };
    }

    const qrBtn = document.getElementById('group-invite-qr-btn');
    if (qrBtn) {
        qrBtn.onclick = (e) => {
            e.stopPropagation();
            const safeSlug = String(groupName || 'group').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'group';
            if (typeof window.openOrionQrModal === 'function') {
                window.openOrionQrModal({
                    heading: 'Group Invite QR',
                    title: groupName,
                    subtitle: 'Scan with phone camera to join this group',
                    value: inviteUrl,
                    copyText: inviteUrl,
                    copyLabel: 'Copy Link',
                    downloadFilename: `orion-invite-${safeSlug}.png`,
                    avatarPic: groupData?.profilePic || resolvedChatData?.profilePic || '',
                    avatarIcon: 'users'
                });
            }
        };
    }

    const nativeShareBtn = document.getElementById('group-invite-native-share-btn');
    if (nativeShareBtn) {
        if (typeof navigator.share === 'function') {
            nativeShareBtn.style.display = 'inline-flex';
            nativeShareBtn.onclick = async () => {
                try {
                    await navigator.share({
                        title: `Join ${groupName} on Orion Chat`,
                        text: `Join ${groupName} on Orion Chat:`,
                        url: inviteUrl
                    });
                } catch (err) {
                    if (err?.name !== 'AbortError') {
                        const copied = await copyTextToClipboard(inviteUrl);
                        if (copied) showNotification("Link copied!", "success");
                    }
                }
            };
        } else {
            nativeShareBtn.style.display = 'none';
            nativeShareBtn.onclick = null;
        }
    }

    const dropdownTrigger = document.getElementById('invite-friend-dropdown-trigger');
    const dropdownLabel = document.getElementById('invite-friend-dropdown-label');
    const dropdownMenu = document.getElementById('invite-friend-dropdown-menu');
    const dropdownList = document.getElementById('invite-friend-dropdown-list');
    const searchInput = document.getElementById('invite-friend-search-input');

    const closeDropdown = () => {
        if (dropdownMenu) dropdownMenu.style.display = 'none';
        if (dropdownTrigger) dropdownTrigger.setAttribute('aria-expanded', 'false');
    };

    if (dropdownLabel) dropdownLabel.textContent = 'Choose a friend to invite...';
    if (searchInput) searchInput.value = '';
    closeDropdown();

    if (dropdownTrigger && dropdownMenu) {
        const listTarget = dropdownList || dropdownMenu;
        dropdownTrigger.onclick = (e) => {
            e.stopPropagation();
            const isOpen = dropdownMenu.style.display === 'flex';
            if (isOpen) {
                closeDropdown();
            } else {
                dropdownMenu.style.display = 'flex';
                dropdownTrigger.setAttribute('aria-expanded', 'true');
                setTimeout(() => searchInput?.focus(), 30);
            }
        };

        if (searchInput) {
            searchInput.onclick = (e) => e.stopPropagation();
        }

        listTarget.innerHTML = '<div class="invite-friend-empty">Loading friends...</div>';
        openAnimatedModal(modal);

        try {
            const [friendsSnap, chatMembersSnap] = await Promise.all([
                get(ref(db, `friends/${myUid}`)),
                get(ref(db, `members/${chatId}`))
            ]);
            const friendsObj = friendsSnap.val() || {};
            const existingMembers = {
                ...(chatMembersSnap.val() || {}),
                ...(groupData?.members || {})
            };

            const friendUids = Object.keys(friendsObj);
            if (friendUids.length === 0) {
                listTarget.innerHTML = '<div class="invite-friend-empty">No added friends yet.</div>';
                return;
            }

            const friendRows = await Promise.all(friendUids.map(async (fUid) => {
                const uSnap = await get(ref(db, `users/${fUid}`));
                const uData = uSnap.val();
                if (!uData) return null;
                return {
                    uid: fUid,
                    name: getDisplayName(uData),
                    pic: uData.profilePic ? window.toDisplayableDriveImageUrl(uData.profilePic) : '',
                    isMember: Boolean(existingMembers[fUid])
                };
            }));

            const validFriends = friendRows.filter(Boolean).sort((a, b) => {
                if (a.isMember !== b.isMember) return a.isMember ? 1 : -1;
                return a.name.localeCompare(b.name);
            });

            if (validFriends.length === 0) {
                listTarget.innerHTML = '<div class="invite-friend-empty">No added friends yet.</div>';
                return;
            }

            const renderFilteredInviteFriends = (rawQuery = '') => {
                const q = String(rawQuery || '').trim().toLowerCase();
                const filtered = q
                    ? validFriends.filter((f) => String(f.name || '').toLowerCase().includes(q))
                    : validFriends;

                listTarget.innerHTML = '';
                if (filtered.length === 0) {
                    listTarget.innerHTML = '<div class="invite-friend-empty">No matching friends</div>';
                    return;
                }

                filtered.forEach(friend => {
                    const opt = document.createElement('button');
                    opt.type = 'button';
                    opt.className = 'invite-friend-option' + (friend.isMember ? ' is-member' : '');
                    opt.setAttribute('role', 'option');
                    if (friend.isMember) opt.disabled = true;

                    const avatarMarkup = friend.pic
                        ? `<img src="${escapeHTML(friend.pic)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)">`
                        : window.getOrionSvg('user', 14);

                    opt.innerHTML = `
                        <span class="invite-friend-option-avatar">${avatarMarkup}</span>
                        <span class="invite-friend-option-name">${escapeHTML(friend.name)}</span>
                        ${friend.isMember ? '<span class="invite-friend-option-badge">Already in group</span>' : '<span class="invite-friend-option-badge">Send invite</span>'}
                    `;

                    if (!friend.isMember) {
                        opt.onclick = async (e) => {
                            e.stopPropagation();
                            opt.disabled = true;
                            const badge = opt.querySelector('.invite-friend-option-badge');
                            if (badge) badge.textContent = 'Sending...';
                            try {
                                await sendGroupInviteToFriendDM(friend.uid, friend.name, inviteCode, groupName);
                                if (badge) {
                                    badge.textContent = 'Sent';
                                    badge.classList.add('is-sent');
                                }
                                if (dropdownLabel) dropdownLabel.textContent = `Invite sent to ${friend.name}`;
                                closeDropdown();
                                showNotification(`Invite sent to ${friend.name}`, "success");
                            } catch (err) {
                                console.error('[GroupInvite] Failed to send DM invite:', err);
                                opt.disabled = false;
                                if (badge) badge.textContent = 'Send invite';
                                showNotification("Failed to send invite.", "error");
                            }
                        };
                    }

                    listTarget.appendChild(opt);
                });
                twemoji.parse(listTarget);
            };

            if (searchInput) {
                searchInput.oninput = () => renderFilteredInviteFriends(searchInput.value);
            }
            renderFilteredInviteFriends('');
        } catch (err) {
            console.error('[GroupInvite] Error loading friends:', err);
            listTarget.innerHTML = '<div class="invite-friend-empty">Could not load friends.</div>';
        }
    } else {
        openAnimatedModal(modal);
    }
}

const closeGroupInviteModalBtn = document.getElementById('close-group-invite-modal');

if (closeGroupInviteModalBtn) {
    closeGroupInviteModalBtn.onclick = () => closeAnimatedModal(document.getElementById('group-invite-modal'));
}

const groupInviteModalEl = document.getElementById('group-invite-modal');

if (groupInviteModalEl) {
    groupInviteModalEl.addEventListener('click', (e) => {
        if (!e.target.closest('#invite-friend-dropdown')) {
            const menu = document.getElementById('invite-friend-dropdown-menu');
            const trigger = document.getElementById('invite-friend-dropdown-trigger');
            if (menu) menu.style.display = 'none';
            if (trigger) trigger.setAttribute('aria-expanded', 'false');
        }
    });
}

window.openGroupInviteModal = openGroupInviteModal;

async function openGroupInfoModal(chatId, chatData) {
    const modal = document.getElementById('group-info-modal');
    if (!modal) return;

    const avatarEl = document.getElementById('group-info-avatar');
    const titleEl = document.getElementById('group-info-title');
    const descEl = document.getElementById('group-info-description');
    const statsEl = document.getElementById('group-info-stats');
    const editBtn = document.getElementById('group-info-edit-btn');
    const inviteBtn = document.getElementById('group-info-invite-btn');
    const scrollBodyEl = modal.querySelector('.group-info-scroll-body');
    if (scrollBodyEl) scrollBodyEl.scrollTop = 0;

    const isDmMenu = Boolean(chatData?.isDmMenu || (!chatData?.isGroup && !chatData?.isChannel));
    const myUid = auth.currentUser?.uid;

    const searchGroupBtn = document.getElementById('group-info-search-btn');
    if (searchGroupBtn) {
        searchGroupBtn.style.display = 'flex';
        searchGroupBtn.onclick = () => {
            closeAnimatedModal(modal, () => {
                if (typeof window.openInChatSearch === 'function') {
                    window.openInChatSearch();
                }
            });
        };
    }

    const mediaGroupBtn = document.getElementById('group-info-media-btn');
    if (mediaGroupBtn) {
        mediaGroupBtn.style.display = 'flex';
    }

    const pinsGroupBtn = document.getElementById('group-info-pins-btn');
    if (pinsGroupBtn) {
        const pinCount = Array.isArray(orionState.activePinnedList) ? orionState.activePinnedList.length : 0;
        const pinsBadge = document.getElementById('group-info-pins-badge');
        if (pinsBadge) {
            pinsBadge.textContent = String(pinCount);
            pinsBadge.style.display = pinCount > 0 ? 'inline-flex' : 'none';
        }
        pinsGroupBtn.style.display = isSavedMessagesChatId(chatId) ? 'none' : 'flex';
        pinsGroupBtn.onclick = () => {
            closeAnimatedModal(modal, () => {
                const anchor = document.getElementById('chat-header-menu-btn');
                if (typeof window.openPinnedMessagesPopover === 'function') {
                    window.openPinnedMessagesPopover(anchor);
                }
            });
        };
    }

    const quotesGroupBtn = document.getElementById('group-info-quotes-btn');
    if (quotesGroupBtn) {
        quotesGroupBtn.style.display = isSavedMessagesChatId(chatId) ? 'none' : 'flex';
        quotesGroupBtn.onclick = () => {
            closeAnimatedModal(modal, () => {
                if (typeof window.openChatMediaDrawer === 'function') {
                    window.openChatMediaDrawer('quotes');
                }
            });
        };
    }

    const retentionPillEl = document.getElementById('group-info-retention-pill');
    if (retentionPillEl) {
        retentionPillEl.style.display = isSavedMessagesChatId(chatId) ? 'none' : 'inline-flex';
    }

    const notifGroupBtn = document.getElementById('group-info-notif-btn');
    if (notifGroupBtn) {
        notifGroupBtn.style.display = isSavedMessagesChatId(chatId) ? 'none' : 'flex';
        if (typeof window.syncChatHeaderNotifButton === 'function') {
            window.syncChatHeaderNotifButton(chatId);
        }
        notifGroupBtn.onclick = (e) => {
            e.stopPropagation();
            if (typeof window.openChatNotifMenu === 'function') {
                window.openChatNotifMenu(chatId, notifGroupBtn);
            }
        };
    }

    const navGroupEl = document.getElementById('group-info-nav-group');
    const primaryRowEl = modal.querySelector('.group-info-primary-row');

    if (isDmMenu) {
        if (editBtn) editBtn.style.display = 'none';
        if (inviteBtn) inviteBtn.style.display = 'none';
        if (primaryRowEl) primaryRowEl.style.display = 'none';
        const lbGroupBtn = document.getElementById('group-info-leaderboard-btn');
        if (lbGroupBtn) lbGroupBtn.style.display = 'none';
        if (navGroupEl) navGroupEl.style.display = isSavedMessagesChatId(chatId) ? 'none' : 'flex';
        if (navGroupEl) {
        const rolesBtnDm = document.getElementById('group-info-roles-btn');
        const bansBtnDm = document.getElementById('group-info-bans-btn');
        if (rolesBtnDm) rolesBtnDm.style.display = 'none';
        if (bansBtnDm) bansBtnDm.style.display = 'none';
    }

    const betaTestersDrawerSec = document.getElementById('group-info-beta-testers-section');
        const betaTestersDrawerCont = document.getElementById('group-info-beta-testers-container');
        if (betaTestersDrawerCont) cleanupBetaTestersManager(betaTestersDrawerCont);
        if (betaTestersDrawerSec) betaTestersDrawerSec.style.display = 'none';
        document.getElementById('group-info-beta-pill')?.remove();

        const headerTitle = document.getElementById('chat-title-text')?.innerText || chatData.title || 'Direct Message';
        titleEl.innerText = headerTitle;
        descEl.style.display = 'none';
        if (statsEl) statsEl.innerText = 'Direct Message';

        try {
            const membersSnap = await get(ref(db, `members/${chatId}`));
            const members = membersSnap.val() || {};
            const partnerUid = Object.keys(members).find(uid => uid !== myUid);
            if (partnerUid) {
                const uSnap = await get(ref(db, `users/${partnerUid}`));
                const uData = uSnap.val() || {};
                const partnerName = getDisplayName(uData) || headerTitle;
                titleEl.innerText = partnerName;
                const partnerPic = uData.profilePic ? window.toDisplayableDriveImageUrl(uData.profilePic) : '';
                if (partnerPic) {
                    avatarEl.innerHTML = `<img src="${escapeHTML(partnerPic)}" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)" style="width: 100%; height: 100%; border-radius: inherit; object-fit: cover;" loading="lazy">`;
                } else {
                    avatarEl.innerHTML = window.getOrionSvg('user', 32);
                }
                avatarEl.style.cursor = 'pointer';
                avatarEl.onclick = () => {
                    closeAnimatedModal(modal, () => {
                        showUserProfile(partnerUid, chatId);
                    });
                };
                if (statsEl) {
                    statsEl.innerText = uData.status === 'online' ? 'Online \u2022 Direct Message' : 'Direct Message';
                }
            }
        } catch (_) {}

        openAnimatedModal(modal);
        return;
    }

    avatarEl.style.cursor = '';
    avatarEl.onclick = null;

    titleEl.innerText = chatData.groupTitle || chatData.title || 'Group';
    let infoBetaPill = document.getElementById('group-info-beta-pill');
    if (isBetaChatOrGroup(chatId, chatData)) {
        if (!infoBetaPill && titleEl) {
            infoBetaPill = document.createElement('span');
            infoBetaPill.id = 'group-info-beta-pill';
            infoBetaPill.className = 'orion-beta-pill';
            infoBetaPill.style.marginLeft = '8px';
            infoBetaPill.style.verticalAlign = 'middle';
            infoBetaPill.textContent = 'BETA';
            titleEl.appendChild(infoBetaPill);
        }
    } else if (infoBetaPill) {
        infoBetaPill.remove();
    }
    if (navGroupEl) {
        const gInfoId = chatData.groupId || chatId;
        let rolesNavRow = document.getElementById('group-info-roles-btn');
        if (!rolesNavRow) {
            rolesNavRow = document.createElement('button');
            rolesNavRow.type = 'button';
            rolesNavRow.id = 'group-info-roles-btn';
            rolesNavRow.className = 'group-info-nav-row';
            rolesNavRow.innerHTML = `<span class="group-info-nav-left"><span class="orion-ui-icon">🛡️</span><span>Roles & Permissions</span></span><span class="group-info-nav-chevron">›</span>`;
            navGroupEl.appendChild(rolesNavRow);
        }
        rolesNavRow.style.display = 'flex';
        rolesNavRow.onclick = () => {
            closeAnimatedModal(modal, () => {
                if (typeof window.Orion?.openGroupRolesModal === 'function') {
                    window.Orion.openGroupRolesModal(gInfoId, 'roles');
                }
            });
        };

        let bansNavRow = document.getElementById('group-info-bans-btn');
        if (!bansNavRow) {
            bansNavRow = document.createElement('button');
            bansNavRow.type = 'button';
            bansNavRow.id = 'group-info-bans-btn';
            bansNavRow.className = 'group-info-nav-row';
            bansNavRow.innerHTML = `<span class="group-info-nav-left"><span class="orion-ui-icon">🚫</span><span>Bans & Moderation</span></span><span class="group-info-nav-chevron">›</span>`;
            navGroupEl.appendChild(bansNavRow);
        }
        bansNavRow.style.display = 'flex';
        bansNavRow.onclick = () => {
            closeAnimatedModal(modal, () => {
                if (typeof window.Orion?.openGroupRolesModal === 'function') {
                    window.Orion.openGroupRolesModal(gInfoId, 'bans');
                }
            });
        };
    }

    const betaTestersDrawerSec = document.getElementById('group-info-beta-testers-section');
    const betaTestersDrawerCont = document.getElementById('group-info-beta-testers-container');
    if (betaTestersDrawerSec && betaTestersDrawerCont) {
        if (isBetaChatOrGroup(chatId, chatData) && Boolean(window.isGlobalAdmin?.())) {
            betaTestersDrawerSec.style.display = 'block';
            renderBetaTestersManager(betaTestersDrawerCont, { compact: true });
        } else {
            cleanupBetaTestersManager(betaTestersDrawerCont);
            betaTestersDrawerSec.style.display = 'none';
        }
    }
    descEl.innerText = chatData.description || 'No description provided.';
    descEl.style.display = chatData.description ? 'block' : 'none';

    const groupPic = chatData.profilePic || (chatData.groupId ? groupProfilePics.get(chatData.groupId) : null);
    if (groupPic) {
        const safeGInfoPic = window.toDisplayableDriveImageUrl(groupPic);
        avatarEl.innerHTML = `<img src="${escapeHTML(safeGInfoPic)}" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)" style="width: 100%; height: 100%; border-radius: inherit; object-fit: cover;" loading="lazy">`;
    } else {
        avatarEl.innerHTML = chatData.isChannel ? window.getOrionSvg('megaphone', 32) : window.getOrionSvg('users', 32);
    }

    const isCreator = myUid && myUid === chatData.creatorId;
    const myRole = orionState.currentChatMemberData?.[myUid]?.role || window.currentActiveGroupData?.roles?.[myUid];
    const isAdmin = isCreator || myRole === 'admin' || Boolean(window.isGlobalAdmin?.());
    const isModOrAdmin = isAdmin || myRole === 'mod' || myRole === 'moderator' || Boolean(window.isGlobalModOrAdmin?.());

    if (editBtn) {
        editBtn.style.display = isModOrAdmin ? 'inline-flex' : 'none';
        editBtn.onclick = () => {
            closeAnimatedModal(modal, () => {
                openEditGroupModal(chatId, chatData.groupTitle || chatData.title, chatData.description, chatData.creatorId);
            });
        };
    }

    const groupId = chatData.groupId || chatId;
    const lbGroupBtn = document.getElementById('group-info-leaderboard-btn');
    if (lbGroupBtn) {
        lbGroupBtn.style.display = (isSavedMessagesChatId(chatId) || chatData.isChannel) ? 'none' : 'flex';
        lbGroupBtn.onclick = () => {
            closeAnimatedModal(modal, () => {
                if (typeof window.openOrionLeaderboardModal === 'function') {
                    window.openOrionLeaderboardModal('all', { chatId, scope: 'group' });
                }
            });
        };
    }
    if (inviteBtn) {
        const showInvite = !(chatData.isChannel && !isAdmin);
        inviteBtn.style.display = showInvite ? 'inline-flex' : 'none';
        inviteBtn.onclick = () => {
            closeAnimatedModal(modal, () => {
                openGroupInviteModal(chatId, chatData);
            });
        };
        if (primaryRowEl) {
            primaryRowEl.style.display = (showInvite || isModOrAdmin) ? 'flex' : 'none';
        }
    } else if (primaryRowEl) {
        primaryRowEl.style.display = isModOrAdmin ? 'flex' : 'none';
    }
    if (navGroupEl) {
        navGroupEl.style.display = isSavedMessagesChatId(chatId) ? 'none' : 'flex';
    }

    try {
        const [membersSnap, groupSnap] = await Promise.all([
            get(ref(db, `members/${chatId}`)),
            get(ref(db, `groups/${groupId}`))
        ]);
        const membersMap = membersSnap.val() || {};
        const groupData = groupSnap.val() || {};
        const uidSet = new Set(Object.keys(membersMap));
        if (groupData.members && typeof groupData.members === 'object') {
            Object.keys(groupData.members).forEach((uid) => {
                if (groupData.members[uid]) uidSet.add(uid);
            });
        }
        const memberUids = Array.from(uidSet);
        if (statsEl) statsEl.innerText = `${memberUids.length} member${memberUids.length !== 1 ? 's' : ''} \u2022 ${chatData.isChannel ? 'Broadcast Channel' : 'Group Chat'}`;

        const resolvedMyRole = membersMap[myUid]?.role || orionState.currentChatMemberData?.[myUid]?.role || groupData.roles?.[myUid] || groupData.members?.[myUid]?.role || 'member';
        const resolvedIsAdmin = isCreator || resolvedMyRole === 'admin' || window.isGlobalAdmin();
        if (resolvedIsAdmin && myUid) {
            update(ref(db, `groups/${groupId}/roles`), {
                [myUid]: 'admin'
            }).catch(() => {});
        }
    } catch (err) {
        console.error("Error loading group info stats:", err);
    }

    openAnimatedModal(modal);
}

async function handleChatHeaderClick(openMenuSheet = false) {
    if (!orionState.currentChatId || isSavedMessagesChatId(orionState.currentChatId)) return;
    try {
        const chatSnap = await get(ref(db, `chats/${orionState.currentChatId}`));
        const chatData = chatSnap.val();
        if (!chatData) return;

        if (chatData.isGroup || chatData.isChannel) {
            openGroupInfoModal(orionState.currentChatId, chatData);
        } else if (openMenuSheet) {
            openGroupInfoModal(orionState.currentChatId, { ...chatData, isDmMenu: true });
        } else {
            // Direct message title/avatar tap: find partner UID and open their profile view
            const membersSnap = await get(ref(db, `members/${orionState.currentChatId}`));
            const members = membersSnap.val() || {};
            const partnerUid = Object.keys(members).find(uid => uid !== auth.currentUser?.uid);
            if (partnerUid) {
                showUserProfile(partnerUid, orionState.currentChatId);
            }
        }
    } catch (e) {
        console.error("Error opening chat details:", e);
    }
}

const headerInfoEl = document.getElementById('chat-header-info');

if (headerInfoEl) headerInfoEl.onclick = () => {
    if (orionState.currentChatId && !isSavedMessagesChatId(orionState.currentChatId) && typeof window.openOrionChannelDetails === 'function') {
        window.openOrionChannelDetails('overview');
    } else {
        handleChatHeaderClick(false);
    }
};

const headerMenuBtnEl = document.getElementById('chat-header-menu-btn');

if (headerMenuBtnEl) headerMenuBtnEl.onclick = () => {
    if (orionState.currentChatId && !isSavedMessagesChatId(orionState.currentChatId) && typeof window.openOrionChannelDetails === 'function') {
        window.openOrionChannelDetails('overview');
    } else {
        handleChatHeaderClick(true);
    }
};

const closeGroupInfoModalBtn = document.getElementById('close-group-info-modal');

if (closeGroupInfoModalBtn) closeGroupInfoModalBtn.onclick = () => {
    cleanupBetaTestersManager(document.getElementById('group-info-beta-testers-container'));
    closeAnimatedModal(document.getElementById('group-info-modal'));
};

const closeGroupInfoBtn = document.getElementById('close-group-info-btn');

if (closeGroupInfoBtn) closeGroupInfoBtn.onclick = () => {
    cleanupBetaTestersManager(document.getElementById('group-info-beta-testers-container'));
    closeAnimatedModal(document.getElementById('group-info-modal'));
};

const groupInfoMediaBtn = document.getElementById('group-info-media-btn');

if (groupInfoMediaBtn) {
    groupInfoMediaBtn.onclick = () => {
        closeAnimatedModal(document.getElementById('group-info-modal'));
        if (typeof window.openChatMediaDrawer === 'function') {
            window.openChatMediaDrawer('media');
        }
    };
}

window.openGroupInfoModal = openGroupInfoModal;
window.showUserProfile = showUserProfile;
window.openChat = openChat;

Orion.onBetaStatusChange?.(async (allowed) => {
    const uid = auth?.currentUser?.uid;
    if (!uid) return;
    if (allowed) {
        await ensureBetaTestsGroup(uid);
        try {
            const [mainSnap, subSnap] = await Promise.all([
                get(ref(db, `chats/${BETA_TESTS_GROUP_ID}`)),
                get(query(ref(db, 'chats'), orderByChild('groupId'), equalTo(BETA_TESTS_GROUP_ID)))
            ]);
            if (mainSnap.exists() && mainSnap.val()) {
                const cData = mainSnap.val();
                const existing = allChatsStore.get(BETA_TESTS_GROUP_ID) || {};
                allChatsStore.set(BETA_TESTS_GROUP_ID, { ...existing, id: BETA_TESTS_GROUP_ID, ...cData });
            }
            subSnap.forEach((cSnap) => {
                if (cSnap.key && cSnap.val()) {
                    const existing = allChatsStore.get(cSnap.key) || {};
                    allChatsStore.set(cSnap.key, { ...existing, id: cSnap.key, ...cSnap.val() });
                }
            });
        } catch (_) {}
        allChatsStore.forEach((cData, cid) => {
            if (isBetaChatOrGroup(cid, cData)) {
                renderChatLink(cid, cData, uid).catch(() => {});
            }
        });
        updateCategoryBadges(Array.from(allChatsStore.values()));
    } else {
        Array.from(allChatsStore.entries()).forEach(([cid, cData]) => {
            if (isBetaChatOrGroup(cid, cData)) {
                document.getElementById(`link-${cid}`)?.remove();
            }
        });
        document.getElementById(`link-${BETA_TESTS_GROUP_ID}`)?.remove();
        document.getElementById(`group-container-${BETA_TESTS_GROUP_ID}`)?.remove();
        if (orionState.currentChatId && isBetaChatOrGroup(orionState.currentChatId, orionState.currentChatData)) {
            orionState.currentChatId = null;
    syncActiveSidebarGroupHighlight(null);
    syncAndroidApkDownloadUi();
            orionState.currentChatData = null;
            document.body.classList.remove('chat-open'); window.Orion?.minimizedGame?.syncHost?.();
            const cont = document.getElementById('messages-container');
            if (cont) cont.innerHTML = '';
            showNotification('Beta Tests access was removed.', 'info');
        }
    }
});

window.handleChatHeaderClick = handleChatHeaderClick;

function openEditGroupModal(chatId, currentName, currentDescription, groupCreatorId) {
    const modal = document.getElementById('edit-group-modal');
    modal.removeAttribute('data-newPic');
    delete modal.dataset.newPic;
    document.getElementById('edit-group-name').value = currentName || '';
    document.getElementById('edit-group-description').value = currentDescription || '';
    const chGroupEl = document.getElementById('edit-channel-name-group');
    const chInputEl = document.getElementById('edit-channel-name');
    if (chGroupEl) chGroupEl.style.display = 'none';
    if (chInputEl) chInputEl.value = '';

    modal.dataset.chatId = chatId;
    modal.dataset.creatorId = groupCreatorId || '';
    modal.style.display = 'flex';
    const isCreatorOrGlobalAdmin = Boolean(auth.currentUser?.uid === groupCreatorId || window.isGlobalAdmin?.());
    document.getElementById('delete-group-area').style.display = isCreatorOrGlobalAdmin ? 'block' : 'none';
    
    // Populate group name, current text channel name, visibility, and avatar
    get(ref(db, `chats/${chatId}`)).then(snap => {
        const data = snap.val() || {};
        if (data.groupTitle) {
            document.getElementById('edit-group-name').value = data.groupTitle;
        }
        if (data.isGroup && data.groupId && !data.isChannel) {
            if (chGroupEl) chGroupEl.style.display = 'block';
            if (chInputEl) chInputEl.value = resolveTextChannelName(chatId, data);
        } else if (chGroupEl) {
            chGroupEl.style.display = 'none';
        }
        window.setChatVisibility(!!data.isPublic);
        const existingPic = window.toDisplayableDriveImageUrl(data.profilePic || (data.groupId ? groupProfilePics.get(data.groupId) : '') || '');
        if (existingPic) {
            document.getElementById('edit-chat-avatar').innerHTML = `<img src="${escapeHTML(existingPic)}" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)" style="width:100%; height:100%; border-radius:50%; object-fit:cover;">`;
        } else {
            document.getElementById('edit-chat-avatar').innerHTML = data.isChannel ? window.getOrionSvg('megaphone', 34) : window.getOrionSvg('users', 34);
        }
    });

    document.getElementById('delete-group-btn').onclick = () => {
        closeAnimatedModal(document.getElementById('edit-group-modal'));
        deleteGroup(chatId);
    };
}

document.getElementById('close-edit-group-modal').onclick = () => {
    closeAnimatedModal(document.getElementById('edit-group-modal'));
    document.getElementById('edit-group-modal').removeAttribute('data-chatId');
    document.getElementById('edit-group-modal').removeAttribute('data-creatorId');
    document.getElementById('edit-group-modal').removeAttribute('data-newPic');
    const chInputEl = document.getElementById('edit-channel-name');
    if (chInputEl) chInputEl.value = '';
    document.getElementById('edit-chat-avatar').innerHTML = window.getOrionSvg('users', 34);
};

document.getElementById('save-group-details-btn').onclick = async () => {
    const modal = document.getElementById('edit-group-modal');
    const chatId = modal.dataset.chatId;
    const groupCreatorId = modal.dataset.creatorId;
    const myUid = auth.currentUser?.uid;
    const myChatRole = orionState.currentChatMemberData?.[myUid]?.role || window.currentActiveGroupData?.roles?.[myUid];
    const canEditGroup = Boolean(
        myUid && (
            myUid === groupCreatorId ||
            myChatRole === 'admin' ||
            myChatRole === 'mod' ||
            myChatRole === 'moderator' ||
            window.isGlobalAdmin?.() ||
            window.isGlobalModOrAdmin?.()
        )
    );
    if (!canEditGroup) {
        showNotification("Only the creator, admin, or moderator can edit group details.", "error");
        return;
    }
    const newName = document.getElementById('edit-group-name').value.trim();
    const newDescription = document.getElementById('edit-group-description').value.trim();
    const chGroupEl = document.getElementById('edit-channel-name-group');
    const chInputEl = document.getElementById('edit-channel-name');
    const hasChannelField = Boolean(chGroupEl && chGroupEl.style.display !== 'none' && chInputEl);
    const newChannelName = hasChannelField ? chInputEl.value.trim().slice(0, 32).trim() : '';

    if (!newName) {
        showNotification("Group name cannot be empty.", "info");
        return;
    }
    if (hasChannelField && !newChannelName) {
        showNotification("Current text channel name cannot be empty.", "info");
        chInputEl?.focus();
        return;
    }

    try {
        const chatSnap = await get(ref(db, `chats/${chatId}`));
        const chatData = chatSnap.val();
        if (!chatData) {
            throw new Error(`Chat record ${chatId} not found`);
        }

        const updates = {};
        const uploadedPic = modal.dataset.newPic ? window.toDisplayableDriveImageUrl(modal.dataset.newPic) : undefined;
        const existingPic = chatData.profilePic ? window.toDisplayableDriveImageUrl(chatData.profilePic) : undefined;
        const resolvedPic = uploadedPic || existingPic;
        const isPublicVal = modal.dataset.isPublic === "true";

        if (chatData.isGroup && chatData.groupId) {
            updates[`/groups/${chatData.groupId}/name`] = newName;
            if (resolvedPic) {
                updates[`/groups/${chatData.groupId}/profilePic`] = resolvedPic;
            }

            let targetChatIds = [chatId];
            try {
                const allChatsSnap = await get(query(ref(db, 'chats'), orderByChild('groupId'), equalTo(chatData.groupId)));
                const queriedIds = [];
                allChatsSnap.forEach(snap => {
                    if (snap.key) queriedIds.push(snap.key);
                });
                if (queriedIds.length > 0) targetChatIds = queriedIds;
            } catch (queryErr) {
                console.warn('[EditGroup] Indexed groupId query fallback to current chatId:', queryErr?.message || queryErr);
            }

            targetChatIds.forEach(cid => {
                updates[`/chats/${cid}/groupTitle`] = newName;
                updates[`/chats/${cid}/isPublic`] = isPublicVal;
                if (uploadedPic) {
                    updates[`/chats/${cid}/profilePic`] = uploadedPic;
                } else if (resolvedPic) {
                    updates[`/chats/${cid}/profilePic`] = resolvedPic;
                }
                if (cid === chatId) {
                    updates[`/chats/${cid}/description`] = newDescription || '';
                    if (newChannelName) {
                        updates[`/chats/${cid}/name`] = newChannelName;
                        updates[`/chats/${cid}/title`] = newChannelName;
                    }
                }
            });
        } else {
            updates[`/chats/${chatId}/title`] = newName;
            updates[`/chats/${chatId}/description`] = newDescription || '';
            updates[`/chats/${chatId}/groupTitle`] = newName;
            updates[`/chats/${chatId}/isPublic`] = isPublicVal;
            if (uploadedPic) {
                updates[`/chats/${chatId}/profilePic`] = uploadedPic;
            }
        }

        const cleanUpdates = stripUndefinedProps(updates);
        await update(ref(db), cleanUpdates);

        // Update local caches & live DOM immediately (keep custom text channel name decoupled!)
        if (resolvedPic && chatData.groupId) {
            groupProfilePics.set(chatData.groupId, resolvedPic);
        }
        const effectiveChannelName = newChannelName || resolveTextChannelName(chatId, chatData);
        const storedCurrent = allChatsStore.get(chatId);
        if (storedCurrent) {
            storedCurrent.groupTitle = newName;
            storedCurrent.description = newDescription || '';
            if (chatData.isGroup && chatData.groupId && newChannelName) {
                storedCurrent.name = newChannelName;
                storedCurrent.title = newChannelName;
            } else if (!chatData.isGroup || !chatData.groupId) {
                storedCurrent.title = newName;
            }
            if (resolvedPic) storedCurrent.profilePic = resolvedPic;
            allChatsStore.set(chatId, storedCurrent);
            await renderChatLink(chatId, storedCurrent, myUid);
        }
        if (orionState.currentChatId === chatId) {
            if (orionState.currentChatData) {
                orionState.currentChatData.description = newDescription || '';
                orionState.currentChatData.groupTitle = newName;
                if (chatData.isGroup && chatData.groupId && newChannelName) {
                    orionState.currentChatData.name = newChannelName;
                    orionState.currentChatData.title = newChannelName;
                } else if (!chatData.isGroup || !chatData.groupId) {
                    orionState.currentChatData.title = newName;
                }
                if (resolvedPic) orionState.currentChatData.profilePic = resolvedPic;
            }
            const titleElem = document.getElementById('chat-title-text');
            if (titleElem) {
                titleElem.innerText = newName;
            }
            const descElem = document.getElementById('chat-description-text');
            if (descElem) {
                const nextSubtitle = (chatData.isGroup && chatData.groupId)
                    ? `# ${String(effectiveChannelName || '').replace(/^[#\s]+/, '').trim()}`
                    : (newDescription || '');
                descElem.innerText = nextSubtitle;
                descElem.style.display = nextSubtitle ? 'block' : 'none';
            }
            const headerAvatar = document.getElementById('chat-header-avatar');
            if (headerAvatar && resolvedPic) {
                headerAvatar.dataset.renderedAvatarKey = `group-pic:${resolvedPic}`;
                headerAvatar.innerHTML = `<img src="${escapeHTML(resolvedPic)}" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)" style="width:100%; height:100%; object-fit:cover;">`;
                headerAvatar.style.display = 'flex';
            }
        }
        if (chatData.groupId) {
            const safeGid = chatData.groupId.replace(/[^a-zA-Z0-9_-]/g, '_');
            const groupContainer = document.getElementById(`group-container-${chatData.groupId}`) || document.getElementById(`group-container-${safeGid}`);
            if (groupContainer) {
                renderGroupHeaderAvatar(groupContainer, chatData.groupId, newName, resolvedPic || groupProfilePics.get(chatData.groupId) || '');
                const gTitle = groupContainer.querySelector('.group-title-text');
                if (gTitle) gTitle.innerText = newName;
            }
        }
        const sidebarLink = document.getElementById(`link-${chatId}`);
        if (sidebarLink && resolvedPic && !chatData.groupId) {
            const linkAvatar = sidebarLink.querySelector('.avatar-sm.chat-type-icon');
            if (linkAvatar) {
                linkAvatar.innerHTML = `<img src="${escapeHTML(resolvedPic)}" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)" style="width: 100%; height: 100%; object-fit: cover;">`;
            }
        }

        modal.removeAttribute('data-newPic');
        delete modal.dataset.newPic;
        showNotification("Group details saved!", "success");
        closeAnimatedModal(modal);
    } catch (err) {
        console.error('[EditGroup] Failed to save group changes:', err?.code || '', err?.message || err, err);
        showNotification("Failed to save group changes", "error");
    }
};

async function stopScanner() {
    if (orionState.html5QrCode) {
        try {
            await orionState.html5QrCode.stop();
        } catch (err) {
            console.warn("Scanner stop error:", err);
        }
        orionState.html5QrCode = null;
    }
    const btn = document.getElementById('toggle-scanner-btn');
    if (btn) btn.innerHTML = `<span class="orion-ui-icon">${window.getOrionSvg('camera', 16)}</span><span>Open Camera</span>`;
}

const qrScannerBtn = document.getElementById('toggle-scanner-btn');

const qrFileInput = document.getElementById('qr-file-input');

if (qrScannerBtn && qrFileInput) {
    qrScannerBtn.onclick = () => {
        qrFileInput.click(); // Triggers native Android camera
    };

    qrFileInput.onchange = async (e) => {
        const file = e.target.files[0];
        if (!file) return;

        if (!orionState.html5QrCode) {
            orionState.html5QrCode = new Html5Qrcode("reader");
        }

        try {
            qrScannerBtn.innerText = "Scanning...";
            const decodedText = await orionState.html5QrCode.scanFile(file, true);
            
            if (decodedText) {
                const code = decodedText.trim().toUpperCase();
                const q = query(ref(db, 'users'), orderByChild('friendId'), equalTo(code));
                const snap = await get(q);
                
                if (snap.exists()) {
                    addFriend(auth.currentUser.uid, Object.keys(snap.val())[0]);
                    closeAnimatedModal(document.getElementById('add-friend-modal'));
                } else {
                    showNotification("User not found for this QR code.", "error");
                }
            }
        } catch (err) {
            console.error("[QR Scanner] File scan error:", err);
            showNotification("No readable QR code found in photo.", "error");
        } finally {
            qrFileInput.value = '';
            qrScannerBtn.innerHTML = `<span class="orion-ui-icon">${window.getOrionSvg('camera', 16)}</span><span>Open Camera</span>`;
        }
    };
}

function syncStickerSortButtons() {
    const isPop = communityStickerSortMode === 'popular';
    const labelHtml = `<span class="orion-ui-icon">${window.getOrionSvg(isPop ? 'flame' : 'clock', 14)}</span><span>${isPop ? 'Popular' : 'Newest'}</span>`;
    const modalBtn = document.getElementById('sticker-modal-sort-btn');
    if (modalBtn) {
        modalBtn.innerHTML = labelHtml;
        modalBtn.classList.toggle('sticker-sort-active', isPop);
    }
    const inlineBtn = document.getElementById('picker-sticker-sort-btn');
    if (inlineBtn) {
        inlineBtn.innerHTML = labelHtml;
        inlineBtn.classList.toggle('sticker-sort-active', isPop);
    }
}

async function openStickerPicker() {
    const modal = document.getElementById('sticker-picker-modal');
    if (modal) modal.style.display = 'flex';
    const sortBtn = document.getElementById('sticker-modal-sort-btn');
    if (sortBtn && !sortBtn.dataset.bound) {
        sortBtn.dataset.bound = '1';
        sortBtn.onclick = () => {
            communityStickerSortMode = communityStickerSortMode === 'popular' ? 'recent' : 'popular';
            syncStickerSortButtons();
            renderStickerPicker();
        };
    }
    const uploadBtn = document.getElementById('sticker-modal-upload-btn');
    if (uploadBtn && !uploadBtn.dataset.bound) {
        uploadBtn.dataset.bound = '1';
        uploadBtn.textContent = 'Explore';
        uploadBtn.onclick = () => {
            closeAnimatedModal(document.getElementById('sticker-picker-modal'));
            if (typeof window.openStickerCollectionsModal === 'function') {
                window.openStickerCollectionsModal('explore');
            }
        };
    }
    syncStickerSortButtons();
    renderStickerPicker();
}

function buildPackStickerSendCard(sticker, pack) {
    const card = document.createElement('div');
    card.className = 'sticker-card';
    const thumbSrc = sticker.thumbUrl || window.toDisplayableDriveImageUrl(sticker.url, 220);
    card.innerHTML = `<img class="stk-lazy-img" src="${escapeHTML(thumbSrc)}" alt="${escapeHTML(pack.name)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" onload="this.classList.add('is-loaded');this.parentElement&&this.parentElement.classList.add('is-loaded')" onerror="window.handleDriveImgError(this, '${escapeHTML(sticker.url)}', 220)">`;
    card.title = `${pack.name} • ${formatMoney(sticker.usageCount || 0)} uses`;
    card.onclick = (e) => {
        e.stopPropagation();
        const stickerChoice = {
            type: 'sticker',
            id: sticker.id,
            packId: pack.id || '',
            url: sticker.url || thumbSrc,
            thumbUrl: thumbSrc,
            label: pack.name || 'Sticker'
        };
        window.Orion?.recents?.addSticker?.(stickerChoice);
        if (typeof orionState.mediaPickerOnSelect === 'function') {
            const cb = orionState.mediaPickerOnSelect;
            orionState.mediaPickerOnSelect = null;
            window.closeEmojiPickerPanel?.();
            cb(stickerChoice);
            return;
        }
        if (orionState.activeReactionMessageId) {
            const targetMsgId = orionState.activeReactionMessageId;
            orionState.activeReactionMessageId = null;
            window.closeEmojiPickerPanel?.();
            if (typeof window.closeTouchMessageActions === 'function') window.closeTouchMessageActions();
            toggleReaction(targetMsgId, `stk_${sticker.id}`, stickerChoice);
            return;
        }
        orionState.currentStickerPickerMessageId = sticker.id;
        orionState.currentStickerPickerPackId = pack.id;
        orionState.currentStickerPickerUrl = sticker.url;
        window.closeEmojiPickerPanel?.();
        sendMessage();
    };
    return card;
}

async function renderStickerPicker() {
    const myStickersGrid = document.getElementById('my-stickers-picker-grid');
    const communityGrid = document.getElementById('allowed-stickers-grid');
    if (!myStickersGrid || !communityGrid) return;

    const allPacks = Array.from(window.stickerPacksCache.values());
    const libraryPacks = allPacks
        .filter(p => window.myStickerPackIds.has(p.id) && getPackStickersList(p).length > 0)
        .sort((a, b) => (b.usageCount - a.usageCount) || (b.createdAt - a.createdAt));

    const explorePacks = allPacks
        .filter(p => getPackStickersList(p).length > 0)
        .sort((a, b) => communityStickerSortMode === 'popular'
            ? ((b.savedCount + b.usageCount) - (a.savedCount + a.usageCount))
            : (b.createdAt - a.createdAt));

    myStickersGrid.innerHTML = '';
    if (libraryPacks.length === 0) {
        myStickersGrid.innerHTML = '<small style="grid-column:1/-1; opacity:0.65; padding:6px;">No collections in your library yet — tap Explore or pick from packs below!</small>';
    } else {
        libraryPacks.forEach(pack => {
            getPackStickersList(pack).forEach(s => {
                myStickersGrid.appendChild(buildPackStickerSendCard(s, pack));
            });
        });
    }

    communityGrid.innerHTML = '';
    if (explorePacks.length === 0) {
        communityGrid.innerHTML = '<small style="grid-column:1/-1; opacity:0.65; padding:6px;">No sticker packs yet — create one under Explore -> My Packs!</small>';
    } else {
        explorePacks.forEach(pack => {
            getPackStickersList(pack).forEach(s => {
                communityGrid.appendChild(buildPackStickerSendCard(s, pack));
            });
        });
    }
    if (window.twemoji) twemoji.parse(myStickersGrid);
    if (window.twemoji) twemoji.parse(communityGrid);
    hydrateLazyStickerImages(myStickersGrid);
    hydrateLazyStickerImages(communityGrid);
}

function createStickerCard(stickerId, stickerMeta, usageCount = 0, ownerCount = 0) {
    const card = document.createElement('div');
    card.className = 'sticker-card';
    const rawStickerUrl = stickerMeta.thumbnailStoragePath || stickerMeta.storagePath;
    const stickerUrl = window.toDisplayableDriveImageUrl(rawStickerUrl);
    const name = getStickerDisplayName(stickerMeta);
    card.innerHTML = `<img src="${escapeHTML(stickerUrl)}" alt="${escapeHTML(name)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)">`;
    if (usageCount > 0) {
        const badge = document.createElement('span');
        badge.className = 'sticker-card-badge';
        badge.innerHTML = `<span class="orion-ui-icon">${window.getOrionSvg('flame', 11)}</span><span>${formatMoney(usageCount)}</span>`;
        card.appendChild(badge);
    }
    card.title = `${name} \u{2022} ${formatMoney(usageCount)} uses \u{2022} ${formatMoney(ownerCount)} saved`;
    card.onclick = () => {
        orionState.currentStickerPickerMessageId = stickerId;
        sendMessage();
    };
    return card;
}

document.getElementById('close-sticker-picker').onclick = () => {
    closeAnimatedModal(document.getElementById('sticker-picker-modal'));
};

onAuthStateChanged(auth, () => {
    if (window.Capacitor?.isPluginAvailable('CapacitorUpdater')) {
        window.Capacitor.Plugins.CapacitorUpdater.notifyAppReady();
    }
});

document.getElementById('open-members-panel').onclick = (e) => {
    e.stopPropagation(); // Prevent the toggle click from immediately triggering the "click outside" listener
    const willOpen = !document.body.classList.contains('members-open');
    if (willOpen && window.innerWidth <= 768) {
        window.Orion?.closeAllMobileOverlays?.('chat-members-sidebar');
        dismissKeyboard();
        window.Orion?.pushMobileNavState?.('chat-members-sidebar');
    }
    document.body.classList.toggle('members-open', willOpen);
    if (typeof window.positionReplyPreview === 'function') window.positionReplyPreview();
};

document.getElementById('mobile-members-backdrop')?.addEventListener('click', (e) => {
    e.stopPropagation();
    document.body.classList.remove('members-open');
    if (typeof window.positionReplyPreview === 'function') window.positionReplyPreview();
});

document.getElementById('close-members-panel-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    document.body.classList.remove('members-open');
    if (typeof window.positionReplyPreview === 'function') window.positionReplyPreview();
});

document.addEventListener('click', (e) => {
    if (!document.body.classList.contains('members-open')) return;

    const path = e.composedPath();
    
    // Check if the click path includes the sidebar, the toggle button, or any active modal
    const isInsideSidebar = path.some(el => el instanceof HTMLElement && el.id === 'chat-members-sidebar');
    const isToggleBtn = path.some(el => el instanceof HTMLElement && (el.id === 'open-members-panel' || el.id === 'beta-members-toggle-btn'));
    const isInsideModal = path.some(el => el instanceof HTMLElement && el.classList.contains('modal'));

    if (!isInsideSidebar && !isToggleBtn && !isInsideModal) {
        document.body.classList.remove('members-open');
        if (typeof window.positionReplyPreview === 'function') window.positionReplyPreview();
    }
});

function saveChatScrollToCache(chatIdToSave) {
    if (!chatIdToSave || !window.chatMessageCache?.has(chatIdToSave)) return;
    const feed = document.getElementById('messages-container');
    if (!feed) return;
    const entry = window.chatMessageCache.get(chatIdToSave);
    entry.scrollTop = ((window.isOrionStickToBottom ? window.isOrionStickToBottom() : orionState.userPinnedToBottom) || window.isUserNearBottom()) ? null : feed.scrollTop;
    window.chatMessageCache.delete(chatIdToSave);
    window.chatMessageCache.set(chatIdToSave, entry);
}

function getOrCreateChatCacheEntry(chatId) {
    let entry = window.chatMessageCache.get(chatId);
    if (entry) {
        window.chatMessageCache.delete(chatId);
        window.chatMessageCache.set(chatId, entry);
        return entry;
    }
    entry = { messages: new Map(), scrollTop: null, hasMore: false };
    window.chatMessageCache.set(chatId, entry);
    if (window.chatMessageCache.size > MAX_CACHED_CHATS) {
        const oldestKey = window.chatMessageCache.keys().next().value;
        if (oldestKey !== undefined) window.chatMessageCache.delete(oldestKey);
    }
    return entry;
}

function exitChat() {
    const exitingChatId = orionState.currentChatId;
    if (window._skeletonTimer) {
        clearTimeout(window._skeletonTimer);
        window._skeletonTimer = null;
    }
    if (exitingChatId) {
        const exitInput = document.getElementById('message-input');
        if (exitInput && !exitInput.disabled && !orionState.currentEditingMessage) {
            setChatDraftImmediate(exitingChatId, exitInput.value);
        }
        const contOnExit = document.getElementById('messages-container');
        const cacheOnExit = window.chatMessageCache?.get(exitingChatId);
        const latestExitTs = getLatestLoadedMessageTimestamp(cacheOnExit, contOnExit);
        if (latestExitTs > 0) saveChatLastReadTimestamp(exitingChatId, latestExitTs);
        clearUnreadMessagesDivider(false);
        saveChatScrollToCache(exitingChatId);
    }
    exitEditMode();
    exitReplyMode();
    if (typeof window.hideComposerFormattingToolbar === 'function') {
        window.hideComposerFormattingToolbar();
    }
    if (typeof window.closeChatNotifMenu === 'function') {
        window.closeChatNotifMenu();
    }
    if (typeof updateTypingStatus === 'function') updateTypingStatus(false);
    window.clearChatCleanups();
    window._chatSwitchToken = ++orionState.currentChatOpenToken;
    orionState.unreadBelowCount = 0;
    orionState.userPinnedToBottom = true;
    window.currentGroupMuteData = null;
    updateJumpToBottomButton(true);
    const cont = document.getElementById('messages-container');
    if (cont) cont.replaceChildren();
    const typingEl = document.getElementById('typing-indicator');
    if (typingEl) {
        typingEl.classList.remove('is-active');
        typingEl.style.display = 'none';
        typingEl.style.visibility = 'hidden';
        typingEl.innerHTML = '';
        document.querySelector('.chat-center-column')?.classList.remove('has-typing');
        document.querySelector('.glass-main')?.classList.remove('has-typing');
        document.getElementById('messages-container')?.classList.remove('has-typing');
    }
    dismissKeyboard();
    if (typeof window.closeInChatSearch === 'function') window.closeInChatSearch();
    if (typeof window.closeChatMediaDrawer === 'function') window.closeChatMediaDrawer();
    if (typeof window.syncChatHeaderToolButtons === 'function') window.syncChatHeaderToolButtons(null);
    const bugComposerBar = document.getElementById('bugs-suggestions-composer-bar');
    if (bugComposerBar) bugComposerBar.style.display = 'none';
    [document.querySelector('.glass-main'), document.querySelector('.chat-center-column'), document.getElementById('messages-container')].forEach((el) => {
        if (el) {
            el.classList.remove('has-bugs-bar');
            el.classList.remove('has-upload-bar');
        }
    });
    const bugHeaderBtn = document.getElementById('open-bug-suggestion-modal-btn');
    if (bugHeaderBtn) bugHeaderBtn.style.display = 'none';
    const exitChevron = document.getElementById('chat-title-chevron');
    if (exitChevron) exitChevron.style.display = 'none';
    if (typeof window.syncComposerChristmasTreeVisibility === 'function') {
        window.syncComposerChristmasTreeVisibility();
    }
    window._activeChatJumpHelper = null;
    document.body.classList.remove('chat-open'); window.Orion?.minimizedGame?.syncHost?.();
    window.Orion?.closeAllMobileOverlays?.('glass-sidebar');
    if (window.innerWidth <= 768) {
        openSidebarDrawer();
    }

    // Cleanup the header metadata listener
    if (orionState.activeChatMetaOff) orionState.activeChatMetaOff();
    if (orionState.activeMembersOff) orionState.activeMembersOff();
    if (orionState.activeMessagesOff) orionState.activeMessagesOff();
    if (orionState.activeTypingOff) orionState.activeTypingOff();
    if (orionState.activeChatPartnerOff) orionState.activeChatPartnerOff();
    if (orionState.activeGroupMuteOff) { orionState.activeGroupMuteOff(); orionState.activeGroupMuteOff = null; }
    if (orionState.activeGamesListOff) { orionState.activeGamesListOff(); orionState.activeGamesListOff = null; }
    cleanupLobbyCardListeners();
    cleanupPodiumLiveListener();
    
    activeMemberStatusOffs.forEach(offFunc => offFunc());
    activeMemberStatusOffs.clear();
    currentChatMemberNames.clear();
    orionState.activeChatPartnerOff = null;
    updateTypingStatus(false);
    
    orionState.activeChatMetaOff = null;
    orionState.activeMembersOff = null;
    orionState.activeMessagesOff = null;
    orionState.activeTypingOff = null;

    orionState.currentChatId = null;
    syncActiveSidebarGroupHighlight(null);
    syncAndroidApkDownloadUi();
    orionState.currentChatData = null;
    if (exitingChatId) {
        refreshSidebarChatPreview(exitingChatId);
    }
    const exitInputClear = document.getElementById('message-input');
    if (exitInputClear) {
        exitInputClear.value = '';
        if (typeof autoResizeMessageInput === 'function') autoResizeMessageInput();
    }
    orionState.activePinnedList = [];
    orionState.currentPinnedCycleIndex = -1;
    orionState.activePinnedSignature = '';
    orionState.activePinnedBannerFetchToken++;
    orionState.isJumpingToPinned = false;
    if (orionState.pinnedJumpSettleTimer) { clearTimeout(orionState.pinnedJumpSettleTimer); orionState.pinnedJumpSettleTimer = null; }
    const pinnedBanner = document.getElementById('pinned-message-banner');
    if (pinnedBanner) {
        pinnedBanner.style.display = 'none';
    }
    const pinsContainer = document.getElementById('pinned-messages-container');
    if (pinsContainer) {
        pinsContainer.innerHTML = '';
    }
    const lobbyBanner = document.getElementById('active-lobby-banner');
    if (lobbyBanner) {
        lobbyBanner.style.display = 'none';
    }
    const lobbyJoinBtn = document.getElementById('active-lobby-join-btn');
    if (lobbyJoinBtn) lobbyJoinBtn.onclick = null;
}

const backBtnEl = document.getElementById('back-to-list');

if (backBtnEl) backBtnEl.onclick = exitChat;

const emojiBtn = document.getElementById('emoji-btn');

const emojiPicker = document.getElementById('emoji-picker');

const emojiList = [
"😀",
"😃",
"😄",
"😁",
"😆",
"😅",
"😂",
"🤣",
"😊",
"😇",
"🙂",
"🙃",
"😉",
"😌",
"😍",
"🥰",
"😘",
"😗",
"😙",
"😚",
"😋",
"😛",
"😜",
"🤪",
"😝",
"🤑",
"🤗",
"🤭",
"🤫",
"🤔",
"🤐",
"🤨",
"😐",
"😑",
"😶",
"😏",
"😒",
"🙄",
"😬",
"🤥",
"😌",
"😔",
"😪",
"🤤",
"😴",
"😷",
"🤒",
"🤕",
"🤢",
"🤮",
"🤧",
"🥵",
"🥶",
"🥴",
"😵",
"🤯",
"🤠",
"🥳",
"😎",
"🤓",
"🧐",
"😕",
"😟",
"🙁",
"😮",
"😯",
"😲",
"😳",
"🥺",
"😦",
"😧",
"😨",
"😰",
"😥",
"😢",
"😭",
"😱",
"😖",
"😣",
"😞",
"😓",
"😩",
"😫",
"🥱",
"😤",
"😡",
"😠",
"🤬",
"😈",
"👿",
"💀",
"☠️",
"💩",
"🤡",
"👹",
"👺",
"👻",
"👽",
"👾",
"🤖",
"👋",
"🤚",
"🖐️",
"✋",
"🖖",
"👌",
"🤏",
"✌️",
"🤞",
"🤟",
"🤘",
"🤙",
"👈",
"👉",
"👆",
"🖕",
"👇",
"☝️",
"👍",
"👎",
"✊",
"👊",
"🤛",
"🤜",
"👏",
"🙌",
"👐",
"🤲",
"🤝",
"🙏",
"✍️",
"💅",
"🤳",
"💪",
"🦾",
"🦵",
"🦿",
"🦶",
"👂",
"🦻",
"❤️",
"🧡",
"💛",
"💚",
"💙",
"💜",
"🖤",
"🤍",
"🤎",
"💔",
"❣️",
"💕",
"💞",
"💓",
"💗",
"💖",
"💘",
"💝",
"💟",
"☮️",
"✝️",
"☪️",
"🕉️",
"☸️",
"✡️",
"🔯",
"🕎",
"☯️",
"☦️",
"🛐",
"⛎",
"♈",
"♉",
"♊",
"♋",
"♌",
"♍",
"♎",
"♏",
"♐",
"♑",
"♒",
"♓",
"🆔",
"⚛️",
"🉑",
"☢️",
"☣️",
"📴",
"📳",
"🈶",
"🈚",
"🈸",
"🈺",
"🈷️",
"✴️",
"🆚",
"💮",
"🉐",
"㊙️",
"🎉",
"🎊",
"🎈",
"🎂",
"🎁",
"🏆",
"🥇",
"🥈",
"🥉",
"⭐",
"🌟",
"✨",
"⚡",
"🔥",
"💥",
"☄️",
"🌈",
"☀️",
"🌤️",
"⛅",
"🌦️",
"🌧️",
"🌩️",
"🌨️",
"❄️",
"☃️",
"⛄",
"🌬️",
"💨",
"💧",
"💦",
"🌊",
"🌫️",
"🍏",
"🍎",
"🍐",
"🍊",
"🍋",
"🍌",
"🍉",
"🍇",
"🍓",
"🫐",
"🍈",
"🍒",
"🍑",
"🥭",
"🍍",
"🥥",
"🥝",
"🍅",
"🥑",
"🥦",
"🥬",
"🥒",
"🌶️",
"🌽",
"🥕",
"🧄",
"🧅",
"🥔",
"🍠",
"🥐",
"🥯",
"🍞",
"🥖",
"🥨",
"🧀",
"🥚",
"🍳",
"🧈",
"🥞",
"🧇",
"🥓",
"🥩",
"🍗",
"🍖",
"🦴",
"🌭",
"🍔",
"🍟",
"🍕",
"🥪",
"🥙",
"🧆",
"🌮",
"🌯",
"🥗",
"🥘",
"🥫",
"🍝",
"🍜",
"🍲",
"🍛",
"🍣",
"🍱",
"🥟",
"🦪",
"🍤",
"🍙",
"🍚",
"🍘",
"🍥",
"🥠",
"🥮",
"🍢",
"🍡",
"🍧",
"🍨",
"🍦",
"🥧",
"🧁",
"🍰",
"🎂",
"🍮",
"🍭",
"🍬",
"🍫",
"🍿",
"🍩",
"🍪",
"🌰",
"🥜",
"🍯",
"🥛",
"🍼",
"☕",
"🍵",
"🧃",
"🥤",
"🧋",
"🍶",
"🍺",
"🍻",
"🥂",
"🍷",
"🥃",
"🍸",
"🍹",
"🧉",
"🍾",
"🧊",
"🚗",
"🚕",
"🚙",
"🚌",
"🚎",
"🏎️",
"🚓",
"🚑",
"🚒",
"🚐",
"🛻",
"🚚",
"🚛",
"🚜",
"🛵",
"🏍️",
"🛺",
"🚲",
"🛴",
"🚨",
"🚔",
"🚍",
"🚘",
"🚖",
"🚡",
"🚠",
"🚟",
"🚃",
"🚋",
"🚞",
"🚝",
"🚄",
"🚅",
"🚈",
"🚂",
"🚆",
"🚇",
"🚊",
"🚀",
"🛸",
"🚁",
"🛶",
"⛵",
"🚤",
"🛳️",
"⛴️",
"🚢",
"✈️",
"🛩️",
"🛫",
"🛬",
"🪂",
"🛰️"
];

const PICKER_LAST_TAB_STORAGE_KEY = 'orion_picker_last_tab';

function handleEmojiCellPick(emoji) {
    window.Orion?.recents?.addEmoji?.(emoji);
    if (typeof orionState.mediaPickerOnSelect === 'function') {
        const cb = orionState.mediaPickerOnSelect;
        orionState.mediaPickerOnSelect = null;
        window.closeEmojiPickerPanel?.();
        cb({ type: 'emoji', value: emoji });
        return;
    }
    if (orionState.activeReactionMessageId) {
        const targetMsgId = orionState.activeReactionMessageId;
        orionState.activeReactionMessageId = null;
        toggleReaction(targetMsgId, emoji);
        if (typeof window.closeTouchMessageActions === 'function') window.closeTouchMessageActions();
        window.closeEmojiPickerPanel?.();
    } else {
        const input = document.getElementById('message-input');
        if (input) {
            input.value += emoji;
            if (typeof autoResizeMessageInput === 'function') autoResizeMessageInput();
            updateInputButtons();
            if (window.innerWidth > 768) {
                input.focus();
            }
        }
        window.closeEmojiPickerPanel?.();
    }
}

function renderRecentEmojisSection(emojisTabContent) {
    if (!emojisTabContent) return;
    const prevRecent = emojisTabContent.querySelector('#picker-recent-emojis-wrap');
    if (prevRecent) prevRecent.remove();
    const recents = window.Orion?.recents?.getEmojis?.() || [];
    if (recents.length === 0) return;

    const wrap = document.createElement('div');
    wrap.id = 'picker-recent-emojis-wrap';
    wrap.className = 'picker-recent-section';

    const label = document.createElement('div');
    label.className = 'picker-section-label';
    label.textContent = '🕒 Recent';
    wrap.appendChild(label);

    const grid = document.createElement('div');
    grid.className = 'picker-recent-emoji-grid';
    recents.forEach((em) => {
        const span = document.createElement('span');
        span.innerText = em;
        span.setAttribute('role', 'button');
        span.setAttribute('aria-label', em);
        span.onclick = (e) => {
            e.stopPropagation();
            handleEmojiCellPick(em);
        };
        grid.appendChild(span);
    });
    wrap.appendChild(grid);

    const allLabel = document.createElement('div');
    allLabel.className = 'picker-section-label picker-all-emojis-label';
    allLabel.textContent = 'All Emojis';
    wrap.appendChild(allLabel);

    emojisTabContent.insertBefore(wrap, emojisTabContent.firstChild);
    if (window.twemoji) twemoji.parse(wrap);
}

const PICKER_STATE_STORAGE_KEY = 'orion_picker_state_v1';
let _pickerStateSaveTimer = null;

function loadPersistedPickerState() {
    const defaults = {
        activeTab: 'emojis',
        activeStickerPackId: null,
        scrollTopByTab: { emojis: 0, stickers: 0, gifs: 0 }
    };
    try {
        const raw = localStorage.getItem(PICKER_STATE_STORAGE_KEY);
        if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object') {
                const tab = (parsed.activeTab === 'emojis' || parsed.activeTab === 'stickers' || parsed.activeTab === 'gifs')
                    ? parsed.activeTab
                    : 'emojis';
                const packId = typeof parsed.activeStickerPackId === 'string' && parsed.activeStickerPackId
                    ? parsed.activeStickerPackId
                    : null;
                const stb = parsed.scrollTopByTab && typeof parsed.scrollTopByTab === 'object' ? parsed.scrollTopByTab : {};
                return {
                    activeTab: tab,
                    activeStickerPackId: packId,
                    scrollTopByTab: {
                        emojis: Math.max(0, Number(stb.emojis || 0) || 0),
                        stickers: Math.max(0, Number(stb.stickers || 0) || 0),
                        gifs: Math.max(0, Number(stb.gifs || 0) || 0)
                    }
                };
            }
        }
    } catch (_) {}
    try {
        const legacyTab = localStorage.getItem(PICKER_LAST_TAB_STORAGE_KEY);
        if (legacyTab === 'emojis' || legacyTab === 'stickers' || legacyTab === 'gifs') {
            defaults.activeTab = legacyTab;
        }
    } catch (_) {}
    return defaults;
}

const _orionPickerState = loadPersistedPickerState();
window._emojiPickerScrollByTab = _orionPickerState.scrollTopByTab;
window._emojiPickerStickersRendered = false;
window._emojiPickerStickersSig = '';

function persistPickerState(immediate = false) {
    const write = () => {
        _pickerStateSaveTimer = null;
        try {
            localStorage.setItem(PICKER_STATE_STORAGE_KEY, JSON.stringify({
                activeTab: _orionPickerState.activeTab,
                activeStickerPackId: _orionPickerState.activeStickerPackId,
                scrollTopByTab: _orionPickerState.scrollTopByTab
            }));
            localStorage.setItem(PICKER_LAST_TAB_STORAGE_KEY, _orionPickerState.activeTab);
        } catch (_) {}
    };
    if (immediate) {
        if (_pickerStateSaveTimer) clearTimeout(_pickerStateSaveTimer);
        write();
        return;
    }
    if (_pickerStateSaveTimer) return;
    _pickerStateSaveTimer = setTimeout(write, 160);
}

function getPickerScrollElement(tab) {
    if (tab === 'stickers') {
        const inner = document.querySelector('#picker-tab-content-stickers .picker-stickers-scroll');
        if (inner) return inner;
    }
    return document.getElementById(`picker-tab-content-${tab}`);
}

function capturePickerScrollState(tab = orionState.activePickerTab, immediate = false) {
    if (orionState.mediaPickerMode === 'reaction') return;
    const t = (tab === 'emojis' || tab === 'stickers' || tab === 'gifs') ? tab : 'emojis';
    const scrollEl = getPickerScrollElement(t);
    if (!scrollEl) return;
    const parentTabEl = document.getElementById(`picker-tab-content-${t}`);
    if (parentTabEl && window.getComputedStyle(parentTabEl).display === 'none') return;
    const top = Math.max(0, Math.round(scrollEl.scrollTop || 0));
    _orionPickerState.scrollTopByTab[t] = top;
    if (window._emojiPickerScrollByTab && window._emojiPickerScrollByTab !== _orionPickerState.scrollTopByTab) {
        window._emojiPickerScrollByTab[t] = top;
    }
    persistPickerState(immediate);
}

function highlightActiveStickerPackPill(packId) {
    const container = document.getElementById('picker-tab-content-stickers');
    const navBar = container?.querySelector('.picker-pack-nav');
    if (!navBar) return;
    const btns = Array.from(navBar.querySelectorAll('.picker-pack-thumb-btn[data-pack-id]'));
    if (!btns.length) return;
    let target = packId ? btns.find(b => b.dataset.packId === packId) : null;
    if (!target) target = btns[0];
    btns.forEach(b => b.classList.toggle('active', b === target));
    if (target && typeof target.scrollIntoView === 'function') {
        try { target.scrollIntoView({ inline: 'nearest', block: 'nearest' }); } catch (_) {}
    }
}

function restorePickerScrollState(tab = orionState.activePickerTab) {
    const t = (tab === 'emojis' || tab === 'stickers' || tab === 'gifs') ? tab : 'emojis';
    const savedScroll = Math.max(0, Number(_orionPickerState.scrollTopByTab?.[t] || 0));
    const apply = () => {
        const scrollEl = getPickerScrollElement(t);
        if (scrollEl && savedScroll > 0) {
            scrollEl.scrollTop = savedScroll;
        }
        if (t === 'stickers') {
            highlightActiveStickerPackPill(_orionPickerState.activeStickerPackId);
        }
    };
    requestAnimationFrame(() => {
        apply();
        requestAnimationFrame(apply);
    });
}

async function renderEmojiPicker() {
    if (!emojiPicker) return;

    const emojisBtn = document.getElementById('picker-tab-emojis');
    const stickersBtn = document.getElementById('picker-tab-stickers');
    const gifsBtn = document.getElementById('picker-tab-gifs');
    const trackEl = emojiPicker.querySelector('.glider-track');
    const thumb = document.querySelector('.picker-glider-thumb');
    const emojisTabContent = document.getElementById('picker-tab-content-emojis');
    const stickersTabContent = document.getElementById('picker-tab-content-stickers');
    const gifsTabContent = document.getElementById('picker-tab-content-gifs');

    if (!emojisBtn || !stickersBtn || !emojisTabContent || !stickersTabContent) return;

    const isReactionMode = orionState.mediaPickerMode === 'reaction';
    emojiPicker.classList.toggle('is-reaction-mode', isReactionMode);
    if (trackEl) trackEl.classList.toggle('is-two-tabs', isReactionMode);
    if (gifsBtn) gifsBtn.style.display = isReactionMode ? 'none' : '';
    if (isReactionMode && gifsTabContent) gifsTabContent.style.display = 'none';

    const switchTab = (tab, persist = true) => {
        const prevTab = orionState.activePickerTab;
        if (prevTab && prevTab !== tab && !isReactionMode) {
            // Capture previous tab's live scrollTop BEFORE display: none zeroes it
            capturePickerScrollState(prevTab, false);
        }

        const allowGifs = !isReactionMode && Boolean(gifsBtn && gifsTabContent);
        const nextTab = (tab === 'gifs' && allowGifs) ? 'gifs' : (tab === 'stickers' ? 'stickers' : 'emojis');
        orionState.activePickerTab = nextTab;
        if (persist && !isReactionMode) {
            _orionPickerState.activeTab = nextTab;
            persistPickerState(true);
        }
        emojisBtn.classList.toggle('active', nextTab === 'emojis');
        stickersBtn.classList.toggle('active', nextTab === 'stickers');
        if (gifsBtn) gifsBtn.classList.toggle('active', nextTab === 'gifs');

        if (thumb) {
            if (isReactionMode) {
                thumb.style.transform = nextTab === 'stickers' ? 'translateX(calc(100% + 2px))' : 'translateX(0%)';
            } else {
                if (nextTab === 'emojis') thumb.style.transform = 'translateX(0%)';
                else if (nextTab === 'stickers') thumb.style.transform = 'translateX(calc(100% + 2px))';
                else thumb.style.transform = 'translateX(calc(200% + 4px))';
            }
        }

        emojisTabContent.style.display = nextTab === 'emojis' ? 'grid' : 'none';
        stickersTabContent.style.display = nextTab === 'stickers' ? 'flex' : 'none';
        if (gifsTabContent) gifsTabContent.style.display = (!isReactionMode && nextTab === 'gifs') ? 'grid' : 'none';

        if (nextTab === 'emojis') {
            renderRecentEmojisSection(emojisTabContent);
        } else if (nextTab === 'stickers') {
            renderPickerStickers();
        } else if (nextTab === 'gifs' && gifsTabContent && typeof window.renderPickerGifs === 'function') {
            window.renderPickerGifs();
        }
        if (!isReactionMode) {
            restorePickerScrollState(nextTab);
        }
    };

    emojisBtn.onclick = (e) => { e.stopPropagation(); switchTab('emojis'); };
    stickersBtn.onclick = (e) => { e.stopPropagation(); switchTab('stickers'); };
    if (gifsBtn) gifsBtn.onclick = (e) => { e.stopPropagation(); switchTab('gifs'); };

    if (!emojisTabContent.querySelector('[data-emoji-all-populated="1"]')) {
        const frag = document.createDocumentFragment();
        emojiList.forEach(emoji => {
            const span = document.createElement('span');
            span.dataset.emojiAllPopulated = '1';
            span.innerText = emoji;
            span.setAttribute('role', 'button');
            span.setAttribute('aria-label', emoji);
            span.onclick = (e) => {
                e.stopPropagation();
                handleEmojiCellPick(emoji);
            };
            frag.appendChild(span);
        });
        emojisTabContent.appendChild(frag);
        if (window.twemoji) twemoji.parse(emojisTabContent);
    }

    let targetTab = _orionPickerState.activeTab || orionState.activePickerTab || 'emojis';
    if (isReactionMode && targetTab === 'gifs') {
        targetTab = 'emojis';
    }
    switchTab(targetTab, false);
}

async function safeGet(r) {
    try { return await get(r); } catch (e) { console.warn('Sticker read failed:', e?.message || e); return null; }
}

async function loadMyStickers(myUid) {
    const [snap, statsSnap] = await Promise.all([
        safeGet(ref(db, `user_stickers/${myUid}`)),
        safeGet(ref(db, 'stickerStats'))
    ]);
    if (!snap || !snap.exists()) return [];
    const entries = Object.entries(snap.val());
    const allStats = statsSnap?.val() || {};
    const metaSnaps = await Promise.all(entries.map(([id]) => safeGet(ref(db, `sticker_metadata/${id}`))));
    const list = [];
    entries.forEach(([id, info], i) => {
        const meta = metaSnaps[i] && metaSnaps[i].val();
        if (!meta) return; // sticker was deleted
        meta.stickerId = meta.stickerId || id;
        stickerMetadataCache.set(id, meta);
        const { ownerCount, usageCount } = (typeof window.computeStickerStats === 'function' ? window.computeStickerStats(meta, allStats[id]) : { ownerCount: meta?.ownerCount || 1, usageCount: Number(allStats[id]?.usageCount || 0) });
        list.push({
            meta,
            kind: info.type === 'owned' ? 'owned' : 'saved',
            usageCount,
            ownerCount
        });
    });
    list.sort((a, b) => (a.kind === b.kind ? (b.meta.createdAt || 0) - (a.meta.createdAt || 0) : (a.kind === 'owned' ? -1 : 1)));
    return list;
}

function buildInlineStickerCard(meta, usageCount, ownerCount) {
    const card = document.createElement('div');
    card.className = 'sticker-card';
    const name = getStickerDisplayName(meta);
    const stickerUrl = window.toDisplayableDriveImageUrl(meta.thumbnailStoragePath || meta.storagePath);
    card.innerHTML = `<img src="${escapeHTML(stickerUrl)}" alt="${escapeHTML(name)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)">`;
    if (usageCount > 0) {
        const badge = document.createElement('span');
        badge.className = 'sticker-card-badge';
        badge.innerHTML = `<span class="orion-ui-icon">${window.getOrionSvg('flame', 11)}</span><span>${formatMoney(usageCount)}</span>`;
        card.appendChild(badge);
    }
    card.title = `${name} \u{2022} ${formatMoney(usageCount)} uses \u{2022} ${formatMoney(ownerCount)} saved`;
    card.onclick = (e) => {
        e.stopPropagation();
        const stickerChoice = {
            type: 'sticker',
            id: meta.stickerId,
            packId: meta.packId || '',
            url: meta.storagePath || stickerUrl,
            thumbUrl: stickerUrl,
            label: name
        };
        window.Orion?.recents?.addSticker?.(stickerChoice);
        if (typeof orionState.mediaPickerOnSelect === 'function') {
            const cb = orionState.mediaPickerOnSelect;
            orionState.mediaPickerOnSelect = null;
            window.closeEmojiPickerPanel?.();
            cb(stickerChoice);
            return;
        }
        if (orionState.activeReactionMessageId) {
            const targetMsgId = orionState.activeReactionMessageId;
            orionState.activeReactionMessageId = null;
            window.closeEmojiPickerPanel?.();
            if (typeof window.closeTouchMessageActions === 'function') window.closeTouchMessageActions();
            toggleReaction(targetMsgId, `stk_${meta.stickerId}`, stickerChoice);
            return;
        }
        orionState.currentStickerPickerMessageId = meta.stickerId;
        window.closeEmojiPickerPanel?.();
        sendMessage();
    };
    return card;
}

async function renderPickerStickers() {
    const container = document.getElementById('picker-tab-content-stickers');
    if (!container) return;

    const myUid = auth.currentUser?.uid;
    if (!myUid) return;

    const recentStickers = window.Orion?.recents?.getStickers?.() || [];
    const allPacks = Array.from(window.stickerPacksCache.values());
    const libraryPacks = allPacks
        .filter(p => window.myStickerPackIds.has(p.id) && getPackStickersList(p).length > 0)
        .sort((a, b) => (b.usageCount - a.usageCount) || (b.createdAt - a.createdAt));

    const sig = `${recentStickers.map(r => r.id || r.url).join(',')}|${libraryPacks.map(p => `${p.id}:${getPackStickersList(p).length}`).join(',')}`;
    const existingScrollArea = container.querySelector('.picker-stickers-scroll');
    if (window._emojiPickerStickersRendered && existingScrollArea && window._emojiPickerStickersSig === sig) {
        if (orionState.mediaPickerMode !== 'reaction') {
            restorePickerScrollState('stickers');
        }
        return;
    }
    window._emojiPickerStickersSig = sig;
    window._emojiPickerStickersRendered = true;

    container.innerHTML = '';

    // Pinned sticky pack switcher bar at top of Stickers tab
    const navBar = document.createElement('div');
    navBar.className = 'picker-pack-nav';

    const scrollArea = document.createElement('div');
    scrollArea.className = 'picker-stickers-scroll';

    const activateNavBtn = (targetBtn, persistPack = true) => {
        navBar.querySelectorAll('.picker-pack-thumb-btn').forEach(b => b.classList.remove('active'));
        if (targetBtn) {
            targetBtn.classList.add('active');
            if (persistPack && orionState.mediaPickerMode !== 'reaction' && targetBtn.dataset.packId) {
                _orionPickerState.activeStickerPackId = targetBtn.dataset.packId;
                persistPickerState(true);
            }
        }
    };

    const scrollToSection = (packId) => {
        const sec = scrollArea.querySelector(`[data-picker-pack-id="${packId}"]`);
        if (sec) {
            const top = Math.max(0, sec.offsetTop - 4);
            scrollArea.scrollTo({ top, behavior: 'smooth' });
        }
    };

    scrollArea.addEventListener('scroll', () => {
        if (orionState.mediaPickerMode === 'reaction') return;
        const top = Math.max(0, Math.round(scrollArea.scrollTop || 0));
        _orionPickerState.scrollTopByTab.stickers = top;
        const sections = scrollArea.querySelectorAll('[data-picker-pack-id]');
        let activeId = _orionPickerState.activeStickerPackId;
        for (const sec of sections) {
            if (sec.offsetTop - 24 <= top) {
                activeId = sec.getAttribute('data-picker-pack-id');
            }
        }
        if (activeId && activeId !== _orionPickerState.activeStickerPackId) {
            _orionPickerState.activeStickerPackId = activeId;
            navBar.querySelectorAll('.picker-pack-thumb-btn[data-pack-id]').forEach(b => {
                b.classList.toggle('active', b.dataset.packId === activeId);
            });
        }
        persistPickerState(false);
    }, { passive: true });

    // 1. Recent stickers pill (always first in sticky header)
    const recentBtn = document.createElement('button');
    recentBtn.type = 'button';
    recentBtn.className = `picker-pack-thumb-btn picker-pack-recent-btn ${recentStickers.length > 0 ? 'active' : ''}`;
    recentBtn.dataset.packId = '__recent__';
    recentBtn.title = 'Recent Stickers';
    recentBtn.setAttribute('aria-label', 'Recent Stickers');
    recentBtn.textContent = '🕒';
    recentBtn.onclick = (e) => {
        e.stopPropagation();
        activateNavBtn(recentBtn);
        scrollArea.scrollTo({ top: 0, behavior: 'smooth' });
    };
    navBar.appendChild(recentBtn);

    // 2. Pack cover pills
    libraryPacks.forEach((pack, idx) => {
        const stickers = getPackStickersList(pack);
        const cover = stickers[0];
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `picker-pack-thumb-btn ${(recentStickers.length === 0 && idx === 0) ? 'active' : ''}`;
        btn.dataset.packId = pack.id;
        btn.title = pack.name;
        btn.setAttribute('aria-label', pack.name);
        btn.innerHTML = cover
            ? `<img src="${escapeHTML(cover.thumbUrl || window.toDisplayableDriveImageUrl(cover.url, 220))}" alt="${escapeHTML(pack.name)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this, '${escapeHTML(cover.url)}', 220)">`
            : window.getOrionSvg('bookmark', 15);
        btn.onclick = (e) => {
            e.stopPropagation();
            activateNavBtn(btn);
            scrollToSection(pack.id);
        };
        navBar.appendChild(btn);
    });

    // 3. Explore compass button
    const exploreBtn = document.createElement('button');
    exploreBtn.type = 'button';
    exploreBtn.className = 'picker-pack-thumb-btn picker-pack-explore-btn';
    exploreBtn.title = 'Explore Sticker Collections';
    exploreBtn.setAttribute('aria-label', 'Explore Sticker Collections');
    exploreBtn.innerHTML = window.getOrionSvg('compass', 16);
    exploreBtn.onclick = (e) => {
        e.stopPropagation();
        window.closeEmojiPickerPanel?.();
        if (typeof window.openStickerCollectionsModal === 'function') {
            window.openStickerCollectionsModal('explore');
        }
    };
    navBar.appendChild(exploreBtn);

    container.appendChild(navBar);

    // Scrollable grid underneath sticky pack bar
    if (recentStickers.length > 0) {
        const recentSec = document.createElement('div');
        recentSec.className = 'sticker-pack-section';
        recentSec.setAttribute('data-picker-pack-id', '__recent__');
        recentSec.innerHTML = `
            <div class="sticker-pack-header">
                <span class="pack-title-author">🕒 Recent</span>
                <small style="opacity:0.6; font-weight:600;">${recentStickers.length}</small>
            </div>
        `;
        const recentGrid = document.createElement('div');
        recentGrid.className = 'theme-grid sticker-grid';
        recentStickers.forEach((entry) => {
            const matchedPack = (entry.packId && window.stickerPacksCache.get(entry.packId))
                || (entry.id ? findPackByStickerId(entry.id) : null)
                || { id: entry.packId || '', name: entry.label || 'Recent' };
            recentGrid.appendChild(buildPackStickerSendCard({
                id: entry.id || entry.url,
                url: entry.url,
                thumbUrl: entry.thumbUrl || window.toDisplayableDriveImageUrl(entry.url, 220),
                usageCount: 0
            }, matchedPack));
        });
        recentSec.appendChild(recentGrid);
        scrollArea.appendChild(recentSec);
    }

    if (libraryPacks.length === 0 && recentStickers.length === 0) {
        const emptyBox = document.createElement('div');
        emptyBox.style.cssText = 'text-align:center; padding:18px 10px; display:flex; flex-direction:column; align-items:center; gap:10px;';
        emptyBox.innerHTML = `
            <small style="opacity:0.72; line-height:1.45;">Your sticker library has no packs yet.</small>
            <button type="button" class="glass-btn-primary sticker-accent-btn" style="padding:7px 14px; font-size:12px; width:auto;">Explore Collections</button>
        `;
        emptyBox.querySelector('button').onclick = (e) => {
            e.stopPropagation();
            window.closeEmojiPickerPanel?.();
            if (typeof window.openStickerCollectionsModal === 'function') {
                window.openStickerCollectionsModal('explore');
            }
        };
        scrollArea.appendChild(emptyBox);
    } else {
        libraryPacks.forEach(pack => {
            const stickers = getPackStickersList(pack);
            const section = document.createElement('div');
            section.className = 'sticker-pack-section';
            section.setAttribute('data-picker-pack-id', pack.id);

            const header = document.createElement('div');
            header.className = 'sticker-pack-header';
            header.innerHTML = `
                <span class="pack-title-author">${escapeHTML(pack.name)}</span>
                <small style="opacity:0.6; font-weight:600;">${stickers.length}</small>
            `;
            section.appendChild(header);

            const grid = document.createElement('div');
            grid.className = 'theme-grid sticker-grid';
            stickers.forEach(s => {
                grid.appendChild(buildPackStickerSendCard(s, pack));
            });
            section.appendChild(grid);
            scrollArea.appendChild(section);
        });
    }

    container.appendChild(scrollArea);

    if (window.twemoji) twemoji.parse(container);
    hydrateLazyStickerImages(scrollArea);
    if (orionState.mediaPickerMode !== 'reaction') {
        restorePickerScrollState('stickers');
    }
}

const EMOJI_PICKER_POS_STORAGE_KEY = 'orion_emoji_sticker_picker_pos';

let suppressEmojiPickerOutsideClick = false;

function getEmojiPickerAnchorRect() {
    const wrapper = document.getElementById('message-input-wrapper');
    if (wrapper && wrapper.offsetParent !== null) {
        const r = wrapper.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) return r;
    }
    const inputArea = document.querySelector('.glass-input-area, .chat-input-bar');
    if (inputArea) {
        const r = inputArea.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) return r;
    }
    return null;
}

function resetEmojiPickerInlinePosition(pickerEl = document.getElementById('emoji-picker')) {
    if (!pickerEl) return;
    const anchorRect = getEmojiPickerAnchorRect();

    if (window.innerWidth <= 768) {
        pickerEl.style.position = '';
        pickerEl.style.left = '';
        pickerEl.style.right = '';
        pickerEl.style.top = '';
        pickerEl.style.bottom = '';
        return;
    }

    const isBeta = document.body.classList.contains('orion-beta');
    const fallbackW = isBeta ? 440 : 340;
    const fallbackH = isBeta ? 480 : 360;
    const width = pickerEl.offsetWidth > 0 ? pickerEl.offsetWidth : fallbackW;
    const height = pickerEl.offsetHeight > 0 ? pickerEl.offsetHeight : fallbackH;

    pickerEl.style.position = 'fixed';
    pickerEl.style.right = 'auto';
    pickerEl.style.bottom = 'auto';

    const rawX = anchorRect ? (anchorRect.right - width) : (window.innerWidth - width - 20);
    const rawY = anchorRect ? (anchorRect.top - height - 10) : (window.innerHeight - height - 84);
    const clamped = clampEmojiPickerCoordinates(pickerEl, rawX, rawY, fallbackW, fallbackH);
    pickerEl.style.left = `${Math.round(clamped.x)}px`;
    pickerEl.style.top = `${Math.round(clamped.y)}px`;
}

function clampEmojiPickerCoordinates(pickerEl, rawX, rawY, fallbackW = 440, fallbackH = 480) {
    const offsetW = pickerEl ? pickerEl.offsetWidth : 0;
    const offsetH = pickerEl ? pickerEl.offsetHeight : 0;
    const rect = (!offsetW || !offsetH) && pickerEl ? pickerEl.getBoundingClientRect() : null;
    const width = offsetW > 0 ? offsetW : ((rect && rect.width > 0) ? rect.width : fallbackW);
    const height = offsetH > 0 ? offsetH : ((rect && rect.height > 0) ? rect.height : fallbackH);
    const margin = 8;
    const maxX = Math.max(margin, window.innerWidth - width - margin);
    const maxY = Math.max(margin, window.innerHeight - height - margin);
    return {
        x: Math.min(Math.max(margin, rawX), maxX),
        y: Math.min(Math.max(margin, rawY), maxY)
    };
}

function applySavedEmojiPickerPosition(pickerEl = document.getElementById('emoji-picker')) {
    if (!pickerEl) return;
    if (window.innerWidth <= 768) {
        resetEmojiPickerInlinePosition(pickerEl);
        if (typeof window.positionMobileMediaPickerAboveComposer === 'function') {
            window.positionMobileMediaPickerAboveComposer(pickerEl);
        }
        return;
    }
    let saved = null;
    try {
        const raw = localStorage.getItem(EMOJI_PICKER_POS_STORAGE_KEY);
        if (raw) saved = JSON.parse(raw);
    } catch (_) {}

    if (saved && Number.isFinite(Number(saved.x)) && Number.isFinite(Number(saved.y))) {
        pickerEl.style.position = 'fixed';
        pickerEl.style.right = 'auto';
        pickerEl.style.bottom = 'auto';
        const clamped = clampEmojiPickerCoordinates(pickerEl, Number(saved.x), Number(saved.y));
        pickerEl.style.left = `${Math.round(clamped.x)}px`;
        pickerEl.style.top = `${Math.round(clamped.y)}px`;
    } else {
        resetEmojiPickerInlinePosition(pickerEl);
    }
}

window.closeEmojiPickerPanel = function(pickerEl = document.getElementById('emoji-picker')) {
    if (!pickerEl) return;
    // Capture exact scrollTop BEFORE display: none zeroes it (never clobber composer state from reaction mode)
    if (orionState.mediaPickerMode !== 'reaction') {
        const activeTab = orionState.activePickerTab || _orionPickerState.activeTab || 'emojis';
        _orionPickerState.activeTab = activeTab;
        capturePickerScrollState(activeTab, true);
    }
    pickerEl.classList.remove('is-open', 'is-reaction-mode');
    pickerEl.style.display = 'none';
    pickerEl.style.removeProperty('bottom');
    pickerEl.style.removeProperty('max-height');
    pickerEl.style.removeProperty('height');
    orionState.activeReactionMessageId = null;
    orionState.mediaPickerOnSelect = null;
    orionState.mediaPickerMode = 'composer';
    window.Orion?.hideMobileSheetBackdrop?.('emoji-picker');
    window.Orion?.restoreFromBodyMobileSheet?.(pickerEl);
};

window.positionMobileMediaPickerAboveComposer = function(pickerEl = document.getElementById('emoji-picker')) {
    if (!pickerEl || window.innerWidth > 768) return;
    if (orionState.mediaPickerOnSelect) {
        pickerEl.style.removeProperty('bottom');
        pickerEl.style.removeProperty('max-height');
        pickerEl.style.removeProperty('height');
        return;
    }
    const composerEl = document.querySelector('#message-input-wrapper, .composer-input-pill, .composer-wrapper, .glass-input-area');
    const cRect = composerEl ? composerEl.getBoundingClientRect() : null;
    const headerEl = document.querySelector('.chat-header-glass, .chat-header');
    const headerBottom = headerEl ? headerEl.getBoundingClientRect().bottom : 56;
    if (cRect && cRect.height > 0 && cRect.top > 80) {
        const bottomPx = Math.max(12, Math.round(window.innerHeight - cRect.top + 8));
        const maxH = Math.min(380, Math.max(180, Math.round(cRect.top - headerBottom - 16)));
        pickerEl.style.setProperty('bottom', `${bottomPx}px`, 'important');
        pickerEl.style.setProperty('max-height', `${maxH}px`, 'important');
        pickerEl.style.setProperty('height', `${Math.min(Math.round(window.innerHeight * 0.46), maxH)}px`, 'important');
    } else {
        pickerEl.style.removeProperty('bottom');
        pickerEl.style.removeProperty('max-height');
        pickerEl.style.removeProperty('height');
    }
};

// Picker scroll state is initialized inside _orionPickerState above

window.positionEmojiPickerAboveTrigger = function(pickerEl = document.getElementById('emoji-picker'), anchorOverride = null) {
    if (!pickerEl || window.innerWidth <= 768) return;
    if (pickerEl.parentElement !== document.body) {
        document.body.appendChild(pickerEl);
    }
    const isReaction = orionState.mediaPickerMode === 'reaction';
    let trigger = anchorOverride;
    if (trigger && typeof trigger.getBoundingClientRect === 'function') {
        const probe = trigger.getBoundingClientRect();
        if (probe.width === 0 && probe.height === 0) trigger = null;
    }
    if (!trigger && isReaction && orionState.activeReactionMessageId) {
        const msgRow = document.querySelector(`#messages-container [data-msg-id="${orionState.activeReactionMessageId}"]`);
        trigger = msgRow?.querySelector?.('.msg-bubble, .message-bubble') || msgRow || null;
    }
    if (!trigger && !isReaction) {
        trigger = document.getElementById('emoji-btn') || document.getElementById('o2-action-emoji');
    }

    const pad = 12;
    const minTop = isReaction ? 56 : pad;
    const sidebarEl = document.getElementById('glass-sidebar');
    const sidebarRect = sidebarEl ? sidebarEl.getBoundingClientRect() : null;
    const minLeft = (isReaction && sidebarRect && sidebarRect.width > 0 && sidebarRect.right < window.innerWidth - 360)
        ? Math.max(pad, Math.round(sidebarRect.right) + pad)
        : pad;

    const pRect = pickerEl.getBoundingClientRect();
    const pW = pRect.width || 340;
    const pH = pRect.height || 420;
    if (trigger && typeof trigger.getBoundingClientRect === 'function') {
        const tRect = trigger.getBoundingClientRect();
        let left = isReaction ? (tRect.right - pW) : tRect.left;
        if (isReaction && left < minLeft) left = tRect.left;
        let top = tRect.top - pH - 10;
        if (top < minTop) top = Math.min(window.innerHeight - pH - pad, tRect.bottom + 8);
        if (left + pW > window.innerWidth - pad) left = window.innerWidth - pW - pad;
        if (left < minLeft) left = minLeft;
        if (top + pH > window.innerHeight - pad) top = window.innerHeight - pH - pad;
        if (top < minTop) top = minTop;
        pickerEl.style.position = 'fixed';
        pickerEl.style.left = `${Math.round(left)}px`;
        pickerEl.style.top = `${Math.round(top)}px`;
        pickerEl.style.right = 'auto';
        pickerEl.style.bottom = 'auto';
    } else if (isReaction) {
        const left = Math.max(minLeft, Math.round((window.innerWidth + minLeft - pW) / 2));
        const top = Math.max(minTop, Math.round((window.innerHeight - pH) / 2));
        pickerEl.style.position = 'fixed';
        pickerEl.style.left = `${left}px`;
        pickerEl.style.top = `${top}px`;
        pickerEl.style.right = 'auto';
        pickerEl.style.bottom = 'auto';
    }
};

window.openMediaPicker = async function(options = {}) {
    const pickerEl = document.getElementById('emoji-picker');
    if (!pickerEl) return;
    const mode = options.mode === 'reaction' ? 'reaction' : 'composer';
    orionState.mediaPickerMode = mode;
    orionState.activeReactionMessageId = mode === 'reaction' ? (options.messageId || null) : null;
    orionState.mediaPickerOnSelect = typeof options.onSelect === 'function' ? options.onSelect : null;
    await window.openEmojiPickerPanel(pickerEl, options.anchorEl || null);
};

window.openEmojiPickerPanel = async function(pickerEl = document.getElementById('emoji-picker'), anchorEl = null) {
    if (!pickerEl) return;
    pickerEl.classList.add('orion-media-picker');

    // Avoid closing an open Settings modal when opening reaction picker from Settings!
    if (!orionState.mediaPickerOnSelect) {
        window.Orion?.closeAllMobileOverlays?.('emoji-picker');
    }

    // Bind passive scroll memory once per non-stickers tab content element (stickers binds inner .picker-stickers-scroll)
    ['emojis', 'gifs'].forEach((tKey) => {
        const el = document.getElementById(`picker-tab-content-${tKey}`);
        if (el && el.dataset.scrollMemoBound !== '1') {
            el.dataset.scrollMemoBound = '1';
            el.addEventListener('scroll', () => {
                if (orionState.mediaPickerMode === 'reaction') return;
                _orionPickerState.scrollTopByTab[tKey] = Math.max(0, Math.round(el.scrollTop || 0));
                persistPickerState(false);
            }, { passive: true });
        }
    });

    const isMobile = window.innerWidth <= 768;
    // Always portal to document.body so picker sits above Members panel & modals cleanly
    if (pickerEl.parentElement !== document.body) {
        document.body.appendChild(pickerEl);
    }

    if (isMobile) {
        const hadKeyboard = document.body.classList.contains('mobile-keyboard-open') ||
            document.activeElement === document.getElementById('message-input');
        await dismissKeyboard();
        if (hadKeyboard) {
            await new Promise(resolve => setTimeout(resolve, 90));
        }
        // Explicitly do NOT cover the mobile picker with a backdrop overlay
        window.Orion?.hideMobileSheetBackdrop?.();
        pickerEl.classList.add('orion-mobile-sheet', 'is-open');
        pickerEl.style.left = '';
        pickerEl.style.right = '';
        pickerEl.style.top = '';
        pickerEl.style.bottom = '';
        pickerEl.style.transform = '';
        pickerEl.style.transition = '';
        window.positionMobileMediaPickerAboveComposer(pickerEl);
        window.Orion?.pushMobileNavState?.('emoji-picker');
    } else {
        pickerEl.classList.remove('orion-mobile-sheet', 'is-open');
        pickerEl.style.removeProperty('bottom');
        pickerEl.style.removeProperty('max-height');
        pickerEl.style.removeProperty('height');
    }

    await renderEmojiPicker();
    pickerEl.style.display = 'flex';
    pickerEl.style.pointerEvents = 'auto';
    if (!isMobile) {
        const isReaction = orionState.mediaPickerMode === 'reaction';
        const hasSavedPos = !isReaction && !anchorEl && Boolean(localStorage.getItem(EMOJI_PICKER_POS_STORAGE_KEY));
        if (hasSavedPos) {
            applySavedEmojiPickerPosition(pickerEl);
        } else {
            window.positionEmojiPickerAboveTrigger(pickerEl, anchorEl);
        }
    }
    if (orionState.mediaPickerMode !== 'reaction') {
        restorePickerScrollState(_orionPickerState.activeTab || orionState.activePickerTab || 'emojis');
    }
};

if (emojiBtn && emojiPicker) {
    emojiPicker.classList.add('orion-media-picker');

    emojiBtn.onclick = async (e) => {
        e.stopPropagation();
        const isOpen = emojiPicker.style.display !== 'none' && Boolean(emojiPicker.style.display);
        if (!isOpen || orionState.mediaPickerMode === 'reaction') {
            await window.openMediaPicker({ mode: 'composer', anchorEl: emojiBtn });
        } else {
            window.closeEmojiPickerPanel(emojiPicker);
        }
    };

    document.addEventListener('click', (e) => {
        if (suppressEmojiPickerOutsideClick) return;
        if (!emojiPicker || emojiPicker.style.display === 'none' || !emojiPicker.style.display) return;
        const target = e.target;
        if (target && target.closest && target.closest('#emoji-picker, .orion-media-picker, #emoji-btn, #o2-action-emoji, .reaction-picker-trigger')) {
            return;
        }
        window.closeEmojiPickerPanel(emojiPicker);
    });

    // Prevent clicks inside the picker from closing it (except explicit item handlers)
    emojiPicker.addEventListener('click', (e) => e.stopPropagation());

    const dragHandle = document.getElementById('emoji-picker-drag-handle');
    if (dragHandle) {
        let dragState = null;

        dragHandle.addEventListener('pointerdown', (e) => {
            if (window.innerWidth <= 768) return;
            if (e.pointerType === 'mouse' && e.button !== 0) return;
            if (e.target && e.target.closest && e.target.closest('button, input, a, .glider-tab')) return;

            e.preventDefault();
            e.stopPropagation();

            const rect = emojiPicker.getBoundingClientRect();
            emojiPicker.style.position = 'fixed';
            emojiPicker.style.left = `${Math.round(rect.left)}px`;
            emojiPicker.style.top = `${Math.round(rect.top)}px`;
            emojiPicker.style.right = 'auto';
            emojiPicker.style.bottom = 'auto';
            emojiPicker.classList.add('is-dragging');

            dragState = {
                startX: e.clientX,
                startY: e.clientY,
                origLeft: rect.left,
                origTop: rect.top,
                width: rect.width,
                height: rect.height,
                moved: false
            };
        });

        window.addEventListener('pointermove', (e) => {
            if (!dragState) return;
            const dx = e.clientX - dragState.startX;
            const dy = e.clientY - dragState.startY;
            if (Math.abs(dx) > 2 || Math.abs(dy) > 2) dragState.moved = true;
            const clamped = clampEmojiPickerCoordinates(
                emojiPicker,
                dragState.origLeft + dx,
                dragState.origTop + dy,
                dragState.width,
                dragState.height
            );
            emojiPicker.style.left = `${Math.round(clamped.x)}px`;
            emojiPicker.style.top = `${Math.round(clamped.y)}px`;
        });

        const finishPickerDrag = () => {
            if (!dragState) return;
            const wasMoved = dragState.moved;
            dragState = null;
            emojiPicker.classList.remove('is-dragging');

            const rect = emojiPicker.getBoundingClientRect();
            const clamped = clampEmojiPickerCoordinates(emojiPicker, rect.left, rect.top, rect.width, rect.height);
            emojiPicker.style.left = `${Math.round(clamped.x)}px`;
            emojiPicker.style.top = `${Math.round(clamped.y)}px`;

            try {
                localStorage.setItem(EMOJI_PICKER_POS_STORAGE_KEY, JSON.stringify({
                    x: Math.round(clamped.x),
                    y: Math.round(clamped.y)
                }));
            } catch (_) {}

            if (wasMoved) {
                suppressEmojiPickerOutsideClick = true;
                setTimeout(() => { suppressEmojiPickerOutsideClick = false; }, 0);
            }
        };

        window.addEventListener('pointerup', finishPickerDrag);
        window.addEventListener('pointercancel', finishPickerDrag);

        dragHandle.addEventListener('dblclick', (e) => {
            e.preventDefault();
            e.stopPropagation();
            try { localStorage.removeItem(EMOJI_PICKER_POS_STORAGE_KEY); } catch (_) {}
            resetEmojiPickerInlinePosition(emojiPicker);
        });
    }

    const repositionOpenEmojiPicker = () => {
        if (emojiPicker.style.display !== 'none' && window.getComputedStyle(emojiPicker).display !== 'none') {
            applySavedEmojiPickerPosition(emojiPicker);
        }
    };

    window.addEventListener('resize', repositionOpenEmojiPicker);
    if (window.visualViewport) {
        window.visualViewport.addEventListener('resize', repositionOpenEmojiPicker);
    }
}

const closePackPreviewBtn = document.getElementById('close-pack-preview-modal');

if (closePackPreviewBtn) {
    closePackPreviewBtn.onclick = () => {
        closeAnimatedModal(document.getElementById('sticker-pack-preview-modal'));
        orionState.currentPackPreviewId = null;
    };
}

const closeCreatePackBtn = document.getElementById('close-create-pack-modal');

if (closeCreatePackBtn) {
    closeCreatePackBtn.onclick = () => {
        closeAnimatedModal(document.getElementById('create-pack-modal'));
        document.getElementById('new-pack-name-input').value = '';
    };
}

const confirmCreatePackBtn = document.getElementById('confirm-create-pack-btn');

if (confirmCreatePackBtn) {
    confirmCreatePackBtn.onclick = async () => {
        const input = document.getElementById('new-pack-name-input');
        const name = input ? input.value.trim().substring(0, 28) : '';
        if (!name) {
            showNotification("Please enter a collection name.", "info");
            return;
        }
        const packId = await createStickerPack(name);
        if (packId) {
            closeAnimatedModal(document.getElementById('create-pack-modal'));
            input.value = '';
            stickerCollectionsTab = 'packs';
            stickerEditingPackId = packId;
            refreshAllOpenStickerViews();
        }
    };
}

const promoBanner = document.getElementById('premium-promo-banner');

document.getElementById('close-premium-banner').onclick = (e) => {
    e.stopPropagation();
    if (promoBanner) promoBanner.style.display = 'none';
    localStorage.setItem('premiumBannerClosedAt', Date.now().toString());
};

document.getElementById('open-payment-modal-btn').onclick = () => {
    document.getElementById('payment-modal').style.display = 'flex';
};

document.getElementById('close-payment-modal').onclick = () => {
    closeAnimatedModal(document.getElementById('payment-modal'));
};

window.submitAdminRequest = async function() {
    const user = auth.currentUser;
    if (!user) return;

    const submitBtn = document.getElementById('submit-admin-request-btn');
    const noteInput = document.getElementById('payment-request-note');
    const note = noteInput ? noteInput.value.trim() : "";
    const rawUsername = window.currentUserData?.username ||
        window.currentUserData?.displayName ||
        (window.currentUserData ? getDisplayName(window.currentUserData) : null) ||
        user.displayName ||
        (user.email ? user.email.split('@')[0] : null) ||
        "Unknown";
    const username = String(rawUsername).substring(0, 15);

    if (submitBtn) submitBtn.disabled = true;
    try {
        const reqRef = push(ref(db, 'adminRequests'));
        await set(reqRef, {
            uid: user.uid,
            username: username,
            type: 'payment',
            note: note || "Requested to contact admin regarding payment.",
            status: 'pending',
            timestamp: Date.now()
        });
        if (noteInput) noteInput.value = '';
        if (typeof showNotification === 'function') {
            showNotification("Request sent! An admin will contact you shortly.", "success");
        }
        const paymentModal = document.getElementById('payment-modal');
        if (paymentModal && paymentModal.style.display !== 'none') {
            closeAnimatedModal(paymentModal);
        }
    } catch (err) {
        console.error("[AdminRequest] Failed:", err);
        if (typeof showNotification === 'function') {
            showNotification("Failed to send request.", "error");
        }
    } finally {
        if (submitBtn) submitBtn.disabled = false;
    }
};

(function () {
    const input = document.getElementById('sidebar-search-input');
    const hintBtn = document.getElementById('sidebar-quick-switcher-hint');
    if (hintBtn) {
        hintBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            window.openOrionQuickSwitcher?.();
        });
    }
    if (!input) return;
    const apply = () => {
        const q = input.value.trim().toLowerCase();
        ['friends-list', 'chats-list'].forEach(id => {
            const list = document.getElementById(id);
            if (!list) return;
            Array.from(list.children).forEach(el => {
                el.style.display = (!q || el.textContent.toLowerCase().includes(q)) ? '' : 'none';
            });
        });
    };
    input.addEventListener('input', apply);
    new MutationObserver(() => { if (input.value) apply(); })
        .observe(document.getElementById('app-container'), { childList: true, subtree: true });
})();

new MutationObserver((mutations) => {
    for (const m of mutations) {
        const el = m.target;
        if (el.classList && el.classList.contains('modal') &&
            el.style.display === 'flex' &&
            !el.classList.contains('modal-visible') &&
            !el.classList.contains('modal-closing')) {
            requestAnimationFrame(() => el.classList.add('modal-visible'));
        }
    }
}).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['style'] });

window.o2FriendsStore = window.o2FriendsStore || new Map();

(function initOrionBetaRedesign() {
    let paletteItems = [];
    let paletteActiveIdx = 0;
    let o2FriendsFilter = 'online';

    function closeBetaCommandPalette() {
        const overlay = document.getElementById('beta-command-palette');
        if (!overlay) return;
        overlay.style.display = 'none';
        overlay.setAttribute('aria-hidden', 'true');
    }

    function setO2RailActive(key) {
        document.querySelectorAll('#o2-rail .o2-rail-btn').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.rail === key);
        });
    }
    window.setO2RailActive = setO2RailActive;

    function setO2FriendsTab(tab) {
        o2FriendsFilter = tab;
        document.querySelectorAll('[data-o2-friends-tab]').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.o2FriendsTab === tab);
        });
        const addPanel = document.getElementById('o2-add-friend-panel');
        if (addPanel) {
            addPanel.style.display = tab === 'add' ? 'flex' : 'none';
        }
        renderO2FriendsView();
    }

    function renderO2FriendsView() {
        const listEl = document.getElementById('o2-friends-list');
        if (!listEl) return;
        listEl.innerHTML = '';

        const entries = Array.from(window.o2FriendsStore.entries()).map(([uid, u]) => ({
            uid,
            user: u,
            name: (getDisplayName(u) || 'User').substring(0, 15),
            online: u?.status === 'online'
        })).sort((a, b) => {
            if (a.online !== b.online) return a.online ? -1 : 1;
            return a.name.localeCompare(b.name);
        });

        const filtered = o2FriendsFilter === 'online'
            ? entries.filter(e => e.online)
            : entries;

        if (filtered.length === 0) {
            const msg = o2FriendsFilter === 'online'
                ? 'No friends are online right now.'
                : 'No friends yet — use Add Friend above to connect.';
            listEl.innerHTML = `<div class="o2-friends-empty">${msg}</div>`;
            return;
        }

        const myUid = auth.currentUser?.uid;
        filtered.forEach(({ uid, user, name, online }) => {
            const row = document.createElement('div');
            row.className = 'o2-friend-row';
            const safeO2Pic = user.profilePic ? window.toDisplayableDriveImageUrl(user.profilePic) : '';
            const avatarInner = safeO2Pic
                ? `<img src="${escapeHTML(safeO2Pic)}" alt="${escapeHTML(name)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)">`
                : `<span class="orion-ui-icon">${window.getOrionSvg('user', 18)}</span>`;

            row.innerHTML = `
                <div class="o2-friend-main">
                    <div class="o2-friend-avatar">
                        ${avatarInner}
                        <span class="o2-friend-dot ${online ? 'online' : ''}"></span>
                    </div>
                    <div class="o2-friend-meta">
                        <strong>${escapeHTML(name)}</strong>
                        <span>${online ? 'Online' : 'Offline'}</span>
                    </div>
                </div>
                <div class="o2-friend-actions">
                    <button type="button" class="o2-friend-act-btn o2-fr-msg" title="Message" aria-label="Message ${escapeHTML(name)}">
                        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg>
                    </button>
                    <button type="button" class="o2-friend-act-btn o2-fr-prof" title="Profile" aria-label="View profile">
                        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>
                    </button>
                    <button type="button" class="o2-friend-act-btn danger o2-fr-rem" title="Remove friend" aria-label="Remove friend">
                        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="8.5" cy="7" r="4"></circle><line x1="18" y1="11" x2="23" y2="11"></line></svg>
                    </button>
                </div>
            `;

            row.querySelector('.o2-fr-msg').onclick = () => {
                if (!myUid) return;
                document.body.classList.remove('o2-view-friends');
                setO2RailActive('chats');
                startChat(myUid, uid, name);
            };
            row.querySelector('.o2-fr-prof').onclick = () => showUserProfile(uid);
            row.querySelector('.o2-fr-rem').onclick = () => {
                if (myUid) removeFriend(myUid, uid);
            };

            listEl.appendChild(row);
        });
        if (window.twemoji) twemoji.parse(listEl);
    }
    window.renderO2FriendsView = renderO2FriendsView;

    function openO2FriendsView(initialTab = 'online') {
        document.body.classList.remove('o2-view-customization');
        document.body.classList.remove('o2-view-stickers');
        document.body.classList.add('o2-view-friends');
        setO2RailActive('friends');
        setO2FriendsTab(initialTab);
        if (typeof closeSidebarDrawer === 'function') closeSidebarDrawer();
        window.Orion?.pushMobileNavState?.('o2-view-friends');
    }

    function syncMobileRailPlacement() {
        const rail = document.getElementById('o2-rail');
        const appContainer = document.getElementById('app-container');
        const sidebar = document.getElementById('glass-sidebar');
        const footerStack = document.getElementById('sidebar-footer-stack');
        if (!rail || !appContainer || !sidebar || !footerStack) return;
        const isMobile = window.innerWidth <= 768;
        if (isMobile) {
            if (rail.parentElement !== footerStack) {
                footerStack.insertBefore(rail, footerStack.firstElementChild);
            }
        } else {
            if (rail.parentElement !== appContainer || rail.nextElementSibling !== sidebar) {
                appContainer.insertBefore(rail, sidebar);
            }
        }
    }
    window.syncMobileRailPlacement = syncMobileRailPlacement;
    if (!window._orionRailResizeBound) {
        window._orionRailResizeBound = true;
        window.addEventListener('resize', syncMobileRailPlacement, { passive: true });
    }

    function initMainUiLayout() {
        document.body.classList.add('orion-beta');
        syncMobileRailPlacement();
        const collapsed = localStorage.getItem('orion_beta_members_collapsed') === '1';
        document.body.classList.toggle('orion-beta-members-collapsed', collapsed);
        const railKey = document.body.classList.contains('o2-view-stickers')
            ? 'stickers'
            : (document.body.classList.contains('o2-view-customization')
                ? 'customization'
                : (document.body.classList.contains('o2-view-friends') ? 'friends' : 'chats'));
        setO2RailActive(railKey);
        renderO2FriendsView();
        if (railKey === 'stickers' && typeof window.renderStickerCollectionsUI === 'function') {
            window.renderStickerCollectionsUI(document.getElementById('o2-stickers-root'));
        }
        applyUiPrefs();
        syncUiPrefToggles();
        if (typeof window.positionReplyPreview === 'function') {
            window.positionReplyPreview();
            setTimeout(window.positionReplyPreview, 240);
        }
    }

    // Rail navigation handlers
    const railChats = document.getElementById('o2-rail-chats');
    if (railChats) {
        railChats.onclick = () => {
            const wasFriends = document.body.classList.contains('o2-view-friends');
            const wasCustom = document.body.classList.contains('o2-view-customization');
            const wasStickers = document.body.classList.contains('o2-view-stickers');
            document.body.classList.remove('o2-view-friends');
            document.body.classList.remove('o2-view-customization');
            document.body.classList.remove('o2-view-stickers');
            setO2RailActive('chats');
            if ((wasFriends || wasCustom || wasStickers) && typeof window.markCurrentChatAsReadIfActive === 'function') {
                window.markCurrentChatAsReadIfActive();
            }
            // On mobile, the primary nav sits inside the left sidebar drawer footer — keep it smoothly open
        };
    }
    const railFriends = document.getElementById('o2-rail-friends');
    if (railFriends) {
        railFriends.onclick = () => openO2FriendsView(o2FriendsFilter);
    }
    const railStickers = document.getElementById('o2-rail-stickers-btn');
    if (railStickers) {
        railStickers.onclick = () => {
            if (typeof window.openStickersHub === 'function') {
                window.openStickersHub();
            }
        };
    }
    const railCustomization = document.getElementById('o2-rail-customization-btn');
    if (railCustomization) {
        railCustomization.onclick = () => {
            if (typeof window.openCustomizationHub === 'function') {
                window.openCustomizationHub('appearance');
            }
        };
    }
    const railSearch = document.getElementById('o2-rail-search');
    if (railSearch) {
        railSearch.onclick = (e) => {
            e.stopPropagation();
            if (typeof closeSidebarDrawer === 'function') closeSidebarDrawer();
            if (typeof window.openOrionQuickSwitcher === 'function') {
                window.openOrionQuickSwitcher();
            } else {
                openBetaCommandPalette();
            }
        };
    }
    const railAdmin = document.getElementById('o2-rail-admin');
    if (railAdmin) {
        railAdmin.onclick = () => {
            if (typeof closeSidebarDrawer === 'function') closeSidebarDrawer();
            if (typeof openAdminPanelModal === 'function') openAdminPanelModal();
        };
    }

    // Sidebar + popover handlers
    const plusBtn = document.getElementById('o2-sidebar-plus-btn');
    const createPopover = document.getElementById('o2-sidebar-create-popover');
    if (plusBtn && createPopover) {
        plusBtn.onclick = (e) => {
            e.stopPropagation();
            const isOpen = createPopover.style.display === 'flex';
            createPopover.style.display = isOpen ? 'none' : 'flex';
        };
        document.addEventListener('click', (e) => {
            if (!e.target.closest('#o2-sidebar-create-popover') && !e.target.closest('#o2-sidebar-plus-btn')) {
                createPopover.style.display = 'none';
            }
        });
    }
    const popNewGroup = document.getElementById('o2-pop-new-group');
    if (popNewGroup) {
        popNewGroup.onclick = () => {
            if (createPopover) createPopover.style.display = 'none';
            document.getElementById('open-creation-modal')?.click();
        };
    }
    const popAddFriend = document.getElementById('o2-pop-add-friend');
    if (popAddFriend) {
        popAddFriend.onclick = () => {
            if (createPopover) createPopover.style.display = 'none';
            openO2FriendsView('add');
            requestAnimationFrame(() => document.getElementById('o2-inline-friend-code')?.focus());
        };
    }

    // Friends view filters & inline add friend
    document.querySelectorAll('[data-o2-friends-tab]').forEach(btn => {
        btn.onclick = () => {
            setO2FriendsTab(btn.dataset.o2FriendsTab);
            if (btn.dataset.o2FriendsTab === 'add') {
                requestAnimationFrame(() => document.getElementById('o2-inline-friend-code')?.focus());
            }
        };
    });
    const o2RequestsBtn = document.getElementById('o2-friends-requests-btn');
    if (o2RequestsBtn) {
        o2RequestsBtn.onclick = () => openAnimatedModal(document.getElementById('friend-requests-modal'));
    }
    const inlineAddBtn = document.getElementById('o2-inline-add-friend-btn');
    const inlineCodeInput = document.getElementById('o2-inline-friend-code');
    if (inlineAddBtn && inlineCodeInput) {
        const submitInline = async () => {
            const ok = await sendFriendRequestByCode(inlineCodeInput.value);
            if (ok) inlineCodeInput.value = '';
        };
        inlineAddBtn.onclick = submitInline;
        inlineCodeInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                submitInline();
            }
        });
    }
    const inlineQrBtn = document.getElementById('o2-inline-qr-btn');
    if (inlineQrBtn) {
        inlineQrBtn.onclick = () => openAnimatedModal(document.getElementById('add-friend-modal'));
    }

    // Inline Composer Action Buttons (File/Media & Camera live solely in the + menu)
    // setupComposerCountdownPicker moved to js/commands.js
    document.getElementById('o2-action-emoji')?.addEventListener('click', async (e) => {
        e.stopPropagation();
        const picker = document.getElementById('emoji-picker');
        if (!picker) return;
        const isOpen = picker.style.display !== 'none' && Boolean(picker.style.display);
        if (!isOpen || orionState.mediaPickerMode === 'reaction') {
            if (typeof window.openMediaPicker === 'function') {
                await window.openMediaPicker({ mode: 'composer', anchorEl: e.currentTarget });
            } else if (typeof window.openEmojiPickerPanel === 'function') {
                await window.openEmojiPickerPanel(picker);
            } else {
                await renderEmojiPicker();
                picker.style.display = 'flex';
            }
        } else {
            window.closeEmojiPickerPanel?.(picker);
        }
    });

    const dtrChangeBtn = document.getElementById('double-tap-reaction-change-btn');
    if (dtrChangeBtn) {
        dtrChangeBtn.onclick = async (e) => {
            e.stopPropagation();
            if (typeof window.openMediaPicker === 'function') {
                await window.openMediaPicker({
                    mode: 'reaction',
                    anchorEl: dtrChangeBtn,
                    onSelect: async (choice) => {
                        await window.setDoubleTapReaction?.(choice);
                        showNotification?.('Double-tap reaction updated!', 'success');
                    }
                });
            }
        };
    }
    const dtrResetBtn = document.getElementById('double-tap-reaction-reset-btn');
    if (dtrResetBtn) {
        dtrResetBtn.onclick = async (e) => {
            e.stopPropagation();
            await window.resetDoubleTapReaction?.();
        };
    }
    window.syncDoubleTapReactionSettingsUI?.();

    // Notification Settings
    document.getElementById('toggle-native-msg-alerts')?.addEventListener('change', (e) => {
        saveNativeNotifPrefs({ messageAlerts: Boolean(e.target.checked) });
    });
    document.getElementById('toggle-native-game-alerts')?.addEventListener('change', (e) => {
        saveNativeNotifPrefs({ gameAlerts: Boolean(e.target.checked) });
    });
    document.getElementById('toggle-native-other-chats')?.addEventListener('change', (e) => {
        saveNativeNotifPrefs({ notifyOtherChats: Boolean(e.target.checked) });
    });
    document.getElementById('btn-send-test-notif')?.addEventListener('click', async () => {
        const ln = window.Orion?.native?.localNotifications;
        if (!ln || !ln.isAvailable()) {
            showNotification?.('Install the Android app to test system notifications.', 'info');
            syncNativeNotifPermissionStatus();
            return;
        }
        await ln.ensureChannels();
        let perm = await ln.checkPermissions();
        if (perm?.display !== 'granted') {
            perm = await ln.requestPermissions();
        }
        await syncNativeNotifPermissionStatus();
        if (perm?.display !== 'granted') {
            showNotification?.('Notification permission denied — enable in System Settings.', 'error');
            return;
        }
        const ok = await ln.schedule({
            id: ln.makeNotifId(`orion_test_${Date.now()}`),
            title: 'Orion',
            body: 'Notifications are working!',
            channelId: 'orion_messages',
            extra: { kind: 'test' }
        });
        showNotification?.(ok ? 'Test notification sent!' : 'Could not schedule test notification.', ok ? 'success' : 'error');
    });
    syncNativeNotifPermissionStatus();

    const sidebarSettingsBtn = document.getElementById('beta-sidebar-settings-btn');
    if (sidebarSettingsBtn) {
        sidebarSettingsBtn.onclick = (e) => {
            e.stopPropagation();
            if (typeof closeSidebarDrawer === 'function') closeSidebarDrawer();
            if (typeof openPremiumPanelModal === 'function') openPremiumPanelModal('account');
        };
    }

    function toggleBetaMembersDrawer() {
        if (window.innerWidth <= 768) {
            const willOpen = !document.body.classList.contains('members-open');
            if (willOpen) {
                window.Orion?.closeAllMobileOverlays?.('chat-members-sidebar');
                dismissKeyboard();
                window.Orion?.pushMobileNavState?.('chat-members-sidebar');
            }
            document.body.classList.toggle('members-open', willOpen);
        } else {
            const nextCollapsed = !document.body.classList.contains('orion-beta-members-collapsed');
            document.body.classList.toggle('orion-beta-members-collapsed', nextCollapsed);
            try {
                localStorage.setItem('orion_beta_members_collapsed', nextCollapsed ? '1' : '0');
            } catch (_) {}
        }
        if (typeof window.positionReplyPreview === 'function') {
            window.positionReplyPreview();
            setTimeout(window.positionReplyPreview, 240);
        }
    }

    const betaMembersToggleBtn = document.getElementById('beta-members-toggle-btn');
    if (betaMembersToggleBtn) {
        betaMembersToggleBtn.onclick = (e) => {
            e.stopPropagation();
            toggleBetaMembersDrawer();
        };
    }

    function getChatDisplayTitleForPalette(chatId, chat) {
        const linkEl = document.getElementById(`link-${chatId}`);
        const domTitle = linkEl ? linkEl.querySelector('.chat-info strong')?.textContent?.trim() : '';
        if (domTitle) return domTitle;
        if (chatId === 'channel_orion_updates') return 'Orion Updates';
        if (chatId === 'channel_bug_reports') return 'Bugs & Suggestions';
        return chat?.title || chat?.name || 'Chat';
    }

    function buildCommandPaletteItems(query) {
        const q = (query || '').trim().toLowerCase();
        const items = [];

        const chatEntries = Array.from(allChatsStore.entries()).map(([chatId, chat]) => {
            const title = getChatDisplayTitleForPalette(chatId, chat);
            const isSaved = isSavedMessagesChatId(chatId);
            const isChannel = !isSaved && (chat.isChannel === true || chat.type === 'channel' || chat.isSystem === true || isSystemChannelId(chatId));
            const isGroup = !isSaved && !isChannel && (chat.isGroup === true || !!chat.groupId);
            const kind = isSaved ? 'Notes' : (isChannel ? 'Channel' : (isGroup ? 'Group' : 'DM'));
            const icon = isSaved
                ? window.getOrionSvg('bookmark', 15)
                : (isChannel
                    ? window.getOrionSvg('megaphone', 15)
                    : (isGroup ? window.getOrionSvg('hash', 15) : window.getOrionSvg('message', 15)));
            return {
                section: 'Conversations',
                id: chatId,
                title,
                meta: chat.isUnread ? `${kind} • Unread` : kind,
                icon,
                searchText: `${title} ${kind} ${chat.groupTitle || ''}`.toLowerCase(),
                run: () => openChat(chatId, title)
            };
        }).sort((a, b) => {
            if (isSavedMessagesChatId(a.id) !== isSavedMessagesChatId(b.id)) {
                return isSavedMessagesChatId(a.id) ? -1 : 1;
            }
            return a.title.localeCompare(b.title);
        });

        chatEntries.forEach(item => {
            if (!q || item.searchText.includes(q)) items.push(item);
        });

        const actions = [];
        if (orionState.currentChatId && !isSystemChannelId(orionState.currentChatId) && !isSavedMessagesChatId(orionState.currentChatId)) {
            actions.push(
                { section: 'Actions', title: 'Launch Spy', meta: 'Game', icon: window.getOrionSvg('search', 15), run: () => setupGameLobby('spy') },
                { section: 'Actions', title: 'Launch Doodle Dash', meta: 'Game', icon: window.getOrionSvg('palette', 15), run: () => setupGameLobby('doodle') },
                { section: 'Actions', title: 'Launch Word Rush', meta: 'Game', icon: window.getOrionSvg('fileText', 15), run: () => setupGameLobby('wordle') },
                { section: 'Actions', title: 'Launch World Flags', meta: 'Game', icon: window.getOrionSvg('flag', 15), run: () => setupGameLobby('flags') }
            );
            const betaMembersBtn = document.getElementById('beta-members-toggle-btn');
            if (betaMembersBtn && betaMembersBtn.dataset.eligible === '1') {
                actions.push({ section: 'Actions', title: 'Toggle Members Panel', meta: 'View', icon: window.getOrionSvg('users', 15), run: () => toggleBetaMembersDrawer() });
            }
        }
        actions.push(
            { section: 'Actions', title: 'Open Friends Hub', meta: 'Social', icon: window.getOrionSvg('users', 15), run: () => openO2FriendsView('online') },
            { section: 'Actions', title: 'Open Stickers', meta: 'Packs & Explore', icon: window.getOrionSvg('sparkles', 15), run: () => { if (typeof window.openStickersHub === 'function') window.openStickersHub('library'); } },
            { section: 'Actions', title: 'Open Customization', meta: 'Themes & Nameplates', icon: window.getOrionSvg('palette', 15), run: () => { if (typeof window.openCustomizationHub === 'function') window.openCustomizationHub('appearance'); } },
            { section: 'Actions', title: 'Submit Bug or Suggestion', meta: 'Bugs & Suggestions', icon: window.getOrionSvg('bug', 15), run: () => { if (typeof window.openBugSuggestionModal === 'function') window.openBugSuggestionModal(); } },
            { section: 'Actions', title: 'Open Settings', meta: 'Preferences', icon: window.getOrionSvg('gear', 15), run: () => openPremiumPanelModal('account') }
        );

        actions.forEach(act => {
            if (!q || `${act.title} ${act.meta}`.toLowerCase().includes(q)) items.push(act);
        });

        return items;
    }

    function renderCommandPaletteResults(query) {
        const resultsEl = document.getElementById('beta-cmd-results');
        if (!resultsEl) return;
        paletteItems = buildCommandPaletteItems(query);
        if (paletteActiveIdx >= paletteItems.length) paletteActiveIdx = 0;

        resultsEl.innerHTML = '';
        if (paletteItems.length === 0) {
            resultsEl.innerHTML = '<div class="o2-command-empty">No matching conversations or actions.</div>';
            return;
        }

        let lastSection = '';
        paletteItems.forEach((item, idx) => {
            if (item.section !== lastSection) {
                lastSection = item.section;
                const sec = document.createElement('div');
                sec.className = 'o2-command-section';
                sec.textContent = item.section;
                resultsEl.appendChild(sec);
            }
            const row = document.createElement('div');
            row.className = 'o2-command-item' + (idx === paletteActiveIdx ? ' active' : '');
            row.dataset.idx = String(idx);
            row.innerHTML = `
                <div class="o2-command-item-left">
                    <span class="orion-ui-icon">${item.icon}</span>
                    <span class="o2-command-item-title">${escapeHTML(item.title)}</span>
                </div>
                <span class="o2-command-item-meta">${escapeHTML(item.meta)}</span>
            `;
            row.onmouseenter = () => {
                paletteActiveIdx = idx;
                resultsEl.querySelectorAll('.o2-command-item').forEach((el, i) => el.classList.toggle('active', i === idx));
            };
            row.onclick = () => {
                closeBetaCommandPalette();
                item.run();
            };
            resultsEl.appendChild(row);
        });
    }

    function openBetaCommandPalette() {
        const appEl = document.getElementById('app-container');
        if (!appEl || appEl.style.display === 'none') return;
        const overlay = document.getElementById('beta-command-palette');
        const input = document.getElementById('beta-cmd-input');
        if (!overlay || !input) return;

        paletteActiveIdx = 0;
        input.value = '';
        renderCommandPaletteResults('');
        overlay.style.display = 'flex';
        overlay.setAttribute('aria-hidden', 'false');
        requestAnimationFrame(() => input.focus());
    }

    const quickSearchBtn = document.getElementById('beta-quick-search-btn');
    if (quickSearchBtn) {
        quickSearchBtn.onclick = (e) => {
            e.stopPropagation();
            if (typeof closeSidebarDrawer === 'function') closeSidebarDrawer();
            if (typeof window.openOrionQuickSwitcher === 'function') {
                window.openOrionQuickSwitcher();
            } else {
                openBetaCommandPalette();
            }
        };
    }

    const cmdOverlay = document.getElementById('beta-command-palette');
    const cmdInput = document.getElementById('beta-cmd-input');
    if (cmdOverlay) {
        cmdOverlay.addEventListener('click', (e) => {
            if (e.target === cmdOverlay) closeBetaCommandPalette();
        });
    }
    if (cmdInput) {
        cmdInput.addEventListener('input', () => {
            paletteActiveIdx = 0;
            renderCommandPaletteResults(cmdInput.value);
        });
        cmdInput.addEventListener('keydown', (e) => {
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                if (paletteItems.length > 0) {
                    paletteActiveIdx = (paletteActiveIdx + 1) % paletteItems.length;
                    const rows = document.querySelectorAll('#beta-cmd-results .o2-command-item');
                    rows.forEach((el, i) => el.classList.toggle('active', i === paletteActiveIdx));
                    rows[paletteActiveIdx]?.scrollIntoView({ block: 'nearest' });
                }
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                if (paletteItems.length > 0) {
                    paletteActiveIdx = (paletteActiveIdx - 1 + paletteItems.length) % paletteItems.length;
                    const rows = document.querySelectorAll('#beta-cmd-results .o2-command-item');
                    rows.forEach((el, i) => el.classList.toggle('active', i === paletteActiveIdx));
                    rows[paletteActiveIdx]?.scrollIntoView({ block: 'nearest' });
                }
            } else if (e.key === 'Enter') {
                e.preventDefault();
                const chosen = paletteItems[paletteActiveIdx];
                if (chosen) {
                    closeBetaCommandPalette();
                    chosen.run();
                }
            } else if (e.key === 'Escape') {
                e.preventDefault();
                closeBetaCommandPalette();
            }
        });
    }

    initMainUiLayout();
})();

// Register callbacks for upstream modules
Orion.fn.handleUrlJoin = handleUrlJoin;
Orion.fn.dismissKeyboard = dismissKeyboard;
Orion.fn.detachAdminRequestsListener = detachAdminRequestsListener;
Orion.fn.openChat = openChat;
Orion.fn.startChat = startChat;
Orion.fn.closeSidebarDrawer = closeSidebarDrawer;
Orion.fn.syncGroupMemberCount = syncGroupMemberCount;
Orion.fn.sendPushNotification = sendPushNotification;

window.Orion.sendGameInviteMessage = async function sendGameInviteMessage({
    chatId,
    gameId,
    gameType,
    type,
    text,
    previewText,
    senderBadge = null,
    gameStatus = 'lobby'
} = {}) {
    const myUid = auth.currentUser?.uid;
    if (!myUid || !chatId || !gameId) return null;
    const msgBase = getChatMessagesBasePath(chatId, myUid);
    if (!msgBase) return null;

    const myName = (
        getDisplayName(window.currentUserData || {}) ||
        document.getElementById('current-user-name')?.innerText?.trim() ||
        auth.currentUser?.displayName ||
        'Player'
    );
    const localTimestamp = typeof window.getServerTime === 'function' ? window.getServerTime() : Date.now();
    const readableText = String(text || previewText || `🎮 ${myName} started a game! Tap Join to play.`);
    const preview = String(previewText || readableText).replace(/\*\*/g, '').slice(0, 100);
    const resolvedType = String(type || gameType || 'game');

    const msgRef = push(ref(db, msgBase));
    const msgId = msgRef.key;
    const payload = {
        sender: myUid,
        sender_id: myUid,
        senderId: myUid,
        uid: myUid,
        sender_name: myName,
        senderName: myName,
        text: readableText,
        type: resolvedType,
        gameType: gameType || resolvedType,
        gameId,
        gameInvite: true,
        isGameInvite: true,
        gameStatus,
        timestamp: localTimestamp,
        createdAt: serverTimestamp()
    };
    if (senderBadge) payload.sender_badge = senderBadge;

    await set(msgRef, payload);

    if (!isSystemChannelId(chatId) && !isSavedMessagesChatId(chatId)) {
        const metaUpdates = {
            [`/chats/${chatId}/last_message`]: preview,
            [`/chats/${chatId}/lastMessage`]: preview,
            [`/chats/${chatId}/lastSender`]: myName,
            [`/chats/${chatId}/timestamp`]: serverTimestamp(),
            [`/chats/${chatId}/lastMessageTime`]: localTimestamp
        };

        let chatMeta = (orionState.currentChatId === chatId ? orionState.currentChatData : null) || allChatsStore.get(chatId) || null;
        if (!chatMeta) {
            try {
                const cSnap = await get(ref(db, `chats/${chatId}`));
                chatMeta = cSnap.val() || null;
            } catch (_) {}
        }
        const groupId = chatMeta?.groupId || null;
        if (groupId) {
            metaUpdates[`/groups/${groupId}/channels/${chatId}/last_message`] = preview;
            metaUpdates[`/groups/${groupId}/channels/${chatId}/lastMessage`] = preview;
            metaUpdates[`/groups/${groupId}/channels/${chatId}/lastSender`] = myName;
            metaUpdates[`/groups/${groupId}/channels/${chatId}/timestamp`] = serverTimestamp();
        }

        // Gather recipients from members/${chatId}, falling back to chats/${chatId}/members and groups/${groupId}/members
        const recipientSet = new Set();
        try {
            let members = (orionState.currentChatId === chatId && orionState.currentChatMemberData && Object.keys(orionState.currentChatMemberData).length > 0)
                ? orionState.currentChatMemberData
                : null;
            if (!members) {
                const mSnap = await get(ref(db, `members/${chatId}`));
                members = mSnap.val();
            }
            if (members && typeof members === 'object') {
                Object.keys(members).forEach((u) => { if (u && u !== myUid) recipientSet.add(u); });
            }
        } catch (_) {}
        if (chatMeta?.members && typeof chatMeta.members === 'object') {
            Object.keys(chatMeta.members).forEach((u) => { if (u && u !== myUid) recipientSet.add(u); });
        }
        if (recipientSet.size === 0 && groupId) {
            try {
                const gmSnap = await get(ref(db, `groups/${groupId}/members`));
                const gm = gmSnap.val();
                if (gm && typeof gm === 'object') {
                    Object.keys(gm).forEach((u) => { if (u && u !== myUid) recipientSet.add(u); });
                }
            } catch (_) {}
        }

        recipientSet.forEach((rUid) => {
            metaUpdates[`/unread/${rUid}/${chatId}`] = true;
        });

        await update(ref(db), metaUpdates).catch((err) => console.warn('[GameInvite] Metadata update error:', err));

        // Update local sender chat preview so sidebar moves immediately
        const storedChat = allChatsStore.get(chatId);
        if (storedChat) {
            storedChat.last_message = preview;
            storedChat.timestamp = localTimestamp;
            allChatsStore.set(chatId, storedChat);
        }

        // Fire push notifications for every other participant
        recipientSet.forEach(async (rUid) => {
            try {
                const tokSnap = await get(ref(db, `users/${rUid}/fcmToken`));
                const tok = tokSnap.val();
                if (tok) {
                    sendPushNotification(tok, myName, preview, {
                        chatId,
                        recipientUid: rUid,
                        rawText: preview,
                        gameId,
                        gameType: resolvedType
                    });
                }
            } catch (_) {}
        });

        try {
            window.Orion?.stats?.trackMessage?.({
                chatId,
                chatType: (chatMeta?.isGroup || chatMeta?.isChannel || groupId) ? 'group' : 'dm',
                groupId,
                text: preview
            });
        } catch (_) {}
    }

    if (typeof window.scrollToBottom === 'function') window.scrollToBottom();
    return msgId;
};
Orion.fn.updateInputButtons = updateInputButtons;
Orion.fn.renderMessage = renderMessage;
Orion.fn.patchMessageElementInPlace = patchMessageElementInPlace;
Orion.fn.assembleMessageWrapper = assembleMessageWrapper;
Orion.fn.openStickerPackPreview = openStickerPackPreview;
Orion.fn.syncReactionsContainerInPlace = syncReactionsContainerInPlace;
Orion.fn.autoResizeMessageInput = autoResizeMessageInput;
Orion.fn.syncComposerTypingMode = syncComposerTypingMode;
Orion.fn.sendMessage = sendMessage;
Orion.fn.buildMessageElement = buildMessageElement;
Orion.fn.buildQuickActionsBar = buildQuickActionsBar;
Orion.fn.showUserProfile = showUserProfile;
Orion.fn.replyToMessage = replyToMessage;
Orion.fn.findPackByStickerId = findPackByStickerId;
Orion.fn.toggleReaction = toggleReaction;
Orion.fn.editMessage = editMessage;
Orion.fn.pinMessage = pinMessage;
Orion.fn.unpinMessage = unpinMessage;
Orion.fn.deleteMessage = deleteMessage;
Orion.fn.canCurrentUserPin = canCurrentUserPin;
Orion.fn.isMessageCurrentlyPinned = isMessageCurrentlyPinned;
Orion.fn.renderEmojiPicker = renderEmojiPicker;
Orion.fn.exitChat = exitChat;
Orion.fn.openSidebarDrawer = openSidebarDrawer;


/* =====================================================================
   ANDROID SYSTEM SHARE TARGET BRIDGE & "SHARE TO ORION" PICKER MODAL
   ===================================================================== */
(() => {
    const shareState = {
        pendingPayload: null,
        selectedChatId: null,
        isSending: false,
        modalEl: null,
        waitTimer: null,
        touchStartY: null
    };

    function convertNativeFilePathToUrl(fileMeta) {
        if (!fileMeta) return '';
        if (fileMeta.dataUrl) return fileMeta.dataUrl;
        const cap = window.Capacitor;
        if (fileMeta.path && typeof cap?.convertFileSrc === 'function') {
            return cap.convertFileSrc(fileMeta.path);
        }
        if (fileMeta.uri && typeof cap?.convertFileSrc === 'function') {
            return cap.convertFileSrc(fileMeta.uri);
        }
        return fileMeta.dataUrlOrUri || fileMeta.uri || '';
    }

    async function materializeSharedFiles(rawFiles) {
        const list = Array.isArray(rawFiles) ? rawFiles : [];
        const resolved = [];
        for (const f of list) {
            if (!f) continue;
            try {
                const srcUrl = convertNativeFilePathToUrl(f);
                if (!srcUrl) continue;
                const resp = await fetch(srcUrl);
                if (!resp.ok) continue;
                const blob = await resp.blob();
                const mimeType = f.mimeType || blob.type || 'application/octet-stream';
                const name = f.name || `shared_${Date.now()}`;
                const fileObj = new File([blob], name, { type: mimeType, lastModified: Date.now() });
                let previewUrl = '';
                if (mimeType.startsWith('image/') || mimeType.startsWith('video/')) {
                    try { previewUrl = URL.createObjectURL(fileObj); } catch (_) { previewUrl = ''; }
                }
                resolved.push({
                    file: fileObj,
                    name,
                    mimeType,
                    size: fileObj.size || Number(f.size) || 0,
                    previewUrl,
                    isImage: mimeType.startsWith('image/'),
                    isVideo: mimeType.startsWith('video/')
                });
            } catch (err) {
                console.warn('[SHARE] Failed reading shared file:', f?.name, err);
            }
        }
        return resolved;
    }

    function clearPendingShareState() {
        if (shareState.pendingPayload?.files) {
            for (const f of shareState.pendingPayload.files) {
                if (f.previewUrl && f.previewUrl.startsWith('blob:')) {
                    try { URL.revokeObjectURL(f.previewUrl); } catch (_) {}
                }
            }
        }
        shareState.pendingPayload = null;
        shareState.selectedChatId = null;
        shareState.isSending = false;
        window.__orionPendingShareRaw = null;
        try {
            window.OrionNativeShare?.clearPendingShare?.();
        } catch (_) {}
    }

    function closeShareModal(clearData = true) {
        if (shareState.modalEl) {
            shareState.modalEl.classList.remove('is-open');
        }
        if (clearData) {
            clearPendingShareState();
        }
    }

    function canShareToChat(chatId, chatData, myUid) {
        if (!chatId || !chatData || !myUid) return false;
        if (isSystemChannelId(chatId)) return false;
        if (chatData.deleted === true) return false;

        // Check group/channel ban & mute & read-only
        const isGroupOrChannel = Boolean(chatData.isGroup || chatData.isChannel || chatData.groupId);
        if (isGroupOrChannel) {
            if (chatData.bannedUsers?.[myUid] || chatData.bans?.[myUid]) return false;
            const myMember = chatData.members?.[myUid];
            if (myMember && typeof myMember === 'object') {
                if (myMember.banned === true) return false;
                if (Number(myMember.mutedUntil) > Date.now()) return false;
            }
            const groupId = chatData.groupId || chatId;
            if (window.Orion?.isChannelReadOnlyForUser?.(groupId, chatId, myUid)) {
                return false;
            }
            const hasMedia = Boolean(shareState.pendingPayload?.files?.length);
            if (hasMedia && chatData.allowMedia === false) {
                const isAdmin = window.isGlobalAdmin?.() || window.isGroupAdmin?.(window.currentActiveGroupData, myUid, { chatData });
                if (!isAdmin) return false;
            }
        }

        // Check global system mute
        if (!window.isGlobalAdmin?.() && window.isActiveMuteEntry?.(window.currentSystemMuteData)) {
            return false;
        }
        return true;
    }

    function collectShareDestinations() {
        const myUid = auth?.currentUser?.uid;
        if (!myUid) return { dms: [], groups: [] };

        const dms = [];
        const groups = [];
        const seen = new Set();

        for (const [chatId, chat] of allChatsStore.entries()) {
            if (!chatId || seen.has(chatId) || !chat) continue;
            seen.add(chatId);
            if (!canShareToChat(chatId, chat, myUid)) continue;

            const isSaved = isSavedMessagesChatId(chatId);
            const isGroupOrChannel = Boolean(chat.isGroup || chat.isChannel || chat.groupId);
            const isGroupSubChannel = Boolean(chat.groupId && chat.groupId !== chatId && !chat.isChannel);
            let title = chat.title || chat.name || chat.displayName || '';
            if (isSaved) {
                title = title || 'Saved Messages';
            } else if (!title) {
                title = isGroupOrChannel ? 'Group Channel' : 'Direct Message';
            }
            let subtitle = isSaved ? 'Personal notes & media' : (isGroupOrChannel ? (chat.isChannel ? 'Channel' : 'Group') : 'Direct Message');
            if (isGroupSubChannel) {
                const parentGroup = allChatsStore.get(chat.groupId);
                const groupName = chat.groupTitle || chat.groupName || parentGroup?.title || parentGroup?.name || 'Group';
                title = title.startsWith('#') ? title : `# ${title}`;
                subtitle = groupName;
            }
            const photo = chat.photoUrl || chat.photo || chat.avatar || groupProfilePics?.get?.(chatId) || (chat.groupId ? groupProfilePics?.get?.(chat.groupId) : '') || '';
            const item = {
                chatId,
                title,
                subtitle,
                photo,
                isGroup: isGroupOrChannel,
                isGroupSubChannel,
                isSaved,
                timestamp: Number(chat.timestamp || chat.lastMessageTime || 0)
            };
            if (isGroupOrChannel) groups.push(item);
            else dms.push(item);
        }

        const sorter = (a, b) => {
            if (a.isSaved !== b.isSaved) return a.isSaved ? -1 : 1;
            return b.timestamp - a.timestamp;
        };
        dms.sort(sorter);
        groups.sort(sorter);
        return { dms, groups };
    }

    function ensureShareModal() {
        if (shareState.modalEl && document.body.contains(shareState.modalEl)) {
            return shareState.modalEl;
        }

        const overlay = document.createElement('div');
        overlay.id = 'orion-share-modal';
        overlay.className = 'orion-share-overlay';
        overlay.innerHTML = `
            <div class="orion-share-sheet" role="dialog" aria-modal="true" aria-label="Share to Orion">
                <div class="orion-share-handle"></div>
                <div class="orion-share-header">
                    <h3 class="orion-share-title">Share to Orion</h3>
                    <button type="button" class="orion-share-close" id="orion-share-close-btn" aria-label="Close">&times;</button>
                </div>
                <div class="orion-share-preview" id="orion-share-preview"></div>
                <div class="orion-share-search-wrap">
                    <input type="text" class="orion-share-search" id="orion-share-search-input" placeholder="Search DMs or channels..." autocomplete="off" />
                </div>
                <div class="orion-share-list" id="orion-share-list"></div>
                <div class="orion-share-footer">
                    <div class="orion-share-progress-wrap" id="orion-share-progress-wrap">
                        <div class="orion-share-progress-label">
                            <span id="orion-share-progress-text">Sending...</span>
                            <span id="orion-share-progress-pct">0%</span>
                        </div>
                        <div class="orion-share-progress-track">
                            <div class="orion-share-progress-fill" id="orion-share-progress-fill"></div>
                        </div>
                    </div>
                    <button type="button" class="orion-share-send-btn" id="orion-share-send-btn" disabled>Select a chat to send</button>
                </div>
            </div>
        `;

        document.body.appendChild(overlay);
        shareState.modalEl = overlay;

        const sheet = overlay.querySelector('.orion-share-sheet');
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay && !shareState.isSending) {
                closeShareModal(true);
            }
        });
        overlay.querySelector('#orion-share-close-btn').addEventListener('click', () => {
            if (!shareState.isSending) closeShareModal(true);
        });
        overlay.querySelector('#orion-share-search-input').addEventListener('input', (e) => {
            renderShareDestinationList(e.target.value || '');
        });
        overlay.querySelector('#orion-share-send-btn').addEventListener('click', () => {
            if (shareState.selectedChatId && !shareState.isSending) {
                executeShareSend(shareState.selectedChatId);
            }
        });

        // Swipe-down to dismiss on mobile
        sheet.addEventListener('touchstart', (e) => {
            if (shareState.isSending) return;
            const target = e.target;
            const listEl = overlay.querySelector('#orion-share-list');
            if (listEl && listEl.contains(target) && listEl.scrollTop > 0) return;
            shareState.touchStartY = e.touches?.[0]?.clientY ?? null;
        }, { passive: true });
        sheet.addEventListener('touchmove', (e) => {
            if (shareState.touchStartY === null || shareState.isSending) return;
            const dy = (e.touches?.[0]?.clientY ?? shareState.touchStartY) - shareState.touchStartY;
            if (dy > 0) {
                sheet.style.transform = `translateY(${Math.min(dy, 260)}px)`;
            }
        }, { passive: true });
        sheet.addEventListener('touchend', (e) => {
            if (shareState.touchStartY === null) return;
            const endY = e.changedTouches?.[0]?.clientY ?? shareState.touchStartY;
            const dy = endY - shareState.touchStartY;
            shareState.touchStartY = null;
            sheet.style.transform = '';
            if (dy > 95 && !shareState.isSending) {
                closeShareModal(true);
            }
        }, { passive: true });

        return overlay;
    }

    function renderSharePreview() {
        const overlay = ensureShareModal();
        const previewEl = overlay.querySelector('#orion-share-preview');
        const payload = shareState.pendingPayload;
        if (!previewEl || !payload) return;

        const parts = [];
        const files = payload.files || [];
        if (files.length > 0) {
            parts.push('<div class="orion-share-media-strip">');
            for (const f of files) {
                if (f.isImage && f.previewUrl) {
                    parts.push(`<div class="orion-share-thumb"><img src="${escapeHTML(f.previewUrl)}" alt="${escapeHTML(f.name)}" /></div>`);
                } else if (f.isVideo && f.previewUrl) {
                    parts.push(`<div class="orion-share-thumb"><video src="${escapeHTML(f.previewUrl)}" muted playsinline></video><span class="orion-share-thumb-badge">VID</span></div>`);
                } else {
                    const sizeStr = typeof formatStorageBytes === 'function' ? formatStorageBytes(f.size) : '';
                    parts.push(`<div class="orion-share-file-chip"><span>📎</span><span class="orion-share-file-chip-name">${escapeHTML(f.name)}</span>${sizeStr ? `<span style="opacity:.6;font-size:11px;">${escapeHTML(sizeStr)}</span>` : ''}</div>`);
                }
            }
            parts.push('</div>');
        }

        if (payload.text) {
            parts.push(`<div class="orion-share-text-box">${escapeHTML(payload.text)}</div>`);
        }

        parts.push(`<input type="text" class="orion-share-caption" id="orion-share-caption-input" placeholder="Add a message..." />`);
        previewEl.innerHTML = parts.join('');
    }

    function updateShareSendButton() {
        const overlay = shareState.modalEl;
        if (!overlay) return;
        const btn = overlay.querySelector('#orion-share-send-btn');
        if (!btn) return;
        if (shareState.isSending) {
            btn.disabled = true;
            btn.textContent = 'Sending...';
            return;
        }
        if (shareState.selectedChatId) {
            const chat = allChatsStore.get(shareState.selectedChatId);
            const name = chat?.title || chat?.name || 'selected chat';
            btn.disabled = false;
            btn.textContent = `Send to ${name}`;
        } else {
            btn.disabled = true;
            btn.textContent = 'Select a chat to send';
        }
    }

    function renderShareDestinationList(filterText = '') {
        const overlay = ensureShareModal();
        const listEl = overlay.querySelector('#orion-share-list');
        if (!listEl) return;

        const q = String(filterText || '').trim().toLowerCase();
        const { dms, groups } = collectShareDestinations();
        const match = (item) => !q || item.title.toLowerCase().includes(q) || item.subtitle.toLowerCase().includes(q);
        const filteredDms = dms.filter(match);
        const filteredGroups = groups.filter(match);

        if (filteredDms.length === 0 && filteredGroups.length === 0) {
            listEl.innerHTML = `<div class="orion-share-empty">${q ? 'No matching chats found.' : 'No eligible chats available.'}</div>`;
            return;
        }

        const renderRow = (item) => {
            const isSelected = shareState.selectedChatId === item.chatId;
            const initial = escapeHTML((item.title || '?').charAt(0).toUpperCase());
            const avatarInner = item.photo
                ? `<img src="${escapeHTML(item.photo)}" alt="" onerror="this.remove();" />`
                : (item.isSaved ? '🔖' : initial);
            return `
                <button type="button" class="orion-share-row${isSelected ? ' is-selected' : ''}${item.isGroupSubChannel ? ' is-group-channel' : ''}" data-chat-id="${escapeHTML(item.chatId)}" data-chat-title="${escapeHTML(item.title)}">
                    <div class="orion-share-avatar">${avatarInner}</div>
                    <div class="orion-share-meta">
                        <div class="orion-share-name">${escapeHTML(item.title)}</div>
                        <div class="orion-share-sub">${escapeHTML(item.subtitle)}</div>
                    </div>
                    <span class="orion-share-send-pill">Send</span>
                </button>
            `;
        };

        const html = [];
        if (filteredDms.length > 0) {
            html.push('<div class="orion-share-section-label">Direct Messages</div>');
            html.push(...filteredDms.map(renderRow));
        }
        if (filteredGroups.length > 0) {
            html.push('<div class="orion-share-section-label">Groups & Channels</div>');
            html.push(...filteredGroups.map(renderRow));
        }
        listEl.innerHTML = html.join('');

        listEl.querySelectorAll('.orion-share-row').forEach((row) => {
            row.addEventListener('click', () => {
                if (shareState.isSending) return;
                const cid = row.dataset.chatId;
                shareState.selectedChatId = cid;
                listEl.querySelectorAll('.orion-share-row').forEach((r) => r.classList.toggle('is-selected', r.dataset.chatId === cid));
                updateShareSendButton();
                executeShareSend(cid);
            });
        });
    }

    async function sendSharedTextMessage(destChatId, text) {
        const myUid = auth.currentUser?.uid;
        if (!myUid || !destChatId || !text) return;
        const msgBasePath = getChatMessagesBasePath(destChatId);
        if (!msgBasePath) throw new Error('Invalid destination chat');

        const chatData = allChatsStore.get(destChatId) || {};
        const senderName = document.getElementById('current-user-name')?.innerText || auth.currentUser?.displayName || 'User';
        const identityName = chatData.isChannel ? (chatData.title || senderName) : senderName;
        const localTimestamp = typeof window.getServerTime === 'function' ? window.getServerTime() : Date.now();

        const msgRef = push(ref(db, msgBasePath));
        await set(msgRef, {
            sender: myUid,
            sender_id: myUid,
            sender_name: identityName,
            text,
            timestamp: localTimestamp,
            createdAt: serverTimestamp()
        });

        if (!isSavedMessagesChatId(destChatId)) {
            const preview = text.length > 100 ? text.slice(0, 97) + '...' : text;
            await update(ref(db, `chats/${destChatId}`), {
                last_message: preview,
                timestamp: localTimestamp
            }).catch(() => {});
        }
    }

    async function executeShareSend(destChatId) {
        const payload = shareState.pendingPayload;
        if (!payload || !destChatId || shareState.isSending) return;

        const overlay = ensureShareModal();
        const caption = (overlay.querySelector('#orion-share-caption-input')?.value || '').trim();
        const combinedText = [caption, payload.text].filter(Boolean).join(caption && payload.text ? '\n' : '');
        const files = payload.files || [];

        const progressWrap = overlay.querySelector('#orion-share-progress-wrap');
        const progressText = overlay.querySelector('#orion-share-progress-text');
        const progressPct = overlay.querySelector('#orion-share-progress-pct');
        const progressFill = overlay.querySelector('#orion-share-progress-fill');

        shareState.isSending = true;
        updateShareSendButton();
        progressWrap.classList.add('is-active');
        progressText.textContent = files.length > 0 ? `Uploading ${files.length} file${files.length > 1 ? 's' : ''}...` : 'Sending message...';
        progressPct.textContent = files.length > 0 ? '0%' : '50%';
        progressFill.style.width = files.length > 0 ? '6%' : '50%';

        try {
            if (files.length > 0) {
                for (let i = 0; i < files.length; i++) {
                    const item = files[i];
                    const itemCaption = i === 0 ? combinedText : '';
                    progressText.textContent = files.length > 1
                        ? `Uploading ${i + 1} of ${files.length}: ${item.name}`
                        : `Uploading ${item.name}...`;
                    await sendStagedAttachmentMessage(item, {
                        destChatId,
                        captionText: itemCaption,
                        onProgress: (pct, statusLabel, barPct) => {
                            const rawPct = typeof barPct === 'number' ? barPct : (typeof pct === 'number' ? pct : 0);
                            const overall = Math.min(100, Math.round(((i + rawPct / 100) / files.length) * 100));
                            progressPct.textContent = `${overall}%`;
                            progressFill.style.width = `${Math.max(4, overall)}%`;
                            if (statusLabel) progressText.textContent = statusLabel;
                        }
                    });
                }
            } else if (combinedText) {
                await sendSharedTextMessage(destChatId, combinedText);
            }

            progressPct.textContent = '100%';
            progressFill.style.width = '100%';
            const chatTitle = allChatsStore.get(destChatId)?.title || allChatsStore.get(destChatId)?.name || 'Chat';
            closeShareModal(true);
            try {
                await openChat(destChatId, chatTitle);
            } catch (_) {}
            showNotification('Shared!', 'success');
        } catch (err) {
            console.error('[SHARE] Failed to send shared payload:', err);
            showNotification(err?.message ? `Share failed: ${err.message}` : 'Could not send shared content.', 'error');
            shareState.isSending = false;
            progressWrap.classList.remove('is-active');
            updateShareSendButton();
        }
    }

    function openShareModalWhenReady() {
        if (!shareState.pendingPayload) return;
        const myUid = auth?.currentUser?.uid;
        if (!myUid) {
            if (!shareState.waitTimer) {
                shareState.waitTimer = setInterval(() => {
                    if (auth?.currentUser?.uid && allChatsStore.size > 0) {
                        clearInterval(shareState.waitTimer);
                        shareState.waitTimer = null;
                        openShareModalWhenReady();
                    }
                }, 400);
            }
            return;
        }
        if (allChatsStore.size === 0) {
            if (!shareState.waitTimer) {
                let attempts = 0;
                shareState.waitTimer = setInterval(() => {
                    attempts++;
                    if (allChatsStore.size > 0 || attempts >= 25) {
                        clearInterval(shareState.waitTimer);
                        shareState.waitTimer = null;
                        openShareModalWhenReady();
                    }
                }, 300);
            }
            return;
        }

        const overlay = ensureShareModal();
        const searchInput = overlay.querySelector('#orion-share-search-input');
        const progressWrap = overlay.querySelector('#orion-share-progress-wrap');
        if (searchInput) searchInput.value = '';
        if (progressWrap) progressWrap.classList.remove('is-active');
        shareState.selectedChatId = null;
        renderSharePreview();
        renderShareDestinationList('');
        updateShareSendButton();
        overlay.classList.add('is-open');
    }

    async function handleIncomingSharePayload(rawPayload) {
        if (!rawPayload) return;
        let parsed = rawPayload;
        if (typeof rawPayload === 'string') {
            try { parsed = JSON.parse(rawPayload); } catch (_) { return; }
        }
        const text = typeof parsed.text === 'string' ? parsed.text.trim() : '';
        const files = await materializeSharedFiles(parsed.files || []);
        if (!text && files.length === 0) return;

        clearPendingShareState();
        shareState.pendingPayload = {
            id: parsed.id || `share_${Date.now()}`,
            text,
            files
        };
        openShareModalWhenReady();
    }

    window.handleIncomingSharePayload = handleIncomingSharePayload;

    window.addEventListener('orion:share-received', (e) => {
        if (e?.detail) {
            handleIncomingSharePayload(e.detail);
        }
    });

    function checkNativePendingShare() {
        try {
            if (window.OrionNativeShare && typeof window.OrionNativeShare.consumePendingShare === 'function') {
                const raw = window.OrionNativeShare.consumePendingShare();
                if (raw) {
                    handleIncomingSharePayload(raw);
                    return;
                }
            }
            if (window.__orionPendingShareRaw) {
                const raw = window.__orionPendingShareRaw;
                window.__orionPendingShareRaw = null;
                handleIncomingSharePayload(raw);
            }
        } catch (err) {
            console.warn('[SHARE] Failed checking pending native share:', err);
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', checkNativePendingShare, { once: true });
    } else {
        checkNativePendingShare();
    }
    setTimeout(checkNativePendingShare, 1200);
})();

/* Dynamic composer height observer so messages & typing indicator never overlap */
(() => {
    function syncEmptyChatState() {
        const hasActiveChat = Boolean(orionState.currentChatId);
        document.body.classList.toggle('no-active-chat', !hasActiveChat);
        const mainEl = document.querySelector('.glass-main, .chat-main');
        if (mainEl) mainEl.classList.toggle('no-active-chat', !hasActiveChat);
    }
    window.syncEmptyChatState = syncEmptyChatState;

    function initComposerHeightObserver() {
        syncEmptyChatState();
        setInterval(syncEmptyChatState, 250);
        const composer = document.querySelector('.glass-input-area, .chat-input-bar');
        const main = document.querySelector('.glass-main, .chat-main');
        const msgContainer = document.getElementById('messages-container');
        if (!composer || !main || typeof ResizeObserver === 'undefined') return;

        let lastHeight = 0;
        const applyHeight = () => {
            const h = Math.ceil(composer.getBoundingClientRect().height || 0);
            if (h > 0 && h !== lastHeight) {
                const wasNearBottom = msgContainer
                    ? Boolean(window.isOrionAtBottom?.())
                    : false;
                lastHeight = h;
                if (typeof window.positionReplyPreview === 'function') {
                    window.positionReplyPreview();
                }
                if (wasNearBottom && msgContainer) {
                    requestAnimationFrame(() => {
                        if (window.isOrionAtBottom?.()) {
                            msgContainer.scrollTop = msgContainer.scrollHeight;
                        }
                    });
                }
            }
        };

        const ro = new ResizeObserver(() => applyHeight());
        ro.observe(composer);
        applyHeight();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initComposerHeightObserver, { once: true });
    } else {
        initComposerHeightObserver();
    }
})();

// ============================================================================
// EXACT MEASURED --composer-clearance ON .chat-stage (NO HARDCODED GUESSES)
// ============================================================================
(function initComposerClearanceObserver() {
    let lastClearancePx = 0;
    let rafId = 0;

    function measure(forceSnap = false) {
        rafId = 0;
        const stage = document.querySelector('.chat-stage');
        const composer = document.querySelector('.glass-input-area');
        const feed = document.getElementById('messages-container');
        if (!stage || !composer) return;
        // Batch all DOM reads strictly BEFORE DOM writes to eliminate forced reflows
        const rect = composer.getBoundingClientRect();
        let rawH = rect.height || 0;
        let previewExtra = 0;
        ['reply-preview-bar', 'edit-preview-bar'].forEach((id) => {
            const el = document.getElementById(id);
            if (el && window.getComputedStyle(el).display !== 'none') {
                previewExtra = Math.max(previewExtra, Math.ceil(el.getBoundingClientRect().height || 0) + 6);
            }
        });
        const jumpBtn = document.getElementById('jump-to-bottom-btn');
        const clearance = Math.max(64, Math.ceil(rawH + previewExtra) + 14);
        const jumpBottom = Math.max(58, Math.ceil(rawH + previewExtra) + 10);
        if (clearance !== lastClearancePx || forceSnap) {
            const wasPinned = orionState.isPinnedToBottom !== false;
            lastClearancePx = clearance;
            stage.style.setProperty('--composer-clearance', `${clearance}px`);
            if (jumpBtn) {
                jumpBtn.style.bottom = `${jumpBottom}px`;
            }
            if (feed && wasPinned) {
                requestAnimationFrame(() => {
                    if (typeof window.scrollMessagesToBottom === 'function') {
                        window.scrollMessagesToBottom({ force: true, smooth: false });
                    } else {
                        orionState.isProgrammaticScroll = true;
                        feed.scrollTop = feed.scrollHeight;
                        setTimeout(() => { orionState.isProgrammaticScroll = false; }, 60);
                    }
                });
            }
        }
    }

    function scheduleMeasure(forceSnap = false) {
        if (rafId) cancelAnimationFrame(rafId);
        rafId = requestAnimationFrame(() => measure(forceSnap));
    }

    window.measureComposerClearance = scheduleMeasure;

    function setup() {
        const composer = document.querySelector('.glass-input-area');
        if (!composer || typeof ResizeObserver === 'undefined') return;
        const ro = new ResizeObserver(() => scheduleMeasure(false));
        ro.observe(composer);
        ['bugs-suggestions-composer-bar', 'composer-attachment-tray', 'reply-preview-bar', 'edit-preview-bar', 'group-muted-banner'].forEach((id) => {
            const el = document.getElementById(id);
            if (el) ro.observe(el);
        });
        scheduleMeasure(true);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', setup, { once: true });
    } else {
        setup();
    }
})();

// ============================================================================
// VIDEO CACHE INTERSECTION OBSERVER & SETTINGS "CLEAR MEDIA CACHE" BUTTON
// ============================================================================
(function initVideoCacheHelpers() {
    const callbacks = new WeakMap();
    let io = null;
    if (typeof IntersectionObserver !== 'undefined') {
        io = new IntersectionObserver((entries) => {
            entries.forEach((entry) => {
                if (!entry.isIntersecting) return;
                const fn = callbacks.get(entry.target);
                if (typeof fn === 'function') {
                    fn();
                    io.unobserve(entry.target);
                    callbacks.delete(entry.target);
                }
            });
        }, { rootMargin: '120px 0px', threshold: 0.1 });
    }

    window.observeOrionVideoForCache = function(el, hydrateFn) {
        if (!el || typeof hydrateFn !== 'function' || !io) return;
        callbacks.set(el, hydrateFn);
        io.observe(el);
    };

    function bindClearCacheBtn() {
        const btn = document.getElementById('account-clear-media-cache-btn');
        if (!btn || btn.dataset.cacheBtnBound === '1') return;
        btn.dataset.cacheBtnBound = '1';
        btn.addEventListener('click', async () => {
            const mc = window.Orion?.mediaCache;
            if (!mc) return;
            const stats = mc.getStats?.() || { memoryCount: 0, diskCount: 0 };
            const total = Math.max(stats.memoryCount || 0, stats.diskCount || 0);
            await mc.clear();
            showNotification(
                total > 0
                    ? `Cleared ${total} cached video${total === 1 ? '' : 's'}!`
                    : 'Media cache cleared!',
                'success'
            );
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', bindClearCacheBtn, { once: true });
    } else {
        bindClearCacheBtn();
    }
})();


// ============================================================================
// DISCORD-GRADE LOCAL CACHE, PRE-WARMING, DRAFT SYNC & CHANNEL DETAILS SHEET
// ============================================================================
(function initDiscordGradeMobileEngine() {
    // 1. Local Cache Settings Row & Clear Cache Button (Settings -> App & System)
    function refreshLocalCacheSummary() {
        const el = document.getElementById('local-cache-summary');
        if (!el || !window.Orion?.store?.getStats) return;
        const st = window.Orion.store.getStats();
        const previews = Number(st.linkPreviewsCached || 0);
        el.textContent = `${st.chatsCached} chat${st.chatsCached === 1 ? '' : 's'} · ${st.usersCached} profile${st.usersCached === 1 ? '' : 's'} · ${previews} preview${previews === 1 ? '' : 's'} · ${st.mediaCached} media`;
    }
    setTimeout(refreshLocalCacheSummary, 1500);
    document.getElementById('btn-clear-local-cache')?.addEventListener('click', async () => {
        window.Orion?.clearChatViewPool?.();
        await window.Orion?.store?.clearAll?.();
        if (window.chatMessageCache?.clear) window.chatMessageCache.clear();
        refreshLocalCacheSummary();
        showNotification?.('Local cache cleared!', 'success');
    });

    // 2. Per-channel draft auto-save on input (persists seamlessly across channel switches & restarts)
    const msgInput = document.getElementById('message-input');
    let _draftSaveTimer = null;
    msgInput?.addEventListener('input', () => {
        const cid = orionState.currentChatId;
        if (!cid || !window.Orion?.store) return;
        if (_draftSaveTimer) clearTimeout(_draftSaveTimer);
        _draftSaveTimer = setTimeout(() => {
            window.Orion.store.updateChatState(cid, { draftText: msgInput.value || '' });
        }, 250);
    });

    // 3. DOM node recycling when pinned at bottom on mobile (> 150 loaded nodes)
    const feedEl = document.getElementById('messages-container');
    if (feedEl && typeof MutationObserver !== 'undefined') {
        let _trimScheduled = false;
        const mo = new MutationObserver(() => {
            if (_trimScheduled || window.innerWidth > 768) return;
            _trimScheduled = true;
            requestAnimationFrame(() => {
                _trimScheduled = false;
                const distFromBottom = feedEl.scrollHeight - feedEl.scrollTop - feedEl.clientHeight;
                if (distFromBottom > 120) return;
                const wraps = feedEl.querySelectorAll(':scope > .msg-wrapper');
                if (wraps.length > 150) {
                    const excess = wraps.length - 120;
                    for (let i = 0; i < excess; i++) {
                        wraps[i].remove();
                    }
                }
            });
        });
        mo.observe(feedEl, { childList: true });
    }

    // 4. Persist live chat messages & profiles to IndexedDB local-store + background pre-warming
    setInterval(() => {
        const cid = orionState.currentChatId;
        if (cid && window.Orion?.store && window.chatMessageCache?.has?.(cid)) {
            const entry = window.chatMessageCache.get(cid);
            const list = entry?.messages instanceof Map
                ? Array.from(entry.messages.entries()).map(([id, m]) => Object.assign({ id }, m || {}))
                : (Array.isArray(entry?.messages) ? entry.messages : (Array.isArray(entry) ? entry : []));
            if (list.length > 0) {
                window.Orion.store.setMessages(cid, list);
            }
        }
        refreshLocalCacheSummary();
    }, 8000);

    function warmMessageMediaBatch(messages, maxCount = 16) {
        if (!Array.isArray(messages) || messages.length === 0) return;
        const imgCache = window.Orion?.mediaCache?.image;
        const posterCache = window.Orion?.mediaCache?.poster;
        if (!imgCache && !posterCache) return;
        const slice = messages.slice(-maxCount);
        for (let i = 0; i < slice.length; i++) {
            const m = slice[i];
            if (!m) continue;
            if (imgCache && m.imageUrl && /^https?:/i.test(m.imageUrl)) {
                const displayUrl = typeof window.toDisplayableDriveImageUrl === 'function'
                    ? window.toDisplayableDriveImageUrl(m.imageUrl)
                    : m.imageUrl;
                if (displayUrl && !imgCache.getSync?.(displayUrl)) {
                    imgCache.getOrFetch?.(displayUrl).catch(() => {});
                }
            }
            if (posterCache && m.posterUrl && /^https?:/i.test(m.posterUrl)) {
                if (!posterCache.getSync?.(m.posterUrl)) {
                    posterCache.getOrFetch?.(m.posterUrl).catch(() => {});
                }
            }
            if (imgCache && typeof m.text === 'string' && /youtu(?:be\.com\/(?:watch\?v=|shorts\/|embed\/)|\.be\/)([A-Za-z0-9_-]{11})/i.test(m.text)) {
                const ytMatch = m.text.match(/youtu(?:be\.com\/(?:watch\?v=|shorts\/|embed\/)|\.be\/)([A-Za-z0-9_-]{11})/i);
                if (ytMatch && ytMatch[1]) {
                    const thumbUrl = `https://i.ytimg.com/vi/${ytMatch[1]}/hqdefault.jpg`;
                    if (!imgCache.getSync?.(thumbUrl)) {
                        imgCache.getOrFetch?.(thumbUrl).catch(() => {});
                    }
                }
            }
        }
    }

    setTimeout(() => {
        const runPrewarm = async () => {
            if (!auth?.currentUser || !window.Orion?.store || !allChatsStore) return;
            const caps = window.Orion?.perf?.getCaps?.() || {};
            const prewarmLimit = Number(caps.prewarmChats || 4);
            const msgLimit = Number(caps.maxMessagesPerChat || 60);
            const sortedChats = Array.from(allChatsStore.entries())
                .sort((a, b) => Number(b[1]?.timestamp || b[1]?.lastMessageTime || 0) - Number(a[1]?.timestamp || a[1]?.lastMessageTime || 0))
                .slice(0, prewarmLimit);
            for (const [cid, meta] of sortedChats) {
                try {
                    const avatarUrl = meta?.profilePic || meta?.avatar || meta?.chatPic || '';
                    if (avatarUrl && /^https?:/i.test(avatarUrl) && window.Orion?.mediaCache?.image?.getOrFetch) {
                        if (!window.Orion.mediaCache.image.getSync?.(avatarUrl)) {
                            window.Orion.mediaCache.image.getOrFetch(avatarUrl).catch(() => {});
                        }
                    }
                    let cachedMsgs = window.Orion.store.getMessages(cid);
                    if (!cachedMsgs || cachedMsgs.length === 0) {
                        const basePath = getChatMessagesBasePath(cid, auth.currentUser.uid);
                        if (!basePath) continue;
                        const snap = await get(query(ref(db, basePath), limitToLast(msgLimit)));
                        if (snap.exists()) {
                            const arr = [];
                            snap.forEach((child) => { arr.push(Object.assign({ id: child.key }, child.val())); });
                            window.Orion.store.setMessages(cid, arr);
                            cachedMsgs = arr;
                        }
                    }
                    if (cachedMsgs && cachedMsgs.length > 0) {
                        warmMessageMediaBatch(cachedMsgs, 12);
                    }
                } catch (_) {}
            }
        };
        if (typeof requestIdleCallback === 'function') {
            requestIdleCallback(() => { runPrewarm().catch(() => {}); }, { timeout: 3000 });
        } else {
            runPrewarm().catch(() => {});
        }
    }, 1500);

    // Speculative pointerdown pre-hydration on sidebar DM/channel rows (cancels cleanly on drag/scroll)
    (function bindPointerDownSpeculativePrewarm() {
        const listEl = document.getElementById('chats-list');
        if (!listEl || listEl.dataset.specPrewarmBound === '1') return;
        listEl.dataset.specPrewarmBound = '1';
        let startX = 0;
        let startY = 0;
        let timerId = 0;
        const cancel = () => {
            if (timerId) {
                clearTimeout(timerId);
                timerId = 0;
            }
        };
        listEl.addEventListener('pointerdown', (e) => {
            const row = e.target?.closest?.('.chat-link');
            if (!row) return;
            const chatId = row.dataset.chatId || (row.id ? row.id.replace(/^link-/, '') : '');
            if (!chatId || chatId === orionState.currentChatId) return;
            cancel();
            startX = e.clientX || 0;
            startY = e.clientY || 0;
            timerId = setTimeout(() => {
                timerId = 0;
                const msgs = window.Orion?.store?.warmChatSync?.(chatId) || window.Orion?.store?.getMessages?.(chatId) || [];
                if (msgs.length > 0) warmMessageMediaBatch(msgs, 16);
            }, 16);
        }, { passive: true });
        listEl.addEventListener('pointermove', (e) => {
            if (!timerId) return;
            if (Math.abs((e.clientX || 0) - startX) > 10 || Math.abs((e.clientY || 0) - startY) > 10) {
                cancel();
            }
        }, { passive: true });
        listEl.addEventListener('pointercancel', cancel, { passive: true });
    })();

    // Unified single-source-of-truth per-chat mute/notification state
    window.Orion = window.Orion || {};
    window.Orion.setGroupMuteState = async function(chatId, nextMode) {
        const myUid = auth?.currentUser?.uid;
        if (!myUid || !chatId || isSavedMessagesChatId(chatId)) return false;
        const cleanMode = (nextMode === 'muted' || nextMode === 'mentions') ? nextMode : 'all';
        try {
            if (typeof window.setChatNotificationPref === 'function') {
                await window.setChatNotificationPref(chatId, cleanMode, 0);
            }
            if (cleanMode === 'muted') {
                const payload = { mode: 'muted', mutedUntil: 0 };
                orionState.chatNotificationPrefs?.set?.(chatId, payload);
                await set(ref(db, `users/${myUid}/mutedChats/${chatId}`), { muted: true, mutedUntil: 0, updatedAt: Date.now() });
                await set(ref(db, `userSettings/${myUid}/chatNotifications/${chatId}`), payload);
                window.Orion?.store?.updateChatState?.(chatId, { notifMode: 'muted' });
                showNotification?.('Notifications muted for this chat.', 'info');
            } else if (cleanMode === 'mentions') {
                const payload = { mode: 'mentions', mutedUntil: 0 };
                orionState.chatNotificationPrefs?.set?.(chatId, payload);
                await remove(ref(db, `users/${myUid}/mutedChats/${chatId}`));
                await set(ref(db, `userSettings/${myUid}/chatNotifications/${chatId}`), payload);
                window.Orion?.store?.updateChatState?.(chatId, { notifMode: 'mentions' });
                showNotification?.('Notifications set to Mentions only.', 'info');
            } else {
                orionState.chatNotificationPrefs?.delete?.(chatId);
                await remove(ref(db, `users/${myUid}/mutedChats/${chatId}`));
                await remove(ref(db, `userSettings/${myUid}/chatNotifications/${chatId}`));
                window.Orion?.store?.updateChatState?.(chatId, { notifMode: 'all' });
                showNotification?.('Notifications unmuted for this chat.', 'success');
            }
            const upd = chatLinkUiUpdaters.get(chatId);
            if (typeof upd === 'function') upd(Boolean(allChatsStore.get(chatId)?.isUnread), Number(allChatsStore.get(chatId)?.mentionCount || 0));
            return true;
        } catch (err) {
            console.error('[Hub] Failed to update mute state:', err);
            showNotification?.('Could not update notification setting.', 'error');
            return false;
        }
    };

    // 5. Unified Settings-Style Group / DM Hub (Overview / Members / Pinned & Quotes / Media & Files / Management)
    const backdrop = document.getElementById('orion-channel-details-backdrop');
    const sheet = document.getElementById('orion-channel-details-sheet');
    const headerAvatarEl = document.getElementById('orion-cd-header-avatar');
    const mobileAvatarEl = document.getElementById('orion-cd-mobile-avatar');
    const titleEl = document.getElementById('orion-cd-title');
    const mobileTitleEl = document.getElementById('orion-cd-mobile-title');
    const subEl = document.getElementById('orion-cd-sub');
    const mobileSubEl = document.getElementById('orion-cd-mobile-sub');
    const paneTitleEl = document.getElementById('orion-cd-pane-title');
    const paneSubEl = document.getElementById('orion-cd-pane-sub');
    const bodyEl = document.getElementById('orion-cd-body');
    const mgmtTabBtn = document.getElementById('orion-cd-mgmt-tab');
    let _activeTab = 'overview';
    let _mediaSubTab = 'media';
    let _pinnedSubTab = 'pinned';
    let _hubCtx = null;

    const HUB_TAB_META = {
        overview: { title: 'Overview', sub: 'Summary, quick actions, and notification preferences.' },
        members: { title: 'Members', sub: 'View members and tap any profile to connect.' },
        pinned: { title: 'Pinned & Quotes', sub: 'Saved highlights and pinned messages in this chat.' },
        media: { title: 'Media & Files', sub: 'Shared photos, videos, documents, and links.' },
        management: { title: 'Management', sub: 'Edit group info, roles, permissions, and moderation.' }
    };

    function formatAutoDeleteLabel(cData) {
        const hrs = Number(cData?.autoDeleteHours || 0);
        const days = Number(cData?.autoDeleteDays || 0);
        const ttlMs = Number(cData?.messageRetentionMs || cData?.disappearingMs || 0);
        if (days > 0) return `${days}d auto-delete`;
        if (hrs >= 24) return `${Math.round(hrs / 24)}d auto-delete`;
        if (hrs > 0) return `${hrs}h auto-delete`;
        if (ttlMs >= 86400000) return `${Math.round(ttlMs / 86400000)}d auto-delete`;
        return '';
    }

    function renderCdTab(tab) {
        if (!bodyEl) return;
        _activeTab = HUB_TAB_META[tab] ? tab : 'overview';
        sheet?.querySelectorAll('.orion-cd-tab').forEach((b) => {
            b.classList.toggle('active', b.dataset.cdTab === _activeTab);
        });
        const meta = HUB_TAB_META[_activeTab];
        if (paneTitleEl) paneTitleEl.textContent = meta.title;
        if (paneSubEl) paneSubEl.textContent = meta.sub;
        const cid = orionState.currentChatId;
        if (!cid || !_hubCtx) { bodyEl.innerHTML = ''; return; }

        const { isDm, isSaved, isGroupOrCh, dmPartnerUid, memberList, memberCount, title, groupPic, cData, canManage, autoDelLabel } = _hubCtx;
        const pref = typeof window.getEffectiveChatNotificationPref === 'function' ? window.getEffectiveChatNotificationPref(cid) : null;
        const curMode = pref?.mode || 'all';
        const isMuted = curMode === 'muted';
        const isBlocked = Boolean(dmPartnerUid && window.Orion?.isUserBlocked?.(dmPartnerUid));

        if (_activeTab === 'overview') {
            const avatarHeroHtml = isDm
                ? (window.Orion?.ui?.renderAvatarHtml?.(currentChatMemberPics.get(dmPartnerUid) || '', { size: 56, iconSize: 26, imgClass: 'orion-cd-header-avatar-img', fallbackClass: 'orion-default-avatar', alt: title }) || '')
                : (groupPic
                    ? `<img src="${escapeHTML(window.toDisplayableDriveImageUrl(groupPic))}" class="orion-cd-header-avatar-img" style="width:56px;height:56px;" referrerpolicy="no-referrer" alt="${escapeHTML(title)}" onerror="window.Orion.ui.applyAvatarFallback(this, 56, 26)">`
                    : `<div class="orion-default-avatar is-group" style="width:56px;height:56px;">${window.getOrionSvg?.(isSaved ? 'bookmark' : (cData.isChannel && !cData.groupId ? 'megaphone' : 'users'), 26) || ''}</div>`);

            const actionBtns = [];
            if (isGroupOrCh) {
                actionBtns.push(`<button type="button" class="glass-btn-secondary settings-compact-btn" data-hub-act="invite">Invite / QR Code</button>`);
            }
            actionBtns.push(`<button type="button" class="glass-btn-secondary settings-compact-btn" data-hub-act="search">Search</button>`);
            actionBtns.push(`<button type="button" class="glass-btn-secondary settings-compact-btn" data-hub-act="mute">${isMuted ? 'Unmuted (Tap to Unmute)' : 'Mute'}</button>`);
            actionBtns.push(`<button type="button" class="glass-btn-secondary settings-compact-btn" data-hub-act="share">Share App Link</button>`);
            if (isDm || isSaved) {
                actionBtns.push(`<button type="button" class="glass-btn-secondary settings-compact-btn" data-hub-act="clear">Clear Chat</button>`);
            }
            if (isDm && dmPartnerUid) {
                actionBtns.push(`<button type="button" class="orion-cd-action-pill${isBlocked ? '' : ' is-danger'}" data-hub-act="block">${isBlocked ? 'Unblock' : 'Block'}</button>`);
            }

            bodyEl.innerHTML = `
                <div class="orion-hub-hero">
                    ${avatarHeroHtml}
                    <div class="orion-hub-hero-meta">
                        <h3 class="orion-hub-hero-title">${escapeHTML(title)}</h3>
                        <div class="orion-hub-hero-badges">
                            <span class="orion-hub-pill">${isDm ? 'Direct Message' : (cData.isChannel && !cData.groupId ? 'Broadcast Channel' : `${memberCount} member${memberCount === 1 ? '' : 's'}`)}</span>
                            ${autoDelLabel ? `<span class="orion-hub-pill">${escapeHTML(autoDelLabel)}</span>` : ''}
                            ${isMuted ? `<span class="orion-hub-pill" style="color:#fcd34d;border-color:rgba(252,211,77,0.3);">Muted</span>` : ''}
                        </div>
                    </div>
                </div>
                <div class="orion-hub-actions-grid">${actionBtns.join('')}</div>
                <div class="orion-hub-row">
                    <div>
                        <div class="orion-hub-row-title">Notifications</div>
                        <div class="orion-hub-row-desc">Choose when to receive alerts for this chat.</div>
                    </div>
                    <div class="segmented-control" id="orion-hub-notif-seg">
                        <button type="button" class="seg-btn${curMode === 'all' ? ' active' : ''}" data-notif-mode="all">All</button>
                        <button type="button" class="seg-btn${curMode === 'mentions' ? ' active' : ''}" data-notif-mode="mentions">Mentions</button>
                        <button type="button" class="seg-btn${curMode === 'muted' ? ' active' : ''}" data-notif-mode="muted">Muted</button>
                    </div>
                </div>
                ${isGroupOrCh && !cData.isChannel ? `
                <div class="orion-hub-row">
                    <div>
                        <div class="orion-hub-row-title">Games Leaderboard</div>
                        <div class="orion-hub-row-desc">View group rankings across all playable games.</div>
                    </div>
                    <button type="button" class="glass-btn-secondary settings-compact-btn" data-hub-act="leaderboard">View</button>
                </div>` : ''}
            `;

            bodyEl.querySelectorAll('[data-notif-mode]').forEach((btn) => {
                btn.addEventListener('click', async () => {
                    await window.Orion.setGroupMuteState(cid, btn.dataset.notifMode);
                    renderCdTab('overview');
                });
            });
            bodyEl.querySelectorAll('[data-hub-act]').forEach((btn) => {
                btn.addEventListener('click', async () => {
                    const act = btn.dataset.hubAct;
                    if (act === 'mute') {
                        await window.Orion.setGroupMuteState(cid, isMuted ? 'all' : 'muted');
                        renderCdTab('overview');
                        return;
                    }
                    window.closeOrionChannelDetails();
                    if (act === 'search') document.getElementById('chat-search-btn')?.click();
                    else if (act === 'share') document.getElementById('group-info-qr-app-link-btn')?.click();
                    else if (act === 'invite') openGroupInviteModal(cid, cData);
                    else if (act === 'leaderboard' && typeof window.openOrionLeaderboardModal === 'function') {
                        window.openOrionLeaderboardModal('all', { chatId: cid, scope: 'group' });
                    } else if (act === 'clear') window.Orion?.clearDmChat?.(cid, title);
                    else if (act === 'block' && dmPartnerUid) {
                        if (window.Orion?.isUserBlocked?.(dmPartnerUid)) window.Orion.unblockUser?.(dmPartnerUid, title);
                        else window.Orion.blockUser?.(dmPartnerUid, title);
                    }
                });
            });
            return;
        }

        if (_activeTab === 'members') {
            if (!memberList.length) {
                bodyEl.innerHTML = `<p class="orion-cd-empty">No members loaded yet.</p>`;
                return;
            }
            const creatorId = orionState.currentChatCreatorId || cData?.creatorId || null;
            bodyEl.innerHTML = memberList.map(([uid, name]) => {
                const rawPic = currentChatMemberPics.get(uid) || '';
                const uCache = (typeof window.getOrionCachedUserProfile === 'function' ? window.getOrionCachedUserProfile(uid) : null) || {};
                const avatarHtml = window.Orion?.ui?.renderAvatarHtml
                    ? window.Orion.ui.renderAvatarHtml(rawPic || uCache, { size: 36, iconSize: 17, imgClass: 'orion-cd-member-avatar-img', fallbackClass: 'orion-default-avatar', alt: name })
                    : `<div class="orion-default-avatar" style="width:36px;height:36px;">${window.getOrionSvg?.('user', 17) || ''}</div>`;
                const memberRole = orionState.currentChatMemberData?.[uid]?.role || '';
                const isOnline = uCache.status === 'online';
                let badgeHtml = '';
                if (creatorId && uid === creatorId) badgeHtml = `<span class="orion-cd-role-pill is-creator">Creator</span>`;
                else if (memberRole === 'admin' || uCache.isAdmin === true) badgeHtml = `<span class="orion-cd-role-pill is-admin">Admin</span>`;
                else if (memberRole === 'mod' || memberRole === 'moderator') badgeHtml = `<span class="orion-cd-role-pill is-mod">Mod</span>`;
                else if (uCache.vip === true || uCache.isVip === true) badgeHtml = `<span class="orion-cd-role-pill is-vip">VIP</span>`;
                return `
                    <button type="button" class="orion-cd-list-row orion-cd-member-row" data-cd-uid="${escapeHTML(uid)}">
                        <span class="orion-cd-member-avatar-wrap">${avatarHtml}<span class="orion-cd-status-dot${isOnline ? ' online' : ''}" aria-hidden="true"></span></span>
                        <span class="orion-cd-member-name">${escapeHTML(name)}</span>
                        ${badgeHtml}
                    </button>
                `;
            }).join('');
            bodyEl.querySelectorAll('[data-cd-uid]').forEach((row) => {
                row.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const uid = row.dataset.cdUid;
                    if (uid && typeof window.showUserProfile === 'function') {
                        window.showUserProfile(uid, orionState.currentChatId, orionState.currentChatCreatorId || null);
                    }
                });
            });
            return;
        }

        if (_activeTab === 'pinned') {
            const pins = Array.isArray(orionState.activePinnedList) ? orionState.activePinnedList : [];
            const subHtml = `
                <div class="orion-hub-subtabs">
                    <button type="button" class="orion-hub-subtab${_pinnedSubTab === 'pinned' ? ' active' : ''}" data-pin-sub="pinned">Pinned (${pins.length})</button>
                    <button type="button" class="orion-hub-subtab${_pinnedSubTab === 'quotes' ? ' active' : ''}" data-pin-sub="quotes">Quotes</button>
                </div>`;
            if (_pinnedSubTab === 'quotes') {
                const cacheKey = `quotes::${cid}`;
                const cachedQuotes = window.Orion?.store?.getMeta?.(cacheKey) || null;
                const renderQuotesHtml = (qMap) => {
                    const entries = Object.entries(qMap || {})
                        .filter(([, q]) => q && typeof q === 'object')
                        .map(([qid, q]) => ({ qid, ...q }))
                        .sort((a, b) => Number(b.savedAt || b.createdAt || b.originalTimestamp || 0) - Number(a.savedAt || a.createdAt || a.originalTimestamp || 0));
                    if (!entries.length) {
                        return `${subHtml}<p class="orion-cd-empty">No saved quotes yet. Quotes saved here persist permanently even after messages expire.</p>`;
                    }
                    const myUidQ = auth?.currentUser?.uid;
                    const canDelAny = Boolean(window.Orion?.canManageGroupInfo?.(cData, myUidQ));
                    return `${subHtml}<div class="orion-hub-quotes-list">${entries.map((q) => {
                        const qText = q.text || q.quoteText || '';
                        const aName = q.authorName || q.quoteAuthorName || 'Unknown';
                        const aPic = q.authorAvatar || q.quoteAuthorAvatar || '';
                        const qTs = Number(q.originalTimestamp || q.createdAt || q.savedAt || 0);
                        const dateStr = qTs ? new Date(qTs).toLocaleDateString() : '';
                        const origId = q.originalMsgId || q.messageId || q.qid || '';
                        const msgExistsInDom = Boolean(origId && document.querySelector(`#messages-container [data-msg-id="${CSS.escape(origId)}"]`));
                        const canDel = canDelAny || (myUidQ && (q.savedBy === myUidQ || q.quotedBy === myUidQ));
                        const avHtml = window.Orion?.ui?.renderAvatarHtml
                            ? window.Orion.ui.renderAvatarHtml(aPic, { size: 30, iconSize: 15, imgClass: 'orion-cd-member-avatar-img', fallbackClass: 'orion-default-avatar', alt: aName })
                            : '';
                        return `
                            <div class="orion-hub-quote-card" data-quote-id="${escapeHTML(q.qid)}">
                                <div class="orion-hub-quote-text">&ldquo;${escapeHTML(qText)}&rdquo;</div>
                                <div class="orion-hub-quote-meta">
                                    <span class="orion-hub-quote-author">${avHtml}<strong>${escapeHTML(aName)}</strong>${dateStr ? `<small>${escapeHTML(dateStr)}</small>` : ''}</span>
                                    <span class="orion-hub-quote-actions">
                                        ${msgExistsInDom ? `<button type="button" class="orion-hub-quote-btn" data-q-jump="${escapeHTML(origId)}">Jump</button>` : ''}
                                        ${canDel ? `<button type="button" class="orion-hub-quote-btn is-danger" data-q-del="${escapeHTML(q.qid)}">Delete</button>` : ''}
                                    </span>
                                </div>
                            </div>`;
                    }).join('')}</div>`;
                };
                const bindQuoteHandlers = () => {
                    bodyEl.querySelectorAll('[data-pin-sub]').forEach((btn) => {
                        btn.addEventListener('click', () => { _pinnedSubTab = btn.dataset.pinSub; renderCdTab('pinned'); });
                    });
                    bodyEl.querySelectorAll('[data-q-jump]').forEach((btn) => {
                        btn.addEventListener('click', () => {
                            window.closeOrionChannelDetails();
                            if (typeof window.jumpToMessageById === 'function') window.jumpToMessageById(btn.dataset.qJump);
                        });
                    });
                    bodyEl.querySelectorAll('[data-q-del]').forEach((btn) => {
                        btn.addEventListener('click', async () => {
                            const qid = btn.dataset.qDel;
                            if (!qid) return;
                            try {
                                await remove(ref(db, `quoteHallOfFame/${cid}/${qid}`));
                                showNotification?.('Quote removed.', 'info');
                                renderCdTab('pinned');
                            } catch (err) {
                                showNotification?.('Could not remove quote.', 'error');
                            }
                        });
                    });
                };
                if (cachedQuotes) {
                    bodyEl.innerHTML = renderQuotesHtml(cachedQuotes);
                    bindQuoteHandlers();
                } else {
                    bodyEl.innerHTML = `${subHtml}<p class="orion-cd-empty">Loading quotes...</p>`;
                }
                get(ref(db, `quoteHallOfFame/${cid}`)).then((snap) => {
                    const fresh = snap.val() || {};
                    window.Orion?.store?.setMeta?.(cacheKey, fresh);
                    if (_activeTab === 'pinned' && _pinnedSubTab === 'quotes' && orionState.currentChatId === cid) {
                        bodyEl.innerHTML = renderQuotesHtml(fresh);
                        bindQuoteHandlers();
                    }
                }).catch(() => {});
                return;
            } else {
                const listHtml = !pins.length
                    ? `<p class="orion-cd-empty">No pinned messages in this chat.</p>`
                    : pins.map((p) => `<div class="orion-cd-list-row" data-cd-pin="${escapeHTML(p.msgId || '')}"><div style="min-width:0;"><strong style="display:block;font-size:13px;">${escapeHTML(p.senderName || 'Pinned')}</strong><small style="opacity:0.74;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHTML(p.previewText || 'Message')}</small></div></div>`).join('');
                bodyEl.innerHTML = `${subHtml}${listHtml}`;
                bodyEl.querySelectorAll('[data-cd-pin]').forEach((row) => {
                    row.addEventListener('click', () => {
                        const mid = row.dataset.cdPin;
                        window.closeOrionChannelDetails();
                        if (mid && typeof window.jumpToMessageById === 'function') window.jumpToMessageById(mid);
                    });
                });
            }
            bodyEl.querySelectorAll('[data-pin-sub]').forEach((btn) => {
                btn.addEventListener('click', () => { _pinnedSubTab = btn.dataset.pinSub; renderCdTab('pinned'); });
            });
            return;
        }

        if (_activeTab === 'media') {
            const subHtml = `
                <div class="orion-hub-subtabs">
                    <button type="button" class="orion-hub-subtab${_mediaSubTab === 'media' ? ' active' : ''}" data-media-sub="media">Media</button>
                    <button type="button" class="orion-hub-subtab${_mediaSubTab === 'files' ? ' active' : ''}" data-media-sub="files">Files &amp; Links</button>
                </div>`;
            if (_mediaSubTab === 'files') {
                const fileEls = Array.from(document.querySelectorAll('#messages-container .chat-file-card'));
                const links = Array.from(document.querySelectorAll('#messages-container .msg-text-body a[href^="http"]')).slice(-30).reverse();
                const filesHtml = fileEls.map((el) => {
                    const name = el.querySelector('.chat-file-name')?.textContent?.trim() || 'Attachment';
                    const href = el.querySelector('.chat-file-download-btn')?.getAttribute('href') || '#';
                    return `<a class="orion-cd-list-row" href="${escapeHTML(href)}" target="_blank" rel="noopener noreferrer" style="color:#fff;text-decoration:none;"><span>📄</span><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHTML(name)}</span></a>`;
                }).join('');
                const linksHtml = links.map((a) => `<a class="orion-cd-list-row" href="${escapeHTML(a.href)}" target="_blank" rel="noopener noreferrer" style="color:#93c5fd;text-decoration:none;"><span>🔗</span><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHTML(a.href)}</span></a>`).join('');
                bodyEl.innerHTML = `${subHtml}${(!fileEls.length && !links.length) ? '<p class="orion-cd-empty">No files or links loaded yet.</p>' : filesHtml + linksHtml}`;
            } else {
                const mediaNodes = Array.from(document.querySelectorAll('#messages-container .chat-embedded-image, #messages-container .chat-video-wrapper, #messages-container .chat-video-facade'));
                if (!mediaNodes.length) {
                    bodyEl.innerHTML = `${subHtml}<p class="orion-cd-empty">No shared media loaded yet.</p>`;
                } else {
                    const rev = mediaNodes.slice(-60).reverse();
                    bodyEl.innerHTML = `${subHtml}<div class="orion-cd-media-grid">${rev.map((el, i) => {
                        if (el.classList.contains('chat-video-wrapper') || el.classList.contains('chat-video-facade')) {
                            const vUrl = el.dataset.videoUrl || el.dataset.rawVideoUrl || '';
                            const posterSrc = el.dataset.videoPoster || el.querySelector('video')?.getAttribute('poster') || el.querySelector('.chat-video-facade-poster')?.getAttribute('src') || '';
                            return `<div class="orion-cd-media-tile is-video" role="button" tabindex="0" data-cd-vid-idx="${i}" data-video-url="${escapeHTML(vUrl)}">${posterSrc ? `<img src="${escapeHTML(posterSrc)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" alt="Video">` : `<div class="orion-cd-video-placeholder"></div>`}<span class="orion-cd-video-play-badge" aria-hidden="true">▶</span></div>`;
                        }
                        return `<div class="orion-cd-media-tile" data-cd-img-idx="${i}"><img src="${escapeHTML(el.src)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" alt=""></div>`;
                    }).join('')}</div>`;
                    bodyEl.querySelectorAll('[data-cd-img-idx]').forEach((tile) => {
                        tile.addEventListener('click', () => {
                            const targetImg = rev[Number(tile.dataset.cdImgIdx)];
                            if (targetImg && typeof window.openOrionImageLightbox === 'function') {
                                window.openOrionImageLightbox({ el: targetImg, url: targetImg.dataset.rawUrl || targetImg.src, displayUrl: targetImg.src });
                            }
                        });
                    });
                    bodyEl.querySelectorAll('[data-cd-vid-idx]').forEach((tile) => {
                        tile.addEventListener('click', () => {
                            const targetFac = rev[Number(tile.dataset.cdVidIdx)];
                            const vUrl = tile.dataset.videoUrl || targetFac?.dataset?.videoUrl || targetFac?.dataset?.rawVideoUrl || '';
                            if (vUrl && typeof window.openVideoLightbox === 'function') window.openVideoLightbox(vUrl, 'Video');
                        });
                    });
                }
            }
            bodyEl.querySelectorAll('[data-media-sub]').forEach((btn) => {
                btn.addEventListener('click', () => { _mediaSubTab = btn.dataset.mediaSub; renderCdTab('media'); });
            });
            return;
        }

        if (_activeTab === 'management') {
            const gId = cData.groupId || cid;
            bodyEl.innerHTML = `
                <div class="orion-hub-row">
                    <div>
                        <div class="orion-hub-row-title">Edit Group</div>
                        <div class="orion-hub-row-desc">Change group name, description, avatar, and auto-delete timer.</div>
                    </div>
                    <button type="button" class="glass-btn-secondary settings-compact-btn" data-mgmt-act="edit">Edit</button>
                </div>
                <div class="orion-hub-row">
                    <div>
                        <div class="orion-hub-row-title">Roles &amp; Permissions</div>
                        <div class="orion-hub-row-desc">Configure custom roles, badges, and member permissions.</div>
                    </div>
                    <button type="button" class="glass-btn-secondary settings-compact-btn" data-mgmt-act="roles">Manage</button>
                </div>
                <div class="orion-hub-row">
                    <div>
                        <div class="orion-hub-row-title">Bans &amp; Moderation</div>
                        <div class="orion-hub-row-desc">Review active bans, warnings, and moderation actions.</div>
                    </div>
                    <button type="button" class="glass-btn-secondary settings-compact-btn" data-mgmt-act="bans">Open</button>
                </div>
            `;
            bodyEl.querySelectorAll('[data-mgmt-act]').forEach((btn) => {
                btn.addEventListener('click', () => {
                    const act = btn.dataset.mgmtAct;
                    window.closeOrionChannelDetails();
                    if (act === 'edit') openEditGroupModal(cid, cData.groupTitle || cData.title, cData.description, cData.creatorId);
                    else if (act === 'roles' && typeof window.Orion?.openGroupRolesModal === 'function') window.Orion.openGroupRolesModal(gId, 'roles');
                    else if (act === 'bans' && typeof window.Orion?.openGroupRolesModal === 'function') window.Orion.openGroupRolesModal(gId, 'bans');
                });
            });
        }
    }

    window.openOrionChannelDetails = function(tab = 'overview') {
        if (!sheet || !orionState.currentChatId) return;
        const cid = orionState.currentChatId;
        const cData = orionState.currentChatData || {};
        const isSaved = isSavedMessagesChatId(cid);
        const isGroupOrCh = Boolean(cData.isGroup || cData.isChannel || cData.groupId || isSystemChannelId(cid));
        const isDm = !isSaved && !isGroupOrCh;
        const dmPartnerUid = isDm ? window.Orion?.getDmPartnerUid?.(cid) : null;
        const title = document.getElementById('chat-title-text')?.textContent || cData.groupTitle || cData.name || cData.title || 'Channel';
        const groupPic = isGroupOrCh ? (cData.profilePic || (cData.groupId ? groupProfilePics.get(cData.groupId) : null) || '') : '';
        // Single shared Co-Admin / Owner / Global Admin permission helper
        window.Orion = window.Orion || {};
        window.Orion.canManageGroupInfo = function(groupData, uid = auth?.currentUser?.uid) {
            if (!uid) return false;
            if (window.isGlobalAdmin?.()) return true;
            const g = groupData || {};
            const ownerId = g.creatorId || g.owner || g.createdBy || '';
            if (ownerId && ownerId === uid) return true;
            const roleVal = String(g.roles?.[uid] || orionState.currentChatMemberData?.[uid]?.role || '').toLowerCase();
            if (roleVal === 'admin' || roleVal === 'co_admin' || roleVal === 'co-admin' || roleVal === 'owner') return true;
            const gId = g.groupId || orionState.currentChatData?.groupId || orionState.currentChatId;
            if (gId && typeof window.Orion?.hasGroupPerm === 'function') {
                if (window.Orion.hasGroupPerm(gId, 'coAdmin', uid) || window.Orion.hasGroupPerm(gId, 'manage_group', uid)) return true;
            }
            return false;
        };

        const myUid = auth?.currentUser?.uid;
        const canManage = isGroupOrCh && Boolean(window.Orion.canManageGroupInfo(cData, myUid));
        const autoDelLabel = isGroupOrCh ? formatAutoDeleteLabel(cData) : '';

        // Single synced member list & count source for BOTH header and Members tab
        const memberList = Array.from(currentChatMemberNames.entries());
        const memberCount = memberList.length;

        _hubCtx = { isDm, isSaved, isGroupOrCh, dmPartnerUid, memberList, memberCount, title, groupPic, cData, canManage, autoDelLabel };

        const avatarMarkup = isDm && dmPartnerUid
            ? (window.Orion?.ui?.renderAvatarHtml?.(currentChatMemberPics.get(dmPartnerUid) || '', { size: 40, iconSize: 19, imgClass: 'orion-cd-header-avatar-img', fallbackClass: 'orion-default-avatar', alt: title }) || '')
            : (groupPic
                ? `<img src="${escapeHTML(window.toDisplayableDriveImageUrl(groupPic))}" class="orion-cd-header-avatar-img" style="width:40px;height:40px;" referrerpolicy="no-referrer" alt="${escapeHTML(title)}" onerror="window.Orion.ui.applyAvatarFallback(this, 40, 19)">`
                : `<div class="orion-default-avatar is-group" style="width:40px;height:40px;">${window.getOrionSvg?.(isSaved ? 'bookmark' : (cData.isChannel && !cData.groupId ? 'megaphone' : 'users'), 19) || ''}</div>`);

        if (headerAvatarEl) headerAvatarEl.innerHTML = avatarMarkup;
        if (mobileAvatarEl) mobileAvatarEl.innerHTML = avatarMarkup;
        if (titleEl) titleEl.textContent = title;
        if (mobileTitleEl) mobileTitleEl.textContent = title;

        const subText = isDm
            ? 'Direct Message'
            : (isSaved ? 'Saved Messages' : `${memberCount} member${memberCount === 1 ? '' : 's'}${autoDelLabel ? ` · ${autoDelLabel}` : ''}`);
        if (subEl) subEl.textContent = subText;
        if (mobileSubEl) mobileSubEl.textContent = subText;

        if (mgmtTabBtn) mgmtTabBtn.style.display = canManage ? '' : 'none';
        if (backdrop) backdrop.style.display = 'flex';
        sheet.style.display = 'flex';
        renderCdTab(tab === 'members' ? 'members' : (tab || 'overview'));
    };
    window.closeOrionChannelDetails = function() {
        if (backdrop) backdrop.style.display = 'none';
        if (sheet) sheet.style.display = 'none';
    };

    backdrop?.addEventListener('click', (e) => {
        if (e.target === backdrop) window.closeOrionChannelDetails();
    });
    document.getElementById('orion-cd-close-btn')?.addEventListener('click', () => window.closeOrionChannelDetails());
    document.getElementById('orion-cd-mobile-close-btn')?.addEventListener('click', () => window.closeOrionChannelDetails());
    sheet?.querySelectorAll('.orion-cd-tab').forEach((btn) => {
        btn.addEventListener('click', () => renderCdTab(btn.dataset.cdTab));
    });
})();

// ============================================================================
// DM SIDEBAR CONTEXT MENU, PER-USER CLEAR CHAT & FULL USER BLOCKING SYSTEM
// ============================================================================
(function initDmContextAndBlockingSystem() {
    window.Orion = window.Orion || {};
    const blockedUsers = new Set();
    const dmClearedAt = new Map();
    const blockedProfileCache = new Map();
    let _blockedUnsub = null;
    let _dmStateUnsub = null;
    let _ctxMenuEl = null;
    let _ctxCurrentTarget = null;
    let _activeUidForBlock = null;

    window.Orion.blockedUsers = blockedUsers;
    window.Orion.dmClearedAt = dmClearedAt;

    function getDmPartnerUid(chatId) {
        if (!chatId || isSavedMessagesChatId(chatId) || isSystemChannelId(chatId)) return null;
        const meta = allChatsStore.get(chatId);
        if (meta && (meta.isGroup || meta.isChannel || meta.type === 'channel' || meta.groupId)) return null;
        const myUid = auth?.currentUser?.uid || '';
        const parts = String(chatId).split('_');
        if (parts.length !== 2) return null;
        if (myUid && parts.includes(myUid)) {
            return parts.find((p) => p && p !== myUid) || null;
        }
        return null;
    }

    function isUserBlocked(uid) {
        if (!uid) return false;
        return blockedUsers.has(String(uid));
    }

    function isDmPartnerBlockedByMe(chatId) {
        const pUid = getDmPartnerUid(chatId);
        return Boolean(pUid && blockedUsers.has(pUid));
    }

    function isDmPartnerBlocked(chatId) {
        return isDmPartnerBlockedByMe(chatId);
    }

    function getDmClearedAt(dmId) {
        if (!dmId) return 0;
        const memVal = Number(dmClearedAt.get(dmId) || 0);
        const storeVal = Number(window.Orion?.store?.getChatState?.(dmId)?.clearedAt || 0);
        return Math.max(memVal, storeVal);
    }

    function isMessageClearedForUser(chatId, msgData) {
        if (!chatId || !msgData) return false;
        if (msgData.pinned === true) return false;
        const cutoff = getDmClearedAt(chatId);
        if (!cutoff || cutoff <= 0) return false;
        const ts = Number(msgData.timestamp || 0);
        return ts > 0 && ts <= cutoff;
    }

    function refreshAllSidebarPreviews() {
        chatLinkUiUpdaters.forEach((fn, cid) => {
            try {
                const stored = allChatsStore.get(cid);
                fn(Boolean(stored?.isUnread), Number(stored?.mentionCount || 0));
            } catch (_) {}
        });
    }

    function syncBlockedComposerState(chatId = orionState.currentChatId) {
        const bar = document.getElementById('dm-blocked-bar');
        const barText = document.getElementById('dm-blocked-bar-text');
        const unblockBtn = document.getElementById('dm-blocked-unblock-btn');
        const wrapper = document.getElementById('message-input-wrapper');
        const msgInput = document.getElementById('message-input');
        if (!bar || !wrapper) return;

        const pUid = getDmPartnerUid(chatId);
        const isBlocked = Boolean(pUid && blockedUsers.has(pUid));
        if (!isBlocked) {
            bar.style.display = 'none';
            wrapper.style.display = '';
            if (msgInput) msgInput.disabled = false;
            return;
        }

        const cachedName = document.getElementById('chat-title-text')?.textContent?.trim()
            || blockedProfileCache.get(pUid)?.displayName
            || window.Orion?.store?.getUser?.(pUid)?.displayName
            || 'this user';
        if (barText) barText.textContent = `You blocked ${cachedName}.`;
        bar.style.display = 'flex';
        wrapper.style.display = 'none';
        if (msgInput) msgInput.disabled = true;
        if (unblockBtn) {
            unblockBtn.onclick = () => unblockUser(pUid, cachedName);
        }
    }

    function refreshGroupBlockedMessages() {
        const feed = document.getElementById('messages-container');
        const cid = orionState.currentChatId;
        if (!feed || !cid) return;
        const cache = window.chatMessageCache?.get?.(cid);
        if (!cache || !(cache.messages instanceof Map)) return;
        const isGroupOrCh = Boolean(
            orionState.currentChatData?.isGroup ||
            orionState.currentChatData?.isChannel ||
            orionState.currentChatData?.groupId ||
            isSystemChannelId(cid)
        );
        if (!isGroupOrCh) return;

        feed.querySelectorAll('.msg-wrapper[data-msg-id]').forEach((el) => {
            const mid = el.dataset.msgId;
            const sUid = el.dataset.senderId;
            if (!mid || !sUid || sUid === auth?.currentUser?.uid || sUid === 'system') return;
            const shouldCollapse = blockedUsers.has(sUid);
            const isCollapsed = el.dataset.blockedCollapsed === '1';
            if (shouldCollapse !== isCollapsed) {
                const msgData = cache.messages.get(mid);
                if (!msgData) return;
                const rebuilt = buildMessageElement(mid, msgData, el.classList.contains('consecutive'));
                el.replaceWith(rebuilt);
                window.updateMessageGrouping?.(rebuilt);
            }
        });
    }

    async function renderBlockedUsersSettingsList() {
        const listEl = document.getElementById('settings-blocked-users-list');
        if (!listEl) return;
        const uids = Array.from(blockedUsers);
        if (!uids.length) {
            listEl.innerHTML = `<div class="orion-blocked-empty">No blocked users</div>`;
            return;
        }
        const rows = await Promise.all(uids.map(async (uid) => {
            let info = blockedProfileCache.get(uid) || window.Orion?.store?.getUser?.(uid) || null;
            if (!info || !info.displayName) {
                try {
                    const snap = await get(ref(db, `users/${uid}`));
                    const uData = snap.val() || {};
                    info = {
                        uid,
                        displayName: getDisplayName(uData) || 'User',
                        avatar: uData.profilePic || ''
                    };
                    blockedProfileCache.set(uid, info);
                } catch (_) {
                    info = { uid, displayName: 'User', avatar: '' };
                }
            }
            const name = info.displayName || 'User';
            const pic = info.avatar ? window.toDisplayableDriveImageUrl(info.avatar) : '';
            const initials = escapeHTML(name.slice(0, 1).toUpperCase() || 'U');
            return `
                <div class="orion-blocked-user-row" data-blocked-uid="${escapeHTML(uid)}">
                    <div class="orion-blocked-user-avatar">${pic ? `<img src="${escapeHTML(pic)}" referrerpolicy="no-referrer" alt="" onerror="window.handleDriveImgError(this)">` : initials}</div>
                    <span class="orion-blocked-user-name">${escapeHTML(name)}</span>
                    <button type="button" class="orion-blocked-unblock-btn" data-unblock-uid="${escapeHTML(uid)}" data-unblock-name="${escapeHTML(name)}">Unblock</button>
                </div>
            `;
        }));
        listEl.innerHTML = rows.join('');
        listEl.querySelectorAll('[data-unblock-uid]').forEach((btn) => {
            btn.addEventListener('click', () => {
                unblockUser(btn.dataset.unblockUid, btn.dataset.unblockName || 'User');
            });
        });
    }

    async function blockUser(targetUid, displayName = 'this user') {
        const myUid = auth?.currentUser?.uid;
        if (!myUid || !targetUid || targetUid === myUid) return false;
        const cleanName = String(displayName || 'this user').trim();
        const confirmed = await showConfirm(
            `Block ${cleanName}?`,
            `${cleanName} won't be able to send you DMs, call you, or send game invites. You can unblock them anytime in Settings.`,
            false,
            '',
            'Cancel',
            'Block'
        );
        if (!confirmed) return false;
        try {
            blockedUsers.add(targetUid);
            window.Orion?.store?.setBlockedUsers?.(Array.from(blockedUsers));
            await set(ref(db, `users/${myUid}/blockedUsers/${targetUid}`), true);
            syncBlockedComposerState();
            refreshGroupBlockedMessages();
            renderBlockedUsersSettingsList();
            showNotification(`Blocked ${cleanName}.`, 'info');
            return true;
        } catch (err) {
            console.error('[Block] Failed to block user:', err);
            blockedUsers.delete(targetUid);
            showNotification('Could not block user. Please try again.', 'error');
            return false;
        }
    }

    async function unblockUser(targetUid, displayName = 'this user') {
        const myUid = auth?.currentUser?.uid;
        if (!myUid || !targetUid) return false;
        const cleanName = String(displayName || 'this user').trim();
        try {
            blockedUsers.delete(targetUid);
            window.Orion?.store?.setBlockedUsers?.(Array.from(blockedUsers));
            await remove(ref(db, `users/${myUid}/blockedUsers/${targetUid}`));
            syncBlockedComposerState();
            refreshGroupBlockedMessages();
            renderBlockedUsersSettingsList();
            showNotification(`Unblocked ${cleanName}.`, 'success');
            return true;
        } catch (err) {
            console.error('[Block] Failed to unblock user:', err);
            blockedUsers.add(targetUid);
            showNotification('Could not unblock user. Please try again.', 'error');
            return false;
        }
    }

    async function clearDmChat(dmId, displayName = 'this chat') {
        const myUid = auth?.currentUser?.uid;
        if (!myUid || !dmId) return false;
        const confirmed = await showConfirm(
            'Clear chat history for you?',
            'Pinned messages will stay preserved, and the other person\'s copy of this conversation is unaffected.',
            false,
            '',
            'Cancel',
            'Clear Chat'
        );
        if (!confirmed) return false;
        const cutoff = typeof window.getServerTime === 'function' ? Math.max(Date.now(), window.getServerTime()) : Date.now();
        try {
            dmClearedAt.set(dmId, cutoff);
            window.Orion?.store?.updateChatState?.(dmId, { clearedAt: cutoff });
            window.Orion?.store?.pruneClearedMessages?.(dmId, cutoff);

            await set(ref(db, `users/${myUid}/dmState/${dmId}/clearedAt`), cutoff);
            window.markChatAsRead?.(dmId);

            // Prune in-memory chatMessageCache
            const cache = window.chatMessageCache?.get?.(dmId);
            if (cache && cache.messages instanceof Map) {
                Array.from(cache.messages.entries()).forEach(([mid, m]) => {
                    if (m && m.pinned !== true && Number(m.timestamp || 0) <= cutoff) {
                        cache.messages.delete(mid);
                    }
                });
            }

            // Drop pooled DOM subtree for this DM so cleared messages never reappear on switch
            window.Orion?.dropChatViewFromPool?.(dmId);

            // Refresh open feed if this DM is active
            if (orionState.currentChatId === dmId) {
                const feed = document.getElementById('messages-container');
                if (feed) {
                    feed.querySelectorAll('.msg-wrapper[data-msg-id]').forEach((el) => {
                        const mid = el.dataset.msgId;
                        const cachedMsg = cache?.messages?.get?.(mid);
                        const ts = Number(el.dataset.timestamp || 0);
                        const isPinned = el.classList.contains('is-pinned') || cachedMsg?.pinned === true;
                        if (!isPinned && ts > 0 && ts <= cutoff) {
                            el.remove();
                        }
                    });
                    feed.querySelectorAll('.msg-wrapper[data-msg-id]').forEach((el) => window.updateMessageGrouping?.(el));
                    window.syncDateDividers?.(feed);
                    if (!feed.querySelector('[data-msg-id]') && typeof showChatEmptyState === 'function') {
                        showChatEmptyState(feed);
                    }
                }
            }

            // Update sidebar row preview immediately
            const updater = chatLinkUiUpdaters.get(dmId);
            if (typeof updater === 'function') updater(false, 0);

            showNotification(`Cleared chat history for ${displayName}.`, 'success');
            return true;
        } catch (err) {
            console.error('[ClearChat] Failed:', err);
            showNotification('Could not clear chat. Please try again.', 'error');
            return false;
        }
    }

    function initBlockedAndDmState(uid) {
        cleanupBlockedAndDmState();
        if (!uid) return;
        _activeUidForBlock = uid;

        // Instant hydration from local-store.js before network responds
        const cachedBlocked = window.Orion?.store?.getBlockedUsers?.() || [];
        cachedBlocked.forEach((b) => blockedUsers.add(b));
        syncBlockedComposerState();
        renderBlockedUsersSettingsList();

        _blockedUnsub = onValue(ref(db, `users/${uid}/blockedUsers`), (snap) => {
            if (_activeUidForBlock !== uid) return;
            blockedUsers.clear();
            const val = snap.val();
            if (val && typeof val === 'object') {
                Object.keys(val).forEach((k) => {
                    if (val[k]) blockedUsers.add(k);
                });
            }
            window.Orion?.store?.setBlockedUsers?.(Array.from(blockedUsers));
            syncBlockedComposerState();
            refreshGroupBlockedMessages();
            renderBlockedUsersSettingsList();
        });

        _dmStateUnsub = onValue(ref(db, `users/${uid}/dmState`), (snap) => {
            if (_activeUidForBlock !== uid) return;
            const val = snap.val();
            if (val && typeof val === 'object') {
                Object.entries(val).forEach(([cid, st]) => {
                    const cAt = Number(st?.clearedAt || 0);
                    if (cAt > 0) {
                        dmClearedAt.set(cid, cAt);
                        window.Orion?.store?.updateChatState?.(cid, { clearedAt: cAt });
                        window.Orion?.store?.pruneClearedMessages?.(cid, cAt);
                    }
                });
            }
            refreshAllSidebarPreviews();
        });
    }

    function cleanupBlockedAndDmState() {
        _activeUidForBlock = null;
        if (typeof _blockedUnsub === 'function') { try { _blockedUnsub(); } catch (_) {} _blockedUnsub = null; }
        if (typeof _dmStateUnsub === 'function') { try { _dmStateUnsub(); } catch (_) {} _dmStateUnsub = null; }
        blockedUsers.clear();
        dmClearedAt.clear();
        window.Orion?.clearChatViewPool?.();
        closeDmContextMenu();
    }

    function closeDmContextMenu() {
        if (_ctxMenuEl) {
            _ctxMenuEl.style.display = 'none';
            _ctxMenuEl.innerHTML = '';
        }
        _ctxCurrentTarget = null;
    }

    function ensureDmContextMenuEl() {
        if (_ctxMenuEl && _ctxMenuEl.parentElement === document.body) return _ctxMenuEl;
        _ctxMenuEl = document.getElementById('orion-dm-context-menu');
        if (!_ctxMenuEl) {
            _ctxMenuEl = document.createElement('div');
            _ctxMenuEl.id = 'orion-dm-context-menu';
            _ctxMenuEl.setAttribute('role', 'menu');
            _ctxMenuEl.style.display = 'none';
        }
        if (_ctxMenuEl.parentElement !== document.body) {
            document.body.appendChild(_ctxMenuEl);
        }
        return _ctxMenuEl;
    }

    async function toggleDmMute(dmId) {
        const myUid = auth?.currentUser?.uid;
        if (!myUid || !dmId || isSavedMessagesChatId(dmId)) return;
        const pref = typeof window.getEffectiveChatNotificationPref === 'function'
            ? window.getEffectiveChatNotificationPref(dmId)
            : { mode: 'all' };
        const isCurrentlyMuted = pref?.mode === 'muted';
        if (typeof window.setChatNotificationPref === 'function') {
            await window.setChatNotificationPref(dmId, isCurrentlyMuted ? 'all' : 'muted', 0);
            return;
        }
        try {
            if (isCurrentlyMuted) {
                orionState.chatNotificationPrefs?.delete?.(dmId);
                await remove(ref(db, `users/${myUid}/mutedChats/${dmId}`));
                await remove(ref(db, `userSettings/${myUid}/chatNotifications/${dmId}`));
                showNotification('Unmuted chat notifications.', 'info');
            } else {
                const payload = { mode: 'muted', mutedUntil: 0 };
                orionState.chatNotificationPrefs?.set?.(dmId, payload);
                await set(ref(db, `users/${myUid}/mutedChats/${dmId}`), { muted: true, mutedUntil: 0, updatedAt: Date.now() });
                await set(ref(db, `userSettings/${myUid}/chatNotifications/${dmId}`), payload);
                showNotification('Muted chat notifications.', 'info');
            }
            const upd = chatLinkUiUpdaters.get(dmId);
            if (typeof upd === 'function') upd(Boolean(allChatsStore.get(dmId)?.isUnread), Number(allChatsStore.get(dmId)?.mentionCount || 0));
        } catch (err) {
            console.error('[DmCtx] Toggle mute failed:', err);
            showNotification('Could not update mute setting.', 'error');
        }
    }

    function openDmContextMenu({ dmId, partnerUid = null, title = 'Chat', isSaved = false, x = 0, y = 0 }) {
        if (!dmId) return;
        const menu = ensureDmContextMenuEl();
        const pref = (!isSaved && typeof window.getEffectiveChatNotificationPref === 'function')
            ? window.getEffectiveChatNotificationPref(dmId)
            : { mode: 'all' };
        const isMuted = pref?.mode === 'muted';
        const isBlocked = Boolean(partnerUid && blockedUsers.has(partnerUid));

        const items = [];
        items.push(`<div class="orion-dm-ctx-header">${escapeHTML(title)}</div>`);
        if (!isSaved && partnerUid) {
            items.push(`<button type="button" class="orion-dm-ctx-item" role="menuitem" data-dm-ctx-act="profile"><span class="orion-ui-icon">${window.getOrionSvg?.('user', 15) || ''}</span><span>View Profile</span></button>`);
        }
        if (!isSaved) {
            items.push(`<button type="button" class="orion-dm-ctx-item" role="menuitem" data-dm-ctx-act="mute"><span class="orion-ui-icon">${window.getOrionSvg?.(isMuted ? 'bell' : 'bellOff', 15) || ''}</span><span>${isMuted ? 'Unmute' : 'Mute'}</span></button>`);
        }
        items.push(`<button type="button" class="orion-dm-ctx-item" role="menuitem" data-dm-ctx-act="clear"><span class="orion-ui-icon">${window.getOrionSvg?.('close', 15) || ''}</span><span>Clear Chat</span></button>`);
        if (!isSaved && partnerUid) {
            items.push(`<div class="orion-dm-ctx-sep"></div>`);
            items.push(`<button type="button" class="orion-dm-ctx-item${isBlocked ? '' : ' is-danger'}" role="menuitem" data-dm-ctx-act="block"><span class="orion-ui-icon">${window.getOrionSvg?.('ban', 15) || ''}</span><span>${isBlocked ? 'Unblock' : 'Block'}</span></button>`);
        }

        menu.innerHTML = items.join('');
        menu.style.display = 'flex';
        menu.style.left = '0px';
        menu.style.top = '0px';
        _ctxCurrentTarget = { dmId, partnerUid, title, isSaved };

        // Clamp strictly inside viewport bounds (8px margin)
        const rect = menu.getBoundingClientRect();
        const pad = 8;
        const clampedX = Math.max(pad, Math.min(x, window.innerWidth - rect.width - pad));
        const clampedY = Math.max(pad, Math.min(y, window.innerHeight - rect.height - pad));
        menu.style.left = `${clampedX}px`;
        menu.style.top = `${clampedY}px`;
        window.Orion?.pushMobileNavState?.('dm-context-menu');

        menu.querySelectorAll('[data-dm-ctx-act]').forEach((btn) => {
            btn.addEventListener('click', (ev) => {
                ev.stopPropagation();
                const act = btn.dataset.dmCtxAct;
                const tgt = _ctxCurrentTarget;
                closeDmContextMenu();
                if (!tgt) return;
                if (act === 'profile' && tgt.partnerUid) {
                    if (typeof window.openMiniProfilePopover === 'function') {
                        window.openMiniProfilePopover({ targetUid: tgt.partnerUid, chatId: tgt.dmId });
                    } else if (typeof window.showUserProfile === 'function') {
                        window.showUserProfile(tgt.partnerUid, tgt.dmId);
                    }
                } else if (act === 'mute') {
                    toggleDmMute(tgt.dmId);
                } else if (act === 'clear') {
                    clearDmChat(tgt.dmId, tgt.title);
                } else if (act === 'block' && tgt.partnerUid) {
                    if (blockedUsers.has(tgt.partnerUid)) unblockUser(tgt.partnerUid, tgt.title);
                    else blockUser(tgt.partnerUid, tgt.title);
                }
            });
        });
    }

    // Delegated contextmenu (desktop) + 450ms long-press (mobile) on #chats-list
    const listEl = document.getElementById('chats-list');
    if (listEl) {
        listEl.addEventListener('contextmenu', (e) => {
            const row = e.target?.closest?.('.chat-link.dm-link');
            if (!row) return;
            const dmId = row.dataset.chatId || (row.id ? row.id.replace(/^link-/, '') : '');
            if (!dmId) return;
            e.preventDefault();
            e.stopPropagation();
            openDmContextMenu({
                dmId,
                partnerUid: row.dataset.dmPartnerUid || getDmPartnerUid(dmId),
                title: row.dataset.chatTitle || row.querySelector('strong')?.textContent?.trim() || 'Chat',
                isSaved: row.dataset.isSaved === '1' || isSavedMessagesChatId(dmId),
                x: e.clientX,
                y: e.clientY
            });
        });

        let lpTimer = null;
        let lpRow = null;
        let lpX = 0;
        let lpY = 0;
        let lpTriggered = false;
        const cancelLp = () => {
            if (lpTimer) {
                clearTimeout(lpTimer);
                lpTimer = null;
            }
        };

        listEl.addEventListener('touchstart', (e) => {
            if (!e.touches || e.touches.length !== 1) { cancelLp(); return; }
            const row = e.target?.closest?.('.chat-link.dm-link');
            if (!row) { cancelLp(); return; }
            const dmId = row.dataset.chatId || (row.id ? row.id.replace(/^link-/, '') : '');
            if (!dmId) { cancelLp(); return; }
            cancelLp();
            lpTriggered = false;
            lpRow = row;
            lpX = e.touches[0].clientX;
            lpY = e.touches[0].clientY;
            lpTimer = setTimeout(() => {
                lpTimer = null;
                lpTriggered = true;
                row.dataset.suppressNextClick = '1';
                setTimeout(() => { delete row.dataset.suppressNextClick; }, 500);
                try { window.Orion?.native?.haptics?.impact?.('medium'); } catch (_) {}
                openDmContextMenu({
                    dmId,
                    partnerUid: row.dataset.dmPartnerUid || getDmPartnerUid(dmId),
                    title: row.dataset.chatTitle || row.querySelector('strong')?.textContent?.trim() || 'Chat',
                    isSaved: row.dataset.isSaved === '1' || isSavedMessagesChatId(dmId),
                    x: lpX,
                    y: lpY
                });
            }, 450);
        }, { passive: true });

        listEl.addEventListener('touchmove', (e) => {
            if (!lpTimer || !e.touches || !e.touches[0]) return;
            const dx = Math.abs(e.touches[0].clientX - lpX);
            const dy = Math.abs(e.touches[0].clientY - lpY);
            if (dx > 12 || dy > 12) cancelLp();
        }, { passive: true });

        listEl.addEventListener('touchend', (e) => {
            cancelLp();
            if (lpTriggered) {
                if (e.cancelable) e.preventDefault();
                lpTriggered = false;
            }
            lpRow = null;
        });

        listEl.addEventListener('touchcancel', () => {
            cancelLp();
            lpTriggered = false;
            lpRow = null;
        });

        listEl.addEventListener('scroll', () => closeDmContextMenu(), { passive: true });
    }

    // Outside-tap dismissal
    document.addEventListener('pointerdown', (e) => {
        if (!_ctxMenuEl || _ctxMenuEl.style.display === 'none') return;
        if (!e.target?.closest?.('#orion-dm-context-menu')) {
            closeDmContextMenu();
        }
    }, true);

    // Refresh Blocked Users list whenever Settings opens
    document.addEventListener('click', (e) => {
        if (e.target?.closest?.('[data-tab="account"], #open-settings-btn, #o2-rail-settings-btn')) {
            setTimeout(() => renderBlockedUsersSettingsList(), 80);
        }
    });

    Object.assign(window.Orion, {
        getDmPartnerUid,
        isUserBlocked,
        isDmPartnerBlocked,
        isDmPartnerBlockedByMe,
        getDmClearedAt,
        isMessageClearedForUser,
        syncBlockedComposerState,
        refreshGroupBlockedMessages,
        renderBlockedUsersSettingsList,
        blockUser,
        unblockUser,
        clearDmChat,
        initBlockedAndDmState,
        cleanupBlockedAndDmState,
        openDmContextMenu,
        closeDmContextMenu
    });
})();

// ============================================================================
// HOT CHAT DOM POOL (LRU), VIDEO FACADE COORDINATOR & PERFORMANCE MODE UI
// ============================================================================
(function initHotChatPoolAndPerfMode() {
    window.Orion = window.Orion || {};
    const chatViewPool = new Map(); // chatId -> { frag, scrollTop, wasAtBottom, lastSenderId, oldestLoadedKey, oldestLoadedTimestamp, hasMoreMessages, lastUsed }

    function getPoolCap() {
        return Number(window.Orion?.perf?.getCaps?.().domPool || 4);
    }

    function collapseActiveVideoFacades(exceptEl = null) {
        document.querySelectorAll('.chat-video-facade.is-playing').forEach((fac) => {
            if (exceptEl && fac === exceptEl) return;
            if (typeof fac._restorePoster === 'function') fac._restorePoster();
        });
    }

    function pauseAllMediaInContainer(cont) {
        if (!cont) return;
        cont.querySelectorAll('video, audio').forEach((el) => {
            try { el.pause(); } catch (_) {}
        });
        cont.querySelectorAll('.chat-video-facade.is-playing').forEach((fac) => {
            if (typeof fac._restorePoster === 'function') fac._restorePoster();
        });
    }

    function trimChatViewPool() {
        const cap = getPoolCap();
        while (chatViewPool.size > cap) {
            let oldestKey = null;
            let oldestTs = Infinity;
            chatViewPool.forEach((v, k) => {
                if (v.lastUsed < oldestTs) {
                    oldestTs = v.lastUsed;
                    oldestKey = k;
                }
            });
            if (!oldestKey) break;
            chatViewPool.delete(oldestKey);
        }
    }

    function saveChatViewToPool(chatId, cont, cacheEntry = null) {
        if (!chatId || !cont) return;
        pauseAllMediaInContainer(cont);
        if (!cont.querySelector('[data-msg-id]')) {
            chatViewPool.delete(chatId);
            return;
        }
        const distFromBottom = typeof window.getDistanceFromBottom === 'function'
            ? window.getDistanceFromBottom(cont)
            : Math.max(0, cont.scrollHeight - cont.scrollTop - cont.clientHeight);
        const wasAtBottom = Boolean(distFromBottom <= 160 || orionState.isPinnedToBottom !== false);
        const scrollTop = cont.scrollTop;
        const msgNodes = cont.querySelectorAll('[data-msg-id]');
        const lastNode = msgNodes.length ? msgNodes[msgNodes.length - 1] : null;
        const lastSenderId = lastNode?.dataset?.senderId || null;
        const frag = document.createDocumentFragment();
        while (cont.firstChild) frag.appendChild(cont.firstChild);

        chatViewPool.set(chatId, {
            frag,
            scrollTop,
            wasAtBottom,
            lastSenderId,
            oldestLoadedKey: cacheEntry?.oldestLoadedKey || null,
            oldestLoadedTimestamp: Number(cacheEntry?.oldestLoadedTimestamp || 0),
            hasMoreMessages: Boolean(cacheEntry?.hasMoreMessages ?? cacheEntry?.hasMore),
            lastUsed: Date.now()
        });
        trimChatViewPool();
    }

    function takeChatViewFromPool(chatId) {
        if (!chatId || !chatViewPool.has(chatId)) return null;
        const entry = chatViewPool.get(chatId);
        chatViewPool.delete(chatId);
        entry.lastUsed = Date.now();
        return entry;
    }

    function clearChatViewPool() {
        chatViewPool.clear();
    }

    function dropChatViewFromPool(chatId) {
        if (chatId) chatViewPool.delete(chatId);
    }

    // Performance Mode Segmented Toggle (Settings -> App & System)
    function syncPerfModeUi() {
        const mode = window.Orion?.perf?.getMode?.() || 'auto';
        const tier = window.Orion?.perf?.getTier?.() || 'mid';
        const caps = window.Orion?.perf?.getCaps?.() || {};
        document.querySelectorAll('#orion-perf-mode-toggle .orion-perf-btn').forEach((btn) => {
            const active = btn.dataset.perfMode === mode;
            btn.classList.toggle('is-active', active);
            btn.setAttribute('aria-checked', active ? 'true' : 'false');
        });
        const hint = document.getElementById('orion-perf-mode-hint');
        if (hint) {
            const tierLabel = tier === 'low' ? 'Lite (<=4GB)' : (tier === 'high' ? 'High (Flagship)' : 'Balanced (Mid)');
            hint.textContent = `Active tier: ${tierLabel} · Hot pool: ${caps.domPool || 4} chats · RAM cap: ${Math.round((caps.ramBytes || 0) / (1024 * 1024))}MB.`;
        }
    }

    function bindPerfModeControls() {
        const group = document.getElementById('orion-perf-mode-toggle');
        if (!group || group.dataset.bound === '1') return;
        group.dataset.bound = '1';
        group.querySelectorAll('.orion-perf-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
                const nextMode = btn.dataset.perfMode || 'auto';
                window.Orion?.perf?.setMode?.(nextMode);
                syncPerfModeUi();
                showNotification?.(`Performance Mode: ${nextMode.charAt(0).toUpperCase() + nextMode.slice(1)}`, 'info');
            });
        });
        syncPerfModeUi();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', bindPerfModeControls, { once: true });
    } else {
        bindPerfModeControls();
    }

    // Refresh perf hint & cache stats when opening Settings
    document.addEventListener('click', (e) => {
        if (e.target?.closest?.('[data-tab="account"], #open-settings-btn, #o2-rail-settings-btn')) {
            setTimeout(() => {
                syncPerfModeUi();
                const el = document.getElementById('local-cache-summary');
                if (el && window.Orion?.store?.getStats) {
                    const st = window.Orion.store.getStats();
                    const previews = Number(st.linkPreviewsCached || 0);
                    el.textContent = `${st.chatsCached} chat${st.chatsCached === 1 ? '' : 's'} · ${st.usersCached} profile${st.usersCached === 1 ? '' : 's'} · ${previews} preview${previews === 1 ? '' : 's'} · ${st.mediaCached} media`;
                }
            }, 90);
        }
    });

    Object.assign(window.Orion, {
        collapseActiveVideoFacades,
        saveChatViewToPool,
        takeChatViewFromPool,
        trimChatViewPool,
        clearChatViewPool,
        dropChatViewFromPool,
        syncPerfModeUi
    });
})();
