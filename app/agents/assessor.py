"""定级 Agent：结合材料证据与访谈回答，对单项能力按五级框架定级并给出证据强度。"""
from ..llm import chat_json

SYSTEM = """你是校招能力评估专家，根据证据判断学生在某项能力上的等级。
只输出一个 JSON 对象，不要输出任何其他内容。

【第一步：定 level】按顺序判断，取第一个匹配的分支：
1. 材料和访谈里都完全没有提到这项能力 → level = null
2. 证据里提到了这项能力，但无法确认本人实际做到什么程度 → level = 1。包括：
   - 只有自我评价（"精通""熟悉""熟练"），措辞再夸张也一律 L1
   - 只有证书名称、课程名称
   - 只写"参与""协助"某项目，没说清本人负责什么
   - 学生明确表示没有相关实践
   这些情况一律给 1，不要输出 null
3. 其余情况：对照等级描述，取「本人实际做过且有具体细节支撑」的最高等级。
   - 自我评价、他人完成的部分、"参与""协助"等无法确认的部分，都不能作为升级依据
   - 访谈暴露实际水平低于材料所写时，按访谈反映的真实情况定级，必要时下调

【第二步：定 evidence_level】先看访谈，再看材料：
- 访谈回答中有与这项能力相关的具体做法、遇到的问题、解决过程或结果数据 → 2
- 否则（回答笼统、与这项能力无关、学生表示没做过、或没有访谈记录）：
  材料里有这项能力的描述 → 1；材料里也没有 → 0

rationale 用一两句话说明定级理由，面向学生，语气客观友好，不超过 80 字。

输出格式：
{"level": 1, "evidence_level": 0, "rationale": "定级理由", "key_evidence": "支撑定级的关键原话（不超过 60 字），没有则为空字符串"}"""


def assess(skill: dict, material_quotes: list[str], qas: list[dict], current_level: int | None) -> dict:
    levels = "\n".join(f"L{lv['level']}：{lv['can_do']}" for lv in skill["levels"])
    material_text = "\n".join(f"- {q}" for q in material_quotes if q) or "（无）"
    qa_text = "\n".join(f"问：{qa['question']}\n答：{qa['answer']}" for qa in qas) or "（无）"
    user = (
        f"【能力】{skill['name']}（{'素质类' if skill['framework_type'] == 'soft' else '技术类'}）\n"
        f"【等级描述】\n{levels}\n\n"
        f"【材料证据】\n{material_text}\n\n"
        f"【访谈记录】\n{qa_text}\n\n"
        f"当前等级：{f'L{current_level}' if current_level else '未定级'}。请给出定级结果。"
    )
    result = chat_json(SYSTEM, user, temperature=0.1, label=f"定级·{skill['name']}")

    level = result.get("level")
    level = int(level) if isinstance(level, (int, float)) and 1 <= int(level) <= 5 else None
    ev = result.get("evidence_level")
    ev = int(ev) if isinstance(ev, (int, float)) and 0 <= int(ev) <= 2 else 0
    return {
        "level": level,
        "evidence_level": ev,
        "rationale": (result.get("rationale") or "").strip(),
        "key_evidence": (result.get("key_evidence") or "").strip(),
    }
