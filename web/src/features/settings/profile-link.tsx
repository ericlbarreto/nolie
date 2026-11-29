import { NavLink } from "react-router";
import { Avatar } from "../../components/brand";
import { API_URL, CAREGIVER_ID } from "../../lib/api";
import { getBoot } from "../../lib/session";
import { topBarIdentity, useProfile } from "./profile";

/**
 * The caregiver in the top bar. With the API on, it is a link to the settings page (`/config/:userId`);
 * the name and relation shown are the saved ones. `compact` shows only the avatar (phone).
 */
export function ProfileLink({ compact = false }: { compact?: boolean }) {
  const profile = useProfile();
  const { name, relation, initial } = topBarIdentity(profile.data, getBoot().required);
  const who = (
    <>
      <Avatar initial={initial} />
      {!compact && (
        <div className="flex flex-col text-left">
          <span className="text-[14px] leading-[18px] font-medium text-ink">{name}</span>
          <span className="text-[12px] leading-4 text-ink-muted">{relation}</span>
        </div>
      )}
    </>
  );
  if (API_URL === undefined) return <div className="flex items-center gap-2.5">{who}</div>;
  return (
    <NavLink
      to={`/config/${encodeURIComponent(profile.data?.caregiver_id ?? CAREGIVER_ID)}`}
      aria-label={name ? `Configurações de ${name}` : "Configurações"}
      className={({ isActive }) => `flex items-center gap-2.5 rounded-full py-1 pr-3 pl-1 transition-colors hover:bg-[#F2F1F4] ${isActive ? "bg-[#F2F1F4]" : ""}`}
    >
      {who}
    </NavLink>
  );
}
