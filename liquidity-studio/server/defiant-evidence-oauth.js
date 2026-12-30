import {createHash,randomBytes,timingSafeEqual} from 'node:crypto';
const DEFAULT_HOST='client.defiantxrecords.com';
const hostname=/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*(?=[a-z0-9-]*[a-z])[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?![\s\S])/;
export function evidenceEndpoints(canonicalHost=DEFAULT_HOST){
 const origin='https://'+canonicalHost;
 return {origin,resource:origin+'/mcp/defiant-evidence',issuer:origin+'/oauth/defiant-evidence',resourceMetadataUrl:origin+'/.well-known/oauth-protected-resource/mcp/defiant-evidence'};
}
export const {resource:EVIDENCE_RESOURCE,issuer:EVIDENCE_ISSUER}=evidenceEndpoints();
export const EVIDENCE_SCOPE='evidence:read';
const KEY='defiant-evidence-oauth:v1',COOKIE='__Host-defiant_oauth',FIVE=300000,EIGHT=28800000;
const hash=s=>createHash('sha256').update(s).digest('hex');
const random=()=>randomBytes(32).toString('base64url');
const secret=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{43}$/.test(v);
const identifier=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v)&&v!=='defiant_evidence_poc';
const error=(status,code)=>Object.assign(new Error(code),{status,oauthCode:code});
const equal=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.length===64&&b.length===64&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).sort().join(',')===[...keys].sort().join(',');
const reject=()=>{throw error(400,'invalid_request');};
export const MAX_OAUTH_CLIENTS=8;
const GRANTS=['authorization_code','refresh_token'];
const CLAUDE_REDIRECTS=['https://claude.ai/api/mcp/auth_callback','https://claude.com/api/mcp/auth_callback'];
const chatgptClient=id=>/^https:\/\/chatgpt\.com\/oauth\/(?:client\.json|[A-Za-z0-9_-]{1,128}\/client\.json)(?![\s\S])/.test(id);
const claudeClient=id=>{
 if(!/^https:\/\/claude\.(?:ai|com)\/[A-Za-z0-9._~/-]+(?![\s\S])/.test(id)||id.length>2048)return false;
 return new URL(id).href===id;
};
const validName=v=>typeof v==='string'&&v.length>=1&&v.length<=200&&!/\p{Cc}/u.test(v);
export function oauthHostConfiguration(input=[DEFAULT_HOST,'liquidity-studio-x4fdad2sga-uk.a.run.app']){
 if(typeof input==='string'){if(input.length>1024)throw TypeError('Invalid remote evidence hosts');try{input=JSON.parse(input);}catch{throw TypeError('Invalid remote evidence hosts');}}
 if(!Array.isArray(input)||input.length<1||input.length>4||new Set(input).size!==input.length||[...input].some(h=>typeof h!=='string'||h.length>253||!hostname.test(h)||new URL('https://'+h).hostname!==h))throw TypeError('Invalid remote evidence hosts');
 return Object.freeze([...input]);
}
export function oauthClientConfiguration(input=[]){
 if(!Array.isArray(input)||input.length>MAX_OAUTH_CLIENTS)throw TypeError('Invalid configured OAuth clients');
 const seen=new Set();return [...input].map(c=>{
  if(!exact(c,['clientId','redirectUri','clientName'])||typeof c.clientId!=='string'||seen.has(c.clientId)||typeof c.redirectUri!=='string'||!validName(c.clientName))throw TypeError('Invalid configured OAuth client');
  const chatgpt=chatgptClient(c.clientId)&&/^https:\/\/chatgpt\.com\/(?:connector_platform_oauth_redirect|connector\/oauth\/[A-Za-z0-9_-]{1,128})(?![\s\S])/.test(c.redirectUri);
  const claude=CLAUDE_REDIRECTS.includes(c.redirectUri)&&(chatgptClient(c.clientId)||claudeClient(c.clientId)||/^[A-Za-z0-9._-]{1,128}(?![\s\S])/.test(c.clientId));
  if(!chatgpt&&!claude)throw TypeError('Invalid configured OAuth client');
  seen.add(c.clientId);return Object.freeze({...c});
 });
}
export function selectCimdAuthentication(metadata,configured){
 if(!metadata||metadata.client_id!==configured.clientId||!Array.isArray(metadata.redirect_uris)||!metadata.redirect_uris.includes(configured.redirectUri))throw error(400,'invalid_client');
 const offered=metadata.token_endpoint_auth_methods_supported===undefined?[metadata.token_endpoint_auth_method||'none']:metadata.token_endpoint_auth_methods_supported;
 if(!Array.isArray(offered)||!offered.length||offered.length>8||!offered.every(v=>typeof v==='string')||!offered.includes('none'))throw error(400,'invalid_client');return 'none';
}
export function authorizationCookie(transactionId,value,maxAge=300){
 if(!secret(transactionId)||!secret(value)||![0,300].includes(maxAge))throw error(400,'invalid_request');
 return `${COOKIE}=${maxAge?transactionId+'.'+value:''}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;
}
function cookieProof(header,transactionId){
 const matches=(typeof header==='string'?header:'').split(';').map(s=>s.trim()).filter(s=>s.startsWith(COOKIE+'='));
 if(matches.length!==1)throw error(403,'access_denied');const parts=matches[0].slice(COOKIE.length+1).split('.');
 if(parts.length!==2||parts[0]!==transactionId||!secret(parts[0])||!secret(parts[1]))throw error(403,'access_denied');return hash(parts[1]);
}
/** Existing maintained store/managed authority are mandatory; no Google or local-grant token fallback. */
export function createEvidenceOAuth({store,clients=[],inspectClient,approveActor,authorizeDelegate,engineFactory,now=()=>Date.now(),canonicalHost=DEFAULT_HOST}={}){
 const {origin,resource,issuer}=evidenceEndpoints(oauthHostConfiguration([canonicalHost])[0]);
 const configured=oauthClientConfiguration(clients);
 if(typeof store?.get!=='function'||typeof store?.update!=='function'||[inspectClient,approveActor,authorizeDelegate,engineFactory].some(v=>typeof v!=='function'))throw TypeError('OAuth authority, client verifier and engine required');
 const plainFamily=g=>g&&typeof g==='object'&&!Array.isArray(g);
 // One current token plus at most63 retained hashes; legacy sole-hash families remain valid.
 const accessEntries=g=>{
  if(!plainFamily(g)||g.accessHash!==null&&(typeof g.accessHash!=='string'||!/^[a-f0-9]{64}$/.test(g.accessHash)))throw error(503,'temporarily_unavailable');
  const prior=g.accessTokens===undefined?[]:g.accessTokens;
  if(!Array.isArray(prior)||prior.length>63||!Number.isSafeInteger(g.expiresAt)||!Number.isSafeInteger(g.accessExpiresAt)||g.accessExpiresAt<1||g.accessExpiresAt>Math.min(g.expiresAt,now()+FIVE))throw error(503,'temporarily_unavailable');
  const entries=[...(g.accessHash?[{hash:g.accessHash,expiresAt:g.accessExpiresAt}]:[]),...prior];
  if(entries.some(a=>!exact(a,['hash','expiresAt'])||typeof a.hash!=='string'||!/^[a-f0-9]{64}$/.test(a.hash)||!Number.isSafeInteger(a.expiresAt)||a.expiresAt<1||a.expiresAt>g.expiresAt||a.expiresAt>g.accessExpiresAt)||new Set(entries.map(a=>a.hash)).size!==entries.length)throw error(503,'temporarily_unavailable');
  return entries.filter(a=>a.expiresAt>now());
 };
 const matchesAccess=(g,digest)=>accessEntries(g).some(a=>equal(a.hash,digest));
 const state=old=>{
  const s=old||{version:1,transactions:[],families:[],tombstones:[],rates:{window:0,authorize:0,token:0,revoke:0}};
  const clients=s.clients===undefined?[]:s.clients;
  if(s.version!==1||!Array.isArray(clients)||clients.length>64||!Array.isArray(s.transactions)||s.transactions.length>128||!Array.isArray(s.families)||s.families.length>64||!Array.isArray(s.tombstones)||s.tombstones.length>4096)throw error(503,'temporarily_unavailable');
  return {...s,clients,transactions:s.transactions.filter(t=>t.expiresAt>now()),families:s.families.map(g=>{accessEntries(g);return {...g,accessTokens:(g.accessTokens||[]).filter(a=>a.expiresAt>now())};}).filter(g=>g.expiresAt>now()),tombstones:s.tombstones.filter(t=>t.expiresAt>now())};
 };
 const write=fn=>store.update(KEY,old=>fn(state(old)));
 const rate=(s,kind)=>{const window=Math.floor(now()/60000);const rates=s.rates.window===window?{...s.rates}:{window,authorize:0,token:0,revoke:0};rates[kind]=(rates[kind]||0)+1;if(rates[kind]>(kind==='register'?10:kind==='authorize'?30:120))throw error(429,'temporarily_unavailable');return {...s,rates};};
 const hasClient=(s,id)=>configured.some(c=>c.clientId===id)||s.clients.some(c=>c.client_id===id);
 const client=async id=>{
  const c=configured.find(c=>c.clientId===id);
  if(c){if(c.clientId.startsWith('https://'))selectCimdAuthentication(await inspectClient(c),c);return {id:c.clientId,redirectUris:[c.redirectUri],grants:GRANTS,name:c.clientName};}
  const registered=state(await store.get(KEY)).clients.find(c=>c.client_id===id);
  if(!registered)throw error(400,'invalid_client');
  return {id:registered.client_id,redirectUris:registered.redirect_uris,grants:registered.grant_types,name:registered.client_name};
 };
 const authority=async g=>{try{if(!await authorizeDelegate({userId:g.userId,uid:g.uid,organizationId:g.organizationId,approvedAt:g.approvedAt}))throw Error();}catch{throw error(403,'access_denied');}};
 const owner=async(bearer,org)=>{if(!identifier(org))reject();let subject;try{subject=await approveActor({token:bearer},org);}catch{throw error(403,'access_denied');}if(!identifier(subject?.userId)||typeof subject.uid!=='string'||!subject.uid||subject.uid.length>128||typeof subject.email!=='string'||subject.email.length>320)throw error(403,'access_denied');return subject;};
 const transaction=(s,id,header)=>{if(!secret(id))reject();const t=s.transactions.find(t=>t.id===id);if(!t||t.resource!==resource||!equal(t.cookieHash,cookieProof(header,id)))throw error(403,'access_denied');return t;};
 function tokenModel(context){
  return {
   getClient:async(id,clientSecret)=>{if(clientSecret!==undefined&&clientSecret!==null&&clientSecret!=='')throw error(400,'invalid_client');return client(id);},
   validateScope:async(user,_client,scope)=>{if(!Array.isArray(scope)||scope.length!==1||scope[0]!==EVIDENCE_SCOPE)throw error(400,'invalid_scope');await authority(user);return [EVIDENCE_SCOPE];},
   generateAuthorizationCode:async()=>random(),generateAccessToken:async()=>random(),generateRefreshToken:async()=>random(),
   saveAuthorizationCode:async(code,c,user)=>{
    await authority(user);await write(s=>{const t=transaction(s,context.transactionId,context.cookie);if(t.status!=='approved'||t.subject.userId!==user.userId||t.subject.uid!==user.uid||t.organizationId!==user.organizationId||t.clientId!==c.id||t.codeHash)throw error(400,'invalid_grant');return {...s,transactions:s.transactions.map(x=>x.id===t.id?{...x,status:'code-issued',codeHash:hash(code.authorizationCode),codeConsumed:false}:x)};});return {...code,client:c,user};
   },
   getAuthorizationCode:async supplied=>{
    if(!secret(supplied))return false;const t=state(await store.get(KEY)).transactions.find(t=>equal(t.codeHash,hash(supplied))&&!t.codeConsumed&&t.status==='code-issued');if(!t||t.resource!==resource||!secret(t.challenge))return false;
    const user={...t.subject,organizationId:t.organizationId,approvedAt:t.approvedAt,expiresAt:t.grantExpiresAt};await authority(user);context.codeId=t.id;context.codeHash=t.codeHash;return {authorizationCode:supplied,expiresAt:new Date(t.expiresAt),redirectUri:t.redirectUri,scope:[EVIDENCE_SCOPE],client:{id:t.clientId},user,codeChallenge:t.challenge,codeChallengeMethod:'S256'};
   },
   revokeAuthorizationCode:async()=>{let accepted=false;await write(s=>{accepted=false;const t=s.transactions.find(t=>t.id===context.codeId);if(!t||t.codeConsumed||!equal(t.codeHash,context.codeHash))return s;accepted=true;return {...s,transactions:s.transactions.map(x=>x.id===t.id?{...x,codeConsumed:true}:x)};});return accepted;},
   getRefreshToken:async supplied=>{
    if(!secret(supplied))return false;const digest=hash(supplied);const s=state(await store.get(KEY));const old=s.tombstones.find(t=>equal(t.hash,digest));if(old){await write(current=>({...current,families:current.families.map(g=>g.id===old.familyId&&g.clientId===context.clientId?{...g,revoked:true}:g)}));return false;}
    const g=s.families.find(g=>!g.revoked&&equal(g.refreshHash,digest)&&g.clientId===context.clientId&&g.resource===resource);if(!g)return false;await authority(g);context.familyId=g.id;context.refreshHash=digest;context.expiresAt=g.expiresAt;return {refreshToken:supplied,refreshTokenExpiresAt:new Date(g.expiresAt),scope:[EVIDENCE_SCOPE],client:{id:g.clientId},user:{userId:g.userId,uid:g.uid,organizationId:g.organizationId,approvedAt:g.approvedAt,expiresAt:g.expiresAt}};
   },
   revokeToken:async()=>{let accepted=false;await write(s=>{accepted=false;const g=s.families.find(g=>g.id===context.familyId);if(!g||g.revoked||g.clientId!==context.clientId||!equal(g.refreshHash,context.refreshHash))return s;if(accessEntries(g).length>=64)throw error(429,'temporarily_unavailable');if(s.tombstones.length>=4096)throw error(503,'temporarily_unavailable');const window=Math.floor(now()/60000);const count=g.refreshWindow===window?(g.refreshCount||0):0;if(count>=10)throw error(429,'temporarily_unavailable');accepted=true;context.claim=random();return {...s,tombstones:[...s.tombstones,{hash:g.refreshHash,familyId:g.id,expiresAt:g.expiresAt}],families:s.families.map(x=>x.id===g.id?{...x,refreshHash:null,claim:context.claim,refreshWindow:window,refreshCount:count+1}:x)};});return accepted;},
   saveToken:async(token,c,user)=>{
    await authority(user);const absolute=user.expiresAt;if(!Number.isSafeInteger(absolute)||absolute<=now())throw error(400,'invalid_grant');const accessExpiry=Math.min(now()+FIVE,absolute),familyId=context.familyId||randomBytes(16).toString('hex');
    const refreshToken=c.grants.includes('refresh_token')?token.refreshToken:undefined;
    await write(s=>{let retained=[];if(context.familyId){const g=s.families.find(g=>g.id===familyId);if(!g||g.revoked||g.claim!==context.claim||g.expiresAt!==absolute||g.clientId!==c.id)throw error(400,'invalid_grant');retained=accessEntries(g);if(retained.length>=64)throw error(429,'temporarily_unavailable');if(retained.some(a=>a.expiresAt>accessExpiry))throw error(503,'temporarily_unavailable');}else{const t=s.transactions.find(t=>t.id===context.codeId);if(!t?.codeConsumed||t.status!=='code-issued'||t.grantId||!equal(t.codeHash,context.codeHash))throw error(400,'invalid_grant');if(s.families.length>=64)throw error(503,'temporarily_unavailable');}
     const grant={id:familyId,userId:user.userId,uid:user.uid,organizationId:user.organizationId,approvedAt:user.approvedAt,expiresAt:refreshToken?absolute:accessExpiry,accessExpiresAt:accessExpiry,clientId:c.id,clientName:c.name,resource,scope:EVIDENCE_SCOPE,accessHash:hash(token.accessToken),accessTokens:retained,refreshHash:refreshToken?hash(refreshToken):null,revoked:false};return {...s,transactions:s.transactions.map(t=>t.id===context.codeId?{...t,grantId:familyId}:t),families:context.familyId?s.families.map(g=>g.id===familyId?{...g,...grant,claim:null}:g):[...s.families,grant]};});
    return {...token,accessTokenExpiresAt:new Date(accessExpiry),refreshToken,refreshTokenExpiresAt:refreshToken?new Date(absolute):undefined,scope:[EVIDENCE_SCOPE],client:c,user};
   }
  };
 }
 return {
  configuredClients:configured,
  async register(input){
   const invalid=()=>{throw error(400,'invalid_client_metadata');};
   if(!input||typeof input!=='object'||Array.isArray(input))invalid();
   const {redirect_uris,client_name='Claude connector',token_endpoint_auth_method='none',grant_types=['authorization_code'],response_types=['code']}=input;
   if(!Array.isArray(redirect_uris)||redirect_uris.length<1||redirect_uris.length>4||new Set(redirect_uris).size!==redirect_uris.length||[...redirect_uris].some(uri=>!CLAUDE_REDIRECTS.includes(uri)&&!configured.some(c=>c.redirectUri===uri)))throw error(400,'invalid_redirect_uri');
   if(!validName(client_name)||token_endpoint_auth_method!=='none'||!Array.isArray(grant_types)||new Set(grant_types).size!==grant_types.length||[...grant_types].some(grant=>!GRANTS.includes(grant))||!Array.isArray(response_types)||response_types.length!==1||response_types[0]!=='code')invalid();
   const registered={client_id:'dcr_'+random(),client_name,redirect_uris:[...redirect_uris],grant_types:[...grant_types],response_types:['code'],token_endpoint_auth_method,client_id_issued_at:Math.floor(now()/1000)};
   await write(s=>{
    s=rate(s,'register');
    if(hasClient(s,registered.client_id))throw error(503,'temporarily_unavailable');
    const clients=[...s.clients];
    if(clients.length>=64){
     const active=new Set([...s.transactions.map(t=>t.clientId),...s.families.filter(g=>!g.revoked).map(g=>g.clientId)]);
     const oldestUnused=clients.findIndex(c=>!active.has(c.client_id));
     if(oldestUnused===-1)throw error(503,'temporarily_unavailable');
     clients.splice(oldestUnused,1);
    }
    return {...s,clients:[...clients,registered]};
   });
   return structuredClone(registered);
  },
  async begin(input){
   const keys=['client_id','redirect_uri','resource','scope','response_type','state','code_challenge','code_challenge_method'];
   // Optional presentation hint only: never changes issuer, resource, scope or authority.
   if((input&&typeof input==='object'&&!Array.isArray(input))&&Object.hasOwn(input,'ui_locales')){if(typeof input.ui_locales!=='string'||input.ui_locales.length>128||/[\u0000-\u001f\u007f]/.test(input.ui_locales)||!/^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*(?: [A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*){0,3}(?![\s\S])/.test(input.ui_locales))reject();keys.push('ui_locales');}
   if(!exact(input,keys)||input.resource!==resource||input.scope!==EVIDENCE_SCOPE||input.response_type!=='code'||input.code_challenge_method!=='S256'||!secret(input.code_challenge)||typeof input.state!=='string'||!input.state||input.state.length>512||/[^\x20-\x7e]/.test(input.state))reject();await write(s=>rate(s,'authorize'));const c=await client(input.client_id);if(!c.grants.includes('authorization_code')||!c.redirectUris.includes(input.redirect_uri))throw error(400,'invalid_client');
   const id=random(),cookie=random(),expiresAt=now()+FIVE;await write(s=>{if(!hasClient(s,c.id))throw error(400,'invalid_client');if(s.transactions.length>=128)throw error(503,'temporarily_unavailable');return {...s,transactions:[...s.transactions,{id,cookieHash:hash(cookie),clientId:c.id,clientName:c.name,resource,redirectUri:input.redirect_uri,state:input.state,challenge:input.code_challenge,expiresAt,status:'pending',inspections:[],attempts:0,decisionAttempts:0}]};});return {transactionId:id,location:`${origin}/?tab=strategy&remoteEvidenceTransaction=${id}`,cookie:authorizationCookie(id,cookie)};
  },
  async inspect({bearer,organizationId,transactionId,cookie}){
   const subject=await owner(bearer,organizationId),proof=random();let output;await write(s=>{const t=transaction(s,transactionId,cookie);if(t.status!=='pending'||t.attempts>=5)throw error(403,'access_denied');output={transactionId:t.id,organizationId,inspectionToken:proof,clientId:t.clientId,clientName:t.clientName,resource:t.resource,scope:EVIDENCE_SCOPE,maxLifetimeMs:EIGHT,expiresAt:t.expiresAt,status:'pending',owner:{userId:subject.userId,email:subject.email}};return {...s,transactions:s.transactions.map(x=>x.id===t.id?{...x,attempts:x.attempts+1,inspections:[...x.inspections,{hash:hash(proof),subject,organizationId}]}:x)};});return output;
  },
  async decide({bearer,organizationId,transactionId,inspectionToken,cookie,approved}){
   if(typeof approved!=='boolean'||!secret(inspectionToken))reject();const subject=await owner(bearer,organizationId);const approvedAt=new Date(now()).toISOString();await authority({...subject,organizationId,approvedAt});let accepted=false;await write(s=>{accepted=false;const t=transaction(s,transactionId,cookie);if(t.status!=='pending'||t.decisionAttempts>=5)throw error(403,'access_denied');const inspection=t.inspections.find(i=>equal(i.hash,hash(inspectionToken)));accepted=Boolean(inspection&&inspection.organizationId===organizationId&&inspection.subject.userId===subject.userId&&inspection.subject.uid===subject.uid);return {...s,transactions:s.transactions.map(x=>x.id!==t.id?x:accepted?{...x,status:approved?'approved':'denied',subject,organizationId,approvedAt,grantExpiresAt:now()+EIGHT,inspections:[],decisionAttempts:x.decisionAttempts+1}:{...x,decisionAttempts:x.decisionAttempts+1})};});if(!accepted)throw error(403,'access_denied');return {completed:true,completionUrl:`${issuer}/complete?transaction=${transactionId}`};
  },
  async complete({transactionId,cookie}){
   const t=transaction(state(await store.get(KEY)),transactionId,cookie);if(!['approved','denied'].includes(t.status))throw error(403,'access_denied');let location;
   if(t.status==='denied'){await write(s=>{const current=transaction(s,transactionId,cookie);if(current.status!=='denied')throw error(403,'access_denied');return {...s,transactions:s.transactions.map(x=>x.id===t.id?{...x,status:'completed-denial'}:x)};});location=new URL(t.redirectUri);location.searchParams.set('error','access_denied');location.searchParams.set('state',t.state);}
   else{
    const context={transactionId,cookie},model=tokenModel(context),engine=await engineFactory(model);const response=await engine.authorize({client_id:t.clientId,redirect_uri:t.redirectUri,resource:t.resource,response_type:'code',scope:EVIDENCE_SCOPE,state:t.state,code_challenge:t.challenge,code_challenge_method:'S256'},{...t.subject,organizationId:t.organizationId,approvedAt:t.approvedAt,expiresAt:t.grantExpiresAt});location=new URL(t.redirectUri);location.searchParams.set('code',response.authorizationCode);location.searchParams.set('state',t.state);
   }
   location.searchParams.set('iss',issuer);return {location:location.href,cookie:authorizationCookie(transactionId,random(),0)};
  },
  async token(input){
   if(!input||typeof input!=='object'||Array.isArray(input)||input.resource!==resource||!['authorization_code','refresh_token'].includes(input.grant_type))reject();const required=input.grant_type==='authorization_code'?['grant_type','client_id','resource','code','redirect_uri','code_verifier']:['grant_type','client_id','resource','refresh_token'];if(!exact(input,required))reject();await write(s=>rate(s,'token'));const c=await client(input.client_id);if(!c.grants.includes(input.grant_type)||(input.grant_type==='authorization_code'&&!c.redirectUris.includes(input.redirect_uri)))reject();const context={clientId:c.id},engine=await engineFactory(tokenModel(context));try{return await engine.token(input);}catch(failure){
    // Only the request that consumed this refresh may close its failed family; never restore it.
    if(context.claim)await write(s=>({...s,families:s.families.map(g=>g.id===context.familyId&&g.claim===context.claim?{...g,revoked:true,claim:null}:g)})).catch(()=>{});
    throw failure;
   }
  },
  async verifyAccessToken(supplied){
   if(!secret(supplied))throw error(401,'invalid_token');const digest=hash(supplied),s=state(await store.get(KEY));const g=s.families.find(g=>!g.revoked&&matchesAccess(g,digest));if(!g||g.expiresAt<=now()||g.resource!==resource||!hasClient(s,g.clientId))throw error(401,'invalid_token');if(g.scope!==EVIDENCE_SCOPE)throw error(403,'insufficient_scope');await authority(g);const current=state(await store.get(KEY)),latest=current.families.find(x=>x.id===g.id&&!x.revoked);const issued=latest&&accessEntries(latest).find(a=>equal(a.hash,digest));if(!latest||!issued||!hasClient(current,latest.clientId)||latest.resource!==resource||latest.clientId!==g.clientId||latest.organizationId!==g.organizationId||latest.userId!==g.userId||latest.uid!==g.uid)throw error(401,'invalid_token');return {...latest,accessExpiresAt:issued.expiresAt};
  },
  async revokePublic({token,client_id}){
   await write(s=>{s=rate(s,'revoke');if(!hasClient(s,client_id)||!secret(token))return s;const digest=hash(token),g=s.families.find(g=>g.clientId===client_id&&g.resource===resource&&(matchesAccess(g,digest)||equal(g.refreshHash,digest)||s.tombstones.some(t=>t.familyId===g.id&&equal(t.hash,digest))));if(!g)return s;return {...s,families:s.families.map(x=>x.id===g.id?{...x,revoked:true}:x)};});return {};
  },
  async list({bearer,organizationId}){const subject=await owner(bearer,organizationId);return {organizationId,grants:state(await store.get(KEY)).families.filter(g=>!g.revoked&&g.organizationId===organizationId&&g.userId===subject.userId&&g.uid===subject.uid).map(g=>({grantId:g.id,clientId:g.clientId,clientName:g.clientName,organizationId:g.organizationId,approvedAt:g.approvedAt,expiresAt:g.expiresAt,scope:EVIDENCE_SCOPE,readOnly:true}))};},
  async revokeOwner({bearer,organizationId,grantId}){const subject=await owner(bearer,organizationId);if(typeof grantId!=='string'||!/^[a-f0-9]{32}$/.test(grantId))reject();await write(s=>{const g=s.families.find(g=>g.id===grantId&&g.organizationId===organizationId&&g.userId===subject.userId&&g.uid===subject.uid);if(!g)throw error(403,'access_denied');return {...s,families:s.families.map(x=>x.id===g.id?{...x,revoked:true}:x)};});return {revoked:true};}
 };
}
