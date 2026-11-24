import { LoginForm } from "@/src/components/login-form";

export const dynamic = "force-dynamic";

export default function LoginPage({ searchParams }: { searchParams: { callbackUrl?: string; error?: string } }) {
  const message = searchParams.error === "CredentialsSignin" ? "The supplied credentials were not recognised." : undefined;
  return <LoginForm callbackUrl={searchParams.callbackUrl} initialError={message} />;
}
