-- Persist the full bounded evidence payload with its digest and tenant/run ownership.
-- Existing evidence rows receive an empty object; new worker writes include the payload.
ALTER TABLE evidence_objects
  ADD COLUMN payload jsonb NOT NULL DEFAULT '{}'::jsonb;
