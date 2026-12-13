// Generic, credential-free evidence discovery. All I/O and authority decisions
// belong to a private project adapter; discovery never changes a base manifest.
const bounded=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
const validId=x=>typeof x==='string'&&x.length>0&&x.length<=240;
const validReceipt=r=>r&&validId(r.locator)&&validId(r.revision)&&/^[a-f0-9]{64}$/.test(r.sha256||'')&&typeof r.excerpt==='string'&&r.excerpt.trim().length>0&&r.excerpt.length<=12000;
export async function walkLinkedEvidence({seeds,inspect,maxReads=8,maxDepth=2,maxAccepted=1}){
  if(!Array.isArray(seeds)||seeds.length>32||typeof inspect!=='function'||!bounded(maxReads,1,12)||!bounded(maxDepth,1,3)||!bounded(maxAccepted,1,4))throw Error('INVALID_DISCOVERY_BUDGET');
  const queued=new Set(),queue=[],accepted=[],diagnostics=[];
  const enqueue=(id,depth,path)=>{
    if(!validId(id)||queued.has(id)||depth>maxDepth||queue.length>=48)return;
    queued.add(id);queue.push({id,depth,path});
  };
  for(const id of seeds)enqueue(id,1,[]);
  let reads=0;
  while(queue.length&&reads<maxReads&&accepted.length<maxAccepted){
    const {id,depth,path}=queue.shift();reads++;
    let item;try{item=await inspect(id,{depth,path:[...path]})}catch{diagnostics.push({id,code:'READ_FAILED'});continue}
    if(!item||item.id!==id||item.ok!==true){diagnostics.push({id,code:'SOURCE_NOT_VERIFIED'});continue}
    if(item.evidence!=null)accepted.push({id,path:[...path,id],evidence:item.evidence});
    if(depth<maxDepth&&Array.isArray(item.links))for(const link of item.links.slice(0,16))enqueue(link,depth+1,[...path,id]);
  }
  return {accepted,reads,diagnostics,exhausted:queue.length===0,limited:queue.length>0&&reads===maxReads};
}
// Instance-scoped session. Search hits are locators, not evidence. Only the
// adapter may return a live-verified receipt. No arbitrary URL is fetched.
export function createEvidenceSession({search,read,seeds=[],maxSearches=3,maxReads=6,maxReceipts=4}){
  if(typeof search!=='function'||typeof read!=='function'||!Array.isArray(seeds)||seeds.length>32||!seeds.every(validId)||!bounded(maxSearches,1,5)||!bounded(maxReads,1,10)||!bounded(maxReceipts,1,8))throw Error('INVALID_EVIDENCE_SESSION');
  const allowed=new Set(seeds),receipts=new Map(),audit=[];
  let searches=0,reads=0,active=false,closed=false;
  async function perform(request){
    if(closed||active)throw Error('SESSION_NOT_AVAILABLE');
    if(!request||typeof request!=='object'||Array.isArray(request))throw Error('INVALID_EVIDENCE_REQUEST');
    active=true;
    try{
      if(request.kind==='search'){
        if(Object.keys(request).sort().join(',')!=='kind,query'||typeof request.query!=='string'||request.query.trim().length<3||request.query.length>140||searches>=maxSearches)throw Error('SEARCH_NOT_ALLOWED');
        searches++;
        const found=await search(request.query.trim());
        if(!Array.isArray(found))throw Error('SEARCH_UNVERIFIED');
        const candidates=[];
        for(const locator of found.slice(0,12))if(validId(locator)&&allowed.size<64){allowed.add(locator);if(!candidates.includes(locator))candidates.push(locator)}
        audit.push({kind:'search',count:candidates.length});
        return {candidates,verifiedEvidence:false,partial:true};
      }
      if(request.kind!=='read'||Object.keys(request).sort().join(',')!=='kind,locator'||!allowed.has(request.locator))throw Error('LOCATOR_NOT_AUTHORIZED');
      if(receipts.has(request.locator))return structuredClone(receipts.get(request.locator));
      if(reads>=maxReads||receipts.size>=maxReceipts)throw Error('READ_BUDGET_EXHAUSTED');
      reads++;
      const receipt=await read(request.locator);
      if(!validReceipt(receipt)||receipt.locator!==request.locator)throw Error('SOURCE_NOT_VERIFIED');
      const saved=structuredClone(receipt);receipts.set(request.locator,saved);audit.push({kind:'read',locator:saved.locator,revision:saved.revision,sha256:saved.sha256});
      return structuredClone(saved);
    }finally{active=false}
  }
  return Object.freeze({perform,close(){if(active)throw Error('SESSION_BUSY');closed=true;return structuredClone({receipts:[...receipts.values()],audit,searches,reads})}});
}
