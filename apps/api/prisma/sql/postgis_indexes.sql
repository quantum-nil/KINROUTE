-- Optional PostGIS Spatial Indexing Setup (R-Tree via GiST)
-- Run this migration on a PostGIS-enabled PostgreSQL database (postgis/postgis:16-3.4)
-- to enable R-tree accelerated nearest-driver & stop-proximity queries.

CREATE EXTENSION IF NOT EXISTS postgis;

-- Add geography point column to driver_profiles for GiST (R-tree) indexing
ALTER TABLE driver_profiles
  ADD COLUMN IF NOT EXISTS geo_location geography(Point, 4326);

UPDATE driver_profiles
SET geo_location = ST_SetSRID(ST_MakePoint("currentLng", "currentLat"), 4326)::geography
WHERE "currentLat" IS NOT NULL AND "currentLng" IS NOT NULL AND geo_location IS NULL;

CREATE INDEX IF NOT EXISTS driver_profiles_geo_gist_idx
  ON driver_profiles
  USING GIST (geo_location);

-- Add geography point column to ride_stops for spatial stop search
ALTER TABLE ride_stops
  ADD COLUMN IF NOT EXISTS geo_location geography(Point, 4326);

UPDATE ride_stops
SET geo_location = ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography
WHERE geo_location IS NULL;

CREATE INDEX IF NOT EXISTS ride_stops_geo_gist_idx
  ON ride_stops
  USING GIST (geo_location);

-- Trigger to keep geo_location synced automatically on driver updates
CREATE OR REPLACE FUNCTION sync_driver_geo_location()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW."currentLat" IS NOT NULL AND NEW."currentLng" IS NOT NULL THEN
    NEW.geo_location := ST_SetSRID(ST_MakePoint(NEW."currentLng", NEW."currentLat"), 4326)::geography;
  ELSE
    NEW.geo_location := NULL;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_sync_driver_geo_location ON driver_profiles;
CREATE TRIGGER trg_sync_driver_geo_location
  BEFORE INSERT OR UPDATE OF "currentLat", "currentLng" ON driver_profiles
  FOR EACH ROW EXECUTE FUNCTION sync_driver_geo_location();
