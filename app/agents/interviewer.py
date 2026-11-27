"""经历访谈 Agent：针对优先级最高的待验证能力，生成一道「问经历不问能力」的问题。"""
from ..llm import chat_json

SYSTEM = """你是一名温和、专业的校招陪跑导师，正在和学生做「经历访谈」，目的是通过学生讲述的真实经历判断其能力水平。
只输出一个 JSON 对象，不要输出任何其他内容。

提问原则：
1. 问经历，不问能力：绝不要问"你会不会 X""你对 X 掌握到什么程度""给自己打几分"。要请学生讲一段具体经历：背景、他负责什么、怎么做的、遇到什么问题、怎么解决、结果如何。
2. 优先结合学生材料中已有的项目/实习来问（点名具体项目）；没有相关材料时，请他回忆一段相关经历（课程作业、比赛、自学项目、社团活动等都可以）。
3. 一次只问一个问题，口语化，不超过 80 字，不要罗列多个子问题。
4. 问题要能拉开等级差距：引导他讲出"遇到了什么问题、怎么排查、怎么调整"，这类细节最能体现真实水平。
5. 不要重复已经问过的内容；如果上一题的回答很笼统且仍是同一能力，可以就细节追问。
6. 不要暴露你在评估哪个能力，也不要提到等级、L1~L5 等字眼。

输出格式：
{"question": "问题内容", "intent": "这题想验证什么（内部记录，不展示给学生）", "target_skill_ids": ["本题主要覆盖的能力 id"]}"""


def ask(
    profile: str,
    job_name: str,
    experiences: list[dict],
    targets: list[dict],
    history: list[dict],
    index: int,
    max_questions: int,
) -> dict:
    exp_text = "\n".join(
        f"- [{e.get('type', '')}] {e.get('title', '')}：{e.get('description', '')}" for e in experiences[:12]
    ) or "（学生没有提交材料）"

    target_lines = []
    for t in targets:
        levels = "；".join(f"L{lv['level']} {lv['can_do']}" for lv in t["levels"])
        current = f"L{t['level']}" if t.get("level") else "未定级"
        target_lines.append(
            f"- id={t['id']} {t['name']}（当前 {current}，证据：{t['evidence_name']}）\n  等级描述：{levels}"
        )

    history_text = "\n".join(
        f"Q{i + 1}: {h['question']}\nA{i + 1}: {h['answer'] or '（未回答）'}" for i, h in enumerate(history)
    ) or "（尚无）"

    user = (
        f"学生信息：{profile}\n目标方向：{job_name}\n\n"
        f"【学生材料中的经历】\n{exp_text}\n\n"
        f"【本题优先验证的能力】\n" + "\n".join(target_lines) + "\n\n"
        f"【已问过的问题与回答】\n{history_text}\n\n"
        f"这是第 {index} 题（最多 {max_questions} 题）。请生成下一道问题。"
    )
    result = chat_json(SYSTEM, user, temperature=0.6, label=f"访谈出题·Q{index}")
    question = (result.get("question") or "").strip()
    if not question:
        raise ValueError("访谈 Agent 未生成问题")
    valid_ids = {t["id"] for t in targets}
    target_ids = [i for i in result.get("target_skill_ids") or [] if i in valid_ids] or list(valid_ids)
    return {"question": question, "intent": result.get("intent", ""), "target_skill_ids": target_ids}
