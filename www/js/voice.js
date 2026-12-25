/* OrionWeb/js/voice.js — Phase 1: Beta-Gated Discord-Style WebRTC Voice Calls */

import {
    Orion,
    orionState,
    auth,
    db,
    allChatsStore,
    BETA_TESTS_GROUP_ID,
    isBetaChatOrGroup,
    CLOUDFLARE_FCM_WORKER_URL,
    fetchWorkerWithAuth,
    escapeHTML,
    getDisplayName,
    showNotification,
    ref,
    get,
    set,
    push,
    update,
    remove,
    onValue,
    onChildAdded,
    onDisconnect,
    runTransaction,
    serverTimestamp
} from './config.js';

const DEFAULT_ICE_SERVERS = [
    { urls: 'stun:stun.cloudflare.com:3478' },
    { urls: 'stun:stun.l.google.com:19302' }
];

const SPEAKING_RMS_THRESHOLD = 0.028;
const CALL_RING_TIMEOUT_MS = 30000;
const VOICE_SETTINGS_STORAGE_KEY = 'orion_voice_settings';
const GATE_HOLD_MS = 280;
const GATE_ATTACK_SEC = 0.015;
const GATE_RELEASE_SEC = 0.12;
const GATE_CLOSED_GAIN = 0.0001;
const GATE_MIN_DB = -75;
const GATE_MAX_DB = -20;
const VOICE_CHANNEL_EMPTY_DELETE_MS = 60000;

const DEFAULT_VOICE_SETTINGS = {
    noiseSuppression: true,
    echoCancellation: true,
    autoGainControl: true,
    noiseGateEnabled: true,
    soundEffects: true,
    gateThresholdDb: -55,
    deviceId: ''
};

function loadVoiceSettings() {
    let parsed = {};
    try {
        const raw = localStorage.getItem(VOICE_SETTINGS_STORAGE_KEY);
        if (raw) parsed = JSON.parse(raw) || {};
    } catch (_) {}
    const thresh = Number(parsed?.gateThresholdDb);
    return {
        noiseSuppression: parsed?.noiseSuppression !== undefined ? Boolean(parsed.noiseSuppression) : DEFAULT_VOICE_SETTINGS.noiseSuppression,
        echoCancellation: parsed?.echoCancellation !== undefined ? Boolean(parsed.echoCancellation) : DEFAULT_VOICE_SETTINGS.echoCancellation,
        autoGainControl: parsed?.autoGainControl !== undefined ? Boolean(parsed.autoGainControl) : DEFAULT_VOICE_SETTINGS.autoGainControl,
        noiseGateEnabled: parsed?.noiseGateEnabled !== undefined ? Boolean(parsed.noiseGateEnabled) : DEFAULT_VOICE_SETTINGS.noiseGateEnabled,
        soundEffects: parsed?.soundEffects !== undefined ? Boolean(parsed.soundEffects) : DEFAULT_VOICE_SETTINGS.soundEffects,
        gateThresholdDb: Number.isFinite(thresh)
            ? Math.min(GATE_MAX_DB, Math.max(GATE_MIN_DB, Math.round(thresh)))
            : DEFAULT_VOICE_SETTINGS.gateThresholdDb,
        deviceId: typeof parsed?.deviceId === 'string' ? parsed.deviceId : ''
    };
}

let voiceCueCtx = null;

function getVoiceCueAudioContext() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!voiceCueCtx || voiceCueCtx.state === 'closed') {
        voiceCueCtx = new AudioCtx();
    }
    if (voiceCueCtx.state === 'suspended') {
        voiceCueCtx.resume().catch(() => {});
    }
    return voiceCueCtx;
}

function playVoiceChime(kind) {
    if (!voiceState.settings?.soundEffects) return;
    try {
        const ctx = getVoiceCueAudioContext();
        if (!ctx) return;
        const now = ctx.currentTime;

        const playTone = ({ startFreq, endFreq, startOffset = 0, duration = 0.11, peakGain = 0.045, type = 'triangle' }) => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = type;
            osc.frequency.setValueAtTime(startFreq, now + startOffset);
            if (endFreq && endFreq !== startFreq) {
                osc.frequency.exponentialRampToValueAtTime(endFreq, now + startOffset + duration);
            }
            gain.gain.setValueAtTime(0.0001, now + startOffset);
            gain.gain.linearRampToValueAtTime(peakGain, now + startOffset + 0.012);
            gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start(now + startOffset);
            osc.stop(now + startOffset + duration + 0.015);
        };

        if (kind === 'join') {
            playTone({ startFreq: 523.25, endFreq: 554.37, startOffset: 0, duration: 0.095, peakGain: 0.04, type: 'sine' });
            playTone({ startFreq: 698.46, endFreq: 783.99, startOffset: 0.075, duration: 0.145, peakGain: 0.048, type: 'triangle' });
        } else if (kind === 'leave') {
            playTone({ startFreq: 659.25, endFreq: 622.25, startOffset: 0, duration: 0.09, peakGain: 0.038, type: 'triangle' });
            playTone({ startFreq: 493.88, endFreq: 440.0, startOffset: 0.07, duration: 0.14, peakGain: 0.036, type: 'sine' });
        } else if (kind === 'mute') {
            playTone({ startFreq: 390, endFreq: 270, startOffset: 0, duration: 0.07, peakGain: 0.038, type: 'sine' });
        } else if (kind === 'unmute') {
            playTone({ startFreq: 330, endFreq: 495, startOffset: 0, duration: 0.075, peakGain: 0.04, type: 'sine' });
        }
    } catch (_) {}
}

function saveVoiceSettings(nextSettings) {
    voiceState.settings = {
        ...voiceState.settings,
        ...nextSettings,
        gateThresholdDb: Math.min(
            GATE_MAX_DB,
            Math.max(GATE_MIN_DB, Math.round(Number(nextSettings?.gateThresholdDb ?? voiceState.settings.gateThresholdDb ?? DEFAULT_VOICE_SETTINGS.gateThresholdDb)))
        ),
        deviceId: nextSettings?.deviceId !== undefined
            ? String(nextSettings.deviceId || '')
            : String(voiceState.settings?.deviceId || '')
    };
    try {
        localStorage.setItem(VOICE_SETTINGS_STORAGE_KEY, JSON.stringify(voiceState.settings));
    } catch (_) {}
    return voiceState.settings;
}

const voiceState = {
    viewedChatId: null,
    viewedChatData: null,
    viewedRoomEligible: false,
    viewedRoomIsDm: false,
    viewedPartnerUid: null,
    viewedParticipants: {},
    viewedParticipantsUnsub: null,
    viewedEligibilityNonce: 0,
    stageCollapsed: false,

    activeRoomId: null,
    activeRoomName: '',
    activeRoomIsDm: false,
    activeRoomIsVc: false,
    activeGroupId: null,
    activeVcId: null,
    activePartnerUid: null,
    activeParticipants: {},
    activeParticipantsUnsub: null,
    activeSignalsUnsub: null,
    activeConnMonitorUnsub: null,
    outgoingCallPath: null,
    outgoingCallTimer: null,

    serverTimeOffset: 0,
    serverTimeOffsetStarted: false,
    groupVcWatchers: new Map(), // groupId -> { unsub, channelsMap, safeGid, chatData }
    vcRoomWatchers: new Map(), // roomId -> { groupId, vcId, unsub, participants }
    vcEmptyTimers: new Map(), // roomId -> timeoutId
    vcCountdownInterval: null,

    rawLocalStream: null,
    processedLocalStream: null,
    localStream: null,
    audioCtx: null,
    localAnalyser: null,
    localSource: null,
    highpassNode: null,
    gateGainNode: null,
    compressorNode: null,
    destinationNode: null,
    noiseGateTimer: null,
    gateOpen: false,
    gateHoldUntilMs: 0,
    lastMicLevelDb: -100,
    settings: loadVoiceSettings(),

    speakingTimer: null,
    localSpeaking: false,
    muted: false,
    deafened: false,
    wasMutedBeforeDeafen: false,
    joining: false,

    peers: new Map(), // peerUid -> { pc, polite, makingOffer, ignoreOffer, pendingIce, remoteStream, audioEl, sourceNode, gainNode, analyser, speaking, remoteAudioTrack }
    peerAudioPrefs: new Map(), // peerUid -> { volume: 0..200, muted: boolean }
    popoverTargetUid: null,

    incomingCallsUnsub: null,
    incomingCallsUid: null,
    activeIncomingCall: null,
    incomingTimeoutTimer: null,
    ringtoneInterval: null,
    ringAudioCtx: null,

    hiddenAudioHost: null
};

function isVoiceBetaAllowed() {
    return Boolean(getMyUid());
}

function getMyUid() {
    return auth?.currentUser?.uid || null;
}

function getMyVoiceProfile() {
    const profile = window.currentUserData || {};
    const username = getDisplayName(profile) || auth?.currentUser?.displayName || 'User';
    const avatar = profile.profilePic ? window.toDisplayableDriveImageUrl(profile.profilePic) : '';
    return { username, avatar };
}

function getPeerAudioPref(peerUid) {
    if (!peerUid) return { volume: 100, muted: false };
    if (voiceState.peerAudioPrefs.has(peerUid)) {
        return voiceState.peerAudioPrefs.get(peerUid);
    }
    let loaded = { volume: 100, muted: false };
    try {
        const raw = localStorage.getItem(`orion_voice_prefs_${peerUid}`);
        if (raw) {
            const parsed = JSON.parse(raw);
            const vol = Number(parsed?.volume);
            loaded = {
                volume: Number.isFinite(vol) ? Math.min(200, Math.max(0, Math.round(vol))) : 100,
                muted: Boolean(parsed?.muted)
            };
        }
    } catch (_) {}
    voiceState.peerAudioPrefs.set(peerUid, loaded);
    return loaded;
}

function savePeerAudioPref(peerUid, pref) {
    if (!peerUid) return;
    const clean = {
        volume: Math.min(200, Math.max(0, Math.round(Number(pref?.volume ?? 100)))),
        muted: Boolean(pref?.muted)
    };
    voiceState.peerAudioPrefs.set(peerUid, clean);
    try {
        localStorage.setItem(`orion_voice_prefs_${peerUid}`, JSON.stringify(clean));
    } catch (_) {}
}

function getHiddenAudioHost() {
    if (voiceState.hiddenAudioHost && document.body.contains(voiceState.hiddenAudioHost)) {
        return voiceState.hiddenAudioHost;
    }
    const host = document.createElement('div');
    host.id = 'orion-voice-audio-host';
    host.style.cssText = 'position:fixed;width:0;height:0;overflow:hidden;pointer-events:none;opacity:0;';
    document.body.appendChild(host);
    voiceState.hiddenAudioHost = host;
    return host;
}

function unlockVoiceAudioContext() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!voiceState.audioCtx || voiceState.audioCtx.state === 'closed') {
        voiceState.audioCtx = new Ctx();
    }
    if (voiceState.audioCtx.state === 'suspended') {
        try {
            voiceState.audioCtx.resume().catch(() => {});
        } catch (_) {}
    }
    return voiceState.audioCtx;
}

function ensureAudioContext() {
    return unlockVoiceAudioContext();
}

function computeAnalyserRms(analyser, byteBuf) {
    if (!analyser || !byteBuf) return 0;
    analyser.getByteTimeDomainData(byteBuf);
    let sumSq = 0;
    for (let i = 0; i < byteBuf.length; i++) {
        const norm = (byteBuf[i] - 128) / 128;
        sumSq += norm * norm;
    }
    return Math.sqrt(sumSq / byteBuf.length);
}

function computeAnalyserRmsFloatOrByte(analyser, floatBuf, byteBuf) {
    if (!analyser) return 0;
    if (floatBuf && typeof analyser.getFloatTimeDomainData === 'function') {
        try {
            analyser.getFloatTimeDomainData(floatBuf);
            let sumSq = 0;
            for (let i = 0; i < floatBuf.length; i++) {
                const s = floatBuf[i];
                sumSq += s * s;
            }
            return Math.sqrt(sumSq / floatBuf.length);
        } catch (_) {}
    }
    return computeAnalyserRms(analyser, byteBuf);
}

function buildMicAudioConstraints() {
    const s = voiceState.settings || DEFAULT_VOICE_SETTINGS;
    const constraints = {
        echoCancellation: { ideal: Boolean(s.echoCancellation) },
        noiseSuppression: { ideal: Boolean(s.noiseSuppression) },
        autoGainControl: { ideal: Boolean(s.autoGainControl) },
        channelCount: { ideal: 1 },
        sampleRate: { ideal: 48000 }
    };
    if (s.deviceId) {
        constraints.deviceId = { ideal: s.deviceId };
    }
    return constraints;
}

async function acquireLocalMicStream() {
    let stream = null;
    try {
        stream = await navigator.mediaDevices.getUserMedia({
            audio: buildMicAudioConstraints(),
            video: false
        });
        const firstTrack = stream.getAudioTracks()[0];
        if (!firstTrack || firstTrack.readyState === 'ended') {
            stream.getTracks().forEach((t) => { try { t.stop(); } catch (_) {} });
            stream = null;
        }
    } catch (primaryErr) {
        console.warn('[OrionVoice] Primary getUserMedia constraints failed, retrying { audio: true }:', primaryErr?.name, primaryErr?.message);
    }

    if (!stream) {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    }
    return stream;
}

async function applyLiveMicTrackConstraints() {
    const rawTracks = voiceState.rawLocalStream?.getAudioTracks?.() || [];
    if (rawTracks.length === 0) return;
    const s = voiceState.settings || DEFAULT_VOICE_SETTINGS;
    for (const track of rawTracks) {
        if (typeof track.applyConstraints === 'function') {
            try {
                await track.applyConstraints({
                    echoCancellation: Boolean(s.echoCancellation),
                    noiseSuppression: Boolean(s.noiseSuppression),
                    autoGainControl: Boolean(s.autoGainControl)
                });
            } catch (err) {
                console.warn('[OrionVoice] Live applyConstraints unsupported on device:', err?.message || err);
            }
        }
    }
}

async function syncOutboundVoiceTrack() {
    const useProcessed = Boolean(
        voiceState.settings?.noiseGateEnabled &&
        voiceState.audioCtx &&
        voiceState.audioCtx.state === 'running' &&
        voiceState.processedLocalStream?.getAudioTracks?.().length > 0
    );
    const targetStream = useProcessed ? voiceState.processedLocalStream : voiceState.rawLocalStream;
    const targetTrack = targetStream?.getAudioTracks?.()[0] || null;
    if (targetStream) {
        voiceState.localStream = targetStream;
    }

    const effectiveMicOff = Boolean(voiceState.muted || voiceState.deafened);
    [voiceState.rawLocalStream, voiceState.processedLocalStream]
        .filter(Boolean)
        .forEach((s) => s.getAudioTracks().forEach((t) => { t.enabled = !effectiveMicOff; }));

    if (!targetTrack) return;

    const replaceTasks = [];
    voiceState.peers.forEach((peer) => {
        if (!peer?.pc) return;
        const senders = typeof peer.pc.getSenders === 'function' ? peer.pc.getSenders() : [];
        const audioSender = senders.find((s) => s?.track?.kind === 'audio') || senders[0];
        if (audioSender && typeof audioSender.replaceTrack === 'function') {
            replaceTasks.push(audioSender.replaceTrack(targetTrack).catch((err) => {
                console.warn('[OrionVoice] replaceTrack failed:', err?.message || err);
            }));
        }
    });
    if (replaceTasks.length > 0) {
        await Promise.allSettled(replaceTasks);
    }
}

function updateLiveSensitivityMeterDom() {
    const pop = document.getElementById('voice-settings-popover');
    if (!pop || pop.style.display === 'none') return;
    const fillEl = pop.querySelector('#voice-mic-meter-fill');
    const markerEl = pop.querySelector('#voice-mic-threshold-marker');
    const dbReadoutEl = pop.querySelector('#voice-mic-level-db');
    if (!fillEl) return;

    const threshDb = Number(voiceState.settings?.gateThresholdDb ?? -45);
    const gateEnabled = Boolean(voiceState.settings?.noiseGateEnabled);
    const micOff = Boolean(voiceState.muted || voiceState.deafened);
    const db = micOff ? -100 : Number(voiceState.lastMicLevelDb ?? -100);

    const clampedDb = Math.min(GATE_MAX_DB, Math.max(GATE_MIN_DB, db));
    const pct = ((clampedDb - GATE_MIN_DB) / (GATE_MAX_DB - GATE_MIN_DB)) * 100;
    const threshPct = ((threshDb - GATE_MIN_DB) / (GATE_MAX_DB - GATE_MIN_DB)) * 100;

    fillEl.style.width = `${Math.max(0, Math.min(100, pct)).toFixed(1)}%`;
    if (markerEl) {
        markerEl.style.left = `${Math.max(0, Math.min(100, threshPct)).toFixed(1)}%`;
        markerEl.style.display = gateEnabled ? 'block' : 'none';
    }

    const isOpen = !micOff && (!gateEnabled || voiceState.gateOpen || db >= threshDb);
    fillEl.classList.toggle('is-open', isOpen);
    fillEl.classList.toggle('is-gated', !isOpen && !micOff);
    fillEl.classList.toggle('is-muted', micOff);

    if (dbReadoutEl) {
        dbReadoutEl.textContent = micOff ? 'Muted' : (db <= -95 ? '-∞ dB' : `${Math.round(db)} dB`);
    }
}

function rampGateGain(gainNode, ctx, targetValue, durationSec) {
    if (!gainNode || !ctx) return;
    const now = ctx.currentTime;
    try {
        gainNode.gain.cancelScheduledValues(now);
        const current = Math.max(GATE_CLOSED_GAIN, Math.min(1.0, Number(gainNode.gain.value || 0)));
        gainNode.gain.setValueAtTime(current, now);
        gainNode.gain.linearRampToValueAtTime(targetValue, now + Math.max(0.005, durationSec));
    } catch (_) {
        gainNode.gain.value = targetValue;
    }
}

function startNoiseGateLoop() {
    if (voiceState.noiseGateTimer) {
        clearInterval(voiceState.noiseGateTimer);
        voiceState.noiseGateTimer = null;
    }
    const analyser = voiceState.localAnalyser;
    if (!analyser) return;

    const fftSize = analyser.fftSize || 256;
    const floatBuf = new Float32Array(fftSize);
    const byteBuf = new Uint8Array(fftSize);

    voiceState.noiseGateTimer = setInterval(() => {
        if (!voiceState.localAnalyser || !voiceState.audioCtx) return;

        const rms = computeAnalyserRmsFloatOrByte(voiceState.localAnalyser, floatBuf, byteBuf);
        const db = rms > 0.00001 ? Math.max(-100, 20 * Math.log10(rms)) : -100;
        voiceState.lastMicLevelDb = db;

        const micMuted = Boolean(voiceState.muted || voiceState.deafened);
        const gateEnabled = Boolean(voiceState.settings?.noiseGateEnabled);
        const threshDb = Number(voiceState.settings?.gateThresholdDb ?? -45);
        const nowMs = performance.now();

        if (voiceState.gateGainNode) {
            if (micMuted) {
                if (voiceState.gateOpen) {
                    voiceState.gateOpen = false;
                    voiceState.gateHoldUntilMs = 0;
                    rampGateGain(voiceState.gateGainNode, voiceState.audioCtx, GATE_CLOSED_GAIN, GATE_ATTACK_SEC);
                }
            } else if (!gateEnabled) {
                if (!voiceState.gateOpen) {
                    voiceState.gateOpen = true;
                    rampGateGain(voiceState.gateGainNode, voiceState.audioCtx, 1.0, GATE_ATTACK_SEC);
                }
            } else if (db >= threshDb) {
                voiceState.gateHoldUntilMs = nowMs + GATE_HOLD_MS;
                if (!voiceState.gateOpen) {
                    voiceState.gateOpen = true;
                    rampGateGain(voiceState.gateGainNode, voiceState.audioCtx, 1.0, GATE_ATTACK_SEC);
                }
            } else if (voiceState.gateOpen && nowMs > voiceState.gateHoldUntilMs) {
                voiceState.gateOpen = false;
                rampGateGain(voiceState.gateGainNode, voiceState.audioCtx, GATE_CLOSED_GAIN, GATE_RELEASE_SEC);
            }
        }

        const nextSpeaking = !micMuted && (gateEnabled ? (voiceState.gateOpen && db >= threshDb - 3) : (rms > SPEAKING_RMS_THRESHOLD));
        if (nextSpeaking !== voiceState.localSpeaking) {
            voiceState.localSpeaking = nextSpeaking;
            updateSpeakingRingsInDom();
        }

        updateLiveSensitivityMeterDom();
    }, 30);
}

function stopNoiseGateLoop() {
    if (voiceState.noiseGateTimer) {
        clearInterval(voiceState.noiseGateTimer);
        voiceState.noiseGateTimer = null;
    }
    voiceState.gateOpen = false;
    voiceState.gateHoldUntilMs = 0;
    voiceState.lastMicLevelDb = -100;
}

function teardownLocalAudioProcessingPipeline(stopStreams = true) {
    stopNoiseGateLoop();
    const nodes = ['localSource', 'highpassNode', 'gateGainNode', 'compressorNode', 'destinationNode'];
    nodes.forEach((key) => {
        if (voiceState[key]) {
            try { voiceState[key].disconnect(); } catch (_) {}
            voiceState[key] = null;
        }
    });
    voiceState.localAnalyser = null;

    if (stopStreams) {
        const trackedStreams = new Set([
            voiceState.rawLocalStream,
            voiceState.processedLocalStream,
            voiceState.localStream
        ].filter(Boolean));
        trackedStreams.forEach((stream) => {
            try {
                stream.getTracks().forEach((track) => {
                    try { track.stop(); } catch (_) {}
                });
            } catch (_) {}
        });
        voiceState.rawLocalStream = null;
        voiceState.processedLocalStream = null;
        voiceState.localStream = null;
    } else {
        if (voiceState.processedLocalStream) {
            voiceState.processedLocalStream.getTracks().forEach((t) => { try { t.stop(); } catch (_) {} });
        }
        voiceState.processedLocalStream = null;
    }
}

async function setupLocalAudioProcessingPipeline(rawStream) {
    voiceState.rawLocalStream = rawStream;
    const rawTrack = rawStream.getAudioTracks()[0] || null;
    const ctx = ensureAudioContext();
    if (!ctx || typeof ctx.createMediaStreamDestination !== 'function') {
        voiceState.processedLocalStream = null;
        voiceState.localStream = rawStream;
        console.info('[OrionVoice] Mic pipeline ready (no WebAudio destination):', {
            label: rawTrack?.label || 'unknown',
            readyState: rawTrack?.readyState || 'unknown',
            muted: Boolean(rawTrack?.muted),
            audioCtxState: ctx?.state || 'unavailable'
        });
        return rawStream;
    }

    try {
        const src = ctx.createMediaStreamSource(rawStream);

        // 1. High-pass filter at 95 Hz to strip PC fan drone, AC hum, wind, and desk bumps
        const highpass = ctx.createBiquadFilter();
        highpass.type = 'highpass';
        highpass.frequency.value = 95;
        highpass.Q.value = 0.7;

        // 2. Real-time RMS dBFS detector connected strictly UPSTREAM of gateGain
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.45;

        // 3. Smooth GainNode noise gate
        const gateGain = ctx.createGain();
        const gateDisabled = !voiceState.settings?.noiseGateEnabled;
        gateGain.gain.value = gateDisabled ? 1.0 : GATE_CLOSED_GAIN;
        voiceState.gateOpen = gateDisabled;
        voiceState.gateHoldUntilMs = 0;

        // 4. Gentle vocal compressor to level speech without clipping
        const compressor = ctx.createDynamicsCompressor();
        compressor.threshold.value = -20;
        compressor.ratio.value = 3;
        compressor.attack.value = 0.005;
        compressor.release.value = 0.15;

        const dest = ctx.createMediaStreamDestination();

        src.connect(highpass);
        highpass.connect(analyser);
        analyser.connect(gateGain);
        gateGain.connect(compressor);
        compressor.connect(dest);

        voiceState.localSource = src;
        voiceState.highpassNode = highpass;
        voiceState.localAnalyser = analyser;
        voiceState.gateGainNode = gateGain;
        voiceState.compressorNode = compressor;
        voiceState.destinationNode = dest;
        voiceState.processedLocalStream = dest.stream;

        if (ctx.state === 'suspended') {
            try { await ctx.resume(); } catch (_) {}
        }

        // Send raw stream directly whenever noise gate is OFF or AudioContext failed to enter running state
        const useProcessed = Boolean(voiceState.settings?.noiseGateEnabled && ctx.state === 'running' && dest.stream);
        voiceState.localStream = useProcessed ? dest.stream : rawStream;

        startNoiseGateLoop();
        console.info('[OrionVoice] Mic pipeline ready:', {
            label: rawTrack?.label || 'unknown',
            readyState: rawTrack?.readyState || 'unknown',
            muted: Boolean(rawTrack?.muted),
            audioCtxState: ctx.state,
            mode: useProcessed ? 'processed-gate' : 'raw-direct'
        });
        return voiceState.localStream;
    } catch (err) {
        console.warn('[OrionVoice] Audio processing pipeline failed, falling back to raw stream:', err);
        voiceState.processedLocalStream = null;
        voiceState.localStream = rawStream;
        return rawStream;
    }
}

function applyPeerOutputGain(peerUid) {
    const peer = voiceState.peers.get(peerUid);
    if (!peer) return;
    const pref = getPeerAudioPref(peerUid);
    const effectiveGain = (voiceState.deafened || pref.muted) ? 0 : (pref.volume / 100);
    if (peer.gainNode && voiceState.audioCtx) {
        try {
            peer.gainNode.gain.setTargetAtTime(effectiveGain, voiceState.audioCtx.currentTime, 0.015);
        } catch (_) {
            peer.gainNode.gain.value = effectiveGain;
        }
    }
    if (peer.audioEl) {
        if (peer.usingWebAudioOutput) {
            peer.audioEl.muted = true;
            peer.audioEl.volume = 1;
        } else {
            peer.audioEl.muted = Boolean(voiceState.deafened || pref.muted || pref.volume === 0);
            peer.audioEl.volume = Math.min(1, effectiveGain);
        }
    }
}

function applyAllPeersOutputGain() {
    voiceState.peers.forEach((_, peerUid) => applyPeerOutputGain(peerUid));
}

function updateSpeakingRingsInDom() {
    const myUid = getMyUid();
    const resolveIsSpeaking = (uid, participantsMap) => {
        if (!uid) return false;
        if (uid === myUid) {
            return Boolean(voiceState.activeRoomId && !voiceState.muted && !voiceState.deafened && voiceState.localSpeaking);
        }
        const peer = voiceState.peers.get(uid);
        const pData = participantsMap?.[uid];
        const pref = getPeerAudioPref(uid);
        return Boolean(peer?.speaking && !pData?.muted && !pData?.deafened && !pref.muted && !voiceState.deafened);
    };

    const stageEl = document.getElementById('voice-stage-panel');
    if (stageEl) {
        const stageParticipants = (voiceState.activeRoomIsVc && voiceState.activeRoomId)
            ? voiceState.activeParticipants
            : voiceState.viewedParticipants;
        stageEl.querySelectorAll('.voice-participant-card[data-uid]').forEach((card) => {
            card.classList.toggle('is-speaking', resolveIsSpeaking(card.dataset.uid, stageParticipants));
        });
    }

    document.querySelectorAll('.vc-roster-item[data-uid]').forEach((row) => {
        const roomId = row.dataset.roomId;
        const pMap = roomId ? voiceState.vcRoomWatchers.get(roomId)?.participants : null;
        row.classList.toggle('is-speaking', resolveIsSpeaking(row.dataset.uid, pMap));
    });
}

function startSpeakingLoop() {
    if (voiceState.speakingTimer) return;
    const remoteBuf = new Uint8Array(128);
    voiceState.speakingTimer = setInterval(() => {
        let changed = false;

        voiceState.peers.forEach((peer) => {
            if (peer.analyser) {
                const rms = computeAnalyserRms(peer.analyser, remoteBuf);
                const next = rms > SPEAKING_RMS_THRESHOLD;
                if (next !== peer.speaking) {
                    peer.speaking = next;
                    changed = true;
                }
            } else if (peer.speaking) {
                peer.speaking = false;
                changed = true;
            }
        });

        if (changed) {
            updateSpeakingRingsInDom();
        }
    }, 85);
}

function stopSpeakingLoop() {
    if (voiceState.speakingTimer) {
        clearInterval(voiceState.speakingTimer);
        voiceState.speakingTimer = null;
    }
    voiceState.localSpeaking = false;
}

async function fetchVoiceIceServers() {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    try {
        const res = await fetchWorkerWithAuth(`${CLOUDFLARE_FCM_WORKER_URL}/api/voice-ice`, {
            method: 'GET',
            signal: controller.signal
        });
        if (!res.ok) return DEFAULT_ICE_SERVERS;
        const json = await res.json();
        if (Array.isArray(json?.iceServers) && json.iceServers.length > 0) {
            return json.iceServers;
        }
    } catch (_) {
        // Clean STUN fallback
    } finally {
        clearTimeout(timer);
    }
    return DEFAULT_ICE_SERVERS;
}

function resolveRoomDisplayName(chatId, chatData) {
    if (!chatId) return 'Voice Room';
    if (chatId === BETA_TESTS_GROUP_ID || chatData?.groupId === BETA_TESTS_GROUP_ID) {
        return chatData?.groupTitle || chatData?.title || 'Beta Tests';
    }
    const headerTitle = document.getElementById('chat-title-text')?.innerText?.trim();
    return headerTitle || chatData?.title || chatData?.name || 'Voice Call';
}

function getParticipantListForViewedRoom() {
    const raw = (voiceState.activeRoomId && voiceState.activeRoomId === voiceState.viewedChatId)
        ? (Object.keys(voiceState.activeParticipants || {}).length > 0 ? voiceState.activeParticipants : voiceState.viewedParticipants)
        : voiceState.viewedParticipants;
    return Object.values(raw || {})
        .filter((p) => p && p.uid)
        .sort((a, b) => Number(a.joinedAt || 0) - Number(b.joinedAt || 0));
}

function getStageRoomContext() {
    if (voiceState.viewedRoomIsDm && voiceState.viewedRoomEligible && voiceState.viewedChatId) {
        const isInThisRoom = Boolean(voiceState.activeRoomId && voiceState.activeRoomId === voiceState.viewedChatId);
        return {
            roomId: voiceState.viewedChatId,
            roomName: resolveRoomDisplayName(voiceState.viewedChatId, voiceState.viewedChatData),
            participants: getParticipantListForViewedRoom(),
            isInThisRoom,
            isDm: true
        };
    }
    const viewedGroupId = voiceState.viewedChatData?.groupId || voiceState.viewedChatId;
    if (
        voiceState.activeRoomIsVc &&
        voiceState.activeRoomId &&
        viewedGroupId &&
        voiceState.activeGroupId === viewedGroupId
    ) {
        const participants = Object.values(voiceState.activeParticipants || {})
            .filter((p) => p && p.uid)
            .sort((a, b) => Number(a.joinedAt || 0) - Number(b.joinedAt || 0));
        return {
            roomId: voiceState.activeRoomId,
            roomName: voiceState.activeRoomName || 'Voice Channel',
            participants,
            isInThisRoom: true,
            isDm: false
        };
    }
    return null;
}

function renderChatVoiceButton() {
    const btn = document.getElementById('chat-voice-btn');
    if (!btn) return;
    // Only show header voice call button in eligible 1-on-1 Beta DMs (group voice channels live in the left sidebar)
    if (!isVoiceBetaAllowed() || !voiceState.viewedRoomEligible || !voiceState.viewedRoomIsDm || !voiceState.viewedChatId) {
        btn.style.display = 'none';
        btn.classList.remove('is-active-room', 'has-participants');
        return;
    }

    const participants = getParticipantListForViewedRoom();
    const count = participants.length;
    const isInThisRoom = Boolean(voiceState.activeRoomId && voiceState.activeRoomId === voiceState.viewedChatId);

    btn.style.display = 'inline-flex';
    btn.classList.toggle('is-active-room', isInThisRoom);
    btn.classList.toggle('has-participants', count > 0);
    btn.title = isInThisRoom ? 'Voice Stage (Connected)' : (count > 0 ? `Join Call (${count} active)` : 'Start Voice Call');

    const labelEl = btn.querySelector('.voice-btn-label');
    const dotEl = btn.querySelector('.voice-btn-live-dot');
    const countEl = btn.querySelector('.voice-btn-count');

    if (labelEl) {
        labelEl.textContent = isInThisRoom ? 'In Call' : (count > 0 ? '' : 'Call');
        labelEl.style.display = (count > 0 && !isInThisRoom) ? 'none' : '';
    }
    if (dotEl) {
        dotEl.style.display = (count > 0 || isInThisRoom) ? 'inline-block' : 'none';
    }
    if (countEl) {
        countEl.textContent = count > 0 ? String(count) : '';
        countEl.style.display = count > 0 ? 'inline-block' : 'none';
    }
}

function renderVoiceStage() {
    const stage = document.getElementById('voice-stage-panel');
    if (!stage) return;

    const ctxInfo = isVoiceBetaAllowed() ? getStageRoomContext() : null;
    if (!ctxInfo) {
        stage.style.display = 'none';
        closeVoiceUserPopover();
        return;
    }

    const { participants, isInThisRoom, roomName } = ctxInfo;

    if (participants.length === 0 && !isInThisRoom) {
        stage.style.display = 'none';
        closeVoiceUserPopover();
        return;
    }

    stage.style.display = 'flex';
    stage.classList.toggle('is-collapsed', voiceState.stageCollapsed);

    const titleEl = stage.querySelector('.voice-stage-title');
    const countEl = stage.querySelector('.voice-stage-count');
    const actionBtn = stage.querySelector('#voice-stage-action-btn');
    const collapseBtn = stage.querySelector('#voice-stage-collapse-btn');
    const listEl = stage.querySelector('#voice-stage-participants');

    if (titleEl) titleEl.textContent = roomName;
    if (countEl) countEl.textContent = `${participants.length} connected`;

    const headerActions = stage.querySelector('.voice-stage-header-actions');
    if (headerActions) {
        let wtStageBtn = headerActions.querySelector('#voice-stage-wt-btn');
        if (!wtStageBtn) {
            wtStageBtn = document.createElement('button');
            wtStageBtn.type = 'button';
            wtStageBtn.id = 'voice-stage-wt-btn';
            wtStageBtn.className = 'voice-stage-wt-btn';
            if (actionBtn && actionBtn.parentElement === headerActions) {
                headerActions.insertBefore(wtStageBtn, actionBtn);
            } else {
                headerActions.prepend(wtStageBtn);
            }
        }
        if (isInThisRoom) {
            const wtSummary = window.OrionWatchTogether?.getActiveSummary?.();
            wtStageBtn.style.display = 'inline-flex';
            if (wtSummary && wtSummary.active) {
                wtStageBtn.classList.add('is-live');
                const shortTitle = wtSummary.title ? wtSummary.title.slice(0, 20) + (wtSummary.title.length > 20 ? '…' : '') : 'Live';
                wtStageBtn.textContent = `📺 Watching: ${shortTitle} · Open`;
                wtStageBtn.title = `Open Watch Together (${wtSummary.title || 'Live'})`;
            } else {
                wtStageBtn.classList.remove('is-live');
                wtStageBtn.textContent = '📺 Watch Together';
                wtStageBtn.title = 'Start Watch Together';
            }
            wtStageBtn.onclick = () => window.OrionWatchTogether?.open?.();
        } else {
            wtStageBtn.style.display = 'none';
        }
    }

    if (actionBtn) {
        actionBtn.textContent = voiceState.joining ? 'Connecting...' : (isInThisRoom ? 'Leave' : 'Join Voice');
        actionBtn.disabled = voiceState.joining;
        actionBtn.classList.toggle('is-leave', isInThisRoom);
        actionBtn.onclick = () => {
            if (isInThisRoom) {
                leaveVoiceRoom();
            } else {
                unlockVoiceAudioContext();
                joinVoiceRoom(voiceState.viewedChatId, voiceState.viewedChatData, {
                    isDm: voiceState.viewedRoomIsDm,
                    partnerUid: voiceState.viewedPartnerUid
                });
            }
        };
    }

    if (collapseBtn) {
        collapseBtn.setAttribute('aria-expanded', voiceState.stageCollapsed ? 'false' : 'true');
        collapseBtn.onclick = () => {
            voiceState.stageCollapsed = !voiceState.stageCollapsed;
            renderVoiceStage();
        };
    }

    if (listEl) {
        listEl.style.display = voiceState.stageCollapsed ? 'none' : 'flex';
        listEl.innerHTML = '';
        const myUid = getMyUid();
        participants.forEach((p) => {
            const isSelf = p.uid === myUid;
            const pref = isSelf ? { volume: 100, muted: false } : getPeerAudioPref(p.uid);
            const card = document.createElement('button');
            card.type = 'button';
            card.className = 'voice-participant-card';
            card.dataset.uid = p.uid;
            if (isSelf) card.classList.add('is-self');
            if (!isSelf && pref.muted) card.classList.add('is-local-muted');

            const avatarUrl = p.avatar ? window.toDisplayableDriveImageUrl(p.avatar) : '';
            const avatarInner = avatarUrl
                ? `<img src="${escapeHTML(avatarUrl)}" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)">`
                : `<span class="voice-avatar-fallback">${window.getOrionSvg('user', 18)}</span>`;

            let badgesHtml = '';
            if (p.deafened) {
                badgesHtml = `<span class="voice-micro-badge is-deafened" title="Deafened">${window.getOrionSvg('headphonesOff', 11)}</span>`;
            } else if (p.muted || (!isSelf && pref.muted)) {
                badgesHtml = `<span class="voice-micro-badge is-muted" title="${(!isSelf && pref.muted) ? 'Locally muted' : 'Muted'}">${window.getOrionSvg('micOff', 11)}</span>`;
            }

            const volHint = (!isSelf && pref.volume !== 100 && !pref.muted)
                ? `<span class="voice-vol-chip">${pref.volume}%</span>`
                : '';

            card.innerHTML = `
                <div class="voice-avatar-ring-wrap">
                    <div class="voice-avatar-circle">${avatarInner}</div>
                    ${badgesHtml}
                </div>
                <span class="voice-participant-name">${escapeHTML(p.username || 'User')}</span>
                ${volHint}
            `;

            if (!isSelf) {
                card.title = 'Click or right-click to adjust volume';
                const openPopover = (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    openVoiceUserPopover(p, card);
                };
                card.onclick = openPopover;
                card.oncontextmenu = openPopover;
            } else {
                card.title = 'You';
            }

            listEl.appendChild(card);
        });
        if (window.twemoji) twemoji.parse(listEl);
        updateSpeakingRingsInDom();
    }
}

async function populateMicDeviceSelector(popEl) {
    const selectEl = popEl?.querySelector('#voice-set-device');
    if (!selectEl || !navigator.mediaDevices?.enumerateDevices) return;
    try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const inputs = devices.filter((d) => d.kind === 'audioinput');
        const currentId = String(voiceState.settings?.deviceId || '');
        selectEl.innerHTML = '';

        const defOpt = document.createElement('option');
        defOpt.value = '';
        defOpt.textContent = 'Default Microphone';
        selectEl.appendChild(defOpt);

        inputs.forEach((dev, idx) => {
            const opt = document.createElement('option');
            opt.value = dev.deviceId || '';
            opt.textContent = dev.label || `Microphone ${idx + 1}`;
            selectEl.appendChild(opt);
        });

        selectEl.value = inputs.some((d) => d.deviceId === currentId) ? currentId : '';
    } catch (err) {
        console.warn('[OrionVoice] Could not enumerate audio devices:', err?.message || err);
    }
}

async function switchVoiceInputDevice(nextDeviceId) {
    saveVoiceSettings({ deviceId: nextDeviceId || '' });
    if (!voiceState.activeRoomId || !navigator.mediaDevices?.getUserMedia) return;

    try {
        const newRawStream = await acquireLocalMicStream();
        const oldRaw = voiceState.rawLocalStream;
        teardownLocalAudioProcessingPipeline(false);
        if (oldRaw) {
            oldRaw.getTracks().forEach((t) => { try { t.stop(); } catch (_) {} });
        }
        await setupLocalAudioProcessingPipeline(newRawStream);
        await syncOutboundVoiceTrack();
        const pop = document.getElementById('voice-settings-popover');
        if (pop) populateMicDeviceSelector(pop);
    } catch (err) {
        console.error('[OrionVoice] Failed switching microphone:', err);
        showNotification(`Could not switch mic (${err?.name || 'Error'}: ${err?.message || 'device error'})`, 'error');
    }
}

function closeVoiceSettingsPopover() {
    const pop = document.getElementById('voice-settings-popover');
    if (pop) {
        pop.classList.remove('is-open', 'orion-mobile-sheet');
        pop.style.display = 'none';
        pop.style.transform = '';
        pop.style.transition = '';
    }
    window.Orion?.hideMobileSheetBackdrop?.('voice-settings-popover');
    document.querySelectorAll('.voice-bar-settings-btn').forEach((b) => {
        b.classList.remove('active');
        b.setAttribute('aria-expanded', 'false');
    });
}

function openVoiceSettingsPopover(anchorEl) {
    let pop = document.getElementById('voice-settings-popover');
    if (pop && (pop.style.display === 'block' || pop.style.display === 'flex')) {
        closeVoiceSettingsPopover();
        return;
    }

    window.Orion?.closeAllMobileOverlays?.('voice-settings-popover');
    if (typeof window.Orion?.fn?.dismissKeyboard === 'function') {
        window.Orion.fn.dismissKeyboard();
    }

    if (!pop) {
        pop = document.createElement('div');
        pop.id = 'voice-settings-popover';
        pop.className = 'voice-settings-popover';
        pop.setAttribute('role', 'dialog');
        pop.setAttribute('aria-label', 'Voice Settings');
        pop.innerHTML = `
            <div class="voice-settings-header">
                <span>Voice Settings</span>
                <button type="button" class="voice-settings-close-btn" aria-label="Close Voice Settings">&times;</button>
            </div>
            <div class="voice-settings-device-block">
                <label class="voice-settings-device-label" for="voice-set-device">Microphone Input</label>
                <select id="voice-set-device" class="voice-settings-select">
                    <option value="">Default Microphone</option>
                </select>
            </div>
            <label class="voice-settings-toggle-row">
                <span>Noise Suppression</span>
                <input type="checkbox" id="voice-set-ns">
            </label>
            <label class="voice-settings-toggle-row">
                <span>Echo Cancellation</span>
                <input type="checkbox" id="voice-set-ec">
            </label>
            <label class="voice-settings-toggle-row">
                <span>Background Noise Gate</span>
                <input type="checkbox" id="voice-set-gate">
            </label>
            <label class="voice-settings-toggle-row">
                <span>Voice Sound Effects</span>
                <input type="checkbox" id="voice-set-sfx">
            </label>
            <div class="voice-settings-sensitivity-block">
                <div class="voice-settings-sens-head">
                    <span>Input Sensitivity</span>
                    <span class="voice-settings-sens-values">
                        <span id="voice-mic-level-db">-∞ dB</span>
                        <span class="voice-settings-thresh-badge" id="voice-gate-thresh-label">-55 dB</span>
                    </span>
                </div>
                <div class="voice-mic-meter-track">
                    <div class="voice-mic-meter-fill" id="voice-mic-meter-fill"></div>
                    <div class="voice-mic-threshold-marker" id="voice-mic-threshold-marker"></div>
                </div>
                <input type="range" id="voice-gate-threshold-slider" class="voice-settings-slider" min="${GATE_MIN_DB}" max="${GATE_MAX_DB}" step="1">
                <div class="voice-settings-slider-scale">
                    <span>More Sensitive (${GATE_MIN_DB} dB)</span>
                    <span>Strict (${GATE_MAX_DB} dB)</span>
                </div>
            </div>
        `;
        document.body.appendChild(pop);

        pop.querySelector('.voice-settings-close-btn')?.addEventListener('click', (e) => {
            e.stopPropagation();
            closeVoiceSettingsPopover();
        });

        pop.querySelector('#voice-set-device')?.addEventListener('change', (e) => {
            switchVoiceInputDevice(e.target.value);
        });

        pop.querySelector('#voice-set-ns')?.addEventListener('change', (e) => {
            saveVoiceSettings({ noiseSuppression: e.target.checked });
            applyLiveMicTrackConstraints();
        });

        pop.querySelector('#voice-set-ec')?.addEventListener('change', (e) => {
            saveVoiceSettings({ echoCancellation: e.target.checked });
            applyLiveMicTrackConstraints();
        });

        pop.querySelector('#voice-set-gate')?.addEventListener('change', async (e) => {
            const enabled = e.target.checked;
            saveVoiceSettings({ noiseGateEnabled: enabled });
            unlockVoiceAudioContext();
            if (voiceState.gateGainNode && voiceState.audioCtx && !(voiceState.muted || voiceState.deafened)) {
                if (!enabled) {
                    voiceState.gateOpen = true;
                    rampGateGain(voiceState.gateGainNode, voiceState.audioCtx, 1.0, GATE_ATTACK_SEC);
                }
            }
            await syncOutboundVoiceTrack();
            updateLiveSensitivityMeterDom();
        });

        pop.querySelector('#voice-gate-threshold-slider')?.addEventListener('input', (e) => {
            const val = Number(e.target.value);
            const updated = saveVoiceSettings({ gateThresholdDb: val });
            const lbl = pop.querySelector('#voice-gate-thresh-label');
            if (lbl) lbl.textContent = `${updated.gateThresholdDb} dB`;
            updateLiveSensitivityMeterDom();
        });

        pop.querySelector('#voice-set-sfx')?.addEventListener('change', (e) => {
            const enabled = Boolean(e.target.checked);
            saveVoiceSettings({ soundEffects: enabled });
            if (enabled) playVoiceChime('unmute');
        });
    }

    const s = voiceState.settings || DEFAULT_VOICE_SETTINGS;
    const nsEl = pop.querySelector('#voice-set-ns');
    const ecEl = pop.querySelector('#voice-set-ec');
    const gateEl = pop.querySelector('#voice-set-gate');
    const sfxEl = pop.querySelector('#voice-set-sfx');
    const sliderEl = pop.querySelector('#voice-gate-threshold-slider');
    const lblEl = pop.querySelector('#voice-gate-thresh-label');

    if (nsEl) nsEl.checked = Boolean(s.noiseSuppression);
    if (ecEl) ecEl.checked = Boolean(s.echoCancellation);
    if (gateEl) gateEl.checked = Boolean(s.noiseGateEnabled);
    if (sfxEl) sfxEl.checked = s.soundEffects !== false;
    if (sliderEl) sliderEl.value = String(s.gateThresholdDb);
    if (lblEl) lblEl.textContent = `${s.gateThresholdDb} dB`;

    const isMobile = window.innerWidth <= 768;
    if (isMobile) {
        pop.style.left = '';
        pop.style.top = '';
        pop.classList.add('orion-mobile-sheet');
        pop.classList.remove('is-open');
        window.Orion?.ensureSheetDragHandle?.(pop);
        window.Orion?.showMobileSheetBackdrop?.('voice-settings-popover', closeVoiceSettingsPopover);
        window.Orion?.attachMobileSheetSwipeDismiss?.(pop, closeVoiceSettingsPopover, pop);
        window.Orion?.pushMobileNavState?.('voice-settings-popover');
        pop.style.display = 'flex';
        populateMicDeviceSelector(pop);
        updateLiveSensitivityMeterDom();
        if (anchorEl) {
            anchorEl.classList.add('active');
            anchorEl.setAttribute('aria-expanded', 'true');
        }
        requestAnimationFrame(() => {
            if (pop.style.display !== 'none') pop.classList.add('is-open');
        });
        return;
    }

    pop.classList.remove('orion-mobile-sheet', 'is-open');
    pop.style.display = 'flex';
    populateMicDeviceSelector(pop);
    updateLiveSensitivityMeterDom();

    if (anchorEl) {
        anchorEl.classList.add('active');
        anchorEl.setAttribute('aria-expanded', 'true');
        const rect = anchorEl.getBoundingClientRect();
        const popW = pop.offsetWidth || 268;
        const popH = pop.offsetHeight || 235;
        let left = rect.right - popW;
        left = Math.max(10, Math.min(window.innerWidth - popW - 10, left));
        let top = rect.top - popH - 10;
        if (top < 10) {
            top = Math.min(window.innerHeight - popH - 10, rect.bottom + 10);
        }
        pop.style.left = `${Math.round(left)}px`;
        pop.style.top = `${Math.round(top)}px`;
    }
}

document.addEventListener('click', (e) => {
    const pop = document.getElementById('voice-settings-popover');
    if (!pop || pop.style.display === 'none') return;
    if (pop.contains(e.target) || e.target?.closest?.('.voice-bar-settings-btn')) return;
    closeVoiceSettingsPopover();
});

if (typeof window !== 'undefined') {
    window.closeVoiceSettingsPopover = closeVoiceSettingsPopover;
    window.closeVoiceUserPopover = closeVoiceUserPopover;
}

function renderVoiceConnectedBars() {
    const desktopBar = document.getElementById('voice-connected-bar');
    const mobileBar = document.getElementById('voice-connected-mobile-bar');
    const bars = [desktopBar, mobileBar].filter(Boolean);
    const connected = Boolean(isVoiceBetaAllowed() && voiceState.activeRoomId);

    document.body.classList.toggle('voice-connected-active', connected);

    bars.forEach((bar) => {
        if (!connected) {
            bar.style.display = 'none';
            return;
        }
        bar.style.display = '';
        const roomBtn = bar.querySelector('.voice-bar-room-btn');
        const roomLabel = bar.querySelector('.voice-bar-room-name');
        const controls = bar.querySelector('.voice-bar-controls');
        const muteBtn = bar.querySelector('.voice-bar-mute-btn');
        const deafenBtn = bar.querySelector('.voice-bar-deafen-btn');
        const leaveBtn = bar.querySelector('.voice-bar-leave-btn');

        let wtBarBtn = bar.querySelector('.voice-bar-wt-btn');
        if (!wtBarBtn && controls) {
            wtBarBtn = document.createElement('button');
            wtBarBtn.type = 'button';
            wtBarBtn.className = 'voice-bar-icon-btn voice-bar-wt-btn';
            wtBarBtn.setAttribute('aria-label', 'Watch Together');
            wtBarBtn.title = 'Watch Together';
            if (muteBtn && muteBtn.parentElement === controls) {
                controls.insertBefore(wtBarBtn, muteBtn);
            } else {
                controls.prepend(wtBarBtn);
            }
        }
        if (wtBarBtn) {
            const wtSummary = window.OrionWatchTogether?.getActiveSummary?.();
            wtBarBtn.classList.toggle('is-live', Boolean(wtSummary && wtSummary.active));
            wtBarBtn.textContent = '📺';
            wtBarBtn.title = (wtSummary && wtSummary.active)
                ? `Watching: ${wtSummary.title || 'Live'} · Click to open`
                : 'Watch Together';
            wtBarBtn.onclick = (e) => {
                e.stopPropagation();
                window.OrionWatchTogether?.open?.();
            };
        }

        let settingsBtn = bar.querySelector('.voice-bar-settings-btn');
        if (!settingsBtn && controls) {
            settingsBtn = document.createElement('button');
            settingsBtn.type = 'button';
            settingsBtn.className = 'voice-bar-icon-btn voice-bar-settings-btn';
            settingsBtn.setAttribute('aria-label', 'Voice settings');
            settingsBtn.setAttribute('aria-expanded', 'false');
            settingsBtn.title = 'Voice Settings';
            if (leaveBtn && leaveBtn.parentElement === controls) {
                controls.insertBefore(settingsBtn, leaveBtn);
            } else {
                controls.appendChild(settingsBtn);
            }
        }

        // Native Android Speakerphone / Earpiece Audio Output toggle (hidden on desktop web)
        let routeBtn = bar.querySelector('.voice-bar-route-btn');
        const na = window.Orion?.native?.nativeAudio;
        if (na?.isAvailable?.() && controls) {
            if (!routeBtn) {
                routeBtn = document.createElement('button');
                routeBtn.type = 'button';
                routeBtn.className = 'voice-bar-icon-btn voice-bar-route-btn';
                routeBtn.setAttribute('aria-label', 'Audio Output');
                if (settingsBtn && settingsBtn.parentElement === controls) {
                    controls.insertBefore(routeBtn, settingsBtn);
                } else if (leaveBtn && leaveBtn.parentElement === controls) {
                    controls.insertBefore(routeBtn, leaveBtn);
                } else {
                    controls.appendChild(routeBtn);
                }
            }
            const curRoute = voiceState.externalAudioActive ? 'external' : (voiceState.audioRoute || 'speaker');
            routeBtn.style.display = '';
            routeBtn.classList.toggle('is-earpiece', curRoute === 'earpiece');
            routeBtn.classList.toggle('is-bluetooth', curRoute === 'external');
            const label = curRoute === 'external'
                ? 'Bluetooth / Headset'
                : (curRoute === 'earpiece' ? 'Earpiece' : 'Speaker');
            routeBtn.title = label;
            routeBtn.setAttribute('aria-label', label);
            routeBtn.innerHTML = curRoute === 'external'
                ? window.getOrionSvg('headphones', 15)
                : (curRoute === 'earpiece'
                    ? window.getOrionSvg('phoneCall', 15)
                    : window.getOrionSvg('volume2', 15));
            routeBtn.onclick = (e) => {
                e.stopPropagation();
                toggleVoiceAudioRoute();
            };
        } else if (routeBtn) {
            routeBtn.style.display = 'none';
        }

        if (roomLabel) roomLabel.textContent = voiceState.activeRoomName || 'Voice Room';
        if (roomBtn) {
            roomBtn.onclick = () => {
                if (!voiceState.activeRoomId || typeof window.openChat !== 'function') return;
                if (voiceState.activeRoomIsVc && voiceState.activeGroupId) {
                    const currentGroupMatch = voiceState.viewedChatId && (voiceState.viewedChatData?.groupId === voiceState.activeGroupId || voiceState.viewedChatId === voiceState.activeGroupId);
                    if (currentGroupMatch) return;
                    let targetChat = allChatsStore.get(voiceState.activeGroupId) ? voiceState.activeGroupId : null;
                    if (!targetChat) {
                        for (const [cid, cVal] of allChatsStore.entries()) {
                            if (cVal?.groupId === voiceState.activeGroupId) {
                                targetChat = cid;
                                break;
                            }
                        }
                    }
                    if (targetChat) {
                        window.openChat(targetChat, voiceState.activeRoomName || 'Group');
                    }
                } else {
                    window.openChat(voiceState.activeRoomId, voiceState.activeRoomName || 'Voice Call');
                }
            };
        }
        if (muteBtn) {
            muteBtn.classList.toggle('is-off', voiceState.muted || voiceState.deafened);
            muteBtn.title = voiceState.muted ? 'Unmute Microphone' : 'Mute Microphone';
            muteBtn.innerHTML = window.getOrionSvg(voiceState.muted || voiceState.deafened ? 'micOff' : 'mic', 15);
            muteBtn.onclick = () => toggleVoiceMute();
        }
        if (deafenBtn) {
            deafenBtn.classList.toggle('is-off', voiceState.deafened);
            deafenBtn.title = voiceState.deafened ? 'Undeafen Audio' : 'Deafen Audio';
            deafenBtn.innerHTML = window.getOrionSvg(voiceState.deafened ? 'headphonesOff' : 'headphones', 15);
            deafenBtn.onclick = () => toggleVoiceDeafen();
        }
        if (settingsBtn) {
            settingsBtn.innerHTML = window.getOrionSvg('gear', 15);
            settingsBtn.title = 'Voice Settings';
            settingsBtn.onclick = (e) => {
                e.stopPropagation();
                openVoiceSettingsPopover(settingsBtn);
            };
        }
        if (leaveBtn) {
            leaveBtn.innerHTML = window.getOrionSvg('phoneOff', 15);
            leaveBtn.title = 'Disconnect';
            leaveBtn.onclick = () => leaveVoiceRoom();
        }
    });
}

function closeVoiceUserPopover() {
    const pop = document.getElementById('voice-user-popover');
    if (pop) {
        pop.classList.remove('is-open', 'orion-mobile-sheet');
        pop.style.display = 'none';
        pop.style.transform = '';
        pop.style.transition = '';
    }
    voiceState.popoverTargetUid = null;
}

function openVoiceUserPopover(participant, anchorEl) {
    const pop = document.getElementById('voice-user-popover');
    if (!pop || !participant?.uid || !anchorEl) return;
    if (voiceState.popoverTargetUid === participant.uid && pop.style.display === 'block') {
        closeVoiceUserPopover();
        return;
    }
    window.Orion?.closeAllMobileOverlays?.('voice-user-popover');
    voiceState.popoverTargetUid = participant.uid;
    const pref = getPeerAudioPref(participant.uid);

    const nameEl = pop.querySelector('#voice-popover-username');
    const sliderEl = pop.querySelector('#voice-popover-volume-slider');
    const valueEl = pop.querySelector('#voice-popover-volume-value');
    const muteBtn = pop.querySelector('#voice-popover-mute-btn');

    if (nameEl) nameEl.textContent = participant.username || 'User';
    if (sliderEl) sliderEl.value = String(pref.volume);
    if (valueEl) valueEl.textContent = `${pref.volume}%`;
    if (muteBtn) {
        muteBtn.textContent = pref.muted ? 'Unmute User' : 'Mute User';
        muteBtn.classList.toggle('is-muted', pref.muted);
    }

    pop.style.display = 'block';
    const rect = anchorEl.getBoundingClientRect();
    const popW = pop.offsetWidth || 220;
    const popH = pop.offsetHeight || 130;
    let left = rect.left + (rect.width / 2) - (popW / 2);
    left = Math.max(12, Math.min(window.innerWidth - popW - 12, left));
    let top = rect.bottom + 8;
    if (top + popH > window.innerHeight - 12) {
        top = Math.max(12, rect.top - popH - 8);
    }
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;

    if (sliderEl) {
        sliderEl.oninput = () => {
            const vol = Number(sliderEl.value);
            const cur = getPeerAudioPref(participant.uid);
            savePeerAudioPref(participant.uid, { ...cur, volume: vol });
            if (valueEl) valueEl.textContent = `${vol}%`;
            applyPeerOutputGain(participant.uid);
            renderVoiceStage();
        };
    }

    if (muteBtn) {
        muteBtn.onclick = () => {
            const cur = getPeerAudioPref(participant.uid);
            const nextMuted = !cur.muted;
            savePeerAudioPref(participant.uid, { ...cur, muted: nextMuted });
            muteBtn.textContent = nextMuted ? 'Unmute User' : 'Mute User';
            muteBtn.classList.toggle('is-muted', nextMuted);
            applyPeerOutputGain(participant.uid);
            renderVoiceStage();
        };
    }
}

document.addEventListener('click', (e) => {
    const pop = document.getElementById('voice-user-popover');
    if (!pop || pop.style.display === 'none') return;
    if (pop.contains(e.target) || e.target?.closest?.('.voice-participant-card')) return;
    closeVoiceUserPopover();
});

async function sendVoiceSignal(roomId, targetUid, payload) {
    const myUid = getMyUid();
    if (!myUid || !roomId || !targetUid) return;
    try {
        const sigRef = push(ref(db, `voiceRooms/${roomId}/signals/${targetUid}`));
        await set(sigRef, {
            ...payload,
            from: myUid,
            ts: serverTimestamp()
        });
    } catch (err) {
        console.warn('[Voice] Failed sending signal:', err?.message || err);
    }
}

function destroyPeerConnection(peerUid) {
    const peer = voiceState.peers.get(peerUid);
    if (!peer) return;
    voiceState.peers.delete(peerUid);
    try {
        if (peer.sourceNode) peer.sourceNode.disconnect();
    } catch (_) {}
    try {
        if (peer.gainNode) peer.gainNode.disconnect();
    } catch (_) {}
    try {
        if (peer.analyser) peer.analyser.disconnect();
    } catch (_) {}
    try {
        if (peer.audioEl) {
            peer.audioEl.pause();
            peer.audioEl.srcObject = null;
            peer.audioEl.remove();
        }
    } catch (_) {}
    try {
        if (peer.pc) {
            peer.pc.onicecandidate = null;
            peer.pc.ontrack = null;
            peer.pc.onconnectionstatechange = null;
            peer.pc.onnegotiationneeded = null;
            peer.pc.close();
        }
    } catch (_) {}
}

function attachRemoteTrackToPeer(peerUid, peer, stream) {
    if (!peer || !stream) return;
    if (peer.remoteStream === stream && peer.audioEl) return;
    peer.remoteStream = stream;

    if (!peer.audioEl) {
        const audioEl = document.createElement('audio');
        audioEl.autoplay = true;
        audioEl.playsInline = true;
        audioEl.dataset.peerUid = peerUid;
        getHiddenAudioHost().appendChild(audioEl);
        peer.audioEl = audioEl;
    }
    peer.audioEl.srcObject = stream;

    const ctx = ensureAudioContext();
    if (ctx && stream.getAudioTracks().length > 0) {
        try {
            if (peer.sourceNode) peer.sourceNode.disconnect();
            if (peer.gainNode) peer.gainNode.disconnect();
            if (peer.analyser) peer.analyser.disconnect();

            const src = ctx.createMediaStreamSource(stream);
            const gain = ctx.createGain();
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 256;
            analyser.smoothingTimeConstant = 0.55;

            src.connect(gain);
            gain.connect(ctx.destination);
            src.connect(analyser);

            peer.sourceNode = src;
            peer.gainNode = gain;
            peer.analyser = analyser;
            peer.usingWebAudioOutput = true;
            // Mute raw <audio> so Chromium still decodes WebRTC stream without double playback
            peer.audioEl.muted = true;
        } catch (err) {
            console.warn('[Voice] Web Audio routing failed for peer, using HTMLAudio fallback:', err);
            peer.usingWebAudioOutput = false;
        }
    } else {
        peer.usingWebAudioOutput = false;
    }

    applyPeerOutputGain(peerUid);
    peer.audioEl.play().catch(() => {});
}

function getOrCreatePeerConnection(peerUid, roomId, iceServers) {
    const existing = voiceState.peers.get(peerUid);
    if (existing) return existing;

    const myUid = getMyUid();
    // Deterministic polite/impolite handshake: higher UID is impolite initiator
    const polite = String(myUid) < String(peerUid);
    const pc = new RTCPeerConnection({ iceServers });

    const peer = {
        pc,
        polite,
        makingOffer: false,
        ignoreOffer: false,
        pendingIce: [],
        remoteStream: null,
        audioEl: null,
        sourceNode: null,
        gainNode: null,
        analyser: null,
        speaking: false,
        usingWebAudioOutput: false
    };
    voiceState.peers.set(peerUid, peer);

    if (voiceState.localStream) {
        voiceState.localStream.getAudioTracks().forEach((track) => {
            pc.addTrack(track, voiceState.localStream);
        });
    }

    pc.onicecandidate = (event) => {
        if (event.candidate && voiceState.activeRoomId === roomId) {
            sendVoiceSignal(roomId, peerUid, {
                type: 'ice',
                candidate: event.candidate.toJSON ? event.candidate.toJSON() : event.candidate
            });
        }
    };

    pc.ontrack = (event) => {
        const stream = (event.streams && event.streams[0]) ? event.streams[0] : new MediaStream([event.track]);
        attachRemoteTrackToPeer(peerUid, peer, stream);
    };

    pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed') {
            if (!polite && pc.restartIce) {
                try { pc.restartIce(); } catch (_) {}
            }
        }
    };

    return peer;
}

async function initiateOfferToPeer(peerUid, roomId, iceServers) {
    const peer = getOrCreatePeerConnection(peerUid, roomId, iceServers);
    if (!peer || !peer.pc || peer.makingOffer) return;
    try {
        peer.makingOffer = true;
        const offer = await peer.pc.createOffer();
        if (peer.pc.signalingState !== 'stable') return;
        await peer.pc.setLocalDescription(offer);
        await sendVoiceSignal(roomId, peerUid, {
            type: 'offer',
            sdp: peer.pc.localDescription ? { type: peer.pc.localDescription.type, sdp: peer.pc.localDescription.sdp } : offer
        });
    } catch (err) {
        console.warn('[Voice] Offer creation error:', err);
    } finally {
        peer.makingOffer = false;
    }
}

async function handleIncomingVoiceSignal(roomId, sigData, iceServers) {
    if (voiceState.activeRoomId !== roomId || !sigData || !sigData.from) return;
    const fromUid = String(sigData.from);
    const myUid = getMyUid();
    if (!myUid || fromUid === myUid) return;

    const peer = getOrCreatePeerConnection(fromUid, roomId, iceServers);
    const pc = peer.pc;

    try {
        if (sigData.type === 'offer' && sigData.sdp) {
            const offerCollision = peer.makingOffer || pc.signalingState !== 'stable';
            peer.ignoreOffer = !peer.polite && offerCollision;
            if (peer.ignoreOffer) return;

            if (offerCollision && peer.polite) {
                await Promise.all([
                    pc.setLocalDescription({ type: 'rollback' }).catch(() => {}),
                    pc.setRemoteDescription(new RTCSessionDescription(sigData.sdp))
                ]);
            } else {
                await pc.setRemoteDescription(new RTCSessionDescription(sigData.sdp));
            }

            if (peer.pendingIce.length > 0) {
                const queued = peer.pendingIce.splice(0, peer.pendingIce.length);
                for (const c of queued) {
                    await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
                }
            }

            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            await sendVoiceSignal(roomId, fromUid, {
                type: 'answer',
                sdp: pc.localDescription ? { type: pc.localDescription.type, sdp: pc.localDescription.sdp } : answer
            });
        } else if (sigData.type === 'answer' && sigData.sdp) {
            if (pc.signalingState === 'have-local-offer') {
                await pc.setRemoteDescription(new RTCSessionDescription(sigData.sdp));
                if (peer.pendingIce.length > 0) {
                    const queued = peer.pendingIce.splice(0, peer.pendingIce.length);
                    for (const c of queued) {
                        await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
                    }
                }
            }
        } else if (sigData.type === 'ice' && sigData.candidate) {
            if (peer.ignoreOffer) return;
            if (pc.remoteDescription && pc.remoteDescription.type) {
                await pc.addIceCandidate(new RTCIceCandidate(sigData.candidate)).catch(() => {});
            } else {
                peer.pendingIce.push(sigData.candidate);
            }
        }
    } catch (err) {
        console.warn('[Voice] Signal handling error:', err);
    }
}

function clearOutgoingCallInvite() {
    if (voiceState.outgoingCallTimer) {
        clearTimeout(voiceState.outgoingCallTimer);
        voiceState.outgoingCallTimer = null;
    }
    if (voiceState.outgoingCallPath) {
        const path = voiceState.outgoingCallPath;
        voiceState.outgoingCallPath = null;
        remove(ref(db, path)).catch(() => {});
    }
}

async function ringBetaDmPartner(roomId, partnerUid) {
    const myUid = getMyUid();
    if (!myUid || !partnerUid || myUid === partnerUid) return;
    try {
        const existingSnap = await get(ref(db, `voiceRooms/${roomId}/participants/${partnerUid}`));
        if (existingSnap.exists()) return; // Partner is already in the call

        const { username, avatar } = getMyVoiceProfile();
        const callRef = push(ref(db, `voiceCalls/${partnerUid}`));
        const callId = callRef.key;
        const path = `voiceCalls/${partnerUid}/${callId}`;
        voiceState.outgoingCallPath = path;

        await set(callRef, {
            callId,
            roomId,
            chatId: roomId,
            callerUid: myUid,
            callerName: username,
            callerAvatar: avatar || '',
            createdAt: serverTimestamp(),
            expiresAt: Date.now() + CALL_RING_TIMEOUT_MS
        });

        voiceState.outgoingCallTimer = setTimeout(() => {
            clearOutgoingCallInvite();
        }, CALL_RING_TIMEOUT_MS);
    } catch (err) {
        console.warn('[Voice] Could not ring DM partner:', err);
    }
}

function ensureServerTimeOffsetSync() {
    if (voiceState.serverTimeOffsetStarted) return;
    voiceState.serverTimeOffsetStarted = true;
    try {
        onValue(ref(db, '.info/serverTimeOffset'), (snap) => {
            const val = Number(snap.val());
            voiceState.serverTimeOffset = Number.isFinite(val) ? val : 0;
        });
    } catch (_) {}
}

function getServerNowMs() {
    return Date.now() + Number(voiceState.serverTimeOffset || 0);
}

function parseVoiceChannelRoomId(roomId) {
    if (!roomId || typeof roomId !== 'string' || !roomId.startsWith('vc_')) return null;
    const withoutPrefix = roomId.slice(3);
    // groupId + '_' + vcId (try matching known watched groups first)
    for (const gid of voiceState.groupVcWatchers.keys()) {
        const prefix = `${gid}_`;
        if (withoutPrefix.startsWith(prefix)) {
            return { groupId: gid, vcId: withoutPrefix.slice(prefix.length) };
        }
    }
    const lastIdx = withoutPrefix.lastIndexOf('_');
    if (lastIdx > 0 && lastIdx < withoutPrefix.length - 1) {
        return { groupId: withoutPrefix.slice(0, lastIdx), vcId: withoutPrefix.slice(lastIdx + 1) };
    }
    return null;
}

function clearVoiceChannelEmptyTimer(roomId) {
    const timer = voiceState.vcEmptyTimers.get(roomId);
    if (timer) {
        clearTimeout(timer);
        voiceState.vcEmptyTimers.delete(roomId);
    }
}

async function markVoiceChannelEmptyIfNeeded(groupId, vcId, roomId) {
    if (!groupId || !vcId || !roomId) return;
    try {
        const pSnap = await get(ref(db, `voiceRooms/${roomId}/participants`));
        if (pSnap.exists() && pSnap.numChildren() > 0) return;

        await runTransaction(ref(db, `groups/${groupId}/voiceChannels/${vcId}`), (cur) => {
            if (!cur || typeof cur !== 'object' || !cur.id) return;
            if (cur.emptySince != null) return cur;
            return { ...cur, emptySince: serverTimestamp() };
        });
    } catch (_) {}
}

async function cleanupEmptyVoiceChannel(groupId, vcId) {
    if (!groupId || !vcId) return;
    const roomId = `vc_${groupId}_${vcId}`;
    clearVoiceChannelEmptyTimer(roomId);

    try {
        const [vcSnap, pSnap] = await Promise.all([
            get(ref(db, `groups/${groupId}/voiceChannels/${vcId}`)),
            get(ref(db, `voiceRooms/${roomId}/participants`))
        ]);
        if (!vcSnap.exists()) return;
        const vcVal = vcSnap.val() || {};
        if (pSnap.exists() && pSnap.numChildren() > 0) {
            if (vcVal.emptySince != null) {
                set(ref(db, `groups/${groupId}/voiceChannels/${vcId}/emptySince`), null).catch(() => {});
            }
            return;
        }
        if (vcVal.emptySince == null) {
            await markVoiceChannelEmptyIfNeeded(groupId, vcId, roomId);
            return;
        }
        const elapsed = getServerNowMs() - Number(vcVal.emptySince);
        if (elapsed < VOICE_CHANNEL_EMPTY_DELETE_MS - 1500) {
            scheduleVoiceChannelEmptyCheck(groupId, vcId, vcVal);
            return;
        }

        await remove(ref(db, `groups/${groupId}/voiceChannels/${vcId}`));
        await remove(ref(db, `voiceRooms/${roomId}`)).catch(() => {});
    } catch (err) {
        console.warn('[Voice] Empty channel cleanup skipped/failed:', err?.message || err);
    }
}

function scheduleVoiceChannelEmptyCheck(groupId, vcId, vc) {
    const roomId = `vc_${groupId}_${vcId}`;
    clearVoiceChannelEmptyTimer(roomId);
    if (!vc || vc.emptySince == null) return;

    const pWatcher = voiceState.vcRoomWatchers.get(roomId);
    const pCount = Object.keys(pWatcher?.participants || {}).length;
    if (pCount > 0) return;

    const elapsed = Math.max(0, getServerNowMs() - Number(vc.emptySince));
    const remainingMs = VOICE_CHANNEL_EMPTY_DELETE_MS - elapsed;
    if (remainingMs <= 0) {
        cleanupEmptyVoiceChannel(groupId, vcId);
        return;
    }

    const timeoutId = setTimeout(() => {
        cleanupEmptyVoiceChannel(groupId, vcId);
    }, remainingMs + 150);
    voiceState.vcEmptyTimers.set(roomId, timeoutId);
    ensureVoiceCountdownTicker();
}

function ensureVoiceCountdownTicker() {
    if (voiceState.vcCountdownInterval) return;
    voiceState.vcCountdownInterval = setInterval(() => {
        let hasActiveCountdown = false;
        const nowServer = getServerNowMs();

        document.querySelectorAll('.vc-countdown-pill[data-empty-since]').forEach((pill) => {
            const emptySince = Number(pill.dataset.emptySince || 0);
            if (!emptySince) return;
            hasActiveCountdown = true;
            const remSec = Math.max(0, Math.ceil((VOICE_CHANNEL_EMPTY_DELETE_MS - (nowServer - emptySince)) / 1000));
            pill.textContent = `${remSec}s`;
        });

        if (!hasActiveCountdown) {
            clearInterval(voiceState.vcCountdownInterval);
            voiceState.vcCountdownInterval = null;
        }
    }, 1000);
}

function syncGroupVoiceHeaderIndicator(groupId) {
    if (!groupId) return;
    const groupContainer = document.getElementById(`group-container-${groupId}`);
    const header = groupContainer?.querySelector('.group-header');
    if (!header) return;

    const watcher = voiceState.groupVcWatchers.get(groupId);
    const channels = watcher ? Object.values(watcher.channelsMap || {}).filter((vc) => vc && vc.id) : [];
    let totalConnected = 0;
    channels.forEach((vc) => {
        const roomId = `vc_${groupId}_${vc.id}`;
        const pMap = voiceState.vcRoomWatchers.get(roomId)?.participants || {};
        totalConnected += Object.values(pMap).filter((p) => p && p.uid).length;
    });

    let pill = header.querySelector('.group-voice-live-pill');
    if (totalConnected <= 0) {
        if (pill) pill.remove();
        return;
    }

    if (!pill) {
        pill = document.createElement('span');
        pill.className = 'group-voice-live-pill';
        const chevron = header.querySelector('.group-chevron');
        if (chevron) {
            header.insertBefore(pill, chevron);
        } else {
            header.appendChild(pill);
        }
    }
    const ico = window.getOrionSvg ? window.getOrionSvg('volume2', 12) : '🔊';
    pill.title = `${totalConnected} ${totalConnected === 1 ? 'person' : 'people'} in voice`;
    pill.innerHTML = `<span class="group-voice-live-dot" aria-hidden="true"></span><span class="orion-ui-icon">${ico}</span><span>${totalConnected}</span>`;
}

function renderGroupVoiceChannels(groupId) {
    const watcher = voiceState.groupVcWatchers.get(groupId);
    if (!watcher) {
        syncGroupVoiceHeaderIndicator(groupId);
        return;
    }
    syncGroupVoiceHeaderIndicator(groupId);
    const listEl = document.getElementById(`group-voice-list-${watcher.safeGid}`);
    if (!listEl) return;

    const myUid = getMyUid();
    const channels = Object.values(watcher.channelsMap || {})
        .filter((vc) => vc && vc.id && vc.name)
        .sort((a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0));

    listEl.innerHTML = '';

    if (channels.length === 0) {
        const emptyHint = document.createElement('div');
        emptyHint.className = 'vc-empty-hint';
        emptyHint.textContent = 'No voice channels — tap +';
        listEl.appendChild(emptyHint);
        return;
    }

    const nowServer = getServerNowMs();

    channels.forEach((vc) => {
        const vcId = vc.id;
        const roomId = `vc_${groupId}_${vcId}`;
        const pMap = voiceState.vcRoomWatchers.get(roomId)?.participants || {};
        const participants = Object.values(pMap)
            .filter((p) => p && p.uid)
            .sort((a, b) => Number(a.joinedAt || 0) - Number(b.joinedAt || 0));
        const count = participants.length;
        const maxMembers = Math.max(0, Number(vc.maxMembers || 0));
        const isFull = maxMembers > 0 && count >= maxMembers;
        const isJoined = voiceState.activeRoomId === roomId;

        const wrap = document.createElement('div');
        wrap.className = 'voice-channel-wrap';
        wrap.dataset.roomId = roomId;

        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'voice-channel-row' + (isJoined ? ' is-active' : '') + (isFull ? ' is-full' : '');

        let countdownHtml = '';
        if (count === 0 && vc.emptySince != null) {
            const remSec = Math.max(0, Math.ceil((VOICE_CHANNEL_EMPTY_DELETE_MS - (nowServer - Number(vc.emptySince))) / 1000));
            countdownHtml = `<span class="vc-countdown-pill" data-empty-since="${escapeHTML(String(vc.emptySince))}" title="Auto-deletes when empty for 60s">${remSec}s</span>`;
            ensureVoiceCountdownTicker();
        }

        let capHtml = '';
        if (maxMembers > 0) {
            capHtml = `<span class="vc-cap-pill${isFull ? ' is-full' : ''}">${count} / ${maxMembers}</span>`;
        } else if (count > 0) {
            capHtml = `<span class="vc-cap-pill">${count}</span>`;
        }

        const canManageVc = Boolean(
            window.Orion?.hasGroupPerm?.(groupId, 'manage_voice_channels') ||
            window.Orion?.hasGroupPerm?.(groupId, 'manage_channels') ||
            window.isGlobalAdmin?.()
        );
        const vcGearSvg = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09c-.66 0-1.25.4-1.51 1z"></path></svg>`;
        const vcSettingsBtnHtml = canManageVc
            ? `<button type="button" class="sidebar-channel-settings-btn vc-settings-btn" title="Voice Channel Settings" aria-label="Voice Channel Settings">${vcGearSvg}</button>`
            : '';

        row.innerHTML = `
            <span class="vc-speaker-icon orion-ui-icon" aria-hidden="true">${window.getOrionSvg ? window.getOrionSvg('volume2', 14) : '🔊'}</span>
            <span class="vc-name">${escapeHTML(vc.name)}</span>
            <span class="vc-pills">${countdownHtml}${capHtml}${vcSettingsBtnHtml}</span>
        `;

        const openVcSettings = () => {
            window.Orion?.openChannelSettingsModal?.({
                groupId,
                channelId: vcId,
                isVoice: true,
                vcId,
                initialName: vc.name
            });
        };

        const vcGearBtn = row.querySelector('.vc-settings-btn');
        if (vcGearBtn) {
            vcGearBtn.onclick = (ev) => {
                ev.stopPropagation();
                openVcSettings();
            };
        }
        row.ondblclick = (ev) => {
            if (!canManageVc) return;
            ev.stopPropagation();
            openVcSettings();
        };
        row.oncontextmenu = (ev) => {
            if (!canManageVc) return;
            ev.preventDefault();
            ev.stopPropagation();
            openVcSettings();
        };
        // Mobile 450ms press-and-hold (long-press) trigger
        let vcLpTimer = null;
        let vcStartX = 0;
        let vcStartY = 0;
        let vcLpFired = false;
        const cancelVcLp = () => { if (vcLpTimer) { clearTimeout(vcLpTimer); vcLpTimer = null; } };
        row.addEventListener('touchstart', (ev) => {
            if (!canManageVc || !ev.touches || ev.touches.length !== 1) return;
            vcLpFired = false;
            vcStartX = ev.touches[0].clientX;
            vcStartY = ev.touches[0].clientY;
            cancelVcLp();
            vcLpTimer = setTimeout(() => {
                vcLpFired = true;
                try { navigator.vibrate?.(10); } catch (_) {}
                openVcSettings();
            }, 450);
        }, { passive: true });
        row.addEventListener('touchmove', (ev) => {
            if (!vcLpTimer || !ev.touches || !ev.touches[0]) return;
            if (Math.abs(ev.touches[0].clientX - vcStartX) >= 10 || Math.abs(ev.touches[0].clientY - vcStartY) >= 10) cancelVcLp();
        }, { passive: true });
        row.addEventListener('touchend', () => {
            cancelVcLp();
            if (vcLpFired) {
                row.dataset.suppressNextClick = '1';
                setTimeout(() => { delete row.dataset.suppressNextClick; }, 350);
            }
        });
        row.addEventListener('touchcancel', cancelVcLp);

        row.onclick = (e) => {
            e.stopPropagation();
            if (row.dataset.suppressNextClick === '1') {
                delete row.dataset.suppressNextClick;
                return;
            }
            if (voiceState.activeRoomId === roomId) {
                voiceState.stageCollapsed = !voiceState.stageCollapsed;
                renderVoiceStage();
                return;
            }
            if (isFull && (!myUid || !pMap[myUid])) {
                showNotification(`Voice channel is full (${count}/${maxMembers})`, 'error');
                return;
            }
            unlockVoiceAudioContext();
            joinVoiceRoom(roomId, null, {
                isDm: false,
                isVoiceChannel: true,
                groupId,
                vcId,
                channelName: vc.name,
                maxMembers
            });
        };

        wrap.appendChild(row);

        if (participants.length > 0) {
            const roster = document.createElement('div');
            roster.className = 'voice-channel-roster';

            participants.forEach((p) => {
                const isSelf = p.uid === myUid;
                const pref = isSelf ? { muted: false } : getPeerAudioPref(p.uid);
                const item = document.createElement('div');
                item.className = 'vc-roster-item';
                item.dataset.uid = p.uid;
                item.dataset.roomId = roomId;

                const avatarUrl = p.avatar ? window.toDisplayableDriveImageUrl(p.avatar) : '';
                const avatarInner = avatarUrl
                    ? `<img src="${escapeHTML(avatarUrl)}" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)">`
                    : `<span class="vc-roster-avatar-fallback">${window.getOrionSvg ? window.getOrionSvg('user', 11) : '•'}</span>`;

                let micStateHtml = '';
                if (p.deafened) {
                    micStateHtml = `<span class="vc-roster-state is-muted" title="Deafened">${window.getOrionSvg ? window.getOrionSvg('headphonesOff', 11) : ''}</span>`;
                } else if (p.muted || (!isSelf && pref.muted)) {
                    micStateHtml = `<span class="vc-roster-state is-muted" title="Muted">${window.getOrionSvg ? window.getOrionSvg('micOff', 11) : ''}</span>`;
                }

                item.innerHTML = `
                    <span class="vc-roster-avatar">${avatarInner}</span>
                    <span class="vc-roster-name">${escapeHTML(p.username || 'User')}</span>
                    ${micStateHtml}
                `;
                roster.appendChild(item);
            });

            if (window.twemoji) twemoji.parse(roster);
            wrap.appendChild(roster);
        }

        listEl.appendChild(wrap);
    });

    updateSpeakingRingsInDom();
}

function teardownGroupVoiceWatcher(groupId) {
    const watcher = voiceState.groupVcWatchers.get(groupId);
    if (!watcher) return;
    voiceState.groupVcWatchers.delete(groupId);
    try { watcher.unsub?.(); } catch (_) {}

    const prefix = `vc_${groupId}_`;
    Array.from(voiceState.vcRoomWatchers.keys()).forEach((roomId) => {
        if (roomId.startsWith(prefix)) {
            const rw = voiceState.vcRoomWatchers.get(roomId);
            try { rw?.unsub?.(); } catch (_) {}
            voiceState.vcRoomWatchers.delete(roomId);
            clearVoiceChannelEmptyTimer(roomId);
        }
    });
}

function closeCreateVoiceChannelModal() {
    const modal = document.getElementById('orion-create-vc-modal');
    if (modal) modal.style.display = 'none';
}

export function openCreateVoiceChannelModal(groupId) {
    if (!groupId || !isVoiceBetaAllowed()) return;
    let modal = document.getElementById('orion-create-vc-modal');

    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'orion-create-vc-modal';
        modal.className = 'modal orion-create-vc-modal';
        modal.innerHTML = `
            <div class="glass-card modal-content orion-create-vc-card" role="dialog" aria-modal="true" aria-labelledby="orion-create-vc-title">
                <div class="orion-create-vc-header">
                    <h3 id="orion-create-vc-title">Create Voice Channel</h3>
                    <button type="button" class="orion-create-vc-close" aria-label="Close">&times;</button>
                </div>
                <div class="orion-create-vc-body">
                    <label class="orion-vc-field-label" for="orion-vc-name-input">Channel Name</label>
                    <input type="text" id="orion-vc-name-input" class="orion-vc-input" maxlength="32" placeholder="e.g. Gaming, Lounge, Study" autocomplete="off">

                    <div class="orion-vc-cap-header">
                        <label class="orion-vc-field-label" for="orion-vc-max-input">Max Members</label>
                        <input type="number" id="orion-vc-max-input" class="orion-vc-cap-number" min="0" max="25" placeholder="0 = ∞" title="2–25 members, or 0 for Unlimited">
                    </div>
                    <div class="orion-vc-cap-pills" id="orion-vc-cap-pills">
                        <button type="button" class="orion-vc-cap-pill" data-cap="2">2</button>
                        <button type="button" class="orion-vc-cap-pill" data-cap="4">4</button>
                        <button type="button" class="orion-vc-cap-pill" data-cap="6">6</button>
                        <button type="button" class="orion-vc-cap-pill" data-cap="8">8</button>
                        <button type="button" class="orion-vc-cap-pill" data-cap="10">10</button>
                        <button type="button" class="orion-vc-cap-pill is-active" data-cap="0">Unlimited</button>
                    </div>
                </div>
                <div class="orion-create-vc-actions">
                    <button type="button" class="glass-btn-secondary" id="orion-vc-cancel-btn">Cancel</button>
                    <button type="button" class="glass-btn-primary" id="orion-vc-submit-btn">Create &amp; Join</button>
                </div>
            </div>
        `;
        document.body.appendChild(modal);

        const syncCapPills = (capVal) => {
            modal.querySelectorAll('.orion-vc-cap-pill').forEach((btn) => {
                btn.classList.toggle('is-active', Number(btn.dataset.cap) === capVal);
            });
        };

        modal.querySelectorAll('.orion-vc-cap-pill').forEach((btn) => {
            btn.onclick = () => {
                const cap = Number(btn.dataset.cap || 0);
                const numEl = modal.querySelector('#orion-vc-max-input');
                if (numEl) numEl.value = String(cap);
                syncCapPills(cap);
            };
        });

        const numEl = modal.querySelector('#orion-vc-max-input');
        if (numEl) {
            numEl.addEventListener('input', () => {
                const val = Number(numEl.value || 0);
                syncCapPills(Number.isFinite(val) ? val : -1);
            });
        }

        const submitCreateVc = async () => {
            const targetGroupId = modal.dataset.groupId;
            const myUid = getMyUid();
            if (!targetGroupId || !myUid) return;

            unlockVoiceAudioContext();

            const nameEl = modal.querySelector('#orion-vc-name-input');
            const capInputEl = modal.querySelector('#orion-vc-max-input');
            const rawName = String(nameEl?.value || '').trim().slice(0, 32);
            if (!rawName) {
                showNotification('Enter a voice channel name.', 'info');
                nameEl?.focus();
                return;
            }

            let maxMembers = Math.round(Number(capInputEl?.value || 0));
            if (!Number.isFinite(maxMembers) || maxMembers < 0) maxMembers = 0;
            if (maxMembers === 1) maxMembers = 2;
            if (maxMembers > 25) maxMembers = 25;

            const submitBtn = modal.querySelector('#orion-vc-submit-btn');
            if (submitBtn) submitBtn.disabled = true;

            try {
                const vcRef = push(ref(db, `groups/${targetGroupId}/voiceChannels`));
                const vcId = vcRef.key;
                await set(vcRef, {
                    id: vcId,
                    groupId: targetGroupId,
                    name: rawName,
                    maxMembers,
                    createdBy: myUid,
                    createdAt: serverTimestamp(),
                    emptySince: null
                });

                closeCreateVoiceChannelModal();
                const roomId = `vc_${targetGroupId}_${vcId}`;
                await joinVoiceRoom(roomId, null, {
                    isDm: false,
                    isVoiceChannel: true,
                    groupId: targetGroupId,
                    vcId,
                    channelName: rawName,
                    maxMembers
                });
            } catch (err) {
                console.error('[Voice] Failed creating voice channel:', err);
                showNotification('Could not create voice channel: ' + (err?.message || 'error'), 'error');
            } finally {
                if (submitBtn) submitBtn.disabled = false;
            }
        };

        modal.querySelector('#orion-vc-submit-btn')?.addEventListener('click', submitCreateVc);
        modal.querySelector('#orion-vc-cancel-btn')?.addEventListener('click', closeCreateVoiceChannelModal);
        modal.querySelector('.orion-create-vc-close')?.addEventListener('click', closeCreateVoiceChannelModal);
        modal.addEventListener('click', (e) => {
            if (e.target === modal) closeCreateVoiceChannelModal();
        });
        modal.querySelector('#orion-vc-name-input')?.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                submitCreateVc();
            } else if (e.key === 'Escape') {
                closeCreateVoiceChannelModal();
            }
        });
    }

    modal.dataset.groupId = groupId;
    const nameEl = modal.querySelector('#orion-vc-name-input');
    const numEl = modal.querySelector('#orion-vc-max-input');
    if (nameEl) nameEl.value = '';
    if (numEl) numEl.value = '0';
    modal.querySelectorAll('.orion-vc-cap-pill').forEach((btn) => {
        btn.classList.toggle('is-active', Number(btn.dataset.cap) === 0);
    });

    modal.style.display = 'flex';
    setTimeout(() => nameEl?.focus(), 40);
}

export function mountGroupVoiceSidebar(groupContainer, groupId, chatData = null) {
    if (!groupContainer || !groupId) return;
    ensureServerTimeOffsetSync();

    const safeGid = String(groupId).replace(/[^a-zA-Z0-9_-]/g, '_');
    const catEl = groupContainer.querySelector(`#group-voice-cat-${safeGid}`);
    const eligible = isVoiceBetaAllowed() &&
        !chatData?.isChannel &&
        chatData?.type !== 'channel' &&
        !chatData?.isSystem &&
        !chatData?.isSavedMessages &&
        groupId !== 'saved_messages' &&
        groupId !== 'channel_orion_updates' &&
        groupId !== 'channel_bug_reports';

    if (!catEl) return;

    if (!eligible) {
        catEl.style.display = 'none';
        teardownGroupVoiceWatcher(groupId);
        return;
    }

    catEl.style.display = '';
    const addBtn = catEl.querySelector('.cat-add-voice-btn');
    if (addBtn && !addBtn.dataset.vcWired) {
        addBtn.dataset.vcWired = '1';
        addBtn.onclick = (e) => {
            e.stopPropagation();
            openCreateVoiceChannelModal(groupId);
        };
    }

    if (voiceState.groupVcWatchers.has(groupId)) {
        const w = voiceState.groupVcWatchers.get(groupId);
        w.safeGid = safeGid;
        w.chatData = chatData || w.chatData;
        renderGroupVoiceChannels(groupId);
        return;
    }

    const watcherEntry = {
        unsub: null,
        channelsMap: {},
        safeGid,
        chatData
    };
    voiceState.groupVcWatchers.set(groupId, watcherEntry);

    watcherEntry.unsub = onValue(ref(db, `groups/${groupId}/voiceChannels`), (snap) => {
        const w = voiceState.groupVcWatchers.get(groupId);
        if (!w) return;
        const val = snap.val() || {};
        w.channelsMap = val;

        const activeVcIds = new Set(Object.keys(val).filter((id) => val[id] && val[id].id));

        // Detach removed channel participant watchers
        Array.from(voiceState.vcRoomWatchers.keys()).forEach((roomId) => {
            const rw = voiceState.vcRoomWatchers.get(roomId);
            if (rw && rw.groupId === groupId && !activeVcIds.has(rw.vcId)) {
                try { rw.unsub?.(); } catch (_) {}
                voiceState.vcRoomWatchers.delete(roomId);
                clearVoiceChannelEmptyTimer(roomId);
                if (voiceState.activeRoomId === roomId) {
                    leaveVoiceRoom({ reason: 'Voice channel was closed.' });
                }
            }
        });

        // Attach / refresh participant watchers
        activeVcIds.forEach((vcId) => {
            const vc = val[vcId];
            const roomId = `vc_${groupId}_${vcId}`;
            if (!voiceState.vcRoomWatchers.has(roomId)) {
                const rw = { groupId, vcId, unsub: null, participants: {} };
                voiceState.vcRoomWatchers.set(roomId, rw);
                rw.unsub = onValue(ref(db, `voiceRooms/${roomId}/participants`), (pSnap) => {
                    const pVal = pSnap.val() || {};
                    rw.participants = pVal;
                    const pCount = Object.keys(pVal).length;
                    const latestVc = voiceState.groupVcWatchers.get(groupId)?.channelsMap?.[vcId];

                    if (pCount > 0) {
                        clearVoiceChannelEmptyTimer(roomId);
                    } else if (latestVc && latestVc.id) {
                        if (latestVc.emptySince == null) {
                            markVoiceChannelEmptyIfNeeded(groupId, vcId, roomId);
                        } else {
                            scheduleVoiceChannelEmptyCheck(groupId, vcId, latestVc);
                        }
                    }

                    renderGroupVoiceChannels(groupId);
                }, () => {});
            } else {
                const rw = voiceState.vcRoomWatchers.get(roomId);
                const pCount = Object.keys(rw?.participants || {}).length;
                if (pCount === 0 && vc.emptySince != null) {
                    scheduleVoiceChannelEmptyCheck(groupId, vcId, vc);
                } else if (pCount > 0) {
                    clearVoiceChannelEmptyTimer(roomId);
                }
            }
        });

        renderGroupVoiceChannels(groupId);
    }, () => {});
}

export async function joinVoiceRoom(roomId, chatData = null, options = {}) {
    if (!isVoiceBetaAllowed()) {
        showNotification('Please sign in to join voice calls.', 'error');
        return false;
    }
    const myUid = getMyUid();
    if (!myUid || !roomId || voiceState.joining) return false;
    if (voiceState.activeRoomId === roomId) return true;

    // Unlock / resume AudioContext synchronously before any await
    unlockVoiceAudioContext();

    const parsedVc = (options.isVoiceChannel && options.groupId && options.vcId)
        ? { groupId: options.groupId, vcId: options.vcId }
        : parseVoiceChannelRoomId(roomId);
    const isVcRoom = Boolean(parsedVc);
    let resolvedChannelName = options.channelName || '';
    let resolvedMaxMembers = Math.max(0, Number(options.maxMembers || 0));

    if (isVcRoom) {
        try {
            const [vcSnap, pSnap] = await Promise.all([
                get(ref(db, `groups/${parsedVc.groupId}/voiceChannels/${parsedVc.vcId}`)),
                get(ref(db, `voiceRooms/${roomId}/participants`))
            ]);
            if (!vcSnap.exists()) {
                showNotification('Voice channel no longer exists.', 'error');
                return false;
            }
            const vcVal = vcSnap.val() || {};
            resolvedChannelName = resolvedChannelName || vcVal.name || 'Voice Channel';
            resolvedMaxMembers = Math.max(0, Number(vcVal.maxMembers || resolvedMaxMembers || 0));
            const curParticipants = pSnap.val() || {};
            const curCount = Object.keys(curParticipants).length;
            if (resolvedMaxMembers > 0 && !curParticipants[myUid] && curCount >= resolvedMaxMembers) {
                showNotification(`Voice channel is full (${curCount}/${resolvedMaxMembers})`, 'error');
                return false;
            }
        } catch (err) {
            console.warn('[Voice] Could not verify channel capacity:', err);
        }
    }

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        const origin = window.location?.origin || 'unknown-origin';
        const secure = Boolean(window.isSecureContext);
        console.error('[OrionVoice] navigator.mediaDevices.getUserMedia unavailable:', { origin, isSecureContext: secure });
        showNotification(`Mic unavailable (${origin}, secureContext=${secure}) — ensure HTTPS origin & updated Orion APK.`, 'error');
        return false;
    }

    voiceState.joining = true;
    renderVoiceStage();

    let stream = null;
    try {
        stream = await acquireLocalMicStream();
    } catch (err) {
        voiceState.joining = false;
        renderVoiceStage();
        const errName = err?.name || 'Error';
        const errMsg = err?.message || String(err || 'Unknown microphone error');
        console.error('[OrionVoice] getUserMedia failed:', errName, errMsg, err);
        showNotification(`Microphone failed (${errName}: ${errMsg}) — check mic permission in App Settings.`, 'error');
        return false;
    }

    // Leave any previous active room cleanly before joining the new one
    if (voiceState.activeRoomId) {
        await leaveVoiceRoom({ silent: true });
    }

    try {
        voiceState.muted = false;
        voiceState.deafened = false;
        voiceState.wasMutedBeforeDeafen = false;
        voiceState.activeRoomId = roomId;
        voiceState.activeRoomIsDm = Boolean(!isVcRoom && options.isDm);
        voiceState.activeRoomIsVc = isVcRoom;
        voiceState.activeGroupId = isVcRoom ? parsedVc.groupId : null;
        voiceState.activeVcId = isVcRoom ? parsedVc.vcId : null;
        voiceState.activeRoomName = isVcRoom
            ? (resolvedChannelName || 'Voice Channel')
            : resolveRoomDisplayName(roomId, chatData || allChatsStore.get(roomId));
        voiceState.activePartnerUid = options.partnerUid || null;
        voiceState.stageCollapsed = false;

        await setupLocalAudioProcessingPipeline(stream);
        startSpeakingLoop();
        window.Orion?.native?.keepAwake?.keepAwake?.('voice-call');

        const iceServers = await fetchVoiceIceServers();
        if (voiceState.activeRoomId !== roomId) {
            // Aborted while fetching ICE
            voiceState.joining = false;
            return false;
        }

        // Re-verify maxMembers right before registering participant (avoid race condition)
        if (isVcRoom && resolvedMaxMembers > 0) {
            const freshSnap = await get(ref(db, `voiceRooms/${roomId}/participants`));
            const freshMap = freshSnap.val() || {};
            const freshCount = Object.keys(freshMap).length;
            if (!freshMap[myUid] && freshCount >= resolvedMaxMembers) {
                voiceState.joining = false;
                await leaveVoiceRoom({ silent: true });
                showNotification(`Voice channel is full (${freshCount}/${resolvedMaxMembers})`, 'error');
                return false;
            }
        }

        const myProfile = getMyVoiceProfile();
        const participantRef = ref(db, `voiceRooms/${roomId}/participants/${myUid}`);
        const mySignalInboxRef = ref(db, `voiceRooms/${roomId}/signals/${myUid}`);

        await onDisconnect(participantRef).remove();
        await onDisconnect(mySignalInboxRef).remove();

        await set(participantRef, {
            uid: myUid,
            username: myProfile.username,
            avatar: myProfile.avatar || '',
            muted: false,
            deafened: false,
            joinedAt: serverTimestamp()
        });

        if (isVcRoom) {
            clearVoiceChannelEmptyTimer(roomId);
            set(ref(db, `groups/${parsedVc.groupId}/voiceChannels/${parsedVc.vcId}/emptySince`), null).catch(() => {});
        }

        voiceState.activeConnMonitorUnsub = onValue(ref(db, '.info/connected'), (snap) => {
            if (snap.val() === true && voiceState.activeRoomId === roomId) {
                onDisconnect(participantRef).remove().catch(() => {});
                onDisconnect(mySignalInboxRef).remove().catch(() => {});
            }
        });

        voiceState.activeSignalsUnsub = onChildAdded(mySignalInboxRef, (sigSnap) => {
            const sigVal = sigSnap.val();
            const sigKey = sigSnap.key;
            if (sigKey) {
                remove(ref(db, `voiceRooms/${roomId}/signals/${myUid}/${sigKey}`)).catch(() => {});
            }
            if (sigVal) {
                handleIncomingVoiceSignal(roomId, sigVal, iceServers);
            }
        });

        let participantsHydrated = false;
        let knownPeerUids = new Set();

        voiceState.activeParticipantsUnsub = onValue(ref(db, `voiceRooms/${roomId}/participants`), (snap) => {
            if (voiceState.activeRoomId !== roomId) return;
            const val = snap.val() || {};
            voiceState.activeParticipants = val;
            if (voiceState.viewedChatId === roomId) {
                voiceState.viewedParticipants = val;
            }

            const activePeerUids = new Set(Object.keys(val).filter((uid) => uid && uid !== myUid));
            if (participantsHydrated) {
                const someoneJoined = Array.from(activePeerUids).some((uid) => !knownPeerUids.has(uid));
                const someoneLeft = Array.from(knownPeerUids).some((uid) => !activePeerUids.has(uid));
                if (someoneJoined) playVoiceChime('join');
                else if (someoneLeft) playVoiceChime('leave');
            }
            participantsHydrated = true;
            knownPeerUids = activePeerUids;

            // Remove peers that left
            Array.from(voiceState.peers.keys()).forEach((existingUid) => {
                if (!activePeerUids.has(existingUid)) {
                    destroyPeerConnection(existingUid);
                }
            });

            // Connect to new peers (higher UID initiates offer)
            activePeerUids.forEach((peerUid) => {
                if (!voiceState.peers.has(peerUid)) {
                    getOrCreatePeerConnection(peerUid, roomId, iceServers);
                    if (String(myUid) > String(peerUid)) {
                        initiateOfferToPeer(peerUid, roomId, iceServers);
                    }
                }
                if (voiceState.activeRoomIsDm && voiceState.activePartnerUid === peerUid) {
                    clearOutgoingCallInvite();
                }
            });

            renderChatVoiceButton();
            renderVoiceStage();
            if (isVcRoom) {
                renderGroupVoiceChannels(parsedVc.groupId);
            }
            window.OrionWatchTogether?.onParticipantsChanged?.(roomId, val);
            const pCount = val ? Object.keys(val).length : 0;
            window.Orion?.native?.ongoingSession?.update?.({
                inCall: true,
                callLabel: voiceState.activeRoomName || 'Voice Call',
                muted: Boolean(voiceState.muted || voiceState.deafened),
                participantCount: pCount
            });
        });

        voiceState.joining = false;
        // Year-in-Review voice session tracking (60s heartbeat + exact partial flush on leave)
        voiceState.statsJoinAt = Date.now();
        voiceState.statsLastFlushAt = voiceState.statsJoinAt;
        if (voiceState.statsHeartbeatTimer) {
            clearInterval(voiceState.statsHeartbeatTimer);
            voiceState.statsHeartbeatTimer = null;
        }
        window.Orion?.stats?.trackVoiceJoin?.(roomId);
        voiceState.statsHeartbeatTimer = setInterval(() => {
            if (!voiceState.activeRoomId || !voiceState.statsLastFlushAt) return;
            const now = Date.now();
            const elapsed = Math.floor((now - voiceState.statsLastFlushAt) / 1000);
            if (elapsed > 0) {
                voiceState.statsLastFlushAt = now;
                window.Orion?.stats?.trackVoiceHeartbeat?.(elapsed);
            }
        }, 60000);
        playVoiceChime('join');
        // Configure native Bluetooth permission (for Android 12+ headset routing), call audio focus, default route, and ongoing notification
        const perms = window.Orion?.native?.permissions;
        if (perms?.isAvailable?.()) {
            try {
                let btDismissed = false;
                try { btDismissed = localStorage.getItem('orion_bt_perm_dismissed') === '1'; } catch (_) {}
                const btState = await perms.checkBluetooth();
                if (btState !== 'granted' && btState !== 'unavailable' && btState !== 'denied' && !btDismissed) {
                    const reqState = await perms.requestBluetooth();
                    if (reqState !== 'granted') {
                        try { localStorage.setItem('orion_bt_perm_dismissed', '1'); } catch (_) {}
                    }
                }
            } catch (_) {
                // Gracefully continue call on speakerphone/earpiece
            }
        }
        const naJoin = window.Orion?.native?.nativeAudio;
        voiceState.externalAudioActive = false;
        if (voiceState.audioRouteListenerHandle?.remove) {
            try { await voiceState.audioRouteListenerHandle.remove(); } catch (_) {}
            voiceState.audioRouteListenerHandle = null;
        }
        if (naJoin?.isAvailable?.()) {
            let savedRoute = null;
            try { savedRoute = localStorage.getItem('orion_call_audio_route'); } catch (_) {}
            const defaultRoute = savedRoute === 'earpiece' || savedRoute === 'speaker'
                ? savedRoute
                : (voiceState.activeRoomIsDm ? 'earpiece' : 'speaker');
            voiceState.audioRoute = defaultRoute;
            naJoin.setFocusMode('call').then(async () => {
                try {
                    const cur = await naJoin.getAudioRoute();
                    if (cur?.route === 'external') {
                        voiceState.externalAudioActive = true;
                        renderVoiceConnectedBars();
                        return;
                    }
                } catch (_) {}
                return naJoin.setAudioRoute(defaultRoute);
            }).catch(() => {});
            naJoin.onAudioRouteChange((ev) => {
                const isExt = ev?.route === 'external';
                if (voiceState.externalAudioActive !== isExt) {
                    voiceState.externalAudioActive = isExt;
                    renderVoiceConnectedBars();
                }
            }).then((handle) => {
                if (voiceState.activeRoomId) {
                    voiceState.audioRouteListenerHandle = handle || null;
                } else {
                    handle?.remove?.().catch?.(() => {});
                }
            }).catch(() => {});
        } else {
            voiceState.audioRoute = 'speaker';
        }
        window.Orion?.native?.ongoingSession?.setActionHandlers?.({
            onToggleMute: () => toggleVoiceMute(),
            onLeaveCall: () => leaveVoiceRoom()
        });
        window.Orion?.native?.ongoingSession?.update?.({
            inCall: true,
            callLabel: voiceState.activeRoomName || 'Voice Call',
            muted: Boolean(voiceState.muted || voiceState.deafened),
            participantCount: Object.keys(voiceState.activeParticipants || {}).length
        });
        renderChatVoiceButton();
        renderVoiceStage();
        renderVoiceConnectedBars();
        if (isVcRoom) {
            renderGroupVoiceChannels(parsedVc.groupId);
        }
        window.OrionWatchTogether?.attachVoiceRoom?.(roomId, voiceState.activeRoomName || 'Voice Room', voiceState.activeGroupId || null);

        if (voiceState.activeRoomIsDm && voiceState.activePartnerUid) {
            ringBetaDmPartner(roomId, voiceState.activePartnerUid);
        }
        return true;
    } catch (err) {
        console.error('[Voice] Join failed:', err);
        voiceState.joining = false;
        await leaveVoiceRoom({ silent: true });
        showNotification('Could not join voice room: ' + (err?.message || 'error'), 'error');
        return false;
    }
}

export async function leaveVoiceRoom(options = {}) {
    const roomId = voiceState.activeRoomId;
    const wasVc = voiceState.activeRoomIsVc;
    const oldGroupId = voiceState.activeGroupId;
    const oldVcId = voiceState.activeVcId;
    const myUid = getMyUid();

    // Flush exact remaining voice seconds once (resetting state first prevents double-counting)
    if (voiceState.statsHeartbeatTimer) {
        clearInterval(voiceState.statsHeartbeatTimer);
        voiceState.statsHeartbeatTimer = null;
    }
    if (voiceState.statsJoinAt) {
        const now = Date.now();
        const remainingSec = voiceState.statsLastFlushAt
            ? Math.floor((now - voiceState.statsLastFlushAt) / 1000)
            : 0;
        const totalCallSec = Math.floor((now - voiceState.statsJoinAt) / 1000);
        voiceState.statsJoinAt = 0;
        voiceState.statsLastFlushAt = 0;
        if (remainingSec > 0) {
            window.Orion?.stats?.trackVoiceHeartbeat?.(remainingSec);
        }
        window.Orion?.stats?.trackVoiceLeave?.(totalCallSec);
    }

    voiceState.activeRoomId = null;
    voiceState.activeRoomName = '';
    voiceState.activeRoomIsDm = false;
    voiceState.activeRoomIsVc = false;
    voiceState.activeGroupId = null;
    voiceState.activeVcId = null;
    voiceState.activePartnerUid = null;
    voiceState.activeParticipants = {};
    voiceState.muted = false;
    voiceState.deafened = false;
    voiceState.wasMutedBeforeDeafen = false;
    voiceState.audioRoute = 'speaker';
    voiceState.externalAudioActive = false;
    if (voiceState.audioRouteListenerHandle?.remove) {
        try { voiceState.audioRouteListenerHandle.remove(); } catch (_) {}
        voiceState.audioRouteListenerHandle = null;
    }
    window.Orion?.native?.keepAwake?.allowSleep?.('voice-call');
    window.Orion?.native?.nativeAudio?.setAudioRoute?.('default')?.catch?.(() => {});
    window.Orion?.native?.ongoingSession?.update?.({
        inCall: false,
        muted: false,
        participantCount: 0
    });
    voiceState.joining = false;

    clearOutgoingCallInvite();
    stopSpeakingLoop();
    closeVoiceUserPopover();
    closeVoiceSettingsPopover();

    if (typeof voiceState.activeParticipantsUnsub === 'function') {
        try { voiceState.activeParticipantsUnsub(); } catch (_) {}
        voiceState.activeParticipantsUnsub = null;
    }
    if (typeof voiceState.activeSignalsUnsub === 'function') {
        try { voiceState.activeSignalsUnsub(); } catch (_) {}
        voiceState.activeSignalsUnsub = null;
    }
    if (typeof voiceState.activeConnMonitorUnsub === 'function') {
        try { voiceState.activeConnMonitorUnsub(); } catch (_) {}
        voiceState.activeConnMonitorUnsub = null;
    }

    Array.from(voiceState.peers.keys()).forEach((peerUid) => destroyPeerConnection(peerUid));

    teardownLocalAudioProcessingPipeline();

    if (voiceState.audioCtx && voiceState.audioCtx.state !== 'closed') {
        try { await voiceState.audioCtx.close(); } catch (_) {}
    }
    voiceState.audioCtx = null;

    if (roomId && myUid) {
        window.OrionWatchTogether?.onVoiceLeave?.(roomId);
        await Promise.allSettled([
            remove(ref(db, `voiceRooms/${roomId}/participants/${myUid}`)),
            remove(ref(db, `voiceRooms/${roomId}/signals/${myUid}`))
        ]);
        if (wasVc && oldGroupId && oldVcId) {
            markVoiceChannelEmptyIfNeeded(oldGroupId, oldVcId, roomId);
        }
    }

    renderChatVoiceButton();
    renderVoiceStage();
    renderVoiceConnectedBars();
    if (wasVc && oldGroupId) {
        renderGroupVoiceChannels(oldGroupId);
    }

    if (roomId && !options.silent) {
        playVoiceChime('leave');
    }

    if (options.reason && !options.silent) {
        showNotification(options.reason, 'info');
    }
}

function syncLocalMediaAndPresenceState() {
    const effectiveMicOff = Boolean(voiceState.muted || voiceState.deafened);
    [voiceState.rawLocalStream, voiceState.processedLocalStream, voiceState.localStream]
        .filter(Boolean)
        .forEach((stream) => {
            stream.getAudioTracks().forEach((t) => {
                t.enabled = !effectiveMicOff;
            });
        });
    if (effectiveMicOff && voiceState.gateGainNode && voiceState.audioCtx) {
        voiceState.gateOpen = false;
        voiceState.gateHoldUntilMs = 0;
        rampGateGain(voiceState.gateGainNode, voiceState.audioCtx, GATE_CLOSED_GAIN, GATE_ATTACK_SEC);
    }
    applyAllPeersOutputGain();

    const myUid = getMyUid();
    if (voiceState.activeRoomId && myUid) {
        update(ref(db, `voiceRooms/${voiceState.activeRoomId}/participants/${myUid}`), {
            muted: effectiveMicOff,
            deafened: Boolean(voiceState.deafened)
        }).catch(() => {});
    }

    renderVoiceConnectedBars();
    renderVoiceStage();
    if (voiceState.activeRoomIsVc && voiceState.activeGroupId) {
        renderGroupVoiceChannels(voiceState.activeGroupId);
    }
    updateSpeakingRingsInDom();
}

export function toggleVoiceMute() {
    if (!voiceState.activeRoomId) return;
    if (voiceState.deafened) {
        voiceState.deafened = false;
        voiceState.muted = false;
        voiceState.wasMutedBeforeDeafen = false;
    } else {
        voiceState.muted = !voiceState.muted;
    }
    playVoiceChime((voiceState.muted || voiceState.deafened) ? 'mute' : 'unmute');
    syncLocalMediaAndPresenceState();
    window.Orion?.native?.ongoingSession?.update?.({
        inCall: Boolean(voiceState.activeRoomId),
        callLabel: voiceState.activeRoomName || 'Voice Call',
        muted: Boolean(voiceState.muted || voiceState.deafened),
        participantCount: Object.keys(voiceState.activeParticipants || {}).length
    });
}

export function toggleVoiceAudioRoute() {
    const na = window.Orion?.native?.nativeAudio;
    const next = voiceState.audioRoute === 'earpiece' ? 'speaker' : 'earpiece';
    voiceState.audioRoute = next;
    try { localStorage.setItem('orion_call_audio_route', next); } catch (_) {}
    window.Orion?.native?.haptics?.impact?.('LIGHT');
    // If Bluetooth/headset is active, avoid overriding route unexpectedly when only inspecting
    if (na?.setAudioRoute) {
        na.setAudioRoute(next).then(async () => {
            try {
                const cur = await na.getAudioRoute?.();
                voiceState.externalAudioActive = cur?.route === 'external';
                renderVoiceConnectedBars();
            } catch (_) {}
        }).catch(() => {});
    }
    renderVoiceConnectedBars();
    return next;
}

export function toggleVoiceDeafen() {
    if (!voiceState.activeRoomId) return;
    if (!voiceState.deafened) {
        voiceState.wasMutedBeforeDeafen = voiceState.muted;
        voiceState.deafened = true;
        voiceState.muted = true;
    } else {
        voiceState.deafened = false;
        voiceState.muted = Boolean(voiceState.wasMutedBeforeDeafen);
    }
    playVoiceChime((voiceState.muted || voiceState.deafened) ? 'mute' : 'unmute');
    syncLocalMediaAndPresenceState();
    window.Orion?.native?.ongoingSession?.update?.({
        inCall: Boolean(voiceState.activeRoomId),
        callLabel: voiceState.activeRoomName || 'Voice Call',
        muted: Boolean(voiceState.muted || voiceState.deafened),
        participantCount: Object.keys(voiceState.activeParticipants || {}).length
    });
}

function stopRingtoneChime() {
    if (voiceState.ringtoneInterval) {
        clearInterval(voiceState.ringtoneInterval);
        voiceState.ringtoneInterval = null;
    }
    if (voiceState.ringAudioCtx && voiceState.ringAudioCtx.state !== 'closed') {
        try { voiceState.ringAudioCtx.close(); } catch (_) {}
    }
    voiceState.ringAudioCtx = null;
}

function playSoftRingChimeOnce() {
    try {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return;
        if (!voiceState.ringAudioCtx || voiceState.ringAudioCtx.state === 'closed') {
            voiceState.ringAudioCtx = new Ctx();
        }
        const ctx = voiceState.ringAudioCtx;
        if (ctx.state === 'suspended') {
            ctx.resume().catch(() => {});
        }
        const now = ctx.currentTime;
        const notes = [587.33, 880]; // D5 -> A5 soft chime
        notes.forEach((freq, idx) => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(freq, now + idx * 0.14);
            gain.gain.setValueAtTime(0.0001, now + idx * 0.14);
            gain.gain.exponentialRampToValueAtTime(0.065, now + idx * 0.14 + 0.03);
            gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.14 + 0.42);
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start(now + idx * 0.14);
            osc.stop(now + idx * 0.14 + 0.45);
        });
    } catch (_) {}
}

function dismissIncomingCallBanner(removeFromDb = false) {
    if (voiceState.incomingTimeoutTimer) {
        clearTimeout(voiceState.incomingTimeoutTimer);
        voiceState.incomingTimeoutTimer = null;
    }
    stopRingtoneChime();

    const call = voiceState.activeIncomingCall;
    voiceState.activeIncomingCall = null;
    const banner = document.getElementById('voice-incoming-call-banner');
    if (banner) banner.style.display = 'none';

    const myUid = getMyUid();
    if (removeFromDb && call?.callId && myUid) {
        remove(ref(db, `voiceCalls/${myUid}/${call.callId}`)).catch(() => {});
    }
}

function showIncomingCallBanner(call) {
    if (!call || !call.roomId || !isVoiceBetaAllowed()) return;
    if (call.callerUid && window.Orion?.isUserBlocked?.(call.callerUid)) {
        const myUid = getMyUid();
        if (myUid && call.callId) remove(ref(db, `voiceCalls/${myUid}/${call.callId}`)).catch(() => {});
        return;
    }
    if (voiceState.activeRoomId === call.roomId) {
        const myUid = getMyUid();
        if (myUid && call.callId) remove(ref(db, `voiceCalls/${myUid}/${call.callId}`)).catch(() => {});
        return;
    }
    const expiresAt = Number(call.expiresAt || 0);
    const remainingMs = expiresAt ? Math.max(0, expiresAt - Date.now()) : CALL_RING_TIMEOUT_MS;
    if (remainingMs <= 500) {
        const myUid = getMyUid();
        if (myUid && call.callId) remove(ref(db, `voiceCalls/${myUid}/${call.callId}`)).catch(() => {});
        return;
    }

    dismissIncomingCallBanner(false);
    voiceState.activeIncomingCall = call;

    const banner = document.getElementById('voice-incoming-call-banner');
    if (!banner) return;

    const avatarEl = banner.querySelector('#voice-incoming-avatar');
    const callerEl = banner.querySelector('#voice-incoming-caller-name');
    const acceptBtn = banner.querySelector('#voice-incoming-accept-btn');
    const declineBtn = banner.querySelector('#voice-incoming-decline-btn');

    if (callerEl) callerEl.textContent = call.callerName || 'Beta User';
    if (avatarEl) {
        const pic = call.callerAvatar ? window.toDisplayableDriveImageUrl(call.callerAvatar) : '';
        avatarEl.innerHTML = pic
            ? `<img src="${escapeHTML(pic)}" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)">`
            : window.getOrionSvg('user', 18);
    }

    if (acceptBtn) {
        acceptBtn.onclick = async () => {
            unlockVoiceAudioContext();
            const targetCall = voiceState.activeIncomingCall;
            dismissIncomingCallBanner(true);
            if (!targetCall) return;
            if (typeof window.openChat === 'function') {
                await window.openChat(targetCall.chatId || targetCall.roomId, targetCall.callerName || 'Voice Call');
            }
            await joinVoiceRoom(targetCall.roomId, { title: targetCall.callerName || 'Voice Call' }, {
                isDm: true,
                partnerUid: targetCall.callerUid || null
            });
        };
    }

    if (declineBtn) {
        declineBtn.onclick = () => {
            dismissIncomingCallBanner(true);
        };
    }

    banner.style.display = 'flex';
    playSoftRingChimeOnce();
    voiceState.ringtoneInterval = setInterval(playSoftRingChimeOnce, 2600);
    voiceState.incomingTimeoutTimer = setTimeout(() => {
        dismissIncomingCallBanner(true);
    }, remainingMs);
}

function syncIncomingCallsWatcher() {
    const myUid = getMyUid();
    if (!myUid || !isVoiceBetaAllowed()) {
        if (typeof voiceState.incomingCallsUnsub === 'function') {
            try { voiceState.incomingCallsUnsub(); } catch (_) {}
            voiceState.incomingCallsUnsub = null;
        }
        voiceState.incomingCallsUid = null;
        dismissIncomingCallBanner(false);
        return;
    }

    if (voiceState.incomingCallsUid === myUid && typeof voiceState.incomingCallsUnsub === 'function') {
        return;
    }
    if (typeof voiceState.incomingCallsUnsub === 'function') {
        try { voiceState.incomingCallsUnsub(); } catch (_) {}
        voiceState.incomingCallsUnsub = null;
    }

    voiceState.incomingCallsUid = myUid;
    voiceState.incomingCallsUnsub = onValue(ref(db, `voiceCalls/${myUid}`), (snap) => {
        if (!isVoiceBetaAllowed()) {
            dismissIncomingCallBanner(false);
            return;
        }
        const val = snap.val();
        if (!val || typeof val !== 'object') {
            dismissIncomingCallBanner(false);
            return;
        }
        const validCalls = Object.entries(val)
            .map(([callId, entry]) => ({ callId, ...(entry || {}) }))
            .filter((c) => c.roomId && (!c.expiresAt || Number(c.expiresAt) > Date.now()))
            .sort((a, b) => Number(b.expiresAt || 0) - Number(a.expiresAt || 0));

        if (validCalls.length === 0) {
            dismissIncomingCallBanner(false);
            return;
        }
        const latest = validCalls[0];
        if (!voiceState.activeIncomingCall || voiceState.activeIncomingCall.callId !== latest.callId) {
            showIncomingCallBanner(latest);
        }
    }, () => {});
}

function detachViewedRoomWatcher() {
    if (typeof voiceState.viewedParticipantsUnsub === 'function') {
        try { voiceState.viewedParticipantsUnsub(); } catch (_) {}
        voiceState.viewedParticipantsUnsub = null;
    }
    voiceState.viewedParticipants = {};
}

export async function onActiveChatChanged(chatId, chatData = null) {
    voiceState.viewedChatId = chatId || null;
    voiceState.viewedChatData = chatData || (chatId ? allChatsStore.get(chatId) : null) || null;
    const nonce = ++voiceState.viewedEligibilityNonce;

    detachViewedRoomWatcher();
    voiceState.viewedRoomEligible = false;
    voiceState.viewedRoomIsDm = false;
    voiceState.viewedPartnerUid = null;
    renderChatVoiceButton();
    renderVoiceStage();

    const myUid = getMyUid();
    if (!chatId || !myUid || !isVoiceBetaAllowed()) return;

    const effectiveData = voiceState.viewedChatData || {};
    const isSystemChat = Boolean(
        effectiveData.isSystem ||
        effectiveData.isSavedMessages ||
        chatId === 'saved_messages' ||
        chatId === 'channel_orion_updates' ||
        chatId === 'channel_bug_reports'
    );
    const isChannelOrGroup = Boolean(
        effectiveData.isGroup ||
        effectiveData.isChannel ||
        effectiveData.type === 'channel' ||
        effectiveData.groupId ||
        isSystemChat
    );
    const isEligibleGroup = Boolean(
        !isSystemChat &&
        !effectiveData.isChannel &&
        effectiveData.type !== 'channel' &&
        (effectiveData.isGroup || effectiveData.groupId || isBetaChatOrGroup(chatId, effectiveData))
    );

    let eligible = false;
    let isDm = false;
    let partnerUid = null;

    if (isEligibleGroup) {
        eligible = true;
    } else if (!isChannelOrGroup && chatId.includes('_')) {
        const parts = chatId.split('_');
        if (parts.length === 2 && parts.includes(myUid)) {
            partnerUid = parts.find((id) => id !== myUid) || null;
            eligible = Boolean(partnerUid);
            isDm = eligible;
        }
    }

    if (nonce !== voiceState.viewedEligibilityNonce || voiceState.viewedChatId !== chatId || !isVoiceBetaAllowed()) {
        return;
    }

    voiceState.viewedRoomEligible = eligible;
    voiceState.viewedRoomIsDm = isDm;
    voiceState.viewedPartnerUid = partnerUid;

    if (eligible) {
        voiceState.viewedParticipantsUnsub = onValue(ref(db, `voiceRooms/${chatId}/participants`), (snap) => {
            if (voiceState.viewedChatId !== chatId) return;
            voiceState.viewedParticipants = snap.val() || {};
            renderChatVoiceButton();
            renderVoiceStage();
        }, () => {});
    }

    renderChatVoiceButton();
    renderVoiceStage();
}

export function syncAccess() {
    const allowed = isVoiceBetaAllowed();
    syncIncomingCallsWatcher();
    if (!allowed) {
        if (voiceState.activeRoomId) {
            leaveVoiceRoom({ reason: 'Beta voice access ended.' });
        }
        Array.from(voiceState.groupVcWatchers.keys()).forEach((gid) => {
            const w = voiceState.groupVcWatchers.get(gid);
            const catEl = w ? document.getElementById(`group-voice-cat-${w.safeGid}`) : null;
            if (catEl) catEl.style.display = 'none';
            teardownGroupVoiceWatcher(gid);
        });
        detachViewedRoomWatcher();
        voiceState.viewedRoomEligible = false;
        renderChatVoiceButton();
        renderVoiceStage();
        renderVoiceConnectedBars();
        return;
    }
    document.querySelectorAll('.sidebar-group-wrap[data-group-id]').forEach((container) => {
        const gid = container.dataset.groupId;
        if (gid) {
            const existingW = voiceState.groupVcWatchers.get(gid);
            mountGroupVoiceSidebar(container, gid, existingW?.chatData || { groupId: gid });
        }
    });
    if (voiceState.viewedChatId) {
        onActiveChatChanged(voiceState.viewedChatId, voiceState.viewedChatData);
    } else {
        renderChatVoiceButton();
        renderVoiceStage();
        renderVoiceConnectedBars();
    }
}

function wireHeaderVoiceButton() {
    const btn = document.getElementById('chat-voice-btn');
    if (!btn || btn.dataset.voiceWired) return;
    btn.dataset.voiceWired = '1';
    btn.onclick = () => {
        if (!isVoiceBetaAllowed() || !voiceState.viewedRoomEligible || !voiceState.viewedChatId) return;
        const isInThisRoom = Boolean(voiceState.activeRoomId && voiceState.activeRoomId === voiceState.viewedChatId);
        if (isInThisRoom) {
            voiceState.stageCollapsed = !voiceState.stageCollapsed;
            renderVoiceStage();
        } else {
            unlockVoiceAudioContext();
            joinVoiceRoom(voiceState.viewedChatId, voiceState.viewedChatData, {
                isDm: voiceState.viewedRoomIsDm,
                partnerUid: voiceState.viewedPartnerUid
            });
        }
    };
}

if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', wireHeaderVoiceButton);
    } else {
        wireHeaderVoiceButton();
    }
}

if (typeof window !== 'undefined') {
    const flushVoiceOnExit = () => {
        if (voiceState.activeRoomId) {
            leaveVoiceRoom({ silent: true });
        }
    };
    window.addEventListener('pagehide', flushVoiceOnExit);
    window.addEventListener('beforeunload', flushVoiceOnExit);
}

if (typeof Orion.onBetaStatusChange === 'function') {
    Orion.onBetaStatusChange(() => syncAccess());
}

const OrionVoice = {
    joinVoiceRoom,
    leaveVoiceRoom,
    toggleVoiceMute,
    toggleVoiceDeafen,
    onActiveChatChanged,
    mountGroupVoiceSidebar,
    openCreateVoiceChannelModal,
    syncAccess,
    refreshWatchTogetherButtons: () => {
        renderVoiceStage();
        renderVoiceConnectedBars();
    },
    forceDisconnect: (reason) => leaveVoiceRoom({ reason: reason || 'Disconnected from voice.' }),
    isConnected: () => Boolean(voiceState.activeRoomId),
    getAllVoiceChannelsForSwitcher: () => {
        if (!isVoiceBetaAllowed()) return [];
        const items = [];
        voiceState.groupVcWatchers.forEach((watcher, groupId) => {
            const groupTitle = watcher?.chatData?.groupTitle || watcher?.chatData?.title || 'Group';
            const channels = Object.values(watcher?.channelsMap || {}).filter((vc) => vc && vc.id && vc.name);
            channels.forEach((vc) => {
                const roomId = `vc_${groupId}_${vc.id}`;
                const pMap = voiceState.vcRoomWatchers.get(roomId)?.participants || {};
                const count = Object.values(pMap).filter((p) => p && p.uid).length;
                items.push({
                    groupId,
                    groupTitle,
                    vcId: vc.id,
                    roomId,
                    name: vc.name,
                    maxMembers: Math.max(0, Number(vc.maxMembers || 0)),
                    count,
                    isActive: voiceState.activeRoomId === roomId
                });
            });
        });
        return items;
    }
};

if (typeof window !== 'undefined') {
    window.OrionVoice = OrionVoice;
}
Orion.voice = OrionVoice;

export default OrionVoice;
