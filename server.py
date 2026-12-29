"""Classroom Content World — small, single-process, authoritative multiplayer server."""
import asyncio, base64, binascii, json, math, os, random, re, secrets, time
from pathlib import Path
from urllib.parse import urlsplit
from aiohttp import web, WSMsgType
from reportlab.graphics.barcode import qr
from reportlab.graphics.shapes import Drawing
from reportlab.graphics import renderSVG

ROOT = Path(__file__).resolve().parent
MAX_PLAYERS = int(os.environ.get("MAX_PLAYERS", "40"))
MAX_PLAYERS = max(2, min(MAX_PLAYERS, 60))
ADMIN_PASSWORD = os.environ.get("ADMIN_PASSWORD") or secrets.token_urlsafe(12)
PUBLIC_URL = os.environ.get("PUBLIC_URL", "").rstrip("/")
ADMIN_TOKENS = {}
COLORS = ["#7d87ee","#e68c65","#39b9a4","#d6ad44","#b36ee0","#e56a9f","#509fea","#9dbc58"]
W, H = 24, 16
ZONES = ("plaza", "gallery", "maze", "quiz")
PORTALS = {"gallery":(5,4),"maze":(19,4),"quiz":(12,12.5)}
# Blocks leave multiple connected corridors, suitable for a class-sized race.
WALLS = [[3,2,1,5],[3,9,1,5],[7,1,1,4],[7,7,1,5],[11,3,1,7],
         [11,12,1,3],[15,1,1,5],[15,8,1,6],[19,3,1,6],[19,11,1,4],
         [4,4,2,1],[8,10,2,1],[12,7,2,1],[16,4,2,1],[20,11,2,1]]
GEMS=[(x+.5,y+.5) for x in (1,5,9,13,17,21,22) for y in (1,3,5,8,11,14)
      if not any(a<=x+.5<a+w and b<=y+.5<b+h for a,b,w,h in WALLS)]
BOOTHS=[(4,3),(12,3),(20,3),(4,12),(12,12),(20,12)]
QUIZ_PADS = [(5,4),(19,4),(5,12),(19,12)]
QUESTIONS = [
    ("AI에게 원하는 결과를 받기 위해 가장 도움이 되는 것은?", ["조건을 구체적으로 전달","무조건 짧게 질문","답을 확인하지 않기","같은 글만 반복"],0,"목적과 조건을 알려 주고 실제 결과를 확인해요."),
    ("8천 개 영화 목록에 시청 횟수가 없다면 알 수 없는 것은?", ["작품 제목","등록 장르","시청 인기도","공개 연도"],2,"목록에 없는 시청 데이터는 추측하지 않습니다."),
    ("'와, 완벽해. 시작하자마자 튕기네.' 라는 후기의 의도는?", ["대체로 칭찬","대체로 불만","날씨 소개","게임 규칙"],1,"앞뒤 문맥을 함께 읽으면 반어법임을 알 수 있어요."),
    ("웹 서비스에서 버튼의 움직임은 어떤 기술과 관련이 깊을까?", ["HTML만","CSS만","PNG","JavaScript"],3,"JavaScript는 브라우저에서 상호작용을 처리할 수 있어요."),
    ("친구가 다른 PC에서도 내 캐릭터를 보려면?", ["정보를 공유할 통신","화면을 크게 만들기","글꼴 바꾸기","배경만 바꾸기"],0,"이 월드에서는 서버로 위치 정보를 공유합니다."),
    ("어떤 선택이 AI가 만든 답을 더 안전하게 활용하는 방법일까?", ["무조건 믿기","근거와 원본 확인","없는 통계 추가","개인정보 모두 입력"],1,"NotebookLM 조사에서도 원본과 출처를 확인하세요."),
    ("이미 잘 작동하는 게임의 캐릭터만 바꿀 때 좋은 요청은?", ["모든 기능 삭제","처음부터 다시 생성","기존 기능 유지, 캐릭터만 수정","점수 기능 없애기"],2,"바꿀 것과 유지할 것을 함께 정해요."),
    ("우리 콘텐츠 월드에서 가장 중요한 배움은?", ["무조건 가장 높은 점수","모든 아이디어 복제","친구 작품 비난","나만의 아이디어를 만들고 검증하기"],3,"작품의 모양은 달라도 좋아요. 직접 만들고 확인하는 과정이 중요합니다."),
]
def now():return time.monotonic()
def code():return str(secrets.randbelow(900000)+100000)
def clean(s,n=80):return re.sub(r"[\x00-\x1f\x7f]", "", str(s or "")).strip()[:n]
def image_data(s,limit=180000):
    if not s:return ""
    if not isinstance(s,str) or len(s)>limit:raise ValueError("이미지가 너무 큽니다.")
    m=re.fullmatch(r"data:image/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)",s)
    if not m:raise ValueError("PNG, JPG, WebP 이미지만 사용할 수 있습니다.")
    try: raw=base64.b64decode(m.group(2), validate=True)
    except binascii.Error:raise ValueError("이미지 데이터가 올바르지 않습니다.")
    kind=m.group(1)
    if (kind=="png" and not raw.startswith(b"\x89PNG\r\n\x1a\n")) or (kind=="jpeg" and not raw.startswith(b"\xff\xd8")) or (kind=="webp" and not(raw.startswith(b"RIFF") and raw[8:12]==b"WEBP")):raise ValueError("이미지 형식을 확인해 주세요.")
    return s
def fresh_room(title="AI 콘텐츠 월드"):
    return {"code":code(),"title":clean(title,40) or "AI 콘텐츠 월드","open":True,"players":{},"exhibits":[],
            "maze":{"phase":"waiting","gems":{},"end":0,"round":0},
            "quiz":{"phase":"waiting","index":0,"end":0,"answers":{},"round":0},"notice":""}
ROOM=fresh_room()
CLIENTS={}

def player_public(p, with_avatar=False):
    d={"id":p["id"],"name":p["name"],"color":p["color"],"zone":p["zone"],"x":round(p["x"],2),"y":round(p["y"],2),
       "score":p["score"],"maze":p["maze"],"quiz":p["quiz"],"look":p["look"],"emote":p.get("emote","") if p.get("emote_end",0)>now() else ""}
    if with_avatar:d["avatar"]=p["avatar"]
    return d
def teacher_data():
    r=ROOM
    return {"code":r["code"],"title":r["title"],"open":r["open"],"count":len(r["players"]),"max":MAX_PLAYERS,
            "players":[player_public(p,True) for p in r["players"].values()],
            "exhibits":[{k:v for k,v in e.items() if k!="html"}|{"hasHtml":bool(e.get("html"))} for e in r["exhibits"]],
            "maze":maze_state(),"quiz":quiz_state(True),"notice":r["notice"]}
def maze_state():
    g=ROOM["maze"]
    return {"phase":g["phase"],"gems":[[i,*xy] for i,xy in g["gems"].items()],"time":max(0,math.ceil(g["end"]-now())) if g["phase"]=="playing" else 0,"round":g["round"]}
def quiz_state(admin=False):
    q=ROOM["quiz"]; t=QUESTIONS[q["index"]]
    d={"phase":q["phase"],"index":q["index"],"total":len(QUESTIONS),"time":max(0,math.ceil(q["end"]-now())) if q["phase"] in ("asking","reveal") else 0,
       "question":t[0],"choices":t[1],"responses":len(q["answers"]),"round":q["round"]}
    if q["phase"]=="reveal" or admin:d.update(correct=t[2],explanation=t[3])
    return d
def gallery():
    return [{k:v for k,v in e.items() if k not in ("html",)}|{"hasHtml":bool(e.get("html"))} for e in ROOM["exhibits"]]
def spawn(zone):
    if zone=="plaza": return 12+random.uniform(-2,2),8+random.uniform(-1.5,1.5)
    if zone=="gallery":return 12+random.uniform(-1,1),8+random.uniform(-1,1)
    if zone=="maze":return 1.2+random.random()*1.2,1.2+random.random()*1.2
    return 12+random.uniform(-2,2),8+random.uniform(-1,1)
def change_zone(p, zone):
    if zone not in ZONES:return
    p["zone"]=zone;p["x"],p["y"]=spawn(zone);p["dx"]=p["dy"]=0
def valid(x,y,zone):
    if not(.55<=x<=W-.55 and .55<=y<=H-.55):return False
    if zone=="maze":
        for a,b,w,h in WALLS:
            if a-.29<x<a+w+.29 and b-.29<y<b+h+.29:return False
    return True
def start_maze():
    g=ROOM["maze"];g.update(phase="playing",gems={str(i):xy for i,xy in enumerate(GEMS)},end=now()+100,round=g["round"]+1)
    for p in ROOM["players"].values():
        p["maze"]=0;p["score"]=p["quiz"]
        if p["zone"]=="maze":change_zone(p,"maze")
def start_quiz():
    q=ROOM["quiz"];q.update(phase="asking",index=0,end=now()+22,answers={},round=q["round"]+1)
    for p in ROOM["players"].values():p["quiz"]=0;p["score"]=p["maze"]
def reveal_quiz():
    q=ROOM["quiz"]
    if q["phase"]!="asking":return
    q.update(phase="reveal",end=now()+7)
    correct=QUESTIONS[q["index"]][2]
    for pid, val in q["answers"].items():
        p=ROOM["players"].get(pid)
        if p and val==correct:p["quiz"]+=100;p["score"]=p["maze"]+p["quiz"]
def next_quiz():
    q=ROOM["quiz"]
    if q["phase"]=="asking":reveal_quiz();return
    if q["phase"]=="reveal":
        if q["index"]>=len(QUESTIONS)-1:q.update(phase="finished",end=0)
        else:q.update(index=q["index"]+1,phase="asking",answers={},end=now()+22)
def answer(p, idx):
    q=ROOM["quiz"]
    if p["zone"]=="quiz" and q["phase"]=="asking" and now()<q["end"] and isinstance(idx,int) and 0<=idx<4:
        q["answers"].setdefault(p["id"],idx)
def error(msg,status=400):return web.json_response({"error":msg},status=status)
def admin(request):
    token=request.headers.get("Authorization","").removeprefix("Bearer ")
    return bool(token and ADMIN_TOKENS.get(token,0)>now())
async def read_json(req):
    if req.content_type!="application/json":raise ValueError("잘못된 요청입니다.")
    d=await req.json()
    if not isinstance(d,dict):raise ValueError("잘못된 요청입니다.")
    return d

@web.middleware
async def headers(request,handler):
    try:r=await handler(request)
    except (ValueError, TypeError, json.JSONDecodeError) as e:r=error(str(e) or "입력을 확인해 주세요.")
    r.headers["X-Content-Type-Options"]="nosniff"
    r.headers["Referrer-Policy"]="no-referrer"
    r.headers.setdefault("Permissions-Policy","camera=(self), microphone=(self)")
    if not request.path.startswith("/static/"):r.headers["Cache-Control"]="no-store"
    return r
async def index(req):return web.FileResponse(ROOT/"public"/"index.html",headers={"Content-Security-Policy":"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' ws: wss:; frame-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none';"})
async def admin_page(req):return await index(req)
async def health(req):return web.json_response({"status":"ok"})
async def status(req):return web.json_response({"title":ROOM["title"],"open":ROOM["open"],"count":len(ROOM["players"]),"max":MAX_PLAYERS})
async def login(req):
    d=await read_json(req); password=str(d.get("password",""))
    if not secrets.compare_digest(password.encode(),ADMIN_PASSWORD.encode()):
        await asyncio.sleep(.6);return error("강사 암호를 확인해 주세요.",401)
    token=secrets.token_urlsafe(32);ADMIN_TOKENS[token]=now()+12*3600
    return web.json_response({"token":token})
async def admin_state(req):
    if not admin(req):return error("로그인이 필요합니다.",401)
    return web.json_response(teacher_data())
async def broadcast_message(msg):
    for ws,p in list(CLIENTS.items()):
        if not ws.closed:
            try:await ws.send_json(msg)
            except (ConnectionResetError,RuntimeError):pass
async def admin_action(req):
    global ROOM
    if not admin(req):return error("로그인이 필요합니다.",401)
    d=await read_json(req); action=d.get("action")
    if action=="new":
        await broadcast_message({"type":"closed","message":"강사가 새로운 수업방을 열었습니다. 새 입장 코드를 확인해 주세요."})
        for ws in list(CLIENTS):await ws.close()
        ROOM=fresh_room(d.get("title"));CLIENTS.clear()
    elif action=="toggle": ROOM["open"]=not ROOM["open"]
    elif action=="title":ROOM["title"]=clean(d.get("title"),40) or ROOM["title"]
    elif action=="plaza":
        for p in ROOM["players"].values():change_zone(p,"plaza")
        ROOM["notice"]="강사님이 모두를 중앙광장으로 초대했어요!"
    elif action=="kick":
        for ws,p in list(CLIENTS.items()):
            if p["id"]==d.get("id"):
                await ws.send_json({"type":"closed","message":"강사가 접속을 종료했습니다."});await ws.close();break
    elif action=="maze":start_maze()
    elif action=="maze_stop":ROOM["maze"].update(phase="finished",end=0)
    elif action=="quiz":start_quiz()
    elif action=="quiz_next":next_quiz()
    elif action=="quiz_stop":ROOM["quiz"].update(phase="finished",end=0)
    elif action=="clear_notice":ROOM["notice"]=""
    elif action=="notice":ROOM["notice"]=clean(d.get("message"),100)
    else:return error("지원하지 않는 관리 기능입니다.")
    return web.json_response(teacher_data())
async def admin_exhibit(req):
    if not admin(req):return error("로그인이 필요합니다.",401)
    d=await read_json(req); title=clean(d.get("title"),60);desc=clean(d.get("desc"),300)
    if not title:return error("작품 제목을 입력해 주세요.")
    link=clean(d.get("link"),500)
    if link:
        u=urlsplit(link)
        if u.scheme not in ("http","https") or not u.netloc or u.username or u.password:return error("http 또는 https 웹 주소만 등록할 수 있습니다.")
    html=d.get("html") or ""
    if not isinstance(html,str) or len(html.encode())>1_500_000:return error("HTML 파일은 1.5MB 이하로 등록해 주세요.")
    image=image_data(d.get("image"),700000)
    if len(ROOM["exhibits"])>=45:return error("전시관에는 최대 45개 작품을 등록할 수 있습니다.")
    e={"id":secrets.token_hex(8),"title":title,"desc":desc,"link":link,"image":image,"html":html}
    if len(json.dumps(ROOM["exhibits"]+[e],ensure_ascii=False).encode())>24*1024*1024:return error("전시관 전체 용량(24MB)을 초과했습니다.")
    ROOM["exhibits"].append(e)
    await broadcast_message({"type":"gallery","exhibits":gallery()})
    return web.json_response({"ok":True,"id":e["id"]})
async def admin_remove(req):
    if not admin(req):return error("로그인이 필요합니다.",401)
    eid=req.match_info["id"];ROOM["exhibits"][:]=[e for e in ROOM["exhibits"] if e["id"]!=eid]
    await broadcast_message({"type":"gallery","exhibits":gallery()})
    return web.json_response({"ok":True})
async def admin_backup(req):
    if not admin(req):return error("로그인이 필요합니다.",401)
    return web.json_response({"version":1,"exhibits":ROOM["exhibits"]})
async def admin_restore(req):
    if not admin(req):return error("로그인이 필요합니다.",401)
    d=await read_json(req); entries=d.get("exhibits")
    if not isinstance(entries,list) or len(entries)>45:return error("백업 파일을 확인해 주세요.")
    validated=[]
    for e in entries:
        if not isinstance(e,dict) or not clean(e.get("title"),60):return error("잘못된 작품이 있습니다.")
        link=clean(e.get("link"),500);u=urlsplit(link)
        if link and (u.scheme not in ("https","http") or not u.netloc or u.username or u.password):return error("웹 주소가 올바르지 않습니다.")
        html=e.get("html") or ""
        if not isinstance(html,str) or len(html.encode())>1_500_000:return error("HTML 파일은 1.5MB 이하여야 합니다.")
        validated.append({"id":secrets.token_hex(8),"title":clean(e.get("title"),60),"desc":clean(e.get("desc"),300),"link":link,"html":html,"image":image_data(e.get("image"),700000)})
    if len(json.dumps(validated,ensure_ascii=False).encode())>24*1024*1024:return error("전시관 전체 용량(24MB)을 초과했습니다.")
    ROOM["exhibits"]=validated
    await broadcast_message({"type":"gallery","exhibits":gallery()})
    return web.json_response({"ok":True})
async def exhibit_html(req):
    token=req.query.get("ticket","")
    if not any(p.get("ticket")==token for p in ROOM["players"].values()) and not admin(req):return error("수업방에 먼저 입장해 주세요.",403)
    e=next((e for e in ROOM["exhibits"] if e["id"]==req.match_info["id"]),None)
    if not e or not e.get("html"):raise web.HTTPNotFound()
    # Additional response sandbox isolates student scripts even if the HTML is directly opened.
    return web.Response(text=e["html"],content_type="text/html",headers={"Content-Security-Policy":"sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' data: blob:; style-src 'unsafe-inline' data:; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none';","Permissions-Policy":"camera=(), microphone=(), geolocation=()"})
async def qr_image(req):
    if not admin(req):return error("로그인이 필요합니다.",401)
    d=await read_json(req);url=str(d.get("url",""))
    if len(url)>350 or urlsplit(url).scheme not in ("http","https"):return error("주소를 확인해 주세요.")
    w=qr.QrCodeWidget(url,barBorder=4); x1,y1,x2,y2=w.getBounds(); size=260
    draw=Drawing(size,size,transform=[size/(x2-x1),0,0,size/(y2-y1),0,0]);draw.add(w)
    return web.Response(text=renderSVG.drawToString(draw),content_type="image/svg+xml")
async def socket(req):
    # Browser connection origin must be from this app, not a third-party page.
    origin=req.headers.get("Origin")
    allowed={f"http://{req.host}",f"https://{req.host}"}|({PUBLIC_URL} if PUBLIC_URL else set())
    if origin and origin not in allowed:return error("접속 주소가 올바르지 않습니다.",403)
    ws=web.WebSocketResponse(heartbeat=20,max_msg_size=230000)
    await ws.prepare(req)
    p=None
    try:
        msg=await asyncio.wait_for(ws.receive(),timeout=12)
        if msg.type!=WSMsgType.TEXT:return ws
        try:d=json.loads(msg.data)
        except ValueError:return ws
        if not isinstance(d,dict):return ws
        if d.get("type")!="join" or str(d.get("code"))!=ROOM["code"] or not ROOM["open"]:
            await ws.send_json({"type":"error","message":"입장 코드가 틀리거나 수업방이 닫혔습니다."});return ws
        if len(ROOM["players"])>=MAX_PLAYERS:
            await ws.send_json({"type":"error","message":"수업방이 가득 찼습니다."});return ws
        name=clean(d.get("name"),14)
        if not name:await ws.send_json({"type":"error","message":"별명을 입력해 주세요."});return ws
        try:avatar=image_data(d.get("avatar"))
        except ValueError as e:await ws.send_json({"type":"error","message":str(e)});return ws
        color=d.get("color");color=color if color in COLORS else random.choice(COLORS)
        # unique display name without asking for personal data
        orig=name;n=2
        while any(p["name"]==name for p in ROOM["players"].values()):
            name=f"{orig[:11]}-{n}";n+=1
        pid=secrets.token_hex(6);x,y=spawn("plaza")
        p={"id":pid,"name":name,"avatar":avatar,"color":color,"x":x,"y":y,"zone":"plaza","dx":0,"dy":0,
           "score":0,"maze":0,"quiz":0,"look":1,"last":now(),"ticket":secrets.token_urlsafe(20),"emote_end":0}
        ROOM["players"][pid]=p;CLIENTS[ws]=p
        await ws.send_json({"type":"welcome","id":pid,"ticket":p["ticket"],"title":ROOM["title"],"code":ROOM["code"],
                            "players":[player_public(i,True) for i in ROOM["players"].values()],"exhibits":gallery(),
                            "map":{"w":W,"h":H,"walls":WALLS,"portals":PORTALS,"booths":BOOTHS,"pads":QUIZ_PADS}})
        await broadcast_message({"type":"joined","player":player_public(p,True)})
        lastmsg=0;rate_n=0;rate_t=now()
        async for msg in ws:
            if msg.type!=WSMsgType.TEXT:continue
            if now()-rate_t>1:rate_n=0;rate_t=now()
            rate_n+=1
            if rate_n>45:continue
            try:
                d=json.loads(msg.data);kind=d.get("type")
                if kind=="move":
                    dx=float(d.get("dx",0));dy=float(d.get("dy",0))
                    if math.isfinite(dx) and math.isfinite(dy):
                        norm=max(1,math.hypot(dx,dy));p["dx"]=dx/norm;p["dy"]=dy/norm;p["last"]=now()
                        if dx:p["look"]=1 if dx>0 else -1
                elif kind=="zone":change_zone(p,d.get("zone"))
                elif kind=="emote" and d.get("emote") in ["👋","👍","✨","🎉"]:
                    if now()-p.get("last_emote",0)>1:p["emote"]=d["emote"];p["emote_end"]=now()+2.5;p["last_emote"]=now()
                elif kind=="answer":answer(p,d.get("answer"))
                elif kind=="interact":
                    if p["zone"]=="plaza":
                        for zone,(x,y) in PORTALS.items():
                            if math.hypot(p["x"]-x,p["y"]-y)<2.3:change_zone(p,zone);break
                    elif p["zone"]=="quiz":
                        for i,(x,y) in enumerate(QUIZ_PADS):
                            if abs(p["x"]-x)<2.4 and abs(p["y"]-y)<1.8:answer(p,i);break
            except (ValueError,TypeError,AttributeError,OverflowError):continue
    except (asyncio.TimeoutError,ConnectionResetError,RuntimeError):pass
    finally:
        if p:
            CLIENTS.pop(ws,None)
            if ROOM["players"].get(p["id"]) is p:ROOM["players"].pop(p["id"],None)
            await broadcast_message({"type":"left","id":p["id"]})
        await ws.close()
    return ws

async def game_loop(app):
    old=now(); frame=0; previous={}
    while True:
        await asyncio.sleep(.075)
        n=now();dt=min(.14,n-old);old=n;frame+=1
        r=ROOM
        maze=r["maze"];q=r["quiz"]
        if maze["phase"]=="playing" and (n>=maze["end"] or not maze["gems"]):maze.update(phase="finished",end=0)
        if q["phase"]=="asking" and n>=q["end"]:reveal_quiz()
        elif q["phase"]=="reveal" and n>=q["end"]:next_quiz()
        for p in r["players"].values():
            if n-p["last"]>1.25:p["dx"]=p["dy"]=0
            speed=5.2
            x=p["x"]+p["dx"]*speed*dt;y=p["y"]+p["dy"]*speed*dt
            if valid(x,p["y"],p["zone"]):p["x"]=x
            if valid(p["x"],y,p["zone"]):p["y"]=y
            if p["zone"]=="maze" and maze["phase"]=="playing":
                for gid,xy in list(maze["gems"].items()):
                    if math.hypot(p["x"]-xy[0],p["y"]-xy[1])<.62:
                        del maze["gems"][gid];p["maze"]+=10;p["score"]=p["maze"]+p["quiz"]
        shared={"type":"state","players":[player_public(p) for p in r["players"].values()],"maze":maze_state(),"quiz":quiz_state(),"notice":r["notice"]}
        # Encode at most once per answer variant, and skip unchanged snapshots.
        # This avoids sending identical idle-state messages to every student.
        payloads={}
        for ws in list(previous):
            if ws not in CLIENTS:previous.pop(ws,None)
        for ws,p in list(CLIENTS.items()):
            if ws.closed:continue
            try:
                if ws._writer and ws._writer.transport and ws._writer.transport.get_write_buffer_size()>512000:
                    await ws.close(code=1013,message=b"Slow connection")
                    continue
                voted=q["answers"].get(p["id"])
                if voted not in payloads:
                    payloads[voted]=json.dumps(shared|{"myAnswer":voted},ensure_ascii=False,separators=(",",":"))
                payload=payloads[voted]
                if previous.get(ws)==payload:continue
                await ws.send_str(payload)
                previous[ws]=payload
            except (ConnectionResetError,RuntimeError,AttributeError):pass
async def loop_context(app):
    task=asyncio.create_task(game_loop(app));yield;task.cancel()
    try:await task
    except asyncio.CancelledError:pass

def create_app():
    app=web.Application(client_max_size=35*1024*1024,middlewares=[headers])
    app.add_routes([web.get("/",index),web.get("/admin",admin_page),web.get("/health",health),web.get("/api/status",status),
        web.get("/ws",socket),web.post("/api/admin/login",login),web.get("/api/admin/state",admin_state),web.post("/api/admin/action",admin_action),
        web.post("/api/admin/exhibit",admin_exhibit),web.delete("/api/admin/exhibit/{id}",admin_remove),web.get("/api/admin/backup",admin_backup),web.post("/api/admin/restore",admin_restore),
        web.post("/api/admin/qr",qr_image),web.get("/exhibit/{id}",exhibit_html),web.static("/static",ROOT/"public")])
    app.cleanup_ctx.append(loop_context)
    return app
if __name__=="__main__":
    print("강사 페이지: /admin",flush=True)
    print("강사 암호:",ADMIN_PASSWORD if not os.environ.get("ADMIN_PASSWORD") else "(지정한 ADMIN_PASSWORD 사용)",flush=True)
    web.run_app(create_app(),host="0.0.0.0",port=int(os.environ.get("PORT",8080)),access_log=None)
