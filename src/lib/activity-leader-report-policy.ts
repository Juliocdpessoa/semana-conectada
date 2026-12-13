/** Only the exclusive leader role changes behaviour; combined roles stay intact. */
export function isExclusiveActivityLeader(roles:readonly string[]):boolean {
 const unique=new Set(roles);
 return unique.size===1&&unique.has('leader');
}
export function activityLeaderReportError(roles:readonly string[],status:string,justification:string|null,observation:string|null):string|null {
 if(!isExclusiveActivityLeader(roles))return null;
 if(status==='NÃO EXECUTADO'){
  if(justification?.trim())return 'O perfil Líder não pode selecionar a justificativa padrão.';
  if(!observation?.trim())return 'Informe nas observações o motivo da não execução.';
 }
 return null;
}
