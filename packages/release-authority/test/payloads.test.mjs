import test from 'node:test';
import assert from 'node:assert/strict';
import {workerVersionForm,deploymentBody,bindingKeyList} from '../src/payloads.mjs';
test('multipart payload preserves source bytes, module name and all target-specific metadata',async()=>{
 const metadata={main_module:'index.js',compatibility_flags:['nodejs_compat'],keep_bindings:['d1','secret_text'],exports:{default:{type:'worker'}},annotations:{'workers/commit_sha':'fixture'}};
 const bytes=Buffer.from([0,1,127,128,255,10]);const f=workerVersionForm(metadata,bytes);
 assert.deepEqual(JSON.parse(f.get('metadata')),metadata);
 const part=f.get('index.js');assert.equal(part.name,'index.js');assert.equal(part.type,'application/javascript+module');assert.deepEqual(Buffer.from(await part.arrayBuffer()),bytes);
 assert.deepEqual([...f.keys()],['metadata','index.js']);
});
test('release and rollback payloads retain exact traffic and message',()=>{
 for(const id of ['new-version','old-version'])assert.deepEqual(JSON.parse(deploymentBody(id,'reason')),{strategy:'percentage',versions:[{version_id:id,percentage:100}],annotations:{'workers/message':'reason'}});
});
test('binding key comparison does not include secret values or mutate the input',()=>{
 const bindings=[{name:'Z',type:'secret_text',text:'fixture'},{name:'A',type:'d1',id:'fixture'}];
 assert.deepEqual(bindingKeyList(bindings),['A:d1','Z:secret_text']);assert.equal(bindings[0].name,'Z');assert.deepEqual(bindingKeyList(null),[]);
});
