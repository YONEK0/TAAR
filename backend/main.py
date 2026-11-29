"""TAAR Demo 后端（T1）。

FastAPI 应用，提供案件/证据存取、三种推理来源（fixture / vlm / manual）、
候选回放（委托物理模块）与人工复核版本。

公共数据契约见 :mod:`backend.schemas`；存储见 :mod:`backend.storage`；
模型适配见 :mod:`backend.vlm`；运动计算由 ``backend.physics.compute_replay`` 提供。
"""
from __future__ import annotations

import copy
import io
import json
import os
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fastapi import Body, FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from pydantic import ValidationError

from . import storage, vlm
from .schemas import (
    Analysis,
    CaseRecord,
    Evidence,
    Revision,
    RevisionRequest,
)

_PROJECT_ROOT = Path(__file__).resolve().parent.parent
FIXTURES_DIR = _PROJECT_ROOT / "fixtures" / "rear_end"
DEMO_TITLE = "直线追尾 · 双候选"
DEMO_EVIDENCE_FILES = ("E01.png", "E02.png")

app = FastAPI(title="TAAR Demo API", version="1.0")

# 允许本地前端（Vite 开发服务器等）跨域访问。
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:4173",
        "http://127.0.0.1:4173",
    ],
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# --------------------------------------------------------------------------- #
# 工具函数
# --------------------------------------------------------------------------- #
def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _evidence_url(case_id: str, evidence_id: str) -> str:
    return f"/api/cases/{case_id}/evidence/{evidence_id}"


def _load_or_404(case_id: str) -> CaseRecord:
    try:
        return storage.load_case(case_id)
    except storage.CaseNotFoundError:
        raise HTTPException(status_code=404, detail=f"案件 {case_id} 不存在")


def _load_fixture_analysis() -> Analysis:
    path = FIXTURES_DIR / "analysis.json"
    if not path.exists():
        raise HTTPException(status_code=500, detail="内置样例 analysis.json 缺失")
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return Analysis.model_validate(data)
    except (ValueError, ValidationError) as exc:
        raise HTTPException(status_code=500, detail="内置样例 analysis.json 无法解析") from exc


def _placeholder_png(text: str) -> bytes:
    """在缺少内置 PNG 时生成占位图，保证内置演示仍可打开两张证据。"""
    try:
        from PIL import Image, ImageDraw  # 延迟导入，缺失时回退

        image = Image.new("RGB", (640, 360), (246, 246, 246))
        draw = ImageDraw.Draw(image)
        draw.rectangle([16, 16, 624, 344], outline=(90, 90, 90), width=3)
        draw.text((36, 40), text, fill=(30, 30, 30))
        draw.text((36, 76), "合成示例（占位图）", fill=(120, 120, 120))
        buffer = io.BytesIO()
        image.save(buffer, format="PNG")
        return buffer.getvalue()
    except Exception:
        # 1x1 透明 PNG 兜底。
        import base64

        return base64.b64decode(
            b"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII="
        )


def _demo_image_bytes(filename: str) -> bytes:
    path = FIXTURES_DIR / filename
    if path.exists():
        return path.read_bytes()
    # T0 尚未提供内置 PNG 时退回占位图，避免演示/测试失败。
    return _placeholder_png(filename)


def _format_validation_error(exc: ValidationError) -> str:
    parts: list[str] = []
    for err in exc.errors():
        loc = ".".join(str(part) for part in err.get("loc", ()) if part != "body")
        message = str(err.get("msg", "无效")).replace("Value error, ", "")
        parts.append(f"{loc or 'root'}: {message}")
    return "分析结果校验失败：" + "；".join(parts)


def _unique_candidate_id(analysis: Analysis, base: str) -> str:
    existing = {candidate.id for candidate in analysis.candidates}
    index = 1
    while True:
        candidate_id = f"{base}-R{index}"
        if candidate_id not in existing:
            return candidate_id
        index += 1


def _load_compute_replay():
    """惰性加载物理模块，避免 T2 未合入时整个应用无法导入。"""
    try:
        from .physics import compute_replay  # type: ignore

        return compute_replay
    except Exception:
        pass
    try:
        from backend.physics import compute_replay  # type: ignore

        return compute_replay
    except Exception as exc:  # pragma: no cover - 依赖未就绪
        raise HTTPException(status_code=503, detail="物理计算模块尚未就绪，暂无法回放") from exc


# --------------------------------------------------------------------------- #
# 异常处理（统一中文、不泄露堆栈）
# --------------------------------------------------------------------------- #
_PYDANTIC_MESSAGES = {
    "missing": "缺少必填字段",
    "string_type": "必须为字符串",
    "int_type": "必须为整数",
    "float_type": "必须为数值",
    "list_type": "必须为数组",
    "dict_type": "必须为对象",
    "greater_than": "必须大于限定值",
    "greater_than_equal": "必须大于或等于限定值",
    "less_than": "必须小于限定值",
    "less_than_equal": "必须小于或等于限定值",
    "string_too_short": "长度不足",
    "string_too_long": "长度超出限制",
}


def _translate_error(entry: Any) -> tuple[str, str]:
    field = ".".join(str(part) for part in entry.get("loc", ()) if part not in ("body",))
    err_type = entry.get("type", "")
    if err_type == "value_error":
        # 自定义校验器通常已给出中文信息。
        message = str(entry.get("msg", "无效")).replace("Value error, ", "")
    else:
        message = _PYDANTIC_MESSAGES.get(err_type, entry.get("msg", "无效"))
    return field or "body", message


@app.exception_handler(RequestValidationError)
async def _handle_request_validation(_: Request, exc: RequestValidationError) -> JSONResponse:
    errors = []
    for entry in exc.errors():
        field, message = _translate_error(entry)
        errors.append({"field": field, "message": message})
    return JSONResponse(
        status_code=422,
        content={"detail": "请求参数校验失败", "errors": errors},
    )


@app.exception_handler(HTTPException)
async def _handle_http_exception(_: Request, exc: HTTPException) -> JSONResponse:
    detail = exc.detail
    if isinstance(detail, dict):
        content = {"detail": detail.get("message", "请求错误"), "errors": detail.get("errors")}
    else:
        content = {"detail": detail}
    return JSONResponse(status_code=exc.status_code, content=content)


@app.exception_handler(Exception)
async def _handle_unexpected(_: Request, exc: Exception) -> JSONResponse:  # pragma: no cover
    return JSONResponse(status_code=500, content={"detail": "服务器内部错误，请稍后重试"})


# --------------------------------------------------------------------------- #
# 健康检查
# --------------------------------------------------------------------------- #
@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


# --------------------------------------------------------------------------- #
# 案件创建
# --------------------------------------------------------------------------- #
@app.post("/api/cases/demo")
def create_demo_case() -> CaseRecord:
    """建立独立的内置示例案件，载入 fixture 分析与两张本地证据图。"""
    case_id = "demo-" + uuid.uuid4().hex[:12]
    evidence: list[Evidence] = []
    for index, filename in enumerate(DEMO_EVIDENCE_FILES, start=1):
        evidence_id = f"E{index:02d}"
        data = _demo_image_bytes(filename)
        storage.save_evidence(case_id, evidence_id, data)
        evidence.append(
            Evidence(
                evidence_id=evidence_id,
                filename=filename,
                mime_type="image/png",
                url=_evidence_url(case_id, evidence_id),
            )
        )
    record = CaseRecord(
        case_id=case_id,
        title=DEMO_TITLE,
        created_at=_now_iso(),
        notes="",
        source="fixture",
        evidence=evidence,
        analysis=_load_fixture_analysis(),
    )
    storage.save_case(record)
    return record


@app.post("/api/cases")
async def create_case(
    images: list[UploadFile] = File(...),
    notes: str = Form(""),
) -> CaseRecord:
    """上传多张图片建立案件。生成案内 E01 等编号，保存原始字节与 MIME，不自动推断。"""
    uploads = [upload for upload in images if upload is not None and (upload.filename or "").strip()]
    if not uploads:
        raise HTTPException(status_code=400, detail="请至少上传一张图片")

    case_id = "case-" + uuid.uuid4().hex[:12]
    evidence: list[Evidence] = []
    for index, upload in enumerate(uploads, start=1):
        evidence_id = f"E{index:02d}"
        data = await upload.read()
        if not data:
            raise HTTPException(status_code=400, detail=f"第 {index} 张图片内容为空")
        mime_type = upload.content_type or "application/octet-stream"
        filename = upload.filename or evidence_id
        storage.save_evidence(case_id, evidence_id, data)
        evidence.append(
            Evidence(
                evidence_id=evidence_id,
                filename=filename,
                mime_type=mime_type,
                url=_evidence_url(case_id, evidence_id),
            )
        )

    record = CaseRecord(
        case_id=case_id,
        title=f"上传案件 · {len(evidence)} 张照片",
        created_at=_now_iso(),
        notes=notes or "",
        source=None,
        evidence=evidence,
        analysis=None,
    )
    storage.save_case(record)
    return record


# --------------------------------------------------------------------------- #
# 案件与证据读取
# --------------------------------------------------------------------------- #
@app.get("/api/cases/{case_id}")
def get_case(case_id: str) -> CaseRecord:
    return _load_or_404(case_id)


@app.get("/api/cases/{case_id}/evidence/{evidence_id}")
def get_evidence(case_id: str, evidence_id: str) -> FileResponse:
    record = _load_or_404(case_id)
    evidence = next((item for item in record.evidence if item.evidence_id == evidence_id), None)
    if evidence is None:
        raise HTTPException(status_code=404, detail=f"证据 {evidence_id} 不存在")
    try:
        path = storage.evidence_path(case_id, evidence_id)
    except storage.EvidenceNotFoundError:
        raise HTTPException(status_code=404, detail=f"证据 {evidence_id} 不存在")
    if not path.exists():
        raise HTTPException(status_code=404, detail=f"证据 {evidence_id} 的原图文件缺失")
    return FileResponse(path, media_type=evidence.mime_type, filename=evidence.filename)


# --------------------------------------------------------------------------- #
# 推理
# --------------------------------------------------------------------------- #
@app.post("/api/cases/{case_id}/infer")
async def infer_case(case_id: str) -> dict[str, Any]:
    record = _load_or_404(case_id)

    # 内置示例只读取内置样例结果，不调用外部模型。
    if record.source == "fixture":
        if record.analysis is None:
            raise HTTPException(status_code=409, detail="内置案件缺少分析结果")
        return {
            "case_id": case_id,
            "source": "fixture",
            "analysis": record.analysis.model_dump(mode="json"),
        }

    url = os.environ.get("TAAR_VLM_URL", "").strip()
    if not url:
        raise HTTPException(
            status_code=400,
            detail="未配置模型服务地址（TAAR_VLM_URL），无法进行模型推断。图片已保存，可稍后配置后重试或导入分析 JSON。",
        )

    try:
        analysis = await vlm.run_inference(url, record)
    except vlm.VLMError as exc:
        record.inference_error = exc.message
        storage.save_case(record)
        raise HTTPException(status_code=exc.status_code, detail=exc.message)

    record.analysis = analysis
    record.source = "vlm"
    record.inference_error = None
    storage.save_case(record)
    return {
        "case_id": case_id,
        "source": "vlm",
        "analysis": analysis.model_dump(mode="json"),
    }


# --------------------------------------------------------------------------- #
# 人工导入分析
# --------------------------------------------------------------------------- #
@app.put("/api/cases/{case_id}/analysis")
def put_analysis(case_id: str, payload: Any = Body(...)) -> dict[str, Any]:
    record = _load_or_404(case_id)
    if not isinstance(payload, dict):
        raise HTTPException(status_code=422, detail="分析结果必须为 JSON 对象")

    try:
        analysis = Analysis.model_validate(payload)
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail=_format_validation_error(exc))

    known_evidence = {item.evidence_id for item in record.evidence}
    problems: list[str] = []
    for observation in analysis.observations:
        for evidence_id in observation.evidence_ids:
            if evidence_id not in known_evidence:
                problems.append(
                    f"observations.{observation.id}.evidence_ids 引用了不存在的证据 {evidence_id}"
                )
    if problems:
        raise HTTPException(status_code=422, detail="分析结果证据引用无效：" + "；".join(problems))

    record.analysis = analysis
    record.source = "manual"
    record.inference_error = None
    storage.save_case(record)
    return {
        "case_id": case_id,
        "source": "manual",
        "analysis": analysis.model_dump(mode="json"),
    }


# --------------------------------------------------------------------------- #
# 候选回放
# --------------------------------------------------------------------------- #
@app.get("/api/cases/{case_id}/candidates/{candidate_id}/replay")
def get_replay(case_id: str, candidate_id: str) -> Any:
    record = _load_or_404(case_id)
    if record.analysis is None:
        raise HTTPException(status_code=409, detail="该案件尚无分析结果，无法回放")
    candidate = next((item for item in record.analysis.candidates if item.id == candidate_id), None)
    if candidate is None:
        raise HTTPException(status_code=404, detail=f"候选 {candidate_id} 不存在")

    compute_replay = _load_compute_replay()
    try:
        result = compute_replay(case_id, record.analysis, candidate_id)
    except HTTPException:
        raise
    except Exception as exc:  # pragma: no cover - 物理模块内部异常
        raise HTTPException(status_code=500, detail="回放计算失败") from exc
    return result


# --------------------------------------------------------------------------- #
# 人工复核
# --------------------------------------------------------------------------- #
@app.post("/api/cases/{case_id}/candidates/{candidate_id}/revisions")
def revise_candidate(case_id: str, candidate_id: str, request: RevisionRequest) -> dict[str, Any]:
    record = _load_or_404(case_id)
    if record.analysis is None:
        raise HTTPException(status_code=409, detail="该案件尚无分析结果，无法复核")

    original = next((item for item in record.analysis.candidates if item.id == candidate_id), None)
    if original is None:
        raise HTTPException(status_code=404, detail=f"候选 {candidate_id} 不存在")

    if request.vehicle_id not in original.vehicles:
        raise HTTPException(
            status_code=422,
            detail=f"vehicle_id 无效：候选 {candidate_id} 不含车辆 {request.vehicle_id}",
        )

    old_speed = original.vehicles[request.vehicle_id].speed_mps
    old_speed_display = "未知" if old_speed is None else f"{old_speed} m/s"
    new_candidate_id = _unique_candidate_id(record.analysis, candidate_id)

    new_candidate = copy.deepcopy(original)
    new_candidate.id = new_candidate_id
    new_candidate.parent_id = original.id
    new_candidate.vehicles[request.vehicle_id].speed_mps = request.speed_mps
    new_candidate.assumptions.append(
        f"复核修改：车辆 {request.vehicle_id} 入射速度 {old_speed_display}→{request.speed_mps} m/s，原因：{request.reason}"
    )

    record.analysis.candidates.append(new_candidate)

    revision = Revision(
        id=new_candidate_id,
        candidate_id=new_candidate_id,
        parent_candidate_id=original.id,
        vehicle_id=request.vehicle_id,
        old_speed_mps=old_speed,
        new_speed_mps=request.speed_mps,
        reason=request.reason,
        created_at=_now_iso(),
    )
    record.revisions.append(revision)
    storage.save_case(record)

    return {
        "case_id": case_id,
        "candidate": new_candidate.model_dump(mode="json"),
        "revision": revision.model_dump(mode="json"),
    }


if __name__ == "__main__":  # pragma: no cover
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=8000)
