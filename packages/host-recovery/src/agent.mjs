// Installed on the dedicated host after protected source verification. This
// agent audits existing files or installs a protected pin update; never runs a model.
import {lstat,readFile,readdir} from 'node:fs/promises';
import {join,resolve,isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {validUpdateClaim} from './updater.mjs';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const sha=/^[a-f0-9]{40}$/;
const hash=/^[a-f0-9]{64}$/;
const host=/^[a-z0-9][a-z0-9-]{1,99}$/;
const slots=['independent:openai','independent:anthropic','independent:gemini','rebuttal:openai','rebuttal:anthropic','rebuttal:gemini','synthesis:openai'];
const grantFields=['schema','request_id','run_id','manifest_sha256','account_sha256','execution','local_token_sha256','remote_token_sha256','expires_at','scenario_ticket','scenario_sha','executor_sha256'];
const digest=x=>createHash('sha256').update(x).digest('hex');
const need=(x,code)=>{if(!x)throw Error(code)};
const exact=(o,fields)=>!!o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===fields.length&&fields.every(k=>Object.hasOwn(o,k));
function validClaim(c,name,now){return exact(c,['ticket','name','privateSha','publicSha','subjects','prior','nonce','expires','action'])&&c.action==='audit'&&c.name===name&&uuid.test(c.ticket||'')&&uuid.test(c.nonce||'')&&sha.test(c.privateSha||'')&&sha.test(c.publicSha||'')&&Number.isSafeInteger(c.expires)&&c.expires>now&&c.expires<=now+600000&&Array.isArray(c.subjects)&&c.subjects.length>=1&&c.subjects.length<=10&&new Set(c.subjects.map(x=>x.ticket)).size===c.subjects.length&&c.subjects.every(s=>exact(s,['ticket','prior_run','prior_sha','request_id','run_id','manifest_sha256'])&&uuid.test(s.ticket||'')&&s.ticket!==c.ticket&&uuid.test(s.request_id||'')&&/^[1-9][0-9]{0,18}$/.test(s.prior_run||'')&&sha.test(s.prior_sha||'')&&/^l2-live-[a-z0-9:-]{1,144}$/.test(s.run_id||'')&&hash.test(s.manifest_sha256||''))&&Array.isArray(c.prior)&&c.prior.length===c.subjects.length&&c.prior.every((r,i)=>exact(r,['ticket','stopped'])&&r.ticket===c.subjects[i].ticket&&typeof r.stopped==='boolean')}
function validPremergeClaim(c,name,now){return exact(c,['action','ticket','name','privateSha','publicSha','nonce','expires','pr','previousPrivateSha','previousPublicSha','tree','baseSha','testedSha'])&&c.action==='premerge'&&c.name===name&&uuid.test(c.ticket||'')&&uuid.test(c.nonce||'')&&Number.isSafeInteger(c.expires)&&c.expires>now+18*60000&&c.expires<=now+24*60000&&/^[1-9][0-9]{0,8}$/.test(c.pr||'')&&['privateSha','publicSha','previousPrivateSha','previousPublicSha','tree','baseSha','testedSha'].every(k=>sha.test(c[k]||''))&&new Set([c.privateSha,c.baseSha,c.testedSha]).size===3;}
function stageShape(s){return exact(s,['schema','ticket','approval_id','request_id','run_id','manifest_sha256','prior_sha','runtime_sha','private_sha','prior_run','host_name','host_id','expires','evidence_sha256'])&&s.schema==='dosul.recovery.stage-command.v1'&&['ticket','approval_id','request_id'].every(k=>uuid.test(s[k]||''))&&new Set([s.ticket,s.approval_id,s.request_id]).size===3&&/^l2-live-[a-z0-9:-]{1,144}$/.test(s.run_id||'')&&hash.test(s.manifest_sha256||'')&&hash.test(s.evidence_sha256||'')&&['prior_sha','runtime_sha','private_sha'].every(k=>sha.test(s[k]||''))&&/^[1-9][0-9]{0,18}$/.test(s.prior_run||'')&&host.test(s.host_name||'')&&Number.isSafeInteger(s.host_id)&&s.host_id>0&&Number.isSafeInteger(s.expires);}
function validStageClaim(c,name,now){return exact(c,['action','ticket','name','privateSha','publicSha','nonce','expires','stage','auditTicket'])&&c.action==='stage'&&c.name===name&&uuid.test(c.ticket||'')&&uuid.test(c.nonce||'')&&uuid.test(c.auditTicket||'')&&stageShape(c.stage)&&new Set([c.ticket,c.auditTicket,c.stage.ticket,c.stage.approval_id,c.stage.request_id]).size===5&&c.stage.host_name===name&&c.stage.private_sha===c.privateSha&&c.stage.runtime_sha===c.publicSha&&Number.isSafeInteger(c.expires)&&c.expires>now+600000&&c.expires<=now+24*60000&&c.stage.expires>=c.expires&&c.stage.expires<=now+3600000;}
async function directory(path,secret=false){const s=await lstat(path);need(s.isDirectory()&&s.uid===process.getuid()&&(!secret||(s.mode&0o077)===0),'GRANT_UNVERIFIED')}
async function read(path,{optional=false,limit=262144,secret=false}={}){let s;try{s=await lstat(path)}catch(e){if(optional&&e.code==='ENOENT')return null;throw e}need(s.isFile()&&s.uid===process.getuid()&&s.size>0&&s.size<=limit&&(!secret||(s.mode&0o777)===0o600),'GRANT_UNVERIFIED');return readFile(path,'utf8')}
async function auditGrant(root,s,account){const dir=join(root,'grants',s.ticket);await directory(dir,true);const key=JSON.parse(await read(join(dir,'grant.json'),{secret:true,limit:65536})),g=key.grant;
 need(exact(g,grantFields)&&g.schema==='dosul.owner.l2.v1'&&g.execution==='local'&&g.request_id===s.request_id&&g.run_id===s.run_id&&g.manifest_sha256===s.manifest_sha256&&g.scenario_ticket===s.ticket&&g.scenario_sha===s.prior_sha&&key.ticket===s.ticket&&key.scenario_sha===s.prior_sha&&g.account_sha256===account&&Number.isSafeInteger(g.expires_at),'GRANT_UNVERIFIED');
 for(const [k,h] of [['local_token','local_token_sha256'],['remote_token','remote_token_sha256'],['executor_token','executor_sha256']])need(hash.test(key[k]||'')&&digest(key[k])===g[h],'GRANT_UNVERIFIED');
 const files=await readdir(dir);need(files.length<=100&&!files.includes('resume-run')&&!files.includes('verified.json')&&!files.includes('completion-pending.json'),'GRANT_UNVERIFIED');
 const rows=new Map();function add(r){const slot=slots.find(k=>r?.assignment_id===s.run_id+':'+k);need(slot&&r.attempt===1&&hash.test(r.content_sha256||''),'GRANT_UNVERIFIED');const saved={assignment_id:r.assignment_id,attempt:r.attempt,content_sha256:r.content_sha256};const old=rows.get(slot);need(!old||JSON.stringify(old)===JSON.stringify(saved),'GRANT_UNVERIFIED');rows.set(slot,saved)}
 for(const slot of slots){const raw=await read(join(dir,'receipt-'+slot.replace(':','-')+'.json'),{optional:true,secret:true});if(raw)add(JSON.parse(raw))}
 const failure=await read(join(dir,'failure.json'),{optional:true,secret:true});if(failure){const f=JSON.parse(failure);need(Array.isArray(f.confirmed),'GRANT_UNVERIFIED');f.confirmed.forEach(add)}
 const recovered=await read(join(dir,'recovery-receipts.json'),{optional:true,secret:true});if(recovered){const r=JSON.parse(recovered);need(Array.isArray(r),'GRANT_UNVERIFIED');r.forEach(add)}
 if(files.includes('execution')){const ex=join(dir,'execution');await directory(ex,true);need((await read(join(ex,'scenario-run'),{secret:true,limit:128})).trim()===s.prior_run,'GRANT_UNVERIFIED')}
 return {ticket:s.ticket,grant:Object.fromEntries(grantFields.map(k=>[k,g[k]])),credentialHashesMatch:true,accountMatches:true,localReceipts:slots.filter(k=>rows.has(k)).map(k=>rows.get(k))};
}
export async function auditHost(claim,{root,checkout,account,repositories}={}){
 let code='PINS_UNVERIFIED',pins={private:null,public:null},clean=false,accountVerified=false;
 try{need(isAbsolute(root),'PINS_UNVERIFIED');await directory(root);const p=(await read(join(root,'startup.pins'),{limit:1024})).trim().split(/\s+/);need(p.length===3&&p[0]===claim.name&&sha.test(p[1])&&sha.test(p[2]),code);pins={private:p[1],public:p[2]};need(p[1]===claim.privateSha&&p[2]===claim.publicSha,code);
  code='CHECKOUT_UNVERIFIED';await directory(join(root,'private'));await directory(join(root,'scenario'));need(await checkout(join(root,'private'),p[1],repositories.private)===true&&await checkout(join(root,'scenario'),p[2],repositories.scenario)===true,code);clean=true;
  code='SUBSCRIPTION_UNVERIFIED';const fingerprint=await account(root);need(hash.test(fingerprint||''),code);accountVerified=true;
  code='GRANT_UNVERIFIED';await directory(join(root,'grants'),true);const subjects=[];for(const s of claim.subjects)subjects.push(await auditGrant(root,s,fingerprint));
  return {ok:true,code:'AUDIT_VERIFIED',pins,clean,accountVerified,subjects};
 }catch{return {ok:false,code,pins,clean,accountVerified,subjects:[]}}
}
// The host identity, token, root and HTTPS endpoint come from the installed private adapter.
export async function runHostMaintenance({name,token,isCodespace,startupLock,root,baseUrl},{fetcher=fetch,audit,update,premerge,stage,now=Date.now}={}){
 need(isCodespace===true&&host.test(name||''),'HOST_IDENTITY');if(!token)return 3;need(hash.test(token),'HOST_CREDENTIAL');
 const endpoint=new URL(baseUrl);need(endpoint.protocol==='https:'&&!endpoint.username&&!endpoint.password&&!endpoint.search&&!endpoint.hash&&endpoint.pathname.endsWith('/')&&isAbsolute(root)&&typeof audit==='function'&&typeof update==='function','HOST_CONFIGURATION');
 // A successful claim changes controller state. Give upstream verification
 // time to complete without replaying the claim. Never extend a lease.
 const call=(action,body,expires)=>{
  const timeout=expires===undefined?60000:Math.min(60000,expires-now());
  need(Number.isSafeInteger(timeout)&&timeout>0,'HOST_MAINTENANCE_EXPIRED');
  return fetcher(baseUrl+action,{method:'POST',redirect:'error',signal:AbortSignal.timeout(timeout),headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});
 };
 const response=await call('claim',{name});if(response.status===204)return 3;need(response.status===200,'HOST_MAINTENANCE_CLAIM_FAILED');const claim=await response.json();need(validClaim(claim,name,now())||validUpdateClaim(claim,name,now())||validPremergeClaim(claim,name,now())||validStageClaim(claim,name,now()),'HOST_MAINTENANCE_SCOPE');
 if(['update','premerge','stage'].includes(claim.action))need(startupLock===true,'HOST_STARTUP_LOCK_REQUIRED');
 if(claim.action==='premerge')need(typeof premerge==='function','HOST_PREMERGE_CONFIGURATION');
 if(claim.action==='stage')need(typeof stage==='function','HOST_STAGE_CONFIGURATION');
 const readEvidence=async()=>{
  need(claim.action==='stage'&&claim.expires>now(),'HOST_STAGE_EXPIRED');
  const r=await call('evidence',{name,ticket:claim.ticket,nonce:claim.nonce},claim.expires);
  need(r.status===200,'HOST_STAGE_EVIDENCE_UNCONFIRMED');
  const body=await r.text();need(body.length<=40000,'HOST_STAGE_EVIDENCE_UNCONFIRMED');
  return JSON.parse(body);
 };
 const result=await (claim.action==='stage'?stage:claim.action==='premerge'?premerge:claim.action==='update'?update:audit)(claim,{root,now,readEvidence});const message={name,ticket:claim.ticket,nonce:claim.nonce,result};
 // An ambiguous response permits one identical receipt replay, never a second action.
 let receipt;try{receipt=await call('result',message,claim.expires)}catch{receipt=await call('result',message,claim.expires)}need(receipt.status===204,'HOST_MAINTENANCE_RESULT_UNCONFIRMED');return result.ok?0:1;
}

