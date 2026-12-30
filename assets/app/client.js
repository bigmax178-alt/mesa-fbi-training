export const SUPABASE_URL = 'https://rwruqtdvqxjaxhginbni.supabase.co';
export const KEY = 'sb_publishable_oSd5AuwJ02Q-lABfUCbngA_706GsIqK';
const STORAGE = 'mesa_academy_session';
let refreshPromise;
const tokenExpiresSoon = token => {
 try { const body=JSON.parse(atob(token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/'))); return body.exp * 1000 < Date.now()+60000; }
 catch { return true; }
};
const readSession = () => { try { return JSON.parse(localStorage.getItem(STORAGE)); } catch { return null; } };
const saveSession = value => { if (value) localStorage.setItem(STORAGE,JSON.stringify(value)); else localStorage.removeItem(STORAGE); };
async function refreshSession(session) {
 if(!session?.refresh_token) return null;
 if(!refreshPromise) refreshPromise=(async()=>{
  const response=await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`,{method:'POST',headers:{apikey:KEY,'content-type':'application/json'},body:JSON.stringify({refresh_token:session.refresh_token})});
  if(!response.ok){saveSession(null);return null;}
  const data=await response.json();const next={access_token:data.access_token,refresh_token:data.refresh_token};saveSession(next);return next;
 })().finally(()=>{refreshPromise=null;});
 return refreshPromise;
}
export const supabase={auth:{
 async getSession(){let session=readSession();if(session?.access_token && tokenExpiresSoon(session.access_token))session=await refreshSession(session);return {data:{session}};},
 async setSession(tokens){if(!tokens?.access_token||!tokens?.refresh_token)return {error:new Error('Сессия недействительна')};saveSession({access_token:tokens.access_token,refresh_token:tokens.refresh_token});return {error:null};},
 async signOut(){saveSession(null);return {error:null};}
}};
export const api = async (action, data = {}) => {
 const { data: { session } } = await supabase.auth.getSession();
 const response = await fetch(`${SUPABASE_URL}/functions/v1/mesa-academy`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', apikey: KEY, ...(session ? { authorization: `Bearer ${session.access_token}` } : {}) },
  body: JSON.stringify({ action, ...data })
 });
 const result = await response.json();
 if (!response.ok) throw new Error(result.error || 'Не удалось выполнить действие');
 return result;
};
window.mesaCompleteLesson = async lesson => {
 try {
  const { data: { session } } = await supabase.auth.getSession();
  if (session) await api('complete_lesson', { lesson });
 } catch (error) { console.warn('Прогресс не сохранён:', error.message); }
};
