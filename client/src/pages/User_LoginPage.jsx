import React, { useEffect, useMemo, useState } from "react";
import DemoLoginStats from "../components/DemoLoginStats.jsx";
import CornerHelpLogout from "../components/CornerHelpLogout.jsx";
import { useMaintenance } from "../utils/useMaintenance.js";
import { useUserAuth } from "../components/User_AuthProvider.jsx";
import { User_masterState } from "../utils/User_auth.js";
import { loginEntry, WORKPLACE_MEDIA_QUERY } from "../utils/workplaceLogin.mjs";
import { keepDemoVideoOfferForNextPage } from "../utils/demoVideoOffer.mjs";
import { buildAppUrl, resolveAppBaseUrl } from "../utils/http.js";

const buildTargetUrl = (baseUrl, path) => {
  if (!path) return baseUrl;
  return buildAppUrl(path, baseUrl);
};

export default function User_LoginPage(){
  const { login } = useUserAuth();
  const [u,setU]=useState(""), [p,setP]=useState(""), [e,setE]=useState("");
  const [loading, setLoading] = useState(false);
  const maintenance = useMaintenance();
  const baseUrl = useMemo(() => resolveAppBaseUrl(), []);
  const [needsSetup, setNeedsSetup] = useState(false);

  useEffect(() => {
    let active = true;
    User_masterState().then(state => {
      if (active) setNeedsSetup(state?.hasMaster === false);
    }).catch(() => {}); // A failed lookup must not be treated as an empty installation.
    return () => { active = false; };
  }, []);

  const onLogin = async () => {
    if (loading || maintenance) return;
    setE("");
    setLoading(true);
    try{
      const payload = await login(u,p);
      const path = loginEntry(payload,window.matchMedia(WORKPLACE_MEDIA_QUERY).matches);
      const url = baseUrl ? buildTargetUrl(baseUrl, path) : path;
      if (new URL(url, window.location.href).pathname !== window.location.pathname) keepDemoVideoOfferForNextPage();
      window.location.href = url;
    }
    catch(err){
      setE(err.message||"Fehler");
    }
    finally {
      setLoading(false);
    }
  };

  const onSubmit = (ev)=>{
    ev.preventDefault();
    onLogin();
  };

  const isLocked = String(e||"").toUpperCase().includes("MASTER_LOCKED");

  return (
    <div className="min-h-screen flex flex-wrap items-center content-center justify-center gap-6 p-4 bg-gray-50">
      <CornerHelpLogout
        helpHref="/Hilfe.pdf"
        onAdd={() => { window.location.href = "/"; }}
        addTitle="Zur Einsatzübersicht"
      />
      <form onSubmit={onSubmit} className="bg-white shadow rounded-2xl p-6 w-[380px]">
        <div className="flex justify-center mb-4">
          <img src="/ESAS_logo.png" alt="Elektronisches Stabs- und Assistenzsystem" style={{ maxWidth: "180px", width: "100%" }} />
        </div>
        <h1 className="text-xl font-semibold mb-4">Anmeldung</h1>
        {maintenance && (
          <div role="alert" data-testid="maintenance" className="mb-4 rounded-lg border border-amber-400 bg-amber-50 p-3 text-sm text-amber-900">
            <p className="font-semibold">ESAS ist vorübergehend gesperrt</p>
            <p className="mt-1">{maintenance}</p>
            <p className="mt-1">Diese Seite gibt die Anmeldung danach von selbst frei.</p>
          </div>
        )}
        {needsSetup && (
          <p className="text-sm text-blue-700 mb-4">
            Noch kein Administrator angelegt. <a className="underline font-medium" href={buildTargetUrl(baseUrl, "/user-firststart")}>Ersteinrichtung öffnen</a>.
          </p>
        )}
        <label className="block mb-2 text-sm">Benutzername</label>
        <input
          className="w-full border rounded px-3 py-2 mb-3 disabled:bg-gray-100"
          disabled={Boolean(maintenance)}
          value={u}
          onChange={e=>setU(e.target.value)}
          autoFocus
          autoComplete="username"
        />
        <label className="block mb-2 text-sm">Passwort</label>
        <input
          className="w-full border rounded px-3 py-2 mb-3 disabled:bg-gray-100"
          disabled={Boolean(maintenance)}
          type="password"
          value={p}
          onChange={e=>setP(e.target.value)}
          autoComplete="current-password"
        />
        {e && <div className="text-red-600 text-sm mb-2">{e === "INVALID_CREDENTIALS" ? "Benutzername oder Passwort ungültig." : e}</div>}
        {isLocked && (
          <div className="text-sm text-blue-700 mb-2">
            Master ist gesperrt. <a className="underline" href="/user-firststart">Hier Master setzen/entsperren</a>.
          </div>
        )}
        <div className="h-px bg-gray-200 my-4" />
        <button
          type="submit"
          disabled={loading || Boolean(maintenance)}
          className="w-full rounded-xl py-2 border bg-gray-900 text-white transition hover:bg-gray-800 disabled:opacity-70 disabled:cursor-not-allowed"
        >
          {loading ? "Login …" : "Login"}
        </button>
        <p className="text-xs text-gray-500 mt-3">Gültig bis die Browser-Sitzung geschlossen wird.</p>
        <div className="text-center mt-4">
          {(() => {
            const version = import.meta.env.VITE_APP_VERSION;
            const sha = import.meta.env.VITE_GIT_SHA;
            const builtAt = import.meta.env.VITE_BUILD_TIME;
            const versionLabel = version ? `Version ${version}${sha ? ` (${sha})` : ""}` : "Version unbekannt";
            return (
              <>
                <p className="text-xs text-gray-400">{versionLabel}</p>
                {builtAt && <p className="text-xs text-gray-400">Build {builtAt}</p>}
              </>
            );
          })()}
        </div>
      </form>
      <DemoLoginStats/>
    </div>
  );
}
