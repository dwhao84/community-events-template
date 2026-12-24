-- Confirming a seat again (confirmed -> waitlisted -> confirmed) sends a new confirmation and reminder, and
-- publishing an event again restores the reminders that taking it down cancelled. Existing rows are not changed.
-- The first job keeps its original key; later ones add the number of earlier jobs, so a key never repeats.
CREATE INDEX email_registration ON email_jobs(registration_id,kind);

DROP TRIGGER registration_confirmation;
CREATE TRIGGER registration_confirmation AFTER UPDATE OF status ON registrations WHEN NEW.status<>OLD.status AND NEW.status='confirmed'
 AND NOT EXISTS(SELECT 1 FROM email_jobs WHERE registration_id=NEW.id AND kind='confirmation' AND status IN('pending','processing')) BEGIN
 INSERT OR IGNORE INTO email_jobs(id,registration_id,session_id,kind,unique_key,due_at,created_at,updated_at)
 VALUES(lower(hex(randomblob(16))),NEW.id,NEW.session_id,'confirmation','confirmation:'||NEW.id||':'||NEW.generation||
  CASE WHEN EXISTS(SELECT 1 FROM email_jobs WHERE unique_key='confirmation:'||NEW.id||':'||NEW.generation)
   THEN ':'||(SELECT COUNT(*) FROM email_jobs WHERE registration_id=NEW.id AND kind='confirmation') ELSE '' END,
  NEW.updated_at,NEW.updated_at,NEW.updated_at);
END;

DROP TRIGGER registration_reminder;
CREATE TRIGGER registration_reminder AFTER UPDATE OF status ON registrations WHEN NEW.status<>OLD.status AND NEW.status='confirmed'
 AND NOT EXISTS(SELECT 1 FROM email_jobs WHERE registration_id=NEW.id AND kind='reminder' AND status IN('pending','processing')) BEGIN
 INSERT OR IGNORE INTO email_jobs(id,registration_id,session_id,kind,unique_key,due_at,created_at,updated_at)
 SELECT lower(hex(randomblob(16))),NEW.id,NEW.session_id,'reminder','reminder:'||NEW.id||':'||NEW.generation||':'||s.revision||
  CASE WHEN EXISTS(SELECT 1 FROM email_jobs WHERE unique_key='reminder:'||NEW.id||':'||NEW.generation||':'||s.revision)
   THEN ':'||(SELECT COUNT(*) FROM email_jobs WHERE registration_id=NEW.id AND kind='reminder') ELSE '' END,
  s.reminder_at,NEW.updated_at,NEW.updated_at
 FROM event_sessions s WHERE s.id=NEW.session_id AND s.reminder_enabled=1 AND s.reminder_at>NEW.updated_at;
END;

-- Entries an organizer saved without notification (confirmation cancelled before any attempt) stay silent.
CREATE TRIGGER event_restore_reminders AFTER UPDATE OF status ON events WHEN NEW.status='published' AND OLD.status<>'published' BEGIN
 INSERT OR IGNORE INTO email_jobs(id,registration_id,session_id,kind,unique_key,due_at,created_at,updated_at)
 SELECT lower(hex(randomblob(16))),r.id,s.id,'reminder','reminder:'||r.id||':'||r.generation||':'||s.revision||
  CASE WHEN EXISTS(SELECT 1 FROM email_jobs WHERE unique_key='reminder:'||r.id||':'||r.generation||':'||s.revision)
   THEN ':'||(SELECT COUNT(*) FROM email_jobs WHERE registration_id=r.id AND kind='reminder') ELSE '' END,
  s.reminder_at,NEW.updated_at,NEW.updated_at
 FROM registrations r JOIN event_sessions s ON s.id=r.session_id
 WHERE s.event_id=NEW.id AND s.status='published' AND s.reminder_enabled=1 AND s.reminder_at>NEW.updated_at AND r.status='confirmed'
  AND NOT EXISTS(SELECT 1 FROM email_jobs WHERE registration_id=r.id AND kind='reminder' AND status IN('pending','processing'))
  AND NOT (r.created_by_admin IS NOT NULL
   AND EXISTS(SELECT 1 FROM email_jobs WHERE registration_id=r.id AND kind='confirmation' AND status='cancelled' AND attempts=0)
   AND NOT EXISTS(SELECT 1 FROM email_jobs WHERE registration_id=r.id AND kind='confirmation' AND status<>'cancelled'));
END;
