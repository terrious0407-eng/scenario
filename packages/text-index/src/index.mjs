export function indexTextLinkNodes(nodes){
 const result=[];
 const visit=items=>{for(const node of items||[]){
  if(node.paragraph)for(const el of node.paragraph.elements||[]){
   const a=el.startIndex??node.startIndex??0,b=el.endIndex??node.endIndex??0;
   if(el.textRun?.content)result.push({a,b,text:el.textRun.content});
  }
  if(node.table)for(const rr of node.table.tableRows||[])for(const cc of rr.tableCells||[])visit(cc.content||[]);
 }};
 visit(nodes);
 // Only use binary search when document order and range ends are monotonic.
 const sorted=result.every((x,i)=>Number.isFinite(x.a)&&Number.isFinite(x.b)&&x.a<=x.b&&(!i||(result[i-1].a<=x.a&&result[i-1].b<=x.b)));
 return {result,sorted};
}
export function readIndexedTextLink(index,range){
 const {result,sorted}=index;
 let low=0,high=result.length,excerpt='';
 if(sorted)while(low<high){const mid=(low+high)>>>1;if(result[mid].b<=range.startIndex)low=mid+1;else high=mid;}
 for(let i=sorted?low:0;i<result.length;i++){
  const {a,b,text}=result[i];
  if(sorted&&a>=range.endIndex)break;
  if(b>range.startIndex&&a<range.endIndex){const left=Math.max(0,range.startIndex-a),right=Math.max(left,Math.min(b,range.endIndex)-a);excerpt+=text.slice(left,right);}
 }
 return excerpt;
}
