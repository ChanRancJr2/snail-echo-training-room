ALTER TABLE rooms
    ADD COLUMN visibility ENUM('private', 'public') NOT NULL DEFAULT 'private',
    ADD COLUMN initial_visibility ENUM('private', 'public') NOT NULL DEFAULT 'private',
    ADD COLUMN created_at TIMESTAMP(6) NULL,
    ADD INDEX rooms_lobby (visibility, created_at DESC, id DESC);
