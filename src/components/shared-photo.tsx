import * as React from "react"
import { DownloadIcon } from "lucide-react"

import Heatwave from "@/components/heatwave"
import {
  ActionBar,
  ActionButton,
  ActionSpacer,
  ActionText,
} from "@/components/ui/action-bar"
import { formatBytes } from "@/lib/format"

type Linked = {
  name: string
  type: string
  bytes: number
  createdAt: number
  sharedBy: string
}

type State =
  { kind: "loading" } | { kind: "gone" } | { kind: "shown"; photo: Linked }

/**
 * The page a share link opens: one photo, for anyone with the link, with no
 * sign-in and nothing else of the library.
 */
export function SharedPhoto({ token }: { token: string }) {
  const [state, setState] = React.useState<State>({ kind: "loading" })
  const image = `/api/public/${token}/image`

  React.useEffect(() => {
    let cancelled = false
    fetch(`/api/public/${token}`)
      .then(async (response) => {
        if (!response.ok) throw new Error()
        const photo = (await response.json()) as Linked
        if (cancelled) return
        document.title = `Shared by ${photo.sharedBy} · PhotoEditor`
        setState({ kind: "shown", photo })
      })
      .catch(() => {
        if (!cancelled) setState({ kind: "gone" })
      })
    return () => {
      cancelled = true
    }
  }, [token])

  return (
    <div className="relative isolate flex h-svh flex-col overflow-hidden bg-background text-foreground">
      <Heatwave
        className="!absolute inset-0 -z-10"
        mouseInteraction={false}
        clickWave={false}
        aria-hidden="true"
      />
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-4">
        {state.kind === "gone" ? (
          <p className="rounded-xl border border-input bg-background/60 px-4 py-3 text-sm backdrop-blur-[10px]">
            This link doesn&apos;t work anymore.
          </p>
        ) : state.kind === "shown" ? (
          <>
            <img
              src={image}
              alt={state.photo.name}
              className="min-h-0 max-w-full flex-1 object-contain"
              data-testid="shared-image"
            />
            <div className="w-full max-w-xl shrink-0">
              <ActionBar label="Shared photo">
                <ActionText className="min-w-0 truncate">
                  Shared by {state.photo.sharedBy}
                </ActionText>
                <ActionSpacer />
                <ActionButton
                  primary
                  icon={<DownloadIcon />}
                  label="Download"
                  title={`Download, ${formatBytes(state.photo.bytes)}`}
                  onClick={() => window.location.assign(`${image}?download`)}
                />
              </ActionBar>
            </div>
          </>
        ) : null}
      </div>
    </div>
  )
}
