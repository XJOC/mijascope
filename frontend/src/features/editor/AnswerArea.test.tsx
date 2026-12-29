import { act, useState } from 'react';
import { expect, test, vi } from 'vitest';

import { ApiError } from '../../api/client';
import { t } from '../../i18n';
import { bareDef } from '../builder/testDefs';
import { shopSchema } from '../builder/testSchema';
import { mount } from '../dashboards/linkedFixtures';
import { AnswerArea } from './AnswerArea';
import { RunButton } from './RunButton';
import type { CardDraft } from './useCardDraft';
import type { Preview } from './usePreview';
import { emptyWidget } from './widgetInput';

const idle = { pending: false, error: null, result: null, lastGood: null, files: null, ranSql: null } as unknown as Preview;
const form = { ...emptyWidget(1, bareDef()), chart_type: 'table' as const };

/** A question on tables of unknown size: it waits to be run, on the stage its answer will stand on. */
function Asked() {
  const [preview, setPreview] = useState(idle);
  const draft = {
    form, name: 'Orders', filters: [], values: {}, access: 'uses', filtered: false, preview,
    builder: { active: true, def: form.builder, broken: false, runnable: true, labels: new Map(), verdict: { auto: false, reason: 'view' }, schema: { isPending: false, data: shopSchema() } },
    run: () => setPreview({ ...idle, pending: true }),
  } as unknown as CardDraft;
  return (
    <>
      <AnswerArea draft={draft} answer={{ form, preview, old: false }} frame={null} />
      <button onClick={() => setPreview({ ...idle, error: new ApiError(504, 'query_timeout') } as Preview)}>Fail</button>
      <button onClick={() => setPreview({ ...idle, result: { columns: ['id'], rows: [[7]], truncated: false } } as Preview)}>Answer</button>
    </>
  );
}

function drawn<T>(node: T | undefined): T {
  if (node === undefined) throw new Error('not drawn');
  return node;
}

test('the focus waits on the stage when the button pressed there gives way to what it asked for', async () => {
  const page = await mount('', {}, () => <Asked />);
  const stage = () => drawn(page.host.find((node) => node.tagName === 'SECTION')[0]);
  const first = stage();
  expect(first.attributes.get('tabindex')).toBe('-1');
  const focus = vi.spyOn(first, 'focus');
  await page.press(t('editor.run'));
  expect(page.button(t('editor.run'))).toBeUndefined();
  // Where it is already in sight: a phone must not jump to its top.
  expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
  await page.press('Fail');
  await page.press(t('builder.retry'));
  expect(focus).toHaveBeenCalledTimes(2);
  await page.press('Answer');
  expect(stage().textContent).toContain('7');
  expect(stage()).toBe(first);
});

test('a run on its way keeps its button, dimmed, and a second press asks for nothing', async () => {
  const run = vi.fn();
  const page = await mount('', {}, () => <RunButton onRun={run} pending primary />);
  const button = drawn(page.button(t('editor.running')));
  expect(button.attributes.has('disabled')).toBe(false);
  expect(button.attributes.get('aria-disabled')).toBe('true');
  await act(async () => { for (const press of page.host.handlers.click) press({ type: 'click', target: button, preventDefault() {} }); });
  expect(run).not.toHaveBeenCalled();
});
