import { createHash, webcrypto } from 'node:crypto';
import { handleRequest } from './index.js';
import { deriveArchiveToken, hashArchiveToken } from '../scripts/compute-auth-hash.mjs';

const ORIGIN = 'https://frankb1022.github.io';
const TOKEN = 'test-archive-token-value';
const TOKEN_HASH = createHash('sha256').update(TOKEN).digest('hex');

function env(overrides = {}) {
  return {
    GITHUB_TOKEN: 'ghs_test',
    AUTH_TOKEN_HASH: TOKEN_HASH,
    GITHUB_OWNER: 'frankb1022',
    GITHUB_REPO: 'family-submissions',
    ALLOW_LOCAL_ORIGIN: 'false',
    ...overrides,
  };
}

function request(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (!headers.has('Origin')) headers.set('Origin', ORIGIN);
  return new Request(`https://worker.example${path}`, { ...options, headers });
}

function jsonRequest(path, body, token = TOKEN) {
  return request(path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Archive-Token': token,
    },
    body: JSON.stringify(body),
  });
}

function sampleFile() {
  const contentBase64 = Buffer.from('hello-pdf').toString('base64');
  return {
    name: 'Scan Copy.pdf',
    type: 'application/pdf',
    size: 9,
    contentBase64,
    b64FileBase64: Buffer.from(contentBase64).toString('base64'),
  };
}

function sampleBody(overrides = {}) {
  return {
    submitter: 'Alex Family',
    relationship: 'Cousin',
    branch: 'General / Multiple Lines',
    topic: 'Wedding photo date',
    notes: 'The wedding photo is from June, not July.',
    website: '',
    files: [sampleFile()],
    ...overrides,
  };
}

function installGithubMock(state) {
  globalThis.fetch = async (url, options = {}) => {
    const href = String(url);
    const method = (options.method || 'GET').toUpperCase();
    state.calls.push({ href, method, body: options.body || null, headers: options.headers || {} });

    if (href.includes('/git/ref/heads/main') && method === 'GET') {
      return Response.json({ object: { sha: 'abc123' } });
    }
    if (href.endsWith('/git/refs') && method === 'POST') {
      const payload = JSON.parse(options.body);
      state.branch = payload.ref.replace('refs/heads/', '');
      return Response.json({ ref: payload.ref }, { status: 201 });
    }
    if (href.includes('/contents/') && method === 'PUT') {
      const path = decodeURIComponent(href.split('/contents/')[1]);
      const payload = JSON.parse(options.body);
      state.files[path] = payload;
      return Response.json({ content: { path } }, { status: 201 });
    }
    if (href.endsWith('/pulls') && method === 'POST') {
      const payload = JSON.parse(options.body);
      state.pull = payload;
      return Response.json({ number: 17, html_url: 'https://example.test/pull/17' }, { status: 201 });
    }
    if (href.includes('/pulls?state=all') && method === 'GET') {
      return Response.json(state.inventoryPulls || []);
    }
    if (href.includes('/contents/') && method === 'GET') {
      const path = decodeURIComponent(href.split('/contents/')[1].split('?')[0]);
      const metadata = state.metadata[path];
      if (!metadata) return new Response('missing', { status: 404 });
      return new Response(JSON.stringify(metadata), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(`unmocked ${method} ${href}`, { status: 500 });
  };
}

const originalFetch = globalThis.fetch;

async function readJson(response) {
  return { status: response.status, body: await response.json(), headers: response.headers };
}

let passed = 0;
function assert(condition, message) {
  if (!condition) throw new Error(message);
  passed += 1;
}

async function test(name, fn) {
  try {
    await fn();
    console.log(`ok  ${name}`);
  } catch (error) {
    console.error(`not ok  ${name}`);
    throw error;
  } finally {
    globalThis.fetch = originalFetch;
  }
}

await test('compute-auth-hash helper derives a stable token hash', async () => {
  const token = await deriveArchiveToken('example-passphrase');
  const hash = await hashArchiveToken(token);
  assert(token.length === 64, 'token should be 32-byte hex');
  assert(hash.length === 64, 'hash should be sha256 hex');
  const again = await hashArchiveToken(await deriveArchiveToken('example-passphrase'));
  assert(hash === again, 'hash should be stable');
});

await test('wrong token is rejected with 401', async () => {
  const response = await handleRequest(
    request('/inventory', { headers: { 'X-Archive-Token': 'wrong-token' } }),
    env(),
  );
  const result = await readJson(response);
  assert(result.status === 401, `expected 401, got ${result.status}`);
});

await test('honeypot submissions are rejected', async () => {
  const state = { calls: [], files: {} };
  installGithubMock(state);
  const response = await handleRequest(jsonRequest('/submit', sampleBody({ website: 'http://spam.test' })), env());
  const result = await readJson(response);
  assert(result.status === 400, `expected 400, got ${result.status}`);
  assert(state.calls.length === 0, 'honeypot must not call GitHub');
});

await test('disallowed file types are rejected', async () => {
  const state = { calls: [], files: {} };
  installGithubMock(state);
  const response = await handleRequest(
    jsonRequest(
      '/submit',
      sampleBody({
        files: [
          {
            name: 'notes.exe',
            type: 'application/octet-stream',
            size: 4,
            contentBase64: Buffer.from('abcd').toString('base64'),
            b64FileBase64: Buffer.from('YQ==').toString('base64'),
          },
        ],
      }),
    ),
    env(),
  );
  const result = await readJson(response);
  assert(result.status === 400, `expected 400, got ${result.status}`);
  assert(state.calls.length === 0, 'bad files must not call GitHub');
});

await test('valid submission creates branch, files, and pull request', async () => {
  const state = { calls: [], files: {} };
  installGithubMock(state);
  const response = await handleRequest(jsonRequest('/submit', sampleBody()), env());
  const result = await readJson(response);
  assert(result.status === 200, `expected 200, got ${result.status} ${JSON.stringify(result.body)}`);
  assert(result.body.id, 'submission id missing');
  assert(state.branch === `submission/${result.body.id}`, `unexpected branch ${state.branch}`);
  const prefix = `submissions/${result.body.id}`;
  assert(state.files[`${prefix}/submission.md`], 'submission.md was not committed');
  assert(state.files[`${prefix}/metadata.json`], 'metadata.json was not committed');
  assert(state.files[`${prefix}/files/Scan_Copy.pdf`], 'raw file was not committed');
  assert(state.files[`${prefix}/files/Scan_Copy.pdf.b64`], 'base64 copy was not committed');
  const markdown = Buffer.from(state.files[`${prefix}/submission.md`].content, 'base64').toString('utf8');
  assert(markdown.includes('Wedding photo date'), 'submission.md should include the topic');
  assert(state.pull && state.pull.title.startsWith('Submission:'), 'pull request title missing');
  assert(state.pull.head === state.branch, 'pull request head should match branch');
});

await test('inventory returns sanitized items with statuses', async () => {
  const state = {
    calls: [],
    files: {},
    inventoryPulls: [
      {
        number: 3,
        title: 'Submission: Open note (Alex)',
        created_at: '2026-12-20T00:00:00Z',
        merged_at: null,
        labels: [],
        head: { ref: 'submission/2026-12-20-aaa11111' },
      },
      {
        number: 4,
        title: 'Submission: Research note (Alex)',
        created_at: '2026-12-21T00:00:00Z',
        merged_at: null,
        labels: [{ name: 'researching' }],
        head: { ref: 'submission/2026-12-21-bbb22222' },
      },
      {
        number: 5,
        title: 'Submission: Merged note (Alex)',
        created_at: '2026-12-22T00:00:00Z',
        merged_at: '2026-12-23T00:00:00Z',
        labels: [],
        head: { ref: 'submission/2026-12-22-ccc33333' },
      },
      {
        number: 6,
        title: 'Unrelated',
        created_at: '2026-12-22T00:00:00Z',
        merged_at: null,
        labels: [],
        head: { ref: 'feature/other' },
      },
    ],
    metadata: {
      'submissions/2026-12-20-aaa11111/metadata.json': {
        id: '2026-12-20-aaa11111',
        submittedAt: '2026-12-20T00:00:00Z',
        submitter: 'Alex',
        branch: 'General / Multiple Lines',
        topic: 'Open note',
        excerpt: 'Still waiting',
        attachments: [{ name: 'a.pdf', size: 12, type: 'application/pdf' }],
        notes: 'SECRET NOTES SHOULD NOT LEAK',
      },
      'submissions/2026-12-21-bbb22222/metadata.json': {
        id: '2026-12-21-bbb22222',
        submittedAt: '2026-12-21T00:00:00Z',
        submitter: 'Blair',
        branch: 'General / Multiple Lines',
        topic: 'Research note',
        excerpt: 'Looking this up',
        attachments: [],
      },
      'submissions/2026-12-22-ccc33333/metadata.json': {
        id: '2026-12-22-ccc33333',
        submittedAt: '2026-12-22T00:00:00Z',
        submitter: 'Casey',
        branch: 'General / Multiple Lines',
        topic: 'Merged note',
        excerpt: 'Already added',
        attachments: [],
      },
    },
  };
  installGithubMock(state);
  const response = await handleRequest(
    request('/inventory', { headers: { 'X-Archive-Token': TOKEN } }),
    env(),
  );
  const result = await readJson(response);
  assert(result.status === 200, `expected 200, got ${result.status}`);
  assert(Array.isArray(result.body) && result.body.length === 3, 'expected 3 inventory items');
  const byId = Object.fromEntries(result.body.map((item) => [item.id, item]));
  assert(byId['2026-12-20-aaa11111'].status === 'Submitted', 'open PR should be Submitted');
  assert(byId['2026-12-21-bbb22222'].status === 'Researching', 'labeled PR should be Researching');
  assert(byId['2026-12-22-ccc33333'].status === 'Added to Tree', 'merged PR should be Added to Tree');
  assert(!JSON.stringify(result.body).includes('SECRET NOTES'), 'inventory must not expose raw notes');
  assert(!('notes' in byId['2026-12-20-aaa11111']), 'inventory items must omit notes');
});

await test('disallowed origin is rejected', async () => {
  const response = await handleRequest(
    new Request('https://worker.example/inventory', {
      headers: { Origin: 'https://evil.example', 'X-Archive-Token': TOKEN },
    }),
    env(),
  );
  assert(response.status === 403, `expected 403, got ${response.status}`);
});

console.log(`\n${passed} assertions passed`);
void webcrypto;
