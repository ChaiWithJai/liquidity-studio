import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomBytes} from 'node:crypto';
import {createServer,request as nodeRequest} from 'node:http';
import {Client,StreamableHTTPClientTransport} from '@modelcontextprotocol/client';
import {createPlatform} from './platform.js';
import {DurableStore} from './storage.js';
import {googleAuthConfiguration} from './google-auth.js';
import {DefiantStrategyService} from './defiant-strategy.js';
import {retainedSemanticDocuments,SEMANTIC_MODEL,sha256} from './defiant-semantic-index.js';
import {createRemoteEvidence} from './defiant-evidence-remote.js';
import {EVIDENCE_RESOURCE,EVIDENCE_ISSUER,oauthHostConfiguration} from './defiant-evidence-oauth.js';
// node:http preserves the actual Host header; Undici fetch may replace it.
function wireFetch(url,options={}){return new Promise((resolve,reject)=>{const req=nodeRequest(url,{method:options.method||'GET',headers:options.headers},res=>{const parts=[];res.on('data',chunk=>parts.push(chunk));res.on('error',reject);res.on('end',()=>resolve(new Response(res.statusCode===204?null:Buffer.concat(parts),{status:res.statusCode,headers:res.headers})));});req.on('error',reject);if(options.body)req.write(String(options.body));req.end();});}
const publicClient={clientId:'https://chatgpt.com/oauth/client.json',redirectUri:'https://chatgpt.com/connector_platform_oauth_redirect',clientName:'ChatGPT evidence'};
const configuration=googleAuthConfiguration({STUDIO_FIREBASE_PROJECT_ID:'test-studio-project',STUDIO_FIREBASE_API_KEY:'public-key',STUDIO_FIREBASE_AUTH_DOMAIN:'test-studio-project.firebaseapp.com',STUDIO_FIREBASE_APP_ID:'public-app',STUDIO_GOOGLE_FOUNDER_EMAIL:'founder@example.com',STUDIO_GOOGLE_MARKETER_EMAIL:'marketer@example.com'});
async function fixture(t,clients=[publicClient],oauthSink,semantic=false,allowedHosts){
 const outcomes=[],oauthOutcomes=[];const store=new DurableStore(':memory:');let loads=0,revokeDuringLoad=false,loadHook,embedHook,embeddings=0;
 const platform=createPlatform({store,authMode:'google',googleAuth:{configuration,verifyIdToken:async(token,revoked)=>{assert.equal(revoked,true);if(token!=='google-fixture')throw Error('private detail');return {aud:'test-studio-project',iss:'https://securetoken.google.com/test-studio-project',sub:'managed-owner',iat:Math.floor(Date.now()/1000)-5,exp:Math.floor(Date.now()/1000)+3600,email:'founder@example.com',email_verified:true,firebase:{sign_in_provider:'google.com'}};},lookupJobUser:async()=>({uid:'managed-owner',email:'founder@example.com',emailVerified:true,disabled:false,providerData:[{providerId:'google.com'}],tokensValidAfterTime:'1970-01-01T00:00:00Z'})}});await platform.ready;
 const user=await platform.identity.authenticate('google-fixture'),organization=await platform.identity.createOrganization(user,'Invented OAuth evidence');const strategy=new DefiantStrategyService({store,identity:platform.identity,organizationId:organization.id});await strategy.enable(user,{});
 const retainedRegister={schemaVersion:1,scopeDescription:'Invented retained file only',capturedAt:'2026-01-02T03:04:05Z',provenance:{manifestSha256:'d'.repeat(64),memberInventorySha256:'e'.repeat(64)},roots:[{id:'root',sourceId:'invented',filename:'invented.csv',format:'csv',bytes:20,sha256:'a'.repeat(64),generation:'123',retentionVerification:{size:true,crc32c:true,md5:null},memberInventory:{status:'not-enumerated',scope:'Not an archive'},periods:[]}],members:[]};const projection=retainedSemanticDocuments(retainedRegister),vector=[1,...Array(767).fill(0)];
 const remote=createRemoteEvidence({platform,clients,allowedHosts,semanticDependencies:semantic?()=>({store,strategy,embed:async query=>{embeddings++;await embedHook?.();return {...SEMANTIC_MODEL,task:"RETRIEVAL_QUERY",inputSha256:sha256(query),vector,tokenCount:3,truncated:false};}}):undefined,onToolOutcome:event=>outcomes.push(event),onOAuthOutcome:oauthSink??(event=>oauthOutcomes.push(event)),authorizeEvidence:async(actor,organizationId)=>new DefiantStrategyService({store,identity:platform.identity,organizationId}).raw(actor),fetchImpl:async url=>{assert.equal(url,publicClient.clientId);return Response.json({client_id:publicClient.clientId,redirect_uris:[publicClient.redirectUri],token_endpoint_auth_methods_supported:['none']});},provider:async({organizationId})=>({...(semantic?{loadSemanticIndex:async()=>({schemaVersion:1,organizationId,registerSha256:projection.registerSha256,...SEMANTIC_MODEL,task:'RETRIEVAL_DOCUMENT',corpusPackSha256:'b'.repeat(64),entries:projection.documents.map(d=>({id:d.id,inputSha256:d.inputSha256,resultSha256:'c'.repeat(64),vector}))})}:{}),loadSnapshot:async()=>{loads++;const hook=loadHook;loadHook=null;await hook?.();if(revokeDuringLoad)await store.update('identity',s=>({...s,memberships:s.memberships.filter(m=>m.organizationId!==organization.id)}));return {schemaVersion:1,organizationId,coverage:'Invented authenticated evidence',retainedSourceRegister:retainedRegister,selections:[{id:'group_a',label:'Invented June group',sourceHash:'a'.repeat(64),amount:'0',currency:'USD',sourceRecords:[2]}],months:[{month:'2025-06',currency:'USD',amount:'0',metric:'source-total-earned',sourceHash:'a'.repeat(64),receiptIds:['row_2']}],receipts:[{id:'row_2',sourceHash:'a'.repeat(64),member:'invented.csv',record:2,cells:{Amount:'0'}}]};}})});
 t.after(()=>store.close());const origin='https://'+(allowedHosts?.[0]??'client.defiantxrecords.com'),resource=origin+'/mcp/defiant-evidence',issuer=origin+'/oauth/defiant-evidence';const request=(path,options={})=>remote.fetch(new Request(origin+path,options));
 const jsonPost=(operation,body,cookie)=>request('/api/studio/remote-evidence/'+operation,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer google-fixture',cookie},body:JSON.stringify(body)});
 const token=async(client=publicClient)=>{
  const verifier=randomBytes(32).toString('base64url'),params=new URLSearchParams({client_id:client.clientId,redirect_uri:client.redirectUri,resource,scope:'evidence:read',response_type:'code',state:'host-state',code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256'});const begun=await request('/oauth/defiant-evidence/authorize?'+params);assert.equal(begun.status,302);assert.equal(new URL(begun.headers.get('location')).origin,origin);const cookie=begun.headers.get('set-cookie').split(';')[0],transactionId=new URL(begun.headers.get('location')).searchParams.get('remoteEvidenceTransaction');
  const inspected=await (await jsonPost('inspect',{organizationId:organization.id,transactionId},cookie)).json();assert.equal(inspected.owner.userId,user.id);assert.equal(inspected.resource,resource);const approved=await jsonPost('approve',{organizationId:organization.id,transactionId,inspectionToken:inspected.inspectionToken},cookie);assert.equal(approved.status,200);assert.equal((await approved.json()).completionUrl,issuer+'/complete?transaction='+transactionId);
  const completed=await request('/oauth/defiant-evidence/complete?transaction='+transactionId,{headers:{cookie}});assert.equal(completed.status,302);const callback=new URL(completed.headers.get('location'));assert.equal(callback.origin+callback.pathname,client.redirectUri);assert.equal(callback.searchParams.get('iss'),issuer);
  const response=await request('/oauth/defiant-evidence/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'authorization_code',client_id:client.clientId,resource,code:callback.searchParams.get('code'),redirect_uri:client.redirectUri,code_verifier:verifier})});assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');return response.json();
 };
 return {store,platform,remote,request,jsonPost,token,organization,embeddings:()=>embeddings,onEmbed:hook=>embedHook=hook,outcomes,oauthOutcomes,loads:()=>loads,revokeDuringLoad:()=>revokeDuringLoad=true,onLoad:hook=>loadHook=hook};
}
test('empty client bootstrap discovery follows exact issuer path and scope without provider reads',async t=>{
 const f=await fixture(t,[]);const resource=await f.request('/.well-known/oauth-protected-resource/mcp/defiant-evidence');assert.equal(resource.status,200);const metadata=await resource.json();assert.equal(metadata.resource,EVIDENCE_RESOURCE);assert.deepEqual(metadata.scopes_supported,['evidence:read']);assert.deepEqual(metadata.authorization_servers,[EVIDENCE_ISSUER]);
 const issuer=new URL(metadata.authorization_servers[0]);const discovery=await f.request('/.well-known/oauth-authorization-server'+issuer.pathname);assert.equal(discovery.status,200);const auth=await discovery.json();assert.equal(auth.issuer,EVIDENCE_ISSUER);assert.equal(auth.authorization_response_iss_parameter_supported,true);assert.deepEqual(auth.code_challenge_methods_supported,['S256']);
 assert.equal((await f.request('/oauth/defiant-evidence/authorize?client_id='+encodeURIComponent(publicClient.clientId))).status,400);assert.equal(f.loads(),0);
});
test('configured Remote MCP host drives root and scoped discovery through the built HTTP adapter',async t=>{
 const {createHttpServer}=await import('./index.js');const f=await fixture(t,[]);
 const canonical='client.defiantxrecords.com',run='liquidity-studio-x4fdad2sga-uk.a.run.app',origin='https://'+canonical,issuer=origin+'/oauth/defiant-evidence';
 const previous=process.env.STUDIO_DEFIANT_REMOTE_MCP_HOSTS;
 process.env.STUDIO_DEFIANT_REMOTE_MCP_HOSTS=JSON.stringify([canonical,run]);
 let server;
 try{server=createHttpServer(null,{platform:f.platform,enableRemoteEvidence:true,remoteEvidenceClients:[],defiantEvidenceProvider:async()=>{assert.fail('Discovery must not load evidence');}});}
 finally{if(previous===undefined)delete process.env.STUDIO_DEFIANT_REMOTE_MCP_HOSTS;else process.env.STUDIO_DEFIANT_REMOTE_MCP_HOSTS=previous;}
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
 const request=(path,method='GET',headers={})=>wireFetch('http://127.0.0.1:'+server.address().port+path,{method,headers:{Host:run,Origin:'https://claude.ai',...headers}});
 const prm='/.well-known/oauth-protected-resource',asm='/.well-known/oauth-authorization-server';
 for(const [root,path] of [[prm,prm+'/mcp/defiant-evidence'],[asm,asm+'/oauth/defiant-evidence']]){
  const direct=await request(path),alias=await request(root);
  assert.equal(direct.status,200);assert.equal(alias.status,200);
  assert.deepEqual(await alias.json(),await direct.json());
  for(const route of [root,path]){const preflight=await request(route,'OPTIONS');assert.equal(preflight.status,204);assert.equal(preflight.headers.get('access-control-allow-origin'),'*');}
  assert.equal(alias.headers.get('access-control-allow-origin'),'*');
 }
 const resource=await(await request(prm)).json(),metadata=await(await request(asm)).json();
 assert.equal(resource.resource,origin+'/mcp/defiant-evidence');assert.deepEqual(resource.authorization_servers,[issuer]);
 for(const [field,suffix] of [['issuer',''],['authorization_endpoint','/authorize'],['token_endpoint','/token'],['revocation_endpoint','/revoke'],['registration_endpoint','/register']])assert.equal(metadata[field],issuer+suffix);
 const challenge=await request('/mcp/defiant-evidence','GET',{Origin:'https://claude.com'});assert.equal(challenge.status,401);assert.ok(challenge.headers.get('www-authenticate').includes(origin+prm+'/mcp/defiant-evidence'));
 assert.equal((await request(prm,'GET',{Origin:'https://'+run})).status,200);
 assert.equal((await request(prm,'GET',{Origin:'https://wrong.invalid'})).status,403);
});
test('Claude DCR uses an exact registered callback and completes OAuth and MCP on the canonical host',async t=>{
 const canonical='client.defiantxrecords.com',run='liquidity-studio-x4fdad2sga-uk.a.run.app',resource='https://'+canonical+'/mcp/defiant-evidence';
 const f=await fixture(t,[],undefined,false,[canonical,run]);
 const register=body=>f.request('/oauth/defiant-evidence/register',{method:'POST',headers:{'content-type':'application/json',origin:'https://claude.com'},body:typeof body==='string'?body:JSON.stringify(body)});
 const bad=await register({redirect_uris:['https://unapproved.example/api/mcp/auth_callback']});assert.equal(bad.status,400);assert.deepEqual(await bad.json(),{error:'invalid_redirect_uri'});
 assert.equal((await register('')).status,400);
 const redirect_uris=['https://claude.ai/api/mcp/auth_callback','https://claude.com/api/mcp/auth_callback'];
 const response=await register({redirect_uris,client_name:'Claude evidence',grant_types:['authorization_code','refresh_token'],token_endpoint_auth_method:'none',response_types:['code']});
 assert.equal(response.status,201);assert.equal(response.headers.get('cache-control'),'no-store');
 const registered=await response.json();assert.match(registered.client_id,/^dcr_[A-Za-z0-9_-]{43}$/);
 assert.deepEqual(registered,{client_id:registered.client_id,client_name:'Claude evidence',redirect_uris,grant_types:['authorization_code','refresh_token'],response_types:['code'],token_endpoint_auth_method:'none',client_id_issued_at:registered.client_id_issued_at});assert.ok(Number.isInteger(registered.client_id_issued_at));
 const token=await f.token({clientId:registered.client_id,redirectUri:redirect_uris[1]});
 assert.equal(typeof token.refresh_token,'string');
 const codeOnly=await(await register({redirect_uris})).json();
 assert.equal((await f.token({clientId:codeOnly.client_id,redirectUri:redirect_uris[0]})).refresh_token,undefined);
 const client=new Client({name:'claude-registration-contract',version:'1'},{versionNegotiation:{mode:'auto'}});t.after(()=>client.close());
 await client.connect(new StreamableHTTPClientTransport(new URL(resource),{fetch:(url,options)=>f.remote.fetch(new Request(url,{...options,headers:{...Object.fromEntries(new Headers(options?.headers)),Authorization:'Bearer '+token.access_token}}))}));
 const manifest=await client.callTool({name:'defiant_evidence_manifest',arguments:{}});assert.equal(manifest.structuredContent.scope.organizationId,f.organization.id);
 const revoke=await f.request('/oauth/defiant-evidence/revoke',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:registered.client_id,token:token.access_token})});assert.equal(revoke.status,200);
 assert.equal((await f.request('/mcp/defiant-evidence',{headers:{authorization:'Bearer '+token.access_token}})).status,401);
});
test('real engine HTTP consent and actual SDK discover23tools/read pinned evidence, wrongscope and revoked membership deny',async t=>{
 const f=await fixture(t),token=await f.token();const client=new Client({name:'remote-evidence-contract',version:'1'},{versionNegotiation:{mode:'auto'}});t.after(()=>client.close());
 await client.connect(new StreamableHTTPClientTransport(new URL(EVIDENCE_RESOURCE),{fetch:(url,options)=>f.remote.fetch(new Request(url,{...options,headers:{...Object.fromEntries(new Headers(options?.headers)),Authorization:'Bearer '+token.access_token}}))}));
 const tools=(await client.listTools()).tools;assert.equal(tools.length,23);const result=await client.callTool({name:'defiant_evidence_manifest',arguments:{}});assert.equal(result.isError,undefined);assert.equal(result.structuredContent.scope.organizationId,f.organization.id);assert.equal(f.loads(),1);
 const june=await client.callTool({name:'defiant_june_factual_review',arguments:{revision:result.structuredContent.revision,selectionId:'group_a',limit:1}});assert.equal(june.isError,undefined);assert.equal(june.structuredContent.scope.organizationId,f.organization.id);assert.equal(june.structuredContent.purpose,'factual-period-brief');assert.equal(june.structuredContent.facts.selection.amount,'0');assert.equal(june.structuredContent.commercialReadiness.readiness,'not-ready');assert.equal(f.loads(),2);assert.deepEqual(f.outcomes.map(event=>[event.tool,event.status,event.stage]),[['defiant_evidence_manifest',200,'response_serialize'],['defiant_june_factual_review',200,'response_serialize']]);assert.equal(JSON.stringify(f.outcomes).includes(f.organization.id),false);
 const wrong=await client.callTool({name:'defiant_evidence_manifest',arguments:{organizationId:'other'}});assert.equal(wrong.isError,true);assert.equal(wrong.structuredContent,undefined);assert.equal(f.loads(),2);
 f.revokeDuringLoad();const denied=await client.callTool({name:'defiant_evidence_manifest',arguments:{organizationId:f.organization.id}});assert.equal(denied.isError,true);assert.equal(denied.structuredContent,undefined);assert.equal(JSON.stringify(denied).includes('Invented authenticated evidence'),false);
});
test('normal Node HTTP adapter enforces host, origin, body ceiling and OAuth challenge before data',async t=>{
 const f=await fixture(t);const server=createServer((req,res)=>{void f.remote.handle(req,res);});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));const base='http://127.0.0.1:'+server.address().port;
 const denied=await wireFetch(base+'/mcp/defiant-evidence',{headers:{Host:'client.defiantxrecords.com'}});assert.equal(denied.status,401);assert.match(denied.headers.get('www-authenticate'),/oauth-protected-resource/);assert.equal(f.loads(),0);
 assert.equal((await wireFetch(base+'/.well-known/oauth-authorization-server/oauth/defiant-evidence',{headers:{Host:'wrong.invalid'}})).status,403);
 assert.equal((await wireFetch(base+'/oauth/defiant-evidence/token',{method:'POST',headers:{Host:'client.defiantxrecords.com','content-type':'application/x-www-form-urlencoded'},body:'a'.repeat(65537)})).status,413);
 assert.equal((await f.request('/api/studio/remote-evidence/constructor',{method:'POST',headers:{'content-type':'application/json'},body:'{}'})).status,404);
});

test('slow response body deadline cancels its reader and never returns partial evidence',async()=>{
 const {readRemoteBody}=await import('./defiant-evidence-remote.js');const controller=new AbortController();let cancelled=0;const response=new Response(new ReadableStream({start(c){c.enqueue(new Uint8Array([123]));},cancel(){cancelled++;}}));
 const pending=assert.rejects(readRemoteBody(response,65536,controller.signal),{status:408});controller.abort();await pending;assert.equal(cancelled,1);
});

test('built lazy remote module is defaultOFF and metadata bootstrap needs no fake registered client',async t=>{
 const {createHttpServer}=await import('./index.js');const store=new DurableStore(':memory:');const platform=createPlatform({store,authMode:'password'});await platform.ready;let reads=0;
 const server=createHttpServer(null,{platform,enableRemoteEvidence:false,defiantEvidenceProvider:async()=>{reads++;throw Error('Provider must not run');}});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(async()=>{await new Promise(r=>server.close(r));store.close();});const base='http://127.0.0.1:'+server.address().port;
 assert.equal((await(await wireFetch(base+'/api/auth/config')).json()).remoteEvidenceEnabled,false);assert.equal((await wireFetch(base+'/.well-known/oauth-protected-resource/mcp/defiant-evidence')).status,404);assert.equal((await wireFetch(base+'/mcp/defiant-evidence')).status,404);assert.equal(reads,0);
 assert.throws(()=>createHttpServer(null,{platform,enableRemoteEvidence:true,defiantEvidenceProvider:async()=>{reads++;}}),/managed Google/);
});

test('OAuth engine dependencies and UI consent never make general Studio bearer access anonymous',async t=>{
 const f=await fixture(t);assert.equal((await f.request('/api/studio/remote-evidence/list',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({organizationId:f.organization.id})})).status,403);assert.equal(f.loads(),0);
 const duplicate=new URLSearchParams([['grant_type','authorization_code'],['grant_type','refresh_token']]);assert.equal((await f.request('/oauth/defiant-evidence/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:duplicate})).status,400);
 for(const suffix of ['/authorize/extra','/token/extra','/complete/extra'])assert.equal((await f.request('/oauth/defiant-evidence'+suffix)).status,404);
});

test('enabled index imports built remote closure and discovers empty-client OAuth without evidence reads',async t=>{
 const {createHttpServer}=await import('./index.js');const f=await fixture(t,[]);const configuredHost='connectors.example.test',origin='https://'+configuredHost;let reads=0;const enabled=createHttpServer(null,{platform:f.platform,enableRemoteEvidence:true,remoteEvidenceClients:[],remoteEvidenceHosts:oauthHostConfiguration(JSON.stringify([configuredHost,'evidence-oauth-candidate---liquidity-studio-x4fdad2sga-uk.a.run.app'])),defiantEvidenceProvider:async()=>{reads++;throw Error('No evidence read for metadata');}});await new Promise(r=>enabled.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>enabled.close(r)));const base='http://127.0.0.1:'+enabled.address().port;const get=path=>wireFetch(base+path,{headers:{Host:configuredHost}});
 assert.equal((await(await get('/api/auth/config')).json()).remoteEvidenceEnabled,true);const metadata=await(await get('/.well-known/oauth-protected-resource/mcp/defiant-evidence')).json();assert.deepEqual(metadata.scopes_supported,['evidence:read']);assert.deepEqual(metadata.authorization_servers,[origin+'/oauth/defiant-evidence']);const discovery=await get('/.well-known/oauth-authorization-server/oauth/defiant-evidence');assert.equal(discovery.status,200);assert.equal((await discovery.json()).issuer,origin+'/oauth/defiant-evidence');const candidate=await wireFetch(base+'/.well-known/oauth-protected-resource/mcp/defiant-evidence',{headers:{Host:'evidence-oauth-candidate---liquidity-studio-x4fdad2sga-uk.a.run.app'}});assert.equal(candidate.status,200);assert.equal((await candidate.json()).resource,origin+'/mcp/defiant-evidence');assert.equal((await wireFetch(base+'/mcp/defiant-evidence',{headers:{Host:'evidence-oauth-candidate---liquidity-studio-x4fdad2sga-uk.a.run.app'}})).status,401);assert.equal((await wireFetch(base+'/.well-known/oauth-authorization-server/oauth/defiant-evidence',{headers:{Host:'unconfigured---liquidity-studio-x4fdad2sga-uk.a.run.app','X-Forwarded-Host':configuredHost}})).status,403);assert.equal((await get('/oauth/defiant-evidence/authorize?client_id='+encodeURIComponent(publicClient.clientId))).status,400);assert.equal(reads,0);assert.equal(f.loads(),0);
});

test('observed ChatGPT ui_locales hint permits exact authorization query without changing authority',async t=>{
 const f=await fixture(t),params=new URLSearchParams({client_id:publicClient.clientId,redirect_uri:publicClient.redirectUri,resource:EVIDENCE_RESOURCE,scope:'evidence:read',response_type:'code',state:'host-state',code_challenge:createHash('sha256').update('v'.repeat(43)).digest('base64url'),code_challenge_method:'S256',ui_locales:'en-US'});
 const accepted=await f.request('/oauth/defiant-evidence/authorize?'+params);assert.equal(accepted.status,302);assert.equal(new URL(accepted.headers.get('location')).origin,'https://client.defiantxrecords.com');assert.equal(f.loads(),0);
 for(const locale of ['', ' en-US','en-US ', 'en_US', 'en-US\n', 'en-US\r', 'en-US\r\n', 'en-US\u2028', 'en-US\u2029', 'en-US\\n', 'x'.repeat(129),'en US fr de es']){const invalid=new URLSearchParams(params);invalid.set('ui_locales',locale);assert.equal((await f.request('/oauth/defiant-evidence/authorize?'+invalid)).status,400);}
 for(const [key,value] of [['ui_locales','fr'],['unexpected','en-US']]){const invalid=new URLSearchParams(params);invalid.append(key,value);assert.equal((await f.request('/oauth/defiant-evidence/authorize?'+invalid)).status,400);}
 for(const [key,value] of [['resource','https://other.example/mcp'],['scope','evidence:write'],['code_challenge_method','plain']]){const invalid=new URLSearchParams(params);invalid.set(key,value);assert.equal((await f.request('/oauth/defiant-evidence/authorize?'+invalid)).status,400);}
 assert.equal(f.loads(),0);assert.equal((await f.jsonPost('list',{organizationId:f.organization.id})).status,200);const listed=await (await f.jsonPost('list',{organizationId:f.organization.id})).json();assert.equal(listed.grants.length,0);
 });


test('actual SDK parallel old/new access survives legitimate refresh, then owner revocation denies both',async t=>{
 const f=await fixture(t),first=await f.token();const connect=async token=>{const client=new Client({name:'retained-access-contract',version:'1'},{versionNegotiation:{mode:'auto'}});t.after(()=>client.close());await client.connect(new StreamableHTTPClientTransport(new URL(EVIDENCE_RESOURCE),{fetch:(url,options)=>f.remote.fetch(new Request(url,{...options,headers:{...Object.fromEntries(new Headers(options?.headers)),Authorization:'Bearer '+token}}))}));return client;};const older=await connect(first.access_token);
 let enter,release;const entered=new Promise(r=>enter=r),resume=new Promise(r=>release=r);f.onLoad(async()=>{enter();await resume;});const pending=older.callTool({name:'defiant_evidence_manifest',arguments:{}});try{await entered;
 const response=await f.request('/oauth/defiant-evidence/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'refresh_token',client_id:publicClient.clientId,resource:EVIDENCE_RESOURCE,refresh_token:first.refresh_token})});assert.equal(response.status,200);const next=await response.json();assert.notEqual(next.access_token,first.access_token);assert.notEqual(next.refresh_token,first.refresh_token);assert.ok(next.expires_in>0&&next.expires_in<=300);const newer=await connect(next.access_token);const current=await newer.callTool({name:'defiant_evidence_manifest',arguments:{}});release();const retained=await pending;assert.equal(current.isError,undefined);assert.equal(retained.isError,undefined);assert.equal(current.structuredContent.revision,retained.structuredContent.revision);assert.equal(current.structuredContent.scope.organizationId,f.organization.id);
 const listed=await(await f.jsonPost('list',{organizationId:f.organization.id})).json();assert.equal(listed.grants.length,1);assert.equal((await f.jsonPost('revoke',{organizationId:f.organization.id,grantId:listed.grants[0].grantId})).status,200);await assert.rejects(older.callTool({name:'defiant_evidence_manifest',arguments:{}}));await assert.rejects(newer.callTool({name:'defiant_evidence_manifest',arguments:{}}));}finally{release();await pending.catch(()=>{});}
});


test('actual OAuth HTTP token outcomes expose only existing finite response classes',async t=>{
 const f=await fixture(t);const token=await f.token();assert.equal(typeof token.access_token,'string');
 const sentinel='private_sentinel_never_log';
 const post=body=>f.request('/oauth/defiant-evidence/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams(body)});
 const validShape={grant_type:'authorization_code',client_id:publicClient.clientId,resource:EVIDENCE_RESOURCE,code:randomBytes(32).toString('base64url'),redirect_uri:publicClient.redirectUri,code_verifier:randomBytes(32).toString('base64url')};
 for(const [body,expected] of [[{...validShape,extra:sentinel},'invalid_request'],[{...validShape,client_id:'https://invalid.example/'+sentinel},'invalid_client'],[validShape,'invalid_grant']]){const response=await post(body);assert.equal(response.status,400);assert.deepEqual(await response.json(),{error:expected});assert.deepEqual(f.oauthOutcomes.at(-1),{event:'defiant_evidence_oauth_outcome',operation:'token',status:400,errorCode:expected});}
 assert.equal(f.oauthOutcomes.length,4);assert.deepEqual(f.oauthOutcomes[0],{event:'defiant_evidence_oauth_outcome',operation:'token',status:200,errorCode:null});
 for(const event of f.oauthOutcomes){assert.equal(Object.isFrozen(event),true);assert.deepEqual(Object.keys(event).sort(),['errorCode','event','operation','status']);}
 const logged=JSON.stringify(f.oauthOutcomes);for(const secret of [sentinel,validShape.code,validShape.code_verifier,token.access_token,token.refresh_token,f.organization.id,publicClient.clientId])assert.equal(logged.includes(secret),false);assert.equal(f.loads(),0);
});
test('OAuth token outcome sinks cannot alter success or failure responses',async t=>{
 for(const sink of [()=>{throw Error('private_sink_error');},()=>Promise.reject(Error('private_sink_error'))]){const f=await fixture(t,[publicClient],sink);assert.equal(typeof(await f.token()).access_token,'string');const response=await f.request('/oauth/defiant-evidence/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:'invalid=private_sink_error'});assert.equal(response.status,400);assert.deepEqual(await response.json(),{error:'invalid_request'});assert.equal(f.loads(),0);}
});

test('minted remote grant follows exact registered source references and denies another organization before provider reads',async t=>{
 const f=await fixture(t),token=await f.token(),client=new Client({name:'source-reference-contract',version:'1'},{versionNegotiation:{mode:'auto'}});t.after(()=>client.close());
 await client.connect(new StreamableHTTPClientTransport(new URL(EVIDENCE_RESOURCE),{fetch:(url,options)=>f.remote.fetch(new Request(url,{...options,headers:{...Object.fromEntries(new Headers(options?.headers)),Authorization:'Bearer '+token.access_token}}))}));
 const manifest=(await client.callTool({name:'defiant_evidence_manifest',arguments:{}})).structuredContent;const before=f.loads();
 const denied=await client.callTool({name:'defiant_source_evidence',arguments:{organizationId:'other',revision:manifest.revision,sourceHash:'a'.repeat(64)}});assert.equal(denied.isError,true);assert.equal(f.loads(),before);
 const refs=(await client.callTool({name:'defiant_source_evidence',arguments:{revision:manifest.revision,sourceHash:'a'.repeat(64)}})).structuredContent;assert.equal(refs.availability,true);assert.equal(refs.total,3);assert.equal(refs.scope.organizationId,f.organization.id);
 const navigation=refs.kindNavigation.find(r=>r.kind==='receipt-example');assert.equal(navigation.count,1);const {resource,...navigationArgs}=navigation.followUp;assert.equal(resource,'source-evidence');const page=(await client.callTool({name:'defiant_source_evidence',arguments:navigationArgs})).structuredContent;assert.equal(page.items.length,1);assert.equal(page.items[0].kind,'receipt-example');assert.equal(page.scope.organizationId,f.organization.id);const receipt=page.items[0].followUp;const read=await client.callTool({name:'defiant_show_receipt',arguments:{revision:receipt.revision,receiptId:receipt.receiptId}});assert.equal(read.structuredContent.receipt.sourceHash,'a'.repeat(64));assert.equal(read.structuredContent.receipt.cells.Amount,'0');
});


test('real managed Google OAuth read grant carries verified UID into explicit semantic session and retains revocation fences',async t=>{
 const f=await fixture(t,[publicClient],undefined,true),token=await f.token();
 const client=new Client({name:'remote-semantic-identity',version:'1'},{versionNegotiation:{mode:'auto'}});t.after(()=>client.close());
 await client.connect(new StreamableHTTPClientTransport(new URL(EVIDENCE_RESOURCE),{fetch:(url,options)=>f.remote.fetch(new Request(url,{...options,headers:{...Object.fromEntries(new Headers(options?.headers)),Authorization:'Bearer '+token.access_token}}))}));
 const manifest=await client.callTool({name:'defiant_evidence_manifest',arguments:{}});assert.notEqual(manifest.isError,true);
 const args={revision:manifest.structuredContent.revision,query:'Invented retained source',idempotencyKey:'one'};
 const wrong=await client.callTool({name:'defiant_start_semantic_source_search',arguments:{...args,organizationId:'other'}});assert.equal(wrong.isError,true);assert.equal(f.embeddings(),0);
 const injected=await client.callTool({name:'defiant_start_semantic_source_search',arguments:{...args,uid:'caller-controlled'}});assert.equal(injected.isError,true);assert.equal(f.embeddings(),0);
 const started=await client.callTool({name:'defiant_start_semantic_source_search',arguments:args});assert.notEqual(started.isError,true);assert.equal(started.structuredContent.total,1);assert.equal(f.embeddings(),1);
 const replay=await client.callTool({name:'defiant_start_semantic_source_search',arguments:args});assert.deepEqual(replay.structuredContent,started.structuredContent);assert.equal(f.embeddings(),1);
 const page=await client.callTool({name:'defiant_page_semantic_source_search',arguments:{revision:args.revision,sessionId:started.structuredContent.sessionId,offset:0,limit:25}});assert.deepEqual(page.structuredContent,started.structuredContent);assert.equal(f.embeddings(),1);
 f.onEmbed(()=>f.store.update('identity',s=>({...s,memberships:s.memberships.filter(m=>m.organizationId!==f.organization.id)})));
 const denied=await client.callTool({name:'defiant_start_semantic_source_search',arguments:{...args,idempotencyKey:'revoke-during-embed'}});assert.equal(denied.isError,true);assert.equal(denied.structuredContent,undefined);assert.equal(f.embeddings(),2);
});

test('royalty review uses current Google scoped grant, denies other scope and revoked membership, and does not embed',async t=>{
 const f=await fixture(t),token=await f.token();const client=new Client({name:'royalty-remote-contract',version:'1'},{versionNegotiation:{mode:'auto'}});t.after(()=>client.close());
 await client.connect(new StreamableHTTPClientTransport(new URL(EVIDENCE_RESOURCE),{fetch:(url,options)=>f.remote.fetch(new Request(url,{...options,headers:{...Object.fromEntries(new Headers(options?.headers)),Authorization:'Bearer '+token.access_token}}))}));
 const manifest=(await client.callTool({name:'defiant_evidence_manifest',arguments:{}})).structuredContent;
 const args={selectionId:'group_a',revision:manifest.revision,limit:1};const review=await client.callTool({name:'defiant_royalty_evidence_review',arguments:args});
 assert.equal(review.isError,undefined);assert.equal(review.structuredContent.scope.organizationId,f.organization.id);assert.equal(review.structuredContent.facts.selection.amount,'0');assert.equal(review.structuredContent.facts.period.month,'2025-06');assert.equal(review.structuredContent.followUp.available,false);
 const loads=f.loads();assert.equal((await client.callTool({name:'defiant_royalty_evidence_review',arguments:{...args,organizationId:'other'}})).isError,true);assert.equal(f.loads(),loads);
 f.revokeDuringLoad();assert.equal((await client.callTool({name:'defiant_royalty_evidence_review',arguments:args})).isError,true);const after=f.loads();await assert.rejects(client.callTool({name:'defiant_royalty_evidence_review',arguments:args}),/access_denied/);assert.equal(f.loads(),after);assert.equal(f.embeddings(),0);
});
