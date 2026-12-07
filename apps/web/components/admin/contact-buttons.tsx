import { Mail, Phone } from "lucide-react";

export function ContactButtons({ email, phone }: { email: string; phone?: string | null }) {
  return <div><p className="staff-contact-address">{[email,phone].filter(Boolean).join(" · ")}</p>
    <div role="group" aria-label="Contact actions" className="staff-contact-actions">
      {phone && <a href={`tel:${phone.replace(/[^+\d]/g,"")}`}><Phone size={16} aria-hidden="true" />Call</a>}
      <a href={`mailto:${encodeURIComponent(email)}`}><Mail size={16} aria-hidden="true" />Email</a>
    </div>
  </div>;
}
