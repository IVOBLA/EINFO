import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";

const script = fileURLToPath(new URL("../loadtest.sh", import.meta.url));

test("local loadtest validates arguments without invoking Docker", () => {
  const help = spawnSync("bash", [script, "--help"], {encoding: "utf8"});
  assert.equal(help.status, 0);
  assert.match(help.stdout, /--backup-both/);
  for (const args of [[], ["--unknown"], ["--normal", "--output"], ["--normal", "--base-url", "https://example.invalid"]]) {
    assert.equal(spawnSync("bash", [script, ...args], {encoding: "utf8"}).status, 2);
  }
});

test("local loadtest exports success/failure reports and never attaches host data or network", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "einfo-loadtest-unit-"));
  try {
    const bin = path.join(root, "bin");
    fs.mkdirSync(bin);
    const calls = path.join(root, "docker-calls");
    // Fake Docker and git: no image build, DB, browser or actual load starts.
    fs.writeFileSync(path.join(bin, "git"), '#!/bin/bash\nif [[ $3 == rev-parse ]]; then echo mockcommit; else echo archive; fi\n', {mode: 0o755});
    fs.writeFileSync(path.join(bin, "docker"), `#!/bin/bash
printf '%s\\n' "$*" >> "$MOCK_CALLS"
[[ "$1" == --host && "$2" == unix:///var/run/docker.sock ]] || exit 99
shift 2
case "$1" in
  build) cat >/dev/null; [[ "$MOCK_FAIL" != build ]] ;;
  create) echo mock-container ;;
  start) echo mock-test; [[ "$MOCK_FAIL" != test ]] ;;
  inspect) echo 0 ;;
  stats|rm) exit 0 ;;
  cp) if [[ "$2" == *realistic-report.json ]]; then echo '{}' > "$3/realistic-report.json"; else exit 1; fi ;;
  *) exit 99 ;;
esac
`, {mode: 0o755});
    for (const [mode, failure, expected] of [["--backup-both", "", 0], ["--normal", "test", 1], ["--normal", "build", 1]]) {
      const out = fs.mkdtempSync(path.join(root, "output-"));
      fs.writeFileSync(calls, "");
      const result = spawnSync("bash", [script, mode, "--output", out], {
        encoding: "utf8", timeout: 20000,
        env: {...process.env, PATH: bin + path.delimiter + process.env.PATH, MOCK_CALLS: calls, MOCK_FAIL: failure, DOCKER_HOST: "tcp://other-host.invalid:2375"},
      });
      assert.equal(result.status, expected, result.stderr);
      const zip = fs.readdirSync(out).find(name => name.endsWith(".zip"));
      assert.ok(zip, result.stdout);
      const run = fs.readdirSync(out).find(name => !name.endsWith(".zip"));
      assert.match(fs.readFileSync(path.join(out, run, "run.txt"), "utf8"), new RegExp("exit_code=" + expected));
      const invoked = fs.readFileSync(calls, "utf8");
      assert.match(invoked, /build -f script\/test\/loadtest.Dockerfile/);
      if (failure !== "build") {
        assert.match(invoked, /create --network none --shm-size 1g --init/);
        assert.match(invoked, /rm -f -v mock-container/);
      }
      assert.doesNotMatch(invoked, /--mount|--volume|--publish|--privileged|other-host/);
      if (!failure) assert.match(invoked, /large 1800 500 20 45 both/);
    }
  } finally { fs.rmSync(root, {recursive: true, force: true}); }
});
