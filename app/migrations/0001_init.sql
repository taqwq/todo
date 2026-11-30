-- 表は lists と tasks の2つ（設計.md「データ」）。
-- 日付（date）は 'YYYY-MM-DD'。日時（done_at・created_at・updated_at）は ISO 8601 の UTC。
-- バケットリストは id が 'bucket' のリスト。ほかのリストと並べず、「すべて」のいちばん下に置く。

CREATE TABLE lists (
  id   TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sort INTEGER NOT NULL
);

CREATE TABLE tasks (
  id         TEXT PRIMARY KEY,
  list_id    TEXT REFERENCES lists(id) ON DELETE SET NULL,
  parent_id  TEXT REFERENCES tasks(id) ON DELETE CASCADE,
  title      TEXT NOT NULL,
  note       TEXT NOT NULL DEFAULT '',
  date       TEXT,
  repeat     TEXT,
  done_at    TEXT,
  sort       INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX tasks_parent ON tasks(parent_id);

INSERT INTO lists (id, name, sort) VALUES ('bucket', 'バケットリスト', 0);
