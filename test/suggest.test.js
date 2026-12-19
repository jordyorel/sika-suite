// What the guest is offered next to their order.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { learn, suggest } from '../src/suggest.js';

const P = (id, categoryId, kind = 'food') => ({ id, categoryId, kind, photo: 'x' });
const products = [P('fish', 'mains'), P('chicken', 'mains'), P('rice', 'sides'), P('fries', 'sides'), P('cake', 'desserts'), P('beer', 'drinks', 'drink'), P('juice', 'drinks', 'drink')];
const times = (n, ...ids) => Array.from({ length: n }, () => ids);

test('suggestions follow what guests really order together', () => {
  const model = learn([...times(20, 'fish', 'rice', 'juice'), ...times(20, 'chicken', 'fries', 'beer')]);
  const fish = suggest({ model, products, items: ['fish'] });
  const chicken = suggest({ model, products, items: ['chicken'] });
  assert.ok(fish.indexOf('rice') < fish.indexOf('fries') && fish.indexOf('juice') < fish.indexOf('beer'), fish.join());
  assert.ok(chicken.indexOf('fries') < chicken.indexOf('rice') && chicken.indexOf('beer') < chicken.indexOf('juice'), chicken.join());
  assert.ok(!fish.includes('fish'), 'never what is already ordered');
});

test('without any past order, the meal is completed: a drink with food, food with a drink', () => {
  const model = learn([]);
  assert.equal(products.find((p) => p.id === suggest({ model, products, items: ['fish'] })[0]).kind, 'drink');
  assert.notEqual(products.find((p) => p.id === suggest({ model, products, items: ['beer'] })[0]).kind, 'drink');
  assert.equal(suggest({ model, products, items: ['fish', 'gone'], limit: 3 }).length, 3);
});
