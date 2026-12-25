// Live-page audit: which ads are still visible with the extension, and which pages look worse with it.
//   node sm/live-audit.mjs [--shard 1/4] [--only id,id]
// Public, read-only page loads in isolated profiles; never logs in, plays, submits, buys or answers a verification page.
// Needs internet access and a display (xvfb-run). Results are evidence for rule work, not a claimed blocking rate.
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const root = process.cwd();
process.env.PLAYWRIGHT_BROWSERS_PATH ??= path.join(root, 'build/qa/browsers');
const { chromium } = await import('../build/qa/node_modules/playwright/index.mjs');
const arg = name => { const i = process.argv.indexOf(name); return i < 0 ? '' : process.argv[i + 1]; };
const out = path.join(root, 'build/qa-live-audit');
await mkdir(out, { recursive: true });
let sites = JSON.parse(await readFile(new URL('./live-audit-sites.json', import.meta.url), 'utf8')).sites;
if (arg('--only')) sites = sites.filter(s => arg('--only').split(',').includes(s.id));
if (arg('--shard')) { const [n, of] = arg('--shard').split('/').map(Number); sites = sites.filter((_, i) => i % of === n - 1); }
const AD_HOST = /(^|\.)(doubleclick\.net|googlesyndication\.com|googleadservices\.com|adservice\.google\.com|amazon-adsystem\.com|criteo\.(com|net)|taboola\.com|outbrain\.com|pubmatic\.com|rubiconproject\.com|adnxs\.com|openx\.net|casalemedia\.com|teads\.tv|3lift\.com|sharethrough\.com|smartadserver\.com|yieldmo\.com|mgid\.com|revcontent\.com|adsafeprotected\.com|moatads\.com|media\.net|innity\.(net|com)|adskeeper\.com|popads\.net|propellerads\.com|pos\.baidu\.com|cpro\.baidustatic\.com|tanx\.com|gdt\.qq\.com|e\.qq\.com|l\.qq\.com|adsame\.com|allyes\.com|mediav\.com|miaozhen\.com|admaster\.com\.cn|sax\.sina\.com\.cn|sax\w*\.sina\.\w+|g\.163\.com|adgeo\.corp\.163\.com|union\.sogou\.com)$/i;
const CHALLENGE = /captcha|verify you are human|access denied|unusual traffic|robot check|are you a robot|just a moment|checking your browser|请完成验证|安全验证|访问异常/i;
async function visit(context, site) {
    const page = await context.newPage();
    const adOk = new Map(); let blocked = 0, pageErrors = 0;
    page.on('pageerror', () => pageErrors++);
    page.on('requestfailed', r => { if (/BLOCKED_BY_CLIENT/.test(r.failure()?.errorText ?? '')) blocked++; });
    page.on('requestfinished', r => { try { const h = new URL(r.url()).hostname; if (AD_HOST.test(h)) adOk.set(h, (adOk.get(h) ?? 0) + 1); } catch { } });
    try {
        const response = await page.goto(site.url, { waitUntil: 'domcontentloaded', timeout: 25000 });
        await page.waitForTimeout(3500);
        for (let i = 0; i < 4; i++) { await page.evaluate(() => scrollBy(0, innerHeight)).catch(() => {}); await page.waitForTimeout(500); }
        const scrollable = await page.evaluate(() => scrollY > 50 || document.documentElement.scrollHeight <= innerHeight + 50).catch(() => null);
        await page.evaluate(() => scrollTo(0, 0)).catch(() => {});
        await page.waitForTimeout(700);
        const seen = await page.evaluate(() => {
            const big = e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width >= 60 && r.height >= 40 && s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.05 ? `${Math.round(r.width)}x${Math.round(r.height)}@${Math.round(r.top + scrollY)}` : ''; };
            const name = e => `${e.tagName.toLowerCase()}${e.id ? '#' + e.id : ''}${typeof e.className === 'string' && e.className.trim() ? '.' + e.className.trim().split(/\s+/).slice(0, 3).join('.') : ''}`.slice(0, 110);
            const nodes = new Set(document.querySelectorAll('iframe[src*="doubleclick"],iframe[src*="googlesyndication"],iframe[id^="google_ads_iframe"],ins.adsbygoogle,[id^="div-gpt-ad"],[data-ad-slot],[id^="taboola-"],.OUTBRAIN,iframe[src*="pos.baidu"],iframe[src*="tanx"],[class~="ad"],[class~="ads"],[class~="advert"],[class~="advertisement"],[class*="ad-banner" i],[class*="adsbox" i],[class*="ad-container" i],[class*="ad-slot" i],[class*="ad-wrapper" i],[class*="gg_" i],[id^="ad_"],[id^="ad-"],[class*="adbox" i],[aria-label="Advertisement"]'));
            const slots = [];
            for (const e of nodes) { const size = big(e); if (!size || slots.length >= 15 || [...nodes].some(o => o !== e && o.contains(e))) continue; slots.push({ el: name(e), size, empty: !e.innerText?.trim() && !e.querySelector('img,iframe,video,canvas,svg'), text: (e.innerText ?? '').trim().replace(/\s+/g, ' ').slice(0, 50) }); }
            // Labels the page itself prints on ads.
            const labels = [];
            const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
            for (let n = walker.nextNode(); n && labels.length < 12; n = walker.nextNode()) if (/^\s*(广告|廣告|推广|赞助|Ad|Ads|Advertisement|ADVERTISEMENT|Sponsored|Promoted)\s*$/.test(n.data)) { const p = n.parentElement, r = p.getBoundingClientRect(); if (r.width && r.height && getComputedStyle(p).visibility !== 'hidden') labels.push(`${n.data.trim()} ${name(p)} < ${name(p.parentElement ?? p)} @${Math.round(r.top + scrollY)}`); }
            const images = [...document.images].filter(i => i.complete && i.naturalWidth > 1 && i.getBoundingClientRect().width > 40).length;
            const mid = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
            let cover = ''; for (let e = mid; e && e !== document.body; e = e.parentElement) if (getComputedStyle(e).position === 'fixed') { const r = e.getBoundingClientRect(); if (r.width * r.height > innerWidth * innerHeight * 0.25) cover = `${name(e)} "${(e.innerText ?? '').trim().replace(/\s+/g, ' ').slice(0, 60)}"`; }
            return { chars: document.body.innerText.length, title: document.title, head: document.body.innerText.slice(0, 1500), slots, labels, images, cover };
        });
        // A story page usually carries more ads than the front page: remember one link to follow.
        const story = site.follow ? await page.evaluate(() => { const base = location.hostname.split('.').slice(-2).join('.'); const a = [...document.links].find(a => a.hostname.endsWith(base) && a.innerText.trim().length > 24 && /\d{4}|[a-z]+-[a-z]+-[a-z]+/.test(a.pathname)); return a?.href.split('#')[0]; }) : undefined;
        const { head, ...rest } = seen;
        const shot = `${site.id}-${context.smLabel}.jpg`;
        await page.screenshot({ path: path.join(out, shot), type: 'jpeg', quality: 45 });
        return { http: response?.status(), host: new URL(page.url()).hostname, challenge: CHALLENGE.test(`${seen.title} ${head}`), ...rest, story, scrollable, blocked, pageErrors, adHosts: Object.fromEntries(adOk) };
    } catch (error) { return { error: error.message.split('\n')[0] }; }
    finally { await page.close().catch(() => {}); }
}
async function session(filtered) {
    const ext = path.join(root, 'build/sm-ad-filter');
    const context = await chromium.launchPersistentContext(path.join(tmpdir(), `sm-live-${filtered}-${crypto.randomUUID()}`), { channel: 'chromium', headless: false, viewport: { width: 1280, height: 900 }, args: ['--mute-audio', ...(filtered ? [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`] : [])] });
    context.smLabel = filtered ? 'on' : 'off';
    context.setDefaultTimeout(15000);
    if (filtered) {
        const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker', { timeout: 20000 });
        const control = await context.newPage();
        await control.goto(`chrome-extension://${new URL(worker.url()).host}/welcome.html`);
        await control.locator('#hero[data-state=ok]').waitFor({ timeout: 45000 });
        // The recommended set, as offered on the first-use page.
        const answer = await control.evaluate(() => chrome.runtime.sendMessage({ what: 'sm:preset', preset: 'recommended' }));
        if (!answer?.ok) throw new Error(`recommended rules not enabled: ${answer?.error}`);
        await control.close();
    }
    return context;
}
const [off, on] = [await session(false), await session(true)];
const rows = [];
const queue = [...sites];
await Promise.all([1, 2].map(async () => {
    for (let site = queue.shift(); site; site = queue.shift()) {
        const [baseline, filtered] = await Promise.all([visit(off, site), visit(on, site)]);
        const flags = [];
        if (baseline.error || baseline.challenge) flags.push('NOT_COMPARABLE');
        else if (filtered.error || filtered.challenge) flags.push('BROKEN?');
        else {
            if (filtered.slots.some(s => !s.empty)) flags.push('AD_LEFT?');
            if (filtered.slots.some(s => s.empty)) flags.push('GAP?');
            if (filtered.labels.length) flags.push('LABEL_LEFT?');
            if (Object.keys(filtered.adHosts).length) flags.push('AD_HOST');
            if (baseline.chars > 300 && filtered.chars < baseline.chars * 0.7) flags.push('LESS_TEXT');
            if (baseline.images > 8 && filtered.images < baseline.images * 0.5) flags.push('FEWER_IMAGES');
            if (baseline.scrollable && filtered.scrollable === false) flags.push('SCROLL_LOCKED');
            if (filtered.cover && !baseline.cover) flags.push('NEW_OVERLAY');
            if (/adblock|ad blocker|广告拦截|广告屏蔽|关闭.{0,6}拦截/i.test(filtered.cover)) flags.push('ANTI_ADBLOCK');
        }
        if (baseline.story) queue.push({ id: `${site.id}-story`, url: baseline.story });
        const row = { id: site.id, url: site.url, flags, baseline, filtered };
        rows.push(row);
        console.log('AUDIT ' + JSON.stringify(row));
    }
}));
await Promise.all([off.close(), on.close()]);
await writeFile(path.join(out, `results${arg('--shard').replace('/', '-of-')}.json`), JSON.stringify(rows, null, 2));
