// Only repeat reads, lease-bound cleanup.
export async function transient(send,wait){
  for(let attempt=0;;attempt++){
    try{
      const result=await send();
      if(attempt===2 || (result.status!==429 && result.status<500))return result;
    }catch(error){
      if(attempt===2)throw error;
    }
    await wait(1000*2**attempt);
  }
}
