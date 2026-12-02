import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { AuthService } from "../../src/lib/auth/service";
import { testDatabase } from "../helpers/database";
import { startTestServer } from "../helpers/test-server";
import { startImapServer } from "../helpers/imap-server";

for (const accountType of ["personal", "organization"] as const) test(`${accountType} device actions bind sessions, cancel and save verified XOAUTH2 without leaking credentials`, async t => {
  const fixture = await startImapServer({oauthAccessToken:"fixture-access-token"}); t.after(() => fixture.close());
  const {db,url} = await testDatabase(t); const auth = new AuthService(db);
  const user = await auth.setup("OutlookTest","temporary request password"); const login = await auth.login(user.username,"temporary request password"); assert.ok(login);
  const {origin,getOutput} = await startTestServer(t,url,{MICROSOFT_CLIENT_ID:"test-client",IMAP_ALLOWED_HOSTS:"outlook.office365.com",MAILBOX_TEST_IMAP_PORT:String(fixture.port),NODE_EXTRA_CA_CERTS:resolve("tests/fixtures/imap-tls/certificate.crt"),NODE_OPTIONS:`--import=${resolve("tests/helpers/microsoft-preload.mjs")}`});
  const manifest = JSON.parse(await readFile(".next/server/server-reference-manifest.json","utf8")) as {node:Record<string,{exportedName:string}>};
  const actionId = (name:string) => {const id=Object.entries(manifest.node).find(([,v])=>v.exportedName===name)?.[0]; assert.ok(id,`${name} must exist in the built device UI`); return id;};
  const beginId=actionId("beginMicrosoftAuthorizationAction"), cancelId=actionId("cancelMicrosoftAuthorizationAction");
  const cookie=`mailbox_session=${login.token}`;
  async function begin(headers:Record<string,string>={}) {
    const body=new FormData(); for(const [k,v] of Object.entries({kind:"add",accountType,login:"upn@tenant.onmicrosoft.com",address:"alice@outlook.com",name:"Personal"})) body.set(`_1_${k}`,v);
    body.set("0",JSON.stringify([null,"$K1"]));
    return (await fetch(`${origin}/settings/mailboxes`,{method:"POST",headers:{origin,cookie,"next-action":beginId,...headers},body})).text();
  }
  async function invoke(id:string,authorizationId:string,headers:Record<string,string>={}) {
    const response=await fetch(`${origin}/settings/mailboxes`,{method:"POST",headers:{origin,cookie,"next-action":id,"content-type":"text/plain;charset=UTF-8",...headers},body:JSON.stringify([authorizationId])});
    assert.equal(response.headers.get("x-action-redirect"),null); return response.text();
  }
  async function poll(authorizationId:string,headers:Record<string,string>={}) {
    const response=await fetch(`${origin}/auth/microsoft/device`,{method:"POST",headers:{origin,cookie,"x-mailbox-authorization":authorizationId,...headers}});
    assert.equal(response.headers.get("cache-control"),"no-store");
    return response.text();
  }
  assert.match(await begin({cookie:""}),/登录已失效/);
  assert.match(await begin({origin:"https://foreign.example","x-forwarded-host":"foreign.example"}),/访问地址与站点配置不一致/);
  const started=await begin(), id=started.match(/"authorizationId":"([A-Za-z0-9_-]{43})"/)?.[1]; assert.ok(id,started);
  assert.match(started,/"userCode":"TEST-CODE-/); assert.doesNotMatch(started,/device-secret-marker|fixture-access-token|fixture-refresh-token/);
  assert.equal(await db.mailbox.count(),0);
  assert.match(await poll(id,{cookie:""}),/登录已失效/);
  assert.match(await poll(id,{origin:"https://foreign.example"}),/访问地址与站点配置不一致/);
  assert.match(await poll("invalid"),/已失效/);
  assert.match(await poll(id),/"status":"pending"/);
  await invoke(cancelId,id); assert.equal(await db.microsoftAuthorization.count(),0);
  assert.match(await poll(id),/已失效/);
  const restarted=await begin(), nextId=restarted.match(/"authorizationId":"([A-Za-z0-9_-]{43})"/)?.[1]; assert.ok(nextId,restarted);
  await db.microsoftAuthorization.updateMany({data:{nextPollAt:new Date(0)}});
  assert.match(await poll(nextId),/"status":"pending"/);
  await db.microsoftAuthorization.updateMany({data:{nextPollAt:new Date(0)}});
  assert.match(await poll(nextId),/"status":"connected"/);
  const row=await db.imapConnection.findFirstOrThrow(); assert.equal(row.authType,"microsoft_oauth"); assert.equal(row.microsoftAccountType,accountType);
  assert.equal(row.login,accountType==="personal"?"alice@outlook.com":"upn@tenant.onmicrosoft.com"); assert.equal(await db.folder.count(),6); assert.equal(await db.microsoftAuthorization.count(),1);
  assert.ok(fixture.commands.some(c=>c.startsWith("AUTHENTICATE XOAUTH2")));
  const exchanges = fixture.commands.filter(c=>c.startsWith("AUTHENTICATE XOAUTH2")).length;
  const completion = JSON.parse(await poll(nextId));
  assert.deepEqual(completion,{status:"connected",mailboxId:row.mailboxId});
  const cancelled = await invoke(cancelId,nextId);
  assert.match(cancelled,/"status":"connected"/);
  assert.ok(cancelled.includes(row.mailboxId));
  assert.doesNotMatch(cancelled,/已取消 Microsoft 授权|device-secret-marker|fixture-access-token|fixture-refresh-token/);
  assert.deepEqual(await db.imapConnection.findFirstOrThrow(),row);
  assert.equal(fixture.commands.filter(c=>c.startsWith("AUTHENTICATE XOAUTH2")).length,exchanges);
  assert.equal(await db.mailbox.count(),1);
  const html=await (await fetch(`${origin}/settings/mailboxes`,{headers:{cookie}})).text(); assert.doesNotMatch(html,/device-secret-marker|fixture-access-token|fixture-refresh-token/);
  assert.doesNotMatch(getOutput(),/device-secret-marker|fixture-access-token|fixture-refresh-token/);
});
