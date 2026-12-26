// Films — suivi de lecture. Lit dans la page de la plateforme le titre, l'épisode et la position du lecteur (<video>),
// sans toucher au flux ni aux DRM, et l'envoie à l'appli Films de cette machine (par background.js).
// Les sélecteurs suivent l'interface de chaque site et peuvent casser à une mise à jour : on retombe alors sur
// navigator.mediaSession, og:title puis le titre de l'onglet.
(() => {
  const SITES = [
    ['netflix', /(^|\.)netflix\.com$/],
    ['prime', /(^|\.)primevideo\.com$|(^|\.)amazon\.(fr|com)$/],
    ['disney', /(^|\.)disneyplus\.com$/],
    ['canal', /(^|\.)canalplus\.com$/],
    ['max', /(^|\.)(max|hbomax)\.com$/],
    ['apple', /^tv\.apple\.com$/],
    ['paramount', /(^|\.)paramountplus\.com$/],
    ['francetv', /(^|\.)france\.tv$/],
    ['arte', /(^|\.)arte\.tv$/],
    ['tf1', /(^|\.)tf1\.fr$/],
    ['m6', /(^|\.)m6\.fr$/],
    ['crunchyroll', /(^|\.)crunchyroll\.com$/],
  ];
  const service = SITES.find(([, re]) => re.test(location.hostname))?.[0];
  if (!service) return;
  // Déjà actif dans ce cadre (injecté dans les onglets ouverts à l'installation, puis au chargement de la page).
  if (window.__filmsWatch) return;
  const self = (window.__filmsWatch = {});

  const MIN_DURATION = 5 * 60; // bandes-annonces, aperçus et pubs exclus
  const EVERY = 30e3; // un envoi toutes les 30 s pendant la lecture
  const isTop = window === window.top;
  const BRAND = /^(netflix|prime video|amazon( prime video)?|disney\+?|canal\+?|mycanal|hbo max|max|apple tv\+?|paramount\+?|france\.?tv|arte|tf1\+?|m6\+?|crunchyroll|accueil|home|regarder|streaming)$/i;

  const text = (el) => (el?.textContent || '').replace(/\s+/g, ' ').trim();
  const q = (...sels) => {
    for (const s of sels) { const el = document.querySelector(s); if (text(el)) return el; }
    return null;
  };
  // Disney+ : l'interface du lecteur vit dans des shadow roots ouverts.
  const deep = (sel, root = document, depth = 0) => {
    const hit = root.querySelector(sel);
    if (hit || depth > 5) return hit;
    for (const el of root.querySelectorAll('*')) {
      if (el.shadowRoot) { const h = deep(sel, el.shadowRoot, depth + 1); if (h) return h; }
    }
    return null;
  };
  const qd = (...sels) => {
    for (const s of sels) { const el = deep(s); if (text(el)) return el; }
    return null;
  };

  // Titre (film ou série) et ligne d'épisode (« S1:E3 Titre », « Saison 1, ép. 3 »…), lue côté serveur.
  const READERS = {
    netflix: () => {
      const el = q('[data-uia="video-title"]');
      if (!el) return null;
      const h4 = el.querySelector('h4');
      return h4 ? { title: text(h4), episodeTitle: [...el.querySelectorAll('span')].map(text).join(' ') } : { title: text(el) };
    },
    prime: () => {
      const t = q('.atvwebplayersdk-title-text');
      return t && { title: text(t), episodeTitle: text(q('.atvwebplayersdk-subtitle-text')) };
    },
    disney: () => {
      const t = qd('[data-testid="title-field"]', '.title-field');
      return t && { title: text(t), episodeTitle: text(qd('[data-testid="subtitle-field"]', '.subtitle-field')) };
    },
    max: () => {
      const t = q('[data-testid="player-ux-asset-title"]');
      return t && { title: text(t), episodeTitle: text(q('[data-testid="player-ux-asset-subtitle"]')) };
    },
    crunchyroll: () => {
      const show = q('[data-t="show-title-link"] h4', 'a.show-title-link h4');
      return show && { title: text(show), episodeTitle: text(q('h1.title')) };
    },
  };

  // Ligne d'épisode prise pour le titre (Canal+ : « Episode 9 : La triangulation des asperges »).
  const EPISODE_LINE = /^(?:(?:É|E)pisode|Ép\.?|Ep\.?)\s*(\d{1,4})\b|^E(\d{1,4})\b/i;
  // « The Big Bang Theory - Saison 2 », « the big bang theory saison 2 ».
  const SHOW_SEASON = /^(.+?)\s*(?:[-–—:,|]\s*)?\b(?:Saison|Season)\s*(\d{1,2})$/i;

  // « /series/the-big-bang-theory-saison-2/… » → « the big bang theory saison 2 ».
  function slugName() {
    const slug = location.pathname.match(/\/(?:series?|serie|shows?|tv)\/([a-z0-9][a-z0-9-]*[a-z0-9])(?:\/|$)/i)?.[1];
    return slug && !/^\d+$/.test(slug) ? slug.replace(/-/g, ' ') : '';
  }

  // Nom de la série quand le lecteur n'affiche que l'épisode : mediaSession, en-tête « Série - Saison 2 », adresse
  // (/series/the-big-bang-theory-saison-2/…), titre de l'onglet.
  function showName() {
    const ms = navigator.mediaSession?.metadata;
    for (const s of [ms?.artist, ms?.album]) {
      const x = (s || '').trim();
      if (x && !BRAND.test(x) && !EPISODE_LINE.test(x)) return x;
    }
    for (const sel of ['h1', 'h2', 'h3', '[class*="title" i]']) {
      for (const el of document.querySelectorAll(sel)) {
        const x = text(el);
        if (x.length < 120 && SHOW_SEASON.test(x)) return x;
      }
    }
    const slug = slugName();
    if (slug) return slug;
    const t = cleanTitle(document.title);
    return t && !EPISODE_LINE.test(t) ? t : '';
  }

  // Remet la série en titre et en tire saison et épisode quand c'est possible.
  function asShow(meta) {
    if (!meta?.title) return meta;
    let out = { ...meta };
    if (EPISODE_LINE.test(out.title)) {
      // Lignes inversées (« Episode 9 : … » en titre, la série à côté) : la série est l'autre ligne.
      const other = out.episodeTitle && !EPISODE_LINE.test(out.episodeTitle) && !BRAND.test(out.episodeTitle) ? out.episodeTitle : '';
      const show = other || showName();
      if (!show) return meta;
      out = { title: show, episodeTitle: out.title };
    }
    const ss = out.title.match(SHOW_SEASON);
    if (ss) { out.title = ss[1].trim(); out.season ??= Number(ss[2]); }
    // Saison absente de l'affichage : celle de l'adresse (/series/…-saison-2/).
    if (out.season == null && EPISODE_LINE.test(out.episodeTitle || '')) {
      const s = slugName().match(SHOW_SEASON);
      if (s) out.season = Number(s[2]);
    }
    const ep = (out.episodeTitle || '').match(EPISODE_LINE);
    if (out.season && ep && out.episode == null) out.episode = Number(ep[1] || ep[2]);
    return out;
  }

  // « Regarder Inception | Netflix » → « Inception ».
  const cleanTitle = (s = '') => s.replace(/^([^:]+):\s+/, (m, p) => (BRAND.test(p.trim()) ? '' : m)) // « Prime Video: X »
    .replace(/^(Regarder|Voir|Watch)\s+/i, '').replace(/\s+en streaming.*$/i, '')
    .split(/\s+[|–—-]\s+/).map((x) => x.trim()).find((x) => x && !BRAND.test(x)) || '';

  function generic() {
    const ms = navigator.mediaSession?.metadata;
    if (ms?.title) {
      // Canal+ : titre « The Big Bang Theory - Saison 2 », artiste « Episode 9 : La triangulation des asperges ».
      const other = ms.artist || ms.album || '';
      if (other && !BRAND.test(other) && (EPISODE_LINE.test(other) || SHOW_SEASON.test(ms.title))) return { title: ms.title, episodeTitle: other };
      const epFirst = /\b(S|Saison|Season)\s*\d+/i.test(ms.title) && (ms.artist || ms.album);
      return epFirst ? { title: ms.artist || ms.album, episodeTitle: ms.title }
        : { title: ms.title, episodeTitle: BRAND.test(ms.artist || '') ? '' : ms.artist || '' };
    }
    const title = cleanTitle(document.querySelector('meta[property="og:title"]')?.content || '') || cleanTitle(document.title);
    return title ? { title, episodeTitle: '' } : null;
  }

  // Netflix avec pub : pendant la coupure, le titre devient « Lupin commencera après la pub ».
  const AD_BREAK = /\s+(?:commencera|reprendra|commence|reprend)\s+apr[eè]s\s+(?:la|les)\s+pubs?\.?$|\s+will\s+(?:start|resume|begin)\s+after\s+the\s+ads?\.?$/i;

  // Le titre de Netflix disparaît avec les commandes : on garde le dernier lu pour cette page.
  let cache = { path: location.pathname, meta: null, weak: null };
  function readMeta() {
    if (cache.path !== location.pathname) cache = { path: location.pathname, meta: null, weak: null };
    let meta = null;
    try { meta = asShow(READERS[service]?.() || null); } catch { /* interface changée */ }
    if (meta?.title && AD_BREAK.test(meta.title)) {
      // Jamais gardé comme titre : seul le nom (sans épisode) sert, faute de mieux, jusqu'à ce que le vrai titre s'affiche.
      const name = meta.title.replace(AD_BREAK, '').trim();
      if (name) cache.weak = { title: name, episodeTitle: '' };
      meta = null;
    }
    if (meta?.title) { cache.meta = meta; return meta; }
    if (cache.meta) return cache.meta;
    if (cache.weak) return cache.weak;
    if (!isTop) return null; // cadre du lecteur : le titre vient de la page (background.js)
    try { return asShow(generic()); } catch { return null; }
  }

  const videosIn = (root, out = [], depth = 0) => {
    out.push(...root.querySelectorAll('video'));
    if (depth < 4) for (const el of root.querySelectorAll('*')) if (el.shadowRoot) videosIn(el.shadowRoot, out, depth + 1);
    return out;
  };
  // Lecteurs de la page, y compris dans les shadow roots (Disney+, Apple TV+).
  const allVideos = () => {
    const list = [...document.querySelectorAll('video')];
    return list.length ? list : videosIn(document);
  };
  // Certains lecteurs (flux MSE) laissent duration à Infinity ou NaN : la fin de la zone accessible fait foi.
  const lengthOf = (v) => {
    if (Number.isFinite(v.duration)) return v.duration;
    try { const s = v.seekable; return s?.length ? s.end(s.length - 1) : NaN; } catch { return NaN; }
  };
  // Le plus grand lecteur assez long pour être un film ou un épisode.
  function pickVideo() {
    let best = null;
    let area = -1;
    for (const v of allVideos()) {
      const d = lengthOf(v);
      if (!Number.isFinite(d) || d < MIN_DURATION) continue;
      const r = v.getBoundingClientRect();
      if (r.width * r.height > area) { best = v; area = r.width * r.height; }
    }
    return best;
  }

  // Adresse de la page (sans paramètres) pour « Reprendre » dans l'Historique ; le cadre du lecteur n'en a pas.
  const page = () => (isTop ? location.origin + location.pathname : null);

  let timer = 0;
  const send = (msg) => {
    try { chrome.runtime.sendMessage(msg).catch(() => {}); } catch { clearInterval(timer); } // extension rechargée
  };
  let lastSent = 0;
  let lastMeta = '';
  function report(reason) {
    const v = pickVideo();
    const meta = readMeta();
    if (!v) {
      // Page sans lecteur (Crunchyroll : il est dans un iframe) : on transmet juste le titre.
      const k = JSON.stringify(meta);
      if (isTop && meta?.title && k !== lastMeta) { lastMeta = k; send({ type: 'meta', service, path: location.pathname, page: page(), meta }); }
      return;
    }
    const now = Date.now();
    if (reason === 'tick' && (v.paused || now - lastSent < EVERY)) return;
    if (reason !== 'tick' && reason !== 'ended' && now - lastSent < 2000) return;
    if (v.currentTime < 1 && !v.ended) return; // pas encore commencé
    lastSent = now;
    send({ type: 'ping', service, path: location.pathname, page: page(), meta, video: { position: v.currentTime, duration: lengthOf(v), ended: v.ended } });
  }

  // État de ce cadre pour la fenêtre de l'extension (« Cette page »).
  self.probe = () => {
    const v = pickVideo();
    const info = (x) => ({ duration: lengthOf(x), position: x.currentTime, paused: x.paused });
    return { service, top: isTop, meta: readMeta(), lastSent, videos: allVideos().map(info), picked: v ? info(v) : null };
  };

  timer = setInterval(() => report('tick'), 5000);
  for (const ev of ['playing', 'pause', 'ended', 'seeked']) {
    document.addEventListener(ev, (e) => { if (e.target?.tagName === 'VIDEO') report(ev); }, true);
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) report('leave'); });
  window.addEventListener('pagehide', () => report('leave'));
})();
