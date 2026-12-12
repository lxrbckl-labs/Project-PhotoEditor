import * as React from "react"

import { createPortal } from "react-dom"

import App from "@/App"
import Heatwave from "@/components/heatwave"
import { LoginScreen } from "@/components/login-screen"
import { Toaster } from "@/components/ui/sonner"
import { authState, logOut, SIGNED_OUT, type User } from "@/lib/auth"
import { clearSession } from "@/lib/session"

type State =
  | { kind: "loading" }
  | { kind: "offline" }
  | { kind: "out" }
  | { kind: "in"; user: User }

/**
 * The page's root: the background, the notifications, and either the
 * sign-in screen or the app for whoever is signed in.
 */
export function AuthGate() {
  const [state, setState] = React.useState<State>({ kind: "loading" })

  const check = React.useCallback(() => {
    authState()
      .then(({ user }) =>
        setState(user ? { kind: "in", user } : { kind: "out" })
      )
      .catch(() => setState({ kind: "offline" }))
  }, [])

  React.useEffect(check, [check])

  // The server said this browser is signed out (expired, or signed out in
  // another tab): back to the sign-in screen.
  React.useEffect(() => {
    window.addEventListener(SIGNED_OUT, check)
    return () => window.removeEventListener(SIGNED_OUT, check)
  }, [check])

  const signOut = async () => {
    try {
      await logOut()
    } finally {
      // The open batch belongs to whoever was signed in.
      await clearSession().catch(() => {})
      check()
    }
  }

  return (
    <div className="relative isolate flex h-svh flex-col overflow-hidden bg-background text-foreground">
      {/* The animated background, behind everything else. */}
      <Heatwave
        className="!absolute inset-0 -z-10"
        mouseInteraction={false}
        clickWave={false}
        aria-hidden="true"
      />
      {state.kind === "in" ? (
        <App
          key={state.user.id}
          user={state.user}
          onUser={(user) => setState({ kind: "in", user })}
          onSignOut={() => void signOut()}
        />
      ) : state.kind === "out" ? (
        <LoginScreen onSignedIn={(user) => setState({ kind: "in", user })} />
      ) : state.kind === "offline" ? (
        <div className="flex flex-1 items-center justify-center p-6 text-center text-sm text-muted-foreground">
          This copy of Photo Editor has no server to sign in to.
        </div>
      ) : null}
      {/* Notifications live at the top of the page, outside everything
          else, so an open dialog (and its blurred backdrop) never covers them. */}
      {createPortal(
        <Toaster
          position={
            state.kind === "in"
              ? state.user.settings.toastPosition
              : "top-center"
          }
        />,
        document.body
      )}
    </div>
  )
}
