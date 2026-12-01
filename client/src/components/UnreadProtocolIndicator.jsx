import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useUserAuth } from "./User_AuthProvider.jsx";
import {
  getLastChangeInfo,
  loadSeenEntries,
  resolveSeenStorageKey,
} from "../utils/protokollSeen.js";
import { playGong } from "../sound";

/**
 * Unread protocol badge for the Aufgabenboard header.
 *
 * Shows a clickable icon with a count badge when there are unread
 * protocol entries whose `ergehtAn` array contains the given roleId.
 *
 * Props:
 *  - roleId  : current role id string (e.g. "S2")
 *  - className: optional extra CSS classes
 */
export default function UnreadProtocolIndicator({ roleId, className, openInNewTab = true, scope = "role" }) {
  const { user } = useUserAuth() || {};
  const seenStorageKey = useMemo(() => resolveSeenStorageKey(user), [user]);
  const [seenEntries, setSeenEntries] = useState({});
  const [protocolData, setProtocolData] = useState([]);
  // Erst nach dem ersten erfolgreichen Laden wird der Ausgangsstand gemerkt. Vorher lief der
  // Ton-Effekt mit der leeren Startliste -> beim Laden galten ALLE Einträge als neu (Ton bei jedem Neuladen).
  const [protocolLoaded, setProtocolLoaded] = useState(false);
  const prevUnreadRef = useRef(0);
  const initialLoadRef = useRef(true);
  const prevKnownNrsRef = useRef(new Set());
  const savedTitleRef = useRef(null);
  const socketRef = useRef(null);

  // Load seen entries from localStorage
  useEffect(() => {
    if (!seenStorageKey) {
      setSeenEntries({});
      return;
    }
    setSeenEntries(loadSeenEntries(seenStorageKey));
  }, [seenStorageKey]);

  // Listen for storage events (cross-tab + same-tab seen updates)
  useEffect(() => {
    if (!seenStorageKey || typeof window === "undefined") return;
    const handleStorage = (event) => {
      if (event?.key === seenStorageKey) {
        setSeenEntries(loadSeenEntries(seenStorageKey));
      }
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, [seenStorageKey]);

  // Fetch protocol data
  const fetchProtocol = useCallback(async (signal) => {
    try {
      const res = await fetch("/api/protocol", {
        credentials: "include",
        signal,
      });
      if (!res.ok) return;
      const payload = await res.json();
      const items = Array.isArray(payload?.items) ? payload.items : [];
      setProtocolData(items);
      setProtocolLoaded(true);
    } catch (err) {
      if (err?.name === "AbortError") return;
    }
  }, []);

  // Initial load + periodic refresh
  useEffect(() => {
    const controller = new AbortController();
    fetchProtocol(controller.signal);
    const timer = setInterval(() => fetchProtocol(controller.signal), 30_000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [fetchProtocol]);

  // Socket.IO live updates
  useEffect(() => {
    let socket = null;
    let destroyed = false;

    async function connectSocket() {
      try {
        const { io } = await import("socket.io-client");
        if (destroyed) return;
        socket = io({
          path: "/socket.io",
          transports: ["websocket", "polling"],
          withCredentials: true,
        });
        socketRef.current = socket;
        socket.on("protocol:changed", () => {
          const controller = new AbortController();
          fetchProtocol(controller.signal);
        });
      } catch {
        // socket.io-client not available – degrade gracefully
      }
    }

    connectSocket();

    return () => {
      destroyed = true;
      if (socket) {
        socket.disconnect();
        socketRef.current = null;
      }
    };
  }, [fetchProtocol]);

  // Compute unread count (excluding messages created by the current role)
  const unreadCount = useMemo(() => {
    if (!roleId || !protocolData.length) return 0;
    const roleUpper = roleId.toUpperCase();
    const userIdentifiers = [user?.displayName, user?.username, user?.name, user?.id]
      .filter(Boolean)
      .map((v) => String(v).trim().toLowerCase());
    let count = 0;
    for (const item of protocolData) {
      if (!Array.isArray(item?.ergehtAn)) continue;
      const match = item.ergehtAn.some(
        (r) => String(r).toUpperCase() === roleUpper
      );
      if (!match) continue;
      // Skip messages created by the current role
      const creatorRole = item.meta?.createdByRole;
      if (creatorRole && String(creatorRole).toUpperCase() === roleUpper) continue;
      // Fallback for older entries without meta.createdByRole
      if (!creatorRole && item.createdBy && userIdentifiers.length) {
        if (userIdentifiers.includes(String(item.createdBy).trim().toLowerCase())) continue;
      }
      const changeInfo = getLastChangeInfo(item);
      const token = changeInfo.token;
      const entryKey = String(item.nr ?? "");
      if (!entryKey) continue;
      const seenToken = seenEntries[entryKey];
      if (seenToken !== token) count++;
    }
    return count;
  }, [roleId, protocolData, seenEntries, user]);

  // Sound: nur bei genuinely NEUEN Protokolleinträgen (neue NR, nicht nur Token-Änderung)
  useEffect(() => {
    if (!protocolLoaded) return;                 // Startliste (leer) ist kein Ausgangsstand
    const isInitial = initialLoadRef.current;
    const roleUpper = roleId ? roleId.toUpperCase() : "";
    const userIds = [user?.displayName, user?.username, user?.name, user?.id]
      .filter(Boolean)
      .map((v) => String(v).trim().toLowerCase());

    const currentNrs = new Set();
    for (const item of protocolData) {
      const nr = String(item?.nr ?? "");
      if (nr) currentNrs.add(nr);
    }

    if (!isInitial && roleUpper) {
      const prevKnown = prevKnownNrsRef.current;
      let hasNewRelevant = false;

      for (const item of protocolData) {
        const nr = String(item?.nr ?? "");
        if (!nr || prevKnown.has(nr)) continue;
        if (!Array.isArray(item?.ergehtAn)) continue;
        if (!item.ergehtAn.some((r) => String(r).toUpperCase() === roleUpper)) continue;
        const creatorRole = item.meta?.createdByRole;
        if (creatorRole && String(creatorRole).toUpperCase() === roleUpper) continue;
        if (!creatorRole && item.createdBy && userIds.length) {
          if (userIds.includes(String(item.createdBy).trim().toLowerCase())) continue;
        }
        hasNewRelevant = true;
        break;
      }

      if (hasNewRelevant) {
        playGong().catch(() => {});
      }
    }

    prevKnownNrsRef.current = currentNrs;
    prevUnreadRef.current = unreadCount;
    initialLoadRef.current = false;
  }, [protocolData, protocolLoaded, roleId, user, unreadCount]);

  // Update browser tab title
  useEffect(() => {
    if (savedTitleRef.current === null) {
      savedTitleRef.current = document.title;
    }
    if (unreadCount > 0) {
      document.title = `(${unreadCount}) Aufgaben`;
    } else {
      document.title = savedTitleRef.current || "Aufgaben";
    }
    return () => {
      if (savedTitleRef.current !== null) {
        document.title = savedTitleRef.current;
      }
    };
  }, [unreadCount]);

  // Don't render if nothing to show
  if (!unreadCount) return null;

  const tooltipText = `${unreadCount} ungelesene Meldung${unreadCount === 1 ? "" : "en"} für ${roleId} – klicken zum Öffnen (neuer Tab)`;

  const handleClick = () => {
    const targetHash = `/protokoll?role=${encodeURIComponent(roleId)}&scope=${encodeURIComponent(scope)}`;
    const url = `/#${targetHash}`;
    if (openInNewTab) {
      window.open(url, "_blank", "noopener,noreferrer");
    } else {
      window.location.href = url;
    }
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      title={tooltipText}
      aria-label={tooltipText}
      className={`relative inline-flex items-center justify-center w-9 h-9 rounded-lg
        bg-amber-100 hover:bg-amber-200 text-amber-700 border border-amber-300
        transition-colors focus:outline-none focus:ring-2 focus:ring-amber-400 ${className || ""}`}
    >
      {/* Bell icon */}
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="w-5 h-5"
      >
        <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
        <path d="M13.73 21a2 2 0 0 1-3.46 0" />
      </svg>
      {/* Badge */}
      <span
        className="absolute -top-1.5 -right-1.5 inline-flex items-center justify-center
          min-w-[20px] h-5 px-1 text-xs font-bold text-white bg-red-500 rounded-full
          ring-2 ring-white"
      >
        {unreadCount > 99 ? "99+" : unreadCount}
      </span>
    </button>
  );
}
