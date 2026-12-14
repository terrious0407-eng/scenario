import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createSourceReleaseVerifier} from '../src/source-verifier.mjs';
const config={privateRepo:'example-owner/private-fixture',publicRepo:'example-owner/scenario-fixture',ownerId:202,privateRepoId:303,publicRepoId:101,controllerPaths:['controller.mjs']};
const {scenarioReleaseAuthority,isScenarioRelease,latestSourceStatus,checkSourceDispatch,sourceDeployReady}=createSourceReleaseVerifier(config);

test('release waits through a queued handoff with the same identity; only active verified jobs can deploy',()=>{
  const sha='a'.repeat(40), scope={run:'123',sha,operation:'release',ticket:'ticket'};
  const actor={id:202};
  const r={id:123,repository:{id:101},actor,triggering_actor:actor,run_attempt:1,
    head_sha:sha,head_branch:'main',event:'workflow_dispatch',path:'.github/workflows/protected-source.yml',
    display_title:'Source release · ticket',status:'queued'};
  const jobs=[{name:'verify',conclusion:'success'},{name:'deploy',status:'queued'}];
  const waitOnly=()=>assert.fail('Queued run consulted jobs');
  assert.equal(sourceDeployReady(r,scope,sha,waitOnly),false);
  assert.throws(()=>checkSourceDispatch(r,scope,sha));
  for (const change of [{id:124},{actor:{id:1}},{triggering_actor:{id:1}},{head_sha:'other'},
    {repository:{id:1}},{head_branch:'other'},{run_attempt:2},{event:'push'},{path:'other'},{display_title:'other'}]) {
    assert.throws(()=>sourceDeployReady({...r,...change},scope,sha,waitOnly),/dispatch changed/);
  }
  assert.throws(()=>sourceDeployReady(r,scope,'other',waitOnly),/dispatch changed/);
  assert.throws(()=>sourceDeployReady({...r,status:'completed'},scope,sha,waitOnly),/no longer active/);
  r.status='in_progress';
  assert.equal(sourceDeployReady(r,scope,sha,()=>jobs),false);
  jobs[1].status='in_progress';
  assert.equal(sourceDeployReady(r,scope,sha,()=>jobs),true);
  jobs[0].conclusion='failure';
  assert.equal(sourceDeployReady(r,scope,sha,()=>jobs),false);
});

test('protected deployment requires owner merge, current runs, successful PR and main checks and exact bytes', async()=>{
  const pub='a'.repeat(40), sha='b'.repeat(40), head='c'.repeat(40), bytes=Buffer.from('source');
  const path='src/fixture/index.js', ticket='ab123456-1234-4567-8234-123456789abc';
  const env={SCENARIO_SOURCE_RUN:'100',SCENARIO_PUBLIC_SHA:pub,SCENARIO_PRIVATE_SHA:sha,SCENARIO_PRIVATE_PR:'17',SCENARIO_SOURCE_TICKET:ticket};
  const publicRepo='/repos/example-owner/scenario-fixture', privateRepo='/repos/example-owner/private-fixture';
  const url='https://github.com/example-owner/scenario-fixture/actions/runs/';
  const actor={id:202};
  const r={id:100,repository:{id:101},actor,triggering_actor:actor,path:'.github/workflows/protected-source.yml',
    event:'workflow_dispatch',head_branch:'main',head_sha:pub,run_attempt:1,status:'in_progress',display_title:'Source release · '+ticket};
  const status={context:'Scenario / Verify sources',state:'success',creator:actor,target_url:url+'100'};
  const repo={id:303};
  const fixtures={
    [publicRepo+'/git/ref/heads/main']:{object:{sha:pub}},
    [privateRepo+'/git/ref/heads/main']:{object:{sha}},
    [publicRepo+'/actions/runs/100']:r,
    [publicRepo+'/actions/runs/99']:{...r,id:99,status:'completed',conclusion:'success',display_title:'Source verify · '+ticket},
    [publicRepo+'/actions/runs/100/attempts/1/jobs']:{jobs:[{name:'verify',conclusion:'success'},{name:'deploy',status:'in_progress'}]},
    [privateRepo+'/pulls/17']:{merged:true,merged_by:actor,merge_commit_sha:sha,base:{ref:'main',repo},head:{sha:head,repo}},
    [privateRepo+'/contents/'+path]:{type:'file',path,size:bytes.length,sha:createHash('sha1').update('blob 6\0').update(bytes).digest('hex')},
    [privateRepo+'/commits/'+sha+'/statuses']:[status],
    [privateRepo+'/commits/'+head+'/statuses']:[{...status,target_url:url+'99'}],
  };
  const fetchImpl=async address=>Response.json(fixtures[new URL(address).pathname]);
  const verify=()=>scenarioReleaseAuthority(env,path,bytes,fetchImpl);
  assert.ok(isScenarioRelease(await verify()));
  assert.ok(!isScenarioRelease({sha,verify}));
  const priorStatuses=fixtures[privateRepo+'/commits/'+head+'/statuses'];
  for (const newer of [{state:'failure'}, {creator:{id:1}}, {creator:undefined}]) {
    priorStatuses.unshift({...priorStatuses[0], ...newer});
    await assert.rejects(verify());
    priorStatuses.shift();
  }
  for(const [row,key,bad] of [[r,'run_attempt',2],[r,'display_title','other'],[fixtures[privateRepo+'/pulls/17'],'merged',false],
    [fixtures[publicRepo+'/actions/runs/99'],'conclusion','failure'],[status,'target_url',url+'101'],
    [fixtures[privateRepo+'/contents/'+path],'sha','0'.repeat(40)],[fixtures[publicRepo+'/actions/runs/100/attempts/1/jobs'],'jobs',[]]]){
    const old=row[key];row[key]=bad;await assert.rejects(verify());row[key]=old;
  }
});

test('finds the latest source receipt beyond the first page', async()=>{
  const receipt={context:'Scenario / Verify sources',state:'pending'};
  const pages=[Array(100).fill({context:'unrelated'}),[receipt]];
  const paths=[];
  const result=await latestSourceStatus(path=>{paths.push(path);return pages.shift()},'abc');
  assert.equal(result,receipt);
  assert.deepEqual(paths,['/commits/abc/statuses?per_page=100&page=1','/commits/abc/statuses?per_page=100&page=2']);
});
