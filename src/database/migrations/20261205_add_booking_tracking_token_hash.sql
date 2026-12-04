ALTER TABLE bookings
    ADD COLUMN tracking_token_hash CHAR(64)
        CHARACTER SET ascii COLLATE ascii_bin NULL,
    ADD UNIQUE INDEX uq_bookings_tracking_token_hash (tracking_token_hash);
