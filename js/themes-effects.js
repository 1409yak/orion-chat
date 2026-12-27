/* OrionWeb/js/themes-effects.js — Themes, Customizer, Christmas Snow/Frost & New Year 2027 Super-Effects */

import { orionState, Orion, userNameplateCache, auth, db, allChatsStore, isSystemChannelId, escapeHTML, showNotification, getDisplayName, openAnimatedModal, closeAnimatedModal, update, ref, get } from './config.js';

// Late-bound cross-module callbacks registered on Orion.fn
const openChat = (...args) => Orion.fn.openChat?.(...args);
const closeSidebarDrawer = (...args) => Orion.fn.closeSidebarDrawer?.(...args);

window.isChristmasSeason = function() {
    const m = new Date().getMonth();
    return m === 11 || m === 0;
};

window.isMobilePlatform = function() {
    return Boolean(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()) ||
        /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
};

function syncPlatformBodyClass() {
    if (document.body) {
        document.body.classList.toggle('orion-desktop-platform', !window.isMobilePlatform());
    }
}

if (document.body) syncPlatformBodyClass();

document.addEventListener('DOMContentLoaded', syncPlatformBodyClass);

window.isChristmasReducedMotion = function() {
    return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
};

let composerSnowResizeObserver = null;

let composerSnowResizeTimer = null;

function createDeterministicPrng(seed) {
    let s = seed >>> 0;
    return function() {
        s = (s + 0x6D2B79F5) >>> 0;
        let t = Math.imul(s ^ (s >>> 15), 1 | s);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function hashNoise1D(n) {
    let x = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
    return x - Math.floor(x);
}

function smoothValueNoise1D(x) {
    const i = Math.floor(x);
    const f = x - i;
    const u = f * f * (3 - 2 * f);
    return hashNoise1D(i) * (1 - u) + hashNoise1D(i + 1) * u;
}

function getEffectCanvasDpr() {
    const raw = window.devicePixelRatio || 1;
    if (window.innerWidth <= 768 || raw > 2) {
        return Math.min(raw, 1.25);
    }
    return Math.min(raw, 2);
}

function renderComposerSnowCapCanvas(cap, pill) {
    const canvas = cap?.querySelector('#orion-composer-snow-cap-canvas');
    if (!canvas || !pill) return;
    const w = Math.max(120, Math.round(cap.clientWidth || (pill.clientWidth - 8)));
    const h = Math.max(12, Math.round(cap.clientHeight || 14));
    const dpr = getEffectCanvasDpr();

    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    let pillRadius = 16;
    try {
        pillRadius = parseFloat(window.getComputedStyle(pill).borderTopLeftRadius || '16') || 16;
    } catch (_) {}
    const taper = Math.min(26, Math.max(18, Math.round(pillRadius * 0.95)));
    const step = 1.5;

    const topPts = [];
    const botPts = [];

    for (let x = 0; x <= w; x += step) {
        const clampedX = Math.min(w, x);
        // Edge factor tapers smoothly to 0 across ~18-26px at both rounded corners
        let edgeFactor = 1;
        let cornerDrop = 0;
        if (clampedX < taper) {
            const t = clampedX / taper;
            edgeFactor = Math.pow(Math.sin(t * Math.PI * 0.5), 1.35);
            cornerDrop = Math.pow(1 - t, 1.85) * 4.2;
        } else if (clampedX > w - taper) {
            const t = (w - clampedX) / taper;
            edgeFactor = Math.pow(Math.sin(t * Math.PI * 0.5), 1.35);
            cornerDrop = Math.pow(1 - t, 1.85) * 4.2;
        }

        // Layered multi-frequency noise for organic bumpy/jagged piled snow (never a smooth wave)
        const macroDrift = smoothValueNoise1D(clampedX / 68) * 3.1;
        const medBumps = smoothValueNoise1D(clampedX / 15 + 17.3) * 2.2;
        const smallBumps = smoothValueNoise1D(clampedX / 4.2 + 41.9) * 1.45;
        const microJag = smoothValueNoise1D(clampedX / 2.1 + 83.1) * 0.85;

        const baseThickness = 3.2 + macroDrift + medBumps + smallBumps + microJag; // ~5..10.8px
        const thickness = baseThickness * edgeFactor;

        const baseY = h - 0.5 + cornerDrop * 0.45;
        const ridgeY = Math.max(0.8, Math.min(baseY, h - 1.2 - thickness + cornerDrop));

        topPts.push({ x: clampedX, y: ridgeY });
        botPts.push({ x: clampedX, y: Math.min(h, baseY) });
    }
    if (topPts[topPts.length - 1].x < w) {
        topPts.push({ x: w, y: h });
        botPts.push({ x: w, y: h });
    }

    ctx.beginPath();
    ctx.moveTo(topPts[0].x, botPts[0].y);
    for (let i = 0; i < topPts.length; i++) {
        ctx.lineTo(topPts[i].x, topPts[i].y);
    }
    for (let i = botPts.length - 1; i >= 0; i--) {
        ctx.lineTo(botPts[i].x, botPts[i].y);
    }
    ctx.closePath();

    const grad = ctx.createLinearGradient(0, 1, 0, h);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.45, '#f4f9ff');
    grad.addColorStop(1, '#c6dff6');
    ctx.fillStyle = grad;
    ctx.fill();

    // Subtle crisp snow crest highlight & micro ice-dust along ridge
    ctx.save();
    ctx.clip();
    ctx.beginPath();
    for (let i = 0; i < topPts.length; i++) {
        if (i === 0) ctx.moveTo(topPts[i].x, topPts[i].y + 0.55);
        else ctx.lineTo(topPts[i].x, topPts[i].y + 0.55);
    }
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
    ctx.lineWidth = 1.1;
    ctx.stroke();

    // Underside cool ice shadow right above composer border
    const underGrad = ctx.createLinearGradient(0, h - 3.5, 0, h);
    underGrad.addColorStop(0, 'rgba(176, 212, 245, 0)');
    underGrad.addColorStop(1, 'rgba(176, 212, 245, 0.58)');
    ctx.fillStyle = underGrad;
    ctx.fillRect(0, h - 3.5, w, 3.5);
    ctx.restore();

    const shimmerEl = cap.querySelector('#orion-composer-snow-shimmer');
    if (shimmerEl) {
        try {
            const maskUrl = `url("${canvas.toDataURL('image/png')}")`;
            shimmerEl.style.webkitMaskImage = maskUrl;
            shimmerEl.style.maskImage = maskUrl;
        } catch (_) {}
    }
}

function renderComposerFrostCanvas(frost, pill) {
    const canvas = frost?.querySelector('#orion-composer-frost-canvas');
    if (!canvas || !pill) return;
    const w = Math.max(140, Math.round(frost.clientWidth || pill.clientWidth));
    const h = Math.max(36, Math.round(frost.clientHeight || pill.clientHeight));
    const dpr = getEffectCanvasDpr();

    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    // Constrain frost strictly to outer 12%-16% corner zones so center typing area stays 100% clean
    const cornerSpan = Math.min(84, Math.max(46, Math.round(w * 0.145)));
    const rng = createDeterministicPrng(20261225);

    const drawCornerSide = (isRight) => {
        const edgeX = isRight ? w : 0;
        const dir = isRight ? -1 : 1;

        // 1. Soft frosted-glass mist anchored to left/right corners & curved top/bottom corners
        const mistMid = ctx.createRadialGradient(edgeX, h * 0.5, 1, edgeX, h * 0.5, cornerSpan);
        mistMid.addColorStop(0, 'rgba(215, 240, 255, 0.24)');
        mistMid.addColorStop(0.5, 'rgba(215, 240, 255, 0.11)');
        mistMid.addColorStop(1, 'rgba(215, 240, 255, 0)');
        ctx.fillStyle = mistMid;
        ctx.fillRect(isRight ? w - cornerSpan : 0, 0, cornerSpan, h);

        [0, h].forEach(cornerY => {
            const cGrad = ctx.createRadialGradient(edgeX, cornerY, 1, edgeX, cornerY, cornerSpan * 0.92);
            cGrad.addColorStop(0, 'rgba(225, 245, 255, 0.26)');
            cGrad.addColorStop(0.55, 'rgba(215, 240, 255, 0.08)');
            cGrad.addColorStop(1, 'rgba(215, 240, 255, 0)');
            ctx.fillStyle = cGrad;
            ctx.fillRect(isRight ? w - cornerSpan : 0, 0, cornerSpan, h);
        });

        // 2. Delicate frosty ice-needles / veins radiating inward & along curved corners
        const needleCount = Math.round(28 + h * 0.35);
        ctx.lineCap = 'round';
        for (let i = 0; i < needleCount; i++) {
            const anchorToCorner = rng() < 0.62;
            const startX = edgeX + dir * (rng() * 14);
            const startY = anchorToCorner
                ? (rng() < 0.5 ? rng() * (h * 0.38) : h - rng() * (h * 0.38))
                : rng() * h;

            const baseAngle = isRight
                ? Math.PI + (rng() - 0.5) * 1.45
                : (rng() - 0.5) * 1.45;
            const segLen = 9 + rng() * (cornerSpan * 0.42);
            const endX = startX + Math.cos(baseAngle) * segLen;
            const endY = startY + Math.sin(baseAngle) * segLen;

            const distNorm = Math.min(1, Math.abs(endX - edgeX) / cornerSpan);
            const alpha = (0.16 + rng() * 0.16) * (1 - distNorm * 0.55);

            const veinGrad = ctx.createLinearGradient(startX, startY, endX, endY);
            veinGrad.addColorStop(0, `rgba(235, 248, 255, ${alpha.toFixed(3)})`);
            veinGrad.addColorStop(1, 'rgba(235, 248, 255, 0)');

            ctx.beginPath();
            ctx.moveTo(startX, startY);
            const midX = (startX + endX) * 0.5 + (rng() - 0.5) * 5;
            const midY = (startY + endY) * 0.5 + (rng() - 0.5) * 5;
            ctx.lineTo(midX, midY);
            ctx.lineTo(endX, endY);
            ctx.strokeStyle = veinGrad;
            ctx.lineWidth = 0.65 + rng() * 0.45;
            ctx.stroke();

            // Fine crystalline side-spur needle
            if (rng() < 0.55) {
                const spurAngle = baseAngle + (rng() < 0.5 ? 0.52 : -0.52) + (rng() - 0.5) * 0.25;
                const spurLen = segLen * (0.35 + rng() * 0.3);
                ctx.beginPath();
                ctx.moveTo(midX, midY);
                ctx.lineTo(midX + Math.cos(spurAngle) * spurLen, midY + Math.sin(spurAngle) * spurLen);
                ctx.strokeStyle = `rgba(235, 248, 255, ${(alpha * 0.72).toFixed(3)})`;
                ctx.lineWidth = 0.6;
                ctx.stroke();
            }
        }

        // 3. Dense micro ice-speckles / snow dust clustered near outer curved edges
        const speckleCount = Math.round(75 + h * 0.9);
        for (let i = 0; i < speckleCount; i++) {
            const inwardT = Math.pow(rng(), 2.2); // Heavily clustered near edge, tapering out by cornerSpan
            const sx = edgeX + dir * (inwardT * cornerSpan);
            const sy = rng() * h;
            const radius = 0.55 + rng() * 0.65; // ~1px - 1.5px micro grain
            const alpha = (0.14 + rng() * 0.26) * (1 - inwardT);
            ctx.beginPath();
            ctx.arc(sx, sy, radius, 0, Math.PI * 2);
            ctx.fillStyle = `rgba(238, 250, 255, ${alpha.toFixed(3)})`;
            ctx.fill();
        }
    };

    drawCornerSide(false);
    drawCornerSide(true);
}

window.syncComposerChristmasTreeVisibility = function() {
    const isShown = (id) => {
        const el = document.getElementById(id);
        if (!el) return false;
        const cs = window.getComputedStyle(el);
        return cs.display !== 'none' && cs.visibility !== 'hidden';
    };
    const hasTopBar =
        isShown('bugs-suggestions-composer-bar') ||
        isShown('reply-preview-bar') ||
        isShown('edit-preview-bar') ||
        isShown('composer-attachment-tray');
    if (document.body) {
        document.body.classList.toggle('orion-composer-has-top-bar', hasTopBar);
    }
};

window.removeComposerChristmasSnow = function() {
    if (document.body) {
        document.body.classList.remove('orion-composer-has-top-bar');
    }
    if (composerSnowResizeObserver) {
        try { composerSnowResizeObserver.disconnect(); } catch (_) {}
        composerSnowResizeObserver = null;
    }
    if (composerSnowResizeTimer) {
        clearTimeout(composerSnowResizeTimer);
        composerSnowResizeTimer = null;
    }
    document.querySelectorAll('#orion-composer-snow-cap, #orion-composer-frost, #orion-composer-christmas-tree, .christmas-composer-microsnow, .christmas-snow-puff-layer').forEach(el => el.remove());
    document.querySelectorAll('.orion-xmas-pill, #message-input-wrapper').forEach(pill => {
        pill.classList.remove('orion-xmas-pill');
        pill.style.removeProperty('overflow');
        pill.style.removeProperty('position');
    });
    document.querySelectorAll('.orion-xmas-footer').forEach(footer => {
        footer.classList.remove('orion-xmas-footer');
        footer.style.removeProperty('overflow');
        footer.style.removeProperty('padding-top');
    });
};

window.mountComposerChristmasSnow = function() {
    const inputEl = document.getElementById('message-input');
    const pill = (inputEl && inputEl.closest('#message-input-wrapper, .input-wrapper')) || document.getElementById('message-input-wrapper');
    if (!pill) return;

    pill.classList.add('orion-xmas-pill');
    pill.style.setProperty('position', 'relative', 'important');
    pill.style.setProperty('overflow', 'visible', 'important');

    const footer = pill.closest('.glass-input-area, .chat-input-bar') || pill.parentElement;
    if (footer) {
        footer.classList.add('orion-xmas-footer');
        footer.style.setProperty('overflow', 'visible', 'important');
        try {
            const padTop = parseFloat(window.getComputedStyle(footer).paddingTop || '0');
            if (!Number.isFinite(padTop) || padTop < 12) {
                footer.style.setProperty('padding-top', '14px', 'important');
            }
        } catch (_) {
            footer.style.setProperty('padding-top', '14px', 'important');
        }
    }

    document.querySelectorAll('#orion-composer-snow-cap, #orion-composer-frost, #orion-composer-christmas-tree').forEach(el => {
        if (el.parentNode !== pill) el.remove();
    });

    let treeEl = pill.querySelector('#orion-composer-christmas-tree');
    if (!treeEl) {
        treeEl = document.createElement('div');
        treeEl.id = 'orion-composer-christmas-tree';
        treeEl.setAttribute('aria-hidden', 'true');
        treeEl.innerHTML = `<svg class="orion-xmas-tree-svg" viewBox="0 0 84 88" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
            <defs>
                <radialGradient id="xmasStarHalo" cx="50%" cy="50%" r="50%">
                    <stop offset="0%" stop-color="#fef08a" stop-opacity="0.9"/>
                    <stop offset="45%" stop-color="#fbbf24" stop-opacity="0.38"/>
                    <stop offset="100%" stop-color="#fbbf24" stop-opacity="0"/>
                </radialGradient>
                <linearGradient id="xmasPineTop" x1="42" y1="14" x2="42" y2="38" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stop-color="#227355"/>
                    <stop offset="100%" stop-color="#114632"/>
                </linearGradient>
                <linearGradient id="xmasPineMid" x1="42" y1="28" x2="42" y2="56" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stop-color="#1d684c"/>
                    <stop offset="100%" stop-color="#0d3b29"/>
                </linearGradient>
                <linearGradient id="xmasPineBot" x1="42" y1="45" x2="42" y2="76" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stop-color="#185c42"/>
                    <stop offset="100%" stop-color="#0a2e20"/>
                </linearGradient>
                <linearGradient id="xmasSnowDriftGrad" x1="42" y1="70" x2="42" y2="86" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stop-color="#ffffff"/>
                    <stop offset="58%" stop-color="#edf6ff"/>
                    <stop offset="100%" stop-color="#c6dff6"/>
                </linearGradient>
            </defs>
            <!-- Star Glow & Topper -->
            <circle cx="42" cy="11" r="10.5" fill="url(#xmasStarHalo)" class="xmas-tree-star-glow"/>
            <path d="M42 3.2L44.2 8.2L49.6 8.7L45.5 12.2L46.8 17.5L42 14.7L37.2 17.5L38.5 12.2L34.4 8.7L39.8 8.2L42 3.2Z" fill="#fde047" stroke="#fef9c3" stroke-width="0.7" stroke-linejoin="round"/>
            <!-- Trunk -->
            <rect x="38" y="69" width="8" height="9" rx="1.5" fill="#5c3a21"/>
            <!-- Bottom Pine Tier -->
            <path d="M42 44L68 72C61.5 74.8 52 76 42 76C32 76 22.5 74.8 16 72L42 44Z" fill="url(#xmasPineBot)"/>
            <path d="M22.5 64.5C27 66.5 32.5 64 36.5 66.5C40.5 69 44.5 66 49.5 67.5C54 68.8 58 65.8 61.8 65.2L67.6 71.6C64.5 72.8 61.5 72.5 59.5 70.6C56.8 73.2 52.8 72.2 50 70C46.5 73 41 72.8 37.8 69.8C34 73 29 72.5 25.5 70.2C22.2 72.4 18.8 72.6 16.2 71.7L22.5 64.5Z" fill="#f2f8ff" opacity="0.92"/>
            <!-- Middle Pine Tier -->
            <path d="M42 27L62 54C56.2 56.4 49 57.5 42 57.5C35 57.5 27.8 56.4 22 54L42 27Z" fill="url(#xmasPineMid)"/>
            <path d="M28.8 44.8C32.5 46.8 36 44.5 40 46.8C44 49 48.5 45.8 54.8 45L61.6 53.7C58.8 55 55.2 54.4 53.2 52.4C50 55 45.6 54.5 42.6 51.8C39.2 54.6 34.4 54.5 31.4 52C28.4 54.5 24.8 54.8 22.3 53.6L28.8 44.8Z" fill="#f5faff" opacity="0.95"/>
            <!-- Top Pine Tier -->
            <path d="M42 14L55.5 36.5C51.2 38.4 46.6 39.2 42 39.2C37.4 39.2 32.8 38.4 28.5 36.5L42 14Z" fill="url(#xmasPineTop)"/>
            <path d="M42 14L48.6 25C46.4 27 44 25.4 42 26.8C39.8 28.2 37.6 25.8 35.4 25.2L42 14Z" fill="#ffffff" opacity="0.96"/>
            <path d="M32.4 29.8C35.2 31.6 38.2 30 41.8 31.8C45.2 33.4 48.8 30.8 51.4 30L55.2 36.2C52.6 37.4 49.8 36.8 48.2 35.2C45.8 37.5 42.2 37.2 39.6 35C36.8 37.4 31.8 37.5 28.7 36.1L32.4 29.8Z" fill="#f7fbff" opacity="0.95"/>
            <!-- Subtle Pine Snow Dusting -->
            <circle cx="38" cy="40" r="1.1" fill="#ffffff" opacity="0.85"/>
            <circle cx="48" cy="56" r="1.2" fill="#ffffff" opacity="0.8"/>
            <circle cx="31" cy="58" r="1.1" fill="#e0f2fe" opacity="0.85"/>
            <!-- Twinkling Ornaments (Red, Gold, Ice-Blue, Warm White) -->
            <circle cx="36" cy="31" r="2.2" fill="#ef4444" class="xmas-tree-ornament orb-1"/>
            <circle cx="47.5" cy="33" r="2.0" fill="#fbbf24" class="xmas-tree-ornament orb-2"/>
            <circle cx="32.5" cy="48.5" r="2.4" fill="#7dd3fc" class="xmas-tree-ornament orb-3"/>
            <circle cx="43.5" cy="45.5" r="2.2" fill="#fef3c7" class="xmas-tree-ornament orb-4"/>
            <circle cx="51.5" cy="49.5" r="2.3" fill="#ef4444" class="xmas-tree-ornament orb-2"/>
            <circle cx="27" cy="64" r="2.5" fill="#fbbf24" class="xmas-tree-ornament orb-1"/>
            <circle cx="39" cy="61.5" r="2.3" fill="#ef4444" class="xmas-tree-ornament orb-3"/>
            <circle cx="49" cy="64" r="2.4" fill="#7dd3fc" class="xmas-tree-ornament orb-4"/>
            <circle cx="57.5" cy="65.5" r="2.2" fill="#fef3c7" class="xmas-tree-ornament orb-1"/>
            <!-- Snow Mound Base Blending into Composer Snowdrift -->
            <path d="M5 82C11 76.5 18.5 74.5 26 75.5C32 73 37.5 72.5 42.5 73.8C48.5 72.2 54.5 73 60 75.4C67.5 74.2 74.5 76.8 80 82C77 85 71 86 64 86H20C13 86 7.5 84.8 5 82Z" fill="url(#xmasSnowDriftGrad)"/>
            <path d="M10 80.2C18 76.2 26.5 76 34 77C41.5 74.6 49.5 75.2 57.5 77.2C64.5 76.2 71 77.4 76.5 80.5" stroke="#ffffff" stroke-width="1.2" stroke-linecap="round" opacity="0.9"/>
        </svg>`;
        pill.prepend(treeEl);
    }

    let frost = pill.querySelector('#orion-composer-frost');
    let needsFrostDraw = false;
    if (!frost) {
        frost = document.createElement('div');
        frost.id = 'orion-composer-frost';
        frost.setAttribute('aria-hidden', 'true');
        frost.style.cssText = 'position:absolute;inset:0;border-radius:inherit;overflow:hidden;pointer-events:none;z-index:0;display:block !important;';
        const frostCanvas = document.createElement('canvas');
        frostCanvas.id = 'orion-composer-frost-canvas';
        frostCanvas.style.cssText = 'display:block;width:100%;height:100%;pointer-events:none;';
        frost.appendChild(frostCanvas);
        pill.prepend(frost);
        needsFrostDraw = true;
    }

    let cap = pill.querySelector('#orion-composer-snow-cap');
    let needsCapDraw = false;
    if (!cap) {
        cap = document.createElement('div');
        cap.id = 'orion-composer-snow-cap';
        cap.setAttribute('aria-hidden', 'true');
        cap.style.cssText = 'position:absolute;top:-10px;left:4px;right:4px;height:14px;pointer-events:none;z-index:30;display:block !important;opacity:1 !important;overflow:hidden;filter:drop-shadow(0 -1px 3px rgba(190, 228, 255, 0.35));';
        const capCanvas = document.createElement('canvas');
        capCanvas.id = 'orion-composer-snow-cap-canvas';
        capCanvas.style.cssText = 'display:block;width:100%;height:100%;pointer-events:none;';
        const shimmer = document.createElement('span');
        shimmer.id = 'orion-composer-snow-shimmer';
        shimmer.setAttribute('aria-hidden', 'true');
        cap.appendChild(capCanvas);
        cap.appendChild(shimmer);
        pill.prepend(cap);
        needsCapDraw = true;
    }

    const currentW = pill.clientWidth || 0;
    const currentH = pill.clientHeight || 0;
    const sizeChanged = currentW > 0 && (Number(cap.dataset.lastPillW || 0) !== currentW || Number(frost.dataset.lastPillH || 0) !== currentH);

    if (needsFrostDraw || needsCapDraw || sizeChanged) {
        requestAnimationFrame(() => {
            if (!document.body.contains(pill)) return;
            cap.dataset.lastPillW = String(pill.clientWidth || 0);
            frost.dataset.lastPillH = String(pill.clientHeight || 0);
            renderComposerFrostCanvas(frost, pill);
            renderComposerSnowCapCanvas(cap, pill);
        });
    }

    if (!composerSnowResizeObserver && typeof ResizeObserver !== 'undefined') {
        composerSnowResizeObserver = new ResizeObserver(() => {
            if (composerSnowResizeTimer) clearTimeout(composerSnowResizeTimer);
            composerSnowResizeTimer = setTimeout(() => {
                const liveCap = document.getElementById('orion-composer-snow-cap');
                const liveFrost = document.getElementById('orion-composer-frost');
                const livePill = liveCap?.parentElement || liveFrost?.parentElement;
                if (livePill && document.body.contains(livePill)) {
                    if (liveFrost) renderComposerFrostCanvas(liveFrost, livePill);
                    if (liveCap) renderComposerSnowCapCanvas(liveCap, livePill);
                }
            }, 60);
        });
        composerSnowResizeObserver.observe(pill);
    }

    if (!pill.querySelector('.christmas-snow-puff-layer')) {
        const puffLayer = document.createElement('div');
        puffLayer.className = 'christmas-snow-puff-layer';
        puffLayer.setAttribute('aria-hidden', 'true');
        pill.prepend(puffLayer);
    }

    let microLayer = pill.querySelector('.christmas-composer-microsnow');
    if (!window.isChristmasReducedMotion()) {
        if (!microLayer) {
            microLayer = document.createElement('div');
            microLayer.className = 'christmas-composer-microsnow';
            microLayer.setAttribute('aria-hidden', 'true');
            const microFlakeCount = 10;
            for (let i = 0; i < microFlakeCount; i++) {
                const flake = document.createElement('span');
                flake.className = 'christmas-micro-flake';
                const size = (1.8 + (i % 3) * 0.6 + Math.random() * 0.5).toFixed(1);
                const leftPct = (5 + (i * (90 / microFlakeCount)) + (Math.random() * 5 - 2.5)).toFixed(1);
                const sway = ((i % 2 === 0 ? 1 : -1) * (3 + Math.random() * 6)).toFixed(1);
                const swayEnd = (Number(sway) * 0.65).toFixed(1);
                const dur = (3.4 + Math.random() * 2.2).toFixed(2);
                const delay = (-Math.random() * 5.0).toFixed(2);
                flake.style.width = `${size}px`;
                flake.style.height = `${size}px`;
                flake.style.left = `${leftPct}%`;
                flake.style.setProperty('--micro-sway', `${sway}px`);
                flake.style.setProperty('--micro-sway-end', `${swayEnd}px`);
                flake.style.setProperty('--micro-dur', `${dur}s`);
                flake.style.setProperty('--micro-delay', `${delay}s`);
                microLayer.appendChild(flake);
            }
            pill.prepend(microLayer);
        }
    } else if (microLayer) {
        microLayer.remove();
    }
    if (typeof window.syncComposerChristmasTreeVisibility === 'function') {
        window.syncComposerChristmasTreeVisibility();
    }
};

(function initChristmasCanvasSnowfall() {
    let snowRafId = null;
    let snowCanvas = null;
    let snowCtx = null;
    let snowParticles = [];
    let crystalSprites = null;
    let bokehSprite = null;
    let snowWidth = 0;
    let snowHeight = 0;
    let snowDpr = 1;
    let lastFrameTs = 0;
    let resizeHandler = null;
    let visibilityHandler = null;
    let focusHandler = null;
    let blurHandler = null;
    let pageHideHandler = null;
    let pageShowHandler = null;
    let capAppStateHandle = null;
    let isBackgroundPaused = Boolean(typeof document !== 'undefined' && document.hidden);
    const ambientPauseReasons = new Set();
    const ambientPauseTimers = new Map();
    let lastCanvasWidth = 0;
    let motionMql = null;
    let motionListener = null;

    function isAmbientPaused() {
        return Boolean(
            document.hidden ||
            isBackgroundPaused ||
            ambientPauseReasons.size > 0 ||
            document.body?.classList?.contains('orion-perf-lite')
        );
    }

    function resumeLoopIfNeeded() {
        if (window.Orion?._holidayCanvasController?.resume) {
            window.Orion._holidayCanvasController.resume(isAmbientPaused() || isReducedMotion());
        }
        if (!document.body?.classList?.contains('theme-christmas')) return;
        if (isAmbientPaused() || isReducedMotion()) return;
        if (snowRafId === null && snowCanvas && snowCtx) {
            lastFrameTs = 0;
            snowRafId = requestAnimationFrame(tick);
        }
    }

    window.Orion = window.Orion || {};
    window.Orion._isAmbientEffectsPaused = isAmbientPaused;
    window.Orion.pauseAmbientEffects = function(reason = 'temp', autoResumeMs = 0) {
        const key = String(reason || 'temp');
        ambientPauseReasons.add(key);
        if (ambientPauseTimers.has(key)) {
            clearTimeout(ambientPauseTimers.get(key));
            ambientPauseTimers.delete(key);
        }
        if (snowRafId !== null) {
            cancelAnimationFrame(snowRafId);
            snowRafId = null;
            lastFrameTs = 0;
        }
        if (window.Orion?._holidayCanvasController?.pause) {
            window.Orion._holidayCanvasController.pause();
        }
        if (autoResumeMs > 0) {
            const tid = setTimeout(() => {
                ambientPauseTimers.delete(key);
                ambientPauseReasons.delete(key);
                resumeLoopIfNeeded();
            }, autoResumeMs);
            ambientPauseTimers.set(key, tid);
        }
    };
    window.Orion.resumeAmbientEffects = function(reason = 'temp') {
        const key = String(reason || 'temp');
        if (ambientPauseTimers.has(key)) {
            clearTimeout(ambientPauseTimers.get(key));
            ambientPauseTimers.delete(key);
        }
        ambientPauseReasons.delete(key);
        resumeLoopIfNeeded();
    };

    function buildCrystalSprite(variant) {
        const size = 64;
        const c = document.createElement('canvas');
        c.width = size;
        c.height = size;
        const g = c.getContext('2d');
        if (!g) return c;

        const cx = size / 2;
        const cy = size / 2;
        const armLen = 23;

        g.translate(cx, cy);
        g.lineCap = 'round';
        g.lineJoin = 'round';
        g.shadowColor = 'rgba(186, 230, 253, 0.78)';
        g.shadowBlur = 4;

        // Soft icy center aura
        const halo = g.createRadialGradient(0, 0, 1, 0, 0, 11);
        halo.addColorStop(0, 'rgba(255, 255, 255, 0.45)');
        halo.addColorStop(1, 'rgba(219, 234, 254, 0)');
        g.fillStyle = halo;
        g.beginPath();
        g.arc(0, 0, 11, 0, Math.PI * 2);
        g.fill();

        const drawSymmetricArm = (armIdx) => {
            g.save();
            g.rotate((armIdx * Math.PI) / 3);
            g.strokeStyle = 'rgba(248, 252, 255, 0.96)';
            g.fillStyle = 'rgba(235, 248, 255, 0.92)';

            // Primary crystalline rib
            g.lineWidth = variant === 3 ? 1.5 : 1.75;
            g.beginPath();
            g.moveTo(0, 0);
            g.lineTo(0, -armLen);
            g.stroke();

            if (variant === 0) {
                // Classic 6-pointed fern dendrite with 3 angled side-branch pairs
                const branches = [
                    { y: -7.5, len: 5.5, w: 1.3 },
                    { y: -13.2, len: 7.4, w: 1.25 },
                    { y: -18.4, len: 4.4, w: 1.05 }
                ];
                branches.forEach(b => {
                    g.lineWidth = b.w;
                    g.beginPath();
                    g.moveTo(0, b.y);
                    g.lineTo(-b.len * 0.82, b.y - b.len * 0.62);
                    g.moveTo(0, b.y);
                    g.lineTo(b.len * 0.82, b.y - b.len * 0.62);
                    g.stroke();
                });
            } else if (variant === 1) {
                // Starburst plate crystal with mid chevron + forked diamond tip
                g.lineWidth = 1.35;
                g.beginPath();
                g.moveTo(0, -9);
                g.lineTo(-5.8, -13.5);
                g.moveTo(0, -9);
                g.lineTo(5.8, -13.5);
                g.moveTo(0, -16.5);
                g.lineTo(-4.2, -20.5);
                g.moveTo(0, -16.5);
                g.lineTo(4.2, -20.5);
                g.stroke();

                // Tiny diamond tip crystal
                g.beginPath();
                g.moveTo(0, -armLen - 1.5);
                g.lineTo(2.1, -armLen + 1.5);
                g.lineTo(0, -armLen + 4.2);
                g.lineTo(-2.1, -armLen + 1.5);
                g.closePath();
                g.fill();
            } else if (variant === 2) {
                // Delicate frost rosette with double chevrons & side-spurs
                g.lineWidth = 1.25;
                [ -6.8, -12.5, -17.5 ].forEach((yPos, idx) => {
                    const span = idx === 1 ? 6.6 : (idx === 0 ? 4.4 : 3.6);
                    g.beginPath();
                    g.moveTo(0, yPos);
                    g.lineTo(-span, yPos - span * 0.72);
                    g.moveTo(0, yPos);
                    g.lineTo(span, yPos - span * 0.72);
                    g.stroke();
                });
                // Short inter-arm crystal needle
                g.save();
                g.rotate(Math.PI / 6);
                g.lineWidth = 1.1;
                g.beginPath();
                g.moveTo(0, -3.5);
                g.lineTo(0, -11.5);
                g.moveTo(0, -7.8);
                g.lineTo(-2.4, -10.2);
                g.moveTo(0, -7.8);
                g.lineTo(2.4, -10.2);
                g.stroke();
                g.restore();
            } else {
                // Slender needle crystal with broad side plates & faceted tip
                g.lineWidth = 1.25;
                g.beginPath();
                g.moveTo(0, -8.5);
                g.lineTo(-5.2, -11.2);
                g.moveTo(0, -8.5);
                g.lineTo(5.2, -11.2);
                g.moveTo(0, -15);
                g.lineTo(-6.6, -18.6);
                g.moveTo(0, -15);
                g.lineTo(6.6, -18.6);
                g.stroke();

                g.beginPath();
                g.arc(0, -armLen, 1.5, 0, Math.PI * 2);
                g.fill();
            }
            g.restore();
        };

        for (let i = 0; i < 6; i++) {
            drawSymmetricArm(i);
        }

        // Crisp inner hexagonal core
        g.strokeStyle = 'rgba(224, 242, 254, 0.92)';
        g.lineWidth = 1.15;
        g.beginPath();
        const hexR = variant === 1 ? 5.2 : 4.1;
        for (let i = 0; i < 6; i++) {
            const a = (i * Math.PI) / 3 - Math.PI / 2;
            const hx = Math.cos(a) * hexR;
            const hy = Math.sin(a) * hexR;
            if (i === 0) g.moveTo(hx, hy);
            else g.lineTo(hx, hy);
        }
        g.closePath();
        g.stroke();

        return c;
    }

    function buildBokehSnowballSprite() {
        const size = 48;
        const c = document.createElement('canvas');
        c.width = size;
        c.height = size;
        const g = c.getContext('2d');
        if (!g) return c;
        const grad = g.createRadialGradient(24, 24, 2, 24, 24, 23);
        grad.addColorStop(0, 'rgba(255, 255, 255, 0.92)');
        grad.addColorStop(0.38, 'rgba(232, 245, 255, 0.52)');
        grad.addColorStop(0.75, 'rgba(205, 232, 255, 0.16)');
        grad.addColorStop(1, 'rgba(205, 232, 255, 0)');
        g.fillStyle = grad;
        g.beginPath();
        g.arc(24, 24, 23, 0, Math.PI * 2);
        g.fill();
        return c;
    }

    function ensureSnowSprites() {
        if (!crystalSprites) {
            crystalSprites = [0, 1, 2, 3].map(buildCrystalSprite);
        }
        if (!bokehSprite) {
            bokehSprite = buildBokehSnowballSprite();
        }
    }

    function isReducedMotion() {
        return Boolean(
            document.body?.classList?.contains('perf-mode') ||
            (window.isChristmasReducedMotion && window.isChristmasReducedMotion())
        );
    }

    function pauseSnowLoop() {
        isBackgroundPaused = true;
        lastFrameTs = 0;
        if (snowRafId !== null) {
            cancelAnimationFrame(snowRafId);
            snowRafId = null;
        }
    }

    function resumeSnowLoop() {
        if (typeof document !== 'undefined' && document.hidden) return;
        isBackgroundPaused = false;
        lastFrameTs = 0;
        if (
            document.body?.classList?.contains('theme-christmas') &&
            !isReducedMotion() &&
            snowCanvas &&
            snowRafId === null
        ) {
            snowRafId = requestAnimationFrame(tick);
        }
    }

    function createSnowParticles(width, height) {
        ensureSnowSprites();
        const area = Math.max(320 * 480, width * height);
        const baseCount = Math.min(115, Math.max(72, Math.round(area / 14500)));
        const isMobileViewport = typeof window !== 'undefined' && window.innerWidth <= 768;
        const targetCount = isMobileViewport ? Math.min(36, Math.max(24, Math.round(baseCount * 0.5))) : baseCount;
        const list = [];
        for (let i = 0; i < targetCount; i++) {
            const layerRoll = Math.random();
            // 0 = background specks & ice glints, 1 = midground rotating crystals, 2 = foreground bokeh & hero crystals
            const depth = layerRoll < 0.42 ? 0 : (layerRoll < 0.80 ? 1 : 2);

            if (depth === 0) {
                const isGlint = Math.random() < 0.24;
                const radius = isGlint ? (1.2 + Math.random() * 0.7) : (0.95 + Math.random() * 0.85);
                list.push({
                    depth: 0,
                    kind: isGlint ? 'glint' : 'speck',
                    x: Math.random() * width,
                    y: Math.random() * height,
                    radius,
                    size: radius * 2,
                    baseOpacity: isGlint ? (0.42 + Math.random() * 0.26) : (0.32 + Math.random() * 0.22),
                    speedY: 14 + Math.random() * 12,
                    driftAmp: 5 + Math.random() * 7,
                    driftFreq: 0.28 + Math.random() * 0.45,
                    phase: Math.random() * Math.PI * 2,
                    twinklePhase: Math.random() * Math.PI * 2,
                    rot: 0,
                    rotSpeed: 0,
                    spriteIdx: 0
                });
            } else if (depth === 1) {
                const size = 11 + Math.random() * 8.5; // 11px - 19.5px crystal snowflakes
                list.push({
                    depth: 1,
                    kind: 'crystal',
                    x: Math.random() * width,
                    y: Math.random() * height,
                    radius: size * 0.5,
                    size,
                    baseOpacity: 0.58 + Math.random() * 0.24,
                    speedY: 26 + Math.random() * 17,
                    driftAmp: 11 + Math.random() * 12,
                    driftFreq: 0.38 + Math.random() * 0.55,
                    phase: Math.random() * Math.PI * 2,
                    twinklePhase: Math.random() * Math.PI * 2,
                    rot: Math.random() * Math.PI * 2,
                    rotSpeed: (Math.random() < 0.5 ? -1 : 1) * (0.28 + Math.random() * 0.68),
                    spriteIdx: Math.floor(Math.random() * 4)
                });
            } else {
                const isBokeh = Math.random() < 0.55;
                const size = isBokeh ? (16 + Math.random() * 13) : (20 + Math.random() * 10);
                list.push({
                    depth: 2,
                    kind: isBokeh ? 'bokeh' : 'crystal',
                    x: Math.random() * width,
                    y: Math.random() * height,
                    radius: size * 0.5,
                    size,
                    baseOpacity: isBokeh ? (0.22 + Math.random() * 0.16) : (0.74 + Math.random() * 0.20),
                    speedY: isBokeh ? (42 + Math.random() * 24) : (48 + Math.random() * 24),
                    driftAmp: 17 + Math.random() * 16,
                    driftFreq: 0.45 + Math.random() * 0.6,
                    phase: Math.random() * Math.PI * 2,
                    twinklePhase: Math.random() * Math.PI * 2,
                    rot: Math.random() * Math.PI * 2,
                    rotSpeed: isBokeh ? 0 : (Math.random() < 0.5 ? -1 : 1) * (0.35 + Math.random() * 0.85),
                    spriteIdx: Math.floor(Math.random() * 4)
                });
            }
        }
        // Sort back-to-front once for proper parallax depth overlap
        list.sort((a, b) => a.depth - b.depth);
        return list;
    }

    function sizeCanvas() {
        if (!snowCanvas || !snowCtx) return;
        snowDpr = getEffectCanvasDpr();
        snowWidth = Math.max(window.innerWidth || 0, document.documentElement?.clientWidth || 0, 320);
        // Use lvh-like max height (outer/screen or initial innerHeight) so keyboard never shrinks canvas
        const screenH = (window.screen && window.screen.availHeight) ? Math.min(window.screen.availHeight, window.innerHeight || window.screen.availHeight) : (window.innerHeight || 0);
        snowHeight = Math.max(snowHeight || 0, window.innerHeight || 0, document.documentElement?.clientHeight || 0, screenH, 320);
        lastCanvasWidth = snowWidth;
        snowCanvas.width = Math.max(1, Math.round(snowWidth * snowDpr));
        snowCanvas.height = Math.max(1, Math.round(snowHeight * snowDpr));
        snowCtx.setTransform(snowDpr, 0, 0, snowDpr, 0, 0);
        if (!snowParticles.length) {
            snowParticles = createSnowParticles(snowWidth, snowHeight);
        }
    }

    function drawSnowFrame(nowSec, dtSec, isStatic) {
        if (!snowCtx || !snowCanvas) return;
        if (!snowWidth || !snowHeight) sizeCanvas();
        ensureSnowSprites();
        snowCtx.clearRect(0, 0, snowWidth, snowHeight);
        const count = snowParticles.length;
        for (let i = 0; i < count; i++) {
            const p = snowParticles[i];
            if (!isStatic) {
                p.y += p.speedY * dtSec;
                const swayVx = Math.cos(nowSec * p.driftFreq + p.phase) * p.driftAmp * 0.52;
                p.x += swayVx * dtSec;
                if (p.rotSpeed) {
                    p.rot += p.rotSpeed * dtSec;
                }
                const margin = p.radius + 8;
                if (p.y - p.radius > snowHeight + 6) {
                    p.y = -margin - Math.random() * 18;
                    p.x = Math.random() * snowWidth;
                }
                if (p.x < -margin - 6) p.x = snowWidth + margin;
                else if (p.x > snowWidth + margin + 6) p.x = -margin;
            }
            const twinkle = isStatic
                ? 0.85
                : (p.kind === 'glint'
                    ? (0.55 + 0.45 * Math.sin(nowSec * 2.6 + p.twinklePhase))
                    : (0.86 + 0.14 * Math.sin(nowSec * 1.4 + p.twinklePhase)));
            const alpha = Math.min(0.96, Math.max(0.14, p.baseOpacity * twinkle * (isStatic ? 0.72 : 1)));

            if (p.kind === 'speck') {
                snowCtx.beginPath();
                snowCtx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
                snowCtx.fillStyle = `rgba(232, 245, 255, ${alpha.toFixed(3)})`;
                snowCtx.fill();
            } else if (p.kind === 'glint') {
                const arm = p.radius * (1.8 + 0.6 * twinkle);
                snowCtx.save();
                snowCtx.globalAlpha = alpha;
                snowCtx.strokeStyle = '#eaf6ff';
                snowCtx.lineWidth = 0.85;
                snowCtx.beginPath();
                snowCtx.moveTo(p.x - arm, p.y);
                snowCtx.lineTo(p.x + arm, p.y);
                snowCtx.moveTo(p.x, p.y - arm);
                snowCtx.lineTo(p.x, p.y + arm);
                snowCtx.stroke();
                snowCtx.beginPath();
                snowCtx.arc(p.x, p.y, p.radius * 0.55, 0, Math.PI * 2);
                snowCtx.fillStyle = '#ffffff';
                snowCtx.fill();
                snowCtx.restore();
            } else if (p.kind === 'bokeh') {
                const half = p.size * 0.5;
                snowCtx.save();
                snowCtx.globalAlpha = alpha;
                snowCtx.drawImage(bokehSprite, p.x - half, p.y - half, p.size, p.size);
                snowCtx.restore();
            } else {
                const sprite = crystalSprites[p.spriteIdx] || crystalSprites[0];
                const half = p.size * 0.5;
                snowCtx.save();
                snowCtx.globalAlpha = alpha;
                snowCtx.translate(p.x, p.y);
                snowCtx.rotate(p.rot);
                snowCtx.drawImage(sprite, -half, -half, p.size, p.size);
                snowCtx.restore();
            }
        }
    }

    function tick(ts) {
        if (!document.body?.classList?.contains('theme-christmas')) {
            window.stopChristmasSnowfall();
            return;
        }
        if (isReducedMotion()) {
            snowRafId = null;
            drawSnowFrame(0, 0, true);
            return;
        }
        if (isAmbientPaused()) {
            snowRafId = null;
            lastFrameTs = 0;
            return;
        }
        const dtSec = lastFrameTs ? Math.min(0.05, Math.max(0.001, (ts - lastFrameTs) / 1000)) : 0.016;
        lastFrameTs = ts;
        drawSnowFrame(ts / 1000, dtSec, false);
        snowRafId = requestAnimationFrame(tick);
    }

    window.stopChristmasSnowfall = function() {
        if (snowRafId !== null) {
            cancelAnimationFrame(snowRafId);
            snowRafId = null;
        }
        if (resizeHandler) {
            window.removeEventListener('resize', resizeHandler);
            resizeHandler = null;
        }
        if (visibilityHandler) {
            document.removeEventListener('visibilitychange', visibilityHandler);
            visibilityHandler = null;
        }
        if (focusHandler) {
            window.removeEventListener('focus', focusHandler);
            focusHandler = null;
        }
        if (blurHandler) {
            window.removeEventListener('blur', blurHandler);
            blurHandler = null;
        }
        if (pageHideHandler) {
            window.removeEventListener('pagehide', pageHideHandler);
            pageHideHandler = null;
        }
        if (pageShowHandler) {
            window.removeEventListener('pageshow', pageShowHandler);
            pageShowHandler = null;
        }
        if (capAppStateHandle && typeof capAppStateHandle.remove === 'function') {
            try { capAppStateHandle.remove(); } catch (_) {}
            capAppStateHandle = null;
        }
        if (motionMql && motionListener) {
            if (typeof motionMql.removeEventListener === 'function') {
                motionMql.removeEventListener('change', motionListener);
            } else if (typeof motionMql.removeListener === 'function') {
                motionMql.removeListener(motionListener);
            }
            motionMql = null;
            motionListener = null;
        }
        const existing = document.getElementById('christmas-snow-canvas');
        if (existing) existing.remove();
        snowCanvas = null;
        snowCtx = null;
        snowParticles = [];
        lastFrameTs = 0;
        if (typeof window.removeComposerChristmasSnow === 'function') {
            window.removeComposerChristmasSnow();
        }
    };

    window.startChristmasSnowfall = function() {
        if (!document.body || !document.body.classList.contains('theme-christmas')) {
            window.stopChristmasSnowfall();
            return;
        }
        if (typeof window.mountComposerChristmasSnow === 'function') {
            window.mountComposerChristmasSnow();
            if (document.readyState === 'loading') {
                document.addEventListener('DOMContentLoaded', () => {
                    if (document.getElementById('christmas-snow-canvas') || document.body?.classList?.contains('theme-christmas')) {
                        window.mountComposerChristmasSnow();
                    }
                }, { once: true });
            }
        }
        let canvas = document.getElementById('christmas-snow-canvas');
        if (!canvas) {
            canvas = document.createElement('canvas');
            canvas.id = 'christmas-snow-canvas';
            canvas.setAttribute('aria-hidden', 'true');
            canvas.style.cssText = 'position:fixed;top:0;left:0;width:100vw;height:100lvh;pointer-events:none;z-index:90;display:block;';
            document.body.appendChild(canvas);
        } else if (canvas.parentNode !== document.body) {
            document.body.appendChild(canvas);
        }
        snowCanvas = canvas;
        snowCtx = canvas.getContext('2d');
        if (!snowCtx) return;

        sizeCanvas();
        if (!snowParticles.length) {
            snowParticles = createSnowParticles(snowWidth, snowHeight);
        }

        if (!resizeHandler) {
            let lastWasMobile = window.innerWidth <= 768;
            resizeHandler = () => {
                if (!document.body?.classList?.contains('theme-christmas')) return;
                const nextW = Math.max(window.innerWidth || 0, document.documentElement?.clientWidth || 0, 320);
                // Ignore vertical-only resizes (e.g. Android/iOS keyboard open/close) so the GPU canvas buffer is never cleared or reallocated
                if (lastCanvasWidth > 0 && nextW === lastCanvasWidth) return;
                const prevW = snowWidth || 1;
                const prevH = snowHeight || 1;
                snowHeight = 0; // allow fresh height on orientation/width change
                sizeCanvas();
                const nowMobile = window.innerWidth <= 768;
                if (nowMobile !== lastWasMobile) {
                    lastWasMobile = nowMobile;
                    snowParticles = createSnowParticles(snowWidth, snowHeight);
                } else {
                    const scaleX = snowWidth / prevW;
                    const scaleY = snowHeight / prevH;
                    snowParticles.forEach(p => {
                        p.x = Math.max(0, Math.min(snowWidth, p.x * scaleX));
                        p.y = Math.max(0, Math.min(snowHeight, p.y * scaleY));
                    });
                }
                if (isReducedMotion()) {
                    drawSnowFrame(0, 0, true);
                }
            };
            window.addEventListener('resize', resizeHandler, { passive: true });
        }

        if (!visibilityHandler) {
            visibilityHandler = () => {
                if (document.hidden) {
                    pauseSnowLoop();
                } else {
                    resumeSnowLoop();
                }
            };
            document.addEventListener('visibilitychange', visibilityHandler);
        }

        if (!focusHandler) {
            focusHandler = () => {
                if (!document.hidden) resumeSnowLoop();
            };
            window.addEventListener('focus', focusHandler);
        }

        if (!blurHandler) {
            blurHandler = () => {
                const isMobile = typeof window.isMobilePlatform === 'function' && window.isMobilePlatform();
                if (document.hidden || isMobile) {
                    pauseSnowLoop();
                }
            };
            window.addEventListener('blur', blurHandler);
        }

        if (!pageHideHandler) {
            pageHideHandler = () => pauseSnowLoop();
            window.addEventListener('pagehide', pageHideHandler);
        }

        if (!pageShowHandler) {
            pageShowHandler = () => resumeSnowLoop();
            window.addEventListener('pageshow', pageShowHandler);
        }

        if (!capAppStateHandle && window.Capacitor?.Plugins?.App?.addListener) {
            try {
                const maybePromise = window.Capacitor.Plugins.App.addListener('appStateChange', ({ isActive }) => {
                    if (isActive) {
                        resumeSnowLoop();
                    } else {
                        pauseSnowLoop();
                    }
                });
                if (maybePromise && typeof maybePromise.then === 'function') {
                    maybePromise.then(handle => { capAppStateHandle = handle; }).catch(() => {});
                } else {
                    capAppStateHandle = maybePromise;
                }
            } catch (_) {}
        }

        if (!motionMql && window.matchMedia) {
            motionMql = window.matchMedia('(prefers-reduced-motion: reduce)');
            motionListener = () => {
                if (!document.body?.classList?.contains('theme-christmas')) return;
                if (snowRafId !== null) {
                    cancelAnimationFrame(snowRafId);
                    snowRafId = null;
                }
                if (isReducedMotion()) {
                    drawSnowFrame(0, 0, true);
                } else {
                    lastFrameTs = 0;
                    snowRafId = requestAnimationFrame(tick);
                }
            };
            if (typeof motionMql.addEventListener === 'function') {
                motionMql.addEventListener('change', motionListener);
            } else if (typeof motionMql.addListener === 'function') {
                motionMql.addListener(motionListener);
            }
        }

        if (isReducedMotion()) {
            if (snowRafId !== null) {
                cancelAnimationFrame(snowRafId);
                snowRafId = null;
            }
            drawSnowFrame(0, 0, true);
        } else if (document.hidden) {
            pauseSnowLoop();
        } else if (snowRafId === null) {
            isBackgroundPaused = false;
            lastFrameTs = 0;
            snowRafId = requestAnimationFrame(tick);
        }
    };

    window.syncChristmasSnowfall = function(isChristmasActive = Boolean(document.body?.classList?.contains('theme-christmas'))) {
        if (isChristmasActive && document.body?.classList?.contains('theme-christmas')) {
            window.startChristmasSnowfall();
        } else {
            window.stopChristmasSnowfall();
        }
    };

    if (document.body && typeof MutationObserver !== 'undefined') {
        const syncAllChristmasDecorations = () => {
            const isXmas = Boolean(document.body?.classList?.contains('theme-christmas'));
            const hasCanvas = Boolean(document.getElementById('christmas-snow-canvas'));
            if (isXmas && !hasCanvas) {
                window.startChristmasSnowfall();
            } else if (!isXmas && (hasCanvas || snowRafId !== null)) {
                window.stopChristmasSnowfall();
            } else if (isXmas && typeof window.mountComposerChristmasSnow === 'function') {
                window.mountComposerChristmasSnow();
            }
        };
        const themeClassObserver = new MutationObserver(syncAllChristmasDecorations);
        themeClassObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] });
        if (document.body.classList.contains('theme-christmas')) {
            syncAllChristmasDecorations();
        }
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', syncAllChristmasDecorations, { once: true });
        }
    }
})();

window.triggerChristmasSnowCapEntrance = function() {
    if (!document.body?.classList?.contains('theme-christmas') && !document.getElementById('christmas-snow-canvas')) {
        window.removeComposerChristmasSnow();
        return;
    }
    window.mountComposerChristmasSnow();
    if (window.isChristmasReducedMotion()) return;
    const cap = document.getElementById('orion-composer-snow-cap');
    if (!cap) return;
    cap.classList.remove('is-snow-entering');
    void cap.offsetWidth;
    cap.classList.add('is-snow-entering');
};

window.triggerChristmasSendSnowPuff = function() {
    if (!document.body?.classList?.contains('theme-christmas') && !document.getElementById('christmas-snow-canvas')) {
        window.removeComposerChristmasSnow();
        return;
    }
    if (window.isChristmasReducedMotion()) return;
    window.mountComposerChristmasSnow();
    const layer = document.querySelector('.orion-xmas-pill .christmas-snow-puff-layer, #message-input-wrapper .christmas-snow-puff-layer');
    if (!layer) return;

    while (layer.children.length > 24) {
        layer.firstElementChild?.remove();
    }

    const flakeCount = 10;
    for (let i = 0; i < flakeCount; i++) {
        const flake = document.createElement('span');
        flake.className = 'christmas-puff-flake';
        const size = (3.0 + Math.random() * 3.5).toFixed(1);
        const rightOffset = (12 + Math.random() * 88).toFixed(1);
        const driftX = (-26 + Math.random() * 52).toFixed(1);
        const driftY = (-18 - Math.random() * 24).toFixed(1);
        const rot = (-180 + Math.random() * 360).toFixed(0);
        const dur = Math.round(660 + Math.random() * 240);
        const delay = Math.round(Math.random() * 110);

        flake.style.width = `${size}px`;
        flake.style.height = `${size}px`;
        flake.style.right = `${rightOffset}px`;
        flake.style.setProperty('--puff-x', `${driftX}px`);
        flake.style.setProperty('--puff-y', `${driftY}px`);
        flake.style.setProperty('--puff-rot', `${rot}deg`);
        flake.style.setProperty('--puff-dur', `${dur}ms`);
        flake.style.setProperty('--puff-delay', `${delay}ms`);

        const cleanup = () => {
            if (flake.parentNode) flake.remove();
        };
        flake.addEventListener('animationend', cleanup, { once: true });
        setTimeout(cleanup, dur + delay + 140);
        layer.appendChild(flake);
    }
};

window.getSantaHatSvgHtml = function(extraClass = '') {
    const cls = extraClass ? `avatar-santa-hat ${extraClass}` : 'avatar-santa-hat';
    return `<svg class="${cls}" viewBox="0 0 64 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <path d="M12 34 C14 14, 30 6, 48 11 C53 12.5, 57 17, 56 22 C50 18, 43 18, 42 25 L41 34 Z" fill="#dc2626"/>
        <path d="M16 32 C19 16, 32 9, 46 13" stroke="#f87171" stroke-width="2.5" stroke-linecap="round" opacity="0.55"/>
        <rect x="8" y="30" width="38" height="10" rx="5" fill="#f8fafc"/>
        <rect x="8" y="30" width="38" height="10" rx="5" stroke="#e2e8f0" stroke-width="1"/>
        <circle cx="56" cy="22" r="5.5" fill="#f8fafc" stroke="#e2e8f0" stroke-width="1"/>
    </svg>`;
};

window.userHasSantaHat = function(uid, explicitNameplate = undefined) {
    if (!window.isChristmasSeason()) return false;
    const raw = explicitNameplate !== undefined
        ? explicitNameplate
        : (uid ? userNameplateCache.get(uid) : null);
    return resolveNameplateId(raw) === 'seasonal-christmas';
};

window.syncSantaHatOnAvatarContainer = function(containerEl, hasHat) {
    if (!containerEl) return;
    containerEl.classList.add('avatar-wrap');
    const existing = containerEl.querySelector(':scope > .avatar-santa-hat');
    if (hasHat) {
        if (!existing) {
            containerEl.insertAdjacentHTML('beforeend', window.getSantaHatSvgHtml());
        }
    } else if (existing) {
        existing.remove();
    }
};

window.updateMessageSantaHatsForUser = function(targetUid) {
    if (!targetUid) return;
    const hasHat = window.userHasSantaHat(targetUid);
    const cont = document.getElementById('messages-container');
    if (!cont) return;
    cont.querySelectorAll(`.msg-wrapper[data-sender-id="${targetUid}"] .msg-avatar-col .avatar-wrap`).forEach(wrap => {
        window.syncSantaHatOnAvatarContainer(wrap, hasHat);
    });
};

const ORION_NAMEPLATES = [
    // Weather (6)
    { id: 'weather-rain', name: 'Midnight Rain', category: 'weather', desc: 'Stormy slate with drifting rain' },
    { id: 'weather-snow', name: 'Arctic Snowfall', category: 'weather', desc: 'Frost night with falling snow' },
    { id: 'weather-storm', name: 'Thunderstorm', category: 'weather', desc: 'Charcoal indigo with lightning shimmer' },
    { id: 'weather-aurora', name: 'Northern Lights', category: 'weather', desc: 'Flowing emerald-violet aurora' },
    { id: 'weather-sunset', name: 'Golden Dusk', category: 'weather', desc: 'Twilight violet into warm amber' },
    { id: 'weather-sakura', name: 'Sakura Breeze', category: 'weather', desc: 'Dusk plum with cherry blossom petals' },
    // Animated (8)
    { id: 'anim-starfield', name: 'Starfield Drift', category: 'animated', desc: 'Deep midnight indigo with drifting starlight' },
    { id: 'anim-embers', name: 'Volcanic Embers', category: 'animated', desc: 'Obsidian crimson with rising ember sparks' },
    { id: 'anim-ocean', name: 'Bioluminescent Tide', category: 'animated', desc: 'Abyssal navy with shifting teal caustics' },
    { id: 'anim-matrix', name: 'Cyber Stream', category: 'animated', desc: 'Dark slate with falling neon data streaks' },
    { id: 'anim-prism', name: 'Holographic Prism', category: 'animated', desc: 'Obsidian glass with sweeping pastel foil' },
    { id: 'anim-eclipse', name: 'Solar Eclipse', category: 'animated', desc: 'Cosmic void with pulsing amber corona' },
    { id: 'anim-plasma', name: 'Nebula Pulse', category: 'animated', desc: 'Flowing violet, magenta & electric-blue clouds' },
    { id: 'anim-synthgrid', name: 'Neon Horizon', category: 'animated', desc: 'Retro purple-blue with scrolling neon grid' },
    // Aesthetic (6)
    { id: 'luxe-obsidian', name: 'Obsidian Gold', category: 'aesthetic', desc: 'Matte obsidian with champagne gold' },
    { id: 'luxe-cyber', name: 'Cyber Neon', category: 'aesthetic', desc: 'Electric cyan and magenta grid' },
    { id: 'luxe-crimson', name: 'Crimson Ember', category: 'aesthetic', desc: 'Volcanic black with glowing embers' },
    { id: 'luxe-emerald', name: 'Emerald Velvet', category: 'aesthetic', desc: 'Deep jade with diagonal glass sheen' },
    { id: 'luxe-nebula', name: 'Deep Nebula', category: 'aesthetic', desc: 'Violet space cloud with starlight' },
    { id: 'luxe-synthwave', name: 'Synthwave', category: 'aesthetic', desc: 'Retro sunset with scanlines' },
    // Seasonal (Dec & Jan)
    { id: 'seasonal-christmas', name: 'Christmas Eve', category: 'seasonal', desc: 'Pine & crimson snowfall + Santa Hat on avatar' }
];

const LEGACY_NAMEPLATE_MAP = {
    'flag-ie': null,
    'flag-ua': null,
    'flag-us': null,
    'flag-gb': null,
    'flag-jp': null,
    'flag-de': null,
    'flag-fr': null,
    'flag-it': null,
    'flag-es': null,
    'flag-pl': null,
    'flag-br': null,
    'flag-ca': null,
    'flag-kr': null,
    'flag-in': null,
    'flag-tr': null,
    'flag-ru': null,
    'gold-elite': 'luxe-obsidian',
    'platinum': 'luxe-obsidian',
    'diamond': 'weather-snow',
    'obsidian': 'luxe-obsidian',
    'titanium': 'luxe-obsidian',
    'royal-black': 'luxe-obsidian',
    'crystal-edge': 'weather-snow',
    'glowing-neon': 'luxe-cyber',
    'rgb-pulse': 'luxe-synthwave',
    'electric-blue': 'luxe-cyber',
    'flame-border': 'anim-embers',
    'frozen-ice': 'weather-snow',
    'galaxy-flow': 'anim-plasma',
    'lightning-strike': 'weather-storm',
    'sakura-bloom': 'weather-sakura',
    'forest-vine': 'luxe-emerald',
    'ocean-wave': 'anim-ocean',
    'autumn-leaves': 'weather-sunset',
    'snowfall': 'weather-snow',
    'emerald-nature': 'luxe-emerald',
    'sunset-glow': 'weather-sunset',
    'cyberpunk-np': 'luxe-cyber',
    'hacker-matrix': 'anim-matrix',
    'pixel-retro': 'anim-synthgrid',
    'sci-fi-hud': 'luxe-cyber',
    'glitch': 'luxe-cyber',
    'console-gamer': 'luxe-emerald',
    'space-commander': 'anim-starfield',
    'pink-hearts': 'weather-sakura',
    'soft-pastel': 'anim-prism',
    'cat-ears': 'weather-sakura',
    'starry-dream': 'anim-starfield',
    'cloud-nine': 'weather-rain',
    'bubble-pop': 'anim-ocean',
    'angel-wings': 'weather-snow',
    'founder': 'luxe-crimson',
    'og-member': 'luxe-obsidian',
    'veteran': 'luxe-obsidian',
    'moderator': 'luxe-cyber',
    'vip': 'luxe-obsidian',
    'legendary': 'anim-eclipse',
    'mythic': 'anim-plasma',
    'elite-member': 'luxe-cyber'
};

export function resolveNameplateId(rawId) {
    if (!rawId || rawId === 'none') return null;
    if (String(rawId).startsWith('flag-')) return null;
    if (Object.prototype.hasOwnProperty.call(LEGACY_NAMEPLATE_MAP, rawId)) {
        const mapped = LEGACY_NAMEPLATE_MAP[rawId];
        if (!mapped) return null;
        if (mapped === 'seasonal-christmas' && !window.isChristmasSeason()) return null;
        return ORION_NAMEPLATES.some(n => n.id === mapped) ? mapped : null;
    }
    if (rawId === 'seasonal-christmas' && !window.isChristmasSeason()) return null;
    return ORION_NAMEPLATES.some(n => n.id === rawId) ? rawId : null;
}

export function applyNameplateToElement(el, rawId, isEligible = true) {
    if (!el) return null;
    el.classList.remove('has-nameplate');
    Array.from(el.classList).forEach(cls => {
        if (cls.startsWith('nameplate-')) el.classList.remove(cls);
    });
    el.removeAttribute('data-nameplate');

    const resolved = resolveNameplateId(rawId);
    const allowSeasonal = resolved === 'seasonal-christmas' && window.isChristmasSeason();
    const plateId = (isEligible || allowSeasonal) ? resolved : null;
    if (plateId) {
        el.setAttribute('data-nameplate', plateId);
        el.classList.add('has-nameplate', `nameplate-${plateId}`);
    }

    if (el.classList.contains('member-item') || el.classList.contains('member-row') || el.classList.contains('user-profile-btn') || el.classList.contains('user-profile-card') || el.classList.contains('sidebar-user-card')) {
        let clipEl = el.querySelector(':scope > .orion-nameplate-clip');
        if (plateId) {
            if (!clipEl) {
                clipEl = document.createElement('span');
                clipEl.className = 'orion-nameplate-clip nameplate-bg';
                clipEl.setAttribute('aria-hidden', 'true');
                el.prepend(clipEl);
            }
            clipEl.className = `orion-nameplate-clip nameplate-bg has-nameplate nameplate-${plateId}`;
        } else if (clipEl) {
            clipEl.className = 'orion-nameplate-clip nameplate-bg';
        }
    }

    return plateId;
}

window.ORION_NAMEPLATES = ORION_NAMEPLATES;

window.resolveNameplateId = resolveNameplateId;

window.applyNameplateToElement = applyNameplateToElement;

export async function enforcePremiumEntitlement(uid, userData) {
    if (!uid || !userData) return false;
    const isAdmin = Boolean(
        (typeof window.isGlobalAdmin === 'function' && window.isGlobalAdmin(userData)) ||
        userData.role === 'admin' ||
        userData.isAdmin === true ||
        String(userData.isAdmin).toLowerCase() === 'true'
    );
    const hasPremium = typeof window.hasActivePremium === 'function'
        ? window.hasActivePremium(userData)
        : (isAdmin || Boolean(
            (userData.type === 'Premium' ||
             userData.isPremium === true ||
             String(userData.isPremium).toLowerCase() === 'true') &&
            (!(Number(userData.premiumUntil || 0) > 0) || Number(userData.premiumUntil) > Date.now())
        ));
    if (hasPremium) return true;

    const currentTheme = userData.theme || '';
    const currentPlate = userData.nameplate || null;
    const resolvedPlate = resolveNameplateId(currentPlate);
    const keepSeasonalPlate = resolvedPlate === 'seasonal-christmas' && window.isChristmasSeason?.();
    const isDefaultTheme = !currentTheme || currentTheme === 'default' || currentTheme === 'classic' || currentTheme === 'dark';

    const updates = {};
    if (!isDefaultTheme) {
        updates.theme = 'default';
    }
    if (currentPlate && !keepSeasonalPlate) {
        updates.nameplate = null;
    }

    if (Object.keys(updates).length > 0) {
        try {
            if (typeof window.applyTheme === 'function' && updates.theme) {
                window.applyTheme('default');
            }
            if (updates.nameplate === null) {
                userNameplateCache.delete(uid);
                try {
                    const card = document.querySelector('#open-profile-modal');
                    if (card) applyNameplateToElement(card, null, false);
                } catch (_) {}
            }
            const myUid = auth?.currentUser?.uid;
            if (myUid && myUid === uid) {
                const { ref, update } = await import('https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js');
                await update(ref(db, `users/${uid}`), updates).catch(() => {});
            }
        } catch (_) {}
    }
    return false;
}
window.enforcePremiumEntitlement = enforcePremiumEntitlement;
Orion.enforcePremiumEntitlement = enforcePremiumEntitlement;

const DEFAULT_NOTIF_SETTINGS = {
    inAppSounds: true,
    dmNotifications: 'all',    // 'all' | 'mentions' | 'none'
    groupNotifications: 'all', // 'all' | 'mentions' | 'mute'
    unreadBadges: true
};

export let notificationPrefs = { ...DEFAULT_NOTIF_SETTINGS };

export function loadNotificationSettings() {
    try {
        const raw = localStorage.getItem('orion_notification_settings');
        if (raw) {
            notificationPrefs = Object.assign({}, DEFAULT_NOTIF_SETTINGS, JSON.parse(raw));
        }
    } catch (e) {
        console.warn("Failed to parse local notification settings:", e);
    }
    applyNotificationSettingsUI();
}

function saveNotificationSettings(partialSettings) {
    notificationPrefs = Object.assign(notificationPrefs, partialSettings);
    try {
        localStorage.setItem('orion_notification_settings', JSON.stringify(notificationPrefs));
        if (auth.currentUser) {
            update(ref(db, `users/${auth.currentUser.uid}/notificationSettings`), notificationPrefs).catch(() => {});
        }
    } catch (e) {
        console.warn("Failed to persist notification settings:", e);
    }
    applyNotificationSettingsUI();
}

function applyNotificationSettingsUI() {
    const soundEl = document.getElementById('toggle-inapp-sounds');
    if (soundEl) soundEl.checked = !!notificationPrefs.inAppSounds;

    const msgSoundEl = document.getElementById('toggle-message-sounds');
    if (msgSoundEl) msgSoundEl.checked = localStorage.getItem('orion_sounds_enabled') !== 'false';

    const badgeEl = document.getElementById('toggle-unread-badges');
    if (badgeEl) badgeEl.checked = !!notificationPrefs.unreadBadges;

    document.querySelectorAll('#dm-notification-options .seg-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.val === notificationPrefs.dmNotifications);
    });
    document.querySelectorAll('#group-notification-options .seg-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.val === notificationPrefs.groupNotifications);
    });

    const reqBadge = document.getElementById('friend-requests-badge');
    if (reqBadge && (!notificationPrefs.unreadBadges || reqBadge.innerText === '0')) {
        reqBadge.style.display = 'none';
    }
    document.querySelectorAll('.unread-dot, .mention-badge').forEach(el => {
        el.style.display = notificationPrefs.unreadBadges ? '' : 'none';
    });
}

function playNotificationChime() {
    if (!notificationPrefs.inAppSounds) return;
    try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const now = ctx.currentTime;

        const osc = ctx.createOscillator();
        const gain = ctx.createGain();

        osc.type = 'sine';
        osc.frequency.setValueAtTime(587.33, now); // D5
        osc.frequency.exponentialRampToValueAtTime(880, now + 0.12); // A5

        gain.gain.setValueAtTime(0.12, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);

        osc.connect(gain);
        gain.connect(ctx.destination);

        osc.start(now);
        osc.stop(now + 0.35);
    } catch (e) {
        // Audio context may require interaction gesture, ignore gracefully
    }
}

function playThemeNotification() {
    if (!notificationPrefs.inAppSounds) return;
    try {
        // Detect active theme class (e.g., theme-retro, theme-cyberpunk)
        const currentTheme = document.body.className.split(' ').find(c => c.startsWith('theme-')) || 'default';

        // Map themes to local audio files
        const soundMap = {
            'theme-retro': 'sounds/retro.mp3',
            'theme-cyberpunk': 'sounds/cyber.mp3',
            'theme-tropical': 'sounds/marimba.mp3',
            'theme-amoled': 'sounds/minimal.mp3',
            'default': 'sounds/default.mp3'
        };

        const soundFile = soundMap[currentTheme] || soundMap['default'];
        const audio = new Audio(soundFile);
        audio.volume = 0.6;
        audio.play().catch(e => {
            console.warn("[Audio] Blocked by browser or missing file:", e);
            playNotificationChime();
        });
    } catch (err) {
        console.error("[Audio] Failed to play theme sound:", err);
    }
}

window.playThemeNotification = playThemeNotification;

window.playOrionSound = function(type = 'incoming') {
    if (localStorage.getItem('orion_sounds_enabled') === 'false') return;
    const now = Date.now();
    if (now - (window._lastSoundAt || 0) < 350) return; // Anti-spam cooldown
    window._lastSoundAt = now;

    try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        if (!window._orionAudioCtx) window._orionAudioCtx = new AudioCtx();
        const ctx = window._orionAudioCtx;
        if (ctx.state === 'suspended') ctx.resume().catch(() => {});

        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';

        const t = ctx.currentTime;
        if (type === 'incoming') {
            osc.frequency.setValueAtTime(520, t);
            osc.frequency.exponentialRampToValueAtTime(740, t + 0.06);
            gain.gain.setValueAtTime(0.001, t);
            gain.gain.linearRampToValueAtTime(0.06, t + 0.012);
            gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.13);
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start(t);
            osc.stop(t + 0.14);
        }
    } catch (e) {}
};

const recentIncomingNotifyMap = new Map();

const webInboxState = {
    count: 0,
    items: [],
    activeNotification: null
};

export function resetWebInboxNotifications() {
    webInboxState.count = 0;
    webInboxState.items = [];
    if (webInboxState.activeNotification) {
        try { webInboxState.activeNotification.close(); } catch (_) {}
        webInboxState.activeNotification = null;
    }
}

window.resetWebInboxNotifications = resetWebInboxNotifications;

function dispatchUnifiedWebNotification({ chatId, senderTitle, previewBody, chatName, isDm, onOpen }) {
    const isNative = Boolean(
        window.Capacitor &&
        ((typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform()) ||
         (window.Capacitor.getPlatform && window.Capacitor.getPlatform() !== 'web'))
    );
    if (isNative || !document.hidden || typeof window.Notification !== 'function' || Notification.permission !== 'granted') {
        return;
    }
    const cleanSender = String(senderTitle || 'New Message').trim() || 'New Message';
    const cleanText = String(previewBody || 'New message').trim() || 'New message';
    const cleanChat = String(chatName || '').trim();

    webInboxState.count += 1;
    webInboxState.items = [
        ...webInboxState.items,
        {
            sender: cleanSender.slice(0, 40),
            text: cleanText.slice(0, 120),
            chatName: cleanChat.slice(0, 50),
            isDm: Boolean(isDm)
        }
    ].slice(-5);

    const notifTitle = webInboxState.count === 1
        ? ((!isDm && cleanChat) ? `${cleanSender} \u00B7 ${cleanChat}` : cleanSender)
        : `Orion \u00B7 ${webInboxState.count} new messages`;

    const notifBody = webInboxState.count === 1
        ? cleanText
        : webInboxState.items.map((item) => `${item.sender}: ${item.text}`).join('\n');

    try {
        const webNotif = new Notification(notifTitle, {
            body: notifBody,
            tag: 'orion_inbox',
            renotify: true,
            icon: 'orion-favicon.png'
        });
        webInboxState.activeNotification = webNotif;
        webNotif.onclick = () => {
            try { window.focus(); } catch (_) {}
            resetWebInboxNotifications();
            if (typeof window.clearMyUnreadNotifs === 'function') {
                window.clearMyUnreadNotifs(true);
            }
            if (typeof onOpen === 'function') onOpen();
        };
    } catch (err) {
        console.warn('[Web Notification] Failed to display unified inbox notification:', err);
    }
}

export function notifyIncomingMessage({ chatId, title, body, fallbackText, isMention = false, isReplyToMe = false, senderId = null }) {
    const incomingChatId = chatId || null;
    if (senderId && window.Orion?.isUserBlocked?.(senderId)) return;
    if (incomingChatId && typeof window.Orion?.isDmPartnerBlocked === 'function' && window.Orion.isDmPartnerBlocked(incomingChatId)) return;

    if (incomingChatId && window.isActivelyReadingChat(incomingChatId)) {
        // User is actively looking at this chat: do not show a toast or play sound
        return;
    }

    if (incomingChatId && typeof window.getEffectiveChatNotificationPref === 'function') {
        const chatPref = window.getEffectiveChatNotificationPref(incomingChatId);
        if (chatPref.mode === 'muted') {
            return;
        }
        if (chatPref.mode === 'mentions' && !isMention && !isReplyToMe) {
            return;
        }
    }

    const targetChatData = incomingChatId ? (allChatsStore.get(incomingChatId) || (incomingChatId === orionState.currentChatId ? orionState.currentChatData : null)) : null;
    const isDm = incomingChatId ? (targetChatData ? !(targetChatData.isGroup || targetChatData.isChannel || targetChatData.type === 'channel' || isSystemChannelId(incomingChatId)) : !isSystemChannelId(incomingChatId)) : false;
    if (isDm && notificationPrefs.dmNotifications === 'none') {
        return;
    }
    if (incomingChatId && !isDm && notificationPrefs.groupNotifications === 'mute') {
        return;
    }

    if (incomingChatId) {
        const now = Date.now();
        const lastAt = recentIncomingNotifyMap.get(incomingChatId) || 0;
        if (now - lastAt < 2000) return; // Deduplicate FCM + RTDB double triggers
        recentIncomingNotifyMap.set(incomingChatId, now);
    }

    const previewBody = body
        ? (typeof window.formatChatPreviewText === 'function' ? window.formatChatPreviewText(body) : body)
        : '';

    const messageHtml = previewBody
        ? `<strong>${escapeHTML(title || 'New Message')}</strong><br>${escapeHTML(previewBody)}`
        : (fallbackText || `New message in ${escapeHTML(title || 'Chat')}`);

    const onToastClick = incomingChatId ? () => {
        if (typeof openChat === 'function') {
            openChat(incomingChatId, title || 'Chat');
        } else if (typeof window.loadChat === 'function') {
            window.loadChat(incomingChatId);
        } else if (typeof window.selectChat === 'function') {
            window.selectChat(incomingChatId);
        } else {
            const sidebarItem = document.getElementById(`link-${incomingChatId}`) ||
                document.getElementById(`chat-${incomingChatId}`) ||
                document.querySelector(`[data-id="${incomingChatId}"]`);
            if (sidebarItem) sidebarItem.click();
        }

        if (typeof closeSidebarDrawer === 'function') {
            closeSidebarDrawer();
        }
        const sidebar = document.querySelector('.glass-sidebar');
        if (sidebar && window.innerWidth <= 768) {
            sidebar.classList.remove('sidebar-open');
            document.body.classList.remove('sidebar-open');
        }
    } : null;

    dispatchUnifiedWebNotification({
        chatId: incomingChatId,
        senderTitle: title || 'New Message',
        previewBody: previewBody || fallbackText || 'New message',
        chatName: targetChatData?.name || targetChatData?.groupName || '',
        isDm,
        onOpen: onToastClick
    });

    showNotification(messageHtml, 'info', onToastClick);
    playThemeNotification();
}

const uiPrefs = {
    get(k) {
        try {
            const val = localStorage.getItem('orion_' + k);
            if (k === 'lg') {
                return val !== 'false' && val !== '0';
            }
            return val === '1' || val === 'true';
        } catch (e) {
            return k === 'lg';
        }
    },
    set(k, v) {
        try {
            if (k === 'lg') {
                localStorage.setItem('orion_' + k, v ? '1' : 'false');
            } else {
                localStorage.setItem('orion_' + k, v ? '1' : '0');
            }
        } catch (e) {}
    }
};

export function applyUiPrefs() {
    document.body.classList.add('orion-beta');
    document.body.classList.toggle('perf-mode', uiPrefs.get('perf'));
    document.body.classList.toggle('no-blur', uiPrefs.get('noblur'));
    document.body.classList.toggle('lg-still', uiPrefs.get('lgstill'));
    document.body.classList.remove('liquid-glass', 'theme-liquid-glass');
    setLiquidCursorLight(false);
    if (typeof window.syncChristmasSnowfall === 'function') {
        window.syncChristmasSnowfall(document.body.classList.contains('theme-christmas') && !uiPrefs.get('perf'));
    }
}

let _lgLightOn = false, _lgRaf = 0, _lgX = 0, _lgY = 0;

function _lgMove(e) {
    if (e.pointerType === 'touch') return;
    _lgX = e.clientX; _lgY = e.clientY;
    if (_lgRaf) return;
    _lgRaf = requestAnimationFrame(() => {
        _lgRaf = 0;
        const el = document.getElementById('lg-cursor-light');
        if (el) { el.style.transform = `translate3d(${_lgX - 280}px, ${_lgY - 280}px, 0)`; el.classList.add('on'); }
    });
}

function _lgLeave() { document.getElementById('lg-cursor-light')?.classList.remove('on'); }

function setLiquidCursorLight(on) {
    if (on === _lgLightOn) return;
    _lgLightOn = on;
    if (on) {
        window.addEventListener('pointermove', _lgMove, { passive: true });
        document.documentElement.addEventListener('pointerleave', _lgLeave);
    } else {
        window.removeEventListener('pointermove', _lgMove);
        document.documentElement.removeEventListener('pointerleave', _lgLeave);
        _lgLeave();
    }
}

export function syncUiPrefToggles() {
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.checked = v; };
    set('toggle-liquid-glass', uiPrefs.get('lg'));
    set('toggle-perf-mode', uiPrefs.get('perf'));
    set('toggle-no-blur', uiPrefs.get('noblur'));
    set('toggle-lg-anim', !uiPrefs.get('lgstill'));
}

document.addEventListener('DOMContentLoaded', applyUiPrefs);

applyUiPrefs();

const ORION_WALLPAPERS = [
        { id: 'default', name: 'Default', swatch: 'linear-gradient(135deg, rgba(255,255,255,0.08), rgba(255,255,255,0.02))' },
        { id: 'obsidian-grid', name: 'Obsidian Grid', swatch: 'radial-gradient(circle at 20% 20%, rgba(108,140,255,0.22), #0b0d14 75%)' },
        { id: 'starlight', name: 'Starlight', swatch: 'radial-gradient(circle at 28% 35%, rgba(255,255,255,0.7) 1px, transparent 1.8px), radial-gradient(circle at 72% 65%, rgba(167,139,250,0.55) 1px, transparent 1.8px), #070a13' },
        { id: 'aurora-mist', name: 'Aurora Mist', swatch: 'linear-gradient(135deg, rgba(16,185,129,0.34), rgba(99,102,241,0.32), #0a0f18)' },
        { id: 'midnight-mesh', name: 'Midnight Mesh', swatch: 'radial-gradient(circle at 20% 20%, rgba(56,189,248,0.36), transparent 55%), radial-gradient(circle at 80% 80%, rgba(168,85,247,0.32), #090d16)' },
        { id: 'warm-dusk', name: 'Warm Dusk', swatch: 'linear-gradient(135deg, rgba(244,63,94,0.32), rgba(245,158,11,0.26), #120c14)' },
        { id: 'minimal-dots', name: 'Minimal Dots', swatch: 'radial-gradient(rgba(255,255,255,0.26) 1px, #0d1018 1px)' }
    ];

window.applyChatWallpaper = function(wpId) {
        const cleanId = ORION_WALLPAPERS.some(w => w.id === wpId) ? wpId : 'default';
        if (cleanId === 'default') {
            document.body.removeAttribute('data-wallpaper');
        } else {
            document.body.setAttribute('data-wallpaper', cleanId);
        }
        try { localStorage.setItem('orion_chat_wallpaper', cleanId); } catch (_) {}
    };

try {
        const savedWp = localStorage.getItem('orion_chat_wallpaper');
        if (savedWp) window.applyChatWallpaper(savedWp);
    } catch (_) {}

function renderWallpaperOptions(gridEl) {
        if (!gridEl) return;
        const activeWp = document.body.getAttribute('data-wallpaper') || localStorage.getItem('orion_chat_wallpaper') || 'default';
        gridEl.innerHTML = '';
        ORION_WALLPAPERS.forEach(wp => {
            const isActive = activeWp === wp.id;
            const card = document.createElement('button');
            card.type = 'button';
            card.className = `wallpaper-card wallpaper-preview-btn ${isActive ? 'active' : ''}`;
            card.setAttribute('data-wallpaper', wp.id);
            card.innerHTML = `
                <div class="wallpaper-swatch"></div>
                <span class="wallpaper-name">${escapeHTML(wp.name)}</span>
            `;
            card.onclick = async () => {
                window.applyChatWallpaper(wp.id);
                renderWallpaperOptions(gridEl);
                if (auth.currentUser) {
                    try {
                        await update(ref(db, `users/${auth.currentUser.uid}`), { wallpaper: wp.id === 'default' ? null : wp.id });
                    } catch (_) {}
                }
                if (typeof showNotification === 'function') showNotification(`Wallpaper: ${wp.name}`, 'info');
            };
            gridEl.appendChild(card);
        });
    }

function bindAppearanceCustomizationHandlers() {
        const lgToggle = document.getElementById('toggle-liquid-glass');
        if (lgToggle) {
            lgToggle.onchange = () => {
                uiPrefs.set('lg', lgToggle.checked);
                if (lgToggle.checked && uiPrefs.get('perf')) {
                    uiPrefs.set('perf', false);
                    showNotification("Performance mode turned off so Liquid Glass can show.", "info");
                }
                applyUiPrefs();
                syncUiPrefToggles();
                showNotification(lgToggle.checked ? "Liquid Glass theme enabled." : "Minimalist Modern theme enabled.", "info");
            };
        }

        const lgAnimToggle = document.getElementById('toggle-lg-anim');
        if (lgAnimToggle) {
            lgAnimToggle.onchange = () => {
                uiPrefs.set('lgstill', !lgAnimToggle.checked);
                applyUiPrefs();
            };
        }
    }

async function renderSeasonalCustomizationSection(containerEl, targetBodyEl) {
        if (!containerEl) return;
        const isXmas = window.isChristmasSeason();
        const themesApi = window.Orion?.themes;
        const isAdminBeta = Boolean(themesApi?.isAdminBetaEnabled?.());
        const visibleHolidays = themesApi?.getVisibleHolidayThemes?.({ isAdminBeta }) || [];

        if (!isXmas && visibleHolidays.length === 0) {
            containerEl.innerHTML = `
                <div class="seasonal-section-header">
                    <h4 style="margin: 0;">Seasonal</h4>
                </div>
                <div class="seasonal-empty-note">No active seasonal items right now. Check back during upcoming holiday drops!</div>
            `;
            return;
        }

        const uid = auth.currentUser?.uid;
        let currentTheme = document.body.className.match(/\btheme-(\S+)/)?.[1] || 'default';
        let currentPlate = uid ? userNameplateCache.get(uid) : null;
        if (uid) {
            try {
                const uSnap = await get(ref(db, `users/${uid}`));
                const uVal = uSnap.val() || {};
                currentTheme = uVal.theme || currentTheme || 'default';
                currentPlate = resolveNameplateId(uVal.nameplate);
            } catch (_) {}
        }

        let html = '';

        if (isXmas) {
            const isXmasThemeActive = currentTheme === 'christmas';
            const isXmasPlateActive = currentPlate === 'seasonal-christmas';
            const myName = (window.currentUsername || getDisplayName(window.currentUserData || {}) || 'You').substring(0, 15);
            const myPfpRaw = window.currentUserData?.profilePic;
            const myPfp = myPfpRaw ? window.toDisplayableDriveImageUrl(myPfpRaw) : '';

            html += `
                <div class="seasonal-section-header">
                    <h4 style="margin: 0;">Seasonal</h4>
                    <span class="seasonal-limited-pill">Dec &amp; Jan · Holiday Event</span>
                </div>
                <div class="seasonal-event-card seasonal-christmas-card">
                    <div class="seasonal-card-top">
                        <div>
                            <h5 class="seasonal-card-title">
                                <span class="orion-ui-icon">${window.getOrionSvg('snowflake', 17)}</span>
                                <span>Winter / Christmas Event</span>
                            </h5>
                            <p class="seasonal-card-sub">Festive dark holiday palette, animated banner, and Santa hat avatar overlay.</p>
                        </div>
                    </div>
                    <div class="seasonal-items-grid">
                        <button type="button" id="seasonal-christmas-theme-btn" class="seasonal-item-card ${isXmasThemeActive ? 'active' : ''}">
                            <div>
                                <div class="seasonal-item-head">
                                    <strong>Christmas Theme</strong>
                                    <span class="seasonal-item-status">${isXmasThemeActive ? 'Active' : '1-Click Apply'}</span>
                                </div>
                                <p style="margin: 6px 0 0; font-size: 12px; opacity: 0.76; line-height: 1.4;">Rich dark-pine surfaces, festive crimson &amp; warm gold accents, and gentle snowfall.</p>
                            </div>
                            <div style="display:flex; align-items:center; gap:6px; font-size:11.5px; opacity:0.86;">
                                <span style="width:14px;height:14px;border-radius:50%;background:linear-gradient(135deg,#11231f,#e03e4f,#f0c96b);display:inline-block;border:1px solid rgba(220,240,234,0.32);"></span>
                                <span>${isXmasThemeActive ? 'Click to switch back to Default' : 'Winter snow & cozy Christmas atmosphere'}</span>
                            </div>
                        </button>

                        <button type="button" id="seasonal-christmas-nameplate-btn" class="seasonal-item-card ${isXmasPlateActive ? 'active' : ''}">
                            <div>
                                <div class="seasonal-item-head">
                                    <strong>Christmas Nameplate</strong>
                                    <span class="seasonal-item-badge">Includes Santa Hat on Avatar</span>
                                </div>
                                <div class="member-row has-nameplate nameplate-seasonal-christmas nameplate-live-preview" style="margin-top: 8px !important;">
                                    <span class="orion-nameplate-clip has-nameplate nameplate-seasonal-christmas" aria-hidden="true"></span>
                                    <div class="member-item-content">
                                        <div class="member-avatar-container">
                                            <div class="avatar-wrap">
                                                ${myPfp ? `<img src="${escapeHTML(myPfp)}" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)" class="member-avatar-img">` : `<div class="avatar-sm">${window.getOrionSvg('user', 16)}</div>`}
                                                ${window.getSantaHatSvgHtml()}
                                            </div>
                                            <span class="status-dot online"></span>
                                        </div>
                                        <div style="flex: 1; min-width: 0; display: flex; align-items: center; overflow: hidden;">
                                            <span class="member-name" style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHTML(myName)}</span>
                                        </div>
                                    </div>
                                </div>
                            </div>
                            <span class="seasonal-item-status">${isXmasPlateActive ? 'Equipped · Click to Unequip' : 'Click to Equip'}</span>
                        </button>
                    </div>
                </div>
            `;
        }

        if (visibleHolidays.length > 0) {
            const heading = isAdminBeta ? 'Seasonal Themes (Beta)' : "Today's Special";
            const cardsHtml = visibleHolidays.map((h) => {
                const isActive = currentTheme === h.id;
                const dateLabel = themesApi.getNextHolidayDateLabel(h.id);
                const badges = isAdminBeta
                    ? `<span class="admin-holiday-date-pill">${escapeHTML(dateLabel)}</span><span class="seasonal-beta-mini-pill">Beta</span>`
                    : `<span class="seasonal-today-pill">Today's Special</span>`;
                return `
                    <button type="button" class="admin-holiday-card ${isActive ? 'active' : ''}" data-holiday-theme-id="${escapeHTML(h.id)}">
                        <div class="admin-holiday-card-top">
                            <span style="display:inline-flex;align-items:center;gap:8px;min-width:0;">
                                <span class="admin-holiday-swatch" style="background:${escapeHTML(h.swatch)};"></span>
                                <strong style="font-size:13px;">${escapeHTML(h.name)}</strong>
                            </span>
                            <span class="admin-holiday-badges">${badges}</span>
                        </div>
                        <p class="admin-holiday-desc">${escapeHTML(h.desc)}</p>
                        <div class="admin-holiday-foot">
                            <span>${isActive ? 'Active · Click to revert' : (isAdminBeta ? 'Preview Theme' : '1-Click Apply')}</span>
                            <span class="orion-ui-icon">${window.getOrionSvg(h.icon, 14)}</span>
                        </div>
                    </button>
                `;
            }).join('');

            html += `
                <div class="seasonal-section-header" style="${isXmas ? 'margin-top: 16px;' : ''}">
                    <h4 style="margin: 0;">${heading}</h4>
                    ${isAdminBeta ? '<span class="seasonal-beta-mini-pill">Admin Preview</span>' : '<span class="seasonal-today-pill">Limited Today</span>'}
                </div>
                <div class="admin-holiday-grid">${cardsHtml}</div>
            `;
        }

        containerEl.innerHTML = html;

        const themeBtn = containerEl.querySelector('#seasonal-christmas-theme-btn');
        if (themeBtn) {
            const isXmasThemeActive = currentTheme === 'christmas';
            themeBtn.onclick = async () => {
                const nextTheme = isXmasThemeActive ? 'default' : 'christmas';
                applyTheme(nextTheme);
                if (auth.currentUser) {
                    try {
                        await update(ref(db, `users/${auth.currentUser.uid}`), { theme: nextTheme });
                    } catch (_) {}
                }
                renderSeasonalCustomizationSection(containerEl, targetBodyEl);
                renderThemeOptions();
                if (typeof showNotification === 'function') {
                    showNotification(nextTheme === 'christmas' ? 'Christmas Theme enabled!' : 'Switched back to Default Theme.', 'success');
                }
            };
        }

        containerEl.querySelectorAll('[data-holiday-theme-id]').forEach((btn) => {
            btn.onclick = async () => {
                const hid = btn.getAttribute('data-holiday-theme-id');
                await themesApi?.selectHolidayTheme?.(hid);
                renderSeasonalCustomizationSection(containerEl, targetBodyEl);
                renderThemeOptions();
            };
        });

        const plateBtn = containerEl.querySelector('#seasonal-christmas-nameplate-btn');
        if (plateBtn) {
            plateBtn.onclick = async () => {
                const nextPlate = isXmasPlateActive ? null : 'seasonal-christmas';
                if (auth.currentUser) {
                    try {
                        await update(ref(db, `users/${auth.currentUser.uid}`), { nameplate: nextPlate });
                    } catch (_) {}
                }
                renderSeasonalCustomizationSection(containerEl, targetBodyEl);
                if (typeof showNotification === 'function') {
                    showNotification(nextPlate ? 'Christmas Nameplate & Santa Hat equipped!' : 'Christmas Nameplate removed.', 'success');
                }
            };
        }
    }

if (orionState.activeCustomizationSubTab === undefined) orionState.activeCustomizationSubTab = 'appearance';

function renderCustomizationHub(targetBodyEl, subTab = orionState.activeCustomizationSubTab) {
        if (!targetBodyEl) return;
        orionState.activeCustomizationSubTab = subTab === 'nameplates' ? 'nameplates' : 'appearance';

        document.querySelectorAll('[data-custom-tab]').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.customTab === orionState.activeCustomizationSubTab);
        });

        if (orionState.activeCustomizationSubTab === 'nameplates') {
            targetBodyEl.innerHTML = `
                <div id="seasonal-customization-section" class="seasonal-customization-section"></div>
                <h4 style="margin-top: 0; margin-bottom: 4px;">Profile Nameplate</h4>
                <small style="opacity: 0.72; display: block; margin-bottom: 12px;">Full-row animated banners for Members list, Profile, and dock.</small>
                <div id="nameplate-category-tabs" class="nameplate-category-tabs"></div>
                <div id="nameplate-selection-grid" class="nameplate-grid"></div>
            `;
            renderSeasonalCustomizationSection(document.getElementById('seasonal-customization-section'), targetBodyEl);
            renderNameplateOptions();
            return;
        }

        targetBodyEl.innerHTML = `
            <div id="seasonal-customization-section" class="seasonal-customization-section"></div>

            <div class="customization-section">
                <h4 style="margin-top: 0; margin-bottom: 4px;">Chat Wallpaper</h4>
                <small style="opacity: 0.72; display: block; margin-bottom: 12px;">Subtle backdrop texture behind your conversation feed.</small>
                <div id="wallpaper-selection-grid" class="wallpaper-grid"></div>
            </div>

            <div class="customization-section" style="margin-top: 22px;">
                <h4 style="margin-top: 0; margin-bottom: 4px;">App Theme</h4>
                <small style="opacity: 0.72; display: block; margin-bottom: 10px;">Customize your color palette and atmospheric theme.</small>
                <div id="theme-selection-grid" class="theme-grid"></div>
            </div>

            <div id="orion-app-icon-section" class="customization-section orion-app-icon-section" style="display: none;">
                <h4 style="margin-top: 0; margin-bottom: 4px;">App Icon</h4>
                <small style="opacity: 0.72; display: block; margin-bottom: 10px;">Choose Orion&apos;s home screen icon. Switching briefly refreshes the app.</small>
                <div id="orion-app-icon-grid" class="orion-app-icon-grid"></div>
            </div>
        `;

        renderSeasonalCustomizationSection(document.getElementById('seasonal-customization-section'), targetBodyEl);
        bindAppearanceCustomizationHandlers();
        syncUiPrefToggles();
        renderWallpaperOptions(document.getElementById('wallpaper-selection-grid'));
        renderThemeOptions();
        renderAppIconSwitcher(document.getElementById('orion-app-icon-section'), document.getElementById('orion-app-icon-grid'));
    }

async function renderAppIconSwitcher(sectionEl, gridEl) {
        if (!sectionEl || !gridEl) return;
        const ai = window.Orion?.native?.appIcon;
        if (!ai || !ai.isAvailable || !ai.isAvailable()) return;
        let supported = false;
        try {
            const res = await ai.isSupported();
            supported = Boolean(res?.available);
        } catch (_) {}
        if (!supported) return;

        let activeIcon = 'Default';
        try {
            const cur = await ai.getCurrentIcon();
            if (cur?.icon && ai.PRESETS?.includes(cur.icon)) activeIcon = cur.icon;
            else if (cur?.icon === 'AppIconDefault' || !cur?.icon) activeIcon = 'Default';
        } catch (_) {}

        const options = [
            { id: 'Default', label: 'Default', cls: 'is-default' },
            { id: 'Dark', label: 'Dark', cls: 'is-dark' },
            { id: 'Emerald', label: 'Emerald', cls: 'is-emerald' },
            { id: 'Crimson', label: 'Crimson', cls: 'is-crimson' }
        ];
        sectionEl.style.display = '';
        gridEl.innerHTML = options.map((opt) => `
            <button type="button" class="orion-app-icon-card${activeIcon === opt.id ? ' is-active' : ''}" data-icon-id="${opt.id}" aria-pressed="${activeIcon === opt.id ? 'true' : 'false'}">
                <span class="icon-check" aria-hidden="true">✓</span>
                <span class="orion-app-icon-thumb ${opt.cls}"><img src="orion.png" alt=""></span>
                <span>${opt.label}</span>
            </button>
        `).join('');

        gridEl.querySelectorAll('.orion-app-icon-card').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const iconId = btn.dataset.iconId || 'Default';
                if (iconId === activeIcon) return;
                window.Orion?.native?.haptics?.impact?.('LIGHT');
                // Preserve unsent draft before Android refreshes the launcher activity
                try {
                    const input = document.getElementById('message-input');
                    if (input && input.value.trim() && orionState.currentChatId) {
                        localStorage.setItem(`orion_draft_${orionState.currentChatId}`, input.value);
                    }
                } catch (_) {}
                activeIcon = iconId;
                gridEl.querySelectorAll('.orion-app-icon-card').forEach((c) => {
                    const on = c.dataset.iconId === iconId;
                    c.classList.toggle('is-active', on);
                    c.setAttribute('aria-pressed', on ? 'true' : 'false');
                });
                if (typeof showNotification === 'function') {
                    showNotification('App icon updated — your home screen may take a moment to refresh.', 'success');
                }
                setTimeout(() => {
                    const alias = iconId === 'Default' ? 'Default' : (ai.ALIASES?.[iconId] || iconId);
                    ai.setIcon(alias, true).catch(() => {});
                }, 220);
            });
        });
    }

window.renderSettingsAppearanceTab = function(mountEl = null) {
        const target = mountEl || document.getElementById('settings-appearance-mount');
        if (!target) return;
        target.innerHTML = `
            <div id="settings-seasonal-section" class="seasonal-customization-section"></div>

            <div class="settings-section-group">
                <div class="settings-group-heading">APP THEME</div>
                <div class="settings-row-desc" style="margin-bottom: 12px;">Customize your color palette and atmospheric theme.</div>
                <div id="settings-theme-grid" class="theme-grid"></div>
            </div>

            <div class="settings-section-group">
                <div class="settings-group-heading">CHAT WALLPAPER</div>
                <div class="settings-row-desc" style="margin-bottom: 12px;">Subtle backdrop texture behind your conversation feed.</div>
                <div id="settings-wallpaper-grid" class="wallpaper-grid"></div>
            </div>

            <div id="settings-app-icon-section" class="settings-section-group orion-app-icon-section" style="display: none;">
                <div class="settings-group-heading">CUSTOM APP ICON</div>
                <div class="settings-row-desc" style="margin-bottom: 12px;">Choose Orion&apos;s home screen icon. Switching briefly refreshes the app.</div>
                <div id="settings-app-icon-grid" class="orion-app-icon-grid"></div>
            </div>
        `;
        const seasonalEl = document.getElementById('settings-seasonal-section');
        const themeGridEl = document.getElementById('settings-theme-grid');
        const wallpaperGridEl = document.getElementById('settings-wallpaper-grid');
        const appIconSecEl = document.getElementById('settings-app-icon-section');
        const appIconGridEl = document.getElementById('settings-app-icon-grid');

        if (seasonalEl) renderSeasonalCustomizationSection(seasonalEl, target);
        bindAppearanceCustomizationHandlers();
        syncUiPrefToggles();
        if (wallpaperGridEl) renderWallpaperOptions(wallpaperGridEl);
        if (themeGridEl) renderThemeOptions(themeGridEl, seasonalEl);
        if (appIconSecEl && appIconGridEl) renderAppIconSwitcher(appIconSecEl, appIconGridEl);
    };

window.openCustomizationHub = function(subTab = 'appearance') {
        orionState.activeCustomizationSubTab = subTab === 'nameplates' ? 'nameplates' : 'appearance';
        if (typeof closeSidebarDrawer === 'function') closeSidebarDrawer();
        document.body.classList.remove('o2-view-friends');
        document.body.classList.remove('o2-view-stickers');
        document.body.classList.add('o2-view-customization');
        if (typeof window.setO2RailActive === 'function') window.setO2RailActive('customization');
        renderCustomizationHub(document.getElementById('o2-customization-body'), orionState.activeCustomizationSubTab);
        window.Orion?.pushMobileNavState?.('o2-view-customization');
    };

document.querySelectorAll('[data-custom-tab]').forEach(btn => {
        btn.addEventListener('click', () => {
            const tab = btn.dataset.customTab === 'nameplates' ? 'nameplates' : 'appearance';
            renderCustomizationHub(document.getElementById('o2-customization-body'), tab);
        });
    });

const perfToggle = document.getElementById('toggle-perf-mode');

if (perfToggle) perfToggle.onchange = () => {
        uiPrefs.set('perf', perfToggle.checked);
        applyUiPrefs(); syncUiPrefToggles();
    };

const blurToggle = document.getElementById('toggle-no-blur');

if (blurToggle) blurToggle.onchange = () => {
        uiPrefs.set('noblur', blurToggle.checked);
        applyUiPrefs();
    };

let activeNameplateFilter = 'all';

async function renderNameplateOptions() {
        const grid = document.getElementById('nameplate-selection-grid');
        const tabsEl = document.getElementById('nameplate-category-tabs');
        if (!grid) return;

        const snap = await get(ref(db, `users/${auth.currentUser.uid}/nameplate`));
        const currentNameplate = resolveNameplateId(snap.val()) || 'none';

        const myName = (window.currentUsername || getDisplayName(window.currentUserData || {}) || 'You').substring(0, 15);
        const myPfpRaw = window.currentUserData?.profilePic;
        const myPfp = myPfpRaw ? window.toDisplayableDriveImageUrl(myPfpRaw) : '';
        const myAvatarHtml = myPfp
            ? `<img src="${escapeHTML(myPfp)}" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)" class="member-avatar-img">`
            : `<div class="avatar-sm">${window.getOrionSvg('user', 16)}</div>`;

        const isXmas = window.isChristmasSeason();
        const filterDefs = [
            { id: 'all', label: 'All' },
            ...(isXmas ? [{ id: 'seasonal', label: 'Seasonal' }] : []),
            { id: 'weather', label: 'Weather' },
            { id: 'animated', label: 'Animated' },
            { id: 'aesthetic', label: 'Aesthetic' }
        ];
        if (!filterDefs.some(f => f.id === activeNameplateFilter)) {
            activeNameplateFilter = 'all';
        }

        if (tabsEl) {
            tabsEl.innerHTML = '';
            filterDefs.forEach(f => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = `nameplate-filter-pill ${activeNameplateFilter === f.id ? 'active' : ''}`;
                btn.textContent = f.label;
                btn.onclick = () => {
                    activeNameplateFilter = f.id;
                    renderNameplateOptions();
                };
                tabsEl.appendChild(btn);
            });

            const clearBtn = document.createElement('button');
            clearBtn.type = 'button';
            clearBtn.className = `nameplate-filter-pill nameplate-clear-pill ${currentNameplate === 'none' ? 'active' : ''}`;
            clearBtn.textContent = 'None (Clear)';
            clearBtn.onclick = async () => {
                await update(ref(db, `users/${auth.currentUser.uid}`), { nameplate: null });
                renderNameplateOptions();
                const secEl = document.getElementById('seasonal-customization-section');
                if (secEl) renderSeasonalCustomizationSection(secEl);
                if (typeof showNotification === 'function') showNotification('Nameplate cleared', 'info');
            };
            tabsEl.appendChild(clearBtn);
        }

        grid.innerHTML = '';

        const catLabels = { seasonal: 'Seasonal', weather: 'Weather', animated: 'Animated', aesthetic: 'Aesthetic' };
        const defaultCatOrder = isXmas ? ['seasonal', 'weather', 'animated', 'aesthetic'] : ['weather', 'animated', 'aesthetic'];
        const categoriesToShow = activeNameplateFilter === 'all'
            ? defaultCatOrder
            : [activeNameplateFilter];

        categoriesToShow.forEach(catKey => {
            if (catKey === 'seasonal' && !isXmas) return;
            const items = ORION_NAMEPLATES.filter(n => n.category === catKey);
            if (!items.length) return;

            if (activeNameplateFilter === 'all') {
                const header = document.createElement('h5');
                header.className = 'nameplate-section-heading';
                header.textContent = catLabels[catKey] || catKey;
                grid.appendChild(header);
            }

            items.forEach(plate => {
                const isActive = currentNameplate === plate.id;
                const isSeasonalFree = plate.id === 'seasonal-christmas' && isXmas;
                const isLocked = !orionState.isCurrentUserPremium && !isSeasonalFree;
                const showHatPreview = plate.id === 'seasonal-christmas';

                const card = document.createElement('div');
                card.className = `nameplate-card nameplate-picker-card ${isActive ? 'active' : ''} ${isLocked ? 'is-locked' : ''}`;

                const checkHtml = isActive
                    ? `<span class="nameplate-active-check" title="Equipped">${window.getOrionSvg('check', 13)}</span>`
                    : '';
                const lockHtml = isLocked
                    ? `<span class="cosmetic-lock-badge" title="Orion Premium">${window.getOrionSvg('lock', 13)}</span>`
                    : '';

                card.innerHTML = `
                    ${lockHtml}
                    ${checkHtml}
                    <div class="member-row has-nameplate nameplate-${plate.id} ${showHatPreview ? 'has-santa-hat' : ''} nameplate-live-preview" data-nameplate="${plate.id}">
                        <span class="orion-nameplate-clip has-nameplate nameplate-${plate.id}" aria-hidden="true"></span>
                        <div class="member-item-content">
                            <div class="member-avatar-container">
                                <div class="avatar-wrap">
                                    ${myAvatarHtml}
                                    ${showHatPreview ? window.getSantaHatSvgHtml() : ''}
                                </div>
                                <span class="status-dot online"></span>
                            </div>
                            <div style="flex: 1; min-width: 0; display: flex; align-items: center; overflow: hidden;">
                                <span class="member-name" style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHTML(myName)}</span>
                            </div>
                        </div>
                    </div>
                    <div class="nameplate-card-meta">
                        <span class="nameplate-card-title">${escapeHTML(plate.name)}</span>
                        ${showHatPreview ? '<span class="seasonal-item-badge">Includes Santa Hat</span>' : ''}
                        ${isActive ? '<span class="nameplate-equipped-tag">Equipped</span>' : ''}
                    </div>
                `;

                card.onclick = async () => {
                    if (isLocked) {
                        showNotification("Custom Nameplates are an Orion Premium feature. Support Orion to unlock!", "info");
                        document.getElementById('payment-modal').style.display = 'flex';
                        return;
                    }
                    await update(ref(db, `users/${auth.currentUser.uid}`), { nameplate: plate.id });
                    renderNameplateOptions();
                    const secEl = document.getElementById('seasonal-customization-section');
                    if (secEl) renderSeasonalCustomizationSection(secEl);
                };

                grid.appendChild(card);
            });
        });

        twemoji.parse(grid);
    }

const themeCategories = [
        {
            name: "Nature & Atmosphere",
            themes: [
                { id: 'default', name: 'Default', icon: 'sparkles' },
                { id: 'forest', name: 'Forest', icon: 'trees' },
                { id: 'ocean', name: 'Ocean', icon: 'waves' },
                { id: 'rainy-night', name: 'Rainy Night', icon: 'cloudRain' },
                { id: 'sunset', name: 'Sunset', icon: 'sun' },
                { id: 'mountain', name: 'Mountain', icon: 'mountain' },
                { id: 'aurora', name: 'Aurora', icon: 'sparkles' },
                { id: 'desert', name: 'Desert', icon: 'sun' },
                { id: 'tropical', name: 'Tropical', icon: 'waves' },
                { id: 'space', name: 'Space', icon: 'rocket' }
            ]
        },
        {
            name: "Seasons",
            themes: [
                { id: 'spring', name: 'Spring', icon: 'leaf' },
                { id: 'summer', name: 'Summer', icon: 'sun' },
                { id: 'autumn', name: 'Autumn', icon: 'leaf' },
                { id: 'winter', name: 'Winter', icon: 'snowflake' }
            ]
        },
        {
            name: "Modern / Aesthetic",
            themes: [
                { id: 'cyberpunk', name: 'Neon Cyberpunk', icon: 'zap' },
                { id: 'amoled', name: 'AMOLED Black', icon: 'moon' },
                { id: 'vaporwave', name: 'Vaporwave', icon: 'palette' },
                { id: 'retro', name: 'Retro 2000s', icon: 'cpu' },
                { id: 'frutiger', name: 'Frutiger Aero', icon: 'globe' },
                { id: 'synthwave', name: 'Synthwave', icon: 'sun' }
            ]
        },
        {
            name: "Fun & Creative",
            themes: [
                { id: 'hacker', name: 'Hacker Terminal', icon: 'terminal' },
                { id: 'pixel', name: 'Pixel Art', icon: 'gamepad' },
                { id: 'pastel', name: 'Cute/Pastel', icon: 'star' },
                { id: 'sci-fi', name: 'Sci-Fi', icon: 'rocket' }
            ]
        },
        {
            name: "Accessibility",
            themes: [
                { id: 'high-contrast', name: 'High Contrast', icon: 'contrast' }
            ]
        }
    ];

async function renderThemeOptions(gridOverride = null, seasonalOverride = null) {
        const grid = gridOverride || document.getElementById('theme-selection-grid');
        if (!grid) return;
        grid.innerHTML = '';
        const snap = await get(ref(db, `users/${auth.currentUser.uid}/theme`));
        const currentTheme = snap.val() || 'default';

        themeCategories.forEach(cat => {
            const header = document.createElement('h5');
            header.innerText = cat.name;
            header.style.gridColumn = '1 / -1';
            header.style.margin = '15px 0 5px 0';
            header.style.opacity = '0.6';
            grid.appendChild(header);

            cat.themes.forEach(theme => {
                const card = document.createElement('div');
                const isLocked = theme.id !== 'default' && !orionState.isCurrentUserPremium;
                card.className = `theme-card ${currentTheme === theme.id ? 'active' : ''} ${isLocked ? 'is-locked' : ''}`;
                const lockHtml = isLocked ? `<span class="cosmetic-lock-badge" title="Orion Premium">${window.getOrionSvg('lock', 13)}</span>` : '';
                card.innerHTML = `${lockHtml}<div style="display:flex; flex-direction:column; align-items:center; gap:6px;"><div class="orion-ui-icon">${window.getOrionSvg(theme.icon, 22)}</div><span>${theme.name}</span></div>`;
                card.onclick = async () => {
                    // Paywall gate: locked themes trigger upgrade modal without applying
                    if (isLocked) {
                        showNotification("Custom Themes are an Orion Premium feature. Support Orion to unlock!", "info");
                        document.getElementById('payment-modal').style.display = 'flex';
                        return;
                    }
                    await update(ref(db, `users/${auth.currentUser.uid}`), { theme: theme.id });
                    applyTheme(theme.id);
                    renderThemeOptions(gridOverride, seasonalOverride);
                    const secEl = seasonalOverride || document.getElementById('seasonal-customization-section');
                    if (secEl) renderSeasonalCustomizationSection(secEl);
                };
                grid.appendChild(card);
            });
        });
        twemoji.parse(grid);
    }

async function renderBadgeOptions() {}

export function renderNotificationSettingsTab() {
        applyNotificationSettingsUI();
    }

const toggleSoundsInput = document.getElementById('toggle-inapp-sounds');

if (toggleSoundsInput) {
        toggleSoundsInput.onchange = () => {
            saveNotificationSettings({ inAppSounds: toggleSoundsInput.checked });
            if (toggleSoundsInput.checked) {
                playThemeNotification();
            }
        };
    }

const toggleMessageSoundsInput = document.getElementById('toggle-message-sounds');

if (toggleMessageSoundsInput) {
        toggleMessageSoundsInput.checked = localStorage.getItem('orion_sounds_enabled') !== 'false';
        toggleMessageSoundsInput.onchange = () => {
            localStorage.setItem('orion_sounds_enabled', toggleMessageSoundsInput.checked ? 'true' : 'false');
            if (toggleMessageSoundsInput.checked && typeof window.playOrionSound === 'function') {
                window.playOrionSound('incoming');
            }
        };
    }

const toggleBadgesInput = document.getElementById('toggle-unread-badges');

if (toggleBadgesInput) {
        toggleBadgesInput.onchange = () => {
            saveNotificationSettings({ unreadBadges: toggleBadgesInput.checked });
        };
    }

document.querySelectorAll('#dm-notification-options .seg-btn').forEach(btn => {
        btn.onclick = () => {
            saveNotificationSettings({ dmNotifications: btn.dataset.val });
        };
    });

document.querySelectorAll('#group-notification-options .seg-btn').forEach(btn => {
        btn.onclick = () => {
            saveNotificationSettings({ groupNotifications: btn.dataset.val });
        };
    });

function rgbStringToHexAndLum(colorStr) {
        if (!colorStr) return null;
        const hexMatch = String(colorStr).trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
        let r = 0, g = 0, b = 0;
        if (hexMatch) {
            let h = hexMatch[1];
            if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
            r = parseInt(h.slice(0, 2), 16);
            g = parseInt(h.slice(2, 4), 16);
            b = parseInt(h.slice(4, 6), 16);
        } else {
            const rgbMatch = String(colorStr).match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([0-9.]+))?\)/i);
            if (!rgbMatch) return null;
            const a = rgbMatch[4] !== undefined ? parseFloat(rgbMatch[4]) : 1;
            if (a < 0.15) return null;
            r = parseInt(rgbMatch[1], 10);
            g = parseInt(rgbMatch[2], 10);
            b = parseInt(rgbMatch[3], 10);
        }
        const toHex = (n) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, '0');
        const hex = `#${toHex(r)}${toHex(g)}${toHex(b)}`;
        const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
        return { hex, isLight: lum > 0.58 };
    }

function syncNativeStatusBarToTheme(themeId) {
        const sb = window.Orion?.native?.statusBar;
        if (!sb || typeof sb.isAvailable !== 'function' || !sb.isAvailable()) return;
        const THEME_STATUS_COLORS = {
            default: '#0a0a12',
            light: '#f5f6fa',
            oled: '#000000',
            dark: '#0c0d12',
            space: '#060714',
            aurora: '#07141f',
            christmas: '#0d1a14',
            valentine: '#140911',
            stpatricks: '#07140e',
            easter: '#11101b',
            halloween: '#0d0a10',
            winter: '#0c1824',
            forest: '#081710',
            ocean: '#061524',
            'rainy-night': '#09111c',
            autumn: '#1a0f0a',
            spring: '#101c16',
            desert: '#1f150c',
            cyberpunk: '#0f081e',
            synthwave: '#140826',
            'sci-fi': '#071220',
            hacker: '#050f08',
            frutiger: '#0b2235'
        };
        requestAnimationFrame(() => {
            let parsed = null;
            try {
                const cs = getComputedStyle(document.body);
                parsed = rgbStringToHexAndLum(cs.getPropertyValue('--bg-primary'))
                    || rgbStringToHexAndLum(cs.backgroundColor);
            } catch (_) {}
            if (!parsed && THEME_STATUS_COLORS[themeId]) {
                parsed = rgbStringToHexAndLum(THEME_STATUS_COLORS[themeId]);
            }
            if (!parsed) parsed = { hex: '#0a0a12', isLight: false };
            window.Orion._activeThemeHex = parsed.hex;
            try { sb.setBackgroundColor(parsed.hex); } catch (_) {}
            try { sb.setStyle(parsed.isLight ? 'LIGHT' : 'DARK'); } catch (_) {}
        });
    }

export function applyTheme(themeId) {
        if (themeId === 'newyear') {
            let fallback = 'default';
            try {
                const prev = localStorage.getItem('orion_prev_non_holiday_theme');
                if (prev && prev !== 'newyear') fallback = prev;
            } catch (_) {}
            themeId = fallback;
        }
        document.body.className = document.body.className.replace(/\btheme-\S+/g, '');
        if (themeId !== 'default') document.body.classList.add(`theme-${themeId}`);
        syncNativeStatusBarToTheme(themeId);
        
        const overlay = document.getElementById('theme-overlay');
        if (overlay) overlay.innerHTML = '';

        if (typeof window.syncChristmasSnowfall === 'function') {
            window.syncChristmasSnowfall(themeId === 'christmas');
        }
        if (typeof window.Orion?.themes?.syncAmbient === 'function') {
            window.Orion.themes.syncAmbient(themeId);
        }

        // Map themes to specific animation types
        const particleThemes = ['winter', 'rainy-night', 'forest', 'autumn', 'spring', 'ocean', 'frutiger', 'desert', 'hacker'];
        const starThemes = ['default', 'space', 'aurora', 'sci-fi', 'synthwave', 'cyberpunk'];
        const isHolidayCanvasTheme = Boolean(window.Orion?.themes?.HOLIDAY_THEMES?.[themeId]);

        const isLowRam = Boolean(window.Orion?._isLowRamDevice);
        if (themeId === 'christmas') {
            if (typeof window.triggerChristmasSnowCapEntrance === 'function') {
                window.triggerChristmasSnowCapEntrance();
            }
        } else if (isHolidayCanvasTheme) {
            // Rendered by the single lightweight #orion-holiday-canvas loop
        } else if (particleThemes.includes(themeId)) {
            const baseCount = (themeId === 'forest' || themeId === 'hacker') ? 15 : 30;
            const count = isLowRam ? Math.max(6, Math.round(baseCount * 0.45)) : baseCount;
            for (let i = 0; i < count; i++) {
                createParticle(overlay, themeId);
            }
        } else if (starThemes.includes(themeId)) {
            const count = isLowRam ? 22 : 50;
            for (let i = 0; i < count; i++) {
                createStar(overlay);
            }
        } else {
            // Baseline animation for others: subtle floating clouds/dust
            const count = isLowRam ? 5 : 10;
            for (let i = 0; i < count; i++) {
                createParticle(overlay, 'default');
            }
        }
    }

function createStar(container) {
        const star = document.createElement('div');
        star.className = 'star';
        const size = Math.random() * 3;
        star.style.width = size + 'px';
        star.style.height = size + 'px';
        star.style.left = Math.random() * 100 + '%';
        star.style.top = Math.random() * 100 + '%';
        star.style.setProperty('--duration', (2 + Math.random() * 3) + 's');
        container.appendChild(star);
    }

function createParticle(container, themeId, christmasDepth = null, isInitialSpawn = false) {
        const p = document.createElement('div');
        let char = '';
        if (themeId === 'winter') { char = '\u{2744}\u{FE0F}'; p.className = 'particle'; }
        else if (themeId === 'christmas') {
            if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
                return;
            }
            const depth = christmasDepth || (['far', 'mid', 'near'][Math.floor(Math.random() * 3)]);
            p.className = `particle christmas-snow-flake depth-${depth}`;

            let size = 2.6;
            let opacity = 0.28;
            let duration = 13;
            let swayRange = 16;

            if (depth === 'far') {
                size = 1.5 + Math.random() * 0.7;
                opacity = 0.22 + Math.random() * 0.05;
                duration = 15 + Math.random() * 6;
                swayRange = 10;
            } else if (depth === 'mid') {
                size = 2.4 + Math.random() * 1.0;
                opacity = 0.25 + Math.random() * 0.07;
                duration = 11 + Math.random() * 5;
                swayRange = 18;
            } else {
                size = 4.0 + Math.random() * 1.2;
                opacity = 0.24 + Math.random() * 0.11;
                duration = 8.5 + Math.random() * 4;
                swayRange = 26;
            }

            const swayA = ((Math.random() > 0.5 ? 1 : -1) * (swayRange * (0.6 + Math.random() * 0.5))).toFixed(1);
            const swayB = (-Number(swayA) * (0.55 + Math.random() * 0.45)).toFixed(1);

            p.style.width = `${size.toFixed(1)}px`;
            p.style.height = `${size.toFixed(1)}px`;
            p.style.opacity = opacity.toFixed(2);
            p.style.left = (Math.random() * 100).toFixed(2) + '%';
            p.style.setProperty('--snow-sway', `${swayA}px`);
            p.style.setProperty('--snow-sway-alt', `${swayB}px`);
            p.style.animationDuration = `${duration.toFixed(2)}s`;
            p.style.animationDelay = isInitialSpawn
                ? `${(-Math.random() * duration).toFixed(2)}s`
                : `${(Math.random() * 1.5).toFixed(2)}s`;

            container.appendChild(p);
            p.onanimationend = () => {
                p.remove();
                if (!document.body?.classList?.contains('theme-christmas')) return;
                createParticle(container, themeId, depth, false);
            };
            return;
        }
        else if (themeId === 'autumn') { char = '\u{1F341}'; p.className = 'particle'; }
        else if (themeId === 'spring') { char = '\u{1F338}'; p.className = 'particle'; }
        else if (themeId === 'ocean' || themeId === 'frutiger') { char = '\u{1FAE7}'; p.className = 'bubble'; }
        else if (themeId === 'desert') { char = '\u{23F3}'; p.className = 'particle'; p.style.filter = 'sepia(1)'; }
        else if (themeId === 'hacker') { char = Math.random() > 0.5 ? '0' : '1'; p.className = 'matrix-char'; }
        else if (themeId === 'rainy-night') { p.className = 'rain-drop'; }
        else if (themeId === 'forest') { p.className = 'firefly'; }
        else { char = '\u{2601}\u{FE0F}'; p.className = 'cloud'; }

        p.innerText = char;
        p.style.left = Math.random() * 100 + '%';
        
        if (themeId === 'rainy-night') {
            p.style.animationDuration = (0.5 + Math.random() * 0.5) + 's';
            p.style.opacity = Math.random() * 0.3;
        } else if (themeId === 'forest') {
            p.style.top = Math.random() * 100 + '%';
            p.style.animationDuration = (3 + Math.random() * 4) + 's';
            p.style.animationDelay = (Math.random() * 5) + 's';
        } else if (themeId === 'ocean' || themeId === 'frutiger') {
            p.style.top = '110%';
            p.style.animationDuration = (4 + Math.random() * 6) + 's';
            p.style.fontSize = (10 + Math.random() * 20) + 'px';
        } else if (themeId === 'hacker') {
            p.style.animationDuration = (2 + Math.random() * 3) + 's';
            p.style.color = '#00ff00';
            p.style.fontSize = '12px';
        } else {
            p.style.fontSize = (15 + Math.random() * 20) + 'px';
            p.style.animationDuration = (5 + Math.random() * 10) + 's';
        }

        container.appendChild(p);
        p.onanimationend = () => { p.remove(); createParticle(container, themeId); };
    }

(function initNewYear2027System() {
    const NY2027_SEEN_KEY = 'orion_ny2027_seen';
    let nyRafId = null;
    let nyCleanupTimer = null;
    let nyAutoFadeTimer = null;
    let nyBootTimer = null;
    let nyMidnightTimeout = null;
    let nyMidnightInterval = null;
    let nySimInterval = null;
    let nyResizeHandler = null;
    let nyKeydownHandler = null;
    let nyPointerHandler = null;
    let nyVisibilityHandler = null;
    let nyExtraTimers = [];
    let nyActiveMode = 'idle'; // 'idle' | 'countdown' | 'celebration'

    function trackTimer(id) {
        if (id) nyExtraTimers.push(id);
        return id;
    }

    function clearExtraTimers() {
        for (let i = 0; i < nyExtraTimers.length; i++) {
            clearTimeout(nyExtraTimers[i]);
        }
        nyExtraTimers = [];
    }

    function stopActiveCelebration() {
        nyActiveMode = 'idle';
        if (nyRafId !== null) {
            cancelAnimationFrame(nyRafId);
            nyRafId = null;
        }
        if (nyAutoFadeTimer) {
            clearTimeout(nyAutoFadeTimer);
            nyAutoFadeTimer = null;
        }
        if (nyCleanupTimer) {
            clearTimeout(nyCleanupTimer);
            nyCleanupTimer = null;
        }
        if (nySimInterval) {
            clearInterval(nySimInterval);
            nySimInterval = null;
        }
        clearExtraTimers();
        if (nyResizeHandler) {
            window.removeEventListener('resize', nyResizeHandler);
            nyResizeHandler = null;
        }
        if (nyKeydownHandler) {
            document.removeEventListener('keydown', nyKeydownHandler);
            nyKeydownHandler = null;
        }
        if (nyVisibilityHandler) {
            document.removeEventListener('visibilitychange', nyVisibilityHandler);
            nyVisibilityHandler = null;
        }
        const existing = document.getElementById('orion-ny2027-overlay');
        if (existing) {
            if (nyPointerHandler) {
                existing.removeEventListener('pointerdown', nyPointerHandler);
            }
            existing.remove();
        }
        nyPointerHandler = null;
    }

    function stopSimulatedRollover() {
        if (nySimInterval) {
            clearInterval(nySimInterval);
            nySimInterval = null;
        }
        if (nyActiveMode === 'countdown') {
            stopActiveCelebration();
        }
    }

    function createNyOverlayShell() {
        stopActiveCelebration();
        if (!document.body) return null;

        const overlay = document.createElement('div');
        overlay.id = 'orion-ny2027-overlay';
        overlay.className = 'orion-ny2027-overlay';
        overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-modal', 'false');
        overlay.setAttribute('aria-label', 'Happy New Year 2027');

        overlay.innerHTML = `
            <div class="orion-ny2027-aurora orion-ny2027-aurora--gold" aria-hidden="true"></div>
            <div class="orion-ny2027-aurora orion-ny2027-aurora--cyan" aria-hidden="true"></div>
            <div class="orion-ny2027-flash" id="orion-ny2027-flash" aria-hidden="true"></div>
            <div class="orion-ny2027-shockwaves" id="orion-ny2027-shockwaves" aria-hidden="true"></div>
            <canvas id="orion-ny2027-canvas" class="orion-ny2027-canvas" aria-hidden="true"></canvas>
            <div class="orion-ny2027-stage" id="orion-ny2027-stage"></div>
            <button type="button" id="orion-ny2027-close-btn" class="orion-ny2027-close-btn" aria-label="Close celebration">&times;</button>
            <div class="orion-ny2027-hint" id="orion-ny2027-hint">Tap anywhere for fireworks · Press Esc to close</div>
        `;
        document.body.appendChild(overlay);
        requestAnimationFrame(() => overlay.classList.add('is-visible'));

        const dismissCelebration = () => {
            if (!overlay.parentNode) return;
            overlay.classList.add('is-fading-out');
            overlay.classList.remove('is-visible');
            if (nyAutoFadeTimer) {
                clearTimeout(nyAutoFadeTimer);
                nyAutoFadeTimer = null;
            }
            if (nySimInterval) {
                clearInterval(nySimInterval);
                nySimInterval = null;
            }
            clearExtraTimers();
            if (nyCleanupTimer) clearTimeout(nyCleanupTimer);
            nyCleanupTimer = setTimeout(() => {
                stopActiveCelebration();
            }, 600);
        };

        const closeBtn = overlay.querySelector('#orion-ny2027-close-btn');
        if (closeBtn) {
            closeBtn.onclick = (e) => {
                e.stopPropagation();
                dismissCelebration();
            };
        }

        nyKeydownHandler = (e) => {
            if (e.key === 'Escape') {
                dismissCelebration();
            }
        };
        document.addEventListener('keydown', nyKeydownHandler);

        const canvas = overlay.querySelector('#orion-ny2027-canvas');
        const ctx = canvas ? canvas.getContext('2d') : null;
        const stage = overlay.querySelector('#orion-ny2027-stage');
        const shockwavesEl = overlay.querySelector('#orion-ny2027-shockwaves');
        const flashEl = overlay.querySelector('#orion-ny2027-flash');
        const hintEl = overlay.querySelector('#orion-ny2027-hint');

        const reducedMotion = Boolean(window.isChristmasReducedMotion && window.isChristmasReducedMotion());

        let width = window.innerWidth || 1024;
        let height = window.innerHeight || 768;
        let dpr = Math.min(window.devicePixelRatio || 1, 2);

        const resize = () => {
            dpr = Math.min(window.devicePixelRatio || 1, 2);
            width = Math.max(window.innerWidth || 0, document.documentElement?.clientWidth || 0, 320);
            height = Math.max(window.innerHeight || 0, document.documentElement?.clientHeight || 0, 320);
            if (canvas && ctx) {
                canvas.width = Math.round(width * dpr);
                canvas.height = Math.round(height * dpr);
                ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            }
        };
        resize();
        nyResizeHandler = resize;
        window.addEventListener('resize', nyResizeHandler);

        const vividPalette = ['#fde68a', '#fbbf24', '#67e8f9', '#38bdf8', '#fb7185', '#c4b5fd', '#fff7d6'];
        const willowPalette = ['#fff7d6', '#fde68a', '#fbbf24', '#f59e0b'];
        const confettiPalette = ['#fde68a', '#fbbf24', '#e2e8f0', '#67e8f9', '#fff7d6', '#f472b6'];

        const rockets = [];
        const sparks = [];
        const strobePops = [];
        const skyFlashes = [];
        const bokehOrbs = [];
        const confetti = [];

        const orbCount = reducedMotion ? 14 : 34;
        for (let i = 0; i < orbCount; i++) {
            bokehOrbs.push({
                x: Math.random() * width,
                y: Math.random() * height,
                vy: -(12 + Math.random() * 24),
                drift: (Math.random() - 0.5) * 14,
                phase: Math.random() * Math.PI * 2,
                r: 6 + Math.random() * 20,
                alpha: 0.08 + Math.random() * 0.18,
                color: Math.random() > 0.28 ? '253, 230, 138' : '103, 232, 249'
            });
        }

        const spawnConfettiSet = () => {
            confetti.length = 0;
            const count = reducedMotion ? 36 : 86;
            for (let i = 0; i < count; i++) {
                confetti.push({
                    x: Math.random() * width,
                    y: reducedMotion ? Math.random() * height : (-20 - Math.random() * height * 0.75),
                    vx: (Math.random() - 0.5) * 44,
                    vy: 58 + Math.random() * 82,
                    w: 6 + Math.random() * 6,
                    h: 3 + Math.random() * 4,
                    color: confettiPalette[Math.floor(Math.random() * confettiPalette.length)],
                    phase: Math.random() * Math.PI * 2,
                    spin: 3.2 + Math.random() * 5.2,
                    tiltPhase: Math.random() * Math.PI * 2,
                    alpha: 0.78 + Math.random() * 0.22
                });
            }
        };

        let shakeAmp = 0;
        let shakeUntil = 0;
        const triggerMicroShake = (amp = 4, durationMs = 380) => {
            if (reducedMotion) return;
            shakeAmp = Math.max(shakeAmp, amp);
            shakeUntil = Math.max(shakeUntil, performance.now() + durationMs);
        };

        const spawnShockwaveRing = (variant = 'gold') => {
            if (!shockwavesEl || reducedMotion) return;
            const ring = document.createElement('div');
            ring.className = `orion-ny2027-shockwave-ring orion-ny2027-shockwave-ring--${variant}`;
            shockwavesEl.appendChild(ring);
            trackTimer(setTimeout(() => {
                if (ring.parentNode) ring.remove();
            }, 1700));
        };

        const addSkyFlash = (x, y, color, intensity = 0.34, radiusScale = 0.28) => {
            skyFlashes.push({
                x,
                y,
                radius: Math.max(width, height) * radiusScale,
                color,
                maxAlpha: intensity,
                life: 0,
                maxLife: 0.55
            });
        };

        const burstTypes = ['willow', 'chrysanthemum', 'double_ring', 'strobe'];

        const explode = (x, y, baseColor, style = null, isFinale = false) => {
            const chosenStyle = style || burstTypes[Math.floor(Math.random() * burstTypes.length)];
            const flashColor = chosenStyle === 'willow' ? '#fde68a' : baseColor;
            addSkyFlash(x, y, flashColor, isFinale ? 0.42 : 0.32, isFinale ? 0.34 : 0.26);

            if (isFinale) {
                triggerMicroShake(2.6, 260);
            }

            if (chosenStyle === 'willow') {
                const count = reducedMotion ? 26 : 82;
                for (let i = 0; i < count; i++) {
                    const angle = Math.random() * Math.PI * 2;
                    const speed = 70 + Math.random() * 145;
                    const col = willowPalette[Math.floor(Math.random() * willowPalette.length)];
                    sparks.push({
                        x, y, px: x, py: y,
                        vx: Math.cos(angle) * speed,
                        vy: Math.sin(angle) * speed,
                        color: col,
                        life: 0,
                        maxLife: 1.9 + Math.random() * 0.7,
                        size: 1.8 + Math.random() * 1.4,
                        drag: 0.14,
                        gravity: 165,
                        strobe: false,
                        pts: [{ x, y }]
                    });
                }
            } else if (chosenStyle === 'double_ring') {
                const outerCount = reducedMotion ? 22 : 44;
                const innerCount = reducedMotion ? 16 : 30;
                const innerColor = (baseColor === '#67e8f9' || baseColor === '#38bdf8') ? '#fb7185' : '#67e8f9';
                for (let i = 0; i < outerCount; i++) {
                    const angle = (Math.PI * 2 * i) / outerCount + (Math.random() - 0.5) * 0.04;
                    const speed = 180 + Math.random() * 28;
                    sparks.push({
                        x, y, px: x, py: y,
                        vx: Math.cos(angle) * speed,
                        vy: Math.sin(angle) * speed,
                        color: '#fde68a',
                        life: 0,
                        maxLife: 1.15 + Math.random() * 0.32,
                        size: 2.1 + Math.random() * 1.1,
                        drag: 0.26,
                        gravity: 78,
                        strobe: false,
                        pts: [{ x, y }]
                    });
                }
                for (let i = 0; i < innerCount; i++) {
                    const angle = (Math.PI * 2 * i) / innerCount + (Math.random() - 0.5) * 0.05;
                    const speed = 104 + Math.random() * 20;
                    sparks.push({
                        x, y, px: x, py: y,
                        vx: Math.cos(angle) * speed,
                        vy: Math.sin(angle) * speed,
                        color: innerColor,
                        life: 0,
                        maxLife: 1.05 + Math.random() * 0.3,
                        size: 1.8 + Math.random() * 1.0,
                        drag: 0.28,
                        gravity: 72,
                        strobe: false,
                        pts: [{ x, y }]
                    });
                }
            } else if (chosenStyle === 'strobe') {
                const count = reducedMotion ? 22 : 66;
                for (let i = 0; i < count; i++) {
                    const angle = Math.random() * Math.PI * 2;
                    const speed = 60 + Math.random() * 175;
                    const col = Math.random() > 0.35 ? baseColor : vividPalette[Math.floor(Math.random() * vividPalette.length)];
                    sparks.push({
                        x, y, px: x, py: y,
                        vx: Math.cos(angle) * speed,
                        vy: Math.sin(angle) * speed,
                        color: col,
                        life: 0,
                        maxLife: 1.25 + Math.random() * 0.55,
                        size: 1.7 + Math.random() * 1.3,
                        drag: 0.22,
                        gravity: 105,
                        strobe: true,
                        nextPopAt: 0.44 + Math.random() * 0.22,
                        pts: [{ x, y }]
                    });
                }
            } else {
                // Chrysanthemum
                const count = reducedMotion ? 26 : 88;
                for (let i = 0; i < count; i++) {
                    const isCore = i < count * 0.28;
                    const angle = Math.random() * Math.PI * 2;
                    const speed = isCore ? (42 + Math.random() * 68) : (125 + Math.random() * 95);
                    const col = isCore
                        ? '#fff7d6'
                        : (Math.random() > 0.25 ? baseColor : vividPalette[Math.floor(Math.random() * vividPalette.length)]);
                    sparks.push({
                        x, y, px: x, py: y,
                        vx: Math.cos(angle) * speed,
                        vy: Math.sin(angle) * speed,
                        color: col,
                        life: 0,
                        maxLife: 1.15 + Math.random() * 0.5,
                        size: 1.8 + Math.random() * 1.4,
                        drag: 0.24,
                        gravity: 115,
                        strobe: false,
                        pts: [{ x, y }]
                    });
                }
            }
        };

        const launchRocket = (opts = {}) => {
            const targetXNorm = typeof opts.xNorm === 'number' ? opts.xNorm : (0.12 + Math.random() * 0.76);
            const targetYNorm = typeof opts.yNorm === 'number' ? opts.yNorm : (0.14 + Math.random() * 0.34);
            const startX = width * Math.min(0.92, Math.max(0.08, targetXNorm + (Math.random() - 0.5) * 0.08));
            const targetX = width * targetXNorm;
            const targetY = height * targetYNorm;
            const travelTime = 0.65 + Math.random() * 0.24;
            const gravity = 150;
            const vx = (targetX - startX) / travelTime;
            const vy = ((targetY - (height + 12)) - 0.5 * gravity * travelTime * travelTime) / travelTime;

            rockets.push({
                x: startX,
                y: height + 12,
                vx,
                vy,
                gravity,
                targetY,
                color: opts.color || vividPalette[Math.floor(Math.random() * vividPalette.length)],
                style: opts.style || null,
                isFinale: Boolean(opts.isFinale),
                trail: []
            });
        };

        const spawnInteractiveBurst = (clientX, clientY) => {
            if (reducedMotion) return;
            const x = Math.max(24, Math.min(width - 24, clientX));
            const y = Math.max(24, Math.min(height - 24, clientY));
            const col = vividPalette[Math.floor(Math.random() * vividPalette.length)];
            // Brief upward comet tracer leading right into the tap point
            for (let i = 0; i < 8; i++) {
                const t = i / 7;
                sparks.push({
                    x: x + (Math.random() - 0.5) * 4,
                    y: y + 48 * (1 - t),
                    px: x,
                    py: y + 54 * (1 - t),
                    vx: (Math.random() - 0.5) * 18,
                    vy: -70 - Math.random() * 40,
                    color: '#fff7d6',
                    life: 0,
                    maxLife: 0.24 + Math.random() * 0.14,
                    size: 1.6,
                    drag: 0.2,
                    gravity: 90,
                    strobe: false,
                    pts: [{ x, y: y + 48 * (1 - t) }]
                });
            }
            explode(x, y, col, null, false);
            triggerMicroShake(1.8, 160);
        };

        let showConfetti = false;
        let celebrationStartMs = 0;
        let nextLaunchAt = 0;
        let finaleFired = false;

        const beginCelebrationPhase = () => {
            nyActiveMode = 'celebration';
            celebrationStartMs = performance.now();
            nextLaunchAt = 1250;
            finaleFired = false;
            showConfetti = false;

            if (hintEl) {
                hintEl.textContent = 'Tap anywhere for fireworks · Press Esc to close';
            }
            if (stage) {
                stage.innerHTML = `
                    <div class="orion-ny2027-hero" id="orion-ny2027-hero">
                        <div class="orion-ny2027-kicker">HAPPY NEW YEAR</div>
                        <div class="orion-ny2027-year-row" aria-label="2027">
                            <span class="orion-ny2027-year-char">202</span><span class="orion-ny2027-digit-slot" id="orion-ny2027-digit-slot"><span class="orion-ny2027-digit-glow" aria-hidden="true"></span><span class="orion-ny2027-digit-6">6</span><span class="orion-ny2027-year-char orion-ny2027-digit-7">7</span></span>
                        </div>
                    </div>
                `;
            }

            const heroEl = stage ? stage.querySelector('#orion-ny2027-hero') : null;
            const digitSlot = stage ? stage.querySelector('#orion-ny2027-digit-slot') : null;

            const getDigitCenter = () => {
                if (digitSlot) {
                    const rect = digitSlot.getBoundingClientRect();
                    if (rect.width > 0 && rect.height > 0) {
                        return { x: rect.left + rect.width * 0.5, y: rect.top + rect.height * 0.5 };
                    }
                }
                return { x: width * 0.58, y: height * 0.5 };
            };

            const emitDigitSparks = (count, minSpeed, maxSpeed, includeCyan = false) => {
                const pt = getDigitCenter();
                for (let i = 0; i < count; i++) {
                    const angle = Math.random() * Math.PI * 2;
                    const speed = minSpeed + Math.random() * (maxSpeed - minSpeed);
                    const col = (includeCyan && Math.random() > 0.72)
                        ? '#67e8f9'
                        : (Math.random() > 0.25 ? willowPalette[Math.floor(Math.random() * willowPalette.length)] : '#fff7d6');
                    sparks.push({
                        x: pt.x + (Math.random() - 0.5) * 14,
                        y: pt.y + (Math.random() - 0.5) * 18,
                        px: pt.x,
                        py: pt.y,
                        vx: Math.cos(angle) * speed,
                        vy: Math.sin(angle) * speed - 35,
                        color: col,
                        life: 0,
                        maxLife: 0.45 + Math.random() * 0.5,
                        size: 1.6 + Math.random() * 1.8,
                        drag: 0.24,
                        gravity: 150,
                        strobe: Math.random() > 0.65,
                        nextPopAt: 0.22 + Math.random() * 0.16,
                        pts: [{ x: pt.x, y: pt.y }]
                    });
                }
                return pt;
            };

            if (reducedMotion) {
                if (heroEl) heroEl.classList.add('is-locked', 'is-phase2');
                spawnConfettiSet();
                showConfetti = true;
                explode(width * 0.28, height * 0.28, '#fde68a', 'chrysanthemum');
                explode(width * 0.72, height * 0.25, '#67e8f9', 'double_ring');
            } else {
                // Phase 1 (460ms): "2026" sits briefly, then "6" and year text begin escalating mechanical tremble
                trackTimer(setTimeout(() => {
                    if (!overlay.parentNode) return;
                    if (heroEl) heroEl.classList.add('is-trembling');
                }, 460));

                // Mid-tremble strain sparks (760ms)
                trackTimer(setTimeout(() => {
                    if (!overlay.parentNode) return;
                    emitDigitSparks(12, 35, 95, false);
                    triggerMicroShake(1.8, 220);
                }, 760));

                // Phase 2 (1020ms): Snappy non-linear roll-over — "6" whips upward, "7" overshoots into place
                trackTimer(setTimeout(() => {
                    if (!overlay.parentNode) return;
                    if (heroEl) {
                        heroEl.classList.remove('is-trembling');
                        heroEl.classList.add('is-rolling');
                    }
                    const pt = emitDigitSparks(28, 70, 210, false);
                    addSkyFlash(pt.x, pt.y, '#fde68a', 0.26, 0.22);
                }, 1020));

                // Phase 3 (1420ms): "7" locks into "2027" -> impact rattle, gold glow flash, spark burst, shockwaves & confetti
                trackTimer(setTimeout(() => {
                    if (!overlay.parentNode) return;
                    if (heroEl) heroEl.classList.add('is-locked');
                    spawnShockwaveRing('gold');
                    spawnShockwaveRing('cyan');
                    if (flashEl) {
                        flashEl.classList.remove('is-active');
                        void flashEl.offsetWidth;
                        flashEl.classList.add('is-active');
                    }
                    triggerMicroShake(5.5, 420);
                    spawnConfettiSet();
                    showConfetti = true;

                    const pt = emitDigitSparks(48, 95, 290, true);
                    addSkyFlash(pt.x, pt.y, '#fff7d6', 0.44, 0.32);
                    explode(pt.x, pt.y, '#fde68a', 'chrysanthemum', true);
                    launchRocket({ xNorm: 0.22, yNorm: 0.24, color: '#67e8f9', style: 'double_ring' });
                    launchRocket({ xNorm: 0.78, yNorm: 0.22, color: '#fde68a', style: 'willow' });
                    launchRocket({ xNorm: 0.5, yNorm: 0.18, color: '#fb7185', style: 'strobe' });
                }, 1420));

                // 1840ms: Transition to settled Phase 2 hero lockup + kicker reveal
                trackTimer(setTimeout(() => {
                    if (!overlay.parentNode) return;
                    if (heroEl) heroEl.classList.add('is-phase2');
                }, 1840));
            }

            if (nyAutoFadeTimer) clearTimeout(nyAutoFadeTimer);
            nyAutoFadeTimer = setTimeout(dismissCelebration, 13000);
        };

        nyPointerHandler = (e) => {
            if (e.target && e.target.closest && e.target.closest('#orion-ny2027-close-btn')) return;
            if (nyActiveMode === 'celebration') {
                spawnInteractiveBurst(e.clientX, e.clientY);
            }
        };
        overlay.addEventListener('pointerdown', nyPointerHandler);

        let lastMs = performance.now();
        const frame = (now) => {
            if (!document.getElementById('orion-ny2027-overlay') || document.hidden) {
                nyRafId = null;
                return;
            }
            const dt = Math.min(0.05, Math.max(0.001, (now - lastMs) / 1000));
            lastMs = now;

            // Decaying 4px micro screen-shake on overlay
            if (!reducedMotion && shakeUntil > now) {
                const remainRatio = Math.max(0, (shakeUntil - now) / 380);
                const curAmp = shakeAmp * remainRatio;
                const sx = (Math.random() * 2 - 1) * curAmp;
                const sy = (Math.random() * 2 - 1) * curAmp;
                overlay.style.transform = `translate3d(${sx.toFixed(2)}px, ${sy.toFixed(2)}px, 0)`;
            } else if (overlay.style.transform) {
                overlay.style.transform = '';
                shakeAmp = 0;
            }

            if (nyActiveMode === 'celebration' && !reducedMotion) {
                const elapsed = now - celebrationStartMs;

                // Regular multi-type comet launches
                if (elapsed >= nextLaunchAt && elapsed < 7750) {
                    launchRocket();
                    if (Math.random() > 0.48) launchRocket();
                    nextLaunchAt = elapsed + 540 + Math.random() * 480;
                }

                // Grand Finale (~8s - 10s): synchronized 5-rocket barrage
                if (!finaleFired && elapsed >= 8000) {
                    finaleFired = true;
                    const spots = [0.16, 0.33, 0.5, 0.67, 0.84];
                    const finaleStyles = ['willow', 'double_ring', 'chrysanthemum', 'strobe', 'willow'];
                    spots.forEach((xNorm, idx) => {
                        trackTimer(setTimeout(() => {
                            if (!overlay.parentNode || nyActiveMode !== 'celebration') return;
                            launchRocket({
                                xNorm,
                                yNorm: 0.16 + (idx % 2) * 0.09,
                                style: finaleStyles[idx],
                                isFinale: true
                            });
                        }, idx * 75));
                    });
                    // One trailing final willow pair around 9.4s
                    trackTimer(setTimeout(() => {
                        if (!overlay.parentNode || nyActiveMode !== 'celebration') return;
                        launchRocket({ xNorm: 0.36, yNorm: 0.2, style: 'willow', isFinale: true });
                        launchRocket({ xNorm: 0.64, yNorm: 0.2, style: 'double_ring', isFinale: true });
                    }, 1150));
                }
            }

            if (ctx) {
                const elapsed = nyActiveMode === 'celebration' ? (now - celebrationStartMs) : 0;
                const fadeOutFactor = (nyActiveMode === 'celebration' && elapsed > 11200)
                    ? Math.max(0, 1 - (elapsed - 11200) / 1700)
                    : 1;

                ctx.globalCompositeOperation = 'source-over';
                ctx.clearRect(0, 0, width, height);

                // Additive pass for sky illumination, bokeh stardust, rockets, and fireworks
                ctx.globalCompositeOperation = 'lighter';

                // 1. Dynamic sky illumination flashes
                let totalSkyEnergy = 0;
                for (let i = skyFlashes.length - 1; i >= 0; i--) {
                    const f = skyFlashes[i];
                    f.life += dt;
                    if (f.life >= f.maxLife) {
                        skyFlashes.splice(i, 1);
                        continue;
                    }
                    const prog = f.life / f.maxLife;
                    const a = f.maxAlpha * Math.pow(1 - prog, 1.8) * fadeOutFactor;
                    totalSkyEnergy += a;
                    const grad = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, f.radius);
                    grad.addColorStop(0, f.color);
                    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
                    ctx.globalAlpha = a;
                    ctx.fillStyle = grad;
                    ctx.beginPath();
                    ctx.arc(f.x, f.y, f.radius, 0, Math.PI * 2);
                    ctx.fill();
                }
                overlay.style.setProperty('--ny-sky-boost', Math.min(1, totalSkyEnergy * 2.1).toFixed(3));

                // 2. Rising champagne & cyan bokeh stardust
                for (let i = 0; i < bokehOrbs.length; i++) {
                    const b = bokehOrbs[i];
                    if (!reducedMotion) {
                        b.phase += dt * 1.4;
                        b.x += (b.drift + Math.sin(b.phase) * 9) * dt;
                        b.y += b.vy * dt;
                        if (b.y < -b.r * 2) {
                            b.y = height + b.r * 2;
                            b.x = Math.random() * width;
                        }
                        if (b.x < -b.r * 2) b.x = width + b.r * 2;
                        else if (b.x > width + b.r * 2) b.x = -b.r * 2;
                    }
                    const pulseAlpha = b.alpha * (0.75 + 0.25 * Math.sin(b.phase * 1.5)) * fadeOutFactor;
                    const grad = ctx.createRadialGradient(b.x, b.y, 0, b.x, b.y, b.r);
                    grad.addColorStop(0, `rgba(${b.color}, ${pulseAlpha.toFixed(3)})`);
                    grad.addColorStop(0.55, `rgba(${b.color}, ${(pulseAlpha * 0.35).toFixed(3)})`);
                    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
                    ctx.globalAlpha = 1;
                    ctx.fillStyle = grad;
                    ctx.beginPath();
                    ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
                    ctx.fill();
                }

                if (!reducedMotion) {
                    // 3. Comet launch rockets with flickering ember tails
                    for (let i = rockets.length - 1; i >= 0; i--) {
                        const r = rockets[i];
                        r.trail.push({ x: r.x, y: r.y });
                        if (r.trail.length > 10) r.trail.shift();
                        r.x += r.vx * dt;
                        r.y += r.vy * dt;
                        r.vy += r.gravity * dt;

                        // Flickering ember shed
                        if (Math.random() > 0.35) {
                            sparks.push({
                                x: r.x + (Math.random() - 0.5) * 3,
                                y: r.y + (Math.random() - 0.5) * 3,
                                px: r.x,
                                py: r.y,
                                vx: (Math.random() - 0.5) * 26,
                                vy: 28 + Math.random() * 45,
                                color: '#fde68a',
                                life: 0,
                                maxLife: 0.28 + Math.random() * 0.22,
                                size: 1.2,
                                drag: 0.3,
                                gravity: 90,
                                strobe: false,
                                pts: [{ x: r.x, y: r.y }]
                            });
                        }

                        for (let t = 0; t < r.trail.length; t++) {
                            const pt = r.trail[t];
                            const ratio = (t + 1) / r.trail.length;
                            ctx.fillStyle = r.color;
                            ctx.globalAlpha = ratio * 0.65;
                            ctx.beginPath();
                            ctx.arc(pt.x, pt.y, 1.2 + ratio * 1.4, 0, Math.PI * 2);
                            ctx.fill();
                        }

                        ctx.fillStyle = '#ffffff';
                        ctx.globalAlpha = 0.96;
                        ctx.beginPath();
                        ctx.arc(r.x, r.y, 2.5, 0, Math.PI * 2);
                        ctx.fill();

                        if (r.y <= r.targetY || r.vy >= -35) {
                            explode(r.x, r.y, r.color, r.style, r.isFinale);
                            rockets.splice(i, 1);
                        }
                    }

                    // 4. Firework burst sparks
                    for (let i = sparks.length - 1; i >= 0; i--) {
                        const s = sparks[i];
                        s.life += dt;
                        if (s.life >= s.maxLife) {
                            sparks.splice(i, 1);
                            continue;
                        }
                        s.px = s.x;
                        s.py = s.y;
                        const damp = Math.pow(s.drag, dt);
                        s.vx *= damp;
                        s.vy = s.vy * damp + s.gravity * dt;
                        s.x += s.vx * dt;
                        s.y += s.vy * dt;

                        s.pts.push({ x: s.x, y: s.y });
                        const maxPts = s.drag <= 0.16 ? 7 : 4;
                        if (s.pts.length > maxPts) s.pts.shift();

                        const prog = s.life / s.maxLife;
                        const alpha = Math.max(0, (1 - prog) * (s.drag <= 0.16 ? (0.78 + 0.22 * Math.sin(s.life * 28)) : 1));

                        if (s.strobe && prog > s.nextPopAt) {
                            s.nextPopAt = prog + 0.08 + Math.random() * 0.1;
                            strobePops.push({
                                x: s.x + (Math.random() - 0.5) * 6,
                                y: s.y + (Math.random() - 0.5) * 6,
                                color: Math.random() > 0.4 ? '#ffffff' : s.color,
                                life: 0,
                                maxLife: 0.14 + Math.random() * 0.1,
                                r: 2.2 + Math.random() * 2.4
                            });
                        }

                        ctx.strokeStyle = s.color;
                        ctx.lineWidth = s.size * (0.55 + 0.45 * (1 - prog));
                        ctx.lineCap = 'round';
                        ctx.lineJoin = 'round';
                        ctx.globalAlpha = alpha;
                        ctx.beginPath();
                        ctx.moveTo(s.pts[0].x, s.pts[0].y);
                        for (let p = 1; p < s.pts.length; p++) {
                            ctx.lineTo(s.pts[p].x, s.pts[p].y);
                        }
                        ctx.stroke();

                        // Bright ember tip
                        ctx.fillStyle = '#ffffff';
                        ctx.globalAlpha = alpha * 0.65;
                        ctx.beginPath();
                        ctx.arc(s.x, s.y, s.size * 0.55, 0, Math.PI * 2);
                        ctx.fill();
                    }

                    // 5. Crackling strobe micro-sparkle pops
                    for (let i = strobePops.length - 1; i >= 0; i--) {
                        const p = strobePops[i];
                        p.life += dt;
                        if (p.life >= p.maxLife) {
                            strobePops.splice(i, 1);
                            continue;
                        }
                        const a = 1 - p.life / p.maxLife;
                        ctx.fillStyle = p.color;
                        ctx.globalAlpha = a * 0.95;
                        ctx.beginPath();
                        ctx.arc(p.x, p.y, p.r * a, 0, Math.PI * 2);
                        ctx.fill();
                    }
                } else if (nyActiveMode === 'celebration') {
                    // Static sparks snapshot for reduced motion
                    for (let i = 0; i < sparks.length; i++) {
                        const s = sparks[i];
                        ctx.fillStyle = s.color;
                        ctx.globalAlpha = 0.78;
                        ctx.beginPath();
                        ctx.arc(s.x + s.vx * 0.28, s.y + s.vy * 0.28, s.size, 0, Math.PI * 2);
                        ctx.fill();
                    }
                }

                // 6. 3D Metallic Foil Confetti (source-over so foil tones stay crisp & rich)
                if (showConfetti) {
                    ctx.globalCompositeOperation = 'source-over';
                    const confettiFade = (nyActiveMode === 'celebration' && elapsed > 10800)
                        ? Math.max(0, 1 - (elapsed - 10800) / 1800)
                        : 1;
                    for (let i = 0; i < confetti.length; i++) {
                        const c = confetti[i];
                        if (!reducedMotion) {
                            c.phase += c.spin * dt;
                            c.tiltPhase += c.spin * 0.45 * dt;
                            c.x += (c.vx + Math.sin(c.phase) * 30) * dt;
                            c.y += c.vy * dt;
                            if (c.y > height + 18 && elapsed < 10200) {
                                c.y = -14;
                                c.x = Math.random() * width;
                            }
                            if (c.x < -18) c.x = width + 14;
                            else if (c.x > width + 18) c.x = -14;
                        }
                        const tumbleScale = reducedMotion ? 1 : Math.cos(c.phase);
                        const glint = Math.abs(tumbleScale) > 0.88;
                        ctx.save();
                        ctx.translate(c.x, c.y);
                        ctx.rotate(reducedMotion ? 0.3 : Math.sin(c.tiltPhase) * 0.85);
                        ctx.scale(Math.max(0.16, Math.abs(tumbleScale)), 1);
                        ctx.fillStyle = glint ? '#ffffff' : c.color;
                        ctx.globalAlpha = c.alpha * confettiFade * (glint ? 0.92 : 0.86);
                        ctx.fillRect(-c.w / 2, -c.h / 2, c.w, c.h);
                        ctx.restore();
                    }
                }
                ctx.globalAlpha = 1;
            }

            nyVisibilityHandler = () => {
            if (document.hidden) {
                if (nyRafId !== null) {
                    cancelAnimationFrame(nyRafId);
                    nyRafId = null;
                }
            } else if (document.getElementById('orion-ny2027-overlay') && nyRafId === null) {
                lastMs = performance.now();
                nyRafId = requestAnimationFrame(frame);
            }
        };
        document.addEventListener('visibilitychange', nyVisibilityHandler);
        if (!document.hidden) {
            nyRafId = requestAnimationFrame(frame);
        }
        };
        nyVisibilityHandler = () => {
            if (document.hidden) {
                if (nyRafId !== null) {
                    cancelAnimationFrame(nyRafId);
                    nyRafId = null;
                }
            } else if (document.getElementById('orion-ny2027-overlay') && nyRafId === null) {
                lastMs = performance.now();
                nyRafId = requestAnimationFrame(frame);
            }
        };
        document.addEventListener('visibilitychange', nyVisibilityHandler);
        if (!document.hidden) {
            nyRafId = requestAnimationFrame(frame);
        }

        return {
            overlay,
            stage,
            hintEl,
            reducedMotion,
            addSkyFlash,
            spawnShockwaveRing,
            beginCelebrationPhase,
            dismissCelebration
        };
    }

    window.triggerNewYear2027Celebration = function({ isBetaTest = false } = {}) {
        const shell = createNyOverlayShell();
        if (!shell) return;
        shell.beginCelebrationPhase({ isBetaTest });
    };

    function startFullScreenMidnightSimulation() {
        const shell = createNyOverlayShell();
        if (!shell) return;
        nyActiveMode = 'countdown';

        let secLeft = 5;
        if (shell.hintEl) {
            shell.hintEl.textContent = 'Simulated midnight rollover · Press Esc or × to cancel';
        }
        if (shell.stage) {
            shell.stage.innerHTML = `
                <div class="orion-ny2027-countdown-wrap">
                    <div class="orion-ny2027-countdown-label" id="orion-ny2027-countdown-clock">DEC 31 · 23:59:55</div>
                    <div class="orion-ny2027-countdown-num is-pulsing" id="orion-ny2027-countdown-num">5</div>
                </div>
            `;
        }

        const pulseSecond = (numVal) => {
            const numEl = document.getElementById('orion-ny2027-countdown-num');
            const clockEl = document.getElementById('orion-ny2027-countdown-clock');
            const secStr = String(60 - numVal).padStart(2, '0');
            if (clockEl) {
                clockEl.textContent = `DEC 31 · 23:59:${secStr}`;
            }
            if (numEl) {
                numEl.textContent = String(numVal);
                numEl.classList.remove('is-pulsing');
                void numEl.offsetWidth;
                numEl.classList.add('is-pulsing');
            }
            shell.spawnShockwaveRing('pulse');
            shell.addSkyFlash(
                (window.innerWidth || 1024) * 0.5,
                (window.innerHeight || 768) * 0.5,
                '#fde68a',
                0.22,
                0.24
            );
        };

        // Initial shockwave pulse on "5"
        shell.spawnShockwaveRing('pulse');
        shell.addSkyFlash(
            (window.innerWidth || 1024) * 0.5,
            (window.innerHeight || 768) * 0.5,
            '#fde68a',
            0.22,
            0.24
        );

        nySimInterval = setInterval(() => {
            if (!document.getElementById('orion-ny2027-overlay')) {
                clearInterval(nySimInterval);
                nySimInterval = null;
                return;
            }
            secLeft -= 1;
            if (secLeft >= 1) {
                pulseSecond(secLeft);
            } else {
                clearInterval(nySimInterval);
                nySimInterval = null;
                // Seamless explosion into 2026 -> 2027 shockwave & fireworks show (isBetaTest: true)
                shell.beginCelebrationPhase({ isBetaTest: true });
            }
        }, 1000);
    }

    window.stopNewYear2027Watcher = function() {
        if (nyBootTimer) {
            clearTimeout(nyBootTimer);
            nyBootTimer = null;
        }
        if (nyMidnightTimeout) {
            clearTimeout(nyMidnightTimeout);
            nyMidnightTimeout = null;
        }
        if (nyMidnightInterval) {
            clearInterval(nyMidnightInterval);
            nyMidnightInterval = null;
        }
        stopSimulatedRollover();
    };

    window.initNewYear2027Watcher = function() {
        window.stopNewYear2027Watcher();
        let alreadySeen = false;
        try {
            alreadySeen = Boolean(localStorage.getItem(NY2027_SEEN_KEY));
        } catch (_) {}
        if (alreadySeen) return;

        const now = new Date();
        const currentYear = now.getFullYear();

        if (currentYear === 2027) {
            nyBootTimer = setTimeout(() => {
                if (!auth.currentUser) return;
                try {
                    if (localStorage.getItem(NY2027_SEEN_KEY)) return;
                    localStorage.setItem(NY2027_SEEN_KEY, 'true');
                } catch (_) {}
                window.triggerNewYear2027Celebration({ isBetaTest: false });
            }, 800);
            return;
        }

        if (currentYear < 2027) {
            const target2027Ms = new Date(2027, 0, 1, 0, 0, 0, 0).getTime();
            const fireAtMidnight = () => {
                window.stopNewYear2027Watcher();
                if (!auth.currentUser) return;
                try {
                    if (localStorage.getItem(NY2027_SEEN_KEY)) return;
                    localStorage.setItem(NY2027_SEEN_KEY, 'true');
                } catch (_) {}
                window.triggerNewYear2027Celebration({ isBetaTest: false });
            };

            const scheduleCheck = () => {
                const diff = target2027Ms - Date.now();
                if (diff <= 0) {
                    fireAtMidnight();
                    return;
                }
                if (diff <= 60000) {
                    if (!nyMidnightInterval) {
                        nyMidnightInterval = setInterval(() => {
                            if (Date.now() >= target2027Ms) {
                                fireAtMidnight();
                            }
                        }, 250);
                    }
                    return;
                }
                // Clamp setTimeout to 24 days (~2^31-1 ms safe range) and re-arm closer to midnight
                const waitMs = Math.min(diff - 30000, 2000000000);
                nyMidnightTimeout = setTimeout(scheduleCheck, Math.max(1000, waitMs));
            };
            scheduleCheck();
        }
    };

    window.bindNewYear2027AdminButtons = function() {
        const previewBtn = document.getElementById('admin-preview-ny2027-btn');
        if (previewBtn) {
            previewBtn.onclick = () => {
                if (!window.isGlobalAdmin()) return;
                closeAnimatedModal(document.getElementById('admin-panel-modal'));
                window.triggerNewYear2027Celebration({ isBetaTest: true });
            };
        }

        const simBtn = document.getElementById('admin-sim-ny2027-btn');
        if (simBtn) {
            simBtn.onclick = () => {
                if (!window.isGlobalAdmin()) return;
                closeAnimatedModal(document.getElementById('admin-panel-modal'));
                startFullScreenMidnightSimulation();
            };
        }
    };
    window.bindNewYear2027AdminButtons();
})();

/* =====================================================================
 * Sender-Only Chat Keyword Animations: "Christmas" & "2027"
 * ===================================================================== */
(() => {
    let lastChristmasAt = 0;
    let last2027At = 0;
    const COOLDOWN_MS = 4000;
    const DURATION_MS = 3800;

    function playChristmasWordAnimation() {
        if (document.hidden || document.body?.classList?.contains('perf-mode')) return;
        const now = Date.now();
        if (now - lastChristmasAt < COOLDOWN_MS) return;
        lastChristmasAt = now;

        const wrap = document.createElement('div');
        wrap.className = 'orion-kw-fx-overlay orion-kw-christmas';
        wrap.setAttribute('aria-hidden', 'true');

        const canvas = document.createElement('canvas');
        canvas.className = 'orion-kw-fx-canvas';
        const banner = document.createElement('div');
        banner.className = 'orion-kw-christmas-banner';
        banner.textContent = '❄ Merry Christmas ❄';

        wrap.appendChild(canvas);
        wrap.appendChild(banner);
        document.body.appendChild(wrap);

        const ctx = canvas.getContext('2d');
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = window.innerWidth;
        const h = window.innerHeight;
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
        canvas.style.width = `${w}px`;
        canvas.style.height = `${h}px`;
        ctx.scale(dpr, dpr);

        const colors = ['#ffd166', '#ef476f', '#06d6a0', '#ffffff', '#ffe599'];
        const particles = Array.from({ length: 85 }, (_, i) => {
            const fromTop = i % 2 === 0;
            return {
                x: fromTop ? Math.random() * w : (Math.random() < 0.5 ? Math.random() * 80 : w - Math.random() * 80),
                y: fromTop ? -10 - Math.random() * 120 : Math.random() * h * 0.45,
                vx: (Math.random() - 0.5) * 2.1,
                vy: 1.4 + Math.random() * 2.4,
                size: 2.5 + Math.random() * 5.2,
                color: colors[Math.floor(Math.random() * colors.length)],
                alpha: 0.75 + Math.random() * 0.25,
                spin: Math.random() * Math.PI * 2,
                spinSpeed: (Math.random() - 0.5) * 0.08,
                kind: Math.random() < 0.42 ? 'star' : 'snow'
            };
        });

        const start = performance.now();
        function drawStar(cx, cy, r, rot) {
            ctx.save();
            ctx.translate(cx, cy);
            ctx.rotate(rot);
            ctx.beginPath();
            for (let i = 0; i < 4; i++) {
                const a = (i * Math.PI) / 2;
                ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
                ctx.lineTo(Math.cos(a + Math.PI / 4) * (r * 0.35), Math.sin(a + Math.PI / 4) * (r * 0.35));
            }
            ctx.closePath();
            ctx.fill();
            ctx.restore();
        }

        function tick(t) {
            const elapsed = t - start;
            const progress = Math.min(1, elapsed / DURATION_MS);
            ctx.clearRect(0, 0, w, h);

            const fade = progress > 0.72 ? Math.max(0, 1 - (progress - 0.72) / 0.28) : 1;
            for (const p of particles) {
                p.x += p.vx + Math.sin(elapsed * 0.002 + p.spin) * 0.45;
                p.y += p.vy;
                p.spin += p.spinSpeed;
                ctx.globalAlpha = p.alpha * fade;
                ctx.fillStyle = p.color;
                if (p.kind === 'star') {
                    drawStar(p.x, p.y, p.size * 1.45, p.spin);
                } else {
                    ctx.beginPath();
                    ctx.arc(p.x, p.y, p.size * 0.65, 0, Math.PI * 2);
                    ctx.fill();
                }
            }
            ctx.globalAlpha = 1;

            if (elapsed < DURATION_MS && !document.hidden && !document.body?.classList?.contains('perf-mode')) {
                requestAnimationFrame(tick);
            } else {
                wrap.remove();
            }
        }
        requestAnimationFrame(tick);
    }

    function play2027WordAnimation() {
        if (document.hidden || document.body?.classList?.contains('perf-mode')) return;
        const now = Date.now();
        if (now - last2027At < COOLDOWN_MS) return;
        last2027At = now;

        const wrap = document.createElement('div');
        wrap.className = 'orion-kw-fx-overlay orion-kw-2027';
        wrap.setAttribute('aria-hidden', 'true');

        const canvas = document.createElement('canvas');
        canvas.className = 'orion-kw-fx-canvas';
        const banner = document.createElement('div');
        banner.className = 'orion-kw-2027-banner';
        banner.textContent = '✦ 2027 ✦';

        wrap.appendChild(canvas);
        wrap.appendChild(banner);
        document.body.appendChild(wrap);

        const ctx = canvas.getContext('2d');
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = window.innerWidth;
        const h = window.innerHeight;
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
        canvas.style.width = `${w}px`;
        canvas.style.height = `${h}px`;
        ctx.scale(dpr, dpr);

        const palettes = ['#ffd166', '#38bdf8', '#f472b6', '#34d399', '#c084fc'];
        const shells = Array.from({ length: 6 }, (_, i) => ({
            delay: i * 280,
            x: w * (0.16 + 0.68 * (i / 5) + (Math.random() - 0.5) * 0.08),
            targetY: h * (0.2 + Math.random() * 0.34),
            y: h + 10,
            vy: -(9.5 + Math.random() * 3.5),
            color: palettes[i % palettes.length],
            exploded: false
        }));
        const sparks = [];
        const confetti = Array.from({ length: 36 }, () => ({
            x: Math.random() * w,
            y: -20 - Math.random() * 140,
            vx: (Math.random() - 0.5) * 2.6,
            vy: 2.2 + Math.random() * 2.5,
            w: 6 + Math.random() * 6,
            h: 3 + Math.random() * 3,
            rot: Math.random() * Math.PI * 2,
            vr: (Math.random() - 0.5) * 0.16,
            color: palettes[Math.floor(Math.random() * palettes.length)]
        }));

        const start = performance.now();
        function tick(t) {
            const elapsed = t - start;
            const progress = Math.min(1, elapsed / DURATION_MS);
            ctx.clearRect(0, 0, w, h);

            const globalFade = progress > 0.78 ? Math.max(0, 1 - (progress - 0.78) / 0.22) : 1;

            for (const sh of shells) {
                if (elapsed < sh.delay) continue;
                if (!sh.exploded) {
                    sh.y += sh.vy;
                    ctx.globalAlpha = globalFade;
                    ctx.strokeStyle = sh.color;
                    ctx.lineWidth = 2.5;
                    ctx.beginPath();
                    ctx.moveTo(sh.x, sh.y);
                    ctx.lineTo(sh.x, sh.y + 18);
                    ctx.stroke();

                    if (sh.y <= sh.targetY) {
                        sh.exploded = true;
                        const count = 34;
                        for (let k = 0; k < count; k++) {
                            const angle = (Math.PI * 2 * k) / count + (Math.random() - 0.5) * 0.12;
                            const speed = 2.4 + Math.random() * 4.4;
                            sparks.push({
                                x: sh.x,
                                y: sh.y,
                                vx: Math.cos(angle) * speed,
                                vy: Math.sin(angle) * speed,
                                life: 1,
                                decay: 0.015 + Math.random() * 0.012,
                                color: k % 3 === 0 ? '#ffffff' : sh.color,
                                r: 1.8 + Math.random() * 2.2
                            });
                        }
                    }
                }
            }

            for (let i = sparks.length - 1; i >= 0; i--) {
                const sp = sparks[i];
                sp.x += sp.vx;
                sp.y += sp.vy;
                sp.vy += 0.075;
                sp.vx *= 0.985;
                sp.life -= sp.decay;
                if (sp.life <= 0) {
                    sparks.splice(i, 1);
                    continue;
                }
                ctx.globalAlpha = Math.max(0, sp.life * globalFade);
                ctx.fillStyle = sp.color;
                ctx.beginPath();
                ctx.arc(sp.x, sp.y, sp.r, 0, Math.PI * 2);
                ctx.fill();
            }

            for (const c of confetti) {
                c.x += c.vx + Math.sin(elapsed * 0.004 + c.rot) * 0.6;
                c.y += c.vy;
                c.rot += c.vr;
                ctx.save();
                ctx.translate(c.x, c.y);
                ctx.rotate(c.rot);
                ctx.globalAlpha = 0.85 * globalFade;
                ctx.fillStyle = c.color;
                ctx.fillRect(-c.w / 2, -c.h / 2, c.w, c.h);
                ctx.restore();
            }
            ctx.globalAlpha = 1;

            if (elapsed < DURATION_MS && !document.hidden && !document.body?.classList?.contains('perf-mode')) {
                requestAnimationFrame(tick);
            } else {
                wrap.remove();
            }
        }
        requestAnimationFrame(tick);
    }

    Orion.playChristmasWordAnimation = playChristmasWordAnimation;
    Orion.play2027WordAnimation = play2027WordAnimation;
    window.Orion = Orion;
})();

/* =========================================================================
 * UPCOMING SEASONAL HOLIDAY THEMES REGISTRY & LIGHTWEIGHT CANVAS ENGINE
 * Exposed on window.Orion.themes (classic-safe globals; zero leaks on exit)
 * ========================================================================= */
(function initHolidayThemesAndEffects() {
    const PREV_THEME_STORAGE_KEY = 'orion_prev_non_holiday_theme';
    const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

    function getEasterSundayDate(year) {
        const y = Number(year) || new Date().getFullYear();
        const a = y % 19;
        const b = Math.floor(y / 100);
        const c = y % 100;
        const d = Math.floor(b / 4);
        const e = b % 4;
        const f = Math.floor((b + 8) / 25);
        const g = Math.floor((b - f + 1) / 3);
        const h = (19 * a + b - d - g + 15) % 30;
        const i = Math.floor(c / 4);
        const k = c % 4;
        const l = (32 + 2 * e + 2 * i - h - k) % 7;
        const m = Math.floor((a + 11 * h + 22 * l) / 451);
        const month = Math.floor((h + l - 7 * m + 114) / 31) - 1;
        const day = ((h + l - 7 * m + 114) % 31) + 1;
        return { year: y, month, day };
    }

    const HOLIDAY_THEMES = Object.freeze({
        valentine: {
            id: 'valentine',
            name: "Valentine's Day",
            icon: 'sparkles',
            statusColor: '#140911',
            accent: '#f43f5e',
            secondary: '#fb7185',
            swatch: 'linear-gradient(135deg,#140911,#1f0f1a,#f43f5e)',
            desc: 'Dark velvet plum surfaces, warm rose-crimson accents, and soft drifting petals.',
            maxParticles: 20,
            getDate: (y) => ({ year: y, month: 1, day: 14 }),
            dynamicYear: false
        },
        stpatricks: {
            id: 'stpatricks',
            name: "St. Patrick's Day",
            icon: 'leaf',
            statusColor: '#07140e',
            accent: '#10b981',
            secondary: '#eab308',
            swatch: 'linear-gradient(135deg,#07140e,#0e2118,#10b981)',
            desc: 'Deep forest charcoal surfaces with emerald and antique gold accents.',
            maxParticles: 20,
            getDate: (y) => ({ year: y, month: 2, day: 17 }),
            dynamicYear: false
        },
        easter: {
            id: 'easter',
            name: 'Easter',
            icon: 'sun',
            statusColor: '#11101b',
            accent: '#c4b5fd',
            secondary: '#6ee7b7',
            swatch: 'linear-gradient(135deg,#11101b,#c4b5fd,#6ee7b7)',
            desc: 'Twilight slate surfaces with soft lavender, mint, and buttercream accents.',
            maxParticles: 22,
            getDate: (y) => getEasterSundayDate(y),
            dynamicYear: true
        },
        halloween: {
            id: 'halloween',
            name: 'Halloween',
            icon: 'moon',
            statusColor: '#0d0a10',
            accent: '#f97316',
            secondary: '#a855f7',
            swatch: 'linear-gradient(135deg,#0d0a10,#18131e,#f97316)',
            desc: 'Obsidian charcoal surfaces with vivid pumpkin orange and twilight violet accents.',
            maxParticles: 22,
            getDate: (y) => ({ year: y, month: 9, day: 31 }),
            dynamicYear: false
        }
    });

    function isAdminBetaEnabled() {
        if (typeof window.isGlobalAdmin === 'function' && window.isGlobalAdmin()) return true;
        const u = window.currentUserData;
        return Boolean(u && (u.role === 'admin' || u.isAdmin === true || String(u.isAdmin).toLowerCase() === 'true'));
    }

    function isHolidayToday(themeId, refDate = new Date()) {
        const cfg = HOLIDAY_THEMES[themeId];
        if (!cfg) return false;
        const d = cfg.getDate(refDate.getFullYear());
        return refDate.getMonth() === d.month && refDate.getDate() === d.day;
    }

    function isHolidayThemeVisible(themeId, opts = {}) {
        if (!HOLIDAY_THEMES[themeId]) return false;
        const isAdminBeta = opts.isAdminBeta !== undefined ? Boolean(opts.isAdminBeta) : isAdminBetaEnabled();
        return isAdminBeta || isHolidayToday(themeId, opts.refDate || new Date());
    }

    function getVisibleHolidayThemes(opts = {}) {
        return Object.values(HOLIDAY_THEMES).filter((h) => isHolidayThemeVisible(h.id, opts));
    }

    function getNextHolidayDateLabel(themeId, refDate = new Date()) {
        const cfg = HOLIDAY_THEMES[themeId];
        if (!cfg) return '';
        let y = refDate.getFullYear();
        let d = cfg.getDate(y);
        if (cfg.dynamicYear) {
            const candidate = new Date(d.year, d.month, d.day, 23, 59, 59);
            if (candidate < refDate) {
                y += 1;
                d = cfg.getDate(y);
            }
            return `${MONTH_SHORT[d.month]} ${d.day}, ${d.year}`;
        }
        return `${MONTH_SHORT[d.month]} ${d.day}`;
    }

    function resolveEffectiveTheme(savedThemeId, { isPremium = false, isAdminBeta = false } = {}) {
        const raw = String(savedThemeId || 'default');
        if (raw === 'newyear') {
            let fallback = 'default';
            try {
                const prev = localStorage.getItem(PREV_THEME_STORAGE_KEY);
                if (prev && prev !== 'newyear' && !HOLIDAY_THEMES[prev] && (isPremium || prev === 'default' || (prev === 'christmas' && window.isChristmasSeason?.()))) {
                    fallback = prev;
                }
            } catch (_) {}
            return fallback;
        }
        if (HOLIDAY_THEMES[raw]) {
            if (isHolidayThemeVisible(raw, { isAdminBeta })) {
                return raw;
            }
            // Post-holiday auto-restore so non-admins never stay stuck on a hidden theme
            let fallback = 'default';
            try {
                const prev = localStorage.getItem(PREV_THEME_STORAGE_KEY);
                if (prev && !HOLIDAY_THEMES[prev] && (isPremium || prev === 'default' || (prev === 'christmas' && window.isChristmasSeason?.()))) {
                    fallback = prev;
                }
            } catch (_) {}
            return fallback;
        }
        if (raw === 'christmas' && window.isChristmasSeason?.()) return 'christmas';
        return (isPremium || raw === 'default') ? raw : 'default';
    }

    async function selectHolidayTheme(themeId) {
        if (!HOLIDAY_THEMES[themeId]) return;
        const activeMatch = document.body.className.match(/\btheme-(\S+)/);
        const curTheme = activeMatch ? activeMatch[1] : 'default';
        let nextTheme;

        if (curTheme === themeId) {
            let prev = 'default';
            try { prev = localStorage.getItem(PREV_THEME_STORAGE_KEY) || 'default'; } catch (_) {}
            if (HOLIDAY_THEMES[prev]) prev = 'default';
            nextTheme = prev;
        } else {
            if (!HOLIDAY_THEMES[curTheme]) {
                try { localStorage.setItem(PREV_THEME_STORAGE_KEY, curTheme); } catch (_) {}
            }
            nextTheme = themeId;
        }

        applyTheme(nextTheme);
        if (auth.currentUser) {
            try {
                await update(ref(db, `users/${auth.currentUser.uid}`), { theme: nextTheme });
            } catch (_) {}
        }
        if (typeof window.renderAdminHolidayThemesBeta === 'function') {
            window.renderAdminHolidayThemesBeta();
        }
        if (typeof showNotification === 'function') {
            const label = HOLIDAY_THEMES[nextTheme]?.name || 'Previous';
            showNotification(
                nextTheme === themeId ? `${HOLIDAY_THEMES[themeId].name} theme preview active!` : `Restored ${label} theme.`,
                'success'
            );
        }
    }

    // ---- Single Lightweight Scroll-Pausing Ambient Canvas Engine ----
    let hCanvas = null;
    let hCtx = null;
    let hRaf = null;
    let hThemeId = null;
    let hParticles = [];
    let hW = 0;
    let hH = 0;
    let hDpr = 1;
    let hLastTs = 0;
    let hResizeHandler = null;
    let hVisHandler = null;

    function isHolidayPaused() {
        return Boolean(
            document.hidden ||
            document.body?.classList?.contains('orion-perf-lite') ||
            (window.isChristmasReducedMotion && window.isChristmasReducedMotion()) ||
            (typeof window.Orion?._isAmbientEffectsPaused === 'function' && window.Orion._isAmbientEffectsPaused())
        );
    }

    function sizeHolidayCanvas() {
        if (!hCanvas || !hCtx) return;
        hDpr = Math.min(window.devicePixelRatio || 1, window.innerWidth <= 768 ? 1.5 : 2);
        hW = window.innerWidth || 360;
        hH = Math.max(window.innerHeight || 640, document.documentElement?.clientHeight || 640);
        hCanvas.width = Math.max(1, Math.round(hW * hDpr));
        hCanvas.height = Math.max(1, Math.round(hH * hDpr));
        hCtx.setTransform(hDpr, 0, 0, hDpr, 0, 0);
    }

    function spawnParticle(id, randomY = true) {
        const x = Math.random() * (hW || 400);
        const y = randomY ? Math.random() * (hH || 700) : (id === 'halloween' ? (hH || 700) + 12 : -14);
        if (id === 'valentine') {
            return { x, y, vx: (Math.random() - 0.5) * 16, vy: 12 + Math.random() * 16, r: 3.2 + Math.random() * 3.8, a: 0.16 + Math.random() * 0.28, rot: Math.random() * Math.PI * 2, spin: (Math.random() - 0.5) * 0.8, isHeart: Math.random() > 0.55 };
        }
        if (id === 'stpatricks') {
            return { x, y, vx: (Math.random() - 0.5) * 14, vy: 10 + Math.random() * 16, r: 2.5 + Math.random() * 3.5, a: 0.16 + Math.random() * 0.3, rot: Math.random() * Math.PI * 2, spin: (Math.random() - 0.5) * 0.7, isGold: Math.random() > 0.62 };
        }
        if (id === 'easter') {
            const colors = ['#c4b5fd', '#6ee7b7', '#fde68a'];
            return { x, y, vx: (Math.random() - 0.5) * 18, vy: 11 + Math.random() * 15, r: 3 + Math.random() * 3.6, a: 0.18 + Math.random() * 0.28, rot: Math.random() * Math.PI * 2, spin: (Math.random() - 0.5) * 0.9, color: colors[Math.floor(Math.random() * colors.length)] };
        }
        // halloween
        return { x, y, vx: (Math.random() - 0.5) * 16, vy: -(16 + Math.random() * 24), r: 1.8 + Math.random() * 2.8, a: 0.2 + Math.random() * 0.45, phase: Math.random() * Math.PI * 2, isViolet: Math.random() > 0.68 };
    }

    function drawHolidayParticle(p, id, tSec) {
        hCtx.save();
        if (id === 'valentine') {
            hCtx.translate(p.x, p.y);
            hCtx.rotate(p.rot);
            hCtx.globalAlpha = p.a;
            hCtx.fillStyle = p.isHeart ? '#fb7185' : '#f43f5e';
            if (p.isHeart) {
                const s = p.r * 0.7;
                hCtx.beginPath();
                hCtx.moveTo(0, s * 0.5);
                hCtx.bezierCurveTo(-s, -s * 0.4, -s * 1.4, s * 0.8, 0, s * 1.8);
                hCtx.bezierCurveTo(s * 1.4, s * 0.8, s, -s * 0.4, 0, s * 0.5);
                hCtx.fill();
            } else {
                hCtx.beginPath();
                hCtx.ellipse(0, 0, p.r, p.r * 0.55, 0, 0, Math.PI * 2);
                hCtx.fill();
            }
        } else if (id === 'stpatricks') {
            hCtx.translate(p.x, p.y);
            hCtx.rotate(p.rot);
            hCtx.globalAlpha = p.a;
            if (p.isGold) {
                hCtx.fillStyle = '#eab308';
                hCtx.beginPath();
                hCtx.arc(0, 0, Math.max(1.4, p.r * 0.48), 0, Math.PI * 2);
                hCtx.fill();
            } else {
                hCtx.fillStyle = '#10b981';
                const lr = p.r * 0.58;
                hCtx.beginPath();
                hCtx.arc(0, -lr * 0.75, lr * 0.72, 0, Math.PI * 2);
                hCtx.arc(-lr * 0.72, lr * 0.35, lr * 0.72, 0, Math.PI * 2);
                hCtx.arc(lr * 0.72, lr * 0.35, lr * 0.72, 0, Math.PI * 2);
                hCtx.fill();
            }
        } else if (id === 'easter') {
            hCtx.translate(p.x, p.y);
            hCtx.rotate(p.rot);
            hCtx.globalAlpha = p.a;
            hCtx.fillStyle = p.color;
            hCtx.beginPath();
            hCtx.ellipse(0, 0, p.r, p.r * 0.58, 0, 0, Math.PI * 2);
            hCtx.fill();
        } else {
            // halloween
            const pulse = 0.65 + 0.35 * Math.sin(tSec * 2.4 + p.phase);
            hCtx.globalAlpha = p.a * pulse;
            hCtx.fillStyle = p.isViolet ? '#a855f7' : '#f97316';
            hCtx.beginPath();
            hCtx.arc(p.x, p.y, p.isViolet ? p.r * 1.45 : p.r, 0, Math.PI * 2);
            hCtx.fill();
        }
        hCtx.restore();
    }

    function tickHoliday(ts) {
        if (!hThemeId || !hCanvas || !hCtx || isHolidayPaused()) {
            hRaf = null;
            hLastTs = 0;
            return;
        }
        if (!hLastTs) hLastTs = ts;
        const dt = Math.min(0.05, (ts - hLastTs) / 1000);
        hLastTs = ts;
        const tSec = ts / 1000;

        hCtx.clearRect(0, 0, hW, hH);
        for (let i = 0; i < hParticles.length; i++) {
            const p = hParticles[i];
            p.x += p.vx * dt + Math.sin(tSec * 0.9 + i) * 6 * dt;
            p.y += p.vy * dt;
            if (p.rot !== undefined) p.rot += p.spin * dt;
            const rising = hThemeId === 'halloween';
            if ((rising && p.y < -18) || (!rising && p.y > hH + 18) || p.x < -20 || p.x > hW + 20) {
                hParticles[i] = spawnParticle(hThemeId, false);
            }
            drawHolidayParticle(hParticles[i], hThemeId, tSec);
        }
        hRaf = requestAnimationFrame(tickHoliday);
    }

    function pauseHoliday() {
        if (hRaf !== null) {
            cancelAnimationFrame(hRaf);
            hRaf = null;
            hLastTs = 0;
        }
    }

    function resumeHoliday(externalPaused = false) {
        if (!hThemeId || !hCanvas || !hCtx || externalPaused || isHolidayPaused()) return;
        if (hRaf === null) {
            hLastTs = 0;
            hRaf = requestAnimationFrame(tickHoliday);
        }
    }

    function stopHolidayAmbient() {
        pauseHoliday();
        hThemeId = null;
        hParticles = [];
        if (hResizeHandler) {
            window.removeEventListener('resize', hResizeHandler);
            hResizeHandler = null;
        }
        if (hVisHandler) {
            document.removeEventListener('visibilitychange', hVisHandler);
            hVisHandler = null;
        }
        if (hCanvas) {
            try { hCtx?.clearRect(0, 0, hW, hH); } catch (_) {}
            hCanvas.remove();
            hCanvas = null;
            hCtx = null;
        }
        const stale = document.getElementById('orion-holiday-canvas');
        if (stale) stale.remove();
    }

    function syncAmbient(themeId) {
        const cfg = HOLIDAY_THEMES[themeId];
        if (!cfg || document.body?.classList?.contains('orion-perf-lite')) {
            stopHolidayAmbient();
            return;
        }
        if (hThemeId === themeId && hCanvas && hCanvas.isConnected) {
            resumeHoliday(false);
            return;
        }
        stopHolidayAmbient();
        hThemeId = themeId;

        const overlay = document.getElementById('theme-overlay') || document.body;
        hCanvas = document.createElement('canvas');
        hCanvas.id = 'orion-holiday-canvas';
        hCanvas.setAttribute('aria-hidden', 'true');
        overlay.appendChild(hCanvas);
        hCtx = hCanvas.getContext('2d');
        if (!hCtx) { stopHolidayAmbient(); return; }
        sizeHolidayCanvas();

        const isLowRam = Boolean(window.Orion?._isLowRamDevice);
        const count = isLowRam ? Math.max(8, Math.round(cfg.maxParticles * 0.5)) : cfg.maxParticles;
        hParticles = Array.from({ length: count }, () => spawnParticle(themeId, true));

        hResizeHandler = () => sizeHolidayCanvas();
        hVisHandler = () => { if (document.hidden) pauseHoliday(); else resumeHoliday(false); };
        window.addEventListener('resize', hResizeHandler, { passive: true });
        document.addEventListener('visibilitychange', hVisHandler);

        if (!isHolidayPaused()) {
            hLastTs = 0;
            hRaf = requestAnimationFrame(tickHoliday);
        }
    }

    function renderAdminHolidayThemesBeta() {
        const grid = document.getElementById('admin-holiday-themes-grid');
        if (!grid || !isAdminBetaEnabled()) return;
        const activeMatch = document.body.className.match(/\btheme-(\S+)/);
        const currentTheme = activeMatch ? activeMatch[1] : 'default';
        grid.innerHTML = Object.values(HOLIDAY_THEMES).map((h) => {
            const isActive = currentTheme === h.id;
            const dateLabel = getNextHolidayDateLabel(h.id);
            return `
                <button type="button" class="admin-holiday-card ${isActive ? 'active' : ''}" data-admin-holiday-id="${escapeHTML(h.id)}">
                    <div class="admin-holiday-card-top">
                        <span style="display:inline-flex;align-items:center;gap:8px;min-width:0;">
                            <span class="admin-holiday-swatch" style="background:${escapeHTML(h.swatch)};"></span>
                            <strong style="font-size:13px;">${escapeHTML(h.name)}</strong>
                        </span>
                        <span class="admin-holiday-badges">
                            <span class="admin-holiday-date-pill">${escapeHTML(dateLabel)}</span>
                            <span class="seasonal-beta-mini-pill">Beta</span>
                        </span>
                    </div>
                    <p class="admin-holiday-desc">${escapeHTML(h.desc)}</p>
                    <div class="admin-holiday-foot">
                        <span>${isActive ? 'Active · Click to revert' : 'Preview Theme'}</span>
                        <span class="orion-ui-icon">${window.getOrionSvg(h.icon, 14)}</span>
                    </div>
                </button>
            `;
        }).join('');
        grid.querySelectorAll('[data-admin-holiday-id]').forEach((btn) => {
            btn.onclick = () => selectHolidayTheme(btn.getAttribute('data-admin-holiday-id'));
        });
    }

    window.Orion = window.Orion || {};
    window.Orion._holidayCanvasController = { pause: pauseHoliday, resume: resumeHoliday, stop: stopHolidayAmbient };
    window.Orion.themes = {
        HOLIDAY_THEMES,
        getEasterSundayDate,
        isAdminBetaEnabled,
        isHolidayToday,
        isHolidayThemeVisible,
        getVisibleHolidayThemes,
        getNextHolidayDateLabel,
        resolveEffectiveTheme,
        selectHolidayTheme,
        syncAmbient,
        stopAmbient: stopHolidayAmbient
    };
    window.renderAdminHolidayThemesBeta = renderAdminHolidayThemesBeta;
})();
