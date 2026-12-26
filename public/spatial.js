// Navigation spatiale (télécommande, clavier) : les flèches déplacent le focus vers l'élément
// le plus proche dans la direction choisie. Inactive dans les champs texte et si un autre
// gestionnaire a déjà traité la touche (preventDefault). Depuis le corps de la page, les
// flèches gardent leur rôle de défilement : Tab (ou OK sur la télécommande) entre dans la page.

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const DIRS = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
const TEXT_INPUT = /^(text|search|email|url|tel|password|number|date|time|month|week|datetime-local|radio|range)$/;

// Score d'un candidat (rectangles { left, top, right, bottom }) : null s'il n'est pas dans la direction.
// Distance sur l'axe + décalage perpendiculaire pénalisé (nul si les rectangles se recouvrent).
export function score(from, to, [dx, dy]) {
  const fc = { x: (from.left + from.right) / 2, y: (from.top + from.bottom) / 2 };
  const tc = { x: (to.left + to.right) / 2, y: (to.top + to.bottom) / 2 };
  const ahead = dx ? (tc.x - fc.x) * dx : (tc.y - fc.y) * dy;
  if (ahead <= 1) return null;
  const gap = dx
    ? Math.max(0, dx > 0 ? to.left - from.right : from.left - to.right)
    : Math.max(0, dy > 0 ? to.top - from.bottom : from.top - to.bottom);
  const perp = dx
    ? Math.max(0, Math.max(from.top, to.top) - Math.min(from.bottom, to.bottom))
    : Math.max(0, Math.max(from.left, to.left) - Math.min(from.right, to.right));
  const offset = dx ? Math.abs(tc.y - fc.y) : Math.abs(tc.x - fc.x);
  return gap + perp * 3 + (perp ? offset : offset * 0.1);
}

// Index du meilleur candidat, -1 si aucun.
export function nearest(from, rects, dir) {
  let best = -1;
  let bestScore = Infinity;
  rects.forEach((r, i) => {
    const s = score(from, r, dir);
    if (s !== null && s < bestScore) { bestScore = s; best = i; }
  });
  return best;
}

const typing = (el) => el && ((el.tagName === 'INPUT' && TEXT_INPUT.test(el.type)) || /^(TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable);

function visible(el) {
  if (el.closest('[hidden], [inert], details:not([open]) > :not(summary)')) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
}

function scopeOf() {
  const pop = document.querySelector('.popover:not([hidden])');
  return [...document.querySelectorAll('dialog[open]')].at(-1) || pop || document.body;
}

if (typeof document !== 'undefined') {
  document.addEventListener('keydown', (e) => {
    const dir = DIRS[e.key];
    if (!dir || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const active = document.activeElement;
    if (typing(active)) return;
    const scope = scopeOf();
    if (!active || active === document.body || !scope.contains(active)) {
      // Dans une fenêtre ou un menu ouvert : premier élément ; sur la page, défilement normal.
      if (scope === document.body) return;
      const first = [...scope.querySelectorAll(FOCUSABLE)].find(visible);
      if (first) { e.preventDefault(); first.focus(); }
      return;
    }
    // Boutons d'une carte (à voir, vu…) : atteignables seulement depuis la carte elle-même.
    const ownCard = active.closest('.card');
    const candidates = [...scope.querySelectorAll(FOCUSABLE)].filter((el) => {
      if (el === active) return false;
      const card = el.closest('.card');
      if (card && card !== el && card !== ownCard) return false;
      return visible(el);
    });
    const i = nearest(active.getBoundingClientRect(), candidates.map((el) => el.getBoundingClientRect()), dir);
    if (i < 0) return;
    e.preventDefault();
    const target = candidates[i];
    target.focus({ preventScroll: true });
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
  });
}
