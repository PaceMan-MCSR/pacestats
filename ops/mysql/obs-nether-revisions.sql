-- Optional change tokens for conditional OBS nether snapshot reads.
-- Apply serially with the mysql client in the PaceStats database. The app can
-- serve full snapshots with this migration absent or during a reapply.
-- CREATE TRIGGER requires TRIGGER on pace. On servers with binary logging,
-- use the migration account allowed to create triggers. The app needs SELECT
-- on obs_nether_revisions. Trigger creation takes a metadata lock on pace.
-- Keep revision rows for as long as a snapshot might reference them. Before
-- disabling the triggers or replacing/truncating pace, delete the marker
-- below. Reapply this file after maintenance to publish a new epoch.

CREATE TABLE IF NOT EXISTS obs_nether_revisions (
    uuid VARCHAR(36) NOT NULL,
    token CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    PRIMARY KEY (uuid)
) ENGINE=InnoDB;

-- The reserved empty UUID signals that all triggers are installed. Remove it
-- before changing the triggers so an interrupted migration uses full reads.
DELETE FROM obs_nether_revisions WHERE uuid='';

DROP TRIGGER IF EXISTS trg_pace_obs_nether_insert;
DROP TRIGGER IF EXISTS trg_pace_obs_nether_update;
DROP TRIGGER IF EXISTS trg_pace_obs_nether_delete;

DELIMITER $$

CREATE TRIGGER trg_pace_obs_nether_insert
AFTER INSERT ON pace
FOR EACH ROW
BEGIN
    IF NEW.uuid IS NOT NULL AND NEW.uuid <> '' THEN
        INSERT INTO obs_nether_revisions (uuid, token)
        VALUES (NEW.uuid, UUID())
        ON DUPLICATE KEY UPDATE token=UUID();
    END IF;
END$$

CREATE TRIGGER trg_pace_obs_nether_delete
AFTER DELETE ON pace
FOR EACH ROW
BEGIN
    IF OLD.uuid IS NOT NULL AND OLD.uuid <> '' THEN
        INSERT INTO obs_nether_revisions (uuid, token)
        VALUES (OLD.uuid, UUID())
        ON DUPLICATE KEY UPDATE token=UUID();
    END IF;
END$$

CREATE TRIGGER trg_pace_obs_nether_update
AFTER UPDATE ON pace
FOR EACH ROW
BEGIN
    IF NOT (OLD.uuid <=> NEW.uuid)
        OR OLD.id <> NEW.id
        OR NOT (OLD.insertTime <=> NEW.insertTime)
        OR NOT (OLD.nether <=> NEW.nether)
        OR (OLD.twitch IS NULL) <> (NEW.twitch IS NULL) THEN
        -- Ownership moves invalidate both players. Keep the lock order stable.
        INSERT INTO obs_nether_revisions (uuid, token)
        SELECT affected.uuid, UUID()
        FROM (SELECT OLD.uuid AS uuid UNION SELECT NEW.uuid AS uuid) AS affected
        WHERE affected.uuid IS NOT NULL AND affected.uuid <> ''
        ORDER BY affected.uuid
        ON DUPLICATE KEY UPDATE token=UUID();
    END IF;
END$$

DELIMITER ;

INSERT INTO obs_nether_revisions (uuid, token)
SELECT '', UUID()
WHERE (
    SELECT COUNT(*)
    FROM information_schema.TRIGGERS
    WHERE TRIGGER_SCHEMA=DATABASE()
      AND EVENT_OBJECT_TABLE='pace'
      AND ACTION_TIMING='AFTER'
      AND (
          (TRIGGER_NAME='trg_pace_obs_nether_insert' AND EVENT_MANIPULATION='INSERT')
          OR (TRIGGER_NAME='trg_pace_obs_nether_update' AND EVENT_MANIPULATION='UPDATE')
          OR (TRIGGER_NAME='trg_pace_obs_nether_delete' AND EVENT_MANIPULATION='DELETE')
      )
)=3
AND (
    SELECT COUNT(*)
    FROM information_schema.TABLES
    WHERE TABLE_SCHEMA=DATABASE()
      AND TABLE_NAME IN ('pace', 'obs_nether_revisions')
      AND ENGINE='InnoDB'
)=2
AND EXISTS (
    SELECT 1
    FROM information_schema.COLUMNS AS source
    JOIN information_schema.COLUMNS AS revision
      ON revision.TABLE_SCHEMA=source.TABLE_SCHEMA
      AND revision.COLUMN_TYPE=source.COLUMN_TYPE
      AND revision.COLLATION_NAME=source.COLLATION_NAME
    WHERE source.TABLE_SCHEMA=DATABASE()
      AND source.TABLE_NAME='pace' AND source.COLUMN_NAME='uuid'
      AND revision.TABLE_NAME='obs_nether_revisions' AND revision.COLUMN_NAME='uuid'
);

-- A successful install returns one row. An empty result leaves the app on
-- full reads. Check the triggers, transactional engines, and UUID collation.
SELECT token AS installation_epoch FROM obs_nether_revisions WHERE uuid='';
