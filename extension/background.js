// Films — suivi de lecture : relaie les envois des pages (content.js) vers l'appli Films de cette machine.
// Rien d'autre ne sort : l'adresse est http://localhost:<port>/api/watchlog (port réglable, 4321 par défaut).
const DEFAULT_PORT = 4321;

const metaKey = (tabId) => `meta:${tabId}`;

async function setStatus(status) {
  await chrome.storage.local.set({ status: { ...status, at: Date.now() } });
}

const post = (port, body) => fetch(`http://localhost:${port}/api/watchlog`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
});

// File d'attente : l'appli est arrêtée, on garde la dernière position de chaque épisode avec son heure, pour la renvoyer plus tard.
const QUEUE_MAX = 300;
const queueKey = (b) => [b.service, b.title, b.season, b.episode, b.url].join('|');
let queueLock = Promise.resolve();
const locked = (fn) => { const run = queueLock.then(fn, fn); queueLock = run.catch(() => {}); return run; };

const enqueue = (body) => locked(async () => {
  const { queue = [] } = await chrome.storage.local.get('queue');
  const k = queueKey(body);
  const i = queue.findIndex((x) => queueKey(x) === k && Date.now() - x.at < 3 * 3600e3);
  const item = { ...body, ended: body.ended || (i >= 0 && queue[i].ended), at: Date.now() };
  if (i >= 0) queue[i] = item; else queue.push(item);
  while (queue.length > QUEUE_MAX) queue.shift();
  await chrome.storage.local.set({ queue });
  return queue.length;
});

// Renvoie la file dès que l'appli répond ; s'arrête au premier échec réseau, jette ce que l'appli refuse.
const flush = (port) => locked(async () => {
  const { queue = [] } = await chrome.storage.local.get('queue');
  if (!queue.length) return 0;
  let sent = 0;
  while (queue.length) {
    try { await post(port, queue[0]); } catch { break; }
    queue.shift();
    sent += 1;
  }
  await chrome.storage.local.set({ queue });
  return sent;
});

async function tryFlush() {
  const { port = DEFAULT_PORT, enabled = true, queue = [] } = await chrome.storage.local.get(['port', 'enabled', 'queue']);
  if (!enabled || !queue.length) return;
  const n = await flush(port).catch(() => 0);
  if (n) await setStatus({ ok: true, flushed: n, title: `${n} lecture${n > 1 ? 's' : ''} gardée${n > 1 ? 's' : ''} envoyée${n > 1 ? 's' : ''}`, matched: true });
}

async function handle(msg, sender) {
  const tabId = sender.tab?.id ?? -1;
  const top = sender.frameId === 0;
  // Le titre lu dans la page sert aussi au lecteur placé dans un iframe (Crunchyroll).
  if (top && msg.meta?.title) await chrome.storage.session.set({ [metaKey(tabId)]: { ...msg.meta, service: msg.service, path: msg.path, page: msg.page || null } });
  if (msg.type !== 'ping') return;
  const { port = DEFAULT_PORT, enabled = true } = await chrome.storage.local.get(['port', 'enabled']);
  if (!enabled) return;
  let meta = msg.meta?.title ? msg.meta : null;
  if (!meta) {
    const saved = (await chrome.storage.session.get(metaKey(tabId)))[metaKey(tabId)];
    // Même page seulement : après un passage à l'épisode suivant, l'ancien titre ne vaut plus.
    if (saved?.service === msg.service && (!top || saved.path === msg.path)) meta = saved;
  }
  const pct = Math.round((msg.video.position / msg.video.duration) * 100);
  if (!meta) { await setStatus({ ok: false, service: msg.service, pct, error: 'Titre introuvable sur la page.' }); return; }
  const body = {
    service: msg.service, title: meta.title, episodeTitle: meta.episodeTitle || '', season: meta.season ?? null, episode: meta.episode ?? null,
    position: msg.video.position, duration: msg.video.duration, ended: !!msg.video.ended,
    url: msg.page || meta.page || null,
  };
  try {
    const r = await post(port, body);
    const d = await r.json().catch(() => null);
    flush(port).catch(() => {});
    const s = d?.session;
    await setStatus({
      ok: r.ok, service: msg.service, pct,
      title: s?.name || meta.title, matched: !!s?.key,
      episode: s?.season && s?.episode ? `S${s.season}E${s.episode}` : '',
      error: r.ok ? null : d?.error || `Erreur ${r.status}.`,
    });
  } catch {
    const n = await enqueue(body);
    await setStatus({ ok: false, queued: n, service: msg.service, pct, title: meta.title, error: `Appli Films arrêtée : lecture gardée, envoyée à son retour (${n} en attente).` });
  }
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg?.type === 'flush') { tryFlush().then(() => reply(true), () => reply(false)); return true; }
  handle(msg, sender).then(() => reply(true), () => reply(false));
  return true;
});
// Les onglets déjà ouverts au moment de l'installation (ou d'un rechargement de l'extension) n'ont pas content.js :
// on l'y place, sans quoi rien ne serait suivi avant d'avoir rechargé la page.
async function injectOpenTabs() {
  const tabs = await chrome.tabs.query({ url: chrome.runtime.getManifest().content_scripts[0].matches }).catch(() => []);
  for (const tab of tabs) {
    const run = (allFrames) => chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames }, files: ['content.js'] });
    await run(true).catch(() => run(false)).catch(() => {});
  }
}
chrome.runtime.onInstalled.addListener(() => { injectOpenTabs(); });
// File d'attente : nouvel essai toutes les minutes, au démarrage de Chrome et à l'ouverture de la fenêtre de l'extension.
chrome.alarms?.create('flush', { periodInMinutes: 1 });
chrome.alarms?.onAlarm.addListener((a) => { if (a.name === 'flush') tryFlush(); });
chrome.runtime.onStartup?.addListener(() => { tryFlush(); });
chrome.tabs.onRemoved.addListener((tabId) => { chrome.storage.session.remove(metaKey(tabId)); });
