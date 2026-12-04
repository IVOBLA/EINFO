import test from "node:test";
import assert from "node:assert/strict";
import { renderInstallationEnvironment, installationEnvironment } from "../db/installBootstrap.mjs";
const bootstrap={
  EINFO_DB_INSTALLATION_ID:"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
  EINFO_DB_HOST:"127.0.0.1",EINFO_DB_PORT:"5432",EINFO_DB_SSL_MODE:"disabled",
  EINFO_DB_CONFIG_SECRET_KEY:"a".repeat(64),
};
const users={CORE:"einfo_core_runtime",CONFIG:"einfo_config_runtime",GEO:"einfo_geo_runtime",
  CHATBOT_CONFIG:"einfo_config_chatbot",CHATBOT_GEO:"einfo_geo_chatbot",IMPORT:"einfo_geo_importer",BACKUP_CORE:"einfo_core_backup",BACKUP_CONFIG:"einfo_config_backup",BACKUP_GEO:"einfo_geo_backup"};
for(const [i,[role,user]] of Object.entries(Object.entries(users))){
  bootstrap[`EINFO_DB_${role}_USER`]=user;
  bootstrap[`EINFO_DB_${role}_PASSWORD`]=String(i).repeat(64);
}
test("root-protected bootstrap projection is limited to its exact consumer",()=>{
  const runtime=installationEnvironment({...bootstrap,EINFO_DB_RESTORE_PASSWORD:"other",OTHER:"other"},"runtime");
  const importer=installationEnvironment(bootstrap,"import");
  const wms=installationEnvironment(bootstrap,"wms");
  assert.deepEqual(Object.keys(wms),["EINFO_WMS_CATALOG_TOKEN"]);
  assert.match(wms.EINFO_WMS_CATALOG_TOKEN,/^[0-9a-f]{64}$/);
  assert.notEqual(wms.EINFO_WMS_CATALOG_TOKEN,bootstrap.EINFO_DB_CONFIG_PASSWORD);
  assert.equal(Object.keys(runtime).length,21);
  assert.equal(Object.keys(importer).length,6);
  assert.equal(runtime.EINFO_DB_IMPORT_PASSWORD,undefined);
  assert.equal(runtime.EINFO_DB_CONFIG_SECRET_KEY,bootstrap.EINFO_DB_CONFIG_SECRET_KEY);
  assert.equal(importer.EINFO_DB_CONFIG_SECRET_KEY,undefined);
  assert.equal(runtime.EINFO_DB_RESTORE_PASSWORD,undefined);
  assert.equal(importer.EINFO_DB_CORE_PASSWORD,undefined);
  assert.equal(importer.EINFO_DB_CHATBOT_CONFIG_PASSWORD,undefined);
  assert.match(renderInstallationEnvironment(bootstrap,"import"),/^EINFO_DB_INSTALLATION_ID=/);
  assert.doesNotMatch(renderInstallationEnvironment(bootstrap,"runtime"),/IMPORT_PASSWORD|RESTORE_PASSWORD/);
});
test("fullinstall refuses foreign endpoints, collided/invalid credentials and hostile shell values",()=>{
  for(const values of [{EINFO_DB_HOST:"external"},{EINFO_DB_PORT:"5433"},{EINFO_DB_SSL_MODE:"verify-full"},
    {EINFO_DB_CONFIG_SECRET_KEY:bootstrap.EINFO_DB_CONFIG_PASSWORD},{EINFO_DB_CONFIG_SECRET_KEY:"bad"},{EINFO_DB_IMPORT_PASSWORD:"$(id)"},{EINFO_DB_CORE_PASSWORD:bootstrap.EINFO_DB_GEO_PASSWORD}]){
    assert.throws(()=>installationEnvironment({...bootstrap,...values},"runtime"));
  }
  assert.throws(()=>installationEnvironment(bootstrap,"arbitrary"));
});
