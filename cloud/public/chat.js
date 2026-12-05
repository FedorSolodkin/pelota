// Client chat inside the card: client wishes before the demo, remarks on the
// demo and on the site, and general notes. Operators and the administrator
// write in one thread per client.
(()=>{
 const panel=document.createElement('section');panel.className='info';panel.id='clientChat';
 const anchor=document.getElementById('clientHistory')||document.getElementById('clientOwner');anchor.before(panel);
 const make=(tag,value,cls)=>{const n=document.createElement(tag);if(value!==undefined)n.textContent=value;if(cls)n.className=cls;return n};
 let generation=0,currentId=null,lastCount=-1;
 const when=t=>new Date(t*1000).toLocaleString('ru-RU',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
 async function load(id,{keepDraft=true}={}){
  const seq=++generation;currentId=id;
  const draft=keepDraft?panel.querySelector('textarea')?.value||'':'',topic=panel.querySelector('select')?.value;
  try{
   const r=await api('/api/client-messages?id='+encodeURIComponent(id));if(seq!==generation)return;
   panel.replaceChildren(make('h3','Чат по клиенту'),make('p','Пожелания клиента перед демо, замечания по демо и по сайту. Сообщения видят операторы и администратор; участники получают уведомление.','muted'));
   const list=make('div');list.style.cssText='max-height:420px;overflow:auto;display:grid;gap:8px;margin:10px 0';
   if(!r.messages.length)list.append(make('p','Сообщений пока нет.','muted'));
   for(const m of r.messages){
    const item=make('div');item.style.cssText='background:#fff;border:1px solid #dfe9e7;border-radius:10px;padding:10px 12px'+(m.author===r.me?';border-color:#9fcfc1':'');
    const head=make('div',`${m.fromAdmin?'Администратор':m.author} · ${r.topics[m.topic]||m.topic} · ${when(m.created_at)}`,'muted');head.style.fontSize='12px';
    const body=make('div',m.body,'detail');item.append(head,body);list.append(item);
   }
   const select=make('select');select.style.cssText='width:100%;border:1px solid #cfddda;border-radius:9px;padding:10px;background:#fff';
   for(const [k,v] of Object.entries(r.topics)){const o=new Option(v,k);select.add(o)}
   select.value=topic&&r.topics[topic]?topic:(r.isAdmin?'site_feedback':'before_demo');
   const box=make('textarea');box.placeholder='Например: клиент хочет синие цвета и фото команды на главной';box.maxLength=4000;box.value=draft;box.style.minHeight='80px';
   const status=make('p','','message');
   const send=make('button','Отправить','btn');send.type='button';
   send.onclick=async()=>{const body=box.value.trim();if(!body){status.textContent='Напишите сообщение';return}send.disabled=true;status.textContent='';
    try{await api('/api/client-message',{id,topic:select.value,body});box.value='';await load(id,{keepDraft:false})}catch(e){status.textContent=e.message}finally{send.disabled=false}};
   box.onkeydown=e=>{if(e.key==='Enter'&&(e.ctrlKey||e.metaKey))send.click()};
   const topicLabel=make('label','Тема');const textLabel=make('label','Сообщение');
   panel.append(list,topicLabel,select,textLabel,box,send,status);
   if(r.messages.length!==lastCount){list.scrollTop=list.scrollHeight;lastCount=r.messages.length}
   api('/api/notifications-read',{client_id:id}).then(()=>window.refreshNotifications?.()).catch(()=>{});
  }catch(e){if(seq===generation)panel.replaceChildren(make('h3','Чат по клиенту'),make('p','Не удалось загрузить чат. Попробуйте позже.','muted'))}
 }
 window.showClientChat=id=>{lastCount=-1;return load(id,{keepDraft:false})};
 window.refreshClientChat=id=>{if(id&&id===currentId&&!panel.classList.contains('hidden'))return load(id)};
 window.clearClientChat=()=>{generation++;currentId=null;panel.replaceChildren()};
})();
