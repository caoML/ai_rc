"""把固定能力图谱（skill_graph.json）增量写入数据库。按 id upsert，不会影响已有用户数据。"""
import json

from . import config
from .db import dumps, get_db


def load_seed() -> None:
    data = json.loads(config.SEED_FILE.read_text(encoding="utf-8"))

    with get_db() as conn:
        for ftype, levels in data["frameworks"].items():
            for lv in levels:
                conn.execute(
                    """INSERT INTO framework(type, level, name, can_do) VALUES (?, ?, ?, ?)
                       ON CONFLICT(type, level) DO UPDATE SET name = excluded.name, can_do = excluded.can_do""",
                    (ftype, lv["level"], lv["name"], lv["can_do"]),
                )

        for s in data["skills"]:
            conn.execute(
                """INSERT INTO skill(id, name, aliases, domain, framework_type, status, source)
                   VALUES (?, ?, ?, ?, ?, 'approved', 'seed')
                   ON CONFLICT(id) DO UPDATE SET name = excluded.name, aliases = excluded.aliases,
                       domain = excluded.domain, framework_type = excluded.framework_type""",
                (s["id"], s["name"], dumps(s.get("aliases", [])), s["domain"], s.get("framework_type", "tech")),
            )
            for i, can_do in enumerate(s["levels"], start=1):
                conn.execute(
                    """INSERT INTO skill_level_desc(skill_id, level, can_do) VALUES (?, ?, ?)
                       ON CONFLICT(skill_id, level) DO UPDATE SET can_do = excluded.can_do""",
                    (s["id"], i, can_do),
                )

        skill_names = {s["id"]: s["name"] for s in data["skills"]}
        for job in data["jobs"]:
            conn.execute(
                """INSERT INTO job_profile(id, name, description) VALUES (?, ?, ?)
                   ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description""",
                (job["id"], job["name"], job.get("description", "")),
            )
            conn.execute("DELETE FROM job_skill_req WHERE job_id = ?", (job["id"],))
            for req in job["requirements"]:
                label = req.get("label") or skill_names.get(req["skills"][0], req["skills"][0])
                conn.execute(
                    """INSERT INTO job_skill_req(job_id, label, skill_ids, required_level, weight)
                       VALUES (?, ?, ?, ?, ?)""",
                    (job["id"], label, dumps(req["skills"]), req["level"], req.get("weight", 1)),
                )
