import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import type { TestContext } from "node:test";

async function availablePort() {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return address.port;
}

export async function startTestServer(t: TestContext, databaseUrl: string, childEnv: Partial<NodeJS.ProcessEnv> = {}) {
  const origin = `http://127.0.0.1:${await availablePort()}`;
  const server = spawn(
    process.execPath,
    [
      "node_modules/next/dist/bin/next",
      "start",
      "--hostname",
      "127.0.0.1",
      "--port",
      new URL(origin).port,
    ],
    {
      env: {
        ...process.env,
        ...childEnv,
        APP_URL: origin,
        DATABASE_URL: databaseUrl,
        NODE_ENV: "production",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let output = "";
  server.stdout.on("data", (part) => {
    output += part.toString();
  });
  server.stderr.on("data", (part) => {
    output += part.toString();
  });
  t.after(async () => {
    if (server.exitCode === null && server.signalCode === null) {
      const exited = once(server, "exit");
      server.kill("SIGTERM");
      await exited;
    }
  });
  const readyDeadline = Date.now() + 10_000;
  while (!output.includes("Ready in")) {
    if (
      server.exitCode !== null ||
      server.signalCode !== null ||
      Date.now() > readyDeadline
    )
      throw new Error(output || "Next.js did not start");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return { origin, getOutput: () => output };
}
