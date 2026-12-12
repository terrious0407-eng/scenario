// Only opaque, already approved tickets enter this job. A fresh grant is required per analysis.
export async function runBatch(request,now=Date.now){
  const deadline=now()+105*60000;
  const seen=new Set();
  while(seen.size<10){
    if(now()>=deadline)throw Error('BATCH_WINDOW_CLOSED');
    const ticket=await request('next',undefined,true);
    if(!ticket)break;
    if(seen.has(ticket))throw Error('DUPLICATE_SELECTION');
    seen.add(ticket);
    await request('preflight',ticket,true);
    let failure;
    try{
      await request('start',ticket,true);
      await request('status',ticket,true);
    }catch(error){failure=error}
    try{
      // A lost start response can mean that the machine is already running.
      await request('stop',ticket,true);
    }catch(error){
      if(failure)throw new AggregateError([failure,error],'ANALYSIS_AND_SHUTDOWN_UNCONFIRMED');
      throw error;
    }
    if(failure)throw failure;
  }
  return seen.size;
}
