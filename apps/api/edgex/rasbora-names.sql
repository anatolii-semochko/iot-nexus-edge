-- EdgeX's own database: the names given before the product became Rasbora (2026-12-30) - the profiles
-- NexusEdge-* -> Rasbora-*, the service device-nexus-edge -> device-rasbora. In place, so every device keeps its
-- id, its settings and its admin / operating state. Run by the compose service `edgex-names` before EdgeX's
-- services start, on every `up`; without the old names (a new installation, a second run) it changes nothing.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL client_min_messages = warning;
DO $$
DECLARE
  n int;
BEGIN
  IF to_regclass('core_metadata.device') IS NOT NULL THEN
    LOCK TABLE core_metadata.device, core_metadata.device_profile, core_metadata.device_service IN EXCLUSIVE MODE;
    -- a new name already registered beside its old one (a new device-service started first): the old row stays -
    -- the devices were made with it
    DELETE FROM core_metadata.device_profile a USING core_metadata.device_profile b
      WHERE b.content ->> 'Name' LIKE 'NexusEdge-%'
        AND a.content ->> 'Name' = replace(b.content ->> 'Name', 'NexusEdge-', 'Rasbora-');
    DELETE FROM core_metadata.device_service a
      WHERE a.content ->> 'Name' = 'device-rasbora'
        AND EXISTS (SELECT 1 FROM core_metadata.device_service WHERE content ->> 'Name' = 'device-nexus-edge');
    UPDATE core_metadata.device_profile
      SET content = content || jsonb_build_object('Name', replace(content ->> 'Name', 'NexusEdge-', 'Rasbora-'))
        || CASE WHEN content ->> 'Manufacturer' = 'NexusEdge' THEN '{"Manufacturer": "Rasbora"}'::jsonb ELSE '{}'::jsonb END
      WHERE content ->> 'Name' LIKE 'NexusEdge-%';
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n > 0 THEN RAISE WARNING 'EdgeX: % profiles renamed', n; END IF;
    UPDATE core_metadata.device_service SET content = content || '{"Name": "device-rasbora"}'::jsonb
      WHERE content ->> 'Name' = 'device-nexus-edge';
    UPDATE core_metadata.device
      SET content = content
        || jsonb_build_object('ProfileName', replace(content ->> 'ProfileName', 'NexusEdge-', 'Rasbora-'))
        || jsonb_build_object('ServiceName', replace(content ->> 'ServiceName', 'device-nexus-edge', 'device-rasbora'))
      WHERE content ->> 'ProfileName' LIKE 'NexusEdge-%' OR content ->> 'ServiceName' = 'device-nexus-edge';
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n > 0 THEN RAISE WARNING 'EdgeX: % devices moved to the new names', n; END IF;
  END IF;
  IF to_regclass('core_keeper.config') IS NOT NULL THEN
    -- the service's settings (log level, request timeout...), as changed on this installation
    DELETE FROM core_keeper.config a USING core_keeper.config b
      WHERE b.key LIKE '%/device-nexus-edge/%' AND a.key = replace(b.key, '/device-nexus-edge/', '/device-rasbora/');
    UPDATE core_keeper.config SET key = replace(key, '/device-nexus-edge/', '/device-rasbora/')
      WHERE key LIKE '%/device-nexus-edge/%';
    -- the service registers itself at its start
    DELETE FROM core_keeper.registry WHERE content ->> 'ServiceId' = 'device-nexus-edge';
  END IF;
  IF to_regclass('core_data.device_info') IS NOT NULL THEN
    UPDATE core_data.device_info SET profilename = replace(profilename, 'NexusEdge-', 'Rasbora-')
      WHERE profilename LIKE 'NexusEdge-%';
  END IF;
END $$;
COMMIT;
