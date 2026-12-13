import { requirePageAccess } from '@/server/staff-access-http/page-access';
import { IntakeScreen } from '@/intake/intake-screen';

/** S11 / F65: the intake on one screen. */
export default async function IntakePage() {
  await requirePageAccess('orders:create');
  return <IntakeScreen />;
}
