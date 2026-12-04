// Fixed-time whole-day intervals follow calendar dates, not elapsed seconds.
export function alignBackupSchedule(due,minutes,time,active,lastAt=0,allowPastFirst=false){
  if(active||minutes<1440||!time)return due;
  const [hour,minute]=time.split(":").map(Number);
  if(lastAt>0&&minutes%1440===0){
    const date=new Date(lastAt);
    date.setDate(date.getDate()+minutes/1440);
    date.setHours(hour,minute,0,0);
    return date.getTime();
  }
  const date=new Date(due);
  date.setHours(hour,minute,0,0);
  if(date.getTime()<due&&!(allowPastFirst&&!lastAt))date.setDate(date.getDate()+1);
  return date.getTime();
}
