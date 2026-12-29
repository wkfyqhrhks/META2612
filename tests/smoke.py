"""Local integration test; simulates a full classroom (35 real WebSocket clients)."""
import asyncio, sys, os, time, pathlib, json
os.environ["ADMIN_PASSWORD"]="local-test-only-secret"
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
import aiohttp
from aiohttp import web
import server
async def main():
 app=server.create_app(); runner=web.AppRunner(app);await runner.setup();site=web.TCPSite(runner,"127.0.0.1",0);await site.start()
 base="http://127.0.0.1:"+str(site._server.sockets[0].getsockname()[1])
 webs=[];tasks=[]
 try:
  async with aiohttp.ClientSession() as s:
   assert (await s.get(base+"/health")).status==200
   assert (await s.get(base+"/api/admin/state")).status==401
   r=await s.post(base+"/api/admin/login",json={"password":"local-test-only-secret"});assert r.status==200
   token=(await r.json())["token"];head={"Authorization":"Bearer "+token}
   async def post(p,v):
    r=await s.post(base+p,json=v,headers=head);assert r.status==200,(p,r.status,await r.text());return await r.json()
   first=await (await s.get(base+"/api/admin/state",headers=head)).json();code=first["code"]
   # A wrong code must fail.
   wrong=await s.ws_connect(base+"/ws");await wrong.send_json({"type":"join","name":"wrong","code":"000000"});assert (await wrong.receive_json())["type"]=="error";await wrong.close()
   async def join(i):
    w=await s.ws_connect(base+"/ws");await w.send_json({"type":"join","name":f"student-{i:02}","code":code,"color":"#7d87ee"})
    welcome=await asyncio.wait_for(w.receive_json(),3);assert welcome["type"]=="welcome";return w,welcome
   data=await asyncio.gather(*[join(i) for i in range(35)])
   webs=[w for w,wel in data];welcomes=[wel for w,wel in data];assert len(server.ROOM["players"])==35
   snapshots={};events={}
   async def collect(w,wel):
    p=wel["id"];events[p]=[]
    async for msg in w:
     if msg.type!=aiohttp.WSMsgType.TEXT:continue
     d=msg.json()
     if d["type"]=="state":snapshots[p]=d
     else:events[p].append(d["type"])
   tasks=[asyncio.create_task(collect(w,wel)) for w,wel in data]
   await asyncio.sleep(.45)
   assert len(snapshots)==35 and all(len(v["players"])==35 for v in snapshots.values())
   # Real server movement, synced to an independent peer.
   p0=welcomes[0]["id"];p1=welcomes[1]["id"]
   before=next(p for p in snapshots[p1]["players"] if p["id"]==p0)
   await webs[0].send_json({"type":"move","dx":1,"dy":0});await asyncio.sleep(.45)
   await webs[0].send_json({"type":"move","dx":0,"dy":0});after=next(p for p in snapshots[p1]["players"] if p["id"]==p0)
   assert after["x"]>before["x"]+.8,(before,after)
   # 35 moving clients for 3 seconds, receiving all snapshots.
   t0=time.monotonic()
   for j in range(20):
    await asyncio.gather(*[w.send_json({"type":"move","dx":(-1)**j*.4,"dy":.4}) for w in webs])
    await asyncio.sleep(.15)
   assert len(server.ROOM["players"])==35 and len(snapshots)==35
   # Maze: switch all, reset and confirm actual collection.
   await asyncio.gather(*[w.send_json({"type":"zone","zone":"maze"}) for w in webs]);await asyncio.sleep(.25)
   assert all(p["zone"]=="maze" for p in server.ROOM["players"].values())
   await post("/api/admin/action",{"action":"maze"})
   await asyncio.sleep(.25);assert snapshots[p0]["maze"]["phase"]=="playing"
   initial=len(server.GEMS)
   # Spawn overlaps a few gems, wait; alternatively approach one with legitimate controls.
   await asyncio.sleep(.35)
   assert len(server.ROOM["maze"]["gems"])<initial,("no gem collected",initial)
   assert any(p["maze"]>=10 for p in server.ROOM["players"].values())
   # Quiz: only one response per student, correct answer and score.
   await asyncio.gather(*[w.send_json({"type":"zone","zone":"quiz"}) for w in webs])
   await post("/api/admin/action",{"action":"quiz"})
   await asyncio.sleep(.25)
   await asyncio.gather(*[w.send_json({"type":"answer","answer":0}) for w in webs]);await asyncio.sleep(.2)
   assert len(server.ROOM["quiz"]["answers"])==35
   await webs[0].send_json({"type":"answer","answer":1});await asyncio.sleep(.1)
   assert server.ROOM["quiz"]["answers"][p0]==0
   await post("/api/admin/action",{"action":"quiz_next"});await asyncio.sleep(.15)
   assert snapshots[p0]["quiz"]["correct"]==0 and all(p["quiz"]==100 for p in server.ROOM["players"].values())
   # Gallery: HTML opens only to admitted students; response sandbox is mandatory.
   entry=await post("/api/admin/exhibit",{"title":"테스트 작품","desc":"단일 HTML","link":"https://example.org","html":"<!doctype html><button onclick=\"this.textContent='완료'\">실행</button>"})
   eid=entry["id"]
   await asyncio.sleep(.1)
   assert "gallery" in events[p0]
   resp=await s.get(base+"/exhibit/"+eid);assert resp.status==403
   resp=await s.get(base+"/exhibit/"+eid+"?ticket="+welcomes[0]["ticket"]);assert resp.status==200 and "sandbox allow-scripts" in resp.headers["Content-Security-Policy"];assert "onclick" in await resp.text()
   backup=await (await s.get(base+"/api/admin/backup",headers=head)).json();assert len(backup["exhibits"])==1 and backup["exhibits"][0]["html"]
   qr=await s.post(base+"/api/admin/qr",headers=head,json={"url":base+"/?room="+code});assert qr.status==200 and "svg" in qr.headers["Content-Type"] and b"<svg" in await qr.read()
   await post("/api/admin/action",{"action":"plaza"});await asyncio.sleep(.2);assert all(p["zone"]=="plaza" for p in server.ROOM["players"].values())
   await post("/api/admin/action",{"action":"toggle"})
   closed=await s.ws_connect(base+"/ws");await closed.send_json({"type":"join","name":"late","code":code});assert (await closed.receive_json())["type"]=="error";await closed.close()
   print(json.dumps({"status":"PASS","concurrent_ws_clients":35,"synced_movement":True,"maze_shared_collection":True,"quiz_scoring":True,"gallery_html_sandbox":True,"qr_generated":True,"admin_controls":True,"duration_s":round(time.monotonic()-t0,2)},ensure_ascii=False))
   await asyncio.gather(*[w.close() for w in webs]); await asyncio.gather(*tasks,return_exceptions=True)
 finally:
  for w in webs:
   if not w.closed:await w.close()
  for t in tasks:t.cancel()
  await runner.cleanup()
asyncio.run(main())
