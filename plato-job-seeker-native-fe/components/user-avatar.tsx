"use client"

import { useEffect, useState } from "react"
import { cn } from "cn"
import { getPhotoUrl, type AuthUser } from "@/lib/auth/api"

// The account's photo, or its first letter on the dark circle (the owner's top bar). One look in the top bar and Settings.
export function UserAvatar({ user, className }: { user: Pick<AuthUser, "full_name" | "email" | "has_photo" | "updated_at">; className?: string }) {
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    if (!user.has_photo) return
    let url: string | null = null
    let alive = true
    getPhotoUrl()
      .then((u) => (alive ? setSrc((url = u)) : URL.revokeObjectURL(u)))
      .catch(() => undefined) // the letter stays
    return () => {
      alive = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [user.has_photo, user.updated_at])
  const letter = (user.full_name || user.email).trim()[0]?.toUpperCase()
  return (
    <span className={cn("flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-foreground font-semibold text-white", className)}>
      {/* eslint-disable-next-line @next/next/no-img-element -- a blob URL from the API, not a static asset */}
      {user.has_photo && src ? <img src={src} alt="" className="size-full object-cover" /> : letter}
    </span>
  )
}
