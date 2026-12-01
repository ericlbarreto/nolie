import { Link } from "react-router";

/** `/termos`: the terms of service (public; the Google consent screen links to it). */
const CONTACT = ((import.meta.env.VITE_CONTACT_EMAIL as string | undefined) ?? "").trim();
const UPDATED = "30 de novembro de 2026";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2 border-t border-rule pt-5">
      <h2 className="text-[18px] leading-6 font-semibold text-ink">{title}</h2>
      <div className="flex flex-col gap-2 text-[16px] leading-[24px] text-ink">{children}</div>
    </section>
  );
}

export default function Termos() {
  return (
    <main className="mx-auto flex w-full max-w-[720px] flex-col gap-5 px-4 py-10">
      <Link to="/" className="text-[14px] leading-5 text-primary underline">← Nolie</Link>
      <h1 className="text-[28px] leading-9 font-bold text-ink">Termos de serviço</h1>
      <p className="text-[14px] leading-5 text-ink-muted">Atualizados em {UPDATED}.</p>
      <p className="text-[16px] leading-[24px] text-ink">
        Ao se cadastrar ou usar a Nolie (pulseira com IA, painel e WhatsApp), você concorda com estes termos. A Nolie está em fase de
        demonstração: pode mudar, falhar ou ser desligada sem aviso.
      </p>

      <Section title="O que a Nolie faz e não faz">
        <p>A Nolie ouve, organiza recados e compromissos, percebe possíveis quedas e avisa a família por WhatsApp e ligação.</p>
        <p><strong>Não é dispositivo médico nem serviço de emergência</strong>, não faz diagnóstico e não dá orientação sobre remédios ou doses. A detecção de queda pode falhar ou atrasar. Em emergência, ligue 192 (SAMU) ou procure atendimento.</p>
      </Section>

      <Section title="Sua conta e o que você declara">
        <p>Você informa dados verdadeiros e só cadastra números e pessoas para as quais tem autorização. Ao cadastrar um idoso, declara ter o consentimento dele ou do responsável legal.</p>
        <p>Você é responsável pelo uso do seu código de acesso e pelas mensagens que envia.</p>
      </Section>

      <Section title="Uso permitido">
        <p>Não use a Nolie para assediar, enganar, enviar spam, tentar burlar limites de envio, acessar dados de outras pessoas ou atacar o serviço. Podemos suspender ou apagar acessos que façam isso.</p>
      </Section>

      <Section title="Serviços de terceiros">
        <p>A Nolie depende de WhatsApp (Meta), Twilio, Google e serviços de IA. Ao usá-los por meio da Nolie, você também fica sujeito aos termos deles. Se o Google Agenda for conectado, vale o que está na <Link to="/privacidade" className="text-primary underline">política de privacidade</Link>, e você pode desconectar quando quiser.</p>
      </Section>

      <Section title="Dados">
        <p>O tratamento de dados está descrito na <Link to="/privacidade" className="text-primary underline">política de privacidade</Link>. Na demonstração, os dados de cada avaliador são apagados ao sair ou após 14 dias sem uso.</p>
      </Section>

      <Section title="Sem garantias e limite de responsabilidade">
        <p>O serviço é oferecido “como está”, sem garantia de disponibilidade, precisão ou de que um aviso chegue a tempo. Na medida permitida pela lei, a equipe da Nolie não responde por danos decorrentes do uso ou da falha do serviço, inclusive atraso ou ausência de alertas. Não dependa dele como única proteção.</p>
      </Section>

      <Section title="Mudanças e encerramento">
        <p>Podemos alterar estes termos ou encerrar o serviço. Você pode parar de usar a qualquer momento e pedir a exclusão dos seus dados.</p>
      </Section>

      <Section title="Lei aplicável e contato">
        <p>Estes termos seguem a lei brasileira.{" "}
          {CONTACT
            ? <>Contato: <a className="text-primary underline" href={`mailto:${CONTACT}`}>{CONTACT}</a>.</>
            : <>Contato: pela equipe do projeto, no canal em que você recebeu o convite de teste.</>}
        </p>
      </Section>
    </main>
  );
}
