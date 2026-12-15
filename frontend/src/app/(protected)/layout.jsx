import { AuthProvider } from "../../auth/AuthContext";
import Layout from "../../components/Layout";
import { requireUser } from "../../server/data";
import { RealtimeProvider } from "../../realtime/RealtimeProvider";

export default async function ProtectedLayout({ children }) {
  const user = await requireUser();
  return (
    <AuthProvider initialUser={user}>
      <Layout>
        {user.role === "ADMIN" ? (
          <RealtimeProvider>{children}</RealtimeProvider>
        ) : (
          children
        )}
      </Layout>
    </AuthProvider>
  );
}
