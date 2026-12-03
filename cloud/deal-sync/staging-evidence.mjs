// Staging-only wiring of the sealed sandbox OAuth token into the evidence chain.
// Used exclusively by webhook-test-worker.mjs (sandbox location, test mode).
// It never writes to HighLevel: the token vault only accepts read scopes.
import {openSandboxToken,sandboxTokenStore} from './token-vault.mjs';
import {reconcileDuePayments} from './scheduler.mjs';
const SANDBOX_LOCATION='ib6lBdH2wHHOrNYybOEo';

export async function sandboxReadToken(env,now,{store=sandboxTokenStore(env.DB),open=openSandboxToken}={}){
 if(env.HIGHLEVEL_LOCATION_ID!==SANDBOX_LOCATION)return null;
 if(env.SANDBOX_EVIDENCE_READ_TOKEN)return env.SANDBOX_EVIDENCE_READ_TOKEN;
 if(!env.TEST_TOKEN_KEY)return null;
 const row=await store.read();if(!row||row.status!=='ready')return null;
 try{const token=await open(row,env.TEST_TOKEN_KEY);return token.expires_at>now+60?token.access_token:null}catch{return null}
}
// Environment for the staging cabinet: test-mode evidence only, binding allowed
// for the sandbox owner, decisions and contact sync stay disabled.
export function stagingEvidenceEnv(env,readToken){
 return {...env,EVIDENCE_MODE:'test',EVIDENCE_BINDING_ENABLED:readToken?'true':'false',SYNC_SCHEDULER_ENABLED:env.STAGING_EVIDENCE_SYNC==='true'?'true':'false',GHL_DECISIONS_ENABLED:'false',GHL_DECISIONS_ALLOWED:'',CONTACT_SYNC_ENABLED:'false',...(readToken?{HIGHLEVEL_API_TOKEN:readToken}:{})};
}
// Cron step: reconcile bound test-mode records with the sandbox read token.
// Without a usable token nothing is refreshed and evidence expires (fails closed).
export async function reconcileStagingEvidence(env,now,{token=sandboxReadToken,reconcile=reconcileDuePayments}={}){
 if(env.STAGING_EVIDENCE_SYNC!=='true')return {status:'disabled'};
 const readToken=await token(env,now);if(!readToken)return {status:'token_unavailable'};
 return {status:'ran',...await reconcile({...env,EVIDENCE_MODE:'test',HIGHLEVEL_API_TOKEN:readToken},now)};
}
