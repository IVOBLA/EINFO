// Page over the existing visibility policy without loading the complete contact table.
export async function selectVisiblePage(fetchBatch, visible, {limit,offset=0,batchSize=256}) {
  if(!Number.isSafeInteger(limit)||limit<0||!Number.isSafeInteger(offset)||offset<0||
     !Number.isSafeInteger(batchSize)||batchSize<1)throw new Error("Ungültige Seitengröße");
  const page=[];
  let skipped=0,position=0;
  while(page.length<limit) {
    const rows=await fetchBatch(batchSize,position);
    for(const row of rows) {
      if(!visible(row))continue;
      if(skipped<offset){skipped++;continue;}
      page.push(row);
      if(page.length===limit)break;
    }
    if(rows.length<batchSize)break;
    position+=rows.length;
  }
  return page;
}
