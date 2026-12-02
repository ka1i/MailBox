import assert from 'node:assert/strict';
import {test} from 'node:test';
import { ImapFlow } from 'imapflow';
import { createImapTransport } from '../src/lib/imap/transport';
import { startImapServer, fixtureCertificate } from './helpers/imap-server';
test('OAuth transport authenticates using XOAUTH2 and opens read-only INBOX with trusted TLS',async t=>{
 const fixture=await startImapServer({oauthAccessToken:'fixture-access-token'});t.after(()=>fixture.close());
 const transport=createImapTransport(options=>new ImapFlow({...options,host:'127.0.0.1',port:fixture.port,tls:{rejectUnauthorized:true,ca:fixtureCertificate,servername:'localhost'}}));
 const session=await transport.open({host:'outlook.office365.com',login:'alice@outlook.com',authType:'microsoft_oauth',accessToken:'fixture-access-token'},new AbortController().signal);
 assert.equal(session.uidValidity,'123');await session.close();
 assert.ok(fixture.commands.some(c=>c.startsWith('AUTHENTICATE XOAUTH2')));assert.ok(fixture.commands.some(c=>c.startsWith('EXAMINE')));assert.ok(!fixture.commands.some(c=>c.startsWith('LOGIN')));
});
