// Host-side bridge between the existing admission policy, durable journal and
// central registration. The transport must supply independently authenticated
// evidence. No dispatch, raw credential output or trust in caller-set booleans.
import {createHash} from 'node:crypto';
import {lstat,readFile} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {prepareStageRenewal} from './authority.mjs';
import {stageLocalRecovery} from './journal.mjs';
import {validateRegistration,registerRecovery} from './registration.mjs';

const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const hash=/^[a-f0-9]{64}$/;
const sha=/^[a-f0-9]{40}$/;
const need=(v,c)=>{if(!v)throw Error(c)};
const digest=v=>createHash('sha256').update(v).digest('hex');
const canonical=v=>v===null||typeof v!=='object'?JSON.stringify(v):Array.isArray(v)?'['+v.map(canonical).join(',')+']':'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';
const equal=(a,b)=>canonical(a)===canonical(b);
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const scopeKeys=['ticket','approval_id','request_id','run_id','manifest_sha256','prior_sha','runtime_sha','private_sha','prior_run','host_name','host_id','expires','evidence_sha256'];
export function validStageCommand(c){
 return exact(c,['schema',...scopeKeys])&&c.schema==='dosul.recovery.stage-command.v1'&&
  ['ticket','approval_id','request_id'].every(k=>uuid.test(c[k]||''))&&new Set([c.ticket,c.approval_id,c.request_id]).size===3&&
  /^l2-live-[a-z0-9:-]{1,144}$/.test(c.run_id||'')&&['manifest_sha256','evidence_sha256'].every(k=>hash.test(c[k]||''))&&
  ['prior_sha','runtime_sha','private_sha'].every(k=>sha.test(c[k]||''))&&/^[1-9][0-9]{0,18}$/.test(c.prior_run||'')&&
  /^[a-z0-9][a-z0-9-]{1,99}$/.test(c.host_name||'')&&Number.isSafeInteger(c.host_id)&&c.host_id>0&&Number.isSafeInteger(c.expires);
}
export function recoveryEvidenceDigest(e){
 // Hash the entire exact authenticated snapshot; never hash a token or key.
 need(exact(e,['approval','status','receipts','proofs','workflow','account','host']),'STAGE_EVIDENCE_FIELDS');
 return digest(canonical(e));
}
function scopeMatches(c,e){
 const a=e.approval;
 return a?.scenario_ticket===c.ticket&&a.approval_id===c.approval_id&&a.request_id===c.request_id&&a.run_id===c.run_id&&a.manifest_sha256===c.manifest_sha256&&
  a.scenario_sha===c.prior_sha&&a.runtime_sha===c.runtime_sha&&a.private_sha===c.private_sha&&a.prior_run===c.prior_run&&a.host_name===c.host_name&&a.host_id===c.host_id&&a.expires===c.expires;
}
async function readKey(dir,name,optional=false){
 let s;try{s=await lstat(join(dir,name))}catch(e){if(optional&&e.code==='ENOENT')return null;throw e}
 need(s.isFile()&&s.uid===process.getuid()&&(s.mode&0o777)===0o600&&s.size>0&&s.size<=65536,'STAGE_KEY_UNSAFE');
 return JSON.parse(await readFile(join(dir,name),'utf8'));
}
function descriptor(prepared){
 const g=prepared.key.grant,o=prepared.options,d=prepared.decision,saved=prepared.receipts;
 const phase=['independent','rebuttal','synthesis'][prepared.status.phase_gate];
 const local={reason:'stage-resume',approval_id:g.resume_id,prior_run:d.prior_run,prior_sha:g.scenario_sha,phase,slots:d.slots,receipts_sha256:digest(JSON.stringify(saved))};
 const ready={schema:'dosul.scenario.codespace-lease.v2',name:o.name,id:o.id,sha:g.runtime_sha,ticket:g.scenario_ticket,expires:o.expires,until_verified:true,executor_sha256:g.executor_sha256,recovery:local};
 const permit={schema:'dosul.stage-resume.v1',...local,ticket:ready.ticket,sha:ready.sha,expires:ready.expires,executor_sha256:g.executor_sha256,account_sha256:g.account_sha256,request_id:g.request_id,run_id:g.run_id,manifest_sha256:g.manifest_sha256,stopped:true,remote_reconciled:true,relay_reconciled:true,dispatch_reconciled:true,reconciliation_sha256:d.reconciliation_sha256};
 return {local,ready,permit,saved};
}
// Called under a real authenticated maintenance claim and startup flock.
// readEvidence must independently check the command and retrieve the same
// authoritative current snapshot (not echo user input). auditLocal must
// re-read the original local credential/receipt files and current account;
// it returns only an authenticated comparison, never credential bytes.
export async function stageVerifiedRecovery(command,{root,identity,exclusive,readEvidence,auditLocal,now=Date.now,checkpoint=async()=>{}}){
 need(validStageCommand(command)&&command.expires>now()+600000&&command.expires<=now()+3600000,'STAGE_COMMAND');
 need(isAbsolute(root)&&await exclusive()===true,'STAGE_LOCK');
 const parent=await lstat(root);need(parent.isDirectory()&&parent.uid===process.getuid()&&(parent.mode&0o077)===0,'STAGE_ROOT_UNSAFE');
 const dir=join(root,command.ticket),stat=await lstat(dir);
 need(stat.isDirectory()&&stat.uid===process.getuid()&&(stat.mode&0o077)===0,'STAGE_DIRECTORY_UNSAFE');
 const key=await readKey(dir,'grant.json');
 // Recovery after process interruption uses the immutable original from the
 // same approval only. A competing resume cannot take over an existing key.
 const previous=key.grant?.resume_id===command.approval_id?await readKey(dir,'recovery-original-'+command.approval_id+'.json'):key;
 const e=await readEvidence(command);
 need(scopeMatches(command,e)&&recoveryEvidenceDigest(e)===command.evidence_sha256,'STAGE_EVIDENCE_CHANGED');
 const local=await auditLocal(command,previous);
 need(local?.verified===true&&local.account===e.account&&equal(local.receipts,e.receipts)&&local.originalsReconciled===true,'STAGE_LOCAL_EVIDENCE');
 const prepared=prepareStageRenewal({...e,key:previous,now:now()},identity),desc=descriptor(prepared);
 need(!prepared.dispatchAllowed,'STAGE_DISPATCH_DENIED');
 // Validate the complete credential-free registration shape before writing
 // the local journal. The final original digest is calculated from raw bytes
 // by the journal, not guessed here.
 const provisional={schema:'dosul.scenario.recovery-staged.v1',approval_id:command.approval_id,ticket:command.ticket,prior_sha:command.prior_sha,runtime_sha:command.runtime_sha,original_sha256:'0'.repeat(64),prepared_sha256:digest(JSON.stringify(prepared.key)),receipts_sha256:desc.local.receipts_sha256,reconciliation_sha256:desc.permit.reconciliation_sha256};
 const bundle={previous:previous.grant,grant:prepared.key.grant,permit:desc.permit,ready:desc.ready,record:provisional};
 validateRegistration(bundle,now());
 const guarded=async()=>await exclusive()===true&&command.expires>now()+600000&&recoveryEvidenceDigest(await readEvidence(command))===command.evidence_sha256;
 const staged=await stageLocalRecovery({dir,previous,prepared,descriptor:desc,exclusive:guarded,now:now(),checkpoint});
 bundle.record=staged.record;
 validateRegistration(bundle,now());
 return {schema:'dosul.recovery.stage-result.v1',approval_id:command.approval_id,evidence_sha256:command.evidence_sha256,bundle,dispatchAllowed:false};
}
// Central coordinator only, AFTER the authenticated stage result is persisted
// and actual shutdown is observed. The readClosed callback must authenticate
// the controller-owned immutable receipt; passing an arbitrary bundle cannot
// authorize registration. The existing registerRecovery still rechecks all
// authorities and publishes readiness last.
export async function registerClosedStage(command,{readClosed,verify,exclusive,owner,inbox,stageReady,now=Date.now,checkpoint}){
 need(validStageCommand(command)&&command.expires>now()+600000&&await exclusive()===true,'STAGE_REGISTRATION_SCOPE');
 const closed=await readClosed(command),result=closed?.result;
 need(closed?.verified===true&&closed?.stopped===true&&closed?.host_name===command.host_name&&closed?.host_id===command.host_id&&
  exact(result,['schema','approval_id','evidence_sha256','bundle','dispatchAllowed'])&&result.schema==='dosul.recovery.stage-result.v1'&&result.approval_id===command.approval_id&&
  result.evidence_sha256===command.evidence_sha256&&result.dispatchAllowed===false,'STAGE_CLOSED_RECEIPT');
 const b=validateRegistration(result.bundle,now());
 need(b.ready.name===command.host_name&&b.ready.id===command.host_id&&b.ready.ticket===command.ticket&&b.ready.sha===command.runtime_sha&&b.ready.expires===command.expires&&
  b.grant.resume_id===command.approval_id&&b.grant.request_id===command.request_id&&b.grant.run_id===command.run_id&&b.grant.manifest_sha256===command.manifest_sha256&&b.grant.scenario_sha===command.prior_sha&&b.permit.prior_run===command.prior_run,'STAGE_RECEIPT_SCOPE');
 const verifyFresh=async v=>{
  const current=await readClosed(command);
  need(equal(current,closed),'STAGE_CLOSED_RECEIPT_CHANGED');
  return verify(v,command,closed);
 };
 return registerRecovery(b,{owner,inbox,verify:verifyFresh,exclusive,stageReady,now,checkpoint});
}
