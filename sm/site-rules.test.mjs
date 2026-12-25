import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {mergeSiteRules} from './site-rules.mjs';
const json=async f=>JSON.parse(await readFile(new URL(f,import.meta.url),'utf8'));
// The lookup the engine does for one hostname: binary search over (length, then text).
function lookup(d,host){let l=0,r=d.hostnames.length;while(l<r){const i=l+r>>>1,c=d.hostnames[i];const x=host.length-c.length||(host===c?0:host<c?-1:1);if(x===0)return JSON.parse(`[${d.selectorLists[d.selectorListRefs[i]]}]`).map(n=>n>=0?d.selectors[n]:`!${d.selectors[~n]}`);if(x<0)r=i;else l=i+1;}return null;}
test('site rules are found by the engine lookup and leave every other site as it was',async()=>{
    const {rules}=await json('./site-rules.json'),before=await json('../chromium/rulesets/scripting/specific/easylist.json');
    const after=mergeSiteRules(structuredClone(before),rules);
    for(const r of rules){const got=lookup(after,r.host);for(const s of r.hide??[])assert.ok(got.includes(s),`${r.host} ${s}`);for(const s of r.keep??[])assert.ok(got.includes(`!${s}`),`${r.host} !${s}`);for(const s of lookup(before,r.host)??[])assert.ok(got.includes(s),`${r.host} keeps ${s}`);assert.ok(r.why,`${r.host} says why`);}
    const own=new Set(rules.map(r=>r.host));
    for(const h of before.hostnames)if(!own.has(h))assert.deepEqual(lookup(after,h),lookup(before,h));
});
test('a changed upstream format or a malformed rule stops the build',()=>{
    assert.throws(()=>mergeSiteRules({hostnames:[]},[]),/Upstream changed/);
    const d=()=>({selectors:[],selectorLists:[],hostnames:[],selectorListRefs:[]});
    assert.throws(()=>mergeSiteRules(d(),[{host:'*',hide:['.x']}]),/Invalid/);assert.throws(()=>mergeSiteRules(d(),[{host:'a.com'}]),/Invalid/);
    assert.throws(()=>mergeSiteRules(d(),[{host:'a.com',hide:['{"selector":"a","action":["style","x"]}']}]),/only hide/);
});
