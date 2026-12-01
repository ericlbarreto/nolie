import { Link } from "react-router";

/** `/privacidade`: the privacy policy (public; the Google consent screen links to it). */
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

export default function Privacidade() {
  return (
    <main className="mx-auto flex w-full max-w-[720px] flex-col gap-5 px-4 py-10">
      <Link to="/" className="text-[14px] leading-5 text-primary underline">← Nolie</Link>
      <h1 className="text-[28px] leading-9 font-bold text-ink">Política de privacidade</h1>
      <p className="text-[14px] leading-5 text-ink-muted">Atualizada em {UPDATED}.</p>
      <p className="text-[16px] leading-[24px] text-ink">
        A Nolie é uma pulseira com inteligência artificial que ouve, percebe quedas e avisa a família pelo WhatsApp e por ligação. Este
        texto explica quais dados usamos, para quê, e como apagá-los. O projeto está em fase de demonstração.
      </p>

      <Section title="Quais dados usamos">
        <p><strong>Cadastro de quem testa ou cuida:</strong> nome, número de WhatsApp (confirmado por uma mensagem que a própria pessoa envia), o número de quem recebe a ligação, endereço e cidade do idoso.</p>
        <p><strong>Do uso da pulseira:</strong> áudio e transcrição do que o idoso fala perto do aparelho, sinais de queda, recados (saúde, remédio, consulta), compromissos e tarefas.</p>
        <p><strong>Mensagens:</strong> o que você troca com a Nolie no WhatsApp e no painel.</p>
        <p><strong>Localização:</strong> só se você tocar em “Usar minha localização atual”, para achar farmácias e mostrar o mapa.</p>
      </Section>

      <Section title="Para que usamos">
        <p>Para avisar a família numa queda, organizar recados e compromissos, responder às suas perguntas e mostrar o diário no painel. Não vendemos dados e não os usamos para publicidade.</p>
      </Section>

      <Section title="Google Agenda">
        <p>Se você conectar o Google Agenda, pedimos apenas: seu e-mail (para identificar a conta) e o acesso <code>calendar.app.created</code>, que permite à Nolie criar uma agenda própria (“Nolie”) na sua conta e criar, alterar e apagar eventos só nela.</p>
        <p>A Nolie não lê nem altera as suas outras agendas. Cada evento leva apenas um título e um horário. O token de acesso é guardado criptografado e usado só para esse fim.</p>
        <p>O uso e a transferência de informações recebidas das APIs do Google seguem a <a className="text-primary underline" href="https://developers.google.com/terms/api-services-user-data-policy">Política de Dados do Usuário dos Serviços de API do Google</a>, incluindo os requisitos de Uso Limitado.</p>
        <p>Você pode desconectar a qualquer momento em Google Agenda, no painel (a autorização é revogada no Google), ou em <a className="text-primary underline" href="https://myaccount.google.com/permissions">myaccount.google.com/permissions</a>.</p>
      </Section>

      <Section title="Com quem compartilhamos">
        <p>Só com os serviços que fazem o produto funcionar: WhatsApp (Meta) e Twilio, para mensagens e ligações; serviços de fala e de linguagem (inteligência artificial), para transcrever e responder; hospedagem e banco de dados; e o Google, se você conectar a agenda. Cada um recebe só o necessário para sua função.</p>
      </Section>

      <Section title="Por quanto tempo guardamos">
        <p>Na demonstração, os dados de cada avaliador são apagados quando ele toca em “Sair”, quando passam 14 dias sem uso ou numa limpeza geral. Ao desconectar o Google, o token é apagado.</p>
      </Section>

      <Section title="Seus direitos">
        <p>Você pode pedir acesso, correção ou exclusão dos seus dados, e retirar o consentimento quando quiser (LGPD). Para o idoso, quem cadastra declara ter a autorização dele ou do responsável.</p>
      </Section>

      <Section title="Segurança">
        <p>Usamos conexão criptografada (HTTPS), acesso restrito por código e guardamos as autorizações do Google com criptografia. Nenhum sistema é 100% seguro, e avisaremos se houver incidente que afete você.</p>
      </Section>

      <Section title="Importante">
        <p>A Nolie não é dispositivo médico nem serviço de emergência, e não dá orientação médica. Em emergência, ligue 192 (SAMU).</p>
      </Section>

      <Section title="Contato">
        <p>
          {CONTACT
            ? <>Dúvidas ou pedidos sobre seus dados: <a className="text-primary underline" href={`mailto:${CONTACT}`}>{CONTACT}</a>.</>
            : <>Dúvidas ou pedidos sobre seus dados: fale com a equipe do projeto pelo canal em que recebeu o convite de teste.</>}
        </p>
      </Section>
    </main>
  );
}
