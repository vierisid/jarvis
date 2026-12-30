import React, { useState } from "react";
import {
  CalendarDays,
  FileText,
  Mail,
  MessageSquare,
  Monitor,
  Plug,
} from "lucide-react";
import type { ServiceIcon } from "./model";

const fallbackIcons = {
  mail: Mail,
  calendar: CalendarDays,
  document: FileText,
  message: MessageSquare,
  monitor: Monitor,
  service: Plug,
};

function BrandSvg({ id }: { id: string }) {
  if (id === "google" || id === "gmail") {
    return (
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
        <path fill="#EA4335" d="M12 10.2v3.9h5.4c-.2 1.3-1.5 3.8-5.4 3.8-3.3 0-6-2.7-6-6s2.7-6 6-6c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.7 3.3 14.6 2.4 12 2.4 6.7 2.4 2.4 6.7 2.4 12s4.3 9.6 9.6 9.6c5.5 0 9.2-3.9 9.2-9.4 0-.6-.1-1.1-.2-1.6H12Z" />
        <path fill="#34A853" d="M3.5 7.4 6.7 9.7C7.6 7.5 9.6 6 12 6c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.7 3.3 14.6 2.4 12 2.4c-3.7 0-6.9 2.1-8.5 5Z" />
        <path fill="#FBBC05" d="M12 21.6c2.5 0 4.6-.8 6.2-2.3l-2.9-2.4c-.8.6-1.9 1-3.3 1-2.5 0-4.6-1.7-5.4-4l-3.2 2.5c1.6 3.1 4.8 5.2 8.6 5.2Z" />
        <path fill="#4285F4" d="M21.2 12.2c0-.6-.1-1.1-.2-1.6H12v3.9h5.4c-.3 1.2-1 2.2-2 2.8l2.9 2.4c1.7-1.6 2.9-4 2.9-7.5Z" />
      </svg>
    );
  }
  if (id === "telegram" || id === "telegram-bot") {
    return (
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
        <circle cx="12" cy="12" r="10" fill="#26A5E4" />
        <path fill="#fff" d="M16.9 7.8 15 16.7c-.1.6-.5.7-1 .5l-2.8-2.1-1.4 1.3c-.2.2-.3.3-.6.3l.2-2.9 5.2-4.7c.2-.2 0-.3-.3-.1l-6.4 4-2.8-.9c-.6-.2-.6-.6.1-.9l11-4.2c.5-.2 1 .1.8.9Z" />
      </svg>
    );
  }
  if (id === "discord") {
    return (
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
        <rect width="24" height="24" rx="6" fill="#5865F2" />
        <path fill="#fff" d="M17.3 8.1a12.3 12.3 0 0 0-3-.9l-.4.8a11.3 11.3 0 0 0-3.8 0l-.4-.8a12.3 12.3 0 0 0-3 .9C4.8 11 4.3 13.8 4.5 16.6a12.4 12.4 0 0 0 3.7 1.9l.8-1.3c-.4-.2-.8-.4-1.2-.6l.3-.2c2.3 1.1 4.9 1.1 7.2 0l.3.2c-.4.2-.8.4-1.2.6l.8 1.3a12.4 12.4 0 0 0 3.7-1.9c.3-3.2-.5-6-1.6-8.5ZM9.8 14.9c-.7 0-1.3-.7-1.3-1.5s.6-1.5 1.3-1.5c.8 0 1.3.7 1.3 1.5s-.6 1.5-1.3 1.5Zm4.4 0c-.7 0-1.3-.7-1.3-1.5s.6-1.5 1.3-1.5c.8 0 1.3.7 1.3 1.5s-.6 1.5-1.3 1.5Z" />
      </svg>
    );
  }
  return null;
}

export function ConnectionIcon({
  icon,
  iconUrl,
  serviceId,
  size = "md",
}: {
  icon: ServiceIcon;
  iconUrl?: string | null;
  serviceId?: string | null;
  size?: "sm" | "md" | "lg" | "xl";
}) {
  const [broken, setBroken] = useState(false);
  const normalizedId = serviceId
    ? serviceId
        .replace(/^setup:piece:/, "")
        .replace(/^setup:account:/, "")
        .replace(/^setup:/, "")
        .replace(/^(native|piece|account|channel):/, "")
        .replace(/^@activepieces\/piece-/, "")
        .replace(/^@jarvispieces\/piece-/, "")
    : "";

  if (iconUrl && !broken) {
    return (
      <span className="brief-app-icon" data-size={size}>
        <img
          src={iconUrl}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setBroken(true)}
        />
      </span>
    );
  }

  const brand = normalizedId ? BrandSvg({ id: normalizedId }) : null;
  if (brand) {
    return (
      <span className="brief-app-icon" data-size={size}>
        {brand}
      </span>
    );
  }

  const Icon = fallbackIcons[icon];
  return (
    <span className="brief-connection-icon" data-size={size}>
      <Icon size={size === "lg" || size === "xl" ? 20 : 16} strokeWidth={1.65} aria-hidden="true" />
    </span>
  );
}
