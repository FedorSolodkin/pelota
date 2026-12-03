// Prepare the visible dialer; never place a call automatically.
chrome.runtime.onMessage.addListener((message,sender,sendResponse) => {
  if (message?.type !== 'PREPARE_DIALER' || !/^\+?\d{10,15}$/.test(message.phone) || !location.pathname.startsWith('/v2/location/b4RY8cIuenNge1EQfkVG/')) return;
  (async()=>{
    const visible = el => !!el && el.isConnected && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
    const getInput = () => [...document.querySelectorAll('#dialer-input')].find(visible);
    let input=getInput();
    if(!input){
      const button=[...document.querySelectorAll('button[aria-label="Voice Calling"]')].find(visible);
      if(!button)return {ok:false,error:'Кнопка телефона не найдена. Откройте рабочее пространство Peloni Digital.'};
      button.click();
    }
    for(let i=0;i<60&&!input;i++){await new Promise(r=>setTimeout(r,100)); input=getInput();}
    if(!input)return {ok:false,error:'Телефонная панель не открылась. Откройте её вручную и проверьте доступ к микрофону.'};
    const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;
    setter.call(input,message.phone); input.dispatchEvent(new Event('input',{bubbles:true})); input.dispatchEvent(new Event('change',{bubbles:true})); input.focus();
    await new Promise(r=>setTimeout(r,150));
    return visible(input)&&input.value.replace(/\D/g,'')===message.phone.replace(/\D/g,'') ? {ok:true} : {ok:false,error:'Не удалось подставить номер. Скопируйте его вручную.'};
  })().then(sendResponse).catch(()=>sendResponse({ok:false,error:'Не удалось подготовить звонок.'})); return true;
});
