"""新技能框架生成 Agent：字典里匹配不到的技能，套用通用五级框架生成等级描述（入库后标记待审核）。"""
from ..llm import chat_json

SYSTEM = """你是校招能力框架设计专家，需要为一个能力字典中尚未收录的新技能生成五级描述。
只输出一个 JSON 对象，不要输出任何其他内容。

通用五级框架：
{framework}

要求：
1. name 给出业内通用的规范名称；aliases 给出常见别名/写法（2~5 个）。
2. domain 优先从已有领域中选择，都不合适时才新建一个简短的领域名。
3. framework_type：技术、工具、语言类为 "tech"；沟通、协作等通用素质为 "soft"。
4. 5 个等级逐级递进，严格对应框架含义；每条 can_do 写成可观察、可验证的行为，面向校招生视角，不超过 40 字。
5. 这是平台通用的能力字典条目：「出现上下文」只用于理解技能含义，描述中不得出现该学生的具体项目、页面、业务名称。

输出格式：
{"name": "", "aliases": [], "domain": "", "framework_type": "tech", "levels": [{"level": 1, "can_do": ""}, {"level": 2, "can_do": ""}, {"level": 3, "can_do": ""}, {"level": 4, "can_do": ""}, {"level": 5, "can_do": ""}]}"""


def generate(name: str, context: str, domains: list[str], framework_text: str) -> dict:
    user = f"新技能：{name}\n出现上下文：{context or '（无）'}\n已有领域：{'、'.join(domains)}"
    result = chat_json(SYSTEM.replace("{framework}", framework_text), user, temperature=0.3, label=f"新技能·{name}")

    levels = {}
    for lv in result.get("levels") or []:
        if isinstance(lv, dict) and lv.get("level") in (1, 2, 3, 4, 5) and lv.get("can_do"):
            levels[lv["level"]] = str(lv["can_do"]).strip()
    if len(levels) != 5:
        raise ValueError(f"新技能「{name}」的五级描述生成不完整")

    ftype = result.get("framework_type")
    return {
        "name": (result.get("name") or name).strip(),
        "aliases": [str(a).strip() for a in result.get("aliases") or [] if str(a).strip()],
        "domain": (result.get("domain") or "其他").strip(),
        "framework_type": ftype if ftype in ("tech", "soft") else "tech",
        "levels": [levels[i] for i in range(1, 6)],
    }
