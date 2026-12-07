BEGIN;

CREATE TABLE IF NOT EXISTS binhe.activity_organizers (
  activity_id integer PRIMARY KEY REFERENCES binhe.activities(id),
  account_id integer NOT NULL REFERENCES binhe.accounts(id),
  capacity integer NOT NULL CHECK (capacity BETWEEN 1 AND 100),
  request_id text NOT NULL,
  UNIQUE (account_id, request_id)
);

CREATE TABLE IF NOT EXISTS binhe.group_members (
  category text NOT NULL CHECK (category IN ('badminton','chess','fitness')),
  account_id integer NOT NULL REFERENCES binhe.accounts(id),
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, category)
);

CREATE TABLE IF NOT EXISTS binhe.activity_signups (
  activity_id integer NOT NULL REFERENCES binhe.activities(id),
  account_id integer NOT NULL REFERENCES binhe.accounts(id),
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (activity_id, account_id)
);

CREATE OR REPLACE FUNCTION public.binhe_activity(operation text, caller text, input jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE
  actor binhe.accounts%ROWTYPE;
  event binhe.activities%ROWTYPE;
  category_id text := input->>'category';
  event_date timestamptz;
  organizer integer;
  existing_capacity integer;
  home jsonb;
  seat_count integer;
  desired boolean;
  joined boolean;
BEGIN
  IF operation = 'activityCreate' THEN
    SELECT a.* INTO actor FROM binhe.accounts a WHERE a.openid = caller FOR UPDATE;
  ELSE
    SELECT a.* INTO actor FROM binhe.accounts a WHERE a.openid = caller;
  END IF;
  IF NOT actor.active THEN
    RAISE SQLSTATE 'PT422' USING MESSAGE = '此账号的社区权限已停用，请联系物业';
  END IF;

  IF operation = 'home' THEN
    home := public.binhe_community('home', caller, '{}'::jsonb);
    IF home->'activity' = 'null'::jsonb THEN RETURN home; END IF;
    RETURN jsonb_set(home, '{activity}', home->'activity' || (
      SELECT jsonb_build_object('remaining', e.remaining, 'organizer', o.account_id IS NOT NULL,
        'signedUp', s.account_id IS NOT NULL)
      FROM binhe.activities e
      LEFT JOIN binhe.activity_organizers o ON o.activity_id=e.id AND o.account_id=actor.id
      LEFT JOIN binhe.activity_signups s ON s.activity_id=e.id AND s.account_id=actor.id
      WHERE e.id=(home->'activity'->>'id')::int));
  END IF;

  IF operation = 'activityBoard' THEN
    RETURN jsonb_build_object(
      'role', coalesce(actor.role, 'guest'),
      'groups', (SELECT coalesce(jsonb_agg(g.category ORDER BY g.category), '[]') FROM binhe.group_members g WHERE g.account_id=actor.id),
      'rows', (SELECT coalesce(jsonb_agg(
        jsonb_build_object('id', e.id, 'category', e.category, 'title', e.title, 'place', e.place,
          'starts_at', e.starts_at, 'remaining', e.remaining,
          'organizer', o.account_id IS NOT NULL, 'signedUp', s.account_id IS NOT NULL)
        ORDER BY e.starts_at, e.id), '[]')
        FROM (SELECT * FROM binhe.activities WHERE published AND starts_at > statement_timestamp()
          ORDER BY starts_at,id LIMIT 50) e
        LEFT JOIN binhe.activity_organizers o ON o.activity_id=e.id AND o.account_id=actor.id
        LEFT JOIN binhe.activity_signups s ON s.activity_id=e.id AND s.account_id=actor.id));
  END IF;
  IF actor.role IS DISTINCT FROM 'resident' THEN
    RAISE SQLSTATE 'PT422' USING MESSAGE = '仅加入小区的居民可以参与';
  END IF;

  IF operation IN ('groupMembership','activityCreate') AND
    (category_id IS NULL OR category_id NOT IN ('badminton','chess','fitness')) THEN
    RAISE SQLSTATE 'PT422' USING MESSAGE = '请选择兴趣小组';
  END IF;

  IF operation = 'groupMembership' THEN
    IF jsonb_typeof(input->'joined') IS DISTINCT FROM 'boolean' THEN
      RAISE SQLSTATE 'PT422' USING MESSAGE = '请选择是否加入小组';
    END IF;
    desired := (input->>'joined')::boolean;
    IF desired THEN
      INSERT INTO binhe.group_members(category, account_id) VALUES (category_id,actor.id) ON CONFLICT DO NOTHING;
    ELSE
      DELETE FROM binhe.group_members WHERE account_id=actor.id AND category=category_id;
    END IF;
    RETURN jsonb_build_object('category', category_id, 'joined', desired);
  END IF;

  IF operation = 'activityCreate' THEN
    IF coalesce(input->>'requestId','') !~ '^[a-zA-Z0-9-]{1,80}$' THEN
      RAISE SQLSTATE 'PT422' USING MESSAGE = '操作编号无效';
    END IF;
    SELECT e.* INTO event FROM binhe.activities e JOIN binhe.activity_organizers o ON o.activity_id=e.id
      WHERE o.account_id=actor.id AND o.request_id=input->>'requestId';
    IF FOUND THEN
      SELECT capacity INTO existing_capacity FROM binhe.activity_organizers WHERE activity_id=event.id;
      IF event.category IS DISTINCT FROM category_id OR event.title IS DISTINCT FROM input->>'title' OR
        event.place IS DISTINCT FROM input->>'place' OR existing_capacity IS DISTINCT FROM (input->>'capacity')::integer OR
        event.starts_at IS DISTINCT FROM (input->>'startsAt')::timestamptz THEN
        RAISE SQLSTATE 'PT422' USING MESSAGE = '活动内容已变化，请刷新后重试';
      END IF;
      RETURN to_jsonb(event.id);
    END IF;
    event_date := (input->>'startsAt')::timestamptz;
    IF event_date IS NULL OR event_date <= clock_timestamp() THEN
      RAISE SQLSTATE 'PT422' USING MESSAGE = '活动时间须晚于现在';
    END IF;
    seat_count := (input->>'capacity')::integer;
    IF seat_count IS NULL OR seat_count NOT BETWEEN 1 AND 100 THEN
      RAISE SQLSTATE 'PT422' USING MESSAGE = '总名额应为 1 至 100 的整数';
    END IF;
    INSERT INTO binhe.activities(category, title, place, starts_at, remaining, published)
      VALUES (category_id,input->>'title',input->>'place',event_date,seat_count - 1,true)
      RETURNING * INTO event;
    INSERT INTO binhe.activity_organizers(activity_id,account_id,capacity,request_id)
      VALUES (event.id,actor.id,seat_count,input->>'requestId');
    RETURN to_jsonb(event.id);
  END IF;

  IF operation <> 'activityRsvp' OR jsonb_typeof(input->'joined') IS DISTINCT FROM 'boolean' THEN
    RAISE SQLSTATE 'PT422' USING MESSAGE = '未知操作';
  END IF;
  SELECT * INTO event FROM binhe.activities WHERE id=(input->>'id')::integer AND published FOR UPDATE;
  IF NOT FOUND THEN RAISE SQLSTATE 'PT422' USING MESSAGE = '活动已不可用'; END IF;
  SELECT account_id INTO organizer FROM binhe.activity_organizers WHERE activity_id=event.id;
  IF organizer=actor.id THEN
    RAISE SQLSTATE 'PT422' USING MESSAGE = '发起人已计入总名额';
  END IF;
  desired := (input->>'joined')::boolean;
  SELECT EXISTS (SELECT 1 FROM binhe.activity_signups WHERE activity_id=event.id AND account_id=actor.id) INTO joined;
  IF joined = desired THEN
    RETURN jsonb_build_object('id', event.id, 'remaining', event.remaining, 'joined', desired);
  END IF;
  IF event.starts_at <= clock_timestamp() THEN
    RAISE SQLSTATE 'PT422' USING MESSAGE = '活动已开始';
  END IF;
  IF event.remaining IS NULL THEN
    RAISE SQLSTATE 'PT422' USING MESSAGE = '该活动暂未开放报名';
  END IF;
  IF desired THEN
    IF event.remaining = 0 THEN RAISE SQLSTATE 'PT422' USING MESSAGE = '活动已满员'; END IF;
    INSERT INTO binhe.activity_signups(activity_id,account_id) VALUES (event.id,actor.id);
    UPDATE binhe.activities SET remaining=remaining - 1 WHERE id=event.id RETURNING * INTO event;
  ELSE
    DELETE FROM binhe.activity_signups WHERE activity_id=event.id AND account_id=actor.id;
    UPDATE binhe.activities SET remaining=remaining + 1 WHERE id=event.id RETURNING * INTO event;
  END IF;
  RETURN jsonb_build_object('id', event.id, 'remaining', event.remaining, 'joined', desired);
END;
$function$;

REVOKE ALL ON FUNCTION public.binhe_activity(text,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.binhe_activity(text,text,jsonb) TO service_role;
NOTIFY pgrst, 'reload schema';

COMMIT;
