-- An observed item belongs to at most one investigation. Older evidence cannot count toward the next case.
ALTER TABLE flow_warning
    ADD INDEX idx_warning_batch_region (policy_id, batch_id, region, state);

ALTER TABLE flow_observation
    ADD COLUMN warning_id BIGINT NULL,
    ADD INDEX idx_observation_item (policy_id, batch_id, region, item_id, created_at),
    ADD CONSTRAINT fk_observation_warning FOREIGN KEY (warning_id) REFERENCES flow_warning (id);

-- Attach pre-upgrade observations to the first case which could have used them.
UPDATE flow_observation o
SET warning_id = (
    SELECT MIN(w.id) FROM flow_warning w
    WHERE w.policy_id = o.policy_id AND w.batch_id = o.batch_id AND w.region = o.region
      AND w.shipment_id IS NULL AND (w.closed_at IS NULL OR w.closed_at >= o.created_at)
);
