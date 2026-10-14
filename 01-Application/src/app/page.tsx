import { FoundationScreen } from "@/components/foundation-screen";
import { getSystemStatus } from "@/server/system/system-status";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const status = await getSystemStatus();
  return <FoundationScreen status={status} />;
}
