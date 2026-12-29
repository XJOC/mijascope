import { expect, test } from 'vitest';

import { nextDay } from './validateText';

// The server's `text.rs` has the same list: both write the day into the SQL of a question.
test.each([
  ['2024-03-05', '2024-03-06'],
  ['2024-02-28', '2024-02-29'],
  ['2023-02-28', '2023-03-01'],
  ['1900-02-28', '1900-03-01'],
  ['2024-04-30', '2024-05-01'],
  ['2024-12-31', '2025-01-01'],
  ['0001-09-09', '0001-09-10'],
  ['9999-12-31', '10000-01-01'],
])('the day after %s is %s', (day, next) => {
  expect(nextDay(day)).toBe(next);
});

test('a day that is still being typed has none after it', () => {
  for (const typed of ['', '2024', '2024-02-3', '2024-02-30']) expect(nextDay(typed)).toBe('');
});
