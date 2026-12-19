'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { fruitPositions } = require('../server');

test('random fruit layouts respect all spawn constraints across rounds', () => {
  let previous = [];
  for (let round = 0; round < 500; round++) {
    const fruits = fruitPositions(previous);
    assert.equal(fruits.length, 4);
    const quadrants = new Set();
    for (const [i, { x, y }] of fruits.entries()) {
      assert.ok(Number.isInteger(x) && x >= 2 && x <= 29);
      assert.ok(Number.isInteger(y) && y >= 2 && y <= 19);
      assert.ok(y !== 5 && y !== 16, 'keep spawn bodies and forward lanes clear');
      quadrants.add(Math.floor(x / 16) + 2 * Math.floor(y / 11));
      assert.ok(!previous.some(f => f.x === x && f.y === y));
      for (const other of fruits.slice(0, i)) {
        assert.ok((x - other.x) ** 2 + (y - other.y) ** 2 >= 25);
      }
    }
    assert.equal(quadrants.size, 4);
    previous = fruits;
  }
});
