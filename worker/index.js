const ALLOWED_ORIGIN = 'https://frankb1022.github.io';
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_TOTAL_BYTES = 25 * 1024 * 1024;
const MAX_FILES = 10;
const ALLOWED_EXT = new Set(['jpg', 'jpeg', 'png', 'webp', 'heic', 'pdf']);
const ALLOWED_MIME = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
  'application/pdf',
  'application/octet-stream',
  '',
]);

function json(data, status, headers) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...headers,
    },
  });
}

function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Archive-Token',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function isLocalOrigin(origin) {
  try {
    const url = new URL(origin);
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      (url.hostname === 'localhost' || url.hostname === '127.0.0.1')
    );
  } catch {
    return false;
  }
}

function allowedOrigin(request, env) {
  const origin = request.headers.get('Origin') || '';
  if (!origin) return ALLOWED_ORIGIN;
  if (origin === ALLOWED_ORIGIN) return origin;
  if (String(env.ALLOW_LOCAL_ORIGIN || '') === 'true' && isLocalOrigin(origin)) return origin;
  return '';
}

function timingSafeEqual(left, right) {
  const a = String(left || '');
  const b = String(right || '');
  const encoder = new TextEncoder();
  const aa = encoder.encode(a);
  const bb = encoder.encode(b);
  const len = Math.max(aa.length, bb.length);
  let diff = aa.length === bb.length ? 0 : 1;
  for (let i = 0; i < len; i += 1) {
    diff |= (aa[i] || 0) ^ (bb[i] || 0);
  }
  return diff === 0;
}

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function authorized(request, env) {
  const expected = String(env.AUTH_TOKEN_HASH || '').trim().toLowerCase();
  const token = String(request.headers.get('X-Archive-Token') || '').trim();
  if (!expected || !token) return false;
  const actual = await sha256Hex(token);
  return timingSafeEqual(actual, expected);
}

function sanitizeText(value, max) {
  return String(value || '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .trim()
    .slice(0, max);
}

function excerptOf(notes) {
  const compact = sanitizeText(notes, 12000).replace(/\s+/g, ' ');
  return compact.length > 180 ? `${compact.slice(0, 177)}...` : compact;
}

function extensionOf(name) {
  const parts = String(name || '').toLowerCase().split('.');
  return parts.length > 1 ? parts.pop() : '';
}

function sanitizeFilename(name) {
  const base = String(name || 'file').split(/[/\\]/).pop() || 'file';
  const cleaned = base.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^\.+/, '').slice(0, 80);
  return cleaned || 'file';
}

function uniqueFilename(name, used) {
  let candidate = sanitizeFilename(name);
  if (!used.has(candidate)) {
    used.add(candidate);
    return candidate;
  }
  const ext = extensionOf(candidate);
  const stem = ext ? candidate.slice(0, -(ext.length + 1)) : candidate;
  let index = 2;
  while (used.has(`${stem}-${index}${ext ? `.${ext}` : ''}`)) index += 1;
  candidate = `${stem}-${index}${ext ? `.${ext}` : ''}`;
  used.add(candidate);
  return candidate;
}

function decodeBase64Size(b64) {
  const clean = String(b64 || '').replace(/\s+/g, '');
  if (!clean) return 0;
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  return Math.floor((clean.length * 3) / 4) - padding;
}

function utf8ToBase64(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function randomId() {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function todayStamp(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

function githubConfig(env) {
  return {
    token: String(env.GITHUB_TOKEN || ''),
    owner: String(env.GITHUB_OWNER || 'frankb1022'),
    repo: String(env.GITHUB_REPO || ''),
  };
}

async function github(env, path, options = {}) {
  const { token } = githubConfig(env);
  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'User-Agent': 'family-archive-contribute-worker',
    'X-GitHub-Api-Version': '2022-11-28',
    ...(options.headers || {}),
  };
  const response = await fetch(`https://api.github.com${path}`, {
    ...options,
    headers,
  });
  const text = await response.text();
  let body = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  return { ok: response.ok, status: response.status, body };
}

async function verifyTurnstile(env, token, ip) {
  const secret = String(env.TURNSTILE_SECRET || '');
  if (!secret) return true;
  if (!token) return false;
  const body = new URLSearchParams({ secret, response: token });
  if (ip) body.set('remoteip', ip);
  const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    body,
  });
  const payload = await response.json().catch(() => ({}));
  return Boolean(payload && payload.success);
}

async function parseSubmitBody(request) {
  const contentType = request.headers.get('Content-Type') || '';
  if (contentType.includes('application/json')) {
    return request.json();
  }
  if (contentType.includes('multipart/form-data')) {
    const form = await request.formData();
    const files = [];
    for (const value of form.getAll('files')) {
      if (!value || typeof value === 'string') continue;
      const buffer = new Uint8Array(await value.arrayBuffer());
      let binary = '';
      const chunk = 0x8000;
      for (let i = 0; i < buffer.length; i += chunk) {
        binary += String.fromCharCode(...buffer.subarray(i, i + chunk));
      }
      const contentBase64 = btoa(binary);
      files.push({
        name: value.name,
        type: value.type,
        size: value.size,
        contentBase64,
        b64FileBase64: utf8ToBase64(contentBase64),
      });
    }
    return {
      submitter: form.get('submitter'),
      relationship: form.get('relationship'),
      branch: form.get('branch'),
      topic: form.get('topic'),
      notes: form.get('notes'),
      website: form.get('website'),
      turnstileToken: form.get('turnstileToken'),
      files,
    };
  }
  throw new Error('unsupported-type');
}

function validateFiles(files) {
  if (!Array.isArray(files)) return { error: 'Attachments must be a list.' };
  if (files.length > MAX_FILES) return { error: 'Please attach 10 files or fewer.' };
  const used = new Set();
  const cleaned = [];
  let total = 0;
  for (const file of files) {
    const name = uniqueFilename(file && file.name, used);
    const ext = extensionOf(name);
    const type = String((file && file.type) || '').toLowerCase();
    if (!ALLOWED_EXT.has(ext) || !ALLOWED_MIME.has(type)) {
      return { error: 'Please attach only JPG, PNG, WEBP, HEIC, or PDF files.' };
    }
    const contentBase64 = String((file && file.contentBase64) || '').replace(/\s+/g, '');
    if (!contentBase64) return { error: 'An attachment was empty.' };
    const size = Number(file && file.size) || decodeBase64Size(contentBase64);
    if (size > MAX_FILE_BYTES || decodeBase64Size(contentBase64) > MAX_FILE_BYTES) {
      return { error: 'Each file must be 10 MB or smaller.' };
    }
    total += size;
    if (total > MAX_TOTAL_BYTES) return { error: 'Attachments together must be 25 MB or smaller.' };
    const b64FileBase64 = String((file && file.b64FileBase64) || '').replace(/\s+/g, '') || utf8ToBase64(contentBase64);
    cleaned.push({
      name,
      type: type || (ext === 'pdf' ? 'application/pdf' : 'application/octet-stream'),
      size,
      contentBase64,
      b64FileBase64,
    });
  }
  return { files: cleaned };
}

function submissionMarkdown(record) {
  const files = record.attachments.length
    ? record.attachments.map((file) => `- ${file.name} (${file.size} bytes, ${file.type})`).join('\n')
    : '- None';
  return [
    `# Submission ${record.id}`,
    '',
    `- Submitted at: ${record.submittedAt}`,
    `- Submitter: ${record.submitter}`,
    `- Relationship: ${record.relationship || 'Not given'}`,
    `- Branch: ${record.branch}`,
    `- Topic: ${record.topic || 'Not given'}`,
    '',
    '## Notes',
    '',
    record.notes,
    '',
    '## Attachments',
    '',
    files,
    '',
  ].join('\n');
}

function prBody(record) {
  return [
    `Submission ID: ${record.id}`,
    `Submitter: ${record.submitter}`,
    `Relationship: ${record.relationship || 'Not given'}`,
    `Branch: ${record.branch}`,
    `Topic: ${record.topic || 'Not given'}`,
    '',
    record.excerpt,
    '',
    'Files:',
    ...(record.attachments.length ? record.attachments.map((file) => `- ${file.name}`) : ['- None']),
    '',
    `Metadata: submissions/${record.id}/metadata.json`,
  ].join('\n');
}

async function putFile(env, branch, path, contentBase64, message) {
  const { owner, repo } = githubConfig(env);
  return github(env, `/repos/${owner}/${repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message,
      content: contentBase64,
      branch,
    }),
  });
}

async function handleSubmit(request, env) {
  const config = githubConfig(env);
  if (!config.token || !config.repo || !env.AUTH_TOKEN_HASH) {
    return { status: 503, body: { error: 'The archive Worker is not fully configured yet.' } };
  }
  let payload;
  try {
    payload = await parseSubmitBody(request);
  } catch {
    return { status: 400, body: { error: 'Send the note as JSON or a form upload.' } };
  }
  if (sanitizeText(payload.website, 200)) {
    return { status: 400, body: { error: 'The note could not be accepted.' } };
  }
  const submitter = sanitizeText(payload.submitter, 120);
  const notes = sanitizeText(payload.notes, 12000);
  if (!submitter || !notes) {
    return { status: 400, body: { error: 'Please enter your name and the note or correction.' } };
  }
  const turnstileOk = await verifyTurnstile(
    env,
    sanitizeText(payload.turnstileToken, 4000),
    request.headers.get('CF-Connecting-IP') || '',
  );
  if (!turnstileOk) {
    return { status: 400, body: { error: 'The spam check did not pass. Please try again.' } };
  }
  const checked = validateFiles(payload.files || []);
  if (checked.error) return { status: 400, body: { error: checked.error } };

  const submittedAt = new Date().toISOString();
  const id = `${todayStamp()}-${randomId()}`;
  const branch = `submission/${id}`;
  const record = {
    id,
    submittedAt,
    submitter,
    relationship: sanitizeText(payload.relationship, 160),
    branch: sanitizeText(payload.branch, 120) || 'General / Multiple Lines',
    topic: sanitizeText(payload.topic, 180),
    notes,
    excerpt: excerptOf(notes),
    attachments: checked.files.map((file) => ({ name: file.name, size: file.size, type: file.type })),
  };

  const { owner, repo } = config;
  const mainRef = await github(env, `/repos/${owner}/${repo}/git/ref/heads/main`);
  const sha = mainRef.body && mainRef.body.object && mainRef.body.object.sha;
  if (!mainRef.ok || !sha) {
    return { status: 502, body: { error: 'The submissions archive could not be reached.' } };
  }
  const created = await github(env, `/repos/${owner}/${repo}/git/refs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ref: `refs/heads/${branch}`, sha }),
  });
  if (!created.ok) {
    return { status: 502, body: { error: 'The submission branch could not be created.' } };
  }

  const message = `Add family submission ${id}`;
  const writes = [
    putFile(env, branch, `submissions/${id}/submission.md`, utf8ToBase64(submissionMarkdown(record)), message),
    putFile(
      env,
      branch,
      `submissions/${id}/metadata.json`,
      utf8ToBase64(`${JSON.stringify(record, null, 2)}\n`),
      message,
    ),
  ];
  for (const file of checked.files) {
    writes.push(putFile(env, branch, `submissions/${id}/files/${file.name}`, file.contentBase64, message));
    writes.push(putFile(env, branch, `submissions/${id}/files/${file.name}.b64`, file.b64FileBase64, message));
  }
  const results = [];
  for (const write of writes) {
    results.push(await write);
  }
  if (results.some((result) => !result.ok)) {
    return { status: 502, body: { error: 'The submission files could not be saved.' } };
  }

  const topic = record.topic || 'Family note';
  const pull = await github(env, `/repos/${owner}/${repo}/pulls`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: `Submission: ${topic} (${record.submitter})`.slice(0, 240),
      head: branch,
      base: 'main',
      body: prBody(record),
    }),
  });
  if (!pull.ok) {
    return { status: 502, body: { error: 'The submission was saved, but the review request could not be opened.' } };
  }
  return {
    status: 200,
    body: {
      id,
      prNumber: pull.body && pull.body.number,
      status: 'Submitted',
    },
  };
}

function statusForPull(pr) {
  if (pr.merged_at) return 'Added to Tree';
  const labels = Array.isArray(pr.labels) ? pr.labels : [];
  if (labels.some((label) => String(label.name || label).toLowerCase() === 'researching')) {
    return 'Researching';
  }
  return 'Submitted';
}

function submissionIdFromPr(pr) {
  const ref = pr && pr.head && pr.head.ref ? String(pr.head.ref) : '';
  if (!ref.startsWith('submission/')) return '';
  return ref.slice('submission/'.length);
}

async function readMetadata(env, id, ref) {
  const { owner, repo } = githubConfig(env);
  const path = `submissions/${id}/metadata.json`.split('/').map(encodeURIComponent).join('/');
  const result = await github(env, `/repos/${owner}/${repo}/contents/${path}?ref=${encodeURIComponent(ref)}`, {
    headers: { Accept: 'application/vnd.github.raw' },
  });
  if (!result.ok || !result.body) return null;
  if (typeof result.body === 'object' && result.body.content && result.body.encoding === 'base64') {
    try {
      return JSON.parse(atob(String(result.body.content).replace(/\s+/g, '')));
    } catch {
      return null;
    }
  }
  if (typeof result.body === 'object') return result.body;
  try {
    return JSON.parse(String(result.body));
  } catch {
    return null;
  }
}

function sanitizeInventoryItem(item) {
  const attachments = Array.isArray(item.attachments)
    ? item.attachments.map((file) => ({
        name: sanitizeFilename(file && file.name),
        size: Number(file && file.size) || 0,
        type: sanitizeText(file && file.type, 80),
      }))
    : [];
  return {
    id: sanitizeText(item.id, 80),
    prNumber: Number(item.prNumber) || 0,
    submittedAt: sanitizeText(item.submittedAt, 40),
    submitter: sanitizeText(item.submitter, 120),
    branch: sanitizeText(item.branch, 120),
    topic: sanitizeText(item.topic, 180),
    excerpt: sanitizeText(item.excerpt, 200),
    attachments,
    status: item.status,
  };
}

async function listSubmissionPulls(env) {
  const { owner, repo } = githubConfig(env);
  const pulls = [];
  for (let page = 1; page <= 5; page += 1) {
    const result = await github(
      env,
      `/repos/${owner}/${repo}/pulls?state=all&per_page=100&page=${page}`,
    );
    if (!result.ok || !Array.isArray(result.body)) {
      return { error: true, pulls: [] };
    }
    pulls.push(...result.body);
    if (result.body.length < 100) break;
  }
  return { error: false, pulls: pulls.filter((pr) => submissionIdFromPr(pr)) };
}

async function handleInventory(env) {
  const config = githubConfig(env);
  if (!config.token || !config.repo || !env.AUTH_TOKEN_HASH) {
    return { status: 503, body: { error: 'The archive Worker is not fully configured yet.' } };
  }
  const listed = await listSubmissionPulls(env);
  if (listed.error) {
    return { status: 502, body: { error: 'The inventory could not be loaded.' } };
  }
  const items = [];
  for (const pr of listed.pulls) {
    const id = submissionIdFromPr(pr);
    const ref = pr.merged_at ? 'main' : pr.head.ref;
    const metadata = (await readMetadata(env, id, ref)) || {};
    items.push(
      sanitizeInventoryItem({
        id: metadata.id || id,
        prNumber: pr.number,
        submittedAt: metadata.submittedAt || pr.created_at,
        submitter: metadata.submitter || '',
        branch: metadata.branch || '',
        topic: metadata.topic || pr.title || '',
        excerpt: metadata.excerpt || '',
        attachments: metadata.attachments || [],
        status: statusForPull(pr),
      }),
    );
  }
  items.sort((a, b) => String(b.submittedAt).localeCompare(String(a.submittedAt)));
  return { status: 200, body: items };
}

export async function handleRequest(request, env) {
  const origin = allowedOrigin(request, env);
  if (request.headers.get('Origin') && !origin) {
    return json({ error: 'Origin not allowed.' }, 403, corsHeaders(ALLOWED_ORIGIN));
  }
  const cors = corsHeaders(origin || ALLOWED_ORIGIN);
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: cors });
  }

  const url = new URL(request.url);
  if (request.method === 'GET' && url.pathname === '/inventory') {
    if (!(await authorized(request, env))) {
      return json({ error: 'Unauthorized.' }, 401, cors);
    }
    const result = await handleInventory(env);
    return json(result.body, result.status, cors);
  }
  if (request.method === 'POST' && url.pathname === '/submit') {
    if (!(await authorized(request, env))) {
      return json({ error: 'Unauthorized.' }, 401, cors);
    }
    const result = await handleSubmit(request, env);
    return json(result.body, result.status, cors);
  }
  if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/health')) {
    return json({ ok: true }, 200, cors);
  }
  return json({ error: 'Not found.' }, 404, cors);
}

export default {
  fetch(request, env) {
    return handleRequest(request, env);
  },
};
