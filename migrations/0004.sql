-- A shelf (one camera view) now holds several monitored zones. The old shelves table
-- becomes zones; each existing shelf keeps its id and gets one zone with that same id,
-- so existing analyses, alerts and receipts attach without rewriting ids.
ALTER TABLE shelves RENAME TO zones;
ALTER TABLE zones RENAME CONSTRAINT shelves_pkey TO zones_pkey;

CREATE TABLE shelves (
  id varchar(36) PRIMARY KEY, store_id varchar(36) NOT NULL REFERENCES stores(id),
  identifier varchar(40) NOT NULL, name varchar(120) NOT NULL, location varchar(120) NOT NULL,
  category varchar(120), reference_image_id varchar(36),
  placement_reference_image_id varchar(36), placement_settings jsonb NOT NULL DEFAULT '{}',
  calibration_version integer NOT NULL CHECK (calibration_version >= 0),
  last_error text, last_attempt_at timestamptz, demo boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL);
INSERT INTO shelves
  SELECT id, store_id, identifier, name, location, category, reference_image_id,
    placement_reference_image_id, placement_settings, calibration_version,
    last_error, last_attempt_at, demo, created_at, updated_at
  FROM zones;

ALTER TABLE zones
  DROP CONSTRAINT shelf_reference_ownership,
  DROP CONSTRAINT shelf_placement_ownership,
  DROP CONSTRAINT shelf_analysis_ownership,
  DROP COLUMN store_id, DROP COLUMN identifier, DROP COLUMN location, DROP COLUMN category,
  DROP COLUMN reference_image_id, DROP COLUMN placement_reference_image_id,
  DROP COLUMN placement_settings, DROP COLUMN calibration_version,
  DROP COLUMN last_error, DROP COLUMN last_attempt_at, DROP COLUMN demo;
ALTER TABLE shelves ADD UNIQUE (store_id, identifier);

ALTER TABLE zones
  ADD COLUMN shelf_id varchar(36) REFERENCES shelves(id),
  ADD COLUMN position integer NOT NULL DEFAULT 0 CHECK (position >= 0),
  ADD COLUMN archived_at timestamptz;
UPDATE zones SET shelf_id = id, name = 'Row 1';
ALTER TABLE zones
  ALTER COLUMN shelf_id SET NOT NULL,
  ALTER COLUMN position DROP DEFAULT,
  ADD CONSTRAINT zones_id_shelf_id_key UNIQUE (id, shelf_id);
CREATE INDEX shelf_zones ON zones(shelf_id);

ALTER TABLE shelves
  ADD CONSTRAINT shelf_reference_ownership
    FOREIGN KEY (reference_image_id, id) REFERENCES image_assets(id, shelf_id),
  ADD CONSTRAINT shelf_placement_ownership
    FOREIGN KEY (placement_reference_image_id, id) REFERENCES image_assets(id, shelf_id);

-- shelf_id on these tables keeps its values and now references the new shelves table.
ALTER TABLE image_assets
  DROP CONSTRAINT image_assets_shelf_id_fkey,
  ADD CONSTRAINT image_assets_shelf_id_fkey FOREIGN KEY (shelf_id) REFERENCES shelves(id);
ALTER TABLE analyses
  DROP CONSTRAINT analyses_shelf_id_fkey,
  ADD CONSTRAINT analyses_shelf_id_fkey FOREIGN KEY (shelf_id) REFERENCES shelves(id);
ALTER TABLE alerts
  DROP CONSTRAINT alerts_shelf_id_fkey,
  ADD CONSTRAINT alerts_shelf_id_fkey FOREIGN KEY (shelf_id) REFERENCES shelves(id);
ALTER TABLE ingestion_receipts
  DROP CONSTRAINT ingestion_receipts_shelf_id_fkey,
  ADD CONSTRAINT ingestion_receipts_shelf_id_fkey FOREIGN KEY (shelf_id) REFERENCES shelves(id);

ALTER TABLE analyses ADD COLUMN zone_id varchar(36);
UPDATE analyses SET zone_id = shelf_id;
ALTER TABLE analyses
  ALTER COLUMN zone_id SET NOT NULL,
  ADD CONSTRAINT analyses_id_zone_id_key UNIQUE (id, zone_id),
  ADD CONSTRAINT analysis_zone_ownership
    FOREIGN KEY (zone_id, shelf_id) REFERENCES zones(id, shelf_id);
CREATE INDEX recent_zone_analyses ON analyses(zone_id, created_at DESC);

ALTER TABLE zones ADD CONSTRAINT zone_analysis_ownership
  FOREIGN KEY (latest_valid_analysis_id, id) REFERENCES analyses(id, zone_id);

ALTER TABLE alerts ADD COLUMN zone_id varchar(36);
UPDATE alerts SET zone_id = shelf_id;
ALTER TABLE alerts
  ALTER COLUMN zone_id SET NOT NULL,
  ADD CONSTRAINT alert_zone_ownership
    FOREIGN KEY (zone_id, shelf_id) REFERENCES zones(id, shelf_id),
  ADD CONSTRAINT alert_analysis_zone
    FOREIGN KEY (analysis_id, zone_id) REFERENCES analyses(id, zone_id);
DROP INDEX one_active_alert_per_shelf;
CREATE UNIQUE INDEX one_active_alert_per_zone ON alerts(zone_id)
  WHERE state IN ('Open', 'Acknowledged');
