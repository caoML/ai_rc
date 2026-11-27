import json
import sqlite3
from contextlib import contextmanager

from . import config

SCHEMA = """
-- ========== 能力字典（平台维护） ==========
CREATE TABLE IF NOT EXISTS framework (
    type        TEXT NOT NULL,              -- tech / soft
    level       INTEGER NOT NULL,           -- 1..5
    name        TEXT NOT NULL,              -- 知道 / 跑通 / 会调 / 会诊断 / 会设计
    can_do      TEXT NOT NULL,
    PRIMARY KEY (type, level)
);

CREATE TABLE IF NOT EXISTS skill (
    id              TEXT PRIMARY KEY,
    name            TEXT NOT NULL,
    aliases         TEXT NOT NULL DEFAULT '[]',     -- JSON 数组，用于归一化匹配
    domain          TEXT NOT NULL,
    framework_type  TEXT NOT NULL DEFAULT 'tech',
    status          TEXT NOT NULL DEFAULT 'approved', -- approved / pending / rejected
    source          TEXT NOT NULL DEFAULT 'seed',     -- seed / llm
    created_at      TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS skill_level_desc (
    skill_id    TEXT NOT NULL REFERENCES skill(id) ON DELETE CASCADE,
    level       INTEGER NOT NULL,
    can_do      TEXT NOT NULL,
    PRIMARY KEY (skill_id, level)
);

CREATE TABLE IF NOT EXISTS job_profile (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    description TEXT
);

CREATE TABLE IF NOT EXISTS job_skill_req (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id          TEXT NOT NULL REFERENCES job_profile(id) ON DELETE CASCADE,
    label           TEXT NOT NULL,
    skill_ids       TEXT NOT NULL,          -- JSON 数组，多个表示任一满足即可
    required_level  INTEGER NOT NULL,
    weight          INTEGER NOT NULL DEFAULT 1
);

-- ========== 用户评估数据 ==========
CREATE TABLE IF NOT EXISTS session (
    id              TEXT PRIMARY KEY,
    school          TEXT,
    major           TEXT,
    grade           TEXT,
    target_job_id   TEXT REFERENCES job_profile(id),
    stage           TEXT NOT NULL DEFAULT 'materials',  -- materials / interview / done
    created_at      TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS user_material (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id  TEXT NOT NULL REFERENCES session(id) ON DELETE CASCADE,
    kind        TEXT NOT NULL,
    filename    TEXT,
    content     TEXT NOT NULL,
    parsed      TEXT,                       -- 材料解析 Agent 的结构化结果
    created_at  TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS user_skill (
    session_id      TEXT NOT NULL REFERENCES session(id) ON DELETE CASCADE,
    skill_id        TEXT NOT NULL REFERENCES skill(id) ON DELETE CASCADE,
    claimed         INTEGER NOT NULL DEFAULT 0,
    suggested_by    TEXT,                   -- material / user
    level           INTEGER,                -- 1..5，NULL 表示尚无依据
    evidence_level  INTEGER NOT NULL DEFAULT 0, -- 0 自称 / 1 材料 / 2 经历 / 3 验证
    evidence        TEXT NOT NULL DEFAULT '[]',
    rationale       TEXT,
    updated_at      TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    PRIMARY KEY (session_id, skill_id)
);

CREATE TABLE IF NOT EXISTS interview_qa (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id          TEXT NOT NULL REFERENCES session(id) ON DELETE CASCADE,
    idx                 INTEGER NOT NULL,
    target_skill_ids    TEXT NOT NULL,
    question            TEXT NOT NULL,
    intent              TEXT,
    answer              TEXT,
    skipped             INTEGER NOT NULL DEFAULT 0,
    created_at          TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);
"""


def connect() -> sqlite3.Connection:
    config.DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(config.DB_PATH, timeout=30)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    return conn


@contextmanager
def get_db():
    conn = connect()
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db() -> None:
    with get_db() as conn:
        conn.executescript(SCHEMA)


def to_dict(row: sqlite3.Row | None) -> dict | None:
    return dict(row) if row else None


def to_dicts(rows) -> list[dict]:
    return [dict(r) for r in rows]


def dumps(value) -> str:
    return json.dumps(value, ensure_ascii=False)
