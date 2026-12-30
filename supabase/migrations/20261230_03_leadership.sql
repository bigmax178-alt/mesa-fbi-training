alter table public.profiles drop constraint profiles_role_check;
alter table public.profiles add check (role in ('director','developer','deputy','former_director','trainee'));
alter table public.activation_codes drop constraint activation_codes_role_check;
alter table public.activation_codes add check (role in ('director','developer','deputy','trainee'));

update public.profiles set role='developer' where nickname='Developer_Mesa' and role='director';
update public.activation_codes set role='developer' where nickname='Developer_Mesa' and role='director';
update public.profiles set nickname='Vasily_Margelov' where nickname='Director_Mesa' and role='director';
update public.activation_codes set nickname='Vasily_Margelov' where nickname='Director_Mesa' and role='director';
create unique index one_director on public.profiles(role) where role='director';

create table public.director_transfers (
 id uuid primary key default gen_random_uuid(),
 director_id uuid not null references public.profiles(user_id),
 successor text not null,
 confirmations int not null default 0 check (confirmations between 0 and 3),
 next_at timestamptz not null default (now()+interval '5 seconds'),
 invite_id uuid unique references public.activation_codes(id) on delete set null,
 finished_at timestamptz,
 cancelled_at timestamptz
);
create unique index one_pending_director_transfer on public.director_transfers ((true))
 where finished_at is null and cancelled_at is null;
alter table public.director_transfers enable row level security;
revoke all on public.director_transfers from anon, authenticated;

create function public.manage_leadership(
 p_actor uuid, p_action text, p_nickname text, p_code_hash text, p_step int
) returns jsonb language plpgsql set search_path='' as $$
declare
 v_role text;
 v_transfer public.director_transfers%rowtype;
 v_invite uuid;
 v_now timestamptz;
begin
 perform pg_advisory_xact_lock(885121);
 v_now := clock_timestamp();
 select role into v_role from public.profiles where user_id=p_actor;
 if v_role is distinct from 'director' then raise exception 'Действие доступно действующему директору'; end if;
 select * into v_transfer from public.director_transfers
 where director_id=p_actor and finished_at is null and cancelled_at is null;
 if p_action='status' then
  return jsonb_build_object('transfer',case when v_transfer.id is null then null else to_jsonb(v_transfer)-'invite_id' end,
   'deputies',coalesce((select jsonb_agg(nickname order by nickname) from public.profiles where role='deputy'),'[]'::jsonb));
 end if;
 if p_action='cancel' then
  if v_transfer.id is not null then
   update public.director_transfers set cancelled_at=v_now where id=v_transfer.id;
   update public.activation_codes set expires_at=v_now where id=v_transfer.invite_id and used_at is null;
  end if;
  return '{}'::jsonb;
 end if;
 if p_action in ('begin','deputy') then
  if p_nickname is null or p_nickname !~ '^[A-Za-z][A-Za-z0-9_]{2,31}$' then raise exception 'Проверь игровой ник'; end if;
  if exists(select 1 from public.profiles where lower(nickname)=lower(p_nickname))
    or exists(select 1 from public.activation_codes where lower(nickname)=lower(p_nickname) and used_at is null and expires_at>v_now)
    or lower(v_transfer.successor)=lower(p_nickname) then
   raise exception 'У этого ника уже есть кабинет или приглашение';
  end if;
  if p_action='begin' then
   if v_transfer.id is not null then raise exception 'Сначала отмени текущую передачу'; end if;
   insert into public.director_transfers(director_id,successor,next_at)
   values(p_actor,p_nickname,v_now+interval '5 seconds') returning * into v_transfer;
   return to_jsonb(v_transfer)-'invite_id';
  end if;
  insert into public.activation_codes(nickname,role,code_hash,expires_at)
  values(p_nickname,'deputy',p_code_hash,v_now+interval '7 days');
  return '{}'::jsonb;
 end if;
 if p_action='confirm' then
  if v_transfer.id is null or v_transfer.confirmations=3 then raise exception 'Нет передачи для подтверждения'; end if;
  if p_nickname is distinct from v_transfer.id::text or p_step is distinct from v_transfer.confirmations then raise exception 'Обнови страницу передачи'; end if;
  if v_now<v_transfer.next_at then raise exception 'Подожди не менее пяти секунд'; end if;
  if v_transfer.confirmations=2 then
   insert into public.activation_codes(nickname,role,code_hash,expires_at)
   values(v_transfer.successor,'director',p_code_hash,v_now+interval '7 days') returning id into v_invite;
  end if;
  update public.director_transfers set confirmations=confirmations+1,next_at=v_now+interval '5 seconds',invite_id=v_invite
   where id=v_transfer.id returning * into v_transfer;
  return to_jsonb(v_transfer)-'invite_id';
 end if;
 raise exception 'Неизвестное действие';
end $$;

create function public.finalize_mesa_activation(p_invite uuid,p_user uuid,p_email text)
returns void language plpgsql set search_path='' as $$
declare
 v_invite public.activation_codes%rowtype;
 v_transfer public.director_transfers%rowtype;
begin
 perform pg_advisory_xact_lock(885121);
 select * into v_invite from public.activation_codes
 where id=p_invite and used_at is null and expires_at>clock_timestamp() for update;
 if not found then raise exception 'Код недействителен или срок его действия истёк'; end if;
 if v_invite.role='director' then
  select * into v_transfer from public.director_transfers where invite_id=p_invite;
  if found then
   if v_transfer.cancelled_at is not null or v_transfer.finished_at is not null or v_transfer.confirmations<>3
     or v_transfer.successor<>v_invite.nickname then raise exception 'Передача недоступна'; end if;
   update public.profiles set role='former_director' where user_id=v_transfer.director_id and role='director';
   if not found then raise exception 'Передача недоступна'; end if;
   update public.director_transfers set finished_at=clock_timestamp() where id=v_transfer.id;
  elsif v_invite.nickname<>'Vasily_Margelov' then
   raise exception 'Приглашение директора недействительно';
  end if;
 end if;
 insert into public.profiles(user_id,nickname,auth_email,role,application_id)
 values(p_user,v_invite.nickname,p_email,v_invite.role,v_invite.application_id);
 update public.activation_codes set used_at=clock_timestamp() where id=p_invite;
end $$;

revoke all on function public.manage_leadership(uuid,text,text,text,int) from public,anon,authenticated;
revoke all on function public.finalize_mesa_activation(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.manage_leadership(uuid,text,text,text,int) to service_role;
grant execute on function public.finalize_mesa_activation(uuid,uuid,text) to service_role;
