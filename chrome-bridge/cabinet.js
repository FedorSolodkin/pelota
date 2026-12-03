// The bridge accepts requests only from the local operator page.
window.addEventListener('message', event => {
  if (event.source !== window || !['http://127.0.0.1:8787','https://operators.peloni.us'].includes(event.origin)) return;
  const data = event.data;
  if (!data || data.type !== 'PELONI_OPEN_DIALER' || typeof data.requestId !== 'string' || !/^\+?\d{10,15}$/.test(data.phone)) return;
  chrome.runtime.sendMessage({type:'OPEN_DIALER', phone:data.phone}, response => {
    const error = chrome.runtime.lastError;
    window.postMessage({type:'PELONI_DIALER_RESULT',requestId:data.requestId,ok:!!response?.ok,error:error?.message || response?.error || ''}, event.origin);
  });
});
