/* OrionWeb/js/moderation.js — Admin/Mod Permissions, Role Modals, Mute Guards & Bugs & Suggestions */

import { orionState, Orion, auth, allChatsStore, escapeHTML, BUG_REPORT_COOLDOWN_MS, fetchWorkerWithAuth, CLOUDFLARE_FCM_WORKER_URL, CURRENT_APP_VERSION, showNotification, BUG_REPORTS_CHANNEL_ID, BETA_TESTS_GROUP_ID, isSavedMessagesChatId, db, getChatMessagesBasePath, getDisplayName, closeAnimatedModal, ref, get, set, remove, serverTimestamp, update, query, limitToLast, push, orderByChild, equalTo, onValue } from './config.js';

// Late-bound cross-module callbacks registered on Orion.fn
const syncGroupMemberCount = (...args) => Orion.fn.syncGroupMemberCount?.(...args);

window.isGlobalAdmin = function(userData = window.currentUserData) {
    if (!userData) return false;
    return userData.role === 'admin' || userData.isAdmin === true || String(userData.isAdmin).toLowerCase() === 'true';
};

window.isGroupAdmin = function(groupData, targetUid, extraContext = null) {
    if (!targetUid) return false;
    const uid = String(targetUid);
    const hasAdminRole = (r) => {
        const val = typeof r === 'string' ? r.trim().toLowerCase() : '';
        return val === 'admin' || val === 'owner';
    };

    if (groupData && typeof groupData === 'object') {
        if (groupData.creatorId === uid || groupData.owner === uid || groupData.createdBy === uid) {
            return true;
        }
        if (groupData.admins && typeof groupData.admins === 'object' && Boolean(groupData.admins[uid])) {
            return true;
        }
        if (groupData.roles && typeof groupData.roles === 'object' && hasAdminRole(groupData.roles[uid])) {
            return true;
        }
        const gm = groupData.members && typeof groupData.members === 'object' ? groupData.members[uid] : null;
        if (gm && typeof gm === 'object' && (hasAdminRole(gm.role) || gm.isAdmin === true || String(gm.isAdmin).toLowerCase() === 'true')) {
            return true;
        }
    }

    if (extraContext && typeof extraContext === 'object') {
        if (extraContext.creatorId === uid || extraContext.owner === uid || extraContext.createdBy === uid) {
            return true;
        }
        if (extraContext.chatData && (extraContext.chatData.creatorId === uid || extraContext.chatData.owner === uid || extraContext.chatData.createdBy === uid)) {
            return true;
        }
        if (hasAdminRole(extraContext.memberRole)) {
            return true;
        }
        const mEntry = extraContext.memberData && typeof extraContext.memberData === 'object' ? extraContext.memberData[uid] : null;
        if (mEntry && typeof mEntry === 'object' && (hasAdminRole(mEntry.role) || mEntry.isAdmin === true || String(mEntry.isAdmin).toLowerCase() === 'true')) {
            return true;
        }
    }
    return false;
};

window.canAccessBetaRedesign = function() {
    return true;
};

window.isGlobalModOrAdmin = function(userData = window.currentUserData) {
    if (!userData) return false;
    if (window.isGlobalAdmin(userData)) return true;
    return userData.role === 'mod' ||
        userData.role === 'moderator' ||
        userData.isMod === true ||
        String(userData.isMod).toLowerCase() === 'true';
};

window.isSystemMuteEntry = function(muteEntry) {
    if (!muteEntry || typeof muteEntry !== 'object') return false;
    return muteEntry.isSystem === true ||
        muteEntry.isSystemMute === true ||
        muteEntry.type === 'system' ||
        muteEntry.mutedBy === 'system';
};

window.isActiveMuteEntry = function(muteEntry, now = Date.now()) {
    if (!muteEntry) return false;
    if (muteEntry === true) return true;
    return typeof muteEntry === 'object' && Number(muteEntry.mutedUntil) > now;
};

window.canPinMessages = function(groupId, uid = auth.currentUser?.uid) {
    if (!uid) return false;
    if (window.isGlobalModOrAdmin()) return true;
    const gid = groupId || orionState.currentChatData?.groupId || orionState.currentChatId;
    if (gid && typeof window.Orion?.hasGroupPerm === 'function') {
        if (window.Orion.hasGroupPerm(gid, 'pin_messages', uid) ||
            window.Orion.hasGroupPerm(gid, 'manage_group', uid)) {
            return true;
        }
    }
    const chat = gid ? allChatsStore.get(gid) : orionState.currentChatData;
    const creator = chat?.creatorId || orionState.currentChatCreatorId;
    if (creator && creator === uid) return true;
    const myRole = String(
        orionState.currentChatMemberData?.[uid]?.role ||
        window.currentActiveGroupData?.roles?.[uid] ||
        window.currentActiveGroupData?.members?.[uid]?.role ||
        chat?.members?.[uid]?.role ||
        'member'
    ).toLowerCase();
    return myRole === 'admin' || myRole === 'co_admin' || myRole === 'co-admin' || myRole === 'mod' || myRole === 'moderator';
};

window.canModerateChat = function(chatId = orionState.currentChatId, chatData = orionState.currentChatData) {
    const myUid = auth.currentUser?.uid;
    if (!myUid) return false;
    if (window.isGlobalModOrAdmin()) return true;
    const data = chatData || (chatId ? allChatsStore.get(chatId) : null);
    if (!data) return false;
    const gid = data.groupId || chatId;
    if (gid && typeof window.Orion?.hasGroupPerm === 'function') {
        if (window.Orion.hasGroupPerm(gid, 'manage_messages', myUid) ||
            window.Orion.hasGroupPerm(gid, 'manage_group', myUid) ||
            window.Orion.hasGroupPerm(gid, 'mute_members', myUid) ||
            window.Orion.hasGroupPerm(gid, 'warn_members', myUid) ||
            window.Orion.hasGroupPerm(gid, 'ban_members', myUid) ||
            window.Orion.hasGroupPerm(gid, 'kick_members', myUid)) {
            return true;
        }
    }
    if (myUid === (data.creatorId || orionState.currentChatCreatorId)) return true;
    const myRole = String(
        orionState.currentChatMemberData?.[myUid]?.role ||
        window.currentActiveGroupData?.roles?.[myUid] ||
        window.currentActiveGroupData?.members?.[myUid]?.role ||
        data?.members?.[myUid]?.role ||
        'member'
    ).toLowerCase();
    if (myRole === 'admin' || myRole === 'co_admin' || myRole === 'co-admin' || myRole === 'mod' || myRole === 'moderator') {
        return true;
    }
        'member';
    return myRole === 'admin' || myRole === 'mod' || myRole === 'moderator';
};

window.canDeleteMessage = function(msgData, chatId = orionState.currentChatId) {
    const myUid = auth.currentUser?.uid;
    if (!myUid || !msgData) return false;
    const senderUid = msgData.sender_id || msgData.sender || msgData.senderId || '';
    if (senderUid === myUid) return true;
    if (!window.canModerateChat(chatId)) return false;
    if (!window.isGlobalAdmin() && window.globalAdminUids?.has?.(senderUid)) return false;
    return true;
};

export function formatRoleBadgeHtml(roleInfo, iconSize = 11) {
    if (!roleInfo || !roleInfo.badge) return '';
    const iconHtml = roleInfo.icon ? `<span class="orion-ui-icon">${window.getOrionSvg(roleInfo.icon, iconSize)}</span>` : '';
    return `${iconHtml}<span>${escapeHTML(roleInfo.badge)}</span>`;
}

const GROUP_ROLES = [
    { id: 'admin', label: 'Admin', badge: 'Admin', icon: 'shield', desc: 'Full group management permissions', canManage: true, color: '#ff4d6d' },
    { id: 'mod', label: 'Moderator', badge: 'Mod', icon: 'shield', desc: 'Group moderation permissions', canManage: false, color: '#38ef7d' },
    { id: 'vip', label: 'VIP', badge: 'VIP', icon: 'crown', desc: 'Distinguished group member', canManage: false, color: '#ffd700' },
    { id: 'supporter', label: 'Supporter', badge: 'Supporter', icon: 'star', desc: 'Dedicated group supporter', canManage: false, color: '#ffb300' },
    { id: 'diamond', label: 'Diamond', badge: 'Diamond', icon: 'gem', desc: 'Prestigious member status', canManage: false, color: '#00d2ff' },
    { id: 'pioneer', label: 'Pioneer', badge: 'Pioneer', icon: 'rocket', desc: 'Early member / pioneer', canManage: false, color: '#9d4edd' },
    { id: 'luminary', label: 'Luminary', badge: 'Luminary', icon: 'sparkles', desc: 'Honored group member', canManage: false, color: '#ff70a6' },
    { id: 'overcharged', label: 'Overcharged', badge: 'Overcharged', icon: 'zap', desc: 'High-energy elite member', canManage: false, color: '#f72585' },
    { id: 'member', label: 'Member', badge: '', icon: '', desc: 'Standard group member', canManage: false, color: '#888888' }
];

export function getGroupRoleInfo(roleId) {
    if (!roleId) return GROUP_ROLES.find(r => r.id === 'member');
    return GROUP_ROLES.find(r => r.id === roleId) || { id: roleId, label: roleId, badge: '', color: '#888888' };
}

function getBadgeInfo(badgeId) {
    return getGroupRoleInfo(badgeId);
}

function updateCurrentUserBadgeUI() {
    // Badges are group roles only; keep global profile badges hidden
    const myProfileBadge = document.getElementById('my-profile-badge');
    if (myProfileBadge) {
        myProfileBadge.style.display = 'none';
        myProfileBadge.innerHTML = '';
    }
    const profileModalBadge = document.getElementById('profile-modal-badge');
    if (profileModalBadge) {
        profileModalBadge.style.display = 'none';
        profileModalBadge.innerHTML = '';
    }
}

export function applyCustomBadge(badgeId) {
    updateCurrentUserBadgeUI();
}

function getSenderBadge(msg) {
    const isDM = !orionState.currentChatId || !(orionState.currentChatData?.isGroup || orionState.currentChatData?.isChannel);
    if (isDM) return null; // Never show badges in DMs
    const roleId = orionState.currentChatMemberData?.[msg.sender_id]?.role || msg.sender_role || msg.sender_badge;
    return getGroupRoleInfo(roleId);
}

export function updateMessageBadgesForUser(uid, roleId) {
    const isDM = !orionState.currentChatId || !(orionState.currentChatData?.isGroup || orionState.currentChatData?.isChannel);
    const roleInfo = (!isDM && roleId) ? getGroupRoleInfo(roleId) : null;
    document.querySelectorAll(`.msg-wrapper[data-sender-id="${uid}"]`).forEach(wrap => {
        const author = wrap.querySelector('.msg-author');
        if (author) {
            let existingBadge = author.querySelector('.custom-user-badge');
            if (roleInfo && roleInfo.badge) {
                if (!existingBadge) {
                    existingBadge = document.createElement('span');
                    existingBadge.className = 'custom-user-badge';
                    author.appendChild(existingBadge);
                }
                existingBadge.innerHTML = formatRoleBadgeHtml(roleInfo, 11);
                if (roleInfo.color) {
                    existingBadge.style.borderColor = roleInfo.color + '55';
                    existingBadge.style.color = roleInfo.color;
                }
                existingBadge.style.display = 'inline-flex';
            } else if (existingBadge) {
                existingBadge.remove();
            }
        }
    });
}

export const BUG_REPORT_MAX_CHARS = 1500;

const lastBugReportSentAtByUid = new Map();

function getBugReportPlatformLabel() {
    if (window.Capacitor?.isNativePlatform?.()) {
        return window.Capacitor.getPlatform?.() || 'mobile';
    }
    return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ? 'mobile-web' : 'web';
}

export function getRemainingBugReportCooldownSeconds(uid) {
    if (!uid) return 0;
    let lastAt = lastBugReportSentAtByUid.get(uid) || 0;
    try {
        const stored = Number(localStorage.getItem(`orion_last_bug_report_${uid}`) || 0);
        if (Number.isFinite(stored) && stored > lastAt) lastAt = stored;
    } catch (_) {}
    const elapsed = Date.now() - lastAt;
    if (elapsed >= BUG_REPORT_COOLDOWN_MS) return 0;
    return Math.ceil((BUG_REPORT_COOLDOWN_MS - elapsed) / 1000);
}

export function markBugReportSentNow(uid) {
    if (!uid) return;
    const now = Date.now();
    lastBugReportSentAtByUid.set(uid, now);
    try {
        localStorage.setItem(`orion_last_bug_report_${uid}`, String(now));
    } catch (_) {}
}

export function getBugsSuggestionsCategoryTag(category) {
    return category === 'suggestion' ? '[Suggestion]' : '[Bug]';
}

export function getBugsSuggestionsPlaceholder(category = orionState.bugSuggestionCategory || 'bug') {
    const isNarrow = typeof window !== 'undefined' && window.innerWidth <= 480;
    if (isNarrow) return 'Describe a bug or idea...';
    return category === 'suggestion'
        ? "Report a bug or suggestion..."
        : "Report a bug or suggestion...";
}

export function formatTaggedBugSuggestionMessage(rawText, category = orionState.bugSuggestionCategory || 'bug') {
    const clean = String(rawText || '').trim();
    if (!clean) return '';
    if (/^\[(Bug|Suggestion)\]/i.test(clean)) return clean;
    return `${getBugsSuggestionsCategoryTag(category)} ${clean}`;
}

window.getBugsSuggestionsPlaceholder = getBugsSuggestionsPlaceholder;

export async function dispatchBugReportToAppsScript({ username, message, category = 'bug' }) {
    const taggedMessage = formatTaggedBugSuggestionMessage(message, category);
    const cleanMessage = taggedMessage.slice(0, BUG_REPORT_MAX_CHARS);
    if (!cleanMessage) return;
    try {
        const res = await fetchWorkerWithAuth(`${CLOUDFLARE_FCM_WORKER_URL}/api/bug-report`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                username: username || 'User',
                appVersion: CURRENT_APP_VERSION,
                platform: getBugReportPlatformLabel(),
                category: category === 'suggestion' ? 'suggestion' : 'bug',
                message: cleanMessage
            })
        });
        if (res.status === 429) {
            let retryAfter = Number(res.headers.get('Retry-After') || 60);
            let msgText = '';
            try {
                const errJson = await res.json();
                if (errJson?.retryAfter) retryAfter = Number(errJson.retryAfter) || retryAfter;
                if (errJson?.error) msgText = errJson.error;
            } catch (_) {}
            showNotification(msgText || `Please wait ${retryAfter}s before sending another bug report or suggestion.`, 'error');
            return;
        }
        if (!res.ok) {
            let errText = '';
            try {
                const errJson = await res.json();
                errText = errJson?.error || '';
            } catch (_) {}
            console.warn('[Bugs & Suggestions] Worker submission log failed:', res.status, errText);
        }
    } catch (err) {
        console.warn('[Bugs & Suggestions] Background Worker submission log failed:', err);
    }
}

export async function ensureBugReportsChannel(myUid) {
    if (!myUid) return;
    const channelId = BUG_REPORTS_CHANNEL_ID;
    const channelTitle = "Bugs & Suggestions";
    const subtitle = "Private bugs & suggestions — only you and The Admin can see your messages here.";
    const genericPreview = "🔒 Private bugs & suggestions — only you and The Admin can see your messages here.";
    try {
        const chatRef = ref(db, `chats/${channelId}`);
        const chatSnap = await get(chatRef);
        if (!chatSnap.exists()) {
            await set(chatRef, {
                id: channelId,
                name: channelTitle,
                title: channelTitle,
                type: "channel",
                isGroup: true,
                isChannel: true,
                isSystem: true,
                readOnly: false,
                creatorId: "system",
                description: subtitle,
                last_message: genericPreview,
                timestamp: serverTimestamp()
            }).catch(() => {});
        } else {
            const existing = chatSnap.val() || {};
            if (existing.description !== subtitle || existing.title !== channelTitle || existing.name !== channelTitle || existing.last_message !== genericPreview) {
                await update(chatRef, {
                    title: channelTitle,
                    name: channelTitle,
                    description: subtitle,
                    last_message: genericPreview,
                    readOnly: false
                }).catch(() => {});
            }
        }
        await set(ref(db, `user_chats/${myUid}/${channelId}`), true).catch(() => {});

        const userBugBasePath = getChatMessagesBasePath(channelId, myUid);
        const msgQuery = query(ref(db, userBugBasePath), limitToLast(1));
        const msgSnap = await get(msgQuery);
        if (!msgSnap.exists() || msgSnap.size === 0) {
            const welcomeKey = push(ref(db, userBugBasePath)).key;
            await set(ref(db, `${userBugBasePath}/${welcomeKey}`), {
                sender_id: "system",
                sender_name: "Orion System",
                text: `🐞 Welcome to #bugs-suggestions! ${subtitle}`,
                timestamp: typeof window.getServerTime === 'function' ? window.getServerTime() : Date.now(),
                createdAt: Date.now()
            }).catch(() => {});
        }
    } catch (err) {
        console.warn("[Bugs & Suggestions] Error subscribing to channel:", err);
    }
}

window.ensureBugReportsChannel = ensureBugReportsChannel;

export async function applyMute(chatId, targetUid, durationMinutes, reason, currentMemberData) {
    // Check if target user is a global admin or group admin
    const [userSnap, chatSnap] = await Promise.all([
        get(ref(db, `users/${targetUid}`)),
        chatId ? get(ref(db, `chats/${chatId}`)).catch(() => null) : Promise.resolve(null)
    ]);
    const userData = userSnap.val() || {};
    if (userData.role === 'admin' || userData.isAdmin === true || String(userData.isAdmin).toLowerCase() === "true") {
        console.log(`[applyMute] User ${targetUid} is a global admin and immune to muting.`);
        return false;
    }

    const chatData = chatSnap?.val() || (chatId === orionState.currentChatId ? orionState.currentChatData : null);
    const groupId = chatData?.groupId || chatId;
    let groupData = (groupId && groupId === (orionState.currentChatData?.groupId || orionState.currentChatId)) ? window.currentActiveGroupData : null;
    if (groupId && !groupData) {
        try {
            const gSnap = await get(ref(db, `groups/${groupId}`));
            groupData = gSnap.val() || null;
        } catch (_) {}
    }
    if (window.isGroupAdmin(groupData, targetUid, { chatData, memberData: currentMemberData || orionState.currentChatMemberData })) {
        console.log(`[applyMute] User ${targetUid} is a group admin and immune to muting.`);
        if (typeof showNotification === 'function') {
            showNotification("Group admins cannot be muted.", "error");
        }
        return false;
    }

    const mutedUntil = Date.now() + (durationMinutes * 60 * 1000);
    
    const updates = {};
    updates[`/members/${chatId}/${targetUid}`] = {
        role: currentMemberData?.[targetUid]?.role || 'member', // Preserve existing role
        mutedUntil,
        muteReason: reason,
        mutedBy: 'system',
        isSystem: true,
        isSystemMute: true,
        type: 'system'
    };

    const userName = getDisplayName(userData);

    // Post System Message
    const readableTime = durationMinutes >= 1440 ? Math.floor(durationMinutes/1440) + "d" : durationMinutes >= 60 ? Math.floor(durationMinutes/60) + "h" : durationMinutes + "m";
    const sysMsgKey = push(ref(db, `messages/${chatId}`)).key;
    const sysText = `${userName} has been muted for ${readableTime}. Reason: ${reason}`;
    
    updates[`/messages/${chatId}/${sysMsgKey}`] = {
        sender_id: "system",
        sender_name: "System",
        text: sysText,
        createdAt: serverTimestamp(),
        timestamp: typeof window.getServerTime === 'function' ? window.getServerTime() : Date.now()
    };
    updates[`/chats/${chatId}/last_message`] = sysText;
    updates[`/chats/${chatId}/timestamp`] = serverTimestamp();

    try {
        await update(ref(db), updates);
        // The checkMuteStatus will automatically update the input field for the muted user
        return true; // Indicate success
    } catch (error) {
        console.error("Error applying mute:", error);
        showNotification("Failed to apply mute.", "error");
        return false; // Indicate failure
    }
}

export function openGroupRoleModal(targetUid, chatId, currentRole = 'member', targetName = 'Member') {
    const modal = document.getElementById('group-role-modal');
    const nameLabel = document.getElementById('group-role-target-name');
    const list = document.getElementById('group-role-options-list');
    if (!modal || !list) return;

    if (nameLabel) nameLabel.innerText = targetName;
    list.innerHTML = '';

    const myUid = auth.currentUser ? auth.currentUser.uid : null;
    const gidForRole = orionState.currentChatData?.groupId || chatId;
    const amICreator = isGroupCreatorOrGlobalAdmin(gidForRole, myUid);

    GROUP_ROLES.forEach(role => {
        // Strictly lock admin-power roles ('admin', 'co_admin', 'co-admin') to Group Creator / Global Admin
        const roleIdLower = String(role.id || '').toLowerCase();
        const isAdminPowerRole = roleIdLower === 'admin' || roleIdLower === 'co_admin' || roleIdLower === 'co-admin';
        if (isAdminPowerRole && !amICreator) return;

        const card = document.createElement('div');
        const isActive = (currentRole || 'member') === role.id;
        card.className = `group-role-option-card ${isActive ? 'active' : ''}`;
        card.style.display = 'flex';
        card.style.alignItems = 'center';
        card.style.justifyContent = 'space-between';
        card.style.padding = '10px 14px';
        card.style.borderRadius = '10px';
        card.style.border = isActive ? '1px solid var(--accent)' : '1px solid var(--glass-border)';
        card.style.background = isActive ? 'rgba(0, 210, 255, 0.12)' : 'rgba(255, 255, 255, 0.04)';
        card.style.cursor = 'pointer';
        card.style.transition = 'all 0.2s ease';

        const badgeHtml = role.badge 
            ? `<span class="custom-user-badge" style="border-color: ${role.color}55; color: ${role.color}; font-size: 12px; padding: 2px 8px;">${formatRoleBadgeHtml(role, 12)}</span>` 
            : `<span style="opacity: 0.5; font-size: 12px;">(No badge)</span>`;

        card.innerHTML = `
            <div style="display: flex; flex-direction: column; gap: 2px;">
                <div style="display: flex; align-items: center; gap: 8px;">
                    <strong style="color: ${role.color || 'var(--text)'}; font-size: 14px;">${role.label}</strong>
                    ${badgeHtml}
                </div>
                <small style="opacity: 0.7; font-size: 11px;">${role.desc}</small>
            </div>
            <span class="orion-ui-icon" style="color: var(--accent);">${isActive ? window.getOrionSvg('check', 16) : ''}</span>
        `;

        card.onclick = async () => {
            try {
                const gid = orionState.currentChatData?.groupId || null;
                const updates = {
                    [`members/${chatId}/${targetUid}/role`]: role.id
                };
                if (gid) {
                    updates[`groups/${gid}/roles/${targetUid}`] = role.id;
                    if (role.id === 'admin') {
                        updates[`groups/${gid}/mutedUsers/${targetUid}`] = null;
                        updates[`members/${chatId}/${targetUid}/mutedUntil`] = null;
                        updates[`members/${chatId}/${targetUid}/muteReason`] = null;
                    }
                    try {
                        const groupChatsSnap = await get(query(ref(db, 'chats'), orderByChild('groupId'), equalTo(gid)));
                        groupChatsSnap.forEach(cSnap => {
                            if (cSnap.key) {
                                updates[`members/${cSnap.key}/${targetUid}/role`] = role.id;
                                if (role.id === 'admin') {
                                    updates[`members/${cSnap.key}/${targetUid}/mutedUntil`] = null;
                                    updates[`members/${cSnap.key}/${targetUid}/muteReason`] = null;
                                }
                            }
                        });
                    } catch (_) {}
                }
                await update(ref(db), updates);
                updateMessageBadgesForUser(targetUid, role.id);
                showNotification(`Role updated to ${role.label} for ${targetName}`, 'success');
                closeAnimatedModal(modal);
            } catch (err) {
                console.error("Failed to update role:", err);
                showNotification("Failed to update role: " + err.message, "error");
            }
        };

        list.appendChild(card);
    });

    twemoji.parse(list);
    modal.style.display = 'flex';
}

const closeRoleModalBtn = document.getElementById('close-group-role-modal-btn');

if (closeRoleModalBtn) {
    closeRoleModalBtn.onclick = () => {
        const modal = document.getElementById('group-role-modal');
        if (modal) closeAnimatedModal(modal);
    };
}

export function updateGroupMuteUI(groupData, chatData = orionState.currentChatData) {
    if (!auth.currentUser) return;
    const isGroup = chatData?.isGroup === true || chatData?.type === 'group' || !!chatData?.groupId;

    const inputWrapper = document.getElementById('message-input-wrapper') || document.querySelector('.input-wrapper');
    const legacyBanner = document.getElementById('group-muted-banner');
    if (legacyBanner) legacyBanner.style.display = 'none';

    const myUid = auth.currentUser.uid;
    const amIProtectedAdmin = window.isGlobalAdmin() || window.isGroupAdmin(groupData, myUid, { chatData, memberData: orionState.currentChatMemberData });
    let muteData = !amIProtectedAdmin && isGroup && groupData && (
        groupData.mutedUsers?.[myUid] ||
        groupData.muted?.[myUid] ||
        null
    );
    if (muteData === true) {
        muteData = { mutedUntil: 4102444800000, reason: "Muted by a moderator" };
    }
    const sysMuteData = !window.isGlobalAdmin() && window.isActiveMuteEntry(window.currentSystemMuteData)
        ? window.currentSystemMuteData
        : null;
    const effectiveMuteData = sysMuteData || (window.isActiveMuteEntry(muteData) ? muteData : null);

    if (effectiveMuteData && typeof effectiveMuteData === 'object' && effectiveMuteData.mutedUntil > Date.now()) {
        window.currentGroupMuteData = effectiveMuteData;
        const isSys = Boolean(sysMuteData || window.isSystemMuteEntry(effectiveMuteData));
        // User is currently muted
        const dateStr = new Date(effectiveMuteData.mutedUntil).toLocaleString();
        const timeStr = effectiveMuteData.mutedUntil > 4000000000000 ? "Permanently" : `until ${dateStr}`;

        // Hide chat input and show banner
        if (inputWrapper) inputWrapper.style.display = 'none';
        
        let banner = document.getElementById('mute-banner');
        if (!banner) {
            banner = document.createElement('div');
            banner.id = 'mute-banner';
            banner.style.cssText = 'padding:12px;background:rgba(255,71,87,0.15);color:#ff4757;text-align:center;border-top:1px solid rgba(255,71,87,0.3);font-size:13px;line-height:1.5;';
            const chatContainer = document.getElementById('chat-container') || document.querySelector('.chat-container') || document.querySelector('.glass-main');
            if (chatContainer) chatContainer.appendChild(banner);
        }
        const muteLabel = isSys ? 'You are system muted' : 'You are muted';
        banner.innerHTML = `<span style="display:inline-flex; align-items:center; justify-content:center; gap:6px;"><span class="orion-ui-icon">${window.getOrionSvg('ban', 15)}</span><span>${muteLabel} <strong>${timeStr}</strong></span></span><br><span style="opacity:0.8">Reason: ${escapeHTML(effectiveMuteData.reason || "No reason provided")}</span>`;

        const typingInd = document.getElementById('typing-indicator');
        if (typingInd) typingInd.style.display = 'none';
    } else {
        window.currentGroupMuteData = null;
        // User is not muted (or mute expired)
        if (inputWrapper) inputWrapper.style.display = 'flex';
        const banner = document.getElementById('mute-banner');
        if (banner) banner.remove();
        checkMuteStatus();
    }
}

window.updateGroupMuteUI = updateGroupMuteUI;

export function checkMuteStatus() {
    const myUid = auth.currentUser.uid;
    const myData = orionState.currentChatMemberData?.[myUid];
    const input = document.getElementById('message-input');
    const sendBtn = document.getElementById('send-btn');
    const typingInd = document.getElementById('typing-indicator');
    const banner = document.getElementById('group-muted-banner');
    const muteBanner = document.getElementById('mute-banner');

    if ((banner && banner.style.display === 'block') || muteBanner) {
        if (input) {
            input.disabled = true;
            input.style.display = 'none';
        }
        if (sendBtn) sendBtn.style.display = 'none';
        if (typingInd) typingInd.style.display = 'none';
        return;
    }

    if (isSavedMessagesChatId(orionState.currentChatId)) {
        if (input) {
            input.disabled = false;
            input.style.display = '';
            input.placeholder = "Write a note, paste a link, or drop a file...";
        }
        if (sendBtn) sendBtn.disabled = false;
        return;
    }

    const chatRef = ref(db, `chats/${orionState.currentChatId}`);

    // Get chat type to check for Channel read-only mode
    get(chatRef).then(snap => {
        const chatData = snap.val();
        const isChannel = chatData?.isChannel === true;
        const isAdmin = myData?.role === 'admin' || myData?.role === 'system' || auth.currentUser.uid === chatData?.creatorId;
        const amIProtectedGroupAdmin = window.isGlobalAdmin() || window.isGroupAdmin(window.currentActiveGroupData, myUid, { chatData, memberData: orionState.currentChatMemberData });

        if (orionState.currentChatId === 'channel_orion_updates') {
            if (!isAdmin) {
                input.disabled = true;
                sendBtn.disabled = true;
                input.placeholder = "Only system and administrators can post here";
                if (typingInd) typingInd.style.display = 'none';
                return;
            }
        }

        if (orionState.currentChatId === 'channel_bug_reports') {
            input.disabled = false;
            sendBtn.disabled = false;
            input.placeholder = getBugsSuggestionsPlaceholder();
        } else if (isChannel && !isAdmin) {
            input.disabled = true;
            sendBtn.disabled = true;
            input.placeholder = "Only admins can post in this channel";
            if (typingInd) typingInd.style.display = 'none';
        } else if (!amIProtectedGroupAdmin && myData && myData.mutedUntil && myData.mutedUntil > Date.now()) {
        const remaining = Math.ceil((myData.mutedUntil - Date.now()) / 60000);
        input.disabled = true;
        sendBtn.disabled = true;
        input.placeholder = `Oops you're muted for ${remaining}m`;
        if (typingInd) typingInd.style.display = 'none';
    } else {
        input.disabled = false;
        sendBtn.disabled = false;
        input.placeholder = "Type a message...";
    }
    });
}

async function toggleAdminRole(targetUid, currentRole) {
    if (!orionState.currentChatId) return;
    const newRole = currentRole === 'admin' ? 'member' : 'admin';
    await update(ref(db, `members/${orionState.currentChatId}/${targetUid}`), { role: newRole });
}

function openMuteModal(targetUid, targetName) {
    console.log("Attempting to open mute modal for:", targetName, "(UID:", targetUid, ")");
    orionState.currentMuteTarget = targetUid;
    orionState.currentMuteTargetName = targetName;
    const muteUserNameElem = document.getElementById('mute-user-name');
    const muteModalElem = document.getElementById('mute-modal');

    if (!muteUserNameElem) {
        console.error("Error: Element with ID 'mute-user-name' not found in the DOM.");
        return;
    }
    if (!muteModalElem) {
        console.error("Error: Element with ID 'mute-modal' not found in the DOM.");
        return;
    }
    muteUserNameElem.innerText = targetName;
    muteModalElem.style.display = 'flex';
    console.log("Mute modal display set to flex.");

    // Reset chips to default (1h)
    document.querySelectorAll('.duration-chip').forEach(c => {
        c.classList.remove('active');
        if (c.dataset.value === "60") c.classList.add('active');
    });
    const hiddenInput = document.getElementById('mute-duration');
    if (hiddenInput) hiddenInput.value = "60";
}

document.querySelectorAll('.duration-chip').forEach(chip => {
    chip.addEventListener('click', () => {
        document.querySelectorAll('.duration-chip').forEach(c => c.classList.remove('active'));
        chip.classList.add('active');
        const hiddenInput = document.getElementById('mute-duration');
        if (hiddenInput) hiddenInput.value = chip.dataset.value;
    });
});

const confirmMuteBtn = document.getElementById('confirm-mute-btn');

if (confirmMuteBtn) {
    confirmMuteBtn.onclick = async () => {
        const durationElem = document.getElementById('mute-duration');
        const reasonElem = document.getElementById('mute-reason');
        
        const duration = durationElem ? parseInt(durationElem.value) : 0;
        const reason = (reasonElem ? reasonElem.value.trim() : "") || "No reason provided";
        
        if (!orionState.currentChatId || !orionState.currentMuteTarget) return;

        const success = await applyMute(orionState.currentChatId, orionState.currentMuteTarget, duration, reason, orionState.currentChatMemberData);
        if (success) {
            closeAnimatedModal(document.getElementById('mute-modal'));
            orionState.currentMuteTarget = null;
            orionState.currentMuteTargetName = null;
        }
    };
}

const cancelMuteBtn = document.getElementById('cancel-mute-btn');

if (cancelMuteBtn) {
    cancelMuteBtn.onclick = () => {
        closeAnimatedModal(document.getElementById('mute-modal'));
    };
}

export async function removeMemberFromGroup(chatId, memberUid) {
    try {
        const updates = {};
        let targetChatIds = [chatId];

        const chatSnap = await get(ref(db, `chats/${chatId}`));
        const chatData = chatSnap.val();
        if (chatData?.groupId) {
            updates[`/groups/${chatData.groupId}/members/${memberUid}`] = null;
            updates[`/groups/${chatData.groupId}/roles/${memberUid}`] = null;
            try {
                const groupChatsSnap = await get(query(ref(db, 'chats'), orderByChild('groupId'), equalTo(chatData.groupId)));
                const ids = [];
                groupChatsSnap.forEach(cSnap => {
                    if (cSnap.key) ids.push(cSnap.key);
                });
                if (ids.length > 0) targetChatIds = ids;
            } catch (_) {}
        }

        targetChatIds.forEach(cid => {
            updates[`/members/${cid}/${memberUid}`] = null;
            updates[`/user_chats/${memberUid}/${cid}`] = null;
            updates[`/unread/${memberUid}/${cid}`] = null;
        });

        await update(ref(db), updates);
        if (chatData?.groupId) {
            await syncGroupMemberCount(chatData.groupId);
        }
        showNotification("Member removed successfully!", "success");
    } catch (err) {
        console.error("Error removing member:", err);
        showNotification("Failed to remove member", "error");
    }
}

window.liftSystemMute = async function(targetUserId, groupId = null, chatId = orionState.currentChatId) {
    if (!window.isGlobalAdmin()) {
        showNotification("Only Orion Admins can lift system mutes.", "error");
        return false;
    }
    try {
        const updates = {
            [`systemMutes/${targetUserId}`]: null
        };
        if (groupId) {
            updates[`groups/${groupId}/mutedUsers/${targetUserId}`] = null;
            updates[`groups/${groupId}/muted/${targetUserId}`] = null;
        }
        if (chatId) {
            updates[`members/${chatId}/${targetUserId}/mutedUntil`] = null;
            updates[`members/${chatId}/${targetUserId}/muteReason`] = null;
            updates[`members/${chatId}/${targetUserId}/mutedBy`] = null;
            updates[`members/${chatId}/${targetUserId}/isSystem`] = null;
            updates[`members/${chatId}/${targetUserId}/isSystemMute`] = null;
            updates[`members/${chatId}/${targetUserId}/type`] = null;
        }
        await update(ref(db), updates);
        showNotification("System mute lifted.", "success");
        return true;
    } catch (err) {
        console.error("Failed to lift system mute:", err);
        showNotification("Failed to lift system mute.", "error");
        return false;
    }
};

window.openMuteModal = async function(groupId, targetUserId, targetUsername) {
    const myUid = auth.currentUser?.uid;
    if (!myUid) return;

    let groupData = (groupId && groupId === (orionState.currentChatData?.groupId || orionState.currentChatId)) ? window.currentActiveGroupData : null;
    if (groupId) {
        try {
            const gSnap = await get(ref(db, `groups/${groupId}`));
            if (gSnap.exists()) groupData = gSnap.val();
        } catch (_) {}
    }

    const canMod = window.canModerateChat(orionState.currentChatId, orionState.currentChatData) ||
        Boolean(groupData?.roles?.[myUid] === 'admin' || groupData?.roles?.[myUid] === 'mod' || groupData?.roles?.[myUid] === 'moderator' || groupData?.creatorId === myUid);
    if (!canMod) {
        showNotification("You do not have permission to mute users here.", "error");
        return;
    }

    try {
        const uSnap = await get(ref(db, `users/${targetUserId}`));
        const uVal = uSnap.val() || {};
        if (uVal.role === 'admin' || uVal.isAdmin === true || String(uVal.isAdmin).toLowerCase() === "true") {
            showNotification("Orion Admins cannot be muted.", "error");
            return;
        }
    } catch (_) {}

    if (window.isGroupAdmin(groupData, targetUserId, { chatData: orionState.currentChatData, memberData: orionState.currentChatMemberData })) {
        showNotification("Group admins cannot be muted.", "error");
        return;
    }

    const existingGroupMute = groupData?.mutedUsers?.[targetUserId];
    if (window.isActiveMuteEntry(existingGroupMute) && window.isSystemMuteEntry(existingGroupMute) && !window.isGlobalAdmin()) {
        showNotification("System mutes can only be edited or lifted by Orion Admins.", "error");
        return;
    }
    try {
        const sysSnap = await get(ref(db, `systemMutes/${targetUserId}`));
        if (window.isActiveMuteEntry(sysSnap.val()) && !window.isGlobalAdmin()) {
            showNotification("System mutes can only be edited or lifted by Orion Admins.", "error");
            return;
        }
    } catch (_) {}

    window.Orion?.closeAllMobileOverlays?.('mute-modal');
    let modal = document.getElementById('mute-modal');
    if (modal) modal.remove();

    modal = document.createElement('div');
    modal.id = 'mute-modal';
    modal.className = 'modal modal-visible';
    modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.7);display:flex;align-items:center;justify-content:center;z-index:9999;padding:20px;backdrop-filter:blur(4px);';
    modal.innerHTML = `
        <div class="modal-content" style="background:#1e1e2a;border:1px solid rgba(255,255,255,0.1);border-radius:14px;padding:20px;max-width:340px;width:100%;color:#fff;box-shadow:0 10px 30px rgba(0,0,0,0.5);">
            <h3 style="margin:0 0 16px 0;font-size:18px;text-align:center;color:#ff4757;">Mute ${escapeHTML(targetUsername || 'User')}</h3>
            
            <label style="display:block;margin-bottom:6px;font-size:13px;opacity:0.8;">Duration</label>
            <div id="mute-duration-container" style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:16px;">
                <button type="button" class="mute-pill active" data-val="900000" style="flex:1;min-width:70px;padding:8px;background:#ff4757;color:#fff;border:none;border-radius:8px;cursor:pointer;font-size:13px;font-weight:600;">15m</button>
                <button type="button" class="mute-pill" data-val="3600000" style="flex:1;min-width:70px;padding:8px;background:rgba(255,255,255,0.1);color:#fff;border:none;border-radius:8px;cursor:pointer;font-size:13px;">1h</button>
                <button type="button" class="mute-pill" data-val="86400000" style="flex:1;min-width:70px;padding:8px;background:rgba(255,255,255,0.1);color:#fff;border:none;border-radius:8px;cursor:pointer;font-size:13px;">24h</button>
                <button type="button" class="mute-pill" data-val="604800000" style="flex:1;min-width:70px;padding:8px;background:rgba(255,255,255,0.1);color:#fff;border:none;border-radius:8px;cursor:pointer;font-size:13px;">1w</button>
                <button type="button" class="mute-pill" data-val="4102444800000" style="flex:1;min-width:70px;padding:8px;background:rgba(255,255,255,0.1);color:#fff;border:none;border-radius:8px;cursor:pointer;font-size:13px;">Perm</button>
            </div>
            <input type="hidden" id="mute-duration-val" value="900000">

            <label style="display:block;margin-bottom:6px;font-size:13px;opacity:0.8;">Reason</label>
            <input type="text" id="mute-reason" placeholder="e.g., Spamming, Toxic behavior..." autocomplete="off" style="width:100%;padding:10px;margin-bottom:20px;background:rgba(0,0,0,0.3);border:1px solid rgba(255,255,255,0.2);border-radius:8px;color:#fff;outline:none;font-size:16px;box-sizing:border-box;">

            <div style="display:flex;gap:10px;">
                <button type="button" onclick="document.getElementById('mute-modal').remove()" style="flex:1;padding:10px;border-radius:8px;border:none;background:rgba(255,255,255,0.1);color:#fff;cursor:pointer;font-weight:600;">Cancel</button>
                <button type="button" id="confirm-dynamic-mute-btn" style="flex:1;padding:10px;border-radius:8px;border:none;background:#ff4757;color:#fff;cursor:pointer;font-weight:600;">Mute User</button>
            </div>
        </div>
    `;
    document.body.appendChild(modal);
    if (window.innerWidth <= 768) {
        const card = modal.querySelector('.modal-content');
        if (card) {
            window.Orion?.ensureSheetDragHandle?.(card);
            window.Orion?.attachMobileSheetSwipeDismiss?.(card, () => modal.remove(), card);
        }
        window.Orion?.pushMobileNavState?.('mute-modal');
    }

    const confirmBtn = modal.querySelector('#confirm-dynamic-mute-btn');
    if (confirmBtn) {
        confirmBtn.onclick = () => window.confirmMute(groupId, targetUserId);
    }

    const pills = document.querySelectorAll('.mute-pill');
    pills.forEach(pill => {
        pill.onclick = function() {
            pills.forEach(p => { p.style.background = 'rgba(255,255,255,0.1)'; p.style.fontWeight = 'normal'; p.classList.remove('active'); });
            this.style.background = '#ff4757';
            this.style.fontWeight = '600';
            this.classList.add('active');
            document.getElementById('mute-duration-val').value = this.getAttribute('data-val');
        };
    });

    const reasonInput = document.getElementById('mute-reason');
    if (reasonInput) {
        reasonInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                window.confirmMute(groupId, targetUserId);
            }
        });
        reasonInput.focus();
    }
};

window.confirmMute = async function(groupId, targetUserId) {
    const durationMs = parseInt(document.getElementById('mute-duration-val').value);
    const reason = document.getElementById('mute-reason').value.trim() || "No reason provided";
    const mutedUntil = Date.now() + durationMs;

    try {
        const [uSnap, gSnap, sysSnap] = await Promise.all([
            get(ref(db, `users/${targetUserId}`)),
            groupId ? get(ref(db, `groups/${groupId}`)).catch(() => null) : Promise.resolve(null),
            get(ref(db, `systemMutes/${targetUserId}`)).catch(() => null)
        ]);
        const uVal = uSnap.val() || {};
        if (uVal.role === 'admin' || uVal.isAdmin === true || String(uVal.isAdmin).toLowerCase() === "true") {
            showNotification("Global admins cannot be muted.", "error");
            const modal = document.getElementById('mute-modal');
            if (modal) modal.remove();
            return;
        }

        const gVal = gSnap?.val() || null;
        if (window.isGroupAdmin(gVal, targetUserId, { chatData: orionState.currentChatData, memberData: orionState.currentChatMemberData })) {
            showNotification("Group admins cannot be muted.", "error");
            const modal = document.getElementById('mute-modal');
            if (modal) modal.remove();
            return;
        }

        const existingGroupMute = gVal?.mutedUsers?.[targetUserId];
        if ((window.isActiveMuteEntry(existingGroupMute) && window.isSystemMuteEntry(existingGroupMute)) ||
            window.isActiveMuteEntry(sysSnap?.val())) {
            if (!window.isGlobalAdmin()) {
                showNotification("System mutes can only be edited or lifted by Orion Admins.", "error");
                const modal = document.getElementById('mute-modal');
                if (modal) modal.remove();
                return;
            }
        }

        const mutePayload = {
            mutedUntil: mutedUntil,
            reason: reason,
            mutedBy: auth.currentUser.uid,
            timestamp: Date.now()
        };
        const muteUpdates = {
            [`groups/${groupId}/mutedUsers/${targetUserId}`]: mutePayload,
            [`groups/${groupId}/muted/${targetUserId}`]: mutePayload
        };
        await update(ref(db), muteUpdates);
        const modal = document.getElementById('mute-modal');
        if (modal) modal.remove();
        const liveBtn = document.querySelector(`#group-info-members-list .mute-toggle-btn[data-mute-uid="${CSS.escape(String(targetUserId))}"]`);
        if (liveBtn) {
            liveBtn.innerText = 'Unmute';
            liveBtn.style.background = 'rgba(239, 68, 68, 0.2)';
            liveBtn.style.color = '#f87171';
            liveBtn.style.borderColor = 'rgba(239, 68, 68, 0.4)';
        }
        showNotification("User muted successfully", "success");
    } catch (err) {
        console.error("Error muting user:", err);
        showNotification("Failed to mute user. Are you a mod?", "error");
    }
};

window.unmuteUser = async function(groupId, targetUserId, chatId = orionState.currentChatId) {
    try {
        const [gSnap, mSnap, sysSnap] = await Promise.all([
            groupId ? get(ref(db, `groups/${groupId}`)).catch(() => null) : Promise.resolve(null),
            chatId ? get(ref(db, `members/${chatId}/${targetUserId}`)).catch(() => null) : Promise.resolve(null),
            get(ref(db, `systemMutes/${targetUserId}`)).catch(() => null)
        ]);
        const gMute = gSnap?.val()?.mutedUsers?.[targetUserId];
        const mMute = mSnap?.val();
        const sysMute = sysSnap?.val();
        const hasSysMute = window.isActiveMuteEntry(sysMute) ||
            (window.isActiveMuteEntry(gMute) && window.isSystemMuteEntry(gMute)) ||
            (mMute && Number(mMute.mutedUntil) > Date.now() && window.isSystemMuteEntry(mMute));

        if (hasSysMute && !window.isGlobalAdmin()) {
            showNotification("System mutes can only be lifted by Orion Admins.", "error");
            return false;
        }

        const updates = {};
        if (groupId) {
            updates[`groups/${groupId}/mutedUsers/${targetUserId}`] = null;
            updates[`groups/${groupId}/muted/${targetUserId}`] = null;
        }
        if (chatId && mMute && (!window.isSystemMuteEntry(mMute) || window.isGlobalAdmin())) {
            updates[`members/${chatId}/${targetUserId}/mutedUntil`] = null;
            updates[`members/${chatId}/${targetUserId}/muteReason`] = null;
        }
        if (window.isGlobalAdmin() && sysMute) {
            updates[`systemMutes/${targetUserId}`] = null;
        }
        await update(ref(db), updates);
        showNotification("User unmuted", "success");
        return true;
    } catch (err) {
        console.error("Failed to unmute user:", err);
        showNotification("Failed to unmute user", "error");
        return false;
    }
};

window.toggleUserMute = async function(groupId, targetUserId, muteStatus) {
    if (muteStatus) {
        window.openMuteModal(groupId, targetUserId, "User");
    } else {
        await window.unmuteUser(groupId, targetUserId, orionState.currentChatId);
    }
};

/* ---------------- BETA TESTERS PROGRAM & PRIVATE BETA TESTS GROUP ---------------- */

let betaGroupInitInFlight = null;

export async function ensureBetaTestsGroup(myUid = auth.currentUser?.uid) {
    if (!myUid) return false;
    const isAdmin = Boolean(window.isGlobalAdmin?.());
    const isBeta = Boolean(Orion.isBetaUser?.());
    if (!isAdmin && !isBeta) return false;

    if (betaGroupInitInFlight) return betaGroupInitInFlight;
    betaGroupInitInFlight = (async () => {
        try {
            const groupRef = ref(db, `groups/${BETA_TESTS_GROUP_ID}`);
            const chatRef = ref(db, `chats/${BETA_TESTS_GROUP_ID}`);
            const [gSnap, cSnap] = await Promise.all([get(groupRef), get(chatRef)]);

            if (!gSnap.exists() || !cSnap.exists()) {
                if (!isAdmin) return false;
                const initUpdates = {};
                if (!gSnap.exists()) {
                    initUpdates[`groups/${BETA_TESTS_GROUP_ID}`] = {
                        id: BETA_TESTS_GROUP_ID,
                        name: 'Beta Tests',
                        isBetaGroup: true,
                        creatorId: myUid,
                        members: { [myUid]: true },
                        roles: { [myUid]: 'admin' },
                        memberCount: 1,
                        createdAt: serverTimestamp()
                    };
                }
                if (!cSnap.exists()) {
                    initUpdates[`chats/${BETA_TESTS_GROUP_ID}`] = {
                        id: BETA_TESTS_GROUP_ID,
                        name: 'general',
                        title: 'general',
                        groupTitle: 'Beta Tests',
                        groupId: BETA_TESTS_GROUP_ID,
                        isGroup: true,
                        isBetaGroup: true,
                        description: 'Private Orion Beta testing group — Admin & invited Beta Testers only.',
                        creatorId: myUid,
                        last_message: 'Welcome to Beta Tests!',
                        timestamp: serverTimestamp()
                    };
                }
                initUpdates[`members/${BETA_TESTS_GROUP_ID}/${myUid}`] = { role: 'admin' };
                initUpdates[`user_chats/${myUid}/${BETA_TESTS_GROUP_ID}`] = true;
                await update(ref(db), initUpdates);
                if (typeof syncGroupMemberCount === 'function') {
                    await syncGroupMemberCount(BETA_TESTS_GROUP_ID);
                }
                return true;
            }

            // Ensure current Beta/Admin user is synced into the group & chat list
            const syncUpdates = {};
            const gVal = gSnap.val() || {};
            const desiredRole = isAdmin ? 'admin' : (gVal.roles?.[myUid] || 'member');
            const [ucSnap, memSnap] = await Promise.all([
                get(ref(db, `user_chats/${myUid}/${BETA_TESTS_GROUP_ID}`)),
                get(ref(db, `members/${BETA_TESTS_GROUP_ID}/${myUid}`))
            ]);
            if (!ucSnap.exists()) {
                syncUpdates[`user_chats/${myUid}/${BETA_TESTS_GROUP_ID}`] = true;
            }
            if (!gVal.members?.[myUid]) {
                syncUpdates[`groups/${BETA_TESTS_GROUP_ID}/members/${myUid}`] = true;
            }
            if (isAdmin && gVal.roles?.[myUid] !== 'admin') {
                syncUpdates[`groups/${BETA_TESTS_GROUP_ID}/roles/${myUid}`] = 'admin';
            }
            if (!memSnap.exists() || (isAdmin && memSnap.val()?.role !== 'admin')) {
                syncUpdates[`members/${BETA_TESTS_GROUP_ID}/${myUid}`] = { role: desiredRole };
            }
            if (Object.keys(syncUpdates).length > 0) {
                await update(ref(db), syncUpdates).catch(() => {});
                if (typeof syncGroupMemberCount === 'function') {
                    syncGroupMemberCount(BETA_TESTS_GROUP_ID).catch(() => {});
                }
            }
            return true;
        } catch (err) {
            console.warn('[BetaProgram] ensureBetaTestsGroup failed:', err);
            return false;
        } finally {
            betaGroupInitInFlight = null;
        }
    })();
    return betaGroupInitInFlight;
}

async function getBetaGroupChannelIds() {
    const ids = new Set([BETA_TESTS_GROUP_ID]);
    try {
        const snap = await get(query(ref(db, 'chats'), orderByChild('groupId'), equalTo(BETA_TESTS_GROUP_ID)));
        snap.forEach(cSnap => {
            if (cSnap.key) ids.add(cSnap.key);
        });
    } catch (_) {}
    return Array.from(ids);
}

export async function inviteUserToBetaProgram(targetUser) {
    if (!window.isGlobalAdmin?.()) {
        showNotification('Only Orion Admins can invite Beta Testers.', 'error');
        return false;
    }
    const myUid = auth.currentUser?.uid;
    const targetUid = String(targetUser?.uid || '').trim();
    if (!myUid || !targetUid) return false;

    const targetUsername = String(
        targetUser.username || targetUser.displayName || targetUser.fullUsername || targetUser.email?.split('@')[0] || 'User'
    ).trim().substring(0, 32);

    try {
        await ensureBetaTestsGroup(myUid);
        const channelIds = await getBetaGroupChannelIds();
        const updates = {
            [`betaProgram/testers/${targetUid}`]: {
                uid: targetUid,
                username: targetUsername,
                invitedBy: myUid,
                addedAt: serverTimestamp()
            },
            [`groups/${BETA_TESTS_GROUP_ID}/members/${targetUid}`]: true,
            [`groups/${BETA_TESTS_GROUP_ID}/roles/${targetUid}`]: 'member'
        };

        channelIds.forEach((cid) => {
            updates[`members/${cid}/${targetUid}`] = { role: 'member' };
            updates[`user_chats/${targetUid}/${cid}`] = true;
        });

        await update(ref(db), updates);
        if (typeof syncGroupMemberCount === 'function') {
            await syncGroupMemberCount(BETA_TESTS_GROUP_ID);
        }
        showNotification(`${escapeHTML(targetUsername)} invited to Beta Testers!`, 'success');
        return true;
    } catch (err) {
        console.error('[BetaProgram] Invite failed:', err);
        showNotification('Failed to invite Beta Tester: ' + (err?.message || 'error'), 'error');
        return false;
    }
}

export async function removeUserFromBetaProgram(targetUid, targetLabel = 'User') {
    if (!window.isGlobalAdmin?.()) {
        showNotification('Only Orion Admins can remove Beta Testers.', 'error');
        return false;
    }
    const uid = String(targetUid || '').trim();
    if (!uid) return false;

    try {
        const uSnap = await get(ref(db, `users/${uid}`));
        const uVal = uSnap.val() || {};
        const targetIsAdmin = uVal.role === 'admin' || uVal.isAdmin === true || String(uVal.isAdmin).toLowerCase() === 'true';

        const channelIds = await getBetaGroupChannelIds();
        const updates = {
            [`betaProgram/testers/${uid}`]: null
        };

        if (!targetIsAdmin) {
            updates[`groups/${BETA_TESTS_GROUP_ID}/members/${uid}`] = null;
            updates[`groups/${BETA_TESTS_GROUP_ID}/roles/${uid}`] = null;
            channelIds.forEach((cid) => {
                updates[`members/${cid}/${uid}`] = null;
                updates[`user_chats/${uid}/${cid}`] = null;
                updates[`unread/${uid}/${cid}`] = null;
                updates[`mentions/${uid}/${cid}`] = null;
                updates[`voiceRooms/${cid}/participants/${uid}`] = null;
            });
        }

        await update(ref(db), updates);
        if (!targetIsAdmin && typeof syncGroupMemberCount === 'function') {
            await syncGroupMemberCount(BETA_TESTS_GROUP_ID);
        }
        showNotification(`${escapeHTML(targetLabel)} removed from Beta Testers.`, 'info');
        return true;
    } catch (err) {
        console.error('[BetaProgram] Remove failed:', err);
        showNotification('Failed to remove Beta Tester: ' + (err?.message || 'error'), 'error');
        return false;
    }
}

export function cleanupBetaTestersManager(containerEl) {
    if (!containerEl) return;
    if (typeof containerEl._betaTestersUnsub === 'function') {
        try { containerEl._betaTestersUnsub(); } catch (_) {}
        containerEl._betaTestersUnsub = null;
    }
}

export async function renderBetaTestersManager(containerEl, options = {}) {
    if (!containerEl) return;
    cleanupBetaTestersManager(containerEl);

    if (!window.isGlobalAdmin?.()) {
        containerEl.innerHTML = '';
        containerEl.style.display = 'none';
        return;
    }
    containerEl.style.display = '';

    const compact = Boolean(options.compact);
    containerEl.innerHTML = `
        <div class="beta-testers-manager ${compact ? 'is-compact' : ''}">
            <div class="beta-testers-search-wrap">
                <input type="search" class="beta-testers-search-input" placeholder="Search registered users by username..." autocomplete="off" aria-label="Search users to invite to Beta">
            </div>
            <div class="beta-testers-candidates" style="display: none;"></div>
            <div class="beta-testers-current-header">
                <span>Active Beta Testers</span>
                <span class="beta-testers-count-pill">0</span>
            </div>
            <div class="beta-testers-current-list">
                <div class="beta-testers-empty">Loading beta testers...</div>
            </div>
        </div>
    `;

    const searchInput = containerEl.querySelector('.beta-testers-search-input');
    const candidatesEl = containerEl.querySelector('.beta-testers-candidates');
    const currentListEl = containerEl.querySelector('.beta-testers-current-list');
    const countPillEl = containerEl.querySelector('.beta-testers-count-pill');

    let allUsers = Array.isArray(options.users) && options.users.length > 0
        ? options.users.slice()
        : (Array.isArray(orionState.allAdminUsers) && orionState.allAdminUsers.length > 0 ? orionState.allAdminUsers.slice() : []);
    let testersMap = {};

    const normalizeUsersMap = (rawMap) => {
        if (!rawMap || typeof rawMap !== 'object') return [];
        return Object.entries(rawMap).map(([uid, rawUser]) => {
            const u = rawUser || {};
            const fullUsername = String(u.displayName || u.username || u.name || (u.email ? u.email.split('@')[0] : 'User'));
            const isAdmin = u.role === 'admin' || u.isAdmin === true || String(u.isAdmin).toLowerCase() === 'true';
            return {
                uid,
                username: fullUsername.substring(0, 15),
                fullUsername,
                email: u.email || '',
                profilePic: u.profilePic || '',
                isAdmin
            };
        }).sort((a, b) => a.username.localeCompare(b.username));
    };

    const renderCandidates = () => {
        if (!candidatesEl || !searchInput) return;
        const q = searchInput.value.trim().toLowerCase();
        if (!q) {
            candidatesEl.style.display = 'none';
            candidatesEl.innerHTML = '';
            return;
        }
        const matches = allUsers.filter((u) => {
            if (!u || !u.uid) return false;
            if (u.isAdmin || testersMap[u.uid]) return false;
            const uname = (u.username || '').toLowerCase();
            const full = (u.fullUsername || '').toLowerCase();
            const email = (u.email || '').toLowerCase();
            return uname.includes(q) || full.includes(q) || email.includes(q);
        }).slice(0, 8);

        candidatesEl.style.display = 'flex';
        if (matches.length === 0) {
            candidatesEl.innerHTML = '<div class="beta-testers-empty">No eligible users match that search.</div>';
            return;
        }
        candidatesEl.innerHTML = '';
        matches.forEach((u) => {
            const row = document.createElement('div');
            row.className = 'beta-tester-row is-candidate';
            const pic = u.profilePic ? window.toDisplayableDriveImageUrl(u.profilePic) : '';
            const avatarHtml = pic
                ? `<img src="${escapeHTML(pic)}" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)">`
                : window.getOrionSvg('user', 14);
            row.innerHTML = `
                <div class="beta-tester-row-user">
                    <div class="beta-tester-avatar">${avatarHtml}</div>
                    <div class="beta-tester-meta">
                        <strong>${escapeHTML(u.username)}</strong>
                        <small>${escapeHTML(u.email || u.uid)}</small>
                    </div>
                </div>
                <button type="button" class="beta-invite-btn">Invite to Beta</button>
            `;
            const btn = row.querySelector('.beta-invite-btn');
            btn.onclick = async () => {
                btn.disabled = true;
                btn.textContent = 'Inviting...';
                const ok = await inviteUserToBetaProgram(u);
                if (!ok) {
                    btn.disabled = false;
                    btn.textContent = 'Invite to Beta';
                } else {
                    searchInput.value = '';
                    renderCandidates();
                }
            };
            candidatesEl.appendChild(row);
        });
        if (window.twemoji) twemoji.parse(candidatesEl);
    };

    const renderCurrentTesters = () => {
        if (!currentListEl) return;
        const entries = Object.entries(testersMap || {})
            .map(([uid, entry]) => {
                const info = entry && typeof entry === 'object' ? entry : {};
                const matchedUser = allUsers.find(u => u.uid === uid);
                return {
                    uid,
                    username: info.username || matchedUser?.username || 'Tester',
                    profilePic: matchedUser?.profilePic || '',
                    addedAt: Number(info.addedAt || 0)
                };
            })
            .sort((a, b) => (a.username || '').localeCompare(b.username || ''));

        if (countPillEl) countPillEl.textContent = String(entries.length);

        currentListEl.innerHTML = '';
        if (entries.length === 0) {
            currentListEl.innerHTML = '<div class="beta-testers-empty">No Beta Testers invited yet. Search above to invite someone.</div>';
            return;
        }
        entries.forEach((t) => {
            const row = document.createElement('div');
            row.className = 'beta-tester-row';
            const pic = t.profilePic ? window.toDisplayableDriveImageUrl(t.profilePic) : '';
            const avatarHtml = pic
                ? `<img src="${escapeHTML(pic)}" referrerpolicy="no-referrer" onerror="window.handleDriveImgError(this)">`
                : window.getOrionSvg('user', 14);
            const dateLabel = t.addedAt ? new Date(t.addedAt).toLocaleDateString() : 'Active';
            row.innerHTML = `
                <div class="beta-tester-row-user">
                    <div class="beta-tester-avatar">${avatarHtml}</div>
                    <div class="beta-tester-meta">
                        <strong>${escapeHTML(t.username)}</strong>
                        <small>Invited · ${escapeHTML(dateLabel)}</small>
                    </div>
                </div>
                <button type="button" class="beta-remove-btn">Remove</button>
            `;
            const btn = row.querySelector('.beta-remove-btn');
            btn.onclick = async () => {
                btn.disabled = true;
                btn.textContent = 'Removing...';
                const ok = await removeUserFromBetaProgram(t.uid, t.username);
                if (!ok) {
                    btn.disabled = false;
                    btn.textContent = 'Remove';
                }
            };
            currentListEl.appendChild(row);
        });
        if (window.twemoji) twemoji.parse(currentListEl);
    };

    if (searchInput) {
        searchInput.oninput = () => renderCandidates();
    }

    if (allUsers.length === 0) {
        get(ref(db, 'users')).then((snap) => {
            allUsers = normalizeUsersMap(snap.val());
            if (!Array.isArray(orionState.allAdminUsers) || orionState.allAdminUsers.length === 0) {
                orionState.allAdminUsers = allUsers.map(u => ({ ...u, type: u.isAdmin ? 'Premium' : 'Basic' }));
            }
            renderCandidates();
            renderCurrentTesters();
        }).catch(() => {});
    }

    const unsub = onValue(ref(db, 'betaProgram/testers'), (snap) => {
        testersMap = snap.val() || {};
        renderCandidates();
        renderCurrentTesters();
    }, (err) => {
        console.warn('[BetaProgram] Failed loading testers:', err);
        if (currentListEl) {
            currentListEl.innerHTML = '<div class="beta-testers-empty">Could not load Beta Testers.</div>';
        }
    });

    containerEl._betaTestersUnsub = unsub;
}

window.ensureBetaTestsGroup = ensureBetaTestsGroup;
window.inviteUserToBetaProgram = inviteUserToBetaProgram;
window.removeUserFromBetaProgram = removeUserFromBetaProgram;
window.renderBetaTestersManager = renderBetaTestersManager;
window.cleanupBetaTestersManager = cleanupBetaTestersManager;

/* =====================================================================
   DISCORD-STYLE ROLES, PRESETS, PERMISSIONS, WARNINGS & BANS SYSTEM
   ===================================================================== */

export const ORION_PERMISSION_CATEGORIES = [
    {
        id: 'general',
        title: 'General',
        perms: [
            { key: 'coAdmin', label: 'Co-Admin', desc: 'Can edit group info, manage invites, pin/delete messages, and moderate regular members.' },
            { key: 'manage_group', label: 'Manage Group', desc: 'Edit group name, icon, description, and settings.' },
            { key: 'manage_channels', label: 'Manage Channels', desc: 'Create, edit, and delete text channels.' },
            { key: 'manage_roles', label: 'Manage Roles', desc: 'Create, edit, reorder, and assign lower-ranked roles.' },
            { key: 'create_invites', label: 'Create Invites', desc: 'Generate and share group invite links.' },
            { key: 'view_audit_log', label: 'View Audit Log', desc: 'Review moderation history, bans, and warnings.' }
        ]
    },
    {
        id: 'moderation',
        title: 'Moderation',
        perms: [
            { key: 'warn_members', label: 'Warn Members', desc: 'Issue and clear formal member warnings.' },
            { key: 'mute_members', label: 'Mute Members', desc: 'Temporarily mute lower-ranked members.' },
            { key: 'kick_members', label: 'Kick Members', desc: 'Remove members from the group (can rejoin via invite).' },
            { key: 'ban_members', label: 'Ban Members', desc: 'Ban members from channels or the entire group.' },
            { key: 'manage_messages', label: 'Manage Messages', desc: 'Delete messages sent by other members.' },
            { key: 'pin_messages', label: 'Pin Messages', desc: 'Pin and unpin messages inside channels.' },
            { key: 'manage_slowmode', label: 'Manage Slowmode', desc: 'Change per-channel slowmode timers.' }
        ]
    },
    {
        id: 'chat',
        title: 'Chat & Media',
        perms: [
            { key: 'send_messages', label: 'Send Messages', desc: 'Post text messages inside group channels.' },
            { key: 'attach_media', label: 'Attach Media', desc: 'Upload images, videos, and files.' },
            { key: 'add_reactions', label: 'Add Reactions', desc: 'React to messages with emojis and stickers.' },
            { key: 'mention_everyone', label: 'Mention Everyone', desc: 'Use @everyone to notify all members.' },
            { key: 'bypass_slowmode', label: 'Bypass Slowmode', desc: 'Send messages without slowmode cooldowns.' }
        ]
    },
    {
        id: 'voice',
        title: 'Voice & Games',
        perms: [
            { key: 'connect_voice', label: 'Connect to Voice', desc: 'Join voice channels in this group.' },
            { key: 'speak_voice', label: 'Speak in Voice', desc: 'Transmit microphone audio in voice calls.' },
            { key: 'mute_voice_others', label: 'Mute Others in Voice', desc: 'Server-mute lower-ranked users in voice.' },
            { key: 'manage_voice_channels', label: 'Manage Voice Channels', desc: 'Create and remove voice channels.' },
            { key: 'host_games', label: 'Host Games', desc: 'Start and manage mini-game lobbies.' }
        ]
    }
];

export const ORION_ALL_PERM_KEYS = ORION_PERMISSION_CATEGORIES.flatMap(c => c.perms.map(p => p.key));

const ALL_TRUE_PERMS = Object.fromEntries(ORION_ALL_PERM_KEYS.map(k => [k, true]));
const RESTRICTED_FALSE_KEYS = new Set([
    'send_messages', 'attach_media', 'add_reactions', 'mention_everyone',
    'connect_voice', 'speak_voice', 'host_games'
]);
const DEFAULT_MEMBER_PERMS = {
    send_messages: true,
    attach_media: true,
    add_reactions: true,
    connect_voice: true,
    speak_voice: true,
    create_invites: true,
    host_games: true
};

export const ORION_ROLE_PRESETS = [
    {
        id: 'co_admin',
        name: 'Co-Admin',
        color: '#ff4d6d',
        icon: '👑',
        position: 90,
        hoist: true,
        desc: 'Full permissions across the entire group.',
        permissions: { ...ALL_TRUE_PERMS }
    },
    {
        id: 'moderator',
        name: 'Moderator',
        color: '#38ef7d',
        icon: '🛡️',
        position: 70,
        hoist: true,
        desc: 'Warnings, mutes, kicks, bans, message & voice moderation.',
        permissions: {
            ...DEFAULT_MEMBER_PERMS,
            warn_members: true,
            mute_members: true,
            kick_members: true,
            ban_members: true,
            manage_messages: true,
            pin_messages: true,
            manage_slowmode: true,
            mute_voice_others: true
        }
    },
    {
        id: 'helper',
        name: 'Helper / Jr. Mod',
        color: '#38bdf8',
        icon: '⚡',
        position: 50,
        hoist: true,
        desc: 'Warnings, mutes, message cleanup, pins & game hosting.',
        permissions: {
            ...DEFAULT_MEMBER_PERMS,
            warn_members: true,
            mute_members: true,
            manage_messages: true,
            pin_messages: true,
            host_games: true
        }
    },
    {
        id: 'game_host',
        name: 'Game / Event Host',
        color: '#a855f7',
        icon: '🎮',
        position: 40,
        hoist: true,
        desc: 'Host games, pin messages, manage voice & @everyone.',
        permissions: {
            ...DEFAULT_MEMBER_PERMS,
            host_games: true,
            pin_messages: true,
            manage_voice_channels: true,
            mention_everyone: true
        }
    },
    {
        id: 'vip',
        name: 'VIP / Trusted',
        color: '#ffd700',
        icon: '⭐',
        position: 30,
        hoist: true,
        desc: 'Hoisted VIP badge, bypass slowmode & manage voice channels.',
        permissions: {
            ...DEFAULT_MEMBER_PERMS,
            bypass_slowmode: true,
            attach_media: true,
            add_reactions: true,
            manage_voice_channels: true
        }
    },
    {
        id: 'muted',
        name: 'Muted',
        color: '#64748b',
        icon: '🔇',
        position: 8,
        hoist: false,
        desc: 'Blocks sending messages, media, reactions, @everyone, voice & games.',
        permissions: {
            send_messages: false,
            attach_media: false,
            add_reactions: false,
            mention_everyone: false,
            speak_voice: false,
            host_games: false
        }
    },
    {
        id: 'restricted',
        name: 'Restricted',
        color: '#64748b',
        icon: '🔒',
        position: 5,
        hoist: false,
        desc: 'Disables sending, media, reactions & voice access.',
        permissions: Object.fromEntries(ORION_ALL_PERM_KEYS.map(k => [k, false]))
    },
    {
        id: 'custom',
        name: 'Custom Role',
        color: '#94a3b8',
        icon: '',
        position: 20,
        hoist: false,
        desc: 'Start with a blank slate and customize freely.',
        permissions: {}
    }
];

const ROLE_COLOR_SWATCHES = ['#ff4d6d', '#f97316', '#ffd700', '#38ef7d', '#14b8a6', '#38bdf8', '#6366f1', '#a855f7', '#ec4899', '#94a3b8'];

// Live caches for instant sync permission, role, and ban lookups
const groupRolesCache = new Map();       // groupId -> { roles: {roleId: defObj}, memberRoles: {uid: {roleId: true}}, legacyRoles: {uid: 'admin'|'mod'}, groupMeta: {} }
const groupBansCache = new Map();        // groupId -> { bans: {uid: banObj}, channelBans: {channelId: {uid: banObj}} }
const groupWarningsCache = new Map();    // groupId -> { uid: { warnId: warnObj } }
const groupCacheUnsubs = new Map();      // groupId -> [unsubFns]

function extractRoleDefinitions(rawRoles) {
    const defs = {};
    const legacy = {};
    if (!rawRoles || typeof rawRoles !== 'object') return { defs, legacy };
    for (const [key, val] of Object.entries(rawRoles)) {
        if (val && typeof val === 'object' && val.name) {
            defs[key] = {
                id: val.id || key,
                name: String(val.name),
                color: String(val.color || '#94a3b8'),
                icon: String(val.icon || ''),
                position: Number.isFinite(Number(val.position)) ? Number(val.position) : 10,
                hoist: Boolean(val.hoist),
                preset: String(val.preset || 'custom'),
                permissions: (val.permissions && typeof val.permissions === 'object') ? { ...val.permissions } : {}
            };
        } else if (typeof val === 'string') {
            legacy[key] = val.trim().toLowerCase();
        }
    }
    return { defs, legacy };
}

export function isActiveBanEntry(banEntry, now = Date.now()) {
    if (!banEntry || typeof banEntry !== 'object') return false;
    const exp = Number(banEntry.expiresAt || 0);
    if (!exp || exp <= 0) return true; // permanent
    return exp > now;
}

export function getMemberRoleObjects(groupId, uid, groupDataOverride = null) {
    if (!groupId || !uid) return [];
    const cached = groupRolesCache.get(groupId);
    const sourceRoles = groupDataOverride?.roles ?? cached?.rawRoles;
    const sourceMemberRoles = groupDataOverride?.memberRoles ?? cached?.memberRoles;
    const { defs } = extractRoleDefinitions(sourceRoles);
    const assignedMap = sourceMemberRoles?.[uid];
    if (!assignedMap || typeof assignedMap !== 'object') return [];
    return Object.keys(assignedMap)
        .filter((rid) => Boolean(assignedMap[rid]) && defs[rid])
        .map((rid) => defs[rid])
        .sort((a, b) => (b.position || 0) - (a.position || 0));
}

export function getMemberHighestRole(groupId, uid, groupDataOverride = null) {
    const roles = getMemberRoleObjects(groupId, uid, groupDataOverride);
    return roles.length > 0 ? roles[0] : null;
}

export function getMemberRolePosition(groupId, uid, groupDataOverride = null) {
    if (!uid) return -1;
    const cached = groupRolesCache.get(groupId);
    const meta = groupDataOverride || cached?.groupMeta || (orionState.currentChatData?.groupId === groupId ? orionState.currentChatData : null);
    if (uid === auth.currentUser?.uid && window.isGlobalAdmin()) return 10000;
    if (window.globalAdminUids?.has?.(uid)) return 10000;
    if (meta && (meta.creatorId === uid || meta.owner === uid || meta.createdBy === uid)) return 999;

    const roles = getMemberRoleObjects(groupId, uid, groupDataOverride);
    let maxPos = roles.length > 0 ? Number(roles[0].position || 0) : 0;

    // Legacy fallback positions
    const legacyRole = (groupDataOverride?.roles && typeof groupDataOverride.roles[uid] === 'string'
        ? groupDataOverride.roles[uid]
        : cached?.legacyRoles?.[uid]) ||
        orionState.currentChatMemberData?.[uid]?.role ||
        meta?.members?.[uid]?.role || '';
    const lr = String(legacyRole).trim().toLowerCase();
    if (lr === 'admin' || lr === 'owner') maxPos = Math.max(maxPos, 95);
    else if (lr === 'mod' || lr === 'moderator') maxPos = Math.max(maxPos, 70);
    return maxPos;
}

export function hasGroupPerm(groupId, permKey, uid = auth.currentUser?.uid) {
    if (!uid || !permKey) return false;
    // 1. Global Orion Admin & Group Creator always return true
    if (uid === auth.currentUser?.uid && window.isGlobalAdmin()) return true;
    if (window.globalAdminUids?.has?.(uid)) return true;

    const cached = groupRolesCache.get(groupId);
    const meta = cached?.groupMeta ||
        (window.currentActiveGroupData?.id === groupId ? window.currentActiveGroupData : null) ||
        (orionState.currentChatData?.groupId === groupId ? orionState.currentChatData : null) ||
        (orionState.currentChatId === groupId ? orionState.currentChatData : null);

    if (meta && (meta.creatorId === uid || meta.owner === uid || meta.createdBy === uid)) {
        return true;
    }

    // 2. Check assigned Discord-style roles
    const assignedRoles = getMemberRoleObjects(groupId, uid);
    if (assignedRoles.length > 0) {
        for (const role of assignedRoles) {
            if (role.permissions?.[permKey] === true) return true;
        }
        // If member has a Restricted-style role explicitly denying this key, block it
        const explicitlyDenied = assignedRoles.some((r) => r.permissions?.[permKey] === false);
        if (explicitlyDenied && RESTRICTED_FALSE_KEYS.has(permKey)) {
            return false;
        }
    }

    // 3. Legacy admin / mod fallback so existing groups never lose access
    const legacyRole = cached?.legacyRoles?.[uid] ||
        (window.currentActiveGroupData?.roles && typeof window.currentActiveGroupData.roles[uid] === 'string'
            ? window.currentActiveGroupData.roles[uid]
            : '') ||
        orionState.currentChatMemberData?.[uid]?.role ||
        meta?.members?.[uid]?.role || '';
    const lr = String(legacyRole).trim().toLowerCase();
    if (lr === 'admin' || lr === 'owner' || meta?.admins?.[uid]) return true;
    if (lr === 'mod' || lr === 'moderator') {
        const modPerms = new Set([
            'warn_members', 'mute_members', 'kick_members', 'ban_members',
            'manage_messages', 'pin_messages', 'manage_slowmode', 'mute_voice_others',
            'manage_channels', 'manage_voice_channels', 'create_invites', 'host_games',
            'send_messages', 'attach_media', 'add_reactions', 'connect_voice', 'speak_voice', 'bypass_slowmode'
        ]);
        if (modPerms.has(permKey)) return true;
    }

    // Default baseline for standard members on basic chat/voice keys
    return Boolean(DEFAULT_MEMBER_PERMS[permKey]);
}

export function canModerateTarget(groupId, targetUid, actorUid = auth.currentUser?.uid) {
    if (!actorUid || !targetUid || actorUid === targetUid) return false;
    if (actorUid === auth.currentUser?.uid && window.isGlobalAdmin()) return true;
    if (window.globalAdminUids?.has?.(targetUid)) return false;
    const actorPos = getMemberRolePosition(groupId, actorUid);
    const targetPos = getMemberRolePosition(groupId, targetUid);
    return actorPos > targetPos;
}

export function getUserBanForChannel(groupId, channelId = null, uid = auth.currentUser?.uid) {
    if (!groupId || !uid) return null;
    if (uid === auth.currentUser?.uid && window.isGlobalAdmin()) return null;
    const cached = groupBansCache.get(groupId);
    if (!cached) return null;
    const gBan = cached.bans?.[uid];
    if (isActiveBanEntry(gBan)) {
        return { ...gBan, scope: 'group', groupId };
    }
    if (channelId) {
        const cBan = cached.channelBans?.[channelId]?.[uid];
        if (isActiveBanEntry(cBan)) {
            return { ...cBan, scope: 'channel', groupId, channelId };
        }
    }
    return null;
}

export function applyBannedVisualsToSidebar() {
    const myUid = auth.currentUser?.uid;
    if (!myUid) return;
    document.querySelectorAll('[data-chat-id]').forEach((el) => {
        const cid = el.getAttribute('data-chat-id');
        if (!cid) return;
        const cData = allChatsStore.get(cid);
        const gid = el.getAttribute('data-group-id') || cData?.groupId || cid;
        const ban = getUserBanForChannel(gid, cid, myUid);
        const isBanned = Boolean(ban);
        el.classList.toggle('is-banned-blocked', isBanned);
        if (isBanned) {
            el.setAttribute('aria-disabled', 'true');
            el.setAttribute('title', `Access Blocked — ${ban.reason || 'Banned'}`);
            if (!el.querySelector('.orion-ban-lock-icon')) {
                const icon = document.createElement('span');
                icon.className = 'orion-ban-lock-icon';
                icon.textContent = '🚫';
                icon.title = `Banned: ${ban.reason || 'No reason provided'}`;
                el.appendChild(icon);
            }
        } else {
            el.removeAttribute('aria-disabled');
            el.querySelector('.orion-ban-lock-icon')?.remove();
        }
    });
}

export function showBannedChannelNotice(channelName, banObj) {
    const reason = banObj?.reason ? String(banObj.reason) : 'No reason specified';
    const gName = (banObj?.groupId && allChatsStore.get(banObj.groupId)?.groupTitle) || allChatsStore.get(banObj?.groupId)?.title || '';
    const label = banObj?.scope === 'group'
        ? (gName || channelName || 'this group')
        : (channelName ? `#${channelName}` : 'this channel');
    showNotification(`🚫 You are banned from ${label}. Reason: ${reason}`, 'error');
}

export function watchGroupRolesAndBans(groupId) {
    if (!groupId || groupCacheUnsubs.has(groupId)) return;
    const unsubs = [];
    const ensureRolesEntry = () => {
        if (!groupRolesCache.has(groupId)) {
            groupRolesCache.set(groupId, { rawRoles: {}, defs: {}, legacyRoles: {}, memberRoles: {}, groupMeta: {} });
        }
        return groupRolesCache.get(groupId);
    };
    const ensureBansEntry = () => {
        if (!groupBansCache.has(groupId)) {
            groupBansCache.set(groupId, { bans: {}, channelBans: {} });
        }
        return groupBansCache.get(groupId);
    };

    unsubs.push(onValue(ref(db, `groups/${groupId}/roles`), (snap) => {
        const entry = ensureRolesEntry();
        const raw = snap.val() || {};
        entry.rawRoles = raw;
        const { defs, legacy } = extractRoleDefinitions(raw);
        entry.defs = defs;
        entry.legacyRoles = legacy;
    }, () => {}));

    unsubs.push(onValue(ref(db, `groups/${groupId}/memberRoles`), (snap) => {
        const entry = ensureRolesEntry();
        entry.memberRoles = snap.val() || {};
    }, () => {}));

    unsubs.push(onValue(ref(db, `groups/${groupId}/creatorId`), (snap) => {
        const entry = ensureRolesEntry();
        entry.groupMeta = { ...(entry.groupMeta || {}), creatorId: snap.val() || null };
    }, () => {}));

    unsubs.push(onValue(ref(db, `groups/${groupId}/bans`), (snap) => {
        const entry = ensureBansEntry();
        entry.bans = snap.val() || {};
        applyBannedVisualsToSidebar();
        checkKickActiveUserOutIfBanned(groupId);
    }, () => {}));

    unsubs.push(onValue(ref(db, `groups/${groupId}/channelBans`), (snap) => {
        const entry = ensureBansEntry();
        entry.channelBans = snap.val() || {};
        applyBannedVisualsToSidebar();
        checkKickActiveUserOutIfBanned(groupId);
    }, () => {}));

    groupCacheUnsubs.set(groupId, unsubs);
}

function checkKickActiveUserOutIfBanned(groupId) {
    const myUid = auth.currentUser?.uid;
    const curChatId = orionState.currentChatId;
    if (!myUid || !curChatId) return;
    const curChat = orionState.currentChatData || allChatsStore.get(curChatId);
    const curGid = curChat?.groupId || curChatId;
    if (curGid !== groupId) return;
    const activeBan = getUserBanForChannel(groupId, curChatId, myUid);
    if (!activeBan) return;

    const chName = curChat?.channelName || curChat?.title || 'this channel';
    showBannedChannelNotice(chName, activeBan);

    // Find an accessible fallback channel in another group or clear active view
    let fallbackChatId = null;
    for (const [cid, cd] of allChatsStore.entries()) {
        if (cid === curChatId) continue;
        const fg = cd?.groupId || cid;
        if (!getUserBanForChannel(fg, cid, myUid)) {
            fallbackChatId = cid;
            break;
        }
    }
    if (fallbackChatId && typeof Orion.fn.openChat === 'function') {
        Orion.fn.openChat(fallbackChatId);
    } else {
        const msgEl = document.getElementById('messages-container');
        if (msgEl) msgEl.innerHTML = '';
        const titleEl = document.getElementById('chat-title-text');
        if (titleEl) titleEl.textContent = 'Access Blocked';
    }
}

export async function issueMemberWarning(groupId, targetUid, reason) {
    const myUid = auth.currentUser?.uid;
    if (!myUid || !groupId || !targetUid) return false;
    if (!hasGroupPerm(groupId, 'warn_members', myUid)) {
        showNotification('You do not have permission to warn members.', 'error');
        return false;
    }
    if (!canModerateTarget(groupId, targetUid, myUid)) {
        showNotification('You can only warn members with a strictly lower role rank.', 'error');
        return false;
    }
    const cleanReason = String(reason || 'Rule violation').trim().slice(0, 240);
    const myName = getDisplayName(window.currentUserData || {}) || 'Moderator';
    const warnRef = push(ref(db, `groups/${groupId}/warnings/${targetUid}`));
    await set(warnRef, {
        id: warnRef.key,
        reason: cleanReason,
        byUid: myUid,
        byName: myName,
        timestamp: Date.now()
    });

    // Notify inside current group channel
    const targetName = window.currentChatMemberNames?.get?.(targetUid) || 'Member';
    const msgBase = getChatMessagesBasePath(orionState.currentChatId || groupId, myUid);
    if (msgBase) {
        push(ref(db, msgBase)).then((r) => set(r, {
            sender_id: 'system',
            sender_name: 'Moderation',
            text: `⚠️ **${targetName}** received a formal warning from **${myName}** — Reason: ${cleanReason}`,
            createdAt: serverTimestamp(),
            timestamp: Date.now()
        })).catch(() => {});
    }
    showNotification(`Warning issued to ${targetName}.`, 'success');
    return true;
}

export async function clearMemberWarning(groupId, targetUid, warnId) {
    const myUid = auth.currentUser?.uid;
    if (!myUid || !groupId || !targetUid || !warnId) return false;
    if (!hasGroupPerm(groupId, 'warn_members', myUid)) {
        showNotification('You do not have permission to clear warnings.', 'error');
        return false;
    }
    await remove(ref(db, `groups/${groupId}/warnings/${targetUid}/${warnId}`));
    showNotification('Warning cleared.', 'success');
    return true;
}

export async function getMemberWarnings(groupId, targetUid) {
    if (!groupId || !targetUid) return [];
    const snap = await get(ref(db, `groups/${groupId}/warnings/${targetUid}`));
    const raw = snap.val() || {};
    return Object.entries(raw)
        .map(([id, w]) => ({ id, ...(w || {}) }))
        .sort((a, b) => Number(b.timestamp || 0) - Number(a.timestamp || 0));
}

export async function banMemberFromScope({ groupId, channelId = null, targetUid, targetName = 'Member', reason = '', durationMs = 0 }) {
    const myUid = auth.currentUser?.uid;
    if (!myUid || !groupId || !targetUid) return false;
    if (!hasGroupPerm(groupId, 'ban_members', myUid)) {
        showNotification('You do not have permission to ban members.', 'error');
        return false;
    }
    if (!canModerateTarget(groupId, targetUid, myUid)) {
        showNotification('You can only ban members with a strictly lower role rank.', 'error');
        return false;
    }
    const cleanReason = String(reason || 'Banned by moderator').trim().slice(0, 240);
    const myName = getDisplayName(window.currentUserData || {}) || 'Moderator';
    const now = Date.now();
    const payload = {
        uid: targetUid,
        name: targetName,
        reason: cleanReason,
        byUid: myUid,
        byName: myName,
        timestamp: now,
        expiresAt: durationMs > 0 ? (now + durationMs) : 0
    };
    const path = channelId
        ? `groups/${groupId}/channelBans/${channelId}/${targetUid}`
        : `groups/${groupId}/bans/${targetUid}`;
    await set(ref(db, path), payload);

    const scopeLabel = channelId ? `#${allChatsStore.get(channelId)?.channelName || 'channel'}` : 'the group';
    const msgBase = getChatMessagesBasePath(channelId || orionState.currentChatId || groupId, myUid);
    if (msgBase) {
        push(ref(db, msgBase)).then((r) => set(r, {
            sender_id: 'system',
            sender_name: 'Moderation',
            text: `🚫 **${targetName}** was banned from ${scopeLabel} by **${myName}** — Reason: ${cleanReason}`,
            createdAt: serverTimestamp(),
            timestamp: now
        })).catch(() => {});
    }
    showNotification(`Banned ${targetName} from ${scopeLabel}.`, 'success');
    return true;
}

export async function unbanMemberFromScope(groupId, targetUid, channelId = null) {
    const myUid = auth.currentUser?.uid;
    if (!myUid || !groupId || !targetUid) return false;
    if (!hasGroupPerm(groupId, 'ban_members', myUid)) {
        showNotification('You do not have permission to unban members.', 'error');
        return false;
    }
    const path = channelId
        ? `groups/${groupId}/channelBans/${channelId}/${targetUid}`
        : `groups/${groupId}/bans/${targetUid}`;
    await remove(ref(db, path));
    showNotification('Member unbanned.', 'success');
    return true;
}

function createOrionOverlayModal(id, title, bodyHtml, extraClass = '') {
    document.getElementById(id)?.remove();
    const backdrop = document.createElement('div');
    backdrop.id = id;
    backdrop.className = `orion-mod-modal-backdrop ${extraClass}`.trim();
    backdrop.innerHTML = `
        <div class="orion-mod-modal-card" role="dialog" aria-modal="true">
            <div class="orion-mod-modal-head">
                <h3>${escapeHTML(title)}</h3>
                <button type="button" class="orion-mod-close-btn" aria-label="Close">×</button>
            </div>
            <div class="orion-mod-modal-body">${bodyHtml}</div>
        </div>
    `;
    document.body.appendChild(backdrop);
    const close = () => backdrop.remove();
    backdrop.querySelector('.orion-mod-close-btn')?.addEventListener('click', close);
    backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) close();
    });
    return { backdrop, close };
}

export function openWarnModal(groupId, targetUid, targetName = 'Member') {
    if (!groupId || !targetUid) return;
    const presets = ['Spam', 'Disrespect', 'Off-topic', 'Inappropriate Content', 'Ignoring Moderators'];
    const { backdrop, close } = createOrionOverlayModal(
        'orion-warn-modal',
        `Warn ${targetName}`,
        `
            <p class="orion-mod-sub">Select a preset reason or enter a custom warning message:</p>
            <div class="orion-preset-pills">
                ${presets.map((p) => `<button type="button" class="orion-preset-pill" data-warn-preset="${escapeHTML(p)}">${escapeHTML(p)}</button>`).join('')}
            </div>
            <textarea id="orion-warn-reason-input" class="orion-mod-textarea" rows="3" placeholder="Warning reason..."></textarea>
            <div class="orion-mod-actions">
                <button type="button" class="glass-btn-secondary" id="orion-warn-cancel-btn">Cancel</button>
                <button type="button" class="glass-btn-primary orion-btn-warn" id="orion-warn-submit-btn">Issue Warning</button>
            </div>
        `
    );
    const input = backdrop.querySelector('#orion-warn-reason-input');
    backdrop.querySelectorAll('[data-warn-preset]').forEach((btn) => {
        btn.addEventListener('click', () => {
            if (input) input.value = btn.dataset.warnPreset;
            backdrop.querySelectorAll('[data-warn-preset]').forEach((b) => b.classList.remove('active'));
            btn.classList.add('active');
        });
    });
    backdrop.querySelector('#orion-warn-cancel-btn')?.addEventListener('click', close);
    backdrop.querySelector('#orion-warn-submit-btn')?.addEventListener('click', async () => {
        const ok = await issueMemberWarning(groupId, targetUid, input?.value || 'Rule violation');
        if (ok) close();
    });
}

export async function openBanModal(groupId, targetUid, targetName = 'Member', defaultChannelId = null) {
    if (!groupId || !targetUid) return;
    // Collect channels belonging to this group
    const channels = [];
    for (const [cid, cd] of allChatsStore.entries()) {
        if (cd && (cd.groupId === groupId || cid === groupId)) {
            channels.push({ id: cid, name: cd.channelName || cd.title || 'general' });
        }
    }
    const { backdrop, close } = createOrionOverlayModal(
        'orion-ban-modal',
        `Ban ${targetName}`,
        `
            <label class="orion-mod-label">Ban Scope</label>
            <select id="orion-ban-scope" class="orion-mod-select">
                <option value="__group__">Entire Group (all channels)</option>
                ${channels.map((ch) => `<option value="${escapeHTML(ch.id)}" ${ch.id === defaultChannelId ? 'selected' : ''}>#${escapeHTML(ch.name)}</option>`).join('')}
            </select>
            <label class="orion-mod-label">Duration</label>
            <select id="orion-ban-duration" class="orion-mod-select">
                <option value="0">Permanent</option>
                <option value="3600000">1 Hour</option>
                <option value="86400000">24 Hours</option>
                <option value="604800000">7 Days</option>
                <option value="2592000000">30 Days</option>
            </select>
            <label class="orion-mod-label">Reason</label>
            <textarea id="orion-ban-reason-input" class="orion-mod-textarea" rows="3" placeholder="Explain why this user is banned..."></textarea>
            <div class="orion-mod-actions">
                <button type="button" class="glass-btn-secondary" id="orion-ban-cancel-btn">Cancel</button>
                <button type="button" class="glass-btn-primary orion-btn-danger" id="orion-ban-submit-btn">Ban User</button>
            </div>
        `
    );
    backdrop.querySelector('#orion-ban-cancel-btn')?.addEventListener('click', close);
    backdrop.querySelector('#orion-ban-submit-btn')?.addEventListener('click', async () => {
        const scopeVal = backdrop.querySelector('#orion-ban-scope')?.value || '__group__';
        const durationMs = Number(backdrop.querySelector('#orion-ban-duration')?.value || 0);
        const reason = backdrop.querySelector('#orion-ban-reason-input')?.value || '';
        const ok = await banMemberFromScope({
            groupId,
            channelId: scopeVal === '__group__' ? null : scopeVal,
            targetUid,
            targetName,
            reason,
            durationMs
        });
        if (ok) close();
    });
}

export function isAdminRole(role) {
    if (!role || typeof role !== 'object') return false;
    if (role.preset === 'co_admin' || role.id === 'co_admin') return true;
    const perms = role.permissions || {};
    return Boolean(perms.manage_group || perms.manage_roles);
}

export function isGroupCreatorOrGlobalAdmin(groupId, uid = auth.currentUser?.uid) {
    if (!uid) return false;
    if (typeof window.isGlobalAdmin === 'function' && window.isGlobalAdmin()) return true;
    const chat = allChatsStore.get(groupId);
    const creator = chat?.creatorId || chat?.owner || chat?.createdBy || null;
    if (creator && creator === uid) return true;
    return false;
}

export async function openGroupRolesModal(groupId, initialTab = 'roles') {
    if (!groupId) return;
    watchGroupRolesAndBans(groupId);
    const myUid = auth.currentUser?.uid;
    const isCreatorOrGlobal = isGroupCreatorOrGlobalAdmin(groupId, myUid);
    const canManageRoles = hasGroupPerm(groupId, 'manage_roles', myUid);
    const canManageBans = hasGroupPerm(groupId, 'ban_members', myUid);

    let activeTopTab = initialTab === 'bans' ? 'bans' : 'roles';
    let activeRoleTab = 'display'; // 'display' | 'permissions' | 'members'
    let selectedRoleId = null;
    let memberSearch = '';

    const [rolesSnap, memberRolesSnap, membersSnap, bansSnap, chBansSnap] = await Promise.all([
        get(ref(db, `groups/${groupId}/roles`)),
        get(ref(db, `groups/${groupId}/memberRoles`)),
        get(ref(db, `groups/${groupId}/members`)),
        get(ref(db, `groups/${groupId}/bans`)),
        get(ref(db, `groups/${groupId}/channelBans`))
    ]);

    let { defs: roleDefs } = extractRoleDefinitions(rolesSnap.val() || {});
    let memberRoles = memberRolesSnap.val() || {};
    const groupMembersRaw = membersSnap.val() || {};
    const memberUids = Object.keys(groupMembersRaw);
    const memberProfiles = {};
    await Promise.all(memberUids.map(async (uid) => {
        const cached = window.orionUserProfileCache?.get?.(uid);
        if (cached) {
            memberProfiles[uid] = cached;
            return;
        }
        try {
            const us = await get(ref(db, `users/${uid}`));
            memberProfiles[uid] = us.val() || { username: currentChatMemberNames?.get?.(uid) || 'Member' };
        } catch (_) {
            memberProfiles[uid] = { username: 'Member' };
        }
    }));

    let bansMap = bansSnap.val() || {};
    let chBansMap = chBansSnap.val() || {};

    const getSortedRoles = () => Object.values(roleDefs).sort((a, b) => (b.position || 0) - (a.position || 0));
    const countMembersInRole = (rid) => Object.values(memberRoles).filter((m) => Boolean(m?.[rid])).length;

    const { backdrop, close } = createOrionOverlayModal(
        'orion-roles-modal',
        'Roles & Moderation',
        `<div id="orion-roles-modal-root" class="orion-roles-root"></div>`,
        'orion-roles-modal-wrap'
    );
    const root = backdrop.querySelector('#orion-roles-modal-root');

    const saveRole = async (roleObj) => {
        if (!canManageRoles) return;
        if (isAdminRole(roleObj) && !isCreatorOrGlobal) {
            showNotification('Only the Group Creator can manage admin-power roles.', 'error');
            return;
        }
        roleDefs[roleObj.id] = roleObj;
        await set(ref(db, `groups/${groupId}/roles/${roleObj.id}`), roleObj);
    };

    const showPresetPicker = () => {
        if (!canManageRoles) return;
        const { backdrop: pBack, close: pClose } = createOrionOverlayModal(
            'orion-role-preset-modal',
            'Choose a Role Preset',
            `
                <p class="orion-mod-sub">Pick a 1-click preset. You can customize every setting and permission afterwards.</p>
                <div class="orion-role-preset-grid">
                    ${ORION_ROLE_PRESETS.filter((pr) => isCreatorOrGlobal || pr.id !== 'co_admin').map((pr) => `
                        <button type="button" class="orion-role-preset-card" data-preset-id="${pr.id}">
                            <span class="orion-rp-dot" style="background:${pr.color};">${escapeHTML(pr.icon || '●')}</span>
                            <div class="orion-rp-meta">
                                <strong>${escapeHTML(pr.name)}</strong>
                                <span>${escapeHTML(pr.desc)}</span>
                            </div>
                        </button>
                    `).join('')}
                </div>
            `
        );
        pBack.querySelectorAll('[data-preset-id]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const pr = ORION_ROLE_PRESETS.find((x) => x.id === btn.dataset.presetId) || ORION_ROLE_PRESETS[6];
                const newRef = push(ref(db, `groups/${groupId}/roles`));
                const newRole = {
                    id: newRef.key,
                    name: pr.name,
                    color: pr.color,
                    icon: pr.icon,
                    position: pr.position,
                    hoist: Boolean(pr.hoist),
                    preset: pr.id,
                    permissions: { ...pr.permissions }
                };
                await saveRole(newRole);
                selectedRoleId = newRole.id;
                activeTopTab = 'roles';
                activeRoleTab = 'display';
                pClose();
                render();
            });
        });
    };

    const render = () => {
        if (!root) return;
        const sortedRoles = getSortedRoles();
        if (!selectedRoleId && sortedRoles.length > 0) selectedRoleId = sortedRoles[0].id;
        const activeRole = selectedRoleId ? roleDefs[selectedRoleId] : null;
        const activeIsAdminLocked = Boolean(activeRole && isAdminRole(activeRole) && !isCreatorOrGlobal);
        const canEditActiveRole = Boolean(canManageRoles && !activeIsAdminLocked);

        const topTabsHtml = `
            <div class="orion-roles-top-tabs">
                <button type="button" class="orion-rtab${activeTopTab === 'roles' ? ' active' : ''}" data-top-tab="roles">Roles (${sortedRoles.length})</button>
                <button type="button" class="orion-rtab${activeTopTab === 'bans' ? ' active' : ''}" data-top-tab="bans">Bans</button>
            </div>
        `;

        if (activeTopTab === 'bans') {
            const rows = [];
            Object.entries(bansMap).forEach(([uid, b]) => {
                if (!isActiveBanEntry(b)) return;
                rows.push({ scope: 'Entire Group', channelId: null, uid, ...b });
            });
            Object.entries(chBansMap).forEach(([cid, users]) => {
                const chName = allChatsStore.get(cid)?.channelName || cid;
                Object.entries(users || {}).forEach(([uid, b]) => {
                    if (!isActiveBanEntry(b)) return;
                    rows.push({ scope: `#${chName}`, channelId: cid, uid, ...b });
                });
            });

            root.innerHTML = `
                ${topTabsHtml}
                <div class="orion-bans-list">
                    ${rows.length === 0 ? `<div class="orion-roles-empty">No active bans in this group.</div>` : rows.map((r) => `
                        <div class="orion-ban-row">
                            <div class="orion-ban-meta">
                                <strong>${escapeHTML(r.name || memberProfiles[r.uid]?.username || r.uid)}</strong>
                                <span class="orion-ban-scope">${escapeHTML(r.scope)} · ${r.expiresAt > 0 ? `Until ${new Date(r.expiresAt).toLocaleString()}` : 'Permanent'}</span>
                                <span class="orion-ban-reason">Reason: ${escapeHTML(r.reason || 'No reason')} (by ${escapeHTML(r.byName || 'Mod')})</span>
                            </div>
                            ${canManageBans ? `<button type="button" class="glass-btn-secondary orion-unban-btn" data-unban-uid="${escapeHTML(r.uid)}" data-unban-ch="${escapeHTML(r.channelId || '')}">Unban</button>` : ''}
                        </div>
                    `).join('')}
                </div>
            `;
            root.querySelectorAll('[data-top-tab]').forEach((b) => b.addEventListener('click', () => { activeTopTab = b.dataset.topTab; render(); }));
            root.querySelectorAll('.orion-unban-btn').forEach((btn) => {
                btn.addEventListener('click', async () => {
                    const u = btn.dataset.unbanUid;
                    const ch = btn.dataset.unbanCh || null;
                    const ok = await unbanMemberFromScope(groupId, u, ch);
                    if (ok) {
                        if (ch) delete chBansMap[ch]?.[u];
                        else delete bansMap[u];
                        render();
                    }
                });
            });
            return;
        }

        let editorHtml = `<div class="orion-roles-empty">No custom roles yet. Click <strong>+ Create Role</strong> to add one using a preset!</div>`;
        if (activeRole) {
            let tabBody = '';
            if (activeRoleTab === 'display') {
                tabBody = `
                    <div class="orion-role-field">
                        <label>Role Name</label>
                        <input type="text" id="orion-role-name-inp" value="${escapeHTML(activeRole.name)}" ${canManageRoles ? '' : 'disabled'}>
                    </div>
                    <div class="orion-role-field">
                        <label>Role Color</label>
                        <div class="orion-color-swatches">
                            ${ROLE_COLOR_SWATCHES.map((c) => `<button type="button" class="orion-swatch${activeRole.color === c ? ' active' : ''}" data-role-swatch="${c}" style="background:${c};" ${canManageRoles ? '' : 'disabled'}></button>`).join('')}
                            <input type="color" id="orion-role-color-inp" value="${escapeHTML(activeRole.color || '#94a3b8')}" ${canManageRoles ? '' : 'disabled'}>
                        </div>
                    </div>
                    <div class="orion-role-field">
                        <label>Emoji / Icon (optional)</label>
                        <input type="text" id="orion-role-icon-inp" maxlength="4" value="${escapeHTML(activeRole.icon || '')}" placeholder="e.g. 🛡️" ${canManageRoles ? '' : 'disabled'}>
                    </div>
                    <label class="orion-toggle-row">
                        <div>
                            <strong>Hoist in Members List</strong>
                            <span>Display members with this role in their own uppercase section.</span>
                        </div>
                        <input type="checkbox" class="orion-ios-toggle" id="orion-role-hoist-chk" ${activeRole.hoist ? 'checked' : ''} ${canManageRoles ? '' : 'disabled'}>
                    </label>
                    ${canManageRoles ? `
                        <div class="orion-mod-actions" style="justify-content:space-between; margin-top:16px;">
                            <button type="button" class="glass-btn-secondary orion-btn-danger-outline" id="orion-role-delete-btn">Delete Role</button>
                            <button type="button" class="glass-btn-primary" id="orion-role-save-display-btn">Save Changes</button>
                        </div>
                    ` : ''}
                `;
            } else if (activeRoleTab === 'permissions') {
                tabBody = ORION_PERMISSION_CATEGORIES.map((cat) => `
                    <div class="orion-perm-category">
                        <h4>${escapeHTML(cat.title)}</h4>
                        ${cat.perms.map((p) => {
                            const checked = Boolean(activeRole.permissions?.[p.key]);
                            return `
                                <label class="orion-toggle-row">
                                    <div>
                                        <strong>${escapeHTML(p.label)}</strong>
                                        <span>${escapeHTML(p.desc)}</span>
                                    </div>
                                    <input type="checkbox" class="orion-ios-toggle" data-perm-key="${p.key}" ${checked ? 'checked' : ''} ${canEditActiveRole ? '' : 'disabled'}>
                                </label>
                            `;
                        }).join('')}
                    </div>
                `).join('');
            } else {
                const q = memberSearch.trim().toLowerCase();
                const filtered = memberUids.filter((u) => {
                    const name = getDisplayName(memberProfiles[u] || {}).toLowerCase();
                    return !q || name.includes(q);
                });
                tabBody = `
                    <input type="text" id="orion-role-member-search" class="orion-mod-input" placeholder="Search members..." value="${escapeHTML(memberSearch)}">
                    <div class="orion-role-members-list">
                        ${filtered.map((uid) => {
                            const name = getDisplayName(memberProfiles[uid] || {}) || 'Member';
                            const hasRole = Boolean(memberRoles?.[uid]?.[activeRole.id]);
                            return `
                                <label class="orion-role-member-row">
                                    <span>${escapeHTML(name)}</span>
                                    <input type="checkbox" data-assign-uid="${escapeHTML(uid)}" ${hasRole ? 'checked' : ''} ${canEditActiveRole ? '' : 'disabled'}>
                                </label>
                            `;
                        }).join('')}
                    </div>
                `;
            }

            editorHtml = `
                <div class="orion-role-editor-head">
                    <span class="orion-role-badge-preview" style="color:${escapeHTML(activeRole.color)}; border-color:${escapeHTML(activeRole.color)}55; background:${escapeHTML(activeRole.color)}1a;">
                        ${escapeHTML(activeRole.icon ? `${activeRole.icon} ` : '')}${escapeHTML(activeRole.name)}
                    </span>
                    ${activeIsAdminLocked ? `<span class="orion-creator-only-pill" style="font-size:11px;padding:2px 8px;border-radius:999px;background:rgba(245,158,11,0.18);color:#fde68a;border:1px solid rgba(245,158,11,0.4);">🔒 Creator Only</span>` : ''}
                    <div class="orion-role-subtabs">
                        <button type="button" class="orion-rstab${activeRoleTab === 'display' ? ' active' : ''}" data-role-tab="display">Display</button>
                        <button type="button" class="orion-rstab${activeRoleTab === 'permissions' ? ' active' : ''}" data-role-tab="permissions">Permissions</button>
                        <button type="button" class="orion-rstab${activeRoleTab === 'members' ? ' active' : ''}" data-role-tab="members">Members</button>
                    </div>
                </div>
                <div class="orion-role-editor-body">${tabBody}</div>
            `;
        }

        root.innerHTML = `
            ${topTabsHtml}
            <div class="orion-roles-layout">
                <div class="orion-roles-sidebar">
                    ${canManageRoles ? `<button type="button" class="glass-btn-primary orion-create-role-btn" id="orion-create-role-btn">+ Create Role</button>` : ''}
                    <div class="orion-roles-list">
                        ${sortedRoles.map((r, idx) => `
                            <div class="orion-role-list-item${r.id === selectedRoleId ? ' active' : ''}" data-select-role="${escapeHTML(r.id)}">
                                <span class="orion-role-dot" style="background:${escapeHTML(r.color)};"></span>
                                <span class="orion-role-li-name">${escapeHTML(r.icon ? `${r.icon} ` : '')}${escapeHTML(r.name)}</span>
                                <span class="orion-role-li-count">${countMembersInRole(r.id)}</span>
                                ${canManageRoles ? `
                                    <span class="orion-role-move-btns">
                                        <button type="button" data-move-role="${escapeHTML(r.id)}" data-move-dir="up" ${idx === 0 ? 'disabled' : ''} title="Move Up">▲</button>
                                        <button type="button" data-move-role="${escapeHTML(r.id)}" data-move-dir="down" ${idx === sortedRoles.length - 1 ? 'disabled' : ''} title="Move Down">▼</button>
                                    </span>
                                ` : ''}
                            </div>
                        `).join('')}
                    </div>
                </div>
                <div class="orion-roles-editor">${editorHtml}</div>
            </div>
        `;

        root.querySelectorAll('[data-top-tab]').forEach((b) => b.addEventListener('click', () => { activeTopTab = b.dataset.topTab; render(); }));
        root.querySelector('#orion-create-role-btn')?.addEventListener('click', showPresetPicker);
        root.querySelectorAll('[data-select-role]').forEach((el) => {
            el.addEventListener('click', (e) => {
                if (e.target.closest('[data-move-role]')) return;
                selectedRoleId = el.dataset.selectRole;
                render();
            });
        });
        root.querySelectorAll('[data-move-role]').forEach((btn) => {
            btn.addEventListener('click', async (e) => {
                e.stopPropagation();
                const rid = btn.dataset.moveRole;
                const dir = btn.dataset.moveDir;
                const list = getSortedRoles();
                const idx = list.findIndex((x) => x.id === rid);
                const swapIdx = dir === 'up' ? idx - 1 : idx + 1;
                if (idx < 0 || swapIdx < 0 || swapIdx >= list.length) return;
                const a = list[idx];
                const b = list[swapIdx];
                const tmp = a.position;
                a.position = b.position === tmp ? (dir === 'up' ? tmp + 1 : tmp - 1) : b.position;
                b.position = tmp;
                await Promise.all([saveRole(a), saveRole(b)]);
                render();
            });
        });
        root.querySelectorAll('[data-role-tab]').forEach((b) => b.addEventListener('click', () => { activeRoleTab = b.dataset.roleTab; render(); }));

        if (activeRole) {
            root.querySelectorAll('[data-role-swatch]').forEach((sw) => {
                sw.addEventListener('click', () => {
                    const inp = root.querySelector('#orion-role-color-inp');
                    if (inp) inp.value = sw.dataset.roleSwatch;
                    root.querySelectorAll('[data-role-swatch]').forEach((x) => x.classList.remove('active'));
                    sw.classList.add('active');
                });
            });
            root.querySelector('#orion-role-save-display-btn')?.addEventListener('click', async () => {
                activeRole.name = (root.querySelector('#orion-role-name-inp')?.value || activeRole.name).trim().slice(0, 32);
                activeRole.color = root.querySelector('#orion-role-color-inp')?.value || activeRole.color;
                activeRole.icon = (root.querySelector('#orion-role-icon-inp')?.value || '').trim().slice(0, 4);
                activeRole.hoist = Boolean(root.querySelector('#orion-role-hoist-chk')?.checked);
                await saveRole(activeRole);
                showNotification(`Saved role "${activeRole.name}".`, 'success');
                render();
            });
            root.querySelector('#orion-role-delete-btn')?.addEventListener('click', async () => {
                await remove(ref(db, `groups/${groupId}/roles/${activeRole.id}`));
                delete roleDefs[activeRole.id];
                selectedRoleId = getSortedRoles()[0]?.id || null;
                showNotification('Role deleted.', 'success');
                render();
            });
            root.querySelectorAll('[data-perm-key]').forEach((chk) => {
                chk.addEventListener('change', async () => {
                    activeRole.permissions = activeRole.permissions || {};
                    activeRole.permissions[chk.dataset.permKey] = Boolean(chk.checked);
                    await saveRole(activeRole);
                });
            });
            const sInp = root.querySelector('#orion-role-member-search');
            if (sInp) {
                sInp.addEventListener('input', () => {
                    memberSearch = sInp.value;
                    render();
                });
            }
            root.querySelectorAll('[data-assign-uid]').forEach((chk) => {
                chk.addEventListener('change', async () => {
                    if (isAdminRole(activeRole) && !isCreatorOrGlobal) {
                        chk.checked = !chk.checked;
                        showNotification('Only the Group Creator can assign or remove admin-power roles.', 'error');
                        return;
                    }
                    const uid = chk.dataset.assignUid;
                    if (!memberRoles[uid]) memberRoles[uid] = {};
                    if (chk.checked) {
                        memberRoles[uid][activeRole.id] = true;
                        await set(ref(db, `groups/${groupId}/memberRoles/${uid}/${activeRole.id}`), true);
                    } else {
                        delete memberRoles[uid][activeRole.id];
                        await remove(ref(db, `groups/${groupId}/memberRoles/${uid}/${activeRole.id}`));
                    }
                });
            });
        }
    };

    render();
}

// Expose unified API on window.Orion
Orion.hasGroupPerm = hasGroupPerm;
Orion.isAdminRole = isAdminRole;
Orion.isGroupCreatorOrGlobalAdmin = isGroupCreatorOrGlobalAdmin;
Orion.canModerateTarget = canModerateTarget;
Orion.getMemberRoleObjects = getMemberRoleObjects;
Orion.getMemberHighestRole = getMemberHighestRole;
Orion.getMemberRolePosition = getMemberRolePosition;
Orion.getUserBanForChannel = getUserBanForChannel;
Orion.watchGroupRolesAndBans = watchGroupRolesAndBans;
Orion.applyBannedVisualsToSidebar = applyBannedVisualsToSidebar;
Orion.showBannedChannelNotice = showBannedChannelNotice;
Orion.openGroupRolesModal = openGroupRolesModal;
Orion.openWarnModal = openWarnModal;
Orion.openBanModal = openBanModal;
Orion.banMemberFromScope = banMemberFromScope;
Orion.issueMemberWarning = issueMemberWarning;
Orion.clearMemberWarning = clearMemberWarning;
Orion.getMemberWarnings = getMemberWarnings;
Orion.unbanMemberFromScope = unbanMemberFromScope;
Orion.ROLE_PRESETS = ORION_ROLE_PRESETS;
Orion.PERMISSION_CATEGORIES = ORION_PERMISSION_CATEGORIES;
window.Orion = Orion;

/* =====================================================================
   DISCORD-STYLE CHANNEL SETTINGS, SLOWMODE, READ-ONLY & OVERRIDES
   ===================================================================== */

const SLOWMODE_PRESETS = [
    { sec: 0, label: 'Off' },
    { sec: 5, label: '5s' },
    { sec: 10, label: '10s' },
    { sec: 15, label: '15s' },
    { sec: 30, label: '30s' },
    { sec: 60, label: '1m' },
    { sec: 120, label: '2m' },
    { sec: 300, label: '5m' },
    { sec: 600, label: '10m' },
    { sec: 900, label: '15m' },
    { sec: 1800, label: '30m' },
    { sec: 3600, label: '1h' }
];

const VOICE_CAP_PRESETS = [
    { val: 0, label: 'Unlimited' },
    { val: 2, label: '2' },
    { val: 4, label: '4' },
    { val: 6, label: '6' },
    { val: 8, label: '8' },
    { val: 10, label: '10' },
    { val: 16, label: '16' },
    { val: 25, label: '25' }
];

const CHANNEL_OVERRIDE_PERMS = [
    { key: 'view_channel', label: 'View Channel' },
    { key: 'send_messages', label: 'Send Messages' },
    { key: 'attach_media', label: 'Attach Media' },
    { key: 'host_games', label: 'Host Games' }
];

const groupChannelSettingsCache = new Map(); // groupId -> { channelId: settingsObj }
const channelSettingsUnsubs = new Map();     // groupId -> unsubFn
const channelLastSentMap = new Map();        // `${channelId}:${uid}` -> timestampMs
let slowmodeTickerId = null;

export function watchGroupChannelSettings(groupId) {
    if (!groupId || channelSettingsUnsubs.has(groupId)) return;
    const unsub = onValue(ref(db, `groups/${groupId}/channels`), (snap) => {
        groupChannelSettingsCache.set(groupId, snap.val() || {});
        applyChannelTopicAndComposerGuards();
        applyChannelVisibilityOverrides(groupId);
    }, () => {});
    channelSettingsUnsubs.set(groupId, unsub);
}

export function getChannelSettings(groupId, channelId) {
    if (!groupId || !channelId) return {};
    const map = groupChannelSettingsCache.get(groupId);
    return (map && map[channelId] && typeof map[channelId] === 'object') ? map[channelId] : {};
}

export function cleanChannelName(name) {
    return String(name || '').replace(/^[#\s]+/, '').trim();
}

export function canUserAccessChannelPerm(groupId, channelId, permKey, uid = auth.currentUser?.uid) {
    if (!uid || !groupId || !channelId) return true;
    if (uid === auth.currentUser?.uid && window.isGlobalAdmin?.()) return true;
    if (window.globalAdminUids?.has?.(uid)) return true;

    const cached = groupRolesCache.get(groupId);
    const meta = cached?.groupMeta || (orionState.currentChatData?.groupId === groupId ? orionState.currentChatData : null);
    if (meta && (meta.creatorId === uid || meta.owner === uid || meta.createdBy === uid)) return true;

    const chSettings = getChannelSettings(groupId, channelId);
    const overrides = chSettings?.roleOverrides;
    if (overrides && typeof overrides === 'object') {
        const myRoles = getMemberRoleObjects(groupId, uid);
        let allowHit = false;
        let denyHit = false;
        for (const r of myRoles) {
            const val = overrides[r.id]?.[permKey];
            if (val === true) allowHit = true;
            else if (val === false) denyHit = true;
        }
        if (allowHit) return true;
        if (denyHit) return false;

        const everyoneVal = overrides['@everyone']?.[permKey];
        if (everyoneVal === true) return true;
        if (everyoneVal === false) return false;
    }

    // Private / Staff-Only channel requires explicit View Channel = Allow (or Admin/Creator)
    if (permKey === 'view_channel') {
        return !chSettings?.isPrivate;
    }
    return hasGroupPerm(groupId, permKey, uid);
}

export function applyChannelVisibilityOverrides(groupId) {
    const myUid = auth.currentUser?.uid;
    if (!myUid || !groupId) return;
    document.querySelectorAll(`[data-group-id="${groupId}"][data-chat-id], .chat-item[data-chat-id]`).forEach((el) => {
        const cid = el.getAttribute('data-chat-id');
        if (!cid) return;
        const cData = allChatsStore.get(cid);
        const cg = el.getAttribute('data-group-id') || cData?.groupId;
        if (cg !== groupId) return;
        const canView = canUserAccessChannelPerm(groupId, cid, 'view_channel', myUid);
        el.style.display = canView ? '' : 'none';
    });
}

export function isChannelReadOnlyForUser(groupId, channelId, uid = auth.currentUser?.uid) {
    if (!uid || !groupId || !channelId) return false;
    const ch = getChannelSettings(groupId, channelId);
    if (!ch?.readOnly) return false;
    if (uid === auth.currentUser?.uid && window.isGlobalAdmin?.()) return false;
    if (hasGroupPerm(groupId, 'manage_channels', uid) || hasGroupPerm(groupId, 'manage_messages', uid)) {
        return false;
    }
    return true;
}

export function isUserExemptFromSlowmode(groupId, uid = auth.currentUser?.uid) {
    if (!uid || !groupId) return true;
    if (uid === auth.currentUser?.uid && window.isGlobalAdmin?.()) return true;
    return hasGroupPerm(groupId, 'bypass_slowmode', uid) || hasGroupPerm(groupId, 'manage_slowmode', uid);
}

export function getRemainingSlowmodeSec(groupId, channelId, uid = auth.currentUser?.uid) {
    if (!uid || !groupId || !channelId) return 0;
    const ch = getChannelSettings(groupId, channelId);
    const sec = Number(ch?.slowmodeSec || 0);
    if (!sec || sec <= 0) return 0;
    if (isUserExemptFromSlowmode(groupId, uid)) return 0;
    const lastTs = Number(channelLastSentMap.get(`${channelId}:${uid}`) || 0);
    if (!lastTs) return 0;
    const elapsed = (Date.now() - lastTs) / 1000;
    return elapsed < sec ? Math.ceil(sec - elapsed) : 0;
}

export function recordChannelSendNow(channelId, uid = auth.currentUser?.uid) {
    if (!channelId || !uid) return;
    channelLastSentMap.set(`${channelId}:${uid}`, Date.now());
    applyChannelTopicAndComposerGuards();
    ensureSlowmodeTicker();
}

function ensureSlowmodeTicker() {
    if (slowmodeTickerId) return;
    slowmodeTickerId = setInterval(() => {
        const curChatId = orionState.currentChatId;
        const groupId = orionState.currentChatData?.groupId || curChatId;
        if (!curChatId || !groupId) return;
        const rem = getRemainingSlowmodeSec(groupId, curChatId);
        renderComposerSlowmodePill(rem);
        if (rem <= 0) {
            clearInterval(slowmodeTickerId);
            slowmodeTickerId = null;
        }
    }, 500);
}

function renderComposerSlowmodePill(remSec) {
    const inputArea = document.querySelector('.glass-input-area, .chat-input-bar');
    if (!inputArea) return;
    let pill = document.getElementById('orion-slowmode-pill');
    const sendBtn = document.getElementById('send-btn');
    if (remSec > 0) {
        if (!pill) {
            pill = document.createElement('div');
            pill.id = 'orion-slowmode-pill';
            pill.className = 'orion-slowmode-pill';
            inputArea.prepend(pill);
        }
        pill.textContent = `⏱ Slowmode: ${remSec}s remaining`;
        pill.style.display = 'inline-flex';
        if (sendBtn) sendBtn.disabled = true;
    } else {
        if (pill) pill.style.display = 'none';
        if (sendBtn) sendBtn.disabled = false;
    }
}

export function applyChannelTopicAndComposerGuards() {
    const curChatId = orionState.currentChatId;
    const chatData = orionState.currentChatData;
    const groupId = chatData?.groupId || curChatId;
    if (!curChatId || !groupId || !(chatData?.isGroup || chatData?.isChannel)) {
        document.getElementById('orion-readonly-bar')?.remove();
        document.getElementById('orion-slowmode-pill')?.remove();
        return;
    }

    const ch = getChannelSettings(groupId, curChatId);

    // Subtle channel topic under chat header title
    const descEl = document.getElementById('chat-description-text');
    if (descEl && ch.topic !== undefined) {
        const cleanTopic = String(ch.topic || '').trim();
        descEl.textContent = cleanTopic;
        descEl.style.display = cleanTopic ? 'block' : 'none';
    }

    // Read-only / Send Messages override bar / Muted role lock
    const inputArea = document.querySelector('.glass-input-area, .chat-input-bar');
    const inputWrap = document.getElementById('message-input-wrapper') || document.querySelector('.input-wrapper');
    const isReadOnlyBlocked = isChannelReadOnlyForUser(groupId, curChatId);
    const isRoleMuted = !hasGroupPerm(groupId, 'send_messages');
    const isOverrideSendBlocked = !canUserAccessChannelPerm(groupId, curChatId, 'send_messages');
    const blocked = isReadOnlyBlocked || isRoleMuted || isOverrideSendBlocked;

    let roBar = document.getElementById('orion-readonly-bar');
    if (blocked && inputArea) {
        if (!roBar) {
            roBar = document.createElement('div');
            roBar.id = 'orion-readonly-bar';
            roBar.className = 'orion-readonly-bar';
            inputArea.appendChild(roBar);
        }
        roBar.textContent = isRoleMuted
            ? '🔇 You are muted in this group'
            : (isReadOnlyBlocked
                ? '🔒 Read-only channel — only staff can post here'
                : '🔒 You do not have permission to send messages in this channel');
        roBar.style.display = 'flex';
        if (inputWrap) inputWrap.style.display = 'none';
    } else {
        if (roBar) roBar.style.display = 'none';
        if (inputWrap) inputWrap.style.display = '';
    }

    // Toggle Auto-Blur Media / Spoiler Mode class on messages container
    const msgContainer = document.getElementById('messages-container');
    if (msgContainer) {
        msgContainer.classList.toggle('orion-channel-blur-media', Boolean(ch?.blurMedia));
        if (ch?.blurMedia) {
            msgContainer.querySelectorAll('.chat-img-wrap, .chat-video-wrapper, img.chat-image, video.chat-video-player').forEach((el) => {
                if (el.dataset.blurWired === '1') return;
                el.dataset.blurWired = '1';
                el.classList.add('orion-spoiler-media-blur');
                el.addEventListener('click', () => {
                    el.classList.remove('orion-spoiler-media-blur');
                    el.classList.add('is-revealed');
                }, { once: true });
            });
        }
    }

    const rem = getRemainingSlowmodeSec(groupId, curChatId);
    renderComposerSlowmodePill(rem);
    if (rem > 0) ensureSlowmodeTicker();
}

export async function openChannelSettingsModal({ groupId, channelId, isVoice = false, vcId = null, initialName = '' } = {}) {
    if (!groupId || !channelId) return;
    const myUid = auth.currentUser?.uid;
    const canManageChannels = hasGroupPerm(groupId, 'manage_channels', myUid) || hasGroupPerm(groupId, 'manage_voice_channels', myUid);
    const canManageSlowmode = hasGroupPerm(groupId, 'manage_slowmode', myUid);
    const canManageBans = hasGroupPerm(groupId, 'ban_members', myUid);
    if (!canManageChannels && !canManageSlowmode && !canManageBans) {
        showNotification('You do not have permission to edit channel settings.', 'error');
        return;
    }

    watchGroupRolesAndBans(groupId);
    watchGroupChannelSettings(groupId);

    const settingsPath = isVoice
        ? `groups/${groupId}/voiceChannels/${vcId || channelId}`
        : `groups/${groupId}/channels/${channelId}`;

    const [chSnap, rolesSnap, bansSnap, membersSnap, chatSnap] = await Promise.all([
        get(ref(db, settingsPath)),
        get(ref(db, `groups/${groupId}/roles`)),
        get(ref(db, `groups/${groupId}/channelBans/${channelId}`)),
        get(ref(db, `groups/${groupId}/members`)),
        isVoice ? Promise.resolve(null) : get(ref(db, `chats/${channelId}`))
    ]);

    const raw = chSnap.val() || {};
    const chatRaw = chatSnap?.val?.() || allChatsStore.get(channelId) || {};
    const isDefaultGeneral = !isVoice && (channelId === groupId || String(raw.name || chatRaw.channelName || initialName).trim().toLowerCase() === 'general');

    const draft = {
        name: cleanChannelName(raw.name || chatRaw.channelName || chatRaw.title || initialName || (isVoice ? 'Voice Channel' : 'channel')),
        topic: String(raw.topic || chatRaw.description || ''),
        slowmodeSec: Number(raw.slowmodeSec || 0),
        readOnly: Boolean(raw.readOnly),
        isPrivate: Boolean(raw.isPrivate),
        defaultNotifs: ['all', 'mentions', 'none'].includes(raw.defaultNotifs) ? raw.defaultNotifs : 'all',
        allowReactions: raw.allowReactions === undefined ? true : Boolean(raw.allowReactions),
        allowLinks: raw.allowLinks === undefined ? true : Boolean(raw.allowLinks),
        allowEveryone: raw.allowEveryone === undefined ? true : Boolean(raw.allowEveryone),
        blurMedia: Boolean(raw.blurMedia),
        disappearingDays: raw.disappearingDays === undefined ? 'inherit' : String(raw.disappearingDays),
        allowMedia: raw.allowMedia === undefined ? true : Boolean(raw.allowMedia),
        allowGames: raw.allowGames === undefined ? true : Boolean(raw.allowGames),
        maxMembers: Number(raw.maxMembers || 0),
        autoDeleteEmpty: raw.autoDeleteEmpty === undefined ? true : Boolean(raw.autoDeleteEmpty),
        roleOverrides: raw.roleOverrides && typeof raw.roleOverrides === 'object' ? JSON.parse(JSON.stringify(raw.roleOverrides)) : {}
    };

    const { defs: roleDefs } = extractRoleDefinitions(rolesSnap.val() || {});
    const roleList = [
        { id: '@everyone', name: '@everyone', color: '#94a3b8', icon: '👥' },
        ...Object.values(roleDefs).sort((a, b) => Number(b.position || 0) - Number(a.position || 0))
    ];
    let chBans = bansSnap.val() || {};
    const groupMembers = Object.keys(membersSnap.val() || {});
    const memberNameMap = {};
    await Promise.all(groupMembers.map(async (uid) => {
        const cached = window.orionUserProfileCache?.get?.(uid);
        if (cached) {
            memberNameMap[uid] = getDisplayName(cached) || 'Member';
            return;
        }
        try {
            const us = await get(ref(db, `users/${uid}`));
            memberNameMap[uid] = getDisplayName(us.val() || {}) || currentChatMemberNames?.get?.(uid) || 'Member';
        } catch (_) {
            memberNameMap[uid] = currentChatMemberNames?.get?.(uid) || 'Member';
        }
    }));

    let activeTab = 'overview';
    let isDirty = false;

    const headerTitle = isVoice ? `🔊 ${draft.name}` : `⚙️ #${draft.name}`;
    const { backdrop, close } = createOrionOverlayModal(
        'orion-channel-settings-modal',
        headerTitle,
        `<div id="orion-cs-root" class="orion-cs-root"></div>`,
        'orion-cs-modal-wrap'
    );
    const root = backdrop.querySelector('#orion-cs-root');

    const markDirty = () => {
        isDirty = true;
        const bar = root?.querySelector('#orion-cs-save-bar');
        if (bar) bar.classList.add('is-dirty');
    };

    const saveChanges = async () => {
        const trimmedName = cleanChannelName(draft.name).slice(0, 48);
        if (!trimmedName) {
            showNotification('Channel name cannot be empty.', 'error');
            return;
        }
        draft.name = trimmedName;
        if (isVoice) {
            await update(ref(db, settingsPath), {
                name: trimmedName,
                maxMembers: Number(draft.maxMembers || 0),
                autoDeleteEmpty: Boolean(draft.autoDeleteEmpty),
                updatedAt: Date.now()
            });
        } else {
            const payload = {
                name: trimmedName,
                topic: String(draft.topic || '').trim().slice(0, 160),
                slowmodeSec: Number(draft.slowmodeSec || 0),
                readOnly: Boolean(draft.readOnly),
                isPrivate: Boolean(draft.isPrivate),
                defaultNotifs: ['all', 'mentions', 'none'].includes(draft.defaultNotifs) ? draft.defaultNotifs : 'all',
                allowReactions: Boolean(draft.allowReactions),
                allowLinks: Boolean(draft.allowLinks),
                allowEveryone: Boolean(draft.allowEveryone),
                blurMedia: Boolean(draft.blurMedia),
                disappearingDays: draft.disappearingDays === 'inherit' ? null : Number(draft.disappearingDays),
                allowMedia: Boolean(draft.allowMedia),
                allowGames: Boolean(draft.allowGames),
                roleOverrides: draft.roleOverrides || {},
                updatedAt: Date.now()
            };
            await update(ref(db, settingsPath), payload);
            await update(ref(db, `chats/${channelId}`), {
                channelName: trimmedName,
                title: trimmedName,
                description: payload.topic
            }).catch(() => {});

            if (orionState.currentChatId === channelId) {
                const titleEl = document.getElementById('chat-title-text');
                if (titleEl) titleEl.textContent = trimmedName;
                const dEl = document.getElementById('chat-description-text');
                if (dEl) {
                    dEl.textContent = payload.topic;
                    dEl.style.display = payload.topic ? 'block' : 'none';
                }
            }
        }
        isDirty = false;
        const headTitle = backdrop.querySelector('.orion-mod-modal-head h3');
        if (headTitle) headTitle.textContent = isVoice ? `🔊 ${trimmedName}` : `⚙️ #${trimmedName}`;
        const bar = root?.querySelector('#orion-cs-save-bar');
        if (bar) bar.classList.remove('is-dirty');
        applyChannelTopicAndComposerGuards();
        showNotification('Channel settings saved', 'success');
    };

    const DISAPPEAR_PRESETS = [
        { val: 'inherit', label: 'Inherit' },
        { val: '0', label: 'Off' },
        { val: '1', label: '24h' },
        { val: '3', label: '3d' },
        { val: '7', label: '7d' },
        { val: '30', label: '30d' }
    ];
    const NOTIF_PRESETS = [
        { val: 'all', label: 'All Messages' },
        { val: 'mentions', label: 'Only @mentions' },
        { val: 'none', label: 'Muted' }
    ];

    const render = () => {
        if (!root) return;
        const tabsHtml = `
            <div class="orion-roles-top-tabs">
                <button type="button" class="orion-rtab${activeTab === 'overview' ? ' active' : ''}" data-cs-tab="overview">Overview</button>
                ${!isVoice ? `<button type="button" class="orion-rtab${activeTab === 'permissions' ? ' active' : ''}" data-cs-tab="permissions">Permissions</button>` : ''}
            </div>
        `;

        let bodyHtml = '';
        if (activeTab === 'overview') {
            if (isVoice) {
                bodyHtml = `
                    <div class="orion-role-field">
                        <label>Voice Channel Name</label>
                        <input type="text" id="orion-cs-name-inp" maxlength="48" value="${escapeHTML(draft.name)}">
                    </div>
                    <div class="orion-role-field">
                        <label>Max Member Cap</label>
                        <div class="orion-cs-pills">
                            ${VOICE_CAP_PRESETS.map((p) => `<button type="button" class="orion-preset-pill${draft.maxMembers === p.val ? ' active' : ''}" data-vc-cap="${p.val}">${p.label}</button>`).join('')}
                        </div>
                    </div>
                    <label class="orion-toggle-row">
                        <div>
                            <strong>Auto-Delete When Empty (1 min)</strong>
                            <span>Automatically remove this voice channel after 60 seconds with no members.</span>
                        </div>
                        <input type="checkbox" class="orion-ios-toggle" id="orion-cs-autodel-chk" ${draft.autoDeleteEmpty ? 'checked' : ''}>
                    </label>
                    ${canManageChannels ? `
                        <div class="orion-cs-danger-zone">
                            <h4>Danger Zone</h4>
                            <button type="button" class="glass-btn-secondary orion-btn-danger-outline" id="orion-cs-delete-vc-btn">Delete Voice Channel</button>
                        </div>
                    ` : ''}
                `;
            } else {
                bodyHtml = `
                    <div class="orion-role-field">
                        <label>Channel Name</label>
                        <input type="text" id="orion-cs-name-inp" maxlength="48" value="${escapeHTML(draft.name)}" ${canManageChannels ? '' : 'disabled'}>
                    </div>
                    <div class="orion-role-field">
                        <label>Channel Topic / Description (${draft.topic.length}/160)</label>
                        <textarea id="orion-cs-topic-inp" class="orion-mod-textarea" rows="2" maxlength="160" placeholder="What is this channel about?" ${canManageChannels ? '' : 'disabled'}>${escapeHTML(draft.topic)}</textarea>
                    </div>
                    <div class="orion-role-field">
                        <label>Slowmode</label>
                        <div class="orion-cs-pills">
                            ${SLOWMODE_PRESETS.map((p) => `<button type="button" class="orion-preset-pill${draft.slowmodeSec === p.sec ? ' active' : ''}" data-slowmode-sec="${p.sec}" ${(canManageChannels || canManageSlowmode) ? '' : 'disabled'}>${p.label}</button>`).join('')}
                        </div>
                    </div>
                    <label class="orion-toggle-row">
                        <div>
                            <strong>Read-Only / Announcements Mode</strong>
                            <span>Only Admins, Creators, and roles with Manage Channels/Messages can post.</span>
                        </div>
                        <input type="checkbox" class="orion-ios-toggle" id="orion-cs-readonly-chk" ${draft.readOnly ? 'checked' : ''} ${canManageChannels ? '' : 'disabled'}>
                    </label>
                    <div class="orion-role-field">
                        <label>Disappearing Messages Override</label>
                        <div class="orion-cs-pills">
                            ${DISAPPEAR_PRESETS.map((p) => `<button type="button" class="orion-preset-pill${draft.disappearingDays === p.val ? ' active' : ''}" data-disappear-val="${p.val}" ${canManageChannels ? '' : 'disabled'}>${p.label}</button>`).join('')}
                        </div>
                    </div>
                    <label class="orion-toggle-row">
                        <div>
                            <strong>Allow Media & Files</strong>
                            <span>Allow images, videos, and file uploads in this channel.</span>
                        </div>
                        <input type="checkbox" class="orion-ios-toggle" id="orion-cs-media-chk" ${draft.allowMedia ? 'checked' : ''} ${canManageChannels ? '' : 'disabled'}>
                    </label>
                    <label class="orion-toggle-row">
                        <div>
                            <strong>Allow Mini-Games</strong>
                            <span>Allow UNO, Spy, Word Rush, and other game lobbies here.</span>
                        </div>
                        <input type="checkbox" class="orion-ios-toggle" id="orion-cs-games-chk" ${draft.allowGames ? 'checked' : ''} ${canManageChannels ? '' : 'disabled'}>
                    </label>
                    <div class="orion-cs-section-card">
                        <div class="orion-cs-section-title">Privacy &amp; Classic Controls</div>
                        <label class="orion-toggle-row">
                            <div>
                                <strong>Private / Staff-Only Channel</strong>
                                <span>Only Admins, Creators, and roles with View Channel = Allow can see this channel.</span>
                            </div>
                            <input type="checkbox" class="orion-ios-toggle" id="orion-cs-private-chk" ${draft.isPrivate ? 'checked' : ''} ${canManageChannels ? '' : 'disabled'}>
                        </label>
                        <div class="orion-role-field">
                            <label>Default Notifications</label>
                            <div class="orion-cs-pills">
                                ${NOTIF_PRESETS.map((p) => `<button type="button" class="orion-preset-pill${draft.defaultNotifs === p.val ? ' active' : ''}" data-notif-val="${p.val}" ${canManageChannels ? '' : 'disabled'}>${p.label}</button>`).join('')}
                            </div>
                        </div>
                        <label class="orion-toggle-row">
                            <div>
                                <strong>Allow Reactions</strong>
                                <span>Allow members to add emoji reactions in this channel.</span>
                            </div>
                            <input type="checkbox" class="orion-ios-toggle" id="orion-cs-reactions-chk" ${draft.allowReactions ? 'checked' : ''} ${canManageChannels ? '' : 'disabled'}>
                        </label>
                        <label class="orion-toggle-row">
                            <div>
                                <strong>Allow Links &amp; Rich Previews</strong>
                                <span>Allow regular members to post URLs and rich link embeds.</span>
                            </div>
                            <input type="checkbox" class="orion-ios-toggle" id="orion-cs-links-chk" ${draft.allowLinks ? 'checked' : ''} ${canManageChannels ? '' : 'disabled'}>
                        </label>
                        <label class="orion-toggle-row">
                            <div>
                                <strong>Allow @everyone / @here Mentions</strong>
                                <span>Allow mass-mention pings in this channel.</span>
                            </div>
                            <input type="checkbox" class="orion-ios-toggle" id="orion-cs-everyone-chk" ${draft.allowEveryone ? 'checked' : ''} ${canManageChannels ? '' : 'disabled'}>
                        </label>
                        <label class="orion-toggle-row">
                            <div>
                                <strong>Auto-Blur Media / Spoiler Mode</strong>
                                <span>Blur images and videos until tapped to reveal.</span>
                            </div>
                            <input type="checkbox" class="orion-ios-toggle" id="orion-cs-blur-chk" ${draft.blurMedia ? 'checked' : ''} ${canManageChannels ? '' : 'disabled'}>
                        </label>
                    </div>
                    ${canManageChannels ? `
                        <div class="orion-cs-danger-zone">
                            <h4>Danger Zone</h4>
                            <div class="orion-cs-danger-btns">
                                <button type="button" class="glass-btn-secondary orion-btn-danger-outline" id="orion-cs-clear-msgs-btn">Clear Channel Messages</button>
                                <button type="button" class="glass-btn-secondary orion-btn-danger-outline" id="orion-cs-delete-ch-btn" ${isDefaultGeneral ? 'disabled title="Cannot delete default #general channel"' : ''}>Delete Channel</button>
                            </div>
                        </div>
                    ` : ''}
                `;
            }
        } else if (activeTab === 'permissions') {
            bodyHtml = roleList.map((r) => `
                <div class="orion-cs-ov-card">
                    <div class="orion-cs-ov-head">
                        <span class="orion-role-dot" style="background:${escapeHTML(r.color || '#94a3b8')};"></span>
                        <strong>${escapeHTML(r.icon ? `${r.icon} ` : '')}${escapeHTML(r.name)}</strong>
                    </div>
                    <div class="orion-cs-ov-list">
                        ${CHANNEL_OVERRIDE_PERMS.map((p) => {
                            const val = draft.roleOverrides?.[r.id]?.[p.key];
                            const state = val === false ? 'deny' : (val === true ? 'allow' : 'default');
                            return `
                                <div class="orion-cs-ov-row">
                                    <span>${escapeHTML(p.label)}</span>
                                    <div class="orion-tri-toggle" data-ov-role="${escapeHTML(r.id)}" data-ov-perm="${p.key}">
                                        <button type="button" class="tri-btn is-deny${state === 'deny' ? ' active' : ''}" data-tri="deny" title="Deny">✕</button>
                                        <button type="button" class="tri-btn is-default${state === 'default' ? ' active' : ''}" data-tri="default" title="Default">/</button>
                                        <button type="button" class="tri-btn is-allow${state === 'allow' ? ' active' : ''}" data-tri="allow" title="Allow">✓</button>
                                    </div>
                                </div>
                            `;
                        }).join('')}
                    </div>
                </div>
            `).join('');
        } else {
            const activeBanEntries = Object.entries(chBans).filter(([, b]) => isActiveBanEntry(b));
            bodyHtml = `
                ${canManageBans ? `
                    <div class="orion-cs-ban-adder">
                        <h4>+ Ban Member from Channel</h4>
                        <select id="orion-cs-ban-uid" class="orion-mod-select">
                            <option value="">Select a member...</option>
                            ${groupMembers.filter((u) => u !== myUid && canModerateTarget(groupId, u, myUid)).map((u) => `<option value="${escapeHTML(u)}">${escapeHTML(memberNameMap[u] || u)}</option>`).join('')}
                        </select>
                        <input type="text" id="orion-cs-ban-reason" class="orion-mod-input" placeholder="Reason for channel ban...">
                        <button type="button" class="glass-btn-primary orion-btn-danger" id="orion-cs-ban-submit">Ban from Channel</button>
                    </div>
                ` : ''}
                <div class="orion-bans-list">
                    ${activeBanEntries.length === 0 ? `<div class="orion-roles-empty">No members are currently banned from this channel.</div>` : activeBanEntries.map(([uid, b]) => `
                        <div class="orion-ban-row">
                            <div class="orion-ban-meta">
                                <strong>${escapeHTML(b.name || memberNameMap[uid] || uid)}</strong>
                                <span class="orion-ban-reason">Reason: ${escapeHTML(b.reason || 'No reason')} (by ${escapeHTML(b.byName || 'Mod')})</span>
                            </div>
                            ${canManageBans ? `<button type="button" class="glass-btn-secondary orion-unban-btn" data-cs-unban="${escapeHTML(uid)}">Unban</button>` : ''}
                        </div>
                    `).join('')}
                </div>
            `;
        }

        root.innerHTML = `
            ${tabsHtml}
            <div class="orion-cs-body">${bodyHtml}</div>
            <div id="orion-cs-save-bar" class="orion-cs-save-bar${isDirty ? ' is-dirty' : ''}">
                <span>Unsaved changes</span>
                <button type="button" class="glass-btn-primary" id="orion-cs-save-btn">Save Changes</button>
            </div>
        `;

        root.querySelectorAll('[data-cs-tab]').forEach((b) => b.addEventListener('click', () => { activeTab = b.dataset.csTab; render(); }));
        root.querySelector('#orion-cs-save-btn')?.addEventListener('click', saveChanges);

        // Overview bindings
        root.querySelector('#orion-cs-name-inp')?.addEventListener('input', (e) => { draft.name = e.target.value; markDirty(); });
        root.querySelector('#orion-cs-topic-inp')?.addEventListener('input', (e) => { draft.topic = e.target.value; markDirty(); });
        root.querySelectorAll('[data-slowmode-sec]').forEach((b) => {
            b.addEventListener('click', () => {
                draft.slowmodeSec = Number(b.dataset.slowmodeSec || 0);
                root.querySelectorAll('[data-slowmode-sec]').forEach((x) => x.classList.remove('active'));
                b.classList.add('active');
                markDirty();
            });
        });
        root.querySelectorAll('[data-vc-cap]').forEach((b) => {
            b.addEventListener('click', () => {
                draft.maxMembers = Number(b.dataset.vcCap || 0);
                root.querySelectorAll('[data-vc-cap]').forEach((x) => x.classList.remove('active'));
                b.classList.add('active');
                markDirty();
            });
        });
        root.querySelector('#orion-cs-readonly-chk')?.addEventListener('change', (e) => { draft.readOnly = Boolean(e.target.checked); markDirty(); });
        root.querySelectorAll('[data-disappear-val]').forEach((b) => {
            b.addEventListener('click', () => {
                draft.disappearingDays = b.dataset.disappearVal;
                root.querySelectorAll('[data-disappear-val]').forEach((x) => x.classList.remove('active'));
                b.classList.add('active');
                markDirty();
            });
        });
        root.querySelector('#orion-cs-media-chk')?.addEventListener('change', (e) => { draft.allowMedia = Boolean(e.target.checked); markDirty(); });
        root.querySelector('#orion-cs-games-chk')?.addEventListener('change', (e) => { draft.allowGames = Boolean(e.target.checked); markDirty(); });
        root.querySelector('#orion-cs-private-chk')?.addEventListener('change', (e) => { draft.isPrivate = Boolean(e.target.checked); markDirty(); });
        root.querySelectorAll('[data-notif-val]').forEach((b) => {
            b.addEventListener('click', () => {
                draft.defaultNotifs = b.dataset.notifVal;
                root.querySelectorAll('[data-notif-val]').forEach((x) => x.classList.remove('active'));
                b.classList.add('active');
                markDirty();
            });
        });
        root.querySelector('#orion-cs-reactions-chk')?.addEventListener('change', (e) => { draft.allowReactions = Boolean(e.target.checked); markDirty(); });
        root.querySelector('#orion-cs-links-chk')?.addEventListener('change', (e) => { draft.allowLinks = Boolean(e.target.checked); markDirty(); });
        root.querySelector('#orion-cs-everyone-chk')?.addEventListener('change', (e) => { draft.allowEveryone = Boolean(e.target.checked); markDirty(); });
        root.querySelector('#orion-cs-blur-chk')?.addEventListener('change', (e) => { draft.blurMedia = Boolean(e.target.checked); markDirty(); });
        root.querySelector('#orion-cs-autodel-chk')?.addEventListener('change', (e) => { draft.autoDeleteEmpty = Boolean(e.target.checked); markDirty(); });

        // Danger Zone (Clear preserves ALL pinned messages!)
        root.querySelector('#orion-cs-clear-msgs-btn')?.addEventListener('click', async () => {
            if (!window.confirm(`Clear all messages in #${draft.name}? Pinned messages will be kept.`)) return;
            const [chatSnapNow, msgsSnapNow] = await Promise.all([
                get(ref(db, `chats/${channelId}/pinnedMessages`)),
                get(ref(db, `messages/${channelId}`))
            ]);
            const pinnedSet = new Set();
            const rawPins = chatSnapNow.val();
            if (Array.isArray(rawPins)) {
                rawPins.forEach((p) => {
                    const id = typeof p === 'string' ? p : (p?.id || p?.messageId);
                    if (id) pinnedSet.add(String(id));
                });
            } else if (rawPins && typeof rawPins === 'object') {
                Object.entries(rawPins).forEach(([k, v]) => {
                    const id = (v && typeof v === 'object') ? (v.id || v.messageId || k) : (typeof v === 'string' ? v : k);
                    if (id) pinnedSet.add(String(id));
                });
            }
            const msgsVal = msgsSnapNow.val() || {};
            const updates = {};
            let clearedCount = 0;
            let keptPinnedCount = 0;
            Object.entries(msgsVal).forEach(([mid, m]) => {
                if (pinnedSet.has(mid) || m?.isPinned === true || m?.pinned === true) {
                    keptPinnedCount++;
                    return;
                }
                updates[mid] = null;
                clearedCount++;
            });
            if (clearedCount > 0) {
                await update(ref(db, `messages/${channelId}`), updates);
            }
            const keptText = keptPinnedCount > 0
                ? ` (${keptPinnedCount} pinned message${keptPinnedCount === 1 ? '' : 's'} kept)`
                : '';
            showNotification(`Cleared ${clearedCount} message${clearedCount === 1 ? '' : 's'}${keptText}`, 'success');
        });
        root.querySelector('#orion-cs-delete-ch-btn')?.addEventListener('click', async () => {
            if (isDefaultGeneral) return;
            if (!window.confirm(`Delete #${draft.name} permanently?`)) return;
            await remove(ref(db, `groups/${groupId}/channels/${channelId}`));
            await remove(ref(db, `chats/${channelId}`));
            showNotification(`Deleted #${draft.name}.`, 'success');
            close();
        });
        root.querySelector('#orion-cs-delete-vc-btn')?.addEventListener('click', async () => {
            if (!window.confirm(`Delete voice channel "${draft.name}"?`)) return;
            await remove(ref(db, settingsPath));
            showNotification(`Deleted "${draft.name}".`, 'success');
            close();
        });

        // 3-state Permission Overrides
        root.querySelectorAll('.orion-tri-toggle').forEach((tg) => {
            const rid = tg.dataset.ovRole;
            const perm = tg.dataset.ovPerm;
            tg.querySelectorAll('.tri-btn').forEach((btn) => {
                btn.addEventListener('click', () => {
                    const tri = btn.dataset.tri;
                    if (!draft.roleOverrides[rid]) draft.roleOverrides[rid] = {};
                    if (tri === 'allow') draft.roleOverrides[rid][perm] = true;
                    else if (tri === 'deny') draft.roleOverrides[rid][perm] = false;
                    else delete draft.roleOverrides[rid][perm];
                    tg.querySelectorAll('.tri-btn').forEach((x) => x.classList.remove('active'));
                    btn.classList.add('active');
                    markDirty();
                });
            });
        });

        // Channel Bans Tab
        root.querySelector('#orion-cs-ban-submit')?.addEventListener('click', async () => {
            const uid = root.querySelector('#orion-cs-ban-uid')?.value;
            const reason = root.querySelector('#orion-cs-ban-reason')?.value || 'Banned from channel';
            if (!uid) {
                showNotification('Select a member to ban.', 'info');
                return;
            }
            const ok = await banMemberFromScope({
                groupId,
                channelId,
                targetUid: uid,
                targetName: memberNameMap[uid] || 'Member',
                reason,
                durationMs: 0
            });
            if (ok) {
                const snap = await get(ref(db, `groups/${groupId}/channelBans/${channelId}`));
                chBans = snap.val() || {};
                render();
            }
        });
        root.querySelectorAll('[data-cs-unban]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const uid = btn.dataset.csUnban;
                const ok = await unbanMemberFromScope(groupId, uid, channelId);
                if (ok) {
                    delete chBans[uid];
                    render();
                }
            });
        });
    };

    render();
}

Orion.cleanChannelName = cleanChannelName;
Orion.watchGroupChannelSettings = watchGroupChannelSettings;
Orion.getChannelSettings = getChannelSettings;
Orion.canUserAccessChannelPerm = canUserAccessChannelPerm;
Orion.isChannelReadOnlyForUser = isChannelReadOnlyForUser;
Orion.isUserExemptFromSlowmode = isUserExemptFromSlowmode;
Orion.getRemainingSlowmodeSec = getRemainingSlowmodeSec;
Orion.recordChannelSendNow = recordChannelSendNow;
Orion.applyChannelTopicAndComposerGuards = applyChannelTopicAndComposerGuards;
Orion.openChannelSettingsModal = openChannelSettingsModal;
