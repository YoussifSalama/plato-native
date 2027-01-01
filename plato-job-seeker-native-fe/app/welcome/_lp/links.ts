// Where the job-seeker landing sends people: this app's own pages. The legal pages stay on platohiring.com.
// The front door is the no-account search; signing up later keeps the CV and the search.
export const SEARCH = "/search";
export const SIGNUP = "/signup";
export const LOGIN = "/login";
const SITE = "https://platohiring.com";
export const PRIVACY = `${SITE}/privacy/`;
export const TERMS = `${SITE}/terms/`;
export const SECURITY = `${SITE}/security/`;

// One page: the nav jumps to its sections.
export const NAV = [
  { href: "#story", label: "How it works" },
  { href: "#inside", label: "Features" },
  { href: "#countries", label: "Countries" },
  { href: "#pricing", label: "Pricing" },
  { href: "#faq", label: "FAQ" },
];

// Where the jobs come from: LinkedIn and employers' own career sites (the job index, plato-native-be/src/modules/ingest).
// The rest are the hiring systems those career sites run on. Never name a board the index does not read.
export const SOURCES: [string, string][] = [
  ["LinkedIn", "#0a66c2"], ["Career sites", "#005ba7"], ["Greenhouse", "#24a47f"], ["Lever", "#1e1d2b"], ["Ashby", "#5b4cf0"], ["Workable", "#1a9e8f"],
  ["SmartRecruiters", "#1c9a4b"], ["BambooHR", "#4c8c2b"], ["Recruitee", "#2b6cb0"], ["Teamtailor", "#e5484d"], ["Personio", "#0b6e4f"], ["JazzHR", "#d97706"],
];

// Every feature is on every plan; plans differ by tokens. Paid plans can't be bought yet (payments are off in the
// API, credits.service.ts), so they show as coming soon.
export const PLANS = [
  { id: "free", name: "Free", price: 0, tokens: "1,000", items: ["Search, ranking and match scores", "The Chrome extension applies for you", "Tailored CVs and cover letters", "Job alerts"], cta: "Start free", hi: true },
  { id: "pro", name: "Pro", price: 19, tokens: "7,000", items: ["Everything in Free", "7x the tokens for searching, CVs and applying"], cta: "Coming soon", soon: true },
  { id: "max", name: "Max", price: 59, tokens: "25,000", items: ["Everything in Free", "Room for searching every day"], cta: "Coming soon", soon: true },
];
export const PACKS = [["1,000", 5], ["3,000", 12], ["10,000", 35]] as const;
