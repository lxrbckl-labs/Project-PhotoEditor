/**
 * YouTube's IFrame player, loaded once on demand. Only what the compilation
 * needs: play, pause, seek and read the time of a soundtrack video.
 */

export type YouTubePlayer = {
  playVideo(): void
  pauseVideo(): void
  seekTo(seconds: number, allowSeekAhead: boolean): void
  getCurrentTime(): number
  getPlayerState(): number
  setVolume(volume: number): void
  destroy(): void
}

type YouTubeApi = {
  Player: new (
    element: HTMLElement,
    options: {
      videoId: string
      width?: string | number
      height?: string | number
      playerVars?: Record<string, string | number>
      events?: {
        onReady?: () => void
        onStateChange?: (event: { data: number }) => void
        onError?: (event: { data: number }) => void
      }
    }
  ) => YouTubePlayer
}

declare global {
  interface Window {
    YT?: YouTubeApi
    onYouTubeIframeAPIReady?: () => void
  }
}

/** The player's "playing" state. */
export const YT_PLAYING = 1
/** The player's "buffering" state: it is loading, not stopped. */
export const YT_BUFFERING = 3

let loading: Promise<YouTubeApi> | null = null

/** Load YouTube's player script, once. */
export function loadYouTube(): Promise<YouTubeApi> {
  if (window.YT?.Player) return Promise.resolve(window.YT)
  loading ??= new Promise((resolve, reject) => {
    const previous = window.onYouTubeIframeAPIReady
    window.onYouTubeIframeAPIReady = () => {
      previous?.()
      resolve(window.YT!)
    }
    const script = document.createElement("script")
    script.src = "https://www.youtube.com/iframe_api"
    script.async = true
    script.onerror = () => {
      loading = null
      reject(new Error("YouTube's player didn't load."))
    }
    document.head.append(script)
  })
  return loading
}
