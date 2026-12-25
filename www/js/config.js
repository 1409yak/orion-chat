/* OrionWeb/js/config.js — App Constants, Firebase Init, Shared State & Core Utilities */

import { initializeApp, getApps, getApp, deleteApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";

import { getAuth, initializeAuth, browserLocalPersistence, indexedDBLocalPersistence, setPersistence, updateCurrentUser, createUserWithEmailAndPassword, signInWithEmailAndPassword, onAuthStateChanged, signOut, reauthenticateWithCredential, EmailAuthProvider, updateEmail, verifyBeforeUpdateEmail, sendPasswordResetEmail } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

import { getMessaging, getToken, onMessage } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging.js";

import { getDatabase, ref, set, push, update, onValue, serverTimestamp, get, remove, off, onChildAdded, onChildChanged, onChildRemoved, query, orderByChild, equalTo, increment, onDisconnect, endAt, limitToLast, limitToFirst, endBefore, startAt, startAfter, orderByKey, runTransaction, goOnline } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";

export { initializeApp, getApps, getApp, deleteApp, getAuth, initializeAuth, browserLocalPersistence, indexedDBLocalPersistence, setPersistence, updateCurrentUser, createUserWithEmailAndPassword, signInWithEmailAndPassword, onAuthStateChanged, signOut, reauthenticateWithCredential, EmailAuthProvider, updateEmail, verifyBeforeUpdateEmail, sendPasswordResetEmail, getMessaging, getToken, onMessage, getDatabase, ref, set, push, update, onValue, serverTimestamp, get, remove, off, onChildAdded, onChildChanged, onChildRemoved, query, orderByChild, equalTo, increment, onDisconnect, endAt, limitToLast, limitToFirst, endBefore, startAt, startAfter, orderByKey, runTransaction, goOnline };


export const orionState = {
  currentChatId: null,
  currentChatOpenToken: 0,
  unreadBelowCount: 0,
  isAtBottom: true,
  initialPinActive: false,
  stickToBottom: true,
  userPinnedToBottom: true,
  currentChatData: null,
  currentChatCreatorId: null,
  selectedGroupMembers: [],
  html5QrCode: null,
  activeChatMetaOff: null,
  activeTypingOff: null,
  activeMembersOff: null,
  activeMessagesOff: null,
  activeChatPartnerOff: null,
  activeGroupMuteOff: null,
  activeGamesListOff: null,
  currentEditingMessage: null,
  currentReplyMessage: null,
  activeReactionMessageId: null,
  currentChatMemberData: null,
  globalUnreadMap: {},
  userStickers: new Map(),
  allowedStickers: new Map(),
  currentStickerPickerMessageId: null,
  currentStickerPickerPackId: null,
  currentStickerPickerUrl: null,
  currentStickerRequest: null,
  activePickerTab: 'emojis',
  mediaPickerMode: 'composer',
  mediaPickerOnSelect: null,
  currentPackPreviewId: null,
  currentMuteTarget: null,
  currentMuteTargetName: null,
  activePremiumTab: 'account',
  typingTimeout: null,
  isCurrentUserPremium: false,
  currentMyBadge: null,
  activeGameId: null,
  activeGameChatId: null,
  activeLobbyPlayerRef: null,
  gameStartedLocally: false,
  lobbyGameUnsub: null,
  isMentionMode: false,
  mentionStartIndex: -1,
  mentionSelectedIndex: 0,
  mentionActiveIndex: 0,
  mentionQuery: '',
  mentionMatches: [],
  selectedMentions: [],
  isJumpingToPinned: false,
  pinnedJumpSettleTimer: null,
  activePinnedList: [],
  currentPinnedCycleIndex: -1,
  activePinnedSignature: '',
  activePinnedBannerFetchToken: 0,
  pinnedJumpHighlightTimer: null,
  activeOtaManifest: null,
  isDownloadingUpdate: false,
  isInstallingFromChannel: false,
  swRegistration: null,
  composerToolsManuallyExpanded: false,
  stagedAttachments: [],
  isCurrentlyTyping: false,
  lastTypingWriteAt: 0,
  allAdminUsers: [],
  activeAdminRequestsOff: null,
  systemMuteUnsub: null,
  activeCustomizationSubTab: 'appearance',
  chatNotificationPrefs: new Map(),
  isBetaTester: false
};
export const Orion = (typeof window !== 'undefined' ? (window.Orion = window.Orion || {}) : {});
Orion.state = orionState;
Orion.fn = Orion.fn || {};


// Late-bound cross-module callbacks registered on Orion.fn
const handleUrlJoin = (...args) => Orion.fn.handleUrlJoin?.(...args);
const dismissKeyboard = (...args) => Orion.fn.dismissKeyboard?.(...args);
const detachAdminRequestsListener = (...args) => Orion.fn.detachAdminRequestsListener?.(...args);

export const firebaseConfig = {
    apiKey: "AIzaSyB6cY9r8eyDmqvWeUKIUpUxIGY5R_4Mqn8",
    authDomain: "orion-291b5.firebaseapp.com",
    databaseURL: "https://orion-291b5-default-rtdb.europe-west1.firebasedatabase.app",
    projectId: "orion-291b5",
    storageBucket: "orion-291b5.firebasestorage.app",
    messagingSenderId: "39660435419",
    appId: "1:39660435419:web:6541a6c95aa7ab7ad319fe"
};

export const app = initializeApp(firebaseConfig);

export const auth = getAuth(app);

export const db = getDatabase(app);

export const messaging = getMessaging(app);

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

try {
    const initialInvite = window.extractOrionInviteCode(window.location.href);
    if (initialInvite) {
        sessionStorage.setItem('orion_pending_invite', initialInvite);
    }
} catch (_) {}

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

try {
    window.Capacitor?.Plugins?.App?.addListener?.('appUrlOpen', (event) => {
        const rawUrl = String(event?.url || '').trim();
        if (!rawUrl) return;
        const inviteCode = window.extractOrionInviteCode(rawUrl);
        if (inviteCode) {
            try { sessionStorage.setItem('orion_pending_invite', inviteCode); } catch (_) {}
            if (typeof window.joinGroupByInvite === 'function' && auth?.currentUser) {
                window.joinGroupByInvite(inviteCode, false);
            }
            return;
        }
        // Delegate custom deep links to centralized window.Orion.handleDeepLink router
        if (/^orion:\/\//i.test(rawUrl) && typeof window.Orion?.handleDeepLink === 'function') {
            window.Orion.handleDeepLink(rawUrl);
        }
    });
} catch (_) {}

window.serverTimeOffset = 0;

onValue(ref(db, '.info/serverTimeOffset'), (snap) => {
    window.serverTimeOffset = snap.val() || 0;
});

window.getServerTime = function() {
    return Date.now() + window.serverTimeOffset;
};

window.formatMoney = function(amount) {
    return Number(amount || 0).toLocaleString('en-US');
};

export const formatMoney = window.formatMoney;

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
    if (orionState.typingTimeout) {
        clearTimeout(orionState.typingTimeout);
        orionState.typingTimeout = null;
    }
    if (window._slowmodeTimer) {
        clearInterval(window._slowmodeTimer);
        window._slowmodeTimer = null;
    }
    if (window._watchedPolls) window._watchedPolls.clear();
};

if (orionState.currentChatId === undefined) orionState.currentChatId = null;

if (orionState.currentChatOpenToken === undefined) orionState.currentChatOpenToken = 0;

window._chatSwitchToken = 0;

if (orionState.unreadBelowCount === undefined) orionState.unreadBelowCount = 0;

if (orionState.isAtBottom === undefined) orionState.isAtBottom = true;

if (orionState.initialPinActive === undefined) orionState.initialPinActive = false;

if (orionState.stickToBottom === undefined) orionState.stickToBottom = true;

if (orionState.userPinnedToBottom === undefined) orionState.userPinnedToBottom = true;

window.setOrionIsAtBottom = function(value) {
    const atBottom = Boolean(value);
    orionState.isAtBottom = atBottom;
    orionState.stickToBottom = atBottom;
    orionState.userPinnedToBottom = atBottom;
    return atBottom;
};

window.isOrionAtBottom = function() {
    if (typeof orionState.isAtBottom === 'boolean') return orionState.isAtBottom;
    return Boolean(orionState.userPinnedToBottom);
};

window.isOrionInitialPinActive = function() {
    return Boolean(orionState.initialPinActive);
};

window.disarmOrionInitialPin = function() {
    orionState.initialPinActive = false;
    if (typeof window._activeInitialPinDisarmFn === 'function') {
        const fn = window._activeInitialPinDisarmFn;
        window._activeInitialPinDisarmFn = null;
        try { fn(); } catch (_) {}
    }
};

window.setOrionStickToBottom = window.setOrionIsAtBottom;

window.isOrionStickToBottom = window.isOrionAtBottom;

export const stickerMetadataCache = new Map();

window.stickersCache = stickerMetadataCache;

window.stickerPacksCache = new Map();

window.myStickerPackIds = new Set();

window._skeletonTimer = null;

export const MAX_CACHED_CHATS = 20;

export const CHAT_PAGE_SIZE = 60;

window.chatMessageCache = new Map();

window.globalAdminUids = new Set();

const BASIC_UPLOAD_LIMIT_MB = 25;

const PREMIUM_UPLOAD_LIMIT_MB = 100;

const ADMIN_UPLOAD_LIMIT_MB = 200;

const BASIC_UPLOAD_LIMIT_BYTES = BASIC_UPLOAD_LIMIT_MB * 1024 * 1024;

const PREMIUM_UPLOAD_LIMIT_BYTES = PREMIUM_UPLOAD_LIMIT_MB * 1024 * 1024;

const ADMIN_UPLOAD_LIMIT_BYTES = ADMIN_UPLOAD_LIMIT_MB * 1024 * 1024;

export const RESUMABLE_UPLOAD_THRESHOLD_BYTES = 2 * 1024 * 1024;

export const RESUMABLE_FALLBACK_MAX_BYTES = 20 * 1024 * 1024;

export const RESUMABLE_UPLOAD_CHUNK_BYTES = 8 * 1024 * 1024;

window.getUserUploadTier = function(userProfile = window.currentUserData) {
    if (window.isGlobalAdmin(userProfile)) return 'Admin';
    const profile = userProfile || window.currentUserData;
    const hasPremiumFlag = Boolean(
        (profile && (
            profile.type === 'Premium' ||
            profile.isPremium === true ||
            String(profile.isPremium).toLowerCase() === 'true'
        )) ||
        (!userProfile && typeof orionState.isCurrentUserPremium !== 'undefined' && orionState.isCurrentUserPremium)
    );
    return hasPremiumFlag ? 'Premium' : 'Basic';
};

window.getUserMaxUploadMB = function(userProfile = window.currentUserData) {
    const tier = window.getUserUploadTier(userProfile);
    if (tier === 'Admin') return ADMIN_UPLOAD_LIMIT_MB;
    if (tier === 'Premium') return PREMIUM_UPLOAD_LIMIT_MB;
    return BASIC_UPLOAD_LIMIT_MB;
};

window.getUserMaxUploadBytes = function(userProfile = window.currentUserData) {
    return window.getUserMaxUploadMB(userProfile) * 1024 * 1024;
};

window.getUploadLimitErrorMessage = function(userProfile = window.currentUserData, prefix = 'File') {
    const tier = window.getUserUploadTier(userProfile);
    const maxMB = window.getUserMaxUploadMB(userProfile);
    if (tier === 'Admin') {
        return `${prefix} exceeds the ${maxMB} MB Admin upload limit.`;
    }
    if (tier === 'Premium') {
        return `${prefix} exceeds your ${maxMB} MB Premium upload limit.`;
    }
    return `${prefix} is too large. Your Basic limit is ${maxMB} MB (Premium: ${PREMIUM_UPLOAD_LIMIT_MB} MB).`;
};

window.getUploadMaxSizeBytes = window.getUserMaxUploadBytes;

window.getUploadMaxSizeMB = window.getUserMaxUploadMB;

window.syncFileUploadAcceptAttribute = function() {
    const fileInput = document.getElementById('file-upload-input');
    if (!fileInput) return;
    if (window.isGlobalAdmin()) {
        fileInput.removeAttribute('accept');
    } else {
        fileInput.setAttribute('accept', 'image/*,video/*');
    }
};

if (orionState.currentChatData === undefined) orionState.currentChatData = null;

if (orionState.currentChatCreatorId === undefined) orionState.currentChatCreatorId = null;

if (orionState.selectedGroupMembers === undefined) orionState.selectedGroupMembers = [];

if (orionState.html5QrCode === undefined) orionState.html5QrCode = null;

if (orionState.activeChatMetaOff === undefined) orionState.activeChatMetaOff = null;

if (orionState.activeTypingOff === undefined) orionState.activeTypingOff = null;

if (orionState.activeMembersOff === undefined) orionState.activeMembersOff = null;

if (orionState.activeMessagesOff === undefined) orionState.activeMessagesOff = null;

if (orionState.activeChatPartnerOff === undefined) orionState.activeChatPartnerOff = null;

if (orionState.activeGroupMuteOff === undefined) orionState.activeGroupMuteOff = null;

if (orionState.activeGamesListOff === undefined) orionState.activeGamesListOff = null;

export const activeLobbyCardUnsubs = new Map();

if (orionState.currentEditingMessage === undefined) orionState.currentEditingMessage = null;

export let viewedMessagesInSession = new Set();

if (orionState.currentReplyMessage === undefined) orionState.currentReplyMessage = null;

if (orionState.activeReactionMessageId === undefined) orionState.activeReactionMessageId = null;

export let currentChatMemberNames = new Map();

export let currentChatMemberPics = new Map();

export let currentChatMemberBadges = new Map();

export let groupProfilePics = new Map();

if (orionState.currentChatMemberData === undefined) orionState.currentChatMemberData = null;

export const activeChatDataListeners = new Map();

export const activeUnreadListeners = new Map();

export const activeMentionListeners = new Map();

export const activeFriendsListListeners = new Map();

export const activeGroupChannelWatchers = new Map();

const ORION_BASE_TITLE = 'Orion Chat';

export const allChatsStore = new Map();
if (typeof window !== 'undefined') window.allChatsStore = allChatsStore;

if (orionState.globalUnreadMap === undefined) orionState.globalUnreadMap = {};

export const localPendingUnreadChatIds = new Set();

export const pendingViewedMessagesByChat = new Map();

export const chatLinkUiUpdaters = new Map();

window.unreadChatIds = new Set();

window.isActivelyReadingChat = function(chatId) {
    if (!chatId || typeof orionState.currentChatId === 'undefined' || chatId !== orionState.currentChatId) return false;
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
    if (orionState.globalUnreadMap) {
        for (const key of Object.keys(orionState.globalUnreadMap)) {
            if (orionState.globalUnreadMap[key]) return true;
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
    orionState.globalUnreadMap[chatId] = true;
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
    if (orionState.globalUnreadMap && orionState.globalUnreadMap[chatId]) {
        delete orionState.globalUnreadMap[chatId];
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
    if (typeof orionState.currentChatId === 'undefined' || !orionState.currentChatId) {
        window.updateBrowserTabTitle();
        return;
    }
    if (window.isActivelyReadingChat(orionState.currentChatId)) {
        const hasPendingViewed = Boolean(pendingViewedMessagesByChat.get(orionState.currentChatId)?.size);
        const stored = allChatsStore.get(orionState.currentChatId);
        const isMarkedUnread = Boolean(
            window.unreadChatIds.has(orionState.currentChatId) ||
            localPendingUnreadChatIds.has(orionState.currentChatId) ||
            orionState.globalUnreadMap?.[orionState.currentChatId] ||
            stored?.isUnread ||
            Number(stored?.mentionCount || 0) > 0
        );
        if (isMarkedUnread || hasPendingViewed) {
            window.markChatAsRead(orionState.currentChatId);
            return;
        }
    }
    window.updateBrowserTabTitle();
};

export function updateCategoryBadges(allChats) {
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
    let otherUnreadCount = 0;

    const myUid = (typeof auth !== 'undefined' && auth?.currentUser?.uid) || null;
    const activeChatId = (typeof orionState !== 'undefined' && orionState.currentChatId) || null;
    const isMobileChatOpen = (typeof window !== 'undefined' && window.innerWidth <= 768 && typeof document !== 'undefined' && document.body?.classList?.contains('chat-open'));

    for (const chat of chatsArray) {
        if (!chat) continue;
        const chatId = chat.id || chat.chatId || chat.key;
        if (!chatId || isSavedMessagesChatId(chatId)) continue;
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
        } else if ((orionState.globalUnreadMap && orionState.globalUnreadMap[chatId]) || localPendingUnreadChatIds.has(chatId) || window.unreadChatIds.has(chatId)) {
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
        if (!(isMobileChatOpen && activeChatId && chatId === activeChatId)) {
            otherUnreadCount++;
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
    const totalUnread = unreadDMs + unreadGroups + unreadChannels;
    const hamburgerDot = document.getElementById('hamburger-unread-dot');
    const hamburgerBtn = document.getElementById('hamburger-btn');
    if (hamburgerDot) {
        hamburgerDot.classList.toggle('is-visible', otherUnreadCount > 0);
    }
    if (hamburgerBtn) {
        hamburgerBtn.setAttribute('aria-label', otherUnreadCount > 0 ? 'Open sidebar menu (unread messages)' : 'Open sidebar menu');
    }
    const railChatsDot = document.getElementById('o2-rail-chats-dot');
    if (railChatsDot) {
        railChatsDot.classList.toggle('is-visible', totalUnread > 0);
    }
    if (window.Orion?.native?.badge?.set) {
        window.Orion.native.badge.set(totalUnread).catch?.(() => {});
    }
    if (typeof window.updateBrowserTabTitle === 'function') {
        window.updateBrowserTabTitle();
    }
}

window.updateCategoryBadges = updateCategoryBadges;

window.updateBrowserTabTitle();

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

if (orionState.userStickers === undefined) orionState.userStickers = new Map();

if (orionState.allowedStickers === undefined) orionState.allowedStickers = new Map();

if (orionState.currentStickerPickerMessageId === undefined) orionState.currentStickerPickerMessageId = null;

if (orionState.currentStickerPickerPackId === undefined) orionState.currentStickerPickerPackId = null;

if (orionState.currentStickerPickerUrl === undefined) orionState.currentStickerPickerUrl = null;

if (orionState.currentStickerRequest === undefined) orionState.currentStickerRequest = null;

if (orionState.activePickerTab === undefined) orionState.activePickerTab = 'emojis';

if (orionState.currentPackPreviewId === undefined) orionState.currentPackPreviewId = null;

export const MAX_STICKERS_PER_PACK = 50;

const STICKER_UPLOAD_LIMIT = MAX_STICKERS_PER_PACK;

const STICKERS_PER_PACK_LIMIT = MAX_STICKERS_PER_PACK;

if (orionState.currentMuteTarget === undefined) orionState.currentMuteTarget = null;

if (orionState.currentMuteTargetName === undefined) orionState.currentMuteTargetName = null;

export const activeMemberStatusOffs = new Map();

if (orionState.activePremiumTab === undefined) orionState.activePremiumTab = 'themes';

if (orionState.typingTimeout === undefined) orionState.typingTimeout = null;

if (orionState.isCurrentUserPremium === undefined) orionState.isCurrentUserPremium = false;

if (orionState.currentMyBadge === undefined) orionState.currentMyBadge = null;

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
        hourglass: '<path d="M5 22h14"></path><path d="M5 2h14"></path><path d="M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22"></path><path d="M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2"></path>',
        bell: '<path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path><path d="M13.73 21a2 2 0 0 1-3.46 0"></path>',
        bellOff: '<path d="M13.73 21a2 2 0 0 1-3.46 0"></path><path d="M18.63 13A17.89 17.89 0 0 1 18 8"></path><path d="M6.26 6.26A5.86 5.86 0 0 0 6 8c0 7-3 9-3 9h14"></path><path d="M18 8a6 6 0 0 0-9.33-5"></path><line x1="2" y1="2" x2="22" y2="22"></line>',
        eyeOff: '<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path><line x1="1" y1="1" x2="23" y2="23"></line>',
        headphones: '<path d="M3 18v-6a9 9 0 0 1 18 0v6"></path><path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z"></path>',
        headphonesOff: '<path d="M3 18v-6a9 9 0 0 1 18 0v6"></path><path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z"></path><line x1="2" y1="2" x2="22" y2="22"></line>',
        mic: '<path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"></path><path d="M19 10v2a7 7 0 0 1-14 0v-2"></path><line x1="12" y1="19" x2="12" y2="23"></line><line x1="8" y1="23" x2="16" y2="23"></line>',
        micOff: '<line x1="1" y1="1" x2="23" y2="23"></line><path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6"></path><path d="M17 16.95A7 7 0 0 1 5 12v-2m14 0v2a7 7 0 0 1-.11 1.23"></path><line x1="12" y1="19" x2="12" y2="23"></line><line x1="8" y1="23" x2="16" y2="23"></line>',
        phoneOff: '<path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7 2 2 0 0 1 1.72 2v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.42 19.42 0 0 1-3.33-2.67m-2.67-3.34a19.79 19.79 0 0 1-3.07-8.63A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91"></path><line x1="23" y1="1" x2="1" y2="23"></line>',
        phoneCall: '<path d="M15.05 5A5 5 0 0 1 19 8.95M15.05 1A9 9 0 0 1 23 8.94m-1 7.98v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"></path>',
        chevronDown: '<polyline points="6 9 12 15 18 9"></polyline>',
        edit: '<path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>',
        switchAccounts: '<polyline points="17 1 21 5 17 9"></polyline><path d="M3 11V9a4 4 0 0 1 4-4h14"></path><polyline points="7 23 3 19 7 15"></polyline><path d="M21 13v2a4 4 0 0 1-4 4H3"></path>'
    };
    const inner = p[name] || p.sparkles;
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
};

export const userNameplateCache = new Map();

export const pendingNameplateFetches = new Set();

export const recentUserMessages = new Map();

export const SPAM_MESSAGE_HISTORY_LENGTH = 5;

export const SPAM_IDENTICAL_MESSAGE_TIME_WINDOW_MS = 5000;

export const SPAM_MUTE_DURATION_MINUTES = 30;

export const SPAM_THRESHOLD = 3;

if (orionState.isMentionMode === undefined) orionState.isMentionMode = false;

if (orionState.mentionStartIndex === undefined) orionState.mentionStartIndex = -1;

if (orionState.mentionSelectedIndex === undefined) orionState.mentionSelectedIndex = 0;

if (orionState.mentionActiveIndex === undefined) orionState.mentionActiveIndex = 0;

if (orionState.mentionQuery === undefined) orionState.mentionQuery = '';

if (!Array.isArray(orionState.mentionMatches)) orionState.mentionMatches = [];

if (!Array.isArray(orionState.selectedMentions)) orionState.selectedMentions = [];

// ============================================================================
// Unified Multi-Word @Mention Engine (Longest-Match-First, Zero Single-Word Fallback)
// ============================================================================
export function escapeRegexChars(str) {
    return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getCurrentUserMentionIdentifiers() {
    const ids = new Set();
    const addId = (val) => {
        const clean = String(val || '').trim().replace(/^@+/, '').toLowerCase();
        if (clean) ids.add(clean);
    };
    if (typeof document !== 'undefined') {
        addId(document.getElementById('current-user-name')?.innerText);
    }
    if (typeof window !== 'undefined') {
        addId(window.currentUsername);
        addId(window.currentUserData?.displayName);
        addId(window.currentUserData?.username);
        addId(window.currentUserData?.name);
    }
    if (typeof auth !== 'undefined' && auth?.currentUser) {
        addId(auth.currentUser.displayName);
        if (auth.currentUser.email) {
            addId(String(auth.currentUser.email).split('@')[0]);
        }
    }
    return ids;
}

export function getMentionCandidates(knownUsers = null, messageMentions = null) {
    const byLower = new Map();
    const addCandidate = (rawName, uid = '', isSpecial = false) => {
        const cleanName = String(rawName || '').trim().replace(/^@+/, '');
        if (!cleanName) return;
        const lower = cleanName.toLowerCase();
        const uidStr = uid ? String(uid) : '';
        const existing = byLower.get(lower);
        if (existing) {
            if (!existing.uid && uidStr) existing.uid = uidStr;
            if (isSpecial) existing.isSpecial = true;
            return;
        }
        byLower.set(lower, {
            name: cleanName,
            lower,
            uid: uidStr,
            escapedHtml: escapeHTML(cleanName),
            isSpecial: Boolean(isSpecial)
        });
    };

    const ingestCollection = (col) => {
        if (!col) return;
        if (Array.isArray(col)) {
            col.forEach((item) => {
                if (!item) return;
                if (typeof item === 'string') {
                    addCandidate(item, '');
                } else if (typeof item === 'object') {
                    const u = item.uid || item.id || item.userId || '';
                    if (item.name) addCandidate(item.name, u);
                    if (item.displayName) addCandidate(item.displayName, u);
                    if (item.username) addCandidate(item.username, u);
                }
            });
        } else if (col instanceof Map) {
            col.forEach((val, key) => {
                if (typeof val === 'string') {
                    addCandidate(val, key);
                } else if (val && typeof val === 'object') {
                    const u = val.uid || key || '';
                    if (val.name) addCandidate(val.name, u);
                    if (val.displayName) addCandidate(val.displayName, u);
                    if (val.username) addCandidate(val.username, u);
                }
            });
        } else if (typeof col === 'object') {
            Object.entries(col).forEach(([key, val]) => {
                if (typeof val === 'string') {
                    addCandidate(val, key);
                } else if (val && typeof val === 'object') {
                    const u = val.uid || key || '';
                    if (val.name) addCandidate(val.name, u);
                    if (val.displayName) addCandidate(val.displayName, u);
                    if (val.username) addCandidate(val.username, u);
                }
            });
        }
    };

    // 1. Saved structured mentions from the message payload (highest priority)
    ingestCollection(messageMentions);

    // 2. Explicitly passed knownUsers
    ingestCollection(knownUsers);

    // 3. Active chat members (group or DM)
    ingestCollection(currentChatMemberNames);

    // 4. DM partner / currentChatData participant names
    if (orionState.currentChatData && typeof orionState.currentChatData === 'object') {
        const cd = orionState.currentChatData;
        if (cd.participantNames) ingestCollection(cd.participantNames);
        if (cd.memberNames) ingestCollection(cd.memberNames);
        if (cd.partnerName && cd.partnerId) addCandidate(cd.partnerName, cd.partnerId);
    }

    // 5. Current user
    const myUid = (typeof auth !== 'undefined' && auth?.currentUser?.uid) ? String(auth.currentUser.uid) : '';
    if (myUid) {
        if (typeof document !== 'undefined') {
            const curElName = document.getElementById('current-user-name')?.innerText;
            if (curElName) addCandidate(curElName, myUid);
        }
        if (typeof window !== 'undefined') {
            if (window.currentUsername) addCandidate(window.currentUsername, myUid);
            if (window.currentUserData?.displayName) addCandidate(window.currentUserData.displayName, myUid);
            if (window.currentUserData?.username) addCandidate(window.currentUserData.username, myUid);
            if (window.currentUserData?.name) addCandidate(window.currentUserData.name, myUid);
        }
        if (typeof auth !== 'undefined' && auth?.currentUser?.displayName) {
            addCandidate(auth.currentUser.displayName, myUid);
        }
    }

    // 6. Global user caches
    if (typeof window !== 'undefined') {
        if (window.usersCache) ingestCollection(window.usersCache);
        if (window.orionUserProfileCache) ingestCollection(window.orionUserProfileCache);
    }
    if (Array.isArray(orionState.allAdminUsers)) {
        ingestCollection(orionState.allAdminUsers);
    }

    // 7. Special broadcast mentions
    addCandidate('everyone', '', true);
    addCandidate('here', '', true);

    return Array.from(byLower.values()).sort((a, b) => b.name.length - a.name.length);
}

function buildMentionRegex(candidates, useEscapedHtml = false) {
    if (!Array.isArray(candidates) || candidates.length === 0) return null;
    const ordered = candidates.slice().sort((a, b) => {
        const lenA = useEscapedHtml ? (a.escapedHtml || escapeHTML(a.name)).length : a.name.length;
        const lenB = useEscapedHtml ? (b.escapedHtml || escapeHTML(b.name)).length : b.name.length;
        return lenB - lenA;
    });
    const escapedNames = [];
    const seen = new Set();
    for (const c of ordered) {
        const token = useEscapedHtml ? (c.escapedHtml || escapeHTML(c.name)) : c.name;
        if (!token) continue;
        const key = token.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        escapedNames.push(escapeRegexChars(token));
    }
    if (escapedNames.length === 0) return null;
    const prefix = useEscapedHtml
        ? '(^|[\\s(\\[{"\'\\u2018\\u201C]|&quot;|&#39;|&gt;)'
        : '(^|[\\s(\\[{"\'\\u2018\\u201C])';
    const suffix = useEscapedHtml
        ? '(?=$|[\\s.,!?;:)\\]}"\'\\u2019\\u201D<]|&quot;|&#39;|&lt;)'
        : '(?=$|[\\s.,!?;:)\\]}"\'\\u2019\\u201D<])';
    return new RegExp(`${prefix}@(${escapedNames.join('|')})${suffix}`, 'gi');
}

function createMentionPillSpan(displayHtml, rawKey, uid, isSelf) {
    const cls = isSelf ? 'orion-mention mention-pill orion-mention--self' : 'orion-mention mention-pill';
    const uidAttr = uid ? ` data-uid="${escapeHTML(uid)}"` : '';
    return `<span class="${cls}" data-mention="${escapeHTML(rawKey)}"${uidAttr}>@${displayHtml}</span>`;
}

export function formatMentionsInHtml(htmlContent, knownUsers = null, messageMentions = null) {
    if (!htmlContent || !String(htmlContent).includes('@')) return htmlContent;
    const candidates = getMentionCandidates(knownUsers, messageMentions);
    const rx = buildMentionRegex(candidates, true);
    if (!rx) return htmlContent;

    const candidateByEscLower = new Map();
    candidates.forEach((c) => {
        const k = (c.escapedHtml || escapeHTML(c.name)).toLowerCase();
        if (!candidateByEscLower.has(k)) candidateByEscLower.set(k, c);
    });
    const selfIds = getCurrentUserMentionIdentifiers();
    const myUid = (typeof auth !== 'undefined' && auth?.currentUser?.uid) ? String(auth.currentUser.uid) : '';

    const segments = String(htmlContent).split(/(<[^>]+>)/g);
    let insideSkipTag = 0;

    for (let i = 0; i < segments.length; i++) {
        const seg = segments[i];
        if (!seg) continue;
        if (seg.startsWith('<') && seg.endsWith('>')) {
            if (/^<(a|code|pre)\b/i.test(seg)) insideSkipTag++;
            else if (/^<\/(a|code|pre)>/i.test(seg) && insideSkipTag > 0) insideSkipTag--;
            continue;
        }
        if (insideSkipTag > 0 || !seg.includes('@')) continue;

        rx.lastIndex = 0;
        segments[i] = seg.replace(rx, (full, prefix, matchedEsc) => {
            const entry = candidateByEscLower.get(String(matchedEsc).toLowerCase());
            const rawName = entry ? entry.name : matchedEsc;
            const uid = entry ? (entry.uid || '') : '';
            const lower = rawName.toLowerCase();
            const isSelf = lower === 'everyone'
                || selfIds.has(lower)
                || Boolean(uid && myUid && uid === myUid);
            return `${prefix}${createMentionPillSpan(matchedEsc, rawName, uid, isSelf)}`;
        });
    }

    return segments.join('');
}

export function parseMentions(text, knownUsers = null, messageMentions = null) {
    const raw = String(text || '');
    if (!raw) return { html: '', mentions: [], hasEveryone: false, hasHere: false };
    const candidates = getMentionCandidates(knownUsers, messageMentions);
    const rx = buildMentionRegex(candidates, false);
    if (!rx) return { html: escapeHTML(raw), mentions: [], hasEveryone: false, hasHere: false };

    const candidateByLower = new Map();
    candidates.forEach((c) => {
        if (!candidateByLower.has(c.lower)) candidateByLower.set(c.lower, c);
    });
    const selfIds = getCurrentUserMentionIdentifiers();
    const myUid = (typeof auth !== 'undefined' && auth?.currentUser?.uid) ? String(auth.currentUser.uid) : '';

    const foundMentions = [];
    const seenMentionKeys = new Set();
    let hasEveryone = false;
    let hasHere = false;

    let out = '';
    let lastIndex = 0;
    rx.lastIndex = 0;
    let match;
    while ((match = rx.exec(raw)) !== null) {
        const prefix = match[1] || '';
        const matchedName = match[2] || '';
        const matchStart = match.index + prefix.length;
        if (matchStart > lastIndex) {
            out += escapeHTML(raw.slice(lastIndex, matchStart));
        }
        const entry = candidateByLower.get(matchedName.toLowerCase());
        const canonicalName = entry ? entry.name : matchedName;
        const uid = entry ? (entry.uid || '') : '';
        const lower = canonicalName.toLowerCase();
        if (lower === 'everyone') hasEveryone = true;
        else if (lower === 'here') hasHere = true;
        else if (uid) {
            const mKey = `${uid}`;
            if (!seenMentionKeys.has(mKey)) {
                seenMentionKeys.add(mKey);
                foundMentions.push({ uid, name: canonicalName });
            }
        }
        const isSelf = lower === 'everyone'
            || selfIds.has(lower)
            || Boolean(uid && myUid && uid === myUid);
        out += createMentionPillSpan(escapeHTML(matchedName), canonicalName, uid, isSelf);
        lastIndex = matchStart + 1 + matchedName.length;
    }
    if (lastIndex < raw.length) {
        out += escapeHTML(raw.slice(lastIndex));
    }

    return { html: out, mentions: foundMentions, hasEveryone, hasHere };
}

export function resolveMessageMentions(text, knownUsers = null, selectedMentions = null) {
    const raw = String(text || '');
    if (!raw || !raw.includes('@')) return [];
    const combinedUsers = [];
    if (Array.isArray(selectedMentions)) {
        selectedMentions.forEach((m) => {
            if (m && m.uid && m.name) combinedUsers.push({ uid: String(m.uid), name: String(m.name) });
        });
    }
    if (knownUsers) {
        if (knownUsers instanceof Map) {
            knownUsers.forEach((v, k) => {
                if (typeof v === 'string') combinedUsers.push({ uid: String(k), name: v });
                else if (v && typeof v === 'object') combinedUsers.push({ uid: String(v.uid || k), name: v.name || v.displayName || v.username || '' });
            });
        } else if (Array.isArray(knownUsers)) {
            knownUsers.forEach((v) => {
                if (v && typeof v === 'object' && v.uid && (v.name || v.displayName || v.username)) {
                    combinedUsers.push({ uid: String(v.uid), name: String(v.name || v.displayName || v.username) });
                }
            });
        } else if (typeof knownUsers === 'object') {
            Object.entries(knownUsers).forEach(([k, v]) => {
                if (typeof v === 'string') combinedUsers.push({ uid: String(k), name: v });
                else if (v && typeof v === 'object') combinedUsers.push({ uid: String(v.uid || k), name: v.name || v.displayName || v.username || '' });
            });
        }
    }
    const parsed = parseMentions(raw, combinedUsers, selectedMentions);
    return parsed.mentions.map((m) => ({ uid: String(m.uid), name: String(m.name) })).filter((m) => m.uid && m.name);
}

export function isUserMentionedInMessage(msgOrText, targetUid = '', knownUsers = null, targetNames = null) {
    const isObj = msgOrText && typeof msgOrText === 'object';
    const text = String(isObj ? (msgOrText.text || '') : (msgOrText || ''));
    const msgMentions = isObj && Array.isArray(msgOrText.mentions) ? msgOrText.mentions : null;
    const uidStr = targetUid ? String(targetUid) : '';
    const myUid = (typeof auth !== 'undefined' && auth?.currentUser?.uid) ? String(auth.currentUser.uid) : '';
    const isCheckingSelf = Boolean(uidStr && myUid && uidStr === myUid);

    // 1. Check structured mentions UID array first (bulletproof across renames/spaces)
    if (uidStr && msgMentions && msgMentions.some((m) => m && String(m.uid || '') === uidStr)) {
        return true;
    }
    if (!text || !text.includes('@')) return false;

    // 2. Check @everyone / @here with clean boundary
    if (/(?:^|[\s(\[{"'\u2018\u201C])@(?:everyone|here)(?=$|[\s.,!?;:)\]}"'\u2019\u201D<])/i.test(text)) {
        return true;
    }

    // 3. Unified longest-first matcher
    const extraUsers = [];
    const targetLowerNames = new Set();
    if (Array.isArray(targetNames)) {
        targetNames.forEach((n) => {
            const c = String(n || '').trim().replace(/^@+/, '');
            if (c) {
                targetLowerNames.add(c.toLowerCase());
                extraUsers.push({ uid: uidStr, name: c });
            }
        });
    } else if (typeof targetNames === 'string' && targetNames.trim()) {
        const c = targetNames.trim().replace(/^@+/, '');
        targetLowerNames.add(c.toLowerCase());
        extraUsers.push({ uid: uidStr, name: c });
    } else if (isCheckingSelf) {
        getCurrentUserMentionIdentifiers().forEach((n) => {
            targetLowerNames.add(n);
            extraUsers.push({ uid: uidStr, name: n });
        });
    }

    if (knownUsers) {
        if (knownUsers instanceof Map) {
            knownUsers.forEach((v, k) => {
                const nameStr = typeof v === 'string' ? v : (v?.name || v?.displayName || v?.username || '');
                if (nameStr) extraUsers.push({ uid: String(k), name: nameStr });
            });
        } else if (Array.isArray(knownUsers)) {
            knownUsers.forEach((v) => {
                if (v && typeof v === 'object') {
                    const nameStr = v.name || v.displayName || v.username || '';
                    if (nameStr) extraUsers.push({ uid: String(v.uid || ''), name: nameStr });
                }
            });
        }
    }

    const parsed = parseMentions(text, extraUsers, msgMentions);
    if (parsed.hasEveryone || parsed.hasHere) return true;
    if (uidStr && parsed.mentions.some((m) => String(m.uid) === uidStr)) return true;
    if (targetLowerNames.size > 0) {
        // Double-check against full longest-first match spans (in case targetUid wasn't mapped yet)
        const candidates = getMentionCandidates(extraUsers, msgMentions);
        const rx = buildMentionRegex(candidates, false);
        if (rx) {
            let match;
            while ((match = rx.exec(text)) !== null) {
                const matchedLower = String(match[2] || '').toLowerCase();
                if (targetLowerNames.has(matchedLower)) return true;
            }
        }
    }
    return false;
}

Orion.escapeRegexChars = escapeRegexChars;
Orion.getMentionCandidates = getMentionCandidates;
Orion.parseMentions = parseMentions;
Orion.formatMentionsInHtml = formatMentionsInHtml;
Orion.resolveMessageMentions = resolveMessageMentions;
Orion.isUserMentionedInMessage = isUserMentionedInMessage;

export function generateFriendId() {
    return Math.random().toString(36).substring(2, 10).toUpperCase();
}

window.formatMoney = function(amount) {
    return Number(amount || 0).toLocaleString('en-US');
};

export function escapeHTML(str) {
    if (!str) return "";
    return str.replace(/[&<>"']/g, m => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    })[m]);
}

export function getDisplayName(userData) {
    if (!userData) return "User";
    const raw = userData.displayName || (userData.username || (userData.name || (userData.email ? userData.email.split('@')[0] : "User")));
    return String(raw).substring(0, 15);
}

export function getStickerDisplayName(stickerMeta) {
    if (!stickerMeta) return "Sticker";
    return stickerMeta.originalFileName || "Unnamed Sticker";
}

export function showNotification(message, type = 'info', onClick = null) {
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

export function showConfirm(title, message, isPrompt = false, defaultValue = "", yesLabel = "Yes", noLabel = "Cancel") {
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

export function sanitizeMojibakeEmoji(str) {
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

window.orionUsersDirectoryCache = window.orionUsersDirectoryCache || new Map();

export function formatOrionUserHandle(userData, fallbackName = '') {
    const raw = (userData && (userData.username || userData.handle || userData.displayName || userData.name))
        || (userData && userData.email ? String(userData.email).split('@')[0] : '')
        || fallbackName
        || '';
    const cleaned = String(raw).trim().replace(/^@+/, '').replace(/\s+/g, '');
    return cleaned ? `@${cleaned}` : '';
}

window.cacheOrionUserProfile = function(uid, userData) {
    if (!uid || !userData || typeof userData !== 'object') return;
    const displayName = getDisplayName(userData);
    const username = String(userData.username || userData.displayName || displayName || '').trim();
    const handle = formatOrionUserHandle(userData, displayName);
    const avatar = userData.profilePic ? window.toDisplayableDriveImageUrl(userData.profilePic) : '';
    window.orionUsersDirectoryCache.set(String(uid), {
        uid: String(uid),
        displayName,
        username,
        handle,
        avatar
    });
    if (window.Orion?.store?.setUser) {
        window.Orion.store.setUser(uid, {
            displayName,
            username,
            profilePic: avatar || userData.profilePic || '',
            status: userData.status || '',
            type: userData.type || '',
            role: userData.role || ''
        });
    }
};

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
        if (prev.classList?.contains('chat-date-divider') || prev.classList?.contains('chat-unread-divider')) {
            prev = null;
            break;
        }
        prev = prev.previousElementSibling;
    }

    const canGroup = Boolean(
        prev &&
        el.dataset.isSpecial !== '1' &&
        prev.dataset.isSpecial !== '1' &&
        el.dataset.hasReply !== '1' &&
        el.dataset.senderId &&
        el.dataset.senderId === prev.dataset.senderId &&
        Math.abs(Number(el.dataset.timestamp) - Number(prev.dataset.timestamp)) <= 3 * 60 * 1000 &&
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
            const dividerPill = document.createElement('span');
            dividerPill.className = 'chat-date-divider-pill';
            dividerPill.textContent = window.formatDateDividerLabel(ts);
            divider.appendChild(dividerPill);
            const anchorEl = (msgEl.previousElementSibling && msgEl.previousElementSibling.classList?.contains('chat-unread-divider'))
                ? msgEl.previousElementSibling
                : msgEl;
            container.insertBefore(divider, anchorEl);
            lastDayKey = dayKey;
        }
    });
};

export function formatSmartTimestamp(timestamp) {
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

export const BUG_REPORTS_CHANNEL_ID = 'channel_bug_reports';

export const SAVED_MESSAGES_CHAT_ID = 'saved_messages';

export const BETA_TESTS_GROUP_ID = 'group_beta_tests';

export const BUG_REPORT_COOLDOWN_MS = 60000;

export function isBetaChatOrGroup(chatId, chatData = null) {
    if (chatId === BETA_TESTS_GROUP_ID) return true;
    if (chatData && (chatData.groupId === BETA_TESTS_GROUP_ID || chatData.isBetaGroup === true)) return true;
    return false;
}

if (typeof window !== 'undefined') {
    window.BETA_TESTS_GROUP_ID = BETA_TESTS_GROUP_ID;
    window.isBetaChatOrGroup = isBetaChatOrGroup;
}

const betaStatusListeners = new Set();
let betaTesterUnsub = null;
let betaTesterSyncUid = null;

export function isBetaUser() {
    if (typeof window !== 'undefined' && typeof window.isGlobalAdmin === 'function' && window.isGlobalAdmin()) {
        return true;
    }
    return Boolean(orionState.isBetaTester);
}

export function notifyBetaStatusChange() {
    const allowed = isBetaUser();
    betaStatusListeners.forEach((cb) => {
        try { cb(allowed); } catch (err) { console.warn('[BetaProgram] Listener error:', err); }
    });
}

export function onBetaStatusChange(cb) {
    if (typeof cb !== 'function') return () => {};
    betaStatusListeners.add(cb);
    return () => betaStatusListeners.delete(cb);
}

export async function isUserBetaOrAdmin(uid) {
    if (!uid) return false;
    try {
        const [uSnap, bSnap] = await Promise.all([
            get(ref(db, `users/${uid}`)),
            get(ref(db, `betaProgram/testers/${uid}`))
        ]);
        const uVal = uSnap.val() || {};
        const isAdmin = uVal.role === 'admin' || uVal.isAdmin === true || String(uVal.isAdmin).toLowerCase() === 'true';
        return Boolean(isAdmin || bSnap.exists());
    } catch (_) {
        return false;
    }
}

export function stopBetaProgramSync() {
    if (typeof betaTesterUnsub === 'function') {
        try { betaTesterUnsub(); } catch (_) {}
        betaTesterUnsub = null;
    }
    betaTesterSyncUid = null;
    const prev = Boolean(orionState.isBetaTester);
    orionState.isBetaTester = false;
    if (prev) notifyBetaStatusChange();
}

export function startBetaProgramSync(uid) {
    if (!uid) {
        stopBetaProgramSync();
        return;
    }
    if (betaTesterSyncUid === uid && typeof betaTesterUnsub === 'function') {
        return;
    }
    if (typeof betaTesterUnsub === 'function') {
        try { betaTesterUnsub(); } catch (_) {}
        betaTesterUnsub = null;
    }
    betaTesterSyncUid = uid;
    betaTesterUnsub = onValue(ref(db, `betaProgram/testers/${uid}`), (snap) => {
        if (auth.currentUser?.uid !== uid) return;
        const nextVal = snap.exists();
        const prevEffective = isBetaUser();
        orionState.isBetaTester = nextVal;
        const nextEffective = isBetaUser();
        if (prevEffective !== nextEffective || nextVal) {
            notifyBetaStatusChange();
        }
    }, (err) => {
        console.warn('[BetaProgram] Sync listener error:', err);
    });
}

Orion.isBetaUser = isBetaUser;
Orion.onBetaStatusChange = onBetaStatusChange;
Orion.notifyBetaStatusChange = notifyBetaStatusChange;
Orion.isUserBetaOrAdmin = isUserBetaOrAdmin;
Orion.startBetaProgramSync = startBetaProgramSync;
Orion.stopBetaProgramSync = stopBetaProgramSync;

export function isSystemChannelId(chatId) {
    return chatId === 'channel_orion_updates' || chatId === BUG_REPORTS_CHANNEL_ID;
}

window.isSystemChannelId = isSystemChannelId;

export function isSavedMessagesChatId(chatId) {
    return chatId === SAVED_MESSAGES_CHAT_ID;
}

window.SAVED_MESSAGES_CHAT_ID = SAVED_MESSAGES_CHAT_ID;
window.isSavedMessagesChatId = isSavedMessagesChatId;

export const activeBugReportPreviewListeners = new Map();
export const activeSavedMessagesPreviewListeners = new Map();

export function getChatMessagesBasePath(chatId, uid = auth.currentUser?.uid) {
    if (!chatId) return null;
    if (chatId === BUG_REPORTS_CHANNEL_ID) {
        return uid ? `bugReports/${uid}` : null;
    }
    if (chatId === SAVED_MESSAGES_CHAT_ID) {
        return uid ? `savedMessages/${uid}` : null;
    }
    return `messages/${chatId}`;
}

window.getChatMessagesBasePath = getChatMessagesBasePath;

export async function getOrionAuthIdToken(forceRefresh = false) {
    const user = auth?.currentUser;
    if (!user || typeof user.getIdToken !== 'function') {
        throw new Error('Authentication required — please sign in again.');
    }
    return user.getIdToken(Boolean(forceRefresh));
}

export async function fetchWorkerWithAuth(url, options = {}) {
    const baseHeaders = { ...(options.headers || {}) };
    let token = await getOrionAuthIdToken(false);
    let response = await fetch(url, {
        ...options,
        headers: {
            ...baseHeaders,
            Authorization: `Bearer ${token}`
        }
    });
    if (response.status === 401) {
        token = await getOrionAuthIdToken(true);
        response = await fetch(url, {
            ...options,
            headers: {
                ...baseHeaders,
                Authorization: `Bearer ${token}`
            }
        });
    }
    return response;
}

export const CURRENT_APP_VERSION = '2.0.128';

export const CURRENT_VERSION = CURRENT_APP_VERSION;

export const VERSION_JSON_BASE_URL = 'https://raw.githubusercontent.com/1409yak/orion-web/main/version.json';

const UPDATE_MANIFEST_URL = VERSION_JSON_BASE_URL;

const UPDATE_CHECK_URL = UPDATE_MANIFEST_URL;

if (orionState.activeOtaManifest === undefined) orionState.activeOtaManifest = null;

if (orionState.isDownloadingUpdate === undefined) orionState.isDownloadingUpdate = false;

export function formatStorageBytes(bytes) {
    const num = Math.max(0, Number(bytes) || 0);
    if (num === 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB'];
    const idx = Math.min(units.length - 1, Math.floor(Math.log(num) / Math.log(1024)));
    const val = num / Math.pow(1024, idx);
    return `${idx === 0 ? Math.round(val) : val.toFixed(val >= 100 ? 0 : 1)} ${units[idx]}`;
}

if (orionState.isInstallingFromChannel === undefined) orionState.isInstallingFromChannel = false;

export const CLOUDFLARE_FCM_WORKER_URL = 'https://orion-fcm-worker.gaim.workers.dev';

const PROTECTED_ORION_MODAL_IDS = new Set([
    'flag-game-lobby-modal',
    'flag-game-screen',
    'wordle-game-screen',
    'doodle-game-screen',
    'spy-game-ui',
    'orion-uno-modal',
    'confirm-modal',
    'game-leave-confirm-modal',
    'pc-camera-modal'
]);

const SWIPE_SHEET_MODAL_IDS = new Set([
    'group-info-modal',
    'orion-status-modal',
    'orion-forward-modal',
    'orion-qr-modal',
    'poll-modal',
    'poll-results-modal',
    'edit-group-modal',
    'creation-modal',
    'add-friend-modal',
    'friend-requests-modal',
    'games-library-modal',
    'bug-suggestion-modal',
    'group-role-modal',
    'profile-modal',
    'user-view-modal',
    'orion-leaderboard-modal',
    'sticker-picker-modal',
    'sticker-pack-preview-modal',
    'mute-modal'
]);

export function openAnimatedModal(modalEl) {
    if (!modalEl) return;
    if (modalEl._animatedCloseTimer) {
        clearTimeout(modalEl._animatedCloseTimer);
        modalEl._animatedCloseTimer = null;
    }
    const isProtected = PROTECTED_ORION_MODAL_IDS.has(modalEl.id);
    if (!isProtected && typeof window !== 'undefined') {
        window.Orion?.closeAllMobileOverlays?.(modalEl.id);
        window.Orion?.pushMobileNavState?.(modalEl.id || 'modal');
    }
    dismissKeyboard();
    modalEl.classList.remove('modal-closing');

    if (typeof window !== 'undefined' && window.innerWidth <= 768 && SWIPE_SHEET_MODAL_IDS.has(modalEl.id)) {
        const card = modalEl.querySelector('.group-info-card, .orion-status-modal-card, .modal-content, .glass-card');
        if (card) {
            card.style.transform = '';
            card.style.transition = '';
            window.Orion?.ensureSheetDragHandle?.(card);
            const scrollEl = card.querySelector('.group-info-scroll-body, .modal-scroll-body, .orion-forward-list') || card;
            window.Orion?.attachMobileSheetSwipeDismiss?.(card, () => closeAnimatedModal(modalEl), scrollEl);
        }
    }

    modalEl.style.display = 'flex';
    requestAnimationFrame(() => {
        modalEl.classList.add('modal-visible');
    });
}

export function closeAnimatedModal(modalEl, onClosed) {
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
        const card = modalEl.querySelector('.group-info-card, .orion-status-modal-card, .modal-content, .glass-card');
        if (card) {
            card.style.transform = '';
            card.style.transition = '';
        }
        if (typeof onClosed === 'function') onClosed();
    }, 240);
}

window.openAnimatedModal = openAnimatedModal;

window.closeAnimatedModal = closeAnimatedModal;

export const APPS_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbxDcRkn7dmnMZZu8jBN6FPVlumcmItLmH8Is3sbLT0BmczefkJp_LQBTCycI2a77tvwUg/exec';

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
            // Prefer native FileOpener for document/media attachments so they open directly in Android viewers
            const fo = window.Orion?.native?.fileOpener;
            const fsHelper = window.Orion?.native?.filesystem;
            const extMatch = cleanName.match(/\.([a-zA-Z0-9]{1,8})$/);
            const ext = extMatch ? extMatch[1].toLowerCase() : '';
            const mimeMap = {
                pdf: 'application/pdf',
                doc: 'application/msword',
                docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                xls: 'application/vnd.ms-excel',
                xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                ppt: 'application/vnd.ms-powerpoint',
                pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
                zip: 'application/zip',
                txt: 'text/plain',
                csv: 'text/csv',
                mp3: 'audio/mpeg',
                m4a: 'audio/mp4',
                wav: 'audio/wav',
                mp4: 'video/mp4',
                png: 'image/png',
                jpg: 'image/jpeg',
                jpeg: 'image/jpeg',
                webp: 'image/webp',
                gif: 'image/gif'
            };
            const contentType = mimeMap[ext];
            if (contentType && ext !== 'apk' && fo?.isAvailable?.() && fsHelper?.isAvailable?.()) {
                try {
                    if (typeof showNotification === 'function') showNotification('Opening file...', 'info');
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
                        const cachedUri = await fsHelper.writeCacheFile(`orion_files/${Date.now()}_${cleanName}`, b64);
                        if (cachedUri) {
                            const opened = await fo.open({ filePath: cachedUri, contentType, openWithDefault: true });
                            if (opened) {
                                window.Orion?.native?.haptics?.impact?.('LIGHT');
                                return true;
                            }
                        }
                    }
                } catch (_) {}
            }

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

export function stripUndefinedProps(obj) {
    if (!obj || typeof obj !== 'object') return {};
    const clean = {};
    Object.keys(obj).forEach((k) => {
        if (obj[k] !== undefined) {
            clean[k] = obj[k];
        }
    });
    return clean;
}

export function dataUrlToFile(dataUrl, filename = 'upload.jpg') {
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

export async function copyTextToClipboard(text) {
    if (!text) return false;
    try {
        if (window.Orion?.native?.clipboard?.write) {
            const ok = await window.Orion.native.clipboard.write(String(text));
            if (ok) {
                window.Orion?.native?.haptics?.impact?.('LIGHT');
                return true;
            }
        }
    } catch (_) {}
    try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            await navigator.clipboard.writeText(text);
            window.Orion?.native?.haptics?.impact?.('LIGHT');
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
        if (ok) window.Orion?.native?.haptics?.impact?.('LIGHT');
        return Boolean(ok);
    } catch (_) {
        return false;
    }
}

export const escapeHtml = escapeHTML;
if (typeof window !== 'undefined') {
  window.escapeHTML = escapeHTML;
  window.escapeHtml = escapeHTML;
}

// =========================================================================
// GLOBAL PERSISTENT ACTIVE GAME SESSION & FLOATING PILL MANAGER
// =========================================================================
if (typeof window !== 'undefined') {
  Orion.activeGame = Orion.activeGame || null;

  // Unified top-anchored minimized-game restore bar (window.Orion.minimizedGame)
  const minimizedGameState = {
    id: null,
    title: 'Game',
    icon: '🎮',
    statusText: 'Live',
    isYourTurn: false,
    onRestore: null,
    onLeave: null
  };

  function ensureMinimizedGameBarDom() {
    let bar = document.getElementById('orion-minimized-game-bar');
    if (!bar) {
      if (!document.body) return null;
      bar = document.createElement('div');
      bar.id = 'orion-minimized-game-bar';
      bar.className = 'orion-minimized-game-bar';
      bar.style.display = 'none';
      bar.setAttribute('role', 'button');
      bar.setAttribute('tabindex', '0');
      bar.setAttribute('aria-label', 'Return to minimized game');
    }
    if (!bar._orionMinBound) {
      bar._orionMinBound = true;
      bar.innerHTML = `
        <div class="orion-mgb-left">
          <span class="orion-mgb-icon" aria-hidden="true">🎮</span>
          <div class="orion-mgb-meta">
            <span class="orion-mgb-title">Game</span>
            <span class="orion-mgb-status">Live</span>
          </div>
        </div>
        <div class="orion-mgb-right">
          <span class="orion-mgb-turn-badge" style="display:none;">Your Turn!</span>
          <button type="button" class="orion-mgb-open-btn" data-mgb-act="open">↗ Open</button>
        </div>
      `;
      const triggerRestore = (e) => {
        if (e) {
          e.preventDefault();
          e.stopPropagation();
        }
        if (typeof minimizedGameState.onRestore === 'function') {
          try { minimizedGameState.onRestore(); } catch (_) {}
        } else if (typeof Orion.restoreActiveGame === 'function') {
          Orion.restoreActiveGame();
        }
      };
      bar.addEventListener('click', triggerRestore);
      bar.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') triggerRestore(e);
      });
    }
    return bar;
  }

  function syncMinimizedGameBarHost(bar) {
    if (!bar || !document.body) return;
    const isMobile = window.innerWidth <= 768;
    const bodyCls = document.body.classList;
    const inNonChatView = bodyCls.contains('o2-view-friends') ||
      bodyCls.contains('o2-view-customization') ||
      bodyCls.contains('o2-view-stickers') ||
      bodyCls.contains('no-active-chat');
    const chatOpen = isMobile ? bodyCls.contains('chat-open') : !inNonChatView;
    const chatMain = document.querySelector('.chat-main');
    const lobbyBanner = document.getElementById('active-lobby-banner');

    if (chatOpen && chatMain) {
      bar.classList.remove('is-viewport-fixed');
      if (bar.parentElement !== chatMain) {
        if (lobbyBanner && lobbyBanner.parentElement === chatMain && lobbyBanner.nextSibling) {
          chatMain.insertBefore(bar, lobbyBanner.nextSibling);
        } else {
          const bodyWrap = chatMain.querySelector('.chat-body-wrapper');
          chatMain.insertBefore(bar, bodyWrap || null);
        }
      }
    } else {
      bar.classList.add('is-viewport-fixed');
      if (bar.parentElement !== document.body) {
        document.body.appendChild(bar);
      }
    }
  }

  function renderMinimizedGameBar() {
    const bar = ensureMinimizedGameBarDom();
    if (!bar) return;
    if (!minimizedGameState.id) {
      bar.classList.remove('is-visible', 'is-your-turn');
      bar.style.display = 'none';
      document.body?.classList.remove('has-minimized-game-bar');
      return;
    }
    syncMinimizedGameBarHost(bar);
    const iconEl = bar.querySelector('.orion-mgb-icon');
    const titleEl = bar.querySelector('.orion-mgb-title');
    const statusEl = bar.querySelector('.orion-mgb-status');
    const badgeEl = bar.querySelector('.orion-mgb-turn-badge');
    if (iconEl) iconEl.textContent = minimizedGameState.icon || '🎮';
    if (titleEl) titleEl.textContent = minimizedGameState.title || 'Game';
    if (statusEl) statusEl.textContent = minimizedGameState.statusText || 'Live';
    const isTurn = Boolean(minimizedGameState.isYourTurn);
    bar.classList.toggle('is-your-turn', isTurn);
    if (badgeEl) {
      badgeEl.style.display = isTurn ? 'inline-flex' : 'none';
      if (isTurn) {
        const txt = String(minimizedGameState.statusText || '');
        badgeEl.textContent = /trade/i.test(txt) ? 'Trade!' : (/stack/i.test(txt) ? txt.replace(/^Your Turn!\s*/i, '') : 'Your Turn!');
      }
    }
    if (bar.style.display === 'none') {
      bar.style.display = 'flex';
      bar.classList.remove('is-visible');
      void bar.offsetWidth;
      bar.classList.add('is-visible');
    } else {
      bar.style.display = 'flex';
      bar.classList.add('is-visible');
    }
    document.body?.classList.add('has-minimized-game-bar');
  }

  Orion.minimizedGame = {
    show({ id, title, icon, statusText, isYourTurn, onRestore, onLeave } = {}) {
      if (!id) return;
      minimizedGameState.id = String(id);
      if (title !== undefined) minimizedGameState.title = title;
      if (icon !== undefined) minimizedGameState.icon = icon;
      if (statusText !== undefined) minimizedGameState.statusText = statusText;
      minimizedGameState.isYourTurn = Boolean(isYourTurn);
      if (typeof onRestore === 'function') minimizedGameState.onRestore = onRestore;
      if (typeof onLeave === 'function') minimizedGameState.onLeave = onLeave;
      renderMinimizedGameBar();
    },
    update({ id, title, icon, statusText, isYourTurn } = {}) {
      if (!minimizedGameState.id) return;
      if (id && String(id) !== minimizedGameState.id) return;
      if (title !== undefined) minimizedGameState.title = title;
      if (icon !== undefined) minimizedGameState.icon = icon;
      if (statusText !== undefined) minimizedGameState.statusText = statusText;
      if (isYourTurn !== undefined) minimizedGameState.isYourTurn = Boolean(isYourTurn);
      renderMinimizedGameBar();
    },
    hide(id = null) {
      if (id && minimizedGameState.id && String(id) !== minimizedGameState.id) return;
      minimizedGameState.id = null;
      minimizedGameState.onRestore = null;
      minimizedGameState.onLeave = null;
      renderMinimizedGameBar();
    },
    syncHost() {
      if (minimizedGameState.id) {
        const bar = document.getElementById('orion-minimized-game-bar');
        if (bar) syncMinimizedGameBarHost(bar);
      }
    },
    restore() {
      if (typeof minimizedGameState.onRestore === 'function') {
        minimizedGameState.onRestore();
      } else {
        Orion.restoreActiveGame?.();
      }
    },
    getState: () => ({ ...minimizedGameState })
  };

  window.addEventListener('resize', () => Orion.minimizedGame?.syncHost?.());

  // Keep legacy active-game pill hidden; all minimized games now share Orion.minimizedGame top bar
  Orion.syncActiveGamePill = function syncActiveGamePill() {
    const oldPill = document.getElementById('orion-active-game-pill');
    if (oldPill) oldPill.style.display = 'none';
    const g = Orion.activeGame;
    if (!g || !g.gameId || !g.minimized) {
      Orion.minimizedGame.hide(g?.type || null);
      return;
    }
    Orion.minimizedGame.show({
      id: g.type || g.gameId,
      title: g.title || 'Game',
      icon: g.icon || '🎮',
      statusText: g.statusText || 'Live',
      isYourTurn: Boolean(g.isYourTurn),
      onRestore: () => Orion.restoreActiveGame?.(),
      onLeave: typeof g.onLeave === 'function' ? g.onLeave : null
    });
  };

  Orion.setActiveGameSession = function setActiveGameSession(session) {
    if (!session || !session.gameId) {
      Orion.activeGame = null;
      Orion.syncActiveGamePill();
      return null;
    }
    const prev = Orion.activeGame;
    const preserveMinimized = Boolean(
      session.minimized !== undefined
        ? session.minimized
        : (prev && prev.gameId === session.gameId && prev.type === session.type ? prev.minimized : false)
    );
    Orion.activeGame = {
      type: session.type || 'game',
      chatId: session.chatId || null,
      gameId: session.gameId,
      title: session.title || 'Game',
      icon: session.icon || '🎮',
      statusText: session.statusText || 'Tap to Return',
      isYourTurn: Boolean(session.isYourTurn),
      minimized: preserveMinimized,
      listenerRef: session.listenerRef || null,
      onMinimize: typeof session.onMinimize === 'function' ? session.onMinimize : (prev?.onMinimize || null),
      onRestore: typeof session.onRestore === 'function' ? session.onRestore : (prev?.onRestore || null),
      onLeave: typeof session.onLeave === 'function' ? session.onLeave : (prev?.onLeave || null)
    };
    Orion.syncActiveGamePill();
    return Orion.activeGame;
  };

  Orion.updateActiveGameStatus = function updateActiveGameStatus(patch = {}) {
    if (!Orion.activeGame) return;
    if (patch.gameId && Orion.activeGame.gameId && patch.gameId !== Orion.activeGame.gameId) return;
    if (patch.type && Orion.activeGame.type && patch.type !== Orion.activeGame.type) return;
    Object.assign(Orion.activeGame, patch);
    Orion.syncActiveGamePill();
  };

  Orion.minimizeActiveGame = function minimizeActiveGame() {
    const g = Orion.activeGame;
    if (!g) return false;
    g.minimized = true;
    if (typeof g.onMinimize === 'function') {
      try { g.onMinimize(); } catch (_) {}
    }
    Orion.syncActiveGamePill();
    return true;
  };

  Orion.restoreActiveGame = function restoreActiveGame() {
    const g = Orion.activeGame;
    if (!g) return false;
    g.minimized = false;
    if (typeof g.onRestore === 'function') {
      try { g.onRestore(); } catch (_) {}
    }
    Orion.syncActiveGamePill();
    return true;
  };

  Orion.clearActiveGameSession = function clearActiveGameSession(matchTypeOrGameId = null) {
    if (matchTypeOrGameId && Orion.activeGame) {
      if (Orion.activeGame.type !== matchTypeOrGameId && Orion.activeGame.gameId !== matchTypeOrGameId) {
        return;
      }
    }
    Orion.activeGame = null;
    Orion.syncActiveGamePill();
  };

  // Shared Firebase & utility bridge for classic (non-module) scripts such as js/monopoly.js
  Orion.db = db;
  Orion.auth = auth;
  Orion.rtdb = { ref, get, set, update, push, onValue, onDisconnect, runTransaction, serverTimestamp };
  Orion.helpers = {
    showNotification,
    escapeHTML,
    getDisplayName,
    getChatMessagesBasePath,
    isSystemChannelId,
    isSavedMessagesChatId
  };
}
