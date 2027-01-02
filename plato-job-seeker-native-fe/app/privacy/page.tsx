import { Contact, Legal, type LegalSection } from "@/components/site/info-page"
import { pageMeta } from "@/lib/site"

export const metadata = pageMeta({
  title: "Privacy Policy | Plato",
  description: "What Plato stores about you, which services it sends data to, how long it keeps it, and how to delete your account, CV and application history.",
  path: "/privacy/",
})

// Linked from the Chrome Web Store listing of the Plato Apply extension (a privacy policy URL is required there)
// and from the app. The address keeps its slash at the end. Plain statements of what the code actually does; keep it true when the code changes.
const UPDATED = "2 January 2027"

const sections: LegalSection[] = [
  { id: "what-plato-is", title: "What Plato is", body: <p>Plato helps a job seeker find jobs and apply to them. You create an account, build a profile, search jobs, and apply. The <b>Plato Apply</b> Chrome extension fills application forms in your own browser from that profile, for the jobs you chose. This policy covers the website (platohiring.com and jobs.platohiring.com), the API (api.platohiring.com) and the extension.</p> },
  { id: "what-we-store", title: "What we store", body: (
    <ul>
      <li><b>Account:</b> your name, email address, phone number and a hashed password. The password itself is never stored. If you continue with Google, Google tells us your name and email address; we never see your Google password.</li>
      <li><b>A search without an account:</b> the resume you upload, what Plato read in it, and your search. They are deleted after 7 days unless you create an account, which takes them over.</li>
      <li><b>Profile:</b> what you enter or upload to be used in applications: work history, education, skills, links, preferences, and your resume files. Resume files live in private object storage (Cloudflare R2) and are served only to you.</li>
      <li><b>Job activity:</b> your searches, the jobs you saved or applied to, each application&apos;s status, and the answers you gave to application questions so you are not asked twice.</li>
      <li><b>Usage:</b> how many AI tokens your account used, for the credit balance and for cost reporting.</li>
      <li><b>Payments:</b> what you bought, when and for how much. Card details go to Stripe and never reach Plato.</li>
      <li><b>Email:</b> which alert emails we sent you and your alert settings.</li>
    </ul>
  ) },
  { id: "where-it-goes", title: "Where your data goes", body: (
    <>
      <ul>
        <li><b>AI providers (OpenAI, Anthropic):</b> to rank jobs, write answers and drive the extension, your profile and the text of the job posting or application form are sent to these providers for processing. Under the terms we use, they do not train their models on it.</li>
        <li><b>Job sources:</b> a search reads Plato&apos;s own job index, collected in advance from employers&apos; career sites and LinkedIn. Your search terms and profile are not sent to any job site when you search.</li>
        <li><b>The employer:</b> when you apply, what you submit (profile details, resume, answers) goes to that employer&apos;s application form, exactly as if you had submitted it yourself.</li>
        <li><b>Payments (Stripe):</b> when you buy a plan or tokens you pay on Stripe&apos;s page. Stripe gets your email address and payment details.</li>
        <li><b>Email delivery:</b> account emails (confirmation, password reset, job alerts) go through an email delivery service that sees your address and the message.</li>
        <li><b>Error monitoring:</b> when enabled, crash reports may include a user id. Passwords, tokens and keys are stripped before anything leaves the server.</li>
      </ul>
      <p>We do not sell your data, show ads, or share it with anyone else.</p>
    </>
  ) },
  { id: "extension", title: "The Chrome extension", body: (
    <ul>
      <li>It talks only to <code>api.platohiring.com</code>. There is no analytics and no third-party code in it.</li>
      <li>It reads and fills the job application page you asked Plato to apply on, and nothing else. While a run is going it attaches Chrome&apos;s debugger to that one tab, to click and type the way you would, and detaches when the run ends. It never reads your other tabs, console or network.</li>
      <li>It keeps a pairing token for your Plato account in the extension&apos;s local storage. Unlinking the browser, in the extension or on the website, revokes it.</li>
      <li><b>Job-site accounts (off unless you turn it on):</b> some career sites need an account before you can apply. If you allow it on the website&apos;s Browser extension page, the extension creates that account with your email and a strong password it generates in your browser. The password is encrypted there (AES-256-GCM, with a key that is created in your browser and cannot be exported) and kept in the extension&apos;s own storage. It is never sent to Plato or to an AI provider: Plato stores only which site the account is on and which browser holds it. Turning the setting off deletes those records and makes each browser delete its saved passwords; uninstalling the extension also deletes them.</li>
      <li>It stops and asks you when a form needs something your profile does not hold, and always stops for a human check (captcha). It never applies anywhere you did not choose, and never twice to the same job.</li>
    </ul>
  ) },
  { id: "connected-email", title: "Your connected mailbox (Gmail or Outlook)", body: (
    <>
      <p>Connecting a mailbox is optional and off until you do it in Profile, Settings. Plato gets read-only access: it cannot send, change or delete your email.</p>
      <ul>
        <li><b>What it reads:</b> the sender, subject and date of new emails, and of up to 30 days back when you first connect, to find the ones about your applications. It opens an email only when it could be about an application you sent, or when a job site you are applying on has just emailed you a code or a confirmation link.</li>
        <li><b>What it stores:</b> employers&apos; emails matched to one of your applications (sender, subject, date, text and the meeting link), shown to you on that application. Codes and confirmation links are used once and never stored. Other emails are not stored.</li>
        <li><b>Access tokens and your mailbox address:</b> kept so Plato can go on checking for replies. The tokens are encrypted (AES-256-GCM).</li>
        <li><b>Who sees it:</b> only you. The content of your email is not sent to AI providers, not used to train AI models, not used for ads, and not sold or shared.</li>
        <li><b>Stopping it:</b> disconnect any time in Settings. Plato deletes its access tokens; emails already saved on an application stay until your account is deleted. You can also remove Plato in your Google or Microsoft account.</li>
      </ul>
      <p>Plato&apos;s use and transfer to any other app of information received from Google APIs will adhere to the <a href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a>, including the Limited Use requirements.</p>
    </>
  ) },
  { id: "cookies", title: "Cookies", body: <p>Only cookies the product needs: one keeps you signed in, one remembers a search you made without an account (7 days), and one remembers the plan you picked while you create your account (1 hour). No tracking cookies, no advertising cookies.</p> },
  { id: "retention", title: "How long we keep it", body: <p>As long as your account exists. Application history stays so you can see what was sent where; resume files stay until you replace or delete them. Server logs are rotated within weeks.</p> },
  { id: "deleting", title: "Deleting your data", body: <p>In the app, open Profile, Settings, Delete account, and confirm from the link we email you. Or email <Contact /> from your account address. Either way the account, profile, files and application history are deleted. Copies already submitted to employers stay with them.</p> },
  { id: "changes", title: "Changes to this policy", body: <p>When the product changes what it stores or where it sends it, this page changes with it and the date at the top moves. Material changes are announced by email.</p> },
  { id: "contact", title: "Contact", body: <p>Questions about this policy: <Contact />.</p> },
]

export default function PrivacyPage() {
  return <Legal path="/privacy/" name="Privacy policy" title="Privacy policy" lead="What Plato stores, where it sends it, and how to delete it." updated={UPDATED} sections={sections} other={{ href: "/terms/", label: "Terms of service" }} />
}
