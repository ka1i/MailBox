import assert from 'node:assert/strict';
import {test} from 'node:test';
import {testDatabase} from './helpers/database';
test('OAuth migration defaults existing password rows while preserving imports, state, and constraints',async t=>{
 const {db}=await testDatabase(t,async(db,name)=>{
  if(name!=='20261202001000_imap_message_metadata')return;
  await db.user.create({data:{id:'old-user',username:'Old',usernameKey:'old',passwordHash:'x'}});
  await db.mailbox.create({data:{id:'old-mail',userId:'old-user',address:'old@example.com'}});
  await db.$executeRawUnsafe(`INSERT INTO ImapConnection(id,mailboxId,host,login,encryptedCredential,updatedAt) VALUES ('old-c','old-mail','imap.qq.com','old-login','unchanged-ciphertext',CURRENT_TIMESTAMP)`);
  await db.$executeRawUnsafe(`INSERT INTO ImapFolderState(connectionId,uidValidity,lastUid) VALUES ('old-c','123',7)`);
  await db.$executeRawUnsafe(`INSERT INTO ImapImport(connectionId,folderPath,uidValidity,uid,skipReason) VALUES ('old-c','INBOX','123',7,'vanished')`);
 });
 const old=await db.imapConnection.findUniqueOrThrow({where:{id:'old-c'}});assert.equal(old.authType,'password');assert.equal(old.encryptedCredential,'unchanged-ciphertext');assert.equal(old.configVersion,1);assert.equal((await db.imapFolderState.findFirstOrThrow()).lastUid,BigInt(7));assert.equal(await db.imapImport.count(),1);
 assert.deepEqual(await db.$queryRawUnsafe('PRAGMA foreign_key_check'),[]);
 await assert.rejects(db.imapConnection.update({where:{id:old.id},data:{authType:'unknown'}}));
 await assert.rejects(db.imapConnection.update({where:{id:old.id},data:{leaseToken:'without-expiry'}}));
 await db.imapConnection.delete({where:{id:old.id}});assert.equal(await db.imapImport.count(),0);assert.equal(await db.imapFolderState.count(),0);
});
