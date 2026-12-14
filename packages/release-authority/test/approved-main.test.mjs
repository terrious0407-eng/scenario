import test from 'node:test';
import assert from 'node:assert/strict';
import {createApprovedMainVerifier} from '../src/approved-main.mjs';
const config={privateRepo:'example-owner/private-fixture',publicRepo:'example-owner/scenario-fixture',ownerId:202,privateRepoId:303,publicRepoId:101,controllerPaths:['controller.mjs']};
const {verifyApprovedMain,verifyReleaseClaim,verifyHostUpdateSource,verifyControllerCode}=createApprovedMainVerifier(config);
const s={pr:'17',sha:'a'.repeat(40),publicSha:'b'.repeat(40),run:'123'},head='c'.repeat(40),tested='d'.repeat(40),base='e'.repeat(40),tree='f'.repeat(40),pub='example-owner/scenario-fixture',url='https://github.com/'+pub+'/actions/runs/';
function fixture(){
 const p={merged:true,merged_by:{id:202},merge_commit_sha:s.sha,base:{ref:'main',repo:{id:303}},head:{sha:head,repo:{id:303}}};
 const receipt={context:'Scenario / Verify sources',state:'success',creator:{id:202},description:'Verified merge '+tested,target_url:url+'99'};
 const grant={context:'Scenario / Release claim/'+s.run,state:'pending',creator:{id:202},description:'1'.repeat(64),target_url:url+s.run};
 const run={id:99,repository:{id:101},actor:{id:202},triggering_actor:{id:202},run_attempt:1,event:'workflow_dispatch',head_branch:'main',path:'.github/workflows/protected-source.yml',display_title:'Source verify · ticket',status:'completed',conclusion:'success'};
 const t={sha:tested,parents:[{sha:base},{sha:head}],tree:{sha:tree}},m={sha:s.sha,parents:[{sha:base}],tree:{sha:tree}};
 const get=async(repo,path)=>{if(path==='/pulls/17')return p;if(path==='/git/ref/heads/main')return {object:{sha:repo===pub?s.publicSha:s.sha}};if(path.startsWith('/commits/'+head+'/'))return [receipt];if(path.startsWith('/commits/'+s.sha+'/'))return [grant];if(path==='/actions/runs/99')return run;if(path.endsWith('/jobs'))return {jobs:[{name:'verify',conclusion:'success'}]};if(path==='/git/commits/'+tested)return t;if(path==='/git/commits/'+s.sha)return m;throw Error(path)};
 return {p,receipt,grant,run,t,m,get};
}
test('managed admission verifies exact squash tree against owner-tested PR and successful source run',async()=>{const f=fixture();assert.deepEqual(await verifyApprovedMain(s,f.get),{head,tested,prior:'99'});for(const mutate of [f=>f.m.tree.sha='0'.repeat(40),f=>f.t.parents[1].sha=base,f=>f.p.merged_by.id++,f=>f.receipt.creator.id++,f=>f.run.run_attempt++,f=>f.run.conclusion='failure']){const g=fixture();mutate(g);await assert.rejects(verifyApprovedMain(s,g.get));}});
test('protected cloud workflow requires exact owner-issued live claim',async()=>{const f=fixture();assert.equal(await verifyReleaseClaim(s,f.get),f.grant);for(const mutate of [f=>f.grant.state='success',f=>f.grant.creator.id++,f=>f.grant.target_url=url+'other',f=>f.grant.description='invalid']){const g=fixture();mutate(g);await assert.rejects(verifyReleaseClaim(s,g.get));}});
test('host update verifies exact private tree and public runtime used by protected source run',async()=>{
 const command={...s,tree};
 const f=fixture();f.run.head_sha=s.publicSha;
 assert.equal(await verifyHostUpdateSource(command,f.get),true);
 for(const mutate of [g=>g.run.head_sha='0'.repeat(40),g=>g.m.tree.sha='0'.repeat(40),g=>g.p.merged=false,g=>g.receipt.state='pending']){
  const g=fixture();g.run.head_sha=s.publicSha;mutate(g);await assert.rejects(verifyHostUpdateSource(command,g.get));
 }
 await assert.rejects(verifyHostUpdateSource({...command,tree:'1'.repeat(40)},f.get),/HOST_UPDATE_TREE_MISMATCH/);
});
test('compiled controller pin rejects missing and mismatched source components',async()=>{const pinned='9'.repeat(40),tree='8'.repeat(40);const get=async(repo,path)=>path.startsWith('/git/commits/')?{sha:path.split('/').at(-1),tree:{sha:tree}}:{sha:tree,truncated:false,tree:[]};await assert.rejects(verifyControllerCode(s,get,''),/RELEASE_CONTROLLER_PIN_REQUIRED/);await assert.rejects(verifyControllerCode(s,get,pinned),/RELEASE_CONTROLLER_CODE_CHANGED/);});

test('release configuration cannot be empty or derived from request',()=>{assert.throws(()=>createApprovedMainVerifier({}));assert.throws(()=>createApprovedMainVerifier({...config,controllerPaths:[]}));assert.throws(()=>createApprovedMainVerifier({...config,controllerPaths:['../unsafe']}));});
