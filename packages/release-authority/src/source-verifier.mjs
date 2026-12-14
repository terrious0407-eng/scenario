import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

import {releaseConfig} from './approved-main.mjs';
export function createSourceReleaseVerifier(input){
 const {repo,pub,ownerId,privateRepoId,publicRepoId}=releaseConfig(input);
 const issued=new WeakSet();
const isScenarioRelease = proof => issued.has(proof);

function checkSourceDispatch(r, {run, sha, operation, ticket}, mainSha, allowQueued = false) {
  assert.ok(String(r.id) === run && r.repository?.id === publicRepoId &&
    r.actor?.id === ownerId && r.triggering_actor?.id === ownerId &&
    r.run_attempt === 1 && r.head_sha === sha && mainSha === sha &&
    r.head_branch === 'main' && r.event === 'workflow_dispatch' &&
    r.path === '.github/workflows/protected-source.yml' &&
    r.display_title === 'Source '+operation+' · '+ticket, 'Scenario dispatch changed');
  assert.ok(r.status === 'in_progress' || (allowQueued && r.status === 'queued'),
    'Scenario dispatch is no longer active');
}

function sourceDeployReady(r, scope, mainSha, readJobs) {
  checkSourceDispatch(r, scope, mainSha, true);
  if (r.status === 'queued') return false;
  const jobs = readJobs();
  return jobs.some(j => j.name === 'verify' && j.conclusion === 'success') &&
    jobs.some(j => j.name === 'deploy' && j.status === 'in_progress');
}

// The combined status response omits creator. Individual statuses are newest first.
async function latestSourceStatus(get, sha) {
  for (let page = 1; ; page++) {
    const rows = await get('/commits/'+sha+'/statuses?per_page=100&page='+page);
    assert.ok(Array.isArray(rows), 'Invalid GitHub status list');
    const latest = rows.find(row => row.context === 'Scenario / Verify sources');
    if (latest || rows.length < 100) return latest;
  }
}

async function scenarioReleaseAuthority(env, path, bytes, fetchImpl=fetch) {
  if (!env.SCENARIO_SOURCE_RUN) return null;
  const {SCENARIO_SOURCE_RUN:run, SCENARIO_PUBLIC_SHA:pubSha, SCENARIO_PRIVATE_SHA:sha,
    SCENARIO_PRIVATE_PR:pr, SCENARIO_SOURCE_TICKET:ticket}=env;
  assert.match(run,/^[1-9]\d{0,18}$/);
  assert.match(pr,/^[1-9]\d{0,8}$/);
  assert.match(sha,/^[0-9a-f]{40}$/);
  assert.match(pubSha,/^[0-9a-f]{40}$/);
  assert.match(ticket,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  async function get(repository,route) {
    const response=await fetchImpl('https://api.github.com/repos/'+repository+route,{
      redirect:'error',signal:AbortSignal.timeout(20000),headers:{
        Authorization:'Bearer '+env.GITHUB_TOKEN,Accept:'application/vnd.github+json','User-Agent':'scenario-private-release'}});
    assert.ok(response.ok,'GitHub provenance unavailable');
    return response.json();
  }
  const url='https://github.com/'+pub+'/actions/runs/';
  const verify=async()=>{
    const [publicMain,privateMain,r,jobs,p,blob,mainStatus]=await Promise.all([
      get(pub,'/git/ref/heads/main'),get(repo,'/git/ref/heads/main'),get(pub,'/actions/runs/'+run),
      get(pub,'/actions/runs/'+run+'/attempts/1/jobs'),get(repo,'/pulls/'+pr),
      get(repo,'/contents/'+path+'?ref='+sha),latestSourceStatus(route=>get(repo,route),sha)]);
    assert.ok(publicMain.object.sha===pubSha && privateMain.object.sha===sha);
    checkSourceDispatch(r,{run,sha:pubSha,operation:'release',ticket},publicMain.object.sha);
    assert.ok(jobs.jobs.some(j=>j.name==='verify' && j.conclusion==='success') &&
      jobs.jobs.some(j=>j.name==='deploy' && j.status==='in_progress'));
    assert.ok(p.base?.repo?.id===privateRepoId && p.head?.repo?.id===privateRepoId && p.base.ref==='main' &&
      p.merged===true && p.merged_by?.id===ownerId && p.merge_commit_sha===sha);
    const match=status=>status?.state==='success' && status.creator?.id===ownerId;
    assert.ok(match(mainStatus) && mainStatus.target_url===url+run);
    const prStatus=await latestSourceStatus(route=>get(repo,route),p.head.sha);
    assert.ok(match(prStatus), 'Verified PR required');
    const prior=prStatus?.target_url?.slice(url.length);
    assert.ok(prStatus?.target_url===url+prior && /^[1-9]\d{0,18}$/.test(prior) && prior!==run);
    const priorRun=await get(pub,'/actions/runs/'+prior);
    assert.ok(priorRun.repository.id===publicRepoId && priorRun.path===r.path && priorRun.event===r.event &&
      priorRun.run_attempt===1 && priorRun.actor.id===ownerId && priorRun.triggering_actor.id===ownerId &&
      priorRun.head_branch==='main' && priorRun.display_title.startsWith('Source verify · ') &&
      priorRun.status==='completed' && priorRun.conclusion==='success');
    const digest=createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
    assert.ok(blob.type==='file' && blob.path===path && blob.size===bytes.length && blob.sha===digest);
  };
  await verify();
  const proof=Object.freeze({sha,verify});
  issued.add(proof);
  return proof;
}
 return Object.freeze({isScenarioRelease,checkSourceDispatch,sourceDeployReady,latestSourceStatus,scenarioReleaseAuthority});
}
