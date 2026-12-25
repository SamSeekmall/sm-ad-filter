// Opt-in, narrowly matched CMP reject buttons. GPL-3.0-or-later.
(() => {
    if (window !== window.top) return;
    const adapters = [
        {provider:'OneTrust',container:'#onetrust-banner-sdk',button:'#onetrust-reject-all-handler'},
        {provider:'Cookiebot',container:'#CybotCookiebotDialog',button:'#CybotCookiebotDialogBodyButtonDecline'},
        {provider:'Didomi',container:'#didomi-notice, #didomi-popup',button:'#didomi-notice-disagree-button'},
        {provider:'CookieYes',container:'.cky-consent-container',button:'.cky-btn-reject'},
        {provider:'Complianz',container:'.cmplz-cookiebanner',button:'.cmplz-deny'},
    ];
    const attempted = new Set();
    let busy = false;
    const visible = el => el && el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
    async function check() {
        if (busy) return;
        busy = true;
        try {
            for (const a of adapters) {
                if (attempted.has(a.provider)) continue;
                const box = document.querySelector(a.container);
                const button = box?.querySelector(a.button);
                if (!visible(box) || !visible(button) || button.disabled || button.tagName !== 'BUTTON') continue;
                const text = (button.textContent || button.getAttribute('aria-label') || '').trim();
                if (!/reject|decline|deny|disagree|refuse|without accepting|拒绝|全部拒絕|拒絕全部/i.test(text) || /^(accept|agree|allow)|accept all|allow all|subscri|purchase|\bpay\b|接受|同意全部/i.test(text)) continue;
                const permission = await chrome.runtime.sendMessage({what:'sm:cookieAllowed'});
                if (!permission?.ok || permission.data !== true) { observer.disconnect(); return; }
                if (!button.isConnected || !visible(button)) continue;
                attempted.add(a.provider); button.click();
                if(attempted.size===adapters.length)observer.disconnect();
                setTimeout(() => chrome.runtime.sendMessage({what:'sm:cookieResult',provider:a.provider,closed:!visible(box)}).catch(() => {}),800);
            }
        } catch { } finally { busy = false; }
    }
    let timer;
    const observer = new MutationObserver(() => { if (!timer) timer = setTimeout(() => { timer = null; check(); },350); });
    // Default-off feature: read the opt-in flag from storage so ordinary page loads never wake the service worker.
    chrome.storage.local.get('sm.cookieReject').then(stored => stored?.['sm.cookieReject'] === true ? chrome.runtime.sendMessage({what:'sm:cookieAllowed'}) : null).then(answer => {
        if (answer?.data !== true) return;
        check(); observer.observe(document.documentElement,{childList:true,subtree:true});
        setTimeout(() => { observer.disconnect(); clearTimeout(timer); },30000);
    }).catch(() => {});
})();
