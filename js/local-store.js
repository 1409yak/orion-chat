/* OrionWeb/js/local-store.js — Per-Account Local-First IndexedDB Persistence Engine (Classic IIFE, ZERO import/export) */
(function () {
    'use strict';

    window.Orion = window.Orion || {};

    const DB_NAME = 'orion_local_db_v1';
    const DB_VERSION = 1;
    const MAX_MESSAGES_PER_CHAT = 60;
    const MAX_CACHED_CHATS = 35;
    const LAST_UID_KEY = 'orion_local_last_uid';

    let _db = null;
    let _dbPromise = null;
    let _activeUid = null;

    // Synchronous in-memory mirrors for 0ms reads on channel switch & boot
    const _memMeta = new Map();       // `${uid}::${key}` -> value
    const _memUsers = new Map();      // `${uid}::${userId}` -> profile
    const _memMessages = new Map();   // `${uid}::${chatKey}` -> { items: Array, updatedAt: number }
    const _memChatState = new Map();  // `${uid}::${chatKey}` -> stateObj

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

    function idbPut(storeName, record) {
        openDb().then((db) => {
            if (!db) return;
            try {
                const tx = db.transaction(storeName, 'readwrite');
                tx.objectStore(storeName).put(record);
            } catch (_) {}
        });
    }

    function idbDelete(storeName, id) {
        openDb().then((db) => {
            if (!db) return;
            try {
                const tx = db.transaction(storeName, 'readwrite');
                tx.objectStore(storeName).delete(id);
            } catch (_) {}
        });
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
                    const tx = db.transaction(['meta', 'users', 'messages', 'chatState'], 'readonly');
                    const loadAll = (storeName, map, mapper) => {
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
        idbPut('meta', { id, uid: _activeUid, value, updatedAt: Date.now() });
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
        idbPut('users', { id, uid: _activeUid, profile: cleanProfile });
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
        if (entries.length <= MAX_CACHED_CHATS) return;
        entries.sort((a, b) => a.updatedAt - b.updatedAt);
        const toRemove = entries.slice(0, entries.length - MAX_CACHED_CHATS);
        toRemove.forEach((e) => {
            _memMessages.delete(e.key);
            idbDelete('messages', e.key);
        });
    }

    function setMessages(chatKey, rawMessages) {
        if (!_activeUid || !chatKey || !Array.isArray(rawMessages)) return;
        const sorted = rawMessages
            .filter((m) => m && (m.id || m._key))
            .map((m) => Object.assign({}, m))
            .sort((a, b) => Number(a.timestamp || 0) - Number(b.timestamp || 0))
            .slice(-MAX_MESSAGES_PER_CHAT);
        const id = scopedKey(_activeUid, chatKey);
        const updatedAt = Date.now();
        _memMessages.set(id, { items: sorted, updatedAt });
        idbPut('messages', { id, uid: _activeUid, chatKey: String(chatKey), items: sorted, updatedAt });
        evictOldChatsIfNeeded(_activeUid);
    }

    function getMessages(chatKey) {
        if (!_activeUid || !chatKey) return [];
        const hit = _memMessages.get(scopedKey(_activeUid, chatKey));
        return hit && Array.isArray(hit.items) ? hit.items : [];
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
        idbPut('chatState', { id, uid: _activeUid, chatKey: String(chatKey), state: next });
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
            idbPut('messages', { id, uid: _activeUid, chatKey: String(chatKey), items: kept, updatedAt });
        }
        return before - kept.length;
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
        _memMessages.forEach((_, k) => { if (!_activeUid || k.indexOf(prefix) === 0) chats++; });
        _memUsers.forEach((_, k) => { if (!_activeUid || k.indexOf(prefix) === 0) users++; });
        const mcStats = window.Orion?.mediaCache?.getStats?.() || {};
        return {
            chatsCached: chats,
            usersCached: users,
            mediaCached: Number(mcStats.diskCount || 0) + Number(mcStats.imageDiskCount || 0)
        };
    }

    function clearAll() {
        _memMeta.clear();
        _memUsers.clear();
        _memMessages.clear();
        _memChatState.clear();
        const tasks = [];
        tasks.push(openDb().then((db) => {
            if (!db) return true;
            return new Promise((resolve) => {
                try {
                    const tx = db.transaction(['meta', 'users', 'messages', 'chatState'], 'readwrite');
                    ['meta', 'users', 'messages', 'chatState'].forEach((s) => tx.objectStore(s).clear());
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
        getChatState,
        updateChatState,
        pruneClearedMessages,
        setBlockedUsers,
        getBlockedUsers,
        hasDraft,
        getRecentChatKeys,
        getStats,
        clearAll
    };
})();
