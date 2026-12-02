import { BRAND } from "./site";

export const LOCAL_CLUB_DESCRIPTION = "Youth track and field for ages 7–18 in Greater Pittsburgh, with practices primarily on Neville Island. Explore programs and registration.";
export const PRACTICE_LOCATION_COPY = "We serve families across Greater Pittsburgh and primarily practice at Robert Morris University facilities on Neville Island. Practice locations vary by season and session; confirm your assigned location with the club before attending.";

export const clubStructuredData = {
  "@context": "https://schema.org",
  "@type": "SportsOrganization",
  "@id": "https://www.el1tespr1ntathlet1cs.org/#organization",
  name: BRAND.name,
  url: "https://www.el1tespr1ntathlet1cs.org/",
  logo: "https://www.el1tespr1ntathlet1cs.org/brand/el1te-logo-white.png",
  description: LOCAL_CLUB_DESCRIPTION,
  sport: "Track and field",
  areaServed: { "@type": "Place", name: "Greater Pittsburgh, Pennsylvania" },
  email: BRAND.contactEmail,
  telephone: BRAND.contactPhone
};
