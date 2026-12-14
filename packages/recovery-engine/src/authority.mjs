// Shared recovery admission policy. Pure preparation, never dispatches or writes
// credentials. The caller must independently authenticate the evidence sources.
import {createHash} from 'node:crypto';
const sha=/^[a-f0-9]{40}$/;
const hash=/^[a-f0-9]{64}$/;
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const phases=['independent','rebuttal','synthesis'];
const matrix=phases.flatMap(p=>(p==='synthesis'?['openai']:['openai','anthropic','gemini']).map(m=>p+':'+m));
const digest=x=>createHash('sha256').update(x).digest('hex');
const need=(x,code)=>{if(!x)throw Error(code)};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const scopeFields=['request_id','run_id','manifest_sha256','scenario_ticket','scenario_sha','account_sha256','execution'];
const match=(a,b,fields)=>!!a&&!!b&&fields.every(k=>a[k]===b[k]);
const present=v=>v!==null&&v!==undefined;

// Unknown evidence never becomes a negative observation. A verified result can
// be retained even when the provider is unavailable; no new model is selected.
export function classifyRecoverySlot(row,proof){
 if(!row||!proof)return 'hold-evidence';
 if(row.state==='validated')return row.verified===true&&row.source_verified===true&&row.hash_matches===true&&
   row.validation_state==='validated'&&row.result_attempt===row.attempt&&hash.test(row.content_sha256||'')&&
   row.computed_sha256===row.content_sha256&&(row.provider!=='openai'||row.current_account===true)?'preserve':'hold-result-integrity';
 if(proof.sourceCurrent!==true||proof.approvalCurrent!==true)return 'hold-source-approval';
 if(proof.usageAllowed!==true||proof.subscriptionVerified!==true)return 'hold-usage-auth';
 if(row.state==='submitted'||row.state==='validating')return hash.test(row.content_sha256||'')&&row.computed_sha256===row.content_sha256&&row.result_attempt===row.attempt?'revalidate-existing':'hold-result-integrity';
 if(proof.original==='verified-present')return 'recover-original';
 if(proof.original!=='verified-absent')return 'hold-original-unconfirmed';
 if(proof.remote!=='verified-absent'||proof.relay!=='verified-absent'||proof.dispatch!=='verified-absent'||proof.hostStopped!==true||proof.workflowTerminal!==true)return 'hold-execution-unconfirmed';
 if(row.state==='queued'&&row.attempt===0&&![row.content_sha256,row.computed_sha256,row.result_attempt,row.remote_launch_state,row.lease_expires_at].some(present))return 'resume-unstarted';
 // Attempted slots must use the existing provider-specific CAS/recovery adapter,
 // never the stage-resume path. Elapsed leases are not terminal proof.
 if(row.attempt>0&&proof.providerTerminal===true&&proof.leaseExpired===true&&proof.retryAuthorized===true&&proof.modelRetries===0&&['failed','dispatched','running','uncertain','queued'].includes(row.state)&&![row.content_sha256,row.computed_sha256,row.result_attempt].some(present))return 'provider-recovery-review';
 return 'hold-attempted';
}

export function prepareStageRenewal({key,approval,status,receipts,proofs,workflow,account,host,now=Date.now()},identity){
 need(identity&&Number.isSafeInteger(identity.repositoryId)&&identity.repositoryId>0&&Number.isSafeInteger(identity.ownerId)&&identity.ownerId>0,'TRUSTED_IDENTITY_REQUIRED');
 const g=key?.grant;
 need(g?.schema==='dosul.owner.l2.v1'&&g.execution==='local'&&uuid.test(g.request_id||'')&&uuid.test(g.scenario_ticket||'')&&/^l2-live-[a-z0-9:-]{1,144}$/.test(g.run_id||'')&&hash.test(g.manifest_sha256||'')&&sha.test(g.scenario_sha||'')&&hash.test(g.account_sha256||''),'GRANT_SCOPE');
 need(key.ticket===g.scenario_ticket&&key.scenario_sha===g.scenario_sha&&!g.resume_id&&!g.runtime_sha&&Number.isSafeInteger(g.expires_at)&&g.expires_at<=now,'GRANT_ALREADY_RENEWED_OR_ACTIVE');
 need(account===g.account_sha256,'ACCOUNT_MISMATCH');
 for(const [field,h] of [['local_token','local_token_sha256'],['remote_token','remote_token_sha256'],['executor_token','executor_sha256']])need(hash.test(key[field]||'')&&digest(key[field])===g[h],'CREDENTIAL_MISMATCH');
 need(match(g,approval,scopeFields)&&approval.schema==='dosul.recovery.approval.v1'&&uuid.test(approval.approval_id||'')&&![g.request_id,g.scenario_ticket].includes(approval.approval_id)&&sha.test(approval.runtime_sha||'')&&sha.test(approval.private_sha||'')&&Number.isSafeInteger(approval.expires)&&approval.expires>now+600000&&approval.expires<=now+3600000&&Number.isSafeInteger(approval.grant_expires)&&approval.grant_expires>=approval.expires&&approval.grant_expires<=now+86400000,'RECOVERY_APPROVAL_SCOPE');
 need(host?.verified===true&&/^[a-z0-9][a-z0-9-]{1,99}$/.test(host.name||'')&&Number.isSafeInteger(host.id)&&host.id>0&&host.stopped===true&&host.pins?.private===approval.private_sha&&host.pins?.public===approval.runtime_sha&&host.clean===true&&host.account===account&&host.name===approval.host_name&&host.id===approval.host_id,'HOST_UNVERIFIED');
 need(workflow?.status==='completed'&&workflow.conclusion==='failure'&&workflow.run_attempt===1&&workflow.event==='workflow_dispatch'&&workflow.head_branch==='main'&&workflow.path==='.github/workflows/l2-outbound.yml'&&['L2 approved batch','L2 analysis · '+g.scenario_ticket].includes(workflow.display_title)&&String(workflow.id)===approval.prior_run&&/^[1-9][0-9]{0,18}$/.test(approval.prior_run)&&workflow.repository?.id===identity.repositoryId&&workflow.actor?.id===identity.ownerId&&workflow.triggering_actor?.id===identity.ownerId&&workflow.head_sha===g.scenario_sha,'PRIOR_WORKFLOW_UNVERIFIED');
 need(status?.run_id===g.run_id&&status.request_id===g.request_id&&status.manifest_sha256===g.manifest_sha256&&status.l3_executed_by_request===false&&status.complete!==true&&['approved','running'].includes(status.run_state)&&Number.isInteger(status.phase_gate)&&status.phase_gate>=0&&status.phase_gate<=2&&Array.isArray(status.results)&&Array.isArray(receipts)&&Array.isArray(proofs),'LEDGER_SCOPE');
 const rows=new Map(),saved=new Map(),observations=new Map();
 for(const r of status.results){const slot=r.phase+':'+r.provider;need(matrix.includes(slot)&&!rows.has(slot)&&Number.isSafeInteger(r.attempt)&&r.attempt>=0,'LEDGER_SLOT');rows.set(slot,r)}
 for(const r of receipts){need(typeof r.assignment_id==='string'&&r.assignment_id.startsWith(g.run_id+':')&&matrix.includes(r.assignment_id.slice(g.run_id.length+1))&&!saved.has(r.assignment_id)&&r.attempt===1&&hash.test(r.content_sha256||''),'RECEIPT_SCOPE');saved.set(r.assignment_id,r)}
 for(const p of proofs){need(matrix.includes(p.slot)&&!observations.has(p.slot)&&match(g,p,['request_id','run_id','manifest_sha256','scenario_ticket'])&&p.prior_run===approval.prior_run&&hash.test(p.evidence_sha256||''),'EVIDENCE_SCOPE');observations.set(p.slot,p)}
 const keep=[],pending=[],gate=status.phase_gate;
 for(const slot of matrix){const phase=slot.split(':')[0],index=phases.indexOf(phase),row=rows.get(slot),id=g.run_id+':'+slot,receipt=saved.get(id),proof=observations.get(slot);
  if(index>gate){need(!receipt&&!proof&&(!row||(row.state==='queued'&&row.attempt===0&&![row.content_sha256,row.computed_sha256,row.result_attempt,row.lease_expires_at,row.remote_launch_state].some(present))),'FUTURE_PHASE_STARTED');continue}
  need(row&&proof&&proof.attempt===row.attempt,'EVIDENCE_MISSING');const action=classifyRecoverySlot(row,proof);
  if(action==='preserve'){need(status.reserved===true&&row.attempt===1&&receipt?.content_sha256===row.content_sha256&&proof.receiptVerified===true&&proof.receipt_sha256===row.content_sha256,'PRESERVED_RECEIPT_MISMATCH');keep.push({assignment_id:id,attempt:1,content_sha256:row.content_sha256});continue}
  need(index===gate&&!receipt&&action==='resume-unstarted'&&proof.attempt===0,'UNRESOLVED_'+action.toUpperCase().replaceAll('-','_'));pending.push(slot);
 }
 need(pending.length>0&&saved.size===keep.length&&same(approval.slots,pending)&&(status.reserved===true||(status.reserved===false&&gate===0&&status.run_state==='approved'&&!keep.length)),'RECOVERY_SLOT_APPROVAL_MISMATCH');
 const renewed={...g,expires_at:approval.grant_expires,runtime_sha:approval.runtime_sha,resume_id:approval.approval_id};
 const decision={approval_id:approval.approval_id,request_id:g.request_id,prior_run:approval.prior_run,target_sha:approval.runtime_sha,stopped:true,remote_reconciled:true,relay_reconciled:true,dispatch_reconciled:true,reconciliation_sha256:digest(JSON.stringify({approval,host,workflow:{id:workflow.id,head_sha:workflow.head_sha},proofs:matrix.filter(s=>observations.has(s)).map(s=>observations.get(s))})),slots:pending};
 // The original key stays unchanged. This is private in-memory output only;
 // stageDescriptor and stageReady still enforce separate admission and binding.
 return {key:{...key,scenario_sha:approval.runtime_sha,grant:renewed},status,receipts:keep,decision,options:{name:host.name,id:host.id,sha:approval.runtime_sha,ticket:key.ticket,expires:approval.expires,account},dispatchAllowed:false};
}
