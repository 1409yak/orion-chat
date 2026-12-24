/* OrionWeb/js/stats-tracker.js — Silent Year-Scoped Background Statistics Tracker */
import { Orion, auth, db, ref, update, get, increment, runTransaction } from './config.js';

const FLUSH_INTERVAL_MS = 5000;

export function sanitizeStatKey(str) {
    const cleaned = String(str ?? '')
        .trim()
        .replace(/[.#$\[\]/]/g, '_')
        .replace(/\s+/g, '_');
    return cleaned || 'unknown';
}

function getCurrentUid() {
    try {
        return auth?.currentUser?.uid ? String(auth.currentUser.uid) : '';
    } catch (_) {
        return '';
    }
}

function getLocalYearAndDateKey(now = new Date()) {
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return {
        year: y,
        dateKey: `${y}-${m}-${d}`,
        hour: now.getHours()
    };
}

function toSafeNumber(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return n;
}

function countWords(text) {
    const raw = String(text || '').trim();
    if (!raw) return 0;
    return raw.split(/\s+/).filter(Boolean).length;
}

function computeLongestStreak(dateKeys) {
    if (!Array.isArray(dateKeys) || dateKeys.length === 0) return 0;
    const validDays = dateKeys
        .filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k))
        .map((k) => {
            const [yy, mm, dd] = k.split('-').map(Number);
            return Math.floor(Date.UTC(yy, mm - 1, dd) / 86400000);
        })
        .sort((a, b) => a - b);

    if (validDays.length === 0) return 0;
    let best = 1;
    let cur = 1;
    for (let i = 1; i < validDays.length; i++) {
        const diff = validDays[i] - validDays[i - 1];
        if (diff === 0) continue;
        if (diff === 1) {
            cur++;
            if (cur > best) best = cur;
        } else {
            cur = 1;
        }
    }
    return best;
}

// Per-year/per-uid buffered deltas: key = `${year}/${uid}` -> { inc: Map<relPath, number>, set: Map<relPath, primitive> }
const pendingBuffers = new Map();
const trackedGameRounds = new Set();
let flushTimer = null;
let isFlushing = false;

function getBucket(year, uid) {
    const bucketKey = `${year}/${uid}`;
    let bucket = pendingBuffers.get(bucketKey);
    if (!bucket) {
        bucket = { year, uid, inc: new Map(), set: new Map() };
        pendingBuffers.set(bucketKey, bucket);
    }
    return bucket;
}

function scheduleFlush() {
    if (flushTimer) return;
    flushTimer = setTimeout(() => {
        flushTimer = null;
        flush();
    }, FLUSH_INTERVAL_MS);
}

function queueIncrement(relPath, delta, year = null, uid = null) {
    try {
        const targetUid = uid || getCurrentUid();
        if (!targetUid || !relPath) return;
        const safeDelta = toSafeNumber(delta);
        if (safeDelta <= 0) return;
        const targetYear = year || new Date().getFullYear();
        const bucket = getBucket(targetYear, targetUid);
        const prev = bucket.inc.get(relPath) || 0;
        bucket.inc.set(relPath, prev + safeDelta);
        scheduleFlush();
    } catch (_) {}
}

function queueSet(relPath, value, year = null, uid = null) {
    try {
        const targetUid = uid || getCurrentUid();
        if (!targetUid || !relPath || value === undefined || value === null) return;
        if (typeof value === 'number' && !Number.isFinite(value)) return;
        const targetYear = year || new Date().getFullYear();
        const bucket = getBucket(targetYear, targetUid);
        bucket.set.set(relPath, value);
        scheduleFlush();
    } catch (_) {}
}

function queueActiveDayIfNeeded(uid, year, dateKey) {
    try {
        const lsKey = `orion_stat_day_${uid}`;
        let prev = '';
        try { prev = localStorage.getItem(lsKey) || ''; } catch (_) {}
        if (prev === dateKey) return;
        try { localStorage.setItem(lsKey, dateKey); } catch (_) {}
        queueSet(`activeDays/${dateKey}`, true, year, uid);
    } catch (_) {}
}

export function flush() {
    if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = null;
    }
    if (isFlushing || pendingBuffers.size === 0) return Promise.resolve();
    isFlushing = true;

    const batches = [];
    for (const [key, bucket] of pendingBuffers.entries()) {
        if (bucket.inc.size === 0 && bucket.set.size === 0) {
            pendingBuffers.delete(key);
            continue;
        }
        const payload = {};
        for (const [relPath, delta] of bucket.inc.entries()) {
            const safeDelta = Number(delta);
            if (!Number.isFinite(safeDelta) || safeDelta <= 0) continue;
            payload[relPath] = increment(safeDelta);
        }
        for (const [relPath, val] of bucket.set.entries()) {
            if (val === undefined || val === null) continue;
            if (typeof val === 'number' && !Number.isFinite(val)) continue;
            payload[relPath] = val;
        }
        pendingBuffers.delete(key);
        if (Object.keys(payload).length > 0) {
            batches.push({
                basePath: `userStats/${bucket.year}/${bucket.uid}`,
                payload
            });
        }
    }

    if (batches.length === 0) {
        isFlushing = false;
        return Promise.resolve();
    }

    const promises = batches.map((batch) => {
        try {
            return update(ref(db, batch.basePath), batch.payload).catch(() => {});
        } catch (_) {
            return Promise.resolve();
        }
    });

    return Promise.allSettled(promises).finally(() => {
        isFlushing = false;
        if (pendingBuffers.size > 0) {
            scheduleFlush();
        }
    });
}

function updateLongestCallSeconds(totalSessionSeconds) {
    try {
        const uid = getCurrentUid();
        const safeSec = Math.round(toSafeNumber(totalSessionSeconds));
        if (!uid || safeSec <= 0) return;
        const year = new Date().getFullYear();
        const maxRef = ref(db, `userStats/${year}/${uid}/voice/longestCallSeconds`);
        runTransaction(maxRef, (curr) => {
            const currentVal = Number(curr);
            const safeCurr = Number.isFinite(currentVal) && currentVal > 0 ? currentVal : 0;
            return safeSec > safeCurr ? safeSec : safeCurr;
        }).catch(() => {});
    } catch (_) {}
}

export const statsApi = {
    sanitizeStatKey,
    flush,

    trackMessage({ chatId = '', chatType = 'dm', groupId = null, text = '', isReply = false, mentionCount = 0 } = {}) {
        try {
            const uid = getCurrentUid();
            if (!uid) return;
            const { year, dateKey, hour } = getLocalYearAndDateKey(new Date());
            const resolvedType = (chatType === 'group' || chatType === 'channel' || groupId) ? 'group' : 'dm';
            const words = countWords(text);
            const safeMentions = Math.max(0, Math.round(toSafeNumber(mentionCount)));

            queueIncrement('messages/total', 1, year, uid);
            queueIncrement(resolvedType === 'group' ? 'messages/group' : 'messages/dm', 1, year, uid);
            if (words > 0) queueIncrement('messages/words', words, year, uid);
            if (isReply) queueIncrement('messages/replies', 1, year, uid);
            if (safeMentions > 0) queueIncrement('messages/mentionsSent', safeMentions, year, uid);
            queueIncrement(`hours/${hour}`, 1, year, uid);

            if (chatId) {
                const safeChatId = sanitizeStatKey(chatId);
                queueIncrement(`topChats/${safeChatId}/count`, 1, year, uid);
                queueSet(`topChats/${safeChatId}/type`, resolvedType, year, uid);
            }

            queueActiveDayIfNeeded(uid, year, dateKey);
        } catch (_) {}
    },

    trackReaction() {
        try {
            const uid = getCurrentUid();
            if (!uid) return;
            const { year, dateKey } = getLocalYearAndDateKey(new Date());
            queueIncrement('messages/reactionsGiven', 1, year, uid);
            queueActiveDayIfNeeded(uid, year, dateKey);
        } catch (_) {}
    },

    trackMedia({ kind = '', count = 1, durationSec = 0, bytes = 0 } = {}) {
        try {
            const uid = getCurrentUid();
            if (!uid || !kind) return;
            const { year, dateKey } = getLocalYearAndDateKey(new Date());
            const safeCount = Math.max(1, Math.round(toSafeNumber(count) || 1));
            const safeDuration = Math.max(0, Math.round(toSafeNumber(durationSec)));
            const safeBytes = Math.max(0, Math.round(toSafeNumber(bytes)));

            if (kind === 'photo') {
                queueIncrement('media/photosSent', safeCount, year, uid);
                if (safeBytes > 0) queueIncrement('media/totalBytes', safeBytes, year, uid);
            } else if (kind === 'video') {
                queueIncrement('media/videosSent', safeCount, year, uid);
                if (safeDuration > 0) queueIncrement('media/videoSecondsSent', safeDuration, year, uid);
                if (safeBytes > 0) queueIncrement('media/totalBytes', safeBytes, year, uid);
            } else if (kind === 'voice_note') {
                queueIncrement('media/voiceNotesSent', safeCount, year, uid);
                if (safeDuration > 0) queueIncrement('media/voiceNoteSecondsSent', safeDuration, year, uid);
                if (safeBytes > 0) queueIncrement('media/totalBytes', safeBytes, year, uid);
            } else if (kind === 'sticker') {
                queueIncrement('media/stickersSent', safeCount, year, uid);
            } else if (kind === 'gif') {
                queueIncrement('media/gifsSent', safeCount, year, uid);
            } else if (kind === 'file') {
                queueIncrement('media/filesSent', safeCount, year, uid);
                if (safeBytes > 0) queueIncrement('media/totalBytes', safeBytes, year, uid);
            } else {
                return;
            }
            queueActiveDayIfNeeded(uid, year, dateKey);
        } catch (_) {}
    },

    trackVoiceJoin(roomId = '') {
        try {
            const uid = getCurrentUid();
            if (!uid) return;
            const { year, dateKey } = getLocalYearAndDateKey(new Date());
            queueIncrement('voice/callsJoined', 1, year, uid);
            if (roomId) {
                const safeRoom = sanitizeStatKey(roomId);
                queueIncrement(`voice/byRoom/${safeRoom}`, 1, year, uid);
            }
            queueActiveDayIfNeeded(uid, year, dateKey);
        } catch (_) {}
    },

    trackVoiceHeartbeat(seconds = 60) {
        try {
            const uid = getCurrentUid();
            const safeSec = Math.round(toSafeNumber(seconds));
            if (!uid || safeSec <= 0) return;
            const { year, dateKey } = getLocalYearAndDateKey(new Date());
            queueIncrement('voice/totalSeconds', safeSec, year, uid);
            queueActiveDayIfNeeded(uid, year, dateKey);
        } catch (_) {}
    },

    trackVoiceLeave(totalSessionSeconds = 0) {
        try {
            const safeSec = Math.round(toSafeNumber(totalSessionSeconds));
            if (safeSec > 0) {
                updateLongestCallSeconds(safeSec);
            }
            flush();
        } catch (_) {}
    },

    trackWatchTogether({ videosAdded = 0, watchSeconds = 0 } = {}) {
        try {
            const uid = getCurrentUid();
            if (!uid) return;
            const { year, dateKey } = getLocalYearAndDateKey(new Date());
            const safeVideos = Math.round(toSafeNumber(videosAdded));
            const safeWatch = Math.round(toSafeNumber(watchSeconds));
            if (safeVideos > 0) queueIncrement('watchTogether/videosQueued', safeVideos, year, uid);
            if (safeWatch > 0) queueIncrement('watchTogether/watchSeconds', safeWatch, year, uid);
            if (safeVideos > 0 || safeWatch > 0) queueActiveDayIfNeeded(uid, year, dateKey);
        } catch (_) {}
    },

    trackGame({ gameId = '', played = 0, won = 0, roundKey = '', extra = {} } = {}) {
        try {
            const uid = getCurrentUid();
            if (!uid || !gameId) return;
            const safeGameId = sanitizeStatKey(gameId).toLowerCase();

            if (roundKey && (played > 0 || won > 0)) {
                const dedupeId = `${uid}:${safeGameId}:${String(roundKey)}`;
                if (trackedGameRounds.has(dedupeId)) return;
                const lsRoundsKey = `orion_stat_rounds_${uid}`;
                let storedRounds = [];
                try {
                    const rawStored = localStorage.getItem(lsRoundsKey);
                    if (rawStored) storedRounds = JSON.parse(rawStored);
                    if (!Array.isArray(storedRounds)) storedRounds = [];
                } catch (_) {
                    storedRounds = [];
                }
                if (storedRounds.includes(dedupeId)) {
                    trackedGameRounds.add(dedupeId);
                    return;
                }
                trackedGameRounds.add(dedupeId);
                storedRounds.push(dedupeId);
                if (storedRounds.length > 60) storedRounds = storedRounds.slice(-60);
                try { localStorage.setItem(lsRoundsKey, JSON.stringify(storedRounds)); } catch (_) {}
            }

            const { year, dateKey } = getLocalYearAndDateKey(new Date());
            const safePlayed = Math.round(toSafeNumber(played));
            const safeWon = Math.round(toSafeNumber(won));

            if (safePlayed > 0) {
                queueIncrement('games/totalPlayed', safePlayed, year, uid);
                queueIncrement(`games/byGame/${safeGameId}/played`, safePlayed, year, uid);
            }
            if (safeWon > 0) {
                queueIncrement('games/totalWon', safeWon, year, uid);
                queueIncrement(`games/byGame/${safeGameId}/won`, safeWon, year, uid);
            }
            if (extra && typeof extra === 'object') {
                Object.entries(extra).forEach(([k, v]) => {
                    const safeVal = Math.round(toSafeNumber(v));
                    if (safeVal > 0) {
                        queueIncrement(`games/extras/${sanitizeStatKey(k)}`, safeVal, year, uid);
                    }
                });
            }
            if (safePlayed > 0 || safeWon > 0) {
                queueActiveDayIfNeeded(uid, year, dateKey);
            }
        } catch (_) {}
    },

    async getYearStats(year = new Date().getFullYear()) {
        try {
            const uid = getCurrentUid();
            if (!uid) return null;
            await flush();
            const snap = await get(ref(db, `userStats/${year}/${uid}`));
            const raw = snap.val() || {};

            const messages = raw.messages || {};
            const media = raw.media || {};
            const voice = raw.voice || {};
            const watchTogether = raw.watchTogether || {};
            const games = raw.games || {};
            const activeDayKeys = Object.keys(raw.activeDays || {}).filter((k) => Boolean(raw.activeDays[k])).sort();
            const hoursObj = raw.hours || {};

            let peakHour = null;
            let peakHourCount = 0;
            Object.entries(hoursObj).forEach(([hr, cnt]) => {
                const n = Number(cnt || 0);
                if (n > peakHourCount) {
                    peakHourCount = n;
                    peakHour = Number(hr);
                }
            });

            const topChats = Object.entries(raw.topChats || {})
                .map(([chatId, info]) => ({
                    chatId,
                    count: Number(info?.count || 0),
                    type: info?.type || 'dm'
                }))
                .sort((a, b) => b.count - a.count)
                .slice(0, 10);

            const voiceTotalSec = Number(voice.totalSeconds || 0);
            const voiceLongestSec = Number(voice.longestCallSeconds || 0);
            const wtWatchSec = Number(watchTogether.watchSeconds || 0);
            const videoSec = Number(media.videoSecondsSent || 0);
            const voiceNoteSec = Number(media.voiceNoteSecondsSent || 0);
            const totalBytes = Number(media.totalBytes || 0);

            return {
                year: Number(year),
                uid,
                activeDaysCount: activeDayKeys.length,
                longestStreakDays: computeLongestStreak(activeDayKeys),
                peakHour,
                peakHourCount,
                messages: {
                    total: Number(messages.total || 0),
                    dm: Number(messages.dm || 0),
                    group: Number(messages.group || 0),
                    words: Number(messages.words || 0),
                    replies: Number(messages.replies || 0),
                    mentionsSent: Number(messages.mentionsSent || 0),
                    reactionsGiven: Number(messages.reactionsGiven || 0)
                },
                topChats,
                media: {
                    photosSent: Number(media.photosSent || 0),
                    videosSent: Number(media.videosSent || 0),
                    videoMinutesSent: Number((videoSec / 60).toFixed(1)),
                    videoSecondsSent: videoSec,
                    voiceNotesSent: Number(media.voiceNotesSent || 0),
                    voiceNoteMinutesSent: Number((voiceNoteSec / 60).toFixed(1)),
                    voiceNoteSecondsSent: voiceNoteSec,
                    stickersSent: Number(media.stickersSent || 0),
                    gifsSent: Number(media.gifsSent || 0),
                    filesSent: Number(media.filesSent || 0),
                    totalBytes,
                    totalMB: Number((totalBytes / (1024 * 1024)).toFixed(2))
                },
                voice: {
                    callsJoined: Number(voice.callsJoined || 0),
                    totalSeconds: voiceTotalSec,
                    totalMinutes: Number((voiceTotalSec / 60).toFixed(1)),
                    totalHours: Number((voiceTotalSec / 3600).toFixed(2)),
                    longestCallSeconds: voiceLongestSec,
                    longestCallMinutes: Number((voiceLongestSec / 60).toFixed(1))
                },
                watchTogether: {
                    videosQueued: Number(watchTogether.videosQueued || 0),
                    watchSeconds: wtWatchSec,
                    watchMinutes: Number((wtWatchSec / 60).toFixed(1)),
                    watchHours: Number((wtWatchSec / 3600).toFixed(2))
                },
                games: {
                    totalPlayed: Number(games.totalPlayed || 0),
                    totalWon: Number(games.totalWon || 0),
                    byGame: games.byGame || {},
                    extras: games.extras || {}
                },
                raw
            };
        } catch (_) {
            return null;
        }
    }
};

if (typeof window !== 'undefined') {
    window.Orion = window.Orion || Orion;
    window.Orion.stats = statsApi;

    const flushSafely = () => {
        try { flush(); } catch (_) {}
    };

    if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'hidden') flushSafely();
        });
    }
    window.addEventListener('pagehide', flushSafely);
    window.addEventListener('beforeunload', flushSafely);
}

export default statsApi;
