/* OrionWeb/js/watch-together.js — Discord-style Synchronized YouTube Player for Voice Calls */

import {
    auth,
    db,
    ref,
    set,
    push,
    update,
    remove,
    get,
    onValue,
    serverTimestamp,
    escapeHTML,
    getDisplayName,
    showNotification,
    Orion
} from './config.js';

const VOLUME_STORAGE_KEY = 'orion_wt_volume';
const DRIFT_CHECK_INTERVAL_MS = 3000;
const DRIFT_SEEK_THRESHOLD_SEC = 1.5;
const ERROR_AUTO_SKIP_DELAY_MS = 2000;
const YT_IFRAME_API_SRC = 'https://www.youtube.com/iframe_api';

const wtState = {
    roomId: null,
    roomName: '',
    groupId: null,
    roomUnsub: null,
    data: null,
    isOpen: false,
    isMinimized: false,
    player: null,
    playerReady: false,
    currentLoadedVideoId: null,
    apiPromise: null,
    driftTimer: null,
    progressTimer: null,
    errorSkipTimer: null,
    autoplayCheckTimer: null,
    suppressLocalSync: false,
    isSeekingScrubber: false,
    localVolume: 75,
    localMuted: false,
    needsTapToSync: false,
    lastRemoteUpdatedAt: 0,
    lastEndedVideoId: null,
    lastRenderedQueueSig: ''
};

// Load persisted local volume
try {
    const savedVol = Number(localStorage.getItem(VOLUME_STORAGE_KEY));
    if (Number.isFinite(savedVol) && savedVol >= 0 && savedVol <= 100) {
        wtState.localVolume = Math.round(savedVol);
    }
} catch (_) {}

function getMyUid() {
    return auth?.currentUser?.uid || null;
}

function getMyName() {
    const profile = window.currentUserData || {};
    return getDisplayName(profile) || auth?.currentUser?.displayName || auth?.currentUser?.email?.split('@')[0] || 'User';
}

function isGlobalAdminUser() {
    try {
        if (typeof window.isGlobalAdmin === 'function') {
            return Boolean(window.isGlobalAdmin());
        }
    } catch (_) {}
    const u = window.currentUserData || {};
    return Boolean(u.role === 'admin' || u.isAdmin === true || String(u.isAdmin).toLowerCase() === 'true');
}

function isGroupCreatorOrAdmin(groupId) {
    if (!groupId) return false;
    const myUid = getMyUid();
    if (!myUid) return false;
    if (isGlobalAdminUser()) return true;
    try {
        const chatData = window.allChatsStore?.get?.(groupId) || window.Orion?.state?.currentChatData;
        if (chatData && (chatData.creatorId === myUid || chatData.owner === myUid || chatData.createdBy === myUid)) {
            return true;
        }
    } catch (_) {}
    return false;
}

function canToggleHostLock() {
    const myUid = getMyUid();
    if (!myUid || !wtState.data) return false;
    if (wtState.data.hostUid === myUid) return true;
    if (isGlobalAdminUser()) return true;
    if (wtState.groupId && isGroupCreatorOrAdmin(wtState.groupId)) return true;
    return false;
}

function getLeadInfo() {
    const data = wtState.data || {};
    const cur = data.active ? data.currentVideo : null;
    const leadUid = cur?.addedByUid || data.hostUid || null;
    const leadName = cur?.addedByName || data.hostName || 'Host';
    return { leadUid, leadName };
}

function isLeadUser() {
    const myUid = getMyUid();
    if (!myUid || !wtState.roomId) return false;
    const { leadUid } = getLeadInfo();
    if (!leadUid) return true;
    return leadUid === myUid;
}

function canControlPlayback() {
    const myUid = getMyUid();
    if (!myUid || !wtState.roomId) return false;
    if (!wtState.data?.currentVideo) return true;
    return isLeadUser() || isHostUser() && wtState.data.currentVideo?.addedByUid === undefined;
}

function isHostUser() {
    const myUid = getMyUid();
    return Boolean(myUid && wtState.data && wtState.data.hostUid === myUid);
}

function getSortedQueue(queueObj) {
    if (!queueObj || typeof queueObj !== 'object') return [];
    return Object.entries(queueObj)
        .filter(([, item]) => item && item.videoId)
        .map(([id, item]) => ({ id, ...item }))
        .sort((a, b) => Number(a.addedAt || 0) - Number(b.addedAt || 0));
}

function getServerNowMs() {
    return Date.now() + Number(window.serverTimeOffset || 0);
}

function computeTargetTime(stateData) {
    if (!stateData || !stateData.currentVideo) return 0;
    const basePos = Number(stateData.position || 0);
    if (!Number.isFinite(basePos) || basePos < 0) return 0;
    if (!stateData.isPlaying) return basePos;
    const updatedAt = Number(stateData.updatedAt || 0);
    if (!updatedAt) return basePos;
    const elapsedSec = Math.max(0, (getServerNowMs() - updatedAt) / 1000);
    return basePos + elapsedSec;
}

function formatTime(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const rem = s % 60;
    if (h > 0) {
        return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
    }
    return `${m}:${String(rem).padStart(2, '0')}`;
}

/* ===========================
 * YouTube URL Parser & Metadata
 * =========================== */

export function parseYouTubeVideoId(input) {
    if (!input) return null;
    const raw = String(input).trim();
    if (/^[a-zA-Z0-9_-]{11}$/.test(raw)) {
        return raw;
    }

    let urlStr = raw;
    if (!/^https?:\/\//i.test(urlStr) && /(?:youtube\.com|youtu\.be)/i.test(urlStr)) {
        urlStr = 'https://' + urlStr;
    }

    try {
        const parsed = new URL(urlStr);
        const host = parsed.hostname.replace(/^www\./i, '').replace(/^m\./i, '').replace(/^music\./i, '').toLowerCase();

        if (host === 'youtu.be') {
            const id = parsed.pathname.split('/').filter(Boolean)[0] || '';
            return /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
        }

        if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
            const vParam = parsed.searchParams.get('v');
            if (vParam && /^[a-zA-Z0-9_-]{11}$/.test(vParam)) {
                return vParam;
            }
            const parts = parsed.pathname.split('/').filter(Boolean);
            if (parts.length >= 2 && ['shorts', 'live', 'embed', 'v'].includes(parts[0])) {
                const candidate = parts[1].slice(0, 11);
                return /^[a-zA-Z0-9_-]{11}$/.test(candidate) ? candidate : null;
            }
        }
    } catch (_) {
        // Fallback regex
        const match = raw.match(/(?:v=|youtu\.be\/|youtube\.com\/(?:shorts|live|embed|v)\/)([a-zA-Z0-9_-]{11})/i);
        if (match) return match[1];
    }

    return null;
}

export async function fetchYouTubeMetadata(videoId) {
    const fallback = {
        videoId,
        title: 'YouTube Video',
        thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`
    };
    if (!videoId) return fallback;

    try {
        const endpoint = `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`;
        const res = await fetch(endpoint);
        if (!res.ok) return fallback;
        const json = await res.json();
        return {
            videoId,
            title: String(json?.title || 'YouTube Video').trim().slice(0, 140),
            thumbnail: String(json?.thumbnail_url || fallback.thumbnail).trim()
        };
    } catch (_) {
        return fallback;
    }
}

/* ===========================
 * YouTube IFrame Player API Loader
 * =========================== */

function loadYouTubeIframeApi() {
    if (window.YT && typeof window.YT.Player === 'function') {
        return Promise.resolve(window.YT);
    }
    if (wtState.apiPromise) return wtState.apiPromise;

    wtState.apiPromise = new Promise((resolve, reject) => {
        const prevCallback = window.onYouTubeIframeAPIReady;
        window.onYouTubeIframeAPIReady = () => {
            if (typeof prevCallback === 'function') {
                try { prevCallback(); } catch (_) {}
            }
            if (window.YT && typeof window.YT.Player === 'function') {
                resolve(window.YT);
            } else {
                reject(new Error('YouTube IFrame API failed to initialize.'));
            }
        };

        const existing = document.querySelector(`script[src="${YT_IFRAME_API_SRC}"]`);
        if (!existing) {
            const tag = document.createElement('script');
            tag.src = YT_IFRAME_API_SRC;
            tag.async = true;
            tag.onerror = () => {
                wtState.apiPromise = null;
                reject(new Error('Could not load YouTube IFrame API.'));
            };
            document.head.appendChild(tag);
        }

        // Safety timeout
        setTimeout(() => {
            if (window.YT && typeof window.YT.Player === 'function') {
                resolve(window.YT);
            }
        }, 10000);
    });

    return wtState.apiPromise;
}

function getSafePlayerOrigin() {
    try {
        const o = window.location.origin;
        if (o && /^https?:\/\//i.test(o)) return o;
    } catch (_) {}
    return undefined;
}

async function ensurePlayerInstance() {
    ensureWatchTogetherDom();
    const mountEl = document.getElementById('wt-player-mount');
    if (!mountEl) return null;

    if (wtState.player && wtState.playerReady) {
        return wtState.player;
    }
    if (wtState.player && !wtState.playerReady) {
        return null;
    }

    let YT;
    try {
        YT = await loadYouTubeIframeApi();
    } catch (err) {
        console.warn('[WatchTogether] API load error:', err);
        showNotification('Could not load YouTube player API.', 'error');
        return null;
    }

    if (!document.getElementById('wt-player-mount')) return null;

    return new Promise((resolve) => {
        const playerVars = {
            playsinline: 1,
            rel: 0,
            modestbranding: 1,
            enablejsapi: 1,
            controls: 0,
            fs: 0,
            iv_load_policy: 3
        };
        const origin = getSafePlayerOrigin();
        if (origin) playerVars.origin = origin;

        try {
            wtState.player = new YT.Player('wt-player-mount', {
                width: '100%',
                height: '100%',
                playerVars,
                events: {
                    onReady: (ev) => {
                        wtState.playerReady = true;
                        try {
                            const iframe = ev.target.getIframe?.();
                            if (iframe) {
                                iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
                                iframe.setAttribute('allow', 'autoplay; encrypted-media; picture-in-picture; fullscreen');
                                iframe.setAttribute('title', 'Orion Watch Together YouTube Player');
                            }
                        } catch (_) {}
                        applyLocalVolumeToPlayer();
                        if (wtState.data && wtState.data.active) {
                            syncPlayerWithState(wtState.data, { forceSeek: true });
                        }
                        resolve(wtState.player);
                    },
                    onStateChange: handlePlayerStateChange,
                    onError: handlePlayerError
                }
            });
        } catch (err) {
            console.warn('[WatchTogether] Player creation failed:', err);
            wtState.player = null;
            wtState.playerReady = false;
            resolve(null);
        }
    });
}

function applyLocalVolumeToPlayer() {
    if (!wtState.player || !wtState.playerReady) return;
    try {
        if (wtState.localMuted || wtState.localVolume <= 0) {
            wtState.player.mute?.();
        } else {
            wtState.player.unMute?.();
            wtState.player.setVolume?.(Math.max(0, Math.min(100, wtState.localVolume)));
        }
    } catch (_) {}
}

function handlePlayerError(event) {
    const code = Number(event?.data);
    console.warn('[WatchTogether] YouTube Player Error:', code);
    if ([100, 101, 150, 153].includes(code)) {
        showNotification('Video cannot be embedded — skipping to next in queue', 'error');
        if (wtState.errorSkipTimer) clearTimeout(wtState.errorSkipTimer);
        wtState.errorSkipTimer = setTimeout(() => {
            wtState.errorSkipTimer = null;
            if (wtState.roomId && wtState.data?.active && (isHostUser() || canControlPlayback())) {
                playNextInQueue({ auto: true });
            }
        }, ERROR_AUTO_SKIP_DELAY_MS);
    }
}

function flushWtWatchSeconds() {
    if (!wtState.statsPlayStartedAt) return;
    const now = Date.now();
    const elapsedSec = Math.floor((now - wtState.statsPlayStartedAt) / 1000);
    wtState.statsPlayStartedAt = 0;
    if (elapsedSec > 0) {
        window.Orion?.stats?.trackWatchTogether?.({ watchSeconds: elapsedSec });
    }
}

function stopWtWatchTracking() {
    if (wtState.statsWatchTimer) {
        clearInterval(wtState.statsWatchTimer);
        wtState.statsWatchTimer = null;
    }
    flushWtWatchSeconds();
}

function startWtWatchTracking() {
    if (wtState.statsWatchTimer) return;
    wtState.statsPlayStartedAt = Date.now();
    wtState.statsWatchTimer = setInterval(() => {
        const st = wtState.player?.getPlayerState?.();
        if (!window.YT || st !== window.YT.PlayerState.PLAYING) {
            stopWtWatchTracking();
            return;
        }
        const now = Date.now();
        const elapsed = wtState.statsPlayStartedAt ? Math.floor((now - wtState.statsPlayStartedAt) / 1000) : 0;
        if (elapsed > 0) {
            wtState.statsPlayStartedAt = now;
            window.Orion?.stats?.trackWatchTogether?.({ watchSeconds: elapsed });
        }
    }, 60000);
}

if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', stopWtWatchTracking);
    window.addEventListener('beforeunload', stopWtWatchTracking);
}

function handlePlayerStateChange(event) {
    const YT = window.YT;
    if (!YT || !event) return;
    const state = event.data;

    if (state === YT.PlayerState.PLAYING) {
        wtState.needsTapToSync = false;
        renderTapToSyncOverlay();
        startWtWatchTracking();
        // When playback genuinely starts, snap to target time if drifted
        if (!wtState.suppressLocalSync && wtState.data?.isPlaying) {
            const target = computeTargetTime(wtState.data);
            const cur = safeGetCurrentTime();
            if (Math.abs(cur - target) > DRIFT_SEEK_THRESHOLD_SEC) {
                safeSeekTo(target);
            }
        }
    } else if (state === YT.PlayerState.ENDED) {
        stopWtWatchTracking();
        const curVid = wtState.data?.currentVideo?.videoId;
        if (curVid && wtState.lastEndedVideoId === curVid) return;
        wtState.lastEndedVideoId = curVid || null;
        if (isHostUser()) {
            playNextInQueue({ auto: true });
        }
    } else if (state === YT.PlayerState.PAUSED || state === YT.PlayerState.UNSTARTED || state === YT.PlayerState.CUED) {
        stopWtWatchTracking();
    }

    updateTransportUi();
}

function safeGetCurrentTime() {
    try {
        if (wtState.player && wtState.playerReady && typeof wtState.player.getCurrentTime === 'function') {
            const t = Number(wtState.player.getCurrentTime());
            return Number.isFinite(t) ? t : 0;
        }
    } catch (_) {}
    return 0;
}

function safeGetDuration() {
    try {
        if (wtState.player && wtState.playerReady && typeof wtState.player.getDuration === 'function') {
            const d = Number(wtState.player.getDuration());
            return Number.isFinite(d) && d > 0 ? d : 0;
        }
    } catch (_) {}
    return 0;
}

function safeSeekTo(seconds) {
    if (!wtState.player || !wtState.playerReady) return;
    const target = Math.max(0, Number(seconds) || 0);
    wtState.suppressLocalSync = true;
    try {
        wtState.player.seekTo?.(target, true);
    } catch (_) {}
    setTimeout(() => {
        wtState.suppressLocalSync = false;
    }, 350);
}

function scheduleAutoplayCheck() {
    if (wtState.autoplayCheckTimer) clearTimeout(wtState.autoplayCheckTimer);
    wtState.autoplayCheckTimer = setTimeout(() => {
        wtState.autoplayCheckTimer = null;
        if (!wtState.player || !wtState.playerReady || !wtState.data?.active || !wtState.data?.isPlaying) {
            return;
        }
        try {
            const st = wtState.player.getPlayerState?.();
            // UNSTARTED (-1), CUED (5), or PAUSED (2) while RTDB says playing => blocked autoplay
            if (st === -1 || st === 5 || st === 2) {
                wtState.needsTapToSync = true;
                renderTapToSyncOverlay();
            }
        } catch (_) {}
    }, 1200);
}

async function syncPlayerWithState(stateData, options = {}) {
    if (!stateData || !stateData.active || !stateData.currentVideo?.videoId) {
        if (wtState.player && wtState.playerReady && wtState.currentLoadedVideoId) {
            try { wtState.player.stopVideo?.(); } catch (_) {}
            wtState.currentLoadedVideoId = null;
        }
        wtState.needsTapToSync = false;
        renderTapToSyncOverlay();
        return;
    }

    const player = await ensurePlayerInstance();
    if (!player || !wtState.playerReady) return;

    const videoId = stateData.currentVideo.videoId;
    const targetTime = computeTargetTime(stateData);
    const shouldPlay = Boolean(stateData.isPlaying);

    wtState.suppressLocalSync = true;
    try {
        if (wtState.currentLoadedVideoId !== videoId) {
            wtState.currentLoadedVideoId = videoId;
            wtState.lastEndedVideoId = null;
            if (shouldPlay) {
                player.loadVideoById?.({ videoId, startSeconds: Math.max(0, Math.floor(targetTime)) });
                scheduleAutoplayCheck();
            } else {
                player.cueVideoById?.({ videoId, startSeconds: Math.max(0, Math.floor(targetTime)) });
                wtState.needsTapToSync = false;
            }
        } else {
            const currentPos = safeGetCurrentTime();
            if (options.forceSeek || Math.abs(currentPos - targetTime) > DRIFT_SEEK_THRESHOLD_SEC) {
                player.seekTo?.(Math.max(0, targetTime), true);
            }
            const pState = player.getPlayerState?.();
            const YT = window.YT;
            if (shouldPlay) {
                if (YT && pState !== YT.PlayerState.PLAYING && pState !== YT.PlayerState.BUFFERING) {
                    player.playVideo?.();
                    scheduleAutoplayCheck();
                }
            } else {
                if (YT && pState === YT.PlayerState.PLAYING) {
                    player.pauseVideo?.();
                }
                wtState.needsTapToSync = false;
            }
        }
    } catch (_) {}

    setTimeout(() => {
        wtState.suppressLocalSync = false;
    }, 450);

    applyLocalVolumeToPlayer();
    renderTapToSyncOverlay();
}

function startTimers() {
    stopTimers();
    wtState.driftTimer = setInterval(() => {
        if (!wtState.data?.active || !wtState.data?.isPlaying || !wtState.player || !wtState.playerReady) return;
        if (wtState.suppressLocalSync || wtState.isSeekingScrubber) return;
        const pState = wtState.player.getPlayerState?.();
        if (window.YT && pState !== window.YT.PlayerState.PLAYING) return;
        const target = computeTargetTime(wtState.data);
        const cur = safeGetCurrentTime();
        if (Math.abs(cur - target) > DRIFT_SEEK_THRESHOLD_SEC) {
            safeSeekTo(target);
        }
    }, DRIFT_CHECK_INTERVAL_MS);

    wtState.progressTimer = setInterval(() => {
        if (!wtState.isOpen && !wtState.isMinimized) return;
        updateProgressBarOnly();
    }, 500);
}

function stopTimers() {
    if (wtState.driftTimer) {
        clearInterval(wtState.driftTimer);
        wtState.driftTimer = null;
    }
    if (wtState.progressTimer) {
        clearInterval(wtState.progressTimer);
        wtState.progressTimer = null;
    }
    if (wtState.errorSkipTimer) {
        clearTimeout(wtState.errorSkipTimer);
        wtState.errorSkipTimer = null;
    }
    if (wtState.autoplayCheckTimer) {
        clearTimeout(wtState.autoplayCheckTimer);
        wtState.autoplayCheckTimer = null;
    }
}

/* ===========================
 * RTDB Actions
 * =========================== */

function getWtRef(roomId = wtState.roomId, subPath = '') {
    if (!roomId) return null;
    const base = `voiceRooms/${roomId}/watchTogether`;
    return ref(db, subPath ? `${base}/${subPath}` : base);
}

async function ensureHostInitialized(roomId) {
    const myUid = getMyUid();
    if (!roomId || !myUid) return;
    if (wtState.data && wtState.data.active && wtState.data.hostUid) return;
    await update(getWtRef(roomId), {
        active: true,
        hostUid: myUid,
        hostName: getMyName(),
        hostLocked: Boolean(wtState.data?.hostLocked || false),
        isPlaying: false,
        position: 0,
        updatedAt: serverTimestamp()
    }).catch(() => {});
}

export async function addVideoFromUrl(rawInput) {
    if (!wtState.roomId) {
        showNotification('Join a voice room first to use Watch Together.', 'info');
        return false;
    }
    const videoId = parseYouTubeVideoId(rawInput);
    if (!videoId) {
        showNotification('Please paste a valid YouTube link.', 'error');
        return false;
    }

    const myUid = getMyUid();
    const myName = getMyName();
    if (!myUid) return false;

    const meta = await fetchYouTubeMetadata(videoId);
    const videoEntry = {
        videoId: meta.videoId,
        title: meta.title,
        thumbnail: meta.thumbnail,
        addedByUid: myUid,
        addedByName: myName
    };

    const hasCurrentVideo = Boolean(wtState.data?.active && wtState.data?.currentVideo?.videoId);

    try {
        if (!hasCurrentVideo) {
            const payload = {
                active: true,
                hostUid: wtState.data?.hostUid || myUid,
                hostName: wtState.data?.hostName || myName,
                hostLocked: Boolean(wtState.data?.hostLocked || false),
                currentVideo: videoEntry,
                isPlaying: true,
                position: 0,
                updatedAt: serverTimestamp()
            };
            await update(getWtRef(wtState.roomId), payload);
            window.Orion?.stats?.trackWatchTogether?.({ videosAdded: 1 });
            showNotification(`Now playing: ${escapeHTML(meta.title)}`, 'success');
        } else {
            const qRef = push(getWtRef(wtState.roomId, 'queue'));
            await set(qRef, {
                ...videoEntry,
                addedAt: serverTimestamp()
            });
            window.Orion?.stats?.trackWatchTogether?.({ videosAdded: 1 });
            showNotification(`Added to queue: ${escapeHTML(meta.title)}`, 'success');
        }
        return true;
    } catch (err) {
        console.error('[WatchTogether] Failed to add video:', err);
        showNotification('Could not add video: ' + (err?.message || 'error'), 'error');
        return false;
    }
}

export async function togglePlayPause() {
    if (!wtState.roomId || !wtState.data?.currentVideo) return;
    if (!canControlPlayback()) {
        showNotification('Host has locked playback controls.', 'info');
        return;
    }
    const currentlyPlaying = Boolean(wtState.data.isPlaying);
    const pos = currentlyPlaying ? computeTargetTime(wtState.data) : Number(wtState.data.position || 0);
    await update(getWtRef(wtState.roomId), {
        isPlaying: !currentlyPlaying,
        position: Math.max(0, pos),
        updatedAt: serverTimestamp()
    }).catch(() => {});
}

export async function seekToPosition(seconds) {
    if (!wtState.roomId || !wtState.data?.currentVideo) return;
    if (!canControlPlayback()) return;
    const duration = safeGetDuration();
    const clamped = Math.max(0, duration > 0 ? Math.min(duration, Number(seconds) || 0) : (Number(seconds) || 0));
    await update(getWtRef(wtState.roomId), {
        position: clamped,
        updatedAt: serverTimestamp()
    }).catch(() => {});
}

export async function playNextInQueue(options = {}) {
    if (!wtState.roomId || !wtState.data) return;
    if (!options.auto && !canControlPlayback()) {
        showNotification('Host has locked playback controls.', 'info');
        return;
    }

    const queue = getSortedQueue(wtState.data.queue);
    if (queue.length === 0) {
        await update(getWtRef(wtState.roomId), {
            currentVideo: null,
            isPlaying: false,
            position: 0,
            updatedAt: serverTimestamp()
        }).catch(() => {});
        return;
    }

    const next = queue[0];
    const nextVideo = {
        videoId: next.videoId,
        title: next.title || 'YouTube Video',
        thumbnail: next.thumbnail || `https://i.ytimg.com/vi/${next.videoId}/hqdefault.jpg`,
        addedByUid: next.addedByUid || '',
        addedByName: next.addedByName || 'User'
    };

    try {
        await update(getWtRef(wtState.roomId), {
            active: true,
            currentVideo: nextVideo,
            isPlaying: true,
            position: 0,
            updatedAt: serverTimestamp(),
            [`queue/${next.id}`]: null
        });
    } catch (err) {
        console.warn('[WatchTogether] playNextInQueue error:', err);
    }
}

export async function playQueueItemNow(itemId) {
    if (!wtState.roomId || !wtState.data || !itemId) return;
    if (!canControlPlayback()) {
        showNotification('Host has locked playback controls.', 'info');
        return;
    }
    const item = wtState.data.queue?.[itemId];
    if (!item || !item.videoId) return;

    const nextVideo = {
        videoId: item.videoId,
        title: item.title || 'YouTube Video',
        thumbnail: item.thumbnail || `https://i.ytimg.com/vi/${item.videoId}/hqdefault.jpg`,
        addedByUid: item.addedByUid || '',
        addedByName: item.addedByName || 'User'
    };

    await update(getWtRef(wtState.roomId), {
        active: true,
        currentVideo: nextVideo,
        isPlaying: true,
        position: 0,
        updatedAt: serverTimestamp(),
        [`queue/${itemId}`]: null
    }).catch(() => {});
}

export async function removeQueueItem(itemId) {
    if (!wtState.roomId || !itemId) return;
    if (!canControlPlayback()) {
        showNotification('Host has locked playback controls.', 'info');
        return;
    }
    await remove(getWtRef(wtState.roomId, `queue/${itemId}`)).catch(() => {});
}

export async function toggleHostLock() {
    if (!wtState.roomId || !canToggleHostLock()) return;
    const nextLocked = !Boolean(wtState.data?.hostLocked);
    await update(getWtRef(wtState.roomId), {
        hostLocked: nextLocked
    }).catch(() => {});
    showNotification(
        nextLocked ? 'Controls locked: Host only' : 'Controls unlocked: Everyone can control',
        'info'
    );
}

export async function stopSessionForAll() {
    const roomId = wtState.roomId;
    if (!roomId) return;
    await remove(getWtRef(roomId)).catch(() => {});
    closeLocalOverlay(true);
}

/* ===========================
 * Lifecycle Hooks from voice.js
 * =========================== */

export function attachVoiceRoom(roomId, roomName = '', groupId = null) {
    if (!roomId) {
        detachVoiceRoom();
        return;
    }
    if (wtState.roomId === roomId && typeof wtState.roomUnsub === 'function') {
        wtState.roomName = roomName || wtState.roomName;
        wtState.groupId = groupId || wtState.groupId;
        updateHeaderRoomLabel();
        return;
    }

    detachVoiceRoom();
    wtState.roomId = roomId;
    wtState.roomName = roomName || 'Voice Room';
    wtState.groupId = groupId || null;

    const wtRef = getWtRef(roomId);
    wtState.roomUnsub = onValue(wtRef, (snap) => {
        if (wtState.roomId !== roomId) return;
        const val = snap.val() || null;
        wtState.data = val;

        if (!val || !val.active) {
            if (wtState.isOpen || wtState.isMinimized) {
                if (!val) {
                    closeLocalOverlay(true);
                } else {
                    renderAllUi();
                    syncPlayerWithState(val);
                }
            }
            notifyVoiceUi();
            return;
        }

        renderAllUi();
        if (wtState.isOpen || wtState.isMinimized) {
            syncPlayerWithState(val);
        }
        notifyVoiceUi();
    }, () => {});

    startTimers();
    notifyVoiceUi();
}

export function detachVoiceRoom() {
    if (typeof wtState.roomUnsub === 'function') {
        try { wtState.roomUnsub(); } catch (_) {}
        wtState.roomUnsub = null;
    }
    stopWtWatchTracking();
    stopTimers();
    destroyPlayer();
    wtState.roomId = null;
    wtState.roomName = '';
    wtState.groupId = null;
    wtState.data = null;
    wtState.isOpen = false;
    wtState.isMinimized = false;
    wtState.needsTapToSync = false;
    wtState.currentLoadedVideoId = null;
    wtState.lastEndedVideoId = null;
    wtState.lastRenderedQueueSig = '';

    const modal = document.getElementById('orion-watch-together-modal');
    if (modal) {
        modal.classList.remove('is-open', 'is-minimized');
        modal.style.display = 'none';
    }
    const pill = document.getElementById('orion-watch-together-mini');
    if (pill) {
        pill.style.display = 'none';
    }
    document.body.classList.remove('wt-open', 'wt-minimized');
    notifyVoiceUi();
}

export async function onParticipantsChanged(roomId, participantsMap = {}) {
    if (!roomId || wtState.roomId !== roomId) return;
    const data = wtState.data;
    if (!data || !data.active) return;

    const myUid = getMyUid();
    if (!myUid) return;

    const list = Object.values(participantsMap || {})
        .filter((p) => p && p.uid)
        .sort((a, b) => Number(a.joinedAt || 0) - Number(b.joinedAt || 0));

    if (list.length === 0) return;
    const hostStillHere = data.hostUid && list.some((p) => p.uid === data.hostUid);
    if (!hostStillHere && list[0].uid === myUid) {
        await update(getWtRef(roomId), {
            hostUid: myUid,
            hostName: getMyName()
        }).catch(() => {});
    }
}

export async function onVoiceLeave(roomId) {
    if (!roomId) {
        detachVoiceRoom();
        return;
    }
    const myUid = getMyUid();
    const cachedData = wtState.data;
    detachVoiceRoom();

    try {
        const pSnap = await get(ref(db, `voiceRooms/${roomId}/participants`));
        const pVal = pSnap.val() || {};
        const remaining = Object.values(pVal)
            .filter((p) => p && p.uid && p.uid !== myUid)
            .sort((a, b) => Number(a.joinedAt || 0) - Number(b.joinedAt || 0));

        if (remaining.length === 0) {
            await remove(ref(db, `voiceRooms/${roomId}/watchTogether`)).catch(() => {});
        } else if (cachedData?.active && cachedData.hostUid === myUid) {
            const nextHost = remaining[0];
            await update(ref(db, `voiceRooms/${roomId}/watchTogether`), {
                hostUid: nextHost.uid,
                hostName: nextHost.username || 'User'
            }).catch(() => {});
        }
    } catch (_) {}
}

function notifyVoiceUi() {
    try {
        window.OrionVoice?.refreshWatchTogetherButtons?.();
    } catch (_) {}
}

/* ===========================
 * Open / Minimize / Close UI
 * =========================== */

function destroyPlayer() {
    if (wtState.player) {
        try { wtState.player.destroy?.(); } catch (_) {}
    }
    wtState.player = null;
    wtState.playerReady = false;
    wtState.currentLoadedVideoId = null;

    const stage = document.getElementById('wt-player-stage');
    if (stage) {
        let mount = document.getElementById('wt-player-mount');
        if (!mount) {
            mount = document.createElement('div');
            mount.id = 'wt-player-mount';
            stage.prepend(mount);
        } else {
            mount.innerHTML = '';
        }
    }
}

export async function openWatchTogether() {
    if (!wtState.roomId) {
        showNotification('Join a voice room first to start Watch Together.', 'info');
        return;
    }
    ensureWatchTogetherDom();

    if (!wtState.data || !wtState.data.active) {
        await ensureHostInitialized(wtState.roomId);
    }

    wtState.isOpen = true;
    wtState.isMinimized = false;

    const modal = document.getElementById('orion-watch-together-modal');
    const pill = document.getElementById('orion-watch-together-mini');
    if (modal) {
        modal.style.display = 'flex';
        modal.classList.add('is-open');
        modal.classList.remove('is-minimized');
    }
    if (pill) pill.style.display = 'none';

    document.body.classList.add('wt-open');
    document.body.classList.remove('wt-minimized');
    window.Orion?.native?.keepAwake?.keepAwake?.('watch-together');

    window.Orion?.pushMobileNavState?.('watch-together');

    renderAllUi();
    await ensurePlayerInstance();
    if (wtState.data?.active) {
        syncPlayerWithState(wtState.data, { forceSeek: true });
    }
}

export function minimizeWatchTogether() {
    if (!wtState.isOpen && !wtState.isMinimized) return;
    wtState.isOpen = false;
    wtState.isMinimized = true;

    const modal = document.getElementById('orion-watch-together-modal');
    const pill = document.getElementById('orion-watch-together-mini');
    if (modal) {
        modal.classList.remove('is-open');
        modal.classList.add('is-minimized');
    }
    if (pill) {
        pill.style.display = 'flex';
    }
    document.body.classList.remove('wt-open');
    document.body.classList.add('wt-minimized');
    window.Orion?.native?.keepAwake?.allowSleep?.('watch-together');
    window.Orion?.native?.screenOrientation?.restorePortrait?.();
    renderMiniPill();
}

export function closeLocalOverlay(destroyPlayerInstance = false) {
    wtState.isOpen = false;
    wtState.isMinimized = false;
    wtState.needsTapToSync = false;

    const modal = document.getElementById('orion-watch-together-modal');
    const pill = document.getElementById('orion-watch-together-mini');
    if (modal) {
        modal.classList.remove('is-open', 'is-minimized');
        modal.style.display = 'none';
    }
    if (pill) pill.style.display = 'none';

    document.body.classList.remove('wt-open', 'wt-minimized');
    window.Orion?.native?.keepAwake?.allowSleep?.('watch-together');
    window.Orion?.native?.screenOrientation?.restorePortrait?.();
    window.Orion?.native?.screenBrightness?.resetBrightness?.()?.catch?.(() => {});
    if (destroyPlayerInstance) {
        window.Orion?.native?.ongoingSession?.update?.({ watching: false, watchPaused: false });
    }
        stopWtWatchTracking();
        destroyPlayer();
    }
    notifyVoiceUi();
}

/* ===========================
 * DOM Creation & Rendering
 * =========================== */

function ensureWatchTogetherDom() {
    if (!document.getElementById('orion-watch-together-modal')) {
        const modal = document.createElement('div');
        modal.id = 'orion-watch-together-modal';
        modal.className = 'wt-modal-overlay';
        modal.style.display = 'none';
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');
        modal.setAttribute('aria-label', 'Watch Together');

        modal.innerHTML = `
            <div class="wt-shell">
                <header class="wt-topbar">
                    <div class="wt-topbar-left">
                        <span class="wt-brand-icon" aria-hidden="true">📺</span>
                        <div class="wt-title-wrap">
                            <span class="wt-title-main">Watch Together</span>
                            <span id="wt-room-subtitle" class="wt-title-sub">Voice Room</span>
                        </div>
                    </div>
                    <div class="wt-topbar-right">
                        <span id="wt-lead-pill" class="wt-lead-pill" style="display: none;"></span>
                        <button type="button" id="wt-host-lock-btn" class="wt-top-btn wt-lock-btn" style="display: none;" title="Toggle control lock"></button>
                        <button type="button" id="wt-minimize-btn" class="wt-top-btn" title="Minimize player (keeps playing)" aria-label="Minimize">
                            <span aria-hidden="true">—</span>
                            <span class="wt-btn-text-desktop">Minimize</span>
                        </button>
                        <button type="button" id="wt-stop-close-btn" class="wt-top-btn is-danger" title="Stop or close" aria-label="Stop or close">
                            <span id="wt-stop-close-label">Close</span>
                        </button>
                    </div>
                </header>

                <div class="wt-body">
                    <section class="wt-stage-col">
                        <div class="wt-video-frame-wrap">
                            <div id="wt-player-stage" class="wt-player-stage">
                                <div id="wt-player-mount"></div>
                                <div id="wt-empty-state" class="wt-empty-state">
                                    <div class="wt-empty-icon">🎬</div>
                                    <h3>Nothing playing yet</h3>
                                    <p>Paste a YouTube link in the queue to watch together with your voice call.</p>
                                </div>
                                <button type="button" id="wt-tap-sync-overlay" class="wt-tap-sync-overlay" style="display: none;">
                                    <span>🔊 Tap to Sync &amp; Unmute</span>
                                </button>
                            </div>
                        </div>

                        <div class="wt-now-playing-bar">
                            <div class="wt-now-playing-info">
                                <div id="wt-now-title" class="wt-now-title">Ready to watch</div>
                                <div id="wt-now-meta" class="wt-now-meta">Add a YouTube link to get started</div>
                            </div>
                            <span id="wt-host-locked-pill" class="wt-locked-pill" style="display: none;">🔒 Host locked controls</span>
                        </div>

                        <div class="wt-controls-bar">
                            <div class="wt-timeline-row">
                                <span id="wt-time-current" class="wt-time-label">0:00</span>
                                <input type="range" id="wt-scrubber" class="wt-scrubber" min="0" max="100" value="0" step="0.5" aria-label="Seek video timeline">
                                <span id="wt-time-duration" class="wt-time-label">0:00</span>
                            </div>

                            <div class="wt-transport-row">
                                <div class="wt-transport-left">
                                    <button type="button" id="wt-play-pause-btn" class="wt-ctrl-btn is-primary" title="Play / Pause" aria-label="Play or pause">▶</button>
                                    <button type="button" id="wt-skip-btn" class="wt-ctrl-btn" title="Skip to next video" aria-label="Skip next">⏭</button>
                                    <button type="button" id="wt-resync-btn" class="wt-ctrl-btn" title="Force re-sync with room" aria-label="Re-sync">↻</button>
                                    <span id="wt-controlled-by-label" class="wt-controlled-by" style="display: none;"></span>
                                </div>
                                <div class="wt-volume-wrap" title="Local volume (does not affect voice call)">
                                    <button type="button" id="wt-vol-mute-btn" class="wt-vol-mute-btn" aria-label="Mute or unmute video">🔊</button>
                                    <input type="range" id="wt-volume-slider" class="wt-volume-slider" min="0" max="100" value="${wtState.localVolume}" aria-label="Local video volume">
                                    <span id="wt-vol-label" class="wt-vol-label">${wtState.localVolume}%</span>
                                    <button type="button" id="wt-fullscreen-btn" class="wt-ctrl-btn wt-fullscreen-btn" title="Toggle fullscreen" aria-label="Toggle fullscreen">⛶</button>
                                </div>
                            </div>
                        </div>
                    </section>

                    <aside class="wt-queue-col">
                        <div class="wt-queue-header">
                            <h4>Up Next Queue</h4>
                            <span id="wt-queue-count" class="wt-queue-count">0</span>
                        </div>
                        <form id="wt-add-form" class="wt-add-form">
                            <input type="url" id="wt-url-input" class="wt-url-input" placeholder="Paste YouTube link..." autocomplete="off" spellcheck="false">
                            <button type="submit" id="wt-add-btn" class="wt-add-btn">+ Add</button>
                        </form>
                        <div id="wt-queue-list" class="wt-queue-list"></div>
                    </aside>
                </div>
            </div>
        `;

        document.body.appendChild(modal);
        wireModalEvents(modal);
    }

    if (!document.getElementById('orion-watch-together-mini')) {
        const pill = document.createElement('div');
        pill.id = 'orion-watch-together-mini';
        pill.className = 'wt-mini-pill';
        pill.style.display = 'none';
        pill.setAttribute('role', 'region');
        pill.setAttribute('aria-label', 'Watch Together mini player');
        pill.innerHTML = `
            <button type="button" id="wt-mini-expand-btn" class="wt-mini-info" title="Expand Watch Together">
                <span class="wt-mini-icon" aria-hidden="true">📺</span>
                <span class="wt-mini-text-wrap">
                    <span id="wt-mini-title" class="wt-mini-title">Watch Together</span>
                    <span id="wt-mini-sub" class="wt-mini-sub">Synced</span>
                </span>
            </button>
            <div class="wt-mini-actions">
                <button type="button" id="wt-mini-mute-btn" class="wt-mini-btn" title="Mute / Unmute" aria-label="Mute or unmute">🔊</button>
                <button type="button" id="wt-mini-open-btn" class="wt-mini-btn" title="Expand" aria-label="Expand player">⤢</button>
                <button type="button" id="wt-mini-close-btn" class="wt-mini-btn is-close" title="Close player" aria-label="Close player">✕</button>
            </div>
        `;
        document.body.appendChild(pill);
        wireMiniPillEvents(pill);
    }
}

function wireModalEvents(modal) {
    modal.querySelector('#wt-minimize-btn')?.addEventListener('click', () => minimizeWatchTogether());
    modal.querySelector('#wt-fullscreen-btn')?.addEventListener('click', () => toggleVideoFullscreen());
    modal.querySelector('#wt-host-lock-btn')?.addEventListener('click', () => toggleHostLock());
    modal.querySelector('#wt-stop-close-btn')?.addEventListener('click', () => {
        if ((isLeadUser() || canToggleHostLock()) && wtState.data?.active) {
            stopSessionForAll();
        } else {
            minimizeWatchTogether();
        }
    });

    modal.querySelector('#wt-play-pause-btn')?.addEventListener('click', () => togglePlayPause());
    modal.querySelector('#wt-skip-btn')?.addEventListener('click', () => playNextInQueue({ auto: false }));
    modal.querySelector('#wt-resync-btn')?.addEventListener('click', () => {
        wtState.needsTapToSync = false;
        if (wtState.data?.active) {
            syncPlayerWithState(wtState.data, { forceSeek: true });
            showNotification('Re-synced with room', 'info');
        }
    });

    modal.querySelector('#wt-tap-sync-overlay')?.addEventListener('click', () => {
        wtState.localMuted = false;
        if (wtState.localVolume <= 0) wtState.localVolume = 75;
        applyLocalVolumeToPlayer();
        wtState.needsTapToSync = false;
        if (wtState.data?.active) {
            const target = computeTargetTime(wtState.data);
            safeSeekTo(target);
            try { wtState.player?.playVideo?.(); } catch (_) {}
        }
        renderVolumeUi();
        renderTapToSyncOverlay();
    });

    const scrubber = modal.querySelector('#wt-scrubber');
    if (scrubber) {
        scrubber.addEventListener('input', () => {
            wtState.isSeekingScrubber = true;
            const curEl = modal.querySelector('#wt-time-current');
            if (curEl) curEl.textContent = formatTime(scrubber.value);
        });
        scrubber.addEventListener('change', () => {
            const val = Number(scrubber.value || 0);
            wtState.isSeekingScrubber = false;
            if (canControlPlayback()) {
                seekToPosition(val);
            }
        });
    }

    const volSlider = modal.querySelector('#wt-volume-slider');
    if (volSlider) {
        volSlider.addEventListener('input', () => {
            const v = Math.max(0, Math.min(100, Math.round(Number(volSlider.value || 0))));
            wtState.localVolume = v;
            if (v > 0) wtState.localMuted = false;
            try { localStorage.setItem(VOLUME_STORAGE_KEY, String(v)); } catch (_) {}
            applyLocalVolumeToPlayer();
            renderVolumeUi();
        });
    }

    modal.querySelector('#wt-vol-mute-btn')?.addEventListener('click', () => {
        toggleLocalMute();
    });

    const form = modal.querySelector('#wt-add-form');
    const urlInput = modal.querySelector('#wt-url-input');
    const addBtn = modal.querySelector('#wt-add-btn');
    if (form && urlInput) {
        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            const val = urlInput.value.trim();
            if (!val) return;
            if (addBtn) addBtn.disabled = true;
            const ok = await addVideoFromUrl(val);
            if (addBtn) addBtn.disabled = false;
            if (ok) {
                urlInput.value = '';
            }
        });
    }
}

function wireMiniPillEvents(pill) {
    pill.querySelector('#wt-mini-expand-btn')?.addEventListener('click', () => openWatchTogether());
    pill.querySelector('#wt-mini-open-btn')?.addEventListener('click', () => openWatchTogether());
    pill.querySelector('#wt-mini-mute-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleLocalMute();
    });
    pill.querySelector('#wt-mini-close-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        if (canToggleHostLock() && wtState.data?.active) {
            stopSessionForAll();
        } else {
            closeLocalOverlay(true);
        }
    });
}

function toggleLocalMute() {
    wtState.localMuted = !wtState.localMuted;
    if (!wtState.localMuted && wtState.localVolume <= 0) {
        wtState.localVolume = 75;
        try { localStorage.setItem(VOLUME_STORAGE_KEY, '75'); } catch (_) {}
    }
    applyLocalVolumeToPlayer();
    renderVolumeUi();
}

function updateHeaderRoomLabel() {
    const sub = document.getElementById('wt-room-subtitle');
    if (sub) sub.textContent = wtState.roomName || 'Voice Room';
}

function renderVolumeUi() {
    const muted = wtState.localMuted || wtState.localVolume <= 0;
    const icon = muted ? '🔇' : (wtState.localVolume < 50 ? '🔉' : '🔊');
    const muteBtn = document.getElementById('wt-vol-mute-btn');
    const miniMuteBtn = document.getElementById('wt-mini-mute-btn');
    const slider = document.getElementById('wt-volume-slider');
    const label = document.getElementById('wt-vol-label');
    if (muteBtn) muteBtn.textContent = icon;
    if (miniMuteBtn) miniMuteBtn.textContent = icon;
    if (slider) slider.value = String(muted ? 0 : wtState.localVolume);
    if (label) label.textContent = muted ? '0%' : `${wtState.localVolume}%`;
}

function renderTapToSyncOverlay() {
    const overlay = document.getElementById('wt-tap-sync-overlay');
    if (!overlay) return;
    overlay.style.display = (wtState.needsTapToSync && wtState.data?.currentVideo?.videoId) ? 'flex' : 'none';
}

function updateProgressBarOnly() {
    const scrubber = document.getElementById('wt-scrubber');
    const curEl = document.getElementById('wt-time-current');
    const durEl = document.getElementById('wt-time-duration');
    if (!scrubber && !curEl && !durEl) return;

    const hasVideo = Boolean(wtState.data?.active && wtState.data?.currentVideo?.videoId);
    const duration = hasVideo ? safeGetDuration() : 0;
    const current = hasVideo ? (wtState.playerReady ? safeGetCurrentTime() : computeTargetTime(wtState.data)) : 0;

    if (durEl) durEl.textContent = formatTime(duration);
    if (!wtState.isSeekingScrubber) {
        if (curEl) curEl.textContent = formatTime(current);
        if (scrubber) {
            scrubber.max = String(duration > 0 ? Math.ceil(duration) : 100);
            scrubber.value = String(duration > 0 ? Math.min(duration, current) : 0);
        }
    }
}

function updateTransportUi() {
    const hasVideo = Boolean(wtState.data?.active && wtState.data?.currentVideo?.videoId);
    const isLead = canControlPlayback();
    const isPlaying = Boolean(wtState.data?.isPlaying);
    const { leadName } = getLeadInfo();

    const playBtn = document.getElementById('wt-play-pause-btn');
    const skipBtn = document.getElementById('wt-skip-btn');
    const scrubber = document.getElementById('wt-scrubber');
    const lockPill = document.getElementById('wt-host-locked-pill');
    const leadPill = document.getElementById('wt-lead-pill');
    const controlledByEl = document.getElementById('wt-controlled-by-label');

    if (leadPill) {
        if (hasVideo) {
            leadPill.style.display = 'inline-flex';
            leadPill.classList.toggle('is-self', isLead);
            leadPill.textContent = isLead ? "👑 You're the Lead" : `👑 Lead: ${leadName}`;
        } else {
            leadPill.style.display = 'none';
        }
    }

    if (playBtn) {
        playBtn.style.display = isLead ? 'inline-flex' : 'none';
        playBtn.textContent = isPlaying ? '⏸' : '▶';
        playBtn.disabled = !hasVideo || !isLead;
    }
    if (skipBtn) {
        skipBtn.style.display = isLead ? 'inline-flex' : 'none';
        skipBtn.disabled = !hasVideo || !isLead;
    }
    if (scrubber) {
        scrubber.disabled = !hasVideo || !isLead;
        scrubber.classList.toggle('is-readonly', !isLead);
    }
    if (controlledByEl) {
        controlledByEl.style.display = (hasVideo && !isLead) ? 'inline-flex' : 'none';
        controlledByEl.textContent = `Controlled by ${leadName}`;
    }
    if (lockPill) {
        lockPill.style.display = 'none';
    }
}

let wtFsHideTimer = null;
function setWatchTogetherFullscreenState(active) {
    const modal = document.getElementById('orion-watch-together-modal');
    const btn = document.getElementById('wt-fullscreen-btn');
    if (modal) {
        modal.classList.toggle('is-video-fullscreen', active);
        modal.classList.toggle('wt-fs-mobile-landscape', active && (window.innerWidth <= 768 || Boolean(window.Orion?.native?.isNative?.())));
        modal.classList.remove('fs-controls-hidden');
        let exitBtn = modal.querySelector('#wt-fs-exit-btn');
        if (active && !exitBtn) {
            exitBtn = document.createElement('button');
            exitBtn.type = 'button';
            exitBtn.id = 'wt-fs-exit-btn';
            exitBtn.className = 'wt-fs-exit-btn';
            exitBtn.setAttribute('aria-label', 'Exit fullscreen');
            exitBtn.innerHTML = '⤢ Exit Fullscreen';
            exitBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                toggleVideoFullscreen();
            });
            modal.appendChild(exitBtn);
        }
        if (exitBtn) exitBtn.style.display = active ? 'inline-flex' : 'none';
    }
    // Auto-lock landscape on mobile/native enter, always snap back to portrait on exit
    if (active) {
        if (window.innerWidth <= 768 || window.Orion?.native?.isNative?.()) {
            window.Orion?.native?.screenOrientation?.lock?.('landscape');
            attachWtBrightnessSwipe(modal);
        }
    } else {
        window.Orion?.native?.screenOrientation?.restorePortrait?.();
        window.Orion?.native?.screenBrightness?.resetBrightness?.()?.catch?.(() => {});
    }
    if (btn) {
        btn.textContent = active ? '⤢' : '⛶';
        btn.title = active ? 'Exit fullscreen' : 'Toggle fullscreen';
        btn.setAttribute('aria-label', active ? 'Exit fullscreen' : 'Toggle fullscreen');
    }
    if (wtFsHideTimer) {
        clearTimeout(wtFsHideTimer);
        wtFsHideTimer = null;
    }
    if (active && modal) {
        const wake = () => {
            modal.classList.remove('fs-controls-hidden');
            if (wtFsHideTimer) clearTimeout(wtFsHideTimer);
            wtFsHideTimer = setTimeout(() => {
                if (modal.classList.contains('is-video-fullscreen')) {
                    modal.classList.add('fs-controls-hidden');
                }
            }, 2500);
        };
        modal.onmousemove = wake;
        modal.ontouchstart = wake;
        wake();
    } else if (modal) {
        modal.onmousemove = null;
        modal.ontouchstart = null;
    }
}

function toggleVideoFullscreen() {
    const modal = document.getElementById('orion-watch-together-modal');
    if (!modal) return;
    const isCurrentlyFs = Boolean(document.fullscreenElement || modal.classList.contains('is-video-fullscreen'));
    if (isCurrentlyFs) {
        if (document.fullscreenElement && typeof document.exitFullscreen === 'function') {
            document.exitFullscreen().catch(() => {});
        }
        setWatchTogetherFullscreenState(false);
    } else {
        setWatchTogetherFullscreenState(true);
        if (typeof modal.requestFullscreen === 'function') {
            modal.requestFullscreen().catch(() => {});
        }
    }
}

if (typeof document !== 'undefined') {
    document.addEventListener('fullscreenchange', () => {
        if (!document.fullscreenElement) {
            const modal = document.getElementById('orion-watch-together-modal');
            if (modal?.classList.contains('is-video-fullscreen')) {
                setWatchTogetherFullscreenState(false);
            }
        }
    });
}

let _wtBrightHideTimer = null;
function attachWtBrightnessSwipe(modal) {
    if (!modal || modal.dataset.wtBrightBound === '1') return;
    modal.dataset.wtBrightBound = '1';
    let startY = 0;
    let startBright = 0.65;
    let activeDrag = false;
    let pill = null;

    const showPill = (pct) => {
        if (!pill) {
            pill = document.createElement('div');
            pill.className = 'wt-brightness-pill';
            document.body.appendChild(pill);
        }
        pill.style.opacity = '1';
        pill.textContent = `☀️ ${pct}%`;
        if (_wtBrightHideTimer) clearTimeout(_wtBrightHideTimer);
        _wtBrightHideTimer = setTimeout(() => {
            if (pill) pill.style.opacity = '0';
        }, 900);
    };

    modal.addEventListener('touchstart', (e) => {
        if (!modal.classList.contains('is-video-fullscreen')) return;
        if (e.touches.length !== 1) return;
        const t = e.touches[0];
        if (t.clientX > window.innerWidth * 0.35) return;
        activeDrag = true;
        startY = t.clientY;
        const sb = window.Orion?.native?.screenBrightness;
        if (sb?.isAvailable?.()) {
            sb.getBrightness().then((r) => {
                if (Number.isFinite(r?.brightness) && r.brightness >= 0) startBright = r.brightness;
            }).catch(() => {});
        }
    }, { passive: true });

    modal.addEventListener('touchmove', (e) => {
        if (!activeDrag || e.touches.length !== 1) return;
        const dy = startY - e.touches[0].clientY;
        if (Math.abs(dy) < 6) return;
        const next = Math.max(0.05, Math.min(1, startBright + (dy / 220)));
        window.Orion?.native?.screenBrightness?.setBrightness?.(next)?.catch?.(() => {});
        showPill(Math.round(next * 100));
    }, { passive: true });

    const endDrag = () => { activeDrag = false; };
    modal.addEventListener('touchend', endDrag, { passive: true });
    modal.addEventListener('touchcancel', endDrag, { passive: true });
}

function renderMiniPill() {
    const pill = document.getElementById('orion-watch-together-mini');
    if (!pill) return;
    if (!wtState.isMinimized || !wtState.roomId) {
        pill.style.display = 'none';
        return;
    }
    pill.style.display = 'flex';
    const titleEl = document.getElementById('wt-mini-title');
    const subEl = document.getElementById('wt-mini-sub');
    const cur = wtState.data?.currentVideo;
    if (titleEl) titleEl.textContent = cur?.title || 'Watch Together';
    if (subEl) subEl.textContent = cur ? (wtState.data?.isPlaying ? 'Playing · Synced' : 'Paused · Synced') : 'Queue empty';
    renderVolumeUi();
}

function renderAllUi() {
    if (!document.getElementById('orion-watch-together-modal')) {
        if (!wtState.isOpen && !wtState.isMinimized) return;
        ensureWatchTogetherDom();
    }

    updateHeaderRoomLabel();

    const data = wtState.data || {};
    const curVideo = data.active ? data.currentVideo : null;
    const queue = getSortedQueue(data.queue);
    const canToggleLock = canToggleHostLock();
    const canCtrl = canControlPlayback();

    // Host Lock Toggle
    const lockBtn = document.getElementById('wt-host-lock-btn');
    if (lockBtn) {
        if (canToggleLock) {
            lockBtn.style.display = 'inline-flex';
            const locked = Boolean(data.hostLocked);
            lockBtn.classList.toggle('is-locked', locked);
            lockBtn.innerHTML = locked ? '🔒 Host Only' : '🔓 Everyone';
            lockBtn.title = locked ? 'Only host/admins can control playback' : 'Everyone in the call can control playback';
        } else {
            lockBtn.style.display = 'none';
        }
    }

    // Stop vs Close button label
    const stopLabel = document.getElementById('wt-stop-close-label');
    if (stopLabel) {
        stopLabel.textContent = (canToggleLock && data.active) ? 'Stop' : 'Close';
    }

    // Empty state
    const emptyState = document.getElementById('wt-empty-state');
    if (emptyState) {
        emptyState.style.display = curVideo?.videoId ? 'none' : 'flex';
    }

    // Now playing metadata
    const titleEl = document.getElementById('wt-now-title');
    const metaEl = document.getElementById('wt-now-meta');
    if (titleEl) titleEl.textContent = curVideo?.title || 'Ready to watch';
    if (metaEl) {
        if (curVideo) {
            const hostPart = data.hostName ? ` · Host: ${data.hostName}` : '';
            metaEl.textContent = `Added by ${curVideo.addedByName || 'User'}${hostPart}`;
        } else {
            metaEl.textContent = data.hostName ? `Host: ${data.hostName} · Paste a YouTube link to start` : 'Add a YouTube link to get started';
        }
    }

    // Queue count & list
    const qCountEl = document.getElementById('wt-queue-count');
    if (qCountEl) qCountEl.textContent = String(queue.length);

    const qSig = JSON.stringify({
        q: queue.map((i) => [i.id, i.videoId, i.title, i.addedByName]),
        canCtrl
    });
    if (qSig !== wtState.lastRenderedQueueSig) {
        wtState.lastRenderedQueueSig = qSig;
        const listEl = document.getElementById('wt-queue-list');
        if (listEl) {
            if (queue.length === 0) {
                listEl.innerHTML = `<div class="wt-queue-empty">Queue is empty. Add videos above to watch next!</div>`;
            } else {
                listEl.innerHTML = queue.map((item) => {
                    const thumb = item.thumbnail || `https://i.ytimg.com/vi/${item.videoId}/hqdefault.jpg`;
                    return `
                        <div class="wt-queue-item" data-item-id="${escapeHTML(item.id)}">
                            <img class="wt-queue-thumb" src="${escapeHTML(thumb)}" alt="" referrerpolicy="no-referrer" loading="lazy">
                            <div class="wt-queue-meta">
                                <div class="wt-queue-title" title="${escapeHTML(item.title || 'YouTube Video')}">${escapeHTML(item.title || 'YouTube Video')}</div>
                                <div class="wt-queue-added">Added by ${escapeHTML(item.addedByName || 'User')}</div>
                                <div class="wt-queue-actions">
                                    <button type="button" class="wt-q-btn is-play" data-action="play" ${canCtrl ? '' : 'disabled'}>Play Now</button>
                                    <button type="button" class="wt-q-btn is-remove" data-action="remove" ${canCtrl ? '' : 'disabled'} title="Remove">✕</button>
                                </div>
                            </div>
                        </div>
                    `;
                }).join('');
                listEl.querySelectorAll('.wt-queue-item').forEach((row) => {
                    const id = row.dataset.itemId;
                    row.querySelector('[data-action="play"]')?.addEventListener('click', () => playQueueItemNow(id));
                    row.querySelector('[data-action="remove"]')?.addEventListener('click', () => removeQueueItem(id));
                });
            }
        }
    }

    updateTransportUi();
    updateProgressBarOnly();
    renderVolumeUi();
    renderTapToSyncOverlay();
    renderMiniPill();

    // Sync ongoing Foreground Service notification for Watch Together
    window.Orion?.native?.ongoingSession?.setActionHandlers?.({
        onToggleWatchPlay: () => { togglePlayPause(); },
        onStopWatch: () => {
            if ((isLeadUser() || canToggleHostLock()) && wtState.data?.active) {
                stopSessionForAll();
            } else {
                closeLocalOverlay(true);
            }
        }
    });
    window.Orion?.native?.ongoingSession?.update?.({
        watching: Boolean(data.active),
        watchTitle: curVideo?.title || 'Watch Together',
        watchPaused: !Boolean(data.isPlaying)
    });
}

// Escape key minimizes open Watch Together overlay
if (typeof document !== 'undefined') {
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            const modal = document.getElementById('orion-watch-together-modal');
            if (modal?.classList.contains('is-video-fullscreen')) {
                e.preventDefault();
                e.stopPropagation();
                toggleVideoFullscreen();
                return;
            }
            if (wtState.isOpen) {
                e.preventDefault();
                e.stopPropagation();
                minimizeWatchTogether();
            }
        }
    });
}

/* ===========================
 * Public API
 * =========================== */

const OrionWatchTogether = {
    open: openWatchTogether,
    minimize: minimizeWatchTogether,
    closeLocal: () => closeLocalOverlay(true),
    stopForAll: stopSessionForAll,
    attachVoiceRoom,
    detachVoiceRoom,
    onParticipantsChanged,
    onVoiceLeave,
    addVideoFromUrl,
    togglePlayPause,
    toggleHostLock,
    parseYouTubeVideoId,
    isOpen: () => Boolean(wtState.isOpen),
    isMinimized: () => Boolean(wtState.isMinimized),
    isActive: () => Boolean(wtState.data?.active),
    getActiveSummary: () => {
        if (!wtState.data?.active) return null;
        return {
            active: true,
            title: wtState.data.currentVideo?.title || '',
            isPlaying: Boolean(wtState.data.isPlaying),
            hostLocked: Boolean(wtState.data.hostLocked)
        };
    }
};

if (typeof window !== 'undefined') {
    window.OrionWatchTogether = OrionWatchTogether;
}
Orion.watchTogether = OrionWatchTogether;

export default OrionWatchTogether;
