BEGIN;

CREATE TABLE IF NOT EXISTS binhe.neighbor_content (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  owner_id integer NOT NULL REFERENCES binhe.accounts,
  kind text NOT NULL CHECK (kind IN ('post','comment','aid')),
  parent_id integer REFERENCES binhe.neighbor_content,
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 300),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','published','rejected','hidden')),
  photo_keys text[] NOT NULL DEFAULT '{}' CHECK (cardinality(photo_keys)<=3),
  review_reason text,
  reviewed_by integer REFERENCES binhe.accounts,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind='comment')=(parent_id IS NOT NULL)),
  CHECK (kind='post' OR cardinality(photo_keys)=0),
  CHECK (kind<>'comment' OR length(body)<=160)
);
CREATE INDEX IF NOT EXISTS neighbor_content_board ON binhe.neighbor_content(kind,status,id DESC);
CREATE INDEX IF NOT EXISTS neighbor_content_comments ON binhe.neighbor_content(parent_id,id);
CREATE TABLE IF NOT EXISTS binhe.neighbor_likes (
  content_id integer NOT NULL REFERENCES binhe.neighbor_content,
  account_id integer NOT NULL REFERENCES binhe.accounts,
  PRIMARY KEY (content_id,account_id)
);
CREATE TABLE IF NOT EXISTS binhe.neighbor_uploads (
  owner_id integer NOT NULL REFERENCES binhe.accounts,
  request_id text NOT NULL,
  photo_key text NOT NULL CHECK (photo_key ~ '^post-[a-f0-9]{64}\.(jpg|png)$'),
  PRIMARY KEY (owner_id,request_id,photo_key)
);
CREATE TABLE IF NOT EXISTS binhe.neighbor_reports (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  content_id integer NOT NULL REFERENCES binhe.neighbor_content,
  reporter_id integer NOT NULL REFERENCES binhe.accounts,
  reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 160),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','kept','hidden')),
  handled_by integer REFERENCES binhe.accounts,
  handled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (content_id,reporter_id)
);
CREATE INDEX IF NOT EXISTS neighbor_reports_queue ON binhe.neighbor_reports(status,id);
CREATE TABLE IF NOT EXISTS binhe.neighbor_requests (
  account_id integer NOT NULL REFERENCES binhe.accounts,
  request_id text NOT NULL CHECK (request_id ~ '^[a-zA-Z0-9-]{1,80}$'),
  action text NOT NULL,
  fingerprint text NOT NULL,
  content_id integer NOT NULL REFERENCES binhe.neighbor_content,
  PRIMARY KEY (account_id,request_id)
);
CREATE TABLE IF NOT EXISTS binhe.neighbor_aid (
  content_id integer PRIMARY KEY REFERENCES binhe.neighbor_content,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 50),
  contact_phone text CHECK (contact_phone ~ '^1[0-9]{10}$'),
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('open','helping','review','done')),
  helper_id integer REFERENCES binhe.accounts,
  thanked boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((state='open')=(helper_id IS NULL))
);
CREATE TABLE IF NOT EXISTS binhe.neighbor_aid_events (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  content_id integer NOT NULL REFERENCES binhe.neighbor_aid,
  actor_id integer NOT NULL REFERENCES binhe.accounts,
  action text NOT NULL CHECK (action IN ('take','giveup','helped','confirm','thank')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION public.binhe_neighborhood(operation text, caller text, input jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE
  actor binhe.accounts%ROWTYPE;
  item binhe.neighbor_content%ROWTYPE;
  report binhe.neighbor_reports%ROWTYPE;
  saved binhe.neighbor_requests%ROWTYPE;
  item_id integer := (input->>'id')::integer;
  request_key text := coalesce(input->>'requestId','');
  body_text text := btrim(coalesce(input->>'body',''));
  decision text := coalesce(input->>'decision','');
  reason_text text := btrim(coalesce(input->>'reason',''));
  fingerprint text := coalesce(input->>'fingerprint','');
  keys text[];
  content_kind text;
BEGIN
  SELECT * INTO actor FROM binhe.accounts WHERE openid=caller;
  IF actor.active IS DISTINCT FROM true THEN
    RAISE SQLSTATE 'PT422' USING MESSAGE = '请使用有效的小区账号';
  END IF;
  IF operation IN ('moderationQueue','moderate','resolveReport') THEN
    IF actor.role <> 'office' THEN
      RAISE SQLSTATE 'PT422' USING MESSAGE = '仅物业可审核内容';
    END IF;
  ELSIF NOT (actor.role='resident' OR (actor.role='office' AND operation='postPhotos')) THEN
    RAISE SQLSTATE 'PT422' USING MESSAGE = '加入小区成为居民后可参与';
  END IF;

  IF operation='feed' THEN
    RETURN (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id',p.id,'body',p.body,'author',a.name,'created_at',p.created_at,
        'status',p.status,'own',p.owner_id=actor.id,
        'reason',CASE WHEN p.owner_id=actor.id THEN p.review_reason END,
        'photoCount',cardinality(p.photo_keys),
        'likesCount',(SELECT count(*) FROM binhe.neighbor_likes l WHERE l.content_id=p.id),
        'liked',EXISTS(SELECT 1 FROM binhe.neighbor_likes l WHERE l.content_id=p.id AND l.account_id=actor.id),
        'comments',coalesce((SELECT jsonb_agg(jsonb_build_object(
          'id',c.id,'body',c.body,'author',ca.name,'status',c.status,
          'reason',CASE WHEN c.owner_id=actor.id THEN c.review_reason END,'own',c.owner_id=actor.id) ORDER BY c.id)
          FROM (SELECT * FROM binhe.neighbor_content nc
            WHERE nc.parent_id=p.id AND p.status='published' AND (nc.status='published' OR nc.owner_id=actor.id)
            ORDER BY nc.id DESC LIMIT 40) c JOIN binhe.accounts ca ON ca.id=c.owner_id),'[]'::jsonb)
        ) ORDER BY p.id DESC),'[]'::jsonb)
      FROM (SELECT * FROM binhe.neighbor_content WHERE kind='post'
        AND (status='published' OR owner_id=actor.id) ORDER BY id DESC LIMIT 20) p
      JOIN binhe.accounts a ON a.id=p.owner_id);
  END IF;

  IF operation='postPhotos' THEN
    SELECT * INTO item FROM binhe.neighbor_content WHERE id=item_id AND kind='post';
    IF NOT FOUND OR NOT (item.status='published' OR item.owner_id=actor.id OR actor.role='office') THEN
      RAISE SQLSTATE 'PT422' USING MESSAGE = '这条动态的照片不可查看';
    END IF;
    RETURN to_jsonb(item.photo_keys);
  END IF;

  IF operation IN ('photoPermit','photoRegister') THEN
    IF request_key !~ '^[a-zA-Z0-9-]{1,80}$' THEN
      RAISE SQLSTATE 'PT422' USING MESSAGE = '操作编号无效';
    END IF;
    IF operation='photoRegister' THEN
      INSERT INTO binhe.neighbor_uploads(owner_id,request_id,photo_key)
        VALUES (actor.id,request_key,input->>'photoKey') ON CONFLICT DO NOTHING;
    END IF;
    RETURN 'true'::jsonb;
  END IF;

  IF operation IN ('postCreate','commentCreate') THEN
    IF request_key !~ '^[a-zA-Z0-9-]{1,80}$' OR fingerprint='' THEN
      RAISE SQLSTATE 'PT422' USING MESSAGE = '操作编号无效';
    END IF;
    PERFORM 1 FROM binhe.accounts WHERE id=actor.id AND active FOR UPDATE;
    IF NOT FOUND THEN RAISE SQLSTATE 'PT422' USING MESSAGE = '小区账号已停用'; END IF;
    SELECT * INTO saved FROM binhe.neighbor_requests WHERE account_id=actor.id AND request_id=request_key;
    IF FOUND THEN
      IF saved.action<>operation OR saved.fingerprint<>fingerprint THEN
        RAISE SQLSTATE 'PT422' USING MESSAGE = '内容已变化，请重新提交';
      END IF;
      RETURN to_jsonb(saved.content_id);
    END IF;
    content_kind := CASE WHEN operation='postCreate' THEN 'post' ELSE 'comment' END;
    IF length(body_text) NOT BETWEEN 1 AND (CASE WHEN content_kind='post' THEN 300 ELSE 160 END) THEN
      RAISE SQLSTATE 'PT422' USING MESSAGE = '请填写有效的内容';
    END IF;
    keys := ARRAY(SELECT jsonb_array_elements_text(coalesce(input->'photoKeys','[]'::jsonb)));
    IF content_kind='post' THEN
      IF cardinality(keys)>3 OR (SELECT count(DISTINCT k) FROM unnest(keys) AS k)<>cardinality(keys)
        OR EXISTS(SELECT 1 FROM unnest(keys) AS k WHERE NOT EXISTS (
          SELECT 1 FROM binhe.neighbor_uploads u WHERE u.owner_id=actor.id AND u.request_id=request_key AND u.photo_key=k)) THEN
        RAISE SQLSTATE 'PT422' USING MESSAGE = '图片尚未上传完成，请重试';
      END IF;
      item_id := NULL;
    ELSE
      keys := '{}';
      PERFORM 1 FROM binhe.neighbor_content WHERE id=item_id AND kind='post' AND status='published' FOR UPDATE;
      IF NOT FOUND THEN RAISE SQLSTATE 'PT422' USING MESSAGE = '这条动态暂不可评论'; END IF;
    END IF;
    INSERT INTO binhe.neighbor_content(owner_id,kind,parent_id,body,photo_keys)
      VALUES (actor.id,content_kind,item_id,body_text,keys) RETURNING * INTO item;
    INSERT INTO binhe.neighbor_requests(account_id,request_id,action,fingerprint,content_id)
      VALUES (actor.id,request_key,operation,fingerprint,item.id);
    RETURN to_jsonb(item.id);
  END IF;

  IF operation IN ('postLike','report') THEN
    SELECT * INTO item FROM binhe.neighbor_content WHERE id=item_id AND status='published' FOR UPDATE;
    IF NOT FOUND OR (item.kind='comment' AND NOT EXISTS (
      SELECT 1 FROM binhe.neighbor_content WHERE id=item.parent_id AND status='published')) THEN
      RAISE SQLSTATE 'PT422' USING MESSAGE = '该内容已不可用';
    END IF;
    IF operation='postLike' THEN
      IF item.kind<>'post' OR jsonb_typeof(input->'liked') IS DISTINCT FROM 'boolean' THEN
        RAISE SQLSTATE 'PT422' USING MESSAGE = '点赞请求无效';
      END IF;
      IF (input->>'liked')::boolean THEN
        INSERT INTO binhe.neighbor_likes(content_id,account_id) VALUES (item.id,actor.id) ON CONFLICT DO NOTHING;
      ELSE
        DELETE FROM binhe.neighbor_likes WHERE content_id=item.id AND account_id=actor.id;
      END IF;
      RETURN 'true'::jsonb;
    END IF;
    IF item.owner_id=actor.id OR length(reason_text) NOT BETWEEN 1 AND 160 THEN
      RAISE SQLSTATE 'PT422' USING MESSAGE = '请填写举报原因，且不能举报自己的内容';
    END IF;
    INSERT INTO binhe.neighbor_reports(content_id,reporter_id,reason)
      VALUES (item.id,actor.id,reason_text) ON CONFLICT DO NOTHING;
    RETURN 'true'::jsonb;
  END IF;

  IF operation='moderationQueue' THEN
    RETURN jsonb_build_object(
      'pending',coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id',c.id,'kind',c.kind,'body',c.body,'author',a.name,'photoCount',cardinality(c.photo_keys),
        'title',aid.title) ORDER BY c.id)
        FROM (SELECT * FROM binhe.neighbor_content WHERE status='pending' ORDER BY id LIMIT 30) c
        JOIN binhe.accounts a ON a.id=c.owner_id LEFT JOIN binhe.neighbor_aid aid ON aid.content_id=c.id),'[]'::jsonb),
      'reports',coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id',r.id,'contentId',c.id,'kind',c.kind,'body',c.body,'reason',r.reason,'photoCount',cardinality(c.photo_keys),
        'title',aid.title,'status',c.status) ORDER BY r.id)
        FROM (SELECT * FROM binhe.neighbor_reports WHERE status='pending' ORDER BY id LIMIT 30) r
        JOIN binhe.neighbor_content c ON c.id=r.content_id LEFT JOIN binhe.neighbor_aid aid ON aid.content_id=c.id),'[]'::jsonb));
  END IF;

  IF operation='moderate' THEN
    IF decision NOT IN ('published','rejected') OR (decision='rejected' AND length(reason_text) NOT BETWEEN 1 AND 160) THEN
      RAISE SQLSTATE 'PT422' USING MESSAGE = '请选择审核结果并填写驳回原因';
    END IF;
    SELECT * INTO item FROM binhe.neighbor_content WHERE id=item_id FOR UPDATE;
    IF NOT FOUND OR item.status<>'pending' THEN RAISE SQLSTATE 'PT422' USING MESSAGE = '该内容已处理，请刷新'; END IF;
    IF decision='published' AND item.kind='comment' AND NOT EXISTS (
      SELECT 1 FROM binhe.neighbor_content WHERE id=item.parent_id AND status='published') THEN
      RAISE SQLSTATE 'PT422' USING MESSAGE = '原动态已下架，请驳回这条评论';
    END IF;
    UPDATE binhe.neighbor_content SET status=decision,review_reason=NULLIF(reason_text,''),
      reviewed_by=actor.id,reviewed_at=clock_timestamp() WHERE id=item.id;
    RETURN to_jsonb(item.id);
  END IF;

  IF operation='resolveReport' THEN
    IF decision NOT IN ('kept','hidden') THEN RAISE SQLSTATE 'PT422' USING MESSAGE = '请选择处理结果'; END IF;
    SELECT * INTO report FROM binhe.neighbor_reports WHERE id=item_id;
    IF NOT FOUND THEN RAISE SQLSTATE 'PT422' USING MESSAGE = '举报记录不存在'; END IF;
    PERFORM 1 FROM binhe.neighbor_content WHERE id=report.content_id FOR UPDATE;
    SELECT * INTO report FROM binhe.neighbor_reports WHERE id=item_id FOR UPDATE;
    IF report.status<>'pending' THEN RAISE SQLSTATE 'PT422' USING MESSAGE = '该举报已处理，请刷新'; END IF;
    IF decision='hidden' THEN
      UPDATE binhe.neighbor_content SET status='hidden',review_reason='经物业处理已下架',
        reviewed_by=actor.id,reviewed_at=clock_timestamp() WHERE id=report.content_id AND status='published';
    END IF;
    UPDATE binhe.neighbor_reports SET status=decision,handled_by=actor.id,handled_at=clock_timestamp()
      WHERE content_id=report.content_id AND status='pending' AND (id=report.id OR decision='hidden');
    RETURN to_jsonb(report.id);
  END IF;

  RAISE SQLSTATE 'PT422' USING MESSAGE = '未知操作';
END;
$function$;

REVOKE ALL ON FUNCTION public.binhe_neighborhood(text,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.binhe_neighborhood(text,text,jsonb) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
