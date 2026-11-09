import assert from "node:assert/strict";
import { test } from "node:test";
import { inboxUrl } from "../src/lib/mail/urls";
import type { WorkspaceData } from "../src/lib/mail/types";

const view: Pick<WorkspaceData, "selectedMailboxId" | "folder" | "q" | "unreadOnly" | "page"> = {
  selectedMailboxId: "work", folder: "inbox", q: "A & B", unreadOnly: true, page: 2,
};

test("inbox navigation preserves committed filters and the selected message in shareable URLs", () => {
  assert.equal(inboxUrl(view, { message: "selected" }),
    "/inbox?mailbox=work&folder=inbox&q=A+%26+B&unread=1&page=2&message=selected");
});

test("opening another mailbox folder clears prior filters, pagination and selection", () => {
  const url = inboxUrl(view, { mailbox: "other", folder: "archive", q: "", unread: "", page: "", message: "" });
  assert.equal(url, "/inbox?mailbox=other&folder=archive");
});
