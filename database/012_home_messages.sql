BEGIN;

CREATE TABLE IF NOT EXISTS binhe.home_message_reads (
  account_id integer NOT NULL REFERENCES binhe.accounts,
  message_key text NOT NULL,
  PRIMARY KEY (account_id, message_key)
);

CREATE OR REPLACE VIEW binhe.home_message_events AS
  SELECT 'post-' || c.id AS message_key, c.owner_id AS recipient_id, 'postHidden'::text AS kind,
    NULL::integer AS aid_id, c.reviewed_at AS happened_at, left(c.body, 60) AS excerpt, c.review_reason AS reason
  FROM binhe.neighbor_content c WHERE c.kind='post' AND c.status='hidden' AND c.reviewed_at IS NOT NULL
  UNION ALL
  SELECT 'aid-review-' || c.id || '-' || c.status, c.owner_id,
    CASE c.status WHEN 'published' THEN 'aidPublished' WHEN 'rejected' THEN 'aidRejected' ELSE 'aidHidden' END,
    a.content_id, c.reviewed_at, a.title, c.review_reason
  FROM binhe.neighbor_content c JOIN binhe.neighbor_aid a ON a.content_id=c.id
  WHERE c.status IN ('published','rejected','hidden') AND c.reviewed_at IS NOT NULL
  UNION ALL
  SELECT 'aid-event-' || e.id, recipient.account_id,
    CASE e.action WHEN 'take' THEN CASE WHEN recipient.account_id=e.actor_id THEN 'aidAccepted' ELSE 'aidTaken' END
      WHEN 'giveup' THEN 'aidReopened'
      WHEN 'helped' THEN 'aidNeedsConfirmation'
      WHEN 'confirm' THEN CASE WHEN recipient.account_id=c.owner_id THEN 'aidConfirmed' ELSE 'aidCompleted' END
      ELSE 'aidThanked' END,
    a.content_id, e.created_at, a.title, NULL::text
  FROM binhe.neighbor_aid_events e
  JOIN binhe.neighbor_aid a ON a.content_id=e.content_id
  JOIN binhe.neighbor_content c ON c.id=a.content_id
  CROSS JOIN LATERAL (VALUES
    (CASE WHEN e.action IN ('confirm','thank') THEN a.helper_id ELSE c.owner_id END),
    (CASE e.action WHEN 'confirm' THEN c.owner_id WHEN 'take' THEN e.actor_id END)
  ) recipient(account_id)
  WHERE c.status='published' AND recipient.account_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.binhe_home_messages(operation text, caller text, input jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE
  recipient integer;
  requested_key text := input->>'key';
BEGIN
  SELECT id INTO recipient FROM binhe.accounts WHERE openid=caller AND active AND role IN ('resident','office');
  IF operation='list' THEN
    RETURN (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'key', m.message_key, 'kind', m.kind, 'aidId', m.aid_id, 'time', m.happened_at,
        'excerpt', m.excerpt, 'reason', m.reason, 'unread', r.message_key IS NULL
      ) ORDER BY m.happened_at DESC, m.message_key DESC), '[]'::jsonb)
      FROM (SELECT * FROM binhe.home_message_events WHERE recipient_id=recipient
        ORDER BY happened_at DESC, message_key DESC LIMIT 20) m
      LEFT JOIN binhe.home_message_reads r ON r.account_id=recipient AND r.message_key=m.message_key
    );
  END IF;
  IF operation='read' AND EXISTS (
    SELECT 1 FROM binhe.home_message_events WHERE recipient_id=recipient AND message_key=requested_key
  ) THEN
    INSERT INTO binhe.home_message_reads (account_id, message_key)
      VALUES (recipient, requested_key) ON CONFLICT DO NOTHING;
    RETURN 'true'::jsonb;
  END IF;
  RAISE SQLSTATE 'PT422' USING MESSAGE = '这条消息暂不可用';
END;
$function$;

REVOKE ALL ON FUNCTION public.binhe_home_messages(text,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.binhe_home_messages(text,text,jsonb) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
