-- Local development only. Supabase provides the real table on its servers.
-- This stub lets us test the foreign key without implementing authentication.
CREATE SCHEMA auth;
CREATE TABLE auth.users (id uuid PRIMARY KEY);
INSERT INTO auth.users VALUES ('00000000-0000-4000-8000-000000000001');
