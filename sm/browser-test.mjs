import {tmpdir} from 'node:os';
// Isolated browser integration suite. No daily user profile is touched.
import {createServer} from 'node:http';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const root=process.cwd();process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(root,'build/qa/browsers');
const {chromium}=await import('../build/qa/node_modules/playwright/index.mjs');
const browserChannel=process.env.SM_BROWSER_CHANNEL||'chromium';
const qa=path.join(root,browserChannel==='chromium'?'build/qa-v2':`build/qa-v2-${browserChannel}`);await mkdir(qa,{recursive:true});
const results=[];let adRequests=0,fixtureLoads=0,failList=false;
const buildMetadata=JSON.parse(await readFile(path.join(root,'build/sm-ad-filter/SM-BUILD.json'),'utf8'));
const server=createServer((req,res)=>{
    res.setHeader('Cache-Control','no-store');
    if(req.headers['sec-fetch-dest']==='document')fixtureLoads++;
    res.setHeader('Access-Control-Allow-Origin','*');
    if(req.url.startsWith('/ad.js')){adRequests++;res.end('AD_FIXTURE');return;}
    if(req.url.startsWith('/list.txt')){res.writeHead(failList?503:200,{'Content-Type':'text/plain'});res.end(failList?'unavailable':'! Title: SM fixture\n! Expires: 1 day\n||fixture-ad.example^\nlocalhost##.sponsor');return;}
    res.setHeader('Content-Type','text/html');
    const cmp={'/cmp/didomi':'<div id="didomi-notice"><button id="didomi-notice-disagree-button">Continue without accepting</button></div>','/cmp/cookieyes':'<div class="cky-consent-container"><button class="cky-btn cky-btn-reject">Reject All</button></div>','/cmp/complianz':'<div class="cmplz-cookiebanner"><button class="cmplz-btn cmplz-deny">Deny</button></div>','/cmp/paywall':'<div class="cky-consent-container"><button class="cky-btn cky-btn-reject">Reject and subscribe</button></div>'}[req.url];
    if(cmp){res.end(`<!doctype html><title>Consent fixture</title><h1>Content</h1>${cmp}<script>const b=document.querySelector('button');b.onclick=()=>{window.rejected=true;b.parentElement.remove()};</script>`);return;}
    if(req.url==='/tools'){res.end('<!doctype html><title>Element tools fixture</title><h1>Content</h1><div class="sm-qa-tool-target-4f20" style="width:300px;height:120px">Sponsor</div>');return;}
    const label=req.url.includes('unsafe')?'Accept all':'Reject all';
    res.end(`<!doctype html><title>SM regression fixture</title><h1>Normal content</h1><div class="sm-qa-hidden-target-7c91">Sponsor</div><form id="form"><label>Search <input id="sm-qa-search-7c91" required></label><button>Submit</button></form><p id="result"></p><div id="onetrust-banner-sdk"><button id="onetrust-reject-all-handler">${label}</button></div><script>document.querySelector('#form').onsubmit=e=>{e.preventDefault();document.querySelector('#result').textContent=document.querySelector('#sm-qa-search-7c91').value};document.querySelector('#onetrust-reject-all-handler').onclick=()=>{window.rejected=true;document.querySelector('#onetrust-banner-sdk').remove()};</script>`);
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const port=server.address().port;
const profile=path.join(tmpdir(),`sm-ad-filter-profile-${browserChannel}-${crypto.randomUUID()}`);
const options={channel:browserChannel,headless:true,args:[`--disable-extensions-except=${path.join(root,'build/sm-ad-filter')}`,`--load-extension=${path.join(root,'build/sm-ad-filter')}`,'--host-resolver-rules=MAP doubleclick.net 127.0.0.1','--no-proxy-server','--lang=zh-CN']};
let context,page,fixture,id;const errors=[];
async function launch(){
    context=await chromium.launchPersistentContext(profile,options);
    context.setDefaultTimeout(60000);
    const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker');id=new URL(worker.url()).host;
    page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
    await page.goto(`chrome-extension://${id}/welcome.html`);
    await page.bringToFront();
    try { await page.locator('#status').filter({hasText:'默认：'}).waitFor({timeout:45000}); }
    catch(error) { console.log(await page.locator('body').innerText()); console.log('Page errors',errors); throw error; }
    fixture=await context.newPage();await fixture.goto(`http://localhost:${port}/`);
}
async function bounded(label,fn){let timer;try{return await Promise.race([fn(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error(`Timed out: ${label}`)),60000);})]);}finally{clearTimeout(timer);}}
const sm=(what,args={})=>bounded(what,async()=>{await page.bringToFront();return page.evaluate(async r=>{const a=await chrome.runtime.sendMessage(r);if(!a?.ok)throw new Error(a?.error||'No reply');return a.data;},{what,...args});});
const upstream=(what,args={})=>bounded(what,async()=>{await page.bringToFront();return page.evaluate(r=>chrome.runtime.sendMessage(r),{what,...args});});
async function scenario(name,fn){await fn();results.push({name,status:'PASS'});console.log(`PASS ${name}`);}
async function eventually(fn){let last;for(let i=0;i<30;i++){try{return await fn();}catch(e){last=e;await new Promise(r=>setTimeout(r,150));}}throw last;}
// Rule groups are recompiled by the browser; give them up to 20 s.
async function slowly(fn){let last;for(let i=0;i<100;i++){try{return await fn();}catch(e){last=e;await new Promise(r=>setTimeout(r,200));}}throw last;}
const request=()=>bounded('fixture request',()=>eventually(async()=>{await fixture.bringToFront();return fixture.evaluate(async url=>{try{const r=await fetch(url,{signal:AbortSignal.timeout(10000)});return {url:r.url,text:await r.text()};}catch(error){if(error.name==='TimeoutError')throw error;return {blocked:true}}},`http://doubleclick.net:${port}/ad.js?t=${Date.now()}`);}));
const reloadAction=async action=>{
    const before=fixtureLoads;
    await action();
    await eventually(async()=>assert.ok(fixtureLoads>before,'action must request a fresh fixture document'));
    await fixture.bringToFront();await fixture.waitForLoadState('domcontentloaded');
};
try{
    await launch();
    await scenario('UI, Chinese rules, and permissions diagnostics',async()=>{
        await page.bringToFront();
        await page.locator('#site').fill('');await page.locator('#site').press('Enter');await page.waitForFunction(()=>!document.querySelector('#checkSite').disabled);await page.locator('#siteHint').filter({hasText:'输入网站后'}).waitFor();assert.equal(await page.locator('#siteActions').isHidden(),true);
        await page.locator('#site').fill('localhost');await page.locator('#site').press('Enter');await page.waitForFunction(()=>!document.querySelector('#checkSite').disabled);await page.locator('#siteStatus').filter({hasText:'localhost'}).waitFor();assert.equal(await page.locator('#pause10').isEnabled(),true);assert.equal(await page.locator('#modeSeg [aria-checked=true]').getAttribute('data-level'),'2');
        assert.equal(await page.locator('#modeSeg button[data-level="3"]').isEnabled(),true);
        if(await page.locator('#recommended').isEnabled()){await page.locator('#recommended').click();await page.locator('.actionStatus').filter({hasText:'操作完成'}).first().waitFor();}
        const status=await sm('sm:status',{hostname:'localhost'});assert.ok(status.enabledRulesets.includes('chn-0'));assert.equal(status.hasAccess,true);
        await page.screenshot({path:path.join(qa,'01-control-center.png'),fullPage:true});
        await page.setViewportSize({width:390,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
        await page.screenshot({path:path.join(qa,'02-narrow-layout.png'),fullPage:true});await page.setViewportSize({width:1280,height:900});
    });
    await scenario('Control center: rule switches and one-tap mode',async()=>{
        await page.goto(`chrome-extension://${id}/welcome.html#rules`);await page.locator('#chineseSwitch').waitFor();
        await page.waitForFunction(()=>document.querySelector('#chineseSwitch').checked===true);
        await page.locator('#chineseSwitch').uncheck();
        await slowly(async()=>assert.equal((await sm('sm:status')).enabledRulesets.includes('chn-0'),false));
        const base=(await sm('sm:status')).enabledRulesets;assert.ok(base.includes('easylist')&&base.includes('easyprivacy'),'base lists untouched');
        await page.locator('#chineseSwitch').check();
        await slowly(async()=>assert.equal((await sm('sm:status')).enabledRulesets.includes('chn-0'),true));
        await page.locator('#annoyancesSwitch').check();
        await slowly(async()=>assert.equal((await sm('sm:status')).enabledRulesets.includes('annoyances-overlays'),true));
        await page.locator('#annoyancesSwitch').uncheck();
        await slowly(async()=>assert.equal((await sm('sm:status')).enabledRulesets.includes('annoyances-overlays'),false));
        for(const [box,list] of [['#hideCookiesSwitch','annoyances-cookies'],['#aiSwitch','stevoisiak-ai']])for(const on of [true,false]){
            await page.locator(box).setChecked(on);await slowly(async()=>assert.equal((await sm('sm:status')).enabledRulesets.includes(list),on));
        }
        await page.goto(`chrome-extension://${id}/welcome.html?site=localhost`);await page.locator('#siteStatus').filter({hasText:'localhost'}).waitFor();
        await page.locator('#checkSite').click();await page.locator('#siteStatus').filter({hasText:'localhost'}).waitFor();
        await page.locator('#modeSeg button[data-level="1"]').click();
        await slowly(async()=>assert.equal(await upstream('getFilteringMode',{hostname:'localhost'}),1));
        await page.locator('#modeSeg button[data-level="1"][aria-checked="true"]').waitFor();
        await sm('sm:setMode',{hostname:'localhost',level:2});
        await sm('sm:clearRecords'); // the history keeps 10 entries; later scenarios count their own
    });
    await scenario('Network filter, timed pause, resume, normal form',async()=>{
        await fixture.bringToFront();
        const blocked=await request();assert.ok(blocked.blocked||blocked.url.startsWith('chrome-extension://'));assert.equal(adRequests,0);
        await reloadAction(()=>sm('sm:pause',{hostname:'localhost',duration:'10m'}));assert.equal((await request()).text,'AD_FIXTURE');
        await reloadAction(()=>sm('sm:resume',{hostname:'localhost'}));const restored=await request();assert.ok(restored.blocked||restored.url.startsWith('chrome-extension://'));
        await fixture.bringToFront();await fixture.locator('#sm-qa-search-7c91').fill('normal form still works');await fixture.locator('#form button').click();assert.equal(await fixture.locator('#result').textContent(),'normal form still works');
    });
    await scenario('Alarm restores expired pause',async()=>{
        await reloadAction(()=>sm('sm:pause',{hostname:'localhost',duration:'10m'}));
        await page.evaluate(()=>chrome.alarms.create('sm:pause:localhost',{when:Date.now()+100}));
        await eventually(async()=>assert.equal((await sm('sm:status',{hostname:'localhost'})).level,2));
    });
    await scenario('Custom element hide, delete and undo',async()=>{
        await fixture.bringToFront();
        await upstream('addCustomFilters',{hostname:'localhost',selectors:['.sm-qa-hidden-target-7c91']});await fixture.bringToFront();await fixture.reload();await fixture.locator('.sm-qa-hidden-target-7c91').waitFor({state:'hidden'});
        await sm('sm:removeFilter',{hostname:'localhost',selector:'.sm-qa-hidden-target-7c91'});await fixture.bringToFront();await fixture.reload();await fixture.locator('.sm-qa-hidden-target-7c91').waitFor({state:'visible'});
        await sm('sm:undo');await fixture.bringToFront();await fixture.reload();await fixture.locator('.sm-qa-hidden-target-7c91').waitFor({state:'hidden'});
    });
    await scenario('Migration validation, restore readback and undo',async()=>{
        const baseline=await sm('sm:snapshot');const data=structuredClone(baseline);data.settings.filteringModes.none.push('example.com');
        await sm('sm:preview',{data});await sm('sm:restore',{data});assert.equal((await upstream('getFilteringMode',{hostname:'example.com'})),0);
        const bad=structuredClone(data);bad.settings.enabledRulesets=['made-up'];await assert.rejects(()=>sm('sm:restore',{data:bad}));
        await sm('sm:undo');assert.equal((await upstream('getFilteringMode',{hostname:'example.com'})),2);
    });
    await scenario('Cookie reject opt-in, off mode and unsafe label',async()=>{
        await sm('sm:cookieToggle',{enabled:true});await fixture.bringToFront();await fixture.goto(`http://localhost:${port}/cookie`);await fixture.locator('#onetrust-banner-sdk').waitFor({state:'detached'});
        await eventually(async()=>assert.match((await sm('sm:status',{hostname:'localhost'})).cookies.result,/已点击|已消失/));
        await fixture.bringToFront();await fixture.goto(`http://localhost:${port}/unsafe`);await fixture.waitForTimeout(1200);assert.equal(await fixture.evaluate(()=>window.rejected===true),false);
        for(const provider of ['didomi','cookieyes','complianz']){await fixture.goto(`http://localhost:${port}/cmp/${provider}`);await fixture.waitForFunction(()=>window.rejected===true,null,{timeout:10000});}
        await fixture.goto(`http://localhost:${port}/cmp/paywall`);await fixture.waitForTimeout(1200);assert.equal(await fixture.evaluate(()=>window.rejected===true),false,'a reject button that leads to a payment is left alone');
        await reloadAction(()=>sm('sm:setMode',{hostname:'localhost',level:0}));await eventually(async()=>{await fixture.bringToFront();await fixture.goto(`http://localhost:${port}/cookie-disabled`);});await fixture.waitForTimeout(1200);
        assert.equal(await fixture.locator('#onetrust-banner-sdk').count(),1);await reloadAction(()=>sm('sm:setMode',{hostname:'localhost',level:2}));
    });
    await scenario('Sync opt-in, conflict detection, preview and deletion',async()=>{
        await assert.rejects(()=>sm('sm:syncRead'));await sm('sm:syncEnable',{enabled:true});
        const cloud=await sm('sm:syncWrite',{expectedRevision:null});assert.ok(cloud.revision);
        await assert.rejects(()=>sm('sm:syncWrite',{expectedRevision:null}));assert.equal((await sm('sm:syncRead')).revision,cloud.revision);
        await sm('sm:preview',{data:cloud.data});await sm('sm:syncDelete');assert.equal(await sm('sm:syncRead'),null);await sm('sm:syncEnable',{enabled:false});
    });
    await scenario('Imported list success, failure status and cache retained',async()=>{
        const url=`http://localhost:${port}/list.txt`;await upstream('importFilterList',{url});
        let lists=await sm('sm:lists');const list=lists.find(x=>x.id===url);assert.ok(list.smSuccessAt);
        const cached=await page.evaluate(url=>chrome.storage.local.get(`rulesets.imported.compiled.${url}`),url);
        failList=true;await sm('sm:updateLists');lists=await sm('sm:lists');const failed=lists.find(x=>x.id===url);
        assert.equal(failed.smSuccessAt,list.smSuccessAt);assert.ok(failed.smError);
        const after=await page.evaluate(url=>chrome.storage.local.get(`rulesets.imported.compiled.${url}`),url);assert.deepEqual(after,cached);
        // Remove the local test subscription before subsequent scenarios.
        const enabled=await upstream('getEnabledRulesets');await upstream('applyRulesets',{enabledRulesets:enabled.filter(x=>x!==url),toRemove:[url]});
    });
    await scenario('Session pause restored after complete browser restart',async()=>{
        await reloadAction(()=>sm('sm:pause',{hostname:'localhost',duration:'session'}));await context.close();await launch();
        assert.equal((await sm('sm:status',{hostname:'localhost'})).level,2);assert.deepEqual((await sm('sm:status')).pauses,{});
    });
    await scenario('Rule editor and upstream settings share the SM write queue (real engine)',async()=>{
        const editor=await page.evaluate(async id=>(await fetch(`chrome-extension://${id}/js/rw-dnr-editor.js`)).text(),id);
        assert.ok(editor.includes("sm:setUserDnrRules")&&!editor.includes("localWrite('userDnrRules'"),'rule editor must not write storage itself');
        const before=(await sm('sm:history')).length;
        const feedback=await sm('sm:setUserDnrRules',{text:'  ||qa-advanced-rule.invalid^$important  '});assert.ok(feedback===undefined||typeof feedback==='object');
        assert.equal((await page.evaluate(()=>chrome.storage.local.get('userDnrRules'))).userDnrRules,'||qa-advanced-rule.invalid^$important');
        assert.equal((await sm('sm:history')).length,before+1);
        await sm('sm:setUserDnrRules',{text:''});assert.equal('userDnrRules' in await page.evaluate(()=>chrome.storage.local.get('userDnrRules')),false);
        const history=(await sm('sm:history')).length;
        await upstream('setAutoReload',{state:false});assert.equal((await sm('sm:status')).autoReload,false);assert.equal((await sm('sm:history')).length,history+1);
        await sm('sm:undo');assert.equal((await sm('sm:status')).autoReload,true);
        await sm('sm:undo');   // the rule-editor clear
    });
    await scenario('Worker stopped mid-import is rolled back at the next start (real engine)',async()=>{
        const original=await sm('sm:snapshot');
        await upstream('setAutoReload',{state:false});             // half-applied import
        await page.evaluate(snapshot=>chrome.storage.local.set({'sm.recovery':snapshot,'sm.pendingRollback':{what:'restore',stage:'applying',envelope:{pauses:{}},startedAt:Date.now(),targetFp:'0'.repeat(64)}}),original);
        const cdp=await context.newCDPSession(page);let stopped=false;
        cdp.on('ServiceWorker.workerVersionUpdated',e=>{if(e.versions.some(v=>v.scriptURL.includes(id)&&v.runningStatus==='stopped'))stopped=true;});
        await cdp.send('ServiceWorker.enable');await cdp.send('ServiceWorker.stopAllWorkers');
        for(let n=0;n<100&&!stopped;n++)await new Promise(r=>setTimeout(r,50));assert.ok(stopped,'worker stopped');
        const status=await sm('sm:status');                       // wakes a fresh worker, which reconciles first
        assert.equal(status.autoReload,true,'configuration restored');
        assert.equal(status.notice?.kind,'rolledBack');
        assert.equal('sm.pendingRollback' in await page.evaluate(()=>chrome.storage.local.get('sm.pendingRollback')),false);
        await sm('sm:ackNotice');assert.equal((await sm('sm:status')).notice,null);
        await cdp.detach();
    });
    await scenario('Control center: first-use checklist, site recovery wizard, interrupted-operation notice',async()=>{
        await page.goto(`chrome-extension://${id}/welcome.html`);await page.evaluate(()=>localStorage.removeItem('sm.startDismissed'));await page.reload();
        await page.locator('#status').filter({hasText:'默认：'}).waitFor();
        await page.locator('#start').waitFor({state:'visible'});assert.match(await page.locator('#startChecks').innerText(),/网站访问权限：可用/);
        await page.locator('#startDone').click();await page.locator('#start').waitFor({state:'hidden'});
        await page.locator('#site').fill('localhost');await page.locator('#site').press('Enter');await page.locator('#siteStatus').filter({hasText:'localhost'}).waitFor();
        await page.locator('#wizard summary').click();await page.locator('#wizStart').click();await page.locator('#wizFixed').waitFor();
        assert.ok((await sm('sm:status',{hostname:'localhost'})).pauses.localhost,'wizard step 1 paused the site');
        await page.locator('#wizFixed').click();await page.locator('#wizLower').click();await page.locator('#wizDone').waitFor();
        assert.equal(await upstream('getFilteringMode',{hostname:'localhost'}),1,'wizard lowered one level');
        assert.deepEqual((await sm('sm:status')).pauses,{},'lowering ended the pause');
        await page.locator('#wizDone').click();await page.getByText('排查结束').waitFor();
        await sm('sm:setMode',{hostname:'localhost',level:2});
        await page.evaluate(()=>chrome.storage.local.set({'sm.notice':{kind:'rolledBack',what:'sm:restore',message:'测试：上次导入被中断，已自动恢复。',time:Date.now()}}));
        await page.locator('#refresh').click();await page.locator('#notice').filter({hasText:'上次导入被中断'}).waitFor();
        await page.locator('#ackNotice').click();await page.locator('#notice').filter({hasText:'上次导入被中断'}).waitFor({state:'detached'});
        await page.screenshot({path:path.join(qa,'05-control-first-use.png'),fullPage:true});
    });
    await scenario('Element tools hide once, hide always and list saved elements on a real page',async()=>{
        // The same script lists as the popup buttons (sm/popup.js TOOLS); the popup itself closes before the page is clicked.
        const tools=Object.fromEntries([...(await readFile(path.join(root,'sm/popup.js'),'utf8')).matchAll(/(zap|pick|unpick):(\[[^\]]+\])/g)].map(([,k,v])=>[k,JSON.parse(v.replaceAll("'",'"'))]));
        const target=fixture.locator('.sm-qa-tool-target-4f20');
        const start=async(tool,frame)=>{await fixture.bringToFront();await page.evaluate(async({files,port})=>{const tab=(await chrome.tabs.query({})).find(t=>t.url?.startsWith(`http://localhost:${port}/`));await chrome.scripting.executeScript({files,target:{tabId:tab.id}});},{files:tools[tool],port});
            await eventually(async()=>assert.ok(fixture.frames().some(f=>f.url().endsWith(frame)),`${frame} opened`));await fixture.waitForTimeout(700);return fixture.frames().find(f=>f.url().endsWith(frame));};
        await fixture.goto(`http://localhost:${port}/tools`);const spot=async()=>{const b=await target.boundingBox();return [b.x+20,b.y+b.height/2];};
        await start('zap','/zapper-ui.html');let at=await spot();await fixture.mouse.move(...at);await fixture.waitForTimeout(200);await fixture.mouse.click(...at);
        await eventually(async()=>assert.equal(await target.count(),0));
        await fixture.reload();assert.equal(await target.isVisible(),true,'hide-once ends with a refresh');
        const picker=await start('pick','/picker-ui.html');at=await spot();await fixture.mouse.move(...at);await fixture.waitForTimeout(200);await fixture.mouse.click(...at);await fixture.waitForTimeout(500);await picker.locator('#create').click();
        await eventually(async()=>assert.equal(await target.isVisible(),false));
        await fixture.reload();await eventually(async()=>assert.equal(await target.isVisible(),false,'hide-always survives a refresh'));
        await start('unpick','/unpicker-ui.html');
        await sm('sm:undo');await fixture.reload();await eventually(async()=>assert.equal(await target.isVisible(),true));
    });
    await scenario('Next-step links and e-mail feedback',async()=>{
        await page.goto(`chrome-extension://${id}/welcome.html#about`);await page.locator('#nextPanel').waitFor();
        for(const area of ['.sideNext','#nextPanel'])assert.deepEqual(await page.locator(`${area} a`).evaluateAll(a=>a.map(x=>x.href)),['https://learn.seekmall.net/ai?from=cleanview','https://aia.seekmall.tech/?from=cleanview','https://consult.seekmall.tech/?from=cleanview']);
        await page.goto(`chrome-extension://${id}/welcome.html?site=example.com&issue=broken#feedback`);await page.locator('#siteStatus').filter({hasText:'example.com'}).waitFor({state:'attached'});
        await page.evaluate(()=>{HTMLAnchorElement.prototype.click=function(){window.smMail=this.href;};});
        await page.locator('#generateReport').click();await page.locator('#mailReport').click();
        const mail=await eventually(async()=>{const v=await page.evaluate(()=>window.smMail);assert.ok(v);return v;});
        assert.ok(mail.startsWith('mailto:support@seekmall.ph?subject='));assert.match(decodeURIComponent(mail),/example\.com/);
    });
    await scenario('Popup and owned feedback entry',async()=>{
        await page.goto(`chrome-extension://${id}/sm/popup.html`);await page.locator('#center').waitFor();await page.screenshot({path:path.join(qa,'03-popup.png')});
        await page.goto(`chrome-extension://${id}/report.html`);await page.waitForURL('**/welcome.html#feedback');
        assert.deepEqual(errors,[]);
    });
    await writeFile(path.join(qa,'browser-test.json'),JSON.stringify({status:'PASS',browser:context.browser().version(),browserChannel,buildMetadata,results,pageErrors:errors,crossDeviceSync:'NOT_TESTED',liveConsentServices:'NOT_TESTED'},null,2));
}catch(error){
    let fixtureState;
    try {
        fixtureState=await fixture.evaluate(()=>({url:location.href,visibility:document.visibilityState,nodes:[...document.querySelectorAll('body,form,input,.sm-qa-hidden-target-7c91')].map(e=>({tag:e.tagName,id:e.id,display:getComputedStyle(e).display,visibility:getComputedStyle(e).visibility,rect:JSON.stringify(e.getBoundingClientRect())}))}));
        await fixture.screenshot({path:path.join(qa,'failure-fixture.png')});
    } catch {}
    await writeFile(path.join(qa,'browser-test.json'),JSON.stringify({status:'FAIL',buildMetadata,results,error:error.stack,fixtureState,pageErrors:errors},null,2));throw error;
}
finally{await context?.close();await new Promise(resolve=>server.close(resolve));}
