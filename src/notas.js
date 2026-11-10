function limparNota(valor) {
  return String(valor ?? "")
    .replace(/<[^>]*>/g, "")
    .trim();
}

export function extrairNotas(itens) {
  const resultado = {};

  for (const item of itens) {
    const avaliacoes = {};

    for (const [coluna, valor] of Object.entries(item)) {
      if (/^\d+ - /.test(coluna)) {
        avaliacoes[coluna] = limparNota(valor);
      }
    }

    resultado[item.IDTURMADISC] = {
      disciplina: item.DISCIPLINA,
      avaliacoes,
    };
  }

  return resultado;
}

export function compararNotas(anteriores, atuais) {
  const mudancas = [];

  for (const [id, atual] of Object.entries(atuais)) {
    for (const [coluna, nota] of Object.entries(atual.avaliacoes)) {
      const notaAnterior = anteriores[id]?.avaliacoes?.[coluna];

      if (notaAnterior !== nota) {
        mudancas.push({
          disciplina: atual.disciplina,
          coluna,
          antes: notaAnterior ?? null,
          depois: nota,
        });
      }
    }
  }

  return mudancas;
}
