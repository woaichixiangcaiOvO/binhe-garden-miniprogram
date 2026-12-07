BEGIN;

CREATE OR REPLACE FUNCTION binhe.publish_resident_aid()
RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $function$
BEGIN
  IF EXISTS (
    SELECT 1 FROM binhe.accounts
    WHERE id=NEW.owner_id AND role='resident' AND active
  ) THEN
    NEW.status := 'published';
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS publish_resident_aid ON binhe.neighbor_content;
CREATE TRIGGER publish_resident_aid BEFORE INSERT ON binhe.neighbor_content
  FOR EACH ROW WHEN (NEW.kind='aid' AND NEW.status='pending')
  EXECUTE FUNCTION binhe.publish_resident_aid();

COMMIT;
