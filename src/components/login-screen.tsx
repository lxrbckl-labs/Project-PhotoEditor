import * as React from "react"
import { LogInIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { logIn, type User } from "@/lib/auth"

/**
 * The screen in front of everything: sign in. There is no sign-up; this is
 * a private app and accounts are made on the server (`pnpm users add`).
 * A frosted card over the background, like the panels.
 */
export function LoginScreen({
  onSignedIn,
}: {
  onSignedIn: (user: User) => void
}) {
  const [username, setUsername] = React.useState("")
  const [password, setPassword] = React.useState("")
  const [error, setError] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState(false)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      onSignedIn(await logIn(username.trim(), password))
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
      setPassword("")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto overscroll-none p-4">
      <form
        onSubmit={submit}
        className="w-full max-w-sm animate-in space-y-5 rounded-2xl border bg-background/50 p-6 backdrop-blur-[10px] backdrop-grayscale duration-300 fade-in-0 slide-in-from-bottom-2 motion-reduce:animate-none"
      >
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="username">Username</Label>
            <Input
              id="username"
              autoFocus
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              value={username}
              onChange={(event) => setUsername(event.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="password">Password</Label>
            <Input
              id="password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </div>
        </div>

        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}

        <Button
          type="submit"
          className="w-full"
          disabled={busy || !username.trim() || !password}
        >
          {busy ? "Signing in…" : "Sign in"}
          <LogInIcon />
        </Button>
      </form>
    </div>
  )
}
