import { enviarDiscord } from "./src/discord/cliente.js";
import {
  formatarData,
  montarAvisoFalha,
  montarAvisoRecuperacao,
  montarMensagens,
  montarSinalDeVida,
} from "./src/discord/mensagens.js";
import { FalhaDiscord, FalhaMonitor } from "./src/erros.js";
import {
  existeFalha,
  gravarEstado,
  gravarFalha,
  lerEstadoAnterior,
  lerFalhaAnterior,
  removerFalha,
} from "./src/estado.js";
import { compararNotas } from "./src/notas.js";
import {
  buscarNotas,
  entrarNoPortal,
  escolherPeriodo,
  fazerLogin,
  selecionarPeriodo,
} from "./src/portal/etapas.js";
import { ocultarSegredos } from "./src/segredos.js";
import {
  deveEnviarSinalDeVida,
  diaEmBrasilia,
  gravarVida,
  lerVida,
} from "./src/sinalDeVida.js";

// ---------- Controle de avisos de falha ----------

async function tratarFalha(erro) {
  if (erro instanceof FalhaDiscord) {
    console.error("Falha ao enviar para o Discord:", ocultarSegredos(erro.message));
    console.error("O estado.json não foi alterado.");
    return;
  }

  const conhecido = erro instanceof FalhaMonitor;
  const anterior = lerFalhaAnterior();
  const agora = new Date().toISOString();

  const falha = {
    etapa: erro?.etapa ?? "etapa desconhecida",
    tipo: conhecido ? erro.tipo : "erro inesperado",
    detalhe: ocultarSegredos(
      conhecido ? erro.message : `${erro?.name ?? "Erro"}: ${erro?.message ?? erro}`,
    ).slice(0, 500),
    desde: anterior?.desde ?? agora,
    avisadaEm: agora,
  };

  console.error(`Falha na etapa "${falha.etapa}" (${falha.tipo}): ${falha.detalhe}`);
  console.error("O estado.json não foi alterado.");

  if (anterior?.etapa === falha.etapa && anterior?.tipo === falha.tipo) {
    console.error(
      `Esta falha já foi avisada no Discord em ${formatarData(anterior.avisadaEm)}. Sem novo aviso.`,
    );
    return;
  }

  try {
    await enviarDiscord(montarAvisoFalha(falha));
    gravarFalha(falha);
    console.error("Aviso de falha enviado para o Discord.");
  } catch (erroDiscord) {
    console.error(
      "Não consegui avisar a falha no Discord:",
      ocultarSegredos(erroDiscord.message),
    );
  }
}

async function avisarRecuperacao() {
  if (!existeFalha()) return;

  const anterior = lerFalhaAnterior();

  if (anterior) {
    try {
      await enviarDiscord(montarAvisoRecuperacao(anterior, new Date().toISOString()));
      console.log("Aviso de recuperação enviado para o Discord.");
    } catch (erro) {
      // Mantém o falha.json para tentar avisar de novo na próxima execução.
      console.error(
        "Não consegui avisar a recuperação no Discord:",
        ocultarSegredos(erro.message),
      );
      process.exitCode = 1;
      return;
    }
  }

  removerFalha();
}

// ---------- Sinal de vida semanal ----------

// Nunca derruba o monitor: se algo der errado aqui, só registra no terminal.
async function cuidarDoSinalDeVida({ notasAtuais, houveMudanca }) {
  try {
    const agora = new Date();
    const vida = lerVida();

    vida.desde ??= agora.toISOString();
    if (houveMudanca) vida.ultimaMudanca = agora.toISOString();

    if (deveEnviarSinalDeVida(vida, agora)) {
      try {
        for (const mensagem of montarSinalDeVida(vida, notasAtuais)) {
          await enviarDiscord(mensagem);
        }

        vida.ultimoSinal = diaEmBrasilia(agora);
        console.log("Sinal de vida enviado para o Discord.");
      } catch (erro) {
        // Sem ultimoSinal, a próxima execução tenta de novo.
        console.error("Não consegui enviar o sinal de vida:", ocultarSegredos(erro.message));
      }
    }

    gravarVida(vida);
  } catch (erro) {
    console.error("Erro no sinal de vida:", ocultarSegredos(erro?.message ?? erro));
  }
}

// ---------- Execução principal ----------

// Executa uma etapa e, se ela falhar, anota no erro onde foi.
async function etapa(nome, acao) {
  try {
    return await acao();
  } catch (erro) {
    if (erro instanceof Error && erro.etapa === undefined) erro.etapa = nome;
    throw erro;
  }
}

async function executar() {
  await etapa("0. Configuração", () => {
    const faltando = ["PORTAL_USER", "PORTAL_PASSWORD"].filter(
      (nome) => !process.env[nome],
    );

    if (faltando.length > 0) {
      throw new FalhaMonitor(
        "configuração incompleta",
        `Variáveis não definidas: ${faltando.join(", ")}.`,
      );
    }
  });

  const token = await etapa("1. Login", fazerLogin);
  await etapa("2. Entrada no portal (AutoLogin)", () => entrarNoPortal(token));
  const periodo = await etapa("3. Lista de períodos (Contexto)", escolherPeriodo);
  await etapa("4. Seleção do período", () => selecionarPeriodo(periodo));
  const notasAtuais = await etapa("5. Busca das notas", buscarNotas);
  const notasAnteriores = await etapa("6. Leitura do estado.json", lerEstadoAnterior);
  let houveMudanca = false;

  if (notasAnteriores === null) {
    console.log("Primeira execução: notas registradas, sem avisos.");
  } else {
    await etapa("7. Envio das notas para o Discord", async () => {
      const mudancas = compararNotas(notasAnteriores, notasAtuais);
      console.log("Mudanças encontradas:", mudancas.length);
      houveMudanca = mudancas.length > 0;

      if (mudancas.length > 0) {
        for (const mensagem of montarMensagens(mudancas, notasAtuais)) {
          await enviarDiscord(mensagem);
        }

        console.log("Aviso enviado para o Discord.");
      }
    });
  }

  await etapa("8. Gravação do estado.json", () => gravarEstado(notasAtuais));

  return { notasAtuais, houveMudanca };
}

try {
  const resultado = await executar();
  await avisarRecuperacao();
  await cuidarDoSinalDeVida(resultado);
} catch (erro) {
  await tratarFalha(erro);
  process.exitCode = 1;
}
