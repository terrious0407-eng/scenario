import test from 'node:test';
import assert from 'node:assert/strict';
import {walkLinkedEvidence,createEvidenceSession} from '../src/index.mjs';
const enough=a=>a.some(x=>x.evidence?.verified===true);
test('continues beyond former depth, seed, queue and read limits until verified',async()=>{
 const seeds=Array.from({length:70},(_,i)=>'seed'+i);
 const r=await walkLinkedEvidence({seeds,isSufficient:enough,inspect:async id=>({id,ok:true,links:id==='seed69'?['0']: /^\d+$/.test(id)&&Number(id)<30?[String(Number(id)+1)]:[],evidence:id==='30'?{verified:true}:null})});
 assert.equal(r.status,'sufficient');assert.equal(r.reads,101);assert.equal(r.accepted[0].path.length,32);
});
test('does not stop at arbitrary number of accepted items',async()=>{
 const r=await walkLinkedEvidence({seeds:Array.from({length:20},(_,i)=>String(i)),isSufficient:a=>a.length===20,inspect:async id=>({id,ok:true,evidence:{verified:true}})});
 assert.equal(r.accepted.length,20);assert.equal(r.status,'sufficient');
});
test('cycles terminate and failed source never counts as exhaustion',async()=>{
 const r=await walkLinkedEvidence({seeds:['a'],isSufficient:enough,inspect:async id=>id==='a'?{id,ok:true,links:['a','b']}:{id:'wrong',ok:true,evidence:{verified:true}}});
 assert.equal(r.reads,2);assert.equal(r.status,'incomplete');assert.equal(r.accepted.length,0);
 const e=await walkLinkedEvidence({seeds:['a'],isSufficient:enough,inspect:async id=>({id,ok:true,links:['a']})});assert.equal(e.status,'exhausted');
});
test('external pause preserves frontier and resumes without duplicate reads',async()=>{
 let allowed=true;const seen=[];
 const inspect=async id=>{seen.push(id);allowed=false;return {id,ok:true,links:['b'],evidence:id==='b'?{verified:true}:null}};
 const opts={seeds:['a'],isSufficient:enough,inspect,canContinue:()=>allowed};
 const p=await walkLinkedEvidence(opts);assert.equal(p.status,'paused');allowed=true;
 const r=await walkLinkedEvidence({...opts,checkpoint:p.checkpoint});assert.equal(r.status,'sufficient');assert.deepEqual(seen,['a','b']);
});
test('uncapped search/read sessions preserve authorization and receipt isolation',async()=>{
 const make=()=>createEvidenceSession({search:async()=>Array.from({length:80},(_,i)=>String(i)),read:async locator=>({locator,revision:'v1',sha256:'a'.repeat(64),excerpt:'verified'})});
 const a=make(),b=make();for(let i=0;i<10;i++)await a.perform({kind:'search',query:'test '+i});
 await assert.rejects(b.perform({kind:'read',locator:'0'}),/LOCATOR_NOT_AUTHORIZED/);
 for(let i=0;i<80;i++)await a.perform({kind:'read',locator:String(i)});
 const receipt=await a.perform({kind:'read',locator:'0'});receipt.excerpt='tampered';
 assert.equal((await a.perform({kind:'read',locator:'0'})).excerpt,'verified');assert.equal(a.close().reads,80);
});
test('external pause is neither missing evidence nor a verified result',async()=>{
 const a=createEvidenceSession({search:async()=>['one'],read:async()=>null,canContinue:()=>false});
 assert.equal((await a.perform({kind:'search',query:'test'})).status,'paused');
 assert.equal(a.close().searches,0);
});
