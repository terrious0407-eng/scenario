// Owner-run premerge verification. No merge, deployment, model invocation or credential export.
import {randomUUID} from 'node:crypto';
const sha=/^[a-f0-9]{40}$/,num=/^[1-9][0-9]{0,18}$/,name=/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const check=(value,code)=>{if(!value)throw Error(code)};
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const workflow='/.github/workflows/protected-source.yml';
const statusContext='Scenario / Verify sources';
function validate(c){
 check(c&&name.test(c.privateRepo)&&name.test(c.publicRepo)&&c.privateRepo!==c.publicRepo&&num.test(String(c.pr))&&sha.test(c.expectedHead)&&sha.test(c.expectedPublic)&&[c.ownerId,c.privateRepoId,c.publicRepoId].every(x=>Number.isSafeInteger(x)&&x>0)&&c.privateRepoId!==c.publicRepoId,'PREMERGE_CONFIGURATION');
 const exactScope=['expectedBase','expectedTested','expectedTree'];
 if(exactScope.some(k=>c[k]!==undefined))check(exactScope.every(k=>sha.test(c[k]??''))&&new Set([c.expectedBase,c.expectedHead,c.expectedTested]).size===3,'PREMERGE_EXACT_SCOPE');
 return Object.freeze({...c,pr:String(c.pr)});
}
export function createPremergeVerifier(configuration,ops){
 const c=validate(configuration);
 const get=(repo,path)=>ops.get('/repos/'+repo+path);
 const privateGet=path=>get(c.privateRepo,path),publicGet=path=>get(c.publicRepo,path);
 const publicPost=(path,body)=>ops.post('/repos/'+c.publicRepo+path,body);
 const privatePost=(path,body)=>ops.post('/repos/'+c.privateRepo+path,body);
 async function inspect(){
  const [user,p,privateMain,publicMain,prRepo,pubRepo]=await Promise.all([
   ops.get('/user'),privateGet('/pulls/'+c.pr),privateGet('/git/ref/heads/main'),publicGet('/git/ref/heads/main'),ops.get('/repos/'+c.privateRepo),ops.get('/repos/'+c.publicRepo)]);
  check(user?.id===c.ownerId&&prRepo?.id===c.privateRepoId&&pubRepo?.id===c.publicRepoId&&prRepo.private===true&&pubRepo.private===false&&prRepo.owner?.id===c.ownerId&&pubRepo.owner?.id===c.ownerId,'PREMERGE_OWNER_IDENTITY');
  const main=privateMain?.object?.sha,head=p?.head?.sha;
  check(p?.state==='open'&&p.merged===false&&p.base?.ref==='main'&&p.base?.repo?.id===c.privateRepoId&&p.head?.repo?.id===c.privateRepoId&&head===c.expectedHead&&p.base?.sha===main&&sha.test(main??'')&&publicMain?.object?.sha===c.expectedPublic,'PREMERGE_SOURCE_CHANGED');
  // Current REST versions omit merge_commit_sha from the pull response.
  const mergeRef=await privateGet('/git/ref/pull/'+c.pr+'/merge');
  const tested=mergeRef?.object?.sha;
  check(mergeRef?.ref==='refs/pull/'+c.pr+'/merge'&&mergeRef.object?.type==='commit'&&sha.test(tested??''),'PREMERGE_MERGE_REF_UNVERIFIED');
  check(p.merge_commit_sha==null||p.merge_commit_sha===tested,'PREMERGE_SOURCE_CHANGED');
  const merge=await privateGet('/git/commits/'+tested);
  check(merge?.sha===tested&&sha.test(merge.tree?.sha??'')&&eq(merge.parents?.map(x=>x.sha),[main,head]),'PREMERGE_TREE_UNVERIFIED');
  if(c.expectedBase!==undefined)check(main===c.expectedBase&&tested===c.expectedTested&&merge.tree.sha===c.expectedTree,'PREMERGE_SCOPE_CHANGED');
  return {main,head,tested,tree:merge.tree.sha,publicSha:c.expectedPublic,pr:c.pr};
 }
 const listRuns=async()=>{const data=await publicGet('/actions/workflows/protected-source.yml/runs?event=workflow_dispatch&branch=main&per_page=100');check(Array.isArray(data?.workflow_runs)&&Number.isSafeInteger(data.total_count),'PREMERGE_RUN_LIST');return data.workflow_runs};
 const context=run=>'scenario/source/'+run+'/verify';
 const title=ticket=>'Source verify · '+ticket;
 const validRun=(r,ticket,allowQueued=false)=>r&&num.test(String(r.id))&&r.repository?.id===c.publicRepoId&&r.actor?.id===c.ownerId&&r.triggering_actor?.id===c.ownerId&&r.run_attempt===1&&r.event==='workflow_dispatch'&&r.head_branch==='main'&&r.path===workflow.slice(1)&&r.head_sha===c.expectedPublic&&r.display_title===title(ticket)&&(r.status==='in_progress'||allowQueued&&r.status==='queued');
 async function statusRows(repo,commit){
  const rows=await get(repo,'/commits/'+commit+'/statuses?per_page=100&page=1');
  check(Array.isArray(rows),'PREMERGE_STATUS_UNAVAILABLE');return rows;
 }
 async function active(run,ticket){
  const data=await publicGet('/actions/runs/'+run);
  check(String(data?.id)===run&&validRun(data,ticket),'PREMERGE_RUN_CHANGED');
 }
 async function execute(){
  const scope=await inspect();
  // All private Git acquisition and the trusted CI script comparison precede dispatch.
  const prepared=await ops.prepareSource(scope);
  check(prepared?.tested===scope.tested&&prepared.tree===scope.tree,'PREMERGE_ARCHIVE_MISMATCH');
  check(eq(await inspect(),scope),'PREMERGE_SOURCE_CHANGED');
  const runs=await listRuns();
  check(!runs.some(x=>x.status!=='completed'&&(/^Source (verify|release) · /).test(x.display_title??'')),'PREMERGE_OTHER_SOURCE_RUN_ACTIVE');
  const ticket=ops.newTicket?.()??randomUUID();
  check(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(ticket),'PREMERGE_TICKET');
  // No retry after an uncertain dispatch. Record the ticket before sending.
  await ops.note({stage:'dispatch',ticket,scope});
  await publicPost('/actions/workflows/protected-source.yml/dispatches',{ref:'main',inputs:{operation:'verify',ticket}});
  let run;
  for(let i=0;i<24;i++){
   const found=(await listRuns()).filter(r=>r.display_title===title(ticket));
   check(found.length<=1,'PREMERGE_DUPLICATE_RUN');
   if(found.length){check(validRun(found[0],ticket,true),'PREMERGE_RUN_CHANGED');if(found[0].status==='in_progress'){run=String(found[0].id);break}}
   await ops.sleep(5000);
  }
  check(run,'PREMERGE_RUN_UNAVAILABLE');
  await ops.note({stage:'run',ticket,run,scope});
  await active(run,ticket);
  check(eq(await inspect(),scope),'PREMERGE_SOURCE_CHANGED');
  const url='https://github.com/'+c.publicRepo+'/actions/runs/'+run;
  const body=(context,state,description)=>({context,state,description,target_url:url});
  const ctx=context(run);
  check(!(await statusRows(c.publicRepo,scope.publicSha)).some(x=>x.context===ctx),'PREMERGE_ALREADY_CLAIMED');
  // The existing owner-issued receipt contract is unchanged.
  await publicPost('/statuses/'+scope.publicSha,body(ctx,'pending',ticket));
  let pending=false;
  try{
   await privatePost('/statuses/'+scope.tested,body(statusContext,'pending','Scenario exact source verification'));pending=true;
   await ops.runCI(prepared);
   await active(run,ticket);check(eq(await inspect(),scope),'PREMERGE_SOURCE_CHANGED');
   const [p,s]=await Promise.all([statusRows(c.publicRepo,scope.publicSha),statusRows(c.privateRepo,scope.tested)]);
   check(p.find(x=>x.context===ctx)?.state==='pending'&&p.find(x=>x.context===ctx)?.creator?.id===c.ownerId&&p.find(x=>x.context===ctx)?.target_url===url&&s.find(x=>x.context===statusContext)?.state==='pending'&&s.find(x=>x.context===statusContext)?.creator?.id===c.ownerId&&s.find(x=>x.context===statusContext)?.target_url===url,'PREMERGE_RECEIPT_CONFLICT');
   await privatePost('/statuses/'+scope.tested,body(statusContext,'success','Scenario exact source verification passed'));
   await privatePost('/statuses/'+scope.head,body(statusContext,'success','Verified merge '+scope.tested));
   await active(run,ticket);check(eq(await inspect(),scope),'PREMERGE_SOURCE_CHANGED');
   await publicPost('/statuses/'+scope.publicSha,body(ctx,'success',ticket));
   await ops.note({stage:'verified',ticket,run,scope});
   return {verified:true,run,ticket,scope};
  }catch(error){
   // Fail only a still-active, still-pending receipt issued by this run. Do not overwrite a successful/foreign receipt or retry CI.
   try{
    await active(run,ticket);
    const p=(await statusRows(c.publicRepo,scope.publicSha)).find(x=>x.context===ctx);
    if(p?.state==='pending'&&p.creator?.id===c.ownerId&&p.target_url===url)await publicPost('/statuses/'+scope.publicSha,body(ctx,'failure',ticket));
    if(pending){const s=(await statusRows(c.privateRepo,scope.tested)).find(x=>x.context===statusContext);if(s?.state==='pending'&&s.creator?.id===c.ownerId&&s.target_url===url)await privatePost('/statuses/'+scope.tested,body(statusContext,'failure','Scenario exact source verification failed'))}
   }catch{}
   throw error;
  }
 }
 return {inspect,execute};
}
