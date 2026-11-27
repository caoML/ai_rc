# AI 校招陪跑 · 能力评估模块

工作流 + Agent 的能力评估 MVP：基础信息 → 材料整理 → 能力认领 → 自适应经历访谈 → 能力图谱。

材料这一步分两段：文件先由脚本抽成文本、回填到输入框让学生核对和补充（可反复导入多个文件，合并成一份文本）；
点「下一步」时才调一次模型，解析出经历与能力证据并预勾选能力。文本没改动时不会重复调用模型。

## 快速开始

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env          # 填入 LLM_API_KEY
cd web && npm install && npm run build && cd ..   # 前端产物到 web/dist
uvicorn app.main:app --reload --port 8000
```

打开 http://localhost:8000 。启动时自动建表并加载能力图谱种子数据，数据库位于 `data/app.db`。

改前端时另开一个终端跑 `cd web && npm run dev`，访问 http://localhost:5173 ，`/api` 自动代理到 8000 端口，
改完再 `npm run build` 更新产物。尚未迁移到 React 的步骤仍可在 `/legacy.html` 使用旧版单页。

## 结构

```
app/
  seed/skill_graph.json   固定能力图谱：两套五级框架 + 25 项能力 + 3 个目标方向的岗位要求
  seed.py                 按 id 增量 upsert 种子数据（替换 JSON 后重启即可生效）
  workflow.py             流程编排：阶段流转、访谈出题优先级、证据合并
  agents/
    material_parser.py    材料解析：提取经历与能力证据，保守初始定级
    interviewer.py        经历访谈：问经历不问能力，一次一题
    assessor.py           定级：按五级框架给出等级 + 证据强度
    skill_generator.py    新技能：套用五级框架生成描述，入库标记待审核
  services/
    skills.py             能力字典：归一化匹配、新技能入库、人工审核
    graph.py              能力图谱：岗位匹配度、差距、待补证据、优势项
    extract.py            pdf / docx / txt 文本提取
  main.py                 FastAPI 接口
web/                      前端 React + antd + Vite 工程
  src/api/                接口封装（api / apiStream，SSE 逐段解析）
  src/steps/              五个评估步骤，目前只迁了 ProfileStep
  src/components/         自定义可视化（五级 + 证据强度进度条）
  public/legacy.html      旧版原生单页，未迁移的步骤仍在这里
  dist/                   构建产物，由 FastAPI 托管（config.WEB_DIR）
tests/
  run_eval.py             回归评测：准确率、一致性、开关思考对比
  cases/                  标注样本（标准答案需业内评审校准）
```

## 关键设计

- **关闭推理模型的思考**：`glm-5.3` 默认会在材料解析这类"多项判断"任务上产生上万 reasoning token
  （实测 13220 个、耗时 357 秒）。四个 Agent 的判断依据都已写进提示词，关掉思考后结果一致、耗时 13 秒。
  由 `LLM_DISABLE_THINKING` 控制（默认开启），服务不支持该参数时会自动降级重试。

- **证据强度**：每条用户能力都记录 `evidence_level`（0 自称 / 1 材料 / 2 经历 / 3 验证）。匹配度按证据折算（×0.5 / ×0.8 / ×1）。
- **定级上限（代码强制，不依赖 prompt）**：材料里只有自我描述（"熟练使用 X"）最高 L1；有经历描述的材料最高 L3；L4 及以上必须有访谈中的细节佐证。
- **访谈出题优先级**：岗位权重 ×2 + 证据缺口（自称 +3、材料 +1.5）+ 未达岗位要求 +1 − 已问次数 ×3。每题最多覆盖 2 项能力，没有值得问的能力时提前结束。
- **可随时停**：每答一题立即增量定级，任何时刻都能查看图谱。
- **进度可见**：材料解析、访谈出题、答题定级三处都走 SSE 推送进度（做完打勾、进行中计时、失败标红并可重试），
  因为每处都可能调用多次模型（如一题覆盖 2 项能力就要定级 2 次）。失败时回答不落库，可直接重试。
- **字典与实例分离**：`skill` / `skill_level_desc` 是平台字典，`user_skill` 是学生的能力实例。新技能先做名称/别名归一化匹配，未命中才由 LLM 生成（`status = pending`），在审核后台通过后转为正式字典项。

## 评测

```bash
python -m tests.run_eval                  # 定级回归集
python -m tests.run_eval --suite material # 材料解析回归集
python -m tests.run_eval --repeat 3       # 一致性测试
python -m tests.run_eval --thinking both  # 对比开/关思考
```

改提示词、换模型、调参数后跑一遍，看定级是变准还是变差。退出码非 0 表示有样本未通过。
详见 `tests/README.md`。

## 主要接口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/meta` | 目标方向、框架、年级等元数据 |
| POST | `/api/sessions` | 创建评估（学校/专业/年级/目标方向） |
| POST | `/api/extract` | 文件转文本（只抽文本，不调模型） |
| PUT | `/api/sessions/{sid}/material` | 保存材料文本并解析（SSE 推送进度，末条为 `stage=done`） |
| GET/PUT | `/api/sessions/{sid}/claims` | 获取/保存能力认领 |
| POST | `/api/sessions/{sid}/interview/next` | 获取下一题（SSE） |
| POST | `/api/sessions/{sid}/interview/answer` | 回答或跳过，逐项定级（SSE） |
| POST | `/api/sessions/{sid}/interview/stop` | 结束访谈 |
| GET | `/api/sessions/{sid}/graph` | 能力图谱 |
| GET/POST | `/api/review/skills[/{id}]` | 新技能审核 |
