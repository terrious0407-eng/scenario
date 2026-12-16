import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,chmodSync,existsSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync,spawnSync} from 'node:child_process';
import {createHostUpdater,validUpdateClaim} from '../src/updater.mjs';
const now=1797240000000,uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0'),account='c'.repeat(64);
const hooks={'start-l2':'scripts/scenario-start.sh','release-host.mjs':'scripts/scenario-release-host.mjs','host-maintenance.mjs':'scripts/scenario-host-maintenance.mjs','scenario-host-update.mjs':'scripts/scenario-host-update.mjs'};
const repositories={private:'example-owner/private-fixture',scenario:'example-owner/scenario-fixture'};
const config={repositories,hookPaths:hooks,hostTokenEnv:'FIXTURE_HOST_TOKEN'};
const {updateHost,recoverInterruptedUpdate}=createHostUpdater({...config,preflight:()=>account});
function git(p,...a){return execFileSync('git',['-C',p,...a],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim()}
function fixture(t){const root=mkdtempSync(join(tmpdir(),'scenario-update-'));t.after(()=>rmSync(root,{recursive:true,force:true}));const p=join(root,'private'),s=join(root,'scenario');for(const [dir,name] of [[p,'private-fixture'],[s,'scenario-fixture']]){mkdirSync(dir);git(dir,'init','-q');git(dir,'config','user.name','fixture');git(dir,'config','user.email','fixture@example.invalid');git(dir,'remote','add','origin','https://github.com/example-owner/'+name+'.git')}
 mkdirSync(join(p,'scripts'));for(const [k,v] of Object.entries(hooks)){writeFileSync(join(p,v),'old '+k+'\n');writeFileSync(join(root,k),'old '+k+'\n',{mode:0o700})}writeFileSync(join(s,'runtime'),'old');for(const dir of [p,s]){git(dir,'add','.');git(dir,'commit','-qm','old')}
 const previousPrivateSha=git(p,'rev-parse','HEAD'),previousPublicSha=git(s,'rev-parse','HEAD');for(const [k,v] of Object.entries(hooks))writeFileSync(join(p,v),'new '+k+'\n');writeFileSync(join(s,'runtime'),'new');for(const dir of [p,s]){git(dir,'add','.');git(dir,'commit','-qm','new')}
 const privateSha=git(p,'rev-parse','HEAD'),publicSha=git(s,'rev-parse','HEAD'),tree=git(p,'rev-parse','HEAD^{tree}');git(p,'checkout','--detach',previousPrivateSha);git(s,'checkout','--detach',previousPublicSha);const c={action:'update',ticket:uuid(1),nonce:uuid(2),expires:now+600000,pr:'17',name:'dedicated-host',previousPrivateSha,previousPublicSha,privateSha,publicSha,tree};
 writeFileSync(join(root,'startup.pins'),`${c.name} ${previousPrivateSha} ${previousPublicSha}\n`,{mode:0o600});mkdirSync(join(root,'grants'));mkdirSync(join(root,'codex-home'));for(const x of ['grants/untouched','codex-home/auth.json'])writeFileSync(join(root,x),'private sentinel',{mode:0o600});
 const verify=(next=false)=>{assert.equal(git(p,'rev-parse','HEAD'),next?privateSha:previousPrivateSha);assert.equal(git(s,'rev-parse','HEAD'),next?publicSha:previousPublicSha);assert.equal(readFileSync(join(root,'startup.pins'),'utf8'),`${c.name} ${next?privateSha:previousPrivateSha} ${next?publicSha:previousPublicSha}\n`);for(const k of Object.keys(hooks))assert.equal(readFileSync(join(root,k),'utf8'),(next?'new ':'old ')+k+'\n');for(const x of ['grants/untouched','codex-home/auth.json'])assert.equal(readFileSync(join(root,x),'utf8'),'private sentinel');assert.equal(existsSync(join(root,'host-update-journal.json')),false)};
 return {c,root,p,s,verify,options:{root,preflight:()=>account,now:()=>now}}}
test('verified exact cached commits update hooks and pins without touching private grant/auth',t=>{const f=fixture(t);const r=updateHost(f.c,f.options);assert.equal(r.code,'UPDATE_VERIFIED');f.verify(true)});
for(const step of ['journal','private','public','hooks','pins'])test('rollback after '+step,t=>{const f=fixture(t);const r=updateHost(f.c,{...f.options,checkpoint:s=>{if(s===step)throw Error('failure')}});assert.equal(r.code,'UPDATE_ROLLED_BACK');assert.equal(r.rolledBack,true);f.verify()});
for(const [name,change] of [['wrong tree',f=>{f.c.tree='f'.repeat(40)}],['foreign origin',f=>git(f.p,'remote','set-url','origin','https://example.invalid/repo')],['dirty repo',f=>writeFileSync(join(f.p,'untracked'),'keep')],['tampered hook',f=>writeFileSync(join(f.root,'start-l2'),'tampered')],['expired',f=>{f.c.expires=now}],['unknown command',f=>{f.c.action='shell'}],['arbitrary path',f=>{f.c.command='whoami'}],['bad pin',f=>writeFileSync(join(f.root,'startup.pins'),'bad')],['symlink hook',f=>{rmSync(join(f.root,'start-l2'));symlinkSync(join(f.root,'release-host.mjs'),join(f.root,'start-l2'))}]])test('holds '+name,t=>{const f=fixture(t);change(f);const r=updateHost(f.c,f.options);assert.equal(r.code,'UPDATE_CHECK_'+({'wrong tree':'TREE','foreign origin':'PRIVATE_CHECKOUT','dirty repo':'PRIVATE_CHECKOUT','tampered hook':'HOOKS','expired':'SCOPE','unknown command':'SCOPE','arbitrary path':'SCOPE','bad pin':'PIN','symlink hook':'HOOKS'})[name]);assert.equal(git(f.p,'rev-parse','HEAD'),f.c.previousPrivateSha);assert.equal(git(f.s,'rev-parse','HEAD'),f.c.previousPublicSha);assert.equal(existsSync(join(f.root,'host-update-journal.json')),false)});
test('account changes trigger rollback',t=>{const f=fixture(t);let n=0;assert.equal(updateHost(f.c,{...f.options,preflight:()=>++n===1?account:'d'.repeat(64)}).code,'UPDATE_ROLLED_BACK');f.verify()});
test('real abrupt process death is rolled back on next startup',t=>{const f=fixture(t);const child=spawnSync(process.execPath,['--input-type=module','-e',`import {createHostUpdater} from ${JSON.stringify(new URL('../src/updater.mjs',import.meta.url).href)};const {updateHost}=createHostUpdater({...${JSON.stringify(config)},preflight:()=>${JSON.stringify(account)}});updateHost(${JSON.stringify(f.c)},{root:${JSON.stringify(f.root)},now:()=>${now},preflight:()=>${JSON.stringify(account)},checkpoint:s=>{if(s==='pins')process.exit(88)}})`]);assert.equal(child.status,88);assert.equal(existsSync(join(f.root,'host-update-journal.json')),true);assert.equal(recoverInterruptedUpdate(f.root,f.c.name),true);f.verify()});
test('unknown checkout after interrupted update holds and preserves journal',t=>{const f=fixture(t);const child=spawnSync(process.execPath,['--input-type=module','-e',`import {createHostUpdater} from ${JSON.stringify(new URL('../src/updater.mjs',import.meta.url).href)};const {updateHost}=createHostUpdater({...${JSON.stringify(config)},preflight:()=>${JSON.stringify(account)}});updateHost(${JSON.stringify(f.c)},{root:${JSON.stringify(f.root)},now:()=>${now},preflight:()=>${JSON.stringify(account)},checkpoint:s=>{if(s==='private')process.exit(88)}})`]);assert.equal(child.status,88);writeFileSync(join(f.p,'unexpected'),'keep');assert.throws(()=>recoverInterruptedUpdate(f.root,f.c.name),/HOST_CHECKOUT_DIRTY/);assert.equal(existsSync(join(f.root,'host-update-journal.json')),true);assert.equal(readFileSync(join(f.p,'unexpected'),'utf8'),'keep')});

test('reject untrusted deployment path and origin configuration',()=>{assert.throws(()=>createHostUpdater({...config,hookPaths:{'../outside':'scripts/x'},preflight:()=>account}));assert.throws(()=>createHostUpdater({...config,repositories:{private:'https://wrong.test/repo',scenario:'fixture/repo'},preflight:()=>account}));});

test('invalid update scope cannot disclose paths or start any host work',()=>{
 const r=updateHost({},{root:'relative-secret'});
 assert.deepEqual(r,{ok:false,code:'UPDATE_CHECK_SCOPE',pins:null,rolledBack:false});
});
test('missing host directory fails with a bounded code',()=>{
 const f={action:'update',ticket:uuid(1),nonce:uuid(2),expires:now+600000,pr:'481',name:'dedicated-host',previousPrivateSha:'1'.repeat(40),previousPublicSha:'2'.repeat(40),privateSha:'3'.repeat(40),publicSha:'2'.repeat(40),tree:'4'.repeat(40)};
 const r=updateHost(f,{root:join(tmpdir(),'absent-'+uuid(7)),now:()=>now});
 assert.equal(r.code,'UPDATE_CHECK_DIRECTORY');
});
for(const stage of ['CODEX','PILOT','secret-error'])test('bounded runtime diagnostic '+stage,{skip:process.platform==='win32'},t=>{
 const f=fixture(t);
 const r=updateHost(f.c,{...f.options,preflight:(_,report)=>{report(stage);throw Error('credential must not leak')}});
 assert.deepEqual(r,{ok:false,code:'UPDATE_CHECK_'+(stage==='secret-error'?'RUNTIME':stage),pins:null,rolledBack:false});
 f.verify(false);
});
