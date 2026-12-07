BEGIN;
CREATE SCHEMA IF NOT EXISTS binhe;
REVOKE ALL ON SCHEMA binhe FROM PUBLIC;
CREATE TABLE IF NOT EXISTS binhe.homes (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  address text NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS binhe.accounts (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  openid text NOT NULL UNIQUE,
  role text NOT NULL CHECK (role IN ('resident', 'office', 'worker')),
  home_id integer REFERENCES binhe.homes,
  name text NOT NULL,
  phone text,
  active boolean NOT NULL DEFAULT true,
  CHECK ((role = 'resident') = (home_id IS NOT NULL))
);
CREATE TABLE IF NOT EXISTS binhe.invites (
  code_hash text PRIMARY KEY,
  role text NOT NULL CHECK (role IN ('resident', 'office', 'worker')),
  home_id integer REFERENCES binhe.homes,
  expires_at timestamptz NOT NULL,
  uses_left integer NOT NULL CHECK (uses_left >= 0),
  CHECK ((role = 'resident') = (home_id IS NOT NULL)),
  CHECK (role = 'resident' OR uses_left <= 1)
);
CREATE TABLE IF NOT EXISTS binhe.repairs (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  owner_id integer NOT NULL REFERENCES binhe.accounts,
  worker_id integer REFERENCES binhe.accounts,
  state text NOT NULL CHECK (state IN ('waiting', 'assigned', 'working', 'repaired', 'closed')),
  place text NOT NULL,
  body text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((state = 'waiting') = (worker_id IS NULL))
);
CREATE INDEX IF NOT EXISTS repairs_resident ON binhe.repairs(owner_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS repairs_worker ON binhe.repairs(worker_id, updated_at DESC);
CREATE TABLE IF NOT EXISTS binhe.repair_events (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  repair_id integer NOT NULL REFERENCES binhe.repairs,
  actor_id integer NOT NULL REFERENCES binhe.accounts,
  previous_state text,
  next_state text NOT NULL,
  worker_id integer REFERENCES binhe.accounts,
  summary text NOT NULL,
  photo_key text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS repair_events_order ON binhe.repair_events(repair_id,id);
CREATE TABLE IF NOT EXISTS binhe.repair_requests (
  actor_id integer NOT NULL REFERENCES binhe.accounts,
  request_id text NOT NULL,
  fingerprint text NOT NULL,
  repair_id integer NOT NULL REFERENCES binhe.repairs,
  PRIMARY KEY (actor_id, request_id)
);
CREATE TABLE IF NOT EXISTS binhe.activities (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  category text NOT NULL CHECK (category IN ('badminton', 'fitness', 'chess')),
  title text NOT NULL,
  place text NOT NULL,
  starts_at timestamptz NOT NULL,
  remaining integer CHECK (remaining >= 0),
  published boolean NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS binhe.notices (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  title text NOT NULL, body text NOT NULL,
  time_window text, impact text,
  published_at timestamptz
);
COMMIT;
