# TAAR 交通事故重建 Demo

中文、本地可运行的双车同车道追尾重建工作台。内置案例提供两张合成证据图与 H1/H2 两组候选；后端统一生成碰前运动学帧，并从首次接触起用 Pymunk 计算碰后刚体运动。审核员可切换候选、拖动统一时间轴、查看原图与停位偏差，并通过复核版本修改入射速度后重算。碰后两车按 4 m/s² 的地面阻力演示假设减速；回放帧逐车输出实际 `brake_decel_mps2`，画布显示制动方向与尾灯，数值区显示每车制动/停稳状态。

> 本工程用于演示推断、计算与证据复核链路，不输出事故责任或法医学结论。E01/E02 均为明确标注的合成示例，不是真实事故照片。候选速度属于演示假设。

## 目录

```text
backend/                 FastAPI、Pydantic、本地存储、VLM 适配器、运动与 Pymunk
contracts/               由公共 Pydantic 模型导出的 JSON Schema
fixtures/rear_end/       analysis.json、E01.png、E02.png
frontend/                React + TypeScript + Vite + Three.js + Canvas 2D
scripts/                 证据图与 Schema 再生成脚本
tests/                   接口、数值与异常路径测试
data/                    运行时案件、原图和复核记录（不入库）
```

## 安装

要求：Python 3.11+（已在 3.13 验证）、Node.js 20+、npm。依赖安装完成后，默认内置案例不再访问外部服务。

### Windows PowerShell

```powershell
python -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt
npm --prefix frontend install
```

### Git Bash / Linux / macOS

```bash
python -m venv .venv
# Windows Git Bash 使用 .venv/Scripts/python；其他系统使用 .venv/bin/python
.venv/Scripts/python -m pip install -r requirements.txt
npm --prefix frontend install
```

## 启动

在项目根目录分别打开两个终端。

**终端 1 — 后端，端口 8000：**

```bash
# Windows PowerShell：.venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
.venv/Scripts/python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
```

**终端 2 — 前端，端口 5173：**

```bash
npm --prefix frontend run dev
```

打开 **http://127.0.0.1:5173**。点击“载入追尾示例”，即可离线完成 H1/H2 回放、原图查看、证据比对和人工复核。刷新后恢复当前案件。

### 多视角三维回放

事故回放采用渐进式视角工具栏：先选 **2D/3D**，第二行再显示对应视角，避免按钮平铺。**2D** 提供俯视和侧视；**3D** 提供俯视、侧视、车前视和车后视。三维前后视内嵌 **A/B 跟随开关**，相机连续跟随所选车辆，并以少量侧偏避免同车道另一辆车遮挡目标。

三维模式支持拖动旋转和滚轮缩放；重复点击当前预设可重置相机。三维车辆位置按连续时间在相邻后端帧之间插值，避免最近帧取整造成沿运动方向的视觉跳变。播放使用独立绝对时钟单调推进，播放中不允许旧 state 回写较小时间值；手动拖动、回到开始和跳到接触仍可主动回退。切换维度、视角或候选时保留当前时间帧，二维与三维读取同一份后端计算结果。

车辆长宽、平面位置、朝向、接触点和制动减速度来自回放契约；当前物理仍为二维 Pymunk 刚体计算。**1.5 m 车高、车轮、离地间隙及光照仅为三维展示假设**，不代表案件实测三维数据。WebGL 不可用时自动回退二维俯视。

生产构建预览：

```bash
npm --prefix frontend run build
npm --prefix frontend run preview
```

开发服务器将 `/api` 代理到 `127.0.0.1:8000`。如果单独部署前端生产文件，需要为同源 `/api` 配置反向代理。

## 本地测试 VLM 接线（非真实模型）

项目附带真实 HTTP 协议测试端点，但返回固定候选 **X1**，用于验证图像字节、证据编号、失败处理与回放接线，不代表真实模型效果。

**终端 1 — 测试端点，端口 9000：**

```bash
.venv/Scripts/python -m backend.test_vlm_server
```

**终端 2 — 配置并重启后端：**

PowerShell：

```powershell
$env:TAAR_VLM_URL = "http://127.0.0.1:9000/infer"
.venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
```

Git Bash：

```bash
TAAR_VLM_URL=http://127.0.0.1:9000/infer .venv/Scripts/python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
```

然后上传任意两张本地图片，点击“模型推断”。测试端点会把实际收到的证据编号和 Base64 内容摘要写入 `data/vlm-received.json`，成功结果在页面标记“模型推断”并生成 X1。令测试端点环境变量 `TAAR_TEST_VLM_FAIL=1` 可验证失败路径；失败不会删除案件或证据。

真实模型服务只需实现同样的 `POST TAAR_VLM_URL`：请求含 `schema_version`、`case_id`、`images[]`、`notes`，每张图含 `evidence_id`、`mime_type`、`data_base64`；响应为 `contracts/analysis.schema.json` 描述的 JSON 对象。本次未提供也未验证真实模型权重。

## 测试与构建

```bash
.venv/Scripts/python -m pytest
npm --prefix frontend run test:playback
npm --prefix frontend run build
```

重新生成证据图和 Schema：

```bash
.venv/Scripts/python scripts/generate_fixtures.py
.venv/Scripts/python -m scripts.export_schema
```

## 核心接口

| 方法 | 路径 | 用途 |
|---|---|---|
| POST | `/api/cases/demo` | 新建独立的内置追尾案件 |
| POST | `/api/cases` | multipart 上传多张 `images` 与可选 `notes` |
| GET | `/api/cases/{id}` | 恢复案件、分析来源、候选和复核记录 |
| POST | `/api/cases/{id}/infer` | 调用 fixture 或 HTTP VLM 适配器 |
| PUT | `/api/cases/{id}/analysis` | 校验并导入人工分析 JSON |
| GET | `/api/cases/{id}/candidates/{cid}/replay` | 生成统一时间轴、Pymunk 碰后帧和证据比对 |
| POST | `/api/cases/{id}/candidates/{cid}/revisions` | 保留父候选，修改一辆车速度并记录原因 |

坐标 x 沿车道前进方向，y 指向左侧；长度 m、速度 m/s、质量 kg、角度逆时针为正。`t=0` 是首次接触，前端 km/h 数值由 m/s 乘 3.6。未知为 `null`，真实零值为 `0`。

回放状态包括 `ready`、`insufficient_data`、`geometry_conflict` 和 `unsupported_scenario`。缺项与几何冲突不会删除证据；正常结束原因是 `stopped` 或 `time_limit`。停位偏差仅在确已停稳且存在对应观测时显示。

## 数据与隐私

图片、分析和复核版本仅保存在本机 `data/cases/<case_id>/`。上传新照片不会自动发送到外部；只有配置 `TAAR_VLM_URL` 并主动执行模型推断时，后端才向该地址发送图像内容。内置候选只通过内置案件适配器读取。

逐项验收操作、命令和实测结果见 [ACCEPTANCE.md](ACCEPTANCE.md)。
