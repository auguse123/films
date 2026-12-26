// « Précédemment dans… » : rappel d'une série avant de la reprendre, jusqu'au dernier épisode vu, jamais au-delà.
// Matière : résumés TMDB (pitch de la série, résumés des saisons finies, épisodes vus de la saison en cours ; anglais
// quand le français manque). Rédigé par l'IA gratuite si elle est disponible, sinon les derniers résumés bruts.

import { llmText } from './nlsearch.js';

const TTL = 30 * 864e5;
const MAX_CHARS = 8000;

const code = (s, e) => `S${s}E${e}`;
const clean = (t) => String(t || '').replace(/\s+/g, ' ').trim();

export const SYSTEM = `Tu rédiges des rappels « Précédemment dans… » de séries, en français, pour quelqu'un qui reprend la série.
Règles absolues : n'utilise que les informations fournies ; ne révèle rien qui se passe après le dernier épisode vu ; n'invente rien,
ni lien de parenté ou de métier qui ne figure pas dans les résumés.
Écris 5 à 8 phrases au présent, ton neutre, avec les noms des personnages. Va à l'essentiel : enjeux, retournements, faits concrets plutôt que généralités.
Termine par la situation à la fin du dernier épisode vu. Pas de titre, pas de liste, pas de formule d'introduction.`;

// Détails de la série + saisons chargées → { text: matière pour l'IA, last: derniers épisodes vus (3) }.
// seasons = { [numéro]: [{ episode_number, name, overview }] } (overview déjà complété par l'anglais).
export function recapContext({ show = {}, seasons = {}, s, e }) {
  const head = [`Série : ${clean(show.name)}`];
  if (clean(show.overview)) head.push(`Pitch : ${clean(show.overview)}`);
  const lines = [];
  const seen = [];
  for (const info of (show.seasons || []).filter((x) => x.season_number > 0 && x.season_number <= s).sort((a, b) => a.season_number - b.season_number)) {
    const n = info.season_number;
    const eps = (seasons[n] || []).filter((ep) => n < s || ep.episode_number <= e);
    // Saison en cours (ou précédente détaillée) : épisode par épisode ; saisons plus anciennes : leur résumé.
    if (n === s || (eps.length && n === s - 1)) {
      for (const ep of eps) {
        const o = clean(ep.overview);
        seen.push({ code: code(n, ep.episode_number), name: clean(ep.name), overview: o });
        if (o) lines.push(`${code(n, ep.episode_number)} « ${clean(ep.name)} » : ${o}`);
      }
    } else if (clean(info.overview)) {
      lines.push(`Saison ${n} (résumé) : ${clean(info.overview)}`);
    }
  }
  // Trop long : on garde le plus récent.
  let size = head.join('\n').length;
  const kept = [];
  for (const l of [...lines].reverse()) {
    if (size + l.length > MAX_CHARS) break;
    kept.unshift(l);
    size += l.length + 1;
  }
  return {
    text: kept.length ? [...head, '', ...kept, '', `Dernier épisode vu : ${code(s, e)}.`].join('\n') : '',
    last: seen.filter((x) => x.overview).slice(-3),
  };
}

export function createRecap({ tmdb }) {
  const cache = new Map();
  const inflight = new Map();
  const get = async (p, language) => {
    const r = await tmdb(p, new URLSearchParams({ language }));
    return r.status === 200 ? JSON.parse(r.body) : null;
  };

  // Épisodes d'une saison, résumés français complétés par l'anglais.
  async function season(id, n) {
    const [fr, en] = await Promise.all([get(`tv/${id}/season/${n}`, 'fr-FR'), get(`tv/${id}/season/${n}`, 'en-US')]);
    const enBy = new Map((en?.episodes || []).map((ep) => [ep.episode_number, ep]));
    return (fr?.episodes || en?.episodes || []).map((ep) => ({
      episode_number: ep.episode_number,
      name: ep.name || enBy.get(ep.episode_number)?.name || '',
      overview: clean(ep.overview) || clean(enBy.get(ep.episode_number)?.overview),
    }));
  }

  async function build(id, s, e) {
    const [show, showEn] = await Promise.all([get(`tv/${id}`, 'fr-FR'), get(`tv/${id}`, 'en-US')]);
    if (!show) throw new Error('Série introuvable');
    const enSeasons = new Map((showEn?.seasons || []).map((x) => [x.season_number, x]));
    const merged = {
      ...show,
      overview: clean(show.overview) || clean(showEn?.overview),
      seasons: (show.seasons || []).map((x) => ({ ...x, overview: clean(x.overview) || clean(enSeasons.get(x.season_number)?.overview) })),
    };
    // Début de saison : la précédente est détaillée aussi.
    const wanted = [s, ...(s > 1 && e <= 3 ? [s - 1] : [])];
    const seasons = Object.fromEntries(await Promise.all(wanted.map(async (n) => [n, await season(id, n)])));
    const ctx = recapContext({ show: merged, seasons, s, e });
    const ai = ctx.text ? await llmText(SYSTEM, ctx.text, { timeout: 90_000 }).catch(() => null) : null;
    return { title: show.name, upto: code(s, e), text: ai?.text || null, engine: ai?.engine || null, model: ai?.model || null, last: ctx.last };
  }

  async function recap(id, s, e) {
    const key = `${id}:${s}:${e}`;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < TTL) return hit.value;
    if (inflight.has(key)) return inflight.get(key);
    const p = build(id, s, e).then((value) => {
      // Sans IA (pas lancée ?), on ne garde pas : le prochain appel retentera.
      if (value.text || !value.last.length) {
        if (cache.size > 300) cache.delete(cache.keys().next().value);
        cache.set(key, { at: Date.now(), value });
      }
      return value;
    }).finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
  }

  return { recap };
}
