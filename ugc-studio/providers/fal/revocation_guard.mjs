import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

// Mirrors .archon/scripts/ugc/creator_revocation.py (record id + effective_at semantics).
export function revocationRecordId(creatorId) {
  const digest = crypto.createHash('sha256').update(creatorId, 'utf8').digest('hex').slice(0, 24);
  return `creator-revocation-${digest}`;
}

export function jobCreatorId(job) {
  for (const key of ['creator_id', 'source_creator_id']) {
    if (job?.[key]) return String(job[key]);
  }
  for (const container of ['provenance', 'rights_decision', 'metadata']) {
    const nested = job?.[container];
    if (nested && typeof nested === 'object' && nested.creator_id) return String(nested.creator_id);
  }
  return null;
}

/**
 * Throws unless the creator behind `job` is currently un-revoked. Fails closed: a job with no
 * creator identity, an already-flagged job, or an unreadable/malformed registry entry is blocked.
 * Must be called immediately before provider submission so saved/exported jobs and scheduled
 * revocations are evaluated against the registry as of submission time.
 */
export async function assertCreatorActiveForLive(job, { storeDir, now = new Date() } = {}) {
  if (job.rights_status === 'revoked' || job.revocation) {
    throw new Error('Live render blocked: job is flagged as revoked.');
  }
  const creatorId = jobCreatorId(job);
  if (!creatorId) {
    throw new Error('Live render blocked: job has no creator_id, so current creator rights cannot be verified.');
  }
  if (!storeDir) {
    throw new Error('Live render blocked: --store-dir or UGC_STORE_DIR is required to check creator revocation.');
  }
  const file = path.join(path.resolve(storeDir), 'revocations', `${revocationRecordId(creatorId)}.json`);
  let text;
  try {
    text = await fs.readFile(file, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return;
    throw new Error(`Live render blocked: cannot read revocation registry (${error.message}).`);
  }
  let record;
  try {
    record = JSON.parse(text).document;
  } catch {
    throw new Error('Live render blocked: revocation registry entry is malformed.');
  }
  if (!record || record.creator_id !== creatorId) return;
  if (record.status !== 'revoked') return;
  const effective = new Date(record.effective_at);
  if (Number.isNaN(effective.getTime())) {
    throw new Error('Live render blocked: revocation effective_at is unparseable.');
  }
  if (effective <= now) {
    throw new Error(`Live render blocked: creator rights revoked for ${creatorId} (effective ${record.effective_at}).`);
  }
}
