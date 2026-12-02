import assert from 'node:assert/strict';
import { test } from 'node:test';
import { testDatabase } from './helpers/database';
import { ImapSyncService } from '../src/lib/imap/sync-service';
import { encryptMicrosoftCredential, decryptMicrosoftCredential, encryptPurpose } from '../src/lib/imap/credentials';
import { MicrosoftOAuthClient, type MicrosoftAccountType } from '../src/lib/imap/microsoft-oauth';
import type { ImapTransport } from '../src/lib/imap/types';
const key=()=>Buffer.alloc(32,7);
async function fixture(t: Parameters<typeof testDatabase>[0], accountType: MicrosoftAccountType = "personal") {
 const {db}=await testDatabase(t); const user=await db.user.create({data:{username:'A',usernameKey:'a',passwordHash:'unused'}});
 const mailbox=await db.mailbox.create({data:{userId:user.id,address:'a@outlook.com',folders:{create:{kind:'inbox'}}}});
 let time=1000000, opens=0, refreshes=0; const now=()=>new Date(time);
 const tokens={version:1 as const,accessToken:'old',refreshToken:'refresh',expiresAt:time-1};
 const encrypted=encryptMicrosoftCredential(tokens,key(),{userId:user.id,connectionId:'c'},accountType,'id');
 await db.imapConnection.create({data:{id:'c',mailboxId:mailbox.id,host:'outlook.office365.com',login:'a@outlook.com',authType:'microsoft_oauth',microsoftAccountType:accountType,encryptedCredential:encrypted}});
 let duringRefresh=async()=>{}; let error:string|undefined;
 const client=new MicrosoftOAuthClient({clientId:'id'},async url=>{assert.equal(String(url),`https://login.microsoftonline.com/${accountType === "personal" ? "consumers" : "organizations"}/oauth2/v2.0/token`);refreshes++;await duringRefresh();return new Response(JSON.stringify(error?{error}:{access_token:'new',refresh_token:'rotated',expires_in:3600,token_type:'Bearer',scope:'https://outlook.office.com/IMAP.AccessAsUser.All'}),{status:error?400:200});},now);
 const remote:ImapTransport={async open(input){opens++;assert.ok('authType' in input);assert.equal(input.accessToken,'new');return{uidValidity:'1',snapshotUpperUid:0,async scanPage(c){return{uids:[],scannedThrough:c,exhausted:true};},async read(){return{rejected:'vanished'};},async close(){}};}};
 const service=new ImapSyncService(db,remote,key,now,()=> 'lease',()=>new Set(['outlook.office365.com']),client);
 return {db,user,tokens,encrypted,run:()=>service.runBatch(user.id,'c'),row:()=>db.imapConnection.findUniqueOrThrow({where:{id:'c'}}),counts:()=>({opens,refreshes}),during:(f:()=>Promise<void>)=>{duringRefresh=f;},advance:(n:number)=>{time+=n;},error:(e:string)=>{error=e;}};
}
test('refresh rotates credentials under live lease without changing configuration version',async t=>{
 const f=await fixture(t);assert.equal((await f.run()).status,'progress');const row=await f.row();assert.equal(row.configVersion,1);assert.equal(decryptMicrosoftCredential(row.encryptedCredential!,key(),{userId:f.user.id,connectionId:'c'}).tokens.refreshToken,'rotated');assert.deepEqual(f.counts(),{opens:1,refreshes:1});
 await f.run();assert.deepEqual(f.counts(),{opens:2,refreshes:1});
});
for(const kind of ['disconnect','replace','lease-expired','ciphertext-changed'] as const) test(`late refresh cannot overwrite ${kind}`,async t=>{
 const f=await fixture(t);f.during(async()=>{if(kind==='lease-expired')f.advance(60001);else await f.db.imapConnection.update({where:{id:'c'},data:kind==='disconnect'?{encryptedCredential:null,configVersion:{increment:1}}:kind==='replace'?{encryptedCredential:'new-configuration',configVersion:{increment:1}}:{encryptedCredential:'changed'}});});
 const result=await f.run();assert.ok(['busy','disconnected'].includes(result.status));assert.equal(f.counts().opens,0);if(kind==='lease-expired') assert.equal((await f.row()).encryptedCredential,f.encrypted); else assert.notEqual((await f.row()).encryptedCredential,f.encrypted);
});
test('refresh finishing after batch budget persists rotation before stopping',async t=>{const f=await fixture(t);f.during(async()=>{f.advance(20001);});assert.equal((await f.run()).status,'progress');assert.equal(f.counts().opens,0);assert.equal(decryptMicrosoftCredential((await f.row()).encryptedCredential!,key(),{userId:f.user.id,connectionId:'c'}).tokens.refreshToken,'rotated');});
test('permanent authorization failure is safe and retryable network failure retains credentials',async t=>{const f=await fixture(t);f.error('invalid_grant');assert.deepEqual(await f.run(),{status:'failed',code:'reauthorization_required'});assert.equal((await f.row()).encryptedCredential,f.encrypted);f.error('temporarily_unavailable');assert.deepEqual(await f.run(),{status:'failed',code:'oauth_unavailable'});assert.equal((await f.row()).encryptedCredential,f.encrypted);});

test('organization refresh uses stored account type and writes a type-bound envelope',async t=>{
 const f=await fixture(t,'organization');assert.equal((await f.run()).status,'progress');const row=await f.row();assert.equal(decryptMicrosoftCredential(row.encryptedCredential!,key(),{userId:f.user.id,connectionId:'c'},'organization').tokens.refreshToken,'rotated');assert.throws(()=>decryptMicrosoftCredential(row.encryptedCredential!,key(),{userId:f.user.id,connectionId:'c'},'personal'));assert.equal(row.configVersion,1);
});
test('late refresh cannot cross an account type change even without a version bump',async t=>{
 const f=await fixture(t);f.during(async()=>{await f.db.imapConnection.update({where:{id:'c'},data:{microsoftAccountType:'organization'}});});assert.equal((await f.run()).status,'busy');assert.equal(f.counts().opens,0);assert.equal((await f.row()).encryptedCredential,f.encrypted);
});

for (const kind of ['legacy-v1','legacy-v2','changed-client'] as const) test(`${kind} needs reauthorization without using an access token or refreshing`,async t=>{
 const f=await fixture(t);const fresh={...f.tokens,expiresAt:Date.now()+3600000};
 const encrypted=kind==='legacy-v1'?encryptPurpose(fresh,key(),['mailbox:imap:microsoft:v1',f.user.id,'c']):kind==='legacy-v2'?encryptPurpose({version:2,accountType:'personal',tokens:fresh},key(),['mailbox:imap:microsoft:v2',f.user.id,'c','personal']):encryptMicrosoftCredential(fresh,key(),{userId:f.user.id,connectionId:'c'},'personal','different-app');
 await f.db.imapConnection.update({where:{id:'c'},data:{encryptedCredential:encrypted}});
 assert.deepEqual(await f.run(),{status:'failed',code:'reauthorization_required'});assert.deepEqual(f.counts(),{opens:0,refreshes:0});assert.equal((await f.row()).encryptedCredential,encrypted);assert.equal(await f.db.mailbox.count(),1);
});
