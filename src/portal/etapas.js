import { FalhaMonitor } from "../erros.js";
import { extrairNotas } from "../notas.js";
import { registrarSegredo } from "../segredos.js";
import {
  exigirCookie,
  exigirStatusOk,
  lerJson,
  requisitar,
  resumirMensagensDoPortal,
} from "./http.js";

// ---------- Etapas do portal ----------

// Devolve o token de acesso usado no AutoLogin.
export async function fazerLogin() {
  const resposta = await requisitar("/TOTVSEducacional/Login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      user: process.env.PORTAL_USER,
      password: process.env.PORTAL_PASSWORD,
      alias: "CorporeRM",
    }),
  });

  console.log("Status do login:", resposta.status);

  // Erro 5xx é problema do servidor, não da senha.
  if (resposta.status >= 500) exigirStatusOk(resposta);

  const corpo = lerJson(resposta);
  const valor = corpo?.data?.value;

  if (typeof valor !== "string" || valor === "") {
    const doPortal = resumirMensagensDoPortal(corpo?.messages);
    throw new FalhaMonitor(
      "login recusado",
      `O portal não devolveu o token de acesso (status ${resposta.status}).` +
        (doPortal ? ` Mensagem do portal: ${doPortal}` : ""),
    );
  }

  exigirStatusOk(resposta);
  registrarSegredo(valor);

  try {
    registrarSegredo(decodeURIComponent(valor));
  } catch {}

  return valor;
}

export async function entrarNoPortal(token) {
  // O token já vem codificado para URL: não usar encodeURIComponent.
  const resposta = await requisitar(`/user/AutoLoginPortal?key=${token}`);

  console.log("Status do AutoLogin:", resposta.status);
  exigirStatusOk(resposta);
  exigirCookie(".ASPXAUTH");
}

const CAMPOS_DO_PERIODO = [
  "CODCOLIGADA",
  "CODFILIAL",
  "CODTIPOCURSO",
  "IDCONTEXTOALUNO",
  "IDHABILITACAOFILIAL",
  "IDPERLET",
  "RA",
];

// Escolhe o período mais recente que já começou. Na rematrícula, o portal
// pode listar o próximo semestre antes de ele começar; sem esse filtro, o
// monitor passaria a olhar um semestre ainda sem notas. Se nenhum período
// tiver começado, usa o mais recente da lista.
export function periodoMaisRecenteIniciado(periodos, agora = new Date()) {
  const maisRecentePrimeiro = [...periodos].sort(
    (a, b) => new Date(b.DTINICIO) - new Date(a.DTINICIO),
  );

  return (
    maisRecentePrimeiro.find((item) => new Date(item.DTINICIO) <= agora) ??
    maisRecentePrimeiro[0]
  );
}

export async function escolherPeriodo() {
  const resposta = await requisitar("/TOTVSEducacional/Contexto");
  console.log("Status do Contexto:", resposta.status);
  exigirStatusOk(resposta);

  const corpo = lerJson(resposta);
  const contextos = corpo?.data;

  if (!Array.isArray(contextos)) {
    throw new FalhaMonitor(
      "formato inesperado",
      "A lista de períodos não veio no formato esperado (data não é uma lista).",
    );
  }

  if (contextos.length === 0) {
    const doPortal = resumirMensagensDoPortal(corpo?.messages);
    throw new FalhaMonitor(
      "sem períodos",
      "O portal não devolveu nenhum período letivo." +
        (doPortal ? ` Mensagem do portal: ${doPortal}` : ""),
    );
  }

  const comData = contextos.filter(
    (item) => !Number.isNaN(new Date(item?.DTINICIO).getTime()),
  );

  if (comData.length === 0) {
    throw new FalhaMonitor(
      "formato inesperado",
      "Nenhum período tem data de início (DTINICIO) válida.",
    );
  }

  const atual = periodoMaisRecenteIniciado(comData);

  const faltando = CAMPOS_DO_PERIODO.filter((campo) => !(campo in atual));

  if (faltando.length > 0) {
    throw new FalhaMonitor(
      "formato inesperado",
      `O período escolhido não tem os campos: ${faltando.join(", ")}.`,
    );
  }

  console.log("Período escolhido:", atual.CODPERLET);
  return atual;
}

export async function selecionarPeriodo(periodo) {
  const resposta = await requisitar("/TOTVSEducacional/Contexto/Selecao", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      CodColigada: periodo.CODCOLIGADA,
      CodFilial: periodo.CODFILIAL,
      CodTipoCurso: periodo.CODTIPOCURSO,
      IdContextoAluno: periodo.IDCONTEXTOALUNO,
      IdHabilitacaoFilial: periodo.IDHABILITACAOFILIAL,
      IdPerlet: periodo.IDPERLET,
      RA: periodo.RA,
      AcessoDadosAcademicos: periodo.ACESSODADOSACADEMICOS === "S",
      AcessoDadosFinanceiros: periodo.ACESSODADOSFINANCEIROS === "S",
    }),
  });

  console.log("Status da Seleção:", resposta.status);
  exigirStatusOk(resposta);
  exigirCookie("EduContextoAlunoResponsavelAPI");
}

export async function buscarNotas() {
  const resposta = await requisitar("/TOTVSEducacional/NotaEtapa");
  console.log("Status das notas:", resposta.status);
  exigirStatusOk(resposta);

  const itens = lerJson(resposta)?.data?.Notas;

  if (!Array.isArray(itens)) {
    throw new FalhaMonitor(
      "formato inesperado",
      "As notas não vieram no formato esperado (data.Notas não é uma lista).",
    );
  }

  if (itens.length === 0) {
    throw new FalhaMonitor("sem notas", "O portal não devolveu nenhuma disciplina.");
  }

  const invalido = itens.some(
    (item) => item?.IDTURMADISC === undefined || typeof item?.DISCIPLINA !== "string",
  );

  if (invalido) {
    throw new FalhaMonitor(
      "formato inesperado",
      "Alguma disciplina veio sem IDTURMADISC ou sem DISCIPLINA.",
    );
  }

  const notas = extrairNotas(itens);
  const totalColunas = Object.values(notas).reduce(
    (soma, { avaliacoes }) => soma + Object.keys(avaliacoes).length,
    0,
  );

  if (totalColunas === 0) {
    throw new FalhaMonitor(
      "formato inesperado",
      'Nenhuma coluna de avaliação (no formato "1 - Nome") foi encontrada.',
    );
  }

  console.log("Disciplinas encontradas:", itens.length);
  return notas;
}
