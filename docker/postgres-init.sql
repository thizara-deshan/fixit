-- Runs once, when the pgdata volume is empty (ARCHITECTURE §1).
CREATE DATABASE fixit_test;
CREATE DATABASE fixit_e2e;
\connect fixit
CREATE EXTENSION IF NOT EXISTS pg_trgm;
\connect fixit_test
CREATE EXTENSION IF NOT EXISTS pg_trgm;
\connect fixit_e2e
CREATE EXTENSION IF NOT EXISTS pg_trgm;
