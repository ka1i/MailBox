import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { testDatabase } from './helpers/database';
import { newSession } from '../src/lib/auth/session';
import { ImapConnectionService } from '../src/lib/imap/connection-service';
import { MicrosoftAuthorizationService } from '../src/lib/imap/microsoft-authorization';
import { MicrosoftOAuthClient } from '../src/lib/imap/microsoft-oauth';
import { decryptPurpose, decryptMicrosoftCredential } from '../src/lib/imap/credentials';
import type { ImapTransport } from '../src/lib/imap/types';
const key = () => Buffer.alloc(32, 6);
const hosts = () => new Set(['outlook.office365.com']);
const transport: ImapTransport = { async open() { return { uidValidity: '1', snapshotUpperUid: 0, async scanPage(c) { return {uids: [], scannedThrough: c, exhausted: true}; }, async read() { return {rejected: 'vanished'}; }, async close() {} }; } };
async function fixture(t: Parameters<typeof testDatabase>[0]) {
  const { db } = await testDatabase(t);
  const user = await db.user.create({data: {username: 'Alice', usernameKey: 'alice', passwordHash: 'unused'}});
  let time = Date.now(); const now = () => new Date(time);
  const session = newSession(now());
  await db.session.create({data: {tokenHash: session.tokenHash, expiresAt: session.expiresAt, userId: user.id, credentialVersion: 0}});
  let exchanges = 0, result = 'authorized', application: string|null = 'id', deviceCode = 'private-device-code';
  let duringFetch = async () => {}, duringVerify = async () => {}, duringBegin = async () => {};
  const client = new MicrosoftOAuthClient({clientId: 'id'}, async url => {
    if (String(url).endsWith('/devicecode')) {await duringBegin();return Response.json({device_code:deviceCode, user_code:'ABCD-EFGH', verification_uri:'https://microsoft.com/devicelogin',expires_in:600,interval:5});}
    exchanges++; await duringFetch();
    if (result !== 'authorized') return Response.json({error: result}, {status:400});
    return Response.json({access_token: 'access', refresh_token: 'refresh', expires_in: 3600, token_type: 'Bearer', scope: 'https://outlook.office.com/IMAP.AccessAsUser.All'});
  }, now);
  const service = new MicrosoftAuthorizationService(db, client, new ImapConnectionService(db, {async open(i,s){await duringVerify();return transport.open(i,s);}}, key, hosts), key, now, () => application);
  const begin = () => service.begin(session.token, {kind: 'add', accountType: 'personal', address: 'alice@outlook.com', name: 'Alice'});
  const poll = (id: string) => service.poll(session.token,id);
  return {db,user,session,service,begin,poll,now,code:(s:string)=>{deviceCode=s;},device:(f:()=>Promise<void>)=>{duringBegin=f;},advance:(n:number)=>{time+=n;},exchanges:()=>exchanges,result:(r:string)=>{result=r;},fetch:(f:()=>Promise<void>)=>{duringFetch=f;},verify:(f:()=>Promise<void>)=>{duringVerify=f;},application:(v:string|null)=>{application=v;}};
}
test('device authorization exposes only public code, verifies IMAP, saves bound credentials once and retains only a completion receipt', async t => {
  const f=await fixture(t), view=await f.begin();
  assert.deepEqual(Object.keys(view).sort(),['authorizationId','expiresAt','retryAfterSeconds','userCode','verificationUri']);
  assert.equal(view.userCode,'ABCD-EFGH'); assert.equal(view.retryAfterSeconds,5);
  const row=await f.db.microsoftAuthorization.findFirstOrThrow();assert.ok(!row.encryptedRequest.includes('private-device-code'));
  assert.equal(row.stateHash,createHash('sha256').update(view.authorizationId).digest('hex'));
  assert.deepEqual(await f.poll(view.authorizationId),{status:'pending',retryAfterSeconds:5});assert.equal(f.exchanges(),0);
  f.advance(5000);const result=await f.poll(view.authorizationId);assert.equal(result.status,'connected');assert.equal(await f.db.folder.count(),6);
  const connection=await f.db.imapConnection.findFirstOrThrow();assert.equal(decryptMicrosoftCredential(connection.encryptedCredential!,key(),{userId:f.user.id,connectionId:connection.id}).clientId,'id');
  assert.deepEqual(await f.poll(view.authorizationId),result);assert.equal(f.exchanges(),1);
 assert.equal(await f.db.imapConnection.count(),1);
 const completed=await f.db.microsoftAuthorization.findFirstOrThrow();
 assert.equal(completed.expiresAt.getTime(),view.expiresAt);
 assert.equal(completed.leaseToken,null);assert.equal(completed.leaseExpiresAt,null);
 const receipt=decryptPurpose(completed.encryptedRequest,key(),['mailbox:microsoft:device:v1',completed.sessionHash,completed.stateHash]);
 assert.deepEqual(receipt,{version:1,status:'connected',clientId:'id',mailboxId:connection.mailboxId});
});
test('pending and persistent slow_down enforce next poll interval on the server', async t=>{
 const f=await fixture(t), view=await f.begin();f.result('authorization_pending');f.advance(5000);
 assert.deepEqual(await f.poll(view.authorizationId),{status:'pending',retryAfterSeconds:5});
 f.result('slow_down');f.advance(5000);assert.deepEqual(await f.poll(view.authorizationId),{status:'pending',retryAfterSeconds:10});
 f.advance(5000);assert.deepEqual(await f.poll(view.authorizationId),{status:'pending',retryAfterSeconds:5});assert.equal(f.exchanges(),2);
 f.advance(5000);assert.deepEqual(await f.poll(view.authorizationId),{status:'pending',retryAfterSeconds:15});assert.equal((await f.db.microsoftAuthorization.findFirstOrThrow()).intervalSeconds,15);
});
for(const mode of ['other-session','expired','superseded','cancelled','application-changed','invalid-id'] as const) test(`pending rejects ${mode} before token request`,async t=>{
 const f=await fixture(t), view=await f.begin();f.advance(5000);let token=f.session.token,id=view.authorizationId;
 if(mode==='other-session'){const s=newSession(f.now());token=s.token;await f.db.session.create({data:{tokenHash:s.tokenHash,userId:f.user.id,credentialVersion:0,expiresAt:s.expiresAt}});}
 if(mode==='expired')f.advance(600001);if(mode==='superseded')await f.begin();if(mode==='cancelled')await f.service.cancel(token,id);if(mode==='application-changed')f.application('new-id');if(mode==='invalid-id')id='bad';
 await assert.rejects(f.service.poll(token,id),{code:mode==='expired'?'oauth_expired':'oauth_invalid'});
 await assert.rejects(f.service.cancel(token,id),{code:mode==='expired'?'oauth_expired':'oauth_invalid'});assert.equal(f.exchanges(),0);assert.equal(await f.db.mailbox.count(),0);
});
for(const phase of ['fetch','verify'] as const)for(const mode of ['cancel','logout','password','supersede','application','expired','lease-expired'] as const)test(`${mode} during ${phase} cannot save credentials`,async t=>{
 const f=await fixture(t), view=await f.begin();f.advance(5000);
 f[phase](async()=>{if(mode==='cancel')await f.service.cancel(f.session.token,view.authorizationId);if(mode==='logout')await f.db.session.delete({where:{tokenHash:f.session.tokenHash}});if(mode==='password')await f.db.user.update({where:{id:f.user.id},data:{credentialVersion:1}});if(mode==='supersede')await f.begin();if(mode==='application')f.application('other');if(mode==='expired')f.advance(600001);if(mode==='lease-expired')f.advance(60001);});
 await assert.rejects(f.poll(view.authorizationId));assert.equal(await f.db.mailbox.count(),0);assert.equal(await f.db.imapConnection.count(),0);
});
test('concurrent poll has one remote claim and cancellation remains responsive during fetch',async t=>{
 const f=await fixture(t),view=await f.begin();f.advance(5000);let release!:()=>void, started!:()=>void;const waiting=new Promise<void>(r=>{started=r;});
 f.fetch(async()=>{started();await new Promise<void>(r=>{release=r;});});const first=f.poll(view.authorizationId);await waiting;
 const second=await f.poll(view.authorizationId);assert.equal(second.status,'pending');assert.equal(f.exchanges(),1);
 await f.service.cancel(f.session.token,view.authorizationId);release();await assert.rejects(first);assert.equal(await f.db.mailbox.count(),0);
});
for(const error of ['access_denied','expired_token'])test(`${error} invalidates the grant`,async t=>{const f=await fixture(t),view=await f.begin();f.advance(5000);f.result(error);await assert.rejects(f.poll(view.authorizationId));assert.equal(await f.db.microsoftAuthorization.count(),0);});

 test('a device code accepted by the protocol remains usable after encrypted persistence',async t=>{
 const f=await fixture(t);f.code('s'.repeat(10000));const view=await f.begin();f.advance(5000);assert.equal((await f.poll(view.authorizationId)).status,'connected');
});
for(const mode of ['logout','password','application'] as const)test(`begin cannot return a grant after ${mode} during its request`,async t=>{
 const f=await fixture(t);f.device(async()=>{if(mode==='logout')await f.db.session.delete({where:{tokenHash:f.session.tokenHash}});if(mode==='password')await f.db.user.update({where:{id:f.user.id},data:{credentialVersion:1}});if(mode==='application')f.application('other');});
 await assert.rejects(f.begin());assert.equal(await f.db.microsoftAuthorization.count(),0);
});
test('newer begin supersedes a pending device request without allowing its late result to replace the winner',async t=>{
 const f=await fixture(t);let release!:()=>void,started!:()=>void;const waiting=new Promise<void>(r=>{started=r;});
 f.device(async()=>{started();await new Promise<void>(r=>{release=r;});});const first=f.begin();await waiting;f.device(async()=>{});
 const second=await f.begin();release();await assert.rejects(first);assert.equal(await f.db.microsoftAuthorization.count(),1);
 f.advance(5000);assert.equal((await f.poll(second.authorizationId)).status,'connected');
});
test('copying encrypted device state to another authorization fails before token exchange',async t=>{
 const f=await fixture(t);await f.begin();const old=await f.db.microsoftAuthorization.findFirstOrThrow();const current=await f.begin();
 await f.db.microsoftAuthorization.updateMany({data:{encryptedRequest:old.encryptedRequest}});f.advance(5000);
 await assert.rejects(f.poll(current.authorizationId),{code:'oauth_invalid'});assert.equal(f.exchanges(),0);
});

for (const kind of ['add','connect','reauthorize'] as const) test(`cancel after ${kind} completion returns saved outcome without another exchange`,async t=>{
 const f=await fixture(t);
 const mailbox=kind==='connect' ? await f.db.mailbox.create({data:{userId:f.user.id,address:'attached@outlook.com'}}) : null;
 let view=mailbox ? await f.service.begin(f.session.token,{kind:'connect',accountType:'personal',mailboxId:mailbox.id}) : await f.begin();
 f.advance(5000);
 let result=await f.poll(view.authorizationId);
 if(kind==='reauthorize'){
  const connection=await f.db.imapConnection.findFirstOrThrow();
  view=await f.service.begin(f.session.token,{kind:'reauthorize',connectionId:connection.id});
  f.advance(5000);result=await f.poll(view.authorizationId);
 }
 const saved=await f.db.imapConnection.findFirstOrThrow();
 assert.deepEqual(await f.service.cancel(f.session.token,view.authorizationId),result);
 assert.deepEqual(await f.poll(view.authorizationId),result);
 assert.deepEqual(await f.db.imapConnection.findFirstOrThrow(),saved);
 assert.equal(f.exchanges(),kind==='reauthorize'?2:1);
});
for(const mode of ['other-session','expired','logout','password','application-changed'] as const)test(`completed receipt rejects ${mode}`,async t=>{
 const f=await fixture(t),view=await f.begin();f.advance(5000);await f.poll(view.authorizationId);
 let token=f.session.token;
 if(mode==='other-session'){const s=newSession(f.now());token=s.token;await f.db.session.create({data:{tokenHash:s.tokenHash,userId:f.user.id,credentialVersion:0,expiresAt:s.expiresAt}});}
 if(mode==='expired')f.advance(600001);
 if(mode==='logout')await f.db.session.delete({where:{tokenHash:f.session.tokenHash}});
 if(mode==='password')await f.db.user.update({where:{id:f.user.id},data:{credentialVersion:1}});
 if(mode==='application-changed')f.application('new-id');
 await assert.rejects(f.service.cancel(token,view.authorizationId));
 await assert.rejects(f.service.poll(token,view.authorizationId));
 assert.equal(f.exchanges(),1);assert.equal(await f.db.imapConnection.count(),1);
});

test('completion receipt remains bound to its authorization context',async t=>{
 const f=await fixture(t),first=await f.begin();f.advance(5000);await f.poll(first.authorizationId);
 const receipt=await f.db.microsoftAuthorization.findFirstOrThrow();
 const next=await f.service.begin(f.session.token,{kind:'add',accountType:'personal',address:'second@outlook.com'});
 await f.db.microsoftAuthorization.updateMany({data:{encryptedRequest:receipt.encryptedRequest}});
 await assert.rejects(f.service.cancel(f.session.token,next.authorizationId),{code:'oauth_invalid'});
 await assert.rejects(f.poll(next.authorizationId),{code:'oauth_invalid'});
 assert.equal(f.exchanges(),1);assert.equal(await f.db.imapConnection.count(),1);
});
