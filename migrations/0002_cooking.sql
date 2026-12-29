-- "Used while cooking": what Claude was told, waiting to be confirmed. The package stays in stock until then.
ALTER TABLE items ADD COLUMN pending TEXT CHECK (pending IN ('used','some_left'));
ALTER TABLE items ADD COLUMN pending_at TEXT;
