BEGIN;

CREATE OR REPLACE FUNCTION public.binhe_mutual_aid(operation text, caller text, input jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE
  actor binhe.accounts%ROWTYPE;
  item binhe.neighbor_content%ROWTYPE;
  task binhe.neighbor_aid%ROWTYPE;
  saved binhe.neighbor_requests%ROWTYPE;
  item_id integer := (input->>'id')::integer;
  body_text text := btrim(coalesce(input->>'body',''));
  title_text text := btrim(coalesce(input->>'title',''));
  phone_text text := NULLIF(btrim(coalesce(input->>'phone','')), '');
  request_key text := coalesce(input->>'requestId','');
  fingerprint text := coalesce(input->>'fingerprint','');
  verb text := coalesce(input->>'verb','');
BEGIN
  IF operation IN ('aidCreate','aidChange') THEN
    SELECT * INTO actor FROM binhe.accounts WHERE openid=caller FOR UPDATE;
  ELSE
    SELECT * INTO actor FROM binhe.accounts WHERE openid=caller;
  END IF;
  IF actor.active IS DISTINCT FROM true OR (actor.role IS NULL OR actor.role NOT IN ('resident','office')) THEN
    RAISE SQLSTATE 'PT422' USING MESSAGE = '互助向已登记居民和物业开放';
  END IF;

  IF operation IN ('aidBoard','aidDetail') THEN
    RETURN (
      WITH matching AS (
        SELECT c.id,c.owner_id,c.body,c.status,c.review_reason,c.created_at,t.title,t.state,t.helper_id,t.thanked,t.updated_at,
          EXISTS(SELECT 1 FROM binhe.neighbor_aid_events e WHERE e.content_id=c.id AND e.actor_id=actor.id) AS participated,
          t.contact_phone IS NOT NULL AND t.helper_id=actor.id AND t.state IN ('helping','review') AND c.status='published' AS can_contact
        FROM binhe.neighbor_aid t JOIN binhe.neighbor_content c ON c.id=t.content_id
        WHERE (c.status='published' OR c.owner_id=actor.id OR t.helper_id=actor.id)
          AND (operation<>'aidDetail' OR c.id=item_id)
        ORDER BY t.updated_at DESC,c.id DESC
      ), visible AS (
        SELECT m.* FROM matching m
        WHERE NOT coalesce((input->>'mine')::boolean,false) OR m.owner_id=actor.id OR m.helper_id=actor.id OR m.participated
        LIMIT 40
      ), result AS (
        SELECT coalesce(jsonb_agg(jsonb_build_object(
          'id',m.id,'title',m.title,'body',m.body,'status',m.status,'state',m.state,
          'author',a.name,'created_at',m.created_at,'own',m.owner_id=actor.id,
          'helper',coalesce(m.helper_id=actor.id,false),'participated',m.participated,'canReport',actor.role='resident' AND m.owner_id<>actor.id,'helperName',CASE
            WHEN m.owner_id=actor.id OR m.helper_id=actor.id THEN h.name END,
          'reason',CASE WHEN m.owner_id=actor.id THEN m.review_reason END,
          'thanked',m.thanked,'canContact',coalesce(m.can_contact,false)
          ) ORDER BY m.updated_at DESC,m.id DESC),'[]'::jsonb) AS rows
        FROM visible m JOIN binhe.accounts a ON a.id=m.owner_id LEFT JOIN binhe.accounts h ON h.id=m.helper_id
      )
      SELECT CASE WHEN operation='aidDetail' THEN rows->0 ELSE rows END FROM result);
  END IF;

  IF operation='aidContact' THEN
    SELECT t.* INTO task FROM binhe.neighbor_aid t JOIN binhe.neighbor_content c ON c.id=t.content_id
      WHERE t.content_id=item_id AND t.helper_id=actor.id AND t.state IN ('helping','review')
        AND c.status='published' AND t.contact_phone IS NOT NULL;
    IF NOT FOUND THEN RAISE SQLSTATE 'PT422' USING MESSAGE = '当前无法查看联系方式'; END IF;
    RETURN to_jsonb(task.contact_phone);
  END IF;

  IF operation NOT IN ('aidCreate','aidChange') OR request_key !~ '^[a-zA-Z0-9-]{1,80}$' OR fingerprint='' THEN
    RAISE SQLSTATE 'PT422' USING MESSAGE = '操作编号无效';
  END IF;
  SELECT * INTO saved FROM binhe.neighbor_requests WHERE account_id=actor.id AND request_id=request_key;
  IF FOUND THEN
    IF saved.action<>operation OR saved.fingerprint<>fingerprint THEN
      RAISE SQLSTATE 'PT422' USING MESSAGE = '操作已变化，请重新提交';
    END IF;
    RETURN to_jsonb(saved.content_id);
  END IF;

  IF operation='aidCreate' THEN
    IF length(title_text) NOT BETWEEN 1 AND 50 OR length(body_text) NOT BETWEEN 1 AND 300 THEN
      RAISE SQLSTATE 'PT422' USING MESSAGE = '请填写有效的求助标题和说明';
    END IF;
    IF phone_text IS NOT NULL AND (phone_text !~ '^1[0-9]{10}$' OR input->'consent' IS DISTINCT FROM 'true'::jsonb) THEN
      RAISE SQLSTATE 'PT422' USING MESSAGE = '请填写有效手机号并同意向接单人共享';
    END IF;
    INSERT INTO binhe.neighbor_content(owner_id,kind,body) VALUES(actor.id,'aid',body_text) RETURNING id INTO item_id;
    INSERT INTO binhe.neighbor_aid(content_id,title,contact_phone) VALUES(item_id,title_text,phone_text);
  ELSE
    SELECT * INTO item FROM binhe.neighbor_content WHERE id=item_id AND kind='aid' AND status='published' FOR UPDATE;
    IF NOT FOUND THEN RAISE SQLSTATE 'PT422' USING MESSAGE = '此求助当前无法处理'; END IF;
    SELECT * INTO task FROM binhe.neighbor_aid WHERE content_id=item_id FOR UPDATE;
    IF verb='take' AND task.state='open' AND item.owner_id<>actor.id THEN
      UPDATE binhe.neighbor_aid SET state='helping',helper_id=actor.id,updated_at=clock_timestamp() WHERE content_id=item_id;
    ELSIF verb='giveup' AND task.state='helping' AND task.helper_id=actor.id THEN
      UPDATE binhe.neighbor_aid SET state='open',helper_id=NULL,updated_at=clock_timestamp() WHERE content_id=item_id;
    ELSIF verb='helped' AND task.state='helping' AND task.helper_id=actor.id THEN
      UPDATE binhe.neighbor_aid SET state='review',updated_at=clock_timestamp() WHERE content_id=item_id;
    ELSIF verb='confirm' AND task.state='review' AND item.owner_id=actor.id THEN
      UPDATE binhe.neighbor_aid SET state='done',updated_at=clock_timestamp() WHERE content_id=item_id;
    ELSIF verb='thank' AND task.state='done' AND item.owner_id=actor.id AND NOT task.thanked THEN
      UPDATE binhe.neighbor_aid SET thanked=true,updated_at=clock_timestamp() WHERE content_id=item_id;
    ELSIF verb='take' AND task.helper_id<>actor.id AND task.state IN ('helping','review') THEN
      RAISE SQLSTATE 'PT422' USING MESSAGE = '已被其他人接单，请查看最新状态';
    ELSE
      RAISE SQLSTATE 'PT422' USING MESSAGE = '当前状态无法执行此操作，请刷新';
    END IF;
    INSERT INTO binhe.neighbor_aid_events(content_id,actor_id,action) VALUES(item_id,actor.id,verb);
  END IF;

  INSERT INTO binhe.neighbor_requests(account_id,request_id,action,fingerprint,content_id)
    VALUES(actor.id,request_key,operation,fingerprint,item_id);
  RETURN to_jsonb(item_id);
END;
$function$;

REVOKE ALL ON FUNCTION public.binhe_mutual_aid(text,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.binhe_mutual_aid(text,text,jsonb) TO service_role;
CREATE OR REPLACE FUNCTION binhe.require_independent_aid_review()
RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $function$
BEGIN
  RAISE SQLSTATE 'PT422' USING MESSAGE = '自己发布的求助请由其他物业审核';
END;
$function$;

DROP TRIGGER IF EXISTS independent_aid_review ON binhe.neighbor_content;
CREATE TRIGGER independent_aid_review BEFORE UPDATE OF status ON binhe.neighbor_content
  FOR EACH ROW WHEN (
    OLD.kind='aid' AND OLD.status='pending' AND NEW.status IN ('published','rejected')
    AND NEW.reviewed_by=OLD.owner_id
  )
  EXECUTE FUNCTION binhe.require_independent_aid_review();

NOTIFY pgrst, 'reload schema';
COMMIT;
