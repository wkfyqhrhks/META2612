'use strict';
const $=s=>document.querySelector(s), $$=s=>Array.from(document.querySelectorAll(s));
const colors=["#7d87ee","#e68c65","#39b9a4","#d6ad44","#b36ee0","#e56a9f","#509fea","#9dbc58"];
const zones={plaza:["중앙광장","친구들과 만나고 포털을 선택하세요.","PLAZA"],gallery:["창작 전시관","작품 전시대나 목록에서 마음에 드는 서비스를 체험해 보세요.","GALLERY"],maze:["크리스탈 미로","친구들과 보물을 모으고 미로를 탐험하세요.","CRYSTAL MAZE"],quiz:["퀴즈 아레나","정답을 선택하거나 색깔 발판에 들어가 E를 눌러 보세요.","QUIZ ARENA"]};
const icons={gallery:'▦',maze:'◆',quiz:'⚡'}, mapDefault={w:24,h:16,walls:[],portals:{gallery:[5,4],maze:[19,4],quiz:[12,12.5]},booths:[[4,3],[12,3],[20,3],[4,12],[12,12],[20,12]],pads:[[5,4],[19,4],[5,12],[19,12]]};
const heroPlayers=[{name:'루나',x:8,y:6,color:colors[0]},{name:'탐험가',x:15,y:7,color:colors[1]},{name:'코코',x:12,y:10,color:colors[2]},{name:'마루',x:6.3,y:4.8,color:colors[3]},{name:'제이',x:17,y:5.4,color:colors[4]}];
let avatar="", color=colors[0], ws=null, myId="", ticket="", players=[], avatars=new Map(), exh=[], map=mapDefault;
let activeZone='plaza', maze={phase:"waiting",gems:[],time:0,round:0}, quiz={phase:"waiting",index:0,question:"",choices:[],time:0,total:8,round:0}, myAnswer=null;
let allNotice="",lastPanelSig="",lastRankingSig="",lastScore=0,toastTimer=0,previousJoin={},interpolate=new Map(),imgCache=new Map(),studentConnected=false;
function el(tag,cls,txt){const x=document.createElement(tag);if(cls)x.className=cls;if(txt!==undefined)x.textContent=txt;return x}
function clear(x){x.replaceChildren()}
function actionButton(text,fn,cls='subbutton'){const b=el('button',cls,text);b.type="button";b.onclick=fn;return b}
function showToast(text){if(!text)return;const x=$('#worldToast');x.textContent=text;x.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>x.hidden=true,4200)}
function errorText(elm,msg){elm.textContent=msg||""}
function safeURL(v){try{const u=new URL(v);return ['https:','http:'].includes(u.protocol)&&!u.username&&!u.password?u.href:null}catch{return null}}
function getImg(src){if(!src)return null;if(!imgCache.has(src)){let a=new Image();a.src=src;imgCache.set(src,a)}return imgCache.get(src)}
function imageFile(file,size=128,quality=.8){
  return new Promise((resolve,reject)=>{
    if(!file)return resolve("");if(!['image/png','image/jpeg','image/webp'].includes(file.type))return reject(Error("PNG, JPG, WebP 파일을 선택해 주세요."));
    if(file.size>12*1024*1024)return reject(Error("이미지는 12MB 이하를 선택하세요."));
    const src=URL.createObjectURL(file), im=new Image();
    im.onload=()=>{const c=document.createElement('canvas');let k=Math.min(size/im.width,size/im.height,1);c.width=Math.max(1,Math.round(im.width*k));c.height=Math.max(1,Math.round(im.height*k));c.getContext('2d').drawImage(im,0,0,c.width,c.height);URL.revokeObjectURL(src);resolve(c.toDataURL('image/webp',quality))};
    im.onerror=()=>{URL.revokeObjectURL(src);reject(Error("이미지를 열 수 없습니다."))};im.src=src;
  });
}
function swatch(){
  const row=$('#avatarColors');clear(row);
  colors.forEach(c=>{let b=el('button','avatar-choice'+(c===color?' selected':''));b.type="button";b.setAttribute('aria-label',c+" 캐릭터");b.style.setProperty('--avatar',c);b.append(el('i','mini-head'),el('i','mini-body'));b.onclick=()=>{color=c;swatch()};row.append(b)});
}
swatch();
$('#avatarFile').onchange=async e=>{try{avatar=await imageFile(e.target.files[0]);$('#avatarFilename').textContent=e.target.files[0]?.name||"선택 사항";$('#clearAvatar').hidden=!avatar;errorText($('#joinError'),"")}catch(err){errorText($('#joinError'),err.message)}};
$('#clearAvatar').onclick=()=>{avatar="";$('#avatarFile').value="";$('#avatarFilename').textContent="선택 사항";$('#clearAvatar').hidden=true};
const roomQuery=new URLSearchParams(location.search).get('room');if(roomQuery&&/^\d{6}$/.test(roomQuery))$('#roomCode').value=roomQuery;
fetch('/api/status').then(r=>r.json()).then(s=>$('#headStatus').lastChild.textContent=s.open?' 수업방 운영 중':' 수업방 준비 중').catch(()=>$('#headStatus').lastChild.textContent=' 서버 연결 확인 필요');
function send(obj){if(ws&&ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify(obj))}
$('#joinForm').onsubmit=e=>{
  e.preventDefault();const name=$('#nickname').value.trim(), code=$('#roomCode').value.trim();
  if(!name||!/^\d{6}$/.test(code)){errorText($('#joinError'),"별명과 여섯 자리 입장 코드를 입력하세요.");return}
  errorText($('#joinError'),""); $('#joinButton').disabled=true;$('#joinButton').textContent="연결 중…";
  previousJoin={name,code,avatar,color};studentConnected=false;
  ws=new WebSocket((location.protocol==='https:'?'wss:':'ws:')+'//'+location.host+'/ws');
  ws.onopen=()=>send({type:'join',...previousJoin});
  ws.onmessage=e=>{let d;try{d=JSON.parse(e.data)}catch{return}handle(d)};
  ws.onerror=()=>{if(!studentConnected)resetJoin("서버에 접속할 수 없습니다. 주소와 네트워크를 확인하세요.")};
  ws.onclose=()=>{let was=studentConnected;studentConnected=false;resetJoin(was?"연결이 종료됐습니다. 다시 입장해 주세요.":$('#joinError').textContent||"입장 코드 또는 연결 상태를 확인하세요.");if(was)backToStart()};
};
function resetJoin(msg){$('#joinButton').disabled=false;$('#joinButton').innerHTML='월드 입장하기 <span>→</span>';errorText($('#joinError'),msg)}
function backToStart(){if($('#galleryDialog').open)$('#galleryDialog').close();$('#world').hidden=true;$('#landing').hidden=false;$('#teacherLink').hidden=false;keys.clear();touch.clear();$('#headStatus').lastChild.textContent=' 수업방 운영 중'}
function handle(d){
  if(d.type==="error"){resetJoin(d.message);return}
  if(d.type==="closed"){resetJoin(d.message);studentConnected=false;backToStart();return}
  if(d.type==="welcome"){
    studentConnected=true;myId=d.id;ticket=d.ticket;players=d.players||[];map=d.map||mapDefault;exh=d.exhibits||[];avatars=new Map(players.map(p=>[p.id,p.avatar||""]));interpolate.clear();
    activeZone="plaza";maze={phase:"waiting",gems:[],time:0,round:0};quiz={phase:"waiting",index:0,question:"",choices:[],time:0,total:8,round:0};myAnswer=null;allNotice="";
    $('#landing').hidden=true;$('#world').hidden=false;$('#teacherLink').hidden=true;$('#headStatus').lastChild.textContent=' 실시간 연결됨';$('#roomLabel').textContent=d.title+' · '+d.code;
    resetJoin("");lastPanelSig="";lastRankingSig="";lastScore=0;updateZone(true);renderPanel(true);updateGalleryCount();$('#worldCanvas').focus({preventScroll:true});return;
  }
  if(d.type==="joined"){avatars.set(d.player.id,d.player.avatar||"");return}
  if(d.type==="left"){avatars.delete(d.id);interpolate.delete(d.id);return}
  if(d.type==="gallery"){exh=d.exhibits;updateGalleryCount();renderPanel(true);return}
  if(d.type==="state"){
    players=d.players;maze=d.maze;quiz=d.quiz;myAnswer=d.myAnswer;
    let p=players.find(x=>x.id===myId);
    if(!p)return;
    if(p.zone!==activeZone){activeZone=p.zone;updateZone(true)}
    if(p.score>lastScore)showToast("✧ +"+(p.score-lastScore)+"점 획득!");lastScore=p.score;
    $('#myScore').textContent=p.score;$('#myName').textContent=p.name;
    $('#livePlayers').textContent=players.filter(p=>p.zone===activeZone).length+"명 탐험 중 · 전체 "+players.length+"명";
    if(d.notice!==allNotice){allNotice=d.notice;if(allNotice)showToast(allNotice)}
    renderPanel();renderRanking();
  }
}
function updateGalleryCount(){$('#galleryCount').textContent=exh.length?'· '+exh.length:''}
function updateZone(force=false){let z=zones[activeZone];$('#zoneTitle').textContent=z[0];$('#zoneDesc').textContent=z[1];$('#zoneTag').textContent=z[2];
  $$('#zoneNav button').forEach(b=>b.classList.toggle('active',b.dataset.zone===activeZone));
  lastPanelSig="";if(force)renderPanel(true);
}
function goto(zone){send({type:"zone",zone});$('#worldCanvas').focus({preventScroll:true})}
$$('#zoneNav button').forEach(b=>b.onclick=()=>goto(b.dataset.zone));
$('#leave').onclick=()=>{studentConnected=false;if(ws)ws.close();backToStart();resetJoin("")};
$('#emotes').onclick=e=>{const b=e.target.closest('[data-emote]');if(b)send({type:"emote",emote:b.dataset.emote})};
$('#expandMap').onclick=()=>{let w=$('.world-panel');if(!document.fullscreenElement){w.requestFullscreen?.().catch(()=>showToast("이 브라우저는 전체 화면을 지원하지 않습니다."))}else document.exitFullscreen?.()};
let lastPanelZone="";
function renderPanel(force=false){
  let sig=JSON.stringify([activeZone,activeZone==='maze'?[maze.phase,maze.time,maze.gems.length,maze.round]:activeZone==='quiz'?[quiz,myAnswer]:activeZone==='gallery'?exh.map(e=>e.id):[]]);
  if(!force&&sig===lastPanelSig)return;lastPanelSig=sig;
  let p=$('#zonePanel');clear(p);const heading=el('div','panel-heading');heading.append(el('h3','',zones[activeZone][0]),el('span','micro',zones[activeZone][2]));p.append(heading);
  if(activeZone==='plaza'){
    p.append(el('p','','마음에 드는 포털을 골라 다른 공간으로 이동하세요.'));
    const list=el('div','zone-card-list');['gallery','maze','quiz'].forEach(z=>{const b=el('button','zone-short');b.type='button';b.append(el('span','portal-icon '+z,icons[z]));let t=el('span');t.append(el('b','',zones[z][0]),el('small','',z==='gallery'?'내 친구의 작품을 만나기':z==='maze'?'100초 동안 크리스탈 수집':'8문제 실시간 선택'));b.append(t);b.onclick=()=>goto(z);list.append(b)});p.append(list);
  }else if(activeZone==='gallery'){
    p.append(el('p','','작품을 누르면 설명, 대표 이미지, 실제 웹 서비스를 볼 수 있어요.'));
    if(exh.length===0)p.append(el('div','empty','아직 등록된 작품이 없어요. 강사님이 곧 추가할 거예요.'));
    else{exh.slice(0,5).forEach(e=>{const b=el('button','gallery-mini');appendThumb(b,e);b.append(el('span','',e.title));b.onclick=()=>showExhibit(e);p.append(b)});let b=actionButton('모든 작품 보기 ('+exh.length+')',showGallery,'subbutton');b.style.marginTop="12px";p.append(b)}
  }else if(activeZone==='maze'){
    p.append(el('p','',maze.phase==='waiting'?'강사님이 게임을 시작할 때까지 기다려 주세요.':maze.phase==='playing'?'미로의 반짝이는 크리스탈에 다가가면 자동 수집됩니다.':'이번 라운드가 끝났어요. 다음 라운드나 다른 공간에 도전해 보세요.'));
    for(let [a,b] of [['남은 시간',maze.time+'초'],['남은 크리스탈',maze.gems.length+'개'],['수집 점수',((players.find(x=>x.id===myId)||{}).maze||0)+'점']]){
      let r=el('div','statline');r.append(el('span','',a),el('b','',b));p.append(r)
    }
    p.append(actionButton('광장으로 돌아가기',()=>goto('plaza')));
  }else{
    if(quiz.phase==='waiting'||quiz.phase==='finished'){p.append(el('p','',quiz.phase==='waiting'?'강사님이 시작하면 모든 친구에게 문제가 표시됩니다.':'퀴즈가 끝났어요! 순위를 확인하고 다른 공간도 탐험해 보세요.'));p.append(actionButton('광장으로 돌아가기',()=>goto('plaza')));return}
    const status=el('div','statline');status.append(el('span','',`${quiz.index+1} / ${quiz.total} 문제`),el('b','',quiz.time+'초'));p.append(status,el('p','question',quiz.question));
    quiz.choices.forEach((s,i)=>{let b=el('button','quiz-option'+(myAnswer===i?' picked':'')+(quiz.phase==='reveal'&&quiz.correct===i?' correct':''),String.fromCharCode(65+i)+'. '+s);b.disabled=quiz.phase!=='asking'||myAnswer!==null&&myAnswer!==undefined;b.onclick=()=>send({type:'answer',answer:i});p.append(b)});
    if(quiz.phase==='reveal')p.append(el('p','',quiz.explanation));else if(myAnswer!==null&&myAnswer!==undefined)p.append(el('p','','✓ 답을 선택했습니다. 결과를 기다려 주세요.'));
  }
}
function renderRanking(){
  let sorted=[...players].sort((a,b)=>b.score-a.score||a.name.localeCompare(b.name));
  let top=sorted.slice(0,8);let mine=sorted.find(p=>p.id===myId);if(mine&&!top.some(x=>x.id===myId))top.push(mine);
  const sig=JSON.stringify(top.map(p=>[p.id,p.score,p.name]));if(sig===lastRankingSig)return;lastRankingSig=sig;
  let r=$('#ranking');clear(r);if(!top.length)r.append(el('div','empty','아직 학생이 없어요.'));
  top.forEach(p=>{const row=el('div','rank-row'+(p.id===myId?' me':''));let dot=el('span','avatar-dot');dot.style.backgroundColor=p.color;row.append(el('span','',String(sorted.indexOf(p)+1).padStart(2,'0')),dot,el('span','rname',p.name),el('b','',p.score));r.append(row)})
}
function appendThumb(parent,e){
  if(e.image){const img=el('img');img.src=e.image;img.alt="";parent.append(img)}else parent.append(el('div','mini-placeholder','▦'))
}
function showGallery(){const dlg=$('#galleryDialog'),body=$('#modalBody');$('#modalTitle').textContent='우리 반 작품 전시관';clear(body);
  let grid=el('div','exhibit-grid');if(!exh.length)body.append(el('div','empty','강사님이 작품을 등록하면 여기 표시됩니다.'));
  exh.forEach(e=>{let b=el('button','exhibit-card');appendThumb(b,e);b.append(el('div','',e.title));b.onclick=()=>showExhibit(e);grid.append(b)});body.append(grid);if(!dlg.open)dlg.showModal()}
function showExhibit(e){const dlg=$('#galleryDialog'),body=$('#modalBody');$('#modalTitle').textContent=e.title;clear(body);body.append(actionButton('← 전체 작품 보기',showGallery,'backlink'));if(e.image){let i=el('img','exhibit-hero');i.src=e.image;i.alt=e.title+' 대표 이미지';body.append(i)}if(e.desc)body.append(el('p','',e.desc));let row=el('div','button-row');const url=safeURL(e.link);
  if(url){let a=el('a','subbutton','웹 서비스 새 창에서 열기 ↗');a.href=url;a.target='_blank';a.rel='noopener noreferrer';row.append(a)}
  if(e.hasHtml){let b=actionButton('▶ HTML 체험 시작',()=>{if(body.querySelector('iframe'))return;let f=el('iframe','preview-frame');f.setAttribute('sandbox','allow-scripts');f.title=e.title+' 실행 화면';f.src='/exhibit/'+encodeURIComponent(e.id)+'?ticket='+encodeURIComponent(ticket);body.append(el('p','','독립된 체험 화면입니다. 외부 API나 네트워크, 카메라가 필요한 기능은 제한될 수 있습니다.'),f);b.disabled=true});row.append(b)}
  if(!url&&!e.hasHtml)body.append(el('p','','이 작품은 소개 전시로 등록되어 있습니다.'));body.append(row);if(!dlg.open)dlg.showModal()}
$('#modalClose').onclick=()=>$('#galleryDialog').close();$('#galleryDialog').addEventListener('close',()=>{clear($('#modalBody'));if(studentConnected)$('#worldCanvas').focus({preventScroll:true})});
let keys=new Set(),touch=new Set(),lastMovement="",lastMoveTime=0;const actionableKeys=["arrowup","arrowdown","arrowleft","arrowright","w","a","s","d"];
window.addEventListener('keydown',e=>{if(!studentConnected||$('#galleryDialog').open||['INPUT','TEXTAREA','BUTTON'].includes(document.activeElement?.tagName)&&e.key!=="Escape")return;const k=e.key.toLowerCase();if(actionableKeys.includes(k)){e.preventDefault();keys.add(k)}if(k==='e'){e.preventDefault();interact()}});
window.addEventListener('keyup',e=>keys.delete(e.key.toLowerCase()));window.addEventListener('blur',()=>{keys.clear();touch.clear();send({type:'move',dx:0,dy:0})});
function interact(){if(activeZone==='gallery'){showGallery();return}send({type:'interact'})}
$$('.touch-controls [data-move]').forEach(b=>{b.addEventListener('pointerdown',e=>{e.preventDefault();b.setPointerCapture(e.pointerId);touch.add(b.dataset.move);b.classList.add('held')});['pointerup','pointercancel','lostpointercapture'].forEach(k=>b.addEventListener(k,()=>{touch.delete(b.dataset.move);b.classList.remove('held')}))});
$('.touch-controls [data-interact]').onclick=interact;
setInterval(()=>{if(!studentConnected)return;let xx=(keys.has('arrowright')||keys.has('d')||touch.has('right')?1:0)-(keys.has('arrowleft')||keys.has('a')||touch.has('left')?1:0);let yy=(keys.has('arrowdown')||keys.has('s')||touch.has('down')?1:0)-(keys.has('arrowup')||keys.has('w')||touch.has('up')?1:0);
 if($('#galleryDialog').open)xx=yy=0;
 const dx=(xx+yy)*.7071,dy=(yy-xx)*.7071,sig=dx+','+dy;if(sig!==lastMovement||Date.now()-lastMoveTime>450){send({type:'move',dx,dy});lastMovement=sig;lastMoveTime=Date.now()}
},80);

// Isometric tile world: original geometry and block avatars, no external media or game assets.
function shade(hex, d){let c=hex.startsWith('#')?hex.slice(1):'889999';if(c.length===3)c=c.split('').map(x=>x+x).join('');const n=parseInt(c,16);return 'rgb('+[16,8,0].map(s=>Math.max(0,Math.min(255,((n>>s)&255)+d))).join(',')+')'}
let pointerObjects=[];
function drawScene(canvas,zone,pp,hero=false){
 if(canvas.hidden||!canvas.clientWidth)return;
 const w=canvas.clientWidth,h=canvas.clientHeight,dpr=Math.min(window.devicePixelRatio||1,2);
 if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr)}
 const c=canvas.getContext('2d');c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,w,h);
 const m=hero?mapDefault:map, W=m.w,H=m.h, tw=Math.min((w-26)/((W+H)/2),(h-55)/((W+H)*.24)),th=tw*.48,zh=tw*.56;
 const ox=(w-(W-H)*tw/2)/2, oy=(h-(W+H)*th/2)/2+6;
 function p(x,y,z=0){return [ox+(x-y)*tw/2,oy+(x+y)*th/2-z*zh]}
 function poly(points,col,stroke){c.beginPath();points.forEach((a,i)=>i?c.lineTo(...a):c.moveTo(...a));c.closePath();c.fillStyle=col;c.fill();if(stroke){c.strokeStyle=stroke;c.lineWidth=.7;c.stroke()}}
 function tile(x,y,a,b,col,stroke){poly([p(x,y),p(x+a,y),p(x+a,y+b),p(x,y+b)],col,stroke)}
 function block(x,y,a,b,z0,z1,col){
  let A=p(x,y,z1),B=p(x+a,y,z1),C=p(x+a,y+b,z1),D=p(x,y+b,z1);
  poly([B,C,p(x+a,y+b,z0),p(x+a,y,z0)],shade(col,-49));
  poly([D,C,p(x+a,y+b,z0),p(x,y+b,z0)],shade(col,-25));
  poly([A,B,C,D],shade(col,11),'#00000017');
 }
 function ellipse(x,y,rx,ry,col){let pt=p(x,y);c.beginPath();c.ellipse(pt[0],pt[1],rx,ry,0,0,Math.PI*2);c.fillStyle=col;c.fill()}
 function label(x,y,z,text,fg='#e8f3ef',bg='#182b32df',font=11){
    let pt=p(x,y,z);c.font=`700 ${Math.max(8,Math.min(font,tw*.5))}px system-ui,sans-serif`;let ww=c.measureText(text).width+12,hh=Math.max(15,tw*.55);
    c.fillStyle=bg;c.beginPath();c.roundRect(pt[0]-ww/2,pt[1]-hh/2,ww,hh,5);c.fill();c.fillStyle=fg;c.textAlign="center";c.textBaseline="middle";c.fillText(text,pt[0],pt[1]);
 }
 const ground=zone==='gallery'?['#6b7483','#737c89']:zone==='maze'?['#466656','#4b705d']:zone==='quiz'?['#4e6975','#536f7a']:['#577b67','#5b816a'];
 // Floating stage, tiled surface, and visible edge extrusion.
 poly([p(0,H),p(W,H),p(W,H,-.7),p(0,H,-.7)],'#223d36');
 poly([p(W,0),p(W,H),p(W,H,-.7),p(W,0,-.7)],'#17312d');
 for(let x=0;x<W;x++)for(let y=0;y<H;y++){
   let col=ground[(x+y)%2];if(zone==='plaza'&&(x>=10&&x<=13||y>=7&&y<=8))col=(x+y)%2?'#91a28c':'#9aa996';
   if(zone==='gallery'&&y>=7&&y<=8)col=(x+y)%2?'#b4b5b5':'#a7a9ac';
   tile(x,y,1,1,col,'#ffffff0b');
 }
 let items=[];function qitem(x,y,fn){items.push({key:x+y,fn})};
 if(zone==='plaza'){
   // Decorative original block garden.
   [[1.8,2],[22,2],[1.7,13.8],[22,13.6],[7,1.3],[17,1.5]].forEach(([x,y])=>qitem(x,y,()=>{block(x-.16,y-.16,.32,.32,0,.8,'#8c7055');block(x-.63,y-.63,1.26,1.26,.7,1.65,'#4ca87c');block(x-.42,y-.42,.84,.84,1.65,2.05,'#79c49a')}));
   [[3,8],[20,8],[8,12],[16,12]].forEach(([x,y])=>{qitem(x,y,()=>{block(x-.45,y-.35,.9,.7,0,.28,'#b49868');block(x-.4,y-.3,.8,.6,.28,.46,'#5f9469');block(x-.22,y-.22,.44,.44,.46,.8,'#e8b783')})});
   for(let [z,xy] of Object.entries(m.portals)){
     let [x,y]=xy,co=z==='gallery'?'#9385d5':z==='maze'?'#dbb66b':'#5ab9c7', name=z==='gallery'?'전시관':z==='maze'?'보물 미로':'퀴즈 아레나';
     tile(x-1.5,y-1.2,3,2.4,shade(co,5),'#ffffff50');
     qitem(x,y,()=>{block(x-1.23,y-.52,.48,.82,0,2,co);block(x+.75,y-.52,.48,.82,0,2,co);block(x-1.23,y-.52,2.46,.82,2,2.38,co);block(x-.74,y-.36,1.49,.18,.08,1.9,shade(co,-20));let a=p(x,y,1.2);c.font=`bold ${tw*.65}px sans-serif`;c.textAlign='center';c.textBaseline='middle';c.fillStyle='#fff';c.fillText(icons[z],a[0],a[1]);label(x,y,2.85,name,'#fff',shade(co,-65),13);if(!hero)pointerObjects.push({x:a[0],y:a[1],r:tw*1.25,action:()=>goto(z)})})
   }
   qitem(12,8,()=>{block(11.5,7.5,1,1,0,.34,'#7da39d');block(11.75,7.75,.5,.5,.34,.92,'#96d8cb');block(11.9,7.9,.2,.2,.92,1.15,'#c3fae7')})
 }else if(zone==='gallery'){
   for(let [i,xy] of m.booths.entries()){
      let [x,y]=xy,e=exh[i],co=colors[i%colors.length];
      tile(x-1.9,y-1.35,3.8,2.7,shade(co,-35),'#fff5');
      qitem(x,y,()=>{block(x-1.6,y-.6,3.2,1.35,0,.38,'#a2a6ae');block(x-1.45,y-.55,2.9,.32,.38,2.1,co);
        let a=p(x-.88,y-.19,1.95),b=p(x+.88,y-.19,.65);c.fillStyle='#d8e6ed';c.fillRect(Math.min(a[0],b[0]),a[1],Math.max(18,b[0]-a[0]),Math.max(18,b[1]-a[1]));let im=e&&getImg(e.image);if(im&&im.complete&&im.naturalWidth)c.drawImage(im,a[0],a[1],Math.max(18,b[0]-a[0]),Math.max(18,b[1]-a[1]));label(x,y,2.53,e?e.title.slice(0,10):'전시 부스 '+(i+1),'#fff','#203340ee',12);
        let pt=p(x,y,1.1);pointerObjects.push({x:pt[0],y:pt[1],r:tw*1.5,action:()=>e?showExhibit(e):showGallery()})
      })
   }
 }else if(zone==='maze'){
   m.walls.forEach(([x,y,a,b])=>qitem(x+a*.6,y+b*.6,()=>block(x,y,a,b,0,1.0,'#749584')));
   for(let g of maze.gems||[]){let [id,x,y]=g;qitem(x,y,()=>{ellipse(x,y,tw*.24,th*.2,'#112b2866');let a=p(x,y,.72),b=p(x+.29,y,.38),c2=p(x,y,.13),d=p(x-.29,y,.38);poly([a,b,c2,d],'#fbd87c','#fff5');poly([a,b,c2],'#d69a42');})}
   label(1.3,1.2,1,'START','#fff','#234836cc');
 }else if(zone==='quiz'){
   const pc=['#b66773','#639cca','#7cb881','#a58ad7'];
   m.pads.forEach(([x,y],i)=>{tile(x-2.3,y-1.65,4.6,3.3,shade(pc[i],-9),'#fff6');qitem(x,y,()=>{let a=p(x,y,.08);c.font='900 '+Math.max(18,tw*1.3)+'px sans-serif';c.fillStyle='#f0f8f3';c.textAlign='center';c.textBaseline='middle';c.fillText(String.fromCharCode(65+i),a[0],a[1]);label(x,y,1.55,'선택 '+String.fromCharCode(65+i),'#fff',shade(pc[i],-55),12);pointerObjects.push({x:a[0],y:a[1],r:tw*1.55,action:()=>send({type:'answer',answer:i})})})});
   qitem(12,1.5,()=>{block(9.5,1,5,1,0,1.8,'#263e59');label(12,1.5,2.25,'QUIZ ARENA','#b6f2ff','#1c333cee',13)})
 }
 for(const person of pp){
   let target=person, it=hero?target:interpolate.get(person.id);
   if(!hero){if(!it||it.zone!==person.zone){it={x:person.x,y:person.y,zone:person.zone};interpolate.set(person.id,it)}it.x+=(person.x-it.x)*.28;it.y+=(person.y-it.y)*.28;target={...person,x:it.x,y:it.y}}
   const x=target.x,y=target.y;
   qitem(x,y,()=>{const moving=hero?false:Math.hypot(person.x-target.x,person.y-target.y)>.03;let bob=moving?Math.sin(performance.now()/85)*.055:0;
      ellipse(x,y,tw*.34,th*.23,'#10231d6b');
      if(!hero&&person.id===myId){let pt=p(x,y);c.strokeStyle='#ccffb5';c.lineWidth=2;c.beginPath();c.ellipse(pt[0],pt[1],tw*.43,th*.33,0,0,Math.PI*2);c.stroke()}
      block(x-.27,y-.26,.25,.35,0,.42,'#424d60');block(x+.035,y-.26,.25,.35,0,.42,'#424d60');
      block(x-.35,y-.29,.7,.57,.39+bob,.98+bob,person.color);
      block(x-.43,y-.18,.13,.44,.42+bob,.85+bob,shade(person.color,-15));
      block(x+.32,y-.18,.13,.44,.42+bob,.85+bob,shade(person.color,-15));
      block(x-.32,y-.3,.64,.58,.98+bob,1.52+bob,'#e8c09f');
      block(x-.35,y-.31,.7,.61,1.45+bob,1.6+bob,'#514a59');
      let head=p(x,y,1.19+bob),src=hero?null:avatars.get(person.id),im=getImg(src),s=tw*.36;
      if(im&&im.complete&&im.naturalWidth){c.save();c.beginPath();c.roundRect(head[0]-s/2,head[1]-s/2,s,s,2);c.clip();c.drawImage(im,head[0]-s/2,head[1]-s/2,s,s);c.restore()}
      else{c.fillStyle='#26323b';c.fillRect(head[0]-tw*.14,head[1]-tw*.01,tw*.065,tw*.08);c.fillRect(head[0]+tw*.055,head[1]-tw*.01,tw*.065,tw*.08)}
      label(x,y,2.02,person.name,(!hero&&person.id===myId)?'#dcffc8':'#fff',(!hero&&person.id===myId)?'#2f6348ee':'#1c333bdc',12);
      if(person.emote){let a=p(x,y,2.75);c.font='22px sans-serif';c.textAlign='center';c.fillText(person.emote,a[0],a[1])}
   });
 }
 items.sort((a,b)=>a.key-b.key).forEach(v=>v.fn());
}
const worldCanvas=$('#worldCanvas'),heroCanvas=$('#heroCanvas');
function animate(){
 try{
 if(studentConnected&&!$('#world').hidden){pointerObjects=[];drawScene(worldCanvas,activeZone,players.filter(p=>p.zone===activeZone),false)}
 else if(!$('#landing').hidden){drawScene(heroCanvas,'plaza',heroPlayers,true)}
 }catch(e){console.warn(e)}
 requestAnimationFrame(animate)
}
requestAnimationFrame(animate);
worldCanvas.addEventListener('click',e=>{const r=worldCanvas.getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top;let near=pointerObjects.map(o=>({...o,d:Math.hypot(o.x-x,o.y-y)})).filter(o=>o.d<o.r).sort((a,b)=>a.d-b.d)[0];if(near)near.action();worldCanvas.focus({preventScroll:true})});

// Instructor dashboard
let token=sessionStorage.getItem("worldAdmin")||"",adminData=null,adminCode="",qrObject="",adminRosterSig="",adminExhibitSig="",adminTimer=null;
async function api(path,opts={}){const h={...(opts.headers||{}),Authorization:'Bearer '+token};if(opts.body)h['Content-Type']='application/json';let r=await fetch(path,{...opts,headers:h});if(r.status===401){token="";sessionStorage.removeItem("worldAdmin");showAdminLogin();throw Error("다시 로그인해 주세요.")}if(!r.ok){let j=await r.json().catch(()=>({}));throw Error(j.error||"요청을 처리하지 못했습니다.")}return r}
async function jsonApi(path,opts){return (await api(path,opts)).json()}
function adminToast(text){let t=$('#adminToast');t.textContent=text;t.hidden=false;clearTimeout(t._timer);t._timer=setTimeout(()=>t.hidden=true,3500)}
function showAdminLogin(){$('#adminLogin').hidden=false;$('#dashboard').hidden=true;clearInterval(adminTimer);adminTimer=null}
function openDashboard(){$('#adminLogin').hidden=true;$('#dashboard').hidden=false;refreshAdmin();if(adminTimer)clearInterval(adminTimer);adminTimer=setInterval(refreshAdmin,1800)}
$('#adminLoginForm').onsubmit=async e=>{e.preventDefault();errorText($('#loginError'),"");try{let r=await fetch('/api/admin/login',{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({password:$('#password').value})}),d=await r.json();if(!r.ok)throw Error(d.error);token=d.token;sessionStorage.setItem("worldAdmin",token);$('#password').value="";openDashboard()}catch(err){errorText($('#loginError'),err.message)}};
$('#logout').onclick=()=>{token="";sessionStorage.removeItem("worldAdmin");showAdminLogin()};
async function refreshAdmin(){if(!token)return;try{let d=await jsonApi('/api/admin/state');renderAdmin(d)}catch(err){if(token)adminToast(err.message)}}
let joinLink="";
async function renderAdmin(d){
 adminData=d;$('#roomOpen').textContent=d.open?"입장 열림":"입장 닫힘";$('#adminRoomTitle').textContent=d.title;$('#roomBigCode').textContent=d.code;$('#toggleRoom').textContent=d.open?"입장 닫기":"입장 열기";$('#rosterCount').textContent=d.count+" / "+d.max+"명";$('#exhibitTotal').textContent=d.exhibits.length+"개";
 let phase={waiting:'대기 중',playing:'진행 중',finished:'종료',asking:'응답 중',reveal:'정답 공개'};
 $('#mazeAdminState').textContent=phase[d.maze.phase]+' · '+d.maze.time+'초 · 남은 보물 '+d.maze.gems.length+'개';
 $('#quizAdminState').textContent=phase[d.quiz.phase]+' · '+(d.quiz.index+1)+'/'+d.quiz.total+' · '+d.quiz.time+'초';
 $('#adminQuizDetail').textContent=(d.quiz.phase==='asking'||d.quiz.phase==='reveal')?d.quiz.question+" / 응답 "+d.quiz.responses+"명 / 정답: "+String.fromCharCode(65+d.quiz.correct):"8문제 · 22초 선택 · 자동 진행";
 if(adminCode!==d.code){
  adminCode=d.code;joinLink=location.origin+'/?room='+d.code;$('#joinUrl').textContent=joinLink;
  try{let r=await api('/api/admin/qr',{method:'POST',body:JSON.stringify({url:joinLink})});let blob=await r.blob();if(qrObject)URL.revokeObjectURL(qrObject);qrObject=URL.createObjectURL(blob);$('#qrImage').src=qrObject}catch(e){adminToast(e.message)}
 }
 const rs=JSON.stringify(d.players.map(p=>[p.id,p.name,p.zone,p.score]));if(adminRosterSig!==rs){adminRosterSig=rs;let r=$('#roster');clear(r);if(!d.players.length)r.append(el('div','empty','학생이 입장하면 여기 나타납니다.'));
  d.players.forEach(p=>{let row=el('div','roster-row');let dot=el('span','avatar-dot');dot.style.backgroundColor=p.color;
    row.append(dot,el('strong','',p.name),el('span','roster-zone',zones[p.zone][0]),el('b','',p.score),actionButton('퇴장',()=>{if(confirm(p.name+' 학생의 접속을 종료할까요?'))adminAction('kick',{id:p.id})},''));
    r.append(row)})}
 const es=JSON.stringify(d.exhibits.map(e=>e.id));if(es!==adminExhibitSig){adminExhibitSig=es;let r=$('#adminExhibits');clear(r);if(!d.exhibits.length)r.append(el('div','empty','등록된 작품이 아직 없습니다.'));
   d.exhibits.forEach(e=>{let v=el('div','admin-exhibit');appendThumb(v,e);let t=el('div');t.append(el('strong','',e.title),el('small','tiny',[e.link?'웹 링크':'',e.hasHtml?'HTML 실행':''].filter(Boolean).join(' · ')||'소개 전시'));v.append(t,actionButton('삭제',async()=>{if(confirm(e.title+' 작품을 제거할까요?')){try{await jsonApi('/api/admin/exhibit/'+e.id,{method:'DELETE'});refreshAdmin();adminToast('작품을 제거했습니다.')}catch(err){adminToast(err.message)}}},'subbutton danger'));r.append(v)})}
}
async function adminAction(action,more={}){try{let d=await jsonApi('/api/admin/action',{method:'POST',body:JSON.stringify({action,...more})});renderAdmin(d);adminToast('설정이 적용되었습니다.')}catch(e){adminToast(e.message)}}
$$('[data-action]').forEach(b=>{b.onclick=()=>adminAction(b.dataset.action)});
$('#newRoom').onclick=()=>{if(!confirm("현재 학생 연결과 전시 작품, 게임 기록을 모두 초기화합니다. 백업 후 진행해 주세요."))return;let title=prompt("새 수업방 이름",adminData?.title||"AI 콘텐츠 월드");if(title!==null)adminAction("new",{title})};
$('#copyLink').onclick=async()=>{try{await navigator.clipboard.writeText(joinLink);$('#copyFeedback').textContent="링크를 복사했습니다."}catch{prompt("이 주소를 복사해 주세요.",joinLink)}};
$('#noticeForm').onsubmit=e=>{e.preventDefault();adminAction('notice',{message:$('#notice').value})};
$('#exhibitForm').onsubmit=async e=>{e.preventDefault();const btn=e.submitter;btn.disabled=true;errorText($('#exhibitError'),"");try{
 const f=$('#exhibitHtml').files[0];if(f&&f.size>1_500_000)throw Error("HTML은 1.5MB 이하여야 합니다.");
 const img=await imageFile($('#exhibitImage').files[0],600,.80),html=f?await f.text():"";
 await jsonApi('/api/admin/exhibit',{method:'POST',body:JSON.stringify({title:$('#exhibitTitle').value,desc:$('#exhibitDesc').value,link:$('#exhibitLink').value,image:img,html})});
 e.target.reset();adminToast("전시관에 작품을 등록했습니다.");refreshAdmin()
 }catch(err){errorText($('#exhibitError'),err.message)}finally{btn.disabled=false}};
$('#backup').onclick=async()=>{try{let r=await api('/api/admin/backup'),blob=await r.blob(),src=URL.createObjectURL(blob),a=el('a');a.href=src;a.download='class-exhibits-backup.json';a.click();setTimeout(()=>URL.revokeObjectURL(src),2000);adminToast('전시 작품 백업을 다운로드합니다.')}catch(err){adminToast(err.message)}};
$('#restoreFile').onchange=async e=>{if(!e.target.files[0])return;try{if(e.target.files[0].size>34*1024*1024)throw Error("백업 파일 크기를 확인해 주세요.");let d=JSON.parse(await e.target.files[0].text());if(confirm("현재 전시 작품을 백업 파일의 작품으로 교체합니다.")){await jsonApi('/api/admin/restore',{method:'POST',body:JSON.stringify(d)});refreshAdmin();adminToast("전시 작품을 복원했습니다.")}}catch(err){adminToast(err.message)}finally{e.target.value=""}};
if(location.pathname==='/admin'){$('#landing').hidden=true;$('#admin').hidden=false;$('#teacherLink').textContent="학생 화면 ↗";$('#teacherLink').href="/";$('#headStatus').hidden=true;if(token)openDashboard();else showAdminLogin()}
