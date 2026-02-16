/**
 * Verification script for the "hide own message badge" feature.
 *
 * Validates that unread counting correctly excludes messages created
 * by the current role / current user.
 *
 * Run: node scripts/dev_test_unread_filter.mjs
 */

// -- Inline the relevant counting logic (mirrors UnreadProtocolIndicator) ----

function getLastChangeToken(item) {
  const history = Array.isArray(item?.history) ? item.history : [];
  for (let i = history.length - 1; i >= 0; i--) {
    const entry = history[i];
    if (!entry || (entry.action !== "create" && entry.action !== "update")) continue;
    const rawTs = Number(entry.ts);
    return Number.isFinite(rawTs) ? `ts:${rawTs}` : `idx:${i}:${entry.action}:${history.length}`;
  }
  return `init:${history.length}:${item?.nr ?? ""}`;
}

function computeUnreadCount(protocolData, roleId, seenEntries, user) {
  if (!roleId || !protocolData.length) return 0;
  const roleUpper = roleId.toUpperCase();
  const userIdentifiers = [user?.displayName, user?.username, user?.name, user?.id]
    .filter(Boolean)
    .map((v) => String(v).trim().toLowerCase());
  let count = 0;
  for (const item of protocolData) {
    if (!Array.isArray(item?.ergehtAn)) continue;
    const match = item.ergehtAn.some((r) => String(r).toUpperCase() === roleUpper);
    if (!match) continue;
    // Skip messages created by the current role
    const creatorRole = item.meta?.createdByRole;
    if (creatorRole && String(creatorRole).toUpperCase() === roleUpper) continue;
    // Fallback for older entries without meta.createdByRole
    if (!creatorRole && item.createdBy && userIdentifiers.length) {
      if (userIdentifiers.includes(String(item.createdBy).trim().toLowerCase())) continue;
    }
    const token = getLastChangeToken(item);
    const entryKey = String(item.nr ?? "");
    if (!entryKey) continue;
    const seenToken = seenEntries[entryKey];
    if (seenToken !== token) count++;
  }
  return count;
}

// -- Test data ---------------------------------------------------------------

const ROLE = "S2";
const USER = { id: 42, username: "max.m", displayName: "Max Mustermann" };
const SEEN = {}; // nothing seen yet

const protocol = [
  // A: ergehtAn contains S2, createdByRole = S2 => NOT counted
  {
    nr: 1,
    ergehtAn: ["S2", "S3"],
    meta: { createdByRole: "S2" },
    createdBy: "Max Mustermann",
    history: [{ ts: 1000, action: "create", by: "Max Mustermann" }],
  },
  // B: ergehtAn contains S2, createdByRole = S3 => counted (unread)
  {
    nr: 2,
    ergehtAn: ["S2"],
    meta: { createdByRole: "S3" },
    createdBy: "Anna Admin",
    history: [{ ts: 2000, action: "create", by: "Anna Admin" }],
  },
  // C: ergehtAn contains S2, createdByRole missing, createdBy matches user => NOT counted
  {
    nr: 3,
    ergehtAn: ["S2", "EL"],
    meta: {},
    createdBy: "Max Mustermann",
    history: [{ ts: 3000, action: "create", by: "Max Mustermann" }],
  },
  // D: ergehtAn contains S2, createdByRole missing, createdBy other => counted (unread)
  {
    nr: 4,
    ergehtAn: ["S2"],
    meta: {},
    createdBy: "Erika Extern",
    history: [{ ts: 4000, action: "create", by: "Erika Extern" }],
  },
];

// -- Run tests ---------------------------------------------------------------

const expected = 2; // only B and D
const actual = computeUnreadCount(protocol, ROLE, SEEN, USER);

console.log("=== Unread-Badge Self-Filter Verification ===\n");

const cases = [
  { label: "A", nr: 1, expect: "NOT counted", reason: "createdByRole === current role" },
  { label: "B", nr: 2, expect: "COUNTED",     reason: "createdByRole !== current role" },
  { label: "C", nr: 3, expect: "NOT counted", reason: "fallback: createdBy matches user" },
  { label: "D", nr: 4, expect: "COUNTED",     reason: "createdBy is someone else" },
];

for (const c of cases) {
  const single = computeUnreadCount([protocol.find((p) => p.nr === c.nr)], ROLE, SEEN, USER);
  const icon = single === 0 ? (c.expect === "NOT counted" ? "PASS" : "FAIL") : (c.expect === "COUNTED" ? "PASS" : "FAIL");
  console.log(`  [${icon}] Case ${c.label} (nr=${c.nr}): ${c.expect} — ${c.reason} (got ${single})`);
}

console.log(`\n  Total unread count: ${actual} (expected ${expected})`);
const ok = actual === expected;
console.log(`  Overall: ${ok ? "PASS" : "FAIL"}\n`);

if (!ok) process.exit(1);
