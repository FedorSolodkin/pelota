// Client chat inside the card: client wishes before the demo, remarks on the
// demo and on the site, and general notes. Operators and the administrator
// write in one thread per client.
//
// Works like a messenger: messages scroll inside their own window, which
// opens at the latest message; the page itself does not jump. New messages
// scroll the window down only if the reader is already at the bottom (or
// wrote the message); otherwise a "new messages" button appears.
(()=>{
 const panel=document.createElement('section');panel.className='info';panel.id='clientChat';
 const anchor=document.getElementById('clientHistory')||document.getElementById('clientOwner');anchor.before(panel);
 const make=(tag,value,cls)=>{const n=document.createElement(tag);if(value!==undefined)n.textContent=value;if(cls)n.className=cls;return n};
 const when=t=>new Date(t*1000).toLocaleString('en-US',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
 let generation=0,currentId=null,ui=null,shownIds=[];

 function build(id){
  panel.replaceChildren();
  const title=make('h3','Client chat'),hint=make('p','Client requests before the demo and feedback on the demo and website. Operators and the administrator can see messages; participants receive notifications.','muted');
  const frame=make('div');frame.style.cssText='position:relative;margin:10px 0';
  const list=make('div');list.id='clientChatMessages';list.style.cssText='height:360px;overflow-y:auto;overscroll-behavior:contain;display:flex;flex-direction:column;gap:8px;padding:10px;background:#f6faf9;border:1px solid #dfe9e7;border-radius:12px';
  const jump=make('button','New messages ↓','btn');jump.type='button';jump.className='btn hidden';jump.style.cssText='position:absolute;left:50%;transform:translateX(-50%);bottom:12px;padding:8px 14px;font-size:13px;box-shadow:0 4px 12px rgba(0,0,0,.15)';
  jump.onclick=()=>{list.scrollTo({top:list.scrollHeight,behavior:'smooth'});jump.classList.add('hidden')};
  list.addEventListener('scroll',()=>{if(atBottom(list))jump.classList.add('hidden')});
  frame.append(list,jump);
  const select=make('select');select.style.cssText='width:100%;border:1px solid #cfddda;border-radius:9px;padding:10px;background:#fff';
  const box=make('textarea');box.placeholder='For example: the client wants blue colors and a team photo on the homepage';box.maxLength=4000;box.style.minHeight='80px';
  const status=make('p','','message'),send=make('button','Send','btn');send.type='button';
  send.onclick=async()=>{const body=box.value.trim();if(!body){status.textContent='Enter a message';return}send.disabled=true;status.textContent='';
   try{await api('/api/client-message',{id,topic:select.value,body});box.value='';await load(id,{forceBottom:true})}catch(e){status.textContent=e.message}finally{send.disabled=false;box.focus({preventScroll:true})}};
  box.onkeydown=e=>{if(e.key==='Enter'&&(e.ctrlKey||e.metaKey))send.click()};
  panel.append(title,hint,frame,make('label','Topic'),select,make('label','Message'),box,send,make('span',' Ctrl/⌘ + Enter','muted'),status);
  ui={list,jump,select};shownIds=[];
 }
 const atBottom=list=>list.scrollHeight-list.scrollTop-list.clientHeight<40;
 function bubble(m,me){
  const mine=m.author===me,item=make('div');
  item.style.cssText='max-width:85%;background:'+(mine?'#e2f2eb':'#fff')+';border:1px solid '+(mine?'#b7dccd':'#dfe9e7')+';border-radius:12px;padding:8px 12px;align-self:'+(mine?'flex-end':'flex-start');
  const head=make('div',`${m.fromAdmin?'Administrator':m.author} · ${m.topicLabel} · ${when(m.created_at)}`,'muted');head.style.fontSize='12px';
  item.append(head,make('div',m.body,'detail'));return item;
 }
 async function load(id,{forceBottom=false}={}){
  const seq=++generation;
  try{
   const r=await api('/api/client-messages?id='+encodeURIComponent(id));if(seq!==generation)return;
   if(!ui||currentId!==id){currentId=id;build(id)}
   const {list,jump,select}=ui;
   if(!select.options.length){for(const [k,v] of Object.entries(r.topics))select.add(new Option(({general:'General',before_demo:'Requests before demo',demo_feedback:'Demo feedback',site_feedback:'Website feedback'})[k]||v,k));select.value=r.isAdmin?'site_feedback':'before_demo'}
   const ids=r.messages.map(m=>m.id),first=shownIds.length===0,changed=ids.join()!==shownIds.join();
   if(changed){
    const wasBottom=atBottom(list),pageY=window.scrollY,fromOthers=r.messages.some(m=>!shownIds.includes(m.id)&&m.author!==r.me);
    list.replaceChildren();
    if(!r.messages.length)list.append(make('p','No messages yet. Write the first one.','muted'));
    for(const m of r.messages)list.append(bubble({...m,topicLabel:({general:'General',before_demo:'Requests before demo',demo_feedback:'Demo feedback',site_feedback:'Website feedback'})[m.topic]||m.topic},r.me));
    if(first||forceBottom||wasBottom){list.scrollTop=list.scrollHeight;jump.classList.add('hidden')}
    else if(fromOthers)jump.classList.remove('hidden');
    window.scrollTo({top:pageY}); // the page stays where the reader is
    shownIds=ids;
   }
   api('/api/notifications-read',{client_id:id}).then(()=>window.refreshNotifications?.()).catch(()=>{});
  }catch{if(seq===generation&&!ui)panel.replaceChildren(make('h3','Client chat'),make('p','Could not load chat. Please try again.','muted'))}
 }
 window.showClientChat=id=>{ui=null;currentId=null;return load(id)};
 window.refreshClientChat=id=>{if(id&&id===currentId)return load(id)};
 window.clearClientChat=()=>{generation++;currentId=null;ui=null;shownIds=[];panel.replaceChildren()};
 // While a card is open, also check for new messages every 20 seconds.
 setInterval(()=>{if(currentId&&!document.hidden)load(currentId)},20000);
})();
