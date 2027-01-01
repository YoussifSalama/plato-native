// Where the landing sends people. The app lives on jobs.platohiring.com.
export const APP = "https://jobs.platohiring.com";
export const SIGNUP = `${APP}/signup`;
export const LOGIN = `${APP}/login`;
export const PRIVACY = "/privacy/";
export const TERMS = "/terms/";
// SUPPORT_EMAIL on the server (docker-compose.yml), the same address the app shows.
export const CONTACT = process.env.NEXT_PUBLIC_SUPPORT_EMAIL || "raefalwani06@gmail.com";

export const NAV = [{ href: "/#job-seekers", label: "Job seekers" }, { href: "/#employers", label: "Employers" }, { href: "/security/", label: "Trust" }];
