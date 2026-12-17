import { useEffect, useState } from 'react'
import { dateKey } from '@/lib/schedule'

// Refresh the local day when midnight passes or the Mac wakes up. Computing
// the next midnight in local time also works on 23- and 25-hour days.
export function useToday() {
  const [today, setToday] = useState(() => dateKey(new Date()))
  useEffect(() => {
    let timer: number
    function refresh() {
      window.clearTimeout(timer)
      const now = new Date()
      setToday(dateKey(now))
      const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
      timer = window.setTimeout(refresh, +next - +now + 50)
    }
    refresh()
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])
  return today
}
