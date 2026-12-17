-- On-site registration stays open for a session already in progress after midnight (Asia/Taipei):
-- same-day OR already started. Same trigger as 0003 otherwise.
DROP TRIGGER registration_insert_state_guard;
CREATE TRIGGER registration_insert_state_guard BEFORE INSERT ON registrations
WHEN NOT EXISTS (
 SELECT 1 FROM event_sessions s JOIN events e ON e.id=s.event_id JOIN form_versions f ON f.id=NEW.form_id
 WHERE s.id=NEW.session_id AND s.status='published' AND e.status='published' AND e.deleted_at IS NULL AND f.status='published' AND f.event_id=e.id
 AND (
  (NEW.registration_source='online' AND NEW.created_by_admin IS NULL AND e.hidden=0 AND f.id=COALESCE(s.form_id,e.default_form_id) AND s.registration_open=1
   AND s.starts_at>NEW.created_at AND (s.opens_at IS NULL OR s.opens_at<=NEW.created_at) AND (s.closes_at IS NULL OR s.closes_at>NEW.created_at))
  OR
  (NEW.registration_source='online' AND NEW.created_by_admin IS NOT NULL AND f.id=COALESCE(s.form_id,e.default_form_id) AND s.ends_at>NEW.created_at)
  OR
  (NEW.registration_source='onsite' AND NEW.status='confirmed' AND s.ends_at>NEW.created_at
   AND (date(s.starts_at,'+8 hours')=date(NEW.created_at,'+8 hours') OR s.starts_at<=NEW.created_at)
   AND EXISTS (SELECT 1 FROM onsite_registration_forms o WHERE o.session_id=s.id AND o.form_id=f.id AND o.enabled=1)
   AND NEW.consent_at=NEW.created_at
   AND NEW.consent_version=json_extract((SELECT value FROM settings WHERE key='privacy_version'),'$')||':onsite-v1'
   AND json_extract(NEW.consent_json,'$.onsite_consent')=1
   AND (SELECT value FROM settings WHERE key='operating_ready')='true')
 )
)
BEGIN SELECT RAISE(ABORT,'session_or_form_changed'); END;
