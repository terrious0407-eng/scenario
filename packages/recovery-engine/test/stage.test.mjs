import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {stageVerifiedRecovery,recoveryEvidenceDigest,registerClosedStage,validStageCommand} from '../src/stage.mjs';
import {prepareStageRenewal as prepare} from '../src/authority.mjs';
const identity=Object.freeze({repositoryId:101,ownerId:202});
const prepareStageRenewal=f=>prepare(f,identity);
const d=x=>createHash('sha256').update(x).digest('hex');
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const now=1797240000000,run='l2-live-fixture:prepared-v1',account=d('account'),manifest=d('manifest');
const slots=['independent:openai','independent:anthropic','independent:gemini','rebuttal:openai','rebuttal:anthropic','rebuttal:gemini','synthesis:openai'];
const baseProof={sourceCurrent:true,approvalCurrent:true,usageAllowed:true,subscriptionVerified:true,original:'verified-absent',remote:'verified-absent',relay:'verified-absent',dispatch:'verified-absent',hostStopped:true,workflowTerminal:true};
const queue={provider:'gemini',state:'queued',attempt:0,content_sha256:null,computed_sha256:null,result_attempt:null,lease_expires_at:null,remote_launch_state:null};
const verified={...queue,provider:'openai',state:'validated',attempt:1,result_attempt:1,validation_state:'validated',verified:true,source_verified:true,hash_matches:true,current_account:true,content_sha256:d('result'),computed_sha256:d('result')};
function fixture(n=2){
 const g={schema:'dosul.owner.l2.v1',request_id:uuid(1),run_id:run,manifest_sha256:manifest,account_sha256:account,execution:'local',local_token_sha256:d('a'.repeat(64)),remote_token_sha256:d('b'.repeat(64)),executor_sha256:d('c'.repeat(64)),scenario_ticket:uuid(2),scenario_sha:'a'.repeat(40),expires_at:now-1};
 const key={ticket:g.scenario_ticket,scenario_sha:g.scenario_sha,grant:g,local_token:'a'.repeat(64),remote_token:'b'.repeat(64),executor_token:'c'.repeat(64)};
 const gate=Math.floor(n/3),phase=['independent','rebuttal','synthesis'][gate],scope={request_id:g.request_id,run_id:run,manifest_sha256:manifest,scenario_ticket:g.scenario_ticket,scenario_sha:g.scenario_sha,account_sha256:account,execution:'local'};
 const rows=slots.filter(s=>['independent','rebuttal','synthesis'].indexOf(s.split(':')[0])<=gate).map((s,i)=>{const [phase,provider]=s.split(':');return i<n?{...verified,phase,provider,content_sha256:d(s),computed_sha256:d(s)}:{...queue,phase,provider}});
 const receipts=rows.filter(r=>r.state==='validated').map(r=>({assignment_id:run+':'+r.phase+':'+r.provider,attempt:1,content_sha256:r.content_sha256}));
 const proofs=rows.map(r=>({...baseProof,...scope,slot:r.phase+':'+r.provider,prior_run:'123',attempt:r.attempt,evidence_sha256:d(r.phase+':'+r.provider+':proof'),receiptVerified:r.state==='validated',receipt_sha256:r.content_sha256}));
 return {key,account,now,approval:{...scope,schema:'dosul.recovery.approval.v1',approval_id:uuid(3),prior_run:'123',runtime_sha:'b'.repeat(40),private_sha:'c'.repeat(40),expires:now+3600000,grant_expires:now+86400000,host_name:'host',host_id:42,slots:slots.slice(n).filter(s=>s.startsWith(phase+':'))},host:{verified:true,stopped:true,clean:true,account,name:'host',id:42,pins:{private:'c'.repeat(40),public:'b'.repeat(40)}},workflow:{id:123,status:'completed',conclusion:'failure',run_attempt:1,event:'workflow_dispatch',head_branch:'main',path:'.github/workflows/l2-outbound.yml',display_title:'L2 analysis · '+g.scenario_ticket,repository:{id:101},actor:{id:202},triggering_actor:{id:202},head_sha:g.scenario_sha},status:{run_id:run,request_id:g.request_id,manifest_sha256:manifest,l3_executed_by_request:false,run_state:n?'running':'approved',reserved:!!n,phase_gate:gate,results:rows},receipts,proofs};
}

async function stageFixture(t,n=2){
 const f=fixture(n),root=await mkdtemp(join(tmpdir(),'verified-stage-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const dir=join(root,f.key.ticket);await mkdir(dir,{mode:0o700});await writeFile(join(dir,'grant.json'),JSON.stringify(f.key),{mode:0o600});
 const {key,now:_,...e}=f;
 const a=e.approval,c={schema:'dosul.recovery.stage-command.v1',ticket:a.scenario_ticket,approval_id:a.approval_id,request_id:a.request_id,run_id:a.run_id,manifest_sha256:a.manifest_sha256,prior_sha:a.scenario_sha,runtime_sha:a.runtime_sha,private_sha:a.private_sha,prior_run:a.prior_run,host_name:a.host_name,host_id:a.host_id,expires:a.expires,evidence_sha256:recoveryEvidenceDigest(e)};
 const local={verified:true,account:e.account,receipts:e.receipts,originalsReconciled:true};
 const ops={root,identity,exclusive:async()=>true,readEvidence:async()=>e,auditLocal:async()=>local,now:()=>now};
 return {f,e,c,dir,ops,local};
}
for(const n of [0,2,4,6])test('stage and register exact scope with '+n+' preserved results',async t=>{
 const x=await stageFixture(t,n);const out=await stageVerifiedRecovery(x.c,x.ops);assert.equal(out.dispatchAllowed,false);
 for(const secret of ['local_token','remote_token','executor_token'])assert.ok(!JSON.stringify(out).includes(x.f.key[secret]));
 assert.deepEqual(JSON.parse(await readFile(join(x.dir,'grant.json'),'utf8')).grant,out.bundle.grant);
 assert.deepEqual(await stageVerifiedRecovery(x.c,x.ops),out);
 const owner=new Map(),inbox=new Map(),events=[],kv=m=>({get:async k=>m.get(k)??null,put:async(k,v)=>{m.set(k,JSON.parse(v));events.push(k)}});
 owner.set('l2:owner:'+x.c.request_id,out.bundle.previous);
 const closed={verified:true,stopped:true,host_name:x.c.host_name,host_id:x.c.host_id,result:out};
 const options={readClosed:async()=>closed,verify:async()=>({verified:true,recordSha:out.bundle.record.prepared_sha256,approvalId:x.c.approval_id,hostStopped:true,sourceCurrent:true,approvalCurrent:true,usageAllowed:true}),exclusive:async()=>true,owner:kv(owner),inbox:kv(inbox),stageReady:async()=>true,now:()=>now};
 assert.equal((await registerClosedStage(x.c,options)).state,'registered');assert.equal(inbox.size,1);assert.equal(events.length,3);
 assert.equal((await registerClosedStage(x.c,options)).replayed,true);assert.equal(events.length,3);
});
for(const [name,change] of [['different evidence',x=>x.e.proofs[0].evidence_sha256=d('changed')],['original not reconciled',x=>x.local.originalsReconciled=false],['different account',x=>x.local.account=d('other')],['foreign local receipt',x=>x.local.receipts=[]],['missing lock',x=>x.ops.exclusive=async()=>false],['arbitrary command',x=>x.c.command='shell']])test('hold '+name,async t=>{const x=await stageFixture(t);change(x);await assert.rejects(()=>stageVerifiedRecovery(x.c,x.ops));assert.deepEqual(JSON.parse(await readFile(join(x.dir,'grant.json'),'utf8')),x.f.key)});
test('no readiness without authenticated closed receipt and shutdown',async t=>{const x=await stageFixture(t);const out=await stageVerifiedRecovery(x.c,x.ops);for(const closed of [null,{verified:true,stopped:false,host_name:x.c.host_name,host_id:x.c.host_id,result:out},{verified:false,stopped:true,host_name:x.c.host_name,host_id:x.c.host_id,result:out}])await assert.rejects(()=>registerClosedStage(x.c,{readClosed:async()=>closed,exclusive:async()=>true,now:()=>now}),/STAGE_CLOSED_RECEIPT/)});
test('journal interruption cannot publish readiness, same exact scope reconciles',async t=>{const x=await stageFixture(t);await assert.rejects(()=>stageVerifiedRecovery(x.c,{...x.ops,checkpoint:async s=>{if(s==='commit')throw Error('power loss')}}));const out=await stageVerifiedRecovery(x.c,x.ops);assert.equal(out.dispatchAllowed,false);assert.equal(out.bundle.grant.resume_id,x.c.approval_id)});
