import { test } from 'node:test';
import assert from 'node:assert/strict';
import cron from 'node-cron';
import { config } from '../src/config';

// The schedulers build "M H * * *" expressions from "HH:MM" settings and pass
// only the timezone option. Check that node-cron accepts both.
test('daily cron expressions built from HH:MM settings are valid', () => {
  for (const time of ['09:00', '12:30', '23:59', '0:05']) {
    const [hour, minute] = time.split(':');
    assert.ok(cron.validate(`${minute} ${hour} * * *`), time);
  }
});

test('a task can be scheduled in the configured timezone and stopped', async () => {
  const task = cron.schedule('0 9 * * *', () => undefined, { timezone: config.timezone });
  assert.ok(task);
  await task.stop();
});
