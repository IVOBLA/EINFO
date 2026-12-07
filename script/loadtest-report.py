"""Package the allowlisted diagnostic files without including raw test artifacts."""
import csv
import json
import pathlib
import sys
import zipfile


def read_json(path):
    if path.is_file():
        return json.loads(path.read_text(encoding="utf-8"))
    return {}


def write_json(path, content):
    path.write_text(json.dumps(content, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def write_csv(path, columns, rows):
    with path.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(columns)
        writer.writerows(rows)


def package(run, status):
    report_path = run / "realistic-report.json"
    report = read_json(report_path)
    system = read_json(run / "system-info.json")
    profile, backup, context = (run / "profile").read_text(encoding="utf-8").split()
    if not report:
        status = status or 1
        report = {"errors": [{"operation": "Runner hat keinen Messbericht erzeugt", "kind": "runner"}]}
    write_json(report_path, report)
    write_json(run / "system-info.json", system)
    metrics = report.get("http", {})
    http_rows = []
    for endpoint, metric in metrics.items():
        for outcome, count in metric["outcomes"].items():
            http_rows.append((endpoint, outcome, count, metric["p50"], metric["p95"], metric["p99"]))
    write_csv(run / "http-metrics.csv", ["endpoint", "outcome", "count", "p50_ms", "p95_ms", "p99_ms"], http_rows)
    sql_rows = [(sample["at"], group, row["datname"], json.dumps(row))
                for sample in report.get("sampledSql", [])
                for group in ("database", "activity") for row in sample[group]]
    sql_rows.extend((None, "delta", row["datname"], json.dumps(row)) for row in report.get("databaseDelta", []))
    write_csv(run / "sql-metrics.csv", ["utc", "group", "database", "metrics"], sql_rows)
    host_rows = [(sample["at"], sample["load1m"], sample["freeBytes"], json.dumps(sample))
                 for sample in report.get("sampledHost", [])]
    write_csv(run / "system-metrics.csv", ["utc", "load1m", "free_bytes", "metrics"], host_rows)
    write_json(run / "sql-fingerprints.json", report.get("sqlFingerprints", []))
    write_json(run / "websocket-metrics.json", report.get("websocket", {}))
    write_json(run / "backup-metrics.json", {
        "mode": backup, "configured": report.get("externalBackupConfigured"), "jobs": report.get("backupProbes", [])
    })
    write_json(run / "journal-integrity.json", {
        "checks": report.get("journals"), "errors": report.get("integrityErrors", [])
    })
    budgets = report.get("budgets", {})
    exceeded = [key for key, limit in budgets.items() if key.endswith("Ms")
                and report.get(key) is not None and report[key] >= limit]
    if budgets and report.get("actionsCompleted", 0) < budgets["minimumActions"]:
        exceeded.append("minimumActions")
    summary = {
        "runId": run.name, "profile": profile, "backup": backup, "context": context,
        "version": system.get("version"), "commit": system.get("commit"),
        "exitCode": status, "interrupted": status in (130, 143),
        "secondsPlanned": report.get("durationSeconds"), "secondsMeasured": report.get("actualDurationSeconds"),
        "operationsPlanned": report.get("actionsPlanned"), "operationsCompleted": report.get("actionsCompleted"),
        "operationsFailed": report.get("actionsFailed"), "budgetsExceeded": exceeded,
        "actionsPerMinute": round(60 * report.get("actionsCompleted", 0) / report["actualDurationSeconds"], 2)
        if report.get("actualDurationSeconds") else None,
        "reason": report.get("reason"),
        "httpRequests": sum(row[2] for row in http_rows),
        "httpFailures": sum(row[2] for row in http_rows if not row[1].startswith(("2", "3"))),
    }
    write_json(run / "summary.json", summary)
    (run / "summary.md").write_text(
        f"# EINFO-Lasttest {profile}\n\n"
        f"- Version und Commit: {summary['version']} ({summary['commit']})\n"
        f"- Exitcode: {status}\n"
        f"- Messdauer in Sekunden (Ist/Soll): {summary['secondsMeasured']} / {summary['secondsPlanned']}\n"
        f"- Erfolgreiche Aktionen (Ist/Soll): {summary['operationsCompleted']} / {summary['operationsPlanned']}\n"
        f"- Überschrittene Grenzwerte: {', '.join(exceeded) or 'keine erfasst'}\n",
        encoding="utf-8"
    )
    errors = [*report.get("errors", []), *report.get("integrityErrors", [])]
    if summary["reason"]:
        errors.append(summary["reason"])
    (run / "errors.log").write_text("".join(json.dumps(error, ensure_ascii=False) + "\n" for error in errors), encoding="utf-8")
    (run / "test-output.log").write_text(
        f"Profil {profile}, Sicherung {backup}, Stabszustand {context}, Exitcode {status}\n", encoding="utf-8"
    )
    archive = run.with_suffix(".zip")
    temporary = archive.with_suffix(".zip.tmp")
    files = ("summary.md", "summary.json", "system-info.json", "realistic-report.json", "http-metrics.csv",
             "sql-metrics.csv", "sql-fingerprints.json", "system-metrics.csv", "websocket-metrics.json",
             "backup-metrics.json", "journal-integrity.json", "errors.log", "test-output.log")
    with zipfile.ZipFile(temporary, "w", compression=zipfile.ZIP_DEFLATED) as output:
        for name in files:
            output.write(run / name, name)
    temporary.replace(archive)
    print(f"Ergebnis: {archive}")
    return status


if __name__ == "__main__":
    sys.exit(package(pathlib.Path(sys.argv[1]), int(sys.argv[2])))
