"""重新生成随项目分发的合成证据图；不包含任何候选速度。"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "fixtures" / "rear_end"
FONT = Path("C:/Windows/Fonts/msyh.ttc")


def font(size: int, bold: bool = False):
    path = Path("C:/Windows/Fonts/msyhbd.ttc") if bold else FONT
    return ImageFont.truetype(str(path if path.exists() else FONT), size)


def text(draw, xy, value, size=24, fill="#203139", bold=False, anchor=None):
    draw.text(xy, value, font=font(size, bold), fill=fill, anchor=anchor)


def car(draw, cx, cy, color, label, damage=None):
    length, width = 225, 90
    box = (cx - length / 2, cy - width / 2, cx + length / 2, cy + width / 2)
    draw.rounded_rectangle(box, radius=28, fill=color, outline="#17313b", width=4)
    draw.rounded_rectangle((cx - 54, cy - 35, cx + 55, cy + 35), radius=12, fill="#c9e3e7", outline="#17313b", width=3)
    draw.rectangle((cx - 8, cy - 35, cx + 7, cy + 35), fill="#17313b")
    for dx in (-68, 66):
        draw.rounded_rectangle((cx + dx - 18, cy - 52, cx + dx + 18, cy - 39), radius=4, fill="#15252b")
        draw.rounded_rectangle((cx + dx - 18, cy + 39, cx + dx + 18, cy + 52), radius=4, fill="#15252b")
    text(draw, (cx, cy), label, 30, "#10262e", True, "mm")
    if damage == "front":
        pts = [(cx + 112, cy - 40), (cx + 93, cy - 24), (cx + 111, cy - 6), (cx + 91, cy + 13), (cx + 112, cy + 38)]
        draw.line(pts, fill="#ffcf67", width=8)
    if damage == "rear":
        pts = [(cx - 112, cy - 40), (cx - 91, cy - 24), (cx - 111, cy - 4), (cx - 93, cy + 17), (cx - 112, cy + 38)]
        draw.line(pts, fill="#ffcf67", width=8)


def base(title, subtitle, evidence_id):
    im = Image.new("RGB", (1400, 800), "#f4f1e9")
    d = ImageDraw.Draw(im)
    d.rectangle((0, 0, 1400, 92), fill="#133b42")
    text(d, (55, 26), title, 34, "#ffffff", True)
    text(d, (55, 111), subtitle, 21, "#5a696c")
    d.rounded_rectangle((1190, 22, 1345, 70), radius=10, fill="#e7b85c")
    text(d, (1267, 46), "合成示例", 23, "#17333a", True, "mm")
    text(d, (55, 752), f"{evidence_id}  ·  TAAR 本地演示证据  ·  非真实事故照片", 18, "#718084")
    return im, d


def make_e01():
    im, d = base("E01 · 碰后现场俯视示意", "固定道路标记 O、现场坐标方向与两车参考停车中心", "E01")
    d.rounded_rectangle((55, 190, 1345, 620), radius=18, fill="#657174")
    d.line((75, 230, 1325, 230), fill="#d8ddda", width=4)
    d.line((75, 575, 1325, 575), fill="#d8ddda", width=4)
    for x in range(80, 1320, 140):
        d.line((x, 515, x + 75, 515), fill="#e9e7d9", width=5)
    ox, oy, scale = 195, 385, 50
    d.ellipse((ox - 9, oy - 9, ox + 9, oy + 9), fill="#f5d47c", outline="#243b42", width=2)
    text(d, (ox - 18, oy + 20), "O (0, 0)", 20, "#ffffff", True)
    d.line((1120, 320, 1260, 320), fill="#f5d47c", width=4)
    d.polygon([(1260, 320), (1244, 311), (1244, 329)], fill="#f5d47c")
    text(d, (1270, 311), "+x", 22, "#ffffff")
    d.line((1180, 390, 1180, 280), fill="#f5d47c", width=4)
    d.polygon([(1180, 280), (1171, 296), (1189, 296)], fill="#f5d47c")
    text(d, (1193, 272), "+y", 22, "#ffffff")
    for x_m, color, label, obs in [(7.5, "#2589aa", "A", "O1"), (13.5, "#df8b38", "B", "O2")]:
        cx = ox + x_m * scale
        car(d, cx, oy, color, label)
        d.line((cx, oy + 54, cx, oy + 93), fill="#f5d47c", width=2)
        d.ellipse((cx - 5, oy - 5, cx + 5, oy + 5), fill="#ffffff")
        d.rounded_rectangle((cx - 166, oy + 91, cx + 166, oy + 128), radius=7, fill="#48575b")
        text(d, (cx, oy + 109), f"{obs} · {label} 停车中心  x = {x_m:.1f} m", 19, "#ffffff", False, "mm")
    d.rounded_rectangle((75, 652, 850, 724), radius=12, fill="#e5e9e5")
    text(d, (98, 670), "观测：A=(7.5, 0) m   B=(13.5, 0) m   车长 4.5 m · 车宽 1.8 m", 21, "#314a52")
    im.save(OUT / "E01.png")


def make_e02():
    im, d = base("E02 · 车损局部俯视示意", "用于核对受撞部位；不用于确定候选速度", "E02")
    d.rounded_rectangle((55, 180, 875, 665), radius=18, fill="#dbe3e1")
    for y in (270, 565):
        d.line((85, y, 845, y), fill="#b7c4c3", width=2)
    car(d, 340, 415, "#2589aa", "A", "front")
    car(d, 635, 415, "#df8b38", "B", "rear")
    d.line((455, 365, 518, 365), fill="#cb654c", width=5)
    d.polygon([(518, 365), (501, 354), (501, 376)], fill="#cb654c")
    d.line((520, 470, 458, 470), fill="#cb654c", width=5)
    d.polygon([(458, 470), (475, 459), (475, 481)], fill="#cb654c")
    text(d, (155, 220), "O3 · A 车前部受损", 27, "#1b566b", True)
    text(d, (555, 220), "O4 · B 车后部受损", 27, "#925021", True)
    d.rounded_rectangle((920, 180, 1345, 665), radius=18, fill="#173c43")
    text(d, (965, 225), "损伤观察", 31, "#ffffff", True)
    notes = ["A / 前部", "B / 后部", "主受力方向：沿车道", "损伤等级：材料不足", "速度：本图不提供"]
    for i, value in enumerate(notes):
        text(d, (965, 305 + i * 61), value, 23, "#dce7e5" if i != 4 else "#efc775")
    text(d, (85, 693), "黄色折线表示受损接触边，红色箭头表示主受力方向示意。", 20, "#5a696c")
    im.save(OUT / "E02.png")


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    make_e01()
    make_e02()
    print(f"Generated {OUT / 'E01.png'} and {OUT / 'E02.png'}")
