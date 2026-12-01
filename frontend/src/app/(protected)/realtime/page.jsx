import { requireAdmin } from "../../../server/data";
import RealtimePage from "../../../views/RealtimePage";
export default async function Page() {
  await requireAdmin();
  return <RealtimePage />;
}
