import { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { api } from '../utils/api.js';

// Real QuickBooks companies are connected by the CFO. This card only shows for the demo.
const DEMO_REALM = 'demo-realm-123456';

export default function IntegrationHub() {
  const [statuses, setStatuses] = useState({});
  const [loading, setLoading] = useState(true);
  const [connecting, setConnecting] = useState(null);

  useEffect(() => {
    loadStatuses();
  }, []);

  async function loadStatuses() {
    try {
      const data = await api.get('/integrations/status');
      setStatuses(data.integrations || {});
    } catch (err) {
      console.error('Failed to load integration statuses:', err);
    } finally {
      setLoading(false);
    }
  }

  async function handleDemoConnect() {
    setConnecting('demo');
    try {
      await api.post('/integrations/demo/connect');
      await loadStatuses();
    } catch (err) {
      console.error('Demo connect failed:', err);
    } finally {
      setConnecting(null);
    }
  }

  async function handleDisconnect() {
    try {
      await api.delete('/integrations/demo/disconnect');
      setStatuses({});
    } catch (err) {
      console.error('Failed to disconnect the demo:', err);
    }
  }

  async function handlePull() {
    try {
      await api.post('/integrations/demo/pull');
      await loadStatuses();
    } catch (err) {
      console.error('Failed to refresh the demo:', err);
    }
  }

  const demo = statuses.qbo?.realm_id === DEMO_REALM ? statuses.qbo : null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-heading font-bold text-white">Integrations</h1>
        <p className="text-stone font-body text-sm mt-1">
          Upload an Excel or CSV file from your accounting software. Your CFO connects QuickBooks for you.
        </p>
      </div>

      <div className="bg-navy-light rounded-xl p-4 border border-orange/20">
        <div className="flex items-center gap-3">
          <span className="text-2xl">📄</span>
          <div className="flex-1">
            <h3 className="text-white font-heading font-semibold">Excel/CSV Upload</h3>
            <p className="text-stone text-xs font-body">Upload a P&L export from any accounting software.</p>
          </div>
          <label className="bg-orange text-white px-4 py-2 rounded-lg font-heading font-semibold text-sm cursor-pointer hover:bg-orange/90 transition">
            Upload File
            <input
              type="file"
              className="hidden"
              accept=".xlsx,.xls,.csv"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                const buffer = await file.arrayBuffer();
                try {
                  const data = await api.upload('/integrations/excel/upload', buffer, file.name);
                  console.log('Parsed:', data);
                } catch (err) {
                  console.error('Upload failed:', err);
                }
              }}
            />
          </label>
        </div>
      </div>

      <div className="bg-gradient-to-r from-orange/20 to-orange/5 rounded-xl p-4 border border-orange/30">
        <div className="flex items-center gap-3">
          <span className="text-2xl">🧪</span>
          <div className="flex-1">
            <h3 className="text-white font-heading font-semibold">Demo Mode — QuickBooks Simulation</h3>
            <p className="text-stone text-xs font-body">
              No QuickBooks account? Connect with sample data from a realistic $850K home-services business.
            </p>
          </div>
          {demo ? (
            <span className="text-xs font-body px-2 py-1 rounded-full bg-green-500/20 text-green-400">
              Demo Active
            </span>
          ) : !statuses.qbo?.connected && (
            <button
              onClick={handleDemoConnect}
              disabled={connecting === 'demo' || loading}
              className="bg-orange text-white px-4 py-2 rounded-lg font-heading font-semibold text-sm hover:bg-orange/90 transition disabled:opacity-50"
            >
              {connecting === 'demo' ? 'Connecting...' : 'Try Demo'}
            </button>
          )}
        </div>
      </div>

      {demo && (
        <motion.div
          className="bg-navy-light rounded-xl p-4 border border-white/5"
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
        >
          <div className="flex items-start gap-3 mb-3">
            <span className="text-2xl">📊</span>
            <div className="flex-1">
              <h3 className="text-white font-heading font-semibold text-sm">QuickBooks demo</h3>
              <p className="text-stone text-xs font-body">Sample data, not a real company.</p>
            </div>
          </div>
          {demo.last_pulled_at && (
            <p className="text-stone text-xs font-body mb-3">
              Last synced: {new Date(demo.last_pulled_at).toLocaleDateString()}
            </p>
          )}
          <div className="flex gap-2">
            <button
              onClick={handlePull}
              className="bg-orange/20 text-orange px-3 py-1.5 rounded-lg text-sm font-heading font-semibold hover:bg-orange/30 transition"
            >
              Refresh Data
            </button>
            <button
              onClick={handleDisconnect}
              className="bg-red-500/20 text-red-400 px-3 py-1.5 rounded-lg text-sm font-heading font-semibold hover:bg-red-500/30 transition"
            >
              Disconnect
            </button>
          </div>
        </motion.div>
      )}
    </div>
  );
}
