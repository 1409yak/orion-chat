// ============================================================================
// Orion Chat — Two-Tier Video & Media Cache (Classic Browser Script)
// Tier 1: In-Memory blob: URL LRU Map (max 18 items or 180 MB)
// Tier 2: Persistent CacheStorage ('orion-video-cache-v1', max 25 items)
// Graceful CORS / CacheStorage fallback returns original URL with zero errors.
// ============================================================================
(function () {
    'use strict';

    var CACHE_NAME = 'orion-video-cache-v1';
    var INDEX_KEY = 'orion_video_cache_index_v1';
    var MAX_RAM_ITEMS = 18;
    var MAX_RAM_BYTES = 180 * 1024 * 1024;
    var MAX_DISK_ITEMS = 25;

    var memoryCache = new Map(); // url -> { blobUrl, size, lastUsed }
    var memoryBytes = 0;
    var inFlight = new Map(); // url -> Promise<string>
    var hasCacheApi = (typeof window !== 'undefined' && 'caches' in window && typeof window.caches.open === 'function');

    function readDiskIndex() {
        try {
            var raw = localStorage.getItem(INDEX_KEY);
            if (!raw) return [];
            var parsed = JSON.parse(raw);
            return Array.isArray(parsed) ? parsed : [];
        } catch (_) {
            return [];
        }
    }

    function writeDiskIndex(list) {
        try {
            localStorage.setItem(INDEX_KEY, JSON.stringify(list));
        } catch (_) {}
    }

    function touchDiskIndex(url, size) {
        var now = Date.now();
        var list = readDiskIndex().filter(function (e) { return e && e.url && e.url !== url; });
        list.push({ url: url, size: Number(size || 0), lastUsed: now });
        var evicted = [];
        while (list.length > MAX_DISK_ITEMS) {
            list.sort(function (a, b) { return (a.lastUsed || 0) - (b.lastUsed || 0); });
            evicted.push(list.shift());
        }
        writeDiskIndex(list);
        if (evicted.length > 0 && hasCacheApi) {
            window.caches.open(CACHE_NAME).then(function (cache) {
                evicted.forEach(function (item) {
                    if (item && item.url) cache.delete(item.url).catch(function () {});
                });
            }).catch(function () {});
        }
    }

    function evictMemoryIfNeeded() {
        while (memoryCache.size > MAX_RAM_ITEMS || memoryBytes > MAX_RAM_BYTES) {
            var oldestKey = null;
            var oldestTime = Infinity;
            memoryCache.forEach(function (entry, key) {
                if (entry.lastUsed < oldestTime) {
                    oldestTime = entry.lastUsed;
                    oldestKey = key;
                }
            });
            if (!oldestKey) break;
            var victim = memoryCache.get(oldestKey);
            memoryCache.delete(oldestKey);
            if (victim) {
                memoryBytes = Math.max(0, memoryBytes - Number(victim.size || 0));
                try { URL.revokeObjectURL(victim.blobUrl); } catch (_) {}
            }
        }
    }

    function putMemory(url, blob) {
        if (!url || !blob) return url;
        var existing = memoryCache.get(url);
        if (existing) {
            existing.lastUsed = Date.now();
            return existing.blobUrl;
        }
        try {
            var blobUrl = URL.createObjectURL(blob);
            var size = Number(blob.size || 0);
            memoryCache.set(url, { blobUrl: blobUrl, size: size, lastUsed: Date.now() });
            memoryBytes += size;
            evictMemoryIfNeeded();
            return blobUrl;
        } catch (_) {
            return url;
        }
    }

    function getSync(url) {
        if (!url || typeof url !== 'string') return null;
        if (url.indexOf('blob:') === 0 || url.indexOf('data:') === 0) return url;
        var entry = memoryCache.get(url);
        if (!entry) return null;
        entry.lastUsed = Date.now();
        return entry.blobUrl;
    }

    function getOrFetch(url) {
        if (!url || typeof url !== 'string') return Promise.resolve(url);
        if (url.indexOf('blob:') === 0 || url.indexOf('data:') === 0) return Promise.resolve(url);

        var syncHit = getSync(url);
        if (syncHit) return Promise.resolve(syncHit);

        if (inFlight.has(url)) return inFlight.get(url);

        var p = (function () {
            // Tier 2: Persistent CacheStorage check
            var diskCheck = hasCacheApi
                ? window.caches.open(CACHE_NAME).then(function (cache) {
                    return cache.match(url);
                }).catch(function () { return null; })
                : Promise.resolve(null);

            return diskCheck.then(function (cachedRes) {
                if (cachedRes) {
                    return cachedRes.blob().then(function (blob) {
                        if (blob && blob.size > 0) {
                            touchDiskIndex(url, blob.size);
                            return putMemory(url, blob);
                        }
                        return url;
                    });
                }

                // Cache miss: fetch once with CORS
                return fetch(url, { mode: 'cors' }).then(function (res) {
                    if (!res || !res.ok) return url;
                    var cloneForDisk = null;
                    try { cloneForDisk = res.clone(); } catch (_) {}
                    return res.blob().then(function (blob) {
                        if (!blob || blob.size === 0) return url;
                        var blobUrl = putMemory(url, blob);
                        if (cloneForDisk && hasCacheApi) {
                            window.caches.open(CACHE_NAME).then(function (cache) {
                                return cache.put(url, cloneForDisk).then(function () {
                                    touchDiskIndex(url, blob.size);
                                });
                            }).catch(function () {});
                        }
                        return blobUrl;
                    });
                }).catch(function () {
                    // Graceful CORS / offline fallback
                    return url;
                });
            });
        })().finally(function () {
            inFlight.delete(url);
        });

        inFlight.set(url, p);
        return p;
    }

    function clear() {
        memoryCache.forEach(function (entry) {
            try { URL.revokeObjectURL(entry.blobUrl); } catch (_) {}
        });
        memoryCache.clear();
        memoryBytes = 0;
        writeDiskIndex([]);
        if (!hasCacheApi) return Promise.resolve(true);
        return window.caches.delete(CACHE_NAME).then(function () { return true; }).catch(function () { return false; });
    }

    function getStats() {
        var diskItems = readDiskIndex();
        var totalDiskBytes = diskItems.reduce(function (acc, item) {
            return acc + Number((item && item.size) || 0);
        }, 0);
        return {
            memoryCount: memoryCache.size,
            memoryBytes: memoryBytes,
            diskCount: diskItems.length,
            diskBytes: totalDiskBytes
        };
    }

    window.Orion = window.Orion || {};
    window.Orion.mediaCache = {
        getSync: getSync,
        getOrFetch: getOrFetch,
        clear: clear,
        getStats: getStats
    };
})();
