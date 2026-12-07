BEGIN;

CREATE TABLE IF NOT EXISTS binhe.notice_publications (
  account_id integer NOT NULL REFERENCES binhe.accounts(id),
  request_id text NOT NULL,
  notice_id integer NOT NULL UNIQUE REFERENCES binhe.notices(id),
  PRIMARY KEY (account_id, request_id)
);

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
  IF notice_kind = 'daily' THEN
    window_text := NULL;
    impact_text := NULL;
  ELSIF window_text IS NULL OR impact_text IS NULL OR length(window_text) > 60 OR length(impact_text) > 120 THEN
    RAISE SQLSTATE 'PT422' USING MESSAGE = '请填写检修时间和影响范围';
  END IF;

  SELECT n.* INTO notice FROM binhe.notice_publications p JOIN binhe.notices n ON n.id=p.notice_id
    WHERE p.account_id=actor.id AND p.request_id=request_key;
  IF FOUND THEN
    IF notice.title IS DISTINCT FROM title_text OR notice.body IS DISTINCT FROM body_text
      OR notice.time_window IS DISTINCT FROM window_text OR notice.impact IS DISTINCT FROM impact_text THEN
      RAISE SQLSTATE 'PT422' USING MESSAGE = '通知内容已变化，请重新提交';
    END IF;
    RETURN to_jsonb(notice.id);
  END IF;

  INSERT INTO binhe.notices(title,body,time_window,impact,published_at)
    VALUES (title_text,body_text,window_text,impact_text,clock_timestamp())
    RETURNING * INTO notice;
  INSERT INTO binhe.notice_publications(account_id,request_id,notice_id)
    VALUES (actor.id,request_key,notice.id);
  RETURN to_jsonb(notice.id);
END;
$function$;

REVOKE ALL ON FUNCTION public.binhe_publish_notice(text,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.binhe_publish_notice(text,text,jsonb) TO service_role;
NOTIFY pgrst, 'reload schema';

COMMIT;
