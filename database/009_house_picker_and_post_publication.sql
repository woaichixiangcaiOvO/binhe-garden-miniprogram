BEGIN;

CREATE OR REPLACE FUNCTION public.binhe_house_picker(operation text, caller text, input jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM binhe.accounts WHERE openid=caller AND active AND role='office') THEN
    RAISE SQLSTATE 'PT422' USING MESSAGE = '仅物业可选择发码房屋';
  END IF;
  RETURN (
    WITH addresses AS (
      SELECT h.id, parts[1]::integer AS building, parts[2]::integer AS unit, parts[3] AS room,
        count(*) OVER (PARTITION BY parts[1],parts[2],parts[3]) AS matches
      FROM binhe.homes h
      CROSS JOIN LATERAL regexp_match(btrim(h.address),
        '^([1-9][0-9]{0,3})[[:space:]]*[幢栋][[:space:]]*([1-9][0-9]{0,2})[[:space:]]*单元[[:space:]]*([0-9]{3,5})[[:space:]]*室?$') AS parts
      WHERE parts IS NOT NULL
    )
    SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'building',building,'unit',unit,'room',room)
      ORDER BY building,unit,room::integer,id),'[]'::jsonb)
    FROM addresses WHERE matches=1
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.binhe_post_options(operation text, caller text, input jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE
  actor binhe.accounts%ROWTYPE;
  post_id integer;
  reason text := btrim(coalesce(input->>'reason',''));
  cursor_id integer := (input->>'beforeId')::integer;
BEGIN
  IF operation IN ('postPublish','hidePost') THEN
    SELECT * INTO actor FROM binhe.accounts WHERE openid=caller FOR UPDATE;
  ELSE
    SELECT * INTO actor FROM binhe.accounts WHERE openid=caller;
  END IF;
  IF actor.active IS DISTINCT FROM true OR actor.role NOT IN ('resident','office') THEN
    RAISE SQLSTATE 'PT422' USING MESSAGE = '当前账号无法查看或管理邻里动态';
  END IF;
  IF operation='postPublish' THEN
    post_id := (public.binhe_neighborhood('postCreate',caller,input)#>>'{}')::integer;
    UPDATE binhe.neighbor_content SET status='published'
      WHERE id=post_id AND owner_id=actor.id AND kind='post' AND status='pending';
    RETURN to_jsonb(post_id);
  END IF;
  IF operation='postAssets' THEN
    IF jsonb_typeof(input->'ids') IS DISTINCT FROM 'array' OR jsonb_array_length(input->'ids')>60 THEN
      RAISE SQLSTATE 'PT422' USING MESSAGE = '照片请求无效';
    END IF;
    RETURN (
      SELECT coalesce(jsonb_object_agg(c.id::text,to_jsonb(c.photo_keys)),'{}'::jsonb)
      FROM binhe.neighbor_content c WHERE c.id IN (
        SELECT id::integer FROM jsonb_array_elements_text(input->'ids') requested(id)
      ) AND c.kind='post' AND cardinality(c.photo_keys)>0
        AND (actor.role='office' OR c.status='published' OR (c.owner_id=actor.id AND c.status IN ('pending','rejected')))
    );
  END IF;
  IF actor.role<>'office' THEN RAISE SQLSTATE 'PT422' USING MESSAGE = '仅物业可管理已发布的动态'; END IF;
  IF operation='publishedPosts' THEN
    RETURN (
      SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.id,'kind',c.kind,'body',c.body,'author',a.name,
        'created_at',c.created_at,'photoCount',cardinality(c.photo_keys)) ORDER BY c.id DESC),'[]'::jsonb)
      FROM (SELECT * FROM binhe.neighbor_content WHERE kind='post' AND status='published'
        AND (cursor_id IS NULL OR id<cursor_id) ORDER BY id DESC LIMIT 20) c
      JOIN binhe.accounts a ON a.id=c.owner_id
    );
  END IF;
  IF operation='hidePost' THEN
    post_id := (input->>'id')::integer;
    IF length(reason) NOT BETWEEN 1 AND 160 THEN RAISE SQLSTATE 'PT422' USING MESSAGE = '请填写下架原因'; END IF;
    UPDATE binhe.neighbor_content SET status='hidden',review_reason=reason,reviewed_by=actor.id,reviewed_at=clock_timestamp()
      WHERE id=post_id AND kind='post' AND status='published';
    IF NOT FOUND THEN
      IF EXISTS (SELECT 1 FROM binhe.neighbor_content WHERE id=post_id AND kind='post' AND status='hidden') THEN
        RETURN to_jsonb(post_id);
      END IF;
      RAISE SQLSTATE 'PT422' USING MESSAGE = '该动态已变化，请刷新';
    END IF;
    UPDATE binhe.neighbor_reports SET status='hidden',handled_by=actor.id,handled_at=clock_timestamp()
      WHERE status='pending' AND (content_id=post_id OR content_id IN (
        SELECT id FROM binhe.neighbor_content WHERE parent_id=post_id
      ));
    RETURN to_jsonb(post_id);
  END IF;
  RAISE SQLSTATE 'PT422' USING MESSAGE = '未知动态操作';
END;
$function$;

REVOKE ALL ON FUNCTION public.binhe_house_picker(text,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.binhe_house_picker(text,text,jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.binhe_post_options(text,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.binhe_post_options(text,text,jsonb) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
