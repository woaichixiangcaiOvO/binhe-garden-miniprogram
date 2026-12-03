BEGIN;

ALTER TABLE binhe.notice_publications ADD COLUMN IF NOT EXISTS photo_key text
  CHECK (photo_key ~ '^notice-[a-f0-9]{64}\.(jpg|png)$');

ALTER TABLE binhe.notices ADD COLUMN IF NOT EXISTS expires_at timestamptz;

CREATE OR REPLACE VIEW binhe.visible_notices AS
  SELECT * FROM binhe.notices
  WHERE published_at<=statement_timestamp()
    AND (expires_at IS NULL OR expires_at>statement_timestamp());

CREATE OR REPLACE FUNCTION public.binhe_publish_notice(operation text, caller text, input jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE
  actor binhe.accounts%ROWTYPE;
  notice binhe.notices%ROWTYPE;
  title_text text := btrim(coalesce(input->>'title',''));
  body_text text := btrim(coalesce(input->>'body',''));
  notice_kind text := coalesce(input->>'kind','');
  window_text text := NULLIF(btrim(coalesce(input->>'timeWindow','')), '');
  impact_text text := NULLIF(btrim(coalesce(input->>'impact','')), '');
  request_key text := coalesce(input->>'requestId','');
  attachment text := input->>'photoKey';
  previous_attachment text;
  expiry timestamptz := (input->>'expiresAt')::timestamptz;
  publication_time timestamptz;
BEGIN
  IF operation IS DISTINCT FROM 'noticePublish' THEN
    RAISE SQLSTATE 'PT422' USING MESSAGE = '未知操作';
  END IF;
  SELECT * INTO actor FROM binhe.accounts WHERE openid=caller FOR UPDATE;
  IF actor.role IS DISTINCT FROM 'office' OR actor.active IS DISTINCT FROM true THEN
    RAISE SQLSTATE 'PT422' USING MESSAGE = '仅物业账号可以发布通知';
  END IF;
  IF request_key !~ '^[a-zA-Z0-9-]{1,80}$' OR length(title_text) NOT BETWEEN 1 AND 50
    OR length(body_text) NOT BETWEEN 1 AND 500 OR notice_kind NOT IN ('maintenance','daily') THEN
    RAISE SQLSTATE 'PT422' USING MESSAGE = '请检查通知类型、标题和正文';
  END IF;
  IF attachment IS NOT NULL AND attachment !~ '^notice-[a-f0-9]{64}\.(jpg|png)$' THEN
    RAISE SQLSTATE 'PT422' USING MESSAGE = '请重新选择附件';
  END IF;
  IF notice_kind = 'daily' THEN
    window_text := NULL;
    impact_text := NULL;
  ELSIF window_text IS NULL OR impact_text IS NULL OR length(window_text) > 60 OR length(impact_text) > 120 THEN
    RAISE SQLSTATE 'PT422' USING MESSAGE = '请填写检修时间和影响范围';
  END IF;

  SELECT n.* INTO notice FROM binhe.notice_publications p JOIN binhe.notices n ON n.id=p.notice_id
    WHERE p.account_id=actor.id AND p.request_id=request_key;
  IF FOUND THEN
    SELECT photo_key INTO previous_attachment FROM binhe.notice_publications WHERE notice_id=notice.id;
    IF notice.title IS DISTINCT FROM title_text OR notice.body IS DISTINCT FROM body_text
      OR notice.time_window IS DISTINCT FROM window_text OR notice.impact IS DISTINCT FROM impact_text
      OR previous_attachment IS DISTINCT FROM attachment OR notice.expires_at IS DISTINCT FROM expiry THEN
      RAISE SQLSTATE 'PT422' USING MESSAGE = '通知内容已变化，请重新提交';
    END IF;
    RETURN to_jsonb(notice.id);
  END IF;
  publication_time := clock_timestamp();
  IF expiry IS NOT NULL AND expiry <= publication_time THEN
    RAISE SQLSTATE 'PT422' USING MESSAGE = '下架时间须晚于当前时间';
  END IF;
  IF input->>'phase' = 'prepare' THEN RETURN NULL; END IF;

  INSERT INTO binhe.notices(title,body,time_window,impact,published_at,expires_at)
    VALUES (title_text,body_text,window_text,impact_text,publication_time,expiry)
    RETURNING * INTO notice;
  INSERT INTO binhe.notice_publications(account_id,request_id,notice_id,photo_key)
    VALUES (actor.id,request_key,notice.id,attachment);
  RETURN to_jsonb(notice.id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.binhe_notice_content(operation text, caller text, input jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE
  actor binhe.accounts%ROWTYPE;
  result jsonb;
BEGIN
  IF operation = 'home' THEN
    result := public.binhe_activity('home',caller,'{}'::jsonb);
    RETURN jsonb_set(result, '{latest}', coalesce((
      SELECT to_jsonb(n) FROM binhe.visible_notices n ORDER BY n.published_at DESC,n.id DESC LIMIT 1
    ), 'null'::jsonb));
  END IF;

  SELECT * INTO actor FROM binhe.accounts WHERE openid=caller;
  IF operation = 'notices' THEN
    IF actor.active = false THEN
      RAISE SQLSTATE 'PT422' USING MESSAGE = '此账号的社区权限已停用，请联系物业';
    END IF;
    RETURN (
      SELECT coalesce(jsonb_agg(to_jsonb(n) || jsonb_build_object(
        'has_attachment',actor.active IS TRUE AND p.photo_key IS NOT NULL)
        ORDER BY n.published_at DESC,n.id DESC), '[]'::jsonb)
      FROM (SELECT * FROM binhe.visible_notices ORDER BY published_at DESC,id DESC LIMIT 50) n
      LEFT JOIN binhe.notice_publications p ON p.notice_id=n.id
    );
  END IF;
  IF operation IS DISTINCT FROM 'noticeAttachment' THEN
    RAISE SQLSTATE 'PT422' USING MESSAGE = '未知操作';
  END IF;
  IF actor.active IS DISTINCT FROM true THEN
    RAISE SQLSTATE 'PT422' USING MESSAGE = '加入小区后可查看通知附件';
  END IF;
  SELECT jsonb_build_object('key',p.photo_key,'expires_at',n.expires_at) INTO result FROM binhe.notice_publications p
    JOIN binhe.visible_notices n ON n.id=p.notice_id
    WHERE n.id=(input->>'id')::integer AND p.photo_key IS NOT NULL;
  IF NOT FOUND THEN
    RAISE SQLSTATE 'PT422' USING MESSAGE = '这条通知的附件已不可用';
  END IF;
  RETURN result;
END;
$function$;

REVOKE ALL ON FUNCTION public.binhe_notice_content(text,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.binhe_notice_content(text,text,jsonb) TO service_role;
NOTIFY pgrst, 'reload schema';

COMMIT;
