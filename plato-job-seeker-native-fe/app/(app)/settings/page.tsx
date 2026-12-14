import { redirect } from "next/navigation"

// Settings moved into Profile (design board 4c "Profile: your profile and settings").
export default function SettingsPage() {
  redirect("/profile?tab=settings")
}
