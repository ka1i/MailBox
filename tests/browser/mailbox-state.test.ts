import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolve } from 'node:path';
import { browserWorkspace } from '../helpers/browser-workspace';
import { startImapServer } from '../helpers/imap-server';
import { MailboxService } from '../../src/lib/mail/service';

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

