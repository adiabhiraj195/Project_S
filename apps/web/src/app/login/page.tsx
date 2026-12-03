import { AppShell } from "../../components/AppShell";
import { AuthForm } from "../../components/AuthForm";

export default function LoginPage() {
  return (
    <AppShell>
      <div className="py-8">
        <AuthForm mode="login" />
      </div>
    </AppShell>
  );
}
