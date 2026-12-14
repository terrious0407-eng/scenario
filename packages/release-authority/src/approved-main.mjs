import assert from 'node:assert/strict';
export function releaseConfig(input){
 const {privateRepo:repo,publicRepo:pub,ownerId,privateRepoId,publicRepoId}=input??{};
 assert.ok([repo,pub].every(x=>typeof x==='string'&&/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(x))&&repo!==pub&&[ownerId,privateRepoId,publicRepoId].every(x=>Number.isSafeInteger(x)&&x>0)&&privateRepoId!==publicRepoId,'TRUSTED_RELEASE_CONFIGURATION_REQUIRED');
 return Object.freeze({repo,pub,ownerId,privateRepoId,publicRepoId});
}
export function createApprovedMainVerifier(input){
 const {repo,pub,ownerId,privateRepoId,publicRepoId}=releaseConfig(input);
 const url='https://github.com/'+pub+'/actions/runs/';
 assert.ok(Array.isArray(input.controllerPaths)&&input.controllerPaths.length>0&&new Set(input.controllerPaths).size===input.controllerPaths.length&&input.controllerPaths.every(p=>typeof p==='string'&&p.split('/').every(x=>/^[A-Za-z0-9_.-]+$/.test(x)&&x!=='.'&&x!=='..')),'CONTROLLER_PATH_CONFIGURATION');
 const controllerPaths=Object.freeze([...input.controllerPaths]);
const sha=/^[a-f0-9]{40}$/;
async function status(get,commit,context){
 for(let page=1;;page++){
  const rows=await get(repo,'/commits/'+commit+'/statuses?per_page=100&page='+page);
  assert.ok(Array.isArray(rows));const found=rows.find(r=>r.context===context);
  if(found||rows.length<100)return found;
 }
}
async function verifyApprovedMain(s,get){
 assert.match(s.pr,/^[1-9][0-9]{0,8}$/);assert.match(s.sha,sha);assert.match(s.publicSha,sha);
 const [p,main,publicMain]=await Promise.all([get(repo,'/pulls/'+s.pr),get(repo,'/git/ref/heads/main'),get(pub,'/git/ref/heads/main')]);
 assert.ok(p.merged===true&&p.merged_by?.id===ownerId&&p.merge_commit_sha===s.sha&&p.base?.ref==='main'&&p.base?.repo?.id===privateRepoId&&p.head?.repo?.id===privateRepoId&&main.object.sha===s.sha&&publicMain.object.sha===s.publicSha);
 const head=p.head.sha;assert.match(head,sha);
 const verified=await status(get,head,'Scenario / Verify sources');
 const tested=verified?.description?.match(/^Verified merge ([a-f0-9]{40})$/)?.[1];
 const prior=verified?.target_url?.startsWith(url)?verified.target_url.slice(url.length):'';
 assert.ok(verified?.state==='success'&&verified.creator?.id===ownerId&&tested&&/^[1-9][0-9]{0,18}$/.test(prior));
 const [run,jobs,t,m]=await Promise.all([get(pub,'/actions/runs/'+prior),get(pub,'/actions/runs/'+prior+'/attempts/1/jobs'),get(repo,'/git/commits/'+tested),get(repo,'/git/commits/'+s.sha)]);
 assert.ok(String(run.id)===prior&&run.repository?.id===publicRepoId&&run.actor?.id===ownerId&&run.triggering_actor?.id===ownerId&&run.run_attempt===1&&run.event==='workflow_dispatch'&&run.head_branch==='main'&&run.path==='.github/workflows/protected-source.yml'&&run.display_title?.startsWith('Source verify · ')&&run.status==='completed'&&run.conclusion==='success'&&jobs.jobs.some(j=>j.name==='verify'&&j.conclusion==='success'));
 assert.ok(t.sha===tested&&m.sha===s.sha&&t.parents?.length===2&&t.parents[1].sha===head&&m.parents?.[0]?.sha===t.parents[0].sha&&t.tree?.sha===m.tree?.sha&&sha.test(t.tree?.sha??''));
 return {head,tested,prior};
}
// Host update must use an owner-tested, merged source and the exact public
// runtime used by that verification. A passing build from another public SHA
// or a different private tree never authorizes an installed runtime change.
async function verifyHostUpdateSource(s,get){
 assert.match(s.tree??'',sha,'HOST_UPDATE_TREE_REQUIRED');
 const {prior}=await verifyApprovedMain(s,get);
 const [run,commit]=await Promise.all([get(pub,'/actions/runs/'+prior),get(repo,'/git/commits/'+s.sha)]);
 assert.ok(run.head_sha===s.publicSha&&String(run.id)===prior&&run.status==='completed'&&run.conclusion==='success','HOST_UPDATE_PUBLIC_SOURCE_MISMATCH');
 assert.ok(commit.sha===s.sha&&commit.tree?.sha===s.tree,'HOST_UPDATE_TREE_MISMATCH');
 return true;
}
async function verifyReleaseClaim(s,get){
 const grant=await status(get,s.sha,'Scenario / Release claim/'+s.run);
 assert.ok(grant?.state==='pending'&&grant.creator?.id===ownerId&&grant.target_url===url+s.run&&/^[a-f0-9]{64}$/.test(grant.description??''),'RELEASE_CLAIM_REQUIRED');
 return grant;
}
// The deployed controller is compiled code. Never silently use an older release
// implementation when a candidate changes any component of the protected path.
async function verifyControllerCode(s,get,pinned){
 assert.match(pinned??'',sha,'RELEASE_CONTROLLER_PIN_REQUIRED');
 const tree=async commit=>{const c=await get(repo,'/git/commits/'+commit);assert.equal(c.sha,commit);assert.match(c.tree?.sha??'',sha);const t=await get(repo,'/git/trees/'+c.tree.sha+'?recursive=1');assert.equal(t.sha,c.tree.sha);assert.equal(t.truncated,false);return new Map(t.tree.filter(x=>x.type==='blob').map(x=>[x.path,x.sha]));};
 const [a,b]=await Promise.all([tree(pinned),tree(s.sha)]);
 for(const path of controllerPaths)assert.ok(sha.test(a.get(path)??'')&&a.get(path)===b.get(path),'RELEASE_CONTROLLER_CODE_CHANGED');
}
 return Object.freeze({verifyApprovedMain,verifyHostUpdateSource,verifyReleaseClaim,verifyControllerCode});
}
