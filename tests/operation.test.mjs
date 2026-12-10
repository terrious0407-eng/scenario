import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('public requests send a receipt and publish only the permitted status', async t => {
  const dir = mkdtempSync(join(tmpdir(),'scenario-operations-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const summary = join(dir,'summary');
  const env = {OPERATION:'validate',GITHUB_RUN_ID:'17',TICKET:'',CONTROL_URL:'https://control.example',
    ACTIONS_ID_TOKEN_REQUEST_URL:'https://issuer.example/id',ACTIONS_ID_TOKEN_REQUEST_TOKEN:'fixture',
    GITHUB_STEP_SUMMARY:summary};
  for (const [key,value] of Object.entries(env)) {
    const old = process.env[key]; process.env[key] = value;
    t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old; });
  }
  let state = 'queued';
  const calls = [];
  const notices = [];
  t.mock.method(console, 'log', message => notices.push(message));
  t.mock.method(globalThis,'fetch',async (url, options) => {
    assert.equal(options.redirect,'error');
    if (url.hostname === 'issuer.example') {
      assert.equal(url.searchParams.get('audience'),'scenario-operations-v1');
      return Response.json({value:'signed-fixture'});
    }
    assert.equal(url.href,'https://control.example/operation');
    assert.equal(options.headers.Authorization,'Bearer signed-fixture');
    const request = JSON.parse(options.body); calls.push(request);
    return Response.json({ticket:request.ticket,state, privateExtra:'private fixture'});
  });
  await import('../scripts/operation.mjs?start');
  assert.deepEqual(calls[0],{operation:'validate',ticket:'run-17'});
  process.env.OPERATION='status'; process.env.TICKET='run-17'; state='ready';
  await import('../scripts/operation.mjs?status');
  assert.deepEqual(calls[1],{operation:'status',ticket:'run-17'});
  const text = readFileSync(summary,'utf8');
  assert.match(text,/queued/); assert.match(text,/ready/); assert.doesNotMatch(text,/private fixture|signed-fixture/);
  state='untrusted payload';
  await assert.rejects(import('../scripts/operation.mjs?unknown'),/Invalid receipt/);
  assert.equal(readFileSync(summary,'utf8'),text);
  assert.deepEqual(notices,['::notice title=Private execution::queued','::notice title=Private execution::ready']);
});
