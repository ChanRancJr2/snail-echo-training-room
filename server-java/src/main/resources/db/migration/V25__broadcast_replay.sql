ALTER TABLE studio_broadcast_attempts
    ADD COLUMN previous_attempt_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin,
    ADD COLUMN created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    ADD UNIQUE INDEX studio_broadcast_one_successor (previous_attempt_id),
    ADD INDEX studio_broadcast_listener (broadcast_id, listener_id, created_at, id),
    ADD CONSTRAINT studio_broadcast_previous FOREIGN KEY (previous_attempt_id) REFERENCES studio_broadcast_attempts(id);

ALTER TABLE studio_broadcast_attempts DROP INDEX broadcast_id;
