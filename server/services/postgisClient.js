/**
 * PostGIS Client Service
 * Creates pg Pool/Client connections with SSL, timeout, and maxRows support.
 */
import { geoPool } from "../db/runtime.mjs";

/**
 * Test the connection by running SELECT 1 and optionally SHOW server_version.
 */
export async function testConnection(config) {
  const pool = geoPool;
  const start = Date.now();
  const client = await pool.connect();
  try {
    const r1 = await client.query("SELECT 1 AS ok");
    let serverVersion = null;
    try {
      const r2 = await client.query("SHOW server_version");
      serverVersion = r2.rows?.[0]?.server_version || null;
    } catch {
      // SHOW may fail on some setups, ignore
    }
    const durationMs = Date.now() - start;
    return {
      success: true,
      ok: r1.rows?.[0]?.ok === 1,
      durationMs,
      serverVersion,
    };
  } finally {
    client.release();
  }
}

/**
 * Execute a SELECT query with maxRows enforcement.
 */
export async function executeQuery(config, sql) {
  // Security: only allow SELECT statements
  const trimmed = sql.trim();
  const upper = trimmed.toUpperCase();

  if (!upper.startsWith("SELECT") && !upper.startsWith("SHOW") && !upper.startsWith("EXPLAIN")) {
    throw new Error("Nur SELECT / SHOW / EXPLAIN Anweisungen sind erlaubt.");
  }

  // Block multi-statement (semicolon outside of string literals - simple heuristic)
  if (containsMultiStatement(trimmed)) {
    throw new Error("Mehrfach-Statements (;) sind nicht erlaubt.");
  }

  const maxRows = boundedRows(config.maxRows);
  const start = Date.now();
  const client = await geoPool.connect();
  try {
    await client.query("BEGIN READ ONLY");
    const timeout = Math.max(100, Math.min(60000, Math.trunc(Number(config.statementTimeoutMs) || 5000)));
    await client.query("SELECT set_config('statement_timeout',$1,true)", [String(timeout)]);
    const schema = geoSchema(config.schema || "public");
    await client.query("SELECT set_config('search_path',$1,true)", ["pg_catalog," + escapeIdent(schema) + ",public"]);
    let finalSql = trimmed;
    if (upper.startsWith("SELECT")) {
      finalSql = `SELECT * FROM (${trimmed.replace(/;$/, "")}) AS _limited LIMIT ${maxRows}`;
    }
    // Extended protocol rejects multiple commands regardless of SQL quoting.
    const result = await client.query({text:finalSql,queryMode:"extended"});
    await client.query("COMMIT");
    const rows = result.rows?.slice(0,maxRows) ?? [];
    return {success:true,columns:result.fields?.map(f=>f.name)??[],rows,rowCount:rows.length,durationMs:Date.now()-start};
  } catch(error) {
    await client.query("ROLLBACK").catch(()=>{});
    throw error;
  } finally {
    // Arbitrary admin SELECTs may change session-level state (e.g. advisory
    // locks or set_config); never return that physical connection to the pool.
    client.release(true);
  }
}

const GEO_SCHEMAS = new Set(["public","einfo","einfo_local"]);
function geoSchema(schema) {
  if (!GEO_SCHEMAS.has(schema)) throw new Error("Nur geografische Schemata sind zulässig");
  return schema;
}
function boundedRows(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.min(10000, Math.floor(n)) : 200;
}

function escapeIdent(id) {
  return '"' + id.replace(/"/g, '""') + '"';
}

/**
 * Simple heuristic: detect multiple statements by finding ; outside of single-quoted strings.
 */
function containsMultiStatement(sql) {
  let inString = false;
  let semicolonCount = 0;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "'") {
      // Handle escaped quotes ''
      if (inString && i + 1 < sql.length && sql[i + 1] === "'") {
        i++; // skip next
        continue;
      }
      inString = !inString;
    } else if (ch === ";" && !inString) {
      semicolonCount++;
      if (semicolonCount > 0) {
        // Check if there's meaningful content after the semicolon
        const rest = sql.slice(i + 1).trim();
        if (rest.length > 0) return true;
      }
    }
  }
  return false;
}

/**
 * List all user tables across all non-system schemas.
 * Returns schema-qualified names ("schema.tablename") so the admin can
 * manage every table in the database, not just the configured geo-schema.
 */
export async function listTables(config) {
  const pool = geoPool;
  const client = await pool.connect();
  try {
    const result = await client.query(
      `SELECT table_schema, table_name
       FROM information_schema.tables
       WHERE table_schema IN ('public','einfo','einfo_local')
         AND table_type = 'BASE TABLE'
       ORDER BY table_schema, table_name`
    );
    return result.rows.map((r) => `${r.table_schema}.${r.table_name}`);
  } finally {
    client.release();
  }
}

/**
 * Parse a possibly schema-qualified table name ("schema.table" or just "table").
 * Falls back to config.schema when no schema prefix is present.
 */
function parseTableName(config, tableName) {
  const dot = tableName.indexOf(".");
  if (dot !== -1) {
    return {
      schema: geoSchema(tableName.slice(0, dot)),
      table: tableName.slice(dot + 1),
    };
  }
  return { schema: geoSchema(config.schema || "public"), table: tableName };
}

/**
 * Get column definitions for a table (name, dataType, udtName, isNullable, isPrimaryKey).
 */
export async function getTableColumns(config, tableName) {
  const { schema, table } = parseTableName(config, tableName);
  const pool = geoPool;
  const client = await pool.connect();
  try {
    const colResult = await client.query(
      `SELECT column_name, data_type, udt_name, is_nullable, column_default
       FROM information_schema.columns
       WHERE table_schema = $1 AND table_name = $2
       ORDER BY ordinal_position`,
      [schema, table]
    );
    const pkResult = await client.query(
      `SELECT kcu.column_name
       FROM information_schema.table_constraints tc
       JOIN information_schema.key_column_usage kcu
         ON tc.constraint_name = kcu.constraint_name
         AND tc.table_schema = kcu.table_schema
       WHERE tc.constraint_type = 'PRIMARY KEY'
         AND tc.table_schema = $1
         AND tc.table_name = $2`,
      [schema, table]
    );
    const pkCols = new Set(pkResult.rows.map((r) => r.column_name));
    return colResult.rows.map((r) => ({
      name: r.column_name,
      dataType: r.data_type,
      udtName: r.udt_name,
      isNullable: r.is_nullable === "YES",
      columnDefault: r.column_default,
      isPrimaryKey: pkCols.has(r.column_name),
    }));
  } finally {
    client.release();
  }
}

/**
 * Get rows from a table, converting geometry/geography columns to WKT.
 */
export async function getTableRows(config, tableName, limit) {
  const { schema, table } = parseTableName(config, tableName);
  const maxRows = boundedRows(limit || config.maxRows);
  const pool = geoPool;
  const client = await pool.connect();
  const schemaEsc = escapeIdent(schema);
  const tableEsc = escapeIdent(table);
  try {
    const colResult = await client.query(
      `SELECT column_name, udt_name
       FROM information_schema.columns
       WHERE table_schema = $1 AND table_name = $2
       ORDER BY ordinal_position`,
      [schema, table]
    );
    const cols = colResult.rows;
    const selectParts = cols.map((c) => {
      if (c.udt_name === "geometry" || c.udt_name === "geography") {
        return `ST_AsText(${escapeIdent(c.column_name)}) AS ${escapeIdent(c.column_name)}`;
      }
      return escapeIdent(c.column_name);
    });
    const sql = `SELECT ${selectParts.join(", ")} FROM ${schemaEsc}.${tableEsc} LIMIT ${maxRows}`;
    const result = await client.query(sql);
    return {
      columns: cols.map((c) => c.column_name),
      rows: result.rows,
      rowCount: result.rows.length,
    };
  } finally {
    client.release();
  }
}

/**
 * Insert a row into a table. Geometry columns are wrapped with ST_GeomFromText.
 */
export async function insertRow(config, tableName, rowData) {
  const { schema, table } = parseTableName(config, tableName);
  const pool = geoPool;
  const client = await pool.connect();
  const schemaEsc = escapeIdent(schema);
  const tableEsc = escapeIdent(table);
  try {
    const colResult = await client.query(
      `SELECT column_name, udt_name
       FROM information_schema.columns
       WHERE table_schema = $1 AND table_name = $2
       ORDER BY ordinal_position`,
      [schema, table]
    );
    const geoColumns = new Set(
      colResult.rows
        .filter((c) => c.udt_name === "geometry" || c.udt_name === "geography")
        .map((c) => c.column_name)
    );
    const keys = Object.keys(rowData).filter(
      (k) => rowData[k] != null && rowData[k] !== ""
    );
    if (keys.length === 0) throw new Error("Keine Daten zum Einfügen.");
    const params = [];
    const valueParts = keys.map((k) => {
      if (geoColumns.has(k) && rowData[k]) {
        params.push(rowData[k]);
        return `ST_GeomFromText($${params.length})`;
      }
      params.push(rowData[k]);
      return `$${params.length}`;
    });
    const sql = `INSERT INTO ${schemaEsc}.${tableEsc} (${keys.map(escapeIdent).join(", ")}) VALUES (${valueParts.join(", ")}) RETURNING *`;
    const result = await client.query(sql, params);
    return result.rows[0];
  } finally {
    client.release();
  }
}

/**
 * Update a row in a table identified by pkValues. Geometry columns are wrapped with ST_GeomFromText.
 */
export async function updateRow(config, tableName, pkValues, rowData) {
  if (!pkValues || !Object.keys(pkValues).length) throw new Error("Primärschlüssel erforderlich");
  const { schema, table } = parseTableName(config, tableName);
  const pool = geoPool;
  const client = await pool.connect();
  const schemaEsc = escapeIdent(schema);
  const tableEsc = escapeIdent(table);
  try {
    const colResult = await client.query(
      `SELECT column_name, udt_name
       FROM information_schema.columns
       WHERE table_schema = $1 AND table_name = $2
       ORDER BY ordinal_position`,
      [schema, table]
    );
    const geoColumns = new Set(
      colResult.rows
        .filter((c) => c.udt_name === "geometry" || c.udt_name === "geography")
        .map((c) => c.column_name)
    );
    const pkSet = new Set(Object.keys(pkValues));
    const params = [];
    const setClauses = Object.entries(rowData)
      .filter(([k]) => !pkSet.has(k))
      .map(([k, v]) => {
        if (geoColumns.has(k) && v) {
          params.push(v);
          return `${escapeIdent(k)} = ST_GeomFromText($${params.length})`;
        }
        params.push(v === "" ? null : v);
        return `${escapeIdent(k)} = $${params.length}`;
      });
    if (setClauses.length === 0) throw new Error("Keine Felder zum Aktualisieren.");
    const whereClauses = Object.entries(pkValues).map(([k, v]) => {
      params.push(v);
      return `${escapeIdent(k)} = $${params.length}`;
    });
    const sql = `UPDATE ${schemaEsc}.${tableEsc} SET ${setClauses.join(", ")} WHERE ${whereClauses.join(" AND ")} RETURNING *`;
    const result = await client.query(sql, params);
    return result.rows[0];
  } finally {
    client.release();
  }
}

/**
 * Delete a row from a table identified by pkValues.
 */
export async function deleteRow(config, tableName, pkValues) {
  if (!pkValues || !Object.keys(pkValues).length) throw new Error("Primärschlüssel erforderlich");
  const { schema, table } = parseTableName(config, tableName);
  const pool = geoPool;
  const client = await pool.connect();
  const schemaEsc = escapeIdent(schema);
  const tableEsc = escapeIdent(table);
  try {
    const params = [];
    const whereClauses = Object.entries(pkValues).map(([k, v]) => {
      params.push(v);
      return `${escapeIdent(k)} = $${params.length}`;
    });
    const sql = `DELETE FROM ${schemaEsc}.${tableEsc} WHERE ${whereClauses.join(" AND ")}`;
    const result = await client.query(sql, params);
    return { deleted: result.rowCount };
  } finally {
    client.release();
  }
}
