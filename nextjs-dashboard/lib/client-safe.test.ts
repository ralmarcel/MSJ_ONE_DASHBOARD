import test from 'node:test';
import assert from 'node:assert/strict';

import { safeFetchJson } from './client-safe.ts';

test('safeFetchJson does not return the empty fallback for failed HTTP responses', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(
    JSON.stringify({ message: 'Data gagal dimuat.' }),
    { status: 500, headers: { 'content-type': 'application/json' } },
  );

  try {
    const result = await safeFetchJson('/api/data', {}, { rows: [] });
    assert.equal(result.data, null);
    assert.equal(result.error, 'Data gagal dimuat.');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('safeFetchJson does not return the empty fallback after a network failure', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error('Connection refused');
  };

  try {
    const result = await safeFetchJson('/api/data', {}, { rows: [] });
    assert.equal(result.data, null);
    assert.equal(result.error, 'Connection refused');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('safeFetchJson rejects successful non-JSON responses instead of treating them as empty data', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response('<html>login</html>', {
    status: 200,
    headers: { 'content-type': 'text/html' },
  });

  try {
    const result = await safeFetchJson('/api/data', {}, { rows: [] });
    assert.equal(result.data, null);
    assert.equal(result.error, 'Respons server tidak valid.');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
