// Fenêtre de l'extension : état de la connexion à Films, dernière lecture envoyée, port et interrupteur.
const DEFAULT_PORT = 4321;
const SERVICES = {
  netflix: 'Netflix', prime: 'Prime Video', disney: 'Disney+', canal: 'Canal+', max: 'HBO Max', apple: 'Apple TV+',
  paramount: 'Paramount+', francetv: 'france.tv', arte: 'ARTE', tf1: 'TF1+', m6: 'M6+', crunchyroll: 'Crunchyroll',
};
const $ = (id) => document.getElementById(id);

const ago = (at) => {
  const m = Math.round((Date.now() - at) / 60e3);
  return m < 1 ? 'à l’instant' : m < 60 ? `il y a ${m} min` : `il y a ${Math.round(m / 60)} h`;
};

async function checkServer(port) {
  const el = $('server');
  try {
    const r = await fetch(`http://localhost:${port}/api/watchlog`);
    if (!r.ok) throw new Error();
    const { sessions = [] } = await r.json();
    el.className = 'server ok';
    el.textContent = `Connecté à Films · ${sessions.length} lecture${sessions.length > 1 ? 's' : ''}`;
  } catch {
    el.className = 'server bad';
    el.textContent = `Films injoignable sur le port ${port}`;
  }
}

function showStatus(s) {
  $('last').hidden = !s?.title;
  $('error').hidden = !s?.error;
  if (s?.error) $('error').textContent = s.error;
  if (!s?.title) return;
  $('last-title').textContent = s.title;
  $('last-meta').textContent = [SERVICES[s.service] || s.service, s.episode, s.pct != null ? `${s.pct} %` : '', ago(s.at), s.ok && !s.matched ? 'titre non reconnu' : '']
    .filter(Boolean).join(' · ');
  $('last-bar').style.width = `${Math.min(100, s.pct || 0)}%`;
}

// Rubrique « Cet onglet » : interroge content.js dans chaque cadre de l'onglet actif ; l'y place s'il manque.
async function checkPage() {
  const box = $('page');
  const show = ({ tone, text }) => { box.hidden = false; box.className = `panel page ${tone}`; $('page-text').textContent = text; };
  // Fichiers à jour mais manifeste ancien : Chrome ne relit le manifeste qu'au rechargement de l'extension.
  if (!chrome.scripting) return show({ tone: 'bad', text: 'Recharge l’extension : chrome://extensions, bouton ↻ de « Films — suivi de lecture ».' });
  const notTracked = () => show({ tone: 'muted', text: 'Pas une plateforme suivie. Ouvre Netflix, Prime Video, Disney+, Canal+…' });
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []);
  if (!tab || (tab.url && !isTracked(tab.url, chrome.runtime.getManifest().content_scripts[0].matches))) return notTracked();
  const probe = () => chrome.scripting.executeScript({
    target: { tabId: tab.id, allFrames: true },
    func: () => window.__filmsWatch?.probe?.() ?? { missing: true },
  }).then((rs) => rs.map((r) => r.result)).catch(() => []);
  let frames = await probe();
  if (!frames.length && !tab.url) return notTracked(); // onglet inaccessible (chrome://, site non suivi)
  if (!frames.some((f) => f && !f.missing)) {
    await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ['content.js'] }).catch(() => {});
    frames = await probe();
  }
  show(diagnose(frames));
}

(async () => {
  checkPage();
  chrome.runtime.sendMessage({ type: 'flush' }).catch(() => {}); // lectures gardées pendant que l'appli était arrêtée
  const { port = DEFAULT_PORT, enabled = true, status } = await chrome.storage.local.get(['port', 'enabled', 'status']);
  $('port').value = port;
  $('enabled').checked = enabled;
  showStatus(status);
  checkServer(port);
  $('enabled').onchange = (e) => chrome.storage.local.set({ enabled: e.target.checked });
  $('port').onchange = (e) => {
    const p = Math.round(Number(e.target.value));
    if (!(p > 0 && p < 65536)) { e.target.value = port; return; }
    chrome.storage.local.set({ port: p });
    checkServer(p);
  };
  $('open').onclick = async (e) => {
    e.preventDefault();
    const { port: p = DEFAULT_PORT } = await chrome.storage.local.get('port');
    chrome.tabs.create({ url: `http://localhost:${p}/#list` });
  };
  chrome.storage.onChanged.addListener((changes) => { if (changes.status) showStatus(changes.status.newValue); });
})();
