-- Optional tracker tokens for OBS nether snapshots that include NPH.
-- Apply after obs-nether-revisions.sql in the PaceStats database. The separate
-- token table keeps tracker-only writes from invalidating snapshots with NPH
-- disabled. Apply serially with the mysql client in batch mode without
-- --force. The migration stops on a failed preflight and keeps any existing
-- pace INSERT trigger. A missing marker makes the app use full NPH reads.
-- The migration account needs TRIGGER and SELECT on pace and nethers,
-- CREATE TEMPORARY TABLES, and access to both revision tables. The app needs
-- SELECT on obs_nph_revisions. Check your binary logging privileges.
-- Applying the migration audits tracker links twice without locking source
-- rows. Creating triggers still takes brief metadata locks on both tables.
-- Delete the marker below before changing triggers or foreign keys, disabling
-- foreign key checks for maintenance, or replacing/truncating either source
-- table. Reapply this file after maintenance to publish a new epoch. Keep
-- revision rows for as long as a snapshot might reference them. Triggers also
-- clear the marker for FK-disabled writes that could create an orphan. This
-- does not cover unmanaged DDL, imports that bypass triggers, or restores.

CREATE TABLE IF NOT EXISTS obs_nph_revisions (
    uuid VARCHAR(36) NOT NULL,
    token CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    PRIMARY KEY (uuid)
) ENGINE=InnoDB;

SET autocommit=1;
DELETE FROM obs_nph_revisions WHERE uuid='';
DELETE FROM obs_nph_revisions WHERE uuid=':fk-audit';

-- A new pace row cannot expose an existing tracker when this exact FK is
-- enforced and the tracker table has no orphans. A restrictive or cascading
-- FK is valid. Other cascading paths could bypass these row triggers.
SET @obs_nph_run_fk = (
    SELECT CASE WHEN COUNT(*)=1 THEN MAX(fk.CONSTRAINT_NAME) END
    FROM information_schema.REFERENTIAL_CONSTRAINTS AS fk
    WHERE fk.CONSTRAINT_SCHEMA=DATABASE()
      AND fk.TABLE_NAME='nethers' AND fk.REFERENCED_TABLE_NAME='pace'
      AND fk.UPDATE_RULE IN ('CASCADE', 'NO ACTION', 'RESTRICT')
      AND fk.DELETE_RULE IN ('CASCADE', 'NO ACTION', 'RESTRICT')
      AND (
          SELECT COUNT(*)=1 AND SUM(
              fk_column.COLUMN_NAME='runId'
              AND fk_column.REFERENCED_TABLE_SCHEMA=DATABASE()
              AND fk_column.REFERENCED_COLUMN_NAME='id'
          )=1
          FROM information_schema.KEY_COLUMN_USAGE AS fk_column
          WHERE fk_column.CONSTRAINT_SCHEMA=fk.CONSTRAINT_SCHEMA
            AND fk_column.TABLE_NAME=fk.TABLE_NAME
            AND fk_column.CONSTRAINT_NAME=fk.CONSTRAINT_NAME
      )
);

-- A duplicate in this temporary table stops a normal mysql batch with the
-- failed check in the error text. No trigger DDL has run at this point.
CREATE TEMPORARY TABLE obs_nph_migration_checks (
    failed_check VARCHAR(128) NOT NULL PRIMARY KEY
);
INSERT INTO obs_nph_migration_checks (failed_check) VALUES
    ('NPH requires enabled checks and the nethers.runId foreign key'),
    ('NPH revision install found orphan nethers rows'),
    ('NPH revision install could not verify safe activation');

INSERT INTO obs_nph_migration_checks (failed_check)
SELECT 'NPH requires enabled checks and the nethers.runId foreign key'
WHERE @@SESSION.foreign_key_checks=0 OR @@GLOBAL.foreign_key_checks=0
   OR @obs_nph_run_fk IS NULL
   OR NOT EXISTS (
       SELECT 1 FROM information_schema.STATISTICS AS parent_key
       WHERE parent_key.TABLE_SCHEMA=DATABASE() AND parent_key.TABLE_NAME='pace'
       GROUP BY parent_key.INDEX_NAME
       HAVING COUNT(*)=1 AND SUM(parent_key.COLUMN_NAME='id'
           AND parent_key.NON_UNIQUE=0 AND parent_key.SUB_PART IS NULL)=1
   )
   OR NOT EXISTS (
       SELECT 1 FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='nethers'
         AND COLUMN_NAME='runId' AND IS_NULLABLE='NO'
   )
   OR EXISTS (
       SELECT 1
       FROM information_schema.REFERENTIAL_CONSTRAINTS AS fk
       WHERE fk.CONSTRAINT_SCHEMA=DATABASE()
         AND fk.TABLE_NAME IN ('pace', 'nethers')
         AND (fk.UPDATE_RULE NOT IN ('NO ACTION', 'RESTRICT') OR fk.DELETE_RULE NOT IN ('NO ACTION', 'RESTRICT'))
         AND NOT (fk.TABLE_NAME='nethers' AND fk.CONSTRAINT_NAME=@obs_nph_run_fk)
   )
   OR (
       SELECT COUNT(*)
       FROM information_schema.TABLES
       WHERE TABLE_SCHEMA=DATABASE()
         AND TABLE_NAME IN ('pace', 'nethers', 'obs_nph_revisions')
         AND ENGINE='InnoDB'
   )<>3
   OR NOT EXISTS (
       SELECT 1
       FROM information_schema.COLUMNS AS source
       JOIN information_schema.COLUMNS AS revision
         ON revision.TABLE_SCHEMA=source.TABLE_SCHEMA
         AND revision.COLUMN_TYPE=source.COLUMN_TYPE
         AND revision.COLLATION_NAME=source.COLLATION_NAME
       WHERE source.TABLE_SCHEMA=DATABASE()
         AND source.TABLE_NAME='nethers' AND source.COLUMN_NAME='uuid'
         AND revision.TABLE_NAME='obs_nph_revisions' AND revision.COLUMN_NAME='uuid'
   )
   OR NOT EXISTS (SELECT 1 FROM obs_nether_revisions WHERE uuid='');

SET @obs_nph_orphan_free = NOT EXISTS (
    SELECT 1 FROM nethers AS tracker
    LEFT JOIN pace AS run ON run.id=tracker.runId
    WHERE run.id IS NULL
);
INSERT INTO obs_nph_migration_checks (failed_check)
SELECT 'NPH revision install found orphan nethers rows'
WHERE NOT @obs_nph_orphan_free;

DROP TRIGGER IF EXISTS trg_nethers_obs_nph_insert;
DROP TRIGGER IF EXISTS trg_nethers_obs_nph_update;
DROP TRIGGER IF EXISTS trg_nethers_obs_nph_delete;
DROP TRIGGER IF EXISTS trg_pace_obs_nph_update;
DROP TRIGGER IF EXISTS trg_pace_obs_nph_delete;

DELIMITER $$

CREATE TRIGGER trg_nethers_obs_nph_insert
AFTER INSERT ON nethers
FOR EACH ROW
BEGIN
    IF @@SESSION.foreign_key_checks=0 THEN
        DELETE FROM obs_nph_revisions WHERE uuid=':fk-audit';
        DELETE FROM obs_nph_revisions WHERE uuid='';
    END IF;
    IF NEW.uuid NOT IN ('', ':fk-audit') THEN
        INSERT INTO obs_nph_revisions (uuid, token)
        VALUES (NEW.uuid, UUID())
        ON DUPLICATE KEY UPDATE token=UUID();
    END IF;
END$$

CREATE TRIGGER trg_nethers_obs_nph_delete
AFTER DELETE ON nethers
FOR EACH ROW
BEGIN
    IF OLD.uuid NOT IN ('', ':fk-audit') THEN
        INSERT INTO obs_nph_revisions (uuid, token)
        VALUES (OLD.uuid, UUID())
        ON DUPLICATE KEY UPDATE token=UUID();
    END IF;
END$$

CREATE TRIGGER trg_nethers_obs_nph_update
AFTER UPDATE ON nethers
FOR EACH ROW
BEGIN
    IF OLD.runId <> NEW.runId AND @@SESSION.foreign_key_checks=0 THEN
        DELETE FROM obs_nph_revisions WHERE uuid=':fk-audit';
        DELETE FROM obs_nph_revisions WHERE uuid='';
    END IF;
    IF NOT (OLD.uuid <=> NEW.uuid)
        OR OLD.id <> NEW.id
        OR OLD.runId <> NEW.runId
        OR NOT (OLD.insertTime <=> NEW.insertTime)
        OR OLD.wallTime <> NEW.wallTime
        OR OLD.playTime <> NEW.playTime THEN
        INSERT INTO obs_nph_revisions (uuid, token)
        SELECT affected.uuid, UUID()
        FROM (SELECT OLD.uuid AS uuid UNION SELECT NEW.uuid AS uuid) AS affected
        WHERE affected.uuid NOT IN ('', ':fk-audit')
        ORDER BY affected.uuid
        ON DUPLICATE KEY UPDATE token=UUID();
    END IF;
END$$

-- InnoDB cascades do not fire child triggers. Read both join keys before the
-- parent row changes and use a current read so a repeatable-read transaction
-- cannot miss a tracker committed after its snapshot. Twitch presence changes
-- can also affect the tracker owner's overlay when the two owners differ.
CREATE TRIGGER trg_pace_obs_nph_update
BEFORE UPDATE ON pace
FOR EACH ROW
BEGIN
    IF OLD.id <> NEW.id AND @@SESSION.foreign_key_checks=0 THEN
        DELETE FROM obs_nph_revisions WHERE uuid=':fk-audit';
        DELETE FROM obs_nph_revisions WHERE uuid='';
    END IF;
    IF OLD.id <> NEW.id OR (OLD.twitch IS NULL) <> (NEW.twitch IS NULL) THEN
        INSERT INTO obs_nph_revisions (uuid, token)
        SELECT uuid, UUID()
        FROM nethers
        WHERE runId IN (OLD.id, NEW.id) AND uuid NOT IN ('', ':fk-audit')
        ORDER BY uuid
        LOCK IN SHARE MODE
        ON DUPLICATE KEY UPDATE token=UUID();
    END IF;
END$$

CREATE TRIGGER trg_pace_obs_nph_delete
BEFORE DELETE ON pace
FOR EACH ROW
BEGIN
    IF @@SESSION.foreign_key_checks=0 THEN
        DELETE FROM obs_nph_revisions WHERE uuid=':fk-audit';
        DELETE FROM obs_nph_revisions WHERE uuid='';
    END IF;
    INSERT INTO obs_nph_revisions (uuid, token)
    SELECT uuid, UUID()
    FROM nethers
    WHERE runId=OLD.id AND uuid NOT IN ('', ':fk-audit')
    LOCK IN SHARE MODE
    ON DUPLICATE KEY UPDATE token=UUID();
END$$

DELIMITER ;

-- Recheck after installing every invalidation trigger, with the legacy INSERT
-- hook still in place. An FK-disabled write after the audit starts removes
-- its token. Final publication locks only that token; such a writer either
-- prevents publication or clears the epoch before its data becomes visible.
SET @obs_nph_audit_token=UUID();
INSERT INTO obs_nph_revisions (uuid, token) VALUES (':fk-audit', @obs_nph_audit_token);
SET @obs_nph_orphan_free = NOT EXISTS (
    SELECT 1 FROM nethers AS tracker
    LEFT JOIN pace AS run ON run.id=tracker.runId
    WHERE run.id IS NULL
);

START TRANSACTION;
SET @obs_nph_current_audit_token = (
    SELECT token FROM obs_nph_revisions WHERE uuid=':fk-audit' FOR UPDATE
);
INSERT INTO obs_nph_revisions (uuid, token)
SELECT '', UUID()
WHERE @obs_nph_orphan_free
AND @obs_nph_current_audit_token=@obs_nph_audit_token
AND @@SESSION.foreign_key_checks=1 AND @@GLOBAL.foreign_key_checks=1
AND EXISTS (SELECT 1 FROM obs_nether_revisions WHERE uuid='')
AND (
    SELECT COUNT(*)
    FROM information_schema.TRIGGERS
    WHERE TRIGGER_SCHEMA=DATABASE()
      AND (EVENT_OBJECT_TABLE, ACTION_TIMING, EVENT_MANIPULATION, TRIGGER_NAME) IN (
          ('nethers', 'AFTER', 'INSERT', 'trg_nethers_obs_nph_insert'),
          ('nethers', 'AFTER', 'UPDATE', 'trg_nethers_obs_nph_update'),
          ('nethers', 'AFTER', 'DELETE', 'trg_nethers_obs_nph_delete'),
          ('pace', 'BEFORE', 'UPDATE', 'trg_pace_obs_nph_update'),
          ('pace', 'BEFORE', 'DELETE', 'trg_pace_obs_nph_delete')
      )
)=5
AND EXISTS (
    SELECT 1
    FROM information_schema.KEY_COLUMN_USAGE
    WHERE CONSTRAINT_SCHEMA=DATABASE() AND CONSTRAINT_NAME=@obs_nph_run_fk
      AND TABLE_NAME='nethers' AND COLUMN_NAME='runId'
      AND REFERENCED_TABLE_SCHEMA=DATABASE() AND REFERENCED_TABLE_NAME='pace' AND REFERENCED_COLUMN_NAME='id'
);
DELETE FROM obs_nph_revisions WHERE uuid=':fk-audit';
COMMIT;

INSERT INTO obs_nph_migration_checks (failed_check)
SELECT 'NPH revision install could not verify safe activation'
WHERE NOT EXISTS (SELECT 1 FROM obs_nph_revisions WHERE uuid='');

-- The original missing-run lookup gap-locked the end of the nethers.runId
-- index. The enforced FK and clean audit make the lookup unnecessary.
DROP TRIGGER IF EXISTS trg_pace_obs_nph_insert;
DROP TEMPORARY TABLE obs_nph_migration_checks;

-- A successful install returns one row. An empty result leaves NPH snapshots
-- on full reads and does not affect validation for snapshots with NPH off.
SELECT token AS installation_epoch FROM obs_nph_revisions WHERE uuid='';
