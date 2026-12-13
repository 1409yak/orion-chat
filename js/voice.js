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
    serverTimestamp
} from './config.js';

const DEFAULT_ICE_SERVERS = [
    { urls: 'stun:stun.cloudflare.com:3478' },
    { urls: 'stun:stun.l.google.com:19302' }
];

const SPEAKING_RMS_THRESHOLD = 0.028;
const CALL_RING_TIMEOUT_MS = 30000;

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
    activePartnerUid: null,
    activeParticipants: {},
    activeParticipantsUnsub: null,
    activeSignalsUnsub: null,
    activeConnMonitorUnsub: null,
    outgoingCallPath: null,
    outgoingCallTimer: null,

    localStream: null,
    audioCtx: null,
    localAnalyser: null,
    localSource: null,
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
    return Boolean(typeof Orion.isBetaUser === 'function' && Orion.isBetaUser());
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

function ensureAudioContext() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!voiceState.audioCtx || voiceState.audioCtx.state === 'closed') {
        voiceState.audioCtx = new Ctx();
    }
    if (voiceState.audioCtx.state === 'suspended') {
        voiceState.audioCtx.resume().catch(() => {});
    }
    return voiceState.audioCtx;
}

function computeAnalyserRms(analyser, buf) {
    if (!analyser || !buf) return 0;
    analyser.getByteTimeDomainData(buf);
    let sumSq = 0;
    for (let i = 0; i < buf.length; i++) {
        const norm = (buf[i] - 128) / 128;
        sumSq += norm * norm;
    }
    return Math.sqrt(sumSq / buf.length);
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
    const stageEl = document.getElementById('voice-stage-panel');
    if (!stageEl) return;
    stageEl.querySelectorAll('.voice-participant-card[data-uid]').forEach((card) => {
        const uid = card.dataset.uid;
        let isSpeaking = false;
        if (uid === myUid) {
            isSpeaking = Boolean(voiceState.activeRoomId && !voiceState.muted && !voiceState.deafened && voiceState.localSpeaking);
        } else {
            const peer = voiceState.peers.get(uid);
            const pData = voiceState.viewedParticipants?.[uid];
            const pref = getPeerAudioPref(uid);
            isSpeaking = Boolean(peer?.speaking && !pData?.muted && !pData?.deafened && !pref.muted && !voiceState.deafened);
        }
        card.classList.toggle('is-speaking', isSpeaking);
    });
}

function startSpeakingLoop() {
    if (voiceState.speakingTimer) return;
    const localBuf = new Uint8Array(128);
    const remoteBuf = new Uint8Array(128);
    voiceState.speakingTimer = setInterval(() => {
        let changed = false;
        if (voiceState.localAnalyser && !voiceState.muted && !voiceState.deafened) {
            const rms = computeAnalyserRms(voiceState.localAnalyser, localBuf);
            const next = rms > SPEAKING_RMS_THRESHOLD;
            if (next !== voiceState.localSpeaking) {
                voiceState.localSpeaking = next;
                changed = true;
            }
        } else if (voiceState.localSpeaking) {
            voiceState.localSpeaking = false;
            changed = true;
        }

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

function renderChatVoiceButton() {
    const btn = document.getElementById('chat-voice-btn');
    if (!btn) return;
    if (!isVoiceBetaAllowed() || !voiceState.viewedRoomEligible || !voiceState.viewedChatId) {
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
    btn.title = isInThisRoom ? 'Voice Stage (Connected)' : (count > 0 ? `Join Voice (${count} active)` : 'Join Voice');

    const labelEl = btn.querySelector('.voice-btn-label');
    const dotEl = btn.querySelector('.voice-btn-live-dot');
    const countEl = btn.querySelector('.voice-btn-count');

    if (labelEl) {
        labelEl.textContent = isInThisRoom ? 'In Voice' : (count > 0 ? '' : 'Join Voice');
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

    if (!isVoiceBetaAllowed() || !voiceState.viewedRoomEligible || !voiceState.viewedChatId) {
        stage.style.display = 'none';
        closeVoiceUserPopover();
        return;
    }

    const participants = getParticipantListForViewedRoom();
    const isInThisRoom = Boolean(voiceState.activeRoomId && voiceState.activeRoomId === voiceState.viewedChatId);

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

    const roomLabel = resolveRoomDisplayName(voiceState.viewedChatId, voiceState.viewedChatData);
    if (titleEl) titleEl.textContent = roomLabel;
    if (countEl) countEl.textContent = `${participants.length} ${participants.length === 1 ? 'connected' : 'connected'}`;

    if (actionBtn) {
        actionBtn.textContent = voiceState.joining ? 'Connecting...' : (isInThisRoom ? 'Leave' : 'Join Voice');
        actionBtn.disabled = voiceState.joining;
        actionBtn.classList.toggle('is-leave', isInThisRoom);
        actionBtn.onclick = () => {
            if (isInThisRoom) {
                leaveVoiceRoom();
            } else {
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
        const muteBtn = bar.querySelector('.voice-bar-mute-btn');
        const deafenBtn = bar.querySelector('.voice-bar-deafen-btn');
        const leaveBtn = bar.querySelector('.voice-bar-leave-btn');

        if (roomLabel) roomLabel.textContent = voiceState.activeRoomName || 'Voice Room';
        if (roomBtn) {
            roomBtn.onclick = () => {
                if (voiceState.activeRoomId && typeof window.openChat === 'function') {
                    window.openChat(voiceState.activeRoomId, voiceState.activeRoomName || 'Voice Room');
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
        if (leaveBtn) {
            leaveBtn.innerHTML = window.getOrionSvg('phoneOff', 15);
            leaveBtn.title = 'Disconnect';
            leaveBtn.onclick = () => leaveVoiceRoom();
        }
    });
}

function closeVoiceUserPopover() {
    const pop = document.getElementById('voice-user-popover');
    if (pop) pop.style.display = 'none';
    voiceState.popoverTargetUid = null;
}

function openVoiceUserPopover(participant, anchorEl) {
    const pop = document.getElementById('voice-user-popover');
    if (!pop || !participant?.uid || !anchorEl) return;
    if (voiceState.popoverTargetUid === participant.uid && pop.style.display === 'block') {
        closeVoiceUserPopover();
        return;
    }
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

export async function joinVoiceRoom(roomId, chatData = null, options = {}) {
    if (!isVoiceBetaAllowed()) {
        showNotification('Voice calls are currently restricted to Admin & invited Beta Testers.', 'error');
        return false;
    }
    const myUid = getMyUid();
    if (!myUid || !roomId || voiceState.joining) return false;
    if (voiceState.activeRoomId === roomId) return true;

    if (!window.isSecureContext && !/^(localhost|127\.0\.0\.1)$/i.test(window.location?.hostname || '')) {
        showNotification('Microphone requires a secure HTTPS context or updated Orion APK.', 'error');
        return false;
    }

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        showNotification('Microphone access is unavailable in this browser/WebView — update to the latest Orion APK.', 'error');
        return false;
    }

    voiceState.joining = true;
    renderVoiceStage();

    let stream = null;
    try {
        stream = await navigator.mediaDevices.getUserMedia({
            audio: {
                echoCancellation: true,
                noiseSuppression: true,
                autoGainControl: true
            },
            video: false
        });
    } catch (err) {
        voiceState.joining = false;
        renderVoiceStage();
        const errName = err?.name || '';
        if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
            showNotification('No microphone device found — connect a mic and try again.', 'error');
        } else if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError' || errName === 'SecurityError') {
            showNotification('Microphone permission denied — allow mic access in Android App Settings or update to the latest Orion APK', 'error');
        } else {
            showNotification(`Could not access microphone (${errName || 'error'}): ${err?.message || 'check device settings'}`, 'error');
        }
        return false;
    }

    // Leave any previous active room cleanly before joining the new one
    if (voiceState.activeRoomId) {
        await leaveVoiceRoom({ silent: true });
    }

    try {
        voiceState.localStream = stream;
        voiceState.muted = false;
        voiceState.deafened = false;
        voiceState.wasMutedBeforeDeafen = false;
        voiceState.activeRoomId = roomId;
        voiceState.activeRoomName = resolveRoomDisplayName(roomId, chatData || allChatsStore.get(roomId));
        voiceState.activeRoomIsDm = Boolean(options.isDm);
        voiceState.activePartnerUid = options.partnerUid || null;
        voiceState.stageCollapsed = false;

        const ctx = ensureAudioContext();
        if (ctx) {
            try {
                const src = ctx.createMediaStreamSource(stream);
                const analyser = ctx.createAnalyser();
                analyser.fftSize = 256;
                analyser.smoothingTimeConstant = 0.5;
                src.connect(analyser);
                voiceState.localSource = src;
                voiceState.localAnalyser = analyser;
            } catch (_) {}
        }
        startSpeakingLoop();

        const iceServers = await fetchVoiceIceServers();
        if (voiceState.activeRoomId !== roomId) {
            // Aborted while fetching ICE
            voiceState.joining = false;
            return false;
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

        voiceState.activeParticipantsUnsub = onValue(ref(db, `voiceRooms/${roomId}/participants`), (snap) => {
            if (voiceState.activeRoomId !== roomId) return;
            const val = snap.val() || {};
            voiceState.activeParticipants = val;
            if (voiceState.viewedChatId === roomId) {
                voiceState.viewedParticipants = val;
            }

            const activePeerUids = new Set(Object.keys(val).filter((uid) => uid && uid !== myUid));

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
        });

        voiceState.joining = false;
        renderChatVoiceButton();
        renderVoiceStage();
        renderVoiceConnectedBars();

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
    const myUid = getMyUid();

    voiceState.activeRoomId = null;
    voiceState.activeRoomName = '';
    voiceState.activeRoomIsDm = false;
    voiceState.activePartnerUid = null;
    voiceState.activeParticipants = {};
    voiceState.muted = false;
    voiceState.deafened = false;
    voiceState.wasMutedBeforeDeafen = false;
    voiceState.joining = false;

    clearOutgoingCallInvite();
    stopSpeakingLoop();
    closeVoiceUserPopover();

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

    if (voiceState.localSource) {
        try { voiceState.localSource.disconnect(); } catch (_) {}
        voiceState.localSource = null;
    }
    voiceState.localAnalyser = null;

    if (voiceState.localStream) {
        voiceState.localStream.getTracks().forEach((track) => {
            try { track.stop(); } catch (_) {}
        });
        voiceState.localStream = null;
    }

    if (voiceState.audioCtx && voiceState.audioCtx.state !== 'closed') {
        try { await voiceState.audioCtx.close(); } catch (_) {}
    }
    voiceState.audioCtx = null;

    if (roomId && myUid) {
        await Promise.allSettled([
            remove(ref(db, `voiceRooms/${roomId}/participants/${myUid}`)),
            remove(ref(db, `voiceRooms/${roomId}/signals/${myUid}`))
        ]);
    }

    renderChatVoiceButton();
    renderVoiceStage();
    renderVoiceConnectedBars();

    if (options.reason && !options.silent) {
        showNotification(options.reason, 'info');
    }
}

function syncLocalMediaAndPresenceState() {
    const effectiveMicOff = Boolean(voiceState.muted || voiceState.deafened);
    if (voiceState.localStream) {
        voiceState.localStream.getAudioTracks().forEach((t) => {
            t.enabled = !effectiveMicOff;
        });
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
    syncLocalMediaAndPresenceState();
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
    syncLocalMediaAndPresenceState();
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
    const isBetaGroup = isBetaChatOrGroup(chatId, effectiveData);
    const isChannelOrGroup = Boolean(
        effectiveData.isGroup ||
        effectiveData.isChannel ||
        effectiveData.type === 'channel' ||
        effectiveData.groupId ||
        effectiveData.isSystem ||
        effectiveData.isSavedMessages ||
        chatId === 'saved_messages' ||
        chatId === 'channel_orion_updates' ||
        chatId === 'channel_bug_reports'
    );

    let eligible = false;
    let isDm = false;
    let partnerUid = null;

    if (isBetaGroup) {
        eligible = true;
    } else if (!isChannelOrGroup && chatId.includes('_')) {
        const parts = chatId.split('_');
        if (parts.length === 2 && parts.includes(myUid)) {
            partnerUid = parts.find((id) => id !== myUid) || null;
            if (partnerUid && typeof Orion.isUserBetaOrAdmin === 'function') {
                eligible = await Orion.isUserBetaOrAdmin(partnerUid);
                isDm = eligible;
            }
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
        detachViewedRoomWatcher();
        voiceState.viewedRoomEligible = false;
        renderChatVoiceButton();
        renderVoiceStage();
        renderVoiceConnectedBars();
        return;
    }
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
    window.addEventListener('beforeunload', () => {
        if (voiceState.activeRoomId) {
            leaveVoiceRoom({ silent: true });
        }
    });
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
    syncAccess,
    forceDisconnect: (reason) => leaveVoiceRoom({ reason: reason || 'Disconnected from voice.' }),
    isConnected: () => Boolean(voiceState.activeRoomId)
};

if (typeof window !== 'undefined') {
    window.OrionVoice = OrionVoice;
}
Orion.voice = OrionVoice;

export default OrionVoice;
