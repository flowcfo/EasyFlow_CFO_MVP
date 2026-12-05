import { supabaseAdmin } from '../db/supabase.js';
import { twoStepStatus } from '../auth/twoStep.js';

async function guard(req, res, next, needsBothSteps) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Missing or invalid authorization header' });
  }

  const token = authHeader.split(' ')[1];

  try {
    const { data: { user }, error } = await supabaseAdmin.auth.getUser(token);
    if (error || !user) {
      return res.status(401).json({ error: 'Invalid or expired token' });
    }

    const { data: profile } = await supabaseAdmin
      .from('users')
      .select('*')
      .eq('id', user.id)
      .single();

    req.user = { ...user, ...profile };
    req.accessToken = token;
    req.twoStep = twoStepStatus(req.user, token);
  } catch (err) {
    return res.status(401).json({ error: 'Authentication failed' });
  }

  // A CFO account that has only given its password gets no further than the code screen.
  if (needsBothSteps && req.twoStep.required && !req.twoStep.done) {
    return res.status(403).json({ error: 'Enter the code from your authenticator app to continue.', code: 'two_step_required' });
  }
  next();
}

export function authGuard(req, res, next) {
  return guard(req, res, next, true);
}

/** Only for the sign-in screens themselves: who am I, set up or check the code, sign out. */
export function authGuardPasswordOnly(req, res, next) {
  return guard(req, res, next, false);
}

export function optionalAuth(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    req.user = null;
    return next();
  }
  return authGuard(req, res, next);
}
