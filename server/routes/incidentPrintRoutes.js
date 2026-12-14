import express from "express";
import {requireIncidentActionPermission} from "../utils/boardPermissions.mjs";
import path from "path";
import { fileURLToPath } from "url";
import puppeteer from "puppeteer";
import { User_requireAuth } from "../User_auth.mjs";
import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { expectedScope,expectedRevision } from "./operationalHttp.mjs";
import { isMailConfigured, sendMail } from "../utils/mailClient.mjs";
import { EINSATZ_PDF_DIR, ensurePdfDirectories } from "../utils/pdfPaths.mjs";
import { publicErrorStatus, publicErrorMessage, errorCode } from "../utils/publicError.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const INCIDENT_PDF_DIR = EINSATZ_PDF_DIR;
await ensurePdfDirectories(INCIDENT_PDF_DIR);


const BODY_LIMIT = "4mb";

function sanitizeIncidentId(value) {
  if (value == null) return "";
  const trimmed = String(value).trim();
  if (!trimmed) return "";
  const normalized = trimmed.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
  const safe = normalized.replace(/[^a-zA-Z0-9_.-]+/g, "-").replace(/-+/g, "-");
  const cleaned = safe.replace(/^-+/, "").replace(/-+$/, "");
  return cleaned;
}

async function renderIncidentPdf(html, outPath) {
  const browser = await puppeteer.launch({
    headless: "new",
    args: ["--no-sandbox", "--font-render-hinting=none"],
    executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
  });

  try {
    const page = await browser.newPage();
    // Größeren Viewport setzen – wichtig für korrekten Layout/Print
    await page.setViewport({ width: 1024, height: 1400, deviceScaleFactor: 2 });
    // Erst DOM aufbauen lassen …
    await page.setContent(html, { waitUntil: ["domcontentloaded"] });
    // … dann auf Netzwerk-Leerlauf warten (Bilder/Webfonts nachladen)
    try {
      await page.waitForNetworkIdle({ idleTime: 500, timeout: 5000 });
    } catch (_) {
      // tolerieren, PDF wird dennoch erzeugt
    }
    const pdfBuffer = await page.pdf({
      path: outPath || undefined,
      format: "A4",
      printBackground: true,
      margin: { top: "10mm", right: "10mm", bottom: "10mm", left: "10mm" },
    });
    return pdfBuffer;
  } finally {
    await browser.close();
  }
}

export function createIncidentPrintRouter({domain,render=renderIncidentPdf,deliver=sendMail,mailConfigured=isMailConfigured,requireAuth=User_requireAuth,pdfDir=INCIDENT_PDF_DIR}={}){
if(!domain)throw new TypeError("SQL incident print domain required");
const router=express.Router();
router.use(requireAuth);
function context(req){
  return {scope:expectedScope(req),revision:expectedRevision(req,true),id:req.params.incidentId};
}
async function checked(context,work){
  return domain.atomic({scope:context.scope,board:true},async tx=>{
    const row=await tx.incidents.get({id:context.id});
    if(row.revision!==context.revision)throw Object.assign(Error("Einsatzstelle wurde geändert. Bitte neu laden."),{status:409});
    return work(row);
  });
}
router.post(
  "/:incidentId/print",
  requireIncidentActionPermission,
  express.json({ limit: BODY_LIMIT }),
  async (req, res) => {
    try {
      const html = typeof req.body?.html === "string" ? req.body.html : "";
      const incidentId = sanitizeIncidentId(req.params.incidentId);

      if (!incidentId) {
        return res.status(400).json({ ok: false, error: "Einsatz-ID fehlt oder ist ungültig." });
      }
      if (!html.trim()) {
        return res.status(400).json({ ok: false, error: "HTML-Inhalt fehlt." });
      }

      const ctx=context(req);
      await checked(ctx,()=>null);
      const buffer=await render(html,null);
      const saved=await checked(ctx,async()=>{
        const fileName=`${ctx.id}-r${ctx.revision}-${randomUUID()}.pdf`,outPath=path.join(pdfDir,fileName);
        await fs.writeFile(outPath,buffer,{flag:"wx",mode:0o600});
        return {ok:true,file:fileName,filePath:outPath};
      });
      res.json(saved);
    } catch (err) {
      console.error("[incident-print] Fehler beim Speichern:", errorCode(err));
      res.status(publicErrorStatus(err)).json({ ok: false, error: publicErrorMessage(err) });
    }
  },
);

router.post(
  "/:incidentId/mail",
  requireIncidentActionPermission,
  express.json({ limit: BODY_LIMIT }),
  async (req, res) => {
    try {
      if (!(await mailConfigured())) return res.status(503).json({ ok: false, error: "mail_not_configured" });
    }catch(err){
      return res.status(503).json({ok:false,error:"mail_config_unavailable"});
    }

    try {
      const incidentIdParam = sanitizeIncidentId(req.params.incidentId || req.body?.incidentId);
      if (!incidentIdParam) {
        return res.status(400).json({ ok: false, error: "incident_id_missing" });
      }

      const html = typeof req.body?.html === "string" ? req.body.html : "";
      if (!html.trim()) {
        return res.status(400).json({ ok: false, error: "print_html_missing" });
      }

      const toRaw = req.body?.to;
      const ccRaw = req.body?.cc;
      const bccRaw = req.body?.bcc;
      const recipients = [];
      if (Array.isArray(toRaw)) recipients.push(...toRaw);
      else if (toRaw) recipients.push(toRaw);
      const cc = Array.isArray(ccRaw) ? ccRaw : ccRaw ? [ccRaw] : [];
      const bcc = Array.isArray(bccRaw) ? bccRaw : bccRaw ? [bccRaw] : [];
      if (!recipients.length && !cc.length && !bcc.length) {
        return res.status(400).json({ ok: false, error: "mail_missing_recipient" });
      }

      const ctx=context(req);
      const row=await checked(ctx,value=>value);
      const pdfBuffer = await render(html, null);
      const filename = `${sanitizeIncidentId(row?.human_id)||incidentIdParam}.pdf`;

      const subjectRaw = typeof req.body?.subject === "string" ? req.body.subject.trim() : "";
      const textBodyRaw = typeof req.body?.textBody === "string" ? req.body.textBody : "";
      const htmlBodyRaw = typeof req.body?.htmlBody === "string" ? req.body.htmlBody : "";
      const subject = subjectRaw || `Einsatzkarte ${incidentIdParam}`;
      const textBody = textBodyRaw.trim()
        ? textBodyRaw
        : `Im Anhang finden Sie die Einsatzkarte ${incidentIdParam}.`;
      const htmlBody = htmlBodyRaw.trim()
        ? htmlBodyRaw
        : `<p>Im Anhang finden Sie die Einsatzkarte <strong>${incidentIdParam}</strong>.</p>`;

      const mailResult = await checked(ctx,()=>deliver({
        to: recipients,
        cc,
        bcc,
        subject,
        text: textBody,
        html: htmlBody,
        attachments: [
          {
            filename,
            content: pdfBuffer,
            contentType: "application/pdf",
          },
        ],
      }));

      res.json({ ok: true, messageId: mailResult.messageId, accepted: mailResult.accepted, rejected: mailResult.rejected });
    } catch (err) {
      // Business errors (4xx) keep their user-facing message. SMTP/transport
      // errors may contain recipients, hosts or relay replies: log only the
      // error code and return a generic message.
      const status=Number.isInteger(err?.status)&&err.status>=400&&err.status<600?err.status:500;
      console.error("[incident-print] mail send failed:", err?.code || err?.name || "Error", status);
      res.status(status).json({ ok: false, error: "mail_send_failed", ...(status<500&&err?.message?{detail:err.message}:{}) });
    }
  },
);

return router;
}

export function attachIncidentPrintRoutes(app, base = "/api/incidents", options={}) {
  app.use(base, createIncidentPrintRouter(options));
}

export default attachIncidentPrintRoutes;
