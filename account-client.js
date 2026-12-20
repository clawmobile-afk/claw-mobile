window.CLAW_PREMIUM_ACTIVE = false;
function clawApiBase(){
 let base=String(window.CLAW_API_BASE||'').trim();
 while(base.endsWith('/'))base=base.slice(0,-1);
 return base;
}
function clawAccountToken(){return localStorage.getItem('clawAccountToken')||''}
function clawAccountMessage(message,connected=false){const node=$(connected?'accountSyncMessage':'accountLoginMessage');if(node)node.textContent=message||''}
async function clawApiRequest(path,options={}){
 const base=clawApiBase();
 if(!base)throw new Error('Сервер аккаунтов ещё не подключён.');
 const headers={'Content-Type':'application/json'};
 if(options.auth!==false&&clawAccountToken())headers.Authorization='Bearer '+clawAccountToken();
 const response=await fetch(base+path,{method:options.method||'GET',headers,body:options.body===undefined?undefined:JSON.stringify(options.body)});
 const payload=await response.json().catch(()=>({}));
 if(!response.ok){const error=new Error(payload.error||'Не удалось выполнить запрос.');error.status=response.status;throw error}
 return payload;
}
function renderAccountPanel(){
 const configured=!!clawApiBase(),notice=$('accountSetupNotice'),login=$('accountLoginCard'),connected=$('accountConnectedCard');
 if(notice)notice.hidden=configured;
 const token=clawAccountToken();
 if(login)login.hidden=!configured||!!token;
 if(connected)connected.hidden=!configured||!token;
 if(!configured)return;
 if(token){
  const email=localStorage.getItem('clawAccountEmail')||'Аккаунт Claw Mobile';
  const label=$('accountEmailLabel');if(label)label.textContent=email;
  clawRefreshAccountStatus();
 }else{
  const email=localStorage.getItem('clawAccountEmail')||'';
  const input=$('accountEmailInput');if(input&&email)input.value=email;
 }
}
async function clawRequestLoginCode(){
 const email=($('accountEmailInput')?.value||'').trim();
 try{
  const result=await clawApiRequest('/auth/request-code',{method:'POST',auth:false,body:{email}});
  $('accountCodeStep').hidden=false;
  clawAccountMessage(result.message||'Код отправлен. Проверь почту.');
 }catch(error){clawAccountMessage(error.message)}
}
async function clawVerifyLoginCode(){
 const email=($('accountEmailInput')?.value||'').trim();
 const code=($('accountCodeInput')?.value||'').trim();
 try{
  const result=await clawApiRequest('/auth/verify',{method:'POST',auth:false,body:{email,code}});
  localStorage.setItem('clawAccountToken',result.token);
  localStorage.setItem('clawAccountEmail',result.user.email);
  localStorage.setItem('clawCloudRevision','0');
  renderAccountPanel();
  clawAccountMessage('Ты вошла в Claw Mobile. Теперь можно сохранить или загрузить данные.',true);
 }catch(error){clawAccountMessage(error.message)}
}
async function clawRefreshAccountStatus(){
 try{
  const result=await clawApiRequest('/auth/me');
  const label=$('accountEmailLabel'),status=$('accountPremiumStatus');
  if(label&&result.user?.email)label.textContent=result.user.email;
  window.CLAW_PREMIUM_ACTIVE=!!result.premium?.active;
  if(status)status.textContent=result.premium?.active?'Claw Premium активен до '+new Date(result.premium.expiresAt).toLocaleDateString('ru-RU'):'Бесплатный аккаунт · Claw Premium пока не активирован';
  if(typeof renderMonthlyReports==='function')renderMonthlyReports();
  if(window.CLAW_PREMIUM_ACTIVE&&$('guidePage')?.classList.contains('active')&&typeof guideInit==='function')guideInit();
 }catch(error){
  window.CLAW_PREMIUM_ACTIVE=false;
  if(typeof renderMonthlyReports==='function')renderMonthlyReports();
  if(typeof guideInit==='function'&&$('guidePage')?.classList.contains('active'))guideInit();
  if(error.status===401){localStorage.removeItem('clawAccountToken');renderAccountPanel()}
  else clawAccountMessage(error.message,true);
 }
}
async function clawSyncPush(){
 try{
  const remote=await clawApiRequest('/sync/pull');
  const knownRevision=Number(localStorage.getItem('clawCloudRevision')||0);
  if(remote.revision>knownRevision){clawAccountMessage('В облаке есть более новая копия. Сначала загрузи её, чтобы не потерять изменения.',true);return}
  const snapshot=ClawMobileData.createSnapshot();
  const result=await clawApiRequest('/sync/push',{method:'PUT',body:{snapshot,expectedRevision:remote.revision}});
  localStorage.setItem('clawCloudRevision',String(result.revision));
  clawAccountMessage('Данные сохранены в облаке. Версия '+result.revision+'.',true);
 }catch(error){clawAccountMessage(error.message,true)}
}
async function clawSyncPull(){
 try{
  const remote=await clawApiRequest('/sync/pull');
  if(!remote.snapshot){clawAccountMessage('В облаке пока нет резервной копии. На этом устройстве данные не изменены.',true);return}
  if(!confirm('Заменить текущие записи данными из облачной копии? Текущие локальные записи будут заменены.'))return;
  await applyClawCloudSnapshot(remote.snapshot);
  localStorage.setItem('clawCloudRevision',String(remote.revision));
  clawAccountMessage('Облачная копия загружена. Версия '+remote.revision+'.',true);
 }catch(error){clawAccountMessage(error.message,true)}
}
async function applyClawCloudSnapshot(snapshot){
 const normalized=ClawMobileData.normalizeSnapshot(snapshot),d=normalized.data,p=normalized.preferences;
 if(Array.isArray(d.photoStory))await photoStoryDB.replaceAll(d.photoStory);
 pets=d.pets;tasks=d.tasks;expenses=d.expenses;history=d.history;feeding=d.feeding;
 checklistPlans=d.checklistPlans;checklistCompletions=d.checklistCompletions;
 taskCompletionHistory=d.taskCompletionHistory||[];monthlyPetReports=d.monthlyPetReports||{};
 if(Object.prototype.hasOwnProperty.call(p,'monthlyExpenseBudget')){
  monthlyExpenseBudget=Math.max(0,Number(p.monthlyExpenseBudget)||0);
  if(monthlyExpenseBudget)ClawMobileStorage.setText('clawMonthlyExpenseBudget',String(monthlyExpenseBudget));else ClawMobileStorage.remove('clawMonthlyExpenseBudget');
 }
 if(typeof p.profileName==='string'){if(p.profileName.trim())ClawMobileStorage.setText('clawProfileName',p.profileName.trim().slice(0,40));else ClawMobileStorage.remove('clawProfileName')}
 if(typeof p.profilePhoto==='string'){if(p.profilePhoto)ClawMobileStorage.setText('clawProfilePhoto',p.profilePhoto);else ClawMobileStorage.remove('clawProfilePhoto')}
 if(typeof p.welcomeSeen==='boolean')ClawMobileStorage.setText('clawWelcomeSeen',p.welcomeSeen?'1':'0');
 if(p.theme==='dark'||p.theme==='light')ClawMobileStorage.setText('clawTheme',p.theme);
 if(p.palette&&Object.prototype.hasOwnProperty.call(paletteNames,p.palette)){ClawMobileStorage.setText('clawPalette',p.palette);document.body.dataset.palette=p.palette}
 if(typeof p.heroPhoto==='string'){if(p.heroPhoto)ClawMobileStorage.setText('clawHeroPhoto',p.heroPhoto);else ClawMobileStorage.remove('clawHeroPhoto')}
 persist();save('clawMonthlyPetReports',monthlyPetReports);save('clawTaskCompletionHistory',taskCompletionHistory);
 document.body.classList.toggle('dark',p.theme==='dark');
 applyHeroPhoto();render();renderProfile();renderThemeSettings();renderPaletteSettings();
}
function openAccountSettings(){navigate('profile');openProfileSection('account')}
async function clawStartPremiumCheckout(plan){
 if(!clawApiBase()){alert('Оплата станет доступна после подключения серверной части и магазина.');return}
 if(!clawAccountToken()){openAccountSettings();clawAccountMessage('Сначала войди в аккаунт, затем вернись к выбору Premium.');return}
 try{
  const result=await clawApiRequest('/billing/create',{method:'POST',body:{plan}});
  if(result.paymentUrl)location.href=result.paymentUrl;
  else throw new Error('Платёжная ссылка не получена.');
 }catch(error){alert(error.message)}
}
async function clawLogout(){
 try{await clawApiRequest('/auth/logout',{method:'POST'})}catch(error){}
 localStorage.removeItem('clawAccountToken');localStorage.removeItem('clawAccountEmail');localStorage.removeItem('clawCloudRevision');
 window.CLAW_PREMIUM_ACTIVE=false;
 if(typeof renderMonthlyReports==='function')renderMonthlyReports();
 if(typeof guideInit==='function'&&$('guidePage')?.classList.contains('active'))guideInit();
 renderAccountPanel();clawAccountMessage('Ты вышла из аккаунта. Локальные данные на устройстве сохранены.');
}

document.addEventListener('DOMContentLoaded',()=>{
 if(clawAccountToken()&&clawApiBase())clawRefreshAccountStatus();
});

async function clawDeleteAccount(){
 if(!confirm('Удалить аккаунт Claw Mobile и облачную копию данных? Это действие нельзя отменить.'))return;
 if(!confirm('Подтверди удаление аккаунта. Локальные данные на этом устройстве останутся, а облачные данные будут удалены.'))return;
 try{
  await clawApiRequest('/auth/delete-account',{method:'POST'});
  localStorage.removeItem('clawAccountToken');localStorage.removeItem('clawAccountEmail');localStorage.removeItem('clawCloudRevision');
  window.CLAW_PREMIUM_ACTIVE=false;
  if(typeof renderMonthlyReports==='function')renderMonthlyReports();
  if(typeof guideInit==='function'&&$('guidePage')?.classList.contains('active'))guideInit();
  renderAccountPanel();
  clawAccountMessage('Аккаунт и облачные данные удалены. Локальные записи на этом устройстве сохранены.');
 }catch(error){clawAccountMessage(error.message,true)}
}
