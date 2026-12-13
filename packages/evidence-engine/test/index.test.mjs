import test from 'node:test';
import assert from 'node:assert/strict';
import {walkLinkedEvidence,createEvidenceSession} from '../src/index.mjs';
test('bounded traversal deduplicates cycles and ignores failed reads',async()=>{
 const graph={a:{id:'a',ok:true,links:['a','b','c']},b:{id:'b',ok:false,links:['secret']},c:{id:'c',ok:true,evidence:{verified:true},links:['a']}};
 const seen=[];const result=await walkLinkedEvidence({seeds:['a','a'],inspect:async id=>(seen.push(id),graph[id])});
 assert.deepEqual(seen,['a','b','c']);assert.deepEqual(result.accepted.map(x=>x.path),[['a','c']]);assert.equal(result.reads,3);
});
test('budget and scope mismatch cannot yield evidence',async()=>{
 const result=await walkLinkedEvidence({seeds:['a','b'],maxReads:1,inspect:async()=>({id:'foreign',ok:true,evidence:'invalid'})});
 assert.equal(result.accepted.length,0);assert.equal(result.limited,true);
});
test('search is not proof; read requires scoped candidate and stable receipt',async()=>{
 const session=createEvidenceSession({search:async()=>['one'],read:async locator=>({locator,revision:'v1',sha256:'a'.repeat(64),excerpt:'verified'})});
 await assert.rejects(session.perform({kind:'read',locator:'foreign'}),/LOCATOR_NOT_AUTHORIZED/);
 assert.equal((await session.perform({kind:'search',query:'test'})).verifiedEvidence,false);
 const receipt=await session.perform({kind:'read',locator:'one'});receipt.excerpt='tampered';
 assert.equal((await session.perform({kind:'read',locator:'one'})).excerpt,'verified');
 assert.equal(session.close().reads,1);
 await assert.rejects(session.perform({kind:'search',query:'test'}),/SESSION_NOT_AVAILABLE/);
});
test('sessions are isolated and reject invalid receipts',async()=>{
 const make=()=>createEvidenceSession({search:async()=>['one'],read:async()=>({locator:'other',revision:'v1',sha256:'b'.repeat(64),excerpt:'wrong'})});
 const a=make(),b=make();await a.perform({kind:'search',query:'test'});
 await assert.rejects(b.perform({kind:'read',locator:'one'}),/LOCATOR_NOT_AUTHORIZED/);
 await assert.rejects(a.perform({kind:'read',locator:'one'}),/SOURCE_NOT_VERIFIED/);
 assert.equal(a.close().receipts.length,0);
});
