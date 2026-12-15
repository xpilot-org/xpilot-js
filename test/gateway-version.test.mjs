// /version.json from the gateway (xpilot-org/xpilot-js#35): the lobby reads the live client version from it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";

const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

test("gateway serves /version.json with the package version and commit", async () => {
  const port = await freePort();
  const gw = spawn(process.execPath, ["gateway/server.mjs"], {
    env: { ...process.env, PORT: String(port), HOST: "127.0.0.1", NO_ALLOWLIST_REFRESH: "1", GIT_COMMIT: "abc1234def5678", BUILD_TIME: "2026-12-15T23:00:00Z" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  try {
    let res;
    for (let i = 0; i < 50; i++) {
      try { res = await fetch(`http://127.0.0.1:${port}/version.json`); break; } catch { await new Promise(r => setTimeout(r, 100)); }
    }
    assert.ok(res, "gateway did not start");
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-cache");
    assert.equal(res.headers.get("access-control-allow-origin"), "https://play.xpilot.org");
    const v = await res.json();
    assert.equal(v.name, "XPilot JS");
    assert.equal(v.version, pkg.version);
    assert.equal(v.commit, "abc1234def56");
    assert.equal(v.built, "2026-12-15T23:00:00Z");
  } finally {
    gw.kill();
  }
});
