import test from 'node:test';
import assert from 'node:assert/strict';
import {runBatch} from '../../scripts/l2-batch.mjs';

test('serial analyses, no overlap and no action for an empty queue',async()=>{
  const calls=[], queue=['a','b'];
  const request=async(action,ticket,batch)=>{
    assert.equal(batch,true);
    if(action==='next')return queue.shift();
    calls.push(action+ticket);
  };
  assert.equal(await runBatch(request),2);
  assert.equal(await runBatch(request),0);
  assert.deepEqual(calls,['preflighta','starta','statusa','stopa','preflightb','startb','statusb','stopb']);
});
test('stop on lost start or failed validation, no subsequent claim',async()=>{
  for(const fail of ['preflight','start','status','stop']){
    const calls=[];
    await assert.rejects(runBatch(async action=>{
      calls.push(action);
      if(action===fail)throw Error('held');
      if(action==='next')return 'a';
    }),/held/);
    assert.equal(calls.at(-1),fail==='preflight'?'preflight':'stop');
    assert.equal(calls.filter(x=>x==='next').length,1);
  }
});
test('duplicates and unbounded consumption are blocked',async()=>{
  await assert.rejects(runBatch(async()=>1),/DUPLICATE/);
  let n=0;
  assert.equal(await runBatch(async action=>action==='next'?++n:null),10);
  assert.equal(n,10);
});

import {transient} from '../../scripts/l2-request.mjs';
test('temporary control failure recovers but a conflict stops immediately',async()=>{
  const steps=[0,503,204,409],waits=[];
  const send=async()=>{const status=steps.shift();if(!status)throw Error('lost');return {status}};
  for(const expected of [204,409])assert.equal((await transient(send,n=>waits.push(n))).status,expected);
  assert.deepEqual(waits,[1000,2000]);
});
test('lost start and failed cleanup retain both failures',async()=>{
  await assert.rejects(runBatch(async action=>{
    if(action==='next')return 'a';
    if(action!=='preflight')throw Error(action);
  }),error=>error.errors.map(e=>e.message).join(',')==='start,stop');
});

test('actual dispatch CLI refreshes identity and never retries start',async t=>{
  const oldArgv=process.argv;
  const env={GITHUB_EVENT_NAME:'workflow_dispatch',L2_TICKET:'',ACTIONS_ID_TOKEN_REQUEST_URL:'https://issuer.invalid/',ACTIONS_ID_TOKEN_REQUEST_TOKEN:'fixture'};
  const previous=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
  t.after(()=>{
    process.argv=oldArgv;
    for(const [k,v] of Object.entries(previous))if(v===undefined)delete process.env[k];else process.env[k]=v;
  });
  Object.assign(process.env,env);
  process.argv=['node','fixture','batch'];
  const actions=[];
  let issued=0;
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    if(url instanceof URL){
      assert.equal(url.searchParams.get('audience'),'scenario-operations-v1');
      return Response.json({value:String(++issued)});
    }
    assert.equal(options.headers.Authorization,'Bearer '+issued);
    const action=url.split('/').pop();
    actions.push(action);
    const body=JSON.parse(options.body);
    assert.equal(body.batch,['next','start'].includes(action)?true:undefined);
    if(action==='next')return Response.json({ticket:'ab123456-1234-4567-8234-123456789abc'});
    if(action==='start')throw Error('lost');
    return new Response(null,{status:204});
  });
  await assert.rejects(import('../../scripts/l2-lifecycle.mjs?fixture'),/lost/);
  assert.deepEqual(actions,['next','preflight','start','stop']);
  assert.equal(issued,4);
});
