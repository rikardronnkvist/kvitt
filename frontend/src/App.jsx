import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import Login from './pages/Login.jsx';
import Recover from './pages/Recover.jsx';
import QrLoginPage from './pages/QrLoginPage.jsx';
import Dashboard from './pages/Dashboard.jsx';
import GroupView from './pages/GroupView.jsx';
import AddExpense from './pages/AddExpense.jsx';
import Admin from './pages/Admin.jsx';
import GroupStatistics from './pages/GroupStatistics.jsx';
import InvitePage from './pages/InvitePage.jsx';
import About from './pages/About.jsx';
import ApiTokens from './pages/ApiTokens.jsx';
import OAuthAuthorize from './pages/OAuthAuthorize.jsx';
import AppShell from './components/AppShell.jsx';
import { parseUser } from './lib/session.js';
import { getAccountDestination } from './lib/postLoginNavigation.js';

function ProtectedRoute() {
  const location = useLocation();
  const token = localStorage.getItem('token');
  if (!token) {
    const account = location.pathname === '/' ? getAccountDestination(location.search) : null;
    return <Navigate to={account ? `/login?account=${account}` : '/login'} replace />;
  }
  return <Outlet />;
}

function AdminRoute() {
  const user = parseUser();
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  if (!user.is_admin) {
    return <Navigate to="/" replace />;
  }
  return <Outlet />;
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Login />} />
      <Route path="/about" element={<About />} />
      <Route path="/recover" element={<Recover />} />
      <Route path="/qr-login/:token" element={<QrLoginPage />} />
      <Route path="/invite/:token" element={<InvitePage />} />
      <Route path="/oauth/authorize" element={<OAuthAuthorize />} />
      <Route element={<ProtectedRoute />}>
        <Route element={<AppShell />}>
          <Route path="/" element={<Dashboard />} />
          <Route path="/groups/:slug" element={<GroupView />} />
          <Route path="/groups/:slug/statistics" element={<GroupStatistics />} />
          <Route path="/groups/:slug/expenses/new" element={<AddExpense />} />
          <Route path="/my-apps" element={<ApiTokens />} />
          <Route path="/api-tokens" element={<Navigate to="/my-apps" replace />} />
          <Route element={<AdminRoute />}>
            <Route path="/admin" element={<Admin />} />
          </Route>
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
