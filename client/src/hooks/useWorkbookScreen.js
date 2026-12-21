import { useEffect, useState } from 'react';
import { api } from '../utils/api.js';

// Local design preview only (removed from production builds): real workbook numbers without a server.
const DEV_FIXTURES = {
  'game-plan': () => import('../utils/gamePlanDevFixture.json'),
  cash: () => import('../utils/cashDevFixture.json'),
  trends: () => import('../utils/trendsDevFixture.json'),
};

/**
 * Numbers for one workbook-backed screen ('game-plan', 'cash').
 *   - A client with a workbook: the numbers read from their Excel workbook.
 *   - No workbook yet, an empty workbook, or Excel can't be reached: the sample
 *     numbers passed in, with `notice` saying which.
 * clientId is set when the CFO is looking at a client.
 */
export function useWorkbookScreen(screen, clientId, sample) {
  const [state, setState] = useState({ loading: true, plan: sample, notice: null, readAt: null });

  useEffect(() => {
    let alive = true;
    const done = (next) => { if (alive) setState({ loading: false, readAt: null, notice: null, ...next }); };

    async function load() {
      if (import.meta.env.DEV && new URLSearchParams(window.location.search).has('devplan')) {
        const { default: fixture } = await DEV_FIXTURES[screen]();
        return done({ plan: fixture, readAt: new Date().toISOString() });
      }
      try {
        const data = await api.get(clientId ? `/workbook/client/${clientId}/${screen}` : `/workbook/${screen}`);
        if (!data.linked) return done({ plan: sample, notice: 'not-linked' });
        if (data.outdated) return done({ plan: sample, notice: 'outdated' });
        if (data.plan?.empty) return done({ plan: sample, notice: 'empty' });
        return done({ plan: data.plan, readAt: data.readAt, notice: data.stale ? 'stale' : null });
      } catch {
        return done({ plan: sample, notice: 'unreachable' });
      }
    }
    setState((s) => ({ ...s, loading: true }));
    load();
    return () => { alive = false; };
  }, [screen, clientId, sample]);

  return state;
}
