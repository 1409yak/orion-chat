/* OrionWeb/js/monopoly.js — Classic 2-6 Player Multiplayer Monopoly (Classic IIFE Script) */
(function () {
    'use strict';

    const getBridge = () => (typeof window !== 'undefined' && window.Orion) ? window.Orion : {};
    const getRtdb = () => getBridge().rtdb || {};
    const getHelpers = () => getBridge().helpers || {};
    const getDb = () => getBridge().db;
    const getAuth = () => getBridge().auth;

    const ref = (...args) => getRtdb().ref?.(...args);
    const get = (...args) => getRtdb().get?.(...args);
    const set = (...args) => getRtdb().set?.(...args);
    const update = (...args) => getRtdb().update?.(...args);
    const push = (...args) => getRtdb().push?.(...args);
    const onValue = (...args) => getRtdb().onValue?.(...args);
    const onDisconnect = (...args) => getRtdb().onDisconnect?.(...args);
    const runTransaction = (...args) => getRtdb().runTransaction?.(...args);
    const serverTimestamp = () => getRtdb().serverTimestamp?.();

    const showNotification = (...args) => (getHelpers().showNotification || window.showNotification)?.(...args);
    const escapeHTML = (str) => {
        const fn = getHelpers().escapeHTML || window.escapeHTML;
        if (typeof fn === 'function') return fn(str);
        return String(str ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    };
    const getDisplayName = (...args) => (getHelpers().getDisplayName || window.getDisplayName)?.(...args);
    const getChatMessagesBasePath = (...args) => (getHelpers().getChatMessagesBasePath || window.getChatMessagesBasePath)?.(...args);
    const isSystemChannelId = (...args) => Boolean((getHelpers().isSystemChannelId || window.isSystemChannelId)?.(...args));
    const isSavedMessagesChatId = (...args) => Boolean((getHelpers().isSavedMessagesChatId || window.isSavedMessagesChatId)?.(...args));

const MONOPOLY_MIN_PLAYERS = 2;
const MONOPOLY_MAX_PLAYERS = 6;
const MONOPOLY_NODE = 'monopolyGames';
const MAX_GAME_LOG = 80;
const MAX_GAME_CHAT = 80;
const TRADE_TIMEOUT_MS = 45000;
const JAIL_INDEX = 10;

let _mpServerTimeOffset = 0;
let _mpOffsetUnsub = null;
function ensureMpServerTimeOffset() {
    if (_mpOffsetUnsub || typeof window.getServerTime === 'function') return;
    try {
        const d = getDb();
        if (d && typeof onValue === 'function' && typeof ref === 'function') {
            _mpOffsetUnsub = onValue(ref(d, '.info/serverTimeOffset'), (snap) => {
                const v = Number(snap.val());
                if (Number.isFinite(v)) _mpServerTimeOffset = v;
            });
        }
    } catch (_) {}
}
function serverNow() {
    if (typeof window.getServerTime === 'function') {
        const t = Number(window.getServerTime());
        if (Number.isFinite(t) && t > 0) return t;
    }
    return Date.now() + Number(window.serverTimeOffset || _mpServerTimeOffset || 0);
}
const GO_TO_JAIL_INDEX = 30;
const FREE_PARKING_INDEX = 20;
const GO_SALARY = 200;
const JAIL_FINE = 50;

const TOKENS = [
    { id: 'car', emoji: '🚗', name: 'Car', color: '#ef4444' },
    { id: 'hat', emoji: '🎩', name: 'Top Hat', color: '#a78bfa' },
    { id: 'dog', emoji: '🐕', name: 'Dog', color: '#38bdf8' },
    { id: 'ship', emoji: '🚢', name: 'Ship', color: '#10b981' },
    { id: 'boot', emoji: '🥾', name: 'Boot', color: '#f59e0b' },
    { id: 'gem', emoji: '💎', name: 'Diamond', color: '#f472b6' }
];

const COLOR_GROUPS = {
    brown: { label: 'Brown', hex: '#8b5a2b', spaces: [1, 3] },
    lightblue: { label: 'Light Blue', hex: '#38bdf8', spaces: [6, 8, 9] },
    pink: { label: 'Pink', hex: '#ec4899', spaces: [11, 13, 14] },
    orange: { label: 'Orange', hex: '#f97316', spaces: [16, 18, 19] },
    red: { label: 'Red', hex: '#ef4444', spaces: [21, 23, 24] },
    yellow: { label: 'Yellow', hex: '#eab308', spaces: [26, 27, 29] },
    green: { label: 'Green', hex: '#22c55e', spaces: [31, 32, 34] },
    darkblue: { label: 'Dark Blue', hex: '#3b82f6', spaces: [37, 39] },
    railroad: { label: 'Railroad', hex: '#94a3b8', spaces: [5, 15, 25, 35] },
    utility: { label: 'Utility', hex: '#cbd5e1', spaces: [12, 28] }
};

// Classic 40-space board definition in exact standard order
const BOARD = [
    { idx: 0, type: 'go', name: 'GO', short: 'GO', icon: '🏁' },
    { idx: 1, type: 'street', group: 'brown', name: 'Mediterranean Ave', short: 'Medit.', price: 60, houseCost: 50, mortgage: 30, rent: [2, 10, 30, 90, 160, 250] },
    { idx: 2, type: 'chest', name: 'Community Chest', short: 'Chest', icon: '🎁' },
    { idx: 3, type: 'street', group: 'brown', name: 'Baltic Ave', short: 'Baltic', price: 60, houseCost: 50, mortgage: 30, rent: [4, 20, 60, 180, 320, 450] },
    { idx: 4, type: 'tax', name: 'Income Tax', short: 'Tax', amount: 200, icon: '💸' },
    { idx: 5, type: 'railroad', group: 'railroad', name: 'Reading Railroad', short: 'Reading', price: 200, mortgage: 100, icon: '🚂' },
    { idx: 6, type: 'street', group: 'lightblue', name: 'Oriental Ave', short: 'Oriental', price: 100, houseCost: 50, mortgage: 50, rent: [6, 30, 90, 270, 400, 550] },
    { idx: 7, type: 'chance', name: 'Chance', short: 'Chance', icon: '❓' },
    { idx: 8, type: 'street', group: 'lightblue', name: 'Vermont Ave', short: 'Vermont', price: 100, houseCost: 50, mortgage: 50, rent: [6, 30, 90, 270, 400, 550] },
    { idx: 9, type: 'street', group: 'lightblue', name: 'Connecticut Ave', short: 'Conn.', price: 120, houseCost: 50, mortgage: 60, rent: [8, 40, 100, 300, 450, 600] },
    { idx: 10, type: 'jail', name: 'Jail / Just Visiting', short: 'Jail', icon: '⛓️' },
    { idx: 11, type: 'street', group: 'pink', name: 'St. Charles Place', short: 'Charles', price: 140, houseCost: 100, mortgage: 70, rent: [10, 50, 150, 450, 625, 750] },
    { idx: 12, type: 'utility', group: 'utility', name: 'Electric Company', short: 'Electric', price: 150, mortgage: 75, icon: '⚡' },
    { idx: 13, type: 'street', group: 'pink', name: 'States Ave', short: 'States', price: 140, houseCost: 100, mortgage: 70, rent: [10, 50, 150, 450, 625, 750] },
    { idx: 14, type: 'street', group: 'pink', name: 'Virginia Ave', short: 'Virginia', price: 160, houseCost: 100, mortgage: 80, rent: [12, 60, 180, 500, 700, 900] },
    { idx: 15, type: 'railroad', group: 'railroad', name: 'Pennsylvania RR', short: 'Penn RR', price: 200, mortgage: 100, icon: '🚂' },
    { idx: 16, type: 'street', group: 'orange', name: 'St. James Place', short: 'St James', price: 180, houseCost: 100, mortgage: 90, rent: [14, 70, 200, 550, 750, 950] },
    { idx: 17, type: 'chest', name: 'Community Chest', short: 'Chest', icon: '🎁' },
    { idx: 18, type: 'street', group: 'orange', name: 'Tennessee Ave', short: 'Tenn.', price: 180, houseCost: 100, mortgage: 90, rent: [14, 70, 200, 550, 750, 950] },
    { idx: 19, type: 'street', group: 'orange', name: 'New York Ave', short: 'NY Ave', price: 200, houseCost: 100, mortgage: 100, rent: [16, 80, 220, 600, 800, 1000] },
    { idx: 20, type: 'freeparking', name: 'Free Parking', short: 'Parking', icon: '🅿️' },
    { idx: 21, type: 'street', group: 'red', name: 'Kentucky Ave', short: 'Kentucky', price: 220, houseCost: 150, mortgage: 110, rent: [18, 90, 250, 700, 875, 1050] },
    { idx: 22, type: 'chance', name: 'Chance', short: 'Chance', icon: '❓' },
    { idx: 23, type: 'street', group: 'red', name: 'Indiana Ave', short: 'Indiana', price: 220, houseCost: 150, mortgage: 110, rent: [18, 90, 250, 700, 875, 1050] },
    { idx: 24, type: 'street', group: 'red', name: 'Illinois Ave', short: 'Illinois', price: 240, houseCost: 150, mortgage: 120, rent: [20, 100, 300, 750, 925, 1100] },
    { idx: 25, type: 'railroad', group: 'railroad', name: 'B. & O. Railroad', short: 'B.&O. RR', price: 200, mortgage: 100, icon: '🚂' },
    { idx: 26, type: 'street', group: 'yellow', name: 'Atlantic Ave', short: 'Atlantic', price: 260, houseCost: 150, mortgage: 130, rent: [22, 110, 330, 800, 975, 1150] },
    { idx: 27, type: 'street', group: 'yellow', name: 'Ventnor Ave', short: 'Ventnor', price: 260, houseCost: 150, mortgage: 130, rent: [22, 110, 330, 800, 975, 1150] },
    { idx: 28, type: 'utility', group: 'utility', name: 'Water Works', short: 'Water', price: 150, mortgage: 75, icon: '💧' },
    { idx: 29, type: 'street', group: 'yellow', name: 'Marvin Gardens', short: 'Marvin', price: 280, houseCost: 150, mortgage: 140, rent: [24, 120, 360, 850, 1025, 1200] },
    { idx: 30, type: 'gotojail', name: 'Go To Jail', short: 'Go Jail', icon: '🚓' },
    { idx: 31, type: 'street', group: 'green', name: 'Pacific Ave', short: 'Pacific', price: 300, houseCost: 200, mortgage: 150, rent: [26, 130, 390, 900, 1100, 1275] },
    { idx: 32, type: 'street', group: 'green', name: 'North Carolina Ave', short: 'N. Car.', price: 300, houseCost: 200, mortgage: 150, rent: [26, 130, 390, 900, 1100, 1275] },
    { idx: 33, type: 'chest', name: 'Community Chest', short: 'Chest', icon: '🎁' },
    { idx: 34, type: 'street', group: 'green', name: 'Pennsylvania Ave', short: 'Penn Ave', price: 320, houseCost: 200, mortgage: 160, rent: [28, 150, 450, 1000, 1200, 1400] },
    { idx: 35, type: 'railroad', group: 'railroad', name: 'Short Line', short: 'Short Ln', price: 200, mortgage: 100, icon: '🚂' },
    { idx: 36, type: 'chance', name: 'Chance', short: 'Chance', icon: '❓' },
    { idx: 37, type: 'street', group: 'darkblue', name: 'Park Place', short: 'Park Pl', price: 350, houseCost: 200, mortgage: 175, rent: [35, 175, 500, 1100, 1300, 1500] },
    { idx: 38, type: 'tax', name: 'Luxury Tax', short: 'Lux Tax', amount: 100, icon: '💍' },
    { idx: 39, type: 'street', group: 'darkblue', name: 'Boardwalk', short: 'Boardwk', price: 400, houseCost: 200, mortgage: 200, rent: [50, 200, 600, 1400, 1700, 2000] }
];

const CHANCE_DECK = [
    { id: 'ch_go', title: 'Advance to GO', text: 'Advance to GO (Collect $200).', kind: 'move', target: 0 },
    { id: 'ch_illinois', title: 'Advance to Illinois Ave', text: 'Advance to Illinois Avenue. If you pass GO, collect $200.', kind: 'move', target: 24 },
    { id: 'ch_stcharles', title: 'Advance to St. Charles', text: 'Advance to St. Charles Place. If you pass GO, collect $200.', kind: 'move', target: 11 },
    { id: 'ch_util', title: 'Nearest Utility', text: 'Advance to nearest Utility. If owned, roll dice and pay owner 10× roll.', kind: 'nearest_utility' },
    { id: 'ch_rr1', title: 'Nearest Railroad', text: 'Advance to nearest Railroad. If owned, pay 2× normal rent.', kind: 'nearest_rr' },
    { id: 'ch_rr2', title: 'Nearest Railroad', text: 'Advance to nearest Railroad. If owned, pay 2× normal rent.', kind: 'nearest_rr' },
    { id: 'ch_dividend', title: 'Bank Dividend', text: 'Bank pays you dividend of $50.', kind: 'collect', amount: 50 },
    { id: 'ch_jailfree', title: 'Get Out of Jail Free', text: 'Keep this card until needed or trade it to another player.', kind: 'jail_free' },
    { id: 'ch_back3', title: 'Go Back 3 Spaces', text: 'Go back 3 spaces.', kind: 'back', steps: 3 },
    { id: 'ch_gotojail', title: 'Go To Jail', text: 'Go directly to Jail. Do not pass GO, do not collect $200.', kind: 'goto_jail' },
    { id: 'ch_repairs', title: 'General Repairs', text: 'Make general repairs on your properties: $25 per house, $100 per hotel.', kind: 'repairs', house: 25, hotel: 100 },
    { id: 'ch_speeding', title: 'Speeding Fine', text: 'Pay speeding fine of $15.', kind: 'pay', amount: 15 },
    { id: 'ch_reading', title: 'Reading Railroad', text: 'Take a trip to Reading Railroad. If you pass GO, collect $200.', kind: 'move', target: 5 },
    { id: 'ch_boardwalk', title: 'Advance to Boardwalk', text: 'Take a walk on the Boardwalk!', kind: 'move', target: 39 },
    { id: 'ch_chairman', title: 'Elected Chairman', text: 'Pay each other active player $50.', kind: 'pay_each', amount: 50 },
    { id: 'ch_loan', title: 'Building Loan Matures', text: 'Your building loan matures. Collect $150.', kind: 'collect', amount: 150 }
];

const CHEST_DECK = [
    { id: 'cc_go', title: 'Advance to GO', text: 'Advance to GO (Collect $200).', kind: 'move', target: 0 },
    { id: 'cc_bank_err', title: 'Bank Error', text: 'Bank error in your favor. Collect $200.', kind: 'collect', amount: 200 },
    { id: 'cc_doctor', title: "Doctor's Fee", text: 'Pay doctor fee of $50.', kind: 'pay', amount: 50 },
    { id: 'cc_stock', title: 'Sale of Stock', text: 'From sale of stock you get $50.', kind: 'collect', amount: 50 },
    { id: 'cc_jailfree', title: 'Get Out of Jail Free', text: 'Keep this card until needed or trade it to another player.', kind: 'jail_free' },
    { id: 'cc_gotojail', title: 'Go To Jail', text: 'Go directly to Jail. Do not pass GO, do not collect $200.', kind: 'goto_jail' },
    { id: 'cc_holiday', title: 'Holiday Fund Matures', text: 'Holiday fund matures. Collect $100.', kind: 'collect', amount: 100 },
    { id: 'cc_tax_refund', title: 'Income Tax Refund', text: 'Income tax refund. Collect $20.', kind: 'collect', amount: 20 },
    { id: 'cc_birthday', title: 'Happy Birthday!', text: 'Collect $10 from every other active player.', kind: 'collect_each', amount: 10 },
    { id: 'cc_life_ins', title: 'Life Insurance', text: 'Life insurance matures. Collect $100.', kind: 'collect', amount: 100 },
    { id: 'cc_hospital', title: 'Hospital Fees', text: 'Pay hospital fees of $100.', kind: 'pay', amount: 100 },
    { id: 'cc_school', title: 'School Fees', text: 'Pay school fees of $50.', kind: 'pay', amount: 50 },
    { id: 'cc_consult', title: 'Consultancy Fee', text: 'Receive $25 consultancy fee.', kind: 'collect', amount: 25 },
    { id: 'cc_repairs', title: 'Street Repairs', text: 'You are assessed for street repairs: $40 per house, $115 per hotel.', kind: 'repairs', house: 40, hotel: 115 },
    { id: 'cc_beauty', title: 'Beauty Contest', text: 'Second prize in a beauty contest! Collect $10.', kind: 'collect', amount: 10 },
    { id: 'cc_inherit', title: 'Inheritance', text: 'You inherit $100.', kind: 'collect', amount: 100 }
];

const PLAYER_COLORS = ['#ef4444', '#3b82f6', '#10b981', '#f59e0b', '#a855f7', '#06b6d4'];
const GROUP_SORT_ORDER = ['brown', 'lightblue', 'pink', 'orange', 'red', 'yellow', 'green', 'darkblue', 'railroad', 'utility'];

function hexToRgbTuple(hex) {
    const clean = String(hex || '#10b981').replace('#', '');
    const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
    const num = parseInt(full, 16);
    if (!Number.isFinite(num)) return '16, 185, 129';
    return `${(num >> 16) & 255}, ${(num >> 8) & 255}, ${num & 255}`;
}

function getPlayerColor(match, uid) {
    const p = match?.players?.[uid];
    if (p?.color) return p.color;
    const seats = getOrderedSeats(match);
    const idx = seats.indexOf(uid);
    if (idx >= 0) return PLAYER_COLORS[idx % PLAYER_COLORS.length];
    return getTokenMeta(p?.tokenId).color;
}

const PERF_STORAGE_KEY = 'orion_monopoly_perf';

function loadMonopolyPerf() {
    const defaultShake = (typeof window !== 'undefined') && (window.innerWidth <= 900 || Boolean(window.Orion?.native?.isNative?.()));
    try {
        const raw = localStorage.getItem(PERF_STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : {};
        return {
            use2DTokens: Boolean(parsed?.use2DTokens),
            fastAnimations: Boolean(parsed?.fastAnimations),
            lowPower3D: Boolean(parsed?.lowPower3D),
            shakeToRoll: parsed?.shakeToRoll !== undefined ? Boolean(parsed.shakeToRoll) : defaultShake
        };
    } catch (_) {
        return { use2DTokens: false, fastAnimations: false, lowPower3D: false, shakeToRoll: defaultShake };
    }
}

function saveMonopolyPerf(perf) {
    try {
        localStorage.setItem(PERF_STORAGE_KEY, JSON.stringify({
            use2DTokens: Boolean(perf.use2DTokens),
            fastAnimations: Boolean(perf.fastAnimations),
            lowPower3D: Boolean(perf.lowPower3D),
            shakeToRoll: perf.shakeToRoll !== false
        }));
    } catch (_) {}
}

const ui = {
    chatId: null,
    gameId: null,
    match: null,
    unsub: null,
    disconnectRef: null,
    minimized: false,
    perfMenuOpen: false,
    perf: loadMonopolyPerf(),
    mobileTab: 'players',
    expandedPlayerUids: new Set(),
    selectedSpaceIdx: null,
    dismissedCardEventId: null,
    lastDiceEventId: null,
    lastAnimatedMoveId: null,
    isAnimatingMove: false,
    animCancelToken: 0,
    activeRevealMove: null,
    revealSettled: false,
    revealDismissedMoveId: null,
    revealAutoTimer: null,
    actionTimers: new Set(),
    buyInFlight: false,
    cardContinueResolver: null,
    cashPopups: {},
    diceRolling: false,
    diceTimer: null,
    diceFaces: [1, 1],
    tokenVisualPos: {},
    tokenAnimTimers: {},
    tradeOpen: false,
    tradeCounterBase: null,
    tradeTargetUid: '',
    tradeOfferProps: new Set(),
    tradeReqProps: new Set(),
    tradeOfferCash: 0,
    tradeReqCash: 0,
    tradeOfferJail: 0,
    tradeReqJail: 0,
    tradeMinimized: false,
    incomingTradeMinimized: false,
    buyModalMinimized: false,
    spectatorTradeCollapsed: false,
    tradeResultBanner: null,
    tradeResultTimer: null,
    lastSeenTradeResultId: null,
    countdownTickTimer: null,
    chatOpen: typeof window !== 'undefined' ? window.innerWidth > 768 : true,
    chatMessages: [],
    chatUnsub: null,
    chatUnreadCount: 0,
    chatLastSeenCount: 0,
    chatDraft: '',
    chatInitialized: false,
    logExpanded: false,
    touchSwipeStartX: null,
    touchSwipeStartY: null,
    confirmBankruptOpen: false,
    recordedStatsKeys: new Set(),
    recordedLbGameIds: new Set(),
    postedFinishMsgGameId: null,
    lastLogCount: 0,
    mutating: false,
    eventsBound: false
};

const getMyUid = () => getAuth()?.currentUser?.uid || '';

function getMyProfile() {
    const uid = getMyUid();
    const uData = window.currentUserData || {};
    const name = getDisplayName(uData) || document.getElementById('current-user-name')?.innerText?.trim() || getAuth()?.currentUser?.displayName || 'Player';
    return {
        uid,
        name: String(name || 'Player').slice(0, 24),
        avatar: String(uData.profilePic || '')
    };
}

function fmtMoney(n) {
    const num = Math.round(Number(n) || 0);
    if (num < 0) return `-$${Math.abs(num).toLocaleString('en-US')}`;
    return `$${num.toLocaleString('en-US')}`;
}

function shuffleArray(arr) {
    const out = arr.slice();
    for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
}

function getGameRef(chatId, gameId) {
    return ref(getDb(), `${MONOPOLY_NODE}/${chatId}/${gameId}`);
}

function cloneMatch(val) {
    return val ? JSON.parse(JSON.stringify(val)) : null;
}

function normalizeList(val) {
    if (Array.isArray(val)) return val.slice();
    if (val && typeof val === 'object') {
        return Object.keys(val).sort((a, b) => Number(a) - Number(b)).map((k) => val[k]);
    }
    return [];
}

function getTokenMeta(tokenId) {
    return TOKENS.find((t) => t.id === tokenId) || TOKENS[0];
}

function pickFirstAvailableToken(playersMap) {
    const used = new Set(Object.values(playersMap || {}).map((p) => p?.tokenId).filter(Boolean));
    return (TOKENS.find((t) => !used.has(t.id)) || TOKENS[0]).id;
}

function isOwnableSpace(space) {
    return space && (space.type === 'street' || space.type === 'railroad' || space.type === 'utility');
}

function getOrderedSeats(match) {
    const players = match?.players || {};
    const rawOrder = normalizeList(match?.playerOrder);
    const seen = new Set();
    const out = [];
    rawOrder.forEach((u) => {
        if (u && players[u] && !seen.has(u)) {
            seen.add(u);
            out.push(u);
        }
    });
    Object.keys(players).forEach((u) => {
        if (u && !seen.has(u)) {
            seen.add(u);
            out.push(u);
        }
    });
    return out;
}

function getActiveSeats(match) {
    return getOrderedSeats(match).filter((uid) => !match?.players?.[uid]?.bankrupt);
}

function getCurrentTurnUid(match) {
    if (!match || match.status !== 'playing') return '';
    const seats = getOrderedSeats(match);
    if (!seats.length) return '';
    const idx = ((Number(match.turnIndex) || 0) % seats.length + seats.length) % seats.length;
    if (!match.players?.[seats[idx]]?.bankrupt) return seats[idx];
    const active = getActiveSeats(match);
    return active[0] || '';
}

function getPropState(match, spaceIdx) {
    const props = match?.properties || {};
    const entry = props[String(spaceIdx)];
    if (!entry || typeof entry !== 'object') {
        return { owner: null, houses: 0, mortgaged: false };
    }
    return {
        owner: entry.owner || null,
        houses: Math.max(0, Math.min(5, Number(entry.houses) || 0)),
        mortgaged: Boolean(entry.mortgaged)
    };
}

function setPropState(match, spaceIdx, nextObj) {
    if (!match.properties || typeof match.properties !== 'object') match.properties = {};
    if (!nextObj || !nextObj.owner) {
        delete match.properties[String(spaceIdx)];
    } else {
        match.properties[String(spaceIdx)] = {
            owner: nextObj.owner,
            houses: Math.max(0, Math.min(5, Number(nextObj.houses) || 0)),
            mortgaged: Boolean(nextObj.mortgaged)
        };
    }
}

function ownsFullColorSet(match, uid, groupKey) {
    const grp = COLOR_GROUPS[groupKey];
    if (!grp || !uid) return false;
    return grp.spaces.every((idx) => getPropState(match, idx).owner === uid);
}

function groupHasAnyMortgage(match, groupKey) {
    const grp = COLOR_GROUPS[groupKey];
    if (!grp) return false;
    return grp.spaces.some((idx) => getPropState(match, idx).mortgaged);
}

function groupTotalHouses(match, groupKey) {
    const grp = COLOR_GROUPS[groupKey];
    if (!grp) return 0;
    return grp.spaces.reduce((acc, idx) => acc + getPropState(match, idx).houses, 0);
}

function getRentDescriptor(match, spaceIdx, diceTotal = 0, rrMult = 1, utilMult = 0) {
    const sp = BOARD[spaceIdx];
    if (!isOwnableSpace(sp)) return '';
    const ps = getPropState(match, spaceIdx);
    if (!ps.owner) return '';
    if (sp.type === 'railroad') {
        const cnt = getCountOwnedInGroup(match, ps.owner, 'railroad');
        const base = `${cnt} Railroad${cnt === 1 ? '' : 's'}`;
        return rrMult > 1 ? `${base} (2× Card)` : base;
    }
    if (sp.type === 'utility') {
        const cnt = getCountOwnedInGroup(match, ps.owner, 'utility');
        const mult = utilMult >= 10 ? 10 : (cnt >= 2 ? 10 : 4);
        return `Dice (${diceTotal}) × ${mult}`;
    }
    if (ps.houses >= 5) return '🏨 Hotel';
    if (ps.houses > 0) return `🏠 ×${ps.houses}`;
    const fullSet = ownsFullColorSet(match, ps.owner, sp.group) && !groupHasAnyMortgage(match, sp.group);
    return fullSet ? 'Full Set (2×)' : 'Base Rent';
}

function initLastMove(match, actorUid, d1, d2, fromPos) {
    match.lastMove = {
        moveId: `mv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        actorUid,
        dice: [d1, d2],
        fromPos: Number(fromPos) || 0,
        initialTile: Number(fromPos) || 0,
        toPos: Number(fromPos) || 0,
        steps: 0,
        passedGo: false,
        sentToJail: false,
        landedTile: Number(fromPos) || 0,
        eventType: 'none',
        cardMove: null,
        ownerUid: null,
        ownerName: null,
        ownerAvatar: null,
        ownerTokenId: null,
        rentAmount: 0,
        rentLabel: '',
        taxAmount: 0,
        jackpotAmount: 0,
        cardType: null,
        cardTitle: null,
        cardText: null,
        causedDebt: false,
        debtTotal: 0,
        timestamp: Date.now()
    };
}

function sleepMs(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function clearRevealAutoTimer() {
    if (ui.revealAutoTimer) {
        clearTimeout(ui.revealAutoTimer);
        ui.actionTimers?.delete?.(ui.revealAutoTimer);
        ui.revealAutoTimer = null;
    }
}

function registerActionTimer(handle) {
    if (!ui.actionTimers) ui.actionTimers = new Set();
    ui.actionTimers.add(handle);
    return handle;
}

function clearAllActionTimers() {
    clearRevealAutoTimer();
    if (ui.actionTimers) {
        ui.actionTimers.forEach((h) => {
            try { clearTimeout(h); clearInterval(h); } catch (_) {}
        });
        ui.actionTimers.clear();
    }
}

function showFloatingGoBanner() {
    const board = document.querySelector('#orion-monopoly-modal .mp-board');
    if (!board) return;
    const goTile = board.querySelector('.mp-tile[data-space="0"]');
    if (!goTile) return;
    const old = goTile.querySelector('.mp-go-float');
    if (old) old.remove();
    const pill = document.createElement('div');
    pill.className = 'mp-go-float';
    pill.textContent = '+$200 Passed GO!';
    goTile.appendChild(pill);
    setTimeout(() => { try { pill.remove(); } catch (_) {} }, 1500);
}

function triggerCashPopup(uid, amount, isNeg) {
    if (!uid || !amount) return;
    const id = `cp_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
    ui.cashPopups[uid] = { id, text: `${isNeg ? '-' : '+'}${fmtMoney(Math.abs(amount))}`, isNeg };
    renderCashPopupsOnly();
    setTimeout(() => {
        if (ui.cashPopups[uid]?.id === id) {
            delete ui.cashPopups[uid];
            renderCashPopupsOnly();
        }
    }, 2400);
}

function renderCashPopupsOnly() {
    document.querySelectorAll('#orion-monopoly-modal .mp-player-card[data-uid]').forEach((card) => {
        const uid = card.dataset.uid;
        card.querySelectorAll('.mp-cash-popup').forEach((n) => n.remove());
        const pop = ui.cashPopups[uid];
        if (pop) {
            const el = document.createElement('span');
            el.className = `mp-cash-popup${pop.isNeg ? ' is-neg' : ' is-pos'}`;
            el.textContent = pop.text;
            card.appendChild(el);
        }
    });
}

function shouldShowRevealCard(move) {
    if (!move) return false;
    return ['buy_prompt', 'rent', 'tax', 'chance', 'chest', 'goto_jail', 'freeparking'].includes(move.eventType);
}

async function flipCardFromTile(tileIdx, durationMs = 380) {
    const tileEl = document.querySelector(`#orion-monopoly-modal .mp-tile[data-space="${tileIdx}"]`);
    const tileRect = tileEl ? tileEl.getBoundingClientRect() : null;
    const cardEl = document.querySelector('#orion-monopoly-modal .mp-flip-card');
    if (cardEl && tileRect) {
        const cardRect = cardEl.getBoundingClientRect();
        const dx = (tileRect.left + tileRect.width / 2) - (cardRect.left + cardRect.width / 2);
        const dy = (tileRect.top + tileRect.height / 2) - (cardRect.top + cardRect.height / 2);
        cardEl.style.transition = 'none';
        cardEl.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(0.18) perspective(900px) rotateY(-28deg)`;
        cardEl.style.opacity = '0.68';
        void cardEl.offsetWidth;
        cardEl.style.transition = `transform ${durationMs}ms cubic-bezier(0.22, 1, 0.36, 1), opacity 280ms ease`;
        cardEl.style.transform = 'translate3d(0, 0, 0) scale(1) perspective(900px) rotateY(0deg)';
        cardEl.style.opacity = '1';
    }
}

async function walkTokenSegment(uid, startPos, endPos, options = {}) {
    const stillValid = options.stillValid || (() => true);
    const isBackward = Boolean(options.backward);
    const showGo = Boolean(options.passedGo);

    const fast = Boolean(ui.perf?.fastAnimations);
    if (options.directJail) {
        const startTile = document.querySelector(`#orion-monopoly-modal .mp-tile[data-space="${startPos}"]`);
        if (startTile) startTile.classList.add('is-jail-shake');
        await sleepMs(fast ? 100 : 280);
        if (!stillValid()) return false;
        if (startTile) startTile.classList.remove('is-jail-shake');
        ui.tokenVisualPos[uid] = JAIL_INDEX;
        renderBoardTokensOnly(uid, true);
        const jailTile = document.querySelector(`#orion-monopoly-modal .mp-tile[data-space="${JAIL_INDEX}"]`);
        if (jailTile) {
            jailTile.classList.add('is-step-active');
            setTimeout(() => jailTile.classList.remove('is-step-active'), fast ? 180 : 420);
        }
        await sleepMs(fast ? 80 : 220);
        return stillValid();
    }

    const forwardDist = (endPos - startPos + 40) % 40;
    const backwardDist = (startPos - endPos + 40) % 40;
    const steps = isBackward ? backwardDist : forwardDist;
    let passedGoShown = false;

    if (steps > 0 && steps <= 40) {
        const perStep = fast ? (steps > 18 ? 40 : 55) : (steps > 18 ? 105 : 150);
        for (let s = 1; s <= steps; s++) {
            if (!stillValid()) return false;
            const curTileIdx = isBackward
                ? (startPos - s + 40) % 40
                : (startPos + s) % 40;
            ui.tokenVisualPos[uid] = curTileIdx;
            renderBoardTokensOnly(uid, true);
            const tEl = document.querySelector(`#orion-monopoly-modal .mp-tile[data-space="${curTileIdx}"]`);
            if (tEl) {
                tEl.classList.remove('is-step-active');
                void tEl.offsetWidth;
                tEl.classList.add('is-step-active');
                setTimeout(() => tEl.classList.remove('is-step-active'), fast ? 120 : 260);
            }
            if (!isBackward && curTileIdx === 0 && showGo && !passedGoShown) {
                passedGoShown = true;
                showFloatingGoBanner();
            }
            await sleepMs(perStep);
        }
    } else {
        ui.tokenVisualPos[uid] = endPos;
        renderBoardTokensOnly(uid, false);
    }
    await sleepMs(fast ? 70 : 200);
    return stillValid();
}

function waitForAutoContinueOrTap(ms, stillValid) {
    return new Promise((resolve) => {
        let done = false;
        const finish = () => {
            if (done) return;
            done = true;
            ui.cardContinueResolver = null;
            clearTimeout(timer);
            resolve();
        };
        const timer = setTimeout(finish, ms);
        ui.cardContinueResolver = finish;
        if (!stillValid()) finish();
    });
}

async function runMoveAnimationSequence(move) {
    if (!move || !move.moveId) return;
    const myToken = ++ui.animCancelToken;
    const stillValid = () => myToken === ui.animCancelToken && Boolean(ui.match && ui.gameId);

    clearRevealAutoTimer();
    if (typeof ui.cardContinueResolver === 'function') {
        try { ui.cardContinueResolver(); } catch (_) {}
        ui.cardContinueResolver = null;
    }
    ui.isAnimatingMove = true;
    ui.activeRevealMove = null;
    ui.revealSettled = false;
    ui.selectedSpaceIdx = null;
    render();

    // STEP 1: Dice tumble (~750ms normal / ~260ms fast) + crisp hold
    const fast = Boolean(ui.perf?.fastAnimations);
    const finalDice = Array.isArray(move.dice) && move.dice.length === 2 ? move.dice : [1, 1];
    ui.diceRolling = true;
    if (ui.diceTimer) { clearInterval(ui.diceTimer); ui.diceTimer = null; }
    const startT = Date.now();
    const tumbleMs = fast ? 260 : 750;
    while (Date.now() - startT < tumbleMs && stillValid()) {
        ui.diceFaces = [1 + Math.floor(Math.random() * 6), 1 + Math.floor(Math.random() * 6)];
        updateDiceDomOnly();
        await sleepMs(fast ? 55 : 70);
    }
    if (!stillValid()) return;
    ui.diceRolling = false;
    ui.diceFaces = [finalDice[0], finalDice[1]];
    updateDiceDomOnly();
    await sleepMs(fast ? 90 : 250);
    if (!stillValid()) return;

    const uid = move.actorUid;
    const fromPos = Number(move.fromPos) || 0;
    const toPos = Number(move.toPos) || 0;
    const cm = move.cardMove || null;
    const initialTile = move.initialTile !== undefined ? Number(move.initialTile) : toPos;

    ui.tokenVisualPos[uid] = fromPos;
    renderBoardTokensOnly();

    // TWO-STAGE MOVEMENT CARD SEQUENCE
    if (cm && (cm.cardDeck === 'chance' || cm.cardDeck === 'chest' || cm.cardDeck === 'jail')) {
        // STEP 2: Leg 1 walk (fromPos -> initialTile); skip when 3-doubles jails in place
        if (!(cm.cardDeck === 'jail' && initialTile === fromPos)) {
            const leg1Ok = await walkTokenSegment(uid, fromPos, initialTile, {
                stillValid,
                backward: false,
                passedGo: Boolean(move.passedGo),
                directJail: false
            });
            if (!leg1Ok) return;
        }

        // STEP 3: Lift Chance/Chest/Go-To-Jail card from initialTile & auto-continue (~2.4s)
        const cardStageMove = {
            moveId: `${move.moveId}_card`,
            actorUid: uid,
            eventType: cm.cardDeck === 'jail' ? 'goto_jail' : cm.cardDeck,
            landedTile: initialTile,
            cardTitle: cm.cardTitle,
            cardText: cm.cardText,
            isAutoContinueCard: true
        };
        ui.activeRevealMove = cardStageMove;
        ui.revealSettled = false;
        render();
        await flipCardFromTile(initialTile, fast ? 150 : 380);
        await sleepMs(fast ? 150 : 380);
        if (!stillValid()) return;
        ui.revealSettled = true;
        render();

        // Wait ~2.4s (~950ms fast) or user tap-to-continue
        await waitForAutoContinueOrTap(fast ? 950 : 2400, stillValid);
        if (!stillValid()) return;
        ui.activeRevealMove = null;
        ui.revealSettled = false;
        render();

        // STEP 4: Leg 2 automatic walk (initialTile -> targetTile)
        const targetTile = Number(cm.targetTile !== undefined ? cm.targetTile : toPos);
        const leg2Ok = await walkTokenSegment(uid, initialTile, targetTile, {
            stillValid,
            backward: Boolean(cm.backward),
            passedGo: Boolean(cm.passedGoOnCard),
            directJail: cm.cardDeck === 'jail' || Boolean(move.sentToJail)
        });
        if (!leg2Ok) return;

        // Secondary destination event reveal (Buy/Skip, Rent 10x/2x, Tax, Free Parking Jackpot)
        const secondType = cm.secondEventType || 'none';
        if (secondType === 'rent' && Number(cm.secondRentAmount) > 0) {
            triggerCashPopup(uid, cm.secondRentAmount, true);
            if (cm.secondOwnerUid) triggerCashPopup(cm.secondOwnerUid, cm.secondRentAmount, false);
        } else if (secondType === 'tax' && Number(cm.secondTaxAmount) > 0) {
            triggerCashPopup(uid, cm.secondTaxAmount, true);
        } else if (secondType === 'freeparking' && Number(cm.secondJackpotAmount) > 0) {
            triggerCashPopup(uid, cm.secondJackpotAmount, false);
        }

        if (['buy_prompt', 'rent', 'tax', 'freeparking'].includes(secondType)) {
            const destMove = {
                moveId: move.moveId,
                actorUid: uid,
                eventType: secondType,
                landedTile: targetTile,
                toPos: targetTile,
                ownerUid: cm.secondOwnerUid || null,
                ownerName: cm.secondOwnerName || null,
                ownerAvatar: cm.secondOwnerAvatar || '',
                ownerTokenId: cm.secondOwnerTokenId || 'car',
                rentAmount: Number(cm.secondRentAmount) || 0,
                rentLabel: cm.secondRentLabel || 'Rent',
                taxAmount: Number(cm.secondTaxAmount) || 0,
                jackpotAmount: Number(cm.secondJackpotAmount) || 0,
                causedDebt: Boolean(cm.secondCausedDebt),
                debtTotal: Number(cm.secondDebtTotal) || 0
            };
            ui.activeRevealMove = destMove;
            ui.revealSettled = false;
            render();
            await flipCardFromTile(targetTile, fast ? 150 : 380);
            await sleepMs(fast ? 160 : 400);
            if (!stillValid()) return;
            ui.revealSettled = true;
            ui.isAnimatingMove = false;
            render();

            const isMyBuy = secondType === 'buy_prompt' && uid === getMyUid();
            const isMyDebt = secondType === 'rent' && uid === getMyUid() && destMove.causedDebt;
            if (!isMyBuy && !isMyDebt && uid !== getMyUid()) {
                const stampedMoveId = move.moveId;
                const stampedPhase = ui.match?.phase || '';
                const stampedTurnCount = Number(ui.match?.turnCount || 0);
                const stampedTradeId = ui.match?.activeTrade?.id || null;
                clearRevealAutoTimer();
                ui.revealAutoTimer = registerActionTimer(setTimeout(() => {
                    const live = ui.match;
                    if (!live || ui.activeRevealMove?.moveId !== stampedMoveId) return;
                    if ((live.phase || '') !== stampedPhase || Number(live.turnCount || 0) !== stampedTurnCount || (live.activeTrade?.id || null) !== stampedTradeId) return;
                    ui.revealDismissedMoveId = stampedMoveId;
                    ui.activeRevealMove = null;
                    render();
                }, 4200));
            }
        } else {
            ui.isAnimatingMove = false;
            render();
        }
        return;
    }

    // SINGLE-STAGE STANDARD WALK (fromPos -> toPos)
    const walkOk = await walkTokenSegment(uid, fromPos, toPos, {
        stillValid,
        backward: false,
        passedGo: Boolean(move.passedGo),
        directJail: Boolean(move.sentToJail)
    });
    if (!walkOk) return;

    if (move.eventType === 'rent' && Number(move.rentAmount) > 0) {
        triggerCashPopup(move.actorUid, move.rentAmount, true);
        if (move.ownerUid) triggerCashPopup(move.ownerUid, move.rentAmount, false);
    } else if (move.eventType === 'tax' && Number(move.taxAmount) > 0) {
        triggerCashPopup(move.actorUid, move.taxAmount, true);
    } else if (move.eventType === 'freeparking' && Number(move.jackpotAmount) > 0) {
        triggerCashPopup(move.actorUid, move.jackpotAmount, false);
    }

    if (shouldShowRevealCard(move)) {
        const landedIdx = move.landedTile !== undefined ? Number(move.landedTile) : toPos;
        ui.activeRevealMove = move;
        ui.revealSettled = false;
        render();
        await flipCardFromTile(landedIdx, fast ? 150 : 380);
        await sleepMs(fast ? 160 : 400);
        if (!stillValid()) return;
        ui.revealSettled = true;
        ui.isAnimatingMove = false;
        render();

        const isMyBuyPrompt = move.eventType === 'buy_prompt' && move.actorUid === getMyUid();
        const isMyDebtRent = move.eventType === 'rent' && move.actorUid === getMyUid() && move.causedDebt;
        if (!isMyBuyPrompt && !isMyDebtRent && move.actorUid !== getMyUid()) {
            const stampedMoveId = move.moveId;
            const stampedPhase = ui.match?.phase || '';
            const stampedTurnCount = Number(ui.match?.turnCount || 0);
            const stampedTradeId = ui.match?.activeTrade?.id || null;
            clearRevealAutoTimer();
            ui.revealAutoTimer = registerActionTimer(setTimeout(() => {
                const live = ui.match;
                if (!live || ui.activeRevealMove?.moveId !== stampedMoveId) return;
                if ((live.phase || '') !== stampedPhase || Number(live.turnCount || 0) !== stampedTurnCount || (live.activeTrade?.id || null) !== stampedTradeId) return;
                ui.revealDismissedMoveId = stampedMoveId;
                ui.activeRevealMove = null;
                render();
            }, 4200));
        }
    } else {
        ui.isAnimatingMove = false;
        render();
    }
}

function getOwnedSpaces(match, uid) {
    const out = [];
    BOARD.forEach((sp) => {
        if (isOwnableSpace(sp) && getPropState(match, sp.idx).owner === uid) {
            out.push(sp.idx);
        }
    });
    return out;
}

function getCountOwnedInGroup(match, uid, groupKey) {
    const grp = COLOR_GROUPS[groupKey];
    if (!grp || !uid) return 0;
    return grp.spaces.filter((idx) => getPropState(match, idx).owner === uid).length;
}

function calculateRent(match, spaceIdx, diceTotal = 0, multiplier = 1) {
    const sp = BOARD[spaceIdx];
    if (!isOwnableSpace(sp)) return 0;
    const ps = getPropState(match, spaceIdx);
    if (!ps.owner || ps.mortgaged) return 0;

    if (sp.type === 'railroad') {
        const count = getCountOwnedInGroup(match, ps.owner, 'railroad');
        const tiers = [0, 25, 50, 100, 200];
        return (tiers[Math.min(4, count)] || 25) * multiplier;
    }
    if (sp.type === 'utility') {
        const count = getCountOwnedInGroup(match, ps.owner, 'utility');
        const mult = multiplier >= 10 ? 10 : (count >= 2 ? 10 : 4);
        return Math.max(1, Number(diceTotal) || 7) * mult;
    }
    if (ps.houses > 0) {
        return sp.rent[Math.min(5, ps.houses)] || sp.rent[0];
    }
    const base = sp.rent[0] || 0;
    const fullSet = ownsFullColorSet(match, ps.owner, sp.group) && !groupHasAnyMortgage(match, sp.group);
    return fullSet ? base * 2 : base;
}

function canBuildHouse(match, uid, spaceIdx) {
    const sp = BOARD[spaceIdx];
    const p = match?.players?.[uid];
    if (!sp || sp.type !== 'street' || !p || p.bankrupt) return { ok: false, reason: '' };
    const ps = getPropState(match, spaceIdx);
    if (ps.owner !== uid) return { ok: false, reason: 'Not owned' };
    if (!ownsFullColorSet(match, uid, sp.group)) return { ok: false, reason: 'Own full color set to build' };
    if (groupHasAnyMortgage(match, sp.group)) return { ok: false, reason: 'Unmortgage all in set first' };
    if (ps.houses >= 5) return { ok: false, reason: 'Hotel already built' };
    const grpSpaces = COLOR_GROUPS[sp.group].spaces;
    const minHouses = Math.min(...grpSpaces.map((i) => getPropState(match, i).houses));
    if (ps.houses > minHouses) return { ok: false, reason: 'Build evenly across set' };
    if (p.cash < sp.houseCost) return { ok: false, reason: `Need ${fmtMoney(sp.houseCost)}` };
    return { ok: true, cost: sp.houseCost, isHotel: ps.houses === 4 };
}

function canSellHouse(match, uid, spaceIdx) {
    const sp = BOARD[spaceIdx];
    const p = match?.players?.[uid];
    if (!sp || sp.type !== 'street' || !p || p.bankrupt) return { ok: false, reason: '' };
    const ps = getPropState(match, spaceIdx);
    if (ps.owner !== uid) return { ok: false, reason: 'Not owned' };
    if (ps.houses <= 0) return { ok: false, reason: 'No buildings' };
    const grpSpaces = COLOR_GROUPS[sp.group].spaces;
    const maxHouses = Math.max(...grpSpaces.map((i) => getPropState(match, i).houses));
    if (ps.houses < maxHouses) return { ok: false, reason: 'Sell evenly across set' };
    return { ok: true, refund: Math.floor(sp.houseCost / 2), isHotel: ps.houses === 5 };
}

function canMortgage(match, uid, spaceIdx) {
    const sp = BOARD[spaceIdx];
    const p = match?.players?.[uid];
    if (!isOwnableSpace(sp) || !p || p.bankrupt) return { ok: false, reason: '' };
    const ps = getPropState(match, spaceIdx);
    if (ps.owner !== uid) return { ok: false, reason: 'Not owned' };
    if (ps.mortgaged) return { ok: false, reason: 'Already mortgaged' };
    if (sp.type === 'street' && groupTotalHouses(match, sp.group) > 0) {
        return { ok: false, reason: 'Sell all houses in color set first' };
    }
    return { ok: true, value: sp.mortgage };
}

function canUnmortgage(match, uid, spaceIdx) {
    const sp = BOARD[spaceIdx];
    const p = match?.players?.[uid];
    if (!isOwnableSpace(sp) || !p || p.bankrupt) return { ok: false, reason: '' };
    const ps = getPropState(match, spaceIdx);
    if (ps.owner !== uid) return { ok: false, reason: 'Not owned' };
    if (!ps.mortgaged) return { ok: false, reason: 'Not mortgaged' };
    const cost = Math.round(sp.mortgage * 1.1);
    if (p.cash < cost) return { ok: false, reason: `Need ${fmtMoney(cost)}` };
    return { ok: true, cost };
}

function isPropertyTradeable(match, uid, spaceIdx) {
    const sp = BOARD[spaceIdx];
    if (!isOwnableSpace(sp)) return false;
    const ps = getPropState(match, spaceIdx);
    if (ps.owner !== uid) return false;
    if (sp.type === 'street' && groupTotalHouses(match, sp.group) > 0) return false;
    return true;
}

function getNetWorth(match, uid) {
    const p = match?.players?.[uid];
    if (!p) return 0;
    let total = Number(p.cash) || 0;
    getOwnedSpaces(match, uid).forEach((idx) => {
        const sp = BOARD[idx];
        const ps = getPropState(match, idx);
        total += ps.mortgaged ? sp.mortgage : sp.price;
        if (sp.type === 'street' && ps.houses > 0) {
            total += ps.houses * Math.floor(sp.houseCost / 2);
        }
    });
    return total;
}

function ensureStatsBucket(match, uid) {
    if (!match.stats || typeof match.stats !== 'object') match.stats = {};
    if (!match.stats[uid] || typeof match.stats[uid] !== 'object') {
        match.stats[uid] = { propertiesBought: 0, rentCollected: 0, tradesDone: 0 };
    }
    return match.stats[uid];
}

function pushLog(match, text) {
    const log = normalizeList(match.log);
    log.push({
        id: `l_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        text: String(text || '').slice(0, 180),
        ts: Date.now()
    });
    match.log = log.slice(-MAX_GAME_LOG);
}

// Strict non-negative balance & zero-money-duplication accounting
function chargePlayer(match, debtorUid, creditorUidOrBank, amount, reason = 'Payment', isRent = false) {
    const amt = Math.max(0, Math.round(Number(amount) || 0));
    const debtor = match.players?.[debtorUid];
    if (!debtor || amt <= 0) return 0;

    const paidNow = Math.max(0, Math.min(debtor.cash, amt));
    const isBank = !creditorUidOrBank || creditorUidOrBank === 'bank' || !match.players?.[creditorUidOrBank];

    if (isBank) {
        if (match.freeParkingJackpotEnabled && paidNow > 0) {
            match.freeParkingPot = (Number(match.freeParkingPot) || 0) + paidNow;
        }
    } else {
        const cred = match.players[creditorUidOrBank];
        if (cred && !cred.bankrupt && paidNow > 0) {
            cred.cash = (Number(cred.cash) || 0) + paidNow;
            if (isRent) {
                const sb = ensureStatsBucket(match, creditorUidOrBank);
                sb.rentCollected = (Number(sb.rentCollected) || 0) + paidNow;
            }
        }
    }

    debtor.cash = (Number(debtor.cash) || 0) - amt;
    if (debtor.cash < 0) {
        const prevCred = debtor.debt?.creditorUid;
        const effectiveCred = isBank ? (prevCred && prevCred !== 'bank' ? prevCred : 'bank') : creditorUidOrBank;
        debtor.debt = {
            creditorUid: effectiveCred,
            unpaid: Math.abs(debtor.cash),
            reason: String(reason || 'Debt'),
            isRent: Boolean(isRent || debtor.debt?.isRent)
        };
        pushLog(match, `⚠️ ${debtor.name} owes ${fmtMoney(debtor.debt.unpaid)} (${reason}). Raise cash or declare bankruptcy!`);
    } else {
        debtor.debt = null;
    }
    return amt;
}

function creditPlayer(match, uid, amount) {
    const amt = Math.max(0, Math.round(Number(amount) || 0));
    const p = match.players?.[uid];
    if (!p || amt <= 0) return;

    const prevCash = Number(p.cash) || 0;
    const prevDebt = prevCash < 0 ? Math.abs(prevCash) : 0;
    const appliedToDebt = Math.min(prevDebt, amt);

    if (appliedToDebt > 0 && p.debt) {
        const credUid = p.debt.creditorUid;
        if (credUid && credUid !== 'bank' && match.players?.[credUid] && !match.players[credUid].bankrupt) {
            match.players[credUid].cash = (Number(match.players[credUid].cash) || 0) + appliedToDebt;
            if (p.debt.isRent) {
                const sb = ensureStatsBucket(match, credUid);
                sb.rentCollected = (Number(sb.rentCollected) || 0) + appliedToDebt;
            }
        } else if (credUid === 'bank' && match.freeParkingJackpotEnabled) {
            match.freeParkingPot = (Number(match.freeParkingPot) || 0) + appliedToDebt;
        }
    }

    p.cash = prevCash + amt;
    if (p.cash >= 0) {
        if (prevDebt > 0) {
            pushLog(match, `✅ ${p.name} cleared their debt!`);
        }
        p.debt = null;
    } else if (p.debt) {
        p.debt.unpaid = Math.abs(p.cash);
    } else {
        p.debt = { creditorUid: 'bank', unpaid: Math.abs(p.cash), reason: 'Debt', isRent: false };
    }
}

function movePlayerTo(match, uid, targetIdx, awardGo = true, opts = {}) {
    const p = match.players?.[uid];
    if (!p) return false;
    const from = Number(p.position) || 0;
    const to = ((targetIdx % 40) + 40) % 40;
    let passedGo = false;
    if (awardGo && (to < from || (targetIdx >= 40))) {
        passedGo = true;
        creditPlayer(match, uid, GO_SALARY);
        pushLog(match, `🏁 ${p.name} passed GO and collected ${fmtMoney(GO_SALARY)}!`);
    }
    p.position = to;
    if (match.lastMove && match.lastMove.actorUid === uid) {
        if (opts.isLeg2) {
            if (match.lastMove.cardMove) {
                match.lastMove.cardMove.targetTile = to;
                match.lastMove.cardMove.passedGoOnCard = Boolean(passedGo);
            }
        } else {
            match.lastMove.initialTile = to;
            if (passedGo) match.lastMove.passedGo = true;
        }
        match.lastMove.toPos = to;
        match.lastMove.landedTile = to;
        match.lastMove.steps = (to - (Number(match.lastMove.fromPos) || 0) + 40) % 40;
    }
    match.lastMoveEvent = {
        id: `m_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        uid,
        from,
        to,
        passedGo,
        ts: Date.now()
    };
    return passedGo;
}

function sendPlayerToJail(match, uid, reason = '', opts = {}) {
    const p = match.players?.[uid];
    if (!p) return;
    const fromPos = Number(p.position) || 0;
    p.position = JAIL_INDEX;
    p.inJail = true;
    p.jailTurns = 0;
    match.canRollAgain = false;
    match.doublesCount = 0;
    match.phase = 'post_roll';
    match.pendingBuySpace = null;
    if (match.lastMove && match.lastMove.actorUid === uid) {
        match.lastMove.toPos = JAIL_INDEX;
        match.lastMove.landedTile = JAIL_INDEX;
        match.lastMove.sentToJail = true;
        if (!match.lastMove.cardMove) {
            match.lastMove.initialTile = opts.fromTile !== undefined ? Number(opts.fromTile) : fromPos;
            match.lastMove.cardMove = {
                cardDeck: 'jail',
                cardTitle: reason === '3 consecutive doubles' ? '3 Consecutive Doubles' : 'Go To Jail',
                cardText: reason === '3 consecutive doubles'
                    ? 'You rolled 3 consecutive doubles! Sent straight to Jail.'
                    : 'Go directly to Jail. Do not pass GO, do not collect $200.',
                targetTile: JAIL_INDEX,
                backward: false,
                passedGoOnCard: false,
                secondEventType: 'none'
            };
        } else {
            match.lastMove.cardMove.targetTile = JAIL_INDEX;
            match.lastMove.cardMove.secondEventType = 'none';
        }
        if (!match.lastMove.cardTitle) {
            match.lastMove.eventType = 'goto_jail';
        }
    }
    match.lastMoveEvent = {
        id: `j_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        uid,
        from: fromPos,
        to: JAIL_INDEX,
        jailed: true,
        ts: Date.now()
    };
    pushLog(match, `⛓️ ${p.name} was sent to Jail${reason ? ` (${reason})` : ''}!`);
}

function drawDeckCard(match, deckType) {
    const deckKey = deckType === 'chance' ? 'chanceDeck' : 'chestDeck';
    const baseDeck = deckType === 'chance' ? CHANCE_DECK : CHEST_DECK;
    let deck = normalizeList(match[deckKey]);
    if (!deck.length) {
        deck = shuffleArray(baseDeck.map((c) => c.id));
    }
    const cardId = deck.shift();
    const card = baseDeck.find((c) => c.id === cardId) || baseDeck[0];
    // Non-Get-Out-Of-Jail cards go to the bottom immediately
    if (card.kind !== 'jail_free') {
        deck.push(card.id);
    }
    match[deckKey] = deck;
    return card;
}

function resolveLanding(match, uid, diceTotal, options = {}) {
    const p = match.players?.[uid];
    if (!p || p.bankrupt) return;
    const sp = BOARD[p.position];
    if (!sp) return;

    const rrMult = Number(options.rrMultiplier) || 1;
    const utilMult = Number(options.utilMultiplier) || 0;
    const isLeg2 = Boolean(options.isLeg2);

    const recordLandingEvent = (evtType, extras = {}) => {
        const lm = match.lastMove;
        if (!lm || lm.actorUid !== uid) return;
        if (isLeg2 && lm.cardMove) {
            lm.cardMove.secondEventType = evtType;
            if (extras.ownerUid !== undefined) lm.cardMove.secondOwnerUid = extras.ownerUid;
            if (extras.ownerName !== undefined) lm.cardMove.secondOwnerName = extras.ownerName;
            if (extras.ownerAvatar !== undefined) lm.cardMove.secondOwnerAvatar = extras.ownerAvatar;
            if (extras.ownerTokenId !== undefined) lm.cardMove.secondOwnerTokenId = extras.ownerTokenId;
            if (extras.rentAmount !== undefined) lm.cardMove.secondRentAmount = extras.rentAmount;
            if (extras.rentLabel !== undefined) lm.cardMove.secondRentLabel = extras.rentLabel;
            if (extras.taxAmount !== undefined) lm.cardMove.secondTaxAmount = extras.taxAmount;
            if (extras.jackpotAmount !== undefined) lm.cardMove.secondJackpotAmount = extras.jackpotAmount;
            if (extras.causedDebt !== undefined) lm.cardMove.secondCausedDebt = extras.causedDebt;
            if (extras.debtTotal !== undefined) lm.cardMove.secondDebtTotal = extras.debtTotal;
        } else {
            lm.eventType = evtType;
            lm.landedTile = sp.idx;
            Object.assign(lm, extras);
        }
    };

    if (sp.type === 'go') {
        if (!options.alreadyPaidGo) {
            // Landing directly on GO from regular roll already awarded GO if wrapped
            pushLog(match, `🏁 ${p.name} landed on GO!`);
        }
        match.phase = 'post_roll';
        return;
    }

    if (sp.type === 'jail') {
        pushLog(match, `👀 ${p.name} is just visiting Jail.`);
        match.phase = 'post_roll';
        return;
    }

    if (sp.type === 'freeparking') {
        if (match.freeParkingJackpotEnabled && Number(match.freeParkingPot) > 0) {
            const pot = Number(match.freeParkingPot) || 0;
            match.freeParkingPot = 0;
            creditPlayer(match, uid, pot);
            pushLog(match, `🅿️ ${p.name} hit Free Parking Jackpot and collected ${fmtMoney(pot)}!`);
            recordLandingEvent('freeparking', { jackpotAmount: pot });
        } else {
            pushLog(match, `🅿️ ${p.name} parked safely on Free Parking.`);
        }
        match.phase = 'post_roll';
        return;
    }

    if (sp.type === 'gotojail') {
        sendPlayerToJail(match, uid, 'landed on Go To Jail', { fromTile: sp.idx });
        return;
    }

    if (sp.type === 'tax') {
        pushLog(match, `💸 ${p.name} landed on ${sp.name} (${fmtMoney(sp.amount)}).`);
        chargePlayer(match, uid, 'bank', sp.amount, sp.name, false);
        recordLandingEvent('tax', {
            taxAmount: sp.amount,
            causedDebt: p.cash < 0,
            debtTotal: p.cash < 0 ? Math.abs(p.cash) : 0
        });
        match.phase = 'post_roll';
        return;
    }

    if (sp.type === 'chance' || sp.type === 'chest') {
        if (options.skipCard) {
            match.phase = 'post_roll';
            return;
        }
        const card = drawDeckCard(match, sp.type);
        match.lastCardEvent = {
            id: `c_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            deck: sp.type,
            uid,
            playerName: p.name,
            title: card.title,
            text: card.text,
            ts: Date.now()
        };
        if (match.lastMove && match.lastMove.actorUid === uid) {
            match.lastMove.eventType = sp.type;
            match.lastMove.cardType = sp.type;
            match.lastMove.cardTitle = card.title;
            match.lastMove.cardText = card.text;
            if (!isLeg2) match.lastMove.initialTile = sp.idx;
            match.lastMove.landedTile = sp.idx;
        }
        pushLog(match, `${sp.type === 'chance' ? '❓ Chance' : '🎁 Chest'}: ${p.name} drew "${card.title}" — ${card.text}`);
        applyCardEffect(match, uid, card, diceTotal, sp.type, sp.idx);
        if (match.lastMove && match.lastMove.actorUid === uid && p.cash < 0) {
            match.lastMove.causedDebt = true;
            match.lastMove.debtTotal = Math.abs(p.cash);
        }
        return;
    }

    if (isOwnableSpace(sp)) {
        const ps = getPropState(match, sp.idx);
        if (!ps.owner) {
            match.pendingBuySpace = sp.idx;
            match.pendingBuyExpiresAt = null;
            match.phase = 'awaiting_buy';
            recordLandingEvent('buy_prompt');
            pushLog(match, `🏷️ ${p.name} landed on unowned ${sp.name} (${fmtMoney(sp.price)}).`);
            return;
        }
        if (ps.owner === uid) {
            pushLog(match, `🏠 ${p.name} landed on their own ${sp.name}.`);
            match.phase = 'post_roll';
            return;
        }
        const owner = match.players?.[ps.owner];
        if (!owner || owner.bankrupt) {
            match.phase = 'post_roll';
            return;
        }
        if (ps.mortgaged) {
            pushLog(match, `💤 ${sp.name} is mortgaged — ${p.name} pays $0 rent.`);
            match.phase = 'post_roll';
            return;
        }
        const rent = sp.type === 'utility' && utilMult >= 10
            ? Math.max(1, Number(diceTotal) || 7) * 10
            : calculateRent(match, sp.idx, diceTotal, rrMult);
        const rentLabel = getRentDescriptor(match, sp.idx, diceTotal, rrMult, utilMult);
        pushLog(match, `💰 ${p.name} pays ${fmtMoney(rent)} rent to ${owner.name} for ${sp.name}.`);
        chargePlayer(match, uid, ps.owner, rent, `${sp.name} rent`, true);
        recordLandingEvent('rent', {
            ownerUid: ps.owner,
            ownerName: owner.name || 'Owner',
            ownerAvatar: owner.avatar || '',
            ownerTokenId: owner.tokenId || 'car',
            rentAmount: rent,
            rentLabel,
            causedDebt: p.cash < 0,
            debtTotal: p.cash < 0 ? Math.abs(p.cash) : 0
        });
        match.phase = 'post_roll';
    }
}

function applyCardEffect(match, uid, card, diceTotal, deckType = 'chance', initialTileIdx = null) {
    const p = match.players?.[uid];
    if (!p || !card) return;
    const fromTile = initialTileIdx !== null ? Number(initialTileIdx) : (Number(p.position) || 0);

    const beginCardMove = (targetTile, backward = false, passedGoOnCard = false) => {
        if (!match.lastMove || match.lastMove.actorUid !== uid) return;
        match.lastMove.initialTile = fromTile;
        match.lastMove.cardMove = {
            cardDeck: deckType,
            cardTitle: card.title,
            cardText: card.text,
            targetTile,
            backward: Boolean(backward),
            passedGoOnCard: Boolean(passedGoOnCard),
            secondEventType: 'none',
            secondOwnerUid: null,
            secondOwnerName: null,
            secondOwnerAvatar: '',
            secondOwnerTokenId: 'car',
            secondRentAmount: 0,
            secondRentLabel: '',
            secondTaxAmount: 0,
            secondJackpotAmount: 0,
            secondCausedDebt: false,
            secondDebtTotal: 0
        };
    };

    if (card.kind === 'collect') {
        creditPlayer(match, uid, card.amount);
        match.phase = 'post_roll';
        return;
    }
    if (card.kind === 'pay') {
        chargePlayer(match, uid, 'bank', card.amount, card.title, false);
        match.phase = 'post_roll';
        return;
    }
    if (card.kind === 'jail_free') {
        p.jailFreeCards = (Number(p.jailFreeCards) || 0) + 1;
        match.phase = 'post_roll';
        return;
    }
    if (card.kind === 'goto_jail') {
        beginCardMove(JAIL_INDEX, false, false);
        sendPlayerToJail(match, uid, card.title, { fromTile });
        return;
    }
    if (card.kind === 'move') {
        const passed = movePlayerTo(match, uid, card.target, true, { isLeg2: true });
        beginCardMove(card.target, false, passed);
        resolveLanding(match, uid, diceTotal, { alreadyPaidGo: passed, isLeg2: true });
        return;
    }
    if (card.kind === 'back') {
        const target = (Number(p.position) - (card.steps || 3) + 40) % 40;
        movePlayerTo(match, uid, target, false, { isLeg2: true });
        beginCardMove(target, true, false);
        resolveLanding(match, uid, diceTotal, { skipCard: true, isLeg2: true });
        return;
    }
    if (card.kind === 'nearest_rr') {
        const rrs = [5, 15, 25, 35];
        const pos = Number(p.position) || 0;
        const nextRr = rrs.find((r) => r > pos) ?? rrs[0];
        const passed = movePlayerTo(match, uid, nextRr, true, { isLeg2: true });
        beginCardMove(nextRr, false, passed);
        resolveLanding(match, uid, diceTotal, { rrMultiplier: 2, alreadyPaidGo: passed, isLeg2: true });
        return;
    }
    if (card.kind === 'nearest_utility') {
        const utils = [12, 28];
        const pos = Number(p.position) || 0;
        const nextU = utils.find((u) => u > pos) ?? utils[0];
        const passed = movePlayerTo(match, uid, nextU, true, { isLeg2: true });
        beginCardMove(nextU, false, passed);
        // Roll fresh dice for 10x utility rule when owned
        const d1 = 1 + Math.floor(Math.random() * 6);
        const d2 = 1 + Math.floor(Math.random() * 6);
        const ps = getPropState(match, nextU);
        if (ps.owner && ps.owner !== uid && !ps.mortgaged) {
            match.lastDiceEvent = {
                id: `du_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                uid,
                d1, d2, total: d1 + d2, isDouble: d1 === d2,
                ts: Date.now()
            };
        }
        resolveLanding(match, uid, d1 + d2, { utilMultiplier: 10, alreadyPaidGo: passed, isLeg2: true });
        return;
    }
    if (card.kind === 'repairs') {
        let total = 0;
        getOwnedSpaces(match, uid).forEach((idx) => {
            const ps = getPropState(match, idx);
            if (ps.houses >= 5) total += card.hotel;
            else if (ps.houses > 0) total += ps.houses * card.house;
        });
        if (total > 0) {
            pushLog(match, `🔨 ${p.name} owes ${fmtMoney(total)} for property repairs.`);
            chargePlayer(match, uid, 'bank', total, card.title, false);
        } else {
            pushLog(match, `🔨 ${p.name} owns no buildings — $0 repairs.`);
        }
        match.phase = 'post_roll';
        return;
    }
    if (card.kind === 'pay_each') {
        const others = getActiveSeats(match).filter((o) => o !== uid);
        let totalOwed = 0;
        others.forEach((otherUid) => {
            totalOwed += card.amount;
            const other = match.players?.[otherUid];
            if (other && !other.bankrupt) {
                const payable = Math.max(0, Math.min(p.cash, card.amount));
                if (payable > 0) other.cash = (Number(other.cash) || 0) + payable;
                p.cash = (Number(p.cash) || 0) - card.amount;
                if (p.cash < 0) {
                    p.debt = { creditorUid: otherUid, unpaid: Math.abs(p.cash), reason: card.title, isRent: false };
                }
            }
        });
        if (p.cash >= 0) p.debt = null;
        else pushLog(match, `⚠️ ${p.name} owes ${fmtMoney(Math.abs(p.cash))} (${card.title}). Raise cash or declare bankruptcy!`);
        if (totalOwed > 0) pushLog(match, `💳 ${p.name} paid ${fmtMoney(card.amount)} to each active player.`);
        match.phase = 'post_roll';
        return;
    }
    if (card.kind === 'collect_each') {
        const others = getActiveSeats(match).filter((o) => o !== uid);
        others.forEach((otherUid) => {
            chargePlayer(match, otherUid, uid, card.amount, card.title, false);
        });
        match.phase = 'post_roll';
    }
}

function advanceToNextPlayer(match) {
    const seats = getOrderedSeats(match);
    if (!seats.length) return;
    let idx = ((Number(match.turnIndex) || 0) % seats.length + seats.length) % seats.length;
    for (let step = 0; step < seats.length; step++) {
        idx = (idx + 1) % seats.length;
        const cand = seats[idx];
        if (!match.players?.[cand]?.bankrupt) {
            match.turnIndex = idx;
            match.phase = 'pre_roll';
            match.canRollAgain = false;
            match.doublesCount = 0;
            match.pendingBuySpace = null;
            match.turnCount = (Number(match.turnCount) || 0) + 1;
            if (match.activeTrade && match.activeTrade.fromUid !== cand && match.activeTrade.toUid !== cand) {
                // Clear stale trades from previous turn
                match.activeTrade = null;
            }
            pushLog(match, `➡️ It's ${match.players[cand].name}'s turn.`);
            return;
        }
    }
}

function checkWinCondition(match) {
    const active = getActiveSeats(match);
    if (active.length === 1 && match.status === 'playing') {
        const winnerUid = active[0];
        const winner = match.players?.[winnerUid];
        match.status = 'finished';
        match.phase = 'finished';
        match.winnerUid = winnerUid;
        match.winnerName = winner?.name || 'Winner';
        match.winnerNetWorth = getNetWorth(match, winnerUid);
        match.finishedAt = Date.now();
        match.activeTrade = null;
        match.pendingBuySpace = null;
        pushLog(match, `🏆 ${match.winnerName} wins Monopoly with ${fmtMoney(match.winnerNetWorth)} net worth!`);
        return true;
    }
    if (active.length === 0 && match.status === 'playing') {
        match.status = 'closed';
        match.phase = 'closed';
        match.closedAt = Date.now();
        match.activeTrade = null;
        return true;
    }
    return false;
}

async function runAtomicUpdate(mutatorFn) {
    if (!ui.chatId || !ui.gameId) return null;
    if (ui.mutating) return null;
    ui.mutating = true;
    try {
        const gRef = getGameRef(ui.chatId, ui.gameId);
        let abortedReason = null;
        const tx = await runTransaction(gRef, (curr) => {
            if (!curr) return curr;
            const next = cloneMatch(curr);
            const ok = mutatorFn(next, (msg) => { abortedReason = msg; });
            if (ok === false) return undefined;
            next.updatedAt = Date.now();
            return next;
        });
        if (!tx.committed && abortedReason) {
            showNotification(abortedReason, 'error');
        }
        return tx;
    } catch (err) {
        console.error('[Monopoly] Transaction error:', err);
        showNotification('Could not sync move. Please retry.', 'error');
        return null;
    } finally {
        ui.mutating = false;
    }
}

async function syncInviteEmbedStatus(chatId, inviteMsgId, status) {
    if (!chatId || !inviteMsgId) return;
    const isEnded = status === 'closed' || status === 'finished';
    try {
        await update(ref(getDb(), `messages/${chatId}/${inviteMsgId}`), {
            expired: isEnded,
            gameStatus: status,
            status
        });
    } catch (_) {}
}

async function postChatNotice(chatId, text) {
    if (!chatId || !text || isSystemChannelId(chatId) || isSavedMessagesChatId(chatId)) return;
    const p = getMyProfile();
    const base = getChatMessagesBasePath(chatId, p.uid);
    if (!base) return;
    try {
        const msgRef = push(ref(getDb(), base));
        await set(msgRef, {
            sender_id: p.uid,
            sender_name: p.name,
            text,
            createdAt: serverTimestamp(),
            timestamp: Date.now()
        });
    } catch (_) {}
}

function getSessionPayload() {
    const m = ui.match;
    if (!m || !ui.chatId || !ui.gameId) return null;
    const myUid = getMyUid();
    const turnUid = getCurrentTurnUid(m);
    const hasIncomingTrade = Boolean(m.activeTrade && m.activeTrade.toUid === myUid);
    const isYourTurn = m.status === 'playing' && (turnUid === myUid || hasIncomingTrade);
    const activeCount = getActiveSeats(m).length;
    let statusText = `Lobby · ${getOrderedSeats(m).length} players`;
    if (m.status === 'finished') statusText = `Winner: ${m.winnerName || 'Done'}`;
    else if (m.status === 'playing') {
        const me = m.players?.[myUid];
        if (hasIncomingTrade) statusText = `🤝 Trade Offer from ${m.activeTrade.fromName || 'Player'}!`;
        else if (me && me.cash < 0) statusText = `In Debt (${fmtMoney(me.cash)})!`;
        else if (turnUid === myUid) statusText = `Your Turn! · ${activeCount} players`;
        else statusText = `${m.players?.[turnUid]?.name || 'Player'}'s Turn · ${activeCount} players`;
    }
    return {
        type: 'monopoly',
        chatId: ui.chatId,
        gameId: ui.gameId,
        title: 'Monopoly',
        icon: '🎩',
        statusText,
        isYourTurn,
        minimized: ui.minimized,
        onMinimize: () => minimizeMonopoly(),
        onRestore: () => restoreMonopoly(),
        onLeave: () => handleLeaveOrClose()
    };
}

function syncVisibilityAndSession() {
    const modal = document.getElementById('orion-monopoly-modal');
    const hasMatch = Boolean(ui.chatId && ui.gameId && ui.match && ui.match.status !== 'closed');
    if (modal) {
        const wasVisible = modal.style.display === 'flex';
        const shouldShow = Boolean(hasMatch && !ui.minimized);
        modal.style.display = shouldShow ? 'flex' : 'none';
        if (shouldShow && !wasVisible) {
            window.Orion?.pushMobileNavState?.('monopoly');
        }
    }
    if (hasMatch) {
        const payload = getSessionPayload();
        if (typeof window.Orion?.setActiveGameSession === 'function') {
            window.Orion.setActiveGameSession(payload);
        }
        if (ui.minimized) {
            window.Orion?.minimizedGame?.show?.({
                id: 'monopoly',
                title: payload.title,
                icon: payload.icon,
                statusText: payload.statusText,
                isYourTurn: payload.isYourTurn,
                onRestore: () => restoreMonopoly(),
                onLeave: () => handleLeaveOrClose()
            });
        } else {
            window.Orion?.minimizedGame?.hide?.('monopoly');
        }
        window.Orion?.native?.keepAwake?.[ui.minimized ? 'allowSleep' : 'keepAwake']?.('monopoly');
        syncShakeListener(!ui.minimized && ui.match?.status === 'playing');
    } else {
        window.Orion?.minimizedGame?.hide?.('monopoly');
        window.Orion?.native?.keepAwake?.allowSleep?.('monopoly');
        syncShakeListener(false);
        if (window.Orion?.activeGame?.type === 'monopoly') {
            window.Orion?.clearActiveGameSession?.('monopoly');
        }
    }
}

function minimizeMonopoly() {
    ui.minimized = true;
    syncVisibilityAndSession();
}

function restoreMonopoly() {
    if (!ui.chatId || !ui.gameId || !ui.match) return false;
    ui.minimized = false;
    window.Orion?.native?.localNotifications?.cancelByExtra?.((extra) => extra?.kind === 'game' && extra?.game === 'monopoly').catch?.(() => {});
    syncVisibilityAndSession();
    render();
    return true;
}

let _shakeHandle = null;
let _lastShakeAt = 0;
let _lastAccelMag = 0;

function syncShakeListener(shouldRun) {
    const enabled = Boolean(shouldRun && ui.perf?.shakeToRoll !== false && window.Orion?.native?.motion?.isAvailable?.());
    if (!enabled) {
        if (_shakeHandle && typeof _shakeHandle.remove === 'function') {
            try { _shakeHandle.remove(); } catch (_) {}
        }
        _shakeHandle = null;
        return;
    }
    if (_shakeHandle) return;
    window.Orion.native.motion.addAccelListener((ev) => {
        if (ui.minimized || !ui.match || ui.match.status !== 'playing' || ui.isAnimatingMove) return;
        const myUid = getMyUid();
        if (getCurrentTurnUid(ui.match) !== myUid) return;
        const me = ui.match.players?.[myUid];
        if (!me || me.bankrupt || me.cash < 0) return;
        const canRoll = ui.match.phase === 'pre_roll' || (ui.match.phase === 'post_roll' && ui.match.canRollAgain && !me.inJail);
        if (!canRoll) return;
        const a = ev?.accelerationIncludingGravity || ev?.acceleration;
        if (!a) return;
        const mag = Math.sqrt((a.x || 0) ** 2 + (a.y || 0) ** 2 + (a.z || 0) ** 2);
        const delta = Math.abs(mag - _lastAccelMag);
        _lastAccelMag = mag;
        const now = Date.now();
        if (delta > 16 && (now - _lastShakeAt) > 1500) {
            _lastShakeAt = now;
            window.Orion?.native?.haptics?.impact?.('MEDIUM');
            rollDiceAction();
        }
    }).then((h) => { _shakeHandle = h; }).catch(() => {});
}

function detachListener() {
    syncShakeListener(false);
    if (typeof ui.unsub === 'function') {
        try { ui.unsub(); } catch (_) {}
        ui.unsub = null;
    }
    if (typeof ui.chatUnsub === 'function') {
        try { ui.chatUnsub(); } catch (_) {}
        ui.chatUnsub = null;
    }
    if (ui.countdownTickTimer) {
        clearInterval(ui.countdownTickTimer);
        ui.countdownTickTimer = null;
    }
    clearAllActionTimers();
    if (ui.tradeResultTimer) {
        clearTimeout(ui.tradeResultTimer);
        ui.tradeResultTimer = null;
    }
    try { window.Orion?.monopoly3D?.disposeBoard?.(); } catch (_) {}
    try { window.Orion?.monopoly3D?.stopLobbyPreviews?.(); } catch (_) {}
    if (ui.disconnectRef) {
        try { onDisconnect(ui.disconnectRef).cancel(); } catch (_) {}
        ui.disconnectRef = null;
    }
    Object.values(ui.tokenAnimTimers).forEach((id) => clearTimeout(id));
    ui.tokenAnimTimers = {};
    if (ui.diceTimer) {
        clearInterval(ui.diceTimer);
        ui.diceTimer = null;
    }
    clearRevealAutoTimer();
    if (typeof ui.cardContinueResolver === 'function') {
        try { ui.cardContinueResolver(); } catch (_) {}
        ui.cardContinueResolver = null;
    }
    ui.animCancelToken++;
    ui.isAnimatingMove = false;
    ui.activeRevealMove = null;
    ui.revealSettled = false;
    ui.cashPopups = {};
    ui.expandedPlayerUids.clear();
    ui.chatId = null;
    ui.gameId = null;
    ui.match = null;
    ui.minimized = false;
    ui.selectedSpaceIdx = null;
    ui.tradeOpen = false;
    ui.tradeMinimized = false;
    ui.incomingTradeMinimized = false;
    ui.buyModalMinimized = false;
    ui.spectatorTradeCollapsed = false;
    ui.tradeResultBanner = null;
    ui.chatMessages = [];
    ui.chatUnreadCount = 0;
    ui.chatLastSeenCount = 0;
    ui.chatInitialized = false;
    ui.chatDraft = '';
    ui.logExpanded = false;
    ui.confirmBankruptOpen = false;
    syncVisibilityAndSession();
}

async function createLobbyInChat(chatId) {
    if (!getAuth()?.currentUser) {
        showNotification('Please sign in to play Monopoly.', 'error');
        return;
    }
    if (!chatId || isSystemChannelId(chatId) || isSavedMessagesChatId(chatId)) {
        showNotification('Start Monopoly inside a DM or group chat.', 'info');
        return;
    }
    const me = getMyProfile();
    const gameRef = push(ref(getDb(), `${MONOPOLY_NODE}/${chatId}`));
    const gameId = gameRef.key;

    const initialLobby = {
        id: gameId,
        gameId,
        chatId,
        type: 'monopoly',
        gameType: 'Monopoly',
        status: 'lobby',
        phase: 'lobby',
        hostUid: me.uid,
        hostName: me.name,
        startingCash: 1500,
        freeParkingJackpotEnabled: false,
        freeParkingPot: 0,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        turnIndex: 0,
        turnCount: 1,
        doublesCount: 0,
        canRollAgain: false,
        playerOrder: [me.uid],
        players: {
            [me.uid]: {
                uid: me.uid,
                name: me.name,
                avatar: me.avatar,
                tokenId: TOKENS[0].id,
                cash: 1500,
                position: 0,
                inJail: false,
                jailTurns: 0,
                jailFreeCards: 0,
                bankrupt: false,
                joinedAt: Date.now()
            }
        },
        properties: {},
        log: [{ id: 'l_0', text: `🎩 ${me.name} opened a Monopoly lobby.`, ts: Date.now() }]
    };

    await set(gameRef, initialLobby);

    let inviteMsgId = null;
    const inviteText = `🎩 ${me.name} started a game of Monopoly! Tap Join to play.`;
    const invitePreview = `🎩 Started a game of Monopoly!`;
    if (typeof window.Orion?.sendGameInviteMessage === 'function') {
        inviteMsgId = await window.Orion.sendGameInviteMessage({
            chatId,
            gameId,
            gameType: 'monopoly',
            type: 'monopoly',
            text: inviteText,
            previewText: invitePreview,
            gameStatus: 'lobby'
        });
    } else {
        const msgBase = getChatMessagesBasePath(chatId, me.uid);
        if (msgBase) {
            const msgRef = push(ref(getDb(), msgBase));
            inviteMsgId = msgRef.key;
            await set(msgRef, {
                sender: me.uid,
                sender_id: me.uid,
                senderId: me.uid,
                uid: me.uid,
                sender_name: me.name,
                senderName: me.name,
                text: inviteText,
                gameInvite: true,
                isGameInvite: true,
                gameType: 'monopoly',
                type: 'monopoly',
                gameId,
                gameStatus: 'lobby',
                createdAt: serverTimestamp(),
                timestamp: Date.now()
            });
            if (typeof window.scrollToBottom === 'function') window.scrollToBottom();
        }
    }
    if (inviteMsgId) {
        await update(gameRef, { inviteMsgId }).catch(() => {});
    }

    await openLobby(chatId, gameId);
}

async function openLobby(chatId, gameId) {
    if (!chatId || !gameId || !getAuth()?.currentUser) return;
    ensureModalDom();
    if (ui.chatId === chatId && ui.gameId === gameId && ui.match && typeof ui.unsub === 'function') {
        ui.minimized = false;
        syncVisibilityAndSession();
        render();
        return;
    }
    detachListener();

    const gRef = getGameRef(chatId, gameId);
    const snap = await get(gRef);
    if (!snap.exists()) {
        showNotification('This Monopoly lobby has closed or expired.', 'info');
        return;
    }
    const initial = snap.val();
    if (initial.status === 'closed') {
        if (initial.inviteMsgId) syncInviteEmbedStatus(chatId, initial.inviteMsgId, 'closed');
        showNotification('This Monopoly lobby is closed.', 'info');
        return;
    }

    const me = getMyProfile();
    if (initial.status === 'lobby' && !initial.players?.[me.uid]) {
        const count = Object.keys(initial.players || {}).length;
        if (count >= MONOPOLY_MAX_PLAYERS) {
            showNotification(`Monopoly lobby is full (${MONOPOLY_MAX_PLAYERS} players max).`, 'error');
            return;
        }
        await runTransaction(gRef, (curr) => {
            if (!curr || curr.status !== 'lobby') return curr;
            const next = cloneMatch(curr);
            if (!next.players) next.players = {};
            const order = getOrderedSeats(next);
            if (!next.players[me.uid] && order.length < MONOPOLY_MAX_PLAYERS) {
                next.players[me.uid] = {
                    uid: me.uid,
                    name: me.name,
                    avatar: me.avatar,
                    tokenId: pickFirstAvailableToken(next.players),
                    cash: Number(next.startingCash) || 1500,
                    position: 0,
                    inJail: false,
                    jailTurns: 0,
                    jailFreeCards: 0,
                    bankrupt: false,
                    joinedAt: Date.now()
                };
                order.push(me.uid);
                next.playerOrder = order;
                pushLog(next, `👋 ${me.name} joined the lobby.`);
                next.updatedAt = Date.now();
            }
            return next;
        });
    } else if (initial.status === 'playing' && !initial.players?.[me.uid]) {
        showNotification('This Monopoly game is already in progress.', 'info');
        return;
    }

    ui.chatId = chatId;
    ui.gameId = gameId;
    ui.minimized = false;
    ui.selectedSpaceIdx = null;
    ui.tradeOpen = false;
    ui.tradeMinimized = false;
    ui.incomingTradeMinimized = false;
    ui.buyModalMinimized = false;
    ui.spectatorTradeCollapsed = false;
    ui.chatOpen = window.innerWidth > 768;
    ui.chatUnreadCount = 0;
    ui.chatLastSeenCount = 0;
    ui.chatInitialized = false;
    ui.chatMessages = [];
    ui.confirmBankruptOpen = false;
    ui.lastSeenTradeResultId = initial.lastTradeResult?.id || null;

    if (initial.lastDiceEvent?.id) {
        ui.lastDiceEventId = initial.lastDiceEvent.id;
        ui.diceFaces = [initial.lastDiceEvent.d1 || 1, initial.lastDiceEvent.d2 || 1];
    }
    if (initial.lastMove?.moveId) {
        ui.lastAnimatedMoveId = initial.lastMove.moveId;
        ui.revealDismissedMoveId = initial.lastMove.moveId;
    }
    if (initial.lastCardEvent?.id) {
        ui.dismissedCardEventId = initial.lastCardEvent.id;
    }
    Object.values(initial.players || {}).forEach((p) => {
        if (p?.uid) ui.tokenVisualPos[p.uid] = Number(p.position) || 0;
    });

    ui.unsub = onValue(gRef, (mSnap) => {
        const val = mSnap.val();
        if (!val || val.status === 'closed') {
            if (val?.inviteMsgId) syncInviteEmbedStatus(chatId, val.inviteMsgId, 'closed');
            detachListener();
            showNotification('Monopoly lobby closed.', 'info');
            return;
        }
        const startedAnim = handleIncomingEffects(val);
        const prevTurnUid = ui.match ? getCurrentTurnUid(ui.match) : null;
        const prevPhase = ui.match?.phase || null;
        const prevTurnCount = Number(ui.match?.turnCount || 0);
        const prevTradeId = ui.match?.activeTrade?.id || null;
        const wasInitialized = Boolean(ui.match);
        const nextTurnUid = getCurrentTurnUid(val);
        if (wasInitialized && (val.phase !== prevPhase || Number(val.turnCount || 0) !== prevTurnCount || nextTurnUid !== prevTurnUid || (val.activeTrade?.id || null) !== prevTradeId)) {
            clearAllActionTimers();
        }
        if (val.activeTrade?.id && val.activeTrade.id !== prevTradeId) {
            ui.incomingTradeMinimized = false;
            ui.spectatorTradeCollapsed = false;
        }
        if (val.phase !== 'awaiting_buy') {
            ui.buyModalMinimized = false;
        }
        if (val.lastTradeResult?.id && val.lastTradeResult.id !== ui.lastSeenTradeResultId) {
            ui.lastSeenTradeResultId = val.lastTradeResult.id;
            showTradeResultFlash(val.lastTradeResult);
        }
        ui.match = val;

        // Native Android turn & trade offer alerts when minimized or backgrounded
        if (wasInitialized && val.status === 'playing') {
            const myUidNotif = getMyUid();
            const newTurnUid = getCurrentTurnUid(val);
            if (myUidNotif && newTurnUid === myUidNotif && prevTurnUid !== myUidNotif) {
                window.Orion?.native?.haptics?.notification?.('SUCCESS');
            }
            const ln = window.Orion?.native?.localNotifications;
            const gamePrefs = ln?.getPrefs?.() || { gameAlerts: true };
            const shouldAlert = Boolean(ui.minimized || window.Orion?.native?.isAppInBackground?.() || document.hidden);
            if (myUidNotif && shouldAlert && gamePrefs.gameAlerts !== false && ln?.isAvailable?.()) {
                if (newTurnUid === myUidNotif && prevTurnUid !== myUidNotif) {
                    const dk = `mono_turn_${gameId}_${Number(val.turnCount) || 0}_${myUidNotif}`;
                    if (!ln.markAndCheckDuplicate(dk)) {
                        ln.schedule({
                            id: ln.makeNotifId(dk),
                            title: '🎩 Monopoly — Your Turn!',
                            body: 'Tap to roll the dice',
                            channelId: 'orion_games',
                            extra: { kind: 'game', game: 'monopoly', gameId, chatId }
                        }).catch(() => {});
                    }
                }
                const tr = val.activeTrade;
                if (tr?.id && tr.id !== prevTradeId && tr.toUid === myUidNotif && !window.Orion?.isUserBlocked?.(tr.fromUid)) {
                    const dk = `mono_trade_${gameId}_${tr.id}`;
                    if (!ln.markAndCheckDuplicate(dk)) {
                        const fromName = val.players?.[tr.fromUid]?.name || 'A player';
                        ln.schedule({
                            id: ln.makeNotifId(dk),
                            title: '🎩 Monopoly — Trade Offer!',
                            body: `🤝 ${fromName} sent you a trade offer (45s)`,
                            channelId: 'orion_games',
                            extra: { kind: 'game', game: 'monopoly', gameId, chatId }
                        }).catch(() => {});
                    }
                }
            }
        }
        if (val.status === 'finished') {
            handleMatchFinishedEffects(val);
        }
        syncVisibilityAndSession();
        if (!startedAnim) render();
    });

    ensureMpServerTimeOffset();
    attachChatListener(chatId, gameId);
    ensureCountdownTicker();
}

function showTradeResultFlash(result) {
    if (!result) return;
    clearAllActionTimers();
    if (ui.tradeResultTimer) {
        clearTimeout(ui.tradeResultTimer);
        ui.tradeResultTimer = null;
    }
    ui.tradeResultBanner = result;
    ui.tradeResultTimer = setTimeout(() => {
        ui.tradeResultBanner = null;
        ui.tradeResultTimer = null;
        render();
    }, 3500);
}

function attachChatListener(chatId, gameId) {
    if (typeof ui.chatUnsub === 'function') {
        try { ui.chatUnsub(); } catch (_) {}
        ui.chatUnsub = null;
    }
    const chatRef = ref(getDb(), `${MONOPOLY_NODE}/${chatId}/${gameId}/chat`);
    ui.chatUnsub = onValue(chatRef, (snap) => {
        const raw = snap.val() || {};
        const arr = Object.entries(raw)
            .map(([id, msg]) => ({ id, ...(msg || {}) }))
            .filter((m) => m.text)
            .sort((a, b) => (Number(a.ts) || 0) - (Number(b.ts) || 0))
            .slice(-MAX_GAME_CHAT);
        const prevLen = ui.chatMessages.length;
        ui.chatMessages = arr;
        if (!ui.chatInitialized) {
            ui.chatInitialized = true;
            ui.chatLastSeenCount = arr.length;
            ui.chatUnreadCount = 0;
        } else if (!ui.chatOpen && arr.length > prevLen) {
            const added = arr.slice(prevLen);
            const myUid = getMyUid();
            const foreignAdded = added.filter((m) => m.uid !== myUid).length;
            if (foreignAdded > 0) ui.chatUnreadCount += foreignAdded;
        } else if (ui.chatOpen) {
            ui.chatUnreadCount = 0;
            ui.chatLastSeenCount = arr.length;
        }
        renderChatPanelOnly();
    });
}

async function sendGameChatMessage(rawText) {
    const text = String(rawText || '').trim().slice(0, 300);
    if (!text || !ui.chatId || !ui.gameId) return;
    const me = getMyProfile();
    const pColor = getPlayerColor(ui.match, me.uid);
    const chatRef = push(ref(getDb(), `${MONOPOLY_NODE}/${ui.chatId}/${ui.gameId}/chat`));
    ui.chatDraft = '';
    try {
        await set(chatRef, {
            uid: me.uid,
            name: me.name,
            avatar: me.avatar || '',
            color: pColor || '#10b981',
            text,
            ts: Date.now()
        });
    } catch (err) {
        showNotification('Could not send game chat message.', 'error');
    }
}

function fmtShortTime(ts) {
    const d = new Date(Number(ts) || Date.now());
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
}

function renderChatMessagesHtml() {
    if (!ui.chatMessages.length) {
        return `<div class="mp-chat-empty">No messages yet. Say hi or negotiate a deal! 💬</div>`;
    }
    return ui.chatMessages.map((msg) => {
        const isMe = msg.uid === getMyUid();
        const color = msg.color || getPlayerColor(ui.match, msg.uid) || '#10b981';
        const avatarInner = msg.avatar
            ? `<img src="${escapeHTML(window.toDisplayableDriveImageUrl?.(msg.avatar) || msg.avatar)}" alt="" referrerpolicy="no-referrer">`
            : `<span>${escapeHTML((msg.name || '?')[0].toUpperCase())}</span>`;
        return `
            <div class="mp-chat-msg${isMe ? ' is-me' : ''}">
                <div class="mp-chat-avatar" style="border-color:${color}">${avatarInner}</div>
                <div class="mp-chat-body">
                    <div class="mp-chat-meta">
                        <strong style="color:${color}">${escapeHTML(msg.name || 'Player')}</strong>
                        <span>${fmtShortTime(msg.ts)}</span>
                    </div>
                    <div class="mp-chat-text">${escapeHTML(msg.text)}</div>
                </div>
            </div>
        `;
    }).join('');
}

function renderChatPanelOnly() {
    const modal = document.getElementById('orion-monopoly-modal');
    if (!modal) return;
    const feed = modal.querySelector('#mp-chat-feed');
    if (feed) {
        const nearBottom = (feed.scrollHeight - feed.scrollTop - feed.clientHeight) < 80;
        feed.innerHTML = renderChatMessagesHtml();
        if (nearBottom || ui.chatOpen) {
            feed.scrollTop = feed.scrollHeight;
        }
    }
    const badge = modal.querySelector('#mp-chat-unread-badge');
    if (badge) {
        badge.textContent = ui.chatUnreadCount > 99 ? '99+' : String(ui.chatUnreadCount);
        badge.style.display = ui.chatUnreadCount > 0 ? 'inline-flex' : 'none';
    }
}

function ensureCountdownTicker() {
    if (ui.countdownTickTimer) return;
    ui.countdownTickTimer = setInterval(() => {
        const m = ui.match;
        if (!m || m.status !== 'playing') return;
        const now = serverNow();

        // Update live trade offer countdown labels & progress bars (buy prompts NEVER auto-pass)
        const modal = document.getElementById('orion-monopoly-modal');
        if (modal && m.activeTrade?.expiresAt) {
            const remMs = Math.max(0, Number(m.activeTrade.expiresAt) - now);
            const remSec = Math.ceil(remMs / 1000);
            const pct = Math.max(0, Math.min(100, (remMs / TRADE_TIMEOUT_MS) * 100));
            const urgency = remSec <= 7 ? 'is-danger' : (remSec <= 15 ? 'is-warn' : '');
            modal.querySelectorAll('[data-mp-trade-timer-text]').forEach((el) => {
                el.textContent = `${remSec}s`;
                el.classList.remove('is-warn', 'is-danger');
                if (urgency) el.classList.add(urgency);
            });
            modal.querySelectorAll('[data-mp-trade-timer-bar]').forEach((el) => {
                el.style.width = `${pct}%`;
                el.classList.remove('is-warn', 'is-danger');
                if (urgency) el.classList.add(urgency);
            });
        }

        // Auto-pass expired trade idempotently via RTDB transaction using serverNow()
        if (m.activeTrade && (m.activeTrade.status || 'pending') === 'pending' && Number(m.activeTrade.expiresAt) > 0 && now >= Number(m.activeTrade.expiresAt)) {
            const expiredId = m.activeTrade.id;
            const stampedTurnCount = Number(m.turnCount || 0);
            runAtomicUpdate((next) => {
                if (Number(next.turnCount || 0) !== stampedTurnCount) return false;
                const tr = next.activeTrade;
                if (!tr || tr.id !== expiredId) return false;
                if ((tr.status || 'pending') !== 'pending') return false;
                if (serverNow() < Number(tr.expiresAt)) return false;
                pushLog(next, `⏱️ Trade offer between ${tr.fromName} and ${tr.toName} timed out — automatically passed.`);
                next.lastTradeResult = {
                    id: `tr_${serverNow()}_${Math.random().toString(36).slice(2, 6)}`,
                    status: 'expired',
                    label: 'Auto-Passed ⏱️',
                    summary: `Trade between ${tr.fromName} and ${tr.toName} timed out.`,
                    ts: serverNow()
                };
                next.activeTrade = null;
                return true;
            });
        }
    }, 500);
}

function handleIncomingEffects(val) {
    const lm = val.lastMove;
    if (lm?.moveId && lm.moveId !== ui.lastAnimatedMoveId) {
        ui.lastAnimatedMoveId = lm.moveId;
        if (val.lastCardEvent?.id) ui.dismissedCardEventId = val.lastCardEvent.id;
        if (val.lastDiceEvent?.id) ui.lastDiceEventId = val.lastDiceEvent.id;
        ui.match = val;
        runMoveAnimationSequence(lm);
        return true;
    }
    if (!ui.isAnimatingMove) {
        const players = val.players || {};
        Object.values(players).forEach((p) => {
            if (!p?.uid) return;
            const targetPos = Number(p.position) || 0;
            if (ui.tokenVisualPos[p.uid] === undefined || ui.tokenVisualPos[p.uid] !== targetPos) {
                ui.tokenVisualPos[p.uid] = targetPos;
            }
        });
    }
    return false;
}

function triggerDiceAnimation(d1, d2) {
    if (ui.diceTimer) clearInterval(ui.diceTimer);
    ui.diceRolling = true;
    let ticks = 0;
    ui.diceTimer = setInterval(() => {
        ticks++;
        if (ticks < 7) {
            ui.diceFaces = [1 + Math.floor(Math.random() * 6), 1 + Math.floor(Math.random() * 6)];
            updateDiceDomOnly();
        } else {
            clearInterval(ui.diceTimer);
            ui.diceTimer = null;
            ui.diceRolling = false;
            ui.diceFaces = [d1, d2];
            updateDiceDomOnly();
        }
    }, 65);
}

function updateDiceDomOnly() {
    const els = document.querySelectorAll('#orion-monopoly-modal .mp-die');
    if (els.length >= 2) {
        els[0].innerHTML = renderDieFaceHtml(ui.diceFaces[0]);
        els[1].innerHTML = renderDieFaceHtml(ui.diceFaces[1]);
        els.forEach((el) => el.classList.toggle('is-rolling', ui.diceRolling));
    }
}

function animateTokenMove(uid, fromPos, toPos, isInstantJump = false) {
    if (ui.tokenAnimTimers[uid]) {
        clearTimeout(ui.tokenAnimTimers[uid]);
        delete ui.tokenAnimTimers[uid];
    }
    if (isInstantJump) {
        ui.tokenVisualPos[uid] = toPos;
        renderBoardTokensOnly();
        return;
    }
    const forwardDist = (toPos - fromPos + 40) % 40;
    const backwardDist = (fromPos - toPos + 40) % 40;
    const isBackward = backwardDist > 0 && backwardDist <= 4 && forwardDist > 10;
    const steps = isBackward ? backwardDist : forwardDist;
    if (steps === 0 || steps > 24) {
        ui.tokenVisualPos[uid] = toPos;
        renderBoardTokensOnly();
        return;
    }
    let step = 0;
    const tick = () => {
        step++;
        const next = isBackward ? (fromPos - step + 40) % 40 : (fromPos + step) % 40;
        ui.tokenVisualPos[uid] = next;
        renderBoardTokensOnly();
        if (step < steps) {
            ui.tokenAnimTimers[uid] = setTimeout(tick, 95);
        } else {
            delete ui.tokenAnimTimers[uid];
        }
    };
    tick();
}

function renderBoardTokensOnly(hopUid = null, triggerHop = false) {
    const board = document.querySelector('#orion-monopoly-modal .mp-board');
    if (!board || !ui.match) return;
    const seats = getOrderedSeats(ui.match);
    const turnUid = getCurrentTurnUid(ui.match);
    const activeData = [];

    seats.forEach((uid) => {
        const p = ui.match.players?.[uid];
        if (!p || p.bankrupt) return;
        const pos = ui.tokenVisualPos[uid] !== undefined ? ui.tokenVisualPos[uid] : (Number(p.position) || 0);
        const pColor = getPlayerColor(ui.match, uid);
        activeData.push({
            uid,
            tokenId: p.tokenId || 'car',
            color: pColor,
            tileIdx: pos,
            isActive: uid === turnUid,
            inJail: Boolean(p.inJail)
        });
    });

    const m3d = window.Orion?.monopoly3D;
    const use2D = Boolean(ui.perf?.use2DTokens);
    let using3D = false;
    if (use2D) {
        try { m3d?.disposeBoard?.(); } catch (_) {}
    } else if (m3d && m3d.isSupported()) {
        using3D = Boolean(m3d.syncBoard(board, activeData, {
            hopUid,
            triggerHop,
            lowPower: Boolean(ui.perf?.lowPower3D),
            instant: Boolean(ui.perf?.fastAnimations)
        }));
    }
    board.classList.toggle('has-3d-tokens', using3D);
    board.classList.toggle('is-2d-lite', !using3D);

    board.querySelectorAll('.mp-tile-tokens').forEach((c) => { c.innerHTML = ''; });
    if (!using3D) {
        seats.forEach((uid) => {
            const p = ui.match.players?.[uid];
            if (!p || p.bankrupt) return;
            const pos = ui.tokenVisualPos[uid] !== undefined ? ui.tokenVisualPos[uid] : (Number(p.position) || 0);
            const slot = board.querySelector(`.mp-tile[data-space="${pos}"] .mp-tile-tokens`);
            if (slot) {
                const tm = getTokenMeta(p.tokenId);
                const pColor = getPlayerColor(ui.match, uid);
                const span = document.createElement('span');
                const isHop = triggerHop && hopUid === uid;
                span.className = `mp-token-dot${p.inJail ? ' is-jailed' : ''}${uid === turnUid ? ' is-active-turn' : ''}${isHop ? ' is-hopping' : ''}`;
                span.style.borderColor = pColor;
                span.style.boxShadow = `0 0 8px ${pColor}88`;
                span.title = `${p.name}${p.inJail ? ' (In Jail)' : ''}`;
                span.textContent = tm.emoji;
                slot.appendChild(span);
            }
        });
    }
}

function handleMatchFinishedEffects(val) {
    const myUid = getMyUid();
    const gId = ui.gameId;
    if (!gId || !val.finishedAt) return;
    if (val.inviteMsgId && ui.postedFinishMsgGameId !== gId) {
        ui.postedFinishMsgGameId = gId;
        syncInviteEmbedStatus(ui.chatId, val.inviteMsgId, 'finished');
    }
    const statKey = `${gId}:${val.finishedAt}`;
    if (myUid && val.players?.[myUid] && !ui.recordedStatsKeys.has(statKey)) {
        ui.recordedStatsKeys.add(statKey);
        const isWinner = val.winnerUid === myUid;
        const myStats = val.stats?.[myUid] || {};
        window.Orion?.stats?.trackGame?.({
            gameId: 'monopoly',
            played: 1,
            won: isWinner ? 1 : 0,
            roundKey: statKey,
            extra: {
                monopolyPropertiesBought: Number(myStats.propertiesBought) || 0,
                monopolyRentCollected: Math.round(Number(myStats.rentCollected) || 0)
            }
        });
    }
    if (myUid && val.players?.[myUid] && !ui.recordedLbGameIds.has(gId)) {
        ui.recordedLbGameIds.add(gId);
        if (typeof window.recordOrionGameLeaderboardResult === 'function') {
            window.recordOrionGameLeaderboardResult(gId, ui.chatId, 'monopoly', val);
        }
    }
}

// =========================================================================
// ACTIONS
// =========================================================================

async function selectLobbyToken(tokenId) {
    const myUid = getMyUid();
    if (!myUid) return;
    await runAtomicUpdate((next, abort) => {
        if (next.status !== 'lobby') return false;
        const taken = Object.values(next.players || {}).some((p) => p?.uid !== myUid && p?.tokenId === tokenId);
        if (taken) { abort('That token is already taken.'); return false; }
        if (next.players?.[myUid]) next.players[myUid].tokenId = tokenId;
        return true;
    });
}

async function updateLobbyOption(key, value) {
    const myUid = getMyUid();
    await runAtomicUpdate((next) => {
        if (next.status !== 'lobby' || next.hostUid !== myUid) return false;
        if (key === 'startingCash') {
            const cash = Number(value) === 2000 ? 2000 : 1500;
            next.startingCash = cash;
            Object.values(next.players || {}).forEach((p) => { if (p) p.cash = cash; });
        } else if (key === 'freeParkingJackpotEnabled') {
            next.freeParkingJackpotEnabled = Boolean(value);
        }
        return true;
    });
}

async function startMatch() {
    const myUid = getMyUid();
    const res = await runAtomicUpdate((next, abort) => {
        if (next.status !== 'lobby' || next.hostUid !== myUid) return false;
        const seats = getOrderedSeats(next);
        if (seats.length < MONOPOLY_MIN_PLAYERS) {
            abort(`Need at least ${MONOPOLY_MIN_PLAYERS} players to start.`);
            return false;
        }
        const startCash = Number(next.startingCash) === 2000 ? 2000 : 1500;
        next.status = 'playing';
        next.phase = 'pre_roll';
        next.startedAt = Date.now();
        next.turnIndex = 0;
        next.turnCount = 1;
        next.doublesCount = 0;
        next.canRollAgain = false;
        next.freeParkingPot = 0;
        next.properties = {};
        next.activeTrade = null;
        next.pendingBuySpace = null;
        next.playerOrder = shuffleArray(seats);
        next.chanceDeck = shuffleArray(CHANCE_DECK.map((c) => c.id));
        next.chestDeck = shuffleArray(CHEST_DECK.map((c) => c.id));
        next.stats = {};
        next.playerOrder.forEach((uid, idx) => {
            const p = next.players[uid];
            if (!p) return;
            p.color = PLAYER_COLORS[idx % PLAYER_COLORS.length];
            p.cash = startCash;
            p.position = 0;
            p.inJail = false;
            p.jailTurns = 0;
            p.jailFreeCards = 0;
            p.bankrupt = false;
            p.debt = null;
            next.stats[uid] = { propertiesBought: 0, rentCollected: 0, tradesDone: 0 };
        });
        const firstUid = next.playerOrder[0];
        pushLog(next, `🎲 Monopoly started! ${next.players[firstUid]?.name || 'Player 1'} rolls first.`);
        return true;
    });
    if (res?.committed && ui.match?.inviteMsgId) {
        syncInviteEmbedStatus(ui.chatId, ui.match.inviteMsgId, 'playing');
    }
}

async function handleLeaveOrClose() {
    const m = ui.match;
    const chatId = ui.chatId;
    const gameId = ui.gameId;
    const myUid = getMyUid();
    if (!m || !chatId || !gameId) { detachListener(); return; }

    if (m.status === 'finished' || m.status === 'closed') {
        detachListener();
        return;
    }

    if (m.status === 'lobby') {
        const isHost = m.hostUid === myUid;
        if (isHost) {
            await update(getGameRef(chatId, gameId), { status: 'closed', phase: 'closed', closedAt: Date.now() }).catch(() => {});
            await syncInviteEmbedStatus(chatId, m.inviteMsgId, 'closed');
            detachListener();
            return;
        }
        const tx = await runAtomicUpdate((next) => {
            if (next.status !== 'lobby') return false;
            delete next.players?.[myUid];
            next.playerOrder = getOrderedSeats(next).filter((u) => u !== myUid);
            if (next.playerOrder.length === 0) {
                next.status = 'closed';
                next.phase = 'closed';
                next.closedAt = Date.now();
            } else if (next.hostUid === myUid) {
                next.hostUid = next.playerOrder[0];
                next.hostName = next.players[next.hostUid]?.name || 'Host';
            }
            return true;
        });
        const after = tx?.snapshot?.val();
        if (after?.status === 'closed' || (after && getOrderedSeats(after).length === 0)) {
            await syncInviteEmbedStatus(chatId, m.inviteMsgId, 'closed');
        }
        detachListener();
        return;
    }

    // Active game: allow minimize or confirm forfeit/bankruptcy
    const ok = window.confirm('Leave this active Monopoly match? Leaving will declare you bankrupt.');
    if (!ok) return;
    await declareBankruptcyAction(true);
    detachListener();
}

async function rollDiceAction() {
    if (ui.isAnimatingMove) return;
    window.Orion?.native?.haptics?.impact?.('MEDIUM');
    const myUid = getMyUid();
    await runAtomicUpdate((next, abort) => {
        if (next.status !== 'playing') return false;
        if (getCurrentTurnUid(next) !== myUid) { abort('Not your turn.'); return false; }
        const p = next.players[myUid];
        if (!p || p.bankrupt) return false;
        if (p.cash < 0) { abort('Clear your negative balance first!'); return false; }
        const canRoll = next.phase === 'pre_roll' || (next.phase === 'post_roll' && next.canRollAgain && !p.inJail);
        if (!canRoll) return false;

        const d1 = 1 + Math.floor(Math.random() * 6);
        const d2 = 1 + Math.floor(Math.random() * 6);
        const total = d1 + d2;
        const isDouble = d1 === d2;

        initLastMove(next, myUid, d1, d2, Number(p.position) || 0);
        next.lastDiceEvent = {
            id: `d_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            uid: myUid,
            d1, d2, total, isDouble,
            ts: Date.now()
        };

        if (p.inJail) {
            if (isDouble) {
                p.inJail = false;
                p.jailTurns = 0;
                next.canRollAgain = false;
                next.doublesCount = 0;
                pushLog(next, `🎲 ${p.name} rolled doubles (${d1}+${d2}) and escaped Jail!`);
                const target = (p.position + total) % 40;
                const passed = movePlayerTo(next, myUid, target, true);
                resolveLanding(next, myUid, total, { alreadyPaidGo: passed });
            } else {
                p.jailTurns = (Number(p.jailTurns) || 0) + 1;
                if (p.jailTurns >= 3) {
                    p.inJail = false;
                    p.jailTurns = 0;
                    pushLog(next, `🎲 ${p.name} rolled ${d1}+${d2} (3rd failed try) — pays ${fmtMoney(JAIL_FINE)} fine and leaves Jail!`);
                    chargePlayer(next, myUid, 'bank', JAIL_FINE, 'Jail bail (3rd attempt)', false);
                    next.canRollAgain = false;
                    const target = (p.position + total) % 40;
                    const passed = movePlayerTo(next, myUid, target, true);
                    if (p.cash >= 0) {
                        resolveLanding(next, myUid, total, { alreadyPaidGo: passed });
                    } else {
                        next.phase = 'post_roll';
                    }
                } else {
                    next.canRollAgain = false;
                    next.phase = 'post_roll';
                    pushLog(next, `🎲 ${p.name} rolled ${d1}+${d2} — still in Jail (${p.jailTurns}/3 attempts).`);
                }
            }
            return true;
        }

        if (isDouble) {
            next.doublesCount = (Number(next.doublesCount) || 0) + 1;
            if (next.doublesCount >= 3) {
                pushLog(next, `🎲 ${p.name} rolled 3rd consecutive double (${d1}+${d2})!`);
                sendPlayerToJail(next, myUid, '3 consecutive doubles');
                return true;
            }
            next.canRollAgain = true;
            pushLog(next, `🎲 ${p.name} rolled DOUBLES ${d1}+${d2} = ${total}!`);
        } else {
            next.doublesCount = 0;
            next.canRollAgain = false;
            pushLog(next, `🎲 ${p.name} rolled ${d1}+${d2} = ${total}.`);
        }

        const target = (Number(p.position) + total) % 40;
        const passed = movePlayerTo(next, myUid, target, target < Number(p.position));
        resolveLanding(next, myUid, total, { alreadyPaidGo: passed });
        return true;
    });
}

async function payJailFineAction() {
    const myUid = getMyUid();
    await runAtomicUpdate((next, abort) => {
        if (next.status !== 'playing' || getCurrentTurnUid(next) !== myUid) return false;
        const p = next.players[myUid];
        if (!p?.inJail || next.phase !== 'pre_roll') return false;
        if (p.cash < JAIL_FINE) { abort(`Need ${fmtMoney(JAIL_FINE)} to pay bail.`); return false; }
        chargePlayer(next, myUid, 'bank', JAIL_FINE, 'Jail bail', false);
        p.inJail = false;
        p.jailTurns = 0;
        pushLog(next, `💵 ${p.name} paid ${fmtMoney(JAIL_FINE)} to leave Jail.`);
        return true;
    });
}

async function useJailCardAction() {
    const myUid = getMyUid();
    await runAtomicUpdate((next, abort) => {
        if (next.status !== 'playing' || getCurrentTurnUid(next) !== myUid) return false;
        const p = next.players[myUid];
        if (!p?.inJail || next.phase !== 'pre_roll') return false;
        if ((Number(p.jailFreeCards) || 0) <= 0) { abort('No Get Out of Jail Free card.'); return false; }
        p.jailFreeCards -= 1;
        p.inJail = false;
        p.jailTurns = 0;
        pushLog(next, `🃏 ${p.name} used a Get Out of Jail Free card!`);
        return true;
    });
}

async function buyPropertyAction(spaceIdx) {
    if (ui.buyInFlight) return;
    ui.buyInFlight = true;
    clearAllActionTimers();
    const modal = document.getElementById('orion-monopoly-modal');
    const actionBtns = modal ? Array.from(modal.querySelectorAll('[data-mp-act="buy"], [data-mp-act="skip-buy"]')) : [];
    actionBtns.forEach((b) => { b.disabled = true; });
    const myUid = getMyUid();
    const sp = BOARD[spaceIdx];
    try {
        const tx = await runAtomicUpdate((next, abort) => {
            if (next.status !== 'playing' || getCurrentTurnUid(next) !== myUid) {
                abort('It is no longer your turn.');
                return false;
            }
            if (next.phase !== 'awaiting_buy' || Number(next.pendingBuySpace) !== Number(spaceIdx)) {
                abort('This property is no longer available to buy.');
                return false;
            }
            const p = next.players?.[myUid];
            if (!p || !isOwnableSpace(sp) || getPropState(next, spaceIdx).owner) {
                abort('This property is already owned.');
                return false;
            }
            if (Number(p.cash) < Number(sp.price)) {
                abort(`Not enough cash for ${sp.name}.`);
                return false;
            }
            p.cash -= sp.price;
            setPropState(next, spaceIdx, { owner: myUid, houses: 0, mortgaged: false });
            const sb = ensureStatsBucket(next, myUid);
            sb.propertiesBought = (Number(sb.propertiesBought) || 0) + 1;
            next.pendingBuySpace = null;
            next.pendingBuyExpiresAt = null;
            next.phase = 'post_roll';
            pushLog(next, `🏡 ${p.name} bought ${sp.name} for ${fmtMoney(sp.price)}!`);
            return true;
        });
        if (tx?.committed) {
            ui.selectedSpaceIdx = null;
            ui.buyModalMinimized = false;
            if (sp) showNotification(`Bought ${sp.name} for ${fmtMoney(sp.price)}!`, 'success');
        } else {
            actionBtns.forEach((b) => { if (b.isConnected) b.disabled = false; });
        }
    } finally {
        ui.buyInFlight = false;
    }
}

async function skipBuyAction() {
    if (ui.buyInFlight) return;
    ui.buyInFlight = true;
    clearAllActionTimers();
    const modal = document.getElementById('orion-monopoly-modal');
    const actionBtns = modal ? Array.from(modal.querySelectorAll('[data-mp-act="buy"], [data-mp-act="skip-buy"]')) : [];
    actionBtns.forEach((b) => { b.disabled = true; });
    const myUid = getMyUid();
    try {
        await runAtomicUpdate((next) => {
            if (next.status !== 'playing' || getCurrentTurnUid(next) !== myUid) return false;
            if (next.phase !== 'awaiting_buy') return false;
            const sp = BOARD[next.pendingBuySpace];
            if (sp) pushLog(next, `⏭️ ${next.players[myUid]?.name || 'Player'} passed on ${sp.name}.`);
            next.pendingBuySpace = null;
            next.pendingBuyExpiresAt = null;
            next.phase = 'post_roll';
            return true;
        });
        ui.selectedSpaceIdx = null;
        ui.buyModalMinimized = false;
    } finally {
        ui.buyInFlight = false;
    }
}

async function buildHouseAction(spaceIdx) {
    if (ui.isAnimatingMove) return;
    const myUid = getMyUid();
    await runAtomicUpdate((next, abort) => {
        if (next.status !== 'playing' || getCurrentTurnUid(next) !== myUid) { abort('Manage properties on your turn.'); return false; }
        const chk = canBuildHouse(next, myUid, spaceIdx);
        if (!chk.ok) { abort(chk.reason || 'Cannot build here.'); return false; }
        const p = next.players[myUid];
        const ps = getPropState(next, spaceIdx);
        p.cash -= chk.cost;
        setPropState(next, spaceIdx, { ...ps, houses: ps.houses + 1 });
        pushLog(next, `${chk.isHotel ? '🏨' : '🏠'} ${p.name} built a ${chk.isHotel ? 'Hotel' : 'House'} on ${BOARD[spaceIdx].name} (${fmtMoney(chk.cost)}).`);
        return true;
    });
}

async function sellHouseAction(spaceIdx) {
    if (ui.isAnimatingMove) return;
    const myUid = getMyUid();
    await runAtomicUpdate((next, abort) => {
        if (next.status !== 'playing' || getCurrentTurnUid(next) !== myUid) { abort('Manage properties on your turn.'); return false; }
        const chk = canSellHouse(next, myUid, spaceIdx);
        if (!chk.ok) { abort(chk.reason || 'Cannot sell here.'); return false; }
        const ps = getPropState(next, spaceIdx);
        setPropState(next, spaceIdx, { ...ps, houses: ps.houses - 1 });
        creditPlayer(next, myUid, chk.refund);
        pushLog(next, `💵 ${next.players[myUid].name} sold a ${chk.isHotel ? 'Hotel' : 'House'} on ${BOARD[spaceIdx].name} (+${fmtMoney(chk.refund)}).`);
        return true;
    });
}

async function mortgageAction(spaceIdx) {
    if (ui.isAnimatingMove) return;
    const myUid = getMyUid();
    await runAtomicUpdate((next, abort) => {
        if (next.status !== 'playing' || getCurrentTurnUid(next) !== myUid) { abort('Manage properties on your turn.'); return false; }
        const chk = canMortgage(next, myUid, spaceIdx);
        if (!chk.ok) { abort(chk.reason || 'Cannot mortgage.'); return false; }
        const ps = getPropState(next, spaceIdx);
        setPropState(next, spaceIdx, { ...ps, mortgaged: true });
        creditPlayer(next, myUid, chk.value);
        pushLog(next, `🏦 ${next.players[myUid].name} mortgaged ${BOARD[spaceIdx].name} (+${fmtMoney(chk.value)}).`);
        return true;
    });
}

async function unmortgageAction(spaceIdx) {
    if (ui.isAnimatingMove) return;
    const myUid = getMyUid();
    await runAtomicUpdate((next, abort) => {
        if (next.status !== 'playing' || getCurrentTurnUid(next) !== myUid) { abort('Manage properties on your turn.'); return false; }
        const chk = canUnmortgage(next, myUid, spaceIdx);
        if (!chk.ok) { abort(chk.reason || 'Cannot unmortgage.'); return false; }
        const p = next.players[myUid];
        const ps = getPropState(next, spaceIdx);
        p.cash -= chk.cost;
        setPropState(next, spaceIdx, { ...ps, mortgaged: false });
        pushLog(next, `✨ ${p.name} unmortgaged ${BOARD[spaceIdx].name} (${fmtMoney(chk.cost)}).`);
        return true;
    });
}

async function endTurn() {
    clearAllActionTimers();
    if (ui.isAnimatingMove) return;
    const myUid = getMyUid();
    const cur = ui.match;
    if (!cur || cur.status !== 'playing') return;
    if (getCurrentTurnUid(cur) !== myUid) return;
    // HARD LOCK: never allow ending turn while balance is negative
    const me = cur.players?.[myUid];
    if (me && Number(me.cash) < 0) {
        showNotification(`Balance is ${fmtMoney(me.cash)}! Raise cash or Declare Bankruptcy before ending your turn.`, 'error');
        return;
    }
    if (cur.phase === 'awaiting_buy') {
        if (ui.buyModalMinimized) {
            // Auto-pass hidden Buy deal when End Turn is clicked so turns never deadlock
            await runAtomicUpdate((next, abort) => {
                if (next.status !== 'playing' || getCurrentTurnUid(next) !== myUid) return false;
                const p = next.players[myUid];
                if (!p || p.cash < 0) {
                    abort(`Balance is ${fmtMoney(p?.cash || 0)}! Clear debt or declare bankruptcy.`);
                    return false;
                }
                if (next.phase === 'awaiting_buy') {
                    const sp = BOARD[next.pendingBuySpace];
                    if (sp) pushLog(next, `⏭️ ${p.name} passed on ${sp.name} (ended turn).`);
                    next.pendingBuySpace = null;
                    next.pendingBuyExpiresAt = null;
                    next.phase = 'post_roll';
                }
                advanceToNextPlayer(next);
                return true;
            });
            ui.buyModalMinimized = false;
            ui.selectedSpaceIdx = null;
            return;
        }
        showNotification('Buy or skip the property first.', 'info');
        return;
    }
    if (cur.phase === 'pre_roll') {
        showNotification('Roll the dice first!', 'info');
        return;
    }
    await runAtomicUpdate((next, abort) => {
        if (next.status !== 'playing' || getCurrentTurnUid(next) !== myUid) return false;
        const p = next.players[myUid];
        if (!p || p.cash < 0) {
            abort(`Balance is ${fmtMoney(p?.cash || 0)}! Clear debt or declare bankruptcy.`);
            return false;
        }
        if (next.phase !== 'post_roll') return false;
        advanceToNextPlayer(next);
        return true;
    });
}

async function declareBankruptcyAction(silentConfirm = false) {
    const myUid = getMyUid();
    if (!silentConfirm) ui.confirmBankruptOpen = false;
    const tx = await runAtomicUpdate((next) => {
        if (next.status !== 'playing') return false;
        const p = next.players?.[myUid];
        if (!p || p.bankrupt) return false;

        const wasMyTurn = getCurrentTurnUid(next) === myUid;
        const credUid = p.debt?.creditorUid && p.debt.creditorUid !== 'bank' && !next.players?.[p.debt.creditorUid]?.bankrupt
            ? p.debt.creditorUid
            : null;
        const credName = credUid ? (next.players[credUid]?.name || 'creditor') : 'Bank';

        getOwnedSpaces(next, myUid).forEach((idx) => {
            const ps = getPropState(next, idx);
            if (credUid) {
                setPropState(next, idx, { owner: credUid, houses: 0, mortgaged: ps.mortgaged });
            } else {
                setPropState(next, idx, null);
            }
        });
        const cards = Number(p.jailFreeCards) || 0;
        if (cards > 0 && credUid && next.players[credUid]) {
            next.players[credUid].jailFreeCards = (Number(next.players[credUid].jailFreeCards) || 0) + cards;
        }
        p.jailFreeCards = 0;
        p.bankrupt = true;
        p.bankruptAt = Date.now();
        p.cash = 0;
        p.debt = null;
        p.inJail = false;

        if (next.activeTrade && (next.activeTrade.fromUid === myUid || next.activeTrade.toUid === myUid)) {
            next.activeTrade = null;
        }

        pushLog(next, `🏳️ ${p.name} declared BANKRUPTCY! Assets transferred to ${credName}.`);

        const ended = checkWinCondition(next);
        if (!ended && wasMyTurn) {
            advanceToNextPlayer(next);
        }
        return true;
    });

    const after = tx?.snapshot?.val();
    if (after && after.status === 'finished') {
        postChatNotice(ui.chatId, `🏆 ${after.winnerName} won the Monopoly match (${fmtMoney(after.winnerNetWorth)} net worth)!`);
    } else if (tx?.committed && ui.match?.players?.[myUid]) {
        postChatNotice(ui.chatId, `🏳️ ${ui.match.players[myUid].name} went bankrupt in Monopoly!`);
    }
}

// =========================================================================
// TRADING ACTIONS
// =========================================================================

function openTradeBuilder(counterTrade = null) {
    if (ui.isAnimatingMove) return;
    const m = ui.match;
    const myUid = getMyUid();
    if (!m || m.status !== 'playing') return;
    if (!counterTrade && getCurrentTurnUid(m) !== myUid) {
        showNotification('You can start a trade on your turn.', 'info');
        return;
    }
    const others = getActiveSeats(m).filter((u) => u !== myUid);
    if (!others.length) return;

    ui.tradeOpen = true;
    ui.tradeMinimized = false;
    ui.tradeCounterBase = counterTrade || null;
    if (counterTrade) {
        // Flip the incoming trade for countering
        ui.tradeTargetUid = counterTrade.fromUid;
        ui.tradeOfferProps = new Set(normalizeList(counterTrade.requestProps));
        ui.tradeReqProps = new Set(normalizeList(counterTrade.offerProps));
        ui.tradeOfferCash = Math.min(Math.max(0, Number(m.players[myUid]?.cash) || 0), Number(counterTrade.requestCash) || 0);
        ui.tradeReqCash = Math.min(Math.max(0, Number(m.players[counterTrade.fromUid]?.cash) || 0), Number(counterTrade.offerCash) || 0);
        ui.tradeOfferJail = Math.min(Number(m.players[myUid]?.jailFreeCards) || 0, Number(counterTrade.requestJailCards) || 0);
        ui.tradeReqJail = Math.min(Number(m.players[counterTrade.fromUid]?.jailFreeCards) || 0, Number(counterTrade.offerJailCards) || 0);
    } else {
        ui.tradeTargetUid = others[0];
        ui.tradeOfferProps = new Set();
        ui.tradeReqProps = new Set();
        ui.tradeOfferCash = 0;
        ui.tradeReqCash = 0;
        ui.tradeOfferJail = 0;
        ui.tradeReqJail = 0;
    }
    render();
}

async function sendTradeOffer() {
    const myUid = getMyUid();
    const toUid = ui.tradeTargetUid;
    if (!toUid || toUid === myUid) return;

    const offerProps = Array.from(ui.tradeOfferProps);
    const reqProps = Array.from(ui.tradeReqProps);
    const offerCash = Math.max(0, Math.round(Number(ui.tradeOfferCash) || 0));
    const reqCash = Math.max(0, Math.round(Number(ui.tradeReqCash) || 0));
    const offerJail = Math.max(0, Math.round(Number(ui.tradeOfferJail) || 0));
    const reqJail = Math.max(0, Math.round(Number(ui.tradeReqJail) || 0));

    if (!offerProps.length && !reqProps.length && !offerCash && !reqCash && !offerJail && !reqJail) {
        showNotification('Add at least one property, cash, or card to the trade.', 'info');
        return;
    }

    const res = await runAtomicUpdate((next, abort) => {
        if (next.status !== 'playing') return false;
        const fromP = next.players?.[myUid];
        const toP = next.players?.[toUid];
        if (!fromP || fromP.bankrupt || !toP || toP.bankrupt) { abort('Player unavailable.'); return false; }
        const isCounter = Boolean(ui.tradeCounterBase && next.activeTrade?.id === ui.tradeCounterBase.id && next.activeTrade?.toUid === myUid);
        if (!isCounter && getCurrentTurnUid(next) !== myUid) { abort('Trades can only be initiated on your turn.'); return false; }
        if (offerCash > Math.max(0, fromP.cash)) { abort('Insufficient cash for offer.'); return false; }
        if (reqCash > Math.max(0, toP.cash)) { abort(`${toP.name} does not have that much cash.`); return false; }
        if (offerJail > (Number(fromP.jailFreeCards) || 0) || reqJail > (Number(toP.jailFreeCards) || 0)) {
            abort('Invalid Jail Free card count.');
            return false;
        }
        if (!offerProps.every((i) => isPropertyTradeable(next, myUid, i))) {
            abort('One of your offered properties cannot be traded (check houses).');
            return false;
        }
        if (!reqProps.every((i) => isPropertyTradeable(next, toUid, i))) {
            abort('One of the requested properties cannot be traded (check houses).');
            return false;
        }
        next.activeTrade = {
            id: `t_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            status: 'pending',
            fromUid: myUid,
            fromName: fromP.name,
            toUid,
            toName: toP.name,
            offerProps,
            requestProps: reqProps,
            offerCash,
            requestCash: reqCash,
            offerJailCards: offerJail,
            requestJailCards: reqJail,
            ts: serverNow(),
            expiresAt: serverNow() + TRADE_TIMEOUT_MS
        };
        if (isCounter) {
            next.lastTradeResult = {
                id: `tr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                status: 'countered',
                label: 'Countered 🔄',
                summary: `${fromP.name} countered ${toP.name}'s offer.`,
                ts: Date.now()
            };
        }
        pushLog(next, `🤝 ${fromP.name} sent a trade offer to ${toP.name}.`);
        return true;
    });

    if (res?.committed) {
        ui.tradeOpen = false;
        ui.tradeMinimized = false;
        ui.tradeCounterBase = null;
        render();
    }
}

async function respondToTrade(decision) {
    clearAllActionTimers();
    const myUid = getMyUid();
    const t = ui.match?.activeTrade;
    if (!t) return;
    if (decision === 'counter') {
        openTradeBuilder(t);
        return;
    }
    if (decision === 'decline' || decision === 'cancel') {
        await runAtomicUpdate((next) => {
            if (!next.activeTrade || next.activeTrade.id !== t.id) return false;
            if (next.activeTrade.toUid !== myUid && next.activeTrade.fromUid !== myUid) return false;
            const actor = next.players?.[myUid]?.name || 'Player';
            const tr = next.activeTrade;
            pushLog(next, decision === 'cancel' ? `❌ ${actor} cancelled the trade offer.` : `❌ ${actor} declined the trade offer.`);
            next.lastTradeResult = {
                id: `tr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                status: decision === 'cancel' ? 'cancelled' : 'declined',
                label: decision === 'cancel' ? 'Cancelled ❌' : 'Declined ❌',
                summary: `${actor} ${decision === 'cancel' ? 'cancelled' : 'declined'} the trade (${tr.fromName} ↔ ${tr.toName}).`,
                ts: Date.now()
            };
            next.activeTrade = null;
            return true;
        });
        ui.incomingTradeMinimized = false;
        return;
    }
    if (decision === 'accept') {
        await runAtomicUpdate((next, abort) => {
            const tr = next.activeTrade;
            if (!tr || tr.id !== t.id || tr.toUid !== myUid) return false;
            const fromP = next.players?.[tr.fromUid];
            const toP = next.players?.[tr.toUid];
            if (!fromP || fromP.bankrupt || !toP || toP.bankrupt) {
                next.activeTrade = null;
                abort('Trade player is no longer active.');
                return false;
            }
            const oProps = normalizeList(tr.offerProps).map(Number);
            const rProps = normalizeList(tr.requestProps).map(Number);
            const oCash = Math.max(0, Math.round(Number(tr.offerCash) || 0));
            const rCash = Math.max(0, Math.round(Number(tr.requestCash) || 0));
            const oJail = Math.max(0, Math.round(Number(tr.offerJailCards) || 0));
            const rJail = Math.max(0, Math.round(Number(tr.requestJailCards) || 0));

            if (oCash > Math.max(0, fromP.cash) || rCash > Math.max(0, toP.cash)) {
                next.activeTrade = null;
                abort('Cash changed — trade could not be completed.');
                return false;
            }
            if (!oProps.every((i) => isPropertyTradeable(next, tr.fromUid, i)) || !rProps.every((i) => isPropertyTradeable(next, tr.toUid, i))) {
                next.activeTrade = null;
                abort('Property state changed — trade cancelled.');
                return false;
            }
            if (oJail > (Number(fromP.jailFreeCards) || 0) || rJail > (Number(toP.jailFreeCards) || 0)) {
                next.activeTrade = null;
                abort('Card count changed — trade cancelled.');
                return false;
            }

            // Deduct positive cash first, then credit via creditPlayer so any debt auto-pays down cleanly!
            if (oCash > 0) fromP.cash -= oCash;
            if (rCash > 0) toP.cash -= rCash;
            if (rCash > 0) creditPlayer(next, tr.fromUid, rCash);
            if (oCash > 0) creditPlayer(next, tr.toUid, oCash);

            oProps.forEach((idx) => {
                const ps = getPropState(next, idx);
                setPropState(next, idx, { owner: tr.toUid, houses: 0, mortgaged: ps.mortgaged });
            });
            rProps.forEach((idx) => {
                const ps = getPropState(next, idx);
                setPropState(next, idx, { owner: tr.fromUid, houses: 0, mortgaged: ps.mortgaged });
            });
            if (oJail > 0) {
                fromP.jailFreeCards -= oJail;
                toP.jailFreeCards = (Number(toP.jailFreeCards) || 0) + oJail;
            }
            if (rJail > 0) {
                toP.jailFreeCards -= rJail;
                fromP.jailFreeCards = (Number(fromP.jailFreeCards) || 0) + rJail;
            }

            const oSummary = [
                ...oProps.map((i) => BOARD[i]?.short || ''),
                oCash > 0 ? fmtMoney(oCash) : '',
                oJail > 0 ? `${oJail} Jail Card` : ''
            ].filter(Boolean).join(', ') || 'nothing';
            const rSummary = [
                ...rProps.map((i) => BOARD[i]?.short || ''),
                rCash > 0 ? fmtMoney(rCash) : '',
                rJail > 0 ? `${rJail} Jail Card` : ''
            ].filter(Boolean).join(', ') || 'nothing';

            ensureStatsBucket(next, tr.fromUid).tradesDone += 1;
            ensureStatsBucket(next, tr.toUid).tradesDone += 1;
            window.Orion?.native?.haptics?.notification?.('SUCCESS');
            next.lastTradeResult = {
                id: `tr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                status: 'accepted',
                label: 'Accepted ✅',
                summary: `${fromP.name} ↔ ${toP.name}: [${oSummary}] for [${rSummary}]`,
                ts: Date.now()
            };
            next.activeTrade = null;
            pushLog(next, `✅ Trade accepted! ${fromP.name} gave [${oSummary}] for ${toP.name}'s [${rSummary}].`);
            return true;
        });
        ui.incomingTradeMinimized = false;
    }
}

// =========================================================================
// DOM & RENDERING
// =========================================================================

function getGridPosForSpace(idx) {
    if (idx >= 0 && idx <= 10) return { row: 11, col: 11 - idx };
    if (idx >= 11 && idx <= 19) return { row: 11 - (idx - 10), col: 1 };
    if (idx >= 20 && idx <= 30) return { row: 1, col: idx - 19 };
    return { row: idx - 29, col: 11 };
}

function getEdgeClass(idx) {
    if (idx === 0 || idx === 10 || idx === 20 || idx === 30) return 'is-corner';
    if (idx > 0 && idx < 10) return 'edge-bottom';
    if (idx > 10 && idx < 20) return 'edge-left';
    if (idx > 20 && idx < 30) return 'edge-top';
    return 'edge-right';
}

function renderDieFaceHtml(val) {
    const map = {
        1: [[50, 50]],
        2: [[28, 28], [72, 72]],
        3: [[28, 28], [50, 50], [72, 72]],
        4: [[28, 28], [72, 28], [28, 72], [72, 72]],
        5: [[28, 28], [72, 28], [50, 50], [28, 72], [72, 72]],
        6: [[28, 24], [72, 24], [28, 50], [72, 50], [28, 76], [72, 76]]
    };
    const pips = map[val] || map[1];
    return `<svg viewBox="0 0 100 100" aria-hidden="true">${pips.map(([cx, cy]) => `<circle cx="${cx}" cy="${cy}" r="10" fill="currentColor"/>`).join('')}</svg>`;
}

function sortSpacesByColorGroup(spaceIndices) {
    const groupIdx = (g) => {
        const i = GROUP_SORT_ORDER.indexOf(g);
        return i >= 0 ? i : 99;
    };
    return spaceIndices.slice().sort((a, b) => {
        const ga = groupIdx(BOARD[a]?.group);
        const gb = groupIdx(BOARD[b]?.group);
        return ga !== gb ? ga - gb : a - b;
    });
}

function getOwnerSortedSpaces(m, spaceIdx) {
    if (!m || spaceIdx === null || spaceIdx === undefined) return [];
    const ownerUid = getPropState(m, spaceIdx)?.owner;
    if (!ownerUid) return [];
    return sortSpacesByColorGroup(getOwnedSpaces(m, ownerUid));
}

function navigateDeedRelative(delta) {
    const m = ui.match;
    if (!m || ui.selectedSpaceIdx === null) return;
    const list = getOwnerSortedSpaces(m, ui.selectedSpaceIdx);
    if (list.length < 2) return;
    const curPos = list.indexOf(ui.selectedSpaceIdx);
    if (curPos < 0) return;
    const nextPos = (curPos + delta + list.length) % list.length;
    ui.selectedSpaceIdx = list[nextPos];
    render();
}

function getTradeCountdownMeta(expiresAt, totalMs) {
    const remMs = Math.max(0, (Number(expiresAt) || 0) - serverNow());
    const remSec = Math.ceil(remMs / 1000);
    const pct = Math.max(0, Math.min(100, (remMs / totalMs) * 100));
    const warnThreshold = totalMs <= 50000 ? 15 : 20;
    const dangerThreshold = totalMs <= 50000 ? 7 : 10;
    const urgency = remSec <= dangerThreshold ? 'is-danger' : (remSec <= warnThreshold ? 'is-warn' : '');
    return { remMs, remSec, pct, urgency };
}

function ensureModalDom() {
    let modal = document.getElementById('orion-monopoly-modal');
    if (modal) return modal;
    modal = document.createElement('div');
    modal.id = 'orion-monopoly-modal';
    modal.className = 'orion-monopoly-modal';
    modal.style.display = 'none';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-label', 'Monopoly Game');
    modal.innerHTML = `<div class="mp-shell" id="mp-shell-root"></div>`;
    document.body.appendChild(modal);

    if (!ui.eventsBound) {
        ui.eventsBound = true;
        modal.addEventListener('click', handleModalClick);
        modal.addEventListener('input', handleModalInput);
        modal.addEventListener('change', handleModalChange);
        modal.addEventListener('keydown', handleModalKeydown);
        modal.addEventListener('touchstart', handleModalTouchStart, { passive: true });
        modal.addEventListener('touchend', handleModalTouchEnd, { passive: true });
        document.addEventListener('keydown', handleGlobalKeydown);
    }
    return modal;
}

function handleModalKeydown(e) {
    if (e.target.id === 'mp-chat-input' && e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        const val = e.target.value;
        if (String(val || '').trim()) {
            e.target.value = '';
            sendGameChatMessage(val);
        }
    }
}

function handleGlobalKeydown(e) {
    if (!ui.match || ui.minimized || ui.match.status !== 'playing') return;
    const tag = (e.target?.tagName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
    if (ui.selectedSpaceIdx !== null && !ui.activeRevealMove && !ui.tradeOpen) {
        if (e.key === 'ArrowLeft') {
            e.preventDefault();
            navigateDeedRelative(-1);
        } else if (e.key === 'ArrowRight') {
            e.preventDefault();
            navigateDeedRelative(1);
        }
    }
}

function handleModalTouchStart(e) {
    const deed = e.target.closest?.('.mp-deed-card');
    if (!deed || !e.touches?.length) {
        ui.touchSwipeStartX = null;
        ui.touchSwipeStartY = null;
        return;
    }
    ui.touchSwipeStartX = e.touches[0].clientX;
    ui.touchSwipeStartY = e.touches[0].clientY;
}

function handleModalTouchEnd(e) {
    if (ui.touchSwipeStartX === null || !e.changedTouches?.length) return;
    const dx = e.changedTouches[0].clientX - ui.touchSwipeStartX;
    const dy = e.changedTouches[0].clientY - ui.touchSwipeStartY;
    ui.touchSwipeStartX = null;
    ui.touchSwipeStartY = null;
    if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.4 && ui.selectedSpaceIdx !== null) {
        navigateDeedRelative(dx < 0 ? 1 : -1);
    }
}

function handleModalInput(e) {
    const t = e.target;
    if (t.id === 'mp-trade-offer-cash') {
        const myMax = Math.max(0, Number(ui.match?.players?.[getMyUid()]?.cash) || 0);
        ui.tradeOfferCash = Math.max(0, Math.min(myMax, Math.round(Number(t.value) || 0)));
    } else if (t.id === 'mp-trade-req-cash') {
        const targetMax = Math.max(0, Number(ui.match?.players?.[ui.tradeTargetUid]?.cash) || 0);
        ui.tradeReqCash = Math.max(0, Math.min(targetMax, Math.round(Number(t.value) || 0)));
    } else if (t.id === 'mp-chat-input') {
        ui.chatDraft = t.value;
    }
}

function handleModalChange(e) {
    const t = e.target;
    if (t.id === 'mp-trade-partner') {
        ui.tradeTargetUid = t.value;
        ui.tradeReqProps.clear();
        ui.tradeReqCash = 0;
        ui.tradeReqJail = 0;
        render();
    } else if (t.dataset.mpOpt === 'startingCash') {
        updateLobbyOption('startingCash', Number(t.value));
    } else if (t.dataset.mpOpt === 'freeParking') {
        updateLobbyOption('freeParkingJackpotEnabled', t.checked);
    }
}

function handleModalClick(e) {
    if (ui.perfMenuOpen && !e.target.closest('.mp-perf-popover, [data-mp-act="toggle-perf-menu"]')) {
        ui.perfMenuOpen = false;
        const pop = document.querySelector('#orion-monopoly-modal .mp-perf-popover');
        if (pop) pop.remove();
    }
    const btn = e.target.closest('[data-mp-act]');
    if (!btn) {
        if (e.target.classList.contains('mp-overlay-backdrop')) {
            if (e.target.dataset.closeBackdrop === 'deed' && !(ui.match?.phase === 'awaiting_buy' && Number(ui.match.pendingBuySpace) === ui.selectedSpaceIdx && getCurrentTurnUid(ui.match) === getMyUid())) {
                ui.selectedSpaceIdx = null;
                render();
            } else if (e.target.dataset.closeBackdrop === 'trade') {
                ui.tradeMinimized = true;
                render();
            } else if (e.target.dataset.closeBackdrop === 'chat-backdrop') {
                ui.chatOpen = false;
                render();
            } else if (e.target.dataset.closeBackdrop === 'reveal' && ui.revealSettled) {
                const rm = ui.activeRevealMove;
                if (rm && rm.eventType === 'buy_prompt' && rm.actorUid === getMyUid()) {
                    ui.buyModalMinimized = true;
                    render();
                } else if (rm) {
                    clearRevealAutoTimer();
                    ui.revealDismissedMoveId = rm.moveId;
                    ui.activeRevealMove = null;
                    render();
                }
            } else if (e.target.dataset.closeBackdrop === 'card') {
                if (ui.match?.lastCardEvent?.id) ui.dismissedCardEventId = ui.match.lastCardEvent.id;
                render();
            }
        }
        return;
    }

    const act = btn.dataset.mpAct;
    const idx = btn.dataset.idx !== undefined ? Number(btn.dataset.idx) : null;

    switch (act) {
        case 'minimize':
            ui.perfMenuOpen = false;
            minimizeMonopoly();
            break;
        case 'leave':
            ui.perfMenuOpen = false;
            handleLeaveOrClose();
            break;
        case 'toggle-perf-menu':
            ui.perfMenuOpen = !ui.perfMenuOpen;
            render();
            break;
        case 'toggle-perf-2d':
            ui.perf.use2DTokens = !ui.perf.use2DTokens;
            saveMonopolyPerf(ui.perf);
            if (ui.perf.use2DTokens) {
                try { window.Orion?.monopoly3D?.disposeBoard?.(); } catch (_) {}
                try { window.Orion?.monopoly3D?.disposePreviewRenderer?.(); } catch (_) {}
            }
            render();
            break;
        case 'toggle-perf-fast':
            ui.perf.fastAnimations = !ui.perf.fastAnimations;
            saveMonopolyPerf(ui.perf);
            render();
            break;
        case 'toggle-perf-lowpower3d':
            ui.perf.lowPower3D = !ui.perf.lowPower3D;
            saveMonopolyPerf(ui.perf);
            try { window.Orion?.monopoly3D?.setLowPower?.(ui.perf.lowPower3D); } catch (_) {}
            render();
            break;
        case 'toggle-perf-shake':
            ui.perf.shakeToRoll = !ui.perf.shakeToRoll;
            saveMonopolyPerf(ui.perf);
            syncShakeListener(!ui.minimized && ui.match?.status === 'playing');
            render();
            break;
        case 'token': selectLobbyToken(btn.dataset.tokenId); break;
        case 'start': startMatch(); break;
        case 'opt-cash': updateLobbyOption('startingCash', Number(btn.dataset.val)); break;
        case 'opt-jackpot': updateLobbyOption('freeParkingJackpotEnabled', btn.dataset.val === '1'); break;
        case 'roll': clearAllActionTimers(); rollDiceAction(); break;
        case 'pay-bail': payJailFineAction(); break;
        case 'use-jail-card': useJailCardAction(); break;
        case 'end-turn': endTurn(); break;
        case 'buy':
            if (!ui.revealSettled && ui.activeRevealMove?.eventType === 'buy_prompt' && !ui.buyModalMinimized) return;
            clearRevealAutoTimer();
            if (ui.activeRevealMove?.moveId) ui.revealDismissedMoveId = ui.activeRevealMove.moveId;
            ui.activeRevealMove = null;
            ui.buyModalMinimized = false;
            buyPropertyAction(idx);
            break;
        case 'skip-buy':
            if (!ui.revealSettled && ui.activeRevealMove?.eventType === 'buy_prompt' && !ui.buyModalMinimized) return;
            clearRevealAutoTimer();
            if (ui.activeRevealMove?.moveId) ui.revealDismissedMoveId = ui.activeRevealMove.moveId;
            ui.activeRevealMove = null;
            ui.buyModalMinimized = false;
            skipBuyAction();
            break;
        case 'hide-buy':
            ui.buyModalMinimized = true;
            ui.selectedSpaceIdx = null;
            render();
            break;
        case 'resume-buy':
            ui.buyModalMinimized = false;
            ui.selectedSpaceIdx = null;
            render();
            break;
        case 'hide-trade':
            ui.tradeMinimized = true;
            render();
            break;
        case 'resume-trade':
            ui.tradeMinimized = false;
            render();
            break;
        case 'hide-incoming-trade':
            ui.incomingTradeMinimized = true;
            render();
            break;
        case 'resume-incoming-trade':
            ui.incomingTradeMinimized = false;
            render();
            break;
        case 'toggle-spectator-trade':
            ui.spectatorTradeCollapsed = !ui.spectatorTradeCollapsed;
            render();
            break;
        case 'deed-prev':
            navigateDeedRelative(-1);
            break;
        case 'deed-next':
            navigateDeedRelative(1);
            break;
        case 'toggle-chat':
            ui.chatOpen = !ui.chatOpen;
            if (ui.chatOpen) {
                ui.chatUnreadCount = 0;
                ui.chatLastSeenCount = ui.chatMessages.length;
            }
            render();
            break;
        case 'send-chat': {
            const inp = document.getElementById('mp-chat-input');
            const val = inp ? inp.value : ui.chatDraft;
            if (String(val || '').trim()) {
                if (inp) inp.value = '';
                sendGameChatMessage(val);
            }
            break;
        }
        case 'toggle-log-expand':
            ui.logExpanded = !ui.logExpanded;
            render();
            break;
        case 'skip-auto-card':
            if (typeof ui.cardContinueResolver === 'function') {
                ui.cardContinueResolver();
            }
            break;
        case 'toggle-player': {
            const pUid = btn.dataset.uid;
            if (pUid) {
                if (ui.expandedPlayerUids.has(pUid)) ui.expandedPlayerUids.delete(pUid);
                else ui.expandedPlayerUids.add(pUid);
                render();
            }
            break;
        }
        case 'trade-for-prop': {
            const targetOwnerUid = btn.dataset.ownerUid;
            ui.selectedSpaceIdx = null;
            openTradeBuilder();
            if (targetOwnerUid && targetOwnerUid !== getMyUid()) {
                ui.tradeTargetUid = targetOwnerUid;
                ui.tradeReqProps = new Set(idx !== null ? [idx] : []);
                render();
            }
            break;
        }
        case 'dismiss-reveal':
            clearRevealAutoTimer();
            if (ui.activeRevealMove?.moveId) ui.revealDismissedMoveId = ui.activeRevealMove.moveId;
            ui.activeRevealMove = null;
            render();
            break;
        case 'inspect':
            if (ui.isAnimatingMove) return;
            if (idx !== null && isOwnableSpace(BOARD[idx])) {
                ui.selectedSpaceIdx = idx;
                render();
            }
            break;
        case 'close-deed':
            if (ui.match?.phase === 'awaiting_buy' && Number(ui.match.pendingBuySpace) === ui.selectedSpaceIdx && getCurrentTurnUid(ui.match) === getMyUid()) {
                skipBuyAction();
            } else {
                ui.selectedSpaceIdx = null;
                render();
            }
            break;
        case 'build': buildHouseAction(idx); break;
        case 'sell': sellHouseAction(idx); break;
        case 'mortgage': mortgageAction(idx); break;
        case 'unmortgage': unmortgageAction(idx); break;
        case 'open-trade': openTradeBuilder(); break;
        case 'close-trade':
            ui.tradeOpen = false;
            ui.tradeMinimized = false;
            ui.tradeCounterBase = null;
            render();
            break;
        case 'toggle-offer-prop':
            if (ui.tradeOfferProps.has(idx)) ui.tradeOfferProps.delete(idx);
            else ui.tradeOfferProps.add(idx);
            render();
            break;
        case 'toggle-req-prop':
            if (ui.tradeReqProps.has(idx)) ui.tradeReqProps.delete(idx);
            else ui.tradeReqProps.add(idx);
            render();
            break;
        case 'toggle-offer-jail': {
            const max = Number(ui.match?.players?.[getMyUid()]?.jailFreeCards) || 0;
            ui.tradeOfferJail = ui.tradeOfferJail > 0 ? 0 : Math.min(1, max);
            render();
            break;
        }
        case 'toggle-req-jail': {
            const max = Number(ui.match?.players?.[ui.tradeTargetUid]?.jailFreeCards) || 0;
            ui.tradeReqJail = ui.tradeReqJail > 0 ? 0 : Math.min(1, max);
            render();
            break;
        }
        case 'send-trade': sendTradeOffer(); break;
        case 'share-link': {
            if (ui.gameId) {
                const deepUrl = `orion://game/monopoly/${encodeURIComponent(ui.gameId)}`;
                if (typeof window.shareOrionContent === 'function') {
                    window.shareOrionContent({ title: 'Join my Monopoly game on Orion', text: 'Join my Monopoly match on Orion!', url: deepUrl });
                } else {
                    navigator.clipboard?.writeText(deepUrl).catch(() => {});
                }
            }
            break;
        }
        case 'show-qr': {
            if (ui.gameId && typeof window.openOrionQrModal === 'function') {
                const deepUrl = `orion://game/monopoly/${encodeURIComponent(ui.gameId)}`;
                window.openOrionQrModal({
                    heading: 'Monopoly QR Code',
                    title: 'Join Monopoly Match',
                    subtitle: 'Scan with Orion to join this lobby',
                    value: deepUrl,
                    copyText: deepUrl,
                    copyLabel: 'Copy Link'
                });
            }
            break;
        }
        case 'trade-accept': respondToTrade('accept'); break;
        case 'trade-decline': respondToTrade('decline'); break;
        case 'trade-cancel': respondToTrade('cancel'); break;
        case 'trade-counter': respondToTrade('counter'); break;
        case 'ask-bankrupt': ui.confirmBankruptOpen = true; render(); break;
        case 'cancel-bankrupt': ui.confirmBankruptOpen = false; render(); break;
        case 'confirm-bankrupt': declareBankruptcyAction(false); break;
        case 'dismiss-card':
            clearRevealAutoTimer();
            if (ui.activeRevealMove?.moveId) ui.revealDismissedMoveId = ui.activeRevealMove.moveId;
            ui.activeRevealMove = null;
            if (ui.match?.lastCardEvent?.id) ui.dismissedCardEventId = ui.match.lastCardEvent.id;
            render();
            break;
        case 'tab':
            ui.mobileTab = btn.dataset.tab || 'turn';
            render();
            break;
        case 'play-again':
            createLobbyInChat(ui.chatId);
            break;
    }
}

function renderPerfPopover() {
    if (!ui.perfMenuOpen) return '';
    const use2D = Boolean(ui.perf?.use2DTokens);
    const fastAnim = Boolean(ui.perf?.fastAnimations);
    const lowPower = Boolean(ui.perf?.lowPower3D);
    return `
        <div class="mp-perf-popover" role="dialog" aria-label="Monopoly Performance Settings">
            <div class="mp-perf-title">Performance &amp; Display</div>
            <label class="mp-perf-row">
                <span class="mp-perf-meta">
                    <strong>2D Tokens (Lite Mode)</strong>
                    <small>Disables WebGL 3D &amp; uses crisp 2D badges</small>
                </span>
                <input type="checkbox" data-mp-act="toggle-perf-2d"${use2D ? ' checked' : ''}>
            </label>
            <label class="mp-perf-row">
                <span class="mp-perf-meta">
                    <strong>Fast Animations</strong>
                    <small>Cuts dice, walking &amp; card delays by ~60%</small>
                </span>
                <input type="checkbox" data-mp-act="toggle-perf-fast"${fastAnim ? ' checked' : ''}>
            </label>
            ${!use2D ? `
            <label class="mp-perf-row">
                <span class="mp-perf-meta">
                    <strong>Low-Power 3D</strong>
                    <small>1.0 DPR cap, no shadows, idle sleep</small>
                </span>
                <input type="checkbox" data-mp-act="toggle-perf-lowpower3d"${lowPower ? ' checked' : ''}>
            </label>` : ''}
            <label class="mp-perf-row">
                <span class="mp-perf-meta">
                    <strong>Shake to Roll</strong>
                    <small>Shake phone to roll dice on your turn</small>
                </span>
                <input type="checkbox" data-mp-act="toggle-perf-shake"${ui.perf?.shakeToRoll !== false ? ' checked' : ''}>
            </label>
        </div>
    `;
}

function renderTopBar(m) {
    const isLobby = m.status === 'lobby';
    const isFinished = m.status === 'finished';
    const badge = isLobby ? 'LOBBY' : (isFinished ? 'FINISHED' : `TURN ${Number(m.turnCount) || 1}`);
    const potHtml = m.freeParkingJackpotEnabled && !isLobby
        ? `<span class="mp-pot-pill" title="Free Parking Jackpot">🅿️ ${fmtMoney(m.freeParkingPot || 0)}</span>`
        : '';
    return `
        <header class="mp-topbar">
            <div class="mp-topbar-left">
                <span class="mp-brand-icon">🎩</span>
                <span class="mp-brand-title">Monopoly</span>
                <span class="mp-status-badge">${badge}</span>
                ${potHtml}
            </div>
            <div class="mp-topbar-actions">
                ${isLobby && ui.gameId ? `<button type="button" class="mp-top-btn" data-mp-act="show-qr" title="QR Code">QR</button><button type="button" class="mp-top-btn" data-mp-act="share-link" title="Share Link">Share Link</button>` : ''}
                <button type="button" class="mp-top-btn mp-perf-btn${ui.perfMenuOpen ? ' is-active' : ''}" data-mp-act="toggle-perf-menu" title="Performance &amp; Display Settings" aria-label="Performance Settings">⚙️</button>
                <button type="button" class="mp-top-btn" data-mp-act="minimize" title="Minimize to chat">─</button>
                <button type="button" class="mp-top-btn is-danger" data-mp-act="leave" title="${isLobby ? 'Leave Lobby' : (isFinished ? 'Close' : 'Leave Match')}">${isFinished ? 'Close' : 'Leave'}</button>
            </div>
            ${renderPerfPopover()}
        </header>
    `;
}

function renderLobby(m) {
    const myUid = getMyUid();
    const isHost = m.hostUid === myUid;
    const seats = getOrderedSeats(m);
    const takenByOther = new Set();
    seats.forEach((uid) => {
        if (uid !== myUid && m.players?.[uid]?.tokenId) takenByOther.add(m.players[uid].tokenId);
    });
    const myToken = m.players?.[myUid]?.tokenId || TOKENS[0].id;

    const playersHtml = seats.map((uid) => {
        const p = m.players[uid];
        const tm = getTokenMeta(p.tokenId);
        const avatarInner = p.avatar
            ? `<img src="${escapeHTML(window.toDisplayableDriveImageUrl?.(p.avatar) || p.avatar)}" alt="" referrerpolicy="no-referrer">`
            : `<span>${escapeHTML((p.name || '?')[0].toUpperCase())}</span>`;
        return `
            <div class="mp-lobby-player" style="--token-color:${tm.color}">
                <div class="mp-lobby-avatar">${avatarInner}</div>
                <div class="mp-lobby-pinfo">
                    <strong>${escapeHTML(p.name)}${uid === m.hostUid ? ' <span class="mp-host-tag">HOST</span>' : ''}</strong>
                    <small>${tm.emoji} ${escapeHTML(tm.name)}</small>
                </div>
                <span class="mp-lobby-token-badge" style="background:${tm.color}22;border-color:${tm.color}">${tm.emoji}</span>
            </div>
        `;
    }).join('');

    const tokenPickerHtml = TOKENS.map((t) => {
        const selected = myToken === t.id;
        const taken = takenByOther.has(t.id);
        return `
            <button type="button" class="mp-token-pick${selected ? ' is-selected' : ''}${taken ? ' is-taken' : ''}"
                data-mp-act="token" data-token-id="${t.id}" style="--token-color:${t.color}" ${taken ? 'disabled' : ''}>
                <span class="mp-token-3d-slot" data-token-id="${t.id}"><span class="mp-token-emoji">${t.emoji}</span></span>
                <span class="mp-token-name">${t.name}</span>
            </button>
        `;
    }).join('');

    const startCash = Number(m.startingCash) === 2000 ? 2000 : 1500;
    const jackpotOn = Boolean(m.freeParkingJackpotEnabled);

    return `
        ${renderTopBar(m)}
        <div class="mp-lobby-wrap">
            <div class="mp-lobby-card">
                <div class="mp-lobby-hero">
                    <h2>🎩 Classic Monopoly</h2>
                    <p>2–6 Players · Buy, Build, Trade &amp; Bankrupt Your Rivals</p>
                </div>

                <div class="mp-lobby-section">
                    <div class="mp-sec-label">Players (${seats.length}/${MONOPOLY_MAX_PLAYERS})</div>
                    <div class="mp-lobby-players">${playersHtml}</div>
                </div>

                <div class="mp-lobby-section">
                    <div class="mp-sec-label">Choose Your Token</div>
                    <div class="mp-token-grid">${tokenPickerHtml}</div>
                </div>

                <div class="mp-lobby-section mp-lobby-options">
                    <div class="mp-opt-row">
                        <span>Starting Cash</span>
                        <div class="mp-seg">
                            <button type="button" class="mp-seg-btn${startCash === 1500 ? ' is-active' : ''}" data-mp-act="opt-cash" data-val="1500" ${isHost ? '' : 'disabled'}>$1,500</button>
                            <button type="button" class="mp-seg-btn${startCash === 2000 ? ' is-active' : ''}" data-mp-act="opt-cash" data-val="2000" ${isHost ? '' : 'disabled'}>$2,000 Fast</button>
                        </div>
                    </div>
                    <div class="mp-opt-row">
                        <span>Free Parking Jackpot</span>
                        <div class="mp-seg">
                            <button type="button" class="mp-seg-btn${!jackpotOn ? ' is-active' : ''}" data-mp-act="opt-jackpot" data-val="0" ${isHost ? '' : 'disabled'}>Off</button>
                            <button type="button" class="mp-seg-btn${jackpotOn ? ' is-active' : ''}" data-mp-act="opt-jackpot" data-val="1" ${isHost ? '' : 'disabled'}>On</button>
                        </div>
                    </div>
                </div>

                <div class="mp-lobby-footer">
                    ${isHost
                        ? `<button type="button" class="mp-btn-primary mp-btn-lg" data-mp-act="start" ${seats.length >= MONOPOLY_MIN_PLAYERS ? '' : 'disabled'}>${seats.length >= MONOPOLY_MIN_PLAYERS ? 'Start Game' : `Need ${MONOPOLY_MIN_PLAYERS - seats.length} More Player`}</button>`
                        : `<div class="mp-wait-host">Waiting for ${escapeHTML(m.hostName || 'host')} to start…</div>`}
                </div>
            </div>
        </div>
    `;
}

function renderDebtBanner(m) {
    const myUid = getMyUid();
    const me = m.players?.[myUid];
    if (!me || me.bankrupt || Number(me.cash) >= 0) return '';
    return `
        <div class="mp-debt-banner" role="alert">
            <span>⚠️ Balance is <strong>${fmtMoney(me.cash)}</strong> — Mortgage, sell houses, trade, or Declare Bankruptcy</span>
            <button type="button" class="mp-btn-bankrupt" data-mp-act="ask-bankrupt">🏳️ Declare Bankruptcy</button>
        </div>
    `;
}

function renderTileHtml(m, sp) {
    const gp = getGridPosForSpace(sp.idx);
    const edge = getEdgeClass(sp.idx);
    const ps = getPropState(m, sp.idx);
    const owner = ps.owner ? m.players?.[ps.owner] : null;
    const ownerColor = ps.owner ? getPlayerColor(m, ps.owner) : '';
    const grpHex = sp.group ? (COLOR_GROUPS[sp.group]?.hex || '#64748b') : '';
    const clickable = isOwnableSpace(sp);

    let buildingsHtml = '';
    if (ps.houses >= 5) buildingsHtml = `<span class="mp-bldg-hotel">🏨</span>`;
    else if (ps.houses > 0) buildingsHtml = `<span class="mp-bldg-houses">${'🏠'.repeat(ps.houses)}</span>`;

    const ownerDot = ownerColor ? `<span class="mp-owner-dot" style="background:${ownerColor}" title="Owned by ${escapeHTML(owner.name)}"></span>` : '';
    const bandHtml = sp.type === 'street' ? `<div class="mp-color-band" style="background:${grpHex}">${buildingsHtml}</div>` : '';
    const priceText = isOwnableSpace(sp) ? `$${sp.price}` : (sp.type === 'tax' ? `-$${sp.amount}` : '');

    return `
        <div class="mp-tile ${edge}${ps.mortgaged ? ' is-mortgaged' : ''}${ownerColor ? ' is-owned' : ''}${clickable ? ' is-clickable' : ''}"
             data-space="${sp.idx}"
             ${clickable ? `data-mp-act="inspect" data-idx="${sp.idx}"` : ''}
             style="grid-row:${gp.row};grid-column:${gp.col};${ownerColor ? `--owner-color:${ownerColor};` : ''}"
             title="${escapeHTML(sp.name)}${owner ? ` — ${escapeHTML(owner.name)}` : ''}">
            ${bandHtml}
            ${ownerDot}
            <div class="mp-tile-body">
                ${sp.icon ? `<span class="mp-tile-icon">${sp.icon}</span>` : ''}
                <span class="mp-tile-name">${escapeHTML(sp.short)}</span>
                ${priceText ? `<span class="mp-tile-price">${priceText}</span>` : ''}
            </div>
            ${ps.mortgaged ? '<div class="mp-mort-overlay">M</div>' : ''}
            <div class="mp-tile-tokens"></div>
        </div>
    `;
}

function renderActionControls(m, compact = false) {
    const myUid = getMyUid();
    const me = m.players?.[myUid];
    const turnUid = getCurrentTurnUid(m);
    const isMyTurn = turnUid === myUid && me && !me.bankrupt;
    const isNegative = Boolean(me && Number(me.cash) < 0);
    const canEnd = !ui.isAnimatingMove && isMyTurn && !isNegative && m.phase === 'post_roll' && !m.canRollAgain;
    const canTrade = !ui.isAnimatingMove && isMyTurn && getActiveSeats(m).length >= 2;
    const showBuyBtn = !ui.isAnimatingMove && isMyTurn && m.phase === 'awaiting_buy' && m.pendingBuySpace !== null && m.pendingBuySpace !== undefined;

    if (ui.isAnimatingMove || !isMyTurn) {
        return '';
    }

    const jailRow = (me.inJail && m.phase === 'pre_roll') ? `
        <div class="mp-jail-actions">
            <button type="button" class="mp-btn-sec" data-mp-act="pay-bail" ${me.cash >= JAIL_FINE ? '' : 'disabled'}>Pay $${JAIL_FINE}</button>
            ${(Number(me.jailFreeCards) || 0) > 0 ? `<button type="button" class="mp-btn-sec" data-mp-act="use-jail-card">Card (${me.jailFreeCards})</button>` : ''}
        </div>
    ` : '';

    return `
        ${jailRow}
        <div class="mp-actions-row${compact ? ' is-compact' : ''}">
            ${showBuyBtn ? `<button type="button" class="mp-btn-primary" data-mp-act="inspect" data-idx="${m.pendingBuySpace}">View Deed</button>` : ''}
            ${canTrade ? `<button type="button" class="mp-btn-sec" data-mp-act="open-trade">🤝 Trade</button>` : ''}
            ${isNegative
                ? `<button type="button" class="mp-btn-sec" disabled title="Resolve negative balance first">End Turn</button>
                   <button type="button" class="mp-btn-bankrupt" data-mp-act="ask-bankrupt">🏳️ Bankrupt</button>`
                : `<button type="button" class="mp-btn-end" data-mp-act="end-turn" ${canEnd ? '' : 'disabled'}>End Turn</button>`}
        </div>
    `;
}

function renderCenterHub(m) {
    const myUid = getMyUid();
    const me = m.players?.[myUid];
    const turnUid = getCurrentTurnUid(m);
    const tp = m.players?.[turnUid];
    const tColor = turnUid ? getPlayerColor(m, turnUid) : '#10b981';
    const tm = tp ? getTokenMeta(tp.tokenId) : null;
    const isMyTurn = turnUid === myUid && me && !me.bankrupt;
    const isNegative = Boolean(me && Number(me.cash) < 0);
    const canRoll = !ui.isAnimatingMove && isMyTurn && !isNegative && (m.phase === 'pre_roll' || (m.phase === 'post_roll' && m.canRollAgain && !me.inJail));
    const logs = normalizeList(m.log).slice(-4).reverse();

    let diceCaption = '';
    if (ui.isAnimatingMove) diceCaption = 'Moving…';
    else if (canRoll) diceCaption = m.canRollAgain ? 'Roll again! (Doubles)' : 'Tap dice to roll';
    else if (isMyTurn && isNegative) diceCaption = 'Resolve debt first';
    else if (isMyTurn && m.phase === 'awaiting_buy') diceCaption = 'Choose Buy or Skip';
    else if (isMyTurn) diceCaption = 'End turn when ready';
    else diceCaption = `${tp?.name || 'Player'}'s turn`;

    return `
        <div class="mp-center-hub">
            <div class="mp-hub-turn${isMyTurn ? ' is-mine' : ''}" style="--turn-color:${tColor}">
                <span>${tm ? tm.emoji : '🎲'}</span>
                <strong>${isMyTurn ? 'YOUR TURN' : `${escapeHTML(tp?.name || 'Player')}'s Turn`}</strong>
                ${tp?.inJail ? '<span class="mp-jail-chip">JAIL</span>' : ''}
            </div>

            ${m.freeParkingJackpotEnabled ? `<div class="mp-hub-pot">🅿️ ${fmtMoney(m.freeParkingPot || 0)}</div>` : ''}

            <button type="button" class="mp-dice-btn${canRoll ? ' is-rollable' : ''}" ${canRoll ? 'data-mp-act="roll"' : 'disabled'} aria-label="${canRoll ? 'Roll dice' : diceCaption}">
                <div class="mp-dice-tray">
                    <div class="mp-die${ui.diceRolling ? ' is-rolling' : ''}">${renderDieFaceHtml(ui.diceFaces[0])}</div>
                    <div class="mp-die${ui.diceRolling ? ' is-rolling' : ''}">${renderDieFaceHtml(ui.diceFaces[1])}</div>
                </div>
            </button>
            <div class="mp-dice-caption${canRoll ? ' is-rollable' : ''}">${escapeHTML(diceCaption)}</div>

            <div class="mp-hub-actions">${renderActionControls(m, false)}</div>

            <div class="mp-hub-log">
                ${logs.map((l) => `<div class="mp-hub-log-line">${escapeHTML(l.text)}</div>`).join('')}
            </div>
        </div>
    `;
}

function renderPlayersList(m) {
    const turnUid = getCurrentTurnUid(m);
    const groupIdx = (g) => {
        const i = GROUP_SORT_ORDER.indexOf(g);
        return i >= 0 ? i : 99;
    };
    return getOrderedSeats(m).map((uid) => {
        const p = m.players[uid];
        const tm = getTokenMeta(p.tokenId);
        const pColor = getPlayerColor(m, uid);
        const pRgb = hexToRgbTuple(pColor);
        const owned = getOwnedSpaces(m, uid).sort((a, b) => {
            const ga = groupIdx(BOARD[a]?.group);
            const gb = groupIdx(BOARD[b]?.group);
            return ga !== gb ? ga - gb : a - b;
        });
        const groupCounts = {};
        owned.forEach((idx) => {
            const g = BOARD[idx]?.group;
            if (g) groupCounts[g] = (groupCounts[g] || 0) + 1;
        });
        const pills = Object.entries(groupCounts).map(([g, cnt]) => {
            const info = COLOR_GROUPS[g];
            if (!info) return '';
            const full = cnt === info.spaces.length;
            return `<span class="mp-grp-pill${full ? ' is-full' : ''}" style="background:${info.hex}33;border-color:${info.hex};color:#fff">${cnt}/${info.spaces.length}</span>`;
        }).join('');
        const isNeg = Number(p.cash) < 0;
        const isExpanded = ui.expandedPlayerUids.has(uid);

        const expandedHtml = isExpanded ? `
            <div class="mp-pc-props">
                ${owned.length === 0
                    ? `<div class="mp-empty-hint">No properties owned yet</div>`
                    : owned.map((idx) => {
                        const sp = BOARD[idx];
                        const ps = getPropState(m, idx);
                        const hex = COLOR_GROUPS[sp.group]?.hex || '#64748b';
                        const badge = sp.type === 'railroad' ? '🚂' : (sp.type === 'utility' ? '💡' : '');
                        const bldg = ps.houses >= 5 ? '🏨' : (ps.houses > 0 ? `🏠×${ps.houses}` : '');
                        return `
                            <button type="button" class="mp-pc-prop-chip${ps.mortgaged ? ' is-mortgaged' : ''}" data-mp-act="inspect" data-idx="${idx}">
                                ${badge ? `<span class="mp-prop-ico">${badge}</span>` : `<span class="mp-prop-swatch" style="background:${hex}"></span>`}
                                <span class="mp-prop-chip-name">${escapeHTML(sp.name)}</span>
                                ${bldg ? `<span class="mp-prop-chip-bldg">${bldg}</span>` : ''}
                                ${ps.mortgaged ? '<span class="mp-prop-chip-mort">Mortgaged</span>' : ''}
                            </button>
                        `;
                    }).join('')}
            </div>
        ` : '';

        return `
            <div class="mp-player-card${uid === turnUid && !p.bankrupt ? ' is-turn' : ''}${p.bankrupt ? ' is-bankrupt' : ''}${isExpanded ? ' is-expanded' : ''}"
                 data-uid="${uid}"
                 style="--p-color:${pColor};--p-rgb:${pRgb}">
                <button type="button" class="mp-pc-toggle" data-mp-act="toggle-player" data-uid="${uid}">
                    <div class="mp-pc-top">
                        <span class="mp-pc-token" style="border-color:${pColor}">${tm.emoji}</span>
                        <span class="mp-pc-name">${escapeHTML(p.name)}${uid === getMyUid() ? ' (You)' : ''}</span>
                        <span class="mp-pc-cash${isNeg ? ' is-neg' : ''}">${p.bankrupt ? 'BANKRUPT' : fmtMoney(p.cash)}</span>
                        <span class="mp-pc-chev" aria-hidden="true">${isExpanded ? '▴' : '▾'}</span>
                    </div>
                    <div class="mp-pc-meta">
                        <span class="mp-mini-tag mp-prop-count">${owned.length} ${owned.length === 1 ? 'prop' : 'props'}</span>
                        ${p.inJail ? '<span class="mp-mini-tag is-warn">In Jail</span>' : ''}
                        ${(Number(p.jailFreeCards) || 0) > 0 ? `<span class="mp-mini-tag">🗝️×${p.jailFreeCards}</span>` : ''}
                        <div class="mp-pc-pills">${pills}</div>
                    </div>
                </button>
                ${expandedHtml}
            </div>
        `;
    }).join('');
}

function renderMyPropertiesList(m) {
    const myUid = getMyUid();
    const owned = getOwnedSpaces(m, myUid);
    if (!owned.length) {
        return `<div class="mp-empty-hint">You don't own any properties yet.</div>`;
    }
    return owned.map((idx) => {
        const sp = BOARD[idx];
        const ps = getPropState(m, idx);
        const hex = COLOR_GROUPS[sp.group]?.hex || '#64748b';
        const bldg = ps.houses >= 5 ? '🏨' : (ps.houses > 0 ? '🏠'.repeat(ps.houses) : '');
        return `
            <button type="button" class="mp-my-prop-row${ps.mortgaged ? ' is-mortgaged' : ''}" data-mp-act="inspect" data-idx="${idx}">
                <span class="mp-prop-swatch" style="background:${hex}"></span>
                <span class="mp-prop-label">${escapeHTML(sp.name)}</span>
                <span class="mp-prop-meta">${ps.mortgaged ? 'Mortgaged' : (bldg || fmtMoney(sp.mortgage))}</span>
            </button>
        `;
    }).join('');
}

function renderFullLog(m) {
    const logs = normalizeList(m.log).slice().reverse();
    return logs.map((l) => `<div class="mp-log-item">${escapeHTML(l.text)}</div>`).join('');
}

function renderDeedOverlay(m) {
    // Only open for manual inspection (automatic buy prompts are handled by Phase 3 FLIP reveal card)
    const myUid = getMyUid();
    const isMyBuy = getCurrentTurnUid(m) === myUid && m.phase === 'awaiting_buy' && m.pendingBuySpace !== null && m.pendingBuySpace !== undefined;
    const idx = ui.selectedSpaceIdx;
    if (idx === null || !isOwnableSpace(BOARD[idx])) return '';
    if (ui.activeRevealMove || ui.isAnimatingMove) return '';

    const sp = BOARD[idx];
    const ps = getPropState(m, idx);
    const owner = ps.owner ? m.players?.[ps.owner] : null;
    const hex = COLOR_GROUPS[sp.group]?.hex || '#475569';
    const isMine = ps.owner === myUid;
    const isMyTurn = getCurrentTurnUid(m) === myUid;
    const me = m.players?.[myUid];
    const unmortCost = Math.round(sp.mortgage * 1.1);

    let rentRows = '';
    if (sp.type === 'street') {
        rentRows = `
            <div class="mp-rent-row"><span>Base Rent</span><span>${fmtMoney(sp.rent[0])}</span></div>
            <div class="mp-rent-row"><span>Full Color Set (2×)</span><span>${fmtMoney(sp.rent[0] * 2)}</span></div>
            <div class="mp-rent-row"><span>🏠 1 House</span><span>${fmtMoney(sp.rent[1])}</span></div>
            <div class="mp-rent-row"><span>🏠🏠 2 Houses</span><span>${fmtMoney(sp.rent[2])}</span></div>
            <div class="mp-rent-row"><span>🏠🏠🏠 3 Houses</span><span>${fmtMoney(sp.rent[3])}</span></div>
            <div class="mp-rent-row"><span>🏠🏠🏠🏠 4 Houses</span><span>${fmtMoney(sp.rent[4])}</span></div>
            <div class="mp-rent-row is-hotel"><span>🏨 Hotel</span><span>${fmtMoney(sp.rent[5])}</span></div>
            <div class="mp-deed-meta">Build Cost: ${fmtMoney(sp.houseCost)} each · Mortgage: ${fmtMoney(sp.mortgage)}</div>
        `;
    } else if (sp.type === 'railroad') {
        rentRows = `
            <div class="mp-rent-row"><span>1 Railroad Owned</span><span>$25</span></div>
            <div class="mp-rent-row"><span>2 Railroads Owned</span><span>$50</span></div>
            <div class="mp-rent-row"><span>3 Railroads Owned</span><span>$100</span></div>
            <div class="mp-rent-row"><span>4 Railroads Owned</span><span>$200</span></div>
            <div class="mp-deed-meta">Mortgage Value: ${fmtMoney(sp.mortgage)}</div>
        `;
    } else {
        rentRows = `
            <div class="mp-rent-row"><span>1 Utility Owned</span><span>4× Dice Roll</span></div>
            <div class="mp-rent-row"><span>Both Utilities Owned</span><span>10× Dice Roll</span></div>
            <div class="mp-deed-meta">Mortgage Value: ${fmtMoney(sp.mortgage)}</div>
        `;
    }

    const isBuyingThis = isMyBuy && Number(m.pendingBuySpace) === idx;
    const ownerList = ps.owner ? getOwnerSortedSpaces(m, idx) : [];
    const ownerPos = ownerList.indexOf(idx);
    const canSwitchDeed = !isBuyingThis && ownerList.length >= 2 && ownerPos >= 0;

    let actionsHtml = '';
    if (isBuyingThis) {
        const canAfford = me && me.cash >= sp.price;
        actionsHtml = `
            <button type="button" class="mp-btn-primary" data-mp-act="buy" data-idx="${idx}" ${canAfford ? '' : 'disabled'}>Buy for ${fmtMoney(sp.price)}</button>
            <button type="button" class="mp-btn-sec" data-mp-act="skip-buy">Skip / Pass</button>
        `;
    } else if (isMine && isMyTurn && m.status === 'playing') {
        const b = canBuildHouse(m, myUid, idx);
        const s = canSellHouse(m, myUid, idx);
        const mg = canMortgage(m, myUid, idx);
        const um = canUnmortgage(m, myUid, idx);
        const btns = [];
        if (sp.type === 'street') {
            btns.push(`<button type="button" class="mp-btn-primary" data-mp-act="build" data-idx="${idx}" ${b.ok ? '' : 'disabled'} title="${escapeHTML(b.reason || '')}">${ps.houses === 4 ? 'Build 🏨' : 'Build 🏠'} (${fmtMoney(sp.houseCost)})</button>`);
            if (ps.houses > 0) {
                btns.push(`<button type="button" class="mp-btn-sec" data-mp-act="sell" data-idx="${idx}" ${s.ok ? '' : 'disabled'} title="${escapeHTML(s.reason || '')}">Sell ${ps.houses === 5 ? '🏨' : '🏠'} (+${fmtMoney(Math.floor(sp.houseCost / 2))})</button>`);
            }
        }
        if (ps.mortgaged) {
            btns.push(`<button type="button" class="mp-btn-sec" data-mp-act="unmortgage" data-idx="${idx}" ${um.ok ? '' : 'disabled'} title="${escapeHTML(um.reason || '')}">Unmortgage (${fmtMoney(unmortCost)})</button>`);
        } else {
            btns.push(`<button type="button" class="mp-btn-sec" data-mp-act="mortgage" data-idx="${idx}" ${mg.ok ? '' : 'disabled'} title="${escapeHTML(mg.reason || '')}">Mortgage (+${fmtMoney(sp.mortgage)})</button>`);
        }
        actionsHtml = btns.join('') + `<button type="button" class="mp-btn-ghost" data-mp-act="close-deed">Close</button>`;
    } else if (!isMine && owner && !owner.bankrupt && isMyTurn && m.status === 'playing' && isPropertyTradeable(m, ps.owner, idx)) {
        actionsHtml = `
            <button type="button" class="mp-btn-primary" data-mp-act="trade-for-prop" data-owner-uid="${ps.owner}" data-idx="${idx}">🤝 Offer Trade</button>
            <button type="button" class="mp-btn-ghost" data-mp-act="close-deed">Close</button>
        `;
    } else {
        actionsHtml = `<button type="button" class="mp-btn-ghost" data-mp-act="close-deed">Close</button>`;
    }

    const buyTimerHtml = '';

    return `
        <div class="mp-overlay-backdrop" data-close-backdrop="deed">
            <div class="mp-deed-nav-wrap">
                ${canSwitchDeed ? `<button type="button" class="mp-deed-nav-btn is-prev" data-mp-act="deed-prev" aria-label="Previous property" title="Previous property (←)">◀</button>` : ''}
                <div class="mp-deed-card">
                    <div class="mp-deed-header" style="background:${hex}">
                        <div class="mp-deed-head-row">
                            <span class="mp-deed-sub">TITLE DEED · ${sp.price ? fmtMoney(sp.price) : ''}</span>
                            <div class="mp-deed-head-right">
                                ${canSwitchDeed ? `<span class="mp-deed-pos-badge">${ownerPos + 1} / ${ownerList.length}</span>` : ''}
                                ${isBuyingThis ? `<button type="button" class="mp-hide-deal-btn" data-mp-act="hide-buy" title="Hide modal to inspect board &amp; mortgage">👁️ Hide / View Board</button>` : ''}
                            </div>
                        </div>
                        <h3>${escapeHTML(sp.name)}</h3>
                    </div>
                    ${buyTimerHtml}
                    <div class="mp-deed-owner">
                        ${owner ? `Owner: <strong>${escapeHTML(owner.name)}</strong>${ps.mortgaged ? ' <span class="mp-mini-tag is-warn">MORTGAGED</span>' : ''}` : 'Unowned Bank Property'}
                    </div>
                    <div class="mp-deed-rents">${rentRows}</div>
                    <div class="mp-deed-actions">${actionsHtml}</div>
                </div>
                ${canSwitchDeed ? `<button type="button" class="mp-deed-nav-btn is-next" data-mp-act="deed-next" aria-label="Next property" title="Next property (→)">▶</button>` : ''}
            </div>
        </div>
    `;
}

function renderRevealCardOverlay(m) {
    const myUid = getMyUid();
    // Keep awaiting_buy visible after reload even if reveal animation finished earlier
    let move = ui.activeRevealMove;
    let isInstantFallback = false;
    if (!move && !ui.isAnimatingMove && getCurrentTurnUid(m) === myUid && m.phase === 'awaiting_buy' && m.pendingBuySpace !== null && m.pendingBuySpace !== undefined && ui.selectedSpaceIdx === null && !ui.buyModalMinimized) {
        if (m.lastMove?.eventType === 'buy_prompt' && m.lastMove.moveId !== ui.revealDismissedMoveId) {
            move = m.lastMove;
            isInstantFallback = true;
        } else {
            move = {
                moveId: `buy_resume_${m.pendingBuySpace}`,
                actorUid: myUid,
                eventType: 'buy_prompt',
                landedTile: Number(m.pendingBuySpace),
                toPos: Number(m.pendingBuySpace)
            };
            isInstantFallback = true;
        }
    }
    if (!move) return '';
    if (move.eventType === 'buy_prompt' && move.actorUid === myUid && ui.buyModalMinimized) return '';

    const settled = ui.revealSettled || isInstantFallback;
    const btnsClass = `mp-reveal-actions${settled ? ' is-settled' : ''}`;
    const isActor = move.actorUid === myUid;
    const actorName = m.players?.[move.actorUid]?.name || 'Player';
    const landedIdx = move.landedTile !== undefined ? Number(move.landedTile) : Number(move.toPos);
    const sp = BOARD[landedIdx];

    if (move.eventType === 'rent' && sp) {
        const grpHex = COLOR_GROUPS[sp.group]?.hex || '#475569';
        const owner = m.players?.[move.ownerUid];
        const ownerName = move.ownerName || owner?.name || 'Owner';
        const ownerAvatar = move.ownerAvatar || owner?.avatar || '';
        const ownerToken = getTokenMeta(move.ownerTokenId || owner?.tokenId || 'car');
        const avatarInner = ownerAvatar
            ? `<img src="${escapeHTML(window.toDisplayableDriveImageUrl?.(ownerAvatar) || ownerAvatar)}" alt="" referrerpolicy="no-referrer">`
            : `<span>${escapeHTML((ownerName || '?')[0].toUpperCase())}</span>`;
        const payerVerb = isActor ? 'You paid' : `${escapeHTML(actorName)} paid`;
        const debtHtml = move.causedDebt
            ? `<div class="mp-rent-debt">⚠️ Rent owed: <strong>${fmtMoney(move.rentAmount)}</strong> — Balance is now <strong>${fmtMoney(-Math.abs(move.debtTotal || 0))}</strong> (raise cash or declare bankruptcy)</div>`
            : `<div class="mp-rent-paid-callout">${payerVerb} <strong>${fmtMoney(move.rentAmount)}</strong> to <strong>${escapeHTML(ownerName)}</strong></div>`;
        return `
            <div class="mp-overlay-backdrop" data-close-backdrop="reveal">
                <div class="mp-deed-card mp-flip-card mp-rent-card">
                    <div class="mp-deed-header" style="background:${grpHex}">
                        <span class="mp-deed-sub">RENT PAYMENT · ${escapeHTML(move.rentLabel || 'Rent')}</span>
                        <h3>${escapeHTML(sp.name)}</h3>
                    </div>
                    <div class="mp-rent-owner-row">
                        <div class="mp-lobby-avatar">${avatarInner}</div>
                        <div class="mp-rent-owner-info">
                            <span class="mp-rent-owner-tag">Owned by</span>
                            <strong>${ownerToken.emoji} ${escapeHTML(ownerName)}</strong>
                        </div>
                        <span class="mp-rent-amt-chip">${fmtMoney(move.rentAmount)}</span>
                    </div>
                    ${debtHtml}
                    <div class="${btnsClass}">
                        <button type="button" class="mp-btn-primary" data-mp-act="dismiss-reveal">${isActor ? 'Continue' : 'Got it'}</button>
                    </div>
                </div>
            </div>
        `;
    }

    if (move.eventType === 'buy_prompt' && sp && isOwnableSpace(sp)) {
        const grpHex = COLOR_GROUPS[sp.group]?.hex || '#475569';
        const me = m.players?.[myUid];
        const canAfford = Boolean(isActor && me && me.cash >= sp.price);
        let rentRows = '';
        if (sp.type === 'street') {
            rentRows = `
                <div class="mp-rent-row"><span>Base Rent</span><span>${fmtMoney(sp.rent[0])}</span></div>
                <div class="mp-rent-row"><span>Full Set (2×)</span><span>${fmtMoney(sp.rent[0] * 2)}</span></div>
                <div class="mp-rent-row"><span>🏠 1 / 2 / 3 / 4</span><span>${fmtMoney(sp.rent[1])} / ${fmtMoney(sp.rent[2])} / ${fmtMoney(sp.rent[3])} / ${fmtMoney(sp.rent[4])}</span></div>
                <div class="mp-rent-row is-hotel"><span>🏨 Hotel</span><span>${fmtMoney(sp.rent[5])}</span></div>
            `;
        } else if (sp.type === 'railroad') {
            rentRows = `<div class="mp-rent-row"><span>1 / 2 / 3 / 4 RRs</span><span>$25 / $50 / $100 / $200</span></div>`;
        } else {
            rentRows = `<div class="mp-rent-row"><span>1 / 2 Utilities</span><span>4× / 10× Dice Roll</span></div>`;
        }
        const buyTimerHtml = '';
        return `
            <div class="mp-overlay-backdrop" data-close-backdrop="reveal">
                <div class="mp-deed-card mp-flip-card">
                    <div class="mp-deed-header" style="background:${grpHex}">
                        <div class="mp-deed-head-row">
                            <span class="mp-deed-sub">UNOWNED · ${fmtMoney(sp.price)}</span>
                            ${isActor ? `<button type="button" class="mp-hide-deal-btn" data-mp-act="hide-buy" title="Hide modal to inspect board &amp; mortgage">👁️ Hide / View Board</button>` : ''}
                        </div>
                        <h3>${escapeHTML(sp.name)}</h3>
                    </div>
                    ${buyTimerHtml}
                    <div class="mp-deed-owner">${isActor ? `Would you like to buy this property? <span class="mp-buy-bal">(Cash: <strong>${fmtMoney(me?.cash || 0)}</strong>)</span>` : `${escapeHTML(actorName)} landed on ${escapeHTML(sp.name)}`}</div>
                    <div class="mp-deed-rents">${rentRows}</div>
                    <div class="${btnsClass}">
                        ${isActor
                            ? `<button type="button" class="mp-btn-primary" data-mp-act="buy" data-idx="${sp.idx}" ${canAfford ? '' : 'disabled'}>Buy for ${fmtMoney(sp.price)}</button>
                               <button type="button" class="mp-btn-sec" data-mp-act="skip-buy">Skip</button>`
                            : `<button type="button" class="mp-btn-sec" data-mp-act="dismiss-reveal">Got it</button>`}
                    </div>
                </div>
            </div>
        `;
    }

    if (move.eventType === 'chance' || move.eventType === 'chest') {
        const isChance = move.eventType === 'chance';
        const isAuto = Boolean(move.isAutoContinueCard);
        return `
            <div class="mp-overlay-backdrop" ${isAuto ? 'data-mp-act="skip-auto-card"' : 'data-close-backdrop="reveal"'}>
                <div class="mp-event-card mp-flip-card ${isChance ? 'is-chance' : 'is-chest'}">
                    <div class="mp-ev-icon">${isChance ? '❓' : '🎁'}</div>
                    <div class="mp-ev-deck">${isChance ? 'CHANCE' : 'COMMUNITY CHEST'}</div>
                    <h3>${escapeHTML(move.cardTitle || 'Card Drawn')}</h3>
                    <p>${escapeHTML(move.cardText || '')}</p>
                    <small>Drawn by ${escapeHTML(actorName)}</small>
                    ${isAuto
                        ? `<div class="mp-auto-wrap">
                               <span class="mp-auto-label">Moving automatically… (tap to skip)</span>
                               <div class="mp-auto-bar"><div class="mp-auto-bar-fill"></div></div>
                           </div>`
                        : `<div class="${btnsClass}">
                               <button type="button" class="mp-btn-primary" data-mp-act="dismiss-reveal">${isActor ? 'Continue' : 'Got it'}</button>
                           </div>`}
                </div>
            </div>
        `;
    }

    if (move.eventType === 'tax') {
        const debtHtml = move.causedDebt
            ? `<div class="mp-rent-debt">⚠️ Balance is now <strong>${fmtMoney(-Math.abs(move.debtTotal || 0))}</strong> — raise cash or declare bankruptcy</div>`
            : '';
        return `
            <div class="mp-overlay-backdrop" data-close-backdrop="reveal">
                <div class="mp-event-card mp-flip-card is-danger">
                    <div class="mp-ev-icon">${sp?.icon || '💸'}</div>
                    <div class="mp-ev-deck">TAX DUE</div>
                    <h3>${escapeHTML(sp?.name || 'Tax')}</h3>
                    <p>${isActor ? 'You paid' : `${escapeHTML(actorName)} paid`} <strong>${fmtMoney(move.taxAmount || sp?.amount || 0)}</strong> to the Bank${m.freeParkingJackpotEnabled ? ' (added to Free Parking Jackpot)' : ''}.</p>
                    ${debtHtml}
                    <div class="${btnsClass}">
                        <button type="button" class="mp-btn-primary" data-mp-act="dismiss-reveal">${isActor ? 'Continue' : 'Got it'}</button>
                    </div>
                </div>
            </div>
        `;
    }

    if (move.eventType === 'goto_jail') {
        const isAuto = Boolean(move.isAutoContinueCard);
        return `
            <div class="mp-overlay-backdrop" ${isAuto ? 'data-mp-act="skip-auto-card"' : 'data-close-backdrop="reveal"'}>
                <div class="mp-event-card mp-flip-card is-danger">
                    <div class="mp-ev-icon">🚓</div>
                    <div class="mp-ev-deck">${escapeHTML(move.cardTitle || 'GO TO JAIL')}</div>
                    <h3>Sent to Jail!</h3>
                    <p>${escapeHTML(move.cardText || `${isActor ? 'You were' : `${actorName} was`} sent straight to Jail. Do not pass GO, do not collect $200.`)}</p>
                    ${isAuto
                        ? `<div class="mp-auto-wrap">
                               <span class="mp-auto-label">Moving to Jail… (tap to skip)</span>
                               <div class="mp-auto-bar"><div class="mp-auto-bar-fill is-danger"></div></div>
                           </div>`
                        : `<div class="${btnsClass}">
                               <button type="button" class="mp-btn-primary" data-mp-act="dismiss-reveal">${isActor ? 'Continue' : 'Got it'}</button>
                           </div>`}
                </div>
            </div>
        `;
    }

    if (move.eventType === 'freeparking' && Number(move.jackpotAmount) > 0) {
        return `
            <div class="mp-overlay-backdrop" data-close-backdrop="reveal">
                <div class="mp-event-card mp-flip-card is-jackpot">
                    <div class="mp-ev-icon">🅿️</div>
                    <div class="mp-ev-deck">JACKPOT!</div>
                    <h3>Free Parking Bonus</h3>
                    <p>${isActor ? 'You collected' : `${escapeHTML(actorName)} collected`} <strong>${fmtMoney(move.jackpotAmount)}</strong> from the center pot!</p>
                    <div class="${btnsClass}">
                        <button type="button" class="mp-btn-primary" data-mp-act="dismiss-reveal">${isActor ? 'Awesome!' : 'Got it'}</button>
                    </div>
                </div>
            </div>
        `;
    }

    return '';
}

function renderCardReveal(m) {
    if (ui.activeRevealMove || ui.isAnimatingMove) return '';
    const ce = m.lastCardEvent;
    if (!ce?.id || ce.id === ui.dismissedCardEventId) return '';
    const isChance = ce.deck === 'chance';
    return `
        <div class="mp-overlay-backdrop" data-close-backdrop="card">
            <div class="mp-event-card ${isChance ? 'is-chance' : 'is-chest'}">
                <div class="mp-ev-icon">${isChance ? '❓' : '🎁'}</div>
                <div class="mp-ev-deck">${isChance ? 'CHANCE' : 'COMMUNITY CHEST'}</div>
                <h3>${escapeHTML(ce.title)}</h3>
                <p>${escapeHTML(ce.text)}</p>
                <small>Drawn by ${escapeHTML(ce.playerName || 'Player')}</small>
                <button type="button" class="mp-btn-primary" data-mp-act="dismiss-card">Got it</button>
            </div>
        </div>
    `;
}

function renderTradeBuilder(m) {
    if (!ui.tradeOpen || ui.tradeMinimized) return '';
    const myUid = getMyUid();
    const others = getActiveSeats(m).filter((u) => u !== myUid);
    if (!others.length) return '';
    if (!others.includes(ui.tradeTargetUid)) ui.tradeTargetUid = others[0];
    const me = m.players[myUid];
    const target = m.players[ui.tradeTargetUid];
    const myMaxCash = Math.max(0, Number(me?.cash) || 0);
    const targetMaxCash = Math.max(0, Number(target?.cash) || 0);

    const renderPropChecks = (ownerUid, selectedSet, actName) => {
        const list = sortSpacesByColorGroup(getOwnedSpaces(m, ownerUid).filter((i) => isPropertyTradeable(m, ownerUid, i)));
        if (!list.length) return `<div class="mp-empty-hint">No tradeable properties</div>`;
        return list.map((idx) => {
            const sp = BOARD[idx];
            const ps = getPropState(m, idx);
            const checked = selectedSet.has(idx);
            const hex = COLOR_GROUPS[sp.group]?.hex || '#64748b';
            const rgb = hexToRgbTuple(hex);
            const icon = sp.type === 'railroad' ? '🚂' : (sp.type === 'utility' ? '💡' : '');
            return `
                <button type="button" class="mp-trade-prop${checked ? ' is-selected' : ''}" data-mp-act="${actName}" data-idx="${idx}"
                        style="--stripe-color:${hex};--stripe-rgb:${rgb}">
                    <span class="mp-trade-prop-main">
                        ${icon ? `<span class="mp-trade-type-ico">${icon}</span>` : `<span class="mp-prop-swatch" style="background:${hex}"></span>`}
                        <span class="mp-trade-prop-name">${escapeHTML(sp.name)}</span>
                        ${ps.mortgaged ? '<span class="mp-trade-mort-tag" title="Mortgaged">M</span>' : ''}
                    </span>
                    <span class="mp-trade-check">${checked ? '✓' : ''}</span>
                </button>
            `;
        }).join('');
    };

    return `
        <div class="mp-overlay-backdrop" data-close-backdrop="trade">
            <div class="mp-trade-modal">
                <div class="mp-trade-head">
                    <h3>🤝 ${ui.tradeCounterBase ? 'Counter Trade Offer' : 'Build Trade Offer'}</h3>
                    <div class="mp-trade-head-actions">
                        <button type="button" class="mp-hide-deal-btn" data-mp-act="hide-trade" title="Hide trade draft to view board">👁️ View Board</button>
                        <button type="button" class="mp-top-btn" data-mp-act="close-trade">✕</button>
                    </div>
                </div>
                <div class="mp-trade-partner-row">
                    <label for="mp-trade-partner">Trading with:</label>
                    <select id="mp-trade-partner" ${ui.tradeCounterBase ? 'disabled' : ''}>
                        ${others.map((u) => `<option value="${u}" ${u === ui.tradeTargetUid ? 'selected' : ''}>${getTokenMeta(m.players[u].tokenId).emoji} ${escapeHTML(m.players[u].name)} (${fmtMoney(m.players[u].cash)})</option>`).join('')}
                    </select>
                </div>
                <div class="mp-trade-cols">
                    <div class="mp-trade-col">
                        <h4>You Offer (${fmtMoney(myMaxCash)} max)</h4>
                        <input id="mp-trade-offer-cash" type="number" min="0" max="${myMaxCash}" value="${ui.tradeOfferCash}" placeholder="$0">
                        ${(Number(me?.jailFreeCards) || 0) > 0 ? `<button type="button" class="mp-trade-prop is-jail${ui.tradeOfferJail > 0 ? ' is-selected' : ''}" data-mp-act="toggle-offer-jail" style="--stripe-color:#eab308;--stripe-rgb:234,179,8"><span class="mp-trade-prop-main"><span class="mp-trade-type-ico">🗝️</span><span class="mp-trade-prop-name">Get Out of Jail Free</span></span><span class="mp-trade-check">${ui.tradeOfferJail > 0 ? '✓' : ''}</span></button>` : ''}
                        <div class="mp-trade-props-list">${renderPropChecks(myUid, ui.tradeOfferProps, 'toggle-offer-prop')}</div>
                    </div>
                    <div class="mp-trade-col">
                        <h4>You Request (${fmtMoney(targetMaxCash)} max)</h4>
                        <input id="mp-trade-req-cash" type="number" min="0" max="${targetMaxCash}" value="${ui.tradeReqCash}" placeholder="$0">
                        ${(Number(target?.jailFreeCards) || 0) > 0 ? `<button type="button" class="mp-trade-prop is-jail${ui.tradeReqJail > 0 ? ' is-selected' : ''}" data-mp-act="toggle-req-jail" style="--stripe-color:#eab308;--stripe-rgb:234,179,8"><span class="mp-trade-prop-main"><span class="mp-trade-type-ico">🗝️</span><span class="mp-trade-prop-name">Get Out of Jail Free</span></span><span class="mp-trade-check">${ui.tradeReqJail > 0 ? '✓' : ''}</span></button>` : ''}
                        <div class="mp-trade-props-list">${renderPropChecks(ui.tradeTargetUid, ui.tradeReqProps, 'toggle-req-prop')}</div>
                    </div>
                </div>
                <div class="mp-trade-foot">
                    <button type="button" class="mp-btn-sec" data-mp-act="close-trade">Cancel</button>
                    <button type="button" class="mp-btn-primary" data-mp-act="send-trade">Send Offer</button>
                </div>
            </div>
        </div>
    `;
}

function renderTradeBundleItemsHtml(m, props, cash, jail) {
    const chips = [];
    const cNum = Math.max(0, Math.round(Number(cash) || 0));
    if (cNum > 0) {
        chips.push(`<div class="mp-tb-chip is-cash"><span>💵</span><strong>${fmtMoney(cNum)}</strong></div>`);
    }
    const sorted = sortSpacesByColorGroup(normalizeList(props).map(Number).filter((i) => Number.isFinite(i) && BOARD[i]));
    sorted.forEach((i) => {
        const sp = BOARD[i];
        const ps = getPropState(m, i);
        const hex = COLOR_GROUPS[sp.group]?.hex || '#64748b';
        const rgb = hexToRgbTuple(hex);
        const ico = sp.type === 'railroad' ? '🚂' : (sp.type === 'utility' ? '💡' : '');
        chips.push(`
            <div class="mp-tb-chip" style="--stripe-color:${hex};--stripe-rgb:${rgb}">
                ${ico ? `<span class="mp-trade-type-ico">${ico}</span>` : `<span class="mp-prop-swatch" style="background:${hex}"></span>`}
                <span>${escapeHTML(sp.name)}</span>
                ${ps.mortgaged ? '<span class="mp-trade-mort-tag">M</span>' : ''}
            </div>
        `);
    });
    const jNum = Math.max(0, Math.round(Number(jail) || 0));
    if (jNum > 0) {
        chips.push(`<div class="mp-tb-chip is-jail"><span>🗝️</span><span>${jNum} Jail Free Card</span></div>`);
    }
    return chips.length ? chips.join('') : '<div class="mp-tb-empty">Nothing</div>';
}

function renderIncomingTrade(m) {
    const tr = m.activeTrade;
    if (!tr || ui.tradeOpen || ui.incomingTradeMinimized) return '';
    const myUid = getMyUid();
    const isRecipient = tr.toUid === myUid;
    const isSender = tr.fromUid === myUid;
    if (!isRecipient && !isSender) return '';

    const cd = tr.expiresAt ? getTradeCountdownMeta(tr.expiresAt, TRADE_TIMEOUT_MS) : null;
    const timerHtml = cd ? `
        <div class="mp-deal-timer">
            <div class="mp-deal-timer-track"><div class="mp-deal-timer-fill ${cd.urgency}" data-mp-trade-timer-bar style="width:${cd.pct}%"></div></div>
            <span class="mp-deal-timer-sec ${cd.urgency}" data-mp-trade-timer-text>${cd.remSec}s</span>
        </div>
    ` : '';

    return `
        <div class="mp-overlay-backdrop">
            <div class="mp-trade-modal is-incoming">
                <div class="mp-trade-head">
                    <h3>🤝 ${isRecipient ? `Trade Offer from ${escapeHTML(tr.fromName)}` : `Waiting for ${escapeHTML(tr.toName)}…`}</h3>
                    <button type="button" class="mp-hide-deal-btn" data-mp-act="hide-incoming-trade" title="Hide offer to view board">👁️ View Board</button>
                </div>
                ${timerHtml}
                <div class="mp-trade-cols">
                    <div class="mp-trade-col">
                        <h4>${escapeHTML(tr.fromName)} gives</h4>
                        <div class="mp-trade-bundle">${renderTradeBundleItemsHtml(m, tr.offerProps, tr.offerCash, tr.offerJailCards)}</div>
                    </div>
                    <div class="mp-trade-col">
                        <h4>${escapeHTML(tr.toName)} gives</h4>
                        <div class="mp-trade-bundle">${renderTradeBundleItemsHtml(m, tr.requestProps, tr.requestCash, tr.requestJailCards)}</div>
                    </div>
                </div>
                <div class="mp-trade-foot">
                    ${isRecipient ? `
                        <button type="button" class="mp-btn-primary" data-mp-act="trade-accept">Accept</button>
                        <button type="button" class="mp-btn-sec" data-mp-act="trade-counter">Counter</button>
                        <button type="button" class="mp-btn-bankrupt" data-mp-act="trade-decline">Decline</button>
                    ` : `
                        <button type="button" class="mp-btn-sec" data-mp-act="trade-cancel">Cancel Offer</button>
                    `}
                </div>
            </div>
        </div>
    `;
}

function renderSpectatorTradeBanner(m) {
    const tr = m.activeTrade;
    if (ui.tradeResultBanner && (!tr || tr.status !== 'pending')) {
        const res = ui.tradeResultBanner;
        return `
            <div class="mp-spectator-trade is-result is-${escapeHTML(res.status || 'done')}" role="status">
                <span class="mp-st-result-badge">${escapeHTML(res.label || 'Trade Resolved')}</span>
                <span class="mp-st-result-text">${escapeHTML(res.summary || '')}</span>
            </div>
        `;
    }
    if (!tr || (tr.status && tr.status !== 'pending')) return '';
    const myUid = getMyUid();
    if (tr.fromUid === myUid || tr.toUid === myUid) return '';

    const cd = tr.expiresAt ? getTradeCountdownMeta(tr.expiresAt, TRADE_TIMEOUT_MS) : null;
    const fromColor = getPlayerColor(m, tr.fromUid);
    const toColor = getPlayerColor(m, tr.toUid);

    return `
        <div class="mp-spectator-trade${ui.spectatorTradeCollapsed ? ' is-collapsed' : ''}" role="status" aria-live="polite">
            <button type="button" class="mp-st-head" data-mp-act="toggle-spectator-trade">
                <span class="mp-st-title">
                    🤝 <strong>Live Trade:</strong>
                    <span style="color:${fromColor}">${escapeHTML(tr.fromName)}</span>
                    <span class="mp-st-arrow">⇄</span>
                    <span style="color:${toColor}">${escapeHTML(tr.toName)}</span>
                </span>
                <span class="mp-st-meta">
                    ${cd ? `<span class="mp-deal-timer-sec ${cd.urgency}" data-mp-trade-timer-text>${cd.remSec}s</span>` : ''}
                    <span class="mp-st-chev">${ui.spectatorTradeCollapsed ? '▾' : '▴'}</span>
                </span>
            </button>
            ${cd ? `<div class="mp-deal-timer-track is-thin"><div class="mp-deal-timer-fill ${cd.urgency}" data-mp-trade-timer-bar style="width:${cd.pct}%"></div></div>` : ''}
            ${ui.spectatorTradeCollapsed ? '' : `
                <div class="mp-st-body">
                    <div class="mp-st-side">
                        <small style="color:${fromColor}">${escapeHTML(tr.fromName)} offers</small>
                        <div class="mp-st-items">${renderTradeBundleItemsHtml(m, tr.offerProps, tr.offerCash, tr.offerJailCards)}</div>
                    </div>
                    <div class="mp-st-side">
                        <small style="color:${toColor}">${escapeHTML(tr.toName)} gives</small>
                        <div class="mp-st-items">${renderTradeBundleItemsHtml(m, tr.requestProps, tr.requestCash, tr.requestJailCards)}</div>
                    </div>
                </div>
            `}
        </div>
    `;
}

function renderMinimizedDealPills(m) {
    const myUid = getMyUid();
    const pills = [];

    if (ui.buyModalMinimized && getCurrentTurnUid(m) === myUid && m.phase === 'awaiting_buy' && m.pendingBuySpace !== null && m.pendingBuySpace !== undefined) {
        const sp = BOARD[Number(m.pendingBuySpace)];
        if (sp) {
            pills.push(`
                <button type="button" class="mp-resume-pill is-buy" data-mp-act="resume-buy">
                    <span>🏠 Resume Buy: <strong>${escapeHTML(sp.name)}</strong> (${fmtMoney(sp.price)})</span>
                </button>
            `);
        }
    }

    if (ui.tradeOpen && ui.tradeMinimized) {
        pills.push(`
            <button type="button" class="mp-resume-pill is-trade" data-mp-act="resume-trade">
                <span>🤝 Resume Trade Draft</span>
            </button>
        `);
    } else if (m.activeTrade && ui.incomingTradeMinimized && (m.activeTrade.toUid === myUid || m.activeTrade.fromUid === myUid)) {
        const cd = m.activeTrade.expiresAt ? getTradeCountdownMeta(m.activeTrade.expiresAt, TRADE_TIMEOUT_MS) : null;
        const isRec = m.activeTrade.toUid === myUid;
        pills.push(`
            <button type="button" class="mp-resume-pill is-trade" data-mp-act="resume-incoming-trade">
                <span>🤝 ${isRec ? 'Pending Trade Offer' : 'Sent Trade Offer'}</span>
                ${cd ? `<span class="mp-pill-timer ${cd.urgency}" data-mp-trade-timer-text>${cd.remSec}s</span>` : ''}
            </button>
        `);
    }

    if (!pills.length) return '';
    return `<div class="mp-resume-pills-dock">${pills.join('')}</div>`;
}

function renderChatPanel() {
    const unreadStyle = ui.chatUnreadCount > 0 ? 'inline-flex' : 'none';
    const unreadText = ui.chatUnreadCount > 99 ? '99+' : String(ui.chatUnreadCount);

    if (!ui.chatOpen) {
        return `
            <button type="button" class="mp-chat-collapsed-pill" data-mp-act="toggle-chat" aria-label="Open game chat">
                <span>💬 Chat</span>
                <span id="mp-chat-unread-badge" class="mp-chat-unread-badge" style="display:${unreadStyle}">${unreadText}</span>
            </button>
        `;
    }

    return `
        <div class="mp-chat-mobile-backdrop" data-close-backdrop="chat-backdrop"></div>
        <aside id="monopoly-chat-panel" class="mp-chat-panel" aria-label="In-game chat">
            <div class="mp-chat-head">
                <span class="mp-chat-title">💬 Table Chat</span>
                <button type="button" class="mp-chat-hide-btn" data-mp-act="toggle-chat" title="Hide chat" aria-label="Hide chat">‹</button>
            </div>
            <div id="mp-chat-feed" class="mp-chat-feed">${renderChatMessagesHtml()}</div>
            <div class="mp-chat-input-row">
                <input id="mp-chat-input" type="text" maxlength="300" placeholder="Message table…" value="${escapeHTML(ui.chatDraft || '')}" autocomplete="off">
                <button type="button" class="mp-chat-send-btn" data-mp-act="send-chat" aria-label="Send message">➤</button>
            </div>
        </aside>
    `;
}

function renderBankruptConfirm(m) {
    if (!ui.confirmBankruptOpen) return '';
    const me = m.players?.[getMyUid()];
    const credUid = me?.debt?.creditorUid;
    const credName = credUid && credUid !== 'bank' && m.players?.[credUid] ? m.players[credUid].name : 'the Bank';
    return `
        <div class="mp-overlay-backdrop">
            <div class="mp-event-card is-danger">
                <div class="mp-ev-icon">🏳️</div>
                <h3>Declare Bankruptcy?</h3>
                <p>All your remaining properties and Jail Free cards will transfer to <strong>${escapeHTML(credName)}</strong> and you will be eliminated.</p>
                <div class="mp-deed-actions">
                    <button type="button" class="mp-btn-bankrupt" data-mp-act="confirm-bankrupt">Confirm Bankruptcy</button>
                    <button type="button" class="mp-btn-sec" data-mp-act="cancel-bankrupt">Cancel</button>
                </div>
            </div>
        </div>
    `;
}

function renderWinnerScreen(m) {
    const winner = m.players?.[m.winnerUid];
    const tm = winner ? getTokenMeta(winner.tokenId) : TOKENS[0];
    const propCount = m.winnerUid ? getOwnedSpaces(m, m.winnerUid).length : 0;
    const standings = getOrderedSeats(m).map((uid) => ({
        uid,
        p: m.players[uid],
        nw: getNetWorth(m, uid),
        props: getOwnedSpaces(m, uid).length
    })).sort((a, b) => (a.p.bankrupt === b.p.bankrupt ? b.nw - a.nw : (a.p.bankrupt ? 1 : -1)));

    return `
        ${renderTopBar(m)}
        <div class="mp-winner-wrap">
            <div class="mp-winner-card">
                <div class="mp-winner-crown">🏆</div>
                <h2>${tm.emoji} ${escapeHTML(m.winnerName || 'Winner')} Wins!</h2>
                <div class="mp-winner-stats">
                    <div><strong>${fmtMoney(m.winnerNetWorth || 0)}</strong><span>Net Worth</span></div>
                    <div><strong>${Number(m.turnCount) || 1}</strong><span>Turns Played</span></div>
                    <div><strong>${propCount}</strong><span>Properties</span></div>
                </div>
                <div class="mp-winner-table">
                    ${standings.map((s, idx) => `
                        <div class="mp-wt-row${s.uid === m.winnerUid ? ' is-first' : ''}">
                            <span>#${idx + 1} ${getTokenMeta(s.p.tokenId).emoji} ${escapeHTML(s.p.name)}</span>
                            <span>${s.p.bankrupt ? 'Bankrupt' : `${fmtMoney(s.nw)} · ${s.props} props`}</span>
                        </div>
                    `).join('')}
                </div>
                <div class="mp-deed-actions">
                    <button type="button" class="mp-btn-primary" data-mp-act="play-again">Play Again</button>
                    <button type="button" class="mp-btn-sec" data-mp-act="leave">Close</button>
                </div>
            </div>
        </div>
    `;
}

function render() {
    const root = document.getElementById('mp-shell-root');
    const m = ui.match;
    if (!root || !m) return;

    if (m.status === 'lobby') {
        try { window.Orion?.monopoly3D?.disposeBoard?.(); } catch (_) {}
        root.innerHTML = renderLobby(m);
        if (ui.perf?.use2DTokens) {
            try { window.Orion?.monopoly3D?.disposePreviewRenderer?.(); } catch (_) {}
            root.querySelectorAll('.mp-token-3d-slot').forEach((s) => s.classList.add('is-2d-lite'));
        } else {
            const tokenColors = {};
            TOKENS.forEach((t) => { tokenColors[t.id] = t.color; });
            try { window.Orion?.monopoly3D?.renderLobbyPreviews?.(root, tokenColors, { lowPower: Boolean(ui.perf?.lowPower3D) }); } catch (_) {}
        }
        return;
    }
    try { window.Orion?.monopoly3D?.stopLobbyPreviews?.(); } catch (_) {}
    if (m.status === 'finished') {
        try { window.Orion?.monopoly3D?.disposeBoard?.(); } catch (_) {}
        root.innerHTML = renderWinnerScreen(m);
        return;
    }

    const tilesHtml = BOARD.map((sp) => renderTileHtml(m, sp)).join('');

    root.innerHTML = `
        ${renderTopBar(m)}
        ${renderDebtBanner(m)}
        <div class="mp-arena${ui.chatOpen ? ' is-chat-open' : ' is-chat-collapsed'}">
            ${renderChatPanel()}
            <div class="mp-board-stage">
                ${renderSpectatorTradeBanner(m)}
                <div class="mp-board">
                    ${tilesHtml}
                    ${renderCenterHub(m)}
                </div>
                ${renderMinimizedDealPills(m)}
            </div>
            <aside class="mp-sidebar${ui.logExpanded ? ' is-log-expanded' : ''}">
                <div class="mp-side-main">
                    <div class="mp-side-section">
                        <div class="mp-sec-label">Players</div>
                        <div class="mp-players-list">${renderPlayersList(m)}</div>
                    </div>
                    <div class="mp-side-section">
                        <div class="mp-sec-label">My Properties</div>
                        <div class="mp-my-props">${renderMyPropertiesList(m)}</div>
                    </div>
                </div>
                <div class="mp-side-section mp-log-section${ui.logExpanded ? ' is-expanded' : ''}">
                    <div class="mp-sec-label mp-log-head">
                        <span>Game Log</span>
                        <button type="button" class="mp-log-expand-btn" data-mp-act="toggle-log-expand" title="${ui.logExpanded ? 'Collapse log' : 'Expand log'}" aria-label="${ui.logExpanded ? 'Collapse log' : 'Expand log'}">${ui.logExpanded ? '⤡' : '⤢'}</button>
                    </div>
                    <div class="mp-log-list">${renderFullLog(m)}</div>
                </div>
            </aside>
            <div class="mp-mobile-drawer">
                <div class="mp-mob-tabs">
                    <button type="button" class="mp-mob-tab${ui.mobileTab === 'players' ? ' is-active' : ''}" data-mp-act="tab" data-tab="players">Players</button>
                    <button type="button" class="mp-mob-tab${ui.mobileTab === 'properties' ? ' is-active' : ''}" data-mp-act="tab" data-tab="properties">My Props</button>
                    <button type="button" class="mp-mob-tab${ui.mobileTab === 'log' ? ' is-active' : ''}" data-mp-act="tab" data-tab="log">Log</button>
                </div>
                <div class="mp-mob-body">
                    ${ui.mobileTab === 'players' ? `<div class="mp-players-list">${renderPlayersList(m)}</div>` : ''}
                    ${ui.mobileTab === 'properties' ? `<div class="mp-my-props">${renderMyPropertiesList(m)}</div>` : ''}
                    ${ui.mobileTab === 'log' ? `<div class="mp-log-list">${renderFullLog(m)}</div>` : ''}
                </div>
            </div>
        </div>
        ${renderRevealCardOverlay(m)}
        ${renderDeedOverlay(m)}
        ${renderCardReveal(m)}
        ${renderTradeBuilder(m)}
        ${renderIncomingTrade(m)}
        ${renderBankruptConfirm(m)}
    `;

    renderBoardTokensOnly();
    renderCashPopupsOnly();
    const chatFeed = document.getElementById('mp-chat-feed');
    if (chatFeed && ui.chatOpen) {
        chatFeed.scrollTop = chatFeed.scrollHeight;
    }
}

const OrionMonopoly = {
    createOrOpenLobby: createLobbyInChat,
    openLobby,
    minimize: minimizeMonopoly,
    restore: restoreMonopoly,
    closeTradeModal: () => {
        if (ui.tradeOpen) {
            ui.tradeOpen = false;
            render();
            return true;
        }
        return false;
    },
    isTradeOpen: () => Boolean(ui.tradeOpen),
    closeOverlay: handleLeaveOrClose,
    isOpen: () => Boolean(ui.chatId && ui.gameId && ui.match && !ui.minimized && ui.match.status !== 'closed'),
    BOARD,
    COLOR_GROUPS,
    TOKENS,
    openByGameId: async (gameId) => {
        if (!gameId) return false;
        // Find chatId containing this Monopoly game in memory or via chats store
        let foundChatId = null;
        if (window.Orion?.state?.currentChatId) {
            try {
                const s = await get(ref(db, `monopolyGames/${window.Orion.state.currentChatId}/${gameId}`));
                if (s.exists()) foundChatId = window.Orion.state.currentChatId;
            } catch (_) {}
        }
        if (!foundChatId && typeof window.allChatsStore?.keys === 'function') {
            for (const cid of window.allChatsStore.keys()) {
                try {
                    const s = await get(ref(db, `monopolyGames/${cid}/${gameId}`));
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
    window.OrionMonopoly = OrionMonopoly;
    window.Orion = window.Orion || {};
    window.Orion.monopoly = OrionMonopoly;
}

})();
