#!/usr/bin/env bash
# Sourced by the fresh Ubuntu smoke test to prepare a synthetic backup for a second VM.
recovery_snapshot() {
  local output="$1"
  {
    sudo -u postgres psql -X -Atd einfo_core -v ON_ERROR_STOP=1 <<'SQL'
SELECT row_to_json(i) FROM (SELECT id,human_id,title,column_id FROM public.incidents ORDER BY id) i;
SELECT row_to_json(i) FROM (SELECT * FROM public.business_journal ORDER BY scenario_id,gz) i;
SELECT row_to_json(i) FROM (SELECT * FROM public.protocol_history ORDER BY entry_id,revision) i;
SELECT row_to_json(i) FROM (SELECT * FROM public.tasks ORDER BY id) i;
SELECT row_to_json(i) FROM (SELECT * FROM public.scenario_sequences ORDER BY scenario_id) i;
SQL
    sudo -u postgres psql -X -Atd einfo_config -v ON_ERROR_STOP=1 <<'SQL'
SELECT row_to_json(i) FROM (SELECT id,username,enabled FROM public.users ORDER BY id) i;
SELECT row_to_json(i) FROM (SELECT * FROM public.user_roles ORDER BY user_id,role_id) i;
SELECT row_to_json(i) FROM (SELECT module,name,key_version,ciphertext FROM public.encrypted_module_secrets ORDER BY module,name) i;
SQL
    sudo -u postgres psql -X -Atd einfo_geo -v ON_ERROR_STOP=1 <<'SQL'
SELECT id,name,street,confirmed_by,ST_AsText(geom) FROM einfo_local.web_places ORDER BY id;
SELECT last_value,is_called FROM einfo_local.web_places_id_seq;
SQL
  } > "$output"
}
seed_recovery_fixture() {
  sudo -u postgres psql -X -qd einfo_geo -v ON_ERROR_STOP=1 <<'SQL'
INSERT INTO einfo_local.web_places(name,street,lat,lon,geom,confirmed_by)
VALUES('Recovery CI', 'Teststraße',46.6,14.2,ST_SetSRID(ST_MakePoint(14.2,46.6),4326),'ci-admin');
SQL
  sudo -u postgres psql -X -qd einfo_core -v ON_ERROR_STOP=1 <<'SQL'
WITH entry AS (
  INSERT INTO public.protocol_entries(scenario_id,gz,event_at,direction,sender,content,status,created_by,created_by_label)
  SELECT scenario_id,100,now(),'in','Testleitstelle','Recovery CI Lagemeldung','open','ci-admin','CI'
  FROM public.scenario_state WHERE singleton
  RETURNING *
), history AS (
  INSERT INTO public.protocol_history(entry_id,revision,action,actor_id,actor_label,snapshot)
  SELECT id,0,'create','ci-admin','CI',to_jsonb(entry) FROM entry
)
INSERT INTO public.tasks(scenario_id,role_id,role_label,title,status,protocol_id)
SELECT scenario_id,'S2','Lage','Recovery CI Lageauftrag','open',id FROM entry;
UPDATE public.scenario_sequences SET next_gz=101 WHERE scenario_id=(SELECT scenario_id FROM public.scenario_state WHERE singleton);
SQL
  sudo node --input-type=module - "$GITHUB_WORKSPACE" <<'JS' | sudo -u postgres psql -X -qd einfo_config -v ON_ERROR_STOP=1
import fs from "node:fs/promises";
import {pathToFileURL} from "node:url";
const bootstrap=JSON.parse(await fs.readFile("/etc/einfo/database/bootstrap.json","utf8"));
const {encryptConfigSecret}=await import(pathToFileURL(process.argv[2]+"/server/db/configSecrets.mjs"));
const {ciphertext}=encryptConfigSecret("EINFO synthetischer Testwert","recoveryCI","secret",bootstrap);
console.log("INSERT INTO public.encrypted_module_secrets(module,name,key_version,ciphertext) VALUES('recoveryCI','secret',1,decode('"+ciphertext.toString("hex")+"','hex'));");
JS
  curl -fsS -b "$tmp/cookies" -X PUT -H 'Content-Type: application/json' \
    -d '{"external":{"keyFile":"/home/bfkdo/test-alter-ssh-schluessel"}}' "$base/api/admin/backup/config" | jq -e '.ok'
  printf '%s\n' 'EINFO synthetischer Dateiinhalt für den Wiederherstellungstest' > "$tmp/recovery-file.txt"
  curl -fsS -b "$tmp/cookies" -F "files=@$tmp/recovery-file.txt" "$base/api/files/upload" | jq -e '.ok==true'
}
export_recovery_fixture() {
  local out="$EINFO_RECOVERY_FIXTURE_DIR"
  local transport
  [[ "$out" == "$RUNNER_TEMP/"* && -n "$GITHUB_OUTPUT" ]]
  install -d -m 700 "$out"
  install -m 600 "$tmp/full.tar" "$out/full.tar"
  printf '%s\n' "$sha" > "$out/sha256"
  # Only synthetic CI data. The produced GPG private key stays in this test
  # operator workspace and is removed with it. Send a separately protected
  # bootstrap as the out-of-band input for the other runner.
  transport="$(openssl rand -hex 32)"
  tar -xOf "$tmp/full.tar" ./bootstrap.gpg |
    GNUPGHOME="$tmp/recovery-gpg" gpg --batch --quiet --decrypt |
    gpg --batch --pinentry-mode loopback --passphrase-fd 3 --symmetric --output "$out/bootstrap-transport.gpg" 3<<<"$transport"
  printf 'transport=%s\n' "$transport" >> "$GITHUB_OUTPUT"
  sha256sum < "$tmp/recovery-file.txt" | awk '{print $1}' > "$out/file-sha256"
  recovery_snapshot "$out/snapshot"
}
