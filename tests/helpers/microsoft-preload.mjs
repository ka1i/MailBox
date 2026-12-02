// Loaded only by isolated test servers. Production endpoints cannot be overridden.
import tls from 'node:tls';
import {writeFileSync} from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
const connect=tls.connect, port=Number(process.env.MAILBOX_TEST_IMAP_PORT);
if(!Number.isInteger(port)||port<1||port>65535) throw Error('Invalid local fixture port');
tls.connect=function(options,...rest){
 if(options && typeof options==='object' && options.host==='outlook.office365.com' && Number(options.port)===993) return connect.call(this,{...options,host:'127.0.0.1',port,servername:'localhost'},...rest);
 throw Error('Test forbids non-fixture TLS destinations');
};
syncBuiltinESMExports();
const originalFetch=globalThis.fetch;
let sequence=0;
const polls=new Map();
globalThis.fetch=async function(input,init){
 const url=String(input instanceof Request?input.url:input);
 if(/^https:\/\/login\.microsoftonline\.com\/(consumers|organizations)\/oauth2\/v2\.0\/(devicecode|token)$/.test(url)){
  const body=new URLSearchParams(String(init?.body));
  if(body.get('client_id')!=='test-client' || body.has('client_secret') || body.has('redirect_uri')) throw Error('Invalid public client request');
  if(url.endsWith('/devicecode')){
   const deviceCode=`device-secret-marker-${++sequence}`;
   polls.set(deviceCode,0);
   return Response.json({device_code:deviceCode,user_code:`TEST-CODE-${sequence}`,verification_uri:'https://microsoft.com/devicelogin',expires_in:900,interval:5});
  }
  if(body.get('grant_type')==='urn:ietf:params:oauth:grant-type:device_code'){
   const code=body.get('device_code');
   if(!polls.has(code)) return Response.json({error:'bad_verification_code'},{status:400});
   const count=polls.get(code)+1; polls.set(code,count);
   const mode=process.env.MAILBOX_TEST_DEVICE_MODE;
   const error=mode==='denied'?'authorization_declined':mode==='expired'?'expired_token':mode==='pending'||count===1?'authorization_pending':undefined;
   if(error)return Response.json({error,error_description:'private Microsoft detail'},{status:400});
   if(process.env.MAILBOX_TEST_DEVICE_POLL_MARKER)writeFileSync(process.env.MAILBOX_TEST_DEVICE_POLL_MARKER,'polling');
   if(process.env.MAILBOX_TEST_DEVICE_DELAY_MS)await new Promise(resolve=>setTimeout(resolve,Number(process.env.MAILBOX_TEST_DEVICE_DELAY_MS)));
  }else if(body.get('grant_type')!=='refresh_token') throw Error('Invalid fixture grant');
  return Response.json({access_token:'fixture-access-token',refresh_token:'fixture-refresh-token',expires_in:3600,token_type:'Bearer',scope:'https://outlook.office.com/IMAP.AccessAsUser.All'});
 }
 const parsed=new URL(url);
 if(!['127.0.0.1','localhost'].includes(parsed.hostname)) throw Error('Test forbids external fetch');
 return originalFetch(input,init);
};
