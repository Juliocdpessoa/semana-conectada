# Semana operacional estendida

Uma semana continua identificada pelo cadastro existente, não pelo número de semanas do calendário entre início e fim. Não há novos cadastros automáticos nem mudança das datas das tarefas/SAP.

- Removido o limite local de sete dias para adicionar centros/reaproveitar disponibilidade. O mesmo intervalo validado de até 31 dias é usado em ambas as funções, compatível com a jornada existente.
- Período 21 a 30/12/2026 inclui dez datas corridas. Os dias de trabalho 21, 22, 23, 28, 29 e 30 recebem sua disponibilidade real; 24, 25, 26 e 27 ficam com HH zero quando assim confirmado pelo planejamento.
- Editor oferece seleção explícita de dias sem disponibilidade, confirmação e zeragem para todos os centros/locais, inclusive fora dos filtros. A operação é somente rascunho até Salvar disponibilidade e mantém o controle de versão/histórico existente.
- Jornada sugerida usa 8,8 horas apenas em datas com HH positivo quando há base, com botão de sugestão explícito. Não sobrescreve jornada previamente salva nem altera diretamente o RS. A carga real diária continua editável.
- Reaproveitar um período estendido como origem: dias da semana com cargas divergentes permanecem sem referência, para preenchimento explícito. Não escolhe arbitrariamente uma das segundas-feiras.
- Não há calendário de feriados presumido, nem gravação em produção, migração ou alteração de fórmulas do RS neste desenvolvimento.

Testes incluem período estendido, seis dias totalizando 52,8 h/pessoa, RS único, dias zerados em todos os centros/locais, reutilização, datas ambíguas, virada de ano e limites de período. Publicação depende de solicitação.
