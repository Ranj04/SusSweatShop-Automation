import { after, test, TestContext } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { rmSync } from 'node:fs';
import { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';

const databasePath = join(tmpdir(), `sussweatshop-whop-${process.pid}.db`);
process.env.DATABASE_PATH = databasePath;

const modulesPromise = Promise.all([
  import('../src/webhooks/whop'),
  import('../src/database'),
]);

function standardHeaders(rawBody: Buffer, secret: string, timestamp: number) {
  const webhookId = 'msg_test';
  const signature = crypto
    .createHmac('sha256', secret)
    .update(Buffer.concat([Buffer.from(`${webhookId}.${timestamp}.`), rawBody]))
    .digest('base64');

  return {
    'webhook-id': webhookId,
    'webhook-timestamp': String(timestamp),
    'webhook-signature': `v1,${signature}`,
  };
}

after(async () => {
  const [, { closeDatabase }] = await modulesPromise;
  closeDatabase();
  for (const suffix of ['', '-shm', '-wal']) {
    rmSync(`${databasePath}${suffix}`, { force: true });
  }
});

test('verifyWhopSignature accepts a valid Standard Webhooks signature', async () => {
  const [{ verifyWhopSignature }] = await modulesPromise;
  const rawBody = Buffer.from('{"hello":"world"}');
  const now = 1_800_000_000;

  assert.equal(verifyWhopSignature(rawBody, standardHeaders(rawBody, 'ws_literal', now), 'ws_literal', now), true);
});

test('verifyWhopSignature rejects wrong and stale standard signatures', async () => {
  const [{ verifyWhopSignature }] = await modulesPromise;
  const rawBody = Buffer.from('{}');
  const now = 1_800_000_000;
  const wrong = standardHeaders(rawBody, 'wrong-secret', now);
  const stale = standardHeaders(rawBody, 'secret', now - 301);

  assert.equal(verifyWhopSignature(rawBody, wrong, 'secret', now), false);
  assert.equal(verifyWhopSignature(rawBody, stale, 'secret', now), false);
});

test('verifyWhopSignature accepts any matching v1 entry', async () => {
  const [{ verifyWhopSignature }] = await modulesPromise;
  const rawBody = Buffer.from('{"event":true}');
  const now = 1_800_000_000;
  const headers = standardHeaders(rawBody, 'secret', now);
  headers['webhook-signature'] = `v1,AAAA ${headers['webhook-signature']} v2,ignored`;

  assert.equal(verifyWhopSignature(rawBody, headers, 'secret', now), true);
});

test('verifyWhopSignature supports legacy hex signatures and sha256 prefix', async () => {
  const [{ verifyWhopSignature }] = await modulesPromise;
  const rawBody = Buffer.from('{"legacy":true}');
  const digest = crypto.createHmac('sha256', 'secret').update(rawBody).digest('hex');

  assert.equal(verifyWhopSignature(rawBody, { 'whop-signature': digest }, 'secret'), true);
  assert.equal(verifyWhopSignature(rawBody, { 'x-whop-signature': `sha256=${digest}` }, 'secret'), true);
});

test('verifyWhopSignature safely rejects wrong-length and missing signatures', async () => {
  const [{ verifyWhopSignature }] = await modulesPromise;
  const rawBody = Buffer.from('{}');

  assert.equal(verifyWhopSignature(rawBody, { 'whop-signature': 'aa' }, 'secret'), false);
  assert.equal(verifyWhopSignature(rawBody, {}, 'secret'), false);
});

test('Whop router fails closed and validates signed payloads', async (t: TestContext) => {
  const [{ createWhopRouter }, { initializeDatabase }] = await modulesPromise;
  initializeDatabase();

  let currentSecret = '';
  const app = express();
  app.use('/webhooks', createWhopRouter(() => currentSecret));
  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('listening', resolve);
      server.once('error', reject);
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EPERM') {
      t.skip('This sandbox does not permit loopback listeners');
      return;
    }
    throw error;
  }
  const { port } = server.address() as AddressInfo;
  const url = `http://127.0.0.1:${port}/webhooks/whop`;

  try {
    const unconfigured = await fetch(url, { method: 'POST', body: '{}' });
    assert.equal(unconfigured.status, 503);
    assert.deepEqual(await unconfigured.json(), { error: 'Webhook not configured' });

    const secret = 'integration-secret';
    currentSecret = secret;

    const badSignature = await fetch(url, {
      method: 'POST',
      headers: standardHeaders(Buffer.from('{}'), 'wrong-secret', Math.floor(Date.now() / 1000)),
      body: '{}',
    });
    assert.equal(badSignature.status, 401);

    const invalidBody = Buffer.from('{"action":"","data":{"user":{"id":"customer"}}}');
    const invalidPayload = await fetch(url, {
      method: 'POST',
      headers: standardHeaders(invalidBody, secret, Math.floor(Date.now() / 1000)),
      body: invalidBody,
    });
    assert.equal(invalidPayload.status, 400);
    assert.deepEqual(await invalidPayload.json(), { error: 'Invalid payload' });

    const validBody = Buffer.from('{"action":"membership.went_valid","data":{"user":{"id":"customer"}}}');
    const validPayload = await fetch(url, {
      method: 'POST',
      headers: standardHeaders(validBody, secret, Math.floor(Date.now() / 1000)),
      body: validBody,
    });
    assert.equal(validPayload.status, 200);
    assert.deepEqual(await validPayload.json(), { success: true });
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});
