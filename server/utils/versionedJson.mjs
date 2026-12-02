import fs from "node:fs/promises";
export const fileVersion = st => [st.dev, st.ino, st.size, st.mtimeMs, st.ctimeMs].join(":");
const cache = new Map();
// Read from the same open file whose version was inspected. Never share mutable objects.
export async function readVersionedJson(file) {
  const fd = await fs.open(file, "r");
  try {
    const version = fileVersion(await fd.stat());
    const hit = cache.get(file);
    if (hit?.version === version) return structuredClone(hit.value);
    const value = JSON.parse(await fd.readFile("utf8"));
    if (fileVersion(await fd.stat()) === version) {
      if (cache.size >= 128 && !cache.has(file)) cache.delete(cache.keys().next().value);
      cache.set(file, { version, value });
    }
    return structuredClone(value);
  } finally { await fd.close(); }
}
export function invalidateVersionedJson(file) { cache.delete(file); }
