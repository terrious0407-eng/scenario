import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm,chmod,symlink} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {auditHost as auditCore,runHostMaintenance as runCore} from '../src/agent.mjs';
const repositories={private:'example-owner/private-fixture',scenario:'example-owner/scenario-fixture'};
const auditHost=(claim,options)=>auditCore(claim,{...options,repositories});
const runHostMaintenance=(env,options)=>runCore({name:env.CODESPACE_NAME,token:env.FIXTURE_HOST_TOKEN,isCodespace:env.CODESPACES==='true',startupLock:env.FIXTURE_STARTUP_LOCK==='1',root:'/tmp',baseUrl:'https://controller.example.invalid/maintenance/host/'},{audit:async()=>{throw Error('Unexpected audit')},update:async()=>{throw Error('Unexpected update')},...options});
const d=x=>createHash('sha256').update(x).digest('hex'),uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0'),now=1797240000000;
function claim(){const s={ticket:uuid(1),prior_run:'123',prior_sha:'c'.repeat(40),request_id:uuid(2),run_id:'l2-live-fixture',manifest_sha256:d('manifest')};return {ticket:uuid(3),name:'dedicated-host',privateSha:'a'.repeat(40),publicSha:'b'.repeat(40),subjects:[s],prior:[{ticket:s.ticket,stopped:true}],nonce:uuid(4),expires:now+600000,action:'audit'}}
async function fixture(t){const root=await mkdtemp(join(tmpdir(),'host-audit-'));t.after(()=>rm(root,{recursive:true,force:true}));const c=claim(),s=c.subjects[0],dir=join(root,'grants',s.ticket);await mkdir(join(root,'private'));await mkdir(join(root,'scenario'));await mkdir(join(root,'grants'),{mode:0o700});await mkdir(dir,{mode:0o700});await writeFile(join(root,'startup.pins'),`${c.name} ${c.privateSha} ${c.publicSha}\n`,{mode:0o600});const g={schema:'dosul.owner.l2.v1',request_id:s.request_id,run_id:s.run_id,manifest_sha256:s.manifest_sha256,account_sha256:d('account'),execution:'local',local_token_sha256:d('a'.repeat(64)),remote_token_sha256:d('b'.repeat(64)),executor_sha256:d('c'.repeat(64)),expires_at:now-1,scenario_ticket:s.ticket,scenario_sha:s.prior_sha};const key={ticket:s.ticket,scenario_sha:s.prior_sha,grant:g,local_token:'a'.repeat(64),remote_token:'b'.repeat(64),executor_token:'c'.repeat(64)};await writeFile(join(dir,'grant.json'),JSON.stringify(key),{mode:0o600});return {c,root,dir,key,deps:{root,checkout:async()=>true,account:async()=>g.account_sha256}}}
test('audit original grant without any raw credentials in report',async t=>{const f=await fixture(t);const r=await auditHost(f.c,f.deps);assert.equal(r.ok,true);assert.deepEqual(r.subjects[0].grant,f.key.grant);assert.deepEqual(r.subjects[0].localReceipts,[]);assert.ok(!JSON.stringify(r).includes('"local_token"'));assert.ok(!JSON.stringify(r).includes('"remote_token"'));assert.ok(!JSON.stringify(r).includes('"executor_token"'))});
test('read prior receipt without creating new evidence',async t=>{const f=await fixture(t);const receipt={assignment_id:f.key.grant.run_id+':independent:openai',attempt:1,content_sha256:d('answer')};await writeFile(join(f.dir,'failure.json'),JSON.stringify({confirmed:[receipt]}),{mode:0o600});const r=await auditHost(f.c,f.deps);assert.equal(r.ok,true);assert.deepEqual(r.subjects[0].localReceipts,[receipt])});
for(const [name,mutate,code] of [['wrong pins',async f=>{f.c.privateSha='d'.repeat(40)},'PINS_UNVERIFIED'],['dirty checkout',async f=>{f.deps.checkout=async()=>false},'CHECKOUT_UNVERIFIED'],['account unavailable',async f=>{f.deps.account=async()=>null},'SUBSCRIPTION_UNVERIFIED'],['different account',async f=>{f.deps.account=async()=>d('other')},'GRANT_UNVERIFIED'],['insecure credentials',async f=>{await chmod(join(f.dir,'grant.json'),0o644)},'GRANT_UNVERIFIED'],['symlink credentials',async f=>{await rm(join(f.dir,'grant.json'));await symlink(join(f.root,'startup.pins'),join(f.dir,'grant.json'))},'GRANT_UNVERIFIED'],['conflicting receipt',async f=>{const id=f.key.grant.run_id+':independent:openai';await writeFile(join(f.dir,'receipt-independent-openai.json'),JSON.stringify({assignment_id:id,attempt:1,content_sha256:d('one')}),{mode:0o600});await writeFile(join(f.dir,'failure.json'),JSON.stringify({confirmed:[{assignment_id:id,attempt:1,content_sha256:d('two')}]}),{mode:0o600})},'GRANT_UNVERIFIED']])test('audit holds '+name,async t=>{const f=await fixture(t);await mutate(f);const r=await auditHost(f.c,f.deps);assert.equal(r.ok,false);assert.equal(r.code,code);assert.deepEqual(r.subjects,[])});
const env={CODESPACES:'true',CODESPACE_NAME:'dedicated-host',FIXTURE_HOST_TOKEN:'e'.repeat(64),HOME:'/tmp'};
test('no lease skips to existing release/analysis hook without audit',async()=>{let n=0;const code=await runHostMaintenance(env,{fetcher:async()=>new Response(null,{status:204}),audit:async()=>{n++},now:()=>now});assert.equal(code,3);assert.equal(n,0)});
test('lost result response replays identical receipt only',async()=>{let audits=0,calls=[];const c=claim();const code=await runHostMaintenance(env,{now:()=>now,audit:async()=>{audits++;return {ok:true}},fetcher:async(url,init)=>{calls.push({url,body:init.body});assert.equal(init.redirect,'error');if(url.endsWith('claim'))return Response.json(c);if(calls.length===2)throw Error('lost receipt');return new Response(null,{status:204})}});assert.equal(code,0);assert.equal(audits,1);assert.equal(calls[1].body,calls[2].body)});
for(const [name,change] of [['arbitrary shell',c=>c.action='shell'],['foreign host',c=>c.name='other-host'],['expired lease',c=>c.expires=now],['path traversal',c=>c.subjects[0].ticket='../.ssh'],['unknown argument',c=>c.command='pwd']])test('reject '+name+' before audit',async()=>{let n=0;const c=claim();change(c);await assert.rejects(()=>runHostMaintenance(env,{now:()=>now,fetcher:async()=>Response.json(c),audit:async()=>{n++}}));assert.equal(n,0)});
function updateClaim(){return {action:'update',name:env.CODESPACE_NAME,ticket:uuid(1),nonce:uuid(2),pr:'17',expires:now+600000,previousPrivateSha:'a'.repeat(40),previousPublicSha:'b'.repeat(40),privateSha:'c'.repeat(40),publicSha:'d'.repeat(40),tree:'e'.repeat(40)}}
test('authenticated update only under startup lock, receipt replay does not update twice',async()=>{const c=updateClaim();let calls=0,updates=0,audits=0;const fetcher=async(url)=>{calls++;if(url.endsWith('claim'))return Response.json(c);if(calls===2)throw Error('lost');return new Response(null,{status:204})};const code=await runHostMaintenance({...env,FIXTURE_STARTUP_LOCK:'1'},{fetcher,now:()=>now,audit:async()=>{audits++},update:async()=>{updates++;return {ok:true}}});assert.equal(code,0);assert.equal(updates,1);assert.equal(audits,0);assert.equal(calls,3)});
test('update refuses without startup lock',async()=>{let n=0;await assert.rejects(()=>runHostMaintenance(env,{fetcher:async()=>Response.json(updateClaim()),now:()=>now,update:async()=>{n++}}),/HOST_STARTUP_LOCK_REQUIRED/);assert.equal(n,0)});

function premergeClaim(){return {...updateClaim(),action:'premerge',expires:now+24*60000,baseSha:'f'.repeat(40),testedSha:'1'.repeat(40)}}
test('premerge only calls fixed adapter under startup lock, receipt loss does not rerun',async()=>{let n=0,calls=0;const c=premergeClaim();const code=await runHostMaintenance({...env,FIXTURE_STARTUP_LOCK:'1'},{now:()=>now,audit:async()=>{throw Error('unexpected audit')},update:async()=>{throw Error('unexpected update')},premerge:async claim=>{n++;assert.deepEqual(claim,c);return {ok:true,code:'PREMERGE_VERIFIED',run:'123',sourceTicket:uuid(99)}},fetcher:async()=>{calls++;if(calls===1)return Response.json(c);if(calls===2)throw Error('lost');return new Response(null,{status:204})}});assert.equal(code,0);assert.equal(n,1);assert.equal(calls,3)});
test('premerge refuses without existing startup lock',async()=>{let n=0;await assert.rejects(()=>runHostMaintenance(env,{now:()=>now,fetcher:async()=>Response.json(premergeClaim()),premerge:async()=>{n++}}),/HOST_STARTUP_LOCK_REQUIRED/);assert.equal(n,0)});
test('premerge rejects injected extra command before callback',async()=>{let n=0;await assert.rejects(()=>runHostMaintenance({...env,FIXTURE_STARTUP_LOCK:'1'},{now:()=>now,fetcher:async()=>Response.json({...premergeClaim(),command:'sh'}),premerge:async()=>{n++}}),/HOST_MAINTENANCE_SCOPE/);assert.equal(n,0)});

function stageClaim(){const c=claim(),s=c.subjects[0];return {action:'stage',ticket:c.ticket,name:c.name,privateSha:c.privateSha,publicSha:c.publicSha,nonce:c.nonce,expires:now+24*60000,auditTicket:uuid(13),stage:{schema:'dosul.recovery.stage-command.v1',ticket:s.ticket,approval_id:uuid(12),request_id:s.request_id,run_id:s.run_id,manifest_sha256:s.manifest_sha256,prior_sha:s.prior_sha,runtime_sha:c.publicSha,private_sha:c.privateSha,prior_run:s.prior_run,host_name:c.name,host_id:42,expires:now+3600000,evidence_sha256:d('fixture')}}}
test('stage passes only authenticated evidence reader and executes one fixed adapter under lock',async()=>{const c=stageClaim();let executions=0,reads=0,reports=0;const code=await runHostMaintenance({...env,FIXTURE_STARTUP_LOCK:'1'},{now:()=>now,stage:async(claim,{readEvidence})=>{executions++;assert.deepEqual(claim,c);assert.deepEqual(await readEvidence(),{fixture:true});return {ok:true,code:'STAGE_VERIFIED',stageResult:{fixture:true}}},fetcher:async(url,init)=>{if(url.endsWith('/claim'))return Response.json(c);if(url.endsWith('/evidence')){reads++;assert.deepEqual(JSON.parse(init.body),{name:c.name,ticket:c.ticket,nonce:c.nonce});return Response.json({fixture:true})}reports++;if(reports===1)throw Error('lost');return new Response(null,{status:204})}});assert.equal(code,0);assert.equal(executions,1);assert.equal(reads,1);assert.equal(reports,2)});
test('stage requires existing startup lock and rejects shell argument',async()=>{const c=stageClaim();let n=0;await assert.rejects(()=>runHostMaintenance(env,{now:()=>now,stage:async()=>{n++},fetcher:async()=>Response.json(c)}),/HOST_STARTUP_LOCK_REQUIRED/);await assert.rejects(()=>runHostMaintenance({...env,FIXTURE_STARTUP_LOCK:'1'},{now:()=>now,stage:async()=>{n++},fetcher:async()=>Response.json({...c,command:'shell'})}),/HOST_MAINTENANCE_SCOPE/);assert.equal(n,0)});

test('slow verification fits request budget and evidence and result respect the lease',async t=>{
 const c=stageClaim(),timeouts=[];
 let clock=now,claims=0,stages=0;
 t.mock.method(AbortSignal,'timeout',ms=>{timeouts.push(ms);return new AbortController().signal});
 const result=await runHostMaintenance({...env,FIXTURE_STARTUP_LOCK:'1'},{
  now:()=>clock,
  stage:async (claim,{readEvidence})=>{
   stages++;clock=claim.expires-8000;await readEvidence();
   return {ok:false,code:'STAGE_HELD',stageResult:null};
  },
  fetcher:async url=>{
   if(url.endsWith('/claim')){claims++;clock+=21000;return Response.json(c)}
   if(url.endsWith('/evidence')){clock+=2000;return Response.json({fixture:true})}
   return new Response(null,{status:204});
  }
 });
 assert.equal(result,1);assert.equal(claims,1);assert.equal(stages,1);
 assert.deepEqual(timeouts,[60000,8000,6000]);
});
test('expired lease blocks both result and replay',async()=>{
 const c=stageClaim();let clock=now,calls=0;
 await assert.rejects(()=>runHostMaintenance({...env,FIXTURE_STARTUP_LOCK:'1'},{
   now:()=>clock,fetcher:async()=>{calls++;return Response.json(c)},
   stage:async()=>{clock=c.expires;return {ok:false,code:'STAGE_HELD',stageResult:null}}
 }),/HOST_MAINTENANCE_EXPIRED/);
 assert.equal(calls,1);
});
