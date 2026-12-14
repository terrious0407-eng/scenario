// Internal registration only. No host start, model invocation, or SQL writes.
// The caller must hold the shared controller's exclusive maintenance lease.
// verify() must independently authenticate the private host receipt, current
// owner approval/source, original grant and prior workflow/stop evidence.
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const sha=/^[a-f0-9]{40}$/;
const hash=/^[a-f0-9]{64}$/;
const need=(x,code)=>{if(!x)throw Error(code)};
const canonical=x=>x===null||typeof x!=='object'?JSON.stringify(x):Array.isArray(x)?'['+x.map(canonical).join(',')+']':'{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canonical(x[k])).join(',')+'}';
const eq=(a,b)=>canonical(a)===canonical(b);
const exact=(o,fields)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===fields.length&&fields.every(k=>Object.hasOwn(o,k));
const grantFields=['schema','request_id','run_id','manifest_sha256','account_sha256','execution','local_token_sha256','remote_token_sha256','executor_sha256','expires_at','scenario_ticket','scenario_sha'];
const localFields=['reason','approval_id','prior_run','prior_sha','phase','slots','receipts_sha256'];
const permitFields=['schema',...localFields,'ticket','sha','expires','executor_sha256','account_sha256','request_id','run_id','manifest_sha256','stopped','remote_reconciled','relay_reconciled','dispatch_reconciled','reconciliation_sha256'];
export function validateRegistration(bundle,now){
 const {previous,grant,permit,ready,record}=bundle??{};
 need(exact(previous,grantFields)&&exact(grant,[...grantFields,'runtime_sha','resume_id'])&&exact(permit,permitFields)&&exact(ready,['schema','name','id','sha','ticket','expires','until_verified','executor_sha256','recovery'])&&exact(record,['schema','approval_id','ticket','prior_sha','runtime_sha','original_sha256','prepared_sha256','receipts_sha256','reconciliation_sha256']),'REGISTRATION_FIELDS');
 need(previous.schema==='dosul.owner.l2.v1'&&previous.execution==='local'&&uuid.test(previous.request_id)&&uuid.test(previous.scenario_ticket)&&/^l2-live-[a-z0-9:-]{1,144}$/.test(previous.run_id)&&sha.test(previous.scenario_sha)&&sha.test(grant.runtime_sha)&&uuid.test(grant.resume_id)&&![previous.request_id,previous.scenario_ticket].includes(grant.resume_id)&&['manifest_sha256','account_sha256','local_token_sha256','remote_token_sha256','executor_sha256'].every(k=>hash.test(previous[k])),'REGISTRATION_SCOPE');
 need(grantFields.filter(k=>k!=='expires_at').every(k=>previous[k]===grant[k])&&Number.isSafeInteger(previous.expires_at)&&previous.expires_at<=now&&Number.isSafeInteger(grant.expires_at)&&grant.expires_at<=now+86400000&&Number.isSafeInteger(ready.expires)&&ready.expires>now+600000&&ready.expires<=Math.min(grant.expires_at,now+3600000),'REGISTRATION_EXPIRY');
 const local=ready.recovery;
 need(exact(local,localFields)&&local.reason==='stage-resume'&&local.approval_id===grant.resume_id&&local.prior_sha===grant.scenario_sha&&/^[1-9][0-9]{0,18}$/.test(local.prior_run)&&['independent','rebuttal','synthesis'].includes(local.phase)&&hash.test(local.receipts_sha256)&&Array.isArray(local.slots)&&local.slots.length>=1&&local.slots.length<=3&&new Set(local.slots).size===local.slots.length&&local.slots.every(s=>(local.phase==='synthesis'?['openai']:['openai','anthropic','gemini']).map(p=>local.phase+':'+p).includes(s)),'REGISTRATION_RECOVERY');
 need(ready.schema==='dosul.scenario.codespace-lease.v2'&&ready.until_verified===true&&ready.ticket===grant.scenario_ticket&&ready.sha===grant.runtime_sha&&ready.executor_sha256===grant.executor_sha256&&/^[a-z0-9][a-z0-9-]{1,99}$/.test(ready.name)&&Number.isSafeInteger(ready.id)&&ready.id>0,'REGISTRATION_READY');
 need(permit.schema==='dosul.stage-resume.v1'&&localFields.every(k=>eq(permit[k],local[k]))&&permit.ticket===ready.ticket&&permit.sha===ready.sha&&permit.expires===ready.expires&&['executor_sha256','account_sha256','request_id','run_id','manifest_sha256'].every(k=>permit[k]===grant[k])&&['stopped','remote_reconciled','relay_reconciled','dispatch_reconciled'].every(k=>permit[k]===true)&&hash.test(permit.reconciliation_sha256),'REGISTRATION_PERMIT');
 need(record.schema==='dosul.scenario.recovery-staged.v1'&&record.approval_id===grant.resume_id&&record.ticket===ready.ticket&&record.prior_sha===grant.scenario_sha&&record.runtime_sha===grant.runtime_sha&&record.receipts_sha256===local.receipts_sha256&&record.reconciliation_sha256===permit.reconciliation_sha256&&hash.test(record.original_sha256)&&hash.test(record.prepared_sha256),'REGISTRATION_JOURNAL');
 return {previous,grant,permit,ready,record};
}
// All writes are exact replays or a transition from the independently verified
// old value. No delete/rollback of an ambiguous write; recheck on next attempt.
// Ready is published LAST, after the existing stageReady gate accepts the scope.
export async function registerRecovery(bundle,{owner,inbox,verify,exclusive,stageReady,now=Date.now,checkpoint=async()=>{}}){
 const b=validateRegistration(bundle,now());
 const check=async()=>{
  validateRegistration(b,now());need(await exclusive()===true,'REGISTRATION_LOCK');
  const v=await verify(b);need(v?.verified===true&&v.recordSha===b.record.prepared_sha256&&v.approvalId===b.grant.resume_id&&v.hostStopped===true&&v.sourceCurrent===true&&v.approvalCurrent===true&&v.usageAllowed===true,'REGISTRATION_EVIDENCE');
  return v;
 };
 const gk='l2:owner:'+b.grant.request_id,pk='l2:resume:'+b.grant.resume_id,rk='scenario-ready-v2/'+b.ready.ticket;
 const get=(kv,k)=>kv.get(k,'json');
 const v=await check();
 const [g,p,r]=await Promise.all([get(owner,gk),get(owner,pk),get(inbox,rk)]);
 need((eq(g,b.previous)||eq(g,b.grant)||(g===null&&v.originalMissingConfirmed===true))&&(p===null||eq(p,b.permit))&&(r===null||eq(r,b.ready)),'REGISTRATION_CONFLICT');
 if(r!==null){need(eq(g,b.grant)&&eq(p,b.permit),'REGISTRATION_INCOMPLETE_PUBLISHED');return {state:'registered',replayed:true,dispatchAllowed:false};}
 async function publish(kv,k,before,value,expiry){
  await check();const current=await get(kv,k);need(eq(current,before)||eq(current,value),'REGISTRATION_CONFLICT');
  if(!eq(current,value))await kv.put(k,JSON.stringify(value),{expiration:Math.ceil(expiry/1000)});
  need(eq(await get(kv,k),value),'REGISTRATION_READBACK');await checkpoint(k);
 }
 await publish(owner,gk,g,b.grant,b.grant.expires_at);
 await publish(owner,pk,p,b.permit,b.grant.expires_at);
 await check();need(await stageReady(b.ready.ticket,b.ready.sha,b.ready.recovery,b.ready.executor_sha256,b.ready.expires)===true,'REGISTRATION_STAGE_GATE');
 await publish(inbox,rk,null,b.ready,b.ready.expires);
 return {state:'registered',replayed:false,dispatchAllowed:false};
}
