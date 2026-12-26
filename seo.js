// Pages HTML rendues côté serveur, lisibles sans JavaScript et par les moteurs de recherche :
//   /film/<id>-<slug> et /serie/<id>-<slug> : « Où regarder X en streaming » (offres, prix, notes, JSON-LD) ;
//   /liste/<id> : liste personnalisée partagée ; /sitemap.xml.

const IMG = 'https://image.tmdb.org/t/p/';

export const slug = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/&/g, ' et ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'titre';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const titlePath = (media, id, title) => `/${media === 'tv' ? 'serie' : 'film'}/${id}-${slug(title)}`;

// « /film/27205-inception » → { media: 'movie', id: 27205, slug: 'inception' }
export function parseTitlePath(pathname) {
  const m = pathname.match(/^\/(film|serie)\/(\d+)(?:-([a-z0-9-]*))?\/?$/);
  return m ? { media: m[1] === 'serie' ? 'tv' : 'movie', id: Number(m[2]), slug: m[3] || '' } : null;
}

const CSS = `:root{--bg:#fbfbfd;--fg:#1d1d1f;--mute:#6e6e73;--line:#d2d2d7;--card:#fff;--accent:#0071e3}
@media (prefers-color-scheme:dark){:root{--bg:#000;--fg:#f5f5f7;--mute:#a1a1a6;--line:#38383a;--card:#1c1c1e;--accent:#2997ff}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.5 -apple-system,BlinkMacSystemFont,"SF Pro Text","Helvetica Neue",sans-serif;-webkit-font-smoothing:antialiased}
main{max-width:860px;margin:0 auto;padding:32px 16px 64px}a{color:var(--accent);text-decoration:none}a:hover{text-decoration:underline}
.top{display:flex;justify-content:space-between;align-items:center;margin-bottom:32px;font-size:14px}.brand{font-weight:600;color:var(--fg)}
.hero{display:grid;grid-template-columns:180px 1fr;gap:28px;align-items:start}.hero img{width:100%;border-radius:12px;display:block}
h1{font-size:32px;line-height:1.15;letter-spacing:-.02em;margin:0 0 8px}h2{font-size:20px;letter-spacing:-.01em;margin:36px 0 12px}
.meta{color:var(--mute);font-size:14px;margin:0 0 16px}.overview{margin:0}
.offers{list-style:none;margin:0;padding:0;border:1px solid var(--line);border-radius:12px;background:var(--card);overflow:hidden}
.offers li{display:flex;align-items:center;gap:12px;padding:12px 16px;border-top:1px solid var(--line)}.offers li:first-child{border-top:0}
.offers img{width:32px;height:32px;border-radius:8px}.offers .name{flex:1}.offers .kind{color:var(--mute);font-size:13px}.offers .price{font-variant-numeric:tabular-nums}
.best{font-size:12px;border:1px solid var(--line);border-radius:999px;padding:1px 8px;margin-left:8px;color:var(--mute)}
.scores{display:flex;flex-wrap:wrap;gap:24px;margin:0;padding:0;list-style:none}.scores b{display:block;font-size:22px}.scores span{color:var(--mute);font-size:13px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:20px;list-style:none;margin:0;padding:0}
.grid img{width:100%;aspect-ratio:2/3;object-fit:cover;border-radius:10px;background:var(--line);display:block}.grid a{color:var(--fg)}.grid small{color:var(--mute)}
.cta{display:inline-block;margin-top:20px;background:var(--fg);color:var(--bg);border-radius:999px;padding:9px 18px;font-weight:500}.cta:hover{text-decoration:none;opacity:.85}
footer{margin-top:48px;color:var(--mute);font-size:12px}
@media (max-width:600px){.hero{grid-template-columns:110px 1fr;gap:16px}h1{font-size:24px}}`;

function layout({ title, description, canonical, image, jsonLd, body }) {
  return `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
${canonical ? `<link rel="canonical" href="${esc(canonical)}">` : ''}
<meta property="og:type" content="video.movie"><meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">${image ? `<meta property="og:image" content="${esc(image)}">` : ''}
<meta name="twitter:card" content="summary_large_image">
${jsonLd ? `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>` : ''}
<style>${CSS}</style></head>
<body><main><div class="top"><a class="brand" href="/">Films</a><a href="/#discover">Découvrir</a></div>
${body}
<footer>Données : TMDB, JustWatch, Allociné. Disponibilités en France, susceptibles d'évoluer.</footer>
</main></body></html>`;
}

const KIND = { flatrate: 'Abonnement', free: 'Gratuit', ads: 'Gratuit avec pub', rent: 'Location', buy: 'Achat' };
const money = (n, cur = 'EUR') => new Intl.NumberFormat('fr-FR', { style: 'currency', currency: cur }).format(n);

// d : fiche TMDB (avec watch/providers, credits, external_ids) ; jw : findTitle() ; origin : « http://hôte ».
export function renderTitlePage(d, { media, jw = {}, region = 'FR', origin = '', allocine = null }) {
  const name = d.title || d.name;
  const date = d.release_date || d.first_air_date || '';
  const y = date.slice(0, 4);
  const wp = d['watch/providers']?.results?.[region] || {};
  const links = new Map((jw.links || []).map((l) => [l.id, l.url]));
  const prices = new Map((jw.prices || []).map((p) => [`${p.id}/${p.type}`, p]));
  const cheapest = (type) => (jw.prices || []).filter((p) => p.type === type)[0];
  const seen = new Set();
  const rows = [];
  for (const kind of ['flatrate', 'free', 'ads', 'rent', 'buy']) {
    for (const p of wp[kind] || []) {
      const k = `${p.provider_id}/${kind}`;
      if (seen.has(k) || /with ads$/i.test(p.provider_name) && kind === 'flatrate') continue;
      seen.add(k);
      const price = prices.get(`${p.provider_id}/${kind}`);
      const best = price && cheapest(kind)?.id === p.provider_id;
      rows.push(`<li><img src="${IMG}w92${esc(p.logo_path)}" alt="" loading="lazy"><span class="name">${links.get(p.provider_id)
        ? `<a href="${esc(links.get(p.provider_id))}" rel="nofollow noopener">${esc(p.provider_name)}</a>` : esc(p.provider_name)}</span>
        <span class="kind">${KIND[kind]}</span>${price ? `<span class="price">${esc(price.label || money(price.price, price.currency))}</span>` : ''}${best ? '<span class="best">Le moins cher</span>' : ''}</li>`);
    }
  }
  const director = media === 'tv' ? (d.created_by || []).map((p) => p.name) : (d.credits?.crew || []).filter((p) => p.job === 'Director').map((p) => p.name);
  const cast = (d.credits?.cast || []).slice(0, 6).map((p) => p.name);
  const runtime = media === 'tv' ? (d.number_of_seasons ? `${d.number_of_seasons} saison${d.number_of_seasons > 1 ? 's' : ''}` : '') : d.runtime ? `${Math.floor(d.runtime / 60)} h ${String(d.runtime % 60).padStart(2, '0')}` : '';
  const meta = [y, (d.genres || []).map((g) => g.name).slice(0, 3).join(', '), runtime, director.length ? `${media === 'tv' ? 'Créée par' : 'De'} ${director.slice(0, 2).join(', ')}` : ''].filter(Boolean).join(' · ');
  const subs = [...new Set([...(wp.flatrate || []), ...(wp.free || []), ...(wp.ads || [])].map((p) => p.provider_name.replace(/\s+(standard\s+)?with ads$/i, '')))];
  const description = subs.length
    ? `${name}${y ? ` (${y})` : ''} est disponible en streaming sur ${subs.slice(0, 4).join(', ')}. Toutes les offres, prix de location et d'achat, et notes.`
    : `Où regarder ${name}${y ? ` (${y})` : ''} en streaming : offres de location et d'achat, notes et informations.`;

  const scores = [];
  if (jw.scores?.imdb) scores.push(`<li><b>${jw.scores.imdb.score.toFixed(1)}</b><span>IMDb</span></li>`);
  if (jw.scores?.rt) scores.push(`<li><b>${jw.scores.rt.score} %</b><span>Rotten Tomatoes</span></li>`);
  if (allocine?.press) scores.push(`<li><b>${allocine.press.score.toFixed(1).replace('.', ',')}</b><span>Allociné presse</span></li>`);
  if (allocine?.users) scores.push(`<li><b>${allocine.users.score.toFixed(1).replace('.', ',')}</b><span>Allociné spectateurs</span></li>`);
  if (d.vote_count > 20) scores.push(`<li><b>${d.vote_average.toFixed(1)}</b><span>TMDB</span></li>`);

  const canonical = `${origin}${titlePath(media, d.id, name)}`;
  const poster = d.poster_path ? `${IMG}w342${d.poster_path}` : null;
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': media === 'tv' ? 'TVSeries' : 'Movie',
    name,
    ...(d.original_title || d.original_name ? { alternateName: d.original_title || d.original_name } : {}),
    url: canonical,
    ...(poster ? { image: poster } : {}),
    ...(date ? { datePublished: date } : {}),
    ...(d.overview ? { description: d.overview } : {}),
    genre: (d.genres || []).map((g) => g.name),
    ...(director.length ? { [media === 'tv' ? 'creator' : 'director']: director.map((n) => ({ '@type': 'Person', name: n })) } : {}),
    actor: cast.map((n) => ({ '@type': 'Person', name: n })),
    ...(d.vote_count > 20 ? { aggregateRating: { '@type': 'AggregateRating', ratingValue: d.vote_average.toFixed(1), bestRating: '10', ratingCount: d.vote_count } } : {}),
    ...(d.external_ids?.imdb_id ? { sameAs: `https://www.imdb.com/title/${d.external_ids.imdb_id}/` } : {}),
  };

  const body = `<div class="hero">${poster ? `<img src="${poster}" alt="Affiche de ${esc(name)}" width="180" height="270">` : '<div></div>'}
<div><h1>Où regarder ${esc(name)} en streaming</h1><p class="meta">${esc(meta)}</p>
${d.overview ? `<p class="overview">${esc(d.overview)}</p>` : ''}
<a class="cta" href="/#${media === 'tv' ? 'serie' : 'film'}/${d.id}">Ouvrir dans Films</a></div></div>
<h2>Offres en France</h2>
${rows.length ? `<ul class="offers">${rows.join('')}</ul>` : `<p class="meta">${esc(name)} n'est actuellement proposé par aucun service de streaming en France.</p>`}
${scores.length ? `<h2>Notes</h2><ul class="scores">${scores.join('')}</ul>` : ''}
${cast.length ? `<h2>Distribution</h2><p>${esc(cast.join(', '))}</p>` : ''}`;

  return layout({ title: `Où regarder ${name}${y ? ` (${y})` : ''} en streaming`, description, canonical, image: poster, jsonLd, body });
}

export function renderListPage(list, { origin = '' } = {}) {
  const items = list.items || [];
  const description = list.description || `${items.length} titre${items.length > 1 ? 's' : ''} : ${items.slice(0, 5).map((m) => m.title).join(', ')}${items.length > 5 ? '…' : ''}`;
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: list.name,
    numberOfItems: items.length,
    itemListElement: items.map((m, i) => ({ '@type': 'ListItem', position: i + 1, url: `${origin}${titlePath(m.media, m.id, m.title)}`, name: m.title })),
  };
  const body = `<h1>${esc(list.name)}</h1><p class="meta">${esc(list.description || '')}${list.description ? ' · ' : ''}${items.length} titre${items.length > 1 ? 's' : ''}</p>
<ul class="grid">${items.map((m) => `<li><a href="${titlePath(m.media, m.id, m.title)}">${m.poster_path
    ? `<img src="${IMG}w342${esc(m.poster_path)}" alt="" loading="lazy" width="130" height="195">` : '<img alt="">'}
<div>${esc(m.title)}</div><small>${esc((m.release_date || '').slice(0, 4))}${m.media === 'tv' ? ' · Série' : ''}</small></a></li>`).join('')}</ul>`;
  return layout({ title: `${list.name} · Films`, description, canonical: `${origin}/liste/${list.id}`, image: items[0]?.poster_path ? `${IMG}w342${items[0].poster_path}` : null, jsonLd, body });
}

export function renderSitemap(entries, origin) {
  const urls = entries.map((e) => `<url><loc>${esc(origin + titlePath(e.media, e.id, e.title))}</loc></url>`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`;
}
