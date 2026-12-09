import { Layout } from '../components/Layout/Layout';
import { useAuthStore } from '../store/authStore';
import { BonosDirectoraCard } from '../components/Common/BonosDirectoraCard';

// Menú izquierdo: Bonos incentivos (solo directoras). Reutiliza la tarjeta del perfil.
export default function BonosPage() {
  const user = useAuthStore(s => s.user);
  return (
    <Layout>
      <div className="p-4 sm:p-6 max-w-5xl mx-auto w-full">
        {user && user.role === 'directora' ? <BonosDirectoraCard directoraId={user.userId} esPropio /> : (
          <p className="text-sm text-gray-500">Esta sección es exclusiva para directoras.</p>
        )}
      </div>
    </Layout>
  );
}
