const admin = require('../functions/node_modules/firebase-admin');
const fs = require('fs');
const path = require('path');

const serviceAccount = require(path.join(__dirname, '../orion-291b5-firebase-adminsdk-fbsvc-1607f47283.json'));

if (!admin.apps.length) {
    admin.initializeApp({
        credential: admin.credential.cert(serviceAccount),
        databaseURL: "https://orion-291b5-default-rtdb.europe-west1.firebasedatabase.app"
    });
}

const db = admin.database();

function loadActiveManifest() {
    const candidates = [
        path.join(__dirname, '../../OrionWeb/version.json'),
        path.join(__dirname, '../version.json')
    ];
    for (const filePath of candidates) {
        try {
            if (fs.existsSync(filePath)) {
                return JSON.parse(fs.readFileSync(filePath, 'utf8'));
            }
        } catch (err) {
            console.warn(`[Updates Policy] Failed reading ${filePath}:`, err.message);
        }
    }
    return null;
}

async function postAnnouncement(version, summary, options = {}) {
    const manifest = loadActiveManifest();
    const manifestMatches = Boolean(manifest && String(manifest.version || '').trim() === String(version).trim());
    const explicitOptIn = options.postToUpdates === true || (manifestMatches && manifest.postToUpdates === true);

    if (!explicitOptIn || (manifestMatches && manifest.postToUpdates === false)) {
        console.log(
            `[Updates Policy] Skipping channel_orion_updates post for v${version} ` +
            `(postToUpdates=${manifestMatches ? String(manifest.postToUpdates) : 'not opted in'}).`
        );
        process.exit(0);
    }

    const channelId = 'channel_orion_updates';
    const messageText = `🚀 Orion Chat v${version} is now available!\n\n${summary}\n\n[UPDATE_VERSION:${version}]\n\nGo to Settings -> Check for Updates to install.`;

    const msgRef = db.ref(`messages/${channelId}`).push();
    const now = Date.now();

    await msgRef.set({
        sender_id: 'system',
        sender_name: 'Orion Updates',
        text: messageText,
        metadata: {
            type: 'app_update',
            version: version
        },
        timestamp: now,
        createdAt: now
    });

    await db.ref(`chats/${channelId}`).update({
        last_message: `🚀 Version v${version} released!`,
        timestamp: now
    });

    console.log(`Successfully posted v${version} announcement to ${channelId} (ID: ${msgRef.key})`);
    process.exit(0);
}

const rawArgs = process.argv.slice(2);
const postToUpdatesFlag = rawArgs.includes('--post-to-updates');
const positionalArgs = rawArgs.filter(a => !a.startsWith('--'));
const version = positionalArgs[0];
const summary = positionalArgs[1];

if (!version || !summary) {
    console.error('Usage: node post-update-announcement.js <version> <summary> [--post-to-updates]');
    process.exit(1);
}

postAnnouncement(version, summary, { postToUpdates: postToUpdatesFlag }).catch(err => {
    console.error("Failed to post announcement:", err);
    process.exit(1);
});
