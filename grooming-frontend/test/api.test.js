import test from 'node:test';
import assert from 'node:assert/strict';
import {
  apiFetch,
  apiFetchAllPages,
  clearSession,
  normalizeApiError,
  saveSession,
  SESSION_ROLE_KEY,
  SESSION_TOKEN_KEY,
} from '../src/api.ts';

function memoryStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
    key: (index) => [...values.keys()][index] ?? null,
    get length() { return values.size; },
  };
}

test('normalizes string and structured validation errors', () => {
  assert.equal(normalizeApiError({ detail: 'Not authorized' }), 'Not authorized');
  assert.equal(
    normalizeApiError({ detail: [{ loc: ['body', 'email'], msg: 'Invalid email' }] }),
    'body.email: Invalid email',
  );
});

test('persists the bearer fallback and authenticates when cross-site cookies are blocked', async (t) => {
  const originalFetch = globalThis.fetch;
  const originalLocalStorage = globalThis.localStorage;
  const originalSessionStorage = globalThis.sessionStorage;
  const local = memoryStorage();
  globalThis.localStorage = local;
  globalThis.sessionStorage = memoryStorage();
  t.after(() => {
    clearSession();
    globalThis.fetch = originalFetch;
    if (originalLocalStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = originalLocalStorage;
    if (originalSessionStorage === undefined) delete globalThis.sessionStorage;
    else globalThis.sessionStorage = originalSessionStorage;
  });

  const accessToken = 'header.payload.signature';
  saveSession(accessToken, 'ADMIN');
  assert.equal(local.getItem(SESSION_TOKEN_KEY), accessToken);
  assert.equal(local.getItem(SESSION_ROLE_KEY), 'ADMIN');

  let request;
  globalThis.fetch = async (_input, init) => {
    request = init;
    return new Response(JSON.stringify({ email: 'admin@example.com', role: 'ADMIN' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  await apiFetch('/api/v2/auth/me');
  assert.equal(new Headers(request.headers).get('Authorization'), `Bearer ${accessToken}`);
  assert.equal(request.credentials, 'include');
});

test('collects every page, preserves query parameters, and deduplicates IDs', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const calls = [];
  const pages = new Map([
    [0, [{ _id: 'a' }, { _id: 'b' }]],
    [2, [{ _id: 'b' }, { _id: 'c' }]],
    [4, [{ _id: 'd' }]],
  ]);
  globalThis.fetch = async (input) => {
    const url = new URL(input);
    calls.push(url);
    const page = pages.get(Number(url.searchParams.get('offset'))) || [];
    return new Response(JSON.stringify(page), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const records = await apiFetchAllPages('/api/v2/attendance/today?date=2026-08-14', {
    auth: false,
    pageSize: 2,
    maxItems: 10,
  });

  assert.deepEqual(records.map((record) => record._id), ['a', 'b', 'c', 'd']);
  assert.deepEqual(calls.map((url) => url.searchParams.get('offset')), ['0', '2', '4']);
  assert.ok(calls.every((url) => url.searchParams.get('limit') === '2'));
  assert.ok(calls.every((url) => url.searchParams.get('date') === '2026-08-14'));
});

test('fetches a small first page early, then the rest in full-size pages', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const rows = Array.from({ length: 7 }, (_, index) => ({ _id: `r${index}` }));
  const calls = [];
  globalThis.fetch = async (input) => {
    const url = new URL(input);
    const limit = Number(url.searchParams.get('limit'));
    const offset = Number(url.searchParams.get('offset'));
    calls.push([limit, offset]);
    return new Response(JSON.stringify(rows.slice(offset, offset + limit)), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const early = [];
  const records = await apiFetchAllPages('/api/v2/instructors', {
    auth: false,
    firstPageSize: 2,
    pageSize: 3,
    onFirstPage: (items) => early.push(items.map((item) => item._id)),
  });

  assert.deepEqual(calls, [[2, 0], [3, 2], [3, 5]]);
  assert.deepEqual(early, [['r0', 'r1']]);
  assert.deepEqual(records.map((record) => record._id), rows.map((row) => row._id));
});

test('does not report a first page when it already holds every row', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async () => new Response(JSON.stringify([{ _id: 'only' }]), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });

  let reported = false;
  const records = await apiFetchAllPages('/api/v2/instructors', {
    auth: false,
    firstPageSize: 50,
    pageSize: 1_000,
    onFirstPage: () => { reported = true; },
  });

  assert.equal(reported, false);
  assert.deepEqual(records.map((record) => record._id), ['only']);
});

test('fails explicitly when pagination exceeds its safety ceiling', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async (input) => {
    const offset = Number(new URL(input).searchParams.get('offset'));
    const page = offset === 0 ? [{ _id: 'a' }, { _id: 'b' }] : [{ _id: 'c' }];
    return new Response(JSON.stringify(page), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  await assert.rejects(
    apiFetchAllPages('/api/v2/instructors', { auth: false, pageSize: 2, maxItems: 2 }),
    /safety limit of 2 records/i,
  );
});

test('forwards caller cancellation across paginated requests', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async (_input, { signal }) => new Promise((_resolve, reject) => {
    const cancel = () => reject(signal.reason || new Error('cancelled'));
    if (signal.aborted) cancel();
    else signal.addEventListener('abort', cancel, { once: true });
  });

  const controller = new AbortController();
  const request = apiFetchAllPages('/api/v2/instructors', {
    auth: false,
    pageSize: 100,
    signal: controller.signal,
  });
  controller.abort(new Error('cancelled by test'));

  await assert.rejects(request, /timed out or was cancelled/i);
});

test('deduplicates concurrent cached pagination requests', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let calls = 0;
  let releaseFetch;
  const fetchGate = new Promise((resolve) => { releaseFetch = resolve; });
  globalThis.fetch = async () => {
    calls += 1;
    await fetchGate;
    return new Response(JSON.stringify([{ _id: 'shared' }]), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const path = '/api/v2/instructors?include_feedback=false&request=dedupe-test';
  const options = { auth: false, pageSize: 2, cacheMs: 15_000 };
  const first = apiFetchAllPages(path, options);
  const second = apiFetchAllPages(path, options);

  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls, 1);
  releaseFetch();
  const [firstRecords, secondRecords] = await Promise.all([first, second]);
  assert.deepEqual(firstRecords, [{ _id: 'shared' }]);
  assert.deepEqual(secondRecords, firstRecords);
  assert.equal(calls, 1);
});
