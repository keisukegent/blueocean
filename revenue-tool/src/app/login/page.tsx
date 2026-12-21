import { LoginForm } from "./LoginForm";

export default function LoginPage() {
  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-xl border border-line bg-white p-8">
        <div className="text-[13px] font-bold tracking-wider text-sea">BLUEOCEAN</div>
        <h1 className="mb-6 mt-1 text-2xl font-bold">収益ダッシュボード</h1>
        <LoginForm />
        <p className="mt-6 text-xs leading-relaxed text-muted">登録済みのメールアドレスだけが利用できます。</p>
      </div>
    </main>
  );
}
