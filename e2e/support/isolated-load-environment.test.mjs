import {test} from "node:test";
import assert from "node:assert/strict";
import {isLocalLoadContainer, isIsolatedSqlEnvironment} from "./isolated-load-environment.mjs";

const local = {E2E_LOCAL_LOAD: "1"};
const loopback = {lo: [{internal: true}]};
test("only explicit network-isolated containers can run local load fixtures", () => {
  assert.equal(isLocalLoadContainer(local, loopback, true), process.platform === "linux");
  for (const interfaces of [{...loopback, eth0: [{internal: false}]}, {}, {lo: [{internal: false}]}]) {
    assert.equal(isLocalLoadContainer(local, interfaces, true), false);
  }
  assert.equal(isLocalLoadContainer(local, loopback, false), false);
  assert.equal(isLocalLoadContainer({}, loopback, true), false);
  assert.equal(isLocalLoadContainer({...local, GITHUB_ACTIONS: "true"}, loopback, true), false);
  assert.equal(isIsolatedSqlEnvironment({GITHUB_ACTIONS: "true"}), true);
  assert.equal(isIsolatedSqlEnvironment({}), false);
});
