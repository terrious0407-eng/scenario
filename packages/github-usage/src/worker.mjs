// Stateless Streamable HTTP MCP endpoint for legacy initialize-capable clients.
// Deploy only behind a trusted authentication setup; the separate ingress bearer is never the GitHub PAT.
import {createUsageReader,UsageError} from './index.mjs';
const versions=['2025-11-25','2025-06-18','2025-03-26'];
const schema={type:'object',properties:{year:{type:'integer',minimum:2000},month:{type:'integer',minimum:1,maximum:12},day:{type:'integer',minimum:1,maximum:31}},additionalProperties:false};
const tools=[
 {name:'github_billing_usage',description:'Read GitHub reported Actions, Codespaces, Packages and other metered product usage for a UTC period. Does not infer remaining allowances.',inputSchema:schema},
 {name:'github_ai_credit_usage',description:'Read GitHub AI credit usage for an eligible individual account.',inputSchema:schema},
 {name:'github_premium_request_usage',description:'Read GitHub historical premium request usage if supported.',inputSchema:schema},
 {name:'github_api_rate_limit',description:'Read GitHub API rate-limit counters for the configured read-only credential.',inputSchema:{type:'object',properties:{},additionalProperties:false}}
].map(t=>({...t,annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:true}}));
const kinds={github_billing_usage:'billing',github_ai_credit_usage:'ai_credits',github_premium_request_usage:'premium_requests',github_api_rate_limit:'rate_limit'};
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const plain=(status,extra={})=>new Response(null,{status,headers:{...headers,...extra}});
const json=(data,status=200)=>Response.json(data,{status,headers});
const reply=(id,result)=>json({jsonrpc:'2.0',id,result});
const err=(id,code,message,status=200)=>json({jsonrpc:'2.0',id,error:{code,message}},status);
const result=v=>({content:[{type:'text',text:JSON.stringify(v)}],structuredContent:v,isError:false});
const toolError=e=>({content:[{type:'text',text:JSON.stringify({status:'unavailable',code:e instanceof UsageError?e.code:'USAGE_UNAVAILABLE',...(e instanceof UsageError&&e.httpStatus?{httpStatus:e.httpStatus}:{})})}],isError:true});
async function authorize(request,env){
 if(!/^[a-f0-9]{64}$/.test(env.MCP_INGRESS_SHA256??''))return false;
 const m=(request.headers.get('Authorization')??'').match(/^Bearer ([A-Za-z0-9_-]{43,128})$/);
 if(!m)return false;
 const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(m[1])));
 let difference=0;for(let i=0;i<32;i++)difference|=digest[i]^parseInt(env.MCP_INGRESS_SHA256.slice(i*2,i*2+2),16);
 return difference===0;
}
async function body(request){
 const length=request.headers.get('content-length');
 if(length!==null&&(!/^\d+$/.test(length)||Number(length)>8192))throw Error('body');
 if(!request.body)throw Error('body');
 const reader=request.body.getReader();let n=0;const chunks=[];
 try{for(;;){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>8192){await reader.cancel();throw Error('body')}chunks.push(value)}}finally{reader.releaseLock()}
 const bytes=new Uint8Array(n);let p=0;for(const c of chunks){bytes.set(c,p);p+=c.length}return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
}
export async function handleMcp(request,env,{fetcher=fetch,clock=()=>new Date()}={}){
 const url=new URL(request.url);if(url.pathname!=='/mcp'||url.search)return plain(404);
 // Reject unexpected browser origins; server-to-server requests need no Origin.
 const origin=request.headers.get('Origin');if(origin&&origin!==env.MCP_ALLOWED_ORIGIN)return plain(403);
 if(!await authorize(request,env))return plain(401,{'WWW-Authenticate':'Bearer'});
 if(request.method!=='POST')return plain(405,{'Allow':'POST'});
 if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')??''))return plain(415);
 const version=request.headers.get('MCP-Protocol-Version');if(version&&!versions.includes(version))return plain(400);
 let message;try{message=await body(request)}catch{return err(null,-32700,'Invalid or oversized JSON',400)}
 if(!object(message)||message.jsonrpc!=='2.0'||typeof message.method!=='string')return err(null,-32600,'Invalid request',400);
 const id=message.id;
 if(id===undefined){return message.method.startsWith('notifications/')?plain(202):err(null,-32600,'Request ID required',400)}
 if(typeof id!=='string'&&!Number.isSafeInteger(id))return err(null,-32600,'Invalid request ID',400);
 const params=message.params??{};if(!object(params))return err(id,-32602,'Invalid parameters');
 switch(message.method){
  case 'initialize':return reply(id,{protocolVersion:versions.includes(params.protocolVersion)?params.protocolVersion:versions[0],capabilities:{tools:{}},serverInfo:{name:'scenario-github-usage',version:'0.1.0'}});
  case 'ping':return reply(id,{});
  case 'tools/list':return reply(id,{tools});
  case 'tools/call':{
   if(typeof params.name!=='string'||!Object.hasOwn(kinds,params.name)||Object.keys(params).some(k=>!['name','arguments','_meta'].includes(k)))return err(id,-32602,'Unknown tool or invalid parameters');
   try{const read=createUsageReader({username:env.GITHUB_USAGE_USERNAME,token:env.GITHUB_USAGE_TOKEN,fetcher,clock});return reply(id,result(await read(kinds[params.name],params.arguments??{})))}catch(e){return reply(id,toolError(e))}
  }
  default:return err(id,-32601,'Method not found');
 }
}
export default {fetch:handleMcp};
