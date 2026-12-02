import React from "react";
import ContactModalShell from "./ContactModalShell.jsx";

export default function ContactViewModal({ contact, onClose }) {
  if (!contact) return null;
  return (
    <ContactModalShell title={`Kontakt: ${contact.display_name || ""}`} onClose={onClose}>
      <div className="space-y-2 text-sm">
        <div><span className="font-medium">Funktion:</span> {contact.role_function || "—"}</div>
        <div><span className="font-medium">Organisation:</span> {contact.organization || "—"}</div>
        <div><span className="font-medium">Status:</span> {contact.is_active ? "Aktiv" : "Inaktiv"}</div>
        <div>
          <span className="font-medium">Sichtbar für:</span>{" "}
          {Array.isArray(contact.visible_roles) && contact.visible_roles.length ? contact.visible_roles.join(", ") : "alle Rollen"}
        </div>
        <div><span className="font-medium">Notizen:</span> {contact.notes || "—"}</div>
        <div className="pt-2">
          <div className="font-medium">Kanäle</div>
          <ul className="list-disc ml-5 mt-1">
            {(contact.channels || []).map((channel) => (
              <li key={channel.id || `${channel.type}-${channel.value}-${channel.label || ""}`}>
                {channel.type}: {channel.value} {channel.label ? `(${channel.label})` : ""}
                {" · "}{({ office: "Büro", on_call: "Bereitschaft", emergency: "Notruf" })[channel.availability] || "Nicht klassifiziert"}
                {" · "}{channel.verified_at && channel.verification_source ? `Bestätigt am ${channel.verified_at} (${channel.verification_source})` : "Unbestätigt"}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </ContactModalShell>
  );
}
