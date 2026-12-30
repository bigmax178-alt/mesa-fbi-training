import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.57.0';

const url = Deno.env.get('SUPABASE_URL')!;
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const db = createClient(url, serviceKey, { auth: { persistSession: false } });
const authClient = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { auth: { persistSession: false } });
const origins = new Set(['https://bigmax178-alt.github.io', 'http://localhost:8000', 'http://127.0.0.1:8000']);
const fail = (message: string, status = 400) => { throw Object.assign(new Error(message), { status }); };
const nickValid = (s: unknown): s is string => typeof s === 'string' && /^[A-Za-z][A-Za-z0-9_]{2,31}$/.test(s);
const sha = async (s: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))).map(x => x.toString(16).padStart(2, '0')).join('');
const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(18))).map(x => x.toString(16).padStart(2, '0')).join('');
const check = (error: any) => { if (error) fail(error.message, 500); };

Deno.serve(async (req: Request) => {
 const origin = req.headers.get('origin') || '';
 const headers = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': origins.has(origin) ? origin : 'https://bigmax178-alt.github.io', 'Access-Control-Allow-Headers': 'authorization, content-type, apikey', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Vary': 'Origin' };
 if (req.method === 'OPTIONS') return new Response('', { headers });
 try {
  if (req.method !== 'POST') fail('Метод недоступен', 405);
  if (origin && !origins.has(origin)) fail('Источник недоступен', 403);
  const body = await req.json();
  const action = body.action;
  let result: any;
  if (action === 'results') {
   const { data: batch, error: be } = await db.from('batches').select('id,intake_date,title').eq('active', true).maybeSingle(); check(be);
   if (!batch) result = { batch: null, candidates: [] };
   else { const { data, error } = await db.from('applications').select('nickname,decision,rejection_reason').eq('batch_id', batch.id).eq('published', true).in('decision', ['approved', 'rejected']).order('nickname'); check(error); result = { batch, candidates: data }; }
  } else if (action === 'login') {
   if (!nickValid(body.nickname) || typeof body.password !== 'string') fail('Неверный ник или пароль',401);
   const {data:account,error:lookupError}=await db.from('profiles').select('auth_email').eq('nickname',body.nickname).maybeSingle(); check(lookupError);
   if(!account?.auth_email) fail('Неверный ник или пароль',401);
   const {data:login,error:loginError}=await authClient.auth.signInWithPassword({email:account.auth_email,password:body.password});
   if(loginError || !login.session) fail('Неверный ник или пароль',401);
   result={access_token:login.session.access_token,refresh_token:login.session.refresh_token};
  } else if (action === 'activate') {
   if (!nickValid(body.nickname) || typeof body.code !== 'string' || typeof body.password !== 'string' || body.password.length < 10 || body.password.length > 128) fail('Проверь ник, код и пароль (не менее 10 символов)');
   const { data: invite, error } = await db.from('activation_codes').select('*').eq('nickname', body.nickname).eq('code_hash', await sha(body.code.trim())).is('used_at', null).gt('expires_at', new Date().toISOString()).maybeSingle(); check(error);
   if (!invite) fail('Код недействителен или срок его действия истёк', 403);
   const { data: existing } = await db.from('profiles').select('user_id').eq('nickname', body.nickname).maybeSingle(); if (existing) fail('Кабинет уже создан');
   const authEmail=`${crypto.randomUUID()}@mesa-fbi.example.com`;
   const { data: created, error: ce } = await db.auth.admin.createUser({ email: authEmail, password: body.password, email_confirm: true }); check(ce);
   const userId = created.user!.id;
   const { error: pe } = await db.rpc('finalize_mesa_activation',{p_invite:invite.id,p_user:userId,p_email:authEmail});
   if (pe) {
    if (pe.code) await db.auth.admin.deleteUser(userId);
    fail(pe.code==='P0001' ? pe.message : 'Не удалось активировать кабинет',409);
   }
   result = { ok: true };
  } else {
   const jwt = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
   if (!jwt) fail('Войдите в кабинет', 401);
   const { data: auth, error: ae } = await db.auth.getUser(jwt); if (ae || !auth.user) fail('Сессия истекла', 401);
   const userId = auth.user.id;
   const { data: profile, error: pe } = await db.from('profiles').select('*').eq('user_id', userId).single(); check(pe);
   const staff = ['director','developer','deputy'].includes(profile.role);
   if (action.startsWith('admin_') && !staff) fail('Нет доступа к управлению',403);
   if (['complete_lesson','start_exam','submit_exam','request_exam'].includes(action) && profile.role!=='trainee') fail('Только для стажёра',403);
   if (action === 'admin_leadership') {
    if (profile.role!=='director') fail('Действие доступно действующему директору',403);
    const command=body.command;
    const code=['deputy','confirm'].includes(command) ? newCode() : null;
    const {data,error}=await db.rpc('manage_leadership',{
     p_actor:userId,p_action:command,p_nickname:body.nickname??null,
     p_code_hash:code ? await sha(code) : null,p_step:body.step??null
    });
    if(error) fail(error.message,400);
    result={...data,code:command==='deputy'||data?.confirmations===3 ? code : null};
   } else if (action === 'me') {
    const { data: progress, error } = await db.from('lesson_progress').select('lesson_number').eq('user_id', userId); check(error);
    const { data: latest } = await db.from('exam_sessions').select('submitted_at,passed').eq('user_id', userId).not('submitted_at','is',null).order('submitted_at',{ ascending:false }).limit(1).maybeSingle();
    result = { nickname: profile.nickname, role: profile.role, passed_at: profile.passed_at, exam_requested_at: profile.exam_requested_at, lessons: progress?.map(x=>x.lesson_number) || [], retry_at: latest && !latest.passed ? new Date(new Date(latest.submitted_at).getTime()+1800000).toISOString() : null };
   } else if (action === 'complete_lesson') {
    const n = Number(body.lesson); if (!Number.isInteger(n) || n < 1 || n > 12) fail('Неверный урок');
    const { error } = await db.from('lesson_progress').upsert({ user_id:userId, lesson_number:n }, { onConflict:'user_id,lesson_number', ignoreDuplicates:true }); check(error); result={ok:true};
   } else if (action === 'start_exam') {
    const { count, error: countError } = await db.from('lesson_progress').select('*',{count:'exact',head:true}).eq('user_id',userId); check(countError);
    if (count !== 12) fail('Сначала заверши все 12 уроков');
    const { data: previous } = await db.from('exam_sessions').select('*').eq('user_id',userId).order('started_at',{ascending:false}).limit(1).maybeSingle();
    if (previous?.submitted_at && !previous.passed && Date.now()-new Date(previous.submitted_at).getTime()<1800000) fail('Повторная попытка доступна через 30 минут',429);
    let session = previous && !previous.submitted_at && Date.now()-new Date(previous.started_at).getTime()<2700000 ? previous : null;
    if (!session) {
     const { data: bank, error } = await db.from('exam_questions').select('id,lesson_number'); check(error);
     const ids = Array.from({length:12},(_,i)=>{ const group=bank!.filter(q=>q.lesson_number===i+1); if (!group.length) fail('Банк вопросов не готов',500); return group[Math.floor(Math.random()*group.length)].id; });
     const { data, error: se } = await db.from('exam_sessions').insert({user_id:userId,question_ids:ids}).select().single(); check(se); session=data;
    }
    const { data: questions, error: qe } = await db.from('exam_questions').select('id,lesson_number,question,options').in('id',session.question_ids); check(qe);
    result={session_id:session.id,started_at:session.started_at,questions:session.question_ids.map((id:number)=>questions!.find(q=>q.id===id))};
   } else if (action === 'submit_exam') {
    const { data, error } = await db.rpc('finish_exam',{p_user:userId,p_session:body.session_id,p_answers:body.answers}); if(error) fail(error.message,400); result=data;
   } else if (action === 'request_exam') {
    if (!profile.passed_at) fail('Сначала сдай итоговый тест');
    if (!profile.exam_requested_at) {
     const {data:changed,error} = await db.from('profiles').update({exam_requested_at:new Date().toISOString()}).eq('user_id',userId).is('exam_requested_at',null).select('user_id'); check(error);
     if(changed?.length){const { error: ne } = await db.from('notifications').insert({kind:'exam_request',message:`${profile.nickname} готов к экзамену`,profile_id:userId}); check(ne);}
    }
    result={ok:true};
   } else if (action === 'admin_overview') {
    const [b,a,p,n] = await Promise.all([db.from('batches').select('*').order('created_at',{ascending:false}),db.from('applications').select('*').order('created_at',{ascending:false}),db.from('profiles').select('user_id,nickname,role,application_id,passed_at,exam_requested_at').eq('role','trainee'),db.from('notifications').select('*').order('created_at',{ascending:false}).limit(100)]);
    [b,a,p,n].forEach(x=>check(x.error)); result={batches:b.data,applications:a.data,trainees:p.data,notifications:n.data};
   } else if (action === 'admin_new_batch') {
    const date=body.date||new Date().toISOString().slice(0,10); if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) fail('Неверная дата');
    check((await db.from('batches').update({active:false}).eq('active',true)).error);
    const {data,error}=await db.from('batches').insert({intake_date:date,title:String(body.title||'Набор стажёров').slice(0,100),active:true}).select().single(); check(error); result=data;
   } else if (action === 'admin_update_batch') {
    if (!body.id || !/^\d{4}-\d{2}-\d{2}$/.test(body.date)) fail('Неверная дата');
    const {error}=await db.from('batches').update({intake_date:body.date,title:String(body.title||'Набор стажёров').slice(0,100)}).eq('id',body.id); check(error); result={ok:true};
   } else if (action === 'admin_save_application') {
    if (!nickValid(body.nickname)) fail('Игровой ник должен иметь формат Name_Surname');
    const batchId=body.batch_id; if(!batchId) fail('Выбери набор');
    const {data:batch,error:be}=await db.from('batches').select('id').eq('id',batchId).single(); check(be);
    const forumUrl=String(body.forum_url||'').slice(0,500);
    if(forumUrl){try{const u=new URL(forumUrl);if(u.protocol!=='https:'||u.hostname!=='forum.arizona-rp.com')fail('Укажи ссылку на форум Arizona RP');}catch(e){fail('Укажи корректную ссылку на форум Arizona RP');}}
    const payload={ batch_id:batch.id,nickname:body.nickname,application_number:String(body.application_number||'').slice(0,100),forum_url:forumUrl,raw_text:String(body.raw_text||'').slice(0,100000),fields:body.fields||{} };
    const {data,error}=body.id ? await db.from('applications').update(payload).eq('id',body.id).select().single() : await db.from('applications').insert(payload).select().single(); check(error); result=data;
   } else if (action === 'admin_decide') {
    if (!['pending','approved','rejected'].includes(body.decision)) fail('Неверное решение');
    if(!['pending','pass','fail'].includes(body.application_review)||!['pending','pass','fail'].includes(body.biography_review))fail('Неверная отметка проверки');
    if(body.published && body.decision==='pending')fail('Сначала прими решение');
    if (body.decision==='rejected' && !String(body.rejection_reason||'').trim()) fail('Укажи причину отказа');
    const payload={application_review:body.application_review,biography_review:body.biography_review,reconsideration:String(body.reconsideration||''),reviewer:String(body.reviewer||''),decision:body.decision,rejection_reason:String(body.rejection_reason||''),published:!!body.published,updated_at:new Date().toISOString()};
    const {data,error}=await db.from('applications').update(payload).eq('id',body.id).select().single(); check(error); result=data;
   } else if (action === 'admin_invite') {
    const {data:app,error:ae}=await db.from('applications').select('id,nickname,decision').eq('id',body.application_id).single(); check(ae);
    if (app.decision!=='approved') fail('Сначала одобри заявку');
    const {data:existing}=await db.from('profiles').select('user_id').eq('nickname',app.nickname).maybeSingle(); if(existing) fail('Кабинет уже создан');
    const code=newCode();
    check((await db.from('activation_codes').delete().eq('nickname',app.nickname).is('used_at',null)).error);
    const {error}=await db.from('activation_codes').insert({nickname:app.nickname,role:'trainee',application_id:app.id,code_hash:await sha(code),expires_at:new Date(Date.now()+7*86400000).toISOString()}); check(error);
    result={nickname:app.nickname,code,expires_in:'7 дней'};
   } else if (action === 'admin_delete_profile') {
    const {data:target,error:te}=await db.from('profiles').select('role').eq('user_id',body.user_id).single(); check(te);
    if (target.role!=='trainee') fail('Нельзя удалить директора');
    check((await db.auth.admin.deleteUser(body.user_id)).error); result={ok:true};
   } else if (action === 'admin_read_notifications') {
    check((await db.from('notifications').update({read_at:new Date().toISOString()}).is('read_at',null)).error); result={ok:true};
   } else fail('Неизвестное действие',404);
  }
  return new Response(JSON.stringify(result), { headers });
 } catch (error: any) {
  return new Response(JSON.stringify({error:error?.message||'Ошибка сервера'}),{status:error?.status||500,headers});
 }
});
