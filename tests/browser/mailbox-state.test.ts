import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dirname, join, resolve } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { browserWorkspace } from '../helpers/browser-workspace';
import { startImapServer } from '../helpers/imap-server';
import { MailboxService } from '../../src/lib/mail/service';
import { encryptMicrosoftCredential } from '../../src/lib/imap/credentials';

test('successful credential replacement clears an earlier sync failure', async t=>{
 const fixture=await startImapServer();t.after(()=>fixture.close());
 const f=await browserWorkspace(t,{childEnv:{IMAP_ALLOWED_HOSTS:'localhost',MAILBOX_TEST_IMAP_PORT:String(fixture.port),NODE_EXTRA_CA_CERTS:resolve('tests/fixtures/imap-tls/certificate.crt'),NODE_OPTIONS:`--import=${resolve('tests/helpers/imap-tls-preload.mjs')}`}});
 const box=await new MailboxService(f.db).createMailbox(f.user.id,{address:'stale@example.com'});
 const conn=await f.db.imapConnection.create({data:{mailboxId:box.id,host:'localhost',login:box.address,encryptedCredential:'invalid-envelope'}});
 await f.page.goto(`${f.origin}/settings/mailboxes?mailbox=${box.id}`);
 const region=f.page.getByRole('region',{name:`IMAP：${box.address}`,exact:true});
 await f.page.getByText('修改显示名称',{exact:true}).click();
 await f.page.getByLabel('显示名称',{exact:true}).fill('Unsaved name');
 await region.getByRole('button',{name:'同步一批',exact:true}).click();
 await region.getByRole('alert').waitFor();
 assert.equal((await f.db.imapConnection.findUniqueOrThrow({where:{id:conn.id}})).lastErrorCode,'credential_unavailable');
 await region.getByRole('button',{name:'更新授权码',exact:true}).click();
 await region.getByLabel('授权码或应用密码',{exact:true}).fill('new-fixture-password');
 await region.getByRole('button',{name:'更新授权码并连接',exact:true}).click();
 await region.getByText('授权码已更新，连接已启用。',{exact:true}).waitFor();
 const updated=await f.db.imapConnection.findUniqueOrThrow({where:{id:conn.id}});
 const errors=await region.getByRole('alert').allTextContents();
 assert.equal(updated.lastErrorCode,null);
 assert.deepEqual(errors,[],'a successful credential replacement must clear stale sync errors');
 assert.equal(await f.page.getByLabel('显示名称',{exact:true}).inputValue(),'Unsaved name');
});

async function waitForCommit(commit:Promise<void>){
 let timer:ReturnType<typeof setTimeout>|undefined;
 try{await Promise.race([commit,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('Expected committed authorization response')),25000);})]);}
 finally{clearTimeout(timer);}
}

function microsoftEnv(port:number){return {MICROSOFT_CLIENT_ID:'test-client',IMAP_ALLOWED_HOSTS:'outlook.office365.com',MAILBOX_TEST_IMAP_PORT:String(port),NODE_EXTRA_CA_CERTS:resolve('tests/fixtures/imap-tls/certificate.crt'),NODE_OPTIONS:`--import=${resolve('tests/helpers/microsoft-preload.mjs')}`};}

test('cancelling after a server commit does not report a cancelled connection', {timeout:45000}, async t=>{
 const fixture=await startImapServer({oauthAccessToken:'fixture-access-token'});t.after(()=>fixture.close());
 const f=await browserWorkspace(t,{childEnv:microsoftEnv(fixture.port)});
 let release!:()=>void;const released=new Promise<void>(r=>{release=r;});t.after(()=>release());
 let held!:()=>void;const heldResponse=new Promise<void>(r=>{held=r;});
 await f.page.route('**/auth/microsoft/device',async route=>{
  const response=await route.fetch();const body=await response.json();
  if(body.status==='connected'){held();await released;}
  try{await route.fulfill({response});}catch{}
 });
 await f.page.goto(`${f.origin}/settings/mailboxes?add=1`);
 await f.page.getByRole('button',{name:'Outlook.com',exact:true}).click();
 await f.page.getByLabel('邮箱地址',{exact:true}).fill('cancel-after-save@outlook.com');
 await f.page.getByRole('button',{name:'登录 Outlook',exact:true}).click();
 await f.page.getByLabel('Microsoft 验证码',{exact:true}).waitFor();
 await waitForCommit(heldResponse);
 assert.equal(await f.db.mailbox.count(),1,'the server must already have committed before cancellation');
 await f.page.getByRole('button',{name:'取消授权',exact:true}).click();
 await f.page.getByText('Microsoft 已授权，收信连接已保存。',{exact:true}).waitFor();
 assert.equal(await f.page.getByText('已取消 Microsoft 授权。',{exact:true}).count(),0);
 assert.equal(await f.page.getByLabel('Microsoft 验证码',{exact:true}).count(),0);
 assert.equal(new URL(f.page.url()).searchParams.get('mailbox'),(await f.db.mailbox.findFirstOrThrow()).id);
 const count=await f.db.mailbox.count();
 release();
 assert.equal(count,1,'completion reconciliation must preserve the saved mailbox');
});

for(const cancelAfterCommit of [false,true]) test(`successful Microsoft reauthorization exits the device-code view (cancel=${cancelAfterCommit})`, {timeout:45000}, async t=>{
 const fixture=await startImapServer({oauthAccessToken:'fixture-access-token'});t.after(()=>fixture.close());
 const f=await browserWorkspace(t,{childEnv:microsoftEnv(fixture.port)});
 const box=await new MailboxService(f.db).createMailbox(f.user.id,{address:'reauthorize@outlook.com'});
 const files=await f.db.$queryRawUnsafe<Array<{name:string;file:string}>>('PRAGMA database_list');
 const key=Buffer.alloc(32,19);await writeFile(join(dirname(files.find(x=>x.name==='main')!.file),'encryption.key'),key,{mode:0o600});
 const id='audit-existing-microsoft';
 await f.db.imapConnection.create({data:{id,mailboxId:box.id,host:'outlook.office365.com',login:box.address,authType:'microsoft_oauth',microsoftAccountType:'personal',encryptedCredential:encryptMicrosoftCredential({version:1,accessToken:'old-fixture-access',refreshToken:'old-fixture-refresh',expiresAt:Date.now()+3600000},key,{userId:f.user.id,connectionId:id},'personal','test-client')}});
 let release!:()=>void, held!:()=>void;
 const heldResponse=new Promise<void>(resolve=>{held=resolve;});
 const released=new Promise<void>(resolve=>{release=resolve;});
 t.after(()=>release());
 if(cancelAfterCommit)await f.page.route('**/auth/microsoft/device',async route=>{
  const response=await route.fetch();const body=await response.json();
  if(body.status==='connected'){held();await released;}
  try{await route.fulfill({response});}catch{}
 });
 await f.page.goto(`${f.origin}/settings/mailboxes?mailbox=${box.id}`);
 await f.page.getByRole('button',{name:'登录 Outlook',exact:true}).click();
 await f.page.getByLabel('Microsoft 验证码',{exact:true}).waitFor();
 if(cancelAfterCommit){
  await waitForCommit(heldResponse);
  await f.page.getByRole('button',{name:'取消授权',exact:true}).click();
 }
 await f.page.getByText('Microsoft 已授权，收信连接已保存。',{exact:true}).waitFor({timeout:25000});
 release();
 assert.equal(await f.page.getByText('已取消 Microsoft 授权。',{exact:true}).count(),0);
 const row=await f.db.imapConnection.findUniqueOrThrow({where:{id}});
 assert.equal(row.configVersion,2);
 assert.ok(row.encryptedCredential);
 assert.equal(await f.db.mailbox.count(),1);
 const devices=await f.page.getByRole('region',{name:'Microsoft 设备授权',exact:true}).count();
 assert.equal(devices,0,'successful reauthorization must remove the obsolete device-code UI');
});
