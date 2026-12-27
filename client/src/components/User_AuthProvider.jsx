import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { resetLiveSockets,acquireLiveSocket,createLiveRefresh } from "../utils/liveSocket.js";
import {refreshRolePolicy} from "../auth/roleUtils.js";
import { resetProtocolLiveStore } from "../utils/protocolSnapshot.js";
import { User_me, User_login, User_logout } from "../utils/User_auth";
import { armDemoVideoOffer } from "../utils/demoVideoOffer.mjs";
import { fetchUiTheme, applyUiTheme, resetUiThemeToDefaults } from "../utils/uiTheme";

const Ctx = createContext(null);
export const useUserAuth = () => useContext(Ctx);

const DEFAULT_IDLE_TIMEOUT_MS = 15 * 60_000;
const ACTIVITY_EVENTS = [
  "mousemove",
  "mousedown",
  "keydown",
  "touchstart",
  "wheel",
];
const SKIP_LOGOUT_FLAG_KEY = "auth.skipLogoutOnUnload";

function normalizeSessionInfo(raw) {
  if (!raw || typeof raw !== "object") {
    return {
      idleTimeoutMs: DEFAULT_IDLE_TIMEOUT_MS,
      idleTimeoutSeconds: Math.round(DEFAULT_IDLE_TIMEOUT_MS / 1000),
      lastSeenIso: null,
      expiresAtIso: null,
    };
  }
  const rawMs = Number(raw.idleTimeoutMs);
  const rawSeconds = Number(raw.idleTimeoutSeconds);
  let idleTimeoutMs = Number.isFinite(rawMs) && rawMs > 0 ? rawMs : undefined;
  if (!idleTimeoutMs && Number.isFinite(rawSeconds) && rawSeconds > 0) {
    idleTimeoutMs = rawSeconds * 1000;
  }
  if (!idleTimeoutMs || !Number.isFinite(idleTimeoutMs) || idleTimeoutMs <= 0) {
    idleTimeoutMs = DEFAULT_IDLE_TIMEOUT_MS;
  }
  const idleTimeoutSeconds = Number.isFinite(rawSeconds) && rawSeconds > 0
    ? rawSeconds
    : Math.round(idleTimeoutMs / 1000);
  const lastSeenIso = typeof raw.lastSeenIso === "string" ? raw.lastSeenIso : null;
  const expiresAtIsoRaw = typeof raw.expiresAtIso === "string"
    ? raw.expiresAtIso
    : (typeof raw.expiresAt === "string" ? raw.expiresAt : null);
  return {
    idleTimeoutMs,
    idleTimeoutSeconds,
    lastSeenIso,
    expiresAtIso: expiresAtIsoRaw,
    // Vom Server bestimmt (reine Anzeige-Rolle ohne Schreibrechte): keine Inaktivitäts-Abmeldung.
    passiveDisplay: raw.passiveDisplay === true,
  };
}

export default function User_AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [workspaceState,setWorkspaceState]=useState({ready:false,workplaces:[]});
  const [authEpoch, setAuthEpoch] = useState(0);
  const [sessionInfo, setSessionInfo] = useState(null);
  const [ready, setReady] = useState(false);
  const lastActivityRef = useRef(Date.now());
  const idleLogoutRef = useRef(false);
  const skipLogoutOnUnloadRef = useRef(false);
  // Jede Änderung des Anmeldestands erhöht die Version. Die Abfrage "bin ich angemeldet?" beim Laden
  // der Seite darf eine inzwischen erfolgte Anmeldung nicht mehr überschreiben (langsames Netz).
  const authVersionRef = useRef(0);

  const applyAuthPayload = useCallback((payload) => {
    authVersionRef.current += 1;
    resetProtocolLiveStore();
    setWorkspaceState({ready:false,workplaces:[]});
    resetLiveSockets();
    setAuthEpoch(authVersionRef.current);
    if (payload && typeof payload === "object") {
      const { session, ...userData } = payload;
      setUser(userData);
      const normalized = normalizeSessionInfo(session);
      setSessionInfo(normalized);
      lastActivityRef.current = Date.now();
      return { user: userData, session: normalized };
    }
    setUser(null);
    setSessionInfo(null);
    lastActivityRef.current = Date.now();
    return { user: null, session: null };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const startVersion = authVersionRef.current;
    (async () => {
      try {
        const me = await User_me();
        if (!cancelled && authVersionRef.current === startVersion) applyAuthPayload(me);
      } catch {
        if (!cancelled && authVersionRef.current === startVersion) applyAuthPayload(null);
      } finally {
        if (!cancelled) setReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [applyAuthPayload]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      window.__APP_AUTH__ = window.__APP_AUTH__ || {};
      window.__APP_AUTH__.user = user || null;
      window.__APP_AUTH__.session = sessionInfo || null;
      if (user) {
        window.__USER__ = user;
        try {
          localStorage.setItem("auth.user", JSON.stringify(user));
        } catch {
          /* ignore */
        }
      } else {
        delete window.__USER__;
        try {
          localStorage.removeItem("auth.user");
        } catch {
          /* ignore */
        }
      }
    }
  }, [user, sessionInfo]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return () => {};
    }

    const markReloadIntent = () => {
      skipLogoutOnUnloadRef.current = true;
      try {
        window.sessionStorage?.setItem(SKIP_LOGOUT_FLAG_KEY, "1");
      } catch {
        /* ignore */
      }
    };

    const handleKeyDown = (event) => {
      if (!event) return;
      if (event.key === "F5") {
        markReloadIntent();
        return;
      }
      if (
        (event.key === "r" || event.key === "R") &&
        (event.ctrlKey || event.metaKey) &&
        !event.altKey
      ) {
        markReloadIntent();
      }
    };

    let originalReload = null;
    let reloadPatched = false;
    if (typeof window.location?.reload === "function") {
      originalReload = window.location.reload;
      try {
        window.location.reload = function reloadPatched(...args) {
          markReloadIntent();
          return originalReload.apply(this, args);
        };
        reloadPatched = true;
      } catch {
        originalReload = null;
      }
    }

    window.addEventListener("keydown", handleKeyDown, true);

    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
      if (reloadPatched && originalReload) {
        try {
          window.location.reload = originalReload;
        } catch {
          /* ignore */
        }
      }
      skipLogoutOnUnloadRef.current = false;
      try {
        window.sessionStorage?.removeItem(SKIP_LOGOUT_FLAG_KEY);
      } catch {
        /* ignore */
      }
    };
  }, []);



  // Theme laden und anwenden sobald user gesetzt ist
  useEffect(() => {
    if (!user) {
      resetUiThemeToDefaults();
      return;
    }
    let cancelled = false;
    fetchUiTheme()
      .then((theme) => { if (!cancelled) applyUiTheme(theme); })
      .catch(() => { /* Theme-Defaults gelten weiter */ });
    return () => { cancelled = true; };
  }, [user]);

  // One authenticated snapshot for the main routing and all corner menus.
  // The existing physical socket carries config invalidation, never permissions.
  useEffect(()=>{
    setWorkspaceState({ready:false,workplaces:[]});
    if(!user||["/status","/user-admin","/user-firststart","/user-login"].includes(window.location.pathname))return;
    let active=true,lease=null,retryTimer=null;
    const controller=new AbortController();
    const refresh=createLiveRefresh(async()=>{
      try{
        const r=await fetch("/api/workplaces",{credentials:"include",cache:"no-store",signal:AbortSignal.any([controller.signal,AbortSignal.timeout(10000)])});
        if(!r.ok)throw Error("Arbeitsansichten nicht verfügbar");
        const data=await r.json();
        if(!Array.isArray(data?.workplaces))throw Error("Ungültige Arbeitsansichten");
        if(active){
          clearTimeout(retryTimer);retryTimer=null;
          setWorkspaceState({ready:true,workplaces:data.workplaces,durationThresholds:data.durationThresholds});
        }
      }catch{
        // Keep the last confirmed permissions/layout, never redirect on a network failure.
        if(active&&!retryTimer)retryTimer=setTimeout(()=>{retryTimer=null;refresh.request();},2000);
      }
    });
    refresh.request();
    acquireLiveSocket().then(socket=>{
      if(!active){socket.disconnect();return;}
      lease=socket;
      socket.on("workplaces:changed",refresh.request);
      socket.on("roles:changed",()=>{refreshRolePolicy().finally(refresh.request);});
      socket.on("connect",refresh.request);
      socket.connect();
    }).catch(()=>{});
    window.addEventListener("focus",refresh.request);
    window.addEventListener("hashchange",refresh.request);
    return()=>{active=false;controller.abort();clearTimeout(retryTimer);refresh.close();lease?.disconnect();window.removeEventListener("focus",refresh.request);window.removeEventListener("hashchange",refresh.request);};
  },[user]);

  const login = useCallback(async (username, password) => {
    const payload = await User_login(username, password);
    // Neue Anmeldung: im Demomodus die Videoauswahl genau einmal anbieten.
    armDemoVideoOffer();
    applyAuthPayload(payload);
    return payload;
  }, [applyAuthPayload]);

  const logout = useCallback(async (options = {}) => {
    const opts = typeof options === "object" && options ? options : {};
    const silent = opts.silent === true;
    let error = null;
    try {
      await User_logout();
    } catch (err) {
      error = err;
      if (!silent) {
        console.error(err);
      }
    }
    applyAuthPayload(null);
    if (error && !silent) {
      throw error;
    }
    return true;
  }, [applyAuthPayload]);

  const markActivity = useCallback(() => {
    lastActivityRef.current = Date.now();
  }, []);

  useEffect(() => {
    if (!user) {
      idleLogoutRef.current = false;
      return () => {};
    }

    markActivity();

    const onActivity = (event) => {
      if (event?.type === "visibilitychange") {
        if (!document.hidden) markActivity();
        return;
      }
      markActivity();
    };

    ACTIVITY_EVENTS.forEach((ev) => document.addEventListener(ev, onActivity, true));
    window.addEventListener("focus", onActivity, true);
    document.addEventListener("visibilitychange", onActivity, true);

    let timer = null;
    const limit = sessionInfo?.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
    // Anzeige-Bildschirme (Lagedarstellung) bleiben ohne Benutzereingabe angemeldet.
    if (!sessionInfo?.passiveDisplay && Number.isFinite(limit) && limit > 0) {
      const interval = Math.min(60_000, Math.max(5_000, Math.floor(limit / 3)));
      timer = setInterval(() => {
        const threshold = sessionInfo?.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
        if (!Number.isFinite(threshold) || threshold <= 0) {
          return;
        }
        const idleFor = Date.now() - lastActivityRef.current;
        if (idleFor >= threshold && !idleLogoutRef.current) {
          idleLogoutRef.current = true;
          logout({ silent: true }).finally(() => {
            idleLogoutRef.current = false;
          });
        }
      }, interval);
    }

    return () => {
      ACTIVITY_EVENTS.forEach((ev) =>
        document.removeEventListener(ev, onActivity, true),
      );
      window.removeEventListener("focus", onActivity, true);
      document.removeEventListener("visibilitychange", onActivity, true);
      if (timer) clearInterval(timer);
    };
  }, [user, sessionInfo, markActivity, logout]);

  return (
    <Ctx.Provider value={{ user, ready, login, logout, session: sessionInfo, authEpoch, workspaceState }}>
      {children}
    </Ctx.Provider>
  );
}

export function User_SessionGate({ children, fallback }) {
  const { user, ready } = useUserAuth();
  if (!ready) return null;
  if (!user) return fallback ?? <div style={{ padding: 16 }}>Bitte einloggen…</div>;
  return children;
}
