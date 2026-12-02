// Existing entries belong to an immutable private cache. Only the new record is cloned.
export function appendProtocolCache(previous, compact, next) {
  if(!Array.isArray(previous)||next.length!==previous.length+1||previous.some((item,i)=>item!==next[i]))
    throw new Error("Invalid append-only protocol cache transition");
  const entry=structuredClone(next.at(-1));
  const prefix=compact??JSON.stringify(previous);
  const text=prefix.slice(0,-1)+(previous.length?",":"")+JSON.stringify(entry)+"]";
  return {items:[...previous,entry],text};
}
