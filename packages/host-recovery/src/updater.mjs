// Private startup-lock holder only. Fixed Git sources and hook paths; no shell API.
import {existsSync,lstatSync,readFileSync,openSync,writeFileSync,fsyncSync,closeSync,renameSync,unlinkSync} from 'node:fs';
import {join,resolve,isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
const sha=/^[a-f0-9]{40}$/,uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[a-f0-9]{12}$/,host=/^[a-z0-9][a-z0-9-]{1,99}$/;
const journal='host-update-journal.json';
const need=(b,c)=>{if(!b)throw Error(c)};
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const revisionFields=['name','previousPrivateSha','previousPublicSha','privateSha','publicSha','tree'];
const validRevision=c=>host.test(c?.name??'')&&revisionFields.slice(1).every(k=>sha.test(c[k]??''))&&(c.previousPrivateSha!==c.privateSha||c.previousPublicSha!==c.publicSha);
export function validUpdateClaim(c,name,now=Date.now()){
 return exact(c,['action','ticket','nonce','expires','pr',...revisionFields])&&c.action==='update'&&validRevision(c)&&c.name===name&&uuid.test(c.ticket)&&uuid.test(c.nonce)&&/^[1-9][0-9]{0,8}$/.test(c.pr)&&Number.isSafeInteger(c.expires)&&c.expires>now+30000&&c.expires<=now+600000;
}
// Deployment configuration is supplied by trusted private code, never by a claim.
export function createHostUpdater({repositories,hookPaths,hostTokenEnv,preflight:checkRuntime}){
 need(repositories&&['private','scenario'].every(k=>typeof repositories[k]==='string'&&/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repositories[k]))&&repositories.private!==repositories.scenario,'HOST_CONFIGURATION');
 need(typeof hostTokenEnv==='string'&&/^[A-Z_][A-Z0-9_]*$/.test(hostTokenEnv)&&typeof checkRuntime==='function','HOST_CONFIGURATION');
 need(hookPaths&&Object.keys(hookPaths).length>0&&Object.entries(hookPaths).every(([k,v])=>/^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(k)&&!['startup.pins','host-update-journal.json'].includes(k)&&typeof v==='string'&&v.split('/').every(part=>/^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(part))),'HOST_HOOK_CONFIGURATION');
 const hooks=Object.freeze({...hookPaths}),repos=Object.freeze({...repositories});
function safeFile(path,mode,max=1048576){const s=lstatSync(path);need(s.isFile()&&s.uid===process.getuid()&&(s.mode&0o777)===mode&&s.size>0&&s.size<=max,'HOST_FILE_UNVERIFIED');return readFileSync(path)}
function directory(path){const s=lstatSync(path);need(s.isDirectory()&&s.uid===process.getuid()&&(s.mode&0o022)===0,'HOST_DIRECTORY_UNVERIFIED')}
function syncDir(root){const fd=openSync(root,'r');try{fsyncSync(fd)}finally{closeSync(fd)}}
function atomic(root,name,data,mode){const tmp=join(root,'.host-update-'+randomUUID());const fd=openSync(tmp,'wx',mode);try{writeFileSync(fd,data);fsyncSync(fd)}finally{closeSync(fd)}renameSync(tmp,join(root,name));syncDir(root)}
function gitEnv(){const e={...process.env,GIT_TERMINAL_PROMPT:'0',GIT_NO_LAZY_FETCH:'1'};delete e[hostTokenEnv];return e}
function git(root,...args){return execFileSync('git',['-c','core.hooksPath=/dev/null','-c','submodule.recurse=false','-C',root,...args],{env:gitEnv(),timeout:30000,maxBuffer:4*1024*1024,stdio:['ignore','pipe','ignore']})}
const txt=(root,...args)=>git(root,...args).toString('utf8').trim();
function repo(root,dir){const p=join(root,dir);directory(p);const name=repos[dir],origin=txt(p,'remote','get-url','origin');need([`https://github.com/${name}`,`https://github.com/${name}.git`,`git@github.com:${name}`,`git@github.com:${name}.git`,`ssh://git@github.com/${name}.git`].includes(origin),'HOST_ORIGIN_UNVERIFIED');need(txt(p,'status','--porcelain','--untracked-files=all')==='','HOST_CHECKOUT_DIRTY');return p}
function ensureTarget(p,old,target){try{git(p,'cat-file','-e',target+'^{commit}')}catch{git(p,'fetch','--no-tags','origin','main');need(txt(p,'rev-parse','FETCH_HEAD')===target,'HOST_REMOTE_MOVED')}git(p,'merge-base','--is-ancestor',old,target)}
function head(p){return txt(p,'rev-parse','HEAD')}
function checkout(p,to){if(head(p)!==to)git(p,'checkout','--detach','--no-recurse-submodules',to);need(head(p)===to&&txt(p,'status','--porcelain','--untracked-files=all')==='','HOST_CHECKOUT_UNVERIFIED')}
const pin=(c,old)=>Buffer.from(c.name+' '+(old?c.previousPrivateSha:c.privateSha)+' '+(old?c.previousPublicSha:c.publicSha)+'\n');
function pins(root){return safeFile(join(root,'startup.pins'),0o600,1024)}
function contents(p,revision){return Object.fromEntries(Object.entries(hooks).map(([k,v])=>[k,git(p,'show',revision+':'+v)]))}
function checkHooks(root,old,next=old){for(const k of Object.keys(hooks)){const actual=safeFile(join(root,k),0o700);need(actual.equals(old[k])||actual.equals(next[k]),'HOST_HOOK_DRIFT')}}
function installHooks(root,data){for(const [name,body] of Object.entries(data))atomic(root,name,body,0o700)}
function journalRead(root,name){const j=JSON.parse(safeFile(join(root,journal),0o600,4096));need(exact(j,['schema','ticket',...revisionFields])&&j.schema==='dosul.host-update-journal.v1'&&uuid.test(j.ticket)&&validRevision(j)&&j.name===name,'HOST_JOURNAL_UNVERIFIED');return j}
function finish(root){unlinkSync(join(root,journal));syncDir(root)}
// Never reset a dirty or foreign worktree. On an unknown partial state the
// journal remains, and the startup hook refuses ALL analysis until repaired.
function recoverInterruptedUpdate(root,name){
 directory(root);if(!existsSync(join(root,journal)))return false;
 const c=journalRead(root,name),p=repo(root,'private'),s=repo(root,'scenario');
 need([c.previousPrivateSha,c.privateSha].includes(head(p))&&[c.previousPublicSha,c.publicSha].includes(head(s)),'HOST_REVISION_DRIFT');
 const old=contents(p,c.previousPrivateSha),next=contents(p,c.privateSha),cur=pins(root);need(cur.equals(pin(c,true))||cur.equals(pin(c,false)),'HOST_PIN_DRIFT');checkHooks(root,old,next);
 checkout(p,c.previousPrivateSha);checkout(s,c.previousPublicSha);installHooks(root,old);atomic(root,'startup.pins',pin(c,true),0o600);checkHooks(root,old);need(pins(root).equals(pin(c,true)),'HOST_ROLLBACK_UNVERIFIED');finish(root);return true;
}
function updateHost(c,{root,preflight=checkRuntime,now=Date.now,checkpoint=()=>{}}={}){
 const result=(ok,code,rolledBack=false)=>({ok,code,pins:ok?{private:c.privateSha,public:c.publicSha}:null,rolledBack});
 let staged=false,code='UPDATE_CHECK_SCOPE';
 try{
  need(isAbsolute(root)&&validUpdateClaim(c,c.name,now()),'HOST_UPDATE_SCOPE');
  code='UPDATE_CHECK_DIRECTORY';directory(root);
  code='UPDATE_CHECK_JOURNAL_PENDING';need(!existsSync(join(root,journal)),'HOST_UPDATE_PENDING');
  code='UPDATE_CHECK_PRIVATE_CHECKOUT';const p=repo(root,'private');
  code='UPDATE_CHECK_PUBLIC_CHECKOUT';const s=repo(root,'scenario');
  code='UPDATE_CHECK_PIN';need(head(p)===c.previousPrivateSha&&head(s)===c.previousPublicSha&&pins(root).equals(pin(c,true)),'HOST_PIN_DRIFT');
  code='UPDATE_CHECK_HOOKS';const old=contents(p,c.previousPrivateSha);checkHooks(root,old);
  code='UPDATE_CHECK_PRIVATE_TARGET';ensureTarget(p,c.previousPrivateSha,c.privateSha);
  code='UPDATE_CHECK_PUBLIC_TARGET';ensureTarget(s,c.previousPublicSha,c.publicSha);
  code='UPDATE_CHECK_TREE';need(txt(p,'rev-parse',c.privateSha+'^{tree}')===c.tree,'HOST_TREE_MISMATCH');
  code='UPDATE_CHECK_NEW_HOOKS';const next=contents(p,c.privateSha);
  code='UPDATE_CHECK_RUNTIME';
  const account=preflight(root,stage=>{
   if(['ENV','PYTHON','ANTIGRAVITY','PILOT','CODEX'].includes(stage))code='UPDATE_CHECK_'+stage;
  });
  code='UPDATE_CHECK_ACCOUNT';need(/^[a-f0-9]{64}$/.test(account),'HOST_ACCOUNT_UNVERIFIED');
  code='UPDATE_CHECK_DEADLINE';need(now()<c.expires-30000,'HOST_UPDATE_EXPIRED');
  code='UPDATE_CHECK_JOURNAL_WRITE';
  const j={schema:'dosul.host-update-journal.v1',ticket:c.ticket,...Object.fromEntries(revisionFields.map(k=>[k,c[k]]))};atomic(root,journal,JSON.stringify(j),0o600);staged=true;checkpoint('journal');
  checkout(p,c.privateSha);checkpoint('private');checkout(s,c.publicSha);checkpoint('public');need(preflight(root)===account,'HOST_ACCOUNT_CHANGED');
  installHooks(root,next);checkpoint('hooks');atomic(root,'startup.pins',pin(c,false),0o600);checkpoint('pins');
  checkHooks(root,next);need(pins(root).equals(pin(c,false))&&now()<c.expires,'HOST_UPDATE_UNVERIFIED');finish(root);return result(true,'UPDATE_VERIFIED');
 }catch(error){
  if(staged){try{recoverInterruptedUpdate(root,c.name);return result(false,'UPDATE_ROLLED_BACK',true)}catch{return result(false,'UPDATE_ROLLBACK_UNCONFIRMED')}}
  return result(false,code);
 }
}
 return Object.freeze({updateHost,recoverInterruptedUpdate});
}
