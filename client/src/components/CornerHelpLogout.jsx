import React, { useEffect, useState } from "react";
import { useUserAuth } from "./User_AuthProvider.jsx";
import User_LogoffButton from "./User_LogoffButton.jsx";

export default function CornerHelpLogout({
  helpHref,
  helpLabel = "i",
  helpTitle = "Hilfe",
  helpClassName = "",
  navButtons = [],
  onAdd,
  addLabel = "＋",
  addTitle = "Neuen Eintrag anlegen",
  addClassName = "",
  addDisabled = false,
  className = "",
  logoffClassName = "",
  // false = ohne Abmelde-Button (z. B. Statusseite am Wandmonitor)
  showLogoff = true,
  children,
}) {
  const { user } = useUserAuth() || {};
  const [journalAccess, setJournalAccess] = useState(false);
  const [workplaces,setWorkplaces]=useState([]);
  const [desktop,setDesktop]=useState(()=>window.matchMedia("(min-width: 768px) and (pointer: fine)").matches);
  const [hash,setHash]=useState(window.location.hash);
  useEffect(()=>{
    const media=window.matchMedia("(min-width: 768px) and (pointer: fine)");
    const change=()=>setDesktop(media.matches);
    const routeChange=()=>setHash(window.location.hash);
    media.addEventListener("change",change);
    window.addEventListener("hashchange",routeChange);
    return()=>{media.removeEventListener("change",change);window.removeEventListener("hashchange",routeChange);};
  },[]);
  useEffect(()=>{
    setWorkplaces([]);
    if(!user||!desktop||!showLogoff||window.location.pathname==="/status"||window.location.pathname==="/user-admin")return;
    const controller=new AbortController();
    fetch("/api/workplaces",{credentials:"include",cache:"no-store",signal:controller.signal})
      .then(r=>r.ok?r.json():null).then(data=>{if(!controller.signal.aborted)setWorkplaces(data?.workplaces??[]);}).catch(()=>{});
    return()=>controller.abort();
  },[user,desktop,showLogoff,hash]);
  const needsJournalCheck = Array.isArray(navButtons) && navButtons.some(btn => btn?.permission === "protokolle");
  useEffect(() => {
    setJournalAccess(false);
    if (!needsJournalCheck || !user) return;
    const controller = new AbortController();
    fetch("/api/protokolle/access", { credentials: "include", cache: "no-store", signal: controller.signal })
      .then(res => { if (!controller.signal.aborted) setJournalAccess(res.ok); })
      .catch(() => {});
    return () => controller.abort();
  }, [needsJournalCheck, user]);
  const showHelp = Boolean(helpHref);
  const showAdd = typeof onAdd === "function";
  const visibleNavButtons = Array.isArray(navButtons)
    ? navButtons.filter((btn) =>
        btn && btn.label && (btn.permission !== "protokolle" || journalAccess) && (typeof btn.onClick === "function" || btn.href)
      )
    : [];
  if(desktop)for(const w of workplaces){
    const target="#/arbeitsplatz/"+w.id;
    if(hash!==target)visibleNavButtons.push({key:"workplace:"+w.id,label:w.id,title:"Zum Arbeitsplatz "+w.label,href:"/"+target});
  }
  const containerClasses = [
    "fixed",
    "bottom-4",
    "right-4",
    "flex",
    "flex-col",
    "items-end",
    "gap-3",
    "z-50",
    "pointer-events-none",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={containerClasses}>
      {showAdd && (
        <button
          type="button"
          onClick={onAdd}
          disabled={addDisabled}
          title={addTitle || addLabel}
          aria-label={addTitle || addLabel}
          className={[
            "pointer-events-auto",
            "floating-action",
            "fab",
            addClassName,
          ]
            .filter(Boolean)
            .join(" ")}
        >
          <span aria-hidden="true">{addLabel}</span>
        </button>
      )}
      {visibleNavButtons.map((btn, idx) => {
        const label = btn.label;
        const title = btn.title || btn.label;
        const className = [
          "pointer-events-auto",
          "floating-action",
          "nav-btn",
          btn.className,
        ]
          .filter(Boolean)
          .join(" ");

        if (btn.href) {
          return (
            <a
              key={btn.key || idx}
              href={btn.href}
              title={title}
              aria-label={title}
              className={className}
            >
              <span aria-hidden="true">{label}</span>
            </a>
          );
        }

        return (
          <button
            key={btn.key || idx}
            type="button"
            onClick={btn.onClick}
            title={title}
            aria-label={title}
            className={className}
          >
            <span aria-hidden="true">{label}</span>
          </button>
        );
      })}
      {children}
      {showHelp && (
        <a
          href={helpHref}
          target="_blank"
          rel="noopener noreferrer"
          title={helpTitle || helpLabel}
          aria-label={helpTitle || helpLabel}
          className={[
            "pointer-events-auto",
            "floating-action",
            "help-btn",
            helpClassName,
          ]
            .filter(Boolean)
            .join(" ")}
        >
          <span aria-hidden="true">{helpLabel}</span>
        </a>
      )}
      {showLogoff && (
        <User_LogoffButton
          className={`pointer-events-auto floating-action logoff-btn ${logoffClassName}`.trim()}
        />
      )}
    </div>
  );
}
