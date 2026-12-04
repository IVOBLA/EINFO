// Keep the scope with the displayed data, not with a mutable global API client.
// An old dialog or drag therefore continues to carry its original generation.
export const operationalScopeHeader = "X-EINFO-Operational-Scope";
export function attachOperationalScope(body, headers) {
  const raw = headers.get(operationalScopeHeader);
  if (!raw || !body || typeof body !== "object") return body;
  const scope = JSON.parse(raw);
  if (!scope || !Object.hasOwn(scope, "id") || !Object.hasOwn(scope, "generation"))
    throw new Error("Ungültiger Arbeitsbereich vom Server");
  function attach(value) {
    if (!value || typeof value !== "object") return;
    value.operationalScope = scope;
  }
  attach(body);
  if (Array.isArray(body)) body.forEach(attach);
  for (const column of Object.values(body.columns || {})) (column.items || []).forEach(attach);
  (body.items || []).forEach?.(attach);
  attach(body.card);
  attach(body.item);
  attach(body.vehicle);
  if (body.board) attachOperationalScope(body.board, headers);
  return body;
}
export function operationalHeaders(context) {
  return context?.operationalScope
    ? { [operationalScopeHeader]: JSON.stringify(context.operationalScope) }
    : {};
}
export function withOperationalRevision(body, context) {
  return Number.isSafeInteger(context?.revision) ? { ...body, revision: context.revision } : body;
}
export function sameOperationalScope(a,b) {
  const x=a?.operationalScope, y=b?.operationalScope;
  return !x&&!y || !!x&&!!y&&x.id===y.id&&x.generation===y.generation;
}
