/**
 * Cloudflare Worker for Orion Chat
 * - FCM HTTP v1 Push Notifications
 * - OTA Bundle Proxy & Drive Media Download/Streaming Proxy
 * - Zero-Dependency Web Crypto Firebase ID Token Verification & RTDB Tier Lookup
 * - Server-Side Tiered File Upload Enforcement (Admin: 200 MB, Premium: 100 MB, Basic: 25 MB)
 * - Rate-Limited #bugs-suggestions Proxy (60s per UID)
 */

// Cache Google OAuth2 access token to avoid signing and fetching on every request
let cachedToken = null;
let tokenExpiresAt = 0;
let cachedRtdbToken = null;
let rtdbTokenExpiresAt = 0;

// In-memory JWK cache + per-isolate bug report cooldown fallback
let cachedJwks = null;
let jwksExpiresAt = 0;
const bugReportCooldownMap = new Map();

const DEFAULT_FIREBASE_PROJECT_ID = "orion-291b5";
const DEFAULT_FIREBASE_RTDB_URL = "https://orion-291b5-default-rtdb.europe-west1.firebasedatabase.app";
const DEFAULT_APPS_SCRIPT_URL =
  "https://script.google.com/macros/s/AKfycbxDcRkn7dmnMZZu8jBN6FPVlumcmItLmH8Is3sbLT0BmczefkJp_LQBTCycI2a77tvwUg/exec";
const FIREBASE_JWKS_URL =
  "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";

const BASIC_UPLOAD_LIMIT_MB = 25;
const PREMIUM_UPLOAD_LIMIT_MB = 100;
const ADMIN_UPLOAD_LIMIT_MB = 200;
const MAX_RESUMABLE_CHUNK_BYTES = 16 * 1024 * 1024;
const MAX_BUG_REPORT_CHARS = 1500;
const BUG_REPORT_COOLDOWN_SECONDS = 60;
const RESUMABLE_SESSION_TTL_MS = 2 * 60 * 60 * 1000;

const ALLOWED_CORS_ORIGINS = new Set([
  "https://orion.gaim.workers.dev",
  "https://orion-web.pages.dev",
  "https://localhost",
  "http://localhost",
  "capacitor://localhost",
  "http://127.0.0.1",
]);

function getAllowedOrigin(request) {
  const origin = String(request?.headers?.get?.("Origin") || "").trim();
  if (!origin) return "https://orion.gaim.workers.dev";
  if (ALLOWED_CORS_ORIGINS.has(origin)) return origin;
  if (/^https:\/\/[a-z0-9-]+\.orion-web\.pages\.dev$/i.test(origin)) return origin;
  if (/^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(origin)) return origin;
  return "";
}

function buildCorsHeaders(request) {
  const allowedOrigin = getAllowedOrigin(request);
  const headers = {
    "Access-Control-Allow-Methods": "GET, POST, PUT, HEAD, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Upload-Content-Length, Content-Range, Range, Cache-Control, Pragma",
    "Access-Control-Expose-Headers": "Content-Disposition, Content-Length, Content-Type, Content-Range, Accept-Ranges, Range, Retry-After",
    "Vary": "Origin",
  };
  if (allowedOrigin) {
    headers["Access-Control-Allow-Origin"] = allowedOrigin;
  }
  return headers;
}

const corsHeaders = {
  "Access-Control-Allow-Origin": "https://orion.gaim.workers.dev",
  "Access-Control-Allow-Methods": "GET, POST, PUT, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Upload-Content-Length, Content-Range, Range, Cache-Control, Pragma",
  "Access-Control-Expose-Headers": "Content-Disposition, Content-Length, Content-Type, Content-Range, Accept-Ranges, Range, Retry-After",
};

function jsonResponse(bodyObj, status = 200, extraHeaders = {}, request = null) {
  const ch = request ? buildCorsHeaders(request) : corsHeaders;
  return new Response(JSON.stringify(bodyObj), {
    status,
    headers: {
      ...ch,
      "Content-Type": "application/json",
      ...extraHeaders,
    },
  });
}

function base64UrlEncode(data) {
  let base64 = "";
  if (typeof data === "string") {
    const bytes = new TextEncoder().encode(data);
    let binary = "";
    for (let i = 0; i < bytes.byteLength; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    base64 = btoa(binary);
  } else {
    const bytes = new Uint8Array(data);
    let binary = "";
    for (let i = 0; i < bytes.byteLength; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    base64 = btoa(binary);
  }
  return base64.replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function base64UrlDecodeToUint8Array(b64url) {
  let b64 = String(b64url || "").replace(/-/g, "+").replace(/_/g, "/");
  while (b64.length % 4 !== 0) {
    b64 += "=";
  }
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function decodeJwtPart(b64url) {
  const bytes = base64UrlDecodeToUint8Array(b64url);
  return JSON.parse(new TextDecoder().decode(bytes));
}

function estimateBase64DecodedBytes(b64Raw) {
  const cleaned = String(b64Raw || "")
    .replace(/^data:[^;]*;base64,/i, "")
    .replace(/\s+/g, "");
  if (!cleaned) return 0;
  let padding = 0;
  if (cleaned.endsWith("==")) padding = 2;
  else if (cleaned.endsWith("=")) padding = 1;
  return Math.max(0, Math.floor((cleaned.length * 3) / 4) - padding);
}

function pemToArrayBuffer(pem) {
  const b64 = pem
    .replace(/-----BEGIN [A-Z ]+-----/g, "")
    .replace(/-----END [A-Z ]+-----/g, "")
    .replace(/\s+/g, "");
  const binary = atob(b64);
  const buffer = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    buffer[i] = binary.charCodeAt(i);
  }
  return buffer.buffer;
}

function parseCacheMaxAge(cacheControlHeader) {
  const m = String(cacheControlHeader || "").match(/max-age=(\d+)/i);
  return m ? Math.max(60, Number(m[1])) : 300;
}

async function fetchFirebaseJwks(forceRefresh = false) {
  const nowSec = Math.floor(Date.now() / 1000);
  if (!forceRefresh && cachedJwks && jwksExpiresAt > nowSec + 10) {
    return cachedJwks;
  }

  const cache = typeof caches !== "undefined" ? caches.default : null;
  const cacheReq = new Request(FIREBASE_JWKS_URL, { method: "GET" });

  if (!forceRefresh && cache) {
    try {
      const cachedRes = await cache.match(cacheReq);
      if (cachedRes && cachedRes.ok) {
        const data = await cachedRes.json();
        if (Array.isArray(data?.keys) && data.keys.length > 0) {
          const maxAge = parseCacheMaxAge(cachedRes.headers.get("Cache-Control"));
          cachedJwks = data.keys;
          jwksExpiresAt = nowSec + Math.min(maxAge, 3600);
          return cachedJwks;
        }
      }
    } catch (_) {}
  }

  const upstream = await fetch(FIREBASE_JWKS_URL, {
    method: "GET",
    headers: { Accept: "application/json" },
  });
  if (!upstream.ok) {
    throw new Error(`Failed to fetch Firebase JWKs (${upstream.status})`);
  }

  const maxAge = parseCacheMaxAge(upstream.headers.get("Cache-Control"));
  const bodyText = await upstream.text();
  const parsed = JSON.parse(bodyText);
  if (!Array.isArray(parsed?.keys) || parsed.keys.length === 0) {
    throw new Error("Invalid Firebase JWKs payload");
  }

  cachedJwks = parsed.keys;
  jwksExpiresAt = nowSec + maxAge;

  if (cache) {
    try {
      const toCache = new Response(bodyText, {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": `public, max-age=${maxAge}`,
        },
      });
      await cache.put(cacheReq, toCache);
    } catch (_) {}
  }

  return cachedJwks;
}

/**
 * Zero-dependency Web Crypto Firebase ID Token verification.
 * Returns { ok: true, uid, email, idToken, claims } or { ok: false, response }.
 */
async function verifyFirebaseIdToken(request, env) {
  const authHeader = request.headers.get("Authorization") || "";
  const match = authHeader.match(/^Bearer\s+([^\s]+)$/i);
  if (!match) {
    return {
      ok: false,
      response: jsonResponse({ error: "Missing or malformed Authorization Bearer token" }, 401),
    };
  }

  const idToken = match[1].trim();
  const parts = idToken.split(".");
  if (parts.length !== 3) {
    return {
      ok: false,
      response: jsonResponse({ error: "Invalid Firebase ID token format" }, 401),
    };
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  let header;
  let payload;
  try {
    header = decodeJwtPart(headerB64);
    payload = decodeJwtPart(payloadB64);
  } catch (_) {
    return {
      ok: false,
      response: jsonResponse({ error: "Malformed Firebase ID token encoding" }, 401),
    };
  }

  if (!header || header.alg !== "RS256" || typeof header.kid !== "string" || !header.kid) {
    return {
      ok: false,
      response: jsonResponse({ error: "Unsupported Firebase ID token header" }, 401),
    };
  }

  const projectId = String(env.FIREBASE_PROJECT_ID || DEFAULT_FIREBASE_PROJECT_ID).trim();
  const expectedIss = `https://securetoken.google.com/${projectId}`;
  const nowSec = Math.floor(Date.now() / 1000);

  if (
    !payload ||
    payload.iss !== expectedIss ||
    payload.aud !== projectId ||
    typeof payload.exp !== "number" ||
    payload.exp <= nowSec ||
    typeof payload.iat !== "number" ||
    payload.iat > nowSec + 60 ||
    typeof payload.sub !== "string" ||
    payload.sub.trim().length === 0 ||
    payload.sub.length > 128
  ) {
    return {
      ok: false,
      response: jsonResponse({ error: "Invalid or expired Firebase ID token claims" }, 401),
    };
  }

  if (typeof payload.auth_time === "number" && payload.auth_time > nowSec + 60) {
    return {
      ok: false,
      response: jsonResponse({ error: "Invalid Firebase ID token auth_time" }, 401),
    };
  }

  try {
    let keys = await fetchFirebaseJwks(false);
    let jwk = keys.find((k) => k && k.kid === header.kid);
    if (!jwk) {
      keys = await fetchFirebaseJwks(true);
      jwk = keys.find((k) => k && k.kid === header.kid);
    }
    if (!jwk) {
      return {
        ok: false,
        response: jsonResponse({ error: "Unknown Firebase signing key" }, 401),
      };
    }

    const cryptoKey = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"]
    );

    const signedBytes = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
    const signatureBytes = base64UrlDecodeToUint8Array(signatureB64);
    const verified = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      cryptoKey,
      signatureBytes,
      signedBytes
    );

    if (!verified) {
      return {
        ok: false,
        response: jsonResponse({ error: "Firebase ID token signature verification failed" }, 401),
      };
    }

    return {
      ok: true,
      uid: payload.sub.trim(),
      email: typeof payload.email === "string" ? payload.email : "",
      idToken,
      claims: payload,
    };
  } catch (err) {
    return {
      ok: false,
      response: jsonResponse({ error: `Token verification failed: ${err.message || "unauthorized"}` }, 401),
    };
  }
}

/**
 * Reads authoritative user tier from Firebase RTDB using the caller's verified ID token.
 * NEVER trusts client-supplied role/tier headers or body fields.
 */
async function getVerifiedUserTier(uid, idToken, env) {
  const rtdbBase = String(env.FIREBASE_RTDB_URL || DEFAULT_FIREBASE_RTDB_URL)
    .trim()
    .replace(/\/+$/, "");
  const profileUrl = `${rtdbBase}/users/${encodeURIComponent(uid)}.json?auth=${encodeURIComponent(idToken)}`;

  const res = await fetch(profileUrl, {
    method: "GET",
    headers: { Accept: "application/json" },
  });

  if (!res.ok) {
    throw new Error(`RTDB profile lookup failed (${res.status})`);
  }

  const profile = (await res.json()) || {};
  const isAdmin =
    profile.role === "admin" ||
    profile.isAdmin === true ||
    String(profile.isAdmin).toLowerCase() === "true";

  const isPremium =
    !isAdmin &&
    (profile.type === "Premium" ||
      profile.isPremium === true ||
      String(profile.isPremium).toLowerCase() === "true");

  let tier = "Basic";
  let maxMB = BASIC_UPLOAD_LIMIT_MB;
  if (isAdmin) {
    tier = "Admin";
    maxMB = ADMIN_UPLOAD_LIMIT_MB;
  } else if (isPremium) {
    tier = "Premium";
    maxMB = PREMIUM_UPLOAD_LIMIT_MB;
  }

  return {
    tier,
    maxMB,
    maxBytes: maxMB * 1024 * 1024,
    isAdmin,
    isPremium,
    profile,
  };
}

function getResumableHmacSecret(env) {
  const secret = String(
    env.RESUMABLE_SESSION_SECRET ||
      env.BUG_REPORT_SECRET ||
      env.FIREBASE_PRIVATE_KEY ||
      ""
  ).trim();
  if (!secret) {
    throw new Error("Server secret missing for resumable upload session signing");
  }
  return secret;
}

async function signResumableSession(payloadObj, env) {
  const payloadB64 = base64UrlEncode(JSON.stringify(payloadObj));
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(getResumableHmacSecret(env)),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payloadB64));
  return `${payloadB64}.${base64UrlEncode(sig)}`;
}

async function verifyResumableSession(token, env) {
  const parts = String(token || "").split(".");
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(getResumableHmacSecret(env)),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"]
  );
  const sigBytes = base64UrlDecodeToUint8Array(sigB64);
  const ok = await crypto.subtle.verify("HMAC", key, sigBytes, new TextEncoder().encode(payloadB64));
  if (!ok) return null;
  const parsed = decodeJwtPart(payloadB64);
  if (!parsed || typeof parsed.u !== "string" || typeof parsed.uid !== "string") return null;
  if (!/^https:\/\/www\.googleapis\.com\/upload\/drive\//i.test(parsed.u)) return null;
  if (typeof parsed.exp !== "number" || parsed.exp < Date.now()) return null;
  return parsed;
}

function parsePositiveIntHeader(val) {
  if (val === null || val === undefined || val === "") return null;
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.floor(n);
}

function parseContentRangeHeader(rangeStr) {
  const m = String(rangeStr || "").match(/^bytes\s+(\d+)-(\d+)\/(\d+)$/i);
  if (!m) return null;
  const start = Number(m[1]);
  const end = Number(m[2]);
  const total = Number(m[3]);
  if (!Number.isFinite(start) || !Number.isFinite(end) || !Number.isFinite(total)) return null;
  if (start > end || end >= total || total <= 0) return null;
  return { start, end, total };
}

function buildPayloadTooLargeResponse(maxMB, tier) {
  return jsonResponse(
    {
      error: "File exceeds your tier upload limit",
      maxMB,
      tier,
    },
    413
  );
}

async function checkBugReportCooldown(uid, env) {
  const nowMs = Date.now();
  const cooldownMs = BUG_REPORT_COOLDOWN_SECONDS * 1000;
  const kv = env.ORION_RATE_LIMIT_KV || env.RATE_LIMIT_KV || null;

  if (kv && typeof kv.get === "function") {
    try {
      const stored = await kv.get(`bug_rl:${uid}`);
      if (stored) {
        const lastMs = Number(stored);
        if (Number.isFinite(lastMs) && nowMs - lastMs < cooldownMs) {
          return Math.max(1, Math.ceil((cooldownMs - (nowMs - lastMs)) / 1000));
        }
      }
    } catch (_) {}
  }

  const memLast = bugReportCooldownMap.get(uid);
  if (typeof memLast === "number" && nowMs - memLast < cooldownMs) {
    return Math.max(1, Math.ceil((cooldownMs - (nowMs - memLast)) / 1000));
  }

  if (typeof caches !== "undefined" && caches.default) {
    try {
      const cacheReq = new Request(`https://rate-limit.orion.internal/bug-report/${encodeURIComponent(uid)}`);
      const hit = await caches.default.match(cacheReq);
      if (hit && hit.ok) {
        const data = await hit.json();
        const lastMs = Number(data?.lastSentAt || 0);
        if (Number.isFinite(lastMs) && nowMs - lastMs < cooldownMs) {
          return Math.max(1, Math.ceil((cooldownMs - (nowMs - lastMs)) / 1000));
        }
      }
    } catch (_) {}
  }

  return 0;
}

async function recordBugReportCooldown(uid, env) {
  const nowMs = Date.now();
  bugReportCooldownMap.set(uid, nowMs);

  const kv = env.ORION_RATE_LIMIT_KV || env.RATE_LIMIT_KV || null;
  if (kv && typeof kv.put === "function") {
    try {
      await kv.put(`bug_rl:${uid}`, String(nowMs), { expirationTtl: BUG_REPORT_COOLDOWN_SECONDS });
    } catch (_) {}
  }

  if (typeof caches !== "undefined" && caches.default) {
    try {
      const cacheReq = new Request(`https://rate-limit.orion.internal/bug-report/${encodeURIComponent(uid)}`);
      const res = new Response(JSON.stringify({ lastSentAt: nowMs }), {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": `public, max-age=${BUG_REPORT_COOLDOWN_SECONDS}`,
        },
      });
      await caches.default.put(cacheReq, res);
    } catch (_) {}
  }
}

async function callAppsScriptJson(appsScriptUrl, payloadObj) {
  const upstream = await fetch(appsScriptUrl, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    redirect: "follow",
    body: JSON.stringify(payloadObj),
  });
  const text = await upstream.text();
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch (_) {}
  return { ok: upstream.ok, status: upstream.status, text, json: parsed };
}

async function handleProtectedUploadRequest(request, url, env) {
  const authResult = await verifyFirebaseIdToken(request, env);
  if (!authResult.ok) return authResult.response;

  let tierInfo;
  try {
    tierInfo = await getVerifiedUserTier(authResult.uid, authResult.idToken, env);
  } catch (err) {
    return jsonResponse({ error: `Failed to verify upload tier: ${err.message}` }, 502);
  }

  const appsScriptUrl = String(env.APPS_SCRIPT_URL || DEFAULT_APPS_SCRIPT_URL).trim();

  // Streaming Resumable Chunk Proxy: PUT /api/upload/chunk?session=...
  if (request.method === "PUT" && url.pathname === "/api/upload/chunk") {
    const sessionToken = url.searchParams.get("session") || "";
    const session = await verifyResumableSession(sessionToken, env);
    if (!session || session.uid !== authResult.uid) {
      return jsonResponse({ error: "Invalid or expired upload session" }, 401);
    }

    const contentRangeRaw = request.headers.get("Content-Range") || "";
    const parsedRange = parseContentRangeHeader(contentRangeRaw);
    const headerUploadLen = parsePositiveIntHeader(request.headers.get("X-Upload-Content-Length"));
    const contentLength = parsePositiveIntHeader(request.headers.get("Content-Length"));

    if (!parsedRange) {
      return jsonResponse({ error: "Valid Content-Range header is required" }, 400);
    }
    if (
      parsedRange.total > tierInfo.maxBytes ||
      parsedRange.end + 1 > tierInfo.maxBytes ||
      (headerUploadLen !== null && headerUploadLen > tierInfo.maxBytes) ||
      (session.maxBytes && parsedRange.total > session.maxBytes)
    ) {
      return buildPayloadTooLargeResponse(tierInfo.maxMB, tierInfo.tier);
    }

    const expectedChunkSize = parsedRange.end - parsedRange.start + 1;
    if (expectedChunkSize > MAX_RESUMABLE_CHUNK_BYTES || (contentLength !== null && contentLength > MAX_RESUMABLE_CHUNK_BYTES)) {
      return jsonResponse({ error: "Chunk size exceeds maximum allowed 16 MB" }, 413);
    }

    const chunkBuffer = await request.arrayBuffer();
    if (chunkBuffer.byteLength > MAX_RESUMABLE_CHUNK_BYTES) {
      return jsonResponse({ error: "Chunk size exceeds maximum allowed 16 MB" }, 413);
    }
    if (parsedRange.start + chunkBuffer.byteLength > tierInfo.maxBytes) {
      return buildPayloadTooLargeResponse(tierInfo.maxMB, tierInfo.tier);
    }

    const driveRes = await fetch(session.u, {
      method: "PUT",
      redirect: "manual",
      headers: {
        "Content-Range": contentRangeRaw,
        "Content-Length": String(chunkBuffer.byteLength),
      },
      body: chunkBuffer,
    });

    const driveBody = await driveRes.text();
    const outHeaders = {
      ...corsHeaders,
      "Content-Type": driveRes.headers.get("content-type") || "application/json",
    };
    const rangeHeader = driveRes.headers.get("Range") || driveRes.headers.get("range");
    if (rangeHeader) {
      outHeaders["Range"] = rangeHeader;
    }

    return new Response(driveBody, {
      status: driveRes.status,
      headers: outHeaders,
    });
  }

  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  const headerDeclaredBytes = parsePositiveIntHeader(request.headers.get("X-Upload-Content-Length"));
  const contentLengthBytes = parsePositiveIntHeader(request.headers.get("Content-Length"));

  // Fast pre-check against headers before reading body
  if (headerDeclaredBytes !== null && headerDeclaredBytes > tierInfo.maxBytes) {
    return buildPayloadTooLargeResponse(tierInfo.maxMB, tierInfo.tier);
  }
  // Base64 JSON is ~1.37x raw file size; still reject blatantly oversized bodies above maxBytes * 1.45
  if (contentLengthBytes !== null && contentLengthBytes > Math.ceil(tierInfo.maxBytes * 1.45) + 65536) {
    return buildPayloadTooLargeResponse(tierInfo.maxMB, tierInfo.tier);
  }

  const rawBodyText = await request.text();
  if (rawBodyText.length > Math.ceil(tierInfo.maxBytes * 1.45) + 65536) {
    return buildPayloadTooLargeResponse(tierInfo.maxMB, tierInfo.tier);
  }

  let body;
  try {
    body = JSON.parse(rawBodyText || "{}");
  } catch (_) {
    return jsonResponse({ error: "Invalid JSON body" }, 400);
  }

  const bodyDeclaredBytes = parsePositiveIntHeader(body.fileSize);
  if (bodyDeclaredBytes !== null && bodyDeclaredBytes > tierInfo.maxBytes) {
    return buildPayloadTooLargeResponse(tierInfo.maxMB, tierInfo.tier);
  }

  const action =
    url.pathname === "/api/upload/init"
      ? "initResumableUpload"
      : url.pathname === "/api/upload/finalize"
      ? "finalizeResumableUpload"
      : String(body.action || "").trim();

  if (action === "initResumableUpload") {
    const declaredSize = bodyDeclaredBytes ?? headerDeclaredBytes ?? 0;
    if (declaredSize <= 0) {
      return jsonResponse({ error: "Valid fileSize is required for resumable upload initialization" }, 400);
    }
    if (declaredSize > tierInfo.maxBytes) {
      return buildPayloadTooLargeResponse(tierInfo.maxMB, tierInfo.tier);
    }

    const upstream = await callAppsScriptJson(appsScriptUrl, {
      action: "initResumableUpload",
      secret: env.UPLOAD_SECRET || env.BUG_REPORT_SECRET || "",
      filename: String(body.filename || `orion_${Date.now()}`).slice(0, 200),
      mimeType: String(body.mimeType || "application/octet-stream").slice(0, 120),
      folderType: String(body.folderType || body.mediaCategory || "chat").slice(0, 40),
      origin: String(body.origin || url.origin || "*"),
      fileSize: declaredSize,
      maxBytes: tierInfo.maxBytes,
    });

    if (!upstream.ok || !upstream.json || upstream.json.success === false || !upstream.json.uploadUrl) {
      const upstreamStatus = upstream.json?.code === 413 ? 413 : 502;
      if (upstreamStatus === 413) {
        return buildPayloadTooLargeResponse(tierInfo.maxMB, tierInfo.tier);
      }
      return jsonResponse(
        { error: upstream.json?.error || `Upload initialization failed (${upstream.status})` },
        upstreamStatus
      );
    }

    const sessionToken = await signResumableSession(
      {
        u: upstream.json.uploadUrl,
        uid: authResult.uid,
        maxBytes: tierInfo.maxBytes,
        declaredSize,
        exp: Date.now() + RESUMABLE_SESSION_TTL_MS,
      },
      env
    );

    return jsonResponse(
      {
        success: true,
        chunkProxyUrl: `${url.origin}/api/upload/chunk?session=${encodeURIComponent(sessionToken)}`,
        folderType: upstream.json.folderType || "chat",
        maxMB: tierInfo.maxMB,
        tier: tierInfo.tier,
      },
      200
    );
  }

  if (action === "finalizeResumableUpload") {
    const fileId = String(body.fileId || "").trim();
    if (!/^[a-zA-Z0-9_-]{10,120}$/.test(fileId)) {
      return jsonResponse({ error: "Valid fileId is required" }, 400);
    }

    const upstream = await callAppsScriptJson(appsScriptUrl, {
      action: "finalizeResumableUpload",
      secret: env.UPLOAD_SECRET || env.BUG_REPORT_SECRET || "",
      fileId,
      maxBytes: tierInfo.maxBytes,
    });

    if (upstream.json?.code === 413) {
      return buildPayloadTooLargeResponse(tierInfo.maxMB, tierInfo.tier);
    }
    if (!upstream.ok || !upstream.json || upstream.json.success === false) {
      return jsonResponse(
        { error: upstream.json?.error || `Upload finalization failed (${upstream.status})` },
        502
      );
    }

    return jsonResponse(upstream.json, 200);
  }

  // Standard base64 upload path
  const rawBase64 = String(body.base64 || body.fileData || body.data || "").trim();
  if (!rawBase64) {
    return jsonResponse({ error: "Missing base64 file payload" }, 400);
  }

  const decodedBytes = estimateBase64DecodedBytes(rawBase64);
  if (decodedBytes <= 0) {
    return jsonResponse({ error: "Empty file payload" }, 400);
  }
  if (decodedBytes > tierInfo.maxBytes) {
    return buildPayloadTooLargeResponse(tierInfo.maxMB, tierInfo.tier);
  }

  const upstream = await callAppsScriptJson(appsScriptUrl, {
    secret: env.UPLOAD_SECRET || env.BUG_REPORT_SECRET || "",
    filename: String(body.filename || `orion_${Date.now()}`).slice(0, 200),
    mimeType: String(body.mimeType || "application/octet-stream").slice(0, 120),
    base64: rawBase64,
    folderType: String(body.folderType || body.mediaCategory || "chat").slice(0, 40),
    mediaCategory: String(body.mediaCategory || body.folderType || "chat").slice(0, 40),
    fileSize: decodedBytes,
    maxBytes: tierInfo.maxBytes,
  });

  if (upstream.json?.code === 413) {
    return buildPayloadTooLargeResponse(tierInfo.maxMB, tierInfo.tier);
  }
  if (!upstream.ok || !upstream.json) {
    return jsonResponse({ error: upstream.json?.error || `Drive upload failed (${upstream.status})` }, 502);
  }

  return jsonResponse(upstream.json, 200);
}

async function handleProtectedBugReportRequest(request, env) {
  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  const authResult = await verifyFirebaseIdToken(request, env);
  if (!authResult.ok) return authResult.response;

  const retryAfter = await checkBugReportCooldown(authResult.uid, env);
  if (retryAfter > 0) {
    return jsonResponse(
      {
        error: `Please wait ${retryAfter}s before submitting another bug report or suggestion.`,
        retryAfter,
      },
      429,
      { "Retry-After": String(BUG_REPORT_COOLDOWN_SECONDS) }
    );
  }

  let body;
  try {
    body = await request.json();
  } catch (_) {
    return jsonResponse({ error: "Invalid JSON body" }, 400);
  }

  const cleanMessage = String(body?.message || "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim()
    .slice(0, MAX_BUG_REPORT_CHARS);
  if (!cleanMessage) {
    return jsonResponse({ error: "Submission message cannot be empty" }, 400);
  }

  let verifiedUsername = authResult.claims?.name || (authResult.email ? authResult.email.split("@")[0] : "User");
  try {
    const tierInfo = await getVerifiedUserTier(authResult.uid, authResult.idToken, env);
    const p = tierInfo.profile || {};
    verifiedUsername = String(p.username || p.displayName || p.name || verifiedUsername || "User")
      .replace(/[\r\n]+/g, " ")
      .trim()
      .slice(0, 64);
  } catch (_) {}

  const appVersion = String(body?.appVersion || "unknown")
    .replace(/[\r\n]+/g, " ")
    .trim()
    .slice(0, 32);
  const platform = String(body?.platform || "unknown")
    .replace(/[\r\n]+/g, " ")
    .trim()
    .slice(0, 32);

  await recordBugReportCooldown(authResult.uid, env);

  const appsScriptUrl = String(env.APPS_SCRIPT_URL || DEFAULT_APPS_SCRIPT_URL).trim();
  const upstream = await callAppsScriptJson(appsScriptUrl, {
    action: "logBugReport",
    secret: env.BUG_REPORT_SECRET || "",
    username: verifiedUsername,
    appVersion,
    platform,
    message: cleanMessage,
  });

  if (!upstream.ok || (upstream.json && upstream.json.ok === false)) {
    return jsonResponse(
      { error: upstream.json?.error || `Failed to log submission (${upstream.status})` },
      502
    );
  }

  return jsonResponse({ ok: true }, 200);
}

const LINK_PREVIEW_MAX_BYTES = 102400; // ~100 KB
const LINK_PREVIEW_TIMEOUT_MS = 4000;
const LINK_PREVIEW_CACHE_TTL_SEC = 12 * 60 * 60; // 12 hours

function isBlockedIpOrHost(hostnameRaw) {
  const host = String(hostnameRaw || "")
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.+$/, "");
  if (!host) return true;

  if (
    host === "localhost" ||
    host === "ip6-localhost" ||
    host === "ip6-loopback" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".localdomain")
  ) {
    return true;
  }

  // Reject single-label hosts and integer/hex IP encodings (e.g. 2130706433, 0x7f000001)
  if (!host.includes(".") && !host.includes(":")) {
    return true;
  }
  if (/^(0x[0-9a-f]+|\d+)$/i.test(host)) {
    return true;
  }

  // IPv4 literal check (including octal/leading-zero rejection)
  const ipv4Match = host.match(/^(\d{1,4})\.(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/);
  if (ipv4Match) {
    const parts = ipv4Match.slice(1);
    for (const p of parts) {
      if (p.length > 1 && p.startsWith("0")) return true; // Reject octal IP notation
      const n = Number(p);
      if (!Number.isInteger(n) || n < 0 || n > 255) return true;
    }
    const [a, b] = parts.map(Number);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // Multicast / reserved
    return false;
  }

  // IPv6 literal check
  if (host.includes(":")) {
    if (host === "::" || host === "::1" || /^0*:0*:0*:0*:0*:0*:0*:[01]$/.test(host)) {
      return true;
    }
    const mappedV4 = host.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
    if (mappedV4) {
      return isBlockedIpOrHost(mappedV4[1]);
    }
    if (/^(fc|fd|fe8|fe9|fea|feb|ff)/i.test(host) || host.startsWith("::ffff:")) {
      return true;
    }
  }

  return false;
}

function validateExternalPreviewUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || "").trim());
  } catch (_) {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }
  if (parsed.username || parsed.password) {
    return null;
  }
  if (isBlockedIpOrHost(parsed.hostname)) {
    return null;
  }
  return parsed.toString();
}

function decodeHtmlEntitiesSafe(str) {
  if (!str) return "";
  const named = {
    amp: "&",
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'",
    nbsp: " ",
    ndash: "\u2013",
    mdash: "\u2014",
    hellip: "\u2026",
    lsquo: "\u2018",
    rsquo: "\u2019",
    ldquo: "\u201C",
    rdquo: "\u201D",
  };
  return String(str).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (full, code) => {
    const lower = code.toLowerCase();
    if (lower.startsWith("#x")) {
      const cp = parseInt(lower.slice(2), 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : full;
    }
    if (lower.startsWith("#")) {
      const cp = parseInt(lower.slice(1), 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : full;
    }
    return named[lower] !== undefined ? named[lower] : full;
  });
}

function extractMetaTagValue(headHtml, keys) {
  const metaRegex = /<meta\b([^>]*?)>/gi;
  let match;
  while ((match = metaRegex.exec(headHtml)) !== null) {
    const attrs = match[1] || "";
    const propMatch =
      attrs.match(/(?:property|name)\s*=\s*"([^"]*)"/i) ||
      attrs.match(/(?:property|name)\s*=\s*'([^']*)'/i) ||
      attrs.match(/(?:property|name)\s*=\s*([^\s"'=<>`]+)/i);
    if (!propMatch) continue;
    const key = propMatch[1].trim().toLowerCase();
    if (!keys.includes(key)) continue;
    const contentMatch =
      attrs.match(/content\s*=\s*"([^"]*)"/i) ||
      attrs.match(/content\s*=\s*'([^']*)'/i);
    if (contentMatch && contentMatch[1].trim()) {
      return decodeHtmlEntitiesSafe(contentMatch[1].trim());
    }
  }
  return "";
}

function extractOpenGraphPreview(html, finalUrl) {
  const clipped = String(html || "").slice(0, LINK_PREVIEW_MAX_BYTES);
  const headEndIdx = clipped.search(/<\/head>/i);
  const headSection = headEndIdx !== -1 ? clipped.slice(0, headEndIdx + 7) : clipped;

  let title =
    extractMetaTagValue(headSection, ["og:title", "twitter:title"]) ||
    "";
  if (!title) {
    const titleMatch = headSection.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    if (titleMatch && titleMatch[1]) {
      title = decodeHtmlEntitiesSafe(titleMatch[1].replace(/\s+/g, " ").trim());
    }
  }

  const description = extractMetaTagValue(headSection, [
    "og:description",
    "twitter:description",
    "description",
  ]);

  const rawImage = extractMetaTagValue(headSection, [
    "og:image",
    "og:image:url",
    "twitter:image",
    "twitter:image:src",
  ]);
  let image = "";
  if (rawImage) {
    try {
      const resolvedImg = new URL(rawImage, finalUrl).toString();
      if (/^https?:\/\//i.test(resolvedImg) && validateExternalPreviewUrl(resolvedImg)) {
        image = resolvedImg;
      }
    } catch (_) {}
  }

  let siteName = extractMetaTagValue(headSection, ["og:site_name"]);
  if (!siteName) {
    try {
      siteName = new URL(finalUrl).hostname.replace(/^www\./i, "");
    } catch (_) {
      siteName = "";
    }
  }

  return {
    url: finalUrl,
    title: title.slice(0, 220),
    description: description.slice(0, 360),
    image,
    siteName: siteName.slice(0, 100),
  };
}

async function handleLinkPreviewRequest(request, url, env) {
  if (request.method !== "GET") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  const authResult = await verifyFirebaseIdToken(request, env);
  if (!authResult.ok) return authResult.response;

  const targetUrl = validateExternalPreviewUrl(url.searchParams.get("url") || "");
  if (!targetUrl) {
    return jsonResponse({ error: "Invalid or blocked URL" }, 400);
  }

  const cache = typeof caches !== "undefined" ? caches.default : null;
  const cacheReq = new Request(`https://link-preview.orion.internal/v1?url=${encodeURIComponent(targetUrl)}`, {
    method: "GET",
  });

  if (cache) {
    try {
      const cachedRes = await cache.match(cacheReq);
      if (cachedRes && cachedRes.ok) {
        const cachedData = await cachedRes.json();
        return jsonResponse(cachedData, 200, {
          "Cache-Control": `public, max-age=${LINK_PREVIEW_CACHE_TTL_SEC}`,
          "X-Orion-Preview-Cache": "HIT",
        });
      }
    } catch (_) {}
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), LINK_PREVIEW_TIMEOUT_MS);

  try {
    let currentUrl = targetUrl;
    let upstream = null;
    for (let hop = 0; hop <= 3; hop++) {
      upstream = await fetch(currentUrl, {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 OrionLinkPreview/1.0",
          Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "en-US,en;q=0.9",
        },
      });
      if (upstream.status >= 300 && upstream.status < 400) {
        const loc = upstream.headers.get("Location") || upstream.headers.get("location");
        if (!loc || hop === 3) {
          return jsonResponse({ error: "Too many or invalid redirects" }, 400, {}, request);
        }
        let nextAbs;
        try { nextAbs = new URL(loc, currentUrl).toString(); } catch (_) { nextAbs = ""; }
        const safeNext = validateExternalPreviewUrl(nextAbs);
        if (!safeNext) {
          return jsonResponse({ error: "Redirect target blocked" }, 400, {}, request);
        }
        currentUrl = safeNext;
        continue;
      }
      break;
    }

    const finalUrl = validateExternalPreviewUrl(currentUrl);
    if (!finalUrl) {
      return jsonResponse({ error: "Redirect target blocked" }, 400, {}, request);
    }

    if (!upstream.ok) {
      return jsonResponse({ error: `Upstream returned ${upstream.status}` }, 502);
    }

    const contentType = String(upstream.headers.get("content-type") || "").toLowerCase();
    if (!contentType.includes("text/html") && !contentType.includes("application/xhtml+xml")) {
      return jsonResponse({
        url: finalUrl,
        title: "",
        description: "",
        image: "",
        siteName: new URL(finalUrl).hostname.replace(/^www\./i, ""),
      });
    }

    let html = "";
    if (upstream.body && typeof upstream.body.getReader === "function") {
      const reader = upstream.body.getReader();
      const decoder = new TextDecoder("utf-8", { fatal: false });
      let totalBytes = 0;
      while (totalBytes < LINK_PREVIEW_MAX_BYTES) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          html += decoder.decode(value, { stream: true });
          if (totalBytes >= LINK_PREVIEW_MAX_BYTES || /<\/head>/i.test(html)) {
            try {
              await reader.cancel();
            } catch (_) {}
            break;
          }
        }
      }
      html += decoder.decode();
    } else {
      html = (await upstream.text()).slice(0, LINK_PREVIEW_MAX_BYTES);
    }

    const preview = extractOpenGraphPreview(html, finalUrl);

    if (cache && (preview.title || preview.description || preview.image)) {
      try {
        const toCache = new Response(JSON.stringify(preview), {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": `public, max-age=${LINK_PREVIEW_CACHE_TTL_SEC}`,
          },
        });
        await cache.put(cacheReq, toCache);
      } catch (_) {}
    }

    return jsonResponse(preview, 200, {
      "Cache-Control": `public, max-age=${LINK_PREVIEW_CACHE_TTL_SEC}`,
      "X-Orion-Preview-Cache": "MISS",
    });
  } catch (err) {
    const isAbort = err?.name === "AbortError";
    return jsonResponse(
      { error: isAbort ? "Link preview request timed out" : `Link preview failed: ${err?.message || "error"}` },
      isAbort ? 504 : 502
    );
  } finally {
    clearTimeout(timeoutId);
  }
}

const DEFAULT_VOICE_STUN_SERVERS = [
  { urls: "stun:stun.cloudflare.com:3478" },
  { urls: "stun:stun.l.google.com:19302" },
];

async function isBetaOrAdminUser(uid, idToken, env) {
  const tierInfo = await getVerifiedUserTier(uid, idToken, env);
  if (tierInfo.isAdmin) return true;
  const rtdbBase = String(env.FIREBASE_RTDB_URL || DEFAULT_FIREBASE_RTDB_URL)
    .trim()
    .replace(/\/+$/, "");
  const betaUrl = `${rtdbBase}/betaProgram/testers/${encodeURIComponent(uid)}.json?auth=${encodeURIComponent(idToken)}`;
  const res = await fetch(betaUrl, {
    method: "GET",
    headers: { Accept: "application/json" },
  });
  if (!res.ok) return false;
  const val = await res.json();
  return Boolean(val && typeof val === "object");
}

async function handleVoiceIceRequest(request, env) {
  if (request.method !== "GET") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  const authResult = await verifyFirebaseIdToken(request, env);
  if (!authResult.ok) return authResult.response;

  try {
    const allowed = await isBetaOrAdminUser(authResult.uid, authResult.idToken, env);
    if (!allowed) {
      return jsonResponse({ error: "Voice beta access required" }, 403);
    }
  } catch (err) {
    return jsonResponse({ error: `Authorization check failed: ${err?.message || "error"}` }, 502);
  }

  const turnKeyId = String(env.CLOUDFLARE_TURN_KEY_ID || "").trim();
  const turnApiToken = String(env.CLOUDFLARE_TURN_API_TOKEN || "").trim();

  if (turnKeyId && turnApiToken) {
    try {
      const cfRes = await fetch(
        `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(turnKeyId)}/credentials/generate-ice-servers`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${turnApiToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ ttl: 3600 }),
        }
      );
      if (cfRes.ok) {
        const cfData = await cfRes.json();
        const rawList = Array.isArray(cfData?.iceServers)
          ? cfData.iceServers
          : cfData?.iceServers
          ? [cfData.iceServers]
          : [];
        if (rawList.length > 0) {
          return jsonResponse(
            {
              iceServers: [...DEFAULT_VOICE_STUN_SERVERS, ...rawList],
              stunOnly: false,
            },
            200,
            { "Cache-Control": "no-store" }
          );
        }
      }
    } catch (err) {
      console.warn("[VoiceICE] Cloudflare TURN credential fetch failed, falling back to STUN:", err?.message || err);
    }
  }

  return jsonResponse(
    {
      iceServers: DEFAULT_VOICE_STUN_SERVERS,
      stunOnly: true,
    },
    200,
    { "Cache-Control": "no-store" }
  );
}

async function getGoogleAccessTokenWithScope(clientEmail, privateKeyPem, scope) {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "RS256", typ: "JWT" };
  const payload = {
    iss: clientEmail,
    sub: clientEmail,
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
    scope,
  };

  const encHeader = base64UrlEncode(JSON.stringify(header));
  const encPayload = base64UrlEncode(JSON.stringify(payload));
  const unsignedToken = `${encHeader}.${encPayload}`;

  const keyBuffer = pemToArrayBuffer(privateKeyPem);
  const cryptoKey = await crypto.subtle.importKey(
    "pkcs8",
    keyBuffer,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );

  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    cryptoKey,
    new TextEncoder().encode(unsignedToken)
  );

  const signedJwt = `${unsignedToken}.${base64UrlEncode(signature)}`;

  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: signedJwt,
    }),
  });

  if (!tokenResponse.ok) {
    const errText = await tokenResponse.text();
    throw new Error(`Google OAuth2 token exchange failed (${tokenResponse.status}): ${errText}`);
  }

  return tokenResponse.json();
}

async function getGoogleAccessToken(clientEmail, privateKeyPem) {
  const now = Math.floor(Date.now() / 1000);
  if (cachedToken && tokenExpiresAt > now + 60) {
    return cachedToken;
  }
  const tokenData = await getGoogleAccessTokenWithScope(
    clientEmail,
    privateKeyPem,
    "https://www.googleapis.com/auth/firebase.messaging"
  );
  cachedToken = tokenData.access_token;
  tokenExpiresAt = now + (tokenData.expires_in || 3600);
  return cachedToken;
}

async function getGoogleRtdbAccessToken(clientEmail, privateKeyPem) {
  const now = Math.floor(Date.now() / 1000);
  if (cachedRtdbToken && rtdbTokenExpiresAt > now + 60) {
    return cachedRtdbToken;
  }
  const tokenData = await getGoogleAccessTokenWithScope(
    clientEmail,
    privateKeyPem,
    "https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/firebase.database"
  );
  cachedRtdbToken = tokenData.access_token;
  rtdbTokenExpiresAt = now + (tokenData.expires_in || 3600);
  return cachedRtdbToken;
}

function escapeRegexChars(str) {
  return String(str || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function doesMessageMentionUser(rawText, recipientUid, userProfile, replyToSenderId) {
  if (replyToSenderId && recipientUid && String(replyToSenderId) === String(recipientUid)) {
    return true;
  }
  const text = String(rawText || "");
  if (!text) return false;
  if (/(?:^|[\s(\[{"'\u2018\u201C])@(?:everyone|here)(?=$|[\s.,!?;:)\]}"'\u2019\u201D<])/i.test(text)) {
    return true;
  }
  const candidates = new Set();
  const addCand = (val) => {
    const clean = String(val || "").trim().replace(/^@+/, "");
    if (clean) candidates.add(clean);
  };
  if (userProfile && typeof userProfile === "object") {
    addCand(userProfile.username);
    addCand(userProfile.displayName);
    addCand(userProfile.name);
    if (userProfile.email) addCand(String(userProfile.email).split("@")[0]);
  }
  for (const cand of candidates) {
    const rx = new RegExp(
      `(?:^|[\\s(\\[{"'\\u2018\\u201C])@${escapeRegexChars(cand)}(?=$|[\\s.,!?;:)\\]}"'\\u2019\\u201D<])`,
      "i"
    );
    if (rx.test(text)) return true;
  }
  return false;
}

function maskSpoilersForPush(text) {
  if (!text) return "";
  return String(text).replace(/\|\|((?:(?!\|\|)[\s\S])+?)\|\|/g, (m, inner) =>
    inner && inner.trim() ? "[Spoiler]" : m
  );
}

async function sendFcmMessage(projectId, accessToken, recipientToken, title, body, dataPayload = {}) {
  const url = `https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`;
  const resolvedTitle = title || "New Message";
  const resolvedBody = body || "";
  const fcmPayload = {
    message: {
      token: recipientToken,
      notification: {
        title: resolvedTitle,
        body: resolvedBody,
      },
      data: {
        ...dataPayload,
        title: resolvedTitle,
        body: resolvedBody,
      },
      android: {
        priority: "high",
        collapse_key: "orion_inbox",
        notification: {
          tag: "orion_inbox",
          sound: "default",
          channel_id: "default",
        },
      },
      webpush: {
        headers: {
          Topic: "orion_inbox",
        },
        notification: {
          tag: "orion_inbox",
          renotify: true,
          icon: "/orion-favicon.png",
        },
      },
    },
  };

  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify(fcmPayload),
  });

  const responseText = await response.text();
  let responseData;
  try {
    responseData = JSON.parse(responseText);
  } catch {
    responseData = { text: responseText };
  }

  return {
    ok: response.ok,
    status: response.status,
    data: responseData,
    token: recipientToken,
  };
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: buildCorsHeaders(request),
      });
    }

    if (
      url.pathname === "/api/upload" ||
      url.pathname === "/api/upload/init" ||
      url.pathname === "/api/upload/chunk" ||
      url.pathname === "/api/upload/finalize"
    ) {
      return handleProtectedUploadRequest(request, url, env);
    }

    if (url.pathname === "/api/bug-report") {
      return handleProtectedBugReportRequest(request, env);
    }

    if (url.pathname === "/api/link-preview") {
      return handleLinkPreviewRequest(request, url, env);
    }

    if (url.pathname === "/api/voice-ice") {
      return handleVoiceIceRequest(request, env);
    }

    const otaMatch =
      url.pathname.match(/\/download-ota\/(v[\d.]+)\/bundle\.zip/i) ||
      url.pathname.match(/\/download-ota\/([\d.]+)\/bundle\.zip/i);

    if (otaMatch || url.pathname === "/download-ota") {
      let rawVersion = otaMatch ? otaMatch[1] : url.searchParams.get("version") || "v1.0.2";
      const targetTag = rawVersion.startsWith("v") ? rawVersion : `v${rawVersion}`;
      const candidateUrls = [
        `https://github.com/1409yak/orion-chat/releases/download/${targetTag}/bundle.zip?t=${Date.now()}`,
        `https://github.com/1409yak/orion-web/releases/download/${targetTag}/bundle.zip?t=${Date.now()}`,
      ];

      try {
        let ghRes = null;
        for (const candidateUrl of candidateUrls) {
          try {
            const res = await fetch(candidateUrl, {
              method: "GET",
              redirect: "follow",
              headers: {
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) OrionUpdater/1.0",
                Accept: "application/zip, application/octet-stream, */*",
                "Accept-Encoding": "identity",
              },
              cf: { cacheTtl: 0 },
            });
            if (res.ok) {
              ghRes = res;
              break;
            }
          } catch (_) {}
        }

        if (!ghRes || !ghRes.ok) {
          return new Response(`GitHub error: ${ghRes ? ghRes.status : 404}`, {
            status: ghRes ? ghRes.status : 404,
            headers: { "Access-Control-Allow-Origin": "*" },
          });
        }

        const buffer = await ghRes.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        if (bytes.byteLength < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
          return new Response("Upstream asset is not a valid ZIP archive", {
            status: 502,
            headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" },
          });
        }

        const responseHeaders = {
          "Content-Type": "application/zip",
          "Content-Length": buffer.byteLength.toString(),
          "Content-Disposition": `attachment; filename="bundle-${targetTag}.zip"`,
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, Cache-Control, Pragma, Range",
          "Access-Control-Expose-Headers": "Content-Length, Content-Type",
          "Cache-Control": "no-cache, no-store, must-revalidate",
          "Accept-Ranges": "bytes",
        };

        if (request.method === "HEAD") {
          return new Response(null, {
            status: 200,
            headers: responseHeaders,
          });
        }

        return new Response(buffer, {
          status: 200,
          headers: responseHeaders,
        });
      } catch (err) {
        return new Response(`Proxy Error: ${err.message}`, {
          status: 500,
          headers: { "Access-Control-Allow-Origin": "*" },
        });
      }
    }

    const driveMediaMatch = url.pathname.match(/^\/(?:api\/drive-media|drive)\/([^/?#]+)\/?$/);
    if (driveMediaMatch && (request.method === "GET" || request.method === "HEAD")) {
      let rawFileId = "";
      try {
        rawFileId = decodeURIComponent(driveMediaMatch[1] || "").trim();
      } catch (_) {
        rawFileId = (driveMediaMatch[1] || "").trim();
      }
      if (!/^[a-zA-Z0-9_-]{10,64}$/.test(rawFileId)) {
        return jsonResponse({ error: "Invalid fileId" }, 400, {}, request);
      }

      const rangeHeader = request.headers.get("Range") || request.headers.get("range") || "";
      const upstreamHeaders = {};
      if (rangeHeader) {
        upstreamHeaders["Range"] = rangeHeader;
      }

      const fetchMethod = request.method === "HEAD" ? "HEAD" : "GET";
      const driveApiKey = (env.ORION_DRIVE_API_KEY || "").trim();
      const candidateUrls = [];
      if (driveApiKey) {
        candidateUrls.push(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(rawFileId)}?alt=media&key=${encodeURIComponent(driveApiKey)}`
        );
      }
      candidateUrls.push(
        `https://drive.usercontent.google.com/download?id=${encodeURIComponent(rawFileId)}&export=download&confirm=t`
      );

      let upstream = null;
      let lastStatus = 502;
      let lastContentType = "";
      for (const candidateUrl of candidateUrls) {
        try {
          const res = await fetch(candidateUrl, {
            method: fetchMethod,
            headers: upstreamHeaders,
            redirect: "follow",
          });
          lastStatus = res.status;
          const ct = String(res.headers.get("content-type") || "").toLowerCase();
          lastContentType = ct;
          if ((res.status === 200 || res.status === 206) && !ct.startsWith("text/html") && !ct.startsWith("application/json")) {
            upstream = res;
            break;
          }
          // Cancel body if unusable so Workers don't leak streams
          try { await res.body?.cancel?.(); } catch (_) {}
        } catch (_) {}
      }

      if (!upstream) {
        return jsonResponse(
          {
            error: "Unable to stream Drive media",
            status: lastStatus,
            contentType: lastContentType || "unknown",
          },
          lastStatus === 404 ? 404 : (lastStatus === 403 ? 403 : 502),
          {},
          request
        );
      }

      let contentType = upstream.headers.get("content-type") || "application/octet-stream";
      const wantDownload = url.searchParams.get("download") === "1";
      const rawName = url.searchParams.get("name") || `orion-${rawFileId.slice(0, 10)}.mp4`;
      const cleanName = rawName
        .replace(/[\x00-\x1f\x7f]/g, "")
        .replace(/[/\\:*?"<>|]/g, "_")
        .trim() || `orion-${rawFileId.slice(0, 10)}.mp4`;
      const asciiSafeName = cleanName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_") || "orion-media.mp4";
      if (
        contentType.toLowerCase().includes("octet-stream") &&
        /\.(mp4|m4v|webm|mov|mkv)(?:$|\?)/i.test(cleanName)
      ) {
        contentType = /\.webm$/i.test(cleanName)
          ? "video/webm"
          : (/\.mov$/i.test(cleanName) ? "video/quicktime" : "video/mp4");
      }

      const outHeaders = new Headers({
        "Content-Type": contentType,
        "Accept-Ranges": upstream.headers.get("accept-ranges") || "bytes",
        "Content-Disposition": wantDownload
          ? `attachment; filename="${asciiSafeName}"; filename*=UTF-8''${encodeURIComponent(cleanName)}`
          : `inline; filename="${asciiSafeName}"`,
        "Cache-Control": "public, max-age=3600",
        "X-Content-Type-Options": "nosniff",
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
        "Access-Control-Allow-Headers": "Range, Content-Type, Cache-Control, Pragma",
        "Access-Control-Expose-Headers": "Content-Range, Content-Length, Accept-Ranges, Content-Type, Content-Disposition",
      });

      const contentLength = upstream.headers.get("content-length");
      if (contentLength) outHeaders.set("Content-Length", contentLength);
      const contentRange = upstream.headers.get("content-range");
      if (contentRange) outHeaders.set("Content-Range", contentRange);

      return new Response(fetchMethod === "HEAD" ? null : upstream.body, {
        status: upstream.status === 206 ? 206 : 200,
        headers: outHeaders,
      });
    }

    const fileDownloadMatch = url.pathname.match(/^\/download-file\/([^/?#]+)\/?$/);
    if (fileDownloadMatch && (request.method === "GET" || request.method === "HEAD")) {
      let rawFileId = "";
      try {
        rawFileId = decodeURIComponent(fileDownloadMatch[1] || "").trim();
      } catch (_) {
        rawFileId = (fileDownloadMatch[1] || "").trim();
      }
      if (!/^[a-zA-Z0-9_-]{10,120}$/.test(rawFileId)) {
        return jsonResponse({ error: "Invalid fileId" }, 400);
      }

      const driveApiKey = (env.ORION_DRIVE_API_KEY || "").trim();
      if (!driveApiKey) {
        return jsonResponse({ error: "Server configuration missing: ORION_DRIVE_API_KEY" }, 500);
      }

      const rawName = url.searchParams.get("name") || "orion-file";
      let cleanName = rawName
        .replace(/[\x00-\x1f\x7f]/g, "")
        .replace(/[/\\:*?"<>|]/g, "_")
        .trim();
      if (!cleanName || cleanName === "." || cleanName === "..") {
        cleanName = "orion-file";
      }
      const asciiSafeName =
        cleanName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_") || "orion-file";

      const driveUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(rawFileId)}?alt=media&key=${encodeURIComponent(driveApiKey)}`;

      try {
        const upstream = await fetch(driveUrl, {
          method: request.method === "HEAD" ? "HEAD" : "GET",
          redirect: "follow",
        });

        if (!upstream.ok) {
          let errBody = "";
          try {
            errBody = await upstream.text();
          } catch (_) {}
          return jsonResponse(
            {
              error: `Drive upstream error (${upstream.status})`,
              status: upstream.status,
              details: errBody.slice(0, 500),
            },
            upstream.status
          );
        }

        const headers = new Headers({
          "Content-Type": upstream.headers.get("content-type") || "application/octet-stream",
          "Content-Disposition": `attachment; filename="${asciiSafeName}"; filename*=UTF-8''${encodeURIComponent(cleanName)}`,
          "Cache-Control": "private, max-age=3600",
          "X-Content-Type-Options": "nosniff",
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Expose-Headers": "Content-Disposition, Content-Length, Content-Type",
        });

        const contentLength = upstream.headers.get("content-length");
        if (contentLength) {
          headers.set("Content-Length", contentLength);
        }

        return new Response(request.method === "HEAD" ? null : upstream.body, {
          status: 200,
          headers,
        });
      } catch (err) {
        return jsonResponse({ error: `Download proxy error: ${err.message}` }, 502);
      }
    }

    if (request.method === "GET" || request.method === "HEAD") {
      if (url.pathname === "/version.json" || url.pathname === "/version") {
        return new Response(
          JSON.stringify(
            {
              version: "1.0.2",
              url: "https://orion-fcm-worker.gaim.workers.dev/download-ota/v1.0.2/bundle.zip",
              checksum: "4ae248bead0ec6a661464214cf7a44127fc9da70e3de229525938d787fdae9ff",
              notes: "Dynamic version display, fixed settings exit, and restored updates channel.",
            },
            null,
            2
          ),
          {
            headers: {
              ...corsHeaders,
              "Content-Type": "application/json",
              "Cache-Control": "no-store, no-cache, must-revalidate",
            },
          }
        );
      }

      if (url.pathname === "/bundle-1.0.2.zip" || url.pathname === "/bundle.zip") {
        return Response.redirect(`${url.origin}/download-ota/v1.0.2/bundle.zip`, 302);
      }

      return jsonResponse({
        status: "online",
        service: "orion-fcm-worker",
        project: env.FIREBASE_PROJECT_ID || DEFAULT_FIREBASE_PROJECT_ID,
      });
    }

    if (request.method !== "POST") {
      return jsonResponse({ error: "Method not allowed" }, 405);
    }

    try {
      const authResult = await verifyFirebaseIdToken(request, env);
      if (!authResult.ok) return authResult.response;

      const projectId = env.FIREBASE_PROJECT_ID;
      const clientEmail = env.FIREBASE_CLIENT_EMAIL;
      const privateKey = env.FIREBASE_PRIVATE_KEY;

      if (!projectId || !clientEmail || !privateKey) {
        return jsonResponse(
          {
            error: "Server configuration missing: FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, or FIREBASE_PRIVATE_KEY",
          },
          500,
          {},
          request
        );
      }

      const body = await request.json();
      const rawTokens = body.recipientFcmToken || body.token || body.tokens;
      const senderName = String(body.senderName || body.title || "New Message").trim() || "New Message";
      const chatTitle = String(body.chatTitle || body.groupName || "").trim();
      const messageText = maskSpoilersForPush(body.messageText || body.body || body.text || "");
      const rawMessageText = body.rawText || body.messageText || body.body || body.text || "";
      const chatId = body.chatId ? String(body.chatId) : "";
      const recipientUid = body.recipientUid ? String(body.recipientUid).trim() : "";
      const replyToSenderId = body.replyToSenderId ? String(body.replyToSenderId).trim() : "";
      const isDm =
        body.isDm === true ||
        body.isDm === "true" ||
        (body.isDm !== false && body.isDm !== "false" && !chatTitle && chatId.includes("_") && !/^group_|^channel_/i.test(chatId));

      if (!rawTokens) {
        return jsonResponse({ error: "Missing recipientFcmToken or tokens" }, 400);
      }

      const tokens = Array.isArray(rawTokens) ? rawTokens : [rawTokens];
      const validTokens = tokens.filter((t) => typeof t === "string" && t.trim().length > 0);

      if (validTokens.length === 0) {
        return jsonResponse({ error: "No valid tokens provided" }, 400);
      }

      const rtdbBase = String(env.FIREBASE_RTDB_URL || DEFAULT_FIREBASE_RTDB_URL)
        .trim()
        .replace(/\/+$/, "");
      let cachedRtdbToken = "";
      const getRtdbToken = async () => {
        if (!cachedRtdbToken) {
          cachedRtdbToken = await getGoogleRtdbAccessToken(clientEmail, privateKey);
        }
        return cachedRtdbToken;
      };

      // Check recipient per-chat notification preference when recipientUid + chatId are provided
      if (recipientUid && chatId) {
        try {
          const rtdbToken = await getRtdbToken();
          const prefUrl = `${rtdbBase}/userSettings/${encodeURIComponent(recipientUid)}/chatNotifications/${encodeURIComponent(chatId)}.json?access_token=${encodeURIComponent(rtdbToken)}`;
          const prefRes = await fetch(prefUrl, { method: "GET", headers: { Accept: "application/json" } });
          if (prefRes.ok) {
            const pref = await prefRes.json();
            if (pref && typeof pref === "object") {
              const mode = String(pref.mode || "all").toLowerCase();
              const mutedUntil = Number(pref.mutedUntil || 0);
              if (mode === "muted" && (mutedUntil === 0 || mutedUntil > Date.now())) {
                return jsonResponse({
                  success: true,
                  skipped: true,
                  reason: "chat_muted",
                  total: validTokens.length,
                  delivered: 0,
                });
              }
              if (mode === "mentions") {
                let userProfile = null;
                try {
                  const userRes = await fetch(
                    `${rtdbBase}/users/${encodeURIComponent(recipientUid)}.json?access_token=${encodeURIComponent(rtdbToken)}`,
                    { method: "GET", headers: { Accept: "application/json" } }
                  );
                  if (userRes.ok) userProfile = await userRes.json();
                } catch (_) {}
                const allowed = doesMessageMentionUser(rawMessageText, recipientUid, userProfile, replyToSenderId);
                if (!allowed) {
                  return jsonResponse({
                    success: true,
                    skipped: true,
                    reason: "mentions_only",
                    total: validTokens.length,
                    delivered: 0,
                  });
                }
              }
            }
          }
        } catch (prefErr) {
          console.warn("[FCM Worker] Failed checking recipient chatNotifications pref:", prefErr?.message || prefErr);
        }
      }

      // Collapse multiple unread pushes per recipient into 1 unified inbox notification
      const cleanPreview = String(messageText || "").trim() || "New message";
      let notifTitle = (!isDm && chatTitle) ? `${senderName} \u00B7 ${chatTitle}` : senderName;
      let notifBody = cleanPreview;
      let unreadCount = 1;

      if (recipientUid) {
        try {
          const rtdbToken = await getRtdbToken();
          const unreadUrl = `${rtdbBase}/userUnreadNotifs/${encodeURIComponent(recipientUid)}.json?access_token=${encodeURIComponent(rtdbToken)}`;
          let prevCount = 0;
          let prevItems = [];
          const unreadRes = await fetch(unreadUrl, { method: "GET", headers: { Accept: "application/json" } });
          if (unreadRes.ok) {
            const existing = await unreadRes.json();
            if (existing && typeof existing === "object") {
              const updatedAt = Number(existing.updatedAt || 0);
              const isFresh = updatedAt === 0 || (Date.now() - updatedAt < 7 * 24 * 60 * 60 * 1000);
              if (isFresh) {
                prevCount = Math.max(0, Number(existing.count || 0) || 0);
                if (Array.isArray(existing.items)) {
                  prevItems = existing.items.filter((item) => item && typeof item === "object");
                }
              }
            }
          }

          unreadCount = prevCount + 1;
          const nextItems = [
            ...prevItems,
            {
              sender: senderName.slice(0, 40),
              text: cleanPreview.slice(0, 120),
              chatName: chatTitle.slice(0, 50),
              isDm: Boolean(isDm),
              chatId: chatId.slice(0, 80),
              ts: Date.now(),
            },
          ].slice(-5);

          await fetch(unreadUrl, {
            method: "PUT",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${rtdbToken}`,
            },
            body: JSON.stringify({
              count: unreadCount,
              updatedAt: Date.now(),
              items: nextItems,
            }),
          });

          if (unreadCount === 1) {
            notifTitle = (!isDm && chatTitle) ? `${senderName} \u00B7 ${chatTitle}` : senderName;
            notifBody = cleanPreview;
          } else {
            notifTitle = `Orion \u00B7 ${unreadCount} new messages`;
            notifBody = nextItems
              .slice(-5)
              .map((item) => `${item.sender || "Message"}: ${item.text || ""}`)
              .join("\n");
          }
        } catch (unreadErr) {
          console.warn("[FCM Worker] Failed updating unread notification buffer:", unreadErr?.message || unreadErr);
        }
      }

      // Get Google OAuth2 access token
      const accessToken = await getGoogleAccessToken(clientEmail, privateKey);

      // Dispatch to tokens
      const results = await Promise.all(
        validTokens.map((t) =>
          sendFcmMessage(projectId, accessToken, t, notifTitle, notifBody, {
            chatId: chatId,
            senderId: body.senderId ? String(body.senderId) : "",
            senderName: senderName,
            chatTitle: chatTitle,
            isDm: isDm ? "true" : "false",
            unreadCount: String(unreadCount),
          })
        )
      );

      const successCount = results.filter((r) => r.ok).length;
      return jsonResponse({
        success: successCount > 0,
        total: validTokens.length,
        delivered: successCount,
        results,
      });
    } catch (err) {
      return jsonResponse(
        {
          error: err.message || "Internal server error",
        },
        500,
        {},
        request
      );
    }
  },
};
