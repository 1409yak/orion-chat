/* OrionWeb/js/native-bridge.js — Unified Classic-Script Capacitor Native Bridge (ZERO import/export) */
(function () {
    'use strict';

    window.Orion = window.Orion || {};

    const PREFS_KEY = 'orion_native_notif_prefs';
    const DEFAULT_PREFS = Object.freeze({
        messageAlerts: true,
        gameAlerts: true,
        notifyOtherChats: true
    });
    const DEDUPE_TTL_MS = 60000;
    const recentNotifiedKeys = new Map(); // key -> timestamp

    function getCap() {
        return (typeof window !== 'undefined' && window.Capacitor) ? window.Capacitor : null;
    }

    function getPlatform() {
        try {
            const cap = getCap();
            if (cap && typeof cap.getPlatform === 'function') return String(cap.getPlatform() || 'web');
        } catch (_) {}
        return 'web';
    }

    function isNative() {
        try {
            const cap = getCap();
            if (!cap) return false;
            if (typeof cap.isNativePlatform === 'function') return Boolean(cap.isNativePlatform());
            return getPlatform() !== 'web';
        } catch (_) {
            return false;
        }
    }

    function getPlugin(name) {
        try {
            const cap = getCap();
            if (!cap || !cap.Plugins) return null;
            return cap.Plugins[name] || null;
        } catch (_) {
            return null;
        }
    }

    function hasPlugin(name) {
        return Boolean(getPlugin(name));
    }

    // Track foreground/background state reliably across Android & Web
    let _appIsActive = typeof document !== 'undefined' ? !document.hidden : true;
    let _appStateListenerBound = false;

    function bindAppStateTracking() {
        if (_appStateListenerBound) return;
        _appStateListenerBound = true;
        if (typeof document !== 'undefined') {
            document.addEventListener('visibilitychange', () => {
                _appIsActive = !document.hidden;
            });
        }
        const appPlugin = getPlugin('App');
        if (appPlugin && typeof appPlugin.addListener === 'function') {
            try {
                appPlugin.addListener('appStateChange', (state) => {
                    if (state && typeof state.isActive === 'boolean') {
                        _appIsActive = state.isActive;
                    }
                });
            } catch (_) {}
        }
    }

    function isAppInBackground() {
        return !_appIsActive || Boolean(typeof document !== 'undefined' && document.hidden);
    }

    // Deterministic positive 32-bit integer ID for Android notifications (1..2147483000)
    function makeNotifId(keyStr) {
        const str = String(keyStr || Date.now());
        let hash = 2166136261;
        for (let i = 0; i < str.length; i++) {
            hash ^= str.charCodeAt(i);
            hash = Math.imul(hash, 16777619);
        }
        return ((hash >>> 0) % 2147482000) + 1;
    }

    function cleanupDedupe() {
        const now = Date.now();
        for (const [k, ts] of recentNotifiedKeys.entries()) {
            if ((now - ts) > DEDUPE_TTL_MS) {
                recentNotifiedKeys.delete(k);
            }
        }
    }

    function markAndCheckDuplicate(keyStr) {
        if (!keyStr) return false;
        cleanupDedupe();
        const k = String(keyStr);
        if (recentNotifiedKeys.has(k)) return true;
        recentNotifiedKeys.set(k, Date.now());
        if (recentNotifiedKeys.size > 400) {
            const firstKey = recentNotifiedKeys.keys().next().value;
            if (firstKey) recentNotifiedKeys.delete(firstKey);
        }
        return false;
    }

    function readNotifPrefs() {
        try {
            const raw = localStorage.getItem(PREFS_KEY);
            if (!raw) return Object.assign({}, DEFAULT_PREFS);
            const parsed = JSON.parse(raw);
            return {
                messageAlerts: parsed.messageAlerts !== false,
                gameAlerts: parsed.gameAlerts !== false,
                notifyOtherChats: parsed.notifyOtherChats !== false
            };
        } catch (_) {
            return Object.assign({}, DEFAULT_PREFS);
        }
    }

    function saveNotifPrefs(partial) {
        const next = Object.assign({}, readNotifPrefs(), partial || {});
        try {
            localStorage.setItem(PREFS_KEY, JSON.stringify(next));
        } catch (_) {}
        return next;
    }

    /* ========================================================================
     * 1. Local Notifications (Galaxy Fit3–ready high-priority channels)
     * ====================================================================== */
    let _channelsEnsured = false;
    let _actionListenerBound = false;
    const _actionHandlers = new Set();

    const ORION_CHANNELS = [
        {
            id: 'orion_messages',
            name: 'Messages',
            description: 'Incoming direct messages and group chat alerts',
            importance: 4,
            visibility: 1,
            sound: 'default',
            vibration: true,
            lights: true,
            lightColor: '#7C3AED'
        },
        {
            id: 'orion_games',
            name: 'Games & Turns',
            description: 'Game invites, trade offers, and your-turn alerts',
            importance: 4,
            visibility: 1,
            sound: 'default',
            vibration: true,
            lights: true,
            lightColor: '#10B981'
        },
        {
            id: 'orion_calls',
            name: 'Voice & Watch Together',
            description: 'Incoming voice calls and Watch Together activity',
            importance: 4,
            visibility: 1,
            sound: 'default',
            vibration: true,
            lights: true,
            lightColor: '#38BDF8'
        }
    ];

    const localNotifications = {
        isAvailable() {
            return isNative() && hasPlugin('LocalNotifications');
        },
        async ensureChannels() {
            if (!this.isAvailable() || _channelsEnsured) return false;
            const plugin = getPlugin('LocalNotifications');
            if (!plugin || typeof plugin.createChannel !== 'function') return false;
            try {
                for (const ch of ORION_CHANNELS) {
                    try {
                        await plugin.createChannel(ch);
                    } catch (e) {
                        console.warn('[Orion.native] createChannel failed for', ch.id, e);
                    }
                }
                _channelsEnsured = true;
                return true;
            } catch (err) {
                console.warn('[Orion.native] ensureChannels failed:', err);
                return false;
            }
        },
        async checkPermissions() {
            if (!this.isAvailable()) {
                const webPerm = (typeof Notification !== 'undefined') ? Notification.permission : 'default';
                return { display: webPerm };
            }
            try {
                return await getPlugin('LocalNotifications').checkPermissions();
            } catch (err) {
                return { display: 'denied', error: err?.message || String(err) };
            }
        },
        async requestPermissions() {
            if (!this.isAvailable()) {
                if (typeof Notification !== 'undefined' && typeof Notification.requestPermission === 'function') {
                    const p = await Notification.requestPermission();
                    return { display: p };
                }
                return { display: 'denied' };
            }
            try {
                return await getPlugin('LocalNotifications').requestPermissions();
            } catch (err) {
                return { display: 'denied', error: err?.message || String(err) };
            }
        },
        async schedule(options) {
            if (!options || !this.isAvailable()) return false;
            const plugin = getPlugin('LocalNotifications');
            if (!plugin || typeof plugin.schedule !== 'function') return false;
            try {
                await this.ensureChannels();
                const items = Array.isArray(options.notifications) ? options.notifications : [options];
                const normalized = items.map((n) => ({
                    id: Number.isInteger(n.id) && n.id > 0 ? n.id : makeNotifId(n.dedupeKey || `${n.channelId || 'msg'}_${n.title || ''}_${n.body || ''}_${Date.now()}`),
                    title: String(n.title || 'Orion'),
                    body: String(n.body || ''),
                    channelId: String(n.channelId || 'orion_messages'),
                    smallIcon: n.smallIcon || 'ic_stat_orion',
                    iconColor: n.iconColor || '#7C3AED',
                    sound: n.sound || 'default',
                    schedule: n.schedule || { at: new Date(Date.now() + 150), allowWhileIdle: true },
                    extra: n.extra || {},
                    autoCancel: n.autoCancel !== false
                }));
                await plugin.schedule({ notifications: normalized });
                return true;
            } catch (err) {
                console.warn('[Orion.native] LocalNotifications.schedule failed:', err);
                return false;
            }
        },
        async getDelivered() {
            if (!this.isAvailable()) return { notifications: [] };
            const plugin = getPlugin('LocalNotifications');
            if (!plugin || typeof plugin.getDeliveredNotifications !== 'function') return { notifications: [] };
            try {
                return await plugin.getDeliveredNotifications();
            } catch (_) {
                return { notifications: [] };
            }
        },
        async cancelIds(ids) {
            if (!this.isAvailable() || !Array.isArray(ids) || ids.length === 0) return false;
            const plugin = getPlugin('LocalNotifications');
            const clean = ids.filter((id) => Number.isInteger(id) && id > 0).map((id) => ({ id }));
            if (clean.length === 0) return false;
            try {
                if (typeof plugin.removeDeliveredNotifications === 'function') {
                    await plugin.removeDeliveredNotifications({ notifications: clean });
                }
                if (typeof plugin.cancel === 'function') {
                    await plugin.cancel({ notifications: clean });
                }
                return true;
            } catch (_) {
                return false;
            }
        },
        async cancelByExtra(matcherFn) {
            if (!this.isAvailable() || typeof matcherFn !== 'function') return 0;
            try {
                const res = await this.getDelivered();
                const list = Array.isArray(res?.notifications) ? res.notifications : [];
                const matchedIds = list
                    .filter((n) => {
                        try { return Boolean(matcherFn(n?.extra || {}, n)); } catch (_) { return false; }
                    })
                    .map((n) => Number(n?.id))
                    .filter((id) => Number.isInteger(id) && id > 0);
                if (matchedIds.length > 0) {
                    await this.cancelIds(matchedIds);
                }
                return matchedIds.length;
            } catch (_) {
                return 0;
            }
        },
        async addActionListener(cb) {
            if (typeof cb === 'function') _actionHandlers.add(cb);
            if (!this.isAvailable() || _actionListenerBound) return;
            const plugin = getPlugin('LocalNotifications');
            if (!plugin || typeof plugin.addListener !== 'function') return;
            _actionListenerBound = true;
            try {
                await plugin.addListener('localNotificationActionPerformed', (action) => {
                    _actionHandlers.forEach((fn) => {
                        try { fn(action); } catch (e) { console.warn('[Orion.native] action handler error:', e); }
                    });
                });
            } catch (err) {
                console.warn('[Orion.native] addActionListener failed:', err);
                _actionListenerBound = false;
            }
        },
        makeNotifId,
        markAndCheckDuplicate,
        getPrefs: readNotifPrefs,
        savePrefs: saveNotifPrefs,
        CHANNELS: ORION_CHANNELS
    };

    /* ========================================================================
     * 2. Haptics
     * ====================================================================== */
    const haptics = {
        isAvailable() { return isNative() && hasPlugin('Haptics'); },
        async impact(style = 'LIGHT') {
            if (this.isAvailable()) {
                try { return await getPlugin('Haptics').impact({ style }); } catch (_) {}
            }
            try { window.navigator?.vibrate?.(style === 'HEAVY' ? 28 : style === 'MEDIUM' ? 16 : 8); } catch (_) {}
            return false;
        },
        async notification(type = 'SUCCESS') {
            if (this.isAvailable()) {
                try { return await getPlugin('Haptics').notification({ type }); } catch (_) {}
            }
            try { window.navigator?.vibrate?.(type === 'ERROR' ? [20, 30, 20] : 14); } catch (_) {}
            return false;
        },
        async vibrate(duration = 15) {
            if (this.isAvailable()) {
                try { return await getPlugin('Haptics').vibrate({ duration }); } catch (_) {}
            }
            try { window.navigator?.vibrate?.(duration); } catch (_) {}
            return false;
        }
    };

    /* ========================================================================
     * 3. Keep Awake (@capgo/capacitor-keep-awake)
     * ====================================================================== */
    const keepAwake = {
        isAvailable() { return isNative() && hasPlugin('KeepAwake'); },
        async keepAwake() {
            if (!this.isAvailable()) return false;
            try { await getPlugin('KeepAwake').keepAwake(); return true; } catch (_) { return false; }
        },
        async allowSleep() {
            if (!this.isAvailable()) return false;
            try { await getPlugin('KeepAwake').allowSleep(); return true; } catch (_) { return false; }
        },
        async isSupported() {
            if (!this.isAvailable()) return { isSupported: false };
            try { return await getPlugin('KeepAwake').isSupported(); } catch (_) { return { isSupported: false }; }
        },
        async isKeptAwake() {
            if (!this.isAvailable()) return { isKeptAwake: false };
            try { return await getPlugin('KeepAwake').isKeptAwake(); } catch (_) { return { isKeptAwake: false }; }
        }
    };

    /* ========================================================================
     * 4. Share Target (@capgo/capacitor-share-target)
     * ====================================================================== */
    const shareTarget = {
        isAvailable() { return isNative() && hasPlugin('CapacitorShareTarget'); },
        async addListener(cb) {
            if (typeof cb !== 'function') return null;
            const plugin = getPlugin('CapacitorShareTarget');
            if (plugin && typeof plugin.addListener === 'function') {
                try {
                    return await plugin.addListener('shareReceived', cb);
                } catch (_) {}
            }
            window.addEventListener('orion:share-received', (ev) => {
                if (ev && ev.detail) cb(ev.detail);
            });
            return null;
        }
    };

    /* ========================================================================
     * 5. Browser
     * ====================================================================== */
    const browser = {
        isAvailable() { return isNative() && hasPlugin('Browser'); },
        async open(url, options) {
            if (!url) return false;
            if (this.isAvailable()) {
                try {
                    await getPlugin('Browser').open(Object.assign({ url: String(url) }, options || {}));
                    return true;
                } catch (_) {}
            }
            try { window.open(String(url), '_blank', 'noopener,noreferrer'); return true; } catch (_) { return false; }
        },
        async close() {
            if (!this.isAvailable()) return false;
            try { await getPlugin('Browser').close(); return true; } catch (_) { return false; }
        }
    };

    /* ========================================================================
     * 6. Share
     * ====================================================================== */
    const share = {
        isAvailable() { return isNative() && hasPlugin('Share'); },
        async canShare() {
            if (this.isAvailable()) {
                try { return await getPlugin('Share').canShare(); } catch (_) {}
            }
            return { value: Boolean(typeof navigator !== 'undefined' && navigator.share) };
        },
        async share(options) {
            if (!options) return false;
            if (this.isAvailable()) {
                try { return await getPlugin('Share').share(options); } catch (_) { return false; }
            }
            if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
                try { await navigator.share(options); return true; } catch (_) { return false; }
            }
            return false;
        }
    };

    /* ========================================================================
     * 7. Media (@capacitor-community/media)
     * ====================================================================== */
    const media = {
        isAvailable() { return isNative() && hasPlugin('Media'); },
        async savePhoto(options) {
            if (!this.isAvailable()) return null;
            try { return await getPlugin('Media').savePhoto(options); } catch (_) { return null; }
        },
        async saveVideo(options) {
            if (!this.isAvailable()) return null;
            try { return await getPlugin('Media').saveVideo(options); } catch (_) { return null; }
        },
        async getAlbums() {
            if (!this.isAvailable()) return { albums: [] };
            try { return await getPlugin('Media').getAlbums(); } catch (_) { return { albums: [] }; }
        },
        async getMedias(options) {
            if (!this.isAvailable()) return { medias: [] };
            try { return await getPlugin('Media').getMedias(options || {}); } catch (_) { return { medias: [] }; }
        }
    };

    /* ========================================================================
     * 8. Status Bar
     * ====================================================================== */
    const statusBar = {
        isAvailable() { return isNative() && hasPlugin('StatusBar'); },
        async setStyle(style = 'DARK') {
            if (!this.isAvailable()) return false;
            try { await getPlugin('StatusBar').setStyle({ style }); return true; } catch (_) { return false; }
        },
        async setBackgroundColor(color) {
            if (!this.isAvailable() || !color) return false;
            try { await getPlugin('StatusBar').setBackgroundColor({ color }); return true; } catch (_) { return false; }
        },
        async setOverlaysWebView(overlay) {
            if (!this.isAvailable()) return false;
            try { await getPlugin('StatusBar').setOverlaysWebView({ overlay: Boolean(overlay) }); return true; } catch (_) { return false; }
        },
        async show() {
            if (!this.isAvailable()) return false;
            try { await getPlugin('StatusBar').show(); return true; } catch (_) { return false; }
        },
        async hide() {
            if (!this.isAvailable()) return false;
            try { await getPlugin('StatusBar').hide(); return true; } catch (_) { return false; }
        }
    };

    /* ========================================================================
     * 9. Network
     * ====================================================================== */
    const network = {
        isAvailable() { return isNative() && hasPlugin('Network'); },
        async getStatus() {
            if (this.isAvailable()) {
                try { return await getPlugin('Network').getStatus(); } catch (_) {}
            }
            const online = typeof navigator !== 'undefined' ? Boolean(navigator.onLine) : true;
            return { connected: online, connectionType: online ? 'unknown' : 'none' };
        },
        async addListener(cb) {
            if (typeof cb !== 'function') return null;
            if (this.isAvailable()) {
                try { return await getPlugin('Network').addListener('networkStatusChange', cb); } catch (_) {}
            }
            const emit = () => cb({ connected: Boolean(navigator.onLine), connectionType: navigator.onLine ? 'unknown' : 'none' });
            window.addEventListener('online', emit);
            window.addEventListener('offline', emit);
            return { remove: () => { window.removeEventListener('online', emit); window.removeEventListener('offline', emit); } };
        }
    };

    /* ========================================================================
     * 10. Screen Orientation
     * ====================================================================== */
    const screenOrientation = {
        isAvailable() { return isNative() && hasPlugin('ScreenOrientation'); },
        async lock(orientation = 'portrait') {
            if (!this.isAvailable()) return false;
            try { await getPlugin('ScreenOrientation').lock({ orientation }); return true; } catch (_) { return false; }
        },
        async unlock() {
            if (!this.isAvailable()) return false;
            try { await getPlugin('ScreenOrientation').unlock(); return true; } catch (_) { return false; }
        },
        async orientation() {
            if (!this.isAvailable()) {
                return { type: (typeof screen !== 'undefined' && screen.orientation?.type) || 'unknown' };
            }
            try { return await getPlugin('ScreenOrientation').orientation(); } catch (_) { return { type: 'unknown' }; }
        }
    };

    bindAppStateTracking();

    window.Orion.native = {
        isNative,
        getPlatform,
        hasPlugin,
        getPlugin,
        isAppInBackground,
        localNotifications,
        haptics,
        keepAwake,
        shareTarget,
        browser,
        share,
        media,
        statusBar,
        network,
        screenOrientation
    };

    // Proactively ensure Android notification channels on native boot
    if (localNotifications.isAvailable()) {
        localNotifications.ensureChannels().catch(() => {});
    }
})();
