import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { InternalField } from '../src/database/repositories/csvMappings';

const databasePath = join(tmpdir(), `sussweatshop-csv-${process.pid}.db`);
process.env.DATABASE_PATH = databasePath;

const modulesPromise = Promise.all([
  import('../src/utils/csvParser'),
  import('../src/database'),
]);

after(async () => {
  const [, { closeDatabase }] = await modulesPromise;
  closeDatabase();
  for (const suffix of ['', '-shm', '-wal']) {
    rmSync(`${databasePath}${suffix}`, { force: true });
  }
});

test('parseCSV handles quoted commas and escaped quotes', async () => {
  const [{ parseCSV }] = await modulesPromise;
  const result = parseCSV('Pick,Notes\n"Lakers, -3.5","He said ""bet it"""');

  assert.deepEqual(result.headers, ['Pick', 'Notes']);
  assert.deepEqual(result.rows, [{ Pick: 'Lakers, -3.5', Notes: 'He said "bet it"' }]);
  assert.deepEqual(result.errors, []);
});

test('parseCSV preserves its current empty-input behavior', async () => {
  const [{ parseCSV }] = await modulesPromise;

  assert.deepEqual(parseCSV(''), { headers: [''], rows: [], errors: [] });
});

test('computeBetHash is stable and key-field order is significant', async () => {
  const [{ computeBetHash }] = await modulesPromise;
  const row = { Pick: 'Lakers -3.5', Odds: '-110', Ignored: 'value' };

  assert.equal(computeBetHash(row, ['Pick', 'Odds']), computeBetHash({ ...row }, ['Pick', 'Odds']));
  assert.notEqual(computeBetHash(row, ['Pick', 'Odds']), computeBetHash(row, ['Odds', 'Pick']));
});

test('rowToBet maps and normalizes a valid row', async () => {
  const [{ rowToBet }] = await modulesPromise;
  const row = {
    Date: '2026-01-02',
    Selection: 'Lakers -3.5',
    Odds: '-110',
    Stake: '$10',
    Payout: '$25',
    Result: 'won',
    Tags: 'public, nba',
  };
  const mapping = new Map<InternalField, string>([
    ['placed_at', 'Date'],
    ['pick', 'Selection'],
    ['odds', 'Odds'],
    ['stake', 'Stake'],
    ['payout', 'Payout'],
    ['result', 'Result'],
    ['tags', 'Tags'],
  ]);

  const parsed = rowToBet(row, mapping, 4);

  assert.equal(parsed.rowIndex, 4);
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.bet.placed_at, '2026-01-02');
  assert.equal(parsed.bet.pick, 'Lakers -3.5');
  assert.equal(parsed.bet.odds, -110);
  assert.equal(parsed.bet.profit, 15);
  assert.equal(parsed.bet.result, 'WIN');
  assert.equal(parsed.bet.visibility, 'FREE');
});

test('processCSV maps known headers and skips rows without a pick or market', async () => {
  const [{ processCSV }, { initializeDatabase }] = await modulesPromise;
  initializeDatabase();
  const content = [
    'Date,Selection,Odds,Stake,Result,Book',
    '2026-01-02,Lakers -3.5,-110,10,won,ExampleBook',
    '2026-01-03,,+120,5,pending,ExampleBook',
  ].join('\n');

  const result = processCSV(content);

  assert.equal(result.bets.length, 1);
  assert.equal(result.bets[0].pick, 'Lakers -3.5');
  assert.equal(result.skipped, 1);
  assert.equal(result.mapping.get('pick'), 'Selection');
  assert.match(result.errors[0], /Missing pick\/selection description/);
});
