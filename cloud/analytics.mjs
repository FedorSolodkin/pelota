const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'}});
export async function analyticsApi(req,env,user,url){
 if(req.method!=='GET'||url.pathname!=='/api/analytics')return null;
 if(!env.OWNER_EMAIL||user!==String(env.OWNER_EMAIL).toLowerCase())return json({error:'Только администратор может просматривать аналитику'},403);
 const rawStart=url.searchParams.get('start'),rawEnd=url.searchParams.get('end');
 if(!/^\d+$/.test(rawStart||'')||!/^\d+$/.test(rawEnd||''))return json({error:'Выберите корректный период'},400);
 const start=Number(rawStart),end=Number(rawEnd);
 if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<=start||end-start>366*86400)return json({error:'Выберите период не более 366 дней'},400);
 const calls=await env.DB.prepare("SELECT operator, count(*) AS calls, sum(CASE WHEN result='connected' THEN 1 ELSE 0 END) AS connected, sum(CASE WHEN result='no_answer' THEN 1 ELSE 0 END) AS no_answer, sum(CASE WHEN result='declined' THEN 1 ELSE 0 END) AS declined FROM calls WHERE created_at>=? AND created_at<? GROUP BY operator ORDER BY operator").bind(start,end).all();
 const events=await env.DB.prepare("SELECT actor, count(DISTINCT CASE WHEN body='interested' THEN client_id END) AS clients_created, count(DISTINCT CASE WHEN body='meeting' THEN client_id END) AS meetings FROM client_events WHERE kind='status' AND body IN ('interested','meeting') AND client_id NOT IN (SELECT id FROM clients WHERE test_deal=1) AND created_at>=? AND created_at<? GROUP BY actor").bind(start,end).all();
 const totals=await env.DB.prepare("SELECT count(DISTINCT CASE WHEN body='interested' THEN client_id END) AS clients_created, count(DISTINCT CASE WHEN body='meeting' THEN client_id END) AS meetings FROM client_events WHERE kind='status' AND body IN ('interested','meeting') AND client_id NOT IN (SELECT id FROM clients WHERE test_deal=1) AND created_at>=? AND created_at<?").bind(start,end).first();
 const by=new Map();for(const r of calls.results)by.set(r.operator,{operator:r.operator,calls:r.calls,connected:r.connected,no_answer:r.no_answer,declined:r.declined,clients_created:0,meetings:0});for(const r of events.results){const row=by.get(r.actor)||{operator:r.actor,calls:0,connected:0,no_answer:0,declined:0,clients_created:0,meetings:0};row.clients_created=r.clients_created;row.meetings=r.meetings;by.set(r.actor,row)}
 const operators=[...by.values()].sort((a,b)=>a.operator.localeCompare(b.operator));const sum=k=>operators.reduce((n,x)=>n+x[k],0);
 for(const row of operators)row.sales=null;
 return json({start,end,operators,totals:{sales:null,calls:sum('calls'),connected:sum('connected'),no_answer:sum('no_answer'),declined:sum('declined'),clients_created:totals?.clients_created||0,meetings:totals?.meetings||0},payments:null,revenue:null,commissions:null});
}
