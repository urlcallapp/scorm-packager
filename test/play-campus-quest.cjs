// Plays a packaged Campus Quest course in a SCORM 1.2 mock and checks that completion is reported.
// Usage: node test/play-campus-quest.cjs <packaged-scorm.zip>
// It drives this game's own UI (canvas guests, dialogue choices, exit hotspot), so it is a test of one game,
// not of the packager. The generic behaviour lives in test/e2e.cjs and test/fixture/stages.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {execFileSync,spawn}=require('node:child_process');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const zip=path.resolve(process.argv[2]||'');
if(!fs.existsSync(zip))throw Error('pass a packaged SCORM zip: node test/play-campus-quest.cjs <zip>');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'play-'));
fs.mkdirSync(path.join(tmp,'course'));
execFileSync('unzip',['-q','-o',zip,'-d',path.join(tmp,'course')]);
const port=Number(process.env.PORT||17691), origin=`http://127.0.0.1:${port}`;
const harness=`<!doctype html><title>SCORM mock</title><script>
window.state={};window.log=[];let init=false;
window.API={LMSInitialize(v){log.push(['initialize',v]);if(init)return 'false';init=true;return 'true';},LMSGetValue(k){log.push(['get',k]);return init?(state[k]||''):'';},LMSSetValue(k,v){log.push(['set',k,v]);if(!init)return 'false';state[k]=v;return 'true';},LMSCommit(v){log.push(['commit',v]);return init?'true':'false';},LMSFinish(v){log.push(['finish',v]);if(!init)return 'false';init=false;return 'true';}};
</script><body><script>
const f=document.createElement('iframe');f.id='sco';f.style='width:100%;height:96vh;border:0';f.src='/course/scorm-wrapper/index.html';document.body.append(f);
</script></body>`;
fs.writeFileSync(path.join(tmp,'mock.html'),harness);
const srv=spawn('python3',['-m','http.server',String(port),'--bind','127.0.0.1','--directory',tmp],{stdio:'ignore'});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
  await sleep(600);
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined,args:['--no-sandbox']});
  const page=await browser.newPage({viewport:{width:1280,height:900}});
  const errors=[];page.on('pageerror',e=>errors.push(String(e)));
  await page.goto(origin+'/mock.html');
  const status=()=>page.evaluate(()=>window.state['cmi.core.lesson_status']||'');
  let course=null;
  for(let i=0;i<80&&!course;i++){course=page.frames().find(f=>f.url().includes('campus_quest_full_html.html'));if(!course)await sleep(250);}
  if(!course)throw Error('the course frame did not start');
  await course.locator('#gameCanvas').waitFor();
  assert.equal(await status(),'incomplete');
  const stages=await course.evaluate(()=>STAGES_META.filter(s=>s.available).map(s=>s.num));
  for(const num of stages){
    await course.evaluate(n=>switchStage(n,false),num);
    for(const {id} of await course.evaluate(()=>stageData[currentStageNum].guests.map(g=>({id:g.id})))){
      const point=await course.evaluate(guestId=>{const g=stageData[currentStageNum].guests.find(x=>x.id===guestId);const p=toScreen(g.x,g.y);return {x:p.x,y:p.y-getGuestHeight(g.y)*0.45};},id);
      await course.locator('#gameCanvas').click({position:point});
      await course.locator('#dialogue-modal:not(.hidden)').waitFor({timeout:15000});
      for(let step=0;step<4;step++){
        const info=await course.evaluate(guestId=>{const g=stageData[currentStageNum].guests.find(x=>x.id===guestId);const q=document.getElementById('dlg-question').textContent;const set=(g.step2&&g.step2.question===q)?g.step2.choices:g.choices;return {text:set.find(c=>c.correct).text,resolved:g.resolved};},id);
        if(info.resolved)break;
        await course.locator('#dlg-choices button',{hasText:info.text}).first().click();
        await sleep(1300);
      }
      assert.equal(await course.evaluate(guestId=>stageData[currentStageNum].guests.find(x=>x.id===guestId).resolved,id),true,`guest ${id} was not resolved`);
      await course.evaluate(()=>document.getElementById('dlg-close').click());
      await sleep(250);
    }
    const exit=await course.evaluate(()=>{const st=stageData[currentStageNum];const p=toScreen(st.exitHotspot.x,st.exitHotspot.y);return {x:p.x,y:p.y};});
    await course.locator('#gameCanvas').click({position:exit});
    await course.locator('#victory-modal:not(.hidden)').waitFor({timeout:15000});
    if(num!==stages[stages.length-1])assert.equal(await status(),'incomplete','completion must wait for the last playable stage');
    if(await course.locator('#btn-next-stage').isVisible())await course.locator('#btn-next-stage').click();
    await sleep(600);
  }
  for(let i=0;i<40&&await status()!=='completed';i++)await sleep(250);
  assert.equal(await status(),'completed');
  assert.deepEqual(errors,[]);
  console.log('Campus Quest packaged by the tool reached lesson_status=completed after all playable stages, with no finish button pressed.');
  await browser.close();srv.kill();
})().catch(e=>{console.error(e);srv.kill();process.exitCode=1;});
