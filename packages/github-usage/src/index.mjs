// Read-only GitHub account metering. No writes, arbitrary URLs, model calls or budget changes.
const base='https://api.github.com';
const endpoints=Object.freeze({billing:'usage',ai_credits:'ai_credit/usage',premium_requests:'premium_request/usage'});
const knownProducts=new Set(['actions','codespaces','packages','git lfs','git-lfs','copilot','copilot ai credits','models','github models','spark','github spark','github advanced security']);
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const finite=v=>typeof v==='number'&&Number.isFinite(v);
const validText=v=>typeof v==='string'&&v.length>0&&v.length<=160;
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
export class UsageError extends Error{constructor(code,httpStatus){super(code);this.name='UsageError';this.code=code;if(httpStatus)this.httpStatus=httpStatus}}
const need=(b,code)=>{if(!b)throw new UsageError(code)};
function period(args,now){
 need(object(args)&&Object.keys(args).every(k=>['year','month','day'].includes(k)),'INVALID_PERIOD');
 const year=args.year??now.getUTCFullYear(),month=args.month??now.getUTCMonth()+1,day=args.day;
 need(Number.isInteger(year)&&year>=2000&&year<=now.getUTCFullYear()&&Number.isInteger(month)&&month>=1&&month<=12,'INVALID_PERIOD');
 need(year<now.getUTCFullYear()||month<=now.getUTCMonth()+1,'FUTURE_PERIOD');
 if(day!==undefined){need(Number.isInteger(day)&&day>=1&&day<=new Date(Date.UTC(year,month,0)).getUTCDate(),'INVALID_PERIOD');need(Date.UTC(year,month-1,day)<=now.getTime(),'FUTURE_PERIOD')}
 return {year,month,...(day===undefined?{}:{day})};
}
function aggregate(data,kind){
 need(object(data)&&Array.isArray(data.usageItems)&&data.usageItems.length<=100000,'INVALID_REPORT');
 const groups=new Map();
 for(const row of data.usageItems){
  need(object(row)&&validText(row.product)&&validText(row.sku)&&validText(row.unitType),'INVALID_REPORT_ROW');
  const model=kind==='billing'?undefined:row.model;
  need(model===undefined||validText(model),'INVALID_REPORT_ROW');
  const fields=kind==='billing'?['quantity','grossAmount','discountAmount','netAmount']:['grossQuantity','discountQuantity','netQuantity','grossAmount','discountAmount','netAmount'];
  need(fields.every(k=>own(row,k)&&finite(row[k])),'INVALID_REPORT_ROW');
  const key=JSON.stringify([row.product,row.sku,row.unitType,model??null]);
  if(!groups.has(key))groups.set(key,{product:row.product,sku:row.sku,unitType:row.unitType,...(model===undefined?{}:{model}),...Object.fromEntries(fields.map(k=>[k,0]))});
  const group=groups.get(key);
  for(const k of fields){group[k]+=row[k];need(finite(group[k]),'INVALID_REPORT_TOTAL')}
 }
 return {groups:[...groups.values()].sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))),rowCount:data.usageItems.length,reportedProducts:[...new Set([...groups.values()].map(g=>g.product))].sort(),knownProductLabels:[...knownProducts]};
}
const limits=data=>{
 need(object(data)&&object(data.resources),'INVALID_RATE_LIMIT_REPORT');
 const resources={};
 for(const key of Object.keys(data.resources)){
  const v=data.resources[key];
  need(validText(key)&&object(v)&&['limit','used','remaining','reset'].every(k=>Number.isSafeInteger(v[k])&&v[k]>=0),'INVALID_RATE_LIMIT_REPORT');
  resources[key]={limit:v.limit,used:v.used,remaining:v.remaining,resetUnixSeconds:v.reset};
 }
 return {resources};
};
export function createUsageReader({username,token,fetcher=fetch,clock=()=>new Date()}){
 need(typeof username==='string'&&/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(username)&&typeof token==='string'&&token.length>=20&&!/[\r\n]/.test(token)&&typeof fetcher==='function','USAGE_CONFIGURATION_REQUIRED');
 return async function read(kind,args={}){
  need(kind==='rate_limit'||own(endpoints,kind),'UNKNOWN_USAGE_TOOL');
  const start=clock();need(start instanceof Date&&!Number.isNaN(start.getTime()),'INVALID_CLOCK');
  let selected,path;
  if(kind==='rate_limit'){need(object(args)&&Object.keys(args).length===0,'INVALID_ARGUMENTS');path='/rate_limit'}
  else{selected=period(args,start);path='/users/'+encodeURIComponent(username)+'/settings/billing/'+endpoints[kind]+'?'+new URLSearchParams(Object.entries(selected).map(([k,v])=>[k,String(v)]))}
  let response;
  try{response=await fetcher(base+path,{method:'GET',redirect:'error',signal:AbortSignal.timeout(15000),headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2026-03-10','User-Agent':'scenario-usage-reader'}})}catch{throw new UsageError('GITHUB_UNAVAILABLE')}
  if(!response.ok)throw new UsageError('GITHUB_HTTP_'+response.status,response.status);
  let data;try{data=await response.json()}catch{throw new UsageError('INVALID_GITHUB_RESPONSE')}
  const result=kind==='rate_limit'?limits(data):aggregate(data,kind);
  return {kind,retrievedAt:clock().toISOString(),...(selected?{period:selected,aggregation:'GitHub reported totals; billing can lag. Missing products are not confirmed zero. Quantities with different SKUs/units must not be summed. No remaining allowance inferred.'}:{aggregation:'Authenticated token rate-limit snapshot; not an account billing allowance.'}),...result};
 };
}
