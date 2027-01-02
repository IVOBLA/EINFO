import React from "react";

/** Waagrechte Balken: Anmeldungen je Stabsstelle/Benutzer. Name und Zahl stehen als Text daneben. */
export default function LoginStatsChart({logins}){
  const max=Math.max(1,...logins.map(l=>l.count));
  return <ol className="space-y-2" aria-label="Anmeldungen je Stabsstelle">
    {logins.map(({label,count})=><li key={label} className="grid grid-cols-[minmax(0,9rem)_1fr] gap-x-3 items-center text-sm text-gray-800">
      <span className="leading-tight break-words">{label}</span>
      <span className="flex items-center gap-2 min-w-0 border-l border-gray-300" title={`${label}: ${count} ${count===1?"Anmeldung":"Anmeldungen"}`}>
        <span aria-hidden="true" className="h-4 rounded-r bg-[#1D3D6F]" style={{width:`calc((100% - 3rem) * ${count/max})`,minWidth:"3px"}}/>
        <span className="tabular-nums">{count}</span>
      </span>
    </li>)}
  </ol>;
}
