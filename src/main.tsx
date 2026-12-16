import { StrictMode } from "react"
import { createRoot } from "react-dom/client"

import "./index.css"
import { AuthGate } from "./components/auth-gate.tsx"
import { SharedPhoto } from "./components/shared-photo.tsx"
import { linkToken } from "./lib/library.ts"

// A share link (/s/<token>) shows its one photo to anyone, signed in or not.
const token = linkToken(window.location.pathname)

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {token ? <SharedPhoto token={token} /> : <AuthGate />}
  </StrictMode>
)
