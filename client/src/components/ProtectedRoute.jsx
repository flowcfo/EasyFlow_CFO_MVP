import { Navigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth.js';

/** A CFO account that has given its password but not yet the authenticator code. */
export const needsCode = (user) => !!user?.two_step?.required && !user.two_step.done;

export default function ProtectedRoute({ children }) {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen bg-offwhite flex items-center justify-center">
        <div className="skeleton w-16 h-16 rounded-full" />
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/" replace />;
  }

  if (needsCode(user)) {
    return <Navigate to="/two-step" replace />;
  }

  return children;
}
