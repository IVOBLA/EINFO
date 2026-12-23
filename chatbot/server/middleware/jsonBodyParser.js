import express from "express";

export function isJsonContentType(contentType) {
  if (!contentType) return false;
  const raw = Array.isArray(contentType) ? contentType[0] : String(contentType);
  return raw
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .map((entry) => entry.split(";")[0].trim())
    .some((entry) => entry === "application/json" || entry.endsWith("+json"));
}

export function createJsonBodyParser() {
  return express.json({
    limit: "10mb", // wie im Hauptserver; die Einsatzdaten einer großen Lage liegen über dem Standard von 100 kB
    type: (req) => isJsonContentType(req.headers?.["content-type"]),
  });
}
