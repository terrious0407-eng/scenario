// Generic credential-free evidence discovery. The private adapter owns I/O,
// authorization, relevance, live verification and resource-protection policy.
const validId=x=>typeof x==='string'&&x.length>0&&x.length<=240;
const validReceipt=r=>r&&validId(r.locator)&&validId(r.revision)&&/^[a-f0-9]{64}$/.test(r.sha256||'')&&typeof r.excerpt==='string'&&r.excerpt.trim().length>0&&r.excerpt.length<=12000;
// No search-count, depth, queue-size or evidence-count stopping rule.
// A checkpoint is private trusted state, bound by the caller to its source version.
// canContinue is an external operational gate, not an evidence verdict.
export async function walkLinkedEvidence({seeds,inspect,isSufficient,canContinue=()=>true,checkpoint=null}){
  if(!Array.isArray(seeds)||!seeds.every(validId)||typeof inspect!=='function'||typeof isSufficient!=='function'||typeof canContinue!=='function')throw Error('INVALID_DISCOVERY_SESSION');
  const state=checkpoint?structuredClone(checkpoint):{queue:[],seen:[],accepted:[],diagnostics:[],reads:0};
  if(!Array.isArray(state.queue)||!Array.isArray(state.seen)||!Array.isArray(state.accepted)||!Array.isArray(state.diagnostics)||!Number.isSafeInteger(state.reads)||state.reads<0)throw Error('INVALID_DISCOVERY_CHECKPOINT');
  const {queue,accepted,diagnostics}=state,seen=new Set(state.seen);
  const enqueue=(id,path)=>{
    if(!validId(id)||seen.has(id))return;
    seen.add(id);queue.push({id,path});
  };
  for(const id of seeds)enqueue(id,[]);
  let head=0;
  const result=status=>({status,accepted,reads:state.reads,diagnostics,exhausted:status==='exhausted',checkpoint:status==='paused'?{queue:queue.slice(head),seen:[...seen],accepted,diagnostics,reads:state.reads}:null});
  if(await isSufficient(accepted))return result('sufficient');
  while(head<queue.length){
    if(!await canContinue())return result('paused');
    const {id,path}=queue[head];let item;
    try{item=await inspect(id,{depth:path.length+1,path:[...path]})}catch{item={id,ok:false,error:'READ_FAILED'}}
    if(item?.paused===true)return result('paused');
    head++;state.reads++;
    if(!item||item.id!==id||item.ok!==true){diagnostics.push({id,code:item?.error||'SOURCE_NOT_VERIFIED'});continue}
    if(item.evidence!=null)accepted.push({id,path:[...path,id],evidence:item.evidence});
    if(Array.isArray(item.links))for(const link of item.links)enqueue(link,[...path,id]);
    if(item.incomplete===true)diagnostics.push({id,code:'RELATIONS_INCOMPLETE'});
    if(await isSufficient(accepted))return result('sufficient');
  }
  return result(diagnostics.length?'incomplete':'exhausted');
}
// One isolated session per assignment, attempt and phase. Search results are
// locators only. The adapter handles pagination and source/authority verification.
export function createEvidenceSession({search,read,seeds=[],canContinue=()=>true}){
  if(typeof search!=='function'||typeof read!=='function'||typeof canContinue!=='function'||!Array.isArray(seeds)||!seeds.every(validId))throw Error('INVALID_EVIDENCE_SESSION');
  const allowed=new Set(seeds),receipts=new Map(),audit=[];
  let searches=0,reads=0,active=false,closed=false;
  async function perform(request){
    if(closed||active)throw Error('SESSION_NOT_AVAILABLE');
    if(!request||typeof request!=='object'||Array.isArray(request))throw Error('INVALID_EVIDENCE_REQUEST');
    active=true;
    try{
      if(request.kind==='search'){
        if(Object.keys(request).sort().join(',')!=='kind,query'||typeof request.query!=='string'||request.query.trim().length<3||request.query.length>140)throw Error('SEARCH_NOT_ALLOWED');
        if(!await canContinue())return {status:'paused',verifiedEvidence:false};
        searches++;
        const found=await search(request.query.trim());
        if(!Array.isArray(found))throw Error('SEARCH_UNVERIFIED');
        const candidates=[...new Set(found.filter(validId))];
        for(const locator of candidates)allowed.add(locator);
        audit.push({kind:'search',count:candidates.length});
        return {status:'candidates',candidates,verifiedEvidence:false,partial:true};
      }
      if(request.kind!=='read'||Object.keys(request).sort().join(',')!=='kind,locator'||!allowed.has(request.locator))throw Error('LOCATOR_NOT_AUTHORIZED');
      if(receipts.has(request.locator))return structuredClone(receipts.get(request.locator));
      if(!await canContinue())return {status:'paused',verifiedEvidence:false};
      reads++;
      const receipt=await read(request.locator);
      if(!validReceipt(receipt)||receipt.locator!==request.locator)throw Error('SOURCE_NOT_VERIFIED');
      const saved=structuredClone(receipt);receipts.set(request.locator,saved);audit.push({kind:'read',locator:saved.locator,revision:saved.revision,sha256:saved.sha256});
      return structuredClone(saved);
    }finally{active=false}
  }
  return Object.freeze({perform,close(){if(active)throw Error('SESSION_BUSY');closed=true;return structuredClone({receipts:[...receipts.values()],audit,searches,reads})}});
}
