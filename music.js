// Bande originale d'un film ou d'une série : album trouvé sur Deezer (API publique, sans clé), avec ses premiers
// morceaux et leurs extraits de 30 s. Rapprochement prudent sur le titre (original puis français) et le compositeur :
// en cas de doute, rien (l'app propose alors des recherches Deezer, Spotify, Apple Music, YouTube Music).

const TTL = 6 * 3600_000; // les liens d'extraits Deezer expirent
const HINT = /soundtrack|bande originale|b\.?\s?o\.?\s?f?\b|music from|musique (originale|du film)|original (score|motion picture|series|tv|television)|score from|\bost\b/i;

export const normTitle = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/&/g, 'and').replace(/[’'`]/g, "'").replace(/\s+/g, ' ').trim();

// 2 : le titre de l'album commence par celui du film, suivi de rien ou d'une ponctuation (« Dune (Original… » oui,
// « The Godfather Part III » non) ; 1 : il le cite ailleurs (« Music From The Motion Picture "Pulp Fiction" ») ; 0 : non.
function titleMatch(album, title) {
  const a = normTitle(album);
  const t = normTitle(title);
  if (!t) return 0;
  if (a.startsWith(t)) return /^[a-z0-9]/.test(a.slice(t.length).trimStart()) ? 0 : 2;
  return new RegExp(`(^|[\\s"«(/])${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[\\s"»):,])`).test(a) ? 1 : 0;
}

// Albums Deezer → le meilleur candidat, ou null. Album entier préféré.
// Compositeur connu : l'album doit être le sien. Sinon : titre en tête de l'album et mention « soundtrack ».
export function pickSoundtrack(albums = [], { titles = [], composers = [] } = {}) {
  const names = composers.map(normTitle).filter(Boolean);
  const scored = [];
  for (const a of albums) {
    if (!a?.id || !a.title) continue;
    const match = Math.max(0, ...titles.map((t) => titleMatch(a.title, t)));
    if (!match) continue;
    const artist = normTitle(a.artist?.name);
    const byComposer = Boolean(artist) && names.some((n) => artist === n || artist.startsWith(`${n} `) || artist.includes(` ${n}`));
    const hint = HINT.test(a.title);
    if (names.length ? !byComposer : !(hint && match === 2)) continue;
    if (/karaoke|piano version|tribute|cover|inspired by|lullaby|game soundtrack/i.test(a.title)) continue;
    const score = (byComposer ? 4 : 0) + (hint ? 2 : 0) + (a.record_type === 'album' ? 2 : a.record_type === 'single' ? -2 : 0) + Math.min(2, (a.nb_tracks || 0) / 8);
    scored.push({ a, score });
  }
  scored.sort((x, y) => y.score - x.score);
  return scored[0]?.a || null;
}

async function deezer(path) {
  const res = await fetch(`https://api.deezer.com/${path}`, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`Deezer ${res.status}`);
  const json = await res.json();
  if (json.error) throw new Error(`Deezer ${json.error.message || 'erreur'}`);
  return json;
}

export function createMusic() {
  const cache = new Map();

  async function find({ title, original, composers = [] }) {
    const titles = [...new Set([original, title].filter(Boolean))];
    const queries = [...new Set([
      ...titles.map((t) => `${t} soundtrack`),
      ...titles.flatMap((t) => composers.slice(0, 1).map((c) => `${t} ${c}`)),
    ])].slice(0, 4);
    for (const q of queries) {
      const d = await deezer(`search/album?limit=15&q=${encodeURIComponent(q)}`).catch(() => null);
      const album = pickSoundtrack(d?.data, { titles, composers });
      if (album) {
        const tracks = await deezer(`album/${album.id}/tracks?limit=50`).catch(() => ({ data: [] }));
        return {
          id: album.id,
          title: album.title,
          artist: album.artist?.name || '',
          cover: album.cover_medium || album.cover || '',
          link: album.link || `https://www.deezer.com/album/${album.id}`,
          count: album.nb_tracks || tracks.data?.length || 0,
          tracks: (tracks.data || []).filter((t) => t.readable !== false).slice(0, 6)
            .map((t) => ({ title: t.title_short || t.title, artist: t.artist?.name || '', duration: t.duration || 0, preview: t.preview || '', link: t.link })),
        };
      }
    }
    return null;
  }

  async function get(q) {
    const key = `${q.media}/${q.id}`;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < TTL) return hit.value;
    const value = await find(q);
    if (cache.size > 500) cache.delete(cache.keys().next().value);
    cache.set(key, { at: Date.now(), value });
    return value;
  }

  return { get };
}
