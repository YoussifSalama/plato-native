"use client"

import { type ReactNode, useEffect, useState, useSyncExternalStore } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Controller, useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { motion } from "motion/react"
import { ArrowRight, CircleAlert, Loader2, Sparkles } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { RequiredMark } from "@/components/required-mark"
import { SuccessModal } from "@/components/success-modal"
import { InfoTip } from "@/components/info-tip"
import { getMe, login, loginWithGoogle, safeNext, signup } from "@/lib/auth/api"
import { GOOGLE_ON, GoogleButton } from "@/components/auth/google-button"
import { clearLoginNotice, readLoginNotice } from "@/lib/api-client"
import { claimGuest } from "@/lib/jobs/guest"
import { googlePhoneSchema, loginSchema, signupSchema, type GooglePhoneValues, type LoginFormValues, type SignupFormValues } from "@/lib/auth/schema"
import { fadeUpItem, staggerContainer } from "@/lib/motion-variants"

function AuthFormShell({
  heading,
  subheading,
  google,
  children,
  formError,
  submitLabel,
  isSubmitting,
  onSubmit,
  footer,
}: {
  heading: string
  subheading: string
  google?: ReactNode
  children: ReactNode
  formError: string | null
  submitLabel: string
  isSubmitting: boolean
  onSubmit: () => void
  footer: ReactNode
}) {
  return (
    <motion.form
      initial="hidden"
      animate="show"
      variants={staggerContainer}
      className="flex w-full flex-col gap-5"
      onSubmit={onSubmit}
    >
      <motion.div variants={fadeUpItem} className="flex flex-col gap-1.5">
        <h1 className="type-page-title flex items-center gap-2 text-foreground">
          {heading}
          <motion.span
            animate={{ rotate: [0, 15, -10, 0], scale: [1, 1.15, 1] }}
            transition={{ duration: 2.4, repeat: Infinity, repeatDelay: 1.5, ease: "easeInOut" as const }}
          >
            <Sparkles className="size-5 text-primary" />
          </motion.span>
        </h1>
        <p className="type-body text-text-secondary">{subheading}</p>
      </motion.div>

      {google && <motion.div variants={fadeUpItem}>{google}</motion.div>}

      <motion.div variants={fadeUpItem}>
        <FieldGroup>{children}</FieldGroup>
      </motion.div>

      {formError && (
        <p role="alert" className="flex items-start gap-2 rounded-lg border border-l-[3px] border-l-destructive bg-card px-3 py-2.5 text-sm text-destructive animate-in fade-in-0 slide-in-from-top-1 duration-200">
          <CircleAlert className="mt-0.5 size-4 shrink-0" />
          {formError}
        </p>
      )}

      <motion.div
        variants={fadeUpItem}
        whileHover={!isSubmitting ? { scale: 1.02 } : undefined}
        whileTap={!isSubmitting ? { scale: 0.98 } : undefined}
      >
        <Button
          type="submit"
          disabled={isSubmitting}
          className="group/submit relative h-11 w-full overflow-hidden shadow-md shadow-primary/30 transition-[background-color,box-shadow] duration-200 hover:shadow-lg hover:shadow-primary/40"
        >
          {/* A light sweeps across on hover. */}
          <span aria-hidden className="pointer-events-none absolute inset-y-0 -left-1/2 w-1/3 -skew-x-12 bg-white/25 opacity-0 transition-[left,opacity] duration-700 ease-out group-hover/submit:left-[120%] group-hover/submit:opacity-100 motion-reduce:hidden" />
          {isSubmitting && <Loader2 className="size-4 animate-spin" />}
          {submitLabel}
          {!isSubmitting && <ArrowRight className="size-4 transition-transform duration-200 group-hover/submit:translate-x-0.5" />}
        </Button>
      </motion.div>

      <motion.div variants={fadeUpItem}>{footer}</motion.div>
    </motion.form>
  )
}

function FooterLink({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} className="group/foot block text-center text-sm text-text-secondary">
      {label.split("? ")[0]}?{" "}
      <span className="inline-flex items-center gap-1 font-semibold text-primary transition-colors duration-200 group-hover/foot:text-primary-hover">
        {label.split("? ")[1]}
        <ArrowRight className="size-3.5 transition-transform duration-200 group-hover/foot:translate-x-0.5" />
      </span>
    </Link>
  )
}

// Where a login lands. Onboarding not finished: it comes first (a claimed guest's CV and choices are already filled in).
// Else a search made before logging in (public /search) opens, then the page they were sent here from.
async function afterLogin(router: ReturnType<typeof useRouter>) {
  const me = await getMe()
  const next = safeNext(new URLSearchParams(window.location.search).get("next"))
  const claimed = await claimGuest()
  router.push(!me.onboarding_completed ? "/onboarding" : (claimed ?? next ?? "/"))
}

type NewGoogle = { idToken: string; email: string; name: string }

// Google knows the email and name; the phone goes on every application, so a new account gives it here.
function GooglePhoneForm({ who, onBack }: { who: NewGoogle; onBack: () => void }) {
  const router = useRouter()
  const [formError, setFormError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<GooglePhoneValues>({ resolver: zodResolver(googlePhoneSchema), defaultValues: { fullName: who.name, phone: "" } })

  async function onSubmit(values: GooglePhoneValues) {
    setFormError(null)
    setIsSubmitting(true)
    try {
      await loginWithGoogle(who.idToken, values)
      await claimGuest()
      router.push("/onboarding")
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Something went wrong")
      setIsSubmitting(false)
    }
  }

  return (
    <AuthFormShell
      heading="One last thing"
      subheading={`You're signing up as ${who.email}. Add your phone and you're in.`}
      formError={formError}
      submitLabel={isSubmitting ? "Creating your account…" : "Create account"}
      isSubmitting={isSubmitting}
      onSubmit={handleSubmit(onSubmit)}
      footer={
        <div className="flex flex-col gap-3 text-center text-sm text-text-secondary">
          <p>
            By creating an account you accept the{" "}
            <a href="https://platohiring.com/terms/" target="_blank" rel="noopener" className="underline underline-offset-2 transition-colors duration-200 hover:text-primary">
              Terms of Service
            </a>{" "}
            and{" "}
            <a href="https://platohiring.com/privacy/" target="_blank" rel="noopener" className="underline underline-offset-2 transition-colors duration-200 hover:text-primary">
              Privacy Policy
            </a>
            .
          </p>
          <button type="button" onClick={onBack} className="font-semibold text-primary transition-colors duration-200 hover:text-primary-hover">
            Use another account
          </button>
        </div>
      }
    >
      <Field data-invalid={!!errors.fullName}>
        <FieldLabel htmlFor="fullName">
          Full name <RequiredMark />
        </FieldLabel>
        <Input id="fullName" autoComplete="name" {...register("fullName")} placeholder={"eg. John Doe"} />
        <FieldError errors={[errors.fullName]} />
      </Field>
      <Field data-invalid={!!errors.phone}>
        <span className="flex items-center gap-1.5">
          <FieldLabel htmlFor="phone">
            Phone <RequiredMark />
          </FieldLabel>
          <InfoTip text="Plato puts it on the job applications it fills in for you, so employers can reach you. Include your country code." label="Why Plato needs your phone" />
        </span>
        <Input id="phone" type="tel" autoComplete="tel" autoFocus {...register("phone")} placeholder={"eg. +1 (555) 123-4567"} />
        <FieldError errors={[errors.phone]} />
      </Field>
    </AuthFormShell>
  )
}

function SignupForm({ onGoogle }: { onGoogle: (idToken: string) => Promise<void> }) {
  const router = useRouter()
  const [formError, setFormError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [success, setSuccess] = useState(false)
  const {
    register,
    control,
    handleSubmit,
    formState: { errors },
  } = useForm<SignupFormValues>({
    resolver: zodResolver(signupSchema),
    defaultValues: {
      fullName: "",
      email: "",
      phone: "",
      password: "",
      termsAccepted: false as unknown as true,
    },
  })

  // After the welcome a new account always walks through onboarding; a search made before signing up (public
  // /search) is claimed first, so onboarding opens with its CV and choices filled in and the search stays on the account.
  useEffect(() => {
    if (!success) return
    const timeout = setTimeout(() => router.push("/onboarding"), 1400)
    return () => clearTimeout(timeout)
  }, [success, router])

  async function onSubmit(values: SignupFormValues) {
    setFormError(null)
    setIsSubmitting(true)
    try {
      await signup(values)
      await claimGuest()
      setSuccess(true)
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Something went wrong")
      setIsSubmitting(false)
    }
  }

  return (
    <>
      <AuthFormShell
        heading="Create your account"
        subheading="Set up once. Plato searches, ranks and applies for you from then on. A search you started from your CV comes with you."
        google={GOOGLE_ON && <GoogleButton disabled={isSubmitting} onToken={onGoogle} onError={setFormError} />}
        formError={formError}
        submitLabel={isSubmitting ? "Creating your account…" : "Create account"}
        isSubmitting={isSubmitting}
        onSubmit={handleSubmit(onSubmit)}
        footer={
          <div className="flex flex-col gap-2">
            <FooterLink href="/login" label="Already have an account? Log in" />
            <FooterLink href="/search" label="Just looking? See jobs from your CV first, no account" />
          </div>
        }
      >
        <Field data-invalid={!!errors.fullName}>
          <FieldLabel htmlFor="fullName">
            Full name <RequiredMark />
          </FieldLabel>
          <Input id="fullName" autoComplete="name" {...register("fullName")} placeholder={"eg. John Doe"} />
          <FieldError errors={[errors.fullName]} />
        </Field>

        <Field data-invalid={!!errors.email}>
          <FieldLabel htmlFor="email">
            Email <RequiredMark />
          </FieldLabel>
          <Input id="email" type="email" autoComplete="email" {...register("email")} placeholder={"eg. john.doe@example.com"} />
          <FieldError errors={[errors.email]} />
        </Field>

        <Field data-invalid={!!errors.phone}>
          <span className="flex items-center gap-1.5">
            <FieldLabel htmlFor="phone">
              Phone <RequiredMark />
            </FieldLabel>
            <InfoTip text="Plato puts it on the job applications it fills in for you, so employers can reach you. Include your country code." label="Why Plato needs your phone" />
          </span>
          <Input id="phone" type="tel" autoComplete="tel" {...register("phone")} placeholder={"eg. +1 (555) 123-4567"} />
          <FieldError errors={[errors.phone]} />
        </Field>

        <Field data-invalid={!!errors.password}>
          <FieldLabel htmlFor="password">
            Password <RequiredMark />
          </FieldLabel>
          <Input id="password" type="password" autoComplete="new-password" {...register("password")} placeholder={"eg. ••••••••"} />
          <FieldError errors={[errors.password]} />
        </Field>

        <Field data-invalid={!!errors.termsAccepted}>
          {/* The label's links are one line of text, not flex items, and the error sits under it. */}
          <div className="flex items-start gap-2">
            <Controller
              control={control}
              name="termsAccepted"
              render={({ field }) => (
                <Checkbox id="termsAccepted" checked={field.value === true} onCheckedChange={field.onChange} className="mt-px" />
              )}
            />
            <FieldLabel htmlFor="termsAccepted" className="font-normal">
              <span>
                I accept the{" "}
                <a href="https://platohiring.com/terms/" target="_blank" rel="noopener" className="underline underline-offset-2 transition-colors duration-200 hover:text-primary">
                  Terms of Service
                </a>{" "}
                and{" "}
                <a href="https://platohiring.com/privacy/" target="_blank" rel="noopener" className="underline underline-offset-2 transition-colors duration-200 hover:text-primary">
                  Privacy Policy
                </a>
              </span>
            </FieldLabel>
          </div>
          <FieldError errors={[errors.termsAccepted]} />
        </Field>
      </AuthFormShell>

      <SuccessModal open={success} title="Welcome to Plato!" description="Your account is ready. Next: tell Plato what you're looking for…" />
    </>
  )
}

const noSubscribe = () => () => {}

function LoginForm({ onGoogle }: { onGoogle: (idToken: string) => Promise<void> }) {
  const router = useRouter()
  const [formError, setFormError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: "", password: "" },
  })

  // Sent here because the session was refused (a blocked account): say why until the next try.
  const notice = useSyncExternalStore(noSubscribe, readLoginNotice, () => null)

  async function onSubmit(values: LoginFormValues) {
    clearLoginNotice()
    setFormError(null)
    setIsSubmitting(true)
    try {
      await login(values)
      await afterLogin(router)
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Something went wrong")
      // Only on failure: on success the button stays busy until the next page takes over.
      setIsSubmitting(false)
    }
  }

  return (
    <AuthFormShell
      heading="Welcome back"
      subheading="Your matches, searches and applications are where you left them."
      google={GOOGLE_ON && <GoogleButton disabled={isSubmitting} onToken={onGoogle} onError={setFormError} />}
      formError={formError ?? notice}
      submitLabel={isSubmitting ? "Logging in…" : "Log in"}
      isSubmitting={isSubmitting}
      onSubmit={handleSubmit(onSubmit)}
      footer={
        <div className="flex flex-col gap-2">
          <FooterLink href="/signup" label="New here? Create an account" />
          <FooterLink href="/search" label="Just looking? See jobs from your CV first, no account" />
        </div>
      }
    >
      <Field data-invalid={!!errors.email}>
        <FieldLabel htmlFor="email">
          Email <RequiredMark />
        </FieldLabel>
        <Input id="email" type="email" autoComplete="email" {...register("email")} placeholder={"eg. john.doe@example.com"} />
        <FieldError errors={[errors.email]} />
      </Field>

      <Field data-invalid={!!errors.password}>
        <div className="flex items-center justify-between">
          <FieldLabel htmlFor="password">
            Password <RequiredMark />
          </FieldLabel>
          <Link href="/forgot-password" className="-my-1 py-1 text-xs font-medium text-primary underline-offset-4 transition-colors duration-200 hover:text-primary-hover hover:underline">
            Forgot password?
          </Link>
        </div>
        <Input id="password" type="password" autoComplete="current-password" {...register("password")} placeholder={"eg. ••••••••"} />
        <FieldError errors={[errors.password]} />
      </Field>
    </AuthFormShell>
  )
}

function AuthForm({ mode }: { mode: "signup" | "login" }) {
  const router = useRouter()
  const [who, setWho] = useState<NewGoogle | null>(null)
  // One button on both pages: an email with an account logs in, a new one gives its phone first.
  async function onGoogle(idToken: string) {
    clearLoginNotice()
    const r = await loginWithGoogle(idToken)
    if ("needs_phone" in r) setWho({ idToken, email: r.email, name: r.name })
    else await afterLogin(router)
  }
  if (who) return <GooglePhoneForm who={who} onBack={() => setWho(null)} />
  return mode === "signup" ? <SignupForm onGoogle={onGoogle} /> : <LoginForm onGoogle={onGoogle} />
}

export { AuthForm }
