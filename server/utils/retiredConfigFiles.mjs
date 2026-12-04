// The following files no longer own configuration. They may be present on a
// legacy installation, but must never be reintroduced by an operational reset
// or a file-only backup/restore. Do not match user documents in upload folders.
const names=new Set([
  "auto-import.json","auto-print.json","types.json","group_locations.json","vehicles.json",
  "user_roles.json","ui_theme.json","weather-categories.json","mail-schedule.json",
  "api-schedule.json","assetproxy.json","postgis-options.json","worker_config.json",
  "ai-analysis.json","filtering_rules.json","lagekarte.json","print_copies.json",
  "mail.json","web_sources.json","textinput.json","thesaurus.json","speech.json","pegel.json","weather.json",
  "mailboxes.json","files-meta.json","ff-credentials.enc.json","user_master.json","user_users.enc.json","user_authindex.json","user_transaction.json","user_fetcher.enc.json",
]);
export function isRetiredConfigPath(relativePath){
  const parts=relativePath.toLowerCase().split("/");
  if(parts[0]==="initial")parts.shift();
  if(["mailbox","mailbox-files"].includes(parts[0]))return true;
  if(parts.join("/")==="mail/inbox/.processed.json")return true;
  if(parts.length===2&&["conf","user"].includes(parts[0]))parts.shift();
  return parts.length===1&&names.has(parts[0]);
}
