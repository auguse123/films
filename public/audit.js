// Audit des abonnements (pur, testé avec node:test) : pour chaque abonnement payant, ce que ma liste
// y trouve, ce qu'on ne trouve que là, ce qui part bientôt ; et les services non souscrits qui ont le plus
// de titres de ma liste. Utilisé par app.js (onglet « Mes abos » de Ma liste).

// Nom de base d'un service : « Netflix Standard with Ads », « Amazon Prime Video with Ads »,
// « Paramount Plus Premium » → même service que l'offre de base.
export const serviceBase = (name) => String(name || '').toLowerCase()
  .replace(/\s+(standard\s+)?(avec|with)\s+(pub|ads).*$/, '')
  .replace(/\s+(premium|basic|essential)$/, '')
  .replace(/^amazon\s+/, '')
  .replace(/\s*\(.*\)$/, '')
  .trim();

const HOSTS = { canal: { id: 381, name: 'Canal+' } };

// Abonnements payants regroupés : un service inclus dans un autre (via) rejoint son hôte ; les variantes
// d'un même service (avec pub, Premium) sont fusionnées, y compris avec une variante incluse ailleurs.
//   providers : réglages [{ id, name, logo, via }] ; isFreeId : (id) => service gratuit.
// → [{ key, name, logo, ids: [ids], members: [noms] }]
export function subscriptionGroups(providers = [], isFreeId = () => false) {
  const paid = providers.filter((p) => !isFreeId(p.id));
  const viaOfBase = new Map(paid.filter((p) => p.via).map((p) => [serviceBase(p.name), p.via]));
  const groups = new Map();
  for (const p of paid) {
    const via = p.via || viaOfBase.get(serviceBase(p.name)) || Object.keys(HOSTS).find((k) => HOSTS[k].id === p.id);
    const host = via && HOSTS[via];
    const key = host ? `via:${via}` : serviceBase(p.name);
    if (!groups.has(key)) groups.set(key, { key, name: host ? host.name : p.name, logo: null, ids: [], members: [] });
    const g = groups.get(key);
    g.ids.push(p.id);
    if (host && p.id === host.id) g.logo = p.logo;
    if (!host && (!g.logo || p.name.length < g.name.length)) { g.logo = p.logo; g.name = p.name; }
    if (!(host && p.id === host.id) && !g.members.some((n) => serviceBase(n) === serviceBase(p.name))) g.members.push(p.name);
  }
  // L'hôte lui-même coché (Canal+) : son logo ; sinon celui du premier service inclus.
  for (const g of groups.values()) if (!g.logo) g.logo = providers.find((p) => p.id === g.ids[0])?.logo || null;
  return [...groups.values()];
}

// titles : [{ item, mine: [ids des services cochés qui l'ont], freeElsewhere: bool, leaving: [{ id, until }],
//             others: [{ id, name, logo }] (abonnements non souscrits) }]
// today : AAAA-MM-JJ ; soonDays : horizon des départs.
// → { groups: [{ ...groupe, titles, only, leaving, verdict }], missing: [{ name, logo, titles }] }
export function auditSubscriptions(groups, titles, today, soonDays = 30) {
  const limit = new Date(`${today}T00:00:00Z`);
  limit.setUTCDate(limit.getUTCDate() + soonDays);
  const horizon = limit.toISOString().slice(0, 10);
  const groupOf = (id) => groups.find((g) => g.ids.includes(id));
  const out = groups.map((g) => ({ ...g, titles: [], only: [], leaving: [] }));
  const byKey = new Map(out.map((g) => [g.key, g]));
  const missing = new Map();
  for (const t of titles) {
    const keys = [...new Set(t.mine.map((id) => groupOf(id)?.key).filter(Boolean))];
    // Vu aussi dans un service gratuit coché (replay, Arte…) : rien de perdu en résiliant.
    const freeMine = t.mine.some((id) => !groupOf(id));
    for (const k of keys) {
      const g = byKey.get(k);
      g.titles.push(t.item);
      if (keys.length === 1 && !freeMine && !t.freeElsewhere) g.only.push(t.item);
      const until = t.leaving.filter((l) => g.ids.includes(l.id) && l.until >= today && l.until <= horizon).map((l) => l.until).sort().at(-1);
      if (until) g.leaving.push({ item: t.item, until });
    }
    if (!t.mine.length && !t.freeElsewhere) {
      for (const o of t.others) {
        const k = serviceBase(o.name);
        if (!missing.has(k)) missing.set(k, { name: o.name, logo: o.logo, titles: [] });
        const m = missing.get(k);
        if (o.name.length < m.name.length) m.name = o.name;
        if (!m.titles.includes(t.item)) m.titles.push(t.item);
      }
    }
  }
  for (const g of out) {
    g.leaving.sort((a, b) => a.until.localeCompare(b.until));
    g.verdict = !g.titles.length ? 'unused' : !g.only.length ? 'cancel' : 'keep';
  }
  return {
    groups: out.sort((a, b) => b.only.length - a.only.length || b.titles.length - a.titles.length),
    missing: [...missing.values()].sort((a, b) => b.titles.length - a.titles.length),
  };
}
