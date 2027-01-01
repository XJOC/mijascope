import { expect, test } from 'vitest';

import { pageLook, type PageShape } from './pageShape';

test.each<[string, PageShape]>([
  ['/', 'home'],
  ['/folders/4', 'tiles'],
  ['/data', 'databases'],
  ['/data/2', 'tables'],
  ['/data/2/orders', 'answer'],
  ['/dashboards/3', 'board'],
  ['/dashboards/3/arrange', 'board'],
  ['/dashboards/3/edit', 'plan'],
  ['/dashboards/3/rows', 'answer'],
  ['/questions/7', 'answer'],
  ['/questions/7/edit', 'desk'],
  ['/cards/7/edit', 'desk'],
  ['/editor/new', 'steps'],
  ['/settings/identity', 'identity'],
  ['/settings/query-log', 'log'],
  ['/settings/public-links', 'links'],
  ['/settings/reports/2', 'split'],
  ['/settings/reports/new', 'form'],
  ['/settings/people', 'list'],
  ['/trash', 'list'],
])('%s is drawn as %s', (path, shape) => {
  expect(pageLook(path, '').shape).toBe(shape);
});

test.each<[string, PageShape]>([['', 'start'], ['?table=orders', 'steps'], ['?sql=1', 'desk'], ['?kind=text', 'desk']])(
  'a new question or card takes the shape its address asks for: "%s"',
  (search, shape) => {
    expect(pageLook('/questions/new', search).shape).toBe(shape);
    expect(pageLook('/dashboards/3/cards/new', search).shape).toBe(shape);
  },
);
