import test from 'node:test';
import assert from 'node:assert/strict';
import { serviceBase, subscriptionGroups, auditSubscriptions } from '../public/audit.js';

const PROVIDERS = [
  { id: -1, name: 'france.tv (replay)' },
  { id: 8, name: 'Netflix', logo: '/n.png' },
  { id: 119, name: 'Amazon Prime Video', logo: '/p.png' },
  { id: 350, name: 'Apple TV', via: 'canal' },
  { id: 381, name: 'Canal+', logo: '/c.png' },
  { id: 234, name: 'Arte' },
  { id: 1796, name: 'Netflix Standard with Ads', via: 'canal' },
  { id: 1899, name: 'HBO Max', via: 'canal' },
  { id: 2100, name: 'Amazon Prime Video with Ads' },
];
const FREE = (id) => id < 0 || id === 234;

test('serviceBase fusionne les variantes', () => {
  assert.equal(serviceBase('Netflix Standard with Ads'), 'netflix');
  assert.equal(serviceBase('Amazon Prime Video with Ads'), 'prime video');
  assert.equal(serviceBase('Paramount Plus Premium'), 'paramount plus');
  assert.equal(serviceBase('france.tv (replay)'), 'france.tv');
});

test('subscriptionGroups : Canal+ et ses services inclus, variantes fusionnées, gratuits exclus', () => {
  const groups = subscriptionGroups(PROVIDERS, FREE);
  assert.deepEqual(groups.map((g) => g.name), ['Canal+', 'Amazon Prime Video']);
  const canal = groups[0];
  assert.deepEqual(canal.ids.sort((a, b) => a - b), [8, 350, 381, 1796, 1899]);
  assert.equal(canal.logo, '/c.png');
  assert.deepEqual(canal.members, ['Netflix', 'Apple TV', 'HBO Max']);
  assert.deepEqual(groups[1].ids, [119, 2100]);
});

test('auditSubscriptions : seulement ici, départs, verdicts, services manquants', () => {
  const groups = subscriptionGroups(PROVIDERS, FREE);
  const t = (item, mine, extra = {}) => ({ item, mine, freeElsewhere: false, leaving: [], others: [], ...extra });
  const res = auditSubscriptions(groups, [
    t('A', [8]),
    t('B', [8, 119]),
    t('C', [119, -1]), // aussi en replay : pas « seulement ici »
    t('D', [1899], { leaving: [{ id: 1899, until: '2026-10-20' }, { id: 1899, until: '2027-03-01' }] }),
    t('E', [], { others: [{ id: 337, name: 'Disney Plus', logo: '/d.png' }] }),
    t('F', [], { others: [{ id: 337, name: 'Disney Plus' }, { id: 283, name: 'Crunchyroll' }] }),
    t('G', [], { freeElsewhere: true, others: [{ id: 337, name: 'Disney Plus' }] }),
  ], '2026-10-11');
  const [canal, prime] = res.groups;
  assert.equal(canal.name, 'Canal+');
  assert.deepEqual(canal.titles, ['A', 'B', 'D']);
  assert.deepEqual(canal.only, ['A', 'D']);
  assert.deepEqual(canal.leaving, [{ item: 'D', until: '2026-10-20' }]);
  assert.equal(canal.verdict, 'keep');
  assert.deepEqual(prime.titles, ['B', 'C']);
  assert.deepEqual(prime.only, []);
  assert.equal(prime.verdict, 'cancel');
  assert.deepEqual(res.missing.map((m) => [m.name, m.titles]), [['Disney Plus', ['E', 'F']], ['Crunchyroll', ['F']]]);
  assert.equal(auditSubscriptions(groups, [], '2026-10-11').groups[0].verdict, 'unused');
});
