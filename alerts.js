// Alertes (toutes les 6 h et à la demande) sur « À voir » et les séries suivies :
//   arrival  : le titre arrive sur un de mes abonnements ;
//   leaving  : il quitte un de mes abonnements dans 14 jours ou moins (date JustWatch) ;
//   season   : nouvelle saison d'une série suivie ;
//   episode  : nouvel épisode diffusé d'une série en cours ;
//   tv       : un film « À voir » passe bientôt sur une chaîne gratuite de la TNT (prochaine diffusion).
// Et pour les personnes suivies (réglage `follows`, dans le métier choisi) :
//   announce : nouveau projet ajouté à sa filmographie (pas encore sorti, ou sorti il y a moins de 60 jours) ;
//   cinema   : un de ses films sort en salle en France (10 derniers jours) ;
//   arrival  : un de ses titres récents (2 ans) arrive sur un de mes abonnements.
// + fil « Nouveau sur mes abos » (JustWatch, 7 derniers jours).
// État : data/alerts-state.json (dernier relevé), data/alerts.json (alertes, 200 max).

const SIX_HOURS = 6 * 3600_000;
const LEAVING_DAYS = 14;
const INCLUDED = ['flatrate', 'free', 'ads'];

const iso = (d) => d.toISOString().slice(0, 10);
const daysUntil = (date, now = Date.now()) => Math.ceil((Date.parse(`${date}T23:59:59`) - now) / 864e5);

// Titres à surveiller : à voir (non vus) + séries suivies ou en cours.
export function watchedEntries(library) {
  return Object.entries(library || {})
    .map(([key, e]) => ({ key, ...e }))
    .filter((e) => (e.watchlist && !e.seen) || (e.media === 'tv' && (e.follow || e.progress)));
}

// Filmographie d'une personne dans un métier (mêmes règles que sa page) → [{ media, id, title, poster_path, date }].
const TV_JUNK = [10763, 10764, 10767]; // info, téléréalité, talk-show
const SELF = /\b(self|himself|herself|themselves|lui-même|elle-même)\b/i;
const ROLE_PICK = {
  act: (c) => c.cast.filter((m) => !SELF.test(m.character || '')),
  dir: (c) => c.crew.filter((m) => m.job === 'Director'),
  write: (c) => c.crew.filter((m) => m.department === 'Writing'),
  prod: (c) => c.crew.filter((m) => m.department === 'Production'),
  music: (c) => c.crew.filter((m) => m.department === 'Sound'),
  photo: (c) => c.crew.filter((m) => m.job === 'Director of Photography'),
  edit: (c) => c.crew.filter((m) => m.department === 'Editing'),
};
ROLE_PICK.any = (c) => [...ROLE_PICK.act(c), ...c.crew.filter((m) => m.department !== 'Crew')];

export function personTitles(credits, role = 'any') {
  const c = { cast: credits?.cast || [], crew: credits?.crew || [] };
  const out = new Map();
  for (const m of (ROLE_PICK[role] || ROLE_PICK.any)(c)) {
    if ((m.media_type !== 'movie' && m.media_type !== 'tv') || (m.genre_ids || []).some((g) => TV_JUNK.includes(g))) continue;
    const key = `${m.media_type}:${m.id}`;
    if (!out.has(key)) out.set(key, { key, media: m.media_type, id: m.id, title: m.title || m.name || '', poster_path: m.poster_path || null, date: m.release_date || m.first_air_date || '' });
  }
  return [...out.values()];
}

// Films « À voir » (non vus) au programme TV des `days` prochains jours → alertes (pur, testable).
//   items : sortie de tv.list() — [{ id, title, poster_path, airings: [{ channel: { id, name }, start, free }] }].
export function tvAlerts({ entries = [], items = [], now = Date.now(), days = 8 }) {
  const want = new Map(entries.filter((e) => e.media === 'movie' && e.watchlist && !e.seen).map((e) => [Number(e.id), e]));
  const out = [];
  for (const it of items) {
    const e = want.get(Number(it.id));
    const a = e && it.airings.find((x) => x.free !== false && x.start > now && x.start - now <= days * 864e5);
    if (!a) continue;
    out.push({
      key: e.key, media: 'movie', tmdbId: e.id, title: e.title || it.title, poster_path: e.poster_path || it.poster_path,
      id: `tv:${e.key}:${a.channel.id}:${a.start}`, type: 'tv', channel: a.channel.name, start: a.start,
    });
  }
  return out;
}

// Relevé d'une personne suivie → nouvelles alertes (pur, testable).
//   titles : sa filmographie (personTitles) ; prev : état précédent { known, mine } (absent au 1er relevé : rien) ;
//   mine   : { clé: [{ id, name }] } plateformes à moi des titres récents ; cinema : { clé: date de sortie salle FR }.
export function diffPerson({ person, titles, prev, mine = {}, cinema = {}, now = Date.now() }) {
  const today = iso(new Date(now));
  const out = [];
  const who = { id: person.id, name: person.name };
  const base = (t) => ({ key: t.key, media: t.media, tmdbId: t.id, title: t.title, poster_path: t.poster_path, person: who });
  for (const t of titles) {
    if (prev && !prev.known.includes(t.key) && (!t.date || daysUntil(t.date, now) >= -60)) {
      out.push({ ...base(t), id: `announce:${person.id}:${t.key}`, type: 'announce', date: t.date || null });
    }
    const d = cinema[t.key];
    if (d && d <= today && daysUntil(d, now) >= -10) out.push({ ...base(t), id: `cinema:${t.key}`, type: 'cinema', date: d });
    const before = prev?.mine?.[t.key];
    if (before) {
      for (const p of mine[t.key] || []) if (!before.includes(p.id)) out.push({ ...base(t), id: `arrival:${t.key}:${p.id}`, type: 'arrival', provider: p });
    }
  }
  return out;
}

// Compare un relevé à l'état précédent → nouvelles alertes (pur, testable).
export function diffAlerts({ entry, prev, mine, leaving = [], show = null, now = Date.now() }) {
  const out = [];
  const base = { key: entry.key, media: entry.media, tmdbId: entry.id, title: entry.title, poster_path: entry.poster_path };
  if (prev) {
    for (const p of mine) {
      if (!prev.mine.includes(p.id)) out.push({ ...base, id: `arrival:${entry.key}:${p.id}`, type: 'arrival', provider: p });
    }
  }
  for (const l of leaving) {
    const d = daysUntil(l.until, now);
    if (d >= 0 && d <= LEAVING_DAYS) out.push({ ...base, id: `leaving:${entry.key}:${l.id}:${l.until}`, type: 'leaving', provider: { id: l.id, name: l.name }, until: l.until });
  }
  if (show && prev?.seasons != null) {
    if (show.seasons > prev.seasons) out.push({ ...base, id: `season:${entry.key}:${show.seasons}`, type: 'season', season: show.seasons });
    else if (show.lastEpisode && prev.lastEpisode && show.lastEpisode.id !== prev.lastEpisode && (entry.progress || entry.follow)) {
      const ep = show.lastEpisode;
      out.push({ ...base, id: `episode:${entry.key}:${ep.id}`, type: 'episode', season: ep.season_number, episode: ep.episode_number, date: ep.air_date });
    }
  }
  return out;
}

export function createAlerts({ tmdb, findTitle, newTitles, leavingTitles, readJson, writeJson, tv = null, region = 'FR', language = 'fr' }) {
  const get = async (p, params = {}) => {
    const r = await tmdb(p, new URLSearchParams(params));
    return r.status === 200 ? JSON.parse(r.body) : null;
  };
  let running = null;
  let lastRun = 0;

  const myProviders = (settings) => (settings.providers || []).filter((p) => p.id > 0);
  const mineOf = (wp, ids) => [...new Map(INCLUDED.flatMap((k) => wp[k] || []).filter((p) => ids.has(p.provider_id))
    .map((p) => [p.provider_id, { id: p.provider_id, name: p.provider_name }])).values()];

  // Personnes suivies : filmographie, plateformes des titres récents, sorties salle des films proches.
  async function checkPerson(person, ids, prev) {
    const credits = await get(`person/${person.id}/combined_credits`);
    if (!credits) throw new Error('TMDB');
    const titles = personTitles(credits, person.role);
    const now = Date.now();
    const recent = titles.filter((t) => t.date && t.date <= iso(new Date(now)) && daysUntil(t.date, now) >= -730)
      .sort((a, b) => b.date.localeCompare(a.date)).slice(0, 12);
    const near = titles.filter((t) => t.media === 'movie' && t.date && Math.abs(daysUntil(t.date, now)) <= 30).slice(0, 6);
    const mine = {};
    const cinema = {};
    await Promise.all([
      ...recent.map(async (t) => {
        const wp = (await get(`${t.media}/${t.id}/watch/providers`))?.results?.[region] || {};
        mine[t.key] = mineOf(wp, ids);
      }),
      ...near.map(async (t) => {
        const fr = (await get(`movie/${t.id}/release_dates`))?.results?.find((r) => r.iso_3166_1 === region);
        const d = (fr?.release_dates || []).filter((r) => r.type === 3 || r.type === 2).map((r) => r.release_date.slice(0, 10)).sort()[0];
        if (d) cinema[t.key] = d;
      }),
    ]);
    const known = titles.filter((t) => !t.date || daysUntil(t.date, now) >= -60).map((t) => t.key);
    return {
      alerts: diffPerson({ person, titles, prev, mine, cinema, now }),
      state: { known: [...new Set([...(prev?.known || []), ...known])], mine: Object.fromEntries(Object.entries(mine).map(([k, v]) => [k, v.map((p) => p.id)])) },
    };
  }

  async function check() {
    const [settings, library, state, alerts] = await Promise.all([
      readJson('settings.json', {}), readJson('library.json', {}), readJson('alerts-state.json', {}), readJson('alerts.json', []),
    ]);
    const providers = myProviders(settings);
    const ids = new Set(providers.map((p) => p.id));
    const fresh = [];
    const nextState = {};
    const entries = watchedEntries(library);

    for (let i = 0; i < entries.length; i += 6) {
      await Promise.all(entries.slice(i, i + 6).map(async (entry) => {
        try {
          const wp = (await get(`${entry.media}/${entry.id}/watch/providers`))?.results?.[region] || {};
          const mine = mineOf(wp, ids);
          let leaving = [];
          if (mine.length && entry.title) {
            const jw = await findTitle({ media: entry.media, id: entry.id, title: entry.title, country: region, language }).catch(() => null);
            leaving = (jw?.leaving || []).filter((l) => ids.has(l.id));
          }
          let show = null;
          if (entry.media === 'tv') {
            const d = await get(`tv/${entry.id}`);
            if (d) show = { seasons: d.number_of_seasons, lastEpisode: d.last_episode_to_air, next: d.next_episode_to_air };
          }
          const prev = state[entry.key];
          fresh.push(...diffAlerts({ entry, prev, mine, leaving, show }));
          nextState[entry.key] = { mine: mine.map((p) => p.id), seasons: show?.seasons ?? null, lastEpisode: show?.lastEpisode?.id ?? null };
        } catch (err) {
          if (state[entry.key]) nextState[entry.key] = state[entry.key];
        }
      }));
    }

    if (tv) {
      try {
        fresh.push(...tvAlerts({ entries, items: (await tv.list({ providers })).items }));
      } catch (err) {
        console.error('Programme TV :', err.message);
      }
    }

    const follows = (settings.follows || []).filter((p) => Number(p.id) > 0).slice(0, 50);
    for (let i = 0; i < follows.length; i += 4) {
      await Promise.all(follows.slice(i, i + 4).map(async (person) => {
        const k = `person:${person.id}`;
        try {
          const r = await checkPerson(person, ids, state[k]);
          fresh.push(...r.alerts);
          nextState[k] = r.state;
        } catch {
          if (state[k]) nextState[k] = state[k];
        }
      }));
    }

    const known = new Set(alerts.map((a) => a.id));
    const unique = [...new Map(fresh.reverse().map((a) => [a.id, a])).values()].reverse(); // un titre vu et suivi : une alerte
    const added = unique.filter((a) => !known.has(a.id)).map((a) => ({ ...a, at: Date.now(), read: false }));
    const all = [...added, ...alerts].slice(0, 200);
    await Promise.all([writeJson('alerts-state.json', nextState), writeJson('alerts.json', all)]);
    lastRun = Date.now();
    return { added: added.length, alerts: all };
  }

  const run = () => (running ||= check().finally(() => { running = null; }));

  async function list() {
    if (Date.now() - lastRun > SIX_HOURS && !running) run().catch((err) => console.error('Alertes :', err.message));
    return readJson('alerts.json', []);
  }

  async function markRead(ids) {
    const alerts = await readJson('alerts.json', []);
    const set = ids === 'all' ? null : new Set(ids);
    for (const a of alerts) if (!set || set.has(a.id)) a.read = true;
    await writeJson('alerts.json', alerts);
    return alerts;
  }

  // Fil « Nouveau sur mes abos » : 7 derniers jours, enrichi avec les fiches TMDB (affiche, note, genres).
  const feedCache = new Map();
  async function feed(days = 7) {
    const settings = await readJson('settings.json', {});
    const providerIds = myProviders(settings).map((p) => p.id);
    const key = `${providerIds.join(',')}/${days}`;
    const hit = feedCache.get(key);
    if (hit && Date.now() - hit.at < 3 * 3600_000) return hit.items;
    const dates = Array.from({ length: days }, (_, i) => iso(new Date(Date.now() - i * 864e5)));
    const raw = (await Promise.all(dates.map((date) => newTitles({ date, providerIds, country: region, language, max: 300 }).catch(() => [])))).flat();
    // Un élément par titre : plateformes regroupées, date d'arrivée la plus récente.
    const byKey = new Map();
    for (const r of raw) {
      const k = `${r.media}:${r.id}`;
      const e = byKey.get(k) || { media: r.media, id: r.id, season: r.season, date: r.date, providers: [] };
      if (r.provider?.id && !e.providers.some((p) => p.id === r.provider.id)) e.providers.push(r.provider);
      if (r.date > e.date) e.date = r.date;
      if (r.season && (!e.season || r.season > e.season)) e.season = r.season;
      byKey.set(k, e);
    }
    const items = await enrich([...byKey.values()]);
    feedCache.set(key, { at: Date.now(), items });
    return items;
  }

  // Fiches TMDB (affiche, note, genres) pour une liste { media, id, … }, par lots de 8.
  async function enrich(list) {
    const items = [];
    for (let i = 0; i < list.length; i += 8) {
      const batch = await Promise.all(list.slice(i, i + 8).map(async (e) => {
        const d = await get(`${e.media}/${e.id}`).catch(() => null);
        if (!d) return null;
        return {
          ...e,
          title: d.title || d.name,
          poster_path: d.poster_path,
          release_date: d.release_date || d.first_air_date || '',
          vote_average: d.vote_average,
          vote_count: d.vote_count,
          genre_ids: (d.genres || []).map((g) => g.id),
          popularity: d.popularity,
        };
      }));
      items.push(...batch.filter(Boolean));
    }
    return items;
  }

  // Fil « Quittent mes abos » : départs annoncés dans les `days` prochains jours, date la plus proche par titre.
  const leavingCache = new Map();
  async function leaving(days = 30) {
    if (!leavingTitles) return [];
    const settings = await readJson('settings.json', {});
    const providerIds = myProviders(settings).map((p) => p.id);
    const key = `${providerIds.join(',')}/${days}`;
    const hit = leavingCache.get(key);
    if (hit && Date.now() - hit.at < 6 * 3600_000) return hit.items;
    const now = Date.now();
    const raw = (await leavingTitles({ providerIds, country: region, language })).filter((r) => {
      const t = Date.parse(r.until);
      return t > now && t - now <= days * 864e5;
    });
    const byKey = new Map();
    for (const r of raw) {
      const k = `${r.media}:${r.id}`;
      const e = byKey.get(k) || { media: r.media, id: r.id, until: r.until, providers: [] };
      if (r.provider?.id && !e.providers.some((p) => p.id === r.provider.id)) e.providers.push({ ...r.provider, until: r.until });
      if (r.until < e.until) e.until = r.until;
      byKey.set(k, e);
    }
    const items = await enrich([...byKey.values()]);
    leavingCache.set(key, { at: Date.now(), items });
    return items;
  }

  return { run, list, markRead, feed, leaving, enrich };
}
