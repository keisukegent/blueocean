import { NavTabs } from "@/components/NavTabs";
import { isDemo } from "@/lib/env";
import { signOut } from "@/app/login/actions";
import { currentMember } from "@/lib/supabase/server";

export default async function AppLayout({ children }: LayoutProps<"/">) {
  const demo = isDemo();
  const email = demo ? null : await currentMember();
  return (
    <div className="min-h-screen">
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex max-w-[1400px] flex-wrap items-end justify-between gap-x-6 px-4 pt-3 sm:px-8">
          <div className="flex flex-wrap items-end gap-x-8">
            <div className="pb-3 text-[13px] font-bold tracking-wider text-sea">BLUEOCEAN</div>
            <NavTabs />
          </div>
          <div className="flex items-center gap-3 pb-2 text-sm text-muted">
            {email && <span className="hidden sm:inline">{email}</span>}
            {email && (
              <form action={signOut}>
                <button className="min-h-11 rounded-lg px-3 text-subtle hover:bg-ground">ログアウト</button>
              </form>
            )}
          </div>
        </div>
      </header>
      {demo && (
        <div className="border-b border-coral-border bg-coral-50 px-4 py-2 text-center text-sm text-coral-ink">
          デモデータを表示しています（Supabase 未接続）。数値はすべてサンプルです。
        </div>
      )}
      {!demo && !email && (
        <div className="border-b border-coral-border bg-coral-50 px-4 py-2 text-center text-sm text-coral-ink">
          このメールアドレスは利用者として登録されていません。管理者に app_members への追加を依頼してください。
        </div>
      )}
      <main className="mx-auto max-w-[1400px] px-4 py-6 sm:px-8 sm:py-8">{children}</main>
    </div>
  );
}
