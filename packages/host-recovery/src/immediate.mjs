// Reusable operator-triggered orchestration. No scheduler, tenant credentials,
// public HTTP endpoint, shell execution or model invocation. Deployment adapters
// must authenticate the operator and keep the original admission/lease authority.
import {validMaintenanceCommand} from './controller.mjs';

const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const operations=new Set(['maintenance','prepare','dispatch']);
const finalStates=new Set(['succeeded','failed','expired']);
const hostStates=new Set(['starting','running',...finalStates]);
const need=(x,label)=>{if(!x)throw Error(label)};
const held=()=>({state:'held',stopped:false,code:null});
const absent=()=>({state:'absent',stopped:false,code:null});
const safeCode=x=>typeof x==='string'&&/^[A-Z_]{3,64}$/.test(x)?x:null;
const canonical=x=>JSON.stringify(x);
export function validImmediateOperation(s){
 return !!s&&typeof s==='object'&&!Array.isArray(s)&&Object.keys(s).length===3&&
 Object.hasOwn(s,'schema')&&Object.hasOwn(s,'operation')&&Object.hasOwn(s,'ticket')&&
 s.schema==='scenario.immediate-operation.v1'&&operations.has(s.operation)&&uuid.test(s.ticket||'');
}
export function immediateInstanceId(scope){
 need(validImmediateOperation(scope),'IMMEDIATE_SCOPE');
 return 'immediate-'+scope.operation+'-'+scope.ticket;
}
// A durable step runner (e.g. Cloudflare Workflow) is injected. No mutation
// retries. Polling only observes a ticket; a failed start is not redispatched.
export async function runImmediateOperation(scope,step,ops,{maxPolls=140}={}){
 need(validImmediateOperation(scope)&&Number.isSafeInteger(maxPolls)&&maxPolls>=1&&maxPolls<=140,'IMMEDIATE_SCOPE');
 const act=(name,fn)=>step.do(name,{retries:{limit:0,delay:'1 second'},timeout:'3 minutes'},fn);
 const finish=v=>({ticket:scope.ticket,operation:scope.operation,...v});
 need(await act('read-exact-approval',()=>ops.approved(scope))===true,'IMMEDIATE_APPROVAL_HELD');
 if(scope.operation!=='maintenance'){
  const r=await act('execute-approved-'+scope.operation+'-once',()=>ops.execute(scope));
  return finish(r);
 }
 let v=await act('read-host-before-start',()=>ops.status(scope));
 if(v.stopped===true||v.state==='held')return finish(v);
 if(v.state==='absent'){
  let started;try{started=await act('start-approved-host-once',()=>ops.start(scope))}catch{}
  if(started?.stopped===true||started?.state==='held')return finish(started);
 }else need(hostStates.has(v.state),'IMMEDIATE_STATUS_HELD');
 for(let i=0;i<maxPolls;i++){
  v=await act('read-host-'+i,()=>ops.status(scope));
  if(v.stopped===true||v.state==='held')return finish(v);
  if(i+1<maxPolls)await step.sleep('host-readback-'+i,'15 seconds');
 }
 return finish({state:'unconfirmed',stopped:false,code:null});
}
// Trusted adapters provide the current exact approved command, operation
// validators, existing authenticated maintenance controller, durable receipt
// store and existing guarded recovery handlers. No tenant details here.
// Recovery handlers MUST enforce their own atomic approval-bound idempotency;
// the supplied recheck is not a substitute for admission or exclusive locks.
export function createImmediateOperations({readApproval,maintenance,saveClosed,prepare,dispatch,validatePrepare,validateDispatch,now=Date.now}){
 const validators={maintenance:validMaintenanceCommand,prepare:validatePrepare,dispatch:validateDispatch};
 const fresh=c=>Number.isSafeInteger(c.expires)&&c.expires>now()+30000&&c.expires<=now()+3600000;
 async function read(s){
  need(validImmediateOperation(s),'IMMEDIATE_SCOPE');
  const c=await readApproval(s.operation);
  const valid=validators[s.operation];
  if(!c||typeof valid!=='function'||valid(c)!==true||c[s.operation==='dispatch'?'id':'ticket']!==s.ticket)return null;
  return structuredClone(c);
 }
 async function call(s,action){
  const c=await read(s);
  if(!c||(action==='start'&&!fresh(c)))return held();
  const latest=await read(s);if(!latest||canonical(latest)!==canonical(c))return held();
  const r=await maintenance(action,c);
  if(r.status===404&&action==='status')return absent();
  if(r.status===202&&action==='start')return {state:'starting',stopped:false,code:null};
  if(r.status!==200)return held();
  const v=await r.json();
  need(v?.ticket===c.ticket&&v.name===c.name&&v.id===c.id&&v.privateSha===c.privateSha&&v.publicSha===c.publicSha&&hostStates.has(v.state)&&typeof v.stopped==='boolean'&&(!v.stopped||finalStates.has(v.state)),'IMMEDIATE_RECEIPT_SCOPE');
  // Full receipts stay in private storage; only redacted status is returned.
  if(v.stopped)await saveClosed(c,v);
  return {state:v.state,stopped:v.stopped,code:safeCode(v.result?.code)};
 }
 async function execute(s){
  const c=await read(s);if(!c||!fresh(c))return {state:'held'};
  const recheck=async()=>{const latest=await read(s);return !!latest&&fresh(latest)&&canonical(latest)===canonical(c)};
  if(!await recheck())return {state:'held'};
  if(s.operation==='prepare'){
   const v=await prepare(c,{recheck});
   return v?.ticket===s.ticket&&v.state==='prepared'?{state:'prepared',stagePending:v.stagePending===true}:{state:'held'};
  }
  if(s.operation==='dispatch'){
   const v=await dispatch(c,{recheck});
   return v?.id===s.ticket&&v.approvalId===c.approvalId&&['reserved','submitted','uncertain'].includes(v.state)?
    {state:v.state,run:/^[1-9][0-9]{0,18}$/.test(v.run||'')?v.run:null}:{state:'held'};
  }
  throw Error('IMMEDIATE_SCOPE');
 }
 return {approved:async s=>!!await read(s),status:s=>call(s,'status'),start:s=>call(s,'start'),execute};
}
