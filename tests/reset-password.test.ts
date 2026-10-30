import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { test } from "node:test";
import { AuthService } from "../src/lib/auth/service";
import { testDatabase } from "./helpers/database";

function resetPasswordCommand(url: string, args: string[], input = "") {
  return new Promise<{ code: number; stdout: string; stderr: string }>((resolve, reject) => {
    const child = execFile(process.execPath, ["--import", "tsx", "scripts/reset-password.ts", ...args], {
      env: { ...process.env, DATABASE_URL: url, NODE_ENV: "test" }, timeout: 10_000,
    }, (error, stdout, stderr) => {
      if (!error) resolve({ code: 0, stdout, stderr });
      else if (typeof error.code === "number") resolve({ code: error.code, stdout, stderr });
      else reject(error);
    });
    child.stdin?.end(input);
  });
}

test("password reset command rejects unsafe input without changing credentials or sessions", async (t) => {
  const { db, url } = await testDatabase(t);
  const service = new AuthService(db);
  await service.setup("Reset-User", "original password");
  const session = await service.login("Reset-User", "original password");
  assert.ok(session);
  const before = await db.user.findFirstOrThrow();
  for (const scenario of [
    { name: "password arguments", args: ["--username", "Reset-User", "--password", "unsafe-password"], input: "", error: /不接受其他参数/ },
    { name: "piped passwords", args: ["--username", "Reset-User"], input: "unsafe-password\nunsafe-password\n", error: /交互式终端/ },
    { name: "unknown usernames", args: ["--username", "Nobody"], input: "", error: /未找到/ },
  ]) {
    await t.test(scenario.name, async () => {
      const result = await resetPasswordCommand(url, scenario.args, scenario.input);
      assert.equal(result.code, 1);
      assert.match(result.stderr, scenario.error);
      assert.doesNotMatch(result.stdout + result.stderr, /unsafe-password/);
      const after = await db.user.findFirstOrThrow();
      assert.equal(after.passwordHash, before.passwordHash);
      assert.equal(after.credentialVersion, before.credentialVersion);
      assert.deepEqual(await service.getSessionUser(session.token), { id: before.id, username: "Reset-User" });
    });
  }
});
