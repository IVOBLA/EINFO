/**
 * Admin PostGIS Routes
 * API endpoints for PostGIS configuration, testing, query execution, and log viewing.
 * All endpoints require Admin role.
 */
import express from "express";
import fs from "fs/promises";
import path from "path";
import { User_requireAdmin } from "../User_auth.mjs";
import {
  initConfigStore,
  loadConfig,
  saveConfig,
  sanitizeForFrontend,
  DEFAULT_GEO_KEYWORDS,
  DEFAULT_CRITICAL_INFRA_CATEGORY_NORMS,
} from "../services/postgisConfigStore.js";
import {
  getKeywordsFromDb,
  saveKeywordsToDb,
} from "../services/postgisKeywordsStore.js";
import {
  initLogger,
  createLogEntry,
  appendLog,
  getRecentLogs,
} from "../services/postgisLogger.js";
import {
  testConnection,
  executeQuery,
  listTables,
  getTableColumns,
  getTableRows,
  insertRow,
  updateRow,
  deleteRow,
} from "../services/postgisClient.js";

export default function createAdminPostgisRoutes({ dataDir, serverRoot }) {
  initConfigStore(dataDir);
  initLogger(serverRoot);

  const router = express.Router();
  router.use(express.json({ limit: "256kb" }));

  // ------ GET /config ------
  router.get("/config", User_requireAdmin, async (_req, res) => {
    try {
      const config = await loadConfig();
      // Load keywords from DB; fall back to defaults if DB not yet reachable
      let geoKeywords = DEFAULT_GEO_KEYWORDS;
      let criticalInfraCategoryNorms = DEFAULT_CRITICAL_INFRA_CATEGORY_NORMS;
      try {
        const dbKeywords = await getKeywordsFromDb(config);
        if (dbKeywords) {
          if (Array.isArray(dbKeywords.geoKeywords) && dbKeywords.geoKeywords.length > 0) {
            geoKeywords = dbKeywords.geoKeywords;
          }
          if (Array.isArray(dbKeywords.criticalInfraCategoryNorms) && dbKeywords.criticalInfraCategoryNorms.length > 0) {
            criticalInfraCategoryNorms = dbKeywords.criticalInfraCategoryNorms;
          }
        }
      } catch {
        // DB not yet reachable – return defaults so the UI still shows something meaningful
      }
      const frontend = sanitizeForFrontend(config);
      frontend.geoKeywords = geoKeywords;
      frontend.criticalInfraCategoryNorms = criticalInfraCategoryNorms;
      res.json({ ok: true, config: frontend });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // ------ POST /config ------
  router.post("/config", User_requireAdmin, async (req, res) => {
    try {
      const body = req.body || {};

      // Connection / logging fields go to JSON file (existing behaviour)
      const jsonAllowed = [
        "host", "port", "database", "user", "password", "schema",
        "sslMode", "statementTimeoutMs", "maxRows",
        "logSql", "logResponse", "logErrors", "persistLogs", "maskSensitive",
        "availability",
      ];
      const jsonUpdate = {};
      for (const key of jsonAllowed) {
        if (body[key] !== undefined) jsonUpdate[key] = body[key];
      }
      const saved = await saveConfig(jsonUpdate);

      // Keywords go to PostGIS DB table
      const dbUpdate = {};
      if (body.geoKeywords !== undefined) {
        const kw = Array.isArray(body.geoKeywords) ? body.geoKeywords : [];
        dbUpdate.geoKeywords = kw
          .map(k => (typeof k === "string" ? k.trim().toLowerCase() : ""))
          .filter(Boolean);
        if (dbUpdate.geoKeywords.length === 0) {
          dbUpdate.geoKeywords = [...DEFAULT_GEO_KEYWORDS];
        }
      }
      if (body.criticalInfraCategoryNorms !== undefined) {
        const norms = Array.isArray(body.criticalInfraCategoryNorms) ? body.criticalInfraCategoryNorms : [];
        dbUpdate.criticalInfraCategoryNorms = [
          ...new Set(norms.map(k => (typeof k === "string" ? k.trim() : "")).filter(Boolean)),
        ];
        if (dbUpdate.criticalInfraCategoryNorms.length === 0) {
          dbUpdate.criticalInfraCategoryNorms = [...DEFAULT_CRITICAL_INFRA_CATEGORY_NORMS];
        }
      }

      let geoKeywords = DEFAULT_GEO_KEYWORDS;
      let criticalInfraCategoryNorms = DEFAULT_CRITICAL_INFRA_CATEGORY_NORMS;
      if (Object.keys(dbUpdate).length > 0) {
        await saveKeywordsToDb(saved, dbUpdate);
      }
      // Re-read to confirm what's now in the DB
      try {
        const dbKeywords = await getKeywordsFromDb(saved);
        if (dbKeywords) {
          if (Array.isArray(dbKeywords.geoKeywords) && dbKeywords.geoKeywords.length > 0) {
            geoKeywords = dbKeywords.geoKeywords;
          }
          if (Array.isArray(dbKeywords.criticalInfraCategoryNorms) && dbKeywords.criticalInfraCategoryNorms.length > 0) {
            criticalInfraCategoryNorms = dbKeywords.criticalInfraCategoryNorms;
          }
        }
      } catch {
        // DB not reachable yet – use what we just tried to save (or defaults)
        if (dbUpdate.geoKeywords) geoKeywords = dbUpdate.geoKeywords;
        if (dbUpdate.criticalInfraCategoryNorms) criticalInfraCategoryNorms = dbUpdate.criticalInfraCategoryNorms;
      }

      const frontend = sanitizeForFrontend(saved);
      frontend.geoKeywords = geoKeywords;
      frontend.criticalInfraCategoryNorms = criticalInfraCategoryNorms;
      res.json({ ok: true, config: frontend });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // ------ POST /test ------
  router.post("/test", User_requireAdmin, async (req, res) => {
    const config = await loadConfig();
    const username = req.user?.username || req.user?.displayName || "admin";
    try {
      const result = await testConnection(config);
      const entry = createLogEntry({
        action: "test",
        sql: "SELECT 1 AS ok",
        durationMs: result.durationMs,
        rowCount: 1,
        success: true,
        config,
        user: username,
      });
      await appendLog(entry, config);
      res.json({
        ok: true,
        status: "CONNECTED",
        durationMs: result.durationMs,
        serverVersion: result.serverVersion,
        testedAt: new Date().toISOString(),
      });
    } catch (err) {
      const entry = createLogEntry({
        action: "test",
        sql: "SELECT 1 AS ok",
        success: false,
        error: err,
        config,
        user: username,
      });
      await appendLog(entry, config);
      res.json({
        ok: false,
        status: "FAILED",
        error: err.message || String(err),
        testedAt: new Date().toISOString(),
      });
    }
  });

  // ------ POST /query ------
  router.post("/query", User_requireAdmin, async (req, res) => {
    const config = await loadConfig();
    const username = req.user?.username || req.user?.displayName || "admin";
    const sql = (req.body?.sql || "").trim();

    if (!sql) {
      return res.status(400).json({ ok: false, error: "SQL darf nicht leer sein." });
    }
    if (sql.length > 10000) {
      return res.status(400).json({ ok: false, error: "SQL zu lang (max 10.000 Zeichen)." });
    }

    try {
      const result = await executeQuery(config, sql);
      const entry = createLogEntry({
        action: "query",
        sql,
        durationMs: result.durationMs,
        rowCount: result.rowCount,
        success: true,
        rows: result.rows,
        config,
        user: username,
      });
      await appendLog(entry, config);
      res.json({
        ok: true,
        columns: result.columns,
        rows: result.rows,
        rowCount: result.rowCount,
        durationMs: result.durationMs,
      });
    } catch (err) {
      const entry = createLogEntry({
        action: "query",
        sql,
        success: false,
        error: err,
        config,
        user: username,
      });
      await appendLog(entry, config);
      res.status(400).json({
        ok: false,
        error: err.message || String(err),
      });
    }
  });

  // ------ POST /healthcheck ------
  // Trigger immediate PostGIS availability check via chatbot API
  router.post("/healthcheck", User_requireAdmin, async (req, res) => {
    const username = req.user?.username || req.user?.displayName || "admin";
    try {
      const config = await loadConfig();
      const result = await testConnection(config);
      const entry = createLogEntry({
        action: "healthcheck",
        sql: "SELECT 1 AS ok",
        durationMs: result.durationMs,
        rowCount: 1,
        success: true,
        config,
        user: username,
      });
      await appendLog(entry, config);
      res.json({
        ok: true,
        status: "CONNECTED",
        durationMs: result.durationMs,
        checkedAt: new Date().toISOString(),
      });
    } catch (err) {
      const config = await loadConfig();
      const entry = createLogEntry({
        action: "healthcheck",
        sql: "SELECT 1 AS ok",
        success: false,
        error: err,
        config,
        user: username,
      });
      await appendLog(entry, config);
      res.json({
        ok: false,
        status: "FAILED",
        error: err.message || String(err),
        checkedAt: new Date().toISOString(),
      });
    }
  });

  // ------ POST /availability-reset ------
  // Reset availability cache (forces re-check on next request)
  router.post("/availability-reset", User_requireAdmin, async (req, res) => {
    const username = req.user?.username || req.user?.displayName || "admin";
    try {
      const config = await loadConfig();
      const entry = createLogEntry({
        action: "availability_reset",
        sql: "",
        success: true,
        config,
        user: username,
      });
      await appendLog(entry, config);
      // The actual reset happens in the chatbot process; this endpoint signals
      // that a reset was requested. The chatbot reads the config file's mtime.
      // Force a config file touch to trigger chatbot pool recreation.
      await saveConfig({});
      res.json({
        ok: true,
        message: "Availability cache reset signalled. Nächste Geo-Anfrage löst neuen Check aus.",
        resetAt: new Date().toISOString(),
      });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // ------ GET /logs ------
  router.get("/logs", User_requireAdmin, async (req, res) => {
    try {
      const limit = Number(req.query.limit) || 200;
      const ringLogs = getRecentLogs(limit);

      // Also read persistent file logs if enabled
      const config = await loadConfig();
      let fileLogs = [];

      if (config.persistLogs) {
        const logPath = path.join(serverRoot, "logs", "postgis.log");
        try {
          const raw = await fs.readFile(logPath, "utf8");
          const lines = raw.trim().split("\n");
          // Take last N lines (tail)
          const tail = lines.slice(-limit);
          for (const line of tail) {
            if (!line.trim()) continue;
            try {
              const entry = JSON.parse(line);
              // Normalize: map chatbot format (ts/ok/ms) to admin format (timestamp/success/durationMs)
              if (entry.ts && !entry.timestamp) entry.timestamp = entry.ts;
              if (entry.ok !== undefined && entry.success === undefined) entry.success = entry.ok;
              if (entry.ms !== undefined && entry.durationMs === undefined) entry.durationMs = entry.ms;
              // Derive action from kind for chatbot entries
              if (!entry.action && entry.kind === "query") entry.action = "chatbot_query";
              if (!entry.action && entry.source === "chatbot") entry.action = "chatbot_query";
              // Pass through params as-is (already structured Array from chatbot logger)
              // Pass through responsePreview; also map to sampleRows for UI compatibility
              if (entry.responsePreview && !entry.sampleRows) {
                entry.sampleRows = entry.responsePreview;
              }
              fileLogs.push(entry);
            } catch {
              // skip invalid JSONL lines
            }
          }
        } catch {
          // File not found or unreadable — that's fine
        }
      }

      // Merge ring buffer + file logs, deduplicate by timestamp+requestId, sort desc
      const seen = new Set();
      const merged = [];

      for (const entry of [...ringLogs, ...fileLogs]) {
        // Normalize all entries consistently
        if (entry.ts && !entry.timestamp) entry.timestamp = entry.ts;
        if (entry.ok !== undefined && entry.success === undefined) entry.success = entry.ok;
        if (entry.ms !== undefined && entry.durationMs === undefined) entry.durationMs = entry.ms;
        if (!entry.action && entry.kind === "query") entry.action = "chatbot_query";
        if (!entry.action && entry.source === "chatbot") entry.action = "chatbot_query";
        if (entry.responsePreview && !entry.sampleRows) entry.sampleRows = entry.responsePreview;

        const key = (entry.timestamp || entry.ts || "") + "|" + (entry.requestId || entry.kind || "");
        if (seen.has(key)) continue;
        seen.add(key);
        merged.push(entry);
      }

      // Sort by timestamp descending (newest first)
      merged.sort((a, b) => {
        const tA = a.timestamp || a.ts || "";
        const tB = b.timestamp || b.ts || "";
        return tB.localeCompare(tA);
      });

      // Apply limit
      const result = merged.slice(0, limit);

      res.json({ ok: true, logs: result });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // ------ GET /tables ------
  // List all user tables in the configured schema.
  router.get("/tables", User_requireAdmin, async (_req, res) => {
    try {
      const config = await loadConfig();
      const tables = await listTables(config);
      res.json({ ok: true, tables });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // ------ GET /table/:tableName/columns ------
  router.get("/table/:tableName/columns", User_requireAdmin, async (req, res) => {
    try {
      const config = await loadConfig();
      const { tableName } = req.params;
      if (!/^[a-zA-Z0-9_]+(\.[a-zA-Z0-9_]+)?$/.test(tableName)) {
        return res.status(400).json({ ok: false, error: "Ungültiger Tabellenname." });
      }
      const columns = await getTableColumns(config, tableName);
      res.json({ ok: true, columns });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // ------ GET /table/:tableName/rows ------
  router.get("/table/:tableName/rows", User_requireAdmin, async (req, res) => {
    try {
      const config = await loadConfig();
      const { tableName } = req.params;
      if (!/^[a-zA-Z0-9_]+(\.[a-zA-Z0-9_]+)?$/.test(tableName)) {
        return res.status(400).json({ ok: false, error: "Ungültiger Tabellenname." });
      }
      const limit = Number(req.query.limit) || undefined;
      const result = await getTableRows(config, tableName, limit);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // ------ POST /table/:tableName/rows ------
  // Insert a new row into a table.
  router.post("/table/:tableName/rows", User_requireAdmin, async (req, res) => {
    try {
      const config = await loadConfig();
      const { tableName } = req.params;
      if (!/^[a-zA-Z0-9_]+(\.[a-zA-Z0-9_]+)?$/.test(tableName)) {
        return res.status(400).json({ ok: false, error: "Ungültiger Tabellenname." });
      }
      const rowData = req.body || {};
      const row = await insertRow(config, tableName, rowData);
      res.json({ ok: true, row });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  // ------ PUT /table/:tableName/rows ------
  // Update a row identified by primary key values.
  // Body: { pk: { col: value, ... }, data: { col: value, ... } }
  router.put("/table/:tableName/rows", User_requireAdmin, async (req, res) => {
    try {
      const config = await loadConfig();
      const { tableName } = req.params;
      if (!/^[a-zA-Z0-9_]+(\.[a-zA-Z0-9_]+)?$/.test(tableName)) {
        return res.status(400).json({ ok: false, error: "Ungültiger Tabellenname." });
      }
      const { pk, data } = req.body || {};
      if (!pk || typeof pk !== "object") {
        return res.status(400).json({ ok: false, error: "pk (Primary Key Objekt) erforderlich." });
      }
      if (!data || typeof data !== "object") {
        return res.status(400).json({ ok: false, error: "data (Zeilendaten) erforderlich." });
      }
      const row = await updateRow(config, tableName, pk, data);
      res.json({ ok: true, row });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  // ------ DELETE /table/:tableName/rows ------
  // Delete a row identified by primary key values.
  // Body: { col: value, ... } (the PK values)
  router.delete("/table/:tableName/rows", User_requireAdmin, async (req, res) => {
    try {
      const config = await loadConfig();
      const { tableName } = req.params;
      if (!/^[a-zA-Z0-9_]+(\.[a-zA-Z0-9_]+)?$/.test(tableName)) {
        return res.status(400).json({ ok: false, error: "Ungültiger Tabellenname." });
      }
      const pkValues = req.body || {};
      if (Object.keys(pkValues).length === 0) {
        return res.status(400).json({ ok: false, error: "Primary Key Werte erforderlich." });
      }
      const result = await deleteRow(config, tableName, pkValues);
      res.json({ ok: true, deleted: result.deleted });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  return router;
}
