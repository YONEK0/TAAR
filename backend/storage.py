"""本地文件存储层。

每个案件独立保存在 ``<data_root>/cases/<case_id>/`` 目录下：

- ``case.json``：完整 :class:`~backend.schemas.CaseRecord`（含证据元数据、分析结果、复核记录）。
- ``evidence/<evidence_id>``：证据原图原始字节，MIME 记录在 ``case.json`` 中。

写入采用「临时文件 + ``os.replace``」的原子替换，避免刷新/崩溃时读到半个文件。
数据根目录默认是项目下的 ``data/``，可用环境变量 ``TAAR_DATA_ROOT`` 覆盖（测试用）。
"""
from __future__ import annotations

import json
import os
import re
import tempfile
from pathlib import Path

from .schemas import CaseRecord

_PROJECT_ROOT = Path(__file__).resolve().parent.parent

# 案内 ID 只允许安全字符，防止路径穿越。
_SAFE_ID = re.compile(r"^[A-Za-z0-9_-]+$")


class CaseNotFoundError(Exception):
    """案件不存在。"""

    def __init__(self, case_id: str) -> None:
        super().__init__(f"案件 {case_id} 不存在")
        self.case_id = case_id


class EvidenceNotFoundError(Exception):
    """证据不存在或文件缺失。"""

    def __init__(self, case_id: str, evidence_id: str) -> None:
        super().__init__(f"证据 {evidence_id} 不存在")
        self.case_id = case_id
        self.evidence_id = evidence_id


def get_data_root() -> Path:
    """返回数据根目录（每次调用读取环境变量，便于测试隔离）。"""
    raw = os.environ.get("TAAR_DATA_ROOT")
    if raw and raw.strip():
        return Path(raw).expanduser().resolve()
    return _PROJECT_ROOT / "data"


def cases_root() -> Path:
    return get_data_root() / "cases"


def case_dir(case_id: str) -> Path:
    _check_id(case_id)
    return cases_root() / case_id


def _check_id(value: str) -> str:
    if not value or not _SAFE_ID.fullmatch(value):
        raise CaseNotFoundError(value)
    return value


def _atomic_write_bytes(path: Path, data: bytes) -> None:
    """原子写入字节：先写同目录临时文件，fsync 后 ``os.replace``。"""
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_path = tempfile.mkstemp(dir=str(path.parent), prefix=".tmp-", suffix=path.suffix)
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp_path, path)
    except BaseException:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass
        raise


def save_case(record: CaseRecord) -> None:
    """原子写入 ``case.json``。"""
    directory = case_dir(record.case_id)
    directory.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(record.model_dump(mode="json"), ensure_ascii=False, indent=2)
    _atomic_write_bytes(directory / "case.json", payload.encode("utf-8"))


def load_case(case_id: str) -> CaseRecord:
    """读取案件；不存在时抛 :class:`CaseNotFoundError`。"""
    try:
        path = case_dir(case_id) / "case.json"
    except CaseNotFoundError:
        raise
    if not path.exists():
        raise CaseNotFoundError(case_id)
    raw = json.loads(path.read_text(encoding="utf-8"))
    return CaseRecord.model_validate(raw)


def case_exists(case_id: str) -> bool:
    try:
        return (case_dir(case_id) / "case.json").exists()
    except CaseNotFoundError:
        return False


def evidence_dir(case_id: str) -> Path:
    return case_dir(case_id) / "evidence"


def evidence_path(case_id: str, evidence_id: str) -> Path:
    _check_id(case_id)
    if not evidence_id or not _SAFE_ID.fullmatch(evidence_id):
        raise EvidenceNotFoundError(case_id, evidence_id)
    return evidence_dir(case_id) / evidence_id


def save_evidence(case_id: str, evidence_id: str, data: bytes) -> None:
    """原子保存证据原始字节。"""
    _atomic_write_bytes(evidence_path(case_id, evidence_id), data)


def read_evidence_bytes(case_id: str, evidence_id: str) -> bytes:
    path = evidence_path(case_id, evidence_id)
    if not path.exists():
        raise EvidenceNotFoundError(case_id, evidence_id)
    return path.read_bytes()
