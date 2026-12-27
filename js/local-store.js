/* OrionWeb/js/local-store.js — RAM-First, Idle-Batched Per-Account IndexedDB Engine (Classic IIFE, ZERO import/export) */
(function () {
    'use strict';

    window.Orion = window.Orion || {};

    const DB_NAME = 'orion_local_db_v1';
    const DB_VERSION = 2;
    const DEFAULT_MAX_MESSAGES_PER_CHAT = 60;
    const DEFAULT_MAX_CACHED_CHATS = 35;
    const MAX_LINK_PREVIEWS = 300;
    const LAST_UID_KEY = 'orion_local_last_uid';
    const FLUSH_IDLE_DELAY_MS = 450;

    function getMaxMessagesPerChat() {
        const cap = Number(window.Orion?.perf?.getCaps?.().maxMessagesPerChat || 0);
        return cap > 0 ? cap : DEFAULT_MAX_MESSAGES_PER_CHAT;
    }

    function getMaxCachedChats() {
        const cap = Number(window.Orion?.perf?.getCaps?.().maxCachedChats || 0);
        return cap > 0 ? cap : DEFAULT_MAX_CACHED_CHATS;
    }

    let _db = null;
    let _dbPromise = null;
    let _activeUid = null;
    let _flushTimer = null;
    let _flushIdleId = null;

    // Synchronous in-memory mirrors for <0.1ms reads on channel switch & boot
    const _memMeta = new Map();          // `${uid}::${key}` -> value
    const _memUsers = new Map();         // `${uid}::${userId}` -> profile
    const _memMessages = new Map();      // `${uid}::${chatKey}` -> { items: Array, updatedAt: number }
    const _memChatState = new Map();     // `${uid}::${chatKey}` -> stateObj
    const _memLinkPreviews = new Map();  // `${uid}::${key}` -> { meta, updatedAt }

    // Dirty write queue flushed in a single relaxed-durability batched transaction on idle
    const _dirtyQueue = new Map();       // `${storeName}::${id}` -> { storeName, op, record|id }

    function scopedKey(uid, key) {
        return `${uid || _activeUid || 'anon'}::${String(key || '')}`;
    }

    function openDb() {
        if (_db) return Promise.resolve(_db);
        if (_dbPromise) return _dbPromise;
        if (typeof indexedDB === 'undefined') return Promise.resolve(null);
        _dbPromise = new Promise((resolve) => {
            try {
                const req = indexedDB.open(DB_NAME, DB_VERSION);
                req.onupgradeneeded = (ev) => {
                    const db = ev.target.result;
                    if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'id' });
                    if (!db.objectStoreNames.contains('users')) db.createObjectStore('users', { keyPath: 'id' });
                    if (!db.objectStoreNames.contains('messages')) db.createObjectStore('messages', { keyPath: 'id' });
                    if (!db.objectStoreNames.contains('chatState')) db.createObjectStore('chatState', { keyPath: 'id' });
                    if (!db.objectStoreNames.contains('linkPreviews')) db.createObjectStore('linkPreviews', { keyPath: 'id' });
                };
                req.onsuccess = (ev) => {
                    _db = ev.target.result;
                    resolve(_db);
                };
                req.onerror = () => resolve(null);
            } catch (_) {
                resolve(null);
            }
        });
        return _dbPromise;
    }

    function cancelScheduledFlush() {
        if (_flushTimer) {
            clearTimeout(_flushTimer);
            _flushTimer = null;
        }
        if (_flushIdleId !== null && typeof cancelIdleCallback === 'function') {
            try { cancelIdleCallback(_flushIdleId); } catch (_) {}
            _flushIdleId = null;
        }
    }

    function flushNow() {
        cancelScheduledFlush();
        if (_dirtyQueue.size === 0) return Promise.resolve(true);
        const batch = Array.from(_dirtyQueue.values());
        _dirtyQueue.clear();
        const storeSet = new Set();
        for (let i = 0; i < batch.length; i++) storeSet.add(batch[i].storeName);
        const storeNames = Array.from(storeSet);
        if (!storeNames.length) return Promise.resolve(true);

        return openDb().then((db) => {
            if (!db) return false;
            return new Promise((resolve) => {
                let tx = null;
                try {
                    const validStores = storeNames.filter((s) => db.objectStoreNames.contains(s));
                    if (!validStores.length) { resolve(true); return; }
                    try {
                        tx = db.transaction(validStores, 'readwrite', { durability: 'relaxed' });
                    } catch (_) {
                        tx = db.transaction(validStores, 'readwrite');
                    }
                    const stores = {};
                    validStores.forEach((s) => { stores[s] = tx.objectStore(s); });
                    for (let i = 0; i < batch.length; i++) {
                        const item = batch[i];
                        const st = stores[item.storeName];
                        if (!st) continue;
                        if (item.op === 'delete') st.delete(item.id);
                        else st.put(item.record);
                    }
                    tx.oncomplete = () => resolve(true);
                    tx.onerror = () => resolve(false);
                } catch (_) {
                    resolve(false);
                }
            });
        });
    }

    function scheduleFlush() {
        if (_flushTimer || _flushIdleId !== null) return;
        _flushTimer = setTimeout(() => {
            _flushTimer = null;
            if (typeof requestIdleCallback === 'function') {
                _flushIdleId = requestIdleCallback(() => {
                    _flushIdleId = null;
                    flushNow();
                }, { timeout: 1200 });
            } else {
                flushNow();
            }
        }, FLUSH_IDLE_DELAY_MS);
    }

    function queuePut(storeName, record) {
        if (!storeName || !record || !record.id) return;
        _dirtyQueue.set(`${storeName}::${record.id}`, { storeName, op: 'put', record });
        scheduleFlush();
    }

    function queueDelete(storeName, id) {
        if (!storeName || !id) return;
        _dirtyQueue.set(`${storeName}::${id}`, { storeName, op: 'delete', id });
        scheduleFlush();
    }

    // Ensure dirty records flush reliably before backgrounding or closing
    if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'hidden') flushNow();
        });
    }
    if (typeof window !== 'undefined') {
        window.addEventListener('pagehide', () => { flushNow(); });
    }

    function setActiveUser(uid) {
        const clean = uid ? String(uid).trim() : null;
        if (clean === _activeUid) return Promise.resolve(true);
        _activeUid = clean;
        if (clean) {
            try { localStorage.setItem(LAST_UID_KEY, clean); } catch (_) {}
            return hydrateMemoryForUser(clean);
        }
        return Promise.resolve(false);
    }

    function getLastUid() {
        try { return localStorage.getItem(LAST_UID_KEY) || null; } catch (_) { return null; }
    }

    function hydrateMemoryForUser(uid) {
        const prefix = `${uid}::`;
        return openDb().then((db) => {
            if (!db) return false;
            return new Promise((resolve) => {
                try {
                    const names = ['meta', 'users', 'messages', 'chatState', 'linkPreviews']
                        .filter((n) => db.objectStoreNames.contains(n));
                    const tx = db.transaction(names, 'readonly');
                    const loadAll = (storeName, map, mapper) => {
                        if (!names.includes(storeName)) return;
                        const req = tx.objectStore(storeName).getAll();
                        req.onsuccess = () => {
                            const rows = Array.isArray(req.result) ? req.result : [];
                            rows.forEach((row) => {
                                if (row && typeof row.id === 'string' && row.id.indexOf(prefix) === 0) {
                                    map.set(row.id, mapper(row));
                                }
                            });
                        };
                    };
                    loadAll('meta', _memMeta, (r) => r.value);
                    loadAll('users', _memUsers, (r) => r.profile);
                    loadAll('messages', _memMessages, (r) => ({ items: Array.isArray(r.items) ? r.items : [], updatedAt: Number(r.updatedAt || 0) }));
                    loadAll('chatState', _memChatState, (r) => r.state || {});
                    loadAll('linkPreviews', _memLinkPreviews, (r) => ({ meta: r.meta || null, updatedAt: Number(r.updatedAt || 0) }));
                    tx.oncomplete = () => resolve(true);
                    tx.onerror = () => resolve(false);
                } catch (_) {
                    resolve(false);
                }
            });
        });
    }

    function setMeta(key, value) {
        if (!_activeUid || !key) return;
        const id = scopedKey(_activeUid, key);
        _memMeta.set(id, value);
        queuePut('meta', { id, uid: _activeUid, value, updatedAt: Date.now() });
    }

    function getMeta(key) {
        if (!_activeUid || !key) return null;
        return _memMeta.has(scopedKey(_activeUid, key)) ? _memMeta.get(scopedKey(_activeUid, key)) : null;
    }

    function setLastRoute(routeObj) {
        setMeta('lastOpenedRoute', Object.assign({ updatedAt: Date.now() }, routeObj || {}));
    }

    function getLastRoute() {
        return getMeta('lastOpenedRoute');
    }

    function setUser(userId, profile) {
        if (!_activeUid || !userId || !profile) return;
        const cleanProfile = {
            uid: String(userId),
            displayName: String(profile.displayName || profile.username || profile.name || ''),
            avatar: String(profile.profilePic || profile.avatar || ''),
            status: String(profile.status || ''),
            type: String(profile.type || ''),
            role: String(profile.role || ''),
            updatedAt: Date.now()
        };
        const id = scopedKey(_activeUid, userId);
        _memUsers.set(id, cleanProfile);
        queuePut('users', { id, uid: _activeUid, profile: cleanProfile });
    }

    function getUser(userId) {
        if (!_activeUid || !userId) return null;
        return _memUsers.get(scopedKey(_activeUid, userId)) || null;
    }

    function evictOldChatsIfNeeded(uid) {
        const prefix = `${uid}::`;
        const entries = [];
        _memMessages.forEach((val, key) => {
            if (key.indexOf(prefix) === 0) entries.push({ key, updatedAt: Number(val?.updatedAt || 0) });
        });
        const maxChats = getMaxCachedChats();
        if (entries.length <= maxChats) return;
        entries.sort((a, b) => a.updatedAt - b.updatedAt);
        const toRemove = entries.slice(0, entries.length - maxChats);
        toRemove.forEach((e) => {
            _memMessages.delete(e.key);
            queueDelete('messages', e.key);
        });
    }

    function setMessages(chatKey, rawMessages) {
        if (!_activeUid || !chatKey || !Array.isArray(rawMessages)) return;
        const maxMsgs = getMaxMessagesPerChat();
        const sorted = rawMessages
            .filter((m) => m && (m.id || m._key))
            .map((m) => Object.assign({}, m))
            .sort((a, b) => Number(a.timestamp || 0) - Number(b.timestamp || 0))
            .slice(-maxMsgs);
        const id = scopedKey(_activeUid, chatKey);
        const updatedAt = Date.now();
        _memMessages.set(id, { items: sorted, updatedAt });
        queuePut('messages', { id, uid: _activeUid, chatKey: String(chatKey), items: sorted, updatedAt });
        evictOldChatsIfNeeded(_activeUid);
    }

    function getMessages(chatKey) {
        if (!_activeUid || !chatKey) return [];
        const hit = _memMessages.get(scopedKey(_activeUid, chatKey));
        return hit && Array.isArray(hit.items) ? hit.items : [];
    }

    function warmChatSync(chatKey) {
        if (!_activeUid || !chatKey) return [];
        const id = scopedKey(_activeUid, chatKey);
        const hit = _memMessages.get(id);
        if (!hit || !Array.isArray(hit.items)) return [];
        hit.updatedAt = Date.now();
        return hit.items;
    }

    function getChatState(chatKey) {
        if (!_activeUid || !chatKey) return {};
        return Object.assign({}, _memChatState.get(scopedKey(_activeUid, chatKey)) || {});
    }

    function updateChatState(chatKey, partial) {
        if (!_activeUid || !chatKey || !partial || typeof partial !== 'object') return;
        const id = scopedKey(_activeUid, chatKey);
        const next = Object.assign({}, _memChatState.get(id) || {}, partial, { updatedAt: Date.now() });
        _memChatState.set(id, next);
        queuePut('chatState', { id, uid: _activeUid, chatKey: String(chatKey), state: next });
    }

    function pruneClearedMessages(chatKey, clearedAt) {
        if (!_activeUid || !chatKey) return 0;
        const cutoff = Number(clearedAt || 0);
        if (!Number.isFinite(cutoff) || cutoff <= 0) return 0;
        const id = scopedKey(_activeUid, chatKey);
        const hit = _memMessages.get(id);
        if (!hit || !Array.isArray(hit.items)) return 0;
        const before = hit.items.length;
        const kept = hit.items.filter((m) => {
            if (!m) return false;
            if (m.pinned === true) return true;
            return Number(m.timestamp || 0) > cutoff;
        });
        if (kept.length !== before) {
            const updatedAt = Date.now();
            _memMessages.set(id, { items: kept, updatedAt });
            queuePut('messages', { id, uid: _activeUid, chatKey: String(chatKey), items: kept, updatedAt });
        }
        return before - kept.length;
    }

    // Persistent YouTube & URL Link Previews LRU Store (max 300 entries, RAM-first sync reads)
    function evictOldLinkPreviewsIfNeeded(uid) {
        const prefix = `${uid}::`;
        const entries = [];
        _memLinkPreviews.forEach((val, key) => {
            if (key.indexOf(prefix) === 0) entries.push({ key, updatedAt: Number(val?.updatedAt || 0) });
        });
        if (entries.length <= MAX_LINK_PREVIEWS) return;
        entries.sort((a, b) => a.updatedAt - b.updatedAt);
        const toRemove = entries.slice(0, entries.length - MAX_LINK_PREVIEWS);
        toRemove.forEach((e) => {
            _memLinkPreviews.delete(e.key);
            queueDelete('linkPreviews', e.key);
        });
    }

    function setLinkPreview(urlOrKey, meta) {
        if (!_activeUid || !urlOrKey || !meta || typeof meta !== 'object') return;
        const normKey = String(urlOrKey).trim();
        if (!normKey) return;
        const cleanMeta = {
            title: String(meta.title || ''),
            author: String(meta.author || meta.author_name || ''),
            siteName: String(meta.siteName || meta.provider_name || ''),
            description: String(meta.description || ''),
            thumbnailUrl: String(meta.thumbnailUrl || meta.thumbnail_url || meta.image || ''),
            videoId: String(meta.videoId || ''),
            cachedAt: Date.now()
        };
        const id = scopedKey(_activeUid, normKey);
        const updatedAt = Date.now();
        _memLinkPreviews.set(id, { meta: cleanMeta, updatedAt });
        queuePut('linkPreviews', { id, uid: _activeUid, key: normKey, meta: cleanMeta, updatedAt });
        evictOldLinkPreviewsIfNeeded(_activeUid);
    }

    function getLinkPreview(urlOrKey) {
        if (!_activeUid || !urlOrKey) return null;
        const id = scopedKey(_activeUid, String(urlOrKey).trim());
        const hit = _memLinkPreviews.get(id);
        if (!hit || !hit.meta) return null;
        hit.updatedAt = Date.now();
        return hit.meta;
    }

    function setBlockedUsers(uids) {
        const clean = Array.isArray(uids) ? Array.from(new Set(uids.map((u) => String(u || '').trim()).filter(Boolean))) : [];
        setMeta('blockedUsers', clean);
    }

    function getBlockedUsers() {
        const raw = getMeta('blockedUsers');
        return Array.isArray(raw) ? raw.filter((u) => typeof u === 'string' && u) : [];
    }

    function hasDraft(chatKey) {
        const st = getChatState(chatKey);
        return Boolean(st && typeof st.draftText === 'string' && st.draftText.trim().length > 0);
    }

    function getRecentChatKeys(limit = 4) {
        if (!_activeUid) return [];
        const prefix = `${_activeUid}::`;
        const rows = [];
        _memMessages.forEach((v, k) => {
            if (k.indexOf(prefix) === 0) {
                rows.push({ chatKey: k.slice(prefix.length), updatedAt: Number(v?.updatedAt || 0) });
            }
        });
        rows.sort((a, b) => b.updatedAt - a.updatedAt);
        return rows.slice(0, limit).map((r) => r.chatKey);
    }

    function getStats() {
        const prefix = `${_activeUid || ''}::`;
        let chats = 0;
        let users = 0;
        let previews = 0;
        _memMessages.forEach((_, k) => { if (!_activeUid || k.indexOf(prefix) === 0) chats++; });
        _memUsers.forEach((_, k) => { if (!_activeUid || k.indexOf(prefix) === 0) users++; });
        _memLinkPreviews.forEach((_, k) => { if (!_activeUid || k.indexOf(prefix) === 0) previews++; });
        const mcStats = window.Orion?.mediaCache?.getStats?.() || {};
        return {
            chatsCached: chats,
            usersCached: users,
            linkPreviewsCached: previews,
            pickerCached: Number(mcStats.pickerDiskCount || 0),
            mediaCached: Number(mcStats.diskCount || 0) + Number(mcStats.imageDiskCount || 0) + Number(mcStats.posterDiskCount || 0)
        };
    }

    function setPickerData(key, value) {
        if (!key) return;
        setMeta(`picker::${key}`, value);
    }

    function getPickerData(key) {
        if (!key) return null;
        return getMeta(`picker::${key}`);
    }

    function clearAll() {
        cancelScheduledFlush();
        _dirtyQueue.clear();
        _memMeta.clear();
        _memUsers.clear();
        _memMessages.clear();
        _memChatState.clear();
        _memLinkPreviews.clear();
        const tasks = [];
        tasks.push(openDb().then((db) => {
            if (!db) return true;
            return new Promise((resolve) => {
                try {
                    const names = ['meta', 'users', 'messages', 'chatState', 'linkPreviews']
                        .filter((s) => db.objectStoreNames.contains(s));
                    const tx = db.transaction(names, 'readwrite');
                    names.forEach((s) => tx.objectStore(s).clear());
                    tx.oncomplete = () => resolve(true);
                    tx.onerror = () => resolve(false);
                } catch (_) {
                    resolve(false);
                }
            });
        }));
        if (window.Orion?.mediaCache?.clear) {
            tasks.push(window.Orion.mediaCache.clear().catch(() => {}));
        }
        return Promise.all(tasks).then(() => true);
    }

    // Proactively hydrate last known UID on boot so frame-1 reads hit memory immediately
    const initialUid = getLastUid();
    if (initialUid) {
        _activeUid = initialUid;
        hydrateMemoryForUser(initialUid).catch(() => {});
    }

    window.Orion.store = {
        setActiveUser,
        getActiveUser: () => _activeUid,
        getLastUid,
        setMeta,
        getMeta,
        setLastRoute,
        getLastRoute,
        setUser,
        saveUser: setUser,
        saveUsers: (mapOrArr) => {
            if (!mapOrArr) return;
            if (Array.isArray(mapOrArr)) {
                mapOrArr.forEach((entry) => { if (entry && entry.uid) setUser(entry.uid, entry); });
            } else if (mapOrArr instanceof Map) {
                mapOrArr.forEach((val, key) => setUser(key, val));
            } else if (typeof mapOrArr === 'object') {
                Object.entries(mapOrArr).forEach(([key, val]) => setUser(key, val));
            }
        },
        getUser,
        setMessages,
        getMessages,
        warmChatSync,
        getChatState,
        updateChatState,
        pruneClearedMessages,
        setLinkPreview,
        getLinkPreview,
        setBlockedUsers,
        getBlockedUsers,
        setPickerData,
        getPickerData,
        flushNow,
        hasDraft,
        getRecentChatKeys,
        getStats,
        clearAll
    };
})();
