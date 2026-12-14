import {mkdtemp, rm, readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {privateEvidenceStore, openSupplementalEvidence, verifySupplementalCitations} from '../src/supplemental.mjs';

const url = 'https://www.notion.so/' + 'a'.repeat(32);
const excerpt = '검증된 원문';
const sha256 = createHash('sha256').update(excerpt).digest('hex');

function fixture(provider = 'openai', phase = 'independent') {
  const scope = {provider, phase, run_id:'run', assignment_id:'run:' + phase + ':' + provider,
    session_id:'session', attempt:1, manifest_sha256:'b'.repeat(64)};
  const storage = new Map();
  const options = {
    scope,
    search: async () => ({ok:true, notion:[{url}], drive:[]}),
    readVerified: async () => ({url, verified:true, authority:'RULE', revision:'v1', excerpt, sha256}),
    canContinue: () => true,
    async saveOnce(key, archive, checksum) {
      if (!storage.has(key)) storage.set(key, {archive, checksum});
      return storage.get(key).checksum;
    }
  };
  const check = {scope, load:key => storage.get(key), reverify:async () => true};
  return {options, check, storage};
}

const search = {kind:'search', query:'원천 검색'};
const read = {kind:'read', locator:url};

test('only a verified read may become a quotation, bound to its assignment and attempt', async () => {
  for (const provider of ['openai','anthropic','gemini']) {
    for (const phase of ['independent','rebuttal','synthesis']) {
      const {options, check, storage} = fixture(provider, phase);
      const session = openSupplementalEvidence(options);
      await assert.rejects(session.perform(read), /LOCATOR_NOT_AUTHORIZED/);
      assert.equal((await session.perform(search)).verifiedEvidence, false);
      const {id} = await session.perform(read);
      const [a,b] = await Promise.all([session.seal(),session.seal()]);
      assert.deepEqual(a,b);
      await assert.rejects(session.perform(read), /SESSION_NOT_AVAILABLE/);
      const citations = [{id, quote:'원문'}];
      const verify = overrides => verifySupplementalCitations({...check, citations, ...overrides});
      assert.deepEqual(await verify({}), citations);
      await assert.rejects(verify({citations:[{id, quote:'변조'}]}), /CITATION_NOT_PROVEN/);
      await assert.rejects(verify({reverify:() => false}), /RECHECK_FAILED/);
      for (const change of [{attempt:2},{session_id:'other'},{manifest_sha256:'c'.repeat(64)}]) {
        await assert.rejects(verify({scope:{...check.scope,...change},load:()=>storage.get(a.key)}), /ARCHIVE_INVALID/);
      }
      storage.get(a.key).archive.receipts[0].excerpt = '변조';
      await assert.rejects(verify({}), /ARCHIVE_INVALID/);
    }
  }
});

test('pauses and source errors cannot produce evidence', async () => {
  const {options} = fixture();
  const paused = openSupplementalEvidence({...options,canContinue:()=>false});
  assert.equal((await paused.perform(search)).status,'paused');
  const session = openSupplementalEvidence({...options,readVerified:async () =>
    ({...await options.readVerified(),excerpt:'다른 내용'})});
  await session.perform(search);
  await assert.rejects(session.perform(read), /SOURCE_NOT_VERIFIED/);
});

test('failed persistence can retry the closed snapshot without overwriting another result', async () => {
  const {options} = fixture();
  let calls = 0;
  const session = openSupplementalEvidence({...options,saveOnce:async (...args) => {
    if (++calls === 1) throw Error('offline');
    return options.saveOnce(...args);
  }});
  await session.perform(search);
  await assert.rejects(session.seal(), /offline/);
  await session.seal();
  await assert.rejects(openSupplementalEvidence(options).seal(), /STORE_CONFLICT/);
});

test('concurrent writers preserve one complete private archive', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'supplemental-'));
  t.after(() => rm(directory, {recursive:true, force:true}));
  const {options, check} = fixture();
  const {load, saveOnce} = privateEvidenceStore(directory);
  const first = openSupplementalEvidence({...options, saveOnce});
  const second = openSupplementalEvidence({...options, saveOnce});
  for (const session of [first, second]) {
    await session.perform(search);
    await session.perform(read);
  }
  const [a,b] = await Promise.all([first.seal(), second.seal()]);
  assert.deepEqual(a,b);
  const {id} = (await load(a.key)).archive.receipts[0];
  const citations = [{id, quote:excerpt}];
  assert.deepEqual(await verifySupplementalCitations({...check, citations, load}), citations);
  await assert.rejects(openSupplementalEvidence({...options, saveOnce}).seal(), /STORE_CONFLICT/);
  assert.deepEqual(await readdir(join(directory,'supplemental-evidence')), [a.key + '.json']);
  await assert.rejects(load('../outside'), /INVALID_ARCHIVE_KEY/);
});
