import assert from 'node:assert/strict';
import {test} from 'node:test';
import { testDatabase } from './helpers/database';
import { encryptMicrosoftCredential, decryptMicrosoftCredential, decryptImapCredential, encryptImapCredential, decryptPurpose } from '../src/lib/imap/credentials';
import { ImapConnectionService } from '../src/lib/imap/connection-service';
import { MicrosoftAuthorizationService } from '../src/lib/imap/microsoft-authorization';
import { MicrosoftOAuthClient } from '../src/lib/imap/microsoft-oauth';
import { newSession } from '../src/lib/auth/session';
import type {ImapTransport} from '../src/lib/imap/types';
const key=()=>Buffer.alloc(32,5);
const tokens={version:1 as const,accessToken:'access',refreshToken:'refresh',expiresAt:Date.now()+3600000};
const remote:ImapTransport={async open(){return {uidValidity:'1',snapshotUpperUid:0,async scanPage(c){return {uids:[],scannedThrough:c,exhausted:true};},async read(){return {rejected:'vanished'};},async close(){}};}};
test('OAuth envelopes require matching purpose and owner; malformed token structures are rejected',()=>{
 const owner={userId:'u',connectionId:'c'}, encrypted=encryptMicrosoftCredential(tokens,key(),owner,'personal','id');
 assert.deepEqual(decryptMicrosoftCredential(encrypted,key(),owner),{tokens,clientId:'id'});
 assert.throws(()=>decryptImapCredential(encrypted,key(),owner));
 assert.throws(()=>decryptMicrosoftCredential(encrypted,key(),{...owner,connectionId:'other'}));
 assert.throws(()=>decryptMicrosoftCredential(encryptImapCredential('password',key(),owner),key(),owner));
 assert.throws(()=>decryptMicrosoftCredential(encryptMicrosoftCredential({...tokens,expiresAt:NaN},key(),owner,'personal','id'),key(),owner));
 assert.throws(()=>decryptPurpose('x'.repeat(200001),key(),['x']));
});
async function setup(t:Parameters<typeof testDatabase>[0]){
 const {db}=await testDatabase(t);const user=await db.user.create({data:{username:'A',usernameKey:'a',passwordHash:'x'}}); const session=newSession(new Date());await db.session.create({data:{userId:user.id,tokenHash:session.tokenHash,expiresAt:session.expiresAt,credentialVersion:0}});
 let time=Date.now(); let during=async()=>{};
 const connections=new ImapConnectionService(db,{async open(i,s){await during();return remote.open(i,s);}},key,()=>new Set(['outlook.office365.com']));
 const client=new MicrosoftOAuthClient({clientId:'id'},async url=>Response.json(String(url).endsWith('/devicecode')?{device_code:'secret',user_code:'ABCD-EFGH',verification_uri:'https://microsoft.com/devicelogin',expires_in:600,interval:5}:{access_token:'access',refresh_token:'refresh',expires_in:3600,token_type:'Bearer',scope:'https://outlook.office.com/IMAP.AccessAsUser.All'}),()=>new Date(time));
 const auth=new MicrosoftAuthorizationService(db,client,connections,key,()=>new Date(time));
 const begin=async(intent:Parameters<typeof auth.begin>[1])=>(await auth.begin(session.token,intent)).authorizationId;
 const complete=async(state:string)=>{time+=5000;const result=await auth.poll(session.token,state);assert.equal(result.status,'connected');if(result.status!=='connected')throw Error();return db.imapConnection.findUniqueOrThrow({where:{mailboxId:result.mailboxId}});};
 return{db,user,session,connections,auth,begin,complete,during:(f:()=>Promise<void>)=>{during=f;}};
}
for(const change of ['disconnect','password-change','account-type-change'] as const) test(`authorization cannot save after ${change} during verification`,async t=>{
 const f=await setup(t);const first=await f.complete(await f.begin({kind:'add',accountType:'personal',address:'a@outlook.com'}));const state=await f.begin({kind:'reauthorize',connectionId:first.id});
 f.during(async()=>{if(change==='disconnect')await f.connections.disconnect(f.user.id,first.id);else if(change==='account-type-change')await f.db.imapConnection.update({where:{id:first.id},data:{microsoftAccountType:'organization'}});else await f.db.user.update({where:{id:f.user.id},data:{credentialVersion:{increment:1}}});});
 await assert.rejects(f.complete(state)); const row=await f.db.imapConnection.findUniqueOrThrow({where:{id:first.id}});
 assert.equal(row.configVersion,change==='disconnect'?2:1);assert.equal(row.encryptedCredential===null,change==='disconnect');
});
test('reauthorization preserves identity, import history and rejects password downgrade',async t=>{
 const f=await setup(t);const first=await f.complete(await f.begin({kind:'add',accountType:'personal',address:'a@outlook.com'}));
 await f.db.imapImport.create({data:{connectionId:first.id,folderPath:'INBOX',uidValidity:'1',uid:BigInt(1),skipReason:'vanished'}});
 await f.db.imapConnection.update({where:{id:first.id},data:{leaseToken:'worker',leaseExpiresAt:new Date(Date.now()+60000)}});
 const second=await f.complete(await f.begin({kind:'reauthorize',connectionId:first.id}));
 assert.equal(second.id,first.id);assert.equal(await f.db.imapImport.count(),1);const row=await f.db.imapConnection.findUniqueOrThrow({where:{id:first.id}});assert.equal(row.configVersion,2);assert.equal(row.leaseToken,null);
 await assert.rejects(f.connections.replaceCredential(f.user.id,first.id,'password'),{code:'configuration_changed'});
 await assert.rejects(f.connections.save(f.user.id,first.mailboxId,{host:row.host,login:row.login,password:'password'}),{code:'configuration_changed'});
});
test('new OAuth connect verifies and attaches to the existing legacy mailbox',async t=>{
 const f=await setup(t);const mailbox=await f.db.mailbox.create({data:{userId:f.user.id,address:'legacy@outlook.com'}});const result=await f.complete(await f.begin({kind:'connect',accountType:'personal',mailboxId:mailbox.id}));assert.equal(result.mailboxId,mailbox.id);assert.equal(await f.db.mailbox.count(),1);
});
test('failed atomic OAuth insertion also rolls back legacy normalization',async t=>{
 const f=await setup(t);const legacy=await f.db.mailbox.create({data:{userId:f.user.id,address:' LEGACY@example.com '}});await f.db.$executeRawUnsafe("CREATE TRIGGER fail_oauth BEFORE INSERT ON ImapConnection BEGIN SELECT RAISE(ABORT, 'injected'); END");
 await assert.rejects(f.complete(await f.begin({kind:'add',accountType:'personal',address:'a@outlook.com'})));assert.deepEqual(await f.db.mailbox.findUnique({where:{id:legacy.id}}),legacy);assert.equal(await f.db.folder.count(),0);assert.equal(await f.db.imapConnection.count(),0);assert.equal(await f.db.microsoftAuthorization.count(),0);
});
test('new begin supersedes authorization during IMAP verification',async t=>{
 const f=await setup(t); const first=await f.begin({kind:'add',accountType:'personal',address:'a@outlook.com'});
 let second=''; f.during(async()=>{second=await f.begin({kind:'add',accountType:'personal',address:'b@outlook.com'});});
 await assert.rejects(f.complete(first)); assert.equal(await f.db.microsoftAuthorization.count(),1);assert.equal(await f.db.mailbox.count(),0);
 f.during(async()=>{});await f.complete(second);assert.equal(await f.db.mailbox.count(),1);assert.equal(await f.db.microsoftAuthorization.count(),1);
});
