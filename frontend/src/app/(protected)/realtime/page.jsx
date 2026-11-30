import { requireAdmin } from "../../../server/data";
import RealtimePage from "../../../realtime/RealtimePage";
export default async function Page() {
  await requireAdmin();
  return <RealtimePage />;
}
