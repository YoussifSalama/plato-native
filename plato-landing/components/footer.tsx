import Link from "next/link";
import { Logo } from "./nav";
import { APP, CONTACT, LOGIN, PRIVACY, TERMS } from "./links";

export function Footer() {
  return (
    <footer className="foot">
      <div className="wrap">
        <div className="foot-grid">
          <div>
            <Link className="brand" href="/"><Logo />Plato</Link>
            <p>Plato builds hiring and job search for Egypt, Saudi Arabia and the UAE. The job search is open now; Plato for employers is on its way.</p>
          </div>
          <div><h4>Trust</h4><Link href="/security/">Rules and data</Link><Link href={PRIVACY}>Privacy policy</Link><Link href={TERMS}>Terms of service</Link></div>
          <div><h4>Job seekers</h4><a href={APP}>Find a job with Plato</a><a href={`${APP}/search`}>Find jobs from your CV</a><a href={LOGIN}>Log in</a><a href={`mailto:${CONTACT}`}>{CONTACT}</a></div>
        </div>
        <div className="foot-bottom"><span>© 2027 Plato · platohiring.com</span><span>Made for job seekers who&apos;d rather interview than fill forms.</span></div>
      </div>
    </footer>
  );
}
