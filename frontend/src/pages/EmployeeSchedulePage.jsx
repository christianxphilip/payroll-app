import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import SchedulesPage from './SchedulesPage';

const EmployeeSchedulePage = () => {
  const { user } = useAuth();

  if (!user?.managerScope) return <Navigate to="/employee/payslips" replace />;

  return (
    <div className="min-h-screen bg-gray-50 pb-12">

      <main className="mx-auto w-full max-w-[1800px] px-2 py-3 sm:px-4">
        <SchedulesPage />
      </main>
    </div>
  );
};

export default EmployeeSchedulePage;
