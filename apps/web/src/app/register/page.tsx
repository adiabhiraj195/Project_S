import { AppShell } from "../../components/AppShell";
import { AuthForm } from "../../components/AuthForm";

export default function RegisterPage() {
  return (
    <AppShell>
      <div className="py-8">
        <AuthForm mode="register" />
      </div>
    </AppShell>
  );
}
