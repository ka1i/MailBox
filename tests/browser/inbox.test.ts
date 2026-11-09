import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { browserWorkspace } from "../helpers/browser-workspace";
import { MailboxService } from "../../src/lib/mail/service";

test("inbox interactions preserve the user's current view", { timeout: 90_000 }, async (t) => {
  const { page, db, user, origin } = await browserWorkspace(t);
  const mailbox = await new MailboxService(db).createMailbox(user.id, {
    address: "work@example.com",
  });
  const inbox = await db.folder.findUniqueOrThrow({
    where: { mailboxId_kind: { mailboxId: mailbox.id, kind: "inbox" } },
  });
  await db.message.createMany({
    data: Array.from({ length: 116 }, (_, index) => ({
      mailboxId: mailbox.id,
      folderId: inbox.id,
      senderName: "Sender",
      senderEmail: "sender@example.com",
      recipientName: "Reader",
      recipientEmail: mailbox.address,
      subject: `Message ${index}`,
      preview: index < 51 ? "Paging fixture" : "",
      body: ["Sample"],
      receivedAt: new Date(Date.UTC(2026, 0, 1) + index * 60_000),
      isRead: index === 0,
    })),
  });
  const inboxPath = `/inbox?mailbox=${mailbox.id}&folder=inbox`;
  const archivePath = `/inbox?mailbox=${mailbox.id}&folder=archive`;
  const list = page.locator("[data-mail-scroll=list]");

  await t.test("new pages start at the top and selecting a message preserves list scroll", async () => {
    await page.goto(origin + inboxPath);
    await list.getByRole("button").last().waitFor();
    await page.waitForFunction(() => {
      const list = document.querySelector("[data-mail-scroll=list]");
      return list && list.scrollHeight > list.clientHeight;
    });
    const top = await list.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
      return element.scrollTop;
    });
    assert.ok(top > 0);
    const last = list.getByRole("button").last();
    await last.click();
    await page.waitForURL((url) => url.searchParams.has("message"));
    assert.equal(await list.evaluate((element) => element.scrollTop), top);
    await page.getByRole("button", { name: "下一页" }).click();
    await page.waitForURL((url) => url.searchParams.get("page") === "2");
    await list.getByRole("button", { name: /Message 65$/ }).waitFor();
    assert.equal(await list.evaluate((element) => element.scrollTop), 0);
  });

  await t.test("clearing a search keeps subsequent typing and history restores searches", async () => {
    await page.goto(origin + inboxPath + "&q=Message");
    const input = page.getByRole("searchbox");
    await input.focus();
    await input.press("Home");
    await input.press("Shift+End");
    const releaseClear = Promise.withResolvers<void>();
    await page.route("**/inbox?**", async (route) => {
      const url = new URL(route.request().url());
      if (url.searchParams.get("folder") === "inbox" && !url.searchParams.has("q")) {
        await releaseClear.promise;
      }
      await route.continue();
    });
    try {
      await input.press("Backspace");
      await page.keyboard.type("Sender");
    } finally {
      releaseClear.resolve();
      await page.unrouteAll({ behavior: "wait" });
    }
    await page.waitForURL((url) => !url.searchParams.has("q"));
    assert.equal(await input.inputValue(), "Sender");
    assert.ok(await input.evaluate((element) => element === document.activeElement));
    await input.press("Enter");
    await page.waitForURL((url) => url.searchParams.get("q") === "Sender");
    await page.goBack();
    await page.waitForURL((url) => !url.searchParams.has("q"));
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>("#mail-search")?.value === "");
    await page.goBack();
    await page.waitForURL((url) => url.searchParams.get("q") === "Message");
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>("#mail-search")?.value === "Message");
    await page.goForward();
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>("#mail-search")?.value === "");
  });

  await t.test("read and star keep the selected message while archive removes it", async () => {
    await page.goto(origin + inboxPath);
    await list.getByRole("button").nth(2).click();
    await page.waitForURL((url) => url.searchParams.has("message"));
    const subject = await page.locator("#mail-reader h2").innerText();
    const selectionUrl = page.url();
    const selectedRow = list.locator("li").filter({ has: page.getByRole("heading", { name: subject, exact: true }) });
    const more = page.getByRole("button", { name: "更多邮件操作" });
    await more.click();
    await page.getByRole("menuitem", { name: "标记为已读" }).click();
    await selectedRow.getByRole("button", { name: `Sender，${subject}`, exact: true }).waitFor();
    assert.equal(page.url(), selectionUrl);
    assert.equal(await page.locator("#mail-reader h2").innerText(), subject);
    await more.click();
    await page.getByRole("menuitem", { name: "添加星标" }).click();
    await selectedRow.getByLabel("已加星标").waitFor();
    assert.equal(page.url(), selectionUrl);
    assert.equal(await page.locator("#mail-reader h2").innerText(), subject);
    await page.getByRole("button", { name: "归档邮件" }).click();
    await page.waitForURL(origin + inboxPath);
    await list.getByRole("heading", { name: subject, exact: true }).waitFor({ state: "detached" });
    assert.notEqual(await page.locator("#mail-reader h2").innerText(), subject);
    assert.equal(await page.getByRole("main", { name: "邮箱工作台" }).getByRole("alert").count(), 0);
  });

  for (const navigation of ["folder link", "browser back", "settings link"] as const) {
    await t.test(`a completed archive respects a newer ${navigation} and refreshes its destination`, async () => {
      // Prime the destination before the save so navigating back can reuse stale data.
      await page.goto(origin + archivePath);
      await page.locator(`nav a[href="${inboxPath}"]`).click();
      await page.waitForURL(origin + inboxPath);
      const subject = await page.locator("#mail-reader h2").innerText();
      const responseReady = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      await page.route("**/inbox**", async (route) => {
        if (route.request().method() !== "POST") return route.continue();
        const response = await route.fetch();
        responseReady.resolve();
        await release.promise;
        await route.fulfill({ response });
      });
      try {
        await page.getByRole("button", { name: "归档邮件" }).click();
        await Promise.race([
          responseReady.promise,
          delay(8_000, undefined, { ref: false }).then(() => {
            throw new Error("The archive action did not return a response.");
          }),
        ]);
        if (navigation === "folder link") {
          await page.locator(`nav a[href="${archivePath}"]`).click();
        } else if (navigation === "browser back") {
          await page.evaluate(() => history.back());
          await page.waitForURL(origin + archivePath);
        } else {
          await page.locator('nav a[href="/settings/mailboxes"]').click();
        }
        release.resolve();
        if (navigation === "settings link") {
          await page.waitForURL(origin + "/settings/mailboxes");
          await page.getByRole("heading", { name: "邮箱管理", exact: true }).waitFor();
          await page.goBack();
          await page.waitForURL(origin + inboxPath);
          await list.getByRole("button").first().waitFor();
          await list.getByRole("heading", { name: subject, exact: true }).waitFor({ state: "detached" });
        } else {
          await page.getByRole("heading", { name: "归档", exact: true }).waitFor();
          await list.getByRole("heading", { name: subject, exact: true }).waitFor();
          assert.equal(page.url(), origin + archivePath);
        }
      } finally {
        release.resolve();
        await page.unrouteAll({ behavior: "wait" });
      }
    });
  }

  await t.test("a search submitted while the unread filter is loading keeps the filter", async () => {
    await page.goto(origin + inboxPath);
    const releaseFilter = Promise.withResolvers<void>();
    await page.route("**/inbox?**", async (route) => {
      const params = new URL(route.request().url()).searchParams;
      if (params.get("unread") === "1" && !params.has("q")) await releaseFilter.promise;
      await route.continue();
    });
    try {
      await page.getByRole("button", { name: "未读", exact: true }).click();
      const search = page.getByRole("searchbox");
      await search.fill("Message 0");
      await search.press("Enter");
    } finally {
      releaseFilter.resolve();
      await page.unrouteAll({ behavior: "wait" });
    }
    await page.waitForURL((url) => url.searchParams.get("q") === "Message 0");
    assert.equal(new URL(page.url()).searchParams.get("unread"), "1");
    await list.getByText("没有符合搜索条件的邮件").waitFor();
  });

  await t.test("an earlier search response preserves typing after a newer submission", async () => {
    await page.goto(origin + inboxPath);
    const release = Promise.withResolvers<void>();
    await page.route("**/inbox?**", async (route) => {
      const q = new URL(route.request().url()).searchParams.get("q");
      if (q === "Sender" || q === "Message") await release.promise;
      await route.continue();
    });
    const search = page.getByRole("searchbox");
    try {
      await search.fill("Message");
      await search.press("Enter");
      await search.fill("Sender");
      await search.press("Enter");
      await search.fill("new draft");
    } finally {
      release.resolve();
      await page.unrouteAll({ behavior: "wait" });
    }
    await page.waitForURL((url) => url.searchParams.get("q") === "Sender");
    assert.equal(await search.inputValue(), "new draft");
  });

  await t.test("browser back supersedes a filter and a search that are still loading", async () => {
    await page.goto(origin + inboxPath + "&q=Message");
    const search = page.getByRole("searchbox");
    await search.fill("Sender");
    await search.press("Enter");
    await page.waitForURL((url) => url.searchParams.get("q") === "Sender");
    const release = Promise.withResolvers<void>();
    await page.route("**/inbox?**", async (route) => {
      const params = new URL(route.request().url()).searchParams;
      if (params.has("unread") || params.get("q") === "Paging fixture") await release.promise;
      await route.continue();
    });
    try {
      await page.getByRole("button", { name: "未读", exact: true }).click();
      await search.fill("Paging fixture");
      await search.press("Enter");
      await page.evaluate(() => history.back());
      await page.waitForURL((url) => url.searchParams.get("q") === "Message");
    } finally {
      release.resolve();
      await page.unrouteAll({ behavior: "wait" });
    }
    await page.locator("#main-content[aria-busy=false]").waitFor();
    assert.equal(new URL(page.url()).searchParams.get("q"), "Message");
    assert.equal(await search.inputValue(), "Message");
  });

  await t.test("moving the last result on a page updates the URL before a later refresh", async () => {
    const filtered = origin + inboxPath + "&q=Paging+fixture";
    await page.goto(filtered + "&page=2");
    await page.getByRole("button", { name: "移至垃圾箱", exact: true }).click();
    await page.getByText("50 封邮件 · 1/1 页", { exact: true }).waitFor();
    assert.equal(page.url(), filtered);
    const second = await page.context().newPage();
    try {
      await second.goto(origin + `/inbox?mailbox=${mailbox.id}&folder=trash`);
      await second.getByRole("button", { name: "恢复邮件" }).click();
      await second.getByText("0 封邮件 · 1/1 页", { exact: true }).waitFor();
    } finally {
      await second.close();
    }
    await page.reload();
    await page.getByText("51 封邮件 · 1/2 页", { exact: true }).waitFor();
  });

  await t.test("a failed message operation is cleared when a folder link changes the view", async () => {
    await page.goto(origin + inboxPath);
    const total = await db.message.count({ where: { folderId: inbox.id } });
    await page.getByRole("button", { name: "移至垃圾箱", exact: true }).click();
    await page.getByText(`${total - 1} 封邮件 · 1/3 页`, { exact: true }).waitFor();
    const trash = origin + `/inbox?mailbox=${mailbox.id}&folder=trash`;
    await page.goto(trash);
    const subject = await page.locator("#mail-reader h2").innerText();
    const second = await page.context().newPage();
    try {
      await second.goto(trash);
      await second.getByRole("button", { name: "恢复邮件" }).click();
      await second.locator("#mail-reader").getByRole("heading", { name: subject, exact: true }).waitFor({ state: "detached" });
    } finally {
      await second.close();
    }
    const alert = page.getByRole("main", { name: "邮箱工作台" }).getByRole("alert");
    await page.getByRole("button", { name: "恢复邮件" }).click();
    await alert.getByText("无法执行此邮件操作。").waitFor();
    await page.locator(`nav a[href="${archivePath}"]`).click();
    await page.getByRole("heading", { name: "归档", exact: true }).waitFor();
    assert.equal(await alert.count(), 0);
    await page.goBack();
    await page.waitForURL(trash);
    assert.equal(await alert.count(), 0);
  });

  await t.test("search during a sidebar navigation uses the requested mailbox and folder", async (t) => {
    const other = await new MailboxService(db).createMailbox(user.id, { address: "other@example.com" });
    const folder = await db.folder.findUniqueOrThrow({
      where: { mailboxId_kind: { mailboxId: other.id, kind: "archive" } },
    });
    const subject = "Archived in the other mailbox";
    await db.message.create({
      data: {
        mailboxId: other.id,
        folderId: folder.id,
        senderName: "Sender",
        senderEmail: "sender@example.com",
        recipientName: "Reader",
        recipientEmail: other.address,
        receivedAt: new Date(),
        subject,
        preview: "",
        body: ["Sample"],
      },
    });
    const path = `/inbox?mailbox=${other.id}&folder=archive`;
    for (const responseOrder of ["folder first", "search first"] as const) {
      await t.test(responseOrder, async () => {
        function waitForStage(stage: Promise<void>, description: string) {
          return Promise.race([
            stage,
            delay(8_000, undefined, { ref: false }).then(() => {
              throw new Error(`Navigation did not reach ${description}.`);
            }),
          ]);
        }
        const folderRequested = Promise.withResolvers<void>();
        const searchRequested = Promise.withResolvers<void>();
        const releaseFolder = Promise.withResolvers<void>();
        const releaseSearch = Promise.withResolvers<void>();
        const folderDelivered = Promise.withResolvers<void>();
        const searchDelivered = Promise.withResolvers<void>();
        await page.route("**/inbox?**", async (route) => {
          const params = new URL(route.request().url()).searchParams;
          if (params.get("mailbox") !== other.id || params.get("folder") !== "archive") {
            return route.continue();
          }
          if (params.get("q") === subject) {
            const response = await route.fetch();
            searchRequested.resolve();
            await releaseSearch.promise;
            await route.fulfill({ response });
            searchDelivered.resolve();
          } else if (!params.has("q")) {
            const response = await route.fetch();
            folderRequested.resolve();
            await releaseFolder.promise;
            await route.fulfill({ response });
            folderDelivered.resolve();
          } else {
            await route.continue();
          }
        });
        try {
          // Install the gate before links can prefetch the destination.
          await page.goto(origin + inboxPath);
          await page.getByRole("button", { name: other.address }).click();
          await page.locator(`nav a[href="${path}"]`).click();
          await waitForStage(folderRequested.promise, "the held folder request");
          const workspace = page.getByRole("main", { name: "邮箱工作台" });
          await page.waitForFunction(() => document.querySelector("#main-content")?.getAttribute("aria-busy") === "true");
          const search = page.getByRole("searchbox");
          await search.fill(subject);
          await search.press("Enter");
          await waitForStage(searchRequested.promise, "the held search request");
          await search.fill("next search draft");
          assert.equal(await search.inputValue(), "next search draft");

          if (responseOrder === "folder first") {
            releaseFolder.resolve();
            await waitForStage(folderDelivered.promise, "the folder response");
            releaseSearch.resolve();
          } else {
            releaseSearch.resolve();
            await waitForStage(searchDelivered.promise, "the search response");
            releaseFolder.resolve();
          }
          await waitForStage(
            Promise.all([folderDelivered.promise, searchDelivered.promise]).then(() => undefined),
            "both navigation responses",
          );

          await page.waitForURL((url) => url.searchParams.get("q") === subject);
          await page.waitForFunction(() => document.querySelector("#main-content")?.getAttribute("aria-busy") === "false");
          assert.equal(await workspace.getAttribute("aria-busy"), "false");
          const params = new URL(page.url()).searchParams;
          assert.equal(params.get("folder"), "archive");
          assert.equal(params.get("mailbox"), other.id);
          await list.getByRole("heading", { name: subject, exact: true }).waitFor();
          assert.equal(await search.inputValue(), "next search draft");
        } finally {
          releaseFolder.resolve();
          releaseSearch.resolve();
          await page.unrouteAll({ behavior: "wait" });
        }
      });
    }
    const currentUrl = page.url();
    const [opened] = await Promise.all([
      page.context().waitForEvent("page"),
      page.locator(`nav a[href="${path}"]`).click({ button: "middle" }),
    ]);
    try {
      await opened.waitForURL(origin + path);
      assert.equal(page.url(), currentUrl);
    } finally {
      await opened.close();
    }
  });

  await t.test("starring a message archived in another tab keeps the working inbox open", async () => {
    await page.goto(origin + inboxPath);
    await list.getByRole("button").nth(1).click();
    await page.waitForURL((url) => url.searchParams.has("message"));
    const selectedUrl = page.url();
    const id = new URL(selectedUrl).searchParams.get("message")!;
    const second = await page.context().newPage();
    try {
      await second.goto(selectedUrl);
      await second.getByRole("button", { name: "归档邮件" }).click();
      await second.waitForURL(origin + inboxPath);
    } finally {
      await second.close();
    }
    await page.getByRole("button", { name: "更多邮件操作" }).click();
    await page.getByRole("menuitem", { name: "添加星标" }).click();
    await page.waitForURL(origin + inboxPath, { timeout: 5_000 });
    await list.getByRole("button").first().waitFor();
    const saved = await db.message.findUniqueOrThrow({ where: { id }, include: { folder: true } });
    assert.equal(saved.folder.kind, "archive");
    assert.equal(saved.isStarred, true);
    await page.goto(selectedUrl);
    await page.getByRole("heading", { name: "找不到这封邮件或文件夹" }).waitFor();
  });
});
