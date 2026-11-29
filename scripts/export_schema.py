"""将 Pydantic 公共契约导出给联调和第三方适配器使用。"""
import json
from pathlib import Path
from backend.schemas import Analysis, CaseRecord, ReplayResponse

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "contracts"
OUT.mkdir(exist_ok=True)
for name, model in [("analysis", Analysis), ("case", CaseRecord), ("replay", ReplayResponse)]:
    path = OUT / f"{name}.schema.json"
    path.write_text(json.dumps(model.model_json_schema(), ensure_ascii=False, indent=2), encoding="utf-8")
    print(path)
