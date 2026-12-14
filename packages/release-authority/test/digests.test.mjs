import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {sha256,gitBlobSha} from '../src/digests.mjs';
test('canonical SHA-256 known vector and exact UTF-8 bytes',()=>{
 assert.equal(sha256(Buffer.from('abc')),'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});
test('Git blob SHA matches git hash-object, including NUL and multibyte text',()=>{
 for(const bytes of [Buffer.alloc(0),Buffer.from('abc'),Buffer.from('한글\n'),Buffer.from([0,255,10]),Buffer.alloc(1100000,42)]){
  assert.equal(gitBlobSha(bytes),execFileSync('git',['hash-object','--stdin'],{input:bytes,encoding:'utf8'}).trim());
 }
});
