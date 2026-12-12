/**
 * Orion Chat — Google Apps Script Drive Storage & Retention Backend
 * ------------------------------------------------------------------
 * Deploy as Web App (Execute as: Me, Who has access: Anyone).
 * Optional: Set Script Property `FIREBASE_DB_SECRET` if your RTDB rules
 * require legacy database secret or auth token for REST admin cleanup.
 */

const FIREBASE_RTDB_URL = 'https://orion-291b5-default-rtdb.europe-west1.firebasedatabase.app';
const ORION_MEDIA_FOLDER_NAME = 'Orion Media';
const PERMANENT_SUBFOLDERS = {
  stickers: 'Stickers',
  profile_pics: 'Profile Pics',
  group_pics: 'Group Pics'
};
const RETENTION_DAYS = 5;
const BUG_DOC_ID = '1BkiYojJbO8j0fyIITIN5glI4IET_IsbcOqVzUaIXckM';

function getOrCreateOrionMediaFolder() {
  const iter = DriveApp.getFoldersByName(ORION_MEDIA_FOLDER_NAME);
  if (iter.hasNext()) {
    return iter.next();
  }
  return DriveApp.createFolder(ORION_MEDIA_FOLDER_NAME);
}

function getOrCreateSubfolder(parentFolder, name) {
  const iter = parentFolder.getFoldersByName(name);
  if (iter.hasNext()) {
    return iter.next();
  }
  return parentFolder.createFolder(name);
}

function ensurePermanentSubfolders(mediaFolder) {
  return {
    stickers: getOrCreateSubfolder(mediaFolder, PERMANENT_SUBFOLDERS.stickers),
    profile_pics: getOrCreateSubfolder(mediaFolder, PERMANENT_SUBFOLDERS.profile_pics),
    group_pics: getOrCreateSubfolder(mediaFolder, PERMANENT_SUBFOLDERS.group_pics)
  };
}

function buildFirebaseUrl(path) {
  const cleanPath = String(path || '').replace(/^\/+/, '').replace(/\.json$/, '');
  const base = `${FIREBASE_RTDB_URL}/${cleanPath}.json`;
  const secret = PropertiesService.getScriptProperties().getProperty('FIREBASE_DB_SECRET');
  return secret ? `${base}?auth=${encodeURIComponent(secret)}` : base;
}

function firebaseRequest(method, path, payloadObj) {
  const options = {
    method: method,
    muteHttpExceptions: true,
    contentType: 'application/json'
  };
  if (payloadObj !== undefined) {
    options.payload = JSON.stringify(payloadObj);
  }
  const res = UrlFetchApp.fetch(buildFirebaseUrl(path), options);
  const code = res.getResponseCode();
  const text = res.getContentText();
  if (code < 200 || code >= 300) {
    throw new Error(`Firebase ${method} ${path} failed (${code}): ${text}`);
  }
  return text ? JSON.parse(text) : null;
}

function extractDriveFileId(input) {
  if (!input || typeof input !== 'string') return null;
  let match = input.match(/[?&]id=([a-zA-Z0-9_-]{15,})/);
  if (match) return match[1];
  match = input.match(/\/d\/([a-zA-Z0-9_-]{15,})/);
  if (match) return match[1];
  match = input.match(/^[a-zA-Z0-9_-]{25,}$/);
  if (match) return match[0];
  return null;
}

function collectDriveIdsFromText(text, targetSet) {
  if (!text || typeof text !== 'string') return;
  const regex = /(?:id=|\/d\/)([a-zA-Z0-9_-]{15,})/g;
  let m;
  while ((m = regex.exec(text)) !== null) {
    targetSet[m[1]] = true;
  }
}

function resolveTargetMediaFolder(folderTypeRaw) {
  const mediaFolder = getOrCreateOrionMediaFolder();
  const folderType = String(folderTypeRaw || 'chat').toLowerCase();
  if (PERMANENT_SUBFOLDERS[folderType]) {
    return {
      folder: getOrCreateSubfolder(mediaFolder, PERMANENT_SUBFOLDERS[folderType]),
      folderType: folderType
    };
  }
  return { folder: mediaFolder, folderType: folderType };
}

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function parsePostRequestPayload(e) {
  const params = (e && e.parameter && typeof e.parameter === 'object') ? e.parameter : {};
  let bodyObj = {};
  const rawContents = (e && e.postData && typeof e.postData.contents === 'string')
    ? e.postData.contents.trim()
    : '';

  if (rawContents) {
    try {
      const parsed = JSON.parse(rawContents);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        bodyObj = parsed;
      }
    } catch (_) {
      // Fallback for form-encoded bodies (`application/x-www-form-urlencoded`)
      if (rawContents.indexOf('=') !== -1) {
        const formObj = {};
        rawContents.split('&').forEach((pair) => {
          if (!pair) return;
          const eqIdx = pair.indexOf('=');
          const rawKey = eqIdx === -1 ? pair : pair.slice(0, eqIdx);
          const rawVal = eqIdx === -1 ? '' : pair.slice(eqIdx + 1);
          try {
            const key = decodeURIComponent(rawKey.replace(/\+/g, ' '));
            const val = decodeURIComponent(rawVal.replace(/\+/g, ' '));
            formObj[key] = val;
          } catch (_) {
            formObj[rawKey] = rawVal;
          }
        });
        bodyObj = formObj;
      }
    }
  }

  const merged = Object.assign({}, params, bodyObj);
  if (typeof merged.payload === 'string' && merged.payload.trim().startsWith('{')) {
    try {
      const nested = JSON.parse(merged.payload);
      if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
        Object.assign(merged, nested);
      }
    } catch (_) {}
  }
  return merged;
}

/**
 * Handles file uploads from Orion Chat (`uploadMediaToDrive` & resumable chunked uploads).
 * Actions:
 *  - logBugReport: { action: 'logBugReport', username, appVersion, platform, message }
 *  - initResumableUpload: { action: 'initResumableUpload', filename, mimeType, folderType, origin }
 *  - finalizeResumableUpload: { action: 'finalizeResumableUpload', fileId }
 *  - default (base64): { filename, mimeType, base64, folderType }
 * NOTE: After updating this file, redeploy as a NEW VERSION in Apps Script Editor
 *       (Execute as: Me, Who has access: Anyone) so the new actions go live.
 */
function doPost(e) {
  try {
    const payload = parsePostRequestPayload(e);
    let data = payload;
    if (e && e.postData && typeof e.postData.contents === 'string') {
      try {
        const rawJson = JSON.parse(e.postData.contents);
        if (rawJson && typeof rawJson === 'object' && !Array.isArray(rawJson)) {
          data = Object.assign({}, payload, rawJson);
        }
      } catch (_) {}
    }
    const action = String(data.action || (e && e.parameter && e.parameter.action) || '').trim();

    const BUG_REPORT_SECRET = PropertiesService.getScriptProperties().getProperty('BUG_REPORT_SECRET') || '';
    const UPLOAD_SECRET = PropertiesService.getScriptProperties().getProperty('ORION_UPLOAD_SECRET') || BUG_REPORT_SECRET || '';

    if (action === 'logBugReport') {
      if (BUG_REPORT_SECRET && data.secret !== BUG_REPORT_SECRET) {
        return jsonResponse({ ok: false, success: false, status: 401, error: 'Unauthorized' });
      }
      const doc = DocumentApp.openById(BUG_DOC_ID);
      const body = doc.getBody();
      const tz = Session.getScriptTimeZone() || 'UTC';
      const timestamp = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd HH:mm:ss z');
      const safeUser = String(data.username || 'Unknown User').replace(/[\r\n]+/g, ' ').trim().slice(0, 64);
      const safeVer = String(data.appVersion || 'unknown').replace(/[\r\n]+/g, ' ').trim().slice(0, 32);
      const safePlat = String(data.platform || 'unknown').replace(/[\r\n]+/g, ' ').trim().slice(0, 32);
      const cleanReport = String(data.message || '')
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
        .trim()
        .slice(0, 1500);

      body.appendHorizontalRule();
      const headerPara = body.appendParagraph(`[${timestamp}] ${safeUser} (${safeVer} · ${safePlat})`);
      headerPara.editAsText().setBold(true);
      const reportPara = body.appendParagraph(cleanReport || '(empty report)');
      reportPara.editAsText().setBold(false);
      doc.saveAndClose();

      return ContentService.createTextOutput(JSON.stringify({ ok: true }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    if (action === 'initResumableUpload') {
      if (UPLOAD_SECRET && data.secret !== UPLOAD_SECRET) {
        return jsonResponse({ success: false, status: 401, error: 'Unauthorized' });
      }
      const maxBytes = Number(data.maxBytes || 0);
      const declaredSize = Number(data.fileSize || 0);
      if (maxBytes > 0 && declaredSize > maxBytes) {
        return jsonResponse({ success: false, code: 413, error: 'File exceeds tier upload limit' });
      }
      const resolved = resolveTargetMediaFolder(payload.folderType || payload.mediaCategory || 'chat');
      const folderId = resolved.folder.getId();
      const driveInitHeaders = {
        Authorization: 'Bearer ' + ScriptApp.getOAuthToken(),
        Origin: payload.origin || '*'
      };
      if (declaredSize > 0) {
        driveInitHeaders['X-Upload-Content-Length'] = String(declaredSize);
      }
      const response = UrlFetchApp.fetch(
        'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable',
        {
          method: 'post',
          contentType: 'application/json; charset=UTF-8',
          headers: driveInitHeaders,
          payload: JSON.stringify({
            name: payload.filename || `orion_${Date.now()}`,
            mimeType: payload.mimeType || 'application/octet-stream',
            parents: [folderId]
          }),
          muteHttpExceptions: true
        }
      );

      const status = response.getResponseCode();
      const headers = response.getHeaders() || {};
      const uploadUrl = headers['Location'] || headers['location'] || '';

      if (status < 200 || status >= 300 || !uploadUrl) {
        return jsonResponse({
          success: false,
          error: `Drive resumable init failed (${status}): ${response.getContentText()}`
        });
      }

      return jsonResponse({
        success: true,
        uploadUrl: uploadUrl,
        folderType: resolved.folderType
      });
    }

    if (action === 'finalizeResumableUpload') {
      if (UPLOAD_SECRET && data.secret !== UPLOAD_SECRET) {
        return jsonResponse({ success: false, status: 401, error: 'Unauthorized' });
      }
      const fileId = payload.fileId ? String(payload.fileId).trim() : '';
      if (!fileId) {
        return jsonResponse({
          success: false,
          error: 'Missing fileId'
        });
      }

      const uploadedFile = DriveApp.getFileById(fileId);
      const maxBytes = Number(data.maxBytes || 0);
      if (maxBytes > 0 && uploadedFile.getSize() > maxBytes) {
        uploadedFile.setTrashed(true);
        return jsonResponse({
          success: false,
          code: 413,
          error: 'File exceeds tier upload limit'
        });
      }

      uploadedFile.setSharing(
        DriveApp.Access.ANYONE_WITH_LINK,
        DriveApp.Permission.VIEW
      );

      return jsonResponse({
        success: true,
        id: fileId,
        url: 'https://drive.google.com/uc?export=download&id=' + fileId
      });
    }

    if (UPLOAD_SECRET && data.secret !== UPLOAD_SECRET) {
      return jsonResponse({ success: false, status: 401, error: 'Unauthorized' });
    }

    let rawBase64 = payload.base64 || payload.fileData || payload.data ||
      (e && e.parameter && (e.parameter.base64 || e.parameter.fileData || e.parameter.data)) || '';
    if (typeof rawBase64 === 'string') {
      rawBase64 = rawBase64.replace(/^data:[^;]*;base64,/i, '').replace(/\s+/g, '');
    } else {
      rawBase64 = '';
    }

    if (!rawBase64) {
      return jsonResponse({
        success: false,
        error: 'Missing base64 file payload'
      });
    }

    const resolved = resolveTargetMediaFolder(payload.folderType || payload.mediaCategory || 'chat');
    const targetFolder = resolved.folder;

    const bytes = Utilities.base64Decode(rawBase64);
    const mimeType = payload.mimeType || 'application/octet-stream';
    const filename = payload.filename || `orion_${Date.now()}`;
    const blob = Utilities.newBlob(bytes, mimeType, filename);

    const file = targetFolder.createFile(blob);
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);

    const fileId = file.getId();
    const fileUrl = `https://drive.google.com/uc?export=download&id=${fileId}`;

    return jsonResponse({
      success: true,
      id: fileId,
      url: fileUrl,
      folderType: resolved.folderType
    });
  } catch (err) {
    return jsonResponse({
      success: false,
      error: err && err.message ? err.message : String(err)
    });
  }
}

/**
 * 5-Day Retention Cleanup (Time-driven trigger):
 * - Protects all pinned messages (chats/{chatId}/pinnedMessages & legacy pinnedMessageId)
 * - Protects Drive files referenced by pinned messages
 * - Only cleans direct files in 'Orion Media' root (never Stickers, Profile Pics, or Group Pics)
 */
function cleanupFirebaseMessages() {
  const cutoffMs = Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000;
  const chats = firebaseRequest('GET', 'chats') || {};
  const protectedFileIds = {};
  let deletedMessageCount = 0;

  Object.keys(chats).forEach((chatId) => {
    const chat = chats[chatId] || {};
    const pinnedSet = {};

    if (Array.isArray(chat.pinnedMessages)) {
      chat.pinnedMessages.forEach((pid) => {
        if (pid) pinnedSet[String(pid)] = true;
      });
    } else if (chat.pinnedMessages && typeof chat.pinnedMessages === 'object') {
      Object.values(chat.pinnedMessages).forEach((pid) => {
        if (pid) pinnedSet[String(pid)] = true;
      });
    }
    if (chat.pinnedMessageId) {
      pinnedSet[String(chat.pinnedMessageId)] = true;
    }

    const messages = firebaseRequest('GET', `messages/${chatId}`) || {};
    const patchDeletes = {};
    let hasDeletes = false;

    Object.keys(messages).forEach((msgId) => {
      const msg = messages[msgId];
      if (!msg || typeof msg !== 'object') return;

      if (pinnedSet[msgId]) {
        // Protect pinned messages and any Drive files they reference
        const imgId = extractDriveFileId(msg.imageUrl);
        const vidId = extractDriveFileId(msg.videoUrl);
        const fileId = msg.fileId || extractDriveFileId(msg.fileUrl);
        if (imgId) protectedFileIds[imgId] = true;
        if (vidId) protectedFileIds[vidId] = true;
        if (fileId) protectedFileIds[fileId] = true;
        collectDriveIdsFromText(msg.text, protectedFileIds);
        return;
      }

      if (chatId === 'channel_orion_updates' || chatId === 'channel_bug_reports') return;

      const ts = Number(msg.timestamp || msg.createdAt || 0);
      if (ts > 0 && ts < cutoffMs) {
        patchDeletes[msgId] = null;
        hasDeletes = true;
        deletedMessageCount++;
      }
    });

    if (hasDeletes) {
      firebaseRequest('PATCH', `messages/${chatId}`, patchDeletes);
    }
  });

  // Clean ONLY direct child files of 'Orion Media' root (subfolders are never iterated)
  const mediaFolder = getOrCreateOrionMediaFolder();
  const rootFiles = mediaFolder.getFiles();
  let trashedDriveFiles = 0;

  while (rootFiles.hasNext()) {
    const file = rootFiles.next();
    const fid = file.getId();
    if (protectedFileIds[fid]) continue;
    if (file.getDateCreated().getTime() < cutoffMs) {
      file.setTrashed(true);
      trashedDriveFiles++;
    }
  }

  Logger.log(
    `[cleanupFirebaseMessages] Deleted ${deletedMessageCount} expired messages; ` +
    `trashed ${trashedDriveFiles} root Drive files; protected ${Object.keys(protectedFileIds).length} pinned Drive IDs.`
  );
}

/**
 * ONE-TIME MIGRATION CLEANUP:
 * 1. Ensures 'Stickers', 'Profile Pics', and 'Group Pics' exist inside 'Orion Media'.
 * 2. Finds existing sticker, user profilePic, and group/chat profilePic Drive IDs in Firebase and trashes them.
 * 3. Clears any existing files inside the 3 permanent subfolders.
 * 4. Clears old sticker nodes (sticker_metadata, stickerStats, user_stickers, stickers)
 *    and strips old profilePic/avatar/photoURL/icon fields from users, groups, and chats.
 */
function resetOldPermanentMediaOnce() {
  const mediaFolder = getOrCreateOrionMediaFolder();
  const subfolders = ensurePermanentSubfolders(mediaFolder);

  const fileIdsToTrash = {};

  // 1. Inspect existing stickers in Firebase (sticker_metadata + legacy stickers)
  const stickerMeta = firebaseRequest('GET', 'sticker_metadata') || {};
  Object.keys(stickerMeta).forEach((sid) => {
    const s = stickerMeta[sid];
    if (!s || typeof s !== 'object') return;
    const id1 = extractDriveFileId(s.storagePath);
    const id2 = extractDriveFileId(s.thumbnailStoragePath);
    if (id1) fileIdsToTrash[id1] = true;
    if (id2) fileIdsToTrash[id2] = true;
  });

  const legacyStickers = firebaseRequest('GET', 'stickers') || {};
  Object.keys(legacyStickers).forEach((sid) => {
    const s = legacyStickers[sid];
    if (!s || typeof s !== 'object') return;
    const id1 = extractDriveFileId(s.url || s.storagePath);
    const id2 = extractDriveFileId(s.thumbnailStoragePath);
    if (id1) fileIdsToTrash[id1] = true;
    if (id2) fileIdsToTrash[id2] = true;
  });

  // 2. Inspect existing user profile pictures in Firebase
  const users = firebaseRequest('GET', 'users') || {};
  const userPatch = {};
  let clearedUsers = 0;
  Object.keys(users).forEach((uid) => {
    const u = users[uid];
    if (!u || typeof u !== 'object') return;
    ['profilePic', 'avatar', 'photoURL'].forEach((field) => {
      if (u[field]) {
        const fid = extractDriveFileId(u[field]);
        if (fid) fileIdsToTrash[fid] = true;
        userPatch[`${uid}/${field}`] = null;
        clearedUsers++;
      }
    });
  });

  // 3. Inspect existing group & chat pictures in Firebase
  const groups = firebaseRequest('GET', 'groups') || {};
  const groupPatch = {};
  let clearedGroups = 0;
  Object.keys(groups).forEach((gid) => {
    const g = groups[gid];
    if (!g || typeof g !== 'object') return;
    ['profilePic', 'avatar', 'icon'].forEach((field) => {
      if (g[field]) {
        const fid = extractDriveFileId(g[field]);
        if (fid) fileIdsToTrash[fid] = true;
        groupPatch[`${gid}/${field}`] = null;
        clearedGroups++;
      }
    });
  });

  const chats = firebaseRequest('GET', 'chats') || {};
  const chatPatch = {};
  let clearedChats = 0;
  Object.keys(chats).forEach((cid) => {
    const c = chats[cid];
    if (!c || typeof c !== 'object') return;
    ['profilePic', 'avatar', 'icon'].forEach((field) => {
      if (c[field]) {
        const fid = extractDriveFileId(c[field]);
        if (fid) fileIdsToTrash[fid] = true;
        chatPatch[`${cid}/${field}`] = null;
        clearedChats++;
      }
    });
  });

  // Trash extracted Drive file IDs
  let trashedCount = 0;
  Object.keys(fileIdsToTrash).forEach((fid) => {
    try {
      DriveApp.getFileById(fid).setTrashed(true);
      trashedCount++;
    } catch (e) {
      Logger.log(`[resetOldPermanentMediaOnce] Could not trash Drive file ${fid}: ${e}`);
    }
  });

  // Also clear any existing files inside the 3 permanent subfolders
  let clearedSubfolderFiles = 0;
  Object.keys(subfolders).forEach((key) => {
    const iter = subfolders[key].getFiles();
    while (iter.hasNext()) {
      iter.next().setTrashed(true);
      clearedSubfolderFiles++;
    }
  });

  // Clear old sticker nodes in Firebase
  firebaseRequest('DELETE', 'sticker_metadata');
  firebaseRequest('DELETE', 'stickerStats');
  firebaseRequest('DELETE', 'user_stickers');
  firebaseRequest('DELETE', 'stickers');

  // Strip old profile/group/chat picture fields via PATCH
  if (Object.keys(userPatch).length > 0) firebaseRequest('PATCH', 'users', userPatch);
  if (Object.keys(groupPatch).length > 0) firebaseRequest('PATCH', 'groups', groupPatch);
  if (Object.keys(chatPatch).length > 0) firebaseRequest('PATCH', 'chats', chatPatch);

  Logger.log(
    `[resetOldPermanentMediaOnce] Subfolders ensured (Stickers, Profile Pics, Group Pics). ` +
    `Trashed ${trashedCount} Firebase-referenced Drive files + ${clearedSubfolderFiles} subfolder files. ` +
    `Cleared sticker nodes and removed ${clearedUsers} user, ${clearedGroups} group, and ${clearedChats} chat picture fields.`
  );
}
