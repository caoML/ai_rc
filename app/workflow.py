"""能力评估工作流：基础信息 → 材料解析 → 能力认领 → 自适应经历访谈 → 能力图谱。

确定性的流程控制（阶段流转、访谈出题优先级、证据合并）放在这里；
需要判断的环节交给 agents/ 下的各个 Agent。
"""
import json
import sqlite3
import uuid
from collections import Counter

from . import config
from .agents import assessor, interviewer, material_parser
from .db import dumps, to_dict, to_dicts
from .services import skills as skill_svc

EVIDENCE_NAMES = {0: "自称", 1: "材料", 2: "经历", 3: "验证"}


# ---------- 基础信息 ----------

def create_session(conn: sqlite3.Connection, school: str, major: str, grade: str, target_job_id: str) -> dict:
    if not conn.execute("SELECT 1 FROM job_profile WHERE id = ?", (target_job_id,)).fetchone():
        raise ValueError(f"目标方向不存在：{target_job_id}")
    sid = uuid.uuid4().hex[:12]
    conn.execute(
        "INSERT INTO session(id, school, major, grade, target_job_id) VALUES (?, ?, ?, ?, ?)",
        (sid, school.strip(), major.strip(), grade.strip(), target_job_id),
    )
    return get_session(conn, sid)


def get_session(conn: sqlite3.Connection, sid: str) -> dict:
    s = to_dict(conn.execute("SELECT * FROM session WHERE id = ?", (sid,)).fetchone())
    if not s:
        raise KeyError(f"评估会话不存在：{sid}")
    job = to_dict(conn.execute("SELECT * FROM job_profile WHERE id = ?", (s["target_job_id"],)).fetchone())
    s["job"] = job
    return s


def session_detail(conn: sqlite3.Connection, sid: str) -> dict:
    s = get_session(conn, sid)
    s["material"] = get_material(conn, sid)
    return s


def _profile_text(s: dict) -> str:
    return f"{s['school']} {s['major']} {s['grade']}"


def job_requirements(conn: sqlite3.Connection, job_id: str) -> list[dict]:
    reqs = to_dicts(conn.execute("SELECT * FROM job_skill_req WHERE job_id = ? ORDER BY id", (job_id,)))
    for r in reqs:
        r["skill_ids"] = json.loads(r["skill_ids"])
    return reqs


def _req_by_skill(reqs: list[dict]) -> dict[str, dict]:
    result = {}
    for r in reqs:
        for sk in r["skill_ids"]:
            result[sk] = {"required_level": r["required_level"], "weight": r["weight"], "label": r["label"],
                          "any_of": len(r["skill_ids"]) > 1}
    return result


# ---------- user_skill 读写 ----------

def _load_user_skill(conn: sqlite3.Connection, sid: str, skill_id: str) -> dict:
    row = to_dict(conn.execute(
        "SELECT * FROM user_skill WHERE session_id = ? AND skill_id = ?", (sid, skill_id)
    ).fetchone())
    if row:
        row["evidence"] = json.loads(row["evidence"])
        return row
    return {"session_id": sid, "skill_id": skill_id, "claimed": 0, "suggested_by": None, "level": None,
            "evidence_level": 0, "evidence": [], "rationale": None}


def _save_user_skill(conn: sqlite3.Connection, us: dict) -> None:
    conn.execute(
        """INSERT INTO user_skill(session_id, skill_id, claimed, suggested_by, level, evidence_level, evidence,
                                  rationale, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
           ON CONFLICT(session_id, skill_id) DO UPDATE SET
               claimed = excluded.claimed, suggested_by = excluded.suggested_by, level = excluded.level,
               evidence_level = excluded.evidence_level, evidence = excluded.evidence,
               rationale = excluded.rationale, updated_at = excluded.updated_at""",
        (us["session_id"], us["skill_id"], us["claimed"], us["suggested_by"], us["level"], us["evidence_level"],
         dumps(us["evidence"]), us["rationale"]),
    )


def user_skills(conn: sqlite3.Connection, sid: str) -> dict[str, dict]:
    rows = to_dicts(conn.execute("SELECT * FROM user_skill WHERE session_id = ?", (sid,)))
    for r in rows:
        r["evidence"] = json.loads(r["evidence"])
    return {r["skill_id"]: r for r in rows}


# ---------- 材料 ----------

def _materials(conn: sqlite3.Connection, sid: str) -> list[dict]:
    rows = to_dicts(conn.execute("SELECT * FROM user_material WHERE session_id = ? ORDER BY id", (sid,)))
    for r in rows:
        r["parsed"] = json.loads(r["parsed"]) if r["parsed"] else {}
    return rows


def _material_brief(m: dict) -> dict:
    return {"id": m["id"], "sources": m["kind"], "created_at": m["created_at"], "content": m["content"],
            "summary": m["parsed"].get("summary", ""), "experiences": m["parsed"].get("experiences", [])}


def get_material(conn: sqlite3.Connection, sid: str) -> dict | None:
    """一个评估会话只保留一份合并后的材料文本。"""
    rows = _materials(conn, sid)
    return _material_brief(rows[-1]) if rows else None


def _reset_material_evidence(conn: sqlite3.Connection, sid: str) -> None:
    """重新解析前清掉上一轮的材料证据：访谈问出来的等级和学生手动勾选必须保住。"""
    conn.execute("DELETE FROM user_material WHERE session_id = ?", (sid,))
    for us in user_skills(conn, sid).values():
        kept = [e for e in us["evidence"] if e.get("source") != "material"]
        if not kept and us["suggested_by"] == "material":
            conn.execute(
                "DELETE FROM user_skill WHERE session_id = ? AND skill_id = ?", (sid, us["skill_id"])
            )
            continue
        us["evidence"] = kept
        if us["evidence_level"] < 2:  # 没有访谈证据，材料给的等级随之作废
            us["level"] = None
            us["evidence_level"] = 0
            us["rationale"] = None
        _save_user_skill(conn, us)


def save_material(conn: sqlite3.Connection, sid: str, content: str, sources: str):
    """解析材料并逐步产出进度事件，最后一条是 {"stage": "done", "result": ...}。"""
    s = get_session(conn, sid)
    content = (content or "").strip()
    if len(content) < 10:
        raise ValueError("材料内容为空或过短")

    dictionary = skill_svc.list_skills(conn)
    yield {"stage": "analyzing", "message": "正在读取材料，提取经历与能力证据",
           "detail": f"{len(content)} 字交给 {config.LLM_MODEL} 分析"}
    parsed = material_parser.parse(_profile_text(s), sources, content, dictionary, skill_svc.framework_text(conn))

    exps, raw_skills = parsed["experiences"], parsed["skills"]
    yield {"stage": "analyzed",
           "message": f"读到 {len(exps)} 段经历、{len(raw_skills)} 项能力",
           "detail": "、".join(e.get("title", "") for e in exps[:4]) or None}

    _reset_material_evidence(conn, sid)
    cur = conn.execute(
        "INSERT INTO user_material(session_id, kind, filename, content, parsed) VALUES (?, ?, NULL, ?, ?)",
        (sid, sources, content, dumps(parsed)),
    )
    material_id = cur.lastrowid
    conn.commit()

    # 第一阶段：解析出的技能 → 字典 id，先只做匹配，便于统计待生成的新技能数量
    valid_ids = {sk["id"] for sk in dictionary}
    resolved, pending_new = [], []
    for item in raw_skills:
        name = str(item.get("name") or "").strip()
        skill_id = item.get("skill_id") if item.get("skill_id") in valid_ids else skill_svc.match_skill(conn, name)
        if skill_id:
            if all(skill_id != r[0] for r in resolved):
                resolved.append((skill_id, item))
        elif name:
            pending_new.append(item)

    # 第二阶段：字典里没有的技能，逐个套框架生成（每个都要调一次模型）
    pending_new = pending_new[: config.MAX_NEW_SKILLS_PER_ROUND]
    for i, item in enumerate(pending_new, start=1):
        name = str(item["name"]).strip()
        yield {"stage": "new_skill",
               "message": f"能力库里没有「{name}」，正在为它生成五级框架（{i}/{len(pending_new)}）",
               "detail": "生成后会标记为待审核，需人工确认"}
        skill_id = skill_svc.resolve_or_create(conn, name, context=str(item.get("evidence") or ""))
        if skill_id and all(skill_id != r[0] for r in resolved):
            valid_ids.add(skill_id)
            resolved.append((skill_id, item))

    # 第三阶段：写入用户能力（预认领 + 材料证据）
    yield {"stage": "saving", "message": "正在整理结果"}
    detected = []
    for skill_id, item in resolved:
        est = item.get("estimated_level")
        est = int(est) if isinstance(est, (int, float)) and 1 <= int(est) <= 5 else None
        quote = str(item.get("evidence") or "").strip()

        us = _load_user_skill(conn, sid, skill_id)
        us["claimed"] = 1
        us["suggested_by"] = us["suggested_by"] or "material"
        if us["evidence_level"] <= 1 and est:
            us["level"] = max(us["level"] or 0, est)
        us["evidence_level"] = max(us["evidence_level"], 1)
        us["evidence"].append({"source": "material", "material_id": material_id, "quote": quote})
        _save_user_skill(conn, us)

        skill = skill_svc.get_skill(conn, skill_id)
        detected.append({"skill_id": skill_id, "name": skill["name"], "status": skill["status"],
                         "estimated_level": est, "evidence": quote})

    new_cnt = sum(1 for d in detected if d["status"] == "pending")
    yield {"stage": "done",
           "message": f"完成，预勾选 {len(detected)} 项能力"
                      + (f"，其中 {new_cnt} 项是新技能" if new_cnt else ""),
           "result": {
               "material": _material_brief({**to_dict(conn.execute(
                   "SELECT * FROM user_material WHERE id = ?", (material_id,)).fetchone()), "parsed": parsed}),
               "skills": detected,
           }}


# ---------- 能力认领 ----------

def get_claims(conn: sqlite3.Connection, sid: str) -> dict:
    s = get_session(conn, sid)
    req_map = _req_by_skill(job_requirements(conn, s["target_job_id"]))
    us_map = user_skills(conn, sid)

    skills = skill_svc.list_skills(conn, statuses=("approved",))
    known = {sk["id"] for sk in skills}
    for skill_id in us_map:
        if skill_id not in known:
            sk = skill_svc.get_skill(conn, skill_id)
            if sk and sk["status"] == "pending":
                skills.append(sk)

    domains: dict[str, list] = {}
    for sk in skills:
        us = us_map.get(sk["id"])
        req = req_map.get(sk["id"])
        domains.setdefault(sk["domain"], []).append({
            "id": sk["id"], "name": sk["name"], "status": sk["status"], "framework_type": sk["framework_type"],
            "claimed": bool(us and us["claimed"]),
            "from_material": bool(us and any(e["source"] == "material" for e in us["evidence"])),
            "evidence": [e["quote"] for e in us["evidence"] if e.get("quote")] if us else [],
            "level": us["level"] if us else None,
            "required_level": req["required_level"] if req else None,
            "required_label": req["label"] if req and req["any_of"] else None,
        })
    return {"stage": s["stage"], "material": get_material(conn, sid),
            "domains": [{"domain": d, "skills": items} for d, items in domains.items()]}


def save_claims(conn: sqlite3.Connection, sid: str, skill_ids: list[str], new_skills: list[str]) -> dict:
    s = get_session(conn, sid)
    claimed = set()
    for sk_id in skill_ids:
        sk = skill_svc.get_skill(conn, sk_id)
        if not sk or sk["status"] == "rejected":
            raise ValueError(f"技能不存在：{sk_id}")
        claimed.add(sk_id)

    names = [n.strip() for n in new_skills if n and n.strip()][: config.MAX_NEW_SKILLS_PER_ROUND]
    for name in names:
        sk_id = skill_svc.resolve_or_create(conn, name, context="学生在能力认领时自行补充")
        if sk_id:
            claimed.add(sk_id)

    existing = user_skills(conn, sid)
    for sk_id, us in existing.items():
        if sk_id not in claimed and us["claimed"]:
            us["claimed"] = 0
            _save_user_skill(conn, us)
    for sk_id in claimed:
        us = existing.get(sk_id) or _load_user_skill(conn, sid, sk_id)
        us["claimed"] = 1
        us["suggested_by"] = us["suggested_by"] or "user"
        _save_user_skill(conn, us)

    if s["stage"] == "materials":
        conn.execute("UPDATE session SET stage = 'interview' WHERE id = ?", (sid,))
    return get_claims(conn, sid)


# ---------- 经历访谈 ----------

def _qas(conn: sqlite3.Connection, sid: str) -> list[dict]:
    rows = to_dicts(conn.execute("SELECT * FROM interview_qa WHERE session_id = ? ORDER BY idx", (sid,)))
    for r in rows:
        r["target_skill_ids"] = json.loads(r["target_skill_ids"])
    return rows


def _qa_public(qa: dict) -> dict:
    return {"id": qa["id"], "idx": qa["idx"], "question": qa["question"], "answer": qa["answer"],
            "skipped": bool(qa["skipped"])}


def interview_state(conn: sqlite3.Connection, sid: str) -> dict:
    s = get_session(conn, sid)
    return {"stage": s["stage"], "max": config.MAX_INTERVIEW_QUESTIONS,
            "qas": [_qa_public(q) for q in _qas(conn, sid)]}


def _pick_targets(conn: sqlite3.Connection, s: dict, qas: list[dict], limit: int = 2) -> list[dict]:
    """出题优先级：岗位权重高 > 只有自称没证据 > 当前等级低于岗位要求；已问过的降权。"""
    req_map = _req_by_skill(job_requirements(conn, s["target_job_id"]))
    asked = Counter(sk for qa in qas for sk in qa["target_skill_ids"])
    scored = []
    for us in user_skills(conn, s["id"]).values():
        if not us["claimed"]:
            continue
        sk_id = us["skill_id"]
        req = req_map.get(sk_id, {"required_level": 0, "weight": 0})
        ev = us["evidence_level"]
        if ev >= 2 and asked[sk_id]:
            continue
        score = (req["weight"] * 2
                 + {0: 3, 1: 1.5}.get(ev, 0)
                 + (1 if req["required_level"] and (us["level"] or 0) < req["required_level"] else 0)
                 - asked[sk_id] * 3)
        if score > 0:
            scored.append((score, us))
    scored.sort(key=lambda x: x[0], reverse=True)

    targets = []
    for _, us in scored[:limit]:
        sk = skill_svc.get_skill(conn, us["skill_id"])
        if sk and sk["status"] != "rejected":
            targets.append({**sk, "level": us["level"], "evidence_name": EVIDENCE_NAMES[us["evidence_level"]]})
    return targets


def next_question(conn: sqlite3.Connection, sid: str):
    """出下一题，逐步产出进度事件；最后一条是 {"stage": "done", ...}。"""
    s = get_session(conn, sid)
    if s["stage"] == "done":
        yield {"stage": "done", "result": {"done": True, "reason": "访谈已结束"}}
        return
    if s["stage"] == "materials":
        raise ValueError("请先完成能力认领")

    qas = _qas(conn, sid)
    pending = [q for q in qas if q["answer"] is None]
    if pending:
        yield {"stage": "done", "result": {"done": False, "qa": _qa_public(pending[-1]),
                                           "asked": len(qas), "max": config.MAX_INTERVIEW_QUESTIONS}}
        return
    if len(qas) >= config.MAX_INTERVIEW_QUESTIONS:
        finish_interview(conn, sid)
        yield {"stage": "done", "result": {"done": True, "reason": f"已完成 {len(qas)} 道题"}}
        return

    targets = _pick_targets(conn, s, qas)
    if not targets:
        finish_interview(conn, sid)
        yield {"stage": "done", "result": {"done": True, "reason": "关键能力的经历信息已经足够"}}
        return

    yield {"stage": "asking", "message": "导师正在想下一个问题",
           "detail": "本题想了解：" + "、".join(t["name"] for t in targets)}

    experiences = [e for m in _materials(conn, sid) for e in m["parsed"].get("experiences", [])]
    history = [{"question": q["question"], "answer": "（跳过）" if q["skipped"] else q["answer"]} for q in qas]
    result = interviewer.ask(_profile_text(s), s["job"]["name"], experiences, targets, history,
                             index=len(qas) + 1, max_questions=config.MAX_INTERVIEW_QUESTIONS)

    cur = conn.execute(
        "INSERT INTO interview_qa(session_id, idx, target_skill_ids, question, intent) VALUES (?, ?, ?, ?, ?)",
        (sid, len(qas) + 1, dumps(result["target_skill_ids"]), result["question"], result["intent"]),
    )
    qa = _qa_public({"id": cur.lastrowid, "idx": len(qas) + 1, "question": result["question"],
                     "answer": None, "skipped": 0})
    yield {"stage": "done", "result": {"done": False, "qa": qa, "asked": len(qas) + 1,
                                       "max": config.MAX_INTERVIEW_QUESTIONS}}


def answer_question(conn: sqlite3.Connection, sid: str, qa_id: int, answer: str, skip: bool):
    """记录回答并对相关能力逐项定级，逐步产出进度事件；最后一条是 {"stage": "done", ...}。"""
    get_session(conn, sid)
    qas = _qas(conn, sid)
    qa = next((q for q in qas if q["id"] == qa_id), None)
    if not qa:
        raise KeyError(f"问题不存在：{qa_id}")
    if qa["answer"] is not None:
        raise ValueError("这道题已经回答过了")
    answer = (answer or "").strip()
    if not skip and not answer:
        raise ValueError("回答不能为空，不想回答可以跳过")

    if skip:
        conn.execute("UPDATE interview_qa SET answer = '', skipped = 1 WHERE id = ?", (qa_id,))
        yield {"stage": "done", "message": "已跳过这题", "result": {"updated": []}}
        return

    qa["answer"] = answer
    answered = [q for q in qas if q["answer"] and not q["skipped"]]

    # 先完成所有 LLM 定级，再统一写库
    skills = [sk for sk_id in qa["target_skill_ids"] if (sk := skill_svc.get_skill(conn, sk_id))]
    results = []
    for i, sk in enumerate(skills, start=1):
        yield {"stage": "assessing",
               "message": f"正在评估「{sk['name']}」" + (f"（{i}/{len(skills)}）" if len(skills) > 1 else ""),
               "detail": "对照五级框架判断等级与证据强度"}
        us = _load_user_skill(conn, sid, sk["id"])
        material_quotes = [e["quote"] for e in us["evidence"] if e["source"] == "material"]
        related = [q for q in answered if sk["id"] in q["target_skill_ids"]]
        results.append((sk, us, assessor.assess(sk, material_quotes, related, us["level"])))

    conn.execute("UPDATE interview_qa SET answer = ? WHERE id = ?", (answer, qa_id))
    updated = []
    for sk, us, r in results:
        has_material = any(e["source"] == "material" for e in us["evidence"])
        if r["level"] is not None:
            us["level"] = r["level"] if r["evidence_level"] >= 2 else min(r["level"], 3)
        us["evidence_level"] = max(us["evidence_level"], r["evidence_level"], 1 if has_material else 0)
        if r["rationale"]:
            us["rationale"] = r["rationale"]
        us["evidence"].append({"source": "interview", "qa_id": qa_id, "quote": r["key_evidence"]})
        _save_user_skill(conn, us)
        updated.append({"skill_id": sk["id"], "name": sk["name"], "level": us["level"],
                        "evidence_level": us["evidence_level"]})

    summary = "，".join(
        f"{u['name']} {'L%d' % u['level'] if u['level'] else '未定级'}（{EVIDENCE_NAMES[u['evidence_level']]}）"
        for u in updated
    )
    yield {"stage": "done", "message": f"已更新：{summary}" if summary else "本题未更新能力",
           "result": {"updated": updated}}


def finish_interview(conn: sqlite3.Connection, sid: str) -> None:
    get_session(conn, sid)
    conn.execute("DELETE FROM interview_qa WHERE session_id = ? AND answer IS NULL", (sid,))
    conn.execute("UPDATE session SET stage = 'done' WHERE id = ?", (sid,))
