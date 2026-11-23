import { useParams } from "react-router";
import { AlertDetail } from "../features/alerta/alert-detail";

/** Detalhe do alerta (/alerta/:id). */
export default function Alerta() {
  const { id } = useParams();
  return <AlertDetail id={id} />;
}
