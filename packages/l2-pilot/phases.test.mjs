import test from 'node:test';
import assert from 'node:assert/strict';
import { executePhase, phases, providers } from './phases.mjs';

const request = {ticket:'ba969e11-b9b0-4673-9036-40be60e93c48', run:'123', sha:'a'.repeat(40)};
function fixture() {
  const scope = {...request, route:'scenario-only', request_id:'private-request',
    run_id:'private-run', manifest_sha256:'b'.repeat(64)};
  const status = {...scope, reserved:true, l3_executed_by_request:false, phase_gate:0,
    complete:false, results:[]};
  const calls = [];
  const queue = phase => {
    for (const provider of phase === 'synthesis' ? ['openai'] : providers) {
      status.results.push({phase, provider, state:'queued', attempt:0});
    }
  };
  queue('independent');
  const backend = {
    admit:async () => scope,
    read:async () => structuredClone(status),
    async execute(_scope, phase, provider) {
      const row = status.results.find(r => r.phase === phase && r.provider === provider);
      calls.push([phase,provider]);
      Object.assign(row,{attempt:1,result_attempt:1,state:'validated',validation_state:'validated',
        hash_matches:true,verified:true,source_verified:true,current_account:true,
        content_sha256:String(calls.length).repeat(64)});
      return {...row,assignment_id:scope.run_id+':'+phase+':'+provider};
    },
    async waitForValidation() {
      status.phase_gate++;
      if (status.phase_gate < 3) queue(phases[status.phase_gate]);
      else Object.assign(status,{complete:true,run_state:'ready_for_review'});
      return structuredClone(status);
    },
  };
  return {backend,scope,status,calls};
}
const run = (f,phase='independent') => executePhase({...request,phase},f.backend);
test('three independent, three rebuttal and one synthesis with private ledger readback', async () => {
  const f = fixture();
  for (const phase of phases) {
    const result = await run(f,phase);
    assert.deepEqual(result,{phase,verified:phase === 'synthesis' ? 1 : 3});
  }
  assert.equal(f.calls.length,7);
});
test('a legacy route cannot launch a provider', async () => {
  const f=fixture(); f.scope.route='legacy';
  await assert.rejects(run(f),/ROUTING_NOT_CONFIRMED/);
  assert.equal(f.calls.length,0);
});
test('a used or partially leased phase cannot run again', async () => {
  const f=fixture(); f.status.results[1].attempt=1;
  await assert.rejects(run(f),/SLOT_NOT_FRESH/);
  assert.equal(f.calls.length,0);
});
test('a partial provider response never causes an automatic retry', async () => {
  const f=fixture(); const execute=f.backend.execute;
  f.backend.execute=async (...args)=>{const r=await execute(...args); delete r.content_sha256; return r;};
  await assert.rejects(run(f),/PRIVATE_EXECUTION_UNCONFIRMED/);
  assert.equal(f.calls.length,1);
});
test('a receipt from a different source or attempt is rejected', async () => {
  const f=fixture(); const wait=f.backend.waitForValidation;
  f.backend.waitForValidation=async()=>{const s=await wait(); s.results[0].result_attempt=2; return s;};
  await assert.rejects(run(f),/STORED_RESULT_MISMATCH/);
});
test('synthesis requires verified earlier results', async () => {
  const f=fixture(); await run(f); await run(f,'rebuttal');
  f.status.results[2].hash_matches=false;
  await assert.rejects(run(f,'synthesis'),/PRIOR_RESULT_UNVERIFIED/);
  assert.equal(f.calls.length,6);
});
