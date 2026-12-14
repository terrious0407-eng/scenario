#!/usr/bin/env node
// Run only on an authenticated private Linux host under the existing startup lock.
// No general shell ingress or remote command endpoint is provided.
import {execFileSync,spawn} from 'node:child_process';
import {mkdtempSync,rmSync,lstatSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as sleep} from 'node:timers/promises';
import {createHash} from 'node:crypto';
import {createPremergeVerifier} from '../src/index.mjs';
const [privateRepo,publicRepo,pr,expectedHead,expectedPublic,owner,privateId,publicId,expectedBase,expectedTested,expectedTree]=process.argv.slice(2);
const config={privateRepo,publicRepo,pr,expectedHead,expectedPublic,ownerId:Number(owner),privateRepoId:Number(privateId),publicRepoId:Number(publicId),expectedBase,expectedTested,expectedTree};
const need=(ok,code)=>{if(!ok)throw Error(code)};
need([10,13].includes(process.argv.length)&&process.platform==='linux'&&process.getuid()>=0,'PREMERGE_ARGUMENTS');
need(process.env.SCENARIO_PRIVATE_VERIFY_LOCK==='1','RUN_UNDER_EXISTING_STARTUP_LOCK');
need(process.versions.node.split('.')[0]==='22','NODE_22_REQUIRED');
const github=(route,body)=>{
 const args=['api','--hostname','github.com','-H','Accept: application/vnd.github+json','-H','X-GitHub-Api-Version: 2026-03-10'];
 if(body!==undefined)args.push('--method','POST','--input','-');args.push(route);
 const out=execFileSync('gh',args,{encoding:'utf8',input:body===undefined?undefined:JSON.stringify(body),timeout:30000,maxBuffer:16*1024*1024,stdio:[body===undefined?'ignore':'pipe','pipe','pipe']});
 return out.trim()?JSON.parse(out):null;
};
const tmp=mkdtempSync(join(tmpdir(),'scenario-premerge-'));
const repo=join(tmp,'source.git'),audit=join(tmp,'receipt.json');
const git=(...args)=>execFileSync('git',['-c','core.hooksPath=/dev/null','-c','submodule.recurse=false','-c','credential.helper=','-c','credential.helper=!gh auth git-credential',...args],{env:{...process.env,GIT_TERMINAL_PROMPT:'0'},timeout:120000,maxBuffer:64*1024*1024,stdio:['ignore','pipe','pipe']});
const text=(...args)=>git(...args).toString('utf8').trim();
const ciPath='scripts/scenario-private-ci.sh';
let prepared;
function prepareSource(scope){
 git('init','--bare','--quiet',repo);
 git('-C',repo,'fetch','--no-tags','https://github.com/'+privateRepo+'.git','refs/pull/'+pr+'/merge');
 need(text('-C',repo,'rev-parse','FETCH_HEAD')===scope.tested&&text('-C',repo,'rev-parse',scope.tested+'^{tree}')===scope.tree&&text('-C',repo,'show','-s','--format=%P',scope.tested)===scope.main+' '+scope.head,'PREMERGE_FETCH_CHANGED');
 const trusted=git('-C',repo,'show',scope.main+':'+ciPath),candidate=git('-C',repo,'show',scope.tested+':'+ciPath);
 need(trusted.equals(candidate)&&trusted.length>0&&trusted.length<=65536,'PREMERGE_CI_DRIVER_CHANGED');
 const archive=git('-C',repo,'archive','--format=tar.gz',scope.tested);
 need(archive.length>0,'PREMERGE_ARCHIVE_EMPTY');
 prepared={tested:scope.tested,tree:scope.tree,script:trusted.toString('utf8'),archive};
 return prepared;
}
function runCI(input){
 need(input===prepared,'PREMERGE_ARCHIVE_IDENTITY');
 // Only the base-main CI driver runs outside Docker. The candidate archive goes into its network-disabled container.
 const env=Object.fromEntries(['PATH','HOME','USER','LANG','LC_ALL','TMPDIR'].filter(k=>typeof process.env[k]==='string').map(k=>[k,process.env[k]]));
 return new Promise((resolve,reject)=>{
  const child=spawn('sh',['-c',input.script],{detached:true,env,stdio:['pipe','inherit','inherit']});
  let finished=false;
  const done=err=>{if(finished)return;finished=true;clearTimeout(timer);err?reject(err):resolve()};
  const timer=setTimeout(()=>{try{if(child.pid)process.kill(-child.pid,'SIGKILL')}catch{}done(Error('PREMERGE_CI_TIMEOUT'))},16*60000);
  child.once('error',()=>done(Error('PREMERGE_CI_SPAWN_FAILED')));child.once('exit',(code,signal)=>done(code===0&&!signal?null:Error('PREMERGE_CI_FAILED')));
  child.stdin.on('error',()=>{});child.stdin.end(input.archive);
 });
}
try{
 // Ensure actual tools exist before creating a public workflow run.
 execFileSync('docker',['version','--format','{{.Server.Version}}'],{stdio:'ignore',timeout:10000});
 const verifier=createPremergeVerifier(config,{get:async p=>github(p),post:async(p,b)=>github(p,b),prepareSource,runCI,sleep,note:async record=>{
  // This private local audit contains only scope IDs, never source, account tokens or analysis.
  writeFileSync(audit,JSON.stringify(record),{mode:0o600});
  console.log(JSON.stringify(record));
 }});
 const result=await verifier.execute();console.log(JSON.stringify(result));
}catch(error){
 console.error('PREMERGE_HELD: '+(/^[A-Z_]+$/.test(error?.message??'')?error.message:'CHECK_PRIVATE_TERMINAL'));
 process.exitCode=1;
}finally{
 if(prepared?.archive)prepared.archive.fill(0);
 rmSync(tmp,{recursive:true,force:true});
}
