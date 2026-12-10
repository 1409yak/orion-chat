import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";

import {
    getAuth,
    createUserWithEmailAndPassword,
    signInWithEmailAndPassword,
    onAuthStateChanged,
    signOut,
    reauthenticateWithCredential,
    EmailAuthProvider,
    updateEmail,
    verifyBeforeUpdateEmail,
    sendPasswordResetEmail
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

import {
    getMessaging,
    getToken,
    onMessage
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging.js";

import {
    getDatabase,
    ref,
    set,
    push,
    update,
    onValue,
    serverTimestamp,
    get,
    remove,
    off,
    onChildAdded,
    onChildChanged,
    onChildRemoved,
    query,
    orderByChild,
    equalTo,
    increment,
    onDisconnect,
    endAt,
    limitToLast,
    limitToFirst,
    endBefore,
    startAt,
    startAfter,
    orderByKey,
    runTransaction
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";

const firebaseConfig = {
    apiKey: "AIzaSyB6cY9r8eyDmqvWeUKIUpUxIGY5R_4Mqn8",
    authDomain: "orion-291b5.firebaseapp.com",
    databaseURL: "https://orion-291b5-default-rtdb.europe-west1.firebasedatabase.app",
    projectId: "orion-291b5",
    storageBucket: "orion-291b5.firebasestorage.app",
    messagingSenderId: "39660435419",
    appId: "1:39660435419:web:6541a6c95aa7ab7ad319fe"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getDatabase(app);
const messaging = getMessaging(app);
const ORION_DRIVE_API_KEY = 'AIzaSyCQNBNNSEMRSH0tPQT18UlrDauU7664xs8';
const ORION_PUBLIC_WEB_URL = 'https://orion.gaim.workers.dev';

window.getOrionPublicOrigin = function () {
    const origin = window.location.origin || '';
    const isLocal = !origin || /^capacitor:|^file:|localhost|127\.0\.0\.1/i.test(origin);
    return (isLocal ? ORION_PUBLIC_WEB_URL : origin).replace(/\/+$/, '');
};

window.extractOrionInviteCode = function (rawUrlOrText) {
    if (!rawUrlOrText) return null;
    const str = String(rawUrlOrText).trim();
    try {
        const parsed = new URL(str, window.getOrionPublicOrigin());
        const qCode = parsed.searchParams.get('invite') || parsed.searchParams.get('join');
        if (qCode && /^[a-zA-Z0-9_-]+$/.test(qCode)) {
            const host = (parsed.hostname || '').toLowerCase();
            const isOrionOrigin =
                host === 'orion.gaim.workers.dev' ||
                host === 'localhost' ||
                host === '127.0.0.1' ||
                host === (window.location.hostname || '').toLowerCase() ||
                parsed.protocol === 'capacitor:' ||
                parsed.protocol === 'file:' ||
                str.startsWith('/') ||
                str.startsWith('?') ||
                str.startsWith('#');
            if (isOrionOrigin) return qCode;
        }
        if (parsed.hash) {
            const hMatch = parsed.hash.match(/^#(?:invite|join)=([a-zA-Z0-9_-]+)/i);
            if (hMatch) return hMatch[1];
        }
    } catch (_) {}
    const fallbackHash = str.match(/#(?:invite|join)=([a-zA-Z0-9_-]+)/i);
    if (fallbackHash) return fallbackHash[1];
    return null;
};

// Capture initial invite code early before any auth/navigation changes
try {
    const initialInvite = window.extractOrionInviteCode(window.location.href);
    if (initialInvite) {
        sessionStorage.setItem('orion_pending_invite', initialInvite);
    }
} catch (_) {}

// Intercept Orion invite links clicked inside the app (PC and mobile Capacitor) without opening an external browser
document.addEventListener('click', (e) => {
    const link = e.target?.closest?.('a[href]');
    if (!link) return;
    const rawHref = link.getAttribute('href') || link.href || '';
    const inviteCode = window.extractOrionInviteCode(rawHref);
    if (inviteCode) {
        e.preventDefault();
        e.stopPropagation();
        if (typeof window.joinGroupByInvite === 'function') {
            window.joinGroupByInvite(inviteCode, false);
        }
    }
}, true);

window.addEventListener('hashchange', () => {
    if (typeof handleUrlJoin === 'function') {
        handleUrlJoin();
    }
});

// Listen for Capacitor deep links if App plugin is available
try {
    window.Capacitor?.Plugins?.App?.addListener?.('appUrlOpen', (event) => {
        const inviteCode = window.extractOrionInviteCode(event?.url);
        if (inviteCode) {
            try { sessionStorage.setItem('orion_pending_invite', inviteCode); } catch (_) {}
            if (typeof window.joinGroupByInvite === 'function' && auth?.currentUser) {
                window.joinGroupByInvite(inviteCode, false);
            }
        }
    });
} catch (_) {}

window.serverTimeOffset = 0;
onValue(ref(db, '.info/serverTimeOffset'), (snap) => {
    window.serverTimeOffset = snap.val() || 0;
});

// Live Connection Status Banner (.info/connected) - Global listener (do not register in activeChatCleanups)
(function setupConnectionStatusBanner() {
    let hasConnectedOnce = false;
    let disconnectTimer = null;
    let hideOnlineTimer = null;

    onValue(ref(db, '.info/connected'), (snap) => {
        const connected = snap.val() === true;
        const banner = document.getElementById('connection-status-banner');

        if (connected) {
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
        } else {
            if (hideOnlineTimer) {
                clearTimeout(hideOnlineTimer);
                hideOnlineTimer = null;
            }
            if (hasConnectedOnce && !disconnectTimer) {
                disconnectTimer = setTimeout(() => {
                    disconnectTimer = null;
                    const el = document.getElementById('connection-status-banner');
                    if (el) {
                        el.classList.remove('online');
                        el.classList.add('offline');
                        el.textContent = 'Reconnecting...';
                        el.style.display = 'flex';
                    }
                }, 2000);
            }
        }
    });
})();

window.getServerTime = function() {
    return Date.now() + window.serverTimeOffset;
};

// Global currency formatter
window.formatMoney = function(amount) {
    return Number(amount || 0).toLocaleString('en-US');
};
const formatMoney = window.formatMoney;

window.activeChatCleanups = [];

window.registerChatCleanup = function(unsubFn) {
    if (typeof unsubFn === 'function') {
        window.activeChatCleanups.push(unsubFn);
    }
};

window.clearChatCleanups = function() {
    while (window.activeChatCleanups.length > 0) {
        const fn = window.activeChatCleanups.pop();
        try { fn(); } catch (e) {}
    }
    if (window._watchedPolls) window._watchedPolls.clear();
};

window.patchPollElementInPlace = function(msgId, msgData) {
    if (!msgId || !msgData) return;
    const cont = document.getElementById('messages-container');
    const wrap = cont?.querySelector(`[data-msg-id="${msgId}"]`);
    if (!wrap) return;
    const pollObj = msgData.poll || (msgData.options ? msgData : null);
    if (!pollObj) return;
    const bubble = wrap.querySelector('.poll-bubble');
    if (bubble) {
        bubble._replyData = {
            messageId: msgId,
            text: pollObj.question ? `[Poll: ${pollObj.question}]` : '[Poll]',
            senderName: msgData.sender_name || bubble.dataset.senderName || 'User'
        };
        const card = bubble.querySelector('.orion-poll-card');
        if (card) {
            patchPollCardInPlace(card, msgId, pollObj);
        } else {
            bubble.replaceChildren(createPollCardElement(msgId, pollObj));
        }
    } else if (typeof patchMessageElementInPlace === 'function') {
        patchMessageElementInPlace(wrap, msgId, msgData);
    }
};

window.watchPollLive = function(chatId, msgId) {
    if (!chatId || !msgId) return;
    if (!window._watchedPolls) window._watchedPolls = new Set();
    const watchKey = `${chatId}:${msgId}`;
    if (window._watchedPolls.has(watchKey)) return;
    window._watchedPolls.add(watchKey);

    const msgBasePath = getChatMessagesBasePath(chatId);
    if (!msgBasePath) return;
    const pollRef = ref(db, `${msgBasePath}/${msgId}`);
    const unsub = onValue(pollRef, (snap) => {
        if (chatId !== currentChatId) return;
        const cont = document.getElementById('messages-container');
        if (!snap.exists()) {
            const el = cont?.querySelector(`[data-msg-id="${msgId}"]`);
            if (el) {
                let nextEl = el.nextElementSibling;
                while (nextEl && (!nextEl.dataset || !nextEl.dataset.msgId)) {
                    nextEl = nextEl.nextElementSibling;
                }
                el.remove();
                if (nextEl && typeof window.updateMessageGrouping === 'function') window.updateMessageGrouping(nextEl);
                if (cont && typeof window.syncDateDividers === 'function') window.syncDateDividers(cont);
            }
            window.chatMessageCache.get(chatId)?.messages?.delete(msgId);
            return;
        }
        const updatedData = snap.val();
        const cacheEntry = window.chatMessageCache.get(chatId);
        if (cacheEntry?.messages) {
            cacheEntry.messages.set(msgId, updatedData);
        }
        window.patchPollElementInPlace(msgId, updatedData);
    });

    window.registerChatCleanup(() => {
        unsub();
        window._watchedPolls.delete(watchKey);
    });
};

let currentChatId = null;
let currentChatOpenToken = 0;
window._chatSwitchToken = 0;
let unreadBelowCount = 0;
let userPinnedToBottom = true;
const stickerMetadataCache = new Map();
window.stickersCache = stickerMetadataCache;
window.stickerPacksCache = new Map();
window.myStickerPackIds = new Set();
window._skeletonTimer = null;
const MAX_CACHED_CHATS = 20;
window.chatMessageCache = new Map(); // chatId -> { messages: Map<msgId, msgData>, scrollTop: number | null, hasMore: boolean }
window.globalAdminUids = new Set();

window.isGlobalAdmin = function(userData = window.currentUserData) {
    if (!userData) return false;
    return userData.role === 'admin' || userData.isAdmin === true || String(userData.isAdmin).toLowerCase() === 'true';
};

window.isGroupAdmin = function(groupData, targetUid, extraContext = null) {
    if (!targetUid) return false;
    const uid = String(targetUid);
    const hasAdminRole = (r) => {
        const val = typeof r === 'string' ? r.trim().toLowerCase() : '';
        return val === 'admin' || val === 'owner';
    };

    if (groupData && typeof groupData === 'object') {
        if (groupData.creatorId === uid || groupData.owner === uid || groupData.createdBy === uid) {
            return true;
        }
        if (groupData.admins && typeof groupData.admins === 'object' && Boolean(groupData.admins[uid])) {
            return true;
        }
        if (groupData.roles && typeof groupData.roles === 'object' && hasAdminRole(groupData.roles[uid])) {
            return true;
        }
        const gm = groupData.members && typeof groupData.members === 'object' ? groupData.members[uid] : null;
        if (gm && typeof gm === 'object' && (hasAdminRole(gm.role) || gm.isAdmin === true || String(gm.isAdmin).toLowerCase() === 'true')) {
            return true;
        }
    }

    if (extraContext && typeof extraContext === 'object') {
        if (extraContext.creatorId === uid || extraContext.owner === uid || extraContext.createdBy === uid) {
            return true;
        }
        if (extraContext.chatData && (extraContext.chatData.creatorId === uid || extraContext.chatData.owner === uid || extraContext.chatData.createdBy === uid)) {
            return true;
        }
        if (hasAdminRole(extraContext.memberRole)) {
            return true;
        }
        const mEntry = extraContext.memberData && typeof extraContext.memberData === 'object' ? extraContext.memberData[uid] : null;
        if (mEntry && typeof mEntry === 'object' && (hasAdminRole(mEntry.role) || mEntry.isAdmin === true || String(mEntry.isAdmin).toLowerCase() === 'true')) {
            return true;
        }
    }
    return false;
};

const STANDARD_UPLOAD_LIMIT_BYTES = 50 * 1024 * 1024;
const ADMIN_UPLOAD_LIMIT_BYTES = 200 * 1024 * 1024;
const RESUMABLE_UPLOAD_THRESHOLD_BYTES = 2 * 1024 * 1024;
const RESUMABLE_FALLBACK_MAX_BYTES = 20 * 1024 * 1024;
const RESUMABLE_UPLOAD_CHUNK_BYTES = 8 * 1024 * 1024; // Multiple of 256 KB as required by Drive

window.getUploadMaxSizeBytes = function() {
    return window.isGlobalAdmin() ? ADMIN_UPLOAD_LIMIT_BYTES : STANDARD_UPLOAD_LIMIT_BYTES;
};

window.getUploadMaxSizeMB = function() {
    return Math.round(window.getUploadMaxSizeBytes() / (1024 * 1024));
};

window.syncFileUploadAcceptAttribute = function() {
    const fileInput = document.getElementById('file-upload-input');
    if (!fileInput) return;
    if (window.isGlobalAdmin()) {
        fileInput.removeAttribute('accept');
    } else {
        fileInput.setAttribute('accept', 'image/*,video/*');
    }
};

window.canAccessBetaRedesign = function() {
    return true;
};

window.isGlobalModOrAdmin = function(userData = window.currentUserData) {
    if (!userData) return false;
    if (window.isGlobalAdmin(userData)) return true;
    return userData.role === 'mod' || userData.role === 'moderator';
};

window.canModerateChat = function(chatId = currentChatId, chatData = currentChatData) {
    const myUid = auth.currentUser?.uid;
    if (!myUid) return false;
    if (window.isGlobalModOrAdmin()) return true;
    const data = chatData || (chatId ? allChatsStore.get(chatId) : null);
    if (!data) return false;
    if (myUid === (data.creatorId || currentChatCreatorId)) return true;
    const myRole = currentChatMemberData?.[myUid]?.role || data?.members?.[myUid]?.role || 'member';
    return myRole === 'admin' || myRole === 'mod' || myRole === 'moderator';
};

window.canDeleteMessage = function(msgData, chatId = currentChatId) {
    const myUid = auth.currentUser?.uid;
    if (!myUid || !msgData) return false;
    const senderUid = msgData.sender_id || msgData.sender || msgData.senderId || '';
    if (senderUid === myUid) return true;
    if (!window.canModerateChat(chatId)) return false;
    if (!window.isGlobalAdmin() && window.globalAdminUids?.has?.(senderUid)) return false;
    return true;
};

let currentChatData = null;
let currentChatCreatorId = null; // Store globally for profile viewing context
let selectedGroupMembers = [];
let html5QrCode = null;
let activeChatMetaOff = null; // Listener for current chat title/description
let activeTypingOff = null;   // Listener for typing status
let activeMembersOff = null;   // Listener for current chat members
let activeMessagesOff = null;  // Listener for current chat messages
let activeChatPartnerOff = null; // Listener for DM partner status
let activeGroupMuteOff = null; // Listener for group metadata and mute status
let activeGamesListOff = null; // Listener for active game lobbies in current chat
const activeLobbyCardUnsubs = new Map(); // Stores { messageId: offFunction } for live lobby card counters
let currentEditingMessage = null; // To keep track of the message being edited
let viewedMessagesInSession = new Set(); // To prevent multiple increments in one view
let currentReplyMessage = null; // To keep track of the message being replied to
let activeReactionMessageId = null; // Track which message is being reacted to
let currentChatMemberNames = new Map(); // Cache for UID to Display Name lookup
let currentChatMemberPics = new Map(); // Cache for UID to Profile Picture lookup
let currentChatMemberBadges = new Map(); // Cache for UID to Custom Badge / Role lookup
let groupProfilePics = new Map(); // Cache for groupId -> group profilePic lookup
let currentChatMemberData = null; // Store roles/mute status of current chat members

// Global maps to manage listeners for proper cleanup (declared early for onAuthStateChanged)
const activeChatDataListeners = new Map(); // Stores { chatId: offFunction } for `chats/${chatId}`
const activeUnreadListeners = new Map();    // Stores { chatId: offFunction } for `unread/${myUid}/${chatId}`
const activeMentionListeners = new Map();   // Stores { chatId: offFunction } for `mentions/${myUid}/${chatId}`
const activeFriendsListListeners = new Map(); // Stores { friendUid: offFunction } for `users/${friendUid}`
const activeGroupChannelWatchers = new Map(); // Stores { groupId: offFunction } for all channels in a group
const ORION_BASE_TITLE = 'Orion Chat';
const allChatsStore = new Map(); // Stores { [chatId]: chatDataWithUnreadStatus }
let globalUnreadMap = {}; // Global cache for unread/${myUid}
const localPendingUnreadChatIds = new Set();
const pendingViewedMessagesByChat = new Map();
const chatLinkUiUpdaters = new Map();
window.unreadChatIds = new Set();

window.isActivelyReadingChat = function(chatId) {
    if (!chatId || typeof currentChatId === 'undefined' || chatId !== currentChatId) return false;
    if (typeof document === 'undefined') return false;
    if (document.visibilityState !== 'visible' || document.hidden) return false;
    if (typeof document.hasFocus === 'function' && !document.hasFocus()) return false;
    const body = document.body;
    if (!body) return false;
    if (
        body.classList.contains('o2-view-friends') ||
        body.classList.contains('o2-view-customization') ||
        body.classList.contains('o2-view-stickers')
    ) {
        return false;
    }
    if (typeof window !== 'undefined' && window.innerWidth <= 768 && !body.classList.contains('chat-open')) {
        return false;
    }
    return true;
};

window.hasAnyUnreadMessages = function() {
    if (window.unreadChatIds && window.unreadChatIds.size > 0) return true;
    if (localPendingUnreadChatIds.size > 0) return true;
    if (globalUnreadMap) {
        for (const key of Object.keys(globalUnreadMap)) {
            if (globalUnreadMap[key]) return true;
        }
    }
    for (const chat of allChatsStore.values()) {
        if (chat && (chat.isUnread || Number(chat.mentionCount || 0) > 0)) return true;
    }
    return false;
};

window.updateBrowserTabTitle = function() {
    if (typeof document === 'undefined') return;
    const nextTitle = window.hasAnyUnreadMessages() ? 'New Message!' : ORION_BASE_TITLE;
    if (document.title !== nextTitle) {
        document.title = nextTitle;
    }
};

window.markChatAsUnreadLocal = function(chatId) {
    if (!chatId) return;
    window.unreadChatIds.add(chatId);
    localPendingUnreadChatIds.add(chatId);
    globalUnreadMap[chatId] = true;
    const stored = allChatsStore.get(chatId);
    if (stored) {
        stored.isUnread = true;
    } else {
        allChatsStore.set(chatId, { id: chatId, isUnread: true, mentionCount: 0 });
    }
    const uiUpdater = chatLinkUiUpdaters.get(chatId);
    if (typeof uiUpdater === 'function') {
        uiUpdater(true, Number(stored?.mentionCount || 0));
    }
    updateCategoryBadges(Array.from(allChatsStore.values()));
    window.updateBrowserTabTitle();
};

window.flushPendingViewedMessages = function(chatId) {
    if (!chatId || isSystemChannelId(chatId)) return;
    const myUid = (typeof auth !== 'undefined' && auth?.currentUser?.uid) || null;
    if (!myUid) return;
    const pending = pendingViewedMessagesByChat.get(chatId);
    if (!pending || pending.size === 0) return;
    pendingViewedMessagesByChat.delete(chatId);
    pending.forEach(msgId => {
        if (!viewedMessagesInSession.has(msgId)) {
            viewedMessagesInSession.add(msgId);
            update(ref(db, `messages/${chatId}/${msgId}`), {
                [`viewedBy/${myUid}`]: true
            }).catch(() => {});
        }
    });
};

window.markChatAsRead = function(chatId) {
    if (!chatId) return;
    window.unreadChatIds.delete(chatId);
    localPendingUnreadChatIds.delete(chatId);
    if (globalUnreadMap && globalUnreadMap[chatId]) {
        delete globalUnreadMap[chatId];
    }
    const myUid = (typeof auth !== 'undefined' && auth?.currentUser?.uid) || null;
    if (myUid) {
        remove(ref(db, `unread/${myUid}/${chatId}`)).catch(() => {});
        remove(ref(db, `mentions/${myUid}/${chatId}`)).catch(() => {});
    }
    const stored = allChatsStore.get(chatId);
    if (stored) {
        stored.isUnread = false;
        stored.mentionCount = 0;
    }
    const uiUpdater = chatLinkUiUpdaters.get(chatId);
    if (typeof uiUpdater === 'function') {
        uiUpdater(false, 0);
    }
    window.flushPendingViewedMessages(chatId);
    updateCategoryBadges(Array.from(allChatsStore.values()));
    window.updateBrowserTabTitle();
};

window.markCurrentChatAsReadIfActive = function() {
    if (typeof currentChatId === 'undefined' || !currentChatId) {
        window.updateBrowserTabTitle();
        return;
    }
    if (window.isActivelyReadingChat(currentChatId)) {
        const hasPendingViewed = Boolean(pendingViewedMessagesByChat.get(currentChatId)?.size);
        const stored = allChatsStore.get(currentChatId);
        const isMarkedUnread = Boolean(
            window.unreadChatIds.has(currentChatId) ||
            localPendingUnreadChatIds.has(currentChatId) ||
            globalUnreadMap?.[currentChatId] ||
            stored?.isUnread ||
            Number(stored?.mentionCount || 0) > 0
        );
        if (isMarkedUnread || hasPendingViewed) {
            window.markChatAsRead(currentChatId);
            return;
        }
    }
    window.updateBrowserTabTitle();
};

// Updates unread notification badges on the category slider (DMs/Chats, Groups, Channels)
function updateCategoryBadges(allChats) {
    let chatsArray = [];
    if (Array.isArray(allChats)) {
        chatsArray = allChats;
    } else if (allChats && typeof allChats.forEach === 'function') {
        allChats.forEach((val, key) => {
            if (val && typeof val.val === 'function') {
                chatsArray.push({ id: val.key, ...val.val() });
            } else if (typeof key === 'string' && typeof val === 'object') {
                chatsArray.push({ id: key, ...val });
            } else if (val) {
                chatsArray.push(val);
            }
        });
    } else if (allChats && typeof allChats === 'object') {
        chatsArray = Object.entries(allChats).map(([k, v]) => ({ id: k, ...(typeof v === 'object' ? v : { val: v }) }));
    } else {
        chatsArray = Array.from(allChatsStore.values());
    }

    let unreadDMs = 0;
    let unreadGroups = 0;
    let unreadChannels = 0;

    const myUid = (typeof auth !== 'undefined' && auth?.currentUser?.uid) || null;

    for (const chat of chatsArray) {
        if (!chat) continue;
        const chatId = chat.id || chat.chatId || chat.key;
        if (!chatId) continue;
        if (window.isActivelyReadingChat(chatId)) continue;

        let isUnread = false;
        if (chat.isUnread === true || chat.unread === true) {
            isUnread = true;
        } else if (typeof chat.unreadCount === 'number' && chat.unreadCount > 0) {
            isUnread = true;
        } else if (typeof chat.mentionCount === 'number' && chat.mentionCount > 0) {
            isUnread = true;
        } else if (chat.viewedBy && myUid && !chat.viewedBy[myUid]) {
            isUnread = true;
        } else if ((globalUnreadMap && globalUnreadMap[chatId]) || localPendingUnreadChatIds.has(chatId) || window.unreadChatIds.has(chatId)) {
            isUnread = true;
        } else if (chat.lastMessageTime && chat.lastReadTime && chat.lastMessageTime > chat.lastReadTime) {
            isUnread = true;
        } else {
            const stored = allChatsStore.get(chatId);
            if (stored && (stored.isUnread || (typeof stored.mentionCount === 'number' && stored.mentionCount > 0))) {
                isUnread = true;
            }
        }

        if (!isUnread) continue;

        const isChannel = chat.isChannel === true || 
                          chat.type === 'channel' || 
                          chat.isSystem === true || 
                          isSystemChannelId(chatId);
                          
        const isGroup = !isChannel && (
            chat.isGroup === true || 
            chat.type === 'group' || 
            !!chat.groupId
        );

        if (isChannel) {
            unreadChannels++;
        } else if (isGroup) {
            unreadGroups++;
        } else {
            unreadDMs++;
        }
    }

    const updateBadge = (elements, count) => {
        elements.forEach(el => {
            if (!el) return;
            el.textContent = count > 99 ? '99+' : count;
            if (count > 0) {
                el.classList.remove('hidden');
                el.style.display = 'inline-flex';
            } else {
                el.classList.add('hidden');
                el.style.display = 'none';
            }
        });
    };

    updateBadge(document.querySelectorAll('#badge-dms, #badge-chats, #badge-direct'), unreadDMs);
    updateBadge(document.querySelectorAll('#badge-groups'), unreadGroups);
    updateBadge(document.querySelectorAll('#badge-channels'), unreadChannels);
    if (typeof window.updateBrowserTabTitle === 'function') {
        window.updateBrowserTabTitle();
    }
}

window.updateCategoryBadges = updateCategoryBadges;
window.updateBrowserTabTitle();

// Compatibility alias: if code or test looks for #badge-chats, alias to #badge-dms
if (typeof document !== 'undefined') {
    const _origGetElementById = document.getElementById.bind(document);
    document.getElementById = function(id) {
        if (id === 'badge-chats' && !_origGetElementById('badge-chats')) {
            return _origGetElementById('badge-dms');
        }
        return _origGetElementById(id);
    };

    const _origQuerySelector = document.querySelector.bind(document);
    document.querySelector = function(selector) {
        if (selector === '#badge-chats' && !_origQuerySelector('#badge-chats')) {
            return _origQuerySelector('#badge-dms');
        }
        return _origQuerySelector(selector);
    };
}
let userStickers = new Map(); // Map of stickerId -> stickerMetadata for owned stickers
let allowedStickers = new Map(); // Map of stickerId -> stickerMetadata for allowed stickers
let currentStickerPickerMessageId = null; // Sticker ID queued to send
let currentStickerPickerPackId = null; // Parent Pack ID queued to send
let currentStickerPickerUrl = null; // Direct sticker URL queued to send
let currentStickerRequest = null; // To store the current sticker request being viewed by the owner
let activePickerTab = 'emojis'; // Tab switcher in message input picker ('emojis' or 'stickers')
let currentPackPreviewId = null; // Currently previewed pack ID in pop-up modal
const STICKER_UPLOAD_LIMIT = 30; // Max stickers per collection
const STICKERS_PER_PACK_LIMIT = 30;
let currentMuteTarget = null; // Track who we are about to mute
let currentMuteTargetName = null; // Track the name for system announcements
const activeMemberStatusOffs = new Map(); // Store individual status listeners
let activePremiumTab = 'themes'; // Default active tab for premium panel
let typingTimeout = null;
let isCurrentUserPremium = false;
let currentMyBadge = null; // Equipped custom badge for current user

// ---- Crisp Monochrome SVG Icon Helper (UI Chrome) ----
window.getOrionSvg = function(name, size = 16) {
    const p = {
        user: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle>',
        users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><path d="M23 21v-2a4 4 0 0 0-3-3.87"></path><path d="M16 3.13a4 4 0 0 1 0 7.75"></path>',
        shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path>',
        crown: '<path d="m2 4 3 12h14l3-12-6 7-4-7-4 7-6-7zm3 16h14"></path>',
        star: '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon>',
        gem: '<path d="M6 3h12l4 6-10 13L2 9Z"></path><path d="M11 3 8 9l4 13 4-13-3-6"></path><path d="M2 9h20"></path>',
        rocket: '<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"></path><path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"></path>',
        sparkles: '<path d="M12 3l1.912 5.813a2 2 0 0 0 1.275 1.275L21 12l-5.813 1.912a2 2 0 0 0-1.275 1.275L12 21l-1.912-5.813a2 2 0 0 0-1.275-1.275L3 12l5.813-1.912a2 2 0 0 0 1.275-1.275L12 3z"></path>',
        bug: '<path d="m8 2 1.88 1.88"></path><path d="M14.12 3.88 16 2"></path><path d="M9 7.13v-1a3.003 3.003 0 1 1 6 0v1"></path><path d="M12 20c-3.3 0-6-2.7-6-6v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3c0 3.3-2.7 6-6 6"></path><path d="M12 20v-9"></path><path d="M6.53 9C4.6 8.8 3 7.1 3 5"></path><path d="M6 13H2"></path><path d="M3 21c0-2.1 1.7-3.9 3.8-4"></path><path d="M20.97 5c0 2.1-1.6 3.8-3.5 4"></path><path d="M22 13h-4"></path><path d="M17.2 17c2.1.1 3.8 1.9 3.8 4"></path>',
        zap: '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"></polygon>',
        megaphone: '<path d="m3 11 18-5v12L3 14v-3z"></path><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"></path>',
        pin: '<line x1="12" y1="17" x2="12" y2="22"></line><path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24Z"></path>',
        flame: '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"></path>',
        clock: '<circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline>',
        refresh: '<polyline points="23 4 23 10 17 10"></polyline><polyline points="1 20 1 14 7 14"></polyline><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"></path>',
        alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line>',
        message: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>',
        userPlus: '<path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="8.5" cy="7" r="4"></circle><line x1="20" y1="8" x2="20" y2="14"></line><line x1="23" y1="11" x2="17" y2="11"></line>',
        tag: '<path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"></path><line x1="7" y1="7" x2="7.01" y2="7"></line>',
        volume2: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path>',
        volumeX: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><line x1="23" y1="9" x2="17" y2="15"></line><line x1="17" y1="9" x2="23" y2="15"></line>',
        userMinus: '<path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="8.5" cy="7" r="4"></circle><line x1="23" y1="11" x2="17" y2="11"></line>',
        ban: '<circle cx="12" cy="12" r="10"></circle><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"></line>',
        check: '<polyline points="20 6 9 17 4 12"></polyline>',
        close: '<line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line>',
        menu: '<line x1="3" y1="12" x2="21" y2="12"></line><line x1="3" y1="6" x2="21" y2="6"></line><line x1="3" y1="18" x2="21" y2="18"></line>',
        flag: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"></path><line x1="4" y1="22" x2="4" y2="15"></line>',
        fileText: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line>',
        palette: '<circle cx="13.5" cy="6.5" r=".5"></circle><circle cx="17.5" cy="10.5" r=".5"></circle><circle cx="8.5" cy="7.5" r=".5"></circle><circle cx="6.5" cy="12.5" r=".5"></circle><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"></path>',
        search: '<circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line>',
        gamepad: '<rect x="2" y="6" width="20" height="12" rx="4"></rect><line x1="6" y1="12" x2="10" y2="12"></line><line x1="8" y1="10" x2="8" y2="14"></line><circle cx="15" cy="11" r="1"></circle><circle cx="18" cy="13" r="1"></circle>',
        eye: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle>',
        camera: '<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path><circle cx="12" cy="13" r="4"></circle>',
        lock: '<rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path>',
        globe: '<circle cx="12" cy="12" r="10"></circle><line x1="2" y1="12" x2="22" y2="12"></line><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path>',
        bookmark: '<path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"></path>',
        gear: '<circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path>',
        gift: '<polyline points="20 12 20 22 4 22 4 12"></polyline><rect x="2" y="7" width="20" height="5"></rect><line x1="12" y1="22" x2="12" y2="7"></line><path d="M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z"></path><path d="M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z"></path>',
        trees: '<path d="M10 10v.2A3 3 0 0 1 8.9 16H5a3 3 0 0 1-1-5.8V10a3 3 0 0 1 6 0Z"></path><path d="M7 16v6"></path><path d="M13 19v3"></path><path d="M12 19h8.3a1 1 0 0 0 .7-1.7L18 14h.3a1 1 0 0 0 .7-1.7L16 9h.2a1 1 0 0 0 .8-1.7L13 3l-1.4 1.5"></path>',
        waves: '<path d="M2 6c.6.5 1.2 1 2.5 1C7 7 7 5 9.5 5c2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"></path><path d="M2 12c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"></path><path d="M2 18c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"></path>',
        cloudRain: '<line x1="16" y1="13" x2="16" y2="21"></line><line x1="8" y1="13" x2="8" y2="21"></line><line x1="12" y1="15" x2="12" y2="23"></line><path d="M20 16.58A5 5 0 0 0 18 7h-1.26A8 8 0 1 0 4 15.25"></path>',
        sun: '<circle cx="12" cy="12" r="4"></circle><path d="M12 2v2"></path><path d="M12 20v2"></path><path d="m4.93 4.93 1.41 1.41"></path><path d="m17.66 17.66 1.41 1.41"></path><path d="M2 12h2"></path><path d="M20 12h2"></path><path d="m6.34 17.66-1.41 1.41"></path><path d="m19.07 4.93-1.41 1.41"></path>',
        mountain: '<path d="m8 3 4 8 5-5 5 15H2L8 3z"></path>',
        moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"></path>',
        snowflake: '<line x1="2" y1="12" x2="22" y2="12"></line><line x1="12" y1="2" x2="12" y2="22"></line><path d="m20 16-4-4 4-4"></path><path d="m4 8 4 4-4 4"></path><path d="m16 4-4 4-4-4"></path><path d="m8 20 4-4 4 4"></path>',
        leaf: '<path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z"></path><path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12"></path>',
        terminal: '<polyline points="4 17 10 11 4 5"></polyline><line x1="12" y1="19" x2="20" y2="19"></line>',
        contrast: '<circle cx="12" cy="12" r="10"></circle><path d="M12 18a6 6 0 0 0 0-12v12z"></path>',
        cpu: '<rect x="4" y="4" width="16" height="16" rx="2"></rect><rect x="9" y="9" width="6" height="6"></rect><path d="M15 2v2"></path><path d="M15 20v2"></path><path d="M2 15h2"></path><path d="M2 9h2"></path><path d="M20 15h2"></path><path d="M20 9h2"></path><path d="M9 2v2"></path><path d="M9 20v2"></path>',
        hash: '<line x1="4" y1="9" x2="20" y2="9"></line><line x1="4" y1="15" x2="20" y2="15"></line><line x1="10" y1="3" x2="8" y2="21"></line><line x1="16" y1="3" x2="14" y2="21"></line>',
        compass: '<circle cx="12" cy="12" r="10"></circle><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"></polygon>',
        chevronLeft: '<polyline points="15 18 9 12 15 6"></polyline>',
        download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line>',
        hourglass: '<path d="M5 22h14"></path><path d="M5 2h14"></path><path d="M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22"></path><path d="M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2"></path>'
    };
    const inner = p[name] || p.sparkles;
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
};

function formatRoleBadgeHtml(roleInfo, iconSize = 11) {
    if (!roleInfo || !roleInfo.badge) return '';
    const iconHtml = roleInfo.icon ? `<span class="orion-ui-icon">${window.getOrionSvg(roleInfo.icon, iconSize)}</span>` : '';
    return `${iconHtml}<span>${escapeHTML(roleInfo.badge)}</span>`;
}

// ---- Discord-Style Group Roles (Group Exclusive) ----
const GROUP_ROLES = [
    { id: 'admin', label: 'Admin', badge: 'Admin', icon: 'shield', desc: 'Full group management permissions', canManage: true, color: '#ff4d6d' },
    { id: 'mod', label: 'Moderator', badge: 'Mod', icon: 'shield', desc: 'Group moderation permissions', canManage: false, color: '#38ef7d' },
    { id: 'vip', label: 'VIP', badge: 'VIP', icon: 'crown', desc: 'Distinguished group member', canManage: false, color: '#ffd700' },
    { id: 'supporter', label: 'Supporter', badge: 'Supporter', icon: 'star', desc: 'Dedicated group supporter', canManage: false, color: '#ffb300' },
    { id: 'diamond', label: 'Diamond', badge: 'Diamond', icon: 'gem', desc: 'Prestigious member status', canManage: false, color: '#00d2ff' },
    { id: 'pioneer', label: 'Pioneer', badge: 'Pioneer', icon: 'rocket', desc: 'Early member / pioneer', canManage: false, color: '#9d4edd' },
    { id: 'luminary', label: 'Luminary', badge: 'Luminary', icon: 'sparkles', desc: 'Honored group member', canManage: false, color: '#ff70a6' },
    { id: 'overcharged', label: 'Overcharged', badge: 'Overcharged', icon: 'zap', desc: 'High-energy elite member', canManage: false, color: '#f72585' },
    { id: 'member', label: 'Member', badge: '', icon: '', desc: 'Standard group member', canManage: false, color: '#888888' }
];

function getGroupRoleInfo(roleId) {
    if (!roleId) return GROUP_ROLES.find(r => r.id === 'member');
    return GROUP_ROLES.find(r => r.id === roleId) || { id: roleId, label: roleId, badge: '', color: '#888888' };
}

// Backward compatibility helper
function getBadgeInfo(badgeId) {
    return getGroupRoleInfo(badgeId);
}

function updateCurrentUserBadgeUI() {
    // Badges are group roles only; keep global profile badges hidden
    const myProfileBadge = document.getElementById('my-profile-badge');
    if (myProfileBadge) {
        myProfileBadge.style.display = 'none';
        myProfileBadge.innerHTML = '';
    }
    const profileModalBadge = document.getElementById('profile-modal-badge');
    if (profileModalBadge) {
        profileModalBadge.style.display = 'none';
        profileModalBadge.innerHTML = '';
    }
}

function applyCustomBadge(badgeId) {
    updateCurrentUserBadgeUI();
}

// Seasonal & Platform Helpers
window.isChristmasSeason = function() {
    const m = new Date().getMonth();
    return m === 11 || m === 0;
};

window.isMobilePlatform = function() {
    return Boolean(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()) ||
        /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
};

function syncPlatformBodyClass() {
    if (document.body) {
        document.body.classList.toggle('orion-desktop-platform', !window.isMobilePlatform());
    }
}
if (document.body) syncPlatformBodyClass();
document.addEventListener('DOMContentLoaded', syncPlatformBodyClass);

const userNameplateCache = new Map();
const pendingNameplateFetches = new Set();

window.isChristmasReducedMotion = function() {
    return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
};

window.cleanupChristmasComposerEffects = function() {
    const wrapper = document.getElementById('message-input-wrapper');
    if (!wrapper) return;
    wrapper.querySelectorAll('.christmas-composer-frost, .christmas-snowdrift-cap, .christmas-composer-microsnow, .christmas-snow-puff-layer').forEach(el => el.remove());
};

window.syncChristmasComposerEffects = function(isChristmasActive = Boolean(document.body?.classList?.contains('theme-christmas'))) {
    if (!isChristmasActive || !document.body?.classList?.contains('theme-christmas')) {
        window.cleanupChristmasComposerEffects();
        return;
    }
    const wrapper = document.getElementById('message-input-wrapper');
    if (!wrapper) return;

    const createLayer = (cls) => {
        const el = document.createElement('div');
        el.className = cls;
        el.setAttribute('aria-hidden', 'true');
        return el;
    };

    if (!wrapper.querySelector('.christmas-composer-frost')) {
        wrapper.prepend(createLayer('christmas-composer-frost'));
    }
    if (!wrapper.querySelector('.christmas-snowdrift-cap')) {
        wrapper.prepend(createLayer('christmas-snowdrift-cap'));
    }
    if (!wrapper.querySelector('.christmas-snow-puff-layer')) {
        wrapper.prepend(createLayer('christmas-snow-puff-layer'));
    }

    let microLayer = wrapper.querySelector('.christmas-composer-microsnow');
    if (!window.isChristmasReducedMotion()) {
        if (!microLayer) {
            microLayer = createLayer('christmas-composer-microsnow');
            const microFlakeCount = 10;
            for (let i = 0; i < microFlakeCount; i++) {
                const flake = document.createElement('span');
                flake.className = 'christmas-micro-flake';
                const size = (1.8 + (i % 3) * 0.6 + Math.random() * 0.5).toFixed(1);
                const leftPct = (5 + (i * (90 / microFlakeCount)) + (Math.random() * 5 - 2.5)).toFixed(1);
                const sway = ((i % 2 === 0 ? 1 : -1) * (3 + Math.random() * 6)).toFixed(1);
                const swayEnd = (Number(sway) * 0.65).toFixed(1);
                const dur = (3.4 + Math.random() * 2.2).toFixed(2);
                const delay = (-Math.random() * 5.0).toFixed(2);
                flake.style.width = `${size}px`;
                flake.style.height = `${size}px`;
                flake.style.left = `${leftPct}%`;
                flake.style.setProperty('--micro-sway', `${sway}px`);
                flake.style.setProperty('--micro-sway-end', `${swayEnd}px`);
                flake.style.setProperty('--micro-dur', `${dur}s`);
                flake.style.setProperty('--micro-delay', `${delay}s`);
                microLayer.appendChild(flake);
            }
            wrapper.prepend(microLayer);
        }
    } else if (microLayer) {
        microLayer.remove();
    }
};

window.triggerChristmasSnowCapEntrance = function() {
    if (!document.body?.classList?.contains('theme-christmas')) {
        window.cleanupChristmasComposerEffects();
        return;
    }
    window.syncChristmasComposerEffects(true);
    if (window.isChristmasReducedMotion()) return;
    const cap = document.querySelector('#message-input-wrapper .christmas-snowdrift-cap');
    if (!cap) return;
    cap.classList.remove('is-snow-entering');
    void cap.offsetWidth;
    cap.classList.add('is-snow-entering');
};

window.triggerChristmasSendSnowPuff = function() {
    if (!document.body?.classList?.contains('theme-christmas')) {
        window.cleanupChristmasComposerEffects();
        return;
    }
    if (window.isChristmasReducedMotion()) return;
    window.syncChristmasComposerEffects(true);
    const layer = document.querySelector('#message-input-wrapper .christmas-snow-puff-layer');
    if (!layer) return;

    while (layer.children.length > 24) {
        layer.firstElementChild?.remove();
    }

    const flakeCount = 10;
    for (let i = 0; i < flakeCount; i++) {
        const flake = document.createElement('span');
        flake.className = 'christmas-puff-flake';
        const size = (3.0 + Math.random() * 3.5).toFixed(1);
        const rightOffset = (12 + Math.random() * 88).toFixed(1);
        const driftX = (-26 + Math.random() * 52).toFixed(1);
        const driftY = (-18 - Math.random() * 24).toFixed(1);
        const rot = (-180 + Math.random() * 360).toFixed(0);
        const dur = Math.round(660 + Math.random() * 240);
        const delay = Math.round(Math.random() * 110);

        flake.style.width = `${size}px`;
        flake.style.height = `${size}px`;
        flake.style.right = `${rightOffset}px`;
        flake.style.setProperty('--puff-x', `${driftX}px`);
        flake.style.setProperty('--puff-y', `${driftY}px`);
        flake.style.setProperty('--puff-rot', `${rot}deg`);
        flake.style.setProperty('--puff-dur', `${dur}ms`);
        flake.style.setProperty('--puff-delay', `${delay}ms`);

        const cleanup = () => {
            if (flake.parentNode) flake.remove();
        };
        flake.addEventListener('animationend', cleanup, { once: true });
        setTimeout(cleanup, dur + delay + 140);
        layer.appendChild(flake);
    }
};

window.getSantaHatSvgHtml = function(extraClass = '') {
    const cls = extraClass ? `avatar-santa-hat ${extraClass}` : 'avatar-santa-hat';
    return `<svg class="${cls}" viewBox="0 0 64 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <path d="M12 34 C14 14, 30 6, 48 11 C53 12.5, 57 17, 56 22 C50 18, 43 18, 42 25 L41 34 Z" fill="#dc2626"/>
        <path d="M16 32 C19 16, 32 9, 46 13" stroke="#f87171" stroke-width="2.5" stroke-linecap="round" opacity="0.55"/>
        <rect x="8" y="30" width="38" height="10" rx="5" fill="#f8fafc"/>
        <rect x="8" y="30" width="38" height="10" rx="5" stroke="#e2e8f0" stroke-width="1"/>
        <circle cx="56" cy="22" r="5.5" fill="#f8fafc" stroke="#e2e8f0" stroke-width="1"/>
    </svg>`;
};

window.userHasSantaHat = function(uid, explicitNameplate = undefined) {
    if (!window.isChristmasSeason()) return false;
    const raw = explicitNameplate !== undefined
        ? explicitNameplate
        : (uid ? userNameplateCache.get(uid) : null);
    return resolveNameplateId(raw) === 'seasonal-christmas';
};

window.syncSantaHatOnAvatarContainer = function(containerEl, hasHat) {
    if (!containerEl) return;
    containerEl.classList.add('avatar-wrap');
    const existing = containerEl.querySelector(':scope > .avatar-santa-hat');
    if (hasHat) {
        if (!existing) {
            containerEl.insertAdjacentHTML('beforeend', window.getSantaHatSvgHtml());
        }
    } else if (existing) {
        existing.remove();
    }
};

window.updateMessageSantaHatsForUser = function(targetUid) {
    if (!targetUid) return;
    const hasHat = window.userHasSantaHat(targetUid);
    const cont = document.getElementById('messages-container');
    if (!cont) return;
    cont.querySelectorAll(`.msg-wrapper[data-sender-id="${targetUid}"] .msg-avatar-col .avatar-wrap`).forEach(wrap => {
        window.syncSantaHatOnAvatarContainer(wrap, hasHat);
    });
};

const ORION_NAMEPLATES = [
    // Weather (6)
    { id: 'weather-rain', name: 'Midnight Rain', category: 'weather', desc: 'Stormy slate with drifting rain' },
    { id: 'weather-snow', name: 'Arctic Snowfall', category: 'weather', desc: 'Frost night with falling snow' },
    { id: 'weather-storm', name: 'Thunderstorm', category: 'weather', desc: 'Charcoal indigo with lightning shimmer' },
    { id: 'weather-aurora', name: 'Northern Lights', category: 'weather', desc: 'Flowing emerald-violet aurora' },
    { id: 'weather-sunset', name: 'Golden Dusk', category: 'weather', desc: 'Twilight violet into warm amber' },
    { id: 'weather-sakura', name: 'Sakura Breeze', category: 'weather', desc: 'Dusk plum with cherry blossom petals' },
    // Animated (8)
    { id: 'anim-starfield', name: 'Starfield Drift', category: 'animated', desc: 'Deep midnight indigo with drifting starlight' },
    { id: 'anim-embers', name: 'Volcanic Embers', category: 'animated', desc: 'Obsidian crimson with rising ember sparks' },
    { id: 'anim-ocean', name: 'Bioluminescent Tide', category: 'animated', desc: 'Abyssal navy with shifting teal caustics' },
    { id: 'anim-matrix', name: 'Cyber Stream', category: 'animated', desc: 'Dark slate with falling neon data streaks' },
    { id: 'anim-prism', name: 'Holographic Prism', category: 'animated', desc: 'Obsidian glass with sweeping pastel foil' },
    { id: 'anim-eclipse', name: 'Solar Eclipse', category: 'animated', desc: 'Cosmic void with pulsing amber corona' },
    { id: 'anim-plasma', name: 'Nebula Pulse', category: 'animated', desc: 'Flowing violet, magenta & electric-blue clouds' },
    { id: 'anim-synthgrid', name: 'Neon Horizon', category: 'animated', desc: 'Retro purple-blue with scrolling neon grid' },
    // Aesthetic (6)
    { id: 'luxe-obsidian', name: 'Obsidian Gold', category: 'aesthetic', desc: 'Matte obsidian with champagne gold' },
    { id: 'luxe-cyber', name: 'Cyber Neon', category: 'aesthetic', desc: 'Electric cyan and magenta grid' },
    { id: 'luxe-crimson', name: 'Crimson Ember', category: 'aesthetic', desc: 'Volcanic black with glowing embers' },
    { id: 'luxe-emerald', name: 'Emerald Velvet', category: 'aesthetic', desc: 'Deep jade with diagonal glass sheen' },
    { id: 'luxe-nebula', name: 'Deep Nebula', category: 'aesthetic', desc: 'Violet space cloud with starlight' },
    { id: 'luxe-synthwave', name: 'Synthwave', category: 'aesthetic', desc: 'Retro sunset with scanlines' },
    // Seasonal (Dec & Jan)
    { id: 'seasonal-christmas', name: 'Christmas Eve', category: 'seasonal', desc: 'Pine & crimson snowfall + Santa Hat on avatar' }
];

const LEGACY_NAMEPLATE_MAP = {
    'flag-ie': null,
    'flag-ua': null,
    'flag-us': null,
    'flag-gb': null,
    'flag-jp': null,
    'flag-de': null,
    'flag-fr': null,
    'flag-it': null,
    'flag-es': null,
    'flag-pl': null,
    'flag-br': null,
    'flag-ca': null,
    'flag-kr': null,
    'flag-in': null,
    'flag-tr': null,
    'flag-ru': null,
    'gold-elite': 'luxe-obsidian',
    'platinum': 'luxe-obsidian',
    'diamond': 'weather-snow',
    'obsidian': 'luxe-obsidian',
    'titanium': 'luxe-obsidian',
    'royal-black': 'luxe-obsidian',
    'crystal-edge': 'weather-snow',
    'glowing-neon': 'luxe-cyber',
    'rgb-pulse': 'luxe-synthwave',
    'electric-blue': 'luxe-cyber',
    'flame-border': 'anim-embers',
    'frozen-ice': 'weather-snow',
    'galaxy-flow': 'anim-plasma',
    'lightning-strike': 'weather-storm',
    'sakura-bloom': 'weather-sakura',
    'forest-vine': 'luxe-emerald',
    'ocean-wave': 'anim-ocean',
    'autumn-leaves': 'weather-sunset',
    'snowfall': 'weather-snow',
    'emerald-nature': 'luxe-emerald',
    'sunset-glow': 'weather-sunset',
    'cyberpunk-np': 'luxe-cyber',
    'hacker-matrix': 'anim-matrix',
    'pixel-retro': 'anim-synthgrid',
    'sci-fi-hud': 'luxe-cyber',
    'glitch': 'luxe-cyber',
    'console-gamer': 'luxe-emerald',
    'space-commander': 'anim-starfield',
    'pink-hearts': 'weather-sakura',
    'soft-pastel': 'anim-prism',
    'cat-ears': 'weather-sakura',
    'starry-dream': 'anim-starfield',
    'cloud-nine': 'weather-rain',
    'bubble-pop': 'anim-ocean',
    'angel-wings': 'weather-snow',
    'founder': 'luxe-crimson',
    'og-member': 'luxe-obsidian',
    'veteran': 'luxe-obsidian',
    'moderator': 'luxe-cyber',
    'vip': 'luxe-obsidian',
    'legendary': 'anim-eclipse',
    'mythic': 'anim-plasma',
    'elite-member': 'luxe-cyber'
};

function resolveNameplateId(rawId) {
    if (!rawId || rawId === 'none') return null;
    if (String(rawId).startsWith('flag-')) return null;
    if (Object.prototype.hasOwnProperty.call(LEGACY_NAMEPLATE_MAP, rawId)) {
        const mapped = LEGACY_NAMEPLATE_MAP[rawId];
        if (!mapped) return null;
        if (mapped === 'seasonal-christmas' && !window.isChristmasSeason()) return null;
        return ORION_NAMEPLATES.some(n => n.id === mapped) ? mapped : null;
    }
    if (rawId === 'seasonal-christmas' && !window.isChristmasSeason()) return null;
    return ORION_NAMEPLATES.some(n => n.id === rawId) ? rawId : null;
}

function applyNameplateToElement(el, rawId, isEligible = true) {
    if (!el) return null;
    el.classList.remove('has-nameplate');
    Array.from(el.classList).forEach(cls => {
        if (cls.startsWith('nameplate-')) el.classList.remove(cls);
    });
    el.removeAttribute('data-nameplate');

    const resolved = resolveNameplateId(rawId);
    const allowSeasonal = resolved === 'seasonal-christmas' && window.isChristmasSeason();
    const plateId = (isEligible || allowSeasonal) ? resolved : null;
    if (plateId) {
        el.setAttribute('data-nameplate', plateId);
        el.classList.add('has-nameplate', `nameplate-${plateId}`);
    }
    return plateId;
}

window.ORION_NAMEPLATES = ORION_NAMEPLATES;
window.resolveNameplateId = resolveNameplateId;
window.applyNameplateToElement = applyNameplateToElement;

function getSenderBadge(msg) {
    const isDM = !currentChatId || !(currentChatData?.isGroup || currentChatData?.isChannel);
    if (isDM) return null; // Never show badges in DMs
    const roleId = currentChatMemberData?.[msg.sender_id]?.role || msg.sender_role || msg.sender_badge;
    return getGroupRoleInfo(roleId);
}

function updateMessageBadgesForUser(uid, roleId) {
    const isDM = !currentChatId || !(currentChatData?.isGroup || currentChatData?.isChannel);
    const roleInfo = (!isDM && roleId) ? getGroupRoleInfo(roleId) : null;
    document.querySelectorAll(`.msg-wrapper[data-sender-id="${uid}"]`).forEach(wrap => {
        const author = wrap.querySelector('.msg-author');
        if (author) {
            let existingBadge = author.querySelector('.custom-user-badge');
            if (roleInfo && roleInfo.badge) {
                if (!existingBadge) {
                    existingBadge = document.createElement('span');
                    existingBadge.className = 'custom-user-badge';
                    author.appendChild(existingBadge);
                }
                existingBadge.innerHTML = formatRoleBadgeHtml(roleInfo, 11);
                if (roleInfo.color) {
                    existingBadge.style.borderColor = roleInfo.color + '55';
                    existingBadge.style.color = roleInfo.color;
                }
                existingBadge.style.display = 'inline-flex';
            } else if (existingBadge) {
                existingBadge.remove();
            }
        }
    });
}

function createAuthorElement(msg, onClick) {
    const author = document.createElement('span');
    author.className = 'msg-author';
    
    const nameSpan = document.createElement('span');
    nameSpan.className = 'author-name-text';
    const rawSender = msg.sender_name || (msg.sender_id === 'system' ? 'Orion System' : 'User');
    nameSpan.innerText = String(rawSender).substring(0, 15);
    author.appendChild(nameSpan);

    // Explicit badge for System messages
    if (msg.sender_id === 'system' || msg.senderId === 'system' || msg.sender_role === 'system') {
        const systemBadge = document.createElement('span');
        systemBadge.className = 'custom-user-badge orion-system-badge';
        systemBadge.innerHTML = `<span class="orion-ui-icon">${window.getOrionSvg('shield', 11)}</span><span>Orion System</span>`;
        author.appendChild(systemBadge);
        if (onClick) author.onclick = onClick;
        return author;
    }

    // Group-exclusive roles: strictly never show role badge in DMs
    const isDM = !currentChatId || !(currentChatData?.isGroup || currentChatData?.isChannel);
    if (!isDM && msg.sender_id && msg.sender_id !== 'system') {
        let roleId = null;
        if (currentChatMemberData && currentChatMemberData[msg.sender_id]) {
            roleId = currentChatMemberData[msg.sender_id].role;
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

// ---- Basic Notification Settings Store & Controls ----
const DEFAULT_NOTIF_SETTINGS = {
    inAppSounds: true,
    dmNotifications: 'all',    // 'all' | 'mentions' | 'none'
    groupNotifications: 'all', // 'all' | 'mentions' | 'mute'
    unreadBadges: true
};
let notificationPrefs = { ...DEFAULT_NOTIF_SETTINGS };

function loadNotificationSettings() {
    try {
        const raw = localStorage.getItem('orion_notification_settings');
        if (raw) {
            notificationPrefs = Object.assign({}, DEFAULT_NOTIF_SETTINGS, JSON.parse(raw));
        }
    } catch (e) {
        console.warn("Failed to parse local notification settings:", e);
    }
    applyNotificationSettingsUI();
}

function saveNotificationSettings(partialSettings) {
    notificationPrefs = Object.assign(notificationPrefs, partialSettings);
    try {
        localStorage.setItem('orion_notification_settings', JSON.stringify(notificationPrefs));
        if (auth.currentUser) {
            update(ref(db, `users/${auth.currentUser.uid}/notificationSettings`), notificationPrefs).catch(() => {});
        }
    } catch (e) {
        console.warn("Failed to persist notification settings:", e);
    }
    applyNotificationSettingsUI();
}

function applyNotificationSettingsUI() {
    const soundEl = document.getElementById('toggle-inapp-sounds');
    if (soundEl) soundEl.checked = !!notificationPrefs.inAppSounds;

    const msgSoundEl = document.getElementById('toggle-message-sounds');
    if (msgSoundEl) msgSoundEl.checked = localStorage.getItem('orion_sounds_enabled') !== 'false';

    const badgeEl = document.getElementById('toggle-unread-badges');
    if (badgeEl) badgeEl.checked = !!notificationPrefs.unreadBadges;

    document.querySelectorAll('#dm-notification-options .seg-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.val === notificationPrefs.dmNotifications);
    });
    document.querySelectorAll('#group-notification-options .seg-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.val === notificationPrefs.groupNotifications);
    });

    const reqBadge = document.getElementById('friend-requests-badge');
    if (reqBadge && (!notificationPrefs.unreadBadges || reqBadge.innerText === '0')) {
        reqBadge.style.display = 'none';
    }
    document.querySelectorAll('.unread-dot, .mention-badge').forEach(el => {
        el.style.display = notificationPrefs.unreadBadges ? '' : 'none';
    });
}

// Gentle glass notification chime synthesized via standard Web Audio API (fallback)
function playNotificationChime() {
    if (!notificationPrefs.inAppSounds) return;
    try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const now = ctx.currentTime;

        const osc = ctx.createOscillator();
        const gain = ctx.createGain();

        osc.type = 'sine';
        osc.frequency.setValueAtTime(587.33, now); // D5
        osc.frequency.exponentialRampToValueAtTime(880, now + 0.12); // A5

        gain.gain.setValueAtTime(0.12, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);

        osc.connect(gain);
        gain.connect(ctx.destination);

        osc.start(now);
        osc.stop(now + 0.35);
    } catch (e) {
        // Audio context may require interaction gesture, ignore gracefully
    }
}

// Theme-aware audio notification player
function playThemeNotification() {
    if (!notificationPrefs.inAppSounds) return;
    try {
        // Detect active theme class (e.g., theme-retro, theme-cyberpunk)
        const currentTheme = document.body.className.split(' ').find(c => c.startsWith('theme-')) || 'default';

        // Map themes to local audio files
        const soundMap = {
            'theme-retro': 'sounds/retro.mp3',
            'theme-cyberpunk': 'sounds/cyber.mp3',
            'theme-tropical': 'sounds/marimba.mp3',
            'theme-amoled': 'sounds/minimal.mp3',
            'default': 'sounds/default.mp3'
        };

        const soundFile = soundMap[currentTheme] || soundMap['default'];
        const audio = new Audio(soundFile);
        audio.volume = 0.6;
        audio.play().catch(e => {
            console.warn("[Audio] Blocked by browser or missing file:", e);
            playNotificationChime();
        });
    } catch (err) {
        console.error("[Audio] Failed to play theme sound:", err);
    }
}
window.playThemeNotification = playThemeNotification;

// Lightweight zero-asset Web Audio message chime
window.playOrionSound = function(type = 'incoming') {
    if (localStorage.getItem('orion_sounds_enabled') === 'false') return;
    const now = Date.now();
    if (now - (window._lastSoundAt || 0) < 350) return; // Anti-spam cooldown
    window._lastSoundAt = now;

    try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        if (!window._orionAudioCtx) window._orionAudioCtx = new AudioCtx();
        const ctx = window._orionAudioCtx;
        if (ctx.state === 'suspended') ctx.resume().catch(() => {});

        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';

        const t = ctx.currentTime;
        if (type === 'incoming') {
            osc.frequency.setValueAtTime(520, t);
            osc.frequency.exponentialRampToValueAtTime(740, t + 0.06);
            gain.gain.setValueAtTime(0.001, t);
            gain.gain.linearRampToValueAtTime(0.06, t + 0.012);
            gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.13);
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start(t);
            osc.stop(t + 0.14);
        }
    } catch (e) {}
};

const recentIncomingNotifyMap = new Map();

function notifyIncomingMessage({ chatId, title, body, fallbackText }) {
    const incomingChatId = chatId || null;

    if (incomingChatId && window.isActivelyReadingChat(incomingChatId)) {
        // User is actively looking at this chat: do not show a toast or play sound
        return;
    }

    const targetChatData = incomingChatId ? (allChatsStore.get(incomingChatId) || (incomingChatId === currentChatId ? currentChatData : null)) : null;
    const isDm = incomingChatId ? (targetChatData ? !(targetChatData.isGroup || targetChatData.isChannel || targetChatData.type === 'channel' || isSystemChannelId(incomingChatId)) : !isSystemChannelId(incomingChatId)) : false;
    if (isDm && notificationPrefs.dmNotifications === 'none') {
        return;
    }
    if (incomingChatId && !isDm && notificationPrefs.groupNotifications === 'mute') {
        return;
    }

    if (incomingChatId) {
        const now = Date.now();
        const lastAt = recentIncomingNotifyMap.get(incomingChatId) || 0;
        if (now - lastAt < 2000) return; // Deduplicate FCM + RTDB double triggers
        recentIncomingNotifyMap.set(incomingChatId, now);
    }

    const messageHtml = body
        ? `<strong>${escapeHTML(title || 'New Message')}</strong><br>${escapeHTML(body)}`
        : (fallbackText || `New message in ${escapeHTML(title || 'Chat')}`);

    const onToastClick = incomingChatId ? () => {
        if (typeof openChat === 'function') {
            openChat(incomingChatId, title || 'Chat');
        } else if (typeof loadChat === 'function') {
            loadChat(incomingChatId);
        } else if (typeof selectChat === 'function') {
            selectChat(incomingChatId);
        } else {
            const sidebarItem = document.getElementById(`link-${incomingChatId}`) ||
                document.getElementById(`chat-${incomingChatId}`) ||
                document.querySelector(`[data-id="${incomingChatId}"]`);
            if (sidebarItem) sidebarItem.click();
        }

        if (typeof closeSidebarDrawer === 'function') {
            closeSidebarDrawer();
        }
        const sidebar = document.querySelector('.glass-sidebar');
        if (sidebar && window.innerWidth <= 768) {
            sidebar.classList.remove('sidebar-open');
            document.body.classList.remove('sidebar-open');
        }
    } : null;

    showNotification(messageHtml, 'info', onToastClick);
    playThemeNotification();
}

// ---- UI preferences (stored per device) ----
const uiPrefs = {
    get(k) {
        try {
            const val = localStorage.getItem('orion_' + k);
            if (k === 'lg') {
                return val !== 'false' && val !== '0';
            }
            return val === '1' || val === 'true';
        } catch (e) {
            return k === 'lg';
        }
    },
    set(k, v) {
        try {
            if (k === 'lg') {
                localStorage.setItem('orion_' + k, v ? '1' : 'false');
            } else {
                localStorage.setItem('orion_' + k, v ? '1' : '0');
            }
        } catch (e) {}
    }
};
function applyUiPrefs() {
    const perf = uiPrefs.get('perf');
    const isBeta = document.body.classList.contains('orion-beta');
    document.body.classList.toggle('perf-mode', perf);
    document.body.classList.toggle('no-blur', uiPrefs.get('noblur'));
    document.body.classList.toggle('lg-still', uiPrefs.get('lgstill'));
    // Liquid glass: enabled by default unless explicitly disabled, and paused cleanly when Orion 2.0 Beta is active
    const lg = uiPrefs.get('lg') && !perf && !isBeta;
    document.body.classList.toggle('liquid-glass', lg);
    document.body.classList.toggle('theme-liquid-glass', lg);
    setLiquidCursorLight(lg && !uiPrefs.get('lgstill'));
}

// Soft glow that follows the cursor over the glass (compositor-only: one transform per frame)
let _lgLightOn = false, _lgRaf = 0, _lgX = 0, _lgY = 0;
function _lgMove(e) {
    if (e.pointerType === 'touch') return;
    _lgX = e.clientX; _lgY = e.clientY;
    if (_lgRaf) return;
    _lgRaf = requestAnimationFrame(() => {
        _lgRaf = 0;
        const el = document.getElementById('lg-cursor-light');
        if (el) { el.style.transform = `translate3d(${_lgX - 280}px, ${_lgY - 280}px, 0)`; el.classList.add('on'); }
    });
}
function _lgLeave() { document.getElementById('lg-cursor-light')?.classList.remove('on'); }
function setLiquidCursorLight(on) {
    if (on === _lgLightOn) return;
    _lgLightOn = on;
    if (on) {
        window.addEventListener('pointermove', _lgMove, { passive: true });
        document.documentElement.addEventListener('pointerleave', _lgLeave);
    } else {
        window.removeEventListener('pointermove', _lgMove);
        document.documentElement.removeEventListener('pointerleave', _lgLeave);
        _lgLeave();
    }
}
function syncUiPrefToggles() {
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.checked = v; };
    set('toggle-liquid-glass', uiPrefs.get('lg'));
    set('toggle-perf-mode', uiPrefs.get('perf'));
    set('toggle-no-blur', uiPrefs.get('noblur'));
    set('toggle-lg-anim', !uiPrefs.get('lgstill'));
}
document.addEventListener('DOMContentLoaded', applyUiPrefs);
applyUiPrefs();


// Internal Game Tracking
let activeGameId = null;
let activeGameChatId = null;
let activeLobbyPlayerRef = null;
let gameStartedLocally = false;
let canSkipPrize = false;
let prizeTimeout = null;
let flagsRoundTimerId = null;
let flagsNextRoundTimeoutId = null;
let flagsStealSkipDelayTimeoutId = null;
let flagsIsRoundLocked = false;
let flagsIsChestLocked = false;
let flagsCurrentRoundId = 0;
let flagsLastRenderedFinishedGameId = null;
let flagsTimeoutFinishSubmitted = false;
let availableFlags = [];
let lobbyGameUnsub = null;
let wordleGameUnsub = null;
let flagsGameUnsub = null;
let doodleUnsubs = [];
let currentDoodleTurn = -1;
let isSubmittingDoodleGuess = false;
let isAdvancingDoodleTurn = false;
let activeDoodleTimerInt = null;
let activeDoodleChoiceTimerInt = null;
let activeDoodleRevealTimeout = null;
let lastNotifiedDoodleAdvanceAt = 0;
let podiumCloseTimeout = null;

function clearDoodleTimers() {
    if (activeDoodleTimerInt) {
        clearInterval(activeDoodleTimerInt);
        activeDoodleTimerInt = null;
    }
    if (activeDoodleChoiceTimerInt) {
        clearInterval(activeDoodleChoiceTimerInt);
        activeDoodleChoiceTimerInt = null;
    }
    if (activeDoodleRevealTimeout) {
        clearTimeout(activeDoodleRevealTimeout);
        activeDoodleRevealTimeout = null;
    }
}

function cleanupLobbyCardListeners() {
    activeLobbyCardUnsubs.forEach(unsub => {
        if (typeof unsub === 'function') unsub();
    });
    activeLobbyCardUnsubs.clear();
}

function normalizeGameTypeKey(rawType) {
    const t = String(rawType || '').toLowerCase().trim();
    if (t === 'wordle' || t === 'word rush') return 'wordle';
    if (t === 'doodle' || t === 'doodle dash') return 'doodle';
    if (t === 'spy' || t.includes('spy')) return 'spy';
    return 'flags';
}

function getGameDisplayTitle(rawType) {
    const key = normalizeGameTypeKey(rawType);
    if (key === 'wordle') return 'Word Rush';
    if (key === 'doodle') return 'Doodle Dash';
    if (key === 'spy') return 'Spy';
    return 'World Flags';
}

function getPlayerDisplayName(playerEntry) {
    if (!playerEntry) return 'Player';
    if (typeof playerEntry === 'string') return playerEntry;
    return playerEntry.name || 'Player';
}

function cleanupDoodleListeners() {
    clearDoodleTimers();
    doodleUnsubs.forEach(u => {
        if (typeof u === 'function') u();
    });
    doodleUnsubs = [];
    const cvs = document.getElementById('doodle-canvas');
    if (cvs) {
        cvs.onpointerdown = null;
        cvs.onpointermove = null;
        cvs.onpointerup = null;
        cvs.onpointercancel = null;
    }
}

let podiumLiveUnsub = null;

function cleanupPodiumLiveListener() {
    if (podiumLiveUnsub) {
        podiumLiveUnsub();
        podiumLiveUnsub = null;
    }
}

function isGameInProgressStatus(status) {
    return ['playing', 'active', 'choosing', 'reveal', 'clues', 'voting', 'spy_guess'].includes(status);
}

function buildLockedPlayersSnapshot(playersObj = {}) {
    const snapshot = {};
    Object.entries(playersObj || {}).forEach(([uid, p]) => {
        if (!p || typeof p !== 'object') return;
        const uname = getPlayerDisplayName(p);
        snapshot[uid] = {
            uid,
            username: uname,
            name: uname,
            avatar: p.avatar || '',
            nameplate: p.nameplate || null,
            joinedAt: p.joinedAt || Date.now(),
            leftLobby: false,
            active: true
        };
    });
    return snapshot;
}

function getMergedGameRoster(gameData) {
    if (!gameData || typeof gameData !== 'object') return [];
    const locked = gameData.lockedPlayers || {};
    const players = gameData.players || {};
    const results = gameData.results || {};
    const scores = gameData.scores || {};
    const uidSet = new Set([
        ...Object.keys(locked),
        ...Object.keys(results),
        ...Object.keys(players)
    ]);
    return Array.from(uidSet).map(uid => {
        const l = (locked[uid] && typeof locked[uid] === 'object') ? locked[uid] : {};
        const p = (players[uid] && typeof players[uid] === 'object') ? players[uid] : {};
        const r = (results[uid] && typeof results[uid] === 'object') ? results[uid] : {};
        const goldVal = r.gold ?? p.gold ?? scores[uid] ?? l.gold ?? 0;
        const scoreVal = r.score ?? p.score ?? scores[uid] ?? l.score ?? 0;
        const attemptsVal = r.attempts ?? p.attempts ?? r.guesses ?? p.guesses ?? 0;
        const wonVal = Boolean(r.won ?? p.won ?? r.solved ?? p.solved);
        const finishedAtVal = r.finishedAt ?? p.finishedAt ?? null;
        const finishedVal = Boolean(r.finished ?? p.finished ?? finishedAtVal);
        const leftLobbyVal = Boolean(p.leftLobby ?? l.leftLobby ?? r.leftLobby);
        return {
            uid,
            name: l.username || l.name || p.username || p.name || r.username || r.name || 'Player',
            avatar: l.avatar || p.avatar || r.avatar || '',
            nameplate: l.nameplate || p.nameplate || r.nameplate || null,
            joinedAt: l.joinedAt || p.joinedAt || 0,
            gold: Number(goldVal || 0),
            score: Number(scoreVal || 0),
            attempts: Number(attemptsVal || 0),
            guesses: Number(attemptsVal || 0),
            won: wonVal,
            solved: wonVal,
            finished: finishedVal,
            finishedAt: finishedAtVal,
            leftLobby: leftLobbyVal,
            active: !leftLobbyVal
        };
    });
}

function rankWordRushRoster(roster) {
    return [...roster].sort((a, b) => {
        if (a.won !== b.won) return a.won ? -1 : 1;
        if (a.won && b.won) {
            if (a.attempts !== b.attempts) return a.attempts - b.attempts;
            return (a.finishedAt || Infinity) - (b.finishedAt || Infinity);
        }
        if (a.finished !== b.finished) return a.finished ? -1 : 1;
        if (a.finished && b.finished) {
            return (a.finishedAt || Infinity) - (b.finishedAt || Infinity);
        }
        if (a.leftLobby !== b.leftLobby) return a.leftLobby ? 1 : -1;
        return (a.joinedAt || 0) - (b.joinedAt || 0);
    });
}

async function checkAndFinalizeWordleIfComplete(chatId, gameId, gameData) {
    if (!chatId || !gameId || !gameData) return false;
    if (gameData.status === 'finished') return true;
    const roster = getMergedGameRoster(gameData);
    const timerExpired = Boolean(gameData.endTime && window.getServerTime() >= gameData.endTime);
    const allResolved = roster.length > 0 && roster.every(p => p.finished || p.leftLobby);
    if (!allResolved && !timerExpired) return false;

    const gameRef = ref(db, `games/${chatId}/${gameId}`);
    try {
        await runTransaction(gameRef, (current) => {
            if (!current || current.status === 'finished') return current;
            current.status = 'finished';
            current.finishedAt = window.getServerTime();
            return current;
        });
        if (gameData.inviteMsgId) {
            update(ref(db, `messages/${chatId}/${gameData.inviteMsgId}`), { expired: true }).catch(() => {});
        }
        return true;
    } catch (_) {
        return false;
    }
}

// --- GAME LOGIC ---
async function startGame(gameId, chatId = activeGameChatId || currentChatId) {
    if (!chatId || !gameId) {
        console.error('[Game] startGame called without chatId or gameId:', { chatId, gameId });
        return;
    }

    try {
        const targetGameRef = ref(db, `games/${chatId}/${gameId}`);
        const freshGameSnap = await get(targetGameRef);
        const gData = freshGameSnap.val();
        if (!gData) {
            console.error('[Game] startGame failed: game node not found at', `games/${chatId}/${gameId}`);
            showNotification("Game lobby no longer exists.", "error");
            return;
        }

        const freshPlayersList = Object.keys(gData.players || {});
        const lobbyType = normalizeGameTypeKey(gData.type || gData.gameType);
        if (lobbyType === 'spy') {
            if (freshPlayersList.length < 3) {
                return showNotification("Need at least 3 players to start Spy!", "error");
            }
            await window.startSpyGame(chatId, gameId);
            return;
        }
        if (freshPlayersList.length < 2) {
            return showNotification("Waiting for at least one more player to join!", "error");
        }

        const now = window.getServerTime();
        const lockedPlayers = buildLockedPlayersSnapshot(gData.players || {});

        if (lobbyType === 'doodle') {
            let rounds = 3;
            const activeRoundBtn = document.querySelector('.round-btn.active');
            if (activeRoundBtn) rounds = parseInt(activeRoundBtn.getAttribute('data-val'), 10) || 3;

            const firstDrawerUid = freshPlayersList[0];
            const options = [];
            while (options.length < 3) {
                const word = DOODLE_WORDS[Math.floor(Math.random() * DOODLE_WORDS.length)];
                if (!options.includes(word)) options.push(word);
            }

            const durationMs = 60000;
            lastNotifiedDoodleAdvanceAt = 0;
            await update(targetGameRef, {
                status: 'choosing',
                type: 'doodle',
                gameType: 'Doodle Dash',
                rosterLocked: true,
                lockedPlayers,
                startTime: now,
                startedAt: now,
                endTime: now + durationMs,
                turnOrder: freshPlayersList,
                currentTurnIndex: 0,
                currentRound: 1,
                maxRounds: rounds,
                drawer: firstDrawerUid,
                drawerUid: firstDrawerUid,
                wordOptions: options,
                guessedPlayers: null,
                turnLocks: null,
                lastAdvanceReason: null,
                lastAdvanceAt: null,
                turnExpiresAt: now + 10000 // 10 seconds to choose
            });
        } else if (lobbyType === 'wordle') {
            const targetWord = WORD_RUSH_WORDS[Math.floor(Math.random() * WORD_RUSH_WORDS.length)];
            const durationMs = 5 * 60000;
            await update(targetGameRef, {
                status: 'playing',
                type: 'wordle',
                gameType: 'Word Rush',
                rosterLocked: true,
                lockedPlayers,
                targetWord: targetWord,
                startTime: now,
                startedAt: now,
                endTime: now + durationMs
            });
        } else {
            const slider = document.getElementById('game-duration-slider');
            const duration = (slider ? parseInt(slider.value, 10) : 5) || 5;
            const durationMs = duration * 60000;
            await update(targetGameRef, {
                status: 'playing',
                type: 'flags',
                gameType: 'World Flags',
                rosterLocked: true,
                lockedPlayers,
                duration: duration,
                startTime: now,
                startedAt: now,
                endTime: now + durationMs
            });
        }
    } catch (err) {
        console.error('[Game] startGame error:', err);
        showNotification('Could not start game: ' + (err.code || err.message || 'Unknown error'), 'error');
    }
}
window.startGame = startGame;

async function setupGameLobby(gameType = 'flags', existingGameId = null) {
    if (!currentChatId) {
        showNotification("Please select a chat to play games.", "info");
        return;
    }
    if (!auth.currentUser) {
        showNotification("Please sign in to play games.", "error");
        return;
    }

    if (podiumCloseTimeout) {
        clearTimeout(podiumCloseTimeout);
        podiumCloseTimeout = null;
    }
    cleanupPodiumLiveListener();
    if (lobbyGameUnsub) {
        lobbyGameUnsub();
        lobbyGameUnsub = null;
    }
    if (wordleGameUnsub) {
        wordleGameUnsub();
        wordleGameUnsub = null;
    }
    if (flagsGameUnsub) {
        flagsGameUnsub();
        flagsGameUnsub = null;
    }
    if (typeof clearFlagsGameTimers === 'function') clearFlagsGameTimers();
    flagsIsRoundLocked = false;
    flagsIsChestLocked = false;
    flagsCurrentRoundId++;
    flagsLastRenderedFinishedGameId = null;
    flagsTimeoutFinishSubmitted = false;
    if (activeLobbyPlayerRef) {
        try { await onDisconnect(activeLobbyPlayerRef).cancel(); } catch (_) {}
        activeLobbyPlayerRef = null;
    }
    cleanupDoodleListeners();
    if (typeof window.closeSpyGame === 'function') window.closeSpyGame(false);
    currentDoodleTurn = -1;
    currentDoodleRound = -1;
    currentDoodleStatus = null;
    isSubmittingDoodleGuess = false;
    isAdvancingDoodleTurn = false;
    gameStartedLocally = false;

    try {
        const chatId = currentChatId;
        const myUid = auth.currentUser.uid;
        const myName = document.getElementById('current-user-name')?.innerText || auth.currentUser.displayName || 'Player';
        const isCreator = !existingGameId;

        let gameId = existingGameId;
        let gameRef;
        let gameData = null;

        if (isCreator) {
            gameRef = push(ref(db, `games/${chatId}`));
            gameId = gameRef.key;
        } else {
            gameRef = ref(db, `games/${chatId}/${gameId}`);
            const gameSnap = await get(gameRef);
            if (!gameSnap.exists()) {
                showNotification("This game lobby has closed or expired.", "info");
                return;
            }
            gameData = gameSnap.val();

            // Handle 5-minute empty lobby closure
            if (gameData && gameData.emptySince && (Date.now() - gameData.emptySince > 5 * 60 * 1000)) {
                if (gameData.inviteMsgId) {
                    await update(ref(db, `messages/${chatId}/${gameData.inviteMsgId}`), { expired: true });
                }
                await remove(gameRef);
                showNotification("This game lobby expired due to inactivity.", "info");
                return;
            }

            if (gameData && gameData.status === 'finished') {
                openMatchPodiumView(gameId, chatId, gameData);
                return;
            }

            if (gameData && (gameData.rosterLocked || gameData.status !== 'lobby')) {
                const lockedMap = gameData.lockedPlayers || gameData.players || {};
                const myLocked = lockedMap[myUid];
                const myPlayer = gameData.players?.[myUid];
                const myResult = gameData.results?.[myUid];
                const isInLocked = Boolean(myLocked || myPlayer || myResult);

                if (!isInLocked) {
                    showNotification("This game has already started and the roster is locked.", "error");
                    return;
                }

                const hasFinished = Boolean(myResult?.finished || myPlayer?.finished || myPlayer?.finishedAt || myLocked?.finished);
                if (hasFinished) {
                    openMatchPodiumView(gameId, chatId, gameData);
                    return;
                }

                if (myPlayer?.leftLobby || myLocked?.leftLobby) {
                    showNotification("You already left this match.", "info");
                    return;
                }

                showNotification("This game is already in progress!", "error");
                return;
            }
        }

        activeGameId = gameId;
        activeGameChatId = chatId;

        const effectiveType = normalizeGameTypeKey((!isCreator && gameData) ? (gameData.type || gameData.gameType) : gameType);
        const displayGameType = getGameDisplayTitle(effectiveType);

        const lobbyTitle = document.getElementById('game-lobby-title');
        if (lobbyTitle) {
            lobbyTitle.innerText = `Game Settings: ${displayGameType}`;
        }
        const initialDoodleSettings = document.getElementById('doodle-settings');
        if (initialDoodleSettings) {
            initialDoodleSettings.style.display = effectiveType === 'doodle' ? 'flex' : 'none';
        }
        const initialDurationGroup = document.getElementById('game-duration-slider')?.closest('.field-group');
        if (initialDurationGroup) {
            initialDurationGroup.style.display = (isCreator && effectiveType === 'flags') ? 'block' : 'none';
        }

        const fgm = document.getElementById('flag-game-lobby-modal');
        if (fgm) openAnimatedModal(fgm);

        // If creator, setup initial game state under games/${chatId}/${gameId} and send invite message
        const myAvatar = window.currentUserData?.profilePic || '';
        const myNameplate = window.currentUserData?.nameplate || null;
        if (isCreator) {
            await set(gameRef, {
                gameId: gameId,
                gameType: displayGameType,
                type: effectiveType,
                host: myUid,
                hostId: myUid,
                creator: myUid,
                status: 'lobby',
                rosterLocked: false,
                players: {
                    [myUid]: {
                        uid: myUid,
                        username: myName,
                        name: myName,
                        avatar: myAvatar,
                        nameplate: myNameplate,
                        gold: 0,
                        score: 0,
                        joinedAt: serverTimestamp(),
                        leftLobby: false,
                        active: true
                    }
                },
                createdAt: Date.now()
            });

            // Send invite message containing gameId and gameType
            const msgRef = push(ref(db, `messages/${chatId}`));
            await update(msgRef, {
                sender: myUid,
                sender_id: myUid,
                sender_name: myName,
                text: `\u{1F3AE} Created a ${displayGameType} lobby!`,
                isGameInvite: true,
                gameInvite: true,
                gameId: gameId,
                gameType: displayGameType,
                type: effectiveType,
                timestamp: typeof window.getServerTime === 'function' ? window.getServerTime() : Date.now(),
                createdAt: serverTimestamp(),
                sender_badge: (isCurrentUserPremium && currentMyBadge) ? currentMyBadge : null
            });

            await update(gameRef, { inviteMsgId: msgRef.key });

            await update(ref(db, `chats/${chatId}`), {
                last_message: `\u{1F3AE} ${myName} started a game!`,
                timestamp: serverTimestamp()
            });
        }

        // Join the lobby
        const playerRef = ref(db, `games/${chatId}/${gameId}/players/${myUid}`);
        activeLobbyPlayerRef = playerRef;
        await update(playerRef, {
            uid: myUid,
            username: myName,
            name: myName,
            avatar: myAvatar,
            nameplate: myNameplate,
            gold: 0,
            score: 0,
            joinedAt: serverTimestamp(),
            leftLobby: false,
            active: true
        });
        await update(gameRef, { emptySince: null });
        onDisconnect(playerRef).remove();

        lobbyGameUnsub = onValue(gameRef, async (snap) => {
            const data = snap.val();
            if (!data) {
                closeAnimatedModal(document.getElementById('flag-game-lobby-modal'));
                if (lobbyGameUnsub) {
                    lobbyGameUnsub();
                    lobbyGameUnsub = null;
                }
                return;
            }

            if ((data.status === 'playing' || data.status === 'active' || data.status === 'choosing' || data.status === 'reveal' || data.status === 'clues' || data.status === 'voting' || data.status === 'spy_guess') && !gameStartedLocally) {
                gameStartedLocally = true;
                activeGameId = gameId;
                activeGameChatId = chatId;
                if (lobbyGameUnsub) {
                    lobbyGameUnsub();
                    lobbyGameUnsub = null;
                }
                try { await onDisconnect(playerRef).cancel(); } catch (_) {}
                if (activeLobbyPlayerRef === playerRef) activeLobbyPlayerRef = null;
                const resolvedType = normalizeGameTypeKey(data.type || data.gameType || effectiveType);
                if (resolvedType === 'wordle') {
                    closeAnimatedModal(document.getElementById('flag-game-lobby-modal'));
                    startWordleGame(data, gameId, chatId);
                } else if (resolvedType === 'doodle' && data.status !== 'finished') {
                    closeAnimatedModal(document.getElementById('flag-game-lobby-modal'));
                    startDoodleGame(data, gameId, chatId);
                } else if (resolvedType === 'spy' && data.status !== 'finished') {
                    closeAnimatedModal(document.getElementById('flag-game-lobby-modal'));
                    window.openSpyGame(gameId, chatId);
                } else {
                    startLocalGameUI(data, gameId, chatId);
                }
                return;
            }

            if (data.status === 'finished') {
                closeAnimatedModal(document.getElementById('flag-game-lobby-modal'));
                if (lobbyGameUnsub) {
                    lobbyGameUnsub();
                    lobbyGameUnsub = null;
                }
                return;
            }

            const lobbyType = normalizeGameTypeKey(data.type || data.gameType || effectiveType);
            if (lobbyTitle) {
                lobbyTitle.innerText = `Game Settings: ${getGameDisplayTitle(lobbyType)}`;
            }

            const players = data.players || {};
            const playerUids = Object.keys(players);
            const currentHostUid = data.hostId || data.host;

            // Host Transfer Logic: If host is missing, oldest player claims host
            if (playerUids.length > 0 && (!currentHostUid || !players[currentHostUid])) {
                let oldestUid = playerUids[0];
                let oldestTime = players[oldestUid]?.joinedAt || Date.now();
                for (const uid of playerUids) {
                    const pTime = players[uid]?.joinedAt || Date.now();
                    if (pTime < oldestTime) {
                        oldestUid = uid;
                        oldestTime = pTime;
                    }
                }
                if (oldestUid === myUid) {
                    update(gameRef, { host: myUid, hostId: myUid });
                }
            }

            const list = document.getElementById('lobby-players-list');
            if (list) {
                list.innerHTML = '';
                playerUids.forEach(uid => {
                    const div = document.createElement('div');
                    div.className = 'selection-item';
                    const isHost = uid === currentHostUid;
                    div.innerText = `\u{1F3AE} ${getPlayerDisplayName(players[uid])} ${isHost ? '\u{1F451}' : ''}`;
                    list.appendChild(div);
                });
            }

            const startBtn = document.getElementById('start-game-btn');
            if (startBtn) {
                const isHost = myUid === currentHostUid;
                const durationGroup = document.getElementById('game-duration-slider')?.closest('.field-group');
                if (durationGroup) durationGroup.style.display = (isHost && lobbyType === 'flags') ? 'block' : 'none';
                const doodleSettings = document.getElementById('doodle-settings');
                if (doodleSettings) doodleSettings.style.display = (isHost && lobbyType === 'doodle') ? 'flex' : 'none';

                startBtn.style.display = isHost ? 'block' : 'none';
                startBtn.disabled = lobbyType === 'spy' ? playerUids.length < 3 : (!currentChatData?.isGroup && playerUids.length < 2);
                startBtn.onclick = () => startGame(gameId, chatId);
            }
        });
    } catch (err) {
        console.error('[Game] Lobby initialization failed:', err);
        showNotification('Could not open game lobby: ' + (err.code || err.message), 'error');
        const modal = document.getElementById('flag-game-lobby-modal');
        if (modal) closeAnimatedModal(modal);
    }
}

function initFlagGame() {
    const pm = document.getElementById('plus-menu');
    if (pm) {
        pm.classList.add('hidden');
        pm.style.display = 'none';
    }
    setupGameLobby();
}
window.initFlagGame = initFlagGame;

let activeFlagGameStatus = null;

window.confirmCloseActiveGame = function(isActiveGame, onConfirmClose) {
    if (typeof onConfirmClose !== 'function') return;
    if (!isActiveGame) {
        onConfirmClose();
        return;
    }

    const modal = document.getElementById('game-leave-confirm-modal');
    const stayBtn = document.getElementById('game-leave-stay-btn');
    const leaveBtn = document.getElementById('game-leave-confirm-btn');
    if (!modal || !stayBtn || !leaveBtn) {
        onConfirmClose();
        return;
    }

    const closePrompt = () => {
        if (typeof closeAnimatedModal === 'function') {
            closeAnimatedModal(modal);
        } else {
            modal.style.display = 'none';
        }
    };

    stayBtn.onclick = () => closePrompt();
    leaveBtn.onclick = () => {
        closePrompt();
        onConfirmClose();
    };

    if (typeof openAnimatedModal === 'function') {
        openAnimatedModal(modal);
    } else {
        modal.style.display = 'flex';
    }
};

function clearFlagsGameTimers() {
    if (window.flagsGameInterval) {
        clearInterval(window.flagsGameInterval);
        window.flagsGameInterval = null;
    }
    if (gameTimerInterval) {
        clearInterval(gameTimerInterval);
        gameTimerInterval = null;
    }
    if (flagsRoundTimerId) {
        clearInterval(flagsRoundTimerId);
        flagsRoundTimerId = null;
    }
    if (flagsNextRoundTimeoutId) {
        clearTimeout(flagsNextRoundTimeoutId);
        flagsNextRoundTimeoutId = null;
    }
    if (prizeTimeout) {
        clearTimeout(prizeTimeout);
        prizeTimeout = null;
    }
    if (flagsStealSkipDelayTimeoutId) {
        clearTimeout(flagsStealSkipDelayTimeoutId);
        flagsStealSkipDelayTimeoutId = null;
    }
    canSkipPrize = false;
    flagsIsChestLocked = false;
    const wrongOverlay = document.getElementById('wrong-notification');
    if (wrongOverlay) wrongOverlay.style.display = 'none';
}

function shuffleFlagsArray(items) {
    const arr = Array.isArray(items) ? [...items] : [];
    for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
}

function getValidatedCountriesList() {
    return COUNTRIES_LIST.filter(item => item && typeof item.n === 'string' && item.n.trim() && typeof item.c === 'string' && /^[a-z]{2}$/i.test(item.c.trim()));
}

function refillFlagDeck(lastCountryCode = null) {
    const valid = getValidatedCountriesList();
    const shuffled = shuffleFlagsArray(valid);
    if (lastCountryCode && shuffled.length > 1) {
        const topCode = shuffled[shuffled.length - 1]?.c?.toLowerCase();
        if (topCode === String(lastCountryCode).toLowerCase()) {
            const swapIdx = Math.floor(Math.random() * (shuffled.length - 1));
            [shuffled[shuffled.length - 1], shuffled[swapIdx]] = [shuffled[swapIdx], shuffled[shuffled.length - 1]];
        }
    }
    availableFlags = shuffled;
}

function performCloseFlagsGame() {
    const ui = document.getElementById('flags-game-ui'); // Match your exact ID
    if (ui) ui.style.display = 'none';
    clearFlagsGameTimers();
    if (flagsGameUnsub) {
        flagsGameUnsub();
        flagsGameUnsub = null;
    }
    if (typeof clearFlagsGameTimers === 'function') clearFlagsGameTimers();
    flagsIsRoundLocked = false;
    flagsIsChestLocked = false;
    flagsCurrentRoundId++;
    flagsLastRenderedFinishedGameId = null;
    flagsTimeoutFinishSubmitted = false;
    flagsCurrentRoundId++;
    flagsIsRoundLocked = false;
    flagsIsChestLocked = false;
    flagsLastRenderedFinishedGameId = null;
    flagsTimeoutFinishSubmitted = false;
    currentFlagTarget = null;
    availableFlags = [];
    gameStartedLocally = false;
    activeFlagGameStatus = null;
    const screen = document.getElementById('flag-game-screen');
    if (screen) {
        closeAnimatedModal(screen);
        screen.style.display = 'none';
    }
    // Clear the end screen if it's visible
    const endScreen = document.getElementById('flags-end-screen');
    if (endScreen) {
        endScreen.style.display = 'none';
        endScreen.innerHTML = '';
    }
}

window.closeFlagsGame = function(force = false) {
    const podiumVisible = document.getElementById('podium-area')?.style.display === 'flex';
    const isActive = !force && Boolean(
        gameStartedLocally &&
        activeGameChatId &&
        activeGameId &&
        activeFlagGameStatus !== 'finished' &&
        !podiumVisible
    );
    window.confirmCloseActiveGame(isActive, async () => {
        const chatId = activeGameChatId;
        const gameId = activeGameId;
        cleanupPodiumLiveListener();
        performCloseFlagsGame();
        if (isActive && chatId && gameId && auth.currentUser) {
            const myUid = auth.currentUser.uid;
            try {
                const pRef = ref(db, `games/${chatId}/${gameId}/players/${myUid}`);
                await onDisconnect(pRef).cancel().catch(() => {});
                const leaveUpdates = {};
                leaveUpdates[`games/${chatId}/${gameId}/players/${myUid}/leftLobby`] = true;
                leaveUpdates[`games/${chatId}/${gameId}/players/${myUid}/active`] = false;
                leaveUpdates[`games/${chatId}/${gameId}/lockedPlayers/${myUid}/leftLobby`] = true;
                leaveUpdates[`games/${chatId}/${gameId}/lockedPlayers/${myUid}/active`] = false;
                await update(ref(db), leaveUpdates);
                const gSnap = await get(ref(db, `games/${chatId}/${gameId}`));
                const gVal = gSnap.val();
                if (gVal && gVal.status !== 'finished') {
                    const roster = getMergedGameRoster(gVal);
                    if (roster.length > 0 && roster.every(p => p.leftLobby)) {
                        await update(ref(db, `games/${chatId}/${gameId}`), { status: 'finished', finishedAt: window.getServerTime() });
                        if (gVal.inviteMsgId) {
                            update(ref(db, `messages/${chatId}/${gVal.inviteMsgId}`), { expired: true }).catch(() => {});
                        }
                    }
                }
            } catch (_) {}
        }
    });
};

function startLocalGameUI(gameData, gameId = activeGameId, chatId = activeGameChatId || currentChatId) {
    if (!chatId || !gameId) {
        console.error('[Game] startLocalGameUI missing chatId or gameId:', { chatId, gameId });
        return;
    }
    clearFlagsGameTimers();
    if (flagsGameUnsub) {
        flagsGameUnsub();
        flagsGameUnsub = null;
    }
    if (typeof clearFlagsGameTimers === 'function') clearFlagsGameTimers();
    flagsIsRoundLocked = false;
    flagsIsChestLocked = false;
    flagsCurrentRoundId++;
    flagsLastRenderedFinishedGameId = null;
    flagsTimeoutFinishSubmitted = false;
    flagsIsRoundLocked = false;
    flagsIsChestLocked = false;
    flagsCurrentRoundId = 0;
    flagsLastRenderedFinishedGameId = null;
    flagsTimeoutFinishSubmitted = false;
    currentFlagTarget = null;
    gameStartedLocally = true;

    activeGameId = gameId;
    activeGameChatId = chatId;
    closeAnimatedModal(document.getElementById('flag-game-lobby-modal'));
    const flagScreen = document.getElementById('flag-game-screen');
    if (flagScreen) {
        if (typeof openAnimatedModal === 'function') {
            openAnimatedModal(flagScreen);
        } else {
            flagScreen.style.display = 'flex';
        }
    }
    
    // Unlock input pointer events when a game starts
    const flagsUi = document.getElementById('flags-game-ui');
    if (flagsUi) {
        flagsUi.style.display = 'flex';
        flagsUi.style.pointerEvents = 'auto';
    }
    activeFlagGameStatus = gameData?.status || 'playing';

    // Ensure initial visibility is correct
    const flagsTimer = document.getElementById('flags-timer');
    if (flagsTimer) flagsTimer.style.display = 'block';
    const legacyTimer = document.getElementById('game-timer');
    if (legacyTimer) legacyTimer.style.display = 'none';
    document.getElementById('question-area').style.display = 'block';
    document.getElementById('chest-area').style.display = 'none';
    document.getElementById('podium-area').style.display = 'none';
    document.getElementById('game-leaderboard').style.display = 'block';
    const endStatsEl = document.getElementById('flags-end-screen');
    if (endStatsEl) {
        endStatsEl.style.display = 'block';
        endStatsEl.innerHTML = '';
    }
    const scoreDisplay = document.getElementById('flags-score-display');
    if (scoreDisplay) scoreDisplay.innerText = '$0';

    resetChestsContainerUI();
    refillFlagDeck(); // Fisher-Yates shuffle for session
    nextFlagRound();

    let activeEndTime = (gameData && gameData.endTime) ? gameData.endTime : (Date.now() + 300000);

    const updateTimerDisplay = async () => {
        const timeLeft = Math.max(0, Math.floor((activeEndTime - Date.now()) / 1000));
        const timerEl = document.getElementById('flags-timer');
        if (timerEl) timerEl.innerText = `${timeLeft}s`;

        if (timeLeft <= 0 && gameData.status !== 'finished' && !flagsTimeoutFinishSubmitted) {
            flagsTimeoutFinishSubmitted = true;
            clearInterval(window.flagsGameInterval);
            window.flagsGameInterval = null;
            gameTimerInterval = null;
            flagsRoundTimerId = null;
            try {
                await runTransaction(ref(db, `games/${chatId}/${gameId}`), (curr) => {
                    if (!curr || curr.status === 'finished') return curr;
                    curr.status = 'finished';
                    curr.finishedAt = typeof window.getServerTime === 'function' ? window.getServerTime() : Date.now();
                    return curr;
                });
            } catch (_) {
                await update(ref(db, `games/${chatId}/${gameId}`), { status: 'finished' }).catch(() => {});
            }
            if (gameData && gameData.inviteMsgId) {
                update(ref(db, `messages/${chatId}/${gameData.inviteMsgId}`), { expired: true }).catch(() => {});
            }
        }
    };
    updateTimerDisplay();

    // Strict Timer Interval
    window.flagsGameInterval = setInterval(updateTimerDisplay, 1000);
    gameTimerInterval = window.flagsGameInterval;
    flagsRoundTimerId = window.flagsGameInterval;

    let previousScore = undefined;
    const gameRef = ref(db, `games/${chatId}/${gameId}`);

    flagsGameUnsub = onValue(gameRef, async (snap) => {
        const currentData = snap.val();
        if (!currentData) return;

        // Add a strict status check at the top of your onValue listener
        if (currentData.status === 'finished') {
            clearFlagsGameTimers();
            if (flagsGameUnsub) {
                const unsub = flagsGameUnsub;
                flagsGameUnsub = null;
                unsub();
            }
            flagsIsRoundLocked = true;
            activeFlagGameStatus = 'finished';
            gameStartedLocally = false;
            const flagsUi = document.getElementById('flags-game-ui');
            if (flagsUi) flagsUi.style.pointerEvents = 'none'; // Lock inputs instantly
            if (flagsLastRenderedFinishedGameId !== gameId) {
                flagsLastRenderedFinishedGameId = gameId;
                openMatchPodiumView(gameId, chatId, currentData);
                schedulePodiumCleanup(gameId, chatId);
            }
            return; // Halt further game logic
        }

        if (currentData.endTime) {
            activeEndTime = currentData.endTime;
            gameData.endTime = currentData.endTime;
        }
        gameData.status = currentData.status;
        activeFlagGameStatus = currentData.status;

        // Inside the game state listener, tracking previous score to detect a steal
        const currentScore = currentData.scores?.[auth.currentUser.uid] ?? currentData.players?.[auth.currentUser.uid]?.gold ?? 0;
        if (previousScore !== undefined && currentScore < previousScore) {
            const amountLost = previousScore - currentScore;
            if (typeof showNotification === 'function') {
                showNotification(`🚨 You were robbed of $${formatMoney(amountLost)}!`, "error");
            }
        }
        previousScore = currentScore; // Update tracker

        document.getElementById('flags-score-display').innerText = `$${formatMoney(currentScore)}`;

        // Update leaderboard using merged locked roster
        const mergedRoster = getMergedGameRoster(currentData);
        const leader = document.getElementById('leaderboard-content');
        if (leader) {
            leader.innerHTML = mergedRoster
                .sort((a, b) => (b.gold || 0) - (a.gold || 0))
                .map(p => `<div><strong>${escapeHTML(getPlayerDisplayName(p))}</strong>: $${formatMoney(p.gold || 0)}</div>`)
                .join('');
        }
    });
}

function schedulePodiumCleanup(gameId = activeGameId, chatId = activeGameChatId || currentChatId) {
    if (podiumCloseTimeout) clearTimeout(podiumCloseTimeout);
    podiumCloseTimeout = setTimeout(() => {
        podiumCloseTimeout = null;
        const screen = document.getElementById('flag-game-screen');
        if (screen && screen.style.display !== 'none') {
            cleanupPodiumLiveListener();
            closeAnimatedModal(screen);
        }
    }, 5 * 60 * 1000); // 5 minutes
}

function renderPodiumFromGameData(gameData, gameId, chatId) {
    const podiumArea = document.getElementById('podium-area');
    const podiumList = document.getElementById('podium-list');
    const titleTextEl = document.getElementById('podium-title-text');
    const subtitleEl = document.getElementById('podium-subtitle');
    const endScreen = document.getElementById('flags-end-screen');
    if (!podiumArea || !podiumList || !gameData) return;

    const gType = normalizeGameTypeKey(gameData.type || gameData.gameType);
    const isFinished = gameData.status === 'finished';

    if (titleTextEl) {
        titleTextEl.innerText = isFinished ? 'FINAL STANDINGS' : 'LIVE STANDINGS';
    }
    if (subtitleEl) {
        if (isFinished) {
            subtitleEl.style.display = 'none';
            subtitleEl.innerText = '';
        } else {
            subtitleEl.style.display = 'block';
            subtitleEl.innerText = 'Waiting for other players to finish...';
        }
    }

    const roster = getMergedGameRoster(gameData);
    let sorted = [];
    if (gType === 'wordle') {
        sorted = rankWordRushRoster(roster);
    } else if (gType === 'doodle') {
        sorted = [...roster].sort((a, b) => (b.score || 0) - (a.score || 0));
    } else {
        sorted = [...roster].sort((a, b) => (b.gold || 0) - (a.gold || 0));
    }

    podiumList.innerHTML = sorted.map((p, i) => {
        let medal = '';
        if (i === 0) medal = "\u{1F947}";
        else if (i === 1) medal = "\u{1F948}";
        else if (i === 2) medal = "\u{1F949}";
        else medal = `${i + 1}th`;

        let scoreHtml = '';
        if (gType === 'wordle') {
            if (p.won) {
                scoreHtml = `${p.attempts || 0}/6 \u{2B50}`;
            } else if (p.finished) {
                scoreHtml = 'X/6';
            } else if (p.leftLobby) {
                scoreHtml = 'Left';
            } else {
                scoreHtml = '<span class="podium-playing-badge">Playing...</span>';
            }
        } else if (gType === 'doodle') {
            const pts = `${p.score || 0} Pts${(isFinished && i === 0 && (p.score || 0) > 0) ? ' \u{1F3C6}' : ''}`;
            scoreHtml = (!isFinished && !p.leftLobby)
                ? `${pts} <span class="podium-playing-badge">Playing...</span>`
                : pts;
        } else {
            const goldStr = `$${formatMoney(p.gold || 0)}`;
            scoreHtml = (!isFinished && !p.leftLobby)
                ? `${goldStr} <span class="podium-playing-badge">Playing...</span>`
                : goldStr;
        }

        return `
            <div class="podium-card ${i < 3 ? 'top-three' : ''}">
                <span style="font-weight: 800; font-size: 18px;">${medal} ${escapeHTML(getPlayerDisplayName(p))}</span>
                <span class="podium-gold">${scoreHtml}</span>
            </div>
        `;
    }).join('');

    if (endScreen) {
        endScreen.innerHTML = '';
        if (gType === 'flags' && isFinished) {
            endScreen.style.display = 'block';
            renderFlagsEndStats(gameData);
        } else {
            endScreen.style.display = 'none';
        }
    }

    if (window.twemoji) twemoji.parse(podiumList);
}

async function openMatchPodiumView(gameId, chatId = activeGameChatId || currentChatId, initialGameData = null) {
    if (!chatId || !gameId) return;

    let initial = initialGameData;
    if (!initial) {
        try {
            const snap = await get(ref(db, `games/${chatId}/${gameId}`));
            initial = snap.val();
        } catch (_) {}
    }
    if (!initial) {
        showNotification("Match results are no longer available.", "info");
        return;
    }

    const gType = normalizeGameTypeKey(initial.type || initial.gameType);
    if (gType === 'spy' && initial.status === 'finished') {
        if (typeof window.openSpyGame === 'function') {
            window.openSpyGame(gameId, chatId);
        }
        return;
    }

    closeAnimatedModal(document.getElementById('flag-game-lobby-modal'));
    closeAnimatedModal(document.getElementById('wordle-game-screen'));
    closeAnimatedModal(document.getElementById('doodle-game-screen'));
    cleanupPodiumLiveListener();

    activeGameId = gameId;
    activeGameChatId = chatId;
    activeFlagGameStatus = initial.status || 'finished';
    gameStartedLocally = false;

    const screen = document.getElementById('flag-game-screen');
    const flagsUi = document.getElementById('flags-game-ui');
    if (flagsUi) {
        flagsUi.style.display = 'flex';
        flagsUi.style.pointerEvents = 'auto';
    }
    if (screen && (screen.style.display === 'none' || !screen.style.display)) {
        openAnimatedModal(screen);
    }

    const timerEl = document.getElementById('game-timer');
    if (timerEl) timerEl.style.display = 'none';
    const flagsTimerEl = document.getElementById('flags-timer');
    if (flagsTimerEl) flagsTimerEl.style.display = 'none';
    const qArea = document.getElementById('question-area');
    if (qArea) qArea.style.display = 'none';
    const cArea = document.getElementById('chest-area');
    if (cArea) cArea.style.display = 'none';
    const lbArea = document.getElementById('game-leaderboard');
    if (lbArea) lbArea.style.display = 'none';
    const podiumArea = document.getElementById('podium-area');
    if (podiumArea) podiumArea.style.display = 'flex';

    renderPodiumFromGameData(initial, gameId, chatId);

    const closeHandler = () => {
        if (podiumCloseTimeout) {
            clearTimeout(podiumCloseTimeout);
            podiumCloseTimeout = null;
        }
        cleanupPodiumLiveListener();
        if (flagsGameUnsub) {
            flagsGameUnsub();
            flagsGameUnsub = null;
        }
        if (window.flagsGameInterval) {
            clearInterval(window.flagsGameInterval);
            window.flagsGameInterval = null;
        }
        if (flagsUi) flagsUi.style.pointerEvents = 'auto';
        closeAnimatedModal(document.getElementById('flag-game-screen'));
    };

    const closePodiumBtn = document.getElementById('close-podium-btn');
    if (closePodiumBtn) closePodiumBtn.onclick = closeHandler;

    podiumLiveUnsub = onValue(ref(db, `games/${chatId}/${gameId}`), (snap) => {
        const fresh = snap.val();
        if (!fresh) return;
        activeFlagGameStatus = fresh.status;
        renderPodiumFromGameData(fresh, gameId, chatId);
        if (fresh.status === 'finished') {
            schedulePodiumCleanup(gameId, chatId);
        }
    });
}
window.openMatchPodiumView = openMatchPodiumView;

async function showPodium(customPlayers = null, gameId = activeGameId, chatId = activeGameChatId || currentChatId) {
    const screen = document.getElementById('flag-game-screen');
    const flagsUi = document.getElementById('flags-game-ui');
    if (flagsUi) {
        flagsUi.style.display = 'flex';
        flagsUi.style.pointerEvents = 'auto';
    }
    if (screen && (screen.style.display === 'none' || !screen.style.display)) {
        openAnimatedModal(screen);
    }
    const timerEl = document.getElementById('game-timer');
    if (timerEl) timerEl.style.display = 'none';
    const flagsTimerEl = document.getElementById('flags-timer');
    if (flagsTimerEl) flagsTimerEl.style.display = 'none';
    document.getElementById('question-area').style.display = 'none';
    document.getElementById('chest-area').style.display = 'none';
    document.getElementById('game-leaderboard').style.display = 'none';
    const podiumArea = document.getElementById('podium-area');
    const podiumList = document.getElementById('podium-list');
    const titleTextEl = document.getElementById('podium-title-text');
    const subtitleEl = document.getElementById('podium-subtitle');
    if (titleTextEl) titleTextEl.innerText = 'FINAL STANDINGS';
    if (subtitleEl) subtitleEl.style.display = 'none';
    podiumArea.style.display = 'flex';

    let sorted;
    const isWordle = Array.isArray(customPlayers);
    if (isWordle) {
        sorted = customPlayers;
    } else if (chatId && gameId) {
        const snap = await get(ref(db, `games/${chatId}/${gameId}`));
        const gameData = snap.val() || {};
        sorted = getMergedGameRoster(gameData).sort((a, b) => (b.gold || 0) - (a.gold || 0));
        renderFlagsEndStats(gameData);
    } else {
        sorted = [];
    }

    podiumList.innerHTML = sorted.map((p, i) => {
        let medal = "";
        if (i === 0) medal = "\u{1F947}";
        else if (i === 1) medal = "\u{1F948}";
        else if (i === 2) medal = "\u{1F949}";
        else medal = `${i + 1}th`;

        const scoreLabel = isWordle
            ? (p.scoreLabel || (p.won ? `${p.attempts || 0}/6 \u{2B50}` : (p.finished ? 'X/6' : 'Left')))
            : `$${formatMoney(p.gold || 0)}`;

        return `
            <div class="podium-card ${i < 3 ? 'top-three' : ''}">
                <span style="font-weight: 800; font-size: 18px;">${medal} ${escapeHTML(getPlayerDisplayName(p))}</span>
                <span class="podium-gold">${scoreLabel}</span>
            </div>
        `;
    }).join('');
    
    const closePodiumBtn = document.getElementById('close-podium-btn');
    if (closePodiumBtn) {
        closePodiumBtn.onclick = async () => {
            if (podiumCloseTimeout) {
                clearTimeout(podiumCloseTimeout);
                podiumCloseTimeout = null;
            }
            cleanupPodiumLiveListener();
            if (flagsGameUnsub) {
                flagsGameUnsub();
                flagsGameUnsub = null;
            }
            if (window.flagsGameInterval) {
                clearInterval(window.flagsGameInterval);
                window.flagsGameInterval = null;
            }
            if (flagsUi) flagsUi.style.pointerEvents = 'auto';
            closeAnimatedModal(document.getElementById('flag-game-screen'));
        };
    }

    twemoji.parse(podiumList);
}

window.renderFlagsEndStats = function(gameData) {
    if (!gameData) return;
    const stats = gameData.stats || {};
    const scores = gameData.scores || {};
    const players = gameData.players || {}; // UID to username mapping

    const getTop = (category) => {
        if (!stats[category]) return { name: "Nobody", val: 0 };
        let topUid = null;
        let maxVal = -1;
        for (const [uid, val] of Object.entries(stats[category])) {
            if (val > maxVal) { maxVal = val; topUid = uid; }
        }
        const playerObj = players[topUid];
        const playerName = (typeof playerObj === 'object' ? playerObj?.name : playerObj) || "Unknown";
        return { name: playerName, val: maxVal > 0 ? maxVal : 0 };
    };

    const mostEarned = getTop('earned');
    const mostStolen = getTop('stolenAmount');
    const mostRobbed = getTop('timesRobbed');
    const mostLost = getTop('lostToRobbers');

    const statsHtml = `
        <div class="flags-end-stats" style="margin-top: 20px; padding: 15px; background: rgba(0,0,0,0.4); border-radius: 12px; border: 1px solid rgba(255,255,255,0.1);">
            <h3 style="margin: 0 0 10px 0; color: #ffeb3b; text-align: center;">📊 Match Awards</h3>
            <ul style="list-style: none; padding: 0; margin: 0; font-size: 14px; line-height: 1.8;">
                <li>🏆 <strong>Biggest Brain:</strong> ${mostEarned.name} ($${formatMoney(mostEarned.val)} earned)</li>
                <li>🥷 <strong>Master Thief:</strong> ${mostStolen.name} ($${formatMoney(mostStolen.val)} stolen)</li>
                <li>🎯 <strong>Favorite Target:</strong> ${mostRobbed.name} (${formatMoney(mostRobbed.val)} times robbed)</li>
                <li>📉 <strong>Biggest Victim:</strong> ${mostLost.name} ($${formatMoney(mostLost.val)} lost)</li>
            </ul>
        </div>
    `;
    
    const endScreen = document.getElementById('flags-end-screen');
    if (endScreen && !endScreen.innerHTML.includes('Match Awards')) {
        endScreen.innerHTML += statsHtml;
    }
};

// --- WORD RUSH (MULTIPLAYER WORDLE) ENGINE ---
const WORD_RUSH_WORDS = [
"about", "above", "actor", "acute", "admit", "adopt", "adult", "after", "again", "agent",
"agree", "ahead", "alarm", "album", "alert", "alien", "alike", "alive", "allow", "alone",
"along", "alter", "among", "angel", "anger", "angle", "angry", "apart", "apple", "apply",
"arena", "argue", "arise", "array", "aside", "asset", "audio", "audit", "avoid", "award",
"aware", "bacon", "badly", "baker", "bases", "basic", "basis", "beach", "beast", "begin",
"begun", "being", "belly", "below", "bench", "birth", "black", "blame", "blind", "block",
"blood", "board", "boast", "bonus", "boost", "booth", "brain", "brake", "brand", "bread",
"break", "breed", "brick", "bride", "brief", "bring", "broad", "broke", "brown", "build",
"built", "buyer", "cable", "carry", "catch", "cause", "chain", "chair", "chart", "chase",
"cheap", "check", "chest", "chief", "child", "china", "chose", "civil", "claim", "class",
"clean", "clear", "click", "clock", "close", "coach", "coast", "could", "count", "court",
"cover", "crack", "craft", "crash", "crazy", "cream", "crime", "cross", "crowd", "crown",
"curve", "cycle", "daily", "dance", "dated", "dealt", "death", "debut", "delay", "depth",
"doing", "doubt", "dozen", "draft", "drama", "drawn", "dream", "dress", "drill", "drink",
"drive", "drove", "dying", "eager", "early", "earth", "eight", "elite", "empty", "enemy",
"enjoy", "enter", "entry", "equal", "error", "event", "every", "exact", "exist", "extra",
"faith", "false", "fault", "fiber", "field", "fifth", "fifty", "fight", "final", "first",
"fixed", "flash", "fleet", "floor", "fluid", "focus", "force", "forth", "forty", "forum",
"found", "frame", "frank", "fraud", "fresh", "front", "fruit", "fully", "funny", "giant",
"given", "glass", "globe", "going", "grace", "grade", "grand", "grant", "grass", "great",
"green", "gross", "group", "grown", "guard", "guess", "guest", "guide", "happy", "harsh",
"heart", "heavy", "hence", "horse", "hotel", "house", "human", "ideal", "image", "index",
"inner", "input", "issue", "joint", "judge", "known", "label", "large", "laser", "later",
"laugh", "layer", "learn", "lease", "least", "leave", "legal", "level", "light", "limit",
"local", "logic", "loose", "lower", "lucky", "magic", "major", "maker", "march", "match",
"mayor", "meant", "media", "metal", "might", "minor", "minus", "mixed", "model", "money",
"month", "moral", "motor", "mount", "mouse", "mouth", "movie", "music", "needs", "never",
"night", "noise", "north", "noted", "novel", "nurse", "occur", "ocean", "offer", "often",
"order", "other", "ought", "paint", "panel", "paper", "party", "peace", "phase", "phone",
"photo", "piece", "pilot", "pitch", "place", "plain", "plane", "plant", "plate", "point",
"pound", "power", "press", "price", "pride", "prime", "print", "prior", "prize", "proof",
"proud", "prove", "queen", "quick", "quiet", "quite", "radio", "raise", "range", "rapid",
"ratio", "reach", "ready", "realm", "rebel", "refer", "right", "rigid", "river", "roast",
"robot", "rough", "round", "route", "royal", "rural", "scale", "scene", "scope", "score",
"scout", "scrap", "sense", "serve", "seven", "shade", "shaft", "shake", "shall", "shape",
"share", "sharp", "sheet", "shelf", "shell", "shift", "shirt", "shock", "shoot", "short",
"shown", "sight", "since", "sixth", "sixty", "sized", "skill", "sleep", "slide", "small",
"smart", "smile", "smith", "smoke", "solid", "solve", "sorry", "sound", "south", "space",
"spare", "speak", "speed", "spend", "spent", "split", "spoke", "sport", "staff", "stage",
"stand", "start", "state", "steam", "steel", "stick", "still", "stock", "stone", "stood",
"store", "storm", "story", "strip", "stuck", "study", "stuff", "style", "sugar", "suite",
"super", "sweet", "table", "taken", "taste", "taxes", "teach", "teeth", "tenth", "Texas",
"thank", "theft", "their", "theme", "there", "these", "thick", "thing", "think", "third",
"those", "three", "threw", "throw", "tight", "times", "tired", "title", "today", "topic",
"total", "touch", "tough", "tower", "track", "trade", "train", "treat", "trend", "trial",
"tribe", "trick", "troop", "truck", "truly", "trust", "truth", "twice", "under", "undue",
"union", "unity", "until", "upper", "upset", "urban", "usage", "usual", "valid", "value",
"video", "virus", "visit", "vital", "voice", "voter", "waste", "watch", "water", "wheel",
"where", "which", "while", "white", "whole", "whose", "woman", "women", "world", "worry",
"worse", "worst", "worth", "would", "wound", "write", "wrong", "yield", "young", "youth",
"blaze", "blink", "blush", "brave", "brisk", "chili", "choke", "clamp", "clasp", "climb",
"clump", "crisp", "crush", "crust", "ditch", "dodge", "drift", "flair", "flake", "flame",
"flare", "flask", "flock", "flute", "fudge", "glare", "gleam", "glide", "glint", "gloom",
"glory", "glove", "grace", "grape", "grasp", "graze", "grind", "groom", "habit", "hatch",
"hover", "hurry", "juice", "kneel", "knack", "knock", "lemon", "liver", "llama", "lunar",
"mango", "marsh", "medal", "melon", "mercy", "miner", "mirth", "moist", "mound", "mourn",
"ninja", "oasis", "onion", "ounce", "panic", "patch", "pause", "pearl", "pecan", "perch",
"plank", "plump", "porch", "pouch", "prawn", "probe", "quack", "quail", "quake", "quilt",
"quirk", "radar", "rally", "razor", "relic", "rhino", "ridge", "rider", "rival", "rodeo",
"rouge", "rugby", "salsa", "satin", "sauce", "scoop", "scowl", "seize", "shark", "shave",
"shear", "shine", "shove", "shred", "shrub", "skate", "skirt", "skull", "slang", "slash",
"slice", "slick", "slime", "slump", "smack", "smash", "smear", "smell", "smirk", "snack",
"snail", "snake", "sneak", "sniff", "snoop", "snore", "snort", "snout", "spade", "spank",
"spark", "spasm", "spawn", "spear", "speck", "spell", "spice", "spike", "spill", "spine",
"spire", "splat", "spoil", "spool", "spoon", "spout", "spray", "spree", "squat", "squid",
"stack", "stain", "stair", "stake", "stalk", "stamp", "stare", "stark", "steak", "steal",
"steep", "steer", "stern", "sting", "stink", "stomp", "stool", "stoop", "stork", "strap",
"straw", "stray", "strut", "stump", "stung", "stunt", "suede", "swoop", "sword", "syrup",
"taffy", "tango", "tempo", "tiger", "toast", "towel", "toxic", "trace", "tramp", "tread",
"trout", "tulip", "tumor", "tunic", "twine", "twirl", "twist", "ulcer", "ultra", "uncle",
"unzip", "usher", "vapor", "vegan", "venom", "verge", "vicar", "vigil", "viola", "vivid",
"vocal", "vodka", "vogue", "vomit", "vowel", "wacky", "wafer", "wager", "wagon", "waltz",
"weave", "wedge", "weigh", "whale", "wheat", "whiff", "whisk", "whine", "widen", "widow",
"width", "witch", "woven", "wreck", "yacht", "zebra"
];
const wordleWordList = WORD_RUSH_WORDS;
const WORDLE_WORDS = WORD_RUSH_WORDS;
let currentGuess = '';
let guessHistory = [];
let wordleTarget = '';
let wordleFinished = false;
let isSubmittingWordle = false;

function startWordleGame(gameData, gameId = activeGameId, chatId = activeGameChatId || currentChatId) {
    activeGameId = gameId;
    activeGameChatId = chatId;
    wordleTarget = String(gameData.targetWord || '').toUpperCase();
    currentGuess = '';
    guessHistory = [];
    wordleFinished = false;
    isSubmittingWordle = false;

    const board = document.getElementById('wordle-board');
    board.innerHTML = '';
    for (let i = 0; i < 6; i++) {
        const row = document.createElement('div');
        row.style.cssText = 'display: grid; grid-template-columns: repeat(5, 1fr); gap: 6px;';
        for (let j = 0; j < 5; j++) {
            const cell = document.createElement('div');
            cell.className = 'wordle-cell';
            cell.style.cssText = 'border: 2px solid var(--glass-border); border-radius: 8px; display: flex; align-items: center; justify-content: center; font-size: 24px; font-weight: bold; text-transform: uppercase; aspect-ratio: 1;';
            row.appendChild(cell);
        }
        board.appendChild(row);
    }

    // Simple QWERTY generation
    const kb = document.getElementById('wordle-keyboard');
    kb.innerHTML = '';
    const rows = ['QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM'];
    rows.forEach((r, idx) => {
        const rowDiv = document.createElement('div');
        rowDiv.style.cssText = 'display: flex; gap: 4px; justify-content: center;';
        r.split('').forEach(letter => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.innerText = letter;
            btn.dataset.key = letter;
            btn.className = 'glass-btn-secondary kb-key';
            btn.style.cssText = 'flex: 1; padding: 12px 0; font-weight: bold; font-size: 14px;';
            btn.onclick = () => handleWordleInput(letter);
            rowDiv.appendChild(btn);
        });
        if (idx === 2) {
            const enter = document.createElement('button');
            enter.type = 'button';
            enter.innerText = 'ENTER';
            enter.className = 'glass-btn-secondary';
            enter.style.cssText = 'flex: 2; padding: 12px 4px; font-weight: bold; font-size: 12px; min-width: 0; border-radius: 8px;';
            enter.onclick = () => submitWordleGuess();
            rowDiv.prepend(enter);

            const del = document.createElement('button');
            del.type = 'button';
            del.innerText = '\u232B';
            del.className = 'glass-btn-secondary';
            del.style.cssText = 'flex: 1.5; padding: 12px 4px; font-weight: bold; font-size: 14px; min-width: 0; border-radius: 8px;';
            del.onclick = () => handleWordleInput('BACKSPACE');
            rowDiv.appendChild(del);
        }
        kb.appendChild(rowDiv);
    });

    const closeBtn = document.getElementById('close-wordle-btn');
    if (closeBtn) {
        closeBtn.onclick = () => {
            const wasFinished = wordleFinished;
            const isActive = Boolean(!wasFinished && gameStartedLocally);
            window.confirmCloseActiveGame(isActive, async () => {
                if (wordleGameUnsub) {
                    wordleGameUnsub();
                    wordleGameUnsub = null;
                }
                gameStartedLocally = false;
                wordleFinished = true;
                closeAnimatedModal(document.getElementById('wordle-game-screen'));
                if (chatId && gameId && auth.currentUser) {
                    const myUid = auth.currentUser.uid;
                    const pRef = ref(db, `games/${chatId}/${gameId}/players/${myUid}`);
                    try { await onDisconnect(pRef).cancel(); } catch (_) {}
                    try {
                        const leaveUpdates = {};
                        leaveUpdates[`games/${chatId}/${gameId}/players/${myUid}/leftLobby`] = true;
                        leaveUpdates[`games/${chatId}/${gameId}/players/${myUid}/active`] = false;
                        leaveUpdates[`games/${chatId}/${gameId}/lockedPlayers/${myUid}/leftLobby`] = true;
                        leaveUpdates[`games/${chatId}/${gameId}/lockedPlayers/${myUid}/active`] = false;
                        if (wasFinished) {
                            leaveUpdates[`games/${chatId}/${gameId}/results/${myUid}/leftLobby`] = true;
                        }
                        await update(ref(db), leaveUpdates);
                        if (!wasFinished) {
                            const freshSnap = await get(ref(db, `games/${chatId}/${gameId}`));
                            if (freshSnap.exists()) {
                                await checkAndFinalizeWordleIfComplete(chatId, gameId, freshSnap.val());
                            }
                        }
                    } catch (_) {}
                }
            });
        };
    }

    const screen = document.getElementById('wordle-game-screen');
    openAnimatedModal(screen);
    if (window.twemoji) twemoji.parse(screen);
    listenToWordleProgress(gameId, chatId);
}

function handleWordleInput(key) {
    if (wordleFinished || isSubmittingWordle || guessHistory.length >= 6) return;
    if (key === 'BACKSPACE') {
        currentGuess = currentGuess.slice(0, -1);
    } else if (/^[A-Z]$/.test(key) && currentGuess.length < 5) {
        currentGuess += key;
    }
    updateWordleBoard();
}

function updateKeyboardKeyColor(letter, color, priority) {
    const keyBtn = document.querySelector(`#wordle-keyboard .kb-key[data-key="${letter}"]`);
    if (!keyBtn) return;
    const prevPriority = parseInt(keyBtn.dataset.priority || '0', 10);
    if (priority > prevPriority) {
        keyBtn.dataset.priority = String(priority);
        keyBtn.style.backgroundColor = color;
        keyBtn.style.borderColor = color;
        keyBtn.style.color = '#fff';
    }
}

async function submitWordleGuess() {
    if (wordleFinished || isSubmittingWordle || guessHistory.length >= 6) return;
    if (currentGuess.length !== 5) return showNotification("Word must be 5 letters", "error");

    isSubmittingWordle = true;
    try {
        // Dictionary API Validation
        try {
            const res = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${currentGuess}`);
            if (!res.ok && res.status === 404) {
                return showNotification("Not in word list!", "error");
            }
        } catch (err) {
            console.warn("[Word Rush] Dictionary API offline, bypassing check.");
        }

        const targetArr = wordleTarget.split('');
        const guessArr = currentGuess.split('');
        const rowIdx = guessHistory.length;
        const rowCells = document.getElementById('wordle-board').children[rowIdx].children;

        // Color logic: Pass 1 exact matches (consume letters to prevent duplicate yellows)
        let correctCount = 0;
        guessArr.forEach((letter, i) => {
            if (letter === targetArr[i]) {
                rowCells[i].style.backgroundColor = '#4caf50'; // Green
                rowCells[i].style.borderColor = '#4caf50';
                targetArr[i] = null; // Consume
                correctCount++;
                updateKeyboardKeyColor(letter, '#4caf50', 3);
            }
        });
        // Pass 2 present-elsewhere or absent
        guessArr.forEach((letter, i) => {
            if (letter !== wordleTarget[i] && targetArr.includes(letter)) {
                rowCells[i].style.backgroundColor = '#ff9800'; // Yellow
                rowCells[i].style.borderColor = '#ff9800';
                targetArr[targetArr.indexOf(letter)] = null; // Consume
                updateKeyboardKeyColor(letter, '#ff9800', 2);
            } else if (letter !== wordleTarget[i]) {
                rowCells[i].style.backgroundColor = '#444'; // Gray
                rowCells[i].style.borderColor = '#444';
                updateKeyboardKeyColor(letter, '#444', 1);
            }
        });

        guessHistory.push(currentGuess);
        currentGuess = '';

        const won = correctCount === 5;
        const lost = guessHistory.length === 6;
        const finished = won || lost;
        if (finished) {
            wordleFinished = true;
        }

        // Sync progress across players, lockedPlayers & results so leaving never erases match results
        const targetChatId = activeGameChatId || currentChatId;
        if (targetChatId && activeGameId && auth.currentUser) {
            const myUid = auth.currentUser.uid;
            const nowTs = typeof window.getServerTime === 'function' ? window.getServerTime() : Date.now();
            const scoreVal = won ? (7 - guessHistory.length) * 100 : 0;
            const syncUpdates = {};
            const basePath = `games/${targetChatId}/${activeGameId}`;
            const writeFields = {
                attempts: guessHistory.length,
                guesses: guessHistory.length,
                won: won,
                solved: won,
                finished: finished,
                finishedAt: finished ? nowTs : null,
                score: scoreVal
            };
            Object.entries(writeFields).forEach(([k, v]) => {
                syncUpdates[`${basePath}/players/${myUid}/${k}`] = v;
                syncUpdates[`${basePath}/lockedPlayers/${myUid}/${k}`] = v;
                if (finished) {
                    syncUpdates[`${basePath}/results/${myUid}/${k}`] = v;
                }
            });
            if (finished) {
                syncUpdates[`${basePath}/results/${myUid}/uid`] = myUid;
                syncUpdates[`${basePath}/results/${myUid}/username`] = getPlayerDisplayName(window.currentUserData || { name: window.currentUsername });
            }
            await update(ref(db), syncUpdates);
        }

        if (won) showNotification("You guessed it! Waiting for others...", "success");
        if (lost && !won) showNotification(`Game Over. The word was ${wordleTarget}`, "error");
    } finally {
        isSubmittingWordle = false;
    }
}

function updateWordleBoard() {
    if (guessHistory.length >= 6) return;
    const board = document.getElementById('wordle-board');
    if (!board || !board.children[guessHistory.length]) return;
    const rowCells = board.children[guessHistory.length].children;
    for (let i = 0; i < 5; i++) {
        rowCells[i].innerText = currentGuess[i] || '';
    }
}

function listenToWordleProgress(gameId = activeGameId, chatId = activeGameChatId || currentChatId) {
    if (!chatId || !gameId) return;
    if (wordleGameUnsub) {
        wordleGameUnsub();
        wordleGameUnsub = null;
    }
    const gameRef = ref(db, `games/${chatId}/${gameId}`);
    wordleGameUnsub = onValue(gameRef, async (snap) => {
        const data = snap.val();
        if (!data) return;

        const roster = getMergedGameRoster(data);
        const statusDiv = document.getElementById('wordle-opponent-status');
        if (statusDiv) {
            statusDiv.innerHTML = roster.map(p =>
                `<div style="font-size:12px; padding:4px 8px; border-radius:12px; background:${p.finished ? (p.won ? '#4caf50' : '#f44336') : (p.leftLobby ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.1)')}">
                    ${escapeHTML(getPlayerDisplayName(p).split(' ')[0])}: ${p.finished ? `${p.attempts || 0}/6` : (p.leftLobby ? 'Left' : `${p.attempts || 0}/6`)}
                </div>`
            ).join('');
        }

        if (data.status === 'finished') {
            if (wordleGameUnsub) {
                wordleGameUnsub();
                wordleGameUnsub = null;
            }
            gameStartedLocally = false;
            closeAnimatedModal(document.getElementById('wordle-game-screen'));
            openMatchPodiumView(gameId, chatId, data);
            schedulePodiumCleanup(gameId, chatId);
            return;
        }

        // Check if ALL locked players have finished or left without finishing
        const allResolved = roster.length > 0 && roster.every(p => p.finished || p.leftLobby);
        if (allResolved && data.status !== 'finished') {
            await checkAndFinalizeWordleIfComplete(chatId, gameId, data);
        }
    });
}

// Physical keyboard support while Word Rush modal is open
document.addEventListener('keydown', (e) => {
    const screen = document.getElementById('wordle-game-screen');
    if (!screen || screen.style.display !== 'flex' || wordleFinished) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Enter') {
        e.preventDefault();
        submitWordleGuess();
    } else if (e.key === 'Backspace') {
        e.preventDefault();
        handleWordleInput('BACKSPACE');
    } else if (/^[a-zA-Z]$/.test(e.key)) {
        e.preventDefault();
        handleWordleInput(e.key.toUpperCase());
    }
});

// Custom Doodle Dash segmented rounds & color palette delegation
document.addEventListener('click', (e) => {
    const roundBtn = e.target && e.target.closest ? e.target.closest('.round-btn') : null;
    if (roundBtn) {
        document.querySelectorAll('.round-btn').forEach(b => b.classList.remove('active'));
        roundBtn.classList.add('active');
    }
    const swatch = e.target && e.target.closest ? e.target.closest('.color-swatch') : null;
    if (swatch) {
        if (e.target && e.target.id === 'doodle-rgb-picker') return;
        document.querySelectorAll('.color-swatch').forEach(c => c.classList.remove('active'));
        swatch.classList.add('active');
        const colorInput = document.getElementById('doodle-color');
        if (colorInput) colorInput.value = swatch.getAttribute('data-color');
    }
});

document.addEventListener('input', (e) => {
    if (e.target && e.target.id === 'doodle-rgb-picker') {
        const colorInput = document.getElementById('doodle-color');
        if (colorInput) colorInput.value = e.target.value;
        document.querySelectorAll('.color-swatch').forEach(c => c.classList.remove('active'));
        if (e.target.parentElement) {
            e.target.parentElement.setAttribute('data-color', e.target.value);
            e.target.parentElement.classList.add('active');
        }
    }
});

// --- DOODLE DASH (MULTIPLAYER PICTIONARY) ENGINE ---
const DOODLE_WORDS = [
"apple", "banana", "helicopter", "elephant", "guitar", "mountain", "ocean", "pizza", "robot", "spider", "telescope", "umbrella", "volcano", "window", "zebra", "astronaut", "butterfly", "castle", "dragon", "engine", "firefighter", "ghost", "hospital", "island", "jungle", "kangaroo", "lighthouse", "mermaid", "ninja", "octopus", "penguin", "queen", "rocket", "submarine", "tornado", "unicorn", "vampire", "wizard", "xylophone", "yacht", "zombie", "airplane", "bridge", "camera", "diamond", "eagle", "forest", "galaxy", "hammer", "igloo", "jacket", "kettle", "ladder", "magnet", "needle", "ostrich", "parachute", "quilt", "radar", "scissors", "tractor", "ukulele", "vacuum", "windmill", "yoyo", "zeppelin", "anchor", "balloon", "cactus", "dolphin", "escalator", "fountain", "giraffe", "helmet", "iceberg", "jigsaw", "kayak", "lantern", "microscope", "notebook", "origami", "padlock", "compass", "rainbow", "satellite", "thermometer", "unicycle", "violin", "waterfall", "alligator", "avalanche", "backpack", "barbecue", "basketball", "binoculars", "blizzard", "boomerang", "bulldozer", "campfire", "caterpillar", "chandelier", "cheeseburger", "chocolate", "coconut", "crocodile", "dinosaur", "electricity", "flamingo", "glacier", "hamburger", "hedgehog", "hippopotamus", "hurricane", "jellyfish", "keyboard", "leopard", "limousine", "macaroni", "microphone", "motorcycle", "mushroom", "orchestra", "pancake", "pineapple", "platypus", "porcupine", "rhinoceros", "saxophone", "skeleton", "snowflake", "sombrero", "spaghetti", "squirrel", "strawberry", "sunflower", "symphony", "tarantula", "thunderstorm", "toothbrush", "trampoline", "typewriter", "vegetable", "volleyball", "watermelon", "wheelchair", "woodpecker", "zucchini", "acorn", "alarm", "alien", "ambulance", "ant", "apron", "arch", "arm", "armor", "arrow", "axe", "baby", "bacon", "badge", "bag", "bait", "baker", "ball", "bamboo", "band", "bank", "bar", "barn", "bat", "bath", "bear", "beard", "bed", "bee", "beef", "bell", "belt", "bench", "bike", "bird", "boat", "bone", "book", "boot", "bow", "bowl", "box", "boy", "brain", "branch", "bread", "brick", "broom", "brush", "bug", "bulb", "bull", "bus", "bush", "butter", "button", "cabin", "cable", "cake", "camel", "camp", "can", "candle", "candy", "cane", "cap", "car", "card", "cart", "cat", "cave", "chain", "chair", "chalk", "chef", "cherry", "chess", "chest", "chin", "chip", "church", "circle", "clam", "clock", "cloud", "clown", "club", "coal", "coat", "coin", "comb", "cone", "cook", "cord", "cork", "corn", "cow", "crab", "crane", "crow", "crown", "cube", "cup", "dart", "dash", "date", "deer", "desk", "dial", "dice", "dirt", "dish", "dog", "doll", "door", "dot", "dove", "drop", "drum", "duck", "dust", "ear", "earth", "egg", "elf", "eye", "face", "fan", "farm", "feather", "fence", "fern", "film", "fire", "fish", "flag", "flame", "fly", "fog", "foot", "fork", "frog", "fuel", "game", "gap", "gas", "gate", "gear", "gem", "girl", "glass", "globe", "glove", "goat", "gold", "golf", "goose", "grape", "grass", "grid", "grill", "gum", "hair", "hall", "hand", "harp", "hat", "hawk", "head", "heart", "heel", "hill", "hole", "home", "hook", "horn", "horse", "hose", "house", "hut", "ice", "ink", "iron", "jam", "jar", "jaw", "jeep", "jelly", "jet", "jewel", "juice", "jump", "key", "kid", "king", "kite", "knee", "knife", "knot", "lace", "lake", "lamp", "land", "lane", "leaf", "leg", "lemon", "lens", "lion", "lip", "lock", "log", "loop", "lung", "mail", "map", "mask", "mat", "match", "math", "meal", "meat", "melon", "milk", "mint", "mirror", "moon", "moth", "mouse", "mouth", "mud", "mug", "nail", "name", "neck", "nest", "net", "news", "night", "noise", "nose", "note", "nut", "oar", "oil", "onion", "oven", "owl", "page", "pail", "pain", "paint", "pan", "pants", "paper", "park", "part", "party", "path", "paw", "pea", "peach", "pear", "pen", "pencil", "pet", "pie", "pig", "pill", "pin", "pipe", "plant", "plate", "plug", "plum", "pocket", "poem", "pole", "pond", "pool", "pork", "port", "post", "pot", "potato", "prop", "pump", "pup", "raft", "rag", "rail", "rain", "rake", "ram", "rat", "ray", "rib", "rice", "ring", "river", "road", "rock", "roll", "roof", "room", "root", "rope", "rose", "rub", "rug", "rule", "sack", "sail", "salt", "sand", "saw", "scale", "scarf", "school", "scoop", "seat", "seed", "shark", "sheep", "sheet", "shell", "ship", "shirt", "shoe", "shop", "sign", "silk", "sink", "skate", "skin", "skirt", "sky", "sled", "sleep", "slide", "slug", "snail", "snake", "snow", "soap", "sock", "soil", "song", "soup", "space", "spade", "spark", "spear", "sponge", "spoon", "spot", "spring", "square", "star", "steam", "stem", "step", "stew", "stick", "stone", "stool", "stop", "store", "storm", "story", "stove", "straw", "street", "string", "suit", "sun", "swan", "swing", "sword", "table", "tail", "tank", "tape", "tax", "tea", "tear", "teeth", "tent", "test", "text", "thread", "throat", "thumb", "tick", "tie", "tiger", "time", "tin", "tire", "toad", "toe", "tomato", "tongue", "tool", "tooth", "top", "town", "toy", "track", "trail", "train", "trap", "tree", "trip", "truck", "tube", "tub", "twig", "twin", "vase", "veil", "vein", "vest", "vine", "voice", "wagon", "wall", "walnut", "wasp", "watch", "wave", "wax", "web", "weed", "well", "whale", "wheat", "wheel", "whip", "wind", "wing", "wire", "wolf", "wood", "wool", "worm", "yard", "yarn", "year", "yolk", "zero", "zinc", "zip", "zone"
];

let currentDoodleRound = -1;
let currentDoodleStatus = null;
let currentDoodleTool = 'pen';

function hexToRgba(hex) {
    if (!hex || typeof hex !== 'string') return [0, 0, 0, 255];
    let clean = hex.replace('#', '');
    if (clean.length === 3) {
        clean = clean.split('').map(c => c + c).join('');
    }
    const r = parseInt(clean.slice(0, 2), 16) || 0;
    const g = parseInt(clean.slice(2, 4), 16) || 0;
    const b = parseInt(clean.slice(4, 6), 16) || 0;
    return [r, g, b, 255];
}

window.emitCanvasUpdate = function() {
    const chatId = activeGameChatId || currentChatId;
    if (!chatId || !activeGameId || !auth.currentUser) return;
    const canvas = document.getElementById('doodle-canvas');
    if (!canvas) return;
    try {
        const dataUrl = canvas.toDataURL('image/png');
        update(ref(db, `games/${chatId}/${activeGameId}/doodle`), {
            snapshot: dataUrl,
            snapshotAt: Date.now()
        }).catch(err => console.error("Error emitting canvas update:", err));
    } catch (err) {
        console.error("Canvas toDataURL error:", err);
    }
};

window.fillCanvas = function(startX, startY, fillColorHex) {
    const canvas = document.getElementById('doodle-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const data = imgData.data;
    
    const clampedX = Math.max(0, Math.min(canvas.width - 1, Math.floor(startX)));
    const clampedY = Math.max(0, Math.min(canvas.height - 1, Math.floor(startY)));

    const startPos = (clampedY * canvas.width + clampedX) * 4;
    const startColor = [data[startPos], data[startPos+1], data[startPos+2], data[startPos+3]];
    const fillColor = hexToRgba(fillColorHex);
    
    if (startColor[0] === fillColor[0] && startColor[1] === fillColor[1] && startColor[2] === fillColor[2]) return;
    
    const matchColor = (pos) => data[pos] === startColor[0] && data[pos+1] === startColor[1] && data[pos+2] === startColor[2] && data[pos+3] === startColor[3];
    const colorPixel = (pos) => { data[pos] = fillColor[0]; data[pos+1] = fillColor[1]; data[pos+2] = fillColor[2]; data[pos+3] = 255; };
    
    const stack = [[clampedX, clampedY]];
    while (stack.length) {
        const [x, y] = stack.pop();
        let pos = (y * canvas.width + x) * 4;
        let dy = y;
        while (dy >= 0 && matchColor(pos)) { pos -= canvas.width * 4; dy--; }
        pos += canvas.width * 4; dy++;
        
        let reachLeft = false, reachRight = false;
        while (dy < canvas.height && matchColor(pos)) {
            colorPixel(pos);
            if (x > 0) {
                if (matchColor(pos - 4)) { if (!reachLeft) { stack.push([x - 1, dy]); reachLeft = true; } }
                else reachLeft = false;
            }
            if (x < canvas.width - 1) {
                if (matchColor(pos + 4)) { if (!reachRight) { stack.push([x + 1, dy]); reachRight = true; } }
                else reachRight = false;
            }
            pos += canvas.width * 4; dy++;
        }
    }
    ctx.putImageData(imgData, 0, 0);
    // Ensure bucket fill is emitted to Firebase as a full-canvas image snapshot so other players see it instantly
    emitCanvasUpdate(); 
};

window.selectDoodleWord = async (chosenWord) => {
    const chatId = activeGameChatId || currentChatId;
    if (!chatId || !activeGameId) return;
    const gameRef = ref(db, `games/${chatId}/${activeGameId}`);
    const snap = await get(gameRef);
    const g = snap.val();
    if (!g || g.status !== 'choosing') return;

    const word = chosenWord || (g.wordOptions && g.wordOptions[0]) || DOODLE_WORDS[0];
    const requestedRoundTime = (word.length * 5 + 30) * 1000;
    const roundDuration = Math.max(30000, requestedRoundTime);
    const now = window.getServerTime();
    const updatedUsedWords = [...(g.usedWords || []), word];

    await update(gameRef, {
        status: 'playing',
        targetWord: word,
        word: word,
        usedWords: updatedUsedWords,
        guessedPlayers: null,
        roundStartTime: now,
        startedAt: now,
        roundExpiresAt: now + roundDuration,
        turnEndTime: now + roundDuration,
        wordOptions: null,
        turnExpiresAt: null
    });
};

function startDoodleGame(gameData, gameId = activeGameId, chatId = activeGameChatId || currentChatId) {
    if (!chatId || !gameId || !auth.currentUser) return;
    if (gameData.status === 'finished') return;
    if (gameData.currentTurnIndex === currentDoodleTurn && 
        gameData.currentRound === currentDoodleRound && 
        gameData.status === currentDoodleStatus) return;

    activeGameId = gameId;
    activeGameChatId = chatId;
    currentDoodleTurn = gameData.currentTurnIndex;
    currentDoodleRound = gameData.currentRound;
    currentDoodleStatus = gameData.status;

    const screen = document.getElementById('doodle-game-screen');
    const cvs = document.getElementById('doodle-canvas');
    const statusEl = document.getElementById('doodle-status');
    const wordDisplayEl = document.getElementById('doodle-word-display');
    const chatBoxEl = document.getElementById('doodle-chat-box');
    const selectionOverlay = document.getElementById('doodle-word-selection-overlay');
    const choiceTitle = document.getElementById('doodle-choice-title');
    const choiceTimer = document.getElementById('doodle-choice-timer');
    const choiceButtons = document.getElementById('doodle-choice-buttons');
    if (!screen || !cvs) return;

    const myUid = auth.currentUser.uid;
    const drawerUid = gameData.drawer || gameData.drawerUid;
    const isDrawer = (myUid === drawerUid);

    window.localGuessedCorrect = !!(gameData.guessedPlayers?.[myUid] || gameData.players?.[myUid]?.guessedCorrect);
    if (chatBoxEl && gameData.status === 'choosing') chatBoxEl.innerHTML = '';

    // Open modal before reading canvas clientWidth/clientHeight so layout size is non-zero
    openAnimatedModal(screen);
    if (window.twemoji) twemoji.parse(screen);

    const ctx = cvs.getContext('2d', { willReadFrequently: true });
    cvs.width = cvs.clientWidth || 720;
    cvs.height = cvs.clientHeight || 400;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    cleanupDoodleListeners();

    // Setup Tools
    const penBtn = document.getElementById('doodle-tool-pen');
    const bucketBtn = document.getElementById('doodle-tool-bucket');
    const eraserBtn = document.getElementById('doodle-tool-eraser');

    const updateToolBtns = () => {
        [penBtn, bucketBtn, eraserBtn].forEach(b => b && b.classList.remove('active'));
        if (currentDoodleTool === 'pen' && penBtn) penBtn.classList.add('active');
        if (currentDoodleTool === 'bucket' && bucketBtn) bucketBtn.classList.add('active');
        if (currentDoodleTool === 'eraser' && eraserBtn) eraserBtn.classList.add('active');
    };

    if (penBtn) penBtn.onclick = () => { currentDoodleTool = 'pen'; updateToolBtns(); };
    if (bucketBtn) bucketBtn.onclick = () => { currentDoodleTool = 'bucket'; updateToolBtns(); };
    if (eraserBtn) eraserBtn.onclick = () => { currentDoodleTool = 'eraser'; updateToolBtns(); };
    updateToolBtns();

    if (gameData.status === 'choosing') {
        cvs.style.opacity = '0.4';
        document.getElementById('doodle-tools').style.display = 'none';
        document.getElementById('doodle-guess-area').style.display = 'none';
        if (wordDisplayEl) wordDisplayEl.innerText = '';
        if (statusEl) statusEl.innerText = `Round ${gameData.currentRound || 1}/${gameData.maxRounds || 3}`;

        if (selectionOverlay) selectionOverlay.style.display = 'flex';

        const options = gameData.wordOptions || [];
        if (isDrawer) {
            if (choiceTitle) choiceTitle.innerText = "Choose a word to draw";
            if (choiceButtons) {
                choiceButtons.innerHTML = '';
                options.forEach(word => {
                    const btn = document.createElement('button');
                    btn.type = 'button';
                    btn.className = 'glass-btn-primary';
                    btn.style.cssText = 'padding: 12px 18px; font-size: 16px; font-weight: 700; text-transform: capitalize; border-radius: 12px; cursor: pointer;';
                    btn.innerText = word;
                    btn.onclick = () => {
                        window.selectDoodleWord(word);
                    };
                    choiceButtons.appendChild(btn);
                });
            }
        } else {
            const drawerName = getPlayerDisplayName(gameData.players?.[drawerUid]).split(' ')[0] || 'Drawer';
            if (choiceTitle) choiceTitle.innerText = `${drawerName} is choosing a word...`;
            if (choiceButtons) choiceButtons.innerHTML = '<div style="opacity: 0.6; font-size: 14px; margin-top: 8px;">Get ready to guess!</div>';
        }

        let choiceExpiredTriggered = false;
        const updateChoiceTimer = () => {
            const leftSec = Math.max(0, Math.ceil(((gameData.turnExpiresAt || (window.getServerTime() + 10000)) - window.getServerTime()) / 1000));
            if (choiceTimer) choiceTimer.innerText = `${leftSec}s`;
            if (leftSec <= 0 && !choiceExpiredTriggered) {
                choiceExpiredTriggered = true;
                if (activeDoodleChoiceTimerInt) {
                    clearInterval(activeDoodleChoiceTimerInt);
                    activeDoodleChoiceTimerInt = null;
                }
                if (isDrawer || auth.currentUser.uid === (gameData.hostId || gameData.host)) {
                    window.selectDoodleWord(options[0] || DOODLE_WORDS[0]);
                }
            }
        };
        activeDoodleChoiceTimerInt = setInterval(updateChoiceTimer, 1000);
        updateChoiceTimer();
        doodleUnsubs.push(() => {
            if (activeDoodleChoiceTimerInt) {
                clearInterval(activeDoodleChoiceTimerInt);
                activeDoodleChoiceTimerInt = null;
            }
        });

    } else if (gameData.status === 'playing') {
        if (selectionOverlay) selectionOverlay.style.display = 'none';
        cvs.style.opacity = '1';
        document.getElementById('doodle-tools').style.display = isDrawer ? 'flex' : 'none';
        document.getElementById('doodle-guess-area').style.display = isDrawer ? 'none' : 'flex';

        const guessInput = document.getElementById('doodle-guess-input');
        if (guessInput) {
            guessInput.value = '';
            guessInput.placeholder = window.localGuessedCorrect ? 'Guessed! Chat with winners...' : 'Type your guess...';
            guessInput.onkeydown = (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    window.submitDoodleGuess();
                }
            };
        }

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, cvs.width, cvs.height);

        let currentRoundStatus = 'playing';
        let revealTriggered = false;

        const roundExpiresAt = gameData.roundExpiresAt || gameData.turnEndTime || (window.getServerTime() + 30000);
        const roundStartTime = gameData.roundStartTime || gameData.startedAt || (window.getServerTime() - 1000);
        const currentWord = gameData.targetWord || gameData.word || "";

        const updateTimerText = () => {
            if (currentRoundStatus !== 'playing') return;
            const serverNow = window.getServerTime();
            const timeLeft = Math.max(0, Math.floor((roundExpiresAt - serverNow) / 1000));
            const timeElapsed = serverNow - roundStartTime;

            let displayWord = "";
            if (isDrawer) {
                displayWord = currentWord;
            } else {
                const maxHints = currentWord.length <= 4 ? 2 : 3;
                let revealedIndices = [];
                
                // Seed random based on the word itself so hints don't flicker
                if (timeElapsed >= 10000) {
                    for (let i = 0; i < maxHints; i++) {
                        revealedIndices.push((currentWord.length * (i + 7)) % currentWord.length);
                    }
                }
                
                displayWord = currentWord.split('').map((char, index) => {
                    return revealedIndices.includes(index) ? char : '_';
                }).join(' ');
            }

            // Set the UI Layout: _ _ _ _ _ (5) 30s
            if (wordDisplayEl) {
                wordDisplayEl.innerText = `${displayWord} (${currentWord.length}) ${timeLeft}s`;
            }
            if (statusEl) {
                statusEl.innerText = `Round ${gameData.currentRound || 1}/${gameData.maxRounds || 3} • ${isDrawer ? 'You are drawing!' : 'Type your guess below'}`;
            }

            if (timeLeft <= 0 && isDrawer && !revealTriggered) {
                revealTriggered = true;
                currentRoundStatus = 'reveal';
                if (activeDoodleTimerInt) {
                    clearInterval(activeDoodleTimerInt);
                    activeDoodleTimerInt = null;
                }
                update(ref(db, `games/${chatId}/${gameId}`), { status: 'reveal' });
            }
        };

        activeDoodleTimerInt = setInterval(updateTimerText, 1000);
        updateTimerText();
        doodleUnsubs.push(() => {
            clearDoodleTimers();
        });

        // Drawer pointer handling (drawing, eraser, bucket)
        if (isDrawer) {
            let drawing = false, lx = 0, ly = 0;
            const getPos = (e) => {
                const r = cvs.getBoundingClientRect();
                const evt = e.touches ? e.touches[0] : e;
                const scaleX = cvs.width / (r.width || 1);
                const scaleY = cvs.height / (r.height || 1);
                return {
                    x: (evt.clientX - r.left) * scaleX,
                    y: (evt.clientY - r.top) * scaleY
                };
            };

            cvs.onpointerdown = (e) => {
                if (e.cancelable) e.preventDefault();
                if (cvs.setPointerCapture && e.pointerId !== undefined) {
                    try { cvs.setPointerCapture(e.pointerId); } catch (_) {}
                }
                const p = getPos(e);
                if (currentDoodleTool === 'bucket') {
                    const col = document.getElementById('doodle-color').value || '#000000';
                    window.fillCanvas(p.x, p.y, col);
                    return;
                }
                drawing = true;
                lx = p.x;
                ly = p.y;
            };
            cvs.onpointerup = () => { drawing = false; };
            cvs.onpointercancel = () => { drawing = false; };
            cvs.onpointermove = (e) => {
                if (!drawing || currentDoodleTool === 'bucket') return;
                if (e.cancelable) e.preventDefault();

                const p = getPos(e);
                const col = currentDoodleTool === 'eraser' ? '#ffffff' : document.getElementById('doodle-color').value;
                const rawSize = parseInt(document.getElementById('doodle-size').value, 10) || 5;
                const size = currentDoodleTool === 'eraser' ? rawSize * 2 : rawSize;

                ctx.beginPath();
                ctx.moveTo(lx, ly);
                ctx.lineTo(p.x, p.y);
                ctx.strokeStyle = col;
                ctx.lineWidth = size;
                ctx.stroke();

                push(ref(db, `games/${chatId}/${gameId}/doodle/strokes`), {
                    x0: lx / cvs.width,
                    y0: ly / cvs.height,
                    x1: p.x / cvs.width,
                    y1: p.y / cvs.height,
                    c: col,
                    s: size
                });
                lx = p.x;
                ly = p.y;
            };
        }
    }

    let doodleEnded = false;
    const closeDoodleBtn = document.getElementById('close-doodle-btn');
    if (closeDoodleBtn) {
        closeDoodleBtn.onclick = () => {
            const isActive = Boolean(!doodleEnded && currentDoodleStatus !== 'finished' && gameStartedLocally);
            window.confirmCloseActiveGame(isActive, async () => {
                doodleEnded = true;
                cleanupDoodleListeners();
                currentDoodleTurn = -1;
                currentDoodleRound = -1;
                currentDoodleStatus = null;
                gameStartedLocally = false;
                closeAnimatedModal(screen);
                if (chatId && gameId && auth.currentUser) {
                    const pRef = ref(db, `games/${chatId}/${gameId}/players/${myUid}`);
                    try { await onDisconnect(pRef).cancel(); } catch (_) {}
                    try {
                        const leaveUpdates = {};
                        leaveUpdates[`games/${chatId}/${gameId}/players/${myUid}/leftLobby`] = true;
                        leaveUpdates[`games/${chatId}/${gameId}/players/${myUid}/active`] = false;
                        leaveUpdates[`games/${chatId}/${gameId}/lockedPlayers/${myUid}/leftLobby`] = true;
                        leaveUpdates[`games/${chatId}/${gameId}/lockedPlayers/${myUid}/active`] = false;
                        await update(ref(db), leaveUpdates);
                        const freshSnap = await get(ref(db, `games/${chatId}/${gameId}`));
                        const fresh = freshSnap.val();
                        if (fresh && fresh.status !== 'finished') {
                            const activeRoster = getMergedGameRoster(fresh).filter(p => !p.leftLobby);
                            const currentDrawerUid = fresh.drawer || fresh.drawerUid;
                            if (activeRoster.length < 2) {
                                await update(ref(db, `games/${chatId}/${gameId}`), {
                                    status: 'finished',
                                    finishedAt: window.getServerTime()
                                });
                            } else if (currentDrawerUid === myUid) {
                                await window.advanceDoodleTurn(fresh.currentTurnIndex, { reason: 'drawer_left' });
                            }
                        }
                    } catch (_) {}
                }
            });
        };
    }

    const unSubStrokes = onChildAdded(ref(db, `games/${chatId}/${gameId}/doodle/strokes`), snap => {
        if (isDrawer) return;
        const val = snap.val();
        if (!val) return;
        ctx.beginPath();
        ctx.moveTo(val.x0 * cvs.width, val.y0 * cvs.height);
        ctx.lineTo(val.x1 * cvs.width, val.y1 * cvs.height);
        ctx.strokeStyle = val.c;
        ctx.lineWidth = val.s;
        ctx.stroke();
    });

    const unSubClear = onValue(ref(db, `games/${chatId}/${gameId}/doodle/clearAt`), snap => {
        if (snap.exists()) {
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, cvs.width, cvs.height);
        }
    });

    const unSubSnapshot = onValue(ref(db, `games/${chatId}/${gameId}/doodle/snapshot`), snap => {
        if (isDrawer) return;
        const dataUrl = snap.val();
        if (dataUrl) {
            const img = new Image();
            img.onload = () => {
                ctx.drawImage(img, 0, 0, cvs.width, cvs.height);
            };
            img.src = dataUrl;
        }
    });

    const unSubChat = onChildAdded(ref(db, `games/${chatId}/${gameId}/doodle/chat`), snap => {
        const msg = snap.val();
        if (!msg) return;
        const amDrawer = ((gameData.drawer || gameData.drawerUid) === myUid);

        // Blind logic: Hide messages from winners from active guessers
        if (msg.hiddenFromGuessers && !amDrawer && !window.localGuessedCorrect && msg.uid !== myUid) {
            return;
        }

        const chatBox = document.getElementById('doodle-chat-box');
        if (!chatBox) return;
        const el = document.createElement('div');
        el.style.padding = '2px 4px';

        if (msg.isSystem) {
            el.style.color = '#4cd964';
            el.style.fontWeight = 'bold';
            el.innerText = msg.text;
        } else {
            const color = msg.hiddenFromGuessers ? '#4cd964' : 'var(--text-main)';
            el.innerHTML = `<b style="color:var(--accent);">${escapeHTML(msg.name || 'Player')}:</b> <span style="color:${color};">${escapeHTML(msg.text || '')}</span>`;
        }
        chatBox.appendChild(el);
        chatBox.scrollTop = chatBox.scrollHeight;
    });

    const unSubGame = onValue(ref(db, `games/${chatId}/${gameId}`), async (snap) => {
        const freshData = snap.val();
        if (!freshData) return;

        if (freshData.lastAdvanceReason === 'all_guessed' && freshData.lastAdvanceAt && freshData.lastAdvanceAt !== lastNotifiedDoodleAdvanceAt) {
            lastNotifiedDoodleAdvanceAt = freshData.lastAdvanceAt;
            if (typeof showNotification === 'function') {
                showNotification("Everyone guessed the word! Moving to the next drawer...", "info");
            }
        }

        if (freshData.status === 'reveal') {
            if (activeDoodleTimerInt) {
                clearInterval(activeDoodleTimerInt);
                activeDoodleTimerInt = null;
            }
            if (selectionOverlay) selectionOverlay.style.display = 'none';
            if (wordDisplayEl) wordDisplayEl.innerText = `${freshData.targetWord || freshData.word || ''}`;
            if (statusEl) statusEl.innerText = `Round Over! The word was: ${freshData.targetWord || freshData.word || ''}`;
            cvs.style.opacity = '0.3';

            if (auth.currentUser.uid === (freshData.drawer || freshData.drawerUid) && !activeDoodleRevealTimeout) {
                activeDoodleRevealTimeout = setTimeout(() => window.advanceDoodleTurn(freshData.currentTurnIndex), 3000);
            }
        } else if (freshData.status === 'finished' && !doodleEnded) {
            doodleEnded = true;
            cleanupDoodleListeners();
            gameStartedLocally = false;
            currentDoodleTurn = -1;
            currentDoodleRound = -1;
            currentDoodleStatus = null;
            closeAnimatedModal(screen);

            if (freshData.inviteMsgId) {
                await update(ref(db, `messages/${chatId}/${freshData.inviteMsgId}`), { expired: true });
            }

            openMatchPodiumView(gameId, chatId, freshData);
            schedulePodiumCleanup(gameId, chatId);
        } else if (freshData.status !== currentDoodleStatus || freshData.currentTurnIndex !== currentDoodleTurn) {
            startDoodleGame(freshData, gameId, chatId);
        }
    });

    doodleUnsubs.push(unSubStrokes, unSubClear, unSubSnapshot, unSubChat, unSubGame);
}

window.clearDoodle = async () => {
    const chatId = activeGameChatId || currentChatId;
    if (!chatId || !activeGameId) return;
    const cvs = document.getElementById('doodle-canvas');
    if (cvs) {
        const ctx = cvs.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, cvs.width, cvs.height);
    }
    await remove(ref(db, `games/${chatId}/${activeGameId}/doodle/strokes`));
    await remove(ref(db, `games/${chatId}/${activeGameId}/doodle/snapshot`));
    await update(ref(db, `games/${chatId}/${activeGameId}/doodle`), { clearAt: Date.now() });
};

window.advanceDoodleTurn = async (arg1 = null, options = {}) => {
    const chatId = activeGameChatId || currentChatId;
    const targetGameId = (typeof arg1 === 'string' && arg1) ? arg1 : activeGameId;
    const expectedTurnIndex = (typeof arg1 === 'number') ? arg1 : (options.expectedTurnIndex ?? null);

    if (!chatId || !targetGameId || isAdvancingDoodleTurn) return;
    isAdvancingDoodleTurn = true;
    clearDoodleTimers();
    try {
        const gameRef = ref(db, `games/${chatId}/${targetGameId}`);
        const initialSnap = await get(gameRef);
        const initialG = initialSnap.val();
        if (!initialG) return;
        if (options.requirePlayingStatus) {
            if (initialG.status !== 'playing') return;
        } else if (initialG.status !== 'playing' && initialG.status !== 'reveal' && initialG.status !== 'choosing') {
            return;
        }
        if (expectedTurnIndex !== null && initialG.currentTurnIndex !== expectedTurnIndex) return;

        // Atomic per-turn lock prevents concurrent guessers from double-advancing or skipping turns
        const lockKey = `${initialG.currentRound || 1}_${initialG.currentTurnIndex ?? 0}`;
        const lockRef = ref(db, `games/${chatId}/${targetGameId}/turnLocks/${lockKey}`);
        const lockRes = await runTransaction(lockRef, (current) => {
            if (current !== null) return;
            return auth.currentUser?.uid || true;
        });
        if (!lockRes.committed) return;

        const snap = await get(gameRef);
        const g = snap.val();
        if (!g) return;
        if (options.requirePlayingStatus) {
            if (g.status !== 'playing') return;
        } else if (g.status !== 'playing' && g.status !== 'reveal' && g.status !== 'choosing') {
            return;
        }
        if (expectedTurnIndex !== null && g.currentTurnIndex !== expectedTurnIndex) return;

        let nextIdx = (g.currentTurnIndex ?? 0) + 1;
        let nextRound = g.currentRound || 1;
        const order = g.turnOrder || [];
        const isUidActive = (uid) => {
            if (!uid) return false;
            if (g.players?.[uid]?.leftLobby || g.lockedPlayers?.[uid]?.leftLobby) return false;
            return Boolean(g.players?.[uid] || g.lockedPlayers?.[uid]);
        };
        const activeCount = order.filter(isUidActive).length;

        const advanceAt = Date.now();
        const advanceReason = options.reason || null;

        if (activeCount < 2) {
            await update(gameRef, {
                status: 'finished',
                finishedAt: window.getServerTime(),
                guessedPlayers: null,
                lastAdvanceReason: advanceReason,
                lastAdvanceAt: advanceAt
            });
            return;
        }

        let safety = 0;
        while (safety < order.length * 2) {
            if (nextIdx >= order.length) {
                nextIdx = 0;
                nextRound++;
            }
            if (nextRound > (g.maxRounds || 1)) break;
            if (isUidActive(order[nextIdx])) break;
            nextIdx++;
            safety++;
        }

        // Check Game Over
        if (nextRound > (g.maxRounds || 1)) {
            await update(gameRef, {
                status: 'finished',
                finishedAt: window.getServerTime(),
                guessedPlayers: null,
                lastAdvanceReason: advanceReason,
                lastAdvanceAt: advanceAt
            });
            return;
        }

        const nextDrawerUid = order[nextIdx] || g.drawerUid || g.drawer;

        // When a new drawer's turn starts: 10 seconds to choose from 3 random words
        const wordOptions = [];
        while (wordOptions.length < 3) {
            const word = DOODLE_WORDS[Math.floor(Math.random() * DOODLE_WORDS.length)];
            if (!wordOptions.includes(word)) wordOptions.push(word);
        }

        await remove(ref(db, `games/${chatId}/${targetGameId}/doodle/strokes`));
        await remove(ref(db, `games/${chatId}/${targetGameId}/doodle/chat`));
        await remove(ref(db, `games/${chatId}/${targetGameId}/doodle/snapshot`));
        await update(ref(db, `games/${chatId}/${targetGameId}/doodle`), { clearAt: advanceAt });

        const updates = {
            status: 'choosing',
            currentTurnIndex: nextIdx,
            currentRound: nextRound,
            drawer: nextDrawerUid,
            drawerUid: nextDrawerUid,
            wordOptions: wordOptions,
            guessedPlayers: null,
            lastAdvanceReason: advanceReason,
            lastAdvanceAt: advanceAt,
            turnExpiresAt: window.getServerTime() + 10000 // 10 seconds to choose
        };
        Object.keys(g.players || {}).forEach(uid => {
            updates[`players/${uid}/guessedCorrect`] = null;
        });

        await update(gameRef, updates);
    } finally {
        isAdvancingDoodleTurn = false;
    }
};

window.submitDoodleGuess = async () => {
    const chatId = activeGameChatId || currentChatId;
    if (!chatId || !activeGameId || !auth.currentUser || isSubmittingDoodleGuess) return;
    const input = document.getElementById('doodle-guess-input');
    const guess = input ? input.value.trim() : '';
    if (!guess) return;
    input.value = '';

    isSubmittingDoodleGuess = true;
    try {
        const gameRef = ref(db, `games/${chatId}/${activeGameId}`);
        const snap = await get(gameRef);
        const gData = snap.val();
        if (!gData || gData.status !== 'playing') return;
        const currentWord = String(gData.targetWord || gData.word || '').trim();
        if (!currentWord) return;

        const myUid = auth.currentUser.uid;
        const myName = getPlayerDisplayName(gData.players?.[myUid]).split(' ')[0] || 'Player';
        const drawerId = gData.drawer || gData.drawerUid;

        // If already guessed correct (or drawing), send as hidden chat message
        if (window.localGuessedCorrect || myUid === drawerId) {
            push(ref(db, `games/${chatId}/${activeGameId}/doodle/chat`), {
                uid: myUid,
                name: myName,
                text: guess,
                hiddenFromGuessers: true
            });
            return;
        }

        if (guess.toLowerCase() === currentWord.toLowerCase()) {
            window.localGuessedCorrect = true;
            input.placeholder = 'Guessed! Chat with winners...';
            const roundExpiresAt = gData.roundExpiresAt || gData.turnEndTime || (window.getServerTime() + 30000);
            const timeLeft = Math.max(1, Math.floor((roundExpiresAt - window.getServerTime()) / 1000));
            const points = timeLeft * 10;

            await update(gameRef, {
                [`players/${myUid}/score`]: increment(points),
                [`players/${myUid}/guessedCorrect`]: true,
                [`guessedPlayers/${myUid}`]: true,
                [`players/${drawerId}/score`]: increment(Math.floor(points / 2))
            });

            push(ref(db, `games/${chatId}/${activeGameId}/doodle/chat`), {
                uid: 'system',
                text: `${myName} guessed the word!`,
                isSystem: true
            });

            const freshSnap = await get(gameRef);
            const freshGameData = freshSnap.val();
            if (!freshGameData) return;

            const allPlayers = Object.keys(freshGameData.players || {}).filter(uid => !freshGameData.players?.[uid]?.leftLobby && !freshGameData.lockedPlayers?.[uid]?.leftLobby);
            const activeDrawerId = freshGameData.drawer || freshGameData.drawerUid || drawerId;
            const nonDrawers = allPlayers.filter(uid => uid !== activeDrawerId);
            const guessedUids = Object.keys(freshGameData.guessedPlayers || {});
            if (!guessedUids.includes(myUid)) {
                guessedUids.push(myUid);
            }
            allPlayers.forEach(uid => {
                if (freshGameData.players?.[uid]?.guessedCorrect && !guessedUids.includes(uid)) {
                    guessedUids.push(uid);
                }
            });

            const everyoneGuessed = nonDrawers.length > 0 && nonDrawers.every(uid => guessedUids.includes(uid));

            if (everyoneGuessed && freshGameData.status === 'playing') {
                await window.advanceDoodleTurn(freshGameData.currentTurnIndex, {
                    requirePlayingStatus: true,
                    reason: 'all_guessed'
                });
            }
        } else {
            push(ref(db, `games/${chatId}/${activeGameId}/doodle/chat`), {
                uid: myUid,
                name: myName,
                text: guess
            });
        }
    } finally {
        isSubmittingDoodleGuess = false;
    }
};

// --- SPY (SOCIAL DEDUCTION PARTY GAME) ---
const SPY_WORDS = [
    // Places
    { category: "Places", word: "Hospital" }, { category: "Places", word: "Airport" },
    { category: "Places", word: "Prison" }, { category: "Places", word: "Cinema" },
    { category: "Places", word: "Library" }, { category: "Places", word: "Casino" },
    { category: "Places", word: "Submarine" }, { category: "Places", word: "Beach" },
    { category: "Places", word: "Museum" }, { category: "Places", word: "School" },
    { category: "Places", word: "Gym" }, { category: "Places", word: "Restaurant" },
    { category: "Places", word: "Bank" }, { category: "Places", word: "Supermarket" },
    { category: "Places", word: "Zoo" }, { category: "Places", word: "Space Station" },
    { category: "Places", word: "Hotel" }, { category: "Places", word: "Circus" },
    { category: "Places", word: "Stadium" }, { category: "Places", word: "Graveyard" },
    { category: "Places", word: "Bakery" }, { category: "Places", word: "Castle" },
    { category: "Places", word: "Amusement Park" }, { category: "Places", word: "Aquarium" },
    { category: "Places", word: "Desert" }, { category: "Places", word: "Jungle" },
    // Food & Drink
    { category: "Food & Drink", word: "Pizza" }, { category: "Food & Drink", word: "Sushi" },
    { category: "Food & Drink", word: "Burger" }, { category: "Food & Drink", word: "Coffee" },
    { category: "Food & Drink", word: "Ice Cream" }, { category: "Food & Drink", word: "Taco" },
    { category: "Food & Drink", word: "Pasta" }, { category: "Food & Drink", word: "Pancake" },
    { category: "Food & Drink", word: "Chocolate" }, { category: "Food & Drink", word: "Popcorn" },
    { category: "Food & Drink", word: "Steak" }, { category: "Food & Drink", word: "Donut" },
    { category: "Food & Drink", word: "Ramen" }, { category: "Food & Drink", word: "Lemonade" },
    { category: "Food & Drink", word: "Watermelon" }, { category: "Food & Drink", word: "Sandwich" },
    { category: "Food & Drink", word: "Cheese" }, { category: "Food & Drink", word: "Bacon" },
    { category: "Food & Drink", word: "Milkshake" }, { category: "Food & Drink", word: "Avocado" },
    // Animals
    { category: "Animals", word: "Shark" }, { category: "Animals", word: "Penguin" },
    { category: "Animals", word: "Elephant" }, { category: "Animals", word: "Octopus" },
    { category: "Animals", word: "Eagle" }, { category: "Animals", word: "Kangaroo" },
    { category: "Animals", word: "Spider" }, { category: "Animals", word: "Dolphin" },
    { category: "Animals", word: "Tiger" }, { category: "Animals", word: "Snake" },
    { category: "Animals", word: "Giraffe" }, { category: "Animals", word: "Crocodile" },
    { category: "Animals", word: "Wolf" }, { category: "Animals", word: "Butterfly" },
    { category: "Animals", word: "Gorilla" }, { category: "Animals", word: "Flamingo" },
    { category: "Animals", word: "Owl" }, { category: "Animals", word: "Chameleon" },
    // Objects
    { category: "Objects", word: "Smartphone" }, { category: "Objects", word: "Umbrella" },
    { category: "Objects", word: "Guitar" }, { category: "Objects", word: "Telescope" },
    { category: "Objects", word: "Compass" }, { category: "Objects", word: "Headphones" },
    { category: "Objects", word: "Mirror" }, { category: "Objects", word: "Flashlight" },
    { category: "Objects", word: "Backpack" }, { category: "Objects", word: "Suitcase" },
    { category: "Objects", word: "Keyboard" }, { category: "Objects", word: "Microwave" },
    { category: "Objects", word: "Toothbrush" }, { category: "Objects", word: "Sunglasses" },
    { category: "Objects", word: "Parachute" }, { category: "Objects", word: "Candle" },
    { category: "Objects", word: "Alarm Clock" }, { category: "Objects", word: "Camera" },
    // Jobs
    { category: "Jobs", word: "Astronaut" }, { category: "Jobs", word: "Firefighter" },
    { category: "Jobs", word: "Chef" }, { category: "Jobs", word: "Detective" },
    { category: "Jobs", word: "Pilot" }, { category: "Jobs", word: "Doctor" },
    { category: "Jobs", word: "Lawyer" }, { category: "Jobs", word: "Magician" },
    { category: "Jobs", word: "Pirate" }, { category: "Jobs", word: "DJ" },
    { category: "Jobs", word: "Mechanic" }, { category: "Jobs", word: "Teacher" },
    { category: "Jobs", word: "Lifeguard" }, { category: "Jobs", word: "Architect" },
    // Sports & Activities
    { category: "Sports", word: "Football" }, { category: "Sports", word: "Basketball" },
    { category: "Sports", word: "Boxing" }, { category: "Sports", word: "Chess" },
    { category: "Sports", word: "Surfing" }, { category: "Sports", word: "Bowling" },
    { category: "Sports", word: "Skiing" }, { category: "Sports", word: "Tennis" },
    { category: "Sports", word: "Archery" }, { category: "Sports", word: "Golf" },
    { category: "Sports", word: "Skateboarding" }, { category: "Sports", word: "Swimming" },
    // Transport
    { category: "Transport", word: "Helicopter" }, { category: "Transport", word: "Rocket" },
    { category: "Transport", word: "Motorcycle" }, { category: "Transport", word: "Train" },
    { category: "Transport", word: "Cruise Ship" }, { category: "Transport", word: "Hot Air Balloon" },
    { category: "Transport", word: "Ambulance" }, { category: "Transport", word: "Tractor" }
];

window.spyGameInterval = null;
window.spyGameUnsubscribe = null;
let activeSpyChatId = null;
let activeSpyGameId = null;
let activeSpyGameData = null;
let spyRoleHidden = false;
let spyTimeoutInFlightKey = null;
let lastRenderedSpyStateKey = null;
let isSubmittingSpyAction = false;
let spyInviteExpiredMarked = false;

function getSpyPlayerName(players, uid) {
    return String(getPlayerDisplayName(players?.[uid]) || 'Player').substring(0, 15);
}

function normalizeSpyList(raw) {
    if (Array.isArray(raw)) return raw;
    if (raw && typeof raw === 'object') return Object.values(raw);
    return [];
}

function shuffleSpyArray(list) {
    const copy = [...list];
    for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
}

window.startSpyGame = async function(chatId, gameId) {
    if (!chatId || !gameId) return;
    const gameRef = ref(db, `games/${chatId}/${gameId}`);
    const playersSnap = await get(ref(db, `games/${chatId}/${gameId}/players`));
    const players = playersSnap.val() || {};
    const playerUids = Object.keys(players);

    if (playerUids.length < 3) {
        if (typeof showNotification === 'function') {
            showNotification("Need at least 3 players to start Spy!", "error");
        }
        return;
    }

    const spyUid = playerUids[Math.floor(Math.random() * playerUids.length)];
    const picked = SPY_WORDS[Math.floor(Math.random() * SPY_WORDS.length)];
    const turnOrder = shuffleSpyArray(playerUids);
    const lockedPlayers = buildLockedPlayersSnapshot(players);

    await update(gameRef, {
        status: 'reveal',
        type: 'spy',
        gameType: 'Spy',
        rosterLocked: true,
        lockedPlayers: lockedPlayers,
        spyUid: spyUid,
        secretCategory: picked.category,
        secretWord: picked.word,
        turnOrder: turnOrder,
        totalRounds: 2,
        currentTurnIndex: 0,
        clues: null,
        votes: null,
        accusedUid: null,
        spyGuess: null,
        winner: null,
        endReason: null,
        phaseExpiresAt: window.getServerTime() + 6000
    });
};

window.toggleSpyRoleVisibility = function() {
    spyRoleHidden = !spyRoleHidden;
    if (activeSpyGameData) {
        renderSpyRoleCard(activeSpyGameData);
    }
};

function renderSpyRoleCard(gameData) {
    const roleCard = document.getElementById('spy-role-card');
    if (!roleCard) return;

    if (!gameData || gameData.status === 'finished' || !auth.currentUser) {
        roleCard.style.display = 'none';
        roleCard.innerHTML = '';
        return;
    }

    const myUid = auth.currentUser.uid;
    const isSpy = myUid === gameData.spyUid;
    roleCard.style.display = 'flex';
    roleCard.className = `spy-role-card ${spyRoleHidden ? '' : (isSpy ? 'is-spy' : 'is-civilian')}`;

    const toggleLabel = spyRoleHidden ? '👁️ Show' : '👁️ Hide';
    const bodyHtml = spyRoleHidden
        ? `<div style="font-size: 13px; opacity: 0.7;">Role hidden — tap Show to peek safely.</div>`
        : (isSpy
            ? `
                <div style="font-size: 15px; font-weight: 800; color: #f87171;">🕵️ YOU ARE THE SPY</div>
                <div style="font-size: 13px; opacity: 0.9;">Category: <strong>${escapeHTML(gameData.secretCategory || '')}</strong></div>
                <div style="font-size: 12px; opacity: 0.78;">Blend in and figure out the secret word!</div>
            `
            : `
                <div style="font-size: 15px; font-weight: 800; color: #4ade80;">🛡️ CIVILIAN</div>
                <div style="font-size: 13px; opacity: 0.9;">Category: <strong>${escapeHTML(gameData.secretCategory || '')}</strong></div>
                <div style="font-size: 14px; font-weight: 700; color: #ffd700;">Secret Word: ${escapeHTML(gameData.secretWord || '')}</div>
            `);

    roleCard.innerHTML = `
        <div class="spy-role-top">
            <span style="font-size: 11px; text-transform: uppercase; letter-spacing: 0.6px; opacity: 0.7; font-weight: 700;">Your Secret Role</span>
            <button type="button" id="spy-role-toggle-btn" class="spy-toggle-btn" onclick="toggleSpyRoleVisibility()">${toggleLabel}</button>
        </div>
        ${bodyHtml}
    `;

    if (window.twemoji) twemoji.parse(roleCard);
}

function renderSpyStage(gameData) {
    const stage = document.getElementById('spy-stage-content');
    if (!stage || !gameData || !auth.currentUser) return;

    const myUid = auth.currentUser.uid;
    const players = gameData.players || {};
    const turnOrder = normalizeSpyList(gameData.turnOrder);
    const clues = normalizeSpyList(gameData.clues);
    const votes = gameData.votes || {};
    const totalRounds = gameData.totalRounds || 2;
    const turnIdx = gameData.currentTurnIndex || 0;
    const status = gameData.status;

    if (status === 'reveal') {
        const secsLeft = Math.max(0, Math.ceil(((gameData.phaseExpiresAt || 0) - window.getServerTime()) / 1000));
        const isSpy = myUid === gameData.spyUid;
        stage.innerHTML = `
            <div style="background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.12); border-radius: 16px; padding: 22px 16px; text-align: center; display: flex; flex-direction: column; gap: 10px;">
                <div style="font-size: 36px;">${isSpy ? '🕵️' : '🛡️'}</div>
                <h4 style="margin: 0; font-size: 18px;">${isSpy ? 'Keep a straight face...' : 'Memorize the secret word!'}</h4>
                <p style="margin: 0; font-size: 13px; opacity: 0.8;">Clue rounds start in <strong>${secsLeft}s</strong>.</p>
            </div>
        `;
    } else if (status === 'clues') {
        const orderLen = Math.max(1, turnOrder.length);
        const currentRound = Math.min(totalRounds, Math.floor(turnIdx / orderLen) + 1);
        const activeUid = turnOrder[turnIdx % orderLen];
        const activeName = getSpyPlayerName(players, activeUid);
        const isMyTurn = myUid === activeUid;

        const clueRows = clues.length > 0
            ? clues.map(c => {
                const cName = escapeHTML(String(c.name || getSpyPlayerName(players, c.uid)).substring(0, 15));
                const cText = escapeHTML(String(c.text || ''));
                const rBadge = c.round ? `R${c.round}` : '';
                return `
                    <div class="spy-clue-item">
                        <div style="min-width: 0; flex: 1;">
                            <strong style="color: var(--accent);">${cName}:</strong>
                            <span style="word-break: break-word;"> ${cText}</span>
                        </div>
                        <small style="opacity: 0.55; flex-shrink: 0;">${escapeHTML(rBadge)}</small>
                    </div>
                `;
            }).join('')
            : '<div style="text-align: center; opacity: 0.6; font-size: 13px; padding: 14px 0;">No clues submitted yet.</div>';

        stage.innerHTML = `
            <div style="display: flex; flex-direction: column; gap: 12px;">
                <div style="display: flex; align-items: center; justify-content: space-between; font-size: 13px;">
                    <span style="font-weight: 700; opacity: 0.85;">Round ${currentRound} of ${totalRounds}</span>
                    <span style="font-weight: 700; color: ${isMyTurn ? '#4ade80' : '#ffd700'};">
                        ${isMyTurn ? 'YOUR TURN!' : `Waiting for ${escapeHTML(activeName)}...`}
                    </span>
                </div>
                <div id="spy-clue-board" class="spy-clue-board">${clueRows}</div>
                <div style="display: flex; gap: 8px; align-items: center;">
                    <input type="text" id="spy-clue-input" maxlength="30" placeholder="${isMyTurn ? 'Enter a 1-2 word clue...' : `Waiting for ${escapeHTML(activeName)}...`}" ${isMyTurn ? '' : 'disabled'} autocomplete="off" style="flex: 1; padding: 10px 12px; border-radius: 10px; border: 1px solid rgba(255,255,255,0.16); background: rgba(0,0,0,0.3); color: #fff; outline: none; font-size: 14px;">
                    <button type="button" id="spy-clue-submit" class="glass-btn-primary" onclick="submitSpyClue()" ${isMyTurn ? '' : 'disabled'} style="width: auto; padding: 10px 16px; min-height: 40px;">Send</button>
                </div>
            </div>
        `;

        const board = document.getElementById('spy-clue-board');
        if (board) board.scrollTop = board.scrollHeight;

        const clueInput = document.getElementById('spy-clue-input');
        if (clueInput && isMyTurn) {
            clueInput.onkeydown = (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    window.submitSpyClue();
                }
            };
            clueInput.focus();
        }
    } else if (status === 'voting') {
        const myVote = votes[myUid] || null;
        const activePlayers = turnOrder.filter(uid => Boolean(players[uid] && !players[uid].leftLobby && !gameData.lockedPlayers?.[uid]?.leftLobby));
        const voterCount = activePlayers.filter(uid => Boolean(votes[uid])).length;
        const totalVoters = activePlayers.length || turnOrder.length;

        const cardsHtml = (activePlayers.length ? activePlayers : turnOrder).map(uid => {
            const pName = escapeHTML(getSpyPlayerName(players, uid));
            const isSelf = uid === myUid;
            const isSelected = myVote === uid;
            const disabledAttr = (isSelf || Boolean(myVote)) ? 'disabled' : '';
            const voteTally = Object.values(votes).filter(v => v === uid).length;
            return `
                <button type="button" class="spy-vote-card ${isSelected ? 'selected' : ''}" data-target-uid="${escapeHTML(uid)}" ${disabledAttr}>
                    <span style="font-size: 22px;">${isSelected ? '🎯' : '👤'}</span>
                    <span>${pName}${isSelf ? ' (You)' : ''}</span>
                    <small style="opacity: 0.7;">${voteTally} vote${voteTally === 1 ? '' : 's'}</small>
                </button>
            `;
        }).join('');

        stage.innerHTML = `
            <div style="display: flex; flex-direction: column; gap: 12px;">
                <div style="display: flex; align-items: center; justify-content: space-between; font-size: 13px;">
                    <strong>Who is the Spy?</strong>
                    <span style="opacity: 0.8;">${voterCount}/${totalVoters} voted</span>
                </div>
                ${myVote ? `<div style="padding: 8px 12px; border-radius: 10px; background: rgba(245, 158, 11, 0.16); border: 1px solid rgba(245, 158, 11, 0.4); font-size: 13px; text-align: center;">Vote locked in for <strong>${escapeHTML(getSpyPlayerName(players, myVote))}</strong></div>` : ''}
                <div class="spy-vote-grid">${cardsHtml}</div>
            </div>
        `;

        stage.querySelectorAll('.spy-vote-card[data-target-uid]').forEach(btn => {
            btn.onclick = () => {
                const targetUid = btn.dataset.targetUid;
                if (targetUid) window.submitSpyVote(targetUid);
            };
        });
    } else if (status === 'spy_guess') {
        const isSpy = myUid === gameData.spyUid;
        const spyName = escapeHTML(getSpyPlayerName(players, gameData.spyUid));
        stage.innerHTML = `
            <div style="background: rgba(239, 68, 68, 0.12); border: 1px solid rgba(239, 68, 68, 0.35); border-radius: 16px; padding: 18px; display: flex; flex-direction: column; gap: 12px; text-align: center;">
                <div style="font-size: 15px; font-weight: 700; color: #fca5a5;">🚨 ${spyName} was caught! Last chance to guess the secret word...</div>
                ${isSpy ? `
                    <div style="display: flex; gap: 8px; align-items: center;">
                        <input type="text" id="spy-final-guess-input" maxlength="40" placeholder="Enter secret word..." autocomplete="off" style="flex: 1; padding: 10px 12px; border-radius: 10px; border: 1px solid rgba(255,255,255,0.2); background: rgba(0,0,0,0.35); color: #fff; outline: none; font-size: 14px;">
                        <button type="button" id="spy-final-guess-btn" class="glass-btn-primary" onclick="submitSpyFinalGuess()" style="width: auto; padding: 10px 16px; min-height: 40px;">Guess Word</button>
                    </div>
                ` : `
                    <div style="font-size: 13px; opacity: 0.8;">Waiting for ${spyName} to take their final guess...</div>
                `}
            </div>
        `;

        const guessInput = document.getElementById('spy-final-guess-input');
        if (guessInput && isSpy) {
            guessInput.onkeydown = (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    window.submitSpyFinalGuess();
                }
            };
            guessInput.focus();
        }
    } else if (status === 'finished') {
        const civiliansWon = gameData.winner === 'civilians';
        const spyName = escapeHTML(getSpyPlayerName(players, gameData.spyUid));
        const voteRows = Object.entries(votes).length > 0
            ? Object.entries(votes).map(([vUid, targetUid]) => `
                <div style="font-size: 12px; opacity: 0.85;">
                    <strong>${escapeHTML(getSpyPlayerName(players, vUid))}</strong> voted for <strong>${escapeHTML(getSpyPlayerName(players, targetUid))}</strong>
                </div>
            `).join('')
            : '<div style="font-size: 12px; opacity: 0.6;">No votes cast.</div>';

        const clueRows = clues.length > 0
            ? clues.map(c => `
                <div style="font-size: 12px; opacity: 0.85;">
                    <strong>${escapeHTML(String(c.name || getSpyPlayerName(players, c.uid)).substring(0, 15))}:</strong> ${escapeHTML(String(c.text || ''))}
                </div>
            `).join('')
            : '<div style="font-size: 12px; opacity: 0.6;">No clues recorded.</div>';

        stage.innerHTML = `
            <div style="display: flex; flex-direction: column; gap: 12px; text-align: center;">
                <div style="padding: 16px; border-radius: 16px; background: ${civiliansWon ? 'rgba(34, 197, 94, 0.14)' : 'rgba(239, 68, 68, 0.14)'}; border: 1px solid ${civiliansWon ? 'rgba(34, 197, 94, 0.4)' : 'rgba(239, 68, 68, 0.4)'};">
                    <h3 style="margin: 0 0 6px 0; font-size: 22px; color: ${civiliansWon ? '#4ade80' : '#f87171'};">
                        ${civiliansWon ? '🏆 CIVILIANS WIN!' : '🕵️ SPY WINS!'}
                    </h3>
                    <div style="font-size: 13px; opacity: 0.9;">${escapeHTML(gameData.endReason || 'Game Over')}</div>
                </div>

                <div style="background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.12); border-radius: 12px; padding: 12px; display: flex; flex-direction: column; gap: 4px; font-size: 13px;">
                    <div>The Spy was: <strong style="color: #f87171;">${spyName}</strong></div>
                    <div>Category: <strong>${escapeHTML(gameData.secretCategory || '')}</strong> • Secret Word: <strong style="color: #ffd700;">${escapeHTML(gameData.secretWord || '')}</strong></div>
                    ${gameData.spyGuess ? `<div>Spy's Final Guess: <strong>${escapeHTML(gameData.spyGuess)}</strong></div>` : ''}
                </div>

                <div style="text-align: left; background: rgba(0,0,0,0.25); border-radius: 12px; padding: 10px 12px; display: flex; flex-direction: column; gap: 4px;">
                    <strong style="font-size: 12px; opacity: 0.7; text-transform: uppercase;">Vote Breakdown</strong>
                    ${voteRows}
                </div>

                <div style="text-align: left; background: rgba(0,0,0,0.25); border-radius: 12px; padding: 10px 12px; max-height: 130px; overflow-y: auto; display: flex; flex-direction: column; gap: 4px;">
                    <strong style="font-size: 12px; opacity: 0.7; text-transform: uppercase;">Clue History</strong>
                    ${clueRows}
                </div>

                <button type="button" class="glass-btn-secondary" onclick="closeSpyGame()" style="width: 100%; margin-top: 4px;">Close</button>
            </div>
        `;
    }

    if (window.twemoji) twemoji.parse(stage);
}

async function resolveSpyVotes(chatId, gameId) {
    if (!chatId || !gameId) return;
    const gameRef = ref(db, `games/${chatId}/${gameId}`);
    await runTransaction(gameRef, (current) => {
        if (!current || current.status !== 'voting') return;
        const votes = current.votes || {};
        const counts = {};
        Object.values(votes).forEach(targetUid => {
            if (targetUid) counts[targetUid] = (counts[targetUid] || 0) + 1;
        });

        let maxVotes = 0;
        let topUids = [];
        Object.entries(counts).forEach(([uid, count]) => {
            if (count > maxVotes) {
                maxVotes = count;
                topUids = [uid];
            } else if (count === maxVotes) {
                topUids.push(uid);
            }
        });

        if (maxVotes === 0 || topUids.length !== 1) {
            current.status = 'finished';
            current.winner = 'spy';
            current.endReason = 'Vote ended in a tie — the Spy escaped!';
            return current;
        }

        const accusedUid = topUids[0];
        current.accusedUid = accusedUid;
        if (accusedUid === current.spyUid) {
            current.status = 'spy_guess';
            current.phaseExpiresAt = window.getServerTime() + 15000;
        } else {
            current.status = 'finished';
            current.winner = 'spy';
            current.endReason = 'Civilians voted out an innocent player!';
        }
        return current;
    });
}

async function handleSpyPhaseTimeout(chatId, gameId, gameData) {
    if (!chatId || !gameId || !gameData) return;
    const status = gameData.status;
    if (status === 'finished') return;

    const turnIdx = gameData.currentTurnIndex || 0;
    const lockKey = `${status}_${turnIdx}`;
    if (spyTimeoutInFlightKey === lockKey) return;
    spyTimeoutInFlightKey = lockKey;

    try {
        const gameRef = ref(db, `games/${chatId}/${gameId}`);
        if (status === 'reveal') {
            await runTransaction(gameRef, (current) => {
                if (!current || current.status !== 'reveal') return;
                current.status = 'clues';
                current.currentTurnIndex = 0;
                current.phaseExpiresAt = window.getServerTime() + 25000;
                return current;
            });
        } else if (status === 'clues') {
            await runTransaction(gameRef, (current) => {
                if (!current || current.status !== 'clues') return;
                if ((current.currentTurnIndex || 0) !== turnIdx) return;

                const order = normalizeSpyList(current.turnOrder);
                const orderLen = Math.max(1, order.length);
                const activeUid = order[turnIdx % orderLen];
                const clues = normalizeSpyList(current.clues);
                clues.push({
                    uid: activeUid,
                    name: getSpyPlayerName(current.players, activeUid),
                    round: Math.floor(turnIdx / orderLen) + 1,
                    text: '(Skipped)'
                });
                current.clues = clues;

                const nextTurn = turnIdx + 1;
                current.currentTurnIndex = nextTurn;
                if (nextTurn >= orderLen * (current.totalRounds || 2)) {
                    current.status = 'voting';
                    current.phaseExpiresAt = window.getServerTime() + 30000;
                } else {
                    current.phaseExpiresAt = window.getServerTime() + 25000;
                }
                return current;
            });
        } else if (status === 'voting') {
            await resolveSpyVotes(chatId, gameId);
        } else if (status === 'spy_guess') {
            await runTransaction(gameRef, (current) => {
                if (!current || current.status !== 'spy_guess') return;
                current.status = 'finished';
                current.winner = 'civilians';
                current.endReason = 'The Spy ran out of time to guess the word!';
                return current;
            });
        }
    } catch (err) {
        console.warn('[Spy] Phase timeout error:', err);
        spyTimeoutInFlightKey = null;
    }
}

function updateSpyTimerDisplay() {
    const timerEl = document.getElementById('spy-phase-timer');
    const g = activeSpyGameData;
    if (!timerEl || !g) return;

    const labels = {
        reveal: 'Reveal',
        clues: 'Clues',
        voting: 'Voting',
        spy_guess: 'Spy Guess',
        finished: 'Finished'
    };
    const label = labels[g.status] || 'Spy';

    if (g.status === 'finished') {
        timerEl.innerText = 'Finished';
        return;
    }

    const now = window.getServerTime();
    const secsLeft = Math.max(0, Math.ceil(((g.phaseExpiresAt || now) - now) / 1000));
    timerEl.innerText = `${label} • ${secsLeft}s`;

    const overdueMs = now - (g.phaseExpiresAt || now);
    const myUid = auth.currentUser?.uid;
    const hostUid = g.hostId || g.host;
    const isHost = myUid && myUid === hostUid;
    if (myUid && ((isHost && overdueMs >= 0) || (!isHost && overdueMs >= 3000))) {
        handleSpyPhaseTimeout(activeSpyChatId, activeSpyGameId, g);
    }
}

window.openSpyGame = function(gameId = activeGameId, chatId = activeGameChatId || currentChatId) {
    if (!chatId || !gameId || !auth.currentUser) return;

    if (window.spyGameInterval) {
        clearInterval(window.spyGameInterval);
        window.spyGameInterval = null;
    }
    if (window.spyGameUnsubscribe) {
        window.spyGameUnsubscribe();
        window.spyGameUnsubscribe = null;
    }

    activeGameId = gameId;
    activeGameChatId = chatId;
    activeSpyGameId = gameId;
    activeSpyChatId = chatId;
    activeSpyGameData = null;
    spyRoleHidden = false;
    spyTimeoutInFlightKey = null;
    lastRenderedSpyStateKey = null;
    spyInviteExpiredMarked = false;

    const ui = document.getElementById('spy-game-ui');
    if (ui) ui.style.display = 'flex';

    const gameRef = ref(db, `games/${chatId}/${gameId}`);
    window.spyGameUnsubscribe = onValue(gameRef, async (snap) => {
        const gameData = snap.val();
        if (!gameData) {
            window.closeSpyGame();
            return;
        }

        activeSpyGameData = gameData;
        renderSpyRoleCard(gameData);

        if (gameData.status === 'finished') {
            if (window.spyGameInterval) {
                clearInterval(window.spyGameInterval);
                window.spyGameInterval = null;
            }
            if (!spyInviteExpiredMarked && gameData.inviteMsgId) {
                spyInviteExpiredMarked = true;
                update(ref(db, `messages/${chatId}/${gameData.inviteMsgId}`), { expired: true }).catch(() => {});
            }
            schedulePodiumCleanup(gameId, chatId);
        }

        const clues = normalizeSpyList(gameData.clues);
        const votes = gameData.votes || {};
        const myVote = auth.currentUser ? (votes[auth.currentUser.uid] || '') : '';
        const stateKey = `${gameData.status}|${gameData.currentTurnIndex || 0}|${clues.length}|${Object.keys(votes).length}|${myVote}|${gameData.accusedUid || ''}|${gameData.winner || ''}|${gameData.spyGuess || ''}`;

        if (stateKey !== lastRenderedSpyStateKey) {
            lastRenderedSpyStateKey = stateKey;
            spyTimeoutInFlightKey = null;
            renderSpyStage(gameData);
        }

        updateSpyTimerDisplay();
    });

    window.spyGameInterval = setInterval(updateSpyTimerDisplay, 500);
};

window.requestCloseSpyGame = function() {
    const isActive = Boolean(activeSpyGameData && activeSpyGameData.status !== 'finished');
    window.confirmCloseActiveGame(isActive, async () => {
        const chatId = activeSpyChatId;
        const gameId = activeSpyGameId;
        const myUid = auth.currentUser?.uid;
        window.closeSpyGame(true);
        if (isActive && chatId && gameId && myUid) {
            try {
                const pRef = ref(db, `games/${chatId}/${gameId}/players/${myUid}`);
                await onDisconnect(pRef).cancel().catch(() => {});
                const leaveUpdates = {};
                leaveUpdates[`games/${chatId}/${gameId}/players/${myUid}/leftLobby`] = true;
                leaveUpdates[`games/${chatId}/${gameId}/players/${myUid}/active`] = false;
                leaveUpdates[`games/${chatId}/${gameId}/lockedPlayers/${myUid}/leftLobby`] = true;
                leaveUpdates[`games/${chatId}/${gameId}/lockedPlayers/${myUid}/active`] = false;
                await update(ref(db), leaveUpdates);
            } catch (_) {}
        }
    });
};

window.closeSpyGame = function(resetLobbyFlag = true) {
    if (window.spyGameInterval) {
        clearInterval(window.spyGameInterval);
        window.spyGameInterval = null;
    }
    if (window.spyGameUnsubscribe) {
        window.spyGameUnsubscribe();
        window.spyGameUnsubscribe = null;
    }

    const ui = document.getElementById('spy-game-ui');
    if (ui) ui.style.display = 'none';

    const roleCard = document.getElementById('spy-role-card');
    if (roleCard) {
        roleCard.style.display = 'none';
        roleCard.innerHTML = '';
    }
    const stage = document.getElementById('spy-stage-content');
    if (stage) stage.innerHTML = '';

    activeSpyChatId = null;
    activeSpyGameId = null;
    activeSpyGameData = null;
    spyTimeoutInFlightKey = null;
    lastRenderedSpyStateKey = null;
    if (resetLobbyFlag) {
        gameStartedLocally = false;
    }
};

window.submitSpyClue = async function() {
    const g = activeSpyGameData;
    const chatId = activeSpyChatId;
    const gameId = activeSpyGameId;
    if (!g || !chatId || !gameId || !auth.currentUser || isSubmittingSpyAction) return;
    if (g.status !== 'clues') return;

    const myUid = auth.currentUser.uid;
    const order = normalizeSpyList(g.turnOrder);
    const turnIdx = g.currentTurnIndex || 0;
    const orderLen = Math.max(1, order.length);
    if (order[turnIdx % orderLen] !== myUid) return;

    const input = document.getElementById('spy-clue-input');
    const rawClue = input ? input.value.trim() : '';
    if (!rawClue) {
        if (typeof showNotification === 'function') showNotification("Please enter a clue first.", "info");
        return;
    }
    const clue = rawClue.substring(0, 30);

    if (myUid !== g.spyUid && g.secretWord && clue.toLowerCase().includes(String(g.secretWord).toLowerCase())) {
        if (typeof showNotification === 'function') {
            showNotification("You can't put the secret word in your clue!", "error");
        }
        return;
    }

    isSubmittingSpyAction = true;
    const submitBtn = document.getElementById('spy-clue-submit');
    if (submitBtn) submitBtn.disabled = true;

    try {
        const displayUsername = getSpyPlayerName(g.players, myUid);
        const gameRef = ref(db, `games/${chatId}/${gameId}`);
        await runTransaction(gameRef, (current) => {
            if (!current || current.status !== 'clues') return;
            const curOrder = normalizeSpyList(current.turnOrder);
            const curLen = Math.max(1, curOrder.length);
            const curTurnIdx = current.currentTurnIndex || 0;
            if (curTurnIdx !== turnIdx || curOrder[curTurnIdx % curLen] !== myUid) return;

            const clues = normalizeSpyList(current.clues);
            clues.push({
                uid: myUid,
                name: displayUsername,
                round: Math.floor(curTurnIdx / curLen) + 1,
                text: clue
            });
            current.clues = clues;

            const nextTurn = curTurnIdx + 1;
            current.currentTurnIndex = nextTurn;
            if (nextTurn >= curLen * (current.totalRounds || 2)) {
                current.status = 'voting';
                current.phaseExpiresAt = window.getServerTime() + 30000;
            } else {
                current.phaseExpiresAt = window.getServerTime() + 25000;
            }
            return current;
        });
    } catch (err) {
        console.error('[Spy] submitSpyClue error:', err);
        if (typeof showNotification === 'function') showNotification("Failed to submit clue.", "error");
        if (submitBtn) submitBtn.disabled = false;
    } finally {
        isSubmittingSpyAction = false;
    }
};

window.submitSpyVote = async function(targetUid) {
    const g = activeSpyGameData;
    const chatId = activeSpyChatId;
    const gameId = activeSpyGameId;
    if (!g || !chatId || !gameId || !auth.currentUser || isSubmittingSpyAction) return;
    if (g.status !== 'voting') return;

    const myUid = auth.currentUser.uid;
    if (!targetUid || targetUid === myUid) return;

    isSubmittingSpyAction = true;
    try {
        await set(ref(db, `games/${chatId}/${gameId}/votes/${myUid}`), targetUid);

        const freshSnap = await get(ref(db, `games/${chatId}/${gameId}`));
        const fresh = freshSnap.val();
        if (!fresh || fresh.status !== 'voting') return;

        const players = fresh.players || {};
        const order = normalizeSpyList(fresh.turnOrder);
        const activeVoters = order.filter(uid => Boolean(players[uid] && !players[uid].leftLobby && !fresh.lockedPlayers?.[uid]?.leftLobby));
        const requiredVoters = activeVoters.length > 0 ? activeVoters : order;
        const votes = fresh.votes || {};

        if (requiredVoters.length > 0 && requiredVoters.every(uid => Boolean(votes[uid]))) {
            await resolveSpyVotes(chatId, gameId);
        }
    } catch (err) {
        console.error('[Spy] submitSpyVote error:', err);
        if (typeof showNotification === 'function') showNotification("Failed to submit vote.", "error");
    } finally {
        isSubmittingSpyAction = false;
    }
};

window.submitSpyFinalGuess = async function() {
    const g = activeSpyGameData;
    const chatId = activeSpyChatId;
    const gameId = activeSpyGameId;
    if (!g || !chatId || !gameId || !auth.currentUser || isSubmittingSpyAction) return;
    if (g.status !== 'spy_guess' || auth.currentUser.uid !== g.spyUid) return;

    const input = document.getElementById('spy-final-guess-input');
    const rawGuess = input ? input.value.trim() : '';
    if (!rawGuess) {
        if (typeof showNotification === 'function') showNotification("Enter your guess!", "info");
        return;
    }

    const normalizeWord = (s) => String(s || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    const normalizedGuess = normalizeWord(rawGuess);

    isSubmittingSpyAction = true;
    const guessBtn = document.getElementById('spy-final-guess-btn');
    if (guessBtn) guessBtn.disabled = true;

    try {
        const gameRef = ref(db, `games/${chatId}/${gameId}`);
        await runTransaction(gameRef, (current) => {
            if (!current || current.status !== 'spy_guess') return;
            const normalizedSecret = normalizeWord(current.secretWord);
            current.status = 'finished';
            current.spyGuess = rawGuess;
            if (normalizedGuess && normalizedGuess === normalizedSecret) {
                current.winner = 'spy';
                current.endReason = 'The Spy was caught, but guessed the secret word!';
            } else {
                current.winner = 'civilians';
                current.endReason = 'The Spy was caught and guessed wrong!';
            }
            return current;
        });
    } catch (err) {
        console.error('[Spy] submitSpyFinalGuess error:', err);
        if (typeof showNotification === 'function') showNotification("Failed to submit guess.", "error");
        if (guessBtn) guessBtn.disabled = false;
    } finally {
        isSubmittingSpyAction = false;
    }
};

function resetChestsContainerUI() {
    const chestsContainer = document.getElementById('chests-container');
    if (!chestsContainer) return;
    const giftSvg = window.getOrionSvg('gift', 32);
    chestsContainer.innerHTML = `
        <div class="chest-box" data-chest-idx="0">${giftSvg}</div>
        <div class="chest-box" data-chest-idx="1">${giftSvg}</div>
        <div class="chest-box" data-chest-idx="2">${giftSvg}</div>
    `;
    chestsContainer.onclick = (e) => {
        const box = e.target && e.target.closest ? e.target.closest('.chest-box') : null;
        if (!box) return;
        const idx = Number(box.dataset.chestIdx || 0);
        window.pickChest(idx, e);
    };
    if (window.twemoji) twemoji.parse(chestsContainer);
}

function nextFlagRound() {
    if (!gameStartedLocally || activeFlagGameStatus === 'finished') return;

    if (flagsNextRoundTimeoutId) {
        clearTimeout(flagsNextRoundTimeoutId);
        flagsNextRoundTimeoutId = null;
    }
    if (prizeTimeout) {
        clearTimeout(prizeTimeout);
        prizeTimeout = null;
    }
    if (flagsStealSkipDelayTimeoutId) {
        clearTimeout(flagsStealSkipDelayTimeoutId);
        flagsStealSkipDelayTimeoutId = null;
    }
    canSkipPrize = false;
    flagsIsChestLocked = false;

    const wrongOverlay = document.getElementById('wrong-notification');
    if (wrongOverlay) wrongOverlay.style.display = 'none';

    const prevCode = currentFlagTarget?.c || null;
    if (!Array.isArray(availableFlags) || availableFlags.length === 0) {
        refillFlagDeck(prevCode);
    }
    const target = availableFlags.pop();
    if (!target) return;

    const roundId = ++flagsCurrentRoundId;
    flagsIsRoundLocked = false;
    currentFlagTarget = target;

    const questionArea = document.getElementById('question-area');
    const chestArea = document.getElementById('chest-area');
    if (chestArea) chestArea.style.display = 'none';
    if (questionArea) questionArea.style.display = 'block';

    const oldFallback = document.getElementById('flag-image-fallback');
    if (oldFallback) oldFallback.remove();

    const flagImg = document.getElementById('flag-display');
    if (flagImg) {
        const primaryUrl = `https://flagcdn.com/w320/${target.c.toLowerCase()}.png`;
        const backupUrl = `https://flagsapi.com/${target.c.toUpperCase()}/flat/64.png`;
        let triedBackup = false;

        flagImg.style.display = '';
        flagImg.alt = 'Country flag';
        flagImg.onload = () => {
            if (roundId !== flagsCurrentRoundId) return;
            const fb = document.getElementById('flag-image-fallback');
            if (fb) fb.remove();
            flagImg.style.display = '';
        };
        flagImg.onerror = () => {
            if (roundId !== flagsCurrentRoundId) return;
            if (!triedBackup) {
                triedBackup = true;
                flagImg.src = backupUrl;
                return;
            }
            flagImg.style.display = 'none';
            if (questionArea && !document.getElementById('flag-image-fallback')) {
                const fb = document.createElement('div');
                fb.id = 'flag-image-fallback';
                fb.style.cssText = 'display:flex; flex-direction:column; align-items:center; justify-content:center; gap:8px; height:180px; margin-bottom:30px; padding:16px; border-radius:12px; background:rgba(255,255,255,0.06); border:1px solid rgba(255,255,255,0.12);';
                fb.innerHTML = `<span class="orion-ui-icon" style="opacity:0.8;">${window.getOrionSvg('flag', 36)}</span><span style="font-size:13px; opacity:0.8;">Flag image unavailable (${escapeHTML(target.c.toUpperCase())})</span>`;
                const retryBtn = document.createElement('button');
                retryBtn.type = 'button';
                retryBtn.className = 'glass-btn-secondary';
                retryBtn.style.cssText = 'padding:5px 12px; font-size:12px;';
                retryBtn.textContent = 'Retry Image';
                retryBtn.onclick = (ev) => {
                    ev.stopPropagation();
                    if (roundId !== flagsCurrentRoundId) return;
                    triedBackup = false;
                    fb.remove();
                    flagImg.style.display = '';
                    flagImg.src = `${primaryUrl}?r=${Date.now()}`;
                };
                fb.appendChild(retryBtn);
                questionArea.insertBefore(fb, flagImg.nextSibling);
            }
        };
        flagImg.src = primaryUrl;
    }

    const optionsArea = document.getElementById('flag-options');
    if (!optionsArea) return;
    optionsArea.innerHTML = '';

    const validPool = getValidatedCountriesList();
    const distractorCandidates = shuffleFlagsArray(validPool.filter(item => item.n !== target.n));
    const options = shuffleFlagsArray([
        target.n,
        ...distractorCandidates.slice(0, 3).map(item => item.n)
    ]);

    options.forEach(opt => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'game-option-btn';
        btn.innerText = opt;
        btn.dataset.optionValue = opt;
        optionsArea.appendChild(btn);
    });

    optionsArea.onclick = (e) => {
        const btn = e.target && e.target.closest ? e.target.closest('.game-option-btn') : null;
        if (!btn) return;
        if (flagsIsRoundLocked || roundId !== flagsCurrentRoundId || !gameStartedLocally || activeFlagGameStatus === 'finished') {
            return;
        }
        flagsIsRoundLocked = true;
        optionsArea.querySelectorAll('.game-option-btn').forEach(b => { b.disabled = true; });

        const chosen = btn.dataset.optionValue ?? btn.innerText;
        if (chosen === target.n) {
            resetChestsContainerUI();
            if (questionArea) questionArea.style.display = 'none';
            if (chestArea) chestArea.style.display = 'block';
            const chestsContainer = document.getElementById('chests-container');
            if (chestsContainer) chestsContainer.style.display = 'grid';
            const prizeDisplay = document.getElementById('prize-display');
            if (prizeDisplay) prizeDisplay.style.display = 'none';
        } else {
            if (wrongOverlay) wrongOverlay.style.display = 'flex';
            if (flagsNextRoundTimeoutId) clearTimeout(flagsNextRoundTimeoutId);
            flagsNextRoundTimeoutId = setTimeout(() => {
                flagsNextRoundTimeoutId = null;
                if (wrongOverlay) wrongOverlay.style.display = 'none';
                if (roundId !== flagsCurrentRoundId || !gameStartedLocally || activeFlagGameStatus === 'finished') {
                    return;
                }
                nextFlagRound();
            }, 2000);
        }
    };
}

window.pickChest = async (idx, event) => {
    if (event) event.stopPropagation();
    if (!gameStartedLocally || activeFlagGameStatus === 'finished') return;
    if (canSkipPrize) {
        if (prizeTimeout) {
            clearTimeout(prizeTimeout);
            prizeTimeout = null;
        }
        if (flagsStealSkipDelayTimeoutId) {
            clearTimeout(flagsStealSkipDelayTimeoutId);
            flagsStealSkipDelayTimeoutId = null;
        }
        finishChestRound();
        return;
    }
    if (flagsIsChestLocked) return;
    flagsIsChestLocked = true;
    const roundAtPick = flagsCurrentRoundId;

    const outcomes = [
        "+10%", "+25%", "+50%", "2x", "3x", 
        "-10%", "-25%", 
        "steal10%", "steal25%",
        250, 500 // Flat values to help at the start
    ];
    
    const rawResult = outcomes[Math.floor(Math.random() * outcomes.length)];
    const prizeDisplay = document.getElementById('prize-display');
    const chestsContainer = document.getElementById('chests-container');
    const myUid = auth.currentUser?.uid;
    const myName = document.getElementById('current-user-name')?.innerText || 'Player';
    const chatId = activeGameChatId || currentChatId;
    const gameId = activeGameId;
    if (!chatId || !gameId || !myUid) {
        flagsIsChestLocked = false;
        return;
    }

    const playerSnap = await get(ref(db, `games/${chatId}/${gameId}/players/${myUid}`));
    if (roundAtPick !== flagsCurrentRoundId || !gameStartedLocally || activeFlagGameStatus === 'finished') return;
    const currentGold = playerSnap.val()?.gold || 0;
    
    let goldChange = 0;
    let displayLabel = "";

    if (typeof rawResult === 'number') {
        goldChange = rawResult;
        displayLabel = (goldChange > 0 ? "+" : "") + formatMoney(goldChange) + " Gold!";
    } else if (typeof rawResult === 'string' && rawResult.toLowerCase().includes("steal")) {
        const stealPercent = rawResult.includes("10") ? 0.10 : 0.25;
        const stealPercentStr = rawResult.includes("10") ? "10%" : "25%";
        
        const playersSnap = await get(ref(db, `games/${chatId}/${gameId}/players`));
        if (roundAtPick !== flagsCurrentRoundId || !gameStartedLocally || activeFlagGameStatus === 'finished') return;
        const allPlayers = playersSnap.val() || {};
        const opponents = Object.keys(allPlayers).filter(uid => String(uid) !== String(myUid));
        
        if (opponents.length > 0) {
            // Pause automatic transitions to let user pick a victim
            if (prizeTimeout) {
                clearTimeout(prizeTimeout);
                prizeTimeout = null;
            }
            if (flagsStealSkipDelayTimeoutId) {
                clearTimeout(flagsStealSkipDelayTimeoutId);
                flagsStealSkipDelayTimeoutId = null;
            }
            canSkipPrize = false;

            chestsContainer.innerHTML = ''; // Clear chest emojis to show victim buttons
            prizeDisplay.className = 'prize-display neutral';
            prizeDisplay.style.display = 'block';
            prizeDisplay.innerText = "CHOOSE A VICTIM";

            let victimPicked = false;
            for (const uid of opponents) {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'game-option-btn';
                const victimName = getPlayerDisplayName(allPlayers[uid]);
                btn.innerHTML = `<span class="orion-ui-icon">${window.getOrionSvg('user', 15)}</span><span>${escapeHTML(victimName)}</span>`;
                btn.style.display = 'inline-flex';
                btn.style.alignItems = 'center';
                btn.style.justifyContent = 'center';
                btn.style.gap = '6px';
                btn.onclick = async (e) => {
                    e.stopPropagation();
                    if (victimPicked || roundAtPick !== flagsCurrentRoundId || !gameStartedLocally || activeFlagGameStatus === 'finished') {
                        return;
                    }
                    victimPicked = true;
                    chestsContainer.querySelectorAll('.game-option-btn').forEach(b => { b.disabled = true; });

                    const victimGold = allPlayers[uid].gold || 0;
                    const amountToSteal = Math.floor(victimGold * stealPercent);
                    const victimUid = uid;
                    const stealAmount = amountToSteal;
                    
                    const updates = {};
                    updates[`games/${chatId}/${gameId}/players/${victimUid}/gold`] = increment(-stealAmount);
                    updates[`games/${chatId}/${gameId}/players/${victimUid}/lastStolenBy`] = myName;
                    updates[`games/${chatId}/${gameId}/players/${myUid}/gold`] = increment(stealAmount);
                    updates[`games/${chatId}/${gameId}/scores/${victimUid}`] = increment(-stealAmount);
                    updates[`games/${chatId}/${gameId}/scores/${myUid}`] = increment(stealAmount);

                    // Track extensive stats during gameplay
                    updates[`games/${chatId}/${gameId}/stats/stolenAmount/${auth.currentUser.uid}`] = increment(stealAmount);
                    updates[`games/${chatId}/${gameId}/stats/timesRobbed/${victimUid}`] = increment(1);
                    updates[`games/${chatId}/${gameId}/stats/lostToRobbers/${victimUid}`] = increment(stealAmount);

                    await update(ref(db), updates);
                    if (roundAtPick !== flagsCurrentRoundId || !gameStartedLocally || activeFlagGameStatus === 'finished') return;
                    
                    chestsContainer.style.display = 'none';
                    prizeDisplay.innerText = `Stole ${stealPercentStr} from ${victimName}!`;
                    prizeDisplay.className = 'prize-display win';
                    
                    // Resume timing now that victim is selected
                    flagsStealSkipDelayTimeoutId = setTimeout(() => {
                        flagsStealSkipDelayTimeoutId = null;
                        if (roundAtPick === flagsCurrentRoundId && gameStartedLocally && activeFlagGameStatus !== 'finished') {
                            canSkipPrize = true;
                        }
                    }, 1000);
                    if (prizeTimeout) clearTimeout(prizeTimeout);
                    prizeTimeout = setTimeout(() => {
                        prizeTimeout = null;
                        if (roundAtPick === flagsCurrentRoundId && gameStartedLocally && activeFlagGameStatus !== 'finished') {
                            finishChestRound();
                        }
                    }, 3000);
                };
                chestsContainer.appendChild(btn);
            }
            if (window.twemoji) twemoji.parse(chestsContainer);
            return; // Logic continues in the victim button click handler
        } else {
            displayLabel = "No one to steal from!";
        }
    } else {
        // Percentage or Multiplier
        switch(rawResult) {
            case "+10%": goldChange = Math.ceil(currentGold * 0.10); break;
            case "+25%": goldChange = Math.ceil(currentGold * 0.25); break;
            case "+50%": goldChange = Math.ceil(currentGold * 0.50); break;
            case "2x": goldChange = currentGold; break;
            case "3x": goldChange = currentGold * 2; break;
            case "-10%": goldChange = -Math.floor(currentGold * 0.10); break;
            case "-25%": goldChange = -Math.floor(currentGold * 0.25); break;
        }
        displayLabel = (rawResult.includes("%") || rawResult.includes("x")) ? rawResult.toUpperCase() : (goldChange > 0 ? "+" : "") + formatMoney(goldChange) + " Gold!";
    }

    chestsContainer.style.display = 'none';
    prizeDisplay.style.display = 'block';
    prizeDisplay.innerText = displayLabel;
    prizeDisplay.className = `prize-display ${goldChange >= 0 ? 'win' : 'lose'}`;
    
    if (goldChange !== 0) {
        const updates = {};
        updates[`games/${chatId}/${gameId}/players/${myUid}/gold`] = increment(goldChange);
        updates[`games/${chatId}/${gameId}/scores/${myUid}`] = increment(goldChange);
        if (goldChange > 0) {
            const rewardAmount = goldChange;
            updates[`games/${chatId}/${gameId}/stats/earned/${auth.currentUser.uid}`] = increment(rewardAmount);
        }
        await update(ref(db), updates);
        if (roundAtPick !== flagsCurrentRoundId || !gameStartedLocally || activeFlagGameStatus === 'finished') return;
    }
    
    // Timing logic
    canSkipPrize = true; // Allow immediate skip after result is shown
    
    if (prizeTimeout) clearTimeout(prizeTimeout);
    prizeTimeout = setTimeout(() => {
        prizeTimeout = null;
        if (roundAtPick === flagsCurrentRoundId && gameStartedLocally && activeFlagGameStatus !== 'finished') {
            finishChestRound();
        }
    }, 3000); // Auto-next after 3s
};

function finishChestRound() {
    if (prizeTimeout) {
        clearTimeout(prizeTimeout);
        prizeTimeout = null;
    }
    if (flagsStealSkipDelayTimeoutId) {
        clearTimeout(flagsStealSkipDelayTimeoutId);
        flagsStealSkipDelayTimeoutId = null;
    }
    canSkipPrize = false;
    flagsIsChestLocked = false;
    if (!gameStartedLocally || activeFlagGameStatus === 'finished') return;
    const chestArea = document.getElementById('chest-area');
    const questionArea = document.getElementById('question-area');
    if (chestArea) chestArea.style.display = 'none';
    if (questionArea) questionArea.style.display = 'block';
    resetChestsContainerUI();
    nextFlagRound();
}

// Click anywhere on the game screen to skip if allowed
const flagGameScreenEl = document.getElementById('flag-game-screen');
if (flagGameScreenEl) {
    flagGameScreenEl.onclick = () => {
        if (canSkipPrize && gameStartedLocally && activeFlagGameStatus !== 'finished') {
            finishChestRound();
        }
    };
}

// Game State
let gameTimerInterval = null;
let currentFlagTarget = null;
const COUNTRIES_LIST = [
    {n: "USA", c: "us"}, {n: "UK", c: "gb"}, {n: "France", c: "fr"}, {n: "Germany", c: "de"}, 
    {n: "Japan", c: "jp"}, {n: "Brazil", c: "br"}, {n: "Canada", c: "ca"}, {n: "Italy", c: "it"}, 
    {n: "Australia", c: "au"}, {n: "Spain", c: "es"}, {n: "Mexico", c: "mx"}, {n: "China", c: "cn"},
    {n: "India", c: "in"}, {n: "Russia", c: "ru"}, {n: "South Korea", c: "kr"}, {n: "Turkey", c: "tr"},
    {n: "Argentina", c: "ar"}, {n: "Netherlands", c: "nl"}, {n: "Sweden", c: "se"}, {n: "Norway", c: "no"},
    {n: "Greece", c: "gr"}, {n: "Egypt", c: "eg"}, {n: "Thailand", c: "th"}, {n: "Portugal", c: "pt"},
    {n: "Belgium", c: "be"}, {n: "Switzerland", c: "ch"}, {n: "Denmark", c: "dk"}, {n: "Finland", c: "fi"},
    {n: "Ireland", c: "ie"}, {n: "New Zealand", c: "nz"}, {n: "South Africa", c: "za"}, {n: "Colombia", c: "co"},
    {n: "Poland", c: "pl"}, {n: "Ukraine", c: "ua"}, {n: "Saudi Arabia", c: "sa"}, {n: "Indonesia", c: "id"},
    {n: "Vietnam", c: "vn"}, {n: "Chile", c: "cl"}, {n: "Peru", c: "pe"}, {n: "Morocco", c: "ma"},
    {n: "Austria", c: "at"}, {n: "Czech Republic", c: "cz"}, {n: "Hungary", c: "hu"}, {n: "Romania", c: "ro"},
    {n: "Singapore", c: "sg"}, {n: "Malaysia", c: "my"}, {n: "Philippines", c: "ph"}, {n: "Pakistan", c: "pk"},
    {n: "Nigeria", c: "ng"}, {n: "Kenya", c: "ke"}, {n: "Ghana", c: "gh"}, {n: "Algeria", c: "dz"},
    {n: "Israel", c: "il"}, {n: "United Arab Emirates", c: "ae"}, {n: "Qatar", c: "qa"}, {n: "Kuwait", c: "kw"}
];

let swRegistration = null;

// Anti-spam state
const recentUserMessages = new Map(); // Map<uid, Array<{text: string, timestamp: number}>>
const SPAM_MESSAGE_HISTORY_LENGTH = 5;
const SPAM_IDENTICAL_MESSAGE_TIME_WINDOW_MS = 5000; // 5 seconds
const SPAM_MUTE_DURATION_MINUTES = 30;
const SPAM_THRESHOLD = 3; // Mute on the 4th repetitive message

// Mention System State
let isMentionMode = false;
let mentionStartIndex = -1;
let mentionSelectedIndex = 0;

// Helper to generate a permanent alphanumeric ID
function generateFriendId() {
    return Math.random().toString(36).substring(2, 10).toUpperCase();
}

// Helper to resize image using canvas for database optimization
// Renamed to downscaleImageDimensions and modified to only reduce dimensions, outputting as PNG.
function downscaleImageDimensions(base64Str, maxWidth = 800, maxHeight = 800) {
    return new Promise((resolve) => {
        const img = new Image();
        img.src = base64Str;
        img.onload = () => {
            const canvas = document.createElement('canvas');
            let width = img.width;
            let height = img.height;
            if (width > height) {
                if (width > maxWidth) {
                    height *= maxWidth / width;
                    width = maxWidth;
                }
            } else {
                if (height > maxHeight) {
                    width *= maxHeight / height;
                    height = maxHeight;
                }
            }
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0, width, height);
            resolve(canvas.toDataURL('image/png')); // Output as PNG to preserve quality before final JPEG compression
        };
    });
}

// Asynchronous canvas-based image downscaler/compressor yielding to the main thread
async function compressImageAsync(file, maxWidth = 1280, quality = 0.8) {
    let sourceFile = file;

    // Intercept HEIC / HEIF files and convert to JPEG blob
    if (file && (file.name.toLowerCase().endsWith('.heic') || file.name.toLowerCase().endsWith('.heif') || file.type === 'image/heic' || file.type === 'image/heif')) {
        try {
            if (typeof heic2any === 'function') {
                console.log(`[UPLOAD] Converting HEIC image to JPEG: ${file.name}`);
                const convertedBlob = await heic2any({
                    blob: file,
                    toType: 'image/jpeg',
                    quality: quality
                });
                const singleBlob = Array.isArray(convertedBlob) ? convertedBlob[0] : convertedBlob;
                const convertedName = file.name.replace(/\.(heic|heif)$/i, '.jpg');
                sourceFile = new File([singleBlob], convertedName, {
                    type: 'image/jpeg',
                    lastModified: Date.now()
                });
                console.log(`[UPLOAD] HEIC conversion complete: ${sourceFile.name}, Size: ${(sourceFile.size / 1024).toFixed(2)} KB`);
            } else {
                console.warn('[UPLOAD] heic2any library not available, proceeding with raw file.');
            }
        } catch (heicErr) {
            console.error('[UPLOAD] HEIC conversion error:', heicErr);
        }
    }

    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = error => reject(error);
        reader.onload = event => {
            const img = new Image();
            img.onerror = error => reject(error);
            img.onload = () => {
                // Yield to main thread
                setTimeout(() => {
                    const canvas = document.createElement('canvas');
                    let width = img.width;
                    let height = img.height;
                    
                    if (width > maxWidth) {
                        height = Math.round((height * maxWidth) / width);
                        width = maxWidth;
                    }
                    if (height > maxWidth) {
                        width = Math.round((width * maxWidth) / height);
                        height = maxWidth;
                    }
                    
                    canvas.width = width;
                    canvas.height = height;
                    const ctx = canvas.getContext('2d');
                    ctx.drawImage(img, 0, 0, width, height);
                    
                    canvas.toBlob(blob => {
                        if (blob) {
                            const outputName = sourceFile.name.replace(/\.(heic|heif)$/i, '.jpg');
                            const compressedFile = new File([blob], outputName, {
                                type: sourceFile.type || 'image/jpeg',
                                lastModified: Date.now(),
                            });
                            console.log(`[UPLOAD] Compressed to: ${(compressedFile.size / 1024).toFixed(2)} KB`);
                            resolve(compressedFile);
                        } else {
                            reject(new Error('Canvas toBlob failed'));
                        }
                    }, sourceFile.type || 'image/jpeg', quality);
                }, 0);
            };
            img.src = event.target.result;
        };
        reader.readAsDataURL(sourceFile);
    });
}

// Global currency formatter
window.formatMoney = function(amount) {
    return Number(amount || 0).toLocaleString('en-US');
};

// Helper to prevent XSS by escaping HTML special characters
function escapeHTML(str) {
    if (!str) return "";
    return str.replace(/[&<>"']/g, m => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    })[m]);
}

// Helper to consolidate name resolution and handle fallbacks consistently
function getDisplayName(userData) {
    if (!userData) return "User";
    const raw = userData.displayName || (userData.username || (userData.name || (userData.email ? userData.email.split('@')[0] : "User")));
    return String(raw).substring(0, 15);
}

// Helper to safely get a display name for a sticker
function getStickerDisplayName(stickerMeta) {
    if (!stickerMeta) return "Sticker";
    return stickerMeta.originalFileName || "Unnamed Sticker";
}

// Helper for custom notifications
function showNotification(message, type = 'info', onClick = null) {
    const container = document.getElementById('notification-container');
    if (!container) return;
    const notification = document.createElement('div');
    notification.className = `notification ${type}`;
    notification.innerHTML = message; // Already escaped or trusted content
    container.appendChild(notification);
    if (window.twemoji) twemoji.parse(notification);

    const removeNotify = () => {
        notification.classList.add('fade-out');
        notification.addEventListener('animationend', () => notification.remove(), { once: true });
    };
    setTimeout(removeNotify, 4000);

    if (typeof onClick === 'function') {
        notification.style.cursor = 'pointer';
        notification.onclick = () => {
            onClick();
            notification.style.opacity = '0';
            setTimeout(() => notification.remove(), 300);
        };
    } else {
        notification.onclick = removeNotify;
    }
}

// Helper for custom confirmation dialogs
function showConfirm(title, message, isPrompt = false, defaultValue = "", yesLabel = "Yes", noLabel = "Cancel") {
    return new Promise((resolve) => {
        const modal = document.getElementById('confirm-modal');
        const titleElem = document.getElementById('confirm-title');
        const msgElem = document.getElementById('confirm-message');
        const inputContainer = document.getElementById('confirm-input-container');
        const inputElem = document.getElementById('confirm-input');
        const yesBtn = document.getElementById('confirm-yes-btn');
        const cancelBtn = document.getElementById('confirm-cancel-btn');

        titleElem.innerText = title;
        msgElem.innerText = message;
        yesBtn.innerText = yesLabel;
        cancelBtn.innerText = noLabel;
        
        if (isPrompt) {
            inputContainer.style.display = 'block';
            inputElem.value = defaultValue;
            // Allow Enter key to submit the prompt
            inputElem.onkeydown = (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    handle(true);
                }
            };
            setTimeout(() => inputElem.focus(), 100);
        } else {
            inputContainer.style.display = 'none';
            inputElem.onkeydown = null;
        }

        modal.style.display = 'flex';

        const handle = (result) => {
            modal.style.display = 'none';
            inputContainer.style.display = 'none';
            resolve(isPrompt ? (result ? inputElem.value : null) : result);
        };

        yesBtn.onclick = () => handle(true);
        cancelBtn.onclick = () => handle(false);
    });
}

// Universal Mojibake Remediation Helper: heals corrupted UTF-8 sequences from historical database entries
function sanitizeMojibakeEmoji(str) {
    if (!str || typeof str !== 'string') return str;
    const mojibakeMap = {
        'ðŸ‘ï¸': '\u{1F441}\u{FE0F}',
        'ðŸ‘\uFE0F': '\u{1F441}\u{FE0F}',
        'ðŸ‘': '\u{1F44D}',
        'ðŸ‘\u008D': '\u{1F44D}',
        'â\u009D¤ï¸': '\u{2764}\u{FE0F}',
        'â¤ï¸': '\u{2764}\u{FE0F}',
        'â¤': '\u{2764}\u{FE0F}',
        'ðŸ˜‚': '\u{1F602}',
        'ðŸ˜®': '\u{1F62E}',
        'ðŸ˜¢': '\u{1F622}',
        'ðŸŽ': '\u{1F389}',
        'âœ¨': '\u{2728}',
        'ðŸ”¥': '\u{1F525}'
    };
    let clean = str;
    for (const [bad, good] of Object.entries(mojibakeMap)) {
        if (clean.includes(bad)) {
            clean = clean.replaceAll(bad, good);
        }
    }
    return clean;
}

const COUNTDOWN_TOKEN_REGEX = /\[countdown:(\d{4}-\d{2}-\d{2})(?:\s+(\d{2}:\d{2}))?(?:\|([^\r\n\]]{0,40}))?\]/g;

function parseQuoteCommand(rawText) {
    if (typeof rawText !== 'string') return null;
    const trimmed = rawText.trim();
    const cmdMatch = trimmed.match(/^\/quote(?:\s+([\s\S]*))?$/i);
    if (!cmdMatch) return null;

    const body = (cmdMatch[1] || '').trim();
    if (!body) return { invalidEmpty: true };

    // Natural quoted attribution: /quote "Quote text" - Author
    const naturalMatch = body.match(/^["\u201C]([\s\S]*?)["\u201D]\s*[-\u2013\u2014]\s*(.+)$/);
    if (naturalMatch) {
        const quoteText = naturalMatch[1].trim();
        const author = naturalMatch[2].trim();
        if (!quoteText) return { invalidEmpty: true };
        return { text: quoteText, author };
    }

    // Pipe attribution: /quote Quote text | Author
    const pipeIdx = body.lastIndexOf('|');
    if (pipeIdx !== -1) {
        const quoteText = body.slice(0, pipeIdx).trim();
        const author = body.slice(pipeIdx + 1).trim();
        if (!quoteText) return { invalidEmpty: true };
        return { text: quoteText, author };
    }

    return { text: body, author: '' };
}
window.parseQuoteCommand = parseQuoteCommand;

function buildQuoteCardHtml(parsedQuote) {
    if (!parsedQuote || parsedQuote.invalidEmpty || !parsedQuote.text) return '';
    const safeQuote = escapeHTML(parsedQuote.text);
    const safeAuthor = parsedQuote.author ? escapeHTML(parsedQuote.author) : '';
    const authorHtml = safeAuthor
        ? `<div class="orion-quote-author"><span class="orion-quote-dash" aria-hidden="true">&mdash;</span> ${safeAuthor}</div>`
        : '';
    return `<div class="orion-quote-card"><div class="orion-quote-text">${safeQuote}</div>${authorHtml}</div>`;
}

function parseCountdownToken(dateStr, timeStr, rawTitle) {
    if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
    const [y, m, d] = dateStr.split('-').map(Number);
    if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null;
    if (y < 1970 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;

    const probe = new Date(y, m - 1, d);
    if (probe.getFullYear() !== y || probe.getMonth() !== (m - 1) || probe.getDate() !== d) {
        return null;
    }

    const title = typeof rawTitle === 'string' ? rawTitle.trim().slice(0, 40) : '';

    if (timeStr) {
        if (!/^\d{2}:\d{2}$/.test(timeStr)) return null;
        const [hh, mm] = timeStr.split(':').map(Number);
        if (!Number.isInteger(hh) || !Number.isInteger(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
            return null;
        }
        const target = new Date(y, m - 1, d, hh, mm, 0, 0);
        if (Number.isNaN(target.getTime())) return null;
        return {
            mode: 'datetime',
            dateStr,
            timeStr,
            year: y,
            month: m,
            day: d,
            hour: hh,
            minute: mm,
            targetMs: target.getTime(),
            title
        };
    }

    return {
        mode: 'date',
        dateStr,
        timeStr: null,
        year: y,
        month: m,
        day: d,
        targetMs: null,
        title
    };
}

function formatCountdownTargetBadge(parsed) {
    if (!parsed) return '';
    if (parsed.mode === 'datetime') {
        const dt = new Date(parsed.targetMs);
        const datePart = dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
        const timePart = dt.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
        return `${datePart} · ${timePart}`;
    }
    const dt = new Date(parsed.year, parsed.month - 1, parsed.day);
    return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function computeCountdownDateDiffDays(year, month, day, now = new Date()) {
    const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    const targetUtc = Date.UTC(year, month - 1, day);
    return Math.round((targetUtc - todayUtc) / 86400000);
}

function buildCountdownCardHtml(parsed) {
    const displayTitle = escapeHTML(parsed.title || 'Countdown');
    const badgeText = escapeHTML(formatCountdownTargetBadge(parsed));
    const iconSvg = typeof window.getOrionSvg === 'function' ? window.getOrionSvg('hourglass', 15) : '';

    if (parsed.mode === 'datetime') {
        const diffMs = parsed.targetMs - Date.now();
        const isFinished = diffMs <= 0;
        let bodyHtml = '';
        if (isFinished) {
            bodyHtml = `<div class="orion-countdown-status">Time's up!</div>`;
        } else {
            const totalSec = Math.floor(diffMs / 1000);
            const days = Math.floor(totalSec / 86400);
            const hrs = Math.floor((totalSec % 86400) / 3600);
            const min = Math.floor((totalSec % 3600) / 60);
            const sec = totalSec % 60;
            const pad = (n) => String(n).padStart(2, '0');
            bodyHtml = `<div class="orion-countdown-segments"><div class="orion-countdown-seg"><span class="orion-countdown-val" data-unit="days">${pad(days)}</span><span class="orion-countdown-lbl">Days</span></div><div class="orion-countdown-seg"><span class="orion-countdown-val" data-unit="hrs">${pad(hrs)}</span><span class="orion-countdown-lbl">Hrs</span></div><div class="orion-countdown-seg"><span class="orion-countdown-val" data-unit="min">${pad(min)}</span><span class="orion-countdown-lbl">Min</span></div><div class="orion-countdown-seg"><span class="orion-countdown-val" data-unit="sec">${pad(sec)}</span><span class="orion-countdown-lbl">Sec</span></div></div>`;
        }
        return `<div class="orion-countdown-card${isFinished ? ' is-finished' : ''}" data-countdown-mode="datetime" data-countdown-target="${parsed.targetMs}"${isFinished ? ' data-countdown-done="1"' : ''}><div class="orion-countdown-top"><span class="orion-countdown-icon" aria-hidden="true">${iconSvg}</span><div class="orion-countdown-meta"><div class="orion-countdown-title">${displayTitle}</div><div class="orion-countdown-target-badge">${badgeText}</div></div></div><div class="orion-countdown-body">${bodyHtml}</div></div>`;
    }

    const diffDays = computeCountdownDateDiffDays(parsed.year, parsed.month, parsed.day);
    let statusText = 'Passed';
    let extraClass = ' is-finished';
    if (diffDays > 1) {
        statusText = `${diffDays} days left`;
        extraClass = '';
    } else if (diffDays === 1) {
        statusText = 'Tomorrow';
        extraClass = '';
    } else if (diffDays === 0) {
        statusText = 'Today!';
        extraClass = ' is-today';
    }
    return `<div class="orion-countdown-card${extraClass}" data-countdown-mode="date" data-countdown-target="${parsed.dateStr}"><div class="orion-countdown-top"><span class="orion-countdown-icon" aria-hidden="true">${iconSvg}</span><div class="orion-countdown-meta"><div class="orion-countdown-title">${displayTitle}</div><div class="orion-countdown-target-badge">${badgeText}</div></div></div><div class="orion-countdown-body"><div class="orion-countdown-status">${statusText}</div></div></div>`;
}

function formatChatPreviewText(rawText) {
    if (!rawText) return '';
    const textStr = String(rawText);
    const parsedQuote = parseQuoteCommand(textStr);
    if (parsedQuote && !parsedQuote.invalidEmpty) {
        return `\u201C${parsedQuote.text.replace(/\s+/g, ' ').trim()}\u201D`;
    }
    return textStr.replace(COUNTDOWN_TOKEN_REGEX, (match, dateStr, timeStr, rawTitle) => {
        const parsed = parseCountdownToken(dateStr, timeStr, rawTitle);
        if (!parsed) return match;
        return parsed.title ? `Countdown: ${parsed.title}` : 'Countdown';
    });
}
window.formatChatPreviewText = formatChatPreviewText;

function formatCountdownCompactStatus(parsed, now = new Date()) {
    if (!parsed) return { text: '', isToday: false, isFinished: false };
    const pad = (n) => String(n).padStart(2, '0');
    if (parsed.mode === 'datetime') {
        const diffMs = parsed.targetMs - now.getTime();
        if (diffMs <= 0) {
            return { text: "Time's up!", isToday: false, isFinished: true };
        }
        const totalSec = Math.floor(diffMs / 1000);
        const days = Math.floor(totalSec / 86400);
        const hrs = Math.floor((totalSec % 86400) / 3600);
        const min = Math.floor((totalSec % 3600) / 60);
        const sec = totalSec % 60;
        return {
            text: `${days}d ${pad(hrs)}h ${pad(min)}m ${pad(sec)}s`,
            isToday: false,
            isFinished: false
        };
    }
    const diffDays = computeCountdownDateDiffDays(parsed.year, parsed.month, parsed.day, now);
    if (diffDays > 1) return { text: `${diffDays} days left`, isToday: false, isFinished: false };
    if (diffDays === 1) return { text: 'Tomorrow', isToday: false, isFinished: false };
    if (diffDays === 0) return { text: 'Today!', isToday: true, isFinished: false };
    return { text: 'Passed', isToday: false, isFinished: true };
}

function updateAllCountdownCards() {
    const targets = document.querySelectorAll('[data-countdown-target]');
    if (!targets.length) return;
    const now = new Date();
    const nowMs = now.getTime();
    const pad = (n) => String(n).padStart(2, '0');

    targets.forEach((el) => {
        const mode = el.dataset.countdownMode;
        const targetRaw = el.dataset.countdownTarget;
        if (!targetRaw) return;
        const isCompact = el.dataset.countdownCompact === '1';

        if (mode === 'datetime') {
            if (el.dataset.countdownDone === '1') return;
            const targetMs = Number(targetRaw);
            if (!Number.isFinite(targetMs)) return;
            const diffMs = targetMs - nowMs;

            if (isCompact) {
                if (diffMs <= 0) {
                    el.dataset.countdownDone = '1';
                    el.classList.add('is-finished');
                    if (el.textContent !== "Time's up!") el.textContent = "Time's up!";
                } else {
                    const totalSec = Math.floor(diffMs / 1000);
                    const days = Math.floor(totalSec / 86400);
                    const hrs = Math.floor((totalSec % 86400) / 3600);
                    const min = Math.floor((totalSec % 3600) / 60);
                    const sec = totalSec % 60;
                    const nextText = `${days}d ${pad(hrs)}h ${pad(min)}m ${pad(sec)}s`;
                    if (el.textContent !== nextText) el.textContent = nextText;
                }
                return;
            }

            if (diffMs <= 0) {
                el.dataset.countdownDone = '1';
                el.classList.add('is-finished');
                const body = el.querySelector('.orion-countdown-body');
                if (body) {
                    body.innerHTML = `<div class="orion-countdown-status">Time's up!</div>`;
                }
                return;
            }
            const totalSec = Math.floor(diffMs / 1000);
            const vals = {
                days: pad(Math.floor(totalSec / 86400)),
                hrs: pad(Math.floor((totalSec % 86400) / 3600)),
                min: pad(Math.floor((totalSec % 3600) / 60)),
                sec: pad(totalSec % 60)
            };
            Object.entries(vals).forEach(([unit, val]) => {
                const unitEl = el.querySelector(`.orion-countdown-val[data-unit="${unit}"]`);
                if (unitEl && unitEl.textContent !== val) {
                    unitEl.textContent = val;
                }
            });
            return;
        }

        if (mode === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(targetRaw)) {
            const [y, m, d] = targetRaw.split('-').map(Number);
            const diffDays = computeCountdownDateDiffDays(y, m, d, now);
            let nextText = 'Passed';
            let isToday = false;
            let isFinished = true;
            if (diffDays > 1) {
                nextText = `${diffDays} days left`;
                isFinished = false;
            } else if (diffDays === 1) {
                nextText = 'Tomorrow';
                isFinished = false;
            } else if (diffDays === 0) {
                nextText = 'Today!';
                isToday = true;
                isFinished = false;
            }
            el.classList.toggle('is-today', isToday);
            el.classList.toggle('is-finished', isFinished);
            if (isCompact) {
                if (el.textContent !== nextText) el.textContent = nextText;
            } else {
                const statusEl = el.querySelector('.orion-countdown-status');
                if (statusEl && statusEl.textContent !== nextText) {
                    statusEl.textContent = nextText;
                }
            }
        }
    });
}

function initGlobalCountdownTicker() {
    if (window._orionCountdownTickerId) return;
    window._orionCountdownTickerId = setInterval(updateAllCountdownCards, 1000);
}

// Helper to detect links and YouTube IDs
function linkifyAndEmbed(rawText) {
    if (!rawText) return { html: "", youtubeId: null, tiktokId: null, tiktokShort: false, instagramId: null, imageUrls: [], joinChatIds: [] };
    const safeRaw = typeof rawText === 'string' ? rawText : String(rawText);
    let text = sanitizeMojibakeEmoji(safeRaw);
    if (text && text.startsWith('data:image/')) {
        return { html: "", youtubeId: null, tiktokId: null, tiktokShort: false, instagramId: null, imageUrls: [text], joinChatIds: [] };
    }

    const parsedQuote = parseQuoteCommand(text);
    if (parsedQuote && !parsedQuote.invalidEmpty) {
        return {
            html: buildQuoteCardHtml(parsedQuote),
            youtubeId: null,
            tiktokId: null,
            tiktokShort: false,
            instagramId: null,
            imageUrls: [],
            joinChatIds: []
        };
    }

    const countdownCards = [];
    const countdownNonce = Math.random().toString(36).slice(2, 8);
    text = text.replace(COUNTDOWN_TOKEN_REGEX, (match, dateStr, timeStr, rawTitle) => {
        const parsed = parseCountdownToken(dateStr, timeStr, rawTitle);
        if (!parsed) return match;
        const idx = countdownCards.length;
        countdownCards.push(buildCountdownCardHtml(parsed));
        return `ORIONCDTOKEN${countdownNonce}N${idx}END`;
    });

    let escaped = escapeHTML(text);
    // More robust URL regex that avoids capturing trailing punctuation
    const urlRegex = /https?:\/\/(?:www\.)?[-a-zA-Z0-9@:%._\+~#=]{1,256}\.[a-zA-Z0-9()]{1,6}\b(?:[-a-zA-Z0-9()@:%_\+.~#?&//=]*)/g;
    // Improved YouTube regex to catch shorts, embed, and various watch formats
    const ytRegex = /(?:youtu\.be\/|youtube\.com\/(?:embed\/|v\/|shorts\/|watch\?v=|watch\?.+&v=))([\w-]{11})/i;
    const tiktokFullRegex = /tiktok\.com\/@[\w.-]+\/video\/(\d+)/i;
    const tiktokShortRegex = /(?:vm\.tiktok\.com\/?|vt\.tiktok\.com\/?|tiktok\.com\/t\/)([\w-]+)/i;
    const igRegex = /instagram\.com\/(?:p|reel)\/([a-zA-Z0-9_-]+)/i;
    const imgRegex = /\.(jpeg|jpg|gif|png|webp|svg|bmp)(?:\/[^?#.]*)?(?:\?.*)?$/i;

    let youtubeId = null;
    let tiktokId = null;
    let tiktokShort = false; // New flag for mobile links
    let instagramId = null;
    let imageUrls = [];
    let joinChatIds = [];

    let html = escaped.replace(urlRegex, (url) => {
        const inviteCode = window.extractOrionInviteCode(url);
        if (inviteCode) {
            if (!joinChatIds.includes(inviteCode)) joinChatIds.push(inviteCode);
            return ""; // Hide raw invite URL to show Group Invite Card instead
        }

        const ytMatch = url.match(ytRegex); 
        if (ytMatch) {
            if (!youtubeId) youtubeId = ytMatch[1];
            return `<a href="${url}" target="_blank" rel="noopener noreferrer" class="chat-link-inline" onclick="event.stopPropagation()">${url}</a>`;
        }

        const ttFullMatch = url.match(tiktokFullRegex);
        if (ttFullMatch) {
            if (!tiktokId) tiktokId = ttFullMatch[1];
            return `<a href="${url}" target="_blank" rel="noopener noreferrer" class="chat-link-inline" onclick="event.stopPropagation()">${url}</a>`;
        }

        const ttShortMatch = url.match(tiktokShortRegex);
        if (ttShortMatch) {
            tiktokShort = true;
            return `<a href="${url}" target="_blank" rel="noopener noreferrer" class="chat-link-inline" onclick="event.stopPropagation()">${url}</a>`;
        }

        const igMatch = url.match(igRegex);
        if (igMatch) {
            if (!instagramId) instagramId = igMatch[1];
            return `<a href="${url}" target="_blank" rel="noopener noreferrer" class="chat-link-inline" onclick="event.stopPropagation()">${url}</a>`;
        }

        const isDriveImage = /drive\.google\.com\/(?:file\/d\/|uc\?|open\?|thumbnail\?)|googleusercontent\.com/i.test(url);
        if (imgRegex.test(url) || isDriveImage) {
            imageUrls.push(url);
            return ""; // Hide the link text as requested
        }

        return `<a href="${url}" target="_blank" rel="noopener noreferrer" class="chat-link-inline" onclick="event.stopPropagation()">${url}</a>`;
    });

    // Client-Side Parser for [UPDATE_VERSION:x.x.x]
    html = html.replace(/\[UPDATE_VERSION:([0-9\.]+)\]/g, (match, version) => {
        return `<div class="channel-update-card"><span class="update-badge">v${version} Available</span><button type="button" class="channel-install-btn" onclick="window.triggerOtaUpdate('${version}')">⚡ Install Update & Reload</button></div>`;
    });

    if (countdownCards.length > 0) {
        const restoreRegex = new RegExp(`ORIONCDTOKEN${countdownNonce}N(\\d+)END`, 'g');
        html = html.replace(restoreRegex, (_, idxStr) => countdownCards[Number(idxStr)] || '');
    }

    return { html: html.trim(), youtubeId, tiktokId, tiktokShort, instagramId, imageUrls, joinChatIds };
}

window.compareMessages = function(a, b) {
    const tA = Number(a?.data?.timestamp || 0);
    const tB = Number(b?.data?.timestamp || 0);
    if (tA !== tB) return tA - tB;
    return String(a?.id || '').localeCompare(String(b?.id || ''));
};

window.insertMessageInOrder = function(container, newEl) {
    if (!container || !newEl) return;
    const newTs = Number(newEl.dataset.timestamp || 0);
    const newId = newEl.dataset.msgId || '';
    const existing = container.querySelectorAll('[data-msg-id]');

    // Fast path: newer than or equal to the last message -> append to bottom
    if (existing.length === 0) {
        container.appendChild(newEl);
        return;
    }
    const lastEl = existing[existing.length - 1];
    const lastTs = Number(lastEl.dataset.timestamp || 0);
    if (newTs > lastTs || (newTs === lastTs && newId >= (lastEl.dataset.msgId || ''))) {
        container.appendChild(newEl);
        return;
    }

    // Otherwise find the first message strictly newer than newEl and insert before it
    for (const el of existing) {
        const elTs = Number(el.dataset.timestamp || 0);
        const elId = el.dataset.msgId || '';
        if (elTs > newTs || (elTs === newTs && elId > newId)) {
            container.insertBefore(newEl, el);
            return;
        }
    }
    container.appendChild(newEl);
};

// Helper to insert messages into the DOM in chronological order
function insertMessageIntoDOM(messageElement, messageTimestamp) {
    const cont = document.getElementById('messages-container');
    if (!cont || !messageElement) return;
    if (messageTimestamp !== undefined && messageTimestamp !== null && !messageElement.dataset.timestamp) {
        messageElement.dataset.timestamp = String(Number(messageTimestamp) || 0);
    }
    window.insertMessageInOrder(cont, messageElement);
}

window.updateMessageGrouping = function(el) {
    if (!el || !el.dataset || !el.dataset.msgId) return;
    let prev = el.previousElementSibling;
    while (prev && (!prev.dataset || !prev.dataset.msgId)) {
        prev = prev.previousElementSibling;
    }

    const canGroup = Boolean(
        prev &&
        el.dataset.isSpecial !== '1' &&
        prev.dataset.isSpecial !== '1' &&
        el.dataset.hasReply !== '1' &&
        el.dataset.senderId &&
        el.dataset.senderId === prev.dataset.senderId &&
        Math.abs(Number(el.dataset.timestamp) - Number(prev.dataset.timestamp)) <= 5 * 60 * 1000 &&
        new Date(Number(el.dataset.timestamp)).toDateString() === new Date(Number(prev.dataset.timestamp)).toDateString()
    );

    el.classList.toggle('msg-grouped', canGroup);
};

window.getDateKey = function(ts) {
    const d = new Date(Number(ts || Date.now()));
    return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};

window.formatDateDividerLabel = function(ts) {
    const d = new Date(Number(ts || Date.now()));
    const today = new Date();
    const yesterday = new Date();
    yesterday.setDate(today.getDate() - 1);

    if (d.toDateString() === today.toDateString()) return 'Today';
    if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

window.syncDateDividers = function(container) {
    if (!container) return;
    container.querySelectorAll('.chat-date-divider').forEach(el => el.remove());
    let lastDayKey = null;
    const msgEls = container.querySelectorAll('[data-msg-id]');
    msgEls.forEach(msgEl => {
        const ts = Number(msgEl.dataset.timestamp || 0);
        if (!ts) return;
        const dayKey = window.getDateKey(ts);
        if (dayKey !== lastDayKey) {
            const divider = document.createElement('div');
            divider.className = 'chat-date-divider';
            divider.dataset.dateKey = dayKey;
            divider.textContent = window.formatDateDividerLabel(ts);
            container.insertBefore(divider, msgEl);
            lastDayKey = dayKey;
        }
    });
};

function renderChatSkeleton(container) {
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

function clearChatSkeleton(container) {
    if (window._skeletonTimer) {
        clearTimeout(window._skeletonTimer);
        window._skeletonTimer = null;
    }
    if (!container) return;
    container.querySelectorAll('.chat-skeleton-wrap').forEach(el => el.remove());
}

function showChatEmptyState(container) {
    if (!container) return;
    if (container.querySelector('.chat-empty-state')) return;
    const empty = document.createElement('div');
    empty.className = 'chat-empty-state';
    empty.textContent = 'No messages yet — start the conversation!';
    container.appendChild(empty);
}

function clearChatEmptyState(container) {
    if (!container) return;
    container.querySelectorAll('.chat-empty-state').forEach(el => el.remove());
}

window.isUserNearBottom = () => {
    const feed = document.getElementById('messages-container');
    if (!feed) return true;
    return (feed.scrollHeight - feed.scrollTop - feed.clientHeight) < 120;
};

function updateJumpToBottomButton(forceHide = false) {
    const btn = document.getElementById('jump-to-bottom-btn');
    const feed = document.getElementById('messages-container');
    if (!btn || !feed || forceHide || !currentChatId) {
        if (btn) btn.style.display = 'none';
        return;
    }
    const distFromBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight;
    if (distFromBottom < 120) {
        unreadBelowCount = 0;
        btn.style.display = 'none';
        return;
    }
    if (distFromBottom > 280 || unreadBelowCount > 0) {
        btn.textContent = unreadBelowCount > 0
            ? `↓ ${unreadBelowCount} new message${unreadBelowCount === 1 ? '' : 's'}`
            : '↓ Jump to latest';
        btn.style.display = 'inline-flex';
        if (typeof window.positionReplyPreview === 'function') window.positionReplyPreview();
    } else {
        btn.style.display = 'none';
    }
}

const jumpToBottomBtnEl = document.getElementById('jump-to-bottom-btn');
if (jumpToBottomBtnEl) {
    jumpToBottomBtnEl.onclick = () => {
        const feed = document.getElementById('messages-container');
        if (feed) {
            feed.scrollTo({ top: feed.scrollHeight, behavior: 'smooth' });
        }
        unreadBelowCount = 0;
        userPinnedToBottom = true;
        jumpToBottomBtnEl.style.display = 'none';
        if (typeof resetPinnedCycleToLatest === 'function') resetPinnedCycleToLatest();
    };
}

// --- Message Action Functions ---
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
    const baseBottom = bottomOffset > 50 ? bottomOffset : 78;
    const previewStackHeight = activePreviewHeight > 0 ? activePreviewHeight + (isBeta ? 16 : 8) : 0;
    let typingStackHeight = 0;

    if (typingEl) {
        typingEl.style.left = isBeta ? '20px' : '16px';
        typingEl.style.right = `${rightOffset}px`;
        typingEl.style.bottom = `${baseBottom + previewStackHeight}px`;
        if (window.getComputedStyle(typingEl).display !== 'none') {
            typingStackHeight = Math.ceil(typingEl.getBoundingClientRect().height) + 8;
        }
    }

    if (jumpBtn) {
        jumpBtn.style.left = leftEdge;
        jumpBtn.style.right = `${rightOffset}px`;
        const jumpBottom = (previewStackHeight || typingStackHeight)
            ? baseBottom + previewStackHeight + typingStackHeight
            : Math.max(78, bottomOffset + (isBeta ? 12 : -6));
        jumpBtn.style.bottom = `${jumpBottom}px`;
    }
};

window.addEventListener('resize', window.positionReplyPreview);

async function editMessage(messageId, currentText) {
    if (!currentChatId) return;

    exitReplyMode(); // Can't edit and reply at once
    currentEditingMessage = messageId;
    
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

async function replyToMessage(messageId, text, senderName) {
    if (!currentChatId) return;

    exitEditMode(); // Can't edit and reply at once
    currentReplyMessage = { id: messageId, text, name: senderName };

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
        if (feed && (feed.scrollHeight - feed.scrollTop - feed.clientHeight <= 140 || userPinnedToBottom)) {
            requestAnimationFrame(() => {
                feed.scrollTop = feed.scrollHeight;
                if (typeof window.positionReplyPreview === 'function') window.positionReplyPreview();
            });
        }
    }
}

document.getElementById('cancel-edit-btn').onclick = exitEditMode;
document.getElementById('cancel-reply-btn').onclick = exitReplyMode;

function exitEditMode() {
    currentEditingMessage = null;
    document.getElementById('edit-preview-bar').style.display = 'none';
    if (typeof window.positionReplyPreview === 'function') window.positionReplyPreview();
}

function exitReplyMode() {
    currentReplyMessage = null;
    document.getElementById('reply-preview-bar').style.display = 'none';
    if (typeof window.positionReplyPreview === 'function') window.positionReplyPreview();
}

async function deleteMessage(messageId) {
    if (!currentChatId) return;

    const confirmed = await showConfirm("Delete Message", "Are you sure you want to delete this message?");
    if (confirmed) {
        try {
            const msgBasePath = getChatMessagesBasePath(currentChatId);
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

// --- Smart Relative Date & Timestamp Formatting ---
function formatSmartTimestamp(timestamp) {
    if (!timestamp) return '';
    const date = new Date(timestamp);
    if (isNaN(date.getTime())) return '';

    const now = new Date();

    const isToday = (
        date.getDate() === now.getDate() &&
        date.getMonth() === now.getMonth() &&
        date.getFullYear() === now.getFullYear()
    );

    const timeStr = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

    if (isToday) {
        return timeStr;
    }

    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    const isYesterday = (
        date.getDate() === yesterday.getDate() &&
        date.getMonth() === yesterday.getMonth() &&
        date.getFullYear() === yesterday.getFullYear()
    );

    if (isYesterday) {
        return `Yesterday, ${timeStr}`;
    }

    const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const month = monthNames[date.getMonth()];
    const day = date.getDate();

    if (date.getFullYear() === now.getFullYear()) {
        return `${month} ${day}, ${timeStr}`;
    } else {
        return `${month} ${day}, ${date.getFullYear()}, ${timeStr}`;
    }
}
window.formatSmartTimestamp = formatSmartTimestamp;

// --- Orion Updates Global Broadcast Channel Subscription ---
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

const BUG_REPORTS_CHANNEL_ID = 'channel_bug_reports';
const BUG_REPORT_COOLDOWN_MS = 60000;
const BUG_REPORT_MAX_CHARS = 1500;
const lastBugReportSentAtByUid = new Map();

function isSystemChannelId(chatId) {
    return chatId === 'channel_orion_updates' || chatId === BUG_REPORTS_CHANNEL_ID;
}
window.isSystemChannelId = isSystemChannelId;

const activeBugReportPreviewListeners = new Map();

function getChatMessagesBasePath(chatId, uid = auth.currentUser?.uid) {
    if (!chatId) return null;
    if (chatId === BUG_REPORTS_CHANNEL_ID) {
        return uid ? `bugReports/${uid}` : null;
    }
    return `messages/${chatId}`;
}
window.getChatMessagesBasePath = getChatMessagesBasePath;

function getBugReportPlatformLabel() {
    if (window.Capacitor?.isNativePlatform?.()) {
        return window.Capacitor.getPlatform?.() || 'mobile';
    }
    return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ? 'mobile-web' : 'web';
}

function getRemainingBugReportCooldownSeconds(uid) {
    if (!uid) return 0;
    let lastAt = lastBugReportSentAtByUid.get(uid) || 0;
    try {
        const stored = Number(localStorage.getItem(`orion_last_bug_report_${uid}`) || 0);
        if (Number.isFinite(stored) && stored > lastAt) lastAt = stored;
    } catch (_) {}
    const elapsed = Date.now() - lastAt;
    if (elapsed >= BUG_REPORT_COOLDOWN_MS) return 0;
    return Math.ceil((BUG_REPORT_COOLDOWN_MS - elapsed) / 1000);
}

function markBugReportSentNow(uid) {
    if (!uid) return;
    const now = Date.now();
    lastBugReportSentAtByUid.set(uid, now);
    try {
        localStorage.setItem(`orion_last_bug_report_${uid}`, String(now));
    } catch (_) {}
}

function dispatchBugReportToAppsScript({ username, message }) {
    const cleanMessage = String(message || '').trim().slice(0, BUG_REPORT_MAX_CHARS);
    if (!cleanMessage) return;
    fetch(APPS_SCRIPT_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
            action: 'logBugReport',
            username: username || 'User',
            appVersion: CURRENT_APP_VERSION,
            platform: getBugReportPlatformLabel(),
            message: cleanMessage
        })
    }).catch(err => console.warn('[BugReports] Background Apps Script log failed:', err));
}

async function ensureBugReportsChannel(myUid) {
    if (!myUid) return;
    const channelId = BUG_REPORTS_CHANNEL_ID;
    const subtitle = "Private bug reports — only you and The Admin can see your messages here.";
    const genericPreview = "🔒 Private bug reports — only you and The Admin can see your messages here.";
    try {
        const chatRef = ref(db, `chats/${channelId}`);
        const chatSnap = await get(chatRef);
        if (!chatSnap.exists()) {
            await set(chatRef, {
                id: channelId,
                name: "Bug Reports",
                title: "Bug Reports",
                type: "channel",
                isGroup: true,
                isChannel: true,
                isSystem: true,
                readOnly: false,
                creatorId: "system",
                description: subtitle,
                last_message: genericPreview,
                timestamp: serverTimestamp()
            }).catch(() => {});
        } else {
            const existing = chatSnap.val() || {};
            if (existing.description !== subtitle || existing.title !== "Bug Reports" || existing.last_message !== genericPreview) {
                await update(chatRef, {
                    title: "Bug Reports",
                    name: "Bug Reports",
                    description: subtitle,
                    last_message: genericPreview,
                    readOnly: false
                }).catch(() => {});
            }
        }
        await set(ref(db, `user_chats/${myUid}/${channelId}`), true).catch(() => {});

        const userBugBasePath = getChatMessagesBasePath(channelId, myUid);
        const msgQuery = query(ref(db, userBugBasePath), limitToLast(1));
        const msgSnap = await get(msgQuery);
        if (!msgSnap.exists() || msgSnap.size === 0) {
            const welcomeKey = push(ref(db, userBugBasePath)).key;
            await set(ref(db, `${userBugBasePath}/${welcomeKey}`), {
                sender_id: "system",
                sender_name: "Orion System",
                text: `🐞 Welcome to #bug-reports! ${subtitle}`,
                timestamp: typeof window.getServerTime === 'function' ? window.getServerTime() : Date.now(),
                createdAt: Date.now()
            }).catch(() => {});
        }
    } catch (err) {
        console.warn("[Bug Reports] Error subscribing to channel:", err);
    }
}
window.ensureBugReportsChannel = ensureBugReportsChannel;

// --- Message Pinning with Role-Based Access ---
function canCurrentUserPin(chatData = currentChatData) {
    const myUid = auth.currentUser?.uid;
    if (!myUid || !currentChatId) return false;
    const isGroup = !!(chatData?.isGroup || chatData?.isChannel || chatData?.type === 'channel' || chatData?.isSystem);
    if (!isGroup) return true;
    if (window.isGlobalModOrAdmin()) return true;
    if (myUid === (chatData?.creatorId || currentChatCreatorId)) return true;
    const myRole = currentChatMemberData?.[myUid]?.role || chatData?.members?.[myUid]?.role || 'member';
    return myRole === 'admin' || myRole === 'mod' || myRole === 'moderator';
}

let activePinnedList = [];
let currentPinnedCycleIndex = -1;
let activePinnedSignature = '';
let activePinnedBannerFetchToken = 0;
let pinnedJumpHighlightTimer = null;
let isJumpingToPinned = false;
let pinnedJumpSettleTimer = null;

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
        const memberRecord = currentChatMemberData?.[senderUid];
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

async function pinMessage(msgId) {
    if (!currentChatId || !currentChatData || !msgId) return;
    if (!canCurrentUserPin()) {
        showNotification("Only admins or moderators can pin messages in groups.", "error");
        return;
    }
    let pins = Array.isArray(currentChatData.pinnedMessages) ? [...currentChatData.pinnedMessages] : [];
    if (currentChatData.pinnedMessageId && pins.length === 0) {
        pins = [currentChatData.pinnedMessageId]; // Legacy migration
    }

    const maxPins = currentChatData.isGroup ? 5 : 3;
    if (pins.includes(msgId)) return showNotification("Message is already pinned", "info");

    if (pins.length >= maxPins) {
        pins.shift(); // Remove oldest to make room
    }
    pins.push(msgId);

    try {
        await update(ref(db, `chats/${currentChatId}`), { pinnedMessages: pins, pinnedMessageId: null });
        showNotification(`Message pinned (${pins.length}/${maxPins})`, "success");
    } catch (err) {
        console.error("Failed to pin message:", err);
        showNotification("Failed to pin message", "error");
    }
}
window.pinMessage = pinMessage;

async function unpinMessage(msgId) {
    if (!currentChatId || !currentChatData || !msgId) return;
    if (!canCurrentUserPin()) {
        showNotification("Only admins or moderators can unpin messages in groups.", "error");
        return;
    }
    let pins = Array.isArray(currentChatData.pinnedMessages) ? [...currentChatData.pinnedMessages] : [];
    if (currentChatData.pinnedMessageId && pins.length === 0) {
        pins = [currentChatData.pinnedMessageId]; // Legacy migration
    }
    pins = pins.filter(id => id !== msgId);

    try {
        await update(ref(db, `chats/${currentChatId}`), { pinnedMessages: pins, pinnedMessageId: null });
        showNotification("Message unpinned", "info");

        // Post-unpin deletion check (if older than 5 days)
        const unpinBasePath = getChatMessagesBasePath(currentChatId);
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
    if (!chatMessagesContainer || !currentChatId || !pinMsgId) return;

    const findPinElement = () => (
        chatMessagesContainer.querySelector(`[data-msg-id="${pinMsgId}"]`) ||
        chatMessagesContainer.querySelector(`[data-message-id="${pinMsgId}"]`) ||
        document.getElementById(`msg-${pinMsgId}`)
    );

    const applyJumpHighlight = (el) => {
        if (!el) return;
        isJumpingToPinned = true;
        if (pinnedJumpSettleTimer) clearTimeout(pinnedJumpSettleTimer);
        pinnedJumpSettleTimer = setTimeout(() => {
            isJumpingToPinned = false;
        }, 700);
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.classList.remove('pinned-jump-highlight', 'msg-jump-highlight');
        void el.offsetWidth;
        el.classList.add('pinned-jump-highlight');
        if (pinnedJumpHighlightTimer) clearTimeout(pinnedJumpHighlightTimer);
        pinnedJumpHighlightTimer = setTimeout(() => {
            el.classList.remove('pinned-jump-highlight');
        }, 1450);
    };

    const pinnedEntry = activePinnedList.find(p => p.msgId === pinMsgId);
    let targetEl = findPinElement();
    if (targetEl) {
        applyJumpHighlight(targetEl);
        return;
    }

    if (pinnedEntry?.deletedOrMissing) {
        showNotification("Original pinned message is no longer in chat", "info");
        return;
    }

    const expectedChatId = currentChatId;
    const expectedBasePath = getChatMessagesBasePath(expectedChatId);
    if (!expectedBasePath) return;
    try {
        const snap = await get(ref(db, `${expectedBasePath}/${pinMsgId}`));
        if (currentChatId !== expectedChatId) return;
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
            if (currentChatId !== expectedChatId) return;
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
            showNotification("Original pinned message is no longer in chat", "info");
        }
    } catch (err) {
        console.warn('[Pins] Failed to jump to pinned message:', err);
        showNotification("Original pinned message is no longer in chat", "info");
    }
}
window.jumpToPinnedMessage = jumpToPinnedMessage;

function renderActivePinnedBannerItem() {
    const banner = document.getElementById('pinned-message-banner');
    const pinsContainer = document.getElementById('pinned-messages-container');
    if (!banner || !pinsContainer) return;

    if (!Array.isArray(activePinnedList) || activePinnedList.length === 0 || !currentChatId) {
        banner.style.display = 'none';
        pinsContainer.innerHTML = '';
        return;
    }

    const displayIndex = (currentPinnedCycleIndex >= 0 && currentPinnedCycleIndex < activePinnedList.length)
        ? currentPinnedCycleIndex
        : 0;
    const activePin = activePinnedList[displayIndex];
    if (!activePin) {
        banner.style.display = 'none';
        pinsContainer.innerHTML = '';
        return;
    }

    const hasPerms = canCurrentUserPin(currentChatData);
    const totalPins = activePinnedList.length;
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

function resetPinnedCycleToLatest() {
    if (!Array.isArray(activePinnedList) || activePinnedList.length === 0) {
        currentPinnedCycleIndex = -1;
        return;
    }
    if (currentPinnedCycleIndex !== -1) {
        currentPinnedCycleIndex = -1;
        renderActivePinnedBannerItem();
    }
}

function handlePinnedBannerCycleClick(e) {
    if (e && e.target && e.target.closest && e.target.closest('.unpin-dynamic-btn')) return;
    if (!Array.isArray(activePinnedList) || activePinnedList.length === 0) return;

    const chatMessages = document.getElementById('messages-container') || document.getElementById('chat-messages');
    const latestPin = activePinnedList[0];
    const latestEl = (chatMessages && latestPin?.msgId)
        ? (chatMessages.querySelector(`[data-msg-id="${latestPin.msgId}"]`) || chatMessages.querySelector(`[data-message-id="${latestPin.msgId}"]`) || document.getElementById(`msg-${latestPin.msgId}`))
        : null;
    const distFromBottom = chatMessages
        ? (chatMessages.scrollHeight - chatMessages.scrollTop - chatMessages.clientHeight)
        : 0;
    const isScrollable = Boolean(chatMessages && chatMessages.scrollHeight > chatMessages.clientHeight + 20);
    const isAtBottom = Boolean(chatMessages && isScrollable && distFromBottom <= 60);

    if (isAtBottom && !isElementVisibleInContainer(latestEl, chatMessages)) {
        currentPinnedCycleIndex = 0;
    } else {
        currentPinnedCycleIndex = (currentPinnedCycleIndex + 1) % activePinnedList.length;
    }

    isJumpingToPinned = true;
    if (pinnedJumpSettleTimer) clearTimeout(pinnedJumpSettleTimer);
    pinnedJumpSettleTimer = setTimeout(() => {
        isJumpingToPinned = false;
    }, 700);

    const targetPin = activePinnedList[currentPinnedCycleIndex];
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

function updatePinnedMessageBanner(chatData, expectedChatId = currentChatId) {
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
        activePinnedList = [];
        currentPinnedCycleIndex = -1;
        activePinnedSignature = '';
        activePinnedBannerFetchToken++;
        banner.style.display = 'none';
        pinsContainer.innerHTML = '';
        return;
    }

    const nextSignature = `${expectedChatId}:${pins.join(',')}`;
    if (nextSignature === activePinnedSignature && activePinnedList.length > 0) {
        renderActivePinnedBannerItem();
        return;
    }

    activePinnedSignature = nextSignature;
    currentPinnedCycleIndex = -1;
    const fetchToken = ++activePinnedBannerFetchToken;

    activePinnedList = pins.map((msgId, idx) => {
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

    sortActivePinnedListNewestFirst(activePinnedList);
    renderActivePinnedBannerItem();

    const hydrateSenderFromUsers = (pinItem, senderUid) => {
        if (!senderUid || senderUid === 'system' || pinItem.senderName) return;
        get(ref(db, `users/${senderUid}`)).then((uSnap) => {
            if (fetchToken !== activePinnedBannerFetchToken || currentChatId !== expectedChatId) return;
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

    activePinnedList.forEach((pinItem) => {
        if (pinItem.msgData) {
            const sUid = pinItem.msgData.sender_id || pinItem.msgData.senderId || pinItem.msgData.sender || pinItem.msgData.uid || '';
            if (!pinItem.senderName && sUid) hydrateSenderFromUsers(pinItem, sUid);
            return;
        }

        const pinBasePath = getChatMessagesBasePath(expectedChatId);
        if (!pinBasePath) return;
        get(ref(db, `${pinBasePath}/${pinItem.msgId}`)).then((snap) => {
            if (fetchToken !== activePinnedBannerFetchToken || currentChatId !== expectedChatId) return;
            const activeMsgId = currentPinnedCycleIndex >= 0 ? activePinnedList[currentPinnedCycleIndex]?.msgId : null;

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

            sortActivePinnedListNewestFirst(activePinnedList);
            if (activeMsgId) {
                const nextIdx = activePinnedList.findIndex(p => p.msgId === activeMsgId);
                if (nextIdx !== -1) currentPinnedCycleIndex = nextIdx;
            }
            renderActivePinnedBannerItem();
        }).catch(() => {
            if (fetchToken !== activePinnedBannerFetchToken || currentChatId !== expectedChatId) return;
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
};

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

function attachTouchQuickActionsToggle(bubble, wrap) {
    if (!bubble || !wrap) return;
    bubble.addEventListener('click', (e) => {
        if (!window.matchMedia || !window.matchMedia('(hover: none), (pointer: coarse)').matches) return;
        if (suppressSwipeClick) return;
        if (e.target.closest('a, button, input, select, textarea, .chat-embedded-image, .image-embed-wrapper, .reply-quote, .reaction-tag, .reaction-pill, .msg-quick-actions, .poll-option')) return;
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

// --- HORIZONTAL SWIPE-TO-REPLY GESTURE ---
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
    if (e.target.closest('button, a, input, select, textarea, .msg-quick-actions, .image-embed-wrapper, .chat-embedded-image')) return;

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
                const { messageId, text, senderName } = activeSwipeMessage._replyData;
                replyToMessage(messageId, text, senderName);
            } else {
                const wrap = activeSwipeMessage.closest('.msg-wrapper');
                const msgId = activeSwipeMessage.dataset.messageId || wrap?.id?.replace(/^msg-/, '');
                const sName = activeSwipeMessage.dataset.senderName || wrap?.querySelector('.msg-author')?.innerText || 'User';
                const txt = activeSwipeMessage.dataset.text || activeSwipeMessage.querySelector('.msg-content')?.innerText || '';
                if (msgId) {
                    replyToMessage(msgId, txt, sName);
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

// Prevent accidental clicks / menu triggers after a swipe gesture
window.addEventListener('click', (e) => {
    if (suppressSwipeClick) {
        e.stopPropagation();
        e.preventDefault();
    }
}, true);

// Reusable function to apply mute
async function applyMute(chatId, targetUid, durationMinutes, reason, currentMemberData) {
    // Check if target user is a global admin or group admin
    const [userSnap, chatSnap] = await Promise.all([
        get(ref(db, `users/${targetUid}`)),
        chatId ? get(ref(db, `chats/${chatId}`)).catch(() => null) : Promise.resolve(null)
    ]);
    const userData = userSnap.val() || {};
    if (userData.role === 'admin' || userData.isAdmin === true || String(userData.isAdmin).toLowerCase() === "true") {
        console.log(`[applyMute] User ${targetUid} is a global admin and immune to muting.`);
        return false;
    }

    const chatData = chatSnap?.val() || (chatId === currentChatId ? currentChatData : null);
    const groupId = chatData?.groupId || chatId;
    let groupData = (groupId && groupId === (currentChatData?.groupId || currentChatId)) ? window.currentActiveGroupData : null;
    if (groupId && !groupData) {
        try {
            const gSnap = await get(ref(db, `groups/${groupId}`));
            groupData = gSnap.val() || null;
        } catch (_) {}
    }
    if (window.isGroupAdmin(groupData, targetUid, { chatData, memberData: currentMemberData || currentChatMemberData })) {
        console.log(`[applyMute] User ${targetUid} is a group admin and immune to muting.`);
        if (typeof showNotification === 'function') {
            showNotification("Group admins cannot be muted.", "error");
        }
        return false;
    }

    const mutedUntil = Date.now() + (durationMinutes * 60 * 1000);
    
    const updates = {};
    updates[`/members/${chatId}/${targetUid}`] = {
        role: currentMemberData?.[targetUid]?.role || 'member', // Preserve existing role
        mutedUntil,
        muteReason: reason
    };

    const userName = getDisplayName(userData);

    // Post System Message
    const readableTime = durationMinutes >= 1440 ? Math.floor(durationMinutes/1440) + "d" : durationMinutes >= 60 ? Math.floor(durationMinutes/60) + "h" : durationMinutes + "m";
    const sysMsgKey = push(ref(db, `messages/${chatId}`)).key;
    const sysText = `${userName} has been muted for ${readableTime}. Reason: ${reason}`;
    
    updates[`/messages/${chatId}/${sysMsgKey}`] = {
        sender_id: "system",
        sender_name: "System",
        text: sysText,
        createdAt: serverTimestamp(),
        timestamp: typeof window.getServerTime === 'function' ? window.getServerTime() : Date.now()
    };
    updates[`/chats/${chatId}/last_message`] = sysText;
    updates[`/chats/${chatId}/timestamp`] = serverTimestamp();

    try {
        await update(ref(db), updates);
        // The checkMuteStatus will automatically update the input field for the muted user
        return true; // Indicate success
    } catch (error) {
        console.error("Error applying mute:", error);
        showNotification("Failed to apply mute.", "error");
        return false; // Indicate failure
    }
}

// --- Telegram-Style Sticker Collections System (up to 30 stickers per pack) ---
window.stickerPackPreviewCache = window.stickerPackPreviewCache || new Map();
let activeStickerUploadProgress = null; // { packId, current, total }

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
        const colModal = document.getElementById('sticker-collections-modal');
        if (colModal && (colModal.classList.contains('modal-visible') || colModal.style.display === 'flex')) {
            window.renderStickerCollectionsUI(document.getElementById('modal-sticker-collections-root'));
        }
    }
    if (activePickerTab === 'stickers' && document.getElementById('emoji-picker')?.style.display !== 'none') {
        renderPickerStickers();
    }
    const pickerModal = document.getElementById('sticker-picker-modal');
    if (pickerModal && (pickerModal.classList.contains('modal-visible') || pickerModal.style.display === 'flex')) {
        renderStickerPicker();
    }
    if (currentPackPreviewId) {
        const previewModal = document.getElementById('sticker-pack-preview-modal');
        if (previewModal && (previewModal.classList.contains('modal-visible') || previewModal.style.display === 'flex')) {
            updatePackPreviewCollectionButton(window.myStickerPackIds.has(currentPackPreviewId));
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
    if (existingCount >= STICKERS_PER_PACK_LIMIT) {
        showNotification(`Collection is full (${STICKERS_PER_PACK_LIMIT}/${STICKERS_PER_PACK_LIMIT} stickers max).`, "error");
        return;
    }

    const existingOrders = existingList
        .map(s => s.order)
        .filter(o => o !== null && o !== undefined && Number.isFinite(o));
    let nextOrder = existingOrders.length > 0 ? Math.max(...existingOrders) + 1 : null;

    const remaining = STICKERS_PER_PACK_LIMIT - existingCount;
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

let communityStickerSortMode = 'popular'; // 'popular' | 'recent'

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

    currentPackPreviewId = null;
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
        currentPackPreviewId = pack.id;
        const stickers = getPackStickersList(pack);
        titleElem.innerText = pack.name;
        authorElem.innerText = `By ${pack.creatorName || 'User'}`;
        if (statsElem) {
            statsElem.innerHTML = `
                <span class="sticker-stat-pill">${stickers.length} / ${STICKERS_PER_PACK_LIMIT} stickers</span>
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
                        if (currentChatId && !isSystemChannelId(currentChatId)) {
                            currentStickerPickerMessageId = s.id;
                            currentStickerPickerPackId = pack.id;
                            currentStickerPickerUrl = s.url;
                            closeAnimatedModal(modal);
                            currentPackPreviewId = null;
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
                currentPackPreviewId = null;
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
    if (!toggleBtn || !currentPackPreviewId) return;

    toggleBtn.style.display = '';
    if (isInCollection) {
        toggleBtn.innerText = 'Remove from Library';
        toggleBtn.className = 'glass-btn-secondary';
        toggleBtn.style.color = '#f87171';
        toggleBtn.onclick = () => removePackFromCollection(currentPackPreviewId);
    } else {
        toggleBtn.innerText = '+ Add Collection to Library';
        toggleBtn.className = 'glass-btn-primary sticker-accent-btn';
        toggleBtn.style.color = '';
        toggleBtn.onclick = () => addPackToCollection(currentPackPreviewId);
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

// Global click listener to close open touch quick-action pills when tapping outside
document.addEventListener('click', (e) => {
    const openWrap = document.querySelector('.msg-wrapper.msg-actions-open');
    if (openWrap && !openWrap.contains(e.target)) {
        window.closeTouchMessageActions();
    }
});

async function toggleReaction(messageId, emoji) {
    if (!currentChatId || !auth.currentUser || !emoji) return;
    const myUid = auth.currentUser.uid;
    const safeKey = String(emoji).replace(/[.#$\[\]/]/g, '_');
    const msgBasePath = getChatMessagesBasePath(currentChatId, myUid);
    if (!msgBasePath) return;
    const reactionRef = ref(db, `${msgBasePath}/${messageId}/reactions/${safeKey}/${myUid}`);
    
    try {
        const snap = await get(reactionRef);
        if (snap.exists()) {
            await remove(reactionRef);
        } else {
            await set(reactionRef, true);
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

/* ---------------- MESSAGING / NOTIFICATIONS ---------------- */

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
            notifyIncomingMessage({
                chatId: notification?.data?.chatId,
                title: notification.title || 'New Message',
                body: notification.body || ''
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

/* ---------------- SELF-HOSTED OVER-THE-AIR (OTA) UPDATES ---------------- */

const CURRENT_APP_VERSION = '2.0.24';
const CURRENT_VERSION = CURRENT_APP_VERSION;
const VERSION_JSON_BASE_URL = 'https://raw.githubusercontent.com/1409yak/orion-web/main/version.json';

function buildUncachedManifestUrl() {
    const base = (typeof window.ORION_UPDATE_URL === 'string' && window.ORION_UPDATE_URL.trim())
        ? window.ORION_UPDATE_URL.trim().split('?')[0]
        : VERSION_JSON_BASE_URL;
    return `${base}?t=${Date.now()}&r=${Math.random().toString(36).slice(2, 7)}`;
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
    let activeVer = typeof CURRENT_APP_VERSION !== 'undefined' ? CURRENT_APP_VERSION : '2.0.24';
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
const UPDATE_MANIFEST_URL = VERSION_JSON_BASE_URL;
const UPDATE_CHECK_URL = UPDATE_MANIFEST_URL;
let activeOtaManifest = null;
let isDownloadingUpdate = false;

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

// Call notifyAppReady immediately so current bundle is marked valid and rollback is avoided
async function initCapacitorUpdater() {
    try {
        if (window.Capacitor?.isPluginAvailable('CapacitorUpdater')) {
            await window.Capacitor.Plugins.CapacitorUpdater.notifyAppReady();
            console.log('[OTA] notifyAppReady() called successfully.');
            if (typeof window.pruneInactiveOtaBundles === 'function' && !window._didAutoPruneOtaOnBoot) {
                window._didAutoPruneOtaOnBoot = true;
                window.pruneInactiveOtaBundles().catch(() => {});
            }
            return;
        }
        const updater = await getCapacitorUpdater();
        if (updater && typeof updater.notifyAppReady === 'function') {
            await updater.notifyAppReady();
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

function formatStorageBytes(bytes) {
    const num = Math.max(0, Number(bytes) || 0);
    if (num === 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB'];
    const idx = Math.min(units.length - 1, Math.floor(Math.log(num) / Math.log(1024)));
    const val = num / Math.pow(1024, idx);
    return `${idx === 0 ? Math.round(val) : val.toFixed(val >= 100 ? 0 : 1)} ${units[idx]}`;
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
                if (cid !== currentChatId) {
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
    activeOtaManifest = manifest;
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
    if (isDownloadingUpdate) return;
    if (activeOtaManifest?.version) {
        try {
            localStorage.setItem('orion_ota_dismissed_version', String(activeOtaManifest.version).replace(/^v+/i, '').trim());
        } catch (_) {}
    }
    const banner = document.getElementById('ota-update-banner');
    if (!banner) return;
    banner.classList.remove('active');
    banner.classList.add('hidden');
}

async function applyUpdateAndReload() {
    if (isDownloadingUpdate || !activeOtaManifest) return;
    isDownloadingUpdate = true;
    const targetVer = activeOtaManifest.version || CURRENT_APP_VERSION;
    const bundleUrl = activeOtaManifest.url || `https://orion-fcm-worker.gaim.workers.dev/download-ota/v${targetVer}/bundle.zip`;
    const checksum = activeOtaManifest.checksum || '25cb5c41e94305a32b7d743ac33df4eb05fe0c595b6a49abc00b26cd99f63cd0';
    try {
        await downloadAndApplyUpdate(targetVer, bundleUrl, checksum);
    } finally {
        isDownloadingUpdate = false;
    }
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

        activeOtaManifest = manifest;
        window.latestVersionData = manifest;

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

// Backward compatibility & global access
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

let isInstallingFromChannel = false;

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

        bundleUrl = downloadUrl;
        const manifestChecksum = checksum || (activeOtaManifest && activeOtaManifest.checksum);

        const downloadOptions = {
            url: bundleUrl,
            version: String(targetVersion),
            checksum: manifestChecksum || '25cb5c41e94305a32b7d743ac33df4eb05fe0c595b6a49abc00b26cd99f63cd0'
        };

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
        console.error("Full update failure details:", err);
        btns.forEach(btn => {
            btn.disabled = false;
            btn.textContent = "Failed (Tap to retry)";
        });
        alert("Download failed: " + (err.message || JSON.stringify(err)));
    }
}
window.downloadAndApplyUpdate = downloadAndApplyUpdate;

window.triggerOtaUpdate = async function(targetVersion = CURRENT_APP_VERSION, directUrl = null, directChecksum = null) {
    if (isInstallingFromChannel) return;
    isInstallingFromChannel = true;

    try {
        let bundleUrl = directUrl || `https://orion-fcm-worker.gaim.workers.dev/download-ota/v${targetVersion}/bundle.zip`;
        let manifestChecksum = directChecksum || (activeOtaManifest ? activeOtaManifest.checksum : null);

        if (!directUrl || !manifestChecksum) {
            try {
                const manifest = await fetchFreshVersionManifest();
                activeOtaManifest = manifest;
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
        isInstallingFromChannel = false;
    }
};

async function installUpdateFromChannel(version, bundleUrl, buttonElem) {
    const targetUrl = bundleUrl || `https://orion-fcm-worker.gaim.workers.dev/download-ota/v${version}/bundle.zip`;
    const checksum = (buttonElem && buttonElem.dataset && buttonElem.dataset.checksum) || (activeOtaManifest && activeOtaManifest.checksum) || null;
    return window.triggerOtaUpdate(version, targetUrl, checksum);
}
window.installUpdateFromChannel = installUpdateFromChannel;

// Delegated click handler for channel install buttons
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

// Run notifyAppReady immediately on startup
if (window.Capacitor?.isPluginAvailable('CapacitorUpdater')) {
    window.Capacitor.Plugins.CapacitorUpdater.notifyAppReady();
}
initCapacitorUpdater();

// Automatic update check once on startup after 2-second delay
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

/* ---------------- FCM CLOUDFLARE WORKER DISPATCHER ---------------- */

const CLOUDFLARE_FCM_WORKER_URL = 'https://orion-fcm-worker.gaim.workers.dev';

async function sendPushNotification(recipientFcmToken, senderName, messageText, extraData = {}) {
    if (!recipientFcmToken) return;
    try {
        console.log(`[FCM Worker] Dispatching push notification to token via ${CLOUDFLARE_FCM_WORKER_URL}...`);
        const response = await fetch(CLOUDFLARE_FCM_WORKER_URL, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                recipientFcmToken: recipientFcmToken,
                senderName: senderName || 'New Message',
                messageText: messageText || '',
                chatId: extraData.chatId || currentChatId || '',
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

async function setupNotifications(uid) {
    try {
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
        console.error("FCM Setup failed:", err);
    }
}

/* ---------------- MOBILE SIDEBAR DRAWER NAVIGATION ---------------- */

function openSidebarDrawer() {
    dismissKeyboard();
    document.body.classList.add('sidebar-open');
    const sidebar = document.getElementById('glass-sidebar');
    if (sidebar) sidebar.classList.add('sidebar-open');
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

/* ---------------- DISMISS KEYBOARD HELPER ---------------- */

async function dismissKeyboard() {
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

/* ---------------- ANIMATED MODAL MANAGER ---------------- */

function openAnimatedModal(modalEl) {
    if (!modalEl) return;
    if (modalEl._animatedCloseTimer) {
        clearTimeout(modalEl._animatedCloseTimer);
        modalEl._animatedCloseTimer = null;
    }
    dismissKeyboard();
    modalEl.classList.remove('modal-closing');
    modalEl.style.display = 'flex';
    requestAnimationFrame(() => {
        modalEl.classList.add('modal-visible');
    });
}

function closeAnimatedModal(modalEl, onClosed) {
    if (!modalEl) return;
    if (modalEl.id === 'admin-panel-modal' && typeof detachAdminRequestsListener === 'function') {
        detachAdminRequestsListener();
    }
    if (modalEl._animatedCloseTimer) {
        clearTimeout(modalEl._animatedCloseTimer);
        modalEl._animatedCloseTimer = null;
    }
    dismissKeyboard();
    modalEl.classList.remove('modal-visible');
    modalEl.classList.add('modal-closing');
    modalEl._animatedCloseTimer = setTimeout(() => {
        modalEl._animatedCloseTimer = null;
        modalEl.style.display = 'none';
        modalEl.classList.remove('modal-closing');
        if (typeof onClosed === 'function') onClosed();
    }, 240);
}

window.openSidebarDrawer = openSidebarDrawer;
window.closeSidebarDrawer = closeSidebarDrawer;
window.toggleSidebarDrawer = toggleSidebarDrawer;
window.dismissKeyboard = dismissKeyboard;
window.openAnimatedModal = openAnimatedModal;
window.closeAnimatedModal = closeAnimatedModal;
window.scrollActiveChatToBottom = scrollActiveChatToBottom;

/* ---------------- MOBILE KEYBOARD AUTO-SCROLL ---------------- */

function scrollActiveChatToBottom(smooth = true) {
    const cont = document.getElementById('messages-container');
    if (!cont) return;
    if (cont.lastElementChild && typeof cont.lastElementChild.scrollIntoView === 'function') {
        cont.lastElementChild.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'end' });
    } else {
        cont.scrollTo({ top: cont.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
    }
}

// Visual viewport resize handler (fires when soft keyboard opens/closes)
if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', () => {
        const input = document.getElementById('message-input');
        if (document.activeElement === input) {
            scrollActiveChatToBottom(true);
        }
    });
}

// Touch focus listener for message input
const globalMsgInput = document.getElementById('message-input');
if (globalMsgInput) {
    globalMsgInput.addEventListener('focus', () => {
        setTimeout(() => {
            const cont = document.getElementById('messages-container');
            if (cont) {
                cont.scrollTo({ top: cont.scrollHeight, behavior: 'smooth' });
            }
        }, 280);
    });
}

// Capacitor Keyboard plugin listeners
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
                if (cont) {
                    cont.scrollTo({ top: cont.scrollHeight, behavior: 'smooth' });
                }
            });
            await Keyboard.addListener('keyboardDidShow', () => {
                const cont = document.getElementById('messages-container');
                if (cont) {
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

// Listen for messages from the service worker (e.g. notification clicks)
if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', async (event) => {
        if (event.data && event.data.type === 'NAVIGATE_TO_CHAT') {
            const chatId = event.data.chatId;
            if (chatId && auth.currentUser && currentChatId !== chatId) {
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

    notifyIncomingMessage({
        chatId: incomingChatId,
        title,
        body
    });
});

/* ---------------- AUTH STATE & BOOT LOADER ---------------- */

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

        initApp(user.uid);
        fetchMyProfile(user.uid);
        setupPresence(user.uid);
        setupNotifications(user.uid);
        handleUrlJoin(); // Check for join link on auth
        handleChatUrlParam(); // NEW: Check for chat link from notification click
    } else {
        window.clearChatCleanups();
        if (window._skeletonTimer) { clearTimeout(window._skeletonTimer); window._skeletonTimer = null; }
        if (typeof stickerPacksUnsub === 'function') { stickerPacksUnsub(); stickerPacksUnsub = null; }
        if (typeof userStickerPacksUnsub === 'function') { userStickerPacksUnsub(); userStickerPacksUnsub = null; }
        if (typeof stickersCacheUnsub === 'function') { stickersCacheUnsub(); stickersCacheUnsub = null; }
        window.stickerPacksCache.clear();
        window.myStickerPackIds.clear();
        currentChatId = null;
        currentChatData = null;
        if (typeof window.clearStagedAttachments === 'function') {
            window.clearStagedAttachments();
        }
        window.currentUserData = null;
        if (typeof window.syncFileUploadAcceptAttribute === 'function') window.syncFileUploadAcceptAttribute();
        if (typeof detachAdminRequestsListener === 'function') detachAdminRequestsListener();
        document.body.classList.add('orion-logged-out');
        document.getElementById('auth-container').style.display = 'flex';
        document.getElementById('app-container').style.display = 'none';
        window.hideBootLoader();
    }
});

// Re-initialize FCM token & mark active chat read on app resume without wiping or reloading the active chat feed
document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === 'visible') {
        if (auth.currentUser) {
            setupNotifications(auth.currentUser.uid);
        }
        if (typeof window.markCurrentChatAsReadIfActive === 'function') {
            window.markCurrentChatAsReadIfActive();
        }
    }
});

window.addEventListener("focus", () => {
    if (typeof window.markCurrentChatAsReadIfActive === 'function') {
        window.markCurrentChatAsReadIfActive();
    }
});

/* ---------------- LOGIN & REGISTER CONTROLLER ---------------- */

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

// Discord-Style Keyboard Ergonomics: single global keydown handler
window.addEventListener('keydown', (e) => {
    const protectedGameOverlayIds = ['flag-game-screen', 'wordle-game-screen', 'doodle-game-screen', 'spy-game-ui'];
    const isElementVisible = (el) => Boolean(el && getComputedStyle(el).display !== 'none');

    if (e.key === 'Escape') {
        // 1. Close any open dropdowns/popups first
        let closedPopup = false;

        const plusMenu = document.getElementById('plus-menu');
        if (plusMenu && plusMenu.style.display !== 'none' && !plusMenu.classList.contains('hidden')) {
            plusMenu.style.display = 'none';
            plusMenu.classList.add('hidden');
            closedPopup = true;
        }

        const attachMenu = document.getElementById('attachment-options-menu');
        if (attachMenu && attachMenu.style.display !== 'none' && !attachMenu.classList.contains('hidden')) {
            attachMenu.style.display = 'none';
            attachMenu.classList.add('hidden');
            closedPopup = true;
        }

        const openTouchActions = document.querySelectorAll('.msg-wrapper.msg-actions-open');
        if (openTouchActions.length > 0) {
            window.closeTouchMessageActions();
            closedPopup = true;
        }

        const emojiPicker = document.getElementById('emoji-picker');
        if (emojiPicker && emojiPicker.style.display !== 'none' && isElementVisible(emojiPicker)) {
            emojiPicker.style.display = 'none';
            activeReactionMessageId = null;
            closedPopup = true;
        }

        const mentionDropdown = document.getElementById('mention-dropdown');
        if (mentionDropdown && mentionDropdown.style.display !== 'none' && isElementVisible(mentionDropdown)) {
            mentionDropdown.style.display = 'none';
            closedPopup = true;
        }

        const countdownPopover = document.getElementById('countdown-picker-popover');
        if (countdownPopover && countdownPopover.style.display !== 'none' && isElementVisible(countdownPopover)) {
            if (typeof window.closeCountdownPickerPopover === 'function') {
                window.closeCountdownPickerPopover();
            } else {
                countdownPopover.style.display = 'none';
            }
            closedPopup = true;
        }

        if (closedPopup) return;

        // 2. Close any open standard modal (never close active in-progress game overlays)
        const pcCameraModal = document.getElementById('pc-camera-modal');
        if (pcCameraModal) {
            document.getElementById('pc-camera-cancel')?.click();
            return;
        }

        const imageViewerModal = document.getElementById('image-viewer-modal');
        const imageLightboxEl = document.getElementById('image-lightbox');
        const isViewerOpen = Boolean(imageViewerModal && !imageViewerModal.classList.contains('hidden'));
        const isLightboxOpen = Boolean(imageLightboxEl && getComputedStyle(imageLightboxEl).display !== 'none');
        if (isViewerOpen || isLightboxOpen) {
            if (typeof window.closeActiveImageViewer === 'function') {
                window.closeActiveImageViewer();
            } else if (imageViewerModal) {
                imageViewerModal.classList.add('hidden');
                const modalImg = document.getElementById('viewer-main-img');
                if (modalImg) modalImg.src = '';
                window.currentViewingImage = null;
            }
            return;
        }

        const gameLeaveModal = document.getElementById('game-leave-confirm-modal');
        if (gameLeaveModal && isElementVisible(gameLeaveModal)) {
            document.getElementById('game-leave-stay-btn')?.click();
            return;
        }

        const confirmModal = document.getElementById('confirm-modal');
        if (confirmModal && isElementVisible(confirmModal)) {
            document.getElementById('confirm-cancel-btn')?.click();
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
            } else {
                closeAnimatedModal(topModal);
            }
            return;
        }

        // 3. Cancel active reply if reply preview bar is open (and not behind an active game overlay)
        const isGameOverlayOpen = protectedGameOverlayIds.some(id => isElementVisible(document.getElementById(id)));
        if (!isGameOverlayOpen) {
            const replyBar = document.getElementById('reply-preview-bar');
            if (replyBar && isElementVisible(replyBar)) {
                exitReplyMode();
            }
        }
        return;
    }

    // Auto-focus chat input on typing
    if (!currentChatId) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key.length !== 1) return;

    const activeEl = document.activeElement;
    if (activeEl && (
        activeEl.tagName === 'INPUT' ||
        activeEl.tagName === 'TEXTAREA' ||
        activeEl.tagName === 'SELECT' ||
        activeEl.isContentEditable
    )) {
        return;
    }

    const isAnyModalOpen = Array.from(document.querySelectorAll('.modal')).some(m =>
        m.classList.contains('modal-visible') || isElementVisible(m)
    );
    const isAnyGameOverlayOpen = protectedGameOverlayIds.some(id => isElementVisible(document.getElementById(id)));
    const isPcCameraOpen = Boolean(document.getElementById('pc-camera-modal'));
    const viewerModal = document.getElementById('image-viewer-modal');
    const isViewerOpen = Boolean(viewerModal && !viewerModal.classList.contains('hidden'));
    const fallbackLb = document.getElementById('image-lightbox');
    const isFallbackLbOpen = Boolean(fallbackLb && getComputedStyle(fallbackLb).display !== 'none');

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

    if (isAnyModalOpen || isAnyGameOverlayOpen || isPcCameraOpen) return;

    const input = document.getElementById('message-input');
    if (input && !input.disabled && isElementVisible(input)) {
        input.focus();
    }
});

/* ---------------- SIDEBAR COLLAPSE ---------------- */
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

/* ---------------- LOGOUT ---------------- */

document.getElementById('logout-btn').onclick = async () => {
    try {
        if (typeof updateTypingStatus === 'function') updateTypingStatus(false);
        window.clearChatCleanups();
        ++currentChatOpenToken;
        closeAnimatedModal(document.getElementById('profile-modal'));
        const uid = auth.currentUser?.uid;
        if (uid) {
            await update(ref(db, `users/${uid}`), { 
                status: 'offline',
                fcmToken: null 
            });
        }
        document.body.classList.add('orion-logged-out');
        await signOut(auth);
        window.location.reload();
    } catch (err) {
        console.error(err);
    }
};

/* ---------------- MOBILE FIXES ---------------- */

function syncVisualViewport() {
    if (!window.visualViewport) return;

    document.documentElement.style.setProperty(
        '--vvh',
        `${window.visualViewport.height}px`
    );
}

window.addEventListener('resize', syncVisualViewport);
window.visualViewport?.addEventListener?.('resize', syncVisualViewport);

syncVisualViewport();

/* ---------------- PROFILE ---------------- */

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

        // Ensure email is in the database record if it's missing (helps others see the correct nickname)
        if (!data.email && auth.currentUser.email) {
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

        // Update self-status in sidebar and Profile modal
        const myDot = document.getElementById('my-status-dot');
        const myStatusText = document.getElementById('my-status-text');
        const myProfileDot = document.getElementById('my-profile-modal-status-dot');
        const isOnline = data.status === 'online';
        if (myDot && myStatusText) {
            myDot.classList.toggle('online', isOnline);
            myStatusText.innerText = isOnline ? 'Online' : 'Offline';
        }
        if (myProfileDot) {
            myProfileDot.style.background = isOnline ? '#22c55e' : '#4b5563';
            myProfileDot.style.boxShadow = isOnline ? '0 0 8px rgba(34, 197, 94, 0.55)' : 'none';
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

        document.getElementById('my-qr-code').src =
            `https://api.qrserver.com/v1/create-qr-code/?size=150x150&data=${data.friendId}`;
        
        const isAdmin = data.role === 'admin' || data.isAdmin === true || String(data.isAdmin).toLowerCase() === "true";
        const isPremium = isAdmin || data.type === "Premium";
        const displayType = isAdmin ? "Admin" : (data.type || "Basic");
        
        // Update global premium status for the emoji picker and upload permissions
        isCurrentUserPremium = isPremium;

        // Orion 2.0 is the main default UI for all users unless explicitly switched to 'classic'
        let uiMode = 'main';
        try {
            uiMode = localStorage.getItem('orion_ui_mode') === 'classic' ? 'classic' : 'main';
        } catch (_) {}
        const shouldUseMainUi = uiMode !== 'classic';
        if (document.body.classList.contains('orion-beta') !== shouldUseMainUi) {
            if (typeof window.applyBetaRedesignState === 'function') {
                window.applyBetaRedesignState(shouldUseMainUi);
            } else {
                document.body.classList.toggle('orion-beta', shouldUseMainUi);
            }
        }
        if (typeof window.syncBetaRedesignCard === 'function') {
            window.syncBetaRedesignCard();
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

        // Monetization gating: only apply premium visual personalizations if user has active premium status
        const isSeasonalChristmasTheme = data.theme === 'christmas' && window.isChristmasSeason();
        if (data.theme) {
            applyTheme((isPremium || isSeasonalChristmasTheme) ? data.theme : 'default');
        } else {
            applyTheme('default');
        }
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

// Function to apply saved sidebar collapse states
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

// Shared Display Name + Bio save helper (used by Your Profile modal & User Profile self-view)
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
            navigator.clipboard?.writeText(fid).then(() => {
                showNotification("User ID copied!", "success");
            }).catch(() => {});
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

/* ---------------- SHOW USER PROFILE ---------------- */

async function showUserProfile(targetUid, chatId = null, groupCreatorId = null) {
    closeSidebarDrawer();

    const myUid = auth.currentUser.uid;

    const snap = await get(ref(db, `users/${targetUid}`));

    const userData = snap.val();

    if (!userData) return;

    const viewUserAvatarLg = document.getElementById('view-user-avatar-lg');
    if (userData.profilePic) {
        const safeViewPfp = window.toDisplayableDriveImageUrl(userData.profilePic);
        viewUserAvatarLg.innerHTML = `<img src="${escapeHTML(safeViewPfp)}" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)">`;
    } else {
        viewUserAvatarLg.innerHTML = window.getOrionSvg('user', 36);
    }

    const viewedIsAdmin = userData.isAdmin === true || String(userData.isAdmin).toLowerCase() === "true";
    const viewedRawType = userData.type || "Basic";
    const viewedDisplayType = viewedIsAdmin ? "Admin" : viewedRawType;
    const isTargetPremium = viewedIsAdmin || viewedRawType === "Premium";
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
    const chatInfo = chatId ? (allChatsStore.get(chatId) || (chatId === currentChatId ? currentChatData : null)) : null;
    const isGroupChat = !!(chatInfo ? (chatInfo.isGroup || chatInfo.isChannel) : (currentChatData?.isGroup || currentChatData?.isChannel));

    let role = '';
    if (chatId && isGroupChat) {
        if (targetUid === groupCreatorId) {
            role = 'Creator';
        } else {
            const targetMemberRole = currentChatMemberData?.[targetUid]?.role || 'member';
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

    const uvCopyIdBtn = document.getElementById('uv-copy-id-btn');
    const uvIdLabel = document.getElementById('uv-user-id-label');
    if (uvCopyIdBtn && uvIdLabel) {
        if (userData.friendId) {
            uvCopyIdBtn.style.display = 'inline-flex';
            uvIdLabel.innerText = userData.friendId;
            uvCopyIdBtn.onclick = () => {
                navigator.clipboard?.writeText(userData.friendId).then(() => {
                    showNotification("User ID copied!", "success");
                }).catch(() => {});
            };
        } else {
            uvCopyIdBtn.style.display = 'none';
        }
    }

    const isViewingSelf = targetUid === myUid;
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
        const myData = currentChatMemberData?.[myUid];
        const amICreator = myUid === groupCreatorId;
        const amIGlobalAdmin = window.isGlobalAdmin();
        const amIGlobalMod = window.isGlobalModOrAdmin();
        const amIAdmin = myData?.role === 'admin' || amIGlobalAdmin;
        const amIMod = myData?.role === 'mod' || myData?.role === 'moderator' || amIGlobalMod;
        const targetIsCreator = targetUid === groupCreatorId;
        const targetMemberData = currentChatMemberData?.[targetUid];
        const targetMemberRole = targetMemberData?.role || 'member';
        const targetIsGroupAdmin = targetMemberRole === 'admin';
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
            startChat(myUid, targetUid, getDisplayName(userData));
            closeAnimatedModal(document.getElementById('user-view-modal'));
        };
        actions.appendChild(messageBtn);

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
            
            // Discord-Style Role Assignment (Creator or Admin)
            if (amICreator || amIAdmin) {
                const targetRole = targetMemberData?.role || 'member';
                const targetRoleInfo = getGroupRoleInfo(targetRole);
                modSection.appendChild(makeActionRow(
                    `Role: ${targetRoleInfo.label}`,
                    window.getOrionSvg('tag', 16),
                    false,
                    () => {
                        closeAnimatedModal(document.getElementById('user-view-modal'));
                        openGroupRoleModal(targetUid, chatId, targetRole, getDisplayName(userData));
                    }
                ));
            }

            // Group Mute / Unmute (Global admins & Group admins immune)
            const groupId = currentChatData?.groupId || chatId;
            let groupDataForMute = (window.currentActiveGroupData && (currentChatData?.groupId || currentChatId) === groupId)
                ? window.currentActiveGroupData
                : null;
            let isMutedInGroup = false;
            try {
                const gSnap = await get(ref(db, `groups/${groupId}`));
                if (gSnap.exists()) {
                    groupDataForMute = gSnap.val();
                    const mVal = groupDataForMute?.mutedUsers?.[targetUid];
                    isMutedInGroup = mVal === true || (mVal && typeof mVal === 'object' && mVal.mutedUntil > Date.now());
                }
            } catch (e) {}

            const targetIsProtectedGroupAdmin = window.isGroupAdmin(groupDataForMute, targetUid, {
                creatorId: groupCreatorId,
                chatData: currentChatData,
                memberData: currentChatMemberData,
                memberRole: targetMemberRole
            });

            if (!isTargetGlobalAdmin && !targetIsProtectedGroupAdmin) {
                const targetUsername = getDisplayName(userData);
                modSection.appendChild(makeActionRow(
                    isMutedInGroup ? 'Unmute' : 'Mute User',
                    window.getOrionSvg(isMutedInGroup ? 'volume2' : 'volumeX', 16),
                    false,
                    async () => {
                        closeAnimatedModal(document.getElementById('user-view-modal'));
                        if (isMutedInGroup) {
                            await window.unmuteUser(groupId, targetUid);
                        } else {
                            window.openMuteModal(groupId, targetUid, targetUsername);
                        }
                    }
                ));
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

/* ---------------- DISCORD-STYLE GROUP ROLE MODAL ---------------- */

function openGroupRoleModal(targetUid, chatId, currentRole = 'member', targetName = 'Member') {
    const modal = document.getElementById('group-role-modal');
    const nameLabel = document.getElementById('group-role-target-name');
    const list = document.getElementById('group-role-options-list');
    if (!modal || !list) return;

    if (nameLabel) nameLabel.innerText = targetName;
    list.innerHTML = '';

    const myUid = auth.currentUser ? auth.currentUser.uid : null;
    const amICreator = myUid && myUid === currentChatCreatorId;

    GROUP_ROLES.forEach(role => {
        // Only group creator can grant or assign the 'admin' role
        if (role.id === 'admin' && !amICreator) return;

        const card = document.createElement('div');
        const isActive = (currentRole || 'member') === role.id;
        card.className = `group-role-option-card ${isActive ? 'active' : ''}`;
        card.style.display = 'flex';
        card.style.alignItems = 'center';
        card.style.justifyContent = 'space-between';
        card.style.padding = '10px 14px';
        card.style.borderRadius = '10px';
        card.style.border = isActive ? '1px solid var(--accent)' : '1px solid var(--glass-border)';
        card.style.background = isActive ? 'rgba(0, 210, 255, 0.12)' : 'rgba(255, 255, 255, 0.04)';
        card.style.cursor = 'pointer';
        card.style.transition = 'all 0.2s ease';

        const badgeHtml = role.badge 
            ? `<span class="custom-user-badge" style="border-color: ${role.color}55; color: ${role.color}; font-size: 12px; padding: 2px 8px;">${formatRoleBadgeHtml(role, 12)}</span>` 
            : `<span style="opacity: 0.5; font-size: 12px;">(No badge)</span>`;

        card.innerHTML = `
            <div style="display: flex; flex-direction: column; gap: 2px;">
                <div style="display: flex; align-items: center; gap: 8px;">
                    <strong style="color: ${role.color || 'var(--text)'}; font-size: 14px;">${role.label}</strong>
                    ${badgeHtml}
                </div>
                <small style="opacity: 0.7; font-size: 11px;">${role.desc}</small>
            </div>
            <span class="orion-ui-icon" style="color: var(--accent);">${isActive ? window.getOrionSvg('check', 16) : ''}</span>
        `;

        card.onclick = async () => {
            try {
                const gid = currentChatData?.groupId || null;
                const updates = {
                    [`members/${chatId}/${targetUid}/role`]: role.id
                };
                if (gid) {
                    updates[`groups/${gid}/roles/${targetUid}`] = role.id;
                    if (role.id === 'admin') {
                        updates[`groups/${gid}/mutedUsers/${targetUid}`] = null;
                        updates[`members/${chatId}/${targetUid}/mutedUntil`] = null;
                        updates[`members/${chatId}/${targetUid}/muteReason`] = null;
                    }
                    try {
                        const groupChatsSnap = await get(query(ref(db, 'chats'), orderByChild('groupId'), equalTo(gid)));
                        groupChatsSnap.forEach(cSnap => {
                            if (cSnap.key) {
                                updates[`members/${cSnap.key}/${targetUid}/role`] = role.id;
                                if (role.id === 'admin') {
                                    updates[`members/${cSnap.key}/${targetUid}/mutedUntil`] = null;
                                    updates[`members/${cSnap.key}/${targetUid}/muteReason`] = null;
                                }
                            }
                        });
                    } catch (_) {}
                }
                await update(ref(db), updates);
                updateMessageBadgesForUser(targetUid, role.id);
                showNotification(`Role updated to ${role.label} for ${targetName}`, 'success');
                closeAnimatedModal(modal);
            } catch (err) {
                console.error("Failed to update role:", err);
                showNotification("Failed to update role: " + err.message, "error");
            }
        };

        list.appendChild(card);
    });

    twemoji.parse(list);
    modal.style.display = 'flex';
}

const closeRoleModalBtn = document.getElementById('close-group-role-modal-btn');
if (closeRoleModalBtn) {
    closeRoleModalBtn.onclick = () => {
        const modal = document.getElementById('group-role-modal');
        if (modal) closeAnimatedModal(modal);
    };
}

// Handle Profile Picture Selection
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

/* ---------------- INIT APP ---------------- */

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
    document.body.classList.remove('chat-open');
    document.body.classList.remove('members-open');
    if (window.innerWidth <= 768 && !currentChatId) {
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
    activeFriendsListListeners.forEach(offFunc => offFunc());
    activeFriendsListListeners.clear();
    activeGroupChannelWatchers.forEach(offFunc => offFunc());
    activeGroupChannelWatchers.clear();
    allChatsStore.clear();
    globalUnreadMap = {};
    window.unreadChatIds.clear();
    localPendingUnreadChatIds.clear();
    pendingViewedMessagesByChat.clear();
    chatLinkUiUpdaters.clear();
    window.updateBrowserTabTitle();

    applySavedSidebarStates();
    loadNotificationSettings();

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
            if (initialChatListPending.size === 0 && !_bootChatsHydrated) {
                _bootChatsHydrated = true;
                maybeFinishBootHydration();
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
        globalUnreadMap = uSnap.val() || {};
        Object.keys(globalUnreadMap).forEach(cId => {
            if (cId === BUG_REPORTS_CHANNEL_ID) {
                delete globalUnreadMap[cId];
                window.unreadChatIds.delete(cId);
                remove(ref(db, `unread/${myUid}/${cId}`)).catch(() => {});
                return;
            }
            if (globalUnreadMap[cId]) {
                if (window.isActivelyReadingChat(cId)) {
                    delete globalUnreadMap[cId];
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
                const isUnreadNow = Boolean(globalUnreadMap[cId] || localPendingUnreadChatIds.has(cId));
                chat.isUnread = isUnreadNow;
                if (isUnreadNow) {
                    window.unreadChatIds.add(cId);
                } else if (!(Number(chat.mentionCount || 0) > 0)) {
                    window.unreadChatIds.delete(cId);
                }
            }
        });
        Array.from(window.unreadChatIds).forEach(cId => {
            if (!globalUnreadMap[cId] && !localPendingUnreadChatIds.has(cId) && !(Number(allChatsStore.get(cId)?.mentionCount || 0) > 0)) {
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
                    ? `<img src="${escapeHTML(safeFriendPic)}" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)" class="avatar-sm-img">` 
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


/* ---------------- FRIENDS ---------------- */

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

/* ---------------- FRIEND CODES ---------------- */
// The old generation and timer functions have been removed as IDs are now permanent.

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

/* ---------------- CHAT ---------------- */

// renderChatLink is now responsible for rendering and setting up its own unread listener
async function renderChatLink(chatId, data, myUid) {
    const list = document.getElementById('chats-list');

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
    let displayTitle = data.title || data.name || (chatId === 'channel_orion_updates' ? 'Orion Updates' : (chatId === 'channel_bug_reports' ? 'Bug Reports' : 'Chat'));
    let chatPic = window.toDisplayableDriveImageUrl(data.profilePic);
    const isSubChannel = !!data.groupId;

    const isDmChat = !(data.isGroup || data.isChannel || data.type === 'channel' || data.groupId || isSystemChannelId(chatId));
    if (isDmChat) {
        const parts = chatId.split('_');
        const partnerId = parts.length === 2 ? parts.find(id => id !== myUid) : null;
        if (partnerId) {
            const partnerSnap = await get(ref(db, `users/${partnerId}`));
            const pData = partnerSnap.val();
            displayTitle = getDisplayName(pData);
            chatPic = window.toDisplayableDriveImageUrl(pData?.profilePic);
        }
    }

    const isPrivateBugReports = chatId === BUG_REPORTS_CHANNEL_ID;
    let privateBugLastMessage = "🔒 Private bug reports — only you and The Admin can see your messages here.";
    let privateBugTimestamp = 0;

    // Function to update the UI of a single chat link
    const updateChatLinkUI = (isUnread, mentionCount) => {
        const isChannel = data.isChannel === true || data.type === 'channel' || data.isSystem === true || isSystemChannelId(chatId);
        const isDm = !isChannel && !data.isGroup && !data.groupId;

        div.className = 'chat-link' + (chatId === currentChatId ? ' active' : '') + (isSubChannel ? ' sub-channel' : '') + (isDm ? ' dm-link' : (isChannel ? ' channel-link' : ' group-link'));

        let indicator = '';
        const showUnreadIndicator = (chatId !== currentChatId || isUnread || mentionCount > 0) && !window.isActivelyReadingChat(chatId);
        if (showUnreadIndicator && notificationPrefs.unreadBadges) {
            if (mentionCount > 0) {
                indicator = `<div class="mention-badge">${mentionCount}</div>`;
            } else if (isUnread) {
                indicator = `<div class="unread-dot"></div>`;
            }
        }

        const iconMarkup = chatId === 'channel_bug_reports'
            ? window.getOrionSvg('bug', 15)
            : (isChannel
                ? window.getOrionSvg('megaphone', 15)
                : (data.groupId ? window.getOrionSvg('hash', 15) : (!data.isGroup && !data.groupId ? window.getOrionSvg('user', 15) : '')));
        let iconHtml = iconMarkup ? `<span class="chat-type-icon orion-ui-icon">${iconMarkup}</span>` : '';

        // Only show chatPic on the link if it's a DM or a standalone group/channel
        if (chatPic && !isSubChannel) {
            iconHtml = `<div class="avatar-sm chat-type-icon" style="opacity: 1; width: 32px; height: 32px; margin-right: 12px;"><img src="${escapeHTML(chatPic)}" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)" style="width: 100%; height: 100%; object-fit: cover;"></div>`;
        }

        const previewSource = isPrivateBugReports ? privateBugLastMessage : (data.last_message || '');
        const effectiveTs = isPrivateBugReports ? (privateBugTimestamp || 0) : data.timestamp;
        if (isPrivateBugReports) {
            div.dataset.timestamp = effectiveTs || 0;
        }
        const timePreview = effectiveTs ? formatSmartTimestamp(effectiveTs) : '';

        div.innerHTML = `
            ${iconHtml}
            <div class="chat-info">
                <div style="display: flex; justify-content: space-between; align-items: baseline; gap: 4px;">
                    <strong>${escapeHTML(displayTitle)}</strong>
                    ${timePreview ? `<span class="chat-item-time">${timePreview}</span>` : ''}
                </div>
                <small style="opacity:0.5">${escapeHTML(formatChatPreviewText(previewSource))}</small>
            </div>
            ${indicator}
        `;
        twemoji.parse(div);
    };

    // Initial render
    chatLinkUiUpdaters.set(chatId, updateChatLinkUI);
    updateChatLinkUI(isPrivateBugReports ? false : Boolean(globalUnreadMap?.[chatId] || localPendingUnreadChatIds.has(chatId)), 0);

    // Set up real-time listeners for the unread status and mentions of this specific chat
    let localIsUnread = false;
    let localMentionCount = 0;

    // Clean up old listener if it exists
    const existingUnreadOff = activeUnreadListeners.get(chatId);
    if (existingUnreadOff) existingUnreadOff();

    const existingMentionOff = activeMentionListeners.get(chatId);
    if (existingMentionOff) existingMentionOff();

    if (isPrivateBugReports) {
        const existingBugOff = activeBugReportPreviewListeners.get(chatId);
        if (existingBugOff) existingBugOff();

        // Ensure stale shared unread/mention badges from older builds never leak here
        window.unreadChatIds.delete(chatId);
        localPendingUnreadChatIds.delete(chatId);
        delete globalUnreadMap[chatId];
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
                privateBugLastMessage = "🔒 Private bug reports — only you and The Admin can see your messages here.";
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
                delete globalUnreadMap[chatId];
                remove(unreadRef).catch(() => {});
                updateChatLinkUI(false, localMentionCount);
            } else {
                if (localIsUnread) {
                    window.unreadChatIds.add(chatId);
                    globalUnreadMap[chatId] = true;
                } else {
                    delete globalUnreadMap[chatId];
                    if (!localPendingUnreadChatIds.has(chatId) && localMentionCount <= 0) {
                        window.unreadChatIds.delete(chatId);
                    }
                }
                const effectiveUnread = Boolean(localIsUnread || localPendingUnreadChatIds.has(chatId));
                updateChatLinkUI(effectiveUnread, localMentionCount);
                if (!isInitial && !prevIsUnread && localIsUnread) {
                    notifyIncomingMessage({
                        chatId,
                        title: displayTitle,
                        fallbackText: `New message in ${escapeHTML(displayTitle)}`
                    });
                }
            }

            const existing = allChatsStore.get(chatId) || { id: chatId, ...data };
            existing.isUnread = Boolean(localIsUnread || localPendingUnreadChatIds.has(chatId));
            allChatsStore.set(chatId, existing);
            updateCategoryBadges(Array.from(allChatsStore.values()));
        });
        activeUnreadListeners.set(chatId, unreadOff); // Store the off function

        const mentionOff = onValue(mentionsRef, (mSnap) => {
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
            }

            const existing = allChatsStore.get(chatId) || { id: chatId, ...data };
            existing.mentionCount = localMentionCount;
            allChatsStore.set(chatId, existing);
            updateCategoryBadges(Array.from(allChatsStore.values()));
        });
        activeMentionListeners.set(chatId, mentionOff);
    }

    div.onclick = () => openChat(chatId, displayTitle);

    // --- Unified Grouping Logic ---
    if (data.groupId) {
        if (!groupContainer) {
            groupContainer = document.createElement('div');
            groupContainer.id = `group-container-${gid}`;
            
            // Load collapsed state from storage
            const isCollapsed = localStorage.getItem(`group_fold_${gid}`) === 'true';
            groupContainer.className = 'sidebar-group-wrap' + (isCollapsed ? ' collapsed' : '');

            groupContainer.innerHTML = `
                <div class="group-header" onclick="toggleGroupFold('${gid}')">
                    <span class="group-chevron">\u{25BE}</span>
                    <div class="avatar-sm group-avatar" style="display: none; width: 24px; height: 24px; margin-right: 0; flex-shrink: 0;"></div>
                    <span class="group-title-text">${escapeHTML(data.groupTitle || "Group")}</span>
                </div>
                <div class="group-chats-list" id="group-list-${gid}"></div>
            `;
            list.appendChild(groupContainer);
        } else {
            const titleText = groupContainer.querySelector('.group-title-text');
            if (titleText) titleText.innerText = data.groupTitle || "Group";
        }

        // Apply the profile picture to the Group Header if available
        if (data.profilePic) {
            const safeGroupPic = window.toDisplayableDriveImageUrl(data.profilePic);
            const gAvatar = groupContainer.querySelector('.group-avatar');
            if (gAvatar) {
                gAvatar.innerHTML = `<img src="${escapeHTML(safeGroupPic)}" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)" style="width:100%; height:100%; object-fit:cover;">`;
                gAvatar.style.display = 'flex';
                twemoji.parse(gAvatar);
            }
            groupProfilePics.set(data.groupId, safeGroupPic);
        }
        const targetGroupList = document.getElementById(`group-list-${gid}`);
        if (div.parentNode !== targetGroupList) {
            targetGroupList.appendChild(div);
        }
    } else {
        if (div.parentNode !== list) {
            list.appendChild(div);
        }
    }

    // Sorting Logic
    const chatLinks = Array.from(list.children);
    const firstPositions = new Map();
    chatLinks.forEach(link => firstPositions.set(link.id, link.getBoundingClientRect().top));

    // Sort standalone chats and groups by their latest activity
    chatLinks.sort((a, b) => {
        const getTs = (el) => {
            if (el.classList.contains('sidebar-group-wrap')) {
                const sub = Array.from(el.querySelector('.group-chats-list').children);
                return Math.max(...sub.map(c => Number(c.dataset.timestamp || 0)));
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

/* ---------------- GLIDER LOGIC ---------------- */
function setupGlider() {
    const tabs = document.querySelectorAll('.glider-tab');
    const thumb = document.querySelector('.glider-thumb');
    const list = document.getElementById('chats-list');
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

/* ---------------- SIDEBAR INTERACTION ---------------- */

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
}/* ---------------- OPEN CHAT ---------------- */

async function openChat(chatId, title) {
    const existingFeedEl = document.getElementById('messages-container');
    if (chatId && chatId === currentChatId && existingFeedEl && existingFeedEl.children.length > 0) {
        document.body.classList.add('chat-open');
    if (typeof window.triggerChristmasSnowCapEntrance === 'function') {
        window.triggerChristmasSnowCapEntrance();
    }
        document.body.classList.remove('o2-view-friends');
        document.body.classList.remove('o2-view-customization');
        document.body.classList.remove('o2-view-stickers');
        if (typeof window.setO2RailActive === 'function') window.setO2RailActive('chats');
        closeSidebarDrawer();
        window.markChatAsRead(chatId);
        return;
    }

    if (window._skeletonTimer) {
        clearTimeout(window._skeletonTimer);
        window._skeletonTimer = null;
    }
    if (currentChatId && currentChatId !== chatId) {
        saveChatScrollToCache(currentChatId);
    }
    if (typeof updateTypingStatus === 'function') updateTypingStatus(false);
    window.clearChatCleanups();
    const openToken = ++currentChatOpenToken;
    window._chatSwitchToken = openToken;
    dismissKeyboard();
    const existingCache = window.chatMessageCache.get(chatId);
    const isCacheHit = Boolean(existingCache && existingCache.messages instanceof Map);
    const cacheEntry = getOrCreateChatCacheEntry(chatId);

    currentChatId = chatId;
    if (typeof window.clearStagedAttachments === 'function') {
        window.clearStagedAttachments();
    }
    currentChatData = cacheEntry.chatData || allChatsStore.get(chatId) || null;
    currentChatCreatorId = currentChatData?.creatorId || null;
    closeSidebarDrawer();

    activePinnedList = [];
    currentPinnedCycleIndex = -1;
    activePinnedSignature = '';
    activePinnedBannerFetchToken++;
    isJumpingToPinned = false;
    if (pinnedJumpSettleTimer) { clearTimeout(pinnedJumpSettleTimer); pinnedJumpSettleTimer = null; }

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

    document.body.classList.add('chat-open');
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

    if (chatId === 'channel_orion_updates') {
        const input = document.getElementById('message-input');
        const sendBtn = document.getElementById('send-btn');
        if (input && sendBtn) {
            input.disabled = true;
            sendBtn.disabled = true;
            input.placeholder = "Only system and administrators can post here";
        }
    } else if (chatId === 'channel_bug_reports') {
        const input = document.getElementById('message-input');
        const sendBtn = document.getElementById('send-btn');
        if (input && sendBtn) {
            input.disabled = false;
            sendBtn.disabled = false;
            input.placeholder = "Report a bug or glitch (include device & steps)...";
        }
    }

    // Update active state in UI immediately
    document.querySelectorAll('.chat-link').forEach(l => l.classList.remove('active'));
    const activeLink = document.getElementById(`link-${chatId}`);
    if (activeLink) activeLink.classList.add('active');

    // Clear unread indicator when opening the chat
    window.markChatAsRead(chatId);

    // Set up real-time listener for chat details (title, description)
    if (activeChatMetaOff) { activeChatMetaOff(); activeChatMetaOff = null; }
    if (activeMembersOff) { activeMembersOff(); activeMembersOff = null; }
    if (activeMessagesOff) { activeMessagesOff(); activeMessagesOff = null; }
    if (activeTypingOff) { activeTypingOff(); activeTypingOff = null; }
    if (activeChatPartnerOff) { activeChatPartnerOff(); activeChatPartnerOff = null; }
    if (activeGroupMuteOff) { activeGroupMuteOff(); activeGroupMuteOff = null; }
    if (activeGamesListOff) { activeGamesListOff(); activeGamesListOff = null; }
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
        initMsgInput.disabled = false;
    }

    // Clear caches for new chat context
    currentChatMemberNames.clear();
    currentChatMemberPics.clear();
    currentChatMemberBadges.clear();

    const cont = document.getElementById('messages-container');
    unreadBelowCount = 0;
    userPinnedToBottom = true;
    updateJumpToBottomButton(true);

    // Subtle "Load older messages" button at the top of the feed (shown when batch has >= 60 messages)
    const loadOlderBtn = document.createElement('button');
    loadOlderBtn.type = 'button';
    loadOlderBtn.id = 'load-older-messages-btn';
    loadOlderBtn.className = 'load-older-messages-btn';
    loadOlderBtn.textContent = 'Load older messages';
    loadOlderBtn.style.display = (isCacheHit && cacheEntry.hasMore) ? 'inline-flex' : 'none';

    let currentOldestMessageKey = null;
    let currentOldestMessageTs = null;
    let isLoadingOlderMessages = false;
    let hasMoreOlderMessages = isCacheHit ? Boolean(cacheEntry.hasMore) : false;
    let lastSenderId = null;

    if (cont) {
        if (isCacheHit) {
            const cachedList = Array.from(cacheEntry.messages.entries())
                .map(([id, data]) => ({ id, data }))
                .sort(window.compareMessages);
            const frag = document.createDocumentFragment();
            frag.appendChild(loadOlderBtn);
            if (cachedList.length === 0) {
                cont.replaceChildren(frag);
                showChatEmptyState(cont);
            } else {
                currentOldestMessageKey = cachedList[0].id;
                currentOldestMessageTs = Number(cachedList[0].data?.timestamp || 0);
                let prevSender = null;
                for (let i = 0; i < cachedList.length; i++) {
                    const { id: mId, data: mData } = cachedList[i];
                    if (!mData) continue;
                    const sUid = mData.sender_id || mData.sender;
                    const el = buildMessageElement(mId, mData, Boolean(prevSender && prevSender === sUid));
                    prevSender = sUid;
                    lastSenderId = sUid;
                    frag.appendChild(el);
                    if (i < cachedList.length - 60 && (mData.type === 'poll' || mData.poll)) {
                        window.watchPollLive(chatId, mId);
                    }
                }
                cont.replaceChildren(frag);
                cont.querySelectorAll('.msg-wrapper[data-msg-id]').forEach(el => window.updateMessageGrouping(el));
                window.syncDateDividers(cont);
            }
            if (cacheEntry.scrollTop === null || cacheEntry.scrollTop === undefined) {
                userPinnedToBottom = true;
                cont.scrollTop = cont.scrollHeight;
            } else {
                cont.scrollTop = cacheEntry.scrollTop;
                userPinnedToBottom = window.isUserNearBottom();
            }
            updateJumpToBottomButton(userPinnedToBottom);
        } else {
            cont.replaceChildren(loadOlderBtn);
            if (window._skeletonTimer) {
                clearTimeout(window._skeletonTimer);
                window._skeletonTimer = null;
            }
            window._skeletonTimer = setTimeout(() => {
                if (currentChatId === chatId && openToken === window._chatSwitchToken && !cont.querySelector('[data-msg-id], .chat-empty-state')) {
                    renderChatSkeleton(cont);
                }
            }, 120);
        }
    }

    const typingIndicator = document.getElementById('typing-indicator') || createTypingIndicator();
    typingIndicator.innerText = '';

    const chatRef = ref(db, `chats/${chatId}`);
    activeChatMetaOff = onValue(chatRef, (chatSnap) => {
        if (currentChatId !== chatId || openToken !== window._chatSwitchToken) return;
        const chatData = chatSnap.val();
        if (!chatData) return;
        currentChatData = chatData;
        cacheEntry.chatData = chatData;
        updatePinnedMessageBanner(chatData, chatId);
        viewedMessagesInSession.clear();

        const isGroup = chatData.isGroup === true || chatData.type === 'group' || !!chatData.groupId;
        const groupId = chatData.groupId || chatId;

        if (activeGroupMuteOff) {
            activeGroupMuteOff();
            activeGroupMuteOff = null;
        }
        window.currentActiveGroupData = null;

        if (isGroup && groupId) {
            activeGroupMuteOff = onValue(ref(db, `groups/${groupId}`), (groupSnap) => {
                if (currentChatId !== chatId || openToken !== window._chatSwitchToken) return;
                const groupData = groupSnap.val() || {};
                window.currentActiveGroupData = groupData;
                updateGroupMuteUI(groupData, chatData);
            });
            window.registerChatCleanup(() => {
                if (typeof activeGroupMuteOff === 'function') activeGroupMuteOff();
                window.currentActiveGroupData = null;
            });
        } else {
            updateGroupMuteUI(null, chatData);
        }

        const chatTitleElem = document.getElementById('chat-title-text');
        const chatDescriptionElem = document.getElementById('chat-description-text');
        const headerAvatar = document.getElementById('chat-header-avatar');
        const openMembersBtn = document.getElementById('open-members-panel');
        const headerMenuBtn = document.getElementById('chat-header-menu-btn');
        const chatMembersSidebar = document.getElementById('chat-members-sidebar');

        const isChannelOrGroup = chatData.isGroup || chatData.isChannel || chatData.type === 'channel' || chatData.isSystem || isSystemChannelId(chatId);
        if (isChannelOrGroup) {
            const nextGroupTitle = chatData.title || chatData.name || title || '';
            if (chatTitleElem) {
                if (chatTitleElem.innerText !== nextGroupTitle) {
                    chatTitleElem.innerText = nextGroupTitle;
                }
                const isSysChannel = isSystemChannelId(chatId);
                if (!isSysChannel && isGroup) {
                    const canEditGroup = auth.currentUser?.uid === chatData.creatorId;
                    chatTitleElem.classList.add('is-group-clickable');
                    chatTitleElem.title = canEditGroup ? 'Click to edit group' : 'Click for group info';
                    chatTitleElem.onclick = (e) => {
                        e.stopPropagation();
                        if (canEditGroup) {
                            openEditGroupModal(chatId, chatData.title || chatData.name || nextGroupTitle, chatData.description || '', chatData.creatorId);
                        } else {
                            openGroupInfoModal(chatId, chatData);
                        }
                    };
                } else {
                    chatTitleElem.classList.remove('is-group-clickable');
                    chatTitleElem.title = '';
                    chatTitleElem.onclick = null;
                }
            }

            const defaultSysDesc = chatId === 'channel_bug_reports'
                ? "Private bug reports — only you and The Admin can see your messages here."
                : "Official system updates and announcements";
            const nextDesc = chatData.description || defaultSysDesc;
            if (chatDescriptionElem.innerText !== nextDesc) {
                chatDescriptionElem.innerText = nextDesc;
            }
            chatDescriptionElem.style.color = '';
            chatDescriptionElem.style.display = 'block';

            const isSysChannel = isSystemChannelId(chatId);
            if (openMembersBtn) openMembersBtn.style.display = isSysChannel ? 'none' : '';
            if (headerMenuBtn) headerMenuBtn.style.display = isSysChannel ? 'none' : '';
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
                            if (currentChatId === chatId && openToken === window._chatSwitchToken) {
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
            // Strictly hide Members button, Group Details/Menu, and Members Sidebar in 1-on-1 DMs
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
            if (chatTitleElem) {
                chatTitleElem.classList.remove('is-group-clickable');
                chatTitleElem.title = '';
                chatTitleElem.onclick = null;
            }

            // For private chats, fetch partner's latest name and online/offline status
            const partnerId = chatId.split('_').find(id => id !== auth.currentUser.uid);
            if (partnerId) {
                if (activeChatPartnerOff) activeChatPartnerOff();
                activeChatPartnerOff = onValue(ref(db, `users/${partnerId}`), (pSnap) => {
                    if (currentChatId !== chatId || openToken !== window._chatSwitchToken) return;
                    const pData = pSnap.val();
                    const partnerDisplay = getDisplayName(pData);
                    if (chatTitleElem && chatTitleElem.innerText !== partnerDisplay) {
                        chatTitleElem.innerText = partnerDisplay;
                    }
                    const isOnline = pData?.status === 'online';
                    chatDescriptionElem.innerText = isOnline ? 'Online' : 'Offline';
                    chatDescriptionElem.style.color = isOnline ? '#22c55e' : 'rgba(255, 255, 255, 0.45)';
                    chatDescriptionElem.style.display = 'block';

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
                window.registerChatCleanup(activeChatPartnerOff);
            } else {
                chatDescriptionElem.style.display = 'none';
            }
        }
    });
    window.registerChatCleanup(activeChatMetaOff);

    updateInputButtons();

    if (typingIndicator) {
        typingIndicator.innerHTML = '';
        typingIndicator.style.display = 'none';
        typingIndicator.classList.remove('typing-hiding');
    }

    let typingStaleTimer = null;
    const renderTypingBar = (typersMap) => {
        if (!typingIndicator || currentChatId !== chatId || openToken !== currentChatOpenToken) return;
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
            typingIndicator.innerHTML = `<span>${labelHtml}</span><div class="typing-dots"><span></span><span></span><span></span></div>`;
            typingIndicator.classList.remove('typing-hiding');
            typingIndicator.style.display = 'inline-flex';
            if (typeof window.positionReplyPreview === 'function') window.positionReplyPreview();

            if (soonestExpiryMs !== null) {
                typingStaleTimer = setTimeout(() => {
                    renderTypingBar(typersMap);
                }, Math.max(250, soonestExpiryMs + 50));
            }
        } else {
            typingIndicator.style.display = 'none';
            typingIndicator.classList.remove('typing-hiding');
            typingIndicator.innerHTML = '';
            if (typeof window.positionReplyPreview === 'function') window.positionReplyPreview();
        }
    };

    activeTypingOff = onValue(ref(db, `typing/${chatId}`), (snap) => {
        if (currentChatId !== chatId || openToken !== currentChatOpenToken) return;
        renderTypingBar(snap.val() || {});
    });
    window.registerChatCleanup(activeTypingOff);
    window.registerChatCleanup(() => {
        if (typingStaleTimer) {
            clearTimeout(typingStaleTimer);
            typingStaleTimer = null;
        }
        if (typingIndicator) {
            typingIndicator.style.display = 'none';
            typingIndicator.innerHTML = '';
        }
        const myUid = auth.currentUser?.uid;
        if (myUid) {
            remove(ref(db, `typing/${chatId}/${myUid}`)).catch(() => {});
        }
    });

    const msgBasePath = getChatMessagesBasePath(chatId);
    if (!msgBasePath) return;
    const mRef = ref(db, msgBasePath);
    const membersRef = ref(db, `members/${chatId}`);

    // Get initial data to ensure we have the creatorId for the members list
    const chatSnap = await get(chatRef);
    if (currentChatId !== chatId || openToken !== currentChatOpenToken) return;
    currentChatCreatorId = chatSnap.val()?.creatorId;

    if (isSystemChannelId(chatId)) {
        currentChatMemberData = {};
    } else {
        activeMembersOff = onValue(membersRef, (msnap) => {
            if (currentChatId !== chatId || openToken !== currentChatOpenToken) return;
            currentChatMemberData = msnap.val() || {};
            renderMembersList(msnap, currentChatCreatorId);
            checkMuteStatus();
            if (currentChatData) {
                const hasPerms = canCurrentUserPin(currentChatData);
                document.querySelectorAll('#pinned-messages-container .unpin-dynamic-btn').forEach(btn => {
                    btn.style.display = hasPerms ? 'block' : 'none';
                });
            }
        });
        window.registerChatCleanup(activeMembersOff);

        activeGamesListOff = onValue(ref(db, `games/${chatId}`), (snap) => {
            if (currentChatId !== chatId || openToken !== currentChatOpenToken) return;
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
                if (gData.status === 'lobby') {
                    if (gData.emptySince && (now - gData.emptySince > 5 * 60 * 1000)) return;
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
        window.registerChatCleanup(activeGamesListOff);
    }

    if (!cont) return;
    let initialLoadDone = isCacheHit;

    // Fetch previous 60 messages on demand via endBefore() cursor
    async function loadOlderMessages() {
        if (isLoadingOlderMessages || !hasMoreOlderMessages || !currentOldestMessageKey || currentChatId !== chatId || openToken !== window._chatSwitchToken) return;
        isLoadingOlderMessages = true;
        loadOlderBtn.disabled = true;
        loadOlderBtn.textContent = 'Loading older messages...';

        const prevOldestKey = currentOldestMessageKey;
        const prevOldestTs = Number(currentOldestMessageTs || 0);
        const oldScrollHeight = cont.scrollHeight;
        const oldScrollTop = cont.scrollTop;

        try {
            const olderQuery = query(
                ref(db, msgBasePath),
                orderByChild('timestamp'),
                endBefore(prevOldestTs, prevOldestKey),
                limitToLast(60)
            );
            const olderSnap = await get(olderQuery);
            if (currentChatId !== chatId || openToken !== window._chatSwitchToken) return;

            if (!olderSnap.exists() || olderSnap.size === 0) {
                hasMoreOlderMessages = false;
                cacheEntry.hasMore = false;
                loadOlderBtn.style.display = 'none';
                return;
            }

            const olderMessages = [];
            olderSnap.forEach(child => {
                olderMessages.push({ id: child.key, data: child.val() });
            });
            olderMessages.sort(window.compareMessages);

            if (olderMessages.length < 60) {
                hasMoreOlderMessages = false;
                cacheEntry.hasMore = false;
                loadOlderBtn.style.display = 'none';
            }

            currentOldestMessageKey = olderMessages[0].id;
            currentOldestMessageTs = Number(olderMessages[0].data?.timestamp || 0);

            let prevSender = null;
            const insertedElements = [];
            for (const item of olderMessages) {
                const msg = item.data;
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

            // Preserve scroll position smoothly
            const newScrollHeight = cont.scrollHeight;
            cont.scrollTop = oldScrollTop + (newScrollHeight - oldScrollHeight);
            cacheEntry.scrollTop = window.isUserNearBottom() ? null : cont.scrollTop;
        } catch (err) {
            console.error("Error loading older messages:", err);
        } finally {
            isLoadingOlderMessages = false;
            loadOlderBtn.disabled = false;
            loadOlderBtn.textContent = 'Load older messages';
        }
    }

    loadOlderBtn.onclick = loadOlderMessages;

    // Smart auto-scroll & Jump to latest pill listener
    const onChatScroll = () => {
        if (currentChatId !== chatId || openToken !== window._chatSwitchToken) return;
        userPinnedToBottom = window.isUserNearBottom();
        cacheEntry.scrollTop = userPinnedToBottom ? null : cont.scrollTop;
        updateJumpToBottomButton();

        if (!isJumpingToPinned && cont.scrollHeight > cont.clientHeight + 20) {
            const distFromBottom = cont.scrollHeight - cont.scrollTop - cont.clientHeight;
            if (distFromBottom <= 60) {
                resetPinnedCycleToLatest();
            }
        }
    };
    cont.addEventListener('scroll', onChatScroll, { passive: true });
    window.registerChatCleanup(() => cont.removeEventListener('scroll', onChatScroll));

    const msgQuery = query(ref(db, msgBasePath), orderByChild('timestamp'), limitToLast(60));

    const markMessageViewedIfNeeded = (msgId, senderUid) => {
        if (!isSystemChannelId(chatId) && senderUid !== auth.currentUser?.uid && !viewedMessagesInSession.has(msgId)) {
            viewedMessagesInSession.add(msgId);
            update(ref(db, `messages/${chatId}/${msgId}`), {
                [`viewedBy/${auth.currentUser.uid}`]: true
            }).catch(() => {});
        }
    };

    const attachLiveMessageListeners = () => {
        if (currentChatId !== chatId || openToken !== window._chatSwitchToken) return;

        const addedOff = onChildAdded(msgQuery, (snap) => {
            if (currentChatId !== chatId || openToken !== window._chatSwitchToken) return;
            const msgId = snap.key;
            const msgData = snap.val();
            if (!msgId || !msgData) return;

            clearChatSkeleton(cont);
            clearChatEmptyState(cont);

            const prevCached = cacheEntry.messages.get(msgId);
            cacheEntry.messages.set(msgId, msgData);

            const msgTs = Number(msgData.timestamp || 0);
            if (
                currentOldestMessageKey === null ||
                window.compareMessages(
                    { id: msgId, data: msgData },
                    { id: currentOldestMessageKey, data: { timestamp: currentOldestMessageTs } }
                ) < 0
            ) {
                currentOldestMessageKey = msgId;
                currentOldestMessageTs = msgTs;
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

            const shouldAutoScroll = !initialLoadDone || window.isUserNearBottom() || senderUid === auth.currentUser?.uid;
            const myUid = auth.currentUser?.uid;
            const isIncomingFromOther = Boolean(senderUid && senderUid !== myUid);

            if (!initialLoadDone || !isIncomingFromOther || window.isActivelyReadingChat(chatId)) {
                markMessageViewedIfNeeded(msgId, senderUid);
                if (initialLoadDone && isIncomingFromOther && window.isActivelyReadingChat(chatId)) {
                    window.markChatAsRead(chatId);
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
            const msgEl = buildMessageElement(msgId, msgData, isConsecutive);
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

            lastSenderId = senderUid;

            if (initialLoadDone && senderUid !== auth.currentUser?.uid) {
                window.playOrionSound('incoming');
            }

            if (shouldAutoScroll) {
                userPinnedToBottom = true;
                cacheEntry.scrollTop = null;
                unreadBelowCount = 0;
                cont.scrollTop = cont.scrollHeight;
                updateJumpToBottomButton(true);
            } else {
                unreadBelowCount++;
                updateJumpToBottomButton();
            }
            updateInputButtons();
        });
        window.registerChatCleanup(addedOff);

        const changedOff = onChildChanged(msgQuery, (snap) => {
            if (currentChatId !== chatId || openToken !== window._chatSwitchToken) return;
            cacheEntry.messages.set(snap.key, snap.val());
            const existingEl = cont.querySelector(`[data-msg-id="${snap.key}"]`);
            if (existingEl) {
                patchMessageElementInPlace(existingEl, snap.key, snap.val());
            }
        });
        window.registerChatCleanup(changedOff);

        const removedOff = onChildRemoved(msgQuery, async (snap) => {
            const removedId = snap.key;
            const activeChat = currentChatId;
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
            if (currentChatId !== activeChat || openToken !== window._chatSwitchToken) return;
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

        activeMessagesOff = () => {
            addedOff();
            changedOff();
            removedOff();
            cont.removeEventListener('scroll', onChatScroll);
        };
    };

    if (isCacheHit) {
        // Attach listeners strictly AFTER cache-hit DOM swap & scroll restoration
        attachLiveMessageListeners();
        try {
            const initialSnap = await get(msgQuery);
            if (currentChatId !== chatId || openToken !== window._chatSwitchToken) return;
            const serverKeys = new Set();
            const serverItems = [];
            initialSnap.forEach(child => {
                serverKeys.add(child.key);
                serverItems.push({ id: child.key, data: child.val() });
            });
            serverItems.sort(window.compareMessages);
            const oldestServerItem = serverItems[0] || null;
            hasMoreOlderMessages = cacheEntry.messages.size <= serverKeys.size
                ? initialSnap.size >= 60
                : Boolean(cacheEntry.hasMore);
            cacheEntry.hasMore = hasMoreOlderMessages;
            loadOlderBtn.style.display = hasMoreOlderMessages ? 'inline-flex' : 'none';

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
                        if (staleEl && !staleEl.classList.contains('msg-pending')) {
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
        return;
    }

    // Cache Miss: Wait for initial limitToLast(60) batch and render atomically in one DocumentFragment
    try {
        const initialSnap = await get(msgQuery);
        if (currentChatId !== chatId || openToken !== window._chatSwitchToken) return;

        const batch = [];
        initialSnap.forEach(child => {
            batch.push({ id: child.key, data: child.val() });
        });
        batch.sort(window.compareMessages);

        clearChatSkeleton(cont);

        hasMoreOlderMessages = batch.length >= 60;
        cacheEntry.hasMore = hasMoreOlderMessages;
        loadOlderBtn.style.display = hasMoreOlderMessages ? 'inline-flex' : 'none';

        if (batch.length === 0) {
            cont.replaceChildren(loadOlderBtn);
            showChatEmptyState(cont);
        } else {
            currentOldestMessageKey = batch[0].id;
            currentOldestMessageTs = Number(batch[0].data?.timestamp || 0);
            const frag = document.createDocumentFragment();
            frag.appendChild(loadOlderBtn);
            let prevSender = null;

            for (const item of batch) {
                const msgData = item.data;
                if (!item.id || !msgData) continue;
                cacheEntry.messages.set(item.id, msgData);
                const senderUid = msgData.sender_id || msgData.sender;
                markMessageViewedIfNeeded(item.id, senderUid);
                const el = buildMessageElement(item.id, msgData, Boolean(prevSender && prevSender === senderUid));
                prevSender = senderUid;
                lastSenderId = senderUid;
                frag.appendChild(el);
            }

            cont.replaceChildren(frag);
            cont.querySelectorAll('.msg-wrapper[data-msg-id]').forEach(el => window.updateMessageGrouping(el));
            window.syncDateDividers(cont);
        }
    } catch (err) {
        clearChatSkeleton(cont);
        console.warn('[Chat] Initial batch sync check error:', err);
    }

    if (currentChatId !== chatId || openToken !== window._chatSwitchToken) return;
    initialLoadDone = true;
    userPinnedToBottom = true;
    cacheEntry.scrollTop = null;
    unreadBelowCount = 0;
    cont.scrollTop = cont.scrollHeight;
    updateJumpToBottomButton(true);
    updateInputButtons();
    attachLiveMessageListeners();
}

// --- Invite Resolution, Live Member Count Sync, Card Renderer & Join Logic ---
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

    if (groupId) {
        const [groupSnap, groupChatsSnap] = await Promise.all([
            get(ref(db, `groups/${groupId}`)),
            get(query(ref(db, 'chats'), orderByChild('groupId'), equalTo(groupId)))
        ]);
        groupData = groupSnap.val() || null;
        groupChatsSnap.forEach(cSnap => {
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
            ? `<img src="${escapeHTML(safeJoinPic)}" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)" style="width:40px; height:40px; border-radius:12px; object-fit:cover; flex-shrink:0;">`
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
        console.warn('[JoinCard] Render error:', e);
        card.innerHTML = `<small style="opacity:0.5">Could not load invite.</small>`;
    }
}

function generateInviteLink(chatId, groupId = null) {
    const resolvedGroupId = groupId || allChatsStore.get(chatId)?.groupId || (currentChatId === chatId ? currentChatData?.groupId : null);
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
        console.error('[JoinGroup] Failed to join group:', err);
        showNotification("Failed to join group.", "error");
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

// Handle Chat Picture Selection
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

function attachLobbyCardListener(chatId, messageId, gameId, countBadge, joinBtn, inviteText, lobbyHeaderText) {
    if (!chatId || !gameId || !countBadge) return;
    const prevUnsub = activeLobbyCardUnsubs.get(messageId);
    if (typeof prevUnsub === 'function') prevUnsub();

    const unsub = onValue(ref(db, `games/${chatId}/${gameId}`), (snap) => {
        if (!countBadge.isConnected || currentChatId !== chatId) return;
        const gameData = snap.val();

        if (!gameData) {
            countBadge.innerHTML = `<span class="orion-ui-icon">${window.getOrionSvg('check', 13)}</span><span>Finished</span>`;
            countBadge.dataset.status = 'finished';
            countBadge.dataset.hasGameNode = '0';
            if (inviteText) inviteText.innerHTML = `<span class="orion-ui-icon">${window.getOrionSvg('flag', 14)}</span><span>GAME CLOSED</span>`;
            if (joinBtn) {
                joinBtn.disabled = true;
                joinBtn.innerText = 'Closed';
                joinBtn.className = 'glass-btn-secondary';
                joinBtn.onclick = null;
            }
            return;
        }

        countBadge.dataset.hasGameNode = '1';
        const status = gameData.status || 'lobby';
        const myUid = auth.currentUser?.uid;
        const inviteType = normalizeGameTypeKey(gameData.type || gameData.gameType);

        if (status === 'finished') {
            countBadge.innerHTML = `<span class="orion-ui-icon">${window.getOrionSvg('check', 13)}</span><span>Finished</span>`;
            countBadge.dataset.status = 'finished';
            if (inviteText) inviteText.innerHTML = lobbyHeaderText;
            if (joinBtn) {
                joinBtn.disabled = false;
                joinBtn.innerText = 'View Podium';
                joinBtn.className = 'glass-btn-secondary';
                joinBtn.onclick = (e) => {
                    e.stopPropagation();
                    openMatchPodiumView(gameId, chatId, gameData);
                };
            }
        } else if (isGameInProgressStatus(status)) {
            const lockedMap = gameData.lockedPlayers || gameData.players || {};
            const isInLocked = Boolean(myUid && (lockedMap[myUid] || gameData.players?.[myUid] || gameData.results?.[myUid]));
            const myFinished = Boolean(myUid && (gameData.results?.[myUid]?.finished || gameData.players?.[myUid]?.finished || gameData.players?.[myUid]?.finishedAt || lockedMap[myUid]?.finished));
            countBadge.innerHTML = `<span class="orion-ui-icon">${window.getOrionSvg('gamepad', 13)}</span><span>In Progress</span>`;
            countBadge.dataset.status = 'playing';
            if (inviteText) inviteText.innerHTML = lobbyHeaderText;
            if (joinBtn) {
                if (isInLocked && myFinished) {
                    joinBtn.disabled = false;
                    joinBtn.innerText = 'View Live Podium';
                    joinBtn.className = 'glass-btn-primary';
                    joinBtn.onclick = (e) => {
                        e.stopPropagation();
                        openMatchPodiumView(gameId, chatId, gameData);
                    };
                } else {
                    joinBtn.disabled = true;
                    joinBtn.innerText = 'In Progress';
                    joinBtn.className = 'glass-btn-secondary';
                    joinBtn.onclick = null;
                }
            }
        } else {
            const playerCount = Object.keys(gameData.players || {}).length;
            countBadge.innerHTML = `<span class="orion-ui-icon">${window.getOrionSvg('users', 13)}</span><span>${playerCount} in lobby</span>`;
            countBadge.dataset.status = 'lobby';
            if (inviteText) inviteText.innerHTML = lobbyHeaderText;
            if (joinBtn) {
                joinBtn.disabled = false;
                joinBtn.innerText = 'Join Game';
                joinBtn.className = 'glass-btn-primary';
                joinBtn.onclick = () => {
                    setupGameLobby(inviteType, gameId);
                };
            }
        }
    }, (err) => {
        console.warn('[Game] Lobby card listener error:', err);
    });

    activeLobbyCardUnsubs.set(messageId, unsub);
    window.registerChatCleanup(unsub);
}

function buildMessageTimestampHtml(msg) {
    const timeStr = formatSmartTimestamp(msg.timestamp);
    let viewCounterHtml = "";
    const isDM = !(currentChatData?.isGroup || currentChatData?.isChannel || isSystemChannelId(currentChatId));
    const viewCount = msg.viewedBy ? Object.keys(msg.viewedBy).length : (msg.views || 0);

    if (viewCount > 0) {
        if (isDM) {
            viewCounterHtml = `<span class="msg-views" title="Seen">${window.getOrionSvg('eye', 12)}</span>`;
        } else {
            viewCounterHtml = `<span class="msg-views" title="${viewCount} views">${window.getOrionSvg('eye', 12)}<span>${viewCount}</span></span>`;
        }
    }
    return `${msg.edited_at ? "Edited \u{2022} " : ""}${viewCounterHtml} ${timeStr}`;
}

function buildReactionsContainer(messageId, reactionsMap) {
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
                return name;
            } catch (_) {
                return "User";
            }
        })).then(resolvedNames => {
            tag.title = resolvedNames.join(", ");
        });

        if (String(rawEmoji).startsWith('stk_')) {
            const stickerId = String(rawEmoji).slice(4);
            const meta = window.stickersCache.get(stickerId) || stickerMetadataCache.get(stickerId);
            const rawStickerUrl = meta?.thumbnailStoragePath || meta?.storagePath;
            const url = window.toDisplayableDriveImageUrl(rawStickerUrl);
            if (url) {
                const img = document.createElement('img');
                img.className = 'reaction-sticker-img';
                img.src = url;
                img.alt = 'sticker';
                img.loading = 'lazy';
                img.referrerPolicy = 'no-referrer';
                img.setAttribute('referrerpolicy', 'no-referrer');
                img.onerror = () => window.handleDriveImgError(img, rawStickerUrl);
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
                        const resolvedUrl = window.toDisplayableDriveImageUrl(rawResolved);
                        if (resolvedUrl && placeholder.isConnected) {
                            const img = document.createElement('img');
                            img.className = 'reaction-sticker-img';
                            img.src = resolvedUrl;
                            img.alt = 'sticker';
                            img.loading = 'lazy';
                            img.referrerPolicy = 'no-referrer';
                            img.setAttribute('referrerpolicy', 'no-referrer');
                            img.onerror = () => window.handleDriveImgError(img, rawResolved);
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
            toggleReaction(messageId, rawEmoji);
        };
        reactionsCont.appendChild(tag);
    }

    return reactionsCont;
}

function syncReactionsContainerInPlace(container, messageId, reactionsMap) {
    if (!container) return;
    const existing = container.querySelector('.msg-reactions-container');
    const nextCont = buildReactionsContainer(messageId, reactionsMap);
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

function buildFormattedMessageHtml(msg, formattedOverride = null) {
    const formatted = formattedOverride || linkifyAndEmbed(msg.text);
    let htmlContent = formatted.html;

    if (msg.imageUrl && !formatted.imageUrls.includes(msg.imageUrl)) {
        formatted.imageUrls.push(msg.imageUrl);
    }
    if ((msg.imageUrl || msg.videoUrl || msg.fileUrl || msg.type === 'file') && (msg.text === msg.imageUrl || msg.text === msg.videoUrl || msg.text === msg.fileUrl || !msg.text)) {
        htmlContent = "";
    }

    if (currentChatMemberNames) {
        currentChatMemberNames.forEach((name) => {
            const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const mentionRegex = new RegExp(`@${escapedName}\\b`, 'g');
            htmlContent = htmlContent.replace(mentionRegex, `<span class="mention-pill">@${name}</span>`);
        });
    }
    htmlContent = htmlContent.replace(/@everyone\b/gi, `<span class="mention-pill">@everyone</span>`);
    return { htmlContent, formatted };
}

function isMessageCurrentlyPinned(messageId) {
    if (!currentChatData) return false;
    const pins = Array.isArray(currentChatData.pinnedMessages) ? currentChatData.pinnedMessages : [];
    if (pins.includes(messageId)) return true;
    return currentChatData.pinnedMessageId === messageId;
}

function createQuickActionSvg(pathHtml) {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${pathHtml}</svg>`;
}

function buildQuickActionsBar(messageId, msg, bubble, wrap, isMe) {
    const bar = document.createElement('div');
    bar.className = 'msg-quick-actions';

    // 1. React
    const reactBtn = document.createElement('button');
    reactBtn.type = 'button';
    reactBtn.title = 'React';
    reactBtn.setAttribute('aria-label', 'React');
    reactBtn.innerHTML = createQuickActionSvg('<circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/>');
    reactBtn.onclick = async (e) => {
        e.stopPropagation();
        window.closeTouchMessageActions();
        const picker = document.getElementById('emoji-picker');
        if (!picker) return;
        const isCurrentlyOpen = picker.style.display !== 'none' && window.getComputedStyle(picker).display !== 'none';
        const isSameMessage = activeReactionMessageId === messageId;
        if (isCurrentlyOpen && isSameMessage) {
            picker.style.display = 'none';
            activeReactionMessageId = null;
        } else {
            const pm = document.getElementById('plus-menu');
            if (pm) { pm.style.display = 'none'; pm.classList.add('hidden'); }
            activeReactionMessageId = messageId;
            if (typeof window.openEmojiPickerPanel === 'function') {
                await window.openEmojiPickerPanel(picker);
            } else {
                await renderEmojiPicker();
                picker.style.display = 'flex';
                picker.scrollTop = 0;
            }
        }
    };
    bar.appendChild(reactBtn);

    // 2. Reply
    const replyBtn = document.createElement('button');
    replyBtn.type = 'button';
    replyBtn.title = 'Reply';
    replyBtn.setAttribute('aria-label', 'Reply');
    replyBtn.innerHTML = createQuickActionSvg('<polyline points="9 17 4 12 9 7"/><path d="M20 18v-2a4 4 0 0 0-4-4H4"/>');
    replyBtn.onclick = (e) => {
        e.stopPropagation();
        window.closeTouchMessageActions();
        const replyText = bubble?._replyData?.text || msg.text || '';
        const senderName = msg.sender_name || bubble?.dataset?.senderName || 'User';
        replyToMessage(messageId, replyText, senderName);
        if (typeof window.positionReplyPreview === 'function') window.positionReplyPreview();
    };
    bar.appendChild(replyBtn);

    // 3. Copy (if message has text and is not a poll/sticker)
    const canCopy = !msg.poll && !msg.stickerId && typeof msg.text === 'string' && msg.text.trim().length > 0;
    if (canCopy) {
        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.title = 'Copy';
        copyBtn.setAttribute('aria-label', 'Copy message');
        copyBtn.innerHTML = createQuickActionSvg('<rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>');
        copyBtn.onclick = (e) => {
            e.stopPropagation();
            window.closeTouchMessageActions();
            window.copyMessageText(msg.text);
        };
        bar.appendChild(copyBtn);
    }

    // 4. Edit (own text/media non-poll, non-sticker messages)
    const canEdit = isMe && !msg.poll && !msg.stickerId;
    if (canEdit) {
        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.title = 'Edit';
        editBtn.setAttribute('aria-label', 'Edit message');
        editBtn.innerHTML = createQuickActionSvg('<path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>');
        editBtn.onclick = (e) => {
            e.stopPropagation();
            window.closeTouchMessageActions();
            editMessage(messageId, bubble?._replyData?.text || msg.text || '');
        };
        bar.appendChild(editBtn);
    }

    // 5. Pin / Unpin (only if current user can pin)
    if (canCurrentUserPin()) {
        const isPinned = isMessageCurrentlyPinned(messageId);
        const pinBtn = document.createElement('button');
        pinBtn.type = 'button';
        pinBtn.title = isPinned ? 'Unpin' : 'Pin';
        pinBtn.setAttribute('aria-label', isPinned ? 'Unpin message' : 'Pin message');
        pinBtn.innerHTML = createQuickActionSvg('<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>');
        pinBtn.onclick = (e) => {
            e.stopPropagation();
            window.closeTouchMessageActions();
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
        deleteBtn.className = 'danger-action';
        deleteBtn.title = 'Delete';
        deleteBtn.setAttribute('aria-label', 'Delete message');
        deleteBtn.innerHTML = createQuickActionSvg('<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>');
        deleteBtn.onclick = (e) => {
            e.stopPropagation();
            window.closeTouchMessageActions();
            deleteMessage(messageId);
        };
        bar.appendChild(deleteBtn);
    }

    return bar;
}

function createMessageAvatarNode(senderUid, isSystem = false) {
    const avatarCol = document.createElement('div');
    avatarCol.className = 'msg-avatar-col';
    if (isSystem) {
        avatarCol.innerHTML = `<div class="msg-avatar-fallback system-avatar" style="background: rgba(56, 189, 248, 0.2); color: #38bdf8; display: flex; align-items: center; justify-content: center; border-radius: 50%; width: 28px; height: 28px;">${window.getOrionSvg('shield', 15)}</div>`;
        return avatarCol;
    }
    const avatarWrap = document.createElement('div');
    avatarWrap.className = 'avatar-wrap';

    const rawPfp = currentChatMemberPics.get(senderUid);
    const pfp = rawPfp ? window.toDisplayableDriveImageUrl(rawPfp) : '';
    if (pfp) {
        const img = document.createElement('img');
        img.src = pfp;
        img.loading = 'lazy';
        img.decoding = 'async';
        img.referrerPolicy = 'no-referrer';
        img.setAttribute('referrerpolicy', 'no-referrer');
        img.onerror = () => window.handleDriveImgError(img, rawPfp);
        img.className = 'msg-avatar-img';
        img.onclick = (e) => {
            e.stopPropagation();
            showUserProfile(senderUid, currentChatId, currentChatCreatorId);
        };
        avatarWrap.appendChild(img);
    } else {
        const fallback = document.createElement('div');
        fallback.className = 'msg-avatar-fallback';
        fallback.innerHTML = window.getOrionSvg('user', 16);
        fallback.onclick = (e) => {
            e.stopPropagation();
            showUserProfile(senderUid, currentChatId, currentChatCreatorId);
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
        wrap.appendChild(buildQuickActionsBar(messageId, msg, bubble, wrap, isMe));
    }

    const avatarCol = createMessageAvatarNode(senderUid, isSystem);

    const contentCol = document.createElement('div');
    contentCol.className = 'msg-content-col';

    const header = document.createElement('div');
    header.className = 'msg-header';

    const author = createAuthorElement(msg, () => showUserProfile(senderUid, currentChatId, currentChatCreatorId));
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

function buildMessageElement(messageId, msg, isConsecutive = false) {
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

    const isMe = senderUid === auth.currentUser?.uid;
    const isSystem = senderUid === 'system' || msg.type === 'system';
    const myName = document.getElementById('current-user-name')?.innerText || '';
    const escapedMyName = myName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const myMentionRegex = myName ? new RegExp(`@${escapedMyName}\\b`, 'i') : null;
    const everyoneMentionRegex = /@everyone\b/i;
    const isUserMentioned = !isMe && msg.text && ((myMentionRegex && myMentionRegex.test(msg.text)) || everyoneMentionRegex.test(msg.text));

    if (msg.poll) {
        return populatePollMessageElement(wrap, msg, isConsecutive, messageId, isMe, isUserMentioned);
    }

    if (msg.stickerId) {
        return populateStickerMessageElement(wrap, msg, isConsecutive, messageId, isMe, isUserMentioned);
    }

    if (isSystem) {
        wrap.className = 'msg-wrapper system-msg';
    } else {
        wrap.className = isMe ? 'msg-wrapper sent' : 'msg-wrapper rcv';
        if (isConsecutive) wrap.classList.add('consecutive');
        if (isUserMentioned) wrap.classList.add('user-mentioned');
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
        text: msg.text || replyFallbackText,
        senderName: msg.sender_name || (isMe ? (auth.currentUser?.displayName || 'You') : 'User')
    };

    // Game Invite Link
    if (msg.gameInvite || msg.isGameInvite) {
        bubble.classList.add('game-invite-bubble');
        const inviteType = normalizeGameTypeKey(msg.gameType || msg.type);
        const msgGameId = msg.gameId || null;
        const lobbyHeaderText = inviteType === 'wordle'
            ? `<span class="orion-ui-icon">${window.getOrionSvg('fileText', 14)}</span><span>WORD RUSH LOBBY</span>`
            : (inviteType === 'doodle'
                ? `<span class="orion-ui-icon">${window.getOrionSvg('palette', 14)}</span><span>DOODLE DASH LOBBY</span>`
                : (inviteType === 'spy'
                    ? `<span class="orion-ui-icon">${window.getOrionSvg('search', 14)}</span><span>SPY LOBBY</span>`
                    : `<span class="orion-ui-icon">${window.getOrionSvg('flag', 14)}</span><span>WORLD FLAGS LOBBY</span>`));

        const inviteText = document.createElement('div');
        inviteText.className = 'lobby-invite-title';
        inviteText.style.cssText = 'font-weight:700; display:flex; align-items:center; gap:6px;';
        inviteText.innerHTML = msg.expired
            ? `<span class="orion-ui-icon">${window.getOrionSvg('flag', 14)}</span><span>GAME CLOSED</span>`
            : lobbyHeaderText;
        bubble.appendChild(inviteText);

        let countBadge = null;
        if (msgGameId) {
            countBadge = document.createElement('span');
            countBadge.className = 'lobby-player-count';
            countBadge.style.cssText = 'display:inline-flex; align-items:center; gap:5px;';
            countBadge.dataset.gameId = msgGameId;
            countBadge.innerHTML = msg.expired
                ? `<span class="orion-ui-icon">${window.getOrionSvg('check', 13)}</span><span>Finished</span>`
                : `<span class="orion-ui-icon">${window.getOrionSvg('users', 13)}</span><span>1 in lobby</span>`;
            bubble.appendChild(countBadge);
        }

        const joinBtn = document.createElement('button');
        joinBtn.className = msg.expired ? 'glass-btn-secondary' : 'glass-btn-primary';
        joinBtn.style.marginTop = '10px';
        joinBtn.style.display = 'block';
        joinBtn.innerText = msg.expired ? 'Closed' : 'Join Game';
        joinBtn.disabled = !!msg.expired;
        joinBtn.onclick = () => {
            if (joinBtn.disabled) return;
            if (!msgGameId) {
                showNotification('This game lobby has expired.', 'info');
                return;
            }
            setupGameLobby(inviteType, msgGameId);
        };
        bubble.appendChild(joinBtn);

        if (msgGameId && currentChatId && !isSystemChannelId(currentChatId) && countBadge) {
            attachLobbyCardListener(currentChatId, messageId, msgGameId, countBadge, joinBtn, inviteText, lobbyHeaderText);
            bubble.style.cursor = 'pointer';
            bubble.onclick = (e) => {
                if (e.target && e.target.closest && e.target.closest('button')) return;
                if (joinBtn && !joinBtn.disabled && typeof joinBtn.onclick === 'function') {
                    joinBtn.onclick(e);
                }
            };
        }
    }

    // Quoted reply
    if (msg.reply_to) {
        const quote = document.createElement('div');
        quote.className = 'reply-quote';

        const displayReplyText = msg.reply_to.text.startsWith('data:image/') ? "Image" : formatChatPreviewText(msg.reply_to.text);
        const replyLimit = 35;
        const truncatedText = displayReplyText.length > replyLimit
            ? displayReplyText.substring(0, replyLimit) + "..."
            : displayReplyText;

        quote.innerHTML = `
            <strong>${escapeHTML(msg.reply_to.name)}</strong>
            <div>${escapeHTML(truncatedText)}</div>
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

    const reactionsCont = buildReactionsContainer(messageId, msg.reactions);
    if (reactionsCont) {
        msgContent.appendChild(reactionsCont);
    }

    const { htmlContent, formatted } = buildFormattedMessageHtml(msg);
    const hasMediaAttachment = Boolean(formatted.imageUrls.length > 0 || msg.videoUrl || msg.fileUrl || msg.type === 'file');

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

    formatted.imageUrls.forEach(url => {
        const imgWrap = document.createElement('div');
        imgWrap.className = 'image-embed-wrapper';
        imgWrap.style.borderRadius = '10px';
        imgWrap.style.display = 'flex';
        imgWrap.style.alignItems = 'center';
        imgWrap.style.justifyContent = 'center';
        const displayUrl = window.toDisplayableDriveImageUrl(url);
        const img = document.createElement('img');
        img.src = displayUrl;
        img.className = 'chat-embedded-image';
        img.loading = 'lazy';
        img.decoding = 'async';
        img.referrerPolicy = 'no-referrer';
        img.setAttribute('referrerpolicy', 'no-referrer');
        img.alt = 'Shared image';
        img.onclick = (e) => {
            e.stopPropagation();
            const modal = document.getElementById('image-viewer-modal');
            const modalImg = document.getElementById('viewer-main-img');
            const senderNameEl = document.getElementById('viewer-sender-name');

            if (modal && modalImg && senderNameEl) {
                modalImg.referrerPolicy = 'no-referrer';
                modalImg.setAttribute('referrerpolicy', 'no-referrer');
                modalImg.dataset.driveFallbackTried = '';
                modalImg.onerror = () => window.handleDriveImgError(modalImg, url);
                modalImg.src = img.src;
                senderNameEl.textContent = msg.sender_name || msg.senderName || (isMe ? 'You' : 'Photo');
                window.currentViewingImage = img.src;
                if (typeof window.resetLightboxZoom === 'function') window.resetLightboxZoom(false);
                modal.classList.remove('hidden');
            } else {
                openImageLightbox(url);
            }
        };
        const markLoaded = () => {
            img.classList.add('img-loaded');
            if (cont && (userPinnedToBottom || window.isUserNearBottom())) {
                cont.scrollTop = cont.scrollHeight;
            }
        };
        img.onload = markLoaded;
        img.onerror = () => {
            if (!img.dataset.driveFallbackTried && window.extractDriveFileId(url)) {
                window.handleDriveImgError(img, url);
                return;
            }
            img.classList.add('img-loaded');
        };
        if (img.complete && img.naturalWidth > 0) {
            markLoaded();
        }
        imgWrap.appendChild(img);
        msgContent.appendChild(imgWrap);
    });

    if (msg.videoUrl) {
        const vidId = window.extractDriveFileId(msg.videoUrl) || (() => {
            const m = msg.videoUrl.match(/[?&]id=([^&]+)/) || msg.videoUrl.match(/\/d\/([a-zA-Z0-9_-]+)/);
            return m ? m[1] : null;
        })();
        const directVideoUrl = window.toDirectDriveVideoUrl(msg.videoUrl);
        const previewIframeUrl = vidId ? `https://drive.google.com/file/d/${vidId}/preview` : null;

        const videoWrap = document.createElement('div');
        videoWrap.className = 'chat-video-wrapper';

        const videoEl = document.createElement('video');
        videoEl.className = 'chat-video-player';
        videoEl.src = directVideoUrl;
        videoEl.controls = true;
        videoEl.playsInline = true;
        videoEl.setAttribute('playsinline', '');
        videoEl.preload = 'metadata';
        videoEl.addEventListener('click', (e) => e.stopPropagation());

        let fellBackToPreview = false;
        videoEl.onerror = () => {
            if (fellBackToPreview || !previewIframeUrl) return;
            fellBackToPreview = true;
            videoWrap.className = 'drive-video-wrapper';
            videoWrap.innerHTML = `<iframe src="${previewIframeUrl}" referrerpolicy="no-referrer" allowfullscreen></iframe>`;
        };

        videoWrap.appendChild(videoEl);

        msgContent.appendChild(videoWrap);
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
        fileCard.className = 'chat-file-card';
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

    if (htmlContent || (!hasMediaAttachment && !formatted.youtubeId && !formatted.tiktokId && !formatted.tiktokShort && !formatted.instagramId && formatted.joinChatIds.length === 0)) {
        const textNode = document.createElement('div');
        textNode.className = hasMediaAttachment ? 'msg-text-body msg-media-caption' : 'msg-text-body';
        textNode.innerHTML = htmlContent;
        const firstEmbed = !hasMediaAttachment
            ? msgContent.querySelector('.image-embed-wrapper, .chat-video-wrapper, .drive-video-wrapper, .chat-file-card, .channel-update-card')
            : null;
        msgContent.insertBefore(textNode, firstEmbed || null);
    }

    if (formatted.youtubeId) {
        const ytWrap = document.createElement('div');
        ytWrap.className = 'yt-embed-wrapper';
        ytWrap.innerHTML = `
            <iframe
                src="https://www.youtube.com/embed/${formatted.youtubeId}"
                style="border:0;"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                referrerpolicy="strict-origin-when-cross-origin"
                allowfullscreen>
            </iframe>
        `;
        msgContent.appendChild(ytWrap);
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
    const existingQuickBar = wrap.querySelector('.msg-quick-actions');
    const patchBubble = wrap.querySelector('.msg-bubble');
    if (existingQuickBar && !isSysPatch) {
        existingQuickBar.replaceWith(buildQuickActionsBar(messageId, msg, patchBubble, wrap, isMePatch));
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
        syncReactionsContainerInPlace(bubble, messageId, msg.reactions);
        return;
    }

    const msgContent = wrap.querySelector('.msg-content');
    syncReactionsContainerInPlace(msgContent, messageId, msg.reactions);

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
        const { htmlContent, formatted } = buildFormattedMessageHtml(msg);
        const hasMediaAttachment = Boolean(formatted.imageUrls.length > 0 || msg.videoUrl || msg.fileUrl || msg.type === 'file');
        let textNode = msgContent.querySelector('.msg-text-body');
        const shouldShowText = Boolean(htmlContent || (!hasMediaAttachment && !formatted.youtubeId && !formatted.tiktokId && !formatted.tiktokShort && !formatted.instagramId && formatted.joinChatIds.length === 0));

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
        wrap.dataset.textValue = newText;
    }

    if (msg.expired && (msg.gameInvite || msg.isGameInvite)) {
        const countBadge = wrap.querySelector('.lobby-player-count');
        if (countBadge?.dataset.hasGameNode !== '1') {
            const titleEl = wrap.querySelector('.lobby-invite-title');
            if (titleEl) titleEl.innerHTML = `<span class="orion-ui-icon">${window.getOrionSvg('flag', 14)}</span><span>GAME CLOSED</span>`;
            if (countBadge) countBadge.innerHTML = `<span class="orion-ui-icon">${window.getOrionSvg('check', 13)}</span><span>Finished</span>`;
            const joinBtn = wrap.querySelector('button');
            if (joinBtn) {
                joinBtn.disabled = true;
                joinBtn.innerText = 'Closed';
                joinBtn.className = 'glass-btn-secondary';
            }
        }
    }
}

function renderMessage(msg, isConsecutive = false, messageId) {
    const existing = document.getElementById(`msg-${messageId}`);
    if (existing) {
        patchMessageElementInPlace(existing, messageId, msg);
        return existing;
    }
    const el = buildMessageElement(messageId, msg, isConsecutive);
    const cont = document.getElementById('messages-container');
    if (cont) {
        window.insertMessageInOrder(cont, el);
        window.updateMessageGrouping(el);
        if (el.nextElementSibling && el.nextElementSibling.dataset?.msgId) {
            window.updateMessageGrouping(el.nextElementSibling);
        }
        window.syncDateDividers(cont);
    }
    return el;
}

function getPollTotalVotes(pollData) {
    return Object.values(pollData?.options || {}).reduce((sum, opt) => {
        return sum + (opt?.votes ? Object.keys(opt.votes).length : 0);
    }, 0);
}

function buildPollOptionInnerHtml(opt, percent, hasVoted) {
    return `
        <div class="orion-poll-bar" style="width: ${percent}%;"></div>
        <div class="orion-poll-option-content">
            <span class="orion-poll-label">
                ${hasVoted ? '<span class="orion-poll-check" aria-hidden="true">✓</span>' : ''}
                <span>${escapeHTML(opt?.text || '')}</span>
            </span>
            <span class="orion-poll-pct">${percent}%</span>
        </div>
    `;
}

function createPollCardElement(messageId, pollData) {
    const totalVotes = getPollTotalVotes(pollData);
    const card = document.createElement('div');
    card.className = 'orion-poll-card';

    const header = document.createElement('div');
    header.className = 'orion-poll-header';
    header.innerHTML = `
        <span class="orion-poll-badge">POLL</span>
        <span class="orion-poll-total">${totalVotes} ${totalVotes === 1 ? 'vote' : 'votes'}</span>
    `;
    card.appendChild(header);

    const question = document.createElement('div');
    question.className = 'orion-poll-question';
    question.textContent = pollData?.question || '';
    card.appendChild(question);

    const optionsWrap = document.createElement('div');
    optionsWrap.className = 'orion-poll-options';

    (pollData?.options || []).forEach((opt, idx) => {
        const voteCount = opt?.votes ? Object.keys(opt.votes).length : 0;
        const percent = totalVotes > 0 ? Math.round((voteCount / totalVotes) * 100) : 0;
        const hasVoted = Boolean(opt?.votes && opt.votes[auth.currentUser?.uid]);

        const optBtn = document.createElement('button');
        optBtn.type = 'button';
        optBtn.className = hasVoted ? 'orion-poll-option voted' : 'orion-poll-option';
        optBtn.innerHTML = buildPollOptionInnerHtml(opt, percent, hasVoted);
        optBtn.onclick = (e) => {
            e.stopPropagation();
            togglePollVote(messageId, idx);
        };
        optionsWrap.appendChild(optBtn);
    });
    card.appendChild(optionsWrap);

    const footer = document.createElement('div');
    footer.className = 'orion-poll-footer';
    const viewResultsBtn = document.createElement('button');
    viewResultsBtn.type = 'button';
    viewResultsBtn.className = 'orion-poll-results-btn';
    viewResultsBtn.textContent = 'View Results';
    viewResultsBtn.onclick = (e) => {
        e.stopPropagation();
        openPollResultsModal(messageId, pollData);
    };
    footer.appendChild(viewResultsBtn);
    card.appendChild(footer);

    return card;
}

function patchPollCardInPlace(card, messageId, pollData) {
    if (!card || !pollData) return;
    const totalVotes = getPollTotalVotes(pollData);

    const totalEl = card.querySelector('.orion-poll-total');
    if (totalEl) {
        totalEl.textContent = `${totalVotes} ${totalVotes === 1 ? 'vote' : 'votes'}`;
    }

    const questionEl = card.querySelector('.orion-poll-question');
    if (questionEl) {
        questionEl.textContent = pollData.question || '';
        if (window.twemoji) twemoji.parse(questionEl);
    }

    const optionBtns = card.querySelectorAll('.orion-poll-option');
    const optionsList = pollData.options || [];

    if (optionBtns.length !== optionsList.length) {
        card.replaceWith(createPollCardElement(messageId, pollData));
        return;
    }

    optionsList.forEach((opt, idx) => {
        const optBtn = optionBtns[idx];
        const voteCount = opt?.votes ? Object.keys(opt.votes).length : 0;
        const percent = totalVotes > 0 ? Math.round((voteCount / totalVotes) * 100) : 0;
        const hasVoted = Boolean(opt?.votes && opt.votes[auth.currentUser?.uid]);

        optBtn.classList.toggle('voted', hasVoted);

        const barEl = optBtn.querySelector('.orion-poll-bar');
        if (barEl) barEl.style.width = `${percent}%`;

        const labelEl = optBtn.querySelector('.orion-poll-label');
        if (labelEl) {
            labelEl.innerHTML = `${hasVoted ? '<span class="orion-poll-check" aria-hidden="true">✓</span>' : ''}<span>${escapeHTML(opt?.text || '')}</span>`;
            if (window.twemoji) twemoji.parse(labelEl);
        }

        const pctEl = optBtn.querySelector('.orion-poll-pct');
        if (pctEl) pctEl.textContent = `${percent}%`;

        optBtn.onclick = (e) => {
            e.stopPropagation();
            togglePollVote(messageId, idx);
        };
    });

    const viewResultsBtn = card.querySelector('.orion-poll-results-btn');
    if (viewResultsBtn) {
        viewResultsBtn.onclick = (e) => {
            e.stopPropagation();
            openPollResultsModal(messageId, pollData);
        };
    }
}

function populatePollMessageElement(wrap, msg, isConsecutive, messageId, isMe, isUserMentioned) {
    wrap.className = (isMe ? 'msg-wrapper sent' : 'msg-wrapper rcv') + ' poll-msg';
    if (isConsecutive) wrap.classList.add('consecutive');
    if (isUserMentioned) wrap.classList.add('user-mentioned');

    const bubble = document.createElement('div');
    bubble.className = 'msg-bubble poll-bubble';
    bubble.dataset.messageId = messageId;
    bubble.dataset.senderName = msg.sender_name || (isMe ? (auth.currentUser?.displayName || 'You') : 'User');
    bubble._replyData = {
        messageId,
        text: msg.poll?.question ? `[Poll: ${msg.poll.question}]` : '[Poll]',
        senderName: msg.sender_name || (isMe ? (auth.currentUser?.displayName || 'You') : 'User')
    };

    bubble.appendChild(createPollCardElement(messageId, msg.poll));
    attachTouchQuickActionsToggle(bubble, wrap);

    const senderUid = msg.sender_id || msg.sender || msg.senderId || '';
    assembleMessageWrapper(wrap, {
        messageId,
        msg,
        senderUid,
        isMe,
        isSystem: false,
        bubble
    });

    if (window.twemoji) twemoji.parse(wrap);
    return wrap;
}

async function openPollResultsModal(messageId, pollData) {
    const modal = document.getElementById('poll-results-modal');
    const questionElem = document.getElementById('poll-results-question');
    const totalBadge = document.getElementById('poll-results-total-badge');
    const optionsContainer = document.getElementById('poll-results-options-container');

    if (!modal || !questionElem || !optionsContainer) {
        console.error("Poll results modal elements not found.");
        return;
    }

    let resolvedPoll = window.chatMessageCache?.get(currentChatId)?.messages?.get(messageId)?.poll || pollData;
    if (currentChatId && messageId) {
        try {
            const msgBasePath = getChatMessagesBasePath(currentChatId);
    if (!msgBasePath) return;
    const liveSnap = await get(ref(db, `${msgBasePath}/${messageId}`));
            if (liveSnap.exists()) {
                const liveMsg = liveSnap.val();
                if (liveMsg) {
                    const cacheEntry = window.chatMessageCache?.get(currentChatId);
                    if (cacheEntry?.messages) {
                        cacheEntry.messages.set(messageId, liveMsg);
                    }
                    if (liveMsg.poll) {
                        resolvedPoll = liveMsg.poll;
                        window.patchPollElementInPlace(messageId, liveMsg);
                    }
                }
            }
        } catch (_) {}
    }
    if (!resolvedPoll) return;

    const totalVotes = getPollTotalVotes(resolvedPoll);
    questionElem.textContent = resolvedPoll?.question || '';
    if (totalBadge) {
        totalBadge.textContent = `${totalVotes} total ${totalVotes === 1 ? 'vote' : 'votes'}`;
    }
    optionsContainer.innerHTML = '';

    const allVoterUids = new Set();
    Object.values(resolvedPoll?.options || {}).forEach(opt => {
        if (opt?.votes) {
            Object.keys(opt.votes).forEach(uid => allVoterUids.add(uid));
        }
    });

    // Resolve all voter names and avatars in parallel
    const voterProfilesMap = new Map();
    await Promise.all(Array.from(allVoterUids).map(async (uid) => {
        const cachedName = currentChatMemberNames.get(uid);
        const cachedPic = currentChatMemberPics.get(uid);
        if (cachedName && cachedPic !== undefined) {
            voterProfilesMap.set(uid, { name: cachedName, pic: cachedPic });
            return;
        }
        try {
            const uSnap = await get(ref(db, `users/${uid}`));
            const uData = uSnap.val() || {};
            const name = cachedName || getDisplayName(uData) || 'Unknown User';
            const pic = cachedPic || uData.profilePic || '';
            currentChatMemberNames.set(uid, name);
            if (pic) currentChatMemberPics.set(uid, pic);
            voterProfilesMap.set(uid, { name, pic });
        } catch (_) {
            voterProfilesMap.set(uid, { name: cachedName || 'Unknown User', pic: cachedPic || '' });
        }
    }));

    Object.values(resolvedPoll?.options || {}).forEach((opt) => {
        const voterUids = opt?.votes ? Object.keys(opt.votes) : [];
        const voteCount = voterUids.length;
        const percent = totalVotes > 0 ? Math.round((voteCount / totalVotes) * 100) : 0;

        const group = document.createElement('div');
        group.className = 'poll-result-group';

        const topRow = document.createElement('div');
        topRow.className = 'poll-result-top';
        topRow.innerHTML = `
            <span class="poll-result-option-label">${escapeHTML(opt?.text || '')}</span>
            <span class="poll-result-stat">${voteCount} ${voteCount === 1 ? 'vote' : 'votes'} · ${percent}%</span>
        `;
        group.appendChild(topRow);

        const track = document.createElement('div');
        track.className = 'poll-result-track';
        track.innerHTML = `<div class="poll-result-fill" style="width: ${percent}%;"></div>`;
        group.appendChild(track);

        const chipsWrap = document.createElement('div');
        chipsWrap.className = 'poll-voter-chips';

        if (voterUids.length > 0) {
            voterUids.forEach((uid) => {
                const profile = voterProfilesMap.get(uid) || { name: 'Unknown User', pic: '' };
                const truncatedName = String(profile.name || 'Unknown User').substring(0, 15);
                const initial = truncatedName.trim().charAt(0).toUpperCase() || '?';

                const chip = document.createElement('span');
                chip.className = 'poll-voter-chip';

                if (profile.pic) {
                    const img = document.createElement('img');
                    img.src = profile.pic;
                    img.alt = truncatedName;
                    img.className = 'poll-voter-avatar';
                    img.loading = 'lazy';
                    chip.appendChild(img);
                } else {
                    const fallback = document.createElement('span');
                    fallback.className = 'poll-voter-avatar-fallback';
                    fallback.textContent = initial;
                    chip.appendChild(fallback);
                }

                const nameSpan = document.createElement('span');
                nameSpan.className = 'poll-voter-name';
                nameSpan.textContent = truncatedName;
                chip.appendChild(nameSpan);

                chipsWrap.appendChild(chip);
            });
        } else {
            const noVotes = document.createElement('span');
            noVotes.className = 'poll-no-votes';
            noVotes.textContent = 'No votes yet';
            chipsWrap.appendChild(noVotes);
        }

        group.appendChild(chipsWrap);
        optionsContainer.appendChild(group);
    });

    if (window.twemoji) {
        twemoji.parse(questionElem);
        twemoji.parse(optionsContainer);
    }

    if (typeof openAnimatedModal === 'function') {
        openAnimatedModal(modal);
    } else {
        modal.style.display = 'flex';
    }
}

document.getElementById('close-poll-results-modal').onclick = () => {
    closeAnimatedModal(document.getElementById('poll-results-modal'));
};

async function togglePollVote(messageId, optionIndex) {
    const targetChatId = currentChatId;
    if (!targetChatId || !auth.currentUser) return;
    const myUid = auth.currentUser.uid;
    const msgBasePath = getChatMessagesBasePath(targetChatId, myUid);
    if (!msgBasePath) return;
    const optionsRef = ref(db, `${msgBasePath}/${messageId}/poll/options`);

    const snap = await get(optionsRef);
    const rawOptions = snap.val();
    if (!rawOptions) return;

    const updates = {};
    const optEntries = Array.isArray(rawOptions)
        ? rawOptions.map((opt, idx) => [idx, opt])
        : Object.entries(rawOptions);
    const nextOptions = Array.isArray(rawOptions)
        ? rawOptions.map(o => ({ ...o, votes: { ...(o?.votes || {}) } }))
        : { ...rawOptions };

    optEntries.forEach(([key, opt]) => {
        const idx = Number(key);
        const currentlyVoted = Boolean(opt?.votes && opt.votes[myUid]);
        if (idx === optionIndex) {
            updates[`${key}/votes/${myUid}`] = currentlyVoted ? null : true;
            if (!nextOptions[key]) nextOptions[key] = { ...opt, votes: {} };
            nextOptions[key].votes = { ...(nextOptions[key].votes || {}) };
            if (currentlyVoted) delete nextOptions[key].votes[myUid];
            else nextOptions[key].votes[myUid] = true;
        } else {
            updates[`${key}/votes/${myUid}`] = null;
            if (nextOptions[key]?.votes) {
                nextOptions[key].votes = { ...nextOptions[key].votes };
                delete nextOptions[key].votes[myUid];
            }
        }
    });

    const cacheEntry = window.chatMessageCache.get(targetChatId);
    const cachedMsg = cacheEntry?.messages?.get(messageId);
    if (cachedMsg && currentChatId === targetChatId) {
        const optimisticMsg = {
            ...cachedMsg,
            poll: { ...(cachedMsg.poll || {}), options: nextOptions }
        };
        cacheEntry.messages.set(messageId, optimisticMsg);
        window.patchPollElementInPlace(messageId, optimisticMsg);
    }

    await update(optionsRef, updates);

    try {
        const updatedSnap = await get(ref(db, `${msgBasePath}/${messageId}`));
        if (updatedSnap.exists() && currentChatId === targetChatId) {
            const updatedData = updatedSnap.val();
            if (cacheEntry?.messages) {
                cacheEntry.messages.set(messageId, updatedData);
            }
            window.patchPollElementInPlace(messageId, updatedData);
        }
    } catch (_) {}
}

function populateStickerMessageElement(wrap, msg, isConsecutive, messageId, isMe, isUserMentioned) {
    const cont = document.getElementById('messages-container');

    wrap.className = (isMe ? 'msg-wrapper sent' : 'msg-wrapper rcv') + ' sticker-msg';
    if (isConsecutive) wrap.classList.add('consecutive');
    if (isUserMentioned) wrap.classList.add('user-mentioned');

    const bubble = document.createElement('div');
    bubble.className = 'msg-bubble sticker-bubble';
    bubble.dataset.messageId = messageId;
    bubble.dataset.senderName = msg.sender_name || (isMe ? (auth.currentUser?.displayName || 'You') : 'User');
    bubble._replyData = {
        messageId,
        text: '[Sticker]',
        senderName: msg.sender_name || (isMe ? (auth.currentUser?.displayName || 'You') : 'User')
    };

    const renderStickerContent = (stickerMeta) => {
        const resolvedRaw = msg.stickerUrl || stickerMeta?.url || stickerMeta?.storagePath || '';
        if (resolvedRaw) {
            const isAnimatedGif = Boolean(
                msg.stickerIsGif ||
                stickerMeta?.isGif ||
                /\.gif(?:[?#]|$)/i.test(resolvedRaw)
            );
            const stickerUrl = isAnimatedGif
                ? window.toDisplayableDriveImageUrl(resolvedRaw)
                : window.toDisplayableDriveImageUrl(resolvedRaw, 420);
            const stickerImg = document.createElement('img');
            stickerImg.src = stickerUrl;
            stickerImg.alt = getStickerDisplayName(stickerMeta);
            stickerImg.className = 'chat-sticker sticker-img';
            stickerImg.loading = 'lazy';
            stickerImg.decoding = 'async';
            stickerImg.referrerPolicy = 'no-referrer';
            stickerImg.setAttribute('referrerpolicy', 'no-referrer');
            stickerImg.onerror = () => window.handleDriveImgError(stickerImg, resolvedRaw, isAnimatedGif ? null : 420);
            stickerImg.onload = () => {
                if (cont && (userPinnedToBottom || window.isUserNearBottom())) {
                    cont.scrollTop = cont.scrollHeight;
                }
            };
            stickerImg.onclick = (e) => {
                e.stopPropagation();
                openStickerPackPreview(msg.stickerId, msg.packId || stickerMeta?.packId || null, resolvedRaw);
            };
            bubble.insertBefore(stickerImg, bubble.firstChild);
        } else {
            const fallback = document.createElement('span');
            fallback.innerText = "[Sticker not found]";
            bubble.insertBefore(fallback, bubble.firstChild);
        }
    };

    if (msg.stickerUrl || stickerMetadataCache.has(msg.stickerId)) {
        renderStickerContent(stickerMetadataCache.get(msg.stickerId) || null);
    } else if (msg.packId) {
        get(ref(db, `sticker_packs/${msg.packId}/stickers/${msg.stickerId}`)).then(snap => {
            const s = snap.val() || null;
            if (s && s.url) {
                const meta = { stickerId: msg.stickerId, packId: msg.packId, url: s.url, storagePath: s.url, thumbnailStoragePath: s.url };
                stickerMetadataCache.set(msg.stickerId, meta);
                if (wrap.isConnected) renderStickerContent(meta);
            } else {
                if (wrap.isConnected) renderStickerContent(null);
            }
        }).catch(() => {
            if (wrap.isConnected) renderStickerContent(null);
        });
    } else {
        get(ref(db, `sticker_metadata/${msg.stickerId}`)).then(snap => {
            const meta = snap.val() || null;
            if (meta) stickerMetadataCache.set(msg.stickerId, meta);
            if (wrap.isConnected) renderStickerContent(meta);
        }).catch(() => {
            if (wrap.isConnected) renderStickerContent(null);
        });
    }

    if ((msg.sender_id || msg.sender) !== 'system' && msg.type !== 'system') {
        attachTouchQuickActionsToggle(bubble, wrap);
    }
    syncReactionsContainerInPlace(bubble, messageId, msg.reactions);

    const senderUid = msg.sender_id || msg.sender || msg.senderId || '';
    const isSystem = senderUid === 'system' || msg.type === 'system';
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

function createTypingIndicator() {
    const el = document.createElement('div');
    el.id = 'typing-indicator';
    document.querySelector('.glass-main').appendChild(el);
    return el;
}

function updateGroupMuteUI(groupData, chatData = currentChatData) {
    if (!auth.currentUser) return;
    const isGroup = chatData?.isGroup === true || chatData?.type === 'group' || !!chatData?.groupId;

    const inputWrapper = document.getElementById('message-input-wrapper') || document.querySelector('.input-wrapper');
    const legacyBanner = document.getElementById('group-muted-banner');
    if (legacyBanner) legacyBanner.style.display = 'none';

    const myUid = auth.currentUser.uid;
    const amIProtectedAdmin = window.isGlobalAdmin() || window.isGroupAdmin(groupData, myUid, { chatData, memberData: currentChatMemberData });
    let muteData = !amIProtectedAdmin && isGroup && groupData && groupData.mutedUsers && groupData.mutedUsers[myUid];
    if (muteData === true) {
        muteData = { mutedUntil: 4102444800000, reason: "Muted by a moderator" };
    }

    if (muteData && typeof muteData === 'object' && muteData.mutedUntil > Date.now()) {
        window.currentGroupMuteData = muteData;
        // User is currently muted
        const dateStr = new Date(muteData.mutedUntil).toLocaleString();
        const timeStr = muteData.mutedUntil > 4000000000000 ? "Permanently" : `until ${dateStr}`;

        // Hide chat input and show banner
        if (inputWrapper) inputWrapper.style.display = 'none';
        
        let banner = document.getElementById('mute-banner');
        if (!banner) {
            banner = document.createElement('div');
            banner.id = 'mute-banner';
            banner.style.cssText = 'padding:12px;background:rgba(255,71,87,0.15);color:#ff4757;text-align:center;border-top:1px solid rgba(255,71,87,0.3);font-size:13px;line-height:1.5;';
            const chatContainer = document.getElementById('chat-container') || document.querySelector('.chat-container') || document.querySelector('.glass-main');
            if (chatContainer) chatContainer.appendChild(banner);
        }
        banner.innerHTML = `<span style="display:inline-flex; align-items:center; justify-content:center; gap:6px;"><span class="orion-ui-icon">${window.getOrionSvg('ban', 15)}</span><span>You are muted <strong>${timeStr}</strong></span></span><br><span style="opacity:0.8">Reason: ${escapeHTML(muteData.reason || "No reason provided")}</span>`;

        const typingInd = document.getElementById('typing-indicator');
        if (typingInd) typingInd.style.display = 'none';
    } else {
        window.currentGroupMuteData = null;
        // User is not muted (or mute expired)
        if (inputWrapper) inputWrapper.style.display = 'flex';
        const banner = document.getElementById('mute-banner');
        if (banner) banner.remove();
        checkMuteStatus();
    }
}
window.updateGroupMuteUI = updateGroupMuteUI;

function checkMuteStatus() {
    const myUid = auth.currentUser.uid;
    const myData = currentChatMemberData?.[myUid];
    const input = document.getElementById('message-input');
    const sendBtn = document.getElementById('send-btn');
    const typingInd = document.getElementById('typing-indicator');
    const banner = document.getElementById('group-muted-banner');
    const muteBanner = document.getElementById('mute-banner');

    if ((banner && banner.style.display === 'block') || muteBanner) {
        if (input) {
            input.disabled = true;
            input.style.display = 'none';
        }
        if (sendBtn) sendBtn.style.display = 'none';
        if (typingInd) typingInd.style.display = 'none';
        return;
    }

    const chatRef = ref(db, `chats/${currentChatId}`);

    // Get chat type to check for Channel read-only mode
    get(chatRef).then(snap => {
        const chatData = snap.val();
        const isChannel = chatData?.isChannel === true;
        const isAdmin = myData?.role === 'admin' || myData?.role === 'system' || auth.currentUser.uid === chatData?.creatorId;
        const amIProtectedGroupAdmin = window.isGlobalAdmin() || window.isGroupAdmin(window.currentActiveGroupData, myUid, { chatData, memberData: currentChatMemberData });

        if (currentChatId === 'channel_orion_updates') {
            if (!isAdmin) {
                input.disabled = true;
                sendBtn.disabled = true;
                input.placeholder = "Only system and administrators can post here";
                if (typingInd) typingInd.style.display = 'none';
                return;
            }
        }

        if (currentChatId === 'channel_bug_reports') {
            input.disabled = false;
            sendBtn.disabled = false;
            input.placeholder = "Report a bug or glitch (include device & steps)...";
        } else if (isChannel && !isAdmin) {
            input.disabled = true;
            sendBtn.disabled = true;
            input.placeholder = "Only admins can post in this channel";
            if (typingInd) typingInd.style.display = 'none';
        } else if (!amIProtectedGroupAdmin && myData && myData.mutedUntil && myData.mutedUntil > Date.now()) {
        const remaining = Math.ceil((myData.mutedUntil - Date.now()) / 60000);
        input.disabled = true;
        sendBtn.disabled = true;
        input.placeholder = `Oops you're muted for ${remaining}m`;
        if (typingInd) typingInd.style.display = 'none';
    } else {
        input.disabled = false;
        sendBtn.disabled = false;
        input.placeholder = "Type a message...";
    }
    });
}

let isCurrentlyTyping = false;
let lastTypingWriteAt = 0;
function updateTypingStatus(isTyping) {
    if (!currentChatId || !auth.currentUser) return;
    if (isSystemChannelId(currentChatId)) return;

    const myUid = auth.currentUser.uid;
    const typingRef = ref(db, `typing/${currentChatId}/${myUid}`);

    if (isTyping) {
        const myData = currentChatMemberData?.[myUid];
        const amIProtectedAdmin = window.isGlobalAdmin() || window.isGroupAdmin(window.currentActiveGroupData, myUid, { chatData: currentChatData, memberData: currentChatMemberData });
        if (!amIProtectedAdmin && ((myData && myData.mutedUntil && myData.mutedUntil > Date.now()) ||
            (window.currentGroupMuteData && window.currentGroupMuteData.mutedUntil > Date.now()))) {
            return;
        }
        const now = Date.now();
        if (isCurrentlyTyping && (now - lastTypingWriteAt) < 2500) {
            return;
        }
        isCurrentlyTyping = true;
        lastTypingWriteAt = now;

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
            isCurrentlyTyping = false;
            lastTypingWriteAt = 0;
        });
    } else {
        if (!isCurrentlyTyping && lastTypingWriteAt === 0) return;
        isCurrentlyTyping = false;
        lastTypingWriteAt = 0;
        if (typingTimeout) {
            clearTimeout(typingTimeout);
            typingTimeout = null;
        }
        remove(typingRef).catch(() => {});
    }
}

async function toggleAdminRole(targetUid, currentRole) {
    if (!currentChatId) return;
    const newRole = currentRole === 'admin' ? 'member' : 'admin';
    await update(ref(db, `members/${currentChatId}/${targetUid}`), { role: newRole });
}

function openMuteModal(targetUid, targetName) {
    console.log("Attempting to open mute modal for:", targetName, "(UID:", targetUid, ")");
    currentMuteTarget = targetUid;
    currentMuteTargetName = targetName;
    const muteUserNameElem = document.getElementById('mute-user-name');
    const muteModalElem = document.getElementById('mute-modal');

    if (!muteUserNameElem) {
        console.error("Error: Element with ID 'mute-user-name' not found in the DOM.");
        return;
    }
    if (!muteModalElem) {
        console.error("Error: Element with ID 'mute-modal' not found in the DOM.");
        return;
    }
    muteUserNameElem.innerText = targetName;
    muteModalElem.style.display = 'flex';
    console.log("Mute modal display set to flex.");

    // Reset chips to default (1h)
    document.querySelectorAll('.duration-chip').forEach(c => {
        c.classList.remove('active');
        if (c.dataset.value === "60") c.classList.add('active');
    });
    const hiddenInput = document.getElementById('mute-duration');
    if (hiddenInput) hiddenInput.value = "60";
}

// Initialize chip selection listeners
document.querySelectorAll('.duration-chip').forEach(chip => {
    chip.addEventListener('click', () => {
        document.querySelectorAll('.duration-chip').forEach(c => c.classList.remove('active'));
        chip.classList.add('active');
        const hiddenInput = document.getElementById('mute-duration');
        if (hiddenInput) hiddenInput.value = chip.dataset.value;
    });
});

const confirmMuteBtn = document.getElementById('confirm-mute-btn');
if (confirmMuteBtn) {
    confirmMuteBtn.onclick = async () => {
        const durationElem = document.getElementById('mute-duration');
        const reasonElem = document.getElementById('mute-reason');
        
        const duration = durationElem ? parseInt(durationElem.value) : 0;
        const reason = (reasonElem ? reasonElem.value.trim() : "") || "No reason provided";
        
        if (!currentChatId || !currentMuteTarget) return;

        const success = await applyMute(currentChatId, currentMuteTarget, duration, reason, currentChatMemberData);
        if (success) {
            closeAnimatedModal(document.getElementById('mute-modal'));
            currentMuteTarget = null;
            currentMuteTargetName = null;
        }
    };
}

const cancelMuteBtn = document.getElementById('cancel-mute-btn');
if (cancelMuteBtn) {
    cancelMuteBtn.onclick = () => {
        closeAnimatedModal(document.getElementById('mute-modal'));
    };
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

// --- Image Lightbox / Fullscreen Viewer ---
function openImageLightbox(url, senderName = 'Photo') {
    const displayUrl = window.toDisplayableDriveImageUrl(url);
    const modal = document.getElementById('image-viewer-modal');
    const modalImg = document.getElementById('viewer-main-img');
    const senderNameEl = document.getElementById('viewer-sender-name');
    if (modal && modalImg && senderNameEl) {
        modalImg.referrerPolicy = 'no-referrer';
        modalImg.setAttribute('referrerpolicy', 'no-referrer');
        modalImg.dataset.driveFallbackTried = '';
        modalImg.onerror = () => window.handleDriveImgError(modalImg, url);
        modalImg.src = displayUrl;
        senderNameEl.textContent = senderName || 'Photo';
        window.currentViewingImage = displayUrl;
        if (typeof window.resetLightboxZoom === 'function') window.resetLightboxZoom(false);
        modal.classList.remove('hidden');
        return;
    }
    const lb = document.getElementById('image-lightbox');
    const img = document.getElementById('lightbox-img');
    if (!lb || !img) return;
    img.referrerPolicy = 'no-referrer';
    img.setAttribute('referrerpolicy', 'no-referrer');
    img.dataset.driveFallbackTried = '';
    img.onerror = () => window.handleDriveImgError(img, url);
    img.src = displayUrl;
    if (typeof window.resetLightboxZoom === 'function') window.resetLightboxZoom(false);
    lb.style.display = 'flex';
}
window.openImageLightbox = openImageLightbox;

const APPS_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbxDcRkn7dmnMZZu8jBN6FPVlumcmItLmH8Is3sbLT0BmczefkJp_LQBTCycI2a77tvwUg/exec';

window.extractDriveFileId = function(url) {
    if (!url || typeof url !== 'string') return null;
    let m = url.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
    if (m) return m[1];
    m = url.match(/\/d\/([a-zA-Z0-9_-]{10,})/);
    if (m) return m[1];
    m = url.match(/\/files\/([a-zA-Z0-9_-]{10,})/);
    if (m) return m[1];
    m = url.match(/\/download-file\/([a-zA-Z0-9_-]{10,})/);
    if (m) return m[1];
    return null;
};

window.downloadOrionFile = async function(fileUrlOrId, suggestedFilename = 'orion-download') {
    if (!fileUrlOrId) return false;
    const raw = String(fileUrlOrId).trim();
    if (!raw) return false;

    const cleanName = String(suggestedFilename || 'orion-download')
        .replace(/[\x00-\x1f\x7f]/g, '')
        .replace(/[/\\:*?"<>|]/g, '_')
        .trim() || 'orion-download';

    const isRawDriveId = /^[a-zA-Z0-9_-]{15,120}$/.test(raw) && !raw.includes('/') && !raw.includes('.');
    const driveId = isRawDriveId ? raw : window.extractDriveFileId(raw);

    if (driveId) {
        const directUrl = `${CLOUDFLARE_FCM_WORKER_URL}/download-file/${encodeURIComponent(driveId)}?name=${encodeURIComponent(cleanName)}`;
        const isNative = Boolean(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform());

        if (isNative) {
            let handedOff = false;
            try {
                const BrowserPlugin = window.Capacitor?.Plugins?.Browser;
                if (BrowserPlugin && typeof BrowserPlugin.open === 'function') {
                    await BrowserPlugin.open({ url: directUrl });
                    handedOff = true;
                }
            } catch (_) {}

            if (!handedOff) {
                try {
                    window.open(directUrl, '_system');
                    handedOff = true;
                } catch (_) {}
            }

            if (!handedOff) {
                const a = document.createElement('a');
                a.href = directUrl;
                a.download = cleanName;
                a.style.display = 'none';
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
            }
        } else {
            const a = document.createElement('a');
            a.href = directUrl;
            a.download = cleanName;
            a.rel = 'noopener';
            a.style.display = 'none';
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
        }

        if (typeof showNotification === 'function') {
            showNotification('Download started', 'success');
        }
        return true;
    }

    // Fallback for non-Drive URLs (data:, blob:, or direct assets)
    try {
        if (raw.startsWith('data:') || raw.startsWith('blob:')) {
            const a = document.createElement('a');
            a.href = raw;
            a.download = cleanName;
            a.style.display = 'none';
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            if (typeof showNotification === 'function') showNotification('Download started', 'success');
            return true;
        }

        const resp = await fetch(raw);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const blob = await resp.blob();
        const objUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = objUrl;
        a.download = cleanName;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
        if (typeof showNotification === 'function') showNotification('Download started', 'success');
        return true;
    } catch (err) {
        console.error('[Download] Fallback download failed:', err);
        if (typeof showNotification === 'function') showNotification('Failed to download file', 'error');
        return false;
    }
};

window.toDirectDriveVideoUrl = function(url) {
    if (!url || typeof url !== 'string') return url || '';
    const trimmed = url.trim();
    if (!trimmed) return '';
    const fileId = window.extractDriveFileId(trimmed);
    if (fileId && typeof ORION_DRIVE_API_KEY === 'string' && ORION_DRIVE_API_KEY.trim() && !ORION_DRIVE_API_KEY.includes('YOUR_')) {
        return `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media&key=${encodeURIComponent(ORION_DRIVE_API_KEY.trim())}`;
    }
    return trimmed;
};

window.toDisplayableDriveImageUrl = function(url, size = null) {
    if (!url || typeof url !== 'string') return url || '';
    const trimmed = url.trim();
    if (!trimmed) return '';
    if (trimmed.startsWith('data:') || trimmed.startsWith('blob:')) return trimmed;

    const normalizeSizeToken = (sz) => {
        if (sz === null || sz === undefined || sz === '') return '';
        if (typeof sz === 'number' && Number.isFinite(sz) && sz > 0) return `w${Math.round(sz)}`;
        const clean = String(sz).trim().replace(/^=/, '');
        return /^[ws]\d+$/i.test(clean) ? clean : '';
    };
    const sizeToken = normalizeSizeToken(size);

    const lhMatch = trimmed.match(/^https?:\/\/lh\d+\.googleusercontent\.com\/d\/([a-zA-Z0-9_-]{15,})(?:=[a-zA-Z0-9_-]+)?/i);
    if (lhMatch) {
        const fid = lhMatch[1];
        return sizeToken ? `https://lh3.googleusercontent.com/d/${fid}=${sizeToken}` : `https://lh3.googleusercontent.com/d/${fid}`;
    }

    if (/drive\.google\.com/i.test(trimmed) && !/\/preview(?:[?#]|$)/i.test(trimmed)) {
        const isDriveAsset = /\/uc\?|\/thumbnail\?|\/open\?|\/file\/d\/[^/]+\/view/i.test(trimmed);
        if (isDriveAsset) {
            const fid = window.extractDriveFileId(trimmed);
            if (fid) {
                return sizeToken ? `https://lh3.googleusercontent.com/d/${fid}=${sizeToken}` : `https://lh3.googleusercontent.com/d/${fid}`;
            }
        }
    }
    return trimmed;
};

window.handleDriveImgError = function(imgEl, originalUrl = '', size = null) {
    if (!imgEl) return;
    const step = imgEl.dataset.driveFallbackStep || imgEl.dataset.driveFallbackTried || '';
    const currentSrc = imgEl.getAttribute('src') || imgEl.src || '';
    const fid = window.extractDriveFileId(originalUrl || currentSrc);
    if (!fid) {
        imgEl.classList.add('is-loaded');
        imgEl.parentElement?.classList.add('is-loaded');
        return;
    }

    const sizeFromSrcMatch = currentSrc.match(/=w(\d+)/i);
    const thumbWidth = (typeof size === 'number' && size > 0)
        ? Math.round(size)
        : (typeof size === 'string' && /^\d+$/.test(size)
            ? Number(size)
            : (sizeFromSrcMatch ? Number(sizeFromSrcMatch[1]) : 1000));

    imgEl.referrerPolicy = 'no-referrer';
    imgEl.setAttribute('referrerpolicy', 'no-referrer');

    if (!step) {
        imgEl.dataset.driveFallbackStep = '1';
        imgEl.dataset.driveFallbackTried = '1';
        imgEl.src = `https://drive.google.com/thumbnail?id=${fid}&sz=w${thumbWidth}`;
        return;
    }

    if (step === '1') {
        imgEl.dataset.driveFallbackStep = '2';
        const fullUrl = window.toDisplayableDriveImageUrl(originalUrl || currentSrc);
        if (fullUrl && fullUrl !== currentSrc) {
            imgEl.src = fullUrl;
            return;
        }
    }

    imgEl.dataset.driveFallbackStep = '3';
    imgEl.classList.add('is-loaded');
    imgEl.parentElement?.classList.add('is-loaded');
};

function stripUndefinedProps(obj) {
    if (!obj || typeof obj !== 'object') return {};
    const clean = {};
    Object.keys(obj).forEach((k) => {
        if (obj[k] !== undefined) {
            clean[k] = obj[k];
        }
    });
    return clean;
}

function dataUrlToFile(dataUrl, filename = 'upload.jpg') {
    const parts = String(dataUrl).split(',');
    const mimeMatch = parts[0]?.match(/:(.*?);/);
    const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
    const bstr = atob(parts[1] || '');
    const u8arr = new Uint8Array(bstr.length);
    for (let i = 0; i < bstr.length; i++) {
        u8arr[i] = bstr.charCodeAt(i);
    }
    return new File([u8arr], filename, { type: mime });
}

function uploadResumableChunkXhr(uploadUrl, chunk, start, end, totalSize, onChunkProgress = null) {
    return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('PUT', uploadUrl, true);
        xhr.setRequestHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
        if (xhr.upload && typeof onChunkProgress === 'function') {
            xhr.upload.onprogress = (ev) => {
                if (ev.lengthComputable) {
                    onChunkProgress(ev.loaded);
                }
            };
        }
        xhr.onload = () => {
            let rangeHeader = '';
            try { rangeHeader = xhr.getResponseHeader('Range') || ''; } catch (_) {}
            resolve({
                status: xhr.status,
                responseText: xhr.responseText || '',
                rangeHeader
            });
        };
        xhr.onerror = () => reject(new Error('Network error while uploading file chunk'));
        xhr.onabort = () => reject(new Error('Upload aborted'));
        xhr.send(chunk);
    });
}

async function uploadLargeFileResumable(file, folderType = 'chat', onProgress = null) {
    const resolvedFolderType = folderType || 'chat';
    const safeFilename = `${Date.now()}_${(file.name || 'upload').replace(/\s+/g, '_')}`;
    const mimeType = file.type || 'application/octet-stream';
    const originHeader = (typeof window !== 'undefined' && window.location && window.location.origin && window.location.origin !== 'null')
        ? window.location.origin
        : '*';

    if (typeof onProgress === 'function') onProgress(0, null);

    // Use simple text/plain;charset=utf-8 fetch (avoids CORS OPTIONS preflight rejected by Apps Script)
    let initData;
    try {
        const initResp = await fetch(APPS_SCRIPT_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({
                action: 'initResumableUpload',
                filename: safeFilename,
                mimeType,
                folderType: resolvedFolderType,
                origin: originHeader
            })
        });
        if (!initResp.ok) {
            throw new Error(`Resumable upload init HTTP ${initResp.status} — make sure Apps Script was redeployed on the active URL`);
        }
        initData = await initResp.json();
        if (!initData || initData.success === false || !initData.uploadUrl) {
            const reason = initData?.error || 'Failed to initialize Google Drive resumable upload';
            throw new Error(`Resumable upload init failed: ${reason} — make sure Apps Script was redeployed on the active URL`);
        }
    } catch (initErr) {
        if (initErr && typeof initErr === 'object') {
            initErr.isResumableInitError = true;
        }
        throw initErr;
    }

    const uploadUrl = initData.uploadUrl;
    let start = 0;
    let uploadedFileId = '';

    while (start < file.size) {
        const end = Math.min(start + RESUMABLE_UPLOAD_CHUNK_BYTES, file.size) - 1;
        const chunk = file.slice(start, end + 1);
        const chunkRes = await uploadResumableChunkXhr(uploadUrl, chunk, start, end, file.size, (loadedBytes) => {
            if (typeof onProgress === 'function') {
                const pct = Math.min(99, Math.max(0, Math.round(((start + loadedBytes) / file.size) * 100)));
                onProgress(pct, null);
            }
        });

        if (chunkRes.status === 200 || chunkRes.status === 201) {
            let bodyJson = {};
            try { bodyJson = JSON.parse(chunkRes.responseText || '{}'); } catch (_) {}
            uploadedFileId = bodyJson.id || '';
            if (!uploadedFileId) {
                throw new Error('Drive resumable upload completed without returning a file ID');
            }
            break;
        }

        if (chunkRes.status === 308) {
            let nextStart = end + 1;
            if (chunkRes.rangeHeader) {
                const rangeMatch = chunkRes.rangeHeader.match(/bytes=0-(\d+)/i);
                if (rangeMatch) {
                    nextStart = Number(rangeMatch[1]) + 1;
                }
            }
            start = nextStart;
            if (typeof onProgress === 'function') {
                const pct = Math.min(99, Math.max(0, Math.round((start / file.size) * 100)));
                onProgress(pct, null);
            }
            continue;
        }

        throw new Error(`Drive chunk upload failed (HTTP ${chunkRes.status})`);
    }

    if (typeof onProgress === 'function') onProgress(99, 'Finalizing...');

    const finResp = await fetch(APPS_SCRIPT_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
            action: 'finalizeResumableUpload',
            fileId: uploadedFileId
        })
    });
    if (!finResp.ok) {
        throw new Error(`Resumable upload finalize HTTP ${finResp.status} — make sure Apps Script was redeployed on the active URL`);
    }
    const finData = await finResp.json();
    if (!finData || finData.success === false) {
        const reason = finData?.error || 'Failed to finalize Google Drive upload';
        throw new Error(`Resumable upload finalize failed: ${reason} — make sure Apps Script was redeployed on the active URL`);
    }

    if (typeof onProgress === 'function') onProgress(100, null);

    const fileId = finData.id || uploadedFileId;
    const rawUrl = finData.url || `https://drive.google.com/uc?export=download&id=${fileId}`;
    const isImageUpload = Boolean(
        (file.type && file.type.startsWith('image/')) ||
        ['stickers', 'profile_pics', 'group_pics'].includes(resolvedFolderType)
    );
    if (isImageUpload) {
        return window.toDisplayableDriveImageUrl(`https://drive.google.com/uc?export=download&id=${fileId}`);
    }
    return rawUrl;
}

async function uploadStandardPayloadFetch(payload, onProgress = null) {
    let simulatedBarPct = 12;
    let progressTimer = null;
    if (typeof onProgress === 'function') {
        onProgress(null, null, simulatedBarPct);
        progressTimer = setInterval(() => {
            simulatedBarPct = Math.min(88, simulatedBarPct + Math.max(1.5, (90 - simulatedBarPct) * 0.14));
            onProgress(null, null, simulatedBarPct);
        }, 220);
    }

    try {
        // Simple text/plain;charset=utf-8 fetch without XHR upload listeners avoids CORS OPTIONS preflight rejected by Apps Script
        const res = await fetch(APPS_SCRIPT_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify(payload)
        });
        if (!res.ok) {
            throw new Error(`Standard upload HTTP ${res.status}`);
        }
        try {
            return await res.json();
        } catch (_) {
            throw new Error('Standard upload returned invalid JSON response');
        }
    } finally {
        if (progressTimer) {
            clearInterval(progressTimer);
        }
    }
}

async function uploadMediaToDrive(file, folderType = 'chat', onProgress = null) {
    if (!file || typeof file.size !== 'number' || file.size === 0) {
        throw new Error('Standard upload failed: selected file is empty (0 bytes)');
    }
    const resolvedFolderType = folderType || 'chat';
    if (file.size > RESUMABLE_UPLOAD_THRESHOLD_BYTES) {
        try {
            return await uploadLargeFileResumable(file, resolvedFolderType, onProgress);
        } catch (resumableErr) {
            if (resumableErr?.isResumableInitError && file.size <= RESUMABLE_FALLBACK_MAX_BYTES) {
                console.warn('[UPLOAD] Resumable upload init failed for <= 20 MB file, falling back to standard fetch upload:', resumableErr);
            } else {
                throw resumableErr;
            }
        }
    }

    if (typeof onProgress === 'function') onProgress(null, null, 10);

    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = async () => {
            try {
                const dataUrl = typeof reader.result === 'string' ? reader.result : '';
                const commaIdx = dataUrl.indexOf(',');
                const base64String = (commaIdx !== -1 ? dataUrl.slice(commaIdx + 1) : dataUrl).trim();
                if (!base64String) {
                    throw new Error(`Standard upload failed: FileReader produced an empty base64 payload for "${file.name || 'file'}"`);
                }

                const payload = {
                    filename: `${Date.now()}_${(file.name || 'upload').replace(/\s+/g, '_')}`,
                    mimeType: file.type || 'application/octet-stream',
                    base64: base64String,
                    folderType: resolvedFolderType,
                    mediaCategory: resolvedFolderType
                };

                const data = await uploadStandardPayloadFetch(payload, onProgress);
                if (!data || data.success === false) {
                    throw new Error(`Standard upload failed: ${data?.error || 'Drive upload failed'}`);
                }

                if (typeof onProgress === 'function') onProgress(null, null, 100);

                const rawUrl = data.url || data.fileUrl || data.link || '';
                const fileId = data.id || window.extractDriveFileId(rawUrl) || '';
                if (!fileId && !rawUrl) {
                    throw new Error('Drive upload succeeded but returned no file URL or ID');
                }

                const isImageUpload = Boolean(
                    (file.type && file.type.startsWith('image/')) ||
                    ['stickers', 'profile_pics', 'group_pics'].includes(resolvedFolderType)
                );

                if (isImageUpload) {
                    const candidate = fileId ? `https://drive.google.com/uc?export=download&id=${fileId}` : rawUrl;
                    resolve(window.toDisplayableDriveImageUrl(candidate));
                } else {
                    resolve(rawUrl || `https://drive.google.com/uc?export=download&id=${fileId}`);
                }
            } catch (err) {
                reject(err);
            }
        };
        reader.onerror = () => reject(reader.error || new Error('Standard upload failed: FileReader could not read file'));
        reader.readAsDataURL(file);
    });
}

// Asynchronous helper to convert Blob/File to Data URL without blocking the main thread
function blobToDataUrlAsync(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => {
            if (reader.result) {
                resolve(reader.result);
            } else {
                reject(new Error("FileReader produced empty result"));
            }
        };
        reader.onerror = (err) => reject(err || new Error("FileReader read failed"));
        reader.readAsDataURL(blob);
    });
}

// Asynchronous sendImageMessage with full trace logging and zero synchronous re-encoding
async function sendImageMessage(imageData, targetChatId = null) {
    const destChatId = targetChatId || currentChatId;
    if (!destChatId) {
        console.warn('[UPLOAD] No active chat ID for image upload.');
        return;
    }

    const isGroupChat = currentChatData?.isGroup === true || currentChatData?.type === 'group' || !!currentChatData?.groupId;
    const currentGroupId = currentChatData?.groupId || destChatId;
    const amIProtectedUploadAdmin = window.isGlobalAdmin() || window.isGroupAdmin(window.currentActiveGroupData, auth.currentUser?.uid, { chatData: currentChatData, memberData: currentChatMemberData });
    if (isGroupChat && currentGroupId && !amIProtectedUploadAdmin) {
        try {
            const gSnap = await get(ref(db, `groups/${currentGroupId}/mutedUsers/${auth.currentUser?.uid}`));
            if (gSnap.exists()) {
                const mVal = gSnap.val();
                const isCurrentlyMuted = mVal === true || (mVal && typeof mVal === 'object' && mVal.mutedUntil > Date.now());
                if (isCurrentlyMuted) {
                    const reasonStr = (mVal && mVal.reason) ? ` Reason: ${mVal.reason}` : '';
                    showNotification(`You are muted.${reasonStr}`, "error");
                    return;
                }
            }
        } catch (e) {}
    }

    console.log('[UPLOAD] Storage reference created: preparing image payload...');
    // Yield to let UI update and ensure non-blocking execution
    await new Promise(r => setTimeout(r, 0));

    let driveUrl = null;
    let base64Data = null;

    if (imageData instanceof Blob || imageData instanceof File) {
        try {
            console.log(`[UPLOAD] Uploading media to Google Drive backend...`);
            driveUrl = await uploadMediaToDrive(imageData, 'chat');
        } catch (uploadErr) {
            console.warn('[UPLOAD] Direct Drive upload failed, falling back to local payload:', uploadErr);
        }
    }

    if (!driveUrl) {
        if (imageData instanceof Blob) {
            console.log(`[UPLOAD] Converting compressed blob (${(imageData.size / 1024).toFixed(2)} KB) to data payload...`);
            base64Data = await blobToDataUrlAsync(imageData);
            console.log(`[UPLOAD] Payload converted. Length: ${(base64Data.length / 1024).toFixed(2)} KB.`);
        } else {
            base64Data = imageData;
        }
    }

    // Yield again before database operation to ensure UI remains fluid
    await new Promise(r => setTimeout(r, 0));

    console.log('[UPLOAD] Generating database message key and metadata...');
    const isBugReportsDest = destChatId === BUG_REPORTS_CHANNEL_ID;
    const msgBasePath = getChatMessagesBasePath(destChatId);
    if (!msgBasePath) throw new Error('Cannot determine message path for attachment.');
    const mKey = push(ref(db, msgBasePath)).key;
    const senderName = document.getElementById('current-user-name')?.innerText || auth.currentUser?.displayName || "User";
    
    // Resolve identity if in a channel
    let identityName = senderName;
    if (!isBugReportsDest) {
        try {
            const chatSnap = await get(ref(db, `chats/${destChatId}`));
            const chatData = chatSnap.val();
            if (chatData?.isChannel) {
                identityName = chatData.title || senderName;
            }
        } catch (e) {
            console.warn('[UPLOAD] Could not fetch chat title for identity:', e);
        }
    }

    const payloadText = driveUrl ? "" : base64Data;
    const isImage = !driveUrl ? true : (imageData.type ? imageData.type.startsWith('image/') : true);
    const isVideo = !driveUrl ? false : (imageData.type ? imageData.type.startsWith('video/') : false);

    const updates = {};
    updates[`/${msgBasePath}/${mKey}`] = {
        sender: auth.currentUser.uid,
        sender_id: auth.currentUser.uid,
        sender_name: identityName,
        text: payloadText,
        imageUrl: isImage ? (driveUrl || base64Data) : null,
        videoUrl: isVideo ? driveUrl : null,
        timestamp: Date.now(),
        createdAt: serverTimestamp()
    };

    const lastMsgText = isImage ? "Sent an image" : (isVideo ? "Sent a video" : "Sent a file");
    if (!isBugReportsDest) {
        updates[`/chats/${destChatId}/last_message`] = lastMsgText;
        updates[`/chats/${destChatId}/timestamp`] = serverTimestamp();
    }

    console.log('[UPLOAD] Fetching chat members for unread flags...');
    try {
        let members = null;
        if (!isBugReportsDest) {
            const membersSnap = await get(ref(db, `members/${destChatId}`));
            members = membersSnap.val();
            if (members) {
                Object.keys(members).forEach(uid => { 
                    if (uid !== auth.currentUser.uid) updates[`/unread/${uid}/${destChatId}`] = true; 
                });
            }
        }

        console.log('[UPLOAD] Writing message payload to Firebase Realtime Database...');
        await update(ref(db), updates);
        console.log(`[UPLOAD] Database write completed successfully (mKey: ${mKey}).`);

        // Asynchronously dispatch notifications in background without blocking upload completion
        if (members) {
            const recipientUids = Object.keys(members).filter(uid => uid !== auth.currentUser.uid);
            (async () => {
                for (const rUid of recipientUids) {
                    try {
                        let recipientFcmToken = null;
                        const userSnap = await get(ref(db, `users/${rUid}/fcmToken`));
                        recipientFcmToken = userSnap.val();
                        if (recipientFcmToken) {
                            sendPushNotification(recipientFcmToken, identityName, lastMsgText, { chatId: destChatId });
                        }
                    } catch (notifyErr) {
                        console.error("[FCM Worker] Error notifying recipient for image:", rUid, notifyErr);
                    }
                }
            })().catch(err => console.warn('[UPLOAD] Background notification dispatch error:', err));
        }
    } catch (dbErr) {
        console.error('[UPLOAD] Database write error:', dbErr);
        throw dbErr;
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
    const myRole = membersMap[myUid]?.role || currentChatMemberData?.[myUid]?.role || 'member';
    const amIAdmin = myRole === 'admin' || amICreator || window.isGlobalAdmin();
    const amIMod = myRole === 'mod' || myRole === 'moderator' || window.isGlobalModOrAdmin();
    const canModerate = amIAdmin || amIMod;

    const groupId = currentChatData?.groupId || currentChatId;
    let mutedUsers = {};
    if (groupId) {
        try {
            const gSnap = await get(ref(db, `groups/${groupId}`));
            mutedUsers = gSnap.val()?.mutedUsers || {};
        } catch (e) {}
    }

    // Sub-channel creation button logic
    const subChannelBtn = document.getElementById('open-subchannel-modal-btn');
    if (subChannelBtn) {
        const hasGroup = currentChatMemberData?.[myUid]?.role === 'admin' || amICreator;
        // Only show if user is admin/creator AND it's a group chat context
        get(ref(db, `chats/${currentChatId}`)).then(snap => {
            subChannelBtn.style.display = (hasGroup && snap.val()?.groupId) ? 'block' : 'none';
        });
        
        subChannelBtn.onclick = () => {
            document.getElementById('subchannel-modal').style.display = 'flex';
        };
    }

    activeMemberStatusOffs.forEach(offFunc => offFunc());
    activeMemberStatusOffs.clear();
    // Note: We don't clear currentChatMemberNames/Pics here because we want to use them for messages

    // Fetch all member details first
    const memberDetailsPromises = memberUids.map(async (mUid) => {
        const uSnap = await get(ref(db, `users/${mUid}`));
        const uData = uSnap.val() || {};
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

    // Populate names cache for tooltips
    memberDetails.forEach(m => {
        currentChatMemberNames.set(m.uid, m.displayName);
        currentChatMemberPics.set(m.uid, m.profilePic);
    });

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

    for (const member of memberDetails) {
        const div = document.createElement('div');
        div.className = 'member-item';
        
        // Real-time profile listener for this specific member (status, name, nameplate)
        const userRef = ref(db, `users/${member.uid}`);
        const userOff = onValue(userRef, (uSnap) => {
            const uData = uSnap.val() || {};
            const isAdmin = uData.isAdmin === true || String(uData.isAdmin).toLowerCase() === "true";
            const isPremium = isAdmin || uData.type === "Premium";
            const resolvedPlate = resolveNameplateId(uData.nameplate);
            userNameplateCache.set(member.uid, resolvedPlate);
            applyNameplateToElement(div, uData.nameplate, isPremium);
            const hasHat = window.userHasSantaHat(member.uid, resolvedPlate);
            div.classList.toggle('has-santa-hat', hasHat);
            const memberRole = membersMap[member.uid]?.role || member.role || 'member';
            const isCreator = member.uid === groupCreatorId;
            const displayUsername = (getDisplayName(uData) || "Unknown").substring(0, 15);
            const status = uData.status;
            const pfp = uData.profilePic ? window.toDisplayableDriveImageUrl(uData.profilePic) : '';

            let roleIcon = "";
            if (isCreator || memberRole === 'admin') {
                roleIcon = `<span class="orion-ui-icon" style="margin-left:5px; color:#ffd700; flex-shrink:0;" title="${isCreator ? 'Creator / Admin' : 'Admin'}">${window.getOrionSvg('crown', 13)}</span>`;
            } else if (memberRole === 'mod') {
                roleIcon = `<span class="orion-ui-icon" style="margin-left:5px; color:#38ef7d; flex-shrink:0;" title="Moderator">${window.getOrionSvg('shield', 13)}</span>`;
            }

            div.innerHTML = `
                <div class="member-item-content">
                    <div class="member-avatar-container">
                        <div class="avatar-wrap">
                            ${pfp ? `<img src="${escapeHTML(pfp)}" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)" class="member-avatar-img">` : `<div class="avatar-sm">${window.getOrionSvg('user', 16)}</div>`}
                            ${hasHat ? window.getSantaHatSvgHtml() : ''}
                        </div>
                        <span class="status-dot ${status === 'online' ? 'online' : ''}"></span>
                    </div>
                    <div style="flex: 1; min-width: 0; display: flex; align-items: center; overflow: hidden;">
                        <span class="member-name" style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHTML(displayUsername)}</span>${roleIcon}
                    </div>
                </div>
            `;
            twemoji.parse(div);
            
            // Update cache for tooltips
            currentChatMemberNames.set(member.uid, displayUsername);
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
            showUserProfile(member.uid, currentChatId, groupCreatorId);
        };
        mList.appendChild(div);
    }
}

// New function to update avatars in existing messages for a specific user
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
                            newImg.onclick = () => showUserProfile(targetUid, currentChatId, currentChatCreatorId);
                            existingAvatar.replaceWith(newImg);
                        }
                    } else { // No profile pic, use fallback
                        if (existingAvatar.tagName === 'DIV') {
                            existingAvatar.innerHTML = window.getOrionSvg('user', 16);
                        } else { // Was an image, now a fallback
                            const newFallback = document.createElement('div');
                            newFallback.className = 'msg-avatar-fallback';
                            newFallback.innerHTML = window.getOrionSvg('user', 16);
                            newFallback.onclick = () => showUserProfile(targetUid, currentChatId, currentChatCreatorId);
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

async function sendMessage(eventOrUnused = null, options = null) {
    // Clear typing status immediately on send
    updateTypingStatus(false);
    if (typingTimeout) {
        clearTimeout(typingTimeout);
        typingTimeout = null;
        updateTypingStatus(false);
    }

    const hasOverrideText = Boolean(options && typeof options.overrideText === 'string');
    const input = document.getElementById('message-input');
    const myUid = auth.currentUser?.uid;
    if (!myUid) return;

    // Fast synchronous mute checks (member mute + cached group mute; group/global admins ignore stale records)
    const myData = currentChatMemberData?.[myUid];
    const amIProtectedSenderAdmin = window.isGlobalAdmin() || window.isGroupAdmin(window.currentActiveGroupData, myUid, { chatData: currentChatData, memberData: currentChatMemberData });
    if (!amIProtectedSenderAdmin && myData && myData.mutedUntil && myData.mutedUntil > Date.now()) {
        showNotification("You are currently muted.", "error");
        return;
    }
    if (!amIProtectedSenderAdmin && window.currentGroupMuteData && window.currentGroupMuteData.mutedUntil > Date.now()) {
        const reasonStr = window.currentGroupMuteData.reason ? ` Reason: ${window.currentGroupMuteData.reason}` : '';
        showNotification(`You are muted.${reasonStr}`, "error");
        return;
    }

    let stickerToSend = null;
    let stickerPackIdToSend = null;
    let stickerUrlToSend = null;
    if (!hasOverrideText && currentStickerPickerMessageId) {
        stickerToSend = currentStickerPickerMessageId;
        stickerPackIdToSend = currentStickerPickerPackId || findPackByStickerId(stickerToSend)?.id || null;
        const cachedMeta = window.stickersCache.get(stickerToSend);
        stickerUrlToSend = currentStickerPickerUrl || cachedMeta?.url || cachedMeta?.storagePath || null;
        currentStickerPickerMessageId = null;
        currentStickerPickerPackId = null;
        currentStickerPickerUrl = null;
    }

    const txt = hasOverrideText ? options.overrideText.trim() : (input ? input.value.trim() : '');
    const hasStaged = !hasOverrideText && Array.isArray(stagedAttachments) && stagedAttachments.length > 0;

    if (!stickerToSend && !hasStaged && txt) {
        const quoteCheck = parseQuoteCommand(txt);
        if (quoteCheck && quoteCheck.invalidEmpty) {
            if (typeof showNotification === 'function') {
                showNotification('Usage: /quote Your quote | Optional Author', 'info');
            }
            return;
        }
    }

    // --- Anti-spam detection ---
    let isSpamDetected = false;
    const repeatedCharRegex = /^(.)\1+$/;
    const isLowEffort = txt.length > 1 && repeatedCharRegex.test(txt);

    let userRecentMessages = recentUserMessages.get(myUid) || [];
    const currentTime = Date.now();

    if (txt.length > 0) {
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
            console.warn(`Spam detected: Repetitive messaging by ${myUid} in chat ${currentChatId}`);
        }
    }

    if (isSpamDetected) {
        const success = await applyMute(currentChatId, myUid, SPAM_MUTE_DURATION_MINUTES, "Spamming", currentChatMemberData);
        if (success) showNotification("Spam detected! You have been muted for 30 minutes.", "error");
        if (input) {
            input.value = '';
            if (typeof autoResizeMessageInput === 'function') autoResizeMessageInput();
        }
        updateInputButtons();
        if (typeof syncComposerTypingMode === 'function') syncComposerTypingMode('send');
        return;
    }

    if (!currentChatId || (!txt && !stickerToSend && !hasStaged)) return;

    if (currentChatId === 'channel_orion_updates') {
        const isSystemOrAdmin = myData?.role === 'admin' || myData?.role === 'system' || myUid === currentChatCreatorId;
        if (!isSystemOrAdmin) {
            showNotification("Only system and administrators can post here.", "info");
            return;
        }
    }

    const isBugReportsChannel = currentChatId === BUG_REPORTS_CHANNEL_ID;
    if (isBugReportsChannel) {
        if (stickerToSend && !txt && !hasStaged) {
            showNotification("Please describe the bug you're reporting.", "info");
            return;
        }
        if (txt.length > BUG_REPORT_MAX_CHARS) {
            showNotification(`Bug reports are limited to ${BUG_REPORT_MAX_CHARS} characters (${txt.length}/${BUG_REPORT_MAX_CHARS}).`, "error");
            return;
        }
        if (!currentEditingMessage) {
            const remainingSec = getRemainingBugReportCooldownSeconds(myUid);
            if (remainingSec > 0) {
                showNotification(`Please wait ${remainingSec}s before submitting another bug report.`, "info");
                return;
            }
        }
    }

    // Check if we are sending staged attachment(s) (with optional caption & reply)
    if (hasStaged && !stickerToSend) {
        if (currentEditingMessage) exitEditMode();

        const destChatId = currentChatId;
        const captionText = txt;
        const attachmentsToSend = stagedAttachments.slice();
        const replyToPayload = currentReplyMessage ? { ...currentReplyMessage } : null;

        if (input) {
            input.value = '';
            if (typeof autoResizeMessageInput === 'function') autoResizeMessageInput();
        }
        clearStagedAttachments();
        exitReplyMode();
        updateInputButtons();
        if (typeof syncComposerTypingMode === 'function') syncComposerTypingMode('send');
        const emojiPickerEl = document.getElementById('emoji-picker');
        if (emojiPickerEl) emojiPickerEl.style.display = 'none';
        closeAnimatedModal(document.getElementById('sticker-picker-modal'));

        const feed = document.getElementById('messages-container');
        if (feed) {
            userPinnedToBottom = true;
            unreadBelowCount = 0;
            feed.scrollTop = feed.scrollHeight;
            updateJumpToBottomButton(true);
            if (typeof resetPinnedCycleToLatest === 'function') resetPinnedCycleToLatest();
        }
        if (typeof window.triggerChristmasSendSnowPuff === 'function') {
            window.triggerChristmasSendSnowPuff();
        }

        for (let idx = 0; idx < attachmentsToSend.length; idx++) {
            const att = attachmentsToSend[idx];
            await sendStagedAttachmentMessage(att, {
                destChatId,
                captionText: idx === 0 ? captionText : '',
                replyToPayload: idx === 0 ? replyToPayload : null
            });
        }

        if (destChatId === BUG_REPORTS_CHANNEL_ID) {
            const reporterName = document.getElementById('current-user-name')?.innerText || auth.currentUser?.displayName || 'User';
            markBugReportSentNow(myUid);
            dispatchBugReportToAppsScript({
                username: reporterName,
                message: captionText || `[Attachment: ${attachmentsToSend.map(a => a.name || 'file').join(', ')}]`
            });
            showNotification("Bug report logged for review!", "success");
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
    if (!hasOverrideText && currentEditingMessage && !stickerToSend) {
        try {
            const editBasePath = getChatMessagesBasePath(currentChatId, myUid);
            if (!editBasePath) return;
            await update(ref(db, `${editBasePath}/${currentEditingMessage}`), {
                text: txt,
                edited_at: serverTimestamp()
            });
            exitEditMode();
            if (input) {
                input.value = '';
                if (typeof autoResizeMessageInput === 'function') autoResizeMessageInput();
            }
            updateInputButtons();
            if (typeof syncComposerTypingMode === 'function') syncComposerTypingMode('send');
            return;
        } catch (err) {
            console.error("Error updating message:", err);
            showNotification("Failed to update message.", "error");
            return;
        }
    }

    const destChatId = currentChatId;
    const destBasePath = getChatMessagesBasePath(destChatId, myUid);
    if (!destBasePath) return;
    const newMsgRef = push(ref(db, destBasePath));
    const msgId = newMsgRef.key;

    const identityName = (currentChatData?.isChannel && destChatId !== BUG_REPORTS_CHANNEL_ID)
        ? currentChatData.title
        : (document.getElementById('current-user-name')?.innerText || auth.currentUser?.displayName || 'User');

    const localTimestamp = typeof window.getServerTime === 'function' ? window.getServerTime() : Date.now();
    const payload = {
        sender_id: myUid,
        sender_name: identityName,
        text: txt,
        createdAt: serverTimestamp(),
        timestamp: localTimestamp
    };

    const isDM = !destChatId || !(currentChatData?.isGroup || currentChatData?.isChannel);
    if (!isDM) {
        const myRole = currentChatMemberData?.[myUid]?.role || 'member';
        const roleInfo = getGroupRoleInfo(myRole);
        if (roleInfo && roleInfo.badge) {
            payload.sender_role = myRole;
            payload.sender_badge = roleInfo.badge;
        }
    }

    if (currentReplyMessage) {
        payload.reply_to = currentReplyMessage;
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
    const optimisticPayload = { ...payload, timestamp: localTimestamp };
    const feed = document.getElementById('messages-container');
    let optimisticEl = null;

    if (feed) {
        clearChatEmptyState(feed);
        const lastMsgEl = Array.from(feed.children).reverse().find(el => el.dataset?.msgId);
        const prevDayKey = lastMsgEl ? window.getDateKey(lastMsgEl.dataset.timestamp) : null;
        const isConsecutive = Boolean(lastMsgEl && lastMsgEl.dataset.senderId === myUid);
        optimisticEl = buildMessageElement(msgId, optimisticPayload, isConsecutive);
        optimisticEl.classList.add('msg-pending');
        window.insertMessageInOrder(feed, optimisticEl);
        window.updateMessageGrouping(optimisticEl);
        if (prevDayKey !== window.getDateKey(localTimestamp) || !feed.querySelector('.chat-date-divider')) {
            window.syncDateDividers(feed);
        }
    }

    // 2. Immediately clear input, reply bar, pickers, and scroll to bottom
    if (!hasOverrideText && input) {
        input.value = '';
        if (typeof autoResizeMessageInput === 'function') autoResizeMessageInput();
    }
    if (!hasOverrideText) {
        updateInputButtons();
        if (typeof syncComposerTypingMode === 'function') syncComposerTypingMode('send');
    }
    exitReplyMode();
    const emojiPickerEl = document.getElementById('emoji-picker');
    if (emojiPickerEl) emojiPickerEl.style.display = 'none';
    closeAnimatedModal(document.getElementById('sticker-picker-modal'));

    if (feed) {
        userPinnedToBottom = true;
        unreadBelowCount = 0;
        feed.scrollTop = feed.scrollHeight;
        updateJumpToBottomButton(true);
        if (typeof resetPinnedCycleToLatest === 'function') resetPinnedCycleToLatest();
    }
    if (typeof window.triggerChristmasSendSnowPuff === 'function') {
        window.triggerChristmasSendSnowPuff();
    }

    // 3. Persist to Firebase
    try {
        await set(newMsgRef, payload);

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

        // Record anti-spam history only after successful send
        userRecentMessages.push({ text: txt, timestamp: currentTime });
        if (userRecentMessages.length > SPAM_MESSAGE_HISTORY_LENGTH) {
            userRecentMessages.shift();
        }
        recentUserMessages.set(myUid, userRecentMessages);

        // Update chat summary, unread/mention counts, and push notifications in background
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

        if (destChatId !== BUG_REPORTS_CHANNEL_ID) {
            const metaUpdates = {};
            metaUpdates[`/chats/${destChatId}/last_message`] = lastMsg;
            metaUpdates[`/chats/${destChatId}/timestamp`] = serverTimestamp();

            let members = currentChatMemberData;
            if (!members || Object.keys(members).length === 0) {
                const membersSnap = await get(ref(db, `members/${destChatId}`));
                members = membersSnap.val();
            }

            if (members) {
                const isEveryoneMentioned = /@everyone\b/i.test(txt);
                Object.keys(members).forEach(uid => {
                    if (uid !== myUid) {
                        metaUpdates[`/unread/${uid}/${destChatId}`] = true;
                        const targetName = currentChatMemberNames.get(uid);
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
    } catch (err) {
        console.error("[Chat] Failed to send message:", err);
        const failedEl = document.querySelector(`[data-msg-id="${msgId}"]`) || optimisticEl;
        if (failedEl) {
            failedEl.classList.remove('msg-pending');
            failedEl.classList.add('msg-failed');
            const targetBubble = failedEl.querySelector('.msg-bubble') || failedEl;
            if (!targetBubble.querySelector('.msg-failed-indicator')) {
                const ind = document.createElement('span');
                ind.className = 'msg-failed-indicator';
                ind.textContent = 'Failed to send';
                targetBubble.appendChild(ind);
            }
        }
        const errMsg = err?.message?.includes('permission_denied')
            ? 'Permission denied: Failed to send message.'
            : 'Failed to send message.';
        showNotification(errMsg, 'error');
    }
}

/* ---------------- SEND BUTTON ---------------- */
const sendBtn = document.getElementById('send-btn');
if (sendBtn) sendBtn.onclick = sendMessage;
const stickerBtn = document.getElementById('sticker-btn');
if (stickerBtn) stickerBtn.onclick = openStickerPicker;

setupInputAreaListeners();

function setupInputAreaListeners() {
    const addPollOptionBtn = document.getElementById('add-poll-option-btn');
    const closePollModal = document.getElementById('close-poll-modal');
    const confirmPollBtn = document.getElementById('confirm-poll-btn');
    const pollModal = document.getElementById('poll-modal');
    const pollQuestionInput = document.getElementById('poll-question');
    const pollOptionsContainer = document.getElementById('poll-options-container');

    const selectFlagGame = document.getElementById('select-flag-game');
    if (selectFlagGame) {
        selectFlagGame.onclick = () => {
            closeAnimatedModal(document.getElementById('games-library-modal'));
            setupGameLobby('flags');
        };
    }

    const selectWordleGame = document.getElementById('select-wordle-game');
    if (selectWordleGame) {
        selectWordleGame.onclick = () => {
            closeAnimatedModal(document.getElementById('games-library-modal'));
            setupGameLobby('wordle');
        };
    }

    const selectDoodleGame = document.getElementById('select-doodle-game');
    if (selectDoodleGame) {
        selectDoodleGame.onclick = () => {
            closeAnimatedModal(document.getElementById('games-library-modal'));
            setupGameLobby('doodle');
        };
    }

    const selectSpyGame = document.getElementById('select-spy-game');
    if (selectSpyGame) {
        selectSpyGame.onclick = () => {
            closeAnimatedModal(document.getElementById('games-library-modal'));
            setupGameLobby('spy');
        };
    }

    const cancelGameBtn = document.getElementById('cancel-game-btn');
    if (cancelGameBtn) {
        cancelGameBtn.onclick = async () => {
            if (lobbyGameUnsub) {
                lobbyGameUnsub();
                lobbyGameUnsub = null;
            }
            gameStartedLocally = false;
            closeAnimatedModal(document.getElementById('flag-game-lobby-modal'));
            const targetChatId = activeGameChatId || currentChatId;
            const targetGameId = activeGameId;
            activeGameId = null;
            activeGameChatId = null;
            if (targetChatId && targetGameId && auth.currentUser) {
                const myUid = auth.currentUser.uid;
                const pRef = ref(db, `games/${targetChatId}/${targetGameId}/players/${myUid}`);
                if (activeLobbyPlayerRef) {
                    try { await onDisconnect(activeLobbyPlayerRef).cancel(); } catch (_) {}
                    activeLobbyPlayerRef = null;
                } else {
                    try { await onDisconnect(pRef).cancel(); } catch (_) {}
                }
                const gSnap = await get(ref(db, `games/${targetChatId}/${targetGameId}`));
                const gVal = gSnap.val();
                if (gVal && gVal.status === 'lobby' && !gVal.rosterLocked) {
                    await remove(pRef);

                    // Track empty lobbies for 5-min closure
                    const pSnap = await get(ref(db, `games/${targetChatId}/${targetGameId}/players`));
                    if (!pSnap.exists() || Object.keys(pSnap.val()).length === 0) {
                        await update(ref(db, `games/${targetChatId}/${targetGameId}`), { emptySince: serverTimestamp() });
                    }
                }
            }
        };
    }

    if (addPollOptionBtn) {
        addPollOptionBtn.onclick = () => {
            if (pollOptionsContainer) {
                const count = pollOptionsContainer.querySelectorAll('input').length;
                if (count >= 10) return; // Limit options
                const input = document.createElement('input');
                input.type = 'text';
                input.className = 'poll-option-input';
                input.placeholder = `Option ${count + 1}`;
                input.style.marginTop = '8px';
                pollOptionsContainer.appendChild(input);
            }
        };
    } else {
        console.error("Element with ID 'add-poll-option-btn' not found.");
    }

    if (closePollModal) {
        closePollModal.onclick = () => {
            closeAnimatedModal(document.getElementById('poll-modal'));
        };
    } else {
        console.error("Element with ID 'close-poll-modal' not found.");
    }

    if (confirmPollBtn) {
        confirmPollBtn.onclick = async () => {
            const question = pollQuestionInput ? pollQuestionInput.value.trim() : '';
            const optionInputs = pollOptionsContainer ? pollOptionsContainer.querySelectorAll('.poll-option-input') : [];
            const options = Array.from(optionInputs).map(i => i.value.trim()).filter(v => v !== "");

            if (!question || options.length < 2) {
                showNotification("Please enter a question and at least 2 options.", "info");
                return;
            }

            if (!currentChatId || !auth.currentUser) {
                showNotification("Please select a chat and be logged in to create a poll.", "error");
                return;
            }

            const pollBasePath = getChatMessagesBasePath(currentChatId);
            if (!pollBasePath) return;
            const mKey = push(ref(db, pollBasePath)).key;
            const senderName = document.getElementById('current-user-name').innerText;
            const updates = {};

            updates[`/${pollBasePath}/${mKey}`] = {
                sender_id: auth.currentUser.uid,
                sender_name: senderName,
                text: `[Poll] ${question}`,
                timestamp: typeof window.getServerTime === 'function' ? window.getServerTime() : Date.now(),
                createdAt: serverTimestamp(),
                poll: { question: question, options: options.map(t => ({ text: t })) }
            };
            if (currentChatId !== BUG_REPORTS_CHANNEL_ID) {
                updates[`/chats/${currentChatId}/last_message`] = `Poll: ${question}`;
                updates[`/chats/${currentChatId}/timestamp`] = serverTimestamp();
            }

            await update(ref(db), updates);
            closeAnimatedModal(document.getElementById('poll-modal'));
        };
    } else {
        console.error("Element with ID 'confirm-poll-btn' not found.");
    }
}

// --- Global Event Delegation for Paperclip Menu ---
document.addEventListener('click', (e) => {
    // 1. Toggle the Paperclip Menu
    const plusBtnClick = e.target.closest('#plus-btn');
    const plusMenu = document.getElementById('plus-menu');

    if (plusBtnClick) {
        e.stopPropagation(); // Stop global click from immediately hiding it
        if (plusMenu) {
            const isOpening = plusMenu.style.display === 'none' || plusMenu.classList.contains('hidden');
            if (isOpening) {
                plusMenu.classList.remove('hidden');
                plusMenu.style.display = 'flex';
                const ep = document.getElementById('emoji-picker');
                if (ep) ep.style.display = 'none';
                if (typeof window.closeCountdownPickerPopover === 'function') window.closeCountdownPickerPopover();
                activeReactionMessageId = null;
            } else {
                plusMenu.style.display = 'none';
                plusMenu.classList.add('hidden');
            }
        }
        return;
    }

    // 2. Handle Menu Options dynamically
    if (e.target.closest('#camera-option-btn')) {
        if (plusMenu) {
            plusMenu.style.display = 'none';
            plusMenu.classList.add('hidden');
        }
        triggerCameraCapture();
        return;
    }
    
    if (e.target.closest('#upload-image-option') || e.target.closest('#upload-file-option')) {
        if (plusMenu) {
            plusMenu.style.display = 'none';
            plusMenu.classList.add('hidden');
        }
        if (typeof window.syncFileUploadAcceptAttribute === 'function') {
            window.syncFileUploadAcceptAttribute();
        }
        document.getElementById('file-upload-input')?.click();
        return;
    }
    
    if (e.target.closest('#create-poll-option')) {
        if (plusMenu) {
            plusMenu.style.display = 'none';
            plusMenu.classList.add('hidden');
        }
        const pollModal = document.getElementById('poll-modal');
        if (pollModal) {
            pollModal.style.display = 'flex';
            // Reset poll inputs
            const pollQ = document.getElementById('poll-question');
            if (pollQ) pollQ.value = '';
            const pollOpts = document.getElementById('poll-options-container');
            if (pollOpts) {
                pollOpts.innerHTML = '<label>Options</label><input type="text" class="poll-option-input" placeholder="Option 1"><input type="text" class="poll-option-input" placeholder="Option 2">';
            }
        }
        return;
    }
    
    if (e.target.closest('#open-games-option')) {
        if (plusMenu) {
            plusMenu.style.display = 'none';
            plusMenu.classList.add('hidden');
        }
        const gamesModal = document.getElementById('games-library-modal');
        if (gamesModal) gamesModal.style.display = 'flex';
        return;
    }

    if (e.target.closest('#countdown-option-btn')) {
        if (plusMenu) {
            plusMenu.style.display = 'none';
            plusMenu.classList.add('hidden');
        }
        if (typeof window.toggleCountdownPickerPopover === 'function') {
            window.toggleCountdownPickerPopover(true);
        }
        return;
    }

    if (e.target.closest('#clipboard-paste-option')) {
        if (plusMenu) {
            plusMenu.style.display = 'none';
            plusMenu.classList.add('hidden');
        }
        window.pasteLastCopiedItem();
        return;
    }

    // 3. Close menu when clicking outside
    if (!e.target.closest('#plus-menu')) {
        if (plusMenu && (plusMenu.style.display !== 'none' || !plusMenu.classList.contains('hidden'))) {
            plusMenu.style.display = 'none';
            plusMenu.classList.add('hidden');
        }
    }
});

window.pasteLastCopiedItem = async function() {
    // Close the existing attachment menu if open
    const activeMenu = document.getElementById('plus-menu');
    if (activeMenu) {
        activeMenu.style.display = 'none';
        activeMenu.classList.add('hidden');
    }

    if (!currentChatId || !auth?.currentUser) {
        if (typeof showNotification === 'function') {
            showNotification("Please select a chat first", "info");
        }
        return;
    }

    try {
        // 1. Trigger permission check if supported by the browser/WebView
        if (navigator.permissions && navigator.permissions.query) {
            try {
                await navigator.permissions.query({ name: 'clipboard-read' });
            } catch (_) {}
        }

        // 2. Read clipboard items (triggers the "Allow access to clipboard?" prompt)
        if (navigator.clipboard && navigator.clipboard.read) {
            const clipboardItems = await navigator.clipboard.read();
            if (!clipboardItems || clipboardItems.length === 0) {
                return showNotification("Clipboard is empty", "info");
            }

            // Get the most recent item
            const item = clipboardItems[0];

            // Check for an image first
            const imageType = item.types.find(type => type.startsWith('image/'));
            if (imageType) {
                const blob = await item.getType(imageType);
                const maxSizeBytes = window.getUploadMaxSizeBytes();
                const maxSizeMB = window.getUploadMaxSizeMB();
                if (blob.size > maxSizeBytes) {
                    return showNotification(`Pasted image is too large! Max upload size is ${maxSizeMB} MB.`, "error");
                }

                const ext = (imageType.split('/')[1] || 'png').replace(/[^a-z0-9]/gi, '');
                const file = new File([blob], `pasted_${Date.now()}.${ext}`, { type: imageType });

                // Stage pasted image in the composer preview tray
                if (typeof stageAttachmentsForComposer === 'function') {
                    stageAttachmentsForComposer([file], 'Clipboard Paste');
                }
                return;
            }

            // If no image, check if the user copied plain text
            if (item.types.includes('text/plain')) {
                const textBlob = await item.getType('text/plain');
                const text = await textBlob.text();
                const inputEl = document.getElementById('message-input') || document.querySelector('input[placeholder*="message" i]');
                if (inputEl && text) {
                    inputEl.value = (inputEl.value ? inputEl.value + ' ' : '') + text;
                    if (typeof updateInputButtons === 'function') updateInputButtons();
                    inputEl.focus();
                    return;
                }
            }
        }

        // Fallback to readText() if clipboard.read() is not supported
        if (navigator.clipboard && navigator.clipboard.readText) {
            const text = await navigator.clipboard.readText();
            const inputEl = document.getElementById('message-input') || document.querySelector('input[placeholder*="message" i]');
            if (inputEl && text) {
                inputEl.value = (inputEl.value ? inputEl.value + ' ' : '') + text;
                if (typeof updateInputButtons === 'function') updateInputButtons();
                inputEl.focus();
                return;
            }
        }

        showNotification("Nothing found in clipboard to paste", "info");
    } catch (err) {
        console.error("[Clipboard] Permission denied or read failed:", err);
        showNotification("Clipboard access denied. Please allow clipboard permission in your browser/app settings.", "error");
    }
};

window.uploadPastedChatImage = async function(blob) {
    if (!blob) return;
    if (!currentChatId) {
        if (typeof showNotification === 'function') showNotification("Please select a chat first", "error");
        return;
    }

    const maxSizeBytes = window.getUploadMaxSizeBytes();
    const maxSizeMB = window.getUploadMaxSizeMB();
    if (blob.size > maxSizeBytes) {
        if (typeof showNotification === 'function') showNotification(`Pasted image is too large! Max upload size is ${maxSizeMB} MB.`, "error");
        return;
    }

    const ext = (blob.type?.split('/')[1] || 'png').replace(/[^a-z0-9]/gi, '');
    const namedFile = blob instanceof File && blob.name
        ? blob
        : new File([blob], `pasted_${Date.now()}.${ext || 'png'}`, { type: blob.type || 'image/png' });

    console.log('[Clipboard] Staging pasted image into composer tray:', namedFile.name, namedFile.size);
    if (typeof stageAttachmentsForComposer === 'function') {
        stageAttachmentsForComposer([namedFile], 'Pasted Image');
    }
};
window.handleChatPastedImage = window.uploadPastedChatImage;

const messageInput = document.getElementById('message-input');
let composerToolsManuallyExpanded = false;

function syncComposerTypingMode(reason = 'sync') {
    const wrapper = document.getElementById('message-input-wrapper');
    const input = document.getElementById('message-input');
    if (!wrapper || !input) return;

    if (reason === 'input' || reason === 'send') {
        composerToolsManuallyExpanded = false;
    }

    const val = input.value || '';
    const hasDraft = val.trim().length > 0;
    if (val.length === 0 || !hasDraft) {
        composerToolsManuallyExpanded = false;
        wrapper.classList.remove('is-typing');
        return;
    }

    if (hasDraft && !composerToolsManuallyExpanded) {
        wrapper.classList.add('is-typing');
    } else {
        wrapper.classList.remove('is-typing');
    }
}

if (messageInput) {
    messageInput.addEventListener('input', () => syncComposerTypingMode('input'));
    messageInput.addEventListener('focus', () => syncComposerTypingMode('focus'));
}

const composerExpandToolsBtn = document.getElementById('composer-expand-tools-btn');
if (composerExpandToolsBtn) {
    composerExpandToolsBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        composerToolsManuallyExpanded = true;
        document.getElementById('message-input-wrapper')?.classList.remove('is-typing');
    });
}

function autoResizeMessageInput() {
    if (!messageInput) return;
    const minH = document.body.classList.contains('orion-beta') ? 38 : 42;
    const prevH = messageInput.style.height;
    messageInput.style.height = 'auto';
    if (!messageInput.value) {
        messageInput.style.height = minH + 'px';
        messageInput.style.overflowY = 'hidden';
        messageInput.scrollTop = 0;
        if (prevH !== messageInput.style.height && typeof window.positionReplyPreview === 'function') {
            window.positionReplyPreview();
        }
        return;
    }
    const nextH = Math.min(Math.max(messageInput.scrollHeight, minH), 120);
    messageInput.style.height = nextH + 'px';
    messageInput.style.overflowY = messageInput.scrollHeight > 120 ? 'auto' : 'hidden';
    if (prevH !== messageInput.style.height && typeof window.positionReplyPreview === 'function') {
        window.positionReplyPreview();
    }
}

/* ---------------- MOBILE KEYBOARD DETECTION ---------------- */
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

    function syncMobileKeyboardState() {
        const isMobile = window.innerWidth <= 768;
        if (!isMobile) {
            if (document.body.classList.contains('mobile-keyboard-open')) {
                document.body.classList.remove('mobile-keyboard-open');
                document.documentElement.style.removeProperty('--mobile-vvh');
                if (typeof window.positionReplyPreview === 'function') window.positionReplyPreview();
            }
            baselineHeight = window.innerHeight;
            return;
        }

        const vv = window.visualViewport;
        const vvHeight = vv ? vv.height : window.innerHeight;
        const activeIsInput = isSoftKeyboardTarget(document.activeElement);
        const viewportShrunk = vv ? (vvHeight < window.innerHeight * 0.78 || vvHeight < baselineHeight * 0.78) : false;
        const shouldOpen = activeIsInput || viewportShrunk;
        const wasOpen = document.body.classList.contains('mobile-keyboard-open');

        if (shouldOpen) {
            const feed = document.getElementById('messages-container') || document.getElementById('chat-messages');
            const wasNearBottom = feed
                ? (feed.scrollHeight - feed.scrollTop - feed.clientHeight <= 140 || Boolean(typeof userPinnedToBottom !== 'undefined' && userPinnedToBottom))
                : false;

            document.documentElement.style.setProperty('--mobile-vvh', `${Math.round(vvHeight)}px`);
            document.body.classList.add('mobile-keyboard-open');

            if (!wasOpen || vv) {
                requestAnimationFrame(() => {
                    if (typeof window.positionReplyPreview === 'function') window.positionReplyPreview();
                    if (feed && wasNearBottom) {
                        feed.scrollTo({ top: feed.scrollHeight, behavior: wasOpen ? 'auto' : 'smooth' });
                    }
                });
            }
        } else {
            const viewportRestored = !vv || vvHeight >= window.innerHeight * 0.85;
            if (viewportRestored && !activeIsInput) {
                baselineHeight = Math.max(baselineHeight, window.innerHeight);
                if (wasOpen) {
                    document.body.classList.remove('mobile-keyboard-open');
                    document.documentElement.style.removeProperty('--mobile-vvh');
                    requestAnimationFrame(() => {
                        if (typeof window.positionReplyPreview === 'function') window.positionReplyPreview();
                    });
                }
            }
        }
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
    });

    document.addEventListener('focusout', () => {
        if (window.innerWidth > 768) return;
        if (focusOutTimer) clearTimeout(focusOutTimer);
        focusOutTimer = setTimeout(() => {
            focusOutTimer = null;
            syncMobileKeyboardState();
        }, 120);
    });

    if (window.visualViewport) {
        window.visualViewport.addEventListener('resize', syncMobileKeyboardState);
        window.visualViewport.addEventListener('scroll', syncMobileKeyboardState);
    }
    window.addEventListener('resize', syncMobileKeyboardState);
})();

messageInput.onkeydown = (e) => {
    if (e.key === 'Escape') {
        exitEditMode();
        exitReplyMode();
        closeMentionDropdown();
    }

    if (isMentionMode) {
        const items = document.querySelectorAll('.mention-item');
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            mentionSelectedIndex = (mentionSelectedIndex + 1) % items.length;
            renderMentionDropdownList();
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            mentionSelectedIndex = (mentionSelectedIndex - 1 + items.length) % items.length;
            renderMentionDropdownList();
        } else if (e.key === 'Enter' || e.key === 'Tab') {
            if (items.length > 0) {
                e.preventDefault();
                items[mentionSelectedIndex].click();
            }
        }
    } else if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendMessage();
    }
};

function closeMentionDropdown() {
    isMentionMode = false;
    mentionStartIndex = -1;
    document.getElementById('mention-dropdown').style.display = 'none';
}

function renderMentionDropdownList(filter = "") {
    const dropdown = document.getElementById('mention-dropdown');
    let candidates = Array.from(currentChatMemberNames.values());
    if (currentChatCreatorId) { // Check if it's a group chat context
        candidates.unshift("everyone");
    }
    const filtered = candidates.filter(name => name.toLowerCase().includes(filter.toLowerCase()));

    if (filtered.length === 0) {
        closeMentionDropdown();
        return;
    }

    dropdown.innerHTML = '';
    filtered.forEach((name, index) => {
        const div = document.createElement('div');
        div.className = `mention-item ${index === mentionSelectedIndex ? 'active' : ''}`;
        
        let highlightedName = escapeHTML(name);
        if (filter) {
            const regex = new RegExp(`(${filter})`, 'gi');
            highlightedName = highlightedName.replace(regex, '<span class="mention-match">$1</span>');
        }
        
        div.innerHTML = `
            <div class="mention-avatar">${window.getOrionSvg('user', 15)}</div>
            <span class="mention-name">${highlightedName}</span>
        `;

        div.onclick = () => {
            const text = messageInput.value;
            const before = text.substring(0, mentionStartIndex);
            const after = text.substring(messageInput.selectionStart);
            messageInput.value = `${before}@${name} ${after}`;
            closeMentionDropdown();
            messageInput.focus();
        };
        dropdown.appendChild(div);
    });
    twemoji.parse(dropdown);

    dropdown.style.display = 'flex';
    // Ensure index doesn't go out of bounds after filtering
    if (mentionSelectedIndex >= filtered.length) mentionSelectedIndex = 0;
}

messageInput.oninput = (e) => {
    const val = e.target.value;
    const cursor = e.target.selectionStart;
    const lastChar = val.charAt(cursor - 1);
    const textBeforeCursor = val.substring(0, cursor);
    
    // Detect @ trigger (at start of line or after a space)
    const mentionMatch = textBeforeCursor.match(/@(\w*)$/);
    
    if (mentionMatch) {
        isMentionMode = true;
        mentionStartIndex = textBeforeCursor.lastIndexOf('@');
        const query = mentionMatch[1];
        renderMentionDropdownList(query);
    } else {
        closeMentionDropdown();
    }

    // Real-time typing status (2.5s write throttle, 4s idle removal)
    if (val.trim().length > 0) {
        updateTypingStatus(true);
        clearTimeout(typingTimeout);
        typingTimeout = setTimeout(() => {
            updateTypingStatus(false);
            typingTimeout = null;
        }, 4000);
    } else {
        updateTypingStatus(false);
    }
    updateInputButtons();
    autoResizeMessageInput();
};

function collectClipboardOrDroppedFiles(dataTransfer) {
    if (!dataTransfer) return [];
    const directFiles = dataTransfer.files && dataTransfer.files.length ? Array.from(dataTransfer.files) : [];
    if (directFiles.length > 0) return directFiles;
    if (dataTransfer.items && dataTransfer.items.length) {
        return Array.from(dataTransfer.items)
            .filter(item => item.kind === 'file')
            .map(item => item.getAsFile())
            .filter(Boolean);
    }
    return [];
}

window.addEventListener('paste', (event) => {
    const cd = event.clipboardData || window.clipboardData;
    const files = collectClipboardOrDroppedFiles(cd);
    if (files.length === 0) return;

    const targetEl = event.target instanceof HTMLElement ? event.target : null;
    if (targetEl && targetEl.id !== 'message-input' && targetEl.closest('.modal')) {
        return;
    }

    if (currentChatId) {
        event.preventDefault();
        stageAttachmentsForComposer(files, 'Paste');
    }
}, true);

document.addEventListener('beforeinput', (event) => {
    const files = collectClipboardOrDroppedFiles(event.dataTransfer);
    if (files.length > 0 && currentChatId) {
        event.preventDefault();
        stageAttachmentsForComposer(files, 'Paste');
    }
}, true);

let stagedAttachments = [];

function getUploadProgressTargetLabel(fileName, mediaKind = 'file') {
    if (mediaKind === 'photo' || mediaKind === false) return 'photo';
    if (mediaKind === 'video' || mediaKind === true) return 'video';
    const cleanName = String(fileName || '').trim();
    return cleanName || 'file';
}

function showUploadProgressBubble(mediaKind = 'photo', fileName = '') {
    const feed = document.getElementById('messages-container');
    if (!feed) return null;
    if (typeof clearChatEmptyState === 'function') clearChatEmptyState(feed);

    const targetLabel = getUploadProgressTargetLabel(fileName, mediaKind);
    const tempEl = document.createElement('div');
    tempEl.className = 'msg-wrapper sent own upload-progress-wrapper';
    tempEl.dataset.uploadTempId = `up_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    tempEl.dataset.targetLabel = targetLabel;
    tempEl.innerHTML = `
        <div class="msg-content-col">
            <div class="msg-bubble upload-progress-bubble">
                <div class="upload-progress-header">
                    <span class="upload-ring-spinner" aria-hidden="true"></span>
                    <span class="upload-progress-text">Uploading ${escapeHTML(targetLabel)}... 0%</span>
                </div>
                <div class="upload-progress-track" aria-hidden="true">
                    <div class="upload-progress-fill" style="width: 0%;"></div>
                </div>
            </div>
        </div>
    `;
    feed.appendChild(tempEl);
    feed.scrollTop = feed.scrollHeight;
    return tempEl;
}

function updateUploadProgressBubble(tempEl, pct, mediaKind = 'file', statusLabel = null, fileName = '', barPctOverride = null) {
    if (!tempEl) return;
    const textEl = tempEl.querySelector('.upload-progress-text');
    const fillEl = tempEl.querySelector('.upload-progress-fill');
    const trackEl = tempEl.querySelector('.upload-progress-track');
    const targetLabel = tempEl.dataset.targetLabel || getUploadProgressTargetLabel(fileName, mediaKind);
    const clamped = (typeof pct === 'number' && Number.isFinite(pct))
        ? Math.max(0, Math.min(100, Math.round(pct)))
        : null;
    const barPct = clamped !== null
        ? clamped
        : ((typeof barPctOverride === 'number' && Number.isFinite(barPctOverride))
            ? Math.max(0, Math.min(100, Math.round(barPctOverride)))
            : null);

    if (fillEl && barPct !== null) {
        fillEl.style.width = `${barPct}%`;
    }
    if (trackEl) {
        trackEl.classList.toggle('is-indeterminate', clamped === null);
    }
    if (!textEl) return;
    if (statusLabel) {
        textEl.textContent = clamped !== null ? `${statusLabel} ${clamped}%` : statusLabel;
    } else if (clamped !== null) {
        textEl.textContent = `Uploading ${targetLabel}... ${clamped}%`;
    } else {
        textEl.textContent = `Uploading ${targetLabel}...`;
    }
}

function removeUploadProgressBubble(tempEl) {
    if (tempEl && tempEl.parentNode) {
        tempEl.remove();
    }
}

function detectChatUploadMediaKind(file) {
    const mime = String(file?.type || '').toLowerCase();
    const name = String(file?.name || '').toLowerCase();
    const isImage = mime.startsWith('image/') || (!mime && /\.(png|jpe?g|gif|webp|bmp|svg|avif|heic|heif)$/i.test(name));
    const isVideo = mime.startsWith('video/') || (!mime && /\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(name));
    return {
        isImage,
        isVideo,
        isOtherFile: !isImage && !isVideo,
        label: isVideo ? 'video' : (isImage ? 'photo' : 'file')
    };
}

function focusComposerInputSafe() {
    const msgInputEl = document.getElementById('message-input');
    if (!msgInputEl) return;
    try {
        msgInputEl.focus({ preventScroll: true });
    } catch (_) {
        msgInputEl.focus();
    }
}

function renderComposerAttachmentTray() {
    const tray = document.getElementById('composer-attachment-tray');
    const chatContainer = document.getElementById('chat-container');
    if (!tray) return;

    tray.innerHTML = '';
    if (!Array.isArray(stagedAttachments) || stagedAttachments.length === 0) {
        tray.style.display = 'none';
        if (chatContainer) chatContainer.classList.remove('o2-has-staged-attachments');
        if (typeof window.positionReplyPreview === 'function') window.positionReplyPreview();
        return;
    }

    stagedAttachments.forEach((item) => {
        const chip = document.createElement('div');
        chip.className = 'staged-attachment-item';
        chip.dataset.attachmentId = item.id;

        if (item.kind.isImage && item.previewUrl) {
            const mediaBox = document.createElement('div');
            mediaBox.className = 'staged-attachment-media';
            const img = document.createElement('img');
            img.className = 'staged-attachment-thumb';
            img.src = item.previewUrl;
            img.alt = item.file.name || 'Staged photo';
            mediaBox.appendChild(img);
            chip.appendChild(mediaBox);
        } else if (item.kind.isVideo && item.previewUrl) {
            const mediaBox = document.createElement('div');
            mediaBox.className = 'staged-attachment-media';
            const video = document.createElement('video');
            video.className = 'staged-attachment-thumb';
            video.muted = true;
            video.playsInline = true;
            video.setAttribute('muted', '');
            video.setAttribute('playsinline', '');
            video.preload = 'metadata';
            video.src = item.previewUrl;
            video.addEventListener('loadedmetadata', () => {
                try {
                    if (video.duration && Number.isFinite(video.duration)) {
                        video.currentTime = Math.min(0.1, video.duration * 0.05);
                    }
                } catch (_) {}
            }, { once: true });

            const playBadge = document.createElement('span');
            playBadge.className = 'staged-video-badge';
            playBadge.setAttribute('aria-hidden', 'true');
            playBadge.innerHTML = `<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"></polygon></svg>`;

            mediaBox.appendChild(video);
            mediaBox.appendChild(playBadge);
            chip.appendChild(mediaBox);
        } else {
            const pill = document.createElement('div');
            pill.className = 'staged-file-pill';
            const fileName = item.file.name || 'Attachment';
            const fileSizeStr = formatStorageBytes(item.file.size || 0);
            pill.innerHTML = `
                <span class="staged-file-pill-icon" aria-hidden="true">${window.getOrionSvg('fileText', 18)}</span>
                <span class="staged-file-pill-meta">
                    <span class="staged-file-pill-name" title="${escapeHTML(fileName)}">${escapeHTML(fileName)}</span>
                    <span class="staged-file-pill-size">${escapeHTML(fileSizeStr)}</span>
                </span>
            `;
            chip.appendChild(pill);
        }

        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'staged-attachment-remove';
        removeBtn.setAttribute('aria-label', `Remove ${item.file.name || 'attachment'}`);
        removeBtn.title = 'Remove';
        removeBtn.textContent = '×';
        removeBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            removeStagedAttachment(item.id);
        });
        chip.appendChild(removeBtn);

        tray.appendChild(chip);
    });

    tray.style.display = 'flex';
    if (chatContainer) chatContainer.classList.add('o2-has-staged-attachments');
    if (typeof window.positionReplyPreview === 'function') window.positionReplyPreview();
}

function removeStagedAttachment(attachmentId) {
    const idx = stagedAttachments.findIndex(item => item.id === attachmentId);
    if (idx === -1) return;
    const [removed] = stagedAttachments.splice(idx, 1);
    if (removed?.previewUrl) {
        try { URL.revokeObjectURL(removed.previewUrl); } catch (_) {}
    }
    renderComposerAttachmentTray();
    updateInputButtons();
}

function clearStagedAttachments() {
    if (Array.isArray(stagedAttachments)) {
        stagedAttachments.forEach((item) => {
            if (item?.previewUrl) {
                try { URL.revokeObjectURL(item.previewUrl); } catch (_) {}
            }
        });
    }
    stagedAttachments = [];
    renderComposerAttachmentTray();
    updateInputButtons();
}
window.clearStagedAttachments = clearStagedAttachments;

function stageAttachmentsForComposer(fileList, sourceLabel = 'File') {
    const files = Array.from(fileList || []).filter(Boolean);
    if (files.length === 0) return false;

    if (!currentChatId) {
        showNotification("Please select a chat first", "error");
        return false;
    }

    const maxSizeBytes = window.getUploadMaxSizeBytes();
    const maxSizeMB = window.getUploadMaxSizeMB();
    const allowAnyFile = window.isGlobalAdmin();
    let stagedCount = 0;

    for (const file of files) {
        if (typeof file.size !== 'number' || file.size === 0) {
            showNotification(`"${file.name || 'File'}" is empty (0 bytes).`, "error");
            continue;
        }
        if (file.size > maxSizeBytes) {
            showNotification(`File is too large! Max upload size for your account is ${maxSizeMB} MB.`, "error");
            continue;
        }

        const kind = detectChatUploadMediaKind(file);
        if (kind.isOtherFile && !allowAnyFile) {
            showNotification("Only administrators can upload non-media files.", "error");
            continue;
        }

        let previewUrl = null;
        if (kind.isImage || kind.isVideo) {
            try {
                previewUrl = URL.createObjectURL(file);
            } catch (_) {
                previewUrl = null;
            }
        }

        stagedAttachments.push({
            id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
            file,
            previewUrl,
            kind
        });
        stagedCount++;
        console.log(`[STAGE] ${sourceLabel} staged: ${file.name}, Size: ${(file.size / 1024 / 1024).toFixed(2)} MB`);
    }

    if (stagedCount > 0) {
        renderComposerAttachmentTray();
        updateInputButtons();
        focusComposerInputSafe();
        return true;
    }
    return false;
}
window.stageAttachmentsForComposer = stageAttachmentsForComposer;

async function sendStagedAttachmentMessage(stagedItem, { destChatId = currentChatId, captionText = '', replyToPayload = null } = {}) {
    const file = stagedItem?.file || stagedItem;
    if (!file) return;
    if (!destChatId) {
        showNotification("Please select a chat first", "error");
        return;
    }

    const initialKind = stagedItem?.kind || detectChatUploadMediaKind(file);
    let uploadBubbleEl = null;
    let latestPct = file.size > RESUMABLE_UPLOAD_THRESHOLD_BYTES ? 0 : null;
    let latestBarPct = file.size > RESUMABLE_UPLOAD_THRESHOLD_BYTES ? 0 : 12;
    let latestStatus = null;
    let currentTargetLabel = getUploadProgressTargetLabel(file.name, initialKind.label);
    let uploadFinished = false;

    const revealTimer = setTimeout(() => {
        if (uploadFinished || uploadBubbleEl) return;
        uploadBubbleEl = showUploadProgressBubble(initialKind.label, file.name);
        if (uploadBubbleEl) {
            uploadBubbleEl.dataset.targetLabel = currentTargetLabel;
            updateUploadProgressBubble(uploadBubbleEl, latestPct, initialKind.label, latestStatus, file.name, latestBarPct);
        }
    }, 280);

    let selectedFile = file;
    try {
        // Upload chat photos & videos at full original quality/resolution (only convert HEIC/HEIF for browser compatibility)
        const isHeic = Boolean(
            file.type === 'image/heic' ||
            file.type === 'image/heif' ||
            /\.(heic|heif)$/i.test(file.name || '')
        );
        if (isHeic && typeof heic2any === 'function') {
            try {
                await new Promise(r => setTimeout(r, 0));
                const convertedBlob = await heic2any({ blob: file, toType: 'image/jpeg', quality: 0.95 });
                const singleBlob = Array.isArray(convertedBlob) ? convertedBlob[0] : convertedBlob;
                const convertedName = (file.name || 'photo.heic').replace(/\.(heic|heif)$/i, '.jpg');
                selectedFile = new File([singleBlob], convertedName, { type: 'image/jpeg', lastModified: Date.now() });
                console.log(`[UPLOAD] Converted HEIC for browser display: ${selectedFile.name}`);
            } catch (heicErr) {
                console.warn('[UPLOAD] HEIC conversion skipped or failed:', heicErr);
                selectedFile = file;
            }
        }

        const finalKind = detectChatUploadMediaKind(selectedFile);
        currentTargetLabel = getUploadProgressTargetLabel(selectedFile.name, finalKind.label);
        if (uploadBubbleEl) {
            uploadBubbleEl.dataset.targetLabel = currentTargetLabel;
        }

        const driveUrl = await uploadMediaToDrive(selectedFile, 'chat', (pct, statusLabel = null, barPctOverride = null) => {
            latestPct = (typeof pct === 'number' && Number.isFinite(pct)) ? pct : null;
            latestStatus = statusLabel || null;
            if (typeof barPctOverride === 'number' && Number.isFinite(barPctOverride)) {
                latestBarPct = barPctOverride;
            } else if (latestPct !== null) {
                latestBarPct = latestPct;
            }
            if (uploadBubbleEl) {
                updateUploadProgressBubble(uploadBubbleEl, latestPct, finalKind.label, latestStatus, selectedFile.name, latestBarPct);
            }
        });

        const isBugReportsDest = destChatId === BUG_REPORTS_CHANNEL_ID;
        const msgBasePath = getChatMessagesBasePath(destChatId);
        if (!msgBasePath) throw new Error('Cannot determine message path for media upload.');
        const msgRef = push(ref(db, msgBasePath));
        const msgId = msgRef.key;
        const senderName = document.getElementById('current-user-name')?.innerText || auth.currentUser?.displayName || "User";
        let identityName = senderName;
        if (!isBugReportsDest) {
            try {
                const chatSnap = await get(ref(db, `chats/${destChatId}`));
                const chatData = chatSnap.val();
                if (chatData?.isChannel) {
                    identityName = chatData.title || senderName;
                }
            } catch (e) {
                console.warn('[UPLOAD] Could not fetch chat title for identity:', e);
            }
        }

        const localTimestamp = typeof window.getServerTime === 'function' ? window.getServerTime() : Date.now();
        const { isImage, isVideo, isOtherFile } = finalKind;
        const cleanCaption = String(captionText || '').trim();
        const msgPayload = {
            sender: auth.currentUser.uid,
            sender_id: auth.currentUser.uid,
            sender_name: identityName,
            text: cleanCaption,
            imageUrl: isImage ? driveUrl : null,
            videoUrl: isVideo ? driveUrl : null,
            timestamp: localTimestamp,
            createdAt: serverTimestamp()
        };

        if (replyToPayload) {
            msgPayload.reply_to = replyToPayload;
        }

        if (isOtherFile) {
            const uploadedFileId = window.extractDriveFileId(driveUrl) || '';
            const directFileUrl = uploadedFileId
                ? `https://drive.google.com/uc?export=download&id=${uploadedFileId}`
                : driveUrl;
            msgPayload.type = 'file';
            msgPayload.fileUrl = directFileUrl;
            msgPayload.fileId = uploadedFileId;
            msgPayload.fileName = selectedFile.name || 'File';
            msgPayload.fileSize = Number(selectedFile.size || 0);
            msgPayload.mimeType = selectedFile.type || 'application/octet-stream';
        }

        await update(msgRef, msgPayload);

        uploadFinished = true;
        clearTimeout(revealTimer);
        if (currentChatId === destChatId && msgId) {
            renderMessage({ ...msgPayload, timestamp: localTimestamp }, false, msgId);
        }
        removeUploadProgressBubble(uploadBubbleEl);
        uploadBubbleEl = null;

        const mediaSummary = isImage ? "Sent an image" : (isVideo ? "Sent a video" : "Sent a file");
        const lastMsgText = cleanCaption
            ? `${isImage ? '[Photo]' : (isVideo ? '[Video]' : '[File]')} ${cleanCaption.length > 80 ? cleanCaption.slice(0, 77) + '...' : cleanCaption}`
            : mediaSummary;

        if (isBugReportsDest) {
            markBugReportSentNow(auth.currentUser.uid);
            dispatchBugReportToAppsScript({
                username: identityName,
                message: cleanCaption || `[Attachment: ${selectedFile.name || 'file'}]`
            });
            showNotification("Bug report logged for review!", "success");
        } else {
            const chatUpdates = {};
            chatUpdates[`/chats/${destChatId}/last_message`] = lastMsgText;
            chatUpdates[`/chats/${destChatId}/timestamp`] = serverTimestamp();

            try {
                const membersSnap = await get(ref(db, `members/${destChatId}`));
                const members = membersSnap.val();
                if (members) {
                    const isEveryoneMentioned = cleanCaption ? /@everyone\b/i.test(cleanCaption) : false;
                    Object.keys(members).forEach(uid => {
                        if (uid !== auth.currentUser.uid) {
                            chatUpdates[`/unread/${uid}/${destChatId}`] = true;
                            if (cleanCaption) {
                                const targetName = currentChatMemberNames.get(uid);
                                const mentionRegex = targetName ? new RegExp(`@${targetName}\\b`, 'i') : null;
                                if (isEveryoneMentioned || (mentionRegex && mentionRegex.test(cleanCaption))) {
                                    chatUpdates[`/mentions/${uid}/${destChatId}`] = increment(1);
                                }
                            }
                        }
                    });
                }
                await update(ref(db), chatUpdates);

                if (members) {
                    const recipientUids = Object.keys(members).filter(uid => uid !== auth.currentUser.uid);
                    (async () => {
                        for (const rUid of recipientUids) {
                            try {
                                const userSnap = await get(ref(db, `users/${rUid}/fcmToken`));
                                const recipientFcmToken = userSnap.val();
                                if (recipientFcmToken) {
                                    sendPushNotification(recipientFcmToken, identityName, lastMsgText, { chatId: destChatId });
                                }
                            } catch (notifyErr) {
                                console.error("[FCM Worker] Error notifying recipient for media:", rUid, notifyErr);
                            }
                        }
                    })().catch(err => console.warn('[UPLOAD] Background notification dispatch error:', err));
                }
            } catch (dbErr) {
                console.warn('[UPLOAD] Failed to update chat metadata/unread:', dbErr);
            }
        }

        showNotification("Sent!", "success");
    } catch (error) {
        console.error("Upload failed:", error);
        showNotification(error?.message ? `Upload failed: ${error.message}` : "Media upload failed", "error");
    } finally {
        uploadFinished = true;
        clearTimeout(revealTimer);
        removeUploadProgressBubble(uploadBubbleEl);
    }
}

// Reusable media & file upload handler (immediate upload entrypoint retained for compatibility)
async function handleMediaUpload(file, sourceLabel = 'File') {
    if (!file) return;
    if (!currentChatId) {
        showNotification("Please select a chat first", "error");
        return;
    }

    const maxSizeBytes = window.getUploadMaxSizeBytes();
    const maxSizeMB = window.getUploadMaxSizeMB();
    if (file.size > maxSizeBytes) {
        return showNotification(`File is too large! Max upload size for your account is ${maxSizeMB} MB.`, "error");
    }

    console.log(`[UPLOAD] ${sourceLabel} selected: ${file.name}, Size: ${(file.size / 1024 / 1024).toFixed(2)} MB`);
    await sendStagedAttachmentMessage({ file, kind: detectChatUploadMediaKind(file) }, { destChatId: currentChatId });
}

const chatContainerDropTarget = document.getElementById('chat-container');
if (chatContainerDropTarget) {
    chatContainerDropTarget.addEventListener('dragover', (e) => {
        if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) {
            e.preventDefault();
        }
    });
    chatContainerDropTarget.addEventListener('drop', (e) => {
        const files = e.dataTransfer?.files;
        if (!files || files.length === 0) return;
        e.preventDefault();
        stageAttachmentsForComposer(files, 'Drag & Drop');
    });
}

const fileUploadInput = document.getElementById('file-upload-input');
if (fileUploadInput) {
    fileUploadInput.onchange = (e) => {
        const selectedFiles = e.target.files ? Array.from(e.target.files) : [];
        if (selectedFiles.length === 0) return;

        try {
            stageAttachmentsForComposer(selectedFiles, 'File');
        } finally {
            fileUploadInput.value = '';
        }
    };
}

window.openPcCameraModal = async function() {
    let stream;
    try {
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    } catch (err) {
        console.error("[Camera] Webcam access failed:", err);
        if (typeof showNotification === 'function') {
            showNotification("Could not access webcam. Check browser permissions.", "error");
        }
        return;
    }

    const existing = document.getElementById('pc-camera-modal');
    if (existing) existing.remove();

    const modal = document.createElement('div');
    modal.id = 'pc-camera-modal';
    modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.8);display:flex;align-items:center;justify-content:center;z-index:10000;padding:20px;backdrop-filter:blur(4px);';
    modal.innerHTML = `
        <div style="background:#1e1e2a;border:1px solid rgba(255,255,255,0.12);border-radius:14px;padding:16px;max-width:480px;width:100%;color:#fff;display:flex;flex-direction:column;gap:12px;">
            <video id="pc-camera-video" autoplay playsinline style="width:100%;border-radius:10px;background:#000;max-height:360px;object-fit:cover;"></video>
            <div style="display:flex;gap:10px;">
                <button type="button" id="pc-camera-cancel" style="flex:1;padding:10px;border-radius:8px;border:none;background:rgba(255,255,255,0.1);color:#fff;cursor:pointer;font-weight:600;">Cancel</button>
                <button type="button" id="pc-camera-snap" style="flex:1;padding:10px;border-radius:8px;border:none;background:#4CAF50;color:#fff;cursor:pointer;font-weight:600;display:inline-flex;align-items:center;justify-content:center;gap:6px;"><span class="orion-ui-icon">${window.getOrionSvg('camera', 16)}</span><span>Take Photo</span></button>
            </div>
        </div>
    `;
    document.body.appendChild(modal);
    if (window.twemoji) twemoji.parse(modal);

    const video = document.getElementById('pc-camera-video');
    video.srcObject = stream;

    const cleanup = () => {
        stream.getTracks().forEach(track => track.stop());
        modal.remove();
    };

    modal.addEventListener('click', (ev) => {
        if (ev.target === modal) cleanup();
    });

    document.getElementById('pc-camera-cancel').onclick = cleanup;

    const snapBtn = document.getElementById('pc-camera-snap');
    snapBtn.onclick = () => {
        snapBtn.disabled = true;
        const canvas = document.createElement('canvas');
        canvas.width = video.videoWidth || 640;
        canvas.height = video.videoHeight || 480;
        canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);

        canvas.toBlob((blob) => {
            cleanup();
            if (!blob) return;
            const file = new File([blob], `camera_${Date.now()}.jpg`, { type: 'image/jpeg' });
            stageAttachmentsForComposer([file], 'Camera');
        }, 'image/jpeg', 0.9);
    };
};

function triggerCameraCapture() {
    const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    if (!isMobile && navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
        window.openPcCameraModal();
    } else {
        document.getElementById('camera-input')?.click();
    }
}

const cameraInput = document.getElementById('camera-input');
const cameraBtn = document.getElementById('camera-btn');
if (cameraBtn && cameraInput) {
    cameraBtn.onclick = triggerCameraCapture;
}
if (cameraInput) {
    cameraInput.onchange = (e) => {
        const selectedFiles = e.target.files ? Array.from(e.target.files) : [];
        if (selectedFiles.length === 0) return;

        try {
            stageAttachmentsForComposer(selectedFiles, 'Camera');
        } finally {
            cameraInput.value = '';
        }
    };
}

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

    if (!currentChatId) {
        if (plusBtn) plusBtn.style.display = 'none';
        if (cameraBtn) cameraBtn.style.display = 'none';
        sendBtn.style.display = 'none';
        return;
    }

    const isMobile = window.innerWidth <= 768;
    const hasText = input.value.trim().length > 0;
    const hasStaged = Array.isArray(stagedAttachments) && stagedAttachments.length > 0;

    if (hasText || hasStaged) {
        sendBtn.style.display = isMobile ? 'flex' : 'none';
        if (isMobile && plusBtn) plusBtn.style.display = hasText ? 'none' : 'inline-flex';
        if (isMobile && cameraBtn) cameraBtn.style.display = 'none';
        if (stickerBtn) stickerBtn.style.display = 'none';
    } else {
        sendBtn.style.display = 'none';
        if (plusBtn) plusBtn.style.display = 'inline-flex';
        if (cameraBtn) cameraBtn.style.display = 'none';
        if (stickerBtn) stickerBtn.style.display = 'none';
    }
    if (typeof syncComposerTypingMode === 'function') syncComposerTypingMode('sync');
}

window.addEventListener('resize', updateInputButtons);

/* ---------------- GROUP LOGIC ---------------- */

async function populateCreationSelection() {
    const myUid = auth.currentUser.uid;
    const selectionDiv = document.getElementById('modal-users-selection');
    selectionDiv.innerHTML = '';
    document.getElementById('modal-selected-list').innerHTML = '';

    const snap = await get(ref(db, `friends/${myUid}`));
    const friends = snap.val();
    if (!friends) return;

    for (const fUid of Object.keys(friends)) {
        if (selectedGroupMembers.includes(fUid)) continue;

        const uSnap = await get(ref(db, `users/${fUid}`));
        const user = uSnap.val();
        if (!user) continue;

        const item = document.createElement('div');
        item.className = 'selection-item';
        item.innerText = getDisplayName(user);
        item.onclick = () => {
            if (!selectedGroupMembers.includes(fUid)) {
                selectedGroupMembers.push(fUid);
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
    selectedGroupMembers.forEach(uid => {
        get(ref(db, `users/${uid}`)).then(snap => {
            const uData = snap.val();
            const name = getDisplayName(uData);
            const tag = document.createElement('span');
            tag.className = 'tag';
            tag.innerText = name;
            tag.onclick = () => {
                selectedGroupMembers = selectedGroupMembers.filter(id => id !== uid);
                renderSelectedTags();
                populateCreationSelection();
            };
            list.appendChild(tag);
        });
    });
}

window.setCreationType = (type) => {
    document.getElementById('creation-type').value = type;
    document.querySelectorAll('.duration-chip').forEach(c => c.classList.remove('active'));
    document.getElementById(`type-select-${type}`).classList.add('active');
    document.getElementById('creation-name-label').innerText = type === 'group' ? 'Group Name' : 'Channel Name';
};

document.getElementById('confirm-creation-btn').onclick = async () => {
    const name = document.getElementById('creation-name-input').value.trim();
    const type = document.getElementById('creation-type').value;

    if (!name || selectedGroupMembers.length === 0) {
        showNotification("Enter a name and select friends.", "info");
        return;
    }

    const myUid = auth.currentUser.uid;
    const updates = {};
    const allMembers = Array.from(new Set([...selectedGroupMembers, myUid]));

    if (type === 'group') {
        const groupId = push(ref(db, 'groups')).key; // Logical group container
        const chatRef = push(ref(db, 'chats'));
        const chatId = chatRef.key;

        updates[`/chats/${chatId}`] = { 
            title: "Main", 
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
        openChat(chatId, "Main");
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

/* ---------------- SUB-CHANNEL LOGIC ---------------- */

document.getElementById('confirm-subchannel-btn').onclick = async () => {
    const name = document.getElementById('subchannel-name-input').value.trim();
    if (!name) return;

    const snap = await get(ref(db, `chats/${currentChatId}`));
    const parentData = snap.val();
    if (!parentData || !parentData.groupId) return;

    const newChatRef = push(ref(db, 'chats'));
    const chatId = newChatRef.key;

    // Inherit group metadata
    const updates = {};
    const newChatData = { 
        title: name, 
        groupId: parentData.groupId,
        groupTitle: parentData.groupTitle,
        last_message: "Channel created", 
        timestamp: serverTimestamp(), 
        isGroup: true, 
        creatorId: auth.currentUser.uid 
    };
    if (parentData.profilePic) {
        newChatData.profilePic = parentData.profilePic;
    }
    updates[`/chats/${chatId}`] = newChatData;

    // Sync ALL group members so newly created channels are immediately visible to everyone in the group
    const [groupMemSnap, groupRolesSnap, currentMemSnap] = await Promise.all([
        get(ref(db, `groups/${parentData.groupId}/members`)),
        get(ref(db, `groups/${parentData.groupId}/roles`)),
        get(ref(db, `members/${currentChatId}`))
    ]);
    const groupMembersMap = groupMemSnap.val() || {};
    const groupRolesMap = groupRolesSnap.val() || {};
    const currentMembersMap = currentMemSnap.val() || {};
    const allMemberUids = new Set([
        ...Object.keys(groupMembersMap),
        ...Object.keys(currentMembersMap),
        auth.currentUser.uid
    ]);

    allMemberUids.forEach(uid => {
        if (!uid) return;
        const currentRole = typeof currentMembersMap[uid] === 'object' ? currentMembersMap[uid]?.role : null;
        const resolvedRole = groupRolesMap[uid] || currentRole || (uid === parentData.creatorId ? 'admin' : 'member');
        updates[`/groups/${parentData.groupId}/members/${uid}`] = true;
        updates[`/user_chats/${uid}/${chatId}`] = true;
        updates[`/members/${chatId}/${uid}`] = { role: resolvedRole };
    });

    await update(ref(db), updates);
    const myUid = auth.currentUser.uid;
    allChatsStore.set(chatId, { id: chatId, ...newChatData });
    await renderChatLink(chatId, newChatData, myUid);
    updateCategoryBadges(Array.from(allChatsStore.values()));
    closeAnimatedModal(document.getElementById('subchannel-modal'));
    document.getElementById('subchannel-name-input').value = '';
    openChat(chatId, name);
};

document.getElementById('close-subchannel-modal').onclick = () => {
    closeAnimatedModal(document.getElementById('subchannel-modal'));
};


/* ---------------- MODALS & DRAWER CONTROLS ---------------- */

// Drawer buttons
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

// --- Interactive Image Lightbox Zoom & Pan Engine + Actions ---
let lbScale = 1;
let lbX = 0;
let lbY = 0;
let lbDragging = false;
let lbDidDrag = false;
let lbDragStartX = 0;
let lbDragStartY = 0;
let lbDragOriginX = 0;
let lbDragOriginY = 0;
let lbTouchPinchDist = 0;
let lbTouchPinchScale = 1;
let lbTouchPanning = false;
const LB_MIN_SCALE = 1;
const LB_MAX_SCALE = 5;

function getActiveLightboxContext() {
    const viewer = document.getElementById('image-viewer-modal');
    if (viewer && !viewer.classList.contains('hidden')) {
        return {
            type: 'viewer',
            modal: viewer,
            stage: viewer.querySelector('.viewer-body') || viewer,
            img: document.getElementById('viewer-main-img')
        };
    }
    const lb = document.getElementById('image-lightbox');
    if (lb && getComputedStyle(lb).display !== 'none') {
        return {
            type: 'lightbox',
            modal: lb,
            stage: lb,
            img: document.getElementById('lightbox-img')
        };
    }
    return null;
}

function updateLightboxZoomUI(ctx = getActiveLightboxContext()) {
    const label = document.getElementById('lb-zoom-reset-btn');
    if (label) {
        label.textContent = `${Math.round(lbScale * 100)}%`;
    }
    const imgs = [
        document.getElementById('viewer-main-img'),
        document.getElementById('lightbox-img'),
        ctx?.img
    ].filter(Boolean);
    imgs.forEach(img => {
        img.classList.toggle('is-zoomed', lbScale > 1.001);
        img.classList.toggle('is-dragging', lbDragging);
    });
}

function clampLightboxPan(ctx) {
    if (lbScale <= 1.001) {
        lbX = 0;
        lbY = 0;
        return;
    }
    const stage = ctx?.stage;
    const img = ctx?.img;
    const stageW = stage?.clientWidth || window.innerWidth;
    const stageH = stage?.clientHeight || window.innerHeight;
    const imgW = img?.offsetWidth || stageW * 0.8;
    const imgH = img?.offsetHeight || stageH * 0.8;
    const maxX = Math.max(imgW * (lbScale - 1) * 0.5, (imgW * lbScale - stageW * 0.4) * 0.5, 0);
    const maxY = Math.max(imgH * (lbScale - 1) * 0.5, (imgH * lbScale - stageH * 0.4) * 0.5, 0);
    lbX = Math.min(maxX, Math.max(-maxX, lbX));
    lbY = Math.min(maxY, Math.max(-maxY, lbY));
}

function applyLightboxTransform(smooth = false) {
    const ctx = getActiveLightboxContext();
    clampLightboxPan(ctx);
    const targets = [
        document.getElementById('viewer-main-img'),
        document.getElementById('lightbox-img')
    ].filter(Boolean);

    targets.forEach(img => {
        img.style.transition = (smooth && !lbDragging) ? 'transform 0.14s ease-out' : 'none';
        img.style.transform = `translate3d(${lbX}px, ${lbY}px, 0) scale(${lbScale})`;
    });
    updateLightboxZoomUI(ctx);
}

function resetLightboxZoom(smooth = true) {
    lbScale = 1;
    lbX = 0;
    lbY = 0;
    lbDragging = false;
    lbDidDrag = false;
    lbTouchPinchDist = 0;
    lbTouchPanning = false;
    applyLightboxTransform(smooth);
}
window.resetLightboxZoom = resetLightboxZoom;

function zoomLightboxTo(nextScale, clientX = null, clientY = null, smooth = false) {
    const ctx = getActiveLightboxContext();
    let clamped = Math.min(LB_MAX_SCALE, Math.max(LB_MIN_SCALE, nextScale));
    if (clamped <= 1.02 && nextScale <= lbScale) {
        resetLightboxZoom(true);
        return;
    }
    if (clamped <= 1.001) {
        resetLightboxZoom(smooth);
        return;
    }

    const stageRect = ctx?.stage?.getBoundingClientRect();
    if (stageRect && clientX !== null && clientY !== null) {
        const cx = stageRect.left + stageRect.width / 2;
        const cy = stageRect.top + stageRect.height / 2;
        const dx = clientX - cx;
        const dy = clientY - cy;
        const ratio = clamped / lbScale;
        lbX = dx - (dx - lbX) * ratio;
        lbY = dy - (dy - lbY) * ratio;
    } else {
        const ratio = clamped / lbScale;
        lbX *= ratio;
        lbY *= ratio;
    }
    lbScale = clamped;
    applyLightboxTransform(smooth);
}

window.stepLightboxZoom = function(factor, smooth = true) {
    zoomLightboxTo(lbScale * factor, null, null, smooth);
};

window.closeActiveImageViewer = function() {
    resetLightboxZoom(false);
    const viewer = document.getElementById('image-viewer-modal');
    if (viewer && !viewer.classList.contains('hidden')) {
        viewer.classList.add('hidden');
        const viewerImg = document.getElementById('viewer-main-img');
        if (viewerImg) viewerImg.src = '';
        window.currentViewingImage = null;
    }
    const lb = document.getElementById('image-lightbox');
    if (lb && getComputedStyle(lb).display !== 'none') {
        if (typeof closeAnimatedModal === 'function') {
            closeAnimatedModal(lb);
        } else {
            lb.style.display = 'none';
        }
        const lbImg = document.getElementById('lightbox-img');
        if (lbImg) lbImg.src = '';
    }
};

function attachLightboxZoomListeners(stageEl, imgEl) {
    if (!stageEl || !imgEl) return;

    stageEl.addEventListener('wheel', (e) => {
        e.preventDefault();
        const zoomFactor = e.deltaY < 0 ? 1.16 : 1 / 1.16;
        zoomLightboxTo(lbScale * zoomFactor, e.clientX, e.clientY, false);
    }, { passive: false });

    imgEl.addEventListener('mousedown', (e) => {
        if (e.button !== 0 || lbScale <= 1.001) return;
        e.preventDefault();
        lbDragging = true;
        lbDidDrag = false;
        lbDragStartX = e.clientX;
        lbDragStartY = e.clientY;
        lbDragOriginX = lbX;
        lbDragOriginY = lbY;
        updateLightboxZoomUI();
    });

    imgEl.addEventListener('dblclick', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (lbScale > 1.05) {
            resetLightboxZoom(true);
        } else {
            zoomLightboxTo(2.5, e.clientX, e.clientY, true);
        }
    });

    imgEl.addEventListener('click', (e) => {
        // Prevent clicks on the photo from accidentally closing on backdrop if zoomed or just dragged
        e.stopPropagation();
        if (lbDidDrag) {
            setTimeout(() => { lbDidDrag = false; }, 0);
        }
    });

    stageEl.addEventListener('touchstart', (e) => {
        if (e.touches.length === 2) {
            e.preventDefault();
            lbTouchPanning = false;
            const dx = e.touches[0].clientX - e.touches[1].clientX;
            const dy = e.touches[0].clientY - e.touches[1].clientY;
            lbTouchPinchDist = Math.hypot(dx, dy);
            lbTouchPinchScale = lbScale;
        } else if (e.touches.length === 1 && lbScale > 1.001) {
            lbTouchPanning = true;
            lbDragging = true;
            lbDidDrag = false;
            lbDragStartX = e.touches[0].clientX;
            lbDragStartY = e.touches[0].clientY;
            lbDragOriginX = lbX;
            lbDragOriginY = lbY;
            updateLightboxZoomUI();
        }
    }, { passive: false });

    stageEl.addEventListener('touchmove', (e) => {
        if (e.touches.length === 2 && lbTouchPinchDist > 0) {
            e.preventDefault();
            const dx = e.touches[0].clientX - e.touches[1].clientX;
            const dy = e.touches[0].clientY - e.touches[1].clientY;
            const dist = Math.hypot(dx, dy);
            const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
            const midY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
            zoomLightboxTo(lbTouchPinchScale * (dist / lbTouchPinchDist), midX, midY, false);
        } else if (e.touches.length === 1 && lbTouchPanning && lbScale > 1.001) {
            e.preventDefault();
            const deltaX = e.touches[0].clientX - lbDragStartX;
            const deltaY = e.touches[0].clientY - lbDragStartY;
            if (Math.abs(deltaX) > 4 || Math.abs(deltaY) > 4) lbDidDrag = true;
            lbX = lbDragOriginX + deltaX;
            lbY = lbDragOriginY + deltaY;
            applyLightboxTransform(false);
        }
    }, { passive: false });

    stageEl.addEventListener('touchend', () => {
        if (lbTouchPinchDist > 0 && lbScale <= 1.02) {
            resetLightboxZoom(true);
        }
        lbTouchPinchDist = 0;
        lbTouchPanning = false;
        if (lbDragging) {
            lbDragging = false;
            updateLightboxZoomUI();
        }
        if (lbDidDrag) {
            setTimeout(() => { lbDidDrag = false; }, 0);
        }
    });
}

window.addEventListener('mousemove', (e) => {
    if (!lbDragging) return;
    const deltaX = e.clientX - lbDragStartX;
    const deltaY = e.clientY - lbDragStartY;
    if (Math.abs(deltaX) > 4 || Math.abs(deltaY) > 4) {
        lbDidDrag = true;
    }
    lbX = lbDragOriginX + deltaX;
    lbY = lbDragOriginY + deltaY;
    applyLightboxTransform(false);
});

window.addEventListener('mouseup', () => {
    if (!lbDragging) return;
    lbDragging = false;
    updateLightboxZoomUI();
    if (lbDidDrag) {
        setTimeout(() => { lbDidDrag = false; }, 0);
    }
});

// Wire both WhatsApp-style Image Viewer & fallback Image Lightbox
const viewerBodyStage = document.querySelector('#image-viewer-modal .viewer-body');
const viewerMainImgEl = document.getElementById('viewer-main-img');
attachLightboxZoomListeners(viewerBodyStage, viewerMainImgEl);

const fallbackLightboxModal = document.getElementById('image-lightbox');
const fallbackLightboxImgEl = document.getElementById('lightbox-img');
attachLightboxZoomListeners(fallbackLightboxModal, fallbackLightboxImgEl);
if (fallbackLightboxModal) {
    fallbackLightboxModal.onclick = (e) => {
        if (lbDidDrag) {
            setTimeout(() => { lbDidDrag = false; }, 0);
            return;
        }
        if (e.target.id === 'image-lightbox') {
            window.closeActiveImageViewer();
        }
    };
}

document.getElementById('lb-zoom-in-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    window.stepLightboxZoom(1.25, true);
});
document.getElementById('lb-zoom-out-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    window.stepLightboxZoom(1 / 1.25, true);
});
document.getElementById('lb-zoom-reset-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    resetLightboxZoom(true);
});

// WhatsApp-style Image Viewer Modal Actions
const closeViewerBtn = document.getElementById('close-viewer-btn');
if (closeViewerBtn) {
    closeViewerBtn.onclick = () => window.closeActiveImageViewer();
}

const downloadViewerBtn = document.getElementById('download-viewer-btn');
if (downloadViewerBtn) {
    downloadViewerBtn.onclick = function() {
        const currentImageUrl = window.currentViewingImage || document.getElementById('viewer-main-img')?.src;
        if (!currentImageUrl) return;

        const driveId = window.extractDriveFileId(currentImageUrl);
        const suggestedName = driveId
            ? `orion-photo-${driveId.slice(0, 10)}.jpg`
            : `orion-photo-${Date.now()}.jpg`;

        window.downloadOrionFile(driveId || currentImageUrl, suggestedName);
    };
}

const imageViewerModal = document.getElementById('image-viewer-modal');
if (imageViewerModal) {
    imageViewerModal.onclick = (e) => {
        if (lbDidDrag) {
            setTimeout(() => { lbDidDrag = false; }, 0);
            return;
        }
        if (e.target.id === 'image-viewer-modal' || e.target.classList.contains('viewer-body')) {
            window.closeActiveImageViewer();
        }
    };
}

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
    openAnimatedModal(document.getElementById('creation-modal'));
    selectedGroupMembers = []; // Reset selection only when opening the modal
    setCreationType('group');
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
if (closeAdminPanelBtn) {
    closeAdminPanelBtn.onclick = () => {
        closeAnimatedModal(document.getElementById('admin-panel-modal'));
    };
}

function closeSettings() {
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
if (closePremiumBtn) {
    closePremiumBtn.onclick = () => {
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

// Global click-outside handler for secondary modals to ensure clean animated close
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

    // New function to handle tab switching and content rendering
    function setActivePremiumTab(tabId) {
        if (tabId === 'themes' || tabId === 'nameplates' || tabId === 'liquidglass') {
            if (typeof window.openCustomizationHub === 'function') {
                closeAnimatedModal(document.getElementById('premium-panel-modal'));
                window.openCustomizationHub(tabId === 'nameplates' ? 'nameplates' : 'appearance');
                return;
            }
            tabId = 'account';
        }
        if (tabId === 'stickers') {
            if (typeof window.openStickersHub === 'function') {
                closeAnimatedModal(document.getElementById('premium-panel-modal'));
                window.openStickersHub('library');
                return;
            }
            tabId = 'account';
        }
        if (tabId === 'storage' && (!window.isMobilePlatform || !window.isMobilePlatform())) {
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

        if (tabId === 'notifications') {
            renderNotificationSettingsTab();
        } else if (tabId === 'optimisation') {
            syncUiPrefToggles();
            if (typeof window.syncBetaRedesignCard === 'function') window.syncBetaRedesignCard();
        } else if (tabId === 'storage') {
            if (typeof window.updateStorageUsageUI === 'function') window.updateStorageUsageUI();
        } else if (tabId === 'account') {
            renderAccountTab();
        } else if (tabId === 'appinfo') {
            renderAppInfoTab();
        }
        activePremiumTab = tabId; // Update active tab state
    }

    function renderAppInfoTab() {
        updateSettingsVersionDisplay();
        const msgEl = document.getElementById('settings-update-msg');
        if (msgEl && !msgEl.textContent) {
            msgEl.textContent = `Installed build: v${CURRENT_APP_VERSION}`;
            msgEl.style.color = 'rgba(255, 255, 255, 0.6)';
        }
    }

    // Check for updates button listeners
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
        if (initialTab === 'themes' || initialTab === 'nameplates' || initialTab === 'liquidglass') {
            if (typeof window.openCustomizationHub === 'function') {
                window.openCustomizationHub(initialTab === 'nameplates' ? 'nameplates' : 'appearance');
                return;
            }
            initialTab = 'account';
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
            if (window.innerWidth <= 768 && startFoldedOnMobile) {
                layout.classList.add('folded');
            } else {
                layout.classList.remove('folded');
            }
            updateSettingsToggleBtn();
        }

        setActivePremiumTab(initialTab);
        if (typeof window.syncBetaRedesignCard === 'function') {
            window.syncBetaRedesignCard();
        }
        if (typeof window.updateStorageUsageUI === 'function') {
            window.updateStorageUsageUI();
        }
    }

    // Event listeners for premium nav items
    document.querySelectorAll('#settings-layout .premium-nav-item, #premium-panel-modal .premium-nav-item').forEach(item => {
        item.addEventListener('click', () => {
            setActivePremiumTab(item.dataset.tab);
            // Fold sidebar on mobile when an option is selected to give more space to content
            if (window.innerWidth <= 768) {
                const layout = document.getElementById('settings-layout');
                if (layout) {
                    layout.classList.add('folded');
                    updateSettingsToggleBtn();
                }
            }
        });
    });

    // Toggle listener for premium sidebar on mobile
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

    // --- Account tab (email change with password confirmation) ---
    async function renderAccountTab() {
        const u = auth.currentUser;
        if (!u) return;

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
        if (typeof window.syncBetaRedesignCard === 'function') window.syncBetaRedesignCard();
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

    // --- Chat Wallpapers & Dedicated Customization Hub ---
    const ORION_WALLPAPERS = [
        { id: 'default', name: 'Default', swatch: 'linear-gradient(135deg, rgba(255,255,255,0.08), rgba(255,255,255,0.02))' },
        { id: 'obsidian-grid', name: 'Obsidian Grid', swatch: 'radial-gradient(circle at 20% 20%, rgba(108,140,255,0.22), #0b0d14 75%)' },
        { id: 'starlight', name: 'Starlight', swatch: 'radial-gradient(circle at 28% 35%, rgba(255,255,255,0.7) 1px, transparent 1.8px), radial-gradient(circle at 72% 65%, rgba(167,139,250,0.55) 1px, transparent 1.8px), #070a13' },
        { id: 'aurora-mist', name: 'Aurora Mist', swatch: 'linear-gradient(135deg, rgba(16,185,129,0.34), rgba(99,102,241,0.32), #0a0f18)' },
        { id: 'midnight-mesh', name: 'Midnight Mesh', swatch: 'radial-gradient(circle at 20% 20%, rgba(56,189,248,0.36), transparent 55%), radial-gradient(circle at 80% 80%, rgba(168,85,247,0.32), #090d16)' },
        { id: 'warm-dusk', name: 'Warm Dusk', swatch: 'linear-gradient(135deg, rgba(244,63,94,0.32), rgba(245,158,11,0.26), #120c14)' },
        { id: 'minimal-dots', name: 'Minimal Dots', swatch: 'radial-gradient(rgba(255,255,255,0.26) 1px, #0d1018 1px)' }
    ];

    window.applyChatWallpaper = function(wpId) {
        const cleanId = ORION_WALLPAPERS.some(w => w.id === wpId) ? wpId : 'default';
        if (cleanId === 'default') {
            document.body.removeAttribute('data-wallpaper');
        } else {
            document.body.setAttribute('data-wallpaper', cleanId);
        }
        try { localStorage.setItem('orion_chat_wallpaper', cleanId); } catch (_) {}
    };
    try {
        const savedWp = localStorage.getItem('orion_chat_wallpaper');
        if (savedWp) window.applyChatWallpaper(savedWp);
    } catch (_) {}

    function renderWallpaperOptions(gridEl) {
        if (!gridEl) return;
        const activeWp = document.body.getAttribute('data-wallpaper') || localStorage.getItem('orion_chat_wallpaper') || 'default';
        gridEl.innerHTML = '';
        ORION_WALLPAPERS.forEach(wp => {
            const isActive = activeWp === wp.id;
            const card = document.createElement('button');
            card.type = 'button';
            card.className = `wallpaper-card wallpaper-preview-btn ${isActive ? 'active' : ''}`;
            card.setAttribute('data-wallpaper', wp.id);
            card.innerHTML = `
                <div class="wallpaper-swatch"></div>
                <span class="wallpaper-name">${escapeHTML(wp.name)}</span>
            `;
            card.onclick = async () => {
                window.applyChatWallpaper(wp.id);
                renderWallpaperOptions(gridEl);
                if (auth.currentUser) {
                    try {
                        await update(ref(db, `users/${auth.currentUser.uid}`), { wallpaper: wp.id === 'default' ? null : wp.id });
                    } catch (_) {}
                }
                if (typeof showNotification === 'function') showNotification(`Wallpaper: ${wp.name}`, 'info');
            };
            gridEl.appendChild(card);
        });
    }

    function bindAppearanceCustomizationHandlers() {
        const lgToggle = document.getElementById('toggle-liquid-glass');
        if (lgToggle) {
            lgToggle.onchange = () => {
                uiPrefs.set('lg', lgToggle.checked);
                if (lgToggle.checked && uiPrefs.get('perf')) {
                    uiPrefs.set('perf', false);
                    showNotification("Performance mode turned off so Liquid Glass can show.", "info");
                }
                applyUiPrefs();
                syncUiPrefToggles();
                showNotification(lgToggle.checked ? "Liquid Glass theme enabled." : "Minimalist Modern theme enabled.", "info");
            };
        }

        const lgAnimToggle = document.getElementById('toggle-lg-anim');
        if (lgAnimToggle) {
            lgAnimToggle.onchange = () => {
                uiPrefs.set('lgstill', !lgAnimToggle.checked);
                applyUiPrefs();
            };
        }
    }

    // Orion 2.0 / Old Version switcher inside Settings App Info
    const uiVersionBtnEl = document.getElementById('toggle-ui-version-btn');
    if (uiVersionBtnEl) {
        uiVersionBtnEl.onclick = () => {
            let currentlyClassic = false;
            try {
                currentlyClassic = localStorage.getItem('orion_ui_mode') === 'classic';
            } catch (_) {}
            const nextMode = currentlyClassic ? 'main' : 'classic';
            const nextMain = nextMode !== 'classic';
            try {
                localStorage.setItem('orion_ui_mode', nextMode);
            } catch (_) {}
            if (typeof window.applyBetaRedesignState === 'function') {
                window.applyBetaRedesignState(nextMain);
            } else {
                document.body.classList.toggle('orion-beta', nextMain);
            }
            if (typeof window.syncBetaRedesignCard === 'function') {
                window.syncBetaRedesignCard();
            }
            showNotification(
                nextMain ? "Switched back to Orion 2.0." : "Switched to Old Version.",
                "success"
            );
            // If Customization is open in background or re-opened later, keep Liquid Glass rows in sync
            const o2Body = document.getElementById('o2-customization-body');
            const modalBody = document.getElementById('customization-modal-body');
            if (nextMain && document.body.classList.contains('o2-view-customization') && o2Body) {
                renderCustomizationHub(o2Body, activeCustomizationSubTab);
            } else if (!nextMain && modalBody && document.getElementById('customization-modal')?.style.display === 'flex') {
                renderCustomizationHub(modalBody, activeCustomizationSubTab);
            }
        };
    }

    async function renderSeasonalCustomizationSection(containerEl, targetBodyEl) {
        if (!containerEl) return;
        const isXmas = window.isChristmasSeason();

        if (!isXmas) {
            containerEl.innerHTML = `
                <div class="seasonal-section-header">
                    <h4 style="margin: 0;">Seasonal</h4>
                </div>
                <div class="seasonal-empty-note">No active seasonal items right now. Check back during upcoming holiday drops!</div>
            `;
            return;
        }

        const uid = auth.currentUser?.uid;
        let currentTheme = document.body.className.match(/\btheme-(\S+)/)?.[1] || 'default';
        let currentPlate = uid ? userNameplateCache.get(uid) : null;
        if (uid) {
            try {
                const uSnap = await get(ref(db, `users/${uid}`));
                const uVal = uSnap.val() || {};
                currentTheme = uVal.theme || currentTheme || 'default';
                currentPlate = resolveNameplateId(uVal.nameplate);
            } catch (_) {}
        }

        const isXmasThemeActive = currentTheme === 'christmas';
        const isXmasPlateActive = currentPlate === 'seasonal-christmas';
        const myName = (window.currentUsername || getDisplayName(window.currentUserData || {}) || 'You').substring(0, 15);
        const myPfpRaw = window.currentUserData?.profilePic;
        const myPfp = myPfpRaw ? window.toDisplayableDriveImageUrl(myPfpRaw) : '';

        containerEl.innerHTML = `
            <div class="seasonal-section-header">
                <h4 style="margin: 0;">Seasonal</h4>
                <span class="seasonal-limited-pill">Dec &amp; Jan · Holiday Event</span>
            </div>
            <div class="seasonal-event-card seasonal-christmas-card">
                <div class="seasonal-card-top">
                    <div>
                        <h5 class="seasonal-card-title">
                            <span class="orion-ui-icon">${window.getOrionSvg('snowflake', 17)}</span>
                            <span>Winter / Christmas Event</span>
                        </h5>
                        <p class="seasonal-card-sub">Festive dark holiday palette, animated banner, and Santa hat avatar overlay.</p>
                    </div>
                </div>
                <div class="seasonal-items-grid">
                    <button type="button" id="seasonal-christmas-theme-btn" class="seasonal-item-card ${isXmasThemeActive ? 'active' : ''}">
                        <div>
                            <div class="seasonal-item-head">
                                <strong>Christmas Theme</strong>
                                <span class="seasonal-item-status">${isXmasThemeActive ? 'Active' : '1-Click Apply'}</span>
                            </div>
                            <p style="margin: 6px 0 0; font-size: 12px; opacity: 0.76; line-height: 1.4;">Rich dark-pine surfaces, festive crimson &amp; warm gold accents, and gentle snowfall.</p>
                        </div>
                        <div style="display:flex; align-items:center; gap:6px; font-size:11.5px; opacity:0.86;">
                            <span style="width:14px;height:14px;border-radius:50%;background:linear-gradient(135deg,#11231f,#e03e4f,#f0c96b);display:inline-block;border:1px solid rgba(220,240,234,0.32);"></span>
                            <span>${isXmasThemeActive ? 'Click to switch back to Default' : 'Works across Orion 2.0 & Classic'}</span>
                        </div>
                    </button>

                    <button type="button" id="seasonal-christmas-nameplate-btn" class="seasonal-item-card ${isXmasPlateActive ? 'active' : ''}">
                        <div>
                            <div class="seasonal-item-head">
                                <strong>Christmas Nameplate</strong>
                                <span class="seasonal-item-badge">Includes Santa Hat on Avatar</span>
                            </div>
                            <div class="member-row has-nameplate nameplate-seasonal-christmas nameplate-live-preview" style="margin-top: 8px !important;">
                                <div class="member-item-content">
                                    <div class="member-avatar-container">
                                        <div class="avatar-wrap">
                                            ${myPfp ? `<img src="${escapeHTML(myPfp)}" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)" class="member-avatar-img">` : `<div class="avatar-sm">${window.getOrionSvg('user', 16)}</div>`}
                                            ${window.getSantaHatSvgHtml()}
                                        </div>
                                        <span class="status-dot online"></span>
                                    </div>
                                    <div style="flex: 1; min-width: 0; display: flex; align-items: center; overflow: hidden;">
                                        <span class="member-name" style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHTML(myName)}</span>
                                    </div>
                                </div>
                            </div>
                        </div>
                        <span class="seasonal-item-status">${isXmasPlateActive ? 'Equipped · Click to Unequip' : 'Click to Equip'}</span>
                    </button>
                </div>
            </div>
        `;

        const themeBtn = containerEl.querySelector('#seasonal-christmas-theme-btn');
        if (themeBtn) {
            themeBtn.onclick = async () => {
                const nextTheme = isXmasThemeActive ? 'default' : 'christmas';
                applyTheme(nextTheme);
                if (auth.currentUser) {
                    try {
                        await update(ref(db, `users/${auth.currentUser.uid}`), { theme: nextTheme });
                    } catch (_) {}
                }
                renderSeasonalCustomizationSection(containerEl, targetBodyEl);
                renderThemeOptions();
                if (typeof showNotification === 'function') {
                    showNotification(nextTheme === 'christmas' ? 'Christmas Theme enabled!' : 'Switched back to Default Theme.', 'success');
                }
            };
        }

        const plateBtn = containerEl.querySelector('#seasonal-christmas-nameplate-btn');
        if (plateBtn) {
            plateBtn.onclick = async () => {
                const nextPlate = isXmasPlateActive ? null : 'seasonal-christmas';
                if (auth.currentUser) {
                    try {
                        await update(ref(db, `users/${auth.currentUser.uid}`), { nameplate: nextPlate });
                    } catch (_) {}
                }
                renderSeasonalCustomizationSection(containerEl, targetBodyEl);
                if (typeof showNotification === 'function') {
                    showNotification(nextPlate ? 'Christmas Nameplate & Santa Hat equipped!' : 'Christmas Nameplate removed.', 'success');
                }
            };
        }
    }

    let activeCustomizationSubTab = 'appearance';

    function renderCustomizationHub(targetBodyEl, subTab = activeCustomizationSubTab) {
        if (!targetBodyEl) return;
        activeCustomizationSubTab = subTab === 'nameplates' ? 'nameplates' : 'appearance';

        // Clear inactive Customization host so IDs (theme grid, nameplate grid, toggles) never duplicate in DOM
        const o2Body = document.getElementById('o2-customization-body');
        const modalBody = document.getElementById('customization-modal-body');
        if (o2Body && o2Body !== targetBodyEl) o2Body.innerHTML = '';
        if (modalBody && modalBody !== targetBodyEl) modalBody.innerHTML = '';

        document.querySelectorAll('[data-custom-tab]').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.customTab === activeCustomizationSubTab);
        });

        if (activeCustomizationSubTab === 'nameplates') {
            targetBodyEl.innerHTML = `
                <div id="seasonal-customization-section" class="seasonal-customization-section"></div>
                <h4 style="margin-top: 0; margin-bottom: 4px;">Profile Nameplate</h4>
                <small style="opacity: 0.72; display: block; margin-bottom: 12px;">Full-row animated banners for Members list, Profile, and dock.</small>
                <div id="nameplate-category-tabs" class="nameplate-category-tabs"></div>
                <div id="nameplate-selection-grid" class="nameplate-grid"></div>
            `;
            renderSeasonalCustomizationSection(document.getElementById('seasonal-customization-section'), targetBodyEl);
            renderNameplateOptions();
            return;
        }

        const isBetaActive = document.body.classList.contains('orion-beta');

        targetBodyEl.innerHTML = `
            <div id="seasonal-customization-section" class="seasonal-customization-section"></div>

            <div id="lg-customization-section" class="customization-section orion-lg-setting-row" style="${isBetaActive ? 'display: none;' : ''} margin-bottom: 22px;">
                <h4 style="margin-top: 0; margin-bottom: 12px;">Interface &amp; Effects</h4>
                <div id="lg-theme-row" class="setting-row orion-lg-setting-row">
                    <div class="setting-text">
                        <strong>Liquid Glass theme</strong>
                        <p>Translucent frosted glass over an animated background. Turn off for a simpler Minimalist look.</p>
                    </div>
                    <label class="switch">
                        <input type="checkbox" id="toggle-liquid-glass" aria-label="Liquid Glass theme" checked>
                        <span class="switch-slider"></span>
                    </label>
                </div>

                <div class="setting-row orion-lg-setting-row" id="lg-anim-row">
                    <div class="setting-text">
                        <strong>Animate glass highlights</strong>
                        <p>Soft moving sheen across the backdrop. Turn off to keep the backdrop still.</p>
                    </div>
                    <label class="switch">
                        <input type="checkbox" id="toggle-lg-anim" aria-label="Animate glass highlights" checked>
                        <span class="switch-slider"></span>
                    </label>
                </div>
            </div>

            <div class="customization-section">
                <h4 style="margin-top: 0; margin-bottom: 4px;">Chat Wallpaper</h4>
                <small style="opacity: 0.72; display: block; margin-bottom: 12px;">Subtle backdrop texture behind your conversation feed.</small>
                <div id="wallpaper-selection-grid" class="wallpaper-grid"></div>
            </div>

            <div class="customization-section" style="margin-top: 22px;">
                <h4 style="margin-top: 0; margin-bottom: 4px;">App Theme</h4>
                <small style="opacity: 0.72; display: block; margin-bottom: 10px;">Customize your color palette and atmospheric theme.</small>
                <div id="theme-selection-grid" class="theme-grid"></div>
            </div>
        `;

        renderSeasonalCustomizationSection(document.getElementById('seasonal-customization-section'), targetBodyEl);
        bindAppearanceCustomizationHandlers();
        syncUiPrefToggles();
        if (typeof window.syncBetaRedesignCard === 'function') window.syncBetaRedesignCard();
        renderWallpaperOptions(document.getElementById('wallpaper-selection-grid'));
        renderThemeOptions();
    }

    window.openCustomizationHub = function(subTab = 'appearance') {
        activeCustomizationSubTab = subTab === 'nameplates' ? 'nameplates' : 'appearance';
        if (typeof closeSidebarDrawer === 'function') closeSidebarDrawer();
        if (document.body.classList.contains('orion-beta')) {
            document.body.classList.remove('o2-view-friends');
            document.body.classList.remove('o2-view-stickers');
            document.body.classList.add('o2-view-customization');
            if (typeof window.setO2RailActive === 'function') window.setO2RailActive('customization');
            renderCustomizationHub(document.getElementById('o2-customization-body'), activeCustomizationSubTab);
        } else {
            const modal = document.getElementById('customization-modal');
            if (modal) openAnimatedModal(modal);
            renderCustomizationHub(document.getElementById('customization-modal-body'), activeCustomizationSubTab);
        }
    };

    document.querySelectorAll('[data-custom-tab]').forEach(btn => {
        btn.addEventListener('click', () => {
            const tab = btn.dataset.customTab === 'nameplates' ? 'nameplates' : 'appearance';
            const bodyEl = document.body.classList.contains('orion-beta')
                ? document.getElementById('o2-customization-body')
                : document.getElementById('customization-modal-body');
            renderCustomizationHub(bodyEl, tab);
        });
    });

    const closeCustomModalBtn = document.getElementById('close-customization-modal');
    if (closeCustomModalBtn) {
        closeCustomModalBtn.onclick = () => closeAnimatedModal(document.getElementById('customization-modal'));
    }
    const standardCustomBtn = document.getElementById('standard-customization-btn');
    if (standardCustomBtn) {
        standardCustomBtn.onclick = () => window.openCustomizationHub('appearance');
    }

    const perfToggle = document.getElementById('toggle-perf-mode');
    if (perfToggle) perfToggle.onchange = () => {
        uiPrefs.set('perf', perfToggle.checked);
        applyUiPrefs(); syncUiPrefToggles();
    };
    const blurToggle = document.getElementById('toggle-no-blur');
    if (blurToggle) blurToggle.onchange = () => {
        uiPrefs.set('noblur', blurToggle.checked);
        applyUiPrefs();
    };

    let activeNameplateFilter = 'all';

    async function renderNameplateOptions() {
        const grid = document.getElementById('nameplate-selection-grid');
        const tabsEl = document.getElementById('nameplate-category-tabs');
        if (!grid) return;

        const snap = await get(ref(db, `users/${auth.currentUser.uid}/nameplate`));
        const currentNameplate = resolveNameplateId(snap.val()) || 'none';

        const myName = (window.currentUsername || getDisplayName(window.currentUserData || {}) || 'You').substring(0, 15);
        const myPfpRaw = window.currentUserData?.profilePic;
        const myPfp = myPfpRaw ? window.toDisplayableDriveImageUrl(myPfpRaw) : '';
        const myAvatarHtml = myPfp
            ? `<img src="${escapeHTML(myPfp)}" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)" class="member-avatar-img">`
            : `<div class="avatar-sm">${window.getOrionSvg('user', 16)}</div>`;

        const isXmas = window.isChristmasSeason();
        const filterDefs = [
            { id: 'all', label: 'All' },
            ...(isXmas ? [{ id: 'seasonal', label: 'Seasonal' }] : []),
            { id: 'weather', label: 'Weather' },
            { id: 'animated', label: 'Animated' },
            { id: 'aesthetic', label: 'Aesthetic' }
        ];
        if (!filterDefs.some(f => f.id === activeNameplateFilter)) {
            activeNameplateFilter = 'all';
        }

        if (tabsEl) {
            tabsEl.innerHTML = '';
            filterDefs.forEach(f => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = `nameplate-filter-pill ${activeNameplateFilter === f.id ? 'active' : ''}`;
                btn.textContent = f.label;
                btn.onclick = () => {
                    activeNameplateFilter = f.id;
                    renderNameplateOptions();
                };
                tabsEl.appendChild(btn);
            });

            const clearBtn = document.createElement('button');
            clearBtn.type = 'button';
            clearBtn.className = `nameplate-filter-pill nameplate-clear-pill ${currentNameplate === 'none' ? 'active' : ''}`;
            clearBtn.textContent = 'None (Clear)';
            clearBtn.onclick = async () => {
                await update(ref(db, `users/${auth.currentUser.uid}`), { nameplate: null });
                renderNameplateOptions();
                const secEl = document.getElementById('seasonal-customization-section');
                if (secEl) renderSeasonalCustomizationSection(secEl);
                if (typeof showNotification === 'function') showNotification('Nameplate cleared', 'info');
            };
            tabsEl.appendChild(clearBtn);
        }

        grid.innerHTML = '';

        const catLabels = { seasonal: 'Seasonal', weather: 'Weather', animated: 'Animated', aesthetic: 'Aesthetic' };
        const defaultCatOrder = isXmas ? ['seasonal', 'weather', 'animated', 'aesthetic'] : ['weather', 'animated', 'aesthetic'];
        const categoriesToShow = activeNameplateFilter === 'all'
            ? defaultCatOrder
            : [activeNameplateFilter];

        categoriesToShow.forEach(catKey => {
            if (catKey === 'seasonal' && !isXmas) return;
            const items = ORION_NAMEPLATES.filter(n => n.category === catKey);
            if (!items.length) return;

            if (activeNameplateFilter === 'all') {
                const header = document.createElement('h5');
                header.className = 'nameplate-section-heading';
                header.textContent = catLabels[catKey] || catKey;
                grid.appendChild(header);
            }

            items.forEach(plate => {
                const isActive = currentNameplate === plate.id;
                const isSeasonalFree = plate.id === 'seasonal-christmas' && isXmas;
                const isLocked = !isCurrentUserPremium && !isSeasonalFree;
                const showHatPreview = plate.id === 'seasonal-christmas';

                const card = document.createElement('div');
                card.className = `nameplate-card nameplate-picker-card ${isActive ? 'active' : ''} ${isLocked ? 'is-locked' : ''}`;

                const checkHtml = isActive
                    ? `<span class="nameplate-active-check" title="Equipped">${window.getOrionSvg('check', 13)}</span>`
                    : '';
                const lockHtml = isLocked
                    ? `<span class="cosmetic-lock-badge" title="Orion Premium">${window.getOrionSvg('lock', 13)}</span>`
                    : '';

                card.innerHTML = `
                    ${lockHtml}
                    ${checkHtml}
                    <div class="member-row has-nameplate nameplate-${plate.id} ${showHatPreview ? 'has-santa-hat' : ''} nameplate-live-preview" data-nameplate="${plate.id}">
                        <div class="member-item-content">
                            <div class="member-avatar-container">
                                <div class="avatar-wrap">
                                    ${myAvatarHtml}
                                    ${showHatPreview ? window.getSantaHatSvgHtml() : ''}
                                </div>
                                <span class="status-dot online"></span>
                            </div>
                            <div style="flex: 1; min-width: 0; display: flex; align-items: center; overflow: hidden;">
                                <span class="member-name" style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHTML(myName)}</span>
                            </div>
                        </div>
                    </div>
                    <div class="nameplate-card-meta">
                        <span class="nameplate-card-title">${escapeHTML(plate.name)}</span>
                        ${showHatPreview ? '<span class="seasonal-item-badge">Includes Santa Hat</span>' : ''}
                        ${isActive ? '<span class="nameplate-equipped-tag">Equipped</span>' : ''}
                    </div>
                `;

                card.onclick = async () => {
                    if (isLocked) {
                        showNotification("Custom Nameplates are an Orion Premium feature. Support Orion to unlock!", "info");
                        document.getElementById('payment-modal').style.display = 'flex';
                        return;
                    }
                    await update(ref(db, `users/${auth.currentUser.uid}`), { nameplate: plate.id });
                    renderNameplateOptions();
                    const secEl = document.getElementById('seasonal-customization-section');
                    if (secEl) renderSeasonalCustomizationSection(secEl);
                };

                grid.appendChild(card);
            });
        });

        twemoji.parse(grid);
    }

    const themeCategories = [
        {
            name: "Nature & Atmosphere",
            themes: [
                { id: 'default', name: 'Default', icon: 'sparkles' },
                { id: 'forest', name: 'Forest', icon: 'trees' },
                { id: 'ocean', name: 'Ocean', icon: 'waves' },
                { id: 'rainy-night', name: 'Rainy Night', icon: 'cloudRain' },
                { id: 'sunset', name: 'Sunset', icon: 'sun' },
                { id: 'mountain', name: 'Mountain', icon: 'mountain' },
                { id: 'aurora', name: 'Aurora', icon: 'sparkles' },
                { id: 'desert', name: 'Desert', icon: 'sun' },
                { id: 'tropical', name: 'Tropical', icon: 'waves' },
                { id: 'space', name: 'Space', icon: 'rocket' }
            ]
        },
        {
            name: "Seasons",
            themes: [
                { id: 'spring', name: 'Spring', icon: 'leaf' },
                { id: 'summer', name: 'Summer', icon: 'sun' },
                { id: 'autumn', name: 'Autumn', icon: 'leaf' },
                { id: 'winter', name: 'Winter', icon: 'snowflake' }
            ]
        },
        {
            name: "Modern / Aesthetic",
            themes: [
                { id: 'cyberpunk', name: 'Neon Cyberpunk', icon: 'zap' },
                { id: 'amoled', name: 'AMOLED Black', icon: 'moon' },
                { id: 'vaporwave', name: 'Vaporwave', icon: 'palette' },
                { id: 'retro', name: 'Retro 2000s', icon: 'cpu' },
                { id: 'frutiger', name: 'Frutiger Aero', icon: 'globe' },
                { id: 'synthwave', name: 'Synthwave', icon: 'sun' }
            ]
        },
        {
            name: "Fun & Creative",
            themes: [
                { id: 'hacker', name: 'Hacker Terminal', icon: 'terminal' },
                { id: 'pixel', name: 'Pixel Art', icon: 'gamepad' },
                { id: 'pastel', name: 'Cute/Pastel', icon: 'star' },
                { id: 'sci-fi', name: 'Sci-Fi', icon: 'rocket' }
            ]
        },
        {
            name: "Accessibility",
            themes: [
                { id: 'high-contrast', name: 'High Contrast', icon: 'contrast' }
            ]
        }
    ];

    async function renderThemeOptions() {
        const grid = document.getElementById('theme-selection-grid');
        if (!grid) return;
        grid.innerHTML = '';
        const snap = await get(ref(db, `users/${auth.currentUser.uid}/theme`));
        const currentTheme = snap.val() || 'default';

        themeCategories.forEach(cat => {
            const header = document.createElement('h5');
            header.innerText = cat.name;
            header.style.gridColumn = '1 / -1';
            header.style.margin = '15px 0 5px 0';
            header.style.opacity = '0.6';
            grid.appendChild(header);

            cat.themes.forEach(theme => {
                const card = document.createElement('div');
                const isLocked = theme.id !== 'default' && !isCurrentUserPremium;
                card.className = `theme-card ${currentTheme === theme.id ? 'active' : ''} ${isLocked ? 'is-locked' : ''}`;
                const lockHtml = isLocked ? `<span class="cosmetic-lock-badge" title="Orion Premium">${window.getOrionSvg('lock', 13)}</span>` : '';
                card.innerHTML = `${lockHtml}<div style="display:flex; flex-direction:column; align-items:center; gap:6px;"><div class="orion-ui-icon">${window.getOrionSvg(theme.icon, 22)}</div><span>${theme.name}</span></div>`;
                card.onclick = async () => {
                    // Paywall gate: locked themes trigger upgrade modal without applying
                    if (isLocked) {
                        showNotification("Custom Themes are an Orion Premium feature. Support Orion to unlock!", "info");
                        document.getElementById('payment-modal').style.display = 'flex';
                        return;
                    }
                    await update(ref(db, `users/${auth.currentUser.uid}`), { theme: theme.id });
                    applyTheme(theme.id);
                    renderThemeOptions();
                    const secEl = document.getElementById('seasonal-customization-section');
                    if (secEl) renderSeasonalCustomizationSection(secEl);
                };
                grid.appendChild(card);
            });
        });
        twemoji.parse(grid);
    }

    // Custom badges are now Discord-style group roles only (assigned inside group chats)
    async function renderBadgeOptions() {}

    // --- Render Dedicated Notifications Tab ---
    function renderNotificationSettingsTab() {
        applyNotificationSettingsUI();
    }

    // Attach notification setting controls event listeners
    const toggleSoundsInput = document.getElementById('toggle-inapp-sounds');
    if (toggleSoundsInput) {
        toggleSoundsInput.onchange = () => {
            saveNotificationSettings({ inAppSounds: toggleSoundsInput.checked });
            if (toggleSoundsInput.checked) {
                playThemeNotification();
            }
        };
    }

    const toggleMessageSoundsInput = document.getElementById('toggle-message-sounds');
    if (toggleMessageSoundsInput) {
        toggleMessageSoundsInput.checked = localStorage.getItem('orion_sounds_enabled') !== 'false';
        toggleMessageSoundsInput.onchange = () => {
            localStorage.setItem('orion_sounds_enabled', toggleMessageSoundsInput.checked ? 'true' : 'false');
            if (toggleMessageSoundsInput.checked && typeof window.playOrionSound === 'function') {
                window.playOrionSound('incoming');
            }
        };
    }

    const toggleBadgesInput = document.getElementById('toggle-unread-badges');
    if (toggleBadgesInput) {
        toggleBadgesInput.onchange = () => {
            saveNotificationSettings({ unreadBadges: toggleBadgesInput.checked });
        };
    }

    document.querySelectorAll('#dm-notification-options .seg-btn').forEach(btn => {
        btn.onclick = () => {
            saveNotificationSettings({ dmNotifications: btn.dataset.val });
        };
    });

    document.querySelectorAll('#group-notification-options .seg-btn').forEach(btn => {
        btn.onclick = () => {
            saveNotificationSettings({ groupNotifications: btn.dataset.val });
        };
    });

    // --- Restyled Sticker Collections Manager (My Library / My Packs / Explore) ---
    let stickerCollectionsTab = 'library'; // 'library' | 'packs' | 'explore'
    let stickerEditingPackId = null;
    let stickerExploreSearchQuery = '';
    let stickerExploreSortMode = 'popular'; // 'popular' | 'newest'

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
                        <span class="sticker-count-pill">${stickers.length}/${STICKERS_PER_PACK_LIMIT}</span>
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
            ${stickers.length > 0 ? `<div class="sticker-pack-strip">${stripThumbs}</div>` : `<small style="opacity:0.55; font-size:12px;">No stickers yet \u{2014} open to upload up to ${STICKERS_PER_PACK_LIMIT} stickers.</small>`}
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
                const isFull = stickers.length >= STICKERS_PER_PACK_LIMIT;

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
                            <small style="opacity:0.68;">${stickers.length} / ${STICKERS_PER_PACK_LIMIT} stickers</small>
                        </div>
                    </div>
                    <div class="sticker-editor-actions" style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                        ${canEdit ? `<button type="button" class="glass-btn-secondary" id="stk-ed-rename" style="padding:6px 11px; font-size:12px; width:auto;">Rename</button>` : ''}
                        ${canEdit ? `<button type="button" class="glass-btn-secondary" id="stk-ed-shuffle" title="Shuffle Order" style="padding:6px 11px; font-size:12px; width:auto; display:inline-flex; align-items:center; gap:5px;" ${stickers.length <= 1 ? 'disabled' : ''}>${shuffleSvg}<span>Shuffle Order</span></button>` : ''}
                        ${canEdit ? `<button type="button" class="glass-btn-primary sticker-accent-btn" id="stk-ed-add" style="padding:7px 13px; font-size:12px; width:auto;" ${(isFull || isUploadingToThisPack) ? 'disabled' : ''}>${isFull ? '30/30 Full' : (isUploadingToThisPack ? `Uploading ${activeStickerUploadProgress.current} / ${activeStickerUploadProgress.total}...` : '+ Add Stickers')}</button>` : ''}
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
                    empty.innerHTML = `<p style="margin:0 0 12px; font-size:13.5px;">This collection has 0 stickers.</p><p style="margin:0; font-size:12px; opacity:0.75;">Tap "+ Add Stickers" above to upload PNG, JPG, WEBP, GIF, AVIF, or BMP stickers (up to 30).</p>`;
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
                    empty.innerHTML = `<p style="margin:0 0 10px; font-size:14px;">You haven't created any sticker collections yet.</p><p style="margin:0; font-size:12.5px; opacity:0.75;">Create a pack and upload up to 30 custom stickers to share across chats.</p>`;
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
        if (document.body.classList.contains('orion-beta')) {
            document.body.classList.remove('o2-view-friends');
            document.body.classList.remove('o2-view-customization');
            document.body.classList.add('o2-view-stickers');
            if (typeof window.setO2RailActive === 'function') window.setO2RailActive('stickers');
            const modal = document.getElementById('sticker-collections-modal');
            if (modal && (modal.classList.contains('modal-visible') || modal.style.display === 'flex')) {
                closeAnimatedModal(modal);
            }
            const o2Root = document.getElementById('o2-stickers-root');
            const modalRoot = document.getElementById('modal-sticker-collections-root');
            if (modalRoot) modalRoot.innerHTML = '';
            if (o2Root) renderStickerCollectionsUI(o2Root);
        } else {
            const modal = document.getElementById('sticker-collections-modal');
            const rootEl = document.getElementById('modal-sticker-collections-root');
            const o2Root = document.getElementById('o2-stickers-root');
            if (o2Root) o2Root.innerHTML = '';
            if (rootEl) renderStickerCollectionsUI(rootEl);
            if (modal) openAnimatedModal(modal);
        }
    };

    window.openStickerCollectionsModal = function(tab = 'explore', editPackId = null) {
        window.openStickersHub(tab || 'explore', editPackId || null);
    };

    const standardStickersBtn = document.getElementById('standard-stickers-btn');
    if (standardStickersBtn) {
        standardStickersBtn.onclick = () => window.openStickersHub('library');
    }

    const closeCollectionsModalBtn = document.getElementById('close-sticker-collections-modal');
    if (closeCollectionsModalBtn) {
        closeCollectionsModalBtn.onclick = () => closeAnimatedModal(document.getElementById('sticker-collections-modal'));
    }

    function applyTheme(themeId) {
        document.body.className = document.body.className.replace(/\btheme-\S+/g, '');
        if (themeId !== 'default') document.body.classList.add(`theme-${themeId}`);
        
        const overlay = document.getElementById('theme-overlay');
        if (overlay) overlay.innerHTML = '';

        if (typeof window.syncChristmasComposerEffects === 'function') {
            window.syncChristmasComposerEffects(themeId === 'christmas');
        }

        // Map themes to specific animation types
        const particleThemes = ['winter', 'christmas', 'rainy-night', 'forest', 'autumn', 'spring', 'ocean', 'frutiger', 'desert', 'hacker'];
        const starThemes = ['default', 'space', 'aurora', 'sci-fi', 'synthwave', 'cyberpunk'];

        if (particleThemes.includes(themeId)) {
            if (themeId === 'christmas') {
                const depths = ['far', 'mid', 'near'];
                const counts = { far: 12, mid: 14, near: 10 };
                depths.forEach(depth => {
                    for (let i = 0; i < counts[depth]; i++) {
                        createParticle(overlay, themeId, depth, true);
                    }
                });
                if (typeof window.triggerChristmasSnowCapEntrance === 'function') {
                    window.triggerChristmasSnowCapEntrance();
                }
            } else {
                const count = (themeId === 'forest' || themeId === 'hacker') ? 15 : 30;
                for (let i = 0; i < count; i++) {
                    createParticle(overlay, themeId);
                }
            }
        } else if (starThemes.includes(themeId)) {
            for (let i = 0; i < 50; i++) {
                createStar(overlay);
            }
        } else {
            // Baseline animation for others: subtle floating clouds/dust
            for (let i = 0; i < 10; i++) {
                createParticle(overlay, 'default');
            }
        }
    }

    function createStar(container) {
        const star = document.createElement('div');
        star.className = 'star';
        const size = Math.random() * 3;
        star.style.width = size + 'px';
        star.style.height = size + 'px';
        star.style.left = Math.random() * 100 + '%';
        star.style.top = Math.random() * 100 + '%';
        star.style.setProperty('--duration', (2 + Math.random() * 3) + 's');
        container.appendChild(star);
    }

    function createParticle(container, themeId, christmasDepth = null, isInitialSpawn = false) {
        const p = document.createElement('div');
        let char = '';
        if (themeId === 'winter') { char = '\u{2744}\u{FE0F}'; p.className = 'particle'; }
        else if (themeId === 'christmas') {
            if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
                return;
            }
            const depth = christmasDepth || (['far', 'mid', 'near'][Math.floor(Math.random() * 3)]);
            p.className = `particle christmas-snow-flake depth-${depth}`;

            let size = 2.6;
            let opacity = 0.28;
            let duration = 13;
            let swayRange = 16;

            if (depth === 'far') {
                size = 1.5 + Math.random() * 0.7;
                opacity = 0.22 + Math.random() * 0.05;
                duration = 15 + Math.random() * 6;
                swayRange = 10;
            } else if (depth === 'mid') {
                size = 2.4 + Math.random() * 1.0;
                opacity = 0.25 + Math.random() * 0.07;
                duration = 11 + Math.random() * 5;
                swayRange = 18;
            } else {
                size = 4.0 + Math.random() * 1.2;
                opacity = 0.24 + Math.random() * 0.11;
                duration = 8.5 + Math.random() * 4;
                swayRange = 26;
            }

            const swayA = ((Math.random() > 0.5 ? 1 : -1) * (swayRange * (0.6 + Math.random() * 0.5))).toFixed(1);
            const swayB = (-Number(swayA) * (0.55 + Math.random() * 0.45)).toFixed(1);

            p.style.width = `${size.toFixed(1)}px`;
            p.style.height = `${size.toFixed(1)}px`;
            p.style.opacity = opacity.toFixed(2);
            p.style.left = (Math.random() * 100).toFixed(2) + '%';
            p.style.setProperty('--snow-sway', `${swayA}px`);
            p.style.setProperty('--snow-sway-alt', `${swayB}px`);
            p.style.animationDuration = `${duration.toFixed(2)}s`;
            p.style.animationDelay = isInitialSpawn
                ? `${(-Math.random() * duration).toFixed(2)}s`
                : `${(Math.random() * 1.5).toFixed(2)}s`;

            container.appendChild(p);
            p.onanimationend = () => {
                p.remove();
                if (!document.body?.classList?.contains('theme-christmas')) return;
                createParticle(container, themeId, depth, false);
            };
            return;
        }
        else if (themeId === 'autumn') { char = '\u{1F341}'; p.className = 'particle'; }
        else if (themeId === 'spring') { char = '\u{1F338}'; p.className = 'particle'; }
        else if (themeId === 'ocean' || themeId === 'frutiger') { char = '\u{1FAE7}'; p.className = 'bubble'; }
        else if (themeId === 'desert') { char = '\u{23F3}'; p.className = 'particle'; p.style.filter = 'sepia(1)'; }
        else if (themeId === 'hacker') { char = Math.random() > 0.5 ? '0' : '1'; p.className = 'matrix-char'; }
        else if (themeId === 'rainy-night') { p.className = 'rain-drop'; }
        else if (themeId === 'forest') { p.className = 'firefly'; }
        else { char = '\u{2601}\u{FE0F}'; p.className = 'cloud'; }

        p.innerText = char;
        p.style.left = Math.random() * 100 + '%';
        
        if (themeId === 'rainy-night') {
            p.style.animationDuration = (0.5 + Math.random() * 0.5) + 's';
            p.style.opacity = Math.random() * 0.3;
        } else if (themeId === 'forest') {
            p.style.top = Math.random() * 100 + '%';
            p.style.animationDuration = (3 + Math.random() * 4) + 's';
            p.style.animationDelay = (Math.random() * 5) + 's';
        } else if (themeId === 'ocean' || themeId === 'frutiger') {
            p.style.top = '110%';
            p.style.animationDuration = (4 + Math.random() * 6) + 's';
            p.style.fontSize = (10 + Math.random() * 20) + 'px';
        } else if (themeId === 'hacker') {
            p.style.animationDuration = (2 + Math.random() * 3) + 's';
            p.style.color = '#00ff00';
            p.style.fontSize = '12px';
        } else {
            p.style.fontSize = (15 + Math.random() * 20) + 'px';
            p.style.animationDuration = (5 + Math.random() * 10) + 's';
        }

        container.appendChild(p);
        p.onanimationend = () => { p.remove(); createParticle(container, themeId); };
    }

    let activeAdminRequestsOff = null;

    function detachAdminRequestsListener() {
        if (activeAdminRequestsOff) {
            activeAdminRequestsOff();
            activeAdminRequestsOff = null;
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

    // Set up listeners for admin nav items once
    document.querySelectorAll('.admin-nav-item').forEach(item => {
        item.onclick = () => {
            setActiveAdminTab(item.dataset.tab);
        };
    });

    let allAdminUsers = [];

    const ADMIN_USER_TIERS = [
        { value: 'Basic', label: 'Basic', color: 'rgba(148, 163, 184, 0.35)' },
        { value: 'Premium', label: 'Premium', color: 'linear-gradient(135deg, #d97706, #f59e0b)' }
    ];

    function updateAdminUserStats() {
        const totalEl = document.getElementById('stat-total-users');
        const premEl = document.getElementById('stat-premium-users');
        if (totalEl) totalEl.innerText = String(allAdminUsers.length);
        if (premEl) {
            const premCount = allAdminUsers.filter(u => u.type === 'Premium' || u.isAdmin).length;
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
            item.style.cssText = 'background: rgba(255, 255, 255, 0.04); border: 1px solid var(--glass-border); border-radius: 14px; padding: 12px 14px; margin-bottom: 8px; display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap;';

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
                <div style="min-width: 0; flex: 1;">
                    <strong style="display: block; font-size: 14px;">${escapeHTML(user.username)}${adminTag}</strong>
                    <small style="display: block; opacity: 0.6; font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHTML(user.email || 'No email')}</small>
                </div>
                ${sliderHtml}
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
            const filtered = allAdminUsers.filter(u => {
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
        if (isGlobalAdmin) {
            detachAdminRequestsListener();
            const requestsList = document.getElementById('admin-requests-list');
            if (requestsList) {
                requestsList.innerHTML = '<p style="text-align: center; opacity: 0.7; font-size: 13px;">Loading requests...</p>';
            }
            activeAdminRequestsOff = onValue(ref(db, 'adminRequests'), (snap) => {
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
            allAdminUsers = [];
            updateAdminUserStats();
            adminUsersList.innerHTML = '<p style="text-align: center; opacity: 0.7;">No users found.</p>';
            return;
        }

        allAdminUsers = Object.entries(usersData).map(([uid, rawUser]) => {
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
        renderAdminPremiumList(allAdminUsers);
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

/* ---------------- GROUP DETAILS / INFO & 2-METHOD INVITE MODAL ---------------- */

async function copyTextToClipboard(text) {
    if (!text) return false;
    try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            await navigator.clipboard.writeText(text);
            return true;
        }
    } catch (_) {}
    try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.cssText = 'position:fixed;top:-9999px;left:-9999px;opacity:0;';
        document.body.appendChild(ta);
        ta.select();
        ta.setSelectionRange(0, text.length);
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        return Boolean(ok);
    } catch (_) {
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
            sendPushNotification(token, myName, lastMsg, { chatId: dmChatId });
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

    const closeDropdown = () => {
        if (dropdownMenu) dropdownMenu.style.display = 'none';
        if (dropdownTrigger) dropdownTrigger.setAttribute('aria-expanded', 'false');
    };

    if (dropdownLabel) dropdownLabel.textContent = 'Choose a friend to invite...';
    closeDropdown();

    if (dropdownTrigger && dropdownMenu) {
        dropdownTrigger.onclick = (e) => {
            e.stopPropagation();
            const isOpen = dropdownMenu.style.display === 'flex';
            if (isOpen) {
                closeDropdown();
            } else {
                dropdownMenu.style.display = 'flex';
                dropdownTrigger.setAttribute('aria-expanded', 'true');
            }
        };

        dropdownMenu.innerHTML = '<div class="invite-friend-empty">Loading friends...</div>';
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
                dropdownMenu.innerHTML = '<div class="invite-friend-empty">No added friends yet.</div>';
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
                dropdownMenu.innerHTML = '<div class="invite-friend-empty">No added friends yet.</div>';
                return;
            }

            dropdownMenu.innerHTML = '';
            validFriends.forEach(friend => {
                const opt = document.createElement('button');
                opt.type = 'button';
                opt.className = 'invite-friend-option' + (friend.isMember ? ' is-member' : '');
                opt.setAttribute('role', 'option');
                if (friend.isMember) opt.disabled = true;

                const avatarMarkup = friend.pic
                    ? `<img src="${escapeHTML(friend.pic)}" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)">`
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

                dropdownMenu.appendChild(opt);
            });
            twemoji.parse(dropdownMenu);
        } catch (err) {
            console.error('[GroupInvite] Error loading friends:', err);
            dropdownMenu.innerHTML = '<div class="invite-friend-empty">Could not load friends.</div>';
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
    const countEl = document.getElementById('group-info-members-count');
    const listEl = document.getElementById('group-info-members-list');
    const editBtn = document.getElementById('group-info-edit-btn');
    const inviteBtn = document.getElementById('group-info-invite-btn');

    titleEl.innerText = chatData.groupTitle || chatData.title || 'Group';
    descEl.innerText = chatData.description || 'No description provided.';
    descEl.style.display = chatData.description ? 'block' : 'none';

    const groupPic = chatData.profilePic || (chatData.groupId ? groupProfilePics.get(chatData.groupId) : null);
    if (groupPic) {
        const safeGInfoPic = window.toDisplayableDriveImageUrl(groupPic);
        avatarEl.innerHTML = `<img src="${escapeHTML(safeGInfoPic)}" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)" style="width: 100%; height: 100%; border-radius: 50%; object-fit: cover;" loading="lazy">`;
    } else {
        avatarEl.innerHTML = chatData.isChannel ? window.getOrionSvg('megaphone', 30) : window.getOrionSvg('users', 30);
    }

    const myUid = auth.currentUser?.uid;
    const isCreator = myUid && myUid === chatData.creatorId;
    const myRole = currentChatMemberData?.[myUid]?.role;
    const isAdmin = isCreator || myRole === 'admin' || Boolean(window.isGlobalAdmin?.());

    if (editBtn) {
        editBtn.style.display = (isCreator || isAdmin) ? 'inline-flex' : 'none';
        editBtn.onclick = () => {
            closeAnimatedModal(modal, () => {
                openEditGroupModal(chatId, chatData.title, chatData.description, chatData.creatorId);
            });
        };
    }

    const groupId = chatData.groupId || chatId;
    if (inviteBtn) {
        inviteBtn.style.display = (chatData.isChannel && !isAdmin) ? 'none' : 'inline-flex';
        inviteBtn.onclick = () => {
            closeAnimatedModal(modal, () => {
                openGroupInviteModal(chatId, chatData);
            });
        };
    }

    listEl.innerHTML = '<div style="text-align: center; padding: 20px; opacity: 0.5;">Loading members...</div>';

    try {
        const membersSnap = await get(ref(db, `members/${chatId}`));
        const membersMap = membersSnap.val() || {};
        const memberUids = Object.keys(membersMap);
        if (countEl) countEl.innerText = memberUids.length;
        if (statsEl) statsEl.innerText = `${memberUids.length} member${memberUids.length !== 1 ? 's' : ''} \u2022 ${chatData.isChannel ? 'Broadcast Channel' : 'Group Chat'}`;

        const groupSnap = await get(ref(db, `groups/${groupId}`));
        const groupData = groupSnap.val() || {};
        const mutedUsers = groupData.mutedUsers || {};

        const myRole = membersMap[myUid]?.role || currentChatMemberData?.[myUid]?.role || 'member';
        const isAdmin = isCreator || myRole === 'admin' || window.isGlobalAdmin();
        const isMod = myRole === 'mod' || myRole === 'moderator' || window.isGlobalModOrAdmin();
        const canModerate = isAdmin || isMod;

        if (canModerate && myUid && (isCreator || myRole === 'admin' || myRole === 'mod' || myRole === 'moderator')) {
            update(ref(db, `groups/${groupId}/roles`), {
                [myUid]: (isCreator || myRole === 'admin') ? 'admin' : 'mod'
            }).catch(() => {});
        }

        const detailsPromises = memberUids.map(async (uid) => {
            const uSnap = await get(ref(db, `users/${uid}`));
            const uData = uSnap.val() || {};
            const displayName = getDisplayName(uData);
            const isGlobalAdmin = uData.role === 'admin' || uData.isAdmin === true || String(uData.isAdmin).toLowerCase() === "true";
            const isPremium = isGlobalAdmin || uData.type === 'Premium';
            return {
                uid,
                displayName: displayName,
                username: displayName || uData.username || '',
                profilePic: uData.profilePic,
                nameplate: uData.nameplate || null,
                isPremium,
                role: membersMap[uid]?.role || 'member',
                isCreator: uid === chatData.creatorId,
                isGlobalAdmin,
                status: uData.status,
                isOnline: uData.status === 'online'
            };
        });
        const details = await Promise.all(detailsPromises);
        details.sort((a, b) => {
            const aOnline = (a.status === 'online' || a.isOnline) ? 1 : 0;
            const bOnline = (b.status === 'online' || b.isOnline) ? 1 : 0;
            if (bOnline !== aOnline) {
                return bOnline - aOnline;
            }
            if (a.isCreator !== b.isCreator) return a.isCreator ? -1 : 1;
            return (a.username || a.displayName || '').localeCompare(b.username || b.displayName || '');
        });

        listEl.innerHTML = '';
        for (const m of details) {
            const roleInfo = getGroupRoleInfo(m.role);
            const badgeHtml = (roleInfo && roleInfo.badge) ? `<span class="custom-user-badge" style="border-color: ${roleInfo.color}55; color: ${roleInfo.color};">${formatRoleBadgeHtml(roleInfo, 11)}</span>` : '';
            const row = document.createElement('div');
            row.className = 'member-item group-info-member-row';
            const resolvedMemberPlate = resolveNameplateId(m.nameplate);
            userNameplateCache.set(m.uid, resolvedMemberPlate);
            applyNameplateToElement(row, m.nameplate, m.isPremium);
            const hasHat = window.userHasSantaHat(m.uid, resolvedMemberPlate);
            row.classList.toggle('has-santa-hat', hasHat);
            const memberPic = m.profilePic ? window.toDisplayableDriveImageUrl(m.profilePic) : '';
            row.innerHTML = `
                <div class="member-avatar-container" style="position: relative; width: 36px; height: 36px; flex-shrink: 0;">
                    <div class="avatar-wrap" style="width: 36px; height: 36px;">
                        ${memberPic ? `<img src="${escapeHTML(memberPic)}" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)" style="width: 100%; height: 100%; border-radius: 50%; object-fit: cover;" loading="lazy">` : `<div class="avatar-sm">${window.getOrionSvg('user', 16)}</div>`}
                        ${hasHat ? window.getSantaHatSvgHtml() : ''}
                    </div>
                    <span class="status-dot ${m.status === 'online' ? 'online' : ''}"></span>
                </div>
                <div style="flex: 1; min-width: 0; display: flex; flex-direction: column;">
                    <div style="display: flex; align-items: center; gap: 6px; overflow: hidden;">
                        <span class="member-name" style="font-weight: 600; font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHTML(m.displayName)}</span>
                        ${badgeHtml}
                    </div>
                    ${m.isCreator ? '<span style="font-size: 11px; color: #ffd700; font-weight: 600;">Group Creator</span>' : (m.role === 'admin' ? '<span style="font-size: 11px; color: #ff4d6d; font-weight: 600;">Admin</span>' : '')}
                </div>
            `;
            const targetIsGroupAdmin = window.isGroupAdmin(groupData, m.uid, {
                creatorId: chatData.creatorId,
                chatData,
                memberData: membersMap,
                memberRole: m.role
            });
            if (canModerate && m.uid !== myUid && !m.isCreator && !m.isGlobalAdmin && !targetIsGroupAdmin) {
                const muteEntry = mutedUsers[m.uid];
                const isMuted = muteEntry === true || (muteEntry && typeof muteEntry === 'object' && muteEntry.mutedUntil > Date.now());
                const muteBtn = document.createElement('button');
                muteBtn.className = 'glass-btn-secondary mute-toggle-btn';
                muteBtn.style.cssText = `padding: 4px 10px; font-size: 12px; border-radius: 8px; margin-left: auto; cursor: pointer; flex-shrink: 0; background: ${isMuted ? 'rgba(239, 68, 68, 0.2)' : 'rgba(255, 255, 255, 0.08)'}; color: ${isMuted ? '#f87171' : '#fff'}; border: 1px solid ${isMuted ? 'rgba(239, 68, 68, 0.4)' : 'rgba(255, 255, 255, 0.15)'}; font-weight: 600;`;
                muteBtn.innerText = isMuted ? 'Unmute' : 'Mute';
                muteBtn.onclick = async (e) => {
                    e.stopPropagation();
                    if (isMuted) {
                        await window.unmuteUser(groupId, m.uid);
                        mutedUsers[m.uid] = null;
                        muteBtn.innerText = 'Mute';
                        muteBtn.style.background = 'rgba(255, 255, 255, 0.08)';
                        muteBtn.style.color = '#fff';
                        muteBtn.style.borderColor = 'rgba(255, 255, 255, 0.15)';
                    } else {
                        window.openMuteModal(groupId, m.uid, m.displayName);
                    }
                };
                row.appendChild(muteBtn);
            }
            twemoji.parse(row);
            row.onclick = () => {
                closeAnimatedModal(modal, () => {
                    showUserProfile(m.uid, chatId, chatData.creatorId);
                });
            };
            listEl.appendChild(row);
        }
    } catch (err) {
        console.error("Error populating group info members:", err);
        listEl.innerHTML = '<div style="text-align: center; padding: 20px; opacity: 0.5;">Could not load members.</div>';
    }

    openAnimatedModal(modal);
}

async function handleChatHeaderClick() {
    if (!currentChatId) return;
    try {
        const chatSnap = await get(ref(db, `chats/${currentChatId}`));
        const chatData = chatSnap.val();
        if (!chatData) return;

        if (chatData.isGroup) {
            openGroupInfoModal(currentChatId, chatData);
        } else {
            // Direct message: find partner UID and open their profile view
            const membersSnap = await get(ref(db, `members/${currentChatId}`));
            const members = membersSnap.val() || {};
            const partnerUid = Object.keys(members).find(uid => uid !== auth.currentUser?.uid);
            if (partnerUid) {
                showUserProfile(partnerUid, currentChatId);
            }
        }
    } catch (e) {
        console.error("Error opening chat details:", e);
    }
}

// Wire header click listeners
const headerInfoEl = document.getElementById('chat-header-info');
if (headerInfoEl) headerInfoEl.onclick = handleChatHeaderClick;

const headerMenuBtnEl = document.getElementById('chat-header-menu-btn');
if (headerMenuBtnEl) headerMenuBtnEl.onclick = handleChatHeaderClick;

const closeGroupInfoModalBtn = document.getElementById('close-group-info-modal');
if (closeGroupInfoModalBtn) closeGroupInfoModalBtn.onclick = () => closeAnimatedModal(document.getElementById('group-info-modal'));

const closeGroupInfoBtn = document.getElementById('close-group-info-btn');
if (closeGroupInfoBtn) closeGroupInfoBtn.onclick = () => closeAnimatedModal(document.getElementById('group-info-modal'));

window.openGroupInfoModal = openGroupInfoModal;
window.handleChatHeaderClick = handleChatHeaderClick;

function openEditGroupModal(chatId, currentName, currentDescription, groupCreatorId) {
    const modal = document.getElementById('edit-group-modal');
    modal.removeAttribute('data-newPic');
    delete modal.dataset.newPic;
    document.getElementById('edit-group-name').value = currentName || '';
    document.getElementById('edit-group-description').value = currentDescription || '';
    modal.dataset.chatId = chatId;
    modal.dataset.creatorId = groupCreatorId || '';
    modal.style.display = 'flex';
    const isCreatorOrGlobalAdmin = Boolean(auth.currentUser?.uid === groupCreatorId || window.isGlobalAdmin?.());
    document.getElementById('delete-group-area').style.display = isCreatorOrGlobalAdmin ? 'block' : 'none';
    
    // Populate visibility and group avatar
    get(ref(db, `chats/${chatId}`)).then(snap => {
        const data = snap.val() || {};
        setChatVisibility(!!data.isPublic);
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
    document.getElementById('edit-chat-avatar').innerHTML = window.getOrionSvg('users', 34);
};

document.getElementById('save-group-details-btn').onclick = async () => {
    const modal = document.getElementById('edit-group-modal');
    const chatId = modal.dataset.chatId;
    const groupCreatorId = modal.dataset.creatorId;
    const myUid = auth.currentUser?.uid;
    const myChatRole = currentChatMemberData?.[myUid]?.role;
    const canEditGroup = Boolean(
        myUid && (
            myUid === groupCreatorId ||
            myChatRole === 'admin' ||
            window.isGlobalAdmin?.()
        )
    );
    if (!canEditGroup) {
        showNotification("Only the creator or an admin can edit group details.", "error");
        return;
    }
    const newName = document.getElementById('edit-group-name').value.trim();
    const newDescription = document.getElementById('edit-group-description').value.trim();

    if (!newName) {
        showNotification("Group name cannot be empty.", "info");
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
                    updates[`/chats/${cid}/title`] = newName;
                    updates[`/chats/${cid}/description`] = newDescription || '';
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

        // Update local caches & live DOM immediately (header avatar, title, sidebar avatar)
        if (resolvedPic && chatData.groupId) {
            groupProfilePics.set(chatData.groupId, resolvedPic);
        }
        if (currentChatId === chatId) {
            if (currentChatData) {
                currentChatData.title = newName;
                currentChatData.description = newDescription || '';
                currentChatData.groupTitle = newName;
                if (resolvedPic) currentChatData.profilePic = resolvedPic;
            }
            const titleElem = document.getElementById('chat-title-text');
            if (titleElem) titleElem.innerText = newName;
            const descElem = document.getElementById('chat-description-text');
            if (descElem) {
                descElem.innerText = newDescription || '';
                descElem.style.display = newDescription ? 'block' : 'none';
            }
            const headerAvatar = document.getElementById('chat-header-avatar');
            if (headerAvatar && resolvedPic) {
                headerAvatar.dataset.renderedAvatarKey = `group-pic:${resolvedPic}`;
                headerAvatar.innerHTML = `<img src="${escapeHTML(resolvedPic)}" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)" style="width:100%; height:100%; object-fit:cover;">`;
                headerAvatar.style.display = 'flex';
            }
        }
        if (chatData.groupId && resolvedPic) {
            const safeGid = chatData.groupId.replace(/[^a-zA-Z0-9_-]/g, '_');
            const groupContainer = document.getElementById(`group-container-${safeGid}`);
            if (groupContainer) {
                const gAvatar = groupContainer.querySelector('.group-avatar');
                if (gAvatar) {
                    gAvatar.innerHTML = `<img src="${escapeHTML(resolvedPic)}" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)" style="width:100%; height:100%; object-fit:cover;">`;
                    gAvatar.style.display = 'flex';
                }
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

async function removeMemberFromGroup(chatId, memberUid) {
    try {
        const updates = {};
        let targetChatIds = [chatId];

        const chatSnap = await get(ref(db, `chats/${chatId}`));
        const chatData = chatSnap.val();
        if (chatData?.groupId) {
            updates[`/groups/${chatData.groupId}/members/${memberUid}`] = null;
            updates[`/groups/${chatData.groupId}/roles/${memberUid}`] = null;
            try {
                const groupChatsSnap = await get(query(ref(db, 'chats'), orderByChild('groupId'), equalTo(chatData.groupId)));
                const ids = [];
                groupChatsSnap.forEach(cSnap => {
                    if (cSnap.key) ids.push(cSnap.key);
                });
                if (ids.length > 0) targetChatIds = ids;
            } catch (_) {}
        }

        targetChatIds.forEach(cid => {
            updates[`/members/${cid}/${memberUid}`] = null;
            updates[`/user_chats/${memberUid}/${cid}`] = null;
            updates[`/unread/${memberUid}/${cid}`] = null;
        });

        await update(ref(db), updates);
        if (chatData?.groupId) {
            await syncGroupMemberCount(chatData.groupId);
        }
        showNotification("Member removed successfully!", "success");
    } catch (err) {
        console.error("Error removing member:", err);
        showNotification("Failed to remove member", "error");
    }
}

/* ---------------- GROUP MODERATOR ACTIONS (MUTE) ---------------- */

window.openMuteModal = async function(groupId, targetUserId, targetUsername) {
    let groupData = (groupId && groupId === (currentChatData?.groupId || currentChatId)) ? window.currentActiveGroupData : null;
    if (groupId) {
        try {
            const gSnap = await get(ref(db, `groups/${groupId}`));
            if (gSnap.exists()) groupData = gSnap.val();
        } catch (_) {}
    }
    if (window.isGroupAdmin(groupData, targetUserId, { chatData: currentChatData, memberData: currentChatMemberData })) {
        showNotification("Group admins cannot be muted.", "error");
        return;
    }
    let modal = document.getElementById('mute-modal');
    if (modal) modal.remove();

    modal = document.createElement('div');
    modal.id = 'mute-modal';
    modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.7);display:flex;align-items:center;justify-content:center;z-index:9999;padding:20px;backdrop-filter:blur(4px);';
    modal.innerHTML = `
        <div style="background:#1e1e2a;border:1px solid rgba(255,255,255,0.1);border-radius:14px;padding:20px;max-width:340px;width:100%;color:#fff;box-shadow:0 10px 30px rgba(0,0,0,0.5);">
            <h3 style="margin:0 0 16px 0;font-size:18px;text-align:center;color:#ff4757;">Mute ${targetUsername}</h3>
            
            <label style="display:block;margin-bottom:6px;font-size:13px;opacity:0.8;">Duration</label>
            <div id="mute-duration-container" style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:16px;">
                <button type="button" class="mute-pill active" data-val="900000" style="flex:1;min-width:70px;padding:8px;background:#ff4757;color:#fff;border:none;border-radius:8px;cursor:pointer;font-size:13px;font-weight:600;">15m</button>
                <button type="button" class="mute-pill" data-val="3600000" style="flex:1;min-width:70px;padding:8px;background:rgba(255,255,255,0.1);color:#fff;border:none;border-radius:8px;cursor:pointer;font-size:13px;">1h</button>
                <button type="button" class="mute-pill" data-val="86400000" style="flex:1;min-width:70px;padding:8px;background:rgba(255,255,255,0.1);color:#fff;border:none;border-radius:8px;cursor:pointer;font-size:13px;">24h</button>
                <button type="button" class="mute-pill" data-val="604800000" style="flex:1;min-width:70px;padding:8px;background:rgba(255,255,255,0.1);color:#fff;border:none;border-radius:8px;cursor:pointer;font-size:13px;">1w</button>
                <button type="button" class="mute-pill" data-val="4102444800000" style="flex:1;min-width:70px;padding:8px;background:rgba(255,255,255,0.1);color:#fff;border:none;border-radius:8px;cursor:pointer;font-size:13px;">Perm</button>
            </div>
            <input type="hidden" id="mute-duration-val" value="900000">

            <label style="display:block;margin-bottom:6px;font-size:13px;opacity:0.8;">Reason</label>
            <input type="text" id="mute-reason" placeholder="e.g., Spamming, Toxic behavior..." autocomplete="off" style="width:100%;padding:10px;margin-bottom:20px;background:rgba(0,0,0,0.3);border:1px solid rgba(255,255,255,0.2);border-radius:8px;color:#fff;outline:none;font-size:14px;box-sizing:border-box;">

            <div style="display:flex;gap:10px;">
                <button type="button" onclick="document.getElementById('mute-modal').remove()" style="flex:1;padding:10px;border-radius:8px;border:none;background:rgba(255,255,255,0.1);color:#fff;cursor:pointer;font-weight:600;">Cancel</button>
                <button type="button" onclick="confirmMute('${groupId}', '${targetUserId}')" style="flex:1;padding:10px;border-radius:8px;border:none;background:#ff4757;color:#fff;cursor:pointer;font-weight:600;">Mute User</button>
            </div>
        </div>
    `;
    document.body.appendChild(modal);

    const pills = document.querySelectorAll('.mute-pill');
    pills.forEach(pill => {
        pill.onclick = function() {
            pills.forEach(p => { p.style.background = 'rgba(255,255,255,0.1)'; p.style.fontWeight = 'normal'; p.classList.remove('active'); });
            this.style.background = '#ff4757';
            this.style.fontWeight = '600';
            this.classList.add('active');
            document.getElementById('mute-duration-val').value = this.getAttribute('data-val');
        };
    });

    const reasonInput = document.getElementById('mute-reason');
    if (reasonInput) {
        reasonInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                window.confirmMute(groupId, targetUserId);
            }
        });
        reasonInput.focus();
    }
};

window.confirmMute = async function(groupId, targetUserId) {
    const durationMs = parseInt(document.getElementById('mute-duration-val').value);
    const reason = document.getElementById('mute-reason').value.trim() || "No reason provided";
    const mutedUntil = Date.now() + durationMs;

    try {
        const [uSnap, gSnap] = await Promise.all([
            get(ref(db, `users/${targetUserId}`)),
            groupId ? get(ref(db, `groups/${groupId}`)).catch(() => null) : Promise.resolve(null)
        ]);
        const uVal = uSnap.val() || {};
        if (uVal.role === 'admin' || uVal.isAdmin === true || String(uVal.isAdmin).toLowerCase() === "true") {
            showNotification("Global admins cannot be muted.", "error");
            const modal = document.getElementById('mute-modal');
            if (modal) modal.remove();
            return;
        }

        const gVal = gSnap?.val() || null;
        if (window.isGroupAdmin(gVal, targetUserId, { chatData: currentChatData, memberData: currentChatMemberData })) {
            showNotification("Group admins cannot be muted.", "error");
            const modal = document.getElementById('mute-modal');
            if (modal) modal.remove();
            return;
        }

        await update(ref(db, `groups/${groupId}/mutedUsers/${targetUserId}`), {
            mutedUntil: mutedUntil,
            reason: reason,
            mutedBy: auth.currentUser.uid,
            timestamp: Date.now()
        });
        const modal = document.getElementById('mute-modal');
        if (modal) modal.remove();
        showNotification("User muted successfully", "success");
    } catch (err) {
        showNotification("Failed to mute user. Are you a mod?", "error");
    }
};

window.unmuteUser = async function(groupId, targetUserId) {
    try {
        await update(ref(db, `groups/${groupId}/mutedUsers`), {
            [targetUserId]: null
        });
        showNotification("User unmuted", "success");
    } catch (err) {
        showNotification("Failed to unmute user", "error");
    }
};

window.toggleUserMute = async function(groupId, targetUserId, muteStatus) {
    if (muteStatus) {
        window.openMuteModal(groupId, targetUserId, "User");
    } else {
        await window.unmuteUser(groupId, targetUserId);
    }
};

/* ---------------- QR SCANNER ---------------- */

async function stopScanner() {
    if (html5QrCode) {
        try {
            await html5QrCode.stop();
        } catch (err) {
            console.warn("Scanner stop error:", err);
        }
        html5QrCode = null;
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

        if (!html5QrCode) {
            html5QrCode = new Html5Qrcode("reader");
        }

        try {
            qrScannerBtn.innerText = "Scanning...";
            const decodedText = await html5QrCode.scanFile(file, true);
            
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

// --- Sticker Picker Logic (Free Community & Saved Stickers) ---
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
        if (activeReactionMessageId) {
            const targetMsgId = activeReactionMessageId;
            activeReactionMessageId = null;
            if (emojiPicker) emojiPicker.style.display = 'none';
            if (typeof window.closeTouchMessageActions === 'function') window.closeTouchMessageActions();
            toggleReaction(targetMsgId, `stk_${sticker.id}`);
            return;
        }
        currentStickerPickerMessageId = sticker.id;
        currentStickerPickerPackId = pack.id;
        currentStickerPickerUrl = sticker.url;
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
        currentStickerPickerMessageId = stickerId;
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

/* ---------------- MEMBERS PANEL ---------------- */

document.getElementById('open-members-panel').onclick = (e) => {
    e.stopPropagation(); // Prevent the toggle click from immediately triggering the "click outside" listener
    document.body.classList.toggle('members-open');
    if (typeof window.positionReplyPreview === 'function') window.positionReplyPreview();
};

// Close members panel when clicking outside on mobile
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

/* ---------------- BACK BUTTON ---------------- */

function saveChatScrollToCache(chatIdToSave) {
    if (!chatIdToSave || !window.chatMessageCache?.has(chatIdToSave)) return;
    const feed = document.getElementById('messages-container');
    if (!feed) return;
    const entry = window.chatMessageCache.get(chatIdToSave);
    entry.scrollTop = (userPinnedToBottom || window.isUserNearBottom()) ? null : feed.scrollTop;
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
    if (window._skeletonTimer) {
        clearTimeout(window._skeletonTimer);
        window._skeletonTimer = null;
    }
    if (currentChatId) saveChatScrollToCache(currentChatId);
    if (typeof updateTypingStatus === 'function') updateTypingStatus(false);
    window.clearChatCleanups();
    window._chatSwitchToken = ++currentChatOpenToken;
    unreadBelowCount = 0;
    userPinnedToBottom = true;
    window.currentGroupMuteData = null;
    updateJumpToBottomButton(true);
    const cont = document.getElementById('messages-container');
    if (cont) cont.replaceChildren();
    const typingEl = document.getElementById('typing-indicator');
    if (typingEl) {
        typingEl.style.display = 'none';
        typingEl.innerHTML = '';
    }
    dismissKeyboard();
    document.body.classList.remove('chat-open');
    if (window.innerWidth <= 768) {
        openSidebarDrawer();
    }

    // Cleanup the header metadata listener
    if (activeChatMetaOff) activeChatMetaOff();
    if (activeMembersOff) activeMembersOff();
    if (activeMessagesOff) activeMessagesOff();
    if (activeTypingOff) activeTypingOff();
    if (activeChatPartnerOff) activeChatPartnerOff();
    if (activeGroupMuteOff) { activeGroupMuteOff(); activeGroupMuteOff = null; }
    if (activeGamesListOff) { activeGamesListOff(); activeGamesListOff = null; }
    cleanupLobbyCardListeners();
    cleanupPodiumLiveListener();
    
    activeMemberStatusOffs.forEach(offFunc => offFunc());
    activeMemberStatusOffs.clear();
    currentChatMemberNames.clear();
    activeChatPartnerOff = null;
    updateTypingStatus(false);
    
    activeChatMetaOff = null;
    activeMembersOff = null;
    activeMessagesOff = null;
    activeTypingOff = null;

    currentChatId = null;
    currentChatData = null;
    activePinnedList = [];
    currentPinnedCycleIndex = -1;
    activePinnedSignature = '';
    activePinnedBannerFetchToken++;
    isJumpingToPinned = false;
    if (pinnedJumpSettleTimer) { clearTimeout(pinnedJumpSettleTimer); pinnedJumpSettleTimer = null; }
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

/* ---------------- EMOJI PICKER ---------------- */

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

async function renderEmojiPicker() {
    if (!emojiPicker) return;

    const emojisBtn = document.getElementById('picker-tab-emojis');
    const stickersBtn = document.getElementById('picker-tab-stickers');
    const thumb = document.querySelector('.picker-glider-thumb');
    const emojisTabContent = document.getElementById('picker-tab-content-emojis');
    const stickersTabContent = document.getElementById('picker-tab-content-stickers');

    if (!emojisBtn || !stickersBtn || !emojisTabContent || !stickersTabContent) return;

    const switchTab = (tab) => {
        activePickerTab = tab;
        if (tab === 'emojis') {
            emojisBtn.classList.add('active');
            stickersBtn.classList.remove('active');
            if (thumb) thumb.style.transform = 'translateX(0%)';
            emojisTabContent.style.display = 'grid';
            stickersTabContent.style.display = 'none';
        } else {
            stickersBtn.classList.add('active');
            emojisBtn.classList.remove('active');
            if (thumb) thumb.style.transform = 'translateX(calc(100% + 4px))';
            stickersTabContent.style.display = 'flex';
            emojisTabContent.style.display = 'none';
            renderPickerStickers();
        }
    };

    emojisBtn.onclick = (e) => { e.stopPropagation(); switchTab('emojis'); };
    stickersBtn.onclick = (e) => { e.stopPropagation(); switchTab('stickers'); };

    if (emojisTabContent.children.length === 0) {
        emojiList.forEach(emoji => {
            const span = document.createElement('span');
            span.innerText = emoji;
            span.onclick = (e) => {
                e.stopPropagation();
                if (activeReactionMessageId) {
                    toggleReaction(activeReactionMessageId, emoji);
                    activeReactionMessageId = null;
                    if (typeof window.closeTouchMessageActions === 'function') window.closeTouchMessageActions();
                } else {
                    const input = document.getElementById('message-input');
                    input.value += emoji;
                    input.focus();
                    updateInputButtons();
                }
                emojiPicker.style.display = 'none';
            };
            emojisTabContent.appendChild(span);
        });
        twemoji.parse(emojisTabContent);
    }

    switchTab(activePickerTab);
}

// Firebase read that never throws (a denied/missing node must not leave the picker stuck on "Loading")
async function safeGet(r) {
    try { return await get(r); } catch (e) { console.warn('Sticker read failed:', e?.message || e); return null; }
}

// Loads stickers uploaded or saved by the user alongside live usage/save stats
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
        const { ownerCount, usageCount } = computeStickerStats(meta, allStats[id]);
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
        if (activeReactionMessageId) {
            const targetMsgId = activeReactionMessageId;
            activeReactionMessageId = null;
            if (emojiPicker) emojiPicker.style.display = 'none';
            if (typeof window.closeTouchMessageActions === 'function') window.closeTouchMessageActions();
            toggleReaction(targetMsgId, `stk_${meta.stickerId}`);
            return;
        }
        currentStickerPickerMessageId = meta.stickerId;
        sendMessage();
    };
    return card;
}

async function renderPickerStickers() {
    const container = document.getElementById('picker-tab-content-stickers');
    if (!container) return;

    const myUid = auth.currentUser?.uid;
    if (!myUid) return;

    const allPacks = Array.from(window.stickerPacksCache.values());
    const libraryPacks = allPacks
        .filter(p => window.myStickerPackIds.has(p.id) && getPackStickersList(p).length > 0)
        .sort((a, b) => (b.usageCount - a.usageCount) || (b.createdAt - a.createdAt));

    container.innerHTML = '';

    // Slim top bar of pack cover thumbnails + Explore compass button
    const navBar = document.createElement('div');
    navBar.className = 'picker-pack-nav';

    libraryPacks.forEach((pack, idx) => {
        const stickers = getPackStickersList(pack);
        const cover = stickers[0];
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `picker-pack-thumb-btn ${idx === 0 ? 'active' : ''}`;
        btn.title = pack.name;
        btn.innerHTML = cover
            ? `<img src="${escapeHTML(cover.thumbUrl || window.toDisplayableDriveImageUrl(cover.url, 220))}" alt="${escapeHTML(pack.name)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this, '${escapeHTML(cover.url)}', 220)">`
            : window.getOrionSvg('bookmark', 15);
        btn.onclick = (e) => {
            e.stopPropagation();
            navBar.querySelectorAll('.picker-pack-thumb-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            const sec = container.querySelector(`[data-picker-pack-id="${pack.id}"]`);
            if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
        };
        navBar.appendChild(btn);
    });

    const exploreBtn = document.createElement('button');
    exploreBtn.type = 'button';
    exploreBtn.className = 'picker-pack-thumb-btn picker-pack-explore-btn';
    exploreBtn.title = 'Explore Sticker Collections';
    exploreBtn.setAttribute('aria-label', 'Explore Sticker Collections');
    exploreBtn.innerHTML = window.getOrionSvg('compass', 16);
    exploreBtn.onclick = (e) => {
        e.stopPropagation();
        if (emojiPicker) emojiPicker.style.display = 'none';
        activeReactionMessageId = null;
        if (typeof window.openStickerCollectionsModal === 'function') {
            window.openStickerCollectionsModal('explore');
        }
    };
    navBar.appendChild(exploreBtn);
    container.appendChild(navBar);

    if (libraryPacks.length === 0) {
        const emptyBox = document.createElement('div');
        emptyBox.style.cssText = 'text-align:center; padding:18px 10px; display:flex; flex-direction:column; align-items:center; gap:10px;';
        emptyBox.innerHTML = `
            <small style="opacity:0.72; line-height:1.45;">Your sticker library has no packs yet.</small>
            <button type="button" class="glass-btn-primary sticker-accent-btn" style="padding:7px 14px; font-size:12px; width:auto;">Explore Collections</button>
        `;
        emptyBox.querySelector('button').onclick = (e) => {
            e.stopPropagation();
            if (emojiPicker) emojiPicker.style.display = 'none';
            activeReactionMessageId = null;
            if (typeof window.openStickerCollectionsModal === 'function') {
                window.openStickerCollectionsModal('explore');
            }
        };
        container.appendChild(emptyBox);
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
            container.appendChild(section);
        });
    }

    if (window.twemoji) twemoji.parse(container);
    hydrateLazyStickerImages(container);
}

const EMOJI_PICKER_POS_STORAGE_KEY = 'orion_emoji_sticker_picker_pos';
let suppressEmojiPickerOutsideClick = false;

function resetEmojiPickerInlinePosition(pickerEl = document.getElementById('emoji-picker')) {
    if (!pickerEl) return;
    pickerEl.style.position = '';
    pickerEl.style.left = '';
    pickerEl.style.top = '';
    pickerEl.style.right = '';
    pickerEl.style.bottom = '';
}

function clampEmojiPickerCoordinates(pickerEl, rawX, rawY, fallbackW = 440, fallbackH = 480) {
    const rect = pickerEl ? pickerEl.getBoundingClientRect() : null;
    const width = (rect && rect.width > 0) ? rect.width : fallbackW;
    const height = (rect && rect.height > 0) ? rect.height : fallbackH;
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

window.openEmojiPickerPanel = async function(pickerEl = document.getElementById('emoji-picker')) {
    if (!pickerEl) return;
    await renderEmojiPicker();
    pickerEl.style.display = 'flex';
    applySavedEmojiPickerPosition(pickerEl);
    pickerEl.scrollTop = 0;
};

if (emojiBtn && emojiPicker) {
    emojiBtn.onclick = async (e) => {
        e.stopPropagation();
        activeReactionMessageId = null; // Reset to regular typing mode
        if (emojiPicker.style.display === 'none' || !emojiPicker.style.display) {
            const pm = document.getElementById('plus-menu');
            if (pm) { pm.style.display = 'none'; pm.classList.add('hidden'); }
            if (typeof window.closeCountdownPickerPopover === 'function') window.closeCountdownPickerPopover();
            await window.openEmojiPickerPanel(emojiPicker);
        } else {
            emojiPicker.style.display = 'none';
        }
    };

    document.addEventListener('click', () => {
        if (suppressEmojiPickerOutsideClick) return;
        emojiPicker.style.display = 'none';
        activeReactionMessageId = null;
    });

    // Prevent clicks inside the picker from closing it (except on an emoji or sticker action)
    emojiPicker.onclick = (e) => e.stopPropagation();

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

    window.addEventListener('resize', () => {
        if (emojiPicker.style.display !== 'none' && window.getComputedStyle(emojiPicker).display !== 'none') {
            applySavedEmojiPickerPosition(emojiPicker);
        }
    });
}

// Modal Listeners for Sticker Pack preview & creation
const closePackPreviewBtn = document.getElementById('close-pack-preview-modal');
if (closePackPreviewBtn) {
    closePackPreviewBtn.onclick = () => {
        closeAnimatedModal(document.getElementById('sticker-pack-preview-modal'));
        currentPackPreviewId = null;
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

/* ---------------- PREMIUM PROMO BANNER & PAYMENT ---------------- */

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
// ---- Sidebar quick search (UI helper; filters rendered friend/chat rows) ----
(function () {
    const input = document.getElementById('sidebar-search-input');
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

// Make modals opened via style.display='flex' visible with the new animated CSS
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


// ---- ORION 2.0 UI & CTRL+K QUICK SWITCHER ----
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
                ? `<img src="${escapeHTML(safeO2Pic)}" alt="${escapeHTML(name)}" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)">`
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
        if (!document.body.classList.contains('orion-beta')) return;
        document.body.classList.remove('o2-view-customization');
        document.body.classList.remove('o2-view-stickers');
        document.body.classList.add('o2-view-friends');
        setO2RailActive('friends');
        setO2FriendsTab(initialTab);
        if (typeof closeSidebarDrawer === 'function') closeSidebarDrawer();
    }

    function applyBetaRedesignState(enabled) {
        const active = Boolean(enabled);
        document.body.classList.toggle('orion-beta', active);
        if (active) {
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
        } else {
            document.body.classList.remove('orion-beta-members-collapsed');
            document.body.classList.remove('o2-view-friends');
            document.body.classList.remove('o2-view-customization');
            document.body.classList.remove('o2-view-stickers');
            document.body.classList.remove('o2-pins-hidden');
            const chatContainer = document.getElementById('chat-container');
            if (chatContainer) chatContainer.classList.remove('o2-has-docked-preview');
            const createPop = document.getElementById('o2-sidebar-create-popover');
            if (createPop) createPop.style.display = 'none';
            closeBetaCommandPalette();
        }
        applyUiPrefs();
        syncUiPrefToggles();
        syncBetaRedesignCard();
        if (typeof window.positionReplyPreview === 'function') {
            window.positionReplyPreview();
            setTimeout(window.positionReplyPreview, 240);
        }
    }
    window.applyBetaRedesignState = applyBetaRedesignState;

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
            if (!wasFriends && !wasCustom && !wasStickers && window.innerWidth <= 768 && typeof toggleSidebarDrawer === 'function') {
                toggleSidebarDrawer();
            }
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
    const railGames = document.getElementById('o2-rail-games');
    if (railGames) {
        railGames.onclick = () => {
            if (!currentChatId || currentChatId === 'channel_orion_updates') {
                showNotification("Select a chat first to launch a game.", "info");
                return;
            }
            const gamesModal = document.getElementById('games-library-modal');
            if (gamesModal) gamesModal.style.display = 'flex';
        };
    }
    const railSearch = document.getElementById('o2-rail-search');
    if (railSearch) {
        railSearch.onclick = (e) => {
            e.stopPropagation();
            if (typeof closeSidebarDrawer === 'function') closeSidebarDrawer();
            openBetaCommandPalette();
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

    // Header Pinned Messages toggle
    const pinsToggleBtn = document.getElementById('o2-pins-toggle-btn');
    if (pinsToggleBtn) {
        pinsToggleBtn.onclick = (e) => {
            e.stopPropagation();
            document.body.classList.toggle('o2-pins-hidden');
        };
    }

    // Inline Composer Action Buttons
    document.getElementById('o2-action-files')?.addEventListener('click', () => {
        if (typeof window.syncFileUploadAcceptAttribute === 'function') {
            window.syncFileUploadAcceptAttribute();
        }
        document.getElementById('file-upload-input')?.click();
    });
    document.getElementById('o2-action-camera')?.addEventListener('click', () => {
        if (typeof triggerCameraCapture === 'function') triggerCameraCapture();
    });
    (function setupComposerCountdownPicker() {
        const triggerBtn = document.getElementById('composer-countdown-btn');
        const popover = document.getElementById('countdown-picker-popover');
        const closeBtn = document.getElementById('countdown-picker-close');
        const titleInput = document.getElementById('countdown-title-input');
        const dateOnlyBtn = document.getElementById('countdown-mode-date');
        const dateTimeBtn = document.getElementById('countdown-mode-datetime');
        const dateInput = document.getElementById('countdown-date-input');
        const timeField = document.getElementById('countdown-time-field');
        const timeInput = document.getElementById('countdown-time-input');
        const insertBtn = document.getElementById('countdown-insert-btn');
        const sendCountdownBtn = document.getElementById('countdown-send-btn');

        let activeMode = 'datetime';

        function formatLocalDateInput(d) {
            const y = d.getFullYear();
            const m = String(d.getMonth() + 1).padStart(2, '0');
            const day = String(d.getDate()).padStart(2, '0');
            return `${y}-${m}-${day}`;
        }

        function setCountdownMode(mode) {
            activeMode = mode === 'date' ? 'date' : 'datetime';
            if (dateOnlyBtn) {
                dateOnlyBtn.classList.toggle('active', activeMode === 'date');
                dateOnlyBtn.setAttribute('aria-pressed', activeMode === 'date' ? 'true' : 'false');
            }
            if (dateTimeBtn) {
                dateTimeBtn.classList.toggle('active', activeMode === 'datetime');
                dateTimeBtn.setAttribute('aria-pressed', activeMode === 'datetime' ? 'true' : 'false');
            }
            if (timeField) {
                timeField.style.display = activeMode === 'datetime' ? 'flex' : 'none';
            }
        }

        function resetCountdownDefaults() {
            const now = new Date();
            const nextHour = new Date(now.getTime() + 60 * 60 * 1000);
            nextHour.setMinutes(0, 0, 0);
            if (titleInput) titleInput.value = '';
            if (dateInput) dateInput.value = formatLocalDateInput(nextHour);
            if (timeInput) {
                timeInput.value = `${String(nextHour.getHours()).padStart(2, '0')}:00`;
            }
            setCountdownMode('datetime');
        }

        function closeCountdownPickerPopover() {
            if (popover) popover.style.display = 'none';
            if (triggerBtn) triggerBtn.classList.remove('is-active');
        }

        function openCountdownPickerPopover(forceReset = true) {
            if (!popover) return;
            const ep = document.getElementById('emoji-picker');
            if (ep) ep.style.display = 'none';
            const pm = document.getElementById('plus-menu');
            if (pm) { pm.style.display = 'none'; pm.classList.add('hidden'); }
            activeReactionMessageId = null;

            if (forceReset || !dateInput?.value) {
                resetCountdownDefaults();
            }
            popover.style.display = 'flex';
            if (triggerBtn) triggerBtn.classList.add('is-active');
        }

        function toggleCountdownPickerPopover(forceOpen = null) {
            if (!popover) return;
            const isOpen = popover.style.display !== 'none' && getComputedStyle(popover).display !== 'none';
            const shouldOpen = forceOpen === null ? !isOpen : Boolean(forceOpen);
            if (shouldOpen) {
                openCountdownPickerPopover(true);
            } else {
                closeCountdownPickerPopover();
            }
        }

        window.closeCountdownPickerPopover = closeCountdownPickerPopover;
        window.toggleCountdownPickerPopover = toggleCountdownPickerPopover;

        function buildCountdownTokenFromPicker() {
            const dateVal = dateInput ? String(dateInput.value || '').trim() : '';
            const timeVal = timeInput ? String(timeInput.value || '').trim() : '';
            const rawTitle = titleInput ? String(titleInput.value || '').replace(/[\r\n\]|]+/g, ' ').trim().slice(0, 40) : '';
            const parsed = parseCountdownToken(dateVal, activeMode === 'datetime' ? timeVal : null, rawTitle);
            if (!parsed) {
                if (typeof showNotification === 'function') {
                    showNotification(activeMode === 'datetime' ? 'Please choose a valid date and time.' : 'Please choose a valid date.', 'info');
                }
                return null;
            }
            const titleSuffix = parsed.title ? `|${parsed.title}` : '';
            return activeMode === 'datetime'
                ? `[countdown:${parsed.dateStr} ${parsed.timeStr}${titleSuffix}]`
                : `[countdown:${parsed.dateStr}${titleSuffix}]`;
        }

        triggerBtn?.addEventListener('click', (e) => {
            e.stopPropagation();
            toggleCountdownPickerPopover();
        });
        closeBtn?.addEventListener('click', (e) => {
            e.stopPropagation();
            closeCountdownPickerPopover();
        });
        dateOnlyBtn?.addEventListener('click', () => setCountdownMode('date'));
        dateTimeBtn?.addEventListener('click', () => setCountdownMode('datetime'));

        insertBtn?.addEventListener('click', () => {
            const token = buildCountdownTokenFromPicker();
            if (!token) return;
            const input = document.getElementById('message-input');
            if (input) {
                const val = input.value || '';
                const start = typeof input.selectionStart === 'number' ? input.selectionStart : val.length;
                const end = typeof input.selectionEnd === 'number' ? input.selectionEnd : val.length;
                input.value = val.slice(0, start) + token + val.slice(end);
                const nextPos = start + token.length;
                try { input.setSelectionRange(nextPos, nextPos); } catch (_) {}
                if (typeof autoResizeMessageInput === 'function') autoResizeMessageInput();
                if (typeof updateInputButtons === 'function') updateInputButtons();
                if (typeof syncComposerTypingMode === 'function') syncComposerTypingMode('input');
                input.focus();
            }
            closeCountdownPickerPopover();
        });

        sendCountdownBtn?.addEventListener('click', async () => {
            const token = buildCountdownTokenFromPicker();
            if (!token) return;
            if (!currentChatId || !auth?.currentUser) {
                if (typeof showNotification === 'function') showNotification('Please select a chat first', 'info');
                return;
            }
            closeCountdownPickerPopover();
            await sendMessage(null, { overrideText: token });
        });

        document.addEventListener('click', (e) => {
            if (!popover || popover.style.display === 'none') return;
            if (e.target.closest('#countdown-picker-popover') || e.target.closest('#composer-countdown-btn') || e.target.closest('#countdown-option-btn')) {
                return;
            }
            closeCountdownPickerPopover();
        });

        initGlobalCountdownTicker();
    })();
    document.getElementById('o2-action-emoji')?.addEventListener('click', async (e) => {
        e.stopPropagation();
        const picker = document.getElementById('emoji-picker');
        if (!picker) return;
        activeReactionMessageId = null;
        if (picker.style.display === 'none' || !picker.style.display) {
            const pm = document.getElementById('plus-menu');
            if (pm) { pm.style.display = 'none'; pm.classList.add('hidden'); }
            if (typeof window.closeCountdownPickerPopover === 'function') window.closeCountdownPickerPopover();
            if (typeof window.openEmojiPickerPanel === 'function') {
                await window.openEmojiPickerPanel(picker);
            } else {
                await renderEmojiPicker();
                picker.style.display = 'flex';
            }
        } else {
            picker.style.display = 'none';
        }
    });
    document.getElementById('o2-action-poll')?.addEventListener('click', () => {
        const pollModal = document.getElementById('poll-modal');
        if (pollModal) {
            pollModal.style.display = 'flex';
            const pollQ = document.getElementById('poll-question');
            if (pollQ) pollQ.value = '';
            const pollOpts = document.getElementById('poll-options-container');
            if (pollOpts) {
                pollOpts.innerHTML = '<label>Options</label><input type="text" class="poll-option-input" placeholder="Option 1"><input type="text" class="poll-option-input" placeholder="Option 2">';
            }
        }
    });
    document.getElementById('o2-action-games')?.addEventListener('click', () => {
        const gamesModal = document.getElementById('games-library-modal');
        if (gamesModal) gamesModal.style.display = 'flex';
    });

    function syncBetaRedesignCard() {
        const toggleBtn = document.getElementById('toggle-ui-version-btn');
        if (!toggleBtn) return;
        let isClassic = false;
        try {
            isClassic = localStorage.getItem('orion_ui_mode') === 'classic';
        } catch (_) {}
        if (!document.body.classList.contains('orion-beta')) isClassic = true;
        toggleBtn.textContent = isClassic ? 'Back to Main Version' : 'Old Version';
        toggleBtn.setAttribute('aria-pressed', isClassic ? 'true' : 'false');
    }
    window.syncBetaRedesignCard = syncBetaRedesignCard;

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
            document.body.classList.toggle('members-open');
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
        if (chatId === 'channel_bug_reports') return 'Bug Reports';
        return chat?.title || chat?.name || 'Chat';
    }

    function buildCommandPaletteItems(query) {
        const q = (query || '').trim().toLowerCase();
        const items = [];

        const chatEntries = Array.from(allChatsStore.entries()).map(([chatId, chat]) => {
            const title = getChatDisplayTitleForPalette(chatId, chat);
            const isChannel = chat.isChannel === true || chat.type === 'channel' || chat.isSystem === true || isSystemChannelId(chatId);
            const isGroup = !isChannel && (chat.isGroup === true || !!chat.groupId);
            const kind = isChannel ? 'Channel' : (isGroup ? 'Group' : 'DM');
            const icon = isChannel
                ? window.getOrionSvg('megaphone', 15)
                : (isGroup ? window.getOrionSvg('hash', 15) : window.getOrionSvg('message', 15));
            return {
                section: 'Conversations',
                id: chatId,
                title,
                meta: chat.isUnread ? `${kind} • Unread` : kind,
                icon,
                searchText: `${title} ${kind} ${chat.groupTitle || ''}`.toLowerCase(),
                run: () => openChat(chatId, title)
            };
        }).sort((a, b) => a.title.localeCompare(b.title));

        chatEntries.forEach(item => {
            if (!q || item.searchText.includes(q)) items.push(item);
        });

        const actions = [];
        if (currentChatId && !isSystemChannelId(currentChatId)) {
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
        if (!document.body.classList.contains('orion-beta')) return;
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
            openBetaCommandPalette();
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

    document.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key && e.key.toLowerCase() === 'k') {
            if (!document.body.classList.contains('orion-beta')) return;
            e.preventDefault();
            const overlay = document.getElementById('beta-command-palette');
            if (overlay && overlay.style.display === 'flex') {
                closeBetaCommandPalette();
            } else {
                openBetaCommandPalette();
            }
        } else if (e.key === 'Escape') {
            const overlay = document.getElementById('beta-command-palette');
            if (overlay && overlay.style.display === 'flex') {
                e.preventDefault();
                closeBetaCommandPalette();
            }
        }
    });

    let bootMainUi = true;
    try {
        bootMainUi = localStorage.getItem('orion_ui_mode') !== 'classic';
    } catch (_) {}
    applyBetaRedesignState(bootMainUi);
})();
