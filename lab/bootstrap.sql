-- Disposable local PostgreSQL only. Supply platform dependencies of historical DDL.
begin;
create schema extensions;
create schema storage;
grant usage on schema auth to authenticated,anon,service_role;
create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
create table storage.objects(id uuid,bucket_id text,name text,owner uuid,owner_id text);
create publication supabase_realtime;
