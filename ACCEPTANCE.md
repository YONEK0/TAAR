# TAAR Demo 验收记录

验收日期：2026-11-29；双车制动补充验收：2026-11-29；Three.js 多视角补充验收：2026-11-30。正式 GUI 复测使用新启动的后端、前端与独立新案件；并行开发期间的浏览器冒烟结果不作为正式通过依据。

## 1. 实际执行命令

在项目根目录执行：

```bash
python -m venv .venv
.venv/Scripts/python.exe -m pip install -r requirements.txt
npm --prefix frontend install
.venv/Scripts/python.exe -m pytest
npm --prefix frontend run test:playback
npm --prefix frontend run build
```

结果：

```text
45 passed, 1 warning in 9.70s
# 17 项 API + 20 项运动物理 + 8 项 D1–D6 端到端验收
# 播放单调性：3 passed（node:test）
# 唯一警告为 FastAPI TestClient 关于 Starlette/httpx 的弃用提示，不影响结果

vite v6.4.6 building for production...
✓ 1597 modules transformed.
dist/index.html                 0.47 kB
dist/assets/index-SH45ryw4.css  30.12 kB (gzip 6.80 kB)
dist/assets/index-Diuzz7MG.js  864.31 kB (gzip 233.41 kB)
✓ built in 16.56s
# Three.js 主包产生 >500 kB chunk 提示；构建成功，不影响本地运行
```

实际启动：

```bash
.venv/Scripts/python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
npm --prefix frontend run dev -- --host 127.0.0.1
```

健康检查 `GET http://127.0.0.1:8000/api/health` 返回 `{"status":"ok"}`。GUI 地址为 http://127.0.0.1:5173。

## 2. D1–D7 逐项结果

| 编号 | 结果 | 实际操作与观测 |
|---|---|---|
| **D1** | **通过** | 外部推理服务未配置。点击“载入追尾示例”建立 `demo-f18332f00228`；页面同时显示本地 E01/E02、H1/H2 和“内置演示 · 预设候选”。两组 API 回放均 `ready`，从 `t=-2 s` 开始并包含真实碰后帧。另建示例获得不同案件 ID，验证案件独立。 |
| **D2** | **通过** | H1 起点 A/B 中心 x 为 `−26.25/−9.75 m`，净距 `12 m`，接近速度 `6 m/s`；H2 为 `−22.25/−7.75 m`、`10 m`、`5 m/s`。两组接触帧唯一，`t=0` 时 A 车头/B 车尾 x 均为 `0`。所有值误差为 0，小于 0.01 容差。GUI 从 H1 接触帧切换 H2 后保持 `t=0.00 s`，车距 `0.00 m`，接近速度变 `5.00 m/s`。将 H1 的 B 中心 x 改为 `4.25` 后返回 `geometry_conflict`、空帧及“约 2.00 m 纵向间隙”。 |
| **D3** | **通过** | 两候选均实际生成 Pymunk `post_contact` 帧并 `stopped`。GUI 播放至碰后停稳，画布显示“碰后刚体示意”。H1 模拟停位 A=`(7.650736,0)`、B=`(13.275613,0)`，偏差=`0.150736/0.224387 m`；H2 A=`(4.643103,0)`、B=`(9.91,0)`，偏差=`2.856897/3.59 m`。测试用欧氏距离公式独立复算。A/B 接触部位均“一致”，E02 可从比对区/证据区打开并显示原图。 |
| **D4** | **通过** | 在 GUI 选择 H1、车 A，将 `12` 改为 `14 m/s`，填写“D4 验收：检验 A 车入射速度由 12 调整为 14 m/s 后的轨迹与停位变化”。生成 `H1-R1`，父候选 H1；−2 s 时 A 中心 `−30.25 m`、B 中心 `−9.75 m`、净距 `16.00 m`、接近速度 `8.00 m/s`。模拟停位更新为 A=`(9.880491,0)`、B=`(16.073102,0)`，偏差=`2.380491/2.573102 m`。原 H1 仍为 12 m/s；真实浏览器刷新后三组候选与复核原因均恢复。 |
| **D5** | **通过（真实 HTTP/接口路径）** | 上传 E01/E02 原始 PNG 作为新案件；未配置模型时 `POST /infer` 返回 400，案件仍可打开。测试实际启动 `backend.test_vlm_server` 的独立 HTTP 服务，配置 `TAAR_VLM_URL` 后返回 X1，`source=vlm`，X1 回放 `ready`。逐张核对测试端点收到的证据编号、解码字节数与 SHA-256，和上传原图一致。另启动 `TAAR_TEST_VLM_FAIL=1` 的端点，调用返回 502；案件重新打开仍有 2 张证据并记录失败原因。 |
| **D6** | **通过（真实 HTTP/接口路径）** | 正确引用本案 E01/E02 的 analysis 导入成功，`source=manual` 且 H1 可回放。把 O1 引用改为 E99，返回 422，错误文本定位 `observations.O1.evidence_ids` 和 E99。将 H1 的 A 速度设为合法 `null`，导入成功；回放返回 `insufficient_data`、空帧及缺项 `candidates.H1.vehicles.A.speed_mps`，H2 仍 `ready`。 |
| **D7** | **通过** | 按 README 命令启动并完成真实浏览器流程：载入 → H1/H2 推断结果 → 接触帧 → 候选切换 → 碰后播放 → E02 原图 → 复核 → 重算 → 浏览器刷新恢复。页面未见空白、资源破损或操作错误。后端全量测试和前端生产构建均通过。 |

## 3. 数值与界面证据

以下均为正式复测中实际查看的浏览器截图：

- [D1：内置案件与 H1 起点](gui-test-screenshots/d1_loaded_h1_start.png)
- [D2：H1 首次接触](gui-test-screenshots/d2_h1_contact.png)
- [D2：H2 切换后保留接触时刻](gui-test-screenshots/d2_h2_contact_preserved.png)
- [D3：碰后播放至停稳](gui-test-screenshots/d3_post_contact_complete.png)
- [D3：E02 原图模态框](gui-test-screenshots/d3_e02_modal.png)
- [D4：复核副本与重算比对](gui-test-screenshots/d4_revision_recalculated.png)
- [D4：复核版本 −2 s 检查点](gui-test-screenshots/d4_revision_start.png)
- [D7：刷新后案件与复核记录恢复](gui-test-screenshots/d7_refresh_restored.png)

端到端断言位于 `tests/test_acceptance.py`，包括真实本地 VLM 子进程、图片字节摘要、异常路径和数值公式复算；运动边界测试位于 `tests/test_physics.py`，接口测试位于 `tests/test_api.py`。

### 补充验收：双车制动可视化

针对审核反馈，回放契约新增逐车 `brake_decel_mps2`，直接记录地面阻力模型每个物理步实际施加的减速度。碰前与接触帧均为 `0`；碰后首帧 A/B 均为 `4.0 m/s²`。在反馈所指的 `t=0.383333 s` 帧，实测 A=`7.309425 m/s`、B=`7.849425 m/s`，两车制动减速度均为 `4.0 m/s²`；与前一帧相比，两者速率都分别下降约 `4/60 m/s`。

GUI 在约 `t=0.35 s` 复核显示两车“制动中 · −4.00 m/s²”，画布显示与瞬时运动方向相反的红色箭头及制动尾灯；末帧两车均显示“停稳判定”。证据：[双车制动回放](gui-test-screenshots/braking_dual.png)。

### 补充验收：Three.js 多视角三维回放

回放工具栏改为渐进式两行布局：第一行选择 2D/3D，第二行仅展开当前维度视角。2D 为俯视/侧视，3D 为俯视/侧视/车前视/车后视；前后视内嵌 A/B 跟随开关。正式 GUI 验证维度切换不改变时间，二维侧视正常渲染，三维前后视正确显示 `data-view` 和 `data-follow`。

前后跟随相机以连续插值位置跟随目标。初测发现同车道另一辆车会遮挡目标，已增加少量侧偏和高度并复测：A 车前视可清楚看到 A，B 车后视可清楚看到 B；连续播放时 B 保持在画面中心，道路与接触点相对移动。二维侧视说明文字也已移出图例区域。

针对“车辆沿运动方向抽搐”，先核对 H1 碰后前 30 个物理帧，A/B 位置均单调前进，未发现物理位置反向抖动。三维渲染已改为按连续 `viewTime` 在相邻后端帧之间插值，跟随相机使用同一插值位置，避免 nearestIndex 取整造成的视觉跳变。

实际截图：

- [渐进式视角工具栏](gui-test-screenshots/view_progressive_toolbar.png)
- [二维侧视](gui-test-screenshots/view_2d_side.png)
- [三维侧视](gui-test-screenshots/view_3d_side.png)
- [A 车前视跟随](gui-test-screenshots/view_follow_front_A.png)
- [B 车后视跟随](gui-test-screenshots/view_follow_rear_B.png)
- [二维俯视对照](gui-test-screenshots/view_2d_top.png)

坐标映射为 Three x=世界 x、Three y=竖直展示高度、Three z=负的世界 y。当前物理仍由二维 Pymunk 计算；1.5 m 车高、车轮和光照只用于三维展示，已在界面和 README 明确标注。

### 补充验收：播放时间与进度条回缩修复

用户进一步指出车辆抽搐同时，计时数字和进度条也前后跳动。代码复核发现播放位置同时受 React state、Workspace ref 和 ReplayView ref 管理，播放中 `viewTime` 还会回写 `timeRef`，存在旧值覆盖新值的路径；原增量 RAF 在渲染繁忙时也会停滞。

现已改为独立 30 Hz 定时器 + 绝对开始时间计算，播放中用 `nextPlaybackTime` 保证只前进；播放中禁止旧 props 回写播放位置，手动拖动、回到开始和跳到接触仍可主动回退。三维插值读取同一个单调时间。

`frontend/src/utils/playback.test.ts` 三项测试覆盖连续推进、旧值/时钟回拨不得回缩、末帧钳制，全部通过。浏览器实际采样为 `0.13, 0.25, 0.36, 0.50, 0.60, 0.70, 0.79`；末帧连续采样均为 `2.33`。重新完整播放采样为 `−1.96, −1.81, −1.68, …, −0.01, 0.08, …, 0.71`，未出现回退。截图：[稳定播放](gui-test-screenshots/playback_stable.png)。

## 4. 验证边界与说明

- **内置样例：已验证。** 默认路径无需外部推理服务。
- **本地测试端点：已验证。** 这是真实 HTTP 接线和固定 X1 响应，不是模型精度验证。
- **真实模型：未验证。** 环境未提供真实 VLM 权重或服务；项目保留契约与适配器，不声称真实模型已接入验收。
- 当前 ZCode 内置浏览器明确不支持文件选择器。因此正式 GUI 复测未伪称点击选择上传文件或导入 JSON；D5/D6 由真实 multipart/JSON HTTP 请求、持久化重读和回放断言完成。浏览器内文件选择仍可在普通 Chrome/Edge 中按 README 手工操作。
- 浏览器工具未提供控制台日志采集能力；记录以 DOM 快照、可见错误与截图为准。正式主流程没有可见错误。
- 工程验收证明链路、校验与计算符合任务书；不构成模型碰前推断精度或事故责任结论。
