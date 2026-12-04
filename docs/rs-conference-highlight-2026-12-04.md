# Expansão do quadro e destaque de repetições SAP

Restaurado somente o details/summary externo da conferência, inicialmente fechado; a tabela permanece plana, sem expansões por confirmação. A consulta passa a ser habilitada ao abrir o quadro, preservando o cache/paginação existentes e sem consulta enquanto fechado.

Linhas com HH SAP positivo de confirmações apropriadas em mais de uma semana programada recebem vermelho claro, inclusive a primeira apropriação e semanas não selecionadas. Semanas sem HH SAP positivo e confirmações apropriadas uma vez não são destacadas em vermelho. Removedo o fundo verde da semana selecionada; o texto “Selecionada” permanece. Cores possuem variantes para tema escuro, hover vermelho e rótulo textual para não depender somente da cor.

A primeira apropriação continua identificada como preservada; o destaque é visual, independente do check de exclusão, sem alterar cálculo, fontes ou fechamentos. 327 testes Node passaram, incluindo condições de destaque e uma única expansão externa; TypeScript aprovado. Ainda não publicado.
