export function validateFilteringRules(value){
  if(!value||typeof value!=="object"||Array.isArray(value)||
    typeof value.version!=="string"||!value.version.trim()||
    !value.rules||typeof value.rules!=="object"||Array.isArray(value.rules)||
    !value.limits||typeof value.limits!=="object"||Array.isArray(value.limits)||
    Object.values(value.rules).some(rule=>!rule||typeof rule!=="object"||Array.isArray(rule)||typeof rule.enabled!=="boolean"))
    throw Object.assign(Error("Ungültige Filterregel-Konfiguration"),{status:400});
  return value;
}
