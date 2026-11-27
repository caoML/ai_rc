"""定级 / 材料解析回归评测。

用法：
    python -m tests.run_eval                      # 跑定级回归集
    python -m tests.run_eval --suite material     # 跑材料解析回归集
    python -m tests.run_eval --suite all
    python -m tests.run_eval --repeat 5           # 一致性测试：每个样本跑 5 次看波动
    python -m tests.run_eval --case diagnose_with_result   # 只跑某个样本
    python -m tests.run_eval --thinking on|off|both        # 对比开/关思考的影响
    python -m tests.run_eval --workers 4          # 并发（默认 4）
"""
import argparse
import json
import logging
import sys
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

logging.basicConfig(level=logging.WARNING, format="%(levelname)s %(name)s: %(message)s")

from app import config, llm  # noqa: E402
from app.agents import assessor, material_parser  # noqa: E402
from app.db import get_db, init_db  # noqa: E402
from app.seed import load_seed  # noqa: E402
from app.services import skills as skill_svc  # noqa: E402

CASES_DIR = Path(__file__).parent / "cases"
OK, BAD, WARN, DIM, END = "\033[32m", "\033[31m", "\033[33m", "\033[90m", "\033[0m"


def c(text, color):
    return f"{color}{text}{END}" if sys.stdout.isatty() else str(text)


def lv(level):
    return f"L{level}" if level else "null"


# ---------------- 定级评测 ----------------

def run_assess_case(case: dict, dictionary: dict) -> dict:
    skill = dictionary.get(case["skill_id"])
    if not skill:
        return {"case": case, "error": f"能力字典里没有 {case['skill_id']}"}
    t0 = time.perf_counter()
    try:
        raw = assessor.assess(skill, case.get("material", []), case.get("qas", []), None)
    except Exception as e:
        return {"case": case, "error": str(e)[:120]}

    # 套用 workflow.answer_question 的兜底规则，使评测结果与线上实际存储一致
    has_material = bool(case.get("material"))
    ev = max(raw["evidence_level"], 1 if has_material else 0)
    level = raw["level"]
    if level is not None and ev < 2:
        level = min(level, 3)
    got = {**raw, "level": level, "evidence_level": ev}

    exp = case["expect"]
    tol = case.get("tolerance", 0)
    gl, el = got["level"], exp["level"]
    if gl is None or el is None:
        level_ok, delta = gl == el, None
    else:
        delta = gl - el
        level_ok = abs(delta) <= tol
    want_ev = exp["evidence_level"]
    want_ev = want_ev if isinstance(want_ev, list) else [want_ev]
    ev_ok = got["evidence_level"] in want_ev
    return {"case": case, "got": got, "raw": raw, "level_ok": level_ok, "ev_ok": ev_ok,
            "want_ev": want_ev, "delta": delta, "elapsed": time.perf_counter() - t0}


def print_assess(results: list[dict]) -> tuple[int, int]:
    print(f"\n{'样本':<26}{'组':<12}{'期望':<10}{'实际':<10}{'证据':<10}结果")
    print("─" * 92)
    passed = high = low = ev_wrong = 0
    for r in results:
        case = r["case"]
        if r.get("error"):
            print(f"{case['id']:<26}{case['group']:<12}{c('调用失败: ' + r['error'], BAD)}")
            continue
        exp, got = case["expect"], r["got"]
        tol = case.get("tolerance", 0)
        both = r["level_ok"] and r["ev_ok"]
        if both:
            passed += 1
            mark = c("✓", OK)
        else:
            mark = c("✗", BAD)
            if not r["level_ok"]:
                if r["delta"] and r["delta"] > 0:
                    high += 1
                else:
                    low += 1
            if not r["ev_ok"]:
                ev_wrong += 1
        note = []
        if not r["level_ok"]:
            note.append(f"等级偏{'高' if (r['delta'] or 0) > 0 else '低'}{abs(r['delta']) if r['delta'] else ''}")
        if not r["ev_ok"]:
            note.append("证据等级不符")
        print(f"{case['id']:<26}{case['group']:<12}"
              f"{lv(exp['level']) + (f'±{tol}' if tol else ''):<10}"
              f"{c(lv(got['level']), OK if r['level_ok'] else BAD):<19}"
              f"{c(got['evidence_level'], OK if r['ev_ok'] else BAD)}"
              f"{'/' + '或'.join(map(str, r['want_ev'])) if not r['ev_ok'] else '':<18}"
              f"{mark} {c('/'.join(note), WARN)}")
        if not both:
            print(f"{DIM}{'':<26}标准：{case['why']}{END}")
            if r["raw"]["evidence_level"] != got["evidence_level"]:
                print(f"{DIM}{'':<26}模型原始证据等级 {r['raw']['evidence_level']}，经兜底修正为 {got['evidence_level']}{END}")
            print(f"{DIM}{'':<26}模型：{got['rationale'][:70]}{END}")

    total = len(results)
    print("─" * 92)
    print(f"准确 {c(f'{passed}/{total}', OK if passed == total else WARN)}"
          f"（{passed / total * 100:.0f}%）  等级偏高 {high}  偏低 {low}  证据等级错 {ev_wrong}")
    return passed, total


# ---------------- 材料解析评测 ----------------

def run_material_case(case: dict, dictionary: list[dict], framework_text: str) -> dict:
    try:
        parsed = material_parser.parse(
            case["profile"], "回归测试", case["content"], dictionary, framework_text
        )
    except Exception as e:
        return {"case": case, "error": str(e)[:120]}

    by_id = {s.get("skill_id"): s for s in parsed["skills"] if s.get("skill_id")}
    checks = []
    for want in case["expect_skills"]:
        if want["skill_id"] is None:
            hit = next((s for s in parsed["skills"]
                        if not s.get("skill_id") and want["name_contains"].lower() in str(s.get("name", "")).lower()),
                       None)
            label = f"新技能 {want['name_contains']}"
        else:
            hit = by_id.get(want["skill_id"])
            label = want["skill_id"]

        if not hit:
            checks.append({"label": label, "ok": False, "detail": "未识别到", "why": want["why"]})
            continue
        got_lv = hit.get("estimated_level")
        problems = []
        if "exact_level" in want and got_lv != want["exact_level"]:
            problems.append(f"等级 {lv(got_lv)} ≠ 期望 {lv(want['exact_level'])}")
        if "max_level" in want and got_lv and got_lv > want["max_level"]:
            problems.append(f"等级 {lv(got_lv)} 超过上限 {lv(want['max_level'])}")
        if "evidence_type" in want and hit.get("evidence_type") != want["evidence_type"]:
            problems.append(f"证据类型 {hit.get('evidence_type')} ≠ {want['evidence_type']}")
        checks.append({"label": label, "ok": not problems,
                       "detail": "、".join(problems) or f"{lv(got_lv)} {hit.get('evidence_type', '')}",
                       "why": want["why"]})

    for forbidden in case.get("forbid_skills", []):
        hit = forbidden in by_id
        checks.append({"label": f"不应出现 {forbidden}", "ok": not hit,
                       "detail": "被错误识别" if hit else "正确未识别",
                       "why": case.get("why_forbid", "")})

    # 整份材料的等级上限：用于"纯自述简历不应产出任何 L2 以上"这类整体约束
    if "all_level_max" in case:
        cap = case["all_level_max"]
        over = [f"{s.get('name')}={lv(s.get('estimated_level'))}" for s in parsed["skills"]
                if s.get("estimated_level") and s["estimated_level"] > cap]
        checks.append({"label": f"所有技能 ≤ L{cap}", "ok": not over,
                       "detail": "超限：" + "、".join(over) if over else f"全部不超过 L{cap}",
                       "why": case.get("why_all_level", "")})

    exp_min = case.get("expect_experiences_min", 0)
    got_exp = len(parsed["experiences"])
    checks.append({"label": "经历数量", "ok": got_exp >= exp_min,
                   "detail": f"{got_exp} 段（期望 ≥{exp_min}）", "why": ""})
    return {"case": case, "checks": checks, "parsed": parsed}


def print_material(results: list[dict]) -> tuple[int, int]:
    passed = total = 0
    for r in results:
        case = r["case"]
        print(f"\n{case['id']}（{case['group']}）")
        if r.get("error"):
            print(f"  {c('调用失败: ' + r['error'], BAD)}")
            continue
        for ck in r["checks"]:
            total += 1
            if ck["ok"]:
                passed += 1
            print(f"  {c('✓' if ck['ok'] else '✗', OK if ck['ok'] else BAD)} {ck['label']:<28}{ck['detail']}")
            if not ck["ok"] and ck["why"]:
                print(f"{DIM}    标准：{ck['why']}{END}")
        extra = [s.get("name") for s in r["parsed"]["skills"]
                 if s.get("skill_id") not in {w["skill_id"] for w in case["expect_skills"]}]
        if extra:
            print(f"{DIM}    另外识别到：{', '.join(str(x) for x in extra)}{END}")
    print("\n" + "─" * 92)
    print(f"检查项通过 {c(f'{passed}/{total}', OK if passed == total else WARN)}（{passed / max(total, 1) * 100:.0f}%）")
    return passed, total


# ---------------- 一致性测试 ----------------

def run_consistency(cases: list[dict], dictionary: dict, repeat: int, workers: int) -> int:
    """同一样本重复跑，区分「完全稳定」「容差内波动」「超出容差」三种情况。"""
    print(f"\n一致性测试：每个样本跑 {repeat} 次（temperature=0.1）")
    print(f"\n{'样本':<26}{'期望':<10}{'各次结果':<26}{'众数':<12}结论")
    print("─" * 92)
    exact = within = out = 0
    for case in cases:
        with ThreadPoolExecutor(max_workers=workers) as pool:
            got = list(pool.map(lambda _: run_assess_case(case, dictionary), range(repeat)))
        levels = [r["got"]["level"] if not r.get("error") else "ERR" for r in got]
        counter = Counter(levels)
        mode, mode_n = counter.most_common(1)[0]
        all_ok = all(r.get("level_ok") for r in got)

        if len(counter) == 1:
            exact += 1
            verdict = c("稳定", OK)
        elif all_ok:
            within += 1
            verdict = c("容差内波动", WARN)
        else:
            out += 1
            verdict = c("超出容差", BAD)

        tol = case.get("tolerance", 0)
        print(f"{case['id']:<26}"
              f"{lv(case['expect']['level']) + (f'±{tol}' if tol else ''):<10}"
              f"{' '.join(lv(x) if x != 'ERR' else 'ERR' for x in levels):<26}"
              f"{lv(mode) + f'({mode_n}/{repeat})':<12}{verdict}")
    print("─" * 92)
    print(f"完全稳定 {c(exact, OK)}  容差内波动 {c(within, WARN if within else OK)}  "
          f"超出容差 {c(out, BAD if out else OK)}  / 共 {len(cases)} 个样本")
    return out


# ---------------- 入口 ----------------

def load(name: str) -> list[dict]:
    data = json.loads((CASES_DIR / f"{name}_cases.json").read_text(encoding="utf-8"))
    return data["cases"]


def main() -> int:
    p = argparse.ArgumentParser()
    p.add_argument("--suite", default="assess", choices=["assess", "material", "all"])
    p.add_argument("--case", help="只跑指定 id（可逗号分隔）")
    p.add_argument("--group", help="只跑指定 group")
    p.add_argument("--repeat", type=int, default=1, help=">1 时做一致性测试")
    p.add_argument("--thinking", default="current", choices=["current", "on", "off", "both"])
    p.add_argument("--workers", type=int, default=4)
    args = p.parse_args()

    init_db()
    load_seed()
    with get_db() as conn:
        dict_list = skill_svc.list_skills(conn, statuses=("approved",))
        framework_text = skill_svc.framework_text(conn)
        dict_by_id = {s["id"]: skill_svc.get_skill(conn, s["id"]) for s in dict_list}

    def pick(cases):
        if args.case:
            ids = {x.strip() for x in args.case.split(",")}
            cases = [x for x in cases if x["id"] in ids]
        if args.group:
            cases = [x for x in cases if x["group"] == args.group]
        return cases

    modes = {"current": [config.LLM_DISABLE_THINKING], "on": [False], "off": [True],
             "both": [True, False]}[args.thinking]
    exit_code = 0

    for disable in modes:
        config.LLM_DISABLE_THINKING = disable
        llm._thinking_param_ok = True
        if args.thinking != "current":
            print(f"\n{'=' * 92}\n模型 {config.LLM_MODEL}｜思考 {'关闭' if disable else '开启'}\n{'=' * 92}")
        else:
            print(f"模型 {config.LLM_MODEL}｜思考 {'关闭' if disable else '开启'}")

        if args.suite in ("assess", "all"):
            cases = pick(load("assess"))
            if args.repeat > 1:
                if run_consistency(cases, dict_by_id, args.repeat, args.workers):
                    exit_code = 1
            else:
                t0 = time.perf_counter()
                with ThreadPoolExecutor(max_workers=args.workers) as pool:
                    results = list(pool.map(lambda x: run_assess_case(x, dict_by_id), cases))
                passed, total = print_assess(results)
                print(f"耗时 {time.perf_counter() - t0:.0f}s")
                if passed < total:
                    exit_code = 1

        if args.suite in ("material", "all"):
            cases = pick(load("material"))
            t0 = time.perf_counter()
            with ThreadPoolExecutor(max_workers=args.workers) as pool:
                results = list(pool.map(lambda x: run_material_case(x, dict_list, framework_text), cases))
            passed, total = print_material(results)
            print(f"耗时 {time.perf_counter() - t0:.0f}s")
            if passed < total:
                exit_code = 1

    return exit_code


if __name__ == "__main__":
    sys.exit(main())
