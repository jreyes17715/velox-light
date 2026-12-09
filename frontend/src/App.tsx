import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { LoginPage } from './components/Auth/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { SalesPage } from './pages/SalesPage';
import { ConsultorasPage } from './pages/ConsultorasPage';
import { MetasPage } from './pages/MetasPage';
import { AdminPage } from './pages/AdminPage';
import ComisionesPage from './pages/ComisionesPage';
import SuperAdminPage from './pages/SuperAdminPage';
import PerfilPage from './pages/PerfilPage';
import DIQPage from './pages/DIQPage';
import LlaveRosaPage from './pages/LlaveRosaPage';
import ComprasProduccionPage from './pages/ComprasProduccionPage';
import IniciadorasPage from './pages/IniciadorasPage';
import { UNIFICAR_VISTAS } from './utils/features';
import BonosPage from './pages/BonosPage';
import EstrellasPage, { ESTRELLAS_ENABLED } from './pages/EstrellasPage';
import RutaRosaPage, { RUTA_ROSA_ENABLED } from './pages/RutaRosaPage';
import ReportesPage from './pages/ReportesPage';
import CumpleanosPage from './pages/CumpleanosPage';
import { CUMPLEANOS_ACTIVO } from './utils/cumpleanos';
import MarketingPage from './pages/MarketingPage';
import TarjetasPage from './pages/TarjetasPage';
import { useAuthStore } from './store/authStore';
import { useAuth } from './hooks/useAuth';

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { token } = useAuthStore();
  if (!token) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

// Restaura el usuario desde el token al recargar la pagina
function AuthInitializer({ children }: { children: React.ReactNode }) {
  const { isLoading } = useAuth();
  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="text-center text-gray-400">
          <i className="fa-solid fa-spinner fa-spin text-3xl" />
          <p className="mt-3 text-sm">Cargando sesion...</p>
        </div>
      </div>
    );
  }
  return <>{children}</>;
}

// Directoras y DEC: /consultoras ahora vive dentro de Compras y Produccion (vista de grupo).
function ConsultorasRoute() {
  const user = useAuthStore(st => st.user);
  if (UNIFICAR_VISTAS && user && (user.role === 'directora' || user.role === 'diq')) return <Navigate to="/mis-iniciadoras?vista=grupo" replace />;
  return <ConsultorasPage />;
}

function App() {
  return (
    <BrowserRouter>
      <AuthInitializer>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/dashboard" element={<ProtectedRoute><DashboardPage /></ProtectedRoute>} />
          <Route path="/sales" element={<ProtectedRoute><SalesPage /></ProtectedRoute>} />
          <Route path="/consultoras" element={<ProtectedRoute><ConsultorasRoute /></ProtectedRoute>} />
          <Route path="/metas" element={<ProtectedRoute><MetasPage /></ProtectedRoute>} />
          <Route path="/admin" element={<ProtectedRoute><AdminPage /></ProtectedRoute>} />
          <Route path="/comisiones" element={<ProtectedRoute><ComisionesPage /></ProtectedRoute>} />
          <Route path="/superadmin/:tab?" element={<ProtectedRoute><SuperAdminPage /></ProtectedRoute>} />
          <Route path="/perfil" element={<ProtectedRoute><PerfilPage /></ProtectedRoute>} />
          <Route path="/perfil/:userId" element={<ProtectedRoute><PerfilPage /></ProtectedRoute>} />
          <Route path="/diq" element={<ProtectedRoute><DIQPage /></ProtectedRoute>} />
          <Route path="/llave-rosa" element={<ProtectedRoute><LlaveRosaPage /></ProtectedRoute>} />
          <Route path="/mis-iniciadoras" element={<ProtectedRoute>{UNIFICAR_VISTAS ? <ComprasProduccionPage /> : <IniciadorasPage />}</ProtectedRoute>} />
          <Route path="/bonos" element={<ProtectedRoute><BonosPage /></ProtectedRoute>} />
          <Route path="/estrellas" element={ESTRELLAS_ENABLED ? <ProtectedRoute><EstrellasPage /></ProtectedRoute> : <Navigate to="/dashboard" replace />} />
          <Route path="/ruta-rosa" element={RUTA_ROSA_ENABLED ? <ProtectedRoute><RutaRosaPage /></ProtectedRoute> : <Navigate to="/dashboard" replace />} />
          <Route path="/reportes" element={<ProtectedRoute><ReportesPage /></ProtectedRoute>} />
          <Route path="/tarjetas" element={<ProtectedRoute><TarjetasPage /></ProtectedRoute>} />
          <Route path="/cumpleanos" element={CUMPLEANOS_ACTIVO ? <ProtectedRoute><CumpleanosPage /></ProtectedRoute> : <Navigate to="/dashboard" replace />} />
          <Route path="/crm" element={<ProtectedRoute><MarketingPage /></ProtectedRoute>} />
          <Route path="/marketing" element={<Navigate to="/crm" replace />} />
          <Route path="/" element={<Navigate to="/dashboard" replace />} />
          <Route path="*" element={<Navigate to="/dashboard" replace />} />
        </Routes>
      </AuthInitializer>
    </BrowserRouter>
  );
}

export default App;
