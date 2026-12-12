-- Validate only new snapshots. Do not rewrite existing manager data.
create function chief_private.valid_day(val jsonb) returns boolean
language plpgsql immutable set search_path='' as $$
declare value text:=val#>>'{}';
begin
  return coalesce(value ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and value::date is not null,false);
exception when datetime_field_overflow or invalid_datetime_format then return false;
end $$;
create function chief_private.valid_text(val jsonb,lim integer,required boolean default false)
returns boolean language sql immutable set search_path='' as $$
  select case when val is null then not required else
    jsonb_typeof(val)='string' and length(val#>>'{}')<=lim and
    (not required or (val#>>'{}') ~ '[^[:space:]]') end
$$;
create function chief_private.validate_dashboard() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  d jsonb:=new.dashboard;
  p jsonb;
  rowdata jsonb;
  idx integer:=0;
  person_count integer;
  collection text;
begin
  if d is null or octet_length(d::text)>1048576 or
     not (d ?& array['people','meetings','tasks']) or
     d-array['people','meetings','tasks','routines','lessons','note'] <> '{}'::jsonb or
     not chief_private.valid_text(d->'note',8000) then raise exception 'Invalid dashboard'; end if;
  for p in select value from jsonb_array_elements(d->'people') loop
    if (jsonb_typeof(p)='object' and p->'id'=to_jsonb(idx)
        and chief_private.valid_text(p->'name',100,true)
        and chief_private.valid_text(p->'role',100,true)
        and chief_private.valid_text(p->'goal',1200)
        and chief_private.valid_text(p->'update',4000)
        and (not p?'source' or p->>'source' in ('manual','slack','preview'))
        and (not p?'updated' or chief_private.valid_day(p->'updated'))
        and p-array['id','name','role','goal','update','source','updated']='{}'::jsonb
    ) is not true then raise exception 'Invalid person'; end if;
    idx:=idx+1;
  end loop;
  person_count:=idx;
  foreach collection in array array['meetings','tasks'] loop
    if (select count(*)<>count(distinct value->>'id') from jsonb_array_elements(d->collection))
      then raise exception 'Invalid identifiers'; end if;
    for rowdata in select value from jsonb_array_elements(d->collection) loop
      if (jsonb_typeof(rowdata)='object' and chief_private.valid_text(rowdata->'id',64,true)
          and jsonb_typeof(rowdata->'person')='number'
          and (rowdata->>'person') ~ '^[0-9]+$'
          and (rowdata->>'person')::integer<person_count
          and chief_private.valid_day(rowdata->'date')
      ) is not true then raise exception 'Invalid reference or date'; end if;
      if collection='tasks' then
        if (chief_private.valid_text(rowdata->'text',500,true)
            and rowdata->>'owner' in ('Report','Me')
            and (not rowdata?'done' or jsonb_typeof(rowdata->'done')='boolean')
            and (not rowdata?'completed' or chief_private.valid_day(rowdata->'completed'))
            and (not rowdata?'meetingId' or exists (
              select from jsonb_array_elements(d->'meetings') m
              where m->'id'=rowdata->'meetingId' and m->'finished'='true'::jsonb))
            and rowdata-array['id','person','text','date','owner','meetingId','done','completed']='{}'::jsonb
        ) is not true then raise exception 'Invalid follow-up'; end if;
      else
        if (rowdata->>'start' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
            and rowdata->'minutes' in ('15'::jsonb,'30'::jsonb,'45'::jsonb,'60'::jsonb)
            and (not rowdata?'repeat' or rowdata->>'repeat' in ('0','7','14'))
            and (rowdata->'brief'='null'::jsonb or chief_private.valid_text(rowdata->'brief',4000))
            and ((coalesce(rowdata->'finished','false'::jsonb)='false'::jsonb
              and not rowdata ?| array['notes','agreement','dateAgreed','owner'])
              or (rowdata->'finished'='true'::jsonb and rowdata->>'owner' in ('Report','Me')
                and chief_private.valid_day(rowdata->'dateAgreed')
                and chief_private.valid_text(rowdata->'notes',8000)
                and chief_private.valid_text(rowdata->'agreement',500,true)
                and chief_private.valid_text(rowdata->'brief',4000,true)))
            and rowdata-array['id','person','date','start','minutes','brief','repeat','finished','owner','dateAgreed','notes','agreement']='{}'::jsonb
        ) is not true then raise exception 'Invalid meeting'; end if;
      end if;
    end loop;
  end loop;
  if d?'routines' then
    if jsonb_typeof(d->'routines')<>'object' or (d->'routines')-array['prep','review']<>'{}'::jsonb
      then raise exception 'Invalid routine'; end if;
    for p in select value from jsonb_each(d->'routines') loop
      if (p#>>'{}' in ('off','on','paused') or chief_private.valid_day(p)) is not true
        then raise exception 'Invalid routine mode'; end if;
    end loop;
  end if;
  if d?'lessons' and (jsonb_typeof(d->'lessons')<>'array'
    or not (d->'lessons' <@ '["blocker","feedback","delegation"]'::jsonb)
    or jsonb_array_length(d->'lessons')>3) then raise exception 'Invalid practice'; end if;
  return new;
end $$;
revoke all on function chief_private.valid_day(jsonb),chief_private.valid_text(jsonb,integer,boolean),
 chief_private.validate_dashboard() from public,anon,authenticated;
create trigger validate_snapshot before insert or update of dashboard on public.manager_spaces
for each row execute function chief_private.validate_dashboard();
