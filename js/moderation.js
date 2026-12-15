/* OrionWeb/js/moderation.js — Admin/Mod Permissions, Role Modals, Mute Guards & Bugs & Suggestions */

import { orionState, Orion, auth, allChatsStore, escapeHTML, BUG_REPORT_COOLDOWN_MS, fetchWorkerWithAuth, CLOUDFLARE_FCM_WORKER_URL, CURRENT_APP_VERSION, showNotification, BUG_REPORTS_CHANNEL_ID, BETA_TESTS_GROUP_ID, isSavedMessagesChatId, db, getChatMessagesBasePath, getDisplayName, closeAnimatedModal, ref, get, set, serverTimestamp, update, query, limitToLast, push, orderByChild, equalTo, onValue } from './config.js';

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

window.canModerateChat = function(chatId = orionState.currentChatId, chatData = orionState.currentChatData) {
    const myUid = auth.currentUser?.uid;
    if (!myUid) return false;
    if (window.isGlobalModOrAdmin()) return true;
    const data = chatData || (chatId ? allChatsStore.get(chatId) : null);
    if (!data) return false;
    if (myUid === (data.creatorId || orionState.currentChatCreatorId)) return true;
    const myRole = orionState.currentChatMemberData?.[myUid]?.role ||
        window.currentActiveGroupData?.roles?.[myUid] ||
        window.currentActiveGroupData?.members?.[myUid]?.role ||
        data?.members?.[myUid]?.role ||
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
    return category === 'suggestion'
        ? "Share a feature idea or suggestion..."
        : "Report a bug or glitch (include device & steps)...";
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
    const amICreator = myUid && myUid === orionState.currentChatCreatorId;

    GROUP_ROLES.forEach(role => {
        // Only group creator can grant or assign the 'admin' role
        if (role.id === 'admin' && !amICreator) return;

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
    let muteData = !amIProtectedAdmin && isGroup && groupData && groupData.mutedUsers && groupData.mutedUsers[myUid];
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

        await update(ref(db, `groups/${groupId}/mutedUsers/${targetUserId}`), {
            mutedUntil: mutedUntil,
            reason: reason,
            mutedBy: auth.currentUser.uid,
            timestamp: Date.now()
        });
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
