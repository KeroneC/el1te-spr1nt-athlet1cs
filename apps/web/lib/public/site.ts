import {
  Award,
  ClipboardList,
  FileCheck2,
  FileHeart,
  FileText,
  ShieldCheck
} from "lucide-react";
import type { Sponsor } from "./types";

export const BRAND = {
  name: "El1te Spr1nt Athlet1cs",
  slogan: "Greatness begins here; hang on for the ride!",
  logoWhite: "/brand/el1te-logo-white.png",
  logoMark: "/brand/el1te-mark-black.png",
  favicon: "/favicon.png",
  shopUrl: "https://el1te-spr1nt-athlet1cs.square.site/",
  facebookUrl: "https://www.facebook.com/el1tespr1ntathlet1cs/",
  instagramUrl: "https://www.instagram.com/el1tespr1ntathlet1cs/",
  contactEmail: "el1tespr1nt.athlet1cs@gmail.com",
  contactPhone: "(412) 654-6798"
} as const;

export type PublicNavLink = { href: string; label: string };
export type PublicNavGroup = { label: string; links: readonly PublicNavLink[] };

export const HEADER_NAV_ITEMS = [
  {
    label: "Club",
    links: [
      { href: "/about", label: "About" },
      { href: "/programs", label: "Programs" },
      { href: "/coaches", label: "Coaches" },
      { href: "/team", label: "Team" },
      { href: "/hall-of-fame", label: "Hall of Fame" }
    ]
  },
  { href: "/events", label: "Events" },
  { href: "/gallery", label: "Gallery" },
  { href: "/sponsors", label: "Sponsors" },
  {
    label: "Resources",
    links: [
      { href: "/forms", label: "Forms" },
      { href: "/scholarship", label: "Scholarship" },
      { href: "/faqs", label: "FAQs" }
    ]
  },
  { href: "/contact", label: "Contact" }
] as const satisfies readonly (PublicNavLink | PublicNavGroup)[];

export function headerNavItems(allAmericansEnabled = false): readonly (PublicNavLink | PublicNavGroup)[] {
  if (!allAmericansEnabled) return HEADER_NAV_ITEMS;
  return HEADER_NAV_ITEMS.map((item) => item.label === "Club" && "links" in item
    ? { ...item, links: [...item.links, { href: "/all-americans", label: "All-Americans" }] }
    : item);
}

export const PRIMARY_NAV_LINKS: readonly PublicNavLink[] = HEADER_NAV_ITEMS.flatMap<PublicNavLink>((item) =>
  "links" in item ? item.links : [item]
);

export function sponsorTierClass(tier: string) {
  const normalizedTier = tier.toLowerCase();
  return ["platinum", "gold", "silver", "bronze", "community", "other"].includes(normalizedTier)
    ? `sponsor-tier-${normalizedTier}`
    : "sponsor-tier-other";
}

export function prioritizeSponsorPreviews(sponsors: Sponsor[], limit = 5) {
  const bucket = (sponsor: Sponsor) => sponsor.tier === "Gold"
    ? (sponsor.logoUrl ? 0 : 1)
    : (sponsor.logoUrl ? 2 : 3);

  return [...sponsors]
    .sort((a, b) => bucket(a) - bucket(b) || a.displayOrder - b.displayOrder)
    .slice(0, limit);
}

export const FOOTER_LINK_GROUPS = [
  {
    title: "Explore",
    links: [
      { href: "/about", label: "Mission" },
      { href: "/programs", label: "Programs" },
      { href: "/coaches", label: "Coaches" },
      { href: "/team", label: "Team" },
      { href: "/gallery", label: "Gallery" }
    ]
  },
  {
    title: "Families",
    links: [
      { href: "/registration", label: "Registration" },
      { href: "/forms", label: "Forms" },
      { href: "/scholarship", label: "Scholarship" },
      { href: "/hall-of-fame", label: "Hall of Fame" },
      { href: "/faqs", label: "FAQs" }
    ]
  }
] as const;

export function footerLinkGroups(allAmericansEnabled = false) {
  if (!allAmericansEnabled) return FOOTER_LINK_GROUPS;
  return FOOTER_LINK_GROUPS.map((group) => group.title === "Explore"
    ? { ...group, links: [...group.links, { href: "/all-americans", label: "All-Americans" }] }
    : group);
}

export const REGISTRATION_DOWNLOADS = [
  {
    name: "Athlete Registration Form",
    description: "For reference only. After an offer, staff prepare your registration summary from your online application for you to review and sign.",
    audience: "New families · do not fill out again",
    href: "/forms/athlete-registration-form.pdf",
    fileType: "PDF",
    actionLabel: "Download",
    isDownload: true,
    Icon: ClipboardList
  },
  {
    name: "Liability Waiver",
    description: "Required waiver for participation in club activities.",
    audience: "Parent or guardian of a new athlete offered a spot",
    href: "/forms/liability-waiver.pdf",
    fileType: "PDF",
    actionLabel: "Download",
    isDownload: true,
    Icon: ShieldCheck
  },
  {
    name: "Photo Consent Form",
    description: "Optional permission for the club to use athlete photos and videos.",
    audience: "Parent or guardian of a new athlete offered a spot (optional)",
    href: "/forms/photo-consent-form.pdf",
    fileType: "PDF",
    actionLabel: "Download",
    isDownload: true,
    Icon: FileCheck2
  }
] as const;

export const FORM_DOWNLOADS = [
  ...REGISTRATION_DOWNLOADS,
  {
    name: "BVN Memorial Scholarship Information",
    description: "Scholarship details and eligibility criteria for eligible team members.",
    audience: "Eligible junior or senior athletes",
    href: "/forms/scholarship-form.pdf",
    fileType: "PDF",
    actionLabel: "View information",
    isDownload: false,
    Icon: FileHeart
  }
] as const;

export const TEAM_VALUES = [
  "Competitive growth",
  "Sportsmanship",
  "Discipline",
  "Family support"
] as const;

export const FileTextIcon = FileText;
export const AwardIcon = Award;
