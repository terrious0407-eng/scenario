// Pure payload builders. The caller retains every approval, binding, concurrency,
 // version, verification, and rollback check; this module performs no network I/O.
export function workerVersionForm(metadata,source){
 const form=new FormData();
 form.set('metadata',JSON.stringify(metadata));
 form.append('index.js',new Blob([source],{type:'application/javascript+module'}),'index.js');
 return form;
}
export function deploymentBody(version,message){
 return JSON.stringify({strategy:'percentage',versions:[{version_id:version,percentage:100}],annotations:{'workers/message':message}});
}
export function bindingKeyList(bindings){
 return (bindings||[]).map(b=>b.name+':'+b.type).sort();
}
