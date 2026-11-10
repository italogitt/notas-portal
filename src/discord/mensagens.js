import { DICAS } from "../erros.js";

// ---------- Formato das mensagens de notas ----------

const NOMES_CURTOS = {
  "Cadastro de Avaliações": "Avaliações",
  "Nota Referenciada Portaria 015/2016": "Referenciada",
  "Segunda Oportunidade": "2ª Oport.",
  "Nota Final": "Final",
};

// "2 - Nota Referenciada Portaria 015/2016" -> "Referenciada"
function nomeCurto(coluna) {
  const semNumero = coluna.replace(/^\d+ - /, "");
  return NOMES_CURTOS[semNumero] ?? semNumero;
}

// Nota em destaque: caixinha cinza e negrito.
function destacarNota(nota) {
  return `**\`${nota || " — "}\`**`;
}

// Uma disciplina = 2 linhas: nota final + nome, e as demais notas em texto pequeno.
function linhasDaDisciplina({ disciplina, avaliacoes }) {
  const colunas = Object.entries(avaliacoes);
  const final = colunas.find(([coluna]) => nomeCurto(coluna) === "Final");
  const outras = colunas
    .filter(([coluna]) => nomeCurto(coluna) !== "Final")
    .map(([coluna, nota]) => `${nomeCurto(coluna)} ${nota || "—"}`);

  const linhas = [`${destacarNota(final?.[1])}  ${disciplina}`];
  if (outras.length > 0) linhas.push(`-# ${outras.join(" · ")}`);
  return linhas;
}

export function montarMensagens(mudancas, notasAtuais) {
  const linhasMudancas = ["**Nota nova no portal**"];
  const porDisciplina = Map.groupBy(mudancas, (mudanca) => mudanca.disciplina);

  for (const [disciplina, itens] of porDisciplina) {
    linhasMudancas.push("", disciplina);

    for (const { coluna, antes, depois } of itens) {
      const anterior = antes ? `~~${antes}~~ → ` : "";
      linhasMudancas.push(`-# ${nomeCurto(coluna)}`, `${anterior}${destacarNota(depois)}`);
    }
  }

  return [
    ...dividirMensagens(linhasMudancas),
    ...dividirMensagens(linhasDoPainel(notasAtuais)),
  ];
}

function linhasDoPainel(notasAtuais) {
  const linhas = ["**Notas atuais**"];

  for (const item of Object.values(notasAtuais)) {
    linhas.push("", ...linhasDaDisciplina(item));
  }

  return linhas;
}

// ---------- Sinal de vida semanal ----------

export function montarSinalDeVida(vida, notasAtuais) {
  const novidade = vida.ultimaMudanca
    ? `última nota nova em ${formatarData(vida.ultimaMudanca)}`
    : `nenhuma nota nova desde ${formatarData(vida.desde)}`;

  return dividirMensagens([
    "**Monitor ativo** · resumo semanal",
    `-# Tudo funcionando · ${novidade}`,
    "-# Se este resumo não chegar numa segunda-feira, confira a aba Actions do GitHub.",
    "",
    ...linhasDoPainel(notasAtuais),
  ]);
}

// O Discord aceita até 2000 caracteres por mensagem
function dividirMensagens(linhas) {
  const mensagens = [""];

  for (const linha of linhas) {
    const atual = mensagens.at(-1);

    if (atual.length + linha.length + 1 > 1900) {
      mensagens.push(linha);
    } else {
      mensagens[mensagens.length - 1] = atual ? `${atual}\n${linha}` : linha;
    }
  }

  return mensagens;
}

// ---------- Avisos de falha e recuperação ----------

export function formatarData(iso) {
  return new Date(iso).toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatarDuracao(desdeIso, ateIso) {
  const minutos = Math.round((new Date(ateIso) - new Date(desdeIso)) / 60000);
  if (minutos < 60) return `${minutos} min`;

  const horas = Math.floor(minutos / 60);
  if (horas < 24) return `${horas}h${String(minutos % 60).padStart(2, "0")}`;

  return `${Math.floor(horas / 24)}d ${horas % 24}h`;
}

export function montarAvisoFalha(falha) {
  const linhas = [`**Monitor parado** · ${falha.tipo}`, falha.detalhe];

  if (DICAS[falha.tipo]) linhas.push(DICAS[falha.tipo]);

  linhas.push(
    `-# ${falha.etapa} · ${formatarData(falha.avisadaEm)} · aviso único até voltar ao normal`,
  );

  return linhas.join("\n").slice(0, 1900);
}

export function montarAvisoRecuperacao(anterior, agoraIso) {
  return [
    "**Monitor voltou ao normal**",
    `-# Problema: ${anterior.tipo} · parado por ${formatarDuracao(anterior.desde, agoraIso)}`,
  ].join("\n");
}
