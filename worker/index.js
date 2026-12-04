/**
 * Mushaf Al-Qalam — Cloudflare Worker Backend
 * Handles Google OAuth 2.0 authentication (HttpOnly session cookies)
 * and per-user cloud persistence of Mushaf strokes in Cloudflare D1.
 */

const SESSION_COOKIE = 'mushaf_session';
const OAUTH_STATE_COOKIE = 'mushaf_oauth_state';
const SESSION_TTL_SEC = 60 * 60 * 24 * 30; // 30 days
const MAX_STROKES_BYTES = 2 * 1024 * 1024; // 2 MB per page

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders
    }
  });
}

function parseCookies(request) {
  const header = request.headers.get('Cookie') || '';
  const map = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) map[k] = decodeURIComponent(v);
  }
  return map;
}

function buildCookie(name, value, maxAgeSec, isSecure) {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSec}`
  ];
  if (isSecure) parts.push('Secure');
  return parts.join('; ');
}

function randomHex(byteLen = 32) {
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha256Hex(str) {
  const data = new TextEncoder().encode(str);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
}

function getRedirectUri(request) {
  const url = new URL(request.url);
  return `${url.origin}/api/auth/callback`;
}

function isOAuthConfigured(env) {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
}

async function getSessionUser(request, env) {
  if (!env.DB) return null;
  const cookies = parseCookies(request);
  const rawToken = cookies[SESSION_COOKIE];
  if (!rawToken) return null;

  const tokenHash = await sha256Hex(rawToken);
  const now = Date.now();
  const row = await env.DB.prepare(
    `SELECT u.id, u.email, u.name, u.picture, s.expires_at
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?`
  ).bind(tokenHash).first();

  if (!row) return null;
  if (row.expires_at < now) {
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
    return null;
  }
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    picture: row.picture
  };
}

async function handleAuthMe(request, env) {
  const configured = isOAuthConfigured(env);
  const redirectUri = getRedirectUri(request);
  const user = await getSessionUser(request, env);
  return json({ configured, user, redirectUri });
}

async function handleAuthGoogle(request, env) {
  const redirectUri = getRedirectUri(request);
  if (!isOAuthConfigured(env)) {
    return json({
      error: 'not_configured',
      message: 'Google OAuth belum dikonfigurasi pada Cloudflare Worker.',
      redirectUri
    }, 503);
  }

  const state = randomHex(24);
  const url = new URL(request.url);
  const isSecure = url.protocol === 'https:';

  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authUrl.searchParams.set('client_id', env.GOOGLE_CLIENT_ID);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', 'openid email profile');
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('prompt', 'select_account');

  return new Response(null, {
    status: 302,
    headers: {
      Location: authUrl.toString(),
      'Set-Cookie': buildCookie(OAUTH_STATE_COOKIE, state, 600, isSecure),
      'Cache-Control': 'no-store'
    }
  });
}

async function handleAuthCallback(request, env) {
  const url = new URL(request.url);
  const isSecure = url.protocol === 'https:';
  const redirectUri = getRedirectUri(request);

  if (!isOAuthConfigured(env) || !env.DB) {
    return Response.redirect(`${url.origin}/?auth=error_config`, 302);
  }

  const errParam = url.searchParams.get('error');
  if (errParam) {
    return Response.redirect(`${url.origin}/?auth=cancelled`, 302);
  }

  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const cookies = parseCookies(request);

  if (!code || !state || !cookies[OAUTH_STATE_COOKIE] || cookies[OAUTH_STATE_COOKIE] !== state) {
    return Response.redirect(`${url.origin}/?auth=invalid_state`, 302);
  }

  // Exchange authorization code for access token
  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code'
    })
  });

  if (!tokenRes.ok) {
    console.error('Google token exchange failed', tokenRes.status);
    return Response.redirect(`${url.origin}/?auth=token_error`, 302);
  }

  const tokenData = await tokenRes.json();
  if (!tokenData.access_token) {
    return Response.redirect(`${url.origin}/?auth=token_error`, 302);
  }

  // Fetch Google user profile
  const userRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: { Authorization: `Bearer ${tokenData.access_token}` }
  });

  if (!userRes.ok) {
    return Response.redirect(`${url.origin}/?auth=profile_error`, 302);
  }

  const profile = await userRes.json();
  if (!profile.sub || !profile.email) {
    return Response.redirect(`${url.origin}/?auth=profile_error`, 302);
  }

  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO users (id, email, name, picture, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       email = excluded.email,
       name = excluded.name,
       picture = excluded.picture,
       updated_at = excluded.updated_at`
  ).bind(
    profile.sub,
    profile.email,
    profile.name || profile.email.split('@')[0],
    profile.picture || '',
    now,
    now
  ).run();

  const rawSession = randomHex(32);
  const tokenHash = await sha256Hex(rawSession);
  const expiresAt = now + SESSION_TTL_SEC * 1000;

  await env.DB.prepare(
    `INSERT INTO sessions (token_hash, user_id, expires_at, created_at)
     VALUES (?, ?, ?, ?)`
  ).bind(tokenHash, profile.sub, expiresAt, now).run();

  const headers = new Headers({
    Location: `${url.origin}/?auth=success`,
    'Cache-Control': 'no-store'
  });
  headers.append('Set-Cookie', buildCookie(SESSION_COOKIE, rawSession, SESSION_TTL_SEC, isSecure));
  headers.append('Set-Cookie', buildCookie(OAUTH_STATE_COOKIE, '', 0, isSecure));

  return new Response(null, { status: 302, headers });
}

async function handleAuthLogout(request, env) {
  const url = new URL(request.url);
  const isSecure = url.protocol === 'https:';
  const cookies = parseCookies(request);
  const rawToken = cookies[SESSION_COOKIE];

  if (rawToken && env.DB) {
    const tokenHash = await sha256Hex(rawToken);
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
  }

  return json({ ok: true }, 200, {
    'Set-Cookie': buildCookie(SESSION_COOKIE, '', 0, isSecure)
  });
}

async function handleGetStrokes(request, env) {
  const user = await getSessionUser(request, env);
  if (!user) return json({ error: 'unauthorized' }, 401);

  const url = new URL(request.url);
  const key = url.searchParams.get('key');

  if (!key) {
    const { results } = await env.DB.prepare(
      `SELECT storage_key, updated_at FROM user_strokes WHERE user_id = ? ORDER BY updated_at DESC`
    ).bind(user.id).all();
    return json({ pages: results || [] });
  }

  const row = await env.DB.prepare(
    `SELECT strokes_json, updated_at FROM user_strokes WHERE user_id = ? AND storage_key = ?`
  ).bind(user.id, key).first();

  if (!row) {
    return json({ storageKey: key, strokes: null, updatedAt: null });
  }

  let strokes = [];
  try {
    strokes = JSON.parse(row.strokes_json);
  } catch {
    strokes = [];
  }
  return json({ storageKey: key, strokes, updatedAt: row.updated_at });
}

async function handlePutStrokes(request, env) {
  const user = await getSessionUser(request, env);
  if (!user) return json({ error: 'unauthorized' }, 401);

  const rawText = await request.text();
  if (rawText.length > MAX_STROKES_BYTES) {
    return json({ error: 'payload_too_large' }, 413);
  }

  let body;
  try {
    body = JSON.parse(rawText);
  } catch {
    return json({ error: 'invalid_json' }, 400);
  }

  const storageKey = typeof body.storageKey === 'string' ? body.storageKey.trim() : '';
  if (!storageKey || storageKey.length > 64 || !Array.isArray(body.strokes)) {
    return json({ error: 'invalid_payload' }, 400);
  }

  const now = Date.now();
  const serialized = JSON.stringify(body.strokes);

  await env.DB.prepare(
    `INSERT INTO user_strokes (user_id, storage_key, strokes_json, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id, storage_key) DO UPDATE SET
       strokes_json = excluded.strokes_json,
       updated_at = excluded.updated_at`
  ).bind(user.id, storageKey, serialized, now).run();

  return json({ ok: true, storageKey, count: body.strokes.length, updatedAt: now });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;

    if (pathname.startsWith('/api/')) {
      try {
        if (pathname === '/api/auth/me' && request.method === 'GET') {
          return await handleAuthMe(request, env);
        }
        if (pathname === '/api/auth/google' && request.method === 'GET') {
          return await handleAuthGoogle(request, env);
        }
        if (pathname === '/api/auth/callback' && request.method === 'GET') {
          return await handleAuthCallback(request, env);
        }
        if (pathname === '/api/auth/logout' && request.method === 'POST') {
          return await handleAuthLogout(request, env);
        }
        if (pathname === '/api/strokes' && request.method === 'GET') {
          return await handleGetStrokes(request, env);
        }
        if (pathname === '/api/strokes' && request.method === 'PUT') {
          return await handlePutStrokes(request, env);
        }
        return json({ error: 'not_found' }, 404);
      } catch (err) {
        console.error('API error', pathname, err);
        return json({ error: 'internal_error' }, 500);
      }
    }

    return env.ASSETS.fetch(request);
  }
};
