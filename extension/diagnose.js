// Fenêtre de l'extension, rubrique « Cet onglet » : ce que voit le suivi sur l'onglet actif.
// Fonctions pures (testées dans test/extension.test.js), chargées par popup.html avant popup.js.

const DIAG_MIN_DURATION = 5 * 60; // même seuil que content.js

// L'adresse correspond-elle à un motif du manifeste (« *://*.netflix.com/* », « *://tv.apple.com/* ») ?
function isTracked(url, matches) {
  let host;
  try { host = new URL(url).hostname; } catch { return false; }
  return matches.some((m) => {
    const h = m.split('/')[2] || '';
    return h.startsWith('*.') ? host === h.slice(2) || host.endsWith(h.slice(1)) : host === h;
  });
}

const diagClock = (sec) => {
  const m = Math.round(sec / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
};

// frames : état de chaque cadre de l'onglet (probe de content.js, ou { missing: true }). Renvoie { tone, text }.
function diagnose(frames = []) {
  const live = frames.filter((f) => f && !f.missing);
  if (!live.length) return { tone: 'bad', text: 'Suivi inactif sur cet onglet : recharge la page.' };
  const meta = live.find((f) => f.top && f.meta?.title)?.meta || live.find((f) => f.meta?.title)?.meta;
  const player = live.find((f) => f.picked);
  if (player) {
    const p = player.picked;
    const where = `${diagClock(p.position)} sur ${diagClock(p.duration)}`;
    if (p.position < 1) return { tone: 'ok', text: 'Lecteur trouvé : lance la lecture.' };
    if (!meta) return { tone: 'bad', text: `Lecteur trouvé (${where}), mais pas le titre : fais apparaître les commandes du lecteur.` };
    const sent = live.some((f) => f.lastSent);
    return { tone: 'ok', text: `« ${meta.title} » ${sent ? 'suivi' : 'trouvé, premier envoi dans quelques secondes'} · ${where}${p.paused ? ' · en pause' : ''}` };
  }
  const videos = live.flatMap((f) => f.videos || []);
  if (!videos.length) return { tone: 'muted', text: 'Aucune vidéo sur cette page : lance la lecture.' };
  if (videos.every((v) => !Number.isFinite(v.duration))) {
    return { tone: 'bad', text: 'Durée de la vidéo illisible : ce lecteur ne peut pas être suivi.' };
  }
  return { tone: 'muted', text: `Vidéo de moins de ${DIAG_MIN_DURATION / 60} min (bande-annonce, aperçu) : pas suivie.` };
}
