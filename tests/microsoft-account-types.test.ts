import assert from 'node:assert/strict';
import {test} from 'node:test';
import {testDatabase} from './helpers/database';
import {MicrosoftOAuthClient} from '../src/lib/imap/microsoft-oauth';
import {MicrosoftAuthorizationService} from '../src/lib/imap/microsoft-authorization';
import {ImapConnectionService} from '../src/lib/imap/connection-service';
import {encryptPurpose, decryptMicrosoftCredential, encryptMicrosoftCredential} from '../src/lib/imap/credentials';
import {newSession} from '../src/lib/auth/session';
import type {ImapTransport} from '../src/lib/imap/types';
const key=()=>Buffer.alloc(32,9);
const tokens={version:1 as const,accessToken:'access',refreshToken:'refresh',expiresAt:Date.now()+3600000};
const config={clientId:'id'};
test('credential v3 binds type and client while legacy credentials require reauthorization',()=>{
 const owner={userId:'u',connectionId:'c'};
 const legacy=encryptPurpose(tokens,key(),['mailbox:imap:microsoft:v1','u','c']);
 assert.deepEqual(decryptMicrosoftCredential(legacy,key(),owner,'personal'),{tokens,clientId:null});
 assert.throws(()=>decryptMicrosoftCredential(legacy,key(),owner,'organization'));
 for(const type of ['personal','organization'] as const){const encrypted=encryptMicrosoftCredential(tokens,key(),owner,type,'id');assert.deepEqual(decryptMicrosoftCredential(encrypted,key(),owner,type),{tokens,clientId:'id'});assert.throws(()=>decryptMicrosoftCredential(encrypted,key(),owner,type==='personal'?'organization':'personal'));}
});
async function setup(t:Parameters<typeof testDatabase>[0]){
 const {db}=await testDatabase(t);const user=await db.user.create({data:{username:'A',usernameKey:'a',passwordHash:'x'}});const session=newSession(new Date());await db.session.create({data:{tokenHash:session.tokenHash,userId:user.id,credentialVersion:0,expiresAt:session.expiresAt}});
 let time=Date.now(); const inputs:unknown[]=[];const urls:string[]=[];
 const remote:ImapTransport={async open(input){inputs.push(input);return {uidValidity:'1',snapshotUpperUid:0,async scanPage(c){return{uids:[],scannedThrough:c,exhausted:true};},async read(){return{rejected:'vanished'};},async close(){}};}};
 const client=new MicrosoftOAuthClient(config,async url=>{urls.push(String(url));return Response.json(String(url).endsWith('/devicecode')?{device_code:'secret',user_code:'ABCD-EFGH',verification_uri:'https://microsoft.com/devicelogin',expires_in:600,interval:5}:{access_token:'access',refresh_token:'refresh',token_type:'Bearer',expires_in:3600,scope:'https://outlook.office.com/IMAP.AccessAsUser.All'});},()=>new Date(time));
 const service=new MicrosoftAuthorizationService(db,client,new ImapConnectionService(db,remote,key,()=>new Set(['outlook.office365.com'])),key,()=>new Date(time));
 const complete=async(state:string)=>{time+=5000;const result=await service.poll(session.token,state);assert.equal(result.status,'connected');if(result.status!=='connected')throw Error();return db.imapConnection.findUniqueOrThrow({where:{mailboxId:result.mailboxId}});};
 return {db,user,session,service,inputs,urls,complete};
}
test('organization device grant uses its authority and independent UPN survives reauthorization and disconnect',async t=>{
 const f=await setup(t);const view=await f.service.begin(f.session.token,{kind:'add',accountType:'organization',address:'mail@example.com',login:'upn@tenant.onmicrosoft.com'});const result=await f.complete(view.authorizationId);
 assert.equal(result.microsoftAccountType,'organization');assert.equal(result.login,'upn@tenant.onmicrosoft.com');assert.match(f.urls[0],/\/organizations\//);
 await f.db.imapImport.create({data:{connectionId:result.id,folderPath:'INBOX',uidValidity:'1',uid:BigInt(1),skipReason:'vanished'}});
 await f.db.imapConnection.update({where:{id:result.id},data:{encryptedCredential:null}});
 const reauth=await f.service.begin(f.session.token,{kind:'reauthorize',connectionId:result.id});await f.complete(reauth.authorizationId);
 assert.equal((await f.db.imapConnection.findUniqueOrThrow({where:{id:result.id}})).login,'upn@tenant.onmicrosoft.com');assert.equal(await f.db.imapImport.count(),1);
});
test('begin rejects missing or injected account type; pending cannot cross a changed persisted type',async t=>{
 const f=await setup(t);
 for(const accountType of [undefined,'consumers','https://evil.example'])await assert.rejects(f.service.begin(f.session.token,{kind:'add',address:'a@example.com',accountType} as never));
 const start=await f.service.begin(f.session.token,{kind:'add',address:'a@example.com',accountType:'personal'});const first=await f.complete(start.authorizationId);
 const reauth=await f.service.begin(f.session.token,{kind:'reauthorize',connectionId:first.id});await f.db.imapConnection.update({where:{id:first.id},data:{microsoftAccountType:'organization'}});
 await assert.rejects(f.complete(reauth.authorizationId),{code:'configuration_changed'});
});
test('account migration preserves every old row and child and enforces legal pairs',async t=>{
 const {db}=await testDatabase(t,async(db,name)=>{if(name!=='20261202002000_microsoft_oauth')return;
 await db.user.create({data:{id:'u',username:'U',usernameKey:'u',passwordHash:'x'}});
 for(const [id,type,cipher] of [['password','password','password-envelope'],['personal','microsoft_oauth','legacy-envelope'],['disconnected','microsoft_oauth',null]] as const){
 await db.mailbox.create({data:{id,userId:'u',address:`${id}@example.com`}});
 await db.$executeRawUnsafe('INSERT INTO ImapConnection(id,mailboxId,host,login,authType,encryptedCredential,updatedAt) VALUES (?,?,?,?,?,?,CURRENT_TIMESTAMP)',id,id,'outlook.office365.com','old-login',type,cipher);
 await db.$executeRawUnsafe('INSERT INTO ImapFolderState(connectionId,uidValidity,lastUid) VALUES (?,\'1\',8)',id);await db.$executeRawUnsafe('INSERT INTO ImapImport(connectionId,folderPath,uidValidity,uid,skipReason) VALUES (?,\'INBOX\',\'1\',8,\'vanished\')',id);
 }});
 const rows=await db.imapConnection.findMany({orderBy:{id:'asc'}});assert.deepEqual(rows.map(r=>[r.id,r.microsoftAccountType,r.encryptedCredential]),[['disconnected','personal',null],['password',null,'password-envelope'],['personal','personal','legacy-envelope']]);assert.equal(await db.imapFolderState.count(),3);assert.equal(await db.imapImport.count(),3);assert.deepEqual(await db.$queryRawUnsafe('PRAGMA foreign_key_check'),[]);
 for(const data of [{authType:'password',microsoftAccountType:'personal'},{authType:'microsoft_oauth',microsoftAccountType:null},{authType:'microsoft_oauth',microsoftAccountType:'consumers'}])await assert.rejects(db.imapConnection.update({where:{id:'personal'},data}));
});

test('device migration drops only ephemeral authorization and enforces polling and lease invariants',async t=>{
 const session=newSession(new Date());
 const {db}=await testDatabase(t,async(db,name)=>{
  if(name!=='20261202003000_microsoft_account_type')return;
  await db.user.create({data:{id:'device-owner',username:'U',usernameKey:'device-owner',passwordHash:'unchanged'}});
  await db.session.create({data:{tokenHash:session.tokenHash,userId:'device-owner',credentialVersion:0,expiresAt:session.expiresAt}});
  await db.$executeRawUnsafe('INSERT INTO MicrosoftAuthorization(stateHash,sessionHash,credentialVersion,encryptedRequest,expiresAt) VALUES (?,?,?,?,?)','old-callback',session.tokenHash,0,'old-encrypted-request',session.expiresAt);
  await db.mailbox.create({data:{id:'preserved-mailbox',userId:'device-owner',address:'old@example.com',folders:{create:{id:'preserved-folder',kind:'inbox'}}}});
  await db.imapConnection.create({data:{id:'preserved-connection',mailboxId:'preserved-mailbox',host:'outlook.office365.com',login:'old@example.com',authType:'microsoft_oauth',microsoftAccountType:'personal',encryptedCredential:'legacy-ciphertext'}});
  await db.imapFolderState.create({data:{connectionId:'preserved-connection',uidValidity:'99',lastUid:BigInt(42)}});
  await db.imapImport.create({data:{connectionId:'preserved-connection',folderPath:'INBOX',uidValidity:'99',uid:BigInt(42),skipReason:'vanished'}});
  await db.message.create({data:{id:'preserved-message',mailboxId:'preserved-mailbox',folderId:'preserved-folder',senderName:'Sender',senderEmail:'s@example.com',recipientName:'Recipient',recipientEmail:'old@example.com',subject:'Keep me',preview:'Saved',body:[],receivedAt:new Date()}});
 });
 assert.equal(await db.microsoftAuthorization.count(),0);
 assert.equal((await db.user.findUniqueOrThrow({where:{id:'device-owner'}})).passwordHash,'unchanged');
 assert.equal(await db.session.count(),1);assert.equal(await db.mailbox.count(),1);assert.equal(await db.folder.count(),1);assert.equal(await db.message.count(),1);assert.equal(await db.imapImport.count(),1);
 assert.equal((await db.imapConnection.findUniqueOrThrow({where:{id:'preserved-connection'}})).encryptedCredential,'legacy-ciphertext');
 assert.equal((await db.imapFolderState.findFirstOrThrow()).lastUid,BigInt(42));
 const data={stateHash:'new-device',sessionHash:session.tokenHash,credentialVersion:0,encryptedRequest:'encrypted',expiresAt:session.expiresAt,intervalSeconds:5,nextPollAt:new Date()};
 await db.microsoftAuthorization.create({data});
 for(const change of [{intervalSeconds:0},{intervalSeconds:4},{leaseToken:'unpaired'},{leaseExpiresAt:new Date()}])await assert.rejects(db.microsoftAuthorization.update({where:{stateHash:data.stateHash},data:change}));
 await db.microsoftAuthorization.update({where:{stateHash:data.stateHash},data:{leaseToken:'paired',leaseExpiresAt:new Date()}});
 await db.session.delete({where:{tokenHash:session.tokenHash}});assert.equal(await db.microsoftAuthorization.count(),0);assert.deepEqual(await db.$queryRawUnsafe('PRAGMA foreign_key_check'),[]);
});
