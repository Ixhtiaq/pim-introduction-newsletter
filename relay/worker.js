/*
  Pain in Motion Profile Card Relay (Cloudflare Worker)
  Stores drafts and final newsletter cards in a private GitHub repository.

  Required Environment Variables / Secrets:
    GITHUB_TOKEN    (Secret) Fine-grained PAT: "Contents: Read & Write" on ONE private repo only
    GITHUB_REPO     (Text)   e.g. username/pim-newsletter-submissions
    ALLOWED_ORIGIN  (Text)   e.g. https://username.github.io (comma-separated if multiple)
    ACCESS_CODE     (Secret) Strongly recommended shared invite code passed via ?code=...
*/

const LIMITS = {
  jsonBytes: 7 * 1024 * 1024,
  pngBytes: 5 * 1024 * 1024,
  jpgBytes: 2 * 1024 * 1024,
};

const VALID_ID = /^[a-z0-9]{12,32}$/;

const ALLOWED_FIELDS = [
  'type',
  'theme',
  'photoSide',
  'firstName',
  'lastName',
  'name',
  'nick',
  'age',
  'position',
  'stayPeriod',
  'since',
  'research',
  'supervisors',
  'expert',
  'studied',
  'origin',
  'favAspect',
  'instagram',
  'unwind',
  'funFact',
  'photoZoom',
  'photoX',
  'photoY',
];

export default {
  async fetch(request, env) {
    const reqOrigin = request.headers.get('Origin') || '';
    const allowedOrigins = (env.ALLOWED_ORIGIN || '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
    const originPermitted = allowedOrigins.includes(reqOrigin);

    const corsHeaders = {
      'Access-Control-Allow-Origin': originPermitted ? reqOrigin : allowedOrigins[0] || '',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-Access-Code',
      Vary: 'Origin',
    };

    const jsonResponse = (status, payload) =>
      new Response(JSON.stringify(payload), {
        status,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: originPermitted ? 204 : 403, headers: corsHeaders });
    }
    if (request.method !== 'POST') {
      return jsonResponse(405, { error: 'Method not allowed; use POST.' });
    }
    if (!originPermitted) {
      return jsonResponse(403, { error: 'Origin is not authorized to submit cards.' });
    }
    if (env.ACCESS_CODE) {
      const provided = request.headers.get('X-Access-Code') || '';
      if (!safeEqual(provided, env.ACCESS_CODE)) {
        return jsonResponse(401, { error: 'Invalid or missing access code.' });
      }
    }

    const declaredLen = Number(request.headers.get('Content-Length') || 0);
    if (declaredLen > LIMITS.jsonBytes) {
      return jsonResponse(413, { error: 'Submission payload exceeds size limit.' });
    }

    let rawBody;
    try {
      rawBody = await request.text();
    } catch {
      return jsonResponse(400, { error: 'Could not read request body.' });
    }
    if (rawBody.length > LIMITS.jsonBytes) {
      return jsonResponse(413, { error: 'Submission payload exceeds size limit.' });
    }

    let payload;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return jsonResponse(400, { error: 'Request body must be valid JSON.' });
    }

    const { id, answers } = payload || {};
    if (!VALID_ID.test(id || '')) {
      return jsonResponse(400, { error: 'Invalid submission identifier.' });
    }
    if (!answers || typeof answers !== 'object' || Array.isArray(answers)) {
      return jsonResponse(400, { error: 'Missing profile answers.' });
    }

    const clean = sanitizeAnswers(answers);
    const displayName =
      clean.name || [clean.firstName, clean.lastName].filter(Boolean).join(' ') || id;
    const repo = createGitHubClient(env);
    const route = new URL(request.url).pathname;

    try {
      if (route === '/draft') {
        const draftBody = JSON.stringify(
          { ...clean, id, savedAt: new Date().toISOString() },
          null,
          2
        );
        await repo.upsert(`drafts/${id}.json`, toBase64(draftBody), `Draft: ${displayName}`);
        return jsonResponse(200, { status: 'draft-saved' });
      }

      if (route === '/submit') {
        const cardBase64 = extractVerifiedImage(payload.card, 'image/png', 'iVBORw0KGgo', LIMITS.pngBytes);
        const photoBase64 = extractVerifiedImage(payload.photo, 'image/jpeg', '/9j/', LIMITS.jpgBytes);
        if (!cardBase64) {
          return jsonResponse(400, { error: 'Card PNG is missing, invalid, or exceeds size limit.' });
        }

        const month = new Date().toISOString().slice(0, 7);
        const folder = `submissions/${month}/${toSlug(displayName)}-${id.slice(0, 6)}`;
        const record = { ...clean, id, submittedAt: new Date().toISOString() };

        await repo.upsert(
          `${folder}/answers.json`,
          toBase64(JSON.stringify(record, null, 2)),
          `Profile answers: ${displayName}`
        );
        await repo.upsert(`${folder}/card.png`, cardBase64, `Profile card: ${displayName}`);
        if (photoBase64) {
          await repo.upsert(`${folder}/photo.jpg`, photoBase64, `Portrait photo: ${displayName}`);
        }
        await repo.remove(`drafts/${id}.json`, `Remove completed draft: ${displayName}`);

        return jsonResponse(200, { status: 'submitted', folder });
      }

      return jsonResponse(404, { error: 'Unknown endpoint.' });
    } catch (err) {
      return jsonResponse(502, {
        error: 'Could not store files in GitHub.',
        detail: String(err?.message || err).slice(0, 200),
      });
    }
  },
};

function safeEqual(a, b) {
  const strA = String(a);
  const strB = String(b);
  const len = Math.max(strA.length, strB.length);
  let diff = strA.length ^ strB.length;
  for (let i = 0; i < len; i++) {
    diff |= (strA.charCodeAt(i) || 0) ^ (strB.charCodeAt(i) || 0);
  }
  return diff === 0;
}

function createGitHubClient(env) {
  const apiRoot = `https://api.github.com/repos/${env.GITHUB_REPO}/contents/`;
  const headers = {
    Authorization: `Bearer ${env.GITHUB_TOKEN}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'pim-newsletter-card-relay',
  };

  const encodePath = (path) => path.split('/').map(encodeURIComponent).join('/');

  async function getSha(path) {
    const res = await fetch(apiRoot + encodePath(path), { headers });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`GET ${path} failed (${res.status})`);
    const body = await res.json();
    return body.sha;
  }

  return {
    async upsert(path, base64Content, commitMessage) {
      const existingSha = await getSha(path);
      const res = await fetch(apiRoot + encodePath(path), {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          message: commitMessage,
          content: base64Content,
          ...(existingSha ? { sha: existingSha } : {}),
        }),
      });
      if (!res.ok) {
        throw new Error(`PUT ${path} failed (${res.status}): ${await res.text()}`);
      }
    },
    async remove(path, commitMessage) {
      const existingSha = await getSha(path);
      if (!existingSha) return;
      await fetch(apiRoot + encodePath(path), {
        method: 'DELETE',
        headers,
        body: JSON.stringify({ message: commitMessage, sha: existingSha }),
      });
    },
  };
}

function sanitizeAnswers(raw) {
  const sanitized = {};
  for (const field of ALLOWED_FIELDS) {
    if (raw[field] !== undefined && raw[field] !== null) {
      sanitized[field] = String(raw[field]).slice(0, 400);
    }
  }
  return sanitized;
}

function extractVerifiedImage(value, mimeType, magicPrefix, maxBytes) {
  const prefix = `data:${mimeType};base64,`;
  if (typeof value !== 'string' || !value.startsWith(prefix)) return null;
  const rawBase64 = value.slice(prefix.length);
  if (!rawBase64.startsWith(magicPrefix)) return null;
  if (!/^[A-Za-z0-9+/=]+$/.test(rawBase64)) return null;
  return rawBase64.length * 0.75 <= maxBytes ? rawBase64 : null;
}

function toBase64(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function toSlug(input) {
  return (
    String(input || 'member')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || 'member'
  );
}
