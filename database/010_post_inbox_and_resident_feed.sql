BEGIN;

CREATE INDEX IF NOT EXISTS neighbor_hidden_post_inbox
  ON binhe.neighbor_content (owner_id, reviewed_at DESC, id DESC)
  WHERE kind='post' AND status='hidden';

CREATE OR REPLACE FUNCTION public.binhe_post_views(operation text, caller text, input jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE
  actor binhe.accounts%ROWTYPE;
BEGIN
  SELECT * INTO actor FROM binhe.accounts WHERE openid=caller AND active;
  IF operation='postInbox' THEN
    IF actor.role IS DISTINCT FROM 'resident' THEN RETURN '[]'::jsonb; END IF;
    RETURN (
      SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'reason',p.review_reason,
        'excerpt',left(p.body,60),'time',p.reviewed_at) ORDER BY p.reviewed_at DESC NULLS LAST,p.id DESC),'[]'::jsonb)
      FROM (SELECT id,review_reason,body,reviewed_at FROM binhe.neighbor_content
        WHERE owner_id=actor.id AND kind='post' AND status='hidden'
        ORDER BY reviewed_at DESC NULLS LAST,id DESC LIMIT 10) p
    );
  END IF;

  IF operation='residentFeed' AND actor.role='resident' THEN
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
        AND (status='published' OR (owner_id=actor.id AND status IN ('pending','rejected')))
        ORDER BY id DESC LIMIT 20) p
      JOIN binhe.accounts a ON a.id=p.owner_id
    );
  END IF;
  RAISE SQLSTATE 'PT422' USING MESSAGE = '当前账号无法查看邻里动态';
END;
$function$;

REVOKE ALL ON FUNCTION public.binhe_post_views(text,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.binhe_post_views(text,text,jsonb) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
