/* OrionWeb/js/commands.js — Special Commands, /quote, [countdown], Polls & Games Engine */

import { orionState, Orion, getChatMessagesBasePath, db, activeLobbyCardUnsubs, showNotification, auth, openAnimatedModal, closeAnimatedModal, formatMoney, escapeHTML, currentChatMemberNames, currentChatMemberPics, formatOrionUserHandle, getDisplayName, sanitizeMojibakeEmoji, getStickerDisplayName, stickerMetadataCache, BUG_REPORTS_CHANNEL_ID, isSystemChannelId, isSavedMessagesChatId, allChatsStore, ref, onValue, runTransaction, update, get, onDisconnect, push, remove, set, serverTimestamp, onChildAdded, increment, query, orderByChild, limitToLast } from './config.js';

import { triggerCameraCapture } from './uploads.js';

// Late-bound cross-module callbacks registered on Orion.fn
const patchMessageElementInPlace = (...args) => Orion.fn.patchMessageElementInPlace?.(...args);
const attachTouchQuickActionsToggle = (...args) => Orion.fn.attachTouchQuickActionsToggle?.(...args);
const assembleMessageWrapper = (...args) => Orion.fn.assembleMessageWrapper?.(...args);
const openStickerPackPreview = (...args) => Orion.fn.openStickerPackPreview?.(...args);
const syncReactionsContainerInPlace = (...args) => Orion.fn.syncReactionsContainerInPlace?.(...args);
const autoResizeMessageInput = (...args) => Orion.fn.autoResizeMessageInput?.(...args);
const updateInputButtons = (...args) => Orion.fn.updateInputButtons?.(...args);
const syncComposerTypingMode = (...args) => Orion.fn.syncComposerTypingMode?.(...args);
const sendMessage = (...args) => Orion.fn.sendMessage?.(...args);

window.patchPollElementInPlace = function(msgId, msgData) {
    if (!msgId || !msgData) return;
    const cont = document.getElementById('messages-container');
    const wrap = cont?.querySelector(`[data-msg-id="${msgId}"]`);
    if (!wrap) return;
    const pollObj = msgData.poll || (msgData.options ? msgData : null);
    if (!pollObj) return;
    const bubble = wrap.querySelector('.poll-bubble');
    if (bubble) {
        bubble._replyData = {
            messageId: msgId,
            text: pollObj.question ? `[Poll: ${pollObj.question}]` : '[Poll]',
            senderName: msgData.sender_name || bubble.dataset.senderName || 'User'
        };
        const card = bubble.querySelector('.orion-poll-card');
        if (card) {
            patchPollCardInPlace(card, msgId, pollObj);
        } else {
            bubble.replaceChildren(createPollCardElement(msgId, pollObj));
        }
    } else if (typeof patchMessageElementInPlace === 'function') {
        patchMessageElementInPlace(wrap, msgId, msgData);
    }
};

window.watchPollLive = function(chatId, msgId) {
    if (!chatId || !msgId) return;
    if (!window._watchedPolls) window._watchedPolls = new Set();
    const watchKey = `${chatId}:${msgId}`;
    if (window._watchedPolls.has(watchKey)) return;
    window._watchedPolls.add(watchKey);

    const msgBasePath = getChatMessagesBasePath(chatId);
    if (!msgBasePath) return;
    const pollRef = ref(db, `${msgBasePath}/${msgId}`);
    const unsub = onValue(pollRef, (snap) => {
        if (chatId !== orionState.currentChatId) return;
        const cont = document.getElementById('messages-container');
        if (!snap.exists()) {
            const el = cont?.querySelector(`[data-msg-id="${msgId}"]`);
            if (el) {
                let nextEl = el.nextElementSibling;
                while (nextEl && (!nextEl.dataset || !nextEl.dataset.msgId)) {
                    nextEl = nextEl.nextElementSibling;
                }
                el.remove();
                if (nextEl && typeof window.updateMessageGrouping === 'function') window.updateMessageGrouping(nextEl);
                if (cont && typeof window.syncDateDividers === 'function') window.syncDateDividers(cont);
            }
            window.chatMessageCache.get(chatId)?.messages?.delete(msgId);
            return;
        }
        const updatedData = snap.val();
        const cacheEntry = window.chatMessageCache.get(chatId);
        if (cacheEntry?.messages) {
            cacheEntry.messages.set(msgId, updatedData);
        }
        window.patchPollElementInPlace(msgId, updatedData);
    });

    window.registerChatCleanup(() => {
        unsub();
        window._watchedPolls.delete(watchKey);
    });
};

if (orionState.activeGameId === undefined) orionState.activeGameId = null;

if (orionState.activeGameChatId === undefined) orionState.activeGameChatId = null;

if (orionState.activeLobbyPlayerRef === undefined) orionState.activeLobbyPlayerRef = null;

if (orionState.gameStartedLocally === undefined) orionState.gameStartedLocally = false;

let canSkipPrize = false;

let prizeTimeout = null;

let flagsRoundTimerId = null;

let flagsNextRoundTimeoutId = null;

let flagsStealSkipDelayTimeoutId = null;

let flagsIsRoundLocked = false;

let flagsIsChestLocked = false;

let flagsCurrentRoundId = 0;

let flagsLastRenderedFinishedGameId = null;

let flagsTimeoutFinishSubmitted = false;

let availableFlags = [];

if (orionState.lobbyGameUnsub === undefined) orionState.lobbyGameUnsub = null;

let wordleGameUnsub = null;

let flagsGameUnsub = null;

let doodleUnsubs = [];

let currentDoodleTurn = -1;

let isSubmittingDoodleGuess = false;

let isAdvancingDoodleTurn = false;

let activeDoodleTimerInt = null;

let activeDoodleChoiceTimerInt = null;

let activeDoodleRevealTimeout = null;

let lastNotifiedDoodleAdvanceAt = 0;

let podiumCloseTimeout = null;

function clearDoodleTimers() {
    if (activeDoodleTimerInt) {
        clearInterval(activeDoodleTimerInt);
        activeDoodleTimerInt = null;
    }
    if (activeDoodleChoiceTimerInt) {
        clearInterval(activeDoodleChoiceTimerInt);
        activeDoodleChoiceTimerInt = null;
    }
    if (activeDoodleRevealTimeout) {
        clearTimeout(activeDoodleRevealTimeout);
        activeDoodleRevealTimeout = null;
    }
}

export function cleanupLobbyCardListeners() {
    activeLobbyCardUnsubs.forEach(unsub => {
        if (typeof unsub === 'function') unsub();
    });
    activeLobbyCardUnsubs.clear();
}

export function normalizeGameTypeKey(rawType) {
    const t = String(rawType || '').toLowerCase().trim();
    if (t === 'uno' || t.includes('uno')) return 'uno';
    if (t === 'monopoly' || t.includes('monopoly')) return 'monopoly';
    if (t === 'wordle' || t === 'word rush') return 'wordle';
    if (t === 'doodle' || t === 'doodle dash') return 'doodle';
    if (t === 'spy' || t.includes('spy')) return 'spy';
    return 'flags';
}

export function getGameDisplayTitle(rawType) {
    const key = normalizeGameTypeKey(rawType);
    if (key === 'uno') return 'UNO No Mercy';
    if (key === 'monopoly') return 'Monopoly';
    if (key === 'wordle') return 'Word Rush';
    if (key === 'doodle') return 'Doodle Dash';
    if (key === 'spy') return 'Spy';
    return 'World Flags';
}

function getGameEmojiIcon(rawType) {
    const key = normalizeGameTypeKey(rawType);
    if (key === 'uno') return '🃏';
    if (key === 'monopoly') return '🎩';
    if (key === 'wordle') return '📝';
    if (key === 'doodle') return '🎨';
    if (key === 'spy') return '🕵️';
    return '🚩';
}

function getGameBadgeLabel(rawType) {
    const key = normalizeGameTypeKey(rawType);
    if (key === 'uno') return 'NO MERCY';
    if (key === 'monopoly') return 'MONOPOLY';
    if (key === 'wordle') return 'WORD RUSH';
    if (key === 'doodle') return 'DOODLE';
    if (key === 'spy') return 'SPY';
    return 'FLAGS';
}

function getGameBadgeColorClass(rawType) {
    const key = normalizeGameTypeKey(rawType);
    if (key === 'wordle') return 'is-green';
    if (key === 'doodle') return 'is-cyan';
    if (key === 'spy') return 'is-crimson';
    return 'is-gold';
}

function getPlayerDisplayName(playerEntry) {
    if (!playerEntry) return 'Player';
    if (typeof playerEntry === 'string') return playerEntry;
    return playerEntry.name || 'Player';
}

function cleanupDoodleListeners() {
    clearDoodleTimers();
    doodleUnsubs.forEach(u => {
        if (typeof u === 'function') u();
    });
    doodleUnsubs = [];
    const cvs = document.getElementById('doodle-canvas');
    if (cvs) {
        cvs.onpointerdown = null;
        cvs.onpointermove = null;
        cvs.onpointerup = null;
        cvs.onpointercancel = null;
    }
}

let podiumLiveUnsub = null;

export function cleanupPodiumLiveListener() {
    if (podiumLiveUnsub) {
        podiumLiveUnsub();
        podiumLiveUnsub = null;
    }
}

export function isGameInProgressStatus(status) {
    return ['playing', 'active', 'choosing', 'reveal', 'clues', 'voting', 'spy_guess', 'round_recap'].includes(status);
}

function buildLockedPlayersSnapshot(playersObj = {}) {
    const snapshot = {};
    Object.entries(playersObj || {}).forEach(([uid, p]) => {
        if (!p || typeof p !== 'object') return;
        const uname = getPlayerDisplayName(p);
        snapshot[uid] = {
            uid,
            username: uname,
            name: uname,
            avatar: p.avatar || '',
            nameplate: p.nameplate || null,
            joinedAt: p.joinedAt || Date.now(),
            leftLobby: false,
            active: true
        };
    });
    return snapshot;
}

function getMergedGameRoster(gameData) {
    if (!gameData || typeof gameData !== 'object') return [];
    const locked = gameData.lockedPlayers || {};
    const players = gameData.players || {};
    const results = gameData.results || {};
    const scores = gameData.scores || {};
    const uidSet = new Set([
        ...Object.keys(locked),
        ...Object.keys(results),
        ...Object.keys(players)
    ]);
    return Array.from(uidSet).map(uid => {
        const l = (locked[uid] && typeof locked[uid] === 'object') ? locked[uid] : {};
        const p = (players[uid] && typeof players[uid] === 'object') ? players[uid] : {};
        const r = (results[uid] && typeof results[uid] === 'object') ? results[uid] : {};
        const goldVal = r.gold ?? p.gold ?? scores[uid] ?? l.gold ?? 0;
        const scoreVal = r.score ?? p.score ?? scores[uid] ?? l.score ?? 0;
        const attemptsVal = r.attempts ?? p.attempts ?? r.guesses ?? p.guesses ?? 0;
        const wonVal = Boolean(r.won ?? p.won ?? r.solved ?? p.solved);
        const finishedAtVal = r.finishedAt ?? p.finishedAt ?? null;
        const finishedVal = Boolean(r.finished ?? p.finished ?? finishedAtVal);
        const leftLobbyVal = Boolean(p.leftLobby ?? l.leftLobby ?? r.leftLobby);
        return {
            uid,
            name: l.username || l.name || p.username || p.name || r.username || r.name || 'Player',
            avatar: l.avatar || p.avatar || r.avatar || '',
            nameplate: l.nameplate || p.nameplate || r.nameplate || null,
            joinedAt: l.joinedAt || p.joinedAt || 0,
            gold: Number(goldVal || 0),
            score: Number(scoreVal || 0),
            attempts: Number(attemptsVal || 0),
            guesses: Number(attemptsVal || 0),
            won: wonVal,
            solved: wonVal,
            finished: finishedVal,
            finishedAt: finishedAtVal,
            leftLobby: leftLobbyVal,
            active: !leftLobbyVal
        };
    });
}

function rankWordRushRoster(roster) {
    return [...roster].sort((a, b) => {
        if (a.won !== b.won) return a.won ? -1 : 1;
        if (a.won && b.won) {
            if (a.attempts !== b.attempts) return a.attempts - b.attempts;
            return (a.finishedAt || Infinity) - (b.finishedAt || Infinity);
        }
        if (a.finished !== b.finished) return a.finished ? -1 : 1;
        if (a.finished && b.finished) {
            return (a.finishedAt || Infinity) - (b.finishedAt || Infinity);
        }
        if (a.leftLobby !== b.leftLobby) return a.leftLobby ? 1 : -1;
        return (a.joinedAt || 0) - (b.joinedAt || 0);
    });
}

function computeWordRushSolvePoints(attempts, targetWord = '', startedAt = null, nowTs = Date.now()) {
    const parsedAttempts = Number(attempts);
    const safeAttempts = Number.isFinite(parsedAttempts)
        ? Math.max(1, Math.min(6, Math.round(parsedAttempts)))
        : 6;
    const attemptBonus = (6 - safeAttempts) * 2; // 0..10 pts for fewer guesses
    const parsedStart = Number(startedAt);
    let speedBonus = 3; // Safe fallback when startedAt is unavailable
    if (Number.isFinite(parsedStart) && parsedStart > 0) {
        const elapsedSec = Math.max(0, Math.floor((nowTs - parsedStart) / 1000));
        speedBonus = elapsedSec <= 120 ? Math.max(1, Math.min(5, Math.ceil((120 - elapsedSec) / 24))) : 0;
    }
    const wordLen = String(targetWord || '').trim().length;
    const lengthBonus = wordLen > 5 ? Math.min(5, wordLen - 5) : 0;
    const total = 10 + attemptBonus + speedBonus + lengthBonus;
    return Number.isFinite(total) ? Math.max(10, Math.round(total)) : 10;
}

async function checkAndFinalizeWordleIfComplete(chatId, gameId, gameData) {
    if (!chatId || !gameId || !gameData) return false;
    if (gameData.status === 'finished') return true;
    const roster = getMergedGameRoster(gameData);
    const timerExpired = Boolean(gameData.endTime && window.getServerTime() >= gameData.endTime);
    const allResolved = roster.length > 0 && roster.every(p => p.finished || p.leftLobby);
    if (!allResolved && !timerExpired) return false;

    const gameRef = ref(db, `games/${chatId}/${gameId}`);
    try {
        const txRes = await runTransaction(gameRef, (current) => {
            if (!current) return current;
            if (current.status === 'finished') return;
            current.status = 'finished';
            current.finishedAt = window.getServerTime();
            return current;
        });
        if (gameData.inviteMsgId) {
            update(ref(db, `messages/${chatId}/${gameData.inviteMsgId}`), { expired: true }).catch(() => {});
        }
        if (txRes.committed && auth?.currentUser && !isSystemChannelId(chatId)) {
            const finalData = txRes.snapshot?.val() || gameData;
            const winners = rankWordRushRoster(getMergedGameRoster(finalData)).filter((p) => p.won);
            const word = String(finalData.targetWord || '').trim().toUpperCase();
            if (winners.length > 0 && word) {
                const winLines = winners.map((w) => {
                    const rawScore = Number(w.score);
                    const pts = Math.max(10, (Number.isFinite(rawScore) && rawScore > 0)
                        ? Math.round(rawScore)
                        : computeWordRushSolvePoints(w.attempts, word, finalData.startedAt || finalData.startTime, w.finishedAt || finalData.finishedAt || Date.now()));
                    return `🎉 ${getPlayerDisplayName(w)} got the word '${word}'! (+${pts} pts)`;
                });
                const winMsgRef = push(ref(db, `messages/${chatId}`));
                const myUid = auth.currentUser.uid;
                const myName = getPlayerDisplayName(window.currentUserData || { name: window.currentUsername });
                update(winMsgRef, {
                    sender: myUid,
                    sender_id: myUid,
                    sender_name: myName,
                    text: winLines.join('\n'),
                    timestamp: typeof window.getServerTime === 'function' ? window.getServerTime() : Date.now(),
                    createdAt: serverTimestamp()
                }).catch(() => {});
            }
        }
        return true;
    } catch (_) {
        return false;
    }
}

async function startGame(gameId, chatId = orionState.activeGameChatId || orionState.currentChatId) {
    if (!chatId || !gameId) {
        console.error('[Game] startGame called without chatId or gameId:', { chatId, gameId });
        return;
    }

    try {
        const targetGameRef = ref(db, `games/${chatId}/${gameId}`);
        const freshGameSnap = await get(targetGameRef);
        const gData = freshGameSnap.val();
        if (!gData) {
            console.error('[Game] startGame failed: game node not found at', `games/${chatId}/${gameId}`);
            showNotification("Game lobby no longer exists.", "error");
            return;
        }

        const freshPlayersList = Object.keys(gData.players || {});
        const lobbyType = normalizeGameTypeKey(gData.type || gData.gameType);
        if (lobbyType === 'spy') {
            if (freshPlayersList.length < 3) {
                return showNotification("Need at least 3 players to start Spy!", "error");
            }
            await window.startSpyGame(chatId, gameId);
            return;
        }
        if (freshPlayersList.length < 2) {
            return showNotification("Waiting for at least one more player to join!", "error");
        }

        const now = window.getServerTime();
        const lockedPlayers = buildLockedPlayersSnapshot(gData.players || {});

        if (lobbyType === 'doodle') {
            let rounds = 3;
            const activeRoundBtn = document.querySelector('.round-btn.active');
            if (activeRoundBtn) rounds = parseInt(activeRoundBtn.getAttribute('data-val'), 10) || 3;

            const firstDrawerUid = freshPlayersList[0];
            const options = [];
            while (options.length < 3) {
                const word = DOODLE_WORDS[Math.floor(Math.random() * DOODLE_WORDS.length)];
                if (!options.includes(word)) options.push(word);
            }

            const durationMs = 60000;
            lastNotifiedDoodleAdvanceAt = 0;
            await update(targetGameRef, {
                status: 'choosing',
                type: 'doodle',
                gameType: 'Doodle Dash',
                rosterLocked: true,
                lockedPlayers,
                startTime: now,
                startedAt: now,
                endTime: now + durationMs,
                turnOrder: freshPlayersList,
                currentTurnIndex: 0,
                currentRound: 1,
                maxRounds: rounds,
                drawer: firstDrawerUid,
                drawerUid: firstDrawerUid,
                wordOptions: options,
                guessedPlayers: null,
                turnLocks: null,
                lastAdvanceReason: null,
                lastAdvanceAt: null,
                turnExpiresAt: now + 10000 // 10 seconds to choose
            });
        } else if (lobbyType === 'wordle') {
            const targetWord = WORD_RUSH_WORDS[Math.floor(Math.random() * WORD_RUSH_WORDS.length)];
            const durationMs = 5 * 60000;
            await update(targetGameRef, {
                status: 'playing',
                type: 'wordle',
                gameType: 'Word Rush',
                rosterLocked: true,
                lockedPlayers,
                targetWord: targetWord,
                startTime: now,
                startedAt: now,
                endTime: now + durationMs
            });
        } else {
            const slider = document.getElementById('game-duration-slider');
            const duration = (slider ? parseInt(slider.value, 10) : 5) || 5;
            const durationMs = duration * 60000;
            await update(targetGameRef, {
                status: 'playing',
                type: 'flags',
                gameType: 'World Flags',
                rosterLocked: true,
                lockedPlayers,
                duration: duration,
                startTime: now,
                startedAt: now,
                endTime: now + durationMs
            });
        }
    } catch (err) {
        console.error('[Game] startGame error:', err);
        showNotification('Could not start game: ' + (err.code || err.message || 'Unknown error'), 'error');
    }
}

window.startGame = startGame;

export async function setupGameLobby(gameType = 'flags', existingGameId = null) {
    if (!orionState.currentChatId) {
        showNotification("Please select a chat to play games.", "info");
        return;
    }
    if (!auth.currentUser) {
        showNotification("Please sign in to play games.", "error");
        return;
    }

    if (normalizeGameTypeKey(gameType) === 'uno') {
        if (existingGameId) {
            await window.OrionUno?.openLobby?.(orionState.currentChatId, existingGameId);
        } else {
            await window.OrionUno?.createOrOpenLobby?.(orionState.currentChatId);
        }
        return;
    }
    if (normalizeGameTypeKey(gameType) === 'monopoly') {
        if (existingGameId) {
            await window.OrionMonopoly?.openLobby?.(orionState.currentChatId, existingGameId);
        } else {
            await window.OrionMonopoly?.createOrOpenLobby?.(orionState.currentChatId);
        }
        return;
    }

    if (existingGameId && window.Orion?.activeGame?.gameId === existingGameId) {
        window.Orion.restoreActiveGame?.();
        return;
    }

    window.Orion?.clearActiveGameSession?.();

    if (podiumCloseTimeout) {
        clearTimeout(podiumCloseTimeout);
        podiumCloseTimeout = null;
    }
    cleanupPodiumLiveListener();
    if (orionState.lobbyGameUnsub) {
        orionState.lobbyGameUnsub();
        orionState.lobbyGameUnsub = null;
    }
    if (wordleGameUnsub) {
        wordleGameUnsub();
        wordleGameUnsub = null;
    }
    if (flagsGameUnsub) {
        flagsGameUnsub();
        flagsGameUnsub = null;
    }
    if (typeof clearFlagsGameTimers === 'function') clearFlagsGameTimers();
    flagsIsRoundLocked = false;
    flagsIsChestLocked = false;
    flagsCurrentRoundId++;
    flagsLastRenderedFinishedGameId = null;
    flagsTimeoutFinishSubmitted = false;
    if (orionState.activeLobbyPlayerRef) {
        try { await onDisconnect(orionState.activeLobbyPlayerRef).cancel(); } catch (_) {}
        orionState.activeLobbyPlayerRef = null;
    }
    cleanupDoodleListeners();
    if (typeof window.closeSpyGame === 'function') window.closeSpyGame(false);
    currentDoodleTurn = -1;
    currentDoodleRound = -1;
    currentDoodleStatus = null;
    isSubmittingDoodleGuess = false;
    isAdvancingDoodleTurn = false;
    orionState.gameStartedLocally = false;

    try {
        const chatId = orionState.currentChatId;
        const myUid = auth.currentUser.uid;
        const myName = document.getElementById('current-user-name')?.innerText || auth.currentUser.displayName || 'Player';
        const isCreator = !existingGameId;

        let gameId = existingGameId;
        let gameRef;
        let gameData = null;

        if (isCreator) {
            gameRef = push(ref(db, `games/${chatId}`));
            gameId = gameRef.key;
        } else {
            gameRef = ref(db, `games/${chatId}/${gameId}`);
            const gameSnap = await get(gameRef);
            if (!gameSnap.exists()) {
                showNotification("This game lobby has closed or expired.", "info");
                return;
            }
            gameData = gameSnap.val();

            // Handle 5-minute empty lobby closure
            if (gameData && gameData.emptySince && (Date.now() - gameData.emptySince > 5 * 60 * 1000)) {
                if (gameData.inviteMsgId) {
                    await update(ref(db, `messages/${chatId}/${gameData.inviteMsgId}`), { expired: true });
                }
                await remove(gameRef);
                showNotification("This game lobby expired due to inactivity.", "info");
                return;
            }

            if (gameData && gameData.status === 'finished') {
                openMatchPodiumView(gameId, chatId, gameData);
                return;
            }

            if (gameData && (gameData.rosterLocked || gameData.status !== 'lobby')) {
                const lockedMap = gameData.lockedPlayers || gameData.players || {};
                const myLocked = lockedMap[myUid];
                const myPlayer = gameData.players?.[myUid];
                const myResult = gameData.results?.[myUid];
                const isInLocked = Boolean(myLocked || myPlayer || myResult);

                if (!isInLocked) {
                    showNotification("This game has already started and the roster is locked.", "error");
                    return;
                }

                const hasFinished = Boolean(myResult?.finished || myPlayer?.finished || myPlayer?.finishedAt || myLocked?.finished);
                if (hasFinished) {
                    openMatchPodiumView(gameId, chatId, gameData);
                    return;
                }

                if (myPlayer?.leftLobby || myLocked?.leftLobby) {
                    showNotification("You already left this match.", "info");
                    return;
                }

                showNotification("This game is already in progress!", "error");
                return;
            }
        }

        orionState.activeGameId = gameId;
        orionState.activeGameChatId = chatId;

        const effectiveType = normalizeGameTypeKey((!isCreator && gameData) ? (gameData.type || gameData.gameType) : gameType);
        const displayGameType = getGameDisplayTitle(effectiveType);

        const lobbyTitle = document.getElementById('game-lobby-title');
        if (lobbyTitle) {
            lobbyTitle.innerText = displayGameType;
        }
        const lobbyBadge = document.getElementById('lobby-game-badge');
        if (lobbyBadge) {
            lobbyBadge.className = `orion-game-badge ${getGameBadgeColorClass(effectiveType)}`;
            lobbyBadge.innerText = `${getGameBadgeLabel(effectiveType)} LOBBY`;
        }
        const lobbyCountPill = document.getElementById('lobby-players-count-pill');
        if (lobbyCountPill) {
            lobbyCountPill.innerText = '1 Player';
        }
        const initialDoodleSettings = document.getElementById('doodle-settings');
        if (initialDoodleSettings) {
            initialDoodleSettings.style.display = effectiveType === 'doodle' ? 'flex' : 'none';
        }
        const initialSpySettings = document.getElementById('spy-lobby-settings');
        if (initialSpySettings) {
            initialSpySettings.style.display = effectiveType === 'spy' ? 'flex' : 'none';
            if (effectiveType !== 'spy') initialSpySettings.innerHTML = '';
        }
        const initialDurationGroup = document.getElementById('game-duration-slider')?.closest('.field-group');
        if (initialDurationGroup) {
            initialDurationGroup.style.display = (isCreator && effectiveType === 'flags') ? 'block' : 'none';
        }

        const fgm = document.getElementById('flag-game-lobby-modal');
        if (fgm) openAnimatedModal(fgm);

        const minimizeLobbyBtn = document.getElementById('minimize-lobby-btn');
        if (minimizeLobbyBtn) {
            minimizeLobbyBtn.onclick = () => {
                window.Orion?.minimizeActiveGame?.();
            };
        }

        window.Orion?.setActiveGameSession?.({
            type: effectiveType,
            chatId,
            gameId,
            title: `${displayGameType} Lobby`,
            icon: getGameEmojiIcon(effectiveType),
            statusText: 'Waiting in Lobby',
            isYourTurn: false,
            minimized: false,
            onMinimize: () => {
                if (fgm) closeAnimatedModal(fgm);
            },
            onRestore: () => {
                if (fgm) openAnimatedModal(fgm);
            },
            onLeave: () => {
                document.getElementById('cancel-game-btn')?.click();
            }
        });

        // If creator, setup initial game state under games/${chatId}/${gameId} and send invite message
        const myAvatar = window.currentUserData?.profilePic || '';
        const myNameplate = window.currentUserData?.nameplate || null;
        if (isCreator) {
            const initialGamePayload = {
                gameId: gameId,
                gameType: displayGameType,
                type: effectiveType,
                host: myUid,
                hostId: myUid,
                hostUid: myUid,
                creator: myUid,
                status: 'lobby',
                rosterLocked: false,
                players: {
                    [myUid]: {
                        uid: myUid,
                        username: myName,
                        name: myName,
                        avatar: myAvatar,
                        nameplate: myNameplate,
                        gold: 0,
                        score: 0,
                        joinedAt: serverTimestamp(),
                        leftLobby: false,
                        active: true
                    }
                },
                createdAt: Date.now()
            };
            if (effectiveType === 'spy') {
                initialGamePayload.selectedTheme = SPY_RANDOM_THEME;
                initialGamePayload.totalRounds = SPY_DEFAULT_TOTAL_ROUNDS;
                initialGamePayload.totalMatchRounds = SPY_DEFAULT_TOTAL_ROUNDS;
                initialGamePayload.passesPerRound = SPY_DEFAULT_PASSES_PER_ROUND;
                initialGamePayload.cluePassesPerRound = SPY_DEFAULT_PASSES_PER_ROUND;
            }
            await set(gameRef, initialGamePayload);

            // Send invite through Orion's standard message, unread, sidebar & push pipeline
            let inviteMsgId = null;
            const inviteText = `🎮 ${myName} started a game of ${displayGameType}! Tap Join to play.`;
            const invitePreview = `🎮 Started a game of ${displayGameType}!`;
            const senderBadge = (orionState.isCurrentUserPremium && orionState.currentMyBadge) ? orionState.currentMyBadge : null;
            if (typeof window.Orion?.sendGameInviteMessage === 'function') {
                inviteMsgId = await window.Orion.sendGameInviteMessage({
                    chatId,
                    gameId,
                    gameType: displayGameType,
                    type: effectiveType,
                    text: inviteText,
                    previewText: invitePreview,
                    senderBadge,
                    gameStatus: 'lobby'
                });
            } else {
                const msgRef = push(ref(db, getChatMessagesBasePath(chatId, myUid) || `messages/${chatId}`));
                inviteMsgId = msgRef.key;
                await set(msgRef, {
                    sender: myUid,
                    sender_id: myUid,
                    senderId: myUid,
                    uid: myUid,
                    sender_name: myName,
                    senderName: myName,
                    text: inviteText,
                    isGameInvite: true,
                    gameInvite: true,
                    gameId,
                    gameType: displayGameType,
                    type: effectiveType,
                    gameStatus: 'lobby',
                    timestamp: typeof window.getServerTime === 'function' ? window.getServerTime() : Date.now(),
                    createdAt: serverTimestamp(),
                    sender_badge: senderBadge
                });
            }

            if (inviteMsgId) {
                await update(gameRef, { inviteMsgId });
            }
        }

        // Join the lobby
        const playerRef = ref(db, `games/${chatId}/${gameId}/players/${myUid}`);
        orionState.activeLobbyPlayerRef = playerRef;
        await update(playerRef, {
            uid: myUid,
            username: myName,
            name: myName,
            avatar: myAvatar,
            nameplate: myNameplate,
            gold: 0,
            score: 0,
            joinedAt: serverTimestamp(),
            leftLobby: false,
            active: true
        });
        await update(gameRef, { emptySince: null });
        onDisconnect(playerRef).remove();

        orionState.lobbyGameUnsub = onValue(gameRef, async (snap) => {
            const data = snap.val();
            if (!data) {
                closeAnimatedModal(document.getElementById('flag-game-lobby-modal'));
                if (orionState.lobbyGameUnsub) {
                    orionState.lobbyGameUnsub();
                    orionState.lobbyGameUnsub = null;
                }
                window.Orion?.clearActiveGameSession?.(gameId);
                return;
            }

            if ((data.status === 'playing' || data.status === 'active' || data.status === 'choosing' || data.status === 'reveal' || data.status === 'clues' || data.status === 'voting' || data.status === 'spy_guess' || data.status === 'round_recap') && !orionState.gameStartedLocally) {
                const wasLobbyMinimized = Boolean(window.Orion?.activeGame?.gameId === gameId && window.Orion?.activeGame?.minimized);
                orionState.gameStartedLocally = true;
                orionState.activeGameId = gameId;
                orionState.activeGameChatId = chatId;
                if (orionState.lobbyGameUnsub) {
                    orionState.lobbyGameUnsub();
                    orionState.lobbyGameUnsub = null;
                }
                try { await onDisconnect(playerRef).cancel(); } catch (_) {}
                if (orionState.activeLobbyPlayerRef === playerRef) orionState.activeLobbyPlayerRef = null;
                const resolvedType = normalizeGameTypeKey(data.type || data.gameType || effectiveType);
                if (resolvedType === 'wordle') {
                    closeAnimatedModal(document.getElementById('flag-game-lobby-modal'));
                    startWordleGame(data, gameId, chatId, { startMinimized: wasLobbyMinimized });
                } else if (resolvedType === 'doodle' && data.status !== 'finished') {
                    closeAnimatedModal(document.getElementById('flag-game-lobby-modal'));
                    startDoodleGame(data, gameId, chatId, { startMinimized: wasLobbyMinimized });
                } else if (resolvedType === 'spy' && data.status !== 'finished') {
                    closeAnimatedModal(document.getElementById('flag-game-lobby-modal'));
                    window.openSpyGame(gameId, chatId, { startMinimized: wasLobbyMinimized });
                } else {
                    startLocalGameUI(data, gameId, chatId, { startMinimized: wasLobbyMinimized });
                }
                if (wasLobbyMinimized) {
                    showNotification(`${getGameDisplayTitle(resolvedType)} started! Tap the game pill to play.`, 'info');
                }
                return;
            }

            if (data.status === 'finished') {
                closeAnimatedModal(document.getElementById('flag-game-lobby-modal'));
                if (orionState.lobbyGameUnsub) {
                    orionState.lobbyGameUnsub();
                    orionState.lobbyGameUnsub = null;
                }
                window.Orion?.clearActiveGameSession?.(gameId);
                return;
            }

            const lobbyType = normalizeGameTypeKey(data.type || data.gameType || effectiveType);
            if (lobbyTitle) {
                lobbyTitle.innerText = getGameDisplayTitle(lobbyType);
            }
            if (lobbyBadge) {
                lobbyBadge.className = `orion-game-badge ${getGameBadgeColorClass(lobbyType)}`;
                lobbyBadge.innerText = `${getGameBadgeLabel(lobbyType)} LOBBY`;
            }

            const players = data.players || {};
            const playerUids = Object.keys(players);
            if (lobbyCountPill) {
                lobbyCountPill.innerText = `${playerUids.length} ${playerUids.length === 1 ? 'Player' : 'Players'}`;
            }
            window.Orion?.updateActiveGameStatus?.({
                gameId,
                title: `${getGameDisplayTitle(lobbyType)} Lobby`,
                statusText: `${playerUids.length} in lobby`
            });
            const currentHostUid = getSpyHostUid(data);

            // Host Transfer Logic: If host is missing, oldest remaining player claims host
            if (playerUids.length > 0 && (!currentHostUid || !players[currentHostUid])) {
                const nextHostUid = pickNextLobbyHostUid(players);
                if (nextHostUid && nextHostUid === myUid) {
                    update(gameRef, { host: myUid, hostId: myUid, hostUid: myUid });
                }
            }

            const effectiveHostUid = (currentHostUid && players[currentHostUid]) ? currentHostUid : (pickNextLobbyHostUid(players) || currentHostUid);
            const isHost = Boolean(myUid && effectiveHostUid && myUid === effectiveHostUid);

            const list = document.getElementById('lobby-players-list');
            if (list) {
                list.innerHTML = '';
                playerUids.forEach(uid => {
                    const div = document.createElement('div');
                    div.className = 'selection-item';
                    const isPlayerHost = uid === effectiveHostUid;
                    div.innerText = `\u{1F3AE} ${getPlayerDisplayName(players[uid])} ${isPlayerHost ? '\u{1F451}' : ''}`;
                    list.appendChild(div);
                });
            }

            if (lobbyType === 'spy') {
                renderSpyLobbySettings({ gameRef, data, players, isHost, hostUid: effectiveHostUid });
            } else {
                const spySettingsEl = document.getElementById('spy-lobby-settings');
                if (spySettingsEl) {
                    spySettingsEl.style.display = 'none';
                    spySettingsEl.innerHTML = '';
                }
            }

            const startBtn = document.getElementById('start-game-btn');
            if (startBtn) {
                const durationGroup = document.getElementById('game-duration-slider')?.closest('.field-group');
                if (durationGroup) durationGroup.style.display = (isHost && lobbyType === 'flags') ? 'block' : 'none';
                const doodleSettings = document.getElementById('doodle-settings');
                if (doodleSettings) doodleSettings.style.display = (isHost && lobbyType === 'doodle') ? 'flex' : 'none';

                startBtn.style.display = isHost ? 'block' : 'none';
                startBtn.disabled = lobbyType === 'spy' ? playerUids.length < 3 : (!orionState.currentChatData?.isGroup && playerUids.length < 2);
                startBtn.onclick = () => startGame(gameId, chatId);
            }
        });
    } catch (err) {
        console.error('[Game] Lobby initialization failed:', err);
        showNotification('Could not open game lobby: ' + (err.code || err.message), 'error');
        const modal = document.getElementById('flag-game-lobby-modal');
        if (modal) closeAnimatedModal(modal);
    }
}

function initFlagGame() {
    const pm = document.getElementById('plus-menu');
    if (pm) {
        pm.classList.add('hidden');
        pm.style.display = 'none';
    }
    setupGameLobby();
}

window.initFlagGame = initFlagGame;

let activeFlagGameStatus = null;

window.confirmCloseActiveGame = function(isActiveGame, onConfirmClose) {
    if (typeof onConfirmClose !== 'function') return;
    if (!isActiveGame) {
        onConfirmClose();
        return;
    }

    const modal = document.getElementById('game-leave-confirm-modal');
    const stayBtn = document.getElementById('game-leave-stay-btn');
    const leaveBtn = document.getElementById('game-leave-confirm-btn');
    if (!modal || !stayBtn || !leaveBtn) {
        onConfirmClose();
        return;
    }

    const closePrompt = () => {
        if (typeof closeAnimatedModal === 'function') {
            closeAnimatedModal(modal);
        } else {
            modal.style.display = 'none';
        }
    };

    stayBtn.onclick = () => closePrompt();
    leaveBtn.onclick = () => {
        closePrompt();
        onConfirmClose();
    };

    if (typeof openAnimatedModal === 'function') {
        openAnimatedModal(modal);
    } else {
        modal.style.display = 'flex';
    }
};

function clearFlagsGameTimers() {
    if (window.flagsGameInterval) {
        clearInterval(window.flagsGameInterval);
        window.flagsGameInterval = null;
    }
    if (gameTimerInterval) {
        clearInterval(gameTimerInterval);
        gameTimerInterval = null;
    }
    if (flagsRoundTimerId) {
        clearInterval(flagsRoundTimerId);
        flagsRoundTimerId = null;
    }
    if (flagsNextRoundTimeoutId) {
        clearTimeout(flagsNextRoundTimeoutId);
        flagsNextRoundTimeoutId = null;
    }
    if (prizeTimeout) {
        clearTimeout(prizeTimeout);
        prizeTimeout = null;
    }
    if (flagsStealSkipDelayTimeoutId) {
        clearTimeout(flagsStealSkipDelayTimeoutId);
        flagsStealSkipDelayTimeoutId = null;
    }
    canSkipPrize = false;
    flagsIsChestLocked = false;
    const wrongOverlay = document.getElementById('wrong-notification');
    if (wrongOverlay) wrongOverlay.style.display = 'none';
}

function shuffleFlagsArray(items) {
    const arr = Array.isArray(items) ? [...items] : [];
    for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
}

function getValidatedCountriesList() {
    return COUNTRIES_LIST.filter(item => item && typeof item.n === 'string' && item.n.trim() && typeof item.c === 'string' && /^[a-z]{2}$/i.test(item.c.trim()));
}

function refillFlagDeck(lastCountryCode = null) {
    const valid = getValidatedCountriesList();
    const shuffled = shuffleFlagsArray(valid);
    if (lastCountryCode && shuffled.length > 1) {
        const topCode = shuffled[shuffled.length - 1]?.c?.toLowerCase();
        if (topCode === String(lastCountryCode).toLowerCase()) {
            const swapIdx = Math.floor(Math.random() * (shuffled.length - 1));
            [shuffled[shuffled.length - 1], shuffled[swapIdx]] = [shuffled[swapIdx], shuffled[shuffled.length - 1]];
        }
    }
    availableFlags = shuffled;
}

function performCloseFlagsGame() {
    const ui = document.getElementById('flags-game-ui'); // Match your exact ID
    if (ui) ui.style.display = 'none';
    clearFlagsGameTimers();
    if (flagsGameUnsub) {
        flagsGameUnsub();
        flagsGameUnsub = null;
    }
    if (typeof clearFlagsGameTimers === 'function') clearFlagsGameTimers();
    flagsIsRoundLocked = false;
    flagsIsChestLocked = false;
    flagsCurrentRoundId++;
    flagsLastRenderedFinishedGameId = null;
    flagsTimeoutFinishSubmitted = false;
    currentFlagTarget = null;
    availableFlags = [];
    orionState.gameStartedLocally = false;
    activeFlagGameStatus = null;
    window.Orion?.clearActiveGameSession?.('flags');
    const screen = document.getElementById('flag-game-screen');
    if (screen) {
        closeAnimatedModal(screen);
        screen.style.display = 'none';
    }
    // Clear the end screen if it's visible
    const endScreen = document.getElementById('flags-end-screen');
    if (endScreen) {
        endScreen.style.display = 'none';
        endScreen.innerHTML = '';
    }
}

window.closeFlagsGame = function(force = false) {
    const podiumVisible = document.getElementById('podium-area')?.style.display === 'flex';
    const isActive = !force && Boolean(
        orionState.gameStartedLocally &&
        orionState.activeGameChatId &&
        orionState.activeGameId &&
        activeFlagGameStatus !== 'finished' &&
        !podiumVisible
    );
    window.confirmCloseActiveGame(isActive, async () => {
        const chatId = orionState.activeGameChatId;
        const gameId = orionState.activeGameId;
        cleanupPodiumLiveListener();
        performCloseFlagsGame();
        if (isActive && chatId && gameId && auth.currentUser) {
            const myUid = auth.currentUser.uid;
            try {
                const pRef = ref(db, `games/${chatId}/${gameId}/players/${myUid}`);
                await onDisconnect(pRef).cancel().catch(() => {});
                const leaveUpdates = {};
                leaveUpdates[`games/${chatId}/${gameId}/players/${myUid}/leftLobby`] = true;
                leaveUpdates[`games/${chatId}/${gameId}/players/${myUid}/active`] = false;
                leaveUpdates[`games/${chatId}/${gameId}/lockedPlayers/${myUid}/leftLobby`] = true;
                leaveUpdates[`games/${chatId}/${gameId}/lockedPlayers/${myUid}/active`] = false;
                await update(ref(db), leaveUpdates);
                const gSnap = await get(ref(db, `games/${chatId}/${gameId}`));
                const gVal = gSnap.val();
                if (gVal && gVal.status !== 'finished') {
                    const roster = getMergedGameRoster(gVal);
                    if (roster.length > 0 && roster.every(p => p.leftLobby)) {
                        await update(ref(db, `games/${chatId}/${gameId}`), { status: 'finished', finishedAt: window.getServerTime() });
                        if (gVal.inviteMsgId) {
                            update(ref(db, `messages/${chatId}/${gVal.inviteMsgId}`), { expired: true }).catch(() => {});
                        }
                    }
                }
            } catch (_) {}
        }
    });
};

function startLocalGameUI(gameData, gameId = orionState.activeGameId, chatId = orionState.activeGameChatId || orionState.currentChatId, opts = {}) {
    if (!chatId || !gameId) {
        console.error('[Game] startLocalGameUI missing chatId or gameId:', { chatId, gameId });
        return;
    }
    clearFlagsGameTimers();
    if (flagsGameUnsub) {
        flagsGameUnsub();
        flagsGameUnsub = null;
    }
    flagsIsRoundLocked = false;
    flagsIsChestLocked = false;
    flagsCurrentRoundId = 0;
    flagsLastRenderedFinishedGameId = null;
    flagsTimeoutFinishSubmitted = false;
    currentFlagTarget = null;
    orionState.gameStartedLocally = true;

    orionState.activeGameId = gameId;
    orionState.activeGameChatId = chatId;
    closeAnimatedModal(document.getElementById('flag-game-lobby-modal'));
    const flagScreen = document.getElementById('flag-game-screen');
    const flagsUi = document.getElementById('flags-game-ui');
    if (flagsUi) {
        flagsUi.style.display = 'flex';
        flagsUi.style.pointerEvents = 'auto';
    }
    const flagsBadge = document.getElementById('flags-topbar-badge');
    if (flagsBadge) {
        flagsBadge.className = 'orion-game-badge is-gold';
        flagsBadge.innerText = 'FLAGS';
    }
    const flagsTopTitle = document.getElementById('flags-topbar-title');
    if (flagsTopTitle) flagsTopTitle.innerText = 'World Flags';
    const minFlagsBtn = document.getElementById('minimize-flags-btn');
    if (minFlagsBtn) {
        minFlagsBtn.style.display = '';
        minFlagsBtn.onclick = () => window.Orion?.minimizeActiveGame?.();
    }

    const startMinimized = Boolean(opts?.startMinimized);
    if (flagScreen && !startMinimized) {
        if (typeof openAnimatedModal === 'function') {
            openAnimatedModal(flagScreen);
        } else {
            flagScreen.style.display = 'flex';
        }
        window.Orion?.pushMobileNavState?.('flags-game');
    } else if (flagScreen && startMinimized) {
        flagScreen.style.display = 'none';
    }
    activeFlagGameStatus = gameData?.status || 'playing';

    // Ensure initial visibility is correct
    const flagsTimer = document.getElementById('flags-timer');
    if (flagsTimer) flagsTimer.style.display = 'inline-flex';
    const legacyTimer = document.getElementById('game-timer');
    if (legacyTimer) legacyTimer.style.display = 'none';
    document.getElementById('question-area').style.display = 'block';
    document.getElementById('chest-area').style.display = 'none';
    document.getElementById('podium-area').style.display = 'none';
    document.getElementById('game-leaderboard').style.display = 'block';
    const endStatsEl = document.getElementById('flags-end-screen');
    if (endStatsEl) {
        endStatsEl.style.display = 'block';
        endStatsEl.innerHTML = '';
    }
    const scoreDisplay = document.getElementById('flags-score-display');
    if (scoreDisplay) scoreDisplay.innerText = '$0';

    resetChestsContainerUI();
    refillFlagDeck(); // Fisher-Yates shuffle for session
    nextFlagRound();

    let activeEndTime = (gameData && gameData.endTime) ? gameData.endTime : (window.getServerTime() + 300000);
    let latestScoreVal = 0;

    window.Orion?.setActiveGameSession?.({
        type: 'flags',
        chatId,
        gameId,
        title: 'World Flags',
        icon: '🚩',
        statusText: '$0 · Tap to Return',
        isYourTurn: false,
        minimized: startMinimized,
        onMinimize: () => {
            if (flagScreen) {
                closeAnimatedModal(flagScreen);
                flagScreen.style.display = 'none';
            }
        },
        onRestore: () => {
            if (flagsUi) {
                flagsUi.style.display = 'flex';
                flagsUi.style.pointerEvents = 'auto';
            }
            if (flagScreen) openAnimatedModal(flagScreen);
        },
        onLeave: () => window.closeFlagsGame?.()
    });

    const updateTimerDisplay = async () => {
        const timeLeft = Math.max(0, Math.floor((activeEndTime - window.getServerTime()) / 1000));
        const timerEl = document.getElementById('flags-timer');
        if (timerEl) timerEl.innerText = `${timeLeft}s`;
        window.Orion?.updateActiveGameStatus?.({
            gameId,
            statusText: `$${formatMoney(latestScoreVal)} · ${timeLeft}s`
        });

        if (timeLeft <= 0 && gameData.status !== 'finished' && !flagsTimeoutFinishSubmitted) {
            flagsTimeoutFinishSubmitted = true;
            clearInterval(window.flagsGameInterval);
            window.flagsGameInterval = null;
            gameTimerInterval = null;
            flagsRoundTimerId = null;
            try {
                await runTransaction(ref(db, `games/${chatId}/${gameId}`), (curr) => {
                    if (!curr || curr.status === 'finished') return curr;
                    curr.status = 'finished';
                    curr.finishedAt = typeof window.getServerTime === 'function' ? window.getServerTime() : Date.now();
                    return curr;
                });
            } catch (_) {
                await update(ref(db, `games/${chatId}/${gameId}`), { status: 'finished' }).catch(() => {});
            }
            if (gameData && gameData.inviteMsgId) {
                update(ref(db, `messages/${chatId}/${gameData.inviteMsgId}`), { expired: true }).catch(() => {});
            }
        }
    };
    updateTimerDisplay();

    // Strict Timer Interval
    window.flagsGameInterval = setInterval(updateTimerDisplay, 1000);
    gameTimerInterval = window.flagsGameInterval;
    flagsRoundTimerId = window.flagsGameInterval;

    let previousScore = undefined;
    const gameRef = ref(db, `games/${chatId}/${gameId}`);

    flagsGameUnsub = onValue(gameRef, async (snap) => {
        const currentData = snap.val();
        if (!currentData) return;

        // Add a strict status check at the top of your onValue listener
        if (currentData.status === 'finished') {
            clearFlagsGameTimers();
            if (flagsGameUnsub) {
                const unsub = flagsGameUnsub;
                flagsGameUnsub = null;
                unsub();
            }
            flagsIsRoundLocked = true;
            activeFlagGameStatus = 'finished';
            orionState.gameStartedLocally = false;
            const flagsUi = document.getElementById('flags-game-ui');
            if (flagsUi) flagsUi.style.pointerEvents = 'none'; // Lock inputs instantly
            if (flagsLastRenderedFinishedGameId !== gameId) {
                flagsLastRenderedFinishedGameId = gameId;
                const wasMinimized = Boolean(window.Orion?.activeGame?.gameId === gameId && window.Orion?.activeGame?.minimized);
                if (wasMinimized) {
                    window.Orion?.setActiveGameSession?.({
                        type: 'flags',
                        chatId,
                        gameId,
                        title: 'World Flags',
                        icon: '🚩',
                        statusText: 'Results Ready!',
                        isYourTurn: true,
                        minimized: true,
                        onMinimize: () => {},
                        onRestore: () => {
                            openMatchPodiumView(gameId, chatId, currentData);
                            schedulePodiumCleanup(gameId, chatId);
                        },
                        onLeave: () => window.Orion?.clearActiveGameSession?.(gameId)
                    });
                } else {
                    openMatchPodiumView(gameId, chatId, currentData);
                    schedulePodiumCleanup(gameId, chatId);
                }
            }
            return; // Halt further game logic
        }

        if (currentData.endTime) {
            activeEndTime = currentData.endTime;
            gameData.endTime = currentData.endTime;
        }
        gameData.status = currentData.status;
        activeFlagGameStatus = currentData.status;

        // Inside the game state listener, tracking previous score to detect a steal
        const currentScore = currentData.scores?.[auth.currentUser.uid] ?? currentData.players?.[auth.currentUser.uid]?.gold ?? 0;
        latestScoreVal = currentScore;
        if (previousScore !== undefined && currentScore < previousScore) {
            const amountLost = previousScore - currentScore;
            if (typeof showNotification === 'function') {
                showNotification(`🚨 You were robbed of $${formatMoney(amountLost)}!`, "error");
            }
        }
        previousScore = currentScore; // Update tracker

        document.getElementById('flags-score-display').innerText = `$${formatMoney(currentScore)}`;

        // Update leaderboard using merged locked roster
        const mergedRoster = getMergedGameRoster(currentData);
        const leader = document.getElementById('leaderboard-content');
        if (leader) {
            leader.innerHTML = mergedRoster
                .sort((a, b) => (b.gold || 0) - (a.gold || 0))
                .map(p => `<div><strong>${escapeHTML(getPlayerDisplayName(p))}</strong>: $${formatMoney(p.gold || 0)}</div>`)
                .join('');
        }
    });
}

function schedulePodiumCleanup(gameId = orionState.activeGameId, chatId = orionState.activeGameChatId || orionState.currentChatId) {
    if (podiumCloseTimeout) clearTimeout(podiumCloseTimeout);
    podiumCloseTimeout = setTimeout(() => {
        podiumCloseTimeout = null;
        const screen = document.getElementById('flag-game-screen');
        if (screen && screen.style.display !== 'none') {
            cleanupPodiumLiveListener();
            closeAnimatedModal(screen);
        }
    }, 5 * 60 * 1000); // 5 minutes
}

function renderPodiumFromGameData(gameData, gameId, chatId) {
    const podiumArea = document.getElementById('podium-area');
    const podiumList = document.getElementById('podium-list');
    const titleTextEl = document.getElementById('podium-title-text');
    const subtitleEl = document.getElementById('podium-subtitle');
    const endScreen = document.getElementById('flags-end-screen');
    if (!podiumArea || !podiumList || !gameData) return;

    const gType = normalizeGameTypeKey(gameData.type || gameData.gameType);
    const isFinished = gameData.status === 'finished';

    if (titleTextEl) {
        titleTextEl.innerText = isFinished ? 'FINAL STANDINGS' : 'LIVE STANDINGS';
    }
    if (subtitleEl) {
        if (isFinished) {
            subtitleEl.style.display = 'none';
            subtitleEl.innerText = '';
        } else {
            subtitleEl.style.display = 'block';
            subtitleEl.innerText = 'Waiting for other players to finish...';
        }
    }

    const roster = getMergedGameRoster(gameData);
    let sorted = [];
    if (gType === 'wordle') {
        sorted = rankWordRushRoster(roster);
    } else if (gType === 'doodle') {
        sorted = [...roster].sort((a, b) => (b.score || 0) - (a.score || 0));
    } else {
        sorted = [...roster].sort((a, b) => (b.gold || 0) - (a.gold || 0));
    }

    podiumList.innerHTML = sorted.map((p, i) => {
        let medal = '';
        if (i === 0) medal = "\u{1F947}";
        else if (i === 1) medal = "\u{1F948}";
        else if (i === 2) medal = "\u{1F949}";
        else medal = `${i + 1}th`;

        let scoreHtml = '';
        if (gType === 'wordle') {
            if (p.won) {
                const rawScore = Number(p.score);
                const pts = Math.max(10, (Number.isFinite(rawScore) && rawScore > 0)
                    ? Math.round(rawScore)
                    : computeWordRushSolvePoints(p.attempts, gameData?.targetWord, gameData?.startedAt || gameData?.startTime, p.finishedAt || gameData?.finishedAt || Date.now()));
                scoreHtml = `${p.attempts || 0}/6 \u{2B50} (+${pts} pts)`;
            } else if (p.finished) {
                scoreHtml = 'X/6';
            } else if (p.leftLobby) {
                scoreHtml = 'Left';
            } else {
                scoreHtml = '<span class="podium-playing-badge">Playing...</span>';
            }
        } else if (gType === 'doodle') {
            const pts = `${p.score || 0} Pts${(isFinished && i === 0 && (p.score || 0) > 0) ? ' \u{1F3C6}' : ''}`;
            scoreHtml = (!isFinished && !p.leftLobby)
                ? `${pts} <span class="podium-playing-badge">Playing...</span>`
                : pts;
        } else {
            const goldStr = `$${formatMoney(p.gold || 0)}`;
            scoreHtml = (!isFinished && !p.leftLobby)
                ? `${goldStr} <span class="podium-playing-badge">Playing...</span>`
                : goldStr;
        }

        return `
            <div class="podium-card ${i < 3 ? 'top-three' : ''}">
                <span style="font-weight: 800; font-size: 18px;">${medal} ${escapeHTML(getPlayerDisplayName(p))}</span>
                <span class="podium-gold">${scoreHtml}</span>
            </div>
        `;
    }).join('');

    if (endScreen) {
        endScreen.innerHTML = '';
        if (gType === 'flags' && isFinished) {
            endScreen.style.display = 'block';
            window.renderFlagsEndStats(gameData);
        } else {
            endScreen.style.display = 'none';
        }
    }

    if (isFinished && gameId && typeof window.recordOrionGameLeaderboardResult === 'function') {
        window.recordOrionGameLeaderboardResult(gameId, chatId, gType, gameData, sorted);
    }
    if (typeof window.syncGamePodiumActionButtons === 'function') {
        window.syncGamePodiumActionButtons({ isFinished, gType, gameId, chatId, sorted });
    }

    if (window.twemoji) twemoji.parse(podiumList);
}

export async function openMatchPodiumView(gameId, chatId = orionState.activeGameChatId || orionState.currentChatId, initialGameData = null) {
    if (!chatId || !gameId) return;

    let initial = initialGameData;
    if (!initial) {
        try {
            const snap = await get(ref(db, `games/${chatId}/${gameId}`));
            initial = snap.val();
        } catch (_) {}
    }
    if (!initial) {
        showNotification("Match results are no longer available.", "info");
        return;
    }

    const gType = normalizeGameTypeKey(initial.type || initial.gameType);
    if (gType === 'spy' && initial.status === 'finished') {
        if (typeof window.openSpyGame === 'function') {
            window.openSpyGame(gameId, chatId);
        }
        return;
    }

    closeAnimatedModal(document.getElementById('flag-game-lobby-modal'));
    closeAnimatedModal(document.getElementById('wordle-game-screen'));
    closeAnimatedModal(document.getElementById('doodle-game-screen'));
    cleanupPodiumLiveListener();

    orionState.activeGameId = gameId;
    orionState.activeGameChatId = chatId;
    activeFlagGameStatus = initial.status || 'finished';
    orionState.gameStartedLocally = false;
    window.Orion?.clearActiveGameSession?.(gameId);

    const screen = document.getElementById('flag-game-screen');
    const flagsUi = document.getElementById('flags-game-ui');
    if (flagsUi) {
        flagsUi.style.display = 'flex';
        flagsUi.style.pointerEvents = 'auto';
    }
    const flagsBadge = document.getElementById('flags-topbar-badge');
    if (flagsBadge) {
        flagsBadge.className = `orion-game-badge ${getGameBadgeColorClass(gType)}`;
        flagsBadge.innerText = 'RESULTS';
    }
    const flagsTopTitle = document.getElementById('flags-topbar-title');
    if (flagsTopTitle) flagsTopTitle.innerText = getGameDisplayTitle(gType);
    const minFlagsBtn = document.getElementById('minimize-flags-btn');
    if (minFlagsBtn) minFlagsBtn.style.display = 'none';
    const scorePill = document.getElementById('flags-score-display');
    if (scorePill) scorePill.style.display = 'none';
    if (screen && (screen.style.display === 'none' || !screen.style.display)) {
        openAnimatedModal(screen);
    }

    const timerEl = document.getElementById('game-timer');
    if (timerEl) timerEl.style.display = 'none';
    const flagsTimerEl = document.getElementById('flags-timer');
    if (flagsTimerEl) flagsTimerEl.style.display = 'none';
    const qArea = document.getElementById('question-area');
    if (qArea) qArea.style.display = 'none';
    const cArea = document.getElementById('chest-area');
    if (cArea) cArea.style.display = 'none';
    const lbArea = document.getElementById('game-leaderboard');
    if (lbArea) lbArea.style.display = 'none';
    const podiumArea = document.getElementById('podium-area');
    if (podiumArea) podiumArea.style.display = 'flex';

    renderPodiumFromGameData(initial, gameId, chatId);

    const closeHandler = () => {
        if (podiumCloseTimeout) {
            clearTimeout(podiumCloseTimeout);
            podiumCloseTimeout = null;
        }
        cleanupPodiumLiveListener();
        if (flagsGameUnsub) {
            flagsGameUnsub();
            flagsGameUnsub = null;
        }
        if (window.flagsGameInterval) {
            clearInterval(window.flagsGameInterval);
            window.flagsGameInterval = null;
        }
        if (flagsUi) flagsUi.style.pointerEvents = 'auto';
        closeAnimatedModal(document.getElementById('flag-game-screen'));
    };

    const closePodiumBtn = document.getElementById('close-podium-btn');
    if (closePodiumBtn) closePodiumBtn.onclick = closeHandler;

    podiumLiveUnsub = onValue(ref(db, `games/${chatId}/${gameId}`), (snap) => {
        const fresh = snap.val();
        if (!fresh) return;
        activeFlagGameStatus = fresh.status;
        renderPodiumFromGameData(fresh, gameId, chatId);
        if (fresh.status === 'finished') {
            schedulePodiumCleanup(gameId, chatId);
        }
    });
}

window.openMatchPodiumView = openMatchPodiumView;

async function showPodium(customPlayers = null, gameId = orionState.activeGameId, chatId = orionState.activeGameChatId || orionState.currentChatId) {
    const screen = document.getElementById('flag-game-screen');
    const flagsUi = document.getElementById('flags-game-ui');
    if (flagsUi) {
        flagsUi.style.display = 'flex';
        flagsUi.style.pointerEvents = 'auto';
    }
    if (screen && (screen.style.display === 'none' || !screen.style.display)) {
        openAnimatedModal(screen);
    }
    const timerEl = document.getElementById('game-timer');
    if (timerEl) timerEl.style.display = 'none';
    const flagsTimerEl = document.getElementById('flags-timer');
    if (flagsTimerEl) flagsTimerEl.style.display = 'none';
    document.getElementById('question-area').style.display = 'none';
    document.getElementById('chest-area').style.display = 'none';
    document.getElementById('game-leaderboard').style.display = 'none';
    const podiumArea = document.getElementById('podium-area');
    const podiumList = document.getElementById('podium-list');
    const titleTextEl = document.getElementById('podium-title-text');
    const subtitleEl = document.getElementById('podium-subtitle');
    if (titleTextEl) titleTextEl.innerText = 'FINAL STANDINGS';
    if (subtitleEl) subtitleEl.style.display = 'none';
    podiumArea.style.display = 'flex';

    let sorted;
    const isWordle = Array.isArray(customPlayers);
    if (isWordle) {
        sorted = customPlayers;
    } else if (chatId && gameId) {
        const snap = await get(ref(db, `games/${chatId}/${gameId}`));
        const gameData = snap.val() || {};
        sorted = getMergedGameRoster(gameData).sort((a, b) => (b.gold || 0) - (a.gold || 0));
            window.renderFlagsEndStats(gameData);
    } else {
        sorted = [];
    }

    podiumList.innerHTML = sorted.map((p, i) => {
        let medal = "";
        if (i === 0) medal = "\u{1F947}";
        else if (i === 1) medal = "\u{1F948}";
        else if (i === 2) medal = "\u{1F949}";
        else medal = `${i + 1}th`;

        const scoreLabel = isWordle
            ? (p.scoreLabel || (p.won ? `${p.attempts || 0}/6 \u{2B50}` : (p.finished ? 'X/6' : 'Left')))
            : `$${formatMoney(p.gold || 0)}`;

        return `
            <div class="podium-card ${i < 3 ? 'top-three' : ''}">
                <span style="font-weight: 800; font-size: 18px;">${medal} ${escapeHTML(getPlayerDisplayName(p))}</span>
                <span class="podium-gold">${scoreLabel}</span>
            </div>
        `;
    }).join('');
    
    const closePodiumBtn = document.getElementById('close-podium-btn');
    if (closePodiumBtn) {
        closePodiumBtn.onclick = async () => {
            if (podiumCloseTimeout) {
                clearTimeout(podiumCloseTimeout);
                podiumCloseTimeout = null;
            }
            cleanupPodiumLiveListener();
            if (flagsGameUnsub) {
                flagsGameUnsub();
                flagsGameUnsub = null;
            }
            if (window.flagsGameInterval) {
                clearInterval(window.flagsGameInterval);
                window.flagsGameInterval = null;
            }
            if (flagsUi) flagsUi.style.pointerEvents = 'auto';
            closeAnimatedModal(document.getElementById('flag-game-screen'));
        };
    }

    if (chatId && gameId && typeof window.recordOrionGameLeaderboardResult === 'function') {
        const inferredType = isWordle ? 'wordle' : 'flags';
        window.recordOrionGameLeaderboardResult(gameId, chatId, inferredType, { players: {}, status: 'finished' }, sorted);
    }
    if (typeof window.syncGamePodiumActionButtons === 'function') {
        window.syncGamePodiumActionButtons({
            isFinished: true,
            gType: isWordle ? 'wordle' : 'flags',
            gameId,
            chatId,
            sorted
        });
    }

    twemoji.parse(podiumList);
}

window.renderFlagsEndStats = function(gameData) {
    if (!gameData) return;
    const stats = gameData.stats || {};
    const scores = gameData.scores || {};
    const players = gameData.players || {}; // UID to username mapping

    const getTop = (category) => {
        if (!stats[category]) return { name: "Nobody", val: 0 };
        let topUid = null;
        let maxVal = -1;
        for (const [uid, val] of Object.entries(stats[category])) {
            if (val > maxVal) { maxVal = val; topUid = uid; }
        }
        const playerObj = players[topUid];
        const playerName = (typeof playerObj === 'object' ? playerObj?.name : playerObj) || "Unknown";
        return { name: playerName, val: maxVal > 0 ? maxVal : 0 };
    };

    const mostEarned = getTop('earned');
    const mostStolen = getTop('stolenAmount');
    const mostRobbed = getTop('timesRobbed');
    const mostLost = getTop('lostToRobbers');

    const statsHtml = `
        <div class="flags-end-stats" style="margin-top: 20px; padding: 15px; background: rgba(0,0,0,0.4); border-radius: 12px; border: 1px solid rgba(255,255,255,0.1);">
            <h3 style="margin: 0 0 10px 0; color: #ffeb3b; text-align: center;">📊 Match Awards</h3>
            <ul style="list-style: none; padding: 0; margin: 0; font-size: 14px; line-height: 1.8;">
                <li>🏆 <strong>Biggest Brain:</strong> ${mostEarned.name} ($${formatMoney(mostEarned.val)} earned)</li>
                <li>🥷 <strong>Master Thief:</strong> ${mostStolen.name} ($${formatMoney(mostStolen.val)} stolen)</li>
                <li>🎯 <strong>Favorite Target:</strong> ${mostRobbed.name} (${formatMoney(mostRobbed.val)} times robbed)</li>
                <li>📉 <strong>Biggest Victim:</strong> ${mostLost.name} ($${formatMoney(mostLost.val)} lost)</li>
            </ul>
        </div>
    `;
    
    const endScreen = document.getElementById('flags-end-screen');
    if (endScreen && !endScreen.innerHTML.includes('Match Awards')) {
        endScreen.innerHTML += statsHtml;
    }
};

const WORD_RUSH_WORDS = [
"about", "above", "actor", "acute", "admit", "adopt", "adult", "after", "again", "agent",
"agree", "ahead", "alarm", "album", "alert", "alien", "alike", "alive", "allow", "alone",
"along", "alter", "among", "angel", "anger", "angle", "angry", "apart", "apple", "apply",
"arena", "argue", "arise", "array", "aside", "asset", "audio", "audit", "avoid", "award",
"aware", "bacon", "badly", "baker", "bases", "basic", "basis", "beach", "beast", "begin",
"begun", "being", "belly", "below", "bench", "birth", "black", "blame", "blind", "block",
"blood", "board", "boast", "bonus", "boost", "booth", "brain", "brake", "brand", "bread",
"break", "breed", "brick", "bride", "brief", "bring", "broad", "broke", "brown", "build",
"built", "buyer", "cable", "carry", "catch", "cause", "chain", "chair", "chart", "chase",
"cheap", "check", "chest", "chief", "child", "china", "chose", "civil", "claim", "class",
"clean", "clear", "click", "clock", "close", "coach", "coast", "could", "count", "court",
"cover", "crack", "craft", "crash", "crazy", "cream", "crime", "cross", "crowd", "crown",
"curve", "cycle", "daily", "dance", "dated", "dealt", "death", "debut", "delay", "depth",
"doing", "doubt", "dozen", "draft", "drama", "drawn", "dream", "dress", "drill", "drink",
"drive", "drove", "dying", "eager", "early", "earth", "eight", "elite", "empty", "enemy",
"enjoy", "enter", "entry", "equal", "error", "event", "every", "exact", "exist", "extra",
"faith", "false", "fault", "fiber", "field", "fifth", "fifty", "fight", "final", "first",
"fixed", "flash", "fleet", "floor", "fluid", "focus", "force", "forth", "forty", "forum",
"found", "frame", "frank", "fraud", "fresh", "front", "fruit", "fully", "funny", "giant",
"given", "glass", "globe", "going", "grace", "grade", "grand", "grant", "grass", "great",
"green", "gross", "group", "grown", "guard", "guess", "guest", "guide", "happy", "harsh",
"heart", "heavy", "hence", "horse", "hotel", "house", "human", "ideal", "image", "index",
"inner", "input", "issue", "joint", "judge", "known", "label", "large", "laser", "later",
"laugh", "layer", "learn", "lease", "least", "leave", "legal", "level", "light", "limit",
"local", "logic", "loose", "lower", "lucky", "magic", "major", "maker", "march", "match",
"mayor", "meant", "media", "metal", "might", "minor", "minus", "mixed", "model", "money",
"month", "moral", "motor", "mount", "mouse", "mouth", "movie", "music", "needs", "never",
"night", "noise", "north", "noted", "novel", "nurse", "occur", "ocean", "offer", "often",
"order", "other", "ought", "paint", "panel", "paper", "party", "peace", "phase", "phone",
"photo", "piece", "pilot", "pitch", "place", "plain", "plane", "plant", "plate", "point",
"pound", "power", "press", "price", "pride", "prime", "print", "prior", "prize", "proof",
"proud", "prove", "queen", "quick", "quiet", "quite", "radio", "raise", "range", "rapid",
"ratio", "reach", "ready", "realm", "rebel", "refer", "right", "rigid", "river", "roast",
"robot", "rough", "round", "route", "royal", "rural", "scale", "scene", "scope", "score",
"scout", "scrap", "sense", "serve", "seven", "shade", "shaft", "shake", "shall", "shape",
"share", "sharp", "sheet", "shelf", "shell", "shift", "shirt", "shock", "shoot", "short",
"shown", "sight", "since", "sixth", "sixty", "sized", "skill", "sleep", "slide", "small",
"smart", "smile", "smith", "smoke", "solid", "solve", "sorry", "sound", "south", "space",
"spare", "speak", "speed", "spend", "spent", "split", "spoke", "sport", "staff", "stage",
"stand", "start", "state", "steam", "steel", "stick", "still", "stock", "stone", "stood",
"store", "storm", "story", "strip", "stuck", "study", "stuff", "style", "sugar", "suite",
"super", "sweet", "table", "taken", "taste", "taxes", "teach", "teeth", "tenth", "Texas",
"thank", "theft", "their", "theme", "there", "these", "thick", "thing", "think", "third",
"those", "three", "threw", "throw", "tight", "times", "tired", "title", "today", "topic",
"total", "touch", "tough", "tower", "track", "trade", "train", "treat", "trend", "trial",
"tribe", "trick", "troop", "truck", "truly", "trust", "truth", "twice", "under", "undue",
"union", "unity", "until", "upper", "upset", "urban", "usage", "usual", "valid", "value",
"video", "virus", "visit", "vital", "voice", "voter", "waste", "watch", "water", "wheel",
"where", "which", "while", "white", "whole", "whose", "woman", "women", "world", "worry",
"worse", "worst", "worth", "would", "wound", "write", "wrong", "yield", "young", "youth",
"blaze", "blink", "blush", "brave", "brisk", "chili", "choke", "clamp", "clasp", "climb",
"clump", "crisp", "crush", "crust", "ditch", "dodge", "drift", "flair", "flake", "flame",
"flare", "flask", "flock", "flute", "fudge", "glare", "gleam", "glide", "glint", "gloom",
"glory", "glove", "grace", "grape", "grasp", "graze", "grind", "groom", "habit", "hatch",
"hover", "hurry", "juice", "kneel", "knack", "knock", "lemon", "liver", "llama", "lunar",
"mango", "marsh", "medal", "melon", "mercy", "miner", "mirth", "moist", "mound", "mourn",
"ninja", "oasis", "onion", "ounce", "panic", "patch", "pause", "pearl", "pecan", "perch",
"plank", "plump", "porch", "pouch", "prawn", "probe", "quack", "quail", "quake", "quilt",
"quirk", "radar", "rally", "razor", "relic", "rhino", "ridge", "rider", "rival", "rodeo",
"rouge", "rugby", "salsa", "satin", "sauce", "scoop", "scowl", "seize", "shark", "shave",
"shear", "shine", "shove", "shred", "shrub", "skate", "skirt", "skull", "slang", "slash",
"slice", "slick", "slime", "slump", "smack", "smash", "smear", "smell", "smirk", "snack",
"snail", "snake", "sneak", "sniff", "snoop", "snore", "snort", "snout", "spade", "spank",
"spark", "spasm", "spawn", "spear", "speck", "spell", "spice", "spike", "spill", "spine",
"spire", "splat", "spoil", "spool", "spoon", "spout", "spray", "spree", "squat", "squid",
"stack", "stain", "stair", "stake", "stalk", "stamp", "stare", "stark", "steak", "steal",
"steep", "steer", "stern", "sting", "stink", "stomp", "stool", "stoop", "stork", "strap",
"straw", "stray", "strut", "stump", "stung", "stunt", "suede", "swoop", "sword", "syrup",
"taffy", "tango", "tempo", "tiger", "toast", "towel", "toxic", "trace", "tramp", "tread",
"trout", "tulip", "tumor", "tunic", "twine", "twirl", "twist", "ulcer", "ultra", "uncle",
"unzip", "usher", "vapor", "vegan", "venom", "verge", "vicar", "vigil", "viola", "vivid",
"vocal", "vodka", "vogue", "vomit", "vowel", "wacky", "wafer", "wager", "wagon", "waltz",
"weave", "wedge", "weigh", "whale", "wheat", "whiff", "whisk", "whine", "widen", "widow",
"width", "witch", "woven", "wreck", "yacht", "zebra"
];

const wordleWordList = WORD_RUSH_WORDS;

const WORDLE_WORDS = WORD_RUSH_WORDS;

let currentGuess = '';

let guessHistory = [];

let wordleTarget = '';

let wordleFinished = false;

let isSubmittingWordle = false;

let wordleStartedAt = 0;

function startWordleGame(gameData, gameId = orionState.activeGameId, chatId = orionState.activeGameChatId || orionState.currentChatId, opts = {}) {
    orionState.activeGameId = gameId;
    orionState.activeGameChatId = chatId;
    orionState.gameStartedLocally = true;
    wordleTarget = String(gameData.targetWord || '').toUpperCase();
    wordleStartedAt = Number(gameData?.startedAt || gameData?.startTime || Date.now());
    if (!Number.isFinite(wordleStartedAt) || wordleStartedAt <= 0) wordleStartedAt = Date.now();
    currentGuess = '';
    guessHistory = [];
    wordleFinished = false;
    isSubmittingWordle = false;

    const roundPill = document.getElementById('wordle-round-pill');
    if (roundPill) roundPill.innerText = '0 / 6';

    const board = document.getElementById('wordle-board');
    board.innerHTML = '';
    for (let i = 0; i < 6; i++) {
        const row = document.createElement('div');
        row.style.cssText = 'display: grid; grid-template-columns: repeat(5, 1fr); gap: 6px;';
        for (let j = 0; j < 5; j++) {
            const cell = document.createElement('div');
            cell.className = 'wordle-cell';
            cell.style.cssText = 'border: 2px solid var(--glass-border); border-radius: 8px; display: flex; align-items: center; justify-content: center; font-size: 24px; font-weight: bold; text-transform: uppercase; aspect-ratio: 1;';
            row.appendChild(cell);
        }
        board.appendChild(row);
    }

    // Simple QWERTY generation
    const kb = document.getElementById('wordle-keyboard');
    kb.innerHTML = '';
    const rows = ['QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM'];
    rows.forEach((r, idx) => {
        const rowDiv = document.createElement('div');
        rowDiv.style.cssText = 'display: flex; gap: 4px; justify-content: center;';
        r.split('').forEach(letter => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.innerText = letter;
            btn.dataset.key = letter;
            btn.className = 'glass-btn-secondary kb-key';
            btn.style.cssText = 'flex: 1; padding: 12px 0; font-weight: bold; font-size: 14px;';
            btn.onclick = () => handleWordleInput(letter);
            rowDiv.appendChild(btn);
        });
        if (idx === 2) {
            const enter = document.createElement('button');
            enter.type = 'button';
            enter.innerText = 'ENTER';
            enter.className = 'glass-btn-secondary';
            enter.style.cssText = 'flex: 2; padding: 12px 4px; font-weight: bold; font-size: 12px; min-width: 0; border-radius: 8px;';
            enter.onclick = () => submitWordleGuess();
            rowDiv.prepend(enter);

            const del = document.createElement('button');
            del.type = 'button';
            del.innerText = '\u232B';
            del.className = 'glass-btn-secondary';
            del.style.cssText = 'flex: 1.5; padding: 12px 4px; font-weight: bold; font-size: 14px; min-width: 0; border-radius: 8px;';
            del.onclick = () => handleWordleInput('BACKSPACE');
            rowDiv.appendChild(del);
        }
        kb.appendChild(rowDiv);
    });

    const screen = document.getElementById('wordle-game-screen');
    const closeBtn = document.getElementById('close-wordle-btn');
    if (closeBtn) {
        closeBtn.onclick = () => {
            const wasFinished = wordleFinished;
            const isActive = Boolean(!wasFinished && orionState.gameStartedLocally);
            window.confirmCloseActiveGame(isActive, async () => {
                if (wordleGameUnsub) {
                    wordleGameUnsub();
                    wordleGameUnsub = null;
                }
                orionState.gameStartedLocally = false;
                wordleFinished = true;
                window.Orion?.clearActiveGameSession?.(gameId);
                closeAnimatedModal(screen);
                if (chatId && gameId && auth.currentUser) {
                    const myUid = auth.currentUser.uid;
                    const pRef = ref(db, `games/${chatId}/${gameId}/players/${myUid}`);
                    try { await onDisconnect(pRef).cancel(); } catch (_) {}
                    try {
                        const leaveUpdates = {};
                        leaveUpdates[`games/${chatId}/${gameId}/players/${myUid}/leftLobby`] = true;
                        leaveUpdates[`games/${chatId}/${gameId}/players/${myUid}/active`] = false;
                        leaveUpdates[`games/${chatId}/${gameId}/lockedPlayers/${myUid}/leftLobby`] = true;
                        leaveUpdates[`games/${chatId}/${gameId}/lockedPlayers/${myUid}/active`] = false;
                        if (wasFinished) {
                            leaveUpdates[`games/${chatId}/${gameId}/results/${myUid}/leftLobby`] = true;
                        }
                        await update(ref(db), leaveUpdates);
                        if (!wasFinished) {
                            const freshSnap = await get(ref(db, `games/${chatId}/${gameId}`));
                            if (freshSnap.exists()) {
                                await checkAndFinalizeWordleIfComplete(chatId, gameId, freshSnap.val());
                            }
                        }
                    } catch (_) {}
                }
            });
        };
    }

    const minWordleBtn = document.getElementById('minimize-wordle-btn');
    if (minWordleBtn) {
        minWordleBtn.onclick = () => window.Orion?.minimizeActiveGame?.();
    }

    const startMinimized = Boolean(opts?.startMinimized);
    window.Orion?.setActiveGameSession?.({
        type: 'wordle',
        chatId,
        gameId,
        title: 'Word Rush',
        icon: '📝',
        statusText: '0/6 guesses · Your Turn!',
        isYourTurn: true,
        minimized: startMinimized,
        onMinimize: () => {
            if (screen) {
                closeAnimatedModal(screen);
                screen.style.display = 'none';
            }
        },
        onRestore: () => {
            if (screen) openAnimatedModal(screen);
        },
        onLeave: () => closeBtn?.click()
    });

    if (screen && !startMinimized) {
        openAnimatedModal(screen);
        window.Orion?.pushMobileNavState?.('wordle-game');
    } else if (screen) {
        screen.style.display = 'none';
    }
    if (screen && window.twemoji) twemoji.parse(screen);
    listenToWordleProgress(gameId, chatId);
}

function handleWordleInput(key) {
    if (wordleFinished || isSubmittingWordle || guessHistory.length >= 6) return;
    if (key === 'BACKSPACE') {
        currentGuess = currentGuess.slice(0, -1);
    } else if (/^[A-Z]$/.test(key) && currentGuess.length < 5) {
        currentGuess += key;
    }
    updateWordleBoard();
}

function updateKeyboardKeyColor(letter, color, priority) {
    const keyBtn = document.querySelector(`#wordle-keyboard .kb-key[data-key="${letter}"]`);
    if (!keyBtn) return;
    const prevPriority = parseInt(keyBtn.dataset.priority || '0', 10);
    if (priority > prevPriority) {
        keyBtn.dataset.priority = String(priority);
        keyBtn.style.backgroundColor = color;
        keyBtn.style.borderColor = color;
        keyBtn.style.color = '#fff';
    }
}

async function submitWordleGuess() {
    if (wordleFinished || isSubmittingWordle || guessHistory.length >= 6) return;
    if (currentGuess.length !== 5) return showNotification("Word must be 5 letters", "error");

    isSubmittingWordle = true;
    try {
        // Dictionary API Validation
        try {
            const res = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${currentGuess}`);
            if (!res.ok && res.status === 404) {
                return showNotification("Not in word list!", "error");
            }
        } catch (err) {
            console.warn("[Word Rush] Dictionary API offline, bypassing check.");
        }

        const targetArr = wordleTarget.split('');
        const guessArr = currentGuess.split('');
        const rowIdx = guessHistory.length;
        const rowCells = document.getElementById('wordle-board').children[rowIdx].children;

        // Color logic: Pass 1 exact matches (consume letters to prevent duplicate yellows)
        let correctCount = 0;
        guessArr.forEach((letter, i) => {
            if (letter === targetArr[i]) {
                rowCells[i].style.backgroundColor = '#4caf50'; // Green
                rowCells[i].style.borderColor = '#4caf50';
                targetArr[i] = null; // Consume
                correctCount++;
                updateKeyboardKeyColor(letter, '#4caf50', 3);
            }
        });
        // Pass 2 present-elsewhere or absent
        guessArr.forEach((letter, i) => {
            if (letter !== wordleTarget[i] && targetArr.includes(letter)) {
                rowCells[i].style.backgroundColor = '#ff9800'; // Yellow
                rowCells[i].style.borderColor = '#ff9800';
                targetArr[targetArr.indexOf(letter)] = null; // Consume
                updateKeyboardKeyColor(letter, '#ff9800', 2);
            } else if (letter !== wordleTarget[i]) {
                rowCells[i].style.backgroundColor = '#444'; // Gray
                rowCells[i].style.borderColor = '#444';
                updateKeyboardKeyColor(letter, '#444', 1);
            }
        });

        guessHistory.push(currentGuess);
        currentGuess = '';
        const roundPill = document.getElementById('wordle-round-pill');
        if (roundPill) roundPill.innerText = `${guessHistory.length} / 6`;

        const won = correctCount === 5;
        const lost = guessHistory.length === 6;
        const finished = won || lost;
        if (finished) {
            wordleFinished = true;
        }
        window.Orion?.updateActiveGameStatus?.({
            gameId: orionState.activeGameId,
            statusText: finished ? (won ? `Solved in ${guessHistory.length}/6!` : 'Waiting on others') : `${guessHistory.length}/6 guesses`,
            isYourTurn: !finished
        });

        // Sync progress across players, lockedPlayers & results so leaving never erases match results
        const targetChatId = orionState.activeGameChatId || orionState.currentChatId;
        const nowTs = typeof window.getServerTime === 'function' ? window.getServerTime() : Date.now();
        const scoreVal = won ? computeWordRushSolvePoints(guessHistory.length, wordleTarget, wordleStartedAt, nowTs) : 0;
        if (targetChatId && orionState.activeGameId && auth.currentUser) {
            const myUid = auth.currentUser.uid;
            const syncUpdates = {};
            const basePath = `games/${targetChatId}/${orionState.activeGameId}`;
            const writeFields = {
                attempts: guessHistory.length,
                guesses: guessHistory.length,
                won: won,
                solved: won,
                finished: finished,
                finishedAt: finished ? nowTs : null,
                score: scoreVal,
                points: scoreVal
            };
            Object.entries(writeFields).forEach(([k, v]) => {
                syncUpdates[`${basePath}/players/${myUid}/${k}`] = v;
                syncUpdates[`${basePath}/lockedPlayers/${myUid}/${k}`] = v;
                if (finished) {
                    syncUpdates[`${basePath}/results/${myUid}/${k}`] = v;
                }
            });
            if (finished) {
                syncUpdates[`${basePath}/results/${myUid}/uid`] = myUid;
                syncUpdates[`${basePath}/results/${myUid}/username`] = getPlayerDisplayName(window.currentUserData || { name: window.currentUsername });
            }
            await update(ref(db), syncUpdates);
        }

        if (won) {
            const myDisplayName = getPlayerDisplayName(window.currentUserData || { name: window.currentUsername });
            showNotification(`🎉 ${myDisplayName} got the word '${wordleTarget}'! (+${scoreVal} pts)`, "success");
        }
        if (lost && !won) showNotification(`Game Over. The word was ${wordleTarget}`, "error");
    } finally {
        isSubmittingWordle = false;
    }
}

function updateWordleBoard() {
    if (guessHistory.length >= 6) return;
    const board = document.getElementById('wordle-board');
    if (!board || !board.children[guessHistory.length]) return;
    const rowCells = board.children[guessHistory.length].children;
    for (let i = 0; i < 5; i++) {
        rowCells[i].innerText = currentGuess[i] || '';
    }
}

function listenToWordleProgress(gameId = orionState.activeGameId, chatId = orionState.activeGameChatId || orionState.currentChatId) {
    if (!chatId || !gameId) return;
    if (wordleGameUnsub) {
        wordleGameUnsub();
        wordleGameUnsub = null;
    }
    const gameRef = ref(db, `games/${chatId}/${gameId}`);
    wordleGameUnsub = onValue(gameRef, async (snap) => {
        const data = snap.val();
        if (!data) return;

        const roster = getMergedGameRoster(data);
        const statusDiv = document.getElementById('wordle-opponent-status');
        if (statusDiv) {
            statusDiv.innerHTML = roster.map(p =>
                `<div style="font-size:12px; padding:4px 8px; border-radius:12px; background:${p.finished ? (p.won ? '#4caf50' : '#f44336') : (p.leftLobby ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.1)')}">
                    ${escapeHTML(getPlayerDisplayName(p).split(' ')[0])}: ${p.finished ? `${p.attempts || 0}/6` : (p.leftLobby ? 'Left' : `${p.attempts || 0}/6`)}
                </div>`
            ).join('');
        }

        if (data.status === 'finished') {
            if (wordleGameUnsub) {
                wordleGameUnsub();
                wordleGameUnsub = null;
            }
            orionState.gameStartedLocally = false;
            const wasMinimized = Boolean(window.Orion?.activeGame?.gameId === gameId && window.Orion?.activeGame?.minimized);
            closeAnimatedModal(document.getElementById('wordle-game-screen'));
            if (wasMinimized) {
                window.Orion?.setActiveGameSession?.({
                    type: 'wordle',
                    chatId,
                    gameId,
                    title: 'Word Rush',
                    icon: '📝',
                    statusText: 'Results Ready!',
                    isYourTurn: true,
                    minimized: true,
                    onMinimize: () => {},
                    onRestore: () => {
                        openMatchPodiumView(gameId, chatId, data);
                        schedulePodiumCleanup(gameId, chatId);
                    },
                    onLeave: () => window.Orion?.clearActiveGameSession?.(gameId)
                });
            } else {
                openMatchPodiumView(gameId, chatId, data);
                schedulePodiumCleanup(gameId, chatId);
            }
            return;
        }

        // Check if ALL locked players have finished or left without finishing
        const allResolved = roster.length > 0 && roster.every(p => p.finished || p.leftLobby);
        if (allResolved && data.status !== 'finished') {
            await checkAndFinalizeWordleIfComplete(chatId, gameId, data);
        }
    });
}

document.addEventListener('keydown', (e) => {
    const screen = document.getElementById('wordle-game-screen');
    if (!screen || screen.style.display !== 'flex' || wordleFinished) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Enter') {
        e.preventDefault();
        submitWordleGuess();
    } else if (e.key === 'Backspace') {
        e.preventDefault();
        handleWordleInput('BACKSPACE');
    } else if (/^[a-zA-Z]$/.test(e.key)) {
        e.preventDefault();
        handleWordleInput(e.key.toUpperCase());
    }
});

document.addEventListener('click', (e) => {
    const roundBtn = e.target && e.target.closest ? e.target.closest('.round-btn') : null;
    if (roundBtn) {
        document.querySelectorAll('.round-btn').forEach(b => b.classList.remove('active'));
        roundBtn.classList.add('active');
    }
    const swatch = e.target && e.target.closest ? e.target.closest('.color-swatch') : null;
    if (swatch) {
        if (e.target && e.target.id === 'doodle-rgb-picker') return;
        document.querySelectorAll('.color-swatch').forEach(c => c.classList.remove('active'));
        swatch.classList.add('active');
        const colorInput = document.getElementById('doodle-color');
        if (colorInput) colorInput.value = swatch.getAttribute('data-color');
    }
});

document.addEventListener('input', (e) => {
    if (e.target && e.target.id === 'doodle-rgb-picker') {
        const colorInput = document.getElementById('doodle-color');
        if (colorInput) colorInput.value = e.target.value;
        document.querySelectorAll('.color-swatch').forEach(c => c.classList.remove('active'));
        if (e.target.parentElement) {
            e.target.parentElement.setAttribute('data-color', e.target.value);
            e.target.parentElement.classList.add('active');
        }
    }
});

const DOODLE_WORDS = [
"apple", "banana", "helicopter", "elephant", "guitar", "mountain", "ocean", "pizza", "robot", "spider", "telescope", "umbrella", "volcano", "window", "zebra", "astronaut", "butterfly", "castle", "dragon", "engine", "firefighter", "ghost", "hospital", "island", "jungle", "kangaroo", "lighthouse", "mermaid", "ninja", "octopus", "penguin", "queen", "rocket", "submarine", "tornado", "unicorn", "vampire", "wizard", "xylophone", "yacht", "zombie", "airplane", "bridge", "camera", "diamond", "eagle", "forest", "galaxy", "hammer", "igloo", "jacket", "kettle", "ladder", "magnet", "needle", "ostrich", "parachute", "quilt", "radar", "scissors", "tractor", "ukulele", "vacuum", "windmill", "yoyo", "zeppelin", "anchor", "balloon", "cactus", "dolphin", "escalator", "fountain", "giraffe", "helmet", "iceberg", "jigsaw", "kayak", "lantern", "microscope", "notebook", "origami", "padlock", "compass", "rainbow", "satellite", "thermometer", "unicycle", "violin", "waterfall", "alligator", "avalanche", "backpack", "barbecue", "basketball", "binoculars", "blizzard", "boomerang", "bulldozer", "campfire", "caterpillar", "chandelier", "cheeseburger", "chocolate", "coconut", "crocodile", "dinosaur", "electricity", "flamingo", "glacier", "hamburger", "hedgehog", "hippopotamus", "hurricane", "jellyfish", "keyboard", "leopard", "limousine", "macaroni", "microphone", "motorcycle", "mushroom", "orchestra", "pancake", "pineapple", "platypus", "porcupine", "rhinoceros", "saxophone", "skeleton", "snowflake", "sombrero", "spaghetti", "squirrel", "strawberry", "sunflower", "symphony", "tarantula", "thunderstorm", "toothbrush", "trampoline", "typewriter", "vegetable", "volleyball", "watermelon", "wheelchair", "woodpecker", "zucchini", "acorn", "alarm", "alien", "ambulance", "ant", "apron", "arch", "arm", "armor", "arrow", "axe", "baby", "bacon", "badge", "bag", "bait", "baker", "ball", "bamboo", "band", "bank", "bar", "barn", "bat", "bath", "bear", "beard", "bed", "bee", "beef", "bell", "belt", "bench", "bike", "bird", "boat", "bone", "book", "boot", "bow", "bowl", "box", "boy", "brain", "branch", "bread", "brick", "broom", "brush", "bug", "bulb", "bull", "bus", "bush", "butter", "button", "cabin", "cable", "cake", "camel", "camp", "can", "candle", "candy", "cane", "cap", "car", "card", "cart", "cat", "cave", "chain", "chair", "chalk", "chef", "cherry", "chess", "chest", "chin", "chip", "church", "circle", "clam", "clock", "cloud", "clown", "club", "coal", "coat", "coin", "comb", "cone", "cook", "cord", "cork", "corn", "cow", "crab", "crane", "crow", "crown", "cube", "cup", "dart", "dash", "date", "deer", "desk", "dial", "dice", "dirt", "dish", "dog", "doll", "door", "dot", "dove", "drop", "drum", "duck", "dust", "ear", "earth", "egg", "elf", "eye", "face", "fan", "farm", "feather", "fence", "fern", "film", "fire", "fish", "flag", "flame", "fly", "fog", "foot", "fork", "frog", "fuel", "game", "gap", "gas", "gate", "gear", "gem", "girl", "glass", "globe", "glove", "goat", "gold", "golf", "goose", "grape", "grass", "grid", "grill", "gum", "hair", "hall", "hand", "harp", "hat", "hawk", "head", "heart", "heel", "hill", "hole", "home", "hook", "horn", "horse", "hose", "house", "hut", "ice", "ink", "iron", "jam", "jar", "jaw", "jeep", "jelly", "jet", "jewel", "juice", "jump", "key", "kid", "king", "kite", "knee", "knife", "knot", "lace", "lake", "lamp", "land", "lane", "leaf", "leg", "lemon", "lens", "lion", "lip", "lock", "log", "loop", "lung", "mail", "map", "mask", "mat", "match", "math", "meal", "meat", "melon", "milk", "mint", "mirror", "moon", "moth", "mouse", "mouth", "mud", "mug", "nail", "name", "neck", "nest", "net", "news", "night", "noise", "nose", "note", "nut", "oar", "oil", "onion", "oven", "owl", "page", "pail", "pain", "paint", "pan", "pants", "paper", "park", "part", "party", "path", "paw", "pea", "peach", "pear", "pen", "pencil", "pet", "pie", "pig", "pill", "pin", "pipe", "plant", "plate", "plug", "plum", "pocket", "poem", "pole", "pond", "pool", "pork", "port", "post", "pot", "potato", "prop", "pump", "pup", "raft", "rag", "rail", "rain", "rake", "ram", "rat", "ray", "rib", "rice", "ring", "river", "road", "rock", "roll", "roof", "room", "root", "rope", "rose", "rub", "rug", "rule", "sack", "sail", "salt", "sand", "saw", "scale", "scarf", "school", "scoop", "seat", "seed", "shark", "sheep", "sheet", "shell", "ship", "shirt", "shoe", "shop", "sign", "silk", "sink", "skate", "skin", "skirt", "sky", "sled", "sleep", "slide", "slug", "snail", "snake", "snow", "soap", "sock", "soil", "song", "soup", "space", "spade", "spark", "spear", "sponge", "spoon", "spot", "spring", "square", "star", "steam", "stem", "step", "stew", "stick", "stone", "stool", "stop", "store", "storm", "story", "stove", "straw", "street", "string", "suit", "sun", "swan", "swing", "sword", "table", "tail", "tank", "tape", "tax", "tea", "tear", "teeth", "tent", "test", "text", "thread", "throat", "thumb", "tick", "tie", "tiger", "time", "tin", "tire", "toad", "toe", "tomato", "tongue", "tool", "tooth", "top", "town", "toy", "track", "trail", "train", "trap", "tree", "trip", "truck", "tube", "tub", "twig", "twin", "vase", "veil", "vein", "vest", "vine", "voice", "wagon", "wall", "walnut", "wasp", "watch", "wave", "wax", "web", "weed", "well", "whale", "wheat", "wheel", "whip", "wind", "wing", "wire", "wolf", "wood", "wool", "worm", "yard", "yarn", "year", "yolk", "zero", "zinc", "zip", "zone"
];

let currentDoodleRound = -1;

let currentDoodleStatus = null;

let currentDoodleTool = 'pen';

function hexToRgba(hex) {
    if (!hex || typeof hex !== 'string') return [0, 0, 0, 255];
    let clean = hex.replace('#', '');
    if (clean.length === 3) {
        clean = clean.split('').map(c => c + c).join('');
    }
    const r = parseInt(clean.slice(0, 2), 16) || 0;
    const g = parseInt(clean.slice(2, 4), 16) || 0;
    const b = parseInt(clean.slice(4, 6), 16) || 0;
    return [r, g, b, 255];
}

window.emitCanvasUpdate = function() {
    const chatId = orionState.activeGameChatId || orionState.currentChatId;
    if (!chatId || !orionState.activeGameId || !auth.currentUser) return;
    const canvas = document.getElementById('doodle-canvas');
    if (!canvas) return;
    try {
        const dataUrl = canvas.toDataURL('image/png');
        update(ref(db, `games/${chatId}/${orionState.activeGameId}/doodle`), {
            snapshot: dataUrl,
            snapshotAt: Date.now()
        }).catch(err => console.error("Error emitting canvas update:", err));
    } catch (err) {
        console.error("Canvas toDataURL error:", err);
    }
};

window.fillCanvas = function(startX, startY, fillColorHex) {
    const canvas = document.getElementById('doodle-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const data = imgData.data;
    
    const clampedX = Math.max(0, Math.min(canvas.width - 1, Math.floor(startX)));
    const clampedY = Math.max(0, Math.min(canvas.height - 1, Math.floor(startY)));

    const startPos = (clampedY * canvas.width + clampedX) * 4;
    const startColor = [data[startPos], data[startPos+1], data[startPos+2], data[startPos+3]];
    const fillColor = hexToRgba(fillColorHex);
    
    if (startColor[0] === fillColor[0] && startColor[1] === fillColor[1] && startColor[2] === fillColor[2]) return;
    
    const matchColor = (pos) => data[pos] === startColor[0] && data[pos+1] === startColor[1] && data[pos+2] === startColor[2] && data[pos+3] === startColor[3];
    const colorPixel = (pos) => { data[pos] = fillColor[0]; data[pos+1] = fillColor[1]; data[pos+2] = fillColor[2]; data[pos+3] = 255; };
    
    const stack = [[clampedX, clampedY]];
    while (stack.length) {
        const [x, y] = stack.pop();
        let pos = (y * canvas.width + x) * 4;
        let dy = y;
        while (dy >= 0 && matchColor(pos)) { pos -= canvas.width * 4; dy--; }
        pos += canvas.width * 4; dy++;
        
        let reachLeft = false, reachRight = false;
        while (dy < canvas.height && matchColor(pos)) {
            colorPixel(pos);
            if (x > 0) {
                if (matchColor(pos - 4)) { if (!reachLeft) { stack.push([x - 1, dy]); reachLeft = true; } }
                else reachLeft = false;
            }
            if (x < canvas.width - 1) {
                if (matchColor(pos + 4)) { if (!reachRight) { stack.push([x + 1, dy]); reachRight = true; } }
                else reachRight = false;
            }
            pos += canvas.width * 4; dy++;
        }
    }
    ctx.putImageData(imgData, 0, 0);
    // Ensure bucket fill is emitted to Firebase as a full-canvas image snapshot so other players see it instantly
    window.emitCanvasUpdate(); 
};

window.selectDoodleWord = async (chosenWord) => {
    const chatId = orionState.activeGameChatId || orionState.currentChatId;
    if (!chatId || !orionState.activeGameId) return;
    const gameRef = ref(db, `games/${chatId}/${orionState.activeGameId}`);
    const snap = await get(gameRef);
    const g = snap.val();
    if (!g || g.status !== 'choosing') return;

    const word = chosenWord || (g.wordOptions && g.wordOptions[0]) || DOODLE_WORDS[0];
    const requestedRoundTime = (word.length * 5 + 30) * 1000;
    const roundDuration = Math.max(30000, requestedRoundTime);
    const now = window.getServerTime();
    const updatedUsedWords = [...(g.usedWords || []), word];

    await update(gameRef, {
        status: 'playing',
        targetWord: word,
        word: word,
        usedWords: updatedUsedWords,
        guessedPlayers: null,
        roundStartTime: now,
        startedAt: now,
        roundExpiresAt: now + roundDuration,
        turnEndTime: now + roundDuration,
        wordOptions: null,
        turnExpiresAt: null
    });
};

function startDoodleGame(gameData, gameId = orionState.activeGameId, chatId = orionState.activeGameChatId || orionState.currentChatId, opts = {}) {
    if (!chatId || !gameId || !auth.currentUser) return;
    if (gameData.status === 'finished') return;
    if (gameData.currentTurnIndex === currentDoodleTurn && 
        gameData.currentRound === currentDoodleRound && 
        gameData.status === currentDoodleStatus) return;

    orionState.activeGameId = gameId;
    orionState.activeGameChatId = chatId;
    orionState.gameStartedLocally = true;
    currentDoodleTurn = gameData.currentTurnIndex;
    currentDoodleRound = gameData.currentRound;
    currentDoodleStatus = gameData.status;

    const screen = document.getElementById('doodle-game-screen');
    const cvs = document.getElementById('doodle-canvas');
    const statusEl = document.getElementById('doodle-status');
    const wordDisplayEl = document.getElementById('doodle-word-display');
    const chatBoxEl = document.getElementById('doodle-chat-box');
    const selectionOverlay = document.getElementById('doodle-word-selection-overlay');
    const choiceTitle = document.getElementById('doodle-choice-title');
    const choiceTimer = document.getElementById('doodle-choice-timer');
    const choiceButtons = document.getElementById('doodle-choice-buttons');
    if (!screen || !cvs) return;

    const myUid = auth.currentUser.uid;
    const drawerUid = gameData.drawer || gameData.drawerUid;
    const isDrawer = (myUid === drawerUid);
    const keepMinimized = Boolean(
        opts?.startMinimized !== undefined
            ? opts.startMinimized
            : (window.Orion?.activeGame?.gameId === gameId && window.Orion?.activeGame?.minimized)
    );

    window.localGuessedCorrect = !!(gameData.guessedPlayers?.[myUid] || gameData.players?.[myUid]?.guessedCorrect);
    if (chatBoxEl && gameData.status === 'choosing') chatBoxEl.innerHTML = '';

    const minDoodleBtn = document.getElementById('minimize-doodle-btn');
    if (minDoodleBtn) {
        minDoodleBtn.onclick = () => window.Orion?.minimizeActiveGame?.();
    }

    window.Orion?.setActiveGameSession?.({
        type: 'doodle',
        chatId,
        gameId,
        title: 'Doodle Dash',
        icon: '🎨',
        statusText: isDrawer ? 'Your Turn to Draw!' : `Round ${gameData.currentRound || 1}/${gameData.maxRounds || 3}`,
        isYourTurn: Boolean(isDrawer),
        minimized: keepMinimized,
        onMinimize: () => {
            closeAnimatedModal(screen);
            screen.style.display = 'none';
        },
        onRestore: () => {
            openAnimatedModal(screen);
        },
        onLeave: () => document.getElementById('close-doodle-btn')?.click()
    });

    // Open modal before reading canvas clientWidth/clientHeight so layout size is non-zero
    if (!keepMinimized) {
        openAnimatedModal(screen);
        window.Orion?.pushMobileNavState?.('doodle-game');
        if (window.twemoji) twemoji.parse(screen);
    } else {
        screen.style.display = 'none';
    }

    const ctx = cvs.getContext('2d', { willReadFrequently: true });
    cvs.width = cvs.clientWidth || 720;
    cvs.height = cvs.clientHeight || 400;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    cleanupDoodleListeners();

    // Setup Tools
    const penBtn = document.getElementById('doodle-tool-pen');
    const bucketBtn = document.getElementById('doodle-tool-bucket');
    const eraserBtn = document.getElementById('doodle-tool-eraser');

    const updateToolBtns = () => {
        [penBtn, bucketBtn, eraserBtn].forEach(b => b && b.classList.remove('active'));
        if (currentDoodleTool === 'pen' && penBtn) penBtn.classList.add('active');
        if (currentDoodleTool === 'bucket' && bucketBtn) bucketBtn.classList.add('active');
        if (currentDoodleTool === 'eraser' && eraserBtn) eraserBtn.classList.add('active');
    };

    if (penBtn) penBtn.onclick = () => { currentDoodleTool = 'pen'; updateToolBtns(); };
    if (bucketBtn) bucketBtn.onclick = () => { currentDoodleTool = 'bucket'; updateToolBtns(); };
    if (eraserBtn) eraserBtn.onclick = () => { currentDoodleTool = 'eraser'; updateToolBtns(); };
    updateToolBtns();

    if (gameData.status === 'choosing') {
        cvs.style.opacity = '0.4';
        document.getElementById('doodle-tools').style.display = 'none';
        document.getElementById('doodle-guess-area').style.display = 'none';
        if (wordDisplayEl) wordDisplayEl.innerText = '';
        if (statusEl) statusEl.innerText = `Round ${gameData.currentRound || 1}/${gameData.maxRounds || 3}`;

        if (selectionOverlay) selectionOverlay.style.display = 'flex';

        const options = gameData.wordOptions || [];
        if (isDrawer) {
            if (choiceTitle) choiceTitle.innerText = "Choose a word to draw";
            if (choiceButtons) {
                choiceButtons.innerHTML = '';
                options.forEach(word => {
                    const btn = document.createElement('button');
                    btn.type = 'button';
                    btn.className = 'glass-btn-primary';
                    btn.style.cssText = 'padding: 12px 18px; font-size: 16px; font-weight: 700; text-transform: capitalize; border-radius: 12px; cursor: pointer;';
                    btn.innerText = word;
                    btn.onclick = () => {
                        window.selectDoodleWord(word);
                    };
                    choiceButtons.appendChild(btn);
                });
            }
        } else {
            const drawerName = getPlayerDisplayName(gameData.players?.[drawerUid]).split(' ')[0] || 'Drawer';
            if (choiceTitle) choiceTitle.innerText = `${drawerName} is choosing a word...`;
            if (choiceButtons) choiceButtons.innerHTML = '<div style="opacity: 0.6; font-size: 14px; margin-top: 8px;">Get ready to guess!</div>';
        }

        let choiceExpiredTriggered = false;
        const updateChoiceTimer = () => {
            const leftSec = Math.max(0, Math.ceil(((gameData.turnExpiresAt || (window.getServerTime() + 10000)) - window.getServerTime()) / 1000));
            if (choiceTimer) choiceTimer.innerText = `${leftSec}s`;
            if (leftSec <= 0 && !choiceExpiredTriggered) {
                choiceExpiredTriggered = true;
                if (activeDoodleChoiceTimerInt) {
                    clearInterval(activeDoodleChoiceTimerInt);
                    activeDoodleChoiceTimerInt = null;
                }
                if (isDrawer || auth.currentUser.uid === (gameData.hostId || gameData.host)) {
                    window.selectDoodleWord(options[0] || DOODLE_WORDS[0]);
                }
            }
        };
        activeDoodleChoiceTimerInt = setInterval(updateChoiceTimer, 1000);
        updateChoiceTimer();
        doodleUnsubs.push(() => {
            if (activeDoodleChoiceTimerInt) {
                clearInterval(activeDoodleChoiceTimerInt);
                activeDoodleChoiceTimerInt = null;
            }
        });

    } else if (gameData.status === 'playing') {
        if (selectionOverlay) selectionOverlay.style.display = 'none';
        cvs.style.opacity = '1';
        document.getElementById('doodle-tools').style.display = isDrawer ? 'flex' : 'none';
        document.getElementById('doodle-guess-area').style.display = isDrawer ? 'none' : 'flex';

        const guessInput = document.getElementById('doodle-guess-input');
        if (guessInput) {
            guessInput.value = '';
            guessInput.placeholder = window.localGuessedCorrect ? 'Guessed! Chat with winners...' : 'Type your guess...';
            guessInput.onkeydown = (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    window.submitDoodleGuess();
                }
            };
        }

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, cvs.width, cvs.height);

        let currentRoundStatus = 'playing';
        let revealTriggered = false;

        const roundExpiresAt = gameData.roundExpiresAt || gameData.turnEndTime || (window.getServerTime() + 30000);
        const roundStartTime = gameData.roundStartTime || gameData.startedAt || (window.getServerTime() - 1000);
        const currentWord = gameData.targetWord || gameData.word || "";

        const updateTimerText = () => {
            if (currentRoundStatus !== 'playing') return;
            const serverNow = window.getServerTime();
            const timeLeft = Math.max(0, Math.floor((roundExpiresAt - serverNow) / 1000));
            const timeElapsed = serverNow - roundStartTime;

            let displayWord = "";
            if (isDrawer) {
                displayWord = currentWord;
            } else {
                const maxHints = currentWord.length <= 4 ? 2 : 3;
                let revealedIndices = [];
                
                // Seed random based on the word itself so hints don't flicker
                if (timeElapsed >= 10000) {
                    for (let i = 0; i < maxHints; i++) {
                        revealedIndices.push((currentWord.length * (i + 7)) % currentWord.length);
                    }
                }
                
                displayWord = currentWord.split('').map((char, index) => {
                    return revealedIndices.includes(index) ? char : '_';
                }).join(' ');
            }

            // Set the UI Layout: _ _ _ _ _ (5) 30s
            if (wordDisplayEl) {
                wordDisplayEl.innerText = `${displayWord} (${currentWord.length}) ${timeLeft}s`;
            }
            if (statusEl) {
                statusEl.innerText = `Round ${gameData.currentRound || 1}/${gameData.maxRounds || 3} • ${isDrawer ? 'You are drawing!' : 'Type your guess below'}`;
            }
            window.Orion?.updateActiveGameStatus?.({
                gameId,
                statusText: `${isDrawer ? 'Drawing' : `Round ${gameData.currentRound || 1}/${gameData.maxRounds || 3}`} · ${timeLeft}s`,
                isYourTurn: Boolean(isDrawer)
            });

            if (timeLeft <= 0 && isDrawer && !revealTriggered) {
                revealTriggered = true;
                currentRoundStatus = 'reveal';
                if (activeDoodleTimerInt) {
                    clearInterval(activeDoodleTimerInt);
                    activeDoodleTimerInt = null;
                }
                update(ref(db, `games/${chatId}/${gameId}`), { status: 'reveal' });
            }
        };

        activeDoodleTimerInt = setInterval(updateTimerText, 1000);
        updateTimerText();
        doodleUnsubs.push(() => {
            clearDoodleTimers();
        });

        // Drawer pointer handling (drawing, eraser, bucket)
        if (isDrawer) {
            let drawing = false, lx = 0, ly = 0;
            const getPos = (e) => {
                const r = cvs.getBoundingClientRect();
                const evt = e.touches ? e.touches[0] : e;
                const scaleX = cvs.width / (r.width || 1);
                const scaleY = cvs.height / (r.height || 1);
                return {
                    x: (evt.clientX - r.left) * scaleX,
                    y: (evt.clientY - r.top) * scaleY
                };
            };

            cvs.onpointerdown = (e) => {
                if (e.cancelable) e.preventDefault();
                if (cvs.setPointerCapture && e.pointerId !== undefined) {
                    try { cvs.setPointerCapture(e.pointerId); } catch (_) {}
                }
                const p = getPos(e);
                if (currentDoodleTool === 'bucket') {
                    const col = document.getElementById('doodle-color').value || '#000000';
                    window.fillCanvas(p.x, p.y, col);
                    return;
                }
                drawing = true;
                lx = p.x;
                ly = p.y;
            };
            cvs.onpointerup = () => { drawing = false; };
            cvs.onpointercancel = () => { drawing = false; };
            cvs.onpointermove = (e) => {
                if (!drawing || currentDoodleTool === 'bucket') return;
                if (e.cancelable) e.preventDefault();

                const p = getPos(e);
                const col = currentDoodleTool === 'eraser' ? '#ffffff' : document.getElementById('doodle-color').value;
                const rawSize = parseInt(document.getElementById('doodle-size').value, 10) || 5;
                const size = currentDoodleTool === 'eraser' ? rawSize * 2 : rawSize;

                ctx.beginPath();
                ctx.moveTo(lx, ly);
                ctx.lineTo(p.x, p.y);
                ctx.strokeStyle = col;
                ctx.lineWidth = size;
                ctx.stroke();

                push(ref(db, `games/${chatId}/${gameId}/doodle/strokes`), {
                    x0: lx / cvs.width,
                    y0: ly / cvs.height,
                    x1: p.x / cvs.width,
                    y1: p.y / cvs.height,
                    c: col,
                    s: size
                });
                lx = p.x;
                ly = p.y;
            };
        }
    }

    let doodleEnded = false;
    const closeDoodleBtn = document.getElementById('close-doodle-btn');
    if (closeDoodleBtn) {
        closeDoodleBtn.onclick = () => {
            const isActive = Boolean(!doodleEnded && currentDoodleStatus !== 'finished' && orionState.gameStartedLocally);
            window.confirmCloseActiveGame(isActive, async () => {
                doodleEnded = true;
                cleanupDoodleListeners();
                currentDoodleTurn = -1;
                currentDoodleRound = -1;
                currentDoodleStatus = null;
                orionState.gameStartedLocally = false;
                window.Orion?.clearActiveGameSession?.(gameId);
                closeAnimatedModal(screen);
                if (chatId && gameId && auth.currentUser) {
                    const pRef = ref(db, `games/${chatId}/${gameId}/players/${myUid}`);
                    try { await onDisconnect(pRef).cancel(); } catch (_) {}
                    try {
                        const leaveUpdates = {};
                        leaveUpdates[`games/${chatId}/${gameId}/players/${myUid}/leftLobby`] = true;
                        leaveUpdates[`games/${chatId}/${gameId}/players/${myUid}/active`] = false;
                        leaveUpdates[`games/${chatId}/${gameId}/lockedPlayers/${myUid}/leftLobby`] = true;
                        leaveUpdates[`games/${chatId}/${gameId}/lockedPlayers/${myUid}/active`] = false;
                        await update(ref(db), leaveUpdates);
                        const freshSnap = await get(ref(db, `games/${chatId}/${gameId}`));
                        const fresh = freshSnap.val();
                        if (fresh && fresh.status !== 'finished') {
                            const activeRoster = getMergedGameRoster(fresh).filter(p => !p.leftLobby);
                            const currentDrawerUid = fresh.drawer || fresh.drawerUid;
                            if (activeRoster.length < 2) {
                                await update(ref(db, `games/${chatId}/${gameId}`), {
                                    status: 'finished',
                                    finishedAt: window.getServerTime()
                                });
                            } else if (currentDrawerUid === myUid) {
                                await window.advanceDoodleTurn(fresh.currentTurnIndex, { reason: 'drawer_left' });
                            }
                        }
                    } catch (_) {}
                }
            });
        };
    }

    const unSubStrokes = onChildAdded(ref(db, `games/${chatId}/${gameId}/doodle/strokes`), snap => {
        if (isDrawer) return;
        const val = snap.val();
        if (!val) return;
        ctx.beginPath();
        ctx.moveTo(val.x0 * cvs.width, val.y0 * cvs.height);
        ctx.lineTo(val.x1 * cvs.width, val.y1 * cvs.height);
        ctx.strokeStyle = val.c;
        ctx.lineWidth = val.s;
        ctx.stroke();
    });

    const unSubClear = onValue(ref(db, `games/${chatId}/${gameId}/doodle/clearAt`), snap => {
        if (snap.exists()) {
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, cvs.width, cvs.height);
        }
    });

    const unSubSnapshot = onValue(ref(db, `games/${chatId}/${gameId}/doodle/snapshot`), snap => {
        if (isDrawer) return;
        const dataUrl = snap.val();
        if (dataUrl) {
            const img = new Image();
            img.onload = () => {
                ctx.drawImage(img, 0, 0, cvs.width, cvs.height);
            };
            img.src = dataUrl;
        }
    });

    const unSubChat = onChildAdded(ref(db, `games/${chatId}/${gameId}/doodle/chat`), snap => {
        const msg = snap.val();
        if (!msg) return;
        const amDrawer = ((gameData.drawer || gameData.drawerUid) === myUid);

        // Blind logic: Hide messages from winners from active guessers
        if (msg.hiddenFromGuessers && !amDrawer && !window.localGuessedCorrect && msg.uid !== myUid) {
            return;
        }

        const chatBox = document.getElementById('doodle-chat-box');
        if (!chatBox) return;
        const el = document.createElement('div');
        el.style.padding = '2px 4px';

        if (msg.isSystem) {
            el.style.color = '#4cd964';
            el.style.fontWeight = 'bold';
            el.innerText = msg.text;
        } else {
            const color = msg.hiddenFromGuessers ? '#4cd964' : 'var(--text-main)';
            el.innerHTML = `<b style="color:var(--accent);">${escapeHTML(msg.name || 'Player')}:</b> <span style="color:${color};">${escapeHTML(msg.text || '')}</span>`;
        }
        chatBox.appendChild(el);
        chatBox.scrollTop = chatBox.scrollHeight;
    });

    const unSubGame = onValue(ref(db, `games/${chatId}/${gameId}`), async (snap) => {
        const freshData = snap.val();
        if (!freshData) return;

        if (freshData.lastAdvanceReason === 'all_guessed' && freshData.lastAdvanceAt && freshData.lastAdvanceAt !== lastNotifiedDoodleAdvanceAt) {
            lastNotifiedDoodleAdvanceAt = freshData.lastAdvanceAt;
            if (typeof showNotification === 'function') {
                showNotification("Everyone guessed the word! Moving to the next drawer...", "info");
            }
        }

        if (freshData.status === 'reveal') {
            if (activeDoodleTimerInt) {
                clearInterval(activeDoodleTimerInt);
                activeDoodleTimerInt = null;
            }
            if (selectionOverlay) selectionOverlay.style.display = 'none';
            if (wordDisplayEl) wordDisplayEl.innerText = `${freshData.targetWord || freshData.word || ''}`;
            if (statusEl) statusEl.innerText = `Round Over! The word was: ${freshData.targetWord || freshData.word || ''}`;
            cvs.style.opacity = '0.3';

            if (auth.currentUser.uid === (freshData.drawer || freshData.drawerUid) && !activeDoodleRevealTimeout) {
                activeDoodleRevealTimeout = setTimeout(() => window.advanceDoodleTurn(freshData.currentTurnIndex), 3000);
            }
        } else if (freshData.status === 'finished' && !doodleEnded) {
            doodleEnded = true;
            cleanupDoodleListeners();
            orionState.gameStartedLocally = false;
            currentDoodleTurn = -1;
            currentDoodleRound = -1;
            currentDoodleStatus = null;
            const wasMinimized = Boolean(window.Orion?.activeGame?.gameId === gameId && window.Orion?.activeGame?.minimized);
            closeAnimatedModal(screen);

            if (freshData.inviteMsgId) {
                await update(ref(db, `messages/${chatId}/${freshData.inviteMsgId}`), { expired: true });
            }

            if (wasMinimized) {
                window.Orion?.setActiveGameSession?.({
                    type: 'doodle',
                    chatId,
                    gameId,
                    title: 'Doodle Dash',
                    icon: '🎨',
                    statusText: 'Results Ready!',
                    isYourTurn: true,
                    minimized: true,
                    onMinimize: () => {},
                    onRestore: () => {
                        openMatchPodiumView(gameId, chatId, freshData);
                        schedulePodiumCleanup(gameId, chatId);
                    },
                    onLeave: () => window.Orion?.clearActiveGameSession?.(gameId)
                });
            } else {
                window.Orion?.clearActiveGameSession?.(gameId);
                openMatchPodiumView(gameId, chatId, freshData);
                schedulePodiumCleanup(gameId, chatId);
            }
        } else if (freshData.status !== currentDoodleStatus || freshData.currentTurnIndex !== currentDoodleTurn) {
            startDoodleGame(freshData, gameId, chatId);
        }
    });

    doodleUnsubs.push(unSubStrokes, unSubClear, unSubSnapshot, unSubChat, unSubGame);
}

window.clearDoodle = async () => {
    const chatId = orionState.activeGameChatId || orionState.currentChatId;
    if (!chatId || !orionState.activeGameId) return;
    const cvs = document.getElementById('doodle-canvas');
    if (cvs) {
        const ctx = cvs.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, cvs.width, cvs.height);
    }
    await remove(ref(db, `games/${chatId}/${orionState.activeGameId}/doodle/strokes`));
    await remove(ref(db, `games/${chatId}/${orionState.activeGameId}/doodle/snapshot`));
    await update(ref(db, `games/${chatId}/${orionState.activeGameId}/doodle`), { clearAt: Date.now() });
};

window.advanceDoodleTurn = async (arg1 = null, options = {}) => {
    const chatId = orionState.activeGameChatId || orionState.currentChatId;
    const targetGameId = (typeof arg1 === 'string' && arg1) ? arg1 : orionState.activeGameId;
    const expectedTurnIndex = (typeof arg1 === 'number') ? arg1 : (options.expectedTurnIndex ?? null);

    if (!chatId || !targetGameId || isAdvancingDoodleTurn) return;
    isAdvancingDoodleTurn = true;
    clearDoodleTimers();
    try {
        const gameRef = ref(db, `games/${chatId}/${targetGameId}`);
        const initialSnap = await get(gameRef);
        const initialG = initialSnap.val();
        if (!initialG) return;
        if (options.requirePlayingStatus) {
            if (initialG.status !== 'playing') return;
        } else if (initialG.status !== 'playing' && initialG.status !== 'reveal' && initialG.status !== 'choosing') {
            return;
        }
        if (expectedTurnIndex !== null && initialG.currentTurnIndex !== expectedTurnIndex) return;

        // Atomic per-turn lock prevents concurrent guessers from double-advancing or skipping turns
        const lockKey = `${initialG.currentRound || 1}_${initialG.currentTurnIndex ?? 0}`;
        const lockRef = ref(db, `games/${chatId}/${targetGameId}/turnLocks/${lockKey}`);
        const lockRes = await runTransaction(lockRef, (current) => {
            if (current !== null) return;
            return auth.currentUser?.uid || true;
        });
        if (!lockRes.committed) return;

        const snap = await get(gameRef);
        const g = snap.val();
        if (!g) return;
        if (options.requirePlayingStatus) {
            if (g.status !== 'playing') return;
        } else if (g.status !== 'playing' && g.status !== 'reveal' && g.status !== 'choosing') {
            return;
        }
        if (expectedTurnIndex !== null && g.currentTurnIndex !== expectedTurnIndex) return;

        let nextIdx = (g.currentTurnIndex ?? 0) + 1;
        let nextRound = g.currentRound || 1;
        const order = g.turnOrder || [];
        const isUidActive = (uid) => {
            if (!uid) return false;
            if (g.players?.[uid]?.leftLobby || g.lockedPlayers?.[uid]?.leftLobby) return false;
            return Boolean(g.players?.[uid] || g.lockedPlayers?.[uid]);
        };
        const activeCount = order.filter(isUidActive).length;

        const advanceAt = Date.now();
        const advanceReason = options.reason || null;

        if (activeCount < 2) {
            await update(gameRef, {
                status: 'finished',
                finishedAt: window.getServerTime(),
                guessedPlayers: null,
                lastAdvanceReason: advanceReason,
                lastAdvanceAt: advanceAt
            });
            return;
        }

        let safety = 0;
        while (safety < order.length * 2) {
            if (nextIdx >= order.length) {
                nextIdx = 0;
                nextRound++;
            }
            if (nextRound > (g.maxRounds || 1)) break;
            if (isUidActive(order[nextIdx])) break;
            nextIdx++;
            safety++;
        }

        // Check Game Over
        if (nextRound > (g.maxRounds || 1)) {
            await update(gameRef, {
                status: 'finished',
                finishedAt: window.getServerTime(),
                guessedPlayers: null,
                lastAdvanceReason: advanceReason,
                lastAdvanceAt: advanceAt
            });
            return;
        }

        const nextDrawerUid = order[nextIdx] || g.drawerUid || g.drawer;

        // When a new drawer's turn starts: 10 seconds to choose from 3 random words
        const wordOptions = [];
        while (wordOptions.length < 3) {
            const word = DOODLE_WORDS[Math.floor(Math.random() * DOODLE_WORDS.length)];
            if (!wordOptions.includes(word)) wordOptions.push(word);
        }

        await remove(ref(db, `games/${chatId}/${targetGameId}/doodle/strokes`));
        await remove(ref(db, `games/${chatId}/${targetGameId}/doodle/chat`));
        await remove(ref(db, `games/${chatId}/${targetGameId}/doodle/snapshot`));
        await update(ref(db, `games/${chatId}/${targetGameId}/doodle`), { clearAt: advanceAt });

        const updates = {
            status: 'choosing',
            currentTurnIndex: nextIdx,
            currentRound: nextRound,
            drawer: nextDrawerUid,
            drawerUid: nextDrawerUid,
            wordOptions: wordOptions,
            guessedPlayers: null,
            lastAdvanceReason: advanceReason,
            lastAdvanceAt: advanceAt,
            turnExpiresAt: window.getServerTime() + 10000 // 10 seconds to choose
        };
        Object.keys(g.players || {}).forEach(uid => {
            updates[`players/${uid}/guessedCorrect`] = null;
        });

        await update(gameRef, updates);
    } finally {
        isAdvancingDoodleTurn = false;
    }
};

window.submitDoodleGuess = async () => {
    const chatId = orionState.activeGameChatId || orionState.currentChatId;
    if (!chatId || !orionState.activeGameId || !auth.currentUser || isSubmittingDoodleGuess) return;
    const input = document.getElementById('doodle-guess-input');
    const guess = input ? input.value.trim() : '';
    if (!guess) return;
    input.value = '';

    isSubmittingDoodleGuess = true;
    try {
        const gameRef = ref(db, `games/${chatId}/${orionState.activeGameId}`);
        const snap = await get(gameRef);
        const gData = snap.val();
        if (!gData || gData.status !== 'playing') return;
        const currentWord = String(gData.targetWord || gData.word || '').trim();
        if (!currentWord) return;

        const myUid = auth.currentUser.uid;
        const myName = getPlayerDisplayName(gData.players?.[myUid]).split(' ')[0] || 'Player';
        const drawerId = gData.drawer || gData.drawerUid;

        // If already guessed correct (or drawing), send as hidden chat message
        if (window.localGuessedCorrect || myUid === drawerId) {
            push(ref(db, `games/${chatId}/${orionState.activeGameId}/doodle/chat`), {
                uid: myUid,
                name: myName,
                text: guess,
                hiddenFromGuessers: true
            });
            return;
        }

        if (guess.toLowerCase() === currentWord.toLowerCase()) {
            window.localGuessedCorrect = true;
            input.placeholder = 'Guessed! Chat with winners...';
            const roundExpiresAt = gData.roundExpiresAt || gData.turnEndTime || (window.getServerTime() + 30000);
            const timeLeft = Math.max(1, Math.floor((roundExpiresAt - window.getServerTime()) / 1000));
            const points = timeLeft * 10;

            await update(gameRef, {
                [`players/${myUid}/score`]: increment(points),
                [`players/${myUid}/guessedCorrect`]: true,
                [`guessedPlayers/${myUid}`]: true,
                [`players/${drawerId}/score`]: increment(Math.floor(points / 2))
            });

            push(ref(db, `games/${chatId}/${orionState.activeGameId}/doodle/chat`), {
                uid: 'system',
                text: `${myName} guessed the word!`,
                isSystem: true
            });

            const freshSnap = await get(gameRef);
            const freshGameData = freshSnap.val();
            if (!freshGameData) return;

            const allPlayers = Object.keys(freshGameData.players || {}).filter(uid => !freshGameData.players?.[uid]?.leftLobby && !freshGameData.lockedPlayers?.[uid]?.leftLobby);
            const activeDrawerId = freshGameData.drawer || freshGameData.drawerUid || drawerId;
            const nonDrawers = allPlayers.filter(uid => uid !== activeDrawerId);
            const guessedUids = Object.keys(freshGameData.guessedPlayers || {});
            if (!guessedUids.includes(myUid)) {
                guessedUids.push(myUid);
            }
            allPlayers.forEach(uid => {
                if (freshGameData.players?.[uid]?.guessedCorrect && !guessedUids.includes(uid)) {
                    guessedUids.push(uid);
                }
            });

            const everyoneGuessed = nonDrawers.length > 0 && nonDrawers.every(uid => guessedUids.includes(uid));

            if (everyoneGuessed && freshGameData.status === 'playing') {
                await window.advanceDoodleTurn(freshGameData.currentTurnIndex, {
                    requirePlayingStatus: true,
                    reason: 'all_guessed'
                });
            }
        } else {
            push(ref(db, `games/${chatId}/${orionState.activeGameId}/doodle/chat`), {
                uid: myUid,
                name: myName,
                text: guess
            });
        }
    } finally {
        isSubmittingDoodleGuess = false;
    }
};

const SPY_RANDOM_THEME = 'Random (All Themes)';
const SPY_THEME_OPTIONS = [
    SPY_RANDOM_THEME,
    'Games',
    'Food & Drinks',
    'Places',
    'Movies & TV',
    'Tech & Apps',
    'Sports & Hobbies'
];
const SPY_ROUND_OPTIONS = [1, 2, 3, 4, 5, 6, 8, 10];
const SPY_PASS_OPTIONS = [1, 2, 3, 4, 5];
const SPY_DEFAULT_TOTAL_ROUNDS = 3;
const SPY_DEFAULT_PASSES_PER_ROUND = 2;

const SPY_WORD_POOLS = {
    'Games': [
        'Minecraft', 'Brawl Stars', 'Fortnite', 'Roblox', 'Among Us',
        'GTA V', 'Clash Royale', 'Clash of Clans', 'Valorant', 'Counter-Strike',
        'FIFA', 'Rocket League', 'Tetris', 'Chess', 'Mario Kart',
        'Pokemon', 'Call of Duty', 'League of Legends', 'Subway Surfers', 'Geometry Dash',
        "Five Nights at Freddy's", 'Terraria', 'PUBG', 'Apex Legends', 'Genshin Impact'
    ],
    'Food & Drinks': [
        'Pizza', 'Burger', 'Sushi', 'Tacos', 'Ice Cream',
        'Ramen', 'Pancakes', 'Chocolate', 'Coca-Cola', 'Coffee',
        'Bubble Tea', 'French Fries', 'Donut', 'Watermelon', 'Popcorn',
        'Kebab', 'Pasta', 'Cheesecake', 'Energy Drink', 'Hot Dog'
    ],
    'Places': [
        'School', 'Hospital', 'Airport', 'Beach', 'Cinema',
        'Gym', 'Supermarket', "McDonald's", 'Zoo', 'Waterpark',
        'Hotel', 'Library', 'Stadium', 'Police Station', 'Subway Station',
        'Campground', 'Shopping Mall', 'Amusement Park', 'Museum', 'Skatepark'
    ],
    'Movies & TV': [
        'Spider-Man', 'Batman', 'Harry Potter', 'Star Wars', 'Shrek',
        'SpongeBob', 'Stranger Things', 'Squid Game', 'Avengers', 'Toy Story',
        'Naruto', 'Dragon Ball', 'Wednesday', 'The Simpsons', 'Jurassic Park',
        'Minions', 'Frozen', 'John Wick', 'Breaking Bad', 'Titanic'
    ],
    'Tech & Apps': [
        'YouTube', 'TikTok', 'Discord', 'Instagram', 'Spotify',
        'Netflix', 'PlayStation', 'iPhone', 'Nintendo Switch', 'ChatGPT',
        'Snapchat', 'WhatsApp', 'Twitch', 'Google Maps', 'VR Headset',
        'AirPods', 'Laptop', 'Smartwatch', 'Drone', 'Wi-Fi'
    ],
    'Sports & Hobbies': [
        'Football', 'Basketball', 'Swimming', 'Skateboarding', 'Boxing',
        'Tennis', 'Bowling', 'Fishing', 'Camping', 'Photography',
        'Cooking', 'Drawing', 'Guitar', 'Cycling', 'Snowboarding',
        'Golf', 'Karate', 'Chess', 'Gymnastics', 'Surfing'
    ]
};

window.spyGameInterval = null;

window.spyGameUnsubscribe = null;

let activeSpyChatId = null;

let activeSpyGameId = null;

let activeSpyGameData = null;

let spyRoleHidden = false;

let spyTimeoutInFlightKey = null;

let lastRenderedSpyStateKey = null;

let lastRenderedSpyRound = null;

let isSubmittingSpyAction = false;

let spyInviteExpiredMarked = false;

let spyUiMinimized = false;

function getSpyHostUid(gameData) {
    return gameData?.hostUid || gameData?.hostId || gameData?.host || gameData?.creator || null;
}

function pickNextLobbyHostUid(playersObj = {}) {
    const uids = Object.keys(playersObj || {});
    if (uids.length === 0) return null;
    uids.sort((a, b) => {
        const ta = Number(playersObj[a]?.joinedAt) || 0;
        const tb = Number(playersObj[b]?.joinedAt) || 0;
        if (ta !== tb) return ta - tb;
        return a.localeCompare(b);
    });
    return uids[0];
}

function normalizeSpyThemeOption(rawTheme) {
    const clean = String(rawTheme || '').trim();
    const matched = SPY_THEME_OPTIONS.find(opt => opt.toLowerCase() === clean.toLowerCase());
    return matched || SPY_RANDOM_THEME;
}

function sanitizeSpyTotalRounds(rawRounds) {
    const num = Number(rawRounds);
    return SPY_ROUND_OPTIONS.includes(num) ? num : SPY_DEFAULT_TOTAL_ROUNDS;
}

function sanitizeSpyPassesPerRound(rawPasses) {
    const num = Number(rawPasses);
    return SPY_PASS_OPTIONS.includes(num) ? num : SPY_DEFAULT_PASSES_PER_ROUND;
}

function getSpyTotalRounds(gameData) {
    // Handle legacy matches where totalRounds stored cluePassesPerRound alongside totalMatchRounds
    if (gameData && gameData.totalMatchRounds != null && gameData.cluePassesPerRound != null && gameData.passesPerRound == null) {
        return Math.max(1, Number(gameData.totalMatchRounds) || SPY_DEFAULT_TOTAL_ROUNDS);
    }
    return Math.max(1, Number(gameData?.totalRounds ?? gameData?.totalMatchRounds) || SPY_DEFAULT_TOTAL_ROUNDS);
}

function getSpyPassesPerRound(gameData) {
    return Math.max(1, Number(gameData?.passesPerRound ?? gameData?.cluePassesPerRound) || SPY_DEFAULT_PASSES_PER_ROUND);
}

function getSpyPlayerName(players, uid, lockedPlayers = null) {
    return String(getPlayerDisplayName(players?.[uid] || lockedPlayers?.[uid]) || 'Player').substring(0, 15);
}

function normalizeSpyList(raw) {
    if (Array.isArray(raw)) return raw;
    if (raw && typeof raw === 'object') return Object.values(raw);
    return [];
}

function shuffleSpyArray(list) {
    const copy = [...list];
    for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
}

function pickNextSpyUid(activePlayersList = [], lastSpyUid = null) {
    const normalized = normalizeSpyList(activePlayersList)
        .map(p => (typeof p === 'string' ? p : p?.uid))
        .filter(Boolean);
    if (normalized.length === 0) return null;
    const candidates = lastSpyUid
        ? normalized.filter(uid => uid !== lastSpyUid)
        : [...normalized];
    const pool = candidates.length > 0 ? candidates : normalized;
    return pool[Math.floor(Math.random() * pool.length)];
}

function pickSpyWord(usedWords = [], selectedTheme = SPY_RANDOM_THEME) {
    const usedSet = new Set(
        normalizeSpyList(usedWords)
            .map(w => String(w || '').trim().toLowerCase())
            .filter(Boolean)
    );
    const themeChoice = normalizeSpyThemeOption(selectedTheme);
    const themeKeys = Object.keys(SPY_WORD_POOLS);

    let chosenCategory = themeChoice;
    if (themeChoice === SPY_RANDOM_THEME || !SPY_WORD_POOLS[themeChoice]) {
        const themesWithUnused = themeKeys.filter(cat =>
            SPY_WORD_POOLS[cat].some(w => !usedSet.has(w.toLowerCase()))
        );
        const themePool = themesWithUnused.length > 0 ? themesWithUnused : themeKeys;
        chosenCategory = themePool[Math.floor(Math.random() * themePool.length)];
    }

    const wordsInTheme = SPY_WORD_POOLS[chosenCategory] || SPY_WORD_POOLS['Games'];
    const unusedInTheme = wordsInTheme.filter(w => !usedSet.has(w.toLowerCase()));
    const wordPool = unusedInTheme.length > 0 ? unusedInTheme : wordsInTheme;
    const word = wordPool[Math.floor(Math.random() * wordPool.length)];
    return { category: chosenCategory, word };
}

function renderSpyLobbySettings({ gameRef, data, players, isHost, hostUid }) {
    let container = document.getElementById('spy-lobby-settings');
    if (!container) {
        const modalContent = document.querySelector('#flag-game-lobby-modal .modal-content');
        const playersGroup = document.getElementById('lobby-players-list')?.closest('.field-group');
        if (!modalContent) return;
        container = document.createElement('div');
        container.id = 'spy-lobby-settings';
        container.className = 'spy-lobby-settings';
        if (playersGroup) {
            modalContent.insertBefore(container, playersGroup);
        } else {
            modalContent.appendChild(container);
        }
    }

    container.style.display = 'flex';
    const selectedTheme = normalizeSpyThemeOption(data?.selectedTheme);
    const totalRounds = sanitizeSpyTotalRounds(data?.totalRounds ?? data?.totalMatchRounds);
    const passesPerRound = sanitizeSpyPassesPerRound(data?.passesPerRound ?? data?.cluePassesPerRound);
    const hostName = escapeHTML(getSpyPlayerName(players, hostUid));

    if (!isHost) {
        container.innerHTML = `
            <div class="spy-setting-label-row">
                <span class="spy-setting-label">Match Setup</span>
                <span class="spy-setting-val">Host: ${hostName}</span>
            </div>
            <div class="spy-readonly-summary">
                <span class="spy-readonly-chip">Theme: <strong>${escapeHTML(selectedTheme)}</strong></span>
                <span class="spy-readonly-chip">Rounds: <strong>${totalRounds}</strong></span>
                <span class="spy-readonly-chip">Passes: <strong>${passesPerRound}</strong></span>
            </div>
            <div class="spy-host-hint">Only the Lobby Admin can change match settings before starting.</div>
        `;
        return;
    }

    const themePillsHtml = SPY_THEME_OPTIONS.map(opt => {
        const isActive = opt === selectedTheme;
        return `<button type="button" class="spy-pill-btn ${isActive ? 'active' : ''}" data-spy-theme="${escapeHTML(opt)}">${escapeHTML(opt)}</button>`;
    }).join('');

    const roundPillsHtml = SPY_ROUND_OPTIONS.map(r => {
        const isActive = r === totalRounds;
        return `<button type="button" class="spy-pill-btn ${isActive ? 'active' : ''}" data-spy-rounds="${r}">${r}</button>`;
    }).join('');

    const passPillsHtml = SPY_PASS_OPTIONS.map(p => {
        const isActive = p === passesPerRound;
        return `<button type="button" class="spy-pill-btn ${isActive ? 'active' : ''}" data-spy-passes="${p}">${p}</button>`;
    }).join('');

    container.innerHTML = `
        <div class="spy-setting-block">
            <div class="spy-setting-label-row">
                <span class="spy-setting-label">Theme</span>
                <span class="spy-setting-val">${escapeHTML(selectedTheme)}</span>
            </div>
            <div class="spy-pill-group">${themePillsHtml}</div>
        </div>
        <div class="spy-setting-block">
            <div class="spy-setting-label-row">
                <span class="spy-setting-label">Rounds</span>
                <span class="spy-setting-val">${totalRounds} ${totalRounds === 1 ? 'round' : 'rounds'}</span>
            </div>
            <div class="spy-pill-group">${roundPillsHtml}</div>
        </div>
        <div class="spy-setting-block">
            <div class="spy-setting-label-row">
                <span class="spy-setting-label">Passes per Round</span>
                <span class="spy-setting-val">${passesPerRound} ${passesPerRound === 1 ? 'pass' : 'passes'}</span>
            </div>
            <div class="spy-pill-group">${passPillsHtml}</div>
        </div>
    `;

    container.querySelectorAll('[data-spy-theme]').forEach(btn => {
        btn.onclick = () => {
            const val = normalizeSpyThemeOption(btn.dataset.spyTheme);
            update(gameRef, { selectedTheme: val }).catch(() => {});
        };
    });
    container.querySelectorAll('[data-spy-rounds]').forEach(btn => {
        btn.onclick = () => {
            const val = sanitizeSpyTotalRounds(btn.dataset.spyRounds);
            update(gameRef, { totalRounds: val, totalMatchRounds: val }).catch(() => {});
        };
    });
    container.querySelectorAll('[data-spy-passes]').forEach(btn => {
        btn.onclick = () => {
            const val = sanitizeSpyPassesPerRound(btn.dataset.spyPasses);
            update(gameRef, { passesPerRound: val, cluePassesPerRound: val }).catch(() => {});
        };
    });
}

function getActiveSpyPlayerUids(gameData) {
    const players = gameData?.players || {};
    const locked = gameData?.lockedPlayers || {};
    const turnOrder = normalizeSpyList(gameData?.turnOrder);
    const baseUids = turnOrder.length > 0
        ? turnOrder
        : Array.from(new Set([...Object.keys(locked), ...Object.keys(players)]));
    return baseUids.filter(uid => {
        const p = players[uid];
        const l = locked[uid];
        return Boolean((p || l) && !p?.leftLobby && !l?.leftLobby);
    });
}

function buildSpyScoreboardRows(gameData) {
    const players = gameData?.players || {};
    const locked = gameData?.lockedPlayers || {};
    const scores = gameData?.scores || {};
    const roundPts = gameData?.roundPointsAwarded || {};
    const uidSet = new Set([
        ...Object.keys(locked),
        ...Object.keys(players),
        ...Object.keys(scores)
    ]);
    return Array.from(uidSet)
        .map(uid => {
            const p = players[uid];
            const l = locked[uid];
            return {
                uid,
                name: getSpyPlayerName(players, uid, locked),
                score: Math.max(0, Math.round(Number(scores[uid] || 0))),
                roundDelta: Math.max(0, Math.round(Number(roundPts[uid] || 0))),
                leftLobby: Boolean(p?.leftLobby || l?.leftLobby)
            };
        })
        .sort((a, b) => {
            if (b.score !== a.score) return b.score - a.score;
            if (a.leftLobby !== b.leftLobby) return a.leftLobby ? 1 : -1;
            return a.name.localeCompare(b.name);
        });
}

function finalizeSpyRoundInTransaction(current, roundWinner, roundEndReason) {
    const players = current.players || {};
    const locked = current.lockedPlayers || {};
    const votes = current.votes || {};
    const turnOrder = normalizeSpyList(current.turnOrder);
    const participantUids = Array.from(new Set([
        ...turnOrder,
        ...Object.keys(locked),
        ...Object.keys(players)
    ]));
    const activeUids = getActiveSpyPlayerUids(current);
    const scoringUids = activeUids.length > 0 ? activeUids : participantUids;

    const nextScores = { ...(current.scores || {}) };
    participantUids.forEach(uid => {
        if (!Number.isFinite(Number(nextScores[uid]))) nextScores[uid] = 0;
    });

    const roundPoints = {};
    scoringUids.forEach(uid => {
        roundPoints[uid] = 0;
    });

    if (roundWinner === 'civilians') {
        scoringUids.forEach(uid => {
            if (uid === current.spyUid) return;
            const votedRight = votes[uid] === current.spyUid;
            const pts = 10 + (votedRight ? 5 : 0);
            roundPoints[uid] = pts;
            nextScores[uid] = Math.max(0, Math.round(Number(nextScores[uid] || 0))) + pts;
        });
    } else if (roundWinner === 'spy' && current.spyUid) {
        roundPoints[current.spyUid] = 15;
        nextScores[current.spyUid] = Math.max(0, Math.round(Number(nextScores[current.spyUid] || 0))) + 15;
    }

    const curRound = Number(current.currentRound) || 1;
    const totalMatchRounds = getSpyTotalRounds(current);
    const history = normalizeSpyList(current.roundHistory);
    history.push({
        round: curRound,
        category: current.secretCategory || '',
        word: current.secretWord || '',
        spyUid: current.spyUid || '',
        winner: roundWinner,
        endReason: roundEndReason,
        spyGuess: current.spyGuess || null,
        roundPoints
    });

    current.scores = nextScores;
    current.roundHistory = history;
    current.roundWinner = roundWinner;
    current.roundEndReason = roundEndReason;
    current.roundPointsAwarded = roundPoints;
    current.winner = roundWinner;
    current.endReason = roundEndReason;

    const remainingActiveUids = getActiveSpyPlayerUids(current);
    if (curRound < totalMatchRounds && remainingActiveUids.length >= 3) {
        current.status = 'round_recap';
        current.phaseExpiresAt = window.getServerTime() + 14000;
    } else {
        const topScore = Math.max(0, ...Object.values(nextScores).map(v => Number(v) || 0));
        const matchWinnerUids = Object.entries(nextScores)
            .filter(([, sc]) => (Number(sc) || 0) === topScore && topScore > 0)
            .map(([uid]) => uid);
        current.status = 'finished';
        current.finishedAt = window.getServerTime();
        current.matchWinnerUids = matchWinnerUids;
        if (curRound < totalMatchRounds && remainingActiveUids.length < 3) {
            current.endReason = `${roundEndReason} Match ended early — fewer than 3 active players remain.`;
        }
    }
    return current;
}

function startNextSpyRoundInTransaction(current) {
    if (!current || current.status !== 'round_recap') return;
    const activeUids = getActiveSpyPlayerUids(current);
    if (activeUids.length < 3) {
        const nextScores = { ...(current.scores || {}) };
        const topScore = Math.max(0, ...Object.values(nextScores).map(v => Number(v) || 0));
        const matchWinnerUids = Object.entries(nextScores)
            .filter(([, sc]) => (Number(sc) || 0) === topScore && topScore > 0)
            .map(([uid]) => uid);
        current.status = 'finished';
        current.finishedAt = window.getServerTime();
        current.matchWinnerUids = matchWinnerUids;
        current.endReason = 'Match ended early — fewer than 3 active players remain.';
        return current;
    }

    const usedWords = normalizeSpyList(current.usedWords);
    const selectedTheme = normalizeSpyThemeOption(current.selectedTheme);
    const picked = pickSpyWord(usedWords, selectedTheme);
    usedWords.push(picked.word);

    const nextRound = (Number(current.currentRound) || 1) + 1;
    const prevSpyUid = current.lastSpyUid || current.spyUid || null;
    const spyUid = pickNextSpyUid(activeUids, prevSpyUid);
    const turnOrder = shuffleSpyArray(activeUids);

    current.status = 'reveal';
    current.currentRound = nextRound;
    current.spyUid = spyUid;
    current.lastSpyUid = spyUid;
    current.secretCategory = picked.category;
    current.secretWord = picked.word;
    current.usedWords = usedWords;
    current.turnOrder = turnOrder;
    current.currentTurnIndex = 0;
    current.clues = null;
    current.votes = null;
    current.accusedUid = null;
    current.spyGuess = null;
    current.roundWinner = null;
    current.roundEndReason = null;
    current.roundPointsAwarded = null;
    current.phaseExpiresAt = window.getServerTime() + 6000;
    return current;
}

function updateSpyRoundBadge(gameData) {
    const badge = document.getElementById('spy-round-badge');
    if (!badge) return;
    if (!gameData) {
        badge.innerText = `Round 1/${SPY_DEFAULT_TOTAL_ROUNDS} · Pass 1/${SPY_DEFAULT_PASSES_PER_ROUND} · Spy`;
        return;
    }
    const totalRounds = getSpyTotalRounds(gameData);
    const curRound = Math.max(1, Math.min(totalRounds, Number(gameData.currentRound) || 1));
    const passesPerRound = getSpyPassesPerRound(gameData);
    const orderLen = Math.max(1, normalizeSpyList(gameData.turnOrder).length);
    const turnIdx = Number(gameData.currentTurnIndex) || 0;
    let currentPass = 1;
    if (gameData.status === 'clues') {
        currentPass = Math.min(passesPerRound, Math.floor(turnIdx / orderLen) + 1);
    } else if (['voting', 'spy_guess', 'round_recap', 'finished'].includes(gameData.status)) {
        currentPass = passesPerRound;
    }
    const themeLabel = gameData.secretCategory || normalizeSpyThemeOption(gameData.selectedTheme);
    badge.innerText = `Round ${curRound}/${totalRounds} · Pass ${currentPass}/${passesPerRound} · ${themeLabel}`;
}

window.startSpyGame = async function(chatId, gameId) {
    if (!chatId || !gameId) return;
    const gameRef = ref(db, `games/${chatId}/${gameId}`);
    const gameSnap = await get(gameRef);
    const gameData = gameSnap.val() || {};
    const players = gameData.players || {};
    const playerUids = Object.keys(players);

    if (playerUids.length < 3) {
        if (typeof showNotification === 'function') {
            showNotification("Need at least 3 players to start Spy!", "error");
        }
        return;
    }

    const hostUid = getSpyHostUid(gameData) || pickNextLobbyHostUid(players);
    const selectedTheme = normalizeSpyThemeOption(gameData.selectedTheme);
    const totalRounds = sanitizeSpyTotalRounds(gameData.totalRounds ?? gameData.totalMatchRounds);
    const passesPerRound = sanitizeSpyPassesPerRound(gameData.passesPerRound ?? gameData.cluePassesPerRound);
    const spyUid = pickNextSpyUid(playerUids, gameData.lastSpyUid || null);
    const picked = pickSpyWord([], selectedTheme);
    const turnOrder = shuffleSpyArray(playerUids);
    const lockedPlayers = buildLockedPlayersSnapshot(players);
    const initialScores = {};
    playerUids.forEach(uid => { initialScores[uid] = 0; });

    await update(gameRef, {
        status: 'reveal',
        type: 'spy',
        gameType: 'Spy',
        host: hostUid,
        hostId: hostUid,
        hostUid: hostUid,
        rosterLocked: true,
        lockedPlayers: lockedPlayers,
        selectedTheme: selectedTheme,
        totalRounds: totalRounds,
        totalMatchRounds: totalRounds,
        currentRound: 1,
        passesPerRound: passesPerRound,
        cluePassesPerRound: passesPerRound,
        usedWords: [picked.word],
        scores: initialScores,
        roundHistory: [],
        spyUid: spyUid,
        lastSpyUid: spyUid,
        secretCategory: picked.category,
        secretWord: picked.word,
        turnOrder: turnOrder,
        currentTurnIndex: 0,
        clues: null,
        votes: null,
        accusedUid: null,
        spyGuess: null,
        roundWinner: null,
        roundEndReason: null,
        roundPointsAwarded: null,
        matchWinnerUids: null,
        winner: null,
        endReason: null,
        phaseExpiresAt: window.getServerTime() + 6000
    });
};

window.toggleSpyRoleVisibility = function() {
    spyRoleHidden = !spyRoleHidden;
    if (activeSpyGameData) {
        renderSpyRoleCard(activeSpyGameData);
    }
};

function renderSpyRoleCard(gameData) {
    const roleCard = document.getElementById('spy-role-card');
    if (!roleCard) return;

    if (!gameData || gameData.status === 'finished' || gameData.status === 'round_recap' || !auth.currentUser) {
        roleCard.style.display = 'none';
        roleCard.innerHTML = '';
        return;
    }

    const myUid = auth.currentUser.uid;
    const isSpy = myUid === gameData.spyUid;
    const totalMatchRounds = getSpyTotalRounds(gameData);
    const curRound = Math.max(1, Math.min(totalMatchRounds, Number(gameData.currentRound) || 1));
    roleCard.style.display = 'flex';
    roleCard.className = 'spy-role-card';

    const toggleLabel = spyRoleHidden ? '👁️ Show' : '👁️ Hide';
    const primaryLine = isSpy ? 'YOU ARE THE SPY' : escapeHTML(gameData.secretWord || '');
    const themeLine = escapeHTML(gameData.secretCategory || '');
    const bodyHtml = spyRoleHidden
        ? `<div class="spy-role-hidden-msg">Role hidden — tap Show to view.</div>`
        : `
            <div class="spy-role-primary">${primaryLine}</div>
            <div class="spy-role-theme">Theme: <strong>${themeLine}</strong></div>
        `;

    roleCard.innerHTML = `
        <div class="spy-role-top">
            <span style="font-size: 11px; text-transform: uppercase; letter-spacing: 0.6px; opacity: 0.7; font-weight: 700;">Your Secret Card • Round ${curRound}/${totalMatchRounds}</span>
            <button type="button" id="spy-role-toggle-btn" class="spy-toggle-btn" onclick="toggleSpyRoleVisibility()">${toggleLabel}</button>
        </div>
        ${bodyHtml}
    `;

    if (window.twemoji) twemoji.parse(roleCard);
}

function renderSpyScoreboardMarkup(gameData, myUid, showRoundDelta = false) {
    const rows = buildSpyScoreboardRows(gameData);
    if (rows.length === 0) return '';
    return `
        <div class="spy-scoreboard">
            <div class="spy-scoreboard-title">Match Scoreboard</div>
            ${rows.map((row, idx) => {
                const rankBadge = idx === 0 ? '🥇' : (idx === 1 ? '🥈' : (idx === 2 ? '🥉' : `${idx + 1}.`));
                const isMe = row.uid === myUid;
                const deltaHtml = (showRoundDelta && row.roundDelta > 0)
                    ? `<span class="spy-score-delta">+${row.roundDelta}</span>`
                    : '';
                return `
                    <div class="spy-scoreboard-row ${isMe ? 'is-me' : ''} ${row.leftLobby ? 'is-left' : ''}">
                        <div class="spy-scoreboard-player">
                            <span class="spy-scoreboard-rank">${rankBadge}</span>
                            <span class="spy-scoreboard-name">${escapeHTML(row.name)}${isMe ? ' (You)' : ''}${row.leftLobby ? ' · Left' : ''}</span>
                        </div>
                        <div class="spy-scoreboard-pts">
                            ${deltaHtml}
                            <strong>${row.score} pts</strong>
                        </div>
                    </div>
                `;
            }).join('')}
        </div>
    `;
}

function renderSpyStage(gameData) {
    const stage = document.getElementById('spy-stage-content');
    if (!stage || !gameData || !auth.currentUser) return;

    const myUid = auth.currentUser.uid;
    const players = gameData.players || {};
    const lockedPlayers = gameData.lockedPlayers || {};
    const turnOrder = normalizeSpyList(gameData.turnOrder);
    const clues = normalizeSpyList(gameData.clues);
    const votes = gameData.votes || {};
    const totalMatchRounds = getSpyTotalRounds(gameData);
    const curRound = Math.max(1, Math.min(totalMatchRounds, Number(gameData.currentRound) || 1));
    const cluePasses = getSpyPassesPerRound(gameData);
    const turnIdx = gameData.currentTurnIndex || 0;
    const status = gameData.status;

    if (status === 'reveal') {
        const secsLeft = Math.max(0, Math.ceil(((gameData.phaseExpiresAt || 0) - window.getServerTime()) / 1000));
        stage.innerHTML = `
            <div style="background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.12); border-radius: 16px; padding: 22px 16px; text-align: center; display: flex; flex-direction: column; gap: 10px;">
                <div style="font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.7px; color: #ffd700;">Round ${curRound} / ${totalMatchRounds}</div>
                <div style="font-size: 36px;">🎭</div>
                <h4 style="margin: 0; font-size: 18px;">Memorize your card!</h4>
                <p style="margin: 0; font-size: 13px; opacity: 0.8;">Clue turns start in <strong>${secsLeft}s</strong>.</p>
            </div>
        `;
    } else if (status === 'clues') {
        const orderLen = Math.max(1, turnOrder.length);
        const currentPass = Math.min(cluePasses, Math.floor(turnIdx / orderLen) + 1);
        const activeUid = turnOrder[turnIdx % orderLen];
        const activeName = getSpyPlayerName(players, activeUid, lockedPlayers);
        const isMyTurn = myUid === activeUid;

        const clueRows = clues.length > 0
            ? clues.map(c => {
                const cName = escapeHTML(String(c.name || getSpyPlayerName(players, c.uid, lockedPlayers)).substring(0, 15));
                const cText = escapeHTML(String(c.text || ''));
                const pBadge = c.pass ? `P${c.pass}` : (c.round ? `P${c.round}` : '');
                return `
                    <div class="spy-clue-item">
                        <div style="min-width: 0; flex: 1;">
                            <strong style="color: var(--accent);">${cName}:</strong>
                            <span style="word-break: break-word;"> ${cText}</span>
                        </div>
                        <small style="opacity: 0.55; flex-shrink: 0;">${escapeHTML(pBadge)}</small>
                    </div>
                `;
            }).join('')
            : '<div style="text-align: center; opacity: 0.6; font-size: 13px; padding: 14px 0;">No clues submitted yet.</div>';

        stage.innerHTML = `
            <div style="display: flex; flex-direction: column; gap: 12px;">
                <div class="spy-stage-meta-row">
                    <span style="font-weight: 700; opacity: 0.85;">Round ${curRound}/${totalMatchRounds} • Pass ${currentPass}/${cluePasses}</span>
                    <span style="font-weight: 700; color: ${isMyTurn ? '#4ade80' : '#ffd700'};">
                        ${isMyTurn ? 'YOUR TURN!' : `Waiting for ${escapeHTML(activeName)}...`}
                    </span>
                </div>
                <div id="spy-clue-board" class="spy-clue-board">${clueRows}</div>
                <div class="spy-clue-input-row">
                    <input type="text" id="spy-clue-input" maxlength="30" placeholder="${isMyTurn ? 'Enter a subtle 1-2 word clue...' : `Waiting for ${escapeHTML(activeName)}...`}" ${isMyTurn ? '' : 'disabled'} autocomplete="off">
                    <button type="button" id="spy-clue-submit" class="glass-btn-primary" onclick="submitSpyClue()" ${isMyTurn ? '' : 'disabled'} style="width: auto; padding: 10px 16px; min-height: 40px; flex-shrink: 0;">Send</button>
                </div>
            </div>
        `;

        const board = document.getElementById('spy-clue-board');
        if (board) board.scrollTop = board.scrollHeight;

        const clueInput = document.getElementById('spy-clue-input');
        if (clueInput && isMyTurn) {
            clueInput.onkeydown = (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    window.submitSpyClue();
                }
            };
            if (!spyUiMinimized) {
                clueInput.focus();
            }
        }
    } else if (status === 'voting') {
        const myVote = votes[myUid] || null;
        const activePlayers = getActiveSpyPlayerUids(gameData);
        const voterCount = activePlayers.filter(uid => Boolean(votes[uid])).length;
        const totalVoters = activePlayers.length || turnOrder.length;

        const cardsHtml = (activePlayers.length ? activePlayers : turnOrder).map(uid => {
            const pName = escapeHTML(getSpyPlayerName(players, uid, lockedPlayers));
            const isSelf = uid === myUid;
            const isSelected = myVote === uid;
            const disabledAttr = (isSelf || Boolean(myVote)) ? 'disabled' : '';
            const voteTally = Object.values(votes).filter(v => v === uid).length;
            return `
                <button type="button" class="spy-vote-card ${isSelected ? 'selected' : ''}" data-target-uid="${escapeHTML(uid)}" ${disabledAttr}>
                    <span style="font-size: 22px;">${isSelected ? '🎯' : '👤'}</span>
                    <span class="spy-vote-name">${pName}${isSelf ? ' (You)' : ''}</span>
                    <small style="opacity: 0.7;">${voteTally} vote${voteTally === 1 ? '' : 's'}</small>
                </button>
            `;
        }).join('');

        stage.innerHTML = `
            <div style="display: flex; flex-direction: column; gap: 12px;">
                <div class="spy-stage-meta-row">
                    <strong>Round ${curRound}/${totalMatchRounds} • Who is the Spy?</strong>
                    <span style="opacity: 0.8;">${voterCount}/${totalVoters} voted</span>
                </div>
                ${myVote ? `<div style="padding: 8px 12px; border-radius: 10px; background: rgba(245, 158, 11, 0.16); border: 1px solid rgba(245, 158, 11, 0.4); font-size: 13px; text-align: center;">Vote locked in for <strong>${escapeHTML(getSpyPlayerName(players, myVote, lockedPlayers))}</strong></div>` : ''}
                <div class="spy-vote-grid">${cardsHtml}</div>
            </div>
        `;

        stage.querySelectorAll('.spy-vote-card[data-target-uid]').forEach(btn => {
            btn.onclick = () => {
                const targetUid = btn.dataset.targetUid;
                if (targetUid) window.submitSpyVote(targetUid);
            };
        });
    } else if (status === 'spy_guess') {
        const isSpy = myUid === gameData.spyUid;
        const spyName = escapeHTML(getSpyPlayerName(players, gameData.spyUid, lockedPlayers));
        stage.innerHTML = `
            <div style="background: rgba(239, 68, 68, 0.12); border: 1px solid rgba(239, 68, 68, 0.35); border-radius: 16px; padding: 18px; display: flex; flex-direction: column; gap: 12px; text-align: center;">
                <div style="font-size: 15px; font-weight: 700; color: #fca5a5;">🚨 ${spyName} was caught! Last chance to guess the secret word...</div>
                ${isSpy ? `
                    <div class="spy-clue-input-row">
                        <input type="text" id="spy-final-guess-input" maxlength="40" placeholder="Enter secret word..." autocomplete="off">
                        <button type="button" id="spy-final-guess-btn" class="glass-btn-primary" onclick="submitSpyFinalGuess()" style="width: auto; padding: 10px 16px; min-height: 40px; flex-shrink: 0;">Guess Word</button>
                    </div>
                ` : `
                    <div style="font-size: 13px; opacity: 0.8;">Waiting for ${spyName} to take their final guess...</div>
                `}
            </div>
        `;

        const guessInput = document.getElementById('spy-final-guess-input');
        if (guessInput && isSpy) {
            guessInput.onkeydown = (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    window.submitSpyFinalGuess();
                }
            };
            if (!spyUiMinimized) {
                guessInput.focus();
            }
        }
    } else if (status === 'round_recap') {
        const civiliansWon = (gameData.roundWinner || gameData.winner) === 'civilians';
        const spyName = escapeHTML(getSpyPlayerName(players, gameData.spyUid, lockedPlayers));
        const hostUid = getSpyHostUid(gameData);
        const isHost = myUid === hostUid;
        const selectedNextTheme = normalizeSpyThemeOption(gameData.selectedTheme);
        const secsLeft = Math.max(0, Math.ceil(((gameData.phaseExpiresAt || 0) - window.getServerTime()) / 1000));
        const voteRows = Object.entries(votes).length > 0
            ? Object.entries(votes).map(([vUid, targetUid]) => `
                <div style="font-size: 12px; opacity: 0.85;">
                    <strong>${escapeHTML(getSpyPlayerName(players, vUid, lockedPlayers))}</strong> voted for <strong>${escapeHTML(getSpyPlayerName(players, targetUid, lockedPlayers))}</strong>
                </div>
            `).join('')
            : '<div style="font-size: 12px; opacity: 0.6;">No votes cast.</div>';

        const nextThemePickerHtml = isHost
            ? `
                <div class="spy-recap-theme-box">
                    <div class="spy-setting-label-row">
                        <span class="spy-setting-label">Next Round Theme</span>
                        <span class="spy-setting-val">${escapeHTML(selectedNextTheme)}</span>
                    </div>
                    <div class="spy-pill-group">
                        ${SPY_THEME_OPTIONS.map(opt => `<button type="button" class="spy-pill-btn ${opt === selectedNextTheme ? 'active' : ''}" data-recap-theme="${escapeHTML(opt)}">${escapeHTML(opt)}</button>`).join('')}
                    </div>
                </div>
            `
            : `
                <div class="spy-recap-theme-box">
                    <div class="spy-setting-label-row">
                        <span class="spy-setting-label">Next Round Theme</span>
                        <span class="spy-setting-val">${escapeHTML(selectedNextTheme)}</span>
                    </div>
                </div>
            `;

        stage.innerHTML = `
            <div style="display: flex; flex-direction: column; gap: 12px; text-align: center;">
                <div style="padding: 14px; border-radius: 16px; background: ${civiliansWon ? 'rgba(34, 197, 94, 0.14)' : 'rgba(239, 68, 68, 0.14)'}; border: 1px solid ${civiliansWon ? 'rgba(34, 197, 94, 0.4)' : 'rgba(239, 68, 68, 0.4)'};">
                    <div style="font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.6px; opacity: 0.85; margin-bottom: 4px;">Round ${curRound} / ${totalMatchRounds} Complete</div>
                    <h3 style="margin: 0 0 4px 0; font-size: 20px; color: ${civiliansWon ? '#4ade80' : '#f87171'};">
                        ${civiliansWon ? '🛡️ CIVILIANS WIN ROUND!' : '🕵️ SPY WINS ROUND!'}
                    </h3>
                    <div style="font-size: 13px; opacity: 0.9;">${escapeHTML(gameData.roundEndReason || gameData.endReason || 'Round Over')}</div>
                </div>

                <div style="background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.12); border-radius: 12px; padding: 11px 12px; display: flex; flex-direction: column; gap: 4px; font-size: 13px;">
                    <div>The Spy was: <strong style="color: #f87171;">${spyName}</strong></div>
                    <div>Theme: <strong>${escapeHTML(gameData.secretCategory || '')}</strong> • Word: <strong style="color: #ffd700;">${escapeHTML(gameData.secretWord || '')}</strong></div>
                    ${gameData.spyGuess ? `<div>Spy's Final Guess: <strong>${escapeHTML(gameData.spyGuess)}</strong></div>` : ''}
                </div>

                ${nextThemePickerHtml}

                ${renderSpyScoreboardMarkup(gameData, myUid, true)}

                <div style="text-align: left; background: rgba(0,0,0,0.25); border-radius: 12px; padding: 10px 12px; display: flex; flex-direction: column; gap: 4px;">
                    <strong style="font-size: 11px; opacity: 0.7; text-transform: uppercase;">Round ${curRound} Votes</strong>
                    ${voteRows}
                </div>

                <div style="display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; padding-top: 2px;">
                    <span id="spy-recap-countdown" style="font-size: 13px; opacity: 0.85;">Next round in <strong>${secsLeft}s</strong>...</span>
                    ${isHost ? `<button type="button" id="spy-next-round-btn" class="glass-btn-primary" onclick="advanceSpyToNextRound()" style="width: auto; padding: 8px 16px; min-height: 36px;">Start Round ${curRound + 1}</button>` : ''}
                </div>
            </div>
        `;

        if (isHost) {
            stage.querySelectorAll('[data-recap-theme]').forEach(btn => {
                btn.onclick = () => {
                    const nextTheme = normalizeSpyThemeOption(btn.dataset.recapTheme);
                    if (typeof window.setSpyNextRoundTheme === 'function') {
                        window.setSpyNextRoundTheme(nextTheme);
                    }
                };
            });
        }
    } else if (status === 'finished') {
        const isMultiRound = Boolean(gameData.scores && getSpyTotalRounds(gameData) > 1);
        const scoreboardRows = buildSpyScoreboardRows(gameData);
        const topScore = scoreboardRows.length > 0 ? scoreboardRows[0].score : 0;
        const winners = scoreboardRows.filter(r => r.score === topScore && topScore > 0);
        const civiliansWon = gameData.winner === 'civilians';
        const spyName = escapeHTML(getSpyPlayerName(players, gameData.spyUid, lockedPlayers));
        const roundHistory = normalizeSpyList(gameData.roundHistory);

        let headlineTitle = civiliansWon ? '🏆 CIVILIANS WIN!' : '🕵️ SPY WINS!';
        let headlineSub = gameData.endReason || 'Game Over';
        let headlineAccent = civiliansWon ? '#4ade80' : '#f87171';
        let headlineBg = civiliansWon ? 'rgba(34, 197, 94, 0.14)' : 'rgba(239, 68, 68, 0.14)';
        let headlineBorder = civiliansWon ? 'rgba(34, 197, 94, 0.4)' : 'rgba(239, 68, 68, 0.4)';

        if (isMultiRound) {
            if (winners.length === 1) {
                headlineTitle = `🏆 ${escapeHTML(winners[0].name)} Wins!`;
                headlineSub = `Match Champion with ${topScore} pts across ${roundHistory.length || curRound} rounds`;
                headlineAccent = '#ffd700';
                headlineBg = 'rgba(255, 215, 0, 0.13)';
                headlineBorder = 'rgba(255, 215, 0, 0.42)';
            } else if (winners.length > 1) {
                headlineTitle = `🏆 Co-Champions!`;
                headlineSub = `${winners.map(w => escapeHTML(w.name)).join(' & ')} tied at ${topScore} pts!`;
                headlineAccent = '#ffd700';
                headlineBg = 'rgba(255, 215, 0, 0.13)';
                headlineBorder = 'rgba(255, 215, 0, 0.42)';
            } else {
                headlineTitle = '🕵️ Match Complete';
                headlineSub = gameData.endReason || 'All rounds complete!';
            }
        }

        const voteRows = Object.entries(votes).length > 0
            ? Object.entries(votes).map(([vUid, targetUid]) => `
                <div style="font-size: 12px; opacity: 0.85;">
                    <strong>${escapeHTML(getSpyPlayerName(players, vUid, lockedPlayers))}</strong> voted for <strong>${escapeHTML(getSpyPlayerName(players, targetUid, lockedPlayers))}</strong>
                </div>
            `).join('')
            : '<div style="font-size: 12px; opacity: 0.6;">No votes cast.</div>';

        const clueRows = clues.length > 0
            ? clues.map(c => `
                <div style="font-size: 12px; opacity: 0.85;">
                    <strong>${escapeHTML(String(c.name || getSpyPlayerName(players, c.uid, lockedPlayers)).substring(0, 15))}:</strong> ${escapeHTML(String(c.text || ''))}
                </div>
            `).join('')
            : '<div style="font-size: 12px; opacity: 0.6;">No clues recorded.</div>';

        const roundSummaryHtml = roundHistory.length > 0
            ? `
                <div class="spy-round-history">
                    <strong style="font-size: 11px; opacity: 0.7; text-transform: uppercase;">Round-by-Round Recap</strong>
                    ${roundHistory.map(rh => {
                        const rSpyName = escapeHTML(getSpyPlayerName(players, rh.spyUid, lockedPlayers));
                        const rWinnerLabel = rh.winner === 'civilians' ? '🛡️ Civilians' : '🕵️ Spy';
                        return `
                            <div class="spy-round-history-row">
                                <span><strong>R${rh.round}:</strong> ${escapeHTML(rh.word || '—')}</span>
                                <span style="opacity: 0.8;">Spy: ${rSpyName} • ${rWinnerLabel}</span>
                            </div>
                        `;
                    }).join('')}
                </div>
            `
            : '';

        stage.innerHTML = `
            <div style="display: flex; flex-direction: column; gap: 12px; text-align: center;">
                <div style="padding: 16px; border-radius: 16px; background: ${headlineBg}; border: 1px solid ${headlineBorder};">
                    <h3 style="margin: 0 0 6px 0; font-size: 21px; color: ${headlineAccent};">${headlineTitle}</h3>
                    <div style="font-size: 13px; opacity: 0.9;">${escapeHTML(headlineSub)}</div>
                </div>

                ${isMultiRound ? renderSpyScoreboardMarkup(gameData, myUid, true) : ''}

                <div style="background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.12); border-radius: 12px; padding: 12px; display: flex; flex-direction: column; gap: 4px; font-size: 13px;">
                    <div>${isMultiRound ? `Round ${curRound} Spy` : 'The Spy'} was: <strong style="color: #f87171;">${spyName}</strong></div>
                    <div>Theme: <strong>${escapeHTML(gameData.secretCategory || '')}</strong> • Secret Word: <strong style="color: #ffd700;">${escapeHTML(gameData.secretWord || '')}</strong></div>
                    ${gameData.spyGuess ? `<div>Spy's Final Guess: <strong>${escapeHTML(gameData.spyGuess)}</strong></div>` : ''}
                    ${isMultiRound ? `<div style="font-size: 12px; opacity: 0.8;">${escapeHTML(gameData.endReason || '')}</div>` : ''}
                </div>

                ${roundSummaryHtml}

                <div style="text-align: left; background: rgba(0,0,0,0.25); border-radius: 12px; padding: 10px 12px; display: flex; flex-direction: column; gap: 4px;">
                    <strong style="font-size: 12px; opacity: 0.7; text-transform: uppercase;">${isMultiRound ? `Round ${curRound} Votes` : 'Vote Breakdown'}</strong>
                    ${voteRows}
                </div>

                <div style="text-align: left; background: rgba(0,0,0,0.25); border-radius: 12px; padding: 10px 12px; max-height: 120px; overflow-y: auto; display: flex; flex-direction: column; gap: 4px;">
                    <strong style="font-size: 12px; opacity: 0.7; text-transform: uppercase;">${isMultiRound ? `Round ${curRound} Clues` : 'Clue History'}</strong>
                    ${clueRows}
                </div>

                <div class="orion-spy-end-actions" style="display: flex; gap: 8px; flex-wrap: wrap; margin-top: 4px;">
                    <button type="button" id="spy-share-score-btn" class="glass-btn-primary" style="flex: 1; min-width: 140px;">Share Result</button>
                    <button type="button" id="spy-open-lb-btn" class="glass-btn-secondary" style="flex: 1; min-width: 130px;">🏆 Leaderboard</button>
                    <button type="button" class="glass-btn-secondary" onclick="closeSpyGame()" style="flex: 1; min-width: 100px;">Close</button>
                </div>
            </div>
        `;
        if (typeof window.recordOrionGameLeaderboardResult === 'function') {
            window.recordOrionGameLeaderboardResult(activeSpyGameId, activeSpyChatId, 'spy', gameData, null);
        }
        const spyShareBtn = document.getElementById('spy-share-score-btn');
        if (spyShareBtn) {
            spyShareBtn.onclick = async () => {
                let text = '';
                if (isMultiRound) {
                    const myScore = Math.max(0, Math.round(Number(gameData.scores?.[myUid] || 0)));
                    const didWin = winners.some(w => w.uid === myUid);
                    const winnerNames = winners.map(w => w.name).join(' & ') || '—';
                    text = didWin
                        ? `🏆 **Spy Match Win!** Scored ${myScore} pts across ${roundHistory.length || curRound} rounds!`
                        : `🕵️ Finished a ${roundHistory.length || curRound}-round **Spy** match (${myScore} pts · Winner: ${winnerNames})!`;
                } else {
                    const isSpy = myUid === gameData.spyUid;
                    const won = (civiliansWon && !isSpy) || (!civiliansWon && isSpy);
                    const roleLabel = isSpy ? 'the Spy' : 'a Civilian';
                    text = won
                        ? `🏆 **Spy Match Win!** Won as ${roleLabel} (Secret word: ${gameData.secretWord || '—'})`
                        : `🕵️ Finished a **Spy** match (${civiliansWon ? 'Civilians won' : 'Spy escaped'})!`;
                }
                await sendMessage(null, { overrideText: text });
                showNotification('Shared result to chat!', 'success');
            };
        }
        const spyLbBtn = document.getElementById('spy-open-lb-btn');
        if (spyLbBtn) {
            spyLbBtn.onclick = () => {
                window.closeSpyGame?.();
                window.openOrionLeaderboardModal?.('spy');
            };
        }
    }

    if (window.twemoji) twemoji.parse(stage);
}

async function resolveSpyVotes(chatId, gameId) {
    if (!chatId || !gameId) return;
    const gameRef = ref(db, `games/${chatId}/${gameId}`);
    await runTransaction(gameRef, (current) => {
        if (!current || current.status !== 'voting') return;
        const votes = current.votes || {};
        const counts = {};
        Object.values(votes).forEach(targetUid => {
            if (targetUid) counts[targetUid] = (counts[targetUid] || 0) + 1;
        });

        let maxVotes = 0;
        let topUids = [];
        Object.entries(counts).forEach(([uid, count]) => {
            if (count > maxVotes) {
                maxVotes = count;
                topUids = [uid];
            } else if (count === maxVotes) {
                topUids.push(uid);
            }
        });

        if (maxVotes === 0 || topUids.length !== 1) {
            return finalizeSpyRoundInTransaction(current, 'spy', 'Vote ended in a tie — the Spy escaped!');
        }

        const accusedUid = topUids[0];
        current.accusedUid = accusedUid;
        if (accusedUid === current.spyUid) {
            current.status = 'spy_guess';
            current.phaseExpiresAt = window.getServerTime() + 15000;
            return current;
        }
        return finalizeSpyRoundInTransaction(current, 'spy', 'Civilians voted out an innocent player!');
    });
}

window.setSpyNextRoundTheme = async function(rawTheme) {
    if (!activeSpyChatId || !activeSpyGameId || !activeSpyGameData) return;
    if (activeSpyGameData.status !== 'round_recap') return;
    const myUid = auth.currentUser?.uid;
    const hostUid = getSpyHostUid(activeSpyGameData);
    if (!myUid || myUid !== hostUid) return;

    const nextTheme = normalizeSpyThemeOption(rawTheme);
    const now = window.getServerTime();
    const minExpiry = now + 8000;
    const updates = { selectedTheme: nextTheme };
    if ((activeSpyGameData.phaseExpiresAt || 0) < minExpiry) {
        updates.phaseExpiresAt = minExpiry;
    }
    try {
        await update(ref(db, `games/${activeSpyChatId}/${activeSpyGameId}`), updates);
    } catch (err) {
        console.warn('[Spy] setSpyNextRoundTheme error:', err);
    }
};

window.advanceSpyToNextRound = async function() {
    if (!activeSpyChatId || !activeSpyGameId || !activeSpyGameData || isSubmittingSpyAction) return;
    if (activeSpyGameData.status !== 'round_recap') return;
    const myUid = auth.currentUser?.uid;
    const hostUid = getSpyHostUid(activeSpyGameData);
    if (!myUid || myUid !== hostUid) return;

    isSubmittingSpyAction = true;
    const btn = document.getElementById('spy-next-round-btn');
    if (btn) btn.disabled = true;
    try {
        await runTransaction(ref(db, `games/${activeSpyChatId}/${activeSpyGameId}`), (current) => {
            return startNextSpyRoundInTransaction(current);
        });
    } catch (err) {
        console.warn('[Spy] advanceSpyToNextRound error:', err);
        if (btn) btn.disabled = false;
    } finally {
        isSubmittingSpyAction = false;
    }
};

async function handleSpyPhaseTimeout(chatId, gameId, gameData) {
    if (!chatId || !gameId || !gameData) return;
    const status = gameData.status;
    if (status === 'finished') return;

    const curRound = Number(gameData.currentRound) || 1;
    const turnIdx = gameData.currentTurnIndex || 0;
    const lockKey = `${curRound}_${status}_${turnIdx}`;
    if (spyTimeoutInFlightKey === lockKey) return;
    spyTimeoutInFlightKey = lockKey;

    try {
        const gameRef = ref(db, `games/${chatId}/${gameId}`);
        if (status === 'reveal') {
            await runTransaction(gameRef, (current) => {
                if (!current || current.status !== 'reveal') return;
                current.status = 'clues';
                current.currentTurnIndex = 0;
                current.phaseExpiresAt = window.getServerTime() + 25000;
                return current;
            });
        } else if (status === 'clues') {
            await runTransaction(gameRef, (current) => {
                if (!current || current.status !== 'clues') return;
                if ((current.currentTurnIndex || 0) !== turnIdx) return;

                const order = normalizeSpyList(current.turnOrder);
                const orderLen = Math.max(1, order.length);
                const activeUid = order[turnIdx % orderLen];
                const clues = normalizeSpyList(current.clues);
                clues.push({
                    uid: activeUid,
                    name: getSpyPlayerName(current.players, activeUid, current.lockedPlayers),
                    round: Number(current.currentRound) || 1,
                    pass: Math.floor(turnIdx / orderLen) + 1,
                    text: '(Skipped)'
                });
                current.clues = clues;

                const cluePasses = getSpyPassesPerRound(current);
                const nextTurn = turnIdx + 1;
                current.currentTurnIndex = nextTurn;
                if (nextTurn >= orderLen * cluePasses) {
                    current.status = 'voting';
                    current.phaseExpiresAt = window.getServerTime() + 30000;
                } else {
                    current.phaseExpiresAt = window.getServerTime() + 25000;
                }
                return current;
            });
        } else if (status === 'voting') {
            await resolveSpyVotes(chatId, gameId);
        } else if (status === 'spy_guess') {
            await runTransaction(gameRef, (current) => {
                if (!current || current.status !== 'spy_guess') return;
                return finalizeSpyRoundInTransaction(current, 'civilians', 'The Spy ran out of time to guess the word!');
            });
        } else if (status === 'round_recap') {
            await runTransaction(gameRef, (current) => {
                return startNextSpyRoundInTransaction(current);
            });
        }
    } catch (err) {
        console.warn('[Spy] Phase timeout error:', err);
        spyTimeoutInFlightKey = null;
    }
}

function updateSpyTimerDisplay() {
    const timerEl = document.getElementById('spy-phase-timer');
    const g = activeSpyGameData;
    if (!timerEl || !g) return;

    updateSpyRoundBadge(g);

    const labels = {
        reveal: 'Reveal',
        clues: 'Clues',
        voting: 'Voting',
        spy_guess: 'Spy Guess',
        round_recap: 'Recap',
        finished: 'Finished'
    };
    const label = labels[g.status] || 'Spy';

    if (g.status === 'finished') {
        timerEl.innerText = 'Finished';
        return;
    }

    const now = window.getServerTime();
    const secsLeft = Math.max(0, Math.ceil(((g.phaseExpiresAt || now) - now) / 1000));
    timerEl.innerText = `${label} • ${secsLeft}s`;

    const recapEl = document.getElementById('spy-recap-countdown');
    if (recapEl && g.status === 'round_recap') {
        recapEl.innerHTML = `Next round in <strong>${secsLeft}s</strong>...`;
    }

    const overdueMs = now - (g.phaseExpiresAt || now);
    const myUid = auth.currentUser?.uid;
    const hostUid = getSpyHostUid(g);
    const isHost = myUid && myUid === hostUid;

    let activeTurnLeftLobby = false;
    if (g.status === 'clues' && isHost) {
        const order = normalizeSpyList(g.turnOrder);
        const orderLen = Math.max(1, order.length);
        const activeUid = order[(g.currentTurnIndex || 0) % orderLen];
        if (activeUid && (g.players?.[activeUid]?.leftLobby || g.lockedPlayers?.[activeUid]?.leftLobby)) {
            activeTurnLeftLobby = true;
        }
    }

    if (myUid && (activeTurnLeftLobby || (isHost && overdueMs >= 0) || (!isHost && overdueMs >= 3000))) {
        handleSpyPhaseTimeout(activeSpyChatId, activeSpyGameId, g);
    }
}

function getSpySessionStatusPayload(gameData, chatId, gameId) {
    const totalMatchRounds = getSpyTotalRounds(gameData);
    const curRound = Math.max(1, Math.min(totalMatchRounds, Number(gameData?.currentRound) || 1));
    const myUid = auth.currentUser?.uid || '';
    const turnOrder = normalizeSpyList(gameData?.turnOrder);
    const orderLen = Math.max(1, turnOrder.length);
    const turnIdx = gameData?.currentTurnIndex || 0;
    const activeUid = turnOrder[turnIdx % orderLen];
    const votes = gameData?.votes || {};

    let isMyTurn = false;
    let statusText = `Round ${curRound}/${totalMatchRounds} · Tap to Return`;

    if (gameData?.status === 'finished') {
        statusText = 'Match Complete';
    } else if (gameData?.status === 'clues' && activeUid === myUid) {
        isMyTurn = true;
        statusText = `Your Turn! (R${curRound}/${totalMatchRounds})`;
    } else if (gameData?.status === 'voting' && !votes[myUid]) {
        isMyTurn = true;
        statusText = `Vote Now! (R${curRound}/${totalMatchRounds})`;
    } else if (gameData?.status === 'spy_guess' && gameData?.spyUid === myUid) {
        isMyTurn = true;
        statusText = 'Final Guess — Your Turn!';
    }

    return {
        type: 'spy',
        chatId,
        gameId,
        title: 'Spy',
        icon: '🕵️',
        statusText,
        isYourTurn: isMyTurn,
        minimized: spyUiMinimized,
        onMinimize: () => {
            spyUiMinimized = true;
            const ui = document.getElementById('spy-game-ui');
            if (ui) ui.style.display = 'none';
        },
        onRestore: () => {
            spyUiMinimized = false;
            const ui = document.getElementById('spy-game-ui');
            if (ui) ui.style.display = 'flex';
        },
        onLeave: () => window.requestCloseSpyGame?.()
    };
}

window.openSpyGame = function(gameId = orionState.activeGameId, chatId = orionState.activeGameChatId || orionState.currentChatId, opts = {}) {
    if (!chatId || !gameId || !auth.currentUser) return;

    if (activeSpyGameId === gameId && activeSpyChatId === chatId && window.spyGameUnsubscribe) {
        spyUiMinimized = false;
        const ui = document.getElementById('spy-game-ui');
        if (ui) ui.style.display = 'flex';
        if (activeSpyGameData) {
            window.Orion?.setActiveGameSession?.(getSpySessionStatusPayload(activeSpyGameData, chatId, gameId));
        }
        return;
    }

    if (window.spyGameInterval) {
        clearInterval(window.spyGameInterval);
        window.spyGameInterval = null;
    }
    if (window.spyGameUnsubscribe) {
        window.spyGameUnsubscribe();
        window.spyGameUnsubscribe = null;
    }

    orionState.activeGameId = gameId;
    orionState.activeGameChatId = chatId;
    orionState.gameStartedLocally = true;
    activeSpyGameId = gameId;
    activeSpyChatId = chatId;
    activeSpyGameData = null;
    spyRoleHidden = false;
    spyTimeoutInFlightKey = null;
    lastRenderedSpyStateKey = null;
    lastRenderedSpyRound = null;
    spyInviteExpiredMarked = false;
    spyUiMinimized = Boolean(opts?.startMinimized);

    const minSpyBtn = document.getElementById('minimize-spy-btn');
    if (minSpyBtn) {
        minSpyBtn.onclick = () => window.Orion?.minimizeActiveGame?.();
    }

    const ui = document.getElementById('spy-game-ui');
    if (ui) {
        ui.style.display = spyUiMinimized ? 'none' : 'flex';
        if (!spyUiMinimized) window.Orion?.pushMobileNavState?.('spy-game');
    }

    window.Orion?.setActiveGameSession?.({
        type: 'spy',
        chatId,
        gameId,
        title: 'Spy',
        icon: '🕵️',
        statusText: 'Starting...',
        isYourTurn: false,
        minimized: spyUiMinimized,
        onMinimize: () => {
            spyUiMinimized = true;
            if (ui) ui.style.display = 'none';
        },
        onRestore: () => {
            spyUiMinimized = false;
            if (ui) ui.style.display = 'flex';
        },
        onLeave: () => window.requestCloseSpyGame?.()
    });

    const gameRef = ref(db, `games/${chatId}/${gameId}`);
    window.spyGameUnsubscribe = onValue(gameRef, async (snap) => {
        const gameData = snap.val();
        if (!gameData) {
            window.closeSpyGame();
            return;
        }

        const curRound = Number(gameData.currentRound) || 1;
        if (lastRenderedSpyRound !== null && curRound !== lastRenderedSpyRound) {
            spyRoleHidden = false;
        }
        lastRenderedSpyRound = curRound;

        activeSpyGameData = gameData;
        const activeUids = getActiveSpyPlayerUids(gameData);
        const currentHostUid = getSpyHostUid(gameData);
        if (gameData.status !== 'finished' && activeUids.length > 0 && (!currentHostUid || !activeUids.includes(currentHostUid))) {
            const myUid = auth.currentUser?.uid;
            if (myUid && activeUids[0] === myUid) {
                update(gameRef, { host: myUid, hostId: myUid, hostUid: myUid }).catch(() => {});
            }
        }
        updateSpyRoundBadge(gameData);
        renderSpyRoleCard(gameData);

        if (gameData.status === 'finished') {
            if (window.spyGameInterval) {
                clearInterval(window.spyGameInterval);
                window.spyGameInterval = null;
            }
            if (!spyInviteExpiredMarked && gameData.inviteMsgId) {
                spyInviteExpiredMarked = true;
                update(ref(db, `messages/${chatId}/${gameData.inviteMsgId}`), { expired: true }).catch(() => {});
            }
            schedulePodiumCleanup(gameId, chatId);
        }

        window.Orion?.setActiveGameSession?.(getSpySessionStatusPayload(gameData, chatId, gameId));

        const clues = normalizeSpyList(gameData.clues);
        const votes = gameData.votes || {};
        const roundHistory = normalizeSpyList(gameData.roundHistory);
        const myVote = auth.currentUser ? (votes[auth.currentUser.uid] || '') : '';
        const stateKey = `${curRound}|${gameData.status}|${gameData.currentTurnIndex || 0}|${clues.length}|${Object.keys(votes).length}|${myVote}|${gameData.accusedUid || ''}|${gameData.winner || ''}|${gameData.spyGuess || ''}|${roundHistory.length}|${gameData.secretWord || ''}|${gameData.selectedTheme || ''}|${currentHostUid || ''}`;

        if (stateKey !== lastRenderedSpyStateKey) {
            lastRenderedSpyStateKey = stateKey;
            spyTimeoutInFlightKey = null;
            renderSpyStage(gameData);
        }

        updateSpyTimerDisplay();
    });

    window.spyGameInterval = setInterval(updateSpyTimerDisplay, 500);
};

window.requestCloseSpyGame = function() {
    const snapshot = activeSpyGameData;
    const isActive = Boolean(snapshot && snapshot.status !== 'finished');
    window.confirmCloseActiveGame(isActive, async () => {
        const chatId = activeSpyChatId;
        const gameId = activeSpyGameId;
        const myUid = auth.currentUser?.uid;
        const remainingActive = snapshot ? getActiveSpyPlayerUids(snapshot).filter(u => u !== myUid) : [];
        const wasHost = Boolean(myUid && snapshot && getSpyHostUid(snapshot) === myUid);
        window.closeSpyGame(true);
        if (isActive && chatId && gameId && myUid) {
            try {
                const pRef = ref(db, `games/${chatId}/${gameId}/players/${myUid}`);
                await onDisconnect(pRef).cancel().catch(() => {});
                const leaveUpdates = {};
                leaveUpdates[`games/${chatId}/${gameId}/players/${myUid}/leftLobby`] = true;
                leaveUpdates[`games/${chatId}/${gameId}/players/${myUid}/active`] = false;
                leaveUpdates[`games/${chatId}/${gameId}/lockedPlayers/${myUid}/leftLobby`] = true;
                leaveUpdates[`games/${chatId}/${gameId}/lockedPlayers/${myUid}/active`] = false;
                if (wasHost && remainingActive.length > 0) {
                    const nextHost = remainingActive[0];
                    leaveUpdates[`games/${chatId}/${gameId}/host`] = nextHost;
                    leaveUpdates[`games/${chatId}/${gameId}/hostId`] = nextHost;
                    leaveUpdates[`games/${chatId}/${gameId}/hostUid`] = nextHost;
                }
                await update(ref(db), leaveUpdates);
            } catch (_) {}
        }
    });
};

window.closeSpyGame = function(resetLobbyFlag = true) {
    if (window.spyGameInterval) {
        clearInterval(window.spyGameInterval);
        window.spyGameInterval = null;
    }
    if (window.spyGameUnsubscribe) {
        window.spyGameUnsubscribe();
        window.spyGameUnsubscribe = null;
    }

    const ui = document.getElementById('spy-game-ui');
    if (ui) ui.style.display = 'none';

    const roleCard = document.getElementById('spy-role-card');
    if (roleCard) {
        roleCard.style.display = 'none';
        roleCard.innerHTML = '';
    }
    const stage = document.getElementById('spy-stage-content');
    if (stage) stage.innerHTML = '';

    activeSpyChatId = null;
    activeSpyGameId = null;
    activeSpyGameData = null;
    spyTimeoutInFlightKey = null;
    lastRenderedSpyStateKey = null;
    lastRenderedSpyRound = null;
    spyUiMinimized = false;
    if (resetLobbyFlag) {
        orionState.gameStartedLocally = false;
        window.Orion?.clearActiveGameSession?.('spy');
    }
};

window.openActiveOrionGameFromEmbed = async function(inviteType, gameId, chatId, gameData = null) {
    if (!chatId || !gameId) return;
    if (window.Orion?.activeGame?.gameId === gameId) {
        window.Orion.restoreActiveGame?.();
        return;
    }
    const gType = normalizeGameTypeKey(inviteType || gameData?.type || gameData?.gameType);
    if (gType === 'uno') {
        await window.OrionUno?.openLobby?.(chatId, gameId);
        return;
    }
    if (gType === 'monopoly') {
        await window.OrionMonopoly?.openLobby?.(chatId, gameId);
        return;
    }
    let resolvedData = gameData;
    if (!resolvedData) {
        try {
            const snap = await get(ref(db, `games/${chatId}/${gameId}`));
            resolvedData = snap.val();
        } catch (_) {}
    }
    if (!resolvedData) {
        showNotification('This game has closed or expired.', 'info');
        return;
    }
    if (resolvedData.status === 'finished') {
        openMatchPodiumView(gameId, chatId, resolvedData);
        return;
    }
    if (gType === 'spy') {
        window.openSpyGame(gameId, chatId);
    } else if (gType === 'wordle') {
        startWordleGame(resolvedData, gameId, chatId);
    } else if (gType === 'doodle') {
        startDoodleGame(resolvedData, gameId, chatId);
    } else {
        startLocalGameUI(resolvedData, gameId, chatId);
    }
};

window.submitSpyClue = async function() {
    const g = activeSpyGameData;
    const chatId = activeSpyChatId;
    const gameId = activeSpyGameId;
    if (!g || !chatId || !gameId || !auth.currentUser || isSubmittingSpyAction) return;
    if (g.status !== 'clues') return;

    const myUid = auth.currentUser.uid;
    const order = normalizeSpyList(g.turnOrder);
    const turnIdx = g.currentTurnIndex || 0;
    const orderLen = Math.max(1, order.length);
    if (order[turnIdx % orderLen] !== myUid) return;

    const input = document.getElementById('spy-clue-input');
    const rawClue = input ? input.value.trim() : '';
    if (!rawClue) {
        if (typeof showNotification === 'function') showNotification("Please enter a clue first.", "info");
        return;
    }
    const clue = rawClue.substring(0, 30);

    if (myUid !== g.spyUid && g.secretWord && clue.toLowerCase().includes(String(g.secretWord).toLowerCase())) {
        if (typeof showNotification === 'function') {
            showNotification("You can't put the secret word in your clue!", "error");
        }
        return;
    }

    isSubmittingSpyAction = true;
    const submitBtn = document.getElementById('spy-clue-submit');
    if (submitBtn) submitBtn.disabled = true;

    try {
        const displayUsername = getSpyPlayerName(g.players, myUid, g.lockedPlayers);
        const gameRef = ref(db, `games/${chatId}/${gameId}`);
        await runTransaction(gameRef, (current) => {
            if (!current || current.status !== 'clues') return;
            const curOrder = normalizeSpyList(current.turnOrder);
            const curLen = Math.max(1, curOrder.length);
            const curTurnIdx = current.currentTurnIndex || 0;
            if (curTurnIdx !== turnIdx || curOrder[curTurnIdx % curLen] !== myUid) return;

            const clues = normalizeSpyList(current.clues);
            clues.push({
                uid: myUid,
                name: displayUsername,
                round: Number(current.currentRound) || 1,
                pass: Math.floor(curTurnIdx / curLen) + 1,
                text: clue
            });
            current.clues = clues;

            const cluePasses = getSpyPassesPerRound(current);
            const nextTurn = curTurnIdx + 1;
            current.currentTurnIndex = nextTurn;
            if (nextTurn >= curLen * cluePasses) {
                current.status = 'voting';
                current.phaseExpiresAt = window.getServerTime() + 30000;
            } else {
                current.phaseExpiresAt = window.getServerTime() + 25000;
            }
            return current;
        });
    } catch (err) {
        console.error('[Spy] submitSpyClue error:', err);
        if (typeof showNotification === 'function') showNotification("Failed to submit clue.", "error");
        if (submitBtn) submitBtn.disabled = false;
    } finally {
        isSubmittingSpyAction = false;
    }
};

window.submitSpyVote = async function(targetUid) {
    const g = activeSpyGameData;
    const chatId = activeSpyChatId;
    const gameId = activeSpyGameId;
    if (!g || !chatId || !gameId || !auth.currentUser || isSubmittingSpyAction) return;
    if (g.status !== 'voting') return;

    const myUid = auth.currentUser.uid;
    if (!targetUid || targetUid === myUid) return;

    isSubmittingSpyAction = true;
    try {
        await set(ref(db, `games/${chatId}/${gameId}/votes/${myUid}`), targetUid);

        const freshSnap = await get(ref(db, `games/${chatId}/${gameId}`));
        const fresh = freshSnap.val();
        if (!fresh || fresh.status !== 'voting') return;

        const players = fresh.players || {};
        const order = normalizeSpyList(fresh.turnOrder);
        const activeVoters = order.filter(uid => Boolean(players[uid] && !players[uid].leftLobby && !fresh.lockedPlayers?.[uid]?.leftLobby));
        const requiredVoters = activeVoters.length > 0 ? activeVoters : order;
        const votes = fresh.votes || {};

        if (requiredVoters.length > 0 && requiredVoters.every(uid => Boolean(votes[uid]))) {
            await resolveSpyVotes(chatId, gameId);
        }
    } catch (err) {
        console.error('[Spy] submitSpyVote error:', err);
        if (typeof showNotification === 'function') showNotification("Failed to submit vote.", "error");
    } finally {
        isSubmittingSpyAction = false;
    }
};

window.submitSpyFinalGuess = async function() {
    const g = activeSpyGameData;
    const chatId = activeSpyChatId;
    const gameId = activeSpyGameId;
    if (!g || !chatId || !gameId || !auth.currentUser || isSubmittingSpyAction) return;
    if (g.status !== 'spy_guess' || auth.currentUser.uid !== g.spyUid) return;

    const input = document.getElementById('spy-final-guess-input');
    const rawGuess = input ? input.value.trim() : '';
    if (!rawGuess) {
        if (typeof showNotification === 'function') showNotification("Enter your guess!", "info");
        return;
    }

    const normalizeWord = (s) => String(s || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    const normalizedGuess = normalizeWord(rawGuess);

    isSubmittingSpyAction = true;
    const guessBtn = document.getElementById('spy-final-guess-btn');
    if (guessBtn) guessBtn.disabled = true;

    try {
        const gameRef = ref(db, `games/${chatId}/${gameId}`);
        await runTransaction(gameRef, (current) => {
            if (!current || current.status !== 'spy_guess') return;
            const normalizedSecret = normalizeWord(current.secretWord);
            current.spyGuess = rawGuess;
            if (normalizedGuess && normalizedGuess === normalizedSecret) {
                return finalizeSpyRoundInTransaction(current, 'spy', 'The Spy was caught, but guessed the secret word!');
            }
            return finalizeSpyRoundInTransaction(current, 'civilians', 'The Spy was caught and guessed wrong!');
        });
    } catch (err) {
        console.error('[Spy] submitSpyFinalGuess error:', err);
        if (typeof showNotification === 'function') showNotification("Failed to submit guess.", "error");
        if (guessBtn) guessBtn.disabled = false;
    } finally {
        isSubmittingSpyAction = false;
    }
};

function resetChestsContainerUI() {
    const chestsContainer = document.getElementById('chests-container');
    if (!chestsContainer) return;
    const giftSvg = window.getOrionSvg('gift', 32);
    chestsContainer.innerHTML = `
        <div class="chest-box" data-chest-idx="0">${giftSvg}</div>
        <div class="chest-box" data-chest-idx="1">${giftSvg}</div>
        <div class="chest-box" data-chest-idx="2">${giftSvg}</div>
    `;
    chestsContainer.onclick = (e) => {
        const box = e.target && e.target.closest ? e.target.closest('.chest-box') : null;
        if (!box) return;
        const idx = Number(box.dataset.chestIdx || 0);
        window.pickChest(idx, e);
    };
    if (window.twemoji) twemoji.parse(chestsContainer);
}

function nextFlagRound() {
    if (!orionState.gameStartedLocally || activeFlagGameStatus === 'finished') return;

    if (flagsNextRoundTimeoutId) {
        clearTimeout(flagsNextRoundTimeoutId);
        flagsNextRoundTimeoutId = null;
    }
    if (prizeTimeout) {
        clearTimeout(prizeTimeout);
        prizeTimeout = null;
    }
    if (flagsStealSkipDelayTimeoutId) {
        clearTimeout(flagsStealSkipDelayTimeoutId);
        flagsStealSkipDelayTimeoutId = null;
    }
    canSkipPrize = false;
    flagsIsChestLocked = false;

    const wrongOverlay = document.getElementById('wrong-notification');
    if (wrongOverlay) wrongOverlay.style.display = 'none';

    const prevCode = currentFlagTarget?.c || null;
    if (!Array.isArray(availableFlags) || availableFlags.length === 0) {
        refillFlagDeck(prevCode);
    }
    const target = availableFlags.pop();
    if (!target) return;

    const roundId = ++flagsCurrentRoundId;
    flagsIsRoundLocked = false;
    currentFlagTarget = target;

    const questionArea = document.getElementById('question-area');
    const chestArea = document.getElementById('chest-area');
    if (chestArea) chestArea.style.display = 'none';
    if (questionArea) questionArea.style.display = 'block';

    const oldFallback = document.getElementById('flag-image-fallback');
    if (oldFallback) oldFallback.remove();

    const flagImg = document.getElementById('flag-display');
    if (flagImg) {
        const primaryUrl = `https://flagcdn.com/w320/${target.c.toLowerCase()}.png`;
        const backupUrl = `https://flagsapi.com/${target.c.toUpperCase()}/flat/64.png`;
        let triedBackup = false;

        flagImg.style.display = '';
        flagImg.alt = 'Country flag';
        flagImg.onload = () => {
            if (roundId !== flagsCurrentRoundId) return;
            const fb = document.getElementById('flag-image-fallback');
            if (fb) fb.remove();
            flagImg.style.display = '';
        };
        flagImg.onerror = () => {
            if (roundId !== flagsCurrentRoundId) return;
            if (!triedBackup) {
                triedBackup = true;
                flagImg.src = backupUrl;
                return;
            }
            flagImg.style.display = 'none';
            if (questionArea && !document.getElementById('flag-image-fallback')) {
                const fb = document.createElement('div');
                fb.id = 'flag-image-fallback';
                fb.style.cssText = 'display:flex; flex-direction:column; align-items:center; justify-content:center; gap:8px; height:180px; margin-bottom:30px; padding:16px; border-radius:12px; background:rgba(255,255,255,0.06); border:1px solid rgba(255,255,255,0.12);';
                fb.innerHTML = `<span class="orion-ui-icon" style="opacity:0.8;">${window.getOrionSvg('flag', 36)}</span><span style="font-size:13px; opacity:0.8;">Flag image unavailable (${escapeHTML(target.c.toUpperCase())})</span>`;
                const retryBtn = document.createElement('button');
                retryBtn.type = 'button';
                retryBtn.className = 'glass-btn-secondary';
                retryBtn.style.cssText = 'padding:5px 12px; font-size:12px;';
                retryBtn.textContent = 'Retry Image';
                retryBtn.onclick = (ev) => {
                    ev.stopPropagation();
                    if (roundId !== flagsCurrentRoundId) return;
                    triedBackup = false;
                    fb.remove();
                    flagImg.style.display = '';
                    flagImg.src = `${primaryUrl}?r=${Date.now()}`;
                };
                fb.appendChild(retryBtn);
                questionArea.insertBefore(fb, flagImg.nextSibling);
            }
        };
        flagImg.src = primaryUrl;
    }

    const optionsArea = document.getElementById('flag-options');
    if (!optionsArea) return;
    optionsArea.innerHTML = '';

    const validPool = getValidatedCountriesList();
    const distractorCandidates = shuffleFlagsArray(validPool.filter(item => item.n !== target.n));
    const options = shuffleFlagsArray([
        target.n,
        ...distractorCandidates.slice(0, 3).map(item => item.n)
    ]);

    options.forEach(opt => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'game-option-btn';
        btn.innerText = opt;
        btn.dataset.optionValue = opt;
        optionsArea.appendChild(btn);
    });

    optionsArea.onclick = (e) => {
        const btn = e.target && e.target.closest ? e.target.closest('.game-option-btn') : null;
        if (!btn) return;
        if (flagsIsRoundLocked || roundId !== flagsCurrentRoundId || !orionState.gameStartedLocally || activeFlagGameStatus === 'finished') {
            return;
        }
        flagsIsRoundLocked = true;
        optionsArea.querySelectorAll('.game-option-btn').forEach(b => { b.disabled = true; });

        const chosen = btn.dataset.optionValue ?? btn.innerText;
        if (chosen === target.n) {
            resetChestsContainerUI();
            if (questionArea) questionArea.style.display = 'none';
            if (chestArea) chestArea.style.display = 'block';
            const chestsContainer = document.getElementById('chests-container');
            if (chestsContainer) chestsContainer.style.display = 'grid';
            const prizeDisplay = document.getElementById('prize-display');
            if (prizeDisplay) prizeDisplay.style.display = 'none';
        } else {
            if (wrongOverlay) wrongOverlay.style.display = 'flex';
            if (flagsNextRoundTimeoutId) clearTimeout(flagsNextRoundTimeoutId);
            flagsNextRoundTimeoutId = setTimeout(() => {
                flagsNextRoundTimeoutId = null;
                if (wrongOverlay) wrongOverlay.style.display = 'none';
                if (roundId !== flagsCurrentRoundId || !orionState.gameStartedLocally || activeFlagGameStatus === 'finished') {
                    return;
                }
                nextFlagRound();
            }, 2000);
        }
    };
}

window.pickChest = async (idx, event) => {
    if (event) event.stopPropagation();
    if (!orionState.gameStartedLocally || activeFlagGameStatus === 'finished') return;
    if (canSkipPrize) {
        if (prizeTimeout) {
            clearTimeout(prizeTimeout);
            prizeTimeout = null;
        }
        if (flagsStealSkipDelayTimeoutId) {
            clearTimeout(flagsStealSkipDelayTimeoutId);
            flagsStealSkipDelayTimeoutId = null;
        }
        finishChestRound();
        return;
    }
    if (flagsIsChestLocked) return;
    flagsIsChestLocked = true;
    const roundAtPick = flagsCurrentRoundId;

    const outcomes = [
        "+10%", "+25%", "+50%", "2x", "3x", 
        "-10%", "-25%", 
        "steal10%", "steal25%",
        250, 500 // Flat values to help at the start
    ];
    
    const rawResult = outcomes[Math.floor(Math.random() * outcomes.length)];
    const prizeDisplay = document.getElementById('prize-display');
    const chestsContainer = document.getElementById('chests-container');
    const myUid = auth.currentUser?.uid;
    const myName = document.getElementById('current-user-name')?.innerText || 'Player';
    const chatId = orionState.activeGameChatId || orionState.currentChatId;
    const gameId = orionState.activeGameId;
    if (!chatId || !gameId || !myUid) {
        flagsIsChestLocked = false;
        return;
    }

    const playerSnap = await get(ref(db, `games/${chatId}/${gameId}/players/${myUid}`));
    if (roundAtPick !== flagsCurrentRoundId || !orionState.gameStartedLocally || activeFlagGameStatus === 'finished') return;
    const currentGold = playerSnap.val()?.gold || 0;
    
    let goldChange = 0;
    let displayLabel = "";

    if (typeof rawResult === 'number') {
        goldChange = rawResult;
        displayLabel = (goldChange > 0 ? "+" : "") + formatMoney(goldChange) + " Gold!";
    } else if (typeof rawResult === 'string' && rawResult.toLowerCase().includes("steal")) {
        const stealPercent = rawResult.includes("10") ? 0.10 : 0.25;
        const stealPercentStr = rawResult.includes("10") ? "10%" : "25%";
        
        const playersSnap = await get(ref(db, `games/${chatId}/${gameId}/players`));
        if (roundAtPick !== flagsCurrentRoundId || !orionState.gameStartedLocally || activeFlagGameStatus === 'finished') return;
        const allPlayers = playersSnap.val() || {};
        const opponents = Object.keys(allPlayers).filter(uid => String(uid) !== String(myUid));
        
        if (opponents.length > 0) {
            // Pause automatic transitions to let user pick a victim
            if (prizeTimeout) {
                clearTimeout(prizeTimeout);
                prizeTimeout = null;
            }
            if (flagsStealSkipDelayTimeoutId) {
                clearTimeout(flagsStealSkipDelayTimeoutId);
                flagsStealSkipDelayTimeoutId = null;
            }
            canSkipPrize = false;

            chestsContainer.innerHTML = ''; // Clear chest emojis to show victim buttons
            prizeDisplay.className = 'prize-display neutral';
            prizeDisplay.style.display = 'block';
            prizeDisplay.innerText = "CHOOSE A VICTIM";

            let victimPicked = false;
            for (const uid of opponents) {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'game-option-btn';
                const victimName = getPlayerDisplayName(allPlayers[uid]);
                btn.innerHTML = `<span class="orion-ui-icon">${window.getOrionSvg('user', 15)}</span><span>${escapeHTML(victimName)}</span>`;
                btn.style.display = 'inline-flex';
                btn.style.alignItems = 'center';
                btn.style.justifyContent = 'center';
                btn.style.gap = '6px';
                btn.onclick = async (e) => {
                    e.stopPropagation();
                    if (victimPicked || roundAtPick !== flagsCurrentRoundId || !orionState.gameStartedLocally || activeFlagGameStatus === 'finished') {
                        return;
                    }
                    victimPicked = true;
                    chestsContainer.querySelectorAll('.game-option-btn').forEach(b => { b.disabled = true; });

                    const victimGold = allPlayers[uid].gold || 0;
                    const amountToSteal = Math.floor(victimGold * stealPercent);
                    const victimUid = uid;
                    const stealAmount = amountToSteal;
                    
                    const updates = {};
                    updates[`games/${chatId}/${gameId}/players/${victimUid}/gold`] = increment(-stealAmount);
                    updates[`games/${chatId}/${gameId}/players/${victimUid}/lastStolenBy`] = myName;
                    updates[`games/${chatId}/${gameId}/players/${myUid}/gold`] = increment(stealAmount);
                    updates[`games/${chatId}/${gameId}/scores/${victimUid}`] = increment(-stealAmount);
                    updates[`games/${chatId}/${gameId}/scores/${myUid}`] = increment(stealAmount);

                    // Track extensive stats during gameplay
                    updates[`games/${chatId}/${gameId}/stats/stolenAmount/${auth.currentUser.uid}`] = increment(stealAmount);
                    updates[`games/${chatId}/${gameId}/stats/timesRobbed/${victimUid}`] = increment(1);
                    updates[`games/${chatId}/${gameId}/stats/lostToRobbers/${victimUid}`] = increment(stealAmount);

                    await update(ref(db), updates);
                    if (roundAtPick !== flagsCurrentRoundId || !orionState.gameStartedLocally || activeFlagGameStatus === 'finished') return;
                    
                    chestsContainer.style.display = 'none';
                    prizeDisplay.innerText = `Stole ${stealPercentStr} from ${victimName}!`;
                    prizeDisplay.className = 'prize-display win';
                    
                    // Resume timing now that victim is selected
                    flagsStealSkipDelayTimeoutId = setTimeout(() => {
                        flagsStealSkipDelayTimeoutId = null;
                        if (roundAtPick === flagsCurrentRoundId && orionState.gameStartedLocally && activeFlagGameStatus !== 'finished') {
                            canSkipPrize = true;
                        }
                    }, 1000);
                    if (prizeTimeout) clearTimeout(prizeTimeout);
                    prizeTimeout = setTimeout(() => {
                        prizeTimeout = null;
                        if (roundAtPick === flagsCurrentRoundId && orionState.gameStartedLocally && activeFlagGameStatus !== 'finished') {
                            finishChestRound();
                        }
                    }, 3000);
                };
                chestsContainer.appendChild(btn);
            }
            if (window.twemoji) twemoji.parse(chestsContainer);
            return; // Logic continues in the victim button click handler
        } else {
            displayLabel = "No one to steal from!";
        }
    } else {
        // Percentage or Multiplier
        switch(rawResult) {
            case "+10%": goldChange = Math.ceil(currentGold * 0.10); break;
            case "+25%": goldChange = Math.ceil(currentGold * 0.25); break;
            case "+50%": goldChange = Math.ceil(currentGold * 0.50); break;
            case "2x": goldChange = currentGold; break;
            case "3x": goldChange = currentGold * 2; break;
            case "-10%": goldChange = -Math.floor(currentGold * 0.10); break;
            case "-25%": goldChange = -Math.floor(currentGold * 0.25); break;
        }
        displayLabel = (rawResult.includes("%") || rawResult.includes("x")) ? rawResult.toUpperCase() : (goldChange > 0 ? "+" : "") + formatMoney(goldChange) + " Gold!";
    }

    chestsContainer.style.display = 'none';
    prizeDisplay.style.display = 'block';
    prizeDisplay.innerText = displayLabel;
    prizeDisplay.className = `prize-display ${goldChange >= 0 ? 'win' : 'lose'}`;
    
    if (goldChange !== 0) {
        const updates = {};
        updates[`games/${chatId}/${gameId}/players/${myUid}/gold`] = increment(goldChange);
        updates[`games/${chatId}/${gameId}/scores/${myUid}`] = increment(goldChange);
        if (goldChange > 0) {
            const rewardAmount = goldChange;
            updates[`games/${chatId}/${gameId}/stats/earned/${auth.currentUser.uid}`] = increment(rewardAmount);
        }
        await update(ref(db), updates);
        if (roundAtPick !== flagsCurrentRoundId || !orionState.gameStartedLocally || activeFlagGameStatus === 'finished') return;
    }
    
    // Timing logic
    canSkipPrize = true; // Allow immediate skip after result is shown
    
    if (prizeTimeout) clearTimeout(prizeTimeout);
    prizeTimeout = setTimeout(() => {
        prizeTimeout = null;
        if (roundAtPick === flagsCurrentRoundId && orionState.gameStartedLocally && activeFlagGameStatus !== 'finished') {
            finishChestRound();
        }
    }, 3000); // Auto-next after 3s
};

function finishChestRound() {
    if (prizeTimeout) {
        clearTimeout(prizeTimeout);
        prizeTimeout = null;
    }
    if (flagsStealSkipDelayTimeoutId) {
        clearTimeout(flagsStealSkipDelayTimeoutId);
        flagsStealSkipDelayTimeoutId = null;
    }
    canSkipPrize = false;
    flagsIsChestLocked = false;
    if (!orionState.gameStartedLocally || activeFlagGameStatus === 'finished') return;
    const chestArea = document.getElementById('chest-area');
    const questionArea = document.getElementById('question-area');
    if (chestArea) chestArea.style.display = 'none';
    if (questionArea) questionArea.style.display = 'block';
    resetChestsContainerUI();
    nextFlagRound();
}

const flagGameScreenEl = document.getElementById('flag-game-screen');

if (flagGameScreenEl) {
    flagGameScreenEl.onclick = () => {
        if (canSkipPrize && orionState.gameStartedLocally && activeFlagGameStatus !== 'finished') {
            finishChestRound();
        }
    };
}

let gameTimerInterval = null;

let currentFlagTarget = null;

const COUNTRIES_LIST = [
    {n: "USA", c: "us"}, {n: "UK", c: "gb"}, {n: "France", c: "fr"}, {n: "Germany", c: "de"}, 
    {n: "Japan", c: "jp"}, {n: "Brazil", c: "br"}, {n: "Canada", c: "ca"}, {n: "Italy", c: "it"}, 
    {n: "Australia", c: "au"}, {n: "Spain", c: "es"}, {n: "Mexico", c: "mx"}, {n: "China", c: "cn"},
    {n: "India", c: "in"}, {n: "Russia", c: "ru"}, {n: "South Korea", c: "kr"}, {n: "Turkey", c: "tr"},
    {n: "Argentina", c: "ar"}, {n: "Netherlands", c: "nl"}, {n: "Sweden", c: "se"}, {n: "Norway", c: "no"},
    {n: "Greece", c: "gr"}, {n: "Egypt", c: "eg"}, {n: "Thailand", c: "th"}, {n: "Portugal", c: "pt"},
    {n: "Belgium", c: "be"}, {n: "Switzerland", c: "ch"}, {n: "Denmark", c: "dk"}, {n: "Finland", c: "fi"},
    {n: "Ireland", c: "ie"}, {n: "New Zealand", c: "nz"}, {n: "South Africa", c: "za"}, {n: "Colombia", c: "co"},
    {n: "Poland", c: "pl"}, {n: "Ukraine", c: "ua"}, {n: "Saudi Arabia", c: "sa"}, {n: "Indonesia", c: "id"},
    {n: "Vietnam", c: "vn"}, {n: "Chile", c: "cl"}, {n: "Peru", c: "pe"}, {n: "Morocco", c: "ma"},
    {n: "Austria", c: "at"}, {n: "Czech Republic", c: "cz"}, {n: "Hungary", c: "hu"}, {n: "Romania", c: "ro"},
    {n: "Singapore", c: "sg"}, {n: "Malaysia", c: "my"}, {n: "Philippines", c: "ph"}, {n: "Pakistan", c: "pk"},
    {n: "Nigeria", c: "ng"}, {n: "Kenya", c: "ke"}, {n: "Ghana", c: "gh"}, {n: "Algeria", c: "dz"},
    {n: "Israel", c: "il"}, {n: "United Arab Emirates", c: "ae"}, {n: "Qatar", c: "qa"}, {n: "Kuwait", c: "kw"}
];

if (orionState.swRegistration === undefined) orionState.swRegistration = null;

export const COUNTDOWN_TOKEN_REGEX = /\[countdown:(\d{4}-\d{2}-\d{2})(?:\s+(\d{2}:\d{2}))?(?:\|([^\r\n\]]{0,40}))?\]/g;

export function parseQuoteCommand(rawText) {
    if (typeof rawText !== 'string') return null;
    const trimmed = rawText.trim();
    const cmdMatch = trimmed.match(/^\/quote(?:\s+([\s\S]*))?$/i);
    if (!cmdMatch) return null;

    const body = (cmdMatch[1] || '').trim();
    if (!body) return { invalidEmpty: true, emptyBody: true };

    // Natural quoted attribution: /quote "Quote text" - Author
    const naturalMatch = body.match(/^["\u201C]([\s\S]*?)["\u201D]\s*[-\u2013\u2014]\s*(.+)$/);
    if (naturalMatch) {
        const quoteText = naturalMatch[1].trim();
        const author = naturalMatch[2].trim();
        if (!quoteText) return { invalidEmpty: true };
        return { text: quoteText, author };
    }

    // Pipe attribution: /quote Quote text | Author
    const pipeIdx = body.lastIndexOf('|');
    if (pipeIdx !== -1) {
        const quoteText = body.slice(0, pipeIdx).trim();
        const author = body.slice(pipeIdx + 1).trim();
        if (!quoteText) return { invalidEmpty: true };
        return { text: quoteText, author };
    }

    return { text: body, author: '' };
}

window.parseQuoteCommand = parseQuoteCommand;

function buildQuoteInitials(name) {
    const clean = String(name || '').trim();
    if (!clean) return '';
    const parts = clean.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
        return (parts[0][0] + parts[1][0]).toUpperCase();
    }
    return clean.slice(0, 2).toUpperCase();
}

export function findCachedUserByAuthorQuery(authorQuery) {
    const raw = String(authorQuery || '').trim();
    if (!raw) return null;
    const needle = raw.toLowerCase();
    const needleNoAt = needle.replace(/^@+/, '');

    // Check currentUserData first
    if (auth.currentUser?.uid && window.currentUserData) {
        window.cacheOrionUserProfile(auth.currentUser.uid, window.currentUserData);
    }

    for (const entry of window.orionUsersDirectoryCache.values()) {
        const dn = (entry.displayName || '').toLowerCase();
        const un = (entry.username || '').toLowerCase();
        const hd = (entry.handle || '').toLowerCase();
        const hdNoAt = hd.replace(/^@+/, '');
        if (
            dn === needle || dn === needleNoAt ||
            un === needle || un === needleNoAt ||
            hd === needle || hdNoAt === needleNoAt
        ) {
            return entry;
        }
    }

    // Check current chat member maps if not yet in directory cache
    if (currentChatMemberNames && currentChatMemberNames.size > 0) {
        for (const [uid, name] of currentChatMemberNames.entries()) {
            const cleanName = String(name || '').trim().toLowerCase();
            if (cleanName && (cleanName === needle || cleanName === needleNoAt)) {
                const cached = window.orionUsersDirectoryCache.get(String(uid));
                if (cached) return cached;
                const pic = currentChatMemberPics?.get(uid) || '';
                return {
                    uid: String(uid),
                    displayName: name,
                    username: name,
                    handle: formatOrionUserHandle(null, name),
                    avatar: pic ? window.toDisplayableDriveImageUrl(pic) : ''
                };
            }
        }
    }
    return null;
}

export async function resolveQuotePayload({ rawText, replyMsg = null, senderUid = '', senderName = 'User' }) {
    const parsed = parseQuoteCommand(rawText);
    if (!parsed) return null;

    const myUid = senderUid || auth.currentUser?.uid || '';
    if (myUid && window.currentUserData) {
        window.cacheOrionUserProfile(myUid, window.currentUserData);
    }
    const senderEntry = myUid ? window.orionUsersDirectoryCache.get(String(myUid)) : null;
    const senderDisplayName = senderEntry?.displayName || senderName || getDisplayName(window.currentUserData || {}) || 'User';
    const senderHandle = senderEntry?.handle || formatOrionUserHandle(window.currentUserData, senderDisplayName);
    const senderAvatar = senderEntry?.avatar || (window.currentUserData?.profilePic ? window.toDisplayableDriveImageUrl(window.currentUserData.profilePic) : '') || (myUid && currentChatMemberPics?.get(myUid) ? window.toDisplayableDriveImageUrl(currentChatMemberPics.get(myUid)) : '');

    let quoteText = '';
    if (parsed.emptyBody) {
        if (!replyMsg || !replyMsg.text) {
            return { invalidEmpty: true };
        }
        const replyTxt = String(replyMsg.text).trim();
        if (!replyTxt || replyTxt.startsWith('data:image/')) {
            return { invalidEmpty: true };
        }
        // If replying to an existing /quote message, extract its inner quote text
        const innerQuote = parseQuoteCommand(replyTxt);
        quoteText = (innerQuote && !innerQuote.invalidEmpty && innerQuote.text) ? innerQuote.text : replyTxt;
    } else if (parsed.invalidEmpty) {
        return { invalidEmpty: true };
    } else {
        quoteText = parsed.text;
    }

    let quoteAuthorName = '';
    let quoteAuthorHandle = '';
    let quoteAuthorAvatar = '';

    if (parsed.author) {
        let matched = findCachedUserByAuthorQuery(parsed.author);
        if (!matched) {
            try {
                const usersSnap = await get(ref(db, 'users'));
                const usersObj = usersSnap.val() || {};
                Object.entries(usersObj).forEach(([uId, uVal]) => {
                    window.cacheOrionUserProfile(uId, uVal);
                });
                matched = findCachedUserByAuthorQuery(parsed.author);
            } catch (_) {}
        }
        if (matched) {
            quoteAuthorName = matched.displayName || parsed.author;
            quoteAuthorHandle = matched.handle || '';
            quoteAuthorAvatar = matched.avatar || '';
        } else {
            quoteAuthorName = parsed.author;
            quoteAuthorHandle = '';
            quoteAuthorAvatar = '';
        }
    } else if (replyMsg) {
        const rUid = replyMsg.senderId ? String(replyMsg.senderId) : '';
        let rEntry = rUid ? window.orionUsersDirectoryCache.get(rUid) : null;
        if (!rEntry && rUid) {
            try {
                const rSnap = await get(ref(db, `users/${rUid}`));
                if (rSnap.exists()) {
                    window.cacheOrionUserProfile(rUid, rSnap.val());
                    rEntry = window.orionUsersDirectoryCache.get(rUid);
                }
            } catch (_) {}
        }
        if (!rEntry && replyMsg.name) {
            rEntry = findCachedUserByAuthorQuery(replyMsg.name);
        }
        quoteAuthorName = rEntry?.displayName || replyMsg.name || 'User';
        quoteAuthorHandle = rEntry?.handle || formatOrionUserHandle(null, quoteAuthorName);
        quoteAuthorAvatar = rEntry?.avatar || (rUid && currentChatMemberPics?.get(rUid) ? window.toDisplayableDriveImageUrl(currentChatMemberPics.get(rUid)) : '');
    } else {
        quoteAuthorName = senderDisplayName;
        quoteAuthorHandle = senderHandle;
        quoteAuthorAvatar = senderAvatar;
    }

    return {
        quoteText,
        quoteAuthorName,
        quoteAuthorHandle,
        quoteAuthorAvatar,
        normalizedCommandText: `/quote ${quoteText}${quoteAuthorName ? ` | ${quoteAuthorName}` : ''}`
    };
}

export function buildQuoteCardHtml(quoteInput, fallbackContext = null) {
    if (!quoteInput) return '';
    let quoteText = '';
    let authorName = '';
    let authorHandle = '';
    let authorAvatar = '';

    if (quoteInput.quoteText) {
        quoteText = String(quoteInput.quoteText);
        authorName = String(quoteInput.quoteAuthorName || '');
        authorHandle = String(quoteInput.quoteAuthorHandle || '');
        authorAvatar = String(quoteInput.quoteAuthorAvatar || '');
    } else if (!quoteInput.invalidEmpty && quoteInput.text) {
        quoteText = String(quoteInput.text);
        const authorQuery = quoteInput.author ? String(quoteInput.author) : '';
        if (authorQuery) {
            const matched = findCachedUserByAuthorQuery(authorQuery);
            if (matched) {
                authorName = matched.displayName || authorQuery;
                authorHandle = matched.handle || '';
                authorAvatar = matched.avatar || '';
            } else {
                authorName = authorQuery;
            }
        } else if (fallbackContext) {
            const fbUid = fallbackContext.senderUid ? String(fallbackContext.senderUid) : '';
            const fbEntry = fbUid ? window.orionUsersDirectoryCache.get(fbUid) : null;
            authorName = fbEntry?.displayName || fallbackContext.senderName || '';
            authorHandle = fbEntry?.handle || formatOrionUserHandle(null, authorName);
            authorAvatar = fbEntry?.avatar || (fbUid && currentChatMemberPics?.get(fbUid) ? window.toDisplayableDriveImageUrl(currentChatMemberPics.get(fbUid)) : '');
        }
    } else {
        return '';
    }

    const safeQuote = escapeHTML(quoteText);
    const len = quoteText.length;
    const lenClass = len > 160 ? 'is-len-xl' : (len > 95 ? 'is-len-lg' : (len > 48 ? 'is-len-md' : ''));
    const safeAuthor = authorName ? escapeHTML(authorName) : '';
    const safeHandle = authorHandle ? escapeHTML(authorHandle.startsWith('@') ? authorHandle : `@${authorHandle}`) : '';
    const resolvedAvatar = authorAvatar ? window.toDisplayableDriveImageUrl(authorAvatar) : '';
    const initials = escapeHTML(buildQuoteInitials(authorName || 'Orion'));
    const fallbackIcon = typeof window.getOrionSvg === 'function' ? window.getOrionSvg('user', 42) : '';
    const fallbackInner = initials ? initials : fallbackIcon;

    const avatarMediaHtml = resolvedAvatar
        ? `<img src="${escapeHTML(resolvedAvatar)}" class="orion-quote-avatar-img" alt="${safeAuthor || 'Quoted author'}" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this, '${escapeHTML(authorAvatar)}'); if(this.dataset.driveFallbackTried==='1'){ this.style.display='none'; if(this.nextElementSibling) this.nextElementSibling.style.display='flex'; }"><div class="orion-quote-avatar-fallback" style="display:none;">${fallbackInner}</div>`
        : `<div class="orion-quote-avatar-fallback">${fallbackInner}</div>`;

    const authorHtml = safeAuthor
        ? `<div class="orion-quote-author">- ${safeAuthor}</div>`
        : '';
    const handleHtml = safeHandle
        ? `<div class="orion-quote-handle">${safeHandle}</div>`
        : '';

    return `<div class="orion-quote-card orion-embed-card is-quote"><div class="orion-quote-avatar-pane" aria-hidden="true">${avatarMediaHtml}<div class="orion-quote-avatar-mask"></div></div><div class="orion-quote-body"><div class="orion-quote-text ${lenClass}">${safeQuote}</div>${authorHtml}${handleHtml}</div><div class="orion-quote-watermark" aria-hidden="true">Orion Quote</div></div>`;
}

export function parseCountdownToken(dateStr, timeStr, rawTitle) {
    if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
    const [y, m, d] = dateStr.split('-').map(Number);
    if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null;
    if (y < 1970 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;

    const probe = new Date(y, m - 1, d);
    if (probe.getFullYear() !== y || probe.getMonth() !== (m - 1) || probe.getDate() !== d) {
        return null;
    }

    const title = typeof rawTitle === 'string' ? rawTitle.trim().slice(0, 40) : '';

    if (timeStr) {
        if (!/^\d{2}:\d{2}$/.test(timeStr)) return null;
        const [hh, mm] = timeStr.split(':').map(Number);
        if (!Number.isInteger(hh) || !Number.isInteger(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
            return null;
        }
        const target = new Date(y, m - 1, d, hh, mm, 0, 0);
        if (Number.isNaN(target.getTime())) return null;
        return {
            mode: 'datetime',
            dateStr,
            timeStr,
            year: y,
            month: m,
            day: d,
            hour: hh,
            minute: mm,
            targetMs: target.getTime(),
            title
        };
    }

    return {
        mode: 'date',
        dateStr,
        timeStr: null,
        year: y,
        month: m,
        day: d,
        targetMs: null,
        title
    };
}

function formatCountdownTargetBadge(parsed) {
    if (!parsed) return '';
    if (parsed.mode === 'datetime') {
        const dt = new Date(parsed.targetMs);
        const datePart = dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
        const timePart = dt.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
        return `${datePart} · ${timePart}`;
    }
    const dt = new Date(parsed.year, parsed.month - 1, parsed.day);
    return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function computeCountdownDateDiffDays(year, month, day, now = new Date()) {
    const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    const targetUtc = Date.UTC(year, month - 1, day);
    return Math.round((targetUtc - todayUtc) / 86400000);
}

function buildCountdownCardHtml(parsed) {
    const displayTitle = escapeHTML(parsed.title || 'Countdown');
    const badgeText = escapeHTML(formatCountdownTargetBadge(parsed));
    const iconSvg = typeof window.getOrionSvg === 'function' ? window.getOrionSvg('hourglass', 15) : '';

    if (parsed.mode === 'datetime') {
        const diffMs = parsed.targetMs - Date.now();
        const isFinished = diffMs <= 0;
        let bodyHtml = '';
        if (isFinished) {
            bodyHtml = `<div class="orion-countdown-status">Time's up!</div>`;
        } else {
            const totalSec = Math.floor(diffMs / 1000);
            const days = Math.floor(totalSec / 86400);
            const hrs = Math.floor((totalSec % 86400) / 3600);
            const min = Math.floor((totalSec % 3600) / 60);
            const sec = totalSec % 60;
            const pad = (n) => String(n).padStart(2, '0');
            bodyHtml = `<div class="orion-countdown-segments"><div class="orion-countdown-seg"><span class="orion-countdown-val" data-unit="days">${pad(days)}</span><span class="orion-countdown-lbl">Days</span></div><div class="orion-countdown-seg"><span class="orion-countdown-val" data-unit="hrs">${pad(hrs)}</span><span class="orion-countdown-lbl">Hrs</span></div><div class="orion-countdown-seg"><span class="orion-countdown-val" data-unit="min">${pad(min)}</span><span class="orion-countdown-lbl">Min</span></div><div class="orion-countdown-seg"><span class="orion-countdown-val" data-unit="sec">${pad(sec)}</span><span class="orion-countdown-lbl">Sec</span></div></div>`;
        }
        const statusBadge = isFinished ? 'Finished' : 'Active';
        const statusCls = isFinished ? 'is-ended' : 'is-open';
        return `<div class="orion-countdown-card orion-embed-card is-countdown${isFinished ? ' is-finished is-ended' : ''}" data-countdown-mode="datetime" data-countdown-target="${parsed.targetMs}"${isFinished ? ' data-countdown-done="1"' : ''}><div class="orion-countdown-top"><span class="orion-countdown-icon" aria-hidden="true">${iconSvg}</span><div class="orion-countdown-meta"><div class="orion-countdown-title">${displayTitle}</div><div class="orion-countdown-target-badge">${badgeText}</div></div><span class="orion-embed-status-pill ${statusCls}">${statusBadge}</span></div><div class="orion-countdown-body">${bodyHtml}</div></div>`;
    }

    const diffDays = computeCountdownDateDiffDays(parsed.year, parsed.month, parsed.day);
    let statusText = 'Passed';
    let extraClass = ' is-finished is-ended';
    let pillLabel = 'Finished';
    let pillCls = 'is-ended';
    if (diffDays > 1) {
        statusText = `${diffDays} days left`;
        extraClass = '';
        pillLabel = 'Active';
        pillCls = 'is-open';
    } else if (diffDays === 1) {
        statusText = 'Tomorrow';
        extraClass = '';
        pillLabel = 'Soon';
        pillCls = 'is-open';
    } else if (diffDays === 0) {
        statusText = 'Today!';
        extraClass = ' is-today';
        pillLabel = 'Today';
        pillCls = 'is-active';
    }
    return `<div class="orion-countdown-card orion-embed-card is-countdown${extraClass}" data-countdown-mode="date" data-countdown-target="${parsed.dateStr}"><div class="orion-countdown-top"><span class="orion-countdown-icon" aria-hidden="true">${iconSvg}</span><div class="orion-countdown-meta"><div class="orion-countdown-title">${displayTitle}</div><div class="orion-countdown-target-badge">${badgeText}</div></div><span class="orion-embed-status-pill ${pillCls}">${pillLabel}</span></div><div class="orion-countdown-body"><div class="orion-countdown-status">${statusText}</div></div></div>`;
}

export function formatChatPreviewText(rawText) {
    if (!rawText) return '';
    const textStr = String(rawText);
    const parsedQuote = parseQuoteCommand(textStr);
    if (parsedQuote && !parsedQuote.invalidEmpty) {
        return `\u201C${parsedQuote.text.replace(/\s+/g, ' ').trim()}\u201D`;
    }
    let out = textStr.replace(COUNTDOWN_TOKEN_REGEX, (match, dateStr, timeStr, rawTitle) => {
        const parsed = parseCountdownToken(dateStr, timeStr, rawTitle);
        if (!parsed) return match;
        return parsed.title ? `Countdown: ${parsed.title}` : 'Countdown';
    });

    // Protect inline code spans before masking spoilers/markdown in previews
    const codeSnippets = [];
    const previewNonce = Math.random().toString(36).slice(2, 8);
    out = out.replace(/`([^`\n]+?)`/g, (match, inner) => {
        const idx = codeSnippets.length;
        codeSnippets.push(inner);
        return `ORIONPREVCODETOK${previewNonce}N${idx}END`;
    });

    // Mask spoilers so raw hidden text never leaks in sidebar previews or notifications
    out = out.replace(/\|\|((?:(?!\|\|)[\s\S])+?)\|\|/g, (match, inner) => {
        return inner && inner.trim() ? '[Spoiler]' : match;
    });

    // Strip markdown formatting delimiters in plain-text previews
    out = out.replace(/\*\*([^\s*](?:[\s\S]*?[^\s*])?)\*\*/g, '$1');
    out = out.replace(/~~([^\s~](?:[\s\S]*?[^\s~])?)~~/g, '$1');
    out = out.replace(/(^|[^\w_])__([^\s_](?:[\s\S]*?[^\s_])?)__(?=$|[^\w_])/g, '$1$2');
    out = out.replace(/(^|[^\w*])\*([^\s*](?:[^\n*]*?[^\s*])?)\*(?=$|[^\w*])/g, '$1$2');

    if (codeSnippets.length > 0) {
        const restoreCodeRx = new RegExp(`ORIONPREVCODETOK${previewNonce}N(\\d+)END`, 'g');
        out = out.replace(restoreCodeRx, (_, idxStr) => codeSnippets[Number(idxStr)] || '');
    }
    return out;
}

window.formatChatPreviewText = formatChatPreviewText;

export function formatCountdownCompactStatus(parsed, now = new Date()) {
    if (!parsed) return { text: '', isToday: false, isFinished: false };
    const pad = (n) => String(n).padStart(2, '0');
    if (parsed.mode === 'datetime') {
        const diffMs = parsed.targetMs - now.getTime();
        if (diffMs <= 0) {
            return { text: "Time's up!", isToday: false, isFinished: true };
        }
        const totalSec = Math.floor(diffMs / 1000);
        const days = Math.floor(totalSec / 86400);
        const hrs = Math.floor((totalSec % 86400) / 3600);
        const min = Math.floor((totalSec % 3600) / 60);
        const sec = totalSec % 60;
        return {
            text: `${days}d ${pad(hrs)}h ${pad(min)}m ${pad(sec)}s`,
            isToday: false,
            isFinished: false
        };
    }
    const diffDays = computeCountdownDateDiffDays(parsed.year, parsed.month, parsed.day, now);
    if (diffDays > 1) return { text: `${diffDays} days left`, isToday: false, isFinished: false };
    if (diffDays === 1) return { text: 'Tomorrow', isToday: false, isFinished: false };
    if (diffDays === 0) return { text: 'Today!', isToday: true, isFinished: false };
    return { text: 'Passed', isToday: false, isFinished: true };
}

export function updateAllCountdownCards() {
    const targets = document.querySelectorAll('[data-countdown-target]');
    if (!targets.length) return;
    const now = new Date();
    const nowMs = now.getTime();
    const pad = (n) => String(n).padStart(2, '0');

    targets.forEach((el) => {
        const mode = el.dataset.countdownMode;
        const targetRaw = el.dataset.countdownTarget;
        if (!targetRaw) return;
        const isCompact = el.dataset.countdownCompact === '1';

        if (mode === 'datetime') {
            if (el.dataset.countdownDone === '1') return;
            const targetMs = Number(targetRaw);
            if (!Number.isFinite(targetMs)) return;
            const diffMs = targetMs - nowMs;

            if (isCompact) {
                if (diffMs <= 0) {
                    el.dataset.countdownDone = '1';
                    el.classList.add('is-finished');
                    if (el.textContent !== "Time's up!") el.textContent = "Time's up!";
                } else {
                    const totalSec = Math.floor(diffMs / 1000);
                    const days = Math.floor(totalSec / 86400);
                    const hrs = Math.floor((totalSec % 86400) / 3600);
                    const min = Math.floor((totalSec % 3600) / 60);
                    const sec = totalSec % 60;
                    const nextText = `${days}d ${pad(hrs)}h ${pad(min)}m ${pad(sec)}s`;
                    if (el.textContent !== nextText) el.textContent = nextText;
                }
                return;
            }

            if (diffMs <= 0) {
                el.dataset.countdownDone = '1';
                el.classList.add('is-finished');
                const body = el.querySelector('.orion-countdown-body');
                if (body) {
                    body.innerHTML = `<div class="orion-countdown-status">Time's up!</div>`;
                }
                return;
            }
            const totalSec = Math.floor(diffMs / 1000);
            const vals = {
                days: pad(Math.floor(totalSec / 86400)),
                hrs: pad(Math.floor((totalSec % 86400) / 3600)),
                min: pad(Math.floor((totalSec % 3600) / 60)),
                sec: pad(totalSec % 60)
            };
            Object.entries(vals).forEach(([unit, val]) => {
                const unitEl = el.querySelector(`.orion-countdown-val[data-unit="${unit}"]`);
                if (unitEl && unitEl.textContent !== val) {
                    unitEl.textContent = val;
                }
            });
            return;
        }

        if (mode === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(targetRaw)) {
            const [y, m, d] = targetRaw.split('-').map(Number);
            const diffDays = computeCountdownDateDiffDays(y, m, d, now);
            let nextText = 'Passed';
            let isToday = false;
            let isFinished = true;
            if (diffDays > 1) {
                nextText = `${diffDays} days left`;
                isFinished = false;
            } else if (diffDays === 1) {
                nextText = 'Tomorrow';
                isFinished = false;
            } else if (diffDays === 0) {
                nextText = 'Today!';
                isToday = true;
                isFinished = false;
            }
            el.classList.toggle('is-today', isToday);
            el.classList.toggle('is-finished', isFinished);
            if (isCompact) {
                if (el.textContent !== nextText) el.textContent = nextText;
            } else {
                const statusEl = el.querySelector('.orion-countdown-status');
                if (statusEl && statusEl.textContent !== nextText) {
                    statusEl.textContent = nextText;
                }
            }
        }
    });
}

function initGlobalCountdownTicker() {
    if (window._orionCountdownTickerId) return;
    window._orionCountdownTickerId = setInterval(updateAllCountdownCards, 1000);
}

export function linkifyAndEmbed(rawText) {
    if (!rawText) return { html: "", youtubeId: null, youtubeIsShort: false, tiktokId: null, tiktokShort: false, instagramId: null, imageUrls: [], joinChatIds: [], previewUrls: [] };
    const safeRaw = typeof rawText === 'string' ? rawText : String(rawText);
    let text = sanitizeMojibakeEmoji(safeRaw);
    if (text && text.startsWith('data:image/')) {
        return { html: "", youtubeId: null, youtubeIsShort: false, tiktokId: null, tiktokShort: false, instagramId: null, imageUrls: [text], joinChatIds: [], previewUrls: [] };
    }

    const parsedQuote = parseQuoteCommand(text);
    if (parsedQuote && !parsedQuote.invalidEmpty) {
        return {
            html: buildQuoteCardHtml(parsedQuote),
            youtubeId: null,
            youtubeIsShort: false,
            tiktokId: null,
            tiktokShort: false,
            instagramId: null,
            imageUrls: [],
            joinChatIds: [],
            previewUrls: []
        };
    }

    const countdownCards = [];
    const countdownNonce = Math.random().toString(36).slice(2, 8);
    text = text.replace(COUNTDOWN_TOKEN_REGEX, (match, dateStr, timeStr, rawTitle) => {
        const parsed = parseCountdownToken(dateStr, timeStr, rawTitle);
        if (!parsed) return match;
        const idx = countdownCards.length;
        countdownCards.push(buildCountdownCardHtml(parsed));
        return `ORIONCDTOKEN${countdownNonce}N${idx}END`;
    });

    let escaped = escapeHTML(text);
    const tokenNonce = Math.random().toString(36).slice(2, 8);

    // 1. Extract/protect inline code spans FIRST so URLs/spoilers/markdown inside code aren't parsed
    const inlineCodeTokens = [];
    escaped = escaped.replace(/`([^`\n]+?)`/g, (match, codeBody) => {
        const idx = inlineCodeTokens.length;
        inlineCodeTokens.push(`<code class="orion-inline-code">${codeBody}</code>`);
        return `ORIONCODETOK${tokenNonce}N${idx}END`;
    });

    // More robust URL regex that avoids capturing trailing punctuation while preserving &amp; in query strings
    const urlRegex = /https?:\/\/(?:www\.)?[-a-zA-Z0-9@:%._\+~#=]{1,256}\.[a-zA-Z0-9()]{1,6}\b(?:&amp;|[-a-zA-Z0-9()@:%_\+.~#?&//=])*/g;
    // Improved YouTube regex to catch shorts, embed, and various watch formats
    const ytRegex = /(?:youtu\.be\/|youtube\.com\/(?:embed\/|v\/|shorts\/|watch\?v=|watch\?.+&v=))([\w-]{11})/i;
    const tiktokFullRegex = /tiktok\.com\/@[\w.-]+\/video\/(\d+)/i;
    const tiktokShortRegex = /(?:vm\.tiktok\.com\/?|vt\.tiktok\.com\/?|tiktok\.com\/t\/)([\w-]+)/i;
    const igRegex = /instagram\.com\/(?:p|reel)\/([a-zA-Z0-9_-]+)/i;
    const imgRegex = /\.(jpeg|jpg|gif|png|webp|svg|bmp)(?:\/[^?#.]*)?(?:\?.*)?$/i;

    let youtubeId = null;
    let youtubeIsShort = false;
    let tiktokId = null;
    let tiktokShort = false; // New flag for mobile links
    let instagramId = null;
    let imageUrls = [];
    let joinChatIds = [];
    const candidatePreviewTokens = [];

    const unescapeMatchedUrl = (escapedUrl) => String(escapedUrl || '')
        .replace(/&amp;/g, '&')
        .replace(/&#39;/g, "'")
        .replace(/&quot;/g, '"');

    const isOrionInternalAttachmentUrl = (rawUrl) => /drive\.google\.com|docs\.google\.com|googleusercontent\.com|orion-fcm-worker\.gaim\.workers\.dev/i.test(rawUrl);

    const protectedHtmlTokens = [];
    const protectHtml = (snippet) => {
        const idx = protectedHtmlTokens.length;
        protectedHtmlTokens.push(snippet);
        return `ORIONHTMLTOK${tokenNonce}N${idx}END`;
    };

    // 2. Linkify URLs & protect generated <a> tags before markdown/spoiler passes
    let html = escaped.replace(urlRegex, (url) => {
        const inviteCode = window.extractOrionInviteCode(url);
        if (inviteCode) {
            if (!joinChatIds.includes(inviteCode)) joinChatIds.push(inviteCode);
            return ""; // Hide raw invite URL to show Group Invite Card instead
        }

        const ytMatch = url.match(ytRegex); 
        if (ytMatch) {
            if (!youtubeId) {
                youtubeId = ytMatch[1];
                youtubeIsShort = /youtube\.com\/shorts\//i.test(url);
            }
            return protectHtml(`<a href="${url}" target="_blank" rel="noopener noreferrer" class="chat-link-inline" onclick="event.stopPropagation()">${url}</a>`);
        }

        const ttFullMatch = url.match(tiktokFullRegex);
        if (ttFullMatch) {
            if (!tiktokId) tiktokId = ttFullMatch[1];
            return protectHtml(`<a href="${url}" target="_blank" rel="noopener noreferrer" class="chat-link-inline" onclick="event.stopPropagation()">${url}</a>`);
        }

        const ttShortMatch = url.match(tiktokShortRegex);
        if (ttShortMatch) {
            tiktokShort = true;
            return protectHtml(`<a href="${url}" target="_blank" rel="noopener noreferrer" class="chat-link-inline" onclick="event.stopPropagation()">${url}</a>`);
        }

        const igMatch = url.match(igRegex);
        if (igMatch) {
            if (!instagramId) instagramId = igMatch[1];
            return protectHtml(`<a href="${url}" target="_blank" rel="noopener noreferrer" class="chat-link-inline" onclick="event.stopPropagation()">${url}</a>`);
        }

        const isDriveImage = /drive\.google\.com\/(?:file\/d\/|uc\?|open\?|thumbnail\?)|googleusercontent\.com/i.test(url);
        if (imgRegex.test(url) || isDriveImage) {
            imageUrls.push(url);
            return ""; // Hide the link text as requested
        }

        const tok = protectHtml(`<a href="${url}" target="_blank" rel="noopener noreferrer" class="chat-link-inline" onclick="event.stopPropagation()">${url}</a>`);
        const rawCandidate = unescapeMatchedUrl(url);
        if (!isOrionInternalAttachmentUrl(rawCandidate)) {
            candidatePreviewTokens.push({ tok, url: rawCandidate });
        }
        return tok;
    });

    // Client-Side Parser for [UPDATE_VERSION:x.x.x]
    html = html.replace(/\[UPDATE_VERSION:([0-9\.]+)\]/g, (match, version) => {
        return protectHtml(`<div class="channel-update-card"><span class="update-badge">v${version} Available</span><button type="button" class="channel-install-btn" onclick="window.triggerOtaUpdate('${version}')">⚡ Install Update & Reload</button></div>`);
    });

    // 3. Inline Markdown (**bold**, ~~strike~~, __underline__, *italic*) and ||spoiler|| tags
    const applyInlineMarkdown = (segment) => {
        let out = segment;
        out = out.replace(/\*\*([^\s*](?:[\s\S]*?[^\s*])?)\*\*/g, '<strong>$1</strong>');
        out = out.replace(/~~([^\s~](?:[\s\S]*?[^\s~])?)~~/g, '<del>$1</del>');
        out = out.replace(/(^|[^\w_])__([^\s_](?:[\s\S]*?[^\s_])?)__(?=$|[^\w_])/g, '$1<u>$2</u>');
        out = out.replace(/(^|[^\w*])\*([^\s*](?:[^\n*]*?[^\s*])?)\*(?=$|[^\w*])/g, '$1<em>$2</em>');
        return out;
    };

    // Parse spoilers first and protect each spoiler wrapper so outer bold/italic never overlaps tags
    html = html.replace(/\|\|((?:(?!\|\|)[\s\S])+?)\|\|/g, (match, inner) => {
        if (!inner || !inner.trim()) return match;
        const formattedInner = applyInlineMarkdown(inner);
        return protectHtml(`<span class="orion-spoiler" role="button" tabindex="0" aria-label="Reveal spoiler">${formattedInner}</span>`);
    });

    // Only collect preview URLs that appear outside spoilers so hidden links never leak in preview cards
    const previewUrls = [];
    for (const item of candidatePreviewTokens) {
        if (html.includes(item.tok) && !previewUrls.includes(item.url)) {
            previewUrls.push(item.url);
        }
    }

    html = applyInlineMarkdown(html);

    // 4. Restore protected HTML (<a>, update cards, spoilers) including nested tokens
    if (protectedHtmlTokens.length > 0) {
        const restoreHtmlRx = new RegExp(`ORIONHTMLTOK${tokenNonce}N(\\d+)END`, 'g');
        let passes = 0;
        while (restoreHtmlRx.test(html) && passes < 4) {
            restoreHtmlRx.lastIndex = 0;
            html = html.replace(restoreHtmlRx, (_, idxStr) => protectedHtmlTokens[Number(idxStr)] || '');
            restoreHtmlRx.lastIndex = 0;
            passes++;
        }
    }

    // 5. Restore inline code spans last (after markdown/spoilers, before mention pass runs later)
    if (inlineCodeTokens.length > 0) {
        const restoreCodeRx = new RegExp(`ORIONCODETOK${tokenNonce}N(\\d+)END`, 'g');
        html = html.replace(restoreCodeRx, (_, idxStr) => inlineCodeTokens[Number(idxStr)] || '');
    }

    if (countdownCards.length > 0) {
        const restoreRegex = new RegExp(`ORIONCDTOKEN${countdownNonce}N(\\d+)END`, 'g');
        html = html.replace(restoreRegex, (_, idxStr) => countdownCards[Number(idxStr)] || '');
    }

    return { html: html.trim(), youtubeId, youtubeIsShort, tiktokId, tiktokShort, instagramId, imageUrls, joinChatIds, previewUrls };
}

function getPollTotalVotes(pollData) {
    return Object.values(pollData?.options || {}).reduce((sum, opt) => {
        return sum + (opt?.votes ? Object.keys(opt.votes).length : 0);
    }, 0);
}

function buildPollOptionInnerHtml(opt, percent, hasVoted) {
    return `
        <div class="orion-poll-bar" style="width: ${percent}%;"></div>
        <div class="orion-poll-option-content">
            <span class="orion-poll-label">
                ${hasVoted ? '<span class="orion-poll-check" aria-hidden="true">✓</span>' : ''}
                <span>${escapeHTML(opt?.text || '')}</span>
            </span>
            <span class="orion-poll-pct">${percent}%</span>
        </div>
    `;
}

export function createPollCardElement(messageId, pollData) {
    const totalVotes = getPollTotalVotes(pollData);
    const card = document.createElement('div');
    card.className = 'orion-poll-card orion-embed-card is-poll';

    const pollIconSvg = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>';
    const header = document.createElement('div');
    header.className = 'orion-poll-header';
    header.innerHTML = `
        <span class="orion-embed-title-group"><span class="orion-ui-icon">${pollIconSvg}</span><span class="orion-poll-badge">Poll</span></span>
        <span class="orion-poll-total orion-embed-status-pill is-open">${totalVotes} ${totalVotes === 1 ? 'vote' : 'votes'}</span>
    `;
    card.appendChild(header);

    const question = document.createElement('div');
    question.className = 'orion-poll-question';
    question.textContent = pollData?.question || '';
    card.appendChild(question);

    const optionsWrap = document.createElement('div');
    optionsWrap.className = 'orion-poll-options';

    (pollData?.options || []).forEach((opt, idx) => {
        const voteCount = opt?.votes ? Object.keys(opt.votes).length : 0;
        const percent = totalVotes > 0 ? Math.round((voteCount / totalVotes) * 100) : 0;
        const hasVoted = Boolean(opt?.votes && opt.votes[auth.currentUser?.uid]);

        const optBtn = document.createElement('button');
        optBtn.type = 'button';
        optBtn.className = hasVoted ? 'orion-poll-option voted' : 'orion-poll-option';
        optBtn.innerHTML = buildPollOptionInnerHtml(opt, percent, hasVoted);
        optBtn.onclick = (e) => {
            e.stopPropagation();
            togglePollVote(messageId, idx);
        };
        optionsWrap.appendChild(optBtn);
    });
    card.appendChild(optionsWrap);

    const footer = document.createElement('div');
    footer.className = 'orion-poll-footer';
    const viewResultsBtn = document.createElement('button');
    viewResultsBtn.type = 'button';
    viewResultsBtn.className = 'orion-poll-results-btn';
    viewResultsBtn.textContent = 'View Results';
    viewResultsBtn.onclick = (e) => {
        e.stopPropagation();
        openPollResultsModal(messageId, pollData);
    };
    footer.appendChild(viewResultsBtn);
    card.appendChild(footer);

    return card;
}

export function patchPollCardInPlace(card, messageId, pollData) {
    if (!card || !pollData) return;
    const totalVotes = getPollTotalVotes(pollData);

    const totalEl = card.querySelector('.orion-poll-total');
    if (totalEl) {
        totalEl.textContent = `${totalVotes} ${totalVotes === 1 ? 'vote' : 'votes'}`;
    }

    const questionEl = card.querySelector('.orion-poll-question');
    if (questionEl) {
        questionEl.textContent = pollData.question || '';
        if (window.twemoji) twemoji.parse(questionEl);
    }

    const optionBtns = card.querySelectorAll('.orion-poll-option');
    const optionsList = pollData.options || [];

    if (optionBtns.length !== optionsList.length) {
        card.replaceWith(createPollCardElement(messageId, pollData));
        return;
    }

    optionsList.forEach((opt, idx) => {
        const optBtn = optionBtns[idx];
        const voteCount = opt?.votes ? Object.keys(opt.votes).length : 0;
        const percent = totalVotes > 0 ? Math.round((voteCount / totalVotes) * 100) : 0;
        const hasVoted = Boolean(opt?.votes && opt.votes[auth.currentUser?.uid]);

        optBtn.classList.toggle('voted', hasVoted);

        const barEl = optBtn.querySelector('.orion-poll-bar');
        if (barEl) barEl.style.width = `${percent}%`;

        const labelEl = optBtn.querySelector('.orion-poll-label');
        if (labelEl) {
            labelEl.innerHTML = `${hasVoted ? '<span class="orion-poll-check" aria-hidden="true">✓</span>' : ''}<span>${escapeHTML(opt?.text || '')}</span>`;
            if (window.twemoji) twemoji.parse(labelEl);
        }

        const pctEl = optBtn.querySelector('.orion-poll-pct');
        if (pctEl) pctEl.textContent = `${percent}%`;

        optBtn.onclick = (e) => {
            e.stopPropagation();
            togglePollVote(messageId, idx);
        };
    });

    const viewResultsBtn = card.querySelector('.orion-poll-results-btn');
    if (viewResultsBtn) {
        viewResultsBtn.onclick = (e) => {
            e.stopPropagation();
            openPollResultsModal(messageId, pollData);
        };
    }
}

export function populatePollMessageElement(wrap, msg, isConsecutive, messageId, isMe, isUserMentioned) {
    wrap.className = (isMe ? 'msg-wrapper sent' : 'msg-wrapper rcv') + ' poll-msg';
    if (isConsecutive) wrap.classList.add('consecutive');
    if (isUserMentioned) wrap.classList.add('user-mentioned');

    const bubble = document.createElement('div');
    bubble.className = 'msg-bubble poll-bubble';
    bubble.dataset.messageId = messageId;
    bubble.dataset.senderName = msg.sender_name || (isMe ? (auth.currentUser?.displayName || 'You') : 'User');
    bubble._replyData = {
        messageId,
        text: msg.poll?.question ? `[Poll: ${msg.poll.question}]` : '[Poll]',
        senderName: msg.sender_name || (isMe ? (auth.currentUser?.displayName || 'You') : 'User')
    };

    bubble.appendChild(createPollCardElement(messageId, msg.poll));
    attachTouchQuickActionsToggle(bubble, wrap);

    const senderUid = msg.sender_id || msg.sender || msg.senderId || '';
    assembleMessageWrapper(wrap, {
        messageId,
        msg,
        senderUid,
        isMe,
        isSystem: false,
        bubble
    });

    if (window.twemoji) twemoji.parse(wrap);
    return wrap;
}

async function openPollResultsModal(messageId, pollData) {
    const modal = document.getElementById('poll-results-modal');
    const questionElem = document.getElementById('poll-results-question');
    const totalBadge = document.getElementById('poll-results-total-badge');
    const optionsContainer = document.getElementById('poll-results-options-container');

    if (!modal || !questionElem || !optionsContainer) {
        console.error("Poll results modal elements not found.");
        return;
    }

    let resolvedPoll = window.chatMessageCache?.get(orionState.currentChatId)?.messages?.get(messageId)?.poll || pollData;
    if (orionState.currentChatId && messageId) {
        try {
            const msgBasePath = getChatMessagesBasePath(orionState.currentChatId);
    if (!msgBasePath) return;
    const liveSnap = await get(ref(db, `${msgBasePath}/${messageId}`));
            if (liveSnap.exists()) {
                const liveMsg = liveSnap.val();
                if (liveMsg) {
                    const cacheEntry = window.chatMessageCache?.get(orionState.currentChatId);
                    if (cacheEntry?.messages) {
                        cacheEntry.messages.set(messageId, liveMsg);
                    }
                    if (liveMsg.poll) {
                        resolvedPoll = liveMsg.poll;
                        window.patchPollElementInPlace(messageId, liveMsg);
                    }
                }
            }
        } catch (_) {}
    }
    if (!resolvedPoll) return;

    const totalVotes = getPollTotalVotes(resolvedPoll);
    questionElem.textContent = resolvedPoll?.question || '';
    if (totalBadge) {
        totalBadge.textContent = `${totalVotes} total ${totalVotes === 1 ? 'vote' : 'votes'}`;
    }
    optionsContainer.innerHTML = '';

    const allVoterUids = new Set();
    Object.values(resolvedPoll?.options || {}).forEach(opt => {
        if (opt?.votes) {
            Object.keys(opt.votes).forEach(uid => allVoterUids.add(uid));
        }
    });

    // Resolve all voter names and avatars in parallel
    const voterProfilesMap = new Map();
    await Promise.all(Array.from(allVoterUids).map(async (uid) => {
        const cachedName = currentChatMemberNames.get(uid);
        const cachedPic = currentChatMemberPics.get(uid);
        if (cachedName && cachedPic !== undefined) {
            voterProfilesMap.set(uid, { name: cachedName, pic: cachedPic });
            return;
        }
        try {
            const uSnap = await get(ref(db, `users/${uid}`));
            const uData = uSnap.val() || {};
            const name = cachedName || getDisplayName(uData) || 'Unknown User';
            const pic = cachedPic || uData.profilePic || '';
            currentChatMemberNames.set(uid, name);
            if (typeof window.scheduleMentionRefresh === 'function') window.scheduleMentionRefresh();
            if (pic) currentChatMemberPics.set(uid, pic);
            voterProfilesMap.set(uid, { name, pic });
        } catch (_) {
            voterProfilesMap.set(uid, { name: cachedName || 'Unknown User', pic: cachedPic || '' });
        }
    }));

    Object.values(resolvedPoll?.options || {}).forEach((opt) => {
        const voterUids = opt?.votes ? Object.keys(opt.votes) : [];
        const voteCount = voterUids.length;
        const percent = totalVotes > 0 ? Math.round((voteCount / totalVotes) * 100) : 0;

        const group = document.createElement('div');
        group.className = 'poll-result-group';

        const topRow = document.createElement('div');
        topRow.className = 'poll-result-top';
        topRow.innerHTML = `
            <span class="poll-result-option-label">${escapeHTML(opt?.text || '')}</span>
            <span class="poll-result-stat">${voteCount} ${voteCount === 1 ? 'vote' : 'votes'} · ${percent}%</span>
        `;
        group.appendChild(topRow);

        const track = document.createElement('div');
        track.className = 'poll-result-track';
        track.innerHTML = `<div class="poll-result-fill" style="width: ${percent}%;"></div>`;
        group.appendChild(track);

        const chipsWrap = document.createElement('div');
        chipsWrap.className = 'poll-voter-chips';

        if (voterUids.length > 0) {
            voterUids.forEach((uid) => {
                const profile = voterProfilesMap.get(uid) || { name: 'Unknown User', pic: '' };
                const truncatedName = String(profile.name || 'Unknown User').substring(0, 15);
                const initial = truncatedName.trim().charAt(0).toUpperCase() || '?';

                const chip = document.createElement('span');
                chip.className = 'poll-voter-chip';

                if (profile.pic) {
                    const img = document.createElement('img');
                    img.src = profile.pic;
                    img.alt = truncatedName;
                    img.className = 'poll-voter-avatar';
                    img.loading = 'lazy';
                    chip.appendChild(img);
                } else {
                    const fallback = document.createElement('span');
                    fallback.className = 'poll-voter-avatar-fallback';
                    fallback.textContent = initial;
                    chip.appendChild(fallback);
                }

                const nameSpan = document.createElement('span');
                nameSpan.className = 'poll-voter-name';
                nameSpan.textContent = truncatedName;
                chip.appendChild(nameSpan);

                chipsWrap.appendChild(chip);
            });
        } else {
            const noVotes = document.createElement('span');
            noVotes.className = 'poll-no-votes';
            noVotes.textContent = 'No votes yet';
            chipsWrap.appendChild(noVotes);
        }

        group.appendChild(chipsWrap);
        optionsContainer.appendChild(group);
    });

    if (window.twemoji) {
        twemoji.parse(questionElem);
        twemoji.parse(optionsContainer);
    }

    if (typeof openAnimatedModal === 'function') {
        openAnimatedModal(modal);
    } else {
        modal.style.display = 'flex';
    }
}

document.getElementById('close-poll-results-modal').onclick = () => {
    closeAnimatedModal(document.getElementById('poll-results-modal'));
};

async function togglePollVote(messageId, optionIndex) {
    const targetChatId = orionState.currentChatId;
    if (!targetChatId || !auth.currentUser) return;
    const myUid = auth.currentUser.uid;
    const msgBasePath = getChatMessagesBasePath(targetChatId, myUid);
    if (!msgBasePath) return;
    const optionsRef = ref(db, `${msgBasePath}/${messageId}/poll/options`);

    const snap = await get(optionsRef);
    const rawOptions = snap.val();
    if (!rawOptions) return;

    const updates = {};
    const optEntries = Array.isArray(rawOptions)
        ? rawOptions.map((opt, idx) => [idx, opt])
        : Object.entries(rawOptions);
    const nextOptions = Array.isArray(rawOptions)
        ? rawOptions.map(o => ({ ...o, votes: { ...(o?.votes || {}) } }))
        : { ...rawOptions };

    optEntries.forEach(([key, opt]) => {
        const idx = Number(key);
        const currentlyVoted = Boolean(opt?.votes && opt.votes[myUid]);
        if (idx === optionIndex) {
            updates[`${key}/votes/${myUid}`] = currentlyVoted ? null : true;
            if (!nextOptions[key]) nextOptions[key] = { ...opt, votes: {} };
            nextOptions[key].votes = { ...(nextOptions[key].votes || {}) };
            if (currentlyVoted) delete nextOptions[key].votes[myUid];
            else nextOptions[key].votes[myUid] = true;
        } else {
            updates[`${key}/votes/${myUid}`] = null;
            if (nextOptions[key]?.votes) {
                nextOptions[key].votes = { ...nextOptions[key].votes };
                delete nextOptions[key].votes[myUid];
            }
        }
    });

    const cacheEntry = window.chatMessageCache.get(targetChatId);
    const cachedMsg = cacheEntry?.messages?.get(messageId);
    if (cachedMsg && orionState.currentChatId === targetChatId) {
        const optimisticMsg = {
            ...cachedMsg,
            poll: { ...(cachedMsg.poll || {}), options: nextOptions }
        };
        cacheEntry.messages.set(messageId, optimisticMsg);
        window.patchPollElementInPlace(messageId, optimisticMsg);
    }

    await update(optionsRef, updates);

    try {
        const updatedSnap = await get(ref(db, `${msgBasePath}/${messageId}`));
        if (updatedSnap.exists() && orionState.currentChatId === targetChatId) {
            const updatedData = updatedSnap.val();
            if (cacheEntry?.messages) {
                cacheEntry.messages.set(messageId, updatedData);
            }
            window.patchPollElementInPlace(messageId, updatedData);
        }
    } catch (_) {}
}

export function populateStickerMessageElement(wrap, msg, isConsecutive, messageId, isMe, isUserMentioned, options = {}) {
    const cont = document.getElementById('messages-container');

    wrap.className = (isMe ? 'msg-wrapper sent' : 'msg-wrapper rcv') + ' sticker-msg has-media';
    if (isConsecutive) wrap.classList.add('consecutive');
    if (isUserMentioned) wrap.classList.add('user-mentioned');
    if (options?.eagerMedia) wrap.classList.add('is-recent-msg');

    const bubble = document.createElement('div');
    bubble.className = 'msg-bubble sticker-bubble';
    bubble.dataset.messageId = messageId;
    bubble.dataset.senderName = msg.sender_name || (isMe ? (auth.currentUser?.displayName || 'You') : 'User');
    bubble._replyData = {
        messageId,
        text: '[Sticker]',
        senderName: msg.sender_name || (isMe ? (auth.currentUser?.displayName || 'You') : 'User')
    };

    if (msg.forwarded) {
        const fwdTag = document.createElement('div');
        fwdTag.className = 'orion-forwarded-tag';
        fwdTag.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 14 20 9 15 4"/><path d="M4 20v-7a4 4 0 0 1 4-4h12"/></svg><span>Forwarded</span>`;
        bubble.appendChild(fwdTag);
    }

    const renderStickerContent = (stickerMeta) => {
        const resolvedRaw = msg.stickerUrl || stickerMeta?.url || stickerMeta?.storagePath || '';
        if (resolvedRaw) {
            const isAnimatedGif = Boolean(
                msg.stickerIsGif ||
                stickerMeta?.isGif ||
                /\.gif(?:[?#]|$)/i.test(resolvedRaw)
            );
            const stickerUrl = isAnimatedGif
                ? window.toDisplayableDriveImageUrl(resolvedRaw)
                : window.toDisplayableDriveImageUrl(resolvedRaw, 420);
            const stickerImg = document.createElement('img');
            stickerImg.src = stickerUrl;
            stickerImg.alt = getStickerDisplayName(stickerMeta);
            stickerImg.className = 'chat-sticker sticker-img';
            stickerImg.loading = options?.eagerMedia ? 'eager' : 'lazy';
            stickerImg.decoding = 'async';
            stickerImg.referrerPolicy = 'no-referrer';
            stickerImg.setAttribute('referrerpolicy', 'no-referrer');
            const snapOnStickerLoad = () => {
                stickerImg.classList.add('sticker-loaded');
                const liveCont = document.getElementById('messages-container') || cont;
                if (liveCont && window.isOrionInitialPinActive?.()) {
                    liveCont.scrollTop = liveCont.scrollHeight;
                }
            };
            stickerImg.addEventListener('load', snapOnStickerLoad, { once: true });
            stickerImg.onerror = () => {
                if (!stickerImg.dataset.driveFallbackTried) {
                    window.handleDriveImgError(stickerImg, resolvedRaw, isAnimatedGif ? null : 420);
                }
                stickerImg.classList.add('sticker-loaded');
            };
            if (stickerImg.complete && stickerImg.naturalWidth > 0) {
                snapOnStickerLoad();
            }
            stickerImg.onclick = (e) => {
                e.stopPropagation();
                openStickerPackPreview(msg.stickerId, msg.packId || stickerMeta?.packId || null, resolvedRaw);
            };
            const fwdEl = bubble.querySelector('.orion-forwarded-tag');
            bubble.insertBefore(stickerImg, fwdEl ? fwdEl.nextSibling : bubble.firstChild);
        } else {
            const fallback = document.createElement('span');
            fallback.innerText = "[Sticker not found]";
            const fwdEl = bubble.querySelector('.orion-forwarded-tag');
            bubble.insertBefore(fallback, fwdEl ? fwdEl.nextSibling : bubble.firstChild);
        }
    };

    if (msg.stickerUrl || stickerMetadataCache.has(msg.stickerId)) {
        renderStickerContent(stickerMetadataCache.get(msg.stickerId) || null);
    } else if (msg.packId) {
        get(ref(db, `sticker_packs/${msg.packId}/stickers/${msg.stickerId}`)).then(snap => {
            const s = snap.val() || null;
            if (s && s.url) {
                const meta = { stickerId: msg.stickerId, packId: msg.packId, url: s.url, storagePath: s.url, thumbnailStoragePath: s.url };
                stickerMetadataCache.set(msg.stickerId, meta);
                if (wrap.isConnected) renderStickerContent(meta);
            } else {
                if (wrap.isConnected) renderStickerContent(null);
            }
        }).catch(() => {
            if (wrap.isConnected) renderStickerContent(null);
        });
    } else {
        get(ref(db, `sticker_metadata/${msg.stickerId}`)).then(snap => {
            const meta = snap.val() || null;
            if (meta) stickerMetadataCache.set(msg.stickerId, meta);
            if (wrap.isConnected) renderStickerContent(meta);
        }).catch(() => {
            if (wrap.isConnected) renderStickerContent(null);
        });
    }

    if ((msg.sender_id || msg.sender) !== 'system' && msg.type !== 'system') {
        attachTouchQuickActionsToggle(bubble, wrap);
    }
    syncReactionsContainerInPlace(bubble, messageId, msg.reactions);

    const senderUid = msg.sender_id || msg.sender || msg.senderId || '';
    const isSystem = senderUid === 'system' || msg.type === 'system';
    assembleMessageWrapper(wrap, {
        messageId,
        msg,
        senderUid,
        isMe,
        isSystem,
        bubble
    });
    if (window.twemoji) twemoji.parse(wrap);
    return wrap;
}

setupInputAreaListeners();

function setupInputAreaListeners() {
    const addPollOptionBtn = document.getElementById('add-poll-option-btn');
    const closePollModal = document.getElementById('close-poll-modal');
    const confirmPollBtn = document.getElementById('confirm-poll-btn');
    const pollModal = document.getElementById('poll-modal');
    const pollQuestionInput = document.getElementById('poll-question');
    const pollOptionsContainer = document.getElementById('poll-options-container');

    const selectFlagGame = document.getElementById('select-flag-game');
    if (selectFlagGame) {
        selectFlagGame.onclick = () => {
            closeAnimatedModal(document.getElementById('games-library-modal'));
            setupGameLobby('flags');
        };
    }

    const selectWordleGame = document.getElementById('select-wordle-game');
    if (selectWordleGame) {
        selectWordleGame.onclick = () => {
            closeAnimatedModal(document.getElementById('games-library-modal'));
            setupGameLobby('wordle');
        };
    }

    const selectDoodleGame = document.getElementById('select-doodle-game');
    if (selectDoodleGame) {
        selectDoodleGame.onclick = () => {
            closeAnimatedModal(document.getElementById('games-library-modal'));
            setupGameLobby('doodle');
        };
    }

    const selectSpyGame = document.getElementById('select-spy-game');
    if (selectSpyGame) {
        selectSpyGame.onclick = () => {
            closeAnimatedModal(document.getElementById('games-library-modal'));
            setupGameLobby('spy');
        };
    }

    const syncUnoBetaCardVisibility = () => {
        const unoCard = document.getElementById('select-uno-game');
        if (unoCard) {
            unoCard.style.display = 'flex';
        }
        const unoLbPill = document.getElementById('orion-lb-uno-pill');
        if (unoLbPill) {
            unoLbPill.style.display = '';
        }
    };
    window.syncUnoBetaCardVisibility = syncUnoBetaCardVisibility;
    syncUnoBetaCardVisibility();

    const selectUnoGame = document.getElementById('select-uno-game');
    if (selectUnoGame) {
        selectUnoGame.onclick = () => {
            closeAnimatedModal(document.getElementById('games-library-modal'));
            setupGameLobby('uno');
        };
    }

    const selectMonopolyGame = document.getElementById('select-monopoly-game');
    if (selectMonopolyGame) {
        selectMonopolyGame.onclick = () => {
            closeAnimatedModal(document.getElementById('games-library-modal'));
            setupGameLobby('monopoly');
        };
    }
    window.setupGameLobby = setupGameLobby;

    const cancelGameBtn = document.getElementById('cancel-game-btn');
    if (cancelGameBtn) {
        cancelGameBtn.onclick = async () => {
            if (orionState.lobbyGameUnsub) {
                orionState.lobbyGameUnsub();
                orionState.lobbyGameUnsub = null;
            }
            orionState.gameStartedLocally = false;
            closeAnimatedModal(document.getElementById('flag-game-lobby-modal'));
            const targetChatId = orionState.activeGameChatId || orionState.currentChatId;
            const targetGameId = orionState.activeGameId;
            window.Orion?.clearActiveGameSession?.(targetGameId);
            orionState.activeGameId = null;
            orionState.activeGameChatId = null;
            if (targetChatId && targetGameId && auth.currentUser) {
                const myUid = auth.currentUser.uid;
                const pRef = ref(db, `games/${targetChatId}/${targetGameId}/players/${myUid}`);
                if (orionState.activeLobbyPlayerRef) {
                    try { await onDisconnect(orionState.activeLobbyPlayerRef).cancel(); } catch (_) {}
                    orionState.activeLobbyPlayerRef = null;
                } else {
                    try { await onDisconnect(pRef).cancel(); } catch (_) {}
                }
                const gSnap = await get(ref(db, `games/${targetChatId}/${targetGameId}`));
                const gVal = gSnap.val();
                if (gVal && gVal.status === 'lobby' && !gVal.rosterLocked) {
                    await remove(pRef);

                    // Track empty lobbies for 5-min closure or transfer host to next remaining player
                    const pSnap = await get(ref(db, `games/${targetChatId}/${targetGameId}/players`));
                    const remainingPlayers = pSnap.exists() ? (pSnap.val() || {}) : {};
                    if (Object.keys(remainingPlayers).length === 0) {
                        await update(ref(db, `games/${targetChatId}/${targetGameId}`), { emptySince: serverTimestamp() });
                    } else if (getSpyHostUid(gVal) === myUid) {
                        const nextHostUid = pickNextLobbyHostUid(remainingPlayers);
                        if (nextHostUid) {
                            await update(ref(db, `games/${targetChatId}/${targetGameId}`), {
                                host: nextHostUid,
                                hostId: nextHostUid,
                                hostUid: nextHostUid
                            });
                        }
                    }
                }
            }
        };
    }

    if (addPollOptionBtn) {
        addPollOptionBtn.onclick = () => {
            if (pollOptionsContainer) {
                const count = pollOptionsContainer.querySelectorAll('input').length;
                if (count >= 10) return; // Limit options
                const input = document.createElement('input');
                input.type = 'text';
                input.className = 'poll-option-input';
                input.placeholder = `Option ${count + 1}`;
                input.style.marginTop = '8px';
                pollOptionsContainer.appendChild(input);
            }
        };
    } else {
        console.error("Element with ID 'add-poll-option-btn' not found.");
    }

    if (closePollModal) {
        closePollModal.onclick = () => {
            closeAnimatedModal(document.getElementById('poll-modal'));
        };
    } else {
        console.error("Element with ID 'close-poll-modal' not found.");
    }

    if (confirmPollBtn) {
        confirmPollBtn.onclick = async () => {
            const question = pollQuestionInput ? pollQuestionInput.value.trim() : '';
            const optionInputs = pollOptionsContainer ? pollOptionsContainer.querySelectorAll('.poll-option-input') : [];
            const options = Array.from(optionInputs).map(i => i.value.trim()).filter(v => v !== "");

            if (!question || options.length < 2) {
                showNotification("Please enter a question and at least 2 options.", "info");
                return;
            }

            if (!orionState.currentChatId || !auth.currentUser) {
                showNotification("Please select a chat and be logged in to create a poll.", "error");
                return;
            }

            const pollBasePath = getChatMessagesBasePath(orionState.currentChatId);
            if (!pollBasePath) return;
            const mKey = push(ref(db, pollBasePath)).key;
            const senderName = document.getElementById('current-user-name').innerText;
            const updates = {};

            updates[`/${pollBasePath}/${mKey}`] = {
                sender_id: auth.currentUser.uid,
                sender_name: senderName,
                text: `[Poll] ${question}`,
                timestamp: typeof window.getServerTime === 'function' ? window.getServerTime() : Date.now(),
                createdAt: serverTimestamp(),
                poll: { question: question, options: options.map(t => ({ text: t })) }
            };
            if (orionState.currentChatId !== BUG_REPORTS_CHANNEL_ID) {
                updates[`/chats/${orionState.currentChatId}/last_message`] = `Poll: ${question}`;
                updates[`/chats/${orionState.currentChatId}/timestamp`] = serverTimestamp();
            }

            await update(ref(db), updates);
            closeAnimatedModal(document.getElementById('poll-modal'));
        };
    } else {
        console.error("Element with ID 'confirm-poll-btn' not found.");
    }
}

function closeCameraModePopover() {
    const camPopover = document.getElementById('camera-mode-popover');
    if (!camPopover) return;
    camPopover.classList.remove('is-open');
    camPopover.style.display = 'none';
    window.Orion?.hideMobileSheetBackdrop?.('camera-mode-popover');
    window.Orion?.restoreFromBodyMobileSheet?.(camPopover);
}

window.closeCameraModePopover = closeCameraModePopover;

window.closePlusMenu = function() {
    const plusMenu = document.getElementById('plus-menu');
    if (!plusMenu) return;
    plusMenu.classList.remove('is-open');
    plusMenu.style.display = 'none';
    plusMenu.classList.add('hidden');
    window.Orion?.hideMobileSheetBackdrop?.('plus-menu');
    window.Orion?.restoreFromBodyMobileSheet?.(plusMenu);
};

document.addEventListener('click', (e) => {
    // 1. Toggle the Paperclip / Plus Menu
    const plusBtnClick = e.target.closest('#plus-btn') || e.target.closest('#o2-action-plus');
    const plusMenu = document.getElementById('plus-menu');

    if (plusBtnClick) {
        e.stopPropagation(); // Stop global click from immediately hiding it
        if (plusMenu) {
            const isOpening = plusMenu.style.display === 'none' || plusMenu.classList.contains('hidden');
            if (isOpening) {
                window.Orion?.closeAllMobileOverlays?.('plus-menu');
                const isMobile = window.innerWidth <= 768;
                if (isMobile) {
                    if (typeof Orion.fn?.dismissKeyboard === 'function') Orion.fn.dismissKeyboard();
                    window.Orion?.portalToBodyForMobileSheet?.(plusMenu);
                    window.Orion?.ensureSheetDragHandle?.(plusMenu);
                    plusMenu.classList.add('orion-mobile-sheet');
                    plusMenu.classList.remove('is-open');
                    window.Orion?.showMobileSheetBackdrop?.('plus-menu', window.closePlusMenu);
                    window.Orion?.attachMobileSheetSwipeDismiss?.(plusMenu, window.closePlusMenu, plusMenu);
                    window.Orion?.pushMobileNavState?.('plus-menu');
                } else {
                    window.Orion?.restoreFromBodyMobileSheet?.(plusMenu);
                }
                plusMenu.classList.remove('hidden');
                plusMenu.style.display = 'flex';
                plusMenu.scrollTop = 0;
                if (isMobile) {
                    requestAnimationFrame(() => {
                        if (plusMenu.style.display !== 'none') plusMenu.classList.add('is-open');
                    });
                }
                orionState.activeReactionMessageId = null;
            } else {
                window.closePlusMenu();
            }
        }
        return;
    }

    // 2. Handle Menu Options dynamically
    if (e.target.closest('#camera-option-btn')) {
        e.stopPropagation();
        window.closePlusMenu();
        triggerCameraCapture();
        return;
    }

    if (e.target.closest('#dictate-option-btn')) {
        e.stopPropagation();
        window.closePlusMenu();
        if (typeof window.toggleOrionDictation === 'function') {
            window.toggleOrionDictation();
        }
        return;
    }

    if (e.target.closest('#voice-note-option-btn')) {
        e.stopPropagation();
        window.closePlusMenu();
        if (typeof window.startOrionVoiceNote === 'function') {
            window.startOrionVoiceNote();
        }
        return;
    }

    if (e.target.closest('#location-option-btn')) {
        e.stopPropagation();
        window.closePlusMenu();
        if (typeof window.openOrionLocationPicker === 'function') {
            window.openOrionLocationPicker();
        }
        return;
    }

    if (e.target.closest('#camera-take-photo-btn')) {
        closeCameraModePopover();
        if (typeof window.captureNativeOrionPhoto === 'function') {
            window.captureNativeOrionPhoto().then((handled) => {
                if (!handled) document.getElementById('camera-photo-input')?.click();
            }).catch(() => document.getElementById('camera-photo-input')?.click());
        } else {
            document.getElementById('camera-photo-input')?.click();
        }
        return;
    }

    if (e.target.closest('#camera-record-video-btn')) {
        closeCameraModePopover();
        document.getElementById('camera-video-input')?.click();
        return;
    }
    
    if (e.target.closest('#upload-image-option') || e.target.closest('#upload-file-option')) {
        window.closePlusMenu();
        if (typeof window.syncFileUploadAcceptAttribute === 'function') {
            window.syncFileUploadAcceptAttribute();
        }
        document.getElementById('file-upload-input')?.click();
        return;
    }
    
    if (e.target.closest('#create-poll-option')) {
        window.closePlusMenu();
        const pollModal = document.getElementById('poll-modal');
        if (pollModal) {
            const pollQ = document.getElementById('poll-question');
            if (pollQ) pollQ.value = '';
            const pollOpts = document.getElementById('poll-options-container');
            if (pollOpts) {
                pollOpts.innerHTML = '<label>Options</label><input type="text" class="poll-option-input" placeholder="Option 1"><input type="text" class="poll-option-input" placeholder="Option 2">';
            }
            if (typeof window.openAnimatedModal === 'function') window.openAnimatedModal(pollModal);
            else pollModal.style.display = 'flex';
        }
        return;
    }

    if (e.target.closest('#quote-command-option')) {
        window.closePlusMenu();
        const msgInput = document.getElementById('message-input');
        if (msgInput) {
            const currentVal = msgInput.value || '';
            if (!/^\s*\/quote\b/i.test(currentVal)) {
                const trimmedLeft = currentVal.replace(/^\s+/, '');
                msgInput.value = trimmedLeft ? `/quote ${trimmedLeft}` : '/quote ';
            }
            const endPos = msgInput.value.length;
            try { msgInput.setSelectionRange(endPos, endPos); } catch (_) {}
            if (typeof autoResizeMessageInput === 'function') autoResizeMessageInput();
            if (typeof updateInputButtons === 'function') updateInputButtons();
            if (typeof syncComposerTypingMode === 'function') syncComposerTypingMode('input');
            if (typeof window.scheduleChatDraftSave === 'function' && orionState.currentChatId) {
                window.scheduleChatDraftSave(orionState.currentChatId, msgInput.value);
            }
            try {
                msgInput.focus({ preventScroll: true });
            } catch (_) {
                msgInput.focus();
            }
        }
        return;
    }
    
    if (e.target.closest('#open-games-option')) {
        window.closePlusMenu();
        if (!orionState.currentChatId || isSystemChannelId(orionState.currentChatId) || isSavedMessagesChatId(orionState.currentChatId)) {
            showNotification("Games are available in DMs and group chats.", "info");
            return;
        }
        window.syncUnoBetaCardVisibility?.();
        const gamesModal = document.getElementById('games-library-modal');
        if (gamesModal) {
            if (typeof window.openAnimatedModal === 'function') window.openAnimatedModal(gamesModal);
            else gamesModal.style.display = 'flex';
        }
        return;
    }

    if (e.target.closest('#countdown-option-btn')) {
        window.closePlusMenu();
        if (typeof window.toggleCountdownPickerPopover === 'function') {
            window.toggleCountdownPickerPopover(true);
        }
        return;
    }

    if (e.target.closest('#clipboard-paste-option')) {
        window.closePlusMenu();
        window.pasteLastCopiedItem();
        return;
    }

    // 3. Close menus when clicking outside
    if (!e.target.closest('#plus-menu')) {
        if (plusMenu && (plusMenu.style.display !== 'none' || !plusMenu.classList.contains('hidden'))) {
            window.closePlusMenu();
        }
    }
    if (!e.target.closest('#camera-mode-popover') && !e.target.closest('#camera-option-btn')) {
        closeCameraModePopover();
    }
});

function setupComposerCountdownPicker() {
        const triggerBtn = document.getElementById('composer-countdown-btn');
        const popover = document.getElementById('countdown-picker-popover');
        const closeBtn = document.getElementById('countdown-picker-close');
        const titleInput = document.getElementById('countdown-title-input');
        const dateOnlyBtn = document.getElementById('countdown-mode-date');
        const dateTimeBtn = document.getElementById('countdown-mode-datetime');
        const dateInput = document.getElementById('countdown-date-input');
        const timeField = document.getElementById('countdown-time-field');
        const timeInput = document.getElementById('countdown-time-input');
        const insertBtn = document.getElementById('countdown-insert-btn');
        const sendCountdownBtn = document.getElementById('countdown-send-btn');

        let activeMode = 'datetime';

        function formatLocalDateInput(d) {
            const y = d.getFullYear();
            const m = String(d.getMonth() + 1).padStart(2, '0');
            const day = String(d.getDate()).padStart(2, '0');
            return `${y}-${m}-${day}`;
        }

        function setCountdownMode(mode) {
            activeMode = mode === 'date' ? 'date' : 'datetime';
            if (dateOnlyBtn) {
                dateOnlyBtn.classList.toggle('active', activeMode === 'date');
                dateOnlyBtn.setAttribute('aria-pressed', activeMode === 'date' ? 'true' : 'false');
            }
            if (dateTimeBtn) {
                dateTimeBtn.classList.toggle('active', activeMode === 'datetime');
                dateTimeBtn.setAttribute('aria-pressed', activeMode === 'datetime' ? 'true' : 'false');
            }
            if (timeField) {
                timeField.style.display = activeMode === 'datetime' ? 'flex' : 'none';
            }
        }

        function resetCountdownDefaults() {
            const now = new Date();
            const nextHour = new Date(now.getTime() + 60 * 60 * 1000);
            nextHour.setMinutes(0, 0, 0);
            if (titleInput) titleInput.value = '';
            if (dateInput) dateInput.value = formatLocalDateInput(nextHour);
            if (timeInput) {
                timeInput.value = `${String(nextHour.getHours()).padStart(2, '0')}:00`;
            }
            setCountdownMode('datetime');
        }

        function closeCountdownPickerPopover() {
            if (popover) {
                popover.classList.remove('is-open');
                popover.style.display = 'none';
                window.Orion?.hideMobileSheetBackdrop?.('countdown-picker-popover');
                window.Orion?.restoreFromBodyMobileSheet?.(popover);
            }
            if (triggerBtn) triggerBtn.classList.remove('is-active');
        }

        function openCountdownPickerPopover(forceReset = true) {
            if (!popover) return;
            window.Orion?.closeAllMobileOverlays?.('countdown-picker-popover');
            orionState.activeReactionMessageId = null;

            if (forceReset || !dateInput?.value) {
                resetCountdownDefaults();
            }
            const isMobile = window.innerWidth <= 768;
            if (isMobile) {
                window.Orion?.portalToBodyForMobileSheet?.(popover);
                window.Orion?.ensureSheetDragHandle?.(popover);
                popover.classList.add('orion-mobile-sheet');
                popover.classList.remove('is-open');
                window.Orion?.showMobileSheetBackdrop?.('countdown-picker-popover', closeCountdownPickerPopover);
                window.Orion?.attachMobileSheetSwipeDismiss?.(popover, closeCountdownPickerPopover, popover);
                window.Orion?.pushMobileNavState?.('countdown-picker-popover');
            } else {
                window.Orion?.restoreFromBodyMobileSheet?.(popover);
            }
            popover.style.display = 'flex';
            if (isMobile) {
                requestAnimationFrame(() => {
                    if (popover.style.display !== 'none') popover.classList.add('is-open');
                });
            }
            if (triggerBtn) triggerBtn.classList.add('is-active');
        }

        function toggleCountdownPickerPopover(forceOpen = null) {
            if (!popover) return;
            const isOpen = popover.style.display !== 'none' && getComputedStyle(popover).display !== 'none';
            const shouldOpen = forceOpen === null ? !isOpen : Boolean(forceOpen);
            if (shouldOpen) {
                openCountdownPickerPopover(true);
            } else {
                closeCountdownPickerPopover();
            }
        }

        window.closeCountdownPickerPopover = closeCountdownPickerPopover;
        window.toggleCountdownPickerPopover = toggleCountdownPickerPopover;

        function buildCountdownTokenFromPicker() {
            const dateVal = dateInput ? String(dateInput.value || '').trim() : '';
            const timeVal = timeInput ? String(timeInput.value || '').trim() : '';
            const rawTitle = titleInput ? String(titleInput.value || '').replace(/[\r\n\]|]+/g, ' ').trim().slice(0, 40) : '';
            const parsed = parseCountdownToken(dateVal, activeMode === 'datetime' ? timeVal : null, rawTitle);
            if (!parsed) {
                if (typeof showNotification === 'function') {
                    showNotification(activeMode === 'datetime' ? 'Please choose a valid date and time.' : 'Please choose a valid date.', 'info');
                }
                return null;
            }
            const titleSuffix = parsed.title ? `|${parsed.title}` : '';
            return activeMode === 'datetime'
                ? `[countdown:${parsed.dateStr} ${parsed.timeStr}${titleSuffix}]`
                : `[countdown:${parsed.dateStr}${titleSuffix}]`;
        }

        triggerBtn?.addEventListener('click', (e) => {
            e.stopPropagation();
            toggleCountdownPickerPopover();
        });
        closeBtn?.addEventListener('click', (e) => {
            e.stopPropagation();
            closeCountdownPickerPopover();
        });
        dateOnlyBtn?.addEventListener('click', () => setCountdownMode('date'));
        dateTimeBtn?.addEventListener('click', () => setCountdownMode('datetime'));

        insertBtn?.addEventListener('click', () => {
            const token = buildCountdownTokenFromPicker();
            if (!token) return;
            const input = document.getElementById('message-input');
            if (input) {
                const val = input.value || '';
                const start = typeof input.selectionStart === 'number' ? input.selectionStart : val.length;
                const end = typeof input.selectionEnd === 'number' ? input.selectionEnd : val.length;
                input.value = val.slice(0, start) + token + val.slice(end);
                const nextPos = start + token.length;
                try { input.setSelectionRange(nextPos, nextPos); } catch (_) {}
                if (typeof autoResizeMessageInput === 'function') autoResizeMessageInput();
                if (typeof updateInputButtons === 'function') updateInputButtons();
                if (typeof syncComposerTypingMode === 'function') syncComposerTypingMode('input');
                input.focus();
            }
            closeCountdownPickerPopover();
        });

        sendCountdownBtn?.addEventListener('click', async () => {
            const token = buildCountdownTokenFromPicker();
            if (!token) return;
            if (!orionState.currentChatId || !auth?.currentUser) {
                if (typeof showNotification === 'function') showNotification('Please select a chat first', 'info');
                return;
            }
            closeCountdownPickerPopover();
            await sendMessage(null, { overrideText: token });
        });

        document.addEventListener('click', (e) => {
            if (!popover || popover.style.display === 'none') return;
            if (e.target.closest('#countdown-picker-popover') || e.target.closest('#composer-countdown-btn') || e.target.closest('#countdown-option-btn')) {
                return;
            }
            closeCountdownPickerPopover();
        });

        initGlobalCountdownTicker();
    }

setupComposerCountdownPicker();

// === Games Leaderboard (Global & Per-Group) ===
(function initOrionGamesLeaderboard() {
    const GAME_META = {
        all: { label: 'All Games', subKey: null, formatScore: (s) => `${Number(s || 0)} pts` },
        wordle: { label: 'Word Rush', subKey: 'wordRush', formatScore: (s) => `${Number(s || 0)} pts` },
        flags: { label: 'World Flags', subKey: 'flags', formatScore: (s) => `${Number(s || 0)} pts` },
        doodle: { label: 'Doodle Dash', subKey: 'doodle', formatScore: (s) => `${Number(s || 0)} pts` },
        spy: { label: 'Spy', subKey: 'spy', formatScore: (s) => `${Number(s || 0)} pts` },
        uno: { label: 'UNO No Mercy', subKey: 'uno', formatScore: (s) => `${Number(s || 0)} pts` },
        monopoly: { label: 'Monopoly', subKey: 'monopoly', formatScore: (s) => `${Number(s || 0)} pts` }
    };

    const SUBKEY_LABELS = {
        wordRush: 'Word Rush',
        flags: 'Flags',
        doodle: 'Doodle',
        spy: 'Spy',
        uno: 'UNO',
        monopoly: 'Monopoly'
    };

    const recordedMatchKeys = new Set();
    let lastPlayerResult = null;
    let lbState = {
        gameId: 'all',
        scope: 'global',
        groupId: null,
        groupTitle: ''
    };
    let fetchNonce = 0;

    function resolveGroupContextForChat(chatId) {
        if (!chatId || isSavedMessagesChatId(chatId) || isSystemChannelId(chatId)) return null;
        const stored = allChatsStore.get(chatId) || (orionState.currentChatId === chatId ? orionState.currentChatData : null);
        if (!stored) return null;
        if (stored.groupId || stored.isGroup) {
            return {
                groupId: stored.groupId || chatId,
                title: stored.groupTitle || stored.title || stored.name || 'This Group'
            };
        }
        return null;
    }

    function computeMyMatchOutcome(gType, gameData, sortedRoster, myUid) {
        const roster = Array.isArray(sortedRoster) && sortedRoster.length > 0
            ? sortedRoster
            : getMergedGameRoster(gameData || {});
        const myRosterEntry = roster.find((p) => (p.uid || p.id) === myUid) || null;
        const inPlayers = Boolean(
            myRosterEntry ||
            gameData?.players?.[myUid] ||
            gameData?.lockedPlayers?.[myUid] ||
            gameData?.results?.[myUid]
        );
        if (!inPlayers) return null;

        if (gType === 'flags') {
            const gold = Math.max(0, Math.round(Number(myRosterEntry?.gold ?? gameData?.scores?.[myUid] ?? 0) || 0));
            const topGold = Number(roster[0]?.gold ?? 0) || 0;
            const won = Boolean(gold > 0 && (roster[0]?.uid === myUid || gold === topGold));
            const points = won
                ? Math.max(15, Math.min(30, 15 + Math.floor(gold / 200)))
                : (gold > 0 ? Math.max(5, Math.min(12, Math.floor(gold / 250))) : 0);
            return {
                points: Number.isFinite(points) ? Math.max(0, points) : 0,
                rawScore: gold,
                won,
                shareText: won
                    ? `🏆 **World Flags Win:** $${formatMoney(gold)} (+${points} pts)!`
                    : (gold > 0 ? `🏁 **World Flags Result:** $${formatMoney(gold)} (+${points} pts)` : null)
            };
        }
        if (gType === 'wordle') {
            const won = Boolean(myRosterEntry?.won || myRosterEntry?.solved);
            const rawAttempts = Number(myRosterEntry?.attempts);
            const attempts = Number.isFinite(rawAttempts) ? Math.max(1, Math.min(6, Math.round(rawAttempts))) : 6;
            const rawRecorded = Number(myRosterEntry?.score);
            const points = won
                ? Math.max(
                    10,
                    (Number.isFinite(rawRecorded) && rawRecorded > 0)
                        ? Math.round(rawRecorded)
                        : computeWordRushSolvePoints(
                            attempts,
                            gameData?.targetWord,
                            gameData?.startedAt || gameData?.startTime,
                            myRosterEntry?.finishedAt || gameData?.finishedAt || Date.now()
                        )
                )
                : 0;
            const targetWord = String(gameData?.targetWord || '').trim().toUpperCase();
            const myName = getPlayerDisplayName(myRosterEntry || window.currentUserData || { name: window.currentUsername });
            return {
                points: Number.isFinite(points) ? Math.max(0, points) : 0,
                rawScore: points,
                won,
                shareText: won
                    ? (targetWord
                        ? `🎉 ${myName} got the word '${targetWord}'! (+${points} pts · ${attempts}/6)`
                        : `🎉 ${myName} solved **Word Rush**! (+${points} pts · ${attempts}/6)`)
                    : `📝 Played **Word Rush** (X/6)`
            };
        }
        if (gType === 'doodle') {
            const rawScore = Math.max(0, Math.round(Number(myRosterEntry?.score || 0) || 0));
            const topScore = Number(roster[0]?.score || 0) || 0;
            const won = Boolean(rawScore > 0 && (roster[0]?.uid === myUid || rawScore === topScore));
            const points = won
                ? Math.max(15, Math.min(30, 15 + Math.floor(rawScore / 100)))
                : (rawScore > 0 ? Math.max(5, Math.min(12, Math.floor(rawScore / 100))) : 0);
            return {
                points: Number.isFinite(points) ? Math.max(0, points) : 0,
                rawScore,
                won,
                shareText: points > 0 ? `🎨 **Doodle Dash Result:** ${rawScore} match score (+${points} pts)!` : null
            };
        }
        if (gType === 'spy') {
            const isMultiRound = Boolean(gameData?.scores && getSpyTotalRounds(gameData) > 1);
            if (isMultiRound) {
                const scoreMap = gameData.scores || {};
                const myMatchScore = Math.max(0, Math.round(Number(scoreMap[myUid] || 0)));
                const topScore = Math.max(0, ...Object.values(scoreMap).map(v => Number(v) || 0));
                const won = Boolean(myMatchScore > 0 && myMatchScore === topScore);
                const points = won
                    ? Math.max(20, Math.min(45, myMatchScore + 5))
                    : (myMatchScore > 0 ? Math.max(5, Math.min(18, Math.round(myMatchScore * 0.6))) : 0);
                return {
                    points,
                    rawScore: myMatchScore,
                    won,
                    shareText: won
                        ? `🏆 **Spy Match Win:** ${myMatchScore} match pts (+${points} pts)!`
                        : (points > 0 ? `🕵️ **Spy Result:** ${myMatchScore} match pts (+${points} pts)` : null)
                };
            }
            const civiliansWon = gameData?.winner === 'civilians';
            const isSpy = myUid === gameData?.spyUid;
            const won = Boolean((civiliansWon && !isSpy) || (!civiliansWon && isSpy));
            const points = won ? 15 : 0;
            return {
                points,
                rawScore: points,
                won,
                shareText: won ? `🕵️ **Spy Win:** +${points} pts!` : null
            };
        }
        if (gType === 'uno') {
            const won = Boolean(gameData?.winnerUid && gameData.winnerUid === myUid);
            const kos = Math.max(0, Math.round(Number(gameData?.koCounts?.[myUid] || 0)));
            const points = (won ? 25 : 0) + (kos * 5);
            return {
                points,
                rawScore: points,
                won,
                shareText: won
                    ? `🃏 **UNO No Mercy Win:** +${points} pts${kos > 0 ? ` (${kos} KO${kos === 1 ? '' : 's'})` : ''}!`
                    : (points > 0 ? `🃏 **UNO No Mercy:** ${kos} KO${kos === 1 ? '' : 's'} (+${points} pts)` : null)
            };
        }
        if (gType === 'monopoly') {
            const won = Boolean(gameData?.winnerUid && gameData.winnerUid === myUid);
            const propsBought = Math.max(0, Math.round(Number(gameData?.stats?.[myUid]?.propertiesBought || 0)));
            const points = (won ? 30 : 0) + Math.min(15, propsBought * 2);
            return {
                points,
                rawScore: points,
                won,
                shareText: won
                    ? `🎩 **Monopoly Win:** +${points} pts!`
                    : (points > 0 ? `🎩 **Monopoly Result:** +${points} pts` : null)
            };
        }
        return null;
    }

    async function updateLeaderboardNode(path, myUid, username, avatar, gType, pointsEarned, rawMatchScore, won) {
        const safeEarned = Number.isFinite(Number(pointsEarned)) ? Math.max(0, Math.round(Number(pointsEarned))) : 0;
        const safeRaw = Number.isFinite(Number(rawMatchScore)) ? Math.max(0, Math.round(Number(rawMatchScore))) : safeEarned;
        const subKey = GAME_META[gType]?.subKey || 'flags';
        let finalPoints = safeEarned;
        let isNewBest = false;

        const txResult = await runTransaction(ref(db, path), (curr) => {
            const base = (curr && typeof curr === 'object') ? curr : {};
            const prevPoints = Number.isFinite(Number(base.points))
                ? Math.max(0, Math.round(Number(base.points)))
                : (Number.isFinite(Number(base.bestScore)) ? Math.max(0, Math.round(Number(base.bestScore))) : 0);
            const prevBest = Number.isFinite(Number(base.bestScore)) ? Math.max(0, Math.round(Number(base.bestScore))) : 0;
            const prevPlayed = Number.isFinite(Number(base.gamesPlayed)) ? Math.max(0, Math.round(Number(base.gamesPlayed))) : 0;
            const prevWins = Number.isFinite(Number(base.wins)) ? Math.max(0, Math.round(Number(base.wins))) : 0;
            const nextWins = prevWins + (won ? 1 : 0);
            const nextPoints = prevPoints + safeEarned;
            const nextBest = Math.max(prevBest, safeRaw, nextPoints);

            const prevGames = (base.games && typeof base.games === 'object') ? { ...base.games } : {};
            const prevSub = (prevGames[subKey] && typeof prevGames[subKey] === 'object') ? prevGames[subKey] : {};
            const prevSubWins = Number.isFinite(Number(prevSub.wins)) ? Math.max(0, Math.round(Number(prevSub.wins))) : 0;
            const prevSubPoints = Number.isFinite(Number(prevSub.points)) ? Math.max(0, Math.round(Number(prevSub.points))) : 0;
            prevGames[subKey] = {
                wins: prevSubWins + (won ? 1 : 0),
                points: prevSubPoints + safeEarned
            };

            isNewBest = safeEarned > 0 && nextPoints > prevPoints && prevPoints === 0 ? false : (safeRaw > prevBest && prevBest > 0);
            finalPoints = nextPoints;

            return {
                uid: myUid,
                username: String(username || 'Player').slice(0, 32),
                avatar: String(avatar || ''),
                points: nextPoints,
                bestScore: nextBest,
                wins: nextWins,
                gamesPlayed: Math.max(1, prevPlayed + 1),
                games: prevGames,
                updatedAt: Date.now()
            };
        });

        const committedVal = txResult?.snapshot?.val();
        if (committedVal && Number.isFinite(Number(committedVal.points))) {
            finalPoints = Number(committedVal.points);
        }
        return { isNewBest, points: finalPoints };
    }

    async function recordOrionGameLeaderboardResult(matchGameId, chatId, gType, gameData, sortedRoster = null) {
        const myUid = auth?.currentUser?.uid;
        if (!myUid || !matchGameId || !gType) return null;
        const normalizedType = normalizeGameTypeKey(gType);
        const dedupeKey = `${normalizedType}:${matchGameId}`;
        if (recordedMatchKeys.has(dedupeKey)) return null;
        const lsLbKey = `orion_lb_recorded_${myUid}`;
        let storedLbKeys = [];
        try {
            const rawLs = localStorage.getItem(lsLbKey);
            if (rawLs) storedLbKeys = JSON.parse(rawLs);
            if (!Array.isArray(storedLbKeys)) storedLbKeys = [];
        } catch (_) {
            storedLbKeys = [];
        }
        if (storedLbKeys.includes(dedupeKey)) {
            recordedMatchKeys.add(dedupeKey);
            return null;
        }

        const outcome = computeMyMatchOutcome(normalizedType, gameData, sortedRoster, myUid);
        if (!outcome) return null;

        // Year-in-Review game stats (UNO & Monopoly track stats in their own modules so losses & extras are captured accurately)
        if (normalizedType !== 'uno' && normalizedType !== 'monopoly') {
            const statGameIdMap = { wordle: 'word_rush', spy: 'spy', flags: 'flags', doodle: 'doodle' };
            const statGameId = statGameIdMap[normalizedType] || normalizedType;
            const roundKey = `${matchGameId}:${gameData?.startedAt || gameData?.finishedAt || 0}`;
            window.Orion?.stats?.trackGame?.({
                gameId: statGameId,
                played: 1,
                won: outcome.won ? 1 : 0,
                roundKey
            });
        }

        const username = getDisplayName(window.currentUserData || {}) || document.getElementById('current-user-name')?.innerText?.trim() || 'Player';
        const avatar = String(window.currentUserData?.profilePic || '');

        let isNewPersonalBest = false;
        try {
            const writes = [
                updateLeaderboardNode(
                    `gameLeaderboards/${normalizedType}/global/${myUid}`,
                    myUid, username, avatar, normalizedType, outcome.points, outcome.rawScore, outcome.won
                ),
                updateLeaderboardNode(
                    `gameLeaderboards/all/global/${myUid}`,
                    myUid, username, avatar, normalizedType, outcome.points, outcome.rawScore, outcome.won
                )
            ];

            const groupCtx = resolveGroupContextForChat(chatId);
            if (groupCtx?.groupId) {
                writes.push(
                    updateLeaderboardNode(
                        `gameLeaderboards/${normalizedType}/groups/${groupCtx.groupId}/${myUid}`,
                        myUid, username, avatar, normalizedType, outcome.points, outcome.rawScore, outcome.won
                    ),
                    updateLeaderboardNode(
                        `gameLeaderboards/all/groups/${groupCtx.groupId}/${myUid}`,
                        myUid, username, avatar, normalizedType, outcome.points, outcome.rawScore, outcome.won
                    )
                );
            }

            const results = await Promise.all(writes);
            recordedMatchKeys.add(dedupeKey);
            try {
                storedLbKeys.push(dedupeKey);
                if (storedLbKeys.length > 100) storedLbKeys = storedLbKeys.slice(-100);
                localStorage.setItem(lsLbKey, JSON.stringify(storedLbKeys));
            } catch (_) {}
            isNewPersonalBest = Boolean(results[0]?.isNewBest);
        } catch (err) {
            console.warn('[Leaderboard] Failed saving score:', err);
        }

        const meta = GAME_META[normalizedType] || GAME_META.flags;
        let shareMsg = outcome.shareText;
        if (!shareMsg) {
            shareMsg = `🏆 **${meta.label} Result:** ${meta.formatScore(outcome.points)}!`;
        }

        lastPlayerResult = {
            gameId: matchGameId,
            gType: normalizedType,
            chatId,
            score: outcome.points,
            won: outcome.won,
            isNewPersonalBest,
            shareMsg
        };
        syncGamePodiumActionButtons({ isFinished: true, gType: normalizedType, gameId: matchGameId, chatId, sorted: sortedRoster });
        return lastPlayerResult;
    }

    function syncGamePodiumActionButtons({ isFinished, gType, gameId, chatId }) {
        const shareBtn = document.getElementById('podium-share-score-btn');
        const lbBtn = document.getElementById('podium-leaderboard-btn');
        if (shareBtn) {
            const canShare = Boolean(isFinished && lastPlayerResult && lastPlayerResult.gameId === gameId && orionState.currentChatId);
            shareBtn.style.display = canShare ? 'inline-flex' : 'none';
            shareBtn.textContent = lastPlayerResult?.isNewPersonalBest ? 'Share New Best 🏆' : 'Share Score to Chat';
            shareBtn.onclick = async () => {
                if (!lastPlayerResult?.shareMsg) return;
                await sendMessage(null, { overrideText: lastPlayerResult.shareMsg });
                showNotification('Shared score to chat!', 'success');
                shareBtn.style.display = 'none';
            };
        }
        if (lbBtn) {
            lbBtn.onclick = () => {
                closeAnimatedModal(document.getElementById('flag-game-screen'));
                openOrionLeaderboardModal(normalizeGameTypeKey(gType), { chatId });
            };
        }
    }

    function getAvatarMarkup(row) {
        const pic = row.avatar ? window.toDisplayableDriveImageUrl(row.avatar) : '';
        if (pic) {
            return `<img src="${escapeHTML(pic)}" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)">`;
        }
        return window.getOrionSvg ? window.getOrionSvg('user', 18) : '👤';
    }

    function normalizeLeaderboardEntry(uid, entry) {
        const rawPoints = entry?.points;
        const points = Number.isFinite(Number(rawPoints))
            ? Math.max(0, Math.round(Number(rawPoints)))
            : Math.max(0, Math.round(Number(entry?.bestScore) || 0));
        const wins = Math.max(0, Math.round(Number(entry?.wins) || 0));
        const gamesPlayed = Math.max(0, Math.round(Number(entry?.gamesPlayed) || 0));
        return {
            uid,
            username: String(entry?.username || 'Player'),
            avatar: String(entry?.avatar || ''),
            points,
            wins,
            gamesPlayed,
            games: (entry?.games && typeof entry.games === 'object') ? entry.games : null,
            updatedAt: Number(entry?.updatedAt) || 0
        };
    }

    function formatRowBreakdown(row, gameId) {
        const parts = [`${row.wins} win${row.wins === 1 ? '' : 's'}`];
        if (gameId === 'all' && row.games && typeof row.games === 'object') {
            const gameSummaries = Object.entries(SUBKEY_LABELS)
                .map(([subKey, label]) => {
                    const gObj = row.games[subKey];
                    const gWins = Number(gObj?.wins) || 0;
                    const gPts = Number(gObj?.points) || 0;
                    if (gWins > 0) return `${label} ${gWins}`;
                    if (gPts > 0) return `${label} ${gPts}p`;
                    return null;
                })
                .filter(Boolean);
            if (gameSummaries.length > 0) {
                parts.push(...gameSummaries.slice(0, 2));
                return parts.join(' · ');
            }
        }
        if (row.gamesPlayed > 0) {
            parts.push(`${row.gamesPlayed} played`);
            if (gameId === 'monopoly') {
                const winPct = Math.round((row.wins / row.gamesPlayed) * 100);
                parts.push(`${winPct}% win`);
            }
        }
        return parts.join(' · ');
    }

    async function fetchAggregatedAllGamesRows(scope, groupId) {
        const keys = ['wordle', 'flags', 'doodle', 'spy', 'uno', 'monopoly'];
        const snaps = await Promise.all(keys.map((k) => {
            const p = (scope === 'group' && groupId)
                ? `gameLeaderboards/${k}/groups/${groupId}`
                : `gameLeaderboards/${k}/global`;
            return get(ref(db, p)).catch(() => null);
        }));
        const merged = new Map();
        snaps.forEach((snap, idx) => {
            const gKey = keys[idx];
            const subKey = GAME_META[gKey]?.subKey || gKey;
            const raw = snap && snap.val ? (snap.val() || {}) : {};
            Object.entries(raw).forEach(([uid, entry]) => {
                if (!entry || typeof entry !== 'object') return;
                const norm = normalizeLeaderboardEntry(uid, entry);
                const existing = merged.get(uid) || {
                    uid,
                    username: norm.username,
                    avatar: norm.avatar,
                    points: 0,
                    wins: 0,
                    gamesPlayed: 0,
                    games: {},
                    updatedAt: 0
                };
                if (norm.username && norm.username !== 'Player') existing.username = norm.username;
                if (norm.avatar) existing.avatar = norm.avatar;
                existing.points += norm.points;
                existing.wins += norm.wins;
                existing.gamesPlayed += norm.gamesPlayed;
                existing.updatedAt = Math.max(existing.updatedAt, norm.updatedAt);
                existing.games[subKey] = {
                    wins: (Number(existing.games[subKey]?.wins) || 0) + norm.wins,
                    points: (Number(existing.games[subKey]?.points) || 0) + norm.points
                };
                merged.set(uid, existing);
            });
        });
        return Array.from(merged.values());
    }

    async function loadAndRenderLeaderboard() {
        const podiumEl = document.getElementById('orion-lb-podium');
        const listEl = document.getElementById('orion-lb-list');
        const myRankEl = document.getElementById('orion-lb-my-rank');
        const subtitleEl = document.getElementById('orion-lb-subtitle');
        if (!listEl) return;

        if (podiumEl) {
            podiumEl.innerHTML = '';
            podiumEl.style.display = 'none';
        }

        document.querySelectorAll('#orion-lb-game-pills .orion-lb-game-pill').forEach((pill) => {
            pill.classList.toggle('active', pill.dataset.game === lbState.gameId);
        });
        document.querySelectorAll('#orion-lb-scope-toggle .orion-lb-scope-btn').forEach((btn) => {
            if (btn.dataset.scope === 'group') {
                btn.style.display = lbState.groupId ? 'inline-flex' : 'none';
            }
            btn.classList.toggle('active', btn.dataset.scope === lbState.scope);
        });

        const meta = GAME_META[lbState.gameId] || GAME_META.all;
        if (subtitleEl) {
            subtitleEl.textContent = lbState.scope === 'group' && lbState.groupId
                ? `${meta.label} · ${lbState.groupTitle || 'This Group'}`
                : `${meta.label} · Global Rankings`;
        }

        const token = ++fetchNonce;
        listEl.innerHTML = '<div class="orion-lb-empty">Loading leaderboard...</div>';
        if (myRankEl) myRankEl.style.display = 'none';

        const path = (lbState.scope === 'group' && lbState.groupId)
            ? `gameLeaderboards/${lbState.gameId}/groups/${lbState.groupId}`
            : `gameLeaderboards/${lbState.gameId}/global`;

        try {
            const snap = await get(ref(db, path));
            if (token !== fetchNonce) return;
            const raw = snap.val() || {};
            let allRows = Object.entries(raw)
                .filter(([, entry]) => entry && typeof entry === 'object')
                .map(([uid, entry]) => normalizeLeaderboardEntry(uid, entry));

            if (lbState.gameId === 'all' && allRows.length === 0) {
                allRows = await fetchAggregatedAllGamesRows(lbState.scope, lbState.groupId);
                if (token !== fetchNonce) return;
            }

            allRows.sort((a, b) => {
                if (b.points !== a.points) return b.points - a.points;
                if (b.wins !== a.wins) return b.wins - a.wins;
                return b.gamesPlayed - a.gamesPlayed;
            });

            if (allRows.length === 0) {
                listEl.innerHTML = lbState.gameId === 'monopoly'
                    ? `<div class="orion-lb-empty">No Monopoly matches finished yet — start one with /monopoly!</div>`
                    : `<div class="orion-lb-empty">No ${escapeHTML(meta.label)} matches recorded here yet. Play a game to claim #1!</div>`;
                return;
            }

            const myUid = auth?.currentUser?.uid || '';
            const top50 = allRows.slice(0, 50);

            const renderLbAvatar = (row, size) => {
                if (window.Orion?.ui?.renderAvatarHtml) {
                    return window.Orion.ui.renderAvatarHtml(row.avatar || '', {
                        size,
                        iconSize: Math.round(size * 0.48),
                        imgClass: 'orion-lb-avatar-img',
                        fallbackClass: 'orion-default-avatar',
                        alt: row.username
                    });
                }
                return getAvatarMarkup(row);
            };

            const renderGameChips = (row, gameId) => {
                if (gameId === 'all' && row.games && typeof row.games === 'object') {
                    const chips = Object.entries(SUBKEY_LABELS)
                        .map(([subKey, label]) => {
                            const gObj = row.games[subKey];
                            const gWins = Number(gObj?.wins) || 0;
                            if (gWins > 0) return `<span class="orion-lb-chip">${escapeHTML(label)} <strong>${gWins}</strong></span>`;
                            return null;
                        })
                        .filter(Boolean);
                    if (chips.length > 0) return chips.join('');
                }
                const parts = [`<span class="orion-lb-chip">${row.wins} win${row.wins === 1 ? '' : 's'}</span>`];
                if (row.gamesPlayed > 0) {
                    parts.push(`<span class="orion-lb-chip">${row.gamesPlayed} played</span>`);
                    const winPct = Math.round((row.wins / row.gamesPlayed) * 100);
                    parts.push(`<span class="orion-lb-chip">${winPct}% win</span>`);
                }
                return parts.join('');
            };

            let listStartIdx = 0;
            if (podiumEl && top50.length >= 3) {
                const order = [
                    { row: top50[1], rank: 2, cls: 'is-silver' },
                    { row: top50[0], rank: 1, cls: 'is-gold' },
                    { row: top50[2], rank: 3, cls: 'is-bronze' }
                ];
                podiumEl.innerHTML = order.map(({ row, rank, cls }) => `
                    <button type="button" class="orion-lb-podium-card ${cls}" data-lb-uid="${escapeHTML(row.uid)}">
                        <span class="orion-lb-podium-rank">#${rank}</span>
                        <div class="orion-lb-podium-avatar">${renderLbAvatar(row, rank === 1 ? 56 : 46)}</div>
                        <span class="orion-lb-podium-name">${escapeHTML(row.username)}</span>
                        <span class="orion-lb-podium-wins">${row.wins} win${row.wins === 1 ? '' : 's'}</span>
                        <span class="orion-lb-podium-pts">${escapeHTML(meta.formatScore(row.points))}</span>
                    </button>
                `).join('');
                podiumEl.style.display = 'grid';
                podiumEl.querySelectorAll('[data-lb-uid]').forEach((card) => {
                    card.addEventListener('click', () => {
                        const uid = card.dataset.lbUid;
                        if (uid && typeof window.showUserProfile === 'function') window.showUserProfile(uid);
                    });
                });
                listStartIdx = 3;
            } else if (podiumEl) {
                podiumEl.innerHTML = '';
                podiumEl.style.display = 'none';
            }

            const remaining = top50.slice(listStartIdx);
            listEl.innerHTML = remaining.map((row, i) => {
                const rank = listStartIdx + i + 1;
                const isMe = row.uid === myUid;
                const rankCls = rank === 1 ? 'is-gold' : (rank === 2 ? 'is-silver' : (rank === 3 ? 'is-bronze' : ''));
                return `
                    <button type="button" class="orion-lb-row${isMe ? ' is-me' : ''}" data-lb-uid="${escapeHTML(row.uid)}">
                        <span class="orion-lb-rank ${rankCls}">#${rank}</span>
                        <div class="orion-lb-row-avatar">${renderLbAvatar(row, 36)}</div>
                        <div class="orion-lb-row-info">
                            <span class="orion-lb-row-name" title="${escapeHTML(row.username)}">${escapeHTML(row.username)}${isMe ? ' <small class="orion-lb-you-tag">You</small>' : ''}</span>
                            <span class="orion-lb-chips">${renderGameChips(row, lbState.gameId)}</span>
                        </div>
                        <span class="orion-lb-row-score">${escapeHTML(meta.formatScore(row.points))}</span>
                    </button>
                `;
            }).join('');

            listEl.querySelectorAll('[data-lb-uid]').forEach((rowEl) => {
                rowEl.addEventListener('click', () => {
                    const uid = rowEl.dataset.lbUid;
                    if (uid && typeof window.showUserProfile === 'function') window.showUserProfile(uid);
                });
            });

            const myIndex = myUid ? allRows.findIndex((r) => r.uid === myUid) : -1;
            if (myRankEl) {
                if (myIndex >= 10) {
                    const me = allRows[myIndex];
                    myRankEl.innerHTML = `
                        <span>Your Rank: <strong>#${myIndex + 1}</strong> of ${allRows.length}</span>
                        <span>Score: <strong>${escapeHTML(meta.formatScore(me.points))}</strong> (${me.wins}W / ${me.gamesPlayed}G)</span>
                    `;
                    myRankEl.style.display = 'flex';
                } else {
                    myRankEl.style.display = 'none';
                }
            }
        } catch (err) {
            console.error('[Leaderboard] Fetch failed:', err);
            listEl.innerHTML = '<div class="orion-lb-empty">Could not load leaderboard right now.</div>';
        }
    }

    async function backfillMyMonopolyLeaderboard() {
        const myUid = auth?.currentUser?.uid;
        if (!myUid) return false;
        const flagKey = `orion_lb_monopoly_backfilled_${myUid}`;
        try {
            if (localStorage.getItem(flagKey) === '1') return false;
        } catch (_) {}
        try {
            const year = new Date().getFullYear();
            const [lbSnap, statsSnap] = await Promise.all([
                get(ref(db, `gameLeaderboards/monopoly/global/${myUid}`)).catch(() => null),
                get(ref(db, `userStats/${year}/${myUid}/games/byGame/monopoly`)).catch(() => null)
            ]);
            const existingLb = lbSnap?.val?.();
            const stats = statsSnap?.val?.();
            const played = Math.max(0, Math.round(Number(stats?.played || 0)));
            const wins = Math.max(0, Math.round(Number(stats?.won || 0)));

            if (existingLb && Number(existingLb.gamesPlayed || 0) > 0) {
                try { localStorage.setItem(flagKey, '1'); } catch (_) {}
                return false;
            }
            if (played <= 0) {
                return false;
            }

            const username = getDisplayName(window.currentUserData || {}) || document.getElementById('current-user-name')?.innerText?.trim() || 'Player';
            const avatar = String(window.currentUserData?.profilePic || '');
            const points = wins * 30;
            await set(ref(db, `gameLeaderboards/monopoly/global/${myUid}`), {
                uid: myUid,
                username: String(username || 'Player').slice(0, 32),
                avatar: String(avatar || ''),
                points,
                bestScore: points,
                wins,
                gamesPlayed: played,
                games: { monopoly: { wins, points } },
                updatedAt: Date.now()
            });
            await runTransaction(ref(db, `gameLeaderboards/all/global/${myUid}`), (curr) => {
                const base = (curr && typeof curr === 'object') ? curr : {};
                const prevGames = (base.games && typeof base.games === 'object') ? { ...base.games } : {};
                const prevMono = (prevGames.monopoly && typeof prevGames.monopoly === 'object') ? prevGames.monopoly : {};
                if (Number(prevMono.wins || 0) > 0 || Number(prevMono.points || 0) > 0) return curr;
                prevGames.monopoly = { wins, points };
                const nextPoints = Math.max(0, Math.round(Number(base.points || 0))) + points;
                return {
                    uid: myUid,
                    username: String(base.username || username || 'Player').slice(0, 32),
                    avatar: String(base.avatar || avatar || ''),
                    points: nextPoints,
                    bestScore: Math.max(Number(base.bestScore || 0), points, nextPoints),
                    wins: Math.max(0, Math.round(Number(base.wins || 0))) + wins,
                    gamesPlayed: Math.max(0, Math.round(Number(base.gamesPlayed || 0))) + played,
                    games: prevGames,
                    updatedAt: Date.now()
                };
            }).catch(() => {});
            try { localStorage.setItem(flagKey, '1'); } catch (_) {}
            return true;
        } catch (_) {
            return false;
        }
    }

    function openOrionLeaderboardModal(defaultGame = 'all', opts = {}) {
        const modal = document.getElementById('orion-leaderboard-modal');
        if (!modal) return;
        const chatId = opts.chatId || orionState.currentChatId;
        const groupCtx = resolveGroupContextForChat(chatId);

        lbState.gameId = GAME_META[defaultGame] ? defaultGame : 'all';
        lbState.groupId = groupCtx?.groupId || null;
        lbState.groupTitle = groupCtx?.title || '';
        lbState.scope = opts.scope
            ? (opts.scope === 'group' && lbState.groupId ? 'group' : 'global')
            : (lbState.groupId ? 'group' : 'global');

        window.syncUnoBetaCardVisibility?.();
        openAnimatedModal(modal);
        loadAndRenderLeaderboard();
        requestAnimationFrame(() => updateLbPillsOverflow());
        backfillMyMonopolyLeaderboard().then((didWrite) => {
            if (didWrite && modal.style.display !== 'none') loadAndRenderLeaderboard();
        });
    }

    function updateLbPillsOverflow() {
        const pillsEl = document.getElementById('orion-lb-game-pills');
        const wrapEl = pillsEl?.closest('.orion-lb-game-pills-wrap');
        if (!pillsEl || !wrapEl) return;
        const maxScroll = pillsEl.scrollWidth - pillsEl.clientWidth;
        const hasLeft = pillsEl.scrollLeft > 4;
        const hasRight = maxScroll - pillsEl.scrollLeft > 4;
        wrapEl.classList.toggle('has-overflow-left', hasLeft);
        wrapEl.classList.toggle('has-overflow-right', hasRight);
    }

    const lbPillsEl = document.getElementById('orion-lb-game-pills');
    if (lbPillsEl) {
        lbPillsEl.addEventListener('scroll', updateLbPillsOverflow, { passive: true });
    }
    document.getElementById('orion-lb-scroll-left')?.addEventListener('click', () => {
        document.getElementById('orion-lb-game-pills')?.scrollBy({ left: -160, behavior: 'smooth' });
    });
    document.getElementById('orion-lb-scroll-right')?.addEventListener('click', () => {
        document.getElementById('orion-lb-game-pills')?.scrollBy({ left: 160, behavior: 'smooth' });
    });
    window.addEventListener('resize', () => {
        if (document.getElementById('orion-leaderboard-modal')?.classList.contains('modal-visible')) {
            updateLbPillsOverflow();
        }
    });

    document.querySelectorAll('#orion-lb-game-pills .orion-lb-game-pill').forEach((pill) => {
        pill.addEventListener('click', () => {
            const g = pill.dataset.game;
            if (g && GAME_META[g] && lbState.gameId !== g) {
                lbState.gameId = g;
                loadAndRenderLeaderboard();
                requestAnimationFrame(() => updateLbPillsOverflow());
            }
        });
    });

    document.querySelectorAll('#orion-lb-scope-toggle .orion-lb-scope-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
            const sc = btn.dataset.scope;
            if ((sc === 'group' && !lbState.groupId) || lbState.scope === sc) return;
            lbState.scope = sc;
            loadAndRenderLeaderboard();
        });
    });

    document.getElementById('close-orion-lb-modal')?.addEventListener('click', () => {
        closeAnimatedModal(document.getElementById('orion-leaderboard-modal'));
    });

    document.getElementById('open-games-leaderboard-btn')?.addEventListener('click', () => {
        closeAnimatedModal(document.getElementById('games-library-modal'));
        openOrionLeaderboardModal('all');
    });

    window.recordOrionGameLeaderboardResult = recordOrionGameLeaderboardResult;
    window.backfillMyMonopolyLeaderboard = backfillMyMonopolyLeaderboard;
    window.syncGamePodiumActionButtons = syncGamePodiumActionButtons;
    window.openOrionLeaderboardModal = openOrionLeaderboardModal;
})();
