// The letters at the start of the invoice numbers: those of the venue ("Caribou": CRB-2026-000001).
// Taken from its name until the owner types their own in "Mon établissement".

const SMALL_WORDS = new Set(['LE', 'LA', 'LES', 'L', 'D', 'DU', 'DE', 'DES', 'ET', 'A', 'AU', 'AUX', 'CHEZ', 'THE', 'AND', 'OF']);
export const PREFIX = /^[A-Z0-9]{2,6}$/;

/** First letter, then the next consonants, as people shorten a name: Caribou, CRB. */
function shorten(word, size) {
  if (word.length <= size) return word;
  const rest = word.slice(1);
  const kept = [...rest].map((c, i) => [c, i]).filter(([c]) => !'AEIOUY'.includes(c));
  const more = [...rest].map((c, i) => [c, i]).filter(([c]) => 'AEIOUY'.includes(c));
  return word[0] + [...kept, ...more].slice(0, size - 1).sort((a, b) => a[1] - b[1]).map(([c]) => c).join('');
}

/** Three letters out of a name; '' when it has no Latin letter at all. */
export function initialsOf(name) {
  const all = String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().match(/[A-Z0-9]+/g) || [];
  const letters = all.filter((w) => /[A-Z]/.test(w));
  const main = letters.filter((w) => !SMALL_WORDS.has(w));
  const words = main.length ? main : letters;
  if (!words.length) return '';
  if (words.length === 1) return shorten(words[0], 3);
  if (words.length === 2) return shorten(words[0], 2) + words[1][0];
  return words.slice(0, 3).map((w) => w[0]).join('');
}

export const invoicePrefixOf = (company) => {
  const own = company.invoicePrefix || initialsOf(company.name);
  return PREFIX.test(own) ? own : 'FAC';
};
