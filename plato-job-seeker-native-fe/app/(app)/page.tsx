"use client"

import { useCallback, useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { motion } from "motion/react"
import { getMe } from "@/lib/auth/api"
import { getHome, setWeeklyGoal, type HomeData } from "@/lib/home/api"
import { setSaved } from "@/lib/jobs/api"
import { ApplyChoose } from "./jobs/components/apply-choose"
import { Applications, Following, Greeting, HomeError, HomeSkeleton, KpiSkeleton, Kpis, MatchCard, NoMatches, SeeAll, summaryLine, useReveal, Waiting } from "./_home/home-parts"

// Board 2a, Home: the greeting with what Plato did lately and the week in four numbers, what waits on you,
// the top 3 matches, your applications and companies you follow that are hiring. One read: GET /job-seeker/home.
export default function Home() {
  const router = useRouter()
  const [d, setD] = useState<HomeData | null>(null)
  const [failed, setFailed] = useState(false)
  const [loading, setLoading] = useState(true)
  const [apply, setApply] = useState<string[] | null>(null)
  const { group, item } = useReveal()

  const fetchHome = useCallback(
    () =>
      getHome()
        .then((x) => {
          setD(x)
          setFailed(false)
        })
        .catch(() => setFailed(true))
        .finally(() => setLoading(false)),
    [],
  )
  const retry = () => {
    setLoading(true)
    void fetchHome()
  }

  useEffect(() => {
    // Signed out goes to /login from the app shell; a new account finishes onboarding first.
    getMe()
      .then((me) => me.onboarding_completed === false && router.replace("/onboarding"))
      .catch(() => {})
    void fetchHome()
  }, [router, fetchHome])

  // Fresh numbers when the seeker comes back to the tab or an application changes; every 20 s while Plato is applying.
  const applying = !!d && d.live.working > 0
  useEffect(() => {
    const quiet = () => document.visibilityState === "visible" && getHome().then(setD).catch(() => undefined)
    window.addEventListener("focus", quiet)
    window.addEventListener("plato:applications-changed", quiet)
    const id = applying ? setInterval(quiet, 20_000) : undefined
    return () => {
      window.removeEventListener("focus", quiet)
      window.removeEventListener("plato:applications-changed", quiet)
      if (id) clearInterval(id)
    }
  }, [applying])

  const toggleSave = (jobId: string, value: boolean) => {
    const flip = (v: boolean) => setD((cur) => cur && { ...cur, matches: { ...cur.matches, items: cur.matches.items.map((m) => (m.job_id === jobId ? { ...m, saved: v } : m)) } })
    flip(value)
    setSaved(jobId, value).catch(() => flip(!value))
  }
  const saveGoal = async (target: number) => {
    const r = await setWeeklyGoal(target)
    setD((cur) => cur && { ...cur, goal: { ...cur.goal, target: r.target } })
  }

  const isNew = !!d && !d.matches.total && !d.applications.total
  return (
    <div className="pb pb-home flex-1" data-tour-state={d ? (isNew ? "home.new" : "home.active") : undefined}>
      <main className="pb-pad hm-main">
        <Greeting name={d?.first_name ?? ""} kpis={d ? <Kpis d={d} onGoal={saveGoal} /> : failed ? null : <KpiSkeleton />}>
          {d ? (
            <motion.p key="line" style={{ margin: 0 }} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.2 }}>
              {summaryLine(d)}
            </motion.p>
          ) : (
            !failed && <span className="sk" aria-hidden="true" style={{ display: "block", width: "70%", height: 15, marginTop: 4 }} />
          )}
        </Greeting>

        {failed && !d && <HomeError onRetry={retry} busy={loading} />}
        {!d && !failed && <HomeSkeleton />}

        {d && (
          <>
            {d.waiting.total > 0 && <Waiting w={d.waiting} />}

            <section data-tour="home-top-matches" aria-labelledby="hm-top" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                <h2 id="hm-top" style={{ margin: 0, fontSize: 19, fontWeight: 800, letterSpacing: "-.01em" }}>
                  Top matches for you
                </h2>
                {d.matches.total > 0 && <SeeAll total={d.matches.total} />}
              </div>
              {d.matches.items.length ? (
                <motion.div className="hm-grid3" {...group}>
                  {d.matches.items.map((m) => (
                    <motion.div key={m.id} variants={item.variants} style={{ display: "flex", minWidth: 0 }}>
                      <MatchCard m={m} onApply={() => setApply([m.job_id])} onSave={() => toggleSave(m.job_id, !m.saved)} />
                    </motion.div>
                  ))}
                </motion.div>
              ) : (
                <NoMatches />
              )}
            </section>

            <motion.div className="hm-grid2" {...group}>
              <motion.div variants={item.variants} style={{ display: "flex", minWidth: 0 }}>
                <Applications a={d.applications} />
              </motion.div>
              <motion.div variants={item.variants} style={{ display: "flex", minWidth: 0 }}>
                <Following f={d.following} />
              </motion.div>
            </motion.div>
          </>
        )}
      </main>
      <ApplyChoose
        jobIds={apply}
        onClose={() => setApply(null)}
        onStarted={() => {
          const ids = apply ?? []
          setApply(null)
          setD((cur) => cur && { ...cur, matches: { ...cur.matches, items: cur.matches.items.filter((m) => !ids.includes(m.job_id)) } })
          void getHome().then(setD).catch(() => undefined)
        }}
      />
    </div>
  )
}
