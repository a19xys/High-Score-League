-- Issuing build, not the client which later resumes delivery. Historical grants stay untouched.
alter table hsl_attempt.sessions add column client_version text;
alter table hsl_attempt.sessions add constraint session_client
  check (client_version ~ '^[0-9]+[.][0-9]+[.][0-9]+$');
-- Review indicators only. Reasons remain private.
grant select (submission_id, kind, seq) on hsl_attempt.actions to service_role;
