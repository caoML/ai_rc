"""能力图谱：用户能力 × 目标岗位要求 → 匹配度、差距、待补证据、优势项。"""
import sqlite3

from .. import workflow
from . import skills as skill_svc

# 证据越弱，计入匹配度时折扣越大
EVIDENCE_FACTOR = {0: 0.5, 1: 0.8, 2: 1.0, 3: 1.0}


def _effective(us: dict | None) -> float:
    if not us or not us["level"]:
        return 0.0
    return us["level"] * EVIDENCE_FACTOR[us["evidence_level"]]


def build_graph(conn: sqlite3.Connection, sid: str) -> dict:
    s = workflow.get_session(conn, sid)
    reqs = workflow.job_requirements(conn, s["target_job_id"])
    us_map = {k: v for k, v in workflow.user_skills(conn, sid).items() if v["claimed"]}

    # 1) 岗位要求逐项对比
    requirements, total_w, got_w = [], 0.0, 0.0
    shown_ids: list[str] = []
    for r in reqs:
        members = [us_map[i] for i in r["skill_ids"] if i in us_map]
        best = max(members, key=_effective, default=None)
        user_level = (best["level"] or 0) if best else 0
        ev = best["evidence_level"] if best else None
        ratio = min(user_level / r["required_level"], 1.0) * EVIDENCE_FACTOR[ev] if user_level else 0.0
        total_w += r["weight"]
        got_w += r["weight"] * ratio

        gap = max(r["required_level"] - user_level, 0)
        if gap > 0:
            status = "gap"
        elif ev is not None and ev <= 1:
            status = "to_verify"
        else:
            status = "met"
        requirements.append({
            "label": r["label"], "skill_ids": r["skill_ids"], "required_level": r["required_level"],
            "weight": r["weight"], "matched_skill_id": best["skill_id"] if best else None,
            "user_level": user_level, "evidence_level": ev, "gap": gap, "status": status,
        })
        shown_ids += [m["skill_id"] for m in members] if members else r["skill_ids"]

    # 2) 按领域组织图谱节点：岗位相关能力 + 学生认领的其他能力
    req_map = workflow._req_by_skill(reqs)
    for sk_id in us_map:
        if sk_id not in shown_ids:
            shown_ids.append(sk_id)

    order = {sk["id"]: i for i, sk in enumerate(skill_svc.list_skills(conn, statuses=("approved", "pending")))}
    domains: dict[str, list] = {}
    nodes = []
    for sk_id in sorted(set(shown_ids), key=lambda x: order.get(x, 10 ** 6)):
        sk = skill_svc.get_skill(conn, sk_id)
        if not sk or sk["status"] == "rejected":
            continue
        us = us_map.get(sk_id)
        req = req_map.get(sk_id)
        node = {
            "id": sk_id, "name": sk["name"], "domain": sk["domain"], "framework_type": sk["framework_type"],
            "status": sk["status"], "claimed": bool(us),
            "level": us["level"] if us else None,
            "evidence_level": us["evidence_level"] if us else None,
            "rationale": us["rationale"] if us else None,
            "evidence": [e for e in us["evidence"] if e.get("quote")] if us else [],
            "required_level": req["required_level"] if req else None,
            "required_label": req["label"] if req and req["any_of"] else None,
            "levels": sk["levels"],
        }
        nodes.append(node)
        domains.setdefault(sk["domain"], []).append(node)

    gaps = sorted([r for r in requirements if r["status"] == "gap"], key=lambda r: -r["weight"] * r["gap"])
    to_verify = [r for r in requirements if r["status"] == "to_verify"]
    # 优势项：有经历佐证且达到 L3（或达到岗位要求），以及岗位要求之外、有材料佐证的加分技能
    strengths = [n for n in nodes if n["level"] and n["evidence_level"] is not None and (
        (n["evidence_level"] >= 2 and n["level"] >= min(3, n["required_level"] or 3))
        or (n["required_level"] is None and n["evidence_level"] >= 1 and n["level"] >= 2))]

    return {
        "session": {k: s[k] for k in ("id", "school", "major", "grade", "stage")},
        "job": s["job"],
        "frameworks": skill_svc.frameworks(conn),
        "evidence_names": workflow.EVIDENCE_NAMES,
        "match_score": round(got_w / total_w * 100) if total_w else 0,
        "requirements": requirements,
        "gaps": gaps,
        "to_verify": to_verify,
        "strengths": strengths,
        "domains": [{"domain": d, "skills": items} for d, items in domains.items()],
    }
