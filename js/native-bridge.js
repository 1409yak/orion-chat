/* OrionWeb/js/native-bridge.js — Unified Classic-Script Capacitor Native Bridge (ZERO import/export) */
(function () {
    'use strict';

    window.Orion = window.Orion || {};

    const PREFS_KEY = 'orion_native_notif_prefs';
    const HAPTICS_PREF_KEY = 'orion_haptics_enabled';
    const PRIVACY_SCREEN_PREF_KEY = 'orion_privacy_screen_enabled';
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

    function isHapticsEnabled() {
        try {
            const raw = localStorage.getItem(HAPTICS_PREF_KEY);
            if (raw === null) return true;
            return raw !== 'false' && raw !== '0';
        } catch (_) {
            return true;
        }
    }

    function setHapticsEnabled(enabled) {
        try {
            localStorage.setItem(HAPTICS_PREF_KEY, enabled ? 'true' : 'false');
        } catch (_) {}
        return Boolean(enabled);
    }

    function isPrivacyScreenPrefEnabled() {
        try {
            const raw = localStorage.getItem(PRIVACY_SCREEN_PREF_KEY);
            return raw === 'true' || raw === '1';
        } catch (_) {
            return false;
        }
    }

    function setPrivacyScreenPrefEnabled(enabled) {
        try {
            localStorage.setItem(PRIVACY_SCREEN_PREF_KEY, enabled ? 'true' : 'false');
        } catch (_) {}
        return Boolean(enabled);
    }

    /* ========================================================================
     * 1. Local Notifications (Android notification channels)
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
     * 2. Haptics (@capacitor/haptics) — respects user toggle
     * ====================================================================== */
    const haptics = {
        isAvailable() { return isNative() && hasPlugin('Haptics'); },
        isEnabled: isHapticsEnabled,
        setEnabled: setHapticsEnabled,
        async impact(style = 'LIGHT') {
            if (!isHapticsEnabled()) return false;
            const normStyle = String(style || 'LIGHT').toUpperCase();
            const safeStyle = (normStyle === 'HEAVY' || normStyle === 'MEDIUM' || normStyle === 'LIGHT') ? normStyle : 'LIGHT';
            if (this.isAvailable()) {
                try { await getPlugin('Haptics').impact({ style: safeStyle }); return true; } catch (_) {}
            }
            try { window.navigator?.vibrate?.(safeStyle === 'HEAVY' ? 28 : safeStyle === 'MEDIUM' ? 16 : 8); return true; } catch (_) {}
            return false;
        },
        async notification(type = 'SUCCESS') {
            if (!isHapticsEnabled()) return false;
            if (this.isAvailable()) {
                try { await getPlugin('Haptics').notification({ type }); return true; } catch (_) {}
            }
            try { window.navigator?.vibrate?.(type === 'ERROR' ? [20, 30, 20] : type === 'WARNING' ? [18, 25, 18] : 14); return true; } catch (_) {}
            return false;
        },
        async selectionChanged() {
            if (!isHapticsEnabled()) return false;
            if (this.isAvailable()) {
                try { await getPlugin('Haptics').selectionChanged(); return true; } catch (_) {}
            }
            try { window.navigator?.vibrate?.(6); return true; } catch (_) {}
            return false;
        },
        async vibrate(duration = 15) {
            if (!isHapticsEnabled()) return false;
            if (this.isAvailable()) {
                try { await getPlugin('Haptics').vibrate({ duration }); return true; } catch (_) {}
            }
            try { window.navigator?.vibrate?.(duration); return true; } catch (_) {}
            return false;
        }
    };

    /* ========================================================================
     * 3. Keep Awake (@capgo/capacitor-keep-awake) — fixed plugin name + refcount
     * ====================================================================== */
    const _wakeLocks = new Set();
    let _wakeLockActive = false;

    function getKeepAwakePlugin() {
        return getPlugin('CapacitorKeepAwake') || getPlugin('KeepAwake');
    }

    const keepAwake = {
        isAvailable() { return isNative() && Boolean(getKeepAwakePlugin()); },
        async keepAwake(reason) {
            if (reason) _wakeLocks.add(String(reason));
            if (_wakeLockActive && !reason) return true;
            if (!this.isAvailable()) return false;
            try {
                await getKeepAwakePlugin().keepAwake();
                _wakeLockActive = true;
                return true;
            } catch (_) {
                return false;
            }
        },
        async allowSleep(reason) {
            if (reason) {
                _wakeLocks.delete(String(reason));
                if (_wakeLocks.size > 0) return false;
            } else {
                _wakeLocks.clear();
            }
            if (!this.isAvailable()) {
                _wakeLockActive = false;
                return false;
            }
            try {
                await getKeepAwakePlugin().allowSleep();
                _wakeLockActive = false;
                return true;
            } catch (_) {
                return false;
            }
        },
        getActiveReasons() {
            return Array.from(_wakeLocks);
        },
        async syncReasons(activeMap) {
            if (!activeMap || typeof activeMap !== 'object') return false;
            for (const [k, v] of Object.entries(activeMap)) {
                if (v) _wakeLocks.add(k);
                else _wakeLocks.delete(k);
            }
            if (_wakeLocks.size > 0) {
                return this.keepAwake();
            }
            return this.allowSleep();
        },
        async isSupported() {
            if (!this.isAvailable()) return { isSupported: false };
            try { return await getKeepAwakePlugin().isSupported(); } catch (_) { return { isSupported: false }; }
        },
        async isKeptAwake() {
            if (!this.isAvailable()) return { isKeptAwake: _wakeLocks.size > 0 };
            try { return await getKeepAwakePlugin().isKeptAwake(); } catch (_) { return { isKeptAwake: _wakeLockActive }; }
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
     * 5. Browser (@capacitor/browser)
     * ====================================================================== */
    let _suppressLockUntil = 0;
    function suppressNextLock(ms = 12000) {
        _suppressLockUntil = Math.max(_suppressLockUntil, Date.now() + Number(ms || 12000));
    }
    function shouldSuppressLock() {
        return Date.now() < _suppressLockUntil;
    }

    const browser = {
        isAvailable() { return isNative() && hasPlugin('Browser'); },
        async open(url, options) {
            if (!url) return false;
            if (this.isAvailable()) {
                try {
                    suppressNextLock();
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
     * 6. Share (@capacitor/share)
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
                try { suppressNextLock(); return await getPlugin('Share').share(options); } catch (_) { return false; }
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
     * 8. Status Bar (@capacitor/status-bar)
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
     * 9. Network (@capacitor/network)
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
     * 10. Screen Orientation (@capacitor/screen-orientation)
     * ====================================================================== */
    let _orientationLockedLandscape = false;
    const screenOrientation = {
        isAvailable() { return isNative() && hasPlugin('ScreenOrientation'); },
        async lock(orientation = 'portrait') {
            _orientationLockedLandscape = String(orientation).toLowerCase().includes('landscape');
            if (this.isAvailable()) {
                try {
                    await getPlugin('ScreenOrientation').lock({ orientation: String(orientation) });
                    return true;
                } catch (_) {}
            }
            try {
                if (typeof screen !== 'undefined' && screen.orientation && typeof screen.orientation.lock === 'function') {
                    await screen.orientation.lock(String(orientation));
                    return true;
                }
            } catch (_) {}
            return false;
        },
        async unlock() {
            _orientationLockedLandscape = false;
            if (this.isAvailable()) {
                try { await getPlugin('ScreenOrientation').unlock(); return true; } catch (_) {}
            }
            try {
                if (typeof screen !== 'undefined' && screen.orientation && typeof screen.orientation.unlock === 'function') {
                    screen.orientation.unlock();
                    return true;
                }
            } catch (_) {}
            return false;
        },
        async restorePortrait() {
            if (!_orientationLockedLandscape) return false;
            _orientationLockedLandscape = false;
            return this.lock('portrait');
        },
        isLockedLandscape() {
            return _orientationLockedLandscape;
        },
        async getCurrent() {
            if (this.isAvailable()) {
                try { return await getPlugin('ScreenOrientation').orientation(); } catch (_) {}
            }
            return { type: (typeof screen !== 'undefined' && screen.orientation?.type) || 'unknown' };
        },
        orientation() {
            return this.getCurrent();
        },
        async onChange(cb) {
            if (typeof cb !== 'function') return null;
            if (this.isAvailable()) {
                try { return await getPlugin('ScreenOrientation').addListener('screenOrientationChange', cb); } catch (_) {}
            }
            const emit = () => cb({ type: (typeof screen !== 'undefined' && screen.orientation?.type) || 'unknown' });
            if (typeof screen !== 'undefined' && screen.orientation && typeof screen.orientation.addEventListener === 'function') {
                screen.orientation.addEventListener('change', emit);
                return { remove: () => screen.orientation.removeEventListener('change', emit) };
            }
            return null;
        }
    };

    /* ========================================================================
     * 11. Foreground Service (@capawesome-team/capacitor-android-foreground-service)
     * ====================================================================== */
    const FGS_BUTTON_HANDLERS = new Set();
    let _fgsButtonListenerBound = false;
    const foregroundService = {
        SERVICE_TYPE: Object.freeze({ MEDIA_PLAYBACK: 2, MICROPHONE: 128, CALL_AND_MEDIA: 130 }),
        isAvailable() { return isNative() && hasPlugin('ForegroundService'); },
        async createChannel(options) {
            if (!this.isAvailable() || !options?.id) return false;
            try {
                await getPlugin('ForegroundService').createNotificationChannel({
                    id: String(options.id),
                    name: String(options.name || 'Active Calls & Media'),
                    description: String(options.description || 'Ongoing calls and media playback'),
                    importance: Number.isInteger(options.importance) ? options.importance : 2
                });
                return true;
            } catch (_) {
                return false;
            }
        },
        async createNotificationChannel(options) {
            return this.createChannel(options);
        },
        async start(options) {
            if (!this.isAvailable() || !options) return false;
            try {
                await getPlugin('ForegroundService').startForegroundService(options);
                return true;
            } catch (_) {
                return false;
            }
        },
        async update(options) {
            if (!this.isAvailable() || !options) return false;
            try {
                await getPlugin('ForegroundService').updateForegroundService(options);
                return true;
            } catch (_) {
                return false;
            }
        },
        async stop() {
            if (!this.isAvailable()) return false;
            try {
                await getPlugin('ForegroundService').stopForegroundService();
                return true;
            } catch (_) {
                return false;
            }
        },
        async moveToForeground() {
            if (!this.isAvailable()) return false;
            try {
                await getPlugin('ForegroundService').moveToForeground();
                return true;
            } catch (_) {
                return false;
            }
        },
        async onButtonClick(cb) {
            if (typeof cb === 'function') FGS_BUTTON_HANDLERS.add(cb);
            if (!this.isAvailable() || _fgsButtonListenerBound) return null;
            _fgsButtonListenerBound = true;
            try {
                return await getPlugin('ForegroundService').addListener('buttonClicked', (ev) => {
                    FGS_BUTTON_HANDLERS.forEach((fn) => {
                        try { fn(ev); } catch (_) {}
                    });
                });
            } catch (_) {
                _fgsButtonListenerBound = false;
                return null;
            }
        },
        async onNotificationTap(cb) {
            if (!this.isAvailable() || typeof cb !== 'function') return null;
            try { return await getPlugin('ForegroundService').addListener('notificationTapped', cb); } catch (_) { return null; }
        },
        async checkPermissions() {
            if (!this.isAvailable()) return { display: 'denied' };
            try { return await getPlugin('ForegroundService').checkPermissions(); } catch (_) { return { display: 'denied' }; }
        },
        async requestPermissions() {
            if (!this.isAvailable()) return { display: 'denied' };
            try { return await getPlugin('ForegroundService').requestPermissions(); } catch (_) { return { display: 'denied' }; }
        },
        async addListener(eventName, cb) {
            if (!this.isAvailable() || typeof cb !== 'function') return null;
            try { return await getPlugin('ForegroundService').addListener(eventName, cb); } catch (_) { return null; }
        }
    };

    /* ========================================================================
     * 11b. Reference-Counted Ongoing Session Manager (Voice Calls & Watch Together)
     * ====================================================================== */
    const ONGOING_CHANNEL_ID = 'orion_ongoing_session';
    const ONGOING_NOTIF_ID = 42010;
    let _ongoingChannelReady = false;
    let _ongoingServiceRunning = false;
    let _ongoingState = {
        inCall: false,
        callLabel: 'Voice Call',
        participantCount: 0,
        muted: false,
        watching: false,
        watchTitle: 'Watch Together',
        watchPaused: false
    };
    const _ongoingActions = {
        onToggleMute: null,
        onLeaveCall: null,
        onToggleWatchPlay: null,
        onStopWatch: null
    };

    async function ensureOngoingChannel() {
        if (_ongoingChannelReady || !foregroundService.isAvailable()) return false;
        const ok = await foregroundService.createChannel({
            id: ONGOING_CHANNEL_ID,
            name: 'Active Calls & Media',
            description: 'Ongoing voice calls and Watch Together playback',
            importance: 2
        });
        if (ok) _ongoingChannelReady = true;
        return ok;
    }

    async function syncOngoingNotification() {
        if (!foregroundService.isAvailable()) return false;
        const s = _ongoingState;
        if (!s.inCall && !s.watching) {
            if (_ongoingServiceRunning) {
                _ongoingServiceRunning = false;
                await foregroundService.stop();
            }
            return true;
        }
        await ensureOngoingChannel();
        let payload = null;
        if (s.inCall) {
            const countPart = s.participantCount > 0 ? ` · ${s.participantCount} in call` : '';
            payload = {
                id: ONGOING_NOTIF_ID,
                title: `Voice Call · ${s.callLabel || 'Active'}`,
                body: `${s.muted ? 'Muted · Connected' : 'Connected'}${countPart}`,
                smallIcon: 'ic_stat_orion',
                silent: true,
                notificationChannelId: ONGOING_CHANNEL_ID,
                serviceType: foregroundService.SERVICE_TYPE.CALL_AND_MEDIA,
                buttons: [
                    { id: 1, title: s.muted ? 'Unmute' : 'Mute' },
                    { id: 2, title: 'Leave' }
                ]
            };
        } else if (s.watching) {
            const cleanTitle = String(s.watchTitle || 'Watch Together').trim() || 'Watch Together';
            payload = {
                id: ONGOING_NOTIF_ID,
                title: 'Watch Together',
                body: `${s.watchPaused ? 'Paused' : 'Playing'} · ${cleanTitle}`,
                smallIcon: 'ic_stat_orion',
                silent: true,
                notificationChannelId: ONGOING_CHANNEL_ID,
                serviceType: foregroundService.SERVICE_TYPE.MEDIA_PLAYBACK,
                buttons: [
                    { id: 3, title: s.watchPaused ? 'Play' : 'Pause' },
                    { id: 4, title: 'Stop' }
                ]
            };
        }
        if (!payload) return false;
        if (_ongoingServiceRunning) {
            const ok = await foregroundService.update(payload);
            if (!ok) return foregroundService.start(payload);
            return true;
        }
        const ok = await foregroundService.start(payload);
        if (ok) _ongoingServiceRunning = true;
        return ok;
    }

    const ongoingSession = {
        CHANNEL_ID: ONGOING_CHANNEL_ID,
        setActionHandlers(handlers) {
            if (!handlers || typeof handlers !== 'object') return;
            if (typeof handlers.onToggleMute === 'function') _ongoingActions.onToggleMute = handlers.onToggleMute;
            if (typeof handlers.onLeaveCall === 'function') _ongoingActions.onLeaveCall = handlers.onLeaveCall;
            if (typeof handlers.onToggleWatchPlay === 'function') _ongoingActions.onToggleWatchPlay = handlers.onToggleWatchPlay;
            if (typeof handlers.onStopWatch === 'function') _ongoingActions.onStopWatch = handlers.onStopWatch;
        },
        update(partial) {
            if (partial && typeof partial === 'object') {
                _ongoingState = Object.assign({}, _ongoingState, partial);
            }
            return syncOngoingNotification();
        },
        getState() {
            return Object.assign({}, _ongoingState);
        },
        async stopAll() {
            _ongoingState = {
                inCall: false,
                callLabel: 'Voice Call',
                participantCount: 0,
                muted: false,
                watching: false,
                watchTitle: 'Watch Together',
                watchPaused: false
            };
            _ongoingServiceRunning = false;
            return foregroundService.stop();
        }
    };

    if (foregroundService.isAvailable()) {
        ensureOngoingChannel().catch(() => {});
        foregroundService.onButtonClick((ev) => {
            const btnId = Number(ev?.buttonId || 0);
            if (btnId === 1) _ongoingActions.onToggleMute?.();
            else if (btnId === 2) _ongoingActions.onLeaveCall?.();
            else if (btnId === 3) _ongoingActions.onToggleWatchPlay?.();
            else if (btnId === 4) _ongoingActions.onStopWatch?.();
        }).catch(() => {});
        window.addEventListener('beforeunload', () => {
            if (_ongoingServiceRunning) {
                foregroundService.stop().catch(() => {});
            }
        });
    }

    /* ========================================================================
     * 12. Native Audio (@capgo/capacitor-native-audio)
     * ====================================================================== */
    const nativeAudio = {
        isAvailable() { return isNative() && hasPlugin('NativeAudio'); },
        async configure(options) {
            if (!this.isAvailable()) return false;
            try {
                await getPlugin('NativeAudio').configure(options || { focus: false, background: false, showNotification: false });
                return true;
            } catch (_) {
                return false;
            }
        },
        async setFocusMode(mode = 'ambient') {
            if (!this.isAvailable()) return false;
            if (mode === 'call' || mode === 'media') {
                return this.configure({ focus: true, background: true, backgroundPlayback: true, showNotification: false });
            }
            return this.configure({ focus: false, background: false, backgroundPlayback: false, showNotification: false });
        },
        async setAudioRoute(route = 'default') {
            if (!this.isAvailable()) return false;
            const plugin = getPlugin('NativeAudio');
            try {
                const r = String(route || 'default').toLowerCase();
                if (r === 'speaker' && typeof plugin.setSpeaker === 'function') {
                    await plugin.setSpeaker();
                    return true;
                }
                if (r === 'earpiece' && typeof plugin.setEarpiece === 'function') {
                    await plugin.setEarpiece();
                    return true;
                }
                if (r === 'default') {
                    await this.setFocusMode('ambient');
                    return true;
                }
            } catch (_) {}
            return false;
        },
        async getAudioRoute() {
            if (!this.isAvailable()) return { route: 'speaker' };
            try { return await getPlugin('NativeAudio').getAudioRoute(); } catch (_) { return { route: 'speaker' }; }
        },
        async onAudioRouteChange(cb) {
            if (!this.isAvailable() || typeof cb !== 'function') return null;
            try { return await getPlugin('NativeAudio').addListener('audioRouteChange', cb); } catch (_) { return null; }
        },
        async playOnce(options) {
            if (!this.isAvailable() || !options?.assetPath) return null;
            try { return await getPlugin('NativeAudio').playOnce(options); } catch (_) { return null; }
        },
        async preload(options) {
            if (!this.isAvailable() || !options) return false;
            try { await getPlugin('NativeAudio').preload(options); return true; } catch (_) { return false; }
        },
        async play(options) {
            if (!this.isAvailable() || !options) return false;
            try { await getPlugin('NativeAudio').play(options); return true; } catch (_) { return false; }
        },
        async pause(options) {
            if (!this.isAvailable() || !options) return false;
            try { await getPlugin('NativeAudio').pause(options); return true; } catch (_) { return false; }
        },
        async stop(options) {
            if (!this.isAvailable() || !options) return false;
            try { await getPlugin('NativeAudio').stop(options); return true; } catch (_) { return false; }
        },
        async loop(options) {
            if (!this.isAvailable() || !options) return false;
            try { await getPlugin('NativeAudio').loop(options); return true; } catch (_) { return false; }
        },
        async setVolume(options) {
            if (!this.isAvailable() || !options) return false;
            try { await getPlugin('NativeAudio').setVolume(options); return true; } catch (_) { return false; }
        },
        async unload(options) {
            if (!this.isAvailable() || !options) return false;
            try { await getPlugin('NativeAudio').unload(options); return true; } catch (_) { return false; }
        }
    };

    // Default to non-intrusive ambient audio so chat/game pings never pause Spotify/YouTube
    if (nativeAudio.isAvailable()) {
        nativeAudio.setFocusMode('ambient').catch(() => {});
    }

    /* ========================================================================
     * 13. Camera (@capacitor/camera)
     * ====================================================================== */
    const camera = {
        isAvailable() { return isNative() && hasPlugin('Camera'); },
        async getPhoto(options) {
            if (!this.isAvailable()) return null;
            try { suppressNextLock(30000); return await getPlugin('Camera').getPhoto(options || { resultType: 'uri', quality: 85 }); } catch (_) { return null; }
        },
        async pickImages(options) {
            if (!this.isAvailable()) return { photos: [] };
            try { suppressNextLock(30000); return await getPlugin('Camera').pickImages(options || { quality: 85 }); } catch (_) { return { photos: [] }; }
        },
        async checkPermissions() {
            if (!this.isAvailable()) return { camera: 'prompt', photos: 'prompt' };
            try { return await getPlugin('Camera').checkPermissions(); } catch (_) { return { camera: 'denied', photos: 'denied' }; }
        },
        async requestPermissions(options) {
            if (!this.isAvailable()) return { camera: 'denied', photos: 'denied' };
            try { return await getPlugin('Camera').requestPermissions(options); } catch (_) { return { camera: 'denied', photos: 'denied' }; }
        }
    };

    /* ========================================================================
     * 14. File Opener (@capacitor-community/file-opener)
     * ====================================================================== */
    const fileOpener = {
        isAvailable() { return isNative() && hasPlugin('FileOpener'); },
        async open(options) {
            if (!this.isAvailable() || !options?.filePath) return false;
            try {
                suppressNextLock();
                await getPlugin('FileOpener').open(options);
                return true;
            } catch (_) {
                return false;
            }
        }
    };

    /* ========================================================================
     * 15. File Compressor (@capgo/capacitor-file-compressor)
     * ====================================================================== */
    const fileCompressor = {
        isAvailable() { return isNative() && hasPlugin('FileCompressor'); },
        async compressImage(options) {
            if (!this.isAvailable() || !options) return null;
            try { return await getPlugin('FileCompressor').compressImage(options); } catch (_) { return null; }
        },
        async compressVideo(options) {
            if (!this.isAvailable() || !options) return null;
            try { return await getPlugin('FileCompressor').compressVideo(options); } catch (_) { return null; }
        }
    };

    /* ========================================================================
     * 16. Device (@capacitor/device)
     * ====================================================================== */
    let _cachedDeviceInfo = null;
    const device = {
        isAvailable() { return isNative() && hasPlugin('Device'); },
        async getInfo() {
            if (_cachedDeviceInfo) return _cachedDeviceInfo;
            if (this.isAvailable()) {
                try {
                    _cachedDeviceInfo = await getPlugin('Device').getInfo();
                    return _cachedDeviceInfo;
                } catch (_) {}
            }
            return {
                platform: getPlatform(),
                operatingSystem: 'unknown',
                osVersion: '',
                manufacturer: '',
                model: '',
                isVirtual: false
            };
        },
        async getId() {
            if (!this.isAvailable()) return { identifier: '' };
            try { return await getPlugin('Device').getId(); } catch (_) { return { identifier: '' }; }
        },
        async getBatteryInfo() {
            if (!this.isAvailable()) return {};
            try { return await getPlugin('Device').getBatteryInfo(); } catch (_) { return {}; }
        },
        async getLanguageCode() {
            if (!this.isAvailable()) return { value: (typeof navigator !== 'undefined' && navigator.language) || 'en' };
            try { return await getPlugin('Device').getLanguageCode(); } catch (_) { return { value: 'en' }; }
        },
        async formatTag(appVersion) {
            if (!isNative()) return '';
            try {
                const info = await this.getInfo();
                const mfg = String(info.manufacturer || '').trim();
                const model = String(info.model || '').trim();
                const label = [mfg, model].filter(Boolean).join(' ')
                    .replace(/\b([a-z])/i, (c) => c.toUpperCase());
                const os = info.operatingSystem === 'android'
                    ? `Android ${info.osVersion || ''}`.trim()
                    : (info.operatingSystem || info.platform || 'Native');
                const ver = appVersion ? `v${String(appVersion).replace(/^v+/i, '')}` : '';
                const parts = [label || info.platform || 'Android', os, ver].filter(Boolean);
                return parts.length ? `[${parts.join(' · ')}]` : '';
            } catch (_) {
                return '';
            }
        }
    };

    /* ========================================================================
     * 17. Clipboard (@capacitor/clipboard)
     * ====================================================================== */
    const clipboard = {
        isAvailable() { return isNative() && hasPlugin('Clipboard'); },
        async write(options) {
            const text = typeof options === 'string' ? options : String(options?.string ?? options?.text ?? '');
            if (this.isAvailable()) {
                try {
                    await getPlugin('Clipboard').write({ string: text });
                    return true;
                } catch (_) {}
            }
            if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
                try { await navigator.clipboard.writeText(text); return true; } catch (_) {}
            }
            try {
                const ta = document.createElement('textarea');
                ta.value = text;
                ta.style.position = 'fixed';
                ta.style.opacity = '0';
                document.body.appendChild(ta);
                ta.focus();
                ta.select();
                const ok = document.execCommand('copy');
                document.body.removeChild(ta);
                return Boolean(ok);
            } catch (_) {
                return false;
            }
        },
        async read() {
            if (this.isAvailable()) {
                try { return await getPlugin('Clipboard').read(); } catch (_) {}
            }
            if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
                try { return { type: 'text/plain', value: await navigator.clipboard.readText() }; } catch (_) {}
            }
            return { type: 'text/plain', value: '' };
        }
    };

    /* ========================================================================
     * 18. Native Settings (capacitor-native-settings)
     * ====================================================================== */
    const nativeSettings = {
        isAvailable() { return isNative() && hasPlugin('NativeSettings'); },
        async openAndroid(option) {
            if (!this.isAvailable()) return false;
            try {
                suppressNextLock(20000);
                await getPlugin('NativeSettings').openAndroid({ option: String(option || 'application_details') });
                return true;
            } catch (_) {
                return false;
            }
        },
        async openIOS(option) {
            if (!this.isAvailable()) return false;
            try {
                suppressNextLock(20000);
                await getPlugin('NativeSettings').openIOS({ option: String(option || 'app') });
                return true;
            } catch (_) {
                return false;
            }
        },
        async openNotificationSettings() {
            if (!this.isAvailable()) return false;
            if (getPlatform() === 'ios') return this.openIOS('appNotification');
            const ok = await this.openAndroid('app_notification');
            return ok || this.openAndroid('application_details');
        },
        async openBatteryOptimization() {
            if (!this.isAvailable()) return false;
            if (getPlatform() === 'ios') return this.openIOS('app');
            const ok = await this.openAndroid('battery_optimization');
            return ok || this.openAndroid('application_details');
        },
        async openAppDetails() {
            if (!this.isAvailable()) return false;
            if (getPlatform() === 'ios') return this.openIOS('app');
            return this.openAndroid('application_details');
        }
    };

    /* ========================================================================
     * 19. Biometric (@capgo/capacitor-native-biometric)
     * ====================================================================== */
    const biometric = {
        isAvailable() { return isNative() && hasPlugin('NativeBiometric'); },
        async checkAvailability(options) {
            if (!this.isAvailable()) return { isAvailable: false, deviceIsSecure: false };
            try {
                return await getPlugin('NativeBiometric').isAvailable(Object.assign({ useFallback: true }, options || {}));
            } catch (_) {
                return { isAvailable: false, deviceIsSecure: false };
            }
        },
        async verifyIdentity(options) {
            if (!this.isAvailable()) return false;
            suppressNextLock(15000);
            try {
                await getPlugin('NativeBiometric').verifyIdentity(Object.assign({
                    reason: 'Confirm your identity to unlock Orion',
                    title: 'Unlock Orion',
                    useFallback: true
                }, options || {}));
                suppressNextLock(4000);
                return true;
            } catch (_) {
                return false;
            }
        },
        async getCredentials(options) {
            if (!this.isAvailable() || !options?.server) return null;
            try { return await getPlugin('NativeBiometric').getCredentials(options); } catch (_) { return null; }
        },
        async setCredentials(options) {
            if (!this.isAvailable() || !options?.server) return false;
            try { await getPlugin('NativeBiometric').setCredentials(options); return true; } catch (_) { return false; }
        },
        async deleteCredentials(options) {
            if (!this.isAvailable() || !options?.server) return false;
            try { await getPlugin('NativeBiometric').deleteCredentials(options); return true; } catch (_) { return false; }
        }
    };

    /* ========================================================================
     * 20. Privacy Screen (@capacitor/privacy-screen)
     * ====================================================================== */
    const privacyScreen = {
        isAvailable() { return isNative() && hasPlugin('PrivacyScreen'); },
        isPrefEnabled: isPrivacyScreenPrefEnabled,
        setPrefEnabled: setPrivacyScreenPrefEnabled,
        async enable(config) {
            setPrivacyScreenPrefEnabled(true);
            if (!this.isAvailable()) return false;
            try {
                await getPlugin('PrivacyScreen').enable(config || {
                    android: {
                        dimBackground: true,
                        preventScreenshots: true,
                        privacyModeOnActivityHidden: 'dim'
                    }
                });
                return true;
            } catch (_) {
                return false;
            }
        },
        async disable() {
            setPrivacyScreenPrefEnabled(false);
            if (!this.isAvailable()) return false;
            try {
                await getPlugin('PrivacyScreen').disable();
                return true;
            } catch (_) {
                return false;
            }
        },
        async isEnabled() {
            if (!this.isAvailable()) return { enabled: isPrivacyScreenPrefEnabled() };
            try { return await getPlugin('PrivacyScreen').isEnabled(); } catch (_) { return { enabled: isPrivacyScreenPrefEnabled() }; }
        }
    };

    /* ========================================================================
     * 21. App Shortcuts (@capawesome/capacitor-app-shortcuts)
     * ====================================================================== */
    const appShortcuts = {
        isAvailable() { return isNative() && hasPlugin('AppShortcuts'); },
        async set(shortcuts) {
            if (!this.isAvailable()) return false;
            const list = Array.isArray(shortcuts) ? shortcuts : (shortcuts?.shortcuts || []);
            try {
                await getPlugin('AppShortcuts').set({ shortcuts: list });
                return true;
            } catch (_) {
                return false;
            }
        },
        async get() {
            if (!this.isAvailable()) return { shortcuts: [] };
            try { return await getPlugin('AppShortcuts').get(); } catch (_) { return { shortcuts: [] }; }
        },
        async clear() {
            if (!this.isAvailable()) return false;
            try { await getPlugin('AppShortcuts').clear(); return true; } catch (_) { return false; }
        },
        async addClickListener(cb) {
            if (!this.isAvailable() || typeof cb !== 'function') return null;
            try { return await getPlugin('AppShortcuts').addListener('click', cb); } catch (_) { return null; }
        }
    };

    /* ========================================================================
     * 22. Launcher Unread Badge (@capawesome/capacitor-badge)
     * ====================================================================== */
    let _lastBadgeCount = -1;
    const badge = {
        isAvailable() { return isNative() && hasPlugin('Badge'); },
        async isSupported() {
            if (!this.isAvailable()) return { isSupported: Boolean(typeof navigator !== 'undefined' && navigator.setAppBadge) };
            try { return await getPlugin('Badge').isSupported(); } catch (_) { return { isSupported: false }; }
        },
        async get() {
            if (!this.isAvailable()) return { count: 0 };
            try { return await getPlugin('Badge').get(); } catch (_) { return { count: 0 }; }
        },
        async set(count) {
            const num = Math.max(0, Math.floor(Number(count) || 0));
            if (num === _lastBadgeCount) return true;
            _lastBadgeCount = num;
            if (this.isAvailable()) {
                try {
                    if (num === 0) {
                        await getPlugin('Badge').clear();
                    } else {
                        await getPlugin('Badge').set({ count: num });
                    }
                    return true;
                } catch (_) {
                    return false;
                }
            }
            if (typeof navigator !== 'undefined') {
                try {
                    if (num === 0 && typeof navigator.clearAppBadge === 'function') {
                        await navigator.clearAppBadge();
                        return true;
                    }
                    if (num > 0 && typeof navigator.setAppBadge === 'function') {
                        await navigator.setAppBadge(num);
                        return true;
                    }
                } catch (_) {}
            }
            return false;
        },
        async clear() {
            return this.set(0);
        }
    };

    /* ========================================================================
     * 23. Speech Recognition (@capgo/capacitor-speech-recognition + Web fallback)
     * ====================================================================== */
    let _webSpeechRec = null;
    const _speechPartialHandlers = new Set();
    const _speechStateHandlers = new Set();
    let _nativeSpeechListenersBound = false;

    const speechRecognition = {
        isNativeAvailable() { return isNative() && hasPlugin('SpeechRecognition'); },
        hasWebSpeech() {
            return typeof window !== 'undefined' && Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
        },
        isAvailable() { return this.isNativeAvailable() || this.hasWebSpeech(); },
        async available() {
            if (this.isNativeAvailable()) {
                try { return await getPlugin('SpeechRecognition').available(); } catch (_) { return { available: false }; }
            }
            return { available: this.hasWebSpeech() };
        },
        async checkPermissions() {
            if (this.isNativeAvailable()) {
                try { return await getPlugin('SpeechRecognition').checkPermissions(); } catch (_) { return { speechRecognition: 'denied' }; }
            }
            return { speechRecognition: this.hasWebSpeech() ? 'granted' : 'denied' };
        },
        async requestPermissions() {
            if (this.isNativeAvailable()) {
                try { return await getPlugin('SpeechRecognition').requestPermissions(); } catch (_) { return { speechRecognition: 'denied' }; }
            }
            return { speechRecognition: this.hasWebSpeech() ? 'granted' : 'denied' };
        },
        onPartialResults(cb) {
            if (typeof cb === 'function') _speechPartialHandlers.add(cb);
            return () => _speechPartialHandlers.delete(cb);
        },
        onListeningState(cb) {
            if (typeof cb === 'function') _speechStateHandlers.add(cb);
            return () => _speechStateHandlers.delete(cb);
        },
        async _ensureNativeListeners() {
            if (!this.isNativeAvailable() || _nativeSpeechListenersBound) return;
            _nativeSpeechListenersBound = true;
            const plugin = getPlugin('SpeechRecognition');
            try {
                await plugin.addListener('partialResults', (ev) => {
                    _speechPartialHandlers.forEach((fn) => { try { fn(ev); } catch (_) {} });
                });
                await plugin.addListener('listeningState', (ev) => {
                    _speechStateHandlers.forEach((fn) => { try { fn(ev); } catch (_) {} });
                });
            } catch (_) {
                _nativeSpeechListenersBound = false;
            }
        },
        async start(options) {
            const opts = Object.assign({ language: (typeof navigator !== 'undefined' && navigator.language) || 'en-US', partialResults: true, popup: false }, options || {});
            if (this.isNativeAvailable()) {
                await this._ensureNativeListeners();
                try {
                    suppressNextLock(6000);
                    return await getPlugin('SpeechRecognition').start(opts);
                } catch (err) {
                    throw err;
                }
            }
            if (this.hasWebSpeech()) {
                const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition;
                try { _webSpeechRec?.stop?.(); } catch (_) {}
                _webSpeechRec = new Ctor();
                _webSpeechRec.lang = opts.language;
                _webSpeechRec.interimResults = true;
                _webSpeechRec.continuous = true;
                _webSpeechRec.onresult = (event) => {
                    let text = '';
                    for (let i = 0; i < event.results.length; i++) {
                        text += event.results[i][0]?.transcript || '';
                    }
                    _speechPartialHandlers.forEach((fn) => { try { fn({ matches: [text.trim()] }); } catch (_) {} });
                };
                _webSpeechRec.onstart = () => {
                    _speechStateHandlers.forEach((fn) => { try { fn({ status: 'started' }); } catch (_) {} });
                };
                _webSpeechRec.onend = () => {
                    _speechStateHandlers.forEach((fn) => { try { fn({ status: 'stopped' }); } catch (_) {} });
                };
                _webSpeechRec.start();
                return { matches: [] };
            }
            throw new Error('Speech recognition unavailable');
        },
        async stop() {
            if (this.isNativeAvailable()) {
                try { await getPlugin('SpeechRecognition').stop(); return true; } catch (_) { return false; }
            }
            if (_webSpeechRec) {
                try { _webSpeechRec.stop(); } catch (_) {}
                _webSpeechRec = null;
                return true;
            }
            return false;
        },
        async addListener(eventName, cb) {
            if (!this.isNativeAvailable() || typeof cb !== 'function') return null;
            try { return await getPlugin('SpeechRecognition').addListener(eventName, cb); } catch (_) { return null; }
        }
    };

    /* ========================================================================
     * 24. Camera Preview (@capgo/camera-preview)
     * ====================================================================== */
    const cameraPreview = {
        isAvailable() { return isNative() && hasPlugin('CameraPreview'); },
        async start(options) {
            if (!this.isAvailable()) return false;
            try { await getPlugin('CameraPreview').start(options || { position: 'rear' }); return true; } catch (_) { return false; }
        },
        async stop() {
            if (!this.isAvailable()) return false;
            try { await getPlugin('CameraPreview').stop(); return true; } catch (_) { return false; }
        },
        async capture(options) {
            if (!this.isAvailable()) return null;
            try { return await getPlugin('CameraPreview').capture(options || { quality: 85 }); } catch (_) { return null; }
        },
        async flip() {
            if (!this.isAvailable()) return false;
            try { await getPlugin('CameraPreview').flip(); return true; } catch (_) { return false; }
        },
        async setFlashMode(options) {
            if (!this.isAvailable()) return false;
            try { await getPlugin('CameraPreview').setFlashMode(options); return true; } catch (_) { return false; }
        }
    };

    /* ========================================================================
     * 25. Alternate App Icon (@capawesome/capacitor-app-icon)
     *     Exact AndroidManifest.xml aliases: AppIconDefault (enabled), Dark, Emerald, Crimson
     * ====================================================================== */
    const appIcon = {
        PRESETS: ['Default', 'Dark', 'Emerald', 'Crimson'],
        ALIASES: Object.freeze({ Default: 'AppIconDefault', Dark: 'Dark', Emerald: 'Emerald', Crimson: 'Crimson' }),
        isAvailable() { return isNative() && hasPlugin('AppIcon'); },
        async isSupported() {
            if (!this.isAvailable()) return { available: false };
            try { return await getPlugin('AppIcon').isAvailable(); } catch (_) { return { available: false }; }
        },
        async getCurrentIcon() {
            if (!this.isAvailable()) return { icon: null };
            try { return await getPlugin('AppIcon').getCurrentIcon(); } catch (_) { return { icon: null }; }
        },
        async setIcon(icon, relaunch = true) {
            if (!this.isAvailable() || !icon) return false;
            try {
                if (icon === 'Default' || icon === 'AppIconDefault') {
                    await getPlugin('AppIcon').resetIcon({ relaunch: Boolean(relaunch) });
                } else {
                    await getPlugin('AppIcon').setIcon({ icon: String(icon), relaunch: Boolean(relaunch) });
                }
                return true;
            } catch (_) {
                return false;
            }
        },
        async resetIcon(relaunch = true) {
            if (!this.isAvailable()) return false;
            try { await getPlugin('AppIcon').resetIcon({ relaunch: Boolean(relaunch) }); return true; } catch (_) { return false; }
        }
    };

    /* ========================================================================
     * 25b. Deep Links (@capacitor/app)
     * ====================================================================== */
    const deepLinks = {
        isAvailable() { return isNative() && hasPlugin('App'); },
        async getLaunchUrl() {
            if (!this.isAvailable()) return null;
            try {
                const res = await getPlugin('App').getLaunchUrl();
                return res?.url || null;
            } catch (_) {
                return null;
            }
        },
        async onUrlOpen(cb) {
            if (!this.isAvailable() || typeof cb !== 'function') return null;
            try {
                return await getPlugin('App').addListener('appUrlOpen', (ev) => {
                    if (ev?.url) cb(String(ev.url));
                });
            } catch (_) {
                return null;
            }
        },
        async onAppStateChange(cb) {
            if (!this.isAvailable() || typeof cb !== 'function') return null;
            try { return await getPlugin('App').addListener('appStateChange', cb); } catch (_) { return null; }
        },
        async minimizeApp() {
            if (!this.isAvailable()) return false;
            try { await getPlugin('App').minimizeApp(); return true; } catch (_) { return false; }
        }
    };

    /* ========================================================================
     * 26. Splash Screen (@capacitor/splash-screen)
     * ====================================================================== */
    let _splashHidden = false;
    const splashScreen = {
        isAvailable() { return isNative() && hasPlugin('SplashScreen'); },
        async hide(options) {
            if (_splashHidden) return true;
            _splashHidden = true;
            if (!this.isAvailable()) return false;
            try {
                await getPlugin('SplashScreen').hide(Object.assign({ fadeOutDuration: 200 }, options || {}));
                return true;
            } catch (_) {
                return false;
            }
        },
        async show(options) {
            if (!this.isAvailable()) return false;
            _splashHidden = false;
            try {
                await getPlugin('SplashScreen').show(options || {});
                return true;
            } catch (_) {
                return false;
            }
        }
    };

    /* ========================================================================
     * 27. Filesystem helper (@capacitor/filesystem)
     * ====================================================================== */
    const filesystem = {
        isAvailable() { return isNative() && hasPlugin('Filesystem'); },
        async writeCacheFile(path, base64Data) {
            if (!this.isAvailable() || !path || !base64Data) return null;
            try {
                const res = await getPlugin('Filesystem').writeFile({
                    path: String(path),
                    data: String(base64Data),
                    directory: 'CACHE',
                    recursive: true
                });
                return res?.uri || null;
            } catch (_) {
                return null;
            }
        },
        async getCacheUri(path) {
            if (!this.isAvailable() || !path) return null;
            try {
                const res = await getPlugin('Filesystem').getUri({ path: String(path), directory: 'CACHE' });
                return res?.uri || null;
            } catch (_) {
                return null;
            }
        }
    };

    /* ========================================================================
     * 27b. Unified Native Media Download Helper (Android Filesystem.downloadFile
     *      + optional Gallery save + Open/Share toast actions + Web fallback)
     * ====================================================================== */
    const _activeMediaDownloads = new Set();

    function _sanitizeMediaExt(rawExt, mimeType, isVideoFallback) {
        const clean = String(rawExt || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        const allowed = ['mp4', 'mov', 'webm', 'mkv', 'm4v', 'avi', '3gp', 'jpg', 'jpeg', 'png', 'webp', 'gif'];
        if (clean && allowed.indexOf(clean) !== -1) return clean;
        const mime = String(mimeType || '').toLowerCase();
        if (mime.indexOf('webm') !== -1) return 'webm';
        if (mime.indexOf('quicktime') !== -1) return 'mov';
        if (mime.indexOf('matroska') !== -1 || mime.indexOf('mkv') !== -1) return 'mkv';
        if (mime.indexOf('x-m4v') !== -1) return 'm4v';
        if (mime.indexOf('video/') === 0) return 'mp4';
        if (mime.indexOf('png') !== -1) return 'png';
        if (mime.indexOf('webp') !== -1) return 'webp';
        if (mime.indexOf('gif') !== -1) return 'gif';
        if (mime.indexOf('jpeg') !== -1 || mime.indexOf('jpg') !== -1) return 'jpg';
        return isVideoFallback ? 'mp4' : 'jpg';
    }

    function _inferMimeType(filename, explicitMime, isVideoFallback) {
        const exp = String(explicitMime || '').trim().toLowerCase();
        if (exp && exp.indexOf('/') !== -1 && exp !== 'application/octet-stream') return exp;
        const m = String(filename || '').toLowerCase().match(/\.([a-z0-9]{1,8})$/);
        const ext = m ? m[1] : '';
        const map = {
            mp4: 'video/mp4',
            m4v: 'video/x-m4v',
            mov: 'video/quicktime',
            webm: 'video/webm',
            mkv: 'video/x-matroska',
            avi: 'video/x-msvideo',
            '3gp': 'video/3gpp',
            jpg: 'image/jpeg',
            jpeg: 'image/jpeg',
            png: 'image/png',
            webp: 'image/webp',
            gif: 'image/gif'
        };
        if (ext && map[ext]) return map[ext];
        return isVideoFallback ? 'video/mp4' : 'application/octet-stream';
    }

    function _buildSafeMediaFilename(filename, url, mimeType) {
        const isVideo = String(mimeType || '').toLowerCase().indexOf('video/') === 0 || !mimeType;
        let candidate = String(filename || '').trim();
        if (!candidate && url && !/^blob:|^data:/i.test(String(url))) {
            try {
                const parsed = new URL(String(url));
                const seg = (parsed.pathname || '').split('/').pop() || '';
                const decoded = decodeURIComponent(seg);
                if (decoded && decoded !== 'files' && decoded.indexOf('.') !== -1) {
                    candidate = decoded;
                }
            } catch (_) {}
        }
        // Strip query string / hash / illegal path characters
        candidate = candidate.split('?')[0].split('#')[0];
        try { candidate = decodeURIComponent(candidate); } catch (_) {}
        candidate = candidate
            .replace(/[\x00-\x1f\x7f]/g, '')
            .replace(/[/\\:*?"<>|]/g, '_')
            .replace(/\s+/g, '-')
            .replace(/^\.+/, '')
            .trim();

        const extMatch = candidate.match(/^(.*?)\.([a-zA-Z0-9]{1,8})$/);
        let stem = extMatch ? extMatch[1] : candidate;
        let ext = extMatch ? _sanitizeMediaExt(extMatch[2], mimeType, isVideo) : _sanitizeMediaExt('', mimeType, isVideo);
        if (!stem || stem === 'orion-download' || stem === 'files') {
            stem = (isVideo ? 'orion-video-' : 'orion-media-') + Date.now();
        }
        if (stem.length > 80) stem = stem.slice(0, 80);
        return stem + '.' + ext;
    }

    function _blobToBase64(blob) {
        return new Promise((resolve, reject) => {
            const fr = new FileReader();
            fr.onload = () => {
                const s = String(fr.result || '');
                const idx = s.indexOf(',');
                resolve(idx >= 0 ? s.slice(idx + 1) : s);
            };
            fr.onerror = () => reject(fr.error || new Error('FileReader failed'));
            fr.readAsDataURL(blob);
        });
    }

    function _normalizeShareUri(pathOrUri) {
        const s = String(pathOrUri || '').trim();
        if (!s) return '';
        if (/^(?:file|content):\/\//i.test(s)) return s;
        if (s.charAt(0) === '/') return 'file://' + s;
        return s;
    }

    function _showDownloadToast(message, type, actions, durationMs) {
        const container = typeof document !== 'undefined' ? document.getElementById('notification-container') : null;
        if (!container) return { dismiss: () => {} };

        const toast = document.createElement('div');
        toast.className = 'notification ' + (type || 'info') + ' orion-download-toast';

        const textSpan = document.createElement('span');
        textSpan.className = 'orion-download-toast-text';
        textSpan.textContent = String(message || '');
        toast.appendChild(textSpan);

        let removed = false;
        let timerId = null;
        const dismiss = () => {
            if (removed) return;
            removed = true;
            if (timerId) { clearTimeout(timerId); timerId = null; }
            toast.classList.add('fade-out');
            toast.addEventListener('animationend', () => { try { toast.remove(); } catch (_) {} }, { once: true });
            setTimeout(() => { try { if (toast.isConnected) toast.remove(); } catch (_) {} }, 600);
        };

        if (Array.isArray(actions) && actions.length > 0) {
            const actRow = document.createElement('div');
            actRow.className = 'orion-download-toast-actions';
            actions.forEach((act) => {
                if (!act || !act.label) return;
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'orion-download-toast-btn';
                btn.textContent = String(act.label);
                btn.addEventListener('click', (ev) => {
                    ev.preventDefault();
                    ev.stopPropagation();
                    dismiss();
                    try { act.onClick && act.onClick(); } catch (_) {}
                });
                actRow.appendChild(btn);
            });
            toast.appendChild(actRow);
        }

        toast.addEventListener('click', dismiss);
        container.appendChild(toast);

        const ttl = Number(durationMs) > 0 ? Number(durationMs) : (actions && actions.length ? 7500 : 4000);
        if (ttl > 0 && ttl < 600000) {
            timerId = setTimeout(dismiss, ttl);
        }
        return { dismiss };
    }

    function _setDownloadButtonBusy(btn, busy) {
        if (!btn) return;
        try {
            if (busy) {
                btn.disabled = true;
                btn.classList.add('is-downloading');
                btn.setAttribute('aria-busy', 'true');
            } else {
                btn.disabled = false;
                btn.classList.remove('is-downloading');
                btn.removeAttribute('aria-busy');
            }
        } catch (_) {}
    }

    function extractGoogleDriveFileId(rawUrl) {
        const s = String(rawUrl || '').trim();
        if (!s) return null;
        // 1. googleapis.com/drive/v3/files/<ID>
        let m = s.match(/googleapis\.com\/drive\/v\d+\/files\/([a-zA-Z0-9_-]{10,})/i);
        if (m) return m[1];
        // 2. drive.google.com/file/d/<ID>/...
        m = s.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]{10,})/i);
        if (m) return m[1];
        // 3. drive.google.com/uc?...id=<ID> or drive.usercontent.google.com/download?...id=<ID>
        if (/drive\.(?:usercontent\.)?google\.com/i.test(s)) {
            m = s.match(/[?&]id=([a-zA-Z0-9_-]{10,})/i);
            if (m) return m[1];
        }
        // 4. lh*.googleusercontent.com/d/<ID>
        m = s.match(/lh\d+\.googleusercontent\.com\/d\/([a-zA-Z0-9_-]{10,})/i);
        if (m) return m[1];
        // 5. Orion Worker /download-file/<ID>
        m = s.match(/\/download-file\/([a-zA-Z0-9_-]{10,})/i);
        if (m) return m[1];
        // 6. Delegate to window.extractDriveFileId if available
        if (typeof window.extractDriveFileId === 'function') {
            try {
                const extId = window.extractDriveFileId(s);
                if (extId) return extId;
            } catch (_) {}
        }
        return null;
    }

    function normalizeDriveDownloadUrl(rawUrl) {
        const s = String(rawUrl || '').trim();
        if (!s || /^blob:|^data:/i.test(s)) return s;
        const fileId = extractGoogleDriveFileId(s);
        if (fileId) {
            return 'https://drive.usercontent.google.com/download?id=' + encodeURIComponent(fileId) + '&export=download&confirm=t';
        }
        return s;
    }

    function isGoogleDriveUrl(rawUrl) {
        const s = String(rawUrl || '').trim();
        if (!s) return false;
        return Boolean(
            extractGoogleDriveFileId(s)
            || /drive\.usercontent\.google\.com|drive\.google\.com|googleapis\.com\/drive|lh\d+\.googleusercontent\.com/i.test(s)
        );
    }

    function _triggerDirectAnchorDownload(url) {
        try {
            const a = document.createElement('a');
            a.href = url;
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            a.style.display = 'none';
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            return true;
        } catch (_) {
            try {
                window.open(url, '_blank', 'noopener,noreferrer');
                return true;
            } catch (__) {
                return false;
            }
        }
    }

    async function _openNativeDownloadFallback(url) {
        try { suppressNextLock(15000); } catch (_) {}
        if (browser.isAvailable()) {
            try {
                const opened = await browser.open(url);
                if (opened) return true;
            } catch (_) {}
        }
        try {
            window.open(url, '_system');
            return true;
        } catch (_) {}
        return _triggerDirectAnchorDownload(url);
    }

    function _resolveRemoteUrl(rawUrl, fallbackRemoteUrl) {
        const u = String(rawUrl || '').trim();
        const fb = String(fallbackRemoteUrl || '').trim();
        const chosen = (u && !/^blob:/i.test(u)) ? u : (fb && !/^blob:/i.test(fb) ? fb : u);
        if (!chosen) return '';
        if (/^blob:|^data:/i.test(chosen)) return chosen;
        return normalizeDriveDownloadUrl(chosen);
    }

    async function _trySaveToGalleryAlbum(localUri, safeFilename, isVideo) {
        if (!media.isAvailable() || !localUri) return false;
        const plugin = getPlugin('Media');
        if (!plugin) return false;
        try {
            suppressNextLock(15000);
            let albumIdentifier = '';
            try {
                const albumsRes = await plugin.getAlbums();
                const list = Array.isArray(albumsRes && albumsRes.albums) ? albumsRes.albums : [];
                const found = list.find((a) => String(a && a.name || '').toLowerCase() === 'orion');
                if (found && found.identifier) albumIdentifier = found.identifier;
                if (!albumIdentifier && typeof plugin.createAlbum === 'function') {
                    await plugin.createAlbum({ name: 'Orion' });
                    const refreshed = await plugin.getAlbums();
                    const list2 = Array.isArray(refreshed && refreshed.albums) ? refreshed.albums : [];
                    const found2 = list2.find((a) => String(a && a.name || '').toLowerCase() === 'orion');
                    if (found2 && found2.identifier) albumIdentifier = found2.identifier;
                }
            } catch (_) {}
            if (!albumIdentifier) return false;
            const fileNameNoExt = String(safeFilename || '').replace(/\.[^.]+$/, '') || ('orion-' + Date.now());
            const payload = {
                path: String(localUri),
                albumIdentifier: albumIdentifier,
                fileName: fileNameNoExt
            };
            suppressNextLock(15000);
            const res = isVideo ? await plugin.saveVideo(payload) : await plugin.savePhoto(payload);
            return Boolean(res);
        } catch (err) {
            console.warn('[Orion.native] Gallery save skipped (falling back to Documents/Orion):', err);
            return false;
        }
    }

    async function downloadMedia(options) {
        const opts = options || {};
        const rawUrl = String(opts.url || '').trim();
        const resolvedUrl = _resolveRemoteUrl(rawUrl, opts.remoteUrl);
        if (!resolvedUrl) {
            _showDownloadToast("Couldn't download video. Please try again.", 'error');
            return { ok: false, error: 'Missing media URL' };
        }

        const isVideoHint = String(opts.mimeType || '').toLowerCase().indexOf('video/') === 0
            || !opts.mimeType
            || /\.(mp4|mov|webm|mkv|m4v|avi|3gp)(?:[?#]|$)/i.test(resolvedUrl)
            || /\.(mp4|mov|webm|mkv|m4v|avi|3gp)(?:[?#]|$)/i.test(String(opts.filename || ''));
        const safeFilename = _buildSafeMediaFilename(opts.filename, resolvedUrl, opts.mimeType || (isVideoHint ? 'video/mp4' : ''));
        const resolvedMime = _inferMimeType(safeFilename, opts.mimeType, isVideoHint);
        const isVideo = resolvedMime.indexOf('video/') === 0;
        const lockKey = resolvedUrl + '|' + safeFilename;
        const buttonEl = opts.buttonEl || null;

        if (_activeMediaDownloads.has(lockKey)) {
            return { ok: true, method: 'in_progress', url: resolvedUrl };
        }
        _activeMediaDownloads.add(lockKey);
        _setDownloadButtonBusy(buttonEl, true);

        const labelWord = isVideo ? 'video' : 'media';
        const progressToast = _showDownloadToast('Downloading ' + labelWord + '...', 'info', null, 120000);

        try {
            if (isNative() && hasPlugin('Filesystem')) {
                const fsPlugin = getPlugin('Filesystem');
                const destPath = 'Orion/' + safeFilename;
                let savedUri = '';

                try {
                    if (/^https?:\/\//i.test(resolvedUrl)) {
                        const dlRes = await fsPlugin.downloadFile({
                            url: resolvedUrl,
                            path: destPath,
                            directory: 'DOCUMENTS',
                            recursive: true
                        });
                        savedUri = (dlRes && dlRes.path) ? String(dlRes.path) : '';

                        // Validate downloaded video isn't a tiny HTML error/redirect page
                        if (isVideo && typeof fsPlugin.stat === 'function') {
                            try {
                                const st = await fsPlugin.stat({ path: destPath, directory: 'DOCUMENTS' });
                                if (st && typeof st.size === 'number' && st.size < 4096) {
                                    throw new Error('Downloaded video file too small (' + st.size + ' bytes)');
                                }
                            } catch (statErr) {
                                if (statErr && String(statErr.message || '').indexOf('too small') !== -1) {
                                    try { await fsPlugin.deleteFile({ path: destPath, directory: 'DOCUMENTS' }); } catch (_) {}
                                    throw statErr;
                                }
                            }
                        }
                    } else if (/^(?:blob|data):/i.test(resolvedUrl)) {
                        const resp = await fetch(resolvedUrl);
                        if (!resp.ok) throw new Error('Local blob read failed: HTTP ' + resp.status);
                        const blob = await resp.blob();
                        const b64 = await _blobToBase64(blob);
                        const wrRes = await fsPlugin.writeFile({
                            path: destPath,
                            data: b64,
                            directory: 'DOCUMENTS',
                            recursive: true
                        });
                        savedUri = (wrRes && wrRes.uri) ? String(wrRes.uri) : '';
                    } else {
                        throw new Error('Unsupported media URL scheme');
                    }

                    if (!savedUri && typeof fsPlugin.getUri === 'function') {
                        try {
                            const uriRes = await fsPlugin.getUri({ path: destPath, directory: 'DOCUMENTS' });
                            if (uriRes && uriRes.uri) savedUri = String(uriRes.uri);
                        } catch (_) {}
                    }
                    if (!savedUri) {
                        throw new Error('Download completed without a file path');
                    }
                } catch (nativeDlErr) {
                    console.warn('[Orion.native] Native downloadFile failed, falling back to system browser/download manager:', nativeDlErr);
                    if (/^https?:\/\//i.test(resolvedUrl)) {
                        await _openNativeDownloadFallback(resolvedUrl);
                        progressToast.dismiss();
                        _showDownloadToast('Opening ' + labelWord + ' download in browser', 'info');
                        return { ok: true, method: 'fallback', url: resolvedUrl };
                    }
                    throw nativeDlErr;
                }

                // Best-effort save to Gallery/Movies album via @capacitor-community/media
                await _trySaveToGalleryAlbum(savedUri, safeFilename, isVideo);

                progressToast.dismiss();
                haptics.impact('light').catch(() => {});

                const shareUri = _normalizeShareUri(savedUri);
                const actions = [];
                if (fileOpener.isAvailable()) {
                    actions.push({
                        label: 'Open',
                        onClick: async () => {
                            suppressNextLock(15000);
                            const ok = await fileOpener.open({
                                filePath: savedUri,
                                contentType: resolvedMime,
                                openWithDefault: true
                            });
                            if (!ok) {
                                _showDownloadToast('No app found to open this ' + labelWord + '.', 'error');
                            }
                        }
                    });
                }
                if (share.isAvailable()) {
                    actions.push({
                        label: 'Share',
                        onClick: async () => {
                            suppressNextLock(15000);
                            try {
                                await share.share({
                                    title: safeFilename,
                                    url: shareUri,
                                    files: [shareUri],
                                    dialogTitle: 'Share ' + labelWord
                                });
                            } catch (_) {
                                try {
                                    await share.share({
                                        title: safeFilename,
                                        url: shareUri,
                                        dialogTitle: 'Share ' + labelWord
                                    });
                                } catch (__) {}
                            }
                        }
                    });
                }

                _showDownloadToast(
                    (isVideo ? 'Video' : 'File') + ' saved to Documents/Orion',
                    'success',
                    actions,
                    8000
                );
                return { ok: true, method: 'native', path: savedUri, url: resolvedUrl };
            }

            // Desktop / Mobile Web flow
            if (/^(?:blob|data):/i.test(resolvedUrl)) {
                const a = document.createElement('a');
                a.href = resolvedUrl;
                a.download = safeFilename;
                a.style.display = 'none';
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                progressToast.dismiss();
                _showDownloadToast('Download started', 'success');
                return { ok: true, method: 'direct', url: resolvedUrl };
            }

            // Skip fetch() completely for cross-origin Google Drive URLs (prevents CORS TypeError in console)
            if (isGoogleDriveUrl(resolvedUrl) || isGoogleDriveUrl(rawUrl)) {
                _triggerDirectAnchorDownload(resolvedUrl);
                progressToast.dismiss();
                _showDownloadToast('Download started', 'success');
                return { ok: true, method: 'direct', url: resolvedUrl };
            }

            try {
                const resp = await fetch(resolvedUrl, { mode: 'cors' });
                if (!resp.ok) throw new Error('HTTP ' + resp.status);
                const blob = await resp.blob();
                const objUrl = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = objUrl;
                a.download = safeFilename;
                a.style.display = 'none';
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                setTimeout(() => { try { URL.revokeObjectURL(objUrl); } catch (_) {} }, 5000);
                progressToast.dismiss();
                _showDownloadToast('Download started', 'success');
                return { ok: true, method: 'fetch', url: resolvedUrl };
            } catch (webErr) {
                console.warn('[Orion.native] Web fetch download blocked/failed, using direct fallback:', webErr);
                _triggerDirectAnchorDownload(resolvedUrl);
                progressToast.dismiss();
                _showDownloadToast('Download started', 'info');
                return { ok: true, method: 'fallback', url: resolvedUrl };
            }
        } catch (err) {
            progressToast.dismiss();
            console.warn('[Orion.native] downloadMedia failed:', err);
            if (/^https?:\/\//i.test(resolvedUrl)) {
                if (isNative()) await _openNativeDownloadFallback(resolvedUrl);
                else _triggerDirectAnchorDownload(resolvedUrl);
                _showDownloadToast('Download started', 'info');
                return { ok: true, method: 'fallback', url: resolvedUrl };
            }
            _showDownloadToast("Couldn't download " + labelWord + '. Please try again.', 'error');
            return { ok: false, error: (err && err.message) ? err.message : String(err) };
        } finally {
            _activeMediaDownloads.delete(lockKey);
            _setDownloadButtonBusy(buttonEl, false);
        }
    }

    /* ========================================================================
     * 28. File Picker (@capawesome/capacitor-file-picker)
     * ====================================================================== */
    const filePicker = {
        isAvailable() { return isNative() && hasPlugin('FilePicker'); },
        async pickFiles(options) {
            if (!this.isAvailable()) return { files: [] };
            try {
                suppressNextLock(30000);
                return await getPlugin('FilePicker').pickFiles(Object.assign({ limit: 1, readData: false }, options || {}));
            } catch (_) {
                return { files: [] };
            }
        },
        async pickImages(options) {
            if (!this.isAvailable()) return { files: [] };
            try {
                suppressNextLock(30000);
                return await getPlugin('FilePicker').pickImages(Object.assign({ limit: 1, readData: false }, options || {}));
            } catch (_) {
                return { files: [] };
            }
        }
    };

    /* ========================================================================
     * 29. Voice Recorder (capacitor-voice-recorder)
     * ====================================================================== */
    const voiceRecorder = {
        isAvailable() { return isNative() && hasPlugin('VoiceRecorder'); },
        async canRecord() {
            if (!this.isAvailable()) return { value: Boolean(typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined') };
            try { return await getPlugin('VoiceRecorder').canDeviceVoiceRecord(); } catch (_) { return { value: false }; }
        },
        async requestPermissions() {
            if (!this.isAvailable()) return { value: false };
            try {
                suppressNextLock(15000);
                return await getPlugin('VoiceRecorder').requestAudioRecordingPermission();
            } catch (_) {
                return { value: false };
            }
        },
        async start() {
            if (!this.isAvailable()) return { value: false };
            try { return await getPlugin('VoiceRecorder').startRecording(); } catch (_) { return { value: false }; }
        },
        async pause() {
            if (!this.isAvailable()) return { value: false };
            try { return await getPlugin('VoiceRecorder').pauseRecording(); } catch (_) { return { value: false }; }
        },
        async resume() {
            if (!this.isAvailable()) return { value: false };
            try { return await getPlugin('VoiceRecorder').resumeRecording(); } catch (_) { return { value: false }; }
        },
        async stop() {
            if (!this.isAvailable()) return null;
            try { return await getPlugin('VoiceRecorder').stopRecording(); } catch (_) { return null; }
        },
        async getStatus() {
            if (!this.isAvailable()) return { status: 'NONE' };
            try { return await getPlugin('VoiceRecorder').getCurrentStatus(); } catch (_) { return { status: 'NONE' }; }
        }
    };

    /* ========================================================================
     * 30. Barcode Scanning (@capacitor-mlkit/barcode-scanning)
     * ====================================================================== */
    const barcodeScanning = {
        isAvailable() { return isNative() && hasPlugin('BarcodeScanner'); },
        async isModuleAvailable() {
            if (!this.isAvailable()) return { available: false };
            try { return await getPlugin('BarcodeScanner').isGoogleBarcodeScannerModuleAvailable(); } catch (_) { return { available: false }; }
        },
        async installModule() {
            if (!this.isAvailable()) return false;
            try { await getPlugin('BarcodeScanner').installGoogleBarcodeScannerModule(); return true; } catch (_) { return false; }
        },
        async scan(options) {
            if (!this.isAvailable()) return { barcodes: [] };
            try {
                suppressNextLock(30000);
                return await getPlugin('BarcodeScanner').scan(Object.assign({ formats: ['QR_CODE'] }, options || {}));
            } catch (_) {
                return { barcodes: [] };
            }
        }
    };

    /* ========================================================================
     * 31. Screen Brightness (@capawesome/capacitor-screen-brightness)
     * ====================================================================== */
    const screenBrightness = {
        isAvailable() { return isNative() && hasPlugin('ScreenBrightness'); },
        async getBrightness() {
            if (!this.isAvailable()) return { brightness: -1 };
            try { return await getPlugin('ScreenBrightness').getBrightness(); } catch (_) { return { brightness: -1 }; }
        },
        async setBrightness(brightness) {
            if (!this.isAvailable()) return false;
            const val = Number(brightness);
            if (!Number.isFinite(val)) return false;
            if (val < 0) return this.resetBrightness();
            try {
                await getPlugin('ScreenBrightness').setBrightness({ brightness: Math.max(0.05, Math.min(1, val)) });
                return true;
            } catch (_) {
                return false;
            }
        },
        async resetBrightness() {
            if (!this.isAvailable()) return false;
            try {
                await getPlugin('ScreenBrightness').resetBrightness();
                return true;
            } catch (_) {
                return false;
            }
        }
    };

    /* ========================================================================
     * 32. Motion / Accelerometer (@capacitor/motion — DeviceMotionEvent on Android WebView)
     * ====================================================================== */
    const motion = {
        isAvailable() {
            return Boolean(hasPlugin('Motion') || (typeof window !== 'undefined' && 'DeviceMotionEvent' in window));
        },
        async addAccelListener(cb) {
            if (typeof cb !== 'function') return null;
            if (hasPlugin('Motion')) {
                try { return await getPlugin('Motion').addListener('accel', cb); } catch (_) {}
            }
            if (typeof window !== 'undefined' && 'DeviceMotionEvent' in window) {
                const handler = (ev) => {
                    const a = ev.accelerationIncludingGravity || ev.acceleration;
                    if (!a) return;
                    cb({
                        accelerationIncludingGravity: {
                            x: Number(a.x) || 0,
                            y: Number(a.y) || 0,
                            z: Number(a.z) || 0
                        },
                        acceleration: {
                            x: Number(ev.acceleration?.x) || 0,
                            y: Number(ev.acceleration?.y) || 0,
                            z: Number(ev.acceleration?.z) || 0
                        },
                        interval: Number(ev.interval) || 16
                    });
                };
                window.addEventListener('devicemotion', handler, { passive: true });
                return { remove: () => window.removeEventListener('devicemotion', handler) };
            }
            return null;
        }
    };

    /* ========================================================================
     * 33. Text-to-Speech (@capacitor-community/text-to-speech + Web fallback)
     * ====================================================================== */
    const textToSpeech = {
        isAvailable() { return (isNative() && hasPlugin('TextToSpeech')) || (typeof window !== 'undefined' && 'speechSynthesis' in window); },
        async getSupportedLanguages() {
            if (isNative() && hasPlugin('TextToSpeech')) {
                try { return await getPlugin('TextToSpeech').getSupportedLanguages(); } catch (_) {}
            }
            return { languages: [] };
        },
        async speak(options) {
            if (!options?.text) return false;
            const text = String(options.text);
            const lang = options.lang || (typeof navigator !== 'undefined' && navigator.language) || 'en-US';
            const rate = Number.isFinite(Number(options.rate)) ? Number(options.rate) : 1.0;
            if (isNative() && hasPlugin('TextToSpeech')) {
                try {
                    await getPlugin('TextToSpeech').speak({
                        text,
                        lang,
                        rate,
                        pitch: 1.0,
                        volume: 1.0,
                        category: 'ambient',
                        queueStrategy: 0
                    });
                    return true;
                } catch (_) {}
            }
            if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
                return new Promise((resolve) => {
                    try {
                        window.speechSynthesis.cancel();
                        const u = new SpeechSynthesisUtterance(text);
                        u.lang = lang;
                        u.rate = rate;
                        u.onend = () => resolve(true);
                        u.onerror = () => resolve(false);
                        window.speechSynthesis.speak(u);
                    } catch (_) {
                        resolve(false);
                    }
                });
            }
            return false;
        },
        async stop() {
            if (isNative() && hasPlugin('TextToSpeech')) {
                try { await getPlugin('TextToSpeech').stop(); return true; } catch (_) {}
            }
            try { window.speechSynthesis?.cancel?.(); return true; } catch (_) { return false; }
        }
    };

    /* ========================================================================
     * 34. On-Device Translation (@capacitor-mlkit/translation)
     * ====================================================================== */
    const translation = {
        isAvailable() { return isNative() && hasPlugin('Translation'); },
        async getDownloadedModels() {
            if (!this.isAvailable()) return { languages: [] };
            try { return await getPlugin('Translation').getDownloadedModels(); } catch (_) { return { languages: [] }; }
        },
        async downloadModel(language) {
            if (!this.isAvailable() || !language) return false;
            try { await getPlugin('Translation').downloadModel({ language: String(language) }); return true; } catch (_) { return false; }
        },
        async deleteDownloadedModel(language) {
            if (!this.isAvailable() || !language) return false;
            try { await getPlugin('Translation').deleteDownloadedModel({ language: String(language) }); return true; } catch (_) { return false; }
        },
        async translate(options) {
            if (!this.isAvailable() || !options?.text) return null;
            try {
                return await getPlugin('Translation').translate({
                    text: String(options.text),
                    sourceLanguage: String(options.sourceLanguage || 'en'),
                    targetLanguage: String(options.targetLanguage || 'en')
                });
            } catch (_) {
                return null;
            }
        }
    };

    /* ========================================================================
     * 35. On-Device OCR Text Recognition (@capacitor-mlkit/text-recognition)
     * ====================================================================== */
    const textRecognition = {
        isAvailable() { return isNative() && hasPlugin('TextRecognition'); },
        async processImage(options) {
            if (!this.isAvailable() || !options?.path) return null;
            try {
                return await getPlugin('TextRecognition').processImage({
                    path: String(options.path),
                    script: options.script || 'LATIN'
                });
            } catch (_) {
                return null;
            }
        }
    };

    /* ========================================================================
     * 36. Geolocation (@capacitor/geolocation + Web fallback)
     * ====================================================================== */
    const geolocation = {
        isAvailable() { return (isNative() && hasPlugin('Geolocation')) || Boolean(typeof navigator !== 'undefined' && navigator.geolocation); },
        async requestPermissions() {
            if (isNative() && hasPlugin('Geolocation')) {
                try {
                    suppressNextLock(15000);
                    return await getPlugin('Geolocation').requestPermissions();
                } catch (_) {
                    return { location: 'denied', coarseLocation: 'denied' };
                }
            }
            return { location: 'prompt', coarseLocation: 'prompt' };
        },
        async getCurrentPosition(options) {
            const opts = Object.assign({ enableHighAccuracy: true, timeout: 10000 }, options || {});
            if (isNative() && hasPlugin('Geolocation')) {
                try { return await getPlugin('Geolocation').getCurrentPosition(opts); } catch (err) { throw err; }
            }
            if (typeof navigator !== 'undefined' && navigator.geolocation) {
                return new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve, reject, opts));
            }
            throw new Error('Location unavailable');
        }
    };

    /* ========================================================================
     * 37. Flashlight / Torch (@capawesome/capacitor-torch)
     * ====================================================================== */
    const torch = {
        isAvailable() { return isNative() && hasPlugin('Torch'); },
        async checkAvailable() {
            if (!this.isAvailable()) return { available: false };
            try { return await getPlugin('Torch').isAvailable(); } catch (_) { return { available: false }; }
        },
        async enable() {
            if (!this.isAvailable()) return false;
            try { await getPlugin('Torch').enable(); return true; } catch (_) { return false; }
        },
        async disable() {
            if (!this.isAvailable()) return false;
            try { await getPlugin('Torch').disable(); return true; } catch (_) { return false; }
        }
    };

    /* ========================================================================
     * 30. Unified Runtime Permissions (@capawesome/capacitor-permissions)
     * ====================================================================== */
    const permissions = {
        isAvailable() { return isNative() && hasPlugin('Permissions'); },
        async check(list) {
            const requested = Array.isArray(list) ? list : (list ? [String(list)] : []);
            if (!this.isAvailable() || !requested.length) {
                return { statuses: requested.map((p) => ({ permission: p, state: 'granted' })) };
            }
            try {
                const res = await getPlugin('Permissions').check({ permissions: requested });
                return res && Array.isArray(res.statuses) ? res : { statuses: [] };
            } catch (_) {
                return { statuses: requested.map((p) => ({ permission: p, state: 'unavailable' })) };
            }
        },
        async request(list) {
            const requested = Array.isArray(list) ? list : (list ? [String(list)] : []);
            if (!this.isAvailable() || !requested.length) {
                return { statuses: requested.map((p) => ({ permission: p, state: 'granted' })) };
            }
            try {
                suppressNextLock();
                const res = await getPlugin('Permissions').request({ permissions: requested });
                return res && Array.isArray(res.statuses) ? res : { statuses: [] };
            } catch (_) {
                return { statuses: requested.map((p) => ({ permission: p, state: 'denied' })) };
            }
        },
        async checkBluetooth() {
            if (!this.isAvailable()) return 'unavailable';
            const res = await this.check(['BLUETOOTH']);
            const entry = (res.statuses || []).find((s) => s && s.permission === 'BLUETOOTH');
            return entry?.state || 'unavailable';
        },
        async requestBluetooth() {
            if (!this.isAvailable()) return 'unavailable';
            const res = await this.request(['BLUETOOTH']);
            const entry = (res.statuses || []).find((s) => s && s.permission === 'BLUETOOTH');
            return entry?.state || 'denied';
        }
    };

    bindAppStateTracking();

    window.Orion.native = {
        isNative,
        getPlatform,
        hasPlugin,
        getPlugin,
        isAppInBackground,
        suppressNextLock,
        shouldSuppressLock,
        localNotifications,
        haptics,
        keepAwake,
        shareTarget,
        browser,
        share,
        media,
        statusBar,
        network,
        screenOrientation,
        foregroundService,
        ongoingSession,
        nativeAudio,
        camera,
        fileOpener,
        fileCompressor,
        device,
        clipboard,
        nativeSettings,
        biometric,
        privacyScreen,
        appShortcuts,
        badge,
        speechRecognition,
        cameraPreview,
        appIcon,
        deepLinks,
        splashScreen,
        filesystem,
        extractGoogleDriveFileId,
        normalizeDriveDownloadUrl,
        downloadMedia,
        filePicker,
        voiceRecorder,
        barcodeScanning,
        screenBrightness,
        motion,
        textToSpeech,
        translation,
        textRecognition,
        geolocation,
        torch,
        permissions
    };

    // Strict 5000ms safety timeout so a JS error can never trap the splash screen
    if (splashScreen.isAvailable()) {
        setTimeout(() => { splashScreen.hide({ fadeOutDuration: 200 }).catch(() => {}); }, 5000);
    }

    // Proactively ensure Android notification channels & restore PrivacyScreen preference on native boot
    if (localNotifications.isAvailable()) {
        localNotifications.ensureChannels().catch(() => {});
    }
    if (privacyScreen.isAvailable() && isPrivacyScreenPrefEnabled()) {
        privacyScreen.enable().catch(() => {});
    }
})();
