/* OrionWeb/js/uploads.js — Tiered Upload Pipeline, Resumable/XHR Uploads, Tray, Camera & Lightbox */

import { orionState, Orion, fetchWorkerWithAuth, CLOUDFLARE_FCM_WORKER_URL, getOrionAuthIdToken, RESUMABLE_UPLOAD_CHUNK_BYTES, RESUMABLE_UPLOAD_THRESHOLD_BYTES, RESUMABLE_FALLBACK_MAX_BYTES, auth, db, showNotification, BUG_REPORTS_CHANNEL_ID, isSavedMessagesChatId, getChatMessagesBasePath, escapeHTML, formatStorageBytes, currentChatMemberNames, closeAnimatedModal, get, ref, push, serverTimestamp, update, increment } from './config.js';

import { markBugReportSentNow, dispatchBugReportToAppsScript } from './moderation.js';

// Late-bound cross-module callbacks registered on Orion.fn
const sendPushNotification = (...args) => Orion.fn.sendPushNotification?.(...args);
const updateInputButtons = (...args) => Orion.fn.updateInputButtons?.(...args);
const clearChatEmptyState = (...args) => Orion.fn.clearChatEmptyState?.(...args);
const renderMessage = (...args) => Orion.fn.renderMessage?.(...args);

export function downscaleImageDimensions(base64Str, maxWidth = 800, maxHeight = 800) {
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

async function isAnimatedWebP(file) {
    try {
        if (!file || typeof file.slice !== 'function') return false;
        const lowerName = String(file.name || '').toLowerCase();
        const lowerType = String(file.type || '').toLowerCase();
        if (lowerType !== 'image/webp' && !lowerName.endsWith('.webp')) return false;
        const buf = await file.slice(0, 64).arrayBuffer();
        const bytes = new Uint8Array(buf);
        // Check RIFF....WEBP header and VP8X animation flag (bit 1 of byte 20) or ANIM chunk
        if (bytes.length < 21) return false;
        const ascii = (start, len) => String.fromCharCode(...bytes.slice(start, start + len));
        if (ascii(0, 4) !== 'RIFF' || ascii(8, 4) !== 'WEBP') return false;
        if (ascii(12, 4) === 'VP8X' && (bytes[20] & 0x02) !== 0) return true;
        const text = ascii(12, Math.min(52, bytes.length - 12));
        return text.includes('ANIM') || text.includes('ANMF');
    } catch (_) {
        return false;
    }
}

async function compressImageAsync(file, maxWidth = 1920, quality = 0.84) {
    let sourceFile = file;
    const lowerName = String(file?.name || '').toLowerCase();
    const lowerType = String(file?.type || '').toLowerCase();
    const isAnimatedGif = lowerName.endsWith('.gif') || lowerType === 'image/gif';

    // Never flatten animated GIFs or animated WebPs
    if (isAnimatedGif) return file;
    if (await isAnimatedWebP(file)) return file;

    // 1. Native on-device compression via @capgo/capacitor-file-compressor (WebP, 1920px, q=0.82, strips EXIF)
    const fc = window.Orion?.native?.fileCompressor;
    if (fc && typeof fc.isAvailable === 'function' && fc.isAvailable()) {
        try {
            let nativePath = file?.__orionNativePath || '';
            if (!nativePath && window.Orion?.native?.filesystem?.writeCacheFile) {
                const b64 = await new Promise((resolve, reject) => {
                    const fr = new FileReader();
                    fr.onload = () => {
                        const res = String(fr.result || '');
                        const idx = res.indexOf(',');
                        resolve(idx >= 0 ? res.slice(idx + 1) : res);
                    };
                    fr.onerror = reject;
                    fr.readAsDataURL(file);
                });
                const safeName = `comp_in_${Date.now()}_${String(file.name || 'photo.jpg').replace(/[^a-zA-Z0-9._-]/g, '_')}`;
                nativePath = await window.Orion.native.filesystem.writeCacheFile(`orion_compress/${safeName}`, b64);
            }
            if (nativePath) {
                const res = await fc.compressImage({
                    path: nativePath,
                    width: maxWidth,
                    quality,
                    mimeType: 'image/webp'
                });
                if (res && res.path) {
                    const fetchUrl = window.Capacitor?.convertFileSrc ? window.Capacitor.convertFileSrc(res.path) : res.path;
                    const resp = await fetch(fetchUrl);
                    const blob = await resp.blob();
                    if (blob && blob.size > 0) {
                        const outName = String(file.name || 'photo').replace(/\.[^.]+$/, '') + '.webp';
                        const compressedFile = new File([blob], outName, {
                            type: 'image/webp',
                            lastModified: Date.now()
                        });
                        console.log(`[UPLOAD] Native FileCompressor WebP: ${(file.size / 1024).toFixed(1)} KB -> ${(compressedFile.size / 1024).toFixed(1)} KB`);
                        return compressedFile;
                    }
                }
            }
        } catch (fcErr) {
            console.warn('[UPLOAD] Native FileCompressor fallback to canvas:', fcErr?.message || fcErr);
        }
    }

    // 2. Intercept HEIC / HEIF files and convert to JPEG blob (Web/fallback path)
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
                    const needsResize = width > maxWidth || height > maxWidth;

                    if (width > maxWidth) {
                        height = Math.round((height * maxWidth) / width);
                        width = maxWidth;
                    }
                    if (height > maxWidth) {
                        width = Math.round((width * maxWidth) / height);
                        height = maxWidth;
                    }

                    // Keep already-compact WebP files untouched to avoid needless re-encoding
                    if (!needsResize && sourceFile.type === 'image/webp' && sourceFile.size <= 350 * 1024) {
                        resolve(sourceFile);
                        return;
                    }

                    canvas.width = width;
                    canvas.height = height;
                    const ctx = canvas.getContext('2d');
                    ctx.drawImage(img, 0, 0, width, height);

                    const finishBlob = (blob, mime, ext) => {
                        if (blob && blob.size > 0) {
                            const outputName = sourceFile.name.replace(/\.[^.]+$/, '') + ext;
                            const compressedFile = new File([blob], outputName, {
                                type: mime,
                                lastModified: Date.now(),
                            });
                            console.log(`[UPLOAD] Compressed to ${mime}: ${(compressedFile.size / 1024).toFixed(2)} KB`);
                            resolve(compressedFile);
                            return true;
                        }
                        return false;
                    };

                    canvas.toBlob(webpBlob => {
                        if (webpBlob && webpBlob.type === 'image/webp' && finishBlob(webpBlob, 'image/webp', '.webp')) {
                            return;
                        }
                        canvas.toBlob(jpgBlob => {
                            if (!finishBlob(jpgBlob, 'image/jpeg', '.jpg')) {
                                reject(new Error('Canvas toBlob failed'));
                            }
                        }, 'image/jpeg', quality);
                    }, 'image/webp', quality);
                }, 0);
            };
            img.src = event.target.result;
        };
        reader.readAsDataURL(sourceFile);
    });
}

export function openImageLightbox(url, senderName = 'Photo') {
    const displayUrl = window.toDisplayableDriveImageUrl(url);
    window.blurActiveInputForMedia?.();
    const modal = document.getElementById('image-viewer-modal');
    const modalImg = document.getElementById('viewer-main-img');
    const modalVideo = document.getElementById('viewer-main-video');
    const zoomControls = document.getElementById('lightbox-zoom-controls');
    const senderNameEl = document.getElementById('viewer-sender-name');
    const downloadViewerBtnEl = document.getElementById('download-viewer-btn');
    window.currentViewingIsVideo = false;
    window.currentViewingVideoUrl = null;
    if (modal) delete modal.dataset.videoUrl;
    if (modalVideo) delete modalVideo.dataset.videoUrl;
    if (downloadViewerBtnEl) delete downloadViewerBtnEl.dataset.videoUrl;
    if (modal && modalImg && senderNameEl) {
        _guardLightboxFocus(modal);
        if (modalVideo) {
            try { modalVideo.pause(); } catch (_) {}
            modalVideo.removeAttribute('src');
            modalVideo.load();
            modalVideo.style.display = 'none';
        }
        modalImg.style.display = '';
        if (zoomControls) zoomControls.style.display = '';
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
    _guardLightboxFocus(lb);
    img.referrerPolicy = 'no-referrer';
    img.setAttribute('referrerpolicy', 'no-referrer');
    img.dataset.driveFallbackTried = '';
    img.onerror = () => window.handleDriveImgError(img, url);
    img.src = displayUrl;
    if (typeof window.resetLightboxZoom === 'function') window.resetLightboxZoom(false);
    lb.style.display = 'flex';
}

window.blurActiveInputForMedia = function() {
    try {
        const msgInput = document.getElementById('message-input');
        if (msgInput && typeof msgInput.blur === 'function') msgInput.blur();
        const active = document.activeElement;
        if (active && active !== document.body && active.tagName !== 'VIDEO' && typeof active.blur === 'function') {
            active.blur();
        }
    } catch (_) {}
};

function _guardLightboxFocus(el) {
    if (!el || el.dataset.focusGuardBound) return;
    el.dataset.focusGuardBound = '1';
    el.setAttribute('tabindex', '-1');
    el.addEventListener('focusin', (e) => {
        e.stopPropagation();
    }, true);
}

window.openImageLightbox = openImageLightbox;

window.uploadAndSendOrionVoiceNote = async function(audioFile, durationMs = 0) {
    const destChatId = orionState.currentChatId;
    const myUid = auth.currentUser?.uid;
    if (!audioFile || !destChatId || !myUid) return false;
    const basePath = getChatMessagesBasePath(destChatId, myUid);
    if (!basePath) return false;
    try {
        showNotification?.('Sending voice note...', 'info');
        const uploaded = await uploadMediaToDrive(audioFile, 'chat');
        const fileId = uploaded?.id || uploaded?.fileId || '';
        const audioUrl = uploaded?.url || (fileId ? `${CLOUDFLARE_FCM_WORKER_URL}/download-file/${encodeURIComponent(fileId)}?name=${encodeURIComponent(audioFile.name)}` : '');
        if (!audioUrl) throw new Error('Upload returned no URL');
        const senderName = document.getElementById('current-user-name')?.innerText || auth.currentUser?.displayName || 'User';
        const ts = typeof window.getServerTime === 'function' ? window.getServerTime() : Date.now();
        const msgRef = push(ref(db, basePath));
        await set(msgRef, {
            sender_id: myUid,
            sender_name: senderName,
            type: 'audio',
            audioUrl,
            fileId,
            durationMs: Math.max(0, Math.round(Number(durationMs) || 0)),
            mimeType: audioFile.type || 'audio/aac',
            text: '',
            createdAt: serverTimestamp(),
            timestamp: ts
        });
        window.Orion?.stats?.trackMedia?.('audio');
        window.Orion?.native?.haptics?.impact?.('LIGHT');
        return true;
    } catch (err) {
        console.error('[VOICE NOTE] Upload failed:', err);
        showNotification?.('Failed to send voice note.', 'error');
        return false;
    }
};

window.openVideoLightbox = function(videoUrl, senderName = 'Video') {
    window.blurActiveInputForMedia?.();
    const rawStr = String(videoUrl || '').trim();
    const directUrl = (!/^blob:/i.test(rawStr) && typeof window.toDirectDriveVideoUrl === 'function')
        ? window.toDirectDriveVideoUrl(rawStr)
        : rawStr;
    const modal = document.getElementById('image-viewer-modal');
    const modalImg = document.getElementById('viewer-main-img');
    const modalVideo = document.getElementById('viewer-main-video');
    const zoomControls = document.getElementById('lightbox-zoom-controls');
    const senderNameEl = document.getElementById('viewer-sender-name');
    const downloadViewerBtnEl = document.getElementById('download-viewer-btn');
    if (!modal || !modalVideo) {
        window.open(directUrl, '_blank', 'noopener,noreferrer');
        return;
    }
    _guardLightboxFocus(modal);
    if (modalImg) {
        modalImg.style.display = 'none';
        modalImg.src = '';
    }
    if (zoomControls) zoomControls.style.display = 'none';
    if (senderNameEl) senderNameEl.textContent = senderName || 'Video';
    window.currentViewingIsVideo = true;
    window.currentViewingVideoUrl = directUrl;
    window.currentViewingImage = directUrl;
    modal.dataset.videoUrl = directUrl;
    modalVideo.dataset.videoUrl = directUrl;
    if (downloadViewerBtnEl) downloadViewerBtnEl.dataset.videoUrl = directUrl;
    const rotBtn = document.getElementById('rotate-viewer-btn');
    if (rotBtn) {
        const showRot = window.innerWidth <= 900 || Boolean(window.Orion?.native?.isNative?.());
        rotBtn.style.display = showRot ? 'inline-flex' : 'none';
        rotBtn.onclick = (e) => {
            e.stopPropagation();
            const so = window.Orion?.native?.screenOrientation;
            if (!so) return;
            window.Orion?.native?.haptics?.impact?.('LIGHT');
            if (so.isLockedLandscape?.()) {
                so.restorePortrait();
            } else {
                so.lock('landscape');
            }
        };
    }
    modalVideo.style.display = 'block';
    modalVideo.removeAttribute('crossorigin');
    const lbVidId = (typeof window.Orion?.native?.extractGoogleDriveFileId === 'function'
        ? window.Orion.native.extractGoogleDriveFileId(rawStr)
        : null)
        || (typeof window.extractDriveFileId === 'function' ? window.extractDriveFileId(rawStr) : null);
    const workerStreamUrl = (lbVidId && typeof CLOUDFLARE_FCM_WORKER_URL === 'string' && CLOUDFLARE_FCM_WORKER_URL)
        ? `${CLOUDFLARE_FCM_WORKER_URL}/api/drive-media/${encodeURIComponent(lbVidId)}`
        : '';
    const keylessFallbackUrl = (typeof window.Orion?.native?.normalizeDriveDownloadUrl === 'function'
        ? window.Orion.native.normalizeDriveDownloadUrl(directUrl)
        : directUrl);
    const lbCandidates = [];
    [workerStreamUrl, directUrl, keylessFallbackUrl, rawStr].forEach((u) => {
        if (u && !lbCandidates.includes(u)) lbCandidates.push(u);
    });
    const cachedSyncUrl = (workerStreamUrl && window.Orion?.mediaCache?.getSync?.(workerStreamUrl))
        || window.Orion?.mediaCache?.getSync?.(directUrl)
        || window.Orion?.mediaCache?.getSync?.(keylessFallbackUrl);
    let lbIdx = cachedSyncUrl ? -1 : 0;
    modalVideo.onerror = () => {
        console.warn('[Orion Video] Lightbox playback error:', {
            code: modalVideo.error?.code,
            message: modalVideo.error?.message,
            networkState: modalVideo.networkState,
            readyState: modalVideo.readyState,
            src: modalVideo.currentSrc || modalVideo.src
        });
        lbIdx = lbIdx < 0 ? 0 : lbIdx + 1;
        const nextSrc = lbCandidates[lbIdx];
        if (!nextSrc || modalVideo.src === nextSrc || modalVideo.currentSrc === nextSrc) return;
        modalVideo.src = nextSrc;
        try { modalVideo.load(); } catch (_) {}
    };
    modalVideo.src = cachedSyncUrl || lbCandidates[0] || directUrl;
    modal.classList.remove('hidden');
    modalVideo.play().catch(() => {});
};

function uploadResumableChunkXhr(uploadUrl, chunk, start, end, totalSize, onChunkProgress = null, idToken = '') {
    return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('PUT', uploadUrl, true);
        if (idToken) {
            xhr.setRequestHeader('Authorization', `Bearer ${idToken}`);
        }
        xhr.setRequestHeader('X-Upload-Content-Length', String(totalSize));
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

function formatServer413Error(errBody, statusCode = 413) {
    let serverMaxMB = null;
    let serverError = '';
    if (errBody && typeof errBody === 'object') {
        serverMaxMB = errBody.maxMB || null;
        serverError = errBody.error || '';
    }
    const err = new Error(
        serverMaxMB
            ? `${serverError || 'File exceeds your tier upload limit'} (${serverMaxMB} MB max)`
            : (serverError || window.getUploadLimitErrorMessage(undefined, 'File'))
    );
    err.status = statusCode;
    return err;
}

async function uploadLargeFileResumable(file, folderType = 'chat', onProgress = null) {
    const resolvedFolderType = folderType || 'chat';
    const safeFilename = `${Date.now()}_${(file.name || 'upload').replace(/\s+/g, '_')}`;
    const mimeType = file.type || 'application/octet-stream';
    const originHeader = (typeof window !== 'undefined' && window.location && window.location.origin && window.location.origin !== 'null')
        ? window.location.origin
        : '*';

    if (typeof onProgress === 'function') onProgress(0, null);

    let initData;
    try {
        const initResp = await fetchWorkerWithAuth(`${CLOUDFLARE_FCM_WORKER_URL}/api/upload/init`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-Upload-Content-Length': String(file.size)
            },
            body: JSON.stringify({
                action: 'initResumableUpload',
                filename: safeFilename,
                mimeType,
                folderType: resolvedFolderType,
                origin: originHeader,
                fileSize: file.size
            })
        });
        if (initResp.status === 413) {
            let errJson = null;
            try { errJson = await initResp.json(); } catch (_) {}
            throw formatServer413Error(errJson, 413);
        }
        if (!initResp.ok) {
            let errJson = null;
            try { errJson = await initResp.json(); } catch (_) {}
            const reason = errJson?.error || `Resumable upload init HTTP ${initResp.status}`;
            const e = new Error(reason);
            e.isResumableInitError = initResp.status !== 401 && initResp.status !== 413;
            throw e;
        }
        initData = await initResp.json();
        const resolvedUploadUrl = initData?.chunkProxyUrl || initData?.uploadUrl;
        if (!initData || initData.success === false || !resolvedUploadUrl) {
            const reason = initData?.error || 'Failed to initialize upload';
            throw new Error(`Resumable upload init failed: ${reason}`);
        }
        initData._resolvedUploadUrl = resolvedUploadUrl;
    } catch (initErr) {
        if (initErr && typeof initErr === 'object' && initErr.status !== 413) {
            initErr.isResumableInitError = true;
        }
        throw initErr;
    }

    const uploadUrl = initData._resolvedUploadUrl;
    let idToken = await getOrionAuthIdToken(false);
    let start = 0;
    let uploadedFileId = '';

    while (start < file.size) {
        const end = Math.min(start + RESUMABLE_UPLOAD_CHUNK_BYTES, file.size) - 1;
        const chunk = file.slice(start, end + 1);
        let chunkRes = await uploadResumableChunkXhr(uploadUrl, chunk, start, end, file.size, (loadedBytes) => {
            if (typeof onProgress === 'function') {
                const pct = Math.min(99, Math.max(0, Math.round(((start + loadedBytes) / file.size) * 100)));
                onProgress(pct, null);
            }
        }, idToken);

        if (chunkRes.status === 401) {
            idToken = await getOrionAuthIdToken(true);
            chunkRes = await uploadResumableChunkXhr(uploadUrl, chunk, start, end, file.size, (loadedBytes) => {
                if (typeof onProgress === 'function') {
                    const pct = Math.min(99, Math.max(0, Math.round(((start + loadedBytes) / file.size) * 100)));
                    onProgress(pct, null);
                }
            }, idToken);
        }

        if (chunkRes.status === 413) {
            let errJson = null;
            try { errJson = JSON.parse(chunkRes.responseText || '{}'); } catch (_) {}
            throw formatServer413Error(errJson, 413);
        }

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

    const finResp = await fetchWorkerWithAuth(`${CLOUDFLARE_FCM_WORKER_URL}/api/upload/finalize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            action: 'finalizeResumableUpload',
            fileId: uploadedFileId
        })
    });
    if (finResp.status === 413) {
        let errJson = null;
        try { errJson = await finResp.json(); } catch (_) {}
        throw formatServer413Error(errJson, 413);
    }
    if (!finResp.ok) {
        throw new Error(`Resumable upload finalize HTTP ${finResp.status}`);
    }
    const finData = await finResp.json();
    if (!finData || finData.success === false) {
        const reason = finData?.error || 'Failed to finalize Google Drive upload';
        throw new Error(`Resumable upload finalize failed: ${reason}`);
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

function sendStandardUploadXhrAttempt(payloadJson, declaredBytes, idToken, onProgress) {
    return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', `${CLOUDFLARE_FCM_WORKER_URL}/api/upload`, true);
        xhr.setRequestHeader('Content-Type', 'application/json');
        xhr.setRequestHeader('Authorization', `Bearer ${idToken}`);
        if (declaredBytes > 0) {
            xhr.setRequestHeader('X-Upload-Content-Length', String(declaredBytes));
        }
        if (xhr.upload && typeof onProgress === 'function') {
            xhr.upload.onprogress = (ev) => {
                if (ev.lengthComputable && ev.total > 0) {
                    const pct = Math.min(92, Math.max(10, Math.round((ev.loaded / ev.total) * 90)));
                    onProgress(null, null, pct);
                }
            };
        }
        xhr.onload = () => resolve({ status: xhr.status, responseText: xhr.responseText || '' });
        xhr.onerror = () => reject(new Error('Network error during upload'));
        xhr.onabort = () => reject(new Error('Upload aborted'));
        xhr.send(payloadJson);
    });
}

async function uploadStandardPayloadFetch(payload, onProgress = null) {
    if (typeof onProgress === 'function') {
        onProgress(null, null, 12);
    }

    const declaredBytes = Number(payload?.fileSize || 0);
    const payloadJson = JSON.stringify(payload);
    let token = await getOrionAuthIdToken(false);
    let res = await sendStandardUploadXhrAttempt(payloadJson, declaredBytes, token, onProgress);

    if (res.status === 401) {
        token = await getOrionAuthIdToken(true);
        res = await sendStandardUploadXhrAttempt(payloadJson, declaredBytes, token, onProgress);
    }

    let parsed = null;
    try {
        parsed = JSON.parse(res.responseText || '{}');
    } catch (_) {}

    if (res.status === 413) {
        throw formatServer413Error(parsed, 413);
    }
    if (res.status < 200 || res.status >= 300) {
        throw new Error(parsed?.error || `Standard upload HTTP ${res.status}`);
    }
    if (!parsed) {
        throw new Error('Standard upload returned invalid JSON response');
    }
    return parsed;
}

export async function uploadMediaToDrive(file, folderType = 'chat', onProgress = null) {
    if (!file || typeof file.size !== 'number' || file.size === 0) {
        throw new Error('Standard upload failed: selected file is empty (0 bytes)');
    }
    const maxAllowedBytes = window.getUserMaxUploadBytes();
    if (file.size > maxAllowedBytes) {
        throw new Error(window.getUploadLimitErrorMessage(undefined, 'File'));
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
                    mediaCategory: resolvedFolderType,
                    fileSize: file.size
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

async function sendImageMessage(imageData, targetChatId = null) {
    const destChatId = targetChatId || orionState.currentChatId;
    if (!destChatId) {
        console.warn('[UPLOAD] No active chat ID for image upload.');
        return;
    }

    const isGroupChat = orionState.currentChatData?.isGroup === true || orionState.currentChatData?.type === 'group' || !!orionState.currentChatData?.groupId;
    const currentGroupId = orionState.currentChatData?.groupId || destChatId;
    const amIProtectedUploadAdmin = window.isGlobalAdmin() || window.isGroupAdmin(window.currentActiveGroupData, auth.currentUser?.uid, { chatData: orionState.currentChatData, memberData: orionState.currentChatMemberData });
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
        if (imageData.size > window.getUserMaxUploadBytes()) {
            showNotification(window.getUploadLimitErrorMessage(undefined, 'File'), "error");
            return;
        }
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
    const isSavedDest = isSavedMessagesChatId(destChatId);
    const msgBasePath = getChatMessagesBasePath(destChatId);
    if (!msgBasePath) throw new Error('Cannot determine message path for attachment.');
    const mKey = push(ref(db, msgBasePath)).key;
    const senderName = document.getElementById('current-user-name')?.innerText || auth.currentUser?.displayName || "User";
    
    // Resolve identity if in a channel
    let identityName = senderName;
    if (!isBugReportsDest && !isSavedDest) {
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
    if (!isBugReportsDest && !isSavedDest) {
        updates[`/chats/${destChatId}/last_message`] = lastMsgText;
        updates[`/chats/${destChatId}/timestamp`] = serverTimestamp();
    }

    console.log('[UPLOAD] Fetching chat members for unread flags...');
    try {
        let members = null;
        if (!isBugReportsDest && !isSavedDest) {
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
                            sendPushNotification(recipientFcmToken, identityName, lastMsgText, {
                                chatId: destChatId,
                                recipientUid: rUid,
                                rawText: lastMsgText
                            });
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

window.pasteLastCopiedItem = async function() {
    // Close the existing attachment menu if open
    const activeMenu = document.getElementById('plus-menu');
    if (activeMenu) {
        activeMenu.style.display = 'none';
        activeMenu.classList.add('hidden');
    }

    if (!orionState.currentChatId || !auth?.currentUser) {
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
                const maxSizeBytes = window.getUserMaxUploadBytes();
                if (blob.size > maxSizeBytes) {
                    return showNotification(window.getUploadLimitErrorMessage(undefined, 'Pasted image'), "error");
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
                    if (typeof window.scheduleChatDraftSave === 'function' && orionState.currentChatId) {
                        window.scheduleChatDraftSave(orionState.currentChatId, inputEl.value);
                    }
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
                if (typeof window.scheduleChatDraftSave === 'function' && orionState.currentChatId) {
                    window.scheduleChatDraftSave(orionState.currentChatId, inputEl.value);
                }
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
    if (!orionState.currentChatId) {
        if (typeof showNotification === 'function') showNotification("Please select a chat first", "error");
        return;
    }

    const maxSizeBytes = window.getUserMaxUploadBytes();
    if (blob.size > maxSizeBytes) {
        if (typeof showNotification === 'function') showNotification(window.getUploadLimitErrorMessage(undefined, 'Pasted image'), "error");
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

    if (orionState.currentChatId) {
        event.preventDefault();
        stageAttachmentsForComposer(files, 'Paste');
    }
}, true);

document.addEventListener('beforeinput', (event) => {
    const files = collectClipboardOrDroppedFiles(event.dataTransfer);
    if (files.length > 0 && orionState.currentChatId) {
        event.preventDefault();
        stageAttachmentsForComposer(files, 'Paste');
    }
}, true);

if (orionState.stagedAttachments === undefined) orionState.stagedAttachments = [];

function getUploadProgressTargetLabel(fileName, mediaKind = 'file') {
    if (mediaKind === 'photo' || mediaKind === false) return 'photo';
    if (mediaKind === 'video' || mediaKind === true) return 'video';
    const cleanName = String(fileName || '').trim();
    return cleanName || 'file';
}

function syncUploadBarState() {
    const feed = document.getElementById('messages-container');
    const hasActiveUpload = Boolean(feed && feed.querySelector('.upload-progress-wrapper'));
    const targets = [
        document.querySelector('.glass-main'),
        document.querySelector('.chat-center-column'),
        feed
    ];
    targets.forEach((el) => {
        if (el) el.classList.toggle('has-upload-bar', hasActiveUpload);
    });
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
    syncUploadBarState();
    if (typeof window.setOrionStickToBottom === 'function') window.setOrionStickToBottom(true);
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
    syncUploadBarState();
}

function getMediaDurationSec(file) {
    return new Promise((resolve) => {
        try {
            if (!file || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function' || typeof document === 'undefined') {
                resolve(0);
                return;
            }
            const mime = String(file.type || '').toLowerCase();
            const name = String(file.name || '').toLowerCase();
            const isVideoFile = mime.startsWith('video/') || (!mime && /\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(name));
            const isAudioFile = mime.startsWith('audio/') || (!mime && /\.(mp3|wav|ogg|m4a|aac|opus|flac)$/i.test(name));
            if (!isVideoFile && !isAudioFile) {
                resolve(0);
                return;
            }
            const el = document.createElement(isVideoFile ? 'video' : 'audio');
            el.preload = 'metadata';
            const objectUrl = URL.createObjectURL(file);
            let settled = false;
            const done = (val) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                try {
                    el.removeAttribute('src');
                    el.load();
                } catch (_) {}
                try { URL.revokeObjectURL(objectUrl); } catch (_) {}
                const n = Number(val);
                resolve(Number.isFinite(n) && n > 0 ? Math.round(n) : 0);
            };
            const timer = setTimeout(() => done(0), 2500);
            el.addEventListener('loadedmetadata', () => done(el.duration), { once: true });
            el.addEventListener('error', () => done(0), { once: true });
            el.src = objectUrl;
        } catch (_) {
            resolve(0);
        }
    });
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
    if (!Array.isArray(orionState.stagedAttachments) || orionState.stagedAttachments.length === 0) {
        tray.style.display = 'none';
        if (chatContainer) chatContainer.classList.remove('o2-has-staged-attachments');
        if (typeof window.positionReplyPreview === 'function') window.positionReplyPreview();
        return;
    }

    orionState.stagedAttachments.forEach((item) => {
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
    const idx = orionState.stagedAttachments.findIndex(item => item.id === attachmentId);
    if (idx === -1) return;
    const [removed] = orionState.stagedAttachments.splice(idx, 1);
    if (removed?.previewUrl) {
        try { URL.revokeObjectURL(removed.previewUrl); } catch (_) {}
    }
    renderComposerAttachmentTray();
    updateInputButtons();
}

export function clearStagedAttachments() {
    if (Array.isArray(orionState.stagedAttachments)) {
        orionState.stagedAttachments.forEach((item) => {
            if (item?.previewUrl) {
                try { URL.revokeObjectURL(item.previewUrl); } catch (_) {}
            }
        });
    }
    orionState.stagedAttachments = [];
    renderComposerAttachmentTray();
    updateInputButtons();
}

window.clearStagedAttachments = clearStagedAttachments;

function stageAttachmentsForComposer(fileList, sourceLabel = 'File') {
    const files = Array.from(fileList || []).filter(Boolean);
    if (files.length === 0) return false;

    if (!orionState.currentChatId) {
        showNotification("Please select a chat first", "error");
        return false;
    }

    const maxSizeBytes = window.getUserMaxUploadBytes();
    const allowAnyFile = Boolean(window.isGlobalAdmin?.() || orionState.isCurrentUserPremium);
    let stagedCount = 0;

    for (const file of files) {
        if (typeof file.size !== 'number' || file.size === 0) {
            showNotification(`"${file.name || 'File'}" is empty (0 bytes).`, "error");
            continue;
        }
        if (file.size > maxSizeBytes) {
            showNotification(window.getUploadLimitErrorMessage(undefined, 'File'), "error");
            continue;
        }

        const kind = detectChatUploadMediaKind(file);
        if (kind.isOtherFile && !allowAnyFile) {
            showNotification("Sending general files is a Premium feature. Upgrade to Premium to share PDFs, ZIPs, docs & more!", "info");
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

        orionState.stagedAttachments.push({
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

export async function sendStagedAttachmentMessage(stagedItem, { destChatId = orionState.currentChatId, captionText = '', replyToPayload = null, selectedMentions = null, onProgress = null } = {}) {
    const file = stagedItem?.file || stagedItem;
    if (!file) return;
    if (!destChatId) {
        showNotification("Please select a chat first", "error");
        return;
    }
    if (file.size > window.getUserMaxUploadBytes()) {
        showNotification(window.getUploadLimitErrorMessage(undefined, 'File'), "error");
        return;
    }
    if (typeof window.isOrionOnline === 'function' && !window.isOrionOnline()) {
        showNotification("You're offline — reconnect to upload attachments", "error");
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
            if (typeof onProgress === 'function') {
                try { onProgress(latestPct, latestStatus, latestBarPct); } catch (_) {}
            }
        });

        const isBugReportsDest = destChatId === BUG_REPORTS_CHANNEL_ID;
        const isSavedDest = isSavedMessagesChatId(destChatId);
        const msgBasePath = getChatMessagesBasePath(destChatId);
        if (!msgBasePath) throw new Error('Cannot determine message path for media upload.');
        const msgRef = push(ref(db, msgBasePath));
        const msgId = msgRef.key;
        const senderName = document.getElementById('current-user-name')?.innerText || auth.currentUser?.displayName || "User";
        let identityName = senderName;
        if (!isBugReportsDest && !isSavedDest) {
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
        let mediaWidth = 0;
        let mediaHeight = 0;
        let videoDuration = 0;
        let posterDataUrl = null;
        let capturedPosterBlob = null;
        if ((isImage || isVideo) && stagedItem?.previewUrl) {
            try {
                if (isImage) {
                    const dims = await new Promise((resolve) => {
                        const tmp = new Image();
                        tmp.onload = () => resolve({ w: tmp.naturalWidth || 0, h: tmp.naturalHeight || 0 });
                        tmp.onerror = () => resolve({ w: 0, h: 0 });
                        tmp.src = stagedItem.previewUrl;
                    });
                    mediaWidth = dims.w;
                    mediaHeight = dims.h;
                } else if (isVideo) {
                    const meta = await new Promise((resolve) => {
                        let done = false;
                        const v = document.createElement('video');
                        v.muted = true;
                        v.playsInline = true;
                        v.preload = 'metadata';
                        const cleanup = () => {
                            try { v.pause(); v.removeAttribute('src'); v.load(); } catch (_) {}
                        };
                        const tid = setTimeout(() => {
                            if (done) return;
                            done = true;
                            const w = v.videoWidth || 0;
                            const h = v.videoHeight || 0;
                            const d = Number.isFinite(v.duration) ? v.duration : 0;
                            cleanup();
                            resolve({ w, h, d, dataUrl: null, blob: null });
                        }, 5000);
                        const captureFrame = () => {
                            if (done) return;
                            done = true;
                            clearTimeout(tid);
                            const w = v.videoWidth || 0;
                            const h = v.videoHeight || 0;
                            const d = Number.isFinite(v.duration) ? v.duration : 0;
                            if (w <= 0 || h <= 0) {
                                cleanup();
                                resolve({ w, h, d, dataUrl: null, blob: null });
                                return;
                            }
                            try {
                                const exportAt = (maxW, q) => {
                                    const scale = Math.min(1, maxW / w);
                                    const cw = Math.max(1, Math.round(w * scale));
                                    const ch = Math.max(1, Math.round(h * scale));
                                    const canvas = document.createElement('canvas');
                                    canvas.width = cw;
                                    canvas.height = ch;
                                    const ctx = canvas.getContext('2d');
                                    ctx.drawImage(v, 0, 0, cw, ch);
                                    let url = canvas.toDataURL('image/webp', q);
                                    if (!url || !url.startsWith('data:image/webp')) {
                                        url = canvas.toDataURL('image/jpeg', q);
                                    }
                                    return { canvas, url };
                                };
                                let { canvas, url } = exportAt(480, 0.72);
                                // Keep inline RTDB posterDataUrl strictly under ~22KB (~29500 base64 chars)
                                if (url && url.length > 29500) {
                                    ({ canvas, url } = exportAt(360, 0.60));
                                }
                                if (url && url.length > 29500) {
                                    ({ canvas, url } = exportAt(280, 0.50));
                                }
                                const safeUrl = (url && url.length <= 29500) ? url : null;
                                cleanup();
                                if (canvas.toBlob) {
                                    canvas.toBlob((b) => resolve({ w, h, d, dataUrl: safeUrl, blob: b || null }), 'image/webp', 0.72);
                                } else {
                                    resolve({ w, h, d, dataUrl: safeUrl, blob: null });
                                }
                            } catch (_) {
                                cleanup();
                                resolve({ w, h, d, dataUrl: null, blob: null });
                            }
                        };
                        v.onloadeddata = () => {
                            try {
                                const dur = Number(v.duration || 0);
                                const seekTo = (Number.isFinite(dur) && dur > 0.25) ? 0.15 : 0;
                                if (seekTo > 0) {
                                    v.onseeked = captureFrame;
                                    v.currentTime = seekTo;
                                } else {
                                    captureFrame();
                                }
                            } catch (_) {
                                captureFrame();
                            }
                        };
                        v.onerror = () => {
                            if (done) return;
                            done = true;
                            clearTimeout(tid);
                            cleanup();
                            resolve({ w: 0, h: 0, d: 0, dataUrl: null, blob: null });
                        };
                        v.src = stagedItem.previewUrl;
                    });
                    mediaWidth = meta.w;
                    mediaHeight = meta.h;
                    videoDuration = Math.round(Number(meta.d || 0) * 10) / 10;
                    posterDataUrl = meta.dataUrl || null;
                    capturedPosterBlob = meta.blob || null;
                }
            } catch (_) {}
        }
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
        if (mediaWidth > 0 && mediaHeight > 0) {
            msgPayload.mediaWidth = mediaWidth;
            msgPayload.mediaHeight = mediaHeight;
        }
        if (isVideo && videoDuration > 0) {
            msgPayload.videoDuration = videoDuration;
        }
        if (isVideo && posterDataUrl) {
            msgPayload.posterDataUrl = posterDataUrl;
        }
        if (isVideo && capturedPosterBlob && window.Orion?.mediaCache?.poster?.putBlob) {
            try {
                const directVidKey = window.toDirectDriveVideoUrl(driveUrl);
                window.Orion.mediaCache.poster.putBlob(directVidKey, capturedPosterBlob);
            } catch (_) {}
        }

        if (replyToPayload) {
            msgPayload.reply_to = replyToPayload;
        }

        if (cleanCaption && typeof window.Orion?.resolveMessageMentions === 'function') {
            const resolvedMentions = window.Orion.resolveMessageMentions(
                cleanCaption,
                currentChatMemberNames,
                Array.isArray(selectedMentions) ? selectedMentions : (Array.isArray(orionState.selectedMentions) ? orionState.selectedMentions : null)
            );
            if (resolvedMentions.length > 0) {
                msgPayload.mentions = resolvedMentions;
            }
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

        // Non-blocking Year-in-Review media stat tracking (including Share to Orion)
        try {
            if (!isBugReportsDest) {
                const fileMime = String(selectedFile?.type || '').toLowerCase();
                const fileNameLower = String(selectedFile?.name || '').toLowerCase();
                const isGifFile = isImage && (fileMime === 'image/gif' || /\.gif$/i.test(fileNameLower));
                const isAudioFile = !isImage && !isVideo && (fileMime.startsWith('audio/') || /\.(mp3|wav|ogg|m4a|aac|opus|flac)$/i.test(fileNameLower));
                const statKind = isGifFile ? 'gif' : (isImage ? 'photo' : (isVideo ? 'video' : (isAudioFile ? 'voice_note' : 'file')));
                const fileBytes = Number(selectedFile?.size || 0);
                const knownDuration = Number(stagedItem?.durationSec || 0);
                const reportMedia = (durSec) => {
                    window.Orion?.stats?.trackMedia?.({
                        kind: statKind,
                        count: 1,
                        durationSec: Number.isFinite(durSec) && durSec > 0 ? Math.round(durSec) : 0,
                        bytes: Number.isFinite(fileBytes) && fileBytes > 0 ? fileBytes : 0
                    });
                };
                if (knownDuration > 0 || (statKind !== 'video' && statKind !== 'voice_note')) {
                    reportMedia(knownDuration);
                } else {
                    getMediaDurationSec(selectedFile).then(reportMedia).catch(() => reportMedia(0));
                }
            }
        } catch (_) {}

        uploadFinished = true;
        clearTimeout(revealTimer);
        if (orionState.currentChatId === destChatId && msgId) {
            renderMessage({ ...msgPayload, timestamp: localTimestamp }, false, msgId, { eagerMedia: true });
        }
        removeUploadProgressBubble(uploadBubbleEl);
        uploadBubbleEl = null;

        const mediaSummary = isImage ? "Sent an image" : (isVideo ? "Sent a video" : "Sent a file");
        const cleanCaptionPreview = cleanCaption
            ? (typeof window.formatChatPreviewText === 'function' ? window.formatChatPreviewText(cleanCaption) : cleanCaption)
            : '';
        const lastMsgText = cleanCaptionPreview
            ? `${isImage ? '[Photo]' : (isVideo ? '[Video]' : '[File]')} ${cleanCaptionPreview.length > 80 ? cleanCaptionPreview.slice(0, 77) + '...' : cleanCaptionPreview}`
            : mediaSummary;

        if (isBugReportsDest) {
            markBugReportSentNow(auth.currentUser.uid);
            dispatchBugReportToAppsScript({
                username: identityName,
                message: cleanCaption || `[Attachment: ${selectedFile.name || 'file'}]`
            });
            showNotification("Bug report logged for review!", "success");
        } else if (!isSavedDest) {
            const chatUpdates = {};
            chatUpdates[`/chats/${destChatId}/last_message`] = lastMsgText;
            chatUpdates[`/chats/${destChatId}/timestamp`] = serverTimestamp();

            try {
                const membersSnap = await get(ref(db, `members/${destChatId}`));
                const members = membersSnap.val();
                const replyTargetUid = replyToPayload?.senderId || '';
                if (members) {
                    const mentionCheckUsers = currentChatMemberNames;
                    Object.keys(members).forEach(uid => {
                        if (uid !== auth.currentUser.uid) {
                            chatUpdates[`/unread/${uid}/${destChatId}`] = true;
                            const isDirectReply = Boolean(replyTargetUid && replyTargetUid === uid);
                            const targetName = orionState.currentChatId === destChatId ? currentChatMemberNames.get(uid) : null;
                            const isNameMentioned = Boolean(
                                (cleanCaption || msgPayload.mentions?.length) &&
                                window.Orion?.isUserMentionedInMessage?.(
                                    msgPayload,
                                    uid,
                                    mentionCheckUsers,
                                    targetName ? [targetName] : null
                                )
                            );
                            if (isDirectReply || isNameMentioned) {
                                chatUpdates[`/mentions/${uid}/${destChatId}`] = increment(1);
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
                                    sendPushNotification(recipientFcmToken, identityName, lastMsgText, {
                                        chatId: destChatId,
                                        recipientUid: rUid,
                                        rawText: cleanCaption || lastMsgText,
                                        replyToSenderId: replyTargetUid
                                    });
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
        return true;
    } catch (error) {
        console.error("Upload failed:", error);
        showNotification(error?.message ? `Upload failed: ${error.message}` : "Media upload failed", "error");
        throw error;
    } finally {
        uploadFinished = true;
        clearTimeout(revealTimer);
        removeUploadProgressBubble(uploadBubbleEl);
    }
}

async function handleMediaUpload(file, sourceLabel = 'File') {
    if (!file) return;
    if (!orionState.currentChatId) {
        showNotification("Please select a chat first", "error");
        return;
    }

    const maxSizeBytes = window.getUserMaxUploadBytes();
    if (file.size > maxSizeBytes) {
        return showNotification(window.getUploadLimitErrorMessage(undefined, 'File'), "error");
    }

    console.log(`[UPLOAD] ${sourceLabel} selected: ${file.name}, Size: ${(file.size / 1024 / 1024).toFixed(2)} MB`);
    await sendStagedAttachmentMessage({ file, kind: detectChatUploadMediaKind(file) }, { destChatId: orionState.currentChatId });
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
const generalFileUploadInput = document.getElementById('general-file-upload-input');
const uploadGeneralFileOption = document.getElementById('upload-general-file-option');

window.syncFileUploadAcceptAttribute = function() {
    const canSendGeneral = Boolean(window.isGlobalAdmin?.() || orionState.isCurrentUserPremium);
    if (fileUploadInput) {
        fileUploadInput.setAttribute('accept', canSendGeneral ? 'image/*,video/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip,.rar,.7z,.apk,.mp3,.wav,.ogg,.m4a,.json,.xml,.md,application/pdf,application/zip,audio/*' : 'image/*,video/*');
    }
};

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

if (generalFileUploadInput) {
    generalFileUploadInput.onchange = (e) => {
        const selectedFiles = e.target.files ? Array.from(e.target.files) : [];
        if (selectedFiles.length === 0) return;

        try {
            stageAttachmentsForComposer(selectedFiles, 'File');
        } finally {
            generalFileUploadInput.value = '';
        }
    };
}

if (uploadGeneralFileOption) {
    uploadGeneralFileOption.addEventListener('click', async (e) => {
        e.stopPropagation();
        const plusMenu = document.getElementById('plus-menu');
        if (plusMenu) {
            plusMenu.classList.add('hidden');
            plusMenu.style.display = 'none';
        }
        const canSendGeneral = Boolean(window.isGlobalAdmin?.() || orionState.isCurrentUserPremium);
        if (!canSendGeneral) {
            showNotification("Sending general files (PDF, ZIP, DOCX, APK, MP3, etc.) is a Premium feature!", "info");
            return;
        }
        const fp = window.Orion?.native?.filePicker;
        if (fp?.isAvailable?.()) {
            try {
                const res = await fp.pickFiles({ limit: 1, readData: true });
                const picked = Array.isArray(res?.files) ? res.files[0] : null;
                if (!picked) return;
                let fileObj = null;
                if (picked.blob) {
                    fileObj = new File([picked.blob], picked.name || 'file', { type: picked.mimeType || 'application/octet-stream', lastModified: Date.now() });
                } else if (picked.data) {
                    const binStr = atob(picked.data);
                    const len = binStr.length;
                    const bytes = new Uint8Array(len);
                    for (let i = 0; i < len; i++) bytes[i] = binStr.charCodeAt(i);
                    fileObj = new File([bytes], picked.name || 'file', { type: picked.mimeType || 'application/octet-stream', lastModified: Date.now() });
                } else if (picked.path && window.Capacitor?.convertFileSrc) {
                    const resp = await fetch(window.Capacitor.convertFileSrc(picked.path));
                    const blob = await resp.blob();
                    fileObj = new File([blob], picked.name || 'file', { type: picked.mimeType || blob.type || 'application/octet-stream', lastModified: Date.now() });
                }
                if (fileObj) {
                    stageAttachmentsForComposer([fileObj], 'File');
                    return;
                }
            } catch (err) {
                console.warn('[FILE] Native FilePicker fallback:', err);
            }
        }
        generalFileUploadInput?.click();
    });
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

export function triggerCameraCapture() {
    const isMobile = (typeof window.isMobilePlatform === 'function' && window.isMobilePlatform()) ||
        /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    if (!isMobile && navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
        if (typeof window.closeCameraModePopover === 'function') window.closeCameraModePopover();
        window.openPcCameraModal();
        return;
    }
    const camPopover = document.getElementById('camera-mode-popover');
    if (!camPopover) {
        document.getElementById('camera-photo-input')?.click();
        return;
    }
    const isOpening = camPopover.style.display === 'none' || getComputedStyle(camPopover).display === 'none';
    if (isOpening) {
        window.Orion?.closeAllMobileOverlays?.('camera-mode-popover');
        const isMobileSheet = window.innerWidth <= 768;
        if (isMobileSheet) {
            window.Orion?.portalToBodyForMobileSheet?.(camPopover);
            window.Orion?.ensureSheetDragHandle?.(camPopover);
            camPopover.classList.add('orion-mobile-sheet');
            camPopover.classList.remove('is-open');
            window.Orion?.showMobileSheetBackdrop?.('camera-mode-popover', () => window.closeCameraModePopover?.());
            window.Orion?.attachMobileSheetSwipeDismiss?.(camPopover, () => window.closeCameraModePopover?.(), camPopover);
            window.Orion?.pushMobileNavState?.('camera-mode-popover');
        } else {
            window.Orion?.restoreFromBodyMobileSheet?.(camPopover);
        }
        camPopover.style.display = 'flex';
        if (isMobileSheet) {
            requestAnimationFrame(() => {
                if (camPopover.style.display !== 'none') camPopover.classList.add('is-open');
            });
        }
    } else {
        if (typeof window.closeCameraModePopover === 'function') window.closeCameraModePopover();
        else camPopover.style.display = 'none';
    }
}

const cameraBtn = document.getElementById('camera-btn');

if (cameraBtn) {
    cameraBtn.onclick = (e) => {
        e.stopPropagation();
        triggerCameraCapture();
    };
}

['camera-photo-input', 'camera-video-input'].forEach((inputId) => {
    const camInputEl = document.getElementById(inputId);
    if (!camInputEl) return;
    camInputEl.onchange = (e) => {
        const selectedFiles = e.target.files ? Array.from(e.target.files) : [];
        if (selectedFiles.length === 0) return;

        try {
            stageAttachmentsForComposer(selectedFiles, 'Camera');
        } finally {
            camInputEl.value = '';
        }
    };
});

window.captureNativeOrionPhoto = async function() {
    const cam = window.Orion?.native?.camera;
    if (!cam || typeof cam.isAvailable !== 'function' || !cam.isAvailable()) {
        return false;
    }
    try {
        const photo = await cam.getPhoto({
            source: 'CAMERA',
            resultType: 'uri',
            quality: 85,
            correctOrientation: true
        });
        if (!photo || (!photo.webPath && !photo.path)) return true; // cancelled cleanly
        const fetchUrl = photo.webPath || (window.Capacitor?.convertFileSrc ? window.Capacitor.convertFileSrc(photo.path) : photo.path);
        const resp = await fetch(fetchUrl);
        const blob = await resp.blob();
        if (!blob || blob.size === 0) return true;
        const ext = (photo.format || 'jpeg').toLowerCase().replace('jpeg', 'jpg');
        let file = new File([blob], `camera_${Date.now()}.${ext}`, {
            type: blob.type || `image/${photo.format || 'jpeg'}`,
            lastModified: Date.now()
        });
        if (photo.path) file.__orionNativePath = photo.path;
        // Compress on-device via FileCompressor before staging
        try {
            const compressed = await compressImageAsync(file, 1920, 0.82);
            if (compressed) file = compressed;
        } catch (_) {}
        stageAttachmentsForComposer([file], 'Camera');
        window.Orion?.native?.haptics?.impact?.('LIGHT');
        return true;
    } catch (err) {
        const msg = String(err?.message || err || '').toLowerCase();
        if (msg.includes('cancel')) return true;
        console.warn('[CAMERA] Native camera failed, falling back to input:', err);
        return false;
    }
};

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
    window.Orion?.native?.screenOrientation?.restorePortrait?.();
    if (typeof window.closeOrionImageLightbox === 'function') {
        window.closeOrionImageLightbox();
    }
    resetLightboxZoom(false);
    const viewer = document.getElementById('image-viewer-modal');
    if (viewer && !viewer.classList.contains('hidden')) {
        viewer.classList.add('hidden');
        const viewerImg = document.getElementById('viewer-main-img');
        if (viewerImg) {
            viewerImg.src = '';
            viewerImg.style.display = '';
        }
        const viewerVideo = document.getElementById('viewer-main-video');
        if (viewerVideo) {
            try { viewerVideo.pause(); } catch (_) {}
            viewerVideo.removeAttribute('src');
            viewerVideo.load();
            viewerVideo.style.display = 'none';
            delete viewerVideo.dataset.videoUrl;
        }
        delete viewer.dataset.videoUrl;
        const dlBtnReset = document.getElementById('download-viewer-btn');
        if (dlBtnReset) delete dlBtnReset.dataset.videoUrl;
        const zoomControls = document.getElementById('lightbox-zoom-controls');
        if (zoomControls) zoomControls.style.display = '';
        window.currentViewingIsVideo = false;
        window.currentViewingVideoUrl = null;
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

const closeViewerBtn = document.getElementById('close-viewer-btn');

if (closeViewerBtn) {
    closeViewerBtn.onclick = () => window.closeActiveImageViewer();
}

const downloadViewerBtn = document.getElementById('download-viewer-btn');

if (downloadViewerBtn) {
    downloadViewerBtn.onclick = async function(e) {
        if (e) {
            e.preventDefault();
            e.stopPropagation();
        }
        const modal = document.getElementById('image-viewer-modal');
        const modalVideo = document.getElementById('viewer-main-video');
        const isVideoView = Boolean(
            window.currentViewingIsVideo
            || (modalVideo && modalVideo.style.display !== 'none' && (modalVideo.dataset.videoUrl || modalVideo.src))
        );

        try {
            if (isVideoView) {
                const videoUrl = window.currentViewingVideoUrl
                    || downloadViewerBtn.dataset.videoUrl
                    || modalVideo?.dataset?.videoUrl
                    || modal?.dataset?.videoUrl
                    || window.currentViewingImage
                    || modalVideo?.src;
                if (!videoUrl) return;
                const driveId = window.extractDriveFileId(videoUrl);
                const suggestedName = driveId
                    ? `orion-video-${driveId.slice(0, 10)}.mp4`
                    : `orion-video-${Date.now()}.mp4`;
                if (window.Orion?.native?.downloadMedia) {
                    const res = await window.Orion.native.downloadMedia({
                        url: videoUrl,
                        filename: suggestedName,
                        mimeType: 'video/mp4',
                        buttonEl: downloadViewerBtn
                    });
                    if (res && res.ok === false && res.error) {
                        console.warn('[LIGHTBOX] downloadMedia reported failure:', res.error);
                    }
                } else if (typeof window.downloadOrionFile === 'function') {
                    await window.downloadOrionFile(driveId || videoUrl, suggestedName);
                }
                return;
            }

            const currentImageUrl = window.currentViewingImage || document.getElementById('viewer-main-img')?.src;
            if (!currentImageUrl) return;

            const driveId = window.extractDriveFileId(currentImageUrl);
            const suggestedName = driveId
                ? `orion-photo-${driveId.slice(0, 10)}.jpg`
                : `orion-photo-${Date.now()}.jpg`;

            await window.downloadOrionFile(driveId || currentImageUrl, suggestedName);
        } catch (err) {
            console.warn('[LIGHTBOX] download handler failed:', err);
        }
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
