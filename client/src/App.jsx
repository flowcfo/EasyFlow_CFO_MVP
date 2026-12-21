import { Routes, Route, Navigate } from 'react-router-dom';
import { AnimatePresence } from 'framer-motion';
import { useAuth } from './hooks/useAuth.js';

import Login from './screens/Login.jsx';
import ForgotPassword from './screens/ForgotPassword.jsx';
import ResetPassword from './screens/ResetPassword.jsx';
import SetPassword from './screens/SetPassword.jsx';
import TwoStep from './screens/TwoStep.jsx';

import InputEngine from './screens/InputEngine.jsx';
import ProfitDashboard from './screens/ProfitDashboard.jsx';
import OwnerPayGap from './screens/OwnerPayGap.jsx';
import BreakevenCalculator from './screens/BreakevenCalculator.jsx';
import ProductivityScorecard from './screens/ProductivityScorecard.jsx';
import ProfitLeaksFinder from './screens/ProfitLeaksFinder.jsx';
import FourForcesAllocator from './screens/FourForcesAllocator.jsx';
import ScenarioModeler from './screens/ScenarioModeler.jsx';
import TwelveMonthForecast from './screens/TwelveMonthForecast.jsx';
import ForecastView from './screens/ForecastView.jsx';
import Rolling12Screen from './screens/Rolling12Screen.jsx';
import HireCalculator from './screens/HireCalculator.jsx';
import PricingCalculator from './screens/PricingCalculator.jsx';
import WeeklyScorecard from './screens/WeeklyScorecard.jsx';
import OwnerPayRoadmap from './screens/OwnerPayRoadmap.jsx';
import ActionPlan from './screens/ActionPlan.jsx';
import IntegrationHub from './screens/IntegrationHub.jsx';
import GamePlan from './screens/GamePlan.jsx';
import ToolsHub from './screens/ToolsHub.jsx';
import { TargetVsActualSection } from './screens/ComingWithWorkbook.jsx';
import Cash from './screens/Cash.jsx';
import Trends from './screens/Trends.jsx';
import UnitEconomics from './screens/UnitEconomics.jsx';

import PartnerDashboard from './partner/PartnerDashboard.jsx';
import WhiteLabelSettings from './partner/WhiteLabelSettings.jsx';
import AddonSettings from './partner/AddonSettings.jsx';
import ClientWorkbench from './partner/ClientWorkbench.jsx';
import BooksSorter from './partner/BooksSorter.jsx';
import MarketingReport from './partner/MarketingReport.jsx';

import DashboardLayout from './components/DashboardLayout.jsx';
import ProtectedRoute from './components/ProtectedRoute.jsx';
import TierGate from './components/TierGate.jsx';

function PartnerRoute({ children }) {
  const { user } = useAuth();
  if (user?.user_type !== 'partner') {
    return <Navigate to="/app/game-plan" replace />;
  }
  return children;
}

export default function App() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen bg-offwhite flex items-center justify-center">
        <div className="skeleton w-16 h-16 rounded-full" />
      </div>
    );
  }

  return (
    <AnimatePresence mode="wait">
      <Routes>
        {/* Public auth flow. No self-signup, no scorecard funnel. */}
        <Route path="/" element={<Navigate to="/login" replace />} />
        <Route path="/login" element={<Login />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/set-password" element={<SetPassword />} />
        <Route path="/two-step" element={<TwoStep />} />

        {/* Self-signup is disabled. Inbound /signup links land on Login with a closed-access banner. */}
        <Route path="/signup" element={<Navigate to="/login?closed=1" replace />} />

        <Route path="/app" element={<ProtectedRoute><DashboardLayout /></ProtectedRoute>}>
          <Route index element={<Navigate to="game-plan" replace />} />
          {/* The six client sections (menu order): Game Plan, Cash, Tools, Home, Target vs. Actual, Enter this month */}
          <Route path="game-plan" element={<GamePlan />} />
          <Route path="cash" element={<Cash />} />
          <Route path="trends" element={<Trends />} />
          <Route path="unit-economics" element={<UnitEconomics />} />
          <Route path="tools" element={<ToolsHub />} />
          <Route path="target-vs-actual" element={<TargetVsActualSection />} />
          {/* Free tier: Screens 1-3 */}
          <Route path="input" element={<InputEngine />} />
          <Route path="dashboard" element={<ProfitDashboard />} />
          <Route path="owner-pay-gap" element={<OwnerPayGap />} />
          {/* Clarity tier ($19.99): Diagnosis + Forecast + Pricing */}
          <Route path="breakeven" element={<TierGate required="clarity"><BreakevenCalculator /></TierGate>} />
          <Route path="productivity" element={<TierGate required="clarity"><ProductivityScorecard /></TierGate>} />
          <Route path="leaks" element={<TierGate required="clarity"><ProfitLeaksFinder /></TierGate>} />
          <Route path="forecast" element={<TierGate required="clarity"><ForecastView /></TierGate>} />
          <Route path="forecast-classic" element={<TierGate required="clarity"><TwelveMonthForecast /></TierGate>} />
          <Route path="rolling12" element={<TierGate required="clarity"><Rolling12Screen /></TierGate>} />
          <Route path="pricing" element={<TierGate required="clarity"><PricingCalculator /></TierGate>} />
          {/* Control tier ($49.99): Planning + AI */}
          <Route path="four-forces" element={<TierGate required="control"><FourForcesAllocator /></TierGate>} />
          <Route path="scenarios" element={<TierGate required="control"><ScenarioModeler /></TierGate>} />
          <Route path="action-plan" element={<TierGate required="control"><ActionPlan /></TierGate>} />
          {/* Harvest tier ($99.99): Decision tools + Weekly */}
          <Route path="hire" element={<TierGate required="harvest"><HireCalculator /></TierGate>} />
          <Route path="weekly" element={<TierGate required="harvest"><WeeklyScorecard /></TierGate>} />
          <Route path="pay-roadmap" element={<TierGate required="harvest"><OwnerPayRoadmap /></TierGate>} />
          {/* Integrations (Clarity+) */}
          <Route path="integrations" element={<TierGate required="clarity"><IntegrationHub /></TierGate>} />
        </Route>

        {/* Partner Routes */}
        <Route path="/partner" element={<ProtectedRoute><DashboardLayout /></ProtectedRoute>}>
          <Route index element={<Navigate to="dashboard" replace />} />
          <Route path="dashboard" element={<PartnerRoute><PartnerDashboard /></PartnerRoute>} />
          <Route path="whitelabel" element={<PartnerRoute><WhiteLabelSettings /></PartnerRoute>} />
          <Route path="addons" element={<PartnerRoute><AddonSettings /></PartnerRoute>} />

          {/* Read a client's QuickBooks and sort it into the EasyFlow P&L. Clients never see this. */}
          <Route path="books/:clientId" element={<PartnerRoute><BooksSorter /></PartnerRoute>} />
          {/* Follow a client's marketing from spend to cash: ad platforms, CRM, QuickBooks. Clients never see this. */}
          <Route path="marketing/:clientId" element={<PartnerRoute><MarketingReport /></PartnerRoute>} />

          {/* Per-client CFO workbench. All 14 Easy Numbers screens, scoped to a client's draft. */}
          <Route path="client/:clientId" element={<PartnerRoute><ClientWorkbench /></PartnerRoute>}>
            <Route index element={<Navigate to="game-plan" replace />} />
            <Route path="game-plan" element={<GamePlan />} />
            <Route path="cash" element={<Cash />} />
          <Route path="trends" element={<Trends />} />
          <Route path="unit-economics" element={<UnitEconomics />} />
            <Route path="tools" element={<ToolsHub />} />
            <Route path="target-vs-actual" element={<TargetVsActualSection />} />
            <Route path="input" element={<InputEngine />} />
            <Route path="dashboard" element={<ProfitDashboard />} />
            <Route path="owner-pay-gap" element={<OwnerPayGap />} />
            <Route path="breakeven" element={<BreakevenCalculator />} />
            <Route path="productivity" element={<ProductivityScorecard />} />
            <Route path="leaks" element={<ProfitLeaksFinder />} />
            <Route path="forecast" element={<ForecastView />} />
            <Route path="forecast-classic" element={<TwelveMonthForecast />} />
            <Route path="rolling12" element={<Rolling12Screen />} />
            <Route path="pricing" element={<PricingCalculator />} />
            <Route path="four-forces" element={<FourForcesAllocator />} />
            <Route path="scenarios" element={<ScenarioModeler />} />
            <Route path="action-plan" element={<ActionPlan />} />
            <Route path="hire" element={<HireCalculator />} />
            <Route path="weekly" element={<WeeklyScorecard />} />
            <Route path="pay-roadmap" element={<OwnerPayRoadmap />} />
          </Route>
        </Route>

        {/* Anything unknown sends to login. */}
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    </AnimatePresence>
  );
}
