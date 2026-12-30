import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import type { ScenarioResult } from '../../physics/scenarioRunner';
import { ChecksBadge } from '../DesignChecks';

afterEach(cleanup);

it('does not show what is not sure as a success, nor as a failure', () => {
  const shown = (...statuses: ScenarioResult['status'][]) => {
    cleanup();
    render(<ChecksBadge results={statuses.map((status, i) => ({ id: String(i), status }) as ScenarioResult)} />);
    return screen.getByRole('status').textContent;
  };
  expect(shown('PASS', 'PASS')).toBe('Design checks 2/2PASS');
  expect(shown('PASS', 'UNSURE')).toBe('Design checks 1/2UNSURE');
  expect(shown('FAIL', 'UNSURE')).toBe('Design checks 0/2FAIL');
});
