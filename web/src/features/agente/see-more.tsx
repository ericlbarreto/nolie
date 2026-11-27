import { Link } from "react-router";
import { Sparkle } from "../../components/brand";

/** The lilac "✦ Ver mais" link shared with the Painel. `onClick` makes it a button. */
export function SeeMore({ to, onClick, children }: { to?: string; onClick?: () => void; children: React.ReactNode }) {
  const cls = "group inline-flex w-fit shrink-0 cursor-pointer items-center gap-1.5 rounded-sm text-sm leading-5 font-medium text-primary-strong";
  const inner = (
    <>
      <span className="transition-transform duration-300 group-hover:rotate-90">
        <Sparkle />
      </span>
      <span className="underline-offset-4 group-hover:underline">{children}</span>
    </>
  );
  return to ? (
    <Link to={to} className={cls}>
      {inner}
    </Link>
  ) : (
    <button type="button" onClick={onClick} className={cls}>
      {inner}
    </button>
  );
}
