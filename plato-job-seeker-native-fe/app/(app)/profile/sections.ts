// One page per Profile section: /profile/about, /profile/cv, /profile/answers, /profile/plan, /profile/settings.
export const SECTIONS = ["about", "cv", "answers", "plan", "settings"] as const
export type Sec = (typeof SECTIONS)[number]
