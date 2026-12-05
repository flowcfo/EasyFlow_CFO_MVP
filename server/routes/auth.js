import { Router } from 'express';
import { supabaseAdmin, supabaseSignInClient } from '../db/supabase.js';
import { authGuard, authGuardPasswordOnly } from '../middleware/authGuard.js';
import { twoStepStatus, startSetup, checkCode, renewSession, TwoStepError } from '../auth/twoStep.js';
import { authLimiter } from '../middleware/rateLimiter.js';

const router = Router();

/**
 * A client's row in their CFO's client book starts as 'pending' when invited.
 * The first time the client is signed in (after Set Password, or a normal login),
 * flip it to 'active' so the CFO view stops showing "Invite pending".
 */
async function markClientActive(user) {
  if (!user?.id || user.user_type !== 'client') return;
  try {
    await supabaseAdmin
      .from('partner_clients')
      .update({ status: 'active' })
      .eq('client_user_id', user.id)
      .eq('status', 'pending');
  } catch (err) {
    console.error('[auth] could not mark client active:', err.message);
  }
}

router.post('/signup', authLimiter, async (req, res, next) => {
  try {
    const { email, password, full_name, business_name, revenue_band, industry, partner_id } = req.body;

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    const { data: authData, error: authError } = await supabaseAdmin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });

    if (authError) {
      return res.status(400).json({ error: authError.message });
    }

    // Determine user_type and tier based on partner invite
    const isPartnerClient = !!partner_id;
    const user_type = isPartnerClient ? 'client' : 'owner';
    const tier = isPartnerClient ? 'harvest' : 'free';

    await supabaseAdmin.from('users').insert({
      id: authData.user.id,
      email,
      full_name,
      business_name,
      revenue_band,
      industry,
      user_type,
      managed_by_partner_id: partner_id || null,
      tier,
    });

    await supabaseAdmin.from('game_progress').insert({
      user_id: authData.user.id,
      profit_score: 0,
      profit_tier: 1,
      current_streak: 0,
      longest_streak: 0,
    });

    // If this is a partner-invited client, update the pending partner_clients record
    if (partner_id) {
      await supabaseAdmin
        .from('partner_clients')
        .update({ status: 'active', client_user_id: authData.user.id })
        .eq('partner_id', partner_id)
        .eq('status', 'pending')
        .is('client_user_id', null);
    }

    const { data: session, error: signInError } = await supabaseSignInClient().auth.signInWithPassword({
      email,
      password,
    });

    if (signInError) {
      return res.status(400).json({ error: signInError.message });
    }

    res.json({
      user: { id: authData.user.id, email, full_name, business_name, tier, user_type },
      access_token: session.session.access_token,
      refresh_token: session.session.refresh_token,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/login', authLimiter, async (req, res, next) => {
  try {
    const { email, password } = req.body;

    const { data, error } = await supabaseSignInClient().auth.signInWithPassword({ email, password });

    if (error) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const { data: profile } = await supabaseAdmin
      .from('users')
      .select('*')
      .eq('id', data.user.id)
      .single();

    await markClientActive(profile);

    // If user is a partner-managed client, include brand config
    let brand_config = null;
    if (profile?.managed_by_partner_id) {
      const { data: partner } = await supabaseAdmin
        .from('partners')
        .select('brand_name, logo_url, primary_color')
        .eq('id', profile.managed_by_partner_id)
        .single();
      brand_config = partner;
    }

    res.json({
      user: profile,
      brand_config,
      two_step: twoStepStatus({ ...data.user, ...profile }, data.session.access_token),
      access_token: data.session.access_token,
      refresh_token: data.session.refresh_token,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/partner-brand/:partnerId', async (req, res, next) => {
  try {
    const { data: partner, error } = await supabaseAdmin
      .from('partners')
      .select('brand_name, logo_url, primary_color')
      .eq('id', req.params.partnerId)
      .single();

    if (error || !partner) {
      return res.status(404).json({ error: 'Partner not found' });
    }

    res.json(partner);
  } catch (err) {
    next(err);
  }
});

router.post('/demo-upgrade', authGuard, async (req, res, next) => {
  try {
    // Dev-only: lets us preview tier-gated screens without Stripe. Production must go through /stripe/checkout.
    if (process.env.NODE_ENV === 'production') {
      return res.status(404).json({ error: 'Not found' });
    }
    const { tier } = req.body;
    const validTiers = ['free', 'clarity', 'control', 'harvest'];
    if (!validTiers.includes(tier)) {
      return res.status(400).json({ error: `Invalid tier. Must be one of: ${validTiers.join(', ')}` });
    }

    const { error } = await supabaseAdmin
      .from('users')
      .update({ tier })
      .eq('id', req.user.id);

    if (error) throw new Error(error.message);

    res.json({ tier, message: `Upgraded to ${tier}` });
  } catch (err) {
    next(err);
  }
});

router.post('/logout', authGuardPasswordOnly, async (req, res) => {
  res.json({ message: 'Logged out' });
});

router.get('/me', authGuardPasswordOnly, async (req, res, next) => {
  try {
    await markClientActive(req.user);

    let brand_config = null;
    if (req.user?.managed_by_partner_id) {
      const { data: partner } = await supabaseAdmin
        .from('partners')
        .select('brand_name, logo_url, primary_color')
        .eq('id', req.user.managed_by_partner_id)
        .single();
      brand_config = partner;
    }

    res.json({ user: req.user, brand_config, two_step: req.twoStep });
  } catch (err) {
    next(err);
  }
});

// Two-step sign-in. Both answer with the password-only session, so they sit behind authGuardPasswordOnly.
const twoStepAnswer = (work) => async (req, res, next) => {
  try {
    res.json(await work(req));
  } catch (err) {
    if (err instanceof TwoStepError) return res.status(err.status).json({ error: err.message });
    next(err);
  }
};
router.post('/two-step/setup', authLimiter, authGuardPasswordOnly, twoStepAnswer((req) => startSetup(req.user, req.accessToken)));
router.post('/two-step/check', authLimiter, authGuardPasswordOnly, twoStepAnswer((req) => checkCode(req.user, req.accessToken, req.body)));

// "Keep me signed in for 30 days": a trusted computer swaps its refresh token for a fresh session.
router.post('/refresh', authLimiter, twoStepAnswer((req) => renewSession(req.body?.refresh_token)));

export default router;
