const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {execFileSync,spawn}=require('node:child_process');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve(__dirname,'..');
process.chdir(root);
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'scorm-verify-'));
const downloads=process.env.PROOF_DIR||tmp;
const port=17654, origin=`http://127.0.0.1:${port}`, url=origin+'/scorm-packager/';
fs.symlinkSync(path.join(root,'docs'),path.join(tmp,'scorm-packager'));
const srv=spawn('python3',['-m','http.server',String(port),'--bind','127.0.0.1','--directory',tmp],{stdio:'ignore'});
const getState=page=>page.evaluate(()=>window.state);
function harness(kind) {
  return `<!doctype html><title>SCORM mock</title><link rel="icon" href="/scorm-packager/icon.svg"><script>
  window.state=JSON.parse(sessionStorage.getItem(${JSON.stringify(kind)})||'{}'); window.log=[]; let init=false;
  const keep=()=>sessionStorage.setItem(${JSON.stringify(kind)},JSON.stringify(state));
  window.API={LMSInitialize(v){log.push(['initialize',v]); if(init)return 'false';init=true;return 'true';},LMSGetValue(k){log.push(['get',k]);return init?(state[k]||''):'';}, LMSSetValue(k,v){log.push(['set',k,v]); if(!init)return 'false';state[k]=v;return 'true';}, LMSCommit(v){log.push(['commit',v]);keep();return init?'true':'false';},LMSFinish(v){log.push(['finish',v]);if(!init)return 'false';keep();init=false;return 'true';}};
  window.mount=()=>{const f=document.createElement('iframe');f.id='sco';f.style='width:100%;height:90vh;border:0';f.src='/${kind}/scorm-wrapper/index.html';document.body.append(f)};
  </script><body><script>mount();</script>`;
}
async function until(fn,tries=60){for(let i=0;i<tries;i++){try{if(await fn())return;}catch{}await new Promise(r=>setTimeout(r,100));}throw Error('condition timed out');}
(async()=>{
  await until(async()=> (await fetch(url)).ok);
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined,args:['--no-sandbox']});
  try {
    const page=await browser.newPage({viewport:{width:1365,height:980}});
    const failures=[], out=[];
    page.on('console',m=>{if(m.type()==='error')failures.push(`${m.text()} ${m.location().url}`);});
    page.on('pageerror',e=>failures.push(String(e)));
    page.on('request',r=>{if(!r.url().startsWith(origin)&&!r.url().startsWith('blob:'))out.push(r.url());if(r.method()!=='GET')out.push(r.method()+' '+r.url());});
    await page.goto(url);
    await page.locator('#sample').click();
    await until(async()=>await page.inputValue('#entry')==='index.html');
    assert.equal(await page.inputValue('#mode'),'manual');
    assert.equal(await page.locator('#ruleField').isHidden(),true);
    async function exportZip(kind,fixture='course'){
      await page.locator('#build').click();
      await until(async()=>{if((await page.locator('#status').getAttribute('class')).includes('error')) throw Error(await page.locator('#status').textContent());return page.locator('#download').isVisible();}).catch(async()=>{throw Error(await page.locator('#status').textContent());});
      const file=path.join(downloads,`scorm-${kind}-generated.zip`);
      const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#download').click()]);
      await download.saveAs(file);
      if(kind==='hook') assert.equal(download.suggestedFilename(),'course-review.zip');
      execFileSync('python3',['test/verify.py',file,path.join(tmp,kind),kind,fixture],{stdio:'inherit'});
    }
    await exportZip('manual');
    await page.screenshot({path:path.join(downloads,'scorm-packager-desktop.png'),fullPage:true});
    const mobile=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:1,isMobile:true,hasTouch:true});
    await mobile.goto(url);await mobile.locator('#sample').click();await until(async()=>await mobile.inputValue('#entry')==='index.html');
    await mobile.locator('#mode').selectOption('hook');await mobile.locator('.advanced > summary').click();
    assert.equal(await mobile.evaluate(()=>document.documentElement.scrollWidth),390);
    await mobile.screenshot({path:path.join(downloads,'scorm-packager-mobile.png'),fullPage:true});
    await page.locator('#dirInput').setInputFiles(path.join(root,'test/fixture/course'));
    await until(async()=>await page.locator('#sourceName').textContent()==='course');
    await page.selectOption('#mode','hook');
    await page.locator('.advanced > summary').click();
    for(const [id,value] of Object.entries({courseTitle:'Demo <Site> & more',identifier:'training-qa',version:'2.3',itemTitle:'Module & intro',language:'en-US',description:'Synthetic & private fixture',parameters:'?lang=en&theme=dark',launchData:'Launch <token> & data',mastery:'75',timeLimit:'75',outputName:'course-review.zip'}))await page.fill(`#${id}`,value);
    await page.selectOption('#timeAction','continue,message');await page.selectOption('#compression','0');
    await exportZip('hook');
    await page.locator('#zipInput').setInputFiles(path.join(root,'docs/example.zip'));
    await until(async()=>await page.locator('#sourceName').textContent()==='example.zip');
    await page.locator('#flatten').uncheck(); await page.selectOption('#entry','course/next.html');await page.selectOption('#mode','existing');
    await exportZip('existing');
    await page.locator('#flatten').check(); await page.selectOption('#mode','launch');
    await exportZip('launch');
    assert.deepEqual(failures,[]); assert.deepEqual(out,[]);
    for(const kind of ['manual','hook','launch']) fs.writeFileSync(path.join(tmp,kind+'.html'),harness(kind));
    await page.goto(`${origin}/manual.html`);
    let sco=page.frameLocator('#sco'), course=sco.frameLocator('#course');
    await course.locator('#page2').click(); await course.getByRole('heading',{name:'עמוד נוסף'}).waitFor();
    assert.equal((await getState(page))['cmi.core.lesson_status'],'incomplete');
    await sco.locator('#complete').click();
    assert.equal((await getState(page))['cmi.core.lesson_status'],'completed');
    await page.screenshot({path:path.join(downloads,'scorm-packager-runtime.png')});
    await page.evaluate(()=>{document.querySelector('#sco').remove();mount();});
    await sco.locator('#complete:disabled').waitFor();
    assert.equal((await getState(page))['cmi.core.lesson_status'],'completed');
    await page.goto(`${origin}/hook.html`);
    sco=page.frameLocator('#sco');course=sco.frameLocator('#course');
    await course.locator('#next').click();
    assert.match(await course.locator('#state').textContent(),/1/);
    assert.equal((await getState(page))['cmi.core.lesson_location'],'step-1');
    await page.evaluate(()=>document.querySelector('#sco').src='about:blank');
    await until(()=>page.evaluate(()=>log.some(x=>x[0]==='finish')));
    assert.equal((await getState(page))['cmi.core.exit'],'suspend');
    assert.match((await getState(page))['cmi.core.session_time'],/^\d{4}:\d\d:\d\d\.\d\d$/);
    await page.evaluate(()=>document.querySelector('#sco').src='/hook/scorm-wrapper/index.html');
    await course.locator('#state').getByText(/שלב: 1/).waitFor();
    assert.equal(new URL(page.frames().find(f=>f.url().includes('/hook/index.html')).url()).search,'?lang=en&theme=dark');
    await course.locator('#pass').click();
    assert.equal((await getState(page))['cmi.core.lesson_status'],'passed');
    assert.equal((await getState(page))['cmi.core.score.raw'],'92');
    await page.goto(`${origin}/launch.html`);
    await page.frameLocator('#sco').frameLocator('#course').locator('h1').waitFor();
    await page.evaluate(()=>document.querySelector('#sco').src='about:blank');
    await until(()=>page.evaluate(()=>log.some(x=>x[0]==='finish')));
    assert.equal((await getState(page))['cmi.core.lesson_status'],'incomplete');
    // Auto completion: a stage game that declares its own stages is detected, packaged and finished without a button.
    await page.goto(url);
    await page.locator('#dirInput').setInputFiles(path.join(root,'test/fixture/stages'));
    await until(async()=>await page.locator('#sourceName').textContent()==='stages');
    await until(async()=>await page.inputValue('#mode')==='auto');
    assert.match(await page.inputValue('#rule'),/STAGES_META/);
    assert.match(await page.locator('#ruleSummary').textContent(),/tasks/);
    assert.equal(await page.locator('#ruleEvidenceList li').count(),2);
    await exportZip('auto','stages');
    fs.writeFileSync(path.join(tmp,'auto.html'),harness('auto'));
    await page.goto(`${origin}/auto.html`);
    sco=page.frameLocator('#sco');course=sco.frameLocator('#course');
    await course.locator('#stage-title').waitFor();
    assert.equal(await sco.locator('#complete').isHidden(),true);
    assert.equal((await getState(page))['cmi.core.lesson_status'],'incomplete');
    for(const stage of [1,2,3]){
      const tasks=course.locator('#items button');
      for(let i=0,n=await tasks.count();i<n;i++)await tasks.nth(i).click();
      if(stage<3)await course.locator('#next').click();
      if(stage===1)assert.equal((await getState(page))['cmi.core.lesson_status'],'incomplete');
    }
    await until(async()=>(await getState(page))['cmi.core.lesson_status']==='completed');
    assert.equal(await sco.locator('#complete').isHidden(),true);
    await page.screenshot({path:path.join(downloads,'scorm-packager-auto.png')});
    // A rule that cannot run must not strand the learner: the manual finish button appears and still completes.
    await page.goto(url);
    await page.locator('#dirInput').setInputFiles(path.join(root,'test/fixture/stages'));
    await until(async()=>await page.inputValue('#mode')==='auto');
    await page.fill('#rule','window.__missing.done');
    await exportZip('autofallback','stages');
    fs.writeFileSync(path.join(tmp,'autofallback.html'),harness('autofallback'));
    await page.goto(`${origin}/autofallback.html`);
    sco=page.frameLocator('#sco');
    await until(async()=>await sco.locator('#complete').isVisible(),200);
    assert.match(await sco.locator('#message').textContent(),/לא עבדה/);
    await sco.locator('#complete').click();
    await until(async()=>(await getState(page))['cmi.core.lesson_status']==='completed');
    assert.deepEqual(failures,[]);assert.deepEqual(out,[]);
    console.log('ZIP and folder input, local download, settings, manual completion, auto completion from a detected stage model, resume, score, session finish, multi-page nav, zero external requests and responsive UI passed.');
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>srv.kill());
