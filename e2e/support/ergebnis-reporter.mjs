// Eigener Reporter: schreibt IMMER (auch bei fehlgeschlagenen Tests, Timeouts oder Abbruch) einen lesbaren Bericht
//   ergebnis/ergebnis-<Zeitstempel>.html   (eine Datei, ohne weitere Abhängigkeiten – einfach im Browser öffnen)
//   ergebnis/ergebnis-<Zeitstempel>.md     (Text, zum Weitergeben/Einfügen)
//   ergebnis/letzter-lauf.html / .md       (Kopie des jeweils letzten Laufs)
// Enthält je Test: Status, Dauer, Fehlertext, Hinweise (Annotations, z. B. Zeiten je Stelle) und Anhänge (Screenshots/Trace).
import fs from "node:fs";
import path from "node:path";

const strip = (s = "") => String(s).replace(/\u001b\[[0-9;]*m/g, "");
const esc = (s = "") => strip(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const sek = (ms) => `${(ms / 1000).toFixed(1)} s`;
const ICON = { passed: "✅", failed: "❌", timedOut: "⏱️", skipped: "⏭️", interrupted: "⛔", flaky: "⚠️" };

export default class ErgebnisReporter {
  constructor(opts = {}) { this.dir = opts.outputFolder || "ergebnis"; this.rows = []; this.start = Date.now(); }
  onBegin(config, suite) { this.config = config; this.total = suite.allTests().length; this.base = config.projects?.[0]?.use?.baseURL ?? ""; }
  onTestEnd(test, result) {
    const letzter = result.retry === (test.retries ?? 0) || result.status === "passed" || result.status === "skipped";
    if (!letzter && result.status !== "passed") return;
    const fehler = [...(result.errors ?? []), ...(result.error ? [result.error] : [])]
      .map((e) => strip(e.message || e.stack || "")).filter((v, i, a) => v && a.indexOf(v) === i);
    this.rows.push({
      titel: test.titlePath().filter(Boolean).slice(1).join(" › "),
      projekt: test.parent?.project?.()?.name ?? "",
      status: test.outcome() === "flaky" ? "flaky" : result.status,
      dauer: result.duration,
      fehler,
      hinweise: (test.annotations ?? []).map((a) => `${a.type}: ${a.description ?? ""}`),
      anhaenge: (result.attachments ?? []).filter((a) => a.path).map((a) => ({ name: a.name, path: a.path })),
    });
  }
  onError(error) { (this.laufFehler ??= []).push(strip(error.message || String(error))); }
  async onEnd(result) {
    const dir = path.resolve(this.dir);
    fs.mkdirSync(dir, { recursive: true });
    const rows = [...this.rows].sort((a, b) => a.titel.localeCompare(b.titel));
    const zahl = (st) => rows.filter((r) => r.status === st).length;
    const nichtGelaufen = Math.max(0, this.total - rows.length);
    const ok = rows.length > 0 && rows.every((r) => r.status === "passed" || r.status === "skipped") && !this.laufFehler?.length;
    const zeit = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const kopf = `${ok ? "✅ BESTANDEN" : "❌ FEHLGESCHLAGEN"} – ${rows.length} von ${this.total} Tests ausgeführt, ${zahl("passed")} bestanden, ${zahl("failed") + zahl("timedOut")} fehlgeschlagen${zahl("flaky") ? `, ${zahl("flaky")} instabil` : ""}${nichtGelaufen ? `, ${nichtGelaufen} nicht gelaufen` : ""} (${sek(Date.now() - this.start)}, Gesamtstatus ${result.status})`;

    // ---- Markdown
    const md = [`# Testergebnis ${new Date().toLocaleString("de-AT")}`, "", kopf, ""];
    if (this.base) md.push(`Zielsystem: ${this.base}`, "");
    if (this.laufFehler?.length) md.push("## Fehler des Testlaufs", ...this.laufFehler.map((f) => `\n\`\`\`\n${f}\n\`\`\``), "");
    md.push("| Status | Test | Dauer |", "|---|---|---|");
    for (const r of rows) md.push(`| ${ICON[r.status] ?? r.status} ${r.status} | ${r.titel} | ${sek(r.dauer)} |`);
    for (const r of rows.filter((x) => x.status !== "passed" && x.status !== "skipped")) {
      md.push("", `## ${ICON[r.status] ?? ""} ${r.titel}`, "");
      for (const f of r.fehler) md.push("```", f.slice(0, 3000), "```");
      if (r.hinweise.length) md.push("", ...r.hinweise.map((h) => `- ${h}`));
      if (r.anhaenge.length) md.push("", ...r.anhaenge.map((a) => `- Anhang ${a.name}: ${a.path}`));
    }
    const infos = rows.filter((r) => r.hinweise.length);
    if (infos.length) { md.push("", "## Hinweise / Zeiten je Stelle", ""); for (const r of infos) for (const h of r.hinweise) md.push(`- **${r.titel}** – ${h}`); }

    // ---- HTML
    const html = `<!doctype html><meta charset="utf-8"><title>Testergebnis</title>
<style>body{font:14px system-ui,sans-serif;margin:24px;max-width:1100px}h1{font-size:20px}.kopf{padding:10px 14px;border-radius:6px;font-weight:600;background:${ok ? "#d9f7e0" : "#fde0e0"}}
table{border-collapse:collapse;width:100%;margin:14px 0}td,th{border:1px solid #ccc;padding:4px 8px;text-align:left}pre{background:#f5f5f5;padding:8px;overflow:auto;white-space:pre-wrap}
details{margin:8px 0;border:1px solid #ddd;border-radius:6px;padding:6px 10px}summary{cursor:pointer;font-weight:600}.f{border-color:#e99}</style>
<h1>Testergebnis ${esc(new Date().toLocaleString("de-AT"))}</h1><div class="kopf">${esc(kopf)}</div>${this.base ? `<p>Zielsystem: ${esc(this.base)}</p>` : ""}
${this.laufFehler?.length ? `<h2>Fehler des Testlaufs</h2>${this.laufFehler.map((f) => `<pre>${esc(f)}</pre>`).join("")}` : ""}
<table><tr><th>Status</th><th>Test</th><th>Dauer</th></tr>${rows.map((r) => `<tr><td>${ICON[r.status] ?? ""} ${esc(r.status)}</td><td>${esc(r.titel)}</td><td>${sek(r.dauer)}</td></tr>`).join("")}</table>
${rows.map((r) => `<details class="${r.status === "passed" ? "" : "f"}" ${r.status !== "passed" && r.status !== "skipped" ? "open" : ""}><summary>${ICON[r.status] ?? ""} ${esc(r.titel)} – ${sek(r.dauer)}</summary>
${r.fehler.map((f) => `<pre>${esc(f.slice(0, 4000))}</pre>`).join("")}${r.hinweise.length ? `<ul>${r.hinweise.map((h) => `<li>${esc(h)}</li>`).join("")}</ul>` : ""}${r.anhaenge.length ? `<ul>${r.anhaenge.map((a) => `<li>${esc(a.name)}: ${esc(a.path)}</li>`).join("")}</ul>` : ""}</details>`).join("")}`;

    for (const [name, inhalt] of [["html", html], ["md", md.join("\n")]]) {
      fs.writeFileSync(path.join(dir, `ergebnis-${zeit}.${name}`), inhalt);
      fs.writeFileSync(path.join(dir, `letzter-lauf.${name}`), inhalt);
    }
    console.log(`\nBericht: ${path.join(dir, "letzter-lauf.html")}  (Text: letzter-lauf.md)\n${kopf}`);
  }
  printsToStdio() { return false; }
}
