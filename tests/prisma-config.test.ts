import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const prismaConfigPath = resolve("prisma.config.ts");

for (const mode of ["development", "production", "test", undefined]) {
  test(`Prisma loads the database for NODE_ENV=${mode ?? "unset"}`, async (t) => {
    const directory = await mkdtemp(join(tmpdir(), "mailbox-prisma-config-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    await Promise.all(["development", "production", "test"].map((environment) =>
      writeFile(
        join(directory, `.env.${environment}`),
        `DATABASE_URL="file:${join(directory, `${environment}.db`)}"\n`,
      ),
    ));

    const env = { ...process.env };
    delete env.DATABASE_URL;
    delete env.__NEXT_PROCESSED_ENV;

    const { stdout } = await execFileAsync(process.execPath, [
      "--import", "tsx", "--eval",
      `
        if (process.argv[3]) process.env.NODE_ENV = process.argv[3];
        else delete process.env.NODE_ENV;
        process.chdir(process.argv[1]);
        const config = require(process.argv[2]).default;
        process.stdout.write(config.datasource.url);
      `,
      directory,
      prismaConfigPath,
      mode ?? "",
    ], { env, timeout: 10_000 });

    assert.equal(stdout, `file:${join(directory, `${mode ?? "production"}.db`)}`);
  });
}
