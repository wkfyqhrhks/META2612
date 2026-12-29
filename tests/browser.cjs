const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const base=process.env.TEST_BASE_URL||'http://127.0.0.1:8767', out=process.env.SCREENSHOT_DIR||'test-screenshots';fs.mkdirSync(out,{recursive:true});
 const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--no-sandbox','--disable-dev-shm-usage']});
 const errors=[]; const teacher=await browser.newPage({viewport:{width:1366,height:850}});const s1=await browser.newPage({viewport:{width:1366,height:850}}), s2=await browser.newPage({viewport:{width:1280,height:800}});
 for(const p of [teacher,s1,s2])p.on('pageerror',e=>errors.push(e.message));
 await teacher.goto(base+'/admin');await teacher.locator('#password').fill(process.env.TEST_ADMIN_PASSWORD||'test-only-password');await teacher.locator('#adminLoginForm button').click();
 await teacher.locator('#dashboard').waitFor({state:'visible'});await teacher.waitForFunction(()=>/^\d{6}$/.test(document.querySelector('#roomBigCode').textContent));
 const code=await teacher.locator('#roomBigCode').textContent();
 await teacher.locator('#qrImage').evaluate(i=>new Promise((r,j)=>{if(i.complete&&i.naturalWidth)return r();i.onload=r;i.onerror=j}));
 await teacher.locator('#exhibitTitle').fill('나만의 취향 연구소');
 await teacher.locator('#exhibitDesc').fill('관심 분야와 분위기를 선택해서 추천을 받는 작은 창작 서비스.');
 await teacher.locator('#exhibitHtml').setInputFiles({name:'test.html',mimeType:'text/html',buffer:Buffer.from('<!doctype html><html><body><button id="go" onclick="this.textContent=\'완료!\'">테스트</button></body></html>')});
 await teacher.locator('#exhibitForm button.primary').click();await teacher.locator('#adminExhibits strong').waitFor();
 await s1.goto(base+'/?room='+code);await s1.waitForTimeout(600);await s1.screenshot({path:out+'/01-entry.png',fullPage:true});
 async function join(p,name){await p.locator('#nickname').fill(name);await p.locator('#joinButton').click();await p.locator('#world').waitFor({state:'visible'});await p.waitForFunction(()=>document.querySelector('#livePlayers').textContent.includes('탐험 중'))}
 await join(s1,'루나');
 await s2.goto(base+'/?room='+code);await join(s2,'별빛');
 await s1.waitForFunction(()=>document.querySelector('#livePlayers').textContent.includes('전체 2명'));
 await s1.screenshot({path:out+'/02-plaza.png',fullPage:true});
 await s1.locator('#zoneNav [data-zone=gallery]').click();await s1.waitForFunction(()=>document.querySelector('#zoneTitle').textContent==='창작 전시관');
 await s1.locator('#zonePanel .gallery-mini').click();await s1.locator('#modalBody').getByText('HTML 체험 시작').click();
 const frame=s1.frameLocator('.preview-frame');
 await frame.locator('#go').click();assert.equal(await frame.locator('#go').textContent(),'완료!');
 await s1.screenshot({path:out+'/03-gallery.png',fullPage:true});await s1.locator('#modalClose').click();
 await teacher.locator('[data-action=maze]').click();
 await s1.locator('#zoneNav [data-zone=maze]').click();await s1.waitForFunction(()=>document.querySelector('#zoneTitle').textContent==='크리스탈 미로');await s1.waitForTimeout(700);await s1.screenshot({path:out+'/04-maze.png',fullPage:true});
 await teacher.locator('[data-action=quiz]').click();await s2.locator('#zoneNav [data-zone=quiz]').click();await s2.waitForFunction(()=>document.querySelector('#zoneTitle').textContent==='퀴즈 아레나');await s2.locator('.quiz-option').first().click();await s2.waitForFunction(()=>!!document.querySelector('.quiz-option.picked'));await s2.screenshot({path:out+'/05-quiz.png',fullPage:true});
 await teacher.locator('[data-action=quiz_next]').click();await s2.waitForFunction(()=>!!document.querySelector('.quiz-option.correct'));
 await teacher.waitForFunction(()=>document.querySelector('#rosterCount').textContent.includes('2 /'));
 await teacher.screenshot({path:out+'/06-admin.png',fullPage:true});
 assert.deepEqual(errors,[]);
 await s1.locator('#leave').click();await s1.locator('#landing').waitFor({state:'visible'});await browser.close();
 console.log('PASS: admin login, QR, two browser clients, zone navigation, gallery iframe button, maze, quiz, class status, exit');
})().catch(e=>{console.error(e);process.exit(1)})
