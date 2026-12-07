import Link from "next/link";
import { Inbox, Settings, Wrench } from "lucide-react";
import styles from "./registration-workspace.module.css";

const inbox = "/admin/registration";
export const settingsHref = inbox + "?view=settings";

type Props = {
  active: "inbox" | "tools" | "settings";
  showTools: boolean;
  busy?: boolean;
  inboxDisabled?: boolean;
  onInbox?: () => void;
  onSettings?: () => void;
};

export function RegistrationNavigation({ active, showTools, busy, inboxDisabled, onInbox, onSettings }: Props) {
  const tabs = [
    { id: "inbox", text: "Inbox", label: "Inbox", Icon: Inbox, href: inbox, select: onInbox, disabled: inboxDisabled },
    { id: "tools", text: "Tools", label: "Member email and AAU tools", Icon: Wrench, href: inbox + "/operations" },
    { id: "settings", text: "Settings", label: "Season Settings", Icon: Settings, href: settingsHref, select: onSettings }
  ];
  return <nav className={styles.tabBar} aria-label="Registration workspace">
    {tabs.filter(tab => tab.id !== "tools" || showTools).map(({ id, text, label, Icon, href, select, disabled }) => {
      const content = <><Icon size={20} aria-hidden="true" /><span>{text}</span></>;
      return select || busy || disabled
        ? <button key={id} type="button" aria-label={label} aria-pressed={active === id} disabled={busy || disabled}
            onClick={select}>{content}</button>
        : <Link key={id} href={href} aria-label={label} aria-current={active === id ? "page" : undefined}>{content}</Link>;
    })}
  </nav>;
}
