-- Read-only inventory. Change the bucket name only if the environment uses a different private photo bucket.
WITH attached AS (
  SELECT photo_key FROM binhe.repair_events WHERE photo_key IS NOT NULL
  UNION ALL
  SELECT photo_key FROM binhe.notice_publications WHERE photo_key IS NOT NULL
  UNION ALL
  SELECT unnest(photo_keys) FROM binhe.neighbor_content WHERE kind='post'
  UNION ALL
  SELECT object_key FROM binhe.notice_documents
)
SELECT o.name AS object_key, o.created_at, o.updated_at,
  EXISTS (SELECT 1 FROM binhe.neighbor_uploads u WHERE u.photo_key=o.name) AS has_pending_upload
FROM storage.objects o
WHERE o.bucket_id='repair-photos'
  AND (o.name ~ '^((notice|post)-)?[a-f0-9]{64}\.(jpg|png)$'
    OR o.name ~ '^notice-(draft|doc)-[a-f0-9]{64}\.(pdf|docx)$')
  AND greatest(o.created_at, o.updated_at) < statement_timestamp()-interval '7 days'
  AND NOT EXISTS (SELECT 1 FROM attached a WHERE a.photo_key=o.name)
ORDER BY o.created_at,o.name
LIMIT 100;
