// Adds SM's own per-site hiding rules to one of the engine's compiled "specific" rule files. GPL-3.0-or-later.
// File format (see chromium/js/scripting/css-specific.js): `hostnames` is sorted by length, then alphabetically;
// selectorListRefs[i] points hostnames[i] at a selectorLists entry, a comma-separated list of selector indexes
// (a negative index ~i is an exception: that selector is not applied on the site).
export function mergeSiteRules(data, rules) {
    const { selectors, selectorLists, hostnames, selectorListRefs } = data;
    if (![selectors, selectorLists, hostnames, selectorListRefs].every(Array.isArray) || hostnames.length !== selectorListRefs.length) throw new Error('Upstream changed: compiled per-site rule format');
    const index = new Map(selectors.map((s, i) => [s, i]));
    const indexOf = s => { if (!index.has(s)) { index.set(s, selectors.length); selectors.push(s); } return index.get(s); };
    const order = (a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);
    const byHost = new Map(hostnames.map((h, i) => [h, selectorLists[selectorListRefs[i]]]));
    for (const { host, hide = [], keep = [] } of rules) {
        if (!/^[a-z0-9.-]+\.[a-z]+$/.test(host) || !hide.length && !keep.length) throw new Error(`Invalid site rule: ${host}`);
        // Hiding only: a compiled procedural or style action would start with '{'.
        if ([...hide, ...keep].some(s => typeof s !== 'string' || !s || /[{}]/.test(s))) throw new Error(`Site rules may only hide elements: ${host}`);
        const add = [...hide.map(indexOf), ...keep.map(s => ~indexOf(s))];
        byHost.set(host, [...new Set([...(byHost.get(host)?.split(',').map(Number) ?? []), ...add])].join(','));
    }
    const lists = new Map(selectorLists.map((l, i) => [l, i]));
    data.hostnames = [...byHost.keys()].sort(order);
    data.selectorListRefs = data.hostnames.map(h => { const l = byHost.get(h); if (!lists.has(l)) { lists.set(l, selectorLists.length); selectorLists.push(l); } return lists.get(l); });
    return data;
}
