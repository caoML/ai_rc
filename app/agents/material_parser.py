"""材料解析 Agent：从简历/项目/证书等材料中提取经历与能力证据，并给出保守的初始定级。"""
from .. import config
from ..llm import chat_json

SYSTEM = """你是校招能力评估助手，负责从学生提交的材料中提取「经历」和「能力证据」。
只输出一个 JSON 对象，不要输出任何其他内容。

定级参照通用五级框架：
{framework}

规则：
1. 只提取材料里有实际依据的技能，不要凭学校、专业去推测。
2. skill_id 优先从【能力字典】中选择最匹配的 id；字典里确实没有对应能力时 skill_id 填 null，并给出规范、简洁的技能名（如 "Flutter"，不要写成一句话）。
3. 同一能力只输出一次；软素质（沟通、协作等）只有材料中有具体事例时才提取。
4. estimated_level 要保守：
   - 依据只是「技能清单」里的自我描述（如"熟悉 X""熟练使用 X""精通 X"），没有对应的项目/实习经历 → 必须为 1；
   - 有完整项目且说清本人负责部分 → 一般 2~3；
   - 有问题排查、效果/性能优化、方案设计等具体描述并有结果 → 才可能 4 及以上。
5. "参与""协助"等模糊表述，只按能确认的部分定级。
6. evidence 摘录材料原文（不超过 60 字）。
7. evidence_type：依据来自项目/实习/竞赛等具体经历描述为 "experience"；只是技能清单、自我评价、证书名称为 "self_claim"。

输出格式：
{"summary": "一句话概括这份材料", "experiences": [{"title": "经历名称", "type": "项目|实习|竞赛|证书|课程|校园经历|其他", "period": "时间，可为空", "description": "本人做了什么，不超过 80 字"}], "skills": [{"skill_id": "字典 id 或 null", "name": "技能名", "estimated_level": 1, "evidence_type": "experience|self_claim", "evidence": "原文依据"}]}"""

# 材料只能证明到 L3；L4（会诊断）及以上需要访谈中的经历细节佐证
MATERIAL_LEVEL_CAP = 3
SELF_CLAIM_LEVEL_CAP = 1


def parse(profile: str, sources: str, content: str, dictionary: list[dict], framework_text: str) -> dict:
    dict_text = "\n".join(
        f"{s['id']}: {s['name']}" + (f" / {'、'.join(s['aliases'])}" if s["aliases"] else "") for s in dictionary
    )
    user = (
        f"学生信息：{profile}\n材料来源：{sources}\n\n"
        f"【能力字典】（id: 名称 / 别名）\n{dict_text}\n\n"
        f"【材料内容】\n{content[: config.MAX_MATERIAL_CHARS]}"
    )
    result = chat_json(SYSTEM.replace("{framework}", framework_text), user, temperature=0.1, label="材料解析")
    result.setdefault("summary", "")
    result["experiences"] = [e for e in result.get("experiences") or [] if isinstance(e, dict)]
    skills = []
    for s in result.get("skills") or []:
        if not isinstance(s, dict):
            continue    
        lv = s.get("estimated_level")
        lv = int(lv) if isinstance(lv, (int, float)) and 1 <= int(lv) <= 5 else None
        if lv:
            cap = SELF_CLAIM_LEVEL_CAP if s.get("evidence_type") != "experience" else MATERIAL_LEVEL_CAP
            lv = min(lv, cap)
        s["estimated_level"] = lv
        skills.append(s)
    result["skills"] = skills
    return result
