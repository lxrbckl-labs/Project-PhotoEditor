import * as React from "react"
import { LogInIcon, UserPlusIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { logIn, signUp, type User } from "@/lib/auth"
import { cn } from "@/lib/utils"

/**
 * The screen in front of everything: sign in, or make an account when the
 * server allows it. A frosted card over the background, like the panels.
 */
export function LoginScreen({
  canSignUp,
  onSignedIn,
}: {
  canSignUp: boolean
  onSignedIn: (user: User) => void
}) {
  const [mode, setMode] = React.useState<"login" | "signup">("login")
  const [username, setUsername] = React.useState("")
  const [password, setPassword] = React.useState("")
  const [error, setError] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState(false)
  const signingUp = mode === "signup" && canSignUp

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const user = signingUp
        ? await signUp(username.trim(), password)
        : await logIn(username.trim(), password)
      onSignedIn(user)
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
              autoComplete={signingUp ? "new-password" : "current-password"}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
            {signingUp && (
              <p className="text-xs text-muted-foreground">
                At least 8 characters.
              </p>
            )}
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
          {signingUp ? <UserPlusIcon /> : <LogInIcon />}
          {busy
            ? signingUp
              ? "Making your account…"
              : "Signing in…"
            : signingUp
              ? "Create account"
              : "Sign in"}
        </Button>

        {canSignUp && (
          <p className="text-center text-sm text-muted-foreground">
            {signingUp ? "Have an account? " : "New here? "}
            <button
              type="button"
              className={cn(
                "font-medium text-foreground underline-offset-4 hover:underline"
              )}
              onClick={() => {
                setMode(signingUp ? "login" : "signup")
                setError(null)
              }}
            >
              {signingUp ? "Sign in" : "Create an account"}
            </button>
          </p>
        )}
      </form>
    </div>
  )
}
