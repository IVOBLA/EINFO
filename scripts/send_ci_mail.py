#!/usr/bin/env python3
"""SMTP notification for EINFO CI. Secrets stay in environment, never printed."""
import argparse
import html
import json
import os
from pathlib import Path
import smtplib
import ssl
from email.message import EmailMessage

REQUIRED = ("SMTP_HOST", "SMTP_PORT", "SMTP_USERNAME", "SMTP_PASSWORD", "MAIL_FROM", "MAIL_TO")

def smtp_config():
    missing = [key for key in REQUIRED if not os.environ.get(key, "").strip()]
    if missing:
        raise RuntimeError("Fehlende GitHub Secrets: " + ", ".join(missing))
    port = int(os.environ["SMTP_PORT"])
    if port not in (465, 587, 25, 2525):
        raise RuntimeError("SMTP_PORT: nur 465, 587, 25 oder 2525 erlaubt")
    recipients = [value.strip() for value in os.environ["MAIL_TO"].replace(";", ",").split(",") if value.strip()]
    if not recipients:
        raise RuntimeError("MAIL_TO enthält keine Empfänger")
    return port, recipients

def reports():
    output = []
    root = Path(os.environ.get("CI_REPORT_DIR", "night-reports"))
    if not root.is_dir():
        return output
    for path in sorted(root.rglob("realistic-report.json")):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            output.append((path.parent.name, data))
        except (OSError, ValueError) as exc:
            output.append((path.parent.name, {"report_error": type(exc).__name__}))
    return output

def format_report(smoke):
    repo = os.environ.get("GITHUB_REPOSITORY", "IVOBLA/EINFO")
    sha = os.environ.get("GITHUB_SHA", "unbekannt")
    run_id = os.environ.get("GITHUB_RUN_ID", "")
    run_url = f"https://github.com/{repo}/actions/runs/{run_id}" if run_id else "kein Workflow-Link"
    if smoke:
        title = "EINFO SMTP-Test – Testnachricht"
        body = "Der SMTP-Versand aus GitHub Actions wurde erfolgreich aufgerufen. Dies ist eine Testmail."
    else:
        large = os.environ.get("GROSSEINSATZ_RESULT", "unbekannt")
        endurance = os.environ.get("LANGZEIT_RESULT", "unbekannt")
        title = f"EINFO Nachtlasttests – Großeinsatz {large}, Langzeittest {endurance}"
        lines = [
            f"Realistischer Großeinsatz: {large}",
            f"Fünfstündiger Langzeittest: {endurance}",
        ]
        found = reports()
        if not found:
            lines.append("Keine auswertbaren Lasttest-Messwerte verfügbar. Workflow-Logs prüfen.")
        for name, result in found:
            lines.append(f"\nBericht {name}:")
            for key in ("mode", "durationSeconds", "requestedClients", "actionsPlanned",
                        "actionsCompleted", "actionsFailed", "integrityErrors",
                        "getP95Ms", "postP95Ms", "pollP95Ms", "hostMinFreeMiB"):
                if key in result:
                    lines.append(f"  {key}: {result[key]}")
            if "report_error" in result:
                lines.append(f"  Fehler: {result['report_error']}")
            for field in ("errors", "integrityErrors"):
                for detail in result.get(field, [])[:10]:
                    lines.append(f"  {field}: {str(detail)[:240]}")
        body = "\n".join(lines)
    text = f"{title}\n\n{body}\n\nRepository: {repo}\nGetesteter SHA: {sha}\nGitHub Actions: {run_url}\n"
    return title, text

def send(smoke):
    port, recipients = smtp_config()
    title, text = format_report(smoke)
    message = EmailMessage()
    message["Subject"] = title
    message["From"] = os.environ["MAIL_FROM"]
    message["To"] = ", ".join(recipients)
    message.set_content(text)
    message.add_alternative("<html><body><pre style='font:14px/1.5 sans-serif;white-space:pre-wrap'>" +
                            html.escape(text) + "</pre></body></html>", subtype="html")
    context = ssl.create_default_context()
    host = os.environ["SMTP_HOST"]
    if port == 465:
        with smtplib.SMTP_SSL(host, port, timeout=30, context=context) as smtp:
            smtp.login(os.environ["SMTP_USERNAME"], os.environ["SMTP_PASSWORD"])
            smtp.send_message(message)
    else:
        with smtplib.SMTP(host, port, timeout=30) as smtp:
            smtp.ehlo()
            smtp.starttls(context=context)
            smtp.ehlo()
            smtp.login(os.environ["SMTP_USERNAME"], os.environ["SMTP_PASSWORD"])
            smtp.send_message(message)
    print(f"SMTP: Versand an {len(recipients)} Empfänger von Server angenommen (Zustellung nicht verifiziert).")

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--smoke", action="store_true", help="Separate test email")
    args = parser.parse_args()
    try:
        send(args.smoke)
    except Exception as exc:
        # SMTP libraries may include server responses. Print type only to avoid leaking credentials.
        print(f"SMTP fehlgeschlagen: {type(exc).__name__}")
        raise SystemExit(1)
