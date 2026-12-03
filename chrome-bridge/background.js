const allowedPath = '/v2/location/b4RY8cIuenNge1EQfkVG/';
chrome.runtime.onMessage.addListener((message,sender,sendResponse) => {
  if (message?.type !== 'OPEN_DIALER' || !sender.tab || !['http://127.0.0.1:8787','https://operators.peloni.us'].includes(new URL(sender.url).origin) || !/^\+?\d{10,15}$/.test(message.phone)) return;
  (async () => {
    const tabs=await chrome.tabs.query({url:'https://app.gohighlevel.com/*'});
    const target=tabs.find(tab => {try{return new URL(tab.url).pathname.startsWith(allowedPath)}catch{return false}});
    if (!target) return {ok:false,error:'Откройте Peloni Digital в HighLevel и повторите.'};
    try {
      const result=await chrome.tabs.sendMessage(target.id,{type:'PREPARE_DIALER',phone:message.phone});
      if(result?.ok) {await chrome.tabs.update(target.id,{active:true}); if(target.windowId) await chrome.windows.update(target.windowId,{focused:true});}
      return result || {ok:false,error:'Диалер не ответил.'};
    } catch {return {ok:false,error:'Обновите вкладку HighLevel и повторите.'}}
  })().then(sendResponse).catch(()=>sendResponse({ok:false,error:'Не удалось открыть диалер.'}));
  return true;
});
