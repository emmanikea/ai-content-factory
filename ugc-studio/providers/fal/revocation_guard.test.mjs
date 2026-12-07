import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { assertCreatorActiveForLive, revocationRecordId } from './revocation_guard.mjs';

async function storeWith(creatorId, doc) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ugc-guard-'));
  if (doc) {
    await fs.mkdir(path.join(dir, 'revocations'));
    await fs.writeFile(
      path.join(dir, 'revocations', `${revocationRecordId(creatorId)}.json`),
      JSON.stringify({ collection: 'revocations', store_version: 1, document: doc }),
    );
  }
  return dir;
}
const job = (extra = {}) => ({ provider: 'fal', rights_approved: true, approved_for_spend: true, creator_id: 'creator-a', ...extra });

test('record id matches the Python registry vector', () => {
  assert.equal(revocationRecordId('creator-a'), 'creator-revocation-a248864d43410ea95465395a');
});

test('allows a creator with no revocation record', async () => {
  await assertCreatorActiveForLive(job(), { storeDir: await storeWith('creator-a') });
});

test('blocks an approved, exported job once the creator is revoked afterwards', async () => {
  const storeDir = await storeWith('creator-a', {
    creator_id: 'creator-a', status: 'revoked', effective_at: '2020-01-01T00:00:00+00:00',
  });
  await assert.rejects(assertCreatorActiveForLive(job(), { storeDir }), /revoked/);
});

test('scheduled revocation blocks only once effective', async () => {
  const storeDir = await storeWith('creator-a', {
    creator_id: 'creator-a', status: 'revoked', effective_at: '2030-01-01T00:00:00+00:00',
  });
  await assertCreatorActiveForLive(job(), { storeDir, now: new Date('2029-12-31T00:00:00Z') });
  await assert.rejects(assertCreatorActiveForLive(job(), { storeDir, now: new Date('2030-01-02T00:00:00Z') }), /revoked/);
});

test('fails closed without creator identity, store dir, or on malformed record', async () => {
  const storeDir = await storeWith('creator-a');
  await assert.rejects(assertCreatorActiveForLive(job({ creator_id: undefined }), { storeDir }), /no creator_id/);
  await assert.rejects(assertCreatorActiveForLive(job(), {}), /store-dir/);
  const bad = await fs.mkdtemp(path.join(os.tmpdir(), 'ugc-guard-'));
  await fs.mkdir(path.join(bad, 'revocations'));
  await fs.writeFile(path.join(bad, 'revocations', `${revocationRecordId('creator-a')}.json`), '{nope');
  await assert.rejects(assertCreatorActiveForLive(job(), { storeDir: bad }), /malformed/);
});

test('reads creator id from provenance and blocks flagged jobs', async () => {
  const storeDir = await storeWith('creator-a', {
    creator_id: 'creator-a', status: 'revoked', effective_at: '2020-01-01T00:00:00+00:00',
  });
  await assert.rejects(assertCreatorActiveForLive(job({ creator_id: undefined, provenance: { creator_id: 'creator-a' } }), { storeDir }), /revoked/);
  await assert.rejects(assertCreatorActiveForLive(job({ rights_status: 'revoked' }), { storeDir: await storeWith('x') }), /flagged/);
});
