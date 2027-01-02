import { Contact, InfoPage } from "@/components/site/info-page"
import { Tick } from "@/components/site/ui"
import { UploadButton } from "@/components/site/upload-button"
import { pageMeta, PRIVACY, TERMS } from "@/lib/site"

export const metadata = pageMeta({
  title: "How Plato Applies for You and Protects Your Data",
  description: "The rules Plato follows when it applies to jobs in your name: only jobs you pick, one submit each, no invented answers. And where your data goes.",
  path: "/security/",
})

// What the code does today; keep it true when the code changes.
const RULES = [
  ["Apply where you didn’t choose", "Only the jobs you picked, up to ten per batch."],
  ["Press Submit twice", "The limit is in the code, not in an instruction to the AI. One press per application."],
  ["Solve a captcha", "A human check is yours to solve. Plato waits and tells you which tab."],
  ["Invent an answer", "A fact your profile lacks becomes a question to you, asked once."],
  ["Claim success without proof", "An application counts as sent only when the site’s own confirmation is on screen."],
  ["Talk to anyone else", "The extension talks only to Plato’s server, api.platohiring.com. No analytics, no third-party code."],
]

const DATA = [
  ["Your account", "Name, email, phone and a hashed password. The password itself is never stored."],
  ["Your profile", "What you enter or upload for applications. Resume files in private storage, served only to you."],
  ["AI providers", "Your profile and the job text go to OpenAI and Anthropic to rank jobs and write answers. Not used to train their models under our terms."],
  ["Employers", "When you apply, what you submit goes to that employer’s form, as if you sent it yourself."],
  ["Payments", "You pay on Stripe’s page. Your card details never reach Plato."],
  ["No one else", "No ads, no tracking cookies, no data sold."],
]

export default function SecurityPage() {
  return (
    <InfoPage path="/security/" name="Rules and data" title="Built like a careful person" lead="Plato applies in your name, so it behaves the way you would: only where you chose, once, and never with an invented answer.">
      <section className="mx-auto max-w-[1208px] px-6 pt-[110px] max-md:pt-16">
        <h2 className="mx-auto max-w-[900px] text-center type-site-title">What Plato will never do</h2>
        <div className="mt-11 grid gap-[18px] md:grid-cols-2 lg:grid-cols-3">
          {RULES.map(([title, text]) => (
            <div key={title} className="rounded-[30px] bg-white p-8 shadow-(--site-lift)">
              <span aria-hidden className="grid size-11 place-items-center rounded-full bg-primary-soft text-primary">
                <svg viewBox="0 0 14 14" width={14} height={14} stroke="currentColor" strokeWidth={2.2} strokeLinecap="round">
                  <path d="M2 2l10 10M12 2 2 12" />
                </svg>
              </span>
              <h3 className="mt-5 text-[22px] leading-[1.2] font-bold tracking-[-.03em]">{title}</h3>
              <p className="mt-2.5 text-[#3e4855]">{text}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="px-3.5 pt-[110px] max-md:pt-16">
        <div className="mx-auto max-w-[1392px] rounded-[36px] bg-primary-soft px-[clamp(20px,4vw,72px)] py-[clamp(56px,7vw,96px)]">
          <h2 className="mx-auto max-w-[900px] text-center type-site-title">Where your data goes</h2>
          <dl className="mx-auto mt-11 grid max-w-[1064px] gap-x-12 gap-y-8 md:grid-cols-2">
            {DATA.map(([title, text]) => (
              <div key={title} className="flex gap-4">
                <Tick size={24} className="mt-0.5" />
                <div>
                  <dt className="text-xl font-bold tracking-[-.02em]">{title}</dt>
                  <dd className="mt-1 text-[#3e4855]">{text}</dd>
                </div>
              </div>
            ))}
          </dl>
          <p className="mx-auto mt-12 max-w-[680px] text-center text-balance [&_a]:font-semibold [&_a]:text-primary [&_a]:underline [&_a]:underline-offset-2">
            Delete everything any time in Profile, Settings, or write to <Contact />. The full text is in the <a href={PRIVACY}>privacy policy</a> and the <a href={TERMS}>terms of service</a>.
          </p>
        </div>
      </section>

      <section className="px-6 pt-[110px] text-center max-md:pt-16">
        <h2 className="mx-auto max-w-[900px] type-site-title">See the jobs that fit you</h2>
        <p className="mx-auto mt-[22px] mb-8 max-w-[560px] text-[19px] text-balance text-text-secondary">Upload your resume and see your best matches. No account needed to try.</p>
        <UploadButton size="large">Upload your resume</UploadButton>
      </section>
    </InfoPage>
  )
}
