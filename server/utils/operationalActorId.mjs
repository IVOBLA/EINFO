// User_store currently emits positive numeric IDs; SQL authorization/audit
// identifiers are text. Do not coerce unauthenticated or arbitrary objects.
export const operationalActorId=value=>Number.isSafeInteger(value)&&value>0?String(value):value;
