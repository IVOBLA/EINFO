import test from "node:test";
import assert from "node:assert/strict";
import {encryptConfigSecret,decryptConfigSecret} from "../db/configSecrets.mjs";
const env={EINFO_DB_CONFIG_SECRET_KEY:"a".repeat(64),EINFO_DB_INSTALLATION_ID:"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"};
const asRow=encoded=>({key_version:encoded.keyVersion,ciphertext:encoded.ciphertext});
test("Config secrets are randomized and bound to exact installation/module/name",()=>{
  const a=asRow(encryptConfigSecret("password","smtp","password",env));
  const b=asRow(encryptConfigSecret("password","smtp","password",env));
  assert.notDeepEqual(a.ciphertext,b.ciphertext);
  assert.equal(decryptConfigSecret(a,"smtp","password",env),"password");
  assert.throws(()=>decryptConfigSecret(a,"other","password",env));
  assert.throws(()=>decryptConfigSecret(a,"smtp","other",env));
  assert.throws(()=>decryptConfigSecret(a,"smtp","password",{...env,EINFO_DB_INSTALLATION_ID:"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"}));
  assert.throws(()=>decryptConfigSecret(a,"smtp","password",{...env,EINFO_DB_CONFIG_SECRET_KEY:"b".repeat(64)}));
  assert.throws(()=>decryptConfigSecret(a,"smtp","password",{}));
  a.ciphertext[29]^=1;
  assert.throws(()=>decryptConfigSecret(a,"smtp","password",env));
});
