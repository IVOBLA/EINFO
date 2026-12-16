import React,{useState} from "react";
import {CONTACT_STATUSES,contactRows,filterContactRows} from "../utils/s6ContactOverview.mjs";
import {CHANNEL_LABELS} from "./ResponsibleContactField.jsx";

const statusClass={missing:"bg-red-100 text-red-800",incomplete:"bg-amber-100 text-amber-900",present:"bg-green-100 text-green-800",hidden:"bg-slate-100 text-slate-700",stale:"bg-amber-100 text-amber-900"};
export default function S6ContactOverview({board,boardViewMode,canEdit,onEdit,onDetails}){
  const [filter,setFilter]=useState("open"),[query,setQuery]=useState("");
  const rows=contactRows(board,boardViewMode),visible=filterContactRows(rows,filter,query);
  const count=key=>filterContactRows(rows,key,"").length;
  return <div className="flex flex-col h-full min-h-0 p-2 gap-2">
    <div className="flex flex-wrap gap-2 items-center">
      {[["all","Alle Bereiche"],["open","Handlungsbedarf"],["complete","Kontakt vorhanden"],["missing","Kein Kontakt"],["incomplete","Kontaktmöglichkeit fehlt"],["hidden","Nicht freigegeben"],["stale","Stammkontakt fehlt"]].map(([key,label])=>
        <button key={key} type="button" aria-pressed={filter===key} onClick={()=>setFilter(key)}
          className={"rounded border px-2 py-1 text-sm "+(filter===key?"bg-blue-700 text-white":"bg-white text-slate-800")}>{label} ({count(key)})</button>)}
      <input aria-label="Kontaktübersicht durchsuchen" className="border rounded px-2 py-1 text-sm" placeholder="Bereich, Verantwortlicher suchen…" value={query} onChange={e=>setQuery(e.target.value)}/>
    </div>
    <p className="text-xs text-slate-600">{boardViewMode==="bawz"?"BAWZ: alle nicht archivierten Bereiche einschließlich Einsatzstellen, auch erledigte.":"Stab: nicht archivierte Abschnitte und freie Bereiche, auch erledigte."} {!canEdit&&"Kontaktbearbeitung nicht freigegeben (Kachel-Kontakt)."}</p>
    <div className="overflow-auto min-h-0 flex-1">
      <table className="w-full text-sm text-left">
        <thead className="sticky top-0 bg-slate-100"><tr>{["Bereich","Art","Status","Verantwortlicher","Kontaktmöglichkeit","Kontaktstatus","Aktion"].map(label=><th key={label} scope="col" className="p-2">{label}</th>)}</tr></thead>
        <tbody>{visible.map(({card,kind,label,status})=><tr key={card.id} className="border-b border-slate-200">
          <td className="p-2"><button type="button" className="text-blue-700 underline text-left" onClick={()=>onDetails(card)}>{card.humanId&&card.humanId+" · "}{card.content}</button></td>
          <td className="p-2">{kind}</td><td className="p-2">{label}</td>
          <td className="p-2">{card.responsible?.name||"—"}{card.responsible?.function&&<span className="block text-xs">{card.responsible.function}</span>}</td>
          <td className="p-2">{card.responsible?.channelHidden?"Nicht freigegeben":card.responsible?.channel?.value?<>{CHANNEL_LABELS[card.responsible.channel.type]||"Kontakt"}: {card.responsible.channel.value}</>:"—"}</td>
          <td className="p-2"><span className={"rounded px-2 py-1 inline-block "+statusClass[status]}>{CONTACT_STATUSES[status]}</span></td>
          <td className="p-2">{canEdit&&<button type="button" className="header-btn whitespace-nowrap" onClick={()=>onEdit(card)}>{status==="missing"?"Kontakt erfassen":"Kontakt bearbeiten"}</button>}</td>
        </tr>)}</tbody>
      </table>
      {!visible.length&&<p className="p-3 text-slate-600" role="status">{board?"Keine Bereiche für diesen Filter.":"Bereiche werden geladen…"}</p>}
    </div>
  </div>;
}
