// Tri des sélections (cinéma, nouveautés, TV, Pour toi, ma liste, recherche) : fonctions pures.
// La clé vide '' veut dire « l'ordre naturel de la vue » : la liste revient telle quelle.

// En dessous, une note ne veut pas dire grand-chose (un 10/10 donné par trois personnes) : ces titres passent après.
export const MIN_VOTES = 30;

export const SORT_LABELS = {
  rating: 'Meilleure note',
  new: 'Plus récents',
  old: 'Plus anciens',
  popular: 'Les plus populaires',
  title: 'Titre (A à Z)',
  mine: 'Ma note',
  added: 'Ajoutés récemment',
};

const num = (x) => Number(x) || 0;
const byTitle = (a, b) => String(a.title || '').localeCompare(String(b.title || ''), 'fr', { sensitivity: 'base', numeric: true });
// Une valeur absente reste en fin de liste, dans un sens comme dans l'autre.
const byDate = (dir) => (a, b) => {
  const x = a.release_date || '';
  const y = b.release_date || '';
  if (!x || !y) return Number(!x) - Number(!y);
  return dir * x.localeCompare(y);
};
const known = (m) => num(m.vote_count) >= MIN_VOTES;
const byRating = (a, b) => Number(known(b)) - Number(known(a)) || num(b.vote_average) - num(a.vote_average) || num(b.vote_count) - num(a.vote_count);

const COMPARE = {
  rating: byRating,
  new: byDate(-1),
  old: byDate(1),
  popular: (a, b) => num(b.popularity) - num(a.popularity),
  title: byTitle,
  mine: (a, b) => num(b.stars) - num(a.stars) || Number(b.rating === 'up') - Number(a.rating === 'up') || Number(a.rating === 'down') - Number(b.rating === 'down'),
  added: (a, b) => num(b.updatedAt) - num(a.updatedAt),
};

export const sortItems = (items, key) => (Object.hasOwn(COMPARE, key || '') ? [...items].sort(COMPARE[key]) : items);
