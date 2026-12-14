import {randomUUID} from 'node:crypto';
import {mkdir, readFile, writeFile, link, unlink} from 'node:fs/promises';
import {isAbsolute, join} from 'node:path';
import {createEvidenceSession} from './index.mjs';

const digestPattern = /^[a-f0-9]{64}$/;
const identifier = value => typeof value === 'string' && value.trim() && value.length <= 240;

const digest = value => digestText(JSON.stringify(value));

async function digestText(text) {
  const bytes = new TextEncoder().encode(text);
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

function binding(scope) {
  const {run_id, assignment_id, phase, provider, attempt, manifest_sha256, session_id} = scope;
  if (!identifier(run_id) || !identifier(session_id) ||
      !['independent', 'rebuttal', 'synthesis'].includes(phase) ||
      !['openai', 'anthropic', 'gemini'].includes(provider) ||
      assignment_id !== run_id + ':' + phase + ':' + provider ||
      !Number.isSafeInteger(attempt) || attempt < 1 || typeof manifest_sha256 !== 'string' || !digestPattern.test(manifest_sha256)) {
    throw Error('INVALID_EVIDENCE_BINDING');
  }
  return {run_id, assignment_id, phase, provider, attempt, manifest_sha256, session_id};
}

// Only the private host supplies scope, source readers and the authoritative store.
// The model receives perform(), never the reader, store or binding.
export function openSupplementalEvidence({scope, search, readVerified, canContinue, saveOnce}) {
  const bound = binding(scope);
  if (![search, readVerified, canContinue, saveOnce].every(fn => typeof fn === 'function')) {
    throw Error('MISSING_EVIDENCE_DEPENDENCY');
  }
  const session = createEvidenceSession({
    canContinue: () => canContinue({...bound}),
    search: async query => {
      const result = await search(query, {...bound});
      if (result?.ok !== true || !Array.isArray(result.notion) || !Array.isArray(result.drive)) {
        throw Error('SEARCH_UNVERIFIED');
      }
      return [...result.notion, ...result.drive].map(row => row?.url);
    },
    read: async locator => {
      const proof = await readVerified(locator, {...bound});
      const {revision, authority, excerpt, sha256} = proof ?? {};
      if (proof?.verified !== true || proof.url !== locator || !identifier(authority) ||
          !identifier(revision) || typeof excerpt !== 'string' || !excerpt.trim() ||
          excerpt.length > 12000 || sha256 !== await digestText(excerpt)) {
        throw Error('SOURCE_NOT_VERIFIED');
      }
      const id = await digest([bound, locator, revision, authority, sha256]);
      return {id, locator, revision, authority, excerpt, sha256};
    }
  });
  let pending;
  return Object.freeze({
    perform: session.perform,
    async seal() {
      if (!pending) {
        const snapshot = session.close();
        pending = Promise.resolve().then(async () => {
          const key = await digest(bound);
          const archive = {binding: bound, ...snapshot};
          const checksum = await digest(archive);
          const stored = await saveOnce(key, structuredClone(archive), checksum);
          if (stored !== checksum) throw Error('EVIDENCE_STORE_CONFLICT');
          return {key, checksum};
        }).catch(error => {
          pending = undefined;
          throw error;
        });
      }
      return {...await pending};
    }
  });
}

// Load from trusted storage at each downstream boundary. Never accept a model's archive.
export async function verifySupplementalCitations({scope, citations, load, reverify}) {
  const bound = binding(scope);
  if (!Array.isArray(citations)) throw Error('INVALID_CITATIONS');
  const requests = structuredClone(citations);
  const stored = structuredClone(await load(await digest(bound)));
  const archive = stored?.archive;
  if (!archive || stored.checksum !== await digest(archive) ||
      JSON.stringify(archive.binding) !== JSON.stringify(bound) || !Array.isArray(archive.receipts)) {
    throw Error('EVIDENCE_ARCHIVE_INVALID');
  }
  const receipts = new Map(archive.receipts.map(row => [row.id, row]));
  const checked = new Set();
  for (const {id, quote} of requests) {
    const row = receipts.get(id);
    if (!row || typeof quote !== 'string' || !quote.trim() || !row.excerpt.includes(quote)) {
      throw Error('CITATION_NOT_PROVEN');
    }
    if (checked.has(id)) continue;
    if (row.sha256 !== await digestText(row.excerpt) ||
        id !== await digest([bound, row.locator, row.revision, row.authority, row.sha256]) ||
        await reverify(structuredClone(row), {...bound}) !== true) {
      throw Error('EVIDENCE_RECHECK_FAILED');
    }
    checked.add(id);
  }
  return requests;
}

export function privateEvidenceStore(directory) {
  if (!isAbsolute(directory)) throw Error('INVALID_GRANT_DIRECTORY');
  const root = join(directory, 'supplemental-evidence');
  function location(key) {
    if (typeof key !== 'string' || !digestPattern.test(key)) throw Error('INVALID_ARCHIVE_KEY');
    return join(root, key + '.json');
  }
  async function load(key) {
    const record = JSON.parse(await readFile(location(key), 'utf8'));
    if (record.checksum !== await digest(record.archive)) throw Error('EVIDENCE_ARCHIVE_INVALID');
    return record;
  }
  async function saveOnce(key, archive, checksum) {
    const target = location(key);
    const temporary = join(root, randomUUID() + '.tmp');
    const body = JSON.stringify({archive, checksum});
    await mkdir(root, {recursive:true, mode:0o700});
    try {
      await writeFile(temporary, body, {flag:'wx', mode:0o600, flush:true});
      try {
        await link(temporary, target);
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
      return (await load(key)).checksum;
    } finally {
      await unlink(temporary).catch(error => {
        if (error.code !== 'ENOENT') throw error;
      });
    }
  }
  return {load, saveOnce};
}
