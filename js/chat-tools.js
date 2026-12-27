/* OrionWeb/js/chat-tools.js — Connection Monitor, Pagination/Unread/Jump, Pins, Context Pill, Search, Media Drawer & Offline Queue */

import { orionState, Orion, db, auth, currentChatMemberNames, currentChatMemberPics, currentChatMemberBadges, userNameplateCache, localPendingUnreadChatIds, isUserBetaOrAdmin, isBetaChatOrGroup, BETA_TESTS_GROUP_ID, formatSmartTimestamp, escapeHTML, showNotification, getChatMessagesBasePath, getDisplayName, BUG_REPORTS_CHANNEL_ID, isSavedMessagesChatId, isSystemChannelId, fetchWorkerWithAuth, CLOUDFLARE_FCM_WORKER_URL, chatLinkUiUpdaters, allChatsStore, recentUserMessages, SPAM_MESSAGE_HISTORY_LENGTH, formatStorageBytes, openAnimatedModal, closeAnimatedModal, copyTextToClipboard, SAVED_MESSAGES_CHAT_ID, onValue, ref, update, get, remove, push, query, orderByChild, startAt, limitToFirst, serverTimestamp, set, runTransaction, increment } from './config.js';

import { markBugReportSentNow, dispatchBugReportToAppsScript, getGroupRoleInfo, openGroupRoleModal, removeMemberFromGroup } from './moderation.js';

import { resolveNameplateId, applyNameplateToElement } from './themes-effects.js';

import { renderQrToCanvas, generateQrDataUrl } from './qr.js';

import { formatChatPreviewText, COUNTDOWN_TOKEN_REGEX, parseCountdownToken, formatCountdownCompactStatus, updateAllCountdownCards, findCachedUserByAuthorQuery, linkifyAndEmbed, parseQuoteCommand } from './commands.js';

// Late-bound cross-module callbacks registered on Orion.fn
const buildMessageElement = (...args) => Orion.fn.buildMessageElement?.(...args);
const buildQuickActionsBar = (...args) => Orion.fn.buildQuickActionsBar?.(...args);
const showUserProfile = (...args) => Orion.fn.showUserProfile?.(...args);
const replyToMessage = (...args) => Orion.fn.replyToMessage?.(...args);
const findPackByStickerId = (...args) => Orion.fn.findPackByStickerId?.(...args);
const sendPushNotification = (...args) => Orion.fn.sendPushNotification?.(...args);
const openChatFn = (...args) => Orion.fn.openChat?.(...args);
const startChatFn = (...args) => Orion.fn.startChat?.(...args);
const toggleReactionFn = (...args) => Orion.fn.toggleReaction?.(...args);
const editMessageFn = (...args) => Orion.fn.editMessage?.(...args);
const pinMessageFn = (...args) => Orion.fn.pinMessage?.(...args);
const unpinMessageFn = (...args) => Orion.fn.unpinMessage?.(...args);
const deleteMessageFn = (...args) => Orion.fn.deleteMessage?.(...args);
const canCurrentUserPinFn = (...args) => Orion.fn.canCurrentUserPin?.(...args);
const isMessageCurrentlyPinnedFn = (...args) => Orion.fn.isMessageCurrentlyPinned?.(...args);

window._orionRtdbConnected = null;

window.isOrionOnline = function() {
    return navigator.onLine !== false && window._orionRtdbConnected !== false;
};

(function setupConnectionStatusBanner() {
    let hasConnectedOnce = false;
    let disconnectTimer = null;
    let hideOnlineTimer = null;

    function showOfflineBanner() {
        const el = document.getElementById('connection-status-banner');
        if (el) {
            el.classList.remove('online');
            el.classList.add('offline');
            el.textContent = navigator.onLine === false ? 'Offline — messages will queue' : 'Reconnecting...';
            el.style.display = 'flex';
        }
    }

    onValue(ref(db, '.info/connected'), (snap) => {
        const connected = snap.val() === true;
        const banner = document.getElementById('connection-status-banner');

        if (connected) {
            window._orionRtdbConnected = true;
            if (disconnectTimer) {
                clearTimeout(disconnectTimer);
                disconnectTimer = null;
            }
            if (hideOnlineTimer) {
                clearTimeout(hideOnlineTimer);
                hideOnlineTimer = null;
            }
            if (banner && banner.classList.contains('offline') && banner.style.display !== 'none') {
                banner.classList.remove('offline');
                banner.classList.add('online');
                banner.textContent = 'Back online';
                banner.style.display = 'flex';
                hideOnlineTimer = setTimeout(() => {
                    banner.style.display = 'none';
                    banner.classList.remove('online');
                    hideOnlineTimer = null;
                }, 2000);
            }
            hasConnectedOnce = true;
            if (typeof window.flushPendingMessageQueue === 'function') {
                setTimeout(() => window.flushPendingMessageQueue(), 120);
            }
        } else {
            if (hasConnectedOnce) {
                window._orionRtdbConnected = false;
            }
            if (hideOnlineTimer) {
                clearTimeout(hideOnlineTimer);
                hideOnlineTimer = null;
            }
            if (hasConnectedOnce && !disconnectTimer) {
                disconnectTimer = setTimeout(() => {
                    disconnectTimer = null;
                    showOfflineBanner();
                }, 2000);
            }
        }
    });

    window.addEventListener('online', () => {
        if (typeof window.flushPendingMessageQueue === 'function') {
            setTimeout(() => window.flushPendingMessageQueue(), 200);
        }
    });

    window.addEventListener('offline', () => {
        window._orionRtdbConnected = false;
        showOfflineBanner();
    });
})();

const chatLastReadTimestamps = new Map();

function getLastReadStorageKey() {
    const uid = (typeof auth !== 'undefined' && auth?.currentUser?.uid) || 'anon';
    return `orion_chat_last_read_${uid}`;
}

export function getChatLastReadTimestamp(chatId) {
    if (!chatId) return 0;
    if (chatLastReadTimestamps.has(chatId)) {
        return Number(chatLastReadTimestamps.get(chatId) || 0);
    }
    try {
        const raw = localStorage.getItem(getLastReadStorageKey());
        if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object') {
                Object.entries(parsed).forEach(([cid, ts]) => {
                    const num = Number(ts || 0);
                    if (num > 0) chatLastReadTimestamps.set(cid, num);
                });
            }
        }
    } catch (_) {}
    return Number(chatLastReadTimestamps.get(chatId) || 0);
}

export function saveChatLastReadTimestamp(chatId, ts) {
    if (!chatId) return;
    const nextTs = Number(ts || 0);
    if (!Number.isFinite(nextTs) || nextTs <= 0) return;
    const prevTs = getChatLastReadTimestamp(chatId);
    if (nextTs <= prevTs) return;
    chatLastReadTimestamps.set(chatId, nextTs);
    try {
        const key = getLastReadStorageKey();
        const obj = {};
        chatLastReadTimestamps.forEach((v, k) => {
            if (v > 0) obj[k] = v;
        });
        localStorage.setItem(key, JSON.stringify(obj));
    } catch (_) {}
}

export function getLatestLoadedMessageTimestamp(cacheEntry, container) {
    let maxTs = 0;
    if (cacheEntry?.messages instanceof Map) {
        cacheEntry.messages.forEach((m) => {
            const t = Number(m?.timestamp || 0);
            if (t > maxTs) maxTs = t;
        });
    }
    if (maxTs === 0 && container) {
        const msgEls = container.querySelectorAll('[data-msg-id]');
        if (msgEls.length > 0) {
            maxTs = Number(msgEls[msgEls.length - 1].dataset.timestamp || 0);
        }
    }
    return maxTs;
}

export function findFirstUnreadMessageId(items, myUid, prevLastReadTs, wasUnreadOnOpen) {
    if (!Array.isArray(items) || items.length === 0) return null;
    if (!wasUnreadOnOpen && prevLastReadTs <= 0) return null;

    let firstUnreadId = null;
    for (let i = items.length - 1; i >= 0; i--) {
        const item = items[i];
        const mData = item?.data;
        if (!item?.id || !mData) continue;
        const sUid = mData.sender_id || mData.sender;
        const ts = Number(mData.timestamp || 0);
        const alreadyViewed = Boolean(myUid && mData.viewedBy && mData.viewedBy[myUid]);
        const isOwnOrSystem = Boolean((myUid && sUid === myUid) || sUid === 'system' || mData.type === 'system');
        const isBeforeOrAtLastRead = Boolean(prevLastReadTs > 0 && ts > 0 && ts <= prevLastReadTs);

        if (isOwnOrSystem || alreadyViewed || isBeforeOrAtLastRead) {
            break;
        }
        firstUnreadId = item.id;
    }
    return firstUnreadId;
}

export function renderUnreadMessagesDividerBefore(container, targetMsgEl) {
    if (!container || !targetMsgEl) return null;
    container.querySelectorAll('.chat-unread-divider').forEach(el => el.remove());
    const divider = document.createElement('div');
    divider.id = 'chat-unread-divider';
    divider.className = 'chat-unread-divider';
    divider.setAttribute('role', 'separator');
    divider.setAttribute('aria-label', 'Unread Messages');
    divider.innerHTML = '<span>Unread Messages</span>';
    container.insertBefore(divider, targetMsgEl);
    return divider;
}

export function clearUnreadMessagesDivider(animate = false) {
    const cont = document.getElementById('messages-container');
    if (!cont) return;
    cont.querySelectorAll('.chat-unread-divider').forEach((el) => {
        if (!animate) {
            el.remove();
            return;
        }
        el.classList.add('is-fading-out');
        setTimeout(() => {
            if (el.parentNode) el.remove();
        }, 280);
    });
}

window.clearUnreadMessagesDivider = clearUnreadMessagesDivider;

export function renderChatSkeleton(container) {
    if (!container) return;
    clearChatSkeleton(container);
    const wrap = document.createElement('div');
    wrap.className = 'chat-skeleton-wrap';
    const rows = [
        { own: false, w1: '78%', w2: '52%' },
        { own: true,  w1: '65%', w2: '40%' },
        { own: false, w1: '86%', w2: '60%' },
        { own: false, w1: '55%', w2: '35%' },
        { own: true,  w1: '72%', w2: '48%' }
    ];
    rows.forEach(r => {
        const row = document.createElement('div');
        row.className = `chat-skeleton-row${r.own ? ' own' : ''}`;
        row.innerHTML = `
            <div class="skeleton-avatar"></div>
            <div class="skeleton-bubble">
                <div class="skeleton-line" style="width:${r.w1};"></div>
                <div class="skeleton-line" style="width:${r.w2};"></div>
            </div>
        `;
        wrap.appendChild(row);
    });
    container.appendChild(wrap);
}

export function clearChatSkeleton(container) {
    if (window._skeletonTimer) {
        clearTimeout(window._skeletonTimer);
        window._skeletonTimer = null;
    }
    if (!container) return;
    container.querySelectorAll('.chat-skeleton-wrap').forEach(el => el.remove());
}

export function renderSidebarChatSkeleton(container) {
    if (!container) return;
    if (container.querySelector('.chat-link, .sidebar-group-wrap')) return;
    clearSidebarChatSkeleton(container);
    const wrap = document.createElement('div');
    wrap.className = 'sidebar-skeleton-wrap';
    wrap.setAttribute('aria-hidden', 'true');
    const widths = [
        { title: '58%', sub: '78%' },
        { title: '46%', sub: '64%' },
        { title: '66%', sub: '82%' },
        { title: '52%', sub: '70%' },
        { title: '60%', sub: '55%' },
        { title: '44%', sub: '74%' }
    ];
    widths.forEach((w) => {
        const row = document.createElement('div');
        row.className = 'sidebar-skeleton-row';
        row.innerHTML = `
            <div class="skeleton-avatar"></div>
            <div class="sidebar-skeleton-meta">
                <div class="skeleton-line" style="width:${w.title}; height:11px;"></div>
                <div class="skeleton-line" style="width:${w.sub}; height:9px; opacity:0.65;"></div>
            </div>
        `;
        wrap.appendChild(row);
    });
    container.appendChild(wrap);
}

export function clearSidebarChatSkeleton(container) {
    const target = container || document.getElementById('chats-list');
    if (!target) return;
    target.querySelectorAll('.sidebar-skeleton-wrap').forEach(el => el.remove());
}

export function showChatEmptyState(container) {
    if (!container) return;
    if (container.querySelector('.chat-empty-state')) return;
    const empty = document.createElement('div');
    empty.className = 'chat-empty-state';
    empty.textContent = 'No messages yet — start the conversation!';
    container.appendChild(empty);
}

export function clearChatEmptyState(container) {
    if (!container) return;
    container.querySelectorAll('.chat-empty-state').forEach(el => el.remove());
}

window.isUserNearBottom = () => {
    const feed = document.getElementById('messages-container');
    if (!feed) return true;
    if (typeof window.getDistanceFromBottom === 'function') {
        return window.getDistanceFromBottom(feed) <= 160;
    }
    return Math.max(0, feed.scrollHeight - feed.scrollTop - feed.clientHeight) <= 160;
};

export function updateJumpToBottomButton(forceHide = false) {
    const btn = document.getElementById('jump-to-bottom-btn');
    const badge = document.getElementById('jump-to-bottom-badge');
    const feed = document.getElementById('messages-container');
    if (!btn || !feed || forceHide || !orionState.currentChatId) {
        if (btn) {
            btn.classList.remove('is-visible', 'has-new');
            btn.style.display = 'none';
        }
        if (badge) badge.style.display = 'none';
        return;
    }
    const distFromBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight;
    if (distFromBottom <= 24) {
        orionState.unreadBelowCount = 0;
    }
    if (distFromBottom <= 280 && orionState.unreadBelowCount === 0) {
        btn.classList.remove('is-visible', 'has-new');
        btn.style.display = 'none';
        if (badge) badge.style.display = 'none';
        return;
    }
    if (distFromBottom > 280 || orionState.unreadBelowCount > 0) {
        const hasNew = orionState.unreadBelowCount > 0;
        if (badge) {
            if (hasNew) {
                const countTxt = orionState.unreadBelowCount > 99 ? '99+' : String(orionState.unreadBelowCount);
                badge.textContent = `${countTxt} New Message${orionState.unreadBelowCount === 1 ? '' : 's'}`;
                badge.style.display = 'inline-flex';
            } else {
                badge.style.display = 'none';
            }
        }
        const labelSpan = btn.querySelector('.jump-btn-label');
        if (labelSpan) labelSpan.textContent = hasNew ? `Jump to Present` : 'Jump to Present';
        btn.classList.toggle('has-new', hasNew);
        btn.style.display = 'inline-flex';
        requestAnimationFrame(() => btn.classList.add('is-visible'));
        if (typeof window.positionReplyPreview === 'function') window.positionReplyPreview();
    } else {
        btn.classList.remove('is-visible', 'has-new');
        btn.style.display = 'none';
        if (badge) badge.style.display = 'none';
    }
}

const jumpToBottomBtnEl = document.getElementById('jump-to-bottom-btn');

if (jumpToBottomBtnEl) {
    jumpToBottomBtnEl.onclick = () => {
        orionState.unreadBelowCount = 0;
        if (typeof window.scrollMessagesToBottom === 'function') {
            window.scrollMessagesToBottom({ force: true, smooth: true });
        } else {
            const feed = document.getElementById('messages-container');
            if (feed) {
                orionState.isProgrammaticScroll = true;
                feed.scrollTo({ top: feed.scrollHeight, behavior: 'smooth' });
                setTimeout(() => { orionState.isProgrammaticScroll = false; }, 350);
            }
            orionState.userScrolledUp = false;
            orionState.isPinnedToBottom = true;
            if (typeof window.setOrionStickToBottom === 'function') window.setOrionStickToBottom(true);
            else orionState.userPinnedToBottom = true;
        }
        const badge = document.getElementById('jump-to-bottom-badge');
        if (badge) badge.style.display = 'none';
        jumpToBottomBtnEl.style.display = 'none';
        if (typeof resetPinnedCycleToLatest === 'function') resetPinnedCycleToLatest();
    };
}

window.positionReplyPreview = function() {
    const chatContainer = document.getElementById('chat-container');
    const centerCol = document.querySelector('.chat-center-column');
    const inputArea = document.querySelector('.glass-input-area');
    const feed = document.getElementById('messages-container');

    let activePreviewHeight = 0;
    ['reply-preview-bar', 'edit-preview-bar'].forEach(id => {
        const box = document.getElementById(id);
        if (!box) return;
        box.style.left = '';
        box.style.right = '';
        box.style.bottom = '';
        box.style.top = '';
        box.style.transform = '';
        if (window.getComputedStyle(box).display !== 'none') {
            activePreviewHeight = Math.max(activePreviewHeight, Math.ceil(box.getBoundingClientRect().height));
        }
    });

    const hasPreview = activePreviewHeight > 0;
    if (inputArea) {
        inputArea.classList.toggle('has-reply', hasPreview);
    }
    if (centerCol) {
        centerCol.classList.toggle('has-reply', hasPreview);
    const feedEl = document.getElementById('messages-container');
    if (feedEl) feedEl.classList.toggle('has-reply', hasPreview);
    }
    if (chatContainer) {
        const hadPreview = chatContainer.classList.contains('o2-has-docked-preview');
        chatContainer.classList.toggle('o2-has-docked-preview', hasPreview);
        // Auto-anchor scroll to bottom when reply/edit bar hovers above composer
        if (!hadPreview && hasPreview && feed) {
            const distFromBottom = Math.max(0, feed.scrollHeight - feed.scrollTop - feed.clientHeight);
            if (orionState.isPinnedToBottom !== false || window.isOrionAtBottom?.() || distFromBottom <= 160) {
                requestAnimationFrame(() => {
                    if (orionState.isPinnedToBottom !== false || window.isOrionAtBottom?.()) {
                        if (typeof window.scrollMessagesToBottom === 'function') {
                            window.scrollMessagesToBottom({ force: true, smooth: false });
                        } else {
                            orionState.isProgrammaticScroll = true;
                            feed.scrollTop = feed.scrollHeight;
                            setTimeout(() => { orionState.isProgrammaticScroll = false; }, 60);
                        }
                    }
                });
            }
        }
    }
    if (typeof window.syncComposerChristmasTreeVisibility === 'function') {
        window.syncComposerChristmasTreeVisibility();
    }

    const typingIndicator = document.getElementById('typing-indicator');
    if (typingIndicator) {
        if (hasPreview) {
            typingIndicator.style.setProperty('bottom', `calc(100% + ${activePreviewHeight + 10}px)`, 'important');
        } else {
            typingIndicator.style.removeProperty('bottom');
        }
    }

    const jumpBtn = document.getElementById('jump-to-bottom-btn');
    if (jumpBtn) {
        const inputAreaHeight = inputArea ? Math.ceil(inputArea.getBoundingClientRect().height) : 64;
        const replyOffset = hasPreview ? (activePreviewHeight + 10) : 0;
        jumpBtn.style.left = 'auto';
        jumpBtn.style.right = '18px';
        jumpBtn.style.bottom = `${Math.max(58, inputAreaHeight + replyOffset + 10)}px`;
    }
    if (typeof window.measureComposerClearance === 'function') {
        window.measureComposerClearance(false);
    }
};

window.addEventListener('resize', window.positionReplyPreview);

export function canCurrentUserPin(chatData = orionState.currentChatData) {
    const myUid = auth.currentUser?.uid;
    if (!myUid || !orionState.currentChatId || isSavedMessagesChatId(orionState.currentChatId)) return false;
    const isGroup = !!(chatData?.isGroup || chatData?.isChannel || chatData?.type === 'channel' || chatData?.isSystem);
    if (!isGroup) return true;
    if (window.isGlobalModOrAdmin()) return true;
    if (myUid === (chatData?.creatorId || orionState.currentChatCreatorId)) return true;
    const gid = chatData?.groupId || orionState.currentChatId;
    if (gid && typeof window.Orion?.hasGroupPerm === 'function') {
        if (window.Orion.hasGroupPerm(gid, 'pin_messages', myUid) ||
            window.Orion.hasGroupPerm(gid, 'manage_group', myUid)) {
            return true;
        }
    }
    const myRole = String(orionState.currentChatMemberData?.[myUid]?.role || chatData?.members?.[myUid]?.role || 'member').toLowerCase();
    return myRole === 'admin' || myRole === 'co_admin' || myRole === 'co-admin' || myRole === 'mod' || myRole === 'moderator';
}

if (orionState.activePinnedList === undefined) orionState.activePinnedList = [];

if (orionState.currentPinnedCycleIndex === undefined) orionState.currentPinnedCycleIndex = -1;

if (orionState.activePinnedSignature === undefined) orionState.activePinnedSignature = '';

if (orionState.activePinnedBannerFetchToken === undefined) orionState.activePinnedBannerFetchToken = 0;

if (orionState.pinnedJumpHighlightTimer === undefined) orionState.pinnedJumpHighlightTimer = null;

if (orionState.isJumpingToPinned === undefined) orionState.isJumpingToPinned = false;

if (orionState.pinnedJumpSettleTimer === undefined) orionState.pinnedJumpSettleTimer = null;

function resolvePinnedSenderName(msgData) {
    if (!msgData || typeof msgData !== 'object') return '';
    const senderUid = msgData.sender_id || msgData.senderId || msgData.sender || msgData.uid || '';
    if (senderUid === 'system' || msgData.type === 'system') return 'Orion System';

    const directName = msgData.sender_name || msgData.senderName || msgData.username || msgData.authorName;
    if (typeof directName === 'string' && directName.trim()) {
        return directName.trim().slice(0, 24);
    }

    if (senderUid) {
        const cachedMemberName = currentChatMemberNames.get(senderUid);
        if (typeof cachedMemberName === 'string' && cachedMemberName.trim()) {
            return cachedMemberName.trim().slice(0, 24);
        }
        const memberRecord = orionState.currentChatMemberData?.[senderUid];
        const memberFallback = memberRecord?.displayName || memberRecord?.name || memberRecord?.username;
        if (typeof memberFallback === 'string' && memberFallback.trim()) {
            return memberFallback.trim().slice(0, 24);
        }
        if (senderUid === auth.currentUser?.uid) {
            const selfName = document.getElementById('current-user-name')?.innerText || auth.currentUser?.displayName;
            if (typeof selfName === 'string' && selfName.trim()) return selfName.trim().slice(0, 24);
        }
    }
    return '';
}

function extractPinnedMessagePreview(msgData) {
    if (!msgData) return 'Attachment';
    if (msgData.stickerId) return 'Sticker';
    if (msgData.poll?.question) return `Poll: ${msgData.poll.question}`;
    if (msgData.imageUrl) {
        if (msgData.text && !msgData.text.startsWith('data:image/') && msgData.text !== msgData.imageUrl) {
            return (typeof formatChatPreviewText === 'function' ? formatChatPreviewText(msgData.text) : msgData.text).replace(/\s+/g, ' ').trim();
        }
        return 'Photo';
    }
    if (msgData.videoUrl) return 'Video';
    if (msgData.type === 'file' || msgData.fileUrl) return msgData.fileName ? `File: ${msgData.fileName}` : 'File';
    if (typeof msgData.text === 'string' && msgData.text.trim()) {
        const trimmed = msgData.text.trim();
        if (trimmed.startsWith('data:image/') || /^\[IMG\].*\[\/IMG\]$/i.test(trimmed)) {
            return 'Photo';
        }
        const cleaned = trimmed.replace(/\[IMG\].*?\[\/IMG\]/gi, 'Photo').trim();
        const formatted = typeof formatChatPreviewText === 'function' ? formatChatPreviewText(cleaned) : cleaned;
        return formatted.replace(/\s+/g, ' ').trim() || 'Attachment';
    }
    return 'Attachment';
}

function extractFirstPinnedCountdown(msgData) {
    if (!msgData || typeof msgData.text !== 'string') return null;
    const regex = new RegExp(COUNTDOWN_TOKEN_REGEX.source, 'g');
    let m;
    while ((m = regex.exec(msgData.text)) !== null) {
        const parsed = parseCountdownToken(m[1], m[2], m[3]);
        if (parsed) return parsed;
    }
    return null;
}

function buildPinnedCountdownBannerHtml(parsed) {
    if (!parsed) return '';
    const state = formatCountdownCompactStatus(parsed);
    const targetVal = parsed.mode === 'datetime' ? String(parsed.targetMs) : parsed.dateStr;
    const extraCls = `${state.isToday ? ' is-today' : ''}${state.isFinished ? ' is-finished' : ''}`;
    const doneAttr = (parsed.mode === 'datetime' && state.isFinished) ? ' data-countdown-done="1"' : '';
    const pillHtml = `<span class="pinned-countdown-pill${extraCls}" data-countdown-mode="${parsed.mode}" data-countdown-target="${escapeHTML(targetVal)}" data-countdown-compact="1"${doneAttr}>${escapeHTML(state.text)}</span>`;
    if (parsed.title) {
        return `<span class="pinned-countdown-wrap"><span class="pinned-countdown-title">${escapeHTML(parsed.title)}</span><span class="pinned-countdown-sep" aria-hidden="true"> · </span>${pillHtml}</span>`;
    }
    return `<span class="pinned-countdown-wrap">${pillHtml}</span>`;
}

function sortActivePinnedListNewestFirst(list) {
    if (!Array.isArray(list)) return list;
    return list.sort((a, b) => {
        const aTime = Number(a?.pinnedAt || a?.timestamp || 0);
        const bTime = Number(b?.pinnedAt || b?.timestamp || 0);
        if (aTime !== bTime) return bTime - aTime;
        if ((a?.pinOrder ?? 0) !== (b?.pinOrder ?? 0)) return (b?.pinOrder ?? 0) - (a?.pinOrder ?? 0);
        return String(b?.msgId || '').localeCompare(String(a?.msgId || ''));
    });
}

export async function pinMessage(msgId) {
    if (!orionState.currentChatId || !orionState.currentChatData || !msgId) return;
    if (!canCurrentUserPin()) {
        showNotification("Only admins or moderators can pin messages in groups.", "error");
        return;
    }
    let pins = Array.isArray(orionState.currentChatData.pinnedMessages) ? [...orionState.currentChatData.pinnedMessages] : [];
    if (orionState.currentChatData.pinnedMessageId && pins.length === 0) {
        pins = [orionState.currentChatData.pinnedMessageId]; // Legacy migration
    }

    const maxPins = orionState.currentChatData.isGroup ? 5 : 3;
    if (pins.includes(msgId)) return showNotification("Message is already pinned", "info");

    if (pins.length >= maxPins) {
        pins.shift(); // Remove oldest to make room
    }
    pins.push(msgId);

    try {
        await update(ref(db, `chats/${orionState.currentChatId}`), { pinnedMessages: pins, pinnedMessageId: null });
        showNotification(`Message pinned (${pins.length}/${maxPins})`, "success");
    } catch (err) {
        console.error("Failed to pin message:", err);
        showNotification("Failed to pin message", "error");
    }
}

window.pinMessage = pinMessage;

export async function unpinMessage(msgId) {
    if (!orionState.currentChatId || !orionState.currentChatData || !msgId) return;
    if (!canCurrentUserPin()) {
        showNotification("Only admins or moderators can unpin messages in groups.", "error");
        return;
    }
    let pins = Array.isArray(orionState.currentChatData.pinnedMessages) ? [...orionState.currentChatData.pinnedMessages] : [];
    if (orionState.currentChatData.pinnedMessageId && pins.length === 0) {
        pins = [orionState.currentChatData.pinnedMessageId]; // Legacy migration
    }
    pins = pins.filter(id => id !== msgId);

    try {
        await update(ref(db, `chats/${orionState.currentChatId}`), { pinnedMessages: pins, pinnedMessageId: null });
        showNotification("Message unpinned", "info");

        // Post-unpin deletion check (if older than 5 days)
        const unpinBasePath = getChatMessagesBasePath(orionState.currentChatId);
        const msgRef = unpinBasePath ? ref(db, `${unpinBasePath}/${msgId}`) : null;
        const snap = msgRef ? await get(msgRef) : { exists: () => false };
        if (snap.exists()) {
            const msgData = snap.val();
            const msgCreatedAt = msgData?.createdAt || msgData?.timestamp;
            const fiveDaysMs = 5 * 24 * 60 * 60 * 1000;
            if (msgCreatedAt && (Date.now() - msgCreatedAt > fiveDaysMs)) {
                await remove(msgRef);
                console.log("[Pinning] Cleaned up unpinned message older than 5 days.");
            }
        }
    } catch (err) {
        console.error("Failed to unpin message:", err);
        showNotification("Failed to unpin message", "error");
    }
}

window.unpinMessage = unpinMessage;

async function jumpToPinnedMessage(pinMsgId) {
    const chatMessagesContainer = document.getElementById('messages-container') || document.getElementById('chat-messages');
    if (!chatMessagesContainer || !orionState.currentChatId || !pinMsgId) return;

    const findPinElement = () => (
        chatMessagesContainer.querySelector(`[data-msg-id="${pinMsgId}"]`) ||
        chatMessagesContainer.querySelector(`[data-message-id="${pinMsgId}"]`) ||
        document.getElementById(`msg-${pinMsgId}`)
    );

    const applyJumpHighlight = (el) => {
        if (!el) return;
        orionState.isJumpingToPinned = true;
        if (orionState.pinnedJumpSettleTimer) clearTimeout(orionState.pinnedJumpSettleTimer);
        orionState.pinnedJumpSettleTimer = setTimeout(() => {
            orionState.isJumpingToPinned = false;
        }, 700);
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.classList.remove('pinned-jump-highlight', 'msg-jump-highlight');
        void el.offsetWidth;
        el.classList.add('pinned-jump-highlight');
        if (orionState.pinnedJumpHighlightTimer) clearTimeout(orionState.pinnedJumpHighlightTimer);
        orionState.pinnedJumpHighlightTimer = setTimeout(() => {
            el.classList.remove('pinned-jump-highlight');
        }, 1450);
    };

    const pinnedEntry = orionState.activePinnedList.find(p => p.msgId === pinMsgId);
    let targetEl = findPinElement();
    if (targetEl) {
        applyJumpHighlight(targetEl);
        return;
    }

    if (pinnedEntry?.deletedOrMissing) {
        showNotification("Original pinned message is no longer in chat", "info");
        return;
    }

    const expectedChatId = orionState.currentChatId;
    const expectedBasePath = getChatMessagesBasePath(expectedChatId);
    if (!expectedBasePath) return;
    try {
        const snap = await get(ref(db, `${expectedBasePath}/${pinMsgId}`));
        if (orionState.currentChatId !== expectedChatId) return;
        if (!snap.exists()) {
            if (pinnedEntry) {
                pinnedEntry.deletedOrMissing = true;
                pinnedEntry.previewText = 'Original message deleted or expired';
                renderActivePinnedBannerItem();
            }
            showNotification("Original pinned message is no longer in chat", "info");
            return;
        }

        const pinData = snap.val();
        const pinTs = Number(pinData?.timestamp || 0);
        const cacheEntry = window.chatMessageCache?.get(expectedChatId);

        const loadedItems = [];
        try {
            const rangeSnap = await get(
                query(
                    ref(db, expectedBasePath),
                    orderByChild('timestamp'),
                    startAt(pinTs),
                    limitToFirst(80)
                )
            );
            if (orionState.currentChatId !== expectedChatId) return;
            rangeSnap.forEach(child => {
                if (child.key && child.val()) {
                    loadedItems.push({ id: child.key, data: child.val() });
                }
            });
        } catch (_) {
            // Fallback to inserting just the pinned message if range query fails
        }

        if (!loadedItems.some(item => item.id === pinMsgId)) {
            loadedItems.push({ id: pinMsgId, data: pinData });
        }
        loadedItems.sort(window.compareMessages);

        clearChatEmptyState(chatMessagesContainer);
        let insertedAny = false;
        for (const item of loadedItems) {
            if (cacheEntry?.messages) {
                cacheEntry.messages.set(item.id, item.data);
            }
            if (!chatMessagesContainer.querySelector(`[data-msg-id="${item.id}"]`)) {
                const el = buildMessageElement(item.id, item.data, false);
                window.insertMessageInOrder(chatMessagesContainer, el);
                insertedAny = true;
            }
            if (item.data && (item.data.type === 'poll' || item.data.poll)) {
                window.watchPollLive(expectedChatId, item.id);
            }
        }

        if (insertedAny) {
            chatMessagesContainer.querySelectorAll('.msg-wrapper[data-msg-id]').forEach(el => window.updateMessageGrouping(el));
            window.syncDateDividers(chatMessagesContainer);
        }

        targetEl = findPinElement();
        if (targetEl) {
            applyJumpHighlight(targetEl);
        } else {
            showNotification("Pinned message is further up — scroll up to load older messages.", "info");
        }
    } catch (err) {
        console.warn('[Pins] Failed to jump to pinned message:', err);
        showNotification("Pinned message is further up — scroll up to load older messages.", "info");
    }
}

window.jumpToPinnedMessage = jumpToPinnedMessage;

let activePinsPopoverEl = null;

function closePinnedMessagesPopover() {
    if (activePinsPopoverEl) {
        activePinsPopoverEl.remove();
        activePinsPopoverEl = null;
    }
}
window.closePinnedMessagesPopover = closePinnedMessagesPopover;

function openPinnedMessagesPopover(anchorEl) {
    if (!orionState.currentChatId) return;
    if (activePinsPopoverEl) {
        closePinnedMessagesPopover();
        return;
    }

    const pins = Array.isArray(orionState.activePinnedList) ? orionState.activePinnedList : [];
    const anchor = anchorEl || document.getElementById('chat-header-menu-btn');

    const pop = document.createElement('div');
    pop.id = 'orion-pins-popover';
    pop.className = 'orion-pins-popover';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', 'Pinned Messages');

    const bannerHidden = document.body.classList.contains('o2-pins-hidden');
    const toggleBannerLabel = bannerHidden ? 'Show Banner' : 'Hide Banner';

    let bodyHtml = '';
    if (pins.length === 0) {
        bodyHtml = `<div class="orion-pins-empty">No pinned messages in this chat yet.</div>`;
    } else {
        bodyHtml = pins.map((pin) => {
            const sender = pin.senderName ? escapeHTML(pin.senderName) : 'Message';
            const preview = escapeHTML(pin.previewText || (pin.deletedOrMissing ? '[Deleted message]' : '[Attachment]'));
            return `
                <button type="button" class="orion-pin-pop-item" data-pin-jump="${escapeHTML(pin.msgId)}">
                    <div class="orion-pin-pop-meta">
                        <span class="orion-pin-pop-sender">${sender}</span>
                    </div>
                    <div class="orion-pin-pop-preview">${preview}</div>
                </button>
            `;
        }).join('');
    }

    pop.innerHTML = `
        <div class="orion-pins-popover-header">
            <span class="orion-pins-popover-title">Pinned Messages (${pins.length})</span>
            ${pins.length > 0 ? `<button type="button" class="orion-pins-banner-toggle" data-action="toggle-banner">${toggleBannerLabel}</button>` : ''}
        </div>
        <div class="orion-pins-popover-list">${bodyHtml}</div>
    `;

    document.body.appendChild(pop);
    activePinsPopoverEl = pop;

    if (anchor) {
        anchor.classList.add('active');
        anchor.setAttribute('aria-expanded', 'true');
        const rect = anchor.getBoundingClientRect();
        const popRect = pop.getBoundingClientRect();
        const left = Math.max(8, Math.min(rect.right - popRect.width, window.innerWidth - popRect.width - 8));
        const top = Math.min(window.innerHeight - popRect.height - 12, rect.bottom + 8);
        pop.style.left = `${Math.round(left)}px`;
        pop.style.top = `${Math.round(top)}px`;
    }

    pop.querySelectorAll('[data-pin-jump]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const msgId = btn.getAttribute('data-pin-jump');
            closePinnedMessagesPopover();
            if (msgId) jumpToPinnedMessage(msgId);
        });
    });

    const toggleBtn = pop.querySelector('[data-action="toggle-banner"]');
    if (toggleBtn) {
        toggleBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            document.body.classList.toggle('o2-pins-hidden');
            toggleBtn.textContent = document.body.classList.contains('o2-pins-hidden') ? 'Show Banner' : 'Hide Banner';
        });
    }
}
window.openPinnedMessagesPopover = openPinnedMessagesPopover;

document.addEventListener('click', (e) => {
    if (!activePinsPopoverEl) return;
    if (e.target.closest('#orion-pins-popover')) return;
    closePinnedMessagesPopover();
});

function renderActivePinnedBannerItem() {
    const banner = document.getElementById('pinned-message-banner');
    const pinsContainer = document.getElementById('pinned-messages-container');
    if (!banner || !pinsContainer) return;

    const totalPins = Array.isArray(orionState.activePinnedList) ? orionState.activePinnedList.length : 0;

    if (totalPins === 0 || !orionState.currentChatId) {
        banner.style.display = 'none';
        pinsContainer.innerHTML = '';
        return;
    }

    const displayIndex = (orionState.currentPinnedCycleIndex >= 0 && orionState.currentPinnedCycleIndex < orionState.activePinnedList.length)
        ? orionState.currentPinnedCycleIndex
        : 0;
    const activePin = orionState.activePinnedList[displayIndex];
    if (!activePin) {
        banner.style.display = 'none';
        pinsContainer.innerHTML = '';
        return;
    }

    const hasPerms = canCurrentUserPin(orionState.currentChatData);
    const senderText = activePin.senderName ? `from ${escapeHTML(activePin.senderName)}` : '';
    const counterHtml = totalPins > 1
        ? `<span class="pinned-banner-counter">${displayIndex + 1} / ${totalPins}</span>`
        : '';

    const previewHtml = (activePin.countdownInfo && !activePin.deletedOrMissing)
        ? buildPinnedCountdownBannerHtml(activePin.countdownInfo)
        : escapeHTML(activePin.previewText || '');

    banner.style.display = 'flex';
    pinsContainer.innerHTML = `
        <div class="pinned-item" data-pin-msg-id="${escapeHTML(activePin.msgId)}">
            <div class="pinned-banner-left">
                <span class="pinned-banner-pin-icon orion-ui-icon" aria-hidden="true">${window.getOrionSvg('pin', 15)}</span>
                <div class="pinned-banner-body">
                    <div class="pinned-banner-top">
                        <span class="pinned-banner-label">Pinned Message</span>
                        ${senderText ? `<span class="pinned-banner-from">· ${senderText}</span>` : ''}
                        ${counterHtml}
                    </div>
                    <div class="pinned-banner-preview">${previewHtml}</div>
                </div>
            </div>
            <button type="button" class="glass-btn-secondary unpin-dynamic-btn" style="display: ${hasPerms ? 'inline-flex' : 'none'}; padding: 4px 9px; font-size: 10.5px;">Unpin</button>
        </div>
    `;

    updateAllCountdownCards();

    const unpinBtn = pinsContainer.querySelector('.unpin-dynamic-btn');
    if (unpinBtn) {
        unpinBtn.onclick = (e) => {
            e.stopPropagation();
            unpinMessage(activePin.msgId);
        };
    }

    if (window.twemoji) twemoji.parse(pinsContainer);
}

function isElementVisibleInContainer(el, container) {
    if (!el || !container) return false;
    const cRect = container.getBoundingClientRect();
    const eRect = el.getBoundingClientRect();
    if (cRect.height <= 0 || eRect.height <= 0) return false;
    return eRect.bottom > cRect.top + 8 && eRect.top < cRect.bottom - 8;
}

export function resetPinnedCycleToLatest() {
    if (!Array.isArray(orionState.activePinnedList) || orionState.activePinnedList.length === 0) {
        orionState.currentPinnedCycleIndex = -1;
        return;
    }
    if (orionState.currentPinnedCycleIndex !== -1) {
        orionState.currentPinnedCycleIndex = -1;
        renderActivePinnedBannerItem();
    }
}

function handlePinnedBannerCycleClick(e) {
    if (e && e.target && e.target.closest && e.target.closest('.unpin-dynamic-btn')) return;
    if (!Array.isArray(orionState.activePinnedList) || orionState.activePinnedList.length === 0) return;

    const chatMessages = document.getElementById('messages-container') || document.getElementById('chat-messages');
    const latestPin = orionState.activePinnedList[0];
    const latestEl = (chatMessages && latestPin?.msgId)
        ? (chatMessages.querySelector(`[data-msg-id="${latestPin.msgId}"]`) || chatMessages.querySelector(`[data-message-id="${latestPin.msgId}"]`) || document.getElementById(`msg-${latestPin.msgId}`))
        : null;
    const distFromBottom = chatMessages
        ? (chatMessages.scrollHeight - chatMessages.scrollTop - chatMessages.clientHeight)
        : 0;
    const isScrollable = Boolean(chatMessages && chatMessages.scrollHeight > chatMessages.clientHeight + 20);
    const isAtBottom = Boolean(chatMessages && isScrollable && distFromBottom <= 60);

    if (isAtBottom && !isElementVisibleInContainer(latestEl, chatMessages)) {
        orionState.currentPinnedCycleIndex = 0;
    } else {
        orionState.currentPinnedCycleIndex = (orionState.currentPinnedCycleIndex + 1) % orionState.activePinnedList.length;
    }

    orionState.isJumpingToPinned = true;
    if (orionState.pinnedJumpSettleTimer) clearTimeout(orionState.pinnedJumpSettleTimer);
    orionState.pinnedJumpSettleTimer = setTimeout(() => {
        orionState.isJumpingToPinned = false;
    }, 700);

    const targetPin = orionState.activePinnedList[orionState.currentPinnedCycleIndex];
    renderActivePinnedBannerItem();
    if (targetPin?.msgId) {
        jumpToPinnedMessage(targetPin.msgId);
    }
}

(function bindPinnedBannerCycling() {
    const banner = document.getElementById('pinned-message-banner');
    if (!banner || banner.dataset.cycleBound === '1') return;
    banner.dataset.cycleBound = '1';
    banner.addEventListener('click', handlePinnedBannerCycleClick);
    banner.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
            if (e.target && e.target.closest && e.target.closest('.unpin-dynamic-btn')) return;
            e.preventDefault();
            handlePinnedBannerCycleClick(e);
        }
    });
})();

export function updatePinnedMessageBanner(chatData, expectedChatId = orionState.currentChatId) {
    const banner = document.getElementById('pinned-message-banner');
    const pinsContainer = document.getElementById('pinned-messages-container');
    if (!banner || !pinsContainer) return;

    let pins = Array.isArray(chatData?.pinnedMessages) ? [...chatData.pinnedMessages] : [];
    if (chatData?.pinnedMessageId && pins.length === 0) {
        pins = [chatData.pinnedMessageId]; // Legacy
    }

    if (pins.length === 0 || !expectedChatId) {
        orionState.activePinnedList = [];
        orionState.currentPinnedCycleIndex = -1;
        orionState.activePinnedSignature = '';
        orionState.activePinnedBannerFetchToken++;
        banner.style.display = 'none';
        pinsContainer.innerHTML = '';
        return;
    }

    const nextSignature = `${expectedChatId}:${pins.join(',')}`;
    if (nextSignature === orionState.activePinnedSignature && orionState.activePinnedList.length > 0) {
        renderActivePinnedBannerItem();
        return;
    }

    orionState.activePinnedSignature = nextSignature;
    orionState.currentPinnedCycleIndex = -1;
    const fetchToken = ++orionState.activePinnedBannerFetchToken;

    orionState.activePinnedList = pins.map((msgId, idx) => {
        const cachedPinData = window.chatMessageCache?.get(expectedChatId)?.messages?.get(msgId) || null;
        return {
            msgId,
            pinOrder: idx,
            msgData: cachedPinData,
            pinnedAt: Number(cachedPinData?.pinnedAt || 0),
            timestamp: Number(cachedPinData?.timestamp || 0),
            senderName: cachedPinData ? resolvePinnedSenderName(cachedPinData) : '',
            previewText: cachedPinData ? extractPinnedMessagePreview(cachedPinData) : 'Loading pinned message...',
            countdownInfo: cachedPinData ? extractFirstPinnedCountdown(cachedPinData) : null,
            deletedOrMissing: false
        };
    });

    sortActivePinnedListNewestFirst(orionState.activePinnedList);
    renderActivePinnedBannerItem();

    const hydrateSenderFromUsers = (pinItem, senderUid) => {
        if (!senderUid || senderUid === 'system' || pinItem.senderName) return;
        get(ref(db, `users/${senderUid}`)).then((uSnap) => {
            if (fetchToken !== orionState.activePinnedBannerFetchToken || orionState.currentChatId !== expectedChatId) return;
            if (!uSnap.exists()) return;
            const uVal = uSnap.val();
            const resolved = getDisplayName(uVal);
            if (resolved) {
                currentChatMemberNames.set(senderUid, resolved);
                if (typeof window.scheduleMentionRefresh === 'function') window.scheduleMentionRefresh();
                pinItem.senderName = resolved;
                renderActivePinnedBannerItem();
            }
        }).catch(() => {});
    };

    orionState.activePinnedList.forEach((pinItem) => {
        if (pinItem.msgData) {
            const sUid = pinItem.msgData.sender_id || pinItem.msgData.senderId || pinItem.msgData.sender || pinItem.msgData.uid || '';
            if (!pinItem.senderName && sUid) hydrateSenderFromUsers(pinItem, sUid);
            return;
        }

        const pinBasePath = getChatMessagesBasePath(expectedChatId);
        if (!pinBasePath) return;
        get(ref(db, `${pinBasePath}/${pinItem.msgId}`)).then((snap) => {
            if (fetchToken !== orionState.activePinnedBannerFetchToken || orionState.currentChatId !== expectedChatId) return;
            const activeMsgId = orionState.currentPinnedCycleIndex >= 0 ? orionState.activePinnedList[orionState.currentPinnedCycleIndex]?.msgId : null;

            if (snap.exists()) {
                const mData = snap.val();
                pinItem.msgData = mData;
                pinItem.pinnedAt = Number(mData?.pinnedAt || 0);
                pinItem.timestamp = Number(mData?.timestamp || 0);
                pinItem.senderName = resolvePinnedSenderName(mData);
                pinItem.previewText = extractPinnedMessagePreview(mData);
                pinItem.countdownInfo = extractFirstPinnedCountdown(mData);
                pinItem.deletedOrMissing = false;

                const sUid = mData?.sender_id || mData?.senderId || mData?.sender || mData?.uid || '';
                if (!pinItem.senderName && sUid) hydrateSenderFromUsers(pinItem, sUid);
            } else {
                pinItem.deletedOrMissing = true;
                pinItem.senderName = '';
                pinItem.previewText = 'Original message deleted or expired';
                pinItem.countdownInfo = null;
            }

            sortActivePinnedListNewestFirst(orionState.activePinnedList);
            if (activeMsgId) {
                const nextIdx = orionState.activePinnedList.findIndex(p => p.msgId === activeMsgId);
                if (nextIdx !== -1) orionState.currentPinnedCycleIndex = nextIdx;
            }
            renderActivePinnedBannerItem();
        }).catch(() => {
            if (fetchToken !== orionState.activePinnedBannerFetchToken || orionState.currentChatId !== expectedChatId) return;
            pinItem.deletedOrMissing = true;
            pinItem.senderName = '';
            pinItem.previewText = 'Original message deleted or expired';
            pinItem.countdownInfo = null;
            renderActivePinnedBannerItem();
        });
    });
}

window.closeMobileMessageContextSheet = function() {
    const sheet = document.getElementById('orion-mobile-context-sheet');
    if (sheet) {
        sheet.classList.remove('is-open');
        sheet.style.transform = '';
        sheet.style.transition = '';
        setTimeout(() => {
            if (sheet && !sheet.classList.contains('is-open')) sheet.remove();
        }, 240);
    }
    Orion.hideMobileSheetBackdrop?.('orion-mobile-context-sheet');
};

window.closeTouchMessageActions = function(exceptWrap = null) {
    document.querySelectorAll('.msg-wrapper.msg-actions-open').forEach(w => {
        if (exceptWrap && w === exceptWrap) return;
        w.classList.remove('msg-actions-open');
    });
    if (!exceptWrap) {
        window.closeMobileMessageContextSheet?.();
        if (typeof window.closeDesktopContextQuickActions === 'function') {
            window.closeDesktopContextQuickActions();
        }
    }
};

window.openMobileMessageContextSheet = function(wrap) {
    if (!wrap || !wrap._quickActionsContext) return;
    const ctx = wrap._quickActionsContext;
    const { messageId, msg, bubble, isMe } = ctx;

    Orion.closeAllMobileOverlays?.('orion-mobile-context-sheet');
    if (typeof Orion.fn?.dismissKeyboard === 'function') {
        Orion.fn.dismissKeyboard();
    }

    const existing = document.getElementById('orion-mobile-context-sheet');
    if (existing) existing.remove();

    const sheet = document.createElement('div');
    sheet.id = 'orion-mobile-context-sheet';
    sheet.className = 'orion-mobile-sheet orion-mobile-context-sheet';
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-label', 'Message actions');

    const senderName = msg.sender_name || bubble?.dataset?.senderName || 'Message';
    const rawPreview = msg.stickerId
        ? 'Sticker'
        : (msg.poll?.question
            ? `Poll: ${msg.poll.question}`
            : (msg.quoteText || msg.text || (msg.fileName ? `File: ${msg.fileName}` : (msg.imageUrl ? 'Photo' : (msg.videoUrl ? 'Video' : 'Message')))));
    const cleanPreview = String(rawPreview || '').trim().slice(0, 80);

    const isQuoteMessage = Boolean(msg.quoteText || (typeof msg.text === 'string' && parseQuoteCommand(msg.text)));
    const activeCid = orionState.currentChatId;
    const canForward = !msg.poll && !msg.gameInvite && !msg.isGameInvite;
    const canHoF = Boolean(isQuoteMessage && activeCid && !isSavedMessagesChatId(activeCid) && activeCid !== BUG_REPORTS_CHANNEL_ID);
    const canCopy = !msg.poll && !msg.stickerId && typeof msg.text === 'string' && msg.text.trim().length > 0;
    const canEdit = Boolean(isMe && !msg.poll && !msg.stickerId);
    const canPin = Boolean(canCurrentUserPinFn());
    const isPinned = canPin ? Boolean(isMessageCurrentlyPinnedFn(messageId)) : false;
    const canDelete = Boolean(window.canDeleteMessage?.(msg));
    const msgGifUrl = (msg.type === 'gif' && msg.gifUrl)
        ? msg.gifUrl
        : (msg.gifUrl || ((typeof window.isGifUrl === 'function' && window.isGifUrl(msg.imageUrl)) ? msg.imageUrl : ((typeof window.isGifUrl === 'function' && window.isGifUrl(msg.text)) ? msg.text.trim() : '')));
    const canSaveGif = Boolean(msgGifUrl && typeof window.isGifSaved === 'function' && !window.isGifSaved(msgGifUrl));

    const quickEmojis = ['👍', '❤️', '😂', '😮', '😢', '🔥'];
    const svg = (inner) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;

    sheet.innerHTML = `
        <div class="orion-sheet-drag-handle" aria-hidden="true"><span></span></div>
        <div class="orion-ctx-sheet-header">
            <strong class="orion-ctx-sheet-sender">${escapeHTML(senderName)}</strong>
            ${cleanPreview ? `<span class="orion-ctx-sheet-preview">${escapeHTML(cleanPreview)}</span>` : ''}
        </div>
        <div class="orion-ctx-sheet-react-row">
            ${quickEmojis.map(em => `<button type="button" class="orion-ctx-react-chip" data-react-emoji="${escapeHTML(em)}" aria-label="React ${escapeHTML(em)}">${em}</button>`).join('')}
            <button type="button" class="orion-ctx-react-chip is-more reaction-picker-trigger" data-ctx-action="react-more" aria-label="More reactions" title="More reactions">
                ${svg('<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>')}
            </button>
        </div>
        <div class="orion-ctx-sheet-scroll">
            <button type="button" class="orion-ctx-sheet-row" data-ctx-action="reply">
                ${svg('<polyline points="9 17 4 12 9 7"/><path d="M20 18v-2a4 4 0 0 0-4-4H4"/>')}
                <span>Reply</span>
            </button>
            ${(msg.imageUrl || msg.videoUrl || canSaveGif) ? `<button type="button" class="orion-ctx-sheet-row" data-ctx-action="save-gallery">
                ${svg('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>')}
                <span>${msg.videoUrl ? 'Download Video' : 'Save to Gallery'}</span>
            </button>` : ''}
            ${(msg.imageUrl && window.Orion?.native?.textRecognition?.isAvailable?.()) ? `<button type="button" class="orion-ctx-sheet-row" data-ctx-action="extract-text">
                ${svg('<path d="M4 7V4h3"/><path d="M20 7V4h-3"/><path d="M4 17v3h3"/><path d="M20 17v3h-3"/><line x1="7" y1="12" x2="17" y2="12"/>')}
                <span>Extract Text</span>
            </button>` : ''}
            ${(msg.text && !msg.type?.includes('location') && window.Orion?.native?.translation?.isAvailable?.()) ? `<button type="button" class="orion-ctx-sheet-row" data-ctx-action="translate">
                ${svg('<path d="m5 8 6 6"/><path d="m4 14 6-6 2-3"/><path d="M2 5h12"/><path d="M7 2h1"/><path d="m22 22-5-10-5 10"/><path d="M14 18h6"/>')}
                <span>Translate</span>
            </button>` : ''}
            ${(msg.text && window.Orion?.native?.textToSpeech?.isAvailable?.()) ? `<button type="button" class="orion-ctx-sheet-row" data-ctx-action="read-aloud">
                ${svg('<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>')}
                <span>Read Aloud</span>
            </button>` : ''}
            <button type="button" class="orion-ctx-sheet-row" data-ctx-action="share">
                ${svg('<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/>')}
                <span>Share</span>
            </button>
            ${canSaveGif ? `<button type="button" class="orion-ctx-sheet-row" data-ctx-action="save-gif">
                ${svg('<path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>')}
                <span>Save GIF</span>
            </button>` : ''}
            ${canForward ? `<button type="button" class="orion-ctx-sheet-row" data-ctx-action="forward">
                ${svg('<polyline points="15 14 20 9 15 4"/><path d="M4 20v-7a4 4 0 0 1 4-4h12"/>')}
                <span>Forward</span>
            </button>` : ''}
            ${canHoF ? `<button type="button" class="orion-ctx-sheet-row" data-ctx-action="hof">
                ${svg('<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>')}
                <span>Save to Hall of Fame</span>
            </button>` : ''}
            ${canCopy ? `<button type="button" class="orion-ctx-sheet-row" data-ctx-action="copy">
                ${svg('<rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>')}
                <span>Copy Text</span>
            </button>` : ''}
            ${canEdit ? `<button type="button" class="orion-ctx-sheet-row" data-ctx-action="edit">
                ${svg('<path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>')}
                <span>Edit Message</span>
            </button>` : ''}
            ${canPin ? `<button type="button" class="orion-ctx-sheet-row" data-ctx-action="pin">
                ${svg('<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>')}
                <span>${isPinned ? 'Unpin Message' : 'Pin Message'}</span>
            </button>` : ''}
            ${canDelete ? `<button type="button" class="orion-ctx-sheet-row is-danger" data-ctx-action="delete">
                ${svg('<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>')}
                <span>Delete Message</span>
            </button>` : ''}
        </div>
    `;

    sheet.querySelectorAll('[data-react-emoji]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const em = btn.dataset.reactEmoji;
            window.closeMobileMessageContextSheet();
            if (em) {
                window.Orion?.recents?.addEmoji?.(em);
                toggleReactionFn(messageId, em);
            }
        });
    });

    sheet.querySelector('[data-ctx-action="save-gif"]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        window.closeMobileMessageContextSheet();
        if (msgGifUrl && typeof window.saveOrionGif === 'function') {
            window.saveOrionGif(msgGifUrl);
        }
    });

    sheet.querySelector('[data-ctx-action="save-gallery"]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        window.closeMobileMessageContextSheet();
        const mediaUrl = msg.videoUrl || msg.imageUrl || msgGifUrl || '';
        const isVideo = Boolean(msg.videoUrl);
        if (mediaUrl && typeof window.saveOrionMediaToGallery === 'function') {
            window.saveOrionMediaToGallery(mediaUrl, { isVideo });
        }
    });

    sheet.querySelector('[data-ctx-action="extract-text"]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        window.closeMobileMessageContextSheet();
        if (msg.imageUrl && typeof window.extractTextFromOrionImage === 'function') {
            window.extractTextFromOrionImage(msg.imageUrl);
        }
    });

    sheet.querySelector('[data-ctx-action="translate"]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        window.closeMobileMessageContextSheet();
        if (msg.text && typeof window.translateOrionMessage === 'function') {
            window.translateOrionMessage(wrap, msg.text);
        }
    });

    sheet.querySelector('[data-ctx-action="read-aloud"]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        window.closeMobileMessageContextSheet();
        if (msg.text && typeof window.readOrionMessageAloud === 'function') {
            window.readOrionMessageAloud(msg.text);
        }
    });

    sheet.querySelector('[data-ctx-action="share"]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        window.closeMobileMessageContextSheet();
        const shareText = String(msg.text || '').trim();
        const shareUrl = msg.imageUrl || msg.videoUrl || msg.fileUrl || '';
        if (typeof window.shareOrionContent === 'function') {
            window.shareOrionContent({ title: 'Orion', text: shareText, url: shareUrl });
        }
    });

    sheet.querySelector('[data-ctx-action="react-more"]')?.addEventListener('click', async (e) => {
        e.stopPropagation();
        window.closeMobileMessageContextSheet();
        if (typeof window.openMediaPicker === 'function') {
            await window.openMediaPicker({ mode: 'reaction', messageId });
        } else {
            const picker = document.getElementById('emoji-picker');
            if (!picker) return;
            orionState.activeReactionMessageId = messageId;
            if (typeof window.openEmojiPickerPanel === 'function') {
                await window.openEmojiPickerPanel(picker);
            }
        }
    });

    sheet.querySelector('[data-ctx-action="reply"]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        window.closeMobileMessageContextSheet();
        const replyText = bubble?._replyData?.text || msg.text || '';
        const sName = msg.sender_name || bubble?.dataset?.senderName || 'User';
        const sId = bubble?._replyData?.senderId || msg.sender_id || msg.sender || msg.senderId || wrap?.dataset?.senderId || null;
        replyToMessage(messageId, replyText, sName, sId);
        if (typeof window.positionReplyPreview === 'function') window.positionReplyPreview();
    });

    sheet.querySelector('[data-ctx-action="forward"]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        window.closeMobileMessageContextSheet();
        if (typeof window.openOrionForwardModal === 'function') {
            window.openOrionForwardModal(msg);
        }
    });

    sheet.querySelector('[data-ctx-action="hof"]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        window.closeMobileMessageContextSheet();
        if (typeof window.saveQuoteToHallOfFame === 'function') {
            window.saveQuoteToHallOfFame(activeCid, messageId, msg);
        }
    });

    sheet.querySelector('[data-ctx-action="copy"]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        window.closeMobileMessageContextSheet();
        window.copyMessageText(msg.text);
    });

    sheet.querySelector('[data-ctx-action="edit"]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        window.closeMobileMessageContextSheet();
        editMessageFn(messageId, bubble?._replyData?.text || msg.text || '');
    });

    sheet.querySelector('[data-ctx-action="pin"]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        window.closeMobileMessageContextSheet();
        if (isMessageCurrentlyPinnedFn(messageId)) unpinMessageFn(messageId);
        else pinMessageFn(messageId);
    });

    sheet.querySelector('[data-ctx-action="delete"]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        window.closeMobileMessageContextSheet();
        deleteMessageFn(messageId);
    });

    document.body.appendChild(sheet);
    if (window.twemoji) twemoji.parse(sheet.querySelector('.orion-ctx-sheet-react-row'));

    Orion.showMobileSheetBackdrop?.('orion-mobile-context-sheet', window.closeMobileMessageContextSheet);
    Orion.attachMobileSheetSwipeDismiss?.(sheet, window.closeMobileMessageContextSheet, sheet.querySelector('.orion-ctx-sheet-scroll'));
    Orion.pushMobileNavState?.('orion-mobile-context-sheet');

    requestAnimationFrame(() => {
        if (sheet.isConnected) sheet.classList.add('is-open');
    });
};

window.closeDesktopContextQuickActions = function() {
    const existing = document.getElementById('orion-context-actions-pill');
    if (existing) existing.remove();
    if (document.body) {
        document.body.classList.remove('orion-context-menu-open');
    }
};

window.openDesktopContextMenuForWrap = function(wrap, clientX, clientY) {
    if (!wrap || !wrap._quickActionsContext) return;
    window.closeDesktopContextQuickActions();
    if (typeof window.closeTouchMessageActions === 'function') {
        window.closeTouchMessageActions();
    }

    const ctx = wrap._quickActionsContext;
    const pill = buildQuickActionsBar(ctx.messageId, ctx.msg, ctx.bubble, wrap, ctx.isMe, { isContextMenu: true });
    if (!pill) return;

    pill.id = 'orion-context-actions-pill';
    pill.classList.add('msg-quick-actions--context');
    pill.style.left = '0px';
    pill.style.top = '0px';
    document.body.appendChild(pill);
    document.body.classList.add('orion-context-menu-open');

    const rect = pill.getBoundingClientRect();
    const edgeMargin = 8;
    const maxLeft = Math.max(edgeMargin, window.innerWidth - rect.width - edgeMargin);
    const maxTop = Math.max(edgeMargin, window.innerHeight - rect.height - edgeMargin);
    const clampedX = Math.max(edgeMargin, Math.min(clientX, maxLeft));
    const clampedY = Math.max(edgeMargin, Math.min(clientY, maxTop));

    pill.style.left = `${Math.round(clampedX)}px`;
    pill.style.top = `${Math.round(clampedY)}px`;
    window.Orion?.native?.haptics?.impact?.('MEDIUM');

    requestAnimationFrame(() => {
        if (pill.parentNode) pill.classList.add('is-open');
    });
};

(function initDesktopContextQuickActions() {
    const feedEl = document.getElementById('messages-container') || document.getElementById('chat-messages');
    if (!feedEl) return;

    const isDesktopMouseEnvironment = () => {
        if (window.innerWidth <= 768) return false;
        if (window.matchMedia && !window.matchMedia('(hover: hover) and (pointer: fine)').matches) return false;
        return true;
    };

    feedEl.addEventListener('contextmenu', (e) => {
        if (!isDesktopMouseEnvironment()) return;
        if (e.shiftKey) return;

        const wrap = e.target.closest('.msg-wrapper:not(.system-msg)');
        if (!wrap || !wrap._quickActionsContext) return;
        if (e.target.closest('input, textarea, select')) return;

        e.preventDefault();
        e.stopPropagation();
        window.openDesktopContextMenuForWrap(wrap, e.clientX, e.clientY);
    });

    feedEl.addEventListener('click', (e) => {
        const spoilerEl = e.target.closest('.orion-spoiler');
        if (spoilerEl) {
            const isRevealed = spoilerEl.classList.contains('is-revealed');
            if (!isRevealed) {
                e.preventDefault();
                e.stopPropagation();
                spoilerEl.classList.add('is-revealed');
                spoilerEl.setAttribute('aria-label', 'Hide spoiler');
                return;
            }
            if (!e.target.closest('a, .orion-mention, .mention-pill')) {
                e.stopPropagation();
                spoilerEl.classList.remove('is-revealed');
                spoilerEl.setAttribute('aria-label', 'Reveal spoiler');
                return;
            }
        }

        const mentionEl = e.target.closest('.orion-mention, .mention-pill');
        if (!mentionEl) return;
        const mentionUid = mentionEl.dataset.uid || '';
        const mentionRaw = mentionEl.dataset.mention || '';
        const resolved = mentionUid
            ? { uid: mentionUid }
            : (mentionRaw ? findCachedUserByAuthorQuery(mentionRaw) : null);
        if (resolved && resolved.uid) {
            e.stopPropagation();
            showUserProfile(resolved.uid, orionState.currentChatId, orionState.currentChatCreatorId);
        }
    });

    feedEl.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        const spoilerEl = e.target.closest?.('.orion-spoiler');
        if (!spoilerEl) return;
        e.preventDefault();
        e.stopPropagation();
        const nextRevealed = !spoilerEl.classList.contains('is-revealed');
        spoilerEl.classList.toggle('is-revealed', nextRevealed);
        spoilerEl.setAttribute('aria-label', nextRevealed ? 'Hide spoiler' : 'Reveal spoiler');
    });

    feedEl.addEventListener('scroll', () => {
        window.closeDesktopContextQuickActions();
    }, { passive: true });

    document.addEventListener('mousedown', (e) => {
        const pill = document.getElementById('orion-context-actions-pill');
        if (!pill) return;
        if (e.button !== 0) return;
        if (e.target.closest('#orion-context-actions-pill')) return;
        window.closeDesktopContextQuickActions();
    });

    window.addEventListener('resize', () => {
        window.closeDesktopContextQuickActions();
    });
})();

window.copyMessageText = function(text) {
    if (!text) return;
    if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(text).then(() => {
            showNotification("Copied to clipboard", "info");
        }).catch(() => {
            showNotification("Copied to clipboard", "info");
        });
    } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        showNotification("Copied to clipboard", "info");
    }
};

export function attachTouchQuickActionsToggle(bubble, wrap) {
    if (!bubble || !wrap) return;
    let longPressTimer = null;
    let lpStartX = 0;
    let lpStartY = 0;
    let longPressFired = false;

    const clearLp = () => {
        if (longPressTimer) {
            clearTimeout(longPressTimer);
            longPressTimer = null;
        }
    };

    const isTouchContextEnv = () => {
        if (window.innerWidth <= 768) return true;
        return Boolean(window.matchMedia && window.matchMedia('(hover: none), (pointer: coarse)').matches);
    };

    bubble.addEventListener('touchstart', (e) => {
        if (!isTouchContextEnv() || e.touches.length !== 1) return;
        if (e.target.closest('a, button, input, select, textarea, video, .chat-video-wrapper, .chat-video-player, .drive-video-wrapper, iframe, .chat-embedded-image, .image-embed-wrapper, .poll-option, .orion-spoiler')) return;
        clearLp();
        longPressFired = false;
        lpStartX = e.touches[0].clientX;
        lpStartY = e.touches[0].clientY;
        longPressTimer = setTimeout(() => {
            longPressTimer = null;
            longPressFired = true;
            window._orionLongPressFiredAt = Date.now();
            window.Orion?.native?.haptics?.impact?.('MEDIUM');
            window.openMobileMessageContextSheet?.(wrap);
        }, 420);
    }, { passive: true });

    bubble.addEventListener('touchmove', (e) => {
        if (!longPressTimer || e.touches.length !== 1) return;
        const dx = Math.abs(e.touches[0].clientX - lpStartX);
        const dy = Math.abs(e.touches[0].clientY - lpStartY);
        if (dx > 10 || dy > 10) clearLp();
    }, { passive: true });

    bubble.addEventListener('touchend', clearLp, { passive: true });
    bubble.addEventListener('touchcancel', clearLp, { passive: true });

    bubble.addEventListener('click', (e) => {
        if (longPressFired) {
            longPressFired = false;
            e.preventDefault();
            e.stopPropagation();
        }
    }, true);

    bubble.addEventListener('contextmenu', (e) => {
        if (!isTouchContextEnv()) return;
        if (e.target.closest('a, button, input, select, textarea, video, .chat-video-wrapper, .chat-video-player, .drive-video-wrapper, iframe, .chat-embedded-image, .image-embed-wrapper, .poll-option')) return;
        e.preventDefault();
        e.stopPropagation();
        clearLp();
        window.Orion?.native?.haptics?.impact?.('MEDIUM');
        window.openMobileMessageContextSheet?.(wrap);
    });
}

let swipeStartX = 0;

let swipeStartY = 0;

let activeSwipeMessage = null;

let activeSwipeWrap = null;

let activeSwipeIcon = null;

let isSwipingRight = false;

let swipeDragDistance = 0;

let swipeHapticFired = false;

let suppressSwipeClick = false;

let edgeSwipeActive = false;

let edgeSwipeStartX = 0;

let edgeSwipeStartY = 0;

let edgeSwipeTriggered = false;

function isAnyOverlayOrModalActiveForEdgeSwipe() {
    if (document.querySelector('.modal.modal-visible')) return true;
    const orionLb = document.getElementById('orion-image-lightbox');
    if (orionLb && orionLb.classList.contains('is-open')) return true;
    const viewerModal = document.getElementById('image-viewer-modal');
    if (viewerModal && !viewerModal.classList.contains('hidden')) return true;
    const lbModal = document.getElementById('image-lightbox');
    if (lbModal && getComputedStyle(lbModal).display !== 'none') return true;
    if (document.body.classList.contains('members-open')) return true;
    return false;
}

function getOrCreateSwipeReplyIcon(wrap) {
    if (!wrap) return null;
    let icon = wrap.querySelector(':scope > .msg-swipe-reply-icon');
    if (!icon) {
        icon = document.createElement('div');
        icon.className = 'msg-swipe-reply-icon';
        icon.setAttribute('aria-hidden', 'true');
        icon.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 17 4 12 9 7"/><path d="M20 18v-2a4 4 0 0 0-4-4H4"/></svg>`;
        wrap.appendChild(icon);
    }
    return icon;
}

function resetActiveMessageSwipe(snapBack = true) {
    if (activeSwipeMessage) {
        if (snapBack) {
            activeSwipeMessage.style.transition = 'transform 0.2s ease';
        }
        activeSwipeMessage.style.transform = 'translateX(0px)';
    }
    if (activeSwipeIcon) {
        const iconToRemove = activeSwipeIcon;
        iconToRemove.style.opacity = '0';
        iconToRemove.classList.remove('is-armed');
        setTimeout(() => {
            if (iconToRemove.parentNode) iconToRemove.remove();
        }, 210);
    }
    activeSwipeMessage = null;
    activeSwipeWrap = null;
    activeSwipeIcon = null;
    isSwipingRight = false;
    swipeDragDistance = 0;
    swipeHapticFired = false;
}

document.addEventListener('touchstart', (e) => {
    // Only track single touch
    if (e.touches.length !== 1) return;

    const touchX = e.touches[0].clientX;
    const touchY = e.touches[0].clientY;

    // 1. Prioritize 1:1 edge swipes on mobile (left edge -> open left sidebar; right edge <= 28px -> open Members/Channel Details; open left sidebar swipe left -> close)
    if (
        window.innerWidth <= 768 &&
        !isAnyOverlayOrModalActiveForEdgeSwipe()
    ) {
        const isSidebarOpen = document.body.classList.contains('sidebar-open');
        if (isSidebarOpen) {
            edgeSwipeActive = 'close-left';
            edgeSwipeStartX = touchX;
            edgeSwipeStartY = touchY;
            edgeSwipeTriggered = false;
            return;
        }
        if (touchX >= window.innerWidth - 28 && document.body.classList.contains('chat-open')) {
            edgeSwipeActive = 'open-right';
            edgeSwipeStartX = touchX;
            edgeSwipeStartY = touchY;
            edgeSwipeTriggered = false;
            return;
        }
        if (touchX <= 28 && document.body.classList.contains('chat-open')) {
            edgeSwipeActive = 'open-left';
            edgeSwipeStartX = touchX;
            edgeSwipeStartY = touchY;
            edgeSwipeTriggered = false;
            return;
        }
    }
    edgeSwipeActive = false;

    const msgWrap = e.target.closest('.msg-wrapper:not(.system-msg)');
    const msgBubble = e.target.closest('.msg-bubble') || msgWrap?.querySelector('.msg-bubble');
    if (!msgWrap || !msgBubble) return;

    // Do not swipe when touching interactive controls
    if (e.target.closest('button, a, input, select, textarea, video, .chat-video-wrapper, .chat-video-player, .drive-video-wrapper, iframe, .msg-quick-actions, .image-embed-wrapper, .chat-embedded-image, .orion-spoiler')) return;

    activeSwipeWrap = msgWrap;
    activeSwipeMessage = msgBubble;
    swipeStartX = touchX;
    swipeStartY = touchY;
    isSwipingRight = false;
    swipeDragDistance = 0;
    swipeHapticFired = false;

    // Disable snap-back transition while finger is actively dragging
    activeSwipeMessage.style.transition = 'none';
}, { passive: true });

document.addEventListener('touchmove', (e) => {
    if (edgeSwipeActive && e.touches.length === 1) {
        if (edgeSwipeTriggered) return;
        const diffX = e.touches[0].clientX - edgeSwipeStartX;
        const diffY = e.touches[0].clientY - edgeSwipeStartY;
        if (Math.abs(diffX) > 10 && Math.abs(diffY) > Math.abs(diffX) * 0.85) {
            edgeSwipeActive = false;
            return;
        }
        if (edgeSwipeActive === 'open-left' && diffX > 36 && Math.abs(diffX) > Math.abs(diffY) * 1.35) {
            edgeSwipeTriggered = true;
            edgeSwipeActive = false;
            window.Orion?.native?.haptics?.impact?.('LIGHT');
            if (typeof window.openSidebarDrawer === 'function') window.openSidebarDrawer();
        } else if (edgeSwipeActive === 'close-left' && diffX < -36 && Math.abs(diffX) > Math.abs(diffY) * 1.35) {
            edgeSwipeTriggered = true;
            edgeSwipeActive = false;
            window.Orion?.native?.haptics?.impact?.('LIGHT');
            if (typeof window.closeSidebarDrawer === 'function') window.closeSidebarDrawer();
        } else if (edgeSwipeActive === 'open-right' && diffX < -36 && Math.abs(diffX) > Math.abs(diffY) * 1.35) {
            edgeSwipeTriggered = true;
            edgeSwipeActive = false;
            window.Orion?.native?.haptics?.impact?.('LIGHT');
            if (typeof window.openOrionChannelDetails === 'function') window.openOrionChannelDetails('members');
        }
        return;
    }

    if (!activeSwipeMessage || e.touches.length !== 1) return;

    const currentX = e.touches[0].clientX;
    const currentY = e.touches[0].clientY;
    const diffX = currentX - swipeStartX;
    const diffY = currentY - swipeStartY;

    // Discord-style Swipe-to-Reply: right-to-left (dx < -14px) away from right screen edge, locked strictly horizontal
    if (!isSwipingRight) {
        if (Math.abs(diffY) > 10 && Math.abs(diffY) > Math.abs(diffX)) {
            activeSwipeMessage = null;
            activeSwipeWrap = null;
            return;
        }
        if (diffX < -14 && Math.abs(diffX) > Math.abs(diffY) * 1.35) {
            isSwipingRight = true;
            activeSwipeIcon = getOrCreateSwipeReplyIcon(activeSwipeWrap);
            activeSwipeMessage.style.willChange = 'transform';
        }
    }

    if (isSwipingRight) {
        const rawDrag = Math.min(64, Math.max(0, Math.abs(diffX) * 0.72));
        swipeDragDistance = rawDrag;
        activeSwipeMessage.style.transform = `translate3d(-${rawDrag.toFixed(1)}px, 0, 0)`;

        if (activeSwipeIcon) {
            const progress = Math.min(1, rawDrag / 48);
            const scale = 0.6 + progress * 0.45;
            activeSwipeIcon.style.left = 'auto';
            activeSwipeIcon.style.right = '10px';
            activeSwipeIcon.style.opacity = progress.toFixed(2);
            activeSwipeIcon.style.transform = `translateY(-50%) scale(${scale.toFixed(2)})`;
            activeSwipeIcon.classList.toggle('is-armed', rawDrag >= 48);
        }

        if (rawDrag >= 48 && !swipeHapticFired) {
            swipeHapticFired = true;
            window.Orion?.native?.haptics?.impact?.('LIGHT');
        }
    }
}, { passive: true });

document.addEventListener('touchend', () => {
    edgeSwipeActive = false;
    edgeSwipeTriggered = false;

    if (!activeSwipeMessage) return;

    const swipedBubble = activeSwipeMessage;
    const swipedWrap = activeSwipeWrap;
    const didSwipe = isSwipingRight;
    const finalDragDistance = swipeDragDistance;

    try {
        resetActiveMessageSwipe(true);

        // Trigger reply once dragged past 48px
        if (didSwipe && finalDragDistance >= 48) {
            suppressSwipeClick = true;
            window._orionSuppressSwipeClick = true;
            setTimeout(() => {
                suppressSwipeClick = false;
                window._orionSuppressSwipeClick = false;
            }, 350);

            if (swipedBubble._replyData) {
                const { messageId, text, senderName, senderId } = swipedBubble._replyData;
                replyToMessage(messageId, text, senderName, senderId || null);
            } else {
                const msgId = swipedBubble.dataset.messageId || swipedWrap?.id?.replace(/^msg-/, '');
                const sName = swipedBubble.dataset.senderName || swipedWrap?.querySelector('.msg-author')?.innerText || 'User';
                const sId = swipedWrap?.dataset?.senderId || null;
                const txt = swipedBubble.dataset.text || swipedBubble.querySelector('.msg-content')?.innerText || '';
                if (msgId) {
                    replyToMessage(msgId, txt, sName, sId);
                }
            }
            if (typeof window.positionReplyPreview === 'function') window.positionReplyPreview();
            const msgInp = document.getElementById('message-input');
            if (msgInp && !msgInp.disabled) {
                try { msgInp.focus({ preventScroll: true }); } catch (_) { msgInp.focus(); }
            }
        } else if (didSwipe) {
            suppressSwipeClick = true;
            window._orionSuppressSwipeClick = true;
            setTimeout(() => {
                suppressSwipeClick = false;
                window._orionSuppressSwipeClick = false;
            }, 350);
        }
    } catch (_) {
        resetActiveMessageSwipe(true);
    }
});

document.addEventListener('touchcancel', () => {
    edgeSwipeActive = false;
    edgeSwipeTriggered = false;
    resetActiveMessageSwipe(true);
});

window.addEventListener('click', (e) => {
    if (suppressSwipeClick) {
        e.stopPropagation();
        e.preventDefault();
    }
}, true);

(function initOrionStage2Features() {
    const PENDING_QUEUE_STORAGE_KEY = 'orion_pending_messages';
    const SEND_TIMEOUT_MS = 12000;

    /* ---------------- 1. OFFLINE SEND-RETRY QUEUE ---------------- */
    function readPendingQueue() {
        try {
            const raw = localStorage.getItem(PENDING_QUEUE_STORAGE_KEY);
            if (!raw) return [];
            const parsed = JSON.parse(raw);
            return Array.isArray(parsed) ? parsed : [];
        } catch (_) {
            return [];
        }
    }

    function writePendingQueue(entries) {
        try {
            if (!entries || entries.length === 0) {
                localStorage.removeItem(PENDING_QUEUE_STORAGE_KEY);
            } else {
                localStorage.setItem(PENDING_QUEUE_STORAGE_KEY, JSON.stringify(entries));
            }
        } catch (err) {
            console.warn('[OfflineQueue] Failed to persist pending messages:', err);
        }
    }

    function serializeQueuePayload(payload) {
        const clone = {};
        Object.keys(payload || {}).forEach((k) => {
            if (k === 'createdAt') return;
            clone[k] = payload[k];
        });
        return clone;
    }

    function removePendingEntry(msgId) {
        const next = readPendingQueue().filter(item => item && item.msgId !== msgId);
        writePendingQueue(next);
    }

    function updatePendingEntryStatus(msgId, status, errorMessage = '') {
        const queue = readPendingQueue();
        const idx = queue.findIndex(item => item && item.msgId === msgId);
        if (idx === -1) return null;
        queue[idx].status = status;
        if (errorMessage) queue[idx].errorMessage = errorMessage;
        else delete queue[idx].errorMessage;
        writePendingQueue(queue);
        return queue[idx];
    }

    window.createPendingMessageEntry = function({
        msgId,
        chatId,
        basePath,
        payload,
        txt,
        identityName,
        stickerToSend = null,
        stickerPackIdToSend = null,
        localTimestamp = Date.now(),
        isOffline = false
    }) {
        const entry = {
            msgId,
            tempId: msgId,
            chatId,
            basePath,
            uid: auth.currentUser?.uid || payload?.sender_id || '',
            payload: serializeQueuePayload(payload),
            txt: String(txt || ''),
            identityName: String(identityName || ''),
            stickerToSend: stickerToSend || null,
            stickerPackIdToSend: stickerPackIdToSend || null,
            createdAt: Number(localTimestamp || Date.now()),
            status: isOffline ? 'offline' : 'sending'
        };
        const queue = readPendingQueue().filter(item => item && item.msgId !== msgId);
        queue.push(entry);
        writePendingQueue(queue);
        return entry;
    };

    window.applyPendingBubbleState = function(bubbleWrapperEl, entry) {
        if (!bubbleWrapperEl || !entry) return;
        const targetBubble = bubbleWrapperEl.querySelector('.msg-bubble') || bubbleWrapperEl;
        targetBubble.querySelectorAll('.msg-queue-status, .msg-failed-actions, .msg-failed-indicator').forEach(n => n.remove());

        bubbleWrapperEl.classList.remove('msg-pending', 'msg-failed');
        if (entry.status === 'failed') {
            bubbleWrapperEl.classList.add('msg-failed');

            const statusRow = document.createElement('div');
            statusRow.className = 'msg-queue-status is-failed';
            statusRow.innerHTML = `
                <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>
                <span>${escapeHTML(entry.errorMessage || 'Failed to send')}</span>
            `;
            targetBubble.appendChild(statusRow);

            const actions = document.createElement('div');
            actions.className = 'msg-failed-actions';

            const retryBtn = document.createElement('button');
            retryBtn.type = 'button';
            retryBtn.className = 'msg-failed-action-btn retry';
            retryBtn.textContent = 'Retry';
            retryBtn.onclick = (e) => {
                e.stopPropagation();
                window.retryPendingMessage(entry.msgId);
            };

            const cancelBtn = document.createElement('button');
            cancelBtn.type = 'button';
            cancelBtn.className = 'msg-failed-action-btn cancel';
            cancelBtn.textContent = 'Cancel';
            cancelBtn.onclick = (e) => {
                e.stopPropagation();
                window.cancelPendingMessage(entry.msgId);
            };

            actions.appendChild(retryBtn);
            actions.appendChild(cancelBtn);
            targetBubble.appendChild(actions);
        } else {
            bubbleWrapperEl.classList.add('msg-pending');
            const statusRow = document.createElement('div');
            statusRow.className = 'msg-queue-status';
            const label = entry.status === 'offline' ? 'Offline — queued' : 'Sending...';
            statusRow.innerHTML = `
                <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
                <span>${escapeHTML(label)}</span>
            `;
            targetBubble.appendChild(statusRow);
        }
    };

    window.renderPendingMessagesForChat = function(chatId) {
        if (!chatId || orionState.currentChatId !== chatId) return;
        const cont = document.getElementById('messages-container');
        if (!cont) return;
        const myUid = auth.currentUser?.uid;
        const entries = readPendingQueue()
            .filter(item => item && item.chatId === chatId && (!myUid || !item.uid || item.uid === myUid))
            .sort((a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0));

        if (entries.length === 0) return;

        clearChatEmptyState(cont);
        let appendedAny = false;
        entries.forEach((entry) => {
            let el = cont.querySelector(`[data-msg-id="${entry.msgId}"]`);
            if (!el) {
                const payload = { ...(entry.payload || {}), timestamp: entry.createdAt };
                el = buildMessageElement(entry.msgId, payload, false);
                window.insertMessageInOrder(cont, el);
                window.updateMessageGrouping(el);
                appendedAny = true;
            }
            window.applyPendingBubbleState(el, entry);
        });
        if (appendedAny) {
            window.syncDateDividers(cont);
        }
    };

    window.deliverPendingMessageEntry = async function(entry, { optimisticEl = null, antiSpamCurrentTime = null } = {}) {
        if (!entry || !entry.msgId || !entry.basePath) return false;
        const myUid = auth.currentUser?.uid;
        if (!myUid) return false;
        if (entry.uid && entry.uid !== myUid) return false;

        const targetEl = document.querySelector(`[data-msg-id="${entry.msgId}"]`) || optimisticEl;
        updatePendingEntryStatus(entry.msgId, 'sending');
        if (targetEl) {
            window.applyPendingBubbleState(targetEl, { ...entry, status: 'sending' });
        }

        const rawFbPayload = {
            ...(entry.payload || {}),
            createdAt: serverTimestamp()
        };
        const fbPayload = {};
        Object.keys(rawFbPayload).forEach((k) => {
            if (rawFbPayload[k] !== undefined) fbPayload[k] = rawFbPayload[k];
        });

        try {
            let timeoutId = null;
            const sendPromise = set(ref(db, `${entry.basePath}/${entry.msgId}`), fbPayload);
            const timeoutPromise = new Promise((_, reject) => {
                timeoutId = setTimeout(() => {
                    const err = new Error('Send timed out');
                    err.code = 'timeout';
                    reject(err);
                }, SEND_TIMEOUT_MS);
            });
            try {
                await Promise.race([sendPromise, timeoutPromise]);
            } finally {
                if (timeoutId) clearTimeout(timeoutId);
            }

            removePendingEntry(entry.msgId);

            const resolvedEl = document.querySelector(`[data-msg-id="${entry.msgId}"]`) || targetEl;
            if (resolvedEl) {
                resolvedEl.classList.remove('msg-pending', 'msg-failed');
                const targetBubble = resolvedEl.querySelector('.msg-bubble') || resolvedEl;
                targetBubble.querySelectorAll('.msg-queue-status, .msg-failed-actions, .msg-failed-indicator').forEach(n => n.remove());
            }

            const destChatId = entry.chatId;
            const txt = entry.txt || entry.payload?.text || '';
            const identityName = entry.identityName || entry.payload?.sender_name || 'User';
            const stickerToSend = entry.stickerToSend || entry.payload?.stickerId || null;
            const stickerPackIdToSend = entry.stickerPackIdToSend || entry.payload?.packId || null;

            if (destChatId === BUG_REPORTS_CHANNEL_ID) {
                const isSuggestion = /^\[Suggestion\]/i.test(txt);
                markBugReportSentNow(myUid);
                dispatchBugReportToAppsScript({
                    username: identityName,
                    message: txt,
                    category: isSuggestion ? 'suggestion' : 'bug'
                });
                showNotification(isSuggestion ? "Suggestion logged for review!" : "Bug report logged for review!", "success");
            }

            if (stickerToSend) {
                const isGifSticker = Boolean(entry.payload?.stickerIsGif);
                window.Orion?.stats?.trackMedia?.({ kind: isGifSticker ? 'gif' : 'sticker', count: 1 });
                const targetPackId = stickerPackIdToSend || findPackByStickerId(stickerToSend)?.id;
                const sentStkUrl = entry.payload?.stickerUrl || entry.payload?.url || window.stickersCache?.get(stickerToSend)?.storagePath || '';
                if (sentStkUrl && window.Orion?.recents?.addSticker) {
                    window.Orion.recents.addSticker({
                        id: stickerToSend,
                        packId: targetPackId || '',
                        url: sentStkUrl,
                        thumbUrl: entry.payload?.stickerThumbUrl || ''
                    });
                }
                if (targetPackId) {
                    runTransaction(ref(db, `sticker_packs/${targetPackId}/usageCount`), (curr) => (Number(curr || 0) + 1)).catch(() => {});
                    runTransaction(ref(db, `sticker_packs/${targetPackId}/stickers/${stickerToSend}/usageCount`), (curr) => (Number(curr || 0) + 1)).catch(() => {});
                } else {
                    runTransaction(ref(db, `stickerStats/${stickerToSend}/usageCount`), (curr) => (Number(curr || 0) + 1)).catch(() => {});
                    set(ref(db, `stickerStats/${stickerToSend}/usedBy/${myUid}`), true).catch(() => {});
                }
            } else if (destChatId !== BUG_REPORTS_CHANNEL_ID) {
                const chatMeta = (orionState.currentChatId === destChatId ? orionState.currentChatData : null) || allChatsStore.get(destChatId) || null;
                const isGroupOrCh = Boolean(chatMeta?.isGroup || chatMeta?.isChannel || chatMeta?.groupId);
                window.Orion?.stats?.trackMessage?.({
                    chatId: destChatId,
                    chatType: isGroupOrCh ? 'group' : 'dm',
                    groupId: chatMeta?.groupId || null,
                    text: entry.payload?.text || txt || '',
                    isReply: Boolean(entry.payload?.reply_to || entry.payload?.replyTo),
                    mentionCount: Array.isArray(entry.payload?.mentions) ? entry.payload.mentions.length : 0
                });
            }

            if (antiSpamCurrentTime) {
                const list = recentUserMessages.get(myUid) || [];
                list.push({ text: txt, timestamp: antiSpamCurrentTime });
                if (list.length > SPAM_MESSAGE_HISTORY_LENGTH) list.shift();
                recentUserMessages.set(myUid, list);
            }

            const formatted = linkifyAndEmbed(txt);
            const previewTxt = formatChatPreviewText(txt);
            let lastMsg = stickerToSend ? "[Sticker]" : previewTxt;
            if (formatted.imageUrls.length > 0 && !formatted.html) {
                lastMsg = "[Image]";
            } else if (formatted.joinChatIds.length > 0 && !formatted.html) {
                lastMsg = "[Group Invite]";
            } else if (!stickerToSend) {
                lastMsg = previewTxt.length > 100 ? previewTxt.substring(0, 97) + "..." : previewTxt;
            }

            if (destChatId !== BUG_REPORTS_CHANNEL_ID && !isSavedMessagesChatId(destChatId)) {
                if (entry.payload?.quoteText && typeof window.indexQuoteInHallOfFame === 'function') {
                    window.indexQuoteInHallOfFame(destChatId, entry.msgId, entry.payload, { silent: true }).catch(() => {});
                }
                const metaUpdates = {};
                metaUpdates[`/chats/${destChatId}/last_message`] = lastMsg;
                metaUpdates[`/chats/${destChatId}/timestamp`] = serverTimestamp();

                let members = (orionState.currentChatId === destChatId && orionState.currentChatMemberData && Object.keys(orionState.currentChatMemberData).length > 0)
                    ? orionState.currentChatMemberData
                    : null;
                if (!members) {
                    const membersSnap = await get(ref(db, `members/${destChatId}`));
                    members = membersSnap.val();
                }

                const replyToSenderId = entry.payload?.reply_to?.senderId || entry.payload?.replyTo?.senderId || '';
                if (members) {
                    const msgForMention = { text: txt, mentions: entry.payload?.mentions || null };
                    Object.keys(members).forEach(uid => {
                        if (uid !== myUid) {
                            metaUpdates[`/unread/${uid}/${destChatId}`] = true;
                            const targetName = orionState.currentChatId === destChatId ? currentChatMemberNames.get(uid) : null;
                            const isDirectReplyToUser = Boolean(replyToSenderId && replyToSenderId === uid);
                            const isMentioned = Boolean(
                                window.Orion?.isUserMentionedInMessage?.(
                                    msgForMention,
                                    uid,
                                    currentChatMemberNames,
                                    targetName ? [targetName] : null
                                )
                            );
                            if (isDirectReplyToUser || isMentioned) {
                                metaUpdates[`/mentions/${uid}/${destChatId}`] = increment(1);
                            }
                        }
                    });
                }

                update(ref(db), metaUpdates).catch(err => console.warn('[Chat] Metadata update error:', err));

                if (members) {
                    const recipientUids = Object.keys(members).filter(uid => uid !== myUid);
                    recipientUids.forEach(async (rUid) => {
                        try {
                            const userSnap = await get(ref(db, `users/${rUid}/fcmToken`));
                            const recipientFcmToken = userSnap.val();
                            if (recipientFcmToken) {
                                sendPushNotification(recipientFcmToken, identityName, lastMsg, {
                                    chatId: destChatId,
                                    recipientUid: rUid,
                                    rawText: txt,
                                    replyToSenderId
                                });
                            }
                        } catch (notifyErr) {
                            console.error("[FCM Worker] Error notifying recipient:", rUid, notifyErr);
                        }
                    });
                }
            }

            return true;
        } catch (err) {
            console.error('[OfflineQueue] Failed to deliver message:', err);
            const errStr = String(err?.code || '') + ' ' + String(err?.message || '');
            const isPermissionDenied = /permission_denied/i.test(errStr);
            const isOfflineNow = !window.isOrionOnline() || err?.code === 'timeout';
            if (isPermissionDenied) {
                removePendingEntry(entry.msgId);
                const failedEl = document.querySelector(`[data-msg-id="${entry.msgId}"]`) || targetEl;
                const isDmDest = Boolean(
                    entry.chatId &&
                    !isSystemChannelId(entry.chatId) &&
                    !isSavedMessagesChatId(entry.chatId) &&
                    !(allChatsStore.get(entry.chatId)?.isGroup || allChatsStore.get(entry.chatId)?.isChannel || allChatsStore.get(entry.chatId)?.groupId)
                );
                if (isDmDest) {
                    if (failedEl) {
                        const parentFeed = failedEl.parentElement;
                        failedEl.remove();
                        if (parentFeed) {
                            parentFeed.querySelectorAll('.msg-wrapper[data-msg-id]').forEach(el => window.updateMessageGrouping?.(el));
                            window.syncDateDividers?.(parentFeed);
                            if (!parentFeed.querySelector('[data-msg-id]') && typeof window.showChatEmptyState === 'function') {
                                window.showChatEmptyState(parentFeed);
                            }
                        }
                    }
                    showNotification("You can't send messages to this user.", 'error');
                    return false;
                }
                if (failedEl) {
                    failedEl.classList.remove('msg-pending');
                    failedEl.classList.add('msg-failed');
                    const targetBubble = failedEl.querySelector('.msg-bubble') || failedEl;
                    targetBubble.querySelectorAll('.msg-queue-status, .msg-failed-actions').forEach(n => n.remove());
                    const ind = document.createElement('span');
                    ind.className = 'msg-failed-indicator';
                    ind.textContent = 'Permission denied';
                    targetBubble.appendChild(ind);
                }
                showNotification('Permission denied: Failed to send message.', 'error');
                return false;
            }

            const errLabel = err?.code === 'timeout'
                ? 'Timed out — tap Retry'
                : (isOfflineNow ? 'Offline — queued' : 'Failed to send');
            const updated = updatePendingEntryStatus(entry.msgId, 'failed', errLabel) || { ...entry, status: 'failed', errorMessage: errLabel };
            const failedEl = document.querySelector(`[data-msg-id="${entry.msgId}"]`) || targetEl;
            if (failedEl) {
                window.applyPendingBubbleState(failedEl, updated);
            }
            if (!isOfflineNow) {
                showNotification('Failed to send message — tap Retry to send again.', 'error');
            }
            return false;
        }
    };

    window.retryPendingMessage = async function(msgId) {
        const entry = readPendingQueue().find(item => item && item.msgId === msgId);
        if (!entry) return;
        if (!window.isOrionOnline()) {
            showNotification("Still offline — will send automatically when connected", "info");
            return;
        }
        await window.deliverPendingMessageEntry(entry);
    };

    window.cancelPendingMessage = function(msgId) {
        removePendingEntry(msgId);
        const el = document.querySelector(`[data-msg-id="${msgId}"]`);
        if (el) {
            const parent = el.parentElement;
            el.remove();
            if (parent) {
                parent.querySelectorAll('.msg-wrapper[data-msg-id]').forEach(node => window.updateMessageGrouping(node));
                window.syncDateDividers(parent);
                if (!parent.querySelector('[data-msg-id]')) {
                    showChatEmptyState(parent);
                }
            }
        }
    };

    let isFlushingQueue = false;
    window.flushPendingMessageQueue = async function() {
        if (isFlushingQueue) return;
        if (!auth.currentUser || !window.isOrionOnline()) return;
        const myUid = auth.currentUser.uid;
        const pending = readPendingQueue()
            .filter(item => item && (!item.uid || item.uid === myUid))
            .sort((a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0));
        if (pending.length === 0) return;

        isFlushingQueue = true;
        try {
            for (const entry of pending) {
                if (!window.isOrionOnline() || !auth.currentUser) break;
                await window.deliverPendingMessageEntry(entry);
            }
        } finally {
            isFlushingQueue = false;
        }
    };

    /* ---------------- 2. SHARED CHAT INDEX & UTILITIES ---------------- */
    const fullChatSnapshotCache = new Map(); // chatId -> { fetchedAt, items: [{ id, data }] }

    async function fetchFullChatMessagesForTools(chatId, forceRefresh = false) {
        if (!chatId || !auth.currentUser) return [];
        const cached = fullChatSnapshotCache.get(chatId);
        if (!forceRefresh && cached && (Date.now() - cached.fetchedAt) < 12000) {
            return cached.items;
        }
        const basePath = getChatMessagesBasePath(chatId);
        if (!basePath) return [];
        const snap = await get(ref(db, basePath));
        const items = [];
        snap.forEach(child => {
            if (child.key && child.val()) {
                items.push({ id: child.key, data: child.val() });
            }
        });
        items.sort(window.compareMessages);

        // Merge any messages already in live cacheEntry in case newer ones arrived during fetch
        const liveCache = window.chatMessageCache?.get(chatId);
        if (liveCache?.messages instanceof Map) {
            const seen = new Set(items.map(i => i.id));
            liveCache.messages.forEach((data, id) => {
                if (!seen.has(id) && data) {
                    items.push({ id, data });
                }
            });
            items.sort(window.compareMessages);
        }

        fullChatSnapshotCache.set(chatId, { fetchedAt: Date.now(), items });
        return items;
    }

    function formatShortDateTime(ts) {
        const num = Number(ts || 0);
        if (!num) return '';
        const d = new Date(num);
        if (Number.isNaN(d.getTime())) return '';
        return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    }

    window.syncChatHeaderToolButtons = function(chatId) {
        const searchBtn = document.getElementById('chat-search-btn');
        const mediaBtn = document.getElementById('chat-media-gallery-btn');
        const show = Boolean(chatId);
        if (searchBtn) searchBtn.style.display = show ? 'inline-flex' : 'none';
        if (mediaBtn) mediaBtn.style.display = show ? 'inline-flex' : 'none';
        if (typeof window.closePinnedMessagesPopover === 'function') {
            window.closePinnedMessagesPopover();
        }
        if (typeof window.syncChatHeaderNotifButton === 'function') {
            window.syncChatHeaderNotifButton(chatId);
        }
    };

    /* ---------------- 3. PAGINATION-AWARE IN-CHAT SEARCH ---------------- */
    const searchBtn = document.getElementById('chat-search-btn');
    const searchBar = document.getElementById('chat-search-bar');
    const searchInput = document.getElementById('chat-search-input');
    const senderSelect = document.getElementById('chat-search-sender-filter');
    const searchCountEl = document.getElementById('chat-search-count');
    const searchPrevBtn = document.getElementById('chat-search-prev-btn');
    const searchNextBtn = document.getElementById('chat-search-next-btn');
    const searchCloseBtn = document.getElementById('chat-search-close-btn');
    const searchDropdown = document.getElementById('chat-search-results-dropdown');

    let searchState = {
        chatId: null,
        matches: [], // sorted oldest -> newest; currentIndex steps through them
        activeIndex: -1,
        debounceTimer: null,
        queryNonce: 0,
        lastKeyword: ''
    };

    function populateSenderFilter(items) {
        if (!senderSelect) return;
        const prevVal = senderSelect.value;
        const senderNames = new Map();
        items.forEach(({ data }) => {
            const name = String(data?.sender_name || '').trim();
            if (name) {
                senderNames.set(name.toLowerCase(), name);
            }
        });
        if (currentChatMemberNames instanceof Map) {
            currentChatMemberNames.forEach((name) => {
                const clean = String(name || '').trim();
                if (clean) senderNames.set(clean.toLowerCase(), clean);
            });
        }
        const sorted = Array.from(senderNames.values()).sort((a, b) => a.localeCompare(b));
        senderSelect.innerHTML = '<option value="">All members</option>';
        sorted.forEach((name) => {
            const opt = document.createElement('option');
            opt.value = name.toLowerCase();
            opt.textContent = name;
            senderSelect.appendChild(opt);
        });
        senderSelect.style.display = sorted.length > 1 ? 'inline-block' : 'none';
        if (prevVal && senderNames.has(prevVal.toLowerCase())) {
            senderSelect.value = prevVal.toLowerCase();
        } else {
            senderSelect.value = '';
        }
    }

    function escapeAndHighlightSnippet(rawText, keyword) {
        const clean = String(rawText || '').replace(/\s+/g, ' ').trim();
        if (!clean) return '';
        if (!keyword) return escapeHTML(clean.slice(0, 140));
        const lowerClean = clean.toLowerCase();
        const lowerKey = keyword.toLowerCase();
        const firstIdx = lowerClean.indexOf(lowerKey);

        let windowStart = 0;
        let windowText = clean;
        if (firstIdx > 48) {
            windowStart = Math.max(0, firstIdx - 32);
            windowText = (windowStart > 0 ? '...' : '') + clean.slice(windowStart);
        }
        if (windowText.length > 150) {
            windowText = windowText.slice(0, 147) + '...';
        }

        // Strict XSS-safe highlighting: slice plain string first, escapeHTML each piece
        const lowerWindow = windowText.toLowerCase();
        const keyLen = lowerKey.length;
        let cursor = 0;
        let out = '';
        let matchPos = lowerWindow.indexOf(lowerKey, cursor);
        while (matchPos !== -1) {
            if (matchPos > cursor) {
                out += escapeHTML(windowText.slice(cursor, matchPos));
            }
            out += `<mark class="chat-search-mark">${escapeHTML(windowText.slice(matchPos, matchPos + keyLen))}</mark>`;
            cursor = matchPos + keyLen;
            matchPos = lowerWindow.indexOf(lowerKey, cursor);
        }
        if (cursor < windowText.length) {
            out += escapeHTML(windowText.slice(cursor));
        }
        return out;
    }

    function renderSearchResultsUI() {
        const total = searchState.matches.length;
        if (searchCountEl) {
            if (!searchInput?.value.trim() && !(senderSelect?.value)) {
                searchCountEl.textContent = '';
            } else if (total === 0) {
                searchCountEl.textContent = '0 matches';
            } else {
                const pos = searchState.activeIndex >= 0 ? (searchState.activeIndex + 1) : total;
                searchCountEl.textContent = `${pos} of ${total}`;
            }
        }
        if (searchPrevBtn) searchPrevBtn.disabled = total === 0;
        if (searchNextBtn) searchNextBtn.disabled = total === 0;

        if (!searchDropdown) return;
        const hasQuery = Boolean(searchInput?.value.trim() || senderSelect?.value);
        if (!hasQuery) {
            searchDropdown.style.display = 'none';
            searchDropdown.innerHTML = '';
            return;
        }
        if (total === 0) {
            searchDropdown.style.display = 'block';
            searchDropdown.innerHTML = '<div class="chat-search-empty">No matching messages in this chat</div>';
            return;
        }

        const frag = document.createDocumentFragment();
        // Show newest matches at top of dropdown
        for (let i = total - 1; i >= 0; i--) {
            const match = searchState.matches[i];
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'chat-search-result-item' + (i === searchState.activeIndex ? ' active' : '');
            const senderSafe = escapeHTML(match.senderName || 'User');
            const timeSafe = escapeHTML(formatShortDateTime(match.timestamp));
            const snippetHtml = escapeAndHighlightSnippet(match.searchableText, searchState.lastKeyword);
            btn.innerHTML = `
                <div class="chat-search-result-meta">
                    <span class="chat-search-result-sender">${senderSafe}</span>
                    <span class="chat-search-result-time">${timeSafe}</span>
                </div>
                <div class="chat-search-result-snippet">${snippetHtml}</div>
            `;
            btn.onclick = () => {
                jumpToSearchMatch(i);
            };
            frag.appendChild(btn);
        }
        searchDropdown.innerHTML = '';
        searchDropdown.appendChild(frag);
        searchDropdown.style.display = 'block';

        const activeBtn = searchDropdown.querySelector('.chat-search-result-item.active');
        if (activeBtn) {
            activeBtn.scrollIntoView({ block: 'nearest' });
        }
    }

    async function jumpToSearchMatch(idx) {
        const total = searchState.matches.length;
        if (total === 0) return;
        const normalized = ((idx % total) + total) % total;
        searchState.activeIndex = normalized;
        renderSearchResultsUI();

        const target = searchState.matches[normalized];
        if (!target || !target.id) return;
        if (window._activeChatJumpHelper && window._activeChatJumpHelper.chatId === orionState.currentChatId) {
            const jumped = await window._activeChatJumpHelper.ensureAndJump(target.id);
            if (!jumped) {
                showNotification('Could not locate that message in chat history', 'info');
            }
        }
    }

    async function runInChatSearch(forceRefresh = false) {
        if (!orionState.currentChatId || !searchBar || searchBar.style.display === 'none') return;
        const targetChatId = orionState.currentChatId;
        const nonce = ++searchState.queryNonce;
        const rawQuery = String(searchInput?.value || '').trim();
        let dropdownSender = String(senderSelect?.value || '').trim().toLowerCase();

        // Parse optional `from:username` syntax inside query
        let fromFilter = dropdownSender;
        let keyword = rawQuery;
        const fromMatch = rawQuery.match(/(?:^|\s)from:([^\s]+)/i);
        if (fromMatch) {
            fromFilter = fromMatch[1].toLowerCase();
            keyword = rawQuery.replace(fromMatch[0], ' ').replace(/\s+/g, ' ').trim();
        }
        searchState.lastKeyword = keyword;

        if (!keyword && !fromFilter) {
            searchState.matches = [];
            searchState.activeIndex = -1;
            renderSearchResultsUI();
            return;
        }

        if (searchCountEl) searchCountEl.textContent = 'Searching...';
        try {
            const items = await fetchFullChatMessagesForTools(targetChatId, forceRefresh);
            if (nonce !== searchState.queryNonce || orionState.currentChatId !== targetChatId) return;
            populateSenderFilter(items);

            const lowerKeyword = keyword.toLowerCase();
            const matched = [];
            for (const { id, data } of items) {
                if (!id || !data) continue;
                const senderName = String(data.sender_name || '').trim();
                if (fromFilter && !senderName.toLowerCase().includes(fromFilter)) continue;

                const parts = [];
                if (typeof data.text === 'string' && data.text.trim()) parts.push(data.text.trim());
                if (typeof data.fileName === 'string' && data.fileName.trim()) parts.push(data.fileName.trim());
                if (data.poll?.question) parts.push(String(data.poll.question));
                const combinedText = parts.join(' · ');

                if (lowerKeyword && !combinedText.toLowerCase().includes(lowerKeyword)) continue;
                if (!combinedText && !fromFilter) continue;

                matched.push({
                    id,
                    senderName: senderName || 'User',
                    timestamp: Number(data.timestamp || 0),
                    searchableText: combinedText || (data.imageUrl ? '[Photo]' : (data.videoUrl ? '[Video]' : '[Message]'))
                });
            }

            searchState.chatId = targetChatId;
            searchState.matches = matched;
            searchState.activeIndex = matched.length > 0 ? matched.length - 1 : -1;
            renderSearchResultsUI();
        } catch (err) {
            console.error('[InChatSearch] Search error:', err);
            if (searchCountEl) searchCountEl.textContent = 'Search error';
        }
    }

    window.openInChatSearch = async function() {
        if (!orionState.currentChatId || !searchBar) return;
        searchBar.style.display = 'flex';
        if (searchBtn) searchBtn.classList.add('active');
        if (searchInput) {
            searchInput.focus();
            searchInput.select();
        }
        try {
            const items = await fetchFullChatMessagesForTools(orionState.currentChatId, true);
            if (orionState.currentChatId && searchBar.style.display !== 'none') {
                populateSenderFilter(items);
            }
        } catch (_) {}
    };

    window.closeInChatSearch = function() {
        if (searchState.debounceTimer) {
            clearTimeout(searchState.debounceTimer);
            searchState.debounceTimer = null;
        }
        searchState.queryNonce++;
        searchState.matches = [];
        searchState.activeIndex = -1;
        searchState.lastKeyword = '';
        if (searchBar) searchBar.style.display = 'none';
        if (searchBtn) searchBtn.classList.remove('active');
        if (searchInput) searchInput.value = '';
        if (senderSelect) senderSelect.value = '';
        if (searchCountEl) searchCountEl.textContent = '';
        if (searchDropdown) {
            searchDropdown.style.display = 'none';
            searchDropdown.innerHTML = '';
        }
    };

    if (searchBtn) {
        searchBtn.addEventListener('click', () => {
            if (searchBar && searchBar.style.display !== 'none') {
                window.closeInChatSearch();
            } else {
                window.openInChatSearch();
            }
        });
    }
    if (searchCloseBtn) searchCloseBtn.addEventListener('click', () => window.closeInChatSearch());
    if (searchPrevBtn) {
        searchPrevBtn.addEventListener('click', () => {
            if (searchState.matches.length === 0) return;
            jumpToSearchMatch(searchState.activeIndex - 1);
        });
    }
    if (searchNextBtn) {
        searchNextBtn.addEventListener('click', () => {
            if (searchState.matches.length === 0) return;
            jumpToSearchMatch(searchState.activeIndex + 1);
        });
    }
    if (searchInput) {
        searchInput.addEventListener('input', () => {
            if (searchState.debounceTimer) clearTimeout(searchState.debounceTimer);
            searchState.debounceTimer = setTimeout(() => runInChatSearch(false), 250);
        });
        searchInput.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                window.closeInChatSearch();
            } else if (e.key === 'Enter' && searchState.matches.length > 0) {
                e.preventDefault();
                jumpToSearchMatch(e.shiftKey ? searchState.activeIndex + 1 : searchState.activeIndex - 1);
            }
        });
    }
    if (senderSelect) {
        senderSelect.addEventListener('change', () => runInChatSearch(false));
    }

    document.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
            const appEl = document.getElementById('app-container');
            const isAppOpen = appEl && getComputedStyle(appEl).display !== 'none' && !document.body.classList.contains('orion-logged-out');
            const inHubView = document.body.classList.contains('o2-view-friends')
                || document.body.classList.contains('o2-view-customization')
                || document.body.classList.contains('o2-view-stickers');
            const hasBlockingModal = Boolean(document.querySelector('.modal.show'));
            if (isAppOpen && orionState.currentChatId && !inHubView && !hasBlockingModal) {
                e.preventDefault();
                window.openInChatSearch();
            }
        } else if (e.key === 'Escape' && searchBar && searchBar.style.display !== 'none') {
            const activeEl = document.activeElement;
            if (!document.querySelector('.modal.show') && (!activeEl || searchBar.contains(activeEl) || activeEl === document.body)) {
                window.closeInChatSearch();
            }
        }
    });

    /* ---------------- 4. SHARED MEDIA, FILES & LINKS GALLERY ---------------- */
    const mediaBtn = document.getElementById('chat-media-gallery-btn');
    const mediaDrawer = document.getElementById('chat-media-drawer');
    const mediaBackdrop = document.getElementById('chat-media-drawer-backdrop');
    const mediaCloseBtn = document.getElementById('chat-media-close-btn');
    const mediaSubtitle = document.getElementById('chat-media-drawer-subtitle');
    const mediaBody = document.getElementById('chat-media-drawer-body');
    const mediaTabBtns = Array.from(document.querySelectorAll('.chat-media-tab[data-media-tab]'));

    let mediaDrawerState = {
        isOpen: false,
        chatId: null,
        activeTab: 'media',
        quoteSort: 'top',
        collected: { media: [], files: [], links: [], quotes: [] },
        loading: false,
        fetchNonce: 0
    };

    function canCurrentUserManageHofQuote(quoteItem, chatId) {
        const myUid = auth?.currentUser?.uid;
        if (!myUid || !quoteItem) return false;
        if (quoteItem.quotedBy === myUid) return true;
        if (window.isGlobalAdmin?.()) return true;
        const chatData = allChatsStore.get(chatId) || (orionState.currentChatId === chatId ? orionState.currentChatData : null);
        if (chatData?.creatorId === myUid) return true;
        const myRole = (orionState.currentChatId === chatId ? orionState.currentChatMemberData?.[myUid]?.role : null)
            || window.currentActiveGroupData?.roles?.[myUid];
        return myRole === 'admin' || myRole === 'owner' || myRole === 'mod' || myRole === 'moderator';
    }

    function buildHofQuoteRecord(chatId, messageKey, msg) {
        if (!msg || typeof msg !== 'object') return null;
        let quoteText = String(msg.quoteText || '').trim();
        let authorName = String(msg.quoteAuthorName || '').trim();
        let authorHandle = String(msg.quoteAuthorHandle || '').trim();
        let authorAvatar = String(msg.quoteAuthorAvatar || '').trim();

        if (!quoteText && typeof msg.text === 'string') {
            const parsed = parseQuoteCommand(msg.text);
            if (parsed && !parsed.invalidEmpty && parsed.text) {
                quoteText = String(parsed.text).trim();
                if (parsed.author) {
                    const matched = findCachedUserByAuthorQuery?.(parsed.author);
                    if (matched) {
                        authorName = authorName || matched.displayName || parsed.author;
                        authorHandle = authorHandle || matched.handle || '';
                        authorAvatar = authorAvatar || matched.avatar || '';
                    } else {
                        authorName = authorName || String(parsed.author).trim();
                    }
                }
            }
        }
        if (!quoteText && !msg.imageUrl) return null;
        if (!quoteText && msg.type !== 'quote') return null;

        const myUid = auth?.currentUser?.uid || '';
        const quotedBy = String(msg.sender_id || msg.sender || msg.senderId || myUid || '');
        const quotedByName = String(msg.sender_name || msg.senderName || 'User');
        if (!authorName) authorName = quotedByName || 'Unknown';
        if (!authorAvatar && quotedBy) {
            const cachedAuthor = window.orionUsersDirectoryCache?.get(quotedBy);
            if (cachedAuthor?.avatar) authorAvatar = cachedAuthor.avatar;
        }
        const createdAt = Number(msg.timestamp || Date.now());
        return {
            messageKey: String(messageKey),
            quoteText: quoteText.slice(0, 600),
            authorName: (authorName || quotedByName || 'Unknown').slice(0, 48),
            authorHandle: authorHandle.slice(0, 48),
            authorAvatar,
            quotedBy,
            quotedByName: quotedByName.slice(0, 48),
            ...(msg.imageUrl ? { imageUrl: String(msg.imageUrl) } : {}),
            upvotes: {},
            upvoteCount: 0,
            createdAt
        };
    }

    async function indexQuoteInHallOfFame(chatId, messageKey, msg, opts = {}) {
        const myUid = auth?.currentUser?.uid;
        if (!myUid || !chatId || !messageKey || isSavedMessagesChatId(chatId) || chatId === BUG_REPORTS_CHANNEL_ID) {
            return false;
        }
        const record = buildHofQuoteRecord(chatId, messageKey, msg);
        if (!record) return false;
        const targetRef = ref(db, `quoteHallOfFame/${chatId}/${messageKey}`);
        try {
            const snap = await get(targetRef);
            if (snap.exists()) {
                if (!opts.silent) {
                    showNotification('Already saved in Quote Hall of Fame!', 'info');
                }
                return true;
            }
            await set(targetRef, record);
            if (!opts.silent) {
                showNotification('Saved quote to Hall of Fame!', 'success');
            }
            if (mediaDrawerState.isOpen && mediaDrawerState.chatId === chatId) {
                loadMediaDrawerForChat(chatId);
            }
            return true;
        } catch (err) {
            console.warn('[QuoteHOF] Index error:', err);
            if (!opts.silent) {
                showNotification('Could not save quote to Hall of Fame.', 'error');
            }
            return false;
        }
    }

    async function toggleQuoteHallOfFameUpvote(chatId, quoteId, fallbackRecord = null) {
        const myUid = auth?.currentUser?.uid;
        if (!myUid || !chatId || !quoteId) return null;
        if (isSavedMessagesChatId(chatId) || chatId === BUG_REPORTS_CHANNEL_ID) return null;

        const seedBase = fallbackRecord
            ? {
                messageKey: String(fallbackRecord.messageKey || quoteId),
                quoteText: String(fallbackRecord.quoteText || '').slice(0, 600),
                authorName: String(fallbackRecord.authorName || 'Unknown').slice(0, 48),
                authorHandle: String(fallbackRecord.authorHandle || '').slice(0, 48),
                authorAvatar: String(fallbackRecord.authorAvatar || ''),
                quotedBy: String(fallbackRecord.quotedBy || myUid),
                quotedByName: String(fallbackRecord.quotedByName || 'User').slice(0, 48),
                ...(fallbackRecord.imageUrl ? { imageUrl: String(fallbackRecord.imageUrl) } : {}),
                upvotes: {},
                upvoteCount: 0,
                createdAt: Number(fallbackRecord.createdAt || Date.now())
            }
            : null;

        const quoteRef = ref(db, `quoteHallOfFame/${chatId}/${quoteId}`);
        let updatedEntry = null;
        try {
            await runTransaction(quoteRef, (curr) => {
                let target = (curr && typeof curr === 'object') ? { ...curr } : (seedBase ? { ...seedBase } : null);
                if (!target) return curr;
                const upvotes = (target.upvotes && typeof target.upvotes === 'object') ? { ...target.upvotes } : {};
                if (upvotes[myUid]) {
                    delete upvotes[myUid];
                } else {
                    upvotes[myUid] = true;
                }
                target.upvotes = upvotes;
                target.upvoteCount = Object.keys(upvotes).length;
                updatedEntry = { ...target, id: quoteId, messageKey: target.messageKey || quoteId };
                return target;
            });
        } catch (err) {
            console.warn('[QuoteHOF] Upvote failed:', err);
            showNotification('Could not update quote vote.', 'error');
            return null;
        }

        if (updatedEntry && mediaDrawerState.chatId === chatId) {
            const idx = (mediaDrawerState.collected.quotes || []).findIndex((q) => q.id === quoteId || q.messageKey === quoteId);
            if (idx >= 0) {
                mediaDrawerState.collected.quotes[idx] = updatedEntry;
                if (mediaDrawerState.activeTab === 'quotes') {
                    renderMediaDrawerContent();
                }
            }
        }
        return updatedEntry;
    }

    async function removeQuoteFromHallOfFame(chatId, quoteId) {
        if (!chatId || !quoteId) return false;
        try {
            await remove(ref(db, `quoteHallOfFame/${chatId}/${quoteId}`));
            mediaDrawerState.collected.quotes = (mediaDrawerState.collected.quotes || []).filter((q) => q.id !== quoteId && q.messageKey !== quoteId);
            if (mediaDrawerState.activeTab === 'quotes') {
                renderMediaDrawerContent();
            }
            showNotification('Removed from Quote Hall of Fame.', 'info');
            return true;
        } catch (err) {
            console.warn('[QuoteHOF] Remove failed:', err);
            showNotification('Failed to remove quote.', 'error');
            return false;
        }
    }

    window.indexQuoteInHallOfFame = indexQuoteInHallOfFame;
    window.saveQuoteToHallOfFame = indexQuoteInHallOfFame;
    window.toggleQuoteHallOfFameUpvote = toggleQuoteHallOfFameUpvote;
    window.removeQuoteFromHallOfFame = removeQuoteFromHallOfFame;

    function extractChatGalleryItems(items) {
        const media = [];
        const files = [];
        const links = [];
        const urlRegex = /https?:\/\/(?:www\.)?[-a-zA-Z0-9@:%._\+~#=]{1,256}\.[a-zA-Z0-9()]{1,6}\b(?:[-a-zA-Z0-9()@:%_\+.~#?&//=]*)/g;
        const imgExtRegex = /\.(jpeg|jpg|gif|png|webp|svg|bmp)(?:\/[^?#.]*)?(?:\?.*)?$/i;
        const driveImgRegex = /drive\.google\.com\/(?:file\/d\/|uc\?|open\?|thumbnail\?)|googleusercontent\.com/i;

        // Walk newest first
        for (let i = items.length - 1; i >= 0; i--) {
            const { id, data } = items[i];
            if (!id || !data) continue;
            const senderName = String(data.sender_name || 'User');
            const ts = Number(data.timestamp || 0);
            const rawText = typeof data.text === 'string' ? data.text : '';

            if (data.imageUrl) {
                media.push({
                    kind: 'image',
                    msgId: id,
                    url: data.imageUrl,
                    senderName,
                    timestamp: ts
                });
            }
            if (data.videoUrl) {
                media.push({
                    kind: 'video',
                    msgId: id,
                    url: data.videoUrl,
                    senderName,
                    timestamp: ts
                });
            }

            if (data.type === 'file' || data.fileUrl || data.audioUrl) {
                const rawFileUrl = data.fileUrl || data.audioUrl || '';
                const fileId = data.fileId || window.extractDriveFileId(rawFileUrl) || '';
                const fileName = data.fileName || (data.audioUrl ? 'Voice / Audio message' : 'Attachment');
                const fileSize = Number(data.fileSize || 0);
                if (rawFileUrl || fileId) {
                    files.push({
                        msgId: id,
                        fileId,
                        fileUrl: rawFileUrl,
                        fileName,
                        fileSize,
                        senderName,
                        timestamp: ts
                    });
                }
            }

            if (rawText) {
                const matches = rawText.match(urlRegex) || [];
                matches.forEach((rawUrl) => {
                    const inviteCode = typeof window.extractOrionInviteCode === 'function' ? window.extractOrionInviteCode(rawUrl) : null;
                    if (inviteCode) return;

                    if (imgExtRegex.test(rawUrl) || driveImgRegex.test(rawUrl)) {
                        if (!data.imageUrl && !data.videoUrl && !data.fileUrl) {
                            media.push({
                                kind: 'image',
                                msgId: id,
                                url: rawUrl,
                                senderName,
                                timestamp: ts
                            });
                        }
                        return;
                    }

                    links.push({
                        msgId: id,
                        url: rawUrl,
                        senderName,
                        timestamp: ts
                    });
                });
            }
        }

        return { media, files, links };
    }

    function renderMediaDrawerContent() {
        if (!mediaBody) return;
        mediaTabBtns.forEach((btn) => {
            const isActive = btn.dataset.mediaTab === mediaDrawerState.activeTab;
            btn.classList.toggle('active', isActive);
            btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
        });

        if (mediaDrawerState.loading) {
            mediaBody.innerHTML = '<div class="chat-media-empty">Loading shared items...</div>';
            return;
        }

        const tab = mediaDrawerState.activeTab;
        const list = mediaDrawerState.collected[tab] || [];
        if (list.length === 0) {
            const emptyLabel = tab === 'media'
                ? 'No shared media in this chat yet'
                : (tab === 'files'
                    ? 'No shared files in this chat yet'
                    : (tab === 'quotes'
                        ? 'No quotes in this chat yet — send /quote to start your Hall of Fame!'
                        : 'No shared links in this chat yet'));
            mediaBody.innerHTML = `<div class="chat-media-empty">${escapeHTML(emptyLabel)}</div>`;
            return;
        }

        if (tab === 'media') {
            const grid = document.createElement('div');
            grid.className = 'chat-media-grid';
            list.forEach((item) => {
                const tile = document.createElement('button');
                tile.type = 'button';
                tile.className = 'chat-media-tile';
                tile.title = `${item.senderName} · ${formatShortDateTime(item.timestamp)}`;
                if (item.kind === 'video') {
                    const directVid = window.toDirectDriveVideoUrl(item.url);
                    const vidTile = document.createElement('div');
                    vidTile.className = 'chat-media-tile chat-media-video-tile';
                    vidTile.setAttribute('role', 'button');
                    vidTile.setAttribute('tabindex', '0');
                    vidTile.dataset.videoUrl = directVid;
                    vidTile.title = `${item.senderName} · ${formatShortDateTime(item.timestamp)}`;
                    const driveIdVid = typeof window.extractDriveFileId === 'function' ? window.extractDriveFileId(directVid) : null;
                    const vidFilename = driveIdVid ? `orion-video-${driveIdVid.slice(0, 10)}.mp4` : `orion-video-${item.timestamp || Date.now()}.mp4`;
                    vidTile.innerHTML = `
                        <video src="${escapeHTML(directVid)}#t=0.2" data-video-url="${escapeHTML(directVid)}" muted playsinline preload="metadata"></video>
                        <span class="chat-media-video-badge" aria-label="Video">
                            <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4"></polygon></svg>
                        </span>
                        <button type="button" class="chat-media-video-dl-btn" data-video-url="${escapeHTML(directVid)}" title="Download video" aria-label="Download video">
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
                        </button>
                    `;
                    const vidDlBtn = vidTile.querySelector('.chat-media-video-dl-btn');
                    vidDlBtn?.addEventListener('click', async (e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        try {
                            if (window.Orion?.native?.downloadMedia) {
                                const res = await window.Orion.native.downloadMedia({
                                    url: directVid,
                                    remoteUrl: item.url,
                                    filename: vidFilename,
                                    mimeType: 'video/mp4',
                                    buttonEl: vidDlBtn
                                });
                                if (res && res.ok === false && res.error) {
                                    console.warn('[SHARED MEDIA] downloadMedia reported failure:', res.error);
                                }
                            } else if (typeof window.downloadOrionFile === 'function') {
                                await window.downloadOrionFile(driveIdVid || directVid, vidFilename);
                            }
                        } catch (err) {
                            console.warn('[SHARED MEDIA] video download failed:', err);
                        }
                    });
                    vidTile.onclick = (e) => {
                        if (e?.target?.closest?.('.chat-media-video-dl-btn')) return;
                        e?.stopPropagation?.();
                        document.getElementById('message-input')?.blur?.();
                        document.activeElement?.blur?.();
                        if (typeof window.openVideoLightbox === 'function') {
                            window.openVideoLightbox(directVid, item.senderName);
                        }
                    };
                    grid.appendChild(vidTile);
                    return;
                } else {
                    const thumbUrl = window.toDisplayableDriveImageUrl(item.url);
                    const img = document.createElement('img');
                    img.loading = 'lazy';
                    img.referrerPolicy = 'no-referrer';
                    img.setAttribute('referrerpolicy', 'no-referrer');
                    img.alt = `Shared by ${item.senderName}`;
                    img.src = thumbUrl;
                    img.onerror = () => window.handleDriveImgError(img, item.url);
                    tile.appendChild(img);
                    tile.onclick = () => {
                        if (typeof window.openOrionImageLightbox === 'function') {
                            const imageGallery = list
                                .filter(entry => entry.kind !== 'video')
                                .map(entry => {
                                    const rawPic = entry.senderId ? currentChatMemberPics.get(entry.senderId) : '';
                                    return {
                                        url: window.toDisplayableDriveImageUrl(entry.url),
                                        rawUrl: entry.url,
                                        senderName: entry.senderName || 'Photo',
                                        senderAvatar: rawPic ? window.toDisplayableDriveImageUrl(rawPic) : '',
                                        timestamp: entry.timestamp || 0
                                    };
                                });
                            const startIdx = Math.max(0, imageGallery.findIndex(g => g.rawUrl === item.url || g.url === thumbUrl));
                            window.openOrionImageLightbox({ items: imageGallery, startIndex: startIdx });
                        } else if (typeof window.openImageLightbox === 'function') {
                            window.openImageLightbox(item.url, item.senderName);
                        }
                    };
                }
                grid.appendChild(tile);
            });
            mediaBody.innerHTML = '';
            mediaBody.appendChild(grid);
            return;
        }

        if (tab === 'files') {
            const wrap = document.createElement('div');
            wrap.className = 'chat-media-list';
            list.forEach((item) => {
                const row = document.createElement('div');
                row.className = 'chat-media-list-row';
                const sizeTxt = item.fileSize > 0 && typeof formatStorageBytes === 'function' ? formatStorageBytes(item.fileSize) : '';
                const metaParts = [item.senderName, formatShortDateTime(item.timestamp), sizeTxt].filter(Boolean);
                row.innerHTML = `
                    <div class="chat-media-row-icon" aria-hidden="true">
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline></svg>
                    </div>
                    <div class="chat-media-row-info">
                        <div class="chat-media-row-title" title="${escapeHTML(item.fileName)}">${escapeHTML(item.fileName)}</div>
                        <div class="chat-media-row-sub">${escapeHTML(metaParts.join(' · '))}</div>
                    </div>
                    <button type="button" class="chat-media-row-action" aria-label="Download ${escapeHTML(item.fileName)}">Download</button>
                `;
                const actionBtn = row.querySelector('.chat-media-row-action');
                if (actionBtn) {
                    actionBtn.onclick = () => {
                        if (typeof window.downloadOrionFile === 'function') {
                            window.downloadOrionFile(item.fileId || item.fileUrl, item.fileName);
                        }
                    };
                }
                wrap.appendChild(row);
            });
            mediaBody.innerHTML = '';
            mediaBody.appendChild(wrap);
            return;
        }

        if (tab === 'quotes') {
            const quotes = Array.isArray(mediaDrawerState.collected.quotes) ? [...mediaDrawerState.collected.quotes] : [];
            const myUid = auth?.currentUser?.uid || '';
            const chatId = mediaDrawerState.chatId || orionState.currentChatId;

            if (quotes.length === 0) {
                mediaBody.innerHTML = '<div class="chat-media-empty">No archived quotes in this chat yet.<br><small style="opacity:0.7;">Send a <code>/quote</code> or tap ⭐ on a quote card to feature it here!</small></div>';
                return;
            }

            const nowDate = new Date();
            const curMonth = nowDate.getMonth();
            const curYear = nowDate.getFullYear();
            const monthQuotes = quotes.filter((q) => {
                const d = new Date(Number(q.createdAt || 0));
                return d.getMonth() === curMonth && d.getFullYear() === curYear;
            });
            const spotlightQuote = (monthQuotes.length > 0 ? monthQuotes : [])
                .slice()
                .sort((a, b) => {
                    const diff = Number(b.upvoteCount || 0) - Number(a.upvoteCount || 0);
                    return diff !== 0 ? diff : (Number(b.createdAt || 0) - Number(a.createdAt || 0));
                })[0] || null;

            const sortedQuotes = quotes.slice().sort((a, b) => {
                if (mediaDrawerState.quoteSort === 'newest') {
                    return Number(b.createdAt || 0) - Number(a.createdAt || 0);
                }
                const diff = Number(b.upvoteCount || 0) - Number(a.upvoteCount || 0);
                return diff !== 0 ? diff : (Number(b.createdAt || 0) - Number(a.createdAt || 0));
            });

            const container = document.createElement('div');
            container.className = 'orion-hof-wrap';

            if (spotlightQuote) {
                const spotlightEl = document.createElement('div');
                spotlightEl.className = 'orion-hof-spotlight';
                const monthLabel = nowDate.toLocaleString('en-US', { month: 'long' });
                const spUpvoted = Boolean(myUid && spotlightQuote.upvotes?.[myUid]);
                const spAvatar = spotlightQuote.authorAvatar ? window.toDisplayableDriveImageUrl(spotlightQuote.authorAvatar) : '';
                spotlightEl.innerHTML = `
                    <div class="orion-hof-spotlight-badge">✨ Quote of the Month (${escapeHTML(monthLabel)})</div>
                    <div class="orion-hof-quote-text">“${escapeHTML(spotlightQuote.quoteText || '')}”</div>
                    <div class="orion-hof-spotlight-footer">
                        <div class="orion-hof-author-row">
                            ${spAvatar ? `<img class="orion-hof-author-avatar" src="${escapeHTML(spAvatar)}" referrerpolicy="no-referrer" onerror="this.style.display='none'">` : ''}
                            <span class="orion-hof-author-name">— ${escapeHTML(spotlightQuote.authorName || 'Unknown')}</span>
                        </div>
                        <button type="button" class="orion-hof-upvote-btn${spUpvoted ? ' is-upvoted' : ''}" data-qid="${escapeHTML(spotlightQuote.id)}">⭐ ${Number(spotlightQuote.upvoteCount || 0)}</button>
                    </div>
                `;
                spotlightEl.querySelector('.orion-hof-upvote-btn')?.addEventListener('click', (e) => {
                    e.stopPropagation();
                    toggleQuoteHallOfFameUpvote(chatId, spotlightQuote.id, spotlightQuote);
                });
                container.appendChild(spotlightEl);
            }

            const sortBar = document.createElement('div');
            sortBar.className = 'orion-hof-sort-bar';
            sortBar.innerHTML = `
                <span class="orion-hof-count">${sortedQuotes.length} Quote${sortedQuotes.length === 1 ? '' : 's'}</span>
                <div class="orion-hof-sort-pills">
                    <button type="button" class="orion-hof-sort-pill${mediaDrawerState.quoteSort === 'top' ? ' active' : ''}" data-sort="top">Top Voted</button>
                    <button type="button" class="orion-hof-sort-pill${mediaDrawerState.quoteSort === 'newest' ? ' active' : ''}" data-sort="newest">Newest</button>
                </div>
            `;
            sortBar.querySelectorAll('.orion-hof-sort-pill').forEach((btn) => {
                btn.onclick = () => {
                    const nextSort = btn.dataset.sort || 'top';
                    if (mediaDrawerState.quoteSort !== nextSort) {
                        mediaDrawerState.quoteSort = nextSort;
                        renderMediaDrawerContent();
                    }
                };
            });
            container.appendChild(sortBar);

            const listEl = document.createElement('div');
            listEl.className = 'orion-hof-list';

            sortedQuotes.forEach((item) => {
                const card = document.createElement('div');
                card.className = 'orion-hof-card';
                const isUpvoted = Boolean(myUid && item.upvotes?.[myUid]);
                const upCount = Number(item.upvoteCount || (item.upvotes ? Object.keys(item.upvotes).length : 0));
                const avatar = item.authorAvatar ? window.toDisplayableDriveImageUrl(item.authorAvatar) : '';
                const canRemove = canCurrentUserManageHofQuote(item, chatId);
                const dateStr = item.createdAt ? formatShortDateTime(item.createdAt) : '';

                const imgUrl = item.imageUrl ? window.toDisplayableDriveImageUrl(item.imageUrl) : '';
                const imgBlock = imgUrl
                    ? `<img class="orion-hof-quote-img" src="${escapeHTML(imgUrl)}" loading="lazy" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this, '${escapeHTML(item.imageUrl)}')">`
                    : '';

                card.innerHTML = `
                    ${imgBlock}
                    ${item.quoteText ? `<div class="orion-hof-quote-text">“${escapeHTML(item.quoteText)}”</div>` : ''}
                    <div class="orion-hof-card-meta">
                        <div class="orion-hof-author-row">
                            ${avatar ? `<img class="orion-hof-author-avatar" src="${escapeHTML(avatar)}" referrerpolicy="no-referrer" onerror="this.style.display='none'">` : ''}
                            <div class="orion-hof-author-meta">
                                <span class="orion-hof-author-name">— ${escapeHTML(item.authorName || 'Unknown')}</span>
                                ${dateStr ? `<span class="orion-hof-date">${escapeHTML(dateStr)}</span>` : ''}
                            </div>
                        </div>
                    </div>
                    <div class="orion-hof-card-actions">
                        <button type="button" class="orion-hof-upvote-btn${isUpvoted ? ' is-upvoted' : ''}">⭐ ${upCount}</button>
                        <button type="button" class="orion-hof-act-btn orion-hof-jump-btn">Jump</button>
                        <button type="button" class="orion-hof-act-btn orion-hof-fwd-btn">Forward</button>
                        ${canRemove ? '<button type="button" class="orion-hof-act-btn is-danger orion-hof-remove-btn">Remove</button>' : ''}
                    </div>
                `;

                card.querySelector('.orion-hof-quote-img')?.addEventListener('click', () => {
                    if (typeof window.openOrionImageLightbox === 'function') {
                        window.openOrionImageLightbox({
                            items: [{
                                url: window.toDisplayableDriveImageUrl(item.imageUrl),
                                rawUrl: item.imageUrl,
                                senderName: item.authorName || 'Quote',
                                senderAvatar: avatar || '',
                                timestamp: item.createdAt || item.timestamp || 0
                            }],
                            startIndex: 0
                        });
                    } else if (typeof window.openImageLightbox === 'function') {
                        window.openImageLightbox(item.imageUrl, item.authorName || 'Quote');
                    }
                });
                card.querySelector('.orion-hof-upvote-btn')?.addEventListener('click', (e) => {
                    e.stopPropagation();
                    toggleQuoteHallOfFameUpvote(chatId, item.id, item);
                });
                card.querySelector('.orion-hof-jump-btn')?.addEventListener('click', async () => {
                    if (window.innerWidth <= 900) window.closeChatMediaDrawer();
                    if (window._activeChatJumpHelper && window._activeChatJumpHelper.chatId === orionState.currentChatId) {
                        const jumped = await window._activeChatJumpHelper.ensureAndJump(item.messageKey || item.id);
                        if (!jumped) showNotification('Original quote message is no longer available.', 'info');
                    }
                });
                card.querySelector('.orion-hof-fwd-btn')?.addEventListener('click', () => {
                    if (typeof window.openOrionForwardModal === 'function') {
                        window.openOrionForwardModal({
                            text: `/quote ${item.quoteText || ''}${item.authorName ? ` | ${item.authorName}` : ''}`,
                            quoteText: item.quoteText || '',
                            quoteAuthorName: item.authorName || '',
                            quoteAuthorHandle: item.authorHandle || '',
                            quoteAuthorAvatar: item.authorAvatar || '',
                            ...(item.imageUrl ? { imageUrl: item.imageUrl } : {})
                        });
                    }
                });
                card.querySelector('.orion-hof-remove-btn')?.addEventListener('click', () => {
                    removeQuoteFromHallOfFame(chatId, item.id);
                });

                listEl.appendChild(card);
            });

            container.appendChild(listEl);
            mediaBody.innerHTML = '';
            mediaBody.appendChild(container);
            return;
        }

        // Links tab
        const wrap = document.createElement('div');
        wrap.className = 'chat-media-list';
        list.forEach((item) => {
            const row = document.createElement('div');
            row.className = 'chat-media-list-row';
            const metaParts = [item.senderName, formatShortDateTime(item.timestamp)].filter(Boolean);
            row.innerHTML = `
                <div class="chat-media-row-icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path></svg>
                </div>
                <div class="chat-media-row-info">
                    <a class="chat-media-link-anchor" href="${escapeHTML(item.url)}" target="_blank" rel="noopener noreferrer">${escapeHTML(item.url)}</a>
                    <div class="chat-media-row-sub">${escapeHTML(metaParts.join(' · '))}</div>
                </div>
                <button type="button" class="chat-media-row-action">Jump</button>
            `;
            const jumpBtn = row.querySelector('.chat-media-row-action');
            if (jumpBtn) {
                jumpBtn.onclick = async () => {
                    if (window.innerWidth <= 900) window.closeChatMediaDrawer();
                    if (window._activeChatJumpHelper && window._activeChatJumpHelper.chatId === orionState.currentChatId) {
                        const jumped = await window._activeChatJumpHelper.ensureAndJump(item.msgId);
                        if (!jumped) showNotification('Could not jump to that message', 'info');
                    }
                };
            }
            wrap.appendChild(row);
        });
        mediaBody.innerHTML = '';
        mediaBody.appendChild(wrap);
    }

    async function loadMediaDrawerForChat(chatId) {
        if (!chatId) return;
        const nonce = ++mediaDrawerState.fetchNonce;
        mediaDrawerState.chatId = chatId;
        mediaDrawerState.loading = true;
        if (mediaSubtitle) {
            const titleText = document.getElementById('chat-title-text')?.textContent || 'Current chat';
            mediaSubtitle.textContent = titleText;
        }
        renderMediaDrawerContent();

        try {
            const [items, hofSnap] = await Promise.all([
                fetchFullChatMessagesForTools(chatId, true),
                (!isSavedMessagesChatId(chatId) && chatId !== BUG_REPORTS_CHANNEL_ID)
                    ? get(ref(db, `quoteHallOfFame/${chatId}`)).catch(() => null)
                    : Promise.resolve(null)
            ]);
            if (nonce !== mediaDrawerState.fetchNonce || !mediaDrawerState.isOpen || orionState.currentChatId !== chatId) return;
            const extracted = extractChatGalleryItems(items);
            const hofObj = hofSnap?.val() || {};
            const quotesMap = new Map();

            // 1. Seed with existing Hall of Fame records
            Object.entries(hofObj).forEach(([id, v]) => {
                if (!v || typeof v !== 'object' || (!v.quoteText && !v.imageUrl)) return;
                quotesMap.set(id, {
                    ...v,
                    id,
                    messageKey: v.messageKey || id,
                    upvoteCount: Number(v.upvoteCount ?? (v.upvotes ? Object.keys(v.upvotes).length : 0)),
                    isHofIndexed: true
                });
            });

            // 2. Merge historical /quote messages from chat history (deduplicated by messageKey)
            for (const { id, data } of items) {
                if (!id || !data) continue;
                const isHistoricalQuote = Boolean(
                    data.quoteText ||
                    data.type === 'quote' ||
                    (typeof data.text === 'string' && (() => {
                        const p = parseQuoteCommand(data.text);
                        return Boolean(p && !p.invalidEmpty && p.text);
                    })())
                );
                if (!isHistoricalQuote) continue;
                if (quotesMap.has(id)) {
                    const existing = quotesMap.get(id);
                    if (!existing.imageUrl && data.imageUrl) existing.imageUrl = String(data.imageUrl);
                    continue;
                }
                const rec = buildHofQuoteRecord(chatId, id, data);
                if (rec) {
                    quotesMap.set(id, {
                        ...rec,
                        id,
                        isHofIndexed: false
                    });
                }
            }

            const quotesList = Array.from(quotesMap.values());
            mediaDrawerState.collected = { ...extracted, quotes: quotesList };
            mediaDrawerState.loading = false;
            renderMediaDrawerContent();
        } catch (err) {
            console.error('[MediaDrawer] Load error:', err);
            mediaDrawerState.loading = false;
            mediaDrawerState.collected = { media: [], files: [], links: [], quotes: [] };
            renderMediaDrawerContent();
        }
    }

    window.openChatMediaDrawer = function(tab = 'media') {
        if (!orionState.currentChatId || !mediaDrawer) return;
        mediaDrawerState.isOpen = true;
        mediaDrawerState.activeTab = ['media', 'files', 'links', 'quotes'].includes(tab) ? tab : 'media';
        mediaDrawer.style.display = 'flex';
        if (mediaBackdrop) mediaBackdrop.style.display = 'block';
        requestAnimationFrame(() => {
            mediaDrawer.classList.add('open');
            if (mediaBackdrop) mediaBackdrop.classList.add('open');
        });
        if (mediaBtn) mediaBtn.classList.add('active');
        loadMediaDrawerForChat(orionState.currentChatId);
    };

    window.closeChatMediaDrawer = function() {
        mediaDrawerState.isOpen = false;
        mediaDrawerState.fetchNonce++;
        if (mediaBtn) mediaBtn.classList.remove('active');
        if (mediaDrawer) {
            mediaDrawer.classList.remove('open');
            setTimeout(() => {
                if (!mediaDrawerState.isOpen) mediaDrawer.style.display = 'none';
            }, 220);
        }
        if (mediaBackdrop) {
            mediaBackdrop.classList.remove('open');
            setTimeout(() => {
                if (!mediaDrawerState.isOpen) mediaBackdrop.style.display = 'none';
            }, 220);
        }
    };

    window.onActiveChatChangedForMediaDrawer = function(chatId) {
        if (!mediaDrawerState.isOpen) return;
        if (!chatId) {
            window.closeChatMediaDrawer();
        } else {
            loadMediaDrawerForChat(chatId);
        }
    };

    if (mediaBtn) {
        mediaBtn.addEventListener('click', () => {
            if (mediaDrawerState.isOpen) window.closeChatMediaDrawer();
            else window.openChatMediaDrawer('media');
        });
    }
    if (mediaCloseBtn) mediaCloseBtn.addEventListener('click', () => window.closeChatMediaDrawer());
    if (mediaBackdrop) mediaBackdrop.addEventListener('click', () => window.closeChatMediaDrawer());
    mediaTabBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
            mediaDrawerState.activeTab = btn.dataset.mediaTab || 'media';
            renderMediaDrawerContent();
        });
    });
})();

/* ---------------- 5. PER-CHAT DRAFTS MANAGER ---------------- */
const CHAT_DRAFTS_STORAGE_KEY = 'orion_chat_drafts';
const draftSaveTimers = new Map();

function readChatDraftsMap() {
    try {
        const raw = localStorage.getItem(CHAT_DRAFTS_STORAGE_KEY);
        if (!raw) return {};
        const parsed = JSON.parse(raw);
        return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
    } catch (_) {
        return {};
    }
}

function writeChatDraftsMap(map) {
    try {
        const keys = map ? Object.keys(map) : [];
        if (keys.length === 0) {
            localStorage.removeItem(CHAT_DRAFTS_STORAGE_KEY);
        } else {
            localStorage.setItem(CHAT_DRAFTS_STORAGE_KEY, JSON.stringify(map));
        }
    } catch (err) {
        console.warn('[Drafts] Failed to persist drafts:', err);
    }
}

export function refreshSidebarChatPreview(chatId) {
    if (!chatId) return;
    const updater = chatLinkUiUpdaters.get(chatId);
    if (typeof updater === 'function') {
        const stored = allChatsStore.get(chatId);
        updater(Boolean(stored?.isUnread), Number(stored?.mentionCount || 0));
    }
}

export function getChatDraft(chatId) {
    if (!chatId) return '';
    const map = readChatDraftsMap();
    const val = map[chatId];
    return typeof val === 'string' ? val : '';
}

export function setChatDraftImmediate(chatId, text) {
    if (!chatId) return;
    const existingTimer = draftSaveTimers.get(chatId);
    if (existingTimer) {
        clearTimeout(existingTimer);
        draftSaveTimers.delete(chatId);
    }
    const str = typeof text === 'string' ? text : String(text || '');
    const map = readChatDraftsMap();
    const prev = typeof map[chatId] === 'string' ? map[chatId] : '';
    if (!str.trim()) {
        if (Object.prototype.hasOwnProperty.call(map, chatId)) {
            delete map[chatId];
            writeChatDraftsMap(map);
            refreshSidebarChatPreview(chatId);
        }
        return;
    }
    if (prev !== str) {
        map[chatId] = str;
        writeChatDraftsMap(map);
        refreshSidebarChatPreview(chatId);
    }
}

export function clearChatDraft(chatId) {
    setChatDraftImmediate(chatId, '');
}

export function scheduleChatDraftSave(chatId, text) {
    if (!chatId) return;
    const existingTimer = draftSaveTimers.get(chatId);
    if (existingTimer) {
        clearTimeout(existingTimer);
        draftSaveTimers.delete(chatId);
    }
    const str = typeof text === 'string' ? text : String(text || '');
    if (!str.trim()) {
        setChatDraftImmediate(chatId, '');
        return;
    }
    const timer = setTimeout(() => {
        draftSaveTimers.delete(chatId);
        setChatDraftImmediate(chatId, str);
    }, 150);
    draftSaveTimers.set(chatId, timer);
}

export function flushAllPendingChatDrafts() {
    const activeId = orionState.currentChatId;
    if (!activeId) return;
    const input = document.getElementById('message-input');
    if (input && !input.disabled && !orionState.currentEditingMessage) {
        setChatDraftImmediate(activeId, input.value);
    }
}

window.getChatDraft = getChatDraft;
window.setChatDraftImmediate = setChatDraftImmediate;
window.clearChatDraft = clearChatDraft;
window.scheduleChatDraftSave = scheduleChatDraftSave;
window.flushAllPendingChatDrafts = flushAllPendingChatDrafts;
window.refreshSidebarChatPreview = refreshSidebarChatPreview;

window.addEventListener('pagehide', flushAllPendingChatDrafts);
window.addEventListener('beforeunload', flushAllPendingChatDrafts);

/* ---------------- 6. TEXT-SELECTION FORMATTING TOOLBAR ---------------- */
(function initSelectionFormattingToolbar() {
    const FORMAT_SPECS = {
        bold: { delim: '**', label: 'Bold (Ctrl+B)' },
        italic: { delim: '*', label: 'Italic (Ctrl+I)' },
        underline: { delim: '__', label: 'Underline (Ctrl+U)' },
        spoiler: { delim: '||', label: 'Spoiler' },
        code: { delim: '`', label: 'Inline Code' }
    };

    let toolbarEl = null;
    let isContextAnchored = false;
    let contextAnchorPos = null;
    let selectionSyncTimer = null;

    function getComposerInput() {
        return document.getElementById('message-input');
    }

    function ensureToolbar() {
        if (toolbarEl && toolbarEl.isConnected) return toolbarEl;
        toolbarEl = document.createElement('div');
        toolbarEl.id = 'orion-format-toolbar';
        toolbarEl.className = 'orion-format-toolbar';
        toolbarEl.setAttribute('role', 'toolbar');
        toolbarEl.setAttribute('aria-label', 'Text formatting');
        toolbarEl.style.display = 'none';

        const eyeOffSvg = typeof window.getOrionSvg === 'function'
            ? window.getOrionSvg('eyeOff', 14)
            : '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';

        toolbarEl.innerHTML = `
            <button type="button" class="orion-fmt-btn" data-format="bold" title="Bold (Ctrl+B)" aria-label="Bold"><strong>B</strong></button>
            <button type="button" class="orion-fmt-btn" data-format="italic" title="Italic (Ctrl+I)" aria-label="Italic"><em>I</em></button>
            <button type="button" class="orion-fmt-btn" data-format="underline" title="Underline (Ctrl+U)" aria-label="Underline"><u>U</u></button>
            <button type="button" class="orion-fmt-btn" data-format="spoiler" title="Spoiler" aria-label="Spoiler"><span class="orion-ui-icon">${eyeOffSvg}</span></button>
            <button type="button" class="orion-fmt-btn" data-format="code" title="Inline Code" aria-label="Inline Code"><code>&lt;/&gt;</code></button>
        `;

        toolbarEl.addEventListener('mousedown', (e) => {
            // Prevent stealing focus or collapsing selection in #message-input
            e.preventDefault();
            e.stopPropagation();
        });

        toolbarEl.addEventListener('click', (e) => {
            const btn = e.target.closest('.orion-fmt-btn[data-format]');
            if (!btn) return;
            e.preventDefault();
            e.stopPropagation();
            applyComposerFormat(btn.dataset.format);
        });

        document.body.appendChild(toolbarEl);
        return toolbarEl;
    }

    function isWrappedByDelimiter(val, start, end, delim) {
        const len = delim.length;
        const selected = val.slice(start, end);

        const checkEnds = (str) => {
            if (str.length < len * 2) return false;
            if (!str.startsWith(delim) || !str.endsWith(delim)) return false;
            if (delim === '*') {
                const startsDouble = str.startsWith('**') && !str.startsWith('***');
                const endsDouble = str.endsWith('**') && !str.endsWith('***');
                if (startsDouble && endsDouble) return false;
            }
            return true;
        };

        if (checkEnds(selected)) {
            return 'inside';
        }

        if (start >= len && val.length - end >= len) {
            const before = val.slice(start - len, start);
            const after = val.slice(end, end + len);
            if (before === delim && after === delim) {
                if (delim === '*') {
                    const prevTwo = start >= 2 ? val.slice(start - 2, start) : '';
                    const nextTwo = val.length - end >= 2 ? val.slice(end, end + 2) : '';
                    const prevThree = start >= 3 ? val.slice(start - 3, start) : '';
                    const nextThree = val.length - end >= 3 ? val.slice(end, end + 3) : '';
                    if ((prevTwo === '**' && prevThree !== '***') || (nextTwo === '**' && nextThree !== '***')) {
                        return null;
                    }
                }
                return 'outside';
            }
        }
        return null;
    }

    function applyComposerFormat(formatKey) {
        const spec = FORMAT_SPECS[formatKey];
        const input = getComposerInput();
        if (!spec || !input || input.disabled) return;

        const delim = spec.delim;
        const len = delim.length;
        const val = input.value || '';
        const start = typeof input.selectionStart === 'number' ? input.selectionStart : val.length;
        const end = typeof input.selectionEnd === 'number' ? input.selectionEnd : val.length;

        let nextVal = val;
        let nextStart = start;
        let nextEnd = end;

        if (start === end) {
            // Collapsed caret (e.g., Ctrl+B/I/U): insert delimiter pair and place caret between them
            nextVal = val.slice(0, start) + delim + delim + val.slice(end);
            nextStart = start + len;
            nextEnd = start + len;
        } else {
            const mode = isWrappedByDelimiter(val, start, end, delim);
            if (mode === 'inside') {
                const inner = val.slice(start + len, end - len);
                nextVal = val.slice(0, start) + inner + val.slice(end);
                nextStart = start;
                nextEnd = start + inner.length;
            } else if (mode === 'outside') {
                nextVal = val.slice(0, start - len) + val.slice(start, end) + val.slice(end + len);
                nextStart = start - len;
                nextEnd = end - len;
            } else {
                const selected = val.slice(start, end);
                const leadMatch = selected.match(/^\s*/);
                const trailMatch = selected.match(/\s*$/);
                const lead = leadMatch ? leadMatch[0] : '';
                const trail = trailMatch ? trailMatch[0] : '';
                const core = selected.slice(lead.length, selected.length - trail.length);
                if (!core) {
                    nextVal = val.slice(0, start) + delim + selected + delim + val.slice(end);
                    nextStart = start + len;
                    nextEnd = end + len;
                } else {
                    nextVal = val.slice(0, start) + lead + delim + core + delim + trail + val.slice(end);
                    nextStart = start + lead.length + len;
                    nextEnd = nextStart + core.length;
                }
            }
        }

        input.value = nextVal;
        try {
            input.focus({ preventScroll: true });
        } catch (_) {
            input.focus();
        }
        try {
            input.setSelectionRange(nextStart, nextEnd);
        } catch (_) {}

        input.dispatchEvent(new Event('input', { bubbles: true }));
        if (nextStart === nextEnd) {
            hideFormattingToolbar();
        } else {
            updateFormattingToolbar();
        }
    }

    function updateToolbarActiveStates(val, start, end) {
        if (!toolbarEl) return;
        toolbarEl.querySelectorAll('.orion-fmt-btn[data-format]').forEach((btn) => {
            const spec = FORMAT_SPECS[btn.dataset.format];
            const active = Boolean(spec && start !== end && isWrappedByDelimiter(val, start, end, spec.delim));
            btn.classList.toggle('is-active', active);
            btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
    }

    function positionToolbar() {
        const tb = ensureToolbar();
        const input = getComposerInput();
        if (!input || !tb) return;

        const rect = tb.getBoundingClientRect();
        const tbWidth = rect.width || 210;
        const tbHeight = rect.height || 38;
        const margin = 8;

        if (isContextAnchored && contextAnchorPos) {
            const left = Math.max(margin, Math.min(contextAnchorPos.x - tbWidth / 2, window.innerWidth - tbWidth - margin));
            let top = contextAnchorPos.y - tbHeight - 10;
            if (top < margin) {
                top = Math.min(window.innerHeight - tbHeight - margin, contextAnchorPos.y + 14);
            }
            tb.style.left = `${Math.round(left)}px`;
            tb.style.top = `${Math.round(top)}px`;
            return;
        }

        const anchorEl = document.getElementById('message-input-wrapper') || input;
        const anchorRect = anchorEl.getBoundingClientRect();
        const xmasGap = document.body.classList.contains('theme-christmas') ? 16 : 8;
        const top = Math.max(margin, anchorRect.top - tbHeight - xmasGap);
        const centerLeft = anchorRect.left + Math.min(anchorRect.width / 2, 160) - tbWidth / 2;
        const left = Math.max(margin, Math.min(centerLeft, window.innerWidth - tbWidth - margin));

        tb.style.left = `${Math.round(left)}px`;
        tb.style.top = `${Math.round(top)}px`;
    }

    function hideFormattingToolbar() {
        isContextAnchored = false;
        contextAnchorPos = null;
        if (!toolbarEl) return;
        toolbarEl.classList.remove('is-open');
        toolbarEl.style.display = 'none';
    }

    function updateFormattingToolbar() {
        const input = getComposerInput();
        if (!input || input.disabled || !orionState.currentChatId) {
            hideFormattingToolbar();
            return;
        }
        const activeEl = document.activeElement;
        if (activeEl !== input && (!toolbarEl || !toolbarEl.contains(activeEl))) {
            hideFormattingToolbar();
            return;
        }
        const start = typeof input.selectionStart === 'number' ? input.selectionStart : 0;
        const end = typeof input.selectionEnd === 'number' ? input.selectionEnd : 0;
        if (start === end || !input.value.slice(start, end).length) {
            hideFormattingToolbar();
            return;
        }

        const tb = ensureToolbar();
        updateToolbarActiveStates(input.value, start, end);
        tb.style.display = 'inline-flex';
        positionToolbar();
        requestAnimationFrame(() => {
            if (tb.style.display !== 'none') {
                positionToolbar();
                tb.classList.add('is-open');
            }
        });
    }

    function scheduleSelectionToolbarSync() {
        if (selectionSyncTimer) clearTimeout(selectionSyncTimer);
        selectionSyncTimer = setTimeout(() => {
            selectionSyncTimer = null;
            updateFormattingToolbar();
        }, 16);
    }

    const input = getComposerInput();
    if (input) {
        input.addEventListener('mouseup', () => {
            isContextAnchored = false;
            scheduleSelectionToolbarSync();
        });
        input.addEventListener('keyup', (e) => {
            if (e.key === 'Escape') {
                hideFormattingToolbar();
                return;
            }
            if (['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Shift', 'Control', 'Alt', 'Meta', 'Enter', 'Tab'].includes(e.key)) {
                return;
            }
            isContextAnchored = false;
            scheduleSelectionToolbarSync();
        });
        input.addEventListener('touchend', () => {
            isContextAnchored = false;
            setTimeout(scheduleSelectionToolbarSync, 40);
        }, { passive: true });
        input.addEventListener('input', () => {
            scheduleSelectionToolbarSync();
        });
        input.addEventListener('blur', () => {
            setTimeout(() => {
                const active = document.activeElement;
                if (active !== input && (!toolbarEl || !toolbarEl.contains(active))) {
                    hideFormattingToolbar();
                }
            }, 80);
        });
        input.addEventListener('contextmenu', (e) => {
            if (e.shiftKey || input.disabled) return;
            const start = typeof input.selectionStart === 'number' ? input.selectionStart : 0;
            const end = typeof input.selectionEnd === 'number' ? input.selectionEnd : 0;
            if (start === end) return; // Allow native context menu when nothing is highlighted
            e.preventDefault();
            e.stopPropagation();
            isContextAnchored = true;
            contextAnchorPos = { x: e.clientX, y: e.clientY };
            updateFormattingToolbar();
        });
        input.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && toolbarEl && toolbarEl.style.display !== 'none') {
                hideFormattingToolbar();
                return;
            }
            if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
                const k = String(e.key || '').toLowerCase();
                if (k === 'b') {
                    e.preventDefault();
                    applyComposerFormat('bold');
                } else if (k === 'i') {
                    e.preventDefault();
                    applyComposerFormat('italic');
                } else if (k === 'u') {
                    e.preventDefault();
                    applyComposerFormat('underline');
                }
            }
        });
    }

    document.addEventListener('selectionchange', () => {
        const comp = getComposerInput();
        if (!comp || document.activeElement !== comp) return;
        scheduleSelectionToolbarSync();
    });

    document.addEventListener('mousedown', (e) => {
        if (!toolbarEl || toolbarEl.style.display === 'none') return;
        if (e.target.closest('#orion-format-toolbar') || e.target.closest('#message-input')) return;
        hideFormattingToolbar();
    });

    window.addEventListener('resize', () => {
        if (toolbarEl && toolbarEl.style.display !== 'none') {
            positionToolbar();
        }
    });
    if (window.visualViewport) {
        window.visualViewport.addEventListener('resize', () => {
            if (toolbarEl && toolbarEl.style.display !== 'none') {
                positionToolbar();
            }
        });
    }

    window.hideComposerFormattingToolbar = hideFormattingToolbar;
})();

/* ---------------- 7. RICH LINK PREVIEWS (CLOUDFLARE WORKER) ---------------- */
(function initOrionLinkPreviews() {
    const CACHE_KEY = 'orion_link_preview_cache';
    const CACHE_TTL_MS = 12 * 60 * 60 * 1000;
    const MAX_STORED_ENTRIES = 60;
    const memoryCache = new Map();
    const inflightRequests = new Map();

    function readSessionCache() {
        try {
            const raw = sessionStorage.getItem(CACHE_KEY);
            if (!raw) return {};
            const parsed = JSON.parse(raw);
            return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
        } catch (_) {
            return {};
        }
    }

    function writeSessionCacheEntry(url, data) {
        try {
            const map = readSessionCache();
            map[url] = { cachedAt: Date.now(), data };
            const entries = Object.entries(map);
            if (entries.length > MAX_STORED_ENTRIES) {
                entries.sort((a, b) => Number(a[1]?.cachedAt || 0) - Number(b[1]?.cachedAt || 0));
                const trimmed = entries.slice(entries.length - MAX_STORED_ENTRIES);
                sessionStorage.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries(trimmed)));
            } else {
                sessionStorage.setItem(CACHE_KEY, JSON.stringify(map));
            }
        } catch (_) {}
    }

    function getCachedPreview(url) {
        const now = Date.now();
        const mem = memoryCache.get(url);
        if (mem && (now - mem.cachedAt) < CACHE_TTL_MS) {
            return mem.data;
        }
        const sess = readSessionCache();
        const hit = sess[url];
        if (hit && hit.data && (now - Number(hit.cachedAt || 0)) < CACHE_TTL_MS) {
            memoryCache.set(url, hit);
            return hit.data;
        }
        return undefined;
    }

    function isSkippablePreviewUrl(rawUrl) {
        if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) return true;
        if (/(?:youtu\.be\/|youtube\.com\/(?:embed\/|v\/|shorts\/|watch\?v=|watch\?.+&v=))([\w-]{11})/i.test(rawUrl)) {
            return true;
        }
        return /drive\.google\.com|docs\.google\.com|googleusercontent\.com|orion-fcm-worker\.gaim\.workers\.dev/i.test(rawUrl);
    }

    async function fetchOrionLinkPreview(rawUrl) {
        if (isSkippablePreviewUrl(rawUrl) || !auth?.currentUser) return null;
        const cached = getCachedPreview(rawUrl);
        if (cached !== undefined) return cached;

        if (inflightRequests.has(rawUrl)) {
            return inflightRequests.get(rawUrl);
        }

        const promise = (async () => {
            try {
                const endpoint = `${CLOUDFLARE_FCM_WORKER_URL}/api/link-preview?url=${encodeURIComponent(rawUrl)}`;
                const res = await fetchWorkerWithAuth(endpoint, { method: 'GET' });
                if (!res.ok) {
                    memoryCache.set(rawUrl, { cachedAt: Date.now(), data: null });
                    return null;
                }
                const data = await res.json();
                const hasMeta = Boolean(data && (data.title || data.description || data.image));
                const normalized = hasMeta
                    ? {
                        url: /^https?:\/\//i.test(String(data.url || '')) ? String(data.url) : rawUrl,
                        title: String(data.title || '').trim(),
                        description: String(data.description || '').trim(),
                        image: /^https?:\/\//i.test(String(data.image || '')) ? String(data.image) : '',
                        siteName: String(data.siteName || '').trim()
                    }
                    : null;
                memoryCache.set(rawUrl, { cachedAt: Date.now(), data: normalized });
                if (normalized) writeSessionCacheEntry(rawUrl, normalized);
                return normalized;
            } catch (_) {
                return null;
            } finally {
                inflightRequests.delete(rawUrl);
            }
        })();

        inflightRequests.set(rawUrl, promise);
        return promise;
    }

    function buildLinkPreviewCardElement(meta, fallbackUrl) {
        const targetHref = /^https?:\/\//i.test(String(meta?.url || '')) ? meta.url : fallbackUrl;
        const card = document.createElement('a');
        card.className = 'orion-link-preview orion-embed-card is-link';
        card.href = targetHref;
        card.target = '_blank';
        card.rel = 'noopener noreferrer';
        card.dataset.previewUrl = fallbackUrl;
        card.onclick = (e) => e.stopPropagation();

        let fallbackHost = '';
        try {
            fallbackHost = new URL(targetHref).hostname.replace(/^www\./i, '');
        } catch (_) {}

        const siteLabel = escapeHTML(meta.siteName || fallbackHost);
        const titleHtml = meta.title ? `<div class="orion-link-preview-title">${escapeHTML(meta.title)}</div>` : '';
        const descHtml = meta.description ? `<div class="orion-link-preview-desc">${escapeHTML(meta.description)}</div>` : '';

        const bodyDiv = document.createElement('div');
        bodyDiv.className = 'orion-link-preview-body';
        bodyDiv.innerHTML = `
            ${siteLabel ? `<div class="orion-link-preview-site">${siteLabel}</div>` : ''}
            ${titleHtml}
            ${descHtml}
        `;
        card.appendChild(bodyDiv);

        if (meta.image) {
            const thumbWrap = document.createElement('div');
            thumbWrap.className = 'orion-link-preview-thumb-wrap';
            const img = document.createElement('img');
            img.className = 'orion-link-preview-thumb';
            const syncImg = window.Orion?.mediaCache?.image?.getSync?.(meta.image);
            img.src = syncImg || meta.image;
            if (!syncImg && window.Orion?.mediaCache?.image?.getOrFetch && /^https?:/i.test(meta.image)) {
                window.Orion.mediaCache.image.getOrFetch(meta.image).then((bUrl) => {
                    if (bUrl && img.isConnected) img.src = bUrl;
                }).catch(() => {});
            }
            img.alt = meta.title ? `${meta.title} preview` : 'Link preview image';
            img.loading = 'lazy';
            img.decoding = 'async';
            img.referrerPolicy = 'no-referrer';
            img.setAttribute('referrerpolicy', 'no-referrer');
            img.onerror = () => {
                thumbWrap.remove();
            };
            thumbWrap.appendChild(img);
            card.appendChild(thumbWrap);
        }

        return card;
    }

    window.attachLinkPreviewCards = function(msgContent, previewUrls) {
        if (!msgContent || !Array.isArray(previewUrls) || previewUrls.length === 0) return;
        msgContent.querySelectorAll('.orion-link-preview').forEach((n) => n.remove());

        const targets = previewUrls.filter((u) => !isSkippablePreviewUrl(u)).slice(0, 2);
        if (targets.length === 0) return;

        const mountCard = (rawUrl, meta) => {
            if (!meta || !msgContent.isConnected) return;
            if (!meta.title && !meta.description && !meta.image && !meta.thumbnailUrl) return;
            const normMeta = meta.image ? meta : { ...meta, image: meta.thumbnailUrl || '' };
            const already = Array.from(msgContent.querySelectorAll('.orion-link-preview'))
                .some((el) => el.dataset.previewUrl === rawUrl);
            if (already) return;
            const card = buildLinkPreviewCardElement(normMeta, rawUrl);
            const reactionsOrBefore = msgContent.querySelector('.yt-embed-wrapper, .yt-facade-card, .tt-embed-wrapper, .ig-embed-wrapper, .join-card-embed');
            msgContent.insertBefore(card, reactionsOrBefore || null);
            const parentWrap = msgContent.closest('.msg-wrapper');
            if (parentWrap) parentWrap.classList.add('has-media');
            const feed = document.getElementById('messages-container');
            if (feed && window.isOrionInitialPinActive?.()) {
                feed.scrollTop = feed.scrollHeight;
            }
        };

        targets.forEach((rawUrl) => {
            // Instant 0ms synchronous cache hit from RAM/IndexedDB linkPreviews store
            const cached = window.Orion?.store?.getLinkPreview?.(rawUrl);
            if (cached && (cached.title || cached.description || cached.thumbnailUrl)) {
                mountCard(rawUrl, cached);
                return;
            }
            fetchOrionLinkPreview(rawUrl).then((meta) => {
                if (!meta) return;
                window.Orion?.store?.setLinkPreview?.(rawUrl, {
                    title: meta.title || '',
                    author: meta.author || '',
                    siteName: meta.siteName || '',
                    description: meta.description || '',
                    thumbnailUrl: meta.image || ''
                });
                mountCard(rawUrl, meta);
            }).catch(() => {});
        });
    };
})();

/* ---------------- 8. GRANULAR PER-CHAT NOTIFICATIONS ---------------- */
(function initChatNotificationPreferences() {
    let notifUnsub = null;
    let expirySweepTimer = null;
    let activeMenuChatId = null;

    const MENU_OPTIONS = [
        { key: 'all', label: 'All Messages', mode: 'all', durationMs: 0 },
        { key: 'mentions', label: 'Mentions Only (@)', mode: 'mentions', durationMs: 0 },
        { key: 'mute_1h', label: 'Mute for 1 Hour', mode: 'muted', durationMs: 60 * 60 * 1000 },
        { key: 'mute_8h', label: 'Mute for 8 Hours', mode: 'muted', durationMs: 8 * 60 * 60 * 1000 },
        { key: 'mute_forever', label: 'Mute Indefinitely', mode: 'muted', durationMs: 0 }
    ];

    function formatMuteRemaining(mutedUntil) {
        const diff = Number(mutedUntil || 0) - Date.now();
        if (diff <= 0) return '';
        const mins = Math.ceil(diff / 60000);
        if (mins < 60) return `${mins}m left`;
        const hrs = Math.floor(mins / 60);
        const remMins = mins % 60;
        return remMins > 0 ? `${hrs}h ${remMins}m left` : `${hrs}h left`;
    }

    function getEffectiveChatNotificationPref(chatId) {
        if (!chatId || !(orionState.chatNotificationPrefs instanceof Map)) {
            return { mode: 'all', mutedUntil: 0 };
        }
        const entry = orionState.chatNotificationPrefs.get(chatId);
        if (!entry || typeof entry !== 'object') {
            return { mode: 'all', mutedUntil: 0 };
        }
        const mode = String(entry.mode || 'all');
        const mutedUntil = Number(entry.mutedUntil || 0);
        if (mode === 'muted' && mutedUntil > 0 && Date.now() >= mutedUntil) {
            orionState.chatNotificationPrefs.delete(chatId);
            const uid = auth?.currentUser?.uid;
            if (uid) {
                remove(ref(db, `userSettings/${uid}/chatNotifications/${chatId}`)).catch(() => {});
            }
            setTimeout(() => {
                refreshSidebarChatPreview(chatId);
                if (orionState.currentChatId === chatId) syncChatHeaderNotifButton(chatId);
            }, 0);
            return { mode: 'all', mutedUntil: 0 };
        }
        return { mode, mutedUntil };
    }

    function isChatNotifEligible(chatId) {
        return Boolean(chatId && !isSavedMessagesChatId(chatId));
    }

    function syncChatHeaderNotifButton(chatId = orionState.currentChatId) {
        const groupBtn = document.getElementById('group-info-notif-btn');
        const eligible = isChatNotifEligible(chatId);
        const pref = eligible ? getEffectiveChatNotificationPref(chatId) : { mode: 'all', mutedUntil: 0 };

        if (groupBtn) {
            groupBtn.style.display = eligible ? 'flex' : 'none';
            const badgeEl = document.getElementById('group-info-notif-badge');
            if (badgeEl) {
                badgeEl.textContent = pref.mode === 'muted'
                    ? 'Muted'
                    : (pref.mode === 'mentions' ? 'Mentions' : 'All');
            }
            groupBtn.classList.toggle('is-muted', pref.mode === 'muted');
            groupBtn.classList.toggle('is-mentions', pref.mode === 'mentions');
        }
    }

    async function setChatNotificationPref(chatId, mode, durationMs = 0) {
        const uid = auth?.currentUser?.uid;
        if (!uid || !chatId || !isChatNotifEligible(chatId)) return;
        const targetRef = ref(db, `userSettings/${uid}/chatNotifications/${chatId}`);
        const globalMutedRef = ref(db, `users/${uid}/mutedChats/${chatId}`);

        try {
            if (mode === 'all') {
                orionState.chatNotificationPrefs.delete(chatId);
                await remove(targetRef);
                remove(globalMutedRef).catch(() => {});
                showNotification('Notifications: All Messages', 'info');
            } else {
                const mutedUntil = (mode === 'muted' && durationMs > 0) ? (Date.now() + durationMs) : 0;
                const payload = { mode, mutedUntil };
                orionState.chatNotificationPrefs.set(chatId, payload);
                await set(targetRef, payload);
                if (mode === 'muted') {
                    set(globalMutedRef, { muted: true, mutedUntil, updatedAt: Date.now() }).catch(() => {});
                } else {
                    remove(globalMutedRef).catch(() => {});
                }
                if (mode === 'mentions') {
                    showNotification('Notifications: Mentions Only (@)', 'info');
                } else if (mutedUntil > 0) {
                    const hrs = Math.round(durationMs / 3600000);
                    showNotification(`Chat muted for ${hrs} hour${hrs === 1 ? '' : 's'}`, 'info');
                } else {
                    showNotification('Chat muted indefinitely', 'info');
                }
            }
            refreshSidebarChatPreview(chatId);
            syncChatHeaderNotifButton(chatId);
        } catch (err) {
            console.error('[NotifPrefs] Failed saving preference:', err);
            showNotification('Failed to update notification setting', 'error');
        }
    }

    let menuEl = null;

    function closeChatNotifMenu() {
        activeMenuChatId = null;
        if (menuEl) {
            menuEl.classList.remove('is-open', 'orion-mobile-sheet');
            menuEl.style.display = 'none';
            menuEl.style.transform = '';
            menuEl.style.transition = '';
        }
        Orion.hideMobileSheetBackdrop?.('chat-notif-menu');
        const btn = document.getElementById('group-info-notif-btn');
        if (btn) btn.setAttribute('aria-expanded', 'false');
    }

    function openChatNotifMenu(chatId, anchorEl) {
        if (!chatId || !isChatNotifEligible(chatId)) return;
        if (menuEl && menuEl.style.display !== 'none' && activeMenuChatId === chatId) {
            closeChatNotifMenu();
            return;
        }
        Orion.closeAllMobileOverlays?.('chat-notif-menu');
        if (typeof Orion.fn?.dismissKeyboard === 'function') {
            Orion.fn.dismissKeyboard();
        }
        if (!menuEl) {
            menuEl = document.createElement('div');
            menuEl.id = 'chat-notif-menu';
            menuEl.className = 'chat-notif-menu';
            menuEl.setAttribute('role', 'menu');
            menuEl.style.display = 'none';
            document.body.appendChild(menuEl);
        }

        activeMenuChatId = chatId;
        const pref = getEffectiveChatNotificationPref(chatId);

        menuEl.innerHTML = '';
        const header = document.createElement('div');
        header.className = 'chat-notif-menu-header';
        header.textContent = pref.mode === 'muted' && pref.mutedUntil > 0
            ? `Muted (${formatMuteRemaining(pref.mutedUntil)})`
            : 'Chat Notifications';
        menuEl.appendChild(header);

        MENU_OPTIONS.forEach((opt) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'chat-notif-menu-item';
            btn.setAttribute('role', 'menuitem');
            const isSelected =
                (opt.key === 'all' && pref.mode === 'all') ||
                (opt.key === 'mentions' && pref.mode === 'mentions') ||
                (opt.key === 'mute_forever' && pref.mode === 'muted' && pref.mutedUntil === 0) ||
                (opt.key === 'mute_1h' && pref.mode === 'muted' && pref.mutedUntil > 0 && (pref.mutedUntil - Date.now()) <= 2 * 3600000) ||
                (opt.key === 'mute_8h' && pref.mode === 'muted' && pref.mutedUntil > 0 && (pref.mutedUntil - Date.now()) > 2 * 3600000);
            btn.classList.toggle('is-active', isSelected);
            btn.innerHTML = `
                <span>${escapeHTML(opt.label)}</span>
                ${isSelected ? '<span class="chat-notif-check" aria-hidden="true">✓</span>' : ''}
            `;
            btn.onclick = (e) => {
                e.stopPropagation();
                closeChatNotifMenu();
                setChatNotificationPref(chatId, opt.mode, opt.durationMs);
            };
            menuEl.appendChild(btn);
        });

        const isMobile = window.innerWidth <= 768;
        if (isMobile) {
            menuEl.style.left = '';
            menuEl.style.top = '';
            menuEl.classList.add('orion-mobile-sheet');
            menuEl.classList.remove('is-open');
            Orion.ensureSheetDragHandle?.(menuEl);
            Orion.showMobileSheetBackdrop?.('chat-notif-menu', closeChatNotifMenu);
            Orion.attachMobileSheetSwipeDismiss?.(menuEl, closeChatNotifMenu, menuEl);
            Orion.pushMobileNavState?.('chat-notif-menu');
            menuEl.style.display = 'flex';
            requestAnimationFrame(() => {
                if (menuEl && menuEl.style.display !== 'none') menuEl.classList.add('is-open');
            });
        } else {
            menuEl.classList.remove('orion-mobile-sheet', 'is-open');
            menuEl.style.display = 'flex';
            const anchorRect = (anchorEl || document.getElementById('group-info-notif-btn'))?.getBoundingClientRect();
            const menuRect = menuEl.getBoundingClientRect();
            if (anchorRect) {
                const left = Math.max(8, Math.min(anchorRect.right - menuRect.width, window.innerWidth - menuRect.width - 8));
                const top = Math.min(window.innerHeight - menuRect.height - 8, anchorRect.bottom + 6);
                menuEl.style.left = `${Math.round(left)}px`;
                menuEl.style.top = `${Math.round(top)}px`;
            }
        }
        const headerBtn = document.getElementById('group-info-notif-btn');
        if (headerBtn) headerBtn.setAttribute('aria-expanded', 'true');
    }

    function doesMessageTargetCurrentUser(msgData) {
        const myUid = auth?.currentUser?.uid;
        if (!myUid || !msgData) return false;
        const replySender = msgData.reply_to?.senderId || msgData.replyTo?.senderId || '';
        if (replySender && replySender === myUid) return true;
        if (typeof window.Orion?.isUserMentionedInMessage === 'function') {
            return Boolean(window.Orion.isUserMentionedInMessage(msgData, myUid, currentChatMemberNames));
        }
        return false;
    }

    window.shouldPlaySoundForIncomingMessage = function(chatId, msgData) {
        if (!chatId) return true;
        const senderUid = msgData?.sender_id || msgData?.sender || msgData?.senderId || '';
        if (senderUid && window.Orion?.isUserBlocked?.(senderUid)) return false;
        if (typeof window.Orion?.isDmPartnerBlocked === 'function' && window.Orion.isDmPartnerBlocked(chatId)) return false;
        const pref = getEffectiveChatNotificationPref(chatId);
        if (pref.mode === 'muted') return false;
        if (pref.mode === 'mentions') {
            return doesMessageTargetCurrentUser(msgData);
        }
        return true;
    };

    window.startChatNotificationsListener = function(uid) {
        if (notifUnsub) {
            try { notifUnsub(); } catch (_) {}
            notifUnsub = null;
        }
        if (expirySweepTimer) {
            clearInterval(expirySweepTimer);
            expirySweepTimer = null;
        }
        if (!(orionState.chatNotificationPrefs instanceof Map)) {
            orionState.chatNotificationPrefs = new Map();
        } else {
            orionState.chatNotificationPrefs.clear();
        }
        if (!uid) return;

        const prefsRef = ref(db, `userSettings/${uid}/chatNotifications`);
        notifUnsub = onValue(prefsRef, (snap) => {
            const prevKeys = new Set(orionState.chatNotificationPrefs.keys());
            orionState.chatNotificationPrefs.clear();
            const val = snap.val() || {};
            Object.entries(val).forEach(([cid, entry]) => {
                if (entry && typeof entry === 'object') {
                    const mode = String(entry.mode || 'all');
                    const mutedUntil = Number(entry.mutedUntil || 0);
                    if (mode === 'muted' && mutedUntil > 0 && Date.now() >= mutedUntil) {
                        remove(ref(db, `userSettings/${uid}/chatNotifications/${cid}`)).catch(() => {});
                    } else if (mode !== 'all') {
                        orionState.chatNotificationPrefs.set(cid, { mode, mutedUntil });
                    }
                }
                prevKeys.add(cid);
            });
            prevKeys.forEach((cid) => refreshSidebarChatPreview(cid));
            if (orionState.currentChatId) syncChatHeaderNotifButton(orionState.currentChatId);
        });

        expirySweepTimer = setInterval(() => {
            if (!(orionState.chatNotificationPrefs instanceof Map)) return;
            Array.from(orionState.chatNotificationPrefs.keys()).forEach((cid) => {
                getEffectiveChatNotificationPref(cid);
            });
        }, 30000);
    };

    document.addEventListener('click', (e) => {
        if (!menuEl || menuEl.style.display === 'none') return;
        if (e.target.closest('#chat-notif-menu') || e.target.closest('#group-info-notif-btn')) return;
        closeChatNotifMenu();
    });

    window.getEffectiveChatNotificationPref = getEffectiveChatNotificationPref;
    window.setChatNotificationPref = setChatNotificationPref;
    window.syncChatHeaderNotifButton = syncChatHeaderNotifButton;
    window.openChatNotifMenu = openChatNotifMenu;
    window.closeChatNotifMenu = closeChatNotifMenu;
})();

// =====================================================================
// UNIFIED HELPERS: MEDIA BLUR, PROFILE POPOVER ALIAS & SAVED GIFS
// =====================================================================
window.blurActiveInputForMedia = function() {
    const active = document.activeElement;
    if (active && active.id === 'message-input' && typeof active.blur === 'function') {
        try { active.blur(); } catch (_) {}
    }
};

// Expose unified alias for profile popover opening
if (typeof window.openMiniProfilePopover === 'function' && typeof window.openUserProfilePopover !== 'function') {
    window.openUserProfilePopover = function(uid, anchorEl) {
        if (uid && typeof uid === 'object') {
            return window.openMiniProfilePopover(uid);
        }
        return window.openMiniProfilePopover({
            targetUid: uid,
            anchorEl: anchorEl || null,
            chatId: orionState.currentChatId,
            groupCreatorId: orionState.currentChatCreatorId || null
        });
    };
}

// Delegated fallback for clicking/tapping any row in the group MEMBERS panel (desktop + mobile)
(function initMembersPanelDelegation() {
    const attach = () => {
        const list = document.getElementById('members-list-content');
        if (!list || list.dataset.delegatedClickBound === '1') return;
        list.dataset.delegatedClickBound = '1';
        list.addEventListener('click', (e) => {
            const row = e.target.closest?.('.member-item');
            if (!row) return;
            const uid = row.dataset?.uid;
            if (!uid) return;
            e.stopPropagation();
            if (typeof window.openMiniProfilePopover === 'function') {
                window.openMiniProfilePopover({
                    targetUid: uid,
                    anchorEl: row,
                    chatId: orionState.currentChatId,
                    groupCreatorId: orionState.currentChatCreatorId || null
                });
            } else if (typeof window.openUserProfilePopover === 'function') {
                window.openUserProfilePopover(uid, row);
            }
        });
    };
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', attach, { once: true });
    } else {
        attach();
    }
})();

// Saved GIFs system synced via RTDB at users/${uid}/savedGifs/${gifId}
(function initSavedGifsSystem() {
    const savedGifsMap = new Map(); // gifId -> { id, url, normUrl, addedAt }
    const savedGifNormSet = new Set();
    let savedGifsUnsub = null;

    function normalizeGifUrl(rawUrl) {
        const str = String(rawUrl || '').trim();
        if (!str) return '';
        try {
            const u = new URL(str);
            const dropParams = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'cid', 'rid', 'ct', 't', '_'];
            dropParams.forEach((p) => u.searchParams.delete(p));
            const cleanPath = u.pathname.replace(/\/+$/, '');
            const qs = u.searchParams.toString();
            return `${u.protocol.toLowerCase()}//${u.host.toLowerCase()}${cleanPath}${qs ? '?' + qs : ''}`;
        } catch (_) {
            return str.split('#')[0].replace(/\/+$/, '').toLowerCase();
        }
    }

    function isGifUrl(rawUrl) {
        const s = String(rawUrl || '').trim().toLowerCase();
        if (!s) return false;
        if (/\.gif(\?|#|$)/i.test(s)) return true;
        if (/^https?:\/\/(media\d*\.giphy\.com|i\.giphy\.com|giphy\.com\/media|media\.tenor\.com|c\.tenor\.com|tenor\.com\/view)/i.test(s)) return true;
        return false;
    }

    function isGifSaved(rawUrl) {
        const norm = normalizeGifUrl(rawUrl);
        return Boolean(norm && savedGifNormSet.has(norm));
    }

    function hideSaveButtonsForUrl(rawUrl) {
        const norm = normalizeGifUrl(rawUrl);
        if (!norm) return;
        document.querySelectorAll('.save-gif-pill-btn[data-gif-norm]').forEach((btn) => {
            if (btn.dataset.gifNorm === norm) {
                btn.remove();
            }
        });
    }

    async function sendSavedGif(url) {
        const chatId = orionState.currentChatId;
        const myUid = auth?.currentUser?.uid;
        if (!chatId || !myUid || !url) return;
        const identityName = document.getElementById('current-user-name')?.innerText || auth.currentUser?.displayName || 'User';
        const localTs = typeof window.getServerTime === 'function' ? window.getServerTime() : Date.now();
        try {
            const msgRef = push(ref(db, `messages/${chatId}`));
            await set(msgRef, {
                sender_id: myUid,
                sender_name: identityName,
                text: '',
                type: 'gif',
                gifUrl: url,
                fromSavedGif: true,
                createdAt: serverTimestamp(),
                timestamp: localTs
            });
            window.Orion?.stats?.trackMedia?.({ kind: 'gif' });
            if (typeof window.closeEmojiPickerPanel === 'function') {
                window.closeEmojiPickerPanel();
            } else {
                const ep = document.getElementById('emoji-picker');
                if (ep) ep.style.display = 'none';
            }
        } catch (err) {
            console.error('[SavedGIFs] Send failed:', err);
            showNotification('Failed to send GIF', 'error');
        }
    }

    async function saveOrionGif(rawUrl) {
        const uid = auth?.currentUser?.uid;
        const url = String(rawUrl || '').trim();
        if (!uid || !url) return false;
        const norm = normalizeGifUrl(url);
        if (!norm || savedGifNormSet.has(norm)) {
            hideSaveButtonsForUrl(url);
            return false;
        }
        try {
            const newRef = push(ref(db, `users/${uid}/savedGifs`));
            const entry = { url, addedAt: Date.now() };
            await set(newRef, entry);
            savedGifsMap.set(newRef.key, { id: newRef.key, url, normUrl: norm, addedAt: entry.addedAt });
            savedGifNormSet.add(norm);
            hideSaveButtonsForUrl(url);
            if (orionState.activePickerTab === 'gifs') renderPickerGifs();
            showNotification('GIF saved to your GIFs menu!', 'success');
            return true;
        } catch (err) {
            console.error('[SavedGIFs] Save failed:', err);
            showNotification('Could not save GIF', 'error');
            return false;
        }
    }

    async function removeSavedGif(gifId) {
        const uid = auth?.currentUser?.uid;
        if (!uid || !gifId) return;
        const entry = savedGifsMap.get(gifId);
        try {
            await remove(ref(db, `users/${uid}/savedGifs/${gifId}`));
            if (entry) {
                savedGifsMap.delete(gifId);
                savedGifNormSet.clear();
                savedGifsMap.forEach((v) => { if (v.normUrl) savedGifNormSet.add(v.normUrl); });
            }
            if (orionState.activePickerTab === 'gifs') renderPickerGifs();
            showNotification('GIF removed', 'info');
        } catch (err) {
            console.error('[SavedGIFs] Remove failed:', err);
            showNotification('Failed to remove GIF', 'error');
        }
    }

    let gifPickerFilterQuery = '';

    function renderPickerGifs() {
        const container = document.getElementById('picker-tab-content-gifs');
        if (!container) return;

        let toolbar = container.querySelector('.saved-gifs-toolbar');
        let gridHost = container.querySelector('.saved-gifs-grid-host');
        if (!toolbar || !gridHost) {
            container.innerHTML = '';
            toolbar = document.createElement('div');
            toolbar.className = 'saved-gifs-toolbar';
            toolbar.innerHTML = `
                <input type="text" class="saved-gifs-filter-input" placeholder="Filter saved GIFs or paste a GIF URL to save..." autocomplete="off" value="${escapeHTML(gifPickerFilterQuery)}" />
                <button type="button" class="saved-gifs-save-url-btn" style="display: none;">Save</button>
            `;
            gridHost = document.createElement('div');
            gridHost.className = 'saved-gifs-grid-host';
            container.appendChild(toolbar);
            container.appendChild(gridHost);

            const filterInput = toolbar.querySelector('.saved-gifs-filter-input');
            const saveUrlBtn = toolbar.querySelector('.saved-gifs-save-url-btn');
            const syncSaveBtn = () => {
                const v = String(filterInput?.value || '').trim();
                const isUrl = /^https?:\/\//i.test(v) && isGifUrl(v);
                if (saveUrlBtn) saveUrlBtn.style.display = isUrl ? 'inline-flex' : 'none';
            };
            filterInput?.addEventListener('click', (e) => e.stopPropagation());
            filterInput?.addEventListener('input', () => {
                gifPickerFilterQuery = filterInput.value || '';
                syncSaveBtn();
                renderSavedGifGrid(gridHost);
            });
            filterInput?.addEventListener('keydown', async (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    e.stopPropagation();
                    const v = String(filterInput.value || '').trim();
                    if (/^https?:\/\//i.test(v) && isGifUrl(v)) {
                        const ok = await saveOrionGif(v);
                        if (ok) {
                            gifPickerFilterQuery = '';
                            filterInput.value = '';
                            syncSaveBtn();
                            renderSavedGifGrid(gridHost);
                        }
                    }
                }
            });
            saveUrlBtn?.addEventListener('click', async (e) => {
                e.stopPropagation();
                const v = String(filterInput?.value || '').trim();
                if (!v) return;
                const ok = await saveOrionGif(v);
                if (ok) {
                    gifPickerFilterQuery = '';
                    if (filterInput) filterInput.value = '';
                    syncSaveBtn();
                    renderSavedGifGrid(gridHost);
                }
            });
            syncSaveBtn();
        }
        renderSavedGifGrid(gridHost);
    }

    function renderSavedGifGrid(gridHost) {
        if (!gridHost) return;
        gridHost.innerHTML = '';

        const q = String(gifPickerFilterQuery || '').trim().toLowerCase();
        const allItems = Array.from(savedGifsMap.values()).sort((a, b) => Number(b.addedAt || 0) - Number(a.addedAt || 0));
        const items = q ? allItems.filter((it) => String(it.url || '').toLowerCase().includes(q)) : allItems;

        if (allItems.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'saved-gifs-empty';
            empty.innerHTML = `<strong>No saved GIFs yet</strong><span>Paste a GIF URL above or tap <b>Save</b> on any GIF in chat to keep it here across Web &amp; Android.</span>`;
            gridHost.appendChild(empty);
            return;
        }
        if (items.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'saved-gifs-empty';
            const isUrl = /^https?:\/\//i.test(q) && isGifUrl(q);
            empty.innerHTML = isUrl
                ? `<strong>New GIF URL detected</strong><span>Tap <b>Save</b> above (or press Enter) to add this GIF to your collection.</span>`
                : `<strong>No matching saved GIFs</strong><span>Try clearing the filter or paste a full GIF link to save it.</span>`;
            gridHost.appendChild(empty);
            return;
        }

        items.forEach((item) => {
            const tile = document.createElement('div');
            tile.className = 'saved-gif-tile';
            tile.title = 'Click to send GIF';
            tile.innerHTML = `
                <img src="${escapeHTML(item.url)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" alt="Saved GIF">
                <button type="button" class="saved-gif-remove-btn" title="Remove GIF" aria-label="Remove saved GIF">&times;</button>
            `;
            tile.onclick = (e) => {
                if (e.target.closest('.saved-gif-remove-btn')) return;
                e.stopPropagation();
                sendSavedGif(item.url);
            };
            const removeBtn = tile.querySelector('.saved-gif-remove-btn');
            if (removeBtn) {
                removeBtn.onclick = (e) => {
                    e.stopPropagation();
                    removeSavedGif(item.id);
                };
            }
            gridHost.appendChild(tile);
        });
    }

    function startSavedGifsListener(uid) {
        if (savedGifsUnsub) {
            try { savedGifsUnsub(); } catch (_) {}
            savedGifsUnsub = null;
        }
        savedGifsMap.clear();
        savedGifNormSet.clear();
        if (!uid) return;

        savedGifsUnsub = onValue(ref(db, `users/${uid}/savedGifs`), (snap) => {
            savedGifsMap.clear();
            savedGifNormSet.clear();
            const val = snap.val() || {};
            Object.entries(val).forEach(([gifId, entry]) => {
                const url = typeof entry === 'string' ? entry : entry?.url;
                if (!url) return;
                const normUrl = normalizeGifUrl(url);
                savedGifsMap.set(gifId, {
                    id: gifId,
                    url,
                    normUrl,
                    addedAt: Number(entry?.addedAt || 0)
                });
                if (normUrl) savedGifNormSet.add(normUrl);
            });
            savedGifNormSet.forEach((norm) => {
                document.querySelectorAll('.save-gif-pill-btn[data-gif-norm]').forEach((btn) => {
                    if (btn.dataset.gifNorm === norm) btn.remove();
                });
            });
            if (orionState.activePickerTab === 'gifs') renderPickerGifs();
        });
    }

    window.normalizeGifUrl = normalizeGifUrl;
    window.isGifUrl = isGifUrl;
    window.isGifSaved = isGifSaved;
    window.saveOrionGif = saveOrionGif;
    window.removeSavedGif = removeSavedGif;
    window.renderPickerGifs = renderPickerGifs;
    window.startSavedGifsListener = startSavedGifsListener;
    if (window.Orion) {
        window.Orion.savedGifs = {
            normalizeGifUrl,
            isGifUrl,
            isGifSaved,
            saveGif: saveOrionGif,
            removeGif: removeSavedGif,
            renderPickerGifs,
            startListener: startSavedGifsListener
        };
    }
})();


// Register callbacks for upstream modules
Orion.fn.clearChatEmptyState = clearChatEmptyState;
Orion.fn.attachTouchQuickActionsToggle = attachTouchQuickActionsToggle;

// === Custom Statuses with Auto-Expiry ===
(function initOrionCustomStatuses() {
    let statusExpiryTimer = null;
    const EXPIRY_OFFSETS = {
        '30m': 30 * 60 * 1000,
        '1h': 60 * 60 * 1000,
        '4h': 4 * 60 * 60 * 1000
    };

    function sanitizeStatusEmoji(raw) {
        return String(raw || '').trim().slice(0, 8);
    }

    function sanitizeStatusText(raw) {
        return String(raw || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 60);
    }

    function isOrionCustomStatusActive(cs) {
        if (!cs || typeof cs !== 'object') return false;
        const emoji = sanitizeStatusEmoji(cs.emoji);
        const text = sanitizeStatusText(cs.text);
        if (!emoji && !text) return false;
        const expiresAt = Number(cs.expiresAt || 0);
        if (expiresAt > 0 && Date.now() >= expiresAt) return false;
        return true;
    }

    function formatOrionCustomStatusPlain(cs) {
        if (!isOrionCustomStatusActive(cs)) return '';
        const emoji = sanitizeStatusEmoji(cs.emoji);
        const text = sanitizeStatusText(cs.text);
        return [emoji, text].filter(Boolean).join(' ');
    }

    function formatOrionCustomStatusHtml(cs, className = 'orion-custom-status') {
        if (!isOrionCustomStatusActive(cs)) return '';
        const emoji = sanitizeStatusEmoji(cs.emoji);
        const text = sanitizeStatusText(cs.text);
        const expiresAt = Number(cs.expiresAt || 0);
        const emojiHtml = emoji ? `<span class="orion-custom-status-emoji">${escapeHTML(emoji)}</span>` : '';
        const textHtml = text ? `<span class="orion-custom-status-text">${escapeHTML(text)}</span>` : '';
        return `<span class="${escapeHTML(className)}" data-status-expires-at="${expiresAt}">${emojiHtml}${textHtml}</span>`;
    }

    function maybeAutoClearExpiredMyCustomStatus(uid, customStatus) {
        if (!uid || !customStatus || typeof customStatus !== 'object') return false;
        const expiresAt = Number(customStatus.expiresAt || 0);
        if (expiresAt > 0 && Date.now() >= expiresAt) {
            if (window.currentUserData && window.currentUserData.customStatus) {
                delete window.currentUserData.customStatus;
            }
            remove(ref(db, `users/${uid}/customStatus`)).catch(() => {});
            return true;
        }
        return false;
    }

    function computeStatusExpiryMs(preset) {
        const now = Date.now();
        if (EXPIRY_OFFSETS[preset]) return now + EXPIRY_OFFSETS[preset];
        if (preset === 'today') {
            const d = new Date(now);
            d.setHours(23, 59, 59, 999);
            return d.getTime();
        }
        return 0;
    }

    function inferExpiryPreset(expiresAt) {
        const exp = Number(expiresAt || 0);
        if (!exp) return 'never';
        const diff = exp - Date.now();
        if (diff <= 40 * 60 * 1000) return '30m';
        if (diff <= 90 * 60 * 1000) return '1h';
        if (diff <= 5 * 60 * 60 * 1000) return '4h';
        return 'today';
    }

    function syncMyCustomStatusUi(customStatus = window.currentUserData?.customStatus) {
        const uid = auth?.currentUser?.uid;
        if (uid && maybeAutoClearExpiredMyCustomStatus(uid, customStatus)) {
            customStatus = null;
        }
        const active = isOrionCustomStatusActive(customStatus);
        const plain = active ? formatOrionCustomStatusPlain(customStatus) : '';
        const html = active ? formatOrionCustomStatusHtml(customStatus) : '';

        const sidebarLabel = document.getElementById('my-sidebar-status-label');
        const sidebarBtn = document.getElementById('my-sidebar-status-btn');
        if (sidebarLabel && sidebarBtn) {
            sidebarBtn.classList.toggle('has-active-status', active);
            sidebarLabel.innerHTML = active ? html : 'Set status';
        }

        const profilePreview = document.getElementById('profile-custom-status-preview');
        const profileBtn = document.getElementById('profile-set-status-btn');
        if (profilePreview && profileBtn) {
            profileBtn.classList.toggle('has-active-status', active);
            profilePreview.innerHTML = active ? html : '+ Set Custom Status';
        }

        const uvBtn = document.getElementById('uv-set-status-btn');
        const uvLabel = document.getElementById('uv-set-status-label');
        if (uvBtn && uvLabel) {
            uvBtn.classList.toggle('has-active-status', active);
            uvLabel.innerHTML = active ? html : '+ Set Custom Status';
        }

        const settingsSummary = document.getElementById('settings-custom-status-summary');
        const settingsBtn = document.getElementById('settings-set-status-btn');
        if (settingsSummary) {
            settingsSummary.innerHTML = active ? html : 'No active custom status';
        }
        if (settingsBtn) {
            settingsBtn.textContent = active ? 'Edit Status' : 'Set Status';
        }
        const settingsHeroStatus = document.getElementById('settings-hero-status');
        if (settingsHeroStatus) {
            settingsHeroStatus.innerHTML = active ? html : 'Set a custom status';
        }
    }

    function sweepExpiredCustomStatusNodes() {
        const uid = auth?.currentUser?.uid;
        const myCs = window.currentUserData?.customStatus;
        if (uid && myCs && maybeAutoClearExpiredMyCustomStatus(uid, myCs)) {
            syncMyCustomStatusUi(null);
        }
        const now = Date.now();
        document.querySelectorAll('[data-status-expires-at]').forEach((el) => {
            const exp = Number(el.getAttribute('data-status-expires-at') || 0);
            if (exp > 0 && now >= exp) {
                const pill = el.closest('.uv-custom-status-pill');
                const sepParent = el.closest('.chat-header-desc');
                el.remove();
                if (pill && !pill.textContent.trim()) {
                    pill.style.display = 'none';
                }
                if (sepParent) {
                    const sep = sepParent.querySelector('.orion-header-status-sep');
                    if (sep) sep.remove();
                }
            }
        });
    }

    let selectedExpiryPreset = '1h';

    function setSelectedExpiryPreset(preset) {
        const valid = ['30m', '1h', '4h', 'today', 'never'].includes(preset) ? preset : '1h';
        selectedExpiryPreset = valid;
        document.querySelectorAll('#orion-status-expiry-pills .orion-status-expiry-pill').forEach((pill) => {
            const active = pill.dataset.expiry === valid;
            pill.classList.toggle('active', active);
            pill.setAttribute('aria-checked', active ? 'true' : 'false');
        });
    }

    function openOrionStatusModal() {
        const modal = document.getElementById('orion-status-modal');
        if (!modal) return;
        const emojiInput = document.getElementById('orion-status-emoji-input');
        const textInput = document.getElementById('orion-status-text-input');
        const counter = document.getElementById('orion-status-char-counter');
        const clearBtn = document.getElementById('orion-status-clear-btn');

        const current = window.currentUserData?.customStatus;
        const active = isOrionCustomStatusActive(current);
        if (emojiInput) emojiInput.value = active ? sanitizeStatusEmoji(current.emoji) : '🎧';
        if (textInput) textInput.value = active ? sanitizeStatusText(current.text) : '';
        if (counter && textInput) counter.textContent = `${textInput.value.length}/60`;
        setSelectedExpiryPreset(active ? inferExpiryPreset(current.expiresAt) : '1h');
        if (clearBtn) clearBtn.style.display = active ? 'inline-flex' : 'none';

        document.querySelectorAll('#orion-status-emoji-chips .orion-status-emoji-chip').forEach((chip) => {
            chip.classList.toggle('is-selected', Boolean(emojiInput && chip.dataset.emoji === emojiInput.value));
        });

        openAnimatedModal(modal);
        if (window.innerWidth > 768) {
            setTimeout(() => textInput?.focus(), 60);
        }
    }

    async function saveOrionCustomStatus() {
        const uid = auth?.currentUser?.uid;
        if (!uid) return;
        const emojiInput = document.getElementById('orion-status-emoji-input');
        const textInput = document.getElementById('orion-status-text-input');

        const emoji = sanitizeStatusEmoji(emojiInput?.value);
        const text = sanitizeStatusText(textInput?.value);
        if (!emoji && !text) {
            await clearOrionCustomStatus();
            return;
        }

        const payload = {
            emoji,
            text,
            expiresAt: computeStatusExpiryMs(selectedExpiryPreset || '1h'),
            updatedAt: Date.now()
        };

        try {
            await set(ref(db, `users/${uid}/customStatus`), payload);
            if (window.currentUserData) window.currentUserData.customStatus = payload;
            syncMyCustomStatusUi(payload);
            closeAnimatedModal(document.getElementById('orion-status-modal'));
            showNotification('Custom status updated!', 'success');
        } catch (err) {
            console.error('[CustomStatus] Failed saving status:', err);
            showNotification('Failed to save custom status.', 'error');
        }
    }

    async function clearOrionCustomStatus() {
        const uid = auth?.currentUser?.uid;
        if (!uid) return;
        try {
            await remove(ref(db, `users/${uid}/customStatus`));
            if (window.currentUserData) delete window.currentUserData.customStatus;
            syncMyCustomStatusUi(null);
            closeAnimatedModal(document.getElementById('orion-status-modal'));
            showNotification('Custom status cleared.', 'info');
        } catch (err) {
            console.error('[CustomStatus] Failed clearing status:', err);
            showNotification('Failed to clear custom status.', 'error');
        }
    }

    const sidebarBtn = document.getElementById('my-sidebar-status-btn');
    if (sidebarBtn) {
        sidebarBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            openOrionStatusModal();
        });
    }
    const profileBtn = document.getElementById('profile-set-status-btn');
    if (profileBtn) {
        profileBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            openOrionStatusModal();
        });
    }
    const uvBtn = document.getElementById('uv-set-status-btn');
    if (uvBtn) {
        uvBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            openOrionStatusModal();
        });
    }
    const settingsBtn = document.getElementById('settings-set-status-btn');
    if (settingsBtn) {
        settingsBtn.addEventListener('click', (e) => {
            e.preventDefault();
            openOrionStatusModal();
        });
    }
    document.getElementById('close-orion-status-modal')?.addEventListener('click', () => {
        closeAnimatedModal(document.getElementById('orion-status-modal'));
    });
    document.getElementById('orion-status-save-btn')?.addEventListener('click', saveOrionCustomStatus);
    document.getElementById('orion-status-clear-btn')?.addEventListener('click', clearOrionCustomStatus);

    const statusTextInput = document.getElementById('orion-status-text-input');
    const statusEmojiInput = document.getElementById('orion-status-emoji-input');
    const statusCounter = document.getElementById('orion-status-char-counter');
    if (statusTextInput) {
        statusTextInput.addEventListener('input', () => {
            if (statusTextInput.value.length > 60) {
                statusTextInput.value = statusTextInput.value.slice(0, 60);
            }
            if (statusCounter) statusCounter.textContent = `${statusTextInput.value.length}/60`;
        });
        statusTextInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                saveOrionCustomStatus();
            }
        });
    }
    document.querySelectorAll('#orion-status-expiry-pills .orion-status-expiry-pill').forEach((pill) => {
        pill.addEventListener('click', () => {
            setSelectedExpiryPreset(pill.dataset.expiry || '1h');
        });
    });
    document.querySelectorAll('#orion-status-emoji-chips .orion-status-emoji-chip').forEach((chip) => {
        chip.addEventListener('click', () => {
            const em = chip.dataset.emoji || '';
            if (statusEmojiInput) statusEmojiInput.value = em;
            document.querySelectorAll('#orion-status-emoji-chips .orion-status-emoji-chip').forEach((c) => {
                c.classList.toggle('is-selected', c === chip);
            });
            statusTextInput?.focus();
        });
    });
    if (statusEmojiInput) {
        statusEmojiInput.addEventListener('input', () => {
            const v = statusEmojiInput.value.trim();
            document.querySelectorAll('#orion-status-emoji-chips .orion-status-emoji-chip').forEach((c) => {
                c.classList.toggle('is-selected', c.dataset.emoji === v);
            });
        });
    }

    if (!statusExpiryTimer) {
        statusExpiryTimer = setInterval(sweepExpiredCustomStatusNodes, 30000);
    }

    window.isOrionCustomStatusActive = isOrionCustomStatusActive;
    window.formatOrionCustomStatusHtml = formatOrionCustomStatusHtml;
    window.formatOrionCustomStatusPlain = formatOrionCustomStatusPlain;
    window.maybeAutoClearExpiredMyCustomStatus = maybeAutoClearExpiredMyCustomStatus;
    window.syncMyCustomStatusUi = syncMyCustomStatusUi;
    window.openOrionStatusModal = openOrionStatusModal;
})();

// === Quick Message Forwarding ===
(function initOrionForwarding() {
    let pendingForwardMsg = null;
    let isForwardSending = false;

    function buildForwardPreviewSummary(msg) {
        if (!msg || typeof msg !== 'object') return { label: 'Message', thumbUrl: '' };
        if (msg.stickerId) {
            return { label: '[Sticker]', thumbUrl: msg.stickerUrl ? window.toDisplayableDriveImageUrl(msg.stickerUrl, 160) : '' };
        }
        if (msg.quoteText) {
            const qSnippet = String(msg.quoteText).slice(0, 80);
            return { label: `Quote: "${qSnippet}"`, thumbUrl: '' };
        }
        if (msg.imageUrl) {
            const caption = msg.text && msg.text !== msg.imageUrl ? `Photo: ${formatChatPreviewText(msg.text)}` : 'Photo attachment';
            return { label: caption, thumbUrl: window.toDisplayableDriveImageUrl(msg.imageUrl, 160) };
        }
        if (msg.videoUrl) {
            const caption = msg.text && msg.text !== msg.videoUrl ? `Video: ${formatChatPreviewText(msg.text)}` : 'Video attachment';
            return { label: caption, thumbUrl: '' };
        }
        if (msg.type === 'file' || msg.fileUrl) {
            return { label: `File: ${msg.fileName || 'Attachment'}`, thumbUrl: '' };
        }
        const plain = formatChatPreviewText(String(msg.text || '')) || 'Message';
        return { label: plain.length > 110 ? plain.slice(0, 107) + '...' : plain, thumbUrl: '' };
    }

    function getForwardTargetDisplayTitle(chatId, chat) {
        if (isSavedMessagesChatId(chatId)) return 'Saved Messages';
        return chat?.title || chat?.name || 'Chat';
    }

    function isForwardableDestination(chatId, chat) {
        if (!chatId || !chat) return false;
        if (isSystemChannelId(chatId)) return false;
        const isSaved = isSavedMessagesChatId(chatId);
        if (isSaved) return true;
        // Exclude broadcast/read-only announcement channels unless the current user is the creator
        if (chat.isChannel === true || chat.type === 'channel' || chat.isSystem === true) {
            const myUid = auth?.currentUser?.uid;
            if (!myUid || chat.creatorId !== myUid) return false;
        }
        return true;
    }

    function getForwardTargets(searchQuery = '') {
        const q = String(searchQuery || '').trim().toLowerCase();
        const entries = [];
        allChatsStore.forEach((chat, chatId) => {
            if (!isForwardableDestination(chatId, chat)) return;
            const isSaved = isSavedMessagesChatId(chatId);
            const title = getForwardTargetDisplayTitle(chatId, chat);
            const isGroup = !isSaved && Boolean(chat.isGroup || chat.groupId || chat.isChannel);
            const kindLabel = isSaved ? 'Private Notes' : (isGroup ? 'Group' : 'Direct Message');
            if (q && !`${title} ${kindLabel} ${chat.groupTitle || ''}`.toLowerCase().includes(q)) return;
            entries.push({
                chatId,
                chat,
                title,
                isSaved,
                isGroup,
                groupId: chat.groupId || null,
                kindLabel,
                ts: Number(chat.timestamp || 0)
            });
        });

        entries.sort((a, b) => {
            if (a.isSaved !== b.isSaved) return a.isSaved ? -1 : 1;
            if (a.ts !== b.ts) return b.ts - a.ts;
            return a.title.localeCompare(b.title);
        });
        return entries;
    }

    async function checkCanForwardToTarget(target) {
        const myUid = auth?.currentUser?.uid;
        if (!myUid) return { ok: false, reason: 'Please sign in first.' };

        if (!window.isGlobalAdmin?.() && window.isActiveMuteEntry?.(window.currentSystemMuteData)) {
            const reasonStr = window.currentSystemMuteData?.reason ? ` Reason: ${window.currentSystemMuteData.reason}` : '';
            return { ok: false, reason: `You are system muted.${reasonStr}` };
        }

        if (target.isSaved) return { ok: true, memberRole: 'member' };

        try {
            const [memberSnap, groupSnap, groupMuteSnap] = await Promise.all([
                get(ref(db, `members/${target.chatId}/${myUid}`)),
                target.groupId ? get(ref(db, `groups/${target.groupId}`)) : Promise.resolve(null),
                target.groupId ? get(ref(db, `groups/${target.groupId}/mutedUsers/${myUid}`)) : Promise.resolve(null)
            ]);
            const memberData = memberSnap?.val() || null;
            const groupData = groupSnap?.val() || null;
            const groupMuteData = groupMuteSnap?.val() || null;

            const isProtected = window.isGlobalAdmin?.() || window.isGroupAdmin?.(groupData, myUid, {
                chatData: target.chat,
                memberData: memberData ? { [myUid]: memberData } : null,
                memberRole: memberData?.role || groupData?.roles?.[myUid]
            });

            if (!isProtected) {
                if (memberData?.mutedUntil && Number(memberData.mutedUntil) > Date.now()) {
                    return { ok: false, reason: `You are currently muted in ${target.title}.` };
                }
                if (window.isActiveMuteEntry?.(groupMuteData)) {
                    const reasonStr = groupMuteData?.reason ? ` (${groupMuteData.reason})` : '';
                    return { ok: false, reason: `You are currently muted in ${target.title}.${reasonStr}` };
                }
            }
            const role = memberData?.role || groupData?.roles?.[myUid] || 'member';
            return { ok: true, memberRole: role };
        } catch (err) {
            console.warn('[Forward] Permission pre-check failed:', err);
            return { ok: true, memberRole: 'member' };
        }
    }

    function computeForwardLastMsgSummary(payload) {
        if (payload.stickerId) return '[Sticker]';
        if (payload.quoteText) return `[Quote] ${String(payload.quoteText).slice(0, 60)}`;
        if (payload.imageUrl && (!payload.text || payload.text === payload.imageUrl)) return 'Sent an image';
        if (payload.videoUrl && (!payload.text || payload.text === payload.videoUrl)) return 'Sent a video';
        if (payload.type === 'file' || payload.fileUrl) return payload.fileName ? `Sent a file: ${payload.fileName}` : 'Sent a file';
        const previewTxt = formatChatPreviewText(payload.text || '');
        return previewTxt.length > 100 ? previewTxt.slice(0, 97) + '...' : (previewTxt || 'Forwarded message');
    }

    async function dispatchForwardToTarget(target) {
        if (isForwardSending || !pendingForwardMsg) return;
        const myUid = auth?.currentUser?.uid;
        if (!myUid) return;

        isForwardSending = true;
        const perm = await checkCanForwardToTarget(target);
        if (!perm.ok) {
            isForwardSending = false;
            showNotification(perm.reason || 'You cannot forward to this chat.', 'error');
            return;
        }

        const targetBasePath = getChatMessagesBasePath(target.chatId, myUid);
        if (!targetBasePath) {
            isForwardSending = false;
            showNotification('Unable to resolve destination chat.', 'error');
            return;
        }

        const identityName = document.getElementById('current-user-name')?.innerText?.trim()
            || window.currentUsername
            || auth?.currentUser?.displayName
            || 'User';

        const commentInput = document.getElementById('orion-forward-comment-input');
        const commentTxt = String(commentInput?.value || '').trim().slice(0, 300);

        const source = pendingForwardMsg;
        const roleInfo = (!target.isSaved && target.isGroup) ? getGroupRoleInfo(perm.memberRole || 'member') : null;
        const roleFields = (roleInfo && roleInfo.badge)
            ? { sender_role: perm.memberRole, sender_badge: roleInfo.badge }
            : {};

        try {
            let finalLastMsg = '';
            const nowMs = typeof window.getServerTime === 'function' ? window.getServerTime() : Date.now();

            if (commentTxt) {
                const commentRef = push(ref(db, targetBasePath));
                const commentPayload = {
                    sender_id: myUid,
                    sender_name: identityName,
                    text: commentTxt,
                    createdAt: serverTimestamp(),
                    timestamp: nowMs,
                    ...roleFields
                };
                await set(commentRef, commentPayload);
                finalLastMsg = commentTxt;
            }

            const fwdRef = push(ref(db, targetBasePath));
            const fwdPayload = {
                sender_id: myUid,
                sender_name: identityName,
                text: source.text || '',
                forwarded: true,
                createdAt: serverTimestamp(),
                timestamp: nowMs + (commentTxt ? 1 : 0),
                ...roleFields
            };

            if (source.quoteText) {
                fwdPayload.quoteText = source.quoteText;
                fwdPayload.quoteAuthorName = source.quoteAuthorName || '';
                fwdPayload.quoteAuthorHandle = source.quoteAuthorHandle || '';
                fwdPayload.quoteAuthorAvatar = source.quoteAuthorAvatar || '';
            }
            if (source.imageUrl) fwdPayload.imageUrl = source.imageUrl;
            if (source.videoUrl) fwdPayload.videoUrl = source.videoUrl;
            if (source.type === 'file') fwdPayload.type = 'file';
            if (source.fileUrl) fwdPayload.fileUrl = source.fileUrl;
            if (source.fileName) fwdPayload.fileName = source.fileName;
            if (source.fileSize) fwdPayload.fileSize = source.fileSize;
            if (source.fileId) fwdPayload.fileId = source.fileId;
            if (source.stickerId) {
                fwdPayload.stickerId = source.stickerId;
                if (source.packId) fwdPayload.packId = source.packId;
                if (source.stickerUrl) fwdPayload.stickerUrl = source.stickerUrl;
                if (source.stickerIsGif) fwdPayload.stickerIsGif = true;
                fwdPayload.text = '[Sticker]';
            }
            if (Array.isArray(source.mentions) && source.mentions.length > 0) {
                fwdPayload.mentions = source.mentions;
            }

            await set(fwdRef, fwdPayload);
            finalLastMsg = computeForwardLastMsgSummary(fwdPayload);

            if (!target.isSaved && target.chatId !== BUG_REPORTS_CHANNEL_ID) {
                const metaUpdates = {};
                metaUpdates[`/chats/${target.chatId}/last_message`] = finalLastMsg;
                metaUpdates[`/chats/${target.chatId}/timestamp`] = serverTimestamp();

                const membersSnap = await get(ref(db, `members/${target.chatId}`));
                const members = membersSnap.val() || {};
                const combinedText = [commentTxt, fwdPayload.text].filter(Boolean).join('\n');
                const fwdMentions = Array.isArray(source.mentions) ? source.mentions : [];
                const combinedMsgObj = { text: combinedText, mentions: fwdMentions.length > 0 ? fwdMentions : null };

                Object.keys(members).forEach((uid) => {
                    if (uid !== myUid) {
                        metaUpdates[`/unread/${uid}/${target.chatId}`] = true;
                        const isMentioned = Boolean(
                            window.Orion?.isUserMentionedInMessage?.(combinedMsgObj, uid, currentChatMemberNames)
                        );
                        if (isMentioned) {
                            metaUpdates[`/mentions/${uid}/${target.chatId}`] = increment(1);
                        }
                    }
                });

                update(ref(db), metaUpdates).catch((e) => console.warn('[Forward] Metadata update error:', e));

                const recipientUids = Object.keys(members).filter((uid) => uid !== myUid);
                recipientUids.forEach(async (rUid) => {
                    try {
                        const userSnap = await get(ref(db, `users/${rUid}/fcmToken`));
                        const fcmToken = userSnap.val();
                        if (fcmToken) {
                            sendPushNotification(fcmToken, identityName, finalLastMsg, {
                                chatId: target.chatId,
                                chatTitle: target.name || target.title || '',
                                isDm: Boolean(target.isDm),
                                recipientUid: rUid,
                                rawText: combinedText || finalLastMsg
                            });
                        }
                    } catch (_) {}
                });
            }

            closeAnimatedModal(document.getElementById('orion-forward-modal'));
            pendingForwardMsg = null;
            showNotification(`Forwarded to ${target.title}`, 'success');
        } catch (err) {
            console.error('[Forward] Failed forwarding message:', err);
            showNotification('Failed to forward message.', 'error');
        } finally {
            isForwardSending = false;
        }
    }

    function renderForwardTargetsList(searchQuery = '') {
        const listEl = document.getElementById('orion-forward-targets-list');
        if (!listEl) return;
        const targets = getForwardTargets(searchQuery);
        listEl.innerHTML = '';

        if (targets.length === 0) {
            listEl.innerHTML = '<div class="orion-forward-empty">No matching conversations found.</div>';
            return;
        }

        targets.forEach((target) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'orion-forward-target-item' + (target.isSaved ? ' is-saved' : '');
            const pic = target.chat?.profilePic ? window.toDisplayableDriveImageUrl(target.chat.profilePic) : '';
            let avatarHtml = '';
            if (target.isSaved) {
                avatarHtml = `<div class="orion-forward-target-avatar is-saved">${window.getOrionSvg ? window.getOrionSvg('bookmark', 16) : '🔖'}</div>`;
            } else if (pic) {
                avatarHtml = `<img class="orion-forward-target-avatar-img" src="${escapeHTML(pic)}" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)">`;
            } else {
                const iconName = target.isGroup ? 'users' : 'user';
                avatarHtml = `<div class="orion-forward-target-avatar">${window.getOrionSvg ? window.getOrionSvg(iconName, 16) : '💬'}</div>`;
            }

            btn.innerHTML = `
                ${avatarHtml}
                <div class="orion-forward-target-meta">
                    <span class="orion-forward-target-title">${escapeHTML(target.title)}</span>
                    <span class="orion-forward-target-kind">${escapeHTML(target.kindLabel)}</span>
                </div>
                <span class="orion-forward-send-chip">Send</span>
            `;
            btn.onclick = () => dispatchForwardToTarget(target);
            listEl.appendChild(btn);
        });
    }

    function openOrionForwardModal(msg) {
        if (!msg || typeof msg !== 'object') return;
        if (!window.isGlobalAdmin?.() && window.isActiveMuteEntry?.(window.currentSystemMuteData)) {
            const reasonStr = window.currentSystemMuteData?.reason ? ` Reason: ${window.currentSystemMuteData.reason}` : '';
            showNotification(`You are system muted.${reasonStr}`, 'error');
            return;
        }
        const modal = document.getElementById('orion-forward-modal');
        if (!modal) return;
        pendingForwardMsg = msg;

        const previewEl = document.getElementById('orion-forward-preview');
        if (previewEl) {
            const { label, thumbUrl } = buildForwardPreviewSummary(msg);
            previewEl.innerHTML = `
                ${thumbUrl ? `<img class="orion-forward-preview-thumb" src="${escapeHTML(thumbUrl)}" referrerpolicy="no-referrer" onerror="this.style.display='none'">` : ''}
                <div class="orion-forward-preview-text">
                    <span class="orion-forward-preview-kicker">Forwarding message</span>
                    <span class="orion-forward-preview-snippet">${escapeHTML(label)}</span>
                </div>
            `;
        }

        const commentInput = document.getElementById('orion-forward-comment-input');
        const searchInput = document.getElementById('orion-forward-search-input');
        if (commentInput) commentInput.value = '';
        if (searchInput) searchInput.value = '';

        renderForwardTargetsList('');
        openAnimatedModal(modal);
        setTimeout(() => searchInput?.focus(), 60);
    }

    document.getElementById('close-orion-forward-modal')?.addEventListener('click', () => {
        pendingForwardMsg = null;
        closeAnimatedModal(document.getElementById('orion-forward-modal'));
    });

    const fwdSearch = document.getElementById('orion-forward-search-input');
    if (fwdSearch) {
        fwdSearch.addEventListener('input', () => renderForwardTargetsList(fwdSearch.value));
    }

    window.openOrionForwardModal = openOrionForwardModal;
})();

// === Offline QR Code Sharing Modal ===
(function initOrionQrModal() {
    let activeQrPayload = {
        value: '',
        copyText: '',
        downloadFilename: 'orion-qr.png'
    };

    function openOrionQrModal(opts = {}) {
        const modal = document.getElementById('orion-qr-modal');
        const canvas = document.getElementById('orion-qr-canvas');
        if (!modal || !canvas) return;

        const value = String(opts.value || '').trim();
        if (!value) {
            showNotification('Nothing to encode into QR code.', 'info');
            return;
        }

        activeQrPayload = {
            value,
            copyText: String(opts.copyText || value),
            downloadFilename: String(opts.downloadFilename || 'orion-qr.png')
        };

        const headingEl = document.getElementById('orion-qr-modal-heading');
        const titleEl = document.getElementById('orion-qr-title');
        const subtitleEl = document.getElementById('orion-qr-subtitle');
        const avatarEl = document.getElementById('orion-qr-avatar');
        const copyLabelEl = document.getElementById('orion-qr-copy-label');

        if (headingEl) headingEl.textContent = opts.heading || 'Share QR Code';
        if (titleEl) titleEl.textContent = opts.title || 'Orion Chat';
        if (subtitleEl) subtitleEl.textContent = opts.subtitle || 'Scan with your phone camera';
        if (copyLabelEl) copyLabelEl.textContent = opts.copyLabel || 'Copy Link';

        if (avatarEl) {
            const pic = opts.avatarPic ? window.toDisplayableDriveImageUrl(opts.avatarPic) : '';
            if (pic) {
                avatarEl.innerHTML = `<img src="${escapeHTML(pic)}" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)">`;
            } else {
                const iconName = opts.avatarIcon || 'users';
                avatarEl.innerHTML = window.getOrionSvg ? window.getOrionSvg(iconName, 22) : '';
            }
        }

        try {
            renderQrToCanvas(canvas, value, { size: 240, quietModules: 4 });
        } catch (err) {
            console.error('[QR] Render error:', err);
            showNotification('Could not generate QR code for this link.', 'error');
            return;
        }

        openAnimatedModal(modal);
        // Temporarily boost screen brightness on Android so cameras scan cleanly
        if (window.Orion?.native?.screenBrightness?.isAvailable?.()) {
            window.Orion.native.screenBrightness.setBrightness(0.9).catch?.(() => {});
        }
    }

    const closeQrModal = () => {
        closeAnimatedModal(document.getElementById('orion-qr-modal'));
        window.Orion?.native?.screenBrightness?.resetBrightness?.()?.catch?.(() => {});
    };
    document.getElementById('close-orion-qr-modal')?.addEventListener('click', closeQrModal);
    document.getElementById('orion-qr-modal')?.addEventListener('click', (e) => {
        if (e.target === e.currentTarget) closeQrModal();
    });

    document.getElementById('orion-qr-copy-btn')?.addEventListener('click', async () => {
        if (!activeQrPayload.copyText) return;
        const ok = await copyTextToClipboard(activeQrPayload.copyText);
        if (ok) {
            showNotification('Copied to clipboard!', 'success');
        } else {
            showNotification(activeQrPayload.copyText, 'info');
        }
    });

    document.getElementById('orion-qr-download-btn')?.addEventListener('click', () => {
        const canvas = document.getElementById('orion-qr-canvas');
        if (!canvas) return;
        try {
            const dataUrl = canvas.toDataURL('image/png');
            const a = document.createElement('a');
            a.href = dataUrl;
            a.download = activeQrPayload.downloadFilename || 'orion-qr.png';
            document.body.appendChild(a);
            a.click();
            a.remove();
            showNotification('QR Code downloaded!', 'success');
        } catch (err) {
            console.error('[QR] Download error:', err);
            showNotification('Failed to download QR image.', 'error');
        }
    });

    window.openOrionQrModal = openOrionQrModal;
    window.generateOrionQrDataUrl = generateQrDataUrl;
})();

/* =====================================================================
   FULL-SCREEN SWIPEABLE & PINCH-ZOOMABLE IMAGE LIGHTBOX
   ===================================================================== */
(function initOrionImageLightbox() {
    let lbRoot = null;
    let lbItems = [];
    let lbIndex = 0;
    let scale = 1;
    let tx = 0;
    let ty = 0;
    let isDragging = false;
    let didDrag = false;
    let dragStartX = 0;
    let dragStartY = 0;
    let dragOriginX = 0;
    let dragOriginY = 0;
    let pinchStartDist = 0;
    let pinchStartScale = 1;
    let touchSwipeActive = false;
    let touchSwipeStartX = 0;
    let touchSwipeStartY = 0;
    let touchSwipeDeltaX = 0;
    let lastTapAt = 0;
    let lastTapX = 0;
    let lastTapY = 0;

    function ensureLightboxDom() {
        if (lbRoot && document.body.contains(lbRoot)) return lbRoot;
        lbRoot = document.createElement('div');
        lbRoot.id = 'orion-image-lightbox';
        lbRoot.className = 'orion-image-lightbox';
        lbRoot.setAttribute('role', 'dialog');
        lbRoot.setAttribute('aria-modal', 'true');
        lbRoot.setAttribute('aria-label', 'Image viewer');
        lbRoot.innerHTML = `
            <div class="orion-lb-topbar">
                <div class="orion-lb-sender">
                    <div id="orion-lb-avatar" class="orion-lb-avatar"></div>
                    <div class="orion-lb-meta">
                        <span id="orion-lb-sender-name" class="orion-lb-sender-name">Photo</span>
                        <span id="orion-lb-timestamp" class="orion-lb-timestamp"></span>
                    </div>
                </div>
                <div class="orion-lb-top-actions">
                    <button type="button" id="orion-lb-ocr-btn" class="orion-lb-icon-btn" title="Extract Text" aria-label="Extract Text" style="display: none;">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7V4h3"/><path d="M20 7V4h-3"/><path d="M4 17v3h3"/><path d="M20 17v3h-3"/><line x1="7" y1="12" x2="17" y2="12"/></svg>
                    </button>
                    <button type="button" id="orion-lb-share-btn" class="orion-lb-icon-btn" title="Share" aria-label="Share image">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>
                    </button>
                    <button type="button" id="orion-lb-gallery-btn" class="orion-lb-icon-btn" title="Save to Gallery" aria-label="Save to Gallery">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
                    </button>
                    <button type="button" id="orion-lb-download-btn" class="orion-lb-icon-btn" title="Download" aria-label="Download image">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                    </button>
                    <button type="button" id="orion-lb-close-btn" class="orion-lb-icon-btn" title="Close (Esc)" aria-label="Close image viewer">
                        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                    </button>
                </div>
            </div>
            <div id="orion-lb-stage" class="orion-lb-stage">
                <button type="button" id="orion-lb-prev-btn" class="orion-lb-nav-btn is-prev" aria-label="Previous image" title="Previous (Left arrow)">
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"/></svg>
                </button>
                <img id="orion-lb-img" class="orion-lb-img" referrerpolicy="no-referrer" alt="Shared image" draggable="false">
                <button type="button" id="orion-lb-next-btn" class="orion-lb-nav-btn is-next" aria-label="Next image" title="Next (Right arrow)">
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>
                </button>
            </div>
            <div class="orion-lb-bottombar">
                <span id="orion-lb-counter" class="orion-lb-counter" style="display: none;">1 / 1</span>
                <button type="button" id="orion-lb-zoom-pill" class="orion-lb-zoom-pill" style="display: none;" title="Reset zoom (0)">100%</button>
            </div>
        `;
        document.body.appendChild(lbRoot);
        bindLightboxEvents();
        return lbRoot;
    }

    function applyTransform(smooth = false, swipeOffsetX = 0) {
        const img = document.getElementById('orion-lb-img');
        const zoomPill = document.getElementById('orion-lb-zoom-pill');
        if (!img) return;
        img.style.transition = smooth ? 'transform 0.2s cubic-bezier(0.22, 1, 0.36, 1)' : 'none';
        const effectiveX = scale > 1.02 ? tx : swipeOffsetX;
        const effectiveY = scale > 1.02 ? ty : 0;
        img.style.transform = `translate3d(${effectiveX.toFixed(1)}px, ${effectiveY.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`;
        img.classList.toggle('is-zoomed', scale > 1.02);
        img.classList.toggle('is-dragging', isDragging);
        if (zoomPill) {
            if (scale > 1.03) {
                zoomPill.textContent = `${Math.round(scale * 100)}%`;
                zoomPill.style.display = 'inline-flex';
            } else {
                zoomPill.style.display = 'none';
            }
        }
    }

    function clampPan() {
        const img = document.getElementById('orion-lb-img');
        const stage = document.getElementById('orion-lb-stage');
        if (!img || !stage || scale <= 1.02) {
            tx = 0;
            ty = 0;
            return;
        }
        const stageRect = stage.getBoundingClientRect();
        const baseW = img.offsetWidth || stageRect.width;
        const baseH = img.offsetHeight || stageRect.height;
        const maxX = Math.max(0, (baseW * scale - stageRect.width) / 2 + 48);
        const maxY = Math.max(0, (baseH * scale - stageRect.height) / 2 + 48);
        tx = Math.max(-maxX, Math.min(maxX, tx));
        ty = Math.max(-maxY, Math.min(maxY, ty));
    }

    function resetZoom(smooth = true) {
        scale = 1;
        tx = 0;
        ty = 0;
        applyTransform(smooth, 0);
    }

    function zoomTo(targetScale, clientX = null, clientY = null, smooth = true) {
        const clamped = Math.max(1, Math.min(5, targetScale));
        if (clamped <= 1.03) {
            resetZoom(smooth);
            return;
        }
        const stage = document.getElementById('orion-lb-stage');
        if (stage && clientX !== null && clientY !== null) {
            const rect = stage.getBoundingClientRect();
            const dx = clientX - (rect.left + rect.width / 2);
            const dy = clientY - (rect.top + rect.height / 2);
            const ratio = clamped / scale;
            tx = dx - (dx - tx) * ratio;
            ty = dy - (dy - ty) * ratio;
        } else {
            const ratio = clamped / scale;
            tx *= ratio;
            ty *= ratio;
        }
        scale = clamped;
        clampPan();
        applyTransform(smooth, 0);
    }

    function renderCurrentSlide() {
        if (!lbItems.length) return;
        lbIndex = Math.max(0, Math.min(lbItems.length - 1, lbIndex));
        const item = lbItems[lbIndex];

        const img = document.getElementById('orion-lb-img');
        const avatarEl = document.getElementById('orion-lb-avatar');
        const nameEl = document.getElementById('orion-lb-sender-name');
        const tsEl = document.getElementById('orion-lb-timestamp');
        const counterEl = document.getElementById('orion-lb-counter');
        const prevBtn = document.getElementById('orion-lb-prev-btn');
        const nextBtn = document.getElementById('orion-lb-next-btn');

        resetZoom(false);

        if (img) {
            img.dataset.driveFallbackTried = '';
            img.referrerPolicy = 'no-referrer';
            img.setAttribute('referrerpolicy', 'no-referrer');
            img.onerror = () => {
                if (typeof window.handleDriveImgError === 'function') {
                    window.handleDriveImgError(img, item.rawUrl || item.url);
                }
            };
            img.src = item.url || item.rawUrl || '';
        }

        if (nameEl) nameEl.textContent = item.senderName || 'Photo';
        if (tsEl) {
            const tsLabel = item.timestampText || (item.timestamp ? formatSmartTimestamp(item.timestamp) : '');
            tsEl.textContent = tsLabel;
            tsEl.style.display = tsLabel ? 'block' : 'none';
        }
        if (avatarEl) {
            if (item.senderAvatar) {
                avatarEl.innerHTML = `<img src="${escapeHTML(item.senderAvatar)}" referrerpolicy="no-referrer" onerror="this.style.display='none'" alt="">`;
            } else {
                avatarEl.innerHTML = window.getOrionSvg ? window.getOrionSvg('user', 16) : '';
            }
        }

        const multi = lbItems.length > 1;
        if (counterEl) {
            counterEl.textContent = `${lbIndex + 1} / ${lbItems.length}`;
            counterEl.style.display = multi ? 'inline-flex' : 'none';
        }
        if (prevBtn) {
            prevBtn.style.display = multi ? 'inline-flex' : 'none';
            prevBtn.disabled = lbIndex <= 0;
        }
        if (nextBtn) {
            nextBtn.style.display = multi ? 'inline-flex' : 'none';
            nextBtn.disabled = lbIndex >= lbItems.length - 1;
        }
    }

    function stepSlide(delta) {
        if (lbItems.length <= 1) return;
        const nextIdx = lbIndex + delta;
        if (nextIdx < 0 || nextIdx >= lbItems.length) return;
        lbIndex = nextIdx;
        renderCurrentSlide();
    }

    function closeLightbox() {
        if (!lbRoot || !lbRoot.classList.contains('is-open')) return;
        lbRoot.classList.remove('is-open');
        resetZoom(false);
        const img = document.getElementById('orion-lb-img');
        if (img) img.src = '';
    }

    function collectChatFeedImageGallery(clickedImgEl, fallbackItem) {
        const cont = document.getElementById('messages-container');
        if (!cont) return { items: [fallbackItem], startIndex: 0 };
        const imgEls = Array.from(cont.querySelectorAll('.chat-embedded-image'));
        if (!imgEls.length) return { items: [fallbackItem], startIndex: 0 };

        const items = [];
        let startIndex = -1;
        imgEls.forEach((el) => {
            const wrap = el.closest('.msg-wrapper');
            const senderUid = wrap?.dataset?.senderId || '';
            const authorEl = wrap?.querySelector('.msg-author .author-name-text') || wrap?.querySelector('.msg-author');
            const senderName = el.dataset.senderName || authorEl?.textContent?.trim() || (senderUid ? currentChatMemberNames.get(senderUid) : '') || 'Photo';
            const rawAvatar = senderUid ? currentChatMemberPics.get(senderUid) : '';
            const domAvatar = wrap?.querySelector('.msg-avatar-img')?.getAttribute('src') || '';
            const senderAvatar = domAvatar || (rawAvatar ? window.toDisplayableDriveImageUrl(rawAvatar) : '');
            const tsVal = Number(wrap?.dataset?.timestamp || 0);
            const rawUrl = el.dataset.rawUrl || el.src;
            if (el === clickedImgEl) startIndex = items.length;
            items.push({
                url: el.src || window.toDisplayableDriveImageUrl(rawUrl),
                rawUrl,
                senderName,
                senderAvatar,
                timestamp: tsVal
            });
        });

        if (startIndex < 0) {
            startIndex = items.findIndex(i => i.url === fallbackItem.url || i.rawUrl === fallbackItem.rawUrl);
        }
        if (startIndex < 0) {
            items.unshift(fallbackItem);
            startIndex = 0;
        }
        return { items, startIndex };
    }

    function bindLightboxEvents() {
        const stage = document.getElementById('orion-lb-stage');
        const img = document.getElementById('orion-lb-img');
        const closeBtn = document.getElementById('orion-lb-close-btn');
        const downloadBtn = document.getElementById('orion-lb-download-btn');
        const galleryBtn = document.getElementById('orion-lb-gallery-btn');
        const shareBtn = document.getElementById('orion-lb-share-btn');
        const ocrBtn = document.getElementById('orion-lb-ocr-btn');
        if (ocrBtn && window.Orion?.native?.textRecognition?.isAvailable?.()) {
            ocrBtn.style.display = 'inline-flex';
        }
        ocrBtn?.addEventListener('click', (e) => {
            e.stopPropagation();
            const item = lbItems[lbIndex];
            if (!item) return;
            const targetUrl = item.rawUrl || item.url;
            if (typeof window.extractTextFromOrionImage === 'function') {
                window.extractTextFromOrionImage(targetUrl);
            }
        });
        const prevBtn = document.getElementById('orion-lb-prev-btn');
        const nextBtn = document.getElementById('orion-lb-next-btn');
        const zoomPill = document.getElementById('orion-lb-zoom-pill');

        closeBtn?.addEventListener('click', (e) => { e.stopPropagation(); closeLightbox(); });
        prevBtn?.addEventListener('click', (e) => { e.stopPropagation(); stepSlide(-1); });
        nextBtn?.addEventListener('click', (e) => { e.stopPropagation(); stepSlide(1); });
        zoomPill?.addEventListener('click', (e) => { e.stopPropagation(); resetZoom(true); });

        galleryBtn?.addEventListener('click', (e) => {
            e.stopPropagation();
            const item = lbItems[lbIndex];
            if (!item) return;
            const targetUrl = item.rawUrl || item.url;
            if (typeof window.saveOrionMediaToGallery === 'function') {
                window.saveOrionMediaToGallery(targetUrl, { isVideo: false });
            }
        });

        shareBtn?.addEventListener('click', (e) => {
            e.stopPropagation();
            const item = lbItems[lbIndex];
            if (!item) return;
            const targetUrl = item.rawUrl || item.url;
            if (typeof window.shareOrionContent === 'function') {
                window.shareOrionContent({ title: 'Shared from Orion', text: '', url: targetUrl });
            }
        });

        downloadBtn?.addEventListener('click', (e) => {
            e.stopPropagation();
            const item = lbItems[lbIndex];
            if (!item) return;
            const targetUrl = item.rawUrl || item.url;
            const driveId = typeof window.extractDriveFileId === 'function' ? window.extractDriveFileId(targetUrl) : null;
            const suggestedName = driveId
                ? `orion-photo-${driveId.slice(0, 10)}.jpg`
                : `orion-photo-${Date.now()}.jpg`;
            if (typeof window.downloadOrionFile === 'function') {
                window.downloadOrionFile(driveId || targetUrl, suggestedName);
            }
        });

        // Backdrop click closes lightbox
        lbRoot?.addEventListener('click', (e) => {
            if (didDrag) {
                didDrag = false;
                return;
            }
            if (e.target === lbRoot || e.target === stage) {
                closeLightbox();
            }
        });

        img?.addEventListener('click', (e) => {
            e.stopPropagation();
            if (didDrag) {
                setTimeout(() => { didDrag = false; }, 0);
            }
        });

        // Desktop wheel zoom
        stage?.addEventListener('wheel', (e) => {
            if (!lbRoot?.classList.contains('is-open')) return;
            e.preventDefault();
            const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
            zoomTo(scale * factor, e.clientX, e.clientY, false);
        }, { passive: false });

        // Desktop double-click zoom
        img?.addEventListener('dblclick', (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (scale > 1.05) resetZoom(true);
            else zoomTo(2.5, e.clientX, e.clientY, true);
        });

        // Desktop drag-to-pan when zoomed
        img?.addEventListener('mousedown', (e) => {
            if (e.button !== 0 || scale <= 1.02) return;
            e.preventDefault();
            isDragging = true;
            didDrag = false;
            dragStartX = e.clientX;
            dragStartY = e.clientY;
            dragOriginX = tx;
            dragOriginY = ty;
            applyTransform(false, 0);
        });

        window.addEventListener('mousemove', (e) => {
            if (!isDragging || !lbRoot?.classList.contains('is-open')) return;
            const dx = e.clientX - dragStartX;
            const dy = e.clientY - dragStartY;
            if (Math.abs(dx) > 4 || Math.abs(dy) > 4) didDrag = true;
            tx = dragOriginX + dx;
            ty = dragOriginY + dy;
            clampPan();
            applyTransform(false, 0);
        });

        window.addEventListener('mouseup', () => {
            if (!isDragging) return;
            isDragging = false;
            applyTransform(false, 0);
            if (didDrag) setTimeout(() => { didDrag = false; }, 0);
        });

        // Touch: pinch-to-zoom, drag-to-pan, double-tap zoom, and horizontal swipe navigation
        stage?.addEventListener('touchstart', (e) => {
            if (!lbRoot?.classList.contains('is-open')) return;
            if (e.touches.length === 2) {
                e.preventDefault();
                touchSwipeActive = false;
                isDragging = false;
                const dx = e.touches[0].clientX - e.touches[1].clientX;
                const dy = e.touches[0].clientY - e.touches[1].clientY;
                pinchStartDist = Math.hypot(dx, dy);
                pinchStartScale = scale;
            } else if (e.touches.length === 1) {
                if (scale > 1.02) {
                    isDragging = true;
                    didDrag = false;
                    touchSwipeActive = false;
                    dragStartX = e.touches[0].clientX;
                    dragStartY = e.touches[0].clientY;
                    dragOriginX = tx;
                    dragOriginY = ty;
                } else {
                    touchSwipeActive = true;
                    touchSwipeStartX = e.touches[0].clientX;
                    touchSwipeStartY = e.touches[0].clientY;
                    touchSwipeDeltaX = 0;
                }
            }
        }, { passive: false });

        stage?.addEventListener('touchmove', (e) => {
            if (!lbRoot?.classList.contains('is-open')) return;
            if (e.touches.length === 2 && pinchStartDist > 0) {
                e.preventDefault();
                const dx = e.touches[0].clientX - e.touches[1].clientX;
                const dy = e.touches[0].clientY - e.touches[1].clientY;
                const dist = Math.hypot(dx, dy);
                const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
                const midY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
                zoomTo(pinchStartScale * (dist / pinchStartDist), midX, midY, false);
            } else if (e.touches.length === 1 && isDragging && scale > 1.02) {
                e.preventDefault();
                const dx = e.touches[0].clientX - dragStartX;
                const dy = e.touches[0].clientY - dragStartY;
                if (Math.abs(dx) > 4 || Math.abs(dy) > 4) didDrag = true;
                tx = dragOriginX + dx;
                ty = dragOriginY + dy;
                clampPan();
                applyTransform(false, 0);
            } else if (e.touches.length === 1 && touchSwipeActive && scale <= 1.02 && lbItems.length > 1) {
                const dx = e.touches[0].clientX - touchSwipeStartX;
                const dy = e.touches[0].clientY - touchSwipeStartY;
                if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.2) {
                    e.preventDefault();
                    touchSwipeDeltaX = dx;
                    applyTransform(false, dx * 0.65);
                }
            }
        }, { passive: false });

        stage?.addEventListener('touchend', (e) => {
            if (!lbRoot?.classList.contains('is-open')) return;
            if (pinchStartDist > 0) {
                if (scale <= 1.03) resetZoom(true);
                pinchStartDist = 0;
            }
            if (isDragging) {
                isDragging = false;
                applyTransform(false, 0);
            }
            if (touchSwipeActive) {
                const finalDx = touchSwipeDeltaX;
                touchSwipeActive = false;
                touchSwipeDeltaX = 0;
                if (Math.abs(finalDx) > 48 && scale <= 1.02 && lbItems.length > 1) {
                    const dir = finalDx < 0 ? 1 : -1;
                    if ((dir > 0 && lbIndex < lbItems.length - 1) || (dir < 0 && lbIndex > 0)) {
                        stepSlide(dir);
                        return;
                    }
                }
                applyTransform(true, 0);
            }

            // Mobile double-tap zoom toggle (1x <-> 2.5x)
            if (e.changedTouches && e.changedTouches.length === 1 && e.touches.length === 0 && !didDrag) {
                const t = e.changedTouches[0];
                if (e.target === img) {
                    const now = Date.now();
                    const tapDist = Math.hypot(t.clientX - lastTapX, t.clientY - lastTapY);
                    if (now - lastTapAt < 300 && tapDist < 36) {
                        lastTapAt = 0;
                        if (scale > 1.05) resetZoom(true);
                        else zoomTo(2.5, t.clientX, t.clientY, true);
                    } else {
                        lastTapAt = now;
                        lastTapX = t.clientX;
                        lastTapY = t.clientY;
                    }
                }
            }
            if (didDrag) setTimeout(() => { didDrag = false; }, 0);
        });

        // Keyboard navigation inside lightbox (Escape handled by unified centralized Escape stack)
        document.addEventListener('keydown', (e) => {
            if (!lbRoot || !lbRoot.classList.contains('is-open')) return;
            if (e.key === 'ArrowLeft') {
                e.preventDefault();
                stepSlide(-1);
            } else if (e.key === 'ArrowRight') {
                e.preventDefault();
                stepSlide(1);
            } else if (e.key === '+' || e.key === '=') {
                e.preventDefault();
                zoomTo(scale * 1.25, null, null, true);
            } else if (e.key === '-') {
                e.preventDefault();
                zoomTo(scale / 1.25, null, null, true);
            } else if (e.key === '0') {
                e.preventDefault();
                resetZoom(true);
            }
        });
    }

    window.openOrionImageLightbox = function(options = {}) {
        if (typeof window.blurActiveInputForMedia === 'function') {
            window.blurActiveInputForMedia();
        } else {
            const msgInput = document.getElementById('message-input');
            if (msgInput && typeof msgInput.blur === 'function') msgInput.blur();
            if (document.activeElement && document.activeElement !== document.body && typeof document.activeElement.blur === 'function') {
                try { document.activeElement.blur(); } catch (_) {}
            }
        }
        ensureLightboxDom();
        if (lbRoot && !lbRoot.dataset.focusGuardBound) {
            lbRoot.dataset.focusGuardBound = '1';
            lbRoot.setAttribute('tabindex', '-1');
            lbRoot.addEventListener('focusin', (ev) => ev.stopPropagation(), true);
        }
        if (Array.isArray(options.items) && options.items.length > 0) {
            lbItems = options.items;
            lbIndex = Number.isFinite(options.startIndex) ? options.startIndex : 0;
        } else {
            const rawUrl = options.rawUrl || options.url || '';
            const displayUrl = options.displayUrl || (rawUrl ? window.toDisplayableDriveImageUrl(rawUrl) : '');
            const senderUid = options.senderUid || '';
            const rawAvatar = senderUid ? currentChatMemberPics.get(senderUid) : '';
            const fallbackItem = {
                url: displayUrl,
                rawUrl: rawUrl || displayUrl,
                senderName: options.senderName || 'Photo',
                senderAvatar: options.senderAvatar || (rawAvatar ? window.toDisplayableDriveImageUrl(rawAvatar) : ''),
                timestamp: options.timestamp || 0
            };
            const collected = collectChatFeedImageGallery(options.el || null, fallbackItem);
            lbItems = collected.items;
            lbIndex = collected.startIndex;
        }
        renderCurrentSlide();
        lbRoot.classList.add('is-open');
    };

    window.closeOrionImageLightbox = closeLightbox;
})();

// =========================================================================
// DISCORD-STYLE MINI PROFILE POPOVER (#orion-profile-popover)
// =========================================================================
(function initMiniProfilePopover() {
    let backdropEl = null;
    let popoverEl = null;
    let activeToken = 0;

    function ensureDom() {
        if (popoverEl && backdropEl) {
            // Always keep profile backdrop and card as direct siblings on document.body
            if (backdropEl.parentElement !== document.body) document.body.appendChild(backdropEl);
            if (popoverEl.parentElement !== document.body) document.body.appendChild(popoverEl);
            return;
        }
        backdropEl = document.createElement('div');
        backdropEl.id = 'orion-profile-popover-backdrop';
        backdropEl.className = 'orion-profile-backdrop';
        backdropEl.addEventListener('click', () => closePopover());

        popoverEl = document.createElement('div');
        popoverEl.id = 'orion-profile-popover';
        popoverEl.className = 'orion-profile-popover';
        popoverEl.setAttribute('role', 'dialog');
        popoverEl.setAttribute('aria-modal', 'true');
        popoverEl.setAttribute('aria-label', 'User Profile');
        popoverEl.addEventListener('click', (e) => e.stopPropagation());

        document.body.appendChild(backdropEl);
        document.body.appendChild(popoverEl);

        document.addEventListener('pointerdown', (e) => {
            if (!popoverEl || !popoverEl.classList.contains('is-open')) return;
            if (popoverEl.contains(e.target)) return;
            if (e.target.closest?.('.msg-avatar-img, .msg-avatar-fallback, .msg-author, .member-item')) return;
            closePopover();
        });
        window.addEventListener('resize', () => {
            if (popoverEl && popoverEl.classList.contains('is-open')) {
                positionPopover(null);
            }
        });
    }

    function positionPopover(anchorEl) {
        if (!popoverEl) return;
        const isMobile = window.innerWidth <= 768;
        popoverEl.classList.toggle('is-mobile-sheet', isMobile);
        if (isMobile) {
            popoverEl.style.left = '';
            popoverEl.style.top = '';
            return;
        }
        const popW = popoverEl.offsetWidth || 312;
        const popH = popoverEl.offsetHeight || 360;
        const pad = 12;
        let left = (window.innerWidth - popW) / 2;
        let top = (window.innerHeight - popH) / 2;

        if (anchorEl && anchorEl.getBoundingClientRect) {
            const rect = anchorEl.getBoundingClientRect();
            const isRightSidePanel = rect.left > window.innerWidth * 0.58;
            if (isRightSidePanel) {
                left = rect.left - popW - 12;
                if (left < pad) left = rect.right + 12;
            } else {
                left = rect.right + 12;
                if (left + popW > window.innerWidth - pad) {
                    left = rect.left - popW - 12;
                }
            }
            top = rect.top - 10;
        }

        left = Math.max(pad, Math.min(window.innerWidth - popW - pad, left));
        top = Math.max(pad, Math.min(window.innerHeight - popH - pad, top));
        popoverEl.style.left = `${Math.round(left)}px`;
        popoverEl.style.top = `${Math.round(top)}px`;
    }

    function closePopover() {
        activeToken++;
        if (backdropEl) backdropEl.classList.remove('is-open');
        if (popoverEl) {
            popoverEl.classList.remove('is-open');
            popoverEl.style.transform = '';
            popoverEl.style.transition = '';
            popoverEl.setAttribute('aria-hidden', 'true');
        }
    }

    async function sendQuickDmMessage(targetUid, targetName, rawText) {
        const txt = String(rawText || '').trim();
        const myUid = auth.currentUser?.uid;
        if (!myUid || !targetUid || !txt || targetUid === myUid) return false;

        if (!window.isGlobalAdmin?.() && window.isActiveMuteEntry?.(window.currentSystemMuteData)) {
            const reasonStr = window.currentSystemMuteData?.reason ? ` Reason: ${window.currentSystemMuteData.reason}` : '';
            showNotification(`You are system muted.${reasonStr}`, 'error');
            return false;
        }

        const dmChatId = myUid < targetUid ? `${myUid}_${targetUid}` : `${targetUid}_${myUid}`;
        const identityName = document.getElementById('current-user-name')?.innerText || auth.currentUser?.displayName || 'User';

        const initUpdates = {};
        initUpdates[`/chats/${dmChatId}/title`] = targetName || 'Direct Message';
        initUpdates[`/user_chats/${myUid}/${dmChatId}`] = true;
        initUpdates[`/user_chats/${targetUid}/${dmChatId}`] = true;
        initUpdates[`/members/${dmChatId}/${myUid}`] = true;
        initUpdates[`/members/${dmChatId}/${targetUid}`] = true;
        await update(ref(db), initUpdates);

        const localTs = typeof window.getServerTime === 'function' ? window.getServerTime() : Date.now();
        const msgRef = push(ref(db, `messages/${dmChatId}`));
        const payload = {
            sender_id: myUid,
            sender_name: identityName,
            text: txt,
            createdAt: serverTimestamp(),
            timestamp: localTs
        };
        await set(msgRef, payload);

        const previewTxt = formatChatPreviewText(txt);
        const lastMsg = previewTxt.length > 100 ? previewTxt.substring(0, 97) + '...' : previewTxt;
        const metaUpdates = {};
        metaUpdates[`/chats/${dmChatId}/last_message`] = lastMsg;
        metaUpdates[`/chats/${dmChatId}/timestamp`] = serverTimestamp();
        metaUpdates[`/unread/${targetUid}/${dmChatId}`] = true;
        await update(ref(db), metaUpdates).catch(() => {});

        get(ref(db, `users/${targetUid}/fcmToken`)).then((tokSnap) => {
            const tok = tokSnap.val();
            if (tok) {
                sendPushNotification(tok, identityName, lastMsg, {
                    chatId: dmChatId,
                    isDm: true,
                    recipientUid: targetUid,
                    rawText: txt
                });
            }
        }).catch(() => {});

        return { dmChatId, targetName };
    }

    function renderPopoverContent({ targetUid, userData, chatId, groupCreatorId, isTargetBeta, groupData, sysMuteData, targetMemberData, myMemberData, senderRole = null }) {
        if (!popoverEl) return;
        const myUid = auth.currentUser?.uid || '';
        const isSelf = myUid && targetUid === myUid;
        const displayName = getDisplayName(userData) || currentChatMemberNames.get(targetUid) || 'User';
        const rawPfp = userData?.profilePic || currentChatMemberPics.get(targetUid) || '';
        const pfp = rawPfp ? window.toDisplayableDriveImageUrl(rawPfp) : '';
        const rawStatus = String(userData?.status || '').toLowerCase();
        const isOnline = rawStatus === 'online';
        const isIdle = rawStatus === 'idle' || rawStatus === 'away';
        const presenceText = isOnline ? 'Online' : (isIdle ? 'Idle' : 'Offline');
        const presenceCls = isOnline ? 'online' : (isIdle ? 'idle' : 'offline');

        const isAdmin = userData?.isAdmin === true || String(userData?.isAdmin).toLowerCase() === 'true' || userData?.role === 'admin';
        const isPremium = typeof window.hasActivePremium === 'function'
            ? window.hasActivePremium(userData)
            : (isAdmin || userData?.type === 'Premium');
        const isUserVip = Boolean(
            userData?.vip === true || String(userData?.vip).toLowerCase() === 'true' ||
            userData?.isVip === true || String(userData?.isVip).toLowerCase() === 'true' ||
            String(userData?.role || '').toLowerCase() === 'vip' ||
            String(userData?.type || '').toLowerCase() === 'vip' ||
            (Array.isArray(userData?.badges) && userData.badges.some((b) => String(b).toLowerCase() === 'vip')) ||
            (userData?.badges && typeof userData.badges === 'object' && Boolean(userData.badges.vip))
        );
        const resolvedPlate = resolveNameplateId(userData?.nameplate || userNameplateCache.get(targetUid));
        const hasHat = Boolean(window.userHasSantaHat?.(targetUid, resolvedPlate));

        const chatInfo = chatId ? (allChatsStore.get(chatId) || (chatId === orionState.currentChatId ? orionState.currentChatData : null)) : null;
        const isGroupChat = Boolean(chatInfo ? (chatInfo.isGroup || chatInfo.isChannel) : (orionState.currentChatData?.isGroup || orionState.currentChatData?.isChannel));
        const groupId = chatInfo?.groupId || (chatId === orionState.currentChatId ? orionState.currentChatData?.groupId : null) || chatId;
        const resolvedCreatorId = groupCreatorId || chatInfo?.creatorId || groupData?.creatorId || groupData?.owner || groupData?.createdBy || null;
        const targetIsCreator = Boolean(resolvedCreatorId && targetUid === resolvedCreatorId);
        const targetRole = (isGroupChat
            ? (targetMemberData?.role || groupData?.roles?.[targetUid] || groupData?.members?.[targetUid]?.role || currentChatMemberBadges.get(targetUid) || senderRole)
            : null) || 'member';
        const groupRoleInfo = isGroupChat ? getGroupRoleInfo(targetRole) : null;

        // Custom Discord-style roles
        const assignedGroupRoles = (isGroupChat && groupId && typeof window.Orion?.getMemberRoleObjects === 'function')
            ? window.Orion.getMemberRoleObjects(groupId, targetUid, groupData)
            : [];
        const highestColoredRole = assignedGroupRoles.find((r) => r.color && r.color !== '#888888') || assignedGroupRoles[0] || null;
        const usernameColorStyle = highestColoredRole?.color ? ` style="color: ${escapeHTML(highestColoredRole.color)};"` : '';

        // Uniform badges row
        const badges = [];
        if (isAdmin) badges.push({ label: 'Admin', cls: 'is-admin' });
        else if (isGroupChat && targetIsCreator) badges.push({ label: 'Creator', cls: 'is-creator' });
        else if (isGroupChat && (targetRole === 'admin' || targetRole === 'owner')) badges.push({ label: 'Admin', cls: 'is-admin' });
        else if (isGroupChat && (targetRole === 'mod' || targetRole === 'moderator')) badges.push({ label: 'Mod', cls: 'is-mod' });
        else if (isGroupChat && groupRoleInfo && groupRoleInfo.badge) {
            badges.push({ label: groupRoleInfo.badge, cls: groupRoleInfo.id === 'vip' ? 'is-vip' : 'is-role', color: groupRoleInfo.color });
        }
        const hasVipGroupRole = Boolean(
            isGroupChat && (
                String(targetRole || '').toLowerCase() === 'vip' ||
                String(groupData?.members?.[targetUid]?.role || '').toLowerCase() === 'vip' ||
                String(targetMemberData?.badge || '').toLowerCase() === 'vip' ||
                assignedGroupRoles.some((r) => {
                    const rid = String(r?.id || '').toLowerCase();
                    const rname = String(r?.name || '').toLowerCase();
                    const rbadge = String(r?.badge || '').toLowerCase();
                    return rid === 'vip' || rname === 'vip' || rname.startsWith('vip ') || rbadge === 'vip';
                })
            )
        );
        if ((isUserVip || hasVipGroupRole) && !badges.some((b) => b.cls === 'is-vip')) {
            badges.push({ label: 'VIP', cls: 'is-vip' });
        }
        if (isPremium && !isAdmin) badges.push({ label: 'Premium', cls: 'is-premium' });
        if (isTargetBeta) badges.push({ label: 'BETA', cls: 'is-beta' });

        const badgesHtml = badges.map((b) => {
            const styleAttr = b.color ? ` style="border-color: ${escapeHTML(b.color)}55; color: ${escapeHTML(b.color)}; background: ${escapeHTML(b.color)}1f;"` : '';
            return `<span class="orion-pop-badge ${b.cls}"${styleAttr}>${escapeHTML(b.label)}</span>`;
        }).join('');

        // Overflow-proof Custom Status & Bio
        const hasActiveCs = typeof window.isOrionCustomStatusActive === 'function' && window.isOrionCustomStatusActive(userData?.customStatus);
        const customStatusHtml = hasActiveCs && typeof window.formatOrionCustomStatusHtml === 'function'
            ? `<div class="orion-pop-status-box">${window.formatOrionCustomStatusHtml(userData.customStatus, 'orion-pop-custom-status')}</div>`
            : '';

        const bioText = String(userData?.bio ?? userData?.description ?? '').trim();
        const bioHtml = bioText ? `<div class="orion-pop-bio">${escapeHTML(bioText.slice(0, 240))}</div>` : '';

        // Permission calculation using unified hasGroupPerm + hierarchy
        const canManageRoles = Boolean(isGroupChat && groupId && window.Orion?.hasGroupPerm?.(groupId, 'manage_roles', myUid));
        const outranksTarget = Boolean(!isSelf && isGroupChat && groupId && window.Orion?.canModerateTarget?.(groupId, targetUid, myUid));
        const canWarn = Boolean(outranksTarget && window.Orion?.hasGroupPerm?.(groupId, 'warn_members', myUid));
        const canMutePerm = Boolean(outranksTarget && window.Orion?.hasGroupPerm?.(groupId, 'mute_members', myUid));
        const canKick = Boolean(outranksTarget && window.Orion?.hasGroupPerm?.(groupId, 'kick_members', myUid));
        const canBan = Boolean(outranksTarget && window.Orion?.hasGroupPerm?.(groupId, 'ban_members', myUid));
        const canViewWarns = Boolean(isGroupChat && groupId && (
            isSelf ||
            window.Orion?.hasGroupPerm?.(groupId, 'warn_members', myUid) ||
            window.Orion?.hasGroupPerm?.(groupId, 'view_audit_log', myUid)
        ));

        const mVal = groupData?.mutedUsers?.[targetUid];
        const isMutedInGroup = Boolean(window.isActiveMuteEntry?.(mVal));
        const hasMemberMute = Boolean(targetMemberData && Number(targetMemberData.mutedUntil) > Date.now());
        const isSystemMuted = Boolean(window.isActiveMuteEntry?.(sysMuteData)) ||
            (isMutedInGroup && Boolean(window.isSystemMuteEntry?.(mVal))) ||
            (hasMemberMute && Boolean(window.isSystemMuteEntry?.(targetMemberData)));
        const isRegularMuted = (isMutedInGroup && !Boolean(window.isSystemMuteEntry?.(mVal))) ||
            (hasMemberMute && !Boolean(window.isSystemMuteEntry?.(targetMemberData)));
        const existingBan = (isGroupChat && groupId && typeof window.Orion?.getUserBanForChannel === 'function')
            ? window.Orion.getUserBanForChannel(groupId, null, targetUid)
            : null;

        // Collect all assignable group role definitions below viewer's position
        const allRoleDefs = [];
        if (isGroupChat && groupData?.roles && typeof groupData.roles === 'object') {
            for (const [rk, rv] of Object.entries(groupData.roles)) {
                if (rv && typeof rv === 'object' && rv.name) {
                    allRoleDefs.push({ id: rv.id || rk, ...rv });
                }
            }
            allRoleDefs.sort((a, b) => Number(b.position || 0) - Number(a.position || 0));
        }
        const myPos = (isGroupChat && groupId && typeof window.Orion?.getMemberRolePosition === 'function')
            ? window.Orion.getMemberRolePosition(groupId, myUid, groupData)
            : 0;
        const assignableRoles = allRoleDefs.filter((r) => window.isGlobalAdmin?.() || Number(r.position || 0) < myPos);

        // Inline ROLES section (groups only)
        const rolePillsHtml = assignedGroupRoles.map((r) => `
            <span class="orion-pop-role-pill" data-role-id="${escapeHTML(r.id)}" style="color:${escapeHTML(r.color || '#cbd5e1')}; border-color:${escapeHTML(r.color || '#94a3b8')}55; background:${escapeHTML(r.color || '#94a3b8')}1a;">
                <span class="orion-pop-role-dot" style="background:${escapeHTML(r.color || '#94a3b8')};"></span>
                <span>${escapeHTML(r.icon ? `${r.icon} ` : '')}${escapeHTML(r.name)}</span>
                ${canManageRoles ? `<button type="button" class="orion-pop-role-remove" data-remove-role="${escapeHTML(r.id)}" title="Remove role">×</button>` : ''}
            </span>
        `).join('');

        const rolesSectionHtml = (isGroupChat && (rolePillsHtml || canManageRoles || canViewWarns)) ? `
            <div class="orion-pop-section">
                <div class="orion-pop-section-label">ROLES</div>
                <div class="orion-pop-roles-wrap">
                    ${rolePillsHtml || `<span class="orion-pop-muted-inline">No roles</span>`}
                    ${canManageRoles ? `<button type="button" class="orion-pop-role-add-btn" id="orion-pop-role-add-toggle" title="Assign Role">+</button>` : ''}
                </div>
                ${canManageRoles ? `
                    <div class="orion-pop-role-dropdown" id="orion-pop-role-dropdown" hidden>
                        ${assignableRoles.length === 0
                            ? `<div class="orion-pop-dd-empty">No assignable roles yet.</div>`
                            : assignableRoles.map((r) => {
                                const checked = assignedGroupRoles.some((ar) => ar.id === r.id);
                                return `
                                    <label class="orion-pop-dd-item">
                                        <input type="checkbox" data-toggle-role-id="${escapeHTML(r.id)}" ${checked ? 'checked' : ''}>
                                        <span class="orion-pop-role-dot" style="background:${escapeHTML(r.color || '#94a3b8')};"></span>
                                        <span>${escapeHTML(r.icon ? `${r.icon} ` : '')}${escapeHTML(r.name)}</span>
                                    </label>
                                `;
                            }).join('')}
                    </div>
                ` : ''}
                <div class="orion-pop-warnings-slot"></div>
            </div>
        ` : '';

        // Streamlined Quick DM + 2-button Primary Row
        const isTargetBlocked = Boolean(!isSelf && window.Orion?.isUserBlocked?.(targetUid));
        const dmPairId = (!isSelf && myUid && targetUid)
            ? (myUid < targetUid ? `${myUid}_${targetUid}` : `${targetUid}_${myUid}`)
            : null;
        const quickDmHtml = !isSelf ? `
            ${isTargetBlocked ? `
                <div class="dm-blocked-bar" style="margin-bottom:8px;padding:7px 10px;font-size:12px;">
                    <span>You blocked ${escapeHTML(displayName)}.</span>
                </div>
            ` : `
                <form class="orion-pop-quick-dm-form" autocomplete="off">
                    <input type="text" class="orion-pop-quick-dm-input" placeholder="Message @${escapeHTML(displayName)}..." maxlength="500" aria-label="Message ${escapeHTML(displayName)}">
                    <button type="submit" class="orion-pop-quick-dm-send" aria-label="Send message" title="Send">➤</button>
                </form>
            `}
            <div class="orion-pop-cta-row">
                <button type="button" class="orion-pop-btn is-primary" data-pop-action="open-dm">${window.getOrionSvg?.('message', 14) || ''}<span>Open DM</span></button>
                <button type="button" class="orion-pop-btn" data-pop-action="full-profile">${window.getOrionSvg?.('user', 14) || ''}<span>Full Profile</span></button>
            </div>
            <div class="orion-pop-dm-actions-row">
                ${dmPairId ? `<button type="button" class="orion-pop-btn" data-pop-action="clear-dm" data-dm-id="${escapeHTML(dmPairId)}"><span>Clear Chat</span></button>` : ''}
                <button type="button" class="orion-pop-btn${isTargetBlocked ? '' : ' is-danger'}" data-pop-action="toggle-block">${window.getOrionSvg?.('ban', 13) || ''}<span>${isTargetBlocked ? 'Unblock' : 'Block'}</span></button>
            </div>
        ` : `
            <div class="orion-pop-cta-row is-single">
                <button type="button" class="orion-pop-btn is-primary" data-pop-action="full-profile">${window.getOrionSvg?.('user', 14) || ''}<span>Edit Profile</span></button>
            </div>
        `;

        // Dedicated Moderation Bar (4-column grid + inline quick-forms)
        const hasModButtons = Boolean(canWarn || canMutePerm || canKick || canBan);
        const modSectionHtml = hasModButtons ? `
            <div class="orion-pop-mod-section">
                <div class="orion-pop-section-label">MODERATION</div>
                <div class="orion-pop-mod-grid">
                    ${canWarn ? `<button type="button" class="orion-pop-mod-tile is-warn" data-mod-drawer="warn"><span>⚠️</span><span>Warn</span></button>` : ''}
                    ${canMutePerm ? `<button type="button" class="orion-pop-mod-tile is-mute" data-mod-drawer="mute"><span>${isRegularMuted ? '🔊' : '🔇'}</span><span>${isRegularMuted ? 'Unmute' : 'Mute'}</span></button>` : ''}
                    ${canKick ? `<button type="button" class="orion-pop-mod-tile is-kick" data-mod-drawer="kick"><span>👢</span><span>Kick</span></button>` : ''}
                    ${canBan ? `<button type="button" class="orion-pop-mod-tile is-ban" data-mod-drawer="ban"><span>${existingBan ? '✅' : '🚫'}</span><span>${existingBan ? 'Unban' : 'Ban'}</span></button>` : ''}
                </div>
                <div class="orion-pop-mod-drawer" id="orion-pop-mod-drawer" hidden></div>
            </div>
        ` : '';

        popoverEl.innerHTML = `
            <div class="orion-pop-banner">
                <span class="orion-nameplate-clip nameplate-bg" aria-hidden="true"></span>
                <button type="button" class="orion-pop-close-btn" aria-label="Close">×</button>
            </div>
            <div class="orion-pop-avatar-row">
                <div class="orion-pop-avatar-wrap avatar-wrap">
                    <div class="orion-pop-avatar">
                        ${pfp ? `<img src="${escapeHTML(pfp)}" alt="${escapeHTML(displayName)}" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)">` : `<span class="orion-ui-icon">${window.getOrionSvg?.('user', 28) || ''}</span>`}
                    </div>
                    ${hasHat ? window.getSantaHatSvgHtml?.() || '' : ''}
                    <span class="orion-pop-presence ${presenceCls}" title="${presenceText}"></span>
                </div>
                <span class="orion-pop-presence-pill ${presenceCls}">
                    <span class="orion-pop-presence-dot"></span>
                    <span>${presenceText}</span>
                </span>
            </div>
            <div class="orion-pop-body">
                <div class="orion-pop-name-row">
                    <strong class="orion-pop-username"${usernameColorStyle}>${escapeHTML(displayName)}</strong>
                </div>
                ${badgesHtml ? `<div class="orion-pop-badges">${badgesHtml}</div>` : ''}
                ${customStatusHtml}
                ${bioHtml}
                ${rolesSectionHtml}
                ${quickDmHtml}
                ${modSectionHtml}
            </div>
        `;

        if (window.innerWidth <= 768) {
            Orion.ensureSheetDragHandle?.(popoverEl);
            Orion.attachMobileSheetSwipeDismiss?.(popoverEl, closePopover, popoverEl);
        }
        const bannerEl = popoverEl.querySelector('.orion-pop-banner');
        if (bannerEl) {
            applyNameplateToElement(bannerEl, userData?.nameplate || userNameplateCache.get(targetUid), isPremium);
        }
        if (window.twemoji) window.twemoji.parse(popoverEl);

        // Close / Open DM / Full Profile
        popoverEl.querySelector('.orion-pop-close-btn')?.addEventListener('click', closePopover);
        popoverEl.querySelector('[data-pop-action="open-dm"]')?.addEventListener('click', () => {
            closePopover();
            if (myUid && targetUid && myUid !== targetUid) {
                startChatFn(myUid, targetUid, displayName);
            }
        });
        popoverEl.querySelector('[data-pop-action="full-profile"]')?.addEventListener('click', () => {
            closePopover();
            showUserProfile(targetUid, chatId, resolvedCreatorId);
        });
        popoverEl.querySelector('[data-pop-action="clear-dm"]')?.addEventListener('click', () => {
            const dId = dmPairId;
            closePopover();
            if (dId && typeof window.Orion?.clearDmChat === 'function') {
                window.Orion.clearDmChat(dId, displayName);
            }
        });
        popoverEl.querySelector('[data-pop-action="toggle-block"]')?.addEventListener('click', () => {
            closePopover();
            if (window.Orion?.isUserBlocked?.(targetUid)) {
                window.Orion.unblockUser?.(targetUid, displayName);
            } else {
                window.Orion.blockUser?.(targetUid, displayName);
            }
        });

        // Quick DM (stays in place & shows toast)
        const dmForm = popoverEl.querySelector('.orion-pop-quick-dm-form');
        const dmInput = popoverEl.querySelector('.orion-pop-quick-dm-input');
        const dmSendBtn = popoverEl.querySelector('.orion-pop-quick-dm-send');
        if (dmForm && dmInput) {
            dmForm.addEventListener('submit', async (e) => {
                e.preventDefault();
                const val = dmInput.value.trim();
                if (!val) return;
                dmInput.disabled = true;
                if (dmSendBtn) dmSendBtn.disabled = true;
                try {
                    await sendQuickDmMessage(targetUid, displayName, val);
                    dmInput.value = '';
                    showNotification(`Sent to @${displayName}`, 'success');
                } catch (err) {
                    console.error('[ProfilePopover] Quick DM failed:', err);
                    showNotification('Could not send DM.', 'error');
                } finally {
                    dmInput.disabled = false;
                    if (dmSendBtn) dmSendBtn.disabled = false;
                }
            });
        }

        // Inline Role Assignment Dropdown + One-Click Remove
        const roleAddToggle = popoverEl.querySelector('#orion-pop-role-add-toggle');
        const roleDropdown = popoverEl.querySelector('#orion-pop-role-dropdown');
        if (roleAddToggle && roleDropdown) {
            roleAddToggle.addEventListener('click', (e) => {
                e.stopPropagation();
                roleDropdown.hidden = !roleDropdown.hidden;
                requestAnimationFrame(() => positionPopover(popoverEl._lastAnchorEl));
            });
            roleDropdown.querySelectorAll('[data-toggle-role-id]').forEach((chk) => {
                chk.addEventListener('change', async () => {
                    const rid = chk.dataset.toggleRoleId;
                    if (!rid) return;
                    if (chk.checked) {
                        await set(ref(db, `groups/${groupId}/memberRoles/${targetUid}/${rid}`), true);
                    } else {
                        await remove(ref(db, `groups/${groupId}/memberRoles/${targetUid}/${rid}`));
                    }
                    // Refresh role pills live
                    if (!groupData.memberRoles) groupData.memberRoles = {};
                    if (!groupData.memberRoles[targetUid]) groupData.memberRoles[targetUid] = {};
                    if (chk.checked) groupData.memberRoles[targetUid][rid] = true;
                    else delete groupData.memberRoles[targetUid][rid];
                    renderPopoverContent({ targetUid, userData, chatId, groupCreatorId, isTargetBeta, groupData, sysMuteData, targetMemberData, myMemberData, senderRole });
                });
            });
        }
        popoverEl.querySelectorAll('[data-remove-role]').forEach((btn) => {
            btn.addEventListener('click', async (e) => {
                e.stopPropagation();
                const rid = btn.dataset.removeRole;
                if (!rid) return;
                await remove(ref(db, `groups/${groupId}/memberRoles/${targetUid}/${rid}`));
                if (groupData?.memberRoles?.[targetUid]) delete groupData.memberRoles[targetUid][rid];
                renderPopoverContent({ targetUid, userData, chatId, groupCreatorId, isTargetBeta, groupData, sysMuteData, targetMemberData, myMemberData, senderRole });
            });
        });

        // Warnings expandable pill (async)
        if (canViewWarns && typeof window.Orion?.getMemberWarnings === 'function') {
            window.Orion.getMemberWarnings(groupId, targetUid).then((warns) => {
                const wSlot = popoverEl.querySelector('.orion-pop-warnings-slot');
                if (!wSlot || !warns.length) return;
                wSlot.innerHTML = `
                    <details class="orion-pop-warn-details">
                        <summary class="orion-pop-warn-pill">⚠️ ${warns.length} Warning${warns.length === 1 ? '' : 's'}</summary>
                        <div class="orion-pop-warn-list">
                            ${warns.map((w) => `
                                <div class="orion-pop-warn-item">
                                    <div>
                                        <strong>${escapeHTML(w.reason || 'Rule violation')}</strong>
                                        <span>${escapeHTML(w.byName || 'Mod')} · ${new Date(Number(w.timestamp || 0)).toLocaleDateString()}</span>
                                    </div>
                                    ${window.Orion?.hasGroupPerm?.(groupId, 'warn_members', myUid) ? `<button type="button" class="orion-pop-warn-clear" data-clear-warn="${escapeHTML(w.id)}">Clear</button>` : ''}
                                </div>
                            `).join('')}
                        </div>
                    </details>
                `;
                wSlot.querySelectorAll('[data-clear-warn]').forEach((btn) => {
                    btn.addEventListener('click', async (ev) => {
                        ev.stopPropagation();
                        const wid = btn.dataset.clearWarn;
                        const ok = await window.Orion.clearMemberWarning?.(groupId, targetUid, wid);
                        if (ok) btn.closest('.orion-pop-warn-item')?.remove();
                    });
                });
            }).catch(() => {});
        }

        // Inline Moderation Quick-Forms (zero browser prompt())
        const drawerEl = popoverEl.querySelector('#orion-pop-mod-drawer');
        let activeDrawer = null;
        const openModDrawer = (kind) => {
            if (!drawerEl) return;
            if (activeDrawer === kind) {
                drawerEl.hidden = true;
                activeDrawer = null;
                popoverEl.querySelectorAll('[data-mod-drawer]').forEach((b) => b.classList.remove('active'));
                return;
            }
            activeDrawer = kind;
            popoverEl.querySelectorAll('[data-mod-drawer]').forEach((b) => b.classList.toggle('active', b.dataset.modDrawer === kind));
            drawerEl.hidden = false;

            if (kind === 'warn') {
                drawerEl.innerHTML = `
                    <div class="orion-pop-drawer-chips">
                        ${['Spam', 'Disrespect', 'Off-topic'].map((r) => `<button type="button" class="orion-pop-dchip" data-dchip="${r}">${r}</button>`).join('')}
                    </div>
                    <input type="text" class="orion-pop-drawer-input" id="orion-pop-warn-inp" placeholder="Custom warning reason...">
                    <button type="button" class="orion-pop-drawer-submit is-warn" id="orion-pop-warn-go">Send Warning</button>
                `;
                const inp = drawerEl.querySelector('#orion-pop-warn-inp');
                drawerEl.querySelectorAll('[data-dchip]').forEach((c) => {
                    c.addEventListener('click', () => { if (inp) inp.value = c.dataset.dchip; });
                });
                drawerEl.querySelector('#orion-pop-warn-go')?.addEventListener('click', async () => {
                    const ok = await window.Orion.issueMemberWarning?.(groupId, targetUid, inp?.value || 'Rule violation');
                    if (ok) closePopover();
                });
            } else if (kind === 'mute') {
                if (isRegularMuted) {
                    drawerEl.innerHTML = `
                        <div class="orion-pop-drawer-note">This member is currently muted.</div>
                        <button type="button" class="orion-pop-drawer-submit is-mute" id="orion-pop-unmute-go">Unmute Member</button>
                    `;
                    drawerEl.querySelector('#orion-pop-unmute-go')?.addEventListener('click', async () => {
                        await window.unmuteUser?.(groupId, targetUid, chatId);
                        closePopover();
                    });
                } else {
                    let selectedMin = 15;
                    drawerEl.innerHTML = `
                        <div class="orion-pop-drawer-chips">
                            ${[['5m', 5], ['15m', 15], ['1h', 60], ['24h', 1440], ['Perm', 525600]].map(([lbl, min]) => `<button type="button" class="orion-pop-dchip${min === 15 ? ' active' : ''}" data-dur-min="${min}">${lbl}</button>`).join('')}
                        </div>
                        <input type="text" class="orion-pop-drawer-input" id="orion-pop-mute-reason" placeholder="Optional reason...">
                        <button type="button" class="orion-pop-drawer-submit is-mute" id="orion-pop-mute-go">Confirm Mute</button>
                    `;
                    drawerEl.querySelectorAll('[data-dur-min]').forEach((b) => {
                        b.addEventListener('click', () => {
                            selectedMin = Number(b.dataset.durMin || 15);
                            drawerEl.querySelectorAll('[data-dur-min]').forEach((x) => x.classList.remove('active'));
                            b.classList.add('active');
                        });
                    });
                    drawerEl.querySelector('#orion-pop-mute-go')?.addEventListener('click', async () => {
                        const r = drawerEl.querySelector('#orion-pop-mute-reason')?.value || 'Muted by moderator';
                        await applyMute(chatId, targetUid, selectedMin, r, targetMemberData);
                        closePopover();
                    });
                }
            } else if (kind === 'kick') {
                drawerEl.innerHTML = `
                    <input type="text" class="orion-pop-drawer-input" id="orion-pop-kick-reason" placeholder="Optional kick reason...">
                    <button type="button" class="orion-pop-drawer-submit is-kick" id="orion-pop-kick-go">Confirm Kick</button>
                `;
                drawerEl.querySelector('#orion-pop-kick-go')?.addEventListener('click', async () => {
                    await removeMemberFromGroup(chatId, targetUid);
                    closePopover();
                });
            } else if (kind === 'ban') {
                if (existingBan) {
                    drawerEl.innerHTML = `
                        <div class="orion-pop-drawer-note">Banned from group: ${escapeHTML(existingBan.reason || 'No reason')}</div>
                        <button type="button" class="orion-pop-drawer-submit is-ban" id="orion-pop-unban-go">Unban</button>
                    `;
                    drawerEl.querySelector('#orion-pop-unban-go')?.addEventListener('click', async () => {
                        await window.Orion.unbanMemberFromScope?.(groupId, targetUid, null);
                        closePopover();
                    });
                } else {
                    let banDurMs = 0;
                    drawerEl.innerHTML = `
                        <div class="orion-pop-drawer-chips">
                            ${[['1h', 3600000], ['24h', 86400000], ['7d', 604800000], ['Permanent', 0]].map(([lbl, ms]) => `<button type="button" class="orion-pop-dchip${ms === 0 ? ' active' : ''}" data-bdur-ms="${ms}">${lbl}</button>`).join('')}
                        </div>
                        <input type="text" class="orion-pop-drawer-input" id="orion-pop-ban-reason" placeholder="Optional ban reason...">
                        <button type="button" class="orion-pop-drawer-submit is-ban" id="orion-pop-ban-go">Confirm Ban</button>
                    `;
                    drawerEl.querySelectorAll('[data-bdur-ms]').forEach((b) => {
                        b.addEventListener('click', () => {
                            banDurMs = Number(b.dataset.bdurMs || 0);
                            drawerEl.querySelectorAll('[data-bdur-ms]').forEach((x) => x.classList.remove('active'));
                            b.classList.add('active');
                        });
                    });
                    drawerEl.querySelector('#orion-pop-ban-go')?.addEventListener('click', async () => {
                        const r = drawerEl.querySelector('#orion-pop-ban-reason')?.value || 'Banned by moderator';
                        await window.Orion.banMemberFromScope?.({
                            groupId,
                            channelId: null,
                            targetUid,
                            targetName: displayName,
                            reason: r,
                            durationMs: banDurMs
                        });
                        closePopover();
                    });
                }
            }
            requestAnimationFrame(() => positionPopover(popoverEl._lastAnchorEl));
        };

        popoverEl.querySelectorAll('[data-mod-drawer]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                openModDrawer(btn.dataset.modDrawer);
            });
        });
    }

    window.openMiniProfilePopover = async function({ targetUid, anchorEl = null, chatId = null, groupCreatorId = null, senderRole = null } = {}) {
        if (!targetUid || targetUid === 'system') return;
        // Unified User Profile modal — skip redundant mini-popover -> Full Profile two-step
        if (typeof closePopover === 'function') closePopover();
        if (typeof showUserProfile === 'function') {
            return showUserProfile(targetUid, chatId || orionState.currentChatId, groupCreatorId || orionState.currentChatCreatorId || null);
        }
        return;
        ensureDom();
        // Also ensure direct body mounting before displaying on mobile/desktop
        if (backdropEl && backdropEl.parentElement !== document.body) document.body.appendChild(backdropEl);
        if (popoverEl && popoverEl.parentElement !== document.body) document.body.appendChild(popoverEl);
        Orion.closeAllMobileOverlays?.('orion-profile-popover');
        if (window.innerWidth <= 768 && typeof Orion.fn?.dismissKeyboard === 'function') {
            Orion.fn.dismissKeyboard();
        }
        if (popoverEl) popoverEl._lastAnchorEl = anchorEl;
        Orion.pushMobileNavState?.('orion-profile-popover');
        const token = ++activeToken;

        const cachedName = currentChatMemberNames.get(targetUid) || 'Loading...';
        const cachedPic = currentChatMemberPics.get(targetUid) || '';
        renderPopoverContent({
            targetUid,
            userData: {
                username: cachedName,
                profilePic: cachedPic,
                nameplate: userNameplateCache.get(targetUid) || 'none'
            },
            chatId: chatId || orionState.currentChatId,
            groupCreatorId: groupCreatorId || orionState.currentChatCreatorId,
            isTargetBeta: false,
            groupData: window.currentActiveGroupData || null,
            sysMuteData: null,
            targetMemberData: orionState.currentChatMemberData?.[targetUid] || null,
            myMemberData: orionState.currentChatMemberData?.[auth.currentUser?.uid] || null,
            senderRole
        });

        backdropEl.classList.add('is-open');
        popoverEl.classList.add('is-open');
        popoverEl.setAttribute('aria-hidden', 'false');
        requestAnimationFrame(() => positionPopover(anchorEl));

        try {
            const resolvedChatId = chatId || orionState.currentChatId;
            const chatInfo = resolvedChatId ? (allChatsStore.get(resolvedChatId) || orionState.currentChatData) : null;
            const groupId = chatInfo?.groupId || resolvedChatId;
            const myUid = auth.currentUser?.uid || '';

            const [uSnap, bOk, gSnap, sysSnap, mSnap] = await Promise.all([
                get(ref(db, `users/${targetUid}`)),
                isUserBetaOrAdmin(targetUid).catch(() => false),
                groupId && (chatInfo?.isGroup || chatInfo?.isChannel) ? get(ref(db, `groups/${groupId}`)).catch(() => null) : Promise.resolve(null),
                myUid !== targetUid ? get(ref(db, `systemMutes/${targetUid}`)).catch(() => null) : Promise.resolve(null),
                resolvedChatId && !orionState.currentChatMemberData?.[targetUid] ? get(ref(db, `members/${resolvedChatId}`)).catch(() => null) : Promise.resolve(null)
            ]);

            if (token !== activeToken) return;
            const userData = uSnap.val();
            if (!userData) return;
            if (typeof window.cacheOrionUserProfile === 'function') {
                window.cacheOrionUserProfile(targetUid, userData);
            }
            const resolvedPlate = resolveNameplateId(userData.nameplate);
            userNameplateCache.set(targetUid, resolvedPlate);

            const membersMap = mSnap?.val?.() || orionState.currentChatMemberData || {};
            const hydratedGroupData = gSnap?.exists?.() ? gSnap.val() : (window.currentActiveGroupData || null);
            renderPopoverContent({
                targetUid,
                userData,
                chatId: resolvedChatId,
                groupCreatorId: groupCreatorId || orionState.currentChatCreatorId,
                isTargetBeta: Boolean(bOk),
                groupData: hydratedGroupData,
                sysMuteData: sysSnap?.exists?.() ? sysSnap.val() : null,
                targetMemberData: membersMap[targetUid] || null,
                myMemberData: membersMap[myUid] || null,
                senderRole
            });
            requestAnimationFrame(() => positionPopover(anchorEl));
        } catch (err) {
            console.warn('[ProfilePopover] Hydration failed:', err);
        }
    };

    window.closeMiniProfilePopover = closePopover;
    window.isMiniProfilePopoverOpen = () => Boolean(popoverEl && popoverEl.classList.contains('is-open'));
})();

// =========================================================================
// GLOBAL QUICK-SWITCHER (Ctrl+K / Cmd+K) (#orion-quick-switcher)
// =========================================================================
(function initOrionQuickSwitcher() {
    let overlayEl = null;
    let inputEl = null;
    let resultsEl = null;
    let items = [];
    let activeIndex = 0;

    function ensureDom() {
        if (overlayEl) return;
        overlayEl = document.createElement('div');
        overlayEl.id = 'orion-quick-switcher';
        overlayEl.className = 'orion-qs-overlay';
        overlayEl.setAttribute('aria-hidden', 'true');
        overlayEl.innerHTML = `
            <div class="orion-qs-dialog" role="dialog" aria-modal="true" aria-label="Quick Switcher">
                <div class="orion-qs-input-row">
                    <span class="orion-qs-search-ico orion-ui-icon">${window.getOrionSvg ? window.getOrionSvg('search', 16) : ''}</span>
                    <input type="text" id="orion-qs-input" placeholder="Search DMs, groups, channels, or voice rooms..." autocomplete="off" spellcheck="false">
                    <kbd class="orion-qs-esc-kbd">ESC</kbd>
                </div>
                <div id="orion-qs-results" class="orion-qs-results" role="listbox"></div>
                <div class="orion-qs-footer">
                    <span><kbd>↑</kbd><kbd>↓</kbd> Navigate</span>
                    <span><kbd>↵</kbd> Open / Join</span>
                    <span><kbd>Esc</kbd> Close</span>
                </div>
            </div>
        `;
        document.body.appendChild(overlayEl);

        inputEl = overlayEl.querySelector('#orion-qs-input');
        resultsEl = overlayEl.querySelector('#orion-qs-results');

        overlayEl.addEventListener('click', (e) => {
            if (e.target === overlayEl) closeSwitcher();
        });
        overlayEl.querySelector('.orion-qs-esc-kbd')?.addEventListener('click', () => closeSwitcher());

        inputEl.addEventListener('input', () => {
            activeIndex = 0;
            renderResults(inputEl.value);
        });

        inputEl.addEventListener('keydown', (e) => {
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                if (items.length > 0) {
                    activeIndex = (activeIndex + 1) % items.length;
                    syncActiveRow();
                }
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                if (items.length > 0) {
                    activeIndex = (activeIndex - 1 + items.length) % items.length;
                    syncActiveRow();
                }
            } else if (e.key === 'Enter') {
                e.preventDefault();
                const chosen = items[activeIndex];
                if (chosen) {
                    closeSwitcher();
                    chosen.run();
                }
            }
        });
    }

    function syncActiveRow() {
        if (!resultsEl) return;
        const rows = resultsEl.querySelectorAll('.orion-qs-item');
        rows.forEach((row, i) => row.classList.toggle('is-active', i === activeIndex));
        rows[activeIndex]?.scrollIntoView({ block: 'nearest' });
    }

    function resolveChatTitle(chatId, chat) {
        const linkEl = document.getElementById(`link-${chatId}`);
        const domTitle = linkEl ? linkEl.querySelector('.chat-info strong')?.textContent?.trim() : '';
        if (domTitle) return domTitle;
        if (chatId === 'channel_orion_updates') return 'Orion Updates';
        if (chatId === 'channel_bug_reports') return 'Bugs & Suggestions';
        if (isSavedMessagesChatId(chatId)) return 'Saved Messages';
        return chat?.title || chat?.name || 'Chat';
    }

    function buildEntries(queryStr) {
        const q = String(queryStr || '').trim().toLowerCase();
        const canBeta = Boolean(Orion.isBetaUser?.());
        const out = [];

        // 1. Conversations (DMs, Groups, Group Text Channels, System Channels, Saved Messages)
        Array.from(allChatsStore.entries()).forEach(([chatId, chat]) => {
            if (isBetaChatOrGroup(chatId, chat) && !canBeta) return;
            const title = resolveChatTitle(chatId, chat);
            const isSaved = isSavedMessagesChatId(chatId);
            const isSys = !isSaved && (chat?.isChannel === true || chat?.type === 'channel' || chat?.isSystem === true || isSystemChannelId(chatId));
            const isGroupChan = !isSaved && !isSys && Boolean(chat?.groupId);
            const isStandaloneGroup = !isSaved && !isSys && !isGroupChan && chat?.isGroup === true;
            const groupName = chat?.groupTitle || '';

            const isUnread = Boolean(
                !isSaved && (
                    chat?.isUnread ||
                    orionState.globalUnreadMap?.[chatId] ||
                    window.unreadChatIds?.has(chatId) ||
                    localPendingUnreadChatIds?.has(chatId) ||
                    Number(chat?.mentionCount || 0) > 0
                )
            );
            const mentionCount = Number(chat?.mentionCount || 0);
            const kind = isSaved
                ? 'Saved'
                : (isSys ? 'System' : (isGroupChan ? (groupName || 'Channel') : (isStandaloneGroup ? 'Group' : 'DM')));
            const iconName = isSaved ? 'bookmark' : (isSys ? 'megaphone' : (isGroupChan ? 'hash' : (isStandaloneGroup ? 'users' : 'message')));
            const searchHay = `${title} ${groupName} ${kind}`.toLowerCase();
            if (q && !searchHay.includes(q)) return;

            out.push({
                type: 'chat',
                id: chatId,
                title,
                subtitle: isGroupChan && groupName ? groupName : kind,
                badge: isUnread ? (mentionCount > 0 ? `${mentionCount} @` : 'Unread') : kind,
                isUnread,
                mentionCount,
                isActiveChat: chatId === orionState.currentChatId,
                timestamp: Number(chat?.timestamp || 0),
                icon: window.getOrionSvg ? window.getOrionSvg(iconName, 15) : '',
                run: () => openChatFn(chatId, title)
            });
        });

        // 2. Active Voice Channels
        const voiceChannels = window.OrionVoice?.getAllVoiceChannelsForSwitcher?.() || [];
        voiceChannels.forEach((vc) => {
            if (vc.groupId === BETA_TESTS_GROUP_ID && !canBeta) return;
            const searchHay = `${vc.name} ${vc.groupTitle} voice`.toLowerCase();
            if (q && !searchHay.includes(q)) return;
            out.push({
                type: 'voice',
                id: vc.roomId,
                title: vc.name,
                subtitle: vc.groupTitle || 'Voice Channel',
                badge: vc.count > 0 ? `${vc.count} in voice` : 'Voice',
                isUnread: false,
                isVoiceLive: vc.count > 0,
                isActiveVoice: vc.isActive,
                timestamp: vc.count > 0 ? Date.now() : 0,
                icon: window.getOrionSvg ? window.getOrionSvg('volume2', 15) : '',
                run: () => {
                    window.OrionVoice?.joinVoiceRoom?.(vc.roomId, null, {
                        isDm: false,
                        isVoiceChannel: true,
                        groupId: vc.groupId,
                        vcId: vc.vcId,
                        channelName: vc.name,
                        maxMembers: vc.maxMembers
                    });
                }
            });
        });

        out.sort((a, b) => {
            if (!q) {
                if (a.isUnread !== b.isUnread) return a.isUnread ? -1 : 1;
                if (a.type === 'voice' && a.isVoiceLive && !(b.type === 'voice' && b.isVoiceLive)) return -1;
                if (b.type === 'voice' && b.isVoiceLive && !(a.type === 'voice' && a.isVoiceLive)) return 1;
                if (a.timestamp !== b.timestamp) return b.timestamp - a.timestamp;
            } else {
                const aStarts = a.title.toLowerCase().startsWith(q);
                const bStarts = b.title.toLowerCase().startsWith(q);
                if (aStarts !== bStarts) return aStarts ? -1 : 1;
                if (a.isUnread !== b.isUnread) return a.isUnread ? -1 : 1;
            }
            return a.title.localeCompare(b.title);
        });

        return out.slice(0, 40);
    }

    function renderResults(queryStr) {
        if (!resultsEl) return;
        items = buildEntries(queryStr);
        if (activeIndex >= items.length) activeIndex = 0;

        resultsEl.innerHTML = '';
        if (items.length === 0) {
            resultsEl.innerHTML = '<div class="orion-qs-empty">No matching chats, channels, or voice rooms.</div>';
            return;
        }

        const q = String(queryStr || '').trim();
        let insertedUnreadHeader = false;
        let insertedMainHeader = false;

        items.forEach((item, idx) => {
            if (!q && item.isUnread && !insertedUnreadHeader) {
                insertedUnreadHeader = true;
                const sec = document.createElement('div');
                sec.className = 'orion-qs-section';
                sec.textContent = 'Unread';
                resultsEl.appendChild(sec);
            } else if (!q && !item.isUnread && !insertedMainHeader) {
                insertedMainHeader = true;
                const sec = document.createElement('div');
                sec.className = 'orion-qs-section';
                sec.textContent = 'Conversations & Voice';
                resultsEl.appendChild(sec);
            }

            const row = document.createElement('button');
            row.type = 'button';
            row.className = 'orion-qs-item' +
                (idx === activeIndex ? ' is-active' : '') +
                (item.isUnread ? ' is-unread' : '') +
                (item.isVoiceLive ? ' is-voice-live' : '');
            row.setAttribute('role', 'option');
            row.setAttribute('aria-selected', idx === activeIndex ? 'true' : 'false');
            row.innerHTML = `
                <span class="orion-qs-item-left">
                    <span class="orion-qs-item-ico orion-ui-icon">${item.icon}</span>
                    <span class="orion-qs-item-text">
                        <span class="orion-qs-item-title">${escapeHTML(item.title)}</span>
                        ${item.subtitle && item.subtitle !== item.badge ? `<span class="orion-qs-item-sub">${escapeHTML(item.subtitle)}</span>` : ''}
                    </span>
                </span>
                <span class="orion-qs-item-meta">${item.isUnread ? '<span class="orion-qs-unread-dot" aria-hidden="true"></span>' : ''}${escapeHTML(item.badge)}</span>
            `;
            row.addEventListener('mouseenter', () => {
                activeIndex = idx;
                syncActiveRow();
            });
            row.addEventListener('click', () => {
                closeSwitcher();
                item.run();
            });
            resultsEl.appendChild(row);
        });
    }

    function openSwitcher() {
        const appEl = document.getElementById('app-container');
        if (!appEl || appEl.style.display === 'none') return;
        ensureDom();
        activeIndex = 0;
        inputEl.value = '';
        renderResults('');
        overlayEl.classList.add('is-open');
        overlayEl.setAttribute('aria-hidden', 'false');
        requestAnimationFrame(() => inputEl.focus());
    }

    function closeSwitcher() {
        if (!overlayEl) return;
        overlayEl.classList.remove('is-open');
        overlayEl.setAttribute('aria-hidden', 'true');
    }

    window.openOrionQuickSwitcher = openSwitcher;
    window.closeOrionQuickSwitcher = closeSwitcher;
    window.isOrionQuickSwitcherOpen = () => Boolean(overlayEl && overlayEl.classList.contains('is-open'));
})();

/* ============================================================================
 * RECENT EMOJIS & RECENT STICKERS (localStorage)
 * ========================================================================== */
(function initRecentEmojisAndStickers() {
    const RECENT_EMOJIS_KEY = 'orion_recent_emojis';
    const RECENT_STICKERS_KEY = 'orion_recent_stickers';
    const MAX_RECENT_EMOJIS = 24;
    const MAX_RECENT_STICKERS = 16;

    function readJsonArray(key) {
        try {
            const raw = localStorage.getItem(key);
            if (!raw) return [];
            const parsed = JSON.parse(raw);
            return Array.isArray(parsed) ? parsed : [];
        } catch (_) {
            return [];
        }
    }

    function writeJsonArray(key, arr) {
        try {
            localStorage.setItem(key, JSON.stringify(arr));
        } catch (_) {}
    }

    function getRecentEmojis() {
        return readJsonArray(RECENT_EMOJIS_KEY).filter((x) => typeof x === 'string' && x.trim().length > 0).slice(0, MAX_RECENT_EMOJIS);
    }

    function addRecentEmoji(emoji) {
        const clean = String(emoji || '').trim();
        if (!clean || clean.startsWith('stk_')) return;
        const list = getRecentEmojis().filter((e) => e !== clean);
        list.unshift(clean);
        writeJsonArray(RECENT_EMOJIS_KEY, list.slice(0, MAX_RECENT_EMOJIS));
    }

    function getRecentStickers() {
        return readJsonArray(RECENT_STICKERS_KEY)
            .filter((s) => s && typeof s === 'object' && (s.id || s.url))
            .slice(0, MAX_RECENT_STICKERS);
    }

    function addRecentSticker(sticker) {
        if (!sticker || typeof sticker !== 'object') return;
        const id = String(sticker.id || sticker.stickerId || '').trim();
        const url = String(sticker.url || sticker.storagePath || sticker.thumbUrl || '').trim();
        if (!id && !url) return;
        const entry = {
            id: id || '',
            packId: String(sticker.packId || '').trim(),
            url,
            thumbUrl: String(sticker.thumbUrl || '').trim(),
            label: String(sticker.label || sticker.name || 'Sticker').trim()
        };
        const list = getRecentStickers().filter((item) => {
            if (entry.id && item.id) return item.id !== entry.id;
            return item.url !== entry.url;
        });
        list.unshift(entry);
        writeJsonArray(RECENT_STICKERS_KEY, list.slice(0, MAX_RECENT_STICKERS));
    }

    window.getRecentEmojis = getRecentEmojis;
    window.addRecentEmoji = addRecentEmoji;
    window.getRecentStickers = getRecentStickers;
    window.addRecentSticker = addRecentSticker;
    window.Orion = window.Orion || {};
    window.Orion.recents = {
        getEmojis: getRecentEmojis,
        addEmoji: addRecentEmoji,
        getStickers: getRecentStickers,
        addSticker: addRecentSticker
    };
})();

/* ============================================================================
 * CUSTOMIZABLE DOUBLE-TAP MESSAGE REACTION (Emoji or Sticker, RTDB-synced)
 * ========================================================================== */
(function initDoubleTapReactionSystem() {
    const STORAGE_KEY = 'orion_double_tap_reaction';
    const DEFAULT_REACTION = Object.freeze({ type: 'emoji', value: '👍' });
    let currentReaction = null;
    let rtdbUnsub = null;

    function normalizeReaction(raw) {
        if (!raw) return { ...DEFAULT_REACTION };
        if (typeof raw === 'string') {
            const s = raw.trim();
            if (!s) return { ...DEFAULT_REACTION };
            return { type: 'emoji', value: s };
        }
        if (typeof raw === 'object') {
            if (raw.type === 'sticker' && (raw.url || raw.id)) {
                return {
                    type: 'sticker',
                    id: String(raw.id || '').trim(),
                    url: String(raw.url || '').trim(),
                    thumbUrl: String(raw.thumbUrl || '').trim(),
                    label: String(raw.label || 'Sticker').trim()
                };
            }
            if (raw.value && typeof raw.value === 'string') {
                return { type: 'emoji', value: raw.value.trim() || '👍' };
            }
        }
        return { ...DEFAULT_REACTION };
    }

    function loadLocal() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (!raw) return { ...DEFAULT_REACTION };
            return normalizeReaction(JSON.parse(raw));
        } catch (_) {
            return { ...DEFAULT_REACTION };
        }
    }

    function saveLocal(val) {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(val));
        } catch (_) {}
    }

    function getDoubleTapReaction() {
        if (!currentReaction) currentReaction = loadLocal();
        return currentReaction;
    }

    function syncSettingsUI() {
        const previewEl = document.getElementById('double-tap-reaction-preview');
        const resetBtn = document.getElementById('double-tap-reaction-reset-btn');
        const val = getDoubleTapReaction();
        if (previewEl) {
            if (val.type === 'sticker' && (val.thumbUrl || val.url)) {
                const rawUrl = val.thumbUrl || val.url;
                const displayUrl = typeof window.toDisplayableDriveImageUrl === 'function'
                    ? window.toDisplayableDriveImageUrl(rawUrl, 80)
                    : rawUrl;
                previewEl.innerHTML = `<img src="${escapeHTML(displayUrl)}" alt="${escapeHTML(val.label || 'Sticker')}" class="dtr-preview-sticker" referrerpolicy="no-referrer">`;
            } else {
                previewEl.textContent = val.value || '👍';
                if (window.twemoji) {
                    try { window.twemoji.parse(previewEl); } catch (_) {}
                }
            }
        }
        if (resetBtn) {
            const isDefault = val.type === 'emoji' && val.value === '👍';
            resetBtn.style.display = isDefault ? 'none' : 'inline-flex';
        }
    }

    async function setDoubleTapReaction(rawChoice, options = {}) {
        const next = normalizeReaction(rawChoice);
        currentReaction = next;
        saveLocal(next);
        syncSettingsUI();

        if (!options.skipRecents) {
            if (next.type === 'sticker') {
                window.Orion?.recents?.addSticker?.(next);
            } else if (next.value) {
                window.Orion?.recents?.addEmoji?.(next.value);
            }
        }

        const uid = auth?.currentUser?.uid;
        if (uid && !options.skipRemote) {
            try {
                await set(ref(db, `users/${uid}/settings/doubleTapReaction`), next);
            } catch (err) {
                console.warn('[DoubleTapReaction] RTDB sync failed:', err?.message || err);
            }
        }
        return next;
    }

    async function resetDoubleTapReaction() {
        await setDoubleTapReaction({ ...DEFAULT_REACTION });
        showNotification?.('Double-tap reaction reset to 👍', 'info');
    }

    function startDoubleTapReactionListener(uid) {
        if (rtdbUnsub) {
            try { rtdbUnsub(); } catch (_) {}
            rtdbUnsub = null;
        }
        currentReaction = loadLocal();
        syncSettingsUI();
        if (!uid) return;

        rtdbUnsub = onValue(ref(db, `users/${uid}/settings/doubleTapReaction`), (snap) => {
            if (!snap.exists()) {
                syncSettingsUI();
                return;
            }
            const next = normalizeReaction(snap.val());
            currentReaction = next;
            saveLocal(next);
            syncSettingsUI();
        });
    }

    function showQuickReactPop(wrap, reaction) {
        if (!wrap) return;
        const anchor = wrap.querySelector('.msg-bubble') || wrap;
        const pop = document.createElement('div');
        pop.className = 'quick-react-pop-fx';
        pop.setAttribute('aria-hidden', 'true');
        if (reaction.type === 'sticker' && (reaction.thumbUrl || reaction.url)) {
            const rawUrl = reaction.thumbUrl || reaction.url;
            const displayUrl = typeof window.toDisplayableDriveImageUrl === 'function'
                ? window.toDisplayableDriveImageUrl(rawUrl, 120)
                : rawUrl;
            pop.innerHTML = `<img src="${escapeHTML(displayUrl)}" alt="" referrerpolicy="no-referrer">`;
        } else {
            pop.textContent = reaction.value || '👍';
            if (window.twemoji) {
                try { window.twemoji.parse(pop); } catch (_) {}
            }
        }
        const computedPos = getComputedStyle(anchor).position;
        if (computedPos === 'static') anchor.style.position = 'relative';
        anchor.appendChild(pop);
        setTimeout(() => pop.remove(), 620);
    }

    const INTERACTIVE_GUARD_SELECTOR = [
        'a', 'button', 'input', 'select', 'textarea', 'video', 'audio', 'iframe',
        '.chat-video-wrapper', '.chat-video-player', '.chat-video-facade', '.drive-video-wrapper',
        '.msg-avatar', '.msg-avatar-img', '.msg-avatar-fallback', '.msg-avatar-col', '.msg-author',
        '.game-card', '.game-invite-bubble', '.orion-embed-card',
        '.reaction-tag', '.reaction-pill', '.reaction-chip', '.msg-reactions-container',
        '.msg-quick-actions', '.poll-option', '.orion-spoiler', '.save-gif-btn', '.save-gif-pill-btn',
        '.file-download-btn', '.chat-file-download-btn'
    ].join(', ');

    function triggerDoubleTapOnWrap(wrap) {
        if (!wrap) return;
        const messageId = wrap.dataset.msgId || wrap.id?.replace(/^msg-/, '');
        if (!messageId) return;
        if (wrap.classList.contains('system-msg') || wrap.classList.contains('system-event-divider')) return;
        if (wrap.classList.contains('msg-failed') || wrap.classList.contains('msg-pending')) return;
        const reaction = getDoubleTapReaction();
        const toggleFn = window.Orion?.fn?.toggleReaction;
        if (typeof toggleFn !== 'function') return;

        window.Orion?.native?.haptics?.impact?.('LIGHT');
        showQuickReactPop(wrap, reaction);

        if (reaction.type === 'sticker') {
            const safeId = String(reaction.id || '').trim() || btoa(unescape(encodeURIComponent(reaction.url || 'stk'))).replace(/[^a-zA-Z0-9]/g, '').slice(0, 16);
            const key = safeId.startsWith('stk_') ? safeId : `stk_${safeId}`;
            toggleFn(messageId, key, {
                type: 'sticker',
                id: safeId.replace(/^stk_/, ''),
                url: reaction.url || reaction.thumbUrl || '',
                thumbUrl: reaction.thumbUrl || '',
                label: reaction.label || 'Sticker'
            });
        } else {
            const em = reaction.value || '👍';
            window.Orion?.recents?.addEmoji?.(em);
            toggleFn(messageId, em);
        }
    }

    // Delegated touchend-based double-tap detector on #messages-container (40–350ms, <= 42px)
    // Moves > 24px cancel tap (scroll/swipe safe); suppresses synthetic dblclick for 450ms!
    let lastTap = { time: 0, msgId: '', x: 0, y: 0 };
    let tapStart = { x: 0, y: 0, moved: false };
    let suppressDblClickUntil = 0;

    function isInsideFeed(target) {
        return Boolean(target && target.closest && target.closest('#messages-container'));
    }

    document.addEventListener('touchstart', (e) => {
        if (!isInsideFeed(e.target)) return;
        if (e.touches.length !== 1) {
            tapStart.moved = true;
            return;
        }
        tapStart.x = e.touches[0].clientX;
        tapStart.y = e.touches[0].clientY;
        tapStart.moved = false;
    }, { passive: true });

    document.addEventListener('touchmove', (e) => {
        if (tapStart.moved || e.touches.length !== 1) return;
        if (Math.hypot(e.touches[0].clientX - tapStart.x, e.touches[0].clientY - tapStart.y) > 24) {
            tapStart.moved = true;
        }
    }, { passive: true });

    document.addEventListener('touchend', (e) => {
        const target = e.target;
        if (!isInsideFeed(target)) return;
        if (e.changedTouches.length !== 1) return;
        if (tapStart.moved || window._orionSuppressSwipeClick) {
            lastTap.time = 0;
            return;
        }
        if (window._orionLongPressFiredAt && (Date.now() - window._orionLongPressFiredAt) < 550) {
            lastTap.time = 0;
            return;
        }
        if (target.closest(INTERACTIVE_GUARD_SELECTOR)) {
            lastTap.time = 0;
            return;
        }
        const wrap = target.closest('.msg-wrapper[data-msg-id]:not(.system-msg):not(.system-event-divider), .message-item[data-msg-id]:not(.system-msg):not(.system-event-divider)');
        if (!wrap) {
            lastTap.time = 0;
            return;
        }
        const touch = e.changedTouches[0];
        const moveDist = Math.hypot(touch.clientX - tapStart.x, touch.clientY - tapStart.y);
        if (moveDist > 24) {
            lastTap.time = 0;
            return;
        }
        const now = Date.now();
        const msgId = wrap.dataset.msgId;
        const deltaMs = now - lastTap.time;
        const dist = Math.hypot(touch.clientX - lastTap.x, touch.clientY - lastTap.y);

        if (lastTap.time > 0 && msgId === lastTap.msgId && deltaMs >= 40 && deltaMs <= 350 && dist <= 42) {
            lastTap.time = 0;
            lastTap.msgId = '';
            suppressDblClickUntil = now + 450;
            triggerDoubleTapOnWrap(wrap);
        } else {
            lastTap.time = now;
            lastTap.msgId = msgId;
            lastTap.x = touch.clientX;
            lastTap.y = touch.clientY;
        }
    }, { passive: true });

    // Desktop double-click on message bubble (strictly suppressed after touch double-tap)
    document.addEventListener('dblclick', (e) => {
        if (Date.now() < suppressDblClickUntil) return;
        const target = e.target;
        if (!isInsideFeed(target)) return;
        if (target.closest(INTERACTIVE_GUARD_SELECTOR)) return;
        const sel = window.getSelection?.()?.toString()?.trim();
        if (sel && sel.length > 0) return;
        const wrap = target.closest('.msg-wrapper[data-msg-id]:not(.system-msg):not(.system-event-divider), .message-item[data-msg-id]:not(.system-msg):not(.system-event-divider)');
        if (!wrap) return;
        const bubble = wrap.querySelector('.msg-bubble');
        if (bubble && !bubble.contains(target) && target !== wrap) return;
        triggerDoubleTapOnWrap(wrap);
    });

    window.getDoubleTapReaction = getDoubleTapReaction;
    window.setDoubleTapReaction = setDoubleTapReaction;
    window.resetDoubleTapReaction = resetDoubleTapReaction;
    window.startDoubleTapReactionListener = startDoubleTapReactionListener;
    window.syncDoubleTapReactionSettingsUI = syncSettingsUI;
    window.Orion = window.Orion || {};
    window.Orion.doubleTapReaction = {
        get: getDoubleTapReaction,
        set: setDoubleTapReaction,
        reset: resetDoubleTapReaction,
        startListener: startDoubleTapReactionListener,
        syncUI: syncSettingsUI
    };
})();
