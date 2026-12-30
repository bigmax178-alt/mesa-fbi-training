import { api, supabase } from './client.js';
import { fields, parseApplication } from './parser.js';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const val = s => $(s).value.trim();
const status = (message, error = false) => { const box=$('#status'); box.textContent=message; box.className=`status${error?' error':''}`; box.hidden=false; box.scrollIntoView({block:'nearest'}); };
const run = async fn => { try { await fn(); } catch(e) { status(e.message,true); } };
let me, overview, parsed, selectedId, selectedBatchId;
const staffLabels={director:'Директор',deputy:'Заместитель директора',developer:'Разработчик'};


async function refresh() {
 const {data:{session}}=await supabase.auth.getSession();
 if (!session) { me=null; $('#auth').hidden=false; $('#trainee').hidden=true; $('#director').hidden=true; $('#logout').hidden=true; return; }
 me=await api('me'); $('#auth').hidden=true; $('#logout').hidden=false;
 const staff=Object.hasOwn(staffLabels,me.role);
 $('#trainee').hidden=staff; $('#director').hidden=!staff;
 if(staff) await showDirector();
 else if(me.role==='trainee') showTrainee();
 else $('#trainee').innerHTML='<div class="card"><h2>Пост передан</h2><p>Кабинет директора теперь доступен преемнику.</p></div>';
}

$('#login').onclick=()=>run(async()=>{
 const nickname=val('#login-nick'); if(!/^[A-Za-z][A-Za-z0-9_]{2,31}$/.test(nickname)) throw Error('Проверь игровой ник');
 const tokens=await api('login',{nickname,password:$('#login-password').value});
 const {error}=await supabase.auth.setSession(tokens);if(error) throw Error('Не удалось начать сессию');
 const profile=await api('me'); if(profile.nickname!==nickname) {await supabase.auth.signOut();throw Error('Ник нужно вводить в точности как при регистрации');}
 $('#status').hidden=true; await refresh();
});
$('#activate').onclick=()=>run(async()=>{
 const nickname=val('#activate-nick');
 await api('activate',{nickname,code:val('#activate-code'),password:$('#activate-password').value});
 status('Кабинет создан. Теперь войдите с вашим ником и паролем.');
 $('#login-nick').value=nickname; $('#login-password').value='';
});
$('#logout').onclick=()=>run(async()=>{await supabase.auth.signOut();await refresh();});

function showTrainee() {
 const done=new Set(me.lessons);
 const retry=me.retry_at && new Date(me.retry_at).getTime()>Date.now();
 $('#trainee').innerHTML=`<div class="card"><div class="eyebrow">ЛИЧНОЕ ДЕЛО / ${esc(me.nickname)}</div><h2>Подготовка стажёра</h2><p>Пройдено уроков: <strong>${done.size} из 12</strong>. ${me.passed_at?'Итоговый тест сдан.':'Для доступа к тесту заверши каждый урок и его вопросы.'}</p><a class="button primary" href="index.html">${done.size===12?'Повторить обучение':'Продолжить обучение'}</a>${done.size===12?'<button id="start-exam">Итоговый тест · 12 вопросов</button>':''}${me.passed_at?`<p><button id="request-exam" class="primary">${me.exam_requested_at?'Заявка на экзамен отправлена · отправить ещё раз':'Записаться на экзамен'}</button></p>`:''}${retry?`<p class="status">Повторный тест доступен после ${esc(new Date(me.retry_at).toLocaleString('ru-RU'))}. Рекомендуем ещё раз прослушать уроки.</p>`:''}</div><div id="exam-zone"></div>`;
 $('#start-exam')?.addEventListener('click',()=>run(startExam));
 $('#request-exam')?.addEventListener('click',()=>run(async()=>{await api('request_exam');status('Директор получил отметку о готовности к экзамену.');await refresh();}));
}

async function startExam() {
 const exam=await api('start_exam'); const box=$('#exam-zone');
 box.innerHTML=`<div class="card"><div class="eyebrow">ИТОГОВЫЙ ТЕСТ</div><h2>12 вопросов · проходной балл 7</h2><p class="muted">После отправки всех ответов результат сохранится в кабинете.</p><form id="exam-form">${exam.questions.map((q,i)=>`<div class="question"><strong>${i+1}. ${esc(q.question)}</strong>${q.options.map((option,j)=>`<label><input type="radio" name="q${i}" value="${j}" required>${esc(option)}</label>`).join('')}</div>`).join('')}<button class="primary" type="submit">Завершить тест</button></form></div>`;
 $('#exam-form').onsubmit=e=>{e.preventDefault();run(async()=>{
  const answers=exam.questions.map((_,i)=>{const el=document.querySelector(`input[name="q${i}"]:checked`);return el?Number(el.value):null;});
  if(answers.includes(null)) throw Error('Ответь на все вопросы');
  const result=await api('submit_exam',{session_id:exam.session_id,answers});
  box.innerHTML=`<div class="card"><div class="eyebrow">РЕЗУЛЬТАТ</div><h2>${result.score} из 12 · ${result.passed?'Сдано':'Не сдано'}</h2>${result.passed?'<p>Теперь можно записаться на экзамен к директору.</p>':'<p>Повтори уроки и вернись к тесту через 30 минут.</p>'}${result.review.map((x,i)=>`<div class="item"><strong>${i+1}. ${esc(x.question)}</strong><p>${x.selected===x.correct?'Верно':'Ошибка'} · ${esc(x.explanation)}</p></div>`).join('')}</div>`;
  me=await api('me');
  const controls=document.createElement('p');controls.innerHTML='<button id="back-cabinet">Вернуться в кабинет</button>';box.append(controls);$('#back-cabinet').onclick=()=>showTrainee();
 });};
 box.scrollIntoView({behavior:'smooth'});
}

async function showDirector() {
 overview=await api('admin_overview'); const active=overview.batches.find(x=>x.active);
 if(!overview.batches.some(x=>x.id===selectedBatchId)) selectedBatchId=active?.id;
 const chosen=overview.batches.find(x=>x.id===selectedBatchId)||active;
 const unread=overview.notifications.filter(x=>!x.read_at);
 $('#director').innerHTML=`<div class="card"><div class="eyebrow">${esc(staffLabels[me.role])} · ${esc(me.nickname)}</div><h2>Управление набором <span class="badge">🔔 ${unread.length}</span></h2><div class="grid two"><div><p>Текущий публичный набор: <strong>${active?esc(active.title)+' · '+esc(active.intake_date):'не создан'}</strong></p><button id="copy-results-link">Скопировать ссылку на результаты</button><label>Набор для работы<select id="batch-select">${overview.batches.map(x=>`<option value="${esc(x.id)}" ${x.id===chosen?.id?'selected':''}>${esc(x.title)} · ${esc(x.intake_date)}${x.active?' · текущий':''}</option>`).join('')}</select></label><button id="new-batch">Начать заполнение нового набора</button><button id="resume-batch" ${chosen?'':'disabled'}>Дозаполнить выбранный набор</button></div><div><label>Дата набора<input id="batch-date" type="date" value="${esc(chosen?.intake_date||new Date().toISOString().slice(0,10))}"></label><label>Название<input id="batch-title" value="${esc(chosen?.title||'Набор стажёров')}"></label><button id="save-batch" ${chosen?'':'disabled'}>Сохранить дату и название</button></div></div></div><div class="card"><h2>Уведомления</h2>${overview.notifications.length?overview.notifications.map(x=>`<div class="item">${x.read_at?'':'● '}${esc(x.message)} <small class="muted">${esc(new Date(x.created_at).toLocaleString('ru-RU'))}</small></div>`).join(''):'<p class="muted">Новых уведомлений нет.</p>'}<button id="read-notifications">Отметить прочитанными</button></div><div class="card" id="application-form"><h2>Заявка с форума</h2><p class="muted">Вставь весь текст заявки. Проверь извлечённые данные и ник перед сохранением.</p><textarea id="raw-application" placeholder="Скопируй сюда таблицу заявки целиком"></textarea><button id="parse-application">Разобрать заявку</button><div id="parse-preview" hidden></div></div><div class="card"><h2>Заявки: ${esc(chosen?.title||'набор не выбран')}</h2><div id="applications-list">${chosen?overview.applications.filter(x=>x.batch_id===chosen.id).map(x=>`<div class="item"><strong>${esc(x.nickname)}</strong> <span class="badge ${esc(x.decision)}">${x.decision==='approved'?'Зачислен':x.decision==='rejected'?'Отказ':'На проверке'}</span><p>${esc(x.application_number||'Без номера')} · ${x.published?'Опубликовано':'Не опубликовано'}</p><button data-edit="${esc(x.id)}">Открыть дело</button></div>`).join('')||'<p class="muted">Заявок пока нет.</p>':'<p class="muted">Создай первый набор.</p>'}</div></div><div id="application-detail"></div><div class="card"><h2>Стажёры</h2>${overview.trainees.map(x=>`<div class="item"><strong>${esc(x.nickname)}</strong><p>${x.passed_at?'Тест сдан':'Тест не сдан'} · ${x.exam_requested_at?'Готов к экзамену':'Записи нет'}</p><button class="danger" data-delete="${esc(x.user_id)}">Удалить профиль</button></div>`).join('')||'<p class="muted">Профилей пока нет.</p>'}</div>`;
 if(me.role==='director') {
  const leadership=document.createElement('section');
  leadership.id='leadership';
  leadership.className='card';
  $('#director').prepend(leadership);
  await renderLeadership();
 }
 $('#copy-results-link').onclick=()=>run(async()=>{
  const url=new URL('results/',window.location.href).href;
  try {
   await navigator.clipboard.writeText(url);
   status('Ссылка на результаты скопирована.');
  } catch {
   window.prompt('Скопируй ссылку на результаты',url);
  }
 });
 $('#batch-select').onchange=e=>{selectedBatchId=e.target.value;showDirector();};
 $('#new-batch').onclick=()=>run(async()=>{if(!confirm('Новый набор заменит текущий на публичной странице. Старые данные останутся в архиве. Продолжить?'))return;const batch=await api('admin_new_batch',{date:new Date().toISOString().slice(0,10),title:'Набор стажёров'});selectedBatchId=batch.id;await showDirector();});
 $('#resume-batch').onclick=()=>$('#application-form').scrollIntoView({behavior:'smooth'});
 $('#save-batch').onclick=()=>run(async()=>{await api('admin_update_batch',{id:chosen.id,date:val('#batch-date'),title:val('#batch-title')});status('Набор обновлён.');await showDirector();});
 $('#read-notifications').onclick=()=>run(async()=>{await api('admin_read_notifications');await showDirector();});
 $('#parse-application').onclick=()=>{parsed=parseApplication($('#raw-application').value);selectedId=null;renderPreview();};
 document.querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>openApplication(b.dataset.edit));
 document.querySelectorAll('[data-delete]').forEach(b=>b.onclick=()=>run(async()=>{const target=overview.trainees.find(x=>x.user_id===b.dataset.delete);if(!confirm(`Удалить кабинет ${target.nickname} и его прогресс без возможности восстановления?`))return;await api('admin_delete_profile',{user_id:b.dataset.delete});status('Профиль удалён.');await showDirector();}));
}

async function renderLeadership(invitation) {
 const command=(command,params={})=>api('admin_leadership',{command,...params});
 const {transfer,deputies}=await command('status');
 const box=$('#leadership');
 box.innerHTML=`<h2>Руководство</h2>
  <p>Заместители: ${deputies.length ? deputies.map(esc).join(', ') : 'пока нет'}</p>
  <form id="deputy-form"><label>Игровой ник заместителя <input name="nickname" required autocomplete="off" autocapitalize="off"></label>
  <button>Пригласить заместителя</button></form>
  <h3>Передать пост директора</h3>
  ${transfer ? `<p>Преемник: <strong>${esc(transfer.successor)}</strong></p>
    ${transfer.confirmations===3 ? '<p>Ожидаем активацию. Пост перейдёт, когда преемник задаст пароль при первом входе.</p>' :
     `<button id="transfer-confirm" class="danger" disabled>Подтвердить передачу · ${transfer.confirmations+1} из 3</button>
     <p id="transfer-wait" class="muted">Подожди 5 секунд перед подтверждением.</p>`}
    <button id="transfer-cancel">Отменить передачу</button>` :
   `<p>Укажи игровой ник преемника без кабинета. После трёх подтверждений передай ему код первого входа.</p>
   <form id="transfer-form"><label>Игровой ник преемника <input name="nickname" required autocomplete="off" autocapitalize="off"></label>
   <button class="danger">Начать передачу</button></form>`}
  ${invitation ? `<p class="status">Передай лично игроку <strong>${esc(invitation.nickname)}</strong> код первого входа <code>${esc(invitation.code)}</code>. Срок действия — 7 дней.</p>` : ''}`;
 const bindForm=(id,callback)=>{
  const form=$(id);
  if(!form)return;
  form.onsubmit=event=>{
   event.preventDefault();
   const button=form.querySelector('button');
   button.disabled=true;
   run(async()=>{try{await callback(form.elements.nickname.value.trim());}finally{button.disabled=false;}});
  };
 };
 bindForm('#deputy-form',async nickname=>{
  const {code}=await command('deputy',{nickname});
  await renderLeadership({nickname,code});
 });
 bindForm('#transfer-form',async nickname=>{
  await command('begin',{nickname});
  await renderLeadership();
 });
 const confirmButton=$('#transfer-confirm');
 if(confirmButton){
  const wait=$('#transfer-wait');
  setTimeout(()=>{confirmButton.disabled=false;wait.hidden=true;},5000);
  confirmButton.onclick=()=>run(async()=>{
   confirmButton.disabled=true;
   try{
    const {code}=await command('confirm',{nickname:transfer.id,step:transfer.confirmations});
    await renderLeadership(code ? {nickname:transfer.successor,code} : undefined);
   }finally{confirmButton.disabled=false;}
  });
 }
 const cancel=$('#transfer-cancel');
 if(cancel)cancel.onclick=()=>run(async()=>{await command('cancel');await renderLeadership();});
}

function renderPreview(app) {
 const target=$('#parse-preview');target.hidden=false;
 const data=parsed?.values||{};
 target.innerHTML=`<h2>Разобранные данные</h2><div class="grid">${fields.map(([key,label])=>`<div class="field"><b>${esc(label)}</b><p>${esc(data[key]||'Не найдено')}</p></div>`).join('')}</div><p class="muted">Не найдено полей: ${parsed?.missing.length??0}. Проверь даты, ссылки и документы вручную.</p><div class="grid"><label>Игровой ник<input id="app-nick" placeholder="Name_Surname" value="${esc(app?.nickname||'')}"></label><label>Номер заявки<input id="app-number" value="${esc(app?.application_number||'')}"></label><label>Ссылка на форум<input id="app-forum" type="url" value="${esc(app?.forum_url||'')}"></label></div><button class="primary" id="save-application">Сохранить заявку</button>`;
 $('#save-application').onclick=()=>run(async()=>{const saved=await api('admin_save_application',{id:selectedId,batch_id:selectedBatchId,nickname:val('#app-nick'),application_number:val('#app-number'),forum_url:val('#app-forum'),raw_text:$('#raw-application').value,fields:data});status(`Заявка ${saved.nickname} сохранена.`);await showDirector();openApplication(saved.id);});
}

function openApplication(id) {
 const app=overview.applications.find(x=>x.id===id);if(!app)return;selectedId=id;
 const target=$('#application-detail');
 target.innerHTML=`<div class="card"><div class="eyebrow">ЛИЧНОЕ ДЕЛО</div><h2>${esc(app.nickname)}</h2><p>${esc(app.application_number||'Без номера')} · ${app.forum_url?`<a href="${esc(app.forum_url)}" target="_blank" rel="noopener noreferrer">Заявка на форуме</a>`:''}</p><div class="grid">${fields.map(([key,label])=>`<div class="field"><b>${esc(label)}</b><p>${esc(app.fields?.[key]||'Не найдено')}</p></div>`).join('')}</div><details><summary>Исходный текст заявки</summary><pre class="field">${esc(app.raw_text)}</pre></details><div class="grid"><label>Заявка<select id="review-app">${options(app.application_review)}</select></label><label>Биография<select id="review-bio">${options(app.biography_review)}</select></label><label>Пересмотр<input id="reconsideration" value="${esc(app.reconsideration)}"></label><label>Проверяющий<input id="reviewer" value="${esc(app.reviewer)}"></label><label>Решение<select id="decision"><option value="pending" ${app.decision==='pending'?'selected':''}>На проверке</option><option value="approved" ${app.decision==='approved'?'selected':''}>Зачислить</option><option value="rejected" ${app.decision==='rejected'?'selected':''}>Отказать</option></select></label><label>Причина отказа<textarea id="reason">${esc(app.rejection_reason)}</textarea></label><label><input id="published" type="checkbox" style="display:inline;width:auto" ${app.published?'checked':''}> Опубликовать решение</label></div><button class="primary" id="save-decision">Сохранить решение</button>${app.decision==='approved'?'<button id="invite-trainee">Создать код доступа стажёру</button>':''}<div id="invite-result"></div></div>`;
 $('#save-decision').onclick=()=>run(async()=>{await api('admin_decide',{id:app.id,application_review:val('#review-app'),biography_review:val('#review-bio'),reconsideration:val('#reconsideration'),reviewer:val('#reviewer'),decision:val('#decision'),rejection_reason:val('#reason'),published:$('#published').checked});status('Решение сохранено.');await showDirector();openApplication(id);});
 $('#invite-trainee')?.addEventListener('click',()=>run(async()=>{const result=await api('admin_invite',{application_id:app.id});$('#invite-result').innerHTML=`<div class="status"><strong>Передай стажёру лично:</strong><br>Ник: ${esc(result.nickname)}<br>Одноразовый код: <code>${esc(result.code)}</code><br>Срок действия: ${esc(result.expires_in)}. После ухода с этой страницы код не показывается повторно.</div>`;}));
 target.scrollIntoView({behavior:'smooth'});
}
const options=current=>[['pending','Не проверено'],['pass','Соответствует'],['fail','Не соответствует']].map(([value,label])=>`<option value="${value}" ${current===value?'selected':''}>${label}</option>`).join('');

run(refresh);
