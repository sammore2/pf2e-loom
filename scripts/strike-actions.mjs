// PF2E — scripts/strike-actions.mjs
// Strikes an ability tells its user to make, and the weapons they can be made with. Pure: no browser globals.

const COUNTS = { a: 1, an: 1, one: 1, two: 2, 2: 2, three: 3, 3: 3 };
const STRIKE_ORDER = /\b(?:make|makes|attempt)\s+(a|an|one|two|three|2|3)\s+((?:[a-z'-]+\s+){0,4}?)strikes?\b/i;
const STRIKE_TWICE = /^strike\s+twice\b/i;
// Sentences that say when an ability applies, not what it makes the user do
const CONDITION = /^(?:when|whenever|if|after|trigger)\b/i;

/** Compendium text as plain sentences: Trigger and Requirements paragraphs dropped, @UUID links reduced to their label. */
function plainSentences(html) {
  const text = String(html)
    .replace(/<p\b[^>]*>(?:(?!<\/p>)[\s\S])*?<strong>\s*(?:Trigger|Requirements)\b[\s\S]*?<\/p>/gi, ' ')
    .replace(/@UUID\[[^\]]*\](?:\{([^}]*)\})?/g, (_, label) => label ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text.split(/(?<=[.!?])\s+/);
}

/** `{ count, kind }` of the first Strike the text tells its user to make, or null. */
export function readStrikes(html) {
  if (typeof html !== 'string') return null;
  for (const sentence of plainSentences(html)) {
    if (CONDITION.test(sentence)) continue;
    const found = sentence.match(STRIKE_ORDER);
    // "nor must you make a Strike" forbids a Strike rather than telling the user to make one
    if (found && !/\b(?:not|nor|never)\b|n't\b/i.test(sentence.slice(0, found.index))) {
      const between = found[2].toLowerCase();
      return { count: COUNTS[found[1].toLowerCase()], kind: ['unarmed', 'ranged', 'melee'].find((k) => between.includes(k)) || '' };
    }
    if (STRIKE_TWICE.test(sentence)) return { count: 2, kind: '' };
  }
  return null;
}

const dataOf = (item) => item?.system ?? item?.data ?? {};
const hasRange = (item) => {
  const range = dataOf(item).range;
  return Number.parseFloat(String(range?.value ?? range)) > 0;
};
const isThrown = (item) => {
  const traits = dataOf(item).traits;
  const list = Array.isArray(traits) ? traits : (Array.isArray(traits?.value) ? traits.value : []);
  return list.includes('thrown') || /melee/i.test(String(dataOf(item).usage ?? ''));
};

/** The basic unarmed attack every character has. */
export function UNARMED_STRIKE(name) {
  return {
    id: '__unarmed__',
    name,
    type: 'weapon',
    system: { category: 'unarmed', damage: '1d4', damageType: 'bludgeoning', traits: ['agile', 'finesse', 'unarmed'], agile: true, finesse: true },
  };
}

/** Weapons a Strike of `kind` can use: carried weapons, rule-element Strikes and the unarmed attack. */
export function strikeChoices(items, strikes, kind, unarmedName = 'Unarmed Strike') {
  const carried = (Array.isArray(items) ? items : []).filter((i) => i?.type === 'weapon' && dataOf(i).equipmentState !== 'stowed');
  const all = [...carried, ...(strikes || [])];
  const list = all.some((w) => dataOf(w).category === 'unarmed') ? all : [...all, UNARMED_STRIKE(unarmedName)];
  const filters = {
    unarmed: (w) => dataOf(w).category === 'unarmed',
    ranged: (w) => hasRange(w) && !isThrown(w),
    melee: (w) => !hasRange(w),
  };
  const picked = filters[kind] ? list.filter(filters[kind]) : list;
  return picked.length ? picked : list;
}
