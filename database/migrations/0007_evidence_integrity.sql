-- Preserve the exact serialized evidence bytes used for integrity verification.
-- JSONB is retained for querying; canonical text is the byte-for-byte integrity source.
ALTER TABLE evidence_objects
  ADD COLUMN payload_canonical text,
  ADD COLUMN payload_digest_sha256 char(64);

UPDATE evidence_objects
SET payload_canonical = payload::text,
    payload_digest_sha256 = encode(digest(payload::text, 'sha256'), 'hex')
WHERE payload_canonical IS NULL;

ALTER TABLE evidence_objects
  ALTER COLUMN payload_canonical SET NOT NULL,
  ALTER COLUMN payload_digest_sha256 SET NOT NULL;

ALTER TABLE evidence_objects
  ADD CONSTRAINT evidence_payload_digest_format
  CHECK (payload_digest_sha256 ~ '^[a-f0-9]{64}$');
