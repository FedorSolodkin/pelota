// In-cabinet notifications: a bell in the top menu with the unread count and
// a list. Checked every 30 seconds while the page is open. Clicking an item
// opens the client card and marks it read.
(()=>{
 const make=(tag,value,cls)=>{const n=document.createElement(tag);if(value!==undefined)n.textContent=value;if(cls)n.className=cls;return n};
 const nav=document.querySelector('#app nav');
 const bell=make('button','Notifications','btn secondary');bell.type='button';bell.id='showNotifications';
 const count=make('span','');count.style.cssText='margin-left:8px;background:#c0392b;color:#fff;border-radius:10px;padding:1px 8px;font-size:12px';count.className='hidden';bell.append(count);nav.append(bell);
 const box=make('section','','card hidden');box.id='notificationsPanel';
 box.style.cssText='position:absolute;z-index:20;right:max(16px,calc((100vw - 1200px)/2));margin-top:8px;box-sizing:border-box;width:min(440px,calc(100vw - 32px));padding:18px;box-shadow:0 12px 30px rgba(0,0,0,.15)';
 const head=make('div');head.style.cssText='display:flex;justify-content:space-between;align-items:center;gap:10px';
 const all=make('button','Mark all as read','btn outline');all.type='button';
 all.onclick=async()=>{await api('/api/notifications-read',{all:true}).catch(()=>{});refresh()};
 head.append(make('h3','Notifications'),all);
 const list=make('div');list.id='notificationList';list.tabIndex=0;
 list.setAttribute('role','region');list.setAttribute('aria-label','Notification list');
 list.style.cssText='max-height:min(55dvh,26rem);overflow-y:auto;overscroll-behavior:contain;overflow-wrap:anywhere';
 box.append(head,list);nav.after(box);
 const labels={message:'Chat message',demo_updated:'Demo',site_updated:'Website'};
 const when=t=>new Date(t*1000).toLocaleString('en-US',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
 let latest=0,started=false;
 async function refresh(){
  try{
   const r=await api('/api/notifications');
   count.textContent=r.unread;count.classList.toggle('hidden',!r.unread);
   document.title=(r.unread?`(${r.unread}) `:'')+document.title.replace(/^\(\d+\) /,'');
   const newest=r.items[0]?.created_at||0;
   if(started&&newest>latest){for(const n of r.items.filter(x=>x.created_at>latest&&x.kind==='message'))window.refreshClientChat?.(n.client_id)}
   latest=Math.max(latest,newest);started=true;
   const scrollTop=list.scrollTop;
   const focusedId=list.contains(document.activeElement)?document.activeElement.dataset.notificationId:null;
   const items=document.createDocumentFragment();
   if(!r.items.length)items.append(make('p','No notifications yet.','muted'));
   for(const n of r.items){
    const item=make('button');item.type='button';item.style.cssText='display:block;width:100%;text-align:left;border:1px solid #dfe9e7;border-radius:10px;padding:10px 12px;margin-top:8px;background:'+(n.read_at?'#fff':'#e7f2ef');
    item.append(make('div',`${labels[n.kind]||n.kind}${n.company?' · '+n.company:''} · ${when(n.created_at)}`,'muted'),make('div',n.body,'detail'));
    item.onclick=async()=>{box.classList.add('hidden');await api('/api/notifications-read',{id:n.id}).catch(()=>{});if(n.client_id)await window.openClient?.(n.client_id);refresh()};
    item.dataset.notificationId=n.id;
    items.append(item);
   }
   list.replaceChildren(items);
   if(focusedId)[...list.children].find(item=>item.dataset.notificationId===focusedId)?.focus({preventScroll:true});
   list.scrollTop=scrollTop;
  }catch{}
 }
 bell.onclick=()=>{box.classList.toggle('hidden');if(!box.classList.contains('hidden'))refresh()};
 document.addEventListener('click',e=>{if(!box.contains(e.target)&&!bell.contains(e.target))box.classList.add('hidden')});
 window.refreshNotifications=refresh;
 const start=()=>{if(document.getElementById('app').classList.contains('hidden'))return setTimeout(start,500);refresh();setInterval(()=>{if(!document.hidden)refresh()},30000);document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh()})};start();
})();
