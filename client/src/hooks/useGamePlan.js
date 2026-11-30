import { useWorkbookScreen } from './useWorkbookScreen.js';
import { SAMPLE_GAME_PLAN } from '../utils/gamePlanSample.js';

/** The Game Plan numbers: from the client's workbook, or sample numbers with a notice. */
export function useGamePlan(clientId) {
  return useWorkbookScreen('game-plan', clientId, SAMPLE_GAME_PLAN);
}
