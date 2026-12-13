-- Minimal pgmq contract for PGlite and disposable PostgreSQL without extensions.
-- Production uses the managed extension. Only UUID pointers go on the queue.
create schema pgmq;
create table pgmq.messages(
  queue text, msg_id bigserial primary key, read_ct int not null default 0,
  vt timestamptz not null default clock_timestamp(), message jsonb not null
);
create function pgmq.create(text) returns void language sql as 'select';
create function pgmq.send(text,jsonb) returns bigint language sql as $$
  insert into pgmq.messages(queue,message) values($1,$2) returning msg_id
$$;
create function pgmq.read(text,int,int) returns setof pgmq.messages language sql as $$
  update pgmq.messages set read_ct=read_ct+1,vt=clock_timestamp()+$2*interval '1 second'
  where msg_id in (select msg_id from pgmq.messages where queue=$1 and vt<=clock_timestamp()
    order by msg_id limit $3 for update skip locked)
  returning *
$$;
create function pgmq.delete(text,bigint) returns boolean language sql as $$
  with d as (delete from pgmq.messages where queue=$1 and msg_id=$2 returning 1)
    select exists(select from d)
$$;
