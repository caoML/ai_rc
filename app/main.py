import json
import logging
from typing import Literal

from fastapi import FastAPI, File, Request, UploadFile
from fastapi.responses import JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import config, workflow
from .db import get_db, init_db, to_dicts
from .llm import LLMError
from .seed import load_seed
from .services import graph as graph_svc
from .services import skills as skill_svc
from .services.extract import extract_text

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logging.getLogger("httpx").setLevel(logging.WARNING)  # 屏蔽 httpx 的请求行，LLM 调用有自己的日志
logger = logging.getLogger("api")

app = FastAPI(title="AI 校招陪跑 · 能力评估")

init_db()
load_seed()


@app.exception_handler(KeyError)
async def _not_found(_: Request, exc: KeyError):
    return JSONResponse(status_code=404, content={"detail": str(exc.args[0] if exc.args else exc)})


@app.exception_handler(ValueError)
async def _bad_request(_: Request, exc: ValueError):
    return JSONResponse(status_code=400, content={"detail": str(exc)})


@app.exception_handler(LLMError)
async def _llm_error(_: Request, exc: LLMError):
    return JSONResponse(status_code=502, content={"detail": str(exc)})


def sse(make_generator):
    """把产出进度事件的工作流包装成 SSE 响应。

    响应一旦开始，FastAPI 的异常处理器就不再生效，因此异常必须在生成器内部
    转成 error 事件回传给前端。
    """

    def events():
        try:
            with get_db() as conn:
                for ev in make_generator(conn):
                    yield f"data: {json.dumps(ev, ensure_ascii=False)}\n\n"
        except (KeyError, ValueError, LLMError) as e:
            msg = str(e.args[0] if isinstance(e, KeyError) and e.args else e)
            logger.warning("工作流中断：%s", msg)
            yield f"data: {json.dumps({'stage': 'error', 'message': msg}, ensure_ascii=False)}\n\n"
        except Exception:
            logger.exception("工作流失败")
            yield f"data: {json.dumps({'stage': 'error', 'message': '服务异常，请查看后端日志'}, ensure_ascii=False)}\n\n"

    return StreamingResponse(events(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


# ---------- 元数据 ----------

@app.get("/api/meta")
def meta():
    with get_db() as conn:
        return {
            "jobs": to_dicts(conn.execute("SELECT * FROM job_profile ORDER BY rowid")),
            "frameworks": skill_svc.frameworks(conn),
            "grades": ["大一", "大二", "大三", "大四", "研一", "研二", "研三", "博士", "已毕业"],
            "max_questions": config.MAX_INTERVIEW_QUESTIONS,
            "max_material_chars": config.MAX_MATERIAL_CHARS,
        }


# ---------- 1. 基础信息 ----------

class SessionIn(BaseModel):
    school: str = Field(min_length=1)
    major: str = Field(min_length=1)
    grade: str = Field(min_length=1)
    target_job_id: str


@app.post("/api/sessions")
def create_session(body: SessionIn):
    with get_db() as conn:
        return workflow.create_session(conn, body.school, body.major, body.grade, body.target_job_id)


@app.get("/api/sessions/{sid}")
def get_session(sid: str):
    with get_db() as conn:
        return workflow.session_detail(conn, sid)


# ---------- 2. 材料：先抽文本给学生确认，再统一解析 ----------

@app.post("/api/extract")
def extract_file(file: UploadFile = File(...)):
    """只把文件转成文本返回，不调模型、不入库。前端把它追加到输入框里供学生编辑。"""
    if not file.filename:
        raise ValueError("请选择文件")
    text = extract_text(file.filename, file.file.read()).strip()
    if len(text) < 10:
        raise ValueError(f"没能从「{file.filename}」中读到文字。扫描件或图片型 PDF 没有文字层，请直接粘贴文本")
    return {"filename": file.filename, "text": text}


class MaterialIn(BaseModel):
    content: str
    sources: str = "手动填写"


@app.put("/api/sessions/{sid}/material")
def save_material(sid: str, body: MaterialIn):
    """保存材料文本并解析，SSE 推送进度。"""
    return sse(lambda conn: workflow.save_material(conn, sid, body.content, body.sources))


# ---------- 3. 能力认领 ----------

class ClaimsIn(BaseModel):
    skill_ids: list[str] = []
    new_skills: list[str] = []


@app.get("/api/sessions/{sid}/claims")
def get_claims(sid: str):
    with get_db() as conn:
        return workflow.get_claims(conn, sid)


@app.put("/api/sessions/{sid}/claims")
def save_claims(sid: str, body: ClaimsIn):
    with get_db() as conn:
        return workflow.save_claims(conn, sid, body.skill_ids, body.new_skills)


# ---------- 4. 经历访谈 ----------

class AnswerIn(BaseModel):
    qa_id: int
    answer: str = ""
    skip: bool = False


@app.get("/api/sessions/{sid}/interview")
def interview_state(sid: str):
    with get_db() as conn:
        return workflow.interview_state(conn, sid)


@app.post("/api/sessions/{sid}/interview/next")
def interview_next(sid: str):
    """出下一题，SSE 推送进度。"""
    return sse(lambda conn: workflow.next_question(conn, sid))


@app.post("/api/sessions/{sid}/interview/answer")
def interview_answer(sid: str, body: AnswerIn):
    """提交回答并逐项定级，SSE 推送进度。"""
    return sse(lambda conn: workflow.answer_question(conn, sid, body.qa_id, body.answer, body.skip))


@app.post("/api/sessions/{sid}/interview/stop")
def interview_stop(sid: str):
    with get_db() as conn:
        workflow.finish_interview(conn, sid)
        return {"ok": True}


# ---------- 5. 能力图谱 ----------

@app.get("/api/sessions/{sid}/graph")
def get_graph(sid: str):
    with get_db() as conn:
        return graph_svc.build_graph(conn, sid)


# ---------- 审核后台：LLM 生成的新技能 ----------

class ReviewIn(BaseModel):
    action: Literal["approve", "reject"]
    name: str | None = None
    domain: str | None = None
    framework_type: Literal["tech", "soft"] | None = None
    aliases: list[str] | None = None
    levels: list[str] | None = None


@app.get("/api/review/skills")
def review_list(status: Literal["pending", "approved", "rejected"] = "pending"):
    with get_db() as conn:
        return skill_svc.list_for_review(conn, status)


@app.post("/api/review/skills/{skill_id}")
def review_skill(skill_id: str, body: ReviewIn):
    with get_db() as conn:
        return skill_svc.review(conn, skill_id, body.action, body.model_dump(exclude={"action"}))


if config.WEB_DIR.is_dir():
    app.mount("/", StaticFiles(directory=config.WEB_DIR, html=True), name="web")
else:
    logger.warning("前端产物不存在：%s，接口可用但页面 404。先执行 cd web && npm install && npm run build，"
                   "开发时也可直接用 npm run dev（5173，接口代理到本服务）", config.WEB_DIR)
