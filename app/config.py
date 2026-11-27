import os
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")

LLM_BASE_URL = os.getenv("LLM_BASE_URL") or "https://tokenhub.tencentmaas.com/v1"
LLM_API_KEY = os.getenv("LLM_API_KEY", "")
LLM_MODEL = os.getenv("LLM_MODEL") or "glm-5.3"
LLM_TIMEOUT = float(os.getenv("LLM_TIMEOUT", "180"))

# 关闭推理模型的思考过程。glm-5.3 默认会在材料解析这类"多项判断"任务上
# 产生上万 reasoning token（实测 13220 个、耗时 357 秒），而本项目的四个
# Agent 都已把判断依据写进提示词，关掉后结果一致且快 20 倍以上。
# 若换成不支持该参数的服务，首次调用会自动降级为不带参数重试。
LLM_DISABLE_THINKING = os.getenv("LLM_DISABLE_THINKING", "1") not in ("0", "false", "False")

DB_PATH = Path(os.getenv("DB_PATH") or BASE_DIR / "data" / "app.db")
SEED_FILE = BASE_DIR / "app" / "seed" / "skill_graph.json"
WEB_DIR = BASE_DIR / "web" / "dist"  # 前端 Vite 构建产物（cd web && npm run build）

MAX_INTERVIEW_QUESTIONS = int(os.getenv("MAX_INTERVIEW_QUESTIONS", "8"))
MAX_NEW_SKILLS_PER_ROUND = 5
MAX_MATERIAL_CHARS = 12000
