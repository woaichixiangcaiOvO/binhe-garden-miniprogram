BEGIN;

ALTER TABLE binhe.invites
  ADD COLUMN IF NOT EXISTS issued_by integer REFERENCES binhe.accounts,
  ADD COLUMN IF NOT EXISTS issued_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS request_id text,
  ADD COLUMN IF NOT EXISTS revoked_at timestamptz,
  ADD COLUMN IF NOT EXISTS initial_uses integer,
  ADD COLUMN IF NOT EXISTS valid_days integer;
CREATE UNIQUE INDEX IF NOT EXISTS invites_issuer_request
  ON binhe.invites(issued_by, request_id) WHERE request_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS binhe.account_status_events (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  account_id integer NOT NULL REFERENCES binhe.accounts,
  active boolean NOT NULL,
  reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 160),
  operator_role text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE binhe.repair_events
  ALTER COLUMN actor_id DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS staff_status_event_id integer REFERENCES binhe.account_status_events;
DO $migration$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='binhe.repair_events'::regclass
    AND conname='repair_events_actor_or_admin') THEN
    ALTER TABLE binhe.repair_events ADD CONSTRAINT repair_events_actor_or_admin
      CHECK ((actor_id IS NULL) <> (staff_status_event_id IS NULL));
  END IF;
END;
$migration$;

CREATE OR REPLACE FUNCTION public.binhe_resident_invites(operation text, caller text, input jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE
  actor binhe.accounts%ROWTYPE;
  invite binhe.invites%ROWTYPE;
  room binhe.homes%ROWTYPE;
  query text := btrim(coalesce(input->>'query',''));
  request_key text := coalesce(input->>'requestId','');
  code_hash text := coalesce(input->>'codeHash','');
  home integer := (input->>'homeId')::integer;
  uses integer := (input->>'uses')::integer;
  days integer := (input->>'days')::integer;
BEGIN
  SELECT * INTO actor FROM binhe.accounts WHERE openid=caller FOR UPDATE;
  IF actor.active IS DISTINCT FROM true OR actor.role <> 'office' THEN
    RAISE SQLSTATE 'PT422' USING MESSAGE = '仅物业可发放居民邀请码';
  END IF;

  IF operation='inviteHomes' THEN
    IF query='' THEN RETURN '[]'::jsonb; END IF;
    RETURN (
      SELECT coalesce(jsonb_agg(to_jsonb(h) ORDER BY h.address), '[]'::jsonb)
      FROM (SELECT id,address FROM binhe.homes WHERE strpos(address,query)>0 ORDER BY address LIMIT 30) h
    );
  END IF;
  IF operation <> 'inviteIssue' OR request_key !~ '^[a-zA-Z0-9-]{1,80}$' OR code_hash !~ '^[a-f0-9]{64}$'
    OR uses IS NULL OR uses NOT BETWEEN 1 AND 10 OR days IS NULL OR days NOT IN (1,3,7) THEN
    RAISE SQLSTATE 'PT422' USING MESSAGE = '请选择房屋、有效期和使用次数';
  END IF;
  SELECT * INTO room FROM binhe.homes WHERE id=home;
  IF NOT FOUND THEN RAISE SQLSTATE 'PT422' USING MESSAGE = '未找到所选房屋，请重新选择'; END IF;

  SELECT * INTO invite FROM binhe.invites WHERE issued_by=actor.id AND request_id=request_key;
  IF FOUND THEN
    IF invite.code_hash IS DISTINCT FROM code_hash OR invite.home_id IS DISTINCT FROM home
      OR invite.initial_uses IS DISTINCT FROM uses OR invite.valid_days IS DISTINCT FROM days THEN
      RAISE SQLSTATE 'PT422' USING MESSAGE = '本次发码信息已变化，请重新发放';
    END IF;
    IF invite.revoked_at IS NOT NULL OR invite.expires_at<=now() OR invite.uses_left=0 THEN
      RAISE SQLSTATE 'PT422' USING MESSAGE = '本次邀请码已失效，请重新发放';
    END IF;
  ELSE
    INSERT INTO binhe.invites(code_hash,role,home_id,expires_at,uses_left,issued_by,request_id,initial_uses,valid_days)
      VALUES (code_hash,'resident',home,now()+make_interval(days=>days),uses,actor.id,request_key,uses,days)
      RETURNING * INTO invite;
  END IF;
  RETURN jsonb_build_object('address',room.address,'expiresAt',invite.expires_at,'usesLeft',invite.uses_left);
END;
$function$;

-- This entry point belongs to the database administrator and has no application or REST grant.
CREATE OR REPLACE FUNCTION binhe.administer_staff(operation text, input jsonb)
RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $function$
DECLARE
  target binhe.accounts%ROWTYPE;
  staff_role text := input->>'role';
  invite_hash text := input->>'codeHash';
  expiry timestamptz := (input->>'expiresAt')::timestamptz;
  target_id integer := (input->>'id')::integer;
  enabled boolean := (input->>'active')::boolean;
  reason text := btrim(coalesce(input->>'reason',''));
  status_event_id integer;
BEGIN
  IF operation='staffInvite' THEN
    IF staff_role IS NULL OR staff_role NOT IN ('office','worker') OR invite_hash IS NULL
      OR invite_hash !~ '^[a-f0-9]{64}$' OR expiry IS NULL OR expiry<=now() THEN
      RAISE EXCEPTION '请选择员工角色、邀请码哈希与未来失效时间';
    END IF;
    INSERT INTO binhe.invites(code_hash,role,expires_at,uses_left,initial_uses)
      VALUES (invite_hash,staff_role,expiry,1,1);
    RETURN;
  END IF;
  IF operation='revokeStaffInvite' THEN
    UPDATE binhe.invites SET revoked_at=now(), uses_left=0
      WHERE code_hash=invite_hash AND role IN ('office','worker') AND revoked_at IS NULL AND uses_left>0;
    IF NOT FOUND THEN RAISE EXCEPTION '没有可撤销的员工邀请码'; END IF;
    RETURN;
  END IF;
  IF operation <> 'setStaffActive' OR enabled IS NULL OR length(reason) NOT BETWEEN 1 AND 160 THEN
    RAISE EXCEPTION '请填写员工账号、启停状态和原因';
  END IF;
  SELECT * INTO target FROM binhe.accounts WHERE id=target_id AND role IN ('office','worker') FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION '找不到员工账号'; END IF;
  IF target.active=enabled THEN RETURN; END IF;
  UPDATE binhe.accounts SET active=enabled WHERE id=target.id;
  INSERT INTO binhe.account_status_events(account_id,active,reason,operator_role)
    VALUES (target.id,enabled,reason,current_user) RETURNING id INTO status_event_id;

  IF target.role='worker' AND NOT enabled THEN
    WITH open_repairs AS (
      SELECT id,state FROM binhe.repairs WHERE worker_id=target.id AND state IN ('assigned','working')
      ORDER BY id FOR UPDATE
    ), returned AS (
      UPDATE binhe.repairs r SET state='waiting',worker_id=NULL,updated_at=now()
      FROM open_repairs o WHERE r.id=o.id RETURNING r.id,o.state
    )
    INSERT INTO binhe.repair_events(repair_id,staff_status_event_id,previous_state,next_state,worker_id,summary)
      SELECT id,status_event_id,state,'waiting',target.id,'原维修人员已停用，工单退回物业' FROM returned;
  END IF;
END;
$function$;

-- Serialize new assignments with staff suspension before the repair RPC locks the ticket.
CREATE OR REPLACE FUNCTION public.binhe_repair_assign(operation text, caller text, input jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
BEGIN
  PERFORM 1 FROM binhe.accounts WHERE id=(input->>'workerId')::integer AND role='worker' FOR UPDATE;
  RETURN public.binhe_community('assign',caller,input);
END;
$function$;

REVOKE ALL ON FUNCTION public.binhe_resident_invites(text,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.binhe_resident_invites(text,text,jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.binhe_repair_assign(text,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.binhe_repair_assign(text,text,jsonb) TO service_role;
REVOKE ALL ON FUNCTION binhe.administer_staff(text,jsonb) FROM PUBLIC, anon, authenticated, service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
