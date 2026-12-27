// ============================================================================
// Orion Chat — Unified Cache-First Asset Engine & Performance Tier Manager
// (Classic IIFE Browser Script, ZERO import/export)
// Buckets:
//   1. orion-image-cache-v1  (photos, avatars, stickers, GIFs, link thumbnails)
//   2. orion-poster-cache-v1 (video front-frame WebP poster images)
//   3. orion-video-cache-v1  (played chat videos)
// Paired with RAM blob: URL LRU maps that always revokeObjectURL on eviction.
// Includes strict 1-at-a-time serial legacy video poster extractor.
// ============================================================================
(function () {
    'use strict';

    window.Orion = window.Orion || {};

    var PERF_MODE_KEY = 'orion_perf_mode';
    var VIDEO_CACHE_NAME = 'orion-video-cache-v1';
    var IMG_CACHE_NAME = 'orion-image-cache-v1';
    var POSTER_CACHE_NAME = 'orion-poster-cache-v1';
    var PICKER_CACHE_NAME = 'orion-picker-cache-v1';

    var VIDEO_INDEX_KEY = 'orion_video_cache_index_v1';
    var IMG_INDEX_KEY = 'orion_image_cache_index_v1';
    var POSTER_INDEX_KEY = 'orion_poster_cache_index_v1';
    var PICKER_INDEX_KEY = 'orion_picker_cache_index_v1';

    var pickerMemory = new Map();

    var hasCacheApi = (typeof window !== 'undefined' && 'caches' in window && typeof window.caches.open === 'function');

    // ---------------- Device Tier & Performance Mode ----------------
    var _detectedRamGb = Number((typeof navigator !== 'undefined' && navigator.deviceMemory) || 0);
    var _detectedCores = Number((typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 0);
    var _deviceRamResolved = false;

    function readPerfMode() {
        try {
            var v = String(localStorage.getItem(PERF_MODE_KEY) || 'auto').toLowerCase();
            if (v === 'high' || v === 'lite' || v === 'auto') return v;
        } catch (_) {}
        return 'auto';
    }

    var _perfMode = readPerfMode();

    function computeHardwareTier() {
        var ram = _detectedRamGb;
        if (ram > 0 && ram <= 4) return 'low';
        // Chromium caps navigator.deviceMemory at 8 even on 12GB-16GB flagship devices
        if (ram >= 8 && (_detectedCores === 0 || _detectedCores >= 8)) return 'high';
        if (ram > 4) return 'mid';
        // Fallback if navigator.deviceMemory is unavailable
        if (window.Orion && window.Orion._isLowRamDevice === true) return 'low';
        return 'mid';
    }

    function getEffectiveTier() {
        if (_perfMode === 'lite') return 'low';
        if (_perfMode === 'high') return 'high';
        return computeHardwareTier();
    }

    var TIER_CAPS = {
        low: {
            domPool: 3,
            maxMessagesPerChat: 45,
            maxCachedChats: 20,
            prewarmChats: 2,
            ramImages: 75,
            ramPosters: 50,
            ramVideos: 5,
            ramBytes: 45 * 1024 * 1024,
            diskImages: 150,
            diskPosters: 120,
            diskVideos: 12
        },
        mid: {
            domPool: 5,
            maxMessagesPerChat: 60,
            maxCachedChats: 35,
            prewarmChats: 4,
            ramImages: 160,
            ramPosters: 100,
            ramVideos: 10,
            ramBytes: 96 * 1024 * 1024,
            diskImages: 320,
            diskPosters: 200,
            diskVideos: 22
        },
        high: {
            domPool: 14,
            maxMessagesPerChat: 100,
            maxCachedChats: 60,
            prewarmChats: 8,
            ramImages: 450,
            ramPosters: 180,
            ramVideos: 28,
            ramBytes: 260 * 1024 * 1024,
            diskImages: 750,
            diskPosters: 320,
            diskVideos: 50
        }
    };

    function getCaps() {
        return TIER_CAPS[getEffectiveTier()] || TIER_CAPS.mid;
    }

    function applyPerfBodyClasses() {
        if (typeof document === 'undefined' || !document.body) return;
        var tier = getEffectiveTier();
        var isLite = (tier === 'low');
        document.body.classList.toggle('orion-perf-lite', isLite);
        document.body.classList.toggle('orion-perf-high', tier === 'high');
        if (window.Orion) window.Orion._isLowRamDevice = isLite;
        if (isLite && typeof window.Orion?.pauseAmbientEffects === 'function') {
            window.Orion.pauseAmbientEffects('perf-lite', 0);
        } else if (!isLite && typeof window.Orion?.resumeAmbientEffects === 'function') {
            window.Orion.resumeAmbientEffects('perf-lite');
        }
    }

    function setPerfMode(mode) {
        var clean = String(mode || 'auto').toLowerCase();
        if (clean !== 'auto' && clean !== 'high' && clean !== 'lite') clean = 'auto';
        _perfMode = clean;
        try { localStorage.setItem(PERF_MODE_KEY, clean); } catch (_) {}
        applyPerfBodyClasses();
        if (getEffectiveTier() === 'low') {
            try {
                if (localStorage.getItem('orion_monopoly_perf') === null) {
                    localStorage.setItem('orion_monopoly_perf', JSON.stringify({
                        use2DTokens: true,
                        fastAnimations: false,
                        lowPower3D: true
                    }));
                }
            } catch (_) {}
        }
        // Trim caches immediately to match new caps
        evictRamBucket(imgMemory, function () { return getCaps().ramImages; });
        evictRamBucket(posterMemory, function () { return getCaps().ramPosters; });
        evictVideoRamIfNeeded();
        if (typeof window.Orion?.trimChatViewPool === 'function') {
            window.Orion.trimChatViewPool();
        }
        return clean;
    }

    // Refine RAM detection asynchronously via @capacitor/device if present
    (function probeDeviceRam() {
        if (_deviceRamResolved) return;
        _deviceRamResolved = true;
        try {
            var devPlugin = window.Orion?.native?.device || window.Capacitor?.Plugins?.Device;
            if (devPlugin && typeof devPlugin.getInfo === 'function') {
                Promise.resolve(devPlugin.getInfo()).then(function (info) {
                    var totalMem = Number((info && (info.memTotal || info.realDiskTotal)) || 0);
                    if (totalMem > 0 && !_detectedRamGb) {
                        var gb = totalMem / (1024 * 1024 * 1024);
                        if (gb > 0 && gb < 64) _detectedRamGb = gb;
                    }
                    applyPerfBodyClasses();
                }).catch(function () {});
            }
        } catch (_) {}
        if (typeof document !== 'undefined') {
            if (document.body) applyPerfBodyClasses();
            else document.addEventListener('DOMContentLoaded', applyPerfBodyClasses, { once: true });
        }
    })();

    // ---------------- Shared Disk Index Helpers (RAM-cached + Debounced Write) ----------------
    var _diskIndices = {};
    var _diskFlushTimers = {};

    function getDiskIndex(indexKey) {
        if (_diskIndices[indexKey]) return _diskIndices[indexKey];
        try {
            var raw = localStorage.getItem(indexKey);
            var parsed = raw ? JSON.parse(raw) : [];
            _diskIndices[indexKey] = Array.isArray(parsed) ? parsed : [];
        } catch (_) {
            _diskIndices[indexKey] = [];
        }
        return _diskIndices[indexKey];
    }

    function scheduleDiskIndexWrite(indexKey) {
        if (_diskFlushTimers[indexKey]) return;
        _diskFlushTimers[indexKey] = setTimeout(function () {
            _diskFlushTimers[indexKey] = null;
            try {
                localStorage.setItem(indexKey, JSON.stringify(_diskIndices[indexKey] || []));
            } catch (_) {}
        }, 800);
    }

    function touchDiskIndex(cacheName, indexKey, url, size, getMaxFn) {
        var list = getDiskIndex(indexKey).filter(function (e) { return e && e.url && e.url !== url; });
        list.push({ url: url, size: Number(size || 0), lastUsed: Date.now() });
        var maxItems = getMaxFn();
        var evicted = [];
        if (list.length > maxItems) {
            list.sort(function (a, b) { return (a.lastUsed || 0) - (b.lastUsed || 0); });
            while (list.length > maxItems) evicted.push(list.shift());
        }
        _diskIndices[indexKey] = list;
        scheduleDiskIndexWrite(indexKey);
        if (evicted.length > 0 && hasCacheApi) {
            window.caches.open(cacheName).then(function (cache) {
                evicted.forEach(function (item) {
                    if (item && item.url) cache.delete(item.url).catch(function () {});
                });
            }).catch(function () {});
        }
    }

    function evictRamBucket(map, getMaxFn) {
        var maxItems = getMaxFn();
        while (map.size > maxItems) {
            var oldestKey = null;
            var oldestTime = Infinity;
            map.forEach(function (entry, key) {
                if (entry.lastUsed < oldestTime) {
                    oldestTime = entry.lastUsed;
                    oldestKey = key;
                }
            });
            if (!oldestKey) break;
            var victim = map.get(oldestKey);
            map.delete(oldestKey);
            if (victim && victim.blobUrl) {
                try { URL.revokeObjectURL(victim.blobUrl); } catch (_) {}
            }
        }
    }

    // ---------------- Tier 1/2 Video Cache ('orion-video-cache-v1') ----------------
    var videoMemory = new Map(); // url -> { blobUrl, size, lastUsed }
    var videoMemoryBytes = 0;
    var videoInFlight = new Map();

    function isBlobUrlAttachedToLiveVideo(blobUrl) {
        if (!blobUrl || typeof document === 'undefined') return false;
        try {
            var vids = document.querySelectorAll('video');
            for (var i = 0; i < vids.length; i++) {
                var v = vids[i];
                if (v && (v.currentSrc === blobUrl || v.src === blobUrl)) return true;
            }
        } catch (_) {}
        return false;
    }

    function evictVideoRamIfNeeded() {
        var caps = getCaps();
        var tried = 0;
        var maxTries = videoMemory.size + 1;
        while ((videoMemory.size > caps.ramVideos || videoMemoryBytes > caps.ramBytes) && tried < maxTries) {
            tried++;
            var oldestKey = null;
            var oldestTime = Infinity;
            videoMemory.forEach(function (entry, key) {
                if (entry.lastUsed < oldestTime && !isBlobUrlAttachedToLiveVideo(entry.blobUrl)) {
                    oldestTime = entry.lastUsed;
                    oldestKey = key;
                }
            });
            if (!oldestKey) break;
            var victim = videoMemory.get(oldestKey);
            videoMemory.delete(oldestKey);
            if (victim) {
                videoMemoryBytes = Math.max(0, videoMemoryBytes - Number(victim.size || 0));
                try { URL.revokeObjectURL(victim.blobUrl); } catch (_) {}
            }
        }
    }

    function putVideoMemory(url, blob) {
        if (!url || !blob) return url;
        var existing = videoMemory.get(url);
        if (existing) {
            existing.lastUsed = Date.now();
            return existing.blobUrl;
        }
        try {
            var blobUrl = URL.createObjectURL(blob);
            var size = Number(blob.size || 0);
            videoMemory.set(url, { blobUrl: blobUrl, size: size, lastUsed: Date.now() });
            videoMemoryBytes += size;
            evictVideoRamIfNeeded();
            return blobUrl;
        } catch (_) {
            return url;
        }
    }

    function getSync(url) {
        if (!url || typeof url !== 'string') return null;
        if (url.indexOf('blob:') === 0 || url.indexOf('data:') === 0) return url;
        var entry = videoMemory.get(url);
        if (!entry) return null;
        entry.lastUsed = Date.now();
        return entry.blobUrl;
    }

    function getOrFetch(url) {
        if (!url || typeof url !== 'string') return Promise.resolve(url);
        if (url.indexOf('blob:') === 0 || url.indexOf('data:') === 0) return Promise.resolve(url);

        var syncHit = getSync(url);
        if (syncHit) return Promise.resolve(syncHit);
        if (videoInFlight.has(url)) return videoInFlight.get(url);

        var p = (hasCacheApi
            ? window.caches.open(VIDEO_CACHE_NAME).then(function (cache) { return cache.match(url); }).catch(function () { return null; })
            : Promise.resolve(null)
        ).then(function (cachedRes) {
            if (cachedRes) {
                var cachedCt = String((cachedRes.headers && cachedRes.headers.get('content-type')) || '').toLowerCase();
                if (cachedCt.indexOf('text/html') === 0 || cachedCt.indexOf('application/json') === 0) {
                    if (hasCacheApi) {
                        window.caches.open(VIDEO_CACHE_NAME).then(function (c) { return c.delete(url); }).catch(function () {});
                    }
                    return url;
                }
                return cachedRes.blob().then(function (blob) {
                    var bt = String((blob && blob.type) || '').toLowerCase();
                    if (blob && blob.size > 0 && bt.indexOf('text/html') !== 0 && bt.indexOf('application/json') !== 0) {
                        touchDiskIndex(VIDEO_CACHE_NAME, VIDEO_INDEX_KEY, url, blob.size, function () { return getCaps().diskVideos; });
                        return putVideoMemory(url, blob);
                    }
                    return url;
                });
            }
            return fetch(url, { mode: 'cors' }).then(function (res) {
                if (!res || !res.ok) return url;
                var netCt = String((res.headers && res.headers.get('content-type')) || '').toLowerCase();
                if (netCt.indexOf('text/html') === 0 || netCt.indexOf('application/json') === 0) return url;
                var cloneForDisk = null;
                try { cloneForDisk = res.clone(); } catch (_) {}
                return res.blob().then(function (blob) {
                    var bt = String((blob && blob.type) || '').toLowerCase();
                    if (!blob || blob.size === 0 || bt.indexOf('text/html') === 0 || bt.indexOf('application/json') === 0) return url;
                    var blobUrl = putVideoMemory(url, blob);
                    if (cloneForDisk && hasCacheApi) {
                        window.caches.open(VIDEO_CACHE_NAME).then(function (cache) {
                            return cache.put(url, cloneForDisk).then(function () {
                                touchDiskIndex(VIDEO_CACHE_NAME, VIDEO_INDEX_KEY, url, blob.size, function () { return getCaps().diskVideos; });
                            });
                        }).catch(function () {});
                    }
                    return blobUrl;
                });
            }).catch(function () { return url; });
        }).finally(function () {
            videoInFlight.delete(url);
        });

        videoInFlight.set(url, p);
        return p;
    }

    // ---------------- Image / Avatar / Sticker / Thumbnail Cache ('orion-image-cache-v1') ----------------
    var imgMemory = new Map(); // url -> { blobUrl, size, lastUsed }
    var imgInFlight = new Map();

    function putGenericRam(map, url, blob, getMaxFn) {
        if (!url || !blob) return url;
        var existing = map.get(url);
        if (existing) {
            existing.lastUsed = Date.now();
            return existing.blobUrl;
        }
        try {
            var bUrl = URL.createObjectURL(blob);
            map.set(url, { blobUrl: bUrl, size: Number(blob.size || 0), lastUsed: Date.now() });
            evictRamBucket(map, getMaxFn);
            return bUrl;
        } catch (_) {
            return url;
        }
    }

    function getImgSync(url) {
        if (!url || typeof url !== 'string') return null;
        if (url.indexOf('blob:') === 0 || url.indexOf('data:') === 0) return url;
        var entry = imgMemory.get(url);
        if (!entry) return null;
        entry.lastUsed = Date.now();
        return entry.blobUrl;
    }

    function getOrFetchImage(url) {
        if (!url || typeof url !== 'string') return Promise.resolve(url);
        if (url.indexOf('blob:') === 0 || url.indexOf('data:') === 0) return Promise.resolve(url);
        var hit = getImgSync(url);
        if (hit) return Promise.resolve(hit);
        if (imgInFlight.has(url)) return imgInFlight.get(url);

        var p = (hasCacheApi
            ? window.caches.open(IMG_CACHE_NAME).then(function (cache) { return cache.match(url); }).catch(function () { return null; })
            : Promise.resolve(null)
        ).then(function (res) {
            if (res) {
                return res.blob().then(function (blob) {
                    if (blob && blob.size > 0) {
                        touchDiskIndex(IMG_CACHE_NAME, IMG_INDEX_KEY, url, blob.size, function () { return getCaps().diskImages; });
                        return putGenericRam(imgMemory, url, blob, function () { return getCaps().ramImages; });
                    }
                    return url;
                });
            }
            return fetch(url, { mode: 'cors' }).then(function (netRes) {
                if (!netRes || !netRes.ok) return url;
                var clone = null;
                try { clone = netRes.clone(); } catch (_) {}
                return netRes.blob().then(function (blob) {
                    if (!blob || blob.size === 0) return url;
                    var bUrl = putGenericRam(imgMemory, url, blob, function () { return getCaps().ramImages; });
                    if (clone && hasCacheApi) {
                        window.caches.open(IMG_CACHE_NAME).then(function (c) {
                            return c.put(url, clone).then(function () {
                                touchDiskIndex(IMG_CACHE_NAME, IMG_INDEX_KEY, url, blob.size, function () { return getCaps().diskImages; });
                            });
                        }).catch(function () {});
                    }
                    return bUrl;
                });
            }).catch(function () { return url; });
        }).finally(function () { imgInFlight.delete(url); });

        imgInFlight.set(url, p);
        return p;
    }

    // ---------------- Dedicated Video Poster Cache ('orion-poster-cache-v1') ----------------
    var posterMemory = new Map(); // keyUrl -> { blobUrl, size, lastUsed }
    var posterInFlight = new Map();

    function posterCacheKey(key) {
        if (!key) return '';
        // Ensure valid URL key for CacheStorage
        if (/^https?:\/\//i.test(key)) return key + (key.indexOf('#') === -1 ? '#orion-poster' : '');
        return 'https://orion.local/poster/' + encodeURIComponent(key);
    }

    function getPosterSync(key) {
        if (!key || typeof key !== 'string') return null;
        if (key.indexOf('blob:') === 0 || key.indexOf('data:') === 0) return key;
        var entry = posterMemory.get(key);
        if (!entry) return null;
        entry.lastUsed = Date.now();
        return entry.blobUrl;
    }

    function putPosterBlob(key, blob) {
        if (!key || !blob || blob.size === 0) return Promise.resolve(null);
        var bUrl = putGenericRam(posterMemory, key, blob, function () { return getCaps().ramPosters; });
        if (hasCacheApi) {
            var cKey = posterCacheKey(key);
            var headers = { 'Content-Type': blob.type || 'image/webp' };
            var resp = new Response(blob, { headers: headers });
            window.caches.open(POSTER_CACHE_NAME).then(function (c) {
                return c.put(cKey, resp).then(function () {
                    touchDiskIndex(POSTER_CACHE_NAME, POSTER_INDEX_KEY, cKey, blob.size, function () { return getCaps().diskPosters; });
                });
            }).catch(function () {});
        }
        return Promise.resolve(bUrl);
    }

    function getOrFetchPoster(posterUrl) {
        if (!posterUrl || typeof posterUrl !== 'string') return Promise.resolve(null);
        if (posterUrl.indexOf('blob:') === 0 || posterUrl.indexOf('data:') === 0) return Promise.resolve(posterUrl);
        var hit = getPosterSync(posterUrl);
        if (hit) return Promise.resolve(hit);
        if (posterInFlight.has(posterUrl)) return posterInFlight.get(posterUrl);

        var cKey = posterCacheKey(posterUrl);
        var p = (hasCacheApi
            ? window.caches.open(POSTER_CACHE_NAME).then(function (cache) { return cache.match(cKey); }).catch(function () { return null; })
            : Promise.resolve(null)
        ).then(function (res) {
            if (res) {
                return res.blob().then(function (blob) {
                    if (blob && blob.size > 0) {
                        touchDiskIndex(POSTER_CACHE_NAME, POSTER_INDEX_KEY, cKey, blob.size, function () { return getCaps().diskPosters; });
                        return putGenericRam(posterMemory, posterUrl, blob, function () { return getCaps().ramPosters; });
                    }
                    return null;
                });
            }
            return fetch(posterUrl, { mode: 'cors' }).then(function (netRes) {
                if (!netRes || !netRes.ok) return null;
                return netRes.blob().then(function (blob) {
                    if (!blob || blob.size === 0) return null;
                    return putPosterBlob(posterUrl, blob);
                });
            }).catch(function () { return null; });
        }).finally(function () { posterInFlight.delete(posterUrl); });

        posterInFlight.set(posterUrl, p);
        return p;
    }

    // Strict 1-at-a-time serial queue for extracting front-frame posters of older videos
    var _legacyQueue = [];
    var _legacyRunning = false;
    var _legacyFailed = new Set();

    function processLegacyPosterQueue() {
        if (_legacyRunning || _legacyQueue.length === 0) return;
        _legacyRunning = true;
        var job = _legacyQueue.shift();
        var videoUrl = job.videoUrl;
        var resolve = job.resolve;

        var finish = function (result) {
            _legacyRunning = false;
            resolve(result);
            setTimeout(processLegacyPosterQueue, 60);
        };

        var syncHit = getPosterSync(videoUrl);
        if (syncHit) { finish(syncHit); return; }

        var cKey = posterCacheKey(videoUrl);
        var checkDisk = hasCacheApi
            ? window.caches.open(POSTER_CACHE_NAME).then(function (c) { return c.match(cKey); }).catch(function () { return null; })
            : Promise.resolve(null);

        checkDisk.then(function (cachedRes) {
            if (cachedRes) {
                return cachedRes.blob().then(function (blob) {
                    if (blob && blob.size > 0) {
                        var bUrl = putGenericRam(posterMemory, videoUrl, blob, function () { return getCaps().ramPosters; });
                        finish(bUrl);
                        return;
                    }
                    extractFrameFromVideo();
                });
            }
            extractFrameFromVideo();
        }).catch(function () { extractFrameFromVideo(); });

        function extractFrameFromVideo() {
            if (_legacyFailed.has(videoUrl)) { finish(null); return; }
            var done = false;
            var v = document.createElement('video');
            v.muted = true;
            v.playsInline = true;
            v.crossOrigin = 'anonymous';
            v.preload = 'metadata';

            var cleanup = function () {
                try { v.pause(); } catch (_) {}
                try { v.removeAttribute('src'); v.load(); } catch (_) {}
            };

            var timeoutId = setTimeout(function () {
                if (done) return;
                done = true;
                _legacyFailed.add(videoUrl);
                cleanup();
                finish(null);
            }, 9000);

            var captureNow = function () {
                if (done) return;
                done = true;
                clearTimeout(timeoutId);
                try {
                    var vw = v.videoWidth || 0;
                    var vh = v.videoHeight || 0;
                    if (vw <= 0 || vh <= 0) {
                        _legacyFailed.add(videoUrl);
                        cleanup();
                        finish(null);
                        return;
                    }
                    var scale = Math.min(1, 480 / vw);
                    var cw = Math.max(1, Math.round(vw * scale));
                    var ch = Math.max(1, Math.round(vh * scale));
                    var canvas = document.createElement('canvas');
                    canvas.width = cw;
                    canvas.height = ch;
                    var ctx = canvas.getContext('2d');
                    ctx.drawImage(v, 0, 0, cw, ch);
                    cleanup();
                    var onBlob = function (blob) {
                        if (!blob || blob.size === 0) {
                            _legacyFailed.add(videoUrl);
                            finish(null);
                            return;
                        }
                        putPosterBlob(videoUrl, blob).then(finish);
                    };
                    if (canvas.toBlob) {
                        canvas.toBlob(function (b) {
                            if (b) onBlob(b);
                            else canvas.toBlob(onBlob, 'image/jpeg', 0.72);
                        }, 'image/webp', 0.72);
                    } else {
                        _legacyFailed.add(videoUrl);
                        finish(null);
                    }
                } catch (_) {
                    _legacyFailed.add(videoUrl);
                    cleanup();
                    finish(null);
                }
            };

            v.onloadeddata = function () {
                try {
                    var dur = Number(v.duration || 0);
                    var seekTo = (Number.isFinite(dur) && dur > 0.25) ? 0.15 : 0;
                    if (seekTo > 0) {
                        v.onseeked = captureNow;
                        v.currentTime = seekTo;
                    } else {
                        captureNow();
                    }
                } catch (_) {
                    captureNow();
                }
            };
            v.onerror = function () {
                if (done) return;
                done = true;
                clearTimeout(timeoutId);
                _legacyFailed.add(videoUrl);
                cleanup();
                finish(null);
            };
            v.src = videoUrl;
        }
    }

    function extractLegacyPosterQueued(videoUrl) {
        if (!videoUrl || typeof videoUrl !== 'string') return Promise.resolve(null);
        var syncHit = getPosterSync(videoUrl);
        if (syncHit) return Promise.resolve(syncHit);
        if (_legacyFailed.has(videoUrl)) return Promise.resolve(null);
        return new Promise(function (resolve) {
            _legacyQueue.push({ videoUrl: videoUrl, resolve: resolve });
            processLegacyPosterQueue();
        });
    }

    function clear() {
        videoMemory.forEach(function (entry) { try { URL.revokeObjectURL(entry.blobUrl); } catch (_) {} });
        videoMemory.clear();
        videoMemoryBytes = 0;

        imgMemory.forEach(function (entry) { try { URL.revokeObjectURL(entry.blobUrl); } catch (_) {} });
        imgMemory.clear();

        posterMemory.forEach(function (entry) { try { URL.revokeObjectURL(entry.blobUrl); } catch (_) {} });
        posterMemory.clear();

        _legacyQueue.length = 0;
        _legacyFailed.clear();

        _diskIndices[VIDEO_INDEX_KEY] = [];
        _diskIndices[IMG_INDEX_KEY] = [];
        _diskIndices[POSTER_INDEX_KEY] = [];
        try {
            localStorage.setItem(VIDEO_INDEX_KEY, '[]');
            localStorage.setItem(IMG_INDEX_KEY, '[]');
            localStorage.setItem(POSTER_INDEX_KEY, '[]');
        } catch (_) {}

        if (typeof window.Orion?.clearChatViewPool === 'function') {
            window.Orion.clearChatViewPool();
        }
        if (!hasCacheApi) return Promise.resolve(true);
        return Promise.all([
            window.caches.delete(VIDEO_CACHE_NAME).catch(function () {}),
            window.caches.delete(IMG_CACHE_NAME).catch(function () {}),
            window.caches.delete(POSTER_CACHE_NAME).catch(function () {})
        ]).then(function () { return true; });
    }

    function getStats() {
        var videoDisk = getDiskIndex(VIDEO_INDEX_KEY);
        var imgDisk = getDiskIndex(IMG_INDEX_KEY);
        var posterDisk = getDiskIndex(POSTER_INDEX_KEY);
        var totalDiskBytes = videoDisk.reduce(function (acc, item) {
            return acc + Number((item && item.size) || 0);
        }, 0);
        return {
            memoryCount: videoMemory.size,
            memoryBytes: videoMemoryBytes,
            diskCount: videoDisk.length,
            diskBytes: totalDiskBytes,
            imageDiskCount: imgDisk.length,
            posterDiskCount: posterDisk.length,
            pickerDiskCount: readIndex(PICKER_INDEX_KEY).length,
            pickerMemoryCount: pickerMemory.size
        };
    }

    function getPickerSync(url) {
        if (!url || typeof url !== 'string') return null;
        return pickerMemory.get(url) || null;
    }

    function getOrFetchPicker(url) {
        if (!url || typeof url !== 'string' || !/^https?:/i.test(url)) return Promise.resolve(null);
        var hit = pickerMemory.get(url);
        if (hit) return Promise.resolve(hit);
        if (!hasCacheApi) return Promise.resolve(null);
        return window.caches.open(PICKER_CACHE_NAME).then(function (cache) {
            return cache.match(url).then(function (resp) {
                if (resp && resp.ok) {
                    return resp.blob().then(function (blob) {
                        var bUrl = URL.createObjectURL(blob);
                        pickerMemory.set(url, bUrl);
                        return bUrl;
                    });
                }
                return fetch(url, { mode: 'cors', credentials: 'omit' }).then(function (netResp) {
                    if (!netResp || !netResp.ok) return null;
                    var ct = String(netResp.headers && netResp.headers.get ? netResp.headers.get('content-type') : '').toLowerCase();
                    if (ct && !ct.startsWith('image/')) return null;
                    var clone = netResp.clone();
                    return netResp.blob().then(function (blob) {
                        cache.put(url, clone).then(function () {
                            try {
                                var idx = readIndex(PICKER_INDEX_KEY).filter(function (e) { return e && e.url !== url; });
                                idx.push({ url: url, size: blob.size || 0, at: Date.now() });
                                writeIndex(PICKER_INDEX_KEY, idx.slice(-400));
                            } catch (_) {}
                        }).catch(function () {});
                        var bUrl = URL.createObjectURL(blob);
                        pickerMemory.set(url, bUrl);
                        return bUrl;
                    });
                }).catch(function () { return null; });
            });
        }).catch(function () { return null; });
    }

    function preloadPickerUrls(urls, concurrency) {
        var list = Array.isArray(urls) ? Array.from(new Set(urls.filter(function (u) { return typeof u === 'string' && /^https?:/i.test(u); }))) : [];
        if (!list.length) return Promise.resolve(0);
        var limit = Math.max(1, Math.min(4, Number(concurrency) || 3));
        var idx = 0;
        var loaded = 0;
        function next() {
            if (idx >= list.length) return Promise.resolve();
            var url = list[idx++];
            return getOrFetchPicker(url).then(function (res) {
                if (res) loaded++;
                return next();
            }).catch(function () { return next(); });
        }
        var workers = [];
        for (var i = 0; i < Math.min(limit, list.length); i++) workers.push(next());
        return Promise.all(workers).then(function () { return loaded; });
    }

    function clearPickerCache() {
        pickerMemory.forEach(function (bUrl) {
            try { URL.revokeObjectURL(bUrl); } catch (_) {}
        });
        pickerMemory.clear();
        try { localStorage.removeItem(PICKER_INDEX_KEY); } catch (_) {}
        if (!hasCacheApi) return Promise.resolve(true);
        return window.caches.delete(PICKER_CACHE_NAME).catch(function () { return false; });
    }

    window.Orion.perf = {
        getMode: function () { return _perfMode; },
        setMode: setPerfMode,
        getTier: getEffectiveTier,
        getCaps: getCaps,
        isLite: function () { return getEffectiveTier() === 'low'; },
        applyBodyClasses: applyPerfBodyClasses
    };

    function decodeImageOffMainThread(imgEl) {
        if (!imgEl || typeof imgEl.decode !== 'function') return;
        try {
            imgEl.decoding = 'async';
            imgEl.decode().catch(function () {});
        } catch (_) {}
    }

    window.Orion.mediaCache = {
        getSync: getSync,
        getOrFetch: getOrFetch,
        decodeImage: decodeImageOffMainThread,
        image: {
            getSync: getImgSync,
            getOrFetch: getOrFetchImage
        },
        poster: {
            getSync: getPosterSync,
            getOrFetch: getOrFetchPoster,
            putBlob: putPosterBlob,
            extractLegacyPosterQueued: extractLegacyPosterQueued
        },
        picker: {
            getSync: getPickerSync,
            getOrFetch: getOrFetchPicker,
            preloadUrls: preloadPickerUrls,
            clear: clearPickerCache
        },
        clear: function () {
            return Promise.all([
                Promise.resolve(clear()),
                clearPickerCache()
            ]).then(function () { return true; });
        },
        getStats: getStats
    };
})();
