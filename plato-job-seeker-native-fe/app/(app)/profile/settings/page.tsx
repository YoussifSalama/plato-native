import { Suspense } from "react"
import { ProfileView } from "../profile-view"

export default function Page() {
  return (
    <Suspense fallback={null}>
      <ProfileView sec="settings" />
    </Suspense>
  )
}
