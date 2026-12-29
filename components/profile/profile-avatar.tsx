"use client";

import { useState } from "react";
import { getProfileAvatarPresentation } from "@/lib/profile-avatar-presentation";

type ProfileAvatarProps = {
  avatarUrl?: string | null;
  initials: string;
  username?: string | null;
  size?: "nav" | "chat" | "submission" | "pill" | "small" | "medium" | "large" | "hero";
  decorative?: boolean;
  className?: string;
  glow?: boolean;
};

const sizeClasses = {
  nav: "h-full w-full",
  chat: "h-7 w-7 text-[10px]",
  submission: "h-7 w-7 text-[9px]",
  pill: "h-8 w-8 text-[10px] sm:h-9 sm:w-9 sm:text-xs",
  small: "h-10 w-10 text-xs",
  medium: "h-14 w-14 text-base",
  large: "h-24 w-24 text-2xl",
  hero: "h-28 w-28 text-3xl sm:h-36 sm:w-36 sm:text-4xl",
};

export function ProfileAvatar({
  avatarUrl,
  initials,
  username,
  size = "large",
  decorative = false,
  className = "",
  glow = false,
}: ProfileAvatarProps) {
  const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null);
  const { showImage, showSilhouette } = getProfileAvatarPresentation(
    avatarUrl,
    failedAvatarUrl,
  );

  const sharedClassName = `${sizeClasses[size]} relative shrink-0 overflow-hidden rounded-full ${showSilhouette ? "profile-avatar-placeholder" : "theme-surface-strong"} ${className}`;

  const avatar = (
    <span
      aria-label={decorative ? undefined : `Avatar de @${username ?? initials}`}
      aria-hidden={decorative ? "true" : undefined}
      className={`${sharedClassName} inline-flex items-center justify-center font-bold`}
      role={decorative ? undefined : "img"}
    >
      {showSilhouette ? (
        <svg aria-hidden="true" className="h-4/5 w-4/5" fill="currentColor" viewBox="0 0 24 24">
          <circle cx="12" cy="6.5" r="5.25" />
          <path d="M3 19.5C3.9 15.4 7.6 13 12 13s8.1 2.4 9 6.5a2.5 2.5 0 0 1-2.45 3H5.45a2.5 2.5 0 0 1-2.45-3Z" />
        </svg>
      ) : null}
      {showImage ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          alt=""
          className="absolute inset-0 h-full w-full object-cover"
          onError={() => setFailedAvatarUrl(avatarUrl ?? null)}
          src={avatarUrl ?? undefined}
        />
      ) : null}
    </span>
  );

  if (!glow) {
    return avatar;
  }

  return <span className="profile-avatar-glow">{avatar}</span>;
}
