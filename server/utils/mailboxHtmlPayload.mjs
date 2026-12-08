// Only accepts HTML already sanitized by cleanHtml. The large embedded image
// must be separated BEFORE limiting the Core text column.
const INLINE_IMAGE=/<img\b[^>]*\bsrc="data:[^"]*"[^>]*>/gi;
export function splitMailboxHtml(sanitizedHtml,limit=500_000){
  const stripped=sanitizedHtml.replace(INLINE_IMAGE,"");
  const hasInlineImages=stripped!==sanitizedHtml;
  return {safeHtml:stripped.slice(0,limit),hasInlineImages,
    inlineHtml:hasInlineImages?sanitizedHtml:null};
}
export function outboundMailboxHtml(sanitizedHtml,limit=500_000){
  // Separate detection from the text limit. A complete image is needed by
  // SMTP and storeMessage, while plain messages keep the existing cap.
  return splitMailboxHtml(sanitizedHtml,limit).hasInlineImages?sanitizedHtml:sanitizedHtml.slice(0,limit);
}
