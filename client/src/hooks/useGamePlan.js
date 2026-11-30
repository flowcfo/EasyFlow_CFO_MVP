import { useEffect, useState } from 'react';
import { api } from '../utils/api.js';
import { SAMPLE_GAME_PLAN } from '../utils/gamePlanSample.js';

/**
 * The Game Plan numbers for the screen.
 *   - A client with a workbook: the numbers read from their Excel workbook.
 *   - No workbook yet, an empty workbook, or Excel can't be reached: sample numbers,
 *     with `notice` saying which.
 * clientId is set when the CFO is looking at a client.
 */
export function useGamePlan(clientId) {
  const [state, setState] = useState({ loading: true, plan: SAMPLE_GAME_PLAN, notice: null, readAt: null });

  useEffect(() => {
    let alive = true;
    const done = (next) => { if (alive) setState({ loading: false, readAt: null, notice: null, ...next }); };

    async function load() {
      // Local design preview only: real workbook numbers without a server (removed from production builds).
      if (import.meta.env.DEV && new URLSearchParams(window.location.search).has('devplan')) {
        const { default: fixture } = await import('../utils/gamePlanDevFixture.json');
        return done({ plan: fixture, readAt: new Date().toISOString() });
      }
      try {
        const data = await api.get(clientId ? `/workbook/client/${clientId}/game-plan` : '/workbook/game-plan');
        if (!data.linked) return done({ plan: SAMPLE_GAME_PLAN, notice: 'not-linked' });
        if (data.plan?.empty) return done({ plan: SAMPLE_GAME_PLAN, notice: 'empty' });
        return done({ plan: data.plan, readAt: data.readAt, notice: data.stale ? 'stale' : null });
      } catch {
        return done({ plan: SAMPLE_GAME_PLAN, notice: 'unreachable' });
      }
    }
    setState((s) => ({ ...s, loading: true }));
    load();
    return () => { alive = false; };
  }, [clientId]);

  return state;
}
