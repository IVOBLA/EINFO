import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

// Relativ zur Testdatei auflösen – nicht zum Arbeitsverzeichnis. `npm test` läuft im
// Workspace server/, path.resolve('server/routes/...') ergab dort server/server/routes/...
const modulePath = new URL('../routes/incidentUploadsRoutes.js', import.meta.url).href;

async function loadRouteModule() {
  return import(`${modulePath}?cachebust=${Date.now()}-${Math.random()}`);
}

test('verwendet INCIDENT_UPLOAD_INVITE_SECRET aus Env', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'incident-secret-env-'));
  const previousDataDir = process.env.DATA_DIR;
  const previousSecret = process.env.INCIDENT_UPLOAD_INVITE_SECRET;

  process.env.DATA_DIR = tmpDir;
  process.env.INCIDENT_UPLOAD_INVITE_SECRET = 'my-fixed-secret';

  try {
    const mod = await loadRouteModule();
    assert.equal(mod.resolveIncidentUploadInviteSecret(), 'my-fixed-secret');
  } finally {
    if (previousDataDir === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = previousDataDir;

    if (previousSecret === undefined) delete process.env.INCIDENT_UPLOAD_INVITE_SECRET;
    else process.env.INCIDENT_UPLOAD_INVITE_SECRET = previousSecret;

    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('persistiert Secret ohne Env und liest es erneut ein', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'incident-secret-file-'));
  const previousDataDir = process.env.DATA_DIR;
  const previousSecret = process.env.INCIDENT_UPLOAD_INVITE_SECRET;

  process.env.DATA_DIR = tmpDir;
  delete process.env.INCIDENT_UPLOAD_INVITE_SECRET;

  try {
    const firstMod = await loadRouteModule();
    const firstSecret = firstMod.resolveIncidentUploadInviteSecret();
    assert.ok(firstSecret.length >= 32);

    const secondMod = await loadRouteModule();
    const secondSecret = secondMod.resolveIncidentUploadInviteSecret();
    assert.equal(secondSecret, firstSecret);
  } finally {
    if (previousDataDir === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = previousDataDir;

    if (previousSecret === undefined) delete process.env.INCIDENT_UPLOAD_INVITE_SECRET;
    else process.env.INCIDENT_UPLOAD_INVITE_SECRET = previousSecret;

    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
