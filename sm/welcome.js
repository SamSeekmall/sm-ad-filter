import { modeNames, durationNames, hostname, reportText } from './core.mjs';
const $ = selector => document.querySelector(selector);
const tr = text => window.smI18n ? window.smI18n.tr(text) : text;
let current, pending, pendingBase, cloudRevision = null, cloudRead = false, filters = [], historyCount = 0, listCount = 0;
const mutating = new Set(['sm:restore','sm:setMode','sm:pause','sm:resume','sm:preset','sm:undo','sm:removeFilter','sm:cookieToggle','sm:setUserDnrRules','sm:clearRecords']);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function ask(what, data, limit) {
    let timer;
    try { return await Promise.race([chrome.runtime.sendMessage({what,...data}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Object.assign(new Error('操作响应超时'),{timeout:true})),limit);})]); }
    finally { clearTimeout(timer); }
}
async function send(what, data={}) {
    const opId = mutating.has(what) ? `w-${crypto.randomUUID()}` : undefined;
    let result;
    try { result = await ask(what, {...data, opId}, what==='sm:updateLists'?180000:30000); }
    catch (error) {
        if (!error.timeout || !opId) throw error;
        // The worker may still be running the request: look up its outcome by id instead of guessing or re-sending.
        for (let i = 0; i < 20; i++) {
            await wait(1000);
            const status = (await ask('sm:opStatus', {opId}, 5000).catch(() => null))?.data;
            if (status?.state === 'done') return status.result;
            if (['failed','interrupted','rolledBack','rollbackFailed'].includes(status?.state)) throw new Error(status.error || status.message || '操作未完成');
        }
        throw new Error('操作结果未知：后台可能仍在处理。请先点击“刷新状态”确认，勿重复提交');
    }
    if (!result?.ok) throw new Error(result?.error || '过滤引擎未就绪，请稍后重试');
    return result.data;
}
const date = time => time ? new Date(time).toLocaleString() : '尚无成功记录';
const RECOMMENDED = ['chn-0','easylist','easyprivacy'];
const ANNOYANCES = ['annoyances-overlays','annoyances-notifications','annoyances-social'];
const AI_RULES = ['annoyances-ai','stevoisiak-ai'];
const MODE_HINTS = ['本站不过滤。','轻度只拦截网络请求。','标准同时隐藏广告位（推荐）。','强力隐藏范围更广，偶尔影响网页。'];
const pauseText = p => p.until ? `${new Date(p.until).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})} 自动恢复` : '关闭浏览器后恢复';
function list(target, lines) { target.replaceChildren(...lines.map(text => {const li=document.createElement('li');li.textContent=text;return li;})); }
function empty(target, text) { const li=document.createElement('li');li.className='empty';li.textContent=text;target.replaceChildren(li); }
// Destructive actions: the first click arms the button, a second click within 5 s confirms (no browser dialog).
function armed(button, label) {
    if (button.dataset.armed === '1') { delete button.dataset.armed; button.classList.remove('confirming'); button.textContent = button.dataset.label; return true; }
    button.dataset.label = button.textContent; button.dataset.armed = '1'; button.classList.add('confirming'); button.textContent = label;
    setTimeout(() => { if (button.dataset.armed === '1') { delete button.dataset.armed; button.classList.remove('confirming'); button.textContent = button.dataset.label; } }, 5000);
    return false;
}
function download(name, data, type='application/json') {
    const url=URL.createObjectURL(new Blob([typeof data==='string'?data:JSON.stringify(data,null,2)],{type}));
    const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),5000);
}
function actionState() {
    if(!current)return;
    let selected=false;try{selected=host()===current.hostname;}catch{}
    const valid=Boolean(current.hostname)&&selected, paused=Boolean(current.pauses[current.hostname]);
    $('#siteActions').hidden=!valid;$('#siteHint').hidden=valid;
    for(const id of ['pause10','pause1h','pauseSession','resume'])$('#'+id).disabled=!valid;
    $('#resume').hidden=!paused;$('#resume').disabled=!valid||!paused;
    $('#pause10').hidden=$('#pause1h').hidden=$('#pauseSession').hidden=paused;
    for(const b of document.querySelectorAll('#modeSeg button'))b.disabled=!valid||paused;
    // One entry for the recommended rules: shown only while something is missing.
    const rulesOn=RECOMMENDED.every(id=>current.enabledRulesets.includes(id));
    $('#recommended').disabled=rulesOn;$('#recommendedRow').hidden=rulesOn;
    $('#sendReport').hidden=!current.release.repository;$('#sendReport').disabled=!$('#report').value;
    $('#mailReport').hidden=!/^[^\s@/]+@[^\s@/]+$/.test(current.release.supportContact||'');$('#mailReport').disabled=!$('#report').value;
    $('#copyReport').disabled=$('#downloadReport').disabled=!$('#report').value;
    $('#undo').disabled=historyCount===0;
    $('#updateLists').disabled=listCount===0;
    $('#syncActions').hidden=!$('#syncEnabled').checked;$('#syncWrite').disabled=!cloudRead;
}
async function run(button, fn) {
    const scope=button.closest('.panel')||button.parentElement;
    let note=scope.querySelector('.actionStatus');
    if(!note){note=document.createElement('p');note.className='actionStatus';note.setAttribute('role','status');note.setAttribute('aria-live','polite');}
    const anchor=button.closest('.actions')||button.closest('.toggleRow')||button;
    anchor.after(note);note.hidden=false;note.id=`status-${button.id||'action'}`;button.setAttribute('aria-describedby',note.id);
    button.disabled=true;button.setAttribute('aria-busy','true');note.dataset.state='loading';note.textContent='正在处理…';
    try { if(await fn()==='armed'){note.hidden=true;return;} note.dataset.state='success';note.textContent='操作完成。';if(button.id==='refresh'||button.id==='checkSite')note.hidden=true; }
    catch(error) {
        note.dataset.state='error';note.textContent=`未完成：${error.message}`;
        const field=['checkSite','setMode','pause10','pause1h','pauseSession'].includes(button.id)?$('#site'):null;
        if(field){field.setAttribute('aria-invalid','true');field.setAttribute('aria-describedby',note.id);field.focus();field.oninput=()=>field.removeAttribute('aria-invalid');}
        if(note.getBoundingClientRect().top<0||note.getBoundingClientRect().bottom>innerHeight)note.scrollIntoView({block:'nearest',behavior:'instant'});
    }
    finally { button.removeAttribute('aria-busy');if(!['filterPrev','filterNext','cancelUpdate'].includes(button.id))button.disabled=button.id==='applyImport' && (!pending||!$('#confirmImport').checked);actionState(); }
}
function on(id, fn) { $(id).addEventListener('click',event=>run(event.currentTarget,fn)); }
function host() { return hostname($('#site').value); }
// Overlapping refreshes (two quick switch changes) can answer out of order; only the newest one may paint.
let refreshTicket = 0;
const switchWanted = { '#chineseSwitch': () => current.enabledRulesets.includes('chn-0'), '#annoyancesSwitch': () => ANNOYANCES.every(id => current.enabledRulesets.includes(id)), '#hideCookiesSwitch': () => current.enabledRulesets.includes('annoyances-cookies'), '#aiSwitch': () => AI_RULES.every(id => current.enabledRulesets.includes(id)) };
function paintSwitches() { for (const [id, wanted] of Object.entries(switchWanted)) if ($(id).getAttribute('aria-busy') !== 'true') $(id).checked = wanted(); }
async function refresh() {
    const ticket = ++refreshTicket;
    const answer = await send('sm:status', $('#site').value.trim() ? {hostname:host()} : {});
    if (ticket !== refreshTicket) return;
    if (answer?.engineStarting) { showStarting(answer); return; }
    clearTimeout(startingTimer); current = answer;
    $('#version').textContent = `v${current.release.productVersion}`;
    const base=['easylist','easyprivacy'].every(id=>current.enabledRulesets.includes(id)),chinese=current.enabledRulesets.includes('chn-0');
    $('#status').textContent = `默认：${modeNames[current.defaultFilteringMode]} · ${base?'广告与跟踪规则已开启':'广告与跟踪规则未完整开启'} · 中文网站规则${chinese?'已开启':'未开启'}`;
    $('#heroTitle').textContent = base ? '保护已开启' : '保护未完整开启';$('#hero').dataset.state = base ? 'ok' : 'warn';
    paintSwitches();
    list($('#diagnostics'),[
        `网站访问权限：${current.hasAccess?'可用':'不足，请在扩展详情中检查网站访问权限'}`,
        `用户脚本权限：${current.userScripts?'可用':'未开放，导入订阅中的部分元素／脚本规则可能不生效；在扩展详情中开启“允许用户脚本”'}`,
        `规则引擎：已返回配置。此状态不等于所有广告都能过滤。`,
        ...(current.startError ? [`后台恢复提示：${current.startError}`] : []),
    ]);
    const sitePause=current.pauses[current.hostname];
    $('#siteStatus').textContent = current.hostname ? `${current.hostname} · ${sitePause?`已暂停（${pauseText(sitePause)}）`:modeNames[current.level]}` : '';
    $('#siteHint').textContent = '输入网站后，可调整过滤或临时暂停。';  // the start-up message replaced it while the engine was still starting
    // While paused the site is "不过滤"; the selector shows the mode it returns to.
    const shown=sitePause&&Number.isInteger(sitePause.level)?sitePause.level:current.level;
    for(const b of document.querySelectorAll('#modeSeg button')){const on=Boolean(current.hostname)&&Number(b.dataset.level)===shown;b.setAttribute('aria-checked',String(on));b.tabIndex=on?0:-1;}
    $('#modeHint').textContent=sitePause?`暂停中，恢复后回到“${Number.isInteger(sitePause.level)?modeNames[sitePause.level]:'原模式'}”。`:current.hostname?MODE_HINTS[current.level]??'':'';
    if($('#cookies').getAttribute('aria-busy')!=='true')$('#cookies').checked=current.cookieReject;
    $('#cookieResult').textContent=current.cookies ? `${current.cookies.provider}：${current.cookies.result}（${date(current.cookies.time)}）` : '此站点暂无自动拒绝记录；隐藏弹窗不代表已拒绝同意。';
    $('#syncEnabled').checked=current.syncEnabled;
    $('#ruleVersion').textContent=`SM ${current.release.productVersion} · 扩展升级版本 ${chrome.runtime.getManifest().version} · 内置规则/引擎 ${current.release.engineVersion}`;
    const repo=current.release.repository;
    $('#sendHint').textContent=`复制报告后发给${current.release.supportContact||'向你提供本扩展的人'}。${repo?'也可以用邮件或 GitHub 提交。':''}`;
    $('#releases').hidden=!repo; if(repo) $('#releases').href=`${repo}/releases`;
    if(current.release.source){$('#sourceLink').href=current.release.source;$('#sourceLink').textContent='源码';}
    // Business contact and optional sponsor page come from sm/release.json; an empty value hides the link.
    const contact=current.release.supportContact||'';$('#businessLink').hidden=!contact;
    if(contact)$('#businessLink').href=/@/.test(contact)&&!/^https?:/.test(contact)?`mailto:${contact}?subject=${encodeURIComponent('SM 净览 企业服务 / SM Clean View for organisations')}`:contact;
    $('#sponsorLink').hidden=!current.release.sponsorUrl;if(current.release.sponsorUrl)$('#sponsorLink').href=current.release.sponsorUrl;
    if(current.release.privacyPolicy)document.querySelector('footer a[href="PRIVACY-SM.md"]')?.setAttribute('href',current.release.privacyPolicy);
    await showChips();
    const history = await send('sm:history'); historyCount=history.length;
    if(history.length)list($('#history'),history.map(h=>`${date(h.time)} · ${h.label}`));else empty($('#history'),'还没有可撤销的修改。');
    showNotice();
    await showChecklist();
    wizardRender();
    actionState();
    await showLists();
    await showSpeed();
}
let startingTimer;
function showStarting(v) {
    const secs = Math.round(v.elapsedMs / 1000), err = v.error || v.startError;
    $('#status').textContent = err ? `过滤引擎启动出错：${err}` : `过滤引擎正在启动：第 ${v.step} 步“${v.phase}”，已等待 ${secs} 秒${secs >= 60 ? '。时间过长：请在扩展管理页对 SM 净览点“重新加载”，仍不行请在“诊断与关于”复制诊断信息发给我们' : ''}`;
    $('#heroTitle').textContent = '过滤引擎启动中';$('#hero').dataset.state = 'loading';$('#siteHint').textContent = '引擎就绪后自动显示网站设置。';
    clearTimeout(startingTimer); startingTimer = setTimeout(() => refresh().catch(() => {}), 2000);
}
// Quick picks under the site box: sites that are paused right now and sites that have saved hidden elements.
async function showChips() {
    const box=$('#siteChips'),items=[];
    for(const [h,p] of Object.entries(current.pauses))items.push({h,text:`已暂停 · ${h} · ${pauseText(p)}`,kind:'warn'});
    try{filters=await send('sm:filters');}catch{/* The list is optional here. */}
    for(const [h,selectors] of filters.slice(0,6))if(!current.pauses[h])items.push({h,text:`已隐藏元素 · ${h} · ${selectors.length} 条`,kind:'ok'});
    box.replaceChildren(...items.slice(0,8).map(({h,text,kind})=>{const b=document.createElement('button');b.type='button';b.className='chip';b.dataset.kind=kind;b.textContent=text;b.onclick=()=>{$('#site').value=h;$('#checkSite').click();};return b;}));
    box.hidden=!items.length;
}
async function showLists() {
    const lists=await send('sm:lists');
    listCount=lists.length;
    if(lists.length)list($('#lists'),lists.map(x=>`${x.name || x.id} · ${x.enabled?'启用':'停用'} · 最近成功：${date(x.smSuccessAt)} · 最近尝试：${date(x.smAttemptedAt)}${x.smError?` · ${x.smError}`:''}`));
    else empty($('#lists'),'还没有导入的订阅。需要时可在“完整设置 → 过滤规则列表”里添加。');
    actionState();
}
function showFilters() {
    const needle=$('#filterSearch').value.trim().toLowerCase(); const container=$('#customFilters');container.replaceChildren();
    let count=0;const offset=filterPage*100;
    for(const [h,selectors] of filters.filter(([domain])=>!needle||domain.toLowerCase().includes(needle))) for(const selector of selectors) {
        count++;
        if(count<=offset||count>offset+100) continue;
        const row=document.createElement('div');row.className='filterRow';const text=document.createElement('code');text.textContent=`${h}##${selector}`;
        const button=document.createElement('button');button.textContent='删除';button.className='secondary';button.setAttribute('aria-label',`删除 ${h} 的规则 ${selector}`);
        button.onclick=()=>run(button,async()=>{await send('sm:removeFilter',{hostname:h,selector});filters=await send('sm:filters');showFilters();await refresh();});
        row.append(text,button);container.append(row);
    }
    const note=document.createElement('p');note.className='muted';note.textContent=count?`共 ${count} 条，第 ${filterPage+1} 页，每页 100 条。`:'没有已隐藏的元素。';container.prepend(note);$('#filterPager').hidden=count<=100;$('#filterPrev').disabled=filterPage===0;$('#filterNext').disabled=count<=(filterPage+1)*100;
}
async function preview(data) {
    pending=null;$('#applyImport').disabled=true;$('#confirmImport').checked=false;
    const result=await send('sm:preview',{data});pending=result.data;pendingBase=result.baseRevision;$('#preview').hidden=false;$('#importConfirm').hidden=false;
    const s=result.summary;
    $('#preview').textContent=`备份时间：${pending.createdAt}\n规则组 ${s.lists} · 站点设置 ${s.sites} · 已隐藏的元素 ${s.custom}\n外部订阅 ${s.subscriptions} · 高级规则 ${s.advanced?'有（请确认来源）':'无'}\n将替换当前配置并结束所有临时暂停；操作前保留本地恢复快照，失败会自动回退。\n站点例外：${JSON.stringify(pending.settings.filteringModes,null,2)}\n规则列表：${pending.settings.enabledRulesets.join(', ')}`;
}

// ---- interrupted-operation notice, first-use checklist, site recovery wizard -------------------------------------
function showNotice() {
    const box = $('#notice'), notice = current?.notice;
    delete box.dataset.copied;
    box.replaceChildren();
    if (!notice) return;
    const text = document.createElement('span'); text.textContent = notice.message;
    const ack = document.createElement('button'); ack.id = 'ackNotice'; ack.className = 'secondary'; ack.textContent = '知道了';
    ack.onclick = () => run(ack, async () => { await send('sm:ackNotice'); await refresh(); });
    box.append(text, ' ', ack);
}
const extensionDetailsUrl = () => `${/Edg\//.test(navigator.userAgent) ? 'edge' : 'chrome'}://extensions/?id=${chrome.runtime.id}`;
async function showChecklist() {
    const dismissed = (() => { try { return localStorage.getItem('sm.startDismissed') === '1'; } catch { return false; } })();
    const rulesOn = RECOMMENDED.every(id => current.enabledRulesets.includes(id));
    const chinese = current.enabledRulesets.includes('chn-0');
    const lines = [
        [rulesOn, rulesOn ? '过滤规则：广告、跟踪和中文网站规则都已开启。' : chinese ? '过滤规则：广告与跟踪规则未完整开启，点上方“开启推荐规则”。' : '过滤规则：广告与跟踪规则已在保护你；中文网站规则未开启，点上方“开启中文网站规则”。'],
        [current.hasAccess, current.hasAccess ? '网站访问权限：可用。' : '网站访问权限：不足。在扩展详情页把“网站访问权限”设为“在所有网站上”，否则其他网站不会被过滤。'],
        [null, '固定到工具栏：点浏览器工具栏的拼图图标，再点 SM 净览（绿色 S 图标）旁的图钉。之后在任何网站点它就能一键暂停。'],
    ];
    $('#startChecks').replaceChildren(...lines.map(([ok, text]) => { const li = document.createElement('li'); li.textContent = text; if (ok !== null) li.dataset.ok = String(ok); return li; }));
    $('#recommended').textContent = chinese ? '开启推荐规则' : '开启中文网站规则';
    $('#openExtDetails').hidden = current.hasAccess;
    // Show until everything is in place or the user dismisses it; permission trouble is never hidden by "dismissed".
    $('#start').hidden = dismissed && rulesOn && current.hasAccess;
    let capacity = `已启用 ${current.enabledRulesets.length} 组规则（浏览器上限 ${current.maxNumberOfEnabledRulesets} 组）`;
    try { if (chrome.declarativeNetRequest.getAvailableStaticRuleCount) capacity += `；浏览器还可启用约 ${await chrome.declarativeNetRequest.getAvailableStaticRuleCount()} 条静态规则`; } catch { /* Not available in this browser. */ }
    $('#ruleCapacity').textContent = `${capacity}。接近上限时新增规则组可能失败，系统会提示。`;
}
const wizard = { step: 0 };
function wizardRender() {
    if (wizard.step !== 0) $('#wizard').open = true;
    const body = $('#wizardBody');
    body.replaceChildren();
    const valid = Boolean(current?.hostname);
    const say = text => { const p = document.createElement('p'); p.textContent = text; body.append(p); };
    const row = document.createElement('div'); row.className = 'actions';
    const button = (id, label, fn, secondary = true) => { const b = document.createElement('button'); b.id = id; b.textContent = label; if (secondary) b.className = 'secondary'; b.onclick = () => run(b, fn); row.append(b); return b; };
    const host = current?.hostname;
    const level = current?.level ?? 2;
    if (!valid && wizard.step !== 0) wizard.step = 0;
    switch (wizard.step) {
    case 0:
        say(valid ? `当前网站：${host}。按“暂停 → 降低一档 → 反馈”的顺序排查，每一步都可恢复。` : '请先在上方输入出现异常的网站并点击“查看”。');
        button('wizStart', '第 1 步：暂停此站点 10 分钟', async () => { wizard.level = level; await send('sm:pause', {hostname: host, duration: '10m'}); wizard.step = 1; await refresh(); }, false).disabled = !valid;
        break;
    case 1:
        say(`已暂停 ${host} 10 分钟并刷新网页。请切换到那个网页看一下：现在正常了吗？`);
        button('wizFixed', '正常了', async () => { wizard.step = 2; wizardRender(); }, false);
        button('wizStill', '仍然异常', async () => { wizard.step = 3; wizardRender(); });
        break;
    case 2:
        {   // While paused the site reads as "不过滤"; the level before the pause is what can be lowered.
            const base = wizard.level ?? 2;
            say(base > 1 ? `问题与过滤有关。可以只对 ${host} 从“${modeNames[base]}”降低一档并恢复保护，其他网站不受影响。` : `问题与过滤有关。此站点已经是“${modeNames[base]}”，建议提交反馈。`);
            if (base > 1) button('wizLower', `降低到“${modeNames[base - 1]}”并恢复保护`, async () => { await send('sm:setMode', {hostname: host, level: base - 1}); wizard.step = 4; await refresh(); }, false);
        }
        button('wizReport', '反馈这个网站', async () => { $('#issueKind').value = '网页功能异常'; location.hash = '#feedback'; });
        break;
    case 3:
        say('暂停后仍然异常，多半与过滤无关（网站本身、网络或其他扩展）。建议恢复保护。');
        button('wizResume', '恢复保护', async () => { await send('sm:resume', {hostname: host}); wizard.step = 5; await refresh(); }, false);
        break;
    case 4:
        say(`已把 ${host} 调整为“${modeNames[level]}”。网页现在正常吗？`);
        button('wizDone', '正常，完成', async () => { wizard.step = 5; wizardRender(); }, false);
        button('wizPauseAgain', '仍异常：暂停并反馈', async () => { await send('sm:pause', {hostname: host, duration: '10m'}); $('#issueKind').value = '网页功能异常'; location.hash = '#feedback'; wizard.step = 5; await refresh(); });
        break;
    default:
        say('排查结束。可随时再次开始。'); button('wizAgain', '重新开始', async () => { wizard.step = 0; wizardRender(); });
    }
    body.append(row);
}
$('#startDone').onclick = () => { try { localStorage.setItem('sm.startDismissed', '1'); } catch { /* Private mode: keep showing. */ } $('#start').hidden = true; };
$('#openExtDetails').onclick = event => run(event.currentTarget, async () => { await chrome.tabs.create({url: extensionDetailsUrl()}); });
// Local diagnostics for support: versions, permissions and states only (no URLs, rule text or history).
on('#copyDiagnostics',async()=>{
    // Works even when the engine never finished starting: everything here is read without the worker's help.
    await Promise.race([refresh().catch(()=>{}),wait(3000)]);
    const local=await chrome.storage.local.get(['sm.popupTimings','sm.engineStart','sm.startError']);
    const release=current?.release??await fetch(chrome.runtime.getURL('sm/release.json')).then(r=>r.json()).catch(()=>({}));
    const c=current||{};
    const text=JSON.stringify({product:release.productVersion,extension:chrome.runtime.getManifest().version,engine:release.engineVersion,browser:navigator.userAgent.match(/(Edg|Chrome)\/[\d.]+/g)?.join(' ')||'unknown',
        engineAnswered:Boolean(current),siteAccess:c.hasAccess??null,userScripts:c.userScripts??null,enabledRulesetCount:c.enabledRulesets?.length??null,defaultMode:current?modeNames[c.defaultFilteringMode]:null,pausedSites:c.pauses?Object.keys(c.pauses).length:null,
        startError:c.startError||local['sm.startError']||null,lastNotice:c.notice?.message??null,popupTimings:local['sm.popupTimings']||[],engineStart:local['sm.engineStart']||null,fileProbe:window.smProbe||null,time:new Date().toISOString()},null,2);
    await navigator.clipboard.writeText(text);$('#notice').textContent='诊断信息已复制。';$('#notice').dataset.copied='1';setTimeout(()=>{if($('#notice').dataset.copied==='1'){delete $('#notice').dataset.copied;$('#notice').textContent='';}},4000);
});
// ---- local popup speed log and file-read probe (diagnostics page) ------------------------------------------
const median=a=>{const v=a.filter(x=>Number.isFinite(x)).sort((x,y)=>x-y);return v.length?v[Math.floor((v.length-1)/2)]:null;};
const maxOf=a=>{const v=a.filter(x=>Number.isFinite(x));return v.length?Math.max(...v):null;};
async function showSpeed(){
    const samples=(await chrome.storage.local.get('sm.popupTimings'))['sm.popupTimings']||[];
    const start=(await chrome.storage.local.get('sm.engineStart'))['sm.engineStart'];
    const startLine=start?`最近一次较慢的引擎启动（${new Date(start.startedWall).toLocaleString()}）：${start.phases.map(p=>`${p.name} ${(p.atMs/1000).toFixed(1)}s`).join(' → ')}${start.error?`；错误：${start.error}`:''}`:null;
    if(!samples.length){if(startLine)list($('#speedSummary'),[startLine]);else empty($('#speedSummary'),'还没有记录。点几次工具栏的 SM 图标后再刷新本页。');return null;}
    const row=(label,key)=>`${label}：中位 ${median(samples.map(s=>s[key]))??'—'} ms，最慢 ${maxOf(samples.map(s=>s[key]))??'—'} ms`;
    const woke=samples.filter(s=>s.wokeWorker).length;
    list($('#speedSummary'),[`最近 ${samples.length} 次打开，其中 ${woke} 次需要唤醒后台`,row('从开始加载到显示保护状态','stateVisibleMs'),row('读取弹窗文件','fileReadMs'),row('等待后台引擎就绪','waitForInitMs'),row('与后台往返','roundTripMs'),...(startLine?[startLine]:[])]);
    return samples;
}
async function probeFiles(){
    const files=['sm/popup.html','sm/core.mjs','js/background.bundle.js','rulesets/generic-details.json','rulesets/main/easylist.json','_locales/zh_CN/messages.json'];const out=[];
    for(const f of files){const t=performance.now();const r=await fetch(chrome.runtime.getURL(f),{cache:'no-store'});const b=await r.arrayBuffer();out.push({file:f,ms:Math.round(performance.now()-t),kb:Math.round(b.byteLength/1024)});}
    return out;
}
on('#probeFiles',async()=>{const rounds=[];for(let i=0;i<3;i++)rounds.push(await probeFiles());
    const first=rounds[0],worst=Math.max(...rounds.flat().map(x=>x.ms));
    $('#probeResult').textContent=`第一次读取：${first.map(x=>`${x.file.split('/').pop()} ${x.ms} ms`).join('，')}。三轮最慢 ${worst} ms。`+(worst>200?'读取明显偏慢：扩展文件夹很可能放在 OneDrive 等同步目录，或文件只保存在云端。建议在资源管理器里对该文件夹选“始终保留在此设备上”，或移到不同步的本地文件夹后重新加载。':'文件读取正常，慢不在磁盘这一段。');
    window.smProbe=rounds;});
on('#clearSpeed',async()=>{await chrome.storage.local.remove('sm.popupTimings');await showSpeed();});
on('#refresh',refresh);on('#checkSite',refresh);
$('#site').addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();$('#checkSite').click();}});
$('#site').addEventListener('input',actionState);
on('#recommended',async()=>{await send('sm:preset',{preset:'recommended'});await refresh();});
// One tap switches the site's mode (the worker refreshes the site); arrow keys move between the four choices.
for(const b of document.querySelectorAll('#modeSeg button')){
    b.addEventListener('click',event=>{const level=Number(b.dataset.level);if(!current||b.getAttribute('aria-checked')==='true')return;run(event.currentTarget,async()=>{await send('sm:setMode',{hostname:host(),level});await refresh();});});
    b.addEventListener('keydown',event=>{const all=[...document.querySelectorAll('#modeSeg button')].filter(x=>!x.disabled),i=all.indexOf(b),step={ArrowRight:1,ArrowDown:1,ArrowLeft:-1,ArrowUp:-1}[event.key];if(!step||i<0)return;event.preventDefault();all[(i+step+all.length)%all.length].focus();});
}
// Rule-group switches: a failed change puts the switch back to what the browser actually has.
for(const [id,preset] of [['#chineseSwitch','chinese'],['#annoyancesSwitch','annoyances'],['#hideCookiesSwitch','cookies'],['#aiSwitch','ai']])$(id).onchange=event=>run(event.currentTarget,async()=>{try{await send('sm:preset',{preset,enabled:$(id).checked});await refresh();$(id).checked=switchWanted[id]();}catch(error){await refresh().catch(()=>{});$(id).checked=switchWanted[id]();throw error;}});
on('#pause10',async()=>{await send('sm:pause',{hostname:host(),duration:'10m'});await refresh();});
on('#pause1h',async()=>{await send('sm:pause',{hostname:host(),duration:'1h'});await refresh();});
on('#pauseSession',async()=>{await send('sm:pause',{hostname:host(),duration:'session'});await refresh();});
on('#resume',async()=>{await send('sm:resume',{hostname:host()});await refresh();});
$('#cookies').onchange=event=>run(event.currentTarget,async()=>{await send('sm:cookieToggle',{enabled:$('#cookies').checked});await refresh();});
on('#updateLists',async()=>{
    $('#cancelUpdate').disabled=false;$('#cancelUpdate').hidden=false;
    const timer=setInterval(async()=>{try{const job=await send('sm:updateProgress');$('#updateStatus').textContent=job.state==='committing'?'正在编译并提交规则…':`正在下载：${job.files} 个文件，${Math.round(job.bytes/1024)} KB`;
    $('#cancelUpdate').disabled=job.state!=='downloading';}catch{}},500);
    try{await send('sm:updateLists');await showLists();$('#updateStatus').textContent='订阅更新尝试结束；请查看每项订阅的成功时间和错误记录。失败时保留上次可用规则。';}
    finally{clearInterval(timer);$('#cancelUpdate').disabled=true;$('#cancelUpdate').hidden=true;}
});
on('#cancelUpdate',async()=>{await send('sm:cancelUpdate');$('#updateStatus').textContent='下载已取消，当前规则保留。';});
on('#checkUpdate',async()=>{
    const result=await chrome.runtime.requestUpdateCheck();
    $('#updateStatus').textContent = result.status==='update_available'?`浏览器检测到新版本 ${result.version}，等待浏览器更新。`:result.status==='throttled'?'浏览器限制了本次检查，请稍后再试。':'浏览器未报告可用更新。本地加载版请前往发布页下载；这不证明发布页没有新版本。';
});
let filterPage=0,searchTimer;
async function loadFilters(){try{filters=await send('sm:filters');}catch{/* Shown as empty; the refresh button retries. */}filterPage=0;showFilters();}
on('#loadFilters',loadFilters);$('#filterSearch').oninput=()=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>{filterPage=0;showFilters();},150);};
on('#filterPrev',()=>{filterPage=Math.max(0,filterPage-1);showFilters();});on('#filterNext',()=>{filterPage++;showFilters();});
on('#undo',async()=>{await send('sm:undo');await refresh();filters=await send('sm:filters');showFilters();});
on('#clearHistory',async()=>{if(!armed($('#clearHistory'),'再点一次确认清除（设置保留）'))return 'armed';await send('sm:clearRecords');await refresh();});
on('#export',async()=>{if(Object.keys(current.pauses).length)throw new Error('请先恢复临时暂停的网站，再导出持久配置');download('sm-jinglan-config.json',await send('sm:snapshot'));});
on('#recovery',async()=>{const data=await send('sm:recovery');if(!data)throw new Error('尚无恢复快照');download('sm-jinglan-recovery.json',data);});
$('#import').onchange=event=>run(event.currentTarget,async()=>{
    pending=null;$('#applyImport').disabled=true;
    const file=event.target.files[0];if(!file)return;$('#importName').textContent=file.name;if(file.size>500000)throw new Error('文件超过 500 KB');await preview(JSON.parse(await file.text()));
});
$('#confirmImport').onchange=()=>{$('#applyImport').disabled=!pending||!$('#confirmImport').checked;};
on('#applyImport',async()=>{if(!pending||!$('#confirmImport').checked)throw new Error('请先预览并确认');await send('sm:restore',{data:pending,baseRevision:pendingBase});pending=null;$('#confirmImport').checked=false;await refresh();$('#preview').textContent='导入完成，并已读回验证。';});
$('#syncEnabled').onchange=event=>run(event.currentTarget,async()=>{await send('sm:syncEnable',{enabled:$('#syncEnabled').checked});cloudRead=false;await refresh();});
on('#syncRead',async()=>{const cloud=await send('sm:syncRead');cloudRevision=cloud?.revision??null;cloudRead=true;$('#syncStatus').textContent=cloud?`已读取版本 ${cloud.revision}；未应用。请检查下方备份预览并确认。`:'同步存储当前没有配置。';if(cloud)await preview(cloud.data);});
on('#syncWrite',async()=>{if(!cloudRead)throw new Error('请先读取云端，避免覆盖未知配置');if(!armed($('#syncWrite'),'再点一次：替换云端配置'))return 'armed';const cloud=await send('sm:syncWrite',{expectedRevision:cloudRevision});cloudRevision=cloud.revision;$('#syncStatus').textContent=`同步存储已写入并读回：${cloud.revision}。其他设备接收情况未验证。`;});
on('#syncDelete',async()=>{if(!armed($('#syncDelete'),'再点一次确认删除（本机保留）'))return 'armed';await send('sm:syncDelete');cloudRead=false;$('#syncStatus').textContent='已删除同步存储中的配置。';});
on('#generateReport',async()=>{await refresh();$('#report').value=tr(reportText({site:current.hostname,version:current.release.productVersion,engine:current.release.engineVersion,mode:current.level,rulesets:current.enabledRulesets.length,permissions:current.hasAccess,kind:$('#issueKind').value,description:$('#description').value}));$('#reportBlock').hidden=false;actionState();});
on('#copyReport',async()=>{if(!$('#report').value)throw new Error('请先生成报告');await navigator.clipboard.writeText($('#report').value);});
on('#downloadReport',async()=>{if(!$('#report').value)throw new Error('请先生成报告');download('sm-jinglan-report.txt',$('#report').value,'text/plain');});
// Opens the user's own mail program with the reviewed report; nothing is sent until they press send there.
on('#mailReport',async()=>{if(!$('#report').value)throw new Error('请先生成并检查报告');const a=document.createElement('a');a.href=`mailto:${current.release.supportContact}?subject=${encodeURIComponent(tr(`[SM 净览] ${$('#issueKind').value}`))}&body=${encodeURIComponent($('#report').value.slice(0,1500))}`;a.click();});
on('#sendReport',async()=>{const repo=current.release.repository;if(!repo)throw new Error('尚未配置提交渠道，请复制报告');if(!$('#report').value)throw new Error('请先生成并检查报告');const url=new URL(`${repo}/issues/new`);url.searchParams.set('title',`[SM 净览] ${$('#issueKind').value}`);url.searchParams.set('body',$('#report').value);await chrome.tabs.create({url:url.href});});
const params=new URLSearchParams(location.search);if(params.get('site'))$('#site').value=params.get('site');if(params.get('issue')==='broken')$('#issueKind').value='网页功能异常';
$('#pickImport').onclick=()=>$('#import').click();
$('#syncEnabled').addEventListener('change',actionState);
// One page at a time; the hash picks it (report.html and the popup link straight to #feedback).
const PAGES=['protection','rules','migration','feedback','about'];
function route(){const id=PAGES.includes(location.hash.slice(1))?location.hash.slice(1):'protection';
    for(const page of PAGES)document.getElementById(page).hidden=page!==id;
    for(const a of document.querySelectorAll('nav a[data-page]')){if(a.dataset.page===id)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');}
    document.title=`SM 净览 · ${document.getElementById(id).dataset.title}`;scrollTo(0,0);if(id==='about')showSpeed().catch(()=>{});if(id==='rules')loadFilters();}
addEventListener('hashchange',route);route();
// Interface language: automatic by default; the choice is kept per browser profile (see sm/i18n.js).
$('#langSelect').value=window.smI18n?.choice ?? 'auto';
$('#langSelect').onchange=() => { window.smI18n?.setChoice($('#langSelect').value); location.reload(); };
run($('#refresh'),refresh);
