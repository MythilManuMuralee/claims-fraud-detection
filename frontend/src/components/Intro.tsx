import { useEffect, useState } from 'react'
import { BrandMark } from './icons'

const HOLD_MS = 1400
const FADE_MS = 320

/** Opening screen shown once per page load. It has no controls and hands over to the app on its own. */
export function Intro({ onDone }: { onDone: () => void }) {
  const [leaving, setLeaving] = useState(false)
  useEffect(() => {
    const fade = setTimeout(() => setLeaving(true), HOLD_MS)
    const done = setTimeout(onDone, HOLD_MS + FADE_MS)
    return () => {
      clearTimeout(fade)
      clearTimeout(done)
    }
  }, [onDone])
  return (
    <div className={`intro ${leaving ? 'leaving' : ''}`} role="presentation">
      <div className="intro-lockup">
        <span className="intro-partner">ValueMomentum</span>
        <span className="intro-x" aria-hidden="true">×</span>
        <span className="intro-product"><BrandMark /> ClaimAssist</span>
      </div>
      <p className="intro-line">Claims fraud detection</p>
      <span className="intro-progress" aria-hidden="true"><i /></span>
    </div>
  )
}
