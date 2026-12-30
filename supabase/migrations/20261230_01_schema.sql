create extension if not exists pgcrypto;

create table public.batches (
 id uuid primary key default gen_random_uuid(),
 intake_date date not null default current_date,
 title text not null default 'Набор стажёров',
 active boolean not null default false,
 created_at timestamptz not null default now()
);
create unique index one_active_batch on public.batches(active) where active;

create table public.applications (
 id uuid primary key default gen_random_uuid(),
 batch_id uuid not null references public.batches(id) on delete cascade,
 nickname text not null check (nickname ~ '^[A-Za-z][A-Za-z0-9_]{2,31}$'),
 application_number text,
 forum_url text,
 raw_text text not null default '',
 fields jsonb not null default '{}'::jsonb,
 application_review text not null default 'pending' check (application_review in ('pending','pass','fail')),
 biography_review text not null default 'pending' check (biography_review in ('pending','pass','fail')),
 reconsideration text not null default '',
 reviewer text not null default '',
 decision text not null default 'pending' check (decision in ('pending','approved','rejected')),
 rejection_reason text not null default '',
 published boolean not null default false,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(batch_id,nickname)
);

create table public.profiles (
 user_id uuid primary key references auth.users(id) on delete cascade,
 nickname text not null unique check (nickname ~ '^[A-Za-z][A-Za-z0-9_]{2,31}$'),
 auth_email text unique,
 role text not null check (role in ('director','trainee')),
 application_id uuid unique references public.applications(id) on delete set null,
 passed_at timestamptz,
 exam_requested_at timestamptz,
 created_at timestamptz not null default now()
);

create table public.activation_codes (
 id uuid primary key default gen_random_uuid(),
 nickname text not null,
 role text not null check (role in ('director','trainee')),
 application_id uuid references public.applications(id) on delete cascade,
 code_hash text not null unique,
 expires_at timestamptz not null,
 used_at timestamptz,
 created_at timestamptz not null default now()
);

create table public.lesson_progress (
 user_id uuid not null references public.profiles(user_id) on delete cascade,
 lesson_number integer not null check (lesson_number between 1 and 12),
 completed_at timestamptz not null default now(),
 primary key(user_id,lesson_number)
);

create table public.exam_questions (
 id integer generated always as identity primary key,
 lesson_number integer not null check (lesson_number between 1 and 12),
 question text not null,
 options jsonb not null,
 correct_index integer not null,
 explanation text not null
);

create table public.exam_sessions (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references public.profiles(user_id) on delete cascade,
 question_ids integer[] not null,
 started_at timestamptz not null default now(),
 submitted_at timestamptz,
 score integer,
 passed boolean
);
create index exam_sessions_user_idx on public.exam_sessions(user_id,started_at desc);

create table public.notifications (
 id uuid primary key default gen_random_uuid(),
 kind text not null,
 message text not null,
 profile_id uuid references public.profiles(user_id) on delete cascade,
 read_at timestamptz,
 created_at timestamptz not null default now()
);

alter table public.batches enable row level security;
alter table public.applications enable row level security;
alter table public.profiles enable row level security;
alter table public.activation_codes enable row level security;
alter table public.lesson_progress enable row level security;
alter table public.exam_questions enable row level security;
alter table public.exam_sessions enable row level security;
alter table public.notifications enable row level security;

create or replace function public.finish_exam(p_user uuid,p_session uuid,p_answers jsonb)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare v_profile public.profiles%rowtype; v_session public.exam_sessions%rowtype;
 v_index integer; v_score integer := 0; v_question public.exam_questions%rowtype;
 v_review jsonb := '[]'::jsonb; v_answer integer; v_cooldown timestamptz;
begin
 select * into v_profile from public.profiles where user_id=p_user for update;
 if not found or v_profile.role <> 'trainee' then raise exception 'Недоступно'; end if;
 select * into v_session from public.exam_sessions where id=p_session and user_id=p_user for update;
 if not found or v_session.submitted_at is not null then raise exception 'Попытка недоступна'; end if;
 if v_session.started_at < now()-interval '45 minutes' then raise exception 'Время теста истекло'; end if;
 if jsonb_typeof(p_answers) <> 'array' or jsonb_array_length(p_answers) <> 12 then raise exception 'Ответьте на все 12 вопросов'; end if;
 for v_index in 1..12 loop
   select * into v_question from public.exam_questions where id=v_session.question_ids[v_index];
   if jsonb_typeof(p_answers->(v_index-1)) <> 'number' then raise exception 'Неверный формат ответа'; end if;
   v_answer := (p_answers->>(v_index-1))::integer;
   if v_answer < 0 or v_answer >= jsonb_array_length(v_question.options) then raise exception 'Неверный вариант ответа'; end if;
   if v_answer=v_question.correct_index then v_score:=v_score+1; end if;
   v_review:=v_review||jsonb_build_array(jsonb_build_object('question',v_question.question,'selected',v_answer,'correct',v_question.correct_index,'explanation',v_question.explanation));
 end loop;
 update public.exam_sessions set submitted_at=now(),score=v_score,passed=(v_score>=7) where id=p_session;
 if v_score>=7 then update public.profiles set passed_at=coalesce(passed_at,now()) where user_id=p_user;
 else v_cooldown:=now()+interval '30 minutes'; end if;
 return jsonb_build_object('score',v_score,'passed',v_score>=7,'review',v_review,'retry_at',v_cooldown);
end $$;
revoke all on function public.finish_exam(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.finish_exam(uuid,uuid,jsonb) to service_role;
