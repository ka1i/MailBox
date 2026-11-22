import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { chromium } from "playwright";
import { AuthService } from "../../src/lib/auth/service";
import { SESSION_COOKIE_NAME } from "../../src/lib/auth/session";
import { testDatabase } from "./database";
import { startTestServer } from "./test-server";

export async function browserWorkspace(t: TestContext, options: { childEnv?: Partial<NodeJS.ProcessEnv>; authenticate?: boolean } = {}) {
  const { db, url } = await testDatabase(t);
  const auth = new AuthService(db);
  const password = "temporary browser test password";
  const user = await auth.setup("BrowserTest", password);
  const session = await auth.login(user.username, password);
  assert.ok(session);

  const { origin, getOutput } = await startTestServer(t, url, options.childEnv);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({
    viewport: { width: 1440, height: 850 },
  });
  if (options.authenticate !== false) await context.addCookies([
    {
      name: SESSION_COOKIE_NAME,
      value: session.token,
      url: origin,
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  const page = await context.newPage();
  return { page, db, user, password, origin, getOutput };
}
