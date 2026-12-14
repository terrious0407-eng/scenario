import test from 'node:test';
import assert from 'node:assert/strict';
import {createPremergeVerifier} from '../src/index.mjs';
const c={privateRepo:'fixture/private',publicRepo:'fixture/public',pr:'7',expectedHead:'a'.repeat(40),expectedPublic:'b'.repeat(40),ownerId:3,privateRepoId:4,publicRepoId:5};
const main='c'.repeat(40),tested='d'.repeat(40),tree='e'.repeat(40),ticket='00000000-0000-4000-8000-000000000001',url='https://github.com/fixture/public/actions/runs/11';
function fixture(){
 const p={state:'open',merged:false,head:{sha:c.expectedHead,repo:{id:4}},base:{ref:'main',sha:main,repo:{id:4}},merge_commit_sha:tested};
 const run={id:11,repository:{id:5},actor:{id:3},triggering_actor:{id:3},run_attempt:1,event:'workflow_dispatch',head_branch:'main',path:'.github/workflows/protected-source.yml',head_sha:c.expectedPublic,display_title:'Source verify · '+ticket,status:'in_progress'};
 const paths={'/user':{id:3},'/repos/fixture/private':{id:4,private:true,owner:{id:3}},'/repos/fixture/public':{id:5,private:false,owner:{id:3}},'/repos/fixture/private/pulls/7':p,'/repos/fixture/private/git/ref/heads/main':{object:{sha:main}},'/repos/fixture/public/git/ref/heads/main':{object:{sha:c.expectedPublic}},['/repos/fixture/private/git/commits/'+tested]:{sha:tested,tree:{sha:tree},parents:[{sha:main},{sha:c.expectedHead}]},'/repos/fixture/public/actions/runs/11':run};
 paths['/repos/fixture/private/git/ref/pull/7/merge']={ref:'refs/pull/7/merge',object:{type:'commit',sha:tested}};
 let dispatched=false,ci=0;const calls=[],status=new Map(),notes=[];
 const ops={get:async path=>{if(path.includes('/workflows/')&&path.includes('/runs?'))return {total_count:dispatched?1:0,workflow_runs:dispatched?[run]:[]};if(path.includes('/statuses?'))return status.get(path.split('/statuses?')[0].replace('/commits/','/statuses/'))??[];assert.ok(paths[path],path);return structuredClone(paths[path])},
 post:async(path,body)=>{calls.push({path,body});if(path.endsWith('/dispatches')){assert.equal(dispatched,false);dispatched=true;return};status.set(path,[{...body,creator:{id:3}},...(status.get(path)??[])])},
 prepareSource:async s=>({tested:s.tested,tree:s.tree}),runCI:async()=>{ci++},sleep:async()=>{},newTicket:()=>ticket,note:async n=>notes.push(n)};
 return {p,run,paths,ops,calls,status,notes,ci:()=>ci};
}
test('exact merge, owner, source run and CI issue only matching verification receipts',async()=>{const f=fixture(),v=createPremergeVerifier(c,f.ops);const x=await v.execute();assert.equal(x.verified,true);assert.equal(f.ci(),1);assert.equal(f.calls.filter(x=>x.path.endsWith('/dispatches')).length,1);assert.deepEqual(f.calls.at(-1).body,{context:'scenario/source/11/verify',state:'success',description:ticket,target_url:url});assert.equal(f.calls.find(x=>x.path.endsWith(c.expectedHead)).body.description,'Verified merge '+tested);assert.equal(f.notes.at(-1).stage,'verified')});
for(const [label,change] of [['wrong owner',f=>f.paths['/user'].id=9],['public source drift',f=>f.paths['/repos/fixture/public/git/ref/heads/main'].object.sha=main],['head drift',f=>f.p.head.sha=main],['unmerged tree parent mismatch',f=>f.paths['/repos/fixture/private/git/commits/'+tested].parents.reverse()],['private source exposed',f=>f.paths['/repos/fixture/private'].private=false],['archive mismatch',f=>f.ops.prepareSource=async()=>({tested:main,tree})]])test('hold before dispatch: '+label,async()=>{const f=fixture();change(f);await assert.rejects(createPremergeVerifier(c,f.ops).execute());assert.equal(f.calls.length,0);assert.equal(f.ci(),0)});
for(const [label,change] of [['wrong actor',f=>f.run.actor.id=9],['wrong workflow',f=>f.run.path='other'],['replayed run',f=>f.run.run_attempt=2]])test('hold after dispatch without CI: '+label,async()=>{const f=fixture();change(f);await assert.rejects(createPremergeVerifier(c,f.ops).execute());assert.equal(f.calls.length,1);assert.equal(f.ci(),0)});
test('CI failure never issues a success or head receipt',async()=>{const f=fixture();f.ops.runCI=async()=>{throw Error('fail')};await assert.rejects(createPremergeVerifier(c,f.ops).execute());assert.ok(!f.calls.some(x=>x.body.state==='success'||x.path.endsWith(c.expectedHead)));assert.ok(f.calls.some(x=>x.body.state==='failure'))});
test('source drift during CI holds',async()=>{const f=fixture();f.ops.runCI=async()=>{f.p.head.sha=main};await assert.rejects(createPremergeVerifier(c,f.ops).execute());assert.ok(!f.calls.some(x=>x.body.state==='success'))});
test('ambiguous dispatch is never automatically retried',async()=>{const f=fixture();let count=0;f.ops.post=async()=>{count++;throw Error('lost')};await assert.rejects(createPremergeVerifier(c,f.ops).execute());assert.equal(count,1);assert.equal(f.notes[0].stage,'dispatch')});

test('optional remote exact scope matches base, merge and tree',async()=>{const f=fixture();const v=createPremergeVerifier({...c,expectedBase:main,expectedTested:tested,expectedTree:tree},f.ops);assert.equal((await v.inspect()).tree,tree)});
test('remote exact scope drift stops before dispatch',async()=>{const f=fixture();await assert.rejects(createPremergeVerifier({...c,expectedBase:main,expectedTested:tested,expectedTree:'f'.repeat(40)},f.ops).execute(),/PREMERGE_SCOPE_CHANGED/);assert.equal(f.calls.length,0)});
test('partial exact scope is not accepted',()=>{assert.throws(()=>createPremergeVerifier({...c,expectedBase:main},fixture().ops),/PREMERGE_EXACT_SCOPE/)});

test('current REST response can omit the merge SHA',async()=>{
 const f=fixture();
 delete f.p.merge_commit_sha;
 const result=await createPremergeVerifier({...c,expectedBase:main,expectedTested:tested,expectedTree:tree},f.ops).execute();
 assert.equal(result.scope.tested,tested);
 assert.equal(f.ci(),1);
});

test('a mismatched or invalid merge ref holds before dispatch',async()=>{
 const path='/repos/fixture/private/git/ref/pull/7/merge';
 for(const [object,error] of [[{type:'commit',sha:main},/PREMERGE_SOURCE_CHANGED/],[{type:'tag',sha:tested},/PREMERGE_MERGE_REF_UNVERIFIED/]]){
  const f=fixture();
  f.paths[path].object=object;
  await assert.rejects(createPremergeVerifier(c,f.ops).execute(),error);
  assert.equal(f.calls.length,0);
 }
});
