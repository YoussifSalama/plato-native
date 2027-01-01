import { initializeApp } from "firebase/app"
import { getAuth, GoogleAuthProvider, inMemoryPersistence, setPersistence, signInWithPopup } from "firebase/auth"

// Firebase only proves who the person is to Google; Plato's own cookie is the session, so nothing of Firebase's is kept.
// Loaded by components/auth/google-button.tsx when a sign-in page opens, never with the rest of the app.
const app = initializeApp({
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
})
const auth = getAuth(app)
void setPersistence(auth, inMemoryPersistence)

/** Google's window; the ID token the server checks, or null when the person closed the window. */
export async function googleIdToken(): Promise<string | null> {
  const provider = new GoogleAuthProvider()
  provider.setCustomParameters({ prompt: "select_account" })
  try {
    return await (await signInWithPopup(auth, provider)).user.getIdToken()
  } catch (e) {
    const code = (e as { code?: string }).code
    if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") return null
    if (code === "auth/popup-blocked") throw new Error("Your browser blocked Google's window. Allow pop-ups for this site and try again.")
    if (code === "auth/network-request-failed") throw new Error("Couldn't reach Google. Check your connection and try again.")
    throw new Error("Google sign-in didn't work. Try again, or use your email and password.")
  }
}
