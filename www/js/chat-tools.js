/* OrionWeb/js/chat-tools.js — Connection Monitor, Pagination/Unread/Jump, Pins, Context Pill, Search, Media Drawer & Offline Queue */

import { orionState, Orion, db, auth, currentChatMemberNames, escapeHTML, showNotification, getChatMessagesBasePath, getDisplayName, BUG_REPORTS_CHANNEL_ID, isSavedMessagesChatId, chatLinkUiUpdaters, allChatsStore, recentUserMessages, SPAM_MESSAGE_HISTORY_LENGTH, formatStorageBytes, onValue, ref, update, get, remove, query, orderByChild, startAt, limitToFirst, serverTimestamp, set, runTransaction, increment } from './config.js';

import { markBugReportSentNow, dispatchBugReportToAppsScript } from './moderation.js';

import { formatChatPreviewText, COUNTDOWN_TOKEN_REGEX, parseCountdownToken, formatCountdownCompactStatus, updateAllCountdownCards, findCachedUserByAuthorQuery, linkifyAndEmbed } from './commands.js';

// Late-bound cross-module callbacks registered on Orion.fn
const buildMessageElement = (...args) => Orion.fn.buildMessageElement?.(...args);
const buildQuickActionsBar = (...args) => Orion.fn.buildQuickActionsBar?.(...args);
const showUserProfile = (...args) => Orion.fn.showUserProfile?.(...args);
const replyToMessage = (...args) => Orion.fn.replyToMessage?.(...args);
const findPackByStickerId = (...args) => Orion.fn.findPackByStickerId?.(...args);
const sendPushNotification = (...args) => Orion.fn.sendPushNotification?.(...args);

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
    return (feed.scrollHeight - feed.scrollTop - feed.clientHeight) < 120;
};

export function updateJumpToBottomButton(forceHide = false) {
    const btn = document.getElementById('jump-to-bottom-btn');
    const badge = document.getElementById('jump-to-bottom-badge');
    const feed = document.getElementById('messages-container');
    if (!btn || !feed || forceHide || !orionState.currentChatId) {
        if (btn) btn.style.display = 'none';
        if (badge) badge.style.display = 'none';
        return;
    }
    const distFromBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight;
    if (distFromBottom < 120) {
        orionState.unreadBelowCount = 0;
        btn.style.display = 'none';
        if (badge) badge.style.display = 'none';
        return;
    }
    if (distFromBottom > 280 || orionState.unreadBelowCount > 0) {
        if (badge) {
            if (orionState.unreadBelowCount > 0) {
                badge.textContent = orionState.unreadBelowCount > 99 ? '99+' : String(orionState.unreadBelowCount);
                badge.style.display = 'inline-block';
            } else {
                badge.style.display = 'none';
            }
        }
        btn.style.display = 'inline-flex';
        if (typeof window.positionReplyPreview === 'function') window.positionReplyPreview();
    } else {
        btn.style.display = 'none';
        if (badge) badge.style.display = 'none';
    }
}

const jumpToBottomBtnEl = document.getElementById('jump-to-bottom-btn');

if (jumpToBottomBtnEl) {
    jumpToBottomBtnEl.onclick = () => {
        const feed = document.getElementById('messages-container');
        if (feed) {
            feed.scrollTo({ top: feed.scrollHeight, behavior: 'smooth' });
        }
        orionState.unreadBelowCount = 0;
        orionState.userPinnedToBottom = true;
        const badge = document.getElementById('jump-to-bottom-badge');
        if (badge) badge.style.display = 'none';
        jumpToBottomBtnEl.style.display = 'none';
        if (typeof resetPinnedCycleToLatest === 'function') resetPinnedCycleToLatest();
    };
}

window.positionReplyPreview = function() {
    const membersPanel = document.getElementById('chat-members-sidebar') || document.querySelector('.glass-members-sidebar');
    const chatContainer = document.getElementById('chat-container');
    const inputArea = document.querySelector('.glass-input-area');
    const isBeta = document.body.classList.contains('orion-beta');
    const isBetaMembersCollapsed = isBeta && document.body.classList.contains('orion-beta-members-collapsed');
    let rightOffset = isBeta ? 16 : 12;
    let betaMembersWidth = 0;

    if (membersPanel && membersPanel.offsetParent !== null && !isBetaMembersCollapsed) {
        const panelStyle = window.getComputedStyle(membersPanel);
        const rect = membersPanel.getBoundingClientRect();
        if (panelStyle.position !== 'fixed' && panelStyle.display !== 'none' && rect.width > 0) {
            betaMembersWidth = Math.ceil(rect.width);
            if (isBeta) {
                rightOffset = betaMembersWidth + 16;
            } else {
                const marginLeft = parseFloat(panelStyle.marginLeft) || 0;
                const marginRight = parseFloat(panelStyle.marginRight) || 0;
                rightOffset = Math.max(Math.ceil(rect.width) + 20, Math.ceil(rect.width + marginLeft + marginRight) + 12);
            }
        }
    }

    if (chatContainer) {
        chatContainer.style.setProperty('--o2-members-offset', `${isBeta ? betaMembersWidth : 0}px`);
    }

    const bottomOffset = inputArea ? Math.ceil(inputArea.getBoundingClientRect().height) + (isBeta ? 6 : 10) : 88;
    let activePreviewHeight = 0;
    const leftEdge = isBeta ? '16px' : '12px';

    ['reply-preview-bar', 'edit-preview-bar'].forEach(id => {
        const box = document.getElementById(id);
        if (!box) return;
        if (isBeta) {
            box.style.left = '';
            box.style.right = '';
            box.style.bottom = '';
        } else {
            box.style.left = leftEdge;
            box.style.right = `${rightOffset}px`;
            if (bottomOffset > 50) {
                box.style.bottom = `${bottomOffset}px`;
            }
        }
        if (window.getComputedStyle(box).display !== 'none') {
            activePreviewHeight = Math.max(activePreviewHeight, Math.ceil(box.getBoundingClientRect().height));
        }
    });

    if (chatContainer) {
        chatContainer.classList.toggle('o2-has-docked-preview', isBeta && activePreviewHeight > 0);
    }

    const jumpBtn = document.getElementById('jump-to-bottom-btn');
    const typingEl = document.getElementById('typing-indicator');
    const snowCapOffset = document.body.classList.contains('theme-christmas') ? 16 : 0;
    const baseBottom = (bottomOffset > 50 ? bottomOffset : 78) + snowCapOffset;
    const previewStackHeight = activePreviewHeight > 0 ? activePreviewHeight + (isBeta ? 16 : 8) : 0;
    let typingStackHeight = 0;

    if (typingEl) {
        typingEl.style.left = isBeta ? '20px' : '16px';
        typingEl.style.right = `${rightOffset + 48}px`;
        typingEl.style.bottom = `${baseBottom + previewStackHeight}px`;
        if (window.getComputedStyle(typingEl).display !== 'none') {
            typingStackHeight = Math.ceil(typingEl.getBoundingClientRect().height) + 8;
        }
    }

    if (jumpBtn) {
        jumpBtn.style.left = 'auto';
        jumpBtn.style.right = `${rightOffset}px`;
        const jumpBottom = (previewStackHeight || typingStackHeight)
            ? baseBottom + previewStackHeight + typingStackHeight
            : Math.max(84, bottomOffset + snowCapOffset + (isBeta ? 12 : 4));
        jumpBtn.style.bottom = `${jumpBottom}px`;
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
    const myRole = orionState.currentChatMemberData?.[myUid]?.role || chatData?.members?.[myUid]?.role || 'member';
    return myRole === 'admin' || myRole === 'mod' || myRole === 'moderator';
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

function renderActivePinnedBannerItem() {
    const banner = document.getElementById('pinned-message-banner');
    const pinsContainer = document.getElementById('pinned-messages-container');
    if (!banner || !pinsContainer) return;

    if (!Array.isArray(orionState.activePinnedList) || orionState.activePinnedList.length === 0 || !orionState.currentChatId) {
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
    const totalPins = orionState.activePinnedList.length;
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

    const pinsToggleBtn = document.getElementById('o2-pins-toggle-btn');
    if (pinsToggleBtn) {
        pinsToggleBtn.dataset.hasPins = (pins.length > 0 && expectedChatId) ? '1' : '0';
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

window.closeTouchMessageActions = function(exceptWrap = null) {
    document.querySelectorAll('.msg-wrapper.msg-actions-open').forEach(w => {
        if (exceptWrap && w === exceptWrap) return;
        w.classList.remove('msg-actions-open');
    });
    if (!exceptWrap && typeof window.closeDesktopContextQuickActions === 'function') {
        window.closeDesktopContextQuickActions();
    }
};

window.closeDesktopContextQuickActions = function() {
    const existing = document.getElementById('orion-context-actions-pill');
    if (existing) existing.remove();
    if (document.body) {
        document.body.classList.remove('orion-context-menu-open');
    }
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

        window.closeDesktopContextQuickActions();
        if (typeof window.closeTouchMessageActions === 'function') {
            window.closeTouchMessageActions();
        }

        const ctx = wrap._quickActionsContext;
        const pill = buildQuickActionsBar(ctx.messageId, ctx.msg, ctx.bubble, wrap, ctx.isMe);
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
        const clampedX = Math.max(edgeMargin, Math.min(e.clientX, maxLeft));
        const clampedY = Math.max(edgeMargin, Math.min(e.clientY, maxTop));

        pill.style.left = `${Math.round(clampedX)}px`;
        pill.style.top = `${Math.round(clampedY)}px`;

        requestAnimationFrame(() => {
            if (pill.parentNode) pill.classList.add('is-open');
        });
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
            if (!e.target.closest('a, .orion-mention')) {
                e.stopPropagation();
                spoilerEl.classList.remove('is-revealed');
                spoilerEl.setAttribute('aria-label', 'Reveal spoiler');
                return;
            }
        }

        const mentionEl = e.target.closest('.orion-mention');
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

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            window.closeDesktopContextQuickActions();
        }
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
    bubble.addEventListener('click', (e) => {
        if (!window.matchMedia || !window.matchMedia('(hover: none), (pointer: coarse)').matches) return;
        if (suppressSwipeClick) return;
        if (e.target.closest('a, button, input, select, textarea, .chat-embedded-image, .image-embed-wrapper, .reply-quote, .reaction-tag, .reaction-pill, .msg-quick-actions, .poll-option, .orion-spoiler')) return;
        const wasOpen = wrap.classList.contains('msg-actions-open');
        window.closeTouchMessageActions(wasOpen ? null : wrap);
        wrap.classList.toggle('msg-actions-open', !wasOpen);
    });
    bubble.addEventListener('contextmenu', (e) => {
        if (!window.matchMedia || !window.matchMedia('(hover: none), (pointer: coarse)').matches) return;
        if (e.target.closest('a, button, input, select, textarea, .chat-embedded-image, .image-embed-wrapper, .poll-option')) return;
        e.preventDefault();
        window.closeTouchMessageActions(wrap);
        wrap.classList.add('msg-actions-open');
    });
}

let swipeStartX = 0;

let swipeStartY = 0;

let activeSwipeMessage = null;

let isSwipingRight = false;

let suppressSwipeClick = false;

document.addEventListener('touchstart', (e) => {
    // Only track single touch
    if (e.touches.length !== 1) return;

    const msgBubble = e.target.closest('.msg-bubble');
    if (!msgBubble) return;

    // Do not swipe system messages or when touching interactive controls
    if (msgBubble.closest('.system-msg')) return;
    if (e.target.closest('button, a, input, select, textarea, .msg-quick-actions, .image-embed-wrapper, .chat-embedded-image, .orion-spoiler')) return;

    activeSwipeMessage = msgBubble;
    swipeStartX = e.touches[0].clientX;
    swipeStartY = e.touches[0].clientY;
    isSwipingRight = false;

    // Disable snap-back transition while finger is actively dragging
    activeSwipeMessage.style.transition = 'none';
}, { passive: true });

document.addEventListener('touchmove', (e) => {
    if (!activeSwipeMessage) return;

    const currentX = e.touches[0].clientX;
    const currentY = e.touches[0].clientY;
    const diffX = currentX - swipeStartX;
    const diffY = currentY - swipeStartY;

    // Lock into swipe mode only if moving horizontally more than vertically
    if (!isSwipingRight && Math.abs(diffX) > Math.abs(diffY) && diffX > 10) {
        isSwipingRight = true;
    }

    if (isSwipingRight && diffX > 0) {
        // Drag the bubble right, capped at 75px max distance
        const dragDistance = Math.min(diffX, 75);
        activeSwipeMessage.style.transform = `translateX(${dragDistance}px)`;
    }
}, { passive: true });

document.addEventListener('touchend', (e) => {
    if (!activeSwipeMessage) return;

    try {
        const diffX = e.changedTouches[0].clientX - swipeStartX;

        // Smoothly snap the message back to its original position
        activeSwipeMessage.style.transition = 'transform 0.25s ease-out';
        activeSwipeMessage.style.transform = 'translateX(0px)';

        // If swiped far enough right (e.g., > 50px), trigger the reply action
        if (isSwipingRight && diffX > 50) {
            console.log('[SWIPE] Triggering reply action');
            suppressSwipeClick = true;
            setTimeout(() => { suppressSwipeClick = false; }, 350);

            if (window.navigator?.vibrate) {
                try { window.navigator.vibrate(30); } catch (_) {}
            }

            if (activeSwipeMessage._replyData) {
                const { messageId, text, senderName, senderId } = activeSwipeMessage._replyData;
                replyToMessage(messageId, text, senderName, senderId || null);
            } else {
                const wrap = activeSwipeMessage.closest('.msg-wrapper');
                const msgId = activeSwipeMessage.dataset.messageId || wrap?.id?.replace(/^msg-/, '');
                const sName = activeSwipeMessage.dataset.senderName || wrap?.querySelector('.msg-author')?.innerText || 'User';
                const sId = wrap?.dataset?.senderId || null;
                const txt = activeSwipeMessage.dataset.text || activeSwipeMessage.querySelector('.msg-content')?.innerText || '';
                if (msgId) {
                    replyToMessage(msgId, txt, sName, sId);
                }
            }
        } else if (isSwipingRight) {
            suppressSwipeClick = true;
            setTimeout(() => { suppressSwipeClick = false; }, 350);
        }
    } finally {
        activeSwipeMessage = null;
        isSwipingRight = false;
    }
});

document.addEventListener('touchcancel', (e) => {
    if (!activeSwipeMessage) return;

    // Reset the UI and clear the active state if Android interrupts the touch
    activeSwipeMessage.style.transition = 'transform 0.25s ease-out';
    activeSwipeMessage.style.transform = 'translateX(0px)';
    
    activeSwipeMessage = null;
    isSwipingRight = false;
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

        const fbPayload = {
            ...(entry.payload || {}),
            createdAt: serverTimestamp()
        };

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
                markBugReportSentNow(myUid);
                dispatchBugReportToAppsScript({
                    username: identityName,
                    message: txt
                });
                showNotification("Bug report logged for review!", "success");
            }

            if (stickerToSend) {
                const targetPackId = stickerPackIdToSend || findPackByStickerId(stickerToSend)?.id;
                if (targetPackId) {
                    runTransaction(ref(db, `sticker_packs/${targetPackId}/usageCount`), (curr) => (Number(curr || 0) + 1)).catch(() => {});
                    runTransaction(ref(db, `sticker_packs/${targetPackId}/stickers/${stickerToSend}/usageCount`), (curr) => (Number(curr || 0) + 1)).catch(() => {});
                } else {
                    runTransaction(ref(db, `stickerStats/${stickerToSend}/usageCount`), (curr) => (Number(curr || 0) + 1)).catch(() => {});
                    set(ref(db, `stickerStats/${stickerToSend}/usedBy/${myUid}`), true).catch(() => {});
                }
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

                if (members) {
                    const isEveryoneMentioned = /@everyone\b/i.test(txt);
                    Object.keys(members).forEach(uid => {
                        if (uid !== myUid) {
                            metaUpdates[`/unread/${uid}/${destChatId}`] = true;
                            const targetName = orionState.currentChatId === destChatId ? currentChatMemberNames.get(uid) : null;
                            const mentionRegex = targetName ? new RegExp(`@${targetName}\\b`, 'i') : null;
                            if (isEveryoneMentioned || (mentionRegex && mentionRegex.test(txt))) {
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
                                sendPushNotification(recipientFcmToken, identityName, lastMsg, { chatId: destChatId });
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
            const isPermissionDenied = Boolean(err?.message?.includes('permission_denied'));
            const isOfflineNow = !window.isOrionOnline() || err?.code === 'timeout';
            if (isPermissionDenied) {
                removePendingEntry(entry.msgId);
                const failedEl = document.querySelector(`[data-msg-id="${entry.msgId}"]`) || targetEl;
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
        collected: { media: [], files: [], links: [] },
        loading: false,
        fetchNonce: 0
    };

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
                : (tab === 'files' ? 'No shared files in this chat yet' : 'No shared links in this chat yet');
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
                    tile.innerHTML = `
                        <video src="${escapeHTML(directVid)}#t=0.2" muted playsinline preload="metadata"></video>
                        <span class="chat-media-video-badge" aria-label="Video">
                            <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4"></polygon></svg>
                        </span>
                    `;
                    tile.onclick = () => {
                        if (typeof window.openVideoLightbox === 'function') {
                            window.openVideoLightbox(item.url, item.senderName);
                        }
                    };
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
                        if (typeof window.openImageLightbox === 'function') {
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
            const items = await fetchFullChatMessagesForTools(chatId, true);
            if (nonce !== mediaDrawerState.fetchNonce || !mediaDrawerState.isOpen || orionState.currentChatId !== chatId) return;
            mediaDrawerState.collected = extractChatGalleryItems(items);
            mediaDrawerState.loading = false;
            renderMediaDrawerContent();
        } catch (err) {
            console.error('[MediaDrawer] Load error:', err);
            mediaDrawerState.loading = false;
            mediaDrawerState.collected = { media: [], files: [], links: [] };
            renderMediaDrawerContent();
        }
    }

    window.openChatMediaDrawer = function(tab = 'media') {
        if (!orionState.currentChatId || !mediaDrawer) return;
        mediaDrawerState.isOpen = true;
        mediaDrawerState.activeTab = ['media', 'files', 'links'].includes(tab) ? tab : 'media';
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

// Register callbacks for upstream modules
Orion.fn.clearChatEmptyState = clearChatEmptyState;
Orion.fn.attachTouchQuickActionsToggle = attachTouchQuickActionsToggle;
