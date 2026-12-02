BEGIN;

CREATE OR REPLACE FUNCTION public.binhe_community(operation text, caller text, input jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE
  actor binhe.accounts%ROWTYPE;
  invite binhe.invites%ROWTYPE;
  ticket binhe.repairs%ROWTYPE;
  request binhe.repair_requests%ROWTYPE;
  worker binhe.accounts%ROWTYPE;
  contacts text := NULLIF(input->>'phone', '');
  ticket_id integer := (input->>'id')::integer;
  next_state text := 'waiting';
  next_worker integer;
  summary text := '居民已提交报修';
  content jsonb;
  orders jsonb;
  news jsonb;
  activities jsonb;
BEGIN
  IF operation = 'join' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(caller, 0));
  END IF;

  IF operation IN ('join','profile','create','assign','start','result','confirm','reopen') THEN
    SELECT a.* INTO actor FROM binhe.accounts a WHERE a.openid = caller FOR UPDATE;
  ELSE
    SELECT a.* INTO actor FROM binhe.accounts a WHERE a.openid = caller;
  END IF;
  IF NOT actor.active THEN
    RAISE SQLSTATE 'PT422' USING MESSAGE = '此账号的社区权限已停用，请联系物业';
  END IF;

  IF operation = 'join' THEN
    IF actor.id IS NOT NULL THEN RETURN jsonb_build_object('id', actor.id); END IF;
    UPDATE binhe.invites SET uses_left = uses_left - 1
      WHERE code_hash = input->>'codeHash' AND uses_left > 0 AND expires_at > now()
      RETURNING * INTO invite;
    IF NOT FOUND THEN RAISE SQLSTATE 'PT422' USING MESSAGE = '邀请码无效或已到期，请联系物业'; END IF;
    IF invite.role = 'resident' AND contacts IS NOT NULL AND contacts !~ '^1[0-9]{10}$' THEN
      RAISE SQLSTATE 'PT422' USING MESSAGE = '请填写 11 位手机号';
    END IF;
    INSERT INTO binhe.accounts(openid, role, home_id, name, phone)
      VALUES (caller, invite.role, invite.home_id, input->>'name',
        CASE WHEN invite.role = 'resident' THEN contacts END)
      RETURNING * INTO actor;
    RETURN jsonb_build_object('id', actor.id);
  ELSIF operation = 'session' THEN
    IF actor.id IS NULL THEN RETURN '{"role":"guest"}'::jsonb; END IF;
    RETURN jsonb_build_object('role', actor.role, 'name', actor.name, 'phone', actor.phone,
      'address', (SELECT h.address FROM binhe.homes h WHERE h.id = actor.home_id));
  ELSIF operation = 'profile' THEN
    IF actor.role IS DISTINCT FROM 'resident' THEN
      RAISE SQLSTATE 'PT422' USING MESSAGE = '当前账号无法编辑资料';
    END IF;
    UPDATE binhe.accounts SET name = input->>'name', phone = contacts WHERE id = actor.id;
    RETURN jsonb_build_object('id', actor.id);
  ELSIF operation = 'workers' THEN
    IF actor.role IS DISTINCT FROM 'office' THEN
      RAISE SQLSTATE 'PT422' USING MESSAGE = '当前账号无法查询维修人员';
    END IF;
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name) ORDER BY a.name, a.id), '[]')
      FROM binhe.accounts a WHERE a.role = 'worker' AND a.active);
  END IF;

  IF operation IN ('home','notices') THEN
    SELECT coalesce(jsonb_agg(to_jsonb(n) ORDER BY n.published_at DESC, n.id DESC), '[]') INTO news
    FROM (SELECT * FROM binhe.notices WHERE published_at <= now()
      ORDER BY published_at DESC, id DESC LIMIT CASE WHEN operation = 'home' THEN 1 ELSE 50 END) n;
    IF operation = 'notices' THEN RETURN news; END IF;
  END IF;
  IF operation IN ('home','activities') THEN
    SELECT coalesce(jsonb_agg(to_jsonb(a) - 'published' ORDER BY a.starts_at, a.id), '[]') INTO activities
    FROM (SELECT * FROM binhe.activities WHERE published AND starts_at >= now()
      ORDER BY starts_at, id LIMIT CASE WHEN operation = 'home' THEN 1 ELSE 50 END) a;
    IF operation = 'activities' THEN RETURN activities; END IF;
  END IF;

  IF operation <> 'home' AND actor.id IS NULL THEN
    RAISE SQLSTATE 'PT422' USING MESSAGE = '请先加入小区';
  END IF;
  IF operation IN ('home','repair','repairs') THEN
    SELECT coalesce(jsonb_agg(
      (to_jsonb(r) - 'updated_at') || jsonb_build_object('author', a.name, 'steps', (
        SELECT coalesce(jsonb_agg(jsonb_build_object('created_at', e.created_at, 'summary', e.summary,
          'photo_key', CASE WHEN operation = 'repair' THEN e.photo_key END) ORDER BY e.id), '[]')
        FROM binhe.repair_events e WHERE e.repair_id = r.id
      )) ORDER BY r.updated_at DESC, r.id DESC), '[]') INTO orders
    FROM (
      SELECT r.* FROM binhe.repairs r
      WHERE (actor.role = 'office' OR (actor.role = 'worker' AND r.worker_id = actor.id)
        OR (actor.role = 'resident' AND r.owner_id = actor.id))
        AND (operation <> 'repair' OR r.id = ticket_id)
        AND (operation <> 'home' OR (r.state <> 'closed' AND (actor.role <> 'office' OR r.state = 'waiting')))
      ORDER BY r.updated_at DESC, r.id DESC
      LIMIT CASE WHEN operation = 'repairs' THEN 100 ELSE 1 END
    ) r JOIN binhe.accounts a ON a.id = r.owner_id;
    IF operation = 'home' THEN
      RETURN jsonb_build_object('role', coalesce(actor.role,''), 'latest', news->0, 'current', orders->0, 'activity', activities->0);
    ELSIF operation = 'repairs' THEN
      RETURN jsonb_build_object('role', actor.role, 'orders', orders);
    END IF;
    content := orders->0;
    IF content IS NULL OR jsonb_array_length(content->'steps') = 0 THEN
      RAISE SQLSTATE 'PT422' USING MESSAGE = '当前账号无法查看此工单';
    END IF;
    RETURN jsonb_build_object('role', actor.role, 'order', content);
  END IF;

  IF operation NOT IN ('create','assign','start','result','confirm','reopen') THEN
    RAISE SQLSTATE 'PT422' USING MESSAGE = '未知操作';
  END IF;
  SELECT * INTO request FROM binhe.repair_requests
    WHERE actor_id = actor.id AND request_id = input->>'requestId';
  IF FOUND THEN
    IF request.fingerprint IS DISTINCT FROM input->>'fingerprint' THEN
      RAISE SQLSTATE 'PT422' USING MESSAGE = '提交状态已变化，请刷新工单';
    END IF;
    RETURN to_jsonb(request.repair_id);
  END IF;

  IF operation = 'create' THEN
    IF actor.role <> 'resident' THEN RAISE SQLSTATE 'PT422' USING MESSAGE = '只有居民可以报修'; END IF;
  ELSE
    SELECT r.* INTO ticket FROM binhe.repairs r WHERE r.id = ticket_id AND
      (actor.role = 'office' OR (actor.role = 'worker' AND r.worker_id = actor.id)
       OR (actor.role = 'resident' AND r.owner_id = actor.id))
      FOR UPDATE;
    IF NOT FOUND THEN RAISE SQLSTATE 'PT422' USING MESSAGE = '当前账号无法处理此工单'; END IF;
    next_worker := ticket.worker_id;

    CASE operation
      WHEN 'assign' THEN
        IF actor.role <> 'office' OR ticket.state <> 'waiting' THEN
          RAISE SQLSTATE 'PT422' USING MESSAGE = '该工单已更新，请刷新后再派单';
        END IF;
        SELECT * INTO worker FROM binhe.accounts WHERE id = (input->>'workerId')::integer AND active AND role = 'worker';
        IF NOT FOUND THEN RAISE SQLSTATE 'PT422' USING MESSAGE = '请选择在岗维修人员'; END IF;
        next_worker := worker.id;
        next_state := 'assigned';
        summary := '物业已派单给' || worker.name;
      WHEN 'start' THEN
        IF actor.role <> 'worker' OR ticket.state <> 'assigned' THEN
          RAISE SQLSTATE 'PT422' USING MESSAGE = '当前工单无法开工';
        END IF;
        next_state := 'working';
        summary := '维修人员已开工';
      WHEN 'result' THEN
        IF actor.role <> 'worker' OR ticket.state <> 'working' THEN
          RAISE SQLSTATE 'PT422' USING MESSAGE = '当前工单无法填写结果';
        END IF;
        IF input->>'outcome' = 'fixed' THEN
          next_state := 'repaired';
          summary := '维修结果：' || (input->>'body');
        ELSE
          next_worker := NULL;
          summary := '未修好，已退回物业：' || (input->>'body');
        END IF;
      WHEN 'confirm', 'reopen' THEN
        IF actor.role <> 'resident' OR ticket.state <> 'repaired' THEN
          RAISE SQLSTATE 'PT422' USING MESSAGE = '当前工单无法确认';
        END IF;
        IF operation = 'confirm' THEN
          next_state := 'closed';
          summary := '居民已确认完成';
        ELSE
          next_worker := NULL;
          summary := '居民反馈仍有问题，已退回物业';
        END IF;
    END CASE;
  END IF;

  -- Check access and current state before uploading a private image.
  IF input->>'phase' = 'prepare' THEN RETURN 'null'::jsonb; END IF;
  IF operation = 'create' THEN
    INSERT INTO binhe.repairs(owner_id,state,place,body)
      VALUES (actor.id,next_state,input->>'place',input->>'body') RETURNING id INTO ticket_id;
  ELSE
    UPDATE binhe.repairs SET state = next_state, worker_id = next_worker, updated_at = now() WHERE id = ticket_id;
  END IF;
  INSERT INTO binhe.repair_events(repair_id,actor_id,previous_state,next_state,worker_id,summary,photo_key)
    VALUES (ticket_id,actor.id,ticket.state,next_state,next_worker,summary,input->>'photoKey');
  INSERT INTO binhe.repair_requests(actor_id,request_id,fingerprint,repair_id)
    VALUES (actor.id,input->>'requestId',input->>'fingerprint',ticket_id);
  RETURN to_jsonb(ticket_id);
END;
$function$;

REVOKE ALL ON FUNCTION public.binhe_community(text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.binhe_community(text, text, jsonb) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
