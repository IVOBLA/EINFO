import test from "node:test";
import assert from "node:assert/strict";
import { chatbotDatabaseEnvironment } from "../db/workerEnvironment.mjs";
test("AI subprocesses get only dedicated Geo/Config credentials", () => {
  const input = {
    PATH: "/usr/bin", EINFO_DB_INSTALLATION_ID: "id", EINFO_DB_HOST: "localhost",
    EINFO_DB_CONFIG_SECRET_KEY: "encryption-key", EINFO_DB_BACKUP_CORE_PASSWORD: "backup-key",
    EINFO_DB_CORE_USER: "core", EINFO_DB_CORE_PASSWORD: "core-secret",
    EINFO_DB_CONFIG_USER: "server", EINFO_DB_CONFIG_PASSWORD: "server-secret",
    EINFO_DB_CHATBOT_CONFIG_USER: "chatbot", EINFO_DB_CHATBOT_CONFIG_PASSWORD: "chat-secret",
    EINFO_DB_CHATBOT_GEO_USER: "geo-chatbot", EINFO_DB_CHATBOT_GEO_PASSWORD: "geo-chat-secret",
    EINFO_DB_RESTORE_PASSWORD: "restore-secret", EINFO_PG_URL: "legacy-secret", PGPASSWORD: "pg-secret",
  };
  assert.deepEqual(chatbotDatabaseEnvironment(input), {
    PATH: "/usr/bin", EINFO_DB_INSTALLATION_ID: "id", EINFO_DB_HOST: "localhost",
    EINFO_DB_CONFIG_USER: "chatbot", EINFO_DB_CONFIG_PASSWORD: "chat-secret",
    EINFO_DB_GEO_USER: "geo-chatbot", EINFO_DB_GEO_PASSWORD: "geo-chat-secret",
  });
  assert.deepEqual(chatbotDatabaseEnvironment(input, {geoAccess:false}), {PATH:"/usr/bin"});
  assert.equal(chatbotDatabaseEnvironment({EINFO_DB_GEO_PASSWORD:"server-secret"}).EINFO_DB_GEO_PASSWORD, undefined);
});
