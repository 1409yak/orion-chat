/* OrionWeb/js/uno-no-mercy.js — "UNO: Show 'Em No Mercy" Multiplayer Game */

import {
    orionState,
    Orion,
    db,
    auth,
    showNotification,
    escapeHTML,
    getDisplayName,
    getChatMessagesBasePath,
    isSystemChannelId,
    isSavedMessagesChatId,
    ref,
    get,
    set,
    update,
    push,
    remove,
    onValue,
    onDisconnect,
    runTransaction,
    serverTimestamp
} from './config.js';

const UNO_MAX_HAND = 25;
const UNO_STARTING_HAND = 7;
const UNO_MIN_PLAYERS = 2;
const UNO_MAX_PLAYERS = 8;

const COLOR_LIST = ['red', 'blue', 'green', 'yellow'];
const COLOR_HEX = {
    red: '#e52521',
    blue: '#0066cc',
    green: '#1ea83c',
    yellow: '#f5c400',
    wild: '#171923'
};
const COLOR_LABEL = {
    red: 'Red',
    blue: 'Blue',
    green: 'Green',
    yellow: 'Yellow',
    wild: 'Wild'
};

const unoUiState = {
    chatId: null,
    gameId: null,
    matchData: null,
    matchUnsub: null,
    playerDisconnectRef: null,
    minimized: false,
    selectedCardIds: [],
    pendingWildChoice: null, // { cardIds: string[] }
    lastLogHash: '',
    koBannerTimer: null,
    postedSummaryGameId: null,
    recordedLbGameId: null,
    lastPlayedDrawEventId: null,
    drawAnimTimers: [],
    lastHandScrollLeft: 0
};

function isUnoParticipantAllowed() {
    return Boolean(auth.currentUser);
}

function getMyUid() {
    return auth.currentUser?.uid || '';
}

function getMyDisplayProfile() {
    const myUid = getMyUid();
    const uData = window.currentUserData || {};
    const name = getDisplayName(uData) || document.getElementById('current-user-name')?.innerText?.trim() || auth.currentUser?.displayName || 'Player';
    const avatar = String(uData.profilePic || '');
    return { uid: myUid, name: String(name).slice(0, 24), avatar };
}

function cryptoShuffle(arr) {
    const out = arr.slice();
    for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = out[i];
        out[i] = out[j];
        out[j] = tmp;
    }
    return out;
}

function createNoMercyDeck() {
    const deck = [];
    let uidCounter = 1;
    const mkCard = (color, kind, value, drawValue = 0) => ({
        id: `c_${uidCounter++}_${color}_${value}`,
        color,
        kind,
        value: String(value),
        drawValue
    });

    COLOR_LIST.forEach((color) => {
        // Numbers 0-9: 2 of each per color
        for (let num = 0; num <= 9; num++) {
            deck.push(mkCard(color, 'number', String(num), 0));
            deck.push(mkCard(color, 'number', String(num), 0));
        }
        // Colored Action Cards: 2 of each per color
        for (let copy = 0; copy < 2; copy++) {
            deck.push(mkCard(color, 'action', 'skip', 0));
            deck.push(mkCard(color, 'action', 'reverse', 0));
            deck.push(mkCard(color, 'action', 'skip_everyone', 0));
            deck.push(mkCard(color, 'action', 'discard_all', 0));
            deck.push(mkCard(color, 'draw', 'draw2', 2));
            deck.push(mkCard(color, 'draw', 'draw4', 4));
        }
    });

    // Wild Cards (4 copies each)
    for (let copy = 0; copy < 4; copy++) {
        deck.push(mkCard('wild', 'wild_draw', 'wild_reverse_4', 4));
        deck.push(mkCard('wild', 'wild_draw', 'wild_draw6', 6));
        deck.push(mkCard('wild', 'wild_draw', 'wild_draw10', 10));
        deck.push(mkCard('wild', 'wild_action', 'wild_roulette', 0));
    }

    return cryptoShuffle(deck);
}

function getCardDrawAmount(card) {
    if (!card) return 0;
    if (Number(card.drawValue) > 0) return Number(card.drawValue);
    if (card.value === 'draw2') return 2;
    if (card.value === 'draw4' || card.value === 'wild_reverse_4') return 4;
    if (card.value === 'wild_draw6') return 6;
    if (card.value === 'wild_draw10') return 10;
    return 0;
}

function isDrawCard(card) {
    return getCardDrawAmount(card) > 0;
}

function isWildCard(card) {
    return Boolean(card && card.color === 'wild');
}

function requiresWildColorChoice(cards) {
    return Array.isArray(cards) && cards.some((c) => isWildCard(c) && c.value !== 'wild_roulette');
}

function isRoulettePhase(phase) {
    return phase === 'color_roulette' || phase === 'roulette_choice';
}

function createDrawEventId() {
    return `draw_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function getHandDrawSum(hand) {
    if (!Array.isArray(hand)) return 0;
    return hand.reduce((acc, c) => acc + (isDrawCard(c) ? getCardDrawAmount(c) : 0), 0);
}

function getOrderedSeats(match) {
    const order = Array.isArray(match?.playerOrder) ? match.playerOrder : Object.keys(match?.players || {});
    return order.filter((uid) => Boolean(match?.players?.[uid]));
}

function getActiveSeats(match) {
    return getOrderedSeats(match).filter((uid) => !match?.players?.[uid]?.eliminated);
}

function stepSeatIndex(orderedSeats, playersMap, fromIndex, direction = 1, steps = 1) {
    const len = orderedSeats.length;
    if (len === 0) return 0;
    const activeCount = orderedSeats.filter((u) => !playersMap?.[u]?.eliminated).length;
    if (activeCount <= 0) return 0;

    let idx = ((fromIndex % len) + len) % len;
    let remaining = Math.max(1, steps);
    let guard = 0;
    while (remaining > 0 && guard < len * 16) {
        idx = (idx + (direction >= 0 ? 1 : -1) + len) % len;
        guard++;
        const seatUid = orderedSeats[idx];
        if (!playersMap?.[seatUid]?.eliminated) {
            remaining--;
        }
    }
    return idx;
}

function ensureDrawPileHasCards(match, neededCount = 1) {
    if (!Array.isArray(match.drawPile)) match.drawPile = [];
    if (!Array.isArray(match.discardPile)) match.discardPile = [];

    if (match.drawPile.length >= neededCount) return;
    if (match.discardPile.length <= 1) return;

    const topDiscard = match.discardPile[match.discardPile.length - 1];
    const recyclable = match.discardPile.slice(0, -1).map((c) => ({ ...c }));
    match.discardPile = topDiscard ? [topDiscard] : [];
    match.drawPile = match.drawPile.concat(cryptoShuffle(recyclable));
}

function drawCardsFromDeck(match, count) {
    const drawn = [];
    for (let i = 0; i < count; i++) {
        ensureDrawPileHasCards(match, 1);
        if (match.drawPile.length === 0) break;
        drawn.push(match.drawPile.shift());
    }
    return drawn;
}

function getEffectiveRequiredStackValue(match) {
    const lastDrawVal = Number(match?.lastDrawCardValue || 0);
    if (lastDrawVal > 0) return lastDrawVal;
    const req = Number(match?.requiredStackValue || 0);
    if (req > 0) return req;
    const discard = Array.isArray(match?.discardPile) ? match.discardPile : [];
    const top = discard.length > 0 ? discard[discard.length - 1] : null;
    return getCardDrawAmount(top);
}

function isSingleLeadCardLegal(card, match, hand = null) {
    if (!card || !match) return false;
    if (match.phase === 'color_roulette' && match.pendingChoiceUid) {
        return card.value === 'wild_roulette';
    }
    if (match.pendingSkip && match.pendingSkip.targetUid) {
        return card.value === 'skip';
    }
    const pendingDraw = Number(match.pendingDraw || 0);
    if (pendingDraw > 0) {
        return isDrawCard(card);
    }
    if (isWildCard(card)) return true;
    // Attacking on a normal turn with a colored + card MUST match the active deck color
    if (isDrawCard(card)) {
        return card.color === match.activeColor;
    }
    const topCard = Array.isArray(match.discardPile) && match.discardPile.length > 0
        ? match.discardPile[match.discardPile.length - 1]
        : null;
    if (card.color === match.activeColor) return true;
    if (topCard && card.value === topCard.value) return true;
    return false;
}

function canPlaySelectedCards(selectedCards, match) {
    if (!Array.isArray(selectedCards) || selectedCards.length === 0 || !match) {
        return { valid: false, reason: 'Select a card' };
    }
    if (match.phase === 'color_roulette' && match.pendingChoiceUid) {
        if (!selectedCards.every((c) => c.value === 'wild_roulette')) {
            return { valid: false, reason: 'Only a Wild Color Roulette card can pass this Roulette' };
        }
        return { valid: true, isRoulettePass: true };
    }
    if (match.pendingSkip && match.pendingSkip.targetUid) {
        if (!selectedCards.every((c) => c.value === 'skip')) {
            return { valid: false, reason: 'Only a Skip card can block an incoming Skip' };
        }
        return { valid: true, isSkipBlock: true };
    }
    const pendingDraw = Number(match.pendingDraw || 0);

    if (pendingDraw > 0) {
        if (!selectedCards.every((c) => isDrawCard(c))) {
            return { valid: false, reason: 'Only draw cards (+2/+4/+6/+10) can stack' };
        }
        const sum = selectedCards.reduce((acc, c) => acc + getCardDrawAmount(c), 0);
        const reqStack = getEffectiveRequiredStackValue(match);
        if (reqStack > 0 && sum < reqStack) {
            return {
                valid: false,
                reason: `Need at least +${reqStack} (Selected: +${sum})`,
                stackSum: sum,
                required: reqStack,
                isStack: true
            };
        }
        return { valid: true, stackSum: sum, required: reqStack, isStack: true };
    }

    const first = selectedCards[0];
    if (!isSingleLeadCardLegal(first, match)) {
        if (isDrawCard(first) && !isWildCard(first)) {
            return { valid: false, reason: `Lead colored + card must match active color (${COLOR_LABEL[match.activeColor] || match.activeColor})` };
        }
        return { valid: false, reason: 'First card must match active color, symbol, or be Wild' };
    }
    if (isDrawCard(first)) {
        if (!selectedCards.every((c) => isDrawCard(c))) {
            return { valid: false, reason: 'Draw combos can only mix +2/+4/+6/+10 cards' };
        }
        const sum = selectedCards.reduce((acc, c) => acc + getCardDrawAmount(c), 0);
        return { valid: true, stackSum: sum, isStack: true };
    }
    const baseVal = first.value;
    if (!selectedCards.every((c) => c.value === baseVal)) {
        return { valid: false, reason: 'Multi-card plays must share the exact same value' };
    }
    return { valid: true, isStack: false };
}

function getCardBadgeLabel(card) {
    if (!card) return '';
    switch (card.value) {
        case 'skip': return '⊘';
        case 'reverse': return '⇄';
        case 'skip_everyone': return '⊘⊘';
        case 'discard_all': return 'ALL';
        case 'draw2': return '+2';
        case 'draw4': return '+4';
        case 'wild_reverse_4': return '⇄+4';
        case 'wild_draw6': return '+6';
        case 'wild_draw10': return '+10';
        case 'wild_roulette': return '⟳';
        default: return String(card.value);
    }
}

function getCardName(card) {
    if (!card) return 'Card';
    const cName = COLOR_LABEL[card.color] || '';
    switch (card.value) {
        case 'skip': return `${cName} Skip`;
        case 'reverse': return `${cName} Reverse`;
        case 'skip_everyone': return `${cName} Skip Everyone`;
        case 'discard_all': return `${cName} Discard All`;
        case 'draw2': return `${cName} +2`;
        case 'draw4': return `${cName} +4`;
        case 'wild_reverse_4': return 'Wild Reverse +4';
        case 'wild_draw6': return 'Wild +6';
        case 'wild_draw10': return 'Wild +10';
        case 'wild_roulette': return 'Wild Color Roulette';
        default: return `${cName} ${card.value}`;
    }
}

function renderCardCenterArtwork(card) {
    if (!card) return '';
    if (card.kind === 'number') {
        const powerHint = card.value === '0'
            ? '<span class="uno-card-power-hint" title="Solo 0: Optional Rotate Hands">↻</span>'
            : (card.value === '7' ? '<span class="uno-card-power-hint" title="Solo 7: Swap Hands">⇄</span>' : '');
        return `<span class="uno-card-center-num">${escapeHTML(card.value)}</span>${powerHint}`;
    }

    if (card.value === 'draw2' || card.value === 'draw4' || card.value === 'wild_draw6' || card.value === 'wild_draw10') {
        const amt = getCardDrawAmount(card);
        const miniCount = amt >= 10 ? 4 : (amt >= 6 ? 3 : 2);
        let cardsSvg = '';
        for (let i = 0; i < miniCount; i++) {
            const x = 14 + i * 7;
            const y = 20 - i * 4;
            const rot = -10 + i * 7;
            cardsSvg += `<rect x="${x}" y="${y}" width="17" height="24" rx="3" fill="#ffffff" stroke="#111218" stroke-width="2.1" transform="rotate(${rot} ${x + 8} ${y + 12})"/>`;
        }
        return `
            <div class="uno-card-art-stack">
                <svg class="uno-art-svg" viewBox="0 0 60 48" aria-hidden="true">${cardsSvg}</svg>
                <span class="uno-card-art-plus">+${amt}</span>
            </div>
        `;
    }

    if (card.value === 'wild_reverse_4') {
        return `
            <div class="uno-card-art-stack">
                <svg class="uno-art-svg" viewBox="0 0 56 40" aria-hidden="true">
                    <path d="M10 15h26l-5-5m5 5-5 5" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>
                    <path d="M46 26H20l5-5m-5 5 5 5" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>
                </svg>
                <span class="uno-card-art-plus">+4</span>
            </div>
        `;
    }

    if (card.value === 'wild_roulette') {
        return `
            <div class="uno-card-art-roulette">
                <svg class="uno-art-svg uno-roulette-svg" viewBox="0 0 56 56" aria-hidden="true">
                    <circle cx="28" cy="28" r="20" fill="#121216" stroke="#fff" stroke-width="2.5"/>
                    <path d="M28 8 A20 20 0 0 1 48 28 L28 28 Z" fill="#e52521"/>
                    <path d="M48 28 A20 20 0 0 1 28 48 L28 28 Z" fill="#0066cc"/>
                    <path d="M28 48 A20 20 0 0 1 8 28 L28 28 Z" fill="#f5c400"/>
                    <path d="M8 28 A20 20 0 0 1 28 8 L28 28 Z" fill="#1ea83c"/>
                    <circle cx="28" cy="28" r="9" fill="#121216" stroke="#fff" stroke-width="2"/>
                </svg>
                <span class="uno-roulette-q">?</span>
            </div>
        `;
    }

    if (card.value === 'skip') {
        return `
            <svg class="uno-art-svg uno-art-lg" viewBox="0 0 56 56" aria-hidden="true">
                <circle cx="28" cy="28" r="17" fill="none" stroke="#fff" stroke-width="5.5"/>
                <line x1="16" y1="40" x2="40" y2="16" stroke="#fff" stroke-width="5.5" stroke-linecap="round"/>
            </svg>
        `;
    }

    if (card.value === 'skip_everyone') {
        return `
            <svg class="uno-art-svg uno-art-lg" viewBox="0 0 56 56" aria-hidden="true">
                <circle cx="24" cy="30" r="13" fill="none" stroke="#fff" stroke-width="4.5" opacity="0.85"/>
                <line x1="15" y1="39" x2="33" y2="21" stroke="#fff" stroke-width="4.5" stroke-linecap="round"/>
                <circle cx="33" cy="24" r="13" fill="rgba(0,0,0,0.28)" stroke="#fff" stroke-width="4.5"/>
                <line x1="24" y1="33" x2="42" y2="15" stroke="#fff" stroke-width="4.5" stroke-linecap="round"/>
            </svg>
        `;
    }

    if (card.value === 'reverse') {
        return `
            <svg class="uno-art-svg uno-art-lg" viewBox="0 0 56 56" aria-hidden="true">
                <path d="M12 20h26l-7-7m7 7-7 7" fill="none" stroke="#fff" stroke-width="4.6" stroke-linecap="round" stroke-linejoin="round"/>
                <path d="M44 36H18l7-7m-7 7 7 7" fill="none" stroke="#fff" stroke-width="4.6" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
        `;
    }

    if (card.value === 'discard_all') {
        return `
            <div class="uno-card-art-stack">
                <svg class="uno-art-svg" viewBox="0 0 60 52" aria-hidden="true">
                    <rect x="11" y="10" width="16" height="22" rx="3" fill="rgba(255,255,255,0.55)" stroke="#111218" stroke-width="2" transform="rotate(-14 19 21)"/>
                    <rect x="20" y="8" width="16" height="22" rx="3" fill="rgba(255,255,255,0.8)" stroke="#111218" stroke-width="2" transform="rotate(-3 28 19)"/>
                    <rect x="29" y="10" width="16" height="22" rx="3" fill="#fff" stroke="#111218" stroke-width="2" transform="rotate(10 37 21)"/>
                    <path d="M30 33v13m-5-5 5 5 5-5" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>
                </svg>
                <span class="uno-card-art-sub">ALL</span>
            </div>
        `;
    }

    return `<span class="uno-card-center-num">${escapeHTML(getCardBadgeLabel(card))}</span>`;
}

function renderUnoCardHtml(card, { interactive = false, playable = false, selected = false, orderIndex = -1, isTopSelected = false, small = false, disabledDim = false, justDrawn = false } = {}) {
    const corner = escapeHTML(getCardBadgeLabel(card));
    const isWild = isWildCard(card);
    const classes = [
        'uno-card',
        `uno-color-${escapeHTML(card.color || 'wild')}`,
        isWild ? 'is-wild' : '',
        interactive ? 'is-interactive' : '',
        playable ? 'is-playable' : '',
        selected ? 'selected is-selected' : '',
        justDrawn ? 'is-just-drawn' : '',
        disabledDim ? 'is-dimmed' : '',
        small ? 'is-small' : ''
    ].filter(Boolean).join(' ');

    return `
        <div class="${classes}" data-card-id="${escapeHTML(card.id)}" title="${escapeHTML(getCardName(card))}">
            <div class="uno-card-inner">
                <span class="uno-card-corner uno-corner-tl">${corner}</span>
                <div class="uno-card-oval${isWild ? ' is-wild-oval' : ''}"></div>
                <div class="uno-card-center">${renderCardCenterArtwork(card)}</div>
                <span class="uno-card-corner uno-corner-br">${corner}</span>
                ${justDrawn ? '<span class="uno-card-drawn-tag">NEW</span>' : ''}
                ${orderIndex >= 0 ? `<span class="uno-card-select-order${isTopSelected ? ' is-top-card' : ''}">${orderIndex + 1}</span>` : ''}
                ${isTopSelected ? '<span class="uno-card-top-tag">TOP</span>' : ''}
            </div>
        </div>
    `;
}

function cloneMatchForMutation(match) {
    return JSON.parse(JSON.stringify(match || {}));
}

function pushMatchLog(match, text) {
    if (!Array.isArray(match.logs)) match.logs = [];
    match.logs.push({ text: String(text), at: Date.now() });
    if (match.logs.length > 14) {
        match.logs = match.logs.slice(match.logs.length - 14);
    }
}

function applyMercyCheck(match, victimUid, attackerUid = null) {
    const player = match.players?.[victimUid];
    if (!player || player.eliminated) return false;
    const hand = Array.isArray(player.hand) ? player.hand : [];
    if (hand.length <= UNO_MAX_HAND) return false;

    player.eliminated = true;
    player.eliminatedAt = Date.now();
    player.eliminatedReason = 'NO MERCY (>25 cards)';
    const returned = hand.splice(0, hand.length);
    if (!Array.isArray(match.drawPile)) match.drawPile = [];
    match.drawPile = cryptoShuffle(match.drawPile.concat(returned));

    if (!match.koCounts || typeof match.koCounts !== 'object') match.koCounts = {};
    if (attackerUid && attackerUid !== victimUid && match.players?.[attackerUid]) {
        match.koCounts[attackerUid] = Number(match.koCounts[attackerUid] || 0) + 1;
    }

    match.lastKoBanner = {
        uid: victimUid,
        name: player.name || 'Player',
        cardCount: returned.length,
        at: Date.now()
    };
    pushMatchLog(match, `💀 NO MERCY! ${player.name || 'Player'} exceeded 25 cards (${returned.length}) and was knocked out!`);

    if (match.unoVulnerableUid === victimUid) {
        match.unoVulnerableUid = null;
    }
    return true;
}

function checkAndFinalizeWinner(match) {
    const ordered = getOrderedSeats(match);
    const active = ordered.filter((u) => !match.players?.[u]?.eliminated);

    const clearPendingState = () => {
        match.pendingDraw = 0;
        match.lastDrawCardValue = 0;
        match.requiredStackValue = 0;
        match.pendingSkip = null;
        match.pendingChoiceUid = null;
        match.lastAttackUid = null;
        match.unoVulnerableUid = null;
        match.drawnPlayableCardId = null;
        match.drawnPlayableUid = null;
        match.drawnPlayableAt = null;
        match.phase = 'finished';
    };

    // 1. Anyone emptied hand?
    const emptyWinner = active.find((u) => !Array.isArray(match.players[u].hand) || match.players[u].hand.length === 0);
    if (emptyWinner) {
        match.status = 'finished';
        match.winnerUid = emptyWinner;
        match.winReason = 'emptied_hand';
        match.finishedAt = Date.now();
        clearPendingState();
        pushMatchLog(match, `🏆 ${match.players[emptyWinner].name} emptied their hand and won UNO No Mercy!`);
        return true;
    }

    // 2. Last player standing?
    if (active.length === 1) {
        const survivor = active[0];
        match.status = 'finished';
        match.winnerUid = survivor;
        match.winReason = 'last_standing';
        match.finishedAt = Date.now();
        clearPendingState();
        pushMatchLog(match, `🏆 ${match.players[survivor].name} is the last player standing and won UNO No Mercy!`);
        return true;
    }
    return false;
}

function finalizeTurnAdvance(match, { skipSteps = 1, reverseCount = 0, reverseActsAsSkipInTwo = true } = {}) {
    const ordered = getOrderedSeats(match);
    const active = ordered.filter((u) => !match.players?.[u]?.eliminated);
    if (active.length <= 1) {
        checkAndFinalizeWinner(match);
        return;
    }

    let steps = skipSteps;
    if (reverseCount > 0 && reverseCount % 2 === 1) {
        if (active.length === 2 && reverseActsAsSkipInTwo) {
            steps = skipSteps + 1;
        } else {
            match.direction = (match.direction || 1) * -1;
        }
    }

    match.turnIndex = stepSeatIndex(ordered, match.players, match.turnIndex || 0, match.direction || 1, steps);
}

function executeCardPlayOnMatch(match, actorUid, cardIds, chosenWildColor = null) {
    const ordered = getOrderedSeats(match);
    const currentUid = ordered[match.turnIndex || 0];
    if (actorUid !== currentUid || match.status !== 'playing' || match.phase !== 'turn') {
        return { ok: false, error: 'Not your turn right now.' };
    }

    const player = match.players?.[actorUid];
    if (!player || player.eliminated) return { ok: false, error: 'Player inactive.' };
    const hand = Array.isArray(player.hand) ? [...player.hand] : [];

    const playedCards = [];
    for (const cid of cardIds) {
        const idx = hand.findIndex((c) => c.id === cid);
        if (idx === -1) return { ok: false, error: 'Card not found in hand.' };
        playedCards.push(hand[idx]);
    }

    const legality = canPlaySelectedCards(playedCards, match);
    if (!legality.valid) return { ok: false, error: legality.reason || 'Illegal play.' };

    const playedIdSet = new Set(cardIds);
    const remainingAfterSelected = hand.filter((c) => !playedIdSet.has(c.id));
    const isGoingOut = remainingAfterSelected.length === 0;

    // Never block a player from going out on a Wild card by prompting for a color choice
    const includesWildColorChoice = !isGoingOut && requiresWildColorChoice(playedCards);
    if (includesWildColorChoice && (!chosenWildColor || !COLOR_LIST.includes(chosenWildColor))) {
        return { ok: false, needColor: true };
    }

    const wasSkipBlock = Boolean(match.pendingSkip && match.pendingSkip.targetUid === actorUid);
    const incomingSkipChain = wasSkipBlock ? Number(match.pendingSkip.chainCount || 1) : 0;

    // Remove played cards from hand cleanly (exact selection order preserved so last card lands on top)
    player.hand = remainingAfterSelected;
    match.drawnPlayableCardId = null;
    match.drawnPlayableUid = null;
    match.drawnPlayableAt = null;
    match.pendingSkip = null;

    if (!Array.isArray(match.discardPile)) match.discardPile = [];
    playedCards.forEach((c) => match.discardPile.push(c));

    // Any previous vulnerable UNO window closes when the next play happens
    if (match.unoVulnerableUid && match.unoVulnerableUid !== actorUid) {
        match.unoVulnerableUid = null;
    }

    const lastPlayed = playedCards[playedCards.length - 1];
    const isStackingContext = Number(match.pendingDraw || 0) > 0;

    if (includesWildColorChoice && COLOR_LIST.includes(chosenWildColor)) {
        match.activeColor = chosenWildColor;
    } else if (lastPlayed.color && COLOR_LIST.includes(lastPlayed.color)) {
        match.activeColor = lastPlayed.color;
    }

    // Discard All rule:
    // - 1 Discard All card: discards it + all other cards of that same color from hand
    // - 2+ Discard All cards together: plays ONLY those selected Discard All cards
    let extraDiscardedCount = 0;
    if (!isStackingContext && lastPlayed.value === 'discard_all' && playedCards.length === 1) {
        const colorsToPurge = new Set(playedCards.map((c) => c.color).filter((c) => COLOR_LIST.includes(c)));
        const matchingExtras = player.hand.filter((c) => colorsToPurge.has(c.color));
        if (matchingExtras.length > 0) {
            extraDiscardedCount = matchingExtras.length;
            player.hand = player.hand.filter((c) => !colorsToPurge.has(c.color));
            // Keep the Discard All card visually on top of discard pile
            const topDiscardAll = match.discardPile.pop();
            matchingExtras.forEach((c) => match.discardPile.push(c));
            if (topDiscardAll) match.discardPile.push(topDiscardAll);
        }
    }

    // Track UNO callout state
    if (player.hand.length === 1) {
        const hadCalled = Boolean(match.unoCalled?.[actorUid]);
        match.unoVulnerableUid = hadCalled ? null : actorUid;
    } else {
        if (match.unoCalled && match.unoCalled[actorUid]) {
            delete match.unoCalled[actorUid];
        }
        if (match.unoVulnerableUid === actorUid) {
            match.unoVulnerableUid = null;
        }
    }

    const actorName = player.name || 'Player';
    const comboDrawSum = playedCards.reduce((acc, c) => acc + getCardDrawAmount(c), 0);
    const summaryLabel = playedCards.length > 1
        ? (comboDrawSum > 0
            ? `${playedCards.map(getCardBadgeLabel).join(' + ')} (+${comboDrawSum})`
            : `${playedCards.length}× ${getCardName(lastPlayed)}`)
        : getCardName(lastPlayed);

    if (legality.isRoulettePass) {
        pushMatchLog(match, `🔄 ${actorName} passed the Wild Color Roulette!`);
    } else if (wasSkipBlock) {
        pushMatchLog(match, `🛡️ ${actorName} blocked the Skip with ${summaryLabel}!`);
    } else if (extraDiscardedCount > 0) {
        pushMatchLog(match, `${actorName} played ${summaryLabel} and dumped ${extraDiscardedCount} matching card${extraDiscardedCount === 1 ? '' : 's'}!`);
    } else if (lastPlayed.value === 'wild_roulette' && player.hand.length > 0) {
        pushMatchLog(match, `${actorName} played ${summaryLabel} — next player spins Color Roulette!`);
    } else if (includesWildColorChoice) {
        pushMatchLog(match, `${actorName} played ${summaryLabel} → Color: ${COLOR_LABEL[match.activeColor]}`);
    } else {
        pushMatchLog(match, `${actorName} played ${summaryLabel}`);
    }

    // Check immediate win (0 cards left) BEFORE any follow-up prompts, stacks, roulette, or skips
    if (player.hand.length === 0) {
        checkAndFinalizeWinner(match);
        return { ok: true };
    }

    // Draw stacking (+2, +4, +6, +10, Wild Reverse +4)
    if (isStackingContext || comboDrawSum > 0) {
        const wildRev4Count = playedCards.filter((c) => c.value === 'wild_reverse_4').length;
        const topDrawVal = getCardDrawAmount(lastPlayed);
        match.pendingDraw = Number(match.pendingDraw || 0) + comboDrawSum;
        match.lastDrawCardValue = topDrawVal;
        match.requiredStackValue = topDrawVal;
        match.lastAttackUid = actorUid;
        // Wild Reverse +4 flips direction cleanly in 2P AND still sends the stack to opponent!
        finalizeTurnAdvance(match, {
            skipSteps: 1,
            reverseCount: wildRev4Count,
            reverseActsAsSkipInTwo: false
        });
        return { ok: true };
    }

    // Wild Color Roulette -> Skip color picker for card player; advance directly to color_roulette for next player
    if (lastPlayed.value === 'wild_roulette') {
        const nextIdx = stepSeatIndex(ordered, match.players, match.turnIndex || 0, match.direction || 1, 1);
        match.turnIndex = nextIdx;
        match.phase = 'color_roulette';
        match.pendingChoiceUid = ordered[nextIdx];
        match.lastAttackUid = actorUid;
        return { ok: true };
    }

    // Single '0' -> Optional Hand Rotation
    if (lastPlayed.value === '0' && playedCards.length === 1) {
        match.phase = 'zero_choice';
        match.pendingChoiceUid = actorUid;
        return { ok: true };
    }

    // Single '7' -> Hand Swap Picker
    if (lastPlayed.value === '7' && playedCards.length === 1) {
        const others = getActiveSeats(match).filter((u) => u !== actorUid);
        if (others.length > 0) {
            match.phase = 'seven_choice';
            match.pendingChoiceUid = actorUid;
            return { ok: true };
        }
    }

    // Action turns (Skip with Skip-blocking, Skip Everyone, Reverse)
    if (lastPlayed.value === 'skip') {
        const nextTargetIdx = stepSeatIndex(ordered, match.players, match.turnIndex || 0, match.direction || 1, 1);
        const nextTargetUid = ordered[nextTargetIdx];
        const nextTargetPlayer = match.players?.[nextTargetUid];
        const nextHasSkip = Boolean(
            nextTargetPlayer &&
            !nextTargetPlayer.eliminated &&
            Array.isArray(nextTargetPlayer.hand) &&
            nextTargetPlayer.hand.some((c) => c.value === 'skip')
        );

        if (nextHasSkip) {
            const chainCount = wasSkipBlock ? incomingSkipChain + 1 : 1;
            match.pendingSkip = {
                targetUid: nextTargetUid,
                chainCount,
                fromUid: actorUid
            };
            match.turnIndex = nextTargetIdx;
            match.phase = 'turn';
            if (wasSkipBlock) {
                pushMatchLog(match, `🚫 Skip deflected (×${chainCount}) to ${nextTargetPlayer.name || 'Player'} — they can block it too!`);
            } else {
                pushMatchLog(match, `🚫 Incoming Skip on ${nextTargetPlayer.name || 'Player'} — they can block with a Skip!`);
            }
            return { ok: true };
        }

        // Targeted player has no Skip card -> auto-resolve immediately
        pushMatchLog(match, `🚫 ${nextTargetPlayer?.name || 'Player'} was skipped!`);
        finalizeTurnAdvance(match, { skipSteps: 1 + playedCards.length });
        return { ok: true };
    }
    if (lastPlayed.value === 'skip_everyone') {
        pushMatchLog(match, `⚡ ${actorName} skipped everyone and goes again!`);
        return { ok: true };
    }
    if (lastPlayed.value === 'reverse') {
        finalizeTurnAdvance(match, {
            skipSteps: 1,
            reverseCount: playedCards.length,
            reverseActsAsSkipInTwo: true
        });
        return { ok: true };
    }

    finalizeTurnAdvance(match, { skipSteps: 1 });
    return { ok: true };
}

function getGameRef(chatId, gameId) {
    return ref(db, `unoGames/${chatId}/${gameId}`);
}

async function runAtomicMatchUpdate(mutatorFn) {
    const { chatId, gameId } = unoUiState;
    if (!chatId || !gameId) return null;
    const gRef = getGameRef(chatId, gameId);
    let outcomeMeta = null;
    const res = await runTransaction(gRef, (curr) => {
        if (!curr || typeof curr !== 'object') return curr;
        const next = cloneMatchForMutation(curr);
        const result = mutatorFn(next);
        if (result === false) return; // abort
        outcomeMeta = result;
        next.updatedAt = Date.now();
        return next;
    });
    return { committed: res.committed, val: res.snapshot?.val(), meta: outcomeMeta };
}

function clearDrawAnimations() {
    if (Array.isArray(unoUiState.drawAnimTimers)) {
        unoUiState.drawAnimTimers.forEach((t) => clearTimeout(t));
        unoUiState.drawAnimTimers = [];
    }
    const animLayer = document.getElementById('orion-uno-anim-layer');
    if (animLayer) {
        animLayer.innerHTML = '';
    }
}

function ensureUnoModalDom() {
    let modal = document.getElementById('orion-uno-modal');
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = 'orion-uno-modal';
    modal.className = 'orion-uno-modal orion-game-fullscreen';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', 'UNO: Show Em No Mercy');
    modal.style.display = 'none';
    modal.innerHTML = `<div class="uno-shell" id="orion-uno-shell"></div><div class="uno-anim-layer" id="orion-uno-anim-layer" aria-hidden="true"></div>`;
    document.body.appendChild(modal);

    return modal;
}

function getUnoSessionStatusPayload() {
    const match = unoUiState.matchData;
    if (!match || !unoUiState.chatId || !unoUiState.gameId) return null;
    const ordered = getOrderedSeats(match);
    const curUid = ordered[match.turnIndex || 0];
    const myUid = getMyUid();
    const isMyTurn = match.status === 'playing' && curUid === myUid && !match.players?.[myUid]?.eliminated;
    let statusText = 'Tap to Return';
    if (match.status === 'lobby') {
        statusText = `Lobby (${ordered.length} players)`;
    } else if (match.status === 'finished') {
        statusText = 'Match Finished';
    } else if (isMyTurn) {
        const pd = Number(match.pendingDraw || 0);
        if (match.pendingSkip?.targetUid === myUid) {
            statusText = 'Your Turn! (Incoming Skip)';
        } else {
            statusText = pd > 0 ? `Your Turn! (+${pd} Stack)` : 'Your Turn!';
        }
    } else {
        const turnName = match.players?.[curUid]?.name || 'Opponent';
        statusText = `${turnName}'s Turn`;
    }
    return {
        type: 'uno',
        chatId: unoUiState.chatId,
        gameId: unoUiState.gameId,
        title: 'UNO',
        icon: '🃏',
        statusText,
        isYourTurn: Boolean(isMyTurn),
        minimized: Boolean(unoUiState.minimized),
        listenerRef: unoUiState.matchUnsub,
        onMinimize: () => {
            unoUiState.minimized = true;
            syncModalVisibility();
        },
        onRestore: () => {
            unoUiState.minimized = false;
            syncModalVisibility();
            renderUnoOverlay();
        },
        onLeave: () => {
            requestLeaveUnoMatch();
        }
    };
}

function syncModalVisibility() {
    const modal = document.getElementById('orion-uno-modal');
    const hasMatch = Boolean(unoUiState.chatId && unoUiState.gameId && unoUiState.matchData);

    if (modal) {
        const wasVisible = modal.style.display === 'flex';
        const shouldShow = Boolean(hasMatch && !unoUiState.minimized);
        modal.style.display = shouldShow ? 'flex' : 'none';
        if (shouldShow && !wasVisible) {
            window.Orion?.pushMobileNavState?.('uno');
        }
    }
    if (hasMatch) {
        const payload = getUnoSessionStatusPayload();
        if (payload && typeof window.Orion?.setActiveGameSession === 'function') {
            window.Orion.setActiveGameSession(payload);
        }
        if (unoUiState.minimized && payload) {
            window.Orion?.minimizedGame?.show?.({
                id: 'uno',
                title: 'UNO No Mercy',
                icon: payload.icon,
                statusText: payload.statusText,
                isYourTurn: payload.isYourTurn,
                onRestore: payload.onRestore,
                onLeave: payload.onLeave
            });
        } else {
            window.Orion?.minimizedGame?.hide?.('uno');
        }
        window.Orion?.native?.keepAwake?.[unoUiState.minimized ? 'allowSleep' : 'keepAwake']?.('uno');
    } else {
        window.Orion?.minimizedGame?.hide?.('uno');
        window.Orion?.native?.keepAwake?.allowSleep?.('uno');
        if (window.Orion?.activeGame?.type === 'uno') {
            window.Orion?.clearActiveGameSession?.('uno');
        }
    }
}

async function requestLeaveUnoMatch() {
    const match = unoUiState.matchData;
    if (!match) {
        detachUnoMatchListener();
        return;
    }
    if (match.status === 'lobby') {
        await closeOrDeleteLobby();
        return;
    }
    if (match.status === 'finished') {
        detachUnoMatchListener();
        return;
    }
    const doConfirm = typeof window.confirmCloseActiveGame === 'function'
        ? (cb) => window.confirmCloseActiveGame(true, cb)
        : (cb) => { if (window.confirm('Leave this active UNO match?')) cb(); };
    doConfirm(async () => {
        const myUid = getMyUid();
        if (myUid && unoUiState.chatId && unoUiState.gameId) {
            await runAtomicMatchUpdate((next) => {
                if (!next || next.status !== 'playing') return false;
                const p = next.players?.[myUid];
                if (!p || p.eliminated) return false;
                const seats = getOrderedSeats(next);
                const wasMyTurn = seats[next.turnIndex || 0] === myUid;
                p.eliminated = true;
                p.eliminatedAt = Date.now();
                p.eliminatedReason = 'left';
                if (next.unoVulnerableUid === myUid) next.unoVulnerableUid = null;
                if (next.pendingSkip?.targetUid === myUid) next.pendingSkip = null;
                pushMatchLog(next, `🚪 ${p.name || 'Player'} left the UNO match.`);
                if (!checkAndFinalizeWinner(next) && wasMyTurn) {
                    next.phase = 'turn';
                    next.pendingChoiceUid = null;
                    finalizeTurnAdvance(next, { skipSteps: 1 });
                }
                return true;
            }).catch(() => {});
        }
        detachUnoMatchListener();
    });
}

function detachUnoMatchListener() {
    if (typeof unoUiState.matchUnsub === 'function') {
        try { unoUiState.matchUnsub(); } catch (_) {}
        unoUiState.matchUnsub = null;
    }
    if (unoUiState.playerDisconnectRef) {
        try { onDisconnect(unoUiState.playerDisconnectRef).cancel(); } catch (_) {}
        unoUiState.playerDisconnectRef = null;
    }
    clearDrawAnimations();
    unoUiState.chatId = null;
    unoUiState.gameId = null;
    unoUiState.matchData = null;
    unoUiState.selectedCardIds = [];
    unoUiState.pendingWildChoice = null;
    unoUiState.lastPlayedDrawEventId = null;
    unoUiState.lastHandScrollLeft = 0;
    unoUiState.minimized = false;
    syncModalVisibility();
}

async function createLobbyInChat(chatId) {
    if (!auth.currentUser) {
        showNotification('Please sign in to play UNO No Mercy.', 'error');
        return;
    }
    if (!chatId || isSystemChannelId(chatId) || isSavedMessagesChatId(chatId)) {
        showNotification('Play UNO No Mercy inside a DM or group chat.', 'info');
        return;
    }
    if (!auth.currentUser) return;

    const myProfile = getMyDisplayProfile();
    const gameRef = push(ref(db, `unoGames/${chatId}`));
    const gameId = gameRef.key;

    const initialLobby = {
        id: gameId,
        chatId,
        type: 'uno',
        gameType: 'UNO No Mercy',
        status: 'lobby',
        phase: 'lobby',
        hostUid: myProfile.uid,
        hostName: myProfile.name,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        playerOrder: [myProfile.uid],
        players: {
            [myProfile.uid]: {
                uid: myProfile.uid,
                name: myProfile.name,
                avatar: myProfile.avatar,
                joinedAt: Date.now(),
                eliminated: false,
                hand: []
            }
        }
    };

    await set(gameRef, initialLobby);

    let inviteMsgId = null;
    const inviteText = `🃏 ${myProfile.name} started a game of UNO: Show 'Em No Mercy! Tap Join to play.`;
    const invitePreview = `🃏 Started UNO: Show 'Em No Mercy!`;
    if (typeof window.Orion?.sendGameInviteMessage === 'function') {
        inviteMsgId = await window.Orion.sendGameInviteMessage({
            chatId,
            gameId,
            gameType: 'uno',
            type: 'uno',
            text: inviteText,
            previewText: invitePreview,
            gameStatus: 'lobby'
        });
    } else {
        const msgBase = getChatMessagesBasePath(chatId, myProfile.uid);
        if (msgBase) {
            const msgRef = push(ref(db, msgBase));
            inviteMsgId = msgRef.key;
            await set(msgRef, {
                sender: myProfile.uid,
                sender_id: myProfile.uid,
                senderId: myProfile.uid,
                uid: myProfile.uid,
                sender_name: myProfile.name,
                senderName: myProfile.name,
                text: inviteText,
                gameInvite: true,
                isGameInvite: true,
                gameType: 'uno',
                type: 'uno',
                gameId,
                gameStatus: 'lobby',
                createdAt: serverTimestamp(),
                timestamp: Date.now()
            });
            if (typeof window.scrollToBottom === 'function') window.scrollToBottom();
        }
    }
    if (inviteMsgId) {
        await update(ref(db, `unoGames/${chatId}/${gameId}`), { inviteMsgId }).catch(() => {});
    }

    await openLobby(chatId, gameId);
}

async function openLobby(chatId, gameId) {
    if (!chatId || !gameId || !isUnoParticipantAllowed()) return;

    ensureUnoModalDom();
    if (unoUiState.chatId === chatId && unoUiState.gameId === gameId && unoUiState.matchData && typeof unoUiState.matchUnsub === 'function') {
        unoUiState.minimized = false;
        syncModalVisibility();
        renderUnoOverlay();
        return;
    }
    detachUnoMatchListener();

    const gRef = getGameRef(chatId, gameId);
    const snap = await get(gRef);
    if (!snap.exists()) {
        showNotification('This UNO No Mercy lobby has closed or expired.', 'info');
        return;
    }

    const initialVal = snap.val();
    const myProfile = getMyDisplayProfile();

    if (initialVal.status === 'lobby' && !initialVal.players?.[myProfile.uid]) {
        const currentCount = Object.keys(initialVal.players || {}).length;
        if (currentCount >= UNO_MAX_PLAYERS) {
            showNotification(`UNO No Mercy lobby is full (${UNO_MAX_PLAYERS} players max).`, 'error');
            return;
        }
        await runTransaction(gRef, (curr) => {
            if (!curr || curr.status !== 'lobby') return curr;
            const next = cloneMatchForMutation(curr);
            if (!next.players) next.players = {};
            if (!Array.isArray(next.playerOrder)) next.playerOrder = Object.keys(next.players);
            if (!next.players[myProfile.uid] && next.playerOrder.length < UNO_MAX_PLAYERS) {
                next.players[myProfile.uid] = {
                    uid: myProfile.uid,
                    name: myProfile.name,
                    avatar: myProfile.avatar,
                    joinedAt: Date.now(),
                    eliminated: false,
                    hand: []
                };
                if (!next.playerOrder.includes(myProfile.uid)) {
                    next.playerOrder.push(myProfile.uid);
                }
                next.updatedAt = Date.now();
            }
            return next;
        });
    } else if (initialVal.status === 'playing' && !initialVal.players?.[myProfile.uid]) {
        showNotification('This UNO match has already started.', 'info');
        return;
    }

    unoUiState.chatId = chatId;
    unoUiState.gameId = gameId;
    unoUiState.minimized = false;
    if (initialVal?.lastDrawEvent?.id && (Date.now() - Number(initialVal.lastDrawEvent.timestamp || 0)) > 2500) {
        unoUiState.lastPlayedDrawEventId = initialVal.lastDrawEvent.id;
        unoUiState.seenStatDrawEventIds = unoUiState.seenStatDrawEventIds || new Set();
        unoUiState.seenStatDrawEventIds.add(initialVal.lastDrawEvent.id);
    }

    unoUiState.matchUnsub = onValue(gRef, (mSnap) => {
        const val = mSnap.val();
        if (!val) {
            detachUnoMatchListener();
            showNotification('UNO lobby was closed.', 'info');
            return;
        }
        const wasInit = Boolean(unoUiState.matchData);
        const prevOrdered = unoUiState.matchData ? getOrderedSeats(unoUiState.matchData) : [];
        const prevTurnUid = unoUiState.matchData ? prevOrdered[unoUiState.matchData.turnIndex || 0] : null;
        unoUiState.matchData = val;

        // Native Android UNO turn notification when minimized or backgrounded
        if (wasInit && val.status === 'playing') {
            const myUidNotif = getMyUid();
            const newOrdered = getOrderedSeats(val);
            const newTurnUid = newOrdered[val.turnIndex || 0] || null;
            const ln = window.Orion?.native?.localNotifications;
            const gamePrefs = ln?.getPrefs?.() || { gameAlerts: true };
            const shouldAlert = Boolean(unoUiState.minimized || window.Orion?.native?.isAppInBackground?.() || document.hidden);
            if (myUidNotif && shouldAlert && gamePrefs.gameAlerts !== false && ln?.isAvailable?.() && newTurnUid === myUidNotif && prevTurnUid !== myUidNotif && !val.players?.[myUidNotif]?.eliminated) {
                const dk = `uno_turn_${gameId}_${val.turnSeq || val.updatedAt || Date.now()}_${myUidNotif}`;
                if (!ln.markAndCheckDuplicate(dk)) {
                    ln.schedule({
                        id: ln.makeNotifId(dk),
                        title: '🃏 UNO No Mercy — Your Turn!',
                        body: 'Tap to play a card or draw',
                        channelId: 'orion_games',
                        extra: { kind: 'game', game: 'uno', gameId, chatId }
                    }).catch(() => {});
                }
            }
        }
        // Track own drawn cards & Mercy Rule eliminations without double-counting
        try {
            const myUidStat = getMyUid();
            if (myUidStat && val.players?.[myUidStat]) {
                unoUiState.seenStatDrawEventIds = unoUiState.seenStatDrawEventIds || new Set();
                unoUiState.seenStatKoKeys = unoUiState.seenStatKoKeys || new Set();
                const drawEvt = val.lastDrawEvent;
                if (drawEvt?.id && drawEvt.targetUid === myUidStat && !unoUiState.seenStatDrawEventIds.has(drawEvt.id)) {
                    const evtAgeMs = Date.now() - Number(drawEvt.timestamp || 0);
                    unoUiState.seenStatDrawEventIds.add(drawEvt.id);
                    const drawCnt = Number(drawEvt.count || 0);
                    if (drawCnt > 0 && evtAgeMs < 15000) {
                        window.Orion?.stats?.trackGame?.({
                            gameId: 'uno_no_mercy',
                            extra: { unoCardsDrawn: drawCnt }
                        });
                    }
                }
                if (val.players[myUidStat].eliminated === true) {
                    const elimAt = Number(val.players[myUidStat].eliminatedAt || 0);
                    const isFreshElim = !elimAt || (Date.now() - elimAt < 30000);
                    const koKey = `${gameId}:${val.startedAt || 0}:ko`;
                    if (isFreshElim && !unoUiState.seenStatKoKeys.has(koKey)) {
                        unoUiState.seenStatKoKeys.add(koKey);
                        window.Orion?.stats?.trackGame?.({
                            gameId: 'uno_no_mercy',
                            extra: { unoMercyEliminations: 1 }
                        });
                    }
                }
            }
        } catch (_) {}
        handlePostMatchEffects(val);
        syncModalVisibility();
        renderUnoOverlay();
        requestAnimationFrame(() => maybeTriggerDrawEventAnimation(val));
    });
}

async function handlePostMatchEffects(match) {
    if (!match || match.status !== 'finished') return;
    const { chatId, gameId } = unoUiState;
    if (!chatId || !gameId) return;
    const myUid = getMyUid();

    // Update invite message as finished cleanly
    if (match.hostUid === myUid && match.inviteMsgId && !match.summaryPosted) {
        const marked = await runAtomicMatchUpdate((next) => {
            if (next.summaryPosted) return false;
            next.summaryPosted = true;
            return true;
        });
        if (marked?.committed) {
            const winName = match.players?.[match.winnerUid]?.name || 'Winner';
            const reasonTxt = match.winReason === 'last_standing'
                ? 'Last Player Standing (NO MERCY KO!)'
                : 'Emptied their hand!';
            const msgBase = getChatMessagesBasePath(chatId, myUid);
            if (msgBase) {
                push(ref(db, msgBase)).then((r) => set(r, {
                    sender_id: 'system',
                    sender_name: 'UNO No Mercy',
                    text: `\u{1F3C6} **${winName}** won UNO No Mercy \u{2014} ${reasonTxt}`,
                    createdAt: serverTimestamp(),
                    timestamp: Date.now()
                })).catch(() => {});
            }
            update(ref(db, `messages/${chatId}/${match.inviteMsgId}`), { expired: true }).catch(() => {});
        }
    }

    // Record Year-in-Review stats for every participating client (wins AND losses)
    if (match.players?.[myUid]) {
        const statRoundKey = `${gameId}:${match.startedAt || match.finishedAt || 0}`;
        window.Orion?.stats?.trackGame?.({
            gameId: 'uno_no_mercy',
            played: 1,
            won: match.winnerUid === myUid ? 1 : 0,
            roundKey: statRoundKey
        });
    }

    // Record Games Leaderboard points cleanly once per match per client
    if (unoUiState.recordedLbGameId !== gameId && match.players?.[myUid]) {
        unoUiState.recordedLbGameId = gameId;
        if (typeof window.recordOrionGameLeaderboardResult === 'function') {
            const koBonus = Number(match.koCounts?.[myUid] || 0) * 5;
            const winBonus = match.winnerUid === myUid ? 25 : 0;
            if (winBonus + koBonus > 0) {
                window.recordOrionGameLeaderboardResult(gameId, chatId, 'uno', match);
            }
        }
    }
}

async function toggleJoinLobby() {
    const match = unoUiState.matchData;
    const myProfile = getMyDisplayProfile();
    if (!match || match.status !== 'lobby') return;
    const inLobby = Boolean(match.players?.[myProfile.uid]);

    if (inLobby && match.hostUid === myProfile.uid) {
        await closeOrDeleteLobby();
        return;
    }

    await runAtomicMatchUpdate((next) => {
        if (next.status !== 'lobby') return false;
        if (!next.players) next.players = {};
        if (!Array.isArray(next.playerOrder)) next.playerOrder = Object.keys(next.players);

        if (inLobby) {
            delete next.players[myProfile.uid];
            next.playerOrder = next.playerOrder.filter((u) => u !== myProfile.uid);
        } else {
            if (next.playerOrder.length >= UNO_MAX_PLAYERS) return false;
            next.players[myProfile.uid] = {
                uid: myProfile.uid,
                name: myProfile.name,
                avatar: myProfile.avatar,
                joinedAt: Date.now(),
                eliminated: false,
                hand: []
            };
            if (!next.playerOrder.includes(myProfile.uid)) {
                next.playerOrder.push(myProfile.uid);
            }
        }
        return true;
    });
}

async function closeOrDeleteLobby() {
    const { chatId, gameId, matchData } = unoUiState;
    if (!chatId || !gameId) return;
    const myUid = getMyUid();
    if (matchData?.inviteMsgId && matchData?.hostUid === myUid) {
        update(ref(db, `messages/${chatId}/${matchData.inviteMsgId}`), { expired: true }).catch(() => {});
    }
    if (matchData?.hostUid === myUid || matchData?.status === 'lobby') {
        await remove(getGameRef(chatId, gameId)).catch(() => {});
    }
    detachUnoMatchListener();
}

async function startMatchFromLobby() {
    const myUid = getMyUid();
    const res = await runAtomicMatchUpdate((next) => {
        if (next.status !== 'lobby' || next.hostUid !== myUid) return false;
        const seats = getOrderedSeats(next);
        if (seats.length < UNO_MIN_PLAYERS) return false;

        const deck = createNoMercyDeck();
        seats.forEach((uid) => {
            const p = next.players[uid];
            p.eliminated = false;
            p.eliminatedAt = null;
            p.eliminatedReason = null;
            p.hand = deck.splice(0, UNO_STARTING_HAND);
        });

        // Pick a clean non-wild number card as starting discard card
        let startIdx = deck.findIndex((c) => c.kind === 'number' && COLOR_LIST.includes(c.color));
        if (startIdx === -1) startIdx = 0;
        const [startCard] = deck.splice(startIdx, 1);

        next.status = 'playing';
        next.phase = 'turn';
        next.direction = 1;
        next.turnIndex = 0;
        next.drawPile = deck;
        next.discardPile = startCard ? [startCard] : [];
        next.activeColor = startCard?.color && COLOR_LIST.includes(startCard.color) ? startCard.color : 'red';
        next.pendingDraw = 0;
        next.lastDrawCardValue = 0;
        next.requiredStackValue = 0;
        next.pendingSkip = null;
        next.pendingChoiceUid = null;
        next.unoCalled = {};
        next.unoVulnerableUid = null;
        next.koCounts = {};
        next.lastAttackUid = null;
        next.lastKoBanner = null;
        next.rouletteReveal = null;
        next.lastDrawEvent = null;
        next.drawnPlayableCardId = null;
        next.drawnPlayableUid = null;
        next.drawnPlayableAt = null;
        next.startedAt = Date.now();
        next.logs = [{ text: `🃏 Match started! Opening card: ${getCardName(startCard)}.`, at: Date.now() }];
        return true;
    });
    if (res?.committed) {
        clearDrawAnimations();
        unoUiState.lastPlayedDrawEventId = null;
    } else {
        showNotification('Need at least 2 players to start!', 'info');
    }
}

async function restartNewRoundInSameLobby() {
    const myUid = getMyUid();
    await runAtomicMatchUpdate((next) => {
        if (next.hostUid !== myUid) return false;
        const seats = getOrderedSeats(next);
        if (seats.length < UNO_MIN_PLAYERS) return false;

        const deck = createNoMercyDeck();
        seats.forEach((uid) => {
            const p = next.players[uid];
            p.eliminated = false;
            p.eliminatedAt = null;
            p.eliminatedReason = null;
            p.hand = deck.splice(0, UNO_STARTING_HAND);
        });

        let startIdx = deck.findIndex((c) => c.kind === 'number' && COLOR_LIST.includes(c.color));
        if (startIdx === -1) startIdx = 0;
        const [startCard] = deck.splice(startIdx, 1);

        next.status = 'playing';
        next.phase = 'turn';
        next.direction = 1;
        next.turnIndex = 0;
        next.drawPile = deck;
        next.discardPile = startCard ? [startCard] : [];
        next.activeColor = startCard?.color && COLOR_LIST.includes(startCard.color) ? startCard.color : 'red';
        next.pendingDraw = 0;
        next.lastDrawCardValue = 0;
        next.requiredStackValue = 0;
        next.pendingSkip = null;
        next.pendingChoiceUid = null;
        next.unoCalled = {};
        next.unoVulnerableUid = null;
        next.koCounts = {};
        next.winnerUid = null;
        next.winReason = null;
        next.summaryPosted = false;
        next.lastAttackUid = null;
        next.lastKoBanner = null;
        next.rouletteReveal = null;
        next.lastDrawEvent = null;
        next.drawnPlayableCardId = null;
        next.drawnPlayableUid = null;
        next.drawnPlayableAt = null;
        next.logs = [{ text: `🔄 Rematch started! Opening card: ${getCardName(startCard)}.`, at: Date.now() }];
        return true;
    });
    clearDrawAnimations();
    unoUiState.lastPlayedDrawEventId = null;
    unoUiState.recordedLbGameId = null;
    unoUiState.selectedCardIds = [];
}

async function submitSelectedCardsPlay(chosenWildColor = null) {
    const myUid = getMyUid();
    const match = unoUiState.matchData;
    const candidateIds = (chosenWildColor && unoUiState.pendingWildChoice?.cardIds?.length)
        ? unoUiState.pendingWildChoice.cardIds
        : unoUiState.selectedCardIds;
    if (!match || !Array.isArray(candidateIds) || candidateIds.length === 0) return;

    const hand = match.players?.[myUid]?.hand || [];
    const selectedCards = candidateIds
        .map((id) => hand.find((c) => c.id === id))
        .filter(Boolean);

    const legality = canPlaySelectedCards(selectedCards, match);
    if (!legality.valid) {
        showNotification(legality.reason || 'Cannot play selected cards.', 'error');
        return;
    }

    const playedIdSet = new Set(candidateIds);
    const isGoingOut = hand.filter((c) => !playedIdSet.has(c.id)).length === 0;
    const needsWild = !isGoingOut && requiresWildColorChoice(selectedCards);
    if (needsWild && !chosenWildColor) {
        unoUiState.pendingWildChoice = { cardIds: [...candidateIds] };
        renderUnoOverlay();
        return;
    }

    const cardIdsToPlay = [...candidateIds];
    unoUiState.pendingWildChoice = null;
    unoUiState.selectedCardIds = [];

    let txError = null;
    const res = await runAtomicMatchUpdate((next) => {
        const result = executeCardPlayOnMatch(next, myUid, cardIdsToPlay, chosenWildColor);
        if (!result.ok) {
            txError = result.error || null;
            return false;
        }
        return result;
    });

    if (!res?.committed) {
        showNotification(txError || 'Move could not be completed (table state changed).', 'info');
    } else {
        const hasPlus10 = selectedCards.some((c) => c.value === 'wild_draw10');
        if (hasPlus10) {
            window.Orion?.native?.haptics?.notification?.('WARNING');
            window.Orion?.native?.haptics?.impact?.('HEAVY');
        } else {
            window.Orion?.native?.haptics?.impact?.('MEDIUM');
        }
        const plusCardsCount = selectedCards.filter((c) => isDrawCard(c)).length;
        if (plusCardsCount > 0) {
            window.Orion?.stats?.trackGame?.({
                gameId: 'uno_no_mercy',
                extra: { unoPlusCardsPlayed: plusCardsCount }
            });
        }
    }
}

async function acceptPendingSkip() {
    const myUid = getMyUid();
    const match = unoUiState.matchData;
    if (!match || match.status !== 'playing' || !match.pendingSkip || match.pendingSkip.targetUid !== myUid) return;

    unoUiState.selectedCardIds = [];
    unoUiState.pendingWildChoice = null;

    await runAtomicMatchUpdate((next) => {
        if (next.status !== 'playing' || !next.pendingSkip || next.pendingSkip.targetUid !== myUid) return false;
        const player = next.players?.[myUid];
        next.pendingSkip = null;
        next.phase = 'turn';
        next.pendingChoiceUid = null;
        pushMatchLog(next, `🚫 ${player?.name || 'Player'} was skipped!`);
        finalizeTurnAdvance(next, { skipSteps: 1 });
        return true;
    });
}

async function passAfterSingleDraw() {
    const myUid = getMyUid();
    const match = unoUiState.matchData;
    if (!match || match.status !== 'playing' || match.phase !== 'turn') return;
    const ordered = getOrderedSeats(match);
    if (ordered[match.turnIndex || 0] !== myUid) return;

    unoUiState.selectedCardIds = [];
    unoUiState.pendingWildChoice = null;

    await runAtomicMatchUpdate((next) => {
        const seats = getOrderedSeats(next);
        if (seats[next.turnIndex || 0] !== myUid || next.status !== 'playing' || next.phase !== 'turn') return false;
        if (next.drawnPlayableUid !== myUid) return false;
        const player = next.players[myUid];
        if (!player || player.eliminated) return false;

        next.drawnPlayableCardId = null;
        next.drawnPlayableUid = null;
        next.drawnPlayableAt = null;
        pushMatchLog(next, `${player.name} kept the drawn card and passed.`);
        finalizeTurnAdvance(next, { skipSteps: 1 });
        return true;
    });
}

async function handleDeckDrawClick() {
    const myUid = getMyUid();
    const match = unoUiState.matchData;
    if (!match || match.status !== 'playing' || match.phase !== 'turn') return;
    const ordered = getOrderedSeats(match);
    if (ordered[match.turnIndex || 0] !== myUid) return;

    if (Number(match.pendingDraw || 0) === 0 && match.drawnPlayableUid === myUid && match.drawnPlayableCardId) {
        showNotification('Play your drawn card or tap Pass / Keep.', 'info');
        return;
    }

    unoUiState.selectedCardIds = [];
    unoUiState.pendingWildChoice = null;

    await runAtomicMatchUpdate((next) => {
        const seats = getOrderedSeats(next);
        if (seats[next.turnIndex || 0] !== myUid || next.status !== 'playing' || next.phase !== 'turn') return false;
        const player = next.players[myUid];
        if (!player || player.eliminated) return false;
        if (!Array.isArray(player.hand)) player.hand = [];

        const pendingDraw = Number(next.pendingDraw || 0);
        if (pendingDraw > 0) {
            const drawn = drawCardsFromDeck(next, pendingDraw);
            player.hand.push(...drawn);
            next.drawnPlayableCardId = null;
            next.drawnPlayableUid = null;
            next.drawnPlayableAt = null;
            next.lastDrawEvent = {
                id: createDrawEventId(),
                targetUid: myUid,
                targetName: player.name || 'Player',
                mode: 'penalty',
                chosenColor: null,
                cards: [],
                count: drawn.length,
                timestamp: Date.now()
            };
            pushMatchLog(next, `💥 ${player.name} took the stack and drew +${drawn.length} cards!`);
            next.pendingDraw = 0;
            next.requiredStackValue = 0;
            if (next.unoCalled && next.unoCalled[myUid]) delete next.unoCalled[myUid];
            if (next.unoVulnerableUid === myUid) next.unoVulnerableUid = null;

            applyMercyCheck(next, myUid, next.lastAttackUid || null);
            next.lastAttackUid = null;
            if (!checkAndFinalizeWinner(next)) {
                finalizeTurnAdvance(next, { skipSteps: 1 });
            }
            return true;
        }

        // Normal turn (pendingDraw === 0): always draw strictly 1 card
        if (next.drawnPlayableUid === myUid && next.drawnPlayableCardId) return false;

        const one = drawCardsFromDeck(next, 1);
        if (one.length === 0) {
            next.drawnPlayableCardId = null;
            next.drawnPlayableUid = null;
            next.drawnPlayableAt = null;
            pushMatchLog(next, `${player.name} tried to draw (deck exhausted) and passed.`);
            finalizeTurnAdvance(next, { skipSteps: 1 });
            return true;
        }

        const drawnCard = one[0];
        player.hand.push(drawnCard);
        if (next.unoCalled && next.unoCalled[myUid]) delete next.unoCalled[myUid];
        if (next.unoVulnerableUid === myUid) next.unoVulnerableUid = null;

        next.lastDrawEvent = {
            id: createDrawEventId(),
            targetUid: myUid,
            targetName: player.name || 'Player',
            mode: 'single',
            chosenColor: null,
            cards: [],
            count: 1,
            timestamp: Date.now()
        };

        if (applyMercyCheck(next, myUid, null)) {
            next.drawnPlayableCardId = null;
            next.drawnPlayableUid = null;
            next.drawnPlayableAt = null;
            if (!checkAndFinalizeWinner(next)) {
                finalizeTurnAdvance(next, { skipSteps: 1 });
            }
            return true;
        }

        if (isSingleLeadCardLegal(drawnCard, next)) {
            next.drawnPlayableCardId = drawnCard.id;
            next.drawnPlayableUid = myUid;
            next.drawnPlayableAt = Date.now();
            pushMatchLog(next, `${player.name} drew 1 playable card!`);
        } else {
            next.drawnPlayableCardId = null;
            next.drawnPlayableUid = null;
            next.drawnPlayableAt = null;
            pushMatchLog(next, `${player.name} drew 1 card and passed.`);
            finalizeTurnAdvance(next, { skipSteps: 1 });
        }
        return true;
    });
}

async function resolveZeroRotationChoice(shouldRotate) {
    const myUid = getMyUid();
    await runAtomicMatchUpdate((next) => {
        if (next.status !== 'playing' || next.phase !== 'zero_choice' || next.pendingChoiceUid !== myUid) return false;
        const active = getActiveSeats(next);
        if (shouldRotate && active.length >= 2) {
            const dir = (next.direction || 1) >= 0 ? 1 : -1;
            const snapshotHands = active.map((uid) => [...(next.players[uid].hand || [])]);
            for (let i = 0; i < active.length; i++) {
                const receiverIdx = (i + dir + active.length) % active.length;
                const receiverUid = active[receiverIdx];
                next.players[receiverUid].hand = snapshotHands[i];
                if (next.players[receiverUid].hand.length === 1) {
                    next.unoCalled = next.unoCalled || {};
                    next.unoCalled[receiverUid] = true;
                }
            }
            pushMatchLog(next, `🔄 ${next.players[myUid]?.name || 'Player'} rotated everyone's hands!`);
        } else {
            pushMatchLog(next, `${next.players[myUid]?.name || 'Player'} played 0 and kept hands as-is.`);
        }
        next.phase = 'turn';
        next.pendingChoiceUid = null;
        if (!checkAndFinalizeWinner(next)) {
            finalizeTurnAdvance(next, { skipSteps: 1 });
        }
        return true;
    });
}

async function resolveSevenSwapTarget(targetUid) {
    const myUid = getMyUid();
    if (targetUid !== null && (!targetUid || targetUid === myUid)) return;
    await runAtomicMatchUpdate((next) => {
        if (next.status !== 'playing' || next.phase !== 'seven_choice' || next.pendingChoiceUid !== myUid) return false;
        const me = next.players?.[myUid];
        if (!me) return false;

        if (targetUid === null) {
            pushMatchLog(next, `${me.name || 'Player'} kept their hand`);
        } else {
            const target = next.players?.[targetUid];
            if (!target || target.eliminated) return false;
            const myHand = [...(me.hand || [])];
            const targetHand = [...(target.hand || [])];
            me.hand = targetHand;
            target.hand = myHand;
            if (me.hand.length === 1) {
                next.unoCalled = next.unoCalled || {};
                next.unoCalled[myUid] = true;
            }
            if (target.hand.length === 1) {
                next.unoCalled = next.unoCalled || {};
                next.unoCalled[targetUid] = true;
            }
            pushMatchLog(next, `🤝 ${me.name} swapped hands with ${target.name} (${targetHand.length} ↔ ${myHand.length} cards)!`);
        }

        next.phase = 'turn';
        next.pendingChoiceUid = null;
        if (!checkAndFinalizeWinner(next)) {
            finalizeTurnAdvance(next, { skipSteps: 1 });
        }
        return true;
    });
}

async function resolveRouletteColorChoice(chosenColor) {
    const myUid = getMyUid();
    if (!COLOR_LIST.includes(chosenColor)) return;
    await runAtomicMatchUpdate((next) => {
        if (next.status !== 'playing' || !isRoulettePhase(next.phase) || next.pendingChoiceUid !== myUid) return false;
        const victim = next.players[myUid];
        if (!victim || victim.eliminated) return false;
        if (!Array.isArray(victim.hand)) victim.hand = [];

        const revealed = [];
        let matched = false;
        while (true) {
            const one = drawCardsFromDeck(next, 1);
            if (one.length === 0) break;
            const c = one[0];
            revealed.push(c);
            victim.hand.push(c);
            if (victim.hand.length > UNO_MAX_HAND) break;
            if (!isWildCard(c) && c.color === chosenColor) {
                matched = true;
                break;
            }
        }

        const nowTs = Date.now();
        next.activeColor = chosenColor;
        next.drawnPlayableCardId = null;
        next.drawnPlayableUid = null;
        next.drawnPlayableAt = null;
        next.rouletteReveal = {
            uid: myUid,
            name: victim.name || 'Player',
            color: chosenColor,
            cards: revealed.slice(-12),
            totalDrawn: revealed.length,
            matched,
            at: nowTs
        };
        next.lastDrawEvent = {
            id: createDrawEventId(),
            targetUid: myUid,
            targetName: victim.name || 'Player',
            mode: 'roulette',
            chosenColor,
            matched,
            cards: revealed.slice(-12),
            count: revealed.length,
            timestamp: nowTs
        };

        pushMatchLog(
            next,
            `🎡 Color Roulette (${COLOR_LABEL[chosenColor]}): ${victim.name} drew ${revealed.length} card${revealed.length === 1 ? '' : 's'} and lost their turn!`
        );

        if (next.unoCalled && next.unoCalled[myUid]) delete next.unoCalled[myUid];
        if (next.unoVulnerableUid === myUid) next.unoVulnerableUid = null;

        applyMercyCheck(next, myUid, next.lastAttackUid || null);
        next.lastAttackUid = null;
        next.phase = 'turn';
        next.pendingChoiceUid = null;

        if (!checkAndFinalizeWinner(next)) {
            finalizeTurnAdvance(next, { skipSteps: 1 });
        }
        return true;
    });
}

async function callUnoButton() {
    const myUid = getMyUid();
    await runAtomicMatchUpdate((next) => {
        if (next.status !== 'playing' || !next.players?.[myUid] || next.players[myUid].eliminated) return false;
        const handLen = (next.players[myUid].hand || []).length;
        if (handLen > 2 || handLen === 0) return false;
        if (!next.unoCalled) next.unoCalled = {};
        next.unoCalled[myUid] = true;
        if (next.unoVulnerableUid === myUid) next.unoVulnerableUid = null;
        pushMatchLog(next, `📣 ${next.players[myUid].name} shouted UNO!`);
        return true;
    });
}

async function catchUnprotectedUno() {
    const myUid = getMyUid();
    await runAtomicMatchUpdate((next) => {
        const targetUid = next.unoVulnerableUid;
        if (!targetUid || targetUid === myUid || next.status !== 'playing') return false;
        const target = next.players?.[targetUid];
        if (!target || target.eliminated) return false;
        const drawn = drawCardsFromDeck(next, 2);
        if (!Array.isArray(target.hand)) target.hand = [];
        target.hand.push(...drawn);
        next.unoVulnerableUid = null;
        if (next.unoCalled && next.unoCalled[targetUid]) delete next.unoCalled[targetUid];
        next.lastDrawEvent = {
            id: createDrawEventId(),
            targetUid,
            targetName: target.name || 'Player',
            mode: 'penalty',
            chosenColor: null,
            cards: [],
            count: drawn.length,
            timestamp: Date.now()
        };
        pushMatchLog(next, `🚨 ${next.players?.[myUid]?.name || 'Player'} caught ${target.name} not calling UNO! (+2 penalty cards)`);
        applyMercyCheck(next, targetUid, myUid);
        checkAndFinalizeWinner(next);
        return true;
    });
}

function computeUnoHandCardUiState(card, { match, myHand, isMyTurn, myPlayer, pendingDraw, reqStack, selectedCards, hasIncomingSkip }) {
    const orderIndex = unoUiState.selectedCardIds.indexOf(card.id);
    const isSelected = orderIndex >= 0;
    const isTopSelected = isSelected && unoUiState.selectedCardIds.length > 1 && orderIndex === unoUiState.selectedCardIds.length - 1;
    let playable = false;
    let dimmed = !isMyTurn || Boolean(myPlayer.eliminated);

    if (isMyTurn && !myPlayer.eliminated) {
        if (hasIncomingSkip) {
            playable = card.value === 'skip';
            dimmed = !playable && !isSelected;
        } else if (pendingDraw > 0) {
            playable = isDrawCard(card);
            dimmed = !playable && !isSelected;
        } else if (selectedCards.length === 0) {
            playable = isSingleLeadCardLegal(card, match, myHand);
            dimmed = !playable;
        } else if (isDrawCard(selectedCards[0])) {
            playable = isDrawCard(card);
            dimmed = !playable && !isSelected;
        } else {
            const leadVal = selectedCards[0].value;
            playable = card.value === leadVal;
            dimmed = !playable && !isSelected;
        }
    }
    return { orderIndex, isSelected, isTopSelected, playable, dimmed };
}

function buildUnoActionBarHtml({ match, myUid, myPlayer, isMyTurn, pendingDraw, reqStack, hasIncomingSkip, hasDrawnPlayable, hasAnyLegalSingle, selectedCards, playValidation, currentTurnUid }) {
    const selectedStackSum = selectedCards.reduce((acc, c) => acc + getCardDrawAmount(c), 0);
    if (myPlayer.eliminated) {
        return `<div class="uno-status-pill is-ko">💀 You were eliminated by the 25-card Mercy Rule</div>`;
    }
    if (match.status === 'playing' && isMyTurn) {
        if (hasIncomingSkip) {
            const skipReady = selectedCards.length > 0 && Boolean(playValidation?.valid);
            return `
                <div class="uno-action-group">
                    <button type="button" id="uno-play-selected-btn" class="uno-play-btn${skipReady ? ' is-skip-block' : ''}" ${skipReady ? '' : 'disabled'}>
                        Block &amp; Pass Skip${selectedCards.length > 1 ? ` (×${selectedCards.length})` : ''}
                    </button>
                    <button type="button" id="uno-accept-skip-btn" class="uno-draw-cta is-penalty">Accept Skip</button>
                </div>
            `;
        }
        if (pendingDraw > 0) {
            const stackReady = selectedCards.length > 0 && Boolean(playValidation?.valid);
            const effReq = reqStack > 0 ? reqStack : getEffectiveRequiredStackValue(match);
            const btnLabel = stackReady
                ? `Play Stack (+${selectedStackSum}) ✓`
                : `Need +${effReq} (Selected: +${selectedStackSum})`;
            return `
                <div class="uno-action-group">
                    <span class="uno-stack-calc${stackReady ? ' is-ready' : ''}">
                        ${stackReady ? `Defending: +${selectedStackSum} ≥ +${effReq} ✓` : `Need ≥ +${effReq} · Selected: +${selectedStackSum}`}
                    </span>
                    <button type="button" id="uno-play-selected-btn" class="uno-play-btn${stackReady ? ' is-stack-hot' : ''}" ${stackReady ? '' : 'disabled'}>
                        ${btnLabel}
                    </button>
                    <button type="button" id="uno-draw-btn" class="uno-draw-cta is-penalty">Draw +${pendingDraw}</button>
                </div>
            `;
        }
        const canPlay = Boolean(playValidation?.valid);
        const isOffensiveDrawCombo = selectedCards.length > 0 && isDrawCard(selectedCards[0]);
        const showTapAgainHint = selectedCards.length === 1 && canPlay;
        return `
            <div class="uno-action-group">
                <button type="button" id="uno-play-selected-btn" class="uno-play-btn${(isOffensiveDrawCombo && canPlay) ? ' is-stack-hot' : ''}" ${canPlay ? '' : 'disabled'}>
                    ${isOffensiveDrawCombo ? `Play Stack (+${selectedStackSum})` : (selectedCards.length > 1 ? `Play (${selectedCards.length})` : 'Play Card')}
                </button>
                ${hasDrawnPlayable ? `
                    <button type="button" id="uno-pass-turn-btn" class="uno-pass-btn">Pass / Keep</button>
                    <span class="uno-drawn-playable-pill">Play drawn card or Pass / Keep</span>
                ` : `
                    <button type="button" id="uno-draw-btn" class="uno-draw-cta${!hasAnyLegalSingle ? ' is-needed' : ''}">
                        Draw 1 Card
                    </button>
                `}
                ${showTapAgainHint ? `<span class="uno-tap-again-pill">${isOffensiveDrawCombo ? 'Tap again to play or add + cards' : 'Tap again to play'}</span>` : ''}
            </div>
        `;
    }
    if (match.status === 'playing') {
        const turnName = match.players?.[currentTurnUid]?.name || 'Opponent';
        const phaseNote = match.pendingSkip?.targetUid
            ? `${match.players?.[match.pendingSkip.targetUid]?.name || 'Player'} is deciding whether to block an incoming Skip...`
            : (match.phase === 'zero_choice'
                ? `${match.players?.[match.pendingChoiceUid]?.name || 'Player'} is deciding 0 hand rotation...`
                : (match.phase === 'seven_choice'
                    ? `${match.players?.[match.pendingChoiceUid]?.name || 'Player'} is choosing a 7 hand swap...`
                    : (isRoulettePhase(match.phase)
                        ? `${match.players?.[match.pendingChoiceUid]?.name || 'Player'} is spinning Color Roulette...`
                        : `Waiting on ${turnName}'s turn...`)));
        return `<div class="uno-status-pill">${escapeHTML(phaseNote)}</div>`;
    }
    return '';
}

function bindUnoActionBarEvents(container) {
    if (!container) return;
    container.querySelector('#uno-draw-btn')?.addEventListener('click', handleDeckDrawClick);
    container.querySelector('#uno-accept-skip-btn')?.addEventListener('click', acceptPendingSkip);
    container.querySelector('#uno-pass-turn-btn')?.addEventListener('click', passAfterSingleDraw);
    container.querySelector('#uno-play-selected-btn')?.addEventListener('click', () => submitSelectedCardsPlay(null));
}

function syncUnoHandSelectionInPlace(shell, ctx) {
    const { match, myUid, myPlayer, myHand, isMyTurn, pendingDraw, reqStack, hasIncomingSkip, hasDrawnPlayable, hasAnyLegalSingle, currentTurnUid } = ctx;
    unoUiState.selectedCardIds = unoUiState.selectedCardIds.filter((id) => myHand.some((c) => c.id === id));
    const selectedCards = unoUiState.selectedCardIds.map((id) => myHand.find((c) => c.id === id)).filter(Boolean);
    const playValidation = selectedCards.length > 0 ? canPlaySelectedCards(selectedCards, match) : null;

    const cardEls = shell.querySelectorAll('.uno-hand-fan .uno-card');
    cardEls.forEach((cardEl) => {
        const cid = cardEl.dataset.cardId;
        const card = myHand.find((c) => c.id === cid);
        if (!card) return;
        const { orderIndex, isSelected, isTopSelected, playable, dimmed } = computeUnoHandCardUiState(card, {
            match,
            myHand,
            isMyTurn,
            myPlayer,
            pendingDraw,
            reqStack,
            selectedCards,
            hasIncomingSkip
        });
        cardEl.classList.toggle('selected', isSelected);
        cardEl.classList.toggle('is-selected', isSelected);
        cardEl.classList.toggle('is-playable', playable);
        cardEl.classList.toggle('is-dimmed', dimmed);

        const inner = cardEl.querySelector('.uno-card-inner');
        if (inner) {
            let badge = inner.querySelector('.uno-card-select-order');
            if (orderIndex >= 0) {
                if (!badge) {
                    badge = document.createElement('span');
                    badge.className = 'uno-card-select-order';
                    inner.appendChild(badge);
                }
                badge.textContent = String(orderIndex + 1);
                badge.classList.toggle('is-top-card', isTopSelected);
            } else if (badge) {
                badge.remove();
            }

            let topTag = inner.querySelector('.uno-card-top-tag');
            if (isTopSelected) {
                if (!topTag) {
                    topTag = document.createElement('span');
                    topTag.className = 'uno-card-top-tag';
                    topTag.textContent = 'TOP';
                    inner.appendChild(topTag);
                }
            } else if (topTag) {
                topTag.remove();
            }
        }
    });

    const actionSlot = shell.querySelector('#uno-action-bar-slot');
    if (actionSlot) {
        actionSlot.innerHTML = buildUnoActionBarHtml({
            match,
            myUid,
            myPlayer,
            isMyTurn,
            pendingDraw,
            reqStack,
            hasIncomingSkip,
            hasDrawnPlayable,
            hasAnyLegalSingle,
            selectedCards,
            playValidation,
            currentTurnUid
        });
        bindUnoActionBarEvents(actionSlot);
    }
}

function renderUnoOverlay() {
    const shell = document.getElementById('orion-uno-shell');
    const match = unoUiState.matchData;
    if (!shell || !match) return;

    const myUid = getMyUid();
    const orderedSeats = getOrderedSeats(match);

    if (match.status === 'lobby') {
        const isHost = match.hostUid === myUid;
        const inLobby = Boolean(match.players?.[myUid]);
        const canStart = isHost && orderedSeats.length >= UNO_MIN_PLAYERS;

        const rosterHtml = orderedSeats.map((uid) => {
            const p = match.players[uid];
            const pic = p.avatar ? window.toDisplayableDriveImageUrl(p.avatar) : '';
            const isSeatHost = uid === match.hostUid;
            return `
                <div class="uno-lobby-player">
                    <div class="uno-lobby-avatar">
                        ${pic ? `<img src="${escapeHTML(pic)}" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)">` : `<span>${escapeHTML((p.name || 'P').slice(0, 2).toUpperCase())}</span>`}
                    </div>
                    <span class="uno-lobby-name">${escapeHTML(p.name || 'Player')}</span>
                    ${isSeatHost ? '<span class="uno-host-badge">HOST</span>' : ''}
                </div>
            `;
        }).join('');

        shell.innerHTML = `
            <div class="uno-topbar">
                <div class="uno-brand">
                    <span class="uno-brand-badge">NO MERCY</span>
                    <span class="uno-brand-sub">2–8 Players · 25-Card KO</span>
                </div>
                <div class="uno-topbar-actions">
                    <button type="button" class="uno-icon-btn" id="uno-qr-btn" title="QR Code">QR</button>
                    <button type="button" class="uno-icon-btn" id="uno-share-link-btn" title="Share Link">Share Link</button>
                    <button type="button" class="uno-icon-btn" id="uno-minimize-btn" title="Minimize to chat">Minimize</button>
                    <button type="button" class="uno-icon-btn is-danger" id="uno-leave-close-btn">${isHost ? 'Cancel Lobby' : 'Close'}</button>
                </div>
            </div>
            <div class="uno-lobby-body">
                <div class="uno-lobby-hero">
                    <div class="uno-lobby-cards-fan" aria-hidden="true">
                        ${renderUnoCardHtml({ id: 'p1', color: 'red', kind: 'draw', value: 'draw4', drawValue: 4 }, { small: true })}
                        ${renderUnoCardHtml({ id: 'p2', color: 'wild', kind: 'wild_draw', value: 'wild_draw10', drawValue: 10 }, { small: true })}
                        ${renderUnoCardHtml({ id: 'p3', color: 'yellow', kind: 'action', value: 'skip_everyone', drawValue: 0 }, { small: true })}
                    </div>
                    <h2>UNO: Show 'Em No Mercy</h2>
                    <p>Stack +2/+4/+6/+10 combos, swap hands on solo 7, rotate on solo 0, and survive the 25-card Mercy KO limit.</p>
                </div>
                <div class="uno-lobby-roster-box">
                    <div class="uno-lobby-roster-head">
                        <span>Players (${orderedSeats.length} / ${UNO_MAX_PLAYERS})</span>
                        <span>${orderedSeats.length < UNO_MIN_PLAYERS ? 'Need at least 2 players' : 'Ready to deal!'}</span>
                    </div>
                    <div class="uno-lobby-roster-list">${rosterHtml}</div>
                </div>
                <div class="uno-lobby-footer">
                    <button type="button" id="uno-toggle-join-btn" class="glass-btn-secondary">${inLobby ? (isHost ? 'Cancel Lobby' : 'Leave Lobby') : 'Join Lobby'}</button>
                    ${isHost ? `<button type="button" id="uno-start-match-btn" class="glass-btn-primary" ${canStart ? '' : 'disabled'}>Start Match (${orderedSeats.length} Players)</button>` : `<span class="uno-wait-host">Waiting for ${escapeHTML(match.hostName || 'host')} to start...</span>`}
                </div>
            </div>
        `;

        shell.querySelector('#uno-qr-btn')?.addEventListener('click', () => {
            if (unoUiState.gameId && typeof window.openOrionQrModal === 'function') {
                const deepUrl = `orion://game/uno/${encodeURIComponent(unoUiState.gameId)}`;
                window.openOrionQrModal({
                    heading: 'UNO No Mercy QR Code',
                    title: 'Join UNO Match',
                    subtitle: 'Scan with Orion to join this lobby',
                    value: deepUrl,
                    copyText: deepUrl,
                    copyLabel: 'Copy Link'
                });
            }
        });
        shell.querySelector('#uno-share-link-btn')?.addEventListener('click', () => {
            if (unoUiState.gameId) {
                const deepUrl = `orion://game/uno/${encodeURIComponent(unoUiState.gameId)}`;
                if (typeof window.shareOrionContent === 'function') {
                    window.shareOrionContent({ title: 'Join my UNO game on Orion', text: 'Join my UNO No Mercy match on Orion!', url: deepUrl });
                } else {
                    navigator.clipboard?.writeText(deepUrl).catch(() => {});
                }
            }
        });
        shell.querySelector('#uno-minimize-btn')?.addEventListener('click', () => {
            unoUiState.minimized = true;
            syncModalVisibility();
        });
        shell.querySelector('#uno-leave-close-btn')?.addEventListener('click', closeOrDeleteLobby);
        shell.querySelector('#uno-toggle-join-btn')?.addEventListener('click', toggleJoinLobby);
        shell.querySelector('#uno-start-match-btn')?.addEventListener('click', startMatchFromLobby);
        return;
    }

    // Active / Finished Match View
    const currentTurnUid = orderedSeats[match.turnIndex || 0];
    const isMyTurn = match.status === 'playing' && match.phase === 'turn' && currentTurnUid === myUid;
    const myPlayer = match.players?.[myUid] || { hand: [], eliminated: true };
    const myHand = Array.isArray(myPlayer.hand) ? myPlayer.hand : [];
    const activeColor = COLOR_LIST.includes(match.activeColor) ? match.activeColor : 'red';
    const pendingDraw = Number(match.pendingDraw || 0);
    const reqStack = getEffectiveRequiredStackValue(match);
    const hasIncomingSkip = Boolean(match.status === 'playing' && match.pendingSkip && match.pendingSkip.targetUid === myUid);
    const dir = (match.direction || 1) >= 0 ? 1 : -1;

    // Opponents & player strip
    const seatsHtml = orderedSeats.map((uid) => {
        const p = match.players[uid];
        const count = Array.isArray(p.hand) ? p.hand.length : 0;
        const isCurrent = match.status === 'playing' && uid === currentTurnUid && !p.eliminated;
        const isElim = Boolean(p.eliminated);
        const dangerCls = !isElim && count >= 23 ? 'is-critical' : (!isElim && count >= 18 ? 'is-warning' : '');
        const pic = p.avatar ? window.toDisplayableDriveImageUrl(p.avatar) : '';
        const calledUno = Boolean(!isElim && count === 1 && match.unoCalled?.[uid]);

        return `
            <div class="uno-seat-chip${isCurrent ? ' is-turn' : ''}${isElim ? ' is-ko' : ''}${uid === myUid ? ' is-me' : ''}" data-seat-uid="${escapeHTML(uid)}">
                <div class="uno-seat-avatar">
                    ${pic ? `<img src="${escapeHTML(pic)}" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)">` : `<span>${escapeHTML((p.name || 'P').slice(0, 2).toUpperCase())}</span>`}
                </div>
                <div class="uno-seat-meta">
                    <span class="uno-seat-name">${escapeHTML(uid === myUid ? 'You' : (p.name || 'Player'))}</span>
                    <span class="uno-seat-count ${dangerCls}">${isElim ? '💀 NO MERCY' : `${count}/25`}</span>
                </div>
                ${calledUno ? '<span class="uno-seat-uno-tag">UNO!</span>' : ''}
            </div>
        `;
    }).join('');

    // Discard pile stack (top 3 cards)
    const discardPile = Array.isArray(match.discardPile) ? match.discardPile : [];
    const visibleDiscards = discardPile.slice(-3);
    const discardHtml = visibleDiscards.map((card, i) => {
        const rot = i === visibleDiscards.length - 1 ? 0 : (i === 0 ? -9 : 7);
        return `<div class="uno-discard-layer" style="transform: rotate(${rot}deg);">${renderUnoCardHtml(card)}</div>`;
    }).join('');

    const drawCount = Array.isArray(match.drawPile) ? match.drawPile.length : 0;
    const hasDrawnPlayable = Boolean(
        isMyTurn &&
        pendingDraw === 0 &&
        match.drawnPlayableUid === myUid &&
        match.drawnPlayableCardId &&
        myHand.some((c) => c.id === match.drawnPlayableCardId)
    );
    const hasAnyLegalSingle = isMyTurn && myHand.some((c) => isSingleLeadCardLegal(c, match, myHand));

    // Selection summary
    unoUiState.selectedCardIds = unoUiState.selectedCardIds.filter((id) => myHand.some((c) => c.id === id));
    const selectedCards = unoUiState.selectedCardIds.map((id) => myHand.find((c) => c.id === id)).filter(Boolean);
    const playValidation = selectedCards.length > 0 ? canPlaySelectedCards(selectedCards, match) : null;

    // Hand cards
    const handHtml = myHand.map((card) => {
        const { orderIndex, isSelected, isTopSelected, playable, dimmed } = computeUnoHandCardUiState(card, {
            match,
            myHand,
            isMyTurn,
            myPlayer,
            pendingDraw,
            reqStack,
            selectedCards,
            hasIncomingSkip
        });
        const isJustDrawn = Boolean(hasDrawnPlayable && card.id === match.drawnPlayableCardId);

        return renderUnoCardHtml(card, {
            interactive: isMyTurn && !myPlayer.eliminated,
            playable,
            selected: isSelected,
            orderIndex,
            isTopSelected,
            disabledDim: dimmed,
            justDrawn: isJustDrawn
        });
    }).join('');

    // Action bar controls
    const actionBarHtml = buildUnoActionBarHtml({
        match,
        myUid,
        myPlayer,
        isMyTurn,
        pendingDraw,
        reqStack,
        hasIncomingSkip,
        hasDrawnPlayable,
        hasAnyLegalSingle,
        selectedCards,
        playValidation,
        currentTurnUid
    });

    // UNO shout & Catch! buttons
    const showUnoBtn = match.status === 'playing' && !myPlayer.eliminated && myHand.length >= 1 && myHand.length <= 2 && !match.unoCalled?.[myUid];
    const showCatchBtn = match.status === 'playing' && match.unoVulnerableUid && match.unoVulnerableUid !== myUid && !myPlayer.eliminated;
    const catchTargetName = showCatchBtn ? (match.players?.[match.unoVulnerableUid]?.name || 'Player') : '';

    // Recent KO or Roulette banner
    const now = Date.now();
    const showKoBanner = match.lastKoBanner && (now - Number(match.lastKoBanner.at || 0) < 6000);
    const showRouletteBanner = match.rouletteReveal && (now - Number(match.rouletteReveal.at || 0) < 6500);

    // Modals inside table (Victory takes highest priority so match never hangs on follow-up prompts)
    let subModalHtml = '';
    if (match.status === 'finished') {
        const winPlayer = match.players?.[match.winnerUid] || { name: 'Winner' };
        const isHost = match.hostUid === myUid;
        const winReasonLabel = match.winReason === 'last_standing' ? 'Last Player Standing (NO MERCY KO!)' : 'First to 0 Cards!';
        subModalHtml = `
            <div class="uno-submodal-backdrop">
                <div class="uno-submodal-card uno-victory-card">
                    <div class="uno-victory-trophy">🏆</div>
                    <h2>${escapeHTML(winPlayer.name || 'Winner')} Wins!</h2>
                    <p>${escapeHTML(winReasonLabel)}</p>
                    <div class="uno-submodal-actions">
                        ${isHost ? '<button type="button" id="uno-rematch-btn" class="glass-btn-primary">Play Again</button>' : ''}
                        <button type="button" id="uno-finish-close-btn" class="glass-btn-secondary">Close Table</button>
                    </div>
                </div>
            </div>
        `;
    } else if (unoUiState.pendingWildChoice && isMyTurn) {
        subModalHtml = `
            <div class="uno-submodal-backdrop">
                <div class="uno-submodal-card">
                    <h3>Choose Active Color</h3>
                    <div class="uno-color-picker-grid">
                        ${COLOR_LIST.map((col) => `<button type="button" class="uno-color-choice uno-cc-${col}" data-wild-color="${col}">${COLOR_LABEL[col]}</button>`).join('')}
                    </div>
                    <button type="button" id="uno-cancel-wild-btn" class="glass-btn-secondary" style="margin-top:10px;">Cancel</button>
                </div>
            </div>
        `;
    } else if (match.status === 'playing' && match.phase === 'zero_choice' && match.pendingChoiceUid === myUid) {
        subModalHtml = `
            <div class="uno-submodal-backdrop">
                <div class="uno-submodal-card">
                    <h3>0 Played — Hand Rotation</h3>
                    <p>Rotate everyone's hands in the current play direction (${dir >= 0 ? 'Clockwise ↻' : 'Counter-Clockwise ↺'})?</p>
                    <div class="uno-submodal-actions">
                        <button type="button" id="uno-zero-yes-btn" class="glass-btn-primary">Yes, Rotate Hands</button>
                        <button type="button" id="uno-zero-no-btn" class="glass-btn-secondary">No, Keep Hands</button>
                    </div>
                </div>
            </div>
        `;
    } else if (match.status === 'playing' && match.phase === 'seven_choice' && match.pendingChoiceUid === myUid) {
        const targets = getActiveSeats(match).filter((u) => u !== myUid);
        subModalHtml = `
            <div class="uno-submodal-backdrop">
                <div class="uno-submodal-card">
                    <h3>7 Played — Swap hands with someone?</h3>
                    <p>Pick an active player to trade hands with, or keep your own hand:</p>
                    <div class="uno-swap-target-list">
                        ${targets.map((u) => {
                            const tp = match.players[u];
                            const cnt = (tp.hand || []).length;
                            return `<button type="button" class="uno-swap-target-btn" data-swap-uid="${escapeHTML(u)}"><span>${escapeHTML(tp.name || 'Player')}</span><span class="uno-swap-count">${cnt} ${cnt === 1 ? 'card' : 'cards'}</span></button>`;
                        }).join('')}
                    </div>
                    <div class="uno-submodal-actions uno-swap-skip-actions">
                        <button type="button" id="uno-seven-keep-btn" class="glass-btn-secondary">No, Keep My Hand</button>
                    </div>
                </div>
            </div>
        `;
    } else if (match.status === 'playing' && isRoulettePhase(match.phase) && match.pendingChoiceUid === myUid) {
        subModalHtml = `
            <div class="uno-submodal-backdrop">
                <div class="uno-submodal-card">
                    <h3>Wild Color Roulette!</h3>
                    <p>Pick a color — you'll draw & reveal cards until hitting that color (wilds don't count), then skip your turn!</p>
                    <div class="uno-color-picker-grid">
                        ${COLOR_LIST.map((col) => `<button type="button" class="uno-color-choice uno-cc-${col}" data-roulette-color="${col}">${COLOR_LABEL[col]}</button>`).join('')}
                    </div>
                </div>
            </div>
        `;
    }

    const latestLogs = Array.isArray(match.logs) ? match.logs.slice(-4).reverse() : [];
    const logsHtml = latestLogs.map((l) => `<div class="uno-log-line">${escapeHTML(l.text)}</div>`).join('');

    const existingHandScroll = shell.querySelector('.uno-hand-scroll');
    const prevScrollLeft = existingHandScroll ? existingHandScroll.scrollLeft : (unoUiState.lastHandScrollLeft || 0);

    shell.innerHTML = `
        <div class="uno-topbar">
            <div class="uno-brand">
                <span class="uno-brand-badge">NO MERCY</span>
                <span class="uno-dir-pill" title="Turn Direction">${dir >= 0 ? '↻ Clockwise' : '↺ Counter-CW'}</span>
                <span class="uno-active-color-pill uno-cc-${activeColor}">${COLOR_LABEL[activeColor]}</span>
            </div>
            <div class="uno-topbar-actions">
                <button type="button" class="uno-icon-btn" id="uno-minimize-btn">Minimize</button>
                <button type="button" class="uno-icon-btn is-danger" id="uno-leave-close-btn">${match.status === 'finished' ? 'Close' : 'Leave'}</button>
            </div>
        </div>

        <div class="uno-opponents-strip">${seatsHtml}</div>

        ${showKoBanner ? `<div class="uno-dramatic-banner is-ko">💀 NO MERCY KNOCKOUT! ${escapeHTML(match.lastKoBanner.name)} busted ${match.lastKoBanner.cardCount} cards!</div>` : ''}
        ${showRouletteBanner ? `<div class="uno-dramatic-banner is-roulette">🎡 ${escapeHTML(match.rouletteReveal.name)} spun ${COLOR_LABEL[match.rouletteReveal.color]} and drew ${match.rouletteReveal.totalDrawn} card(s)!</div>` : ''}

        <div class="uno-center-table uno-table-glow-${activeColor}">
            <div class="uno-piles-row">
                <button type="button" id="uno-deck-pile-btn" class="uno-deck-pile${(isMyTurn && !hasDrawnPlayable) ? ' is-clickable' : ''}" ${(isMyTurn && !hasDrawnPlayable) ? '' : 'disabled'} title="${pendingDraw > 0 ? `Draw +${pendingDraw}` : (hasDrawnPlayable ? 'Play drawn card or Pass / Keep' : 'Draw 1 Card')}">
                    <div class="uno-card uno-card-back">
                        <div class="uno-card-inner">
                            <div class="uno-card-oval is-back-oval"></div>
                            <span class="uno-back-logo">UNO</span>
                            <span class="uno-back-sub">NO MERCY</span>
                        </div>
                    </div>
                    <span class="uno-deck-count">${drawCount} left</span>
                </button>

                <div class="uno-discard-pile">${discardHtml}</div>
            </div>

            ${hasIncomingSkip ? `
                <div class="uno-skip-alert">
                    🚫 <strong>Incoming Skip!</strong> <span>Block with a Skip card to deflect${Number(match.pendingSkip?.chainCount || 1) > 1 ? ` (×${Number(match.pendingSkip.chainCount)})` : ''}, or Accept Skip</span>
                </div>
            ` : (pendingDraw > 0 ? `
                <div class="uno-stack-alert">
                    🔥 STACK: <strong>+${pendingDraw}</strong> <span>· Defend with ≥ +${reqStack} (or Draw +${pendingDraw})</span>
                </div>
            ` : '')}

            <div class="uno-feed-log">${logsHtml}</div>
        </div>

        <div class="uno-bottom-area">
            <div class="uno-controls-row">
                <div id="uno-action-bar-slot">${actionBarHtml}</div>
                <div class="uno-shout-controls">
                    ${showUnoBtn ? '<button type="button" id="uno-shout-btn" class="uno-shout-btn">UNO!</button>' : ''}
                    ${showCatchBtn ? `<button type="button" id="uno-catch-btn" class="uno-catch-btn">Catch ${escapeHTML(catchTargetName)}! (+2)</button>` : ''}
                </div>
            </div>
            <div class="uno-hand-scroll">
                <div class="uno-hand-fan${isMyTurn ? ' is-my-turn' : ''}">${handHtml || '<div class="uno-hand-empty">No cards in hand</div>'}</div>
            </div>
        </div>

        ${subModalHtml}
    `;

    const handScrollEl = shell.querySelector('.uno-hand-scroll');
    if (handScrollEl) {
        handScrollEl.scrollLeft = prevScrollLeft;
        unoUiState.lastHandScrollLeft = handScrollEl.scrollLeft;
        handScrollEl.addEventListener('scroll', () => {
            unoUiState.lastHandScrollLeft = handScrollEl.scrollLeft;
        }, { passive: true });
    }

    // Wire UI events cleanly
    shell.querySelector('#uno-minimize-btn')?.addEventListener('click', () => {
        unoUiState.minimized = true;
        syncModalVisibility();
    });
    shell.querySelector('#uno-leave-close-btn')?.addEventListener('click', requestLeaveUnoMatch);

    shell.querySelector('#uno-deck-pile-btn')?.addEventListener('click', handleDeckDrawClick);
    bindUnoActionBarEvents(shell.querySelector('#uno-action-bar-slot'));
    shell.querySelector('#uno-shout-btn')?.addEventListener('click', callUnoButton);
    shell.querySelector('#uno-catch-btn')?.addEventListener('click', catchUnprotectedUno);

    const selectionCtx = {
        match,
        myUid,
        myPlayer,
        myHand,
        isMyTurn,
        pendingDraw,
        reqStack,
        hasIncomingSkip,
        hasDrawnPlayable,
        hasAnyLegalSingle,
        currentTurnUid
    };

    shell.querySelectorAll('.uno-hand-fan .uno-card.is-interactive').forEach((cardEl) => {
        cardEl.addEventListener('click', (e) => {
            e.stopPropagation();
            const cid = cardEl.dataset.cardId;
            if (!cid) return;
            const clickedCard = myHand.find((c) => c.id === cid);
            if (!clickedCard) return;

            const existingIdx = unoUiState.selectedCardIds.indexOf(cid);

            // During incoming Skip: only Skip cards are selectable/playable
            if (hasIncomingSkip) {
                if (clickedCard.value !== 'skip') {
                    unoUiState.selectedCardIds = [];
                    syncUnoHandSelectionInPlace(shell, selectionCtx);
                    return;
                }
                if (unoUiState.selectedCardIds.length === 1 && unoUiState.selectedCardIds[0] === cid) {
                    submitSelectedCardsPlay(null);
                    return;
                }
                if (existingIdx >= 0) {
                    unoUiState.selectedCardIds.splice(existingIdx, 1);
                } else {
                    unoUiState.selectedCardIds.push(cid);
                }
                syncUnoHandSelectionInPlace(shell, selectionCtx);
                return;
            }

            // During active draw stacking (pendingDraw > 0): strictly single-tap toggle selection
            if (pendingDraw > 0) {
                if (existingIdx >= 0) {
                    unoUiState.selectedCardIds.splice(existingIdx, 1);
                    syncUnoHandSelectionInPlace(shell, selectionCtx);
                    return;
                }
                if (!isDrawCard(clickedCard)) {
                    unoUiState.selectedCardIds = [];
                    syncUnoHandSelectionInPlace(shell, selectionCtx);
                    return;
                }
                unoUiState.selectedCardIds.push(cid);
                syncUnoHandSelectionInPlace(shell, selectionCtx);
                return;
            }

            // Normal turn (pendingDraw === 0):
            // 1. First tap on a playable card selects it; second tap on the same single selected card plays it immediately
            if (unoUiState.selectedCardIds.length === 1 && unoUiState.selectedCardIds[0] === cid) {
                if (isSingleLeadCardLegal(clickedCard, match)) {
                    submitSelectedCardsPlay(null);
                } else {
                    unoUiState.selectedCardIds = [];
                    syncUnoHandSelectionInPlace(shell, selectionCtx);
                }
                return;
            }

            // 2. Deselect an already-selected card inside a multi-card selection
            if (existingIdx >= 0) {
                unoUiState.selectedCardIds.splice(existingIdx, 1);
                syncUnoHandSelectionInPlace(shell, selectionCtx);
                return;
            }

            // 3. Select first card OR add another draw card (if lead is a draw card) OR same-value card
            if (unoUiState.selectedCardIds.length === 0) {
                if (!isSingleLeadCardLegal(clickedCard, match)) {
                    return;
                }
                unoUiState.selectedCardIds.push(cid);
            } else {
                const leadCard = myHand.find((c) => c.id === unoUiState.selectedCardIds[0]);
                if (leadCard && isDrawCard(leadCard)) {
                    if (isDrawCard(clickedCard)) {
                        unoUiState.selectedCardIds.push(cid);
                    } else {
                        unoUiState.selectedCardIds = [];
                    }
                } else if (leadCard && clickedCard.value === leadCard.value) {
                    unoUiState.selectedCardIds.push(cid);
                } else {
                    // Tapping a different-value or unplayable card clears current selection cleanly
                    unoUiState.selectedCardIds = [];
                }
            }
            syncUnoHandSelectionInPlace(shell, selectionCtx);
        });
    });

    shell.onclick = (e) => {
        if (!unoUiState.selectedCardIds.length) return;
        if (e.target.closest('.uno-hand-fan .uno-card, button, .uno-submodal-card, .uno-submodal-backdrop, .uno-action-group')) return;
        unoUiState.selectedCardIds = [];
        syncUnoHandSelectionInPlace(shell, selectionCtx);
    };

    shell.querySelectorAll('[data-wild-color]').forEach((btn) => {
        btn.addEventListener('click', () => submitSelectedCardsPlay(btn.dataset.wildColor));
    });
    shell.querySelector('#uno-cancel-wild-btn')?.addEventListener('click', () => {
        unoUiState.pendingWildChoice = null;
        renderUnoOverlay();
    });
    shell.querySelector('#uno-zero-yes-btn')?.addEventListener('click', () => resolveZeroRotationChoice(true));
    shell.querySelector('#uno-zero-no-btn')?.addEventListener('click', () => resolveZeroRotationChoice(false));
    shell.querySelectorAll('[data-swap-uid]').forEach((btn) => {
        btn.addEventListener('click', () => resolveSevenSwapTarget(btn.dataset.swapUid));
    });
    shell.querySelector('#uno-seven-keep-btn')?.addEventListener('click', () => resolveSevenSwapTarget(null));
    shell.querySelectorAll('[data-roulette-color]').forEach((btn) => {
        btn.addEventListener('click', () => resolveRouletteColorChoice(btn.dataset.rouletteColor));
    });
    shell.querySelector('#uno-rematch-btn')?.addEventListener('click', restartNewRoundInSameLobby);
    shell.querySelector('#uno-finish-close-btn')?.addEventListener('click', detachUnoMatchListener);
}

function trackDrawAnimTimer(fn, delayMs) {
    const id = setTimeout(fn, delayMs);
    unoUiState.drawAnimTimers.push(id);
    return id;
}

function getUnoDrawGeometry(targetUid) {
    const modal = document.getElementById('orion-uno-modal');
    const deckEl = document.querySelector('#uno-deck-pile-btn .uno-card') || document.getElementById('uno-deck-pile-btn');
    const modalRect = modal ? modal.getBoundingClientRect() : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };

    let originX = modalRect.width * 0.42;
    let originY = modalRect.height * 0.46;
    if (deckEl && deckEl.getBoundingClientRect) {
        const r = deckEl.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
            originX = r.left - modalRect.left + r.width / 2;
            originY = r.top - modalRect.top + r.height / 2;
        }
    }

    const myUid = getMyUid();
    let targetEl = null;
    if (targetUid && targetUid === myUid) {
        targetEl = document.querySelector('#orion-uno-shell .uno-hand-fan .uno-card:last-child') ||
            document.querySelector('#orion-uno-shell .uno-hand-fan') ||
            document.querySelector('#orion-uno-shell .uno-bottom-area');
    }
    if (!targetEl && targetUid) {
        const chips = document.querySelectorAll('#orion-uno-shell .uno-seat-chip[data-seat-uid]');
        for (const ch of chips) {
            if (ch.dataset.seatUid === targetUid) {
                targetEl = ch;
                break;
            }
        }
    }
    if (!targetEl) {
        targetEl = document.querySelector('#orion-uno-shell .uno-opponents-strip');
    }

    let destX = modalRect.width * 0.5;
    let destY = targetUid === myUid ? modalRect.height * 0.84 : modalRect.height * 0.14;
    if (targetEl && targetEl.getBoundingClientRect) {
        const tr = targetEl.getBoundingClientRect();
        if (tr.width > 0 && tr.height > 0) {
            destX = tr.left - modalRect.left + tr.width / 2;
            destY = tr.top - modalRect.top + tr.height / 2;
        }
    }

    return { originX, originY, destX, destY, modalRect };
}

function maybeTriggerDrawEventAnimation(match) {
    const evt = match?.lastDrawEvent;
    if (!evt || !evt.id || unoUiState.minimized) return;
    if (evt.id === unoUiState.lastPlayedDrawEventId) return;
    if ((Date.now() - Number(evt.timestamp || 0)) > 10000) {
        unoUiState.lastPlayedDrawEventId = evt.id;
        return;
    }

    const animLayer = document.getElementById('orion-uno-anim-layer');
    if (!animLayer) return;

    unoUiState.lastPlayedDrawEventId = evt.id;
    clearDrawAnimations();

    const reducedMotion = Boolean(window.isChristmasReducedMotion && window.isChristmasReducedMotion());
    const { originX, originY, destX, destY } = getUnoDrawGeometry(evt.targetUid);
    const totalCount = Math.max(1, Number(evt.count || (Array.isArray(evt.cards) ? evt.cards.length : 1) || 1));

    if (evt.mode === 'roulette' && Array.isArray(evt.cards) && evt.cards.length > 0) {
        const chosenColor = COLOR_LIST.includes(evt.chosenColor) ? evt.chosenColor : 'red';
        const targetName = evt.targetName || match.players?.[evt.targetUid]?.name || 'Player';
        const tray = document.createElement('div');
        tray.className = 'uno-roulette-tray';
        tray.innerHTML = `
            <div class="uno-roulette-tray-head">
                <span class="uno-roulette-pill uno-cc-${escapeHTML(chosenColor)}">${escapeHTML(COLOR_LABEL[chosenColor])}</span>
                <span class="uno-roulette-tray-title">${escapeHTML(targetName)}'s Color Roulette</span>
            </div>
            <div class="uno-roulette-tray-cards"></div>
            <div class="uno-roulette-tray-foot">Flipping until ${escapeHTML(COLOR_LABEL[chosenColor])} lands…</div>
        `;
        animLayer.appendChild(tray);

        const cardsHost = tray.querySelector('.uno-roulette-tray-cards');
        const footEl = tray.querySelector('.uno-roulette-tray-foot');
        const staggerMs = reducedMotion ? 80 : 300;
        const cards = evt.cards;

        cards.forEach((card, idx) => {
            trackDrawAnimTimer(() => {
                if (!tray.parentNode || !cardsHost) return;
                const slot = document.createElement('div');
                slot.className = 'uno-roulette-card-slot';
                slot.innerHTML = renderUnoCardHtml(card, { small: true });
                const cardEl = slot.firstElementChild;
                const isFinalMatch = Boolean(evt.matched) && idx === cards.length - 1;
                if (isFinalMatch && cardEl) {
                    cardEl.classList.add('is-roulette-match');
                    const badge = document.createElement('span');
                    badge.className = 'uno-roulette-match-tag';
                    badge.textContent = 'MATCH!';
                    cardEl.querySelector('.uno-card-inner')?.appendChild(badge);
                }
                cardsHost.appendChild(slot);

                if (!reducedMotion && cardEl && typeof cardEl.animate === 'function') {
                    const slotRect = slot.getBoundingClientRect();
                    const modalRect = animLayer.getBoundingClientRect();
                    const slotCenterX = slotRect.left - modalRect.left + slotRect.width / 2;
                    const slotCenterY = slotRect.top - modalRect.top + slotRect.height / 2;
                    const fromX = originX - slotCenterX;
                    const fromY = originY - slotCenterY;
                    cardEl.animate([
                        { transform: `translate(${fromX}px, ${fromY}px) scale(0.76) rotateY(88deg)`, opacity: 0.45 },
                        { transform: 'translate(0px, -6px) scale(1.06) rotateY(0deg)', opacity: 1, offset: 0.72 },
                        { transform: 'translate(0px, 0px) scale(1) rotateY(0deg)', opacity: 1 }
                    ], {
                        duration: 320,
                        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
                        fill: 'both'
                    });
                }

                if (idx === cards.length - 1 && footEl) {
                    footEl.textContent = evt.matched
                        ? `Matched ${COLOR_LABEL[chosenColor]}! (+${totalCount} card${totalCount === 1 ? '' : 's'})`
                        : `Stopped at +${totalCount} card${totalCount === 1 ? '' : 's'}!`;
                    if (evt.matched) footEl.classList.add('is-matched');
                }
            }, idx * staggerMs);
        });

        const revealDoneMs = (cards.length - 1) * staggerMs + 1050;
        trackDrawAnimTimer(() => {
            if (!tray.parentNode) return;
            const modalRect = animLayer.getBoundingClientRect();
            const trayRect = tray.getBoundingClientRect();
            const trayCenterX = trayRect.left - modalRect.left + trayRect.width / 2;
            const trayCenterY = trayRect.top - modalRect.top + trayRect.height / 2;
            const sweepDx = destX - trayCenterX;
            const sweepDy = destY - trayCenterY;

            if (!reducedMotion && typeof tray.animate === 'function') {
                tray.animate([
                    { transform: 'translate(-50%, -50%) scale(1)', opacity: 1 },
                    { transform: `translate(calc(-50% + ${sweepDx}px), calc(-50% + ${sweepDy}px)) scale(0.32)`, opacity: 0 }
                ], {
                    duration: 420,
                    easing: 'cubic-bezier(0.4, 0, 0.2, 1)',
                    fill: 'forwards'
                });
            } else {
                tray.style.opacity = '0';
            }
            trackDrawAnimTimer(() => {
                tray.remove();
            }, reducedMotion ? 120 : 440);
        }, revealDoneMs);
        return;
    }

    // Penalty or Normal Single Draw: staggered face-down card backs flying from deck to drawing player's seat/hand
    const visualCount = Math.min(10, totalCount);
    const staggerMs = visualCount > 1 ? 65 : 0;

    for (let i = 0; i < visualCount; i++) {
        trackDrawAnimTimer(() => {
            if (!animLayer.parentNode) return;
            const flyCard = document.createElement('div');
            flyCard.className = 'uno-fly-card uno-card uno-card-back is-small';
            flyCard.innerHTML = `
                <div class="uno-card-inner">
                    <div class="uno-card-oval is-back-oval"></div>
                    <span class="uno-back-logo">UNO</span>
                    <span class="uno-back-sub">NO MERCY</span>
                </div>
            `;
            flyCard.style.left = `${originX}px`;
            flyCard.style.top = `${originY}px`;
            animLayer.appendChild(flyCard);

            const fanOffset = (i - (visualCount - 1) / 2) * 5;
            const rot = (i - (visualCount - 1) / 2) * 3.5;
            const dx = destX - originX + fanOffset;
            const dy = destY - originY;

            if (!reducedMotion && typeof flyCard.animate === 'function') {
                flyCard.animate([
                    { transform: 'translate(-50%, -50%) scale(0.92) rotate(0deg)', opacity: 0.96 },
                    { transform: `translate(calc(-50% + ${dx * 0.45}px), calc(-50% + ${dy * 0.45 - 24}px)) scale(0.84) rotate(${rot * 0.7}deg)`, opacity: 1, offset: 0.48 },
                    { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(0.56) rotate(${rot}deg)`, opacity: 0 }
                ], {
                    duration: 450,
                    easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
                    fill: 'forwards'
                });
            }
            trackDrawAnimTimer(() => {
                flyCard.remove();
            }, reducedMotion ? 100 : 470);
        }, i * staggerMs);
    }

    // Floating +<count> badge near destination seat/hand
    const badge = document.createElement('div');
    badge.className = `uno-draw-count-burst${evt.mode === 'penalty' ? ' is-penalty' : ''}`;
    badge.textContent = `+${totalCount}`;
    badge.style.left = `${destX}px`;
    badge.style.top = `${destY}px`;
    animLayer.appendChild(badge);
    trackDrawAnimTimer(() => {
        badge.remove();
    }, 1200);
}

function minimizeUnoOverlay() {
    if (!unoUiState.chatId || !unoUiState.gameId) return false;
    unoUiState.minimized = true;
    syncModalVisibility();
    return true;
}

function restoreUnoOverlay() {
    if (!unoUiState.chatId || !unoUiState.gameId) return false;
    unoUiState.minimized = false;
    window.Orion?.native?.localNotifications?.cancelByExtra?.((extra) => extra?.kind === 'game' && extra?.game === 'uno').catch?.(() => {});
    syncModalVisibility();
    return true;
}

const OrionUno = {
    createOrOpenLobby: createLobbyInChat,
    openLobby,
    minimize: minimizeUnoOverlay,
    restore: restoreUnoOverlay,
    closeOverlay: detachUnoMatchListener,
    isOpen: () => Boolean(unoUiState.chatId && unoUiState.gameId && !unoUiState.minimized),
    openByGameId: async (gameId) => {
        if (!gameId) return false;
        let foundChatId = null;
        if (orionState?.currentChatId) {
            try {
                const s = await get(ref(db, `unoGames/${orionState.currentChatId}/${gameId}`));
                if (s.exists()) foundChatId = orionState.currentChatId;
            } catch (_) {}
        }
        if (!foundChatId && allChatsStore) {
            for (const cid of allChatsStore.keys()) {
                try {
                    const s = await get(ref(db, `unoGames/${cid}/${gameId}`));
                    if (s.exists()) { foundChatId = cid; break; }
                } catch (_) {}
            }
        }
        if (foundChatId) {
            await openLobby(foundChatId, gameId);
            return true;
        }
        return false;
    }
};

if (typeof window !== 'undefined') {
    window.OrionUno = OrionUno;
}
if (Orion) {
    Orion.uno = OrionUno;
}

export default OrionUno;
