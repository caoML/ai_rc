"""能力字典：查询、归一化匹配、新技能入库（待审核）、人工审核。"""
import json
import logging
import re
import sqlite3
import uuid

from ..agents import skill_generator
from ..db import dumps, to_dicts

logger = logging.getLogger(__name__)

_NORM_RE = re.compile(r"[\s.\-_/·()（）]+")


def norm(name: str) -> str:
    return _NORM_RE.sub("", (name or "").lower())


def frameworks(conn: sqlite3.Connection) -> dict[str, list[dict]]:
    result: dict[str, list[dict]] = {}
    for r in conn.execute("SELECT * FROM framework ORDER BY type, level"):
        result.setdefault(r["type"], []).append({"level": r["level"], "name": r["name"], "can_do": r["can_do"]})
    return result


def framework_text(conn: sqlite3.Connection) -> str:
    labels = {"tech": "技术类", "soft": "素质类"}
    return "\n".join(
        f"{labels.get(t, t)}：" + "；".join(f"L{lv['level']} {lv['name']}（{lv['can_do']}）" for lv in levels)
        for t, levels in frameworks(conn).items()
    )


def _parse(row: dict) -> dict:
    row["aliases"] = json.loads(row.get("aliases") or "[]")
    return row


def list_skills(conn: sqlite3.Connection, statuses=("approved", "pending")) -> list[dict]:
    marks = ",".join("?" * len(statuses))
    rows = conn.execute(f"SELECT * FROM skill WHERE status IN ({marks}) ORDER BY rowid", tuple(statuses))
    return [_parse(r) for r in to_dicts(rows)]


def get_skill(conn: sqlite3.Connection, skill_id: str) -> dict | None:
    row = conn.execute("SELECT * FROM skill WHERE id = ?", (skill_id,)).fetchone()
    if not row:
        return None
    skill = _parse(dict(row))
    skill["levels"] = to_dicts(
        conn.execute("SELECT level, can_do FROM skill_level_desc WHERE skill_id = ? ORDER BY level", (skill_id,))
    )
    return skill


def match_skill(conn: sqlite3.Connection, name: str) -> str | None:
    """按名称/别名做归一化精确匹配，已驳回的技能不参与。"""
    key = norm(name)
    if not key:
        return None
    for s in list_skills(conn):
        if key == norm(s["name"]) or any(key == norm(a) for a in s["aliases"]):
            return s["id"]
    return None


def resolve_or_create(conn: sqlite3.Connection, name: str, context: str = "") -> str | None:
    """先匹配字典；匹配不到则由 LLM 套框架生成，入库并标记为待审核。"""
    name = (name or "").strip()
    if not name:
        return None
    existing = match_skill(conn, name)
    if existing:
        return existing

    domains = sorted({s["domain"] for s in list_skills(conn)})
    try:
        gen = skill_generator.generate(name, context, domains, framework_text(conn))
    except Exception:
        logger.exception("新技能框架生成失败，回退到通用框架：%s", name)
        generic = frameworks(conn)["tech"]
        gen = {
            "name": name, "aliases": [], "domain": "其他", "framework_type": "tech",
            "levels": [f"{lv['can_do']}（{name}）" for lv in generic],
        }

    # LLM 规范化后的名称可能命中已有技能（例如输入 "springboot" 规范为 "Spring Boot"）
    existing = match_skill(conn, gen["name"]) or next(
        (sid for a in gen["aliases"] if (sid := match_skill(conn, a))), None
    )
    if existing:
        return existing

    skill_id = f"x_{uuid.uuid4().hex[:8]}"
    aliases = list(dict.fromkeys([a for a in gen["aliases"] + [name] if norm(a) != norm(gen["name"])]))
    conn.execute(
        """INSERT INTO skill(id, name, aliases, domain, framework_type, status, source)
           VALUES (?, ?, ?, ?, ?, 'pending', 'llm')""",
        (skill_id, gen["name"], dumps(aliases), gen["domain"], gen["framework_type"]),
    )
    conn.executemany(
        "INSERT INTO skill_level_desc(skill_id, level, can_do) VALUES (?, ?, ?)",
        [(skill_id, i, can_do) for i, can_do in enumerate(gen["levels"], start=1)],
    )
    conn.commit()  # 尽快释放写锁，避免长时间 LLM 调用期间阻塞其他请求
    return skill_id


def list_for_review(conn: sqlite3.Connection, status: str = "pending") -> list[dict]:
    rows = to_dicts(conn.execute("SELECT id FROM skill WHERE status = ? ORDER BY created_at DESC", (status,)))
    result = []
    for r in rows:
        skill = get_skill(conn, r["id"])
        skill["used_by"] = conn.execute(
            "SELECT COUNT(*) FROM user_skill WHERE skill_id = ? AND claimed = 1", (r["id"],)
        ).fetchone()[0]
        result.append(skill)
    return result


def review(conn: sqlite3.Connection, skill_id: str, action: str, edits: dict) -> dict:
    skill = get_skill(conn, skill_id)
    if not skill:
        raise KeyError(f"技能不存在：{skill_id}")
    if action not in ("approve", "reject"):
        raise ValueError("action 只能是 approve 或 reject")

    fields = {"status": "approved" if action == "approve" else "rejected"}
    for key in ("name", "domain", "framework_type"):
        if edits.get(key):
            fields[key] = edits[key]
    if edits.get("aliases") is not None:
        fields["aliases"] = dumps(edits["aliases"])
    sets = ", ".join(f"{k} = ?" for k in fields)
    conn.execute(f"UPDATE skill SET {sets} WHERE id = ?", (*fields.values(), skill_id))

    levels = edits.get("levels")
    if levels:
        if len(levels) != 5 or not all(str(x).strip() for x in levels):
            raise ValueError("levels 必须是 5 条非空描述")
        conn.executemany(
            "UPDATE skill_level_desc SET can_do = ? WHERE skill_id = ? AND level = ?",
            [(str(can_do).strip(), skill_id, i) for i, can_do in enumerate(levels, start=1)],
        )
    return get_skill(conn, skill_id)
