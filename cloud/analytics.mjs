import {bindingAmount} from './deal-sync/invoice-proof.mjs';
import {evidenceLiveMode} from './deal-sync/evidence-mode.mjs';
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'}});
export async function analyticsApi(req,env,user,url){
 if(req.method!=='GET'||url.pathname!=='/api/analytics')return null;
 if(!env.OWNER_EMAIL||user!==String(env.OWNER_EMAIL).toLowerCase())return json({error:"Only the administrator can view analytics"},403);
 const rawStart=url.searchParams.get('start'),rawEnd=url.searchParams.get('end');
 if(!/^\d+$/.test(rawStart||'')||!/^\d+$/.test(rawEnd||''))return json({error:"Select the correct period"},400);
 const start=Number(rawStart),end=Number(rawEnd);
 if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<=start||end-start>366*86400)return json({error:"Select a period of no more than 366 days"},400);
 const calls=await env.DB.prepare("SELECT operator, count(*) AS calls, sum(CASE WHEN result='connected' THEN 1 ELSE 0 END) AS connected, sum(CASE WHEN result='no_answer' THEN 1 ELSE 0 END) AS no_answer, sum(CASE WHEN result='declined' THEN 1 ELSE 0 END) AS declined FROM calls WHERE created_at>=? AND created_at<? GROUP BY operator ORDER BY operator").bind(start,end).all();
 const events=await env.DB.prepare("SELECT actor, count(DISTINCT CASE WHEN body='interested' THEN client_id END) AS clients_created, count(DISTINCT CASE WHEN body='meeting' THEN client_id END) AS meetings FROM client_events WHERE kind='status' AND body IN ('interested','meeting') AND client_id NOT IN (SELECT id FROM clients WHERE test_deal=1) AND created_at>=? AND created_at<? GROUP BY actor").bind(start,end).all();
 const totals0=await env.DB.prepare("SELECT count(DISTINCT CASE WHEN body='interested' THEN client_id END) AS clients_created, count(DISTINCT CASE WHEN body='meeting' THEN client_id END) AS meetings FROM client_events WHERE kind='status' AND body IN ('interested','meeting') AND client_id NOT IN (SELECT id FROM clients WHERE test_deal=1) AND created_at>=? AND created_at<?").bind(start,end).first();
 const by=new Map();for(const r of calls.results)by.set(r.operator,{operator:r.operator,calls:r.calls,connected:r.connected,no_answer:r.no_answer,declined:r.declined,clients_created:0,meetings:0});for(const r of events.results){const row=by.get(r.actor)||{operator:r.actor,calls:0,connected:0,no_answer:0,declined:0,clients_created:0,meetings:0};row.clients_created=r.clients_created;row.meetings=r.meetings;by.set(r.actor,row)}
 const nowSec=Math.floor(Date.now()/1000),funnel=await dealFunnel(env,start,end,nowSec);
 const blank=operator=>({operator,calls:0,connected:0,no_answer:0,declined:0,clients_created:0,meetings:0});
 for(const [operator,f] of funnel.byOperator){const row=by.get(operator)||blank(operator);Object.assign(row,f);by.set(operator,row)}
 const operators=[...by.values()].sort((a,b)=>a.operator.localeCompare(b.operator));
 for(const row of operators)for(const k of FUNNEL_KEYS)if(row[k]===undefined)row[k]=0;
 const sum=k=>operators.reduce((n,x)=>n+x[k],0);
 const rate=commissionRate(env);
 for(const row of operators)row.commission_cents=rate===null?null:Math.round(row.revenue_cents*rate/10000);
 const totals={calls:sum('calls'),connected:sum('connected'),no_answer:sum('no_answer'),declined:sum('declined'),clients_created:totals0?.clients_created||0,meetings:totals0?.meetings||0};
 for(const k of FUNNEL_KEYS)totals[k]=sum(k);
 totals.commission_cents=rate===null?null:operators.reduce((n,x)=>n+x.commission_cents,0);
 return json({start,end,mode:funnel.mode,operators,totals,commission_rate_bps:rate,payments:totals.payments,revenue_cents:totals.revenue_cents,commissions_cents:totals.commission_cents});
}
const FUNNEL_KEYS=['demos_ready','demos_done','deals','sales','payments','revenue_cents','payments_pending'];
// Commission rule: a flat share of confirmed revenue, in basis points (1000 = 10%).
// Unset or invalid means "no rule agreed yet" and commissions stay null.
function commissionRate(env){
 const v=env?.COMMISSION_RATE_BPS;if(v===undefined||v===null||v==='')return null;
 return /^\d{1,5}$/.test(String(v))&&Number(v)<=10000?Number(v):null;
}
// Every deal metric is attributed to the operator who created the card (first
// "interested" status). Test deals are excluded. Payments count only while the
// HighLevel snapshot is confirmed, error-free, of this deployment's mode, still
// bound to the card's current contact and package, and checked in the last 15
// minutes, the same rule the card uses. A payment is dated by the moment its
// invoice or subscription was bound to the card (HighLevel's own payment date
// is not stored). A sale is a deal whose first confirmed payment falls in the
// period, so a later instalment does not count the same deal twice.
async function dealFunnel(env,start,end,now,maxAge=900){
 const liveMode=evidenceLiveMode(env),mode=Number(liveMode);
 const creator="(SELECT x.actor FROM client_events x WHERE x.client_id=c.id AND x.kind='status' AND x.body='interested' ORDER BY x.created_at,x.rowid LIMIT 1)";
 const [demos,stages,invoices,subs]=await Promise.all([
  env.DB.prepare(`SELECT ${creator} AS operator,count(DISTINCT d.client_id) AS n FROM client_deliverables d JOIN clients c ON c.id=d.client_id WHERE c.test_deal=0 AND d.kind='demo' AND d.updated_at>=? AND d.updated_at<? GROUP BY operator`).bind(start,end).all(),
  env.DB.prepare(`SELECT ${creator} AS operator,count(DISTINCT CASE WHEN e.body='demo_done' THEN e.client_id END) AS demos_done,count(DISTINCT CASE WHEN e.body='agreed' THEN e.client_id END) AS deals FROM client_events e JOIN clients c ON c.id=e.client_id WHERE c.test_deal=0 AND e.kind='status' AND e.body IN ('demo_done','agreed') AND e.created_at>=? AND e.created_at<? GROUP BY operator`).bind(start,end).all(),
  env.DB.prepare(`SELECT ${creator} AS operator,p.deal_id,p.package_type,p.event,p.amount_cents,p.status,p.checked_at,p.last_error,(SELECT min(a.created_at) FROM evidence_binding_audit a WHERE a.kind='invoice' AND a.record_id=p.invoice_id AND a.deal_id=p.deal_id AND a.live_mode=p.live_mode) AS bound_at FROM payment_snapshots p JOIN clients c ON c.id=p.deal_id AND c.highlevel_id=p.contact_id AND c.package_type=p.package_type WHERE c.test_deal=0 AND p.live_mode=?`).bind(mode).all(),
  env.DB.prepare(`SELECT ${creator} AS operator,s.deal_id,s.package_type,'subscription' AS event,s.amount_cents,s.status,s.checked_at,s.last_error,(SELECT min(a.created_at) FROM evidence_binding_audit a WHERE a.kind='subscription' AND a.record_id=s.subscription_id AND a.deal_id=s.deal_id AND a.live_mode=s.live_mode) AS bound_at FROM subscription_snapshots s JOIN clients c ON c.id=s.deal_id AND c.highlevel_id=s.contact_id AND c.package_type=s.package_type WHERE c.test_deal=0 AND s.live_mode=?`).bind(mode).all()
 ]);
 const byOperator=new Map(),get=op=>{const k=op||"(without operator)";if(!byOperator.has(k))byOperator.set(k,Object.fromEntries(FUNNEL_KEYS.map(x=>[x,0])));return byOperator.get(k)};
 for(const r of demos.results)get(r.operator).demos_ready+=r.n;
 for(const r of stages.results){const row=get(r.operator);row.demos_done+=r.demos_done;row.deals+=r.deals}
 const expected=r=>r.event==='subscription'?({ai:49900,webai:44900}[r.package_type]??null):bindingAmount(r.package_type,r.event);
 const confirmed=r=>r.status==='confirmed'&&r.last_error==null&&Number.isInteger(r.checked_at)&&r.checked_at<=now&&now-r.checked_at<=maxAge&&expected(r)!==null&&r.amount_cents===expected(r)&&Number.isInteger(r.bound_at);
 const firstPaid=new Map();
 for(const r of [...invoices.results,...subs.results]){
  if(confirmed(r)){if(!firstPaid.has(r.deal_id)||r.bound_at<firstPaid.get(r.deal_id).at)firstPaid.set(r.deal_id,{at:r.bound_at,operator:r.operator});
   if(r.bound_at>=start&&r.bound_at<end){const row=get(r.operator);row.payments++;row.revenue_cents+=r.amount_cents}}
  else if(Number.isInteger(r.bound_at)&&r.bound_at>=start&&r.bound_at<end)get(r.operator).payments_pending++;
 }
 for(const f of firstPaid.values())if(f.at>=start&&f.at<end)get(f.operator).sales++;
 return {mode:liveMode?'live':'test',byOperator};
}
