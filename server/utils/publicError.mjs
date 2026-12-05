// HTTP error text for non-admin clients. Deliberate business errors carry a
// 4xx status and a user-facing message; everything else (file system paths,
// SQL, SMTP or provider replies) stays server-side and the client receives a
// neutral German fallback.
export function publicErrorStatus(err){
  const status=Number(err?.status);
  return Number.isInteger(status)&&status>=400&&status<600?status:500;
}
export function publicErrorMessage(err,fallback="Interner Fehler. Bitte erneut versuchen oder den Administrator informieren."){
  const status=publicErrorStatus(err);
  return status<500&&typeof err?.message==="string"&&err.message.trim()?err.message:fallback;
}
// Log line without message/stack details that may contain paths or payloads.
export function errorCode(err){
  return String(err?.code||err?.name||"Error").slice(0,80);
}
