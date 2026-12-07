BEGIN;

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
      WITH recipient_messages AS (
        SELECT m.*,
          CASE WHEN m.aid_id IS NULL THEN m.message_key ELSE 'aid-' || m.aid_id END AS topic,
          coalesce(substring(m.message_key FROM '^aid-event-([0-9]+)$')::bigint, 0) AS event_id
        FROM binhe.home_message_events m
        WHERE m.recipient_id=recipient
      ), latest_messages AS (
        SELECT DISTINCT ON (topic) *
        FROM recipient_messages
        ORDER BY topic, happened_at DESC, event_id DESC, message_key DESC
      ), recent_messages AS (
        SELECT * FROM latest_messages
        ORDER BY happened_at DESC, event_id DESC, message_key DESC LIMIT 20
      )
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'key', m.message_key, 'kind', m.kind, 'aidId', m.aid_id, 'time', m.happened_at,
        'excerpt', m.excerpt, 'reason', m.reason, 'unread', r.message_key IS NULL
      ) ORDER BY m.happened_at DESC, m.event_id DESC, m.message_key DESC), '[]'::jsonb)
      FROM recent_messages m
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

NOTIFY pgrst, 'reload schema';
COMMIT;
