# Генерує C4-діаграми як .drawio (редагована) і .svg з однаковою геометрією.
import html, sys
from pathlib import Path
from xml.sax.saxutils import escape as _esc
def escape(t): return _esc(t, {'"': "&quot;"})

C = dict(person="#08427B", cont="#438DD5", ext="#8C8C8C", db="#438DD5", obs="#2B6CB0",
         M="#E8772E", T="#8E44AD", L="#2E9E5B", line="#4A4A4A", az="#0078D4", usecase="#EAF3FC")

class Page:
    def __init__(s, name, w, h, title):
        s.name, s.w, s.h, s.title = name, w, h, title
        s.nodes, s.edges, s.texts = [], [], []
    def node(s, id, kind, x, y, w, h, title, tech="", desc="", badges=""):
        s.nodes.append(dict(id=id, kind=kind, x=x, y=y, w=w, h=h, title=title, tech=tech, desc=desc, badges=badges)); return id
    # head: None — суцільна стрілка (C4); "open" — відкрита (UML include/extend); "triangle" — порожній трикутник (узагальнення).
    def edge(s, src, dst, pts, label="", lpos=None, dashed=False, plain=False, head=None):
        s.edges.append(dict(src=src, dst=dst, pts=pts, label=label, lpos=lpos, dashed=dashed, plain=plain, head=head))
    def text(s, x, y, w, h, t, size=13, bold=False, color="#333", align="left"):
        s.texts.append(dict(x=x, y=y, w=w, h=h, t=t, size=size, bold=bold, color=color, align=align))
    def get(s, id): return next(n for n in s.nodes if n["id"] == id)

def fill(kind): return {"person": C["person"], "cont": C["cont"], "ext": C["ext"], "db": C["db"], "obs": C["obs"], "az": C["az"], "usecase": C["usecase"]}.get(kind)

# ---------------- drawio ----------------
def drawio(pages, path):
    out = ['<mxfile host="app.diagrams.net" type="device">']
    for pi, p in enumerate(pages):
        cells = ['<mxCell id="0"/>', '<mxCell id="1" parent="0"/>']
        cells.append(f'<mxCell id="title{pi}" value="{escape(p.title)}" style="text;html=1;fontSize=20;fontStyle=1;align=left;verticalAlign=middle;" vertex="1" parent="1"><mxGeometry x="40" y="20" width="{p.w-80}" height="36" as="geometry"/></mxCell>')
        for n in p.nodes:
            k = n["kind"]
            if k == "chip":
                cells.append(f'<mxCell id="{p.name}_{n["id"]}" value="{n["title"]}" style="ellipse;html=1;fillColor={C[n["title"]]};strokeColor=#ffffff;strokeWidth=2;fontColor=#ffffff;fontStyle=1;fontSize=12;" vertex="1" parent="1"><mxGeometry x="{n["x"]}" y="{n["y"]}" width="26" height="26" as="geometry"/></mxCell>')
                continue
            if k == "actor":  # UML-актор: чоловічок, підпис під ним
                v = f'<b>{html.escape(n["title"])}</b>' + (f'<br><span style="font-size:12px">«{html.escape(n["tech"])}»</span>' if n["tech"] else "")
                st = "shape=umlActor;verticalLabelPosition=bottom;verticalAlign=top;html=1;outlineConnect=0;fillColor=#ffffff;strokeColor=#1F2D3D;strokeWidth=2;fontSize=15;fontColor=#1F2D3D;"
            elif k == "system":  # межа системи в UML use case: суцільний прямокутник, назва зверху по центру
                v = f'<b>{html.escape(n["title"])}</b>'
                st = "rounded=0;whiteSpace=wrap;html=1;fillColor=none;strokeColor=#333333;strokeWidth=1.5;align=center;verticalAlign=top;spacingTop=8;fontSize=17;fontColor=#1F2D3D;"
            elif k == "boundary":
                v = f'<b>{html.escape(n["title"])}</b><br><span style="font-size:11px">[{html.escape(n["tech"])}]</span>'
                st = "rounded=1;arcSize=2;whiteSpace=wrap;html=1;dashed=1;dashPattern=8 4;fillColor=none;strokeColor=#666666;align=left;verticalAlign=top;spacingLeft=12;spacingTop=6;fontSize=14;fontColor=#333333;"
            else:
                v = f'<b style="font-size:15px">{html.escape(n["title"])}</b>'
                if n["tech"]: v += f'<br><i style="font-size:11px">[{html.escape(n["tech"])}]</i>'
                if n["desc"]: v += f'<br><br><span style="font-size:12px">{html.escape(n["desc"]).replace(chr(10), "<br>")}</span>'
                base = f"whiteSpace=wrap;html=1;fillColor={fill(k)};strokeColor=#1F4E79;fontColor=#ffffff;verticalAlign=middle;spacing=8;"
                st = {"db": "shape=cylinder3;size=14;boundedLbl=1;" + base,
                      "person": "rounded=1;arcSize=18;" + base,
                      "usecase": "ellipse;" + base.replace("fontColor=#ffffff", "fontColor=#1F2D3D"),
                      }.get(k, "rounded=1;arcSize=6;" + base)
                if k == "ext": st = st.replace("#1F4E79", "#6B6B6B")
            cells.append(f'<mxCell id="{p.name}_{n["id"]}" value="{escape(v)}" style="{st}" vertex="1" parent="1"><mxGeometry x="{n["x"]}" y="{n["y"]}" width="{n["w"]}" height="{n["h"]}" as="geometry"/></mxCell>')
            if k == "person":
                cx = n["x"] + n["w"]/2
                cells.append(f'<mxCell id="{p.name}_{n["id"]}_head" value="" style="ellipse;fillColor={C["person"]};strokeColor=#1F4E79;" vertex="1" parent="1"><mxGeometry x="{cx-28}" y="{n["y"]-50}" width="56" height="56" as="geometry"/></mxCell>')
            for i, b in enumerate(n["badges"]):
                bx = n["x"] + n["w"] - 30 - i*30; by = n["y"] - 12
                cells.append(f'<mxCell id="{p.name}_{n["id"]}_b{i}" value="{b}" style="ellipse;html=1;fillColor={C[b]};strokeColor=#ffffff;strokeWidth=2;fontColor=#ffffff;fontStyle=1;fontSize=12;" vertex="1" parent="1"><mxGeometry x="{bx}" y="{by}" width="26" height="26" as="geometry"/></mxCell>')
        for ei, e in enumerate(p.edges):
            s, d = p.get(e["src"]), p.get(e["dst"])
            (sx, sy), (dx, dy) = e["pts"][0], e["pts"][-1]
            ex, ey = (sx - s["x"]) / s["w"], (sy - s["y"]) / s["h"]
            nx, ny = (dx - d["x"]) / d["w"], (dy - d["y"]) / d["h"]
            st = f"endArrow=block;endFill=1;html=1;rounded=0;strokeColor={C['line']};strokeWidth=1.5;fontSize=11;labelBackgroundColor=#ffffff;exitX={ex:.4f};exitY={ey:.4f};exitDx=0;exitDy=0;entryX={nx:.4f};entryY={ny:.4f};entryDx=0;entryDy=0;"
            if e["dashed"]: st += "dashed=1;"
            if e.get("plain"): st = st.replace("endArrow=block;endFill=1;", "endArrow=none;")
            if e.get("head") == "open": st = st.replace("endArrow=block;endFill=1;", "endArrow=open;endFill=0;endSize=12;")
            if e.get("head") == "triangle": st = st.replace("endArrow=block;endFill=1;", "endArrow=block;endFill=0;endSize=16;")
            pts = "".join(f'<mxPoint x="{x}" y="{y}"/>' for x, y in e["pts"][1:-1])
            cells.append(f'<mxCell id="{p.name}_e{ei}" value="{escape(e["label"])}" style="{st}" edge="1" parent="1" source="{p.name}_{e["src"]}" target="{p.name}_{e["dst"]}"><mxGeometry relative="1" as="geometry"><Array as="points">{pts}</Array></mxGeometry></mxCell>')
        for ti, t in enumerate(p.texts):
            st = f"text;html=1;whiteSpace=wrap;fontSize={t['size']};fontColor={t['color']};align={t['align']};verticalAlign=top;" + ("fontStyle=1;" if t["bold"] else "")
            cells.append(f'<mxCell id="{p.name}_t{ti}" value="{escape(t["t"].replace(chr(10), "<br>"))}" style="{st}" vertex="1" parent="1"><mxGeometry x="{t["x"]}" y="{t["y"]}" width="{t["w"]}" height="{t["h"]}" as="geometry"/></mxCell>')
        out.append(f'<diagram id="p{pi}" name="{escape(p.name)}"><mxGraphModel dx="1600" dy="1000" grid="1" gridSize="10" guides="1" page="1" pageWidth="{p.w}" pageHeight="{p.h}" background="#ffffff"><root>{"".join(cells)}</root></mxGraphModel></diagram>')
    out.append('</mxfile>')
    open(path, "w").write("\n".join(out))

# ---------------- svg ----------------
def wrap(t, width_px, size):
    per = max(8, int(width_px / (size * 0.56)))
    lines = []
    for para in t.split("\n"):
        cur = ""
        for w in para.split(" "):
            if len(cur) + len(w) + 1 > per and cur: lines.append(cur); cur = w
            else: cur = (cur + " " + w).strip()
        lines.append(cur)
    return lines

def svg(p, path):
    o = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{p.w}" height="{p.h}" viewBox="0 0 {p.w} {p.h}" font-family="Segoe UI, Helvetica, Arial, sans-serif">',
         '<defs><marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="%s"/></marker>' % C["line"]
         + '<marker id="open" viewBox="0 0 12 12" refX="11" refY="6" markerWidth="11" markerHeight="11" markerUnits="userSpaceOnUse" orient="auto"><path d="M1,1 L11,6 L1,11" fill="none" stroke="%s" stroke-width="1.6"/></marker>' % C["line"]
         + '<marker id="tri" viewBox="0 0 16 16" refX="15" refY="8" markerWidth="18" markerHeight="18" markerUnits="userSpaceOnUse" orient="auto"><path d="M1,1 L15,8 L1,15 z" fill="#ffffff" stroke="%s" stroke-width="1.6"/></marker></defs>' % C["line"],
         f'<rect width="{p.w}" height="{p.h}" fill="#ffffff"/>',
         f'<text x="40" y="46" font-size="22" font-weight="700" fill="#222">{escape(p.title)}</text>']
    for n in [n for n in p.nodes if n["kind"] == "boundary"]:
        o.append(f'<rect x="{n["x"]}" y="{n["y"]}" width="{n["w"]}" height="{n["h"]}" rx="8" fill="none" stroke="#666" stroke-width="1.5" stroke-dasharray="8 4"/>')
        o.append(f'<text x="{n["x"]+14}" y="{n["y"]+24}" font-size="15" font-weight="700" fill="#333">{escape(n["title"])}</text>')
        o.append(f'<text x="{n["x"]+14}" y="{n["y"]+42}" font-size="12" fill="#555">[{escape(n["tech"])}]</text>')
    for n in [n for n in p.nodes if n["kind"] == "system"]:
        o.append(f'<rect x="{n["x"]}" y="{n["y"]}" width="{n["w"]}" height="{n["h"]}" fill="none" stroke="#333" stroke-width="1.5"/>')
        o.append(f'<text x="{n["x"]+n["w"]/2}" y="{n["y"]+30}" text-anchor="middle" font-size="17" font-weight="700" fill="#1F2D3D">{escape(n["title"])}</text>')
    for e in p.edges:
        pts = " ".join(f"{x},{y}" for x, y in e["pts"])
        dash = ' stroke-dasharray="6 4"' if e["dashed"] else ""
        marker = "" if e.get("plain") else ' marker-end="url(#%s)"' % {"open": "open", "triangle": "tri"}.get(e.get("head"), "arr")
        o.append(f'<polyline points="{pts}" fill="none" stroke="{C["line"]}" stroke-width="1.6"{dash}{marker}/>')
    for n in [n for n in p.nodes if n["kind"] == "chip"]:
        o.append(f'<circle cx="{n["x"]+13}" cy="{n["y"]+13}" r="13" fill="{C[n["title"]]}"/><text x="{n["x"]+13}" y="{n["y"]+17.5}" text-anchor="middle" font-size="12.5" font-weight="700" fill="#fff">{n["title"]}</text>')
    for n in [n for n in p.nodes if n["kind"] not in ("boundary", "chip", "system")]:
        x, y, w, h, k = n["x"], n["y"], n["w"], n["h"], n["kind"]
        f = fill(k); stroke = "#6B6B6B" if k == "ext" else "#1F4E79"
        if k == "actor":  # чоловічок у тих самих пропорціях, що shape=umlActor у draw.io
            cx, r = x + w/2, w/4
            o.append(f'<g fill="none" stroke="#1F2D3D" stroke-width="2" stroke-linecap="round">'
                     f'<circle cx="{cx}" cy="{y+r}" r="{r}" fill="#ffffff"/>'
                     f'<line x1="{cx}" y1="{y+2*r}" x2="{cx}" y2="{y+h*2/3}"/>'
                     f'<line x1="{x}" y1="{y+h/3}" x2="{x+w}" y2="{y+h/3}"/>'
                     f'<polyline points="{x},{y+h} {cx},{y+h*2/3} {x+w},{y+h}"/></g>')
            o.append(f'<text x="{cx}" y="{y+h+22}" text-anchor="middle" font-size="15" font-weight="700" fill="#1F2D3D">{escape(n["title"])}</text>')
            if n["tech"]:
                o.append(f'<text x="{cx}" y="{y+h+40}" text-anchor="middle" font-size="12" fill="#444">«{escape(n["tech"])}»</text>')
            continue
        if k == "usecase":
            o.append(f'<ellipse cx="{x+w/2}" cy="{y+h/2}" rx="{w/2}" ry="{h/2}" fill="{f}" stroke="{stroke}" stroke-width="1.5"/>')
            for i, l in enumerate(wrap(n["title"], w - 40, 14)):
                o.append(f'<text x="{x+w/2}" y="{y+h/2 + 5 + (i - (len(wrap(n["title"], w - 40, 14))-1)/2)*18}" text-anchor="middle" font-size="14" fill="#1F2D3D">{escape(l)}</text>')
            continue
        if k == "db":
            o.append(f'<path d="M{x},{y+14} a{w/2},14 0 0,1 {w},0 v{h-28} a{w/2},14 0 0,1 {-w},0 z" fill="{f}" stroke="{stroke}"/>')
            o.append(f'<path d="M{x},{y+14} a{w/2},14 0 0,0 {w},0" fill="none" stroke="#ffffff" stroke-opacity="0.6"/>')
        else:
            o.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{18 if k=="person" else 8}" fill="{f}" stroke="{stroke}"/>')
        if k == "person":
            o.append(f'<circle cx="{x+w/2}" cy="{y-22}" r="28" fill="{C["person"]}" stroke="#1F4E79"/>')
        lines = [(n["title"], 15, "700", "normal")]
        if n["tech"]: lines += [(f"[{n['tech']}]", 11.5, "400", "italic")]
        desc = wrap(n["desc"], w - 20, 12.5) if n["desc"] else []
        total = 20 + (16 if n["tech"] else 0) + (10 + 17*len(desc) if desc else 0)
        cy = y + (h - total)/2 + 15 + (8 if k == "db" else 0)
        o.append(f'<text x="{x+w/2}" y="{cy}" text-anchor="middle" font-size="15" font-weight="700" fill="#fff">{escape(n["title"])}</text>')
        if n["tech"]:
            cy += 17; o.append(f'<text x="{x+w/2}" y="{cy}" text-anchor="middle" font-size="11.5" font-style="italic" fill="#EAF2FB">[{escape(n["tech"])}]</text>')
        if desc: cy += 8
        for l in desc:
            cy += 17; o.append(f'<text x="{x+w/2}" y="{cy}" text-anchor="middle" font-size="12.5" fill="#fff">{escape(l)}</text>')
        for i, b in enumerate(n["badges"]):
            bx = x + w - 30 - i*30 + 13; by = y - 12 + 13
            o.append(f'<circle cx="{bx}" cy="{by}" r="13" fill="{C[b]}" stroke="#fff" stroke-width="2"/><text x="{bx}" y="{by+4.5}" text-anchor="middle" font-size="12.5" font-weight="700" fill="#fff">{b}</text>')
    for e in p.edges:
        if not e["label"]: continue
        if e["lpos"]: lx, ly = e["lpos"]
        else:
            segs = list(zip(e["pts"], e["pts"][1:])); a, b = max(segs, key=lambda s: abs(s[0][0]-s[1][0]) + abs(s[0][1]-s[1][1]))
            lx, ly = (a[0]+b[0])/2, (a[1]+b[1])/2
        ls = e["label"].split("\n"); wpx = max(len(l) for l in ls) * 6.4 + 12; hpx = 16*len(ls) + 4
        o.append(f'<rect x="{lx-wpx/2}" y="{ly-hpx/2}" width="{wpx}" height="{hpx}" rx="3" fill="#fff" fill-opacity="0.95"/>')
        for i, l in enumerate(ls):
            o.append(f'<text x="{lx}" y="{ly - hpx/2 + 15 + 16*i}" text-anchor="middle" font-size="11.5" fill="#333">{escape(l)}</text>')
    for t in p.texts:
        anchor = {"left": "start", "center": "middle"}[t["align"]]; tx = t["x"] if t["align"] == "left" else t["x"] + t["w"]/2
        for i, l in enumerate(t["t"].split("\n")):
            o.append(f'<text x="{tx}" y="{t["y"]+t["size"]+i*(t["size"]+6)}" text-anchor="{anchor}" font-size="{t["size"]}" font-weight="{700 if t["bold"] else 400}" fill="{t["color"]}">{escape(l)}</text>')
    o.append("</svg>"); open(path, "w").write("\n".join(o))

# ================= Page 1: Container =================
p1 = Page("C4-2 Контейнери", 1850, 1010, "C4 · Рівень 2 — Контейнери Property Workflows і точки збору метрик, трейсів і логів")
p1.node("user", "person", 40, 115, 210, 130, "Користувач", "Person", "Менеджер, адміністратор\nабо підрядник")
p1.node("sys", "boundary", 290, 80, 920, 730, "Property Workflows", "Software System · один процес Node.js, Docker-образ")
p1.node("server", "cont", 330, 135, 590, 95, "HTTP-сервер", "Container: Node.js, server.mjs", "Приймає всі запити, рахує HTTP-метрики, віддає GET /metrics", "M")
p1.node("next", "cont", 330, 290, 590, 100, "Next.js App Router", "Container: Next.js 16, React 19", "proxy.ts (сесія) · сторінки RSC · Server Actions · onRequestError", "LT")
p1.node("dbc", "cont", 330, 455, 180, 125, "DB-клієнт", "lib/db/client.ts", "from/select/rpc у стилі supabase-js", "MT")
p1.node("auth", "cont", 535, 455, 180, 125, "Сесія і вхід", "lib/db/session, auth", "HMAC-cookie, scrypt, роль з profiles", "MT")
p1.node("ai", "cont", 740, 455, 180, 125, "Заглушка AI", "lib/ai/draft.ts", "розбір документа + правила коду (zod)", "LMT")
p1.node("pg", "db", 330, 650, 590, 120, "PGlite — вбудований Postgres", "Database: Postgres у WASM, том /data", "таблиці, RLS-політики, SQL-функції launch_run, complete_task")
p1.node("obs", "obs", 990, 135, 190, 445, "Спостережуваність", "lib/observability", "реєстр метрик Prometheus\n\nOTel tracer (span-и)\n\nJSON-логер з traceId\n\nonRequestError")
p1.node("prom", "ext", 1300, 135, 230, 95, "Prometheus", "External: prom/prometheus", "збір кожні 5 с, правила алертів")
p1.node("graf", "ext", 1600, 135, 210, 95, "Grafana", "External: дашборд", "RPS, затримки, CPU, пам'ять, БД")
p1.node("jaeger", "ext", 1300, 330, 230, 95, "Jaeger", "External: OTLP/HTTP :4318", "розподілені трейси")
p1.node("logs", "ext", 1300, 485, 230, 95, "Журнали", "stdout → docker logs", "один рядок JSON на подію")
p1.edge("user", "server", [(250, 182), (330, 182)], "HTTPS")
p1.edge("server", "next", [(625, 230), (625, 290)], "getRequestHandler()")
p1.edge("next", "dbc", [(420, 390), (420, 455)], "запити")
p1.edge("next", "ai", [(830, 390), (830, 455)], "proposeDraft()")
p1.edge("next", "auth", [(625, 390), (625, 455)], "requireViewer()")
p1.edge("auth", "dbc", [(535, 517), (510, 517)], "")
p1.edge("dbc", "pg", [(420, 580), (420, 650)], "SQL, RLS, auth.uid()")
p1.edge("server", "obs", [(920, 182), (990, 182)], "")
p1.edge("next", "obs", [(920, 340), (990, 340)], "")
p1.edge("ai", "obs", [(920, 517), (990, 517)], "")
p1.edge("dbc", "obs", [(490, 580), (490, 615), (1085, 615), (1085, 580)], "span і метрика на кожен запит", lpos=(740, 615))
p1.edge("prom", "server", [(1415, 135), (1415, 102), (760, 102), (760, 135)], "GET /metrics кожні 5 с", lpos=(1250, 102))
p1.edge("graf", "prom", [(1600, 182), (1530, 182)], "PromQL")
p1.edge("graf", "jaeger", [(1705, 230), (1705, 377), (1530, 377)], "трейси", lpos=(1705, 300))
p1.edge("obs", "jaeger", [(1180, 377), (1300, 377)], "OTLP spans")
p1.edge("obs", "logs", [(1180, 532), (1300, 532)], "JSON + traceId")
p1.text(40, 840, 360, 30, "Позначення", 15, True)
for i, b in enumerate("MTL"):
    p1.nodes.append(dict(id=f"chip{b}", kind="chip", x=44, y=868 + 30*i, w=26, h=26, title=b, tech="", desc="", badges=""))
p1.text(80, 872, 900, 24, "метрики Prometheus (http_*, db_query_duration_seconds, db_lock_wait_seconds, app_business_events_total, process_*, nodejs_*)", 13)
p1.text(80, 902, 900, 24, "span-и OpenTelemetry (Next.js: GET /runs, render route; власні: db.select runs, db.rpc launch_run, ai.propose_draft, auth.authenticate)", 13)
p1.text(80, 932, 900, 24, "структуровані журнали (run.launched, llm.call, auth.login_failed, server.error, health.db_down) лише з дозволених полів", 13)
p1.text(1080, 840, 760, 120, "Синій — контейнери системи, сірий — зовнішні системи, пунктир — межа системи.\nУсі контейнери системи працюють в одному процесі Node.js: PGlite виконує SQL\nу головному потоці, тому повільний запит до бази блокує event loop\n(див. метрику db_lock_wait_seconds і розділ аналізу продуктивності).", 13, color="#444")

# ================= Page 2: Context =================
p2 = Page("C4-1 Контекст", 1540, 760, "C4 · Рівень 1 — Контекст системи Property Workflows")
p2.node("mgr", "person", 60, 130, 230, 120, "Менеджер / адміністратор", "Person", "запускає шаблони, веде запуски, редагує шаблони")
p2.node("ven", "person", 60, 400, 230, 120, "Підрядник", "Person", "бачить і виконує лише свої задачі")
p2.node("pw", "cont", 520, 250, 360, 160, "Property Workflows", "Software System", "шаблони, версії, запуски, задачі, розбір документа; Next.js + вбудований Postgres (PGlite)")
p2.node("dev", "person", 1140, 560, 250, 110, "Розробник", "Person", "пушить код, читає дашборди й трейси")
p2.node("gh", "ext", 1100, 110, 330, 100, "GitHub Actions", "External System", "збірка, тести, SonarCloud, Trivy")
p2.node("sonar", "ext", 1100, 280, 330, 90, "SonarCloud", "External System", "якість коду, покриття, quality gate")
p2.node("obs", "ext", 520, 560, 360, 110, "Стек спостереження", "External: Prometheus · Grafana · Jaeger", "метрики, дашборд, трейси")
p2.edge("mgr", "pw", [(290, 190), (405, 190), (405, 300), (520, 300)], "HTTPS", lpos=(405, 245))
p2.edge("ven", "pw", [(290, 460), (405, 460), (405, 360), (520, 360)], "HTTPS", lpos=(405, 410))
p2.edge("dev", "gh", [(1390, 600), (1465, 600), (1465, 160), (1430, 160)], "git push / PR", lpos=(1465, 470))
p2.edge("gh", "sonar", [(1180, 210), (1180, 280)], "аналіз + lcov")
p2.edge("gh", "pw", [(1100, 160), (700, 160), (700, 250)], "збирає й перевіряє", lpos=(900, 160))
p2.edge("obs", "pw", [(640, 560), (640, 410)], "збирає /metrics")
p2.edge("pw", "obs", [(760, 410), (760, 560)], "OTLP spans")
p2.edge("dev", "obs", [(1140, 615), (880, 615)], "дашборди, трейси")

# ================= Page 3: CI =================
p3 = Page("CI GitHub Actions", 1700, 520, "CI · GitHub Actions (.github/workflows/ci.yml): що перевіряється на кожен push і PR")
xs = [40, 300, 560, 820, 1080]
p3.node("push", "person", 40, 150, 200, 100, "git push / PR", "Developer", "")
steps = [("build", "Збірка", "npm ci · lint · typecheck · next build"),
         ("test", "Тести", "Vitest: 519 тестів, PGlite, покриття lcov"),
         ("smoke", "Smoke + навантаження", "server.mjs, /api/health, /metrics, autocannon"),
         ("sonar", "SonarCloud", "аналіз коду, покриття, quality gate")]
for i, (id, t, d) in enumerate(steps):
    p3.node(id, "cont", 300 + i*270, 140, 230, 120, t, "job build-test", d)
p3.node("trfs", "ext", 300, 340, 230, 110, "Trivy fs", "job trivy", "залежності npm, секрети, Dockerfile/compose")
p3.node("img", "ext", 570, 340, 230, 110, "Docker build", "job trivy", "multi-stage образ node:22-alpine")
p3.node("trimg", "ext", 840, 340, 230, 110, "Trivy image", "job trivy", "вразливості ОС і пакетів образу")
p3.node("gate", "ext", 1110, 340, 230, 110, "Gate + SARIF", "job trivy", "CRITICAL з виправленням → червоний CI; звіт у Security")
p3.edge("push", "build", [(240, 200), (300, 200)])
for a, b, x in [("build", "test", 530), ("test", "smoke", 800), ("smoke", "sonar", 1070)]:
    p3.edge(a, b, [(x, 200), (x + 40, 200)])
p3.edge("push", "trfs", [(140, 250), (140, 395), (300, 395)])
p3.edge("trfs", "img", [(530, 395), (570, 395)])
p3.edge("img", "trimg", [(800, 395), (840, 395)])
p3.edge("trimg", "gate", [(1070, 395), (1110, 395)])
p3.node("art", "obs", 1400, 140, 260, 310, "Артефакти", "upload-artifact", "coverage/lcov.info\n\nreports/load/*.json\n\ntrivy-fs.txt, trivy-image.txt\n\ntrivy-fs.sarif")
p3.edge("sonar", "art", [(1340, 200), (1400, 200)])
p3.edge("gate", "art", [(1340, 395), (1400, 395)])

def main():
    pages = [p1, p2, p3]
    # Каталог результатів — лише всередині репозиторію (аргумент командного рядка не повинен виводити за його межі).
    ROOT = Path(__file__).resolve().parent.parent
    OUT = (ROOT / (sys.argv[1] if len(sys.argv) > 1 else "docs/architecture")).resolve()
    if OUT != ROOT and ROOT not in OUT.parents:
        sys.exit(f"output dir outside repository: {OUT}")
    OUT.mkdir(parents=True, exist_ok=True)
    drawio(pages, str(OUT / "property-workflows-c4.drawio"))
    for i, p in enumerate(pages): svg(p, str(OUT / f"c4-page{i+1}.svg"))
    print("ok")


if __name__ == "__main__":
    main()
