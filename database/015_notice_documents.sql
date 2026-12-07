BEGIN;

CREATE TABLE IF NOT EXISTS binhe.notice_documents (
  notice_id integer PRIMARY KEY REFERENCES binhe.notices(id) ON DELETE CASCADE,
  object_key text NOT NULL CHECK (object_key ~ '^notice-doc-[a-f0-9]{64}\.(pdf|docx)$'),
  file_name text NOT NULL CHECK (length(file_name) BETWEEN 1 AND 120 AND file_name ~* '\.(pdf|docx)$')
);
REVOKE ALL ON TABLE binhe.notice_documents FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.binhe_notice_documents(operation text, caller text, input jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE
  actor binhe.accounts%ROWTYPE;
  previous_id integer;
  previous_doc binhe.notice_documents%ROWTYPE;
  document_key text := input->>'documentKey';
  document_name text := input->>'documentName';
  result jsonb;
BEGIN
  IF operation = 'noticePublish' THEN
    -- Match the lock used by binhe_publish_notice so retries cannot attach a different file.
    SELECT * INTO actor FROM binhe.accounts WHERE openid=caller FOR UPDATE;
    IF actor.role IS DISTINCT FROM 'office' OR actor.active IS DISTINCT FROM true THEN
      RAISE SQLSTATE 'PT422' USING MESSAGE = '仅物业账号可以发布通知';
    END IF;
    IF (document_key IS NULL) <> (document_name IS NULL)
      OR (document_key IS NOT NULL AND (
        document_key !~ '^notice-doc-[a-f0-9]{64}\.(pdf|docx)$'
        OR length(document_name) NOT BETWEEN 1 AND 120
        OR document_name !~* '\.(pdf|docx)$'
        OR split_part(document_key, '.', 2) IS DISTINCT FROM lower(regexp_replace(document_name, '^.*\.', ''))
      )) THEN
      RAISE SQLSTATE 'PT422' USING MESSAGE = '请重新选择通知文档';
    END IF;
    SELECT p.notice_id INTO previous_id FROM binhe.notice_publications p
      WHERE p.account_id=actor.id AND p.request_id=input->>'requestId';
    IF previous_id IS NOT NULL THEN
      SELECT * INTO previous_doc FROM binhe.notice_documents WHERE notice_id=previous_id;
      IF previous_doc.object_key IS DISTINCT FROM document_key OR previous_doc.file_name IS DISTINCT FROM document_name THEN
        RAISE SQLSTATE 'PT422' USING MESSAGE = '通知附件已变化，请重新提交';
      END IF;
    END IF;
    result := public.binhe_publish_notice(operation,caller,input);
    IF result IS NOT NULL AND previous_id IS NULL AND document_key IS NOT NULL THEN
      INSERT INTO binhe.notice_documents(notice_id,object_key,file_name)
        VALUES ((result #>> '{}')::integer, document_key, document_name);
    END IF;
    RETURN result;
  END IF;

  SELECT * INTO actor FROM binhe.accounts WHERE openid=caller;
  IF operation = 'checkOffice' THEN
    IF actor.role IS DISTINCT FROM 'office' OR actor.active IS DISTINCT FROM true THEN
      RAISE SQLSTATE 'PT422' USING MESSAGE = '仅物业账号可以添加通知文档';
    END IF;
    RETURN 'true'::jsonb;
  ELSIF operation = 'notices' THEN
    result := public.binhe_notice_content(operation,caller,input);
    IF actor.active IS DISTINCT FROM true THEN RETURN result; END IF;
    RETURN (
      SELECT coalesce(jsonb_agg(
        CASE WHEN d.file_name IS NULL THEN item ELSE item || jsonb_build_object('document_name', d.file_name) END
        ORDER BY ordinality), '[]'::jsonb)
      FROM jsonb_array_elements(result) WITH ORDINALITY AS n(item, ordinality)
      LEFT JOIN binhe.notice_documents d ON d.notice_id=(item->>'id')::integer
    );
  ELSIF operation = 'noticeDocument' THEN
    IF actor.active IS DISTINCT FROM true THEN
      RAISE SQLSTATE 'PT422' USING MESSAGE = '加入小区后可查看通知附件';
    END IF;
    SELECT jsonb_build_object('key', d.object_key, 'expires_at', n.expires_at) INTO result
      FROM binhe.visible_notices n JOIN binhe.notice_documents d ON d.notice_id=n.id
      WHERE n.id=(input->>'id')::integer;
    IF NOT FOUND THEN
      RAISE SQLSTATE 'PT422' USING MESSAGE = '这条通知的附件已不可用';
    END IF;
    RETURN result;
  END IF;
  RAISE SQLSTATE 'PT422' USING MESSAGE = '未知操作';
END;
$function$;

REVOKE ALL ON FUNCTION public.binhe_notice_documents(text,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.binhe_notice_documents(text,text,jsonb) TO service_role;
NOTIFY pgrst, 'reload schema';

COMMIT;
