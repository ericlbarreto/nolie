import { useSearchParams } from "react-router";
import { Logo } from "../components/brand";

/** Stand-in for /comecar, /pronto and /entrar until their screens land (they come next). */
export default function OnboardingPlaceholder() {
  const [params] = useSearchParams();
  const expired = params.get("motivo") === "expirou";
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-white px-5 text-center">
      <Logo />
      <p className="max-w-[420px] text-[17px] leading-6 text-ink">
        {expired ? "Seu acesso terminou. Faça o cadastro de novo para continuar." : "O cadastro abre aqui em breve."}
      </p>
    </div>
  );
}
