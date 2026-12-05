// Keeps the open screen in the address (#calls, #clients, #clients/<id>,
// #analytics) so a page refresh returns to the same screen and card instead
// of always opening the call queue.
(()=>{
 const el=id=>document.getElementById(id);
 const set=hash=>{if(location.hash!=='#'+hash)history.replaceState(null,'','#'+hash)};
 window.peloniNav=set;
 el('showQueue').addEventListener('click',()=>set('calls'));
 el('showClients').addEventListener('click',()=>set('clients'));
 const analytics=()=>el('showAnalytics')||[...document.querySelectorAll('#app nav button')].find(b=>b.textContent.trim()==='Аналитика');
 const hookAnalytics=()=>{const b=analytics();if(b&&!b.dataset.nav){b.dataset.nav='1';b.addEventListener('click',()=>set('analytics'))}};hookAnalytics();
 async function restore(){
  const [view,id]=location.hash.slice(1).split('/');
  if(view==='clients'&&id&&/^[a-f0-9-]{36}$/.test(id))return window.openClient?.(id);
  if(view==='clients')return el('showClients').click();
  if(view==='analytics'){
   // The analytics button appears only after the server confirms the administrator.
   for(let i=0;i<20;i++){const b=analytics();if(b&&!b.classList.contains('hidden')){b.click();return}await new Promise(r=>setTimeout(r,250))}
   set('calls');
  }
 }
 const start=()=>{if(el('app').classList.contains('hidden'))return setTimeout(start,200);hookAnalytics();restore().catch(()=>{})};start();
})();
