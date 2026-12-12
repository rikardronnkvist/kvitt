import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import Layout from './components/Layout.jsx';
import Login from './pages/Login.jsx';
import About from './pages/About.jsx';
import TripList from './pages/TripList.jsx';
import NewTrip from './pages/NewTrip.jsx';
import TripView from './pages/TripView.jsx';
import JoinTrip from './pages/JoinTrip.jsx';
import QrLoginPage from './pages/QrLoginPage.jsx';
import { getToken, rememberAfterLogin } from './lib/session.js';

function ProtectedRoute() {
  const location = useLocation();
  if (!getToken()) {
    rememberAfterLogin(location.pathname);
    return <Navigate to="/login" replace />;
  }
  return <Outlet />;
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/about" element={<About />} />
      <Route path="/qr-login/:token" element={<QrLoginPage />} />
      <Route path="/join/:token" element={<JoinTrip />} />
      <Route element={<ProtectedRoute />}>
        <Route element={<Layout />}>
          <Route path="/" element={<TripList />} />
          <Route path="/trips/new" element={<NewTrip />} />
          <Route path="/trips/:slug" element={<TripView />} />
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
