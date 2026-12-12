import test from 'node:test';
import assert from 'node:assert/strict';
import { checkRun, receipt } from './outbound.mjs';

const ticket = '19ec308f-5cc2-4152-bd55-bb5bbdd81fec';
const sha = 'c'.repeat(40);
const owner = 'terrious0407-eng';
const run = {id:123, repository:{full_name:owner+'/scenario'}, head_sha:sha, head_branch:'main',
  path:'.github/workflows/l2-outbound.yml', event:'workflow_dispatch', actor:{login:owner},
  triggering_actor:{login:owner}, run_attempt:1, status:'in_progress', display_title:'L2 probe · '+ticket};
test('scheduled phases require the private executor to have claimed the exact run',()=>{
  const scheduled={...run,event:'schedule',display_title:'L2 scheduled analysis'};
  assert.throws(()=>checkRun(scheduled,'123',ticket,'analysis',sha));
  checkRun(scheduled,'123',ticket,'analysis',sha,true);
  for(const change of [{id:124},{run_attempt:2},{head_sha:'a'.repeat(40)},{actor:{login:'other'}}]){
    assert.throws(()=>checkRun({...scheduled,...change},'123',ticket,'analysis',sha,true));
  }
});
test('only the live owner request for this ticket, workflow, SHA and mode is admitted', () => {
  const verify = (change, mode='probe') => checkRun({...run, ...change}, '123', ticket, mode, sha);
  verify({});
  for (const change of [{run_attempt:2},{status:'completed'},{actor:{login:'other'}},
    {triggering_actor:{login:'other'}},{head_branch:'side'},{head_sha:'a'.repeat(40)},
    {repository:{full_name:'elsewhere/scenario'}},{path:'.github/workflows/other.yml'},
    {id:124},{display_title:'other'},{event:'pull_request'}]) assert.throws(() => verify(change));
  assert.throws(() => verify({}, 'analysis'));
});
test('only the latest matching owner status for this run can complete it', () => {
  const ok = {context:'scenario/l2/123', creator:{login:owner},state:'success',description:'Private execution verified'};
  assert.equal(receipt([{...ok, creator:{login:'other'}},{...ok,context:'scenario/l2/12'}], '123'), 'absent');
  assert.equal(receipt([{...ok,state:'failure',description:'Private execution incomplete'},ok], '123'), 'failure');
  assert.throws(() => receipt([{...ok,description:'wrong'}], '123'));
  assert.equal(receipt([ok], '123'), 'success');
});

test('batch title alone cannot attest a claimed private lease',()=>{
  const batch={...run,display_title:'L2 approved batch'};
  assert.throws(()=>checkRun(batch,'123',ticket,'analysis',sha));
  checkRun(batch,'123',ticket,'analysis',sha,true);
  assert.throws(()=>checkRun({...batch,run_attempt:2},'123',ticket,'analysis',sha,true));
});
