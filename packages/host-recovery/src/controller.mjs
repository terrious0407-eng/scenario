// Dedicated remote maintenance lease: read-only audit or protected pin update.
// Host claim/result use the existing release-host credential. Update approval
// is independently verified by the protected release service. No shell endpoint.
export const maintenanceKind='host-maintenance';
export const maintenancePending='host-maintenance/pending-v1';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const sha=/^[a-f0-9]{40}$/;
const hash=/^[a-f0-9]{64}$/;
const host=/^[a-z0-9][a-z0-9-]{1,99}$/;
const run=/^[1-9][0-9]{0,18}$/;
const codes=new Set(['AUDIT_VERIFIED','PINS_UNVERIFIED','CHECKOUT_UNVERIFIED','SUBSCRIPTION_UNVERIFIED','GRANT_UNVERIFIED','HOST_AUDIT_FAILED']);
const reply=(n,body)=>body===undefined?new Response(null,{status:n,headers:{'Cache-Control':'no-store'}}):Response.json(body,{status:n,headers:{'Cache-Control':'no-store'}});
const exact=(o,fields)=>!!o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===fields.length&&fields.every(k=>Object.hasOwn(o,k));
const subjectFields=['ticket','prior_run','prior_sha','request_id','run_id','manifest_sha256'];
const subjectValid=s=>exact(s,subjectFields)&&uuid.test(s.ticket||'')&&run.test(s.prior_run||'')&&sha.test(s.prior_sha||'')&&uuid.test(s.request_id||'')&&/^l2-live-[a-z0-9:-]{1,144}$/.test(s.run_id||'')&&hash.test(s.manifest_sha256||'');
const updateFields=['pr','previousPrivateSha','previousPublicSha','tree'];
const isUpdate=s=>s?.action==='update';
const isPremerge=s=>s?.action==='premerge';
const isStage=s=>s?.action==='stage';
const privileged=s=>isUpdate(s)||isPremerge(s)||isStage(s);
function stageShape(s){return exact(s,['schema','ticket','approval_id','request_id','run_id','manifest_sha256','prior_sha','runtime_sha','private_sha','prior_run','host_name','host_id','expires','evidence_sha256'])&&s.schema==='dosul.recovery.stage-command.v1'&&['ticket','approval_id','request_id'].every(k=>uuid.test(s[k]||''))&&new Set([s.ticket,s.approval_id,s.request_id]).size===3&&/^l2-live-[a-z0-9:-]{1,144}$/.test(s.run_id||'')&&hash.test(s.manifest_sha256||'')&&hash.test(s.evidence_sha256||'')&&['prior_sha','runtime_sha','private_sha'].every(k=>sha.test(s[k]||''))&&/^[1-9][0-9]{0,18}$/.test(s.prior_run||'')&&host.test(s.host_name||'')&&Number.isSafeInteger(s.host_id)&&s.host_id>0&&Number.isSafeInteger(s.expires);}
function validStage(s){return exact(s,['schema','action','ticket','name','id','privateSha','publicSha','expires','stage','auditTicket'])&&s.schema==='dosul.scenario.host-maintenance.v1'&&uuid.test(s.ticket||'')&&uuid.test(s.auditTicket||'')&&stageShape(s.stage)&&new Set([s.ticket,s.auditTicket,s.stage.ticket,s.stage.approval_id,s.stage.request_id]).size===5&&s.name===s.stage.host_name&&s.id===s.stage.host_id&&s.privateSha===s.stage.private_sha&&s.publicSha===s.stage.runtime_sha&&s.expires===s.stage.expires;}
const premergeFields=[...updateFields,'baseSha','testedSha'];
const fields=s=>isStage(s)?['stage','auditTicket']:isPremerge(s)?premergeFields:updateFields;
const reserveMs=s=>isStage(s)?25*60000:isPremerge(s)?25*60000:300000;
function validPremerge(s){return exact(s,['schema','action','ticket','name','id','privateSha','publicSha','expires',...premergeFields])&&s.schema==='dosul.scenario.host-maintenance.v1'&&uuid.test(s.ticket||'')&&host.test(s.name||'')&&Number.isSafeInteger(s.id)&&s.id>0&&Number.isSafeInteger(s.expires)&&/^[1-9][0-9]{0,8}$/.test(s.pr||'')&&['privateSha','publicSha','previousPrivateSha','previousPublicSha','tree','baseSha','testedSha'].every(k=>sha.test(s[k]||''))&&new Set([s.privateSha,s.baseSha,s.testedSha]).size===3;}
function validUpdate(s){return exact(s,['schema','action','ticket','name','id','privateSha','publicSha','expires',...updateFields])&&s.schema==='dosul.scenario.host-maintenance.v1'&&s.action==='update'&&uuid.test(s.ticket||'')&&host.test(s.name||'')&&Number.isSafeInteger(s.id)&&s.id>0&&Number.isSafeInteger(s.expires)&&/^[1-9][0-9]{0,8}$/.test(s.pr||'')&&['privateSha','publicSha','previousPrivateSha','previousPublicSha','tree'].every(k=>sha.test(s[k]||''))&&(s.privateSha!==s.previousPrivateSha||s.publicSha!==s.previousPublicSha)}
const updateMeta=s=>privileged(s)?{action:s.action,...Object.fromEntries(fields(s).map(k=>[k,s[k]]))}:{};
const commandOf=l=>({schema:'dosul.scenario.host-maintenance.v1',ticket:l.ticket,name:l.name,id:l.id,privateSha:l.privateSha,publicSha:l.sha,expires:l.approvalExpires,...updateMeta(l)});
export function validMaintenanceCommand(s){
 if(isStage(s))return validStage(s);
 if(isPremerge(s))return validPremerge(s);
 if(isUpdate(s))return validUpdate(s);
 return exact(s,['schema','action','ticket','name','id','privateSha','publicSha','expires','subjects'])&&s.schema==='dosul.scenario.host-maintenance.v1'&&s.action==='audit'&&uuid.test(s.ticket||'')&&host.test(s.name||'')&&Number.isSafeInteger(s.id)&&s.id>0&&sha.test(s.privateSha||'')&&sha.test(s.publicSha||'')&&Number.isSafeInteger(s.expires)&&Array.isArray(s.subjects)&&s.subjects.length>=1&&s.subjects.length<=10&&s.subjects.every(subjectValid)&&new Set(s.subjects.map(x=>x.ticket)).size===s.subjects.length&&new Set(s.subjects.map(x=>x.run_id)).size===s.subjects.length&&!s.subjects.some(x=>x.ticket===s.ticket||x.request_id===s.ticket);
}
const scope=(l,s)=>l?.kind===maintenanceKind&&l.ticket===s.ticket&&l.name===s.name&&l.id===s.id&&l.privateSha===s.privateSha&&l.sha===s.publicSha&&l.approvalExpires===s.expires&&(l.action??'audit')===s.action&&(privileged(s)?fields(s).every(k=>JSON.stringify(l[k])===JSON.stringify(s[k])):JSON.stringify(l.subjects)===JSON.stringify(s.subjects));
const live=(l,now)=>!l.stopping&&(l.state==='starting'?l.claimBy:l.expires)>now;
const output=l=>({kind:maintenanceKind,ticket:l.ticket,name:l.name,id:l.id,privateSha:l.privateSha,publicSha:l.sha,state:l.state,result:l.result??null,prior:l.prior??null,stopped:l.stopped===true,...updateMeta(l)});
export function maintenanceClosed(l){return {...output(l),kind:maintenanceKind,sha:l.sha,run:l.run,approvalExpires:l.approvalExpires,subjects:l.subjects,stopped:true}}
// Audit receipts have a strict allowlist. No prompts, account tokens, logs,
// arbitrary filesystem paths, error text, or raw analysis may be returned.
const grantFields=['request_id','run_id','manifest_sha256','scenario_ticket','scenario_sha','account_sha256','local_token_sha256','remote_token_sha256','executor_sha256','expires_at','execution','schema'];
function validGrant(g,s){return exact(g,grantFields)&&g.schema==='dosul.owner.l2.v1'&&g.execution==='local'&&g.request_id===s.request_id&&g.run_id===s.run_id&&g.manifest_sha256===s.manifest_sha256&&g.scenario_ticket===s.ticket&&g.scenario_sha===s.prior_sha&&['account_sha256','local_token_sha256','remote_token_sha256','executor_sha256'].every(k=>hash.test(g[k]||''))&&Number.isSafeInteger(g.expires_at)}
function validReport(result,l){
 if(isStage(l))return exact(result,['ok','code','stageResult'])&&typeof result.ok==='boolean'&&(result.ok?result.code==='STAGE_VERIFIED'&&exact(result.stageResult,['schema','approval_id','evidence_sha256','bundle','dispatchAllowed'])&&result.stageResult.schema==='dosul.recovery.stage-result.v1'&&result.stageResult.approval_id===l.stage.approval_id&&result.stageResult.evidence_sha256===l.stage.evidence_sha256&&result.stageResult.dispatchAllowed===false:result.code==='STAGE_HELD'&&result.stageResult===null);
 if(isPremerge(l))return exact(result,['ok','code','run','sourceTicket'])&&typeof result.ok==='boolean'&&(result.ok?result.code==='PREMERGE_VERIFIED'&&run.test(result.run||'')&&uuid.test(result.sourceTicket||'')&&result.sourceTicket!==l.ticket:result.code==='PREMERGE_HELD'&&result.run===null&&result.sourceTicket===null);
 if(isUpdate(l)){
  if(!exact(result,['ok','code','pins','rolledBack'])||typeof result.ok!=='boolean'||typeof result.rolledBack!=='boolean')return false;
  if(result.ok)return result.code==='UPDATE_VERIFIED'&&result.rolledBack===false&&exact(result.pins,['private','public'])&&result.pins.private===l.privateSha&&result.pins.public===l.sha;
  return result.pins===null&&((result.code==='UPDATE_ROLLED_BACK'&&result.rolledBack===true)||(["UPDATE_PREFLIGHT_UNVERIFIED","UPDATE_ROLLBACK_UNCONFIRMED","UPDATE_CHECK_SCOPE","UPDATE_CHECK_DIRECTORY","UPDATE_CHECK_JOURNAL_PENDING","UPDATE_CHECK_PRIVATE_CHECKOUT","UPDATE_CHECK_PUBLIC_CHECKOUT","UPDATE_CHECK_PIN","UPDATE_CHECK_HOOKS","UPDATE_CHECK_PRIVATE_TARGET","UPDATE_CHECK_PUBLIC_TARGET","UPDATE_CHECK_TREE","UPDATE_CHECK_NEW_HOOKS","UPDATE_CHECK_RUNTIME","UPDATE_CHECK_ACCOUNT","UPDATE_CHECK_DEADLINE","UPDATE_CHECK_JOURNAL_WRITE","UPDATE_CHECK_ENV","UPDATE_CHECK_PYTHON","UPDATE_CHECK_ANTIGRAVITY","UPDATE_CHECK_PILOT","UPDATE_CHECK_CODEX"].includes(result.code)&&result.rolledBack===false));
 }
 if(!exact(result,['ok','code','pins','clean','accountVerified','subjects'])||typeof result.ok!=='boolean'||!codes.has(result.code)||result.ok!==(result.code==='AUDIT_VERIFIED')||!exact(result.pins,['private','public'])||![result.pins.private,result.pins.public].every(s=>s===null||sha.test(s))||typeof result.clean!=='boolean'||typeof result.accountVerified!=='boolean'||!Array.isArray(result.subjects)||result.subjects.length>l.subjects.length)return false;
 if(!result.ok)return result.subjects.length===0;
 if(result.pins.private!==l.privateSha||result.pins.public!==l.sha||!result.clean||!result.accountVerified||result.subjects.length!==l.subjects.length)return false;
 return result.subjects.every((r,i)=>exact(r,['ticket','grant','credentialHashesMatch','accountMatches','localReceipts'])&&r.ticket===l.subjects[i].ticket&&validGrant(r.grant,l.subjects[i])&&r.credentialHashesMatch===true&&r.accountMatches===true&&Array.isArray(r.localReceipts)&&r.localReceipts.length<=7&&new Set(r.localReceipts.map(x=>x.assignment_id)).size===r.localReceipts.length&&r.localReceipts.every(x=>exact(x,['assignment_id','attempt','content_sha256'])&&x.attempt===1&&hash.test(x.content_sha256||'')&&['independent:openai','independent:anthropic','independent:gemini','rebuttal:openai','rebuttal:anthropic','rebuttal:gemini','synthesis:openai'].some(k=>x.assignment_id===r.grant.run_id+':'+k)));
}
export async function hostMaintenance(store,path,s,{lookup,matches,start,verifyUpdate=async()=>false,verifyPremerge=async()=>false,verifyStage=async()=>false,readStageEvidence=async()=>null,now=Date.now,nonce=()=>crypto.randomUUID()}={}){
 if(path==='claim'){
  if(!exact(s,['name'])||!host.test(s.name||''))return reply(400);
  const snapshot=await store.get('codespaceLease');
  if(snapshot?.kind===maintenanceKind&&privileged(snapshot)){
   if(snapshot.name!==s.name||snapshot.state!=='starting'||!live(snapshot,now()))return reply(409);
   const command=commandOf(snapshot);
   if(await (isStage(command)?verifyStage(command):isPremerge(command)?verifyPremerge(command):verifyUpdate(command))!==true)return reply(403);
   return store.transaction(async tx=>{const l=await tx.get('codespaceLease');if(!scope(l,command)||l.state!=='starting'||!live(l,now())||l.expires<=now()+30000)return reply(409);
    const next={...l,state:'running',nonce:nonce()};await tx.put('codespaceLease',next);await tx.setAlarm(next.expires);
    return reply(200,{ticket:l.ticket,name:l.name,privateSha:l.privateSha,publicSha:l.sha,nonce:next.nonce,expires:l.expires,...updateMeta(l)});
   });
  }
  return store.transaction(async tx=>{const l=await tx.get('codespaceLease');if(l?.kind!==maintenanceKind)return reply(204);if(privileged(l)||l.name!==s.name||l.state!=='starting'||!live(l,now()))return reply(409);
   const prior=[];for(const sub of l.subjects){const r=await tx.get('used/'+sub.ticket);prior.push({ticket:sub.ticket,stopped:r?.stopped===true&&r.run===sub.prior_run&&r.sha===sub.prior_sha})}
   const next={...l,state:'running',nonce:nonce(),prior};await tx.put('codespaceLease',next);await tx.setAlarm(next.expires);return reply(200,{ticket:l.ticket,name:l.name,privateSha:l.privateSha,publicSha:l.sha,subjects:l.subjects,prior,nonce:next.nonce,expires:l.expires,action:'audit'});});
 }
 if(path==='evidence'){
  if(!exact(s,['name','ticket','nonce'])||!host.test(s.name||'')||!uuid.test(s.ticket||'')||!uuid.test(s.nonce||''))return reply(400);
  const l=await store.get('codespaceLease');
  if(l?.kind!==maintenanceKind||!isStage(l)||l.state!=='running'||l.name!==s.name||l.ticket!==s.ticket||l.nonce!==s.nonce||!live(l,now()))return reply(403);
  const command=commandOf(l);const evidence=await readStageEvidence(command);
  const after=await store.get('codespaceLease');
  if(!scope(after,command)||after.state!=='running'||after.nonce!==s.nonce||!live(after,now())||!evidence||typeof evidence!=='object'||JSON.stringify(evidence).length>40000)return reply(403);
  return reply(200,evidence);
 }
 if(path==='result'){
  if(!exact(s,['name','ticket','nonce','result'])||!host.test(s.name||'')||!uuid.test(s.ticket||'')||!uuid.test(s.nonce||''))return reply(400);
  const snapshot=await store.get('codespaceLease');
  if(snapshot?.kind!==maintenanceKind||snapshot.name!==s.name||snapshot.ticket!==s.ticket||snapshot.nonce!==s.nonce||!live(snapshot,now()))return reply(403);
  if(!validReport(s.result,snapshot))return reply(400);
  if(isPremerge(snapshot)&&s.result.ok&&!snapshot.result&&await verifyPremerge(commandOf(snapshot),s.result)!==true)return reply(403);
  if(isStage(snapshot)&&s.result.ok&&!snapshot.result&&await verifyStage(commandOf(snapshot),s.result.stageResult)!==true)return reply(403);
  return store.transaction(async tx=>{const l=await tx.get('codespaceLease');if(l?.kind!==maintenanceKind||l.name!==s.name||l.ticket!==s.ticket||l.nonce!==s.nonce||!live(l,now()))return reply(403);
   if(!validReport(s.result,l))return reply(400);if(l.result)return reply(JSON.stringify(l.result)===JSON.stringify(s.result)?204:409);if(l.state!=='running'||(isPremerge(snapshot)||isStage(snapshot))&&!scope(l,commandOf(snapshot)))return reply(409);
   const next={...l,result:s.result,state:s.result.ok?'succeeded':'failed',expires:Math.min(l.expires,now()+60000)};await tx.put('codespaceLease',next);await tx.setAlarm(next.expires);return reply(204);});
 }
 if(!validMaintenanceCommand(s))return reply(400);
 const old=await store.get('maintenance-used/'+s.ticket),active=await store.get('codespaceLease');
 if(old)return scope(old,s)&&old.stopped===true?reply(200,output(old)):reply(409);
 if(path==='status')return scope(active,s)?reply(200,output(active)):reply(404);
 if(path!=='start')return reply(404);
 if(active||s.expires<=now()+reserveMs(s)||s.expires>now()+3600000)return reply(409);
 if(privileged(s)&&await (isStage(s)?verifyStage(s):isPremerge(s)?verifyPremerge(s):verifyUpdate(s))!==true)return reply(403);
 const cs=await lookup(s.name);if(!matches(cs,s)||cs.state!=='Shutdown')return reply(409);
 const claimed=await store.transaction(async tx=>{if(await tx.get('codespaceLease')||await tx.get('maintenance-used/'+s.ticket)||s.expires<=now()+reserveMs(s))return false;
  const l={kind:maintenanceKind,ticket:s.ticket,run:s.ticket,sha:s.publicSha,privateSha:s.privateSha,name:s.name,id:s.id,subjects:s.subjects??[],...updateMeta(s),approvalExpires:s.expires,since:now(),claimBy:Math.min(s.expires,now()+240000),expires:Math.min(s.expires,now()+((isStage(s)||isPremerge(s))?24:10)*60000),state:'starting'};
  await tx.put('codespaceLease',l);await tx.setAlarm(l.claimBy);return true;});
 if(!claimed)return reply(409);
 // A lost start response is ambiguous. The shared watchdog retains the lease;
 // no second start is sent. Same ticket cannot be reissued after shutdown.
 await start(s.name);return reply(202);
}
export async function scheduledMaintenance(env,now=Date.now()){
 const raw=await env.APPROVAL_INBOX.get(maintenancePending);if(!raw||raw.length>12000)return 'idle';let s;try{s=JSON.parse(raw)}catch{return 'held-invalid'}
 if(!validMaintenanceCommand(s))return 'held-invalid';const stub=env.RECEIPTS.get(env.RECEIPTS.idFromName('analysis-codespace-controller'));
 const call=action=>stub.fetch('https://receipt.internal/maintenance-host/'+action,{method:'POST',body:JSON.stringify(s)});
 const current=await call('status');
 if(current.status===200){const state=await current.json();await env.APPROVAL_INBOX.put('host-maintenance/receipt/'+s.ticket,JSON.stringify(state),{expirationTtl:172800});return state.stopped?'closed':'active'}
 if(current.status!==404||s.expires<=now+reserveMs(s)||s.expires>now+3600000)return 'held';
 const started=await call('start');return started.status===202?'started':started.status===200?'closed':'held';
}
