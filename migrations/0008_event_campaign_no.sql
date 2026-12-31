-- Short, stable event numbers for public event pages (/campaign/1, /campaign/2, ...). Event ids do not change.
ALTER TABLE events ADD COLUMN campaign_no INTEGER;
UPDATE events SET campaign_no=(SELECT COUNT(*) FROM events o WHERE o.created_at<events.created_at OR (o.created_at=events.created_at AND o.id<=events.id));
CREATE UNIQUE INDEX events_campaign_no ON events(campaign_no);
-- Every way of creating an event (wizard, blank, copy, generated SQL) gets the next number here. Deleted events are kept, so numbers are never reused.
CREATE TRIGGER event_campaign_no AFTER INSERT ON events WHEN NEW.campaign_no IS NULL BEGIN
 UPDATE events SET campaign_no=(SELECT COALESCE(MAX(campaign_no),0)+1 FROM events) WHERE id=NEW.id;
END;
