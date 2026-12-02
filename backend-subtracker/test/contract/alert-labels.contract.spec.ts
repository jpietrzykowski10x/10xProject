import {
  BUDGET_ALERT_LABELS,
  DUPLICATE_WARNING_LABELS,
} from '../../src/subscriptions/alert-summary.js';
import { readFrontendSource } from '../support/frontend-source.js';

// The alert summary mail (S-21) says the same words as the frontend's dashboard and lists: each
// map of the mail equals the frontend's map of the same name, keys and texts.
const BACKEND_FILE = 'backend-subtracker/src/subscriptions/alert-summary.ts';
const FRONTEND_FILE = 'subscriptions/subscription-labels.ts';

describe('alert labels: mail vs frontend', () => {
  const frontend = readFrontendSource(FRONTEND_FILE);

  it.each(['BUDGET_ALERT_LABELS', 'DUPLICATE_WARNING_LABELS'] as const)(
    '%s of the mail equals the frontend copy',
    (name) => {
      const backend = { BUDGET_ALERT_LABELS, DUPLICATE_WARNING_LABELS }[name];
      expect(
        backend,
        `${name} diverged: ${BACKEND_FILE} (actual) vs frontend-subtracker/src/app/${FRONTEND_FILE} (expected)`,
      ).toEqual(frontend.stringRecord(name));
    },
  );
});
