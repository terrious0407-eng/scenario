// Private-host staging only. Caller must hold the existing startup.lock and a
// central maintenance lease. No remote registration or provider invocation.
import {lstat,readFile,open,link,rename,unlink} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const hash=/^[a-f0-9]{64}$/;
const digest=x=>createHash('sha256').update(x).digest('hex');
const need=(x,code)=>{if(!x)throw Error(code)};
const json=x=>JSON.stringify(x);
async function read(path,optional=false){
 let s;try{s=await lstat(path)}catch(e){if(optional&&e.code==='ENOENT')return null;throw e}
 need(s.isFile()&&s.uid===process.getuid()&&(s.mode&0o777)===0o600&&s.size>0&&s.size<=262144,'RECOVERY_FILE_UNSAFE');
 return readFile(path,'utf8');
}
async function exists(path){try{await lstat(path);return true}catch(e){if(e.code==='ENOENT')return false;throw e}}
async function syncDir(dir){const f=await open(dir,'r');try{await f.sync()}finally{await f.close()}}
async function temp(dir,bytes){const path=join(dir,'.recovery-'+randomUUID());const f=await open(path,'wx',0o600);try{await f.writeFile(bytes);await f.sync()}catch(e){await f.close();await unlink(path).catch(()=>{});throw e}await f.close();return path}
// An immutable file is either exact replay or a conflict. The hard link publishes
// a fully written inode without replacing any previously existing name.
async function immutable(dir,name,bytes){
 const dest=join(dir,name),old=await read(dest,true);if(old!==null){need(old===bytes,'RECOVERY_HISTORY_CONFLICT');return}
 const path=await temp(dir,bytes);try{try{await link(path,dest)}catch(e){if(e.code!=='EEXIST')throw e;need(await read(dest)===bytes,'RECOVERY_HISTORY_CONFLICT')}await syncDir(dir)}finally{await unlink(path).catch(()=>{})}
}

export async function stageLocalRecovery({dir,previous,prepared,descriptor,exclusive,now=Date.now(),checkpoint=async()=>{}}){
 need(isAbsolute(dir)&&typeof exclusive==='function'&&await exclusive()===true,'RECOVERY_LOCK_UNVERIFIED');
 const ds=await lstat(dir);need(ds.isDirectory()&&ds.uid===process.getuid()&&(ds.mode&0o077)===0,'RECOVERY_DIRECTORY_UNSAFE');
 const old=previous?.grant,g=prepared?.key?.grant,local=descriptor?.local,permit=descriptor?.permit,ready=descriptor?.ready;
 need(old&&g&&Number.isSafeInteger(old.expires_at)&&old.expires_at<=now&&!old.resume_id&&!old.runtime_sha&&prepared.dispatchAllowed===false&&uuid.test(old.scenario_ticket||'')&&uuid.test(g.resume_id||'')&&previous.ticket===old.scenario_ticket&&prepared.key.ticket===previous.ticket&&Number.isSafeInteger(g.expires_at)&&g.expires_at>now&&g.expires_at<=now+86400000&&Number.isSafeInteger(ready?.expires)&&ready.expires>now+600000&&ready.expires<=g.expires_at,'RECOVERY_BUNDLE_SCOPE');
 for(const k of ['request_id','run_id','manifest_sha256','account_sha256','execution','scenario_ticket','scenario_sha','local_token_sha256','remote_token_sha256','executor_sha256'])need(old[k]===g[k],'RECOVERY_IDENTITY_CHANGED');
 for(const [k,h] of [['local_token','local_token_sha256'],['remote_token','remote_token_sha256'],['executor_token','executor_sha256']])need(previous[k]===prepared.key[k]&&hash.test(previous[k]||'')&&digest(previous[k])===old[h],'RECOVERY_CREDENTIAL_CHANGED');
 need(local?.reason==='stage-resume'&&local.approval_id===g.resume_id&&local.prior_sha===g.scenario_sha&&permit?.approval_id===g.resume_id&&permit.request_id===g.request_id&&permit.run_id===g.run_id&&permit.manifest_sha256===g.manifest_sha256&&permit.ticket===g.scenario_ticket&&permit.sha===g.runtime_sha&&permit.executor_sha256===g.executor_sha256&&permit.account_sha256===g.account_sha256&&permit.expires===ready.expires&&ready.ticket===g.scenario_ticket&&ready.sha===g.runtime_sha&&ready.executor_sha256===g.executor_sha256&&ready.until_verified===true&&json(ready.recovery)===json(local)&&prepared.key.scenario_sha===g.runtime_sha,'RECOVERY_DESCRIPTOR_MISMATCH');
 need(Array.isArray(descriptor.saved)&&json(descriptor.saved)===json(prepared.receipts)&&local.receipts_sha256===digest(json(descriptor.saved))&&permit.receipts_sha256===local.receipts_sha256&&json(local.slots)===json(prepared.decision.slots)&&json(permit.slots)===json(local.slots)&&hash.test(permit.reconciliation_sha256||'')&&permit.reconciliation_sha256===prepared.decision.reconciliation_sha256,'RECOVERY_RECEIPT_MISMATCH');
 for(const k of ['stopped','remote_reconciled','relay_reconciled','dispatch_reconciled'])need(permit[k]===true,'RECOVERY_EVIDENCE_UNVERIFIED');
 // A new attempt cannot replace a completion or any existing recovery run.
 for(const name of ['verified.json','completion-pending.json','resume-run'])need(!await exists(join(dir,name)),'RECOVERY_ALREADY_EXECUTED');
 const currentPath=join(dir,'grant.json'),raw=await read(currentPath),oldJson=json(previous),nextJson=json(prepared.key);
 const matches=(x,expected)=>{try{return json(JSON.parse(x))===expected}catch{return false}};
 const backupName='recovery-original-'+g.resume_id+'.json',recordName='recovery-staged-'+g.resume_id+'.json';
 const resumed=matches(raw,nextJson);need(resumed||matches(raw,oldJson),'RECOVERY_GRANT_CONFLICT');
 const original=resumed?await read(join(dir,backupName)):raw;need(matches(original,oldJson),'RECOVERY_ORIGINAL_MISMATCH');
 const record={schema:'dosul.scenario.recovery-staged.v1',approval_id:g.resume_id,ticket:g.scenario_ticket,prior_sha:g.scenario_sha,runtime_sha:g.runtime_sha,original_sha256:digest(original),prepared_sha256:digest(nextJson),receipts_sha256:local.receipts_sha256,reconciliation_sha256:permit.reconciliation_sha256};
 // Check pre-existing records before mutating anything. Conflicts hold the entire
 // ticket; the operator must reconcile rather than overwrite evidence.
 for(const [name,body] of [[backupName,original],[recordName,json(record)],['resume.json',json(local)],['recovery-receipts.json',json(descriptor.saved)]]){const v=await read(join(dir,name),true);need(v===null||v===body,'RECOVERY_HISTORY_CONFLICT');if(resumed)need(v!==null,'RECOVERY_COMMITTED_FILE_MISSING')}
 if(resumed)return {record,replayed:true,dispatchAllowed:false};
 await immutable(dir,backupName,original);await checkpoint('original');
 await immutable(dir,recordName,json(record));await checkpoint('journal');
 await immutable(dir,'resume.json',json(local));await checkpoint('resume');
 await immutable(dir,'recovery-receipts.json',json(descriptor.saved));await checkpoint('receipts');
 need(await exclusive()===true&&await read(currentPath)===raw,'RECOVERY_LOCK_OR_GRANT_CHANGED');
 // Commit the renewed credential last. An interrupted run before this rename
 // retains the expired original, so activeTickets cannot select it.
 const path=await temp(dir,nextJson);try{await rename(path,currentPath);await syncDir(dir)}finally{await unlink(path).catch(()=>{})}
 await checkpoint('commit');need(await read(currentPath)===nextJson,'RECOVERY_COMMIT_UNVERIFIED');
 return {record,replayed:false,dispatchAllowed:false};
}
