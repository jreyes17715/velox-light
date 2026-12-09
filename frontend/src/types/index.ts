export interface User {
  userId: string;
  sapUserId: string;
  name: string;
  email: string | null;
  role: 'directora' | 'consultora' | 'diq' | 'iniciadora' | 'empleado' | 'superadmin';
  unitName: string | null;
  isSuperAdmin: boolean;
  // Usuarios del sistema (role 'empleado'): modulos del Super Admin que puede ver (solo lectura)
  permissions?: string[];
  status?: string | null;
  rutaRosaTitulo?: string | null;
  supervisorId: string | null;
  subordinates: { id: string; name: string; sapUserId: string }[];
}

export interface OverviewData {
  user: { name: string; role: string; unitName?: string | null };
  totalSales: number;
  todaySales: number;
  todayCount: number;
  targetAmount: number;
  achievementPercent: number;
  salesCount: number;
  subordinateCount: number;
  currency: string;
  period: { month: number; year: number };
}

export interface SubordinateData {
  id: string;
  name: string;
  sapUserId: string;
  totalSales: number;
  targetAmount: number;
  achievementPercent: number;
  salesCount: number;
  status?: string | null;
}

export interface Sale {
  id: string;
  sapOrderId: string;
  sapDocNum: number | null;
  amount: number;
  currency: string;
  saleDate: string;
  status: string;
  userId: string;
  isManualInvoice?: boolean;
}

export interface PaginatedResponse<T> {
  data: T[];
  page: number;
  limit: number;
  total: number;
  totalAmount?: number; // suma de todo lo filtrado (solo /sales)
}
